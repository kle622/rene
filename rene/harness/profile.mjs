// CPU profile helper: mount the bench-shaped app through Rene and rerender it
// in a tight synchronous loop, so a `node --cpu-prof` run attributes self-time
// to the real per-frame hot functions. Run:
//   node --cpu-prof --cpu-prof-dir=harness/prof --cpu-prof-name=rene.cpuprofile harness/profile.mjs
import * as reneApi from "../npm/dist/index.js";
import React from "../npm/node_modules/react/index.js";

const h = React.createElement;
const COLS = 60;
const ROWS = 20;
const N = 4000;

function quietStdout() {
  const s = {
    columns: COLS,
    rows: ROWS,
    isTTY: true,
    write: () => true,
    on: () => s,
    off: () => s,
    once: () => s,
    emit: () => false,
    removeListener: () => s,
    getColorDepth: () => 24,
  };
  return s;
}

function build(i) {
  return h(
    reneApi.Box,
    { flexDirection: "column", borderStyle: "round", borderColor: "cyan", paddingX: 1, width: 50 },
    h(reneApi.Text, { bold: true, color: "cyanBright" }, `Frame ${i}`),
    h(
      reneApi.Box,
      { flexDirection: "row", gap: 2 },
      h(reneApi.Text, { color: "green" }, "left"),
      h(reneApi.Text, { color: i % 2 ? "yellow" : "red" }, "x".repeat(i % 10)),
      h(reneApi.Spacer),
      h(reneApi.Text, { dimColor: true }, "right"),
    ),
    h(
      reneApi.Text,
      null,
      h(reneApi.Text, { dimColor: true }, "progress "),
      h(reneApi.Text, { color: "yellow" }, "#".repeat(i % 16)),
      h(reneApi.Text, { color: "gray" }, "-".repeat(16 - (i % 16))),
    ),
    h(reneApi.Text, { wrap: "truncate", dimColor: true }, `note ${i}: ` + "a long descriptive line ".repeat(3)),
  );
}

const stdout = quietStdout();
const inst = reneApi.render(build(0), { stdout, patchConsole: false, exitOnCtrlC: false });
const t0 = process.hrtime.bigint();
for (let i = 0; i < N; i += 1) inst.rerender(build(i));
const t1 = process.hrtime.bigint();
inst.unmount();
console.log(`${N} rerenders in ${Number(t1 - t0) / 1e6}ms = ${Number(t1 - t0) / 1e6 / N}ms/frame`);
