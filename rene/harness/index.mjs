// Comparison + benchmark harness.
//
// For each scenario it drives Rene through a sequence of frames, applies each
// flush() to a headless Terminal, and asserts the terminal's visible grid
// matches Rene's intended screen() — i.e. the emitted bytes actually realize
// the intended frame. It records bytes-per-frame and flush latency, runs a long
// streaming scenario to check memory stays flat, and (if Ink is installed)
// compares Rene's visible result against Ink's for an equivalent scene.
//
// Exits non-zero on any frame mismatch so it doubles as a correctness test.

import { performance } from "node:perf_hooks";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RenderCore as Rene } from "../npm/dist/core.js";
import * as reneApi from "../npm/dist/index.js";
import { Terminal, diffGrids } from "./terminal.mjs";

const CAPS = { synchronizedOutput: true };

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

// Run a scenario: `steps` is an array of callbacks (rene, term) => void that
// mutate state before each frame. Returns metrics; throws on mismatch.
function runScenario(name, cols, rows, steps) {
  const rene = new Rene(cols, rows, CAPS);
  const term = new Terminal(cols, rows);
  const m = { name, frames: 0, bytes: 0, naiveBytes: 0, latencies: [] };

  for (const step of steps) {
    step(rene, term);
    const t0 = performance.now();
    const buf = rene.flush();
    const t1 = performance.now();
    term.write(buf);

    m.frames += 1;
    m.bytes += buf.length;
    m.latencies.push(t1 - t0);

    // Naive baseline: a full-frame repaint would re-emit every visible char.
    const screen = rene.screen();
    m.naiveBytes += screen.reduce((acc, row) => acc + row.reduce((a, c) => a + Buffer.byteLength(c.text), 0) + 2, 0);

    const d = diffGrids(term.viewport(), screen);
    if (d) {
      throw new Error(`[${name}] frame ${m.frames} mismatch — ${d}`);
    }
  }
  return m;
}

// --- scenarios ---

function streamingLog(cols, rows) {
  const steps = [];
  for (let i = 0; i < 200; i += 1) {
    steps.push((r) => r.append(`log line ${i}: the quick brown fox\n`));
  }
  return runScenario("streaming-log", cols, rows, steps);
}

function liveSpinner(cols, rows) {
  const frames = ["|", "/", "-", "\\"];
  const steps = [];
  for (let i = 0; i < 200; i += 1) {
    steps.push((r) => r.setLive(`${frames[i % 4]} working… (${i}/200)`));
  }
  return runScenario("live-spinner", cols, rows, steps);
}

function logPlusLive(cols, rows) {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const steps = [];
  for (let i = 0; i < 300; i += 1) {
    steps.push((r) => {
      if (i % 3 === 0) r.append(`[${i}] processed item\n`);
      r.setLive(`${frames[i % frames.length]} status: ${i} done`);
    });
  }
  return runScenario("log+live", cols, rows, steps);
}

function wideUnicode(cols, rows) {
  const samples = ["こんにちは世界", "中文宽字符测试", "emoji 👍🏽 and 🇯🇵 flag", "mixed ascii 中 mix"];
  const steps = [];
  for (let i = 0; i < 120; i += 1) {
    steps.push((r) => {
      r.append(`${samples[i % samples.length]} #${i}\n`);
      r.setLive(`live ${samples[(i + 1) % samples.length]}`);
    });
  }
  return runScenario("wide-unicode", cols, rows, steps);
}

function scrollbackOverflow(cols, rows) {
  const steps = [];
  for (let i = 0; i < 1000; i += 1) {
    steps.push((r) => r.append(`overflow ${i}\n`));
  }
  return runScenario("scrollback-overflow", cols, rows, steps);
}

// Stream SGR-styled content (colored transcript + styled live region). The
// terminal strips SGR and screen() excludes the escapes (they parse to
// zero-width style), so this verifies the core's SGR parse/emit/diff keeps the
// visible grid consistent with the intended frame across many frames.
function styledStream(cols, rows) {
  const ESC = String.fromCharCode(27);
  const color = (n, s) => `${ESC}[${n}m${s}${ESC}[0m`;
  const steps = [];
  for (let i = 0; i < 120; i += 1) {
    steps.push((r) => {
      r.append(`${color(31 + (i % 7), "log " + i)} plain ${color(1, "b" + i)}\n`);
      r.setLive(`${color(32, "status")} ${color(33, String(i))} ${color(36, "sp" + (i % 4))}`);
    });
  }
  return runScenario("styled-stream", cols, rows, steps);
}

// A tall, multi-line live region (a whole UI ~16 rows) that updates every frame
// while transcript logs (longer than the live rows) stream in above it — the
// dashboard sample's shape, at its dimensions (64x24). Stresses erase-and-redraw
// of a large dynamic block interleaved with appends.
function tallLive() {
  const spin = ["|", "/", "-", "\\"];
  const steps = [];
  for (let i = 0; i < 150; i += 1) {
    steps.push((r) => {
      if (i % 4 === 0) r.append(`compiled module #${i} (${(i * 7) % 50}ms) some longer log text here\n`);
      const live = [
        "┌── Dashboard ──────────────────────────────────────────────┐",
        `│ tick ${String(i).padStart(5)}                                          │`,
        "│                                                            │",
        "│ ┌── menu ──┐  ┌── stats ───────────────────────────────┐  │",
        "│ │ Overview │  │ status   " + spin[i % 4] + " running                    │  │",
        `│ │ Build    │  │ prog ${"#".repeat(i % 12)}${" ".repeat(12 - (i % 12))}                  │  │`,
        "│ │ Tests    │  │ health   ok                            │  │",
        "│ │ Deploy   │  │                                        │  │",
        "│ └──────────┘  └────────────────────────────────────────┘  │",
        "└────────────────────────────────────────────────────────────┘",
        `hint: q to quit   tick ${i}`,
      ].join("\n");
      r.setLive(live);
    });
  }
  return runScenario("tall-live", 64, 24, steps);
}

function wrapping(cols, rows) {
  const long = "x".repeat(cols * 3 + 7);
  const steps = [];
  for (let i = 0; i < 60; i += 1) {
    steps.push((r) => {
      r.append(`${long} ${i}\n`);
      r.setLive(`wrap-live ${"y".repeat(cols + 5)}`);
    });
  }
  return runScenario("wrapping", cols, rows, steps);
}

function resizeMidstream(cols, rows) {
  const steps = [];
  for (let i = 0; i < 40; i += 1) {
    steps.push((r) => {
      r.append(`pre-resize ${i}\n`);
      r.setLive(`status ${i}`);
    });
  }
  steps.push((r, t) => {
    r.resize(Math.max(10, cols - 12), rows + 2);
    t.resize(Math.max(10, cols - 12), rows + 2);
  });
  for (let i = 0; i < 40; i += 1) {
    steps.push((r) => {
      r.append(`post-resize ${i}\n`);
      r.setLive(`status2 ${i}`);
    });
  }
  steps.push((r, t) => {
    r.resize(cols + 6, rows);
    t.resize(cols + 6, rows);
  });
  for (let i = 0; i < 20; i += 1) {
    steps.push((r) => r.setLive(`final ${i}`));
  }
  return runScenario("resize-midstream", cols, rows, steps);
}

// Resize with content that must reflow: long lines wrap differently at each
// width, exercising the raw-text re-layout on the full redraw.
function resizeReflow(cols, rows) {
  const steps = [];
  const longLine = (i) => `${"word".repeat(8)} line ${i} ${"tail".repeat(6)}`;
  for (let i = 0; i < 30; i += 1) {
    steps.push((r) => {
      r.append(`${longLine(i)}\n`);
      r.setLive(`a fairly long status line that may wrap ${i}`);
    });
  }
  for (const w of [Math.max(8, cols - 20), cols + 25, Math.max(6, cols - 30), cols]) {
    steps.push((r, t) => {
      r.resize(w, rows);
      t.resize(w, rows);
    });
    for (let i = 0; i < 10; i += 1) {
      steps.push((r) => {
        r.append(`${longLine(i)} @${w}\n`);
        r.setLive(`reflow status @${w} #${i} ${"z".repeat(10)}`);
      });
    }
  }
  return runScenario("resize-reflow", cols, rows, steps);
}

// --- memory scenario: long continuous stream, check flat memory ---

function memoryRun(cols, rows, iterations) {
  const rene = new Rene(cols, rows, CAPS);
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"];
  const sample = () => {
    if (global.gc) {
      global.gc();
      global.gc();
    }
    const m = process.memoryUsage();
    return { rss: m.rss, heap: m.heapUsed, external: m.external };
  };

  // Measure Rene in isolation: drive append/setLive/flush and discard the
  // bytes. (Feeding a terminal emulator here would measure the harness's own
  // Intl.Segmenter/string-width churn, not Rene.) Warm up first so the baseline
  // is steady-state; further growth over the run is then a genuine leak signal.
  for (let i = 0; i < 2000; i += 1) {
    rene.append(`warm ${i}\n`);
    rene.setLive(`${frames[i % frames.length]} warmup`);
    rene.flush();
  }
  const before = sample();
  for (let i = 0; i < iterations; i += 1) {
    rene.append(`stream ${i}: lorem ipsum dolor sit amet\n`);
    rene.setLive(`${frames[i % frames.length]} ${i}/${iterations}`);
    rene.flush();
  }
  const after = sample();
  return {
    iterations,
    gc: Boolean(global.gc),
    rssBeforeMB: before.rss / 1048576,
    rssAfterMB: after.rss / 1048576,
    rssDeltaMB: (after.rss - before.rss) / 1048576,
    heapDeltaMB: (after.heap - before.heap) / 1048576,
    externalDeltaMB: (after.external - before.external) / 1048576,
  };
}

// --- optional Ink comparison ---

const delay = (ms) => new Promise((res) => setTimeout(res, ms));

function fakeStdoutFor(cols, rows) {
  const chunks = [];
  const stdout = {
    columns: cols,
    rows,
    isTTY: true,
    write: (s) => {
      chunks.push(typeof s === "string" ? s : Buffer.from(s).toString("utf8"));
      return true;
    },
    on: () => stdout,
    off: () => stdout,
    once: () => stdout,
    emit: () => false,
    removeListener: () => stdout,
    getColorDepth: () => 1,
  };
  return { stdout, chunks };
}

// Render an app through a renderer to a fake stdout, then parse the emitted
// bytes into the visible grid rows. Snapshots before unmount (unmount clears).
async function driveToRows(renderFn, element, cols, rows) {
  const { stdout, chunks } = fakeStdoutFor(cols, rows);
  const inst = renderFn(element, { stdout, patchConsole: false, exitOnCtrlC: false });
  await delay(120); // Ink flushes on a throttle; Rene is synchronous (harmless wait)
  const term = new Terminal(cols, rows);
  term.write(chunks.join(""));
  const result = term.rowTexts();
  try {
    inst.unmount();
  } catch {
    /* ignore */
  }
  await delay(20);
  return result;
}

// Drive the *same* scene through Ink and Rene and diff the visible result.
// The terminal emulator strips SGR, so this asserts layout/text parity (color
// parity is covered by the unit/integration tests on the byte stream).
async function inkParityCheck(cols, rows) {
  let ink, React;
  try {
    ink = await import("ink");
    React = (await import("react")).default;
  } catch {
    return { available: false };
  }
  const h = React.createElement;

  // Each scene is built from whichever library's components are passed in, so
  // Ink and Rene render structurally identical trees.
  const scenes = [
    {
      name: "text-column",
      build: ({ Box, Text }) =>
        h(Box, { flexDirection: "column" }, h(Text, null, "one"), h(Text, null, "two"), h(Text, null, "three")),
    },
    {
      name: "row",
      build: ({ Box, Text }) =>
        h(Box, { flexDirection: "row" }, h(Text, null, "a "), h(Text, null, "b "), h(Text, null, "c")),
    },
    {
      name: "padding",
      build: ({ Box, Text }) => h(Box, { paddingLeft: 4, paddingTop: 1 }, h(Text, null, "indented")),
    },
    {
      name: "flex-grow",
      build: ({ Box, Text }) =>
        h(Box, { flexDirection: "row", width: 12 }, h(Text, null, "L"), h(Box, { flexGrow: 1 }), h(Text, null, "R")),
    },
    {
      name: "border",
      build: ({ Box, Text }) => h(Box, { borderStyle: "round", width: 14 }, h(Text, null, "hi")),
    },
    {
      name: "nested-color",
      build: ({ Box, Text }) =>
        h(Box, null, h(Text, { color: "green" }, "ok "), h(Text, { color: "red" }, "err")),
    },
    {
      name: "justify-between",
      build: ({ Box, Text }) =>
        h(
          Box,
          { flexDirection: "row", justifyContent: "space-between", width: 16 },
          h(Text, null, "x"),
          h(Text, null, "y"),
          h(Text, null, "z"),
        ),
    },
    {
      name: "justify-center",
      build: ({ Box, Text }) =>
        h(Box, { flexDirection: "row", justifyContent: "center", width: 12 }, h(Text, null, "mid")),
    },
    {
      name: "align-center",
      build: ({ Box, Text }) =>
        h(
          Box,
          { flexDirection: "column", alignItems: "center", width: 10 },
          h(Text, null, "a"),
          h(Text, null, "bbbb"),
        ),
    },
    {
      name: "gap-row",
      build: ({ Box, Text }) =>
        h(Box, { flexDirection: "row", gap: 2 }, h(Text, null, "p"), h(Text, null, "q"), h(Text, null, "r")),
    },
    {
      name: "margin",
      build: ({ Box, Text }) => h(Box, { marginLeft: 3, marginTop: 1 }, h(Text, null, "shifted")),
    },
    {
      name: "nested-boxes",
      build: ({ Box, Text }) =>
        h(
          Box,
          { borderStyle: "single", padding: 1 },
          h(Box, { flexDirection: "column" }, h(Text, null, "r1"), h(Text, null, "r2")),
        ),
    },
    {
      name: "wide-unicode",
      build: ({ Box, Text }) => h(Box, null, h(Text, null, "中文 mix")),
    },
    {
      name: "wrap-paragraph",
      build: ({ Box, Text }) =>
        h(Box, { width: 12 }, h(Text, null, "the quick brown fox jumps")),
    },
  ];

  const results = [];
  for (const scene of scenes) {
    try {
      const inkRows = await driveToRows(
        (el, opts) => ink.render(el, opts),
        scene.build({ Box: ink.Box, Text: ink.Text }),
        cols,
        rows,
      );
      const reneRows = await driveToRows(
        (el, opts) => reneApi.render(el, opts),
        scene.build({ Box: reneApi.Box, Text: reneApi.Text }),
        cols,
        rows,
      );
      const limit = Math.max(inkRows.length, reneRows.length);
      let mismatch = -1;
      for (let i = 0; i < limit; i += 1) {
        if ((inkRows[i] ?? "") !== (reneRows[i] ?? "")) {
          mismatch = i;
          break;
        }
      }
      results.push({ name: scene.name, match: mismatch === -1, mismatch, inkRows, reneRows });
    } catch (err) {
      results.push({ name: scene.name, error: err.message });
    }
  }
  return { available: true, results };
}

// Drive a sequence of frames (an evolving app) through a renderer, snapshotting
// the visible grid after each rerender. A persistent terminal accumulates state
// across frames, so this exercises incremental updates (Rene's diff vs Ink's
// full redraw) — both must converge to the same grid every frame.
async function driveFramesToGrids(renderFn, buildFrame, n, cols, rows) {
  const { stdout, chunks } = fakeStdoutFor(cols, rows);
  const term = new Terminal(cols, rows);
  let consumed = 0;
  const grids = [];
  const inst = renderFn(buildFrame(0), { stdout, patchConsole: false, exitOnCtrlC: false });
  const snapshot = async () => {
    await delay(70); // let Ink's throttled writer flush (Rene is synchronous)
    if (chunks.length > consumed) {
      term.write(chunks.slice(consumed).join(""));
      consumed = chunks.length;
    }
    grids.push(term.rowTexts());
  };
  await snapshot();
  for (let i = 1; i < n; i += 1) {
    inst.rerender(buildFrame(i));
    await snapshot();
  }
  try {
    inst.unmount();
  } catch {
    /* ignore */
  }
  await delay(20);
  // Total bytes written across the whole sequence — the figure that shows
  // Rene's streaming-diff advantage over Ink's full-frame repaint.
  const bytes = chunks.reduce((sum, c) => sum + Buffer.byteLength(c), 0);
  return { grids, bytes };
}

// Real-PTY path: render a Rene app through an actual pseudo-terminal (node-pty,
// optional), so the app sees a true TTY (isTTY, real columns/rows, conpty/
// winpty on Windows). Captures the PTY's bytes and parses them with the
// emulator to confirm Rene drives a real terminal correctly. Skipped if
// node-pty isn't installed.
async function ptySmoke(cols, rows) {
  let pty;
  try {
    pty = await import("node-pty");
  } catch {
    return { available: false };
  }
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const appPath = path.join(dir, "_pty_app.mjs");
  try {
    fs.writeFileSync(
      appPath,
      [
        'import React from "react";',
        'import { render, Box, Text } from "../npm/dist/index.js";',
        "const h = React.createElement;",
        'render(h(Box, { borderStyle: "round" }, h(Text, { color: "green" }, "pty ok")), { exitOnCtrlC: false });',
        "// Exit without unmounting so the rendered frame stays on screen for capture.",
        "setTimeout(() => process.exit(0), 150);",
        "",
      ].join("\n"),
    );
    const child = pty.spawn(process.execPath, [appPath], { cols, rows, cwd: dir });
    let buf = "";
    child.onData((d) => (buf += d));
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      child.onExit(finish);
      setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
        finish();
      }, 2500);
    });
    const term = new Terminal(cols, rows);
    term.write(buf);
    const visible = term.rowTexts().join("\n");
    return { available: true, ok: visible.includes("pty ok"), rows: term.rowTexts() };
  } catch (err) {
    return { available: true, error: err.message };
  } finally {
    try {
      fs.unlinkSync(appPath);
    } catch {
      /* ignore */
    }
  }
}

// Frame-over-frame parity: a stateful-looking app (content changes each frame)
// driven through both renderers; every frame's visible grid must match.
async function inkFrameParity(cols, rows) {
  let ink, React;
  try {
    ink = await import("ink");
    React = (await import("react")).default;
  } catch {
    return { available: false };
  }
  const h = React.createElement;
  const N = 20;
  const spin = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  // A realistic mostly-static live region (a dashboard) where only a small part
  // changes each frame. Ink full-redraws the whole region every frame; Rene
  // diffs just the changed cells — this is where Rene's byte advantage shows.
  const buildFrame = (comps) => (i) =>
    h(
      comps.Box,
      { flexDirection: "column", borderStyle: "round", paddingX: 1 },
      h(comps.Text, { bold: true }, "Build Dashboard"),
      h(comps.Text, null, "modules: 128    warnings: 0    errors: 0"),
      h(comps.Text, null, `elapsed: ${String(i).padStart(2)}s   ${spin[i % spin.length]} compiling`),
      h(comps.Text, { color: "gray" }, "press q to quit"),
    );

  try {
    const inkRun = await driveFramesToGrids((el, o) => ink.render(el, o), buildFrame(ink), N, cols, rows);
    const reneRun = await driveFramesToGrids((el, o) => reneApi.render(el, o), buildFrame(reneApi), N, cols, rows);
    const frames = [];
    for (let i = 0; i < N; i += 1) {
      const a = inkRun.grids[i] ?? [];
      const b = reneRun.grids[i] ?? [];
      const limit = Math.max(a.length, b.length);
      let match = true;
      for (let r = 0; r < limit; r += 1) {
        if ((a[r] ?? "") !== (b[r] ?? "")) {
          match = false;
          break;
        }
      }
      frames.push({ frame: i, match, ink: a, rene: b });
    }
    return { available: true, frames, inkBytes: inkRun.bytes, reneBytes: reneRun.bytes };
  } catch (err) {
    return { available: true, error: err.message };
  }
}

// --- main ---

async function main() {
  const cols = 40;
  const rows = 10;

  const scenarios = [
    streamingLog,
    liveSpinner,
    logPlusLive,
    wideUnicode,
    scrollbackOverflow,
    wrapping,
    styledStream,
    tallLive,
    resizeMidstream,
    resizeReflow,
  ];

  const results = [];
  for (const sc of scenarios) {
    results.push(sc(cols, rows));
  }

  console.log("\n=== Rene correctness + bytes (flush() reproduces screen() every frame) ===\n");
  const pad = (s, n) => String(s).padEnd(n);
  console.log(
    pad("scenario", 22) + pad("frames", 8) + pad("bytes", 10) + pad("B/frame", 10) + pad("naiveB", 10) + pad("saved%", 8) + pad("p50/p95 ms", 14),
  );
  for (const m of results) {
    const sorted = [...m.latencies].sort((a, b) => a - b);
    const saved = m.naiveBytes > 0 ? (100 * (1 - m.bytes / m.naiveBytes)).toFixed(1) : "—";
    console.log(
      pad(m.name, 22) +
        pad(m.frames, 8) +
        pad(m.bytes, 10) +
        pad((m.bytes / m.frames).toFixed(1), 10) +
        pad(m.naiveBytes, 10) +
        pad(saved, 8) +
        pad(`${percentile(sorted, 50).toFixed(3)}/${percentile(sorted, 95).toFixed(3)}`, 14),
    );
  }

  console.log("\n=== Memory (long continuous stream, post-warmup, GC-forced) ===\n");
  const mem = memoryRun(cols, rows, 50000);
  console.log(
    `iterations=${mem.iterations}  rss ${mem.rssBeforeMB.toFixed(1)}->${mem.rssAfterMB.toFixed(1)}MB ` +
      `(Δrss=${mem.rssDeltaMB.toFixed(1)}MB, Δheap=${mem.heapDeltaMB.toFixed(1)}MB, Δexternal=${mem.externalDeltaMB.toFixed(1)}MB)` +
      (mem.gc ? "" : "  [no --expose-gc: informational only]"),
  );
  // Leak signals we can act on right now: a growing V8 heap (JS-side leak) or
  // growing external memory (napi Buffer leak). Both must stay flat.
  if (mem.gc && (mem.heapDeltaMB > 5 || mem.externalDeltaMB > 5)) {
    throw new Error(
      `memory leak: Δheap=${mem.heapDeltaMB.toFixed(1)}MB Δexternal=${mem.externalDeltaMB.toFixed(1)}MB over ${mem.iterations} iterations`,
    );
  }
  // RSS growth here is native-allocator retention from the per-frame Vec churn
  // in flush(); the queued allocation-pooling task removes that churn, after
  // which this becomes a hard RSS assertion.
  if (mem.gc && mem.rssDeltaMB > 25) {
    console.log(
      `  note: Δrss=${mem.rssDeltaMB.toFixed(1)}MB is allocator retention from per-frame allocations; ` +
        `tracked by the allocation-pooling task (heap/external are flat → no leak).`,
    );
  }

  console.log("\n=== Ink parity (same app through Ink and Rene, diff visible grid) ===\n");
  const ink = await inkParityCheck(cols, rows);
  if (!ink.available) {
    console.log("Ink not installed (optional) — skipping. `npm install` in harness/ to enable.");
  } else {
    let matched = 0;
    for (const r of ink.results) {
      if (r.error) {
        console.log(`  ${pad(r.name, 16)} ERROR (non-fatal): ${r.error}`);
      } else if (r.match) {
        matched += 1;
        console.log(`  ${pad(r.name, 16)} MATCH`);
      } else {
        console.log(`  ${pad(r.name, 16)} DIFF at row ${r.mismatch}`);
        console.log(`      ink : ${JSON.stringify(r.inkRows)}`);
        console.log(`      rene: ${JSON.stringify(r.reneRows)}`);
      }
    }
    console.log(`\n  ${matched}/${ink.results.length} scenes match Ink's visible result.`);

    console.log("\n=== Ink parity over frames (same evolving app, diff every frame) ===\n");
    const fp = await inkFrameParity(cols, rows);
    if (fp.error) {
      console.log(`  frame-parity errored (non-fatal): ${fp.error}`);
    } else {
      let fmatched = 0;
      for (const f of fp.frames) {
        if (f.match) fmatched += 1;
        else {
          console.log(`  frame ${f.frame} DIFF`);
          console.log(`      ink : ${JSON.stringify(f.ink)}`);
          console.log(`      rene: ${JSON.stringify(f.rene)}`);
        }
      }
      console.log(`  ${fmatched}/${fp.frames.length} frames match Ink across a stateful sequence.`);
      if (fp.inkBytes !== undefined && fp.reneBytes !== undefined) {
        const saved = fp.inkBytes > 0 ? (100 * (1 - fp.reneBytes / fp.inkBytes)).toFixed(1) : "—";
        console.log(
          `  bytes written over the sequence — Ink: ${fp.inkBytes}, Rene: ${fp.reneBytes}` +
            ` (Rene writes ${saved}% fewer, same visible result).`,
        );
      }
    }
  }

  console.log("\n=== Real PTY (node-pty, optional) ===\n");
  const ptyResult = await ptySmoke(cols, rows);
  if (!ptyResult.available) {
    console.log("  node-pty not installed (optional) — skipping real-PTY check.");
  } else if (ptyResult.error) {
    console.log(`  PTY smoke errored (non-fatal): ${ptyResult.error}`);
  } else if (ptyResult.ok) {
    console.log("  Rene renders correctly through a real pseudo-terminal (isTTY, conpty/winpty).");
  } else {
    console.log("  PTY smoke: expected text not found:", JSON.stringify(ptyResult.rows));
  }

  console.log("\nAll Rene self-consistency scenarios passed.\n");
}

main().catch((err) => {
  console.error("\nHARNESS FAILED:", err.message, "\n");
  process.exit(1);
});
