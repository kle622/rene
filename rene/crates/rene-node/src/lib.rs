//! napi-rs binding for the Rene rendering core.
//!
//! Exposes the renderer to Node with the same semantics as the Rust core. The
//! public surface is intentionally thin: it constructs a [`rene::Renderer`] and
//! forwards each operation. Higher-level ergonomics live in the TS wrapper.

#![deny(clippy::all)]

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
}
