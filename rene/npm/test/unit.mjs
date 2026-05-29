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

const ESC = String.fromCharCode(27);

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
  const { output } = renderToOutput(root);
  assert.strictEqual(output, "hello");
});

test("Transform applies to text", () => {
  const root = createNode("ink-root");
  const textEl = createNode("ink-text");
  textEl.internal_transform = (s) => s.toUpperCase();
  appendChildNode(textEl, createTextNode("hi"));
  appendChildNode(root, textEl);
  const { output } = renderToOutput(root);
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

  const { staticLines, output } = renderToOutput(root);
  assert.deepStrictEqual(staticLines, ["log A"]);
  assert.strictEqual(output, "status");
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

console.log(`ok - Ink layer unit tests (${passed} passed)`);
