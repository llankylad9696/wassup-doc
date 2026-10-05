#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, MAX_DISTINCT_INPUT_RETRIES} from "./lib/autopilot_supervisor.mjs";
import {canonicalizeBaselineReport, computeCanonicalReportHash, computeStageInputFingerprint, sha256File, sha256Text} from "./lib/stage_input_fingerprint.mjs";
import {claimWorkOrder,completeWorkOrder,failWorkOrder,loadWorkOrderStore,syncWorkflowWorkOrders,WorkOrderState} from "./lib/work_orders.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

function withFixtureGitDiscoveryCeiling(root, fn) {
  const existed = Object.hasOwn(process.env, "GIT_CEILING_DIRECTORIES");
  const previous = process.env.GIT_CEILING_DIRECTORIES;
  const ceiling = path.dirname(path.resolve(root));
  const entries = (previous || "").split(path.delimiter).filter(Boolean);
  const next = [...new Set([...entries, ceiling])].join(path.delimiter);
  process.env.GIT_CEILING_DIRECTORIES = next;
  try { return fn(); }
  finally {
    if (existed) process.env.GIT_CEILING_DIRECTORIES = previous;
    else delete process.env.GIT_CEILING_DIRECTORIES;
  }
}

{
  const expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  assert.equal(sha256Text("abc"), expected);
  const root = makeTestTempDir("baseline-hash-api-");
  try {
    const fixturePath = write(root, "fixture.bin", "abc");
    assert.equal(await sha256File(fixturePath), expected);
    assert.equal(fs.statSync(fixturePath).size, Buffer.byteLength("abc"));
    const first = `engineCommit: ${"a".repeat(40)}\nbaselineReportHash: ${"1".repeat(64)}\nbody\n`;
    const alternateStoredHash = first.replace("1".repeat(64), "2".repeat(64));
    assert.equal(computeCanonicalReportHash(first), computeCanonicalReportHash(alternateStoredHash));
    const spaced = `baselineReportHash:\t${"3".repeat(64)}  \nbody\n`;
    assert.equal(canonicalizeBaselineReport(spaced), `baselineReportHash:\t${"0".repeat(64)}  \nbody\n`, "canonicalization preserves every non-digest byte");
    assert.notEqual(computeCanonicalReportHash(first), computeCanonicalReportHash(first.replace("body", "Body")));
    write(root, "production/EXECUTION_MAP.json", {stages: [{id: "S05", requires: []}]});
    write(root, "assets/TH_Converted.mp3", "first");
    const fingerprint = gitHead => computeStageInputFingerprint({root, episode: "EP001", stage: "S05", gitHead});
    const priorCeilingExists = Object.hasOwn(process.env, "GIT_CEILING_DIRECTORIES");
    const priorCeiling = process.env.GIT_CEILING_DIRECTORIES;
    const before = withFixtureGitDiscoveryCeiling(root, () => fingerprint("a".repeat(40)));
    assert.equal(before.files["@engine/commit"], "a".repeat(40), "fixture fallback commit is used when Git discovery is bounded");
    assert.equal(Object.hasOwn(process.env, "GIT_CEILING_DIRECTORIES"), priorCeilingExists);
    assert.equal(process.env.GIT_CEILING_DIRECTORIES, priorCeiling);
    assert.throws(() => withFixtureGitDiscoveryCeiling(root, () => { throw new Error("fixture callback"); }), /fixture callback/);
    assert.equal(Object.hasOwn(process.env, "GIT_CEILING_DIRECTORIES"), priorCeilingExists);
    assert.equal(process.env.GIT_CEILING_DIRECTORIES, priorCeiling);
    const alternate = withFixtureGitDiscoveryCeiling(root, () => fingerprint("b".repeat(40)));
    assert.equal(alternate.files["@engine/commit"], "b".repeat(40), "alternate fixture fallback commit is used");
    assert.notEqual(before.sha256, alternate.sha256, "engineCommit is fingerprinted");
    write(root, "assets/TH_Converted.mp3", "second");
    assert.notEqual(before.sha256, fingerprint("a".repeat(40)).sha256, "input artifact content is fingerprinted");
  } finally { removeTempDirSafe(root); }
}

{
  const root = makeTestTempDir("stage-phase-fingerprint-");
  try {
    write(root, "production/EXECUTION_MAP.json", {stages: [{id: "S05"}, {id: "S06"}], phases: [{id: "P2", name: "transcript", steps: ["S05"]}, {id: "P3", name: "script + evidence", steps: ["S06"]}]});
    const transcript = computeStageInputFingerprint({root, episode: "EP001", stage: "S05", gitHead: "fixture-head"});
    const script = computeStageInputFingerprint({root, episode: "EP001", stage: "S06", gitHead: "fixture-head"});
    assert.equal(transcript.stage, "S05", "phase projection does not replace the transcript stage identity");
    assert.equal(script.stage, "S06", "phase projection does not replace the S06 stage identity");
    assert.equal(script.sha256, computeStageInputFingerprint({root, episode: "EP001", stage: {id: "S06"}, gitHead: "fixture-head"}).sha256, "phase grouping does not change the S06 input fingerprint or step identity");
  } finally { removeTempDirSafe(root); }
}

{
  const root = makeTestTempDir("media-flow-release-fingerprint-");
  try {
    fs.mkdirSync(path.join(root, "production"), {recursive: true});
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.copyFileSync(path.join(process.cwd(), "production/EXECUTION_MAP.json"), path.join(root, "production/EXECUTION_MAP.json"));
    const selectionFile = path.join(root, "build/config/media_flow_selection.json");
    fs.copyFileSync(path.join(process.cwd(), "build/config/media_flow_selection.json"), selectionFile);
    const s08Before = computeStageInputFingerprint({root, episode: "EP001", stage: "S08", gitHead: "release-fixture"});
    const s09Before = computeStageInputFingerprint({root, episode: "EP001", stage: "S09", gitHead: "release-fixture"});
    const selection = JSON.parse(fs.readFileSync(selectionFile, "utf8"));
    selection.channelOverrides["titanic-works"].defaultFlowId = "legacy-per-slot-v1";
    fs.writeFileSync(selectionFile, `${JSON.stringify(selection, null, 2)}\n`);
    const s08After = computeStageInputFingerprint({root, episode: "EP001", stage: "S08", gitHead: "release-fixture"});
    const s09After = computeStageInputFingerprint({root, episode: "EP001", stage: "S09", gitHead: "release-fixture"});
    assert.equal(s08After.sha256, s08Before.sha256, "flow adoption preserves the completed S08 boundary");
    assert.notEqual(s09After.sha256, s09Before.sha256, "flow selection is a declared S09 input and opens the downstream source frontier");
    assert.equal(s09After.sha256, computeStageInputFingerprint({root, episode: "EP001", stage: "S09", gitHead: "release-fixture"}).sha256, "the same adopted route produces a stable repeat-guard fingerprint");
  } finally { removeTempDirSafe(root); }
}

{
  const root = makeTestTempDir("s12-engine-output-fingerprint-");
  try {
    write(root, "production/EXECUTION_MAP.json", {stages: [{id: "S12"}]});
    write(root, "build/tools/lib/media_pool_adapter.mjs", "adapter-v1");
    write(root, "build/tools/fetch_history_media.mjs", "consumer-v1");
    write(root, "build/config/provider_capabilities.json", "capabilities-v1");
    const before = computeStageInputFingerprint({root, episode: "EP001", stage: "S12", gitHead: "same-release-head"});
    assert.match(before.files["@engine/s12-output-identity"], /^[a-f0-9]{64}$/);
    write(root, "build/tools/lib/media_pool_adapter.mjs", "adapter-v2");
    const after = computeStageInputFingerprint({root, episode: "EP001", stage: "S12", gitHead: "same-release-head"});
    assert.notEqual(after.sha256, before.sha256, "S12 reuse identity changes when pool output code changes under the same HEAD");
  } finally { removeTempDirSafe(root); }
}

function fixture({retryLimit = 3, failure = null, failureAt = "2026-08-01T00:00:00.000Z", retries = 0, inputRetries = 0} = {}) {
  const root = makeTestTempDir("stage-input-retry-");
  const jobId = "input-retry-fixture";
  const episode = "EP742";
  const creativeAuthor = {schemaVersion: 1, adapter: "llm-client", implementationAdapter: "llm-client", maxCallsPerEpisode: {"creative-storyboard-intent-draft": 1}, failClosed: true, cacheByInputHash: true};
  write(root, "production/SUPERVISOR_POLICY.json", {
    schemaVersion: 1,
    productionMode: "codex-only",
    intakeRoot: "production/inbox",
    activeRoot: "production/jobs",
    completedRoot: "production/completed",
    retryLimit,
    noProgressLimit: 2,
    leaseTimeoutSeconds: 30,
    costPolicy: "build/config/llm_routing.json",
    reasoning: {tier: "cheap", codexModel: "fixture", allowHeavyEscalation: false},
    creativeAuthor,
  });
  write(root, "build/config/llm_routing.json", {ceilings: {productionCeiling: "cheap"}, creativeAuthorRouteAllowlist: ["claude-local/claude-opus-5-5"], tasks: {"creative-storyboard-intent-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 4000}}});
  fs.mkdirSync(path.join(root, "build/schemas"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build/schemas/creative_author_policy.schema.json"), path.join(root, "build/schemas/creative_author_policy.schema.json"));
  fs.copyFileSync(path.join(process.cwd(), "build/config/failure_policy.json"), path.join(root, "build/config/failure_policy.json"));
  fs.copyFileSync(path.join(process.cwd(), "build/schemas/failure_policy.schema.json"), path.join(root, "build/schemas/failure_policy.schema.json"));
  write(root, "build/channel_project.json", {schemaVersion: 1, engineRoot: "."});
  write(root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-US"}});
  write(root, "build/config/narration_profile.json", {status: "user-supplied"});
  write(root, "build/config/domain_strategies.json", {strategies: {}});
  write(root, "research/channels/fixture-channel/channel_standards.json", {fixture: "standards"});
  write(root, "build/gate_manifest.json", {schemaVersion: 1, commit: "fixture-commit", files: {}});
  write(root, `build/intake/${episode}.json`, {episode, audio: "audio-source-hash"});
  write(root, "production/EXECUTION_MAP.json", {
    schemaVersion: 1,
    failureInputFingerprint: {
      defaultChannelConfigGroups: ["channel-project"],
      channelConfigGroups: {
        "channel-project": ["build/channel_project.json"],
        "channel-profile": ["build/intelligence/channel_profile.json"],
        "narration-profile": ["build/config/narration_profile.json"],
        "domain-strategies": ["build/config/domain_strategies.json"],
      },
      channelConfigGroupsByStage: {S05: ["channel-profile", "narration-profile"]},
      channelStandardsStages: ["S05"],
      channelStandardsPathPattern: "research/channels/{channel_id}/channel_standards.json",
      nonRetryableClassificationPrefixes: ["review-", "semantic-review-", "content-unacceptable", "content-rejected"],
    },
    stages: [
      {id: "S04", evidence: ["build/intake/EP###.json"]},
      {id: "S05", name: "transcription", script: "transcribe", stageRunnerName: "transcription", requires: ["S04"], evidence: ["videos/EP###/build/transcript/audio.json"], unattended: {safe: true}},
      {id: "S06", name: "script", script: "script:validate", requires: ["S05"], evidence: ["scripts/EP###/script.md"]},
    ],
  });

  const priorFingerprint = computeStageInputFingerprint({root, episode, stage: "S05", gitHead: "fixture-commit"});
  assert.equal(priorFingerprint.stage, "S05", "fingerprint identity stays keyed to the original step id");
  assert.equal(Object.hasOwn(priorFingerprint, "phase"), false, "legacy and phase-aware maps keep the original stage-only fingerprint output shape");
  const jobDir = path.join(root, "production/jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  const priorFailure = {
    classification: "episode-repairable",
    stage: "S05",
    message: "transcribe exit: exit 2",
    recordedAt: failureAt,
    ...(failure === null ? {inputFingerprint: priorFingerprint} : failure === "legacy" ? {} : {classification: failure}),
  };
  write(root, `production/jobs/${jobId}/fixture-audio.mp3`, "fixture-audio");
  write(root, `production/jobs/${jobId}/fixture-script.md`, "fixture-script");
  write(root, `production/jobs/${jobId}/job.json`, {
    jobId,
    episode,
    inputs: {audio: "fixture-audio.mp3", script: "fixture-script.md"},
    state: {
      status: "failed-nonretryable",
      lastProgressStage: "S04",
      failure: priorFailure,
      counters: {S05: {retries, noProgress: 0}},
      inputChangeRetryCounts: {S05: inputRetries},
    },
  });
  return {root, jobId, episode, jobDir, priorFingerprint};
}

function jobAt(fx) {
  return JSON.parse(fs.readFileSync(path.join(fx.jobDir, "job.json"), "utf8"));
}

function runFixture(fx, {fails = false, lastCommittedChangeAt = () => null} = {}) {
  let position = 0;
  let calls = 0;
  const stages = [
    {id: "S05", name: "transcription", stageRunnerName: "transcription", script: "transcribe", unattended: {safe: true}},
    {id: "S06", name: "script", stageRunnerName: "script", script: "script:validate", unattended: {safe: true}},
  ];
  const supervisor = new AutopilotSupervisor({
    root: fx.root,
    gitHead: "fixture-commit",
    getLastCommittedChangeAt: lastCommittedChangeAt,
    executor: {
      startup: () => ({ok: true}),
      resolve: () => stages[Math.min(position, stages.length - 1)],
      refreshCursor: () => ({ok: true}),
      runRecoveryStep: () => {
        calls++;
        if (fails) return {ok: false, classification: "episode-repairable", error: "transcribe exit: exit 2"};
        position++;
        return {ok: true, progressed: true};
      },
    },
    reasoningAdapter: {run: () => ({ok: true})},
  });
  return {supervisor, calls: () => calls};
}

function cleanup(fx) {
  fs.rmSync(fx.root, {recursive: true, force: true});
}

function writeStandingEngineRetryAuthority(root, {valid = true} = {}) {
  const userStatement = "Everything that needs to be approved for full channels and episodes going forward is appproved";
  write(root, "build/config/standing_user_authorizations.json", {
    schemaVersion: 1,
    boundedProviderRefresh: [{
      id: "fixture-standing-user-authority",
      enabled: true,
      authorizedBy: "user",
      authorizedAt: "2026-09-28T18:40:00.000Z",
      userStatement,
      userStatementSha256: valid ? crypto.createHash("sha256").update(userStatement).digest("hex") : "0".repeat(64),
      scope: "all channels, episodes and projects",
      readOnlyFreeMediaAccess: true,
      existingConfiguredReviewRoutesOnly: true,
      existingBudgetsOnly: true,
      additionalBudgetUsd: 0,
      fingerprintRepeatGuardRequired: true,
      secretsAllowed: false,
    }],
  });
}

function seedFailedWorkflow(fx, stageId, {engineTreeHash = null} = {}) {
  const workflow = [{id:"retry-step",kind:"deterministic-validator",packageScript:"fixture:retry",args:[]}],
    stage = {id:stageId,stageRunnerName:stageId,persistentSupervisor:{workflow}},
    store = syncWorkflowWorkOrders({root:fx.root,episode:fx.episode,jobId:fx.jobId,stage:stageId,workflow}),
    predecessor = Object.values(store.orders).find(order=>order.type==="RUN_STAGE_WORKFLOW" && order.inputs.stepId==="retry-step");
  claimWorkOrder({root:fx.root,episode:fx.episode,jobId:fx.jobId,id:predecessor.id,owner:`fixture-${stageId}-first`});
  failWorkOrder({root:fx.root,episode:fx.episode,jobId:fx.jobId,id:predecessor.id,owner:`fixture-${stageId}-first`,classification:"workflow-step-failed",message:"fixture prior workflow failed",engineTreeHash});
  return {workflow,stage,predecessor};
}

function executeSupersedingWorkflow(fx, stageId, retryPatch, {now = () => Date.now(),prepare = null} = {}) {
  const {workflow,stage,predecessor} = seedFailedWorkflow(fx,stageId),
    job = jobAt(fx);
  let claimedOrderId = null;
  const core = new AutopilotSupervisor({root:fx.root,gitHead:"fixture-commit",now,executor:{runPackage:()=>{
    claimedOrderId = Object.values(loadWorkOrderStore({root:fx.root,episode:fx.episode,jobId:fx.jobId}).orders).find(order=>order.stage===stageId && order.type==="RUN_STAGE_WORKFLOW" && order.status===WorkOrderState.CLAIMED)?.id || null;
    return {ok:true};
  }}});
  if (prepare) prepare({core,job,stage,workflow,predecessor});
  else {
    job.state = {...job.state,...retryPatch,status:"claimed",lastProgressStage:stageId};
    fs.writeFileSync(path.join(fx.jobDir,"job.json"),`${JSON.stringify(job,null,2)}\n`);
  }
  const result = core.executeWorkflow(stage,jobAt(fx),fx.jobDir,JSON.parse(fs.readFileSync(path.join(fx.root,"production/SUPERVISOR_POLICY.json"),"utf8"))),
    store = loadWorkOrderStore({root:fx.root,episode:fx.episode,jobId:fx.jobId}),
    replacement = store.orders[claimedOrderId];
  return {result,store,predecessor,replacement,claimedOrderId,core,job:jobAt(fx)};
}

{
  const fx = fixture();
  try {
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const runner = runFixture(fx);
    const result = runner.supervisor.run();
    assert.equal(result.status, "engine-not-ready", "the legacy S fingerprint fixture cannot dispatch without a validated P map");
    assert.equal(runner.calls(), 0, "missing production map blocks before startup, recovery, or a stage child");
    assert.equal(jobAt(fx).state.status, "failed-nonretryable", "a blocked legacy fixture remains untouched");
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    const retried = executeSupersedingWorkflow(fx,"startup",null,{prepare:({core,job})=>{
      core.persist(fx.jobDir,job,{status:"failed-nonretryable",failure:{classification:"engine-not-ready",stage:"startup",message:"fixture startup readiness failure"}});
      write(fx.root,"build/config/provider_registry.json",{revision:2});
      assert(core.resumeEnvironmentBlockedFailure({dir:fx.jobDir,job}),"startup retry opens only after the configured environment fingerprint changes");
    }});
    assert.equal(retried.result.ok,true,"startup recovery executes under the replacement durable order");
    assert.notEqual(retried.claimedOrderId,retried.predecessor.id,"startup recovery never reuses the terminal order");
    assert.equal(retried.replacement.inputs.workflowRetry.kind,"infrastructure-change","startup/environment retry identity includes the environment-change cause");
    assert(retried.store.history.some(event=>event.event==="workflow-order-superseded" && event.predecessorId===retried.predecessor.id && event.successorId===retried.replacement.id),"startup retry records predecessor supersession");
  } finally { cleanup(fx); }
}

{
  const fx = fixture(),
    failurePolicy = JSON.parse(fs.readFileSync(path.join(fx.root,"build/config/failure_policy.json"),"utf8"));
  try {
    failurePolicy.classes.transient.maxAttempts = 1;
    failurePolicy.classes.transient.circuitProbeMs = 10;
    write(fx.root,"build/config/failure_policy.json",failurePolicy);
    const clock = {now:Date.now()},
      retried = executeSupersedingWorkflow(fx,"S05",null,{now:()=>clock.now,prepare:({core,job})=>{
        core.persist(fx.jobDir,job,{status:"claimed",failure:{classification:"provider-retryable",stage:"S05",provider:"fixture-provider",message:"fixture transport failure"}});
        assert.equal(job.state.status,"blocked-transient-circuit","the first transient outcome opens the bounded circuit");
        clock.now = Date.parse(job.state.failureDisposition.nextEligibleAt) + 1;
        assert.equal(core.parkClassDisposition({dir:fx.jobDir,job}),null,"the eligible cooldown opens one half-open retry probe");
        assert.equal(job.state.failureDisposition.halfOpenProbe,true,"the retry retains its typed half-open probe marker");
      }});
    assert.equal(retried.result.ok,true,"transient half-open retry executes under the replacement durable order");
    assert.notEqual(retried.claimedOrderId,retried.predecessor.id,"transient retry never reuses the terminal order");
    assert.equal(retried.replacement.inputs.workflowRetry.kind,"transient-backoff","retry identity includes the transient attempt and half-open state");
    assert.match(retried.replacement.inputs.workflowRetry.reason,/half-open probe/,"replacement order explains the probe cause");
    assert(retried.store.history.some(event=>event.event==="workflow-order-superseded" && event.predecessorId===retried.predecessor.id && event.successorId===retried.replacement.id),"transient retry records predecessor supersession");
  } finally { cleanup(fx); }
}

for (const [name,retryPatch,kind] of [
  ["terminal",{terminalRecovery:{stage:"S05",reason:"bounded fixture terminal recovery",authorityCommit:"a".repeat(40),failureFingerprint:"b".repeat(64),attemptedAt:"2026-09-25T00:00:00.000Z"},terminalRecoveryProgress:{}},"terminal-recovery"],
  ["adopted-engine",{failure:null,adoptedRepairRetry:{repairId:"repair-fixture",stage:"S05",previousEngineTreeHash:"c".repeat(64),adoptedEngineTreeHash:"d".repeat(64),at:"2026-09-25T00:00:01.000Z"}},"adopted-engine-repair"],
  ["transient-backoff",{failure:{classification:"provider-retryable",stage:"S05",recordedAt:"2026-09-25T00:00:02.000Z"},failureDisposition:{class:"transient",classification:"provider-retryable",failureIdentity:"e".repeat(64),attempt:2,halfOpenProbe:false}},"transient-backoff"],
  ["retry-limit",{counters:{S05:{retries:2,noProgress:0,retryIdentity:"fixture-retry-identity"}}},"bounded-stage-retry"],
]) {
  const fx = fixture();
  try {
    const retried = executeSupersedingWorkflow(fx,"S05",retryPatch);
    assert.equal(retried.result.ok,true,`${name} retry executes under a replacement order`);
    assert.notEqual(retried.replacement.id,retried.predecessor.id,`${name} cause changes the workflow order identity`);
    assert.equal(retried.replacement.inputs.workflowRetry.kind,kind,`${name} retry cause remains typed in the durable order`);
    assert(retried.store.history.some(event=>event.event==="workflow-order-superseded" && event.predecessorId===retried.predecessor.id && event.successorId===retried.replacement.id),`${name} retry records predecessor supersession`);
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    const workflow = [{id:"transcribe",kind:"deterministic-validator",packageScript:"transcribe",args:[]}],
      stage = {id:"S05",stageRunnerName:"transcription",persistentSupervisor:{workflow}},
      initial = syncWorkflowWorkOrders({root:fx.root,episode:fx.episode,jobId:fx.jobId,stage:"S05",workflow}),
      predecessor = Object.values(initial.orders).find(order=>order.type==="RUN_STAGE_WORKFLOW" && order.inputs.stepId==="transcribe");
    claimWorkOrder({root:fx.root,episode:fx.episode,jobId:fx.jobId,id:predecessor.id,owner:"fixture-first-transcription"});
    failWorkOrder({root:fx.root,episode:fx.episode,jobId:fx.jobId,id:predecessor.id,owner:"fixture-first-transcription",classification:"workflow-step-failed",message:"first transcription workflow failed"});
    write(fx.root,"build/intelligence/channel_profile.json",{channel_id:"fixture-channel",audience:{language:"en-GB"}});
    const core = new AutopilotSupervisor({root:fx.root,gitHead:"fixture-commit",executor:{runPackage:()=>{
      const active = Object.values(loadWorkOrderStore({root:fx.root,episode:fx.episode,jobId:fx.jobId}).orders).find(order=>order.stage==="S05" && order.type==="RUN_STAGE_WORKFLOW" && order.status===WorkOrderState.CLAIMED);
      assert(active,"the retried transcription stage claims its durable workflow order before execution");
      return {ok:true};
    }}});
    const reopened = core.reopenInputChangedFailure({dir:fx.jobDir,job:jobAt(fx),policy:{retryLimit:3}});
    assert(reopened,"changed fingerprint reopens the fixture stage within its existing retry budget");
    const result = core.executeWorkflow(stage,jobAt(fx),fx.jobDir,JSON.parse(fs.readFileSync(path.join(fx.root,"production/SUPERVISOR_POLICY.json"),"utf8")));
    assert.equal(result.ok,true,"reopened stage executes successfully under the replacement workflow order");
    const store = loadWorkOrderStore({root:fx.root,episode:fx.episode,jobId:fx.jobId}),
      replacement = Object.values(store.orders).find(order=>order.stage==="S05" && order.type==="RUN_STAGE_WORKFLOW" && order.inputs.workflowRetry?.kind==="input-change");
    assert(replacement,"input-change retry has a cause-bound replacement order");
    assert.notEqual(replacement.id,predecessor.id,"input-change retry does not reuse the failed durable order id");
    assert.equal(store.orders[predecessor.id].status,WorkOrderState.FAILED,"the predecessor remains terminal after reopening");
    assert.equal(replacement.status,WorkOrderState.COMPLETED,"the replacement order completes the retried stage");
    assert.equal(replacement.inputs.workflowRetry.details.to,jobAt(fx).state.inputChangeRetry.to,"immutable order inputs retain the exact new stage fingerprint");
    assert(store.history.some(event=>event.event==="workflow-order-superseded" && event.predecessorId===predecessor.id && event.successorId===replacement.id && event.causeKind==="input-change"),"work-order ledger records the predecessor, replacement, and input-change reason");
    const retryLedger = Object.values(store.workflowRetryCauses).find(record=>record.causeKind==="input-change");
    assert.equal(retryLedger.causeDetails.to,jobAt(fx).state.inputChangeRetry.to,"durable retry ledger retains the fingerprint that authorized supersession");
    assert.equal(jobAt(fx).state.inputChangeRetryCounts.S05,1,"workflow supersession does not reset or inflate the stage retry budget");
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    const runner = runFixture(fx);
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "legacy S jobs cannot enter production without a validated P map");
    assert.equal(runner.calls(), 0, "legacy S output is not rerun through autopilot");
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const runner = runFixture(fx, {fails: true});
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "input changes cannot reopen a legacy S boundary");
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "repeated legacy status cannot select an S retry");
    assert.equal(runner.calls(), 0, "the P supervisor never invokes the legacy stage fixture");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({failure: "legacy", failureAt: "2026-08-01T00:00:00.000Z"});
  try {
    const changedAt = Date.parse("2026-08-02T00:00:00.000Z");
    const runner = runFixture(fx, {lastCommittedChangeAt: (_root, relative) => relative === "build/intelligence/channel_profile.json" ? changedAt : null});
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "legacy failure is visible but its S recovery path is disabled");
    assert.equal(runner.calls(), 0, "legacy recovery cannot dispatch a stage child");
  } finally { cleanup(fx); }
}

{
  // A plain stage exit ("nonretryable", control-flow class) retries once when a declared input
  // changed after it: e.g. S05 failed on a non-locale audience.language fixed afterwards.
  const fx = fixture({failure: "legacy"});
  try {
    const jobFile = path.join(fx.jobDir, "job.json");
    const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    job.state.failure.classification = "nonretryable";
    fs.writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
    const changedAt = Date.parse("2026-08-02T00:00:00.000Z");
    const runner = runFixture(fx, {lastCommittedChangeAt: (_root, relative) => relative === "build/intelligence/channel_profile.json" ? changedAt : null});
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "generic S exits cannot reopen under the P supervisor");
    assert.equal(runner.calls(), 0, "generic S exit recovery makes no child call");
  } finally { cleanup(fx); }
}

{
  // A stale failed workflow order ("workflow-order-not-ready", control-flow class) retries once when a declared input
  // changed after it: e.g. S05 failed on a non-locale audience.language fixed afterwards.
  const fx = fixture({failure: "legacy"});
  try {
    const jobFile = path.join(fx.jobDir, "job.json");
    const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    job.state.failure.classification = "workflow-order-not-ready";
    fs.writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
    const changedAt = Date.parse("2026-08-02T00:00:00.000Z");
    const runner = runFixture(fx, {lastCommittedChangeAt: (_root, relative) => relative === "build/intelligence/channel_profile.json" ? changedAt : null});
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "stale S workflow orders cannot reopen under the P supervisor");
    assert.equal(runner.calls(), 0, "stale S order recovery makes no child call");
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    const jobFile = path.join(fx.jobDir, "job.json");
    const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    job.state.failure.classification = "review-resourcing-exhausted";
    job.state.lastProgressStage = "S14";
    fs.writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const runner = runFixture(fx);
    assert.equal(runner.supervisor.run().status, "engine-not-ready", "S15 review recovery is never entered for production dispatch");
    assert.equal(runner.calls(), 0, "input changes do not reopen review-quality terminal failures");
    assert.equal(jobAt(fx).state.inputChangeRetry, undefined, "review-quality path does not record an input retry");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({failure: "invalid-manifest"});
  try {
    const runner = runFixture(fx);
    const job = jobAt(fx);
    runner.supervisor.persist(fx.jobDir, job, {status: "failed-nonretryable", failure: job.state.failure});
    const persisted = jobAt(fx);
    assert.equal(persisted.state.failure.inputFingerprint.sha256, computeStageInputFingerprint({root: fx.root, episode: fx.episode, stage: "S05", gitHead: "fixture-commit"}).sha256, "invalid-manifest failures also retain their input fingerprint");
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: persisted, policy: {retryLimit: 3}}), null, "invalid-manifest failure stays terminal after inputs change");
    assert.equal(runner.calls(), 0, "invalid-manifest is never reopened by input changes");
    assert.equal(jobAt(fx).state.inputChangeRetry, undefined, "invalid-manifest path records no input retry");
  } finally { cleanup(fx); }
}

{
  const fx = fixture();
  try {
    const job = jobAt(fx);
    job.state.failure.inputFingerprint = {schemaVersion: 1, stage: "S05", episode: fx.episode, sha256: "unavailable", files: {}, unavailable: "fixture hashing failure"};
    fs.writeFileSync(path.join(fx.jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const runner = runFixture(fx);
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx), policy: {retryLimit: 3}}), null, "unavailable fingerprints do not authorize retries");
    assert.equal(runner.calls(), 0, "fingerprint calculation errors remain terminal");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({retryLimit: 1, retries: 1});
  try {
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const runner = runFixture(fx);
    const current = computeStageInputFingerprint({root: fx.root, episode: fx.episode, stage: "S05", gitHead: "fixture-commit"});
    const reopened = runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)});
    assert.ok(reopened, "an exhausted retry budget admits a never-tried input fingerprint");
    assert.equal(reopened.fingerprint, current.sha256, "the retry binds the current fingerprint");
    assert.equal(jobAt(fx).state.inputChangeRetryHistory.filter(row => row.stage === "S05").length, 1, "the fresh fingerprint is recorded for the stage");
    assert.equal(jobAt(fx).state.inputChangeRetryCounts.S05, 2, "a fresh-input retry remains visible in the retry count");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({retryLimit: 1});
  try {
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const current = computeStageInputFingerprint({root: fx.root, episode: fx.episode, stage: "S05", gitHead: "fixture-commit"});
    const job = jobAt(fx);
    job.state.inputChangeRetryHistory = [{stage: "S05", to: current.sha256}];
    fs.writeFileSync(path.join(fx.jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    const runner = runFixture(fx);
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "a fingerprint already tried for this stage stays terminal");
    assert.equal(jobAt(fx).state.inputChangeRetry, undefined, "a repeated fingerprint records no retry");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({retryLimit: 1, retries: 1, inputRetries: 1});
  try {
    write(fx.root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", audience: {language: "en-GB"}});
    const job = jobAt(fx);
    job.state.inputChangeRetryHistory = ["a", "b", "c", "d", "e", "f"].map(letter => ({stage: "S05", to: letter.repeat(64)}));
    fs.writeFileSync(path.join(fx.jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    const runner = runFixture(fx);
    assert.equal(MAX_DISTINCT_INPUT_RETRIES, 6, "the per-stage distinct-fingerprint ceiling is exported");
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "the seventh distinct fingerprint stays terminal after the retry budget is spent");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({failure: "legacy", retryLimit: 1, retries: 1, inputRetries: 1}),
    oldTree = "a".repeat(64), adoptedTree = "b".repeat(64), nextTree = "c".repeat(64),
    oldCommit = "1".repeat(40), adoptedCommit = "2".repeat(40), nextCommit = "3".repeat(40);
  try {
    writeStandingEngineRetryAuthority(fx.root);
    const upstreamWorkflow = [{id: "upstream-step", kind: "deterministic-validator", packageScript: "fixture:upstream", args: []}],
      upstream = syncWorkflowWorkOrders({root: fx.root, episode: fx.episode, jobId: fx.jobId, stage: "S04", workflow: upstreamWorkflow}),
      upstreamOrder = Object.values(upstream.orders).find(order => order.stage === "S04");
    claimWorkOrder({root: fx.root, episode: fx.episode, jobId: fx.jobId, id: upstreamOrder.id, owner: "fixture-upstream"});
    completeWorkOrder({root: fx.root, episode: fx.episode, jobId: fx.jobId, id: upstreamOrder.id, owner: "fixture-upstream", result: {ok: true}});

    const {stage, predecessor} = seedFailedWorkflow(fx, "S05", {engineTreeHash: oldTree}),
      jobFile = path.join(fx.jobDir, "job.json"),
      job = jobAt(fx);
    job.state.failure = {
      classification: "workflow-step-failed",
      stage: "S05",
      message: "history:review exit: exit 1",
      recordedAt: new Date().toISOString(),
      engineContract: {commit: oldCommit, gatePinnedAt: "2026-09-29T00:00:00.000Z"},
    };
    fs.writeFileSync(jobFile, `${JSON.stringify(job, null, 2)}\n`);

    const runner = runFixture(fx);
    runner.supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: oldTree, sourceCommit: oldCommit});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "the failure does not reopen under its original adopted engine tree");
    assert.equal(jobAt(fx).state.status, "failed-nonretryable", "same-tree eligibility leaves the terminal job parked");

    runner.supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: adoptedTree, sourceCommit: adoptedCommit});
    writeStandingEngineRetryAuthority(fx.root, {valid: false});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "a broken standing-authorization hash fails closed");
    writeStandingEngineRetryAuthority(fx.root);
    const reopened = runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)});
    assert.equal(reopened?.stage, "S05", "a newer adopted engine reopens the failed stage despite the older gate pin");
    assert.equal(jobAt(fx).state.status, "claimed", "engine release retry uses the supported job transition");
    assert.equal(jobAt(fx).state.failure, null, "the old terminal failure is cleared only when its stage reopens");
    assert.equal(jobAt(fx).state.inputChangeRetryHistory.at(-1).engineTreeHash, adoptedTree, "the retry history binds the adopted tree for the repeat guard");
    assert.equal(jobAt(fx).state.inputChangeRetryHistory.at(-1).standingAuthorization.grantId, "fixture-standing-user-authority", "the retry receipt records the standing authorization identity");

    const core = new AutopilotSupervisor({root: fx.root, gitHead: "fixture-commit", executor: {runPackage: () => ({ok: true})}}),
      policy = JSON.parse(fs.readFileSync(path.join(fx.root, "production/SUPERVISOR_POLICY.json"), "utf8")),
      workflowResult = core.executeWorkflow(stage, jobAt(fx), fx.jobDir, policy),
      store = loadWorkOrderStore({root: fx.root, episode: fx.episode, jobId: fx.jobId}),
      replacement = Object.values(store.orders).find(order => order.stage === "S05" && order.type === "RUN_STAGE_WORKFLOW" && order.inputs?.workflowRetry?.kind === "input-change");
    assert.equal(workflowResult.ok, true, "the failed stage executes through the normal workflow runner");
    assert(replacement && replacement.id !== predecessor.id, "the supported workflow-order writer creates a fresh order generation for only the failed stage");
    assert.equal(store.orders[upstreamOrder.id].status, WorkOrderState.COMPLETED, "completed upstream work remains reusable");

    runner.supervisor.persist(fx.jobDir, jobAt(fx), {status: "failed-nonretryable", failure: {
      classification: "workflow-step-failed",
      stage: "S05",
      message: "history:review exit: exit 1",
      recordedAt: "2026-09-30T10:20:00.000Z",
      engineContract: {commit: oldCommit, gatePinnedAt: "2026-09-30T10:06:34.000Z"},
      engineTreeHash: adoptedTree,
    }});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "a second failure under the same adopted tree stays terminal");
    runner.supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: nextTree, sourceCommit: nextCommit});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)})?.engineTreeHash, nextTree, "another adopted engine release grants one new stage retry");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({retryLimit: 1, retries: 1, inputRetries: 1});
  try {
    const profile = language => ({channel_id: "fixture-channel", audience: {language}});
    write(fx.root, "build/intelligence/channel_profile.json", profile("en-GB"));
    const previouslyTried = computeStageInputFingerprint({root: fx.root, episode: fx.episode, stage: "S05", gitHead: "fixture-commit"});
    write(fx.root, "build/intelligence/channel_profile.json", profile("en-AU"));
    const job = jobAt(fx);
    job.state.inputChangeRetryHistory = [
      {stage: "S05", to: previouslyTried.sha256},
      ...Array.from({length: 50}, (_, index) => ({stage: "S06", to: String(index).padStart(64, "0")})),
    ];
    fs.writeFileSync(path.join(fx.jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    const runner = runFixture(fx);
    assert.ok(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), "another stage's history does not block a fresh fingerprint");
    assert.equal(jobAt(fx).state.inputChangeRetryHistory.length, 52, "history retains stage fingerprints beyond the old global 50-row window");
    runner.supervisor.persist(fx.jobDir, jobAt(fx), {status: "failed-nonretryable", failure: {classification: "episode-repairable", stage: "S05", message: "fixture retry failed"}});
    write(fx.root, "build/intelligence/channel_profile.json", profile("en-GB"));
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "an older tried fingerprint remains terminal after other-stage history grows");
  } finally { cleanup(fx); }
}

{
  const fx = fixture({failure: "legacy"}), oldTree = "d".repeat(64), adoptedTree = "e".repeat(64),
    sourceCommit = "4".repeat(40);
  try {
    writeStandingEngineRetryAuthority(fx.root);
    const mapFile = path.join(fx.root, "production/EXECUTION_MAP.json"), map = JSON.parse(fs.readFileSync(mapFile, "utf8"));
    map.stages.push({id: "S15", name: "review", stageRunnerName: "review", persistentSupervisor: {workflow: [{id: "review", kind: "deterministic-validator", packageScript: "fixture:review", args: []}]}});
    fs.writeFileSync(mapFile, `${JSON.stringify(map, null, 2)}\n`);
    const job = jobAt(fx), prior = computeStageInputFingerprint({root: fx.root, episode: fx.episode, stage: "S15", gitHead: "fixture-commit"});
    job.state.lastProgressStage = "S15";
    job.state.failure = {
      classification: "workflow-step-failed",
      stage: "S15",
      message: "history:review exit: exit 1",
      recordedAt: "2026-09-30T10:11:08.320Z",
      engineContract: {commit: sourceCommit, gatePinnedAt: "2026-09-30T10:06:34.744Z"},
      inputFingerprint: {...prior, files: {...prior.files, "@engine/tree": oldTree}},
    };
    fs.writeFileSync(path.join(fx.jobDir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    const runner = runFixture(fx);
    runner.supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: oldTree, sourceCommit});
    assert.equal(runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)}), null, "an S15 @engine/tree fingerprint does not reopen under the same adopted tree");
    runner.supervisor.adoptedEngineReleaseIdentity = () => ({engineTreeHash: adoptedTree, sourceCommit});
    const reopened = runner.supervisor.reopenInputChangedFailure({dir: fx.jobDir, job: jobAt(fx)});
    assert.equal(reopened?.stage, "S15", "a newer adopted engine reopens the live S15 failure shape");
    assert.equal(reopened?.previousEngineIdentity?.kind, "stage-engine-fingerprint", "the failure-bound @engine/tree is the comparison source");
    assert.equal(jobAt(fx).state.inputChangeRetryHistory.at(-1).standingAuthorization.grantId, "fixture-standing-user-authority", "the S15 retry records the validated standing authorization");
  } finally { cleanup(fx); }
}

console.log("test_stage_input_fingerprint: PASS (content fingerprints, changed-input retries, legacy fallback, reviewer terminal protection, and distinct retry limits)");
