//! napi-rs binding for the Rene rendering core.
//!
//! Exposes the renderer to Node with the same semantics as the Rust core. The
//! binding is intentionally thin: it constructs a [`rene::Renderer`] and
//! forwards each operation. Higher-level ergonomics live in the TS wrapper.

#![deny(clippy::all)]

use napi::bindgen_prelude::{Buffer, Uint16Array, Uint32Array};
use napi_derive::napi;

/// Capability flags passed from JS at construction time.
#[napi(object)]
pub struct Caps {
    /// Terminal understands DEC mode 2026 synchronized output.
    pub synchronized_output: bool,
}

impl From<Caps> for rene::Caps {
    fn from(c: Caps) -> Self {
        rene::Caps {
            synchronized_output: c.synchronized_output,
        }
    }
}

/// One cell of the logical screen snapshot returned by [`Rene::screen`].
#[napi(object)]
pub struct ScreenCell {
    /// Visible text: a grapheme cluster, or empty for blanks and for the
    /// trailing column of a wide glyph.
    pub text: String,
    /// Columns the cell occupies: 1 normally, 2 for a wide lead cell, 0 for the
    /// continuation column of a wide glyph.
    pub width: u32,
}

/// The renderer handle exposed to Node.
#[napi(js_name = "Rene")]
pub struct Rene {
    inner: rene::Renderer,
}

#[napi]
impl Rene {
    /// Construct a renderer for a terminal of `width` x `height` cells.
    #[napi(constructor)]
    pub fn new(width: u32, height: u32, caps: Caps) -> Self {
        Rene {
            inner: rene::Renderer::new(width as usize, height as usize, caps.into()),
        }
    }

    /// Current viewport width in columns.
    #[napi(getter)]
    pub fn width(&self) -> u32 {
        self.inner.width() as u32
    }

    /// Current viewport height in rows.
    #[napi(getter)]
    pub fn height(&self) -> u32 {
        self.inner.height() as u32
    }

    /// Append content to the scrollback transcript.
    #[napi]
    pub fn append(&mut self, content: String) {
        self.inner.append(&content);
    }

    /// Replace the pinned live region.
    #[napi]
    pub fn set_live(&mut self, content: String) {
        self.inner.set_live(&content);
    }

    /// Replace the pinned live region with prebuilt, pre-segmented cells.
    ///
    /// The structured path: the JS layer sends the live frame as flat typed
    /// arrays plus a UTF-8 glyph buffer (see [`rene::Renderer::set_live_cells`]),
    /// so the core skips the grapheme segmentation and SGR re-parse the string
    /// path would do. `style_table` is the distinct cell styles as the SGR open
    /// sequences the JS layer would otherwise have inlined; they are parsed once
    /// here, then indexed per glyph by `style_index`.
    #[napi]
    pub fn set_live_cells(
        &mut self,
        text: Buffer,
        glyph_offsets: Uint32Array,
        row_lengths: Uint16Array,
        style_table: Vec<String>,
        style_index: Uint16Array,
    ) {
        let styles: Vec<rene::style::Style> =
            style_table.iter().map(|s| rene::sgr::parse_sequence(s)).collect();
        self.inner.set_live_cells(
            text.as_ref(),
            glyph_offsets.as_ref(),
            row_lengths.as_ref(),
            &styles,
            style_index.as_ref(),
        );
    }

    /// Resize the viewport.
    #[napi]
    pub fn resize(&mut self, width: u32, height: u32) {
        self.inner.resize(width as usize, height as usize);
    }

    /// Produce the bytes to write to the terminal since the last flush.
    #[napi]
    pub fn flush(&mut self) -> Buffer {
        Buffer::from(self.inner.flush())
    }

    /// The renderer's intended logical cell grid (the visible viewport), one
    /// inner array per row.
    #[napi]
    pub fn screen(&self) -> Vec<Vec<ScreenCell>> {
        self.inner
            .screen()
            .into_iter()
            .map(|row| {
                row.into_iter()
                    .map(|c| ScreenCell {
                        text: c.text,
                        width: c.width as u32,
                    })
                    .collect()
            })
            .collect()
    }
}
