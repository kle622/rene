# rene-tui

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

`react` is a peer dependency (`>=18`). Rene ships a small native core as a prebuilt binary; npm installs the one matching your platform automatically (macOS x64/arm64, Linux x64/arm64, Windows x64).

## Why

Ink re-renders the whole frame on every update, has no streaming model, and flickers on fast updates. Rene routes output through a streaming, diffing core (a Rust crate via a napi-rs addon): `<Static>` content is appended to an append-only scrollback transcript (written once), and the dynamic tree is a pinned live region that is re-rendered each frame but emitted as a **minimal cell-diff** wrapped in synchronized output (DEC mode 2026) — far fewer bytes, no tearing.

**Measured against Ink** (20 frames of a mostly-static dashboard where only a spinner/elapsed line changes):

| Renderer | bytes written | visible result |
| --- | --- | --- |
| Ink | 10,589 | — |
| **Rene** | **1,258** (**88% fewer**) | **identical (20/20 frames)** |

Rene also holds flat memory over long sessions (the core rebuilds frame state into pooled flat buffers — zero per-frame row allocation) and matches Ink's visible output across 14/14 layout parity scenes.

## API

Rene exports the exact public surface of Ink v5:

- **`render(tree, options?)`** → an `Instance` (`rerender`, `unmount`, `waitUntilExit`, `clear`, `cleanup`). Options: `stdout`, `stdin`, `stderr`, `exitOnCtrlC`, `patchConsole`, `debug`.
- **Components:** `<Box>` (full Yoga flexbox), `<Text>` (`color`, `backgroundColor`, `dimColor`, `bold`, `italic`, `underline`, `strikethrough`, `inverse`, `wrap`), `<Newline>`, `<Spacer>`, `<Static>`, `<Transform>`.
- **Hooks:** `useApp`, `useInput`, `useStdin`, `useStdout`, `useStderr`, `useFocus`, `useFocusManager`.
- **Utilities:** `measureElement`, and the Ink-compatible TypeScript types.

The low-level streaming core is available at the `rene-tui/core` subpath for advanced use.

## License

[MIT](./LICENSE) © Kevin Le
