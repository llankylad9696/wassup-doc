import assert from "node:assert/strict";
import fs from "node:fs";

const producer = fs.readFileSync("build/tools/check_media_preflight.mjs", "utf8");
const consumer = fs.readFileSync("build/tools/fetch_entity_inventory.mjs", "utf8");
assert.match(producer, /schemaVersion:\s*4/);
assert.match(consumer, /preflight\.schemaVersion\s*!==\s*4/);
assert.doesNotMatch(consumer, /preflight\.schemaVersion\s*!==\s*3/);
console.log("media preflight schema contract tests PASS");
