#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { assertAmbiencePromptSafe, buildAmbiencePrompt, AmbiencePromptSafetyError, generateAmbienceBeds, validateAmbienceReview } from "./generate_ambience_ai33.mjs";
import { evictAmbienceFiles, requireMusicTaskModel } from "./lib/ai33_music_client.mjs";
import { planAmbienceBeds, resolveAmbienceSource } from "./lib/ambience_planner.mjs";
import { loadDiskBudgetConfig } from "./lib/disk_budget.mjs";
import { spawnSync } from "node:child_process";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("ambience-generation-");
const epA = ["EP", "901"].join(""), epB = ["EP", "902"].join(""), epC = ["EP", "903"].join("");
const write = (relative, bytes) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); return file; };
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const fixtureAudio = (relative, frequency = 110) => {
  const out = write(relative, "");
  const result = spawnSync(ffmpegPath, ["-y", "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=1`, "-c:a", "pcm_s16le", out], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return out;
};
const plan = planAmbienceBeds([{ id: "scene-a", role: "river", startSec: 0, durationSec: 4 }, { id: "scene-b", role: "river", startSec: 4, durationSec: 7 }]);
const safe = buildAmbiencePrompt({ role: "river", durationSec: 7, descriptors: ["deep", "slow evolving pads", "distant low rumble", "no percussion"] });
assert.match(safe, /instrumental/i);
assert.match(buildAmbiencePrompt({ role: "river", durationSec: 7, descriptors: "deep sub-bass drone, slow evolving pads, distant low rumble, no percussion" }), /deep sub-bass drone/);
assert.throws(() => requireMusicTaskModel({ createdAt: "2026-09-23T00:00:00.000Z" }, "missing-model-task"), /model identity/);
await assert.rejects(() => generateAmbienceBeds({ root, episode: epA, plan, producerRunId: "p", reviewerRunId: "r", outputDir: path.join(root, "build/runtime/media-cache/ambience", epA, "missing-time"), ai33: { generateInstrumental: async () => ({ task: {}, taskId: "missing-time", requestId: "missing-time", urls: [] }) } }), error => error.code === "ai33-model-missing" || error.code === "ai33-generated-at-missing");
for (const bad of ["in the style of Taylor Swift", "a verse with lyrics: stay with me", "Adele inspired", "Disney film atmosphere"]) assert.throws(() => buildAmbiencePrompt({ role: "river", durationSec: 4, descriptors: [bad] }), error => error instanceof AmbiencePromptSafetyError);
assert.deepEqual(validateAmbienceReview({ auditioned: true, reviewerRunId: "review", observedAudio: "steady low texture with no abrupt change", checks: { noVocalsOrLyrics: true, noRecognizableMelody: true, steadyUnderNarration: true, noAbruptTransients: true, loopSeamPass: true } }, { producerRunId: "producer", reviewerRunId: "review" }).ok, true);
assert.equal(validateAmbienceReview({ auditioned: true, reviewerRunId: "review", observedAudio: "steady low texture with no abrupt change", checks: { noVocalsOrLyrics: false } }, { producerRunId: "producer", reviewerRunId: "review" }).code, "ambience-review-failed");
assert.throws(() => assertAmbiencePromptSafe("instrumental bed for Taylor Swift"), error => error instanceof AmbiencePromptSafetyError);
assert.throws(() => assertAmbiencePromptSafe("instrumental bed for ADELE"), error => error instanceof AmbiencePromptSafetyError);

let calls = 0;
const generated = await generateAmbienceBeds({ root, episode: epA, plan, producerRunId: "producer-901", reviewerRunId: "review-901", policy: { maxGenerationsPerRole: 2, maxGenerationsPerEpisode: 8 }, outputDir: path.join(root, "build/runtime/media-cache/ambience", epA, "run"), ai33: {
  async generateInstrumental({ prompt, durationSec, includeDuration }) { assert([7,8].includes(durationSec)); assert.equal(includeDuration, true); calls += 1; const file = fixtureAudio(`build/runtime/media-cache/ambience/${epA}/run/source-${calls}.wav`, 100 + calls); return { task: { model: "suno-fixture", createdAt: "2026-09-23T00:00:00.000Z" }, taskId: `task-${calls}`, requestId: `task-${calls}`, model: "suno-fixture", generatedAt: "2026-09-23T00:00:00.000Z", urls: [`https://fixture.test/source-${calls}.wav`], prompt, file }; },
  async download(_url, destination) { const source = path.join(root, "build/runtime/media-cache/ambience", epA, "run", `source-${calls}.wav`); fs.copyFileSync(source, destination); },
}, reviewer: async ({ file }) => ({ auditioned: true, reviewerRunId: "review-901", observedAudio: "steady low texture suitable under narration", checks: { noVocalsOrLyrics: true, noRecognizableMelody: true, steadyUnderNarration: true, noAbruptTransients: true, loopSeamPass: true }, file }) });
assert.equal(generated.roles[0].source, "ai33-reviewed-generated");
assert.equal(calls, 2, "scene ambience and the dedicated room-tone source are generated once per role");
assert.equal(generated.roomToneBed, true);
assert(generated.beds.some(row => row.roomTone && row.startSec === 0 && row.endSec === 11), "room-tone candidate covers the full episode timeline");
assert.match(generated.beds[0].provenance.promptSha256, /^[a-f0-9]{64}$/);
assert.equal(generated.beds[0].provenance.model, "suno-fixture");

let retryCalls = 0;
const fallbackFile = fixtureAudio("fallback.wav", 220);
const retried = await generateAmbienceBeds({ root, episode: epB, plan: planAmbienceBeds([{ id: "scene", role: "forest", durationSec: 3 }]), producerRunId: "producer-902", reviewerRunId: "review-902", policy: { maxGenerationsPerRole: 2, maxGenerationsPerEpisode: 8 }, outputDir: path.join(root, "build/runtime/media-cache/ambience", epB, "run"), ai33: {
  async generateInstrumental() { retryCalls += 1; const file = fixtureAudio(`build/runtime/media-cache/ambience/${epB}/run/source-${retryCalls}.wav`, 120 + retryCalls); return { task: { model: "suno-fixture", createdAt: "2026-09-23T00:00:00.000Z" }, taskId: `retry-${retryCalls}`, requestId: `retry-${retryCalls}`, model: "suno-fixture", generatedAt: "2026-09-23T00:00:00.000Z", urls: [`https://fixture.test/retry-${retryCalls}.wav`] }; },
  async download(_url, destination) { fs.copyFileSync(path.join(root, "build/runtime/media-cache/ambience", epB, "run", `source-${retryCalls}.wav`), destination); },
}, reviewer: async () => ({ auditioned: true, reviewerRunId: "review-902", observedAudio: "fails the ambient review", checks: { noVocalsOrLyrics: true, noRecognizableMelody: false, steadyUnderNarration: true, noAbruptTransients: true, loopSeamPass: true } }), fallbackResolvers: { channelKit: async () => ({ file: fallbackFile, fileSha256: hash(fallbackFile), license: "owned", approved: true }) } });
assert.equal(retryCalls, 4, "each used role gets at most one regeneration, including room tone");
assert.equal(retried.roles[0].status, "fallback");
assert.equal(retried.roles[0].reason.code, "ambience-review-failed");

const capRoles = ["city", "forest", "river", "ocean-deep-sea", "space-room-tone"].map((role, i) => ({ id: `s${i}`, role, durationSec: 1 }));
const capped = await generateAmbienceBeds({
  root,
  episode: epC,
  plan: planAmbienceBeds(capRoles),
  policy: { maxGenerationsPerRole: 2, maxGenerationsPerEpisode: 8 },
  outputDir: path.join(root, "build/runtime/media-cache/ambience", epC, "run"),
  producerRunId: "p",
  reviewerRunId: "r",
  ai33: {
    async generateInstrumental() { const n = (this.calls = (this.calls || 0) + 1); const file = fixtureAudio(`build/runtime/media-cache/ambience/${epC}/run/source-${n}.wav`, 140 + n); return { task: { model: "suno-fixture", createdAt: "2026-09-23T00:00:00.000Z" }, taskId: `cap-${n}`, requestId: `cap-${n}`, model: "suno-fixture", generatedAt: "2026-09-23T00:00:00.000Z", urls: [`https://fixture.test/cap-${n}.wav`] }; },
    async download(_url, destination) { const n = this.calls; fs.copyFileSync(path.join(root, "build/runtime/media-cache/ambience", epC, "run", `source-${n}.wav`), destination); },
  },
  reviewer: async () => ({ auditioned: true, reviewerRunId: "r", observedAudio: "fails every review", checks: { noVocalsOrLyrics: true, noRecognizableMelody: false, steadyUnderNarration: true, noAbruptTransients: true, loopSeamPass: true } }),
});
assert.equal(capped.generationAttempts, 8, "episode cap prevents a ninth AI33 generation");
assert(capped.roles.some(row => row.reason?.code === "ambience-generation-cap"), "cap is preserved as a typed fallback reason");
assert.equal((await resolveAmbienceSource({ role: "river" }, { generated: async () => ({ license: "generated", marker: "first", approved: true }), channelKit: async () => ({ license: "user-owned", marker: "second", approved: true }) })).source, "ai33-reviewed-generated");
assert.equal((await resolveAmbienceSource({ role: "river" }, { channelKit: async () => ({ license: "owned", marker: "unreviewed" }) })).source, "unresolved");
await assert.rejects(() => generateAmbienceBeds({ root, episode: epA, plan, producerRunId: "producer-reuse", reviewerRunId: "review-reuse", outputDir: path.join(root, "build/runtime/media-cache/ambience", epA, "run"), ai33: { generateInstrumental: async () => { throw new Error("must not reuse output"); } } }), error => error.code === "ambience-output-reuse");
await assert.rejects(() => generateAmbienceBeds({ root, episode: epB, plan, producerRunId: "producer-cross-episode", reviewerRunId: "review-cross-episode", outputDir: path.join(root, "build/runtime/media-cache/ambience", epA, "new-run"), ai33: { generateInstrumental: async () => { throw new Error("must not cross episode"); } } }), error => error.code === "ambience-output-episode-mismatch");

const transient = fixtureAudio(`build/runtime/media-cache/ambience/${epA}/evict.wav`, 330);
const eviction = evictAmbienceFiles({ root, episode: epA, files: [transient], stage: "S25-audio-mix" });
assert.equal(eviction.ok, true);
assert.equal(fs.existsSync(transient), false, "generated bed is evicted after mix");
assert.match(fs.readFileSync(path.join(root, "build/disk_budget_ledger.jsonl"), "utf8"), /S25-audio-mix/);
assert.equal(loadDiskBudgetConfig(root).lifetimePolicies["transient-candidate"].evictAfter, "review-verdict");
removeTempDirSafe(root);
console.log("test_ambience_generation: PASS");
