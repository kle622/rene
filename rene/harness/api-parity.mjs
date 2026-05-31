// API-surface parity: assert Rene exposes exactly Ink's public runtime surface,
// so switching `import … from "ink"` to `"rene"` needs no other change. This
// guards the *value* exports and the `render()` Instance shape (type-only
// exports are checked separately by the TypeScript build). Run: node api-parity.mjs
import assert from "node:assert";
import * as rene from "../npm/dist/index.js";

let ink;
try {
  ink = await import("ink");
} catch {
  console.log("ink not installed — run `npm install` in harness/ to enable the parity check.");
  process.exit(0);
}

function quietStdout() {
  const s = {
    columns: 80,
    rows: 24,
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

const skip = new Set(["default"]); // namespace ergonomics, not public API
const inkNames = Object.keys(ink).filter((n) => !skip.has(n)).sort();
const reneNames = Object.keys(rene).filter((n) => !skip.has(n)).sort();

const missing = inkNames.filter((n) => !reneNames.includes(n));
const extra = reneNames.filter((n) => !inkNames.includes(n));

assert.deepStrictEqual(missing, [], `Rene is missing Ink exports: ${missing.join(", ")}`);
console.log(`  value exports: ${reneNames.length}/${inkNames.length} of Ink present` + (extra.length ? ` (+${extra.length} extra: ${extra.join(", ")})` : ""));

// Each shared export must have the same runtime kind (function vs object).
for (const name of inkNames) {
  assert.strictEqual(
    typeof rene[name],
    typeof ink[name],
    `export ${name}: typeof mismatch (ink=${typeof ink[name]}, rene=${typeof rene[name]})`,
  );
}
console.log(`  every shared export has the same typeof.`);

// The render() Instance must have the same method names. Build trivial elements
// via React (Ink/Rene don't re-export createElement).
const React = (await import("react")).default;
const a = ink.render(React.createElement(ink.Text, null, "x"), { stdout: quietStdout(), patchConsole: false });
const b = rene.render(React.createElement(rene.Text, null, "x"), { stdout: quietStdout(), patchConsole: false });
const inkInstKeys = Object.keys(a).sort();
const reneInstKeys = Object.keys(b).sort();
a.unmount();
b.unmount();

const instMissing = inkInstKeys.filter((k) => !reneInstKeys.includes(k));
assert.deepStrictEqual(instMissing, [], `render() Instance missing methods: ${instMissing.join(", ")}`);
for (const k of inkInstKeys) {
  assert.strictEqual(typeof b[k], typeof a[k], `Instance.${k}: typeof mismatch`);
}
console.log(`  render() Instance: ${reneInstKeys.length}/${inkInstKeys.length} methods present (${inkInstKeys.join(", ")}).`);

// render(node, stream) — Ink accepts a WriteStream as the 2nd arg.
const streamInst = rene.render(React.createElement(rene.Text, null, "y"), quietStdout());
assert.strictEqual(typeof streamInst.unmount, "function", "render(node, stream) overload should work");
streamInst.unmount();
console.log(`  render(node, stream) shorthand accepted.`);

console.log("\nAPI-surface parity with Ink: OK");
