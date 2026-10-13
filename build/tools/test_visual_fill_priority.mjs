#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {chooseVisualFill, classifyVisualFill, isAtmosphereLayer, validateVisualFillPriority} from "./lib/visual_fill_priority.mjs";
import {loadSourcingMixBands} from "./lib/visual_fill_priority.mjs";
import {planTreatment} from "./lib/treatment_planner.mjs";
import {sceneVarietyScore} from "./lib/scene_router.mjs";
import {semanticPassGraph, assignGlobally, assignPartial} from "./lib/selection_graph.mjs";
import {youtubeSourceVarietyErrors} from "./lib/youtube_source_variety.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";

// The S18 census rule covers plain evidence cards as a capped last resort.

const policy = JSON.parse(fs.readFileSync(new URL("../config/media_review_policy.json", import.meta.url), "utf8"));
const domainConfig = JSON.parse(fs.readFileSync(new URL("../config/domain_strategies.json", import.meta.url), "utf8"));
const noBandStrategyId = Object.entries(domainConfig.strategies).find(([, strategy]) => !strategy.sourcing?.recommendedMixBandsPct)?.[0];
assert.ok(noBandStrategyId, "fixture selects a registered strategy with no sourcing band to exercise the configured generic fallback");
const genericMix = loadSourcingMixBands(process.cwd(), {channelProfile: {domain_strategy: noBandStrategyId}});
const rows = values => values.map((value, index) => ({allocationId: `a${index}`, lane: "visual-primary", timelineStartSec: index * 5, ...value}));

assert.equal(classifyVisualFill({selectedMediaType: "video"}), "real-footage");
assert.equal(classifyVisualFill({selectedMediaType: "image"}), "reviewed-still");
assert.equal(classifyVisualFill({selectedMediaType: "model3d"}), "catalog-treatment");
assert.equal(classifyVisualFill({outcome: "generated-selected"}), "generated-illustration");
assert.equal(isAtmosphereLayer("warm-grain"), true);
assert.equal(isAtmosphereLayer("chart"), false);
assert.equal(sceneVarietyScore("chart", [{kindId: "chart", startSec: 2}], {maxConsecutiveSameKind: 1}, 8), 0,
  "scene-router variety scoring hard-blocks the same scene kind on the next beat");
const sameBeatGraph = semanticPassGraph({slot: [
  {id: "still", contentHash: "a".repeat(64), weighted: 99, mediaType: "image", passesFloor: true},
  {id: "model", contentHash: "c".repeat(64), weighted: 100, mediaType: "model3d", passesFloor: true},
  {id: "clip", contentHash: "b".repeat(64), weighted: 70, mediaType: "video", passesFloor: true},
]}, ["slot"]);
assert.deepEqual(sameBeatGraph[0].eligible.map(row => row.id), ["clip", "still", "model"], "the selection graph preserves clip, still, and 3D fill order");

const engineeringStrategy = JSON.parse(fs.readFileSync(new URL("../config/domain_strategies.json", import.meta.url), "utf8")).strategies["engineering-megaprojects"];
const youtubeVarietyPolicy = engineeringStrategy.youtube.sourceVariety;
const youtubeCandidate = (beat, sourceVideoId, suffix, weighted) => ({
  id: `${beat}-${sourceVideoId}-${suffix}`, contentHash: crypto.createHash("sha256").update(`${beat}-${sourceVideoId}-${suffix}`).digest("hex"), mediaType: "video",
  weighted, passesFloor: true, provider: "youtube", providerId: sourceVideoId, sourceVideoId, usedSeconds: 9,
});
const youtubeGraph = Array.from({length: 5}, (_, order) => {
  const name = `youtube-beat-${order}`;
  return {name, order, eligible: [youtubeCandidate(name, "shared-source", "1", 100), youtubeCandidate(name, `unique-source-${order}`, "2", 90)]};
});
const variedAssignment = assignGlobally(youtubeGraph, {youtubeSourceVariety: youtubeVarietyPolicy});
assert.equal(variedAssignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "S15 backtracks away from repeatedly preferred footage when source variety requires it");
assert.equal(youtubeGraph.length - variedAssignment.selections.filter(row => !row.concededTo).length, 4,
  "only one of five selected excerpts may use the repeated source at the configured twenty-percent share cap");
const selectedYoutubeRows = variedAssignment.selections.map(selection => youtubeGraph[selection.order].eligible.find(candidate => candidate.id === selection.assetId));
assert.deepEqual(youtubeSourceVarietyErrors(selectedYoutubeRows, youtubeVarietyPolicy), [], "the S15 selected set satisfies the domain source-variety contract that S18 rechecks");
const overusedYoutubeRows = Array.from({length: 5}, (_, index) => youtubeCandidate(`overused-${index}`, "one-source", String(index), 100));
assert(youtubeSourceVarietyErrors(overusedYoutubeRows, youtubeVarietyPolicy).some(error => /per-source limit/.test(error)));
assert(youtubeSourceVarietyErrors(overusedYoutubeRows, youtubeVarietyPolicy).some(error => /at least 5 required/.test(error)), "S18 census rejects a batch below the distinct-source floor");
const partialYoutubeGraph = Array.from({length: 3}, (_, order) => ({name: `partial-youtube-${order}`, order,
  eligible: [youtubeCandidate(`partial-youtube-${order}`, "one-source", String(order), 100)]}));
const partialYoutube = assignPartial(partialYoutubeGraph, {youtubeSourceVariety: youtubeVarietyPolicy});
assert.equal(partialYoutube.selections.length, 0, "S15 partial recovery does not checkpoint a subset that breaches the source's twenty-percent runtime share");
assert.equal(partialYoutube.unresolved.length, 3, "partial assignments violating the configured per-source runtime share are withheld from checkpoints");
assert.deepEqual(youtubeSourceVarietyErrors(partialYoutube.selections.map(row => partialYoutubeGraph[row.order].eligible.find(candidate => candidate.id === row.assetId)), youtubeVarietyPolicy), []);
const variedPartialGraph = Array.from({length:5},(_,order)=>({name:`varied-partial-${order}`,order,
  eligible:[youtubeCandidate(`varied-partial-${order}`,"shared-source",`preferred-${order}`,100),youtubeCandidate(`varied-partial-${order}`,`partial-unique-${order}`,"alternate",90)]}));
const variedPartial = assignPartial(variedPartialGraph,{youtubeSourceVariety:youtubeVarietyPolicy});
assert.equal(variedPartial.selections.length,5,"S15 partial recovery seeks distinct YouTube sources before pruning a valid provisional set");
assert.deepEqual(youtubeSourceVarietyErrors(variedPartial.selections.map(row=>variedPartialGraph[row.order].eligible.find(candidate=>candidate.id===row.assetId)),youtubeVarietyPolicy),[]);
assert(youtubeSourceVarietyErrors([{provider: "youtube", usedSeconds: 9}], youtubeVarietyPolicy).some(error => /identity is missing/.test(error)),
  "S18 fails closed when the selected source video identity was lost in projection");

const treatment = id => ({schemaVersion: 1, treatments: [{id, serves: [id, "data", "image", "route", "model", "diagram", "comparison"], enabledByDefault: true}]});
const chooseTreatment = (id, beat, history = []) => planTreatment(beat, {registry: treatment(id), engineWideFillPriority: true,
  noConsecutiveSameTreatment: true, noveltyRotation: true, adaptiveContract: {values: {}}, history}).treatmentId;
assert.equal(chooseTreatment("chart", {intent: "chart data series", dataSeries: [{label: "A", value: 2}, {label: "B", value: 3}]}), "chart",
  "series and numeric beats select a chart treatment");
assert.equal(chooseTreatment("map-route", {intent: "route geography", coordinates: [[1,2],[3,4]], geodataBinding: {bundleFile: "map.json"}}), "map-route",
  "bound places/routes select a map treatment");
assert.equal(chooseTreatment("object-3d", {intent: "physical object model 3d", modelAsset: {license: "CC0", reviewed: true}}), "object-3d",
  "a reviewed licensed physical model selects the 3D treatment");
assert.equal(chooseTreatment("diagram", {intent: "diagram scale cross-section", evidenceRows: [{value: 4}]}), "diagram",
  "physical structure and scale beats select a diagram treatment");
assert.equal(chooseTreatment("comparison", {intent: "comparison before-after", comparisonItems: ["before", "after"], mediaCandidates: [
  {file: "before.jpg", reviewed: true}, {file: "after.jpg", reviewed: true},
]}), "comparison", "comparison beats select the comparison treatment when both reviewed panels are bound");

const chosen = chooseVisualFill([
  {treatmentId: "chart", outcome: "designed-selected", contentMatchScore: 0.5},
  {treatmentId: "video", mediaType: "video", contentMatchScore: 0.2},
  {treatmentId: "still-motion", mediaType: "image", contentMatchScore: 1},
], {history: []});
assert.equal(chosen.treatmentId, "video", "footage is preferred at the same or better rung");
const fillLadder = [
  {treatmentId:"video",mediaType:"video",contentMatchScore:0.1},
  {treatmentId:"still-motion",mediaType:"image",contentMatchScore:0.9},
  {treatmentId:"chart",outcome:"designed-selected",contentMatchScore:1},
  {treatmentId:"generated",outcome:"generated-selected",contentMatchScore:1},
  {treatmentId:"evidence-card",selectedMediaType:"evidence-card",contentMatchScore:1},
];
for (const [index, rung] of ["real-footage","reviewed-still","catalog-treatment","generated-illustration","evidence-card"].entries()) {
  const selected = chooseVisualFill(fillLadder.slice(index));
  assert.equal(selected?.fillRung, rung, `W545 visual fill chooses ${rung} before lower rungs`);
}
const policyShift = {visualMixTargets:{defaults:{minimumRealVisualShare:0.4,minimumMovingFootageShare:0.2,maximumDesignedShare:0.5,maximumGeneratedShare:0.1}},visualFillPriority:{maxEvidenceCardShare:0.05}};
assert.equal(resolveVisualMixTargets(policyShift).minimumRealVisualShare,0.4,"W545 check reads the current resolved default visual target");
policyShift.visualMixTargets.byChannel = {fixture:{minimumRealVisualShare:0.8}};
assert.equal(resolveVisualMixTargets(policyShift,{channel_id:"fixture"}).minimumRealVisualShare,0.8,"W545 channel resolver changes the consumer target without a duplicated literal");
const mixedVisuals = rows(Array.from({length:10}, (_, index) => index<6?{selectedMediaType:"video"}:{outcome:"generated-selected"}));
const relaxed = validateVisualFillPriority({allocations:mixedVisuals,policy:{...policyShift,visualFillPriority:{...policyShift.visualFillPriority,maxConsecutiveHeavy:3}},profile:{channel_id:"other"},sourcingMixBands:genericMix});
const strict = validateVisualFillPriority({allocations:mixedVisuals,policy:{...policyShift,visualFillPriority:{...policyShift.visualFillPriority,maxConsecutiveHeavy:3}},profile:{channel_id:"fixture"},sourcingMixBands:genericMix});
assert.equal(relaxed.warnings.some(message => /real footage and reviewed stills/.test(message)),false,
  "W545 consumer accepts visual mix under the resolved default target");
assert.equal(strict.targets.minimumRealVisualShare,0.8,
  "W545 consumer reads the channel resolver target");
assert.equal(strict.warnings.some(message => /real footage and reviewed stills/.test(message)),true,
  "W545 consumer changes its verdict when the resolved channel target changes");
assert.equal(chooseVisualFill([{treatmentId: "chart", outcome: "designed-selected"}], {history: [{treatmentId: "chart"}]}), null,
  "a fill treatment cannot repeat on adjacent beats");
assert.equal(chooseVisualFill([{treatmentId: "video", mediaType: "video"}], {history: [{treatmentId: "video"}]}).mediaType, "video",
  "two generic video assets are not treated as the same named visual treatment");
assert.equal(chooseVisualFill([{treatmentId: "warm-grain", outcome: "designed-selected"}]), null,
  "atmosphere/look layers never qualify as fills");

const cardCap = validateVisualFillPriority({allocations: rows([
  ...Array.from({length: 19}, () => ({selectedMediaType: "video"})),
  {selectedMediaType: "evidence-card", assignmentResolution: "evidence-card"},
]), policy});
const cardAllocationTotal = Object.values(cardCap.counts).reduce((sum, count) => sum + count, 0);
assert.equal(cardCap.maximumCards, Math.floor(cardAllocationTotal * cardCap.targets.maxEvidenceCardShare + 1e-9));
assert.equal(cardCap.status, "within-targets");
const overCap = validateVisualFillPriority({allocations: rows([
  {selectedMediaType: "evidence-card", assignmentResolution: "evidence-card"},
  ...Array.from({length: 9}, () => ({selectedMediaType: "video"})),
  {selectedMediaType: "evidence-card", assignmentResolution: "evidence-card"},
  ...Array.from({length: 9}, () => ({selectedMediaType: "video"})),
]), policy});
assert.equal(overCap.status, "blocked");
assert.match(overCap.violations.join(" "), /episode cap/);

const blockedCard = validateVisualFillPriority({
  allocations: rows([{selectedMediaType: "evidence-card", assignmentResolution: "evidence-card"}, ...Array.from({length: 19}, () => ({selectedMediaType: "video"}))]),
  alternativesByAllocation: {a0: [{treatmentId: "chart", outcome: "designed-selected", selectedMediaType: "designed", reviewed: true}]},
  policy,
});
assert.match(blockedCard.violations.join(" "), /higher-priority catalog-treatment/);
const blockedCardForStill = validateVisualFillPriority({
  allocations: rows([{selectedMediaType: "evidence-card", assignmentResolution: "evidence-card"}, ...Array.from({length: 19}, () => ({selectedMediaType: "video"}))]),
  alternativesByAllocation: {a0: [{mediaType: "image", reviewed: true, eligible: true}]},
  policy,
});
assert.match(blockedCardForStill.violations.join(" "), /higher-priority reviewed-still/);

const variety = validateVisualFillPriority({allocations: rows([
  {selectedMediaType: "designed", treatmentId: "chart", heavy: true},
  {selectedMediaType: "designed", treatmentId: "chart", heavy: true},
  {selectedMediaType: "designed", treatmentId: "diagram", heavy: true},
  ...Array.from({length: 17}, () => ({selectedMediaType: "video"})),
]), policy});
assert.match(variety.violations.join(" "), /repeats on adjacent beats/);
assert.match(variety.violations.join(" "), /maxConsecutiveHeavy/);
const nonAdjacentRepeat = validateVisualFillPriority({allocations: rows([
  {selectedMediaType: "designed", treatmentId: "chart"}, {selectedMediaType: "video", treatmentId: "video"}, {selectedMediaType: "designed", treatmentId: "chart"},
]), policy});
assert(!nonAdjacentRepeat.violations.some(value => /repeats on adjacent beats/.test(value)), "a different fill between two charts resets the adjacent-treatment check");
const lyingRung = validateVisualFillPriority({allocations: rows([{selectedMediaType: "evidence-card", fillRung: "real-footage", assignmentResolution: "evidence-card"}]), policy});
assert.match(lyingRung.violations.join(" "), /conflicts with selected media\/outcome/);

const warning = validateVisualFillPriority({allocations: rows(Array.from({length: 20}, () => ({selectedMediaType: "image"}))), policy});
assert.equal(warning.status, "warning");
assert(warning.warnings.some(value => /moving footage/.test(value)), "mix shortfalls warn without failing the census");
const engineeringMix = loadSourcingMixBands(process.cwd(), {channelProfile: {domain_strategy: "engineering-megaprojects"}});
const engineeringBands = engineeringMix.bands;
const shareRows = designedPercent => rows(Array.from({length: 100}, (_, index) => index < designedPercent
  ? ({selectedMediaType: "designed", outcome: "designed-selected"}) : ({selectedMediaType: "video"})));
const atDomainMaximum = Math.floor(Number(engineeringBands.mapsDiagramsDocumentsAndMotionGraphics.max));
const designedAtDomainMaximum = validateVisualFillPriority({allocations: shareRows(atDomainMaximum), policy, sourcingMixBands: engineeringMix});
assert(!designedAtDomainMaximum.warnings.some(value => /catalog treatments exceed/.test(value)), "the engineering domain maximum is accepted");
const designedAboveDomainMaximum = validateVisualFillPriority({allocations: shareRows(atDomainMaximum + 1), policy, sourcingMixBands: engineeringMix});
assert(designedAboveDomainMaximum.warnings.some(value => /catalog treatments exceed/.test(value)), "the designed warning follows the active domain maximum");
assert.equal(designedAboveDomainMaximum.sourcingBandProvenance.source, "domain-strategy-resolver");
const genericMaximum = Math.floor(policy.visualMixTargets.defaults.maximumDesignedShare * shareRows(0).length);
const designedAboveGenericMaximum = validateVisualFillPriority({allocations: shareRows(genericMaximum + 1), policy, sourcingMixBands: genericMix});
assert(designedAboveGenericMaximum.warnings.some(value => /catalog treatments exceed/.test(value)), "generic designed-share warning follows the configured fallback target");
const pool = validateVisualFillPriority({allocations: rows([{allocationId: "pool-1", selectedMediaType: "video"}, ...Array.from({length: 19}, () => ({selectedMediaType: "image"}))]), policy});
const legacy = validateVisualFillPriority({allocations: rows([{allocationId: "legacy-1", selectedMediaType: "video"}, ...Array.from({length: 19}, () => ({selectedMediaType: "image"}))]), policy});
assert.deepEqual(pool.counts, legacy.counts, "pool-first S15/S16 and legacy plans use the same census rung accounting");
const registry = JSON.parse(fs.readFileSync(new URL("../config/treatment_registry.json", import.meta.url), "utf8"));
const allRegistered = planTreatment({intent: "unmatched catalog fill", mediaType: "image"}, {registry, engineWideFillPriority: true,
  fillFallbackOnly: true, adaptiveContract: {values: {}}});
assert.deepEqual(new Set(allRegistered.treatmentLadder.map(row => row.treatmentId)), new Set(registry.treatments.map(row => row.id)),
  "the complete registered treatment set reaches the engine-wide planner decision ledger");
const genericId = "harbour-number-panel";
const catalogItem = {id: genericId, title: "Harbour number panel", description: "Chart of survey figures", tags: ["harbour", "chart"], category: ["data"], tier: "catalog", version: "fixture-v1"};
const catalogBinding = {tier: "catalog", version: catalogItem.version, fixtureStatus: "passed", installedFiles: [{path: "compositions/components/harbour-number-panel.html", sha256: "c".repeat(64)}], slotContract: {slots: {data: {value: 12}}}, fixtureCacheKey: "fixture-cache-key", brandTokens: {accent: "#dca64b"}};
const catalogPlan = planTreatment({intent: "Harbour survey number panel", mediaType: "image"}, {registry: {treatments: []},
  catalogIndex: {items: [catalogItem, {...catalogItem, id: "harbour-number-unbound", version: "fixture-v2"}]},
  catalogBindings: {[genericId]: catalogBinding}, engineWideFillPriority: true, fillFallbackOnly: true, noveltyRotation: true,
  adaptiveContract: {values: {}}});
assert.equal(catalogPlan.catalogCandidates.length, 2, "every fresh watcher item enters the planner candidate set");
assert.equal(catalogPlan.selected.treatmentId, `catalog:${genericId}`, "a matching fixture-verified fresh catalog item is selectable through the fill planner");
assert.equal(catalogPlan.selected.params.catalogItem.fixtureStatus, "passed");
console.log("visual fill priority: complete registry, fresh catalog, rung order, clip preference, overlays, card cap, gate failure, variety, and mix warning passed");
