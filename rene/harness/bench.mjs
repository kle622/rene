// CPU / render-time benchmark: time the render pipeline (React reconcile + Yoga
// layout + output production) for the *same* app through Ink and Rene.
//
// Two measurements:
//   1. mount — render a fresh frame from scratch (fair & synchronous for both;
//      includes reconciler container setup, so it overstates per-frame cost
//      equally for both — the ratio is the meaningful figure).
//   2. update — drive a sequence of distinct frames into an already-mounted app.
//      Rene's render is synchronous, so this is its true per-frame cost. Ink
//      throttles renders (~30fps, coalescing rapid updates), so its update path
//      is timed as wall-clock to settle a batch and flagged as not directly
//      comparable.
//
// Output is written to a no-op stream so we measure the render pipeline, not
// terminal I/O. Run with:  node --expose-gc bench.mjs
import { performance } from "node:perf_hooks";
import * as reneApi from "../npm/dist/index.js";

const COLS = 60;
const ROWS = 20;

function quietStdout() {
  const stdout = {
    columns: COLS,
    rows: ROWS,
    isTTY: true,
    write: () => true,
    on: () => stdout,
    off: () => stdout,
    once: () => stdout,
    emit: () => false,
    removeListener: () => stdout,
    getColorDepth: () => 24,
  };
  return stdout;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const sum = sorted.reduce((s, x) => s + x, 0);
  return {
    median: sorted[sorted.length >> 1],
    mean: sum / sorted.length,
    p95: sorted[Math.floor(sorted.length * 0.95)],
  };
}

// A moderately complex, animation-shaped app (the kind you'd rerender every
// frame). `i` varies the content so each frame is genuinely different work.
function makeBuild(React) {
  const h = React.createElement;
  return (comps, i) =>
    h(
      comps.Box,
      { flexDirection: "column", borderStyle: "round", borderColor: "cyan", paddingX: 1, width: 50 },
      h(comps.Text, { bold: true, color: "cyanBright" }, `Frame ${i}`),
      h(
        comps.Box,
        { flexDirection: "row", gap: 2 },
        h(comps.Text, { color: "green" }, "left"),
        h(comps.Text, { color: i % 2 ? "yellow" : "red" }, "x".repeat(i % 10)),
        h(comps.Spacer),
        h(comps.Text, { dimColor: true }, "right"),
      ),
      h(
        comps.Text,
        null,
        h(comps.Text, { dimColor: true }, "progress "),
        h(comps.Text, { color: "yellow" }, "#".repeat(i % 16)),
        h(comps.Text, { color: "gray" }, "-".repeat(16 - (i % 16))),
      ),
      h(comps.Text, { wrap: "truncate", dimColor: true }, `note ${i}: ` + "a long descriptive line ".repeat(3)),
    );
}

function benchMount(renderFn, comps, build, n) {
  const stdout = quietStdout();
  for (let i = 0; i < 30; i += 1) {
    const inst = renderFn(build(comps, i), { stdout, patchConsole: false, exitOnCtrlC: false });
    inst.unmount();
  }
  if (global.gc) global.gc();
  const times = [];
  for (let i = 0; i < n; i += 1) {
    const t0 = performance.now();
    const inst = renderFn(build(comps, i), { stdout, patchConsole: false, exitOnCtrlC: false });
    const t1 = performance.now();
    inst.unmount();
    times.push(t1 - t0);
  }
  return stats(times);
}

// Rene-only: synchronous per-frame update cost on a mounted app.
function benchReneUpdate(build, n) {
  const stdout = quietStdout();
  const inst = reneApi.render(build(reneApi, 0), { stdout, patchConsole: false, exitOnCtrlC: false });
  for (let i = 0; i < 30; i += 1) inst.rerender(build(reneApi, i));
  if (global.gc) global.gc();
  const times = [];
  for (let i = 0; i < n; i += 1) {
    const t0 = performance.now();
    inst.rerender(build(reneApi, i));
    const t1 = performance.now();
    times.push(t1 - t0);
  }
  inst.unmount();
  return stats(times);
}

// Ink update throughput: wall-clock to push N rerenders and let the throttled
// writer settle. Not a per-frame CPU figure (Ink coalesces) — reported for
// context only.
async function benchInkUpdateWall(ink, React, build, n) {
  const stdout = quietStdout();
  const inst = ink.render(build(ink, 0), { stdout, patchConsole: false, exitOnCtrlC: false });
  await delay(50);
  const t0 = performance.now();
  for (let i = 0; i < n; i += 1) inst.rerender(build(ink, i));
  await delay(80); // let the throttle flush the final frame
  const t1 = performance.now();
  inst.unmount();
  return (t1 - t0) / n;
}

async function main() {
  let ink, React;
  try {
    ink = await import("ink");
    React = (await import("react")).default;
  } catch {
    console.log("Ink/React not installed — run `npm install` in harness/ to enable the comparison.");
    process.exit(0);
  }

  const build = makeBuild(React);
  const N = 400;

  const reneMount = benchMount((el, o) => reneApi.render(el, o), reneApi, build, N);
  const inkMount = benchMount((el, o) => ink.render(el, o), ink, build, N);
  const reneUpdate = benchReneUpdate(build, N);
  const inkUpdateWall = await benchInkUpdateWall(ink, React, build, N);

  const ms = (x) => x.toFixed(3).padStart(8);
  console.log(`\nRender-time benchmark — same app, ${COLS}x${ROWS}, ${N} samples, output discarded\n`);
  console.log("                      median      mean       p95   (ms/frame)");
  console.log(`  mount   Rene     ${ms(reneMount.median)}  ${ms(reneMount.mean)}  ${ms(reneMount.p95)}`);
  console.log(`  mount   Ink      ${ms(inkMount.median)}  ${ms(inkMount.mean)}  ${ms(inkMount.p95)}`);
  const ratio = inkMount.median / reneMount.median;
  console.log(
    `\n  → on a full-frame mount, Rene is ${ratio.toFixed(2)}x ${ratio >= 1 ? "faster" : "slower"} than Ink (median).`,
  );
  console.log(`\n  update  Rene (sync per-frame)   median ${ms(reneUpdate.median)}  p95 ${ms(reneUpdate.p95)}`);
  console.log(`  update  Ink  (throttled, wall)  ~${inkUpdateWall.toFixed(3)} ms/rerender call`);
  console.log(
    "          (Ink coalesces rerenders to ~30fps, so its update path skips frames rather than rendering each.)\n",
  );
  process.exit(0);
}

main();
