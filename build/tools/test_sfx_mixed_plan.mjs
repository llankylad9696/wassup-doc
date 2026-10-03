#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildAudioMixPlan, validateSfxAutoplace } from "./lib/audio_timeline.mjs";
import { sfxGenerationContractSha256, sfxCueContractSha256, validateSfxGenerationManifest } from "./lib/sfx_generation_manifest.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const producer = fs.readFileSync(path.join(process.cwd(), "build/tools/generate_sfx_ai33.mjs"), "utf8");
assert(/generatedCues=plan\.cues\.filter/.test(producer));
assert(/legacyClientGuard=plan\.cues\.length\?createAi33Client:null/.test(producer));

const root = makeTestTempDir("sfx-mixed-plan-");
const episode = ["EP", "901"].join("");
const owned = path.join(root, "owned.wav"); fs.writeFileSync(owned, "owned-bytes");
const ownedHash = crypto.createHash("sha256").update(fs.readFileSync(owned)).digest("hex");
const library = { review: { reviewedCueNames: ["kit-hit"] }, cues: [{ name: "kit-hit", status: "approved", file: "owned.wav", fileSha256: ownedHash, sha256: ownedHash }] };
const autoplaceFile = path.join(root, "autoplace.json");
fs.writeFileSync(autoplaceFile, JSON.stringify({ schemaVersion: 1, episode, cues: [{ name: "hit-beat", libraryCueName: "kit-hit", mode: "owned-library", status: "selected-owned", file: "owned.wav", fileSha256: ownedHash, startSec: 0.2, durationSeconds: 0.4, volume: 0.3 }] }));
const libraryFile = path.join(root, "library.json"); fs.writeFileSync(libraryFile, JSON.stringify(library));
const ownedPlan = validateSfxAutoplace({ root, episode, autoplaceFile: path.relative(root, autoplaceFile), libraryFile: path.relative(root, libraryFile) });
assert.equal(ownedPlan.cues.length, 1);
const mix = buildAudioMixPlan({ files: [], cues: [] }, ownedPlan);
assert.equal(mix.inputs.length, 1);
assert(mix.filterComplex.includes("sfx_0"));

const generated = [{ name: "generated-hit", text: "A restrained documentary impact hit with no voice", durationSeconds: 1, promptInfluence: .3, startSec: 1, volume: .3, beatId: "beat", priorMissEvidence: ["owned library miss: no approved cue", "Freesound provider miss: no suitable CC0 result"] }];
const contract = sfxGenerationContractSha256({ episode, planSha256: "a".repeat(64), cues: generated });
const generatedFile = path.join(root, "generated.mp3"); fs.writeFileSync(generatedFile, "generated");
const row = { name: generated[0].name, file: "generated.mp3", fileSha256: crypto.createHash("sha256").update(fs.readFileSync(generatedFile)).digest("hex"), cueContractSha256: sfxCueContractSha256(generated[0]) };
assert.equal(validateSfxGenerationManifest({ root, manifest: { schemaVersion: 2, status: "complete", episode, planSha256: "a".repeat(64), generationContractSha256: contract, producerRunId: "producer", cues: [row] }, episode, planSha256: "a".repeat(64), generationContractSha256: contract, cues: generated }).ok, true);
removeTempDirSafe(root);
console.log("test_sfx_mixed_plan: PASS");
