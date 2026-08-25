#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  compileS15RestoredResidualSupervisorHandoff,
  S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH,
  S15_RESTORED_RESIDUAL_TYPED_FAILURE_MESSAGE,
  s15RestoredResidualSupervisorHandoffEligibility,
} from "./lib/s15_restored_residual_supervisor_handoff.mjs";
import {
  compileS15RestoredResidualContinuation,
  S15_RESTORED_RESIDUAL_CONTINUATION_PATH,
} from "./lib/s15_restored_residual_continuation.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PATH,
  S15_RECOVERY_CONTINUATION_PURPOSE,
} from "./lib/s15_recovery_continuation.mjs";

const parallelManifestPath = "assets/history/_review/parallel-restored-residual.json";
assert.equal(S15_RESTORED_RESIDUAL_CONTINUATION_PATH, S15_RECOVERY_CONTINUATION_PATH);
assert.equal(S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH, S15_RECOVERY_CONTINUATION_PATH);
assert.throws(
  () => compileS15RestoredResidualContinuation({jobId: "fixture-job", manifestPath: parallelManifestPath}),
  /canonical supervisor manifest path is required/,
);
assert.throws(
  () => compileS15RestoredResidualSupervisorHandoff({manifestPath: parallelManifestPath}),
  /requires canonical manifest path/,
);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-handoff-"));
fs.mkdirSync(path.join(root, "assets", "history", "_review"), {recursive: true});
fs.writeFileSync(path.join(root, "assets", "history", "_review", "s15_parent_assignment_snapshot.v1.json"), "{}\n");
const failure = {
  stage: "S15",
  classification: "review-resourcing-exhausted",
  message: S15_RESTORED_RESIDUAL_TYPED_FAILURE_MESSAGE,
  batchHash: S15_RECOVERY_CONTINUATION_BATCH,
  recordedAt: "2026-08-25T18:00:00.000Z",
};
const job = {
  jobId: "fixture-job",
  episode: "EP002",
  state: {
    status: "failed-nonretryable",
    lastProgressStage: "S14",
    failure,
    qualityGapRecovery: {
      aggregateBoundary: "REVIEW_RESOURCE_EXHAUSTED",
      batchHash: S15_RECOVERY_CONTINUATION_BATCH,
      typedRecovery: {status: "exhausted"},
    },
  },
};
const authority = {ok: true, commit: "f".repeat(40), pinnedBy: "user", pinnedAt: "2026-08-25T18:01:00.000Z"};

assert.equal(s15RestoredResidualSupervisorHandoffEligibility({root, job: {...job, episode: "EP003"}}).applicable, false);
assert.equal(s15RestoredResidualSupervisorHandoffEligibility({root, job, authority: null}).status, "restored-residual-authority-unavailable");
const ready = s15RestoredResidualSupervisorHandoffEligibility({root, job, authority});
assert.equal(ready.ready, true);
assert.equal(ready.providerCalls, 0);

const manifestFile = path.join(root, S15_RECOVERY_CONTINUATION_PATH);
fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
fs.writeFileSync(manifestFile, `${JSON.stringify({
  schemaVersion: 1,
  kind: "s15-exact-recovery-continuation",
  status: "prepared",
  episode: "EP002",
  stage: "S15",
  purpose: S15_RECOVERY_CONTINUATION_PURPOSE,
  batchHash: S15_RECOVERY_CONTINUATION_BATCH,
  recoveryId: S15_RECOVERY_CONTINUATION_ID,
  recoveryToken: "fixture-token",
  frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
}, null, 2)}\n`);
const current = s15RestoredResidualSupervisorHandoffEligibility({
  root,
  job,
  authority,
  validateContinuation: () => ({eligible: true}),
  providerFreeEligibility: () => ({eligible: true}),
});
assert.equal(current.canonicalPresent, true);
assert.equal(current.ready, false);
const conflict = s15RestoredResidualSupervisorHandoffEligibility({
  root,
  job,
  authority,
  validateContinuation: () => ({eligible: false, reason: "fixture drift"}),
  providerFreeEligibility: () => ({eligible: false}),
});
assert.equal(conflict.blocked, true);
assert.match(conflict.reason, /fixture drift/);
fs.rmSync(root, {recursive: true, force: true});

console.log("s15 restored residual supervisor handoff: PASS");
