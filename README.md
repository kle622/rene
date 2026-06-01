# Rene

A drop-in, faster [Ink](https://github.com/vadimdemedes/ink) — the same React-for-the-terminal API, backed by a streaming Rust core that writes a fraction of the bytes.

```ts
import { render, Box, Text, useInput } from "rene-tui";
```

```sh
npm install rene-tui react
```

The published npm package is **[`rene-tui`](https://www.npmjs.com/package/rene-tui)**.

## Benchmarks

All figures come from the comparison harness ([`rene/harness`](./rene/harness)), which drives the **same** React app through both Ink and Rene, renders into a headless terminal emulator, and diffs the visible grid frame by frame. Reproduce with `node --expose-gc harness/index.mjs` (bytes, parity, memory) and `node --expose-gc harness/bench.mjs` (render time). Numbers below are from Node 22 on Windows x64; absolute values vary by machine, but the ratios hold.

**Bytes written — the headline.** A stateful dashboard re-rendered over 20 frames where only a spinner/elapsed line changes. Both renderers produce byte-for-byte identical visible output:

| Renderer | bytes written | visible result |
| --- | --- | --- |
| Ink | 10,589 | — |
| **Rene** | **1,225** | **identical (20/20 frames)** |

Rene writes **88% fewer bytes** — it emits a minimal cell-diff wrapped in synchronized output (DEC mode 2026) instead of redrawing the frame, so there's no flicker or tearing on fast updates.

**Visible parity.** Rene matches Ink's rendered output exactly across **14/14** layout scenes (flexbox, borders, alignment, gaps, margins, nested color, wide Unicode, wrapping) and **20/20** frames of a stateful sequence.

**Render time (CPU).** Same 60×20 app, 400 samples, output discarded so only the React + layout + output pipeline is timed:

| Path | Rene (median) | Ink (median) |
| --- | --- | --- |
| Mount — full frame from scratch | 0.41 ms | 0.36 ms |
| Per-frame update | 0.29 ms (synchronous) | ~0.31 ms / call (throttled) |

Rene's pipeline is on par with Ink's — within ~15% on a cold mount — while writing a fraction of the bytes. (Ink coalesces rerenders to ~30 fps, so its update path skips frames rather than rendering each; the figure is wall-clock per `rerender` call and not directly comparable.)

**Memory.** Over a 50,000-iteration continuous stream (post-warmup, GC-forced), heap growth is **0.0 MB** — the core rebuilds each frame into pooled flat buffers with zero per-frame row allocation.

## Repository layout

The project lives in [`rene/`](./rene):

- [`rene/crates/rene`](./rene/crates/rene) — the streaming rendering core (Rust)
- [`rene/crates/rene-node`](./rene/crates/rene-node) — the napi-rs native addon
- [`rene/npm`](./rene/npm) — the published, Ink-compatible package (TypeScript, ESM)
- [`rene/harness`](./rene/harness) — comparison + benchmark harness (drives Ink and Rene)
- [`rene/samples`](./rene/samples) — runnable example apps

## License

[MIT](./LICENSE) © Kevin Le
