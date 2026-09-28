#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveRecovery, RecoveryState} from "../../build/tools/lib/recovery_resolver.mjs";
import {hashPath} from "../../build/tools/lib/stage_journal.mjs";
import {staleProviderAuthorization} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {invalidateHistorySourcing, validateHistorySourcingInvalidationReceipt} from "../../build/tools/lib/history_sourcing_invalidation.mjs";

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
    state: {status: "repair-required", lastProgressStage: "S15", staleReconciliation: {stage: "S12", status: "stopped"}},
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
  const journal = {schemaVersion: 1, active: {}, history};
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

  for (const item of receipt.artifacts) {
    if (item.status !== "archived") continue;
    assert.equal(fs.existsSync(path.join(root, item.sourcePath)), false, item.sourcePath + " is moved out of active evidence");
    const archived = path.join(root, item.archivePath);
    if (item.kind === "file") assert.equal(hash(fs.readFileSync(archived)), item.sha256, item.sourcePath + " is preserved byte-for-byte");
    else assert.equal(fs.readFileSync(path.join(archived, "strip.png"), "utf8"), "fixture-strip-bytes", "the strip directory is preserved byte-for-byte");
  }
  const recovered = resolveRecovery({root, episode: fixtureEpisode, map, journal, gateState: {ok: true}});
  assert.deepEqual(recovered.stages.map(row => row.id), ["S12", "S13", "S14", "S15"]);
  assert.ok(recovered.stages.every(row => row.state === RecoveryState.COMPLETED_STALE), "missing archived outputs make every old S12-S15 journal binding stale");
  assert.equal(recovered.stages[0].staleCause, "candidate-source-refresh");

  const s12 = map.stages.find(stage => stage.id === "S12");
  assert.equal(staleProviderAuthorization({state: {}}, s12), false, "an invalidation receipt does not mint provider budget");
  assert.equal(staleProviderAuthorization({state: {providerBudget: {S12: {authorized: true, remainingCalls: 1}}}}, s12), true, "the existing scoped provider budget remains the supervisor authorization");

  const tampered = {...receipt, reason: reason + " altered"};
  write(result.receiptPath, tampered);
  assert.equal(validateHistorySourcingInvalidationReceipt(root, path.join(root, result.receiptPath)), false, "receipt edits fail the receipt hash check");
  console.log("test_history_sourcing_invalidation: PASS (typed receipt, safe archive, S12-S15 staleness, and unchanged provider-budget gate)");
} finally {
  const resolved = path.resolve(root), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error("refusing to remove test fixture outside the OS temp directory");
  fs.rmSync(resolved, {recursive: true, force: true});
}
