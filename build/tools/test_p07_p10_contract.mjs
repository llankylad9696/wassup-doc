import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {derivePAudioCueInputs} from "./p09_audio_plan.mjs";
import {buildOverlayOptions} from "./p07_allocate.mjs";

const fixtureEpisode=assertFixtureEpisode(`EP${900+(process.pid%100)}`);
void fixtureEpisode;

const policy={schemaVersion:"PAudioPolicyV1",policyId:"fixture-audio-policy",locale:"en-GB",sourceClasses:["owned-sfx-kit"],allowedSilenceReasons:{music:[{kind:"music",requirementId:"chapter:one",reason:"approved quiet chapter"}],sfx:[]},bedDensityByChapter:{one:1},sfxDensityLimitPerMinute:2,narrationGainDb:0,bedGainDb:-20,sfxGainDb:-14,duckingDb:-12,maxIncrementalCostUsd:0,userAuthorityHash:"a".repeat(64)};
const policyHash=crypto.createHash("sha256").update(JSON.stringify(policy)).digest("hex");
const requirements=[{kind:"music",requirementId:"chapter:one",beatId:"beat-one"},{kind:"sfx",requirementId:"event-one",beatId:"beat-one"}];
const option={optionId:"sfx-option",kind:"sfx",requirementId:"event-one",candidateId:"candidate-one",sourceHash:"b".repeat(64),rightsReceipt:"c".repeat(64),sourceClassId:"owned-sfx-kit",provenance:{providerId:"owned-library",providerRecordId:"owned-record-one",sourcePageUrl:"https://fixture.invalid/owned",license:"owned",rightsUri:"https://fixture.invalid/rights",credit:"Fixture owned kit",queryVariantId:"owned-query"}};

test("P07 consumes exact P06 overlay lineage",()=>{
  const source=fs.readFileSync("build/tools/p07_allocate.mjs","utf8");
  for(const token of ["role:\"overlay-options\"","schema:\"POverlayOptionSetV1\"","sourceRef","sourceContentSha256","pairViewSha256","rightsRef","materializationRef","checkRef"])assert.ok(source.includes(token),`missing P06 lineage binding ${token}`);
  // Production P06 shape (W494 F2): opaque sourceRef lineage, candidate and treatment as their own fields, kind motion|data.
  const lineage={optionId:"option-checked",requirementId:"op-one",candidateId:"candidate-overlay",treatmentId:"overlay-treatment",sourceRef:`source-v1-${"a".repeat(64)}`,sourceContentSha256:"d".repeat(64),pairViewSha256:"e".repeat(64),rightsRef:"rights-ref",materializationRef:"material-ref",checkRef:"check-ref",kind:"motion"};
  const rows=buildOverlayOptions({options:[lineage],requirements:[{opportunityId:"op-one",beatId:"beat-one",kind:"overlay",candidateTreatmentIds:["overlay-treatment"],sourceSpan:{wordIds:["word-one"]}}],alignment:{words:[{wordId:"word-one",startMs:10,endMs:20}]},inventory:{usable:[{opportunityId:"op-one",candidateId:"candidate-overlay",treatmentOptions:["overlay-treatment"]}]}});
  assert.equal(rows.length,1);assert.equal(rows[0].optionId,lineage.optionId);assert.equal(rows[0].selectedCandidateId,"candidate-overlay");assert.equal(rows[0].treatmentId,"overlay-treatment");assert.equal(rows[0].sourceContentSha256,lineage.sourceContentSha256);
  assert.equal(buildOverlayOptions({options:[{...lineage,treatmentId:"not-a-candidate-treatment"}],requirements:[{opportunityId:"op-one",beatId:"beat-one",kind:"overlay",candidateTreatmentIds:["overlay-treatment"],sourceSpan:{wordIds:["word-one"]}}],alignment:{words:[{wordId:"word-one",startMs:10,endMs:20}]},inventory:{usable:[]}}).length,0,"an option's own treatment must be a candidate treatment of its requirement");
});

test("P09 producer and gate share policy requirements and silence",()=>{
  const source=fs.readFileSync("build/tools/p09_audio_plan.mjs","utf8");
  assert.match(source,/export function derivePAudioCueInputs\(/);
  assert.match(source,/derivePAudioCueInputs\(\{allocation,alignment,optionSet,selection:selectionArtifact,audioPolicy\}\)/);
  const input=derivePAudioCueInputs({allocation:{beats:[{beatId:"beat-one"}]},alignment:{words:[],audio:{durationMs:60000}},optionSet:{audioPolicyHash:`sha256:${policyHash}`,requirements,options:[option]},selection:{audioPolicyHash:`sha256:${policyHash}`,selections:[{kind:"music",requirementId:"chapter:one",candidateId:null,silenceReason:"approved quiet chapter"},{kind:"sfx",requirementId:"event-one",candidateId:"candidate-one",silenceReason:null}]},audioPolicy:{document:policy,sha256:policyHash}});
  assert.deepEqual(Object.keys(input),["allocation","audioOptions","wordAlignment","silencePolicies","requirements"]);
  assert.deepEqual(input.audioOptions,[option]);
  assert.deepEqual(input.silencePolicies,policy.allowedSilenceReasons.music);
  assert.throws(()=>derivePAudioCueInputs({allocation:{beats:[]},alignment:{words:[],audio:{durationMs:60000}},optionSet:{audioPolicyHash:`sha256:${policyHash}`,requirements,options:[option]},selection:{audioPolicyHash:`sha256:${policyHash}`,selections:[{kind:"music",requirementId:"chapter:one",candidateId:null,silenceReason:"unapproved"},{kind:"sfx",requirementId:"event-one",candidateId:"candidate-one",silenceReason:null}]},audioPolicy:{document:policy,sha256:policyHash}}),/not exactly approved/);
});

test("P10 index and child census matches retained P02 audio",()=>{
  const source=fs.readFileSync("build/tools/p10_lock_compile.mjs","utf8");
  for(const token of ["stageId:\"P02\",role:\"narration-alignment\"","stageId:\"P02\",role:\"alignment-binding\"","stageId:\"P08\",role:\"review\"","stageId:\"P08\",role:\"closure\"","buildPChapterInputIndex("])assert.ok(source.includes(token),`missing locked P10 input ${token}`);
  assert.doesNotMatch(source,/writeRenderInputAtomic\(\{root:context\.root/);
});
