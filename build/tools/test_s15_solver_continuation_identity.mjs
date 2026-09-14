#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {ensureWorkOrders, makeWorkOrder, WorkOrderState} from "./lib/work_orders.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

function fixture({foreignPointer = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-solver-continuation-identity-"));
  const episode = "EP900";
  const jobId = "solver-continuation-identity-fixture";
  const recoveryId = "S15R-EP900-continuation-identity";
  const recoveryToken = "s15-continuation-identity-token";
  const frontierDigest = "f".repeat(64);
  const candidatesPath = "assets/history/_review/candidates.json";
  const receiptPath = "assets/history/_review/source-receipt.json";
  const routePath = "build/runtime/maintenance/dispatch-summary.json";
  const frontierPath = "assets/history/_review/frontier.json";
  const candidates = {schemaVersion: 2, episode, producerRunId: "fixture", items: {}};
  candidates.batchHash = computeBatchHash(candidates);
  const candidatesFile = write(root, candidatesPath, candidates);
  const receipt = {schemaVersion: 1, kind: "fixture-source-receipt", episode, stage: "S15", recoveryId, recoveryToken, frontierDigest, freshRows: []};
  const receiptFile = write(root, receiptPath, receipt);
  const route = {schemaVersion: 1, kind: "s15-exact-dispatch-summary", status: "read-only-plan", episode, stage: "S15", routing: {}, units: [], transmissionOpened: false, providerCalls: 0};
  const routeFile = write(root, routePath, route);
  const frontier = {
    schemaVersion: 1,
    kind: "s15-deficiency-new-only-review-frontier-v1",
    episode,
    stage: "S15",
    recoveryId,
    recoveryToken,
    frontierDigest,
    sourceReceiptPath: receiptPath,
    sourceReceiptSha256: sha(fs.readFileSync(receiptFile)),
    resultingCandidatesSha256: sha(fs.readFileSync(candidatesFile)),
    resultingBatchHash: candidates.batchHash,
    inferenceRouteSealPath: routePath,
    inferenceRouteSealSha256: sha(fs.readFileSync(routeFile)),
    rows: [],
  };
  const frontierFile = write(root, frontierPath, frontier);
  const failed = makeWorkOrder({
    root,
    episode,
    stage: "S15",
    type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
    inputs: {batchHash: candidates.batchHash, recoveryId, recoveryToken, purpose: "targeted-source-replenishment", frontierDigest, newOnly: true, broadReplayForbidden: true},
    dependencies: [],
    allowedCapabilities: ["global-assignment-solver"],
    completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
  });
  ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [failed]});
  const foreign = foreignPointer ? makeWorkOrder({
    root,
    episode,
    stage: "S15",
    type: failed.type,
    inputs: {batchHash: candidates.batchHash, recoveryId: "S15R-EP900-foreign", recoveryToken: "foreign-continuation-token", purpose: "targeted-source-replenishment", frontierDigest, newOnly: true, broadReplayForbidden: true},
    dependencies: [],
    allowedCapabilities: ["global-assignment-solver"],
    completionContract: failed.completionContract,
  }) : null;
  if (foreign) ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [foreign]});
  const storePath = path.join(root, "production", "jobs", jobId, "work_orders.json");
  const store = JSON.parse(fs.readFileSync(storePath, "utf8"));
  store.orders[failed.id].status = WorkOrderState.FAILED;
  store.orders[failed.id].failure = {classification: "fixture-failed", message: "fixture failed solver"};
  if (foreign) store.orders[foreign.id].status = WorkOrderState.FAILED;
  fs.writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`);
  const manifestPath = "assets/history/_review/s15_deficiency_successor.fixture.json";
  write(root, manifestPath, {
    schemaVersion: 1,
    kind: "s15-exact-deficiency-successor",
    sourceOnly: true,
    episode,
    stage: "S15",
    recoveryId,
    recoveryToken,
    frontierDigest,
    status: "source-activated",
    transmission: {opened: false, providerCalls: 0},
    sourceQueries: [],
    workOrders: {ids: [failed.id]},
    execution: {
      kind: "s15-source-only-successor-dag-v1",
      newOnlyFrontierStatus: "solver-pending",
      newOnlyFrontierPath: frontierPath,
      newOnlyFrontierSha256: sha(fs.readFileSync(frontierFile)),
      successorDispatchSummaryPath: routePath,
      successorDispatchSummarySha256: sha(fs.readFileSync(routeFile)),
      solverOrderId: failed.id,
      solverContinuationOrderId: foreign ? foreign.id : failed.id,
      solverPredecessorOrderId: "WO-EP900-S15-SOLVE_S15_DEFICIENCY_NEW_ONLY-old",
      orderIds: [failed.id],
    },
  });
  const jobPath = path.join(root, "production", "jobs", jobId, "job.json");
  write(root, path.join("production", "jobs", jobId, "job.json"), {episode, jobId, state: {terminalRecoveryProgress: {sourceDeficiencySuccessorManifestPath: manifestPath, sourceDeficiencySuccessorManifestSha256: sha(fs.readFileSync(path.join(root, manifestPath)))}}});
  return {root, episode, jobId, jobPath, manifestPath, failed, foreign};
}

function run(fixtureState) {
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixtureState.root;
  controller.processId = 9917;
  controller.timestamp = () => "2026-08-26T00:00:00.000Z";
  controller.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  };
  let packageCalls = 0;
  controller.executor = {runPackage: call => {
    packageCalls += 1;
    assert.equal(call.script, "media:review:llm");
    const manifest = JSON.parse(fs.readFileSync(path.join(fixtureState.root, fixtureState.manifestPath), "utf8"));
    assert.equal(call.env.S15_EXACT_SOLVER_ORDER_ID, manifest.execution.solverOrderId);
    return {ok: true, result: {solverResult: {schemaVersion: 1, kind: "s15-deficiency-new-only-solver-result-v1", recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, frontierDigest: manifest.frontierDigest, admittedEdgeCount: 1, reviewedEdgesOnly: true, providerCalls: 0, networkRequests: 0, transmissionOpened: false}}};
  }};
  const job = JSON.parse(fs.readFileSync(fixtureState.jobPath, "utf8"));
  const result = controller.executeS15SolverSourceDeficiencyDag({dir: path.dirname(fixtureState.jobPath), job});
  return {result, packageCalls};
}

{
  const state = fixture();
  const {result, packageCalls} = run(state);
  assert.equal(result.status, "s15-source-deficiency-solver-progressed", "self-referential stale pointer is repaired through one exact continuation");
  assert.equal(packageCalls, 1, "continuation repair invokes only the provider-free solver package");
  const manifest = JSON.parse(fs.readFileSync(path.join(state.root, state.manifestPath), "utf8"));
  const store = JSON.parse(fs.readFileSync(path.join(state.root, "production", "jobs", state.jobId, "work_orders.json"), "utf8"));
  const continuations = Object.values(store.orders).filter(order => order.inputs?.predecessorSolverOrderId === state.failed.id);
  assert.equal(continuations.length, 1, "one continuation is created for the failed solver");
  assert.equal(continuations[0].inputs.predecessorSolverOrderId, state.failed.id);
  assert.equal(manifest.execution.solverOrderId, continuations[0].id);
  assert.equal(manifest.execution.solverContinuationOrderId, continuations[0].id);
  assert.equal(manifest.execution.solverPredecessorOrderId, state.failed.id);
  assert.equal(manifest.transmission.providerCalls, 0);
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = fixture({foreignPointer: true});
  const {result, packageCalls} = run(state);
  assert.equal(result.status, "s15-source-deficiency-handoff-invalid");
  assert.equal(result.classification, "solver-continuation-identity-mismatch", "foreign recovery continuation pointer fails closed");
  assert.equal(packageCalls, 0, "foreign continuation rejection performs no provider/network work");
  fs.rmSync(state.root, {recursive: true, force: true});
}

console.log("test_s15_solver_continuation_identity: PASS (self-pointer repaired exactly once; foreign continuation fails closed; no provider/network)");
