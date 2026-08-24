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
