import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import crypto from "node:crypto";
import * as p09AudioPlan from "./p09_audio_plan.mjs";
import {assertFixtureEpisode,FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {buildPGateContext} from "./lib/p_stage_runtime.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {validatePChapterInputIndex} from "./lib/p_chapter_inputs.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const episode=assertFixtureEpisode(`EP9${String(Date.now()%100).padStart(2,"0")}`);
assert.match(episode,FIXTURE_EPISODE_RE);
const hash="a".repeat(64),runId=`run-v1-${"b".repeat(64)}`;
const schema=name=>JSON.parse(fs.readFileSync(new URL(`../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const chapter={schemaVersion:"PChapterInputV1",episodeId:episode,runId,contextHash:hash,chapterId:"chapter-one",presentationStartMs:0,presentationEndMs:1000,spokenStartMs:0,spokenEndMs:900,narration:{path:"audio/narration.wav",sha256:hash,sourceStartMs:0,durationMs:1000},assets:[],overlays:[],audioCues:[],graphHash:hash,closureHash:hash,alignmentHash:hash,profileHash:hash,assetManifestHash:hash};
const childHash=value=>crypto.createHash("sha256").update(`${JSON.stringify(value,null,2)}\n`).digest("hex");
const index={schemaVersion:"PChapterInputIndexV1",episodeId:episode,runId,contextHash:hash,graphHash:hash,closureHash:hash,alignmentHash:hash,profileHash:hash,assetManifestHash:hash,retainedAudio:{path:"audio/narration.wav",sha256:hash,sourceStartMs:0,durationMs:1000,sampleRateHz:48000,channels:2},chapters:[{chapterId:chapter.chapterId,presentationStartMs:0,presentationEndMs:1000,path:"compile/chapter-one.json",sha256:childHash(chapter)}]};

test("P00 to P13 receipt resume uses identical context",()=>{
  const source={root:process.cwd(),episode,jobId:"fixture-job",runId,stageId:"P00",stageRunId:"fixture-stage",profile:{profileId:"fixture-profile"},policy:{},capabilitySnapshot:{},runConfig:{inputHashes:{"fixture.json":`sha256:${hash}`}},paths:{receipts:"receipts"}};
  const config={...source.runConfig,adoptedEngineTreeHash:hash};
  const value=buildPGateContext({root:source.root,episode,jobId:source.jobId,runId,stageId:"P00",stageRunId:source.stageRunId,context:source,outputs:[{role:"run-config",payload:config},{role:"policy",payload:source.policy},{role:"capability-snapshot",payload:source.capabilitySnapshot}],phase:"post"});
  assert.deepEqual(value.inputHashes,source.runConfig.inputHashes);
  assert.equal(value.adoptedEngineTreeHash,hash);
});

test("P03 capability snapshot survives resume",()=>{
  const base={episodeId:episode,channelId:"fixture-channel",engineCommit:"0".repeat(40),adoptedEngineTreeHash:hash,profileHash:`sha256:${hash}`,policyHash:`sha256:${hash}`,capabilitySnapshotHash:`sha256:${hash}`,deliveryProfileHash:`sha256:${hash}`,providerContractHashes:{},inputHashes:{},reasoningEffort:"medium"};
  assert.notEqual(createRunConfig(base).runId,createRunConfig({...base,capabilitySnapshotHash:`sha256:${"c".repeat(64)}`}).runId);
});

test("P09 producer and gate use identical cue inputs (silence passes only approved reason)",()=>{
  assert.equal(typeof p09AudioPlan.derivePAudioCueInputs,"function","W421 must provide the frozen cue-input helper");
  assert.match(fs.readFileSync(new URL("./p09_audio_plan.mjs",import.meta.url),"utf8"),/derivePAudioCueInputs\(/,"P09 producer must call the shared helper");
  const audioPolicyHash="d".repeat(64),requirement={kind:"sfx",requirementId:"effect-one",beatId:"beat-one"};
  const audioPolicy={sha256:audioPolicyHash,document:{schemaVersion:"PAudioPolicyV1",policyId:"fixture-policy",locale:"en-GB",sourceClasses:[],allowedSilenceReasons:{music:[],sfx:[{kind:"sfx",requirementId:"effect-one",reason:"no-supported-effect"}]},bedDensityByChapter:{},sfxDensityLimitPerMinute:0,narrationGainDb:0,bedGainDb:-24,sfxGainDb:-12,duckingDb:-12,maxIncrementalCostUsd:0,userAuthorityHash:"e".repeat(64)}};
  const optionSet={audioPolicyHash:`sha256:${audioPolicyHash}`,requirements:[requirement],options:[]};
  const selection={audioPolicyHash:`sha256:${audioPolicyHash}`,selections:[{kind:"sfx",requirementId:"effect-one",candidateId:null,silenceReason:"no-supported-effect"}]};
  const exact=p09AudioPlan.derivePAudioCueInputs({allocation:{allocationId:"fixture-allocation",beats:[]},alignment:{audio:{durationMs:60_000},words:[]},optionSet,selection,audioPolicy});
  assert.deepEqual(exact.silencePolicies,[{kind:"sfx",requirementId:"effect-one",reason:"no-supported-effect"}]);
  assert.throws(()=>p09AudioPlan.derivePAudioCueInputs({allocation:{allocationId:"fixture-allocation",beats:[]},alignment:{audio:{durationMs:60_000},words:[]},optionSet,selection:{...selection,selections:[{...selection.selections[0],silenceReason:"not-approved"}]},audioPolicy}),/not exactly approved/);
});

test("P10 index and child census",()=>{
  assert.equal(validatePChapterInputIndex({index,children:[{path:"compile/chapter-one.json",payload:chapter}]}).ok,true);
  assert.equal(validatePChapterInputIndex({index,children:[]}).ok,false);
  assert.equal(validatePChapterInputIndex({index,children:[{path:"compile/chapter-one.json",payload:chapter},{path:"compile/extra.json",payload:chapter}]}).ok,false);
  assert.equal(validatePChapterInputIndex({index,children:[{path:"compile/foreign.json",payload:chapter}]}).ok,false);
});

test("large artifact census is complete",()=>{
  const rows=Array.from({length:256},(_,i)=>{const start=i*100,end=start+100,id=`chapter-${String(i).padStart(3,"0")}`,payload={...chapter,chapterId:id,presentationStartMs:start,presentationEndMs:end,spokenStartMs:start,spokenEndMs:end,narration:{...chapter.narration,sourceStartMs:start,durationMs:100}};return {chapterId:id,presentationStartMs:start,presentationEndMs:end,path:`compile/${id}.json`,sha256:childHash(payload),payload};});
  const largeIndex={...index,retainedAudio:{...index.retainedAudio,durationMs:25600},chapters:rows.map(({payload,...row})=>row)};
  assert.equal(validatePChapterInputIndex({index:largeIndex,children:rows.map(row=>({path:row.path,payload:row.payload}))}).ok,true);
  assert.equal(validatePChapterInputIndex({index:largeIndex,children:rows.slice(0,-1).map(row=>({path:row.path,payload:row.payload}))}).ok,false);
});

test("P11 audit fields and P12 package are real",()=>{
  const validAudit={schemaVersion:"PChapterAuditV1",episodeId:episode,runId,renderGraphHash:hash,chapterManifestHash:hash,chapters:[{chapterId:chapter.chapterId,inputHash:hash,checks:["structure","sequence","text","layout","content","media"].map(id=>({id,status:"PASS"})),pass:true}],findings:[]};
  assert.deepEqual(validateSchema(validAudit,schema("PChapterAuditV1")),[]);
  assert.ok(validateSchema({...validAudit,status:"PASS"},schema("PChapterAuditV1")).length);
  assert.ok(validateSchema({status:"PASS",episode,final:{path:"final.mp4"}},schema("DeliveryVerificationV3")).length);
});
