import assert from "node:assert/strict";
import {computeWorkUnitKey, isWorkUnitKey} from "./lib/work_unit_key.mjs";

const HASH_A = `sha256:${"a".repeat(64)}`;
const HASH_B = `sha256:${"b".repeat(64)}`;
const tuple = {
  runId: `run-v1-${"1".repeat(64)}`,
  stageId: "S12",
  unitType: "provider-page",
  unitId: "provider-a/query-3/page-2",
  inputHashes: {"build/plan.json": HASH_A, "build/provider.json": HASH_B},
  producerVersion: "candidate-fetch-v2",
};
const key = computeWorkUnitKey(tuple);
assert.match(key, /^work-v1-[0-9a-f]{64}$/);
assert.equal(computeWorkUnitKey({...tuple, inputHashes: {"build/provider.json": HASH_B, "build/plan.json": HASH_A}}), key);

const changes = [
  ["runId", `run-v1-${"2".repeat(64)}`],
  ["stageId", "S13"],
  ["unitType", "candidate"],
  ["unitId", "provider-a/query-3/page-3"],
  ["producerVersion", "candidate-fetch-v3"],
  ["inputHashes", {...tuple.inputHashes, "build/plan.json": `sha256:${"c".repeat(64)}`}],
];
for (const [field, value] of changes)
  assert.notEqual(computeWorkUnitKey({...tuple, [field]: value}), key, `${field} must affect the work-unit key`);

const retryFixtures = [1, 2].map(attempt => ({attempt, logicalInput: tuple}));
assert.equal(computeWorkUnitKey(retryFixtures[0].logicalInput), computeWorkUnitKey(retryFixtures[1].logicalInput));
assert.equal(isWorkUnitKey(key), true);
assert.equal(isWorkUnitKey(`run-v1-${"0".repeat(64)}`), false);
for (const malformed of ["", "work-v1-abc", "work-v1-" + "A".repeat(64), null, 42, {}, undefined])
  assert.equal(isWorkUnitKey(malformed), false);

console.log("Work-unit key tests passed");
