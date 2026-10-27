#!/usr/bin/env node
// W309 v2 sections 2.2, 2.3, 4.2 and 4.3; W309E strategy B.
// These are supervisor safety tests, not a substitute for producer/gate proof.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {AutopilotSupervisor, createNpmPackageLauncher, gateFailureDiagnostic, readPolicy,
  resolveCodexLauncher, validateManifest, snapshotFiles, changedFiles, isProtectedPath,
  validateReasoningSidecars, reasoningSidecarPaths, removeVerifiedWorkerInfrastructure,
  removeVerifiedCurrentStageHeartbeat, verifiedCurrentStageHeartbeat, inputEvidenceEnvelope, taskFor, classifyPackageFailure, packageFailure, statusForFailure, pStageProgressStatePatch} from "./lib/autopilot_supervisor.mjs";
import {createAutopilotExecutor, createReasoningAdapter, watchDelayFor, WATCH_STOP_STATUSES} from "./autopilot.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {isPipelineMap, planPJob, invalidatePDependents} from "./lib/p_pipeline_supervisor.mjs";
import {pStageInvocation} from "./lib/p_recovery_resolver.mjs";
import {acknowledgeAutopilotDrain} from "./lib/autopilot_drain.mjs";

import {creativeCallsUsed, reserveCreativeCall} from "./lib/llm_client.mjs";
import {loadWorkOrderStore, WorkOrderState, syncWorkflowWorkOrders, claimWorkOrder, completeWorkOrder} from "./lib/work_orders.mjs";
import {sha256File} from "./lib/delivery_integrity.mjs";
import {beginStage, readStageJournal, renderStageStatus} from "./lib/stage_journal.mjs";

const sourceRoot = process.cwd();
const episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);

// A legacy job directory may differ from its jobId (EP001: titanic-works-v1 holds titanic-works-v1-hoover-dam);
// P dispatch must pass the resolved directory, never production/jobs/<jobId> (first real P00 dispatch, 2026-10-04).
{
  const {pipelineStageCommand} = await import("./lib/p_pipeline_supervisor.mjs");
  const {makeTestTempDir, removeTempDirSafe} = await import("./lib/test_temp.mjs");
  const legacyRoot = makeTestTempDir("p-legacy-jobdir-");
  try {
    fs.mkdirSync(path.join(legacyRoot, "production", "jobs", "legacy-dir"), {recursive: true});
    fs.copyFileSync(path.resolve("production/EXECUTION_MAP.json"), path.join(legacyRoot, "production", "EXECUTION_MAP.json"));
    for (const stage of loadExecutionMap(process.cwd()).stages) {
      fs.mkdirSync(path.dirname(path.join(legacyRoot, stage.executable)), {recursive: true});
      fs.copyFileSync(path.resolve(stage.executable), path.join(legacyRoot, stage.executable));
    }
    fs.writeFileSync(path.join(legacyRoot, "production", "jobs", "legacy-dir", "job.json"), JSON.stringify({jobId: "fixture-legacy-job", episode, pipelineId: "p00-p13-v1"}));
    const legacyMap = loadExecutionMap(legacyRoot);
    const command = pipelineStageCommand({root: legacyRoot, stage: legacyMap.stages[0], job: {jobId: "fixture-legacy-job", episode}});
    assert.deepEqual(command.args.slice(-2), ["--job", "production/jobs/legacy-dir"]);
    // Recording a manifest failure keeps the manifest jobId (it once became the directory name).
    new AutopilotSupervisor({root: legacyRoot}).recordManifestFailure(path.join(legacyRoot, "production", "jobs", "legacy-dir"), new Error("fixture failure"));
    assert.equal(JSON.parse(fs.readFileSync(path.join(legacyRoot, "production", "jobs", "legacy-dir", "job.json"), "utf8")).jobId, "fixture-legacy-job");
  } finally { removeTempDirSafe(legacyRoot); }
}
const otherEpisode = assertFixtureEpisode(`EP${Number(episode.slice(2)) + 1}`);
const map = loadExecutionMap(sourceRoot); // Same validated map as test_production_routing.
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const digest = root => {
  const rows = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a,b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name), relative = path.relative(root, file);
      rows.push([relative, entry.isDirectory() ? "directory" : crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")]);
      if (entry.isDirectory()) walk(file);
    }
  };
  walk(root);
  return rows;
};
function fixture() {
  const temp = path.join(sourceRoot, ".tmp");
  fs.mkdirSync(temp, {recursive: true});
  const root = fs.mkdtempSync(path.join(temp, "w309e-p-supervisor-"));
  for (const relative of ["production/SUPERVISOR_POLICY.json", "build/config/llm_routing.json",
    "build/config/failure_policy.json", "build/schemas/failure_policy.schema.json",
    "build/schemas/creative_author_policy.schema.json", ...map.stages.map(stage => stage.executable)]) {
    write(root, relative, fs.readFileSync(path.join(sourceRoot, relative), "utf8"));
  }
  write(root, "production/EXECUTION_MAP.json", map);
  assert.deepEqual(loadExecutionMap(root), map);
  return {root, policy: readPolicy(root)};
}
function addJob(root, {jobId = "fixture-job", ep = episode, pipelineId = map.pipelineId, state = {}, inbox = false} = {}) {
  const relative = `production/${inbox ? "inbox" : "jobs"}/${jobId}`;
  const job = {jobId, episode: ep, pipelineId, inputs: {audio: "narration.mp3", script: "script.md"}, state: {status: "claimed", ...state}};
  write(root, `${relative}/narration.mp3`, "fixture retained narration");
  write(root, `${relative}/script.md`, "Fixture retained words.");
  write(root, `${relative}/job.json`, job);
  return {job, dir: path.join(root, relative), relative};
}
class FixtureSupervisor extends AutopilotSupervisor {
  inspectPReadiness(options) {
    assertFixtureEpisode(options.episode);
    return {schemaVersion:1,kind:"PPrerequisiteReadinessV1",ready:true,disposition:"READY",rows:[],summary:{pass:0,fail:0,unknown:0,notApplicable:0,blockingIds:[]}};
  }
}
const supervisor = (root, options = {}) => new FixtureSupervisor({root, executor: {}, reasoningAdapter: {},
  gitHead: () => "a".repeat(40), getEngineTreeHash: () => "b".repeat(64), ...options});
const noLegacy = sup => {
  for (const method of ["executeWorkflow", "normalizeFailedStageOnDisk", "inspectSideLaneBoundary", "runTerminalReviewQualityRecovery"])
    sup[method] = () => assert.fail(`P dispatch reached legacy ${method}`);
  // W451C: adoptPublishedRevision is P-aware (P jobs adopt through the P retained-input binding); it must never take
  // the legacy S04 path for a P job.
  const adopt = sup.adoptPublishedRevision.bind(sup);
  sup.adoptPublishedRevision = args => {
    const result = adopt(args);
    assert.doesNotMatch(String(result?.reason || ""), /S04/, "P adoption never consults legacy S04 intake");
    return result;
  };
  return sup;
};
let failures = 0;
async function test(name, callback) {
  const f = fixture();
  try { await callback(f); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}: ${error.stack}`); }
  finally { fs.rmSync(f.root, {recursive: true, force: true}); }
}

await test("G01 admission and pure dry-run", ({root}) => {
  let calls = 0;
  const sup = noLegacy(supervisor(root, {executor: {runPackage: () => { calls++; return {ok: false}; }}}));
  for (const invalid of [null, {stages: [{id: "S06"}]}, {...map, stages: []}, {...map, production: false}]) {
    if (invalid === null) fs.rmSync(path.join(root, "production/EXECUTION_MAP.json"));
    else write(root, "production/EXECUTION_MAP.json", invalid);
    const before = digest(root);
    assert.equal(sup.run().status, "engine-not-ready");
    assert.deepEqual(digest(root), before, "W309 v2 4.3 invalid maps cannot claim or write");
  }
  write(root, "production/EXECUTION_MAP.json", map);
  addJob(root);
  const before = digest(root);
  assert.equal(sup.run({dryRun: true}).stage, "P00");
  assert.equal(planPJob({root, job: read(root, "production/jobs/fixture-job/job.json"), map}).stage, "P00");
  assert.deepEqual(digest(root), before);
  assert.equal(calls, 0);
  assert.equal(isPipelineMap({stages: [{id: "S06"}]}), false);
});

await test("G02 lease acquisition, renewal, expiry, release and duplicate exclusion", ({root, policy}) => {
  const {dir} = addJob(root);
  let now = 0, alive = true, launches = 0;
  const a = supervisor(root, {instanceId: "owner-a", processId: 101, now: () => now, isProcessAlive: () => alive});
  const b = supervisor(root, {instanceId: "owner-b", processId: 102, now: () => now, isProcessAlive: () => alive,
    executor: {runPackage: () => { launches++; return {ok: false}; }}});
  assert.equal(a.acquireLease(dir, null, policy), true);
  assert.equal(b.acquireLease(dir, null, policy), false);
  now += 5000; a.heartbeat(dir);
  assert.equal(read(root, "production/jobs/fixture-job/.supervisor-lease/owner.json").heartbeatAt, new Date(now).toISOString());
  now += (policy.leaseTimeoutSeconds + 1) * 1000;
  assert.equal(b.acquireLease(dir, null, policy), false, "live long-running owner is not stale merely by age");
  assert.equal(b.run().status, "leased");
  assert.equal(launches, 0);
  assert.equal(b.releaseLease(dir, "engine-not-ready"), null, "peer cannot release ownership");
  alive = false;
  assert.equal(b.acquireLease(dir, null, policy), true);
  a.heartbeat(dir);
  assert.equal(read(root, "production/jobs/fixture-job/.supervisor-lease/owner.json").instanceId, "owner-b");
  assert.equal(a.releaseLease(dir, "engine-not-ready"), null);
  assert.ok(b.releaseLease(dir, "engine-not-ready"));
  assert.equal(a.acquireLease(dir, null, policy), true, "attested handoff is reclaimable");
});

await test("G03 reservation collisions and failed admission do not consume capacity", ({root, policy}) => {
  const a = supervisor(root), b = supervisor(root);
  assert.equal(a.reserve(policy, {jobId: "owner-a", episode}), episode);
  const before = digest(root);
  assert.throws(() => b.reserve(policy, {jobId: "owner-b", episode}), /collision/);
  assert.deepEqual(digest(root), before);
  assert.equal(b.reserve(policy, {jobId: "owner-b", episode: otherEpisode}), otherEpisode);
  assert.equal(fs.readdirSync(path.join(root, "production/reservations")).length, 2);
  write(root, "production/EXECUTION_MAP.json", {stages: []});
  const rejected = digest(root);
  assert.equal(a.run().status, "engine-not-ready");
  assert.deepEqual(digest(root), rejected);
});

await test("G04 drain blocks claims and preserves pending work", ({root}) => {
  addJob(root, {inbox: true});
  write(root, "build/runtime/autopilot_drain_request.json", {schemaVersion: 1, requestId: "fixture-drain", supervisorPid: process.pid});
  const before = digest(root), sup = supervisor(root, {executor: {runPackage: () => assert.fail("drained launch")}});
  assert.equal(sup.run().status, "drain-requested");
  assert.deepEqual(digest(root), before);
  assert.equal(acknowledgeAutopilotDrain(root, process.pid).status, "drained");
  assert.equal(fs.existsSync(path.join(root, "production/inbox/fixture-job/job.json")), true);
});

await test("G05 engine-not-ready handoff releases only the acquired owner", ({root}) => {
  const {dir} = addJob(root);
  let launches = 0;
  const sup = noLegacy(supervisor(root, {executor: {runPackage: ({script}) => {
    launches++; assert.equal(script, "p00");
    return {ok: false, classification: "engine-not-ready", error: "fixture launcher unavailable"};
  }}}));
  assert.equal(sup.run({relinquishOnEngineNotReady: true}).status, "relinquished");
  assert.equal(launches, 1);
  assert.equal(read(root, "production/jobs/fixture-job/.supervisor-lease/owner.json").released, true);
  assert.equal(read(root, "production/jobs/fixture-job/job.json").state.status, "blocked-infrastructure");
  assert.equal(fs.existsSync(dir), true, "failed startup retains its owned job for handoff");
});

await test("G06 scope and migration isolation", ({root}) => {
  const {job, dir} = addJob(root);
  assert.equal(validateManifest(root, dir).jobId, job.jobId);
  write(root, "production/jobs/fixture-job/job.json", {...job, inputs: {...job.inputs, script: "../foreign.md"}});
  assert.throws(() => validateManifest(root, dir), /relative file inside the job/);
  assert.throws(() => pStageInvocation({stage: map.stages[0], episode, job: "production/jobs/../foreign"}), /P invocation/);
  assert.throws(() => pStageInvocation({stage: {id: "S06"}, episode, job: "production/jobs/fixture-job"}), /P invocation/);
  write(root, "production/jobs/fixture-job/job.json", {...job, pipelineId: undefined});
  let calls = 0;
  assert.equal(noLegacy(supervisor(root, {executor: {runPackage: () => { calls++; }}})).run().status, "migration-required");
  assert.equal(calls, 0);
});

await test("G07 permitted routes and unsupported-route refusal", ({root}) => {
  const {dir} = addJob(root), calls = [];
  const adapter = createReasoningAdapter({root, env: {}, resolveLauncher: () => ({found: true, runnable: true, executable: "fixture-codex", prefixArgs: []}),
    spawn: (file, args, options) => { calls.push({file,args,options}); return {status: 0}; }});
  const task = {jobDir: dir, jobId: "fixture-job", episode, stage: "P03", runId: "route-fixture", model: {adapter: "codex-subscription", model: "gpt-6-luna"}};
  assert.equal(adapter.run(task).ok, true);
  assert.ok(calls[0].args.includes("gpt-6-luna"));
  for (const model of [{model: "gpt-6-astra"}, {model: "gpt-6-sol"}, {model: "unknown"},
      {adapter: "unregistered-provider", model: "gpt-6-luna"}, {adapter: "opencode-go", model: "fixture"}]) {
    assert.equal(adapter.run({...task, model}).classification, "routing-policy-violation");
  }
  assert.equal(calls.length, 1, "W309 v2 1 unsupported models never fall back to another worker");
});

await test("G08 launcher literal argv and explicit shell false", ({root}) => {
  const calls = [], hostile = "space ; & $(literal) `value`";
  const launcher = createNpmPackageLauncher({root, nodePath: "fixture-node", npmExecPath: "fixture space/npm-cli.js",
    spawn: (file,args,options) => { calls.push({file,args,options}); return {status: 0}; }});
  assert.equal(launcher.run({packageScript: "p00", argv: ["--job", hostile]}).status, 0);
  assert.equal(calls[0].file, "fixture-node");
  assert.deepEqual(calls[0].args, ["fixture space/npm-cli.js", "run", "p00", "--", "--job", hostile]);
  assert.equal(calls[0].options.shell, false);
  write(root, "fixture.cmd", "fixture");
  assert.equal(resolveCodexLauncher({configuredPath: path.join(root, "fixture.cmd"), platform: "win32"}).runnable, false);
  const {dir} = addJob(root);
  const adapter = createReasoningAdapter({root, env: {}, resolveLauncher: () => ({found: true, runnable: true, executable: "fixture-codex", prefixArgs: []}),
    spawn: (file,args,options) => { assert.equal(options.shell, false); return {status: null, error: {code: "EINVAL", message: "fixture spawn failure"}}; }});
  assert.equal(adapter.run({jobDir: dir, runId: "launch-failure", model: {adapter: "codex-subscription", model: "gpt-6-luna"}}).classification, "engine-not-ready");
});

await test("G09 secret redaction in returned and persisted failures", ({root}) => {
  const {dir} = addJob(root), secret = "fixture-secret-do-not-persist";
  const diagnostic = gateFailureDiagnostic({root, stage: {id: "P00"}, result: {observed: `secret=${secret}`}});
  assert.equal(JSON.stringify(diagnostic).includes(secret), false);
  const adapter = createReasoningAdapter({root, env: {}, resolveLauncher: () => ({found: true, runnable: true, executable: "fixture-codex", prefixArgs: []}),
    spawn: () => ({status: 1, stdout: `secret=${secret}`, stderr: `ERROR: secret=${secret}`})});
  const result = adapter.run({jobDir: dir, runId: "redaction", model: {adapter: "codex-subscription", model: "gpt-6-luna"}});
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(fs.readFileSync(path.join(root, result.resultFile), "utf8").includes(secret), false);
});

await test("G10 claim and lease precede P00; no exit-only completion", ({root}) => {
  addJob(root, {inbox: true});
  let calls = 0;
  const sup = noLegacy(supervisor(root, {executor: {startup: () => assert.fail("legacy startup"), runPackage: ({script,args}) => {
    calls++;
    assert.equal(script, "p00");
    assert.deepEqual(args, ["--episode", episode, "--job", "production/jobs/fixture-job"]);
    assert.equal(fs.existsSync(path.join(root, "production/inbox/fixture-job")), false);
    assert.equal(read(root, "production/jobs/fixture-job/.supervisor-lease/owner.json").instanceId, sup.instanceId);
    return {ok: true};
  }}}));
  assert.equal(sup.run().status, "failed", "W309 v2 2.2 successful exit without invocation-bound result cannot advance");
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(path.join(root, "production/completed/fixture-job")), false);
});

await test("G11 quota marker creation, persistence, fallback and expiry", ({root}) => {
  const {dir} = addJob(root), calls = [], marker = ".tmp/codex_quota_exhausted_until";
  const task = {jobDir: dir, runId: "quota", model: {adapter: "codex-subscription", model: "gpt-6-luna"}};
  const adapter = createReasoningAdapter({root, env: {}, resolveLauncher: () => ({found: true, runnable: true, executable: "fixture-codex", prefixArgs: []}),
    spawn: (file,args,options) => { calls.push({args,options}); return {status: 1, stderr: "usage limit reached"}; }});
  assert.equal(adapter.run(task).provider, "codex");
  assert.ok(Date.parse(fs.readFileSync(path.join(root, marker), "utf8").trim()) > Date.now());
  // Agent.Space fallback removed (W781): an exhausted Codex route defers until the marker expires instead of a credential-gated fallback.
  const retry = adapter.run({...task, runId: "quota-retry"});
  assert.equal(retry.status, "deferred-rate-limit");
  assert.equal(retry.classification, "provider-retryable");
  assert.equal(calls.length, 1);
  write(root, marker, new Date(0).toISOString());
  adapter.run({...task, runId: "quota-expired"});
  assert.equal(calls.length, 2);
  assert.ok(calls[1].args.includes('model_provider="openai"'));
});

await test("G12 recovery frontier, deferral and restart idempotency", ({root, policy}) => {
  const {job, dir} = addJob(root, {state: {deferredWorker: {status: "deferred-p-stage", stage: "P00", nextEligibleAt: new Date(Date.now() + 3600000).toISOString()}}});
  let calls = 0;
  const sup = noLegacy(supervisor(root, {executor: {runPackage: () => { calls++; return {ok: false}; }}}));
  assert.equal(sup.isClaimable(dir, policy), false);
  assert.equal(sup.run().status, "provider-deferred");
  assert.equal(calls, 0);
  assert.equal(noLegacy(supervisor(root)).isClaimable(dir, policy), false, "restart preserves eligibility");
  const frontier = invalidatePDependents({root, job, stageId: "P03", map});
  assert.deepEqual(frontier.invalidatedStageIds, map.stages.slice(3).map(stage => stage.id));
  assert.equal(sup.complete(dir, job, policy).ok, false, "no completion without actual P13 evidence");
});

await test("G06b disk-observed artifact scope and sidecar provenance", ({root, policy}) => {
  const {job, dir} = addJob(root);
  const before = snapshotFiles(root);
  write(root, "build/allowed.json", {ok: true});
  write(root, `scripts/${otherEpisode}/foreign.json`, {bad: true});
  const after = snapshotFiles(root);
  const changes = changedFiles(before, after);
  assert.ok(changes.includes(`scripts/${otherEpisode}/foreign.json`));
  assert.equal(isProtectedPath("production/jobs/fixture-job/job.json"), true);
  assert.equal(isProtectedPath("build/runtime/unmanifested.json"), true);
  const task = {jobDir: dir, runId: "sidecar-fixture"}, paths = reasoningSidecarPaths(task, root);
  const result = {ok: true, runId: task.runId, taskFile: paths[0], resultFile: paths[1]};
  write(root, paths[0], task); write(root, paths[1], result);
  assert.equal(validateReasoningSidecars({root, task, result, changedFiles: paths}).ok, true);
  write(root, paths[1], {...result, tampered: true});
  assert.equal(validateReasoningSidecars({root, task, result, changedFiles: paths}).ok, false);
  assert.equal(validateReasoningSidecars({root, task, result: {...result, taskFile: "foreign.json"}, changedFiles: paths}).ok, false);
  const workflow = {id: "P03", outerSupervisor: {workflow: [{id: "author", kind: "author", artifact: "build/allowed.json"}]}};
  const sup = supervisor(root, {reasoningAdapter: {run: task => {
    write(root, `scripts/${otherEpisode}/foreign.json`, {changed: true});
    return {ok: true, changedFiles: []};
  }}});
  assert.equal(sup.executeWorkflow(workflow, job, dir, policy).ok, false, "self-reported empty changes do not authorize a foreign write");
});

await test("G07b Opus route stays configured and independent of Codex quota", ({root}) => {
  const {dir} = addJob(root), routing = read(root, "build/config/llm_routing.json");
  const taskName = Object.keys(readPolicy(root).creativeAuthor.maxCallsPerEpisode)[0], route = routing.tasks[taskName];
  const calls = [], adapter = createReasoningAdapter({root, env: {}, resolveLauncher: () => assert.fail("Opus must not resolve Codex"),
    spawn: (file,args,options) => {
      calls.push({file,args,options});
      write(root, path.relative(root, args[args.indexOf("--output") + 1]), {ok: true});
      return {status: 0};
    }});
  const task = {jobDir: dir, runId: "opus-fixture", stage: "P07", episode, creativeAuthorTask: taskName,
    model: {adapter: "llm-client", provider: route.provider, model: route.model, maxOutputTokens: route.maxTokens}};
  assert.equal(adapter.run(task).ok, true);
  assert.equal(calls[0].file, process.execPath);
  assert.equal(calls[0].args[0], path.join(root, "build/tools/creative_author_bridge.mjs"));
  assert.equal(calls[0].options.shell, false);
  assert.equal(fs.existsSync(path.join(root, ".tmp/codex_quota_exhausted_until")), false);
  assert.equal(adapter.run({...task, model: {...task.model, model: "unconfigured"}}).classification, "routing-policy-violation");
  assert.equal(calls.length, 1);
});

await test("G11b quota cooldown pauses the configured Codex route", ({root}) => {
  const {dir} = addJob(root), marker = ".tmp/codex_quota_exhausted_until";
  const expiry = new Date(Date.now() + 3600000).toISOString();
  write(root, marker, expiry);
  const calls = [], adapter = createReasoningAdapter({root, env: {},
    resolveLauncher: () => ({found: true, runnable: true, executable: "fixture-codex", prefixArgs: []}),
    spawn: (file,args,options) => { calls.push({file,args,options}); return {status: 0}; }});
  const task = {jobDir: dir, runId: "fallback-fixture", stage: "P03", episode,
    model: {adapter: "codex-subscription", model: "gpt-6-luna"}, input: "x".repeat(100000)};
  const deferred = adapter.run(task);
  assert.equal(deferred.status, "deferred-rate-limit");
  assert.equal(deferred.nextEligibleAt, expiry);
  assert.equal(calls.length, 0, "an exhausted route pauses without an alternate dispatch");
  assert.equal(fs.readFileSync(path.join(root, marker), "utf8"), expiry, "the recorded eligibility time remains intact");
  fs.rmSync(path.join(root, marker));
  assert.equal(adapter.run({...task, runId: "cleared-fixture"}).ok, true);
  assert.ok(calls[0].args.includes('model_provider="openai"'));
});

await test("G02b lost ownership prevents launch and state mutation", ({root}) => {
  const {dir} = addJob(root);
  const sup = supervisor(root, {executor: {runPackage: () => assert.fail("launch after lease loss")}});
  sup.heartbeat = () => write(root, "production/jobs/fixture-job/.supervisor-lease/owner.json", {
    instanceId: "peer-owner", pid: 404, heartbeatAt: new Date().toISOString()
  });
  assert.equal(sup.run().status, "leased");
  assert.equal(read(root, "production/jobs/fixture-job/.supervisor-lease/owner.json").instanceId, "peer-owner");
  assert.equal(read(root, "production/jobs/fixture-job/job.json").state.failure, undefined);
});

await test("G04b drain arriving at the launch boundary stops admission", ({root}) => {
  addJob(root);
  const sup = supervisor(root, {executor: {runPackage: () => assert.fail("launch after drain")}});
  const heartbeat = sup.heartbeat.bind(sup);
  sup.heartbeat = dir => {
    heartbeat(dir);
    write(root, "build/runtime/autopilot_drain_request.json", {schemaVersion: 1, requestId: "boundary-drain", supervisorPid: process.pid});
  };
  assert.equal(sup.run().status, "drain-requested");
  assert.equal(acknowledgeAutopilotDrain(root, process.pid).status, "drained");
});

await test("G08b undeclared script refuses before launch", ({root}) => {
  const {job} = addJob(root);
  assert.throws(() => pStageInvocation({stage: {...map.stages[0], script: "fixture:unapproved"}, episode, job: "production/jobs/fixture-job"}), /declared stage/);
});

await test("G10b forged COMPLETE result cannot replace receipt and gate", ({root}) => {
  const {job} = addJob(root), runId = `run-v1-${"a".repeat(64)}`, stageRunId = "fake-complete";
  const sup = supervisor(root, {executor: {runPackage: () => {
    write(root, `build/runtime/pipeline/${episode}/runs/${runId}/stages/P00/attempts/${stageRunId}/result.json`, {
      schemaVersion: "PipelineStageResultV1", episodeId: episode, jobId: job.jobId, runId, stageId: "P00", stageRunId,
      status: "COMPLETE", receiptPath: `build/runtime/pipeline/${episode}/receipts/P00.json`, receiptHash: `sha256:${"b".repeat(64)}`, error: null, nextEligibleAt: null
    });
    return {ok: true};
  }}});
  assert.equal(sup.run().status, "failed", "W309 v2 4.3 independently validates receipt and gate after the child");
  assert.equal(sup.inspectBoundary().boundary.id, "P00");
});

await test("base P supervisor refuses dispatch when independent prerequisites fail", ({root}) => {
  const {job} = addJob(root), calls=[];
  // Deliberately use the unmodified base class: a fixture subclass cannot stand in for readiness here.
  const base = new AutopilotSupervisor({root,executor:{runPackage:options=>{calls.push(options);return {ok:true};}},reasoningAdapter:{},gitHead:()=>"a".repeat(40),getEngineTreeHash:()=>"b".repeat(64)});
  const result=base.run();
  assert.equal(result.reason,"P_PREREQUISITES_UNREADY");
  assert.equal(calls.length,0);
  assert.ok(result.readiness.summary.blockingIds.length>1);
  assert.equal(read(root,"production/jobs/fixture-job/job.json").state.failure,undefined);
  assert.equal(job.episode,episode);
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1295-1295.
await test("G06c heartbeat provenance", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const runId="11111111-1111-4111-8111-111111111111",at="2026-08-14T10:00:00.000Z",later="2026-08-14T10:00:15.000Z",active={runId,stage:"P03",status:"started",agent:"codex",episode:`${episode}`,pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"author archive research queries",command:["npm.cmd","run","fixture"],details:{approvedScript:"fixture"}},prior={schemaVersion:1,project:"fixture",episode:`${episode}`,updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[{...active,event:"started"}]},running={...active,status:"running",updatedAt:later,note:"still authoring"},next={...prior,updatedAt:later,active:{[runId]:running},history:prior.history},observe=(journal,status)=>({journal,status,journalSha:crypto.createHash("sha256").update(JSON.stringify(journal)).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")}),before=observe(prior,renderStageStatus(prior,{nowMs:Date.parse(at),isRunAlive:()=>true})),after=observe(next,renderStageStatus(next,{nowMs:Date.parse(later),isRunAlive:()=>true})),beforeFiles=new Map([["build/stage_journal.json",before.journalSha],["build/STAGE_STATUS.md",before.statusSha]]),afterFiles=new Map([["build/stage_journal.json",after.journalSha],["build/STAGE_STATUS.md",after.statusSha],[`research/${episode}/archive_queries.json`,"declared"]]),remove=({run=runId,b=before,a=after,files=afterFiles,changed=[`research/${episode}/archive_queries.json`,"build/stage_journal.json","build/STAGE_STATUS.md"]}={})=>removeVerifiedCurrentStageHeartbeat({root,runId:run,before:b,after:a,beforeFiles,afterFiles:files,changed});assert.deepEqual(remove(),[`research/${episode}/archive_queries.json`],"reasoning heartbeat provenance permits a declared artifact plus active-row update");const journalTamper=observe({...next,lastFailure:{runId:"other",status:"failed"}},after.status);assert(remove({a:journalTamper,files:new Map([["build/stage_journal.json",journalTamper.journalSha],["build/STAGE_STATUS.md",journalTamper.statusSha]])}).includes("build/stage_journal.json"),"reasoning heartbeat provenance journal tamper fails closed as protected");const statusTamper=observe(next,`${after.status}\nTAMPERED`);assert(remove({a:statusTamper,files:new Map([["build/stage_journal.json",statusTamper.journalSha],["build/STAGE_STATUS.md",statusTamper.statusSha]])}).includes("build/STAGE_STATUS.md"),"reasoning heartbeat provenance status tamper fails closed as protected");assert(remove({changed:[`research/${episode}/archive_queries.json`,"runtime/unrelated.txt","build/stage_journal.json","build/STAGE_STATUS.md"]}).includes("runtime/unrelated.txt"),"reasoning heartbeat provenance leaves unrelated runtime files unauthorized");assert(remove({run:""}).includes("build/stage_journal.json"),"reasoning heartbeat provenance requires STAGE_RUN_ID");}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1382-1382.
await test("G08c Windows launcher resolution", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const fakePs1=path.join(root,"fake codex.ps1"),fakeExe=path.join(root,"fake codex.exe"),fakeCmd=path.join(root,"fake codex.cmd"),spaceDir=path.join(root,"launcher with spaces"),spacePs1=path.join(spaceDir,"codex.ps1");fs.mkdirSync(spaceDir);for(const file of [fakePs1,fakeExe,fakeCmd,spacePs1])fs.writeFileSync(file,"# fixture");let resolved=resolveCodexLauncher({configuredPath:fakePs1,platform:"win32"});assert.equal(resolved.executable,"powershell.exe","53 configured Codex ps1 resolves through PowerShell");assert.deepEqual(resolved.prefixArgs.slice(0,5),["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"],"54 Codex PowerShell launch uses argv, not source text");assert.equal(resolved.prefixArgs[5],fakePs1,"55 explicit ps1 remains exact argv");resolved=resolveCodexLauncher({configuredPath:fakeExe,platform:"win32"});assert.equal(resolved.executable,fakeExe,"56 explicit exe launches directly");resolved=resolveCodexLauncher({configuredPath:fakeCmd,platform:"win32"});assert.equal(resolved.runnable,false,"57 explicit cmd fails closed");const lookup=query=>({status:0,stdout:query==="codex.exe"?"":query==="codex.ps1"?`${spacePs1}\r\n`:""});resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:lookup});assert.equal(resolved.launcher,spacePs1,"58 fallback ps1 keeps resolved absolute path");assert.equal(resolved.executable,"powershell.exe","59 fallback ps1 uses PowerShell");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.exe"?`${fakeExe}\n`:""})});assert.equal(resolved.launcher,fakeExe,"60 fallback exe keeps resolved absolute path");assert.equal(resolved.executable,fakeExe,"61 fallback exe is native");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:query=>({status:0,stdout:query==="codex.cmd"?`${fakeCmd}\n`:""})});assert.equal(resolved.runnable,false,"62 cmd-only fallback fails closed");assert.notEqual(resolved.launcher,"codex","63 cmd-only fallback never returns bare codex");resolved=resolveCodexLauncher({configuredPath:"",platform:"win32",where:()=>({status:1,stdout:""})});assert.equal(resolved.found,false,"64 missing fallback is unavailable");const source=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/autopilot_supervisor.mjs"),"utf8");assert(!source.includes("shell:true"),"65 resolver never enables shell:true");fs.rmSync(path.dirname(spacePs1),{recursive:true,force:true});for(const file of [fakePs1,fakeExe,fakeCmd])fs.rmSync(file);}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1388-1398.
await test("G06d spend-ledger scope", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{
  const r=proofRoot(),relative="build/analytics/llm_spend.jsonl",before=new Map(),after=new Map();
  const ledger=path.join(r,relative);fs.mkdirSync(path.dirname(ledger),{recursive:true});fs.writeFileSync(ledger,`${JSON.stringify({at:new Date().toISOString(),task:"creative-storyboard-intent-draft",episode:`${episode}`,provider:"claude-local",model:"claude-opus-5-5",creativeCallReservation:true,outcome:"reserved"})}\n`);
  after.set(relative,sha256File(r,relative));
  const result={launcher:"llm-client-creative-author",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]};
  const verified=removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative,"build/tools/hostile.mjs"]});
  assert.equal(verified.ok,true,"creative-author spend-ledger writes are hash-verified infrastructure evidence");
  assert.deepEqual(verified.changed,["build/tools/hostile.mjs"],"the allow-listed ledger write is removed while unrelated protected mutations remain visible");
  assert.equal(removeVerifiedWorkerInfrastructure({root:r,result:{...result,infrastructureWrites:[{...result.infrastructureWrites[0],path:"build/tools/hostile.mjs"}]},before,after,changed:[relative]}).ok,false,"creative-author route cannot declare another infrastructure path");
  fs.rmSync(r,{recursive:true,force:true});
}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1454-1463.
await test("G02c repeated lease handoff", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// One supervisor instance may release, reclaim and release the same job again; the second handoff must not
 // collide with the first archive (it deadlocked Video 1: every pass returned "leased", 2026-09-26).
 const r=proofRoot(),dir=path.join(r,"production/jobs","double-release");fs.mkdirSync(dir,{recursive:true});
 const owner=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"twice",processId:43001,isProcessAlive:()=>true});
 let t=Date.parse("2026-09-26T17:40:00Z");owner.now=()=>t;
 assert.equal(owner.acquireLease(dir,{},racePolicy),true);owner.releaseLease(dir,"terminal-repair-ineligible");
 assert.equal(owner.acquireLease(dir,{},racePolicy),true,"the releasing instance can reclaim its own released lease");t+=300000;owner.releaseLease(dir,"terminal-repair-ineligible");
 const next=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"next",processId:43002,isProcessAlive:()=>true});
 assert.equal(next.acquireLease(dir,{},racePolicy),true,"a second release by the same instance hands off instead of deadlocking");
 fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1464-1464.
await test("G02d forged lease release", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot(),dir=path.join(r,"production/jobs","malformed-release");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"A",pid:42001,heartbeatAt:new Date().toISOString(),released:true,release:{instanceId:"B",pid:42001,reason:"engine-not-ready",releasedAt:new Date().toISOString()}}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"B",processId:42002,isProcessAlive:()=>false});assert.equal(contender.acquireLease(dir,{},racePolicy),false,"PID-reuse or malformed release provenance fails closed");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 1465-1465.
await test("G02e unknown owner liveness", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot(),dir=path.join(r,"production/jobs","unknown-liveness");fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"unknown",pid:43001,heartbeatAt:"1970-01-01T00:00:00.000Z"}));const contender=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{},instanceId:"contender",processId:43002,now:()=>Date.parse("2026-08-14T00:00:00.000Z"),isProcessAlive:()=>true});assert.equal(contender.acquireLease(dir,{},racePolicy),false,"unknown liveness is treated as live and fails closed");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2171-2171.
await test("G06e disk scope enforcement", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),workflow={outerSupervisor:{workflow:[{id:"author",kind:"author",artifact:"build/allowed.json"}]}};let runNumber=0;const run=fn=>{const jobId=`scope-${++runNumber}`,dir=path.join(r,"production/jobs",jobId),job={jobId,episode:`${episode}`};fs.mkdirSync(dir,{recursive:true});return new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:{run:task=>{fn(task);return {ok:true,changedFiles:[]};}}}).executeWorkflow(workflow,job,dir,policy);};assert.equal(run(task=>writeAt(r,task.allowedArtifacts[0],"ok")).ok,true,"allowed artifact write passes");assert.equal(run(task=>{writeAt(r,task.allowedArtifacts[0],"ok3");writeAt(r,"build/doctor/report.json","{}");writeAt(r,"build/STAGE_STATUS.md","status");}).ok,true,"a concurrent doctor/status write is not charged to the worker");assert.equal(run(task=>{writeAt(r,task.allowedArtifacts[0],"ok2");writeAt(r,"build/unrelated.json","bad");}).classification,"episode-repairable","unrelated episode write fails closed");assert.equal(run(()=>writeAt(r,"build/tools/hostile.mjs","bad")).classification,"engineering-repair-required","protected source write requires engineering repair");assert.equal(run(()=>writeAt(r,"production/jobs/other/job.json","bad")).classification,"engineering-repair-required","job-control mutation is observed despite fake changedFiles claim");assert(snapshotFiles(r).has("production/jobs/other/job.json"),"control plane is included in snapshots");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2172-2172.
await test("G06f bounded author instruction", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const step={id:"bounded-author",kind:"author",artifact:"build/out.json",instruction:"Preserve exact input bindings."},task=taskFor(step,{id:"P07"},{episode:`${episode}`,jobId:"instruction"},"job-dir",{tier:"cheap"});assert.equal(task.artifactContract.instruction,step.instruction,"reasoning task receives the map-declared bounded author instruction");}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2173-2173.
await test("G06g input envelope identity", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot();writeAt(r,"inputs/a.md","same authoritative text");writeAt(r,"inputs/b.md","same authoritative text");writeAt(r,"inputs/large.md","x".repeat(100));const envelope=inputEvidenceEnvelope(r,["inputs/a.md","inputs/b.md"],`${episode}`,{maxBytes:1000});assert.equal(envelope.evidence[0].content,"same authoritative text","OpenCode input envelope carries exact declared content");assert.equal(envelope.evidence[1].contentRef,"inputs/a.md","identical hash-bound inputs are deduplicated");assert.equal(envelope.requiresFileAccess,false);const oversized=inputEvidenceEnvelope(r,["inputs/large.md"],`${episode}`,{maxBytes:10});assert.equal(oversized.requiresFileAccess,true,"oversized evidence routes to a file-capable worker instead of truncating");assert.equal(Object.hasOwn(oversized.evidence[0],"content"),false,"oversized evidence is never silently truncated");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2174-2174.
await test("G06h telemetry hash binding", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/worker_pool_state.json",file=path.join(r,relative),before=new Map(),after=new Map();writeAt(r,relative,{schemaVersion:1,models:{"opencode-go/test":{calls:1,failures:1}},taskFailures:{fingerprint:{error:"bounded refusal"}}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]},verified=removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]});assert.equal(verified.ok,true,"trusted OpenCode bridge telemetry is schema/hash verified");assert.deepEqual(verified.changed,[],"verified bridge telemetry is removed from model mutation scope");const malformed={...result,infrastructureWrites:[{...result.infrastructureWrites[0],afterSha256:"0".repeat(64)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result:malformed,before,after,changed:[relative]}).ok,false,"telemetry hash tampering fails closed");assert.deepEqual(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative,"build/runtime/unrelated.json"]}).changed,["build/runtime/unrelated.json"],"unrelated runtime mutation remains visible");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2175-2175.
await test("G03b peer capacity isolation", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot();writeAt(r,"build/config/worker_orchestration.json",{stateFile:"build/runtime/worker_pool_state.json",rateLimitStateFile:"build/runtime/provider_rate_limit_state.json",cacheRoot:"build/runtime/worker_cache"});const relative="build/runtime/provider_rate_limit_state.json",before=new Map(),after=new Map(),reservation={reservationId:"peer-reservation",scopeKey:"account-subscription|peer",kind:"requests",amount:1,expiresAt:Date.now()+60000};writeAt(r,relative,{schemaVersion:1,observations:{},reservations:{[reservation.reservationId]:reservation}});after.set(relative,sha256File(r,relative));const result={launcher:"opencode-go-direct",infrastructureWrites:[{path:relative,beforeSha256:null,afterSha256:after.get(relative)}]};assert.equal(removeVerifiedWorkerInfrastructure({root:r,result,before,after,changed:[relative]}).ok,true,"valid concurrent peer reservations do not create a false engineering failure");assert.equal(isProtectedPath("build/runtime/unmanifested.json"),true,"unmanifested runtime-authority mutations are engineering protected");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2347-2371.
await test("G02f heartbeat history integrity", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{
  const runId="22222222-2222-4222-8222-222222222222", baseMs=Date.parse("2026-08-14T10:00:00.000Z");
  const observation=journal=>{const raw=`${JSON.stringify(journal,null,2)}\n`,active=journal.active?.[runId],status=renderStageStatus(journal,{nowMs:Date.parse(journal.updatedAt),isRunAlive:pid=>pid===active?.pid});return {journal,status,journalSha:crypto.createHash("sha256").update(raw).digest("hex"),statusSha:crypto.createHash("sha256").update(status).digest("hex")};};
  const fixture=({status="started",historyCount=1,note}={})=>{const at=new Date(baseMs).toISOString(),active={runId,stage:"autonomous-recovery",status,agent:"codex",episode:`${episode}`,pid:process.pid,parentRunId:null,startedAt:at,updatedAt:at,next:"stop before P7",command:["node","fixture"],details:{approvedScript:"wassupdoc"}};if(note!==undefined)active.note=note;const filler=Array.from({length:Math.max(0,historyCount-1)},(_,i)=>({runId:`filler-${i}`,stage:"fixture",status:"completed",updatedAt:new Date(baseMs-500000+i).toISOString(),event:"completed"}));return {schemaVersion:1,project:"fixture",episode:`${episode}`,updatedAt:at,lastCompleted:null,active:{[runId]:active},history:[...filler,{...active,event:status}]};};
  const advance=(prior,count,notes=[])=>{const next=structuredClone(prior);for(let i=0;i<count;i++){const current=next.active[runId],updatedAt=new Date(baseMs+(i+1)*15000).toISOString(),event={...current,status:"running",updatedAt};if(notes[i])event.note=notes[i];next.active[runId]=event;next.updatedAt=updatedAt;}return next;};
  for(const count of [1,2,3,6,33]){const prior=fixture(),next=advance(prior,count);assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,`${count} canonical parent heartbeat(s) pass`);}
  {const prior=fixture({historyCount:499}),next=advance(prior,600);assert.equal(next.history.length,499,"600 heartbeats leave stage event history unchanged");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"heartbeat storm updates only the active row");}
  {const prior=fixture({status:"running",note:"carried"}),next=advance(prior,2,[undefined,"updated"]);assert.equal(next.active[runId].note,"updated","heartbeat carries and may update the active note");assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after:observation(next)}),true,"running prior and note carry/update pass");}
  const prior=fixture(),valid=advance(prior,3),passes=(p=prior,n=valid,id=runId)=>verifiedCurrentStageHeartbeat({runId:id,before:observation(p),after:observation(n)});
  assert.equal(passes(prior,valid,""),false,"missing STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"invalid"),false,"invalid STAGE_RUN_ID has no exemption");
  assert.equal(passes(prior,valid,"33333333-3333-4333-8333-333333333333"),false,"wrong environment runId has no exemption");
  {const bad=structuredClone(prior);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(bad,valid),false,"embedded runId differing from map key fails");}
  {const bad=structuredClone(valid);bad.active[runId].runId="44444444-4444-4444-8444-444444444444";assert.equal(passes(prior,bad),false,"final embedded runId differing from map key fails");}
  {const bad=structuredClone(prior);bad.active[runId].pid="not-a-pid";assert.equal(passes(bad,valid),false,"malformed prior parent state fails closed");}
  {const bad=structuredClone(prior);bad.active[runId].event="started";assert.equal(passes(bad,valid),false,"noncanonical active-run fields fail closed");}
  {const bad=structuredClone(valid);bad.history.push({...bad.active[runId],event:"running"});assert.equal(passes(prior,bad),false,"heartbeat history insertion fails");}
  for(const status of ["parked","completed","failed"]){const bad=fixture({status});assert.equal(passes(bad,advance(bad,1)),false,`${status} prior state cannot receive exemption`);}
  {const bad=structuredClone(valid);bad.history[0].event="running";assert.equal(passes(prior,bad),false,"event history tampering fails");}
  {const bad=structuredClone(valid);bad.active[runId].updatedAt=new Date(baseMs-1).toISOString();bad.updatedAt=bad.active[runId].updatedAt;assert.equal(passes(prior,bad),false,"heartbeat timestamp regression fails");}
  {const bad=structuredClone(valid);bad.updatedAt=new Date(baseMs-1).toISOString();assert.equal(passes(prior,bad),false,"journal updatedAt inconsistency fails");}
  {const bad={...valid,lastFailure:{runId:"other",status:"failed"}};assert.equal(passes(prior,bad),false,"unrelated journal field tamper fails");}
  {const after=observation(valid);after.status+="\nTAMPER";assert.equal(verifiedCurrentStageHeartbeat({runId,before:observation(prior),after}),false,"arbitrary status tamper fails");}
  assert.equal(observation(valid).status,renderStageStatus(valid,{nowMs:Date.parse(valid.updatedAt),isRunAlive:()=>true}),"exact canonical status rendering is required");
}
});

// W309 v2 4.3: preserve generic helper assertions from legacy lines 2375-2402.
await test("G06i workflow heartbeat races", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{
  const runScenario=({heartbeats=0,raceBefore=false,raceAfter=false,transientWindow=false,transientRename=false,mutation=null,deferred=false}={})=>{
    const r=proofRoot(),jobDir=path.join(r,"production/jobs/heartbeat-workflow");fs.mkdirSync(jobDir,{recursive:true});writeAt(r,"production/jobs/heartbeat-workflow/job.json",{jobId:"heartbeat-workflow",episode:`${episode}`,state:{status:"running"}});writeAt(r,"build/episode_cursor.json",{schemaVersion:2,episode:`${episode}`});
    const tracker=beginStage("autonomous-recovery",{root:r,episode:`${episode}`,next:"stop before P7",command:["node","fixture"]}),previous=process.env.STAGE_RUN_ID;process.env.STAGE_RUN_ID=tracker.runId;
    let beforeSeen=false,afterSeen=false;
    const observeChanges=phase=>{
      if(phase==="before"&&raceBefore&&!beforeSeen){beforeSeen=true;tracker.heartbeat("race before generic snapshot");}
      if(phase==="after"&&raceAfter&&!afterSeen){afterSeen=true;tracker.heartbeat("race after control observation");}
      if(phase==="before"&&transientWindow){const active=readStageJournal(r).active[tracker.runId],files=["build/stage_journal.json.lock",`build/stage_journal.json.${active.pid}.tmp`,`build/STAGE_STATUS.md.${active.pid}.tmp`];for(const file of files)writeAt(r,file,"canonical transient fixture");const snap=snapshotFiles(r);for(const file of files)fs.rmSync(path.join(r,file),{force:true});return snap;}
      return snapshotFiles(r);
    };
    const adapter={run:task=>{if(!deferred)writeAt(r,task.allowedArtifacts[0],{episode:`${episode}`,queries:["fixture"]});for(let i=0;i<heartbeats;i++){const rename=fs.renameSync;let injected=false;if(transientRename)fs.renameSync=(from,to)=>{if(!injected&&to===path.join(r,"build","stage_journal.json")){injected=true;throw Object.assign(new Error("transient Windows rename"),{code:"EPERM"});}return rename(from,to);};try{tracker.heartbeat("child process still running");}finally{fs.renameSync=rename;}if(transientRename)assert.equal(injected,true,"heartbeat journal rename received one EPERM");}mutation?.({r,task,tracker});const paths=reasoningSidecarPaths(task,r),result={ok:!deferred,status:deferred?"deferred-rate-limit":undefined,runId:task.runId,taskFile:paths[0],resultFile:paths[1]};writeAt(r,paths[0],task);writeAt(r,paths[1],result);return result;}};
    const stage={id:"P03",outerSupervisor:{workflow:[{id:"author-research-queries",kind:"author",artifact:`research/${episode}/archive_queries.json`}]}},job={jobId:"heartbeat-workflow",episode:`${episode}`},result=new AutopilotSupervisor({root:r,executor:{},reasoningAdapter:adapter,observeChanges}).executeWorkflow(stage,job,jobDir,JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))));
    if(previous===undefined)delete process.env.STAGE_RUN_ID;else process.env.STAGE_RUN_ID=previous;
    fs.rmSync(r,{recursive:true,force:true});return result;
  };
  const six=runScenario({heartbeats:6});assert.equal(six.ok,true,"real workflow accepts six canonical parent heartbeats");assert.deepEqual(six.reasoningRuns[0].changedFiles,[`research/${episode}/archive_queries.json`],"workflow evidence retains only declared artifact after sidecar and heartbeat provenance");
  assert.equal(runScenario({heartbeats:1,transientRename:true}).ok,true,"one Windows EPERM during heartbeat rename retries without losing the workflow");
  assert.equal(runScenario({raceBefore:true}).ok,true,"heartbeat between control-before and generic-before snapshot passes");
  assert.equal(runScenario({raceAfter:true}).ok,true,"heartbeat between control-after and generic-after snapshot passes");
  assert.equal(runScenario({transientWindow:true}).ok,true,"exact current-parent lock/temp atomic-write window is isolated");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.tmp","bad")}).classification,"episode-repairable","unrelated tmp mutation remains observable");
  assert.equal(runScenario({mutation:({r})=>writeAt(r,"runtime/unrelated.lock","bad")}).classification,"episode-repairable","unrelated lock mutation remains observable");
  assert.equal(runScenario({heartbeats:1,mutation:({r})=>{const file=path.join(r,"build/stage_journal.json"),journal=JSON.parse(fs.readFileSync(file));journal.lastFailure={runId:"hostile",status:"failed"};fs.writeFileSync(file,`${JSON.stringify(journal,null,2)}\n`);}}).classification,"engineering-repair-required","valid heartbeat plus control-plane tamper remains an engineering violation");
  const statusTamper = runScenario({mutation:({r})=>fs.appendFileSync(path.join(r,"build/STAGE_STATUS.md"),"\nHOSTILE STATUS")});assert.equal(statusTamper.classification,"engineering-repair-required",`arbitrary status tamper remains an engineering violation: ${JSON.stringify(statusTamper)}`);
  assert.equal(runScenario({raceBefore:true,mutation:({r})=>writeAt(r,"build/unrelated.json","bad")}).classification,"episode-repairable","actual model mutation remains visible during snapshot race");
  assert.equal(runScenario({deferred:true}).status,"deferred-rate-limit","clean provider defer remains honored");
  assert.equal(runScenario({deferred:true,mutation:({r})=>writeAt(r,"runtime/deferred-tamper.json","bad")}).classification,"episode-repairable","provider defer cannot conceal an unrelated mutation");
}
});

await test("G10c intake publication, lexical claims and incomplete siblings", ({root, policy}) => {
  const sup = noLegacy(supervisor(root));
  write(root, "production/inbox/aaa-incomplete/narration.mp3", "pending");
  addJob(root, {jobId: "bbb-ready", inbox: true});
  addJob(root, {jobId: "ccc-ready", ep: otherEpisode, inbox: true});
  const hidden = addJob(root, {jobId: "hidden-job", inbox: true});
  fs.renameSync(hidden.dir, path.join(root, "production/inbox/.hidden-job"));
  assert.equal(sup.claim(policy), path.join(root, "production/jobs/bbb-ready"));
  assert.ok(fs.existsSync(path.join(root, "production/inbox/aaa-incomplete")));
  assert.ok(fs.existsSync(path.join(root, "production/inbox/ccc-ready")));
  assert.ok(fs.existsSync(path.join(root, "production/inbox/.hidden-job")));
  assert.equal(fs.existsSync(path.join(root, "production/reservations")), false, "claim scan does not reserve incomplete work");
  assert.equal(sup.run({stopBefore: "P00"}).status, "stopped-before");
});

await test("G10d hidden and incomplete intake are read-only until publication", ({root, policy}) => {
  write(root, "production/inbox/.hidden/job.json", {jobId: "hidden"});
  const sup = supervisor(root);
  assert.equal(sup.claim(policy), null);
  write(root, "production/inbox/visible/narration.mp3", "pending");
  const result = sup.claim(policy);
  assert.equal(result.status, "waiting-intake");
  assert.equal(result.jobDir, path.join(root, "production/inbox/visible"));
  assert.equal(fs.existsSync(path.join(root, "production/reservations")), false);
});

await test("G10e BOM input and canonical P startup transport", ({root}) => {
  const {job, dir} = addJob(root);
  write(root, "production/jobs/fixture-job/job.json", "\ufeff" + JSON.stringify(job));
  assert.equal(validateManifest(root, dir).jobId, job.jobId);
  assert.equal(supervisor(root).run({stopBefore: "P00"}).stage, "P00");
  const calls = [], executor = createAutopilotExecutor({root, npmExecPath: "fixture-npm-cli.js", env: {},
    spawn: (file,args,options) => { calls.push({file,args,options}); return {status: 0}; }});
  assert.equal(executor.startup({job,jobDir:dir,policy:readPolicy(root)}).ok, true);
  assert.deepEqual(calls[0].args.slice(1), ["run","p00","--","--episode",episode,"--job","production/jobs/fixture-job"]);
  assert.equal(calls[0].options.shell, false);
  assert.equal(calls.length, 1);
});

await test("G10f malformed manifests retain evidence and cannot launch", ({root}) => {
  const {dir} = addJob(root), bad = "{not-json";
  write(root, "production/jobs/fixture-job/job.json", bad);
  const sup = supervisor(root, {executor:{runPackage: () => assert.fail("invalid manifest launch")}});
  assert.equal(sup.run().status, "failed-nonretryable");
  const saved = read(root, "production/jobs/fixture-job/job.json");
  assert.equal(saved.failure.classification, "invalid-manifest");
  assert.equal(fs.readFileSync(path.join(dir, saved.failure.originalManifest.path), "utf8"), bad);
  assert.equal(fs.existsSync(path.join(root, "production/reservations")), false);
  const before = digest(root);
  assert.equal(supervisor(root, {instanceId:"peer",isProcessAlive:()=>true}).run().status, "leased");
  assert.deepEqual(digest(root), before);
});

await test("G10g missing and semantically invalid manifests fail closed", ({root}) => {
  const {job, dir} = addJob(root);
  fs.rmSync(path.join(dir, "job.json"));
  const sup = supervisor(root, {executor:{runPackage: () => assert.fail("missing manifest launch")}});
  assert.equal(sup.run().status, "failed-nonretryable");
  assert.equal(read(root, "production/jobs/fixture-job/job.json").failure.originalManifest.missing, true);
  write(root, "production/jobs/fixture-job/job.json", {...job, inputs:{audio:"missing.mp3",script:"script.md"}});
  assert.equal(sup.run().status, "failed-nonretryable");
  assert.equal(read(root, "production/jobs/fixture-job/job.json").failure.classification, "invalid-manifest");
  assert.equal(fs.existsSync(path.join(root, "production/reservations")), false);
});

// W309 v2 4.3: retained helper safety from legacy lines 2179-2179; never a selectable S dispatch.
await test("G12b bounded validator repair", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","validator-repair");fs.mkdirSync(dir,{recursive:true});const job={jobId:"validator-repair",episode:`${episode}`};let validations=0;const tasks=[];const executor={runPackage:()=>++validations===1?{ok:false,classification:"episode-repairable",error:"item01: sourceIds missing"}:{ok:true}};const adapter={run:task=>{tasks.push(task);writeAt(r,task.allowedArtifacts[0],task.repairContext?"repaired with source binding":"initial invalid draft");return {ok:true};}};const workflow={persistentSupervisor:{workflow:[{id:"author-script-evidence",kind:"author",artifact:"scripts/EP###/beats.json"},{id:"validate-script-evidence",kind:"deterministic-validator",packageScript:"fixture:validate",args:[]}]}};const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);assert.equal(result.ok,true,"validator repair succeeds only after a changed in-scope artifact");assert.equal(validations,2,"validator runs once, then exactly once after repair");assert.equal(tasks.length,2,"repair reuses the bounded reasoning adapter");assert.equal(tasks[1].repairContext.validator,"fixture:validate","repair receives canonical validator identity");assert.match(tasks[1].repairContext.error,/sourceIds missing/,"repair receives exact validator failure");assert.deepEqual(tasks[1].allowedArtifacts,[`scripts/${episode}/beats.json`],"repair scope remains producer-declared");assert.equal(result.reasoningRuns.at(-1).kind,"episode-artifact-repair","repair is recorded distinctly");fs.rmSync(r,{recursive:true,force:true});}
});

// W309 v2 4.3: retained helper safety from legacy lines 2190-2201; never a selectable S dispatch.
await test("G12c producer repair ordering", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// A validator-driven author repair re-runs the deterministic producers between author and validator (S06 script:bind)
 // before re-validating; otherwise the validator saw stale derived evidence (Video 1, 2026-09-27).
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","repair-rebind");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"repair-rebind",episode:`${episode}`},calls=[];let validations=0;
  const executor={runPackage:({script})=>{calls.push(script);if(script==="fixture:validate")return ++validations===1?{ok:false,classification:"episode-repairable",error:"unbound claim"}:{ok:true};return {ok:true};}};
  const adapter={run:task=>{writeAt(r,task.allowedArtifacts[0],task.repairContext?"repaired":"draft");return {ok:true};}};
  const workflow={persistentSupervisor:{workflow:[{id:"author",kind:"author",artifact:"scripts/EP###/beats.json"},{id:"bind",kind:"deterministic-producer",packageScript:"fixture:bind",args:[]},{id:"validate",kind:"deterministic-validator",packageScript:"fixture:validate",args:[]}]}};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,true,"repair + rebind + revalidate succeeds");
  assert.deepEqual(calls,["fixture:bind","fixture:validate","fixture:bind","fixture:validate"],"bind re-runs after the author repair, before re-validation");
  fs.rmSync(r,{recursive:true,force:true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2202-2218; never a selectable S dispatch.
await test("G03c rejected validator releases creative capacity", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// A resolver-invalid validator blocker releases the immediately preceding creative reservation as an engine defect.
  const r=proofRoot(),dir=path.join(r,"production/jobs","false-blocker-release"),job={jobId:"false-blocker-release",episode:`${episode}`},revision="a".repeat(64);fs.mkdirSync(dir,{recursive:true});
  const workflow={persistentSupervisor:{workflow:[
    {id:"author-media-plan-intent",kind:"producer",artifact:"build/media_plan_creative_intent.json"},
    {id:"bind-media-plan-intent",kind:"deterministic-validator",packageScript:"fixture:bind-intent",args:["EP###"]},
  ]}};
  let authorRunId=null;
  const adapter={run:task=>{authorRunId=task.runId;writeAt(r,task.allowedArtifacts[0],"draft");return {ok:true};}};
  const executor={runPackage:()=>{assert.ok(authorRunId);const reservation=reserveCreativeCall(r,{episode:job.episode,taskName:"creative-media-plan-intent-draft",maxCalls:3,routeRevisionId:revision,runId:authorRunId});assert.equal(reservation.ok,true);return {ok:false,classification:"false-blocker-suspect",error:"fixture used an independent literal target",gateExpectation:{value:50,source:{kind:"literal",path:"fixture"}}};}};
  const result=new AutopilotSupervisor({root:r,executor,reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,readAt(r,"production/SUPERVISOR_POLICY.json"));
  assert.equal(result.ok,false,"an unresolved validator expectation remains fail-closed");
  const ledger=fs.readFileSync(path.join(r,"build/analytics/llm_spend.jsonl"),"utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(creativeCallsUsed(r,{episode:job.episode,taskName:"creative-media-plan-intent-draft",routeRevisionId:revision}),0,`discarded author output no longer occupies this run's creative ceiling: ${JSON.stringify({result,ledger})}`);
  const release=ledger.find(row=>row.creativeCallRelease===true);
  assert.equal(release.classification,"engine-defect");assert.equal(release.reason,"validator-false-blocker-suspect");
  fs.rmSync(r,{recursive:true,force:true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2220-2263; never a selectable S dispatch.
await test("G12d completed author repair", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{
  const r = proofRoot(), policy = readAt(r, "production/SUPERVISOR_POLICY.json"), dir = path.join(r, "production/jobs", "s09-validator-retry"), episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), jobId = "s09-validator-retry";
  for (const name of ["media_flow.json", "media_flow_selection.json"]) {
    const destination = path.join(r, "build/config", name);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(process.cwd(), "build/config", name), destination);
  }
  policy.creativeAuthor.maxCallsPerEpisode["creative-media-plan-intent-draft"] = 3;
  writeAt(r, "production/SUPERVISOR_POLICY.json", policy);
  const routing = readAt(r, "build/config/llm_routing.json");
  routing.tasks["creative-media-plan-intent-draft"] = {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 16000};
  writeAt(r, "build/config/llm_routing.json", routing);
  const workflow = {id: "P03", persistentSupervisor: {workflow: [
    {id: "author-media-plan-intent", kind: "author", owner: "creative-author", creativeAuthorTask: "creative-media-plan-intent-draft", artifact: "build/media_plan_creative_intent.json"},
    {id: "author-media-plan", kind: "deterministic-producer", artifact: "build/media_plan.json", packageScript: "fixture:media-plan-author", args: ["EP###"]},
    {id: "bind-media-plan-intent", kind: "deterministic-validator", packageScript: "fixture:bind-intent", args: ["EP###"]},
  ]}};
  fs.mkdirSync(dir, {recursive: true});
  writeAt(r, "build/media_plan_creative_intent.json", "prior thin S09 intent");
  writeAt(r, "build/media_plan.json", "prior derived plan");
  let store = syncWorkflowWorkOrders({root: r, episode, jobId, stage: "P03", workflow: workflow.persistentSupervisor.workflow, at: Date.now()});
  const byStep = Object.fromEntries(Object.values(store.orders).map(order => [order.inputs.stepId, order.id]));
  for (const stepId of ["author-media-plan-intent", "author-media-plan"]) {
    const id = byStep[stepId];
    claimWorkOrder({root: r, episode, jobId, id, owner: "fixture-prior-run"});
    completeWorkOrder({root: r, episode, jobId, id, owner: "fixture-prior-run", result: {ok: true}});
  }
  const calls = [], tasks = [];
  const executor = {runPackage: ({script, args}) => {
    calls.push([script, args]);
    if (script === "fixture:bind-intent" && calls.filter(([name]) => name === script).length === 1) return {ok: false, classification: "episode-repairable", error: "media-plan-intent-unbindable: evidence-intent-too-thin beat-43; rationale-too-thin beat-49"};
    if (script === "fixture:media-plan-author") writeAt(r, "build/media_plan.json", "reproduced from repaired S09 intent");
    return {ok: true};
  }};
  const adapter = {run: task => {tasks.push(task); writeAt(r, task.allowedArtifacts[0], "targeted S09 intent repair"); return {ok: true};}};
  const result = new AutopilotSupervisor({root: r, executor, reasoningAdapter: adapter}).executeWorkflow(workflow, {jobId, episode}, dir, policy);
  assert.equal(result.ok, true, "S09 validator retry repairs the previously completed author artifact");
  assert.equal(tasks.length, 1, "one bounded author repair reopens S09 after its durable completion");
  assert.equal(tasks[0].workflowStep, "author-media-plan-intent-validation-repair");
  assert.match(tasks[0].repairContext.error, /media-plan-intent-unbindable/);
  assert.deepEqual(calls.map(([script]) => script), ["fixture:bind-intent", "fixture:media-plan-author", "fixture:bind-intent"], "the media-plan producer reruns between targeted author repair and bind retry");
  assert.equal(calls[1][1][0], episode, "reopened producer keeps its exact episode argument");
  fs.rmSync(r, {recursive: true, force: true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2264-2304; never a selectable S dispatch.
await test("G12e stale producer resume", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// A current author with nothing to repair must not strand a stale deterministic producer: a new engine release
  // fixed the planner but the reused plan predates it (Video 1 S09, 2026-09-27). Re-run the producer, re-validate.
  const r = proofRoot(), policy = readAt(r, "production/SUPERVISOR_POLICY.json");
  for (const name of ["media_flow.json", "media_flow_selection.json"]) {
    const destination = path.join(r, "build/config", name);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(process.cwd(), "build/config", name), destination);
  }
  policy.creativeAuthor.maxCallsPerEpisode["creative-media-plan-intent-draft"] = 3;
  writeAt(r, "production/SUPERVISOR_POLICY.json", policy);
  const routing = readAt(r, "build/config/llm_routing.json");
  routing.tasks["creative-media-plan-intent-draft"] = {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 16000};
  writeAt(r, "build/config/llm_routing.json", routing);
  const episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), jobId = "stale-producer", dir = path.join(r, "production/jobs", jobId);
  const workflow = {id: "P03", persistentSupervisor: {workflow: [
    {id: "author-media-plan-intent", kind: "author", owner: "creative-author", creativeAuthorTask: "creative-media-plan-intent-draft", artifact: "build/media_plan_creative_intent.json"},
    {id: "author-media-plan", kind: "deterministic-producer", artifact: "build/media_plan.json", packageScript: "fixture:media-plan-author", args: ["EP###"]},
    {id: "validate-media-plan", kind: "deterministic-validator", packageScript: "fixture:validate-plan", args: []},
  ]}};
  fs.mkdirSync(dir, {recursive: true});
  writeAt(r, "build/media_plan_creative_intent.json", "current S09 intent");
  writeAt(r, "build/media_plan.json", "plan from the previous engine release");
  const store = syncWorkflowWorkOrders({root: r, episode, jobId, stage: "P03", workflow: workflow.persistentSupervisor.workflow, at: Date.now()});
  const byStep = Object.fromEntries(Object.values(store.orders).map(order => [order.inputs.stepId, order.id]));
  for (const stepId of ["author-media-plan-intent", "author-media-plan"]) {
    claimWorkOrder({root: r, episode, jobId, id: byStep[stepId], owner: "fixture-prior-run"});
    completeWorkOrder({root: r, episode, jobId, id: byStep[stepId], owner: "fixture-prior-run", result: {ok: true}});
  }
  const calls = [];
  const executor = {runPackage: ({script}) => {
    calls.push(script);
    if (script === "fixture:media-plan-author") writeAt(r, "build/media_plan.json", "plan from the current engine release");
    if (script === "fixture:validate-plan" && !fs.readFileSync(path.join(r, "build/media_plan.json"), "utf8").includes("current engine")) return {ok: false, classification: "episode-repairable", error: "MEDIA PLAN REFUSED: stale plan"};
    return {ok: true};
  }};
  const adapter = {run: task => { writeAt(r, task.allowedArtifacts[0], "current S09 intent"); return {ok: true}; }};
  const result = new AutopilotSupervisor({root: r, executor, reasoningAdapter: adapter}).executeWorkflow(workflow, {jobId, episode}, dir, policy);
  assert.equal(result.ok, true, `a stale reused producer is re-run and the validator passes on the fresh output: ${JSON.stringify({error: result.error, classification: result.classification, calls})}`);
  assert.deepEqual(calls, ["fixture:validate-plan", "fixture:media-plan-author", "fixture:validate-plan"], "producer re-runs between the failed and the passing validation");
  fs.rmSync(r, {recursive: true, force: true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2305-2318; never a selectable S dispatch.
await test("G10h empty producer cannot complete", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// A producer that exits 0 without writing its declared artifact fails the step (repairable) instead of completing it.
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","empty-producer");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"empty-producer",episode:`${episode}`},adapter={run:()=>({ok:true,stdout:"I held the task."})};
  const workflow={persistentSupervisor:{workflow:[{id:"author-evidence-queries",kind:"author",artifact:"research/EP###/evidence_queries.json"}]}};
  const result=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,false,"an empty producer does not complete its step");assert.equal(result.classification,"episode-repairable");assert.match(result.error,/without writing its declared artifact.*I held the task/);
  // A stale artifact left from an earlier run must not satisfy a multi-artifact producer that changed nothing
  // (Video 1 S06: Luna refused, an old narration.txt remained, the step "completed", script:bind failed).
  const multi={persistentSupervisor:{workflow:[{id:"author-script-evidence",kind:"author",artifacts:["scripts/EP###/narration.txt","scripts/EP###/beats.json"]}]}};
  writeAt(r,`scripts/${episode}/narration.txt`,"stale narration from an earlier run");
  const refused=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:{run:()=>({ok:true,stdout:"S06 is blocked; I wrote none of the allowed artifacts."})}}).executeWorkflow(multi,job,dir,policy);
  assert.equal(refused.ok,false,"a producer that changed nothing while a declared artifact is missing does not complete");assert.match(refused.error,/wrote none of the allowed artifacts/);
  fs.rmSync(r,{recursive:true,force:true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2319-2326; never a selectable S dispatch.
await test("G10i BOM output normalization", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{// A producer's declared JSON artifact written with a UTF-8 BOM (PowerShell) is normalized before downstream parsers read it.
  const r=proofRoot(),policy=JSON.parse(fs.readFileSync(path.join(r,"production/SUPERVISOR_POLICY.json"))),dir=path.join(r,"production/jobs","bom-producer");fs.mkdirSync(dir,{recursive:true});
  const job={jobId:"bom-producer",episode:`${episode}`},adapter={run:task=>{writeAt(r,task.allowedArtifacts[0],"﻿"+JSON.stringify({episode:`${episode}`,items:[]}));return {ok:true};}};
  const workflow={persistentSupervisor:{workflow:[{id:"author-evidence-queries",kind:"author",artifact:"research/EP###/evidence_queries.json"}]}};
  const result=new AutopilotSupervisor({root:r,executor:{runPackage:()=>({ok:true})},reasoningAdapter:adapter}).executeWorkflow(workflow,job,dir,policy);
  assert.equal(result.ok,true,result.error);assert.equal(fs.readFileSync(path.join(r,`research/${episode}/evidence_queries.json`),"utf8").charCodeAt(0),"{".charCodeAt(0),"the BOM is stripped from the producer's JSON artifact");
  fs.rmSync(r,{recursive:true,force:true});
}
});

// W309 v2 4.3: retained helper safety from legacy lines 2667-2676; never a selectable S dispatch.
await test("G12f workflow restart checkpoint", ({root, policy}) => {
  const proofRoot=()=>fixture().root, writeAt=write, readAt=read, racePolicy=policy;
{
  const r=proofRoot(),jobDir=path.join(r,"production/jobs/workflow-lifecycle");fs.mkdirSync(jobDir,{recursive:true});
  const policy=readAt(r,"production/SUPERVISOR_POLICY.json"),job={jobId:"workflow-lifecycle",episode:`${episode}`},stage={id:"S19",outerSupervisor:{workflow:[{id:"step-one",kind:"audio-worker",packageScript:"fixture:one"},{id:"step-two",kind:"audio-worker",packageScript:"fixture:two"}]}},calls=[];let secondCalls=0,clock=Date.now();
  const executor={runPackage:call=>{calls.push(call.script);if(call.script==="fixture:two"&&secondCalls++===0)return {ok:false,status:"deferred-rate-limit",classification:"provider-retryable",nextEligibleAt:new Date(clock+60000).toISOString(),error:"fixture defer"};return {ok:true};}};
  const supervisor=new AutopilotSupervisor({root:r,executor,reasoningAdapter:{run:()=>({ok:true})},instanceId:"workflow-fixture",processId:process.pid,now:()=>clock});
  const first=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(first.ok,false,"a deferred workflow step stops the first run");
  const firstStore=loadWorkOrderStore({root:r,episode:`${episode}`,jobId:"workflow-lifecycle"}),firstOrders=Object.values(firstStore.orders);assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-one").status,WorkOrderState.COMPLETED,"completed first step is durable before the defer");assert.equal(firstOrders.find(order=>order.inputs.stepId==="step-two").status,WorkOrderState.DEFERRED,"second step defer is durable");clock=Date.parse(first.nextEligibleAt)+1;
  const second=supervisor.executeWorkflow(stage,job,jobDir,policy);assert.equal(second.ok,true,"resume completes the deferred workflow step");assert.deepEqual(calls,["fixture:one","fixture:two","fixture:two"],"resume skips the completed first step and reruns only the deferred unit");
  const finalStore=loadWorkOrderStore({root:r,episode:`${episode}`,jobId:"workflow-lifecycle"});assert(Object.values(finalStore.orders).every(order=>order.status===WorkOrderState.COMPLETED),"workflow resume leaves every declared unit complete");fs.rmSync(r,{recursive:true,force:true});
}
});

await test("G03d atomic competing reservation claims", ({root, policy}) => {
  let won = false;
  const a = supervisor(root), b = supervisor(root, {beforeReserveMkdir: () => {
    if (!won) { won = true; a.reserve(policy, {jobId:"winner", episode}); }
  }});
  assert.throws(() => b.reserve(policy, {jobId:"loser", episode}), /collision/);
  assert.equal(read(root, `production/reservations/${episode}/reservation.json`).jobId, "winner");
  assert.equal(fs.readdirSync(path.join(root, "production/reservations")).length, 1);
});

await test("G12g eligibility expiration and unknown reset never broaden recovery", ({root, policy}) => {
  const {job, dir} = addJob(root, {state:{deferredWorker:{status:"deferred-p-stage",stage:"P00",nextEligibleAt:null}}});
  let calls=0;
  const sup=noLegacy(supervisor(root,{executor:{runPackage:()=>{calls++;return {ok:false};}}}));
  assert.equal(sup.run().status,"deferred-p-stage");
  assert.equal(calls,0,"unknown credential reset requires new evidence");
  write(root,"production/jobs/fixture-job/job.json",{...job,state:{...job.state,deferredWorker:{status:"deferred-p-stage",stage:"P00",nextEligibleAt:new Date(0).toISOString()}}});
  assert.equal(sup.isClaimable(dir,policy),true);
  assert.equal(sup.run().stage,"P00");
  assert.equal(calls,1,"expired delay resumes exactly the pending boundary");
});

// W309 v2 4.3: retained generic helpers; no S package launch. Legacy 840-845.
await test("G12i a progressed P stage supersedes a recorded failure", () => {
  // EP001 2026-10-22: P00/P01 ran after a repair while job.state stayed repair-required with the old P01 failure.
  const failure = {stage: "P01", classification: "nonretryable", code: "SCHEMA_MISMATCH"};
  assert.deepEqual(pStageProgressStatePatch({status: "repair-required", failure}), {status: "claimed", failure: null});
  assert.deepEqual(pStageProgressStatePatch({status: "failed-nonretryable", failure, pStageStaleCompletion: {stage: "P00"}}), {pStageStaleCompletion: null, status: "claimed", failure: null});
  assert.deepEqual(pStageProgressStatePatch({status: "claimed", pStageStaleCompletion: {stage: "P00"}}), {pStageStaleCompletion: null});
  assert.equal(pStageProgressStatePatch({status: "claimed", failure: null}), null, "a healthy running job needs no write");
  assert.equal(pStageProgressStatePatch({status: "blocked-infrastructure"}), null, "only failure statuses are superseded by progress");
});

await test("G12h persistent watcher delays", () => {
assert.equal(watchDelayFor({status:"progressed"},{nowMs:0}),0,"watcher chains immediately after canonical progress");
assert.equal(watchDelayFor({status:"blocked-infrastructure",nextEligibleAt:"1970-01-01T00:00:05.000Z"},{nowMs:0}),5000,"watcher honors a concrete provider eligibility time");
assert.equal(watchDelayFor({status:"idle"},{nowMs:0}),15000,"idle watcher retains the bounded polling interval");
assert(!WATCH_STOP_STATUSES.includes("idle"),"watcher remains resident across an idle parked boundary");
assert(!WATCH_STOP_STATUSES.includes("blocked-infrastructure"),"watcher remains resident across a provider-blocked boundary");
assert(!WATCH_STOP_STATUSES.includes("repair-required")&&!WATCH_STOP_STATUSES.includes("blocked-engine-defect-repair-pending")&&!WATCH_STOP_STATUSES.includes("failed-nonretryable"),"a repairable or terminal job never kills the unattended watcher");
assert.equal(watchDelayFor({status:"blocked-engine-defect-repair-pending"},{nowMs:0}),300000,"parked engine-defect jobs dispatch a repair on the slow watcher check");
assert.equal(watchDelayFor({status:"failed-nonretryable"},{nowMs:0}),300000,"terminal-looking jobs are re-checked every five minutes");
assert.equal(watchDelayFor({status:"watch-error"},{nowMs:0}),300000,"an unexpected pass exception is retried slowly");
});

// W309 v2 4.3: retained generic helpers; no S package launch. Legacy 1329-1333.
await test("G10j typed package failures", () => {
assert.equal(classifyPackageFailure({status:1},{kind:"deterministic-validator"}),"episode-repairable","39 validator failure is episode-repairable");
assert.equal(classifyPackageFailure({status:1},{kind:"provider-preflight"}),"provider-retryable","39b provider preflight failure blocks infrastructure rather than becoming terminal");
assert.equal(classifyPackageFailure({status:75},{kind:"independent-review",packageScript:"media:review:llm"}),"provider-retryable","rate-limited media review defers instead of becoming terminal");
assert.equal(classifyPackageFailure({status:1,classification:"provider-retryable"},{kind:"package"}),"nonretryable","40 raw process claims are not canonical provider evidence");
assert.equal(classifyPackageFailure({status:1},{kind:"package"}),"nonretryable","41 generic package provider retry is unsupported and fails closed");
});

// W309 v2 4.3: retained generic helpers; no S package launch. Legacy 1366-1366.
await test("G08d launch error identity", () => {
{const synthetic={status:null,signal:null,error:{code:"EINVAL",errno:-4071,syscall:"spawnSync npm.cmd",message:"spawnSync npm.cmd EINVAL"}},failure=packageFailure(synthetic,"prepare:episode",{kind:"package"});assert.equal(failure.classification,"engine-not-ready","45 unstarted child is engine-not-ready");assert.match(failure.error,/launch failed \[EINVAL\]/,"46 spawn error preserves real process code");}
});

// W309 v2 4.3: retained generic helpers; no S package launch. Legacy 2332-2340.
await test("G11c quota interruption and transport classification", () => {
assert.equal(packageFailure({status:75},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,true,"canonical media-review exit 75 remains explicitly provider-deferred");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).classification,"quota-blocked","quota-ledger exit 74 is distinct from provider defer");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).quotaBlocked,true,"quota-ledger exit 74 is marked infrastructure-blocked");
assert.equal(packageFailure({status:74},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,false,"quota-ledger exit 74 cannot become provider-deferred");
assert.equal(statusForFailure("quota-blocked"),"blocked-infrastructure","quota-ledger blocker remains visible as infrastructure");
assert.equal(statusForFailure("blocked-recovery-evidence"),"blocked-infrastructure","missing S15 transport evidence blocks infrastructure instead of replaying the broad reviewer");
assert.equal(packageFailure({status:1},"media:review:llm",{packageScript:"media:review:llm"}).providerDeferred,false,"ordinary media-review failure is not mislabeled rate-limited");
assert.equal(classifyPackageFailure({status:4294967295},{kind:"package",packageScript:"history:strips"}),"interrupted","Windows force-termination remains resumable");
assert.equal(statusForFailure("interrupted"),"claimed","interrupted package does not terminalize the job");
});

if (failures) { process.exitCode = 1; console.error(`test_p_supervisor: FAIL (${failures} groups)`); }
else console.log("test_p_supervisor: PASS (12 safety groups)");
