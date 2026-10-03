import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { ensureSotVoiceModel, isolateSotVoice } from "./lib/voice_isolation.mjs";

const require = createRequire(import.meta.url);
const root = process.cwd();
const python = path.join(root, "build", "runtime", "venv-cv", "Scripts", "python.exe");
assert.ok(fs.existsSync(python), "isolated CV Python environment must be installed");
const model = await ensureSotVoiceModel({ root });
const ffmpeg = process.env.FFMPEG_PATH || require("ffmpeg-static");
const sampleRate = 44100;
const duration = 7;
const samples = sampleRate * duration;
const pcm = Buffer.alloc(samples * 4);
for (let index = 0; index < samples; index++) {
  const time = index / sampleRate;
  const f0 = 126 + 13 * Math.sin(2 * Math.PI * 2.4 * time);
  const vowel = Math.floor(time * 1.7) % 4;
  const formants = [[720, 1250, 2650], [470, 920, 2350], [330, 2200, 3050], [610, 1510, 2550]][vowel];
  const syllable = 0.12 + 0.88 * Math.abs(Math.sin(2 * Math.PI * 2.2 * time));
  let speech = 0;
  for (let harmonic = 1; harmonic <= 30; harmonic++) {
    const frequency = harmonic * f0;
    const weight = formants.reduce((sum, center, index) => sum + [1.0, 0.72, 0.42][index] * Math.exp(-((frequency - center) ** 2) / (2 * [100, 145, 230][index] ** 2)), 0);
    speech += (weight / Math.sqrt(harmonic)) * Math.sin(2 * Math.PI * frequency * time);
  }
  speech *= 0.22 * syllable;
  const randomSeed = (Math.sin(index * 12.9898 + 78.233) * 43758.5453) % 1;
  const noise = randomSeed * 0.004;
  const music = 0.085 * Math.sin(2 * Math.PI * 9000 * time) + 0.035 * Math.sin(2 * Math.PI * 5000 * time);
  const value = Math.max(-0.95, Math.min(0.95, speech + noise + music));
  const integer = Math.round(value * 32767);
  pcm.writeInt16LE(integer, index * 4);
  pcm.writeInt16LE(integer, index * 4 + 2);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22); header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 4, 28);
header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "sot-isolation-test-"));
try {
  const input = path.join(temp, "synthetic-mix.wav");
  const output = path.join(temp, "synthetic-dialogue.wav");
  fs.writeFileSync(input, Buffer.concat([header, pcm]));
  const result = await isolateSotVoice({
    root, inputFile: input, outputFile: output, sotId: "synthetic-voice-mix", modelMetadata: model,
    python, ffmpegPath: ffmpeg, targetLufs: -18, referenceMusicHz: 9000,
  });
  console.log("synthetic SOT audio metrics:", JSON.stringify({ measuredLufs: result.measuredLufs, musicReductionDb: result.musicReductionDb, speechBandRetentionDb: result.speechBandRetentionDb }));
  assert.equal(result.status, "isolated");
  assert.equal(result.modelSha256, crypto.createHash("sha256").update(fs.readFileSync(model.modelPath)).digest("hex"));
  assert.match(result.modelLicense, /^MIT/);
  assert.ok(fs.existsSync(output));
  assert.ok(Math.abs(result.measuredLufs - (-18)) <= 3.5, "dialogue loudness should land near the target");
  assert.ok(result.musicReductionDb < -6, "the known synthetic music tone should be substantially reduced");
  assert.ok(result.speechBandRetentionDb > -30, "voice isolation must retain meaningful dialogue-band energy");
  assert.equal(result.musicReductionMethod, "known-synthetic-music-tone-projection");
  assert.equal(result.mixDirective.duckMusicDb, -18);
  assert.equal(result.mixDirective.sotId, "synthetic-voice-mix");
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
console.log("test_sot_voice_isolation: synthetic separation and loudness assertions passed");
