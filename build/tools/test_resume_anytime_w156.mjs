import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, classifyStaleStage, loadStalenessReconciliation, staleReconciliationFingerprint} from "./lib/autopilot_supervisor.mjs";
import {resolveRecovery} from "./lib/recovery_resolver.mjs";
import {readStageJournal} from "./lib/stage_journal.mjs";
import {buildResumeAudit} from "./resume_audit.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "resume-anytime-w156-"));
const episode = ["EP", "756"].join("");
const put = (file, value) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
  return target;
};
const digest = file => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex");
try {
  for (const file of ["build/config/staleness_reconciliation.json", "build/config/standing_user_authorizations.json", "build/config/failure_policy.json", "build/schemas/failure_policy.schema.json"])
    put(file, fs.readFileSync(path.join(process.cwd(), file), "utf8"));
  const realMap = JSON.parse(fs.readFileSync("production/EXECUTION_MAP.json", "utf8"));
  const stages = realMap.stages.filter(stage => ["S08", "S09", "S10", "S11"].includes(stage.id)).map(stage => structuredClone(stage));
  stages[0].requires = [];
  for (const stage of stages.slice(1)) {
    stage.evidence = [`build/${stage.id}.json`];
    put(stage.evidence[0], {episode, producerIdentity: `legacy-${stage.id}`, content: "completed"});
  }
  const map = {stages};
  put("production/EXECUTION_MAP.json", map);
  for (const name of ["provider_registry", "provider_contracts", "provider_docs_audit"]) put(`build/config/${name}.json`, {});
  const stampFile = "build/media_preflight_pass.json";
  const stamp = (generation, expired) => ({schemaVersion: 4, episode, status: "PASS",
    at: new Date(Date.now() - 86_400_000 * (generation + 1)).toISOString(),
    expiresAt: new Date(Date.now() + (expired ? -86_400_000 * generation : 86_400_000)).toISOString(),
    registrySha256: digest("build/config/provider_registry.json"), contractsSha256: digest("build/config/provider_contracts.json"),
    providerDocsAuditSha256: digest("build/config/provider_docs_audit.json"), coverageVerified: true,
    essentialIds: ["fixture"], providers: [{id: "fixture", liveProbe: true, status: "pass"}], degraded: []});
  put(stampFile, stamp(1, true));
  const journal = {schemaVersion: 1, active: {}, history: stages.map((stage, index) => ({event: "completed", stage: stage.stageRunnerName || stage.name,
    episode, updatedAt: new Date(Date.now() - 3_600_000 + index * 1000).toISOString(),
    evidence: stage.evidence.map(file => ({path: file, exists: true, sha256: digest(file)}))}))};
  put("build/stage_journal.json", journal);
  const identities = stages.slice(1).map(stage => digest(stage.evidence[0]));
  const downstreamEvents = JSON.stringify(journal.history.slice(1));
  const resolve = () => resolveRecovery({root, episode, map, journal: readStageJournal(root)});
  const config = loadStalenessReconciliation(root);
  let resolved = resolve();
  assert.equal(resolved.firstRequired.id, "S08");
  for (const row of resolved.stages.slice(1)) {
    assert.equal(row.state, "COMPLETED_STALE");
    assert.equal(classifyStaleStage(row, config).class, "upstream-pending");
  }
  const job = {jobId: "resume-anytime", episode, state: {status: "claimed"}};
  const dir = path.join(root, "production/jobs/resume-anytime");
  put("production/jobs/resume-anytime/job.json", job);
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {runPackage: ({script}) => {
    assert.equal(script, "media:preflight:s08");
    calls++;
    put(stampFile, stamp(calls, false));
    return {ok: true};
  }}});
  const before = {...stages[0], ...resolved.stages[0]};
  const fingerprint = staleReconciliationFingerprint({root, episode, stage: before, cause: "provider-preflight-refresh"});
  assert.equal(supervisor.reconcileStaleBoundary({dir, job, before, policy: {}}).result.ok, true);
  resolved = resolve();
  assert(resolved.stages.every(row => row.state === "COMPLETED_VALID"), "S08 refresh must restore the completed downstream chain");
  assert.deepEqual(stages.slice(1).map(stage => digest(stage.evidence[0])), identities, "legacy content identities stay byte-identical");
  assert.equal(JSON.stringify(readStageJournal(root).history.filter(row => row.event === "completed").slice(1)), downstreamEvents, "legacy producer records stay byte-identical");
  assert(supervisor.staleReconciliationAlreadyUsed({episode, stage: "S08", cause: "provider-preflight-refresh", fingerprint, job: {}}), "journal survives a restart and suppresses the same stale instance");
  put(stampFile, stamp(2, true));
  const newBefore = {...stages[0], ...resolve().stages[0]};
  const newFingerprint = staleReconciliationFingerprint({root, episode, stage: newBefore, cause: "provider-preflight-refresh"});
  assert.notEqual(newFingerprint, fingerprint, "another expired provider stamp is a new cause instance");
  const currentJob = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8"));
  assert(!supervisor.staleReconciliationAlreadyUsed({episode, stage: "S08", cause: "provider-preflight-refresh", fingerprint: newFingerprint, job: currentJob}));
  assert.equal(supervisor.reconcileStaleBoundary({dir, job: currentJob, before: newBefore, policy: {}}).result.ok, true);
  assert.equal(calls, 2);
  assert(resolve().stages.every(row => row.state === "COMPLETED_VALID"));
  for (const row of ["S09", "S10", "S11", "S27"].map(id => ({id, state: "COMPLETED_STALE", reason: "required canonical stage S08 is not valid"})))
    assert.equal(classifyStaleStage(row, config).class, "upstream-pending", "legacy cascade reasons also classify without a human stop");
  assert.equal(classifyStaleStage({...before, staleCause: "media-provider-preflight-stale"}, config).class, "b", "legacy typed S08 refresh remains a bounded provider refresh");
  const terminalMap = {stages: [...stages, realMap.stages.find(stage => stage.id === "S12")]};
  put(stampFile, stamp(3, true));
  put("production/jobs/resume-anytime/job.json", {...job, state: {status: "failed-nonretryable", lastProgressStage: "S11",
    failure: {stage: "S12", classification: "nonretryable", message: "history:candidates exit: exit 1", recordedAt: new Date().toISOString()}}});
  const terminal = resolveRecovery({root, episode, map: terminalMap, journal: readStageJournal(root)});
  assert.equal(terminal.stages.find(row => row.id === "S12").event.projectionSource, "active-supervisor-job");
  assert.equal(terminal.firstRequired.id, "S08", "terminal consumer projection must not hide an expired prerequisite");
  put("production/jobs/resume-anytime/job.json", job);
  put(stampFile, stamp(3, false));
  for (const file of ["build/config/llm_routing.json", "production/SUPERVISOR_POLICY.json"])
    put(file, fs.readFileSync(file, "utf8"));
  const auditMap = {stages: [{id: "S01", recoveryExcluded: true}, ...stages,
    ...["S19", "S20", "S29"].map(id => ({id, name: id, evidence: [], unattended: {safe: true}}))]};
  put("production/EXECUTION_MAP.json", auditMap);
  put("build/music_plan.json", {episode, cues: [{mode: "silence"}]});
  put("build/sfx_generation_plan.json", {episode, cues: []});
  const auditJournal = readStageJournal(root);
  auditJournal.history.push({event: "failed", stage: "S29", episode, updatedAt: new Date().toISOString(), error: "provider error: fixture-supersecret"});
  put("build/stage_journal.json", auditJournal);
  const snapshot = () => Object.fromEntries(fs.readdirSync(root, {recursive: true}).filter(file => fs.statSync(path.join(root, file)).isFile()).map(file => [file, digest(file)]));
  const beforeAudit = snapshot();
  const report = buildResumeAudit({root, env: {API_KEY: "fixture-supersecret"}});
  assert.equal(report.stages.length, auditMap.stages.length, "audit includes supervisor-owned S01");
  assert.equal(report.stages[0].state, "SUPERVISOR_OWNED");
  assert(report.gates.filter(row => row.id === "ai33-credits").every(row => row.status === "NOT_REQUIRED"), "zero-generation audio plans need no paid audio credential");
  assert(!JSON.stringify(report).includes("fixture-supersecret"), "persistable audit excludes known secret values even in provider errors");
  assert.deepEqual(snapshot(), beforeAudit, "all audit readers remain read-only");
  console.log("test_resume_anytime_w156: PASS (cascade, repeated TTL, persisted fingerprint, legacy producer identities)");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
