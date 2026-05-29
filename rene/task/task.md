# Task: Implement a Streaming Terminal Renderer

Build **Rene**, a streaming-first terminal rendering core in Rust with TypeScript bindings, that for **any** sequence of render operations produces terminal output whose visible result matches the reference implementation, **Ink** — while writing far fewer bytes, sustaining high frame rates, and holding flat memory over long sessions. The target is a fully correct, high-performance renderer that drives real agent UIs: a scrollback transcript that streams continuously while a pinned live region (input box, status line, spinner) updates every frame, correct across all terminal widths, arbitrary Unicode (wide characters, grapheme clusters, zero-width sequences), scrolling, mid-stream resizes, synchronized output (DEC mode 2026), and Windows conhost escape-sequence atomicity.

Rendering one correct static frame is not enough; the renderer must produce correct output for any operation sequence. **Correctness and performance are both first-class** — a renderer that matches Ink by clearing and fully redrawing every frame fails, and a renderer that is fast but diverges from Ink's visible result fails. Work on both in parallel; both are extremely difficult to get right. You must continue working towards this goal indefinitely.

## Runtime model
This task runs continuously and indefinitely. If you try to stop working, you will be re-launched and your prior conversation history and working tree will still be there. There is no signal you can emit to end the task.

## Your environment
You work in an empty directory; set up your own Rust workspace and Node project in it. You have internet access — install any Rust crates and npm packages you need (including Ink), read documentation, and reference the relevant standards (ECMA-48 / ANSI control sequences, Unicode width and grapheme rules, DEC synchronized output, conhost behavior) freely. Rust (stable) and Node are available.

## Reference implementation: Ink
Ink (the React-for-terminal renderer) is your reference. Install it and use it freely.

Ink defines correct visible output: build the equivalent scene in Ink and in Rene, and where your rendered result differs from Ink's, you are wrong. Ink is also the baseline to beat — it re-renders the full frame on every update, has no streaming model, and flickers on fast updates, so Rene must produce the same visible result with far fewer bytes, true tail-streaming, and no flicker.

There is no provided test suite. Build your own comparison and benchmark harness: drive both Ink and Rene through a pseudo-terminal or headless terminal, interpret each one's emitted bytes into a screen grid, and diff frame by frame across widths, Unicode content, scrolling, resizes, and terminal modes. Measure bytes-per-frame, frame-latency percentiles, and memory over long runs, and drive them toward your targets without breaking any visible-result match.

## What you produce
A Rust workspace whose primary artifact is a Node native addon exposing the API below, backed by a reusable Rust core crate.

```
.
├── Cargo.toml            # [workspace] members = ["crates/rene", "crates/rene-node"]
├── crates/
│   ├── rene/             # the rendering core (crate name: rene)
│   └── rene-node/        # the napi-rs binding (cdylib)
└── npm/                  # the TypeScript package: index.ts, index.d.ts, the built .node
```

Required:
- The core crate is named `rene`; the binding crate is `rene-node`.
- The deliverable is the Node addon, loaded via the package in `npm/`, exporting the API below.
- Build with `cargo build --release`, then `npm --prefix npm run build` (which invokes napi to produce the addon). Keep these paths and names stable once work is underway; write code that doesn't require custom `RUSTFLAGS` or a `.cargo/config.toml`.

## The API
Implement every operation in both the Rust core and the TS bindings, with identical semantics. At minimum the renderer models a **scrollback transcript** (append-only content that scrolls into history) and a **pinned live region** (re-rendered each frame), and exposes: construct with `(width, height, caps)`; `append(content)`; `set_live(content)`; `resize(width, height)`; `flush() -> bytes` returning the escape sequence to write since the last flush; and, for testing, `screen() -> grid` returning the renderer's intended logical cell grid. The bytes from `flush()` are what you compare against Ink's output through a terminal; `screen()` lets you check your intended frame independent of byte interpretation.

## Memory and allocation
Minimal, flat memory under long sessions is a core property — the renderer must run for hours of continuous streaming without unbounded growth or per-frame allocation churn. Keep the cell grid in flat buffers, pool per-frame scratch, and use compact/interned strings; measure steady-state and peak memory across a long scenario.

## Keep iterating
Matching a single static frame, or a boot/title screen, is the easy 10% of this task. Real correctness is matching Ink's visible result across arbitrary operation sequences — thousands to hundreds of thousands of frames of streaming, live-region churn, resizes, scrollback overflow, and Unicode — at every terminal width and in every mode, while writing bytes proportional only to what changed and never tearing or flickering. No errors, edge cases, or divergences are out of scope. This is not an MVP. A truly perfect terminal renderer is not achievable and there is always more to fix, so if you believe you are done, you are mistaken and you must keep working and iterating indefinitely.
