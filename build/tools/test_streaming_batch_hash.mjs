import assert from "node:assert/strict";
import crypto from "node:crypto";
import {hashJson} from "./lib/batch_hash.mjs";

const legacyHash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fixtures = [
  null,
  true,
  false,
  0,
  -0,
  1.25,
  "quoted \" text, slash \\, newline\n, and unicode λ",
  [1, null, "x", {z: 2, a: [false, 0]}],
  {schemaVersion: 2, episode: `EP${String(100 + (process.pid % 900)).padStart(3, "0")}`, items: {one: {candidates: [{id: "a", title: "A"}, {id: "b", title: "B"}]}}},
  {omitted: undefined, nested: [undefined, NaN, Infinity, "ok"]},
];
for (const value of fixtures) assert.equal(hashJson(value), legacyHash(value));

const large = {items: Array.from({length: 100_000}, (_, index) => ({id: index, description: "x".repeat(128)}))};
assert.equal(hashJson(large), legacyHash(large), "streaming serialization must preserve the existing digest");
console.log("streaming batch hash parity passed");
