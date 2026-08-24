#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  WorkOrderState,
  claimWorkOrder,
  completeWorkOrder,
  deferWorkOrder,
  ensureWorkOrders,
  failWorkOrder,
  loadWorkOrderStore,
  makeWorkOrder,
  reconcileWorkOrders,
} from "./lib/work_orders.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-exact-review-recovery-"));
const episode = `EP${String(900).padStart(3, "0")}`;
const jobId = "exact-review-recovery-fixture";
const batchHash = "b".repeat(64);
const recoveryId = `S15R-${episode}-review-recovery`;
const recoveryToken = "s15-review-recovery-token";
const frontierDigest = "f".repeat(64);
const identity = {batchHash, recoveryId, recoveryToken, frontierDigest};

const materialize = (suffix) => makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "MATERIALIZE_S15_DEFICIENCY_CANDIDATE",
  inputs: {...identity, purpose: "candidate-review", newOnly: true, allocationId: `allocation-${suffix}`, candidateId: `candidate-${suffix}`, artifactHash: "a".repeat(64), artifactPath: `assets/history/_review/${suffix}.jpg`},
  dependencies: [],
  allowedCapabilities: ["local-materialization"],
  completionContract: {validation: "s15-deficiency-materialization-v1", exactFrontierRequired: true},
});
const mat1 = materialize("one");
const mat2 = materialize("two");
const review = (suffix, materializationId) => makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "REVIEW_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, purpose: "candidate-review", newOnly: true, allocationId: `allocation-${suffix}`, candidateId: `candidate-${suffix}`, artifactHash: "a".repeat(64), artifactPath: `assets/history/_review/${suffix}.jpg`, sourceProvider: "openverse", inferenceProvider: "gemini", inferenceModel: "gemini-3.5-flash-lite", inferenceRoute: "direct-qualified-gemini-adapter", reviewContract: "media-review-v4"},
  dependencies: materializationId ? [materializationId] : [],
  allowedCapabilities: ["multimodal-review"],
  completionContract: {validation: "media-review-v4", exactFrontierRequired: true},
});
const reviewFailed = review("one", mat1.id);
const reviewReady = review("two", mat2.id);
const solver = makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, purpose: "targeted-source-replenishment", newOnly: true, broadReplayForbidden: true, reviewOrderIds: [reviewFailed.id, reviewReady.id]},
  dependencies: [reviewFailed.id, reviewReady.id],
  allowedCapabilities: ["global-assignment-solver"],
  completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
});

ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [mat1, mat2, reviewFailed, reviewReady, solver]});
for (const order of [mat1, mat2]) {
  claimWorkOrder({root, episode, jobId, id: order.id, owner: "fixture-owner", recoveryToken});
  completeWorkOrder({root, episode, jobId, id: order.id, owner: "fixture-owner", recoveryToken, result: {kind: "fixture-materialized"}});
}
claimWorkOrder({root, episode, jobId, id: reviewFailed.id, owner: "fixture-owner", recoveryToken});
failWorkOrder({root, episode, jobId, id: reviewFailed.id, owner: "fixture-owner", recoveryToken, classification: "exact-review-failed", message: "fixture failed review row"});

const reconciled = reconcileWorkOrders({root, episode, jobId});
assert.equal(reconciled.orders[reviewFailed.id].status, WorkOrderState.FAILED, "failed exact review remains immutable history");
assert.equal(reconciled.orders[reviewReady.id].status, WorkOrderState.READY, "failed exact review cannot block an independent ready sibling");
assert.equal(reconciled.orders[solver.id].status, WorkOrderState.PENDING, "solver waits for the independent ready sibling, not the failed edge");
claimWorkOrder({root, episode, jobId, id: reviewReady.id, owner: "fixture-owner", recoveryToken});
completeWorkOrder({root, episode, jobId, id: reviewReady.id, owner: "fixture-owner", recoveryToken, result: {kind: "fixture-reviewed"}});
const afterSibling = reconcileWorkOrders({root, episode, jobId});
assert.equal(afterSibling.orders[solver.id].status, WorkOrderState.READY, "reviewed-edges-only solver can consume completed edges while failed edge remains residual");

// Restart after a stale dependency-blocked projection must reopen only the matching exact
// solver. Failed review rows remain immutable, and a foreign frontier identity stays blocked.
const storeFile = path.join(root, "production", "jobs", jobId, "work_orders.json");
const stale = JSON.parse(fs.readFileSync(storeFile, "utf8"));
stale.orders[solver.id].status = WorkOrderState.BLOCKED;
stale.orders[solver.id].failure = {classification: "dependency-blocked", message: "fixture stale projection"};
stale.orders[solver.id].updatedAt = new Date().toISOString();
fs.writeFileSync(storeFile, JSON.stringify(stale));
const foreignSolver = makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, frontierDigest: "0".repeat(64), purpose: "targeted-source-replenishment", newOnly: true, broadReplayForbidden: true},
  dependencies: [reviewFailed.id],
  allowedCapabilities: ["global-assignment-solver"],
  completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
});
ensureWorkOrders({root, episode, jobId, orders: [foreignSolver]});
const reopened = reconcileWorkOrders({root, episode, jobId});
assert.equal(reopened.orders[solver.id].status, WorkOrderState.READY, "restart reopens a stale blocked exact solver with matching identity");
assert.equal(reopened.orders[solver.id].failure, null, "reopened exact solver clears only the stale dependency projection");
assert.equal(reopened.orders[reviewFailed.id].status, WorkOrderState.FAILED, "reopen never mutates the failed review residual");
assert.equal(reopened.orders[foreignSolver.id].status, WorkOrderState.BLOCKED, "foreign frontier identity remains blocked");
assert.equal(reopened.history.filter(event => event.event === "partial-exact-solver-reopened" && event.orderId === solver.id).length, 1, "reopen is recorded once");
const restarted = reconcileWorkOrders({root, episode, jobId});
assert.equal(restarted.orders[solver.id].status, WorkOrderState.READY, "second restart preserves the same exact solver projection");
assert.equal(restarted.history.filter(event => event.event === "partial-exact-solver-reopened" && event.orderId === solver.id).length, 1, "restart cannot amplify the reopen event");

const foreignRecoveryToken = "foreign-recovery-token";
const foreignRecoveryReview = makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "REVIEW_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, recoveryToken: foreignRecoveryToken, purpose: "targeted-source-replenishment", newOnly: true, allocationId: "foreign-recovery", candidateId: "foreign-recovery-candidate", artifactHash: "a".repeat(64), artifactPath: "assets/history/_review/foreign-recovery.jpg", sourceProvider: "openverse", inferenceProvider: "gemini", inferenceModel: "gemini-3.5-flash-lite", inferenceRoute: "direct-qualified-gemini-adapter", reviewContract: "media-review-v4"},
  dependencies: [],
  allowedCapabilities: ["multimodal-review"],
  completionContract: {validation: "media-review-v4", exactFrontierRequired: true},
});
const foreignRecoverySolver = makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, recoveryToken: foreignRecoveryToken, purpose: "targeted-source-replenishment", newOnly: true, broadReplayForbidden: true},
  dependencies: [foreignRecoveryReview.id],
  allowedCapabilities: ["global-assignment-solver"],
  completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
});
ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [foreignRecoveryReview, foreignRecoverySolver]});
claimWorkOrder({root, episode, jobId, id: foreignRecoveryReview.id, owner: "fixture-owner", recoveryToken});
failWorkOrder({root, episode, jobId, id: foreignRecoveryReview.id, owner: "fixture-owner", recoveryToken, classification: "exact-review-failed", message: "foreign recovery fixture failed review row"});
const foreignStale = JSON.parse(fs.readFileSync(storeFile, "utf8"));
foreignStale.orders[foreignRecoverySolver.id].status = WorkOrderState.BLOCKED;
foreignStale.orders[foreignRecoverySolver.id].failure = {classification: "dependency-blocked", message: "foreign recovery stale projection"};
fs.writeFileSync(storeFile, JSON.stringify(foreignStale));
assert.equal(reconcileWorkOrders({root, episode, jobId, recoveryToken}).orders[foreignRecoverySolver.id].status, WorkOrderState.BLOCKED, "current recovery reconciliation cannot reopen a self-consistent foreign solver");

const pendingReview = review("pending-sibling", null);
const pendingSolver = makeWorkOrder({
  root,
  episode,
  stage: "S15",
  type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
  inputs: {...identity, purpose: "targeted-source-replenishment", newOnly: true, broadReplayForbidden: true},
  dependencies: [reviewFailed.id, pendingReview.id],
  allowedCapabilities: ["global-assignment-solver"],
  completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
});
ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [pendingReview, pendingSolver]});
const pendingStale = JSON.parse(fs.readFileSync(storeFile, "utf8"));
pendingStale.orders[pendingSolver.id].status = WorkOrderState.BLOCKED;
pendingStale.orders[pendingSolver.id].failure = {classification: "dependency-blocked", message: "fixture stale projection with live sibling"};
fs.writeFileSync(storeFile, JSON.stringify(pendingStale));
const withLiveSibling = reconcileWorkOrders({root, episode, jobId});
assert.equal(withLiveSibling.orders[pendingSolver.id].status, WorkOrderState.PENDING, "matching failed edge cannot make a solver ready while a sibling review is still live");
claimWorkOrder({root, episode, jobId, id: pendingReview.id, owner: "fixture-owner", recoveryToken});
completeWorkOrder({root, episode, jobId, id: pendingReview.id, owner: "fixture-owner", recoveryToken, result: {kind: "fixture-reviewed"}});
assert.equal(reconcileWorkOrders({root, episode, jobId}).orders[pendingSolver.id].status, WorkOrderState.READY, "solver becomes ready after the nonterminal sibling completes");

const deferredReview = review("deferred", null);
ensureWorkOrders({root, episode, jobId, recoveryToken, orders: [deferredReview]});
claimWorkOrder({root, episode, jobId, id: deferredReview.id, owner: "fixture-owner", recoveryToken});
deferWorkOrder({root, episode, jobId, id: deferredReview.id, owner: "fixture-owner", recoveryToken, nextEligibleAt: new Date(Date.now() + 100).toISOString(), reason: "fixture 503"});
assert.equal(loadWorkOrderStore({root, episode, jobId}).orders[deferredReview.id].status, WorkOrderState.DEFERRED, "provider transport is durably deferred before cooldown");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
const eligible = reconcileWorkOrders({root, episode, jobId});
assert.equal(eligible.orders[deferredReview.id].status, WorkOrderState.READY, "eligible exact review defer reopens for its bounded second attempt");
claimWorkOrder({root, episode, jobId, id: deferredReview.id, owner: "fixture-owner", recoveryToken});
assert.equal(loadWorkOrderStore({root, episode, jobId}).orders[deferredReview.id].attempts, 2, "deferred exact review receives exactly one retry claim");

fs.rmSync(root, {recursive: true, force: true});
console.log("test_s15_exact_review_recovery: PASS (failed sibling does not stall exact DAG; partial solver remains runnable)");
