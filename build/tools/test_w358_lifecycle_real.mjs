import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {planLegacyMigration,applyLegacyMigration,validateMigrationReceipt} from "./lib/p_pipeline_migration.mjs";
import {openStageRetryStore,reuseOrCreateWorkUnit,computePStageInputIdentity,stageRouteHealthHash} from "./lib/stage_retry_store.mjs";
import {writePreRunStageResult} from "./lib/p_pre_run_result.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const hash=value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const write=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:`${JSON.stringify(value,null,2)}\n`);};
function fixture(){const root=makeTestTempDir("w358-lifecycle-");const jobId="fixture-job-lifecycle",jobDir=`production/jobs/${jobId}`;fs.mkdirSync(path.join(root,jobDir),{recursive:true});fs.mkdirSync(path.join(root,"production/reservations",episode),{recursive:true});fs.copyFileSync(path.resolve("production/EXECUTION_MAP.json"),path.join(root,"production/EXECUTION_MAP.json"));write(root,`${jobDir}/job.json`,{jobId,episode,pipelineId:null,revision:1,inputs:{script:"script.md",audio:"audio.json"},state:{status:"claimed"}});write(root,`production/reservations/${episode}/reservation.json`,{episode,jobId});write(root,`${jobDir}/script.md`,"Retained fixture source.");write(root,`${jobDir}/audio.json`,{schemaVersion:1});return {root,jobId,jobDir};}
function copyMetadataTree(source,dest){if(!fs.existsSync(source))return;const stat=fs.lstatSync(source);if(stat.isSymbolicLink())throw new Error("real-data rehearsal refuses symbolic links");if(stat.isDirectory()){fs.mkdirSync(dest,{recursive:true});for(const entry of fs.readdirSync(source,{withFileTypes:true})){const from=path.join(source,entry.name),to=path.join(dest,entry.name);if(entry.isDirectory())copyMetadataTree(from,to);else if(entry.isFile()&&!/\.(mp4|mp3|wav|jpg|jpeg|png|webp|mov)$/i.test(entry.name)){fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}}}else if(stat.isFile()&&!/\.(mp4|mp3|wav|jpg|jpeg|png|webp|mov)$/i.test(source)){fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);}}

const base=fixture();
try{
  const planned=await planLegacyMigration({root:base.root,episode,jobDir:base.jobDir});
  const interrupted=await assert.rejects(()=>applyLegacyMigration({root:base.root,plan:planned,expectedPlanHash:planned.planHash,faultAfterPhase:"RETAINED_BOUND"}),/injected migration interruption/);
  assert.equal(interrupted,undefined);
  const recordFile=path.join(base.root,base.jobDir,"migrations",`${planned.planHash.slice(7)}.json`),record=JSON.parse(fs.readFileSync(recordFile,"utf8")),boundaryFile=path.join(base.root,record.retainedBoundaryPath);
  assert.equal(hash(fs.readFileSync(boundaryFile)),record.retainedBoundaryHash,"boundary bytes are durable before RETAINED_BOUND");
  const boundaryPayload=JSON.parse(fs.readFileSync(boundaryFile,"utf8"));assert.equal(boundaryPayload.availability,"INCOMPLETE","migration inventory fails closed when required retained inputs are absent");assert(boundaryPayload.requiredRoles.includes("current-input-binding"));
  const original=fs.readFileSync(boundaryFile);fs.writeFileSync(boundaryFile,"{}");
  await assert.rejects(()=>applyLegacyMigration({root:base.root,plan:planned,expectedPlanHash:planned.planHash}),/RETAINED_BOUNDARY_MISMATCH/);
  fs.writeFileSync(boundaryFile,original);
  const migrated=await applyLegacyMigration({root:base.root,plan:planned,expectedPlanHash:planned.planHash});
  assert.equal(migrated.phase,"DONE");assert.equal((await validateMigrationReceipt({root:base.root,receipt:migrated})).ok,true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(base.root,base.jobDir,"job.json"),"utf8")).retainedBoundaryPath,record.retainedBoundaryPath);

  const store=openStageRetryStore({root:base.root}),identityHash=hash("same-inputs"),identity={episodeId:episode,stageId:"P06",inputIdentityHash:identityHash},route=hash("route-one"),retryAt=new Date(Date.now()+60000).toISOString();
  store.recordStageClassification({identity,classification:"TRANSPORT_FAILURE",attempt:1,firstSeenAt:new Date(0).toISOString(),lastAttemptAt:new Date(0).toISOString(),nextEligibleAt:retryAt,routeHealthHash:route});
  assert.equal(openStageRetryStore({root:base.root}).parkUnchanged({identity,routeHealthHash:route}).parked,true,"unchanged transport failure survives restart and remains parked");
  assert.equal(store.parkUnchanged({identity,routeHealthHash:hash("route-two")}).routeChanged,true,"route health change releases a parked failure");
  assert.equal(store.parkUnchanged({identity:{...identity,inputIdentityHash:hash("changed-inputs")},routeHealthHash:route}).inputChanged,true,"changed input identity releases the prior failure");
  for(const stageId of ["P06","P09","P12","P13"]){const stageIdentity={episodeId:episode,stageId,inputIdentityHash:hash(stageId)};store.recordStageClassification({identity:stageIdentity,classification:stageId==="P13"?"STALE_CHECKPOINT":"TRANSPORT_FAILURE",attempt:1,routeHealthHash:route,nextEligibleAt:stageId==="P13"?new Date(Date.now()+1).toISOString():retryAt});}
  assert.equal(store.parkUnchanged({identity:{episodeId:episode,stageId:"P13",inputIdentityHash:hash("P13")},routeHealthHash:route,now:Date.now()+5}).timeEligible,true,"authorized P13 resume is limited to its typed eligibility time");

  const dependencies={p05:hash("receipt-five")},workId=`work-v1-${"a".repeat(64)}`,artifact={relativePath:"build/runtime/pipeline/work-unit-fixture/artifact.txt",role:"fixture"},first=await reuseOrCreateWorkUnit({store,workUnitId:workId,inputIdentityHash:identityHash,inputHashes:{script:hash("script")},dependencyIdentities:dependencies,artifact,produce:async()=>({bytes:"artifact-v1",responseEnvelope:{providerRequestId:"fixture-response"},artifact})});
  const reused=await reuseOrCreateWorkUnit({store,workUnitId:workId,inputIdentityHash:identityHash,inputHashes:{script:hash("script")},dependencyIdentities:dependencies,artifact,produce:async()=>{throw new Error("completed work unit must not be regenerated");}});
  assert.equal(first.outputBytesHash,reused.outputBytesHash);assert.equal(reused.reused,true);
  await assert.rejects(()=>reuseOrCreateWorkUnit({store,workUnitId:workId,inputIdentityHash:identityHash,inputHashes:{script:hash("script")},dependencyIdentities:{p05:hash("changed-receipt")},artifact,produce:async()=>({bytes:"replacement",artifact})}),/STALE_CHECKPOINT/);

  const preRun=writePreRunStageResult({root:base.root,stageId:"P00",argv:["--episode",episode,"--job",base.jobDir],env:{STAGE_RUN_ID:"fixture-p00-context-failure"},error:Object.assign(new Error("missing retained context"),{code:"MISSING_FIELD"})});
  assert.equal(preRun.payload.runId,null);assert.equal(preRun.payload.status,"BLOCKED");assert.equal(preRun.payload.error.code,"MISSING_FIELD");assert.equal(preRun.payload.inputIdentityHash,computePStageInputIdentity({root:base.root,episodeId:episode,stageId:"P00",job:JSON.parse(fs.readFileSync(path.join(base.root,base.jobDir,"job.json"),"utf8")),jobDir:base.jobDir}));
  assert.deepEqual(validateSchema(preRun.payload,JSON.parse(fs.readFileSync(new URL("../schemas/PipelineStageResultV1.schema.json",import.meta.url),"utf8"))),[]);
  assert.doesNotMatch(fs.readFileSync(path.join(base.root,preRun.path),"utf8"),/secret|token-value/i);

  const checkpoints=openCheckpointStore({root:base.root,runId:`run-v1-${"b".repeat(64)}`}),checkpointId=`work-v1-${"c".repeat(64)}`;checkpoints.writeCheckpoint(checkpointId,{workUnitId:checkpointId,runId:`run-v1-${"b".repeat(64)}`,inputHashes:{input:hash("purge-authority")},status:"running",attempt:1,retryClass:"none"});assert.equal(checkpoints.recoverCheckpoint(checkpointId).action,"RETRY","interrupted P13 purge resumes only the existing checkpoint");
}finally{removeTempDirSafe(base.root);}

const realRoot=path.resolve(process.cwd(),"../..",".tmp","audit","titanic-works"),realJob=path.join(realRoot,"production","jobs","titanic-works-v1","job.json");
if(fs.existsSync(realJob)){
  const sourceJob=JSON.parse(fs.readFileSync(realJob,"utf8")),realEpisode=String(sourceJob.episode||"").toUpperCase();assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);assert.match(realEpisode,/^EP\d{3,}$/);
  const scratch=makeTestTempDir("w358-real-data-rehearsal-");
  try{
    copyMetadataTree(path.dirname(realJob),path.join(scratch,"production","jobs","titanic-works-v1"));
    copyMetadataTree(path.join(realRoot,"production","reservations",realEpisode),path.join(scratch,"production","reservations",realEpisode));
    copyMetadataTree(path.join(realRoot,"build","stage_journal.json"),path.join(scratch,"build","stage_journal.json"));
    copyMetadataTree(path.join(realRoot,"build","episode_cursor.json"),path.join(scratch,"build","episode_cursor.json"));
    copyMetadataTree(path.join(realRoot,"videos",realEpisode,"build"),path.join(scratch,"videos",realEpisode,"build"));
    fs.copyFileSync(path.resolve("production/EXECUTION_MAP.json"),path.join(scratch,"production","EXECUTION_MAP.json"));
    // Once the real job has migrated to the P pipeline, legacy migration planning must refuse it (and the legacy rehearsal ends).
    if(sourceJob.pipelineId==="p00-p13-v1"){await assert.rejects(()=>planLegacyMigration({root:scratch,episode:realEpisode,jobDir:"production/jobs/titanic-works-v1"}),/already uses the P pipeline/);}else{
    const realPlan=await planLegacyMigration({root:scratch,episode:realEpisode,jobDir:"production/jobs/titanic-works-v1"});
    assert.equal(realPlan.episodeId,realEpisode);assert.equal(realPlan.jobId,sourceJob.jobId);
    assert(realPlan.files.some(row=>row.path===`production/jobs/titanic-works-v1/job.json`),"the real job identity is included in migration planning");
    assert(realPlan.files.some(row=>row.path==="build/stage_journal.json"),"the real stage journal participates in migration planning when present");
    const priorBoundary=path.join(realRoot,"build","intake",`retained_boundary_${realEpisode}.json`);if(fs.existsSync(priorBoundary)){const boundaryHash=hash(fs.readFileSync(priorBoundary));assert.match(boundaryHash,/^sha256:[0-9a-f]{64}$/);}
    }
  }finally{removeTempDirSafe(scratch);}
}else console.log("W358 real-data rehearsal unavailable in this checkout; fixture lifecycle coverage passed");

console.log("W358 lifecycle real tests passed: migration boundary, restart identity, retry parking, byte-stable work units, typed pre-run result, and bounded purge checkpoint");
