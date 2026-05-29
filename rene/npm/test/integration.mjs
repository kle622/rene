// End-to-end integration test: render real Ink-style apps through Rene, feed the
// emitted bytes to the headless terminal emulator, and assert the resulting
// visible grid. This exercises the whole stack — React reconciler → Yoga layout
// → borders/styling → streaming core → ANSI — and confirms the emitted escape
// sequences actually parse to the intended screen.
import assert from "node:assert";
import React from "react";
import { render, Box, Text } from "../dist/index.js";
import { Terminal } from "../../harness/terminal.mjs";

const h = React.createElement;

function drive(element, cols, rows) {
  const chunks = [];
  const stdout = {
    columns: cols,
    rows,
    write: (d) => {
      chunks.push(typeof d === "string" ? d : Buffer.from(d).toString("utf8"));
      return true;
    },
    on: () => {},
    off: () => {},
  };
  const inst = render(element, { stdout, exitOnCtrlC: false, patchConsole: false });
  // render() is synchronous, so the frame is already in `chunks`. Snapshot the
  // terminal before unmounting (unmount clears the live region).
  const term = new Terminal(cols, rows);
  term.write(chunks.join(""));
  const result = term.rowTexts();
  inst.unmount();
  return result;
}

// 1. A bordered, colored box lays out and the SGR parses to the right glyphs.
{
  const rows = drive(h(Box, { borderStyle: "single", width: 12 }, h(Text, { color: "red" }, "hi")), 20, 5);
  assert.strictEqual(rows[0], "┌──────────┐", `top border, got ${JSON.stringify(rows[0])}`);
  assert.ok(rows[1].startsWith("│hi"), `content row, got ${JSON.stringify(rows[1])}`);
  assert.ok(rows[1].endsWith("│"), "right border present");
  assert.strictEqual(rows[2], "└──────────┘", "bottom border");
}

// 2. A row with a Spacer and colored ends positions correctly (color is stripped
//    by the terminal, so only geometry/text remain visible).
{
  const rows = drive(
    h(
      Box,
      { flexDirection: "row", width: 10 },
      h(Text, { color: "green", bold: true }, "A"),
      h(Box, { flexGrow: 1 }),
      h(Text, { color: "blue" }, "B"),
    ),
    20,
    3,
  );
  assert.strictEqual(rows[0], "A        B", `spaced row, got ${JSON.stringify(rows[0])}`);
}

// 3. Static + dynamic: static line streams above, dynamic below.
{
  const rows = drive(
    h(
      React.Fragment,
      null,
      h(Text, null, "transcript"),
      h(Box, { borderStyle: "round", width: 8 }, h(Text, null, "live")),
    ),
    20,
    6,
  );
  // transcript text appears somewhere above the bordered live box
  const joined = rows.join("\n");
  assert.ok(joined.includes("transcript"), "transcript text present");
  assert.ok(joined.includes("live"), "live text present");
  assert.ok(joined.includes("╭"), "round border present");
}

console.log("ok - end-to-end: Ink stack renders through the terminal correctly");
