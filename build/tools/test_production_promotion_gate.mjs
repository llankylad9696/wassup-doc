#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {productionJobProjectionSha256,updateProductionProof,validateProductionProofJob} from "./lib/production_proof.mjs";
import {evaluateCurrentProductionPromotion} from "./production_promotion_gate.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const ep=value=>`EP${String(value).padStart(3,"0")}`;
const put=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`;fs.writeFileSync(file,bytes);return file;};
const requirements={manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0};
const build1FinalRequirements={completeEpisodes:1,episode:"EP002",channel:"Grocery Verdict",exactProtectedEngineRequired:true,manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0};

function baseRoot(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-prod-proof-"));
  put(root,"production/SUPERVISOR_POLICY.json",{schemaVersion:1,retryLimit:3,noProgressLimit:2});
  return root;
}
function engine(root,commit="a".repeat(40),variant="v1"){
  const packageBytes=`package-${variant}`, supervisorBytes=`supervisor-${variant}`;
  const registryBytes=`${JSON.stringify({schemaVersion:1,pipeline:{requiredProofBeforeProductionProven:build1FinalRequirements}},null,2)}\n`;
  put(root,"package.json",packageBytes); put(root,"build/tools/lib/autopilot_supervisor.mjs",supervisorBytes); put(root,"build/audit/production_readiness_registry.json",registryBytes);
  put(root,"build/gate_manifest.json",{commit,files:{"package.json":sha(packageBytes),"build/tools/lib/autopilot_supervisor.mjs":sha(supervisorBytes),"build/audit/production_readiness_registry.json":sha(registryBytes),"production/CHANNEL_PROFILE.md":sha(`project-${commit}`)}});
}
function context(root,{episode,jobId,channel,marker}){
  const profileSha=sha(`profile:${channel}`);
  put(root,`build/intake/${episode}.json`,{schemaVersion:3,episode,channel,profile:{path:"production/CHANNEL_PROFILE.md",sha256:profileSha,channel},inputs:{audio:{sha256:sha("audio")},script:{sha256:sha("script")}},supervisor:{jobId}});
  put(root,"build/intelligence/channel_profile.json",{niche_id:`niche-${marker}`,domain_strategy:`strategy-${marker}`,format_id:`format-${marker}`,profile_mix:{explainer:1},audience:{language:"en-US",region:marker}});
}
function persist(root,job,patch,{closeValidation=null,at="2026-09-02T10:00:00.000Z"}={}){
  const nextState={...(job.state||{}),...patch,updatedAt:at,heartbeatAt:at};
  const proof=updateProductionProof({root,job,nextState,timestamp:at,closeValidation});
  if(proof) nextState.productionProof=proof;
  job={...job,state:nextState}; return job;
}
function completedJob(root,{jobId,episode,channel="Channel A",marker="a",commit="a".repeat(40),engineVariant="v1",stageCounters={},proofProjectCloseSha256=null,proofDeliveryCompleteSha256=null}={}){
  engine(root,commit,engineVariant); context(root,{episode,jobId,channel,marker});
  let job={schemaVersion:1,jobId,episode,channel,inputs:{audio:"narration.mp3",script:"script.md"}};
  job=persist(root,job,{status:"claimed",leaseOwner:{instanceId:"test",pid:1}});
  job=persist(root,job,{startupComplete:true});
  for(let index=1;index<=30;index++){
    const stage=`S${String(index).padStart(2,"0")}`;
    job=persist(root,job,{status:"claimed",lastProgressStage:stage,counters:{...(job.state.counters||{}),[stage]:stageCounters[stage]||{retries:index===15?1:0,noProgress:0}}});
  }
  const finalSha=sha(`${episode}-final`),deliverySha=sha(`${episode}-delivery`),closeSha=sha(`${episode}-close`);
  const completion={jobId,episode,deliveryComplete:{path:"build/delivery_complete.json",sha256:deliverySha},projectClose:{path:"build/project_close.json",sha256:closeSha},finalMp4Sha256:finalSha};
  job=persist(root,job,{status:"completed",completion},{closeValidation:{assemblyRunId:`assembly-${episode}`,final:{sha256:finalSha},projectCloseSha256:proofProjectCloseSha256||closeSha,deliveryCompleteSha256:proofDeliveryCompleteSha256||deliverySha}});
  return job;
}

{
  const root=baseRoot(), episode=ep(100), jobId="supervisor-prospective";
  engine(root); context(root,{episode,jobId,channel:"Supervisor Context",marker:"supervisor"});
  const jobDir=path.join(root,"production/jobs",jobId); fs.mkdirSync(jobDir,{recursive:true});
  const job={schemaVersion:1,jobId,episode,inputs:{audio:"narration.mp3",script:"script.md"}};
  put(root,`production/jobs/${jobId}/job.json`,job);
  const supervisor=new AutopilotSupervisor({root,executor:{},now:()=>Date.parse("2026-09-02T10:00:00.000Z"),instanceId:"production-proof-test"});
  supervisor.persistOwned(jobDir,job,{status:"claimed"});
  const written=JSON.parse(fs.readFileSync(path.join(jobDir,"job.json"),"utf8"));
  assert.equal(written.state.productionProof?.events?.[0]?.kind,"S0-claimed","the canonical supervisor writer must create prospective proof on its first real-production state write");
  assert.equal(written.state.productionProof?.lastJobProjectionSha256,productionJobProjectionSha256(written),"supervisor-persisted proof must bind the exact durable job projection");
  assert.equal(written.state.productionProof?.context?.channel,"Supervisor Context","per-candidate proof provenance must retain the actual non-Grocery channel identity");
  assert.doesNotMatch(JSON.stringify(written.state.productionProof),/Grocery Verdict|EP002/,"a non-Grocery proof candidate must not inherit Build-1's terminal Grocery Verdict/EP002 literals");
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot();
  const job=completedJob(root,{jobId:"grocery-ep002",episode:"EP002",channel:"Grocery Verdict",marker:"grocery"});
  put(root,`production/completed/${job.jobId}/job.json`,job);
  const accepted=evaluateCurrentProductionPromotion({root});
  assert.equal(accepted.eligible,true,"Build-1 final proof gate accepts one exact-engine Grocery Verdict EP002 prospective completion");
  assert.equal(accepted.counts.qualifyingEpisodes,1);
  assert.equal(accepted.qualifyingEpisodes[0].episode,"EP002");
  assert.equal(accepted.qualifyingEpisodes[0].channel,"Grocery Verdict");
  put(root,"build/delivery_complete.json",{episode:"EP003",status:"production-delivery-complete",note:"later global delivery artifact"});
  put(root,"build/project_close.json",{schemaVersion:2,episode:"EP003",status:"complete",note:"later global close artifact"});
  const afterGlobalOverwrite=evaluateCurrentProductionPromotion({root});
  assert.equal(afterGlobalOverwrite.eligible,true,"later episodes may overwrite global S30 artifacts without invalidating the hash-sealed completed EP002 job proof");

  const registryPath=path.join(root,"build/audit/production_readiness_registry.json");
  const widened={schemaVersion:1,pipeline:{requiredProofBeforeProductionProven:{...build1FinalRequirements,completeEpisodes:3,distinctContexts:2,channel:"Another Channel"}}};
  fs.writeFileSync(registryPath,`${JSON.stringify(widened,null,2)}\n`);
  const result=evaluateCurrentProductionPromotion({root});
  assert.equal(result.eligible,false,"editing the registry cannot widen final acceptance back to multiple real episodes, contexts, or channels");
  assert.match(result.failures.join(" "),/exactly one Build-1 real episode/i);
  assert.match(result.failures.join(" "),/must not restore a distinct-real-context threshold/i);
  assert.match(result.failures.join(" "),/final real channel must be Grocery Verdict/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), real=completedJob(root,{jobId:"real",episode:ep(111),channel:"A",marker:"a"});
  const synthetic=JSON.parse(JSON.stringify(real)); synthetic.jobId="synthetic"; synthetic.episode=ep(901); synthetic.qualification={campaignId:"B1Q",truthBoundary:"never production proof"};
  synthetic.state.productionProof.jobId="synthetic"; synthetic.state.productionProof.episode=ep(901);
  const checked=validateProductionProofJob(synthetic,{requirements});
  assert.equal(checked.ok,false,"qualification fixtures cannot masquerade as real per-episode production proof");
  assert.match(checked.errors.join(" "),/synthetic|qualification|fixture/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"manual-edit",episode:ep(121),channel:"A",marker:"a"});
  job.state.warnings=["hand edit after completion"];
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"post-proof job surgery is detected");
  assert.match(checked.errors.join(" "),/changed after/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"false-close",episode:ep(122),channel:"A",marker:"a"});
  job.state.productionProof.closeValidation.finalSha256=sha("foreign-final");
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"a completion attestation cannot claim a different final than the durable S30 completion");
  assert.match(checked.errors.join(" "),/S30 close validation/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"false-project-close-binding",episode:ep(124),channel:"A",marker:"a",proofProjectCloseSha256:sha("foreign-project-close")});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"a sealed S30 proof cannot bind a different project_close.json than the durable completion record");
  assert.match(checked.errors.join(" "),/S30 close validation/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"false-delivery-close-binding",episode:ep(125),channel:"A",marker:"a",proofDeliveryCompleteSha256:sha("foreign-delivery-complete")});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"a sealed S30 proof cannot bind a different delivery_complete.json than the durable completion record");
  assert.match(checked.errors.join(" "),/S30 close validation/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"proof-tamper",episode:ep(123),channel:"A",marker:"a"});
  job.state.productionProof.continuityBreaches=0;
  job.state.productionProof.stagesObserved=job.state.productionProof.stagesObserved.slice(1);
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"post-completion proof metadata edits break the final proof seal");
  assert.match(checked.errors.join(" "),/proof seal/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(); engine(root); context(root,{episode:ep(131),jobId:"source-drift",channel:"A",marker:"a"});
  let job={jobId:"source-drift",episode:ep(131),inputs:{audio:"a",script:"s"}};
  job=persist(root,job,{status:"claimed"});
  engine(root,"b".repeat(40),"v2");
  job=persist(root,job,{status:"claimed",lastProgressStage:"S01"});
  assert.equal(job.state.productionProof.sourceDrift,true,"engine commit drift is prospectively recorded");
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"retry-breach",episode:ep(141),channel:"A",marker:"a",stageCounters:{S15:{retries:4,noProgress:0}}});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"an exceeded bounded retry ceiling cannot be promoted");
  assert.match(checked.errors.join(" "),/retry ceiling/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"no-progress-breach",episode:ep(142),channel:"A",marker:"a",stageCounters:{S11:{retries:0,noProgress:3}}});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"a no-progress count beyond the supervisor policy ceiling cannot be promoted");
  assert.match(checked.errors.join(" "),/no-progress ceiling/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(); engine(root); context(root,{episode:ep(143),jobId:"progress-regression",channel:"A",marker:"a"});
  let job={jobId:"progress-regression",episode:ep(143),inputs:{audio:"a",script:"s"}};
  job=persist(root,job,{status:"claimed"});
  job=persist(root,job,{status:"claimed",lastProgressStage:"S01"});
  job=persist(root,job,{status:"claimed",lastProgressStage:"S02"});
  job=persist(root,job,{status:"claimed",lastProgressStage:"S01"});
  for(let index=3;index<=30;index++) job=persist(root,job,{status:"claimed",lastProgressStage:`S${String(index).padStart(2,"0")}`});
  const finalSha=sha("progress-regression-final"),deliverySha=sha("progress-regression-delivery"),closeSha=sha("progress-regression-close");
  job=persist(root,job,{status:"completed",completion:{jobId:job.jobId,episode:job.episode,deliveryComplete:{path:"build/delivery_complete.json",sha256:deliverySha},projectClose:{path:"build/project_close.json",sha256:closeSha},finalMp4Sha256:finalSha}},{closeValidation:{assemblyRunId:"assembly-progress-regression",final:{sha256:finalSha},projectCloseSha256:closeSha,deliveryCompleteSha256:deliverySha}});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"accepted progress may not regress and later reconstruct a passing S01-S30 set");
  assert.match(checked.errors.join(" "),/progress regressed|canonical order/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const primary=baseRoot(), secondary=baseRoot();
  const grocery=completedJob(primary,{jobId:"workspace-grocery-ep002",episode:"EP002",channel:"Grocery Verdict",marker:"grocery"});
  put(primary,`production/completed/${grocery.jobId}/job.json`,grocery);
  completedJob(secondary,{jobId:"retired-other-channel",episode:ep(193),channel:"Workspace B",marker:"b"});
  const primaryOnly=evaluateCurrentProductionPromotion({root:primary});
  assert.equal(primaryOnly.eligible,true,"the primary Grocery Verdict EP002 workspace is independently sufficient");
  const result=evaluateCurrentProductionPromotion({root:primary,workspaces:[secondary]});
  assert.equal(result.eligible,false,"additional real workspaces cannot reactivate the retired multi-real acceptance path");
  assert.match(result.failures.join(" "),/additional real-proof workspaces are retired/i);
  assert.equal(result.evidenceWorkspaces.length,1,"final acceptance reads only the canonical Grocery Verdict workspace");
  fs.rmSync(primary,{recursive:true,force:true}); fs.rmSync(secondary,{recursive:true,force:true});
}

console.log("test_production_promotion_gate: PASS (prospective S0-S30 integrity, synthetic exclusion, Grocery Verdict EP002 exact-engine final gate, retired multi-real workspace refusal)");
