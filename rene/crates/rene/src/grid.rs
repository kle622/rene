//! The cell grid: flat, row-major storage of styled cells.
//!
//! A [`Grid`] is a `width * height` rectangle of [`Cell`]s held in a single
//! contiguous `Vec`. Cells are `Copy`, so the buffer is a flat block of memory
//! with no per-cell heap pointers — resizing reuses the allocation where it can
//! and writes never allocate. Multi-column (wide) glyphs occupy a lead cell of
//! width 2 followed by a [`Glyph::Continuation`] cell of width 0, so every grid
//! column maps one-to-one to a terminal column.

use crate::glyph::{Glyph, GlyphPool};
use crate::style::Style;

/// A single grid cell: its content, how many columns it occupies, and its style.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    pub glyph: Glyph,
    pub style: Style,
    /// Columns occupied: 1 for a normal cell, 2 for a wide lead cell, 0 for the
    /// continuation column of a wide glyph.
    pub width: u8,
}

impl Default for Cell {
    fn default() -> Self {
        Cell {
            glyph: Glyph::Blank,
            style: Style::new(),
            width: 1,
        }
    }
}

impl Cell {
    /// A blank cell carrying the given background style.
    pub fn blank(style: Style) -> Self {
        Cell {
            glyph: Glyph::Blank,
            style,
            width: 1,
        }
    }

    /// Whether this cell is the trailing column of a wide glyph.
    pub fn is_continuation(&self) -> bool {
        matches!(self.glyph, Glyph::Continuation)
    }

    /// Whether this cell is blank (no visible glyph).
    pub fn is_blank(&self) -> bool {
        matches!(self.glyph, Glyph::Blank)
    }
}

/// One cell of a logical screen snapshot, with content resolved to text.
///
/// This is the shape returned by `screen()`: a fully rectangular grid where
/// each column carries the visible text (empty for blanks and for the trailing
/// column of a wide glyph), the column span, and the style. It is what callers
/// diff against a terminal-parsed grid.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScreenCell {
    pub text: String,
    pub width: u8,
    pub style: Style,
}

/// A rectangular cell grid in flat row-major storage.
#[derive(Debug, Clone)]
pub struct Grid {
    width: usize,
    height: usize,
    cells: Vec<Cell>,
}

impl Grid {
    /// A new grid of the given dimensions, filled with blank cells.
    pub fn new(width: usize, height: usize) -> Self {
        Grid {
            width,
            height,
            cells: vec![Cell::default(); width * height],
        }
    }

    /// Width in columns.
    pub fn width(&self) -> usize {
        self.width
    }

    /// Height in rows.
    pub fn height(&self) -> usize {
        self.height
    }

    /// Flat index of a `(row, col)` coordinate. Caller must ensure bounds.
    #[inline]
    fn idx(&self, row: usize, col: usize) -> usize {
        row * self.width + col
    }

    /// The cell at `(row, col)`, or `None` if out of bounds.
    #[inline]
    pub fn cell(&self, row: usize, col: usize) -> Option<&Cell> {
        if row < self.height && col < self.width {
            Some(&self.cells[self.idx(row, col)])
        } else {
            None
        }
    }

    /// Overwrite the cell at `(row, col)`. Out-of-bounds writes are ignored.
    #[inline]
    pub fn set(&mut self, row: usize, col: usize, cell: Cell) {
        if row < self.height && col < self.width {
            let i = self.idx(row, col);
            self.cells[i] = cell;
        }
    }

    /// All cells of one row, or an empty slice if the row is out of bounds.
    pub fn row(&self, row: usize) -> &[Cell] {
        if row < self.height {
            let start = row * self.width;
            &self.cells[start..start + self.width]
        } else {
            &[]
        }
    }

    /// Reset every cell to blank with the given style.
    pub fn clear_with(&mut self, style: Style) {
        let blank = Cell::blank(style);
        for c in &mut self.cells {
            *c = blank;
        }
    }

    /// Reset every cell to the default blank.
    pub fn clear(&mut self) {
        self.clear_with(Style::new());
    }

    /// Resize the grid to new dimensions, resetting all cells to blank.
    ///
    /// Higher layers are responsible for re-rendering content into the new
    /// dimensions; the grid itself does not attempt to reflow. The backing
    /// allocation is reused when the new cell count is no larger.
    pub fn resize(&mut self, width: usize, height: usize) {
        self.width = width;
        self.height = height;
        let needed = width * height;
        self.cells.clear();
        self.cells.resize(needed, Cell::default());
    }

    /// A logical snapshot of the whole grid with content resolved to text.
    pub fn to_screen(&self, pool: &GlyphPool) -> Vec<Vec<ScreenCell>> {
        (0..self.height)
            .map(|r| {
                self.row(r)
                    .iter()
                    .map(|c| ScreenCell {
                        text: pool.text_of(c.glyph),
                        width: c.width,
                        style: c.style,
                    })
                    .collect()
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::glyph::GlyphPool;

    #[test]
    fn new_grid_is_blank() {
        let g = Grid::new(4, 2);
        assert_eq!(g.width(), 4);
        assert_eq!(g.height(), 2);
        for r in 0..2 {
            for c in 0..4 {
                assert!(g.cell(r, c).unwrap().is_blank());
            }
        }
    }

    #[test]
    fn set_and_get_roundtrip() {
        let mut g = Grid::new(3, 3);
        let cell = Cell {
            glyph: Glyph::Char('Z'),
            style: Style::new(),
            width: 1,
        };
        g.set(1, 2, cell);
        assert_eq!(*g.cell(1, 2).unwrap(), cell);
        assert!(g.cell(0, 0).unwrap().is_blank());
    }

    #[test]
    fn out_of_bounds_is_safe() {
        let mut g = Grid::new(2, 2);
        assert!(g.cell(5, 5).is_none());
        g.set(9, 9, Cell::default()); // no panic, no effect
        assert_eq!(g.row(9).len(), 0);
    }

    #[test]
    fn resize_reshapes_and_blanks() {
        let mut g = Grid::new(2, 2);
        g.set(0, 0, Cell { glyph: Glyph::Char('x'), ..Cell::default() });
        g.resize(5, 3);
        assert_eq!(g.width(), 5);
        assert_eq!(g.height(), 3);
        assert!(g.cell(0, 0).unwrap().is_blank());
        assert_eq!(g.row(0).len(), 5);
    }

    #[test]
    fn screen_snapshot_resolves_text() {
        let mut pool = GlyphPool::new();
        let id = pool.intern("é"); // pretend interned cluster
        let mut g = Grid::new(3, 1);
        g.set(0, 0, Cell { glyph: Glyph::Char('h'), ..Cell::default() });
        g.set(0, 1, Cell { glyph: Glyph::Cluster(id), ..Cell::default() });
        // col 2 stays blank
        let screen = g.to_screen(&pool);
        assert_eq!(screen.len(), 1);
        assert_eq!(screen[0][0].text, "h");
        assert_eq!(screen[0][1].text, "é");
        assert_eq!(screen[0][2].text, "");
    }
}
