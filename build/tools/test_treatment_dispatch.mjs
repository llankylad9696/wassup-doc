#!/usr/bin/env node
// Static/offline proof that every registry renderer has a deterministic dispatch marker and
// every generated composition consumes the resolved look contract. No stage or render is run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadTreatmentRegistry,
  loadTreatmentRenderer,
  renderTreatmentFragment,
  treatmentMarkupAttributes,
} from "./lib/treatment_registry.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = fs.readFileSync(path.join(root, "build", "gen.mjs"), "utf8");
const registry = loadTreatmentRegistry(root);
assert.match(source, /resolveTreatment\(/);
assert.match(source, /treatmentMarkupAttributes\(/);
assert.match(source, /loadTreatmentRenderer\(/);
assert.match(source, /renderTreatmentFragment\(/);
assert.match(source, /stageTreatmentVendors\(/);
assert.match(source, /stageTreatmentFragmentAssets\(/);
assert.match(source, /resolveLookLayer\(/);
assert.match(source, /treatmentCss\.push\(fragment\.css\)/);
assert.match(source, /\{const t0=\$\{cursor\.toFixed\(4\)\}/);
assert.match(source, /treatmentQa: fragment\.qa/);
assert.match(source, /--look-grade:/);
assert.match(source, /--font-display:/);
for (const treatment of registry.treatments) {
  const attrs = treatmentMarkupAttributes(treatment, { grade: "fixture", textureOverlay: "fixture" }, { treatmentParams: {} });
  assert.match(attrs, new RegExp(`data-treatment-id="${treatment.id}"`));
  assert.match(attrs, new RegExp(`data-treatment-renderer="${treatment.renderer.module.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  assert.doesNotMatch(attrs, /data-composition-src=/, "code treatment modules are injected fragments, not HyperFrames source URLs");
}

const fixtureTreatment = {
  id: "_example",
  paramsSchema: { type: "object", required: ["message"], properties: { message: { type: "string" } } },
  renderer: { kind: "subcomposition", module: "build/treatments/_example.mjs" },
  qaProfile: "fixture-v1",
};
const loaded = await loadTreatmentRenderer(root, fixtureTreatment);
assert.equal(loaded.moduleFile, "build/treatments/_example.mjs");
const input = {
  params: { message: "Dispatcher proof" },
  look: { palette: { ink: "#071A33", paper: "#E8F6FF" }, typography: { display: "Inter" }, canvas: { width: 1920, height: 1080, fps: 25 } },
  media: { file: "assets/fixture.png", sha256: "a".repeat(64) },
  beat: { id: "dispatch-beat", startSec: 2, endSec: 5, durationSec: 3, narrationText: "Fixture" },
  canvas: { width: 1920, height: 1080, fps: 25 },
};
const fragment = renderTreatmentFragment(loaded, input);
assert.match(fragment.html, /Dispatcher proof/);
assert.match(fragment.css, /tr-_example/);
assert.match(fragment.timeline, /power3\.out/);
assert.deepEqual(fragment.assets, [{ role: "fixture", file: "assets/fixture.png", sha256: "a".repeat(64) }]);
assert.deepEqual(fragment.qa, { expectText: ["Dispatcher proof"], expectElements: ["fixture-message"] });
assert.throws(
  () => renderTreatmentFragment(loaded, { ...input, params: {} }),
  /treatment _example beat dispatch-beat: invalid params: message is required/,
  "invalid params must hard-fail with the beat id and validator errors",
);
const bound = treatmentMarkupAttributes(fixtureTreatment, {}, {
  treatmentParams: input.params,
  treatmentAssets: fragment.assets,
  treatmentQa: fragment.qa,
});
assert.deepEqual(JSON.parse(decodeURIComponent(bound.match(/data-treatment-assets="([^"]+)"/)[1])), fragment.assets);
assert.deepEqual(JSON.parse(decodeURIComponent(bound.match(/data-treatment-qa-binding="([^"]+)"/)[1])), fragment.qa);

const still = registry.treatments.find(treatment => treatment.id === "still-motion");
const stillRenderer = await loadTreatmentRenderer(root, still);
assert.equal(stillRenderer.renderer.TREATMENT_ID, "still-motion");
assert.equal(still.renderer.legacyRenderer, "build/gen.mjs");
assert.ok(["module", "legacy"].includes(still.renderer.active));
assert.match(source, /registered\.renderer\.active === "legacy"\) return false/, "registry switch retains the legacy Ken Burns fallback");

const qaProfiles = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "treatment_qa_profiles.json"), "utf8"));
for (const id of ["annotation-v1", "stat-callout-v1", "comparison-v1", "diagram-v1", "chart-v1", "map-v1", "globe-v1", "object-3d-v1", "tracked-annotation-v1", "still-motion-v1", "atmosphere-v1"]) {
  assert.ok(qaProfiles.profiles[id]?.checks?.length, `${id} must add S27 checks`);
}
const semanticCore = fs.readFileSync(path.join(root, "build", "tools", "audit_semantic_frames_core.mjs"), "utf8");
assert.match(semanticCore, /treatment_qa: treatmentQaByBeat/);
assert.match(semanticCore, /render_plan\.json has no dispatcher QA binding/);
for (const strategy of ["grocery-label-investigation", "space-explainer", "landmark-history"]) {
  const look = resolveLookProfile(root, { domain_strategy: strategy });
  assert.ok(look.canvas.width > 0 && look.canvas.height > 0 && look.canvas.fps > 0);
  assert.ok(look.brand && look.grade && look.typography.display && look.typography.body);
}
console.log(`test_treatment_dispatch: PASS (${registry.treatments.length} registry renderers; dynamic import, hard validation, fragment injection bindings, and S27 QA profiles)`);
