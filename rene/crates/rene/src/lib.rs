//! Rene — a streaming-first terminal rendering core.
//!
//! Rene models a terminal as an append-only **scrollback transcript** plus a
//! pinned **live region** that is re-rendered every frame, and produces the
//! escape sequences needed to bring a real terminal from its previous state to
//! the intended next state while writing as few bytes as possible.
//!
//! ## Model
//!
//! - [`Renderer::append`] feeds the transcript. Text up to a `\n` completes a
//!   transcript line; the trailing remainder is an *open line* still being
//!   streamed. Completed lines become permanent terminal scrollback on the next
//!   flush and are never rewritten — this is the streaming win over Ink, which
//!   re-renders the whole frame every update.
//! - [`Renderer::set_live`] replaces the live region (input box, status,
//!   spinner). The live region plus any open transcript line form the *dynamic
//!   block* at the bottom, which `flush()` erases and redraws each frame.
//! - [`Renderer::screen`] returns the intended logical grid (the viewport),
//!   independent of how `flush()` bytes are interpreted by a terminal.
//!
//! Crate layout: [`style`], [`glyph`], [`grid`] (the data model), [`layout`]
//! (text → rows), and [`ansi`] (control-sequence builders).

pub mod ansi;
pub mod glyph;
pub mod grid;
pub mod layout;
pub mod style;

use std::collections::VecDeque;

use glyph::GlyphPool;
use grid::{Cell, Grid, ScreenCell};
use style::Style;

/// Terminal capability flags supplied at construction time.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Caps {
    /// Terminal understands DEC mode 2026 synchronized output.
    pub synchronized_output: bool,
}

impl Default for Caps {
    fn default() -> Self {
        Caps {
            synchronized_output: true,
        }
    }
}

/// The streaming terminal renderer.
#[derive(Debug)]
pub struct Renderer {
    width: usize,
    height: usize,
    caps: Caps,

    // --- transcript ---
    /// The current incomplete transcript line (no trailing newline yet).
    open_line: String,
    /// Completed transcript lines not yet emitted by `flush()`.
    pending_lines: Vec<String>,
    /// Already-flushed transcript lines, kept as raw logical lines and bounded
    /// to the viewport so `screen()` can reconstruct the visible region without
    /// retaining all of history. Older lines have scrolled out of view and into
    /// the terminal's own scrollback, which we never rewrite. Stored as raw text
    /// (not pre-rendered cells) so they re-layout correctly after a resize and
    /// so grapheme-cluster interning is local to each frame.
    committed: VecDeque<String>,

    // --- live region ---
    /// Current live-region content, re-rendered every frame.
    live: String,

    // --- flush bookkeeping ---
    /// Rows the dynamic block currently occupies on the physical terminal.
    dynamic_rows_on_screen: usize,
    /// A resize happened since the last flush; the next flush fully redraws.
    pending_resize: bool,
}

impl Renderer {
    /// Construct a renderer for a terminal of the given dimensions.
    pub fn new(width: usize, height: usize, caps: Caps) -> Self {
        Renderer {
            width,
            height,
            caps,
            open_line: String::new(),
            pending_lines: Vec::new(),
            committed: VecDeque::new(),
            live: String::new(),
            dynamic_rows_on_screen: 0,
            pending_resize: false,
        }
    }

    /// Current viewport width in columns.
    pub fn width(&self) -> usize {
        self.width
    }

    /// Current viewport height in rows.
    pub fn height(&self) -> usize {
        self.height
    }

    /// Capabilities this renderer was constructed with.
    pub fn caps(&self) -> Caps {
        self.caps
    }

    /// Append content to the scrollback transcript.
    ///
    /// Each `\n` completes the open transcript line; the text after the last
    /// `\n` extends the open line, which keeps streaming until its own newline
    /// arrives. A trailing `\r` on a completed line is dropped so `\r\n` input
    /// behaves like `\n`.
    pub fn append(&mut self, content: &str) {
        let mut segs = content.split('\n');
        // The first segment continues the current open line.
        if let Some(first) = segs.next() {
            self.open_line.push_str(first);
        }
        for seg in segs {
            // A newline preceded this segment, so the open line is complete.
            let mut line = std::mem::take(&mut self.open_line);
            if line.ends_with('\r') {
                line.pop();
            }
            self.pending_lines.push(line);
            self.open_line.push_str(seg);
        }
    }

    /// Replace the live region with new content.
    pub fn set_live(&mut self, content: &str) {
        self.live.clear();
        self.live.push_str(content);
    }

    /// Resize the viewport. The next flush fully redraws to the new geometry.
    pub fn resize(&mut self, width: usize, height: usize) {
        if width == self.width && height == self.height {
            return;
        }
        self.width = width;
        self.height = height;
        self.pending_resize = true;
        self.trim_history();
    }

    /// The renderer's intended logical cell grid: the visible viewport.
    ///
    /// Composes history, not-yet-flushed transcript lines, the open line, and
    /// the live region, then takes the bottom `height` rows (top-aligned with
    /// blank fill until the stream has produced enough rows to scroll). Layout
    /// interns grapheme clusters into a frame-local pool that is resolved
    /// immediately, so the snapshot owns all of its text.
    pub fn screen(&self) -> Vec<Vec<ScreenCell>> {
        let mut pool = GlyphPool::new();
        let committed = self.render_lines(self.committed.iter(), &mut pool);
        let perm = self.render_lines(self.pending_lines.iter(), &mut pool);
        let dynamic = self.render_dynamic(&mut pool);

        let total = committed.len() + perm.len() + dynamic.len();
        let combined = committed.iter().chain(perm.iter()).chain(dynamic.iter());

        let mut grid = Grid::new(self.width, self.height);
        let skip = total.saturating_sub(self.height);
        for (r, row) in combined.skip(skip).take(self.height).enumerate() {
            place_row(&mut grid, r, row);
        }
        grid.to_screen(&pool)
    }

    /// Produce the bytes to write to the terminal to realize all changes since
    /// the last flush, then commit the transcript lines emitted this round.
    pub fn flush(&mut self) -> Vec<u8> {
        let mut pool = GlyphPool::new();
        let perm = self.render_lines(self.pending_lines.iter(), &mut pool);
        let dynamic = self.render_dynamic(&mut pool);

        let mut body: Vec<u8> = Vec::new();

        if self.pending_resize {
            let committed = self.render_lines(self.committed.iter(), &mut pool);
            self.emit_full_redraw(&committed, &perm, &dynamic, &pool, &mut body);
        } else {
            self.emit_incremental(&perm, &dynamic, &pool, &mut body);
        }

        // Commit: flushed transcript lines join history as raw text; the dynamic
        // block is now what occupies the bottom of the screen.
        for line in self.pending_lines.drain(..) {
            self.committed.push_back(line);
        }
        self.trim_history();
        self.dynamic_rows_on_screen = dynamic.len().min(self.height);
        self.pending_resize = false;

        // Wrap in synchronized output so the terminal swaps the frame atomically
        // (no tearing). Skip the wrapper when there is nothing to write.
        if body.is_empty() {
            return body;
        }
        let mut out = Vec::with_capacity(body.len() + 16);
        if self.caps.synchronized_output {
            ansi::begin_sync(&mut out);
        }
        out.extend_from_slice(&body);
        if self.caps.synchronized_output {
            ansi::end_sync(&mut out);
        }
        out
    }

    // --- internals ---

    /// Incremental update: erase the old dynamic block in place, emit newly
    /// completed transcript lines (which scroll into permanent history), then
    /// redraw the dynamic block. Leaves the cursor at the end of the last
    /// dynamic row, or on a fresh line when the dynamic block is empty.
    fn emit_incremental(
        &self,
        perm: &[Vec<Cell>],
        dynamic: &[Vec<Cell>],
        pool: &GlyphPool,
        out: &mut Vec<u8>,
    ) {
        if self.dynamic_rows_on_screen > 0 {
            ansi::cr(out);
            ansi::cursor_up(out, (self.dynamic_rows_on_screen - 1) as u32);
            ansi::erase_below(out);
        }
        for row in perm {
            layout::render_row_text(row, pool, out);
            ansi::crlf(out);
        }
        for (i, row) in dynamic.iter().enumerate() {
            if i > 0 {
                ansi::crlf(out);
            }
            layout::render_row_text(row, pool, out);
        }
    }

    /// Full redraw after a resize: clear the screen, home the cursor, and paint
    /// the whole viewport. Best-effort — a terminal may have reflowed scrollback
    /// on resize, so we repaint the visible region deterministically rather than
    /// trust the prior geometry.
    fn emit_full_redraw(
        &self,
        committed: &[Vec<Cell>],
        perm: &[Vec<Cell>],
        dynamic: &[Vec<Cell>],
        pool: &GlyphPool,
        out: &mut Vec<u8>,
    ) {
        ansi::erase_all(out);
        ansi::cursor_home(out);

        let total = committed.len() + perm.len() + dynamic.len();
        let combined: Vec<&Vec<Cell>> = committed
            .iter()
            .chain(perm.iter())
            .chain(dynamic.iter())
            .collect();
        let skip = total.saturating_sub(self.height);
        let visible = &combined[skip..];
        for (i, row) in visible.iter().enumerate() {
            if i > 0 {
                ansi::crlf(out);
            }
            layout::render_row_text(row, pool, out);
        }
    }

    /// Render the dynamic block: the open transcript line (if any) followed by
    /// the live region (if any).
    fn render_dynamic(&self, pool: &mut GlyphPool) -> Vec<Vec<Cell>> {
        let mut rows = Vec::new();
        if !self.open_line.is_empty() {
            rows.append(&mut layout::layout_line(
                &self.open_line,
                self.width,
                Style::new(),
                pool,
            ));
        }
        if !self.live.is_empty() {
            rows.append(&mut layout::layout_text(&self.live, self.width, Style::new(), pool));
        }
        rows
    }

    /// Render a sequence of completed logical lines to physical rows.
    fn render_lines<'a>(
        &self,
        lines: impl Iterator<Item = &'a String>,
        pool: &mut GlyphPool,
    ) -> Vec<Vec<Cell>> {
        let mut rows = Vec::new();
        for line in lines {
            rows.append(&mut layout::layout_line(line, self.width, Style::new(), pool));
        }
        rows
    }

    /// Keep committed history bounded to the viewport height (in logical lines,
    /// which is always at least `height` rows — enough to fill the viewport).
    fn trim_history(&mut self) {
        while self.committed.len() > self.height {
            self.committed.pop_front();
        }
    }
}

/// Copy a laid-out row into grid row `r`, truncating or blank-padding to width.
fn place_row(grid: &mut Grid, r: usize, row: &[Cell]) {
    let w = grid.width();
    for c in 0..w {
        let cell = row.get(c).copied().unwrap_or_default();
        grid.set(r, c, cell);
    }
}

#[cfg(test)]
mod tests;
