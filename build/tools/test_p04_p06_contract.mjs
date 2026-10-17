import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {buildPOverlayOptionSet,indexPRecoveryResultsByGap,validatePOverlayOptionSet} from "./p06_inventory_gate.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {buildPCheckedPair} from "./lib/p_candidate_evidence.mjs";

const fixtureEpisode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0],"exercise the P04-P06 overlay contract");
const hash="a".repeat(64);

test("P06 overlay option schema binds motion and data lineage with pair hashes",()=>{
  const value={schemaVersion:"POverlayOptionSetV1",episodeId:fixtureEpisode,runId:`run-v1-${hash}`,items:[{optionId:"option-a",requirementId:"requirement-a",candidateId:"candidate-a",treatmentId:"still-motion",kind:"motion",sourceRef:"source-a",sourceContentSha256:hash,pairViewSha256:hash,rightsRef:hash,materializationRef:hash,checkRef:hash},{optionId:"option-b",requirementId:"requirement-b",candidateId:"candidate-b",treatmentId:"chart",kind:"data",sourceRef:"source-b",sourceContentSha256:"b".repeat(64),pairViewSha256:"c".repeat(64),rightsRef:"d".repeat(64),materializationRef:"e".repeat(64),checkRef:"f".repeat(64)}]};
  assert.equal(validatePOverlayOptionSet(value).ok,true);
  assert.equal(validatePOverlayOptionSet({...value,items:[value.items[0],{...value.items[1],sourceRef:value.items[0].sourceRef}]}).ok,false);
  const schema=JSON.parse(fs.readFileSync(new URL("../schemas/POverlayOptionSetV1.schema.json",import.meta.url),"utf8"));
  assert.equal(schema.additionalProperties,false);
  assert.ok(schema.properties.items.items.required.includes("pairViewSha256"));
});

test("P06 overlay set includes checked data and motion source lineage",()=>{
  const runId=`run-v1-${hash}`,requirements=[{opportunityId:"motion-requirement",dataRefs:[]},{opportunityId:"data-requirement",dataRefs:[{kind:"coordinates"}]}];
  const candidateIds=["motion-candidate","data-candidate"],sourceHashes=["1".repeat(64),"2".repeat(64)],dataHash="5".repeat(64);
  const checks=candidateIds.map((candidateId,index)=>{const requirement=requirements[index],rights={type:"rights",status:"PASS",evidenceRef:{sha256:"6".repeat(64)}},candidate={candidateId,providerId:"fixture-provider",providerItemId:candidateId,mediaType:"image",contentHash:sourceHashes[index],rights:{status:"KNOWN",evidenceUri:"fixture://rights"},provenance:{fixture:true},technical:{width:100,height:100},fieldStates:{contentHash:"VALUE"}},check={candidateId,requirementId:requirement.opportunityId,decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checks:[rights]};return {...check,checkedPair:buildPCheckedPair({candidate,requirement,check,checkContext:{requirement},materialization:{sourceHash:sourceHashes[index],probe:{status:"PASS",measured:{width:100,height:100}}},rubricVersion:"fixture"})};});
  const pairHashes=checks.map(row=>row.checkedPair.pairViewSha256);
  const ledgers=[{runId,requirementId:"motion-requirement",options:[{optionId:"motion-option",candidateId:candidateIds[0],treatmentId:"still-motion",dataSourceHash:null}]},{runId,requirementId:"data-requirement",options:[{optionId:"data-option",candidateId:candidateIds[1],treatmentId:"chart",dataSourceHash:dataHash}]}];
  const materializations={episodeId:fixtureEpisode,runId,assets:candidateIds.map((candidateId,index)=>({candidateId,sourceHash:sourceHashes[index],kind:"image"}))};
  const dataSourceLedger={runId,sources:[{runId,requirementId:"data-requirement",candidateId:candidateIds[1],dataSourceHash:dataHash,dataKinds:["coordinates"],status:"completed"}]};
  const value=buildPOverlayOptionSet({motionOptionLedgers:ledgers,dataSourceLedger,checks,materializations,requirements});
  assert.deepEqual(value.items.map(row=>row.kind).sort(),["data","motion"]);
  assert.deepEqual(value.items.map(row=>row.pairViewSha256).sort(),pairHashes.sort());
  assert.throws(()=>buildPOverlayOptionSet({motionOptionLedgers:ledgers,dataSourceLedger,checks,materializations:{...materializations,assets:materializations.assets.map((row,index)=>index?row:{...row,sourceHash:"9".repeat(64)})},requirements}),/measured pair bytes/);
  assert.throws(()=>buildPOverlayOptionSet({motionOptionLedgers:[{...ledgers[0],options:[...ledgers[0].options,{...ledgers[0].options[0],optionId:"duplicate-candidate"}]}],dataSourceLedger,checks,materializations,requirements}),/ambiguous candidate/);
  // W494 F1: real P04 emits one option per candidate/treatment; P06 keeps each and carries candidate + treatment.
  const perTreatment=buildPOverlayOptionSet({motionOptionLedgers:[{...ledgers[0],options:[...ledgers[0].options,{...ledgers[0].options[0],optionId:"motion-option-ken-burns",treatmentId:"ken-burns"}]},ledgers[1]],dataSourceLedger,checks,materializations,requirements});
  assert.deepEqual(perTreatment.items.filter(row=>row.candidateId===candidateIds[0]).map(row=>row.treatmentId).sort(),["ken-burns","still-motion"]);
  assert.ok(perTreatment.items.every(row=>row.sourceRef.startsWith("source-v1-")&&row.sourceRef!==row.candidateId),"sourceRef stays opaque lineage");
  assert.throws(()=>buildPOverlayOptionSet({motionOptionLedgers:ledgers,dataSourceLedger:{...dataSourceLedger,sources:[{...dataSourceLedger.sources[0],dataKinds:["other-kind"]}]},checks,materializations,requirements}),/complete current P04 data source/);
  const evidenceFed=buildPOverlayOptionSet({motionOptionLedgers:ledgers,dataSourceLedger:{runId,sources:[]},checks,materializations,requirements:[requirements[0],{...requirements[1],dataRefs:[{kind:"numeric-series"}]}]});
  assert.equal(evidenceFed.items.find(row=>row.requirementId==="data-requirement").kind,"motion","retained evidence kinds require no routed P04 source");
  // F21 part B: a tracking treatment is offered only where the subject was grounded; it then carries media, transform and anchor.
  const trackedLedgers=[{...ledgers[0],options:[...ledgers[0].options,{...ledgers[0].options[0],optionId:"tracked-option",treatmentId:"tracked-annotation"}]},ledgers[1]];
  const ungrounded=buildPOverlayOptionSet({motionOptionLedgers:trackedLedgers,dataSourceLedger,checks,materializations,requirements});
  assert.ok(!ungrounded.items.some(row=>row.treatmentId==="tracked-annotation"),"no grounding, no tracked option");
  const anchor={media:{path:"videos/fixture/clip.mp4"},transform:{sourceToRender:{cropX:0,cropY:0,cropW:1,cropH:1},timeScale:1,timeOffsetSec:2},anchor:{bbox:{x:0.1,y:0.1,w:0.2,h:0.2},startSec:2,endSec:5,fps:15},groundingRef:"7".repeat(64)};
  const grounded=buildPOverlayOptionSet({motionOptionLedgers:trackedLedgers,dataSourceLedger,checks,materializations,requirements,trackedAnchors:new Map([[`motion-requirement\0${candidateIds[0]}`,anchor]])});
  const tracked=grounded.items.find(row=>row.treatmentId==="tracked-annotation");
  assert.deepEqual([tracked.kind,tracked.media,tracked.anchor,tracked.groundingRef],["tracked",anchor.media,anchor.anchor,anchor.groundingRef]);
  assert.equal(validatePOverlayOptionSet(grounded).ok,true);
  assert.equal(validatePOverlayOptionSet({...grounded,items:grounded.items.map(row=>row===tracked?{...row,anchor:undefined}:row).map(row=>JSON.parse(JSON.stringify(row)))}).ok,false,"a tracked option without its anchor is invalid");
  assert.equal(validatePOverlayOptionSet({...grounded,items:grounded.items.map(row=>row.kind==="motion"?{...row,groundingRef:"7".repeat(64)}:row)}).ok,false,"only tracked options carry grounding");
  const unused={...ledgers[0].options[0],optionId:"unused-option",candidateId:"unused-candidate",status:"not-needed",reason:"requirement-met"};
  const withUnused=buildPOverlayOptionSet({motionOptionLedgers:[{...ledgers[0],options:[...ledgers[0].options,unused]},ledgers[1]],dataSourceLedger,checks,materializations,requirements});
  assert.equal(withUnused.items.length,value.items.length,"P06 accepts and skips a declared not-needed P05 option");
  assert.throws(()=>buildPOverlayOptionSet({motionOptionLedgers:[{...ledgers[0],options:[...ledgers[0].options,{...unused,status:undefined}]},ledgers[1]],dataSourceLedger,checks,materializations,requirements}),/no exact P05/);
});

test("P06 recovery results map by gapId when returned in a different order",()=>{
  const gaps=[{opportunityId:"gap-first"},{opportunityId:"gap-second"}],results=[{gapId:"gap-second",disposition:"RESOLVED"},{gapId:"gap-first",disposition:"BLOCKED"}];
  const indexed=indexPRecoveryResultsByGap(gaps,results);
  assert.equal(indexed.get("gap-first").disposition,"BLOCKED");
  assert.equal(indexed.get("gap-second").disposition,"RESOLVED");
  assert.throws(()=>indexPRecoveryResultsByGap(gaps,[results[0],{...results[1],gapId:"foreign-gap"}]),/gapId/);
});

test("P06 does not require qualification lineage when recovery has no resolved decision",async()=>{
  const context={root:"missing-rehearsal-root",episode:fixtureEpisode,runId:`run-v1-${hash}`,paths:{receipts:"missing-rehearsal-receipts"}};
  const recovery={schemaVersion:"PRecoveryLedgerV1",episodeId:fixtureEpisode,runId:context.runId,entries:[]};
  const without=await validatePxx.P06({context,outputs:[{role:"recovery",payload:recovery}],phase:"post"});
  assert.equal(without.errors.some(error=>error.includes("recovery input binding failed")),false);
  const withDecision=await validatePxx.P06({context,outputs:[{role:"recovery",payload:{...recovery,entries:[{disposition:"RESOLVED"}]}}],phase:"post"});
  assert.equal(withDecision.errors.some(error=>error.includes("recovery input binding failed")),true);
});
