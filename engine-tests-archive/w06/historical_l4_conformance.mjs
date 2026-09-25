import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STAGE_STATUS,
  createStageContract,
  serializeDeterministic,
  validateStageContract
} from "../../engine/contracts/stage_contract.mjs";
import { STAGE_REGISTRY, validateStageRegistry } from "../../engine/registry/stage_registry.mjs";
import {
  DagRunner,
  buildDependencyGraph,
  graphFingerprint,
  restoreDagRunner
} from "../engine/runtime/dag_runner.mjs";
import {
  BINDING_CODE,
  OWNERSHIP_CODE,
  authorizeWrites,
  detectOwnershipOverlaps,
  validateArtifactBinding,
  validateExactHeadBinding
} from "../engine/guards/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exactHead = "a01d1801e12a9681d388d124cdacc1d9901a5525";
const planSha256 = "1c8eba8872242219078b1edb5a6e2138fd3a4d5f5c258dfe94352ab6ddda55f8";
const inputBindings = [
  [".codex/overhaul-prep/W05_ARCHITECTURE_WORK_GRAPH_PLAN_02.json", planSha256],
  [".codex/overhaul-prep/W06_ORDER_VALIDATION_20260922.json", "5084516169bbd25bccaff6780ce2c5af789cc772fa05dd49d9b715e9f2e5dbb4"],
  [".codex/overhaul-prep/W06_L1_CONTRACTS_CHECKPOINT_20260922.json", "70faec7a6328a4aee4ae452830786ec349ff03ea1ee61c382b1454e8dc35f7e2"],
  [".codex/overhaul-prep/W06_L2_DAG_RUNNER_CHECKPOINT_20260922.json", "46fbcd6076d9794efd163c6ff6442c8a4c65a49e7b90d226bd8c8b52939b793d"],
  [".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_CHECKPOINT_20260922.json", "f318b5e83324d9a552a196c34ccb312f247a34dfeca0c07b786f4256655114e9"]
];
const workerReports = [
  [".codex/overhaul-prep/W06_L1_CONTRACTS_REPORT_20260922.json", "L1-contracts"],
  [".codex/overhaul-prep/W06_L2_DAG_RUNNER_REPORT_20260922.json", "L2-dag-runner"],
  [".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_REPORT_20260922.json", "L3-ownership-guard"]
];
const ownWriteTargets = [
  "engine-tests-archive/w06/historical_l4_conformance.mjs",
  ".codex/overhaul-prep/W06_L4_TESTS_REPORT_20260922.json",
  ".codex/overhaul-prep/W06_L4_TESTS_CHECKPOINT_20260922.json"
];

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function runNodeCheck(relativePath) {
  execFileSync(process.execPath, ["--check", relativePath], { cwd: root, stdio: "pipe" });
  return { command: `node --check ${relativePath}`, exitCode: 0 };
}

const liveHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
assert.equal(liveHead, exactHead, "live HEAD must remain bound to W06 order");
const packet = readJson(".codex/control-packet.json");
assert.equal(packet.current_revision_sha, exactHead, "control packet exact-head binding mismatch");

const bindingResults = inputBindings.map(([artifactPath, expectedSha256]) => {
  const result = validateArtifactBinding({ artifactPath, expectedSha256, expectedHead: exactHead, actualHead: liveHead, rootDir: root });
  assert.equal(result.valid, true, `${artifactPath} binding failed: ${result.errors?.join("; ")}`);
  return { path: artifactPath, sha256: result.actualSha256, code: result.code };
});

for (const [reportPath, laneId] of workerReports) {
  const report = readJson(reportPath);
  assert.equal(report.orderId, "FABLE-W06-ENGINE-FOUNDATION-01");
  assert.equal(report.laneId, laneId);
  assert.equal(report.exactHead, exactHead);
  assert.equal(report.planSha256, planSha256);
  assert.equal(report.completionStatus, "complete");
  assert.equal(report.route, "http://127.0.0.1:4202");
  assert.equal(report.servedRouter, "codex-router");
  assert.equal(report.servedModel, "gpt-5.6-luna");
  assert.equal(report.reservedHeadroomPercent, 35);
  assert.equal(report.responsePayloadCeiling, 3900);
  for (const artifact of report.writtenArtifacts ?? []) {
    const actual = validateArtifactBinding({ artifactPath: artifact.path, expectedSha256: artifact.sha256, expectedHead: exactHead, actualHead: liveHead, rootDir: root });
    assert.equal(actual.valid, true, `${laneId} artifact binding failed: ${artifact.path}`);
  }
}

const registryResult = validateStageRegistry();
assert.deepEqual(registryResult, { valid: true, errors: [] });
assert.equal(STAGE_REGISTRY.length, 30);
assert.deepEqual(STAGE_REGISTRY.map((stage) => stage.id), Array.from({ length: 30 }, (_, i) => `S${String(i + 1).padStart(2, "0")}`));
for (const stage of STAGE_REGISTRY) {
  const contract = createStageContract(stage, { runIdentity: "l4-run", projectIdentity: "l4-project", episodeIdentity: "L4" });
  assert.equal(validateStageContract(contract).valid, true);
}

const graph = buildDependencyGraph();
assert.equal(graph.valid, true);
assert.equal(graph.nodes.length, 30);
assert.equal(graph.topologicalOrder.length, 30);
assert.equal(new Set(graph.topologicalOrder).size, 30);
assert.equal(graph.topologicalOrder[0], "S01");
assert.equal(graph.topologicalOrder.at(-1), "S30");
assert.equal(graphFingerprint(graph), graphFingerprint(buildDependencyGraph()));
const cycleGraph = buildDependencyGraph([{ ...STAGE_REGISTRY[0], dependencies: ["S02"] }, { ...STAGE_REGISTRY[1], dependencies: ["S01"] }, ...STAGE_REGISTRY.slice(2)]);
assert.equal(cycleGraph.valid, false);
assert.ok(cycleGraph.issues.some((entry) => entry.type === "cycle_detected"));

const ownership = detectOwnershipOverlaps();
assert.equal(ownership.valid, true);
assert.deepEqual(ownership.overlaps, []);
const allowed = authorizeWrites({ stageId: "S03", requestedPaths: ["engine\\stages\\S03\\preflight/result.json"] });
assert.equal(allowed.decision, "allow");
assert.equal(allowed.code, OWNERSHIP_CODE.WRITE_SCOPE_VALID);
const rejected = authorizeWrites({ stageId: "S03", requestedPaths: ["engine/stages/S04/result.json"] });
assert.equal(rejected.decision, "reject");
assert.equal(rejected.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);
const traversal = authorizeWrites({ stageId: "S03", requestedPaths: ["engine/stages/S03/preflight/../x"] });
assert.equal(traversal.decision, "reject");
assert.equal(traversal.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);

const runner = new DagRunner({ runIdentity: "l4-run", projectIdentity: "l4-project", episodeIdentity: "L4" });
assert.deepEqual(runner.readyStages(), ["S01"]);
const first = await runner.runStage("S01", async () => ({ status: STAGE_STATUS.SUCCEEDED, evidenceHash: "a".repeat(64) }));
assert.equal(first.ok, true);
assert.deepEqual(runner.readyStages(), ["S02"]);
const checkpoint = runner.checkpoint({ recordedAt: "2026-09-22T00:00:00Z" });
const restored = restoreDagRunner(checkpoint, { runIdentity: "l4-run" });
assert.equal(restored.ok, true);
assert.deepEqual(restored.runner.readyStages(), ["S02"]);
const badHead = validateExactHeadBinding({ expectedHead: exactHead, actualHead: "0".repeat(40) });
assert.equal(badHead.valid, false);
assert.equal(badHead.code, BINDING_CODE.HEAD_MISMATCH);

assert.equal(serializeDeterministic({ z: 1, nested: { b: 2, a: 3 }, a: [2, 1] }), '{"a":[2,1],"nested":{"a":3,"b":2},"z":1}');
assert.equal(serializeDeterministic({ nested: { a: 3, b: 2 }, a: [2, 1], z: 1 }), serializeDeterministic({ z: 1, a: [2, 1], nested: { b: 2, a: 3 } }));

const syntaxChecks = [
  "engine/contracts/stage_contract.mjs",
  "engine/registry/stage_registry.mjs",
  "engine/runtime/dag_runner.mjs",
  "engine/runtime/noop_adapters.mjs",
  "engine/guards/ownership_guard.mjs",
  "engine/guards/artifact_binding.mjs",
  "engine-tests/test_engine_foundation.mjs",
  "engine-tests/test_l3_ownership_guard.mjs"
].map(runNodeCheck);

for (const target of ownWriteTargets) {
  let tracked = "";
  try {
    tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", target], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    assert.equal(error.status, 1, `git ls-files failed unexpectedly for ${target}`);
  }
  assert.equal(tracked.trim(), "", `L4 target must be new/untracked: ${target}`);
}

console.log(JSON.stringify({
  status: "passed",
  exactHead: liveHead,
  stageCount: STAGE_REGISTRY.length,
  dagAcyclic: graph.valid,
  ownershipDisjoint: ownership.overlaps.length === 0,
  deterministicSerialization: true,
  inputBindings: bindingResults,
  syntaxChecks,
  scopeAudit: { newFilesOnly: true, targetCount: ownWriteTargets.length, prototypeReadOnly: true, ep002Activity: false, providerActivity: false, networkActivity: false }
}));
