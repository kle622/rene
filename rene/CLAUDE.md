# CLAUDE.md — Rene

Rene is a **drop-in, faster Ink**: the exact Ink (React-for-the-terminal) API, backed by a streaming Rust core that writes far fewer bytes. Importing `rene` instead of `ink` is the only change a consuming app makes. The authoritative spec is [`task/task.md`](task/task.md).

## Layout

```
rene/
├── Cargo.toml            # [workspace]: crates/rene, crates/rene-node
├── crates/rene/          # streaming rendering core (Rust)
├── crates/rene-node/     # napi-rs cdylib binding
├── npm/                  # the published package — the Ink-compatible API (TypeScript, ESM)
│   └── src/              # core.ts, dom.ts, reconciler.ts, components.ts, hooks.ts,
│                         #   contexts.ts, app.ts, layout.ts (Yoga), output.ts, render.ts,
│                         #   text.ts, ansi.ts, styles.ts, measure.ts, index.ts
└── harness/              # comparison + benchmark harness (drives Ink and Rene)
```

## Build & test (run from `rene/`)

```sh
cargo test -p rene                       # Rust core tests (67)
cargo clippy --workspace                 # lint
npm --prefix npm run build               # napi -> binding.cjs + .node, then tsc -> dist/
npm --prefix npm test                    # Ink-layer smoke + unit + integration
node --expose-gc harness/index.mjs       # self-consistency + Ink parity + metrics + PTY
node harness/api-parity.mjs              # API-surface parity with Ink (value exports + Instance)
```

The npm package is **ESM** (`"type": "module"`); the napi addon is CommonJS (`binding.cjs`, loaded via `createRequire`). Relative imports carry explicit `.js` extensions (NodeNext).

## Architecture

The React layer (reconciler + Yoga flexbox) builds and lays out the frame, then hands it to the Rust core:
- `<Static>` content → core `append()` (append-only scrollback transcript, written once, as styled strings),
- the dynamic tree → core `setLiveCells()` (pinned live region, as **structured cells**: flat typed arrays + a UTF-8 glyph buffer + a style table — see `LiveCells` in `layout.ts`),
- `flush()` returns the minimal escape bytes to write; `screen()` returns the intended grid (testing).

`setLive(string)` (SGR-string path) still exists and is byte-equivalent, but the live render path uses `setLiveCells` so the core skips grapheme re-segmentation and SGR re-parsing.

## Non-obvious invariants — change these carefully

- **Cursor invariant:** after every `flush()` the cursor rests on the *last row of the dynamic block*. The next flush issues `CR` first (so the resting column is irrelevant) then navigates. The diff path anchors here, so bottom-row changes need no vertical move.
- **Trailing-newline blank row:** a completed transcript line ends in `\n`, leaving the cursor on a fresh line — so the visible result is the line *plus* a trailing blank that scrolls it up at the bottom. `render_dynamic` always includes the cursor's own (possibly blank) line; omitting it desyncs `screen()` from the terminal at the scroll boundary.
- **SGR flows through the core, not around it:** the Ink layer emits inline SGR codes in the strings it passes to `append` (static); for the live region it sends a small **style table** of the same SGR open sequences via `setLiveCells`. Either way the core parses SGR into per-cell `Style`, diffs styled cells, and re-emits minimal SGR. Never let raw escapes count as visible cells.
- **Structured live cells must stay byte-equivalent to the string path:** `setLiveCells` sends pre-segmented glyphs the core trusts (no re-segmentation) but still *measures each cluster's width* itself (so wide glyphs expand identically) and parses each style-table entry from a clean slate (matching how the string scanner resets between styles). The persistent pool interns live clusters at `set_live_cells` time so cross-frame ids stay stable for the diff; `screen()`'s frame-local pool re-interns them from the persistent pool (`copy_live_rows` with `reintern_from: Some`). The Rust tests assert string-path and cell-path flush bytes + `screen()` are identical — keep them so.
- **Display width is measured with a fast path, not the `string-width` package directly:** `width.ts` fast-paths pure-ASCII (width == length) and memoizes short non-ASCII clusters, then delegates to `string-width` for the rest. Per-glyph `stringWidth` was ~40% of frame CPU; this closed most of the gap to Ink. `paint` places each already-segmented grapheme via `placeGrapheme` (no re-segmentation per glyph). Results are identical to `string-width`; only the common case is cheap.
- **Per-frame pooling:** `flush()` rebuilds frame state into reusable flat `Rows` buffers (`perm_buf`, double-buffered `dyn_front`/`dyn_back`, `body_buf`) — zero per-frame row allocation. The only per-frame alloc is the returned payload.
- **Yoga nodes are persistent and reconciler-owned, never `reset()`:** like Ink, each DOM element's Yoga node is created in `createInstance`, reused across frames (only changed styles re-applied in `commitUpdate`, which calls the idempotent `applyStyle`), and freed once in `removeChild`/unmount — `layoutContainerDynamic` runs a single `calculateLayout` per commit rather than rebuilding the tree. A text node's measure func is set **once** and the node persists: yoga-wasm corrupts its measure-function callback table when a node carrying a measure func is `reset()` and reused, so we never reset. `<Static>` subtrees are orphan Yoga roots (laid out in isolation by `layoutNodesToLines`); the dynamic frame is the container's persistent root.
- **Committed transcript is stored as raw strings** (not pre-rendered cells), so it re-wraps correctly at the new width on resize and grapheme interning stays frame-local.

## Harness

The headless terminal emulator (`harness/terminal.mjs`) applies a renderer's bytes to a grid; it implements **ONLCR** (bare `\n` → CR+LF) because Ink emits bare `\n` and relies on the tty's translation. The harness asserts `flush()` reproduces `screen()` every frame, drives the **same** React app through Ink and Rene to diff the visible grid (14/14 scenes, 20/20 frames), measures the byte advantage (~88% fewer than Ink on a dashboard), and has an optional real-PTY path (`node-pty`).

## Conventions

- Match surrounding code; keep comments at the existing density.
- Every change should keep all three test layers green before committing.
- The task is **indefinite** (per `task/task.md`): keep finding and fixing edge cases.
