import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {applyPEngineRebind, planPEngineRebind, recordPStageCodeIdentity, frozenComponentDecision, restoreArchivedStage, lastPEngineRebindTiming} from "./lib/p_engine_rebind.mjs";
import {p04LiveGuard} from "./lib/p_stage_runtime.mjs";
import {stableReuseProjection} from "./lib/reuse_identity.mjs";
import {stageGateContentHash,computePStageInputIdentity,openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {recordPStageReuseBoundary,tryReusePStageReceipt} from "./lib/p_stage_runtime.mjs";
import {appendPEngineRebind, latestPEngineRebind} from "./lib/p_engine_rebind_ledger.mjs";
import {pRouteInputHashes,pRouteTaskStage,pPolicyIdentityHash} from "./lib/p_route_identity.mjs";
import {canonicalizeForHash,sha256Hex} from "./lib/stage_input_fingerprint.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d+)/)?.[1]?.slice(0, -2);
const episode = () => assertFixtureEpisode(`EP${fixtureSeries}01`);
const digest = bytes => `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
const writeJson = (root, relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`);
  return file;
};
const writeText = (root, relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
  return file;
};
function identityRecord({episodeId, stageId, runId, receiptSha256 = null, reads = [], lists = [], trees = [], unsafeReasons = [], complete = true, commitSensitive = false, engineCommit}) {
  return {schemaVersion: "PStageCodeIdentityV1", episodeId, stageId, runId, receiptSha256, engineCommit, complete, unsafeReasons, commitSensitive, reads, lists, trees};
}
function makeFixture({completed = ["P01", "P02", "P03", "P04", "P05"], workUnits = false, changedPaths = ["build/tools/new_engine_file.mjs"]} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-p-rebind-fixture-"));
  const episodeId = episode(), runId = "run-v1-fixture", baseEngineCommit = "a".repeat(40), head = "b".repeat(40);
  const baseTree = "1".repeat(64), adoptedTree = "2".repeat(64), frozenCapability = {engineCommit: baseEngineCommit, profileId: "fixture-profile", treatments: []};
  const identity = {episodeId, channelId: "fixture-channel", engineCommit: baseEngineCommit, adoptedEngineTreeHash: baseTree, profileHash: "sha256:profile", policyHash: "sha256:policy", capabilitySnapshotHash: "sha256:capability", deliveryProfileHash: "sha256:delivery", providerContractHashes: {contracts: "sha256:contracts"}, inputHashes: {"job-input-descriptor": "sha256:input"}, reasoningEffort: "medium"};
  const runConfig = {schemaVersion: "RunConfigV1", runId, ...identity};
  writeJson(root, "package.json", {scripts: {p01: "node build/tools/stage_runner.mjs P01 --evidence receipts/P01.json -- node build/tools/p01_script_evidence.mjs"}});
  for(let number=0;number<=13;number++){
    const stage=`P${String(number).padStart(2,"0")}`;
    writeText(root,`build/tools/lib/p_stage_gates/${stage}.mjs`,`export const stage = "${stage}";\n`);
  }
  writeJson(root,"build/gate_manifest.json",{files:{}});
  writeText(root, "build/tools/new_engine_file.mjs", "export const fixture = true;\n");
  writeJson(root, `build/runtime/pipeline/${episodeId}/current.json`, {runId});
  writeJson(root, `build/runtime/pipeline/${episodeId}/runs/${runId}/run_config.json`, runConfig);
  writeJson(root, `build/runtime/pipeline/${episodeId}/runs/${runId}/capability_snapshot.json`, frozenCapability);
  writeJson(root, "build/runtime/engine_release_adoption.json", {engineTreeHash: adoptedTree});
  writeJson(root, `build/runtime/pipeline/${episodeId}/receipts/P00.json`, {stageId: "P00", runId, outputs: [{role: "capability-snapshot", path: `build/runtime/pipeline/${episodeId}/runs/${runId}/capability_snapshot.json`} ]});
  for (const stageId of completed) {
    const relative = `build/runtime/pipeline/${episodeId}/runs/${runId}/stages/${stageId}/output.json`;
    const manifest = `${relative}.manifest.json`;
    writeJson(root, relative, {stageId, output: true});
    writeJson(root, manifest, {stageId, manifest: true});
    const receipt = {schemaVersion: "PipelineStageReceiptV1", stageId, episodeId, runId, outputs: [{role: "fixture", path: relative, manifestPath: manifest}]};
    const bytes = Buffer.from(`${JSON.stringify(receipt)}\n`);
    const receiptRel = `build/runtime/pipeline/${episodeId}/receipts/${stageId}.json`;
    writeText(root, receiptRel, bytes);
    writeJson(root, `build/runtime/pipeline/${episodeId}/runs/${runId}/stages/${stageId}/receipt.json`, receipt);
    writeJson(root, `build/runtime/pipeline/${episodeId}/code_identity/${stageId}.json`, identityRecord({episodeId, stageId, runId, receiptSha256: digest(bytes), reads: ["build/tools/unchanged.mjs"], engineCommit: baseEngineCommit}));
  }
  if (!completed.includes("P06")) writeJson(root, `build/runtime/pipeline/${episodeId}/code_identity/P06.json`, identityRecord({episodeId, stageId: "P06", runId, reads: ["build/tools/unchanged.mjs"], engineCommit: baseEngineCommit}));
  if (workUnits) {
    const state = {schemaVersion: "StageRetryStoreV1", stages: {}, workUnits: {}};
    for (const stageId of ["P01", "P02", "P03", "P04", "P05"]) {
      const key = `${runId}:${stageId}:fixture-role`;
      const relativePath = `build/runtime/pipeline/${episodeId}/runs/${runId}/stages/${stageId}/work-unit.json`;
      writeJson(root, relativePath, {stageId, workUnit: true});
      writeJson(root, `${relativePath}.manifest.json`, {stageId, workUnitManifest: true});
      state.workUnits[key] = {workUnitId: key, artifact: {relativePath}};
    }
    writeJson(root, "build/runtime/pipeline/stage_retries.json", state);
  }
  writeText(root, "engine_file.mjs", "export const committed = true;\n");
  const assessCurrency = () => ({ok: false, code: "ENGINE_REBIND_REQUIRED"});
  const freezeNow = () => ({identity: {...identity, engineCommit: head, adoptedEngineTreeHash: adoptedTree}, capabilitySnapshot: {...frozenCapability, engineCommit: head}});
  const git = (_root, args) => args[0] === "rev-parse" ? `${head}\n` : changedPaths.join("\0") + "\0";
  const treeHash = (_root, ref) => ({hash: ref === "HEAD" ? adoptedTree : baseTree});
  const plan = (overrides = {}) => planPEngineRebind({root, episode: episodeId, job: null, assessCurrency, freezeNow, git, treeHash, ...overrides});
  return {root, episodeId, runId, head, baseEngineCommit, baseTree, adoptedTree, identity, frozenCapability, plan, git, treeHash, assessCurrency, freezeNow};
}
function cleanup(fixture) { try { fs.rmSync(fixture.root, {recursive: true, force: true}); } catch {} }
function writeIdentity(fixture, stageId, changes) {
  const file = path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/code_identity/${stageId}.json`);
  const row = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, `${JSON.stringify({...row, ...changes})}\n`);
}
function writeCheckpoint(fixture, stageId) {
  const workUnitId = `work-v1-${crypto.createHash("sha256").update(`${fixture.runId}:${stageId}`).digest("hex")}`;
  const relative = `build/runtime/checkpoints/${fixture.runId}/${workUnitId}.json`;
  writeJson(fixture.root, relative, {workUnitId, runId: fixture.runId, stageId, inputHashes: {}, status: "running", attempt: 1, retryClass: "none"});
  return relative;
}

test("a new P05 task route reopens P05 while a routing top-level edit refreezes P00",()=>{
  const fixture=makeFixture({completed:["P01","P02","P03","P04","P05"],changedPaths:["build/config/llm_routing.json"]});
  try{
    const routing={schemaVersion:2,tasks:{"p05-relevance":{model:"old"}}};
    const original=pRouteInputHashes(routing);
    const oldIdentity={...fixture.identity,inputHashes:{...fixture.identity.inputHashes,...original}};
    writeJson(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/run_config.json`,{schemaVersion:"RunConfigV1",runId:fixture.runId,...oldIdentity});
    const added=pRouteInputHashes({...routing,tasks:{...routing.tasks,"p05-gemini-judge":{model:"new"}}});
    const freezeNow=()=>({identity:{...oldIdentity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree,inputHashes:{...oldIdentity.inputHashes,...added}},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}});
    const decision=fixture.plan({freezeNow});
    assert.equal(decision.action,"rebind");
    assert.equal(decision.firstReopened,"P05");
    assert.deepEqual(decision.reopenedStages,["P05"]);
    assert.equal(decision.differingComponents[0].component,"inputHashes.build/config/llm_routing.json#task/p05-gemini-judge");
    const topLevel=pRouteInputHashes({...routing,schemaVersion:3});
    const freezeTop=()=>({identity:{...oldIdentity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree,inputHashes:{...oldIdentity.inputHashes,...topLevel}},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}});
    const refreeze=fixture.plan({freezeNow:freezeTop});
    assert.equal(refreeze.action,"refreeze");
    assert.equal(refreeze.decisionRow,"inputHashes.build/config/llm_routing.json#top-level");
  }finally{cleanup(fixture);}
});

test("every configured route has a declared consumer and unknown routes fail closed",()=>{
  const routing=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,"build/config/llm_routing.json"),"utf8"));
  for(const task of Object.keys(routing.tasks))assert.ok(pRouteTaskStage(task),`unmapped route ${task}`);
  assert.equal(pRouteTaskStage("unregistered-route"),null);
  assert.equal(frozenComponentDecision("inputHashes.build/config/llm_routing.json#task/unregistered-route").action,"refreeze");
  const policy={editorialModelOptions:{group:{id:"same"},taskSpecs:{"p05-relevance":{model:"old"}},policyHash:"old"}};
  const changed={editorialModelOptions:{...policy.editorialModelOptions,taskSpecs:{"p05-relevance":{model:"new"}},policyHash:"new"}};
  assert.equal(pPolicyIdentityHash(policy),pPolicyIdentityHash(changed));
});

test("a P05 task spec changes the full policy hash without refreezing P00",()=>{
  const fixture=makeFixture({completed:["P01","P02","P03","P04","P05"],changedPaths:["build/config/llm_routing.json"]});
  try{
    const oldPolicy={schemaVersion:"PipelinePolicyV1",productionLunaTransport:{group:{id:"fixture"},taskSpecs:{"p05-relevance":{model:"old"}},policyHash:"old"}};
    const nowPolicy={schemaVersion:"PipelinePolicyV1",productionLunaTransport:{group:{id:"fixture"},taskSpecs:{"p05-relevance":{model:"new"}},policyHash:"new"}};
    const routing={schemaVersion:2,tasks:{"p05-relevance":{model:"old"}}};
    const oldIdentity={...fixture.identity,policyHash:sha256Hex(canonicalizeForHash(oldPolicy)),inputHashes:{...fixture.identity.inputHashes,...pRouteInputHashes(routing)}};
    writeJson(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/run_config.json`,{schemaVersion:"RunConfigV1",runId:fixture.runId,...oldIdentity});
    const policyPath=`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/policy.json`;
    writeJson(fixture.root,policyPath,oldPolicy);
    const receiptPath=`build/runtime/pipeline/${fixture.episodeId}/receipts/P00.json`;
    const receipt=JSON.parse(fs.readFileSync(path.join(fixture.root,receiptPath),"utf8"));
    receipt.outputs.push({role:"policy",path:policyPath});writeJson(fixture.root,receiptPath,receipt);
    const freezeNow=()=>({identity:{...oldIdentity,policyHash:sha256Hex(canonicalizeForHash(nowPolicy)),engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree,inputHashes:{...oldIdentity.inputHashes,...pRouteInputHashes({...routing,tasks:{"p05-relevance":{model:"new"}}})}},policy:nowPolicy,capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}});
    const decision=fixture.plan({freezeNow});
    assert.equal(decision.action,"rebind");
    assert.equal(decision.firstReopened,"P05");
    assert.ok(!decision.differingComponents.some(row=>row.component==="policyHash"));
  }finally{cleanup(fixture);}
});

test("a legacy whole-file routing freeze migrates to task projections without P00 refreeze",()=>{
  const fixture=makeFixture({completed:["P01","P02","P03","P04","P05"],changedPaths:["build/config/llm_routing.json"]});
  try{
    const oldRouting={schemaVersion:2,tasks:{"p05-relevance":{model:"old"}}};
    const oldIdentity={...fixture.identity,inputHashes:{...fixture.identity.inputHashes,"build/config/llm_routing.json":digest(JSON.stringify(oldRouting))}};
    writeJson(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/run_config.json`,{schemaVersion:"RunConfigV1",runId:fixture.runId,...oldIdentity});
    const newRouting={...oldRouting,tasks:{...oldRouting.tasks,"p05-gemini-judge":{model:"new"}}};
    const freezeNow=()=>({identity:{...fixture.identity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree,inputHashes:{...fixture.identity.inputHashes,...pRouteInputHashes(newRouting)}},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}});
    const git=(root,args)=>args[0]==="show"?JSON.stringify(oldRouting):fixture.git(root,args);
    const decision=fixture.plan({freezeNow,git});
    assert.equal(decision.action,"rebind");
    assert.equal(decision.firstReopened,"P05");
    assert.ok(!decision.differingComponents.some(row=>row.component==="inputHashes.build/config/llm_routing.json"));
  }finally{cleanup(fixture);}
});

 test("an adoption that changes no file a completed stage read keeps the run and every receipt", () => {
  const fixture = makeFixture({completed: ["P01", "P02", "P03", "P04", "P05"]});
  try {
    const plan = fixture.plan();
    assert.equal(plan.action, "rebind");
    assert.equal(plan.firstReopened, null);
    const result = applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan});
    assert.equal(result.applied, true);
    assert.equal(result.row.runId, fixture.runId);
    assert.equal(result.row.seq, 1);
    assert.ok(!fs.existsSync(path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/rebind_archive/1`)));
    assert.equal(latestPEngineRebind({root: fixture.root, episode: fixture.episodeId, runId: fixture.runId}).adoptedEngineTreeHash, fixture.adoptedTree);
  } finally { cleanup(fixture); }
});

test("an adoption that changes a file P03 read reopens from P03 only", () => {
  const fixture = makeFixture({completed: ["P01", "P02", "P03", "P04", "P05"], workUnits: true, changedPaths: ["build/tools/changed.mjs"]});
  try {
    writeIdentity(fixture, "P03", {reads: ["build/tools/changed.mjs"]});
    const keptCheckpoint = writeCheckpoint(fixture, "P01");
    const archivedCheckpoint = writeCheckpoint(fixture, "P03");
    const plan = fixture.plan();
    assert.equal(plan.firstReopened, "P03");
    assert.deepEqual(plan.reopenedStages, ["P03", "P04", "P05"]);
    const result = applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan});
    assert.equal(result.row.archivedCheckpoints, true);
    const archive = `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/rebind_archive/1`;
    for (const stageId of ["P01", "P02"]) assert.ok(fs.existsSync(path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/receipts/${stageId}.json`)));
    for (const stageId of ["P03", "P04", "P05"]) {
      const receipt = `build/runtime/pipeline/${fixture.episodeId}/receipts/${stageId}.json`;
      assert.ok(!fs.existsSync(path.join(fixture.root, receipt)));
      assert.ok(fs.existsSync(path.join(fixture.root, archive, "files", receipt)));
    }
    assert.ok(fs.existsSync(path.join(fixture.root, archive, "files", `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/stages/P03/output.json`)));
    assert.ok(fs.existsSync(path.join(fixture.root, keptCheckpoint)));
    assert.ok(fs.existsSync(path.join(fixture.root, `${archive}/checkpoints/${path.basename(archivedCheckpoint)}`)));
    const store = {workUnits: openStageRetryStore({root:fixture.root}).listWorkUnits({prefix:`${fixture.runId}:`})};
    assert.ok(store.workUnits[`${fixture.runId}:P01:fixture-role`]);
    assert.ok(store.workUnits[`${fixture.runId}:P02:fixture-role`]);
    assert.ok(!store.workUnits[`${fixture.runId}:P03:fixture-role`]);
    const archivedUnits = JSON.parse(fs.readFileSync(path.join(fixture.root, archive, "work_units.json"), "utf8"));
    assert.ok(archivedUnits.workUnits[`${fixture.runId}:P03:fixture-role`]);
  } finally { cleanup(fixture); }
});

test("W726: when every checkpoint is archived the directory moves in one rename (EP001 rebind 4: 11,249 files, 11 min)", () => {
  const fixture = makeFixture({completed: ["P01", "P02", "P03", "P04", "P05"], workUnits: true, changedPaths: ["build/tools/changed.mjs"]});
  try {
    writeIdentity(fixture, "P03", {reads: ["build/tools/changed.mjs"]});
    const live = `build/runtime/checkpoints/${fixture.runId}`;
    const archived = Array.from({length: 3000}, (_, index) => {
      const workUnitId = `work-v1-${crypto.createHash("sha256").update(`${fixture.runId}:P04:${index}`).digest("hex")}`, relative = `${live}/${workUnitId}.json`;
      writeJson(fixture.root, relative, {workUnitId, runId: fixture.runId, stageId: "P04", inputHashes: {}, status: "completed", attempt: 1, retryClass: "none"});
      return relative;
    });
    const startedAt = Date.now();
    const result = applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan: fixture.plan()});
    const archive = `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/rebind_archive/1`;
    assert.equal(result.row.archivedCheckpoints, true);
    for (const relative of [archived[0], archived.at(-1)]) assert.ok(fs.existsSync(path.join(fixture.root, archive, "checkpoints", path.basename(relative))));
    assert.equal(fs.readdirSync(path.join(fixture.root, archive, "checkpoints")).length, archived.length);
    assert.deepEqual(fs.readdirSync(path.join(fixture.root, live)), [], "the live checkpoint directory stays, empty");
    assert.ok(Date.now() - startedAt < 60_000, `3,000-checkpoint rebind took ${Date.now() - startedAt} ms`);
    assert.ok(lastPEngineRebindTiming().listings <= 1, "W726: one work-unit listing per rebind (each reads every row file)");
    assert.ok(fs.readFileSync(new URL("./lib/p_engine_rebind.mjs", import.meta.url), "utf8").includes('plan = timed("planMs", () => planPEngineRebind({root, episode, job}))'), "planning inside the rebind shares the listing");
  } finally { cleanup(fixture); }
});

test("a P11 gate edit reopens P11 onward and archives only their checkpoints", () => {
  const completed = Array.from({length: 12}, (_, index) => `P${String(index + 1).padStart(2, "0")}`);
  const changed = "build/tools/lib/p_stage_gates/P11.mjs";
  const fixture = makeFixture({completed, changedPaths: [changed]});
  try {
    writeIdentity(fixture, "P11", {reads: [changed]});
    const checkpoints = Object.fromEntries(Array.from({length: 9}, (_, index) => {
      const stageId = `P${String(index + 4).padStart(2, "0")}`;
      return [stageId, writeCheckpoint(fixture, stageId)];
    }));
    const plan = fixture.plan();
    assert.equal(plan.firstReopened, "P11");
    assert.deepEqual(plan.reopenedStages, ["P11", "P12"]);
    const result = applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan});
    assert.equal(result.row.archivedCheckpoints, true);
    const archive = `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/rebind_archive/1`;
    for (const stageId of completed) {
      const receipt = `build/runtime/pipeline/${fixture.episodeId}/receipts/${stageId}.json`;
      assert.equal(fs.existsSync(path.join(fixture.root, receipt)), Number(stageId.slice(1)) < 11, `${stageId} receipt`);
    }
    for (const [stageId, relative] of Object.entries(checkpoints)) {
      assert.equal(fs.existsSync(path.join(fixture.root, relative)), Number(stageId.slice(1)) < 11, `${stageId} checkpoint`);
      assert.equal(fs.existsSync(path.join(fixture.root, archive, "checkpoints", path.basename(relative))), Number(stageId.slice(1)) >= 11, `${stageId} archived checkpoint`);
    }
  } finally { cleanup(fixture); }
});

test("rebind archives an unowned checkpoint instead of failing (W721: every mid-episode rebind failed on in-progress units)", () => {
  const completed = Array.from({length: 12}, (_, index) => `P${String(index + 1).padStart(2, "0")}`);
  const changed = "build/tools/lib/p_stage_gates/P11.mjs";
  const fixture = makeFixture({completed, changedPaths: [changed]});
  try {
    writeIdentity(fixture, "P11", {reads: [changed]});
    const opaque = writeCheckpoint(fixture, "P05");
    const record = JSON.parse(fs.readFileSync(path.join(fixture.root, opaque), "utf8"));
    delete record.stageId;
    writeJson(fixture.root, opaque, record);
    const plan = fixture.plan();
    assert.equal(plan.firstReopened, "P11");
    const applied = applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan});
    assert.equal(applied.applied, true, "the rebind keeps the run");
    assert.equal(fs.existsSync(path.join(fixture.root, opaque)), false, "the unowned unit leaves the live checkpoints");
    assert.ok(fs.existsSync(path.join(fixture.root, applied.row.archive, "checkpoints", path.basename(opaque))), "and is archived, never deleted");
    assert.ok(fs.existsSync(path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/receipts/P05.json`)), "stages before the reopen keep their receipts");
  } finally { cleanup(fixture); }
});

test("stage execution imports only the requested gate while recovery keeps synchronous validation", () => {
  const loader = fs.readFileSync(path.join(REPO_ROOT, "build/tools/lib/p_stage_gates.mjs"), "utf8");
  const runtime = fs.readFileSync(path.join(REPO_ROOT, "build/tools/lib/p_stage_runtime.mjs"), "utf8");
  const recovery = fs.readFileSync(path.join(REPO_ROOT, "build/tools/lib/p_recovery_resolver.mjs"), "utf8");
  assert.match(loader, /await import\("\.\/p_stage_gates\/" \+ stageId \+ "\.mjs"\)/);
  assert.doesNotMatch(loader, /from "\.\.\/p11_render_chapters\.mjs"/);
  assert.match(runtime, /import \{validatePxx\} from "\.\/p_stage_gates\.mjs"/);
  assert.match(recovery, /import \{validatePStage\} from "\.\/p_stage_gates_eager\.mjs"/);
});

test("a listed directory gaining a file reopens the stage that listed it", () => {
  const fixture = makeFixture({completed: ["P01", "P02", "P03"]});
  try {
    writeIdentity(fixture, "P03", {lists: ["build/tools"]});
    const plan = fixture.plan({git: (_root, args) => args[0] === "rev-parse" ? `${fixture.head}\n` : "build/tools/new_file.mjs\0"});
    assert.equal(plan.firstReopened, "P03");
  } finally { cleanup(fixture); }
});

test("missing, foreign or unsafe stage records fail closed", () => {
  const cases = [
    ["missing", fixture => fs.unlinkSync(path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/code_identity/P01.json`))],
    ["foreign", fixture => writeIdentity(fixture, "P01", {runId: "run-v1-foreign"})],
    ["unsafe", fixture => writeIdentity(fixture, "P01", {unsafeReasons: ["shell-spawn"]})],
    ["commit-sensitive", fixture => writeIdentity(fixture, "P01", {commitSensitive: true})],
  ];
  for (const [name, mutate] of cases) {
    const fixture = makeFixture({completed: ["P01", "P02"]});
    try { mutate(fixture); assert.equal(fixture.plan().firstReopened, "P01", name); }
    finally { cleanup(fixture); }
  }
});

test("any P00 freeze difference or unverifiable base re-freezes as before", () => {
  const freezeFixture = makeFixture();
  try {
    const plan = freezeFixture.plan({freezeNow: () => ({identity: {...freezeFixture.identity, policyHash: "sha256:different"}, capabilitySnapshot: {...freezeFixture.frozenCapability, engineCommit: freezeFixture.head}})});
    assert.equal(plan.action, "refreeze", JSON.stringify(plan));
    const before = fs.readFileSync(path.join(freezeFixture.root, `build/runtime/pipeline/${freezeFixture.episodeId}/receipts/P01.json`));
    applyPEngineRebind({root: freezeFixture.root, episode: freezeFixture.episodeId, job: null, plan});
    assert.equal(latestPEngineRebind({root: freezeFixture.root, episode: freezeFixture.episodeId, runId: freezeFixture.runId}).action, "refreeze");
    assert.deepEqual(fs.readFileSync(path.join(freezeFixture.root, `build/runtime/pipeline/${freezeFixture.episodeId}/receipts/P01.json`)), before);
  } finally { cleanup(freezeFixture); }
  const capabilityFixture = makeFixture();
  try {
    const plan = capabilityFixture.plan({freezeNow: () => ({identity: {...capabilityFixture.identity, engineCommit: capabilityFixture.head}, capabilitySnapshot: {...capabilityFixture.frozenCapability, engineCommit: capabilityFixture.head, treatments: [{id: "different"}]}})});
    assert.equal(plan.action, "rebind", JSON.stringify(plan));
  } finally { cleanup(capabilityFixture); }
  const treeFixture = makeFixture();
  try {
    const plan = treeFixture.plan({treeHash: (_root, ref) => ({hash: ref === "HEAD" ? treeFixture.adoptedTree : "3".repeat(64)})});
    assert.equal(plan.action, "hard-failure", JSON.stringify(plan));
  } finally { cleanup(treeFixture); }
});

test("the ledger rejects tampering", () => {
  const fixture = makeFixture({completed: []});
  try {
    const row = appendPEngineRebind({root: fixture.root, episode: fixture.episodeId, runId: fixture.runId, row: {engineCommit: fixture.head, adoptedEngineTreeHash: fixture.adoptedTree, firstReopened: "P01"}});
    const file = path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/engine_rebinds.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({...row, firstReopened: "P02"})}\n`);
    assert.equal(latestPEngineRebind({root: fixture.root, episode: fixture.episodeId, runId: fixture.runId}), null);
  } finally { cleanup(fixture); }
});

test("the P00 freeze extraction is behaviour-preserving", () => {
  const runtime = fs.readFileSync(path.join(REPO_ROOT, "build/tools/lib/p_stage_runtime.mjs"), "utf8");
  const context = fs.readFileSync(path.join(REPO_ROOT, "build/tools/lib/p00_context.mjs"), "utf8");
  assert.match(runtime, /export function buildP00FreezeIdentity\(/);
  assert.match(runtime, /const frozen=buildP00FreezeIdentity\(\{root,episode,job\}\)/);
  assert.ok(context.indexOf('fail("P00 delivery profile hash is stale")') < context.indexOf('fail("ENGINE_REBIND_REQUIRED"'));
});

test("recordPStageCodeIdentity ignores the npm launcher and keeps only engine-owned reads", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-p-rebind-trace-"));
  const episodeId = episode(), runId = "run-v1-trace";
  try {
    writeJson(root, "package.json", {scripts: {p01: "node build/tools/stage_runner.mjs P01 -- node build/tools/p01_script_evidence.mjs"}});
    writeJson(root, `build/runtime/pipeline/${episodeId}/current.json`, {runId});
    writeText(root, "build/tools/engine_file.mjs", "export const engine = true;\n");
    writeText(root, "committed.mjs", "export const committed = true;\n");
    const git = () => "a".repeat(40);
    const makeTraces = includeStage => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-p-stage-trace-test-"));
      const bodies = [
        {pid: 10, root, entry: "C:/node/npm-cli.js", reads: ["outside/private.mjs"], reasons: ["shell-spawn"], nodeChildren: [11]},
        {schemaVersion: 1, pid: 11, root, entry: path.join(root, "build/tools/stage_runner.mjs"), reads: ["build/tools/engine_file.mjs"], probes: ["build/runtime/cache.json"], lists: [], trees: [], reasons: [], nodeChildren: [12]},
      ];
      if (includeStage) bodies.push({schemaVersion: 1, pid: 12, root, entry: path.join(root, "build/tools/p01_script_evidence.mjs"), reads: ["build/tools/engine_file.mjs", "build/runtime/output.json"], probes: [], lists: [], trees: [], reasons: [], nodeChildren: []});
      for (const body of bodies) fs.writeFileSync(path.join(dir, `${body.pid}.json`), JSON.stringify(body));
      return dir;
    };
    const completeTrace = makeTraces(true);
    const complete = recordPStageCodeIdentity({root, episode: episodeId, stageId: "P01", traceDir: completeTrace, launcherPid: 10, git});
    assert.equal(complete.recorded, true);
    assert.equal(complete.record.complete, true);
    assert.deepEqual(complete.record.unsafeReasons, []);
    assert.ok(complete.record.reads.includes("build/tools/engine_file.mjs"));
    assert.ok(!complete.record.reads.some(file => file.startsWith("build/runtime/")));
    assert.ok(!JSON.stringify(complete.record).includes("outside/private.mjs"));
    const partialTrace = makeTraces(false);
    const partial = recordPStageCodeIdentity({root, episode: episodeId, stageId: "P01", traceDir: partialTrace, launcherPid: 10, git});
    assert.equal(partial.recorded, true);
    assert.equal(partial.record.complete, false);
    assert.ok(partial.record.unsafeReasons.includes("node-child-without-trace"));
    assert.ok(partial.record.unsafeReasons.includes("trace-stage-script-missing"));
  } finally { try { fs.rmSync(root, {recursive: true, force: true}); } catch {} }
});

test("gate manifest attribution re-pin keeps the run and reopens no stage", () => {
  const fixture=makeFixture({changedPaths:["build/gate_manifest.json"]});
  try{
    const gateEntries=Object.fromEntries(Array.from({length:14},(_,number)=>{const stage=`P${String(number).padStart(2,"0")}`,gate=`build/tools/lib/p_stage_gates/${stage}.mjs`;return [gate,digest(fs.readFileSync(path.join(fixture.root,...gate.split("/")))).slice(7)];}));
    const oldManifest={pinnedAt:"before",pinnedBy:"director",files:gateEntries};
    const newManifest={...oldManifest,pinnedAt:"after",pinnedBy:"ship"};
    writeJson(fixture.root,"build/gate_manifest.json",newManifest);
    const oldIdentity={...fixture.identity,inputHashes:{...fixture.identity.inputHashes,"build/gate_manifest.json":digest(Buffer.from(JSON.stringify(oldManifest)))}};
    writeJson(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/run_config.json`,{schemaVersion:"RunConfigV1",runId:fixture.runId,...oldIdentity});
    const gateHashes=Object.fromEntries(Array.from({length:14},(_,number)=>{const stage=`P${String(number).padStart(2,"0")}`;return [`build/tools/lib/p_stage_gates/${stage}.mjs`,stageGateContentHash(fixture.root,stage)];}));
    const nowIdentity={...fixture.identity,inputHashes:{...fixture.identity.inputHashes,...gateHashes,"build/gate_manifest.json":gateHashes["build/tools/lib/p_stage_gates/P00.mjs"]}};
    const git=(_root,args)=>args[0]==="rev-parse"?`${fixture.head}\n`:args[0]==="show"?JSON.stringify(oldManifest):"build/gate_manifest.json\0";
    const plan=fixture.plan({git,freezeNow:()=>({identity:{...nowIdentity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}})});
    assert.equal(plan.action,"rebind",JSON.stringify(plan));assert.equal(plan.firstReopened,null);assert.deepEqual(plan.reopenedStages,[]);
  }finally{cleanup(fixture);}
});

test("provider config changes reopen P04 and preserve P00-P03 receipts", () => {
  const fixture=makeFixture({completed:["P01","P02","P03","P04","P05"],changedPaths:["build/config/provider_contracts.json"]});
  try{
    writeIdentity(fixture,"P01",{reads:["build/config/provider_contracts.json"]});
    const changed={...fixture.identity,providerContractHashes:{contracts:"sha256:new"},inputHashes:{...fixture.identity.inputHashes,"build/config/provider_contracts.json":"sha256:new"}};
    const plan=fixture.plan({freezeNow:()=>({identity:{...changed,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}})});
    assert.equal(plan.action,"rebind",JSON.stringify(plan));assert.equal(plan.firstReopened,"P04");
    applyPEngineRebind({root:fixture.root,episode:fixture.episodeId,plan});
    for(const stage of ["P00","P01","P02","P03"])assert.ok(fs.existsSync(path.join(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/receipts/${stage}.json`)),stage);
    assert.equal(latestPEngineRebind({root:fixture.root,episode:fixture.episodeId,runId:fixture.runId}).frozenIdentity.inputHashes["build/config/provider_contracts.json"],"sha256:new");
  }finally{cleanup(fixture);}
});

test("P05 demand config change reopens P05 only", () => {
  const fixture=makeFixture({completed:["P01","P02","P03","P04","P05"],changedPaths:["build/config/p05_demand.json"]});
  try{
    const changed={...fixture.identity,inputHashes:{...fixture.identity.inputHashes,"build/config/p05_demand.json":"sha256:new"}};
    const plan=fixture.plan({freezeNow:()=>({identity:{...changed,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}})});
    assert.equal(plan.action,"rebind",JSON.stringify(plan));assert.equal(plan.firstReopened,"P05");
    assert.deepEqual(plan.reopenedStages,["P05"]);
  }finally{cleanup(fixture);}
});

test("only P00 consumers refreeze, P07 treatments rebind, and undeclared inputs hard fail", () => {
  const fixture=makeFixture({completed:Array.from({length:8},(_,n)=>`P${String(n+1).padStart(2,"0")}`)});
  try{
    const freeze=identity=>fixture.plan({freezeNow:()=>({identity:{...identity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head}})});
    assert.equal(freeze({...fixture.identity,profileHash:"sha256:changed"}).action,"refreeze");
    assert.equal(freeze({...fixture.identity,inputHashes:{...fixture.identity.inputHashes,[`scripts/${fixture.episodeId}/script.md`]:"sha256:changed"}}).action,"refreeze");
    const treatment=fixture.plan({freezeNow:()=>({identity:{...fixture.identity,engineCommit:fixture.head,adoptedEngineTreeHash:fixture.adoptedTree,capabilitySnapshotHash:"sha256:new"},capabilitySnapshot:{...fixture.frozenCapability,engineCommit:fixture.head,treatments:[{id:"P07-chart",status:"qualified"}]}})});
    assert.equal(treatment.action,"rebind",JSON.stringify(treatment));assert.equal(treatment.firstReopened,"P07");
    const unknown=freeze({...fixture.identity,newFrozenField:"sha256:unknown"});
    assert.equal(unknown.code,"REBIND_UNDECLARED_COMPONENT");assert.equal(unknown.component,"newFrozenField");
    applyPEngineRebind({root:fixture.root,episode:fixture.episodeId,plan:unknown});
    const marker=JSON.parse(fs.readFileSync(path.join(fixture.root,`build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/rebind_hard_failure.json`),"utf8"));
    assert.equal(marker.code,"REBIND_UNDECLARED_COMPONENT");
    const director=JSON.parse(fs.readFileSync(path.join(fixture.root,marker.directorWorkItemPath),"utf8"));
    assert.equal(director.status,"queued");assert.equal(director.component,"newFrozenField");
    assert.equal(latestPEngineRebind({root:fixture.root,episode:fixture.episodeId,runId:fixture.runId}).action,"hard-failure");
    assert.equal(fixture.plan().code,"REBIND_UNDECLARED_COMPONENT","a repeat probe keeps the original hard failure classification");
  }finally{cleanup(fixture);}
});

test("every declared frozen identity key has a decision row and retry identity scopes provider inputs", () => {
  const fixture=makeFixture();
  try{
    const runSchema=JSON.parse(fs.readFileSync(path.join(REPO_ROOT,"build/schemas/RunConfigV1.schema.json"),"utf8"));
    for(const key of Object.keys(runSchema.properties).filter(key=>!["schemaVersion","runId","engineCommit","adoptedEngineTreeHash"].includes(key)))assert.ok(frozenComponentDecision(key),`RunConfigV1.${key}`);
    for(const key of Object.keys(fixture.identity).filter(key=>!["engineCommit","adoptedEngineTreeHash"].includes(key)))assert.ok(frozenComponentDecision(key),key);
    for(const key of Object.keys(fixture.identity.inputHashes))assert.ok(frozenComponentDecision(`inputHashes.${key}`),key);
    assert.ok(frozenComponentDecision("providerContractHashes.contracts"));
    const gateHash=digest(fs.readFileSync(path.join(fixture.root,"build/tools/lib/p_stage_gates/P04.mjs"))).slice(7);
    writeJson(fixture.root,"build/gate_manifest.json",{pinnedAt:"first",files:{"build/tools/lib/p_stage_gates/P04.mjs":gateHash}});
    writeJson(fixture.root,"build/config/provider_contracts.json",{version:1});
    const args={root:fixture.root,episodeId:fixture.episodeId,job:{jobId:"fixture",episode:fixture.episodeId},jobDir:null};
    const p01=computePStageInputIdentity({...args,stageId:"P01"}),p04=computePStageInputIdentity({...args,stageId:"P04"});
    writeJson(fixture.root,"build/gate_manifest.json",{pinnedAt:"second",files:{"build/tools/lib/p_stage_gates/P04.mjs":gateHash}});
    writeJson(fixture.root,"build/config/provider_contracts.json",{version:2});
    assert.equal(computePStageInputIdentity({...args,stageId:"P01"}),p01);
    assert.notEqual(computePStageInputIdentity({...args,stageId:"P04"}),p04);
  }finally{cleanup(fixture);}
});

test("every file the real P00 freeze hashes has a rebind decision row", () => {
  // Ship 111: W554 froze channel_target_locks.json and media_review_policy.json without decision rows, so the first P00
  // after adoption hard failed REBIND_UNDECLARED_COMPONENT. Scan the producer and the P00 validator, not a fixture.
  const runtime=fs.readFileSync(path.join(REPO_ROOT,"build/tools/lib/p_stage_runtime.mjs"),"utf8");
  const hashed=[...runtime.matchAll(/addHash\("([^"]+)"/g)].map(match=>match[1]);
  assert.ok(hashed.includes("build/config/channel_target_locks.json"),"the scan finds the P00 freeze literals");
  for(const name of hashed)assert.ok(frozenComponentDecision(`inputHashes.${name}`),`P00 freezes ${name} without a rebind decision row`);
  const validator=fs.readFileSync(path.join(REPO_ROOT,"build/tools/lib/p00_context.mjs"),"utf8");
  const required=[...validator.matchAll(/for \(const relative of \[([^\]]+)\]\)/g)].flatMap(match=>[...match[1].matchAll(/"([^"]+)"/g)].map(row=>row[1]));
  assert.ok(required.includes("build/config/treatment_categories.json"),"the scan finds the P00 validator's frozen inputs");
  for(const name of required)assert.ok(hashed.includes(name),`P00 validates ${name} but the freeze never hashes it`);
});

test("an unlisted P gate is bound by its file content", () => {
  const fixture=makeFixture();
  try{
    const before=stageGateContentHash(fixture.root,"P07");
    writeText(fixture.root,"build/tools/lib/p_stage_gates/P07.mjs","export const stage = 'P07 changed';\n");
    assert.notEqual(stageGateContentHash(fixture.root,"P07"),before);
    assert.equal(stageGateContentHash(fixture.root,"P06"),digest(Buffer.from('export const stage = "P06";\n')));
  }finally{cleanup(fixture);}
});

test("a P04 provider rebind gives an unchanged P01 receipt a short-circuit hit", async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"tqp-p04-rebind-reuse-"));
  const episodeId=episode(),runId="run-v1-fixture",jobId="fixture-job";
  try{
    const artifact=(stage,role,payload)=>{
      const relative=`build/runtime/pipeline/${episodeId}/runs/${runId}/${stage}-${role}.json`;
      const bytes=`${JSON.stringify(payload)}\n`;
      writeText(root,relative,bytes);writeText(root,`${relative}.manifest.json`,"manifest");
      return {role,path:relative,sha256:digest(bytes),payloadSchema:"FixtureV1",manifestPath:`${relative}.manifest.json`,manifestHash:digest("manifest")};
    };
    writeText(root,"build/tools/p01_script_evidence.mjs","fixture implementation\n");
    const oldInputs={"build/config/provider_contracts.json":digest("old")};
    const newInputs={"build/config/provider_contracts.json":digest("new")};
    const previous={episodeId,jobId,runId,stageId:"P00",outputs:[artifact("P00","run-config",{value:"upstream"})]};
    const receipt={episodeId,jobId,runId,stageId:"P01",stageRunId:"stage-run-one",inputHashes:oldInputs,dependencies:[{contentIdentity:digest("dependency")}],outputs:[artifact("P01","script-package",{value:"retained"})]};
    writeJson(root,`build/runtime/pipeline/${episodeId}/runs/${runId}/run_config.json`,{inputHashes:oldInputs});
    writeJson(root,`build/runtime/pipeline/${episodeId}/receipts/P00.json`,previous);
    writeJson(root,`build/runtime/pipeline/${episodeId}/receipts/P01.json`,receipt);
    recordPStageReuseBoundary({root,receipt,previousReceipt:previous});
    appendPEngineRebind({root,episode:episodeId,runId,row:{action:"rebind",engineCommit:"b".repeat(40),adoptedEngineTreeHash:"2".repeat(64),firstReopened:"P04",frozenIdentity:{inputHashes:newInputs}}});
    const context={root,episode:episodeId,jobId,runId,stageId:"P01",runConfig:{inputHashes:newInputs},paths:{receipts:path.join(root,`build/runtime/pipeline/${episodeId}/receipts`)}};
    const result=await tryReusePStageReceipt({context,validateReceipt:async()=>({ok:true,errors:[]})});
    assert.equal(result.reason,"hit",JSON.stringify(result));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("W721: an unaffected downstream stage offers its archived receipt back; an affected one never does", () => {
  const completed = Array.from({length: 12}, (_, index) => `P${String(index + 1).padStart(2, "0")}`);
  const changed = "build/tools/lib/p_stage_gates/P11.mjs";
  const fixture = makeFixture({completed, changedPaths: [changed]});
  try {
    writeIdentity(fixture, "P11", {reads: [changed]});
    const plan = fixture.plan();
    assert.deepEqual(plan.reopenedStages, ["P11", "P12"]);
    assert.ok(plan.affectedStages.includes("P11") && !plan.affectedStages.includes("P12"), "only P11's own reads changed");
    applyPEngineRebind({root: fixture.root, episode: fixture.episodeId, job: null, plan});
    const receipt = rel => path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/receipts/${rel}.json`);
    assert.equal(fs.existsSync(receipt("P12")), false, "the rebind archived P12");
    assert.equal(restoreArchivedStage({root: fixture.root, episode: fixture.episodeId, runId: fixture.runId, stageId: "P11"}), null, "a changed stage is never restored");
    const candidate = restoreArchivedStage({root: fixture.root, episode: fixture.episodeId, runId: fixture.runId, stageId: "P12"});
    assert.ok(candidate && fs.existsSync(receipt("P12")), "P12's receipt is offered back for the reuse check");
    assert.ok(fs.existsSync(path.join(fixture.root, `build/runtime/pipeline/${fixture.episodeId}/runs/${fixture.runId}/stages/P12/output.json`)), "with its outputs");
    const archived = path.join(fixture.root, candidate.archive, "files", `build/runtime/pipeline/${fixture.episodeId}/receipts/P12.json`);
    candidate.undo();
    assert.equal(fs.existsSync(receipt("P12")), false, "a reuse miss removes the restored copy");
    assert.ok(fs.existsSync(archived), "the archive itself is never modified");
  } finally { cleanup(fixture); }
});

test("W721: P04 reuses only fresh results with no unfinished frontier; provenance is not content", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-p04-guard-"));
  try {
    const out = (name, value) => { writeJson(root, `p04/${name}.json`, value); return {role: name, path: `p04/${name}.json`}; };
    const receipt = (completedAt, demand, ledger) => ({completedAt, outputs: [out("demand", demand), out("query-ledger", {items: ledger})]});
    const now = new Date().toISOString(), old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    assert.equal(p04LiveGuard(root, receipt(now, {deferred: []}, [{status: "completed"}])), null);
    assert.equal(p04LiveGuard(root, receipt(old, {deferred: []}, [])), "p04-results-expired");
    assert.equal(p04LiveGuard(root, receipt(now, {deferred: [{requirementId: "r"}]}, [])), "p04-deferred-work");
    assert.equal(p04LiveGuard(root, receipt(now, {deferred: []}, [{status: "deferred"}])), "p04-frontier-unfinished");
    const a = {runId: "run-a", engineCommit: "a".repeat(40), adoptedEngineTreeHash: "1".repeat(64), capturedAt: "x", value: 1};
    const b = {runId: "run-b", engineCommit: "b".repeat(40), adoptedEngineTreeHash: "2".repeat(64), capturedAt: "y", value: 1};
    assert.deepEqual(stableReuseProjection(a), stableReuseProjection(b), "engine attribution never changes stage content identity");
    assert.notDeepEqual(stableReuseProjection(a), stableReuseProjection({...b, value: 2}));
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
