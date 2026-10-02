#!/usr/bin/env node
// Offline treatment-registry and channel-look contract tests. No provider, render, stage, or
// production-state path is touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  loadTreatmentRegistry,
  pickTreatmentCandidates,
  resolveEnabledTreatments,
  resolveTreatmentRenderer,
  stageTreatmentFragmentAssets,
  stageTreatmentVendors,
  treatmentMarkupAttributes,
  treatmentVendorHead,
  validateTreatmentRegistry,
} from "./lib/treatment_registry.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = loadTreatmentRegistry(ROOT);
assert.deepEqual(validateTreatmentRegistry(registry), []);
assert.equal(registry.schemaVersion, 1);
assert.ok(registry.treatments.length >= 10, "the registry must include the current treatment inventory");
for (const treatment of registry.treatments) {
  assert.ok(treatment.id && treatment.serves.length && treatment.assetClasses.length);
  assert.ok(treatment.paramsSchema && treatment.renderer?.kind && treatment.renderer?.module);
  const markup = treatmentMarkupAttributes(treatment, {grade: "fixture-grade", textureOverlay: "fixture-texture"});
  assert.match(markup, new RegExp(`data-treatment-id=\\"${treatment.id}\\"`));
  assert.match(markup, /data-look-grade="fixture-grade"/);
  assert.doesNotMatch(markup, /data-composition-src=/);
}
const expectedModules = {
  "still-motion": "build/treatments/still-motion.mjs",
  callout: "build/treatments/callout.mjs",
  chart: "build/treatments/chart.mjs",
  "stat-callout": "build/treatments/stat-callout.mjs",
  comparison: "build/treatments/comparison.mjs",
  diagram: "build/treatments/diagram.mjs",
  "map-locator": "build/treatments/map-locator.mjs",
  "map-route": "build/treatments/map-route.mjs",
  "map-choropleth": "build/treatments/map-choropleth.mjs",
  "globe-corridor": "build/treatments/globe-corridor.mjs",
  atmosphere: "build/treatments/atmosphere.mjs",
  "tracked-annotation": "build/treatments/tracked-annotation.mjs",
  "object-3d": "build/treatments/object-3d.mjs",
};
for (const [id, module] of Object.entries(expectedModules)) {
  const treatment = registry.treatments.find(row => row.id === id);
  const renderer = await import(pathToFileURL(path.join(ROOT, ...module.split("/"))).href);
  assert.equal(treatment?.renderer?.kind, "subcomposition", `${id} must use generic dispatch`);
  assert.equal(treatment?.renderer?.module, module);
  assert.deepEqual(treatment.paramsSchema, renderer.PARAMS_SCHEMA, `${id} registry and renderer schemas must match`);
}
for (const id of ["still-motion", "callout", "chart", "stat-callout", "comparison", "diagram", "map-locator", "map-route", "map-choropleth", "atmosphere", "tracked-annotation", "object-3d"]) {
  const row = registry.treatments.find(candidate => candidate.id === id);
  // A director visual-review hold overrides the automated fixture proof: a held treatment must be
  // off by default and must say why; everything else that passed stays enabled.
  if (row?.hold) {
    assert.equal(row.enabledByDefault, false, `${id} is under a director hold and must be opt-in`);
    assert.ok(String(row.hold.reason || "").length > 10, `${id} hold must record its reason`);
  } else assert.equal(row?.enabledByDefault, true, `${id} passed the fixture proof and must be enabled by default`);
}
assert.equal(registry.treatments.find(row => row.id === "globe-corridor")?.enabledByDefault, false, "placeholder-texture globe must remain opt-in");
assert.equal(registry.aliases["atmosphere-overlay"], "atmosphere");
assert.equal(registry.treatments.find(row => row.id === "still-motion")?.renderer?.legacyRenderer, "build/gen.mjs");
assert.equal(registry.treatments.find(row => row.id === "still-motion")?.renderer?.active, "module", "fixture-approved still-motion must use the module renderer");
assert.deepEqual(registry.treatments.find(row => row.id === "callout").paramsSchema.required, ["variant", "target"]);
assert.deepEqual(registry.treatments.find(row => row.id === "chart").paramsSchema.required, ["variant", "series", "source", "claimId", "locale", "numberFormat", "durationSec", "easing", "missingDataPolicy"]);
for (const id of ["stat-callout", "comparison", "diagram"]) {
  const treatment = registry.treatments.find(row => row.id === id);
  assert.equal(treatment.costClass, "zero");
  assert.equal(treatment.hardwareClass, "light");
  assert.ok(["project-designed", "reviewed-media"].includes(treatment.rightsPolicy));
}
const typedMarkup = treatmentMarkupAttributes(registry.treatments[0], {}, {
  assetClass: "image",
  rightsPolicyId: "reviewed-media",
  qaProfileId: "still-motion-v1",
  treatmentRationale: "fixture rationale",
  treatmentParams: {motionTreatment: "slow-push"},
});
assert.match(typedMarkup, /data-treatment-asset-class="image"/);
assert.match(typedMarkup, /data-treatment-rationale="fixture rationale"/);
assert.equal(decodeURIComponent(typedMarkup.match(/data-treatment-params="([^"]+)"/)[1]), JSON.stringify({motionTreatment: "slow-push"}));

const generic = resolveEnabledTreatments(ROOT, "generic");
const space = resolveEnabledTreatments(ROOT, "space-explainer");
const landmark = resolveEnabledTreatments(ROOT, "landmark-history");
for (const resolved of [generic, space, landmark]) {
  assert.ok(resolved.ids.includes("still-motion"));
  assert.ok(resolved.ids.includes("evidence-card"));
  assert.equal(new Set(resolved.ids).size, resolved.ids.length, `${resolved.channel} treatment ids must be unique`);
}
assert.ok(space.ids.includes("globe-corridor"), "space-explainer enables the global-scale treatment");
assert.ok(!generic.ids.includes("globe-corridor"), "the generic strategy must not enable the deferred globe treatment");
assert.ok(!landmark.ids.includes("globe-corridor"), "landmark-history keeps globe deferred");

assert.equal(pickTreatmentCandidates(ROOT, { intent: "numeric chart comparison", assetClass: "data" }, { channel: "space-explainer" })[0].id, "chart");
assert.equal(pickTreatmentCandidates(ROOT, { intent: "route geography movement", assetClass: "map-data" }, { channel: "landmark-history" })[0].id, "map-route");
assert.equal(resolveTreatmentRenderer(ROOT, "evidence-card", { productionClass: "evidence-card" }).kind, "subcomposition");
assert.equal(resolveTreatmentRenderer(ROOT, "evidence-card", { productionClass: "evidence-card" }).qaProfile, "evidence-card-v1");

const stagedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "treatment-registry-stage-"));
try {
  const vendors = stageTreatmentVendors(ROOT, stagedRoot);
  assert.ok(vendors.assets.length >= 10);
  assert.match(treatmentVendorHead(vendors), /data-treatment-vendor="maplibre-gl"/);
  const source = "build/fixtures/model3d/tiny-triangle.glb";
  const staged = stageTreatmentFragmentAssets(ROOT, stagedRoot, "object-3d", {
    html: `<div data-treatment="object-3d"><script>const model=${JSON.stringify(source)}</script></div>`,
    css: "",
    timeline: "",
    assets: [{ role: "model", file: source }],
    qa: { expectText: [], expectElements: [] },
  });
  assert.notEqual(staged.assets[0].file, source);
  assert.ok(fs.existsSync(path.join(stagedRoot, ...staged.assets[0].file.split("/"))));
  assert.match(staged.html, /assets\/treatments\/object-3d\//);
} finally {
  fs.rmSync(stagedRoot, { recursive: true, force: true });
}

const looks = [
  resolveLookProfile(ROOT, {domain_strategy: "generic"}),
  resolveLookProfile(ROOT, {domain_strategy: "space-explainer"}),
  resolveLookProfile(ROOT, {domain_strategy: "landmark-history"}),
];
assert.equal(new Set(looks.map(look => look.brand)).size, 3);
assert.equal(new Set(looks.map(look => look.grade)).size, 3);
assert.deepEqual(looks[1].aslTargetBand, [3.5, 3.5]);
assert.deepEqual(looks[2].aslTargetBand, [2.5, 2.5]);
assert.equal(looks[1].textureOverlay, "dust-particles");
assert.equal(looks[2].textureOverlay, "film-grain-paper");
assert.equal(looks[0].canvas.width, 1920);
assert.equal(looks[0].canvas.height, 1080);

const malformed = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "treatment_registry.json"), "utf8"));
malformed.treatments[0].renderer = {kind: "unknown", module: "x"};
assert.ok(validateTreatmentRegistry(malformed).some(error => error.includes("renderer")));

console.log(`test_treatment_registry: PASS (${registry.treatments.length} treatments; generic=${generic.ids.length}, space=${space.ids.length}, landmark=${landmark.ids.length}; three distinct looks)`);
