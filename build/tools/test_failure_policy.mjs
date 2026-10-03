import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor, classifyPackageFailure, resolveReasoningModel} from "./lib/autopilot_supervisor.mjs";
import {collectAutopilotStatus} from "./autopilot_status.mjs";
import {REPAIR_QUEUE_ROOT, computeRepairFingerprint, markRepairRetry, readRepairQueue, validateRepairReport, writeAutomaticRepairOrder} from "./lib/automatic_repair.mjs";
import {auditFailurePolicySources, dependencyFingerprint, environmentFingerprint, loadFailurePolicy, resolveFailureClassification, transientRetryDelay, UnknownFailureClassificationError, validateFailurePolicy} from "./lib/failure_policy.mjs";
import {dispatchAutomaticRepair} from "./lib/auto_repair_dispatch.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w68-failure-policy-"));
const nowMs = 1780000000000;
const sourceRevision = "a".repeat(40);
const engineTreeHash = "b".repeat(64);
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const projectPolicy = loadFailurePolicy(projectRoot);
function sourceCode(source) {
  let output = "", quote = null, lineComment = false, blockComment = false, escaped = false;
  for (let index = 0; index < source.length; index++) {
    const character = source[index], next = source[index + 1];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      output += character === "\n" ? "\n" : " ";
      continue;
    }
    if (lineComment) {
      if (character === "\n") { lineComment = false; output += "\n"; }
      else output += " ";
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") { blockComment = false; output += "  "; index++; }
      else output += character === "\n" ? "\n" : " ";
      continue;
    }
    if (character === "/" && next === "/") { lineComment = true; output += "  "; index++; continue; }
    if (character === "/" && next === "*") { blockComment = true; output += "  "; index++; continue; }
    if (character === "\"" || character === "'" || character === "`") { quote = character; output += " "; continue; }
    output += character;
  }
  return output;
}
function git(root, ...args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.error || result.status !== 0) throw new Error(`fixture git ${args.join(" ")} failed: ${result.error?.message || result.stderr || result.status}`);
  return String(result.stdout || "").trim();
}
function commit(root, message) { git(root, "add", "-A"); git(root, "commit", "-m", message); return git(root, "rev-parse", "HEAD"); }

function fixtureJob(name, episode = "EP901") {
  const dir = path.join(tempRoot, "fixtures", "jobs", name);
  fs.mkdirSync(dir, {recursive: true});
  return {dir, job: {jobId: `w68-${name}`, episode, state: {}}};
}

function supervisor() {
  return new AutopilotSupervisor({root: tempRoot, executor: {}, now: () => nowMs, random: () => 0, gitHead: sourceRevision, getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision});
}

function report(overrides = {}) {
  return {
    sourceRevision,
    requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna",
    requestedEffort: "high", returnedEffort: "high", protocol: "codex-subscription", authorityMode: "opus-fallback",
    requestId: null, responseId: null, completionStatus: "completed",
    changedPaths: ["build/tools/fixture_engine.mjs"], tests: ["fixture test passed"],
    evidenceHashes: {test: "c".repeat(64)}, unresolvedBlockers: [], nextPermittedAction: "await-engine-release-adoption",
    usage: {status: "available", inputTokens: 100, outputTokens: 80}, maxOutputTokens: 6000,
    reservedHeadroomPercent: 35, outputCeiling: {complete: true, truncated: false, finishReason: "stop"},
    ...overrides,
  };
}

function classificationSourceInventory(root, exclusions) {
  const walk = directory => fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolute) : [absolute];
  });
  const excluded = new Set(exclusions.map(row => row.path));
  const sourceRoots = ["build/tools", "production"];
  runEngineOnly(root, "test_failure_policy.mjs director tooling classification inventory", () => sourceRoots.push("plan/tools/"));
  return sourceRoots.flatMap(relative => walk(path.join(root, relative)))
    .filter(file => /\.(?:mjs|js|json)$/i.test(file))
    .filter(file => !/(?:^|[\\/])test[^\\/]*\.(?:mjs|js)$/i.test(file))
    .filter(file => !excluded.has(path.relative(root, file).replaceAll("\\", "/")))
    .filter(file => {
      const source = fs.readFileSync(file, "utf8"), code = sourceCode(source);
      return /classification|failureClass|errorClass/.test(source) || /\bstop\s*\(/.test(code) || /(?<![\w.$])failure\s*\(/.test(code);
    })
    .map(file => path.relative(root, file).replaceAll("\\", "/")).sort();
}

try {
  fs.mkdirSync(path.join(tempRoot, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(tempRoot, "build/schemas"), {recursive: true});
  fs.mkdirSync(path.join(tempRoot, "production"), {recursive: true});
  writeJson(path.join(tempRoot, "build/config/failure_policy.json"), projectPolicy);
  fs.copyFileSync(path.join(projectRoot, "build/schemas/failure_policy.schema.json"), path.join(tempRoot, "build/schemas/failure_policy.schema.json"));
  fs.copyFileSync(path.join(projectRoot, "production/SUPERVISOR_POLICY.json"), path.join(tempRoot, "production/SUPERVISOR_POLICY.json"));
  writeJson(path.join(tempRoot, "production/EXECUTION_MAP.json"), {stages: [{id: "S01", script: "fixture:stage", inputs: ["build/config/stage_input.json"]}, {id: "S21", script: "fixture:creative", inputs: []}]});
  writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 1});
  writeJson(path.join(tempRoot, "build/stage_journal.json"), {schemaVersion: 1, history: []});
  validateFailurePolicy(projectPolicy);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tempRoot, "build/schemas/failure_policy.schema.json"), "utf8")).properties.schemaVersion.const, 1);
  assert.deepEqual(projectPolicy.auditSources, classificationSourceInventory(projectRoot, projectPolicy.auditExclusions), "every runtime classification emitter is inventoried; exclusions are documented consumers/diagnostic enums");
  const executionMap = JSON.parse(fs.readFileSync(path.join(projectRoot, "production/EXECUTION_MAP.json"), "utf8"));
  const configuredCreativeTasks = Object.fromEntries(executionMap.stages.flatMap(stage =>
    [...(stage.persistentSupervisor?.workflow || []), ...(stage.outerSupervisor?.workflow || [])]
      .filter(step => step.owner === "creative-author" && step.creativeAuthorTask)
      .map(step => [stage.id, step.creativeAuthorTask])));
  assert.deepEqual(projectPolicy.classes["creative-quality"].taskByStage, configuredCreativeTasks, "W62 mapping names only execution-map-declared creative-author tasks");
  const s06 = executionMap.stages.find(stage => stage.id === "S06");
  const s06AuthorSteps = s06.persistentSupervisor.workflow.filter(step => step.kind === "author");
  const reasoningPolicy = JSON.parse(fs.readFileSync(path.join(projectRoot, "production/SUPERVISOR_POLICY.json"), "utf8"));
  const implementationModel = resolveReasoningModel(projectRoot, reasoningPolicy);
  assert.equal(s06AuthorSteps.length, 3, "S06 declares the query, live evidence, and script author workers");
  for (const step of s06AuthorSteps) {
    assert.equal(step.owner, "implementation-lane", `${step.id} is implementation work, not a W62 creative decision`);
    assert.equal(step.creativeAuthorTask, undefined, `${step.id} cannot route to Opus creative authoring`);
    assert.deepEqual(step.implementationRoute, {adapter: implementationModel.adapter, model: implementationModel.model}, `${step.id} binds to the configured Codex subscription route`);
  }

  const auditPolicy = {...projectPolicy, auditSources: ["fixtures/emitter.mjs"]};
  const emitterPath = path.join(tempRoot, "fixtures/emitter.mjs");
  fs.mkdirSync(path.dirname(emitterPath), {recursive: true});
  fs.writeFileSync(emitterPath, 'export const result = { classification: failed ? "provider-retryable" : "engineering-repair-required" };\nstop("provider-retryable", "retry");\nfailure("fixture", "identity", "engineering-repair-required");\n');
  const audited = auditFailurePolicySources({root: tempRoot, policy: auditPolicy});
  assert.deepEqual(audited.map(row => row.classification), ["engineering-repair-required", "provider-retryable"]);
  fs.writeFileSync(emitterPath, 'export const result = { classification: "unlisted-fixture-failure" };\n');
  assert.throws(() => auditFailurePolicySources({root: tempRoot, policy: auditPolicy}), /missing emitted classifications/);
  fs.writeFileSync(emitterPath, 'stop("unlisted-stop-failure", "retry");\n');
  assert.throws(() => auditFailurePolicySources({root: tempRoot, policy: auditPolicy}), /unlisted-stop-failure.*fixtures\/emitter\.mjs/);
  fs.writeFileSync(emitterPath, 'failure("fixture", "identity", "unlisted-failure-helper-output");\n');
  assert.throws(() => auditFailurePolicySources({root: tempRoot, policy: auditPolicy}), /unlisted-failure-helper-output.*fixtures\/emitter\.mjs/);
  const auditedClassifications = new Set(auditFailurePolicySources({root: projectRoot, policy: projectPolicy}).map(row => row.classification));
  assert.ok(auditedClassifications.size >= 85, "every inventoried emitted classification literal is mapped");
  for (const classification of ["stale-reconciliation-repeat", "stale-reconciliation-human-input", "stale-reconciliation-unknown-class", "stale-reconciliation-provider-budget", "stale-reconciliation-unsafe-rebuild", "stale-reconciliation-no-producer", "stale-reconciliation-unsafe-step", "stale-reconciliation-executor-unavailable", "stale-reconciliation-journal-failed", "LOCAL_VISION_OPERATION_FAILED"]) {
    assert.ok(auditedClassifications.has(classification), `emitted classification ${classification} is included in the live source audit`);
  }

  assert.equal(resolveFailureClassification("rate-limited", projectPolicy).class, "transient");
  assert.equal(resolveFailureClassification("engine-not-ready", projectPolicy).class, "infrastructure");
  assert.equal(resolveFailureClassification("episode-repairable", projectPolicy).class, "input-config");
  assert.equal(resolveFailureClassification("stale-reconciliation-provider-budget", projectPolicy).class, "input-config", "paid stale work without authorization waits for changed stage inputs");
  assert.equal(resolveFailureClassification("unresolved-evidence", projectPolicy).class, "input-config", "unresolved factual evidence stops S06 and reopens only after a bound input changes");
  assert.equal(resolveFailureClassification("engineering-repair-required", projectPolicy).class, "engine-defect");
  assert.equal(resolveFailureClassification("tool-crash", projectPolicy).class, "engine-defect");
  assert.equal(resolveFailureClassification("content-rejected", projectPolicy).class, "creative-quality");
  assert.equal(resolveFailureClassification("rights-failure", projectPolicy).class, "policy-rights");
  assert.equal(resolveFailureClassification("interrupted", projectPolicy).class, "control-flow");
  assert.equal(classifyPackageFailure({status: 139}, {packageScript: "fixture:crash"}), "tool-crash");
  assert.equal(resolveFailureClassification("s12-harvest-unsettled", projectPolicy).class, "transient", "an unsettled S12 harvest uses the configured transient retry policy");
  assert.equal(classifyPackageFailure({status: 13}, {packageScript: "history:candidates"}), "s12-harvest-unsettled");
  assert.equal(classifyPackageFailure({status: 13}, {packageScript: "fixture:failed"}), "nonretryable", "exit 13 remains terminal outside S12 harvesting");
  assert.equal(classifyPackageFailure({status: 1}, {packageScript: "fixture:failed"}), "nonretryable", "ordinary nonzero exits do not auto-repair without crash evidence");
  assert.equal(classifyPackageFailure({status: 1, stdout: "FAILURE_CLASSIFICATION=rights-failure"}, {kind: "deterministic-review-verifier"}), "rights-failure", "verifier rights classifications survive package-exit mapping");
  assert.equal(classifyPackageFailure({status: 1, classification: "content-rejected"}, {kind: "deterministic-review-verifier"}), "content-rejected", "canonical verifier quality classifications survive package-exit mapping");
  assert.equal(classifyPackageFailure({status: 1}, {kind: "deterministic-review-verifier"}), "nonretryable", "untyped verifier exits cannot become input-config retries");
  assert.equal(projectPolicy.classes["control-flow"].maxRetriesPerStageEpisode, 1, "generic input-change retries declare a finite per-stage ceiling");
  assert.throws(() => resolveFailureClassification("unlisted-fixture-failure", projectPolicy), UnknownFailureClassificationError);
  assert.equal(transientRetryDelay({policy: projectPolicy.classes.transient, attempt: 1, random: () => 0}), 24000);
  assert.equal(transientRetryDelay({policy: projectPolicy.classes.transient, attempt: 99, random: () => 1}), projectPolicy.classes.transient.maxMs);

  writeJson(path.join(tempRoot, "build/config/disk_budget.json"), {revision: 1});
  writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "degraded", updatedAt: "2026-01-01T00:00:00.000Z"});
  const beforeProviderTimestamp = dependencyFingerprint({root: tempRoot, policy: projectPolicy}).sha256;
  writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "degraded", updatedAt: "2026-01-02T00:00:00.000Z"});
  assert.equal(dependencyFingerprint({root: tempRoot, policy: projectPolicy}).sha256, beforeProviderTimestamp, "provider dependency identity ignores timestamp-only diagnostics");
  writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "available", updatedAt: "2026-01-02T00:00:00.000Z"});
  assert.notEqual(dependencyFingerprint({root: tempRoot, policy: projectPolicy}).sha256, beforeProviderTimestamp, "provider dependency identity changes when the actual health state changes");
  const beforeEnvironment = environmentFingerprint({root: tempRoot, policy: projectPolicy}).sha256;
  writeJson(path.join(tempRoot, "build/config/disk_budget.json"), {revision: 2});
  assert.notEqual(environmentFingerprint({root: tempRoot, policy: projectPolicy}).sha256, beforeEnvironment, "environment blocker releases only after configured fingerprint changes");

  const core = supervisor();
  {
    const {dir, job} = fixtureJob("infrastructure-resume");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "engine-not-ready", stage: "S01", message: "fixture engine readiness dependency"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/provider_registry.json"), {revision: 1});
    core.resumeEnvironmentBlockedFailure({dir, job});
    assert.equal(readJson(path.join(dir, "job.json")).state.status, "claimed", "infrastructure failure resumes only after its environment fingerprint changes");
  }

  const classCases = [
    ["provider-retryable", "transient", "claimed", "S01"],
    ["engine-not-ready", "infrastructure", "blocked-infrastructure", null],
    ["episode-repairable", "input-config", "failed-nonretryable", null],
    ["tool-crash", "engine-defect", "blocked-engine-defect-repair-pending", "S01"],
    ["content-rejected", "creative-quality", "blocked-creative-author-decision", "S21"],
    ["transmission-authorization-required", "policy-rights", "blocked-human-review", null],
    ["interrupted", "control-flow", "claimed", null],
  ];
  for (const [classification, failureClass, status, stage] of classCases) {
    const {dir, job} = fixtureJob(`class-${failureClass}`);
    core.persist(dir, job, {status: failureClass === "control-flow" ? "claimed" : "failed-nonretryable", failure: {classification, ...(stage ? {stage} : {}), message: `fixture ${classification}`} });
    const persisted = readJson(path.join(dir, "job.json"));
    assert.equal(persisted.state.failureDisposition.class, failureClass, `${classification} maps to ${failureClass}`);
    assert.equal(persisted.state.status, status, `${classification} follows its class action`);
  }
  {
    const {dir, job} = fixtureJob("creative-round-bound");
    for (let round = 1; round <= projectPolicy.classes["creative-quality"].maxRounds + 1; round++) {
      core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "content-rejected", stage: "S21", message: `fixture creative verdict round ${round}`} });
      Object.assign(job, readJson(path.join(dir, "job.json")));
      if (round <= projectPolicy.classes["creative-quality"].maxRounds) {
        assert.equal(job.state.failureDisposition.creativeAuthorDecision.round, round);
        job.state.failureDisposition.creativeAuthorDecision.status = "authored-awaiting-stage-validation";
      }
    }
    assert.equal(job.state.status, "blocked-human-review", "creative authoring stops at the W62 round limit");
    assert.equal(job.state.failureDisposition.humanRequired, true);
  }
  {
    const {dir, job} = fixtureJob("video1-s06-implementation", "EP001");
    for (const [relative, value] of Object.entries({
      "scripts/EP001/script.md": "Video 1 fixture: Hoover Dam engineering history.",
      "scripts/EP001/narration.txt": "A fixture narration for S06 routing only.",
      "scripts/EP001/beats.json": {beats: [{id: "video1-beat-01"}]},
      "scripts/EP001/sources.json": {sources: [{id: "fixture-source-01"}]},
      "scripts/EP001/pronunciations.json": {items: []},
      "research/EP001/evidence_queries.json": {queries: [{id: "fixture-query-01"}]},
      "research/EP001/evidence_research.json": {results: [{queryId: "fixture-query-01", sourceId: "fixture-source-01"}]},
    })) {
      const file = path.join(tempRoot, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
    }
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "channel-standards-hard-fail", stage: "S06", message: "fixture standards hard fail"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    assert.equal(job.state.status, "failed-nonretryable", "S06 standards failure stays on the bounded input-change path, not human-only W62");
    assert.equal(job.state.failureDisposition.class, "input-config", "S06 authored evidence/package failures use the input fingerprint contract");
    assert.equal(job.state.failureDisposition.humanRequired, false, "Video-1-shaped S06 evidence authoring is not human-blocked");
  }
  {
    const {dir, job} = fixtureJob("input-change-retry");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: "fixture input-dependent failure"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 2});
    const first = core.reopenInputChangedFailure({dir, job});
    assert.ok(first, "W65 input/config class retries after a changed stage-input fingerprint");
    Object.assign(job, readJson(path.join(dir, "job.json")));
    assert.equal(job.state.inputChangeRetryCounts.S01, 1);
    const firstFingerprint = job.state.inputChangeRetryHistory.find(row => row.stage === "S01").to;
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: "same fixture failure after its one retry"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 3});
    const second = core.reopenInputChangedFailure({dir, job});
    assert.ok(second, "input/config class admits a never-tried fingerprint after the ordinary retry budget is spent");
    assert.notEqual(second.fingerprint, firstFingerprint, "the post-budget retry uses a distinct stage fingerprint");
    Object.assign(job, readJson(path.join(dir, "job.json")));
    assert.equal(job.state.inputChangeRetryCounts.S01, 2);
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: "second distinct input retry failed"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 2});
    assert.equal(core.reopenInputChangedFailure({dir, job}), null, "an already-tried input/config fingerprint stays terminal even after a later input change");
  }
  {
    const {dir, job} = fixtureJob("input-change-retry-cap");
    for (let revision = 1; revision <= 6; revision++) {
      core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: `fixture input failure before revision ${revision}`}});
      Object.assign(job, readJson(path.join(dir, "job.json")));
      writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision});
      assert.ok(core.reopenInputChangedFailure({dir, job}), `distinct input fingerprint ${revision} is admitted`);
      Object.assign(job, readJson(path.join(dir, "job.json")));
    }
    assert.equal(job.state.inputChangeRetryHistory.filter(row => row.stage === "S01").length, 6, "the stage retains exactly six distinct retry fingerprints");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: "six distinct retries exhausted"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 7});
    assert.equal(core.reopenInputChangedFailure({dir, job}), null, "the seventh distinct input fingerprint is capped");
  }
  {
    const {dir, job} = fixtureJob("generic-input-change-retry");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "nonretryable", stage: "S01", message: "fixture generic stage failure"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 4});
    assert.ok(core.reopenInputChangedFailure({dir, job}), "a changed declared input admits one generic retry");
    Object.assign(job, readJson(path.join(dir, "job.json")));
    const firstFingerprint = job.state.inputChangeRetryHistory.find(row => row.stage === "S01").to;
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "nonretryable", stage: "S01", message: "same generic failure after retry"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 5});
    const second = core.reopenInputChangedFailure({dir, job});
    assert.ok(second, "a never-tried fingerprint admits a generic stage-exit retry after budget exhaustion");
    assert.notEqual(second.fingerprint, firstFingerprint, "the generic retry uses a distinct stage fingerprint");
    Object.assign(job, readJson(path.join(dir, "job.json")));
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "nonretryable", stage: "S01", message: "generic retry after the second input failed"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 4});
    assert.equal(core.reopenInputChangedFailure({dir, job}), null, "an already-tried generic stage-exit fingerprint stays terminal");
  }
  {
    const fixture = fixtureJob("transient-circuit");
    for (let attempt = 0; attempt < projectPolicy.classes.transient.maxAttempts; attempt++) {
      core.persist(fixture.dir, fixture.job, {status: "failed-nonretryable", failure: {classification: "provider-retryable", message: "same provider outage"}});
      Object.assign(fixture.job, readJson(path.join(fixture.dir, "job.json")));
    }
    assert.equal(fixture.job.state.status, "blocked-transient-circuit");
    assert.equal(fixture.job.state.failureDisposition.attempt, projectPolicy.classes.transient.maxAttempts);
    fixture.job.state.failureDisposition.nextEligibleAt = new Date(nowMs - 1).toISOString();
    writeJson(path.join(fixture.dir, "job.json"), fixture.job);
    assert.equal(core.parkClassDisposition({dir: fixture.dir, job: fixture.job}), null, "one half-open probe is admitted after the circuit cooldown");
    Object.assign(fixture.job, readJson(path.join(fixture.dir, "job.json")));
    core.persist(fixture.dir, fixture.job, {status: "failed-nonretryable", failure: {classification: "provider-retryable", message: "same provider outage"}});
    Object.assign(fixture.job, readJson(path.join(fixture.dir, "job.json")));
    assert.equal(fixture.job.state.status, "blocked-transient-circuit");
    assert.equal(fixture.job.state.failureDisposition.nextEligibleAt, null, "an identical failed probe stops instead of looping forever");
    assert.equal(core.parkClassDisposition({dir: fixture.dir, job: fixture.job}).status, "blocked-transient-circuit");
    writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "available", updatedAt: "2026-01-03T00:00:00.000Z"});
    assert.equal(core.parkClassDisposition({dir: fixture.dir, job: fixture.job}).status, "blocked-transient-circuit", "timestamp-only provider updates cannot reopen a circuit");
    writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "degraded", updatedAt: "2026-01-03T00:00:00.000Z"});
    assert.equal(core.parkClassDisposition({dir: fixture.dir, job: fixture.job}), null, "a real dependency fingerprint change can reopen a probe within the finite ceiling");
    Object.assign(fixture.job, readJson(path.join(fixture.dir, "job.json")));
    core.persist(fixture.dir, fixture.job, {status: "failed-nonretryable", failure: {classification: "provider-retryable", message: "provider outage recurred"}});
    Object.assign(fixture.job, readJson(path.join(fixture.dir, "job.json")));
    writeJson(path.join(tempRoot, "build/runtime/provider_rate_limit_state.json"), {status: "available", updatedAt: "2026-01-04T00:00:00.000Z"});
    const exhausted = core.parkClassDisposition({dir: fixture.dir, job: fixture.job});
    assert.ok(exhausted?.status === "blocked-transient-circuit", JSON.stringify({result: exhausted, state: fixture.job.state, maxCircuitProbes: projectPolicy.classes.transient.maxCircuitProbes}));
    assert.match(exhausted.reason, /probe ceiling exhausted/, "real changes still cannot reopen past the configured probe ceiling");
  }
  {
    const {dir, job} = fixtureJob("unknown-class");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "unlisted-fixture-failure", message: "fail closed"}});
    const persisted = readJson(path.join(dir, "job.json"));
    assert.equal(persisted.state.status, "blocked-unknown-failure-classification");
    assert.equal(persisted.state.failureDisposition.unknownClassification, "unlisted-fixture-failure");
  }
  {
    const previousRelease = "d".repeat(64), adoptedRelease = "e".repeat(64), laterRelease = "f".repeat(64);
    const supervisorForRelease = engineTreeHash => new AutopilotSupervisor({
      root: tempRoot, executor: {}, now: () => nowMs, random: () => 0, gitHead: sourceRevision,
      getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision,
      candidateEngineRoot: path.join(tempRoot, "candidate-engine"), candidateEngineTreeHash: engineTreeHash,
    });
    const video1Job = {
      jobId: "titanic-works-v1-hoover-dam", episode: "EP900",
      state: {
        status: "blocked-unknown-failure-classification",
        failure: {classification: "stale-reconciliation-provider-budget", stage: "S12"},
        failureDisposition: {class: "unknown", action: "fail-closed", unknownClassification: "stale-reconciliation-provider-budget", reason: "unknown failure classification", humanRequired: true},
      },
    };
    const legacyJob = structuredClone(video1Job);
    const legacyDir = path.join(tempRoot, "video1-legacy-copy");
    const legacyFile = path.join(legacyDir, "job.json");
    writeJson(legacyFile, legacyJob);
    const firstAdoptedRelease = supervisorForRelease(previousRelease);
    assert.equal(firstAdoptedRelease.isClaimable(legacyDir, projectPolicy), true, "a pre-W141 block without a saved release gets one migration re-evaluation");
    assert.equal(firstAdoptedRelease.parkClassDisposition({dir: legacyDir, job: legacyJob}), null, "the legacy block enters the normal S12 stage route");
    assert.equal(readJson(legacyFile).state.status, "claimed");

    const fixtureDir = path.join(tempRoot, "video1-job-copy");
    const fixtureFile = path.join(fixtureDir, "job.json");
    writeJson(fixtureFile, {...video1Job, state: {...video1Job.state, failureDisposition: {...video1Job.state.failureDisposition, blockedEngineTreeHash: previousRelease}}});
    const blockedVideo1 = readJson(fixtureFile);
    assert.equal(supervisorForRelease(previousRelease).isClaimable(fixtureDir, projectPolicy), false, "Video 1 stays parked on the release that recorded its block");
    const nextReleaseSupervisor = supervisorForRelease(adoptedRelease);
    assert.equal(nextReleaseSupervisor.isClaimable(fixtureDir, projectPolicy), true, "Video 1 becomes claimable when a newer adopted release is probed");
    assert.equal(resolveFailureClassification(blockedVideo1.state.failure.classification, projectPolicy).class, "input-config", "the stale-provider-budget class resolves after registration");
    assert.equal(nextReleaseSupervisor.parkClassDisposition({dir: fixtureDir, job: blockedVideo1}), null, "the new release clears the old unknown disposition so S12 can re-run its normal resolution");
    const reopenedVideo1 = readJson(fixtureFile);
    assert.equal(reopenedVideo1.state.status, "claimed");
    assert.equal(reopenedVideo1.state.failure, null);
    assert.equal(reopenedVideo1.state.unknownFailureReevaluation.adoptedEngineTreeHash, adoptedRelease);

    const {dir, job} = fixtureJob("unknown-release-retry");
    job.state = {status: "blocked-unknown-failure-classification", lastProgressStage: "S12", failure: {classification: "unlisted-fixture-failure", stage: "S12"}, failureDisposition: {class: "unknown", unknownClassification: "unlisted-fixture-failure", blockedEngineTreeHash: previousRelease}};
    writeJson(path.join(dir, "job.json"), job);
    const retrySupervisor = supervisorForRelease(adoptedRelease);
    assert.equal(retrySupervisor.isClaimable(dir, projectPolicy), true, "one changed release admits one normal stage re-evaluation");
    assert.equal(retrySupervisor.parkClassDisposition({dir, job}), null, "the eligible claim reaches the stage instead of re-parking the saved unknown classification");
    let reloaded = readJson(path.join(dir, "job.json"));
    retrySupervisor.persist(dir, reloaded, {status: "failed-nonretryable", failure: {classification: "unlisted-fixture-failure", stage: "S12", message: "same unknown failure under the same release"}});
    reloaded = readJson(path.join(dir, "job.json"));
    assert.equal(reloaded.state.status, "blocked-unknown-failure-classification");
    assert.equal(reloaded.state.failureDisposition.blockedEngineTreeHash, adoptedRelease, "a repeated unknown block records the release that just ran");
    assert.equal(retrySupervisor.isClaimable(dir, projectPolicy), false, "the same adopted release cannot loop the blocked stage");
    assert.equal(supervisorForRelease(laterRelease).isClaimable(dir, projectPolicy), true, "a later adopted release grants the next single re-evaluation");
  }

  const engineFixture = fixtureJob("engine-defect");
  core.persist(engineFixture.dir, engineFixture.job, {status: "repair-required", failure: {classification: "engineering-repair-required", stage: "S01", message: "fixture contract regression"}});
  let storedJob = readJson(path.join(engineFixture.dir, "job.json"));
  assert.equal(storedJob.state.status, "blocked-engine-defect-repair-pending");
  const repairId = storedJob.state.failure.repairId;
  assert.ok(repairId);
  const queue = readRepairQueue(tempRoot).find(row => row.repairId === repairId);
  assert.equal(queue.status, "pending");
  const orderText = fs.readFileSync(path.join(tempRoot, queue.orderPath), "utf8");
  assert.match(orderText, /Failure evidence/);
  assert.match(orderText, /Stage inputs/);
  assert.match(orderText, /Log excerpt/);
  assert.match(orderText, /Reproduction command/);
  assert.match(orderText, /Source revision/);
  const secretFixture = 'diagnostic {"apiKey":"SECRET_JSON_API_7721","nested":{"access_token":"SECRET_JSON_TOKEN_8832"}}';
  const redactionOrder = writeAutomaticRepairOrder({root: tempRoot, job: engineFixture.job, stage: {id: "S02", script: "fixture:stage"}, failure: {classification: "engineering-repair-required", stage: "S02", message: secretFixture}, policy: projectPolicy, now: new Date("2026-09-25T12:00:00.000Z"), journal: {history: [{stage: "S02", status: "failed", summary: secretFixture}]}, getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision});
  const redactionText = fs.readFileSync(path.join(tempRoot, redactionOrder.orderPath), "utf8");
  assert.doesNotMatch(redactionText, /SECRET_JSON_(?:API_7721|TOKEN_8832)/, "JSON-shaped secrets are removed from repair evidence and diagnostics");
  const repairRoute = {maxOutputTokens: 6000, reasoningEffort: "high"};
  assert.equal(validateRepairReport(report(), repairRoute).ok, true);
  assert.equal(validateRepairReport(report(), {}).ok, false, "repair report validation requires an explicit effort and token ceiling");
  assert.equal(validateRepairReport(report({usage: {status: "available", inputTokens: 100, outputTokens: 6001}}), repairRoute).ok, false, "reported usage cannot exceed the declared output ceiling");
  assert.equal(validateRepairReport(report({outputCeiling: {complete: false, truncated: true, finishReason: "length"}}), repairRoute).ok, false);
  assert.equal(validateRepairReport(report({outputCeiling: {complete: false, truncated: true, finishReason: "max_output_tokens"}}), repairRoute).ok, false, "token-ceiling completion is rejected");

  const fingerprint = computeRepairFingerprint({job: engineFixture.job, stage: {id: "S01", script: "fixture:stage"}, failure: {classification: "engineering-repair-required", stage: "S01", message: "same issue", inputFingerprint: {files: {"input.json": {sha256: "1".repeat(64)}}}}, reproduction: {command: "fixture"}, logExcerpt: {excerpt: "first timestamp"}});
  const sameFingerprint = computeRepairFingerprint({job: engineFixture.job, stage: {id: "S01", script: "fixture:stage"}, failure: {classification: "engineering-repair-required", stage: "S01", message: "same issue", inputFingerprint: {files: {"input.json": {sha256: "1".repeat(64)}}}}, reproduction: {command: "fixture"}, logExcerpt: {excerpt: "later timestamp"}});
  assert.equal(fingerprint, sameFingerprint, "volatile log timestamps do not defeat identical-failure escalation");
  const stableFailure = {classification: "engineering-repair-required", stage: "S01", message: "duplicate issue"};
  const stableStage = {id: "S01", script: "fixture:stage"};
  const firstStable = writeAutomaticRepairOrder({root: tempRoot, job: engineFixture.job, stage: stableStage, failure: stableFailure, policy: projectPolicy, now: new Date(nowMs), getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision, journal: {history: []}});
  const duplicate = writeAutomaticRepairOrder({root: tempRoot, job: {...engineFixture.job, state: {automaticRepairs: [{stage: "S01", fingerprint: firstStable.fingerprint}]}}, stage: stableStage, failure: stableFailure, policy: projectPolicy, now: new Date(nowMs), getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision, journal: {history: [{stage: "S01", updatedAt: "later"}]}});
  assert.equal(duplicate.humanRequired, true, "repeated identical repair fingerprints escalate immediately");
  const bounded = writeAutomaticRepairOrder({root: tempRoot, job: {...engineFixture.job, state: {automaticRepairs: [{stage: "S01", fingerprint: "1"}, {stage: "S01", fingerprint: "2"}]}}, stage: {id: "S01"}, failure: {classification: "engineering-repair-required", stage: "S01", message: "third distinct issue"}, policy: projectPolicy, now: new Date(nowMs), getEngineTreeHash: () => engineTreeHash, getSourceRevision: () => sourceRevision, journal: {history: []}});
  assert.equal(bounded.humanRequired, true, "per-stage repair bound escalates to human");

  runEngineOnly(projectRoot, "test_failure_policy.mjs automatic repair lane integration", () => {
  const dispatchRoot = path.join(tempRoot, "repair-dispatch-repo");
  fs.mkdirSync(path.join(dispatchRoot, ".codex"), {recursive: true});
  fs.mkdirSync(path.join(dispatchRoot, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(dispatchRoot, "build/tools/lib"), {recursive: true});
  fs.mkdirSync(path.join(dispatchRoot, "plan/tools"), {recursive: true});
  fs.mkdirSync(path.join(dispatchRoot, "plan/orders/auto"), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "build/config/worker_orchestration.json"), path.join(dispatchRoot, "build/config/worker_orchestration.json"));
  fs.copyFileSync(path.join(projectRoot, "build/config/llm_routing.json"), path.join(dispatchRoot, "build/config/llm_routing.json"));
  fs.copyFileSync(path.join(projectRoot, "plan/tools/lane.sh"), path.join(dispatchRoot, "plan/tools/lane.sh"));
  fs.copyFileSync(path.join(projectRoot, "build/config/engine_tree_policy.json"), path.join(dispatchRoot, "build/config/engine_tree_policy.json"));
  fs.writeFileSync(path.join(dispatchRoot, "build/tools/fixture_engine.mjs"), "export const value = 1;\n");
  fs.writeFileSync(path.join(dispatchRoot, "build/tools/lib/automatic_repair.mjs"), "export const protectedFixture = 1;\n");
  fs.writeFileSync(path.join(dispatchRoot, "plan/orders/auto/fixture.md"), "fixture order\n");
  fs.writeFileSync(path.join(dispatchRoot, ".gitignore"), "/build/runtime/\n");
  writeJson(path.join(dispatchRoot, ".codex/control-packet.json"), {current_revision_sha: "0".repeat(40), authority_mode: {mode: "opus-fallback"}, work_orders: [{id: "W93-AUTO-REPAIR", status: "dispatched"}], max_output_tokens: 6000, reserved_headroom_percent: 35});
  git(dispatchRoot, "init", "-b", "main");
  git(dispatchRoot, "config", "user.name", "Fixture");
  git(dispatchRoot, "config", "user.email", "fixture@example.invalid");
  const finalDispatchRevision = commit(dispatchRoot, "repair dispatch fixture");
  writeJson(path.join(dispatchRoot, ".codex/control-packet.json"), {current_revision_sha: finalDispatchRevision, authority_mode: {mode: "opus-fallback"}, work_orders: [{id: "W93-AUTO-REPAIR", status: "dispatched"}], max_output_tokens: 6000, reserved_headroom_percent: 35});
  const dispatchOrderRelative = "plan/orders/auto/fixture.md";
  const dispatchQueue = {schemaVersion: 1, repairId: "repair-ep901-s01-0123456789abcdef", episode: "EP901", stage: "S01", status: "pending", sourceRevision: finalDispatchRevision, orderPath: dispatchOrderRelative, reportPath: `${REPAIR_QUEUE_ROOT}/dispatch.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/dispatch.log`};
  writeJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${dispatchQueue.repairId}.json`), dispatchQueue);
  let spawned = false;
  const dispatched = dispatchAutomaticRepair({root: dispatchRoot, repairId: dispatchQueue.repairId, getHead: () => finalDispatchRevision, spawn: (_command, args, options) => {
    spawned = true;
    assert.ok(options.cwd.startsWith(os.tmpdir()), "repair lane runs in a fresh isolated worktree");
    assert.ok(args[0].startsWith(options.cwd), "lane script is loaded from the isolated checkout");
    assert.equal(options.env.LANE_ROUTE, "codex-subscription");
    assert.equal(options.env.LANE_REPAIR_WORKER, "1", "repair lanes carry the hard no-network execution mode");
    assert.equal(options.env.LANE_EFFORT, "high", "repair effort is explicitly bound to the configured high route");
    assert.equal(options.env.LANE_MAX_OUTPUT_TOKENS, "6000", "repair output is bounded by the declared per-call ceiling");
    assert.equal(options.env.PRODUCTION_AGENT, "agent", "repair lane runs as the delegated agent, never as user");
    assert.equal(options.env.AGENT_SPACE_API_KEY, undefined);
    assert.equal(options.env.OPENAI_API_KEY, undefined);
    assert.equal(args.at(-1), "0", "repair lane has network disabled");
    fs.writeFileSync(path.join(options.cwd, "build/tools/fixture_engine.mjs"), "export const value = 2;\n");
    writeJson(path.join(options.cwd, dispatchQueue.reportPath), report({sourceRevision: finalDispatchRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", protocol: "codex-subscription", authorityMode: "opus-fallback", changedPaths: ["build/tools/fixture_engine.mjs"]}));
    return {status: 0, stdout: "", stderr: ""};
  }, requireCapability: (_root, actor, options) => {
    assert.equal(actor, "agent");
    assert.equal(options.capability, "protected-engineering-repair");
    assert.equal(options.episode, "EP901");
    return {delegationId: "fixture-build-delegation"};
  }});
  assert.equal(spawned, true);
  assert.equal(dispatched.status, "awaiting-engine-release", JSON.stringify(dispatched));
  assert.equal(fs.readFileSync(path.join(dispatchRoot, "build/tools/fixture_engine.mjs"), "utf8"), "export const value = 1;\n", "lane diff never reaches the shared checkout");
  assert.equal(readJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${dispatchQueue.repairId}.json`)).reviewEvidence.changedPaths[0], "build/tools/fixture_engine.mjs");
  const fallbackId = "repair-ep901-s01-76543210fedcba98";
  const fallbackQueue = {...dispatchQueue, repairId: fallbackId, reportPath: `${REPAIR_QUEUE_ROOT}/fallback.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/fallback.log`};
  writeJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${fallbackId}.json`), fallbackQueue);
  fs.mkdirSync(path.join(dispatchRoot, ".tmp"), {recursive: true});
  fs.writeFileSync(path.join(dispatchRoot, ".tmp/codex_quota_exhausted_until"), "2999-01-01T00:00:00.000Z\n");
  const fallbackDispatch = dispatchAutomaticRepair({root: dispatchRoot, repairId: fallbackId, getHead: () => finalDispatchRevision, now: new Date("2998-01-01T00:00:00.000Z"), environment: {AGENT_SPACE_API_KEY: "fixture-only"}, spawn: (_command, _args, options) => {
    assert.equal(options.env.LANE_ROUTE, "agent-space", "live shared quota marker selects the Agent.Space Luna lane");
    fs.writeFileSync(path.join(options.cwd, "build/tools/fixture_engine.mjs"), "export const value = 5;\n");
    writeJson(path.join(options.cwd, fallbackQueue.reportPath), report({sourceRevision: finalDispatchRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", protocol: "agent-space", authorityMode: "opus-fallback", changedPaths: ["build/tools/fixture_engine.mjs"]}));
    fs.writeFileSync(path.join(options.cwd, fallbackQueue.logPath), "[lane] route=agent-space model=gpt-6-luna tier=priority net=0 exit=0\n");
    return {status: 0, stdout: "", stderr: ""};
  }, requireCapability: () => ({delegationId: "fixture-build-delegation"})});
  assert.equal(fallbackDispatch.status, "awaiting-engine-release", "dispatcher accepts route-bound Agent.Space Luna report while marker is live");
  assert.equal(readJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${fallbackId}.json`)).dispatch.actualAdapter, "agent-space", "actual lane route is durable in the queue record");
  fs.rmSync(path.join(dispatchRoot, ".tmp/codex_quota_exhausted_until"), {force: true});
  const laneSource = fs.readFileSync(path.join(projectRoot, "plan/tools/lane.sh"), "utf8");
  assert.match(laneSource, /LANE_REPAIR_WORKER[\s\S]*network_access=false/, "repair worker mode cannot be overridden by a caller's net=1 argument");

  const blockedId = "repair-ep901-s01-89abcdef01234567";
  const blockedQueue = {...dispatchQueue, repairId: blockedId, reportPath: `${REPAIR_QUEUE_ROOT}/blocked.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/blocked.log`};
  writeJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${blockedId}.json`), blockedQueue);
  const blockedDispatch = dispatchAutomaticRepair({root: dispatchRoot, repairId: blockedId, getHead: () => finalDispatchRevision, requireCapability: () => ({delegationId: "fixture-build-delegation"}), spawn: (_command, _args, options) => {
    fs.writeFileSync(path.join(options.cwd, "build/tools/fixture_engine.mjs"), "export const value = 4;\n");
    writeJson(path.join(options.cwd, blockedQueue.reportPath), report({sourceRevision: finalDispatchRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", protocol: "codex-subscription", authorityMode: "opus-fallback", completionStatus: "blocked", unresolvedBlockers: ["fixture dependency remains unavailable"], changedPaths: ["build/tools/fixture_engine.mjs"]}));
    return {status: 0, stdout: "", stderr: ""};
  }});
  assert.equal(blockedDispatch.status, "blocked", "valid blocked worker output remains a typed repair blocker");
  assert.equal(blockedDispatch.blocker.classification, "repair-lane-blocked");

  const protectedId = "repair-ep901-s01-fedcba9876543210";
  const protectedQueue = {...dispatchQueue, repairId: protectedId, reportPath: `${REPAIR_QUEUE_ROOT}/protected.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/protected.log`};
  writeJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${protectedId}.json`), protectedQueue);
  const protectedDispatch = dispatchAutomaticRepair({root: dispatchRoot, repairId: protectedId, getHead: () => finalDispatchRevision, requireCapability: () => ({delegationId: "fixture-build-delegation"}), spawn: (_command, args, options) => {
    fs.writeFileSync(path.join(options.cwd, "build/tools/lib/automatic_repair.mjs"), "export const protectedFixture = 2;\n");
    writeJson(path.join(options.cwd, protectedQueue.reportPath), report({sourceRevision: finalDispatchRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", protocol: "codex-subscription", authorityMode: "opus-fallback", changedPaths: ["build/tools/lib/automatic_repair.mjs"]}));
    return {status: 0, stdout: "", stderr: ""};
  }});
  assert.equal(protectedDispatch.status, "awaiting-director-review", "protected source changes are isolated and routed to director review");
  assert.deepEqual(protectedDispatch.protectedPaths, ["build/tools/lib/automatic_repair.mjs"]);
  assert.equal(fs.readFileSync(path.join(dispatchRoot, "build/tools/lib/automatic_repair.mjs"), "utf8"), "export const protectedFixture = 1;\n");

  const guardId = "repair-ep901-s01-0011223344556677";
  const guardQueue = {...dispatchQueue, repairId: guardId, reportPath: `${REPAIR_QUEUE_ROOT}/guard.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/guard.log`};
  writeJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${guardId}.json`), guardQueue);
  const rejectedPath = dispatchAutomaticRepair({root: dispatchRoot, repairId: guardId, getHead: () => finalDispatchRevision, requireCapability: () => ({delegationId: "fixture-build-delegation"}), spawn: (_command, _args, options) => {
    fs.writeFileSync(path.join(options.cwd, "build/tools/fixture_engine.mjs"), "export const value = 3;\n");
    fs.writeFileSync(path.join(options.cwd, "build/config/failure_policy.json"), "unauthorized policy change\n");
    writeJson(path.join(options.cwd, guardQueue.reportPath), report({sourceRevision: finalDispatchRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", protocol: "codex-subscription", authorityMode: "opus-fallback", changedPaths: ["build/tools/fixture_engine.mjs", "build/config/failure_policy.json"]}));
    return {status: 0, stdout: "", stderr: ""};
  }});
  assert.equal(rejectedPath.status, "report-invalid", "reported engine policy path is rejected unless the repair order names it");
  assert.equal(readJson(path.join(dispatchRoot, `${REPAIR_QUEUE_ROOT}/${guardId}.json`)).blocker.classification, "repair-report-invalid");
  let launchedWithoutCapability = false;
  assert.throws(() => dispatchAutomaticRepair({root: dispatchRoot, repairId: "repair-ep901-s01-ffeeddccbbaa9988", getHead: () => finalDispatchRevision, requireCapability: () => { throw new Error("active build delegation lacks capability protected-engineering-repair"); }, spawn: () => { launchedWithoutCapability = true; return {status: 0}; }}), /repair queue item does not exist|protected-engineering-repair/);
  assert.equal(launchedWithoutCapability, false, "dispatcher does not launch without a queued order and active repair capability");
  });

  const liveFailure = {repairId, repairFingerprint: storedJob.state.failure.repairFingerprint};
  const retryJob = {episode: engineFixture.job.episode, state: {failure: liveFailure}};
  const retryQueueFile = path.join(tempRoot, queue.reportPath.replace(/\.report\.json$/, ".json"));
  const retryQueue = readJson(retryQueueFile);
  retryQueue.status = "awaiting-engine-release";
  retryQueue.dispatch = {adapter: "codex-subscription", actualAdapter: "codex-subscription", effort: "high", maxOutputTokens: 6000};
  const reportFile = path.join(tempRoot, retryQueue.reportPath);
  writeJson(reportFile, report({sourceRevision: retryQueue.sourceRevision}));
  retryQueue.reportSha256 = sha(fs.readFileSync(reportFile));
  const validReportBytes = fs.readFileSync(reportFile);
  writeJson(retryQueueFile, retryQueue);
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: retryQueue, adoptedRelease: {engineTreeHash}, now: new Date(nowMs)}).ok, false, "same engine hash cannot retry");
  writeJson(reportFile, report({sourceRevision: "f".repeat(40)}));
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: retryQueue, adoptedRelease: {engineTreeHash: "d".repeat(64)}, now: new Date(nowMs)}).ok, false, "stale or changed repair reports cannot authorize the release retry");
  fs.writeFileSync(reportFile, validReportBytes);
  const retry = markRepairRetry({root: tempRoot, job: retryJob, queue: retryQueue, adoptedRelease: {engineTreeHash: "d".repeat(64)}, now: new Date(nowMs)});
  assert.equal(retry.ok, true, "new adopted engine hash allows exactly one retry");
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: retry.queue, adoptedRelease: {engineTreeHash: "e".repeat(64)}, now: new Date(nowMs)}).ok, false);
  // No dispatcher ran (order still pending): a newer adopted release is the repair attempt, exactly once.
  const pendingQueue = {...retryQueue, status: "pending", retry: {maxAttempts: 1, attempted: false}};
  writeJson(retryQueueFile, pendingQueue);
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: pendingQueue, adoptedRelease: {engineTreeHash}, now: new Date(nowMs)}).ok, false, "a pending repair still needs a newer engine tree");
  const pendingRetry = markRepairRetry({root: tempRoot, job: retryJob, queue: pendingQueue, adoptedRelease: {engineTreeHash: "d".repeat(64)}, now: new Date(nowMs)});
  assert.equal(pendingRetry.ok, true, "a newer adopted release retries a pending repair once");
  assert.equal(pendingRetry.queue.retry.basis, "adopted-release-without-lane-report");
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: pendingRetry.queue, adoptedRelease: {engineTreeHash: "e".repeat(64)}, now: new Date(nowMs)}).ok, false, "never a second release retry for the same repair");
  // Lane rejected its own run (stale source: the director shipped the fix first): a newer release still retries once.
  const staleLaneQueue = {...retryQueue, status: "report-invalid", blocker: {kind: "repair-source-stale"}, retry: {maxAttempts: 1, attempted: false}};
  writeJson(retryQueueFile, staleLaneQueue);
  const staleLaneRetry = markRepairRetry({root: tempRoot, job: retryJob, queue: staleLaneQueue, adoptedRelease: {engineTreeHash: "d".repeat(64)}, now: new Date(nowMs)});
  assert.equal(staleLaneRetry.ok, true, "a report-invalid lane does not park the job past a newer adopted release");
  assert.equal(staleLaneRetry.queue.retry.laneStatus, "report-invalid");
  assert.equal(markRepairRetry({root: tempRoot, job: retryJob, queue: staleLaneRetry.queue, adoptedRelease: {engineTreeHash: "e".repeat(64)}, now: new Date(nowMs)}).ok, false);

  const statusRoot = path.join(tempRoot, "status-fixture");
  fs.mkdirSync(path.join(statusRoot, "production/jobs/status-job"), {recursive: true});
  fs.mkdirSync(path.join(statusRoot, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(statusRoot, "build/schemas"), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "production/SUPERVISOR_POLICY.json"), path.join(statusRoot, "production/SUPERVISOR_POLICY.json"));
  fs.copyFileSync(path.join(tempRoot, "build/config/failure_policy.json"), path.join(statusRoot, "build/config/failure_policy.json"));
  fs.copyFileSync(path.join(projectRoot, "build/schemas/failure_policy.schema.json"), path.join(statusRoot, "build/schemas/failure_policy.schema.json"));
  writeJson(path.join(statusRoot, "production/jobs/status-job/job.json"), {jobId: "status-job", episode: "EP902", state: {status: "blocked-creative-author-decision", failure: {classification: "content-rejected", stage: "S21"}, failureDisposition: {creativeAuthorDecision: {taskName: "creative-storyboard-intent-draft", maxRounds: 3, queuePath: "build/runtime/creative_author_queue/fixture.json"}}}});
  fs.mkdirSync(path.join(statusRoot, "production/jobs/repair-job"), {recursive: true});
  fs.mkdirSync(path.join(statusRoot, REPAIR_QUEUE_ROOT), {recursive: true});
  const statusRepairId = "repair-ep903-s01-0123456789abcdef";
  writeJson(path.join(statusRoot, `${REPAIR_QUEUE_ROOT}/${statusRepairId}.json`), {repairId: statusRepairId, status: "awaiting-engine-release", blocker: null});
  writeJson(path.join(statusRoot, "production/jobs/repair-job/job.json"), {jobId: "repair-job", episode: "EP903", state: {status: "blocked-engine-defect-repair-pending", failure: {classification: "tool-crash", stage: "S01", repairId: statusRepairId}}});
  fs.mkdirSync(path.join(statusRoot, "production/jobs/unknown-job"), {recursive: true});
  writeJson(path.join(statusRoot, "production/jobs/unknown-job/job.json"), {jobId: "unknown-job", episode: "EP904", state: {status: "blocked-unknown-failure-classification", failure: {classification: "unlisted-fixture-failure", stage: "S12"}, failureDisposition: {unknownClassification: "unlisted-fixture-failure", blockedEngineTreeHash: engineTreeHash}}});
  const statusRows = collectAutopilotStatus({root: statusRoot});
  assert.equal(statusRows.length, 3, "status reports every job in intake, active, and completed roots");
  const creativeStatus = statusRows.find(row => row.jobId === "status-job");
  const repairStatus = statusRows.find(row => row.jobId === "repair-job");
  const unknownStatus = statusRows.find(row => row.jobId === "unknown-job");
  assert.match(creativeStatus.unblocks, /W62 creative-author decision via creative-storyboard-intent-draft/);
  assert.match(creativeStatus.unblocks, /max 3 rounds/);
  assert.match(repairStatus.nextEligibleAt, /after newer validated engine release adoption/);
  assert.match(repairStatus.unblocks, new RegExp(`repair ${statusRepairId} completed; adopt a newer validated engine release`));
  assert.match(unknownStatus.nextEligibleAt, /after newer adopted engine release/);
  assert.match(unknownStatus.unblocks, /re-evaluates this stage once/);
  console.log("W68 failure policy fixture tests passed (all writes were under os.tmpdir).\n");
} finally {
  const tempRootResolved = path.resolve(tempRoot);
  const tempParentResolved = path.resolve(os.tmpdir());
  if (!tempRootResolved.startsWith(`${tempParentResolved}${path.sep}`)) throw new Error("test cleanup target escaped os.tmpdir");
  fs.rmSync(tempRootResolved, {recursive: true, force: true});
}
