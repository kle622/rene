// Tetris in Rene — a full playable game that leans on the same Ink API surface
// the other samples use: Yoga flexbox layout (nested rows/columns, borders,
// gap, padding, width), per-cell Text styling (backgroundColor blocks, color,
// bold, dimColor for the ghost piece), useInput for controls, a gravity timer
// via setInterval, and useApp for a clean exit that leaves the final frame.
//
// Controls (in a real TTY):  ← → move · ↑ rotate · ↓ soft drop ·
//                            space hard drop · p pause · q quit
//
// Run with:  node tetris.mjs
// Outside a TTY (e.g. piped) it autopilots a short demo and exits.
import { render, Box, Text, useApp, useInput, useStdin } from "../npm/dist/index.js";
import { React } from "./_react.mjs";

const { useState, useEffect, useRef, useCallback } = React;
const h = React.createElement;

const COLS = 10;
const ROWS = 20;

// Each tetromino: a bounding-box size `n`, the filled cells within it, and a
// color. Rotation is computed from these by rotating the box clockwise, so we
// only store the spawn orientation.
const PIECES = {
  I: { n: 4, color: "cyan", cells: [[1, 0], [1, 1], [1, 2], [1, 3]] },
  O: { n: 2, color: "yellow", cells: [[0, 0], [0, 1], [1, 0], [1, 1]] },
  T: { n: 3, color: "magenta", cells: [[0, 1], [1, 0], [1, 1], [1, 2]] },
  S: { n: 3, color: "green", cells: [[0, 1], [0, 2], [1, 0], [1, 1]] },
  Z: { n: 3, color: "red", cells: [[0, 0], [0, 1], [1, 1], [1, 2]] },
  J: { n: 3, color: "blue", cells: [[0, 0], [1, 0], [1, 1], [1, 2]] },
  L: { n: 3, color: "whiteBright", cells: [[0, 2], [1, 0], [1, 1], [1, 2]] },
};
const TYPES = Object.keys(PIECES);

// Rotate a piece's cells clockwise `rot` times within its n×n box.
function rotated(type, rot) {
  const { n, cells } = PIECES[type];
  let pts = cells;
  for (let r = 0; r < ((rot % 4) + 4) % 4; r++) {
    pts = pts.map(([y, x]) => [x, n - 1 - y]);
  }
  return pts;
}

const emptyBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(null));

// Absolute board cells occupied by a piece at (x, y) with rotation `rot`.
function pieceCells(p) {
  return rotated(p.type, p.rot).map(([y, x]) => [p.y + y, p.x + x]);
}

function collides(board, p) {
  return pieceCells(p).some(
    ([r, c]) => c < 0 || c >= COLS || r >= ROWS || (r >= 0 && board[r][c]),
  );
}

function spawn(type) {
  // Center the bounding box near the top (I/J/L etc. all look right here).
  return { type, rot: 0, x: Math.floor((COLS - PIECES[type].n) / 2), y: type === "I" ? -1 : 0 };
}

// A small deterministic-feeling bag: pick a random type each call. (A real bag
// randomizer would avoid droughts, but this keeps the sample focused.)
function randType(rng) {
  return TYPES[Math.floor(rng() * TYPES.length)];
}

// Merge a landed piece into the board, then clear full rows.
function lockAndClear(board, p) {
  const next = board.map((row) => row.slice());
  for (const [r, c] of pieceCells(p)) if (r >= 0) next[r][c] = PIECES[p.type].color;
  const kept = next.filter((row) => row.some((cell) => !cell));
  const cleared = ROWS - kept.length;
  while (kept.length < ROWS) kept.unshift(Array(COLS).fill(null));
  return { board: kept, cleared };
}

// Where the active piece would land if dropped straight down (for the ghost).
function dropY(board, p) {
  let test = { ...p };
  while (!collides(board, { ...test, y: test.y + 1 })) test.y += 1;
  return test.y;
}

const LINE_SCORES = [0, 100, 300, 500, 800];

function App() {
  const { exit } = useApp();
  const { isRawModeSupported } = useStdin();
  const interactive = !!isRawModeSupported;

  const rngRef = useRef(makeRng(interactive ? Date.now() : 1));
  const [board, setBoard] = useState(emptyBoard);
  const [piece, setPiece] = useState(() => spawn(randType(rngRef.current)));
  const [nextType, setNextType] = useState(() => randType(rngRef.current));
  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [over, setOver] = useState(false);
  const [paused, setPaused] = useState(false);

  const level = Math.floor(lines / 10);

  // Keep the latest game state in a ref so the gravity/autopilot intervals
  // (set up once) always act on current values without resubscribing.
  const stateRef = useRef();
  stateRef.current = { board, piece, nextType, over, paused, level };

  // Lock the active piece, clear lines, score, and spawn the next one.
  const lockPiece = useCallback((b, p) => {
    const { board: nb, cleared } = lockAndClear(b, p);
    if (cleared) {
      setLines((n) => n + cleared);
      setScore((s) => s + LINE_SCORES[cleared] * (stateRef.current.level + 1));
    }
    setBoard(nb);
    const np = spawn(stateRef.current.nextType);
    setNextType(randType(rngRef.current));
    if (collides(nb, np)) {
      setOver(true);
    } else {
      setPiece(np);
    }
  }, []);

  // Try a transform (move/rotate); returns whether it was applied.
  const tryMove = useCallback((mut) => {
    if (stateRef.current.over || stateRef.current.paused) return false;
    const cur = stateRef.current.piece;
    const np = mut({ ...cur });
    if (!collides(stateRef.current.board, np)) {
      setPiece(np);
      return true;
    }
    return false;
  }, []);

  const softDrop = useCallback(() => {
    const { board: b, piece: p, over: o, paused: pz } = stateRef.current;
    if (o || pz) return;
    const moved = { ...p, y: p.y + 1 };
    if (collides(b, moved)) lockPiece(b, p);
    else setPiece(moved);
  }, [lockPiece]);

  const hardDrop = useCallback(() => {
    const { board: b, piece: p, over: o, paused: pz } = stateRef.current;
    if (o || pz) return;
    const y = dropY(b, p);
    setScore((s) => s + (y - p.y) * 2);
    lockPiece(b, { ...p, y });
  }, [lockPiece]);

  useInput((input, key) => {
    if (input === "q" || key.escape) return exit();
    if (over) return;
    if (input === "p") return setPaused((v) => !v);
    if (key.leftArrow) tryMove((p) => ({ ...p, x: p.x - 1 }));
    else if (key.rightArrow) tryMove((p) => ({ ...p, x: p.x + 1 }));
    else if (key.downArrow) softDrop();
    else if (key.upArrow) tryMove((p) => ({ ...p, rot: p.rot + 1 }));
    else if (input === " ") hardDrop();
  });

  // Gravity: drop one row on a cadence that quickens with the level.
  useEffect(() => {
    if (over) return;
    const ms = Math.max(80, 500 - level * 40);
    const id = setInterval(() => {
      if (!stateRef.current.paused) softDrop();
    }, ms);
    return () => clearInterval(id);
  }, [softDrop, over, level, paused]);

  // When there's no TTY, autopilot a short demo so the sample runs and exits.
  useEffect(() => {
    if (interactive) return;
    let moves = 0;
    const id = setInterval(() => {
      if (stateRef.current.over || moves++ > 120) {
        clearInterval(id);
        exit();
        return;
      }
      const r = rngRef.current();
      if (r < 0.3) tryMove((p) => ({ ...p, x: p.x - 1 }));
      else if (r < 0.6) tryMove((p) => ({ ...p, x: p.x + 1 }));
      else if (r < 0.75) tryMove((p) => ({ ...p, rot: p.rot + 1 }));
      else hardDrop();
    }, 90);
    return () => clearInterval(id);
  }, [interactive, tryMove, hardDrop, exit]);

  // Leave the final frame up briefly, then exit on game over.
  useEffect(() => {
    if (!over) return;
    const id = setTimeout(exit, interactive ? 4000 : 600);
    return () => clearTimeout(id);
  }, [over, exit, interactive]);

  return h(
    Box,
    { flexDirection: "row", gap: 2 },
    h(Playfield, { board, piece, over }),
    h(Sidebar, { score, lines, level, nextType, paused, over, interactive }),
  );
}

// The 10×20 well, with the active piece and its drop "ghost" overlaid.
function Playfield({ board, piece, over }) {
  const grid = board.map((row) => row.slice());

  if (!over) {
    const gy = dropY(board, piece);
    for (const [y, x] of rotated(piece.type, piece.rot)) {
      const r = gy + y;
      if (r >= 0 && r < ROWS && !grid[r][piece.x + x]) grid[r][piece.x + x] = { ghost: PIECES[piece.type].color };
    }
    for (const [r, c] of pieceCells(piece)) if (r >= 0) grid[r][c] = PIECES[piece.type].color;
  }

  return h(
    Box,
    { borderStyle: "round", borderColor: over ? "red" : "gray", flexDirection: "column" },
    ...grid.map((row, r) =>
      h(
        Text,
        { key: r },
        ...row.map((cell, c) => {
          if (cell && cell.ghost) return h(Text, { key: c, color: cell.ghost, dimColor: true }, "▒▒");
          if (cell) return h(Text, { key: c, backgroundColor: cell }, "  ");
          return h(Text, { key: c, dimColor: true }, " ·");
        }),
      ),
    ),
  );
}

// Mini preview of an arbitrary piece type in a 4-wide box.
function Preview({ type }) {
  const cells = new Set(rotated(type, 0).map(([y, x]) => `${y},${x}`));
  const n = PIECES[type].n;
  const rows = [];
  for (let y = 0; y < n; y++) {
    rows.push(
      h(
        Text,
        { key: y },
        ...Array.from({ length: n }, (_, x) =>
          cells.has(`${y},${x}`)
            ? h(Text, { key: x, backgroundColor: PIECES[type].color }, "  ")
            : h(Text, { key: x }, "  "),
        ),
      ),
    );
  }
  return h(Box, { flexDirection: "column" }, ...rows);
}

function Stat({ label, value }) {
  return h(
    Box,
    { justifyContent: "space-between", width: 14 },
    h(Text, { dimColor: true }, label),
    h(Text, { bold: true }, String(value)),
  );
}

function Sidebar({ score, lines, level, nextType, paused, over, interactive }) {
  return h(
    Box,
    { flexDirection: "column", gap: 1 },
    h(
      Box,
      { borderStyle: "round", borderColor: "cyan", paddingX: 1, flexDirection: "column" },
      h(Text, { bold: true, color: "cyanBright" }, "▰ RENE TETRIS"),
    ),
    h(
      Box,
      { borderStyle: "single", paddingX: 1, flexDirection: "column" },
      h(Stat, { label: "Score", value: score }),
      h(Stat, { label: "Lines", value: lines }),
      h(Stat, { label: "Level", value: level }),
    ),
    h(
      Box,
      { borderStyle: "single", paddingX: 1, flexDirection: "column", gap: 0 },
      h(Text, { dimColor: true, underline: true }, "Next"),
      h(Preview, { type: nextType }),
    ),
    over
      ? h(Text, { bold: true, color: "red" }, "GAME OVER")
      : paused
      ? h(Text, { bold: true, color: "yellow" }, "❚❚ PAUSED")
      : h(Text, { color: "green" }, "● playing"),
    interactive
      ? h(
          Box,
          { flexDirection: "column" },
          h(Text, { dimColor: true }, "← → move  ↑ rotate"),
          h(Text, { dimColor: true }, "↓ soft   ␣ hard drop"),
          h(Text, { dimColor: true }, "p pause  q quit"),
        )
      : h(Text, { dimColor: true }, "autopilot demo…"),
  );
}

// Tiny seedable PRNG (mulberry32) so the non-TTY demo is reproducible.
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

render(h(App));
