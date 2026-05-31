// Unit tests for the Ink layer: DOM helpers, component→tree mapping, output
// composition, and stdin key parsing. Run with `node test/unit.mjs`.
import assert from "node:assert";
import { Text, Newline } from "../dist/index.js";
import { parseInput } from "../dist/hooks.js";
import {
  createNode,
  createTextNode,
  appendChildNode,
  removeChildNode,
  insertBeforeNode,
} from "../dist/dom.js";
import { renderToOutput } from "../dist/output.js";
import { mountYoga, liveCellsToString } from "../dist/layout.js";
import { wrapText, widestLine, truncate } from "../dist/text.js";
import { measureElement } from "../dist/index.js";
import { styleToOpen, setColorDepth } from "../dist/ansi.js";

const ESC = String.fromCharCode(27);

// These tests build host trees directly (bypassing the reconciler), so they
// must attach the persistent Yoga nodes the reconciler would normally create
// before laying the tree out. `mountYoga` mirrors that one-time attachment.
function render(root, width) {
  mountYoga(root);
  const { staticLines, live } = renderToOutput(root, width);
  // The dynamic frame is now structured cells; decode it back to the styled
  // string these tests assert on (byte-equivalent to the old string path).
  return { staticLines, live, output: liveCellsToString(live) };
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
}

// --- DOM helpers ---

test("appendChildNode links parent and child", () => {
  const parent = createNode("ink-box");
  const child = createTextNode("hi");
  appendChildNode(parent, child);
  assert.strictEqual(parent.childNodes.length, 1);
  assert.strictEqual(child.parentNode, parent);
});

test("removeChildNode unlinks", () => {
  const parent = createNode("ink-box");
  const child = createTextNode("x");
  appendChildNode(parent, child);
  removeChildNode(parent, child);
  assert.strictEqual(parent.childNodes.length, 0);
  assert.strictEqual(child.parentNode, undefined);
});

test("insertBeforeNode orders children", () => {
  const parent = createNode("ink-box");
  const a = createTextNode("a");
  const b = createTextNode("b");
  const c = createTextNode("c");
  appendChildNode(parent, a);
  appendChildNode(parent, c);
  insertBeforeNode(parent, b, c);
  assert.deepStrictEqual(
    parent.childNodes.map((n) => n.nodeValue),
    ["a", "b", "c"],
  );
});

// --- output composition (build a host tree directly, inspect output) ---

test("Text renders its content", () => {
  const root = createNode("ink-root");
  const textEl = createNode("ink-text");
  appendChildNode(textEl, createTextNode("hello"));
  appendChildNode(root, textEl);
  const { output } = render(root, 40);
  assert.strictEqual(output, "hello");
});

test("Transform applies to text", () => {
  const root = createNode("ink-root");
  const textEl = createNode("ink-text");
  textEl.internal_transform = (s) => s.toUpperCase();
  appendChildNode(textEl, createTextNode("hi"));
  appendChildNode(root, textEl);
  const { output } = render(root, 40);
  assert.strictEqual(output, "HI");
});

test("Static content separates from dynamic", () => {
  const root = createNode("ink-root");
  const staticBox = createNode("ink-box");
  staticBox.staticNode = staticBox;
  const item = createNode("ink-text");
  appendChildNode(item, createTextNode("log A"));
  appendChildNode(staticBox, item);
  appendChildNode(root, staticBox);
  const dyn = createNode("ink-text");
  appendChildNode(dyn, createTextNode("status"));
  appendChildNode(root, dyn);

  const { staticLines, output } = render(root, 40);
  assert.deepStrictEqual(staticLines, ["log A"]);
  assert.strictEqual(output, "status");
});

test("Static is detected anywhere in the tree (not just root)", () => {
  const root = createNode("ink-root");
  const outer = createNode("ink-box");
  outer.style = { flexDirection: "column" };
  const staticBox = createNode("ink-box");
  staticBox.staticNode = staticBox; // a <Static> nested inside a Box
  const item = createNode("ink-text");
  appendChildNode(item, createTextNode("log"));
  appendChildNode(staticBox, item);
  const dyn = createNode("ink-text");
  appendChildNode(dyn, createTextNode("dyn"));
  appendChildNode(outer, staticBox);
  appendChildNode(outer, dyn);
  appendChildNode(root, outer);

  const { staticLines, output } = render(root, 20);
  assert.deepStrictEqual(staticLines, ["log"]);
  assert.strictEqual(output, "dyn"); // static excluded from dynamic flow
});

test("Static content never leaks into the dynamic frame (multi-item)", () => {
  // Regression: the static layout pass leaves cached-layout stubs on static
  // nodes; the dynamic paint must skip them or static items past the dynamic
  // content's rows bleed into the live frame.
  const root = createNode("ink-root");
  const app = createNode("ink-box");
  app.style = { flexDirection: "column" };
  const sb = createNode("ink-box");
  sb.staticNode = sb;
  for (const label of ["log0", "log1", "log2"]) {
    const t = createNode("ink-text");
    appendChildNode(t, createTextNode(label));
    appendChildNode(sb, t);
  }
  const live = createNode("ink-text");
  appendChildNode(live, createTextNode("LIVE"));
  appendChildNode(app, sb);
  appendChildNode(app, live);
  appendChildNode(root, app);

  const { staticLines, output } = render(root, 30);
  assert.deepStrictEqual(staticLines, ["log0", "log1", "log2"]);
  assert.strictEqual(output, "LIVE"); // no log lines leak into the dynamic frame
});

// --- components map to the expected host tree ---

test("Text maps to an ink-text element carrying style", () => {
  const el = Text({ children: "hi", bold: true });
  assert.strictEqual(el.type, "ink-text");
  assert.strictEqual(el.props.style.bold, true);
});

test("Text with no children renders null", () => {
  assert.strictEqual(Text({ children: undefined }), null);
});

test("Newline renders count newlines", () => {
  const el = Newline({ count: 3 });
  assert.strictEqual(el.type, "ink-text");
  assert.strictEqual(el.props.children, "\n\n\n");
});

// --- input key parsing ---

test("parseInput recognizes arrows", () => {
  assert.strictEqual(parseInput(`${ESC}[A`).key.upArrow, true);
  assert.strictEqual(parseInput(`${ESC}[B`).key.downArrow, true);
  assert.strictEqual(parseInput(`${ESC}[C`).key.rightArrow, true);
  assert.strictEqual(parseInput(`${ESC}[D`).key.leftArrow, true);
});

test("parseInput recognizes return and escape", () => {
  assert.strictEqual(parseInput("\r").key.return, true);
  assert.strictEqual(parseInput(ESC).key.escape, true);
});

test("parseInput maps ctrl-letter", () => {
  const { input, key } = parseInput(String.fromCharCode(3)); // ctrl-c
  assert.strictEqual(key.ctrl, true);
  assert.strictEqual(input, "c");
});

test("parseInput passes through printable and flags shift", () => {
  assert.deepStrictEqual(parseInput("a").input, "a");
  assert.strictEqual(parseInput("A").key.shift, true);
});

test("parseInput does not leak raw escapes for nav/function keys", () => {
  // Home / End / Insert / F-keys are control keys: no printable input.
  assert.strictEqual(parseInput(`${ESC}[H`).input, ""); // Home
  assert.strictEqual(parseInput(`${ESC}[F`).input, ""); // End
  assert.strictEqual(parseInput(`${ESC}[2~`).input, ""); // Insert
  assert.strictEqual(parseInput(`${ESC}OP`).input, ""); // F1
  assert.strictEqual(parseInput(`${ESC}[15~`).input, ""); // F5
});

// --- measureElement reflects computed layout after a render ---

test("measureElement returns computed box dimensions", () => {
  const root = createNode("ink-root");
  const box = createNode("ink-box");
  box.style = { width: 10, height: 3 };
  const txt = createNode("ink-text");
  appendChildNode(txt, createTextNode("hi"));
  appendChildNode(box, txt);
  appendChildNode(root, box);
  render(root, 40);
  const dims = measureElement(box);
  assert.strictEqual(dims.width, 10);
  assert.strictEqual(dims.height, 3);
});

test("position:absolute removes a child from flow", () => {
  const root = createNode("ink-root");
  const col = createNode("ink-box");
  col.style = { flexDirection: "column" };
  const a = createNode("ink-text");
  appendChildNode(a, createTextNode("a"));
  const abs = createNode("ink-box");
  abs.style = { position: "absolute", height: 5 };
  const b = createNode("ink-text");
  appendChildNode(b, createTextNode("b"));
  appendChildNode(col, a);
  appendChildNode(col, abs); // out of flow: should not push "b" down by 5
  appendChildNode(col, b);
  appendChildNode(root, col);
  const lines = render(root, 20).output.split("\n");
  assert.strictEqual(lines[0], "a");
  assert.strictEqual(lines[1], "b");
});

test("Box overflow:hidden clips child content to its bounds", () => {
  const root = createNode("ink-root");
  const outer = createNode("ink-box");
  outer.style = { width: 4, overflow: "hidden" };
  const inner = createNode("ink-box");
  inner.style = { width: 10 };
  const txt = createNode("ink-text");
  appendChildNode(txt, createTextNode("abcdefghij"));
  appendChildNode(inner, txt);
  appendChildNode(outer, inner);
  appendChildNode(root, outer);
  const { output } = render(root, 20);
  assert.strictEqual(output.split("\n")[0], "abcd", `clipped to width 4, got ${JSON.stringify(output.split("\n")[0])}`);
});

test("Box borderColor styles the border glyphs", () => {
  const root = createNode("ink-root");
  const box = createNode("ink-box");
  box.style = { borderStyle: "single", borderColor: "green", width: 6, height: 3 };
  const txt = createNode("ink-text");
  appendChildNode(txt, createTextNode("x"));
  appendChildNode(box, txt);
  appendChildNode(root, box);
  const { output } = render(root, 20);
  // top border row carries the green SGR
  assert.ok(output.split("\n")[0].includes(`${ESC}[32m`), `border colored, got ${JSON.stringify(output.split("\n")[0])}`);
});

test("Spacer pushes siblings apart in a row", () => {
  const root = createNode("ink-root");
  const row = createNode("ink-box");
  row.style = { flexDirection: "row", width: 10 };
  const a = createNode("ink-text");
  appendChildNode(a, createTextNode("A"));
  const spacer = createNode("ink-box");
  spacer.style = { flexGrow: 1 };
  const b = createNode("ink-text");
  appendChildNode(b, createTextNode("B"));
  appendChildNode(row, a);
  appendChildNode(row, spacer);
  appendChildNode(row, b);
  appendChildNode(root, row);
  const { output } = render(root, 20);
  assert.strictEqual(output.split("\n")[0], "A        B"); // A at col0, B at col9
});

test("Box borderStyle draws a border around inset content", () => {
  const root = createNode("ink-root");
  const box = createNode("ink-box");
  box.style = { borderStyle: "single", width: 6, height: 3 };
  const txt = createNode("ink-text");
  appendChildNode(txt, createTextNode("hi"));
  appendChildNode(box, txt);
  appendChildNode(root, box);
  const { output } = render(root, 20);
  const lines = output.split("\n");
  assert.strictEqual(lines[0], "┌────┐");
  assert.strictEqual(lines[2], "└────┘");
  assert.ok(lines[1].startsWith("│hi"), `expected content row, got ${JSON.stringify(lines[1])}`);
});

// --- text wrapping (for Yoga text measurement) ---

test("wrapText keeps short text on one line", () => {
  assert.deepStrictEqual(wrapText("hello", 10), ["hello"]);
});

test("wrapText word-wraps", () => {
  assert.deepStrictEqual(wrapText("the quick brown", 9), ["the quick", "brown"]);
});

test("wrapText hard-breaks overlong words", () => {
  assert.deepStrictEqual(wrapText("abcdefgh", 3), ["abc", "def", "gh"]);
});

test("wrapText treats newlines as hard breaks", () => {
  assert.deepStrictEqual(wrapText("a\nb", 10), ["a", "b"]);
});

test("wrapText counts wide chars as two columns", () => {
  assert.deepStrictEqual(wrapText("中文字", 4), ["中文", "字"]);
});

test("widestLine measures the longest line", () => {
  assert.strictEqual(widestLine("a\nbbb\ncc"), 3);
  assert.strictEqual(widestLine("中x"), 3);
});

// --- truncation ---

test("truncate end/start/middle with ellipsis", () => {
  assert.strictEqual(truncate("hello world", 8, "truncate"), "hello w…");
  assert.strictEqual(truncate("hello world", 8, "truncate-start"), "…o world");
  assert.strictEqual(truncate("hello world", 7, "truncate-middle"), "hel…rld");
  assert.strictEqual(truncate("short", 10, "truncate"), "short"); // fits, unchanged
});

// --- ANSI style mapping (Text props -> SGR) ---

test("styleToOpen maps named colors and attributes", () => {
  assert.strictEqual(styleToOpen({ color: "red" }), `${ESC}[31m`);
  assert.strictEqual(styleToOpen({ bold: true, color: "red" }), `${ESC}[1;31m`);
  assert.strictEqual(styleToOpen({ backgroundColor: "blue" }), `${ESC}[44m`);
  assert.strictEqual(styleToOpen({ color: "redBright" }), `${ESC}[91m`);
});

test("styleToOpen maps hex/rgb truecolor", () => {
  assert.strictEqual(styleToOpen({ color: "#ff0000" }), `${ESC}[38;2;255;0;0m`);
  assert.strictEqual(styleToOpen({ backgroundColor: "rgb(1,2,3)" }), `${ESC}[48;2;1;2;3m`);
});

test("styleToOpen is empty for unstyled", () => {
  assert.strictEqual(styleToOpen({}), "");
});

test("color downsampling honors color depth", () => {
  try {
    // 256-color: truecolor red -> palette index 196
    setColorDepth(8);
    assert.strictEqual(styleToOpen({ color: "#ff0000" }), `${ESC}[38;5;196m`);
    // 16-color: truecolor red -> bright red (91)
    setColorDepth(4);
    assert.strictEqual(styleToOpen({ color: "#ff0000" }), `${ESC}[91m`);
    // monochrome: color dropped
    setColorDepth(1);
    assert.strictEqual(styleToOpen({ color: "#ff0000" }), "");
    // truecolor: passes through
    setColorDepth(24);
    assert.strictEqual(styleToOpen({ color: "#ff0000" }), `${ESC}[38;2;255;0;0m`);
  } finally {
    setColorDepth(24); // restore default for other tests
  }
});

console.log(`ok - Ink layer unit tests (${passed} passed)`);
