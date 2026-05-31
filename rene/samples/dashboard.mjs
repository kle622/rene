// A complex Rene demo: an animated build dashboard that exercises the full
// feature set — Yoga flexbox (rows/columns, gap, padding, borders, flexGrow,
// justifyContent/alignItems, width), Text styling (colors, bright/bg/bold/dim/
// underline/inverse, per-span nested color, wrap:truncate), <Static> streaming
// logs, <Spacer>, <Newline>, <Transform>, focus (useFocus/useFocusManager,
// Tab navigation), input (useInput: arrows / space / q), measureElement, and
// useApp for exit.
//
// Run with:  node dashboard.mjs   (interactive in a TTY; auto-plays + exits)
import {
  render,
  Box,
  Text,
  Static,
  Spacer,
  Newline,
  Transform,
  useApp,
  useInput,
  useStdout,
  useFocus,
  useFocusManager,
  measureElement,
} from "../npm/dist/index.js";
import { React } from "./_react.mjs";

const { useState, useEffect, useRef, useCallback } = React;
const h = React.createElement;

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MENU = ["Overview", "Build", "Tests", "Deploy", "Settings"];
const BAR_WIDTH = 24;
const WIDTH = 64;

// A focusable chip in the bottom focus ring (demonstrates useFocus).
function Chip({ label }) {
  const { isFocused } = useFocus();
  return h(
    Text,
    { color: isFocused ? "black" : "gray", backgroundColor: isFocused ? "yellow" : undefined, bold: isFocused },
    ` ${label} `,
  );
}

function Header({ tick }) {
  return h(
    Box,
    {
      borderStyle: "round",
      borderColor: "cyan",
      paddingX: 1,
      width: WIDTH,
      justifyContent: "space-between",
    },
    h(Text, { bold: true, color: "cyanBright" }, "▰ Rene Dashboard"),
    h(
      Text,
      null,
      h(Text, { color: "green" }, "● "),
      h(Text, { dimColor: true }, `live · uptime ${Math.floor(tick * 0.08)}s`),
    ),
  );
}

function Menu({ selected }) {
  return h(
    Box,
    { flexDirection: "column", borderStyle: "single", paddingX: 1, width: 22 },
    h(Text, { underline: true, bold: true }, "Sections"),
    h(Newline),
    ...MENU.map((item, i) =>
      h(
        Text,
        {
          key: item,
          color: i === selected ? "black" : "white",
          backgroundColor: i === selected ? "cyan" : undefined,
        },
        `${i === selected ? " ▶ " : "   "}${item.padEnd(14)}`,
      ),
    ),
  );
}

function Panel({ selected, tick, onMeasured }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) {
      const { width, height } = measureElement(ref.current);
      onMeasured(`${width}×${height}`);
    }
  });

  const filled = tick % (BAR_WIDTH + 1);
  const pct = Math.round((filled / BAR_WIDTH) * 100);

  return h(
    Box,
    { ref, flexDirection: "column", borderStyle: "single", borderColor: "magenta", paddingX: 1, flexGrow: 1 },
    h(Text, { bold: true, color: "magentaBright" }, MENU[selected]),
    h(Newline),
    h(
      Text,
      null,
      h(Text, { dimColor: true }, "status   "),
      h(Text, { color: tick % 2 ? "green" : "greenBright" }, `${SPINNER[tick % SPINNER.length]} running`),
    ),
    h(
      Text,
      null,
      h(Text, { dimColor: true }, "progress "),
      h(Text, { color: "yellow" }, "█".repeat(filled)),
      h(Text, { color: "gray" }, "░".repeat(BAR_WIDTH - filled)),
      h(Text, null, ` ${String(pct).padStart(3)}%`),
    ),
    h(
      Text,
      null,
      h(Text, { dimColor: true }, "health   "),
      h(Text, { color: "green" }, "ok"),
      h(Text, { dimColor: true }, " · "),
      h(Text, { color: "red", bold: true }, "0 errors"),
      h(Text, { dimColor: true }, " · "),
      h(Text, { color: "yellow" }, `${tick % 3} warnings`),
    ),
    h(Newline),
    // wrap:truncate shows the ellipsis truncation mode
    h(
      Text,
      { wrap: "truncate", dimColor: true },
      "note: this descriptive line is intentionally long so it is truncated with an ellipsis to fit the panel",
    ),
  );
}

function App() {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const { enableFocus } = useFocusManager();
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState(0);
  const [logs, setLogs] = useState([]);
  const [measured, setMeasured] = useState("?");

  useEffect(() => {
    enableFocus();
  }, [enableFocus]);

  const addLog = useCallback((msg) => {
    setLogs((prev) => [...prev, msg].slice(-200));
  }, []);

  useInput((input, key) => {
    if (input === "q") exit();
    else if (key.upArrow) setSelected((s) => (s - 1 + MENU.length) % MENU.length);
    else if (key.downArrow) setSelected((s) => (s + 1) % MENU.length);
    else if (input === " ") addLog(`manual event @ tick ${tick}`);
  });

  // Animate: tick the spinner, stream logs, cycle the section, then exit.
  useEffect(() => {
    const id = setInterval(() => {
      setTick((t) => {
        const n = t + 1;
        if (n % 6 === 0) addLog(`compiled module #${Math.floor(n / 6)} (${(Math.random() * 40 + 5) | 0}ms)`);
        if (n % 13 === 0) setSelected((s) => (s + 1) % MENU.length);
        if (n >= 84) {
          clearInterval(id);
          exit();
        }
        return n;
      });
    }, 80);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cols = (stdout && stdout.columns) || WIDTH;

  return h(
    Box,
    { flexDirection: "column" },
    // <Static>: written once, scrolls into history above the live UI.
    h(Static, { items: logs }, (item, i) =>
      h(
        Box,
        { key: i },
        h(Text, { dimColor: true }, "· "),
        h(Text, { color: "green" }, "✓ "),
        h(Text, null, item),
      ),
    ),
    h(Header, { tick }),
    h(
      Box,
      { flexDirection: "row", gap: 2, marginTop: 1, width: WIDTH },
      h(Menu, { selected }),
      h(Panel, { selected, tick, onMeasured: setMeasured }),
    ),
    // Focus ring (Tab / Shift+Tab to move focus between chips).
    h(
      Box,
      { marginTop: 1, width: WIDTH },
      h(Text, { dimColor: true }, "focus: "),
      h(Chip, { label: "Logs" }),
      h(Text, null, " "),
      h(Chip, { label: "Stats" }),
      h(Text, null, " "),
      h(Chip, { label: "Alerts" }),
    ),
    // Footer: inverse key hints + Spacer + a Transform that uppercases.
    h(
      Box,
      { flexDirection: "row", width: WIDTH, marginTop: 1 },
      h(Text, { inverse: true }, " q "),
      h(Text, { dimColor: true }, " quit  "),
      h(Text, { inverse: true }, " ↑↓ "),
      h(Text, { dimColor: true }, " select  "),
      h(Text, { inverse: true }, " tab "),
      h(Text, { dimColor: true }, " focus  "),
      h(Text, { inverse: true }, " ␣ "),
      h(Text, { dimColor: true }, " log"),
      h(Spacer),
      h(Transform, { transform: (s) => s.toUpperCase() }, h(Text, { color: "gray" }, `${cols}c · panel ${measured}`)),
    ),
  );
}

render(h(App));
