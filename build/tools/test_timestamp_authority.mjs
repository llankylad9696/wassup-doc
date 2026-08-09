#!/usr/bin/env node
import assert from "node:assert/strict";
import { resolveItemTimestamps } from "./lib/timestamp_resolver.mjs";

const words = [{ text: "number", norm: "number", start: 4.001 }, { text: "three", norm: "three", start: 4.12 }, { text: "number", norm: "number", start: 21.007 }, { text: "two", norm: "two", start: 21.1 }];
const draft = [{ n: 3, cue: "number three", announce: 1, end: 20 }, { n: 2, cue: "number two", announce: 20, end: 40 }];
const resolved = resolveItemTimestamps({ items: draft, words });
assert.deepEqual(resolved.map(item => [item.announce, item.end]), [[4, 21.01], [21.01, 40]], "cue resolver must deterministically own serialized item timing");
assert.deepEqual(resolveItemTimestamps({ items: draft, words }), resolved, "identical timing inputs must resolve byte-stably");
assert.throws(() => resolveItemTimestamps({ items: [{ n: 1, cue: "missing", announce: 0, end: 4 }], words }), /required cue not found/, "missing required cue must fail closed");
const before = JSON.stringify(resolved);
resolveItemTimestamps({ items: JSON.parse(before), words });
assert.equal(JSON.stringify(resolved), before, "verification resolution must not mutate serialized timing payload");
console.log("test_timestamp_authority: PASS");
