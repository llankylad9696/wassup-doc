import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createEvidenceContext, baseStageInput, EvidenceError } from "../adapters/evidence_context.mjs";
import * as S17Mapper from "../adapters/mappers/S17.mjs";
import * as S18Mapper from "../adapters/mappers/S18.mjs";
import * as S19Mapper from "../adapters/mappers/S19.mjs";
import * as S20Mapper from "../adapters/mappers/S20.mjs";
import * as S21Mapper from "../adapters/mappers/S21.mjs";
import * as S22Mapper from "../adapters/mappers/S22.mjs";
import { runGeneratedResiduals } from "../stages/S17/generated-residuals/generated_residuals_stage.mjs";
import { runMediaCensus } from "../stages/S18/media-census/media_census_stage.mjs";
import { runMusic } from "../stages/S19/music/music_stage.mjs";
import { runSfx } from "../stages/S20/sfx/sfx_stage.mjs";
import { runStoryboard } from "../stages/S21/storyboard-cycles/storyboard_stage.mjs";
import { runBridge } from "../stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs";
import {makeTestTempDir} from "../../build/tools/lib/test_temp.mjs";

const EPISODE = "EP900";
const HEAD = "a".repeat(40);
const HASH = (char) => char.repeat(64);
const identity = { runIdentity: "w08-c-test", projectIdentity: "mapper-fixture", episodeIdentity: EPISODE };

function fixture() {
  return makeTestTempDir("w08-c-mappers-");
}

function put(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

function fileHash(root, relative) {
  return crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
}

function context(root, prior = {}) {
  return createEvidenceContext({ root, episode: EPISODE, head: HEAD, identity, prior });
}

function prior(stageId, fields = {}) {
  return { stageId, status: "succeeded", episodeIdentity: EPISODE, ...fields };
}

function run(stageId, ctx, mapped, entry) {
  return entry({ ...baseStageInput(stageId, ctx), ...mapped });
}

function evidenceError(fn, reason) {
  assert.throws(fn, (error) => error instanceof EvidenceError && error.reason === reason);
}

test("S17 mapper handles the valid no-residual branch and partial evidence blocks", () => {
  const root = fixture();
  const priorState = { S16: prior("S16", { manifest: { selections: [] }, manifestHash: HASH("1") }) };
  const ctx = context(root, priorState);
  const mapped = S17Mapper.mapInput(ctx);
  const result = run("S17", ctx, mapped, runGeneratedResiduals);
  assert.equal(result.status, "succeeded");
  assert.equal(result.noResiduals, true);
  put(root, "assets/generated/generated_image_manifest.json", { episode: EPISODE, assets: [] });
  evidenceError(() => S17Mapper.mapInput(context(root, priorState)), "evidence_missing");
});

test("S17 mapper consumes generated rights, provenance, and terminal eligibility, then blocks missing rights", () => {
  const root = fixture();
  const priorState = { S16: prior("S16", { manifest: { selections: [] }, manifestHash: HASH("1") }) };
  put(root, "assets/history/_review/terminal_miss_attestation.json", { schemaVersion: 1, episode: EPISODE, terminalMisses: [{ name: "generated-1", beatId: "beat-1", allocationId: "a1" }] });
  put(root, "assets/generated/generated_image_manifest.json", {
    schemaVersion: 1,
    episode: EPISODE,
    assets: [{
      name: "generated-1", episode: EPISODE, beatId: "beat-1", allocationId: "a1", fileSha256: HASH("2"),
      rights: { basis: "generated", provider: "image-provider", model: "gpt-image-2", generatedAt: "2026-01-01T00:00:00.000Z", promptSha256: HASH("3") },
      provenance: { basis: "generated", provider: "image-provider", model: "gpt-image-2", generatedAt: "2026-01-01T00:00:00.000Z", requestId: "request-1" },
      terminalAttested: true, generationEligible: true,
      terminalEligibility: { path: "assets/history/_review/terminal_miss_attestation.json", sha256: fileHash(root, "assets/history/_review/terminal_miss_attestation.json"), episode: EPISODE }
    }]
  });
  put(root, "assets/generated/_review/generated_review_attestation.json", { schemaVersion: 1, episode: EPISODE, itemNames: ["generated-1"], manifest: "assets/generated/generated_image_manifest.json", manifestSha256: fileHash(root, "assets/generated/generated_image_manifest.json") });
  const mapped = S17Mapper.mapInput(context(root, priorState));
  assert.equal(mapped.residuals[0].rights.model, "gpt-image-2");
  assert.equal(mapped.residuals[0].provenance.requestId, "request-1");
  assert.equal(mapped.residuals[0].terminalEligibility.episode, EPISODE);
  assert.equal(run("S17", context(root, priorState), mapped, runGeneratedResiduals).status, "succeeded");

  const manifest = JSON.parse(fs.readFileSync(path.join(root, "assets/generated/generated_image_manifest.json"), "utf8"));
  delete manifest.assets[0].rights.model;
  put(root, "assets/generated/generated_image_manifest.json", manifest);
  const attestation = JSON.parse(fs.readFileSync(path.join(root, "assets/generated/_review/generated_review_attestation.json"), "utf8"));
  attestation.manifestSha256 = fileHash(root, "assets/generated/generated_image_manifest.json");
  put(root, "assets/generated/_review/generated_review_attestation.json", attestation);
  evidenceError(() => S17Mapper.mapInput(context(root, priorState)), "contract_producer_mismatch");
});

test("S18 mapper projects the ready producer census into the engine inputs", () => {
  const root = fixture();
  put(root, "build/storyboard/media_census.json", { schemaVersion: 3, episode: EPISODE, durationSec: 2, status: "ready", allocations: [{ allocationId: "a1" }] });
  const priorState = {
    S09: prior("S09", { durationMs: 2000, allocations: [{ id: "a1", startMs: 0, endMs: 2000 }] }),
    S16: prior("S16", { manifest: { selections: [{ allocationId: "a1" }] }, manifestHash: HASH("1") }),
    S17: prior("S17", { generatedManifestHash: HASH("2"), manifest: { generated: [] } })
  };
  const ctx = context(root, priorState);
  const mapped = S18Mapper.mapInput(ctx);
  const result = run("S18", ctx, mapped, runMediaCensus);
  assert.equal(result.status, "succeeded");
  assert.equal(result.completeCoverage, true);
  put(root, "build/storyboard/media_census.json", "{ malformed");
  evidenceError(() => S18Mapper.mapInput(context(root, priorState)), "evidence_malformed");
});

test("S19 mapper converts an applied owned cue and rejects malformed plans", () => {
  const root = fixture();
  put(root, "build/music_plan.json", { episode: EPISODE, durationSec: 2, cues: [{ id: "m1", mode: "owned-library", startSec: 0, endSec: 2 }] });
  put(root, "assets/audio/music/music_manifest.json", { schemaVersion: 2, episode: EPISODE, durationSec: 2, cues: [{ id: "m1", mode: "owned-library", file: "assets/audio/music/m1.mp3", fileSha256: HASH("3"), rightsEvidence: "owned library record", startSec: 0, endSec: 2, mix: { volumeDb: -18 } }] });
  put(root, "assets/audio/music/_review/review_attestation.json", { schemaVersion: 1, episode: EPISODE, candidateProducerRunId: "music-producer", reviewerRunId: "music-reviewer", reviewedCueIds: ["m1"] });
  const priorState = { S18: prior("S18", { census: { durationMs: 2000 }, censusHash: HASH("4") }) };
  const ctx = context(root, priorState);
  const mapped = S19Mapper.mapInput(ctx);
  const result = run("S19", ctx, mapped, runMusic);
  assert.equal(result.status, "succeeded");
  assert.equal(result.manifest.cues[0].source, "owned");
  assert.equal(mapped.cues[0].rights.derivedFrom, "assets/audio/music/music_manifest.json.rightsEvidence");
  assert.equal(mapped.cues[0].provenanceDerivedFrom, "assets/audio/music/music_manifest.json.legacy-fields");
  put(root, "build/music_plan.json", "not-json");
  evidenceError(() => S19Mapper.mapInput(context(root, priorState)), "evidence_malformed");
});

test("S19 mapper preserves generated rights/provenance and blocks incomplete generated identity", () => {
  const root = fixture();
  put(root, "build/music_plan.json", { episode: EPISODE, durationSec: 2, cues: [{ id: "m1", mode: "suno-generated", startSec: 0, endSec: 2 }] });
  put(root, "assets/audio/music/music_manifest.json", { schemaVersion: 2, episode: EPISODE, durationSec: 2, cues: [{ id: "m1", mode: "suno-generated", file: "assets/audio/music/m1.mp3", fileSha256: HASH("3"), startSec: 0, endSec: 2, rights: { basis: "generated", provider: "ai33-suno", model: "suno-v1", generatedAt: "2026-01-01T00:00:00.000Z", requestId: "music-task-1" }, provenance: { basis: "generated", provider: "ai33-suno", model: "suno-v1", generatedAt: "2026-01-01T00:00:00.000Z", requestId: "music-task-1" } }] });
  put(root, "assets/audio/music/_review/review_attestation.json", { schemaVersion: 1, episode: EPISODE, candidateProducerRunId: "music-producer", reviewerRunId: "music-reviewer", reviewedCueIds: ["m1"] });
  const priorState = { S18: prior("S18", { census: { durationMs: 2000 }, censusHash: HASH("4") }) };
  const mapped = S19Mapper.mapInput(context(root, priorState));
  assert.equal(mapped.cues[0].rights.requestId, "music-task-1");
  assert.equal(mapped.cues[0].provenance.model, "suno-v1");
  assert.equal(run("S19", context(root, priorState), mapped, runMusic).status, "succeeded");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "assets/audio/music/music_manifest.json"), "utf8"));
  manifest.cues[0].rights.model = null;
  put(root, "assets/audio/music/music_manifest.json", manifest);
  evidenceError(() => S19Mapper.mapInput(context(root, priorState)), "contract_producer_mismatch");
});

test("S20 mapper preserves the zero-generation producer path and rejects malformed evidence", () => {
  const root = fixture();
  put(root, "build/sfx_generation_plan.json", { episode: EPISODE, durationSec: 2, cues: [] });
  put(root, "assets/audio/sfx/generated_sfx_manifest.json", { schemaVersion: 2, episode: EPISODE, status: "complete", producerRunId: "sfx-producer", cues: [] });
  put(root, "assets/audio/sfx/generated_sfx_review_attestation.json", { schemaVersion: 1, reviewerRunId: "sfx-reviewer", reviewedCueNames: [] });
  const priorState = {
    S18: prior("S18", { census: { durationMs: 2000 }, censusHash: HASH("5") }),
    S19: prior("S19", { musicManifestHash: HASH("6"), manifest: { cues: [] } })
  };
  const ctx = context(root, priorState);
  const mapped = S20Mapper.mapInput(ctx);
  const result = run("S20", ctx, mapped, runSfx);
  assert.equal(result.status, "succeeded");
  assert.equal(result.mode, "zero-generation");
  put(root, "assets/audio/sfx/generated_sfx_manifest.json", "{ malformed");
  evidenceError(() => S20Mapper.mapInput(context(root, priorState)), "evidence_malformed");
});

test("S20 mapper consumes generated cue kind and rights/provenance with a guarded legacy kind fallback", () => {
  const root = fixture();
  put(root, "build/sfx_generation_plan.json", { episode: EPISODE, durationSec: 2, cues: [{ name: "impact-1", kind: "impact", startSec: 0, durationSeconds: 1 }] });
  put(root, "assets/audio/sfx/generated_sfx_manifest.json", { schemaVersion: 2, episode: EPISODE, status: "complete", producerRunId: "sfx-producer", cues: [{ name: "impact-1", fileSha256: HASH("1"), startSec: 0, durationSeconds: 1, rights: { basis: "generated", provider: "ai33-eleven-sfx", model: "eleven-sfx", generatedAt: "2026-01-01T00:00:00.000Z", requestId: "sfx-task-1" }, provenance: { basis: "generated", provider: "ai33-eleven-sfx", model: "eleven-sfx", generatedAt: "2026-01-01T00:00:00.000Z", requestId: "sfx-task-1", kind: "impact" } }] });
  put(root, "assets/audio/sfx/generated_sfx_review_attestation.json", { schemaVersion: 1, reviewerRunId: "sfx-reviewer", reviewedCueNames: ["impact-1"] });
  const priorState = { S18: prior("S18", { census: { durationMs: 2000 }, censusHash: HASH("2") }), S19: prior("S19", { musicManifestHash: HASH("3"), manifest: { cues: [] } }) };
  let mapped = S20Mapper.mapInput(context(root, priorState));
  assert.equal(mapped.cues[0].kind, "impact");
  assert.equal(mapped.cues[0].rights.requestId, "sfx-task-1");
  assert.equal(mapped.cues[0].provenance.kind, "impact");
  assert.equal(run("S20", context(root, priorState), mapped, runSfx).status, "succeeded");

  const manifest = JSON.parse(fs.readFileSync(path.join(root, "assets/audio/sfx/generated_sfx_manifest.json"), "utf8"));
  delete manifest.cues[0].kind;
  put(root, "assets/audio/sfx/generated_sfx_manifest.json", manifest);
  mapped = S20Mapper.mapInput(context(root, priorState));
  assert.equal(mapped.cues[0].kindDerivedFrom, "build/sfx_generation_plan.json.cues[].kind");
  const plan = JSON.parse(fs.readFileSync(path.join(root, "build/sfx_generation_plan.json"), "utf8"));
  delete plan.cues[0].kind;
  put(root, "build/sfx_generation_plan.json", plan);
  evidenceError(() => S20Mapper.mapInput(context(root, priorState)), "contract_producer_mismatch");
});

test("S21 mapper converts reviewed producer revisions into the locked engine storyboard", () => {
  const root = fixture();
  const revision = { schemaVersion: 1, episode: EPISODE, revisionHash: "r1", authorRunId: "story-producer", storyboard: { durationSec: 2, beats: [{ id: "scene-1", timelineStartSec: 0, timelineEndSec: 2, media: { allocationId: "a1" }, transition: "cut", visual_intent: "show subject", cue: "subject" }] } };
  const review = { schemaVersion: 1, episode: EPISODE, revisionHash: "r1", reviewerRunId: "story-reviewer", verdict: "pass", findings: [] };
  put(root, "build/storyboard/revisions/001.json", revision);
  put(root, "build/storyboard/reviews/001.json", review);
  put(root, "build/storyboard/final.json", { episode: EPISODE, durationSec: 2, beats: revision.storyboard.beats });
  put(root, "build/storyboard_cycle_lock.json", { schemaVersion: 1, episode: EPISODE, revisions: [{ file: "build/storyboard/revisions/001.json", revisionHash: "r1" }], reviews: [{ file: "build/storyboard/reviews/001.json", reviewHash: "review-1", revisionHash: "r1" }] });
  const priorState = {
    S18: prior("S18", { census: { durationMs: 2000 }, censusHash: HASH("7") }),
    S19: prior("S19", { musicManifestHash: HASH("8") }),
    S20: prior("S20", { sfxManifestHash: HASH("9") })
  };
  const ctx = context(root, priorState);
  const mapped = S21Mapper.mapInput(ctx);
  const result = run("S21", ctx, mapped, runStoryboard);
  assert.equal(result.status, "succeeded");
  assert.equal(result.locked, true);
  fs.rmSync(path.join(root, "build/storyboard/final.json"));
  evidenceError(() => S21Mapper.mapInput(context(root, priorState)), "evidence_missing");
});

test("S22 mapper validates the aggregate bridge evidence and runs the pure bridge", () => {
  const root = fixture();
  put(root, "build/storyboard/final.json", { episode: EPISODE, beats: [{ id: "scene-1" }] });
  put(root, "build/storyboard_lock.json", { schemaVersion: 2, episode: EPISODE });
  put(root, "build/storyboard_compiled.json", { episode: EPISODE, mediaRows: [] });
  put(root, "build/media_geometry.json", { episode: EPISODE, assets: {} });
  put(root, "build/render_input.json", { episode: EPISODE, fps: 30 });
  put(root, "build/snap_report.json", { episode: EPISODE, verified: true });
  put(root, "build/data.mjs", "export const EPISODE = 'EP900';\n");
  put(root, "videos/EP900/build/transcript/audio.json", { text: "subject", segments: [] });
  const priorState = {
    S05: prior("S05", { outputHash: HASH("1") }),
    S18: prior("S18", { censusHash: HASH("2") }),
    S19: prior("S19", { musicManifestHash: HASH("3"), manifest: { mode: "silence" } }),
    S20: prior("S20", { sfxManifestHash: HASH("4"), manifest: { mode: "zero-generation" } }),
    S21: prior("S21", { locked: true, storyboardHash: HASH("5"), storyboard: { scenes: [{ sceneId: "scene-1", startMs: 0, endMs: 2000, allocationIds: [] }] }, lock: { locked: true } })
  };
  const ctx = context(root, priorState);
  const mapped = S22Mapper.mapInput(ctx);
  const result = run("S22", ctx, mapped, runBridge);
  assert.equal(result.status, "succeeded");
  assert.equal(result.snapReport.verified, true);
  put(root, "build/render_input.json", "{ malformed");
  evidenceError(() => S22Mapper.mapInput(context(root, priorState)), "evidence_malformed");
});
