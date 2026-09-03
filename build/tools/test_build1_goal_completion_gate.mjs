#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  BUILD1_REAL_CHANNEL_NAME,
  BUILD1_GOAL_COMPLETION_MARKER_PREFIX,
  evaluateBuild1RealEp002Proof,
  evaluateBuild1GoalCompletion,
  finalizeBuild1GoalCompletion,
  validateBuild1AcceptanceReceipt,
  validatePhase1GoalReceipt,
} from "./lib/build1_goal_completion.mjs";

const head="a".repeat(40);
const completeRows=[
  {id:"one",ok:true,detail:"one",evidence:{sha256:"1".repeat(64)}},
  {id:"two",ok:true,detail:"two",evidence:{sha256:"2".repeat(64)}},
];
const completed=finalizeBuild1GoalCompletion(completeRows,{head});
assert.equal(completed.complete,true);
assert.match(completed.marker,new RegExp(`^${BUILD1_GOAL_COMPLETION_MARKER_PREFIX}[a-f0-9]{64}$`));
assert.equal(finalizeBuild1GoalCompletion([...completeRows,{id:"three",ok:false,detail:"pending"}],{head}).marker,null,"one false mandatory row must revoke the terminal marker");
assert.notEqual(finalizeBuild1GoalCompletion(completeRows,{head:"b".repeat(40)}).proofSha256,completed.proofSha256,"completion marker is exact-engine bound");

const engine={manifestAligned:true,manifestCommit:head,universalFilesSha256:"e".repeat(64)};
const proofResult=job=>({
  ok:true,errors:[],jobId:job.jobId,episode:job.episode,contextId:`context-${job.jobId}`,
  engineCommit:job.engineCommit,engineFingerprint:job.engineFingerprint,
  proof:{context:{channel:job.channel}},
});
const exactEp002={jobId:"exact-grocery",episode:"EP002",channel:BUILD1_REAL_CHANNEL_NAME,engineCommit:head,engineFingerprint:engine.universalFilesSha256};
let real=evaluateBuild1RealEp002Proof([
  {...exactEp002,jobId:"old-engine",engineCommit:"b".repeat(40),engineFingerprint:"f".repeat(64)},
  {...exactEp002,jobId:"wrong-channel",channel:"Other Channel"},
  {...exactEp002,jobId:"other-episode",episode:"EP003"},
  exactEp002,
],engine,{validator:proofResult});
assert.equal(real.ok,true,"only Grocery Verdict EP002 on the exact protected engine may satisfy the final real-production row");
assert.equal(real.passed.jobId,"exact-grocery");
real=evaluateBuild1RealEp002Proof([{...exactEp002,jobId:"old-engine-only",engineCommit:"b".repeat(40)}],engine,{validator:proofResult});
assert.equal(real.ok,false,"historically valid EP002 proof from an older engine revision must not satisfy final acceptance");
assert.match(real.checked[0].errors.join(" "),/different protected engine revision/i);
real=evaluateBuild1RealEp002Proof([{...exactEp002,jobId:"wrong-channel-only",channel:"Other Channel"}],engine,{validator:proofResult});
assert.equal(real.ok,false,"EP002 under another channel identity must not satisfy Grocery Verdict final acceptance");
assert.match(real.checked[0].errors.join(" "),/Grocery Verdict/i);

const current=evaluateBuild1GoalCompletion({root:process.cwd()});
assert.equal(current.complete,false,"current Build-1 must remain incomplete until Grocery Verdict EP002/UI/learning evidence exists");
assert.equal(current.marker,null,"an incomplete live goal may never emit the Goal Mode stop marker");
for(const required of ["ep901-ep905-restart-fault-concurrency","hosted-exact-head-full-five","real-ep002-s0-s30","operator-ui-usable-end-state","ctr-avd-learning-integration"]){
  assert(current.rows.some(row=>row.id===required&&!row.ok),`${required} must remain visibly unmet on the current repository`);
}
for(const retired of ["production-proof-3-real-2-contexts","profilepack-new-channel-real-proof"]){
  assert.equal(current.rows.some(row=>row.id===retired),false,`${retired} must not remain a terminal Build-1 obligation after the Grocery Verdict-only user override`);
}

const fixtureEpisodes=Array.from({length:5},(_,index)=>`EP${String(901+index).padStart(3,"0")}`);
const phaseFixture={schemaVersion:1,status:"PASS",gitHead:head,sequential:[
  {canonicalEpisode:fixtureEpisodes[0],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[1],status:"PASS",restartProof:{freshProcessProof:true},faults:[]},
  {canonicalEpisode:fixtureEpisodes[2],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[3],status:"PASS",restartProof:{freshProcessProof:true},faults:[]},
  {canonicalEpisode:fixtureEpisodes[4],status:"PASS",restartProof:{freshProcessProof:true},faults:[
    {type:"provider-429"},{type:"provider-timeout"},{type:"stale-cache"},{type:"interrupted-checkpoint"},{type:"worker-restart",restartProof:{freshProcessProof:true}},
  ]},
],concurrency:{status:"PASS",canonicalEpisodes:[fixtureEpisodes[1],fixtureEpisodes[2]],isolatedWorkspaceProof:true}};
let phase=validatePhase1GoalReceipt(phaseFixture,{head});
assert.equal(phase.ok,false,"named synthetic faults without mechanism proofs and temporal overlap must not satisfy the user's fault/concurrency goal");
phaseFixture.sequential.at(-1).faults=phaseFixture.sequential.at(-1).faults.map(fault=>fault.type==="worker-restart"?fault:{...fault,mechanismProof:{status:"PASS"}});
phaseFixture.concurrency.temporalOverlapProof=true;
phase=validatePhase1GoalReceipt(phaseFixture,{head});
assert.equal(phase.ok,true,phase.failures.join("; "));

const temp=fs.mkdtempSync(path.join(os.tmpdir(),"build1-goal-receipt-"));
try{
  const evidenceRel="proof/evidence.txt",evidenceFile=path.join(temp,evidenceRel);
  fs.mkdirSync(path.dirname(evidenceFile),{recursive:true});fs.writeFileSync(evidenceFile,"proof\n");
  const receiptRel="proof/receipt.json",receiptFile=path.join(temp,receiptRel);
  const digest=crypto.createHash("sha256").update(fs.readFileSync(evidenceFile)).digest("hex");
  fs.writeFileSync(receiptFile,JSON.stringify({schemaVersion:1,status:"PASS",kind:"fixture-kind",gitHead:head,checks:[{id:"real-check",status:"PASS"}],evidence:[{path:evidenceRel,sha256:digest}]},null,2));
  const selfAttested=validateBuild1AcceptanceReceipt(temp,receiptRel,{kind:"fixture-kind",head});
  assert.equal(selfAttested.ok,false,"a model-authored PASS receipt plus matching local hashes is not deterministic completion authority");
  assert.ok(selfAttested.failures.some(reason=>/no registered deterministic verifier/.test(reason)));
  fs.writeFileSync(receiptFile,JSON.stringify({schemaVersion:1,status:"PASS",kind:"host-start-continuity-proof",gitHead:head,checks:[{id:"claimed-host-start",status:"PASS"}],evidence:[{path:evidenceRel,sha256:digest}],launchId:"fabricated",taskName:"fabricated",hostBootId:"fabricated"},null,2));
  const fakeHost=validateBuild1AcceptanceReceipt(temp,receiptRel,{kind:"host-start-continuity-proof",head});
  assert.equal(fakeHost.ok,false,"a locally fabricated host-start PASS receipt cannot satisfy the registered live Windows verifier");
  assert.ok(fakeHost.failures.some(reason=>/startup|host-start|scheduled task|reconciliation|watcher/i.test(reason)),"host-start verifier reports a machine-state failure rather than trusting receipt prose");
  fs.writeFileSync(receiptFile,JSON.stringify({schemaVersion:1,status:"PASS",kind:"hosted-exact-head-full-five",gitHead:head,repository:"llankylad9696/wassup-doc",runId:"fabricated",artifactId:"fabricated",checks:[{id:"claimed-hosted",status:"PASS"}],evidence:[{path:evidenceRel,sha256:digest}],hostedArtifact:{path:evidenceRel,sha256:digest}},null,2));
  const fakeHosted=validateBuild1AcceptanceReceipt(temp,receiptRel,{kind:"hosted-exact-head-full-five",head});
  assert.equal(fakeHosted.ok,false,"a locally fabricated hosted PASS receipt cannot satisfy the registered GitHub Actions verifier");
  assert.ok(fakeHosted.failures.some(reason=>/hosted|run\/artifact|GitHub/i.test(reason)),"hosted verifier reports an external-provenance failure rather than trusting local PASS prose");
  fs.appendFileSync(evidenceFile,"tamper");
  assert.equal(validateBuild1AcceptanceReceipt(temp,receiptRel,{kind:"fixture-kind",head}).ok,false,"stale hash-bound acceptance evidence must fail closed");
}finally{fs.rmSync(temp,{recursive:true,force:true});}

console.log("test_build1_goal_completion_gate: PASS (model-only stop is non-authoritative; every mandatory Build-1 acceptance row is deterministic and fail-closed)");
