#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  sfxCueContractSha256,
  sfxGenerationContractSha256,
  validateSfxGenerationManifest,
} from "./lib/sfx_generation_manifest.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("sfx-generation-manifest-");
const episode = "EP907";
const planSha256 = "b".repeat(64);
const cues = [
  {name: "door-impact", text: "A short heavy wooden door impact in a quiet hallway", durationSeconds: 3, promptInfluence: 0.4, startSec: 4, volume: 0.5, beatId: "beat-a", priorMissEvidence: ["owned miss", "archive miss"]},
  {name: "paper-rustle", text: "Subtle paper rustling close to the microphone without voices", durationSeconds: 2, promptInfluence: 0.3, startSec: 9, volume: 0.3, beatId: "beat-b", priorMissEvidence: ["owned miss", "archive miss"]},
];
const contract = sfxGenerationContractSha256({episode, planSha256, cues});
assert.match(contract, /^[a-f0-9]{64}$/);
assert.notEqual(contract, sfxGenerationContractSha256({episode, planSha256, cues: [{...cues[0], text: `${cues[0].text} changed`}, cues[1]]}));

const rows = cues.map(cue => {
  const relative = `assets/audio/sfx/${cue.name}.mp3`;
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${cue.name}\n`);
  return {
    name: cue.name,
    file: relative,
    fileSha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
    cueContractSha256: sfxCueContractSha256(cue),
    status: "unreviewed",
  };
});
const manifest = {schemaVersion: 2, status: "complete", episode, planSha256, generationContractSha256: contract, producerRunId: "producer-run", cues: rows};
const valid = validateSfxGenerationManifest({root, manifest, episode, planSha256, generationContractSha256: contract, cues});
assert.equal(valid.ok, true, valid.errors.join("\n"));

const incomplete = structuredClone(manifest);
incomplete.status = "in-progress";
assert.equal(validateSfxGenerationManifest({root, manifest: incomplete, episode, planSha256, generationContractSha256: contract, cues}).ok, false);

const drifted = structuredClone(manifest);
fs.appendFileSync(path.join(root, drifted.cues[0].file), "drift\n");
const drift = validateSfxGenerationManifest({root, manifest: drifted, episode, planSha256, generationContractSha256: contract, cues});
assert.equal(drift.ok, false);
assert(drift.errors.some(row => /hash changed/.test(row)));

removeTempDirSafe(root);
console.log("sfx generation manifest: PASS");
