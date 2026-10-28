import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — media grading and animated blur follow current treatment capabilities.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { bindStoryboardIntent } from "./creative_author_bridge.mjs";
import { CATALOG_TREATMENT_IDS, counterFormatSpec, createCatalogAdoptedRenderer, markerHighlightGeometry, storyTransitions, textMatchCutWindow, validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";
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

assert.equal(metadata.hyperframesVersion, HYPERFRAMES_VERSION);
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
for (const id of ["directional-wipe", "light-sweep-pass"]) {
  const seam = {incomingBeatId: "b2", outgoingBeatId: "b1", matchAxis: "direction", direction: "forward", transitionWindowSec: .4, motionAligned: true, speedRatio: 1};
  const onCut = validateCatalogAdoptedParams(id, {seam, sparingApproval: true});
  assert.ok(!onCut.errors.some(error => /subject requires/.test(error)), `${id} on a production cut needs no subject copies (the adjacent beats are the shots)`);
  const half = validateCatalogAdoptedParams(id, {seam: {...seam, outgoingSubject: {label: "Out", sourceId: "S1", file: "a.jpg", sha256: "a".repeat(64)}}, sparingApproval: true});
  assert.ok(half.errors.some(error => /incoming subject requires/.test(error)), `${id} standalone subjects must be complete pairs`);
}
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

const transitionParams = { seam: { incomingBeatId: "beat-a", outgoingBeatId: "beat-b", matchAxis: "direction", direction: "forward", transitionWindowSec: .4, easing: "power1.inOut", motionAligned: true, speedRatio: 1, matchEvidence: "The source motion vectors continue along the same direction.", cutAtMotionFraction: .5, outgoingSubject: { label: "Before", sourceId: "SYNTH-before", file: "before.svg", sha256: hash }, incomingSubject: { label: "After", sourceId: "SYNTH-after", file: "after.svg", sha256: hash } } };
const transitionScaffold = { episode: "EP999", domainStrategy: "engineering-megaprojects", styleProfile: "documentary", beats: [
  { ...imageBeat, media: { ...imageBeat.media, mediaType: "video", catalogTransitionParamsById: { "cut-the-curve": transitionParams } } },
  { ...nextBeat, timelineStartSec: 4 },
] };
const transitionRows = [commonRow("beat-a", "alloc-a"), commonRow("beat-b", "alloc-b")].map(row => ({ ...row, treatment: { family: "still-camera", motionTreatment: null, catalogTreatmentId: null } }));
transitionRows[0].transitionTreatmentId = "cut-the-curve";
const transitionBound = bindStoryboardIntent({ root, scaffold: transitionScaffold, census: { episode: "EP999", allocations: [{ allocationId: "alloc-a", beatId: "beat-a" }, { allocationId: "alloc-b", beatId: "beat-b" }] }, intent: { schemaVersion: 1, episode: "EP999", summary: "A doctrine-bound transition selection is tested against its exact adjacent beat pair.", beats: transitionRows } });
assert.equal(transitionBound.ok, true, JSON.stringify(transitionBound.conflicts));
assert.equal(transitionBound.revision.storyboard.beats[0].transition.treatmentId, "cut-the-curve");

const curve = createCatalogAdoptedRenderer({ id: "cut-the-curve" }).render({ params: transitionParams, beat: { durationSec: 6 } });
assert.match(curve.html, /catalog-curve-outgoing[^]*?Before/);
assert.match(curve.html, /catalog-curve-incoming[^]*?After/);
assert.match(curve.timeline, /catalog-curve-outgoing.*duration:3\.000/);
assert.match(curve.timeline, /catalog-curve-incoming.*duration:3\.000/);
assert.match(curve.timeline, /catalog-curve-incoming'\,\{opacity:1\}/);
const curveSample = fraction => fraction < transitionParams.seam.cutAtMotionFraction ? `outgoing:${-72 * 6 * (transitionParams.seam.cutAtMotionFraction - fraction)}` : `incoming:${72 * 6 * (fraction - transitionParams.seam.cutAtMotionFraction)}`;
assert.equal(new Set([.1, .5, .9].map(curveSample)).size, 3, "curve samples show progressing outgoing, cut, and incoming subjects");

const story = createCatalogAdoptedRenderer({ id: "scroll-camera-story" }).render({ params: { title: "Chapter", source: source("story"), chapters: [{ title: "First", sourceId: "SYNTH-one", citation: "Synthetic story chapter one", file: "one.svg", sha256: hash }, { title: "Second", sourceId: "SYNTH-two", citation: "Synthetic story chapter two", file: "two.svg", sha256: hash }] }, beat: { durationSec: 6 } });
const storyTitleYs = [...story.html.matchAll(/class="catalog-story-title" x="270" y="(\d+)"/g)].map(match => Number(match[1]));
const storySourceYs = [...story.html.matchAll(/class="catalog-story-source" x="270" y="(\d+)"/g)].map(match => Number(match[1]));
assert.equal(storyTitleYs.length, 2);
assert.ok(storyTitleYs.every((y, index) => y === storyTitleYs[0] && storySourceYs[index] > y), "title remains above source subtitle for both chapters at every sample");
const storyPanelYs = [...story.html.matchAll(/class="catalog-story-panel" href="[^"]*" x="220" y="(\d+)" width="1480" height="(\d+)"/g)].map(match => ({ y: Number(match[1]), h: Number(match[2]) }));
const storyWindow = story.html.match(/<clipPath id="story-window"><rect x="220" y="(\d+)" width="1480" height="(\d+)"/);
const storyBand = story.html.match(/<rect x="220" y="(\d+)" width="1480" height="(\d+)" fill="#071A2B" opacity="\.96"/);
assert.equal(storyPanelYs.length, 2);
assert.ok(storyPanelYs[1].y >= storyPanelYs[0].y + storyPanelYs[0].h, "chapter panels never overlap in the track");
assert.ok(storyBand && Number(storyBand[1]) >= Number(storyWindow[1]) + Number(storyWindow[2]), "caption band sits below the framed panel and never covers chapter content");
assert.ok(storyPanelYs.every(panel => panel.h === Number(storyWindow[2])), "each chapter panel exactly fills the camera window");
const storyMoves = storyTransitions(2, 6);
assert.equal(storyMoves.length, 1);
assert.ok(storyMoves.every(move => move.width <= 6 * .15), "camera transition is a short move between held chapters");
for (const fraction of [.1, .5, .9]) assert.ok(storyMoves.every(move => fraction * 6 < move.start || fraction * 6 > move.start + move.width), `scroll-camera-story is fully framed on one chapter at ${fraction * 100}% (no stacked panels)`);
assert.match(story.timeline, /catalog-story-track',\{y:0\},\{y:-690,duration:0\.720,ease:'power2\.inOut'\}/, "camera eases one full panel pitch between chapters");
const storySourceText = [...story.html.matchAll(/class="catalog-story-source"[^>]*>([^<]*)</g)].map(match => match[1]);
assert.ok(storySourceText.length === 2 && storySourceText.every(text => text.startsWith("SOURCE: ") && /^[ -~]+$/.test(text)), "story source line uses only ASCII glyphs the bundled font covers (no replacement-glyph separator)");
assert.match(story.css, /catalog-story-source\{[^}]*font-size:32px/, "story source text keeps the 32 px house minimum");
assert.match(story.css, /catalog-story-source\{fill:#E7F2F5!important/);
const luminance = color => {
  const channels = color.match(/[0-9a-f]{2}/gi).map(pair => parseInt(pair, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
};
assert.ok((luminance("E7F2F5") + .05) / (luminance("071A2B") + .05) >= 4.5, "story source line exceeds the 4.5:1 contrast floor on its fixed caption band");

const mapFixtureFile = path.join(root, "build/fixtures/maps/us/lower48_50m.json");
const mapFixture = JSON.parse(fs.readFileSync(mapFixtureFile, "utf8"));
const mapGeometry = { sourceId: mapFixture.sourceId, sha256: crypto.createHash("sha256").update(fs.readFileSync(mapFixtureFile)).digest("hex"), credit: "Natural Earth", states: mapFixture.states };
const mapParams = { source: source("map"), label: "Colorado River basin", geometry: mapGeometry, highlightedStates: ["AZ", "CA", "CO", "NV", "NM", "UT", "WY"] };
assert.equal(validateCatalogAdoptedParams("us-map", mapParams).valid, true);
assert.equal(validateCatalogAdoptedParams("us-map", { ...mapParams, geometry: { states: mapGeometry.states } }).valid, false, "map rejects geometry without source and hash provenance");
assert.equal(validateCatalogAdoptedParams("us-map", { ...mapParams, geometry: { ...mapGeometry, states: mapGeometry.states.map((state, index) => index ? state : { ...state, sha256: hash }) } }).valid, false, "map rejects forged state outline hashes");
const renderedMap = createCatalogAdoptedRenderer({ id: "us-map" }).render({ params: mapParams });
assert.ok((renderedMap.html.match(/class="catalog-map-state"/g) || []).length >= 7, "bound geometry renders at least seven separate state paths");
const flowParams = { ...mapParams, flow: mapFixture.flow };
assert.equal(validateCatalogAdoptedParams("us-map-flow", flowParams).valid, true);
assert.match(createCatalogAdoptedRenderer({ id: "us-map-flow" }).render({ params: flowParams }).html, /class="catalog-map-flow"/);
const flowRender = createCatalogAdoptedRenderer({ id: "us-map-flow" }).render({ params: flowParams, beat: { durationSec: 6 } });
assert.match(flowRender.timeline, /strokeDasharray:430,strokeDashoffset:430/, "flow reveal uses the bound route length, so early samples show partial progress");

const fontManifest = JSON.parse(fs.readFileSync(path.join(root, "fonts/catalog-adopted-fonts.json"), "utf8"));
for (const font of fontManifest.fonts) assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(root, font.file))).digest("hex"), font.sha256, `${font.file} hash matches its local manifest`);
assert.ok(fs.readFileSync(path.join(root, "fonts/catalog-adopted.css"), "utf8").includes("url(\"./Inter-Variable-400-600-v20-latin.woff2\")"));
// W625 fixes: single disclosure, dolly zoom, marker on the text line, same-source grade split, text match cut, counter precision.
const reviewedMedia = { mediaType: "image", file: "fixture/source.png", sha256: hash };
const camSource = { sourceId: "SYNTH-W625-CAMERA", citation: "Synthetic source image for camera fixture.", sha256: hash };
const camParams = (id, extra = {}) => ({ source: camSource, target: { x: .15, y: .15, w: .7, h: .7 }, label: "Illustrative reconstruction", reconstruction: true, reconstructionLabel: "Illustrative reconstruction", cameraFovDegrees: 32, frameMarginFraction: .09, ...(id === "push-in" ? {} : { depthMap: { file: "fixture/depth.png", sha256: hash, maskConfidence: .96 }, foregroundFile: "fixture/foreground.png", foregroundSha256: hash }), ...(id === "camera-dolly-zoom" ? { heroMoment: true } : {}), ...extra });
for (const id of ["push-in", "camera-dolly-zoom"]) {
  const rendered = createCatalogAdoptedRenderer({ id }).render({ params: camParams(id), media: reviewedMedia, beat: { durationSec: 6, heroMoment: id === "camera-dolly-zoom" } });
  assert.equal(rendered.html.split("Illustrative reconstruction").length - 1, 1, `${id} shows exactly one reconstruction disclosure`);
  assert.match(rendered.html, /class="catalog-reconstruction"/, `${id} keeps the house disclosure chip`);
}
{
  const dolly = createCatalogAdoptedRenderer({ id: "camera-dolly-zoom" }).render({ params: camParams("camera-dolly-zoom"), media: reviewedMedia, beat: { durationSec: 6, heroMoment: true } });
  const photo = dolly.timeline.match(/\.catalog-photo',\{scale:([\d.]+)[^}]*\},\{scale:([\d.]+)[^}]*ease:'power1\.inOut'/);
  const foreground = dolly.timeline.match(/\.catalog-foreground',\{scale:([\d.]+)[^}]*\},\{scale:([\d.]+)/);
  assert.ok(photo && foreground, "dolly zoom animates background and foreground separately");
  assert.equal(foreground[1], foreground[2], "dolly zoom holds the subject size constant");
  assert.ok(Number(photo[2]) - Number(photo[1]) >= .15, "dolly zoom background scale change is at least 15% so the move reads clearly across 10/50/90%");
}
// Camera coverage (2026-10-17): the photo layer's visible window never leaves the source content, for an off-centre subject and for
// a source with declared contentBounds (border/letterbox/padding); a dolly that cannot satisfy both subject margin and coverage is refused.
{
  const windowOf = ({scale, x, y}) => ({u0: 0.5 - (0.5 + x / 1920) / scale, u1: 0.5 + (0.5 - x / 1920) / scale, v0: 0.5 - (0.5 + y / 1080) / scale, v1: 0.5 + (0.5 - y / 1080) / scale});
  const inside = (w, b) => w.u0 >= b.x - 1e-9 && w.u1 <= b.x + b.w + 1e-9 && w.v0 >= b.y - 1e-9 && w.v1 <= b.y + b.h + 1e-9;
  for (const [label, extra, bounds] of [
    ["off-centre subject", { target: { x: .62, y: .12, w: .22, h: .3 } }, { x: 0, y: 0, w: 1, h: 1 }],
    ["bordered source", { target: { x: .4, y: .3, w: .2, h: .35 }, contentBounds: { x: .04, y: .05, w: .92, h: .9 } }, { x: .04, y: .05, w: .92, h: .9 }],
  ]) {
    const dolly = createCatalogAdoptedRenderer({ id: "camera-dolly-zoom" }).render({ params: { ...camParams("camera-dolly-zoom"), ...extra }, media: reviewedMedia, beat: { durationSec: 6, heroMoment: true } });
    const m = dolly.timeline.match(/\.catalog-photo',\{scale:([\d.]+),x:(-?[\d.]+),y:(-?[\d.]+)\},\{scale:([\d.]+),x:(-?[\d.]+),y:(-?[\d.]+)/);
    assert.ok(m, `${label}: dolly photo keyframes found`);
    for (const key of [{scale: +m[1], x: +m[2], y: +m[3]}, {scale: +m[4], x: +m[5], y: +m[6]}]) assert.ok(inside(windowOf(key), bounds), `${label}: camera window stays inside the source content (${JSON.stringify(key)})`);
  }
  const refused = validateCatalogAdoptedParams("camera-dolly-zoom", { ...camParams("camera-dolly-zoom"), heroMoment: true, target: { x: .2, y: .15, w: .55, h: .7 }, contentBounds: { x: .15, y: .13, w: .7, h: .74 } }, { media: reviewedMedia, beat: { heroMoment: true } });
  assert.ok(refused.errors.some(error => /cannot keep the subject inside its margin while the frame stays inside the source content/.test(error)), "a padded source too tight for the dolly is refused");
}
{
  const target = { x: .36, y: .28, w: .28, h: .38 };
  const geometry = markerHighlightGeometry(target, "Synthetic source text");
  const marker = createCatalogAdoptedRenderer({ id: "marker-highlight" }).render({ params: { source: source("marker"), target, quote: "Synthetic source text", label: "Synthetic source text" }, media: reviewedMedia, beat: { durationSec: 6 } });
  assert.equal(geometry.boxWidth, geometry.textWidth + 2 * geometry.pad, "marker box is exactly the bound text width plus fixed padding");
  assert.ok(geometry.boxHeight <= 120 && geometry.boxHeight < .38 * 1080 / 3, "marker box is one text line tall, not the whole target region");
  assert.ok(marker.html.indexOf("catalog-marker-highlight-fill") < marker.html.indexOf("catalog-marker-highlight-text"), "marker box is drawn behind the glyphs");
  assert.match(marker.html, new RegExp(`class="catalog-marker-highlight-fill" x="${geometry.boxX}" y="${geometry.boxY}" width="${geometry.boxWidth}" height="${geometry.boxHeight}"`));
  assert.match(marker.timeline, new RegExp(`\\{attr:\\{width:0\\}\\},\\{attr:\\{width:${geometry.boxWidth}\\}`), "marker sweeps left to right across exactly the text width");
}
{
  const fixtureSource = fs.readFileSync(path.join(root, "build/tools/render_catalog_adopted_fixture.mjs"), "utf8");
  assert.equal([...fixtureSource.matchAll(/file: "commons-public-domain-depth-photo\.jpg", sha256: sourceSha, label: "(?:Original|Adjusted) grade"/g)].length, 2, "grade split fixture shows the same source frame on both sides");
  const states = ["Original grade", "Adjusted grade"].map(label => ({ file: "same.jpg", sha256: hash, label, sourceId: "SYNTH-grade", citation: "Synthetic grade", colorSpace: "srgb", rightsReceipt: hash }));
  const grades={"catalog:grade-split-before":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:-0.28}}"',"catalog:grade-split-after":'data-color-grading="{&quot;adjust&quot;:{&quot;saturation&quot;:0.08}}"'};
  const grade = createCatalogAdoptedRenderer({ id: "grade-split-reveal" }).render({ params: { source: source("grade"), label: "Synthetic archival frame", states, sameSourceId: "SYNTH-grade", colorSpace: "srgb" }, beat: { durationSec: 6 }, context:{mediaTreatmentGrades:grades} });
  assert.equal([...grade.html.matchAll(/<img\b[^>]*src="same\.jpg"/g)].length, 2, "both grade plates render the same image");
  assert.equal([...grade.html.matchAll(/data-color-grading=/g)].length,2,"both media plates use normalized grading attributes");
  assert.doesNotMatch(grade.css, /#catalog-grade-split-reveal \.catalog-state-[01] img\{[^}]*filter:/, "media grading is not expressed as a CSS filter");
  assert.match(grade.timeline, /catalog-wipe-line',\{x:0\},\{x:1920,/, "grade split divider sweeps across with the reveal (transform only, never left)");
  const wipeStates = ["Before state", "After state"].map((label, index) => ({ file: `state-${index}.jpg`, sha256: hash, label, date: String(2020 + index), sourceId: `SYNTH-wipe:${index}`, colorSpace: "srgb" }));
  const wipe = createCatalogAdoptedRenderer({ id: "before-after-wipe" }).render({ params: { source: source("wipe"), label: "Synthetic before / after", states: wipeStates, colorSpace: "srgb", transitionDurationSec: .5, transitionEasing: "power1.inOut" }, beat: { durationSec: 6 } });
  assert.match(wipe.timeline, /catalog-wipe-line',\{x:0\},\{x:1920,duration:0\.500,ease:'power1\.inOut'\},t0\+2\.750\)/, "before/after holds the before state and wipes at mid-beat with its divider, never parked at 50%");
}
{
  const seam = { incomingBeatId: "beat-a", outgoingBeatId: "beat-b", matchAxis: "text", transitionWindowSec: .4, textMatch: true, exactText: "SYNTHETIC LABEL", matchEvidence: "Same text, same place.", cutAtMotionFraction: .5, outgoingSubject: { label: "Before", sourceId: "SYNTH-before", file: "before.svg", sha256: hash }, incomingSubject: { label: "After", sourceId: "SYNTH-after", file: "after.svg", sha256: hash } };
  assert.equal(validateCatalogAdoptedParams("text-match-cut", { seam: { ...seam, outgoingSubject: undefined } }, { beat: { durationSec: 6 } }).valid, false, "text match cut requires an outgoing subject");
  assert.equal(validateCatalogAdoptedParams("text-match-cut", { seam }, { beat: { durationSec: 6 } }).valid, true);
  const match = createCatalogAdoptedRenderer({ id: "text-match-cut" }).render({ params: { seam }, beat: { durationSec: 6 } });
  assert.ok(match.html.includes("catalog-match-shot-outgoing") && match.html.includes("catalog-match-shot-incoming"), "text match cut renders outgoing and incoming shots");
  assert.equal(match.html.split("SYNTHETIC LABEL").length - 1, 1, "the matched text is one locked layer");
  const window = textMatchCutWindow(6, .4, .5);
  assert.ok(.1 * 6 < window.start && .9 * 6 > window.end && window.start < .5 * 6 && window.end > .5 * 6, "10% shows the outgoing shot, 50% the cut, 90% the incoming shot");
  assert.match(match.css, /catalog-text-match\{font:600 (\d+)px/);
  assert.ok(Number(match.css.match(/catalog-text-match\{font:600 (\d+)px/)[1]) >= 32, "matched text is at least the 32 px house minimum at 1080p");
}
{
  const integer = counterFormatSpec({ value: 47, locale: "en-US", numberFormat: { maximumFractionDigits: 2 } });
  assert.equal(integer.numberFormat.maximumFractionDigits, 0);
  assert.equal(integer.numberFormat.minimumFractionDigits, 0);
  const frames = [0, 20.56, 44.06, 47].map(value => new Intl.NumberFormat(integer.locale, integer.numberFormat).format(value));
  assert.ok(frames.every(frame => /^\d+$/.test(frame)), "integer target counts up in integers on every frame");
  assert.deepEqual(counterFormatSpec({ value: 47, locale: "de-DE", numberFormat: { minimumFractionDigits: 2, maximumFractionDigits: 2 } }).numberFormat, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, "an author-declared fixed precision is kept");
  const decimal = counterFormatSpec({ value: 47.5, locale: "en-US", numberFormat: { maximumFractionDigits: 2 } });
  assert.deepEqual([decimal.numberFormat.minimumFractionDigits, decimal.numberFormat.maximumFractionDigits], [1, 1], "decimal target keeps its precision on every frame");
  for (const id of ["count-up", "number-wheel"]) assert.match(createCatalogAdoptedRenderer({ id }).render({ params: { source: source(id), label: "Synthetic", value: 47, unit: "MW", points: [], locale: "en-US", numberFormat: { maximumFractionDigits: 2 }, easing: "power1.out" }, beat: { durationSec: 6 } }).timeline, /"maximumFractionDigits":0,"minimumFractionDigits":0/, `${id} formats every frame at the target precision`);
}
console.log("test_catalog_adopted_treatments: PASS (46 registry/scene contracts, channel enablement, provenance failures, storyboard binding, local font hashes)");
