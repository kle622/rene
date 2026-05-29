// End-to-end smoke test: load the built addon through the TS wrapper and
// exercise the full API. Run with `npm test` after `npm run build`.
import assert from "node:assert";
import { Rene } from "../index.js";

// Construction round-trips dimensions.
const r = new Rene(20, 4, { synchronizedOutput: false });
assert.strictEqual(r.width, 20, "width should round-trip");
assert.strictEqual(r.height, 4, "height should round-trip");

// Transcript + live region compose into the screen grid.
r.append("hello\n");
r.setLive("> prompt");
const screen = r.screen();
assert.strictEqual(screen.length, 4, "screen has one row per viewport row");
const rowText = (row) => row.map((c) => c.text).join("");
assert.strictEqual(rowText(screen[0]), "hello", "transcript line on row 0");
assert.strictEqual(rowText(screen[1]), "> prompt", "live region on row 1");

// flush returns bytes; first flush paints the frame.
const first = r.flush();
assert.ok(Buffer.isBuffer(first), "flush returns a Buffer");
assert.ok(first.length > 0, "first flush is non-empty");

// An unchanged frame flushes to nothing.
assert.strictEqual(r.flush().length, 0, "unchanged frame writes zero bytes");

// Wide characters occupy two columns in the grid.
r.append("中a\n");
const wide = r.screen();
const found = wide.find((row) => rowText(row).includes("中"));
assert.ok(found, "wide char present in grid");
const lead = found.find((c) => c.text === "中");
assert.strictEqual(lead.width, 2, "wide char lead cell is width 2");

// resize is accepted and updates dimensions.
r.resize(30, 6);
assert.strictEqual(r.width, 30, "resize updates width");
assert.strictEqual(r.height, 6, "resize updates height");

console.log("ok - rene addon exposes the full API end to end");
