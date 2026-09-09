import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  S15_EXACT_CONTINUATION_REASON,
  activateExactS15ContinuationMarkers,
  rebindExactS15SummarySeal,
  validateExactS15Continuation,
} from "./lib/s15_recovery_activation.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_GAP_SHA256,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PATH,
  S15_RECOVERY_CONTINUATION_PURPOSE,
} from "./lib/s15_recovery_continuation.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-exact-activation-"));
try {
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const failure = {stage: "S15", classification: "review-resourcing-exhausted", message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld", batchHash: S15_RECOVERY_CONTINUATION_BATCH};
const job = {jobId: "activation-fixture", episode: "EP002", state: {status: "failed-nonretryable", lastProgressStage: "S14", failure}};
const authority = {ok: true, commit: "a".repeat(40), pinnedBy: "agent", authority: "delegated-by-user", delegationId: "delegated-test", recoveryCapabilities: ["production-recovery"]};

// Foreign/stale manifests fail before any marker or work-order write.
write(S15_RECOVERY_CONTINUATION_PATH, {schemaVersion: 1, kind: "s15-exact-recovery-continuation", status: "prepared", episode: "EP002", stage: "S15", purpose: S15_RECOVERY_CONTINUATION_PURPOSE, recoveryId: "S15R-EP003-foreign", recoveryToken: "fresh-token", frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER, batchHash: S15_RECOVERY_CONTINUATION_BATCH, gapSha256: S15_RECOVERY_CONTINUATION_GAP_SHA256, workOrders: {ids: ["WO-foreign"], orderDigest: "b".repeat(64)}});
let result = validateExactS15Continuation({root, job, authority});
assert.equal(result.eligible, false, "foreign exact continuation is rejected");
assert.match(result.reason, /identity|Sol-authorized/i, "foreign manifest rejection is typed");

result = validateExactS15Continuation({root, job, authority: {ok: false}});
assert.equal(result.eligible, false, "missing active gate/delegation authority is rejected");
assert.match(result.reason, /protected production-recovery authority/i, "authority rejection is fail-closed");

// A transmission defer can leave the exact continuation in repair-required after a
// one-shot retry. The original typed S15 failure remains the lineage anchor, so an
// active exact continuation may resume without manufacturing a new terminal failure.
const deferredJob = {
  ...job,
  state: {
    ...job.state,
    status: "repair-required",
    failure: {stage: "S15", classification: "engine-not-ready", message: "exact S15 continuation requires the current failed-nonretryable EP002 S15 boundary"},
    terminalRecovery: {reason: S15_EXACT_CONTINUATION_REASON},
    failureHistory: [failure],
  },
};
result = validateExactS15Continuation({root, job: deferredJob, authority});
assert.equal(result.eligible, false, "deferred continuation still rejects a foreign/incomplete manifest");
assert.match(result.reason, /identity|Sol-authorized/i, "deferred continuation reaches manifest validation");

// A valid marker activation is deterministic and remains scoped to the manifest frontier.
const manifest = {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, recoveryId: S15_RECOVERY_CONTINUATION_ID, recoveryToken: "s15-recovery-test-token", frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER};
const evidence = {
  names: ["image-a", "video-a"],
  allocationRows: [
    {allocationId: "image-a", candidateIds: ["img:1"], normalizedReason: "REVIEW_NOT_COMPLETED", actionRequired: false},
    {allocationId: "video-a", candidateIds: ["vid:1"], normalizedReason: "ACTION_WINDOW_MISSING", actionRequired: true},
  ],
  candidates: {items: {}},
};
const markers = activateExactS15ContinuationMarkers({root, manifest, evidence, now: () => "2026-08-23T00:00:00.000Z"});
assert.equal(markers.pairCount, 1, "image frontier remains exact");
assert.equal(markers.actionCount, 1, "action-window frontier remains typed");
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, markers.sparseReviewFile), "utf8")).names, evidence.names, "typed marker names are hash-bound frontier names");
assert.equal(JSON.parse(fs.readFileSync(path.join(root, markers.actionFile), "utf8")).rows[0].batchHash, manifest.batchHash, "action marker binds current batch");

// A regenerated summary may change metadata bytes without changing the exact pair frontier.
// Refreshing its manifest hash is allowed only when pair digest/count/allocation/capability and
// current artifact identity remain identical; adding a unit fails closed.
{
  const refreshRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-summary-seal-refresh-"));
  // Use local helpers against the isolated refresh root (the outer write helper is intentionally
  // not reused because it is bound to the activation fixture root).
  const writeRefresh = (relative, value) => {
    const file = path.join(refreshRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
    return file;
  };
  const artifactFile = writeRefresh("assets/history/_review/probe.png", "probe-artifact");
  const artifactHash = crypto.createHash("sha256").update(fs.readFileSync(artifactFile)).digest("hex");
  const units = Array.from({length: 46}, (_, index) => {
    const suffix = String(index + 1).padStart(2, "0"), video = index >= 38;
    return {allocationId: `allocation-${suffix}`, candidateId: `candidate:${suffix}`, capability: video ? "temporal-video-review" : "image-semantic", modality: video ? "video" : "image"};
  });
  writeRefresh("assets/history/_review/candidates.json", {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, items: Object.fromEntries(units.map(unit => [unit.allocationId, {mediaType: unit.modality === "video" ? "video" : "image", candidates: [{id: unit.candidateId, reviewEvidence: {artifactSha256: artifactHash}}]}]))});
  const summaryUnits = units.map(unit => ({allocationIds: [unit.allocationId], candidateId: unit.candidateId, reviewContract: `${unit.capability}-contract-v1`, artifactHash, capability: unit.capability, modality: unit.modality, evidenceSources: [], evidenceValidation: {admissible: false}}));
  const summary = {status: "read-only-plan", episode: "EP002", stage: "S15", batchHash: S15_RECOVERY_CONTINUATION_BATCH, recoveryId: S15_RECOVERY_CONTINUATION_ID, frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER, units: summaryUnits, generatedAt: "before"};
  const summaryPath = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
  const summaryFile = writeRefresh(summaryPath, summary);
  const summaryHash = crypto.createHash("sha256").update(fs.readFileSync(summaryFile)).digest("hex");
  const pairKeys = units.map(unit => `${unit.allocationId}\u0000${unit.candidateId}`).sort();
  const pairDigest = crypto.createHash("sha256").update(JSON.stringify(pairKeys)).digest("hex");
  const initialGaps = writeRefresh("assets/history/_review/shortlist_gaps.json", {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, gaps: [{name: "broad-gap"}]});
  const initialGapSha = crypto.createHash("sha256").update(fs.readFileSync(initialGaps)).digest("hex");
  const refreshManifest = {kind: "s15-exact-recovery-continuation", episode: "EP002", stage: "S15", status: "prepared", batchHash: S15_RECOVERY_CONTINUATION_BATCH, recoveryId: S15_RECOVERY_CONTINUATION_ID, recoveryToken: "s15-recovery-refresh-token", frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER, gapSha256: initialGapSha, source: {candidates: "assets/history/_review/candidates.json", gaps: "assets/history/_review/shortlist_gaps.json"}, queues: {ambiguousReview: units.slice(0, 38).map(unit => ({allocationId: unit.allocationId, candidateIds: [unit.candidateId], artifacts: [{candidateId: unit.candidateId, sha256: artifactHash}]})), actionWindow: units.slice(38).map(unit => ({allocationId: unit.allocationId, candidateIds: [unit.candidateId], artifacts: [{candidateId: unit.candidateId, sha256: artifactHash}]}))}, exactFrontier: {kind: "s15-exact-dispatch-summary-seal-v1", summaryPath, summarySha256: summaryHash, pairDigest, pairCount: 46, allocationIds: units.map(unit => unit.allocationId).sort(), capabilityCounts: {"image-semantic": 38, "temporal-video-review": 8}}};
  writeRefresh("build/runtime/maintenance/manifest.json", refreshManifest);
  summary.generatedAt = "after";
  writeRefresh(summaryPath, summary);
  const rebound = rebindExactS15SummarySeal({root: refreshRoot, manifest: refreshManifest});
  assert.equal(rebound.ok, true, "same exact pair frontier permits canonical summary-seal refresh");
  assert.equal(rebound.changed, true, "summary metadata drift refreshes only the summary hash");
  assert.equal(rebound.manifest.recoveryToken, refreshManifest.recoveryToken, "summary refresh never reissues the recovery token");
  assert.equal(rebound.manifest.exactFrontier.pairDigest, pairDigest, "summary refresh preserves the exact pair digest");
  assert.equal(rebound.gapChanged, false, "unchanged gap projection does not mint a new gap seal");
  writeRefresh("assets/history/_review/shortlist_gaps.json", {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, generatedAt: "after-provisional-solve", gaps: [{name: "different-broad-projection"}]});
  const gapRebound = rebindExactS15SummarySeal({root: refreshRoot, manifest: rebound.manifest});
  assert.equal(gapRebound.ok, true, "broad gap projection metadata may be rebound without widening the exact seal");
  assert.equal(gapRebound.gapChanged, true, "gap projection rebind is recorded separately from pair-seal refresh");
  assert.equal(gapRebound.manifest.gapSha256History.includes(initialGapSha), true, "prior gap hash remains preserved as evidence");
  summary.units.push({...summaryUnits[0], allocationIds: ["foreign-allocation"], candidateId: "foreign:candidate"});
  writeRefresh(summaryPath, summary);
  const expanded = rebindExactS15SummarySeal({root: refreshRoot, manifest: refreshManifest});
  assert.equal(expanded.ok, false, "summary expansion fails closed instead of widening the exact seal");
  summary.units = summaryUnits;
  writeRefresh(summaryPath, summary);
  writeRefresh("assets/history/_review/candidates.json", {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, items: Object.fromEntries(units.map((unit, index) => [unit.allocationId, {mediaType: unit.modality === "video" ? "video" : "image", candidates: [{id: unit.candidateId, reviewEvidence: {artifactSha256: index === 0 ? "0".repeat(64) : artifactHash}}]}]))});
  const artifactDrift = rebindExactS15SummarySeal({root: refreshRoot, manifest: refreshManifest});
  assert.equal(artifactDrift.ok, false, "current candidate artifact drift fails closed");
  writeRefresh("assets/history/_review/candidates.json", {episode: "EP002", batchHash: S15_RECOVERY_CONTINUATION_BATCH, items: Object.fromEntries(units.map(unit => [unit.allocationId, {mediaType: unit.modality === "video" ? "video" : "image", candidates: [{id: unit.candidateId, reviewEvidence: {artifactSha256: artifactHash}}]}]))});
  summary.units[0] = {...summary.units[0], capability: "temporal-video-review"};
  writeRefresh(summaryPath, summary);
  const capabilityDrift = rebindExactS15SummarySeal({root: refreshRoot, manifest: refreshManifest});
  assert.equal(capabilityDrift.ok, false, "capability partition drift fails closed");
  const noSealManifest = {...refreshManifest};
  delete noSealManifest.exactFrontier;
  const noSeal = rebindExactS15SummarySeal({root: refreshRoot, manifest: noSealManifest});
  assert.equal(noSeal.ok, true, "typed continuations without a dispatch summary seal are a valid refresh no-op");
  assert.equal(noSeal.changed, false, "a missing summary seal is not fabricated during refresh");
  fs.rmSync(refreshRoot, {recursive: true, force: true});
}
console.log(`test_s15_recovery_activation: PASS (${S15_EXACT_CONTINUATION_REASON})`);
} finally {
  fs.rmSync(root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25});
}
