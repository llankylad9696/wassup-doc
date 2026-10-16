// W605 route projections are RunConfigV1 inputHashes keys; the schema once rejected them and every live P00 refreeze failed at
// validation (EP001 2026-10-16, "unexpected property build/config/llm_routing.json#top-level"). The real routing file's projections
// must validate, and a malformed projection key must not.
import assert from "node:assert/strict";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {pRouteInputHashes, INPUT_HASH_KEY_PATTERN, isRouteProjectionKey, currentRouteProjectionHash} from "./lib/p_route_identity.mjs";
import {validate} from "./lib/schema_check.mjs";

const schema = JSON.parse(fs.readFileSync(new URL("../schemas/RunConfigV1.schema.json", import.meta.url), "utf8")).properties.inputHashes;
const projections = pRouteInputHashes(JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json", import.meta.url), "utf8")));
assert.ok(Object.keys(projections).length > 2);
assert.deepEqual(validate({"build/config/p05_demand.json": `sha256:${"a".repeat(64)}`, ...projections}, schema), [], "every real route projection is a valid RunConfigV1 inputHashes key");
assert.notDeepEqual(validate({"build/config/llm_routing.json#task/Bad Task": `sha256:${"a".repeat(64)}`}, schema), [], "a malformed projection key is rejected");
// The same keys pass the shared key pattern (checkpoint store) and resolve to their current hash (P00 readiness), never to a file.
for (const [key, hash] of Object.entries(projections)) {
  assert.ok(INPUT_HASH_KEY_PATTERN.test(key) && isRouteProjectionKey(key), key);
  assert.equal(currentRouteProjectionHash(fileURLToPath(new URL("../..", import.meta.url)), key), hash, `${key} resolves to its current projection`);
}
assert.ok(INPUT_HASH_KEY_PATTERN.test("build/config/p05_demand.json") && !INPUT_HASH_KEY_PATTERN.test("build/config/llm_routing.json#task/Bad"));
console.log("test_w605_run_config_schema: PASS");
