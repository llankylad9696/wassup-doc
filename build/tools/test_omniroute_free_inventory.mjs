import assert from "node:assert/strict";
import fs from "node:fs";
import {buildInventory} from "./refresh_omniroute_free_inventory.mjs";

const fixtures = {
  "/api/providers": [{id: "gemini-main", provider: "gemini", testStatus: "active", quotaVisible: true}, {id: "nvidia", provider: "nvidia", testStatus: "active"}],
  "/api/keys": [{id: "redacted-key", quotaVisible: true}],
  "/api/combos": [],
  "/api/monitoring/health": {status: "healthy", activeConnections: 2, circuitBreakers: {open: 0}},
  "/v1/models": {data: [
    {id: "openrouter/google/gemma-4-31b-it:free"},
    {id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"},
    {id: "gemini/gemini-embedding-2"},
    {id: "auto/best"},
  ]},
};
const inventory = await buildInventory({now: new Date("2026-08-23T00:00:00.000Z"), fetchImpl: async url => {
  const key = new URL(url).pathname;
  const value = fixtures[key];
  return {ok: value !== undefined, status: value === undefined ? 404 : 200, text: async () => JSON.stringify(value)};
}});
assert.equal(inventory.transmissionOpened, false);
assert.equal(inventory.routingMutation, false);
assert.equal(inventory.defaultRouteState, "DISABLED_UNQUALIFIED");
assert.equal(inventory.opaqueAutoRouting, "forbidden");
assert.equal(inventory.providerDocumentation.opaqueAutoRouting, "forbidden");
assert.equal(inventory.providerDocumentation.stale, false);
assert.equal(inventory.providerDocumentation.staleAfterSeconds, 604800);
assert.equal(inventory.connections.count, 2);
assert.equal(inventory.keyMetadata.count, 1);
assert.equal(inventory.combos.count, 0);
assert.equal(inventory.catalog.count, 4);
assert.equal(inventory.catalog.freeCandidateCount, 3);
assert(inventory.freeCandidates.every(row => row.enabled === false && row.qualificationStatus === "unqualified"));
assert(inventory.freeCandidates.some(row => row.modelId.endsWith(":free")));
assert(inventory.freeCandidates.some(row => row.modelId.includes("nemotron-3-nano-omni")));
for (const [provider, source] of Object.entries(inventory.providerDocumentation.sources)) {
  assert.match(source.verifiedAt, /^2026-08-24$/);
  assert.equal(source.staleAfterSeconds, 604800, `${provider} source freshness missing`);
  assert.equal(typeof source.resetSemantics, "string", `${provider} reset semantics missing`);
  assert.equal(typeof source.freeStatus, "string", `${provider} free status missing`);
}
assert.match(inventory.evidenceHash, /^[a-f0-9]{64}$/);
assert(!JSON.stringify(inventory).includes("redacted-secret"));
console.log("test_omniroute_free_inventory: PASS (read-only discovery, documented limits, disabled-by-default candidates, no secret or routing mutation)");
