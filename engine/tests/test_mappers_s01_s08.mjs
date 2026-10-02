import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { baseStageInput, createEvidenceContext, EvidenceError } from "../adapters/evidence_context.mjs";
import * as S01Mapper from "../adapters/mappers/S01.mjs";
import * as S02Mapper from "../adapters/mappers/S02.mjs";
import * as S03Mapper from "../adapters/mappers/S03.mjs";
import * as S04Mapper from "../adapters/mappers/S04.mjs";
import * as S05Mapper from "../adapters/mappers/S05.mjs";
import * as S06Mapper from "../adapters/mappers/S06.mjs";
import * as S07Mapper from "../adapters/mappers/S07.mjs";
import * as S08Mapper from "../adapters/mappers/S08.mjs";
import { adaptRetainedS05, writeNarrationAlignmentArtifact } from "../../build/tools/lib/narration_alignment.mjs";
import { reconcileResume } from "../stages/S01/resume/resume_stage.mjs";
import { establishProductionMode } from "../stages/S02/production-mode/production_mode_stage.mjs";
import { runPreflight } from "../stages/S03/preflight/preflight_stage.mjs";
import { bindIntake } from "../stages/S04/intake/intake_stage.mjs";
import { transcribeNarration } from "../stages/S05/transcription/transcription_stage.mjs";
import { buildScriptEvidence } from "../stages/S06/script-and-evidence/script_evidence_stage.mjs";
import { createBriefing } from "../stages/S07/briefing/briefing_stage.mjs";
import { runMediaProviderPreflight } from "../stages/S08/media-provider-preflight/media_preflight_stage.mjs";

const EPISODE = "EP900";
const HEAD = "a".repeat(40);
const audioBytes = Buffer.from("fixture narration audio");
const audioSha = createHash("sha256").update(audioBytes).digest("hex");
const scriptText = "A complete fixture narration with an evidenced claim.";
const scriptSha = createHash("sha256").update(scriptText).digest("hex");

function write(root, relative, value) {
  const file = path.join(root, relative.replaceAll("EP###", EPISODE));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}

function writeJson(root, relative, value) {
  write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "engine-mappers-s01-s08-"));
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.writeFileSync(path.join(root, "assets", "TH_Converted.mp3"), audioBytes);
  write(root, "PIPELINE_STATE.md", "# PIPELINE STATE\nfixture\n");
  write(root, "build/STAGE_STATUS.md", "# STAGE STATUS\n- Active or interrupted work\n- none\n");
  writeJson(root, "build/episode_cursor.json", { schemaVersion: 2, episode: EPISODE, stage: { id: "S01" }, nextAction: "continue fixture" });
  writeJson(root, ".codex/control-packet.json", { current_revision_sha: HEAD });
  writeJson(root, "build/production_mode.json", { mode: "fixture", episode: EPISODE, channel: "Fixture Channel", profile: "documentary", declaredAt: "2099-01-01T00:00:00.000Z" });
  writeJson(root, "production/SUPERVISOR_POLICY.json", { productionMode: "fixture" });
  write(root, "production/CHANNEL_PROFILE.md", "# Channel profile\n\n- Name: Fixture Channel\n- Primary audience: fixture viewers\n");
  writeJson(root, "production/FORMAT_DNA.json", { schemaVersion: 1, referenceClass: "fixture-format" });
  writeJson(root, "build/intelligence/channel_profile.json", { profile_mix: { documentary: 1 }, audience: { language: "en-US", knowledge_level: "fixture viewers" }, format: "fixture-format" });
  const preflight = { schemaVersion: 2, status: "PASS", episode: EPISODE, productionMode: "fixture", checks: Object.fromEntries(["capabilities", "dependencies", "credentials", "gates", "storage", "providers"].map(name => [name, { status: "pass", detail: "fixture " + name + " passed" }])), failedChecks: [] };
  const preflightText = `${JSON.stringify(preflight, null, 2)}\n`;
  write(root, "build/preflight_result.json", preflightText);
  writeJson(root, "build/preflight_pass.json", { schemaVersion: 2, episode: EPISODE, productionMode: "fixture", passedAt: "2099-01-01T00:00:00.000Z", checks: 6, preflightResultSha256: createHash("sha256").update(preflightText).digest("hex") });
  writeJson(root, "build/intake/EP###.json", { schemaVersion: 2, channel: "Fixture Channel", episode: EPISODE, inputs: { audio: { sha256: audioSha, durationMs: 1200 }, script: { sha256: scriptSha } }, rights: { script: { basis: "operator-supplied-input" }, narration: { basis: "operator-supplied-input" } } });
  writeJson(root, "build/intake/current_input_binding.json", { schemaVersion: 1, status: "bound", episode: EPISODE, jobId: "fixture-job", audio: { path: "assets/TH_Converted.mp3", sha256: audioSha, source: "fixture-audio.mp3" }, script: { path: `scripts/${EPISODE}/script.md`, sha256: scriptSha, source: "fixture-script.md" }, reservation: `production/reservations/${EPISODE}/reservation.json`, preparedAt: "2099-01-01T00:00:00.000Z", engineIdentity: "fixture-engine" });
  const transcript = { text: scriptText, audioSha256: audioSha, audioDurationMs: 1200, sampleRateHz: 48000, audioFile: "assets/TH_Converted.mp3", segments: [{ id: 0, start: 0, end: 1.2, text: scriptText, words: [{ start: 0, end: 1.2, word: scriptText, confidence: 0.99 }] }], language: "en-US", engine: "fixture-transcriber", providerTranscriptId: "fixture-transcript-1", transcribed_at: "2099-01-01T00:00:00.000Z" };
  writeJson(root, "videos/EP###/build/transcript/audio.json", transcript);
  const alignment = adaptRetainedS05({ transcript, audio: { sha256: audioSha, durationMs: 1200, sampleRateHz: 48000 }, chapters: [], episodeId: EPISODE, engineCommit: HEAD });
  writeNarrationAlignmentArtifact({ root, episode: EPISODE, artifact: alignment });
  write(root, "scripts/EP###/script.md", scriptText);
  write(root, "scripts/EP###/narration.txt", scriptText);
  writeJson(root, "scripts/EP###/beats.json", { episode: EPISODE, beats: [{ id: "beat-1", narration: scriptText, approxDurationSec: 1, sourceIds: ["source-1"], visualAnchors: ["fixture"], queryFamilies: ["fixture"] }] });
  writeJson(root, "scripts/EP###/sources.json", { episode: EPISODE, sources: [{ id: "source-1", url: "https://example.test/source", title: "Fixture source", accessedAt: "2099-01-01", supports: ["fixture claim"] }] });
  writeJson(root, "scripts/EP###/pronunciations.json", { episode: EPISODE, entries: [{ term: "fixture", ipaOrPhonetic: "FIX-chur", note: "fixture pronunciation" }] });
  writeJson(root, "build/briefing_ack.json", { ranAt: "2099-01-01T00:00:00.000Z", policy: { channel: "Fixture Channel", audience: "fixture viewers", format: "fixture-format", language: "en-US" } });
  writeJson(root, "build/media_preflight_pass.json", { schemaVersion: 4, status: "PASS", episode: EPISODE, at: "2099-01-01T00:00:00.000Z", expiresAt: "2099-01-01T01:00:00.000Z", providers: [{ id: "fixture-provider", status: "pass", liveProbe: true, validatedShape: "fixture" }] });
  return root;
}

function context(root, prior = {}) {
  return createEvidenceContext({ root, episode: EPISODE, head: HEAD, identity: { runIdentity: "fixture-run", projectIdentity: "fixture-project", episodeIdentity: EPISODE }, prior });
}

function runEntry(stageId, ctx, mapped, entry) {
  return entry({ ...baseStageInput(stageId, ctx), ...mapped });
}

function minimalPrior(stageId) {
  const value = { stageId, status: "succeeded" };
  if (stageId === "S04") value.currentInputBinding = { audio: { sha256: audioSha } };
  if (stageId === "S07") value.brief = { policy: { channel: "Fixture Channel", audience: "fixture viewers", format: "fixture-format" } };
  return { [stageId]: value };
}

function runAll(root) {
  const results = {};
  let ctx = context(root);
  let mapped = S01Mapper.mapInput(ctx);
  results.S01 = runEntry("S01", ctx, mapped, reconcileResume);
  ctx = context(root, { S01: results.S01 }); mapped = S02Mapper.mapInput(ctx); results.S02 = runEntry("S02", ctx, mapped, establishProductionMode);
  ctx = context(root, { S02: results.S02 }); mapped = S03Mapper.mapInput(ctx); results.S03 = runEntry("S03", ctx, mapped, runPreflight);
  ctx = context(root, { S03: results.S03 }); mapped = S04Mapper.mapInput(ctx); results.S04 = runEntry("S04", ctx, mapped, bindIntake);
  ctx = context(root, { S04: results.S04 }); mapped = S05Mapper.mapInput(ctx); results.S05 = runEntry("S05", ctx, mapped, transcribeNarration);
  ctx = context(root, { S05: results.S05 }); mapped = S06Mapper.mapInput(ctx); results.S06 = runEntry("S06", ctx, mapped, buildScriptEvidence);
  ctx = context(root, { S06: results.S06 }); mapped = S07Mapper.mapInput(ctx); results.S07 = runEntry("S07", ctx, mapped, createBriefing);
  ctx = context(root, { S07: results.S07 }); mapped = S08Mapper.mapInput(ctx); results.S08 = runEntry("S08", ctx, mapped, runMediaProviderPreflight);
  return results;
}

for (const stageId of ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08"]) {
  test(`${stageId} mapper accepts complete producer-shaped fixture`, () => {
    const root = createFixture();
    try { assert.equal(runAll(root)[stageId].status, "succeeded"); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

const missingCases = [
  ["S01", "PIPELINE_STATE.md", S01Mapper, {}],
  ["S02", "build/production_mode.json", S02Mapper, { malformed: true }],
  ["S03", "build/preflight_pass.json", S03Mapper, {}],
  ["S04", "build/intake/current_input_binding.json", S04Mapper, { malformed: true }],
  ["S05", "videos/EP###/build/transcript/audio.json", S05Mapper, { malformed: true }],
  ["S06", "scripts/EP###/sources.json", S06Mapper, {}],
  ["S07", "build/briefing_ack.json", S07Mapper, { malformed: true }],
  ["S08", "build/media_preflight_pass.json", S08Mapper, {}]
];

for (const [stageId, relative, mapper, options] of missingCases) {
  test(`${stageId} rejects missing or malformed evidence`, async () => {
    const root = createFixture();
    try {
      const file = path.join(root, relative.replaceAll("EP###", EPISODE));
      if (options.malformed) fs.writeFileSync(file, "{ malformed");
      else fs.rmSync(file);
      await assert.rejects(async () => mapper.mapInput(context(root, minimalPrior(stageId === "S01" ? "" : `S0${Number(stageId.slice(1)) - 1}`))), (error) => error instanceof EvidenceError);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

test("S02 legacy mode evidence derives channel/profile only from configured files", () => {
  const root = createFixture();
  try {
    const mode = JSON.parse(fs.readFileSync(path.join(root, "build/production_mode.json"), "utf8"));
    delete mode.channel; delete mode.profile; writeJson(root, "build/production_mode.json", mode);
    const mapped = S02Mapper.mapInput(context(root, { S01: { status: "succeeded", stageId: "S01" } }));
    assert.equal(mapped.channel, "Fixture Channel");
    assert.equal(mapped.profile, "documentary");
    assert.equal(mapped.channelDerivedFrom, "production/CHANNEL_PROFILE.md");
    assert.equal(mapped.profileDerivedFrom, "build/intelligence/channel_profile.json");
    assert.deepEqual(mapped.derivedFrom, { channel: "production/CHANNEL_PROFILE.md", profile: "build/intelligence/channel_profile.json" });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("S03 consumes producer per-check results and preserves legacy aggregate derivation", () => {
  const root = createFixture();
  try {
    const resultFile = path.join(root, "build/preflight_result.json");
    const result = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    delete result.checks;
    writeJson(root, "build/preflight_result.json", result);
    const resultText = fs.readFileSync(resultFile, "utf8");
    const pass = JSON.parse(fs.readFileSync(path.join(root, "build/preflight_pass.json"), "utf8"));
    pass.preflightResultSha256 = createHash("sha256").update(resultText).digest("hex");
    writeJson(root, "build/preflight_pass.json", pass);
    const mapped = S03Mapper.mapInput(context(root, { S02: { status: "succeeded", stageId: "S02" } }));
    assert.equal(mapped.checks.providers.status, "pass");
    assert.equal(mapped.checks.providers.derivedFrom, "preflight_result.status");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("S04 blocks legacy intake without producer duration or rights", () => {
  const root = createFixture();
  try {
    const intakeFile = path.join(root, "build/intake/EP900.json");
    const intake = JSON.parse(fs.readFileSync(intakeFile, "utf8"));
    delete intake.inputs.audio.durationMs; delete intake.rights;
    writeJson(root, "build/intake/EP###.json", intake);
    assert.throws(() => S04Mapper.mapInput(context(root, { S03: { status: "succeeded", stageId: "S03" } })), (error) => error instanceof EvidenceError && error.reason === "contract_producer_mismatch");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("S05 uses validated word alignment as the sole timing source", () => {
  const root = createFixture();
  try {
    const mapped = S05Mapper.mapInput(context(root, { S04: { status: "succeeded", stageId: "S04", audio: { sha256: audioSha, durationMs: 1200 } } }));
    assert.equal(mapped.audio.durationMs, 1200);
    assert.equal(mapped.audio.sampleRateHz, 48000);
    assert.deepEqual(mapped.providerResult.transcript.segments, [{ startMs: 0, endMs: 1200, text: scriptText }]);
    assert.equal(mapped.providerResult.transcript.words[0].wordId, "w-000001");
    assert.throws(() => S05Mapper.mapInput(context(root, { S04: { status: "succeeded", stageId: "S04", audio: { sha256: audioSha, durationMs: 1500 } } })), (error) => error instanceof EvidenceError && error.reason === "evidence_inconsistent");
    assert.throws(() => S05Mapper.mapInput(context(root, { S04: { status: "succeeded", stageId: "S04", audio: { sha256: audioSha, durationMs: 0 } } })), (error) => error instanceof EvidenceError && error.reason === "contract_producer_mismatch");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("S07 consumes ack policy and rejects malformed producer policy", () => {
  const root = createFixture();
  try {
    const ackFile = path.join(root, "build/briefing_ack.json");
    const ack = JSON.parse(fs.readFileSync(ackFile, "utf8"));
    ack.policy = {}; writeJson(root, "build/briefing_ack.json", ack);
    assert.throws(() => S07Mapper.mapInput(context(root, { S06: { status: "succeeded", stageId: "S06" } })), (error) => error instanceof EvidenceError && error.reason === "contract_producer_mismatch");
    delete ack.policy; writeJson(root, "build/briefing_ack.json", ack);
    const mapped = S07Mapper.mapInput(context(root, { S06: { status: "succeeded", stageId: "S06" } }));
    assert.equal(mapped.policy.derivedFrom, "channel/profile/format config");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
