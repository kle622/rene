# Rene samples

Runnable demos of [Rene](../README.md) — a drop-in, faster Ink. Build the package first, then run a sample:

```sh
# from rene/ : build the addon + TypeScript once
npm --prefix npm install && npm --prefix npm run build

# then, from rene/samples/ :
node hello.mjs        # the minimal drop-in
node dashboard.mjs    # a complex animated dashboard (auto-plays ~7s, then exits)
node tetris.mjs       # a full playable Tetris (interactive in a TTY; autopilots otherwise)
```

> These samples run against the **local, unpublished** build, so they import React from Rene's own install (see `_react.mjs`) to guarantee a single React instance. A published app just does `import React from "react"` and `import { render, Box, Text } from "rene-tui"`.

## `hello.mjs`

The whole point in one screen: an Ink app, imported from `rene`. A round-bordered, colored greeting.

## `dashboard.mjs`

A complex build dashboard that exercises essentially the whole API:

- **Layout (Yoga flexbox):** nested `<Box>`es in rows/columns with `gap`, `padding`, `margin`, `width`, `flexGrow`, `justifyContent: "space-between"`, single/round `borderStyle` + `borderColor`.
- **Text styling:** `color` (named + bright), `backgroundColor`, `bold`, `dimColor`, `underline`, `inverse`, **per-span nested `<Text>`** colors, and `wrap: "truncate"` (ellipsis).
- **`<Static>`:** streaming build logs that are written once and scroll into history above the live UI.
- **`<Spacer>` / `<Newline>` / `<Transform>`** (the footer label is uppercased by a Transform).
- **Hooks:** `useApp` (exit), `useInput` (↑/↓ to select, `space` to log, `q` to quit), `useStdout`, `useFocus` + `useFocusManager` (a focus ring of chips; **Tab / Shift+Tab** to move focus), and **`measureElement`** (the footer shows the stats panel's measured size).

It auto-plays a scripted sequence (logs stream, spinner animates, the section cycles) and exits cleanly, leaving the final frame on screen — and it responds to input when run in a real terminal.

## `tetris.mjs`

A complete, playable Tetris — a real per-frame game loop rather than a scripted animation, which stresses Rene's streaming diff: only the handful of cells that change each gravity tick are rewritten, not the whole 10×20 well.

- **Layout (Yoga flexbox):** the well and sidebar sit side by side (`flexDirection: "row"`, `gap`); the sidebar stacks bordered panels (`flexDirection: "column"`, `gap`); stats use `justifyContent: "space-between"` with a fixed `width`.
- **Per-cell Text styling:** each cell is a `<Text>` span — a solid `backgroundColor` block for a locked/active mino, a `dimColor` block (`▒▒`) for the drop "ghost", and a faint dot for empty — exercising the core's styled-cell diffing.
- **Game logic:** the seven tetrominoes with clockwise rotation, collision/bounds checks, line clears, scoring, and a level-driven gravity speed-up — all plain React state.
- **Hooks:** `useInput` (← → move, ↑ rotate, ↓ soft drop, space hard drop, `p` pause, `q`/Esc quit), a `setInterval` gravity timer in `useEffect`, `useStdin` (`isRawModeSupported`) to detect a real terminal, and `useApp` for a clean exit that leaves the final board on screen.

In a TTY it's fully playable; piped or non-interactive it autopilots a short seeded demo to game over and exits — so it's safe to run anywhere.

Run the same app through Ink (`import … from "ink"`) and Rene and you get the same picture — Rene just writes far fewer bytes.
