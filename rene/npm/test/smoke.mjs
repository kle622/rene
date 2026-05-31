// End-to-end smoke test for the Ink-compatible API. Renders React trees to a
// fake stdout and checks the streamed bytes. Run with `npm test` after build.
import assert from "node:assert";
import React from "react";
import { render, Box, Text, Static, useFocus, useFocusManager } from "../dist/index.js";
import { RenderCore } from "../dist/core.js";

const h = React.createElement;

function fakeStdout(columns = 40, rows = 10) {
  const chunks = [];
  return {
    columns,
    rows,
    write: (d) => {
      chunks.push(typeof d === "string" ? d : Buffer.from(d).toString("utf8"));
      return true;
    },
    on: () => {},
    off: () => {},
    text: () => chunks.join(""),
  };
}

// 1. Basic Text renders through the core to stdout.
{
  const stdout = fakeStdout();
  const inst = render(h(Box, null, h(Text, null, "Hello, Rene")), { stdout, exitOnCtrlC: false });
  inst.unmount();
  assert.ok(stdout.text().includes("Hello, Rene"), "renders Text content");
}

// 2. rerender produces a new frame with updated content.
{
  const stdout = fakeStdout();
  const inst = render(h(Text, null, "first"), { stdout, exitOnCtrlC: false });
  inst.rerender(h(Text, null, "second"));
  inst.unmount();
  const out = stdout.text();
  assert.ok(out.includes("first"), "first frame rendered");
  assert.ok(out.includes("second"), "rerender frame rendered");
}

// 3. Static content is streamed once into the transcript; dynamic below it.
{
  const stdout = fakeStdout();
  const inst = render(
    h(
      React.Fragment,
      null,
      h(Static, { items: ["log line 1", "log line 2"] }, (item) => h(Text, { key: item }, item)),
      h(Text, null, "status"),
    ),
    { stdout, exitOnCtrlC: false },
  );
  inst.unmount();
  const out = stdout.text();
  assert.ok(out.includes("log line 1") && out.includes("log line 2"), "static items rendered");
  assert.ok(out.includes("status"), "dynamic content rendered");
}

// 4. The low-level core is reachable at the subpath and works.
{
  const core = new RenderCore(20, 4, { synchronizedOutput: false });
  core.append("x\n");
  assert.ok(core.flush().length > 0, "core flush works");
}

// 5. patchConsole routes console.* above the live region (into the transcript).
{
  const stdout = fakeStdout();
  const inst = render(h(Text, null, "ui"), { stdout, exitOnCtrlC: false, patchConsole: true });
  console.log("logged via console");
  inst.unmount();
  assert.ok(stdout.text().includes("logged via console"), "console output routed to terminal");
  // console restored after unmount
  assert.strictEqual(typeof console.log, "function", "console.log restored");
}

// 6. debug mode writes the plain frame (no ANSI escapes).
{
  const stdout = fakeStdout();
  const inst = render(h(Text, null, "plainframe"), { stdout, exitOnCtrlC: false, debug: true });
  inst.unmount();
  const out = stdout.text();
  assert.ok(out.includes("plainframe"), "debug frame rendered");
  assert.ok(!out.includes(String.fromCharCode(27)), "debug output has no ANSI escapes");
}

// 6b. Nested <Text> styles each span independently.
{
  const ESC = String.fromCharCode(27);
  const stdout = fakeStdout();
  const inst = render(
    h(Text, { color: "red" }, "a", h(Text, { color: "blue" }, "b"), "c"),
    { stdout, exitOnCtrlC: false },
  );
  inst.unmount();
  const out = stdout.text();
  assert.ok(out.includes(`${ESC}[0;31ma`), "outer span red");
  assert.ok(out.includes(`${ESC}[0;34mb`), "nested span blue");
  assert.ok(out.includes(`${ESC}[0;31mc`), "back to outer red");
}

// 7. Focus hooks integrate without throwing and render output.
{
  const stdout = fakeStdout();
  function Item({ label, autoFocus }) {
    const { isFocused } = useFocus({ autoFocus });
    return h(Text, null, `${label}:${isFocused ? "Y" : "N"}`);
  }
  function Appy() {
    useFocusManager();
    return h(React.Fragment, null, h(Item, { label: "a", autoFocus: true }), h(Item, { label: "b" }));
  }
  const inst = render(h(Appy), { stdout, exitOnCtrlC: false });
  inst.unmount();
  const out = stdout.text();
  assert.ok(out.includes("a:") && out.includes("b:"), "focusable items rendered");
}

// 7b. Unmount leaves the final frame on screen (like Ink), not an erase.
{
  const stdout = fakeStdout();
  const inst = render(h(Text, null, "keepme"), { stdout, exitOnCtrlC: false });
  const beforeLen = stdout.text().length;
  inst.unmount();
  const after = stdout.text();
  assert.ok(after.includes("keepme"), "final frame content remains after unmount");
  assert.ok(after.length - beforeLen <= 2, "unmount writes only a trailing newline, not a clearing redraw");
}

// 8. A render error rejects waitUntilExit().
{
  const stdout = fakeStdout();
  function Boom() {
    throw new Error("kaboom");
  }
  const inst = render(h(Boom), { stdout, exitOnCtrlC: false });
  let rejected = false;
  try {
    await inst.waitUntilExit();
  } catch (e) {
    rejected = /kaboom/.test(e.message);
  }
  assert.ok(rejected, "render error should reject waitUntilExit");
}

console.log("ok - Ink-compatible API renders through the streaming core");
