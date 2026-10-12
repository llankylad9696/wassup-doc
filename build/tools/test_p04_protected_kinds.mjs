import assert from "node:assert/strict";
import {protectedTextQuery} from "./lib/provider_frontier.mjs";
import {PROTECTED_TEXT_QUERY_KINDS} from "./lib/provider_protected_context.mjs";

// 2026-10-13: spatial/map/audio/model3d/data variants inherit their requirement's structured context; admitting them threw
// "qualified text structured context is required" and paused all of P04. Only protected text kinds are admitted.
const structured = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon"], eras: [], exclusions: []};
for (const kind of PROTECTED_TEXT_QUERY_KINDS) assert.equal(protectedTextQuery({queryKind: kind, protectedContext: structured}), true, `${kind} keeps protected admission`);
for (const kind of ["map", "audio", "model3d", "data", "spatial", "domain"]) assert.equal(protectedTextQuery({queryKind: kind, protectedContext: structured}), false, `${kind} is not a protected text query`);
assert.equal(protectedTextQuery({queryKind: "text", protectedContext: {mode: "none"}}), false);
assert.equal(protectedTextQuery({queryKind: "text"}), false);
console.log("test_p04_protected_kinds: PASS");
