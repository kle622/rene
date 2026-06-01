# Rene

A drop-in, faster [Ink](https://github.com/vadimdemedes/ink). Same React-for-the-terminal API; a fraction of the bytes.

Rene is to Ink as Bun is to Node: a compatible reimplementation that you adopt by **changing only your imports**.

```ts
// before
import { render, Box, Text, useInput } from "ink";
// after — nothing else changes
import { render, Box, Text, useInput } from "rene-tui";
```

## Install

```sh
npm install rene-tui react
```

## Why

Ink re-renders the whole frame on every update, has no streaming model, and flickers on fast updates. Rene routes output through a streaming, diffing core (a Rust crate via a napi-rs addon): `<Static>` content is appended to an append-only scrollback transcript (written once), and the dynamic tree is a pinned live region that is re-rendered each frame but emitted as a **minimal cell-diff** wrapped in synchronized output (DEC mode 2026) — far fewer bytes, no tearing.

**Measured against Ink** (harness, 20 frames of a mostly-static dashboard where only a spinner/elapsed line changes):

| Renderer | bytes written | visible result |
| --- | --- | --- |
| Ink | 10,589 | — |
| **Rene** | **1,258** (**88% fewer**) | **identical (20/20 frames)** |

Rene also holds flat memory over long sessions (the core rebuilds frame state into pooled flat buffers — zero per-frame row allocation) and matches Ink's visible output across 14/14 layout parity scenes.

## API

Rene exports the exact public surface of Ink v5:

- **`render(tree, options?)`** → an `Instance` (`rerender`, `unmount`, `waitUntilExit`, `clear`, `cleanup`). Options: `stdout`, `stdin`, `stderr`, `exitOnCtrlC`, `patchConsole`, `debug`.
- **Components:** `<Box>` (full Yoga flexbox — `flexDirection`, `flexGrow/Shrink/Basis`, `flexWrap`, `alignItems/alignSelf`, `justifyContent`, `gap/rowGap/columnGap`, `margin*`, `padding*`, `width/height/minWidth/minHeight`, `display`, `position`, `overflow`, `borderStyle`/`borderColor` + per-edge), `<Text>` (`color`, `backgroundColor`, `dimColor`, `bold`, `italic`, `underline`, `strikethrough`, `inverse`, `wrap`), `<Newline>`, `<Spacer>`, `<Static>`, `<Transform>`.
- **Hooks:** `useApp`, `useInput` (full `Key` set), `useStdin`, `useStdout`, `useStderr`, `useFocus`, `useFocusManager`.
- **Utilities:** `measureElement`, and the Ink-compatible TypeScript types.

Colors render at the terminal's capability (truecolor → 256 → 16 → mono), matching chalk. Nested `<Text>` styles compose per-span. `<Static>` may appear anywhere in the tree.

The low-level streaming core is available at the `rene-tui/core` subpath for advanced use.

## Architecture

```
rene/
├── Cargo.toml            # [workspace]
├── crates/
│   ├── rene/             # the streaming rendering core (flat grid, transcript +
│   │                     #   diffed live region, Unicode layout, minimal-byte flush, SGR)
│   └── rene-node/        # the napi-rs binding (cdylib)
├── npm/                  # the published package: the Ink-compatible API in TypeScript
│   └── src/              # reconciler, components, hooks, Yoga layout, output, render
└── harness/             # comparison + benchmark harness (drives Ink and Rene, diffs frames)
```

The React layer (reconciler + Yoga flexbox + components/hooks) builds and lays out the frame, then hands it to the Rust core: `<Static>` → `append`, dynamic frame → `setLive`, and `flush()` returns the minimal escape bytes to write.

## Build

```sh
cargo build --release                 # build the Rust core + addon
npm --prefix npm install
npm --prefix npm run build             # napi -> .node, then tsc -> dist/
npm --prefix npm test                  # smoke + unit + integration tests
```

## Harness

```sh
npm --prefix harness install           # string-width (required); ink/react/node-pty (optional)
node --expose-gc harness/index.mjs
```

The harness drives Rene through streaming/live/Unicode/scroll/resize scenarios, asserting `flush()` bytes reproduce the intended `screen()` every frame; measures bytes-per-frame, latency percentiles, and long-run memory; and — when Ink is installed — drives the **same** React app through Ink and Rene and diffs the visible grid frame by frame (including a real-PTY path via `node-pty`).
