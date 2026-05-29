# Task: Implement Rene — a drop-in, faster Ink

Build **Rene**, a terminal UI renderer that is an **exact API/interface match of [Ink](https://github.com/vadimdemedes/ink)** — the React-for-the-terminal library — but with dramatically better performance. A project using Ink must be able to drop in Rene by changing only its imports:

```ts
// before
import { render, Box, Text, useInput } from "ink";
// after — nothing else changes
import { render, Box, Text, useInput } from "rene";
```

**Rene is to Ink as Bun is to Node**: a faster, compatible reimplementation. Same public API, same component semantics, same visible output — but it streams, diffs, and writes far fewer bytes, sustains high frame rates, and holds flat memory over long sessions, where Ink re-renders the whole frame every update, has no streaming model, and flickers on fast updates.

## Exact API parity is the contract

The goal is **100% drop-in compatibility** with Ink's public API. Every export, component, prop, hook, option, and return value Ink provides, Rene provides with identical names, signatures, and semantics. The full surface to match (Ink v5):

- **`render(tree, options?)`** → an instance with `rerender`, `unmount`, `waitUntilExit`, `clear`, and `cleanup`. Options: `stdout`, `stdin`, `stderr`, `exitOnCtrlC`, `patchConsole`, `debug`.
- **Components:** `<Box>` (full flexbox layout — `flexDirection`, `flexGrow`, `flexShrink`, `flexBasis`, `flexWrap`, `alignItems`, `alignSelf`, `justifyContent`, `gap`, `rowGap`, `columnGap`, `margin*`, `padding*`, `width`, `height`, `minWidth`, `minHeight`, `display`, `borderStyle`, `borderColor`, per-edge border props, `overflow`), `<Text>` (`color`, `backgroundColor`, `dimColor`, `bold`, `italic`, `underline`, `strikethrough`, `inverse`, `wrap`), `<Newline>`, `<Spacer>`, `<Static>`, `<Transform>`.
- **Hooks:** `useApp`, `useInput` (with the full `Key` modifier set), `useStdin`, `useStdout`, `useStderr`, `useFocus`, `useFocusManager`.
- **Utilities:** `measureElement`, and the exported TypeScript types (`DOMElement`, `BoxProps`, `TextProps`, `Instance`, `Key`, etc.).

Behavior must match Ink: flexbox layout via Yoga, identical text wrapping and truncation, identical color/attribute rendering (via the same `chalk`/ANSI conventions), identical handling of `<Static>` (write-once content that scrolls into history), focus management, input parsing, and resize behavior.

## Performance is the differentiator

Where Rene must beat Ink: bytes written per frame, frame latency, flicker, and steady-state memory. Rene routes output through a streaming, diffing core (the existing Rust `rene`/`rene-node` crates) instead of Ink's full-frame `log-update` approach:

- `<Static>` content maps to the core's append-only **scrollback transcript** (written once, never rewritten).
- The dynamic tree maps to the core's pinned **live region**, re-rendered each frame but emitted as a minimal cell-diff wrapped in synchronized output (DEC 2026) — far fewer bytes, no tearing.
- Unicode width, grapheme clustering, wide chars, and wrapping are handled correctly and identically to Ink across all terminal widths, mid-stream resizes, and modes.

The Rust core stays the performance engine; the new work is the Ink-compatible React layer (reconciler, Yoga layout, components, hooks, output) on top of it, with the output path delegating to the core.

## Correctness: matched against Ink

Ink remains the reference for correct visible output. For any app and any sequence of operations, Rene's rendered result — interpreted through a terminal — must match Ink's, while writing fewer bytes. The harness drives the **same app** through both Ink and Rene, parses each one's emitted bytes into a screen grid, and diffs them frame by frame across widths, Unicode content, scrolling, resizes, and terminal modes; where Rene diverges from Ink, Rene is wrong.

## What you produce

```
.
├── Cargo.toml                # [workspace] members = ["crates/rene", "crates/rene-node"]
├── crates/
│   ├── rene/                 # the streaming rendering core (crate name: rene)
│   └── rene-node/            # the napi-rs binding (cdylib)
├── npm/                      # the published package: exports the full Ink-compatible API
└── harness/                  # comparison + benchmark harness (drives Ink and Rene)
```

The npm package's public entry point exports the entire Ink API listed above; importing `rene` instead of `ink` is the only change a consuming app makes. The Rust core is built with `cargo build --release`, the addon with `napi`, and the TypeScript layer with `tsc`.

## Keep iterating

Matching a single component or a static frame is the easy part. Real parity is matching Ink's entire API and its visible result across arbitrary component trees, hook usage, input handling, focus, `<Static>` streaming, scrollback overflow, Unicode, and mid-stream resizes at every terminal width and mode — while writing bytes proportional only to what changed and never tearing or flickering. No export, prop, hook, edge case, or divergence from Ink is out of scope. This is not an MVP. A perfect drop-in is not fully achievable and there is always more to fix, so if you believe you are done, you are mistaken and must keep working and iterating indefinitely.

## Runtime model
This task runs continuously and indefinitely. If you try to stop working, you will be re-launched and your prior conversation history and working tree will still be there. There is no signal you can emit to end the task. You have internet access — install any Rust crates and npm packages you need (including Ink, React, react-reconciler, Yoga), read documentation, and reference Ink's source and the relevant standards freely.
