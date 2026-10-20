#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {baseAllocationUnits,validateStoryboardAllocation} from "./p07_base_allocation.mjs";
import {evaluateStoryboardVariety,sectionOf,SHOT_PACING_DEFAULTS,pacingBands} from "./lib/storyboard_variety.mjs";

const words=[
  ...Array.from({length:4},(_,index)=>({wordId:`hook-${index+1}`,text:`hook${index+1}`,startMs:index*1000,endMs:(index+1)*1000})),
  ...Array.from({length:20},(_,index)=>({wordId:`body-${index+1}`,text:`body${index+1}`,startMs:130_000+index*1000,endMs:130_900+index*1000})),
];
const episodeId=assertFixtureEpisode(["EP","9","45"].join(""),"build P07 shot pacing test fixtures");
const opportunities={episodeId,requirements:[
  {opportunityId:"op-hook",beatId:"beat-hook",kind:"base",candidateTreatmentIds:["still-motion"],wordIds:words.slice(0,4).map(word=>word.wordId)},
  {opportunityId:"op-body",beatId:"beat-body",kind:"base",candidateTreatmentIds:["still-motion"],wordIds:words.slice(4).map(word=>word.wordId)},
]};
const wordAlignment={words};
const inventory={
  schemaVersion:"InventorySummaryV1",
  candidateHash:"0".repeat(64),
  capabilitySnapshotHash:"capability-snapshot",
  usable:[
    {candidateId:"candidate-1",opportunityId:"op-hook",kind:"image",treatmentOptions:["still-motion"]},
    {candidateId:"candidate-1",opportunityId:"op-body",kind:"image",treatmentOptions:["still-motion"]},
  ],
  capabilitySnapshot:{registryHash:"capability-snapshot",treatments:[{id:"still-motion",status:"qualified"}]},
  qualifiedTreatmentCoverage:{opportunities:[{opportunityId:"op-hook",status:"COVERED"},{opportunityId:"op-body",status:"COVERED"}]},
};
const input={inventory,opportunities,wordAlignment};

test("P07 shot pacing splits long units at word boundaries and preserves short units",()=>{
  const unpaced=baseAllocationUnits(input),paced=baseAllocationUnits({...input,pacing:{bands:SHOT_PACING_DEFAULTS,episodeDurationMs:300_000}});
  const long=[...paced.groups].filter(([,group])=>group.beatId==="beat-body");
  assert.equal(long.length,4);
  assert.deepEqual(long.map(([key])=>key),Array.from({length:4},(_,index)=>`beat-body\0body-1#${index+1}`));
  assert.deepEqual(long.map(([,group])=>group.wordIds.length),[5,5,5,5]);
  assert.deepEqual(long.map(([,group])=>[group.wordStartMs,group.wordEndMs]),[[130_000,134_900],[135_000,139_900],[140_000,144_900],[145_000,149_900]]);
  const hook=[...paced.groups].find(([,group])=>group.beatId==="beat-hook");
  assert.deepEqual(hook,[...unpaced.groups].find(([,group])=>group.beatId==="beat-hook"));
  const receipt={provider:"claude-local",model:"claude-opus-5-5",requestId:"pacing-request",budgetReservationId:"pacing-budget",decisionHash:"a".repeat(64)};
  const allocation={schemaVersion:"StoryboardAllocationV1",episodeId,allocationId:"pacing-allocation",beats:long.map(([,group],index)=>({beatId:group.beatId,wordStartMs:group.wordStartMs,wordEndMs:group.wordEndMs,candidateId:"candidate-1",treatmentId:"still-motion",opportunityIds:group.opportunityIds,rationale:"This still shot matches the body narration.",fallbackChain:[],parameterOptions:[{name:"variant",value:["push-in","pull-out","pan","parallax"][index]}],opusDecisionReceipt:receipt})),opusDecisionReceipt:receipt};
  const validation=validateStoryboardAllocation(allocation,{inventory,opportunities,wordAlignment,capabilitySnapshot:inventory.capabilitySnapshot});
  assert.deepEqual(validation,{ok:true,errors:[]},"split rows may repeat their opportunity id when their word ranges cover the unit without gaps or overlap");
});

test("P07 shot pacing leaves no-pacing allocation units identical",()=>{
  assert.deepEqual(baseAllocationUnits(input),baseAllocationUnits({...input,pacing:null}));
});

test("benchmark pacing bands override defaults with clamps and follow shot sections",()=>{
  const bands=pacingBands({benchmark:{shotLenMs:{
    hook_0_30s:{n:6,p25:400,p50:500,p75:20_000},
    build_30_120s:{n:6,p25:5000,p50:6000,p75:9000},
    body:{median:10_000,p75:2000},
  }},episodeDurationMs:300_000});
  assert.deepEqual(bands.hook_0_30s,{targetShotMs:2000,maxShotMs:12_000});
  assert.deepEqual(bands.build_30_120s,{targetShotMs:6000,maxShotMs:12_000});
  assert.deepEqual(bands.body,{targetShotMs:8000,maxShotMs:9000});
  assert.deepEqual(bands.final_60s,SHOT_PACING_DEFAULTS.final_60s);
  assert.deepEqual([sectionOf(0,300_000),sectionOf(30_000,300_000),sectionOf(120_000,300_000),sectionOf(240_000,300_000)],
    ["hook_0_30s","build_30_120s","body","final_60s"]);
});

test("P07 shot pacing V11 guards long rows only when bands are supplied",()=>{
  const profile={schemaVersion:"StoryboardVarietyProfileV1",treatments:{"still-motion":{family:"still-camera",variationCaps:null}},profileHash:"0".repeat(64)};
  const tooLong={beatId:"beat-long",wordStartMs:130_000,wordEndMs:145_000,candidateId:"candidate-1",treatmentId:"still-motion",opportunityIds:["op-body"],rationale:"This still shot matches the body narration.",parameterOptions:[{name:"variant",value:"pan"}]};
  const tooLongResult=evaluateStoryboardVariety({rows:[tooLong],chapters:[{chapterId:"ch-1",startMs:0,endMs:300_000}],profile,bands:SHOT_PACING_DEFAULTS,episodeDurationMs:300_000});
  assert.equal(tooLongResult.violations[0].code,"VARIETY_SHOT_TOO_LONG");
  assert.equal(evaluateStoryboardVariety({rows:[tooLong],chapters:[{chapterId:"ch-1",startMs:0,endMs:300_000}],profile}).violations.some(row=>row.code==="VARIETY_SHOT_TOO_LONG"),false);
  assert(tooLongResult.violations.some(row=>row.code==="VARIETY_SHOT_TOO_LONG"));
});

test("P07 shot pacing split rows still participate in adjacent repeat V1",()=>{
  const profile={schemaVersion:"StoryboardVarietyProfileV1",treatments:{"still-motion":{family:"still-camera",variationCaps:null}},profileHash:"0".repeat(64)};
  const rows=Array.from({length:4},(_,index)=>({beatId:"beat-split",wordStartMs:130_000+index*5000,wordEndMs:135_000+index*5000,candidateId:"candidate-1",treatmentId:"still-motion",opportunityIds:["op-body"],rationale:"This still shot matches the body narration.",parameterOptions:[{name:"variant",value:"pan"}]}));
  const result=evaluateStoryboardVariety({rows,chapters:[{chapterId:"ch-1",startMs:0,endMs:300_000}],profile,bands:SHOT_PACING_DEFAULTS,episodeDurationMs:300_000});
  assert(result.violations.some(row=>row.code==="VARIETY_ADJACENT_REPEAT"));
});

test("P07 shot pacing passes bands into its guards without extending its output",()=>{
  const source=fs.readFileSync(new URL("./p07_allocate.mjs",import.meta.url),"utf8");
  assert(source.includes("pacingBands({benchmark,episodeDurationMs})"));
  assert(source.includes("P07 pacing bands: ${source}"));
  assert(source.includes("pacing:variety?.pacing||null"));
  assert(source.includes("bands:variety.pacing?.bands||null"));
  assert(source.includes('schema:"StoryboardAllocationV1"'));
});
