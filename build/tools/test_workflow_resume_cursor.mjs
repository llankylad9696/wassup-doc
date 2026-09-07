#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const wavBytes=(seconds,sampleRate=8000)=>{const samples=Math.max(1,Math.round(seconds*sampleRate)),dataBytes=samples*2,out=Buffer.alloc(44+dataBytes);out.write("RIFF",0);out.writeUInt32LE(36+dataBytes,4);out.write("WAVE",8);out.write("fmt ",12);out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);out.writeUInt32LE(sampleRate,24);out.writeUInt32LE(sampleRate*2,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);out.write("data",36);out.writeUInt32LE(dataBytes,40);return out;};
import {
  reconcileWorkflowResumeCursor,
  WORKFLOW_RESUME_CHECKPOINT_KIND,
  WORKFLOW_RESUME_MIN_STAGE,
  WORKFLOW_RESUME_MAX_STAGE,
  workflowStepContractSha256,
} from "./lib/workflow_resume_cursor.mjs";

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
console.log("workflow resume cursor: PASS");
