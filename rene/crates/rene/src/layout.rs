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
use crate::grid::{Cell, Rows};
use crate::sgr;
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
    let mut rows = Rows::new();
    layout_line_into(&mut rows, line, width, style, pool);
    (0..rows.len()).map(|i| rows.row(i).to_vec()).collect()
}

/// Lay a single logical line into `rows` (appending physical rows), parsing
/// embedded SGR. The `Rows` flat buffer lets callers reuse one allocation per
/// frame. Returns the active style at end of line (so a wrapped multi-line
/// caller could continue it; currently each logical line is independent).
pub fn layout_line_into(rows: &mut Rows, line: &str, width: usize, style: Style, pool: &mut GlyphPool) {
    if width == 0 {
        rows.begin_row();
        return;
    }
    rows.begin_row();
    let mut col = 0usize;
    let mut cur_style = style;

    // Scan the line, splitting embedded SGR escape sequences (`ESC [ ... m`)
    // out of the text so they change the active style instead of becoming
    // visible cells. Other CSI sequences are skipped (consumed, no effect).
    let chars: Vec<char> = line.chars().collect();
    let mut run = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\u{1b}' && chars.get(i + 1) == Some(&'[') {
            if !run.is_empty() {
                lay_run_into(rows, &mut col, &run, width, cur_style, pool);
                run.clear();
            }
            i += 2;
            let mut params: Vec<u16> = Vec::new();
            let mut num: u32 = 0;
            let mut has_digit = false;
            while i < chars.len() {
                let d = chars[i];
                if d.is_ascii_digit() {
                    num = num.saturating_mul(10).saturating_add(d as u32 - '0' as u32);
                    has_digit = true;
                    i += 1;
                } else if d == ';' {
                    params.push(num.min(u16::MAX as u32) as u16);
                    num = 0;
                    has_digit = false;
                    i += 1;
                } else {
                    break;
                }
            }
            let final_char = chars.get(i).copied();
            if final_char == Some('m') {
                if has_digit || !params.is_empty() {
                    params.push(num.min(u16::MAX as u32) as u16);
                } else {
                    params.push(0); // `ESC[m` == `ESC[0m`
                }
                sgr::apply_params(&params, &mut cur_style);
            }
            if final_char.is_some() {
                i += 1; // consume the final byte
            }
            continue;
        }
        run.push(c);
        i += 1;
    }
    if !run.is_empty() {
        lay_run_into(rows, &mut col, &run, width, cur_style, pool);
    }
}

/// Lay a plain (escape-free) run of text in a single style into `rows`, wrapping
/// at `width`. `col` tracks the current physical row's column count across runs.
fn lay_run_into(
    rows: &mut Rows,
    col: &mut usize,
    run: &str,
    width: usize,
    style: Style,
    pool: &mut GlyphPool,
) {
    for cluster in run.graphemes(true) {
        let w = cluster_width(cluster);
        if w == 0 {
            fold_zero_width(rows.current_row_mut(), cluster, pool);
            continue;
        }
        if *col + w as usize > width {
            rows.begin_row();
            *col = 0;
        }
        let glyph = glyph_for(cluster, pool);
        rows.push_cell(Cell { glyph, style, width: w });
        *col += 1;
        if w == 2 {
            rows.push_cell(Cell {
                glyph: Glyph::Continuation,
                style,
                width: 0,
            });
            *col += 1;
        }
    }
}

/// Push a single, already-segmented grapheme cluster (in `style`) onto the
/// current row of `rows`, mirroring `lay_run_into`'s per-cluster handling:
/// measure its display width, intern multi-scalar clusters, emit a continuation
/// cell for wide glyphs, and fold a zero-width cluster onto the preceding cell.
///
/// This is the structured live-cell entry point: the JS layer has already split
/// text into clusters and styled them, so this path skips grapheme segmentation
/// and SGR parsing entirely (the expensive parts of the string path) while
/// producing byte-identical cells (width is still measured here, exactly as the
/// string path measures it). Wrapping is the caller's concern (the JS layer
/// already wrapped to the viewport when it built the grid).
pub fn push_cluster_into(rows: &mut Rows, cluster: &str, style: Style, pool: &mut GlyphPool) {
    let w = cluster_width(cluster);
    if w == 0 {
        fold_zero_width(rows.current_row_mut(), cluster, pool);
        return;
    }
    let glyph = glyph_for(cluster, pool);
    rows.push_cell(Cell { glyph, style, width: w });
    if w == 2 {
        rows.push_cell(Cell {
            glyph: Glyph::Continuation,
            style,
            width: 0,
        });
    }
}

/// Lay multi-line text into rows, splitting on `\n` into logical lines first.
///
/// A trailing newline produces a trailing empty logical line, matching how a
/// terminal leaves the cursor on a fresh row after a `\n`.
pub fn layout_text(text: &str, width: usize, style: Style, pool: &mut GlyphPool) -> Vec<Vec<Cell>> {
    let mut rows = Rows::new();
    layout_text_into(&mut rows, text, width, style, pool);
    (0..rows.len()).map(|i| rows.row(i).to_vec()).collect()
}

/// Lay multi-line text into `rows` (appending), reusing its buffer.
pub fn layout_text_into(rows: &mut Rows, text: &str, width: usize, style: Style, pool: &mut GlyphPool) {
    for line in split_logical_lines(text) {
        layout_line_into(rows, line, width, style, pool);
    }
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

/// Emit a run of cells with SGR styling: a self-contained style sequence is
/// written whenever the cell style changes, and a reset is emitted at the end
/// if the run left a non-default style active. Blanks become spaces and
/// wide-glyph continuations emit nothing.
pub fn emit_cells(cells: &[Cell], pool: &GlyphPool, out: &mut Vec<u8>) {
    let mut current = Style::new();
    for cell in cells {
        if cell.style != current {
            sgr::write_set(cell.style, out);
            current = cell.style;
        }
        emit_glyph(cell.glyph, pool, out);
    }
    if !current.is_default() {
        sgr::write_reset(out);
    }
}

/// Append a row's visible text (with styling) to `out`, resolving glyphs via
/// `pool`.
///
/// Trailing blank cells are not written (a cleared region already shows blank),
/// interior blanks become spaces, and continuation columns of wide glyphs are
/// skipped since the lead cell already emitted the full glyph.
pub fn render_row_text(row: &[Cell], pool: &GlyphPool, out: &mut Vec<u8>) {
    let last_visible = row.iter().rposition(|c| !c.is_blank());
    let Some(end) = last_visible else {
        return; // entirely blank row
    };
    emit_cells(&row[..=end], pool, out);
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
