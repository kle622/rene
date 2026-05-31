//! SGR (Select Graphic Rendition) parsing and emission.
//!
//! Incoming content (e.g. from Ink, which colors text with chalk) carries SGR
//! escape sequences. To match Ink's visible result while keeping correct cell
//! widths and minimal diffs, Rene parses those sequences into per-cell [`Style`]
//! during layout, then re-emits SGR on flush. This module is the parse/emit
//! pair; wiring into layout and the flush paths lives in those modules.

use crate::style::{Attrs, Color, Style};

/// Apply a list of SGR parameters to `style` (e.g. the `1;31` in `ESC[1;31m`).
/// Handles attributes, the 16 basic colors, bright colors, the 256-color
/// palette (`38;5;n` / `48;5;n`), and truecolor (`38;2;r;g;b` / `48;2;r;g;b`).
pub fn apply_params(params: &[u16], style: &mut Style) {
    let mut i = 0;
    while i < params.len() {
        let p = params[i];
        match p {
            0 => *style = Style::new(),
            1 => style.attrs.insert(Attrs::BOLD),
            2 => style.attrs.insert(Attrs::DIM),
            3 => style.attrs.insert(Attrs::ITALIC),
            4 => style.attrs.insert(Attrs::UNDERLINE),
            5 => style.attrs.insert(Attrs::BLINK),
            7 => style.attrs.insert(Attrs::INVERSE),
            8 => style.attrs.insert(Attrs::HIDDEN),
            9 => style.attrs.insert(Attrs::STRIKETHROUGH),
            22 => style.attrs.remove(Attrs::BOLD | Attrs::DIM),
            23 => style.attrs.remove(Attrs::ITALIC),
            24 => style.attrs.remove(Attrs::UNDERLINE),
            25 => style.attrs.remove(Attrs::BLINK),
            27 => style.attrs.remove(Attrs::INVERSE),
            28 => style.attrs.remove(Attrs::HIDDEN),
            29 => style.attrs.remove(Attrs::STRIKETHROUGH),
            30..=37 => style.fg = Color::Ansi((p - 30) as u8),
            38 => i += parse_extended(&params[i..], &mut style.fg),
            39 => style.fg = Color::Default,
            40..=47 => style.bg = Color::Ansi((p - 40) as u8),
            48 => i += parse_extended(&params[i..], &mut style.bg),
            49 => style.bg = Color::Default,
            90..=97 => style.fg = Color::Ansi((p - 90 + 8) as u8),
            100..=107 => style.bg = Color::Ansi((p - 100 + 8) as u8),
            _ => {}
        }
        i += 1;
    }
}

/// Parse a `38`/`48` extended-color run starting at `params[0]` (the 38/48).
/// Sets `out` and returns how many *extra* params were consumed beyond the lead.
fn parse_extended(params: &[u16], out: &mut Color) -> usize {
    match params.get(1) {
        Some(5) => {
            if let Some(&n) = params.get(2) {
                *out = Color::Ansi(n as u8);
                return 2;
            }
            1
        }
        Some(2) => {
            if let (Some(&r), Some(&g), Some(&b)) = (params.get(2), params.get(3), params.get(4)) {
                *out = Color::Rgb(r as u8, g as u8, b as u8);
                return 4;
            }
            1
        }
        _ => 0,
    }
}

fn push_u16(out: &mut Vec<u8>, mut n: u16) {
    if n == 0 {
        out.push(b'0');
        return;
    }
    let mut buf = [0u8; 5];
    let mut i = buf.len();
    while n > 0 {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
    }
    out.extend_from_slice(&buf[i..]);
}

fn push_color(out: &mut Vec<u8>, color: Color, base: u8, bright_base: u8, ext: u8) {
    match color {
        Color::Default => {}
        Color::Ansi(n) if n < 8 => {
            out.push(b';');
            push_u16(out, (base + n) as u16);
        }
        Color::Ansi(n) if n < 16 => {
            out.push(b';');
            push_u16(out, (bright_base + (n - 8)) as u16);
        }
        Color::Ansi(n) => {
            out.push(b';');
            push_u16(out, ext as u16);
            out.extend_from_slice(b";5;");
            push_u16(out, n as u16);
        }
        Color::Rgb(r, g, b) => {
            out.push(b';');
            push_u16(out, ext as u16);
            out.extend_from_slice(b";2;");
            push_u16(out, r as u16);
            out.push(b';');
            push_u16(out, g as u16);
            out.push(b';');
            push_u16(out, b as u16);
        }
    }
}

/// Emit the SGR sequence that sets `style` from a clean slate. Always begins
/// with a reset (`0`) so it is self-contained regardless of prior state.
pub fn write_set(style: Style, out: &mut Vec<u8>) {
    out.extend_from_slice(b"\x1b[0");
    if style.attrs.contains(Attrs::BOLD) {
        out.extend_from_slice(b";1");
    }
    if style.attrs.contains(Attrs::DIM) {
        out.extend_from_slice(b";2");
    }
    if style.attrs.contains(Attrs::ITALIC) {
        out.extend_from_slice(b";3");
    }
    if style.attrs.contains(Attrs::UNDERLINE) {
        out.extend_from_slice(b";4");
    }
    if style.attrs.contains(Attrs::BLINK) {
        out.extend_from_slice(b";5");
    }
    if style.attrs.contains(Attrs::INVERSE) {
        out.extend_from_slice(b";7");
    }
    if style.attrs.contains(Attrs::HIDDEN) {
        out.extend_from_slice(b";8");
    }
    if style.attrs.contains(Attrs::STRIKETHROUGH) {
        out.extend_from_slice(b";9");
    }
    push_color(out, style.fg, 30, 90, 38);
    push_color(out, style.bg, 40, 100, 48);
    out.push(b'm');
}

/// Emit a bare reset (`ESC[0m`).
pub fn write_reset(out: &mut Vec<u8>) {
    out.extend_from_slice(b"\x1b[0m");
}

/// Parse a single SGR open sequence (`ESC [ params m`) into a [`Style`], applied
/// from the default. Used by the structured live-cell path: the JS layer sends
/// each distinct cell style as exactly the SGR sequence it would otherwise have
/// inlined (`styleToOpen`), so parsing it from a clean slate reproduces the same
/// per-cell `Style` the inline scanner in `layout` would have produced (which
/// always resets between styles). An empty or malformed sequence is the default.
pub fn parse_sequence(seq: &str) -> Style {
    let mut style = Style::new();
    let bytes = seq.as_bytes();
    if bytes.len() < 3 || bytes[0] != 0x1b || bytes[1] != b'[' {
        return style; // "" or not a CSI sequence → default
    }
    let mut params: Vec<u16> = Vec::new();
    let mut num: u32 = 0;
    let mut has_digit = false;
    let mut i = 2;
    while i < bytes.len() {
        let c = bytes[i];
        if c.is_ascii_digit() {
            num = num.saturating_mul(10).saturating_add((c - b'0') as u32);
            has_digit = true;
        } else if c == b';' {
            params.push(num.min(u16::MAX as u32) as u16);
            num = 0;
            has_digit = false;
        } else if c == b'm' {
            if has_digit || !params.is_empty() {
                params.push(num.min(u16::MAX as u32) as u16);
            } else {
                params.push(0); // `ESC[m` == `ESC[0m`
            }
            apply_params(&params, &mut style);
            break;
        } else {
            break; // unexpected byte: bail with what parsed so far
        }
        i += 1;
    }
    style
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(params: &[u16]) -> Style {
        let mut s = Style::new();
        apply_params(params, &mut s);
        s
    }

    fn emitted(style: Style) -> String {
        let mut v = Vec::new();
        write_set(style, &mut v);
        String::from_utf8(v).unwrap()
    }

    #[test]
    fn parses_basic_color_and_attrs() {
        let s = parsed(&[1, 31]);
        assert!(s.attrs.contains(Attrs::BOLD));
        assert_eq!(s.fg, Color::Ansi(1));
    }

    #[test]
    fn parses_reset() {
        let s = parsed(&[1, 31, 0]);
        assert!(s.is_default());
    }

    #[test]
    fn parses_bright_and_bg() {
        assert_eq!(parsed(&[92]).fg, Color::Ansi(10)); // bright green
        assert_eq!(parsed(&[44]).bg, Color::Ansi(4));
    }

    #[test]
    fn parses_256_and_truecolor() {
        assert_eq!(parsed(&[38, 5, 200]).fg, Color::Ansi(200));
        assert_eq!(parsed(&[48, 2, 10, 20, 30]).bg, Color::Rgb(10, 20, 30));
    }

    #[test]
    fn emits_default_as_reset() {
        assert_eq!(emitted(Style::new()), "\x1b[0m");
    }

    #[test]
    fn emits_bold_red() {
        let s = Style {
            fg: Color::Ansi(1),
            ..Style::new()
        };
        let s = Style {
            attrs: Attrs::BOLD,
            ..s
        };
        assert_eq!(emitted(s), "\x1b[0;1;31m");
    }

    #[test]
    fn emits_truecolor_bg() {
        let s = Style {
            bg: Color::Rgb(10, 20, 30),
            ..Style::new()
        };
        assert_eq!(emitted(s), "\x1b[0;48;2;10;20;30m");
    }

    #[test]
    fn parse_emit_roundtrip_for_palette() {
        let s = parsed(&[38, 5, 123]);
        assert_eq!(emitted(s), "\x1b[0;38;5;123m");
    }
}
