import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { render as renderComparison, validateParams as validateComparisonParams } from "../treatments/comparison.mjs";
import { validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";
import { loadTreatmentRegistry, loadTreatmentRenderer, resolveTreatment } from "./lib/treatment_registry.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const pairFixture = JSON.parse(fs.readFileSync(path.join(root, "plan/orders/W282/fixtures/comparison-pair.json"), "utf8"));
const sha = value => value.repeat(64).slice(0, 64);
const pairMedia = (label, values = {}) => ({
  file: `fixtures/${label}.png`, sha256: sha(label === "before" ? "a" : "b"), rightsReceipt: sha(label === "before" ? "1" : "2"),
  colorSpace: "srgb", pairId: "source-pair-one", subjectId: "warehouse-one", placeId: "north-site",
  viewpointId: "east-elevation", era: label === "before" ? "1925" : "2025", width: 1920, height: 1080,
  ...values,
});
const beforeAfter = {
  variant: "before-after",
  items: pairFixture.media.map((media, index) => ({ label: index === 0 ? "Before" : "After", media })),
  transition: "wipe", ...pairFixture.transition,
};

assert.equal(validateComparisonParams(beforeAfter, { beat: { durationSec: 4 } }).valid, true);
assert.equal(validateComparisonParams({ ...beforeAfter, items: beforeAfter.items.slice(0, 1) }).valid, false, "one-sided pairs fail closed");
assert.equal(validateComparisonParams({ ...beforeAfter, items: [beforeAfter.items[0], { ...beforeAfter.items[1], media: pairMedia("other", { pairId: "other-pair" }) }] }).valid, false, "unmatched pair ids fail closed");
assert.equal(validateComparisonParams({ ...beforeAfter, items: [beforeAfter.items[0], { ...beforeAfter.items[1], media: pairMedia("other", { subjectId: "different-subject" }) }] }).valid, false, "before/after subject identity must match");
assert.equal(validateComparisonParams({ ...beforeAfter, items: [beforeAfter.items[0], { ...beforeAfter.items[1], media: pairMedia("other", { width: 1200 }) }] }).valid, false, "non-comparable source dimensions fail closed");
assert.equal(validateComparisonParams({ ...beforeAfter, transitionDurationSec: 0.81 }).valid, false, "transition duration above the qualified range fails");
assert.equal(validateComparisonParams({ ...beforeAfter, transitionEasing: "elastic.out" }).valid, false, "unqualified transition easing fails");
assert.equal(validateComparisonParams(beforeAfter, { beat: { durationSec: 0.5 } }).valid, false, "transition duration cannot overrun its beat");
const missingRights = structuredClone(beforeAfter);
delete missingRights.items[0].media.rightsReceipt;
assert.equal(validateComparisonParams(missingRights).valid, false, "every source needs a hash-bound rights receipt");
const unknownColor = structuredClone(beforeAfter);
unknownColor.items[1].media.colorSpace = "bt2020";
assert.equal(validateComparisonParams(unknownColor).valid, false, "the comparison renderer enforces its sRGB compositing policy");

const splitData = {
  source: { sourceId: "fixture-series", citation: "Synthetic source record for parameter tests.", sha256: sha("c"), rightsReceipt: sha("3") },
  pairId: "series-pair-one", colorSpace: "srgb", claimId: "claim-series", locale: "en-GB", numberFormat: { useGrouping: true },
  durationSec: 4, easing: "power1.out", missingDataPolicy: "error",
  rows: [
    { label: "First measure", value: 32, unit: "MW", sourceId: "row-a", claimId: "claim-series", pairId: "series-pair-one", sourceSha256: sha("d"), rightsReceipt: sha("4") },
    { label: "Second measure", value: 47, unit: "MW", sourceId: "row-b", claimId: "claim-series", pairId: "series-pair-one", sourceSha256: sha("e"), rightsReceipt: sha("5") },
  ],
};
assert.equal(validateCatalogAdoptedParams("comparison-split", splitData).valid, true);
assert.equal(validateCatalogAdoptedParams("comparison-split", { ...splitData, rows: splitData.rows.slice(0, 1) }).valid, false, "comparison-split requires a complete pair");
assert.equal(validateCatalogAdoptedParams("comparison-split", { ...splitData, rows: [splitData.rows[0], { ...splitData.rows[1], unit: "GWh" }] }).valid, false, "paired values require one comparable unit");
assert.equal(validateCatalogAdoptedParams("comparison-split", { ...splitData, rows: [splitData.rows[0], { ...splitData.rows[1], pairId: "unmatched" }] }).valid, false, "each data source binds the same comparison pair");
assert.equal(validateCatalogAdoptedParams("comparison-split", { ...splitData, rows: [splitData.rows[0], { ...splitData.rows[1], sourceSha256: "invalid" }] }).valid, false, "each comparison source hash is required");

const source = { sourceId: "fixture-before-after", sourceType: "archival-image", citation: "Synthetic pair source; no factual claim.", sha256: sha("f"), dateSourceId: "fixture-date" };
const states = [
  { file: "fixtures/before.svg", sha256: sha("a"), label: "Before", date: "1925", dateSourceId: "fixture-date", sourceId: source.sourceId, citation: source.citation, rightsReceipt: sha("1"), colorSpace: "srgb", pairId: "pair-two", subjectId: "mill-one", placeId: "north-site", viewpointId: "east-elevation", width: 1920, height: 1080 },
  { file: "fixtures/after.svg", sha256: sha("b"), label: "After", date: "2025", dateSourceId: "fixture-date", sourceId: source.sourceId, citation: source.citation, rightsReceipt: sha("2"), colorSpace: "srgb", pairId: "pair-two", subjectId: "mill-one", placeId: "north-site", viewpointId: "east-elevation", width: 1920, height: 1080 },
];
const catalogBeforeAfter = { source, states, samePlaceAndAngle: true, pairId: "pair-two", colorSpace: "srgb", transitionDurationSec: 0.6, transitionEasing: "power1.inOut", label: "Synthetic before and after", fontPxAt1080: 42 };
assert.equal(validateCatalogAdoptedParams("before-after-wipe", catalogBeforeAfter, { beat: { durationSec: 4 } }).valid, true);
assert.equal(validateCatalogAdoptedParams("before-after-wipe", { ...catalogBeforeAfter, states: states.slice(0, 1) }).valid, false, "before-after wipe rejects an unmatched input");
assert.equal(validateCatalogAdoptedParams("before-after-wipe", { ...catalogBeforeAfter, states: [states[0], { ...states[1], rightsReceipt: "bad" }] }).valid, false, "before-after wipe rejects an unbound source right");
assert.equal(validateCatalogAdoptedParams("before-after-wipe", { ...catalogBeforeAfter, states: [states[0], { ...states[1], viewpointId: "west-elevation" }] }).valid, false, "before-after wipe proves the same camera viewpoint");
assert.equal(validateCatalogAdoptedParams("before-after-wipe", { ...catalogBeforeAfter, transitionEasing: "elastic.out" }).valid, false);
assert.equal(validateCatalogAdoptedParams("before-after-wipe", { ...catalogBeforeAfter, transitionDurationSec: 0.81 }).valid, false, "before-after transition duration must remain qualified");
const wipeRegistry = loadTreatmentRegistry(root);
const wipeRenderer = await loadTreatmentRenderer(root, wipeRegistry.treatments.find(row => row.id === "before-after-wipe"));
const wipeFragment = wipeRenderer.renderer.render({ params: catalogBeforeAfter, beat: { id: "wipe-beat", durationSec: 4 } });
assert.match(wipeFragment.timeline, /duration:0\.600,ease:'power1\.inOut'/, "wipe uses its declared transition duration");
assert.ok(wipeFragment.assets.some(asset => asset.role === "source-state-1" && asset.sha256 === states[0].sha256 && asset.rightsReceipt === states[0].rightsReceipt), "render assets retain paired source and rights identities");

const rendered = renderComparison({ params: beforeAfter, look: { canvas: { width: 1920, height: 1080 } }, beat: { id: "comparison-pair", durationSec: 4 } });
assert.match(rendered.timeline, /duration:0\.6000, ease:'power3\.inOut'/);
assert.match(rendered.html, /data-role="pane-header-before">Before<\/span>/, "the before pane header is rendered outside the image reveal mask");
assert.match(rendered.html, /data-role="pane-header-after">After<\/span>/, "the after pane header is rendered outside the image reveal mask");
assert.match(rendered.css, /\.comparison-pane-header\{position:absolute;z-index:7;/, "both pane headers sit above the clipped images and wipe line");
assert.match(rendered.css, /\.comparison-pane-header\{[^}]*top:14%;/, "pane headers clear the fixture sample labels at all wipe positions");
assert.ok(rendered.assets.every(asset => /^[a-f0-9]{64}$/.test(asset.sha256)), "comparison output keeps source hashes bound");
assert.deepEqual(rendered.assets.map(asset => asset.role), ["before", "after"]);

const registry = loadTreatmentRegistry(root);
const ids = new Set(["comparison", "before-after-wipe", "comparison-split", "directional-wipe", "fade-through", "light-sweep-pass"]);
const qualificationIndex = JSON.parse(fs.readFileSync(path.join(root, "build/qualification/treatments/index.json"), "utf8"));
const publishedById = new Map(qualificationIndex.treatments.map(row => [row.treatmentId, row]));
for (const treatment of registry.treatments.filter(row => ids.has(row.id))) {
  const published = publishedById.get(treatment.id);
  assert.ok(published, `${treatment.id} has a published qualification row`);
  const receipt = JSON.parse(fs.readFileSync(path.join(root, published.receiptPath), "utf8"));
  if (treatment.status === "qualified") {
    assert.equal(published.verdict, "PASS", `${treatment.id} status follows the published PASS`);
    assert.equal(receipt.verdict, "PASS", `${treatment.id} has a PASS receipt`);
    assert.ok(treatment.qualificationRefs.includes(published.receiptHash));
  } else {
    assert.notEqual(published.verdict, "PASS", `${treatment.id} without PASS evidence remains unavailable`);
  }
}
assert.equal(registry.treatments.find(row => row.id === "comparison").status, "qualified", "comparison is available through its receipt-backed registry selection");
assert.equal(resolveTreatment(root, "comparison", { channel: "engineering-megaprojects" }).status, "qualified");
const directional = registry.treatments.find(row => row.id === "directional-wipe");
const renderer = await loadTreatmentRenderer(root, directional);
const transitionParams = { seam: { incomingBeatId: "beat-a", outgoingBeatId: "beat-b", matchAxis: "direction", transitionWindowSec: 0.4, easing: "power1.inOut", motionAligned: true, speedRatio: 1 } };
assert.equal(renderer.renderer.validateParams(transitionParams, { beat: { durationSec: 2 } }).valid, true);
assert.equal(renderer.renderer.validateParams({ ...transitionParams, seam: { ...transitionParams.seam, transitionWindowSec: 0.81 } }).valid, false);
const transitionFragment = renderer.renderer.render({ params: transitionParams, beat: { id: "beat-b", durationSec: 2 } });
assert.match(transitionFragment.timeline, /duration:0\.400,ease:'power1\.inOut'/);
assert.equal(pairFixture.renderPolicy.gpuRequired, true);
assert.equal(pairFixture.renderPolicy.reviewRequired, true);

console.log("test_comparison_treatment: PASS (paired identities, source/right hashes, dimensions, color space, transition window/easing, and receipt-backed registry availability)");
