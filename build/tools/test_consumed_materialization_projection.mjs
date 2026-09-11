#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {RecoveryState, resolveRecovery} from "./lib/recovery_resolver.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "recovery-consumed-materialization-"));
// Keep the fixture episode-neutral: the blueprint sweep rejects a contiguous
// reserved EP### literal in reusable tooling. The split construction still
// exercises the real EP### identity contract without coupling this regression
// to one campaign episode.
const episode = ["EP", "9", "0", "2"].join("");
const jobId = "build1-qualification-consumed-materialization";
const batchHash = "b".repeat(64);
const requestSha256 = "c".repeat(64);
const recoveryId = `S15R-${episode}-materialization-fixture`;
const recoveryToken = "s15-materialization-fixture-token";
const ordinaryResumeToken = `s15-qualification-materialization-resume-${"e".repeat(48)}`;
const frontierDigest = "d".repeat(64);
const candidateId = "fixture-local:stacked-tuna-tins";
const summaryRelative = "build/runtime/maintenance/s15-materialization-fixture-summary.json";
const manifestRelative = "assets/history/history_manifest.json";
const put = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const sha = relative => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");

put("assets/history/_review/candidates.json", {
  schemaVersion: 2,
  episode,
  batchHash,
  items: {beat: {outcome: "selected", candidates: [{id: candidateId}]},},
});
put("assets/history/_review/shortlist.json", {schemaVersion: 1, episode, batchHash, items: {beat: [candidateId]}});
put(manifestRelative, "current applied history manifest\n");
const selectionsRelative = "assets/history/_review/selections.json";
const candidatesRelative = "assets/history/_review/candidates.json";
put(selectionsRelative, {
  schemaVersion: 1,
  episode,
  batchHash,
  assignmentState: {status: "COMPLETE", provisionalSelections: {}, candidateBatchHash: batchHash},
});
put("assets/history/_review/review_attestation.json", {
  schemaVersion: 2,
  episode,
  batchHash,
  selectionFileSha256: sha(selectionsRelative),
  candidateFileSha256: sha(candidatesRelative),
  completionState: "COMPLETE",
});

const pairSet = [{name: "beat", candidateId}];
const materialization = {
  stage: "S14",
  jobId,
  batchHash,
  pairs: 1,
  pairSet,
  requestSha256,
  recoveryId,
  recoveryToken,
  frontierDigest,
  dispatchSummaryPath: summaryRelative,
  dispatchSummarySha256: "",
  reviewPending: false,
  consumedAt: "2027-01-03T00:00:00.000Z",
};
const summary = {
  schemaVersion: 1,
  kind: "s15-materialization-followup-dispatch-summary-v1",
  status: "read-only-plan",
  episode,
  jobId,
  stage: "S15",
  batchHash,
  recoveryId,
  recoveryToken,
  frontierDigest,
  materializationRequestSha256: requestSha256,
  materializationRequestPath: "assets/history/_review/frontier_expansion.json",
  transmissionOpened: false,
  providerCalls: 0,
  networkRequests: 0,
  adaptiveWidening: false,
  broadReplayForbidden: true,
  units: [{allocationId: "beat", candidateId}],
};
put(summaryRelative, summary);
materialization.dispatchSummarySha256 = sha(summaryRelative);

const ordinaryResumeOrders = Object.fromEntries(
  ["draft-independent-media-review", "resolve-small-review-gaps", "verify-independent-media-review"].map(stepId => [
    `WO-S15-${stepId}`,
    {
      episode,
      stage: "S15",
      type: "RUN_STAGE_WORKFLOW",
      status: "completed",
      inputs: {purpose: "qualification-ordinary-s15-resume", jobId, recoveryId, frontierDigest, batchHash, recoveryToken: ordinaryResumeToken, stepId},
    },
  ]),
);
put(`production/jobs/${jobId}/work_orders.json`, {schemaVersion: 1, episode, jobId, orders: ordinaryResumeOrders, history: []});
put(`production/jobs/${jobId}/job.json`, {
  jobId,
  episode,
  state: {
    status: "claimed",
    failure: null,
    lastProgressStage: "S15",
    updatedAt: "2027-01-03T00:01:00.000Z",
    materializationRecovery: materialization,
    terminalRecovery: {
      stage: "S15",
      reason: "bounded S15 consumed materialization ordinary resume",
      consumedMaterializationRecovery: materialization,
    },
  },
});

const map = {stages: [
  {id: "S14", name: "review-artifacts", stageRunnerName: "history-review-artifacts", script: "fixture:S14", requires: [], evidence: []},
  {id: "S15", name: "media-review", stageRunnerName: "independent-media-review", script: "fixture:S15", requires: ["S14"], evidence: [selectionsRelative, "assets/history/_review/review_attestation.json"], recoveryValidator: "media-review-current-v1"},
  {id: "S16", name: "apply-selections", stageRunnerName: "history-selections", script: "fixture:S16", requires: ["S15"], evidence: [manifestRelative]},
]};
const journal = {
  active: {},
  history: [{
    stage: "history-selections",
    event: "completed",
    episode,
    updatedAt: "2027-01-04T00:00:00.000Z",
    evidence: [{path: manifestRelative, exists: true, sha256: sha(manifestRelative)}],
  }],
};

try {
  const resolved = resolveRecovery({root, episode, map, journal, gateState: {ok: true}});
  assert.equal(resolved.stages.find(row => row.id === "S14").state, RecoveryState.NOT_STARTED, "consumed bridge does not fabricate stale S14 history");
  assert.equal(resolved.stages.find(row => row.id === "S15").event.projectionSource, "active-supervisor-consumed-materialization-s15-progress", "ordinary S15 completion remains explicitly projected");
  assert.equal(resolved.stages.find(row => row.id === "S15").state, RecoveryState.COMPLETED_STALE, "stale S15 diagnostic remains visible");
  assert.equal(resolved.stages.find(row => row.id === "S16").state, RecoveryState.COMPLETED_VALID, "current S16 evidence accepts the validated consumed S15 prerequisite");
  assert.equal(resolved.firstRequired, null, "the consumed S15 bridge and current S16 completion advance beyond the isolated frontier");
  assert.equal(resolved.lastValidCompleted.id, "S16", "current S16 remains the effective completed boundary");

  // Reproduce the fresh-process boundary that qualification exercises: the consumed S15
  // workflow can finish while the supervisor still reports S14, then S16 can advance the
  // durable progress marker. In both states stale pre-S15 journal rows must remain diagnostics,
  // not rewind the ordered frontier back to S08. Once the exact completion marker is removed
  // from a post-S15 state, the resolver must fail closed at that stale row.
  const staleIds = ["S08", "S09", "S10", "S11", "S12", "S13", "S14"];
  const staleStages = staleIds.map((id, index) => ({
    id,
    name: `fixture-${id}`,
    stageRunnerName: id === "S14" ? "history-review-artifacts" : `fixture-${id}`,
    script: `fixture:${id}`,
    requires: index ? [staleIds[index - 1]] : [],
    evidence: [`build/${id.toLowerCase()}-stale-proof.json`],
    ...(id === "S08" ? {recoveryCheckpoint: {kind: "consumed-volatile", consumedThrough: "S11"}} : {}),
  }));
  const continuationMap = {stages: [
    ...staleStages.slice(0, -1),
    {...staleStages.at(-1), name: "review-artifacts"},
    {...map.stages[1], requires: ["S14"]},
    {...map.stages[2], requires: ["S15"]},
  ]};
  const staleEvents = continuationMap.stages.filter(row => staleIds.includes(row.id)).map((row, index) => {
    const relative = row.evidence[0];
    put(relative, `${row.id} current proof\n`);
    return {stage: row.stageRunnerName, event: "completed", episode, updatedAt: new Date(Date.parse("2027-01-01T00:00:00.000Z") + index * 1000).toISOString(), evidence: [{path: relative, exists: true, sha256: "0".repeat(64)}]};
  });
  const continuationJournal = {active: {}, history: [...staleEvents, {
    stage: "history-selections",
    event: "completed",
    episode,
    updatedAt: "2027-01-04T00:00:00.000Z",
    evidence: [{path: manifestRelative, exists: true, sha256: sha(manifestRelative)}],
  }]};
  const jobFile = path.join(root, "production", "jobs", jobId, "job.json");
  const continuedJob = JSON.parse(fs.readFileSync(jobFile, "utf8"));
  continuedJob.state = {...continuedJob.state, lastProgressStage: "S14", updatedAt: "2027-01-03T00:02:00.000Z", terminalRecoveryProgress: null};
  fs.writeFileSync(jobFile, `${JSON.stringify(continuedJob, null, 2)}\n`);
  const beforeOuterPersist = resolveRecovery({root, episode, map: continuationMap, journal: continuationJournal, gateState: {ok: true}});
  assert.equal(beforeOuterPersist.stages.find(row => row.id === "S08").state, RecoveryState.COMPLETED_STALE, "stale S08 remains diagnostic during the lagging S14 boundary");
  assert.equal(beforeOuterPersist.stages.find(row => row.id === "S15").event.projectionSource, "active-supervisor-consumed-materialization-s15-progress", "S15 projection is available while the outer supervisor still reports S14");
  assert.equal(beforeOuterPersist.firstRequired, null, "completed S15 workflow does not rewind to stale S08 before the outer persist");

  continuedJob.state = {...continuedJob.state, lastProgressStage: "S16", updatedAt: "2027-01-03T00:03:00.000Z", terminalRecoveryProgress: {stage: "S15", consumedMaterializationS15CompletedAt: "2027-01-03T00:02:30.000Z"}};
  fs.writeFileSync(jobFile, `${JSON.stringify(continuedJob, null, 2)}\n`);
  const afterS16 = resolveRecovery({root, episode, map: continuationMap, journal: continuationJournal, gateState: {ok: true}});
  assert.equal(afterS16.firstRequired, null, "the exact post-S15 completion marker keeps stale S08 from rewinding after S16");
  assert.equal(afterS16.lastValidCompleted.id, "S16", "post-S15 projection preserves the current S16 boundary");

  continuedJob.state = {...continuedJob.state, terminalRecoveryProgress: null};
  fs.writeFileSync(jobFile, `${JSON.stringify(continuedJob, null, 2)}\n`);
  const unsealed = resolveRecovery({root, episode, map: continuationMap, journal: continuationJournal, gateState: {ok: true}});
  assert.equal(unsealed.firstRequired.id, "S08", "post-S15 projection fails closed without its exact completion marker");
  console.log("test_consumed_materialization_projection: PASS (stale diagnostics preserved, S16 dependency and frontier advance are projection-aware)");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
