import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {produceP05} from "./p05_checks.mjs";
import {validateP05} from "./lib/p_stage_gates/P05.mjs";
import {buildCandidateCheckContext} from "./lib/candidate_checks.mjs";
import {buildPCheckedPair} from "./lib/p_candidate_evidence.mjs";
import {validate} from "./lib/schema_check.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {measuredAcceptRate,nextSearchSteps,anchorOverlap} from "./lib/p05_replenish.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const runId=`run-v1-${"a".repeat(64)}`,episode="EP937",hex=value=>crypto.createHash("sha256").update(String(value)).digest("hex");
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>hex(JSON.stringify(canonical(value)));
const clone=value=>structuredClone(value);

function requirement(index,{place=`Place ${index}`,mediaType="image"}={}){
  const suffix=String(index).padStart(24,"0"),entityId=`entity-${index}`;
  return {schemaVersion:"1.0.0",opportunityId:`opp-${suffix}`,ruleId:`rule-${index}`,beatId:`beat-${index}`,chapterId:"chapter-one",
    sourceSpan:{claimIds:[],sourceRefIds:[],wordIds:["w-000001"],startMs:0,endMs:1000},trigger:{event:"named-entity",requiredFields:[]},purpose:`Show subject ${index}`,
    context:{entities:[{entityId,name:`Subject ${index}`,type:"object",aliases:[],conflictsWith:[]}],eras:[],places:[{placeId:`place-${index}`,label:place}],actions:[],claims:[],sources:[],negativeContext:[]},
    dataRefs:[],requiredness:"essential",candidateTreatmentIds:["still-motion"],fallbackTreatmentIds:["still-motion"],
    timing:{startWordId:"w-000001",endWordId:"w-000001",startMs:0,endMs:1000,durationMs:1000},
    inventoryQuery:{protectedContext:{mode:"structured",exactQuery:null,entities:[`Subject ${index}`],places:[place],eras:[],exclusions:[]},negativeContext:[]},
    status:"DERIVED",kind:"base",evidenceRequired:false,actionRequired:false,namedEntityRequired:false};
}

function candidate(candidateId,providerId,mediaType,queryVariantId){
  const hash=hex(candidateId),url=`https://assets.example.test/${encodeURIComponent(candidateId)}.${mediaType==="video"?"mp4":"jpg"}`;
  const fields={mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"UNKNOWN",height:"UNKNOWN",durationMs:"UNKNOWN",frameRate:"UNKNOWN",colorSpace:"UNKNOWN",audioChannels:"UNKNOWN",contentHash:"VALUE"};
  return {schemaVersion:"2.0.0",candidateId,providerId,providerItemId:candidateId,mediaType,sourceUrl:url,directUrl:url,thumbnailUrl:null,
    rights:{status:"KNOWN",license:"CC-BY-4.0",statement:"Creative Commons Attribution four point zero",evidenceUri:`https://rights.example.test/${encodeURIComponent(candidateId)}`},
    technical:{mimeType:null,codec:null,bytes:null,width:null,height:null,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},
    relevance:{queryTerms:["subject"],matchedTerms:["subject"],coverage:1,score:95,warning:false},contentHash:hash,requestHash:hex(`request:${candidateId}`),fieldStates:fields,
    provenance:{contractHash:hex(`contract:${providerId}`),requestHash:hex(`request:${candidateId}`),rawRecordHash:hex(`raw:${candidateId}`),queryVariantId,retrievedAt:"2026-10-19T00:00:00.000Z"},
    transferRecipe:{providerId,providerItemId:candidateId,recordUri:url,adapterHash:hex(`adapter:${providerId}`),contractHash:hex(`contract:${providerId}`),sourceKind:mediaType,renditionPolicy:"selected",providerMetadata:{}}};
}

function queryRow(reqId,providerId,variantId,candidateIds,mediaType="image",page=1){
  const pageKey=`page-v1-${hex(`${reqId}:${providerId}:${variantId}:${page}`)}`,rawResponseHash=hex(`response:${pageKey}`);
  const base={runId,requirementId:reqId,providerId,queryVariantId:variantId,pageKey,cursor:page===1?null:page-1,rawResponseHash,status:"completed",attempt:1,nextCursor:null,candidateIds,errors:[],mediaType};
  return {query:{...base,queryKind:"literal"},candidate:{runId,requirementId:reqId,providerId,queryVariantId:variantId,pageKey,cursor:base.cursor,rawResponseHash,status:"completed",attempt:1,nextCursor:null,candidateIds,errors:[],edgeKey:`edge-v1-${hex(`${pageKey}:${candidateIds.join(",")}`)}`}};
}

function option(candidateId,providerId,variantId,pageKey){
  return {optionId:`motion-v1-${hex(`${candidateId}:${variantId}`).slice(0,32)}`,providerId,queryVariantId:variantId,pageKey,candidateId,treatmentId:"still-motion",dataSourceHash:null,
    audioOption:{kind:"none",candidateId:null,sourceHash:null},generationEligibility:{eligible:false,reason:"EVIDENCE_REQUIRED"},capabilitySnapshotHash:hex("snapshot")};
}

function addArtifact(root,context,stageId,role,payload,payloadSchema){
  const relativePath=`build/runtime/pipeline/${episode}/runs/${runId}/fixtures/${stageId}-${role}.json`,manifestPath=`${relativePath}.manifest.json`;
  const bytes=`${JSON.stringify(payload)}\n`,sha256=`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
  const manifestBytes=`${JSON.stringify({fixture:true,sha256})}\n`,manifestHash=`sha256:${crypto.createHash("sha256").update(manifestBytes).digest("hex")}`;
  for(const [relative,value] of [[relativePath,bytes],[manifestPath,manifestBytes]]){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
  return {role,path:relativePath,sha256,bytes:Buffer.byteLength(bytes),payloadSchema,manifestPath,manifestHash};
}

function writeReceipt(root,context,stageId,outputs){
  const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId:context.jobId,runId,stageId,stageRunId:`fixture-${stageId}`,producerVersion:"p-stage-v1",inputHashes:{},dependencies:[],outputs,workUnits:[],gate:{id:`${stageId.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:`sha256:${hex(stageId)}`},completedAt:"2026-10-19T00:00:00.000Z"};
  fs.mkdirSync(context.paths.receipts,{recursive:true});fs.writeFileSync(path.join(context.paths.receipts,`${stageId}.json`),`${JSON.stringify(receipt)}\n`);
}

function fixtureCapability(profileId){
  const snapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:hex("registry"),engineCommit:"b".repeat(40),profileId,treatments:[{id:"still-motion",status:"qualified",qualificationRefs:[hex("qualification")],requiredDataKinds:["media-candidate"],rendererDependencies:[],fallbackTreatmentIds:[]}]};
  return {snapshot,profile:{profileId,status:"APPROVED",registrySnapshotHash:hashTreatmentRegistrySnapshot(snapshot)}};
}

function installConfigs(root,channelTargets){
  const configDir=path.join(root,"build/config");fs.mkdirSync(configDir,{recursive:true});
  for(const name of ["p05_demand.json","p04_demand.json","duration_budgets.json","provider_capabilities.json","media_review_policy.json","channel_target_locks.json"])fs.copyFileSync(path.join(repo,"build/config",name),path.join(configDir,name));
  const p05=JSON.parse(fs.readFileSync(path.join(configDir,"p05_demand.json"),"utf8"));p05.spareAccepted=0;p05.replenish={...p05.replenish,maxStepsPerRound:1,maxRoundsPerBeat:6,shareMaxBeats:3};if(!channelTargets.pool)p05.pool={...p05.pool,enabled:false};fs.writeFileSync(path.join(configDir,"p05_demand.json"),JSON.stringify(p05));
  const p04=JSON.parse(fs.readFileSync(path.join(configDir,"p04_demand.json"),"utf8"));p04.maxPagesPerQuery=1;fs.writeFileSync(path.join(configDir,"p04_demand.json"),JSON.stringify(p04));
  const duration=JSON.parse(fs.readFileSync(path.join(configDir,"duration_budgets.json"),"utf8"));duration.stages.P05.budgetMs=channelTargets.wallMs||60000;fs.writeFileSync(path.join(configDir,"duration_budgets.json"),JSON.stringify(duration));
  const capabilities=JSON.parse(fs.readFileSync(path.join(configDir,"provider_capabilities.json"),"utf8"));
  const base=capabilities.mediaProviders.profiles["commons-agency"],tierOrder=Object.fromEntries(["brand","model3d","scientific-space","maps-documents","historical","people-events","named-landmark","modern-generic"].map(key=>[key,1]));
  for(const providerId of ["fixture-seed","fixture-good","fixture-bad"])capabilities.mediaProviders.profiles[providerId]={...base,tierOrder};
  fs.writeFileSync(path.join(configDir,"provider_capabilities.json"),JSON.stringify(capabilities));
  const policy=JSON.parse(fs.readFileSync(path.join(configDir,"media_review_policy.json"),"utf8")),locks=JSON.parse(fs.readFileSync(path.join(configDir,"channel_target_locks.json"),"utf8"));
  const targetProfiles={"fixture-default":0,...(channelTargets.profiles||{})};
  for(const [channelId,minimumMovingFootageShare] of Object.entries(targetProfiles)){
    const values={minimumRealVisualShare:0,minimumMovingFootageShare,maximumDesignedShare:1,maximumGeneratedShare:1};
    policy.visualMixTargets.byChannel[channelId]=values;
    const targets=resolveVisualMixTargets(policy,{channel_id:channelId});locks.locks[channelId]={targetHash:`sha256:${digest(targets)}`,provenance:"W683 fixture"};
  }
  fs.writeFileSync(path.join(configDir,"media_review_policy.json"),JSON.stringify(policy));fs.writeFileSync(path.join(configDir,"channel_target_locks.json"),JSON.stringify(locks));
}

function seedArtifacts(root,context,requirements,{seedDecision="REJECT",seedMediaType="image",extraSeeds={}}={}){
  const candidateRows=[],queryRows=[],candidateRowsLedger=[],optionRows=[];
  for(const req of requirements){
    const candidateId=`seed-${req.beatId}`,variantId=`seed-query-${req.beatId}`,extraIds=Array.from({length:extraSeeds[req.beatId]||0},(_,index)=>`seed-${req.beatId}-x${index}`),row=queryRow(req.opportunityId,"fixture-seed",variantId,[candidateId,...extraIds],seedMediaType);
    candidateRows.push(...[candidateId,...extraIds].map(id=>candidate(id,"fixture-seed",seedMediaType,variantId)));queryRows.push(row.query);candidateRowsLedger.push(row.candidate);optionRows.push({runId,requirementId:req.opportunityId,options:[candidateId,...extraIds].map(id=>option(id,"fixture-seed",variantId,row.query.pageKey))});
  }
  const p03=set( "opportunities",requirements),p04=[
    ["candidates",set("candidates",candidateRows),"PipelineArtifactSetV1"],
    ["motion-options",set("motionOptions",optionRows),"PipelineArtifactSetV1"],
    ["query-ledger",set("queryLedger",queryRows),"PipelineArtifactSetV1"],
    ["candidate-ledger",set("candidateLedger",candidateRowsLedger),"PipelineArtifactSetV1"],
    ["source-materializations",{schemaVersion:"AssetMaterializationManifestV1",episodeId:episode,runId,assets:[]},"AssetMaterializationManifestV1"],
  ];
  writeReceipt(root,context,"P03",[addArtifact(root,context,"P03","opportunities",p03,"PipelineArtifactSetV1")]);
  writeReceipt(root,context,"P04",p04.map(([role,payload,schemaName])=>addArtifact(root,context,"P04",role,payload,schemaName)));
  void seedDecision;
}
const set=(kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind,items});

async function runFixture({requirements,seedMediaType="image",extraSeeds={},judgeDecision=()=>"REJECT",searchRowsFor,profileId="fixture-default",channelId="fixture-default",wallMs=60000,wallClock=null,checksOutage=false,pool=false,poolTransport=null,onDispatch=null}={}){
  const root=makeTestTempDir("p05-sourcing-loop-"),cap=fixtureCapability(profileId);
  try{
    installConfigs(root,{wallMs,pool,profiles:{[channelId]:channelId==="mix-floor"?0.8:channelId==="mix-met"?0:0}});
    cap.profile.channelId=channelId;cap.profile.channel_id=channelId;
    const context={root,episode,runId,jobId:"job-w683-fixture",stageId:"P05",paths:{receipts:path.join(root,"build/runtime/pipeline",episode,"receipts")},profile:cap.profile,channelProfile:cap.profile,capabilitySnapshot:cap.snapshot,
      policy:{productionLunaTransport:{policyHash:"fixture"}},services:{...(wallClock?{p05WallClock:wallClock}:{}),...(poolTransport?{p05PoolTransport:poolTransport}:{}),p05SearchPlan:async()=>({providers:{},queryRows:searchRowsFor(requirements)}),
        p05SearchDispatch:async({queries})=>{
          if(onDispatch)onDispatch(queries);
          // The real frontier refuses a repeated query identity (EP001 P05 2026-10-22): every dispatch carries each query once.
          const identities=queries.map(value=>{const query=value.queryVariant||value;return `${query.requirementId} ${query.providerId} ${query.canonicalKey}`;});
          assert.equal(new Set(identities).size,identities.length,"P05 dispatched a query identity twice");
          const queryLedger=[],candidateLedger=[],candidateRecords=[];
          // Every query also finds one shared asset: its record names the query that found it, so records differ per query
          // while the asset is the same (EP001 P05 2026-10-23 failed the stage on exactly this).
          for(const value of queries){const query=value.queryVariant||value,mediaType=value.resolvedRequest?.mediaType||"image",candidateId=`found-${query.requirementId.slice(-4)}-${query.variantId}`,sharedId=`shared-${query.providerId}-${mediaType}`;const row=queryRow(query.requirementId,query.providerId,query.variantId,[candidateId,sharedId],mediaType);
            const edge=id=>({...row.candidate,candidateIds:[id],edgeKey:`edge-v1-${hex(`${row.candidate.pageKey}:${id}`)}`});
            queryLedger.push(row.query);candidateLedger.push(edge(candidateId),edge(sharedId));candidateRecords.push(candidate(candidateId,query.providerId,mediaType,query.variantId),candidate(sharedId,query.providerId,mediaType,query.variantId));}
          return {queryLedger,candidateLedger,candidateRecords};
        },
        candidateChecks:async({candidate:current,requirement})=>{
          if(checksOutage)throw Object.assign(new Error("preview media download route is unavailable"),{code:"CAPABILITY_UNAVAILABLE"});
          const checkContext=buildCandidateCheckContext({requirement,rubric:{minimumScore:0,minimumCoverage:0}}),decision=judgeDecision({candidate:current,requirement});
          const check={schemaVersion:"CandidateCheckV1",candidateId:current.candidateId,candidateHash:digest(current),requirementId:requirement.opportunityId,requirementHash:digest(requirement),checkContextHash:checkContext.contextHash,
            checks:[{type:"technical",status:"PASS",reason:"fixture media passes",evidenceRef:{kind:"fixture",sha256:hex(`tech:${current.candidateId}`),source:"fixture"}}],luna:{score:95,coverage:1,matchedTerms:["subject"]},geminiObservationRef:null,geminiStatus:"UNKNOWN",opusAdjudicationReceipt:null,decision};
          const pair=buildPCheckedPair({candidate:current,requirement,check,checkContext,materialization:{sourceHash:hex(`bytes:${current.candidateId}`),probe:{status:"PASS",measured:{fileSha256:hex(`bytes:${current.candidateId}`)}}}});check.checkedPair=pair;
          if(wallClock?.afterReview)wallClock.afterReview({candidate:current,requirement});
          return {check,checkContext,materialization:null,checkedCandidate:current};
        }} };
    seedArtifacts(root,context,requirements,{seedMediaType,extraSeeds});
    const outputs=(await produceP05(context)).outputs,gate=validateP05({context,outputs,phase:"post"});
    const setSchema=JSON.parse(fs.readFileSync(path.join(repo,"build/schemas/PipelineArtifactSetV1.schema.json"),"utf8"));
    const setErrors=outputs.filter(row=>row.payload?.schemaVersion==="PipelineArtifactSetV1").map(row=>({role:row.role,kind:row.payload.kind,errors:validate(row.payload,setSchema)})).filter(row=>row.errors.length);
    assert.equal(gate.ok,true,`validateP05: ${gate.errors.join("; ")}; invalid sets: ${JSON.stringify(setErrors)}`);
    return {outputs,context,root};
  }finally{removeTempDirSafe(root);}
}

function planRows(requirements,{providerId="fixture-good",mediaTypes=["image"]}={}){
  return requirements.flatMap(req=>{
    const seed={queryVariant:{requirementId:req.opportunityId,providerId:"fixture-seed",variantId:`seed-query-${req.beatId}`,queryKind:"literal",query:`seed ${req.beatId}`},resolvedRequest:{mediaType:"image"}};
    return [seed,...mediaTypes.map(mediaType=>({queryVariant:{requirementId:req.opportunityId,providerId,variantId:`search-${mediaType}-${req.beatId}`,queryKind:"literal",query:`${mediaType} ${req.beatId}`},resolvedRequest:{mediaType}}))];
  });
}

const beats=[requirement(1),requirement(2),requirement(3)];
{
  const result=await runFixture({requirements:beats,searchRowsFor:rows=>planRows(rows),judgeDecision:({candidate})=>candidate.candidateId.startsWith("found-")?"ELIGIBLE_FOR_EDITORIAL_REVIEW":"REJECT"});
  const demand=result.outputs.find(row=>row.role==="demand").payload;
  assert.equal(demand.summary.met,3,"replenishment fills each off-topic P04 seed beat");assert.equal(demand.summary.unmet,0);
  assert.equal(result.outputs.find(row=>row.role==="query-ledger").payload.items.length,6,"the P05 query ledger retains P04 seeds and replenish pages");
  assert.equal(result.outputs.find(row=>row.role==="candidate-ledger").payload.items.filter(row=>!row.candidateIds.some(id=>id.startsWith("shared-"))).length,6,"the P05 candidate ledger retains P04 seeds and replenish pages");
  const checked=result.outputs.find(row=>row.role==="checks").payload.items;
  assert.equal(checked.filter(row=>row.candidateId.startsWith("found-")).length,3,"each beat stops after its accepted replenished candidate");
}

{
  const stats=new Map([["fixture-bad\0visual",{reviewed:4,accepted:0}],["fixture-good\0visual",{reviewed:4,accepted:4}]]),config={replenish:{priorAcceptRate:0.15,priorWeight:4,maxRoundsPerBeat:6,maxStepsPerRound:2}},stages=[
    {tier:1,page:1,queries:[{queryVariant:{requirementId:"r",providerId:"fixture-bad",variantId:"bad"}}]},
    {tier:1,page:1,queries:[{queryVariant:{requirementId:"r",providerId:"fixture-good",variantId:"good"}}]},
  ];
  assert(measuredAcceptRate(stats,"fixture-good","visual",{prior:0.15,weight:4})>measuredAcceptRate(stats,"fixture-bad","visual",{prior:0.15,weight:4}));
  const next=nextSearchSteps({order:["r"],stages,attempted:new Set(),stats,contentClassOf:()=>"visual",config});
  assert.equal(next[0].providerId,"fixture-good","four accepted reviews raise a provider above one with four rejections");
}

{
  const shared=[requirement(11,{place:"Hoover Dam"}),requirement(12,{place:" hoover dam "})];
  assert.equal(anchorOverlap(shared[0],shared[1]),true);
  const result=await runFixture({requirements:shared,searchRowsFor:rows=>planRows(rows,{mediaTypes:["image"]}),judgeDecision:({candidate,requirement:current})=>candidate.candidateId==="seed-beat-11"&&current.opportunityId===shared[0].opportunityId?"ELIGIBLE_FOR_EDITORIAL_REVIEW":candidate.candidateId==="seed-beat-12"?"REJECT":"ELIGIBLE_FOR_EDITORIAL_REVIEW"});
  const checks=result.outputs.find(row=>row.role==="checks").payload.items;
  assert(checks.some(row=>row.candidateId==="seed-beat-11"&&row.requirementId===shared[1].opportunityId),"the accepted anchored asset is checked on the other open beat");
  assert.equal(result.outputs.find(row=>row.role==="demand").payload.summary.unmet,0);
}

{
  const exhausted=[requirement(21)];
  const result=await runFixture({requirements:exhausted,searchRowsFor:rows=>planRows(rows,{providerId:"fixture-bad",mediaTypes:["image"]}),judgeDecision:()=>"REJECT"});
  const demand=result.outputs.find(row=>row.role==="demand").payload;
  assert.equal(demand.summary.unmet,1);assert.equal(demand.gaps[0].code,"P05_REQUIREMENT_GAP");assert.equal(demand.summary.reason,"options-exhausted");
}

{
  let now=0;const wallClock=()=>now;wallClock.afterReview=()=>{now=100;};
  const result=await runFixture({requirements:[requirement(31)],searchRowsFor:rows=>planRows(rows),judgeDecision:()=>"REJECT",wallMs:10,wallClock});
  assert.equal(result.outputs.find(row=>row.role==="demand").payload.summary.reason,"budget");
  assert.equal(result.outputs.find(row=>row.role==="query-ledger").payload.items.length,1,"expired P05 budget stops before replenish dispatch");
}

{
  const targetRequirements=[requirement(41),requirement(42),requirement(43)],plan=rows=>planRows(rows,{mediaTypes:["image","video"]});
  const high=await runFixture({requirements:targetRequirements,channelId:"mix-floor",profileId:"mix-floor",seedMediaType:"image",searchRowsFor:plan,
    judgeDecision:({candidate,requirement:current})=>current.opportunityId===targetRequirements[0].opportunityId?"REJECT":"ELIGIBLE_FOR_EDITORIAL_REVIEW"});
  const highQuery=high.outputs.find(row=>row.role==="query-ledger").payload.items.find(row=>row.queryVariantId.startsWith("search-"));
  assert.equal(highQuery.queryKind,"literal");
  assert(highQuery.queryVariantId.startsWith("search-video-"),"an unmet moving-footage floor puts video query steps first");
  const met=await runFixture({requirements:targetRequirements,channelId:"mix-met",profileId:"mix-met",seedMediaType:"image",searchRowsFor:plan,
    judgeDecision:({candidate,requirement:current})=>current.opportunityId===targetRequirements[0].opportunityId?"REJECT":"ELIGIBLE_FOR_EDITORIAL_REVIEW"});
  const metQuery=met.outputs.find(row=>row.role==="query-ledger").payload.items.find(row=>row.queryVariantId.startsWith("search-"));
  assert(metQuery.queryVariantId.startsWith("search-image-"),"when floors are met, replenish follows the plain tier order");
}

{
  // A beat whose queue runs dry is replenished at once, not after every other beat's queue is exhausted (W679 design).
  const starvedFirst=[requirement(51),requirement(52)],reviewed=[];
  await runFixture({requirements:starvedFirst,extraSeeds:{"beat-52":4},searchRowsFor:rows=>planRows(rows),judgeDecision:({candidate,requirement:current})=>{reviewed.push(`${current.beatId}:${candidate.candidateId}`);return candidate.candidateId.startsWith("found-")&&current.beatId==="beat-51"?"ELIGIBLE_FOR_EDITORIAL_REVIEW":"REJECT";}});
  const firstFound=reviewed.findIndex(row=>row.startsWith("beat-51:found-")),lastSeed52=reviewed.findLastIndex(row=>row.startsWith("beat-52:seed-"));
  assert(firstFound>=0&&firstFound<lastSeed52,`the starved beat is replenished before the other beat's seed queue is exhausted: ${reviewed.join(", ")}`);
}

// A capability outage fails the stage typed instead of completing with an empty pool (EP001 P05 2026-10-23: met 3 of 379).
await assert.rejects(runFixture({requirements:[requirement(1),requirement(2),requirement(3)],extraSeeds:{"beat-1":3,"beat-2":3,"beat-3":3},searchRowsFor:rows=>planRows(rows),checksOutage:true}),
  error=>error.code==="CAPABILITY_UNAVAILABLE"&&/P05 capability outage/.test(error.message));
// W740: replenishment is breadth-first - page 1 of every planned provider (best-ranked first) before any provider's page 2.
{
  const {nextSearchSteps}=await import("./lib/p05_replenish.mjs");
  const q=(providerId,variantId)=>({queryVariant:{requirementId:"beat-x",providerId,variantId}});
  const stages=[];
  for(const [providerId,tier] of [["dpla",1],["internet-archive",2],["wikimedia",3],["nara",4]])for(let page=1;page<=3;page++)stages.push({tier,providerId,page,variantIndex:0,queries:[q(providerId,providerId+"-v")]});
  const config={replenish:{maxRoundsPerBeat:10,maxStepsPerRound:2,priorAcceptRate:0.15,priorWeight:4}};
  const attempted=new Set();attempted.seedCounts=new Map();attempted.roundCounts=new Map();
  const picks=[];
  for(let round=0;round<2;round++){const steps=nextSearchSteps({order:["beat-x"],stages,attempted,config});for(const step of steps){attempted.add([step.requirementId,step.providerId,step.queryVariantId,step.page].join(" "));picks.push(step.providerId+":"+step.page);}attempted.roundCounts.set("beat-x",round+1);}
  assert.deepEqual(picks,["dpla:1","internet-archive:1","wikimedia:1","nara:1"],"every provider's first page is searched before any second page");
  const p05=JSON.parse(fs.readFileSync(path.resolve("build/config/p05_demand.json"),"utf8"));
  assert.equal(p05.replenish.maxRoundsPerBeat,10,"W740: 10 rounds x 2 steps reach page 1 of a beat's 9-10 planned providers");
}
// W741: provider-first breadth - variant 0 page 1 of every planned provider before any provider's variant 1, and a beat
// with more providers than the configured rounds reach still gets page 1 of all of them.
{
  const {nextSearchSteps}=await import("./lib/p05_replenish.mjs");
  const providers=Array.from({length:14},(_,i)=>`p${String(i).padStart(2,"0")}`);
  const stages=[];
  for(const [i,providerId] of providers.entries())for(let variantIndex=0;variantIndex<3;variantIndex++)stages.push({tier:i<3?1:i<9?2:Number.MAX_SAFE_INTEGER,providerId,page:1,variantIndex,queries:[{queryVariant:{requirementId:"beat-y",providerId,variantId:`${providerId}-v${variantIndex}`}}]});
  const config={replenish:{maxRoundsPerBeat:2,maxStepsPerRound:2,priorAcceptRate:0.15,priorWeight:4}};
  const attempted=new Set();attempted.seedCounts=new Map();attempted.roundCounts=new Map();
  const picks=[];
  for(let round=0;round<9;round++){const steps=nextSearchSteps({order:["beat-y"],stages,attempted,config});attempted.roundCounts.set("beat-y",round+1);for(const step of steps){attempted.add([step.requirementId,step.providerId,step.queryVariantId,step.page].join("\0"));picks.push(step.queryVariantId);}}
  assert.deepEqual(picks.slice(0,14).map(id=>id.split("-")[0]).sort(),providers,"the first 14 steps ask every planned provider once");
  assert.ok(picks.slice(0,14).every(id=>id.endsWith("-v0")),"no second variant before every provider's first");
  assert.equal(picks.length,18,"rounds = max(config 2, ceil(14 providers / 2 steps) + 2) = 9 rounds x 2 steps");
}
console.log("P05 sourcing loop tests passed");
// W741: provider coverage contract - planned vs asked per open beat; an unasked planned provider is reported, and a missing plan
// is unknown coverage (never silently complete).
{
  const {providerCoverage,coverageLine}=await import("./lib/p05_replenish.mjs");
  const q=(requirementId,providerId)=>({queryVariant:{requirementId,providerId,variantId:`${providerId}-v`}});
  const stages=[{tier:1,providerId:"dpla",page:1,variantIndex:0,queries:[q("beat-a","dpla"),q("beat-b","dpla")]},{tier:2,providerId:"wikimedia",page:1,variantIndex:0,queries:[q("beat-a","wikimedia")]},{tier:9,providerId:"web-discovery",page:2,variantIndex:0,queries:[q("beat-a","web-discovery")]}];
  const attempted=new Set([["beat-a","dpla","dpla-v",1],["beat-b","dpla","dpla-v",1],["met-beat","nara","nara-v",1]].map(row=>row.join("\0")));
  const cov=providerCoverage({requirementIds:["beat-a","beat-b"],stages,attempted});
  assert.equal(cov.status,"planned");assert.equal(cov.planned,4);assert.equal(cov.asked,2);
  assert.deepEqual(cov.rows.find(row=>row.requirementId==="beat-a").unasked,["web-discovery","wikimedia"]);
  assert.deepEqual(cov.rows.find(row=>row.requirementId==="beat-b").unasked,[]);
  assert.deepEqual(cov.byProvider,{dpla:{planned:2,asked:2},wikimedia:{planned:1,asked:0},"web-discovery":{planned:1,asked:0}});
  assert.match(coverageLine(cov),/^P05_COVERAGE asked=2\/4 openBeats=2 incompleteBeats=1 providers=dpla:2\/2,web-discovery:0\/1,wikimedia:0\/1$/);
  const unknown=providerCoverage({requirementIds:["beat-a"],stages:null,attempted});
  assert.equal(unknown.status,"plan-unavailable");assert.equal(unknown.rows[0].unasked,null);
  const source=fs.readFileSync(path.resolve("build/tools/p05_checks.mjs"),"utf8");
  assert.ok(source.includes('if(gap.reason==="options-exhausted"&&(!Array.isArray(row?.unasked)||row.unasked.length))gap.reason="coverage-incomplete";'),"P05 never reports options-exhausted for a beat with unasked planned providers");
  assert.ok(source.includes("console.log(coverageLine(providerCov));"),"P05 prints its coverage line");
}
console.log("P05 W741 coverage tests passed");
// W742 pool-first: a beat is placed from the WHOLE bin (here another beat's seed), the judge verifies the placement, and a provider
// request another beat already sent is not sent again.
{
  const {P05_PLACEMENT_TASK}=await import("./lib/p05_pool.mjs");
  const beatsPool=[requirement(21,{place:"Black Canyon"}),requirement(22,{place:"Lake Mead"})];
  const calls=[];
  const poolTransport=async(task,input)=>{
    calls.push(task);assert.equal(task,P05_PLACEMENT_TASK,"no preview, so no asset-log call");
    const body=JSON.parse(input.userText.split("\n")[0]),pick=body.assets.find(row=>String(row.name||"").includes("seed beat 21"));
    assert.ok(pick,"the other beat's seed is in the bin the editor pass sees");
    return {text:JSON.stringify({placements:body.beats.map(row=>({beat:row.beat,assets:[pick.asset]}))})};
  };
  const result=await runFixture({requirements:beatsPool,pool:true,poolTransport,searchRowsFor:rows=>planRows(rows),
    judgeDecision:({candidate,requirement:current})=>candidate.candidateId==="seed-beat-21"&&current.opportunityId===beatsPool[1].opportunityId?"ELIGIBLE_FOR_EDITORIAL_REVIEW":"REJECT"});
  const checks=result.outputs.find(row=>row.role==="checks").payload.items;
  assert.ok(calls.length>=1,"the editor pass ran");
  assert.ok(checks.some(row=>row.candidateId==="seed-beat-21"&&row.requirementId===beatsPool[1].opportunityId&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"),"the placed bin asset is verified and accepted for the beat whose own search never found it");
  const demand=result.outputs.find(row=>row.role==="demand").payload;
  assert.equal(demand.requirements.find(row=>row.requirementId===beatsPool[1].opportunityId).met,true);
}
{
  const beatsSame=[requirement(31,{place:"Hoover Dam"}),requirement(32,{place:"Hoover Dam"})];
  const sent=[];
  const sameRows=rows=>rows.flatMap(req=>[{queryVariant:{requirementId:req.opportunityId,providerId:"fixture-seed",variantId:`seed-query-${req.beatId}`,queryKind:"literal",query:`seed ${req.beatId}`},resolvedRequest:{mediaType:"image"}},
    {queryVariant:{requirementId:req.opportunityId,providerId:"fixture-good",variantId:`search-image-${req.beatId}`,queryKind:"literal",query:"image hoover dam"},resolvedRequest:{mediaType:"image",nativeQuery:{providerId:"fixture-good",query:"hoover dam",params:{q:"hoover dam"}}}}]);
  await runFixture({requirements:beatsSame,pool:true,poolTransport:async(task,input)=>({text:JSON.stringify({placements:[]})}),searchRowsFor:sameRows,judgeDecision:()=>"REJECT",
    onDispatch:queries=>{for(const value of queries){const query=value.queryVariant||value;if(query.providerId==="fixture-good")sent.push(query.requirementId);}}});
  assert.equal(sent.length,1,"the identical provider request is sent once for the two beats, not once per beat");
}
console.log("P05 W742 pool tests passed");
