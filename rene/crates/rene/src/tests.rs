//! Behavioral tests for the renderer: transcript, live region, flush bytes,
//! scrolling, and resize.

use super::*;

/// Capabilities with synchronized output disabled, to keep flush bytes minimal
/// and readable in assertions.
fn plain() -> Caps {
    Caps {
        synchronized_output: false,
    }
}

/// The visible text of each screen row (blank cells contribute nothing).
fn row_texts(r: &Renderer) -> Vec<String> {
    r.screen()
        .iter()
        .map(|row| row.iter().map(|c| c.text.as_str()).collect::<String>())
        .collect()
}

fn bytes(v: Vec<u8>) -> String {
    String::from_utf8(v).unwrap()
}

#[test]
fn completed_lines_show_top_aligned() {
    let mut r = Renderer::new(20, 5, plain());
    r.append("hello\nworld\n");
    assert_eq!(row_texts(&r), vec!["hello", "world", "", "", ""]);
}

#[test]
fn open_line_streams_before_newline() {
    let mut r = Renderer::new(20, 3, plain());
    r.append("abc");
    assert_eq!(row_texts(&r), vec!["abc", "", ""]);
    r.append("def\n");
    // now "abcdef" is a completed line; open line empty
    assert_eq!(row_texts(&r), vec!["abcdef", "", ""]);
}

#[test]
fn live_region_sits_below_transcript() {
    let mut r = Renderer::new(20, 4, plain());
    r.append("log line\n");
    r.set_live("> prompt");
    assert_eq!(row_texts(&r), vec!["log line", "> prompt", "", ""]);
}

#[test]
fn open_line_and_live_stack() {
    let mut r = Renderer::new(20, 4, plain());
    r.append("partial");
    r.set_live("status");
    assert_eq!(row_texts(&r), vec!["partial", "status", "", ""]);
}

#[test]
fn long_transcript_scrolls_to_bottom() {
    let mut r = Renderer::new(10, 2, plain());
    r.append("l1\nl2\nl3\n");
    // Three lines each ending in `\n` on a 2-row viewport: the cursor ends on a
    // fresh blank line below "l3", so the visible result is "l3" + blank (l1
    // and l2 have scrolled into history) — matching a real terminal.
    assert_eq!(row_texts(&r), vec!["l3", ""]);
}

#[test]
fn live_trailing_newline_adds_blank_row() {
    let mut r = Renderer::new(10, 3, plain());
    r.set_live("a\n");
    assert_eq!(row_texts(&r), vec!["a", "", ""]);
}

#[test]
fn flush_emits_completed_line() {
    let mut r = Renderer::new(20, 3, plain());
    r.append("hi\n");
    assert_eq!(bytes(r.flush()), "hi\r\n");
    // committed: a second flush with no changes writes nothing
    assert_eq!(bytes(r.flush()), "");
}

#[test]
fn flush_draws_then_redraws_live() {
    let mut r = Renderer::new(20, 3, plain());
    r.set_live("X");
    assert_eq!(bytes(r.flush()), "X");
    // diff: CR to the block start, overwrite the single changed cell with Y.
    r.set_live("Y");
    assert_eq!(bytes(r.flush()), "\rY");
}

#[test]
fn flush_appends_above_live() {
    let mut r = Renderer::new(20, 4, plain());
    r.set_live("live");
    assert_eq!(bytes(r.flush()), "live");
    // append a transcript line: erase the live block, write the line, redraw live
    r.append("event\n");
    assert_eq!(bytes(r.flush()), "\r\x1b[Jevent\r\nlive");
}

#[test]
fn synchronized_output_wraps_nonempty_frames() {
    let mut r = Renderer::new(20, 3, Caps::default());
    r.append("hi\n");
    assert_eq!(bytes(r.flush()), "\x1b[?2026hhi\r\n\x1b[?2026l");
    // empty frame is not wrapped
    assert_eq!(bytes(r.flush()), "");
}

#[test]
fn resize_triggers_full_redraw() {
    let mut r = Renderer::new(10, 3, plain());
    r.append("a\nb\n");
    r.flush();
    r.set_live("L");
    r.flush();
    r.resize(10, 4);
    assert_eq!(bytes(r.flush()), "\x1b[2J\x1b[Ha\r\nb\r\nL");
}

#[test]
fn resize_to_same_dimensions_does_not_full_redraw() {
    let mut r = Renderer::new(10, 3, plain());
    r.set_live("x");
    r.flush();
    r.resize(10, 3);
    // Same dimensions: no pending_resize. The live region is unchanged, so the
    // diff finds nothing to do and emits nothing — and certainly not a `2J`.
    let out = bytes(r.flush());
    assert_eq!(out, "");
    assert!(!out.contains("\x1b[2J"));
}

#[test]
fn long_line_wraps_in_screen() {
    let mut r = Renderer::new(4, 3, plain());
    r.append("abcdef\n");
    // "abcdef" wraps to "abcd" / "ef"
    assert_eq!(row_texts(&r), vec!["abcd", "ef", ""]);
}

#[test]
fn unchanged_frame_emits_nothing() {
    let mut r = Renderer::new(10, 2, plain());
    r.set_live("hi");
    assert_eq!(bytes(r.flush()), "hi");
    // Nothing changed: the diff produces no bytes at all.
    assert_eq!(bytes(r.flush()), "");
}

#[test]
fn diff_repaints_only_changed_row() {
    let mut r = Renderer::new(10, 4, plain());
    r.set_live("aaa\nbbb");
    assert_eq!(bytes(r.flush()), "aaa\r\nbbb");
    // Only the second row changes; row 0 is left untouched, no navigation up.
    r.set_live("aaa\nXbb");
    assert_eq!(bytes(r.flush()), "\rX");
}

#[test]
fn diff_overwrites_minimal_span_within_row() {
    let mut r = Renderer::new(10, 2, plain());
    r.set_live("hello");
    assert_eq!(bytes(r.flush()), "hello");
    // Change cols 2..3 ("ll" -> "LL"): jump to col 3 (1-based) and write "LL".
    r.set_live("heLLo");
    assert_eq!(bytes(r.flush()), "\r\x1b[3GLL");
}

#[test]
fn diff_appends_grown_rows() {
    let mut r = Renderer::new(10, 4, plain());
    r.set_live("a");
    assert_eq!(bytes(r.flush()), "a");
    // The live block grows by a row: the new row is appended with a newline.
    r.set_live("a\nb");
    assert_eq!(bytes(r.flush()), "\r\r\nb");
}

#[test]
fn diff_clears_shrunk_rows() {
    let mut r = Renderer::new(10, 4, plain());
    r.set_live("a\nb\nc");
    assert_eq!(bytes(r.flush()), "a\r\nb\r\nc");
    // Shrink to one row: move up to the first stale row and erase to end.
    r.set_live("a");
    assert_eq!(bytes(r.flush()), "\r\x1b[1A\x1b[J\x1b[1A");
}

#[test]
fn sgr_in_content_styles_cells() {
    let mut r = Renderer::new(20, 2, plain());
    r.append("\x1b[31mhi\x1b[0m\n");
    let screen = r.screen();
    assert_eq!(screen[0][0].text, "h");
    assert_eq!(screen[0][0].style.fg, style::Color::Ansi(1));
    assert_eq!(screen[0][1].style.fg, style::Color::Ansi(1));
    // the escape sequences themselves occupy no cells
    assert_eq!(screen[0][2].text, "");
}

#[test]
fn sgr_is_emitted_on_flush() {
    let mut r = Renderer::new(20, 2, plain());
    r.append("\x1b[1;32mok\x1b[0m\n");
    let bytes = String::from_utf8(r.flush()).unwrap();
    // bold green set, text, then reset
    assert!(bytes.contains("\x1b[0;1;32mok"), "got {bytes:?}");
}

#[test]
fn unstyled_content_emits_no_sgr() {
    let mut r = Renderer::new(20, 2, plain());
    r.append("plain\n");
    let bytes = String::from_utf8(r.flush()).unwrap();
    assert!(!bytes.contains("\x1b[0"), "no SGR for unstyled content: {bytes:?}");
}

#[test]
fn wide_chars_compose_in_screen() {
    let mut r = Renderer::new(10, 2, plain());
    r.append("a中b\n");
    assert_eq!(row_texts(&r), vec!["a中b", ""]);
    // Column layout: 'a'(w1), '中'(w2) + continuation(w0), 'b'(w1), then blanks.
    let row0 = &r.screen()[0];
    assert_eq!(row0[0].width, 1);
    assert_eq!(row0[1].width, 2);
    assert_eq!(row0[1].text, "中");
    assert_eq!(row0[2].width, 0);
    assert_eq!(row0[2].text, "");
    assert_eq!(row0[3].text, "b");
}

#[test]
fn emoji_cluster_in_live_region() {
    let mut r = Renderer::new(10, 2, plain());
    // Family emoji (ZWJ sequence) renders as a single width-2 cell.
    r.set_live("👍🏽 ok");
    let texts = row_texts(&r);
    assert_eq!(texts[0], "👍🏽 ok");
}

#[test]
fn wide_char_wraps_in_screen_at_edge() {
    let mut r = Renderer::new(3, 3, plain());
    // "ab中": a,b fill cols 0,1; 中 needs 2 cols but only 1 left -> wraps.
    r.append("ab中\n");
    assert_eq!(row_texts(&r), vec!["ab", "中", ""]);
}

#[test]
fn streaming_partial_then_flush_roundtrips_screen() {
    let mut r = Renderer::new(20, 3, plain());
    r.append("downloading");
    r.flush();
    r.append("...done\n");
    r.flush();
    assert_eq!(row_texts(&r), vec!["downloading...done", "", ""]);
}

// --- structured live-cell path (Part B): set_live_cells ---

/// Feed a structured live frame: `rows` is the physical rows, each a list of
/// `(cluster, sgr)` glyphs where `sgr` is the SGR open sequence for that glyph
/// (`""` = default). Mirrors what the JS layer marshals across napi.
fn feed_cells(r: &mut Renderer, rows: &[&[(&str, &str)]]) {
    let mut text = String::new();
    let mut offsets: Vec<u32> = vec![0];
    let mut row_lengths: Vec<u16> = Vec::new();
    let mut style_table: Vec<String> = Vec::new();
    let mut style_index: Vec<u16> = Vec::new();
    for row in rows {
        row_lengths.push(row.len() as u16);
        for (g, sgr) in row.iter() {
            text.push_str(g);
            offsets.push(text.len() as u32);
            let idx = match style_table.iter().position(|s| s == sgr) {
                Some(i) => i,
                None => {
                    style_table.push((*sgr).to_string());
                    style_table.len() - 1
                }
            };
            style_index.push(idx as u16);
        }
    }
    let styles: Vec<Style> = style_table.iter().map(|s| crate::sgr::parse_sequence(s)).collect();
    r.set_live_cells(text.as_bytes(), &offsets, &row_lengths, &styles, &style_index);
}

#[test]
fn set_live_cells_matches_string_path_bytes_and_screen() {
    // Bold-red "hi" then default " there" on one row wide enough not to wrap.
    let mut a = Renderer::new(20, 3, plain());
    a.set_live("\x1b[1;31mhi\x1b[0m there");

    let mut b = Renderer::new(20, 3, plain());
    feed_cells(
        &mut b,
        &[&[
            ("h", "\x1b[1;31m"),
            ("i", "\x1b[1;31m"),
            (" ", ""),
            ("t", ""),
            ("h", ""),
            ("e", ""),
            ("r", ""),
            ("e", ""),
        ]],
    );

    assert_eq!(row_texts(&a), row_texts(&b));
    assert_eq!(a.screen(), b.screen(), "screen (text+width+style) must match");
    assert_eq!(a.flush(), b.flush(), "flush bytes must be identical");
}

#[test]
fn set_live_cells_wide_and_cluster_match_string_path() {
    // Wide CJK + a multi-scalar emoji cluster (exercises width measurement,
    // interning, and the screen() re-intern path against the persistent pool).
    let mut a = Renderer::new(20, 2, plain());
    a.set_live("中a👍🏽b");

    let mut b = Renderer::new(20, 2, plain());
    feed_cells(&mut b, &[&[("中", ""), ("a", ""), ("👍🏽", ""), ("b", "")]]);

    assert_eq!(row_texts(&a), row_texts(&b));
    assert_eq!(a.screen(), b.screen());
    assert_eq!(a.flush(), b.flush());
}

#[test]
fn set_live_cells_diff_matches_string_path_across_frames() {
    // Drive both paths through an evolving sequence; the per-frame diff bytes
    // must be identical (cross-frame cluster-id stability + diff equivalence).
    let frames_str = ["abc", "aXc", "aXc\nY"];
    let frames_cells: [&[&[(&str, &str)]]; 3] = [
        &[&[("a", ""), ("b", ""), ("c", "")]],
        &[&[("a", ""), ("X", ""), ("c", "")]],
        &[&[("a", ""), ("X", ""), ("c", "")], &[("Y", "")]],
    ];
    let mut a = Renderer::new(20, 4, plain());
    let mut b = Renderer::new(20, 4, plain());
    for i in 0..frames_str.len() {
        a.set_live(frames_str[i]);
        feed_cells(&mut b, frames_cells[i]);
        assert_eq!(a.flush(), b.flush(), "frame {i} flush bytes differ");
    }
}

#[test]
fn set_live_cells_empty_frame_is_blank_row() {
    let mut r = Renderer::new(10, 3, plain());
    r.append("log\n");
    feed_cells(&mut r, &[]); // zero rows == empty live frame
    assert_eq!(row_texts(&r), vec!["log", "", ""]);
}

#[test]
fn set_live_then_string_supersedes_cells() {
    // A string set_live after a structured one must take over (live_rows reset).
    let mut r = Renderer::new(10, 2, plain());
    feed_cells(&mut r, &[&[("a", ""), ("b", "")]]);
    assert_eq!(row_texts(&r), vec!["ab", ""]);
    r.set_live("zz");
    assert_eq!(row_texts(&r), vec!["zz", ""]);
}
