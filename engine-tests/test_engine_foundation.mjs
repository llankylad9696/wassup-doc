import assert from "node:assert/strict";
import {
  STAGE_STATUS,
  createStageContract,
  serializeDeterministic,
  validateStageContract
} from "../engine/contracts/stage_contract.mjs";
import {
  STAGE_REGISTRY,
  getStage,
  stageContract,
  validateStageRegistry
} from "../engine/registry/stage_registry.mjs";

const registryResult = validateStageRegistry();
assert.deepEqual(registryResult, { valid: true, errors: [] });
assert.equal(STAGE_REGISTRY.length, 30);
assert.equal(getStage("S01").ownerPath, "engine/stages/S01/resume");
assert.equal(getStage("S30").ownerPath, "engine/stages/S30/project-close");

const pending = stageContract("S01", {
  runIdentity: "run-test",
  projectIdentity: "project-test",
  episodeIdentity: "EPTEST"
});
assert.equal(pending.status, STAGE_STATUS.PENDING);
assert.equal(validateStageContract(pending).valid, true);
assert.equal(serializeDeterministic({ b: 1, a: 2 }), '{"a":2,"b":1}');

assert.throws(() => createStageContract(getStage("S01"), { status: "unknown" }), /invalid stage contract/);
console.log(JSON.stringify({ status: "passed", stageCount: STAGE_REGISTRY.length }));

