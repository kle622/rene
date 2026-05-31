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
pub mod sgr;
pub mod style;

use std::collections::VecDeque;

use glyph::{Glyph, GlyphPool};
use grid::{Cell, Grid, Rows, ScreenCell};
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
    /// Prebuilt live-region rows from the structured cell path
    /// ([`Renderer::set_live_cells`]), with multi-scalar clusters interned into
    /// `self.pool`. When present this supersedes `live`: the dynamic frame copies
    /// these rows directly instead of re-laying-out and re-parsing a styled
    /// string (the JS layer already segmented + styled them). `None` until the
    /// first structured frame, and reset to `None` by a string [`set_live`].
    ///
    /// [`set_live`]: Renderer::set_live
    live_rows: Option<Rows>,

    // --- flush bookkeeping ---
    /// Persistent glyph pool. Interning is stable across frames so dynamic-block
    /// cells can be compared between flushes by value (cluster ids match).
    pool: GlyphPool,
    /// Reusable flat buffers, cleared and refilled each flush so steady-state
    /// streaming performs no per-frame row allocation. `dyn_front` holds the
    /// dynamic block currently on screen (diffed against next frame);
    /// `dyn_back` is scratch for the new dynamic block (swapped each flush);
    /// `perm_buf` holds the freshly-completed transcript rows; `body_buf` is the
    /// output byte scratch.
    perm_buf: Rows,
    dyn_front: Rows,
    dyn_back: Rows,
    body_buf: Vec<u8>,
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
            live_rows: None,
            pool: GlyphPool::new(),
            perm_buf: Rows::new(),
            dyn_front: Rows::new(),
            dyn_back: Rows::new(),
            body_buf: Vec::new(),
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

    /// Replace the live region with new content (string path). Clears any
    /// structured live rows so the string supersedes them.
    pub fn set_live(&mut self, content: &str) {
        self.live.clear();
        self.live.push_str(content);
        self.live_rows = None;
    }

    /// Replace the live region with prebuilt, pre-segmented cells (structured
    /// path). The JS layer sends, for the whole live frame:
    /// - `text`: UTF-8 bytes of every glyph cluster concatenated (lead glyphs and
    ///   interior-gap spaces; wide-glyph continuations contribute no bytes);
    /// - `glyph_offsets`: `glyph_count + 1` byte offsets into `text` (glyph `i`
    ///   spans `[offsets[i], offsets[i + 1])`);
    /// - `row_lengths`: glyphs per physical row (its length is the row count);
    /// - `styles`: the distinct cell styles, already parsed from SGR;
    /// - `style_index`: per-glyph index into `styles`.
    ///
    /// Each cluster's display width is measured here (exactly as the string path
    /// measures it), so wide glyphs expand to a lead + continuation cell and the
    /// emitted bytes stay identical to the string path — only grapheme
    /// segmentation and SGR parsing are skipped. Multi-scalar clusters intern
    /// into `self.pool`, so ids stay stable across frames for the dynamic diff.
    pub fn set_live_cells(
        &mut self,
        text: &[u8],
        glyph_offsets: &[u32],
        row_lengths: &[u16],
        styles: &[Style],
        style_index: &[u16],
    ) {
        let mut rows = self.live_rows.take().unwrap_or_default();
        rows.clear();
        let mut gi = 0usize;
        for &rlen in row_lengths {
            rows.begin_row();
            for _ in 0..rlen {
                let start = glyph_offsets.get(gi).copied().unwrap_or(0) as usize;
                let end = glyph_offsets.get(gi + 1).copied().unwrap_or(start as u32) as usize;
                let cluster = text.get(start..end).and_then(|b| std::str::from_utf8(b).ok()).unwrap_or("");
                let style = style_index
                    .get(gi)
                    .and_then(|&si| styles.get(si as usize))
                    .copied()
                    .unwrap_or_default();
                layout::push_cluster_into(&mut rows, cluster, style, &mut self.pool);
                gi += 1;
            }
        }
        self.live_rows = Some(rows);
        self.live.clear();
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
        // `screen()` is `&self` and not on the per-frame hot path, so it lays
        // out into local buffers against a frame-local pool.
        let mut pool = GlyphPool::new();
        let mut committed = Rows::new();
        self.render_lines_into(&mut committed, self.committed.iter(), &mut pool);
        let mut perm = Rows::new();
        self.render_lines_into(&mut perm, self.pending_lines.iter(), &mut pool);
        let mut dynamic = Rows::new();
        // Frame-local pool: re-intern prebuilt live clusters from the persistent
        // pool (which `screen()` does not take) so they resolve here.
        self.render_dynamic_into(&mut dynamic, &mut pool, Some(&self.pool));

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
        // Take the persistent pool and the reusable flat buffers out of `self`
        // so we can fill them while reading `&self`; all are restored before
        // returning. `clear()` keeps each buffer's allocation, so steady-state
        // streaming does no per-frame row allocation.
        let mut pool = std::mem::take(&mut self.pool);
        let mut perm = std::mem::take(&mut self.perm_buf);
        let mut back = std::mem::take(&mut self.dyn_back);
        let front = std::mem::take(&mut self.dyn_front); // previous frame's dynamic block
        let mut body = std::mem::take(&mut self.body_buf);
        perm.clear();
        back.clear();
        body.clear();

        self.render_lines_into(&mut perm, self.pending_lines.iter(), &mut pool);
        // `pool` is the taken persistent pool, which already holds the prebuilt
        // live clusters' ids, so they copy verbatim (no re-intern needed).
        self.render_dynamic_into(&mut back, &mut pool, None);

        if self.pending_resize {
            let mut committed = Rows::new();
            self.render_lines_into(&mut committed, self.committed.iter(), &mut pool);
            self.emit_full_redraw(&committed, &perm, &back, &pool, &mut body);
        } else if !perm.is_empty() || self.dynamic_rows_on_screen == 0 {
            // A transcript scroll (perm lines push everything up) or the first
            // paint: erase any old dynamic block, emit the permanent lines, and
            // repaint the dynamic block in full.
            self.emit_incremental(&perm, &back, &pool, &mut body);
        } else {
            // Pure dynamic-block update in place: diff against the previous
            // frame and emit only the cells that changed.
            self.emit_diff(&front, &back, &pool, &mut body);
        }

        // Commit: flushed transcript lines join history as raw text; the dynamic
        // block is now what occupies the bottom of the screen.
        for line in self.pending_lines.drain(..) {
            self.committed.push_back(line);
        }
        self.trim_history();
        self.dynamic_rows_on_screen = back.len();
        self.pending_resize = false;

        // Swap: the new dynamic block becomes the front (compared next frame);
        // the old front's buffer is recycled as the next scratch.
        self.dyn_front = back;
        self.dyn_back = front;
        self.perm_buf = perm;
        self.pool = pool;

        // Wrap in synchronized output so the terminal swaps the frame atomically
        // (no tearing). The payload Vec is the one unavoidable per-frame
        // allocation (ownership transfers to the caller); the scratch is reused.
        let result = if body.is_empty() {
            Vec::new()
        } else if self.caps.synchronized_output {
            let mut out = Vec::with_capacity(body.len() + 16);
            ansi::begin_sync(&mut out);
            out.extend_from_slice(&body);
            ansi::end_sync(&mut out);
            out
        } else {
            body.clone()
        };
        self.body_buf = body;
        result
    }

    // --- internals ---

    /// Incremental update: erase the old dynamic block in place, emit newly
    /// completed transcript lines (which scroll into permanent history), then
    /// redraw the dynamic block. Leaves the cursor at the end of the last
    /// dynamic row, or on a fresh line when the dynamic block is empty.
    fn emit_incremental(&self, perm: &Rows, dynamic: &Rows, pool: &GlyphPool, out: &mut Vec<u8>) {
        if self.dynamic_rows_on_screen > 0 {
            ansi::cr(out);
            ansi::cursor_up(out, (self.dynamic_rows_on_screen - 1) as u32);
            ansi::erase_below(out);
        }
        for row in perm.iter() {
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

    /// In-place dynamic-block update: diff the new block against `prev_dynamic`
    /// and emit only the cells that changed, navigating with cursor moves. Used
    /// when no transcript scroll happened this frame, which is the common case
    /// for a live region that ticks every frame (spinner, status, input box).
    ///
    /// On entry the cursor rests on the last row of the previous dynamic block
    /// (the standing invariant); on exit it is returned there.
    fn emit_diff(&self, prev: &Rows, new: &Rows, pool: &GlyphPool, out: &mut Vec<u8>) {
        let prev_rows = prev.len();
        let overlap = prev_rows.min(new.len());

        // An entirely unchanged frame writes nothing at all.
        let changed = new.len() != prev_rows
            || (0..overlap).any(|r| !cells_equal(prev.row(r), new.row(r)));
        if !changed {
            return;
        }

        // The cursor rests on the last dynamic row (the standing invariant);
        // `cr` pins it to a known column without a vertical move, so changes on
        // the bottom rows cost no navigation at all.
        ansi::cr(out);
        let mut cur = DiffCursor {
            row: prev_rows - 1,
            col: 0,
        };

        // Diff rows present in both the old and new block.
        for r in 0..overlap {
            let p = prev.row(r);
            let n = new.row(r);
            if cells_equal(p, n) {
                continue;
            }
            diff_row(&mut cur, r, p, n, pool, out);
        }

        if new.len() > prev_rows {
            // The block grew: append the extra rows below with real newlines so
            // the terminal scrolls them into existence (cursor-down won't).
            cur.move_to(out, prev_rows.saturating_sub(1), 0);
            for r in prev_rows..new.len() {
                ansi::crlf(out);
                layout::render_row_text(new.row(r), pool, out);
            }
            cur.row = new.len() - 1;
        } else if new.len() < prev_rows {
            // The block shrank: clear the now-stale rows from the first removed
            // row to the end of the display in one erase.
            cur.move_to(out, new.len(), 0);
            ansi::erase_below(out);
        }

        // Restore the cursor to the last dynamic row (the standing invariant).
        // Only the row matters — the next flush issues `cr` before navigating,
        // so the resting column is irrelevant and not worth a sequence to fix.
        if !new.is_empty() {
            cur.move_to_row(out, new.len() - 1);
        }
    }

    /// Full redraw after a resize: clear the screen, home the cursor, and paint
    /// the whole viewport. Best-effort — a terminal may have reflowed scrollback
    /// on resize, so we repaint the visible region deterministically rather than
    /// trust the prior geometry.
    fn emit_full_redraw(
        &self,
        committed: &Rows,
        perm: &Rows,
        dynamic: &Rows,
        pool: &GlyphPool,
        out: &mut Vec<u8>,
    ) {
        ansi::erase_all(out);
        ansi::cursor_home(out);

        let total = committed.len() + perm.len() + dynamic.len();
        let skip = total.saturating_sub(self.height);
        let mut first = true;
        for row in committed
            .iter()
            .chain(perm.iter())
            .chain(dynamic.iter())
            .skip(skip)
        {
            if !first {
                ansi::crlf(out);
            }
            layout::render_row_text(row, pool, out);
            first = false;
        }
    }

    /// Render the dynamic block into `rows`: the open transcript line (if any)
    /// followed by the live region (if any).
    ///
    /// When both are empty the block is a single blank row: that row is the
    /// cursor's own line. A completed transcript line ends in `\n`, which leaves
    /// the cursor on a fresh line below it — so after `"line\n"` the visible
    /// result is the line *plus* a trailing blank line, exactly as a real
    /// terminal shows (and the line scrolls up to make room for it at the
    /// bottom). Omitting this row desynchronizes `screen()` from the terminal at
    /// the scroll boundary.
    ///
    /// `reintern_from` controls how prebuilt live clusters (from the structured
    /// path) are copied: `None` means the target `pool` already holds their ids
    /// (the flush path, where `pool` *is* the persistent pool), so cells copy
    /// verbatim; `Some(src)` re-interns each cluster's text from `src` into
    /// `pool` (the `screen()` path, whose frame-local pool lacks those ids).
    fn render_dynamic_into(&self, rows: &mut Rows, pool: &mut GlyphPool, reintern_from: Option<&GlyphPool>) {
        if !self.open_line.is_empty() {
            layout::layout_line_into(rows, &self.open_line, self.width, Style::new(), pool);
        }
        if let Some(live) = &self.live_rows {
            copy_live_rows(live, rows, pool, reintern_from);
        } else if !self.live.is_empty() {
            layout::layout_text_into(rows, &self.live, self.width, Style::new(), pool);
        }
        if rows.is_empty() {
            rows.begin_row(); // the cursor's own (blank) line
        }
    }

    /// Render a sequence of completed logical lines into `rows`.
    fn render_lines_into<'a>(
        &self,
        rows: &mut Rows,
        lines: impl Iterator<Item = &'a String>,
        pool: &mut GlyphPool,
    ) {
        for line in lines {
            layout::layout_line_into(rows, line, self.width, Style::new(), pool);
        }
    }

    /// Keep committed history bounded to the viewport height (in logical lines,
    /// which is always at least `height` rows — enough to fill the viewport).
    fn trim_history(&mut self) {
        while self.committed.len() > self.height {
            self.committed.pop_front();
        }
    }
}

/// Copy prebuilt live rows into `dst`, optionally re-interning their clusters.
///
/// `Char`/`Blank`/`Continuation` glyphs copy verbatim. `Cluster` glyphs copy
/// verbatim when `reintern_from` is `None` (the destination pool already holds
/// the id), or are resolved from `src` and re-interned into `pool` when
/// `Some(src)` — so a frame-local pool can render clusters that were interned
/// into the renderer's persistent pool at `set_live_cells` time.
fn copy_live_rows(live: &Rows, dst: &mut Rows, pool: &mut GlyphPool, reintern_from: Option<&GlyphPool>) {
    for i in 0..live.len() {
        dst.begin_row();
        for &cell in live.row(i) {
            let glyph = match (cell.glyph, reintern_from) {
                (Glyph::Cluster(id), Some(src)) => Glyph::Cluster(pool.intern(src.resolve(id))),
                (g, _) => g,
            };
            dst.push_cell(Cell { glyph, ..cell });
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

/// Tracks the cursor's position within the dynamic block (0-based) so moves can
/// be emitted relative to where the cursor already is.
struct DiffCursor {
    row: usize,
    col: usize,
}

impl DiffCursor {
    /// Move to `(row, col)` with the fewest sequences: a vertical move (which
    /// preserves the column) followed by an absolute column set if needed.
    fn move_to(&mut self, out: &mut Vec<u8>, row: usize, col: usize) {
        if row > self.row {
            ansi::cursor_down(out, (row - self.row) as u32);
        } else if row < self.row {
            ansi::cursor_up(out, (self.row - row) as u32);
        }
        if col != self.col {
            ansi::cursor_to_col(out, (col + 1) as u32);
        }
        self.row = row;
        self.col = col;
    }

    /// Move only vertically to `row`, leaving the column where it is.
    fn move_to_row(&mut self, out: &mut Vec<u8>, row: usize) {
        if row > self.row {
            ansi::cursor_down(out, (row - self.row) as u32);
        } else if row < self.row {
            ansi::cursor_up(out, (self.row - row) as u32);
        }
        self.row = row;
    }
}

/// The cell at column `c`, or a default blank if `c` is past the row's end.
#[inline]
fn cell_at(row: &[Cell], c: usize) -> Cell {
    row.get(c).copied().unwrap_or_default()
}

/// Whether two rows are visually identical, treating trailing blanks as equal
/// regardless of either row's stored length.
fn cells_equal(p: &[Cell], n: &[Cell]) -> bool {
    let w = p.len().max(n.len());
    (0..w).all(|c| cell_at(p, c) == cell_at(n, c))
}

/// Emit the minimal update for one changed row: reposition to the first changed
/// column, then either clear to end of line (when the rest of the new row is
/// blank) or overwrite the changed span. Spans are expanded to whole glyphs so
/// a wide character's lead and continuation columns stay together.
fn diff_row(cur: &mut DiffCursor, r: usize, p: &[Cell], n: &[Cell], pool: &GlyphPool, out: &mut Vec<u8>) {
    let width = p.len().max(n.len());
    let Some(first) = (0..width).find(|&c| cell_at(n, c) != cell_at(p, c)) else {
        return; // identical
    };

    // If everything from the first change onward is blank, a single erase is
    // cheaper than writing spaces.
    if (first..width).all(|c| cell_at(n, c).is_blank()) {
        cur.move_to(out, r, first);
        ansi::erase_to_eol(out);
        return;
    }

    let last = (first..width)
        .rev()
        .find(|&c| cell_at(n, c) != cell_at(p, c))
        .unwrap();

    // Expand the span to whole glyphs.
    let mut start = first;
    if cell_at(n, start).is_continuation() && start > 0 {
        start -= 1;
    }
    let mut end = last;
    if cell_at(n, end).width == 2 {
        end += 1; // include the trailing continuation column
    }

    cur.move_to(out, r, start);
    let mut style = Style::new();
    for c in start..=end {
        let cell = cell_at(n, c);
        if cell.style != style {
            sgr::write_set(cell.style, out);
            style = cell.style;
        }
        layout::emit_glyph(cell.glyph, pool, out);
    }
    if !style.is_default() {
        sgr::write_reset(out);
    }
    cur.col = end + 1;
}

#[cfg(test)]
mod tests;
