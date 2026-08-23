import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  S15_EXACT_CONTINUATION_REASON,
  activateExactS15ContinuationMarkers,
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
console.log(`test_s15_recovery_activation: PASS (${S15_EXACT_CONTINUATION_REASON})`);
