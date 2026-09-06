#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  BUILD1_REAL_CHANNEL_NAME,
  BUILD1_GOAL_COMPLETION_MARKER_PREFIX,
  BUILD1_GOAL_REQUIRED_ROWS,
  evaluateBuild1RealEp002Proof,
  evaluateBuild1GoalCompletion,
  finalizeBuild1GoalCompletion,
  validateBuild1AcceptanceReceipt,
  validatePhase1GoalReceipt,
} from "./lib/build1_goal_completion.mjs";
import {ARCHIVE_ATLAS_ACCEPTANCE_KIND,ARCHIVE_ATLAS_CHANNEL,ARCHIVE_ATLAS_EPISODE,archiveCompletedAfterNotBefore,verifyArchiveAtlasPortabilityAcceptance} from "./lib/archive_atlas_portability_acceptance.mjs";

const head="a".repeat(40);
const completeRows=BUILD1_GOAL_REQUIRED_ROWS.map((id,index)=>({id,ok:true,detail:id,evidence:{sha256:String(index%10).repeat(64)}}));
const originalSeven=[
  "protected-engine-current",
  "ep901-ep905-restart-fault-concurrency",
  "hosted-exact-head-full-five",
  "real-ep002-s0-s30",
  "operator-ui-usable-end-state",
  "ctr-avd-learning-integration",
  "host-start-continuity",
];
assert.equal(BUILD1_GOAL_REQUIRED_ROWS.length,8,"Archive Atlas must be an eighth mandatory acceptance, not a replacement for an original Build-1 row");
for(const id of originalSeven)assert(BUILD1_GOAL_REQUIRED_ROWS.includes(id),`original mandatory Build-1 row must remain required: ${id}`);
assert(BUILD1_GOAL_REQUIRED_ROWS.includes("archive-atlas-ep777-portability"),"Archive Atlas EP777 must be the added eighth mandatory row");

const completed=finalizeBuild1GoalCompletion(completeRows,{head});
assert.equal(completed.complete,true);
assert.match(completed.marker,new RegExp(`^${BUILD1_GOAL_COMPLETION_MARKER_PREFIX}[a-f0-9]{64}$`));
assert.equal(finalizeBuild1GoalCompletion(completeRows.map((row,index)=>index===2?{...row,ok:false}:row),{head}).marker,null,"one false mandatory row must revoke the terminal marker");
assert.equal(finalizeBuild1GoalCompletion(completeRows.slice(0,-1),{head}).marker,null,"an all-PASS subset may never mint the terminal marker");
assert.equal(finalizeBuild1GoalCompletion(completeRows,{head:null}).marker,null,"the terminal marker requires an exact Git HEAD");
assert.notEqual(finalizeBuild1GoalCompletion(completeRows,{head:"b".repeat(40)}).proofSha256,completed.proofSha256,"completion marker is exact-engine bound");

assert.equal(archiveCompletedAfterNotBefore("2026-09-06T20:00:01.000Z","2026-09-06T20:00:00.000Z"),true,"Archive Atlas completion strictly after host-start is admissible");
assert.equal(archiveCompletedAfterNotBefore("2026-09-06T20:00:00.000Z","2026-09-06T20:00:00.000Z"),false,"equal timestamps are not strictly downstream of host-start");
assert.equal(archiveCompletedAfterNotBefore("2026-09-06T19:59:59.999Z","2026-09-06T20:00:00.000Z"),false,"pre-host-start completion is inadmissible");

const engine={manifestAligned:true,manifestCommit:head,universalFilesSha256:"e".repeat(64)};
const proofResult=job=>({
  ok:true,errors:[],jobId:job.jobId,episode:job.episode,contextId:`context-${job.jobId}`,
  engineCommit:job.engineCommit,engineFingerprint:job.engineFingerprint,
  proof:{context:{channel:job.channel}},
});
const exactEp002={jobId:"exact-grocery",episode:"EP002",channel:BUILD1_REAL_CHANNEL_NAME,engineCommit:head,engineFingerprint:engine.universalFilesSha256,state:{productionProof:{sealSha256:"1".repeat(64)}}};
let real=evaluateBuild1RealEp002Proof([
  {...exactEp002,jobId:"old-engine",engineCommit:"b".repeat(40),engineFingerprint:"f".repeat(64)},
  {...exactEp002,jobId:"wrong-channel",channel:"Other Channel"},
  {...exactEp002,jobId:"other-episode",episode:"EP003"},
  exactEp002,
],engine,{validator:proofResult});
assert.equal(real.ok,true,"only Grocery Verdict EP002 on the exact protected engine may satisfy the final real-production row");
assert.equal(real.passed.jobId,"exact-grocery");
assert.equal(real.passed.proofSealSha256,"1".repeat(64),"Build-1 EP002 projection must carry the exact validated production-proof seal into terminal row evidence");
const sealOne=real;
const sealTwo=evaluateBuild1RealEp002Proof([{...exactEp002,state:{productionProof:{sealSha256:"2".repeat(64)}}}],engine,{validator:proofResult});
assert.equal(sealTwo.ok,true);
assert.equal(sealTwo.passed.proofSealSha256,"2".repeat(64));
const sealRows=value=>completeRows.map(row=>row.id==="real-ep002-s0-s30"?{...row,evidence:{passed:value.passed}}:row);
assert.notEqual(finalizeBuild1GoalCompletion(sealRows(sealOne),{head}).proofSha256,finalizeBuild1GoalCompletion(sealRows(sealTwo),{head}).proofSha256,"distinct valid EP002 production-proof seals must produce distinct terminal goal proof digests");
real=evaluateBuild1RealEp002Proof([{...exactEp002,jobId:"old-engine-only",engineCommit:"b".repeat(40)}],engine,{validator:proofResult});
assert.equal(real.ok,false,"historically valid EP002 proof from an older engine revision must not satisfy final acceptance");
assert.match(real.checked[0].errors.join(" "),/different protected engine revision/i);
real=evaluateBuild1RealEp002Proof([{...exactEp002,jobId:"wrong-channel-only",channel:"Other Channel"}],engine,{validator:proofResult});
assert.equal(real.ok,false,"EP002 under another channel identity must not satisfy Grocery Verdict final acceptance");
assert.match(real.checked[0].errors.join(" "),/Grocery Verdict/i);

let prematureArchiveVerifierCalls=0;
const beforeHost=evaluateBuild1GoalCompletion({root:process.cwd(),archiveAcceptanceVerifier:()=>{
  prematureArchiveVerifierCalls+=1;
  return {ok:true,failures:[],receipt:{archiveWorkspace:"C:/fabricated-archive"},archiveRoot:"C:/fabricated-archive"};
}});
assert.equal(beforeHost.rows.find(row=>row.id==="host-start-continuity")?.ok,false,"disposable workspace has no genuine AtLogOn host-start proof");
assert.equal(prematureArchiveVerifierCalls,0,"manual/deadman/absent host-start evidence must not even authorize Archive verification");
assert.equal(beforeHost.rows.find(row=>row.id==="archive-atlas-ep777-portability")?.ok,false,"Archive Atlas must remain fail-closed until genuine host-start is verified");

const actualHead=(await import("node:child_process")).spawnSync("git",["rev-parse","HEAD"],{cwd:process.cwd(),encoding:"utf8"}).stdout.trim();
const wrongHeadArchive=verifyArchiveAtlasPortabilityAcceptance(process.cwd(),{head:actualHead,doc:{schemaVersion:1,status:"PASS",kind:ARCHIVE_ATLAS_ACCEPTANCE_KIND,gitHead:"b".repeat(40),channelName:ARCHIVE_ATLAS_CHANNEL,episode:ARCHIVE_ATLAS_EPISODE,archiveWorkspace:path.join(os.tmpdir(),"nonexistent-archive-wrong-head")},notBefore:"2026-09-06T20:00:00.000Z"});
assert.equal(wrongHeadArchive.ok,false,"Archive Atlas acceptance from a stale/wrong HEAD must fail closed");
assert.ok(wrongHeadArchive.failures.some(reason=>/current exact HEAD/i.test(reason)),"wrong-head Archive rejection must name the exact-HEAD boundary");

const current=evaluateBuild1GoalCompletion({root:process.cwd()});
assert.equal(current.complete,false,"current Build-1 must remain incomplete until Grocery Verdict EP002/UI/learning evidence exists");
assert.equal(current.marker,null,"an incomplete live goal may never emit the Goal Mode stop marker");
for(const required of ["ep901-ep905-restart-fault-concurrency","hosted-exact-head-full-five","real-ep002-s0-s30","operator-ui-usable-end-state","host-start-continuity","archive-atlas-ep777-portability","ctr-avd-learning-integration"]){
  assert(current.rows.some(row=>row.id===required&&!row.ok),`${required} must remain visibly unmet on the current repository`);
}
const finalOrder=current.rows.map(row=>row.id);
assert(finalOrder.indexOf("operator-ui-usable-end-state") < finalOrder.indexOf("host-start-continuity"),"host-start continuity must remain downstream of operator UI acceptance");
assert(finalOrder.indexOf("host-start-continuity") < finalOrder.indexOf("archive-atlas-ep777-portability"),"fresh Archive Atlas EP777 portability must remain downstream of genuine host-start continuity");
assert(finalOrder.indexOf("archive-atlas-ep777-portability") < finalOrder.indexOf("ctr-avd-learning-integration"),"CTR/AVD learning stays last and fail-closed until after the non-Grocery canary");
for(const retired of ["production-proof-3-real-2-contexts","profilepack-new-channel-real-proof"]){
  assert.equal(current.rows.some(row=>row.id===retired),false,`${retired} must not remain a terminal Build-1 obligation after the Grocery Verdict-only user override`);
}

const fixtureEpisodes=Array.from({length:5},(_,index)=>`EP${String(901+index).padStart(3,"0")}`);
const phaseFixture={schemaVersion:1,status:"PASS",gitHead:head,sequential:[
  {canonicalEpisode:fixtureEpisodes[0],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[1],status:"PASS",restartProof:{status:"PASS",freshProcessProof:true,afterStage:"S09",stopBefore:"S10",path:"proof/ep902-restart.json",sha256:"2".repeat(64)},faults:[]},
  {canonicalEpisode:fixtureEpisodes[2],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[3],status:"PASS",restartProof:{status:"PASS",freshProcessProof:true,afterStage:"S25",stopBefore:"S26",path:"proof/ep904-restart.json",sha256:"4".repeat(64)},faults:[]},
  {canonicalEpisode:fixtureEpisodes[4],status:"PASS",restartProof:{status:"PASS",freshProcessProof:true,afterStage:"S15",stopBefore:"S16",path:"proof/ep905-restart.json",sha256:"5".repeat(64)},faults:[
    {type:"provider-429"},{type:"provider-timeout"},{type:"stale-cache"},{type:"interrupted-checkpoint"},{type:"worker-restart",restartProof:{status:"PASS",freshProcessProof:true,afterStage:"S15",stopBefore:"S16",path:"proof/ep905-restart.json",sha256:"5".repeat(64)}},
  ]},
],concurrency:{status:"PASS",canonicalEpisodes:[fixtureEpisodes[1],fixtureEpisodes[2]],isolatedWorkspaceProof:true}};
let phase=validatePhase1GoalReceipt(phaseFixture,{head});
assert.equal(phase.ok,false,"named synthetic faults without mechanism proofs and temporal overlap must not satisfy the user's fault/concurrency goal");
phaseFixture.sequential.at(-1).faults=phaseFixture.sequential.at(-1).faults.map((fault,index)=>fault.type==="worker-restart"?fault:{...fault,mechanismProof:{status:"PASS",path:`proof/${fault.type}.json`,sha256:String(index+6).repeat(64)}});
phaseFixture.concurrency.workspaces=[
  {root:"C:/qualification/ep902",dataDir:"C:/qualification/ep902/.qualification-data"},
  {root:"C:/qualification/ep903",dataDir:"C:/qualification/ep903/.qualification-data"},
];
phaseFixture.concurrency.rows=[
  {canonicalEpisode:fixtureEpisodes[1],pid:9102,processToken:"ep902-process-token",processWindow:{startedAtMs:1000,finishedAtMs:3000,observedChildWindow:true}},
  {canonicalEpisode:fixtureEpisodes[2],pid:9103,processToken:"ep903-process-token",processWindow:{startedAtMs:1500,finishedAtMs:2500,observedChildWindow:true}},
];
phaseFixture.concurrency.temporalOverlapProof={status:"PASS",overlapMs:1000,rows:[
  {canonicalEpisode:fixtureEpisodes[1],pid:9102,processToken:"ep902-process-token",startedAtMs:1000,finishedAtMs:3000,observedChildWindow:true},
  {canonicalEpisode:fixtureEpisodes[2],pid:9103,processToken:"ep903-process-token",startedAtMs:1500,finishedAtMs:2500,observedChildWindow:true},
]};
phase=validatePhase1GoalReceipt(phaseFixture,{head});
assert.equal(phase.ok,true,phase.failures.join("; "));

const phaseWrongHead=structuredClone(phaseFixture);
phase=validatePhase1GoalReceipt(phaseWrongHead,{head:"b".repeat(40)});
assert.equal(phase.ok,false,"Phase1 acceptance must reject a receipt from a different exact HEAD");

const phaseDuplicateFault=structuredClone(phaseFixture);
phaseDuplicateFault.sequential.at(-1).faults.push({type:"provider-429",mechanismProof:{status:"PASS"}});
phase=validatePhase1GoalReceipt(phaseDuplicateFault,{head});
assert.equal(phase.ok,false,"Phase1 acceptance must reject duplicate/extra degradation fault evidence rather than de-duplicate it");

const phaseStaleRestart=structuredClone(phaseFixture);
phaseStaleRestart.sequential.find(row=>row.canonicalEpisode===fixtureEpisodes[1]).restartProof.afterStage="S08";
phase=validatePhase1GoalReceipt(phaseStaleRestart,{head});
assert.equal(phase.ok,false,"Phase1 acceptance must reject stale restart evidence from the wrong canonical boundary");

const phaseMalformedMechanism=structuredClone(phaseFixture);
phaseMalformedMechanism.sequential.at(-1).faults.find(fault=>fault.type==="provider-429").mechanismProof.sha256="stale";
phase=validatePhase1GoalReceipt(phaseMalformedMechanism,{head});
assert.equal(phase.ok,false,"Phase1 acceptance must reject unbound/malformed degradation mechanism evidence");
const phaseDuplicateProcess=structuredClone(phaseFixture);
phaseDuplicateProcess.concurrency.temporalOverlapProof.rows[1].pid=phaseDuplicateProcess.concurrency.temporalOverlapProof.rows[0].pid;
phaseDuplicateProcess.concurrency.temporalOverlapProof.rows[1].processToken=phaseDuplicateProcess.concurrency.temporalOverlapProof.rows[0].processToken;
phase=validatePhase1GoalReceipt(phaseDuplicateProcess,{head});
assert.equal(phase.ok,false,"reserved concurrency acceptance requires distinct observed child PIDs and process tokens");

const phaseZeroOverlap=structuredClone(phaseFixture);
phaseZeroOverlap.concurrency.temporalOverlapProof.overlapMs=0;
phaseZeroOverlap.concurrency.temporalOverlapProof.rows[0].finishedAtMs=1500;
phase=validatePhase1GoalReceipt(phaseZeroOverlap,{head});
assert.equal(phase.ok,false,"reserved concurrency acceptance requires a strictly positive recomputed overlap interval");

const phaseDuplicateWorkspace=structuredClone(phaseFixture);
phaseDuplicateWorkspace.concurrency.workspaces[1]=structuredClone(phaseDuplicateWorkspace.concurrency.workspaces[0]);
phase=validatePhase1GoalReceipt(phaseDuplicateWorkspace,{head});
assert.equal(phase.ok,false,"reserved concurrency acceptance requires distinct workspace roots and data directories");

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
