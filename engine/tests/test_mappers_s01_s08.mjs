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
const audioSha = "b".repeat(64);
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
  write(root, "PIPELINE_STATE.md", "# PIPELINE STATE\nfixture\n");
  write(root, "build/STAGE_STATUS.md", "# STAGE STATUS\n- Active or interrupted work\n- none\n");
  writeJson(root, "build/episode_cursor.json", { schemaVersion: 2, episode: EPISODE, stage: { id: "S01" }, nextAction: "continue fixture" });
  writeJson(root, ".codex/control-packet.json", { current_revision_sha: HEAD });
  writeJson(root, "build/production_mode.json", { mode: "fixture", episode: EPISODE, declaredAt: "2099-01-01T00:00:00.000Z" });
  writeJson(root, "production/SUPERVISOR_POLICY.json", { productionMode: "fixture" });
  write(root, "production/CHANNEL_PROFILE.md", "# Channel profile\n\n- Name: Fixture Channel\n- Primary audience: fixture viewers\n");
  writeJson(root, "production/FORMAT_DNA.json", { schemaVersion: 1, referenceClass: "fixture-format" });
  writeJson(root, "build/intelligence/channel_profile.json", { profile_mix: { documentary: 1 }, audience: { language: "en-US", knowledge_level: "fixture viewers" }, format: "fixture-format" });
  const preflight = { schemaVersion: 2, status: "PASS", episode: EPISODE, productionMode: "fixture", checks: 6, failedChecks: [] };
  const preflightText = `${JSON.stringify(preflight, null, 2)}\n`;
  write(root, "build/preflight_result.json", preflightText);
  writeJson(root, "build/preflight_pass.json", { schemaVersion: 2, episode: EPISODE, productionMode: "fixture", passedAt: "2099-01-01T00:00:00.000Z", checks: 6, preflightResultSha256: createHash("sha256").update(preflightText).digest("hex") });
  writeJson(root, "build/intake/EP###.json", { schemaVersion: 2, channel: "Fixture Channel", episode: EPISODE, inputs: { audio: { sha256: audioSha }, script: { sha256: scriptSha } } });
  writeJson(root, "build/intake/current_input_binding.json", { schemaVersion: 1, status: "bound", episode: EPISODE, jobId: "fixture-job", audio: { path: "assets/TH_Converted.mp3", sha256: audioSha, source: "fixture-audio.mp3" }, script: { path: `scripts/${EPISODE}/script.md`, sha256: scriptSha, source: "fixture-script.md" }, reservation: `production/reservations/${EPISODE}/reservation.json`, preparedAt: "2099-01-01T00:00:00.000Z", engineIdentity: "fixture-engine" });
  writeJson(root, "videos/EP###/build/transcript/audio.json", { text: scriptText, segments: [{ id: 0, start: 0, end: 1, text: scriptText, words: [] }], language: "en-US", engine: "fixture-transcriber", transcribed_at: "2099-01-01T00:00:00.000Z" });
  write(root, "scripts/EP###/script.md", scriptText);
  write(root, "scripts/EP###/narration.txt", scriptText);
  writeJson(root, "scripts/EP###/beats.json", { episode: EPISODE, beats: [{ id: "beat-1", narration: scriptText, approxDurationSec: 1, sourceIds: ["source-1"], visualAnchors: ["fixture"], queryFamilies: ["fixture"] }] });
  writeJson(root, "scripts/EP###/sources.json", { episode: EPISODE, sources: [{ id: "source-1", url: "https://example.test/source", title: "Fixture source", accessedAt: "2099-01-01", supports: ["fixture claim"] }] });
  writeJson(root, "scripts/EP###/pronunciations.json", { episode: EPISODE, entries: [{ term: "fixture", ipaOrPhonetic: "FIX-chur", note: "fixture pronunciation" }] });
  writeJson(root, "build/briefing_ack.json", { ranAt: "2099-01-01T00:00:00.000Z" });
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
