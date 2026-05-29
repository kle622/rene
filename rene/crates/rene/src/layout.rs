//! Laying logical text out into grid rows.
//!
//! A *logical line* is a run of text with no newline. The terminal shows it
//! wrapped to the viewport width, so layout turns one logical line into one or
//! more physical rows of [`Cell`]s. Newlines in input are hard breaks: each
//! produces a new logical line (and an empty logical line is one blank row).
//!
//! Text is segmented into **grapheme clusters** (so an emoji-with-modifier or a
//! base-plus-combining-mark stays one cell), and each cluster's **display
//! width** is measured with `unicode-width`. A width-2 (wide) cluster occupies
//! a lead cell plus a [`Glyph::Continuation`] cell so every grid column maps to
//! exactly one terminal column. Zero-width clusters (lone combining marks, ZWJ,
//! zero-width spaces) fold into the preceding cell rather than taking a column.

use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

use crate::glyph::{Glyph, GlyphPool};
use crate::grid::Cell;
use crate::style::Style;

/// Display width of a grapheme cluster, clamped to terminal reality.
///
/// `unicode-width` sums scalar widths, which over-counts emoji ZWJ sequences
/// and flags (each component measured independently). Terminals render any
/// single grapheme in at most two columns, so anything `>= 2` is a wide cell
/// and `0` means zero-width (it folds into the previous cell).
fn cluster_width(cluster: &str) -> u8 {
    match UnicodeWidthStr::width(cluster) {
        0 => 0,
        1 => 1,
        _ => 2,
    }
}

/// Build a glyph for a cluster, interning multi-scalar clusters into `pool`.
fn glyph_for(cluster: &str, pool: &mut GlyphPool) -> Glyph {
    let mut chars = cluster.chars();
    match (chars.next(), chars.next()) {
        (Some(c), None) => Glyph::Char(c),
        _ => Glyph::Cluster(pool.intern(cluster)),
    }
}

/// Resolve a glyph back to its text (for folding a zero-width cluster onto it).
fn glyph_text(glyph: Glyph, pool: &GlyphPool) -> String {
    match glyph {
        Glyph::Char(c) => c.to_string(),
        Glyph::Cluster(id) => pool.resolve(id).to_string(),
        Glyph::Blank | Glyph::Continuation => String::new(),
    }
}

/// Fold a zero-width cluster into the most recent non-continuation cell, so a
/// stray combining mark or ZWJ attaches to the glyph it modifies. Returns
/// `false` if there is no cell to attach to (a line-leading zero-width cluster),
/// in which case the caller drops it.
fn fold_zero_width(cur: &mut [Cell], cluster: &str, pool: &mut GlyphPool) -> bool {
    let Some(cell) = cur.iter_mut().rev().find(|c| !c.is_continuation()) else {
        return false;
    };
    let mut text = glyph_text(cell.glyph, pool);
    text.push_str(cluster);
    cell.glyph = glyph_for(&text, pool);
    true
}

/// Lay a single logical line (no newlines) into wrapped rows of cells.
///
/// Each returned row has at most `width` columns. An empty line yields one
/// empty row (a blank physical line). With `width == 0` the input cannot be
/// laid out, so a single empty row is returned to avoid an infinite loop.
pub fn layout_line(line: &str, width: usize, style: Style, pool: &mut GlyphPool) -> Vec<Vec<Cell>> {
    if width == 0 {
        return vec![Vec::new()];
    }
    let mut rows: Vec<Vec<Cell>> = Vec::new();
    let mut cur: Vec<Cell> = Vec::new();
    for cluster in line.graphemes(true) {
        let w = cluster_width(cluster);
        if w == 0 {
            fold_zero_width(&mut cur, cluster, pool);
            continue;
        }
        // A wide cluster occupies `w` columns; wrap if it would overflow.
        if cur.len() + w as usize > width {
            rows.push(std::mem::take(&mut cur));
        }
        let glyph = glyph_for(cluster, pool);
        cur.push(Cell { glyph, style, width: w });
        if w == 2 {
            // Trailing column the wide glyph also covers.
            cur.push(Cell {
                glyph: Glyph::Continuation,
                style,
                width: 0,
            });
        }
    }
    rows.push(cur);
    rows
}

/// Lay multi-line text into rows, splitting on `\n` into logical lines first.
///
/// A trailing newline produces a trailing empty logical line, matching how a
/// terminal leaves the cursor on a fresh row after a `\n`.
pub fn layout_text(text: &str, width: usize, style: Style, pool: &mut GlyphPool) -> Vec<Vec<Cell>> {
    let mut rows = Vec::new();
    for line in split_logical_lines(text) {
        rows.append(&mut layout_line(line, width, style, pool));
    }
    rows
}

/// Split text into logical lines on `\n`, dropping a single trailing `\r` per
/// line so `\r\n` input behaves like `\n`. Always yields at least one element.
pub fn split_logical_lines(text: &str) -> impl Iterator<Item = &str> {
    text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l))
}

/// Append a single glyph's bytes to `out`, resolving clusters via `pool`.
///
/// Blanks become a space, continuation columns of wide glyphs emit nothing
/// (the lead cell already wrote the whole glyph), and chars/clusters emit their
/// UTF-8.
pub fn emit_glyph(glyph: Glyph, pool: &GlyphPool, out: &mut Vec<u8>) {
    match glyph {
        Glyph::Blank => out.push(b' '),
        Glyph::Continuation => {}
        Glyph::Char(c) => {
            let mut buf = [0u8; 4];
            out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
        }
        Glyph::Cluster(id) => out.extend_from_slice(pool.resolve(id).as_bytes()),
    }
}

/// Append a row's visible text to `out`, resolving glyphs via `pool`.
///
/// Trailing blank cells are not written (a cleared region already shows blank),
/// interior blanks become spaces, and continuation columns of wide glyphs are
/// skipped since the lead cell already emitted the full glyph.
pub fn render_row_text(row: &[Cell], pool: &GlyphPool, out: &mut Vec<u8>) {
    let last_visible = row.iter().rposition(|c| !c.is_blank());
    let Some(end) = last_visible else {
        return; // entirely blank row
    };
    for cell in &row[..=end] {
        emit_glyph(cell.glyph, pool, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(rows: &[Vec<Cell>], pool: &GlyphPool) -> Vec<String> {
        rows.iter()
            .map(|r| {
                let mut v = Vec::new();
                render_row_text(r, pool, &mut v);
                String::from_utf8(v).unwrap()
            })
            .collect()
    }

    fn widths(rows: &[Vec<Cell>]) -> Vec<Vec<u8>> {
        rows.iter().map(|r| r.iter().map(|c| c.width).collect()).collect()
    }

    #[test]
    fn short_line_is_one_row() {
        let mut pool = GlyphPool::new();
        let rows = layout_line("hello", 10, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].len(), 5);
        assert_eq!(text_of(&rows, &pool), vec!["hello"]);
    }

    #[test]
    fn long_line_wraps_at_width() {
        let mut pool = GlyphPool::new();
        let rows = layout_line("abcdef", 4, Style::new(), &mut pool);
        assert_eq!(rows.len(), 2);
        assert_eq!(text_of(&rows, &pool), vec!["abcd", "ef"]);
    }

    #[test]
    fn exact_width_does_not_spill() {
        let mut pool = GlyphPool::new();
        let rows = layout_line("abcd", 4, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn empty_line_is_one_blank_row() {
        let mut pool = GlyphPool::new();
        let rows = layout_line("", 4, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
        assert_eq!(text_of(&rows, &pool), vec![""]);
    }

    #[test]
    fn text_splits_on_newlines() {
        let mut pool = GlyphPool::new();
        let rows = layout_text("a\nbb\n", 4, Style::new(), &mut pool);
        assert_eq!(text_of(&rows, &pool), vec!["a", "bb", ""]);
    }

    #[test]
    fn crlf_is_treated_like_lf() {
        let mut pool = GlyphPool::new();
        let rows = layout_text("a\r\nb", 4, Style::new(), &mut pool);
        assert_eq!(text_of(&rows, &pool), vec!["a", "b"]);
    }

    #[test]
    fn wide_char_occupies_two_columns() {
        let mut pool = GlyphPool::new();
        // CJK ideograph "中" is width 2.
        let rows = layout_line("中a", 10, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
        // lead(2) + continuation(0) + 'a'(1) = 3 cells, 3 columns
        assert_eq!(rows[0].len(), 3);
        assert_eq!(widths(&rows), vec![vec![2, 0, 1]]);
        assert_eq!(text_of(&rows, &pool), vec!["中a"]);
    }

    #[test]
    fn wide_char_does_not_split_across_wrap() {
        let mut pool = GlyphPool::new();
        // width 3: "a" then a wide "中" — the wide char cannot start at col 3
        // (only 1 column left after wrapping at exact fit), so it wraps.
        let rows = layout_line("a中", 2, Style::new(), &mut pool);
        // "a" alone fits col0; "中" needs 2 cols but only 1 left -> new row.
        assert_eq!(text_of(&rows, &pool), vec!["a", "中"]);
    }

    #[test]
    fn wide_char_wraps_when_no_room() {
        let mut pool = GlyphPool::new();
        // width 1 cannot hold a width-2 glyph on the same row as anything; each
        // wide char gets its own row (it still overflows a 1-wide viewport, but
        // we never split it).
        let rows = layout_line("中中", 2, Style::new(), &mut pool);
        assert_eq!(text_of(&rows, &pool), vec!["中", "中"]);
    }

    #[test]
    fn combining_mark_folds_into_base() {
        let mut pool = GlyphPool::new();
        // "e" + combining acute is one grapheme of width 1.
        let rows = layout_line("e\u{0301}x", 10, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].len(), 2); // é + x
        assert_eq!(widths(&rows), vec![vec![1, 1]]);
        assert_eq!(text_of(&rows, &pool), vec!["e\u{0301}x"]);
    }

    #[test]
    fn zero_width_space_does_not_take_a_column() {
        let mut pool = GlyphPool::new();
        // U+200B ZERO WIDTH SPACE between a and b.
        let rows = layout_line("a\u{200b}b", 10, Style::new(), &mut pool);
        assert_eq!(rows.len(), 1);
        // The ZWSP folds onto 'a'; total visible columns = 2.
        assert_eq!(rows[0].len(), 2);
    }

    #[test]
    fn leading_zero_width_is_dropped() {
        let mut pool = GlyphPool::new();
        let rows = layout_line("\u{200b}ab", 10, Style::new(), &mut pool);
        assert_eq!(text_of(&rows, &pool), vec!["ab"]);
    }
}
