import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {S15_RECOVERY_IDENTITY_MODE_DERIVED, createS15RecoveryContinuation, writeS15RecoveryContinuation} from "./lib/s15_recovery_continuation.mjs";
import {claimWorkOrder, completeWorkOrder, loadWorkOrderStore, readyWorkOrders} from "./lib/work_orders.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-recovery-continuation-"));
const batchHash = "a".repeat(64);
const episode = "EP002";
const jobId = "continuation-job";
const fixture = {
  candidates: {
    schemaVersion: 2,
    episode,
    batchHash,
    items: {
      image_allocation: {mediaType: "image", candidates: [{id: "img:one", mediaType: "image", reviewEvidence: {}, localPreview: "assets/history/_review/previews/image.jpg"}, {id: "img:one", mediaType: "image", reviewEvidence: {}, localPreview: "assets/history/_review/previews/missing-duplicate.jpg"}]},
      action_allocation: {mediaType: "video", candidates: [{id: "vid:one", mediaType: "video", reviewEvidence: {}, localStrip: "assets/history/_review/strips/action.jpg"}]},
    },
  },
  gaps: {episode, batchHash, gaps: [{name: "image_allocation", classification: "review_not_completed"}, {name: "action_allocation", classification: "review_failed"}]},
  typed: {
    schemaVersion: 1,
    episode,
    batchHash,
    queues: {
      ambiguousReview: [{name: "image_allocation", normalizedReason: "REVIEW_NOT_COMPLETED", mediaType: "image", shortlistCandidateIds: ["img:one"]}],
      actionWindow: [{name: "action_allocation", normalizedReason: "ACTION_WINDOW_MISSING", mediaType: "video", shortlistCandidateIds: ["vid:one"]}],
    },
    workOrders: {frontierToken: "s15-frontier-old-token"},
  },
  selections: {
    schemaVersion: 1,
    episode,
    batchHash,
    assignmentState: {
      provisionalSelections: {
        image_allocation: {pick: "img:one", selectionState: "PROVISIONALLY_SELECTED"},
        action_allocation: {pick: "vid:one", selectionState: "PROVISIONALLY_SELECTED"},
      },
    },
  },
};
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); };
const imageBytes = Buffer.from("image-artifact");
const videoBytes = Buffer.from("video-artifact");
write("assets/history/_review/previews/.keep", "");
write("assets/history/_review/strips/.keep", "");
fs.writeFileSync(path.join(root, "assets/history/_review/previews/image.jpg"), imageBytes);
fs.writeFileSync(path.join(root, "assets/history/_review/strips/action.jpg"), videoBytes);
fixture.candidates.items.image_allocation.candidates[0].reviewEvidence = {batchHash, artifactSha256: crypto.createHash("sha256").update(imageBytes).digest("hex")};
fixture.candidates.items.action_allocation.candidates[0].reviewEvidence = {batchHash, artifactSha256: crypto.createHash("sha256").update(videoBytes).digest("hex")};
write("assets/history/_review/candidates.json", fixture.candidates);
write("assets/history/_review/shortlist_gaps.json", fixture.gaps);
write("assets/history/_review/typed_review_gap_recovery.json", fixture.typed);
write("assets/history/_review/selections.json", fixture.selections);
const gapsSha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "assets/history/_review/shortlist_gaps.json"))).digest("hex");
const priorBytes = fs.readFileSync(path.join(root, "assets/history/_review/typed_review_gap_recovery.json"));
const token = "s15-recovery-fresh-token-v1";
const common = {root, episode, jobId, expectedBatchHash: batchHash, expectedGapSha256: gapsSha256, tokenFactory: () => token, now: () => "2026-08-23T00:00:00.000Z"};
const preview = createS15RecoveryContinuation(common);
assert.equal(preview.manifest.schemaVersion, 1);
assert.equal(preview.manifest.identityMode, S15_RECOVERY_IDENTITY_MODE_DERIVED, "an arbitrary EP002 batch is not the historical Grocery recovery generation");
assert.match(preview.manifest.recoveryId, /^S15R-EP002-aaaaaaaa-[a-f0-9]{8}-[a-f0-9]{8}$/);
assert.equal(preview.manifest.recoveryToken, token);
assert.equal(preview.manifest.purpose, "candidate-review");
assert.equal(preview.manifest.frontier.allocationCount, 2);
assert.equal(preview.manifest.frontier.pairCount, 2);
assert.equal(preview.manifest.provisionalResults.length, 2, "preserved provisional results remain explicit successor inputs");
assert.equal(preview.manifest.omniRoute.requestedModel, "bluesminds/gpt-5.6-sol");
assert.equal(preview.manifest.omniRoute.fallbackModel, "aug/gpt5.6-luna");
assert.equal(preview.manifest.omniRoute.mediaReviewAllowed, false);
assert.equal(preview.manifest.queues.ambiguousReview[0].candidateIds[0], "img:one");
assert.equal(preview.manifest.queues.actionWindow[0].actionRequired, true);
assert.equal(preview.manifest.queues.actionWindow[0].providerRoute.model, "gemini-3.1-flash-live-preview");
assert.equal(preview.manifest.queues.actionWindow[0].providerRoute.requestedCapability, "temporal-video-review");
assert.equal(preview.manifest.queues.actionWindow[0].providerRoute.adapterContractVersion, "gemini-live-temporal-review-v1");
assert.ok(preview.manifest.queues.actionWindow[0].idempotencyKey, "typed review successor carries an idempotency key");
assert.equal(preview.manifest.workOrders.orderCount, 8, "two typed review orders plus the six bounded DAG control orders");
assert.equal(readyWorkOrders({root, episode, jobId}).length, 1, "only the deterministic reconciler is ready initially");
assert.deepEqual(fs.readFileSync(path.join(root, "assets/history/_review/typed_review_gap_recovery.json")), priorBytes, "prior sealed artifact remains unchanged");
const priorReconcile = preview.manifest.workOrders.ids
  .map(id => loadWorkOrderStore({root, episode, jobId}).orders[id])
  .find(order => order?.type === "RECONCILE_S15_RECOVERY");
assert.ok(priorReconcile, "the first exact continuation has a durable reconciler");
const priorActionReview = preview.manifest.workOrders.ids
  .map(id => loadWorkOrderStore({root, episode, jobId}).orders[id])
  .find(order => order?.type === "REVIEW_ACTION_WINDOW");
assert.equal(priorActionReview.inputs.providerRoute.model, "gemini-3.1-flash-live-preview");
assert.equal(priorActionReview.inputs.artifactBindings[0].sha256, fixture.candidates.items.action_allocation.candidates[0].reviewEvidence.artifactSha256);
claimWorkOrder({root, episode, jobId, id: priorReconcile.id, owner: "fixture-owner"});
completeWorkOrder({root, episode, jobId, id: priorReconcile.id, owner: "fixture-owner", result: {fixture: "historical-completion"}});
const priorCompleted = loadWorkOrderStore({root, episode, jobId}).orders[priorReconcile.id];
assert.equal(priorCompleted.status, "completed", "completed prior evidence is durable before replacement");
const written = writeS15RecoveryContinuation({...common, tokenFactory: () => "s15-recovery-fresh-token-v2", now: () => "2026-08-23T00:01:00.000Z"});
assert.equal(written.manifest.recoveryId, preview.manifest.recoveryId, "restart preserves the derived episode/batch/gap/workspace recovery id");
assert.equal(written.manifest.frontierDigest, preview.manifest.frontierDigest, "restart preserves the derived exact frontier identity");
assert.equal(fs.existsSync(path.join(root, written.manifestPath)), true);
assert.equal(JSON.parse(fs.readFileSync(path.join(root, written.manifestPath))).transmission.authorized, false);
const replacedStore = loadWorkOrderStore({root, episode, jobId});
assert.equal(replacedStore.orders[written.manifest.workOrders.ids[0]]?.inputs?.recoveryId, written.manifest.recoveryId);
assert.equal(replacedStore.orders[priorReconcile.id].status, "completed", "fresh token sync preserves completed historical evidence");
const priorNonterminal = preview.manifest.workOrders.ids
  .map(id => replacedStore.orders[id])
  .filter(order => order && !["completed", "failed", "blocked"].includes(order.status));
assert.equal(priorNonterminal.length, 0, "prior token-bound orders cannot remain claimable after replacement");
assert.ok(preview.manifest.workOrders.ids
  .map(id => replacedStore.orders[id])
  .filter(order => order?.status === "blocked")
  .every(order => order.failure?.classification === "superseded-recovery-token"), "prior nonterminal orders carry typed supersession");
assert.equal(readyWorkOrders({root, episode, jobId}).length, 1, "only the fresh exact reconciler is ready after replacement");
assert.equal(readyWorkOrders({root, episode, jobId})[0].inputs.recoveryToken, written.manifest.recoveryToken, "ready queue is bound to the fresh continuation token");
assert.throws(() => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-frontier-old-token"}), /fresh recovery token/);
assert.throws(() => createS15RecoveryContinuation({...common, expectedGapSha256: "0".repeat(64)}), /current hash-bound review frontier/);
const foreign = JSON.parse(fs.readFileSync(path.join(root, "assets/history/_review/candidates.json")));
foreign.items.image_allocation.candidates[0].reviewEvidence.artifactSha256 = "0".repeat(64);
write("assets/history/_review/candidates.json", foreign);
assert.throws(() => createS15RecoveryContinuation({...common}), /artifact hash mismatch/);
fs.rmSync(root, {recursive: true, force: true});
console.log("test_s15_recovery_continuation: PASS (exact typed frontier, fresh identity, artifact hashes, immutable prior evidence)");
