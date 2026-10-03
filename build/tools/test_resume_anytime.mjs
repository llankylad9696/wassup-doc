#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveRecovery} from "./lib/recovery_resolver.mjs";
import {AutopilotSupervisor, classifyStaleStage, loadStalenessReconciliation, staleReconciliationFingerprint} from "./lib/autopilot_supervisor.mjs";
import {buildResumeAudit, formatResumeAudit} from "./resume_audit.mjs";
import {createAdoptionWakeup, recordWatcherResumeAudit, runWatcherPass, watchDelayFor} from "./autopilot.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const repo = process.cwd(), root = makeTestTempDir("resume-anytime-");
const episode = ["EP", "742"].join("");
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const write = (file, value) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value));
};
const snapshot = () => Object.fromEntries(fs.readdirSync(root, {recursive: true}).filter(file => fs.statSync(path.join(root, file)).isFile()).map(file => [file, hash(path.join(root, file))]));
const now = Date.now();
try {
  for (const file of ["build/config/staleness_reconciliation.json", "build/config/generated_image_profile.json", "build/config/llm_routing.json", "build/config/media_review_policy.json", "production/SUPERVISOR_POLICY.json"])
    write(file, fs.readFileSync(path.join(repo, file), "utf8"));
  const standingGrant = JSON.parse(fs.readFileSync(path.join(repo, "build/config/standing_user_authorizations.json"), "utf8"));
  write("build/config/standing_user_authorizations.json", {schemaVersion: 1, boundedProviderRefresh: standingGrant.boundedProviderRefresh, mediaReviewTransmission: []});
  for (const file of ["provider_registry.json", "provider_contracts.json", "provider_docs_audit.json"]) write(`build/config/${file}`, {});
  const stamp = expiresAt => ({schemaVersion: 4, status: "PASS", episode, at: new Date(expiresAt - 4 * 3600000).toISOString(), expiresAt: new Date(expiresAt).toISOString(),
    registrySha256: hash(path.join(root, "build/config/provider_registry.json")), contractsSha256: hash(path.join(root, "build/config/provider_contracts.json")), providerDocsAuditSha256: hash(path.join(root, "build/config/provider_docs_audit.json")),
    coverageVerified: true, coverageMode: "acquisition-window", essentialIds: ["fixture"], providers: [{id: "fixture", liveProbe: true, status: "pass"}], degraded: []});
  write("build/media_preflight_pass.json", stamp(now - 1000));
  const upstream = Array.from({length: 7}, (_, index) => {
    const id = `S${String(index + 1).padStart(2, "0")}`;
    return {id, name: id, stageRunnerName: id, requires: index ? [`S${String(index).padStart(2, "0")}`] : [], evidence: [`build/${id}.json`]};
  });
  const s08 = {id: "S08", name: "preflight", stageRunnerName: "preflight-s08", evidence: ["build/media_preflight_pass.json"], requires: ["S07"], recoveryValidator: "media-provider-preflight-current-v1"};
  const map = {stages: [...upstream, s08, ...["S09", "S10", "S11"].map((id, index) => ({id, name: id, stageRunnerName: id, requires: [index ? `S${String(8 + index).padStart(2, "0")}` : "S08"], evidence: [`build/${id}.json`]})),
    {id: "S12", name: "S12", stageRunnerName: "S12", requires: ["S09", "S08:fresh"], evidence: ["build/S12.json"], unattended: {safe: true}},
    ...["S13", "S15", "S17", "S19", "S20", "S27", "S28"].map(id => ({id, name: id, evidence: [], unattended: {safe: true}}))]};
  const journal = {schemaVersion: 1, history: [], active: {}};
  for (const stage of map.stages.slice(0, 11)) {
    if (stage.id !== "S08") write(stage.evidence[0], {stage: stage.id, immutable: true});
    journal.history.push({event: "completed", stage: stage.stageRunnerName, episode, updatedAt: new Date(now - 10000).toISOString(), evidence: stage.evidence.map(file => ({path: file, exists: true, sha256: hash(path.join(root, file))}))});
  }
  write("production/EXECUTION_MAP.json", map);
  write("build/stage_journal.json", journal);
  const job = {jobId: "fixture", episode, inputs: {audio: "audio.mp3", script: "script.md"}, state: {status: "claimed"}};
  write("production/jobs/fixture/job.json", job);
  const config = loadStalenessReconciliation(root);
  assert(config.timeBoundInputs.length >= 12);
  for (const entry of config.timeBoundInputs) {
    assert(["a", "b"].includes(entry.class));
    assert(fs.existsSync(path.join(repo, "build/tools/lib", entry.owner)));
    if (entry.completedStageValidator) {
      for (const id of entry.stages) {
        const cause = config.stages[id].causes.find(cause => cause.id === entry.id);
        assert(cause && cause.steps.every(step => step.kind === "provider-health-probe"));
        if (entry.class === "a") assert(cause.rebuildSafe);
        else {
          const grants = JSON.parse(fs.readFileSync(path.join(root, "build/config/standing_user_authorizations.json"), "utf8")).boundedProviderRefresh;
          assert(grants.some(grant => grant.enabled && grant.allowedStageCauses?.[id]?.includes(entry.id)), `${id} class-b refresh is bounded by the standing grant`);
        }
      }
    }
  }
  const resolve = () => resolveRecovery({root, episode, map, journal});
  const stale = resolve();
  assert.equal(stale.firstRequired.id, "S08");
  assert(stale.stages.slice(0, 7).every(row => row.state === "COMPLETED_VALID"), "S01-S07 remain valid when only S08 TTL has expired");
  for (const row of stale.stages.slice(8, 11)) assert.equal(classifyStaleStage(row, config).class, "upstream-pending");
  const before = {...s08, ...stale.firstRequired};
  const fingerprint = staleReconciliationFingerprint({root, episode, stage: before, cause: "provider-preflight-refresh"});
  const legacy = Object.fromEntries(["S09", "S10", "S11"].map(id => [`build/${id}.json`, hash(path.join(root, `build/${id}.json`))]));
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {runPackage: ({script}) => {
    assert.equal(script, "media:preflight:s08"); calls++;
    write("build/media_preflight_pass.json", stamp(now + 3600000));
    const s08Event = journal.history.find(row => row.stage === s08.stageRunnerName);
    s08Event.evidence[0].sha256 = hash(path.join(root, s08.evidence[0]));
    write("build/stage_journal.json", journal);
    return {ok: true};
  }}});
  const outcome = supervisor.reconcileStaleBoundary({dir: path.join(root, "production/jobs/fixture"), job, before, policy: {}});
  assert.equal(outcome.result.autoReconciled, true);
  assert.equal(calls, 1);
  assert(resolve().stages.slice(0, 11).every(row => row.state === "COMPLETED_VALID"), "refresh restores the entire cascade without rerunning upstream or downstream producers");
  for (const [file, expected] of Object.entries(legacy)) assert.equal(hash(path.join(root, file)), expected, "legacy downstream bytes stay unchanged");
  const updatedJob = JSON.parse(fs.readFileSync(path.join(root, "production/jobs/fixture/job.json"), "utf8"));
  assert.equal(supervisor.staleReconciliationAlreadyUsed({episode, stage: "S08", cause: "provider-preflight-refresh", fingerprint, job: updatedJob}), true);
  // The next stamp's expiry is a new cause instance, even in the same episode and stage.
  write("build/media_preflight_pass.json", stamp(now - 500));
  const later = {...s08, ...resolve().firstRequired};
  const laterFingerprint = staleReconciliationFingerprint({root, episode, stage: later, cause: "provider-preflight-refresh"});
  assert.notEqual(laterFingerprint, fingerprint);
  assert.equal(supervisor.staleReconciliationAlreadyUsed({episode, stage: "S08", cause: "provider-preflight-refresh", fingerprint: laterFingerprint, job: updatedJob}), false);
  assert.equal(supervisor.reconcileStaleBoundary({dir: path.join(root, "production/jobs/fixture"), job: updatedJob, before: later, policy: {}}).result.autoReconciled, true);
  assert.equal(calls, 2);
  assert.equal(staleReconciliationFingerprint({root, episode, stage: before, cause: "provider-preflight-refresh"}), staleReconciliationFingerprint({root, episode, stage: before, cause: "provider-preflight-refresh"}), "polling alone cannot change an evidence fingerprint");

  const preAudit = snapshot();
  const report = buildResumeAudit({root, episode, env: {}, imageAvailability: {"agent-space-api": false, "codex-in-house": false}});
  assert.equal(report.stages.length, map.stages.length);
  const transmission = report.gates.find(row => row.id === "media-transmission");
  assert.equal(transmission.decision, "STOP");
  assert.match(transmission.missingAuthority, /purpose=candidate-review/);
  assert.equal(report.gates.find(row => row.id === "provider-budget").status, "READY");
  assert.equal(report.gates.find(row => row.id === "ai33-credits").humanInput, true);
  assert.equal(report.gates.find(row => row.id === "image-routes").humanInput, true);
  assert.equal(report.exitCode, 1);
  assert.match(formatResumeAudit(report), /GATE S15 media-transmission MISSING STOP/);
  assert.deepEqual(snapshot(), preAudit, "audit makes no filesystem changes, including spend locks");
  const cli = spawnSync(process.execPath, [path.join(repo, "build/tools/resume_audit.mjs"), "--json"], {cwd: root, encoding: "utf8", windowsHide: true});
  assert.equal(cli.status, 1);
  assert.equal(JSON.parse(cli.stdout).episode, episode);
  assert.deepEqual(snapshot(), preAudit, "CLI audit is also read-only");
  write("build/analytics/llm_spend.jsonl", `${JSON.stringify({episode, priced: true, costUsd: 1000000})}\n`);
  assert.equal(buildResumeAudit({root, env: {AI33_API_KEY: "fixture"}, imageAvailability: {"agent-space-api": true}}).gates.find(row => row.id === "provider-budget").humanInput, true);
  const credits = buildResumeAudit({root, env: {AI33_API_KEY: "fixture"}, imageAvailability: {"agent-space-api": true}}).gates.find(row => row.id === "ai33-credits");
  assert.equal(credits.status, "UNKNOWN", "an API key never proves a credit balance");
  const repairJob = {...job, state: {status: "blocked-engine-defect-repair-pending", failure: {stage: "S12", repairId: "fixture-repair", repairFingerprint: "f".repeat(64)}, deferredWorker: {nextEligibleAt: new Date(now + 300000).toISOString()}, blockedExternal: {nextProbeAt: new Date(now + 300000).toISOString()}}};
  write("production/jobs/fixture/job.json", repairJob);
  const queue = {repairId: "fixture-repair", status: "pending", engineTreeHash: "a".repeat(64), failureFingerprint: "f".repeat(64), retry: {attempted: false}};
  write("build/runtime/repair_queue/fixture-repair.json", queue);
  const releaseSupervisor = new AutopilotSupervisor({root, candidateEngineRoot: root, candidateEngineTreeHash: "b".repeat(64)});
  assert.equal(releaseSupervisor.isClaimable(path.join(root, "production/jobs/fixture"), {}), true, "new adoption re-admits repair immediately despite an old five-minute cooldown");
  releaseSupervisor.candidateEngineTreeHash = queue.engineTreeHash;
  assert.equal(releaseSupervisor.isClaimable(path.join(root, "production/jobs/fixture"), {}), false, "unchanged engine still waits");
  releaseSupervisor.candidateEngineTreeHash = "b".repeat(64);
  write("build/runtime/repair_queue/fixture-repair.json", {...queue, retry: {attempted: true}});
  assert.equal(releaseSupervisor.isClaimable(path.join(root, "production/jobs/fixture"), {}), false, "adoption does not repeat a consumed repair");
  write("production/jobs/fixture/job.json", job);
  write("build/analytics/llm_spend.jsonl", "partial");
  assert.equal(buildResumeAudit({root, env: {}}).gates.find(row => row.id === "provider-budget").status, "INVALID");

  // S12 is allowed to finish while the independent owned-library review is still pending.
  write("build/S12.json", {candidateBatch: "current"});
  const outOfOrderJournal = {schemaVersion: 1, active: {}, history: journal.history.filter(event => event.stage !== "S11")};
  outOfOrderJournal.history = outOfOrderJournal.history.filter(event => event.stage !== "S12");
  outOfOrderJournal.history.push({event: "completed", stage: "S12", episode, updatedAt: new Date(now).toISOString(), evidence: [{path: "build/S12.json", exists: true, sha256: hash(path.join(root, "build/S12.json"))}]});
  write("build/stage_journal.json", outOfOrderJournal);
  const outOfOrderAudit = buildResumeAudit({root, episode, env: {}, imageAvailability: {"agent-space-api": false, "codex-in-house": false}});
  assert.equal(outOfOrderAudit.firstRequired, "S11", "resume audit keeps the ordered recovery frontier at unfinished S11");
  assert.equal(outOfOrderAudit.stages.find(row => row.stage === "S12").state, "COMPLETED_VALID", "S12 completion remains current without S11 evidence");
  assert.equal(outOfOrderAudit.stages.find(row => row.stage === "S12").decision, "REUSE", "resume audit reuses the independent S12 batch");

  let listener, wakes = 0, unsubscribed = false;
  const close = createAdoptionWakeup({root, wake: () => {wakes++;}, watchFile: (_file, options, callback) => {assert(options.interval < 1000); listener = callback;}, unwatchFile: () => {unsubscribed = true;}});
  write("build/runtime/engine_release_adoption.json", {engineTreeHash: "a".repeat(64)});
  listener(); listener();
  assert.equal(wakes, 1, "one adoption interrupts the slow poll once");
  write("build/runtime/engine_release_adoption.json", {engineTreeHash: "b".repeat(64)});
  listener(); assert.equal(wakes, 2); close(); assert(unsubscribed);
  const order = [];
  const progressed = runWatcherPass({supervisor: {root}, run: () => {order.push("readmit"); return {status: "progressed"};}, repair: () => {throw new Error("adopted repair must be re-admitted before another lane");}});
  assert.deepEqual(order, ["readmit"]);
  assert.equal(watchDelayFor(progressed), 0);
  let pass = 0;
  assert.equal(runWatcherPass({supervisor: {root}, run: () => ({status: ++pass === 1 ? "blocked-engine-defect-repair-pending" : "progressed"}), repair: () => ({status: "shipped"})}).status, "progressed");
  const saved = recordWatcherResumeAudit(root, {audit: () => report, log: () => {}});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "build/runtime/resume_audit.json"), "utf8")), saved);
  runEngineOnly(repo, "ship audit", () => {
    const ship = fs.readFileSync(path.join(repo, "plan/tools/ship_release.sh"), "utf8");
    assert.match(ship, /npm\.cmd run resume:audit[\s\S]*\|\| say/);
    assert(ship.indexOf("npm.cmd run resume:audit") > ship.indexOf("--adopt-release"));
  });
  console.log("test_resume_anytime: PASS (cascade, recurring TTL, read-only audit, all upcoming gates, adoption wake-up)");
} finally {
  removeTempDirSafe(root);
}
