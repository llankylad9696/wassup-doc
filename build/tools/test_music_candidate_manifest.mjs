#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  compareMusicCandidates,
  musicCueRightsRecord,
  musicGenerationContractSha256,
  validateMusicCandidateManifest,
} from "./lib/music_candidate_manifest.mjs";
import {createAi33MusicClient,musicTaskStems} from "./lib/ai33_music_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("music-candidate-manifest-");
const episode = "EP906";
const planSha256 = "a".repeat(64);
const cues = [
  {id: "cue-a", prompt: "Instrumental underscore for cue A"},
  {id: "cue-b", prompt: "Instrumental underscore for cue B"},
];
const contract = musicGenerationContractSha256({episode, planSha256, requestedCandidatesPerCue: 2, cues});
assert.match(contract, /^[a-f0-9]{64}$/);
assert.notEqual(contract, musicGenerationContractSha256({episode, planSha256, requestedCandidatesPerCue: 3, cues}), "request count changes the generation contract");
assert.deepEqual(musicTaskStems({stems:[{name:"piano",url:"https://fixture.test/piano.wav",outputIndex:1},{name:"pad",audio_url:"https://fixture.test/pad.wav",output_index:1}]}),[{name:"piano",url:"https://fixture.test/piano.wav",outputIndex:1},{name:"pad",url:"https://fixture.test/pad.wav",outputIndex:1}],"only explicitly named provider stems are surfaced with their candidate binding");
const mockMusicTask={model:"suno-fixture",createdAt:"2026-09-27T00:00:00.000Z",audio_url:"https://fixture.test/mix.mp3",stems:[{name:"piano",url:"https://fixture.test/piano.wav",outputIndex:1}]};
const mockedMusicClient=createAi33MusicClient(root,{client:{postJson:async()=>({taskId:"music-task"}),poll:async()=>({taskId:"music-task",task:mockMusicTask}),outputUrls:task=>[task.audio_url,...task.stems.map(row=>row.url)],download:async()=>{throw new Error("offline fixture must not download");}}});
const generatedMusic=await mockedMusicClient.generateInstrumental({prompt:"mocked",durationSec:8,includeDuration:true});assert.deepEqual(generatedMusic.urls,[mockMusicTask.audio_url]);assert.equal(generatedMusic.stems[0].name,"piano","provider stem output is excluded from ordinary candidate tracks and preserved as a stem");

const candidate = (cueId, requestIndex, outputIndex) => {
  const candidateId = `${cueId}-${requestIndex}-${outputIndex}`;
  const relative = `assets/audio/music/_review/candidates/${candidateId}.mp3`;
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${candidateId}\n`);
  return {
    candidateId,
    requestIndex,
    outputIndex,
    file: relative,
    fileSha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
    provider: "fixture",
    taskId: `task-${candidateId}`,
  };
};
const manifest = {
  schemaVersion: 2,
  status: "complete",
  episode,
  planSha256,
  producerRunId: "producer-run",
  requestedCandidatesPerCue: 2,
  generationContractSha256: contract,
  candidates: cues.map(cue => ({
    cueId: cue.id,
    completedRequestIndexes: [1, 2],
    candidates: [candidate(cue.id, 1, 1), candidate(cue.id, 2, 1)],
  })),
};
const stemBytes=Buffer.from("provider piano stem");const stemRelative="assets/audio/music/_review/candidates/stems/cue-a-1-1/piano.wav";fs.mkdirSync(path.dirname(path.join(root,stemRelative)),{recursive:true});fs.writeFileSync(path.join(root,stemRelative),stemBytes);manifest.candidates[0].candidates[0].stems=[{name:"piano",file:stemRelative,fileSha256:crypto.createHash("sha256").update(stemBytes).digest("hex"),providerSupplied:true}];
const valid = validateMusicCandidateManifest({root, manifest, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(valid.ok, true, valid.errors.join("\n"));

const incomplete = structuredClone(manifest);
incomplete.status = "in-progress";
incomplete.candidates[0].completedRequestIndexes = [1];
const incompleteResult = validateMusicCandidateManifest({root, manifest: incomplete, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(incompleteResult.ok, false);
assert(incompleteResult.errors.some(row => /incomplete/.test(row)));
const changedStem=structuredClone(manifest);fs.appendFileSync(path.join(root,changedStem.candidates[0].candidates[0].stems[0].file)," drift");const changedStemResult=validateMusicCandidateManifest({root,manifest:changedStem,episode,planSha256,generationContractSha256:contract,requestedCandidatesPerCue:2,generatedCueIds:cues.map(row=>row.id)});assert(changedStemResult.errors.some(row=>/provider stem hash changed/.test(row)),"provider stems are hash-bound and byte drift blocks the candidate batch");

const changed = structuredClone(manifest);
fs.appendFileSync(path.join(root, changed.candidates[0].candidates[0].file), "drift\n");
const changedResult = validateMusicCandidateManifest({root, manifest: changed, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(changedResult.ok, false);
assert(changedResult.errors.some(row => /hash changed/.test(row)));

const candidateRows=manifest.candidates[0].candidates;
const auditions=candidateRows.map((row,index)=>({candidateId:row.candidateId,fileSha256:row.fileSha256,auditioned:true,observedMusic:`Candidate ${index+1} has a clear, restrained piano motif with a soft pulse.`,reason:`Candidate ${index+1} sustains the intended motif but its transition energy is less coherent than the competing take.`,scorecard:{narrativeFit:8+index,motifContinuity:8,quality:9}}));
const comparative=compareMusicCandidates({candidateRows,auditions,scoreFields:["narrativeFit","motifContinuity","quality"]});
assert.equal(comparative.ok,true,"each candidate's audio hash and critique are required");
assert.equal(comparative.pick,null,"automatic winner selection stays disabled until an explicit pick exists");
assert.equal(comparative.rejected.length,2,"candidate-specific reasons cover every non-selected candidate");
assert.equal(compareMusicCandidates({candidateRows,auditions:auditions.slice(1),scoreFields:["narrativeFit"]}).ok,false,"a missing candidate audition blocks review");
assert.equal(compareMusicCandidates({candidateRows,auditions,pick:candidateRows[1].candidateId,scoreFields:["narrativeFit","motifContinuity","quality"]}).pick,candidateRows[1].candidateId,"a current explicit pick is preserved");
assert.equal(musicCueRightsRecord({id:"generated-cue",mode:"suno-generated"},{candidateId:"pick-01",provider:"fixture",model:"fixture-model",generatedAt:"2026-09-27T00:00:00Z",taskId:"task-01"}).rights.requestId,"task-01");
assert.equal(musicCueRightsRecord({id:"owned-cue",mode:"owned-library",rightsEvidence:"channel license record"}).rights.basis,"owned-library");
assert.equal(musicCueRightsRecord({id:"quiet-cue",mode:"silence",reason:"intentional silence under narration"}).rights.basis,"intentional-silence");
assert.throws(()=>musicCueRightsRecord({id:"unbound-cue",mode:"suno-generated"}),/no candidate rights record/);

removeTempDirSafe(root);
console.log("music candidate manifest: PASS");
