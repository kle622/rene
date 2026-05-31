//! Cell styling: colors and text attributes (SGR state).
//!
//! Styles are small and `Copy` so they live inline in every grid cell without
//! heap traffic. Colors cover the three families a terminal understands:
//! the default (terminal-decided) color, the 256-color palette (which also
//! covers the basic 16), and 24-bit truecolor.

use bitflags::bitflags;

/// A foreground or background color.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Color {
    /// The terminal's default color (no explicit SGR color set).
    #[default]
    Default,
    /// A palette color, `0..=255` (covers the basic 16 and the 256-color cube).
    Ansi(u8),
    /// 24-bit truecolor.
    Rgb(u8, u8, u8),
}

bitflags! {
    /// Boolean SGR text attributes.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
    pub struct Attrs: u16 {
        const BOLD          = 1 << 0;
        const DIM           = 1 << 1;
        const ITALIC        = 1 << 2;
        const UNDERLINE     = 1 << 3;
        const BLINK         = 1 << 4;
        const INVERSE       = 1 << 5;
        const HIDDEN        = 1 << 6;
        const STRIKETHROUGH = 1 << 7;
    }
}

/// The complete visual style of a cell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Style {
    pub fg: Color,
    pub bg: Color,
    pub attrs: Attrs,
}

impl Style {
    /// A style with default colors and no attributes.
    pub const fn new() -> Self {
        Style {
            fg: Color::Default,
            bg: Color::Default,
            attrs: Attrs::empty(),
        }
    }

    /// Whether this style is the terminal default (nothing to emit).
    pub fn is_default(&self) -> bool {
        self.fg == Color::Default && self.bg == Color::Default && self.attrs.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_style_is_default() {
        assert!(Style::default().is_default());
        assert!(Style::new().is_default());
    }

    #[test]
    fn colored_style_is_not_default() {
        let s = Style {
            fg: Color::Ansi(1),
            ..Style::new()
        };
        assert!(!s.is_default());
    }

    #[test]
    fn attrs_compose() {
        let a = Attrs::BOLD | Attrs::UNDERLINE;
        assert!(a.contains(Attrs::BOLD));
        assert!(a.contains(Attrs::UNDERLINE));
        assert!(!a.contains(Attrs::ITALIC));
    }
}
