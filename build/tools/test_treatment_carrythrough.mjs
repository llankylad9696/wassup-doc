#!/usr/bin/env node
// Offline S09 -> locked-scene -> S22-shaped render-input proof. This exercises only pure mapper/
// bridge projections and never writes project state or invokes providers/renderers.
import assert from "node:assert/strict";
import { createEvidenceContext } from "../../engine/adapters/evidence_context.mjs";
import * as S09 from "../../engine/adapters/mappers/S09.mjs";
import * as S21 from "../../engine/adapters/mappers/S21.mjs";
import { baseStageInput } from "../../engine/adapters/evidence_context.mjs";
import { runStoryboard } from "../../engine/stages/S21/storyboard-cycles/storyboard_stage.mjs";
import { runBridge } from "../../engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs";
import { runCompositionGeneration } from "../../engine/stages/S23/composition-generation/composition_stage.mjs";
import { treatmentMarkupAttributes } from "./lib/treatment_registry.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("treatment-carrythrough-");
const sha = (c) => c.repeat(64);
const head = "a".repeat(40);
const episode = `EP${String.fromCharCode(57)}01`;
const chartParams = {
  variant: "bar",
  series: [{ label: "Fixture", value: 42 }],
  source: { label: "Bound fixture evidence", evidenceRef: "fixture-source" },
  claimId: "fixture-chart-claim",
  locale: "en-GB",
  numberFormat: { style: "decimal", maximumFractionDigits: 0 },
  durationSec: 4,
  easing: "power2.out",
  missingDataPolicy: "error",
};
try {
  fs.mkdirSync(path.join(root, "build"), { recursive: true });
  fs.cpSync(path.join(process.cwd(), "build/config"), path.join(root, "build/config"), { recursive: true });
  fs.mkdirSync(path.join(root, "build/intelligence"), { recursive: true });
  fs.writeFileSync(path.join(root, "build/intelligence/channel_profile.json"), JSON.stringify({ channel_id: "fixture", domain_strategy: "generic", niche_id: "generic" }));
  fs.writeFileSync(path.join(root, "build", "media_plan.json"), JSON.stringify({ episode, durationSec: 4, items: [{
    lane: "visual-primary", allocationId: "a1", timelineStartSec: 0, timelineEndSec: 4,
    visualIntent: "numeric chart comparison", productionClass: "data", mediaType: "data",
    treatmentId: "chart", treatmentParams: chartParams, assetClass: "data",
    rightsPolicyId: "bound-data", qaProfileId: "chart-v1", treatmentRationale: "Sourced numeric comparison"
  }] }));
  const identity = { runIdentity: "treatment-fixture", projectIdentity: "fixture", episodeIdentity: episode };
  const ctx = createEvidenceContext({ root, episode, head, identity, prior: { S08: { status: "succeeded" } } });
  const mapped = S09.mapInput(ctx);
  assert.equal(mapped.allocations[0].treatmentId, "chart");
  assert.deepEqual(mapped.allocations[0].treatmentParams, chartParams);
  // Four synthetic S18 paths prove that treatment and source outcomes survive the actual engine
  // S21/S22/S23 projections. No media bytes, providers, or renderers are used.
  const media = [
    { allocationId: "allocation-still", treatmentId: "still-motion", motionTreatment: "detail-push", treatmentParams: {}, treatmentLadder: [{ treatmentId: "still-motion", status: "selected" }], qaProfileId: "still-motion-v1" },
    { allocationId: "allocation-registry", treatmentId: "chart", catalogItem: { id: "chart", version: "fixture-v1" }, catalogBindings: { chart: { tier: "catalog" } }, treatmentParams: chartParams, treatmentLadder: [{ treatmentId: "chart", status: "selected" }], qaProfileId: "chart-v1" },
    { allocationId: "allocation-generated", treatmentId: "still-motion", sourceType: "generated-residual", generatedResidual: { assetId: "fixture-residual", fileSha256: sha("b"), terminalAttested: true, illustrativeOnly: true }, treatmentLadder: [{ treatmentId: "still-motion", status: "selected" }] },
    { allocationId: "allocation-topic-pool", treatmentId: "video", sourceType: "topic-pool", sourceCandidateId: "fixture-candidate", topicPoolMatch: { sourceAllocationId: "fixture-source", targetAllocationId: "allocation-topic-pool", rank: 1 }, treatmentLadder: [{ treatmentId: "video", status: "selected" }] },
  ];
  const beats = media.map((row, index) => ({ id: `scene-${index + 1}`, timelineStartSec: index * 2, timelineEndSec: (index + 1) * 2, visual_intent: `fixture scene ${index + 1}`, cue: `fixture cue ${index + 1}`, media: row }));
  const revision = { episode, revisionHash: "treatment-revision", authorRunId: "synthetic-story-author", storyboard: { durationSec: 8, beats } };
  const review = { episode, revisionHash: revision.revisionHash, reviewerRunId: "synthetic-story-reviewer", verdict: "pass", findings: [] };
  const write = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
  write("build/storyboard/revisions/001.json", revision);
  write("build/storyboard/reviews/001.json", review);
  write("build/storyboard/final.json", { episode, durationSec: 8, beats });
  write("build/storyboard_cycle_lock.json", { episode, revisions: [{ file: "build/storyboard/revisions/001.json", revisionHash: revision.revisionHash }], reviews: [{ file: "build/storyboard/reviews/001.json", revisionHash: review.revisionHash }] });
  const lineageIdentity = { runIdentity: "treatment-lineage-fixture", projectIdentity: "fixture", episodeIdentity: episode };
  const prior = {
    S18: { stageId: "S18", status: "succeeded", censusHash: sha("1"), census: { durationMs: 8000 } },
    S19: { stageId: "S19", status: "succeeded", musicManifestHash: sha("2"), manifest: { mode: "fixture" } },
    S20: { stageId: "S20", status: "succeeded", sfxManifestHash: sha("3"), manifest: { mode: "zero-generation" } },
  };
  const lineageCtx = createEvidenceContext({ root, episode, head, identity: lineageIdentity, prior });
  const locked = runStoryboard({ ...baseStageInput("S21", lineageCtx), ...S21.mapInput(lineageCtx) });
  assert.equal(locked.status, "succeeded");
  assert.equal(locked.storyboard.scenes.length, media.length);
  const bridge = runBridge({
    ...baseStageInput("S22", lineageCtx),
    storyboard: locked,
    census: prior.S18,
    music: prior.S19,
    sfx: prior.S20,
    transcript: { stageId: "S05", status: "succeeded", transcriptHash: sha("4") },
    fps: 30,
  });
  assert.equal(bridge.status, "succeeded");
  assert.deepEqual(bridge.renderInput.scenes.flatMap((scene) => scene.treatments), locked.storyboard.scenes.flatMap((scene) => scene.treatments));
  const composition = runCompositionGeneration({ ...baseStageInput("S23", lineageCtx), bridge, episodeMode: "fixture" });
  assert.equal(composition.status, "succeeded");
  assert.deepEqual(composition.renderPlan.chapters.flatMap((chapter) => chapter.treatments), bridge.renderInput.scenes.flatMap((scene) => scene.treatments));
  for (const row of media) {
    const attrs = treatmentMarkupAttributes({ id: row.treatmentId, renderer: { kind: "inline", module: "fixture-renderer.mjs" }, qaProfile: row.qaProfileId || "still-motion-v1" }, {}, row);
    const encoded = attrs.match(/data-treatment-lineage="([^"]+)"/);
    assert.ok(encoded, `${row.allocationId} must enter the HyperFrames render plan lineage`);
    const parsed = JSON.parse(decodeURIComponent(encoded[1]));
    for (const field of ["motionTreatment", "topicPoolMatch", "generatedResidual", "treatmentLadder", "catalogItem", "catalogBindings", "sourceType", "sourceCandidateId"]) {
      if (row[field] !== undefined) assert.deepEqual(parsed[field], row[field], `${row.allocationId}.${field} must survive treatment markup`);
    }
  }
  const compiler = fs.readFileSync(path.resolve(process.cwd(), "build/tools/compile_storyboard.mjs"), "utf8");
  const producer = fs.readFileSync(path.resolve(process.cwd(), "build/tools/lib/render_input_producer.mjs"), "utf8");
  for (const key of ["treatmentId", "treatmentParams", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale", "motionTreatment", "topicPoolMatch", "generatedResidual", "treatmentLadder", "catalogItem", "catalogBindings"]) {
    assert.match(compiler, new RegExp(key));
    assert.match(producer, new RegExp(key));
  }
  const gen = fs.readFileSync(path.resolve(process.cwd(), "build/gen.mjs"), "utf8");
  const qa = fs.readFileSync(path.resolve(process.cwd(), "build/tools/audit_semantic_frames_core.mjs"), "utf8");
  assert.match(gen, /data-treatment-lineage/);
  assert.match(qa, /current\.treatmentLineage\.push/);
  console.log("test_treatment_carrythrough: PASS (four S18 outcome classes survive S21, S22, S23, HyperFrames markup, and QA binding)");
} finally {
  removeTempDirSafe(root);
}
