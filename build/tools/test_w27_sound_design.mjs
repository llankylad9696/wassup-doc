#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { AMBIENCE_ROLES, chooseAmbienceRole, planAmbienceBeds, resolveSonicIdentity, scoreAmbienceRoles } from "./lib/ambience_planner.mjs";
import { buildAmbiencePrompt } from "./generate_ambience_ai33.mjs";
import { deriveSemanticCues } from "./lib/sfx_cues.mjs";
import { autoPlaceSfx } from "./lib/sfx_autoplace.mjs";
import { buildAudioMixPlan } from "./lib/audio_timeline.mjs";
import { AUDIO_QA_TARGETS, measureSpeechBandLufs, measureSpeechBandWindow, remediateVoiceFirst, validateAudioMetrics, AudioQaError } from "./lib/audio_qa.mjs";
import { NARRATION_ALIGNMENT_SCHEMA_VERSION, NARRATION_ALIGNMENT_VALIDATOR_ID } from "./lib/narration_alignment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

assert.equal(AMBIENCE_ROLES.length, 23);
assert.equal(chooseAmbienceRole({ entities: ["sonar buoy"], location: "deep sea trench", narration: "a signal below the ocean" }), "ocean-deep-sea");
const evidence = scoreAmbienceRoles({ entities: ["court hearing"], location: "office", text: "a document on a desk", treatmentId: "stat-callout" });
assert.equal(evidence.selected.role, "office-courtroom");
assert(evidence.selected.evidence.some(row => row.field === "entities"));
assert(evidence.selected.evidence.some(row => row.field === "location"));
const tie = scoreAmbienceRoles({ text: "quiet scene" }, { look: { sfxPalette: ["forest"] } });
assert.equal(tie.selected.role, "forest", "palette only resolves an otherwise equal score");
const beds = planAmbienceBeds([
  { id: "a", startSec: 0, durationSec: 4, location: "river valley" },
  { id: "b", startSec: 4, durationSec: 4, text: "a city street and downtown traffic" },
  { id: "c", startSec: 8, durationSec: 8, location: "city street" },
]);
assert.deepEqual(beds.beds.slice(0, 2).map(row => row.role), ["river", "river"]);
assert.equal(beds.beds[1].roleDecision.reason, "hysteresis-minimum-bed-span");
assert.equal(beds.beds[2].role, "city");
assert(beds.beds.every(row => row.evidence.length > 0));

const genericIdentity = resolveSonicIdentity({ domainStrategy: { id: "generic" } });
assert.equal(genericIdentity.id, "documentary-neutral");
assert.equal(genericIdentity.sfxCharacter, "restrained-documentary");
const genericAmbiencePrompt = buildAmbiencePrompt({ role: "office-courtroom", durationSec: 8, sonicIdentity: genericIdentity });
assert.match(genericAmbiencePrompt, /office-courtroom/i);
assert(genericAmbiencePrompt.length > 20, "generic ambience prompt retains usable scene detail");

assert.deepEqual(deriveSemanticCues({ beat: { location: "deep sea", subject: "sonar buoy" }, durationSec: 4 })[0].kind, "sonar-ping");
assert.deepEqual(deriveSemanticCues({ beat: { treatmentId: "document", subject: "court filing" }, durationSec: 4 })[0].kind, "paper-rustle");
const sfx = autoPlaceSfx({
  episode: `EP${"9".repeat(2)}0`,
  beats: [
    { id: "map", startSec: 0, durationSec: 4, treatmentId: "map-route", subject: "deep sea sonar" },
    { id: "doc", startSec: 4, durationSec: 4, treatmentId: "document", subject: "court filing" },
    { id: "records", startSec: 8, durationSec: 4, treatmentId: "callout", subject: "archive index" },
  ],
  transcript: {
    artifactType: "NarrationAlignmentV1", schemaVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
    audio: { sha256: "a".repeat(64), durationMs: 12000, sampleRateHz: 48000 },
    words: [0, 4, 8].map((start, index) => ({ wordId: `w-${String(index + 1).padStart(6, "0")}`, text: "fixture", startMs: start * 1000 + 200, endMs: start * 1000 + 600, confidence: 0.99 })),
    chapters: [],
    provenance: { source: "S05", retained: true, sourceArtifactPath: `videos/EP${"9".repeat(2)}0/build/transcript/audio.json`, sourceArtifactHash: "b".repeat(64), adapter: NARRATION_ALIGNMENT_VALIDATOR_ID, adapterVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION, engineCommit: "c".repeat(40), inputFingerprint: "d".repeat(64) },
  },
  library: { cues: [], review: { reviewedCueNames: [] } },
  look: { sonicIdentity: { densityCap: 6, intensity: 0.8 } },
  maxPerMinute: 20,
  root: process.cwd(),
});
assert(sfx.cues.some(row => row.kind === "sonar-ping"));
assert(sfx.cues.some(row => row.kind === "paper-rustle"));
for (let index = 1; index < sfx.cues.length; index += 1) assert(sfx.cues[index].startSec - sfx.cues[index - 1].startSec >= 0.4);

const mix = buildAudioMixPlan({ files: [{ path: "voice.wav" }], cues: [{ mode: "owned-library", startSec: 0, endSec: 4, inputIndex: 1, integratedLufs: -18, duckDb: -8 }] }, { files: [{ path: "sfx.wav" }], cues: [{ startSec: 2, durationSeconds: .2, volume: .3, duckDb: -6 }] }, { files: [{ path: "amb.wav" }], cues: [{ startSec: 0, endSec: 4, levelDb: -30 }] });
assert.match(mix.filterComplex, /equalizer=f=1000/);
assert.match(mix.filterComplex, /sidechaincompress/);
assert.deepEqual(mix.voiceFirst, { speechBand: [1000, 4000], bedSpeechBandCarveDb: -6, bedUnderVoDb: 20, sfxOverlapUnderVoPeakDb: 6, maxRemediationIterations: 3, measurement: "ffmpeg-bandpass-ebur128" });
assert.equal(AUDIO_QA_TARGETS.voDominanceDb, 12);
assert.equal(AUDIO_QA_TARGETS.minVoBedUnderDb, 18);
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ voDominanceDb: 11, bedUnderVoDb: 18, sfxUnderVoPeakDb: 6 }] }), error => error.code === "audio-qa-vo-masked");
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ voDominanceDb: 12, bedUnderVoDb: 17, sfxUnderVoPeakDb: 6 }] }), error => error.code === "audio-qa-bed-under-vo");
assert.throws(() => validateAudioMetrics({ integratedLufs: -14, truePeakDbtp: -1, windows: [{ voDominanceDb: 12, bedUnderVoDb: 20, sfxUnderVoPeakDb: 5 }] }), error => error.code === "audio-qa-sfx-over-vo");

const root = makeTestTempDir("w27-audio-");
const vo = path.join(root, "vo.wav");
const bed = path.join(root, "bed.wav");
for (const [file, filter] of [[vo, "anoisesrc=color=pink:duration=2,bandpass=f=2000:w=3000,volume=20"], [bed, "anoisesrc=color=pink:duration=2,bandpass=f=2000:w=3000,volume=0.2"]]) {
  const result = spawnSync(ffmpegPath, ["-y", "-f", "lavfi", "-i", filter, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", file], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}
const voMeasure = measureSpeechBandLufs(vo, { ffmpegPath });
const bedMeasure = measureSpeechBandLufs(bed, { ffmpegPath });
assert(Number.isFinite(voMeasure.lufs) && Number.isFinite(bedMeasure.lufs));
const window = measureSpeechBandWindow({ voFile: vo, bedFile: bed, sfxFile: bed, ffmpegPath });
assert(window.voDominanceDb > 12, `measured VO dominance ${window.voDominanceDb} dB must exceed 12 dB`);
let remediatedMeasurements = 0;
const remediated = remediateVoiceFirst({ elements: [{ id: "bed", type: "bed", gain: 1 }], measure: rows => { remediatedMeasurements += 1; return { integratedLufs: -14, truePeakDbtp: -1, clipping: false, windows: [{ voDominanceDb: rows[0].gain < 1 ? 14 : 8, bedUnderVoDb: rows[0].gain < 1 ? 20 : 10 }] }; } });
assert.equal(remediated.status, "PASS");
assert.equal(remediatedMeasurements, 2);
assert(remediated.elements[0].gain < 1);
assert.throws(() => remediateVoiceFirst({ elements: [{ id: "stubborn", type: "bed", gain: 1 }], measure: () => ({ integratedLufs: -14, truePeakDbtp: -1, clipping: false, windows: [{ voDominanceDb: 2, bedUnderVoDb: 2 }] }) }), error => error instanceof AudioQaError && error.code === "audio-qa-remediation-exhausted");
removeTempDirSafe(root);
console.log(`test_w27_sound_design: PASS (measured VO ${voMeasure.lufs.toFixed(2)} LUFS, bed ${bedMeasure.lufs.toFixed(2)} LUFS, dominance ${window.voDominanceDb.toFixed(2)} dB)`);
