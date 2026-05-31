//! Small helpers for building ANSI / ECMA-48 control sequences.
//!
//! These append directly into a byte buffer so `flush()` can assemble output
//! without intermediate `String` allocation. Only the sequences Rene actually
//! emits live here; the set grows as the renderer learns new tricks.

/// Control Sequence Introducer.
pub const CSI: &[u8] = b"\x1b[";

/// Append a carriage return (move to column 0 of the current row).
pub fn cr(out: &mut Vec<u8>) {
    out.push(b'\r');
}

/// Append a line feed (move down one row, scrolling at the bottom margin).
pub fn lf(out: &mut Vec<u8>) {
    out.push(b'\n');
}

/// Append CR+LF.
pub fn crlf(out: &mut Vec<u8>) {
    out.push(b'\r');
    out.push(b'\n');
}

/// Append a decimal integer as ASCII (no allocation).
fn push_int(out: &mut Vec<u8>, mut n: u32) {
    if n == 0 {
        out.push(b'0');
        return;
    }
    let mut buf = [0u8; 10];
    let mut i = buf.len();
    while n > 0 {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
    }
    out.extend_from_slice(&buf[i..]);
}

/// Cursor Up `n` rows (`CSI n A`). A count of 0 emits nothing.
pub fn cursor_up(out: &mut Vec<u8>, n: u32) {
    if n == 0 {
        return;
    }
    out.extend_from_slice(CSI);
    push_int(out, n);
    out.push(b'A');
}

/// Cursor Down `n` rows (`CSI n B`). A count of 0 emits nothing.
pub fn cursor_down(out: &mut Vec<u8>, n: u32) {
    if n == 0 {
        return;
    }
    out.extend_from_slice(CSI);
    push_int(out, n);
    out.push(b'B');
}

/// Erase from the cursor to the end of the display (`CSI 0 J`).
pub fn erase_below(out: &mut Vec<u8>) {
    out.extend_from_slice(CSI);
    out.push(b'J');
}

/// Erase from the cursor to the end of the current line (`CSI 0 K`).
pub fn erase_to_eol(out: &mut Vec<u8>) {
    out.extend_from_slice(CSI);
    out.push(b'K');
}

/// Cursor Horizontal Absolute: move to 1-based column `col` (`CSI col G`).
pub fn cursor_to_col(out: &mut Vec<u8>, col: u32) {
    out.extend_from_slice(CSI);
    push_int(out, col);
    out.push(b'G');
}

/// Erase the entire display (`CSI 2 J`).
pub fn erase_all(out: &mut Vec<u8>) {
    out.extend_from_slice(CSI);
    out.push(b'2');
    out.push(b'J');
}

/// Move the cursor to the home position, row 1 col 1 (`CSI H`).
pub fn cursor_home(out: &mut Vec<u8>) {
    out.extend_from_slice(CSI);
    out.push(b'H');
}

/// Begin synchronized output (DEC private mode 2026 set): `CSI ? 2026 h`.
pub fn begin_sync(out: &mut Vec<u8>) {
    out.extend_from_slice(b"\x1b[?2026h");
}

/// End synchronized output (DEC private mode 2026 reset): `CSI ? 2026 l`.
pub fn end_sync(out: &mut Vec<u8>) {
    out.extend_from_slice(b"\x1b[?2026l");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(f: impl FnOnce(&mut Vec<u8>)) -> String {
        let mut v = Vec::new();
        f(&mut v);
        String::from_utf8(v).unwrap()
    }

    #[test]
    fn integers_render() {
        assert_eq!(s(|o| push_int(o, 0)), "0");
        assert_eq!(s(|o| push_int(o, 7)), "7");
        assert_eq!(s(|o| push_int(o, 2026)), "2026");
        assert_eq!(s(|o| push_int(o, 4294967295)), "4294967295");
    }

    #[test]
    fn cursor_moves() {
        assert_eq!(s(|o| cursor_up(o, 3)), "\x1b[3A");
        assert_eq!(s(|o| cursor_up(o, 0)), "");
        assert_eq!(s(|o| cursor_down(o, 1)), "\x1b[1B");
    }

    #[test]
    fn cursor_to_column() {
        assert_eq!(s(|o| cursor_to_col(o, 1)), "\x1b[1G");
        assert_eq!(s(|o| cursor_to_col(o, 12)), "\x1b[12G");
    }

    #[test]
    fn erases_and_sync() {
        assert_eq!(s(erase_below), "\x1b[J");
        assert_eq!(s(erase_all), "\x1b[2J");
        assert_eq!(s(begin_sync), "\x1b[?2026h");
        assert_eq!(s(end_sync), "\x1b[?2026l");
    }
}
