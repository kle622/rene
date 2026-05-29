//! Laying logical text out into grid rows.
//!
//! A *logical line* is a run of text with no newline. The terminal shows it
//! wrapped to the viewport width, so layout turns one logical line into one or
//! more physical rows of [`Cell`]s. Newlines in input are hard breaks: each
//! produces a new logical line (and an empty logical line is one blank row).
//!
//! Width measurement currently treats every `char` as one column. Correct
//! Unicode width and grapheme clustering land in a later step; the segmentation
//! loop here is the single seam that change will touch.

use crate::glyph::{Glyph, GlyphPool};
use crate::grid::Cell;
use crate::style::Style;

/// Lay a single logical line (no newlines) into wrapped rows of cells.
///
/// Each returned row has at most `width` columns. An empty line yields one
/// empty row (a blank physical line). With `width == 0` the input cannot be
/// laid out, so a single empty row is returned to avoid an infinite loop.
pub fn layout_line(line: &str, width: usize, style: Style, _pool: &mut GlyphPool) -> Vec<Vec<Cell>> {
    if width == 0 {
        return vec![Vec::new()];
    }
    let mut rows: Vec<Vec<Cell>> = Vec::new();
    let mut cur: Vec<Cell> = Vec::new();
    for ch in line.chars() {
        // Width measurement seam: one column per char for now.
        let w = 1usize;
        if cur.len() + w > width {
            rows.push(std::mem::take(&mut cur));
        }
        cur.push(Cell {
            glyph: Glyph::Char(ch),
            style,
            width: w as u8,
        });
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
        match cell.glyph {
            Glyph::Blank => out.push(b' '),
            Glyph::Continuation => {}
            Glyph::Char(c) => {
                let mut buf = [0u8; 4];
                out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
            }
            Glyph::Cluster(id) => out.extend_from_slice(pool.resolve(id).as_bytes()),
        }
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
        // "a", "bb", and a trailing empty line
        assert_eq!(text_of(&rows, &pool), vec!["a", "bb", ""]);
    }

    #[test]
    fn crlf_is_treated_like_lf() {
        let mut pool = GlyphPool::new();
        let rows = layout_text("a\r\nb", 4, Style::new(), &mut pool);
        assert_eq!(text_of(&rows, &pool), vec!["a", "b"]);
    }
}
