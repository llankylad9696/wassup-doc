#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {evaluateProductionPromotion,productionJobProjectionSha256,readProductionEngineIdentity,updateProductionProof,validateProductionProofJob} from "./lib/production_proof.mjs";
import {evaluateCurrentProductionPromotion} from "./production_promotion_gate.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const ep=value=>`EP${String(value).padStart(3,"0")}`;
const put=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});const bytes=typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`;fs.writeFileSync(file,bytes);return file;};
const requirements={completeEpisodes:3,distinctContexts:2,manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0};
const finalRequirements={completeEpisodes:1,episode:"EP002",channel:"Grocery Verdict",exactProtectedEngineRequired:true,manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0};

function baseRoot(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-prod-proof-"));
  put(root,"production/SUPERVISOR_POLICY.json",{schemaVersion:1,retryLimit:3,noProgressLimit:2});
  return root;
}
function engine(root,commit="a".repeat(40),variant="v1",registryRequirements=requirements){
  const packageBytes=`package-${variant}`, supervisorBytes=`supervisor-${variant}`;
  const registryBytes=`${JSON.stringify({schemaVersion:1,pipeline:{requiredProofBeforeProductionProven:registryRequirements}},null,2)}\n`;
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
function completedJob(root,{jobId,episode,channel="Channel A",marker="a",commit="a".repeat(40),engineVariant="v1",registryRequirements=requirements,stageCounters={}}={}){
  engine(root,commit,engineVariant,registryRequirements); context(root,{episode,jobId,channel,marker});
  let job={schemaVersion:1,jobId,episode,channel,inputs:{audio:"narration.mp3",script:"script.md"}};
  job=persist(root,job,{status:"claimed",leaseOwner:{instanceId:"test",pid:1}});
  job=persist(root,job,{startupComplete:true});
  for(let index=1;index<=30;index++){
    const stage=`S${String(index).padStart(2,"0")}`;
    job=persist(root,job,{status:"claimed",lastProgressStage:stage,counters:{...(job.state.counters||{}),[stage]:stageCounters[stage]||{retries:index===15?1:0,noProgress:0}}});
  }
  const finalSha=sha(`${episode}-final`),deliverySha=sha(`${episode}-delivery`),closeSha=sha(`${episode}-close`);
  const completion={jobId,episode,deliveryComplete:{path:"build/delivery_complete.json",sha256:deliverySha},projectClose:{path:"build/project_close.json",sha256:closeSha},finalMp4Sha256:finalSha};
  job=persist(root,job,{status:"completed",completion},{closeValidation:{assemblyRunId:`assembly-${episode}`,final:{sha256:finalSha}}});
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
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot();
  const jobs=[
    completedJob(root,{jobId:"real-a1",episode:ep(101),channel:"Channel A",marker:"a"}),
    completedJob(root,{jobId:"real-a2",episode:ep(102),channel:"Channel A",marker:"a"}),
    completedJob(root,{jobId:"real-b1",episode:ep(103),channel:"Channel B",marker:"b"}),
  ];
  const result=evaluateProductionPromotion(jobs,{requirements});
  assert.equal(result.eligible,true,"three prospective real episodes across two contexts qualify");
  assert.equal(result.status,"PRODUCTION_PROVEN_ELIGIBLE");
  assert.equal(result.counts.engineCohorts,1,"proof set uses one universal-engine fingerprint");
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), job=completedJob(root,{jobId:"registry-grocery-ep002",episode:"EP002",channel:"Grocery Verdict",marker:"grocery",registryRequirements:finalRequirements});
  put(root,`production/completed/${job.jobId}/job.json`,job);
  const registryPath=path.join(root,"build/audit/production_readiness_registry.json");
  fs.writeFileSync(registryPath,`${JSON.stringify({schemaVersion:1,pipeline:{requiredProofBeforeProductionProven:finalRequirements}},null,2)}\n`);
  let result=evaluateCurrentProductionPromotion({root});
  assert.equal(result.eligible,true,"the current production proof wrapper must accept one exact Grocery Verdict EP002 proof on the protected engine");
  assert.equal(result.qualifyingEpisode.jobId,"registry-grocery-ep002");
  fs.writeFileSync(registryPath,`${JSON.stringify({schemaVersion:1,pipeline:{requiredProofBeforeProductionProven:requirements}},null,2)}\n`);
  result=evaluateCurrentProductionPromotion({root});
  assert.equal(result.eligible,false,"the retired three-real/two-context contract must no longer be accepted as the current final-production target");
  assert.match(result.failures.join(" "),/exactly one final real episode/i);
  assert.match(result.failures.join(" "),/exact EP### final real episode/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot(), real=completedJob(root,{jobId:"real",episode:ep(111),channel:"A",marker:"a"});
  const synthetic=JSON.parse(JSON.stringify(real)); synthetic.jobId="synthetic"; synthetic.episode=ep(901); synthetic.qualification={campaignId:"B1Q",truthBoundary:"never production proof"};
  synthetic.state.productionProof.jobId="synthetic"; synthetic.state.productionProof.episode=ep(901);
  const result=evaluateProductionPromotion([real,synthetic],{requirements:{...requirements,completeEpisodes:2,distinctContexts:1}});
  assert.equal(result.eligible,false,"qualification cannot satisfy production counts");
  assert.match(result.rejectedEpisodes.flatMap(row=>row.errors).join(" "),/synthetic|qualification|fixture/i);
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
  job=persist(root,job,{status:"completed",completion:{jobId:job.jobId,episode:job.episode,deliveryComplete:{path:"build/delivery_complete.json",sha256:deliverySha},projectClose:{path:"build/project_close.json",sha256:closeSha},finalMp4Sha256:finalSha}},{closeValidation:{assemblyRunId:"assembly-progress-regression",final:{sha256:finalSha}}});
  const checked=validateProductionProofJob(job,{requirements});
  assert.equal(checked.ok,false,"accepted progress may not regress and later reconstruct a passing S01-S30 set");
  assert.match(checked.errors.join(" "),/progress regressed|canonical order/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot();
  const jobs=[
    completedJob(root,{jobId:"commit-a",episode:ep(151),channel:"A",marker:"a",commit:"a".repeat(40)}),
    completedJob(root,{jobId:"commit-b",episode:ep(152),channel:"B",marker:"b",commit:"b".repeat(40),engineVariant:"v2"}),
  ];
  const result=evaluateProductionPromotion(jobs,{requirements:{...requirements,completeEpisodes:2,distinctContexts:2}});
  assert.equal(result.eligible,false,"changing universal-engine commit between context canaries is not cross-context proof");
  assert.match(result.failures.join(" "),/engine fingerprints|source revisions/i);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const root=baseRoot();
  const jobs=[
    completedJob(root,{jobId:"legacy-old",episode:ep(160),channel:"Old",marker:"old",commit:"b".repeat(40),engineVariant:"v2"}),
    completedJob(root,{jobId:"current-a1",episode:ep(161),channel:"A",marker:"a",commit:"a".repeat(40)}),
    completedJob(root,{jobId:"current-a2",episode:ep(162),channel:"A",marker:"a",commit:"a".repeat(40)}),
    completedJob(root,{jobId:"current-b1",episode:ep(163),channel:"B",marker:"b",commit:"a".repeat(40)}),
  ];
  const result=evaluateProductionPromotion(jobs,{requirements});
  assert.equal(result.eligible,true,"older valid production history on another engine does not poison a later complete proof cohort");
  assert.equal(result.qualifyingEpisodes.length,3);
  assert.equal(result.otherValidEpisodes.length,1);
  fs.rmSync(root,{recursive:true,force:true});
}

{
  const primary=baseRoot(), secondary=baseRoot();
  const grocery=completedJob(primary,{jobId:"workspace-grocery",episode:"EP002",channel:"Grocery Verdict",marker:"grocery",registryRequirements:finalRequirements});
  const unrelated=completedJob(secondary,{jobId:"workspace-unrelated",episode:ep(193),channel:"Other Channel",marker:"other",registryRequirements:finalRequirements});
  put(primary,`production/completed/${grocery.jobId}/job.json`,grocery);
  put(secondary,`production/completed/${unrelated.jobId}/job.json`,unrelated);
  put(secondary,`production/completed/copied-grocery/job.json`,grocery);
  const result=evaluateCurrentProductionPromotion({root:primary,workspaces:[secondary]});
  assert.equal(result.eligible,true,"additional evidence workspaces must not create a second-real-channel requirement when exact Grocery Verdict EP002 is already proven");
  assert.equal(result.qualifyingEpisode.jobId,"workspace-grocery");
  assert.equal(result.evidenceWorkspaces.length,2);
  assert.equal(result.duplicateEvidenceSkipped,1,"an exact completed-job copy cannot create duplicate proof across workspaces");
  engine(secondary,"b".repeat(40),"v2",finalRequirements);
  const drifted=evaluateCurrentProductionPromotion({root:primary,workspaces:[secondary]});
  assert.equal(drifted.eligible,false,"all evidence workspaces must still expose the same protected universal engine");
  assert.match(drifted.failures.join(" "),/workspace universal engine differs/i);
  fs.rmSync(primary,{recursive:true,force:true}); fs.rmSync(secondary,{recursive:true,force:true});
}

{
  const root=baseRoot();
  const jobs=[
    completedJob(root,{jobId:"current-proof-a1",episode:ep(171),channel:"A",marker:"a"}),
    completedJob(root,{jobId:"current-proof-a2",episode:ep(172),channel:"A",marker:"a"}),
    completedJob(root,{jobId:"current-proof-b1",episode:ep(173),channel:"B",marker:"b"}),
  ];
  engine(root,"c".repeat(40),"v2");
  const result=evaluateProductionPromotion(jobs,{requirements,currentEngine:readProductionEngineIdentity(root)});
  assert.equal(result.eligible,false,"historical proof for an older engine cannot promote currently changed universal source");
  assert.match(result.failures.join(" "),/does not match the current universal engine source/i);
  fs.rmSync(root,{recursive:true,force:true});
}

console.log("test_production_promotion_gate: PASS (generic cohort mechanics preserved; current wrapper requires exact Grocery Verdict EP002 on the protected engine without a second-real-channel gate)");
