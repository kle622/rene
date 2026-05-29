//! Rene — a streaming-first terminal rendering core.
//!
//! Rene models a terminal as an append-only **scrollback transcript** plus a
//! pinned **live region** that is re-rendered every frame. It produces the
//! escape sequences needed to bring a real terminal from its previous state to
//! the intended next state while writing as few bytes as possible.
//!
//! This crate is split into:
//! - [`style`] — colors and SGR attributes carried by every cell,
//! - [`glyph`] — compact, interned cell contents,
//! - [`grid`] — the flat row-major cell grid and its logical snapshot.
//!
//! The transcript/live composition and the diffing flush build on these.

pub mod glyph;
pub mod grid;
pub mod style;

use glyph::GlyphPool;
use grid::{Grid, ScreenCell};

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

/// The renderer. Constructed with a width, height, and capability set.
///
/// Holds the composed viewport grid (`frame`) and the glyph pool that interns
/// any multi-codepoint clusters appearing in it. Later work populates the frame
/// from the transcript and live region and diffs it on flush.
#[derive(Debug)]
pub struct Renderer {
    width: usize,
    height: usize,
    caps: Caps,
    pool: GlyphPool,
    frame: Grid,
}

impl Renderer {
    /// Construct a renderer for a terminal of the given dimensions.
    pub fn new(width: usize, height: usize, caps: Caps) -> Self {
        Renderer {
            width,
            height,
            caps,
            pool: GlyphPool::new(),
            frame: Grid::new(width, height),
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

    /// The renderer's intended logical cell grid, one row per viewport row.
    ///
    /// This is the ground truth for testing: it is the frame the renderer
    /// *intends* to show, independent of how `flush()` bytes are interpreted by
    /// a terminal.
    pub fn screen(&self) -> Vec<Vec<ScreenCell>> {
        self.frame.to_screen(&self.pool)
    }

    /// Mutable access to the composed frame grid (used by higher layers).
    #[allow(dead_code)]
    pub(crate) fn frame_mut(&mut self) -> &mut Grid {
        &mut self.frame
    }

    /// Mutable access to the glyph pool (used by higher layers).
    #[allow(dead_code)]
    pub(crate) fn pool_mut(&mut self) -> &mut GlyphPool {
        &mut self.pool
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constructs_with_dimensions() {
        let r = Renderer::new(80, 24, Caps::default());
        assert_eq!(r.width(), 80);
        assert_eq!(r.height(), 24);
        assert!(r.caps().synchronized_output);
    }

    #[test]
    fn screen_is_viewport_sized_and_blank() {
        let r = Renderer::new(10, 3, Caps::default());
        let screen = r.screen();
        assert_eq!(screen.len(), 3);
        assert_eq!(screen[0].len(), 10);
        assert!(screen
            .iter()
            .all(|row| row.iter().all(|c| c.text.is_empty())));
    }
}
