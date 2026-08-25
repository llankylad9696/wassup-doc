#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  musicGenerationContractSha256,
  validateMusicCandidateManifest,
} from "./lib/music_candidate_manifest.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "music-candidate-manifest-"));
const episode = "EP906";
const planSha256 = "a".repeat(64);
const cues = [
  {id: "cue-a", prompt: "Instrumental underscore for cue A"},
  {id: "cue-b", prompt: "Instrumental underscore for cue B"},
];
const contract = musicGenerationContractSha256({episode, planSha256, requestedCandidatesPerCue: 2, cues});
assert.match(contract, /^[a-f0-9]{64}$/);
assert.notEqual(contract, musicGenerationContractSha256({episode, planSha256, requestedCandidatesPerCue: 3, cues}), "request count changes the generation contract");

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
const valid = validateMusicCandidateManifest({root, manifest, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(valid.ok, true, valid.errors.join("\n"));

const incomplete = structuredClone(manifest);
incomplete.status = "in-progress";
incomplete.candidates[0].completedRequestIndexes = [1];
const incompleteResult = validateMusicCandidateManifest({root, manifest: incomplete, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(incompleteResult.ok, false);
assert(incompleteResult.errors.some(row => /incomplete/.test(row)));

const changed = structuredClone(manifest);
fs.appendFileSync(path.join(root, changed.candidates[0].candidates[0].file), "drift\n");
const changedResult = validateMusicCandidateManifest({root, manifest: changed, episode, planSha256, generationContractSha256: contract, requestedCandidatesPerCue: 2, generatedCueIds: cues.map(row => row.id)});
assert.equal(changedResult.ok, false);
assert(changedResult.errors.some(row => /hash changed/.test(row)));

fs.rmSync(root, {recursive: true, force: true});
console.log("music candidate manifest: PASS");
