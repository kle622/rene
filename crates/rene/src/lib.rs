//! Rene — a streaming-first terminal rendering core.
//!
//! Rene models a terminal as an append-only **scrollback transcript** plus a
//! pinned **live region** that is re-rendered every frame. It produces the
//! escape sequences needed to bring a real terminal from its previous state to
//! the intended next state while writing as few bytes as possible.
//!
//! This module is the scaffold; the grid model, transcript/live semantics, and
//! diffing flush are built out in subsequent work.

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
#[derive(Debug)]
pub struct Renderer {
    width: usize,
    height: usize,
    caps: Caps,
}

impl Renderer {
    /// Construct a renderer for a terminal of the given dimensions.
    pub fn new(width: usize, height: usize, caps: Caps) -> Self {
        Renderer {
            width,
            height,
            caps,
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
}
