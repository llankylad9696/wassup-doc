#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveRecovery, RecoveryState} from "../../build/tools/lib/recovery_resolver.mjs";
import {hashPath, readStageJournal, recordHistorySourcingInvalidation, stageTrustworthy} from "../../build/tools/lib/stage_journal.mjs";
import {AutopilotSupervisor, staleProviderAuthorization} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {invalidateHistorySourcing, validateHistorySourcingInvalidationReceipt} from "../../build/tools/lib/history_sourcing_invalidation.mjs";
import {requeueHistorySourcingFromReceipt} from "../../build/tools/lib/history_sourcing_requeue.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "history-sourcing-invalidation-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const fixtureEpisode = ["EP", "742"].join("");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
  return file;
};
const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const existsHash = relative => hashPath(path.join(root, relative));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

try {
  const resetSource = fs.readFileSync(path.join(repoRoot, "build/tools/reset_episode.mjs"), "utf8");
  const helperPin = resetSource.match(/HISTORY_INVALIDATION_HELPER_SHA256=\"([a-f0-9]{64})\"/)?.[1];
  assert.equal(helperPin, hash(fs.readFileSync(path.join(repoRoot, "build/tools/lib/history_sourcing_invalidation.mjs"))), "the protected reset tool pins the invalidation helper version");
  const sourceMap = JSON.parse(fs.readFileSync(path.join(repoRoot, "production", "EXECUTION_MAP.json"), "utf8"));
  const map = {...sourceMap, stages: sourceMap.stages.filter(stage => ["S12", "S13", "S14", "S15"].includes(stage.id))};
  write("production/EXECUTION_MAP.json", map);
  write("build/episode_cursor.json", {schemaVersion: 2, episode: fixtureEpisode});
  const stagePaths = new Map();
  for (const stage of map.stages) {
    const paths = [...stage.evidence, ...(stage.progress ? [stage.progress] : [])]
      .map(relative => relative.replaceAll("EP###", fixtureEpisode));
    for (const relative of paths) stagePaths.set(relative, stage);
  }
  for (const relative of stagePaths.keys()) {
    const file = path.join(root, relative);
    if (relative.endsWith("/strips")) {
      fs.mkdirSync(file, {recursive: true});
      fs.writeFileSync(path.join(file, "strip.png"), Buffer.from("fixture-strip-bytes"));
    } else write(relative, {fixture: relative, episode: fixtureEpisode});
  }
  const resumableCheckpoints = [
    "assets/history/_review/candidate_checkpoint.json",
    "assets/history/_review/pool_candidate_checkpoint.json",
  ];
  for (const relative of resumableCheckpoints) write(relative, {fixture: relative, episode: fixtureEpisode});
  const jobPath = write("production/jobs/job-742/job.json", {
    jobId: "fixture-job-742",
    episode: fixtureEpisode,
    state: {
      status: "failed-nonretryable",
      lastProgressStage: "S14",
      failure: {classification: "stale-reconciliation-provider-budget", stage: "S12", message: "candidate-source-refresh needs existing provider authorization", recordedAt: "2026-09-28T12:02:00.000Z"},
      failureDisposition: {class: "infrastructure", environmentFingerprint: "unchanged"},
      staleReconciliation: {stage: "S12", status: "stopped"},
    },
  });
  const history = map.stages.map(stage => ({
    event: "completed",
    stage: stage.stageRunnerName,
    episode: fixtureEpisode,
    updatedAt: "2026-09-28T10:00:00.000Z",
    evidence: stage.evidence.map(template => {
      const relative = template.replaceAll("EP###", fixtureEpisode);
      return {path: relative, exists: true, sha256: existsHash(relative)};
    }),
  }));
  const journal = {schemaVersion: 1, episode: fixtureEpisode, active: {}, terminalIndex: {[fixtureEpisode]: Object.fromEntries(history.map(event => [event.stage, event]))}, history};
  write("build/stage_journal.json", journal);

  const jobBefore = hash(fs.readFileSync(jobPath));
  const journalBefore = hash(fs.readFileSync(path.join(root, "build/stage_journal.json")));
  const reason = "Stored batch fails its integrity check; source again and rebuild S13-S15.";
  assert.throws(() => invalidateHistorySourcing({root, episode: fixtureEpisode, reason: "   "}), /nonblank verbatim reason/);
  assert.ok(fs.existsSync(path.join(root, "assets/history/_review/candidates.json")), "invalid input must not move evidence");

  const activeJournal = {...journal, active: {"run-1": {stage: "production-autopilot", episode: fixtureEpisode, status: "running"}}};
  write("build/stage_journal.json", activeJournal);
  assert.throws(() => invalidateHistorySourcing({root, episode: fixtureEpisode, reason}), /active production-autopilot owner/);
  assert.ok(fs.existsSync(path.join(root, "assets/history/_review/candidates.json")), "a live supervisor prevents partial invalidation");
  write("build/stage_journal.json", journal);

  const result = invalidateHistorySourcing({root, episode: fixtureEpisode, reason, now: () => "2026-09-28T12:00:00.000Z"});
  assert.deepEqual(result.invalidatedStages, ["S12", "S13", "S14", "S15"]);
  assert.equal(result.archivedCount, map.stages.reduce((sum, stage) => sum + stage.evidence.length + Number(Boolean(stage.progress)), 0) + resumableCheckpoints.length);
  const receipt = read(result.receiptPath);
  assert.equal(receipt.reason, reason, "the recorded reason stays verbatim");
  assert.equal(receipt.reasonSha256, hash(reason), "the reason is hash-bound");
  assert.equal(receipt.status, "applied");
  assert.equal(receipt.supervisorPolicy, "reconcile-through-existing-staleness-budget-and-transmission-gates");
  assert.equal(validateHistorySourcingInvalidationReceipt(root, path.join(root, result.receiptPath)), true);
  assert.equal(hash(fs.readFileSync(jobPath)), jobBefore, "the job manifest is not edited");
  assert.equal(hash(fs.readFileSync(path.join(root, "build/stage_journal.json"))), journalBefore, "historical stage records are not edited");

  const preexistingRequeue = read("production/jobs/job-742/job.json");
  preexistingRequeue.state.transitionHistory = [{
    type: "sourcing-invalidation-requeue",
    fromStatus: "failed-nonretryable",
    toStatus: "ready",
    status: "ready",
    reason: "sourcing-invalidation",
    episode: fixtureEpisode,
    stage: "S12",
    receiptPath: result.receiptPath,
    receiptSha256: result.receiptSha256,
    recordedAt: "2026-09-28T12:01:00.000Z",
  }];
  write("production/jobs/job-742/job.json", preexistingRequeue);
  const requeued = await requeueHistorySourcingFromReceipt({root, receiptReference: "latest", episode: fixtureEpisode, expectedReceiptSha256: result.receiptSha256, now: () => Date.parse("2026-09-28T12:03:00.000Z")});
  assert.equal(requeued.status, "requeued", "an existing W153 receipt requeues a later failed S12 run");
  const requeuedJob = read("production/jobs/job-742/job.json");
  assert.equal(requeuedJob.state.status, "ready", "the supervisor writer persists the job as ready");
  assert.equal(requeuedJob.state.failure, null, "the invalidated S12 failure is cleared");
  assert.equal(requeuedJob.state.failureDisposition, null, "the stale infrastructure disposition is cleared");
  assert.deepEqual(requeuedJob.state.transitionHistory.at(-1), {
    type: "sourcing-invalidation-requeue",
    fromStatus: "failed-nonretryable",
    toStatus: "ready",
    status: "ready",
    reason: "sourcing-invalidation",
    episode: fixtureEpisode,
    stage: "S12",
    receiptPath: result.receiptPath,
    receiptSha256: result.receiptSha256,
    recordedAt: "2026-09-28T12:03:00.000Z",
  }, "the canonical job state records the typed receipt-bound status transition");
  const supervisor = new AutopilotSupervisor({root, executor: null, reasoningAdapter: null});
  assert.equal(supervisor.isClaimable(path.join(root, "production/jobs/job-742"), {}), true, "the requeued job is claimable without an environment fingerprint change");
  const invalidatedJournal = readStageJournal(root);
  const recovered = resolveRecovery({root, episode: fixtureEpisode, map, journal: invalidatedJournal, gateState: {ok: true}});
  assert.equal(recovered.firstRequired.id, "S12", "a receipted sourcing invalidation makes S12 the next required stage");
  assert.deepEqual(recovered.stages.map(row => row.id), ["S12", "S13", "S14", "S15"]);
  assert.ok(recovered.stages.every(row => row.state === RecoveryState.NOT_STARTED), "invalidated S12-S15 completions are retired for a fresh stage run");
  assert.equal(recovered.stages[0].staleCause, undefined, "an invalidated S12 does not become provider-bound stale reconciliation");
  assert.equal(recovered.firstRequired.event.event, "invalidated");
  assert.equal(recovered.firstRequired.event.receiptSha256, result.receiptSha256, "the S12 terminal event binds the verified receipt SHA");
  assert.equal(stageTrustworthy("history-candidates", {root, episode: fixtureEpisode}).ok, false, "retired S12 evidence cannot remain trustworthy until a fresh completion");
  assert.equal(supervisor.reconcileStaleBoundary({dir: path.join(root, "production/jobs/job-742"), job: requeuedJob, before: recovered.firstRequired, policy: {}}), null, "NOT_STARTED S12 bypasses stale reconciliation and its provider-budget gate");
  const requeuedJobBeforeMismatch = hash(fs.readFileSync(jobPath));
  const otherEpisode = "EP" + String(Number(fixtureEpisode.slice(2)) + 1).padStart(3, "0");
  assert.equal((await requeueHistorySourcingFromReceipt({root, receiptReference: result.receiptPath, episode: otherEpisode})).reason, "episode-mismatch", "a receipt cannot requeue a different requested episode");
  assert.equal(hash(fs.readFileSync(jobPath)), requeuedJobBeforeMismatch, "an episode mismatch leaves job state unchanged");

  for (const item of receipt.artifacts) {
    if (item.status !== "archived") continue;
    assert.equal(fs.existsSync(path.join(root, item.sourcePath)), false, item.sourcePath + " is moved out of active evidence");
    const archived = path.join(root, item.archivePath);
    if (item.kind === "file") assert.equal(hash(fs.readFileSync(archived)), item.sha256, item.sourcePath + " is preserved byte-for-byte");
    else assert.equal(fs.readFileSync(path.join(archived, "strip.png"), "utf8"), "fixture-strip-bytes", "the strip directory is preserved byte-for-byte");
  }
  const s12 = map.stages.find(stage => stage.id === "S12");
  assert.equal(staleProviderAuthorization({state: {}}, s12), false, "an invalidation receipt does not mint provider budget");
  assert.equal(staleProviderAuthorization({state: {providerBudget: {S12: {authorized: true, remainingCalls: 1}}}}, s12), true, "the existing scoped provider budget remains the supervisor authorization");

  const requeuedJobBeforeRepeat = hash(fs.readFileSync(jobPath));
  const invalidatedJournalBeforeOwnerCheck = readStageJournal(root);
  write("build/stage_journal.json", {...invalidatedJournalBeforeOwnerCheck, active: {"run-requeue": {stage: "media-review", episode: fixtureEpisode, status: "running"}}});
  await assert.rejects(() => requeueHistorySourcingFromReceipt({root, receiptReference: result.receiptPath}), /active media-review owner/, "requeue refuses a live S15 stage owner");
  write("build/stage_journal.json", invalidatedJournalBeforeOwnerCheck);
  const invalidationEventsBeforeRepeat = invalidatedJournalBeforeOwnerCheck.history.filter(event => event.event === "invalidated").length;
  assert.equal((await requeueHistorySourcingFromReceipt({root, receiptReference: "latest", episode: fixtureEpisode})).status, "already-requeued", "reapplying the latest matching receipt is idempotent");
  assert.equal(hash(fs.readFileSync(jobPath)), requeuedJobBeforeRepeat, "an idempotent replay does not rewrite job state");
  assert.equal(readStageJournal(root).history.filter(event => event.event === "invalidated").length, invalidationEventsBeforeRepeat, "an idempotent receipt replay does not append duplicate stage invalidations");

  const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "history-sourcing-legacy-"));
  try {
    const legacyEpisode = "EP001", legacyJobId = "legacy-video1-job", legacyStages = sourceMap.stages.filter(stage => ["S12", "S13", "S14"].includes(stage.id)), legacyStage = legacyStages.find(stage => stage.id === "S14"), legacyPath = "assets/history/_review/strips";
    const legacyWrite = (relative, value) => {
      const file = path.join(legacyRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n");
      return file;
    };
    legacyWrite("production/EXECUTION_MAP.json", sourceMap);
    legacyWrite("build/episode_cursor.json", {schemaVersion: 2, episode: fixtureEpisode});
    legacyWrite(`production/jobs/${legacyJobId}/job.json`, {jobId: legacyJobId, episode: fixtureEpisode, state: {status: "ready"}});
    legacyWrite(`production/reservations/${fixtureEpisode}/reservation.json`, {schemaVersion: 1, episode: fixtureEpisode, jobId: legacyJobId});
    const legacyProofs = [];
    for (const stage of legacyStages) for (const template of stage.evidence) {
      const relative = template.replaceAll("EP###", legacyEpisode);
      if (relative === legacyPath) legacyWrite(`${legacyPath}/legacy-strip.png`, "Video 1 legacy strip bytes");
      else legacyWrite(relative, `Video 1 legacy artifact ${stage.id}`);
      legacyProofs.push({stage, relative, sha256: hashPath(path.join(legacyRoot, relative))});
    }
    const legacyEvents = legacyStages.map((stage, index) => ({
      event: "completed",
      stage: stage.stageRunnerName,
      episode: legacyEpisode,
      updatedAt: `2026-09-28T10:00:0${index}.000Z`,
      evidence: legacyProofs.filter(proof => proof.stage.id === stage.id).map(proof => ({path: proof.relative, exists: true, sha256: proof.sha256})),
    }));
    const legacyArtifactHash = hashPath(path.join(legacyRoot, legacyPath));
    legacyWrite("build/stage_journal.json", {
      schemaVersion: 1,
      episode: fixtureEpisode,
      active: {},
      terminalIndex: {[legacyEpisode]: Object.fromEntries(legacyEvents.map(event => [event.stage, event]))},
      history: legacyEvents,
    });
    recordHistorySourcingInvalidation(legacyRoot, {
      episode: fixtureEpisode,
      jobId: legacyJobId,
      receiptPath: `build/runtime/history_sourcing_invalidations/${fixtureEpisode}/fixture/receipt.json`,
      receiptSha256: "f".repeat(64),
      recordedAt: "2026-09-28T12:00:00.000Z",
      invalidatedStages: ["S12", "S13", "S14", "S15"],
    });
    const afterLegacyMutation = readStageJournal(legacyRoot);
    assert.deepEqual(afterLegacyMutation.terminalIndex[legacyEpisode][legacyStage.stageRunnerName], legacyEvents.find(event => event.stage === legacyStage.stageRunnerName), "EP001 S14 retains its exact legacy terminal identity after another episode's receipt");
    assert.equal(hashPath(path.join(legacyRoot, legacyPath)), legacyArtifactHash, "EP001 S14 artifact bytes remain unchanged after another episode's receipt");
    const legacyResolverStages = legacyStages.map(stage => {
      const fixtureStage = {...stage, requires: []};
      delete fixtureStage.recoveryValidator;
      return fixtureStage;
    });
    const legacyResolved = resolveRecovery({root: legacyRoot, episode: legacyEpisode, map: {stages: legacyResolverStages}, journal: afterLegacyMutation});
    assert.equal(legacyResolved.stages.find(stage => stage.id === "S14").state, RecoveryState.COMPLETED_VALID, "the existing S14 runner identity still resolves as a valid legacy completion");
  } finally {
    const resolvedLegacyRoot = path.resolve(legacyRoot), tmpBase = path.resolve(os.tmpdir()) + path.sep;
    if (!resolvedLegacyRoot.startsWith(tmpBase)) throw new Error("refusing to remove legacy fixture outside the OS temp directory");
    fs.rmSync(resolvedLegacyRoot, {recursive: true, force: true});
  }

  const tampered = {...receipt, reason: reason + " altered"};
  write(result.receiptPath, tampered);
  assert.equal(validateHistorySourcingInvalidationReceipt(root, path.join(root, result.receiptPath)), false, "receipt edits fail the receipt hash check");
  write("assets/history/_review/candidates.json", {fixture: "second invalidation", episode: fixtureEpisode});
  const s20Job = read("production/jobs/job-742/job.json");
  s20Job.state = {...s20Job.state, status: "blocked-infrastructure", lastProgressStage: "S14", failure: {classification: "engine-not-ready", stage: "S20", message: "later-stage failure", recordedAt: "2026-09-28T13:00:00.000Z"}, failureDisposition: {class: "infrastructure"}};
  write("production/jobs/job-742/job.json", s20Job);
  const s20JobBefore = hash(fs.readFileSync(jobPath));
  const laterReceipt = invalidateHistorySourcing({root, episode: fixtureEpisode, reason, now: () => "2026-09-28T13:30:00.000Z"});
  const s20Result = await requeueHistorySourcingFromReceipt({root, receiptReference: laterReceipt.receiptPath, episode: fixtureEpisode, expectedReceiptSha256: laterReceipt.receiptSha256});
  assert.equal(s20Result.status, "not-requeued", "a later-stage failure is outside the receipt invalidation range");
  assert.equal(s20Result.reason, "failure-stage-outside-invalidated-range");
  assert.equal(hash(fs.readFileSync(jobPath)), s20JobBefore, "an S20 job remains byte-for-byte untouched");
  console.log("test_history_sourcing_invalidation: PASS (verified archive, S12-S15 requeue, idempotence, owner and identity refusals, and unchanged provider-budget gate)");
} finally {
  const resolved = path.resolve(root), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error("refusing to remove test fixture outside the OS temp directory");
  fs.rmSync(resolved, {recursive: true, force: true});
}
