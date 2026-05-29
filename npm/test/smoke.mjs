// Minimal smoke test: load the built addon through the TS wrapper and exercise
// the construction path. Run with `npm test` after `npm run build`.
import assert from "node:assert";
import { Rene } from "../index.js";

const r = new Rene(80, 24);
assert.strictEqual(r.width, 80, "width should round-trip");
assert.strictEqual(r.height, 24, "height should round-trip");

console.log("ok - rene addon constructs and reports dimensions");
