import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  STAGE_CONTRACT_SCHEMA_VERSION,
  STAGE_STATUS,
  serializeDeterministic,
  validateStageContract
} from "../../../engine/contracts/stage_contract.mjs";
import {
  STAGE_REGISTRY,
  stageContract,
  validateStageRegistry
} from "../../../engine/registry/stage_registry.mjs";
import {
  DAG_ISSUE_TYPE,
  DagRunner,
  buildDependencyGraph,
  restoreDagRunner
} from "../../../engine/runtime/dag_runner.mjs";
import { createNoopAdapters } from "../../../engine/runtime/noop_adapters.mjs";
import {
  BINDING_CODE,
  OWNERSHIP_CODE,
  authorizeWrites,
  detectOwnershipOverlaps,
  sha256File,
  validateArtifactBinding,
  validateExactHeadBinding
} from "../../../engine/guards/index.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "../../..");
const outputPath = path.join(scriptDir, "functional-test-output.json");
const expectedHead = "e895fd5f551b0e07cc92b6d7897843780f8dd8bc";
const evidenceClass = "worktree-candidate-not-exact-head-acceptance";
const passed = [];
let currentHead = null;

function check(name, callback) {
  callback();
  passed.push(name);
}

function sha256Bytes(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sourceHashes(scope) {
  const rows = [...scope.sourcePaths, ...scope.testPaths]
    .filter((row) => !row.path.endsWith("test_w06_current_head_functional.mjs"));
  return Object.fromEntries(rows.map((row) => {
    const bytes = fs.readFileSync(path.join(rootDir, row.path));
    const actual = sha256Bytes(bytes);
    assert.equal(actual, row.sha256, `candidate hash mismatch: ${row.path}`);
    assert.equal(bytes.length, row.bytes, `candidate byte mismatch: ${row.path}`);
    return [row.path, { sha256: actual, bytes: bytes.length }];
  }));
}

async function main() {
  currentHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8" }).trim();
  check("exact_head_binding", () => assert.equal(currentHead, expectedHead));

  const scope = JSON.parse(fs.readFileSync(path.join(rootDir, ".codex/overhaul-prep/w06-functional/scope.json"), "utf8"));
  check("scope_exact_head", () => assert.equal(scope.exactHead, expectedHead));
  const candidateHashes = sourceHashes(scope);
  check("candidate_source_hashes", () => assert.ok(Object.keys(candidateHashes).length >= 12));

  const expectedIds = Array.from({ length: 30 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
  check("registry_exact_s01_s30", () => {
    const result = validateStageRegistry();
    assert.deepEqual(result, { valid: true, errors: [] });
    assert.deepEqual(STAGE_REGISTRY.map((stage) => stage.id), expectedIds);
    assert.equal(new Set(STAGE_REGISTRY.map((stage) => stage.id)).size, 30);
  });

  const ownershipIndex = detectOwnershipOverlaps();
  check("registry_unique_non_overlapping_ownership", () => {
    const ownedPaths = STAGE_REGISTRY.flatMap((stage) => stage.pathOwnership?.ownedPaths ?? []);
    assert.equal(new Set(ownedPaths).size, ownedPaths.length);
    assert.equal(ownershipIndex.valid, true);
    assert.deepEqual(ownershipIndex.overlaps, []);
  });

  const pending = stageContract("S01", {
    runIdentity: "w06-functional-run",
    projectIdentity: "w06-functional-project",
    episodeIdentity: "w06-functional-episode"
  });
  check("typed_stage_contract_validation", () => {
    assert.equal(STAGE_CONTRACT_SCHEMA_VERSION, 1);
    assert.equal(pending.status, STAGE_STATUS.PENDING);
    assert.equal(validateStageContract(pending).valid, true);
    assert.equal(validateStageContract({ ...pending, status: STAGE_STATUS.SUCCEEDED }).valid, true);
    const invalid = validateStageContract({ ...pending, status: "not-a-stage-status" });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.some((error) => error.includes("status")));
  });
  check("deterministic_contract_serialization", () => {
    assert.equal(serializeDeterministic({ z: 3, nested: { b: 2, a: 1 }, a: 1 }), '{"a":1,"nested":{"a":1,"b":2},"z":3}');
    assert.equal(serializeDeterministic(pending), serializeDeterministic({ ...pending }));
  });

  const graph = buildDependencyGraph();
  check("dag_acyclic_and_topological_order", () => {
    assert.equal(graph.valid, true);
    assert.deepEqual(graph.nodes, expectedIds);
    assert.deepEqual(graph.topologicalOrder, expectedIds);
  });
  check("dag_external_dependency_retention", () => {
    assert.ok(graph.edges.S08.includes("S12"));
    assert.ok(graph.externalDependencies.S17.includes("terminal-attested-misses"));
    assert.ok(graph.externalDependencies.S19.includes("music:validate"));
    assert.ok(graph.externalDependencies.S27.includes("rendered-chapters"));
  });

  const cycleRegistry = STAGE_REGISTRY.map((stage) => ({
    ...stage,
    dependencies: [...(stage.dependencies ?? [])]
  }));
  cycleRegistry[0] = { ...cycleRegistry[0], dependencies: ["S30"] };
  const cycleGraph = buildDependencyGraph(cycleRegistry);
  check("dag_typed_cycle_detection", () => {
    assert.equal(cycleGraph.valid, false);
    assert.ok(cycleGraph.issues.some((issue) => issue.type === DAG_ISSUE_TYPE.CYCLE));
    assert.deepEqual(cycleGraph.topologicalOrder, []);
  });

  const missingRegistry = STAGE_REGISTRY.filter((stage) => stage.id !== "S29");
  const missingGraph = buildDependencyGraph(missingRegistry);
  check("dag_typed_missing_dependency_detection", () => {
    assert.equal(missingGraph.valid, false);
    assert.ok(missingGraph.issues.some((issue) => issue.type === DAG_ISSUE_TYPE.MISSING_DEPENDENCY && issue.dependencyStage === "S29"));
  });

  const adapters = createNoopAdapters();
  const runner = new DagRunner({
    runIdentity: "w06-functional-run",
    projectIdentity: "w06-functional-project",
    episodeIdentity: "w06-functional-episode",
    hookAdapter: adapters.hook,
    gateAdapter: adapters.gate
  });
  check("dag_runner_initial_ready_stage", () => assert.deepEqual(runner.readyStages(), ["S01"]));
  const runResult = await runner.runStage("S01", async (_contract, observations) => {
    assert.equal(observations.hookObservation.status, "not-evaluated");
    assert.equal(observations.gateObservation.status, "not-evaluated");
    return { status: STAGE_STATUS.SUCCEEDED, evidenceHash: "a".repeat(64) };
  }, { context: { purpose: "functional-check" } });
  check("no_op_adapters_not_evaluated", () => {
    assert.equal(runResult.ok, true);
    assert.equal(runResult.hookObservation.status, "not-evaluated");
    assert.equal(runResult.gateObservation.status, "not-evaluated");
    assert.match(runResult.hookObservation.reason, /does not evaluate production hooks/);
    assert.match(runResult.gateObservation.reason, /does not evaluate production gates/);
  });
  const checkpoint = runner.checkpoint({ recordedAt: "2026-09-23T00:00:00.000Z", metadata: { evidenceClass } });
  const restored = restoreDagRunner(checkpoint, { runIdentity: "w06-functional-run" });
  check("checkpoint_save_restore", () => {
    assert.equal(restored.ok, true);
    assert.equal(restored.runner.status("S01").status, STAGE_STATUS.SUCCEEDED);
    assert.equal(restored.runner.sequence, runner.sequence);
    assert.deepEqual(restored.runner.readyStages(), ["S02"]);
    assert.equal(restored.runner.checkpoint({ recordedAt: checkpoint.recordedAt }).runIdentity, checkpoint.runIdentity);
  });

  check("ownership_allow_decision", () => {
    const allowed = authorizeWrites({ stageId: "S03", requestedPaths: ["engine\\stages\\S03\\preflight/result.json"] });
    assert.equal(allowed.decision, "allow");
    assert.equal(allowed.code, OWNERSHIP_CODE.WRITE_SCOPE_VALID);
  });
  check("ownership_reject_decision", () => {
    const rejected = authorizeWrites({ stageId: "S03", requestedPaths: ["engine/stages/S04/intake/result.json"] });
    assert.equal(rejected.decision, "reject");
    assert.equal(rejected.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);
  });
  check("ownership_traversal_rejection", () => {
    const traversal = authorizeWrites({ stageId: "S03", requestedPaths: ["engine/stages/S03/preflight/../escape"] });
    assert.equal(traversal.decision, "reject");
    assert.equal(traversal.code, OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE);
    assert.ok(traversal.errors.some((error) => error.includes("traversal")));
  });
  const overlapRegistry = [
    { ...STAGE_REGISTRY[0], pathOwnership: { mode: "exclusive", ownedPaths: ["engine/stages/S01"] } },
    { ...STAGE_REGISTRY[1], pathOwnership: { mode: "exclusive", ownedPaths: ["engine/stages/S01/nested"] } },
    ...STAGE_REGISTRY.slice(2)
  ];
  check("ownership_overlap_guard", () => {
    const overlap = detectOwnershipOverlaps(overlapRegistry);
    assert.equal(overlap.valid, false);
    assert.equal(overlap.code, OWNERSHIP_CODE.OVERLAP_DETECTED);
  });

  const packagePath = path.join(rootDir, "package.json");
  const packageSha = sha256File(packagePath);
  check("artifact_binding_valid_sha", () => {
    const valid = validateArtifactBinding({
      artifactPath: "package.json",
      expectedSha256: packageSha,
      expectedHead,
      actualHead: currentHead,
      rootDir
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.code, BINDING_CODE.VALID);
    assert.equal(valid.actualSha256, packageSha);
  });
  check("artifact_binding_head_mismatch", () => {
    const mismatch = validateExactHeadBinding({ expectedHead: "0".repeat(40), actualHead: currentHead });
    assert.equal(mismatch.valid, false);
    assert.equal(mismatch.code, BINDING_CODE.HEAD_MISMATCH);
  });
  check("artifact_binding_sha_mismatch", () => {
    const mismatch = validateArtifactBinding({ artifactPath: "package.json", expectedSha256: "0".repeat(64), expectedHead, actualHead: currentHead, rootDir });
    assert.equal(mismatch.valid, false);
    assert.equal(mismatch.code, BINDING_CODE.HASH_MISMATCH);
  });
  check("artifact_binding_path_escape", () => {
    const escaped = validateArtifactBinding({ artifactPath: "../package.json", expectedSha256: packageSha, expectedHead, actualHead: currentHead, rootDir });
    assert.equal(escaped.valid, false);
    assert.equal(escaped.code, BINDING_CODE.PATH_ESCAPE);
  });
  check("artifact_binding_missing_and_non_regular", () => {
    const missing = validateArtifactBinding({ artifactPath: "__w06_missing__.json", expectedSha256: packageSha, expectedHead, actualHead: currentHead, rootDir });
    assert.equal(missing.valid, false);
    assert.equal(missing.code, BINDING_CODE.MISSING);
    const nonRegular = validateArtifactBinding({ artifactPath: ".codex", expectedSha256: packageSha, expectedHead, actualHead: currentHead, rootDir });
    assert.equal(nonRegular.valid, false);
    assert.equal(nonRegular.code, BINDING_CODE.READ_ERROR);
  });

  const output = {
    schemaVersion: 1,
    reportType: "build1-w06-functional-candidate-test-output",
    orderId: "w06-functional-candidate-verify-01",
    requestId: "unavailable",
    status: "passed",
    evidenceClass,
    currentHead,
    candidateHashes,
    artifactHashes: {},
    assertionResults: { status: "passed", passed, count: passed.length },
    commandResults: [{ command: "node .codex/overhaul-prep/w06-functional/test_w06_current_head_functional.mjs", status: "passed", exitCode: 0 }],
    l3DiagnosticResult: { status: "failed_diagnostic_only", exitCode: 1, acceptance: false, reason: "retired Fable-bound head assertion; excluded from current-head acceptance" },
    noOpEvaluation: "not-evaluated",
    acceptanceClaim: "none",
    blockers: [],
    usage: { status: "unavailable", reason: "No model transport used; local deterministic verification only." },
    truncationClassification: "not_applicable",
    nextAction: "separate canonical integration decision; do not treat this worktree candidate as exact-head acceptance"
  };
  fs.writeFileSync(outputPath, JSON.stringify(output) + "\n", "utf8");
  console.log(JSON.stringify(output));
}

try {
  await main();
} catch (error) {
  const failure = {
    schemaVersion: 1,
    reportType: "build1-w06-functional-candidate-test-output",
    orderId: "w06-functional-candidate-verify-01",
    requestId: "unavailable",
    status: "failed",
    evidenceClass,
    currentHead,
    candidateHashes: {},
    artifactHashes: {},
    assertionResults: { status: "failed", passed, count: passed.length },
    commandResults: [{ command: "node .codex/overhaul-prep/w06-functional/test_w06_current_head_functional.mjs", status: "failed", exitCode: 1 }],
    l3DiagnosticResult: { status: "not-evaluated", acceptance: false },
    blockers: [{ type: "assertion_failure", message: error?.message ?? String(error) }],
    usage: { status: "unavailable", reason: "No model transport used; local deterministic verification only." },
    truncationClassification: "not_applicable",
    nextAction: "stop; obtain a new bounded authority decision before any source change"
  };
  fs.writeFileSync(outputPath, JSON.stringify(failure) + "\n", "utf8");
  console.error(JSON.stringify(failure));
  process.exitCode = 1;
}
