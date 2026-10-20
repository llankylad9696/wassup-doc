import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {shotRuleId,parseShotRuleId,opportunityUnitKey,allocationRowKey,beatRowCounts,allocationUnitId,allocationRowForSpan} from "./lib/shot_units.mjs";
import {SHOT_PACING_SECTIONS,SHOT_LENGTH_METRIC_PREFIX,buildShotPacing,shotPacingHash,validateShotPacing,loadFrozenShotPacing,shotBandFor,planBeatShots} from "./lib/shot_pacing.mjs";
import {sectionName} from "./lib/channel_standards.mjs";
import {convertRetainedScript} from "./lib/script_package.mjs";
import {NARRATION_ALIGNMENT_VALIDATOR_ID} from "./lib/narration_alignment.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash,profileHash} from "./lib/channel_profile_validator.mjs";
import {fitCatalogFromRows,loadTreatmentFitPolicy} from "./lib/treatment_ranking.mjs";
import {deriveVisualRequirementSet,deriveTreatmentOpportunities,verifyBaseShotPlan} from "./p03_requirements.mjs";
import {adaptS09RequirementCoverage} from "./lib/p_planning_adapters.mjs";
import {P07_MAX_UNITS_PER_CALL,batchAllocationGroups} from "./p07_allocate.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1),"build shot splitting fixtures");
const ROOT=fileURLToPath(new URL("../../",import.meta.url));
const STANDARDS_REL="research/channels/engineering-megaprojects/channel_standards.json";
const sha256=value=>crypto.createHash("sha256").update(value).digest("hex");
const committedBytes=fs.readFileSync(path.join(ROOT,STANDARDS_REL));
const committedPacing=()=>buildShotPacing({standards:JSON.parse(committedBytes),sourcePath:STANDARDS_REL,sourceSha256:sha256(committedBytes)});
const syntheticPacing=(overrides={})=>{
  const triples={hook_0_30s:[0.53,3,5.03],build_30_120s:[2.63,3.8,6.27],body:[2.57,4.53,6.2],final_60s:[2.5,5.2,8]};
  const metrics={};for(const section of SHOT_PACING_SECTIONS){const [floor,median,p75]=overrides[section]||triples[section];metrics[SHOT_LENGTH_METRIC_PREFIX+section]={competitorDistribution:{p25:floor+1,median,p75,n:9,status:"measured"},hardGate:{floor,ceiling:10}};}
  return buildShotPacing({standards:{metrics},sourcePath:"research/channels/fixture/channel_standards.json",sourceSha256:"a".repeat(64)});
};
const step=(n,s,o=0)=>Array.from({length:n},(_,i)=>o+i*s);
const BODY={minMs:2570,targetMs:4530,maxMs:6200},BUILD={minMs:2630,targetMs:3800,maxMs:6270};

test("shot unit helpers",()=>{
  assert.equal(shotRuleId("b1",1),"base:b1:shot-01");assert.equal(shotRuleId("b1",12),"base:b1:shot-12");
  assert.deepEqual(parseShotRuleId("base:b1:shot-03"),{beatId:"b1",index:3});assert.deepEqual(parseShotRuleId("base:b:x:shot-02"),{beatId:"b:x",index:2});assert.equal(parseShotRuleId("base:b1"),null);assert.equal(parseShotRuleId("base:b1:shot-00"),null);
  assert.equal(opportunityUnitKey({beatId:"b",sourceSpan:{wordIds:["w-000004"]}}),"b\u0000w-000004");assert.equal(opportunityUnitKey({beatId:"b",wordIds:["w-000005"]}),"b\u0000w-000005");
  const rows=[{beatId:"b",wordStartMs:0,wordEndMs:500},{beatId:"b",wordStartMs:500,wordEndMs:1000},{beatId:"c",wordStartMs:1000,wordEndMs:1500}],counts=beatRowCounts(rows);
  assert.equal(allocationRowKey(rows[0]),"b\u00000");assert.equal(allocationUnitId(rows[0],counts),"b@0");assert.equal(allocationUnitId(rows[2],counts),"c");assert.equal(allocationRowForSpan(rows,"b",600,900),rows[1]);assert.equal(allocationRowForSpan(rows,"b",400,600),null);assert.equal(allocationRowForSpan(rows,"c",5000,6000),rows[2]);assert.equal(allocationRowForSpan(rows,"z",1,2),null);
});

test("committed channel standards produce measured, feasible shot pacing",()=>{
  const pacing=committedPacing(),standards=JSON.parse(committedBytes);assert.equal(validateShotPacing(pacing).ok,true);
  for(const section of SHOT_PACING_SECTIONS){const metric=standards.metrics[SHOT_LENGTH_METRIC_PREFIX+section];assert.deepEqual(pacing.sections[section],{minMs:Math.round(metric.hardGate.floor*1000),targetMs:Math.round(metric.competitorDistribution.median*1000),maxMs:Math.round(metric.competitorDistribution.p75*1000)});}
  assert.equal(pacing.source.sha256,sha256(committedBytes));
});

test("shot pacing validation fails closed",()=>{
  const original=syntheticPacing(),extra={...original,extra:true};assert.deepEqual(validateShotPacing(extra).errors,["shot pacing has an invalid shape"]);
  const infeasible=structuredClone(original);infeasible.sections.body={minMs:4000,targetMs:4500,maxMs:6200};infeasible.pacingHash=shotPacingHash(infeasible);assert(validateShotPacing(infeasible).errors.includes("shot pacing body band cannot split feasibly (maxMs < 2 x minMs)"));
  const missing=structuredClone(original);delete missing.sections.final_60s;missing.pacingHash=shotPacingHash(missing);assert(validateShotPacing(missing).errors.includes("shot pacing must declare hook_0_30s, build_30_120s, body and final_60s"));
  assert(validateShotPacing({...original,pacingHash:"0".repeat(64)}).errors.includes("shot pacing hash is stale"));
  const standards=JSON.parse(committedBytes);standards.metrics[SHOT_LENGTH_METRIC_PREFIX+"body"].competitorDistribution.status="proxy";assert.throws(()=>buildShotPacing({standards,sourcePath:STANDARDS_REL,sourceSha256:sha256(committedBytes)}),error=>error.code==="SCHEMA_MISMATCH");
});

test("bands use the channel standards section boundaries",()=>{
  assert.equal(sectionName(29.999,600),"hook_0_30s");assert.equal(sectionName(30,600),"build_30_120s");assert.equal(sectionName(119.999,600),"build_30_120s");assert.equal(sectionName(120,600),"body");assert.equal(sectionName(539.999,600),"body");assert.equal(sectionName(540,600),"final_60s");
  assert.deepEqual(shotBandFor({shotPacing:syntheticPacing(),presentationStartMs:125000,durationMs:600000}),{section:"body",...BODY});
});

test("planBeatShots snaps cuts to words by its fixed rule",()=>{
  assert.deepEqual(planBeatShots({wordStartsMs:step(30,500),presentationStartMs:0,presentationEndMs:15000,band:BODY}).map(row=>[row.firstWordIndex,row.presentationStartMs,row.presentationEndMs]),[[0,0,5000],[10,5000,10000],[20,10000,15000]]);
  assert.deepEqual(planBeatShots({wordStartsMs:step(6,1000),presentationStartMs:0,presentationEndMs:6200,band:BODY}).map(row=>[row.presentationStartMs,row.presentationEndMs]),[[0,6200]]);
  assert.deepEqual(planBeatShots({wordStartsMs:[0,900,7400,7900,12000],presentationStartMs:0,presentationEndMs:14000,band:BODY}).map(row=>[row.firstWordIndex,row.presentationStartMs,row.presentationEndMs]),[[0,0,7400],[2,7400,14000]]);
  assert.deepEqual(planBeatShots({wordStartsMs:step(13,1000),presentationStartMs:0,presentationEndMs:13500,band:BODY}).map(row=>[row.firstWordIndex,row.presentationStartMs,row.presentationEndMs]),[[0,0,4000],[4,4000,9000],[9,9000,13500]]);
  assert.deepEqual(planBeatShots({wordStartsMs:step(21,300),presentationStartMs:0,presentationEndMs:6300,band:BUILD}).map(row=>[row.firstWordIndex,row.presentationStartMs,row.presentationEndMs]),[[0,0,3000],[10,3000,6300]]);
  assert.throws(()=>planBeatShots({wordStartsMs:[0,500,400],presentationStartMs:0,presentationEndMs:1000,band:BODY}),error=>error.code==="SCHEMA_MISMATCH");assert.throws(()=>planBeatShots({wordStartsMs:[0,5000],presentationStartMs:0,presentationEndMs:6000,band:{minMs:4000,targetMs:4500,maxMs:6200}}),error=>error.code==="SCHEMA_MISMATCH");
});

test("loader verifies P00-frozen profile and standards",()=>{
  const root=makeTestTempDir("shot-pacing-loader-");
  try{
    const profileRel="build/intelligence/channel_profile.json",profileBytes=Buffer.from(JSON.stringify({channel_id:"titanic-works",channel_standards_file:STANDARDS_REL}));
    for(const [rel,bytes] of [[profileRel,profileBytes],[STANDARDS_REL,committedBytes]]){const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);}
    const runConfig={inputHashes:{[profileRel]:`sha256:${sha256(profileBytes)}`,[STANDARDS_REL]:`sha256:${sha256(committedBytes)}`}};
    assert.deepEqual(loadFrozenShotPacing({root,runConfig}),committedPacing());assert.throws(()=>loadFrozenShotPacing({root,runConfig:{inputHashes:{[profileRel]:runConfig.inputHashes[profileRel]}}}),error=>error.code==="MISSING_FIELD");
    fs.appendFileSync(path.join(root,STANDARDS_REL),"\n");assert.throws(()=>loadFrozenShotPacing({root,runConfig}),error=>error.code==="STALE_CHECKPOINT");
    assert.throws(()=>loadFrozenShotPacing({services:{shotPacing:{}}}),error=>error.code==="SCHEMA_MISMATCH");assert.deepEqual(loadFrozenShotPacing({services:{shotPacing:syntheticPacing()}}),syntheticPacing());
  }finally{removeTempDirSafe(root);}
});

test("P03 splits long beats into word-snapped shots and anchors rule opportunities",()=>{
  const scriptText="Construction workers excavate the Hoover Dam site while engineers divert the Colorado River through four tunnels cut into the canyon walls below the town.";
  const scriptPackage=convertRetainedScript({scriptText,beats:{episodeId:episode,beats:[{id:"workers-beat",narration:scriptText,sectionStart:true,sectionTitle:"Construction",claimIds:["claim-workers"],entityIds:["workers"],dateIds:["dam-era"],placeIds:["site"],actionIds:["excavate"],sourceRefIds:["source"],negativeContextIds:["avoid"]}]},claims:[{claimId:"claim-workers",text:scriptText,sourceRefIds:["source"]}],entities:[{entityId:"workers",name:"Construction workers",type:"group"}],dates:[{dateId:"dam-era",label:"Construction period",startYear:1931,endYear:1936}],places:[{placeId:"site",label:"Hoover Dam site"}],actions:[{actionId:"excavate",label:"Excavate"}],sourceRefs:[{sourceRefId:"source",title:"Retained source",url:"https://example.test/source"}],negativeContext:[{negativeContextId:"avoid",mustAvoid:["unrelated scene"]}],standards:{status:"PASS"}});
  const words=scriptText.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu).map((text,index)=>({wordId:`w-${String(index+1).padStart(6,"0")}`,text,startMs:index*500,endMs:index*500+400,confidence:0.99}));
  const alignment={artifactType:"NarrationAlignmentV1",schemaVersion:"1.0.0",audio:{sha256:"b".repeat(64),durationMs:12000,sampleRateHz:48000},words,chapters:[{chapterId:"chapter-one",startMs:0,endMs:words.at(-1).endMs,startWordId:words[0].wordId,endWordId:words.at(-1).wordId}],provenance:{source:"S05",retained:true,sourceArtifactPath:`videos/${episode}/build/transcript/audio.json`,sourceArtifactHash:"c".repeat(64),adapter:NARRATION_ALIGNMENT_VALIDATOR_ID,adapterVersion:"1.0.0",engineCommit:"d".repeat(40),inputFingerprint:"e".repeat(64)}};
  Object.defineProperty(alignment,"__retainedBeatWordSpans",{value:new Map([["workers-beat",{beatId:"workers-beat",startWordId:words[0].wordId,endWordId:words.at(-1).wordId,startMs:0,endMs:words.at(-1).endMs}]]),enumerable:false});
  const qualification="f".repeat(64),snapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:"a".repeat(64),engineCommit:"d".repeat(40),profileId:"fixture-profile",treatments:[{id:"base-treatment",status:"qualified",qualificationRefs:[qualification],requiredDataKinds:[],rendererDependencies:[],fallbackTreatmentIds:[]},{id:"still-motion",status:"qualified",qualificationRefs:[qualification],requiredDataKinds:["entity","source-claim"],rendererDependencies:[],fallbackTreatmentIds:[]}].sort((a,b)=>a.id.localeCompare(b.id))};
  const rule={ruleId:"essential-named-entity",scope:"trigger",trigger:{event:"named-entity",requiredFields:["entity"]},treatmentFamily:"contextual",preferredTreatmentIds:["still-motion"],minCount:1,maxCount:null,minSpacingMs:0,maxSpacingMs:null,minDurationMs:900,cooldownGroup:"context",requiredDataKinds:["entity","source-claim"],evidenceRefs:["evidence-fixture"],mustBeMeaningful:true,qualificationRequired:true};
  const profile={schemaVersion:"ChannelProfileV2",profileId:snapshot.profileId,version:2,status:"APPROVED",proposalId:"proposal-fixture",channelId:"fixture-channel",evidencePackageId:"evidence-fixture",competitorEvidenceRefs:["evidence-fixture"],userApproval:{statement:"Approved fixture profile",approvedAt:"2026-10-03",contentHash:""},profileHash:"",registrySnapshotHash:hashTreatmentRegistrySnapshot(snapshot),qualificationRefs:[qualification],rightsPolicy:{default:"commercial-editorial-cleared",unknownRights:"BLOCK"},fallbackPolicy:{maxDepth:2,allowCrossFamily:true,terminalAction:"BLOCKED"},globalLimits:{maxSimultaneousTreatments:2,maxOverlayCountPerMinute:4,defaultMinSpacingMs:1000},treatmentStyle:{familyWeights:{}},essentialRules:[rule],optionalRules:[{...rule,ruleId:"optional-context"}],forbiddenRules:[]};profile.userApproval.contentHash=approvalContentHash(profile.userApproval.statement,profile.userApproval.approvedAt);profile.profileHash=profileHash(profile);
  const fitCatalog=fitCatalogFromRows({registryHash:snapshot.registryHash,policy:loadTreatmentFitPolicy().policy,rows:[{id:"base-treatment",status:"qualified",family:"still-camera",serves:["base"],requiredDataKinds:[]},{id:"still-motion",status:"qualified",family:"still-camera",serves:["still"],requiredDataKinds:["entity","source-claim"]}]}),pacing=syntheticPacing();
  const set=deriveVisualRequirementSet({scriptPackage,narrationAlignment:alignment,channelProfile:profile,capabilitySnapshot:snapshot,fitCatalog,shotPacing:pacing}),bases=set.requirements.filter(row=>row.kind==="base"),rules=set.requirements.filter(row=>row.kind!=="base");
  assert.equal(set.requirements.length,6);assert.deepEqual(bases.map(row=>row.ruleId),[1,2,3,4].map(index=>shotRuleId("workers-beat",index)));assert.deepEqual(bases.map(row=>row.sourceSpan.wordIds),[words.slice(0,6),words.slice(6,12),words.slice(12,18),words.slice(18)].map(rows=>rows.map(row=>row.wordId)));
  assert.deepEqual(bases.map(row=>[row.timing.startMs,row.timing.endMs]),[[0,3000],[3000,6000],[6000,9000],[9000,12000]]);assert(bases.every(row=>row.timing.durationMs<=6000));assert.equal(new Set(set.requirements.map(row=>row.opportunityId)).size,set.requirements.length);
  assert(rules.every(row=>JSON.stringify(row.sourceSpan.wordIds)===JSON.stringify(bases[0].sourceSpan.wordIds)));assert.deepEqual(deriveTreatmentOpportunities({requirements:set.requirements,narrationAlignment:alignment,capabilitySnapshot:snapshot}).length,6);
  const coverage=adaptS09RequirementCoverage({context:{episode},requirements:set.requirements,scriptPackage,alignment});assert.equal(coverage.complete,true);assert.deepEqual(coverage.beatIds,["workers-beat"]);assert.deepEqual(coverage.presentationIntervals,[{beatId:"workers-beat",startMs:0,endMs:12000}]);assert.equal(verifyBaseShotPlan({requirements:set.requirements,narrationAlignment:alignment,shotPacing:pacing,episodeId:episode}).ok,true);
  assert.deepEqual(deriveVisualRequirementSet({scriptPackage,narrationAlignment:alignment,channelProfile:profile,capabilitySnapshot:snapshot,fitCatalog,shotPacing:pacing}).requirements,set.requirements);

  const sparseAlignment=structuredClone(alignment);sparseAlignment.audio.durationMs=14000;
  sparseAlignment.words=sparseAlignment.words.map((word,index)=>{const startMs=index===0?0:11000+(index-1)*80;return {...word,startMs,endMs:startMs+(index===0?400:60)};});
  sparseAlignment.chapters[0].endMs=sparseAlignment.words.at(-1).endMs;
  Object.defineProperty(sparseAlignment,"__retainedBeatWordSpans",{value:new Map([["workers-beat",{beatId:"workers-beat",startWordId:sparseAlignment.words[0].wordId,endWordId:sparseAlignment.words.at(-1).wordId,startMs:0,endMs:sparseAlignment.words.at(-1).endMs}]]),enumerable:false});
  const capped=deriveVisualRequirementSet({scriptPackage,narrationAlignment:sparseAlignment,channelProfile:profile,capabilitySnapshot:snapshot,fitCatalog,shotPacing:pacing,maxShotMs:10000});
  const cappedBases=capped.requirements.filter(row=>row.kind==="base").sort((a,b)=>a.timing.startMs-b.timing.startMs);
  const ceilingOverlay=capped.requirements.find(row=>row.kind==="overlay"&&row.ruleId===`uncut-shot-overlay:${cappedBases[0].ruleId}`);
  assert(ceilingOverlay,"a shot with no legal word cut inside the ceiling gets an overlay-required unit");
  assert.equal(cappedBases[0].timing.endMs,11000);
  const cappedOpportunities=deriveTreatmentOpportunities({requirements:capped.requirements,narrationAlignment:sparseAlignment,capabilitySnapshot:snapshot});
  assert.equal(cappedOpportunities.find(row=>row.opportunityId===ceilingOverlay.opportunityId).kind,"overlay","P03 opportunity derivation preserves the overlay unit kind");
  assert.equal(verifyBaseShotPlan({requirements:capped.requirements,narrationAlignment:sparseAlignment,shotPacing:pacing,episodeId:episode,maxShotMs:10000}).ok,true);
});

test("P07 allocation groups cap calls at sixteen whole units",()=>{
  assert.equal(P07_MAX_UNITS_PER_CALL,16);const make=(count,perBeat=1)=>Array.from({length:count},(_,i)=>({beatId:`beat-${Math.floor(i/perBeat)}`,opportunityId:`op-${i}`,wordStartMs:i*1000,wordEndMs:i*1000+900,sourceSpan:{wordIds:[`w-${String(i+1).padStart(6,"0")}`]}}));
  const group={chapterId:"all",beats:[],opportunities:make(20)};const batched=batchAllocationGroups([group]);assert.deepEqual(batched.map(row=>[row.chapterId,row.opportunities.length]),[["all:part-01",16],["all:part-02",4]]);const small={chapterId:"all",beats:[],opportunities:make(10)};assert.equal(batchAllocationGroups([small])[0],small);
  const oversized=batchAllocationGroups([{...group,opportunities:[...make(20,20),{beatId:"next",opportunityId:"next-op",wordStartMs:30000,wordEndMs:30900,sourceSpan:{wordIds:["w-000021"]}}]}]);assert.equal(oversized.length,2);assert.equal(oversized[0].opportunities.length,20);
});

test("all allocation-unit consumers use the shared helpers and row timing",()=>{
  const read=relative=>fs.readFileSync(new URL(relative,import.meta.url),"utf8");
  assert.match(read("./p03_requirements.mjs"),/splitBaseShots\(/);assert.match(read("./p03_requirements.mjs"),/loadFrozenShotPacing\(context\)/);assert.match(read("./lib/p_stage_gates/P03.mjs"),/verifyBaseShotPlan\(/);
  assert.match(read("./p07_base_allocation.mjs"),/opportunityUnitKey\(/);assert.match(read("./p07_allocate.mjs"),/batchAllocationGroups\(chapterGroups\(/);assert.match(read("./p07_overlay_resolution.mjs"),/allocationRowForSpan\(/);assert.match(read("./lib/render_graph.mjs"),/allocationRowForSpan\(/);
  assert.match(read("./lib/p_media_adapters.mjs"),/allocationUnitId\(/);assert.match(read("./lib/p12_delivery_supplier.mjs"),/allocationUnitId\(/);assert.doesNotMatch(read("./lib/p_render_adapters.mjs"),/declaredAsset\?\.timelineStartMs\?\?node\.wordStartMs/);
  assert.match(read("./lib/fair_use_fallback.mjs"),/\.wordStartMs === node\.wordStartMs/);assert.match(read("./lib/treatment_fallback.mjs"),/node\.wordStartMs === beat\.wordStartMs/);assert.match(read("./lib/channel_standards.mjs"),/export function sectionName\(/);
});
