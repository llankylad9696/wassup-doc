import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { bindStoryboardIntent } from "./creative_author_bridge.mjs";
import { CATALOG_TREATMENT_IDS, validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";
import { loadTreatmentRegistry, loadTreatmentRenderer, resolveEnabledTreatments, validateTreatmentRegistry } from "./lib/treatment_registry.mjs";
import { loadSceneKinds } from "./lib/scene_router.mjs";
import { treatmentFamily } from "./lib/adaptive_contract.mjs";

const root = process.cwd();
const metadata = JSON.parse(fs.readFileSync(path.join(root, "build/config/hyperframes_catalog_adopted.json"), "utf8"));
const registry = loadTreatmentRegistry(root);
const scenes = loadSceneKinds(root);
const ids = new Set(metadata.items.map(row => row.id));
const registryById = new Map(registry.treatments.map(row => [row.id, row]));
const sceneById = new Map(scenes.kinds.map(row => [row.id, row]));
const hash = crypto.createHash("sha256").update("w69-synthetic").digest("hex");
const source = id => ({ sourceId: `SYNTH-${id}`, sourceType: "synthetic-fixture", citation: `Synthetic input for ${id}; not factual source material.`, sha256: hash, dateSourceId: `SYNTH-${id}` });

assert.equal(metadata.hyperframesVersion, "0.8.67");
assert.equal(CATALOG_TREATMENT_IDS.length, 46);
assert.equal(ids.size, 46);
assert.equal(validateTreatmentRegistry(registry).length, 0);
assert.equal(new Set(metadata.items.map(row => row.family)).size, 8);
const enabled = new Set(resolveEnabledTreatments(root, "engineering-megaprojects").ids);
for (const item of metadata.items) {
  const treatment = registryById.get(item.id);
  const scene = sceneById.get(item.id);
  assert.ok(treatment, `${item.id} has a treatment registry row`);
  assert.ok(scene, `${item.id} has a designed-scene kind`);
  assert.equal(treatment.family, item.family);
  assert.equal(scene.family, item.family);
  assert.ok(enabled.has(item.id), `${item.id} is enabled for the Titanic Works channel`);
  assert.equal(treatment.enabledByDefault, false, `${item.id} remains channel-selected by domain strategy`);
  assert.equal(treatment.renderer.module, "build/treatments/catalog_adopted.mjs#createCatalogAdoptedRenderer");
  assert.ok(fs.existsSync(path.join(root, item.registry.componentFile)), `${item.id} is installed/ported into the HyperFrames component library`);
  assert.equal(treatmentFamily(item.id), item.family);
  const loaded = await loadTreatmentRenderer(root, treatment);
  assert.equal(loaded.renderer.TREATMENT_ID, item.id, `${item.id} factory has an exact treatment id`);
  assert.equal(typeof loaded.renderer.validateParams, "function");
  assert.ok(scene.inputContract, `${item.id} has its typed designed-scene contract`);
  assert.ok(treatment.paramsSchema.properties?.source || !item.assetClasses?.includes("image"), `${item.id} binds factual/source inputs when needed`);
  assert.ok(treatment.variationCaps.maxPerSection > 0 && treatment.variationCaps.maxEpisodeShare <= 1);
}
const contractFor = id => metadata.items.find(row => row.id === id)?.inputContract;
assert.ok(contractFor("rack-focus").required.includes("foregroundSha256"), "rack focus requires its foreground mask hash");
assert.ok(contractFor("bar-chart-race").properties.frames.items.required.includes("dateSourceId"), "bar chart race requires source-bound dates per frame");
assert.ok(contractFor("us-map").properties.geometry.required.includes("outline"), "map outline cannot be invented by the renderer");
assert.ok(contractFor("before-after-wipe").properties.states.items.required.includes("dateSourceId"), "before/after dates bind to an evidence source");
assert.ok(contractFor("scroll-camera-story").properties.chapters.items.required.includes("sha256"), "scroll story frames are hash-bound");

const invalidCount = validateCatalogAdoptedParams("count-up", { value: 47, label: "Capacity", source: source("bare-number") }, { beat: { durationSec: 4 } });
assert.equal(invalidCount.valid, false, "a factual count cannot render without a unit");
assert.ok(invalidCount.errors.some(error => /unit/.test(error)));
const invalidSeries = validateCatalogAdoptedParams("decline-chart", { source: source("chart"), points: [{ label: "A", value: 5, unit: "MW" }, { label: "B", value: 2, unit: "MW" }] });
assert.equal(invalidSeries.valid, false, "factual series rows cannot omit source IDs");
const invalidDateSource = source("lower-third"); delete invalidDateSource.dateSourceId;
const invalidDate = validateCatalogAdoptedParams("lt-side-rule", { title: "Chapter", place: "Test place", date: "20XX", source: invalidDateSource }, { beat: { durationSec: 4 } });
assert.equal(invalidDate.valid, false, "date labels require a date source binding");
const invalidRecon = validateCatalogAdoptedParams("titlecard-calm", { title: "Rebuilt sequence", reconstruction: true }, { beat: { durationSec: 5 } });
assert.equal(invalidRecon.valid, false, "reconstructions must carry the exact visible label");
const invalidDolly = validateCatalogAdoptedParams("camera-dolly-zoom", { source: source("dolly"), label: "Hero", depthMap: { file: "depth.svg", sha256: hash, maskConfidence: .95 }, heroMoment: false }, { media: { mediaType: "image", file: "image.svg" }, beat: { durationSec: 5 } });
assert.equal(invalidDolly.valid, false, "dolly zoom cannot be used outside an approved hero moment");
const invalidTransition = validateCatalogAdoptedParams("cut-the-curve", { seam: { incomingBeatId: "a", outgoingBeatId: "b", matchAxis: "direction", transitionWindowSec: .4, motionAligned: true, speedRatio: 2, cutAtMotionFraction: .5 } });
assert.equal(invalidTransition.valid, false, "curve cuts must match movement speed");
const invalidMap = validateCatalogAdoptedParams("us-map", { source: source("map"), geometry: { coordinates: [[.2, .2]], sourceId: "SYNTH-map", sha256: hash } });
assert.equal(invalidMap.valid, false, "map geometry must be explicitly source-bound and cannot fall back to invented outlines");
const invalidRaceDate = validateCatalogAdoptedParams("bar-chart-race", { source: source("race"), frames: [{ date: "2020", dateSourceId: "wrong-date-record", rows: [{ label: "A", value: 1, unit: "MW", sourceId: "SYNTH-race" }, { label: "B", value: 2, unit: "MW", sourceId: "SYNTH-race" }] }, { date: "2024", dateSourceId: "SYNTH-race", rows: [{ label: "A", value: 2, unit: "MW", sourceId: "SYNTH-race" }, { label: "B", value: 1, unit: "MW", sourceId: "SYNTH-race" }] }] });
assert.equal(invalidRaceDate.valid, false, "bar chart race dates must use the cited date source");

const goodPush = { source: source("photo"), label: "Bound image detail", fontPxAt1080: 42 };
const imageBeat = { id: "beat-a", timelineStartSec: 0, timelineEndSec: 4, media: { mediaType: "image", file: "assets/synthetic.svg", sha256: hash, allocationId: "alloc-a", catalogTreatmentParamsById: { "push-in": goodPush } } };
const nextBeat = { id: "beat-b", timelineStartSec: 4, timelineEndSec: 8, media: { mediaType: "video", file: "assets/synthetic.mp4", allocationId: "alloc-b" } };
const commonRow = (beatId, allocationId) => ({ beatId, intent: "Use the source detail to make the beat understandable and concrete.", treatment: { family: "still-camera", motionTreatment: null, catalogTreatmentId: beatId === "beat-a" ? "push-in" : null }, mediaPreference: [allocationId], timingNote: "Hold long enough to read the source label.", beatThemTreatment: "Make the real source detail the visual focus.", variationNote: "The restrained camera move differs from surrounding beats.", rationale: "The bound image contains the exact visible detail named here." });
const bound = bindStoryboardIntent({ root, scaffold: { episode: "EP999", domainStrategy: "engineering-megaprojects", styleProfile: "documentary", beats: [imageBeat, nextBeat] }, census: { episode: "EP999", allocations: [{ allocationId: "alloc-a", beatId: "beat-a" }, { allocationId: "alloc-b", beatId: "beat-b" }] }, intent: { schemaVersion: 1, episode: "EP999", summary: "A source-bound treatment is selected for a synthetic binding test.", beats: [commonRow("beat-a", "alloc-a"), commonRow("beat-b", "alloc-b")] } });
assert.equal(bound.ok, true, JSON.stringify(bound.conflicts));
assert.equal(bound.revision.storyboard.beats[0].media.treatmentId, "push-in");
assert.deepEqual(bound.revision.storyboard.beats[0].media.treatmentParams, goodPush, "Opus selects the treatment id while deterministic source-bound params are copied by the binder");

const transitionParams = { seam: { incomingBeatId: "beat-a", outgoingBeatId: "beat-b", matchAxis: "direction", transitionWindowSec: .4, easing: "power1.inOut", motionAligned: true, speedRatio: 1, matchEvidence: "The source motion vectors continue along the same direction.", cutAtMotionFraction: .5 } };
const transitionScaffold = { episode: "EP999", domainStrategy: "engineering-megaprojects", styleProfile: "documentary", beats: [
  { ...imageBeat, media: { ...imageBeat.media, mediaType: "video", catalogTransitionParamsById: { "cut-the-curve": transitionParams } } },
  { ...nextBeat, timelineStartSec: 4 },
] };
const transitionRows = [commonRow("beat-a", "alloc-a"), commonRow("beat-b", "alloc-b")].map(row => ({ ...row, treatment: { family: "still-camera", motionTreatment: null, catalogTreatmentId: null } }));
transitionRows[0].transitionTreatmentId = "cut-the-curve";
const transitionBound = bindStoryboardIntent({ root, scaffold: transitionScaffold, census: { episode: "EP999", allocations: [{ allocationId: "alloc-a", beatId: "beat-a" }, { allocationId: "alloc-b", beatId: "beat-b" }] }, intent: { schemaVersion: 1, episode: "EP999", summary: "A doctrine-bound transition selection is tested against its exact adjacent beat pair.", beats: transitionRows } });
assert.equal(transitionBound.ok, true, JSON.stringify(transitionBound.conflicts));
assert.equal(transitionBound.revision.storyboard.beats[0].transition.treatmentId, "cut-the-curve");

const fontManifest = JSON.parse(fs.readFileSync(path.join(root, "fonts/catalog-adopted-fonts.json"), "utf8"));
for (const font of fontManifest.fonts) assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(root, font.file))).digest("hex"), font.sha256, `${font.file} hash matches its local manifest`);
assert.ok(fs.readFileSync(path.join(root, "fonts/catalog-adopted.css"), "utf8").includes("url(\"./Inter-Variable-400-600-v20-latin.woff2\")"));
console.log("test_catalog_adopted_treatments: PASS (46 registry/scene contracts, channel enablement, provenance failures, storyboard binding, local font hashes)");
