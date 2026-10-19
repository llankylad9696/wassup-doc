#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {runDiscoveryFrontier as replayPages} from "./lib/provider_frontier.mjs";
import {loadProviderContract,buildQueryVariant} from "./lib/provider_contracts.mjs";
import {demandSnapshot,assertDemandHandoffEdges} from "./lib/p04_demand.mjs";
import {checkpointPair} from "./p05_checks.mjs";
import {P05_PAIR_IMPLEMENTATION_FILES,p05PairImplementationHash,implementationHash,pairIdentity} from "./lib/p05_pair.mjs";
import {selectP05Wave,createP05RelevanceCoordinator} from "./lib/p05_demand.mjs";
import {openStageRetryStore,reuseOrCreateWorkUnit,stageInputIdentity} from "./lib/stage_retry_store.mjs";
import {completePStage,recordPStageReuseBoundary} from "./lib/p_stage_runtime.mjs";
import {writeStageWallclockReview} from "./lib/stage_wallclock_review.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const policy=JSON.parse(fs.readFileSync(path.join(root,"build/config/perf_invariants.json"),"utf8"));
const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/perf/replay.json",import.meta.url),"utf8"));
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const copyConfig=(temp,names)=>{fs.mkdirSync(path.join(temp,"build/config"),{recursive:true});for(const name of names)fs.copyFileSync(path.join(root,"build/config",name),path.join(temp,"build/config",name));};
const outcome=new Map();
function measure(id,counter){assert(Number.isSafeInteger(counter)&&counter>=0,`${id} must return a nonnegative integer work counter`);outcome.set(id,counter);}

async function p04Rerun(){
  const temp=makeTestTempDir("perf-p04-budget-");
  try{
    copyConfig(temp,["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"]);
    const durationPath=path.join(temp,"build/config/duration_budgets.json"),duration=JSON.parse(fs.readFileSync(durationPath,"utf8"));duration.stages.P04.budgetMs=5;fs.writeFileSync(durationPath,JSON.stringify(duration));
    fs.writeFileSync(path.join(temp,"build/config/p04_demand.json"),JSON.stringify({schemaVersion:"P04DemandV1",defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:0,maxPagesPerQuery:1,expectedAcceptsPerSlot:1,providerPriorWeight:10,seedCandidatesPerSlot:3,seedBasis:"W679 beat-by-beat sourcing architecture: P04 supplies seed candidates; P05 reviews and replenishes each beat."}));
    const contract=loadProviderContract(root,"fixture-local"),requirements=[{opportunityId:"alpha",mediaType:"image",contentClass:"modern-generic"}],queries=["one","two"].map(query=>buildQueryVariant({contract,query,requirementId:"alpha"}));
    let tick=0,calls=0;const provider={adapterFingerprint:hash("perf-adapter"),corpusFingerprint:hash("perf-corpus"),searchPage:async()=>{calls++;tick+=5;return {rawResponseHash:hash(`page-${calls}`),page:{nextCursor:null,rawResponseHash:hash(`page-${calls}`)},candidates:[]};}};
    const options={root:temp,runId:`run-v1-${hash("perf-rerun")}`,reuseIdentity:hash("perf-reuse"),requirements,queries,providers:{"fixture-local":provider},wallClock:()=>tick};
    const first=await runDiscoveryFrontier(options);assert.equal(first.demand.budgetSpentMs,5,"fixture spends the complete budget");
    const before=calls,second=await runDiscoveryFrontier(options);assert.equal(second.demand.priorSpentMs,5,"replay uses persisted budget");
    measure("p04-rerun-same-run",calls-before);
  }finally{removeTempDirSafe(temp);}
}

function candidate(id,variantId,contractHash){const h=hash(id);return {schemaVersion:"2.0.0",candidateId:id,providerId:"fixture-local",providerItemId:id,mediaType:"image",sourceUrl:`https://example.test/${id}`,directUrl:`https://example.test/${id}.jpg`,thumbnailUrl:null,rights:{status:"KNOWN",license:"cc0",statement:"fixture",evidenceUri:"https://example.test/rights"},technical:{mimeType:"image/jpeg",codec:null,bytes:100,width:100,height:100,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["fixture"],matchedTerms:[],coverage:0,score:0,warning:true},contentHash:null,requestHash:h,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"ABSENT"},provenance:{contractHash,requestHash:h,rawRecordHash:h,queryVariantId:variantId,retrievedAt:"2026-10-14T00:00:00.000Z"},transferRecipe:{providerId:"fixture-local",providerItemId:id,recordUri:`https://example.test/${id}`,adapterHash:hash("perf-adapter"),contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}}};}

async function p04Pages(){
  const temp=makeTestTempDir("perf-p04-pages-");
  try{
    copyConfig(temp,["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"]);
    const contract=loadProviderContract(root,"fixture-local"),contractHash=hash(JSON.stringify(contract));
    const requirements=fixture.requirements.map(opportunityId=>({opportunityId,mediaType:"image",contentClass:"modern-generic",shotSlots:3}));
    const queries=requirements.map(row=>buildQueryVariant({contract,query:"shared fixture search",requirementId:row.opportunityId}));
    let calls=0;const provider={adapterFingerprint:hash("perf-adapter"),corpusFingerprint:hash("perf-corpus"),searchPage:async()=>{calls++;return {rawResponseHash:hash("shared-page"),page:{nextCursor:null,rawResponseHash:hash("shared-page")},candidates:fixture.candidateIds.map(id=>({providerItemId:id,mediaType:"image",sourceUrl:`https://example.test/${id}`,directUrl:`https://example.test/${id}.jpg`,mimeType:"image/jpeg",rightsEvidence:"cc0",fetchedAt:"2026-10-14T00:00:00.000Z",candidateV2:candidate(id,queries[0].variantId,contractHash)}))};}};
    const normalizer=fs.readFileSync(path.join(root,"build/tools/lib/candidate_normalizer.mjs"),"utf8");
    const base={root:temp,runId:`run-v1-${hash("perf-edges")}`,reuseIdentity:hash("perf-page-semantics"),normalizerFingerprint:hash(normalizer),requirements,queries,providers:{"fixture-local":provider},pagesPerQuery:1};
    const first=await replayPages(base);
    const config={defaultAcceptRate:1,minimumHistoricalAcceptRate:1,spareCandidates:0,seedCandidatesPerSlot:1},memory={decisions:[]};
    const snapshot=demandSnapshot(requirements,first,memory,config);
    const persisted=assertDemandHandoffEdges({requirements,snapshot,frontier:first,memory,config});
    measure("p04-handoff-edges",persisted.reduce((sum,row)=>sum+Math.abs(row.have-row.need),0));
    const before=calls;await replayPages({...base,normalizerFingerprint:hash(`${normalizer}\n// fixture-only normalizer revision`)});
    measure("p04-normalizer-change",calls-before);
  }finally{removeTempDirSafe(temp);}
}

async function p05Counters(){
  const temp=makeTestTempDir("perf-p05-");
  try{
    const runId=`run-v1-${hash("perf-p05")}`,requirement={opportunityId:"alpha",relevanceRubric:{minimumScore:50,minimumCoverage:0.5}},candidate={candidateId:"asset-a"};
    let checks=0,models=0;const context={root:temp,episode:fixture.episode,runId,stageId:"P05",policy:{productionLunaTransport:{policyHash:"fixture"}},capabilitySnapshot:null,services:{candidateChecks:async()=>{checks++;models++;return {check:{decision:"REJECT"},checkContext:{requirement},materialization:null,checkedCandidate:candidate};}}};
    const pair={candidate,requirement};await checkpointPair(context,pair,null);const beforeChecks=checks,beforeModels=models;await checkpointPair(context,pair,null);
    assert.deepEqual(P05_PAIR_IMPLEMENTATION_FILES,["lib/p05_pair.mjs","lib/p_media_adapters.mjs","lib/candidate_checks.mjs","lib/p05_moment_index.mjs","../config/p05_moment_index.json"]);
    // W602: judge transport edits do not change the pair hash; the judge's semantics digest is bound instead.
    const judgeSource=fs.readFileSync(path.join(root,"build/tools/lib/p05_claude_judge.mjs"),"utf8");
    const readAfterTransportEdit=url=>path.resolve(fileURLToPath(url))===path.join(root,"build/tools/lib/p05_claude_judge.mjs")?judgeSource.replace("P05_JUDGE_THINKING_TOKENS=3000","P05_JUDGE_THINKING_TOKENS=3500"):fs.readFileSync(url);
    assert.equal(p05PairImplementationHash(readAfterTransportEdit),implementationHash,"a judge transport/budget edit does not change the pair implementation hash");
    assert.ok(!P05_PAIR_IMPLEMENTATION_FILES.includes("p05_checks.mjs"));
    const orchestration=fs.readFileSync(path.join(root,"build/tools/p05_checks.mjs"),"utf8");
    const editedOrchestration=orchestration.replace("export const p05DispatchAllowed=","// fixture orchestration edit\nexport const p05DispatchAllowed=");
    assert.notEqual(editedOrchestration,orchestration,"fixture changes the orchestration source");
    const readAfterEdit=url=>path.resolve(fileURLToPath(url))===path.join(root,"build/tools/p05_checks.mjs")?editedOrchestration:fs.readFileSync(url);
    assert.equal(p05PairImplementationHash(readAfterEdit),implementationHash,"orchestration edits do not change the pair implementation hash");
    const identity=pairIdentity(context,pair,null);
    assert.equal(pairIdentity(context,pair,null),identity,"an orchestration-only edit does not change the fixture pair identity");
    measure("p05-rerun",checks-beforeChecks+models-beforeModels);
    const failed=await checkpointPair({...context,services:{candidateChecks:async()=>{throw new TypeError("fetch failed");}}},{candidate:{candidateId:"asset-transport"},requirement},null);
    measure("p05-transport",Math.abs(Number(failed.status==="DEFERRED"&&failed.cause?.code==="TRANSPORT_FAILURE")-1));
    const config={defaultAcceptRate:1,minimumHistoricalAcceptRate:1,spareAccepted:0,maxWaveOptionsPerRequirement:2},demand={opportunityId:"met",shotSlots:1,mediaType:"image"};
    const done={candidate:{candidateId:"done",mediaType:"image"},requirement:demand,dispatched:true};
    const extra={candidate:{candidateId:"extra",mediaType:"image"},requirement:demand,dispatched:false};
    const finished=new Map([["met",[{pair:done,unit:{status:"COMPLETE",reviewed:{check:{decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checkedPair:{sourceContentSha256:"done"}}}}}]]]);
    measure("p05-demand-stop",selectP05Wave({requirements:[demand],queues:new Map([["met",[done,extra]]]),finished,config}).length);
    const reqs=[{opportunityId:"wave-a"},{opportunityId:"wave-b"}],wave=reqs.flatMap(requirement=>["one","two","three"].map(id=>({candidate:{candidateId:`${requirement.opportunityId}-${id}`},requirement})));
    let calls=0;const coordinator=createP05RelevanceCoordinator(wave,{config:{maxCandidatesPerJudgeCall:3},judge:async rows=>(calls++,rows),dispatch:run=>run()});
    await Promise.all(wave.map(pair=>coordinator.judge({candidate:pair.candidate,requirement:pair.requirement})));
    measure("p05-relevance-calls-per-wave",Math.abs(calls-reqs.length));
  }finally{removeTempDirSafe(temp);}
}

async function stageReuse(){
  const temp=makeTestTempDir("perf-stage-reuse-");
  try{
    const store=openStageRetryStore({root:temp}),inputHashes={fixture:`sha256:${hash("frozen-input")}`},inputIdentityHash=stageInputIdentity(inputHashes);let produced=0;
    const units=fixture.earlyStages.map(stage=>({workUnitId:`${stage}:fixture-artifact`,artifact:{relativePath:`build/runtime/perf/${stage}.json`},dependencyIdentities:{previousStage:stage==="P00"?null:"frozen-content"}}));
    for(let pass=0;pass<2;pass++)for(const unit of units)await reuseOrCreateWorkUnit({store,...unit,inputHashes,inputIdentityHash,produce:async()=>{produced++;return {bytes:JSON.stringify({stage:unit.workUnitId,fixture:"frozen"}),artifact:unit.artifact};}});
    let stageProduces=0,prior=null;const receiptDir=path.join(temp,`build/runtime/pipeline/${fixture.episode}/receipts`),sha=bytes=>`sha256:${hash(bytes)}`;
    for(const stageId of fixture.earlyStages){
      const code=path.join(temp,"build/tools",`${stageId.toLowerCase()}_fixture.mjs`);fs.mkdirSync(path.dirname(code),{recursive:true});fs.writeFileSync(code,"fixture implementation\n");
      const roles=stageId==="P00"?["run-config","policy","capability-snapshot","retained-boundary","input-set"]:["stage-artifact"];
      const outputs=roles.map(role=>{const relative=`build/runtime/pipeline/${fixture.episode}/runs/fixture/${stageId}-${role}.json`,bytes=`${JSON.stringify({stageId,role,meaning:"frozen"})}\n`,file=path.join(temp,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);fs.writeFileSync(`${file}.manifest.json`,"manifest");return {role,path:relative,sha256:sha(bytes),payloadSchema:"FixtureV1",manifestPath:`${relative}.manifest.json`,manifestHash:sha("manifest")};});
      const receipt={episodeId:fixture.episode,jobId:"fixture-job",runId:"run-fixture",stageId,stageRunId:`${stageId}-first`,completedAt:"2026-10-14T00:00:00.000Z",inputHashes,dependencies:prior?[{contentIdentity:sha("frozen-upstream")}]:[],outputs};
      fs.mkdirSync(receiptDir,{recursive:true});fs.writeFileSync(path.join(receiptDir,`${stageId}.json`),JSON.stringify(receipt));recordPStageReuseBoundary({root:temp,receipt,previousReceipt:prior});prior=receipt;
    }
    for(const stageId of fixture.earlyStages){
      const context={root:temp,episode:fixture.episode,jobId:"fixture-job",runId:"run-fixture",stageId,runConfig:{inputHashes},paths:{receipts:receiptDir}};
      const result=await completePStage({context,produce:async()=>{stageProduces++;return {outputs:[]};},commit:async()=>{throw new Error("unchanged stage must not commit");},validateReceipt:async()=>({ok:true,errors:[]})});
      assert.equal(result.reused,true,`${stageId} reuses its receipt`);
    }
    measure("stage-reuse",produced-units.length+stageProduces);
  }finally{removeTempDirSafe(temp);}
}

function wallclockRepair(){
  const temp=makeTestTempDir("perf-wallclock-repair-");
  try{
    copyConfig(temp,["duration_budgets.json"]);
    const record=writeStageWallclockReview({root:temp,episode:fixture.episode,stage:"P04",runId:"perf-over-target",status:"completed",startedAt:"2026-10-14T00:00:00.000Z",endedAt:"2026-10-14T02:00:00.000Z",profile:{path:null,status:"missing",summary:{samples:0,topSelf:[],topInclusive:[]}}});
    assert.equal(record.verdict,"OVER_TARGET");
    const item=JSON.parse(fs.readFileSync(path.join(temp,record.workItemPath),"utf8"));
    assert.equal(item.repairType,"STAGE_OVER_TARGET","production over-target review queues a typed repair item");
    assert.equal(item.latestReview,record.reviewPath);
  }finally{removeTempDirSafe(temp);}
}

assert.equal(policy.schemaVersion,"PerfInvariantsV1");assert.equal(fixture.schemaVersion,"PerfReplayV1");
await p04Rerun();await p04Pages();await p05Counters();await stageReuse();wallclockRepair();
assert.deepEqual(new Set(outcome.keys()),new Set(policy.invariants.map(row=>row.id)),"every registered invariant has a measured replay counter");
assert.equal(policy.invariants.length,outcome.size,"performance invariant ids are unique and none are omitted");
const mutation=process.argv.find(arg=>arg.startsWith("--mutate="))?.slice(9)||null;
assert(!mutation||outcome.has(mutation),"mutation proof names a registered invariant");
let failures=0;for(const row of policy.invariants){assert.equal(row.ceiling,0,"W563 work ceilings are locked at zero");assert(!Object.hasOwn(row,"pendingOrder"),"no speed invariant may be deferred (W561 landed 2026-10-14)");const value=outcome.get(row.id)+Number(mutation===row.id),passed=value<=row.ceiling;if(!passed&&!row.pendingOrder)failures++;console.log(`PERF_INVARIANT ${row.id} ${passed?"PASS":row.pendingOrder?"PENDING W561":"FAIL"} ${row.counter}=${value} ceiling=${row.ceiling}`);}
assert.equal(failures,0,`${failures} gating performance invariants exceeded their ceiling`);
