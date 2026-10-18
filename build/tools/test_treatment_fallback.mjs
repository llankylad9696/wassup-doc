import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {resolveTreatmentFallbacks,verifyTreatmentFallbackReceipt} from "./lib/treatment_fallback.mjs";

const registry=loadTreatmentRegistry(process.cwd()),capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:computeRegistryHash(registry),treatments:registry.treatments.map(row=>({id:row.id,status:row.status,requiredDataKinds:row.requiredDataKinds}))};
const episode=assertFixtureEpisode("EP"+"950"),runId="run-v1-"+crypto.createHash("sha256").update("w439-fallback").digest("hex");
const allocationFor=beat=>({schemaVersion:"StoryboardAllocationV1",episodeId:episode,allocationId:"alloc-v1-fixture",beats:[{beatId:"beat-1",wordStartMs:0,wordEndMs:1000,candidateId:"cand-1",treatmentId:"still-motion",opportunityIds:["opp-1"],rationale:"fixture",fallbackChain:[],parameterOptions:[],opusDecisionReceipt:{}} ,{...beat,beatId:"beat-1",wordStartMs:0,wordEndMs:1000,candidateId:"cand-1",opportunityIds:["opp-1"],rationale:"fixture",opusDecisionReceipt:{}}]});
const base={beatId:"beat-1",wordStartMs:0,wordEndMs:1000,candidateId:"cand-1",treatmentId:"still-motion",opportunityIds:["opp-1"],rationale:"fixture",fallbackChain:[],parameterOptions:[],opusDecisionReceipt:{}};
const resolve=(beat,extra={})=>resolveTreatmentFallbacks({allocation:{schemaVersion:"StoryboardAllocationV1",episodeId:episode,allocationId:"alloc-v1-fixture",beats:[{...base,...beat}]},opportunities:[{opportunityId:"opp-1",kind:"base",requiredness:"optional"}],inventory:{usable:[{opportunityId:"opp-1",candidateId:"cand-1",treatmentOptions:["still-motion","push-in","parallax-zoom"]}]},registry,capabilitySnapshot,episodeId:episode,runId,...extra});

test("a passing selected treatment is recorded as selected",async()=>{
  const result=await resolve({});assert.equal(result.receipt.rows[0].final.source,"selected");assert.equal(result.receipt.rows[0].attempts.length,1);assert.equal(result.receipt.rows[0].attempts[0].outcome,"PASS");
  assert.equal(verifyTreatmentFallbackReceipt({receipt:result.receipt,renderGraph:{nodes:[{kind:"visual",beatId:"beat-1",wordStartMs:0,treatmentId:"still-motion"}]},allocation:result.allocation,episodeId:episode,runId}).ok,true);
});
test("an invalid selection walks the ranked chain",async()=>{
  const result=await resolve({treatmentId:"parallax-zoom",parameterOptions:[{name:"source",value:"s"}],fallbackChain:[{treatmentId:"push-in",candidateId:"cand-1"}]});
  assert.deepEqual(result.receipt.rows[0].attempts.map(row=>[row.outcome,row.code]),[["FAILED","PARAMS_INVALID"],["PASS",null]]);assert.deepEqual(result.receipt.rows[0].final,{treatmentId:"push-in",candidateId:"cand-1",source:"ranked-fallback"});assert.ok(result.allocation.beats[0].parameterOptions.some(row=>row.name==="source"));
});
test("the safety net is used only after every ranked option failed",async()=>{
  const result=await resolve({treatmentId:"push-in",fallbackChain:[{treatmentId:"parallax-zoom",candidateId:"cand-1"}]});assert.deepEqual(result.receipt.rows[0].final,{treatmentId:"still-motion",candidateId:"cand-1",source:"safety-net"});assert.match(result.receipt.rows[0].safetyNetReason,/PARAMS_INVALID/);
});
test("an essential signature beat blocks instead of degrading",async()=>{
  await assert.rejects(()=>resolve({treatmentId:"push-in",fallbackChain:[{treatmentId:"parallax-zoom",candidateId:"cand-1"}]},{opportunities:[{opportunityId:"opp-1",kind:"signature",requiredness:"essential"}]}),{code:"COVERAGE_BLOCK",message:/every ranked treatment failed/});
});
test("unqualified and unbound options are recorded with their codes",async()=>{
  // The unqualified state is set in this fixture's own snapshot (callout was qualified 2026-10-17; live registry state must not decide the test).
  const unqualified=await resolve({treatmentId:"callout"},{capabilitySnapshot:{...capabilitySnapshot,treatments:capabilitySnapshot.treatments.map(row=>row.id==="callout"?{...row,status:"blocked"}:row)}});assert.equal(unqualified.receipt.rows[0].attempts[0].code,"TREATMENT_UNQUALIFIED");
  await assert.rejects(()=>resolve({treatmentId:"push-in"},{opportunities:[{opportunityId:"opp-1",kind:"signature",requiredness:"essential"}],prepareBeat:()=>{throw Object.assign(new Error("coordinate p1 unresolved"),{code:"COVERAGE_BLOCK"});}}),error=>error.code==="COVERAGE_BLOCK"&&error.details.attempts[0].code==="DATA_BINDING_FAILED"&&/coordinate p1 unresolved/.test(error.details.attempts[0].reason));
});
test("receipt verification fails closed",async()=>{
  const result=await resolve({treatmentId:"parallax-zoom",parameterOptions:[{name:"source",value:"s"}],fallbackChain:[{treatmentId:"push-in",candidateId:"cand-1"}]});
  const badSource=structuredClone(result.receipt);badSource.rows[0].final.source="selected";assert.equal(verifyTreatmentFallbackReceipt({receipt:badSource,renderGraph:{nodes:[{kind:"visual",beatId:"beat-1",wordStartMs:0,treatmentId:"push-in"}]},allocation:result.allocation,episodeId:episode,runId}).ok,false);
  assert.equal(verifyTreatmentFallbackReceipt({receipt:result.receipt,renderGraph:{nodes:[{kind:"visual",beatId:"beat-1",wordStartMs:0,treatmentId:"still-motion"}]},allocation:result.allocation,episodeId:episode,runId}).ok,false);
  const tampered=structuredClone(result.receipt);tampered.receiptHash="0".repeat(64);assert.equal(verifyTreatmentFallbackReceipt({receipt:tampered,renderGraph:{nodes:[{kind:"visual",beatId:"beat-1",wordStartMs:0,treatmentId:"push-in"}]},allocation:result.allocation,episodeId:episode,runId}).ok,false);
});
test("every failing beat in a pass is collected into one block (batch rule)",async()=>{
  const failing={...base,treatmentId:"push-in",fallbackChain:[{treatmentId:"parallax-zoom",candidateId:"cand-1"}]};
  await assert.rejects(()=>resolveTreatmentFallbacks({allocation:{schemaVersion:"StoryboardAllocationV1",episodeId:episode,allocationId:"alloc-v1-fixture",beats:[{...failing,beatId:"beat-1"},{...base,beatId:"beat-2",opportunityIds:["opp-2"]},{...failing,beatId:"beat-3",wordStartMs:2000,wordEndMs:3000}]},opportunities:[{opportunityId:"opp-1",kind:"signature",requiredness:"essential"},{opportunityId:"opp-2",kind:"base",requiredness:"optional"}],inventory:{usable:[{opportunityId:"opp-1",candidateId:"cand-1",treatmentOptions:["still-motion","push-in","parallax-zoom"]},{opportunityId:"opp-2",candidateId:"cand-1",treatmentOptions:["still-motion"]}]},registry,capabilitySnapshot,episodeId:episode,runId}),error=>error.code==="COVERAGE_BLOCK"&&/2 of 3 beats failed/.test(error.message)&&error.details.beats.map(row=>row.beatId).join(",")==="beat-1,beat-3"&&error.details.attempts[0].treatmentId==="push-in");
});
