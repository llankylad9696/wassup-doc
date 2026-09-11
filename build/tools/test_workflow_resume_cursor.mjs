#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const wavBytes=(seconds,sampleRate=8000)=>{const samples=Math.max(1,Math.round(seconds*sampleRate)),dataBytes=samples*2,out=Buffer.alloc(44+dataBytes);out.write("RIFF",0);out.writeUInt32LE(36+dataBytes,4);out.write("WAVE",8);out.write("fmt ",12);out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);out.writeUInt32LE(sampleRate,24);out.writeUInt32LE(sampleRate*2,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);out.write("data",36);out.writeUInt32LE(dataBytes,40);return out;};
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
import {
  reconcileWorkflowResumeCursor,
  WORKFLOW_RESUME_CHECKPOINT_KIND,
  WORKFLOW_RESUME_MIN_STAGE,
  WORKFLOW_RESUME_MAX_STAGE,
  workflowStepContractSha256,
} from "./lib/workflow_resume_cursor.mjs";
import {
  claimWorkOrder,
  completeWorkOrder,
  loadWorkOrderStore,
  reconcileWorkOrders,
  syncWorkflowWorkOrders,
} from "./lib/work_orders.mjs";

assert.equal(WORKFLOW_RESUME_MIN_STAGE, 16);
assert.equal(WORKFLOW_RESUME_MAX_STAGE, 30);

const makeOrder = ({episode, id, stage, stepId, packageScript, args = [], dependencies = []}) => ({
  id,
  schemaVersion: 1,
  episode,
  stage,
  type: "RUN_STAGE_WORKFLOW",
  inputs: {stepId, packageScript, args},
  inputHashes: {},
  dependencies,
  status: "completed",
  attempts: 1,
  result: {value: {ok: true}, evidence: []},
  failure: null,
  createdAt: "2026-08-25T00:00:00.000Z",
  updatedAt: "2026-08-25T00:01:00.000Z",
});
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
};
const writeStore = (root, episode, jobId, orders) => {
  const jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  const file = path.join(jobDir, "work_orders.json");
  fs.writeFileSync(file, `${JSON.stringify({schemaVersion: 1, episode, jobId, updatedAt: "2026-08-25T00:01:00.000Z", orders, history: []}, null, 2)}\n`);
  return file;
};

// Production completion mutates a real durable work order and reconciliation is allowed to churn
// order.updatedAt after the completed history row is appended. Checkpoint adoption must therefore
// bind the current durable completion generation from history, not the mutable order.updatedAt.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-completion-generation-lifecycle-"));
  const episode="EP901",jobId="workflow-resume-completion-generation-lifecycle";
  const output="build/lifecycle-output.json";
  const step={id:"lifecycle-producer",kind:"producer",packageScript:"fixture:lifecycle",args:[],artifact:output};
  const map={stages:[{id:"S25",requires:["S24"],outerSupervisor:{workflow:[step]}}]};
  try {
    syncWorkflowWorkOrders({root,episode,jobId,stage:"S25",workflow:[step]});
    let store=loadWorkOrderStore({root,episode,jobId});
    const order=Object.values(store.orders)[0];
    claimWorkOrder({root,episode,jobId,id:order.id,owner:"fixture-lifecycle"});
    write(root,output,`${JSON.stringify({episode,stage:"S25",generation:1})}\n`);
    completeWorkOrder({root,episode,jobId,id:order.id,owner:"fixture-lifecycle",result:{ok:true}});
    store=loadWorkOrderStore({root,episode,jobId});
    const completion=store.history.filter(row=>row.event==="completed"&&row.orderId===order.id&&row.status==="completed");
    assert.equal(completion.length,1,"real completion emits one durable row for the current generation");
    const completionAt=completion[0].at;
    while(Date.now()<=Date.parse(store.orders[order.id].updatedAt)) {}
    reconcileWorkOrders({root,episode,jobId});
    store=loadWorkOrderStore({root,episode,jobId});
    assert.notEqual(store.orders[order.id].updatedAt,completionAt,"later reconciliation churns mutable order.updatedAt after completion");
    const sealed=reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map},mutate:true});
    assert.deepEqual(sealed.adopted,[order.id]);
    store=loadWorkOrderStore({root,episode,jobId});
    assert.equal(store.orders[order.id].result.workflowCheckpoint.completionAt,completionAt,"checkpoint adoption binds the current durable completion generation despite updatedAt churn");
  } finally {fs.rmSync(root,{recursive:true,force:true});}
}

// Checkpoint adoption is causally after the durable completion event. ISO serialization has only
// millisecond precision, so an immediate adoption can initially equal the completion timestamp.
// The writer must wait for real wall time to become strictly later; if the clock is frozen,
// rolled back, or the durable completion is future-dated, reconciliation must fail closed rather
// than persist a checkpoint whose own completionAt/capturedAt chronology is invalid.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-adoption-clock-"));
  const episode="EP901",jobId="workflow-resume-adoption-clock";
  const output="build/adoption-clock-output.json";
  const step={id:"clock-producer",kind:"producer",packageScript:"fixture:clock",args:[],artifact:output};
  const map={stages:[{id:"S25",requires:["S24"],outerSupervisor:{workflow:[step]}}]};
  const order=makeOrder({episode,id:"WO-CLOCK",stage:"S25",stepId:step.id,packageScript:step.packageScript,args:step.args});
  order.inputs.jobId=jobId;
  const storeFile=writeStore(root,episode,jobId,{[order.id]:order});
  const RealDate=Date,completionMs=RealDate.parse("2026-09-07T00:00:00.000Z");
  const persistCompletion=()=>{
    const store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    store.orders[order.id].result={value:{ok:true},evidence:[]};
    store.history=[{at:new RealDate(completionMs).toISOString(),event:"completed",orderId:order.id,status:"completed",owner:"fixture-clock"}];
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
  };
  try {
    write(root,output,`${JSON.stringify({episode,stage:"S25",generation:1})}\n`);
    persistCompletion();
    let zeroArgDateCalls=0;
    class EqualThenLaterDate extends RealDate {
      constructor(...args){if(args.length) super(...args);else super(zeroArgDateCalls++===0?completionMs:completionMs+1);}
      static now(){return zeroArgDateCalls===0?completionMs:completionMs+1;}
    }
    globalThis.Date=EqualThenLaterDate;
    const sealed=reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map},mutate:true});
    assert.deepEqual(sealed.adopted,[order.id]);
    let adopted=JSON.parse(fs.readFileSync(storeFile,"utf8")).orders[order.id].result.workflowCheckpoint;
    assert.equal(adopted.completionAt,new RealDate(completionMs).toISOString());
    assert.equal(adopted.capturedAt,new RealDate(completionMs+1).toISOString(),"same-millisecond completion/adoption waits for a genuinely later capture timestamp");
    assert(Date.parse(adopted.completionAt)<Date.parse(adopted.capturedAt));

    // Restore an unsealed completed row and hold real wall time behind its durable completion.
    const reset=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    reset.orders[order.id].result={value:{ok:true},evidence:[]};
    reset.orders[order.id].updatedAt=new RealDate(completionMs-1).toISOString();
    reset.history=[{at:new RealDate(completionMs).toISOString(),event:"completed",orderId:order.id,status:"completed",owner:"fixture-clock-rollback"}];
    fs.writeFileSync(storeFile,`${JSON.stringify(reset,null,2)}\n`);
    class RolledBackDate extends RealDate {
      constructor(...args){if(args.length) super(...args);else super(completionMs-1);}
      static now(){return completionMs-1;}
    }
    globalThis.Date=RolledBackDate;
    assert.throws(()=>reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map},mutate:true}),/clock did not advance beyond durable completion/i,"clock rollback/future completion must fail closed before checkpoint persistence");
    adopted=JSON.parse(fs.readFileSync(storeFile,"utf8")).orders[order.id].result.workflowCheckpoint;
    assert.equal(adopted,undefined,"failed clock chronology cannot persist a bounded-completion checkpoint");
  } finally {
    globalThis.Date=RealDate;
    fs.rmSync(root,{recursive:true,force:true});
  }
}

// A durable restart checkpoint cannot adopt bytes reached through an in-project junction to an
// external workspace. Lexical containment alone previously treated this as a valid S16 input.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-symlink-")),outside=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-outside-"));
  const episode=["EP","904"].join(""),jobId="workflow-resume-symlink-fixture",link=path.join(root,"linked-outside");
  try {
    fs.writeFileSync(path.join(outside,"input.json"),"external-resume-input\n"); fs.symlinkSync(outside,link,"junction"); write(root,"build/output.json","output\n");
    const step={id:"external-input",kind:"deterministic-producer",packageScript:"fixture:external",args:["--input","linked-outside/input.json"],inputs:["linked-outside/input.json"],artifact:"build/output.json"};
    const map={stages:[{id:"S16",requires:[],outerSupervisor:{workflow:[step]}}]};
    writeStore(root,episode,jobId,{"WO-S16-EXTERNAL":makeOrder({episode,id:"WO-S16-EXTERNAL",stage:"S16",stepId:step.id,packageScript:step.packageScript,args:step.args})});
    const inspected=reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map},mutate:false});
    assert.deepEqual(inspected.adopted,[],"external linked bytes are never adopted into a restart checkpoint");
    assert.deepEqual(inspected.invalidated,["WO-S16-EXTERNAL"],"completed work backed by an external linked input is invalidated");
  } finally { if(fs.existsSync(link))fs.unlinkSync(link); fs.rmSync(root,{recursive:true,force:true}); fs.rmSync(outside,{recursive:true,force:true}); }
}

// Raw durable work-order args retain EP### while the current execution-map step is expanded for
// the active episode. They are the same contract and must not be invalidated merely by expansion.
// S15 is present in both the map and store to prove the generic downstream cursor never adopts,
// invalidates or reopens exact-review history owned by S15's separate monotonic recovery path.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-resume-cursor-"));
  const episode = ["EP", "904"].join("");
  const jobId = "workflow-resume-fixture";
  const map = {
    stages: [
      {
        id: "S15",
        requires: [],
        outerSupervisor: {workflow: [{
          id: "exact-review",
          kind: "independent-review-draft",
          packageScript: "fixture:s15",
          args: ["--input", "build/EP###/s15-input.json"],
          inputs: ["build/EP###/s15-input.json"],
          artifact: "build/EP###/s15-output.json",
        }]},
      },
      {
        id: "S16",
        requires: ["S15"],
        outerSupervisor: {workflow: [{
          id: "apply-selection",
          kind: "deterministic-producer",
          packageScript: "fixture:apply",
          args: ["--input", "build/EP###/selection.json"],
          inputs: ["build/EP###/selection.json"],
          artifact: "build/EP###/applied.json",
        }]},
      },
      {
        id: "S17",
        requires: ["S16"],
        outerSupervisor: {workflow: [{
          id: "generate-residual",
          kind: "deterministic-producer",
          packageScript: "fixture:generate",
          args: ["--input", "build/EP###/applied.json"],
          inputs: ["build/EP###/applied.json"],
          artifact: "build/EP###/generated.json",
        }]},
      },
    ],
  };
  write(root, `build/${episode}/s15-input.json`, "s15-input-v1\n");
  write(root, `build/${episode}/s15-output.json`, "s15-output-v1\n");
  write(root, `build/${episode}/selection.json`, "selection-v1\n");
  write(root, `build/${episode}/applied.json`, "applied-v1\n");
  write(root, `build/${episode}/generated.json`, "generated-v1\n");
  const storeFile = writeStore(root, episode, jobId, {
    "WO-S15": makeOrder({episode, id: "WO-S15", stage: "S15", stepId: "exact-review", packageScript: "fixture:s15", args: ["--input", "build/EP###/s15-input.json"]}),
    "WO-S16": makeOrder({episode, id: "WO-S16", stage: "S16", stepId: "apply-selection", packageScript: "fixture:apply", args: ["--input", "build/EP###/selection.json"]}),
    // Deliberately no direct work-order dependency: the execution map owns this stage edge.
    "WO-S17": makeOrder({episode, id: "WO-S17", stage: "S17", stepId: "generate-residual", packageScript: "fixture:generate", args: ["--input", "build/EP###/applied.json"]}),
  });

  const snapshot = {job: {episode, jobId}, map};
  const inspected = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
  assert.deepEqual(inspected.adopted, ["WO-S16", "WO-S17"], "legacy downstream completions are visible but not silently trusted during inspection");
  assert.equal(inspected.checked, 2, "S15 is outside the generic downstream checkpoint surface");
  assert.equal(inspected.changed, false);

  const adopted = reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
  assert.equal(adopted.changed, true);
  assert.deepEqual(adopted.adopted, ["WO-S16", "WO-S17"]);
  let store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
  for (const id of ["WO-S16", "WO-S17"]) {
    const checkpoint = store.orders[id].result.workflowCheckpoint;
    assert.equal(checkpoint.kind, WORKFLOW_RESUME_CHECKPOINT_KIND);
    assert.equal(checkpoint.orderId, id);
    assert.match(checkpoint.inputProjectionSha256, /^[a-f0-9]{64}$/);
    assert.match(checkpoint.outputProjectionSha256, /^[a-f0-9]{64}$/);
  }
  assert.equal(store.orders["WO-S15"].status, "completed");
  assert.equal(store.orders["WO-S15"].result.workflowCheckpoint, undefined, "S15 history remains owned by the exact S15 recovery subsystem");
  const contract = workflowStepContractSha256({stage: map.stages[1], step: map.stages[1].outerSupervisor.workflow[0], episode});
  assert.equal(store.orders["WO-S16"].result.workflowCheckpoint.stepContractSha256, contract);
  assert.equal(reconcileWorkflowResumeCursor({root, snapshot, mutate: false}).valid, 2, "expanded EP token and raw durable args compare equal");

  write(root, `build/${episode}/selection.json`, "selection-v2\n");
  const drift = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
  assert.deepEqual(drift.invalidated, ["WO-S16"]);
  assert.deepEqual(drift.cascaded, ["WO-S17"], "canonical cross-stage dependency invalidates S17 without an explicit order edge");

  const repaired = reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
  assert.equal(repaired.changed, true);
  assert.deepEqual(repaired.invalidated, ["WO-S16"]);
  assert.deepEqual(repaired.cascaded, ["WO-S17"]);
  store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
  assert.equal(store.orders["WO-S16"].status, "pending");
  assert.equal(store.orders["WO-S17"].status, "pending");
  assert.equal(store.orders["WO-S16"].result, null);
  assert.equal(store.orders["WO-S17"].result, null);
  assert.equal(store.orders["WO-S15"].status, "completed", "downstream replay cannot reopen S15");
  assert.deepEqual(store.orders["WO-S15"].result, {value: {ok: true}, evidence: []});
  assert.equal(store.history.some(row => row.event === "workflow-checkpoint-invalidated" && row.orderId === "WO-S16"), true);
  assert.equal(store.history.some(row => row.event === "workflow-dependent-invalidated" && row.orderId === "WO-S17"), true);
  assert.equal(store.history.some(row => row.orderId === "WO-S15"), false, "generic cursor writes no S15 history event");
  fs.rmSync(root, {recursive: true, force: true});
}

// Resume inspection must use the canonical execution map even when a caller's
// boundary snapshot is stage-limited.  Otherwise a completed S17 residual
// producer can be reused without its generated manifest and the next bind step
// fails downstream with a misleading "manifest missing" error.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-resume-s17-canonical-map-"));
  const episode = "EP902";
  const jobId = "workflow-resume-s17-canonical-map";
  const canonicalMap = {
    stages: [
      {id: "S16", requires: [], outerSupervisor: {workflow: [{id: "apply-selection", kind: "deterministic-producer", packageScript: "fixture:apply", args: [], artifact: "build/applied.json"}]}},
      {id: "S17", requires: ["S16"], persistentSupervisor: {workflow: [{
        id: "execute-terminal-residuals",
        kind: "remote-producer-if-needed",
        packageScript: "image:generate:residuals",
        args: ["--episode", "EP###", "--plan", "build/generated_residual_plan.json", "--attestation", "assets/history/_review/terminal_miss_attestation.json"],
      }]}},
    ],
  };
  try {
    write(root, "production/EXECUTION_MAP.json", `${JSON.stringify(canonicalMap, null, 2)}\n`);
    const order = makeOrder({
      episode,
      id: "WO-S17-EXECUTE",
      stage: "S17",
      stepId: "execute-terminal-residuals",
      packageScript: "image:generate:residuals",
      args: ["--episode", "EP###", "--plan", "build/generated_residual_plan.json", "--attestation", "assets/history/_review/terminal_miss_attestation.json"],
    });
    writeStore(root, episode, jobId, {[order.id]: order});
    // Deliberately omit S17 from the snapshot to model a stage-limited boundary.
    const snapshot = {job: {episode, jobId}, map: {stages: [canonicalMap.stages[0]]}};
    const inspected = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
    assert.deepEqual(inspected.invalidated, [order.id], "canonical map catches a missing S17 generated manifest despite a stage-limited snapshot");
    assert.deepEqual(inspected.cascaded, []);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
}

// Branch-aware invalidation: S19 and S20 are independent parents of S21. Drifting S19 must replay
// S21 and its descendants while preserving the still-valid S20 branch.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-resume-branch-"));
  const episode = ["EP", "908"].join("");
  const jobId = "workflow-resume-branch-fixture";
  const stage = (id, requires, stepId, input, output) => ({
    id,
    requires,
    outerSupervisor: {workflow: [{id: stepId, kind: "deterministic-producer", packageScript: `fixture:${id.toLowerCase()}`, args: ["--input", input], inputs: [input], artifact: output}]},
  });
  const map = {stages: [
    stage("S19", [], "music", "build/EP###/music-input.json", "build/EP###/music.json"),
    stage("S20", [], "sfx", "build/EP###/sfx-input.json", "build/EP###/sfx.json"),
    stage("S21", ["S19", "S20"], "storyboard", "build/EP###/music.json", "build/EP###/storyboard.json"),
    stage("S22", ["S21"], "compile", "build/EP###/storyboard.json", "build/EP###/compiled.json"),
  ]};
  for (const [name, value] of [["music-input", "music-input-v1"], ["sfx-input", "sfx-input-v1"], ["music", "music"], ["sfx", "sfx"], ["storyboard", "storyboard"], ["compiled", "compiled"]]) write(root, `build/${episode}/${name}.json`, `${value}\n`);
  const orders = Object.fromEntries(map.stages.map(stageRow => {
    const step = stageRow.outerSupervisor.workflow[0];
    return [`WO-${stageRow.id}`, makeOrder({episode, id: `WO-${stageRow.id}`, stage: stageRow.id, stepId: step.id, packageScript: step.packageScript, args: step.args})];
  }));
  const storeFile = writeStore(root, episode, jobId, orders);
  const snapshot = {job: {episode, jobId}, map};
  reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
  assert.equal(reconcileWorkflowResumeCursor({root, snapshot, mutate: false}).valid, 4);

  write(root, `build/${episode}/music-input.json`, "music-input-v2\n");
  const drift = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
  assert.deepEqual(drift.invalidated, ["WO-S19"]);
  assert.deepEqual(drift.cascaded, ["WO-S21", "WO-S22"]);
  reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
  const store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
  assert.equal(store.orders["WO-S19"].status, "pending");
  assert.equal(store.orders["WO-S21"].status, "pending");
  assert.equal(store.orders["WO-S22"].status, "pending");
  assert.equal(store.orders["WO-S20"].status, "completed", "independent S20 branch remains reusable");
  assert.equal(store.orders["WO-S20"].result.workflowCheckpoint.kind, WORKFLOW_RESUME_CHECKPOINT_KIND);
  fs.rmSync(root, {recursive: true, force: true});
}

// S23/S24 restart checkpoints own manifest-described immutable bytes, never the mutable chapter tree.
// Derive the real qualification chapter id from the committed fixture reasoner so this cannot drift
// back to scenario.chapters editorial-section fiction.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-s23-s24-real-ep901-"));
  const episode="EP901",jobId="workflow-resume-s23-s24-real-ep901";
  const reasoner=fs.readFileSync(path.join(process.cwd(),"build/tools/lib/build1_qualification_fixture_reasoning.mjs"),"utf8"),match=reasoner.match(/scenes\.push\(\{kind:\s*["']chapter["'],\s*id:\s*["']([^"']+)["']/);
  assert.equal(match?.[1],"ch0_fixture");
  const chapterId=match[1],duration=64.904,q25=value=>Math.round(value*25)/25,chapters=`videos/${episode}/chapters`,indexRel=`${chapters}/${chapterId}/index.html`,manifestRel=`${chapters}/manifest.json`,sliceRel=`${chapters}/${chapterId}/input-audio.mp3`,sliceManifestRel=`build/chapter_slice_manifest_${episode}.json`,auditRel="build/audit_pass.json";
  const put=(relative,value)=>write(root,relative,typeof value==="string"||Buffer.isBuffer(value)?value:`${JSON.stringify(value,null,2)}\n`);
  const sha=relative=>crypto.createHash("sha256").update(fs.readFileSync(path.join(root,relative))).digest("hex");
  const s23Step={id:"generate-composition",kind:"producer",packageScript:"gen",args:[],env:{EPISODE_ID:"EP###"}};
  const sliceStep={id:"slice-episode-before-audit",kind:"producer",packageScript:"slice",args:["EP###"]};
  const auditStep={id:"run-structural-audit",kind:"deterministic-validator",packageScript:"audit",args:["videos/EP###/chapters"]};
  const map={stages:[
    {id:"S23",requires:[],evidence:["build/render_plan.json","videos/EP###/chapters/manifest.json"],recoveryValidator:"composition-evidence-v2",outerSupervisor:{workflow:[s23Step]}},
    {id:"S24",requires:["S23","slice"],evidence:["build/chapter_slice_manifest_EP###.json",auditRel],recoveryValidator:"slice-audit-evidence-v2",outerSupervisor:{workflow:[sliceStep,auditStep]}},
  ]};
  const s23Order=makeOrder({episode,id:"WO-S23",stage:"S23",stepId:s23Step.id,packageScript:s23Step.packageScript,args:s23Step.args});
  const sliceOrder=makeOrder({episode,id:"WO-S24-SLICE",stage:"S24",stepId:sliceStep.id,packageScript:sliceStep.packageScript,args:sliceStep.args,dependencies:["WO-S23"]});
  const auditOrder=makeOrder({episode,id:"WO-S24-AUDIT",stage:"S24",stepId:auditStep.id,packageScript:auditStep.packageScript,args:auditStep.args,dependencies:["WO-S24-SLICE"]});
  sliceOrder.status="pending";sliceOrder.attempts=0;sliceOrder.result=null;auditOrder.status="pending";auditOrder.attempts=0;auditOrder.result=null;
  const storeFile=writeStore(root,episode,jobId,{"WO-S23":s23Order,"WO-S24-SLICE":sliceOrder,"WO-S24-AUDIT":auditOrder}),snapshot={job:{episode,jobId},map};
  try {
    put("build/data.mjs",`// ${episode}\nexport const CHAPTERS=[{id:'${chapterId}',start:0,end:${duration}}];\n`);
    put("build/render_plan.json",{episode,elements:[]}); put(indexRel,"<html>real ch0_fixture</html>\n");
    put(manifestRel,[{id:chapterId,dur:q25(duration),file:`${chapterId}/index.html`,elements:[],outputSha256:sha(indexRel)}]);
    let result=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(result.adopted,["WO-S23"],"S23 adopts render plan + manifest + exact real ch0_fixture index bytes");
    let store=JSON.parse(fs.readFileSync(storeFile,"utf8")),s23Paths=store.orders["WO-S23"].result.workflowCheckpoint.outputPaths;
    assert.deepEqual([...s23Paths].sort(),["build/render_plan.json",manifestRel,indexRel].sort());
    assert.equal(s23Paths.includes(chapters),false,"S23 cursor never recursively projects chapters");

    put("assets/TH_Converted.mp3","source bytes\n");put(sliceRel,wavBytes(duration));
    const sliceDoc={schemaVersion:1,episode,createdAt:"2026-09-07T01:00:00.000Z",runId:"s24",source:"assets/TH_Converted.mp3",sourceSha256:sha("assets/TH_Converted.mp3"),mode:"vo-only",entries:[{id:chapterId,start:0,end:duration,durationSeconds:duration,file:sliceRel,outputSha256:sha(sliceRel)}]};
    put(sliceManifestRel,sliceDoc);put(auditRel,{episode,status:"PASS",at:"2026-09-07T01:00:01.000Z",chaptersDir:chapters.replaceAll("/",path.sep)});
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    for(const id of ["WO-S24-SLICE","WO-S24-AUDIT"]){store.orders[id].status="completed";store.orders[id].attempts=1;store.orders[id].result={value:{ok:true},evidence:[]};}
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    result=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(result.adopted,["WO-S24-AUDIT","WO-S24-SLICE"]);
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    const slicePaths=store.orders["WO-S24-SLICE"].result.workflowCheckpoint.outputPaths,auditPaths=store.orders["WO-S24-AUDIT"].result.workflowCheckpoint.outputPaths;
    assert.deepEqual([...slicePaths].sort(),[sliceManifestRel,sliceRel].sort(),"S24 slice checkpoint owns manifest + exact referenced slice only");
    assert.deepEqual(auditPaths,[auditRel],"S24 audit checkpoint owns only the semantic audit receipt");

    // Audit-created junctions and later render/provenance media are siblings, not checkpoint-owned bytes.
    put("assets/vendor/fixture.js","vendor\n");fs.symlinkSync(path.join(root,"assets"),path.join(root,...`${chapters}/${chapterId}/assets`.split("/")),"junction");
    put(`${chapters}/${chapterId}/render.mp4`,"render\n");put(`${chapters}/${chapterId}/render_provenance.json`,"{}\n");
    assert.equal(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).valid,3,"later junction/render additions do not stale S23/S24 owned projections");

    put(sliceManifestRel,{...sliceDoc,createdAt:"2026-09-07T01:05:00.000Z",runId:"s25-rerun"});
    put(auditRel,{episode,status:"PASS",at:"2026-09-07T01:05:01.000Z",chaptersDir:path.join(root,...chapters.split("/"))});
    assert.equal(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).valid,3,"S25 receipt reissue excludes only createdAt/runId/audit at and canonicalizes chaptersDir spelling");

    put(indexRel,"index drift\n");
    result=reconcileWorkflowResumeCursor({root,snapshot,mutate:false});
    assert.deepEqual(result.invalidated,["WO-S23"]);assert.deepEqual(result.cascaded,["WO-S24-AUDIT","WO-S24-SLICE"]);
    put(indexRel,"<html>real ch0_fixture</html>\n");put(manifestRel,[{id:chapterId,dur:q25(duration),file:`${chapterId}/index.html`,elements:[],outputSha256:sha(indexRel)}]);
    assert.equal(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).valid,3);
    put(sliceRel,"slice drift\n");result=reconcileWorkflowResumeCursor({root,snapshot,mutate:false});
    assert.deepEqual(result.invalidated,["WO-S24-SLICE"]);assert.deepEqual(result.cascaded,["WO-S24-AUDIT"]);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
}

// S27 deliberately returns through the guarded S25 assembly after semantic review. That exact
// topology-declared feedback reissue owns the new RUN_SUMMARY bytes, so it must not make the
// immediately preceding S25 checkpoint look like unexplained byte drift and recursively invalidate
// the S27 cycle itself. Ordinary output drift remains fail-closed unless the current successor is
// already durably checkpointed against the exact reissued bytes.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-s27-s25-reissue-"));
  const episode="EP901",jobId="workflow-resume-s27-s25-reissue";
  const summary="build/RUN_SUMMARY.md",identity="build/run_summary_identity.json";
  const s25Step={id:"guarded-assembly",kind:"producer",packageScript:"run:episode",args:["EP###"]};
  const s27Step={
    id:"return-through-guarded-assembly",
    kind:"producer",
    packageScript:"run:episode",
    args:["EP###"],
  };
  const map={stages:[
    {id:"S25",requires:["S24"],evidence:[summary,identity],outerSupervisor:{workflow:[s25Step]}},
    {id:"S26",requires:["S25"],evidence:[summary,identity,"build/run_summary_route.json"]},
    {id:"S27",requires:["S26"],evidence:["build/semantic_qa_pass.json"],next:"S25",outerSupervisor:{workflow:[s27Step]}},
  ]};
  const s25=makeOrder({episode,id:"WO-S25",stage:"S25",stepId:s25Step.id,packageScript:s25Step.packageScript,args:s25Step.args});
  const s27=makeOrder({episode,id:"WO-S27-RETURN",stage:"S27",stepId:s27Step.id,packageScript:s27Step.packageScript,args:s27Step.args,dependencies:["WO-S25"]});
  s27.status="pending";s27.attempts=0;s27.result=null;s27.updatedAt="2026-09-07T00:02:00.000Z";
  const storeFile=writeStore(root,episode,jobId,{"WO-S25":s25,"WO-S27-RETURN":s27}),snapshot={job:{episode,jobId},map};
  try {
    write(root,summary,"semantic-review-required v1\n");
    write(root,identity,`${JSON.stringify({episode,stage:"S25",generation:1})}\n`);
    let result=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(result.adopted,["WO-S25"]);
    assert.equal(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).valid,1);

    // The real S27 return step reruns the same guarded assembly and reissues both S25-owned files.
    write(root,summary,"fresh-final-pass v2\n");
    write(root,identity,`${JSON.stringify({episode,stage:"S25",generation:2})}\n`);
    let store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    store.orders["WO-S27-RETURN"].status="completed";
    store.orders["WO-S27-RETURN"].attempts=1;
    store.orders["WO-S27-RETURN"].updatedAt=new Date(Date.parse(store.orders["WO-S25"].updatedAt)+1000).toISOString();
    store.orders["WO-S27-RETURN"].result={value:{ok:true},evidence:[]};
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);

    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"an unsealed successor completion cannot authorize S25 output supersession");
    let sealResult=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(sealResult.adopted,["WO-S27-RETURN"],"the same reconciliation pass first seals the exact current successor");
    assert.deepEqual(sealResult.invalidated,[],"two-phase sealing prevents order-dependent invalidation of the legitimate S25-to-S27 feedback cycle");
    assert.deepEqual(sealResult.cascaded,[],"two-phase sealing does not reopen the already completed S27 cycle");
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));

    const olderCheckpointStore=structuredClone(store);
    olderCheckpointStore.orders["WO-S27-RETURN"].result.workflowCheckpoint.capturedAt=olderCheckpointStore.orders["WO-S25"].result.workflowCheckpoint.capturedAt;
    fs.writeFileSync(storeFile,`${JSON.stringify(olderCheckpointStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"later reconciliation timestamps cannot substitute for durable successor checkpoint chronology");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const tamperedTargetStore=structuredClone(store);
    tamperedTargetStore.orders["WO-S25"].result.workflowCheckpoint.outputProjection[summary]={kind:"file",sha256:"0".repeat(64),size:1};
    fs.writeFileSync(storeFile,`${JSON.stringify(tamperedTargetStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"supersession requires the historical target projection to remain internally hash-consistent");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const extraProjectionKeyStore=structuredClone(store);
    extraProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjection["build/foreign-extra.json"]={kind:"file",sha256:"1".repeat(64),size:1};
    extraProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjectionSha256=digest(extraProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjection);
    fs.writeFileSync(storeFile,`${JSON.stringify(extraProjectionKeyStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"an extra historical projection key cannot be hidden behind a self-consistent projection digest");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const missingProjectionKeyStore=structuredClone(store);
    delete missingProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjection[identity];
    missingProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjectionSha256=digest(missingProjectionKeyStore.orders["WO-S25"].result.workflowCheckpoint.outputProjection);
    fs.writeFileSync(storeFile,`${JSON.stringify(missingProjectionKeyStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"a missing historical projection key cannot be hidden behind a self-consistent projection digest");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);

    const wrongNext=structuredClone(map);
    wrongNext.stages[2].next="S28";
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:wrongNext},mutate:false}).invalidated,["WO-S25"],"a successor without the exact S27-to-S25 feedback edge cannot authorize output supersession");
    const nonFinal=structuredClone(map);
    nonFinal.stages[2].outerSupervisor.workflow.push({id:"later-step",kind:"deterministic-validator",packageScript:"fixture:later",args:[]});
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:nonFinal},mutate:false}).invalidated,["WO-S25"],"a non-final successor step cannot authorize output supersession");
    write(root,"build/s25-only.json","not reissued by S27\n");
    const wrongOutputs=structuredClone(map);
    wrongOutputs.stages[0].evidence.push("build/s25-only.json");
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:wrongOutputs},mutate:false}).invalidated,["WO-S25"],"successor must bind every current target output path");
    fs.rmSync(path.join(root,"build","s25-only.json"));
    const wrongArgsMap=structuredClone(map),wrongArgsStore=structuredClone(store);
    wrongArgsMap.stages[2].outerSupervisor.workflow[0].args=["EP###","--foreign"];
    wrongArgsStore.orders["WO-S27-RETURN"].inputs.args=["EP###","--foreign"];
    wrongArgsStore.orders["WO-S27-RETURN"].result.workflowCheckpoint=null;
    fs.writeFileSync(storeFile,`${JSON.stringify(wrongArgsStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:wrongArgsMap},mutate:false}).invalidated,["WO-S25"],"different successor arguments cannot authorize output supersession");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const nonDependent=structuredClone(map);
    nonDependent.stages[1].requires=[];
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:nonDependent},mutate:false}).invalidated,["WO-S25"],"feedback must remain on the current transitive dependency lineage");
    const foreignRecoveryStore=structuredClone(store);
    foreignRecoveryStore.orders["WO-S27-RETURN"].inputs.recoveryToken="foreign-recovery-token";
    fs.writeFileSync(storeFile,`${JSON.stringify(foreignRecoveryStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,["WO-S25"],"foreign recovery lineage cannot authorize output supersession");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const foreignPackageMap=structuredClone(map),foreignPackageStore=structuredClone(store);
    foreignPackageMap.stages[2].outerSupervisor.workflow[0].packageScript="fixture:foreign-assembly";
    foreignPackageStore.orders["WO-S27-RETURN"].inputs.packageScript="fixture:foreign-assembly";
    foreignPackageStore.orders["WO-S27-RETURN"].result.workflowCheckpoint=null;
    fs.writeFileSync(storeFile,`${JSON.stringify(foreignPackageStore,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot:{job:{episode,jobId},map:foreignPackageMap},mutate:false}).invalidated,["WO-S25"],"different successor package cannot authorize output supersession");
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);

    result=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(result.invalidated,[],"declared current S27 reissue does not invalidate the earlier S25 checkpoint");
    assert.deepEqual(result.cascaded,[],"declared current S27 reissue does not invalidate its own completed cycle");
    assert.deepEqual(result.adopted,[],"the exact successor reissue was already independently sealed to the new current bytes");
    assert.equal(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).valid,2,"both the superseded S25 checkpoint and current S27 reissue remain restart-safe");

    // Any later unexplained mutation must still invalidate the current reissue and its upstream
    // superseded checkpoint; the declaration is not a generic byte-drift exemption.
    write(root,summary,"unexplained drift v3\n");
    result=reconcileWorkflowResumeCursor({root,snapshot,mutate:false});
    assert.deepEqual(result.invalidated.sort(),["WO-S25","WO-S27-RETURN"].sort());
  } finally {fs.rmSync(root,{recursive:true,force:true});}
}

// The cursor's capturedAt records checkpoint adoption, not producer execution. Reproduce the live
// failure where the exact-current S27 return checkpoint was adopted before a historical S25 row,
// while durable work-order completion history still proves S25 executed before S27 return.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"workflow-resume-s27-history-chronology-"));
  const episode="EP901",jobId="workflow-resume-s27-history-chronology";
  const summary="build/RUN_SUMMARY.md",identity="build/run_summary_identity.json";
  const s25Step={id:"guarded-assembly",kind:"producer",packageScript:"run:episode",args:["EP###"]};
  const s27Step={id:"return-through-guarded-assembly",kind:"producer",packageScript:"run:episode",args:["EP###"]};
  const map={stages:[
    {id:"S25",requires:["S24"],evidence:[summary,identity],outerSupervisor:{workflow:[s25Step]}},
    {id:"S26",requires:["S25"],evidence:[summary,identity,"build/run_summary_route.json"]},
    {id:"S27",requires:["S26"],evidence:["build/semantic_qa_pass.json"],next:"S25",outerSupervisor:{workflow:[s27Step]}},
  ]};
  const s25=makeOrder({episode,id:"WO-S25-HISTORY",stage:"S25",stepId:s25Step.id,packageScript:s25Step.packageScript,args:s25Step.args});
  const s27=makeOrder({episode,id:"WO-S27-HISTORY-RETURN",stage:"S27",stepId:s27Step.id,packageScript:s27Step.packageScript,args:s27Step.args,dependencies:[s25.id]});
  s25.inputs.jobId=jobId;s27.inputs.jobId=jobId;s27.status="pending";s27.attempts=0;s27.result=null;
  const storeFile=writeStore(root,episode,jobId,{[s25.id]:s25,[s27.id]:s27}),snapshot={job:{episode,jobId},map};
  try {
    write(root,summary,"semantic-review-required v1\n");
    write(root,identity,`${JSON.stringify({episode,stage:"S25",generation:1})}\n`);
    let store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    store.history.push({at:store.orders[s25.id].updatedAt,event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25-live"});
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:true}).adopted,[s25.id]);
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    assert.equal(store.orders[s25.id].result.workflowCheckpoint.completionAt,"2026-08-25T00:01:00.000Z","checkpoint adoption binds the exact durable completion generation");

    write(root,summary,"fresh-final-pass v2\n");
    write(root,identity,`${JSON.stringify({episode,stage:"S25",generation:2})}\n`);
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    store.orders[s27.id].status="completed";store.orders[s27.id].attempts=1;store.orders[s27.id].result={value:{ok:true},evidence:[]};
    store.orders[s27.id].updatedAt="2026-08-25T00:02:00.000Z";
    store.history.push({at:store.orders[s27.id].updatedAt,event:"completed",orderId:s27.id,status:"completed",owner:"fixture-s27-live"});
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);
    const sealed=reconcileWorkflowResumeCursor({root,snapshot,mutate:true});
    assert.deepEqual(sealed.invalidated,[]);assert.deepEqual(sealed.adopted,[s27.id]);
    store=JSON.parse(fs.readFileSync(storeFile,"utf8"));
    assert.equal(store.orders[s27.id].result.workflowCheckpoint.completionAt,"2026-08-25T00:02:00.000Z","successor adoption binds its own exact durable completion generation");

    const targetCheckpoint=store.orders[s25.id].result.workflowCheckpoint;
    const successorCheckpoint=store.orders[s27.id].result.workflowCheckpoint;
    targetCheckpoint.completionAt="2026-09-07T00:01:00.000Z";
    successorCheckpoint.completionAt="2026-09-07T00:02:00.000Z";
    targetCheckpoint.capturedAt="2026-09-07T00:04:00.000Z";
    successorCheckpoint.capturedAt="2026-09-07T00:03:00.000Z";
    store.orders[s25.id].updatedAt=targetCheckpoint.capturedAt;
    store.orders[s27.id].updatedAt=successorCheckpoint.capturedAt;
    store.history=[
      {at:"2026-09-07T00:01:00.000Z",event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25"},
      {at:"2026-09-07T00:02:00.000Z",event:"completed",orderId:s27.id,status:"completed",owner:"fixture-s27"},
      {at:successorCheckpoint.capturedAt,event:"workflow-checkpoint-adopted",orderId:s27.id,stage:"S27",stepId:s27Step.id},
      {at:targetCheckpoint.capturedAt,event:"workflow-checkpoint-adopted",orderId:s25.id,stage:"S25",stepId:s25Step.id},
    ];
    fs.writeFileSync(storeFile,`${JSON.stringify(store,null,2)}\n`);

    const current=reconcileWorkflowResumeCursor({root,snapshot,mutate:false});
    assert.deepEqual(current.invalidated,[],"durable target-before-successor completion history must override inverted bounded checkpoint-adoption chronology");
    assert.deepEqual(current.cascaded,[],"the exact pre-existing S27 return checkpoint remains reusable");
    assert.equal(current.valid,2);

    const replayedGeneration=structuredClone(store);
    replayedGeneration.orders[s25.id].result.workflowCheckpoint.completionAt="2026-09-07T00:01:00.000Z";
    replayedGeneration.orders[s27.id].result.workflowCheckpoint.completionAt="2026-09-07T00:02:00.000Z";
    replayedGeneration.history.unshift(
      {at:"2026-09-06T23:58:00.000Z",event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25-prior"},
      {at:"2026-09-06T23:59:00.000Z",event:"completed",orderId:s27.id,status:"completed",owner:"fixture-s27-prior"},
    );
    fs.writeFileSync(storeFile,`${JSON.stringify(replayedGeneration,null,2)}\n`);
    const replayedCurrent=reconcileWorkflowResumeCursor({root,snapshot,mutate:false});
    assert.deepEqual(replayedCurrent.invalidated,[],"older completion cycles for the same stable workflow order ids must not make the current checkpoint generation ambiguous");
    assert.deepEqual(replayedCurrent.cascaded,[],"current-generation completion binding keeps the exact feedback successor reusable after stable-id replay");

    const productionShape=structuredClone(store);

    const missingCompletionBinding=structuredClone(productionShape);
    delete missingCompletionBinding.orders[s27.id].result.workflowCheckpoint.completionAt;
    fs.writeFileSync(storeFile,`${JSON.stringify(missingCompletionBinding,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"inverted adoption chronology requires an exact current-generation completion binding on both checkpoints");

    const staleGenerationBinding=structuredClone(productionShape);
    staleGenerationBinding.history.unshift({at:"2026-09-06T23:57:00.000Z",event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25-old-generation"});
    staleGenerationBinding.orders[s25.id].result.workflowCheckpoint.completionAt="2026-09-06T23:57:00.000Z";
    fs.writeFileSync(storeFile,`${JSON.stringify(staleGenerationBinding,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"a checkpoint cannot bind an older completion when a later completion of the same stable order id occurred before adoption");

    const duplicateBoundCompletion=structuredClone(productionShape);
    duplicateBoundCompletion.history.splice(1,0,{at:productionShape.orders[s25.id].result.workflowCheckpoint.completionAt,event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25-duplicate-bound"});
    fs.writeFileSync(storeFile,`${JSON.stringify(duplicateBoundCompletion,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"duplicate rows for the exact bound completion timestamp remain ambiguous and fail closed");

    const missingAdoptionEvent=structuredClone(productionShape);
    missingAdoptionEvent.history=missingAdoptionEvent.history.filter(row=>!(row.event==="workflow-checkpoint-adopted"&&row.orderId===s27.id&&row.at===missingAdoptionEvent.orders[s27.id].result.workflowCheckpoint.capturedAt));
    fs.writeFileSync(storeFile,`${JSON.stringify(missingAdoptionEvent,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"completion-generation chronology requires the checkpoint's exact durable adoption event");

    const equalAdoption=structuredClone(productionShape);
    equalAdoption.orders[s25.id].result.workflowCheckpoint.capturedAt=equalAdoption.orders[s27.id].result.workflowCheckpoint.capturedAt;
    fs.writeFileSync(storeFile,`${JSON.stringify(equalAdoption,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"equal checkpoint-adoption timestamps remain fail-closed even when durable completion history is ordered");

    const missingHistory=structuredClone(productionShape);
    missingHistory.history=missingHistory.history.filter(row=>!(row.event==="completed"&&row.orderId===s27.id));
    fs.writeFileSync(storeFile,`${JSON.stringify(missingHistory,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"missing successor completion history cannot authorize inverted adoption chronology");

    const ambiguousHistory=structuredClone(productionShape);
    ambiguousHistory.history.splice(1,0,{at:"2026-09-07T00:01:30.000Z",event:"completed",orderId:s25.id,status:"completed",owner:"fixture-replay"});
    fs.writeFileSync(storeFile,`${JSON.stringify(ambiguousHistory,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"multiple target completion events are ambiguous and remain fail-closed");

    const reversedHistory=structuredClone(productionShape);
    reversedHistory.history[0]={at:"2026-09-07T00:02:00.000Z",event:"completed",orderId:s27.id,status:"completed",owner:"fixture-s27"};
    reversedHistory.history[1]={at:"2026-09-07T00:03:00.000Z",event:"completed",orderId:s25.id,status:"completed",owner:"fixture-s25"};
    fs.writeFileSync(storeFile,`${JSON.stringify(reversedHistory,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"successor-before-target completion history cannot authorize inverted adoption chronology");

    const missingAdoption=structuredClone(productionShape);
    delete missingAdoption.orders[s27.id].result.workflowCheckpoint.adoption;
    fs.writeFileSync(storeFile,`${JSON.stringify(missingAdoption,null,2)}\n`);
    assert.deepEqual(reconcileWorkflowResumeCursor({root,snapshot,mutate:false}).invalidated,[s25.id],"inverted chronology requires bounded-existing-completion provenance on both checkpoints");

    fs.writeFileSync(storeFile,`${JSON.stringify(productionShape,null,2)}\n`);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
}
console.log("workflow resume cursor: PASS");
