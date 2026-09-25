import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor, classifyPackageFailure, resolveReasoningModel} from "./lib/autopilot_supervisor.mjs";
import {collectAutopilotStatus} from "./autopilot_status.mjs";
import {REPAIR_QUEUE_ROOT, computeRepairFingerprint, markRepairRetry, readRepairQueue, validateRepairReport, writeAutomaticRepairOrder} from "./lib/automatic_repair.mjs";
import {auditFailurePolicySources, environmentFingerprint, loadFailurePolicy, resolveFailureClassification, transientRetryDelay, UnknownFailureClassificationError, validateFailurePolicy} from "./lib/failure_policy.mjs";
import {dispatchAutomaticRepair} from "../../plan/tools/dispatch_auto_repair.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w68-failure-policy-"));
const nowMs = 1780000000000;
const sourceRevision = "a".repeat(40);
const engineTreeHash = "b".repeat(64);
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const projectPolicy = loadFailurePolicy(projectRoot);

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
    requestedModel: "gpt-5.6-luna", returnedModel: "gpt-5.6-luna",
    requestedEffort: "xhigh", returnedEffort: "xhigh", protocol: "codex-router", authorityMode: "opus-fallback",
    requestId: null, responseId: null, completionStatus: "completed",
    changedPaths: ["build/tools/fixture_engine.mjs"], tests: ["fixture test passed"],
    evidenceHashes: {test: "c".repeat(64)}, unresolvedBlockers: [], nextPermittedAction: "await-engine-release-adoption",
    usage: {status: "available", inputTokens: 100, outputTokens: 80}, maxOutputTokens: 8000,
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
  return ["build/tools", "production", "plan/tools"].flatMap(relative => walk(path.join(root, relative)))
    .filter(file => /\.(?:mjs|js|json)$/i.test(file))
    .filter(file => !/(?:^|[\\/])test[^\\/]*\.(?:mjs|js)$/i.test(file))
    .filter(file => !excluded.has(path.relative(root, file).replaceAll("\\", "/")))
    .filter(file => /classification|failureClass|errorClass/.test(fs.readFileSync(file, "utf8")))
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
  assert.equal(s06AuthorSteps.length, 2, "S06 Video-1 evidence authoring declares both research/structure writers");
  for (const step of s06AuthorSteps) {
    assert.equal(step.owner, "implementation-lane", `${step.id} is implementation work, not a W62 creative decision`);
    assert.equal(step.creativeAuthorTask, undefined, `${step.id} cannot route to Opus creative authoring`);
    assert.deepEqual(step.implementationRoute, {adapter: implementationModel.adapter, model: implementationModel.model}, `${step.id} binds to configured Codex Router/Luna`);
  }

  const auditPolicy = {...projectPolicy, auditSources: ["fixtures/emitter.mjs"]};
  const emitterPath = path.join(tempRoot, "fixtures/emitter.mjs");
  fs.mkdirSync(path.dirname(emitterPath), {recursive: true});
  fs.writeFileSync(emitterPath, 'export const result = { classification: failed ? "provider-retryable" : "engineering-repair-required" };\n');
  const audited = auditFailurePolicySources({root: tempRoot, policy: auditPolicy});
  assert.deepEqual(audited.map(row => row.classification), ["engineering-repair-required", "provider-retryable"]);
  fs.writeFileSync(emitterPath, 'export const result = { classification: "unlisted-fixture-failure" };\n');
  assert.throws(() => auditFailurePolicySources({root: tempRoot, policy: auditPolicy}), /missing emitted classifications/);
  assert.ok(auditFailurePolicySources({root: projectRoot, policy: projectPolicy}).length >= 75, "every inventoried emitted classification literal is mapped");

  assert.equal(resolveFailureClassification("rate-limited", projectPolicy).class, "transient");
  assert.equal(resolveFailureClassification("engine-not-ready", projectPolicy).class, "infrastructure");
  assert.equal(resolveFailureClassification("episode-repairable", projectPolicy).class, "input-config");
  assert.equal(resolveFailureClassification("engineering-repair-required", projectPolicy).class, "engine-defect");
  assert.equal(resolveFailureClassification("tool-crash", projectPolicy).class, "engine-defect");
  assert.equal(resolveFailureClassification("content-rejected", projectPolicy).class, "creative-quality");
  assert.equal(resolveFailureClassification("rights-failure", projectPolicy).class, "policy-rights");
  assert.equal(resolveFailureClassification("interrupted", projectPolicy).class, "control-flow");
  assert.equal(classifyPackageFailure({status: 139}, {packageScript: "fixture:crash"}), "tool-crash");
  assert.equal(classifyPackageFailure({status: 1}, {packageScript: "fixture:failed"}), "nonretryable", "ordinary nonzero exits do not auto-repair without crash evidence");
  assert.throws(() => resolveFailureClassification("unlisted-fixture-failure", projectPolicy), UnknownFailureClassificationError);
  assert.equal(transientRetryDelay({policy: projectPolicy.classes.transient, attempt: 1, random: () => 0}), 24000);
  assert.equal(transientRetryDelay({policy: projectPolicy.classes.transient, attempt: 99, random: () => 1}), projectPolicy.classes.transient.maxMs);

  writeJson(path.join(tempRoot, "build/config/disk_budget.json"), {revision: 1});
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
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S01", message: "same fixture failure after its one retry"}});
    Object.assign(job, readJson(path.join(dir, "job.json")));
    writeJson(path.join(tempRoot, "build/config/stage_input.json"), {revision: 3});
    assert.equal(core.reopenInputChangedFailure({dir, job}), null, "input/config class cannot retry more than once per stage and episode");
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
  }
  {
    const {dir, job} = fixtureJob("unknown-class");
    core.persist(dir, job, {status: "failed-nonretryable", failure: {classification: "unlisted-fixture-failure", message: "fail closed"}});
    const persisted = readJson(path.join(dir, "job.json"));
    assert.equal(persisted.state.status, "blocked-unknown-failure-classification");
    assert.equal(persisted.state.failureDisposition.unknownClassification, "unlisted-fixture-failure");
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
  assert.equal(validateRepairReport(report()).ok, true);
  assert.equal(validateRepairReport(report({outputCeiling: {complete: false, truncated: true, finishReason: "length"}})).ok, false);
  assert.equal(validateRepairReport(report({outputCeiling: {complete: false, truncated: true, finishReason: "max_output_tokens"}})).ok, false, "token-ceiling completion is rejected");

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

  const dispatchFixture = fixtureJob("dispatch-repair");
  fs.mkdirSync(path.join(tempRoot, ".codex"), {recursive: true});
  writeJson(path.join(tempRoot, ".codex/control-packet.json"), {current_revision_sha: sourceRevision, authority_mode: {mode: "opus-fallback"}, work_orders: [{id: "W68-FAILUREPOLICY", status: "active"}]});
  fs.mkdirSync(path.join(tempRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(projectRoot, "build/config/worker_orchestration.json"), path.join(tempRoot, "build/config/worker_orchestration.json"));
  fs.mkdirSync(path.join(tempRoot, "plan/tools"), {recursive: true});
  const dispatchOrderRelative = "plan/orders/auto/fixture.md";
  fs.mkdirSync(path.dirname(path.join(tempRoot, dispatchOrderRelative)), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, dispatchOrderRelative), "fixture order\n");
  const dispatchQueue = {schemaVersion: 1, repairId: "repair-ep901-s01-0123456789abcdef", episode: "EP901", stage: "S01", status: "pending", sourceRevision, orderPath: dispatchOrderRelative, reportPath: `${REPAIR_QUEUE_ROOT}/dispatch.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/dispatch.log`};
  writeJson(path.join(tempRoot, `${REPAIR_QUEUE_ROOT}/${dispatchQueue.repairId}.json`), dispatchQueue);
  let spawned = false;
  const dispatched = dispatchAutomaticRepair({root: tempRoot, repairId: dispatchQueue.repairId, getHead: () => sourceRevision, spawn: (_command, args, options) => {
    spawned = true;
    assert.equal(options.env.LANE_ROUTE, "codex-router");
    assert.equal(options.env.PRODUCTION_AGENT, "agent", "repair lane runs as the delegated agent, never as user");
    assert.equal(options.env.AGENT_SPACE_API_KEY, undefined);
    assert.equal(args.at(-1), "0", "repair lane has network disabled");
    const workerReport = report();
    writeJson(path.join(tempRoot, dispatchQueue.reportPath), workerReport);
    return {status: 0, stdout: "", stderr: ""};
  }, requireCapability: (_root, actor, options) => {
    assert.equal(actor, "agent");
    assert.equal(options.capability, "protected-engineering-repair");
    assert.equal(options.episode, "EP901");
    return {delegationId: "fixture-build-delegation"};
  }});
  assert.equal(spawned, true);
  assert.equal(dispatched.status, "awaiting-engine-release");

  const guardId = "repair-ep901-s01-fedcba9876543210";
  const guardQueue = {...dispatchQueue, repairId: guardId, reportPath: `${REPAIR_QUEUE_ROOT}/guard.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/guard.log`};
  writeJson(path.join(tempRoot, `${REPAIR_QUEUE_ROOT}/${guardId}.json`), guardQueue);
  const rejectedPath = dispatchAutomaticRepair({root: tempRoot, repairId: guardId, getHead: () => sourceRevision, requireCapability: () => ({delegationId: "fixture-build-delegation"}), spawn: (_command, _args, options) => {
    writeJson(path.join(tempRoot, guardQueue.reportPath), report({changedPaths: ["build/config/failure_policy.json"]}));
    return {status: 0, stdout: "", stderr: ""};
  }});
  assert.equal(rejectedPath.status, "blocked", "repair lane cannot change taxonomy or policy files");
  assert.equal(readJson(path.join(tempRoot, `${REPAIR_QUEUE_ROOT}/${guardId}.json`)).blocker.classification, "repair-report-invalid");
  const capId = "repair-ep901-s01-0011223344556677";
  const capQueue = {...dispatchQueue, repairId: capId, reportPath: `${REPAIR_QUEUE_ROOT}/cap.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/cap.log`};
  writeJson(path.join(tempRoot, `${REPAIR_QUEUE_ROOT}/${capId}.json`), capQueue);
  let launchedWithoutCapability = false;
  assert.throws(() => dispatchAutomaticRepair({root: tempRoot, repairId: capId, getHead: () => sourceRevision, requireCapability: () => { throw new Error("active build delegation lacks capability protected-engineering-repair"); }, spawn: () => { launchedWithoutCapability = true; return {status: 0}; }}), /protected-engineering-repair/);
  assert.equal(launchedWithoutCapability, false, "dispatcher requires the active protected-engineering-repair capability before starting a lane");

  const liveFailure = {repairId, repairFingerprint: storedJob.state.failure.repairFingerprint};
  const retryJob = {episode: engineFixture.job.episode, state: {failure: liveFailure}};
  const retryQueueFile = path.join(tempRoot, queue.reportPath.replace(/\.report\.json$/, ".json"));
  const retryQueue = readJson(retryQueueFile);
  retryQueue.status = "awaiting-engine-release";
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
  const statusRows = collectAutopilotStatus({root: statusRoot});
  assert.equal(statusRows.length, 2, "status reports every job in intake, active, and completed roots");
  const creativeStatus = statusRows.find(row => row.jobId === "status-job");
  const repairStatus = statusRows.find(row => row.jobId === "repair-job");
  assert.match(creativeStatus.unblocks, /W62 creative-author decision via creative-storyboard-intent-draft/);
  assert.match(creativeStatus.unblocks, /max 3 rounds/);
  assert.match(repairStatus.nextEligibleAt, /after newer validated engine release adoption/);
  assert.match(repairStatus.unblocks, new RegExp(`repair ${statusRepairId} completed; adopt a newer validated engine release`));
  console.log("W68 failure policy fixture tests passed (all writes were under os.tmpdir).\n");
} finally {
  const tempRootResolved = path.resolve(tempRoot);
  const tempParentResolved = path.resolve(os.tmpdir());
  if (!tempRootResolved.startsWith(`${tempParentResolved}${path.sep}`)) throw new Error("test cleanup target escaped os.tmpdir");
  fs.rmSync(tempRootResolved, {recursive: true, force: true});
}
