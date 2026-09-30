import assert from "node:assert/strict";
import {missShortlistIdsForAllocation, sealMissShortlistContract, validateMissShortlistContract} from "./lib/miss_shortlist_contract.mjs";

const candidate = (id, extra = {}) => ({
  id,
  mediaType: "image",
  provider: "fixture",
  providerId: id,
  contentHash: `${id}-content`,
  ...extra,
});
const top = Array.from({length: 6}, (_, index) => candidate(`core-${index + 1}`));
const poolOne = candidate("pool-one", {
  mediaType: "video",
  topicPoolMatch: {poolAlias: true, targetAllocationId: "allocation-a", targetVisualRole: "narrative-broll", rank: 1},
});
const poolTwo = candidate("pool-two", {
  mediaType: "video",
  topicPoolMatch: {poolAlias: true, targetAllocationId: "allocation-a", targetVisualRole: "narrative-broll", rank: 2},
});
const foreignPool = candidate("foreign-pool", {
  mediaType: "video",
  topicPoolMatch: {poolAlias: true, targetAllocationId: "allocation-b", targetVisualRole: "narrative-broll", rank: 1},
});
const candidates = {
  episode: "fixture-episode",
  batchHash: "batch-current",
  items: {
    miss: {allocationId: "allocation-a", outcome: "documented-miss", candidates: [top[0], top[1], top[2], candidate("core-3", {contentHash: "duplicate-row"}), top[3], top[4], top[5], poolOne, poolTwo, foreignPool]},
  },
};
const shortlist = {batchHash: candidates.batchHash, items: {miss: ["core-1", "pool-one", "pool-two", "foreign-pool"]}};
sealMissShortlistContract(shortlist, candidates);

const expected = [...top.slice(0, 5).map(row => row.id), "pool-one", "pool-two"];
assert.deepEqual(shortlist.items.miss, expected, "miss shortlist preserves the current top five and appends only declared exact-allocation pool aliases");
assert.deepEqual(missShortlistIdsForAllocation(candidates.items.miss, ["pool-one", "foreign-pool"]), [...expected.slice(0, 5), "pool-one"]);
assert.equal(validateMissShortlistContract(shortlist, candidates, "miss").ok, true);

const tamperedItems = structuredClone(shortlist);
tamperedItems.items.miss = [...tamperedItems.items.miss, "foreign-pool"];
assert.ok(validateMissShortlistContract(tamperedItems, candidates, "miss").errors.some(error => error.includes("items differ from their sealed allocation contract")));

const tamperedCandidate = structuredClone(candidates);
tamperedCandidate.items.miss.candidates[7].topicPoolMatch.targetAllocationId = "allocation-b";
assert.ok(validateMissShortlistContract(shortlist, tamperedCandidate, "miss").errors.some(error => error.includes("candidate row hash is stale")));

const staleBatch = structuredClone(shortlist);
staleBatch.batchHash = "batch-old";
assert.ok(validateMissShortlistContract(staleBatch, candidates, "miss").errors.some(error => error.includes("stale candidate batch")));

console.log("test_miss_shortlist_contract: PASS (top-five identity, declared pool bindings, and stale/foreign refusal)");
