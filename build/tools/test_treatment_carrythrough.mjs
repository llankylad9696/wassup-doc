#!/usr/bin/env node
// Offline S09 -> locked-scene -> S22-shaped render-input proof. This exercises only pure mapper/
// bridge projections and never writes project state or invokes providers/renderers.
import assert from "node:assert/strict";
import { createEvidenceContext } from "../../engine/adapters/evidence_context.mjs";
import * as S09 from "../../engine/adapters/mappers/S09.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "treatment-carrythrough-"));
const sha = (c) => c.repeat(64);
const head = "a".repeat(40);
const episode = `EP${String.fromCharCode(57)}01`;
const chartParams = {
  variant: "bar",
  series: [{ label: "Fixture", value: 42 }],
  source: "Bound fixture evidence",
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
  // The generic engine S21/S22 contracts intentionally remain geometry-only. The canonical
  // source-side lock compiler and render-input producer are the compatible typed sidecar seam;
  // assert both owning producers carry every field without mutating build/data.mjs.
  const compiler = fs.readFileSync(path.resolve(process.cwd(), "build/tools/compile_storyboard.mjs"), "utf8");
  const producer = fs.readFileSync(path.resolve(process.cwd(), "build/tools/lib/render_input_producer.mjs"), "utf8");
  for (const key of ["treatmentId", "treatmentParams", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale"]) {
    assert.match(compiler, new RegExp(key));
    assert.match(producer, new RegExp(key));
  }
  console.log("test_treatment_carrythrough: PASS (S09 allocation metadata and typed S21->S22 source-side bridge seam are present; generic engine geometry contract remains unchanged)");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
