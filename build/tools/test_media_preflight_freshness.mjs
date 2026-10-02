#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, classifyPackageFailure, packageFailure, workflowRetryCauseForStage} from "./lib/autopilot_supervisor.mjs";
import {loadFailurePolicy, resolveFailureClassification} from "./lib/failure_policy.mjs";
import {RecoveryState, resolveRecovery} from "./lib/recovery_resolver.mjs";
import {inspectMediaPreflightFreshness} from "./lib/media_preflight_freshness.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-preflight-freshness-"));
const fixtureEpisode = ["EP", "742"].join("");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (relative, value) => {
  const file = path.resolve(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const registryPath = write("build/config/provider_registry.json", {schemaVersion: 2, providers: []});
const contractsPath = write("build/config/provider_contracts.json", {schemaVersion: 1, providers: {}});
const docsPath = write("build/config/provider_docs_audit.json", {schemaVersion: 1, providers: []});
const hash = file => sha(fs.readFileSync(file));
const stampPath = "build/media_preflight_pass.json";
const nowMs = Date.now();
const stamp = (overrides = {}) => ({
  schemaVersion: 4,
  status: "PASS",
  episode: fixtureEpisode,
  at: new Date(nowMs - 60_000).toISOString(),
  expiresAt: new Date(nowMs + 4 * 60 * 60_000).toISOString(),
  registrySha256: hash(registryPath),
  contractsSha256: hash(contractsPath),
  providerDocsAuditSha256: hash(docsPath),
  coverageVerified: true,
  coverageMode: "acquisition-window",
  essentialIds: ["pexels"],
  providers: [{id: "pexels", liveProbe: true, status: "pass"}],
  degraded: [],
  ...overrides,
});
const s08 = {
  id: "S08", name: "media-provider-preflight", stageRunnerName: "media-provider-preflight-s08",
  journalNames: ["media-provider-preflight-s08"], evidence: [stampPath], requires: [],
  recoveryValidator: "media-provider-preflight-current-v1",
  persistentSupervisor: {workflow: [{id: "probe", kind: "provider-preflight", packageScript: "media:preflight:s08", args: []}]},
};
const s14 = {id: "S14", name: "review-artifact-materialization", stageRunnerName: "history-strips", evidence: [], requires: ["S08"]};
const s15 = {id: "S15", name: "media-review", stageRunnerName: "history-review", evidence: [], requires: ["S14"]};
const map = {stages: [s08, s14, s15]};
const productionMap = JSON.parse(fs.readFileSync(path.join(process.cwd(), "production/EXECUTION_MAP.json"), "utf8"));
assert.equal(productionMap.stages.find(stage => stage.id === "S08")?.recoveryValidator, "media-provider-preflight-current-v1", "the canonical map validates S08 freshness");
assert(productionMap.stages.find(stage => stage.id === "S12")?.requires?.includes("S08:fresh"), "S12 declares its fresh S08 prerequisite");
const journal = () => ({schemaVersion: 1, history: [{
  event: "completed", stage: s08.stageRunnerName, episode: fixtureEpisode, updatedAt: "2026-09-28T10:01:00.000Z",
  evidence: [{path: stampPath, exists: true, sha256: hash(path.join(root, stampPath))}],
}], active: {}});
const resolve = () => resolveRecovery({root, episode: fixtureEpisode, map, journal: journal(), gateState: {ok: true}});

try {
  write(stampPath, stamp());
  assert.equal(inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs}).ok, true, "current S08 provider stamp validates");
  // Regression (2026-10-02): the S08 producer records transiently unreachable non-essential providers
  // as "deferred"; the validator only accepted fail/skipped, so a fresh stamp read as stale forever.
  write(stampPath, stamp({degraded: [{id: "unsplash", liveProbe: false, status: "deferred", essential: false, code: "provider-deferred"}]}));
  assert.equal(inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs}).ok, true, "a deferred non-essential provider keeps the stamp valid");
  write(stampPath, stamp({degraded: [{id: "unsplash", liveProbe: false, status: "deferred", essential: true}]}));
  assert.equal(inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs}).ok, false, "an essential degraded provider still invalidates the stamp");
  write(stampPath, stamp());

  write(registryPath, {schemaVersion: 2, providers: [{id: "new-route", enabled: true}]});
  const registryStale = inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs});
  assert.equal(registryStale.ok, false);
  assert(registryStale.failures.includes("registrySha256"));
  const staleInvocationId = crypto.randomUUID();
  write(`build/runtime/media_preflight_failures/${staleInvocationId}.json`, {
    schemaVersion: 1, invocationId: staleInvocationId, classification: "provider-preflight-stale",
    fingerprint: registryStale.fingerprint, bindings: registryStale.failures,
  });
  const staleFailure = packageFailure({status: 77}, "history:candidates", {packageScript: "history:candidates"}, {root, invocationId: staleInvocationId});
  assert.equal(staleFailure.classification, "provider-preflight-stale", "the S12 supervisor boundary receives typed stale-preflight evidence");
  assert.equal(staleFailure.preflightFingerprint, registryStale.fingerprint);
  const staleRegistryBoundary = resolve().firstRequired;
  assert.equal(staleRegistryBoundary.id, "S08", "stale registry binding makes S08 the next required stage");
  assert.equal(staleRegistryBoundary.state, RecoveryState.COMPLETED_STALE);
  assert.equal(workflowRetryCauseForStage({}, staleRegistryBoundary)?.kind, "provider-preflight-refresh", "a stale completed S08 gets a fresh workflow generation");

  // A long episode may outlive the stamp without changing any provider configuration.
  write(registryPath, {schemaVersion: 2, providers: []});
  write(stampPath, stamp({expiresAt: new Date(nowMs - 30 * 60_000).toISOString()}));
  const expired = inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs});
  assert(expired.failures.includes("ttl"), "TTL expiry during a long episode makes S08 stale");
  assert.equal(resolve().firstRequired.id, "S08", "expired S08 is refreshed before S14 or S15 can run");

  // A bare S12 "exit 1" is only a guess at a stale preflight: with a current S08 stamp it must not force S08 stale
  // (an unrelated S12 crash parked Video 1 at unclassified human input, 2026-09-28).
  write(stampPath, stamp());
  write("production/jobs/legacy-guess/job.json", {jobId: "legacy-guess", episode: fixtureEpisode, revision: 1, state: {
    status: "failed-nonretryable", failure: {classification: "nonretryable", stage: "S12", message: "history:candidates exit: exit 1", recordedAt: new Date(nowMs).toISOString()},
  }});
  const refutedGuess = resolve().stages.find(row => row.id === "S08");
  assert.equal(refutedGuess.state, RecoveryState.COMPLETED_VALID, "a current S08 preflight refutes the legacy stale-preflight guess");
  write(stampPath, stamp({expiresAt: new Date(nowMs - 30 * 60_000).toISOString()}));
  assert.equal(resolve().stages.find(row => row.id === "S08").state, RecoveryState.COMPLETED_STALE, "an expired S08 preflight is still stale under the legacy S12 failure");
  fs.rmSync(path.join(root, "production"), {recursive: true, force: true});

  const failed = stamp({status: "FAIL", expiresAt: undefined, providers: [{id: "pexels", liveProbe: true, status: "fail"}]});
  delete failed.expiresAt;
  write(stampPath, failed);
  const providerDown = inspectMediaPreflightFreshness({root, episode: fixtureEpisode, nowMs});
  assert(providerDown.failures.includes("provider-fail"), "a genuine S08 provider FAIL retains its own signal");
  const policy = loadFailurePolicy(process.cwd());
  assert.equal(resolveFailureClassification("provider-preflight-stale", policy).recovery.maxAttemptsPerFingerprint, 1);
  const providerFailureId = crypto.randomUUID();
  write(`build/runtime/media_preflight_failures/${providerFailureId}.json`, {
    schemaVersion: 1, invocationId: providerFailureId, classification: "provider-retryable",
    fingerprint: "a".repeat(64), bindings: providerDown.failures,
  });
  const providerFailure = packageFailure({status: 75}, "history:candidates", {packageScript: "history:candidates"}, {root, invocationId: providerFailureId});
  assert.equal(providerFailure.classification, "provider-retryable", "a genuine provider FAIL keeps its provider outage classification");
  assert.equal(classifyPackageFailure({status: 77}, {packageScript: "history:candidates"}), "provider-preflight-stale");
  assert.equal(classifyPackageFailure({status: 1}, {kind: "provider-preflight", packageScript: "media:preflight:s08"}), "provider-retryable", "a genuine S08 FAIL remains retryable/deferred");
  assert.equal(resolveFailureClassification("provider-retryable", policy).class, "transient", "a genuine provider FAIL blocks consumers under the provider outage class");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}

const resumeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "media-preflight-resume-"));
const putResume = (relative, value) => {
  const file = path.join(resumeRoot, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const readResume = relative => JSON.parse(fs.readFileSync(path.join(resumeRoot, relative), "utf8"));
const resumeSha = file => sha(fs.readFileSync(file));

try {
  fs.mkdirSync(path.join(resumeRoot, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(resumeRoot, "build/schemas"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build/schemas/creative_author_policy.schema.json"), path.join(resumeRoot, "build/schemas/creative_author_policy.schema.json"));
  fs.copyFileSync(path.join(process.cwd(), "build/schemas/failure_policy.schema.json"), path.join(resumeRoot, "build/schemas/failure_policy.schema.json"));
  fs.copyFileSync(path.join(process.cwd(), "build/config/failure_policy.json"), path.join(resumeRoot, "build/config/failure_policy.json"));
  const creativeAuthor = {schemaVersion: 1, adapter: "llm-client", implementationAdapter: "llm-client", maxCallsPerEpisode: {"creative-storyboard-intent-draft": 1}, failClosed: true, cacheByInputHash: true};
  putResume("production/SUPERVISOR_POLICY.json", {schemaVersion: 1, productionMode: "codex-only", intakeRoot: "production/inbox", activeRoot: "production/jobs", completedRoot: "production/completed", retryLimit: 3, noProgressLimit: 2, leaseTimeoutSeconds: 30, costPolicy: "build/config/llm_routing.json", reasoning: {tier: "cheap", codexModel: "fixture-cheap-model", allowHeavyEscalation: false}, creativeAuthor});
  putResume("build/config/llm_routing.json", {ceilings: {productionCeiling: "cheap"}, creativeAuthorRouteAllowlist: ["claude-local/claude-opus-5-5", "agent-space/gpt-6-astra"], tasks: {"creative-storyboard-intent-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 4000}}});
  const providerConfig = {schemaVersion: 1, providers: {}};
  const providerFiles = {
    registry: putResume("build/config/provider_registry.json", {schemaVersion: 2, providers: []}),
    contracts: putResume("build/config/provider_contracts.json", providerConfig),
    docs: putResume("build/config/provider_docs_audit.json", {schemaVersion: 1, providers: []}),
  };
  const resumeEpisode = fixtureEpisode, jobId = "w155-video1", jobDir = path.join(resumeRoot, "production/jobs", jobId);
  putResume("production/EXECUTION_MAP.json", {
    phases: [{id: "P4", name: "media plan", steps: ["S08"]}, {id: "P5", name: "sourcing", steps: ["S12"]}],
    stages: [
      {id: "S08", name: "media-provider-preflight", stageRunnerName: "media-provider-preflight-s08", journalNames: ["media-provider-preflight-s08"], retryIdentity: "media-provider-preflight-s08", evidence: ["build/media_preflight_pass.json"], persistentSupervisor: {workflow: [{id: "probe-media-providers", kind: "provider-preflight", packageScript: "media:preflight:s08", args: []}]}},
      {id: "S12", name: "candidates", stageRunnerName: "history-candidates", retryIdentity: "history-candidates", requires: ["S08"], evidence: ["assets/history/_review/candidates.json"], persistentSupervisor: {workflow: [{id: "acquire-candidates", kind: "remote-producer", packageScript: "history:candidates", args: []}] }},
    ],
  });
  fs.mkdirSync(jobDir, {recursive: true});
  putResume(`production/jobs/${jobId}/n.mp3`, `audio-${jobId}`);
  putResume(`production/jobs/${jobId}/s.md`, "x".repeat(600));
  putResume("assets/history/_review/candidate_identity.json", {episode: resumeEpisode, flowId: "legacy-flow", batchHash: "legacy-candidate-batch"});
  putResume(`assets/history/_review/strips/${fixtureEpisode}/clip.webp`, "legacy-review-artifact-bytes");
  const legacyIdentityPath = path.join(resumeRoot, "assets/history/_review/candidate_identity.json"),
    legacyArtifactPath = path.join(resumeRoot, "assets/history/_review/strips", fixtureEpisode, "clip.webp"),
    legacyIdentitySha = resumeSha(legacyIdentityPath), legacyArtifactSha = resumeSha(legacyArtifactPath);
  putResume(`production/jobs/${jobId}/job.json`, {jobId, episode: resumeEpisode, inputs: {audio: "n.mp3", script: "s.md"}, state: {
    status: "failed-nonretryable", startupComplete: true, lastProgressStage: "S11",
    failure: {classification: "nonretryable", stage: "S12", message: "history:candidates exit: exit 1", recordedAt: "2026-09-28T08:00:00.000Z"},
  }});
  const writeCurrentStamp = () => {
    const preflightStamp = {
      schemaVersion: 4, status: "PASS", episode: resumeEpisode,
      at: new Date().toISOString(), expiresAt: new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
      registrySha256: resumeSha(providerFiles.registry), contractsSha256: resumeSha(providerFiles.contracts), providerDocsAuditSha256: resumeSha(providerFiles.docs),
      coverageVerified: true, coverageMode: "acquisition-window", essentialIds: ["pexels"],
      providers: [{id: "pexels", liveProbe: true, status: "pass"}], degraded: [],
    };
    putResume("build/media_preflight_pass.json", preflightStamp);
  };
  writeCurrentStamp();
  const oldStamp = readResume("build/media_preflight_pass.json");
  putResume("build/config/provider_registry.json", {schemaVersion: 2, providers: [{id: "released-route", enabled: true}]});
  assert.notEqual(oldStamp.registrySha256, resumeSha(providerFiles.registry), "fixture starts with a stale registry binding");

  const s08 = JSON.parse(JSON.stringify(readResume("production/EXECUTION_MAP.json").stages[0]));
  const s12 = JSON.parse(JSON.stringify(readResume("production/EXECUTION_MAP.json").stages[1]));
  let s08Refreshed = false, s12Finished = false;
  const calls = [];
  const executor = {
    startup: () => ({ok: true}),
    resolve: () => {
      if (!s08Refreshed) return {...s08, state: RecoveryState.COMPLETED_STALE, reason: "provider registry hash changed", validator: {ok: false, fingerprint: "f".repeat(64), failures: ["registrySha256"]}};
      return s12Finished ? null : {...s12, state: RecoveryState.NOT_STARTED};
    },
    runPackage: ({script}) => {
      calls.push(script);
      if (script === "media:preflight:s08") { writeCurrentStamp(); s08Refreshed = true; }
      if (script === "history:candidates") { s12Finished = true; putResume("assets/history/_review/candidates.json", {schemaVersion: 2, episode: resumeEpisode, items: {}}); }
      return {ok: true};
    },
  };
  const supervisor = new AutopilotSupervisor({root: resumeRoot, executor, reasoningAdapter: {run: () => ({ok: true})}, now: () => Date.now(), gitHead: "w155-test-head", getEngineTreeHash: () => "a".repeat(64)});
  const refreshed = supervisor.run();
  assert.equal(refreshed.status, "progressed", "legacy failed-nonretryable S12 is reopened for the canonical S08 refresh");
  assert.deepEqual(calls, ["media:preflight:s08"], "stale registry recovery runs S08 before any S12 candidate command");
  assert.equal(resumeSha(legacyIdentityPath), legacyIdentitySha, "S08 refresh preserves the legacy S12 candidate identity");
  assert.equal(resumeSha(legacyArtifactPath), legacyArtifactSha, "S08 refresh preserves legacy S14 review artifacts");
  assert.equal(readResume(`production/jobs/${jobId}/job.json`).state.providerPreflightRetry.status, "ready", "successful S08 refresh arms a fresh S12 workflow generation");
  const resumed = supervisor.run();
  assert.equal(resumed.status, "progressed", "Video 1's failed S12 resumes through the supervisor stage path");
  assert.deepEqual(calls, ["media:preflight:s08", "history:candidates"], "stale registry binding causes S08 then S12 in order");
  assert.equal(readResume(`production/jobs/${jobId}/job.json`).state.providerPreflightRetry, null, "successful S12 consumes the one-shot refresh marker");
} finally {
  fs.rmSync(resumeRoot, {recursive: true, force: true});
}

console.log("test_media_preflight_freshness: PASS (registry drift, mid-episode TTL expiry, and provider FAIL remain distinct)");
