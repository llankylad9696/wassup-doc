import assert from "node:assert/strict";
import {createP05Limiter,createP05RelevanceCoordinator,createP05CandidateGate} from "./lib/p05_demand.mjs";
import {checkpointPair} from "./p05_checks.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {indexVideoScenesConcurrent} from "./lib/p05_moment_index.mjs";

const config={maxCandidatesPerJudgeCall:3,downloadHostConcurrency:{default:4},modelRouteConcurrency:{"p05-relevance":4,"media-triage-visual":4}};
const requirements=[{opportunityId:"alpha"},{opportunityId:"beta"},{opportunityId:"gamma"}];
const wave=requirements.flatMap(requirement=>["one","two","three"].map(suffix=>({requirement,candidate:{candidateId:`${requirement.opportunityId}-${suffix}`}})));
const limit=createP05Limiter(config,{mode:"relevance",accountCount:requirements.length});
let calls=0,active=0,peak=0;
const judge=async rows=>{const callId=++calls;active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,10));active--;const receipt={requestId:`call-${callId}`};return rows.map(row=>({candidateId:row.candidate.candidateId,requirementId:row.requirement.opportunityId,receipt}));};
const coordinator=createP05RelevanceCoordinator(wave,{config,judge,dispatch:run=>limit(null,run),contextCeilingTokens:131072,maxOutputTokens:1500});
const results=await Promise.all(wave.map(pair=>coordinator.judge({candidate:pair.candidate,requirement:pair.requirement})));
assert.equal(calls,requirements.length,"one Luna call judges every candidate in each requirement's wave");
assert.equal(peak,requirements.length,"configured account count permits all accounts concurrently");
assert.deepEqual(results.map(row=>row.candidateId),wave.map(row=>row.candidate.candidateId));
for(const id of requirements.map(row=>row.opportunityId)){const receipts=results.filter(row=>row.requirementId===id).map(row=>row.receipt);assert(receipts.every(row=>row===receipts[0]),"batch pairs share one authenticated call envelope");}
const one=wave.slice(0,3),short=createP05RelevanceCoordinator(one,{config,judge,dispatch:run=>run(),contextCeilingTokens:131072,maxOutputTokens:1500});
const pending=short.judge({candidate:one[0].candidate,requirement:one[0].requirement});short.complete(one[1]);short.complete(one[2]);assert.equal((await pending).candidateId,one[0].candidate.candidateId,"cached or rights-blocked pairs do not strand the batch");
const splitConfig={...config,maxCandidatesPerJudgeCall:2};let chunks=0;const split=createP05RelevanceCoordinator(one,{config:splitConfig,judge:async rows=>(chunks++,rows),dispatch:run=>run()});await Promise.all(one.map(pair=>split.judge({candidate:pair.candidate,requirement:pair.requirement})));assert.equal(chunks,2,"configured per-call cap splits larger requirements");
const scattered=Array.from({length:10},(_,i)=>({requirement:{opportunityId:`beat-${i}`},candidate:{candidateId:`shot-${i}`}}));const sizes=[];
const packed=createP05RelevanceCoordinator(scattered,{config:{...config,maxCandidatesPerJudgeCall:6,judgeBatchWaitMs:250},judge:async rows=>{sizes.push(rows.length);return rows;},dispatch:run=>run()});
await Promise.all(scattered.map(async(pair,i)=>{await new Promise(resolve=>setTimeout(resolve,i*12));return packed.judge({candidate:pair.candidate,requirement:pair.requirement});}));
assert(sizes[0]>=5,"realistic staggered single-candidate requirements fill at least five of six batch slots");
assert.equal(sizes.reduce((a,b)=>a+b,0),10,"cross-requirement packing retains the full verdict census");
const gate=createP05CandidateGate();let inside=0,overlap=false;await Promise.all([1,2,3].map(()=>gate({candidateId:"same"},async()=>{inside++;overlap||=inside>1;await new Promise(resolve=>setTimeout(resolve,2));inside--;})));assert.equal(overlap,false,"shared candidate materialization remains serialized");
const root=makeTestTempDir("p05-batch-cache-");try{
  let checks=0;const requirement={opportunityId:"cache",relevanceRubric:{minimumScore:60,minimumCoverage:0.5}},sharedReceipt={requestId:"shared-call"};
  const context={root,episode:"EP901",runId:"run-v1-"+"a".repeat(64),stageId:"P05",policy:{productionLunaTransport:{policyHash:"fixture"}},capabilitySnapshot:null,services:{candidateChecks:async({candidate})=>{checks++;return {check:{candidateId:candidate.candidateId,decision:"REJECT"},checkContext:{requirement},materialization:null,checkedCandidate:candidate,relevanceReceipt:{candidateHash:candidate.candidateId,requirementHash:"fixture",envelope:sharedReceipt}};}}};
  const pairs=[{candidate:{candidateId:"cache-one"},requirement},{candidate:{candidateId:"cache-two"},requirement}];
  await Promise.all(pairs.map(pair=>checkpointPair(context,pair,null)));
  const reused=await checkpointPair({...context,services:{candidateChecks:async()=>{throw new Error("reused pair must not be judged again");}}},pairs[0],null);
  assert.equal(checks,2);assert.equal(reused.reused,true,"one pair remains reusable alone after sharing a call");
}finally{removeTempDirSafe(root);}
const fixture=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd()});try{
  const context=fixture.context,requirement={opportunityId:"bound",purpose:"show the dam"},rubric={minimumScore:60,minimumCoverage:0.5};
  context.services.p05RelevanceBatchTransport=async({evidence})=>{const text=JSON.stringify({verdicts:evidence.candidates.map((row,index)=>({candidateHash:row.candidateHash,requirementHash:row.requirementHash,score:70+index,coverage:0.8,matchedTerms:["dam"],queryTerms:["dam"],warning:false}))});return {text,authoredBy:{model:"gpt-6-luna"},routeEvidence:makeLunaReceipt({context,taskName:"p05-relevance",text})};};
  const service=createProductionMediaServices({context});
  const verdicts=await service.p05RelevanceBatch([{candidate:{candidateId:"dam-a"},requirement,rubric},{candidate:{candidateId:"dam-b"},requirement,rubric}]);
  assert.deepEqual(verdicts.map(row=>row.value.score),[70,71]);
  assert.equal(verdicts[0].relevanceReceipt.envelope,verdicts[1].relevanceReceipt.envelope,"per-pair receipts bind the same authenticated call");
  assert.notEqual(verdicts[0].relevanceReceipt.candidateHash,verdicts[1].relevanceReceipt.candidateHash,"each verdict retains its own candidate binding");
  const invalid={...context,services:{...context.services,p05RelevanceBatchTransport:async({evidence})=>{const text=JSON.stringify({verdicts:evidence.candidates.map(row=>({candidateHash:evidence.candidates[0].candidateHash,requirementHash:row.requirementHash,score:70,coverage:0.8,matchedTerms:[],queryTerms:[],warning:false}))});return {text,routeEvidence:makeLunaReceipt({context,taskName:"p05-relevance",text})};}}};
  await assert.rejects(createProductionMediaServices({context:invalid}).p05RelevanceBatch([{candidate:{candidateId:"dam-a"},requirement,rubric},{candidate:{candidateId:"dam-b"},requirement,rubric}]),error=>error.code==="SCHEMA_MISMATCH","a shared call cannot reuse one candidate verdict for another");
  // Structured context: the batch contract carries the shared assessment schema (schemaVersion included), a schema-filled
  // verdict validates, and a malformed one leaves only that pair UNKNOWN instead of failing the stage (EP001 2026-10-14).
  const protectedContext={mode:"structured",exactQuery:null,entities:["Hoover Dam"],places:["Nevada"],eras:[],exclusions:[]};
  const structuredRequirement={opportunityId:"structured",purpose:"show the dam",protectedContext};
  let seenContract=null;
  const structured={...context,services:{...context.services,p05RelevanceBatchTransport:async({evidence,responseJsonSchema})=>{seenContract=responseJsonSchema;const item=responseJsonSchema.properties.verdicts.items.properties.protectedContextAssessment.properties;
    const text=JSON.stringify({verdicts:evidence.candidates.map((row,index)=>({candidateHash:row.candidateHash,requirementHash:row.requirementHash,score:80,coverage:0.9,matchedTerms:["dam"],queryTerms:["dam"],warning:false,protectedContextAssessment:index===0?{schemaVersion:item.schemaVersion.const,candidateHash:row.candidateHash,requirementHash:item.requirementHash.const,protectedContextHash:item.protectedContextHash.const,entities:[{term:"Hoover Dam",verdict:"SATISFIED",evidence:"dam face"}],places:[{term:"Nevada",verdict:"SATISFIED",evidence:"canyon"}],eras:[],exclusions:[]}:{candidateHash:row.candidateHash}}))});
    return {text,routeEvidence:makeLunaReceipt({context,taskName:"p05-relevance",text})};}}};
  const mixed=await createProductionMediaServices({context:structured}).p05RelevanceBatch([{candidate:{candidateId:"dam-a"},requirement:structuredRequirement,rubric},{candidate:{candidateId:"dam-b"},requirement:structuredRequirement,rubric}]);
  assert(seenContract.properties.verdicts.items.required.includes("protectedContextAssessment"),"structured batches require the assessment object");
  assert.deepEqual(mixed.map(row=>row.status),["VALUE","UNKNOWN"],"a valid assessment is a value; a malformed one is a typed UNKNOWN for that pair only");
  assert.equal(mixed[0].value.protectedContextAssessment.schemaVersion,"PProtectedContextAssessmentV1");
}finally{fixture.cleanup();}
await assert.rejects(indexVideoScenesConcurrent({root:process.cwd(),episode:"EP901",file:"missing.mp4",sourceHash:"bad",durationMs:90000}),error=>error.code==="MISSING_FIELD","scene worker returns typed failures without blocking the stage thread");
console.log("P05 batch relevance tests passed");
