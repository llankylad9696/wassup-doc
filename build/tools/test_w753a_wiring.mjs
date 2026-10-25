#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {applyLookGradeToMediaStyle, applyLookLayerToBeats, applyLookLayerToRenderGraph} from "./lib/p10_look_layer.mjs";
import {addSpatialCatalogCandidates, tagSpatialRequirement} from "./lib/p_spatial_routing.mjs";
import {planP08TransparentImageWorkOrders} from "./lib/p08_image_work_orders.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {discoverMotionOptions} from "./p04_discovery.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");

// P10: channel grade/effects are deterministic and bind only to real media visual nodes.
const allocation = {episodeId: "EP900", beats: [
  {beatId: "beat-map", candidateId: "candidate-photo", treatmentId: "still-motion", wordStartMs: 0, wordEndMs: 1000},
  {beatId: "beat-evidence", candidateId: "candidate-document", treatmentId: "evidence-card", wordStartMs: 1000, wordEndMs: 2000},
  {beatId: "beat-designed", candidateId: `designed:${"a".repeat(24)}`, treatmentId: "map-route", wordStartMs: 2000, wordEndMs: 3000},
  {beatId: "beat-caption", candidateId: "candidate-caption", treatmentId: "still-motion", wordStartMs: 3000, wordEndMs: 4000},
]};
const chapters = [{chapterId: "chapter-one", startMs: 0, endMs: 4000}];
const lookContext = {
  root,
  lookProfile: {brand: "fixture", grade: "warm-paper", grain: 0.1, vignette: true, textureOverlay: "paper", source: "fixture-channel-look"},
};
const channelIdentity = {channelId: "fixture-channel", profileId: "fixture-profile"};
const firstLook = applyLookLayerToBeats({context: lookContext, allocation, chapters, channelIdentity});
const repeatedLook = applyLookLayerToBeats({context: lookContext, allocation, chapters, channelIdentity});
assert.deepEqual(firstLook, repeatedLook, "look layer and provenance must be deterministic");
assert.match(firstLook.beats["beat-map"].gradeCss, /sepia/);
assert.equal(firstLook.beats["beat-evidence"].gradeCss, null, "evidence images keep their document colours");
assert.equal(firstLook.beats["beat-designed"].appliesToMedia, false);
assert.equal(firstLook.chapterConsistency[0].maxGradeDelta, 0, "one channel grade must stay consistent within the chapter");

const sourceHash = sha("source"), rightsHash = sha("rights");
function node(nodeId, beatId, assetId, kind = "visual", startMs = 0) {
  const parameters = {zoom: 1};
  return {nodeId, kind, beatId, assetId, treatmentId: "fixture-treatment", wordStartMs: startMs, wordEndMs: startMs + 1000,
    startSec: startMs / 1000, endSec: (startMs + 1000) / 1000, sourceHash, rightsReceipt: rightsHash,
    treatmentParameters: parameters, treatmentParametersHash: renderGraphHash(parameters), geometry: null, rendererDependencies: []};
}
const nodes = [
  node("node-photo", "beat-map", "asset-photo"),
  node("node-evidence", "beat-evidence", "asset-evidence", "visual", 1000),
  node("node-designed", "beat-designed", "asset-designed", "visual", 2000),
  node("node-caption", "beat-caption", "asset-caption", "visual", 3000),
  node("node-audio", "beat-map", "asset-audio", "music"),
];
const graph = {
  schemaVersion: "RenderGraphV2", episodeId: "EP900", lockHash: sha("lock"),
  sourceHashes: {allocation: sha("allocation"), overlays: sha("overlays"), audio: sha("audio"), assets: sha("assets"), capabilitySnapshot: sha("capability")},
  capabilitySnapshotHash: sha("capability-registry"), foreignKeys: [...new Set(nodes.map(row => row.beatId))].map(id => ({kind: "beat", id, ref: "candidate"})),
  wordTiming: nodes.map(row => ({nodeId: row.nodeId, wordStartMs: row.wordStartMs, wordEndMs: row.wordEndMs, startSec: row.startSec, endSec: row.endSec})),
  nodes, edges: [], assetRefs: [{assetId: "asset-photo", sourceHash, rightsReceipt: rightsHash}, {assetId: "asset-evidence", sourceHash, rightsReceipt: rightsHash}, {assetId: "asset-designed", sourceHash, rightsReceipt: rightsHash}, {assetId: "asset-caption", sourceHash, rightsReceipt: rightsHash}, {assetId: "asset-audio", sourceHash, rightsReceipt: rightsHash}],
  rightsReceipts: [{assetId: "asset-photo", receiptHash: rightsHash}, {assetId: "asset-evidence", receiptHash: rightsHash}, {assetId: "asset-designed", receiptHash: rightsHash}, {assetId: "asset-caption", receiptHash: rightsHash}, {assetId: "asset-audio", receiptHash: rightsHash}],
  rendererDependencies: [], closed: true,
};
graph.graphHash = renderGraphHash(graph);
const assetManifest = {assets: [
  {assetId: "asset-photo", assetKind: "image"}, {assetId: "asset-evidence", assetKind: "image"},
  {assetId: "asset-designed", assetKind: "designed"}, {assetId: "asset-caption", assetKind: "caption"}, {assetId: "asset-audio", assetKind: "audio"},
]};
const lookBound = applyLookLayerToRenderGraph({renderGraph: graph, lookLayer: firstLook, assetManifest});
const bound = new Map(lookBound.renderGraph.nodes.map(row => [row.nodeId, row]));
assert.equal(bound.get("node-photo").treatmentParameters.lookLayer.gradeCss, firstLook.beats["beat-map"].gradeCss);
assert.equal(bound.get("node-evidence").treatmentParameters.lookLayer.gradeCss, null);
assert.equal(bound.get("node-designed").treatmentParameters.lookLayer, undefined, "designed graphics receive no media grade");
assert.equal(bound.get("node-caption").treatmentParameters.lookLayer, undefined, "caption-class assets receive no media grade");
assert.equal(bound.get("node-audio").treatmentParameters.lookLayer, undefined, "audio nodes receive no look layer");
assert.match(applyLookGradeToMediaStyle(bound.get("node-photo"), "object-fit:cover"), /filter:sepia\(\.10\)/, "the grade is appended to the media element style");
assert.equal(applyLookGradeToMediaStyle(bound.get("node-audio"), "color:white"), "color:white", "non-visual content never receives the CSS grade");
assert.equal(applyLookGradeToMediaStyle({...bound.get("node-photo"), treatmentParameters: {}}, "object-fit:cover"), "object-fit:cover", "unbound media styles remain unchanged");
const graphPayload = {...lookBound.renderGraph};
delete graphPayload.graphHash;
assert.equal(lookBound.renderGraph.graphHash, renderGraphHash(graphPayload));

// P03/P04: spatial requirements retain an in-schema routing tag; a map source enters the standard P04 candidate frontier.
const mapRequirement = {
  requirementId: "requirement-map", purpose: "Show the river route and regional change on a map",
  requiredness: "essential", dataRefs: [{kind: "coordinates", refIds: ["river-route"]}], candidateTreatmentIds: ["map-route"], fallbackTreatmentIds: ["map-route"],
  trigger: {event: "place_change", requiredFields: ["place"]}, context: {places: [{label: "River basin"}], entities: [], actions: [], claims: []},
  visualPlan: {visualRole: "map", idealShot: "Map of the river route", mustShow: [], queries: {location: "river basin"}},
};
const taggedMap = tagSpatialRequirement(mapRequirement, {root});
assert.match(taggedMap.purpose, /spatial-routing kind=maps modes=MAP_2D/);
assert.equal(tagSpatialRequirement(taggedMap, {root}), taggedMap, "spatial tagging is idempotent");
const mapRecord = {
  providerAssetId: "natural-earth-fixture-map", recordUrl: "https://naturalearth.example.test/maps/fixture",
  sourceUrl: "https://naturalearth.example.test/maps/fixture-preview.png", sourceType: "map", title: "Fixture river map",
  description: "Fixture map candidate", license: "public domain", rawRights: "public domain", rightsUrl: "https://naturalearth.example.test/terms",
  creator: "Natural Earth", sourceVersion: "fixture-revision-one", contentSha256: sha("fixture map bytes"),
  scores: {editorialUtility: 1, factualFit: 1, sourceAuthority: 1, rightsClarity: 1, renderReliability: 1, costEfficiency: 1},
};
const snapshot = {
  schemaVersion: "CapabilitySnapshotV1", registryHash: sha("fixture registry"), engineCommit: "1".repeat(40), profileId: "fixture-profile",
  treatments: [{id: "map-route", status: "qualified", qualificationRefs: [sha("map qualification")], requiredDataKinds: ["coordinates"], rendererDependencies: [{rendererId: "fixture-map-renderer", manifestHash: sha("map renderer")}], fallbackTreatmentIds: []}],
};
const profile = {profileId: snapshot.profileId, status: "APPROVED", registrySnapshotHash: hashTreatmentRegistrySnapshot(snapshot)};
const runId = `run-v1-${"2".repeat(64)}`;
const frontier = {runId, queryLedger: [], candidateLedger: [], candidateRecords: []};
const spatialFrontier = await addSpatialCatalogCandidates({
  context: {root, services: {spatialCatalogLoader: async ({providerId}) => ({status: "complete", complete: true, hasMore: false, next: null, records: providerId === "natural-earth" ? [mapRecord] : []})}},
  requirements: [taggedMap], frontier,
});
assert.equal(spatialFrontier.candidateRecords.length, 1);
assert.deepEqual(validateCandidateV2(spatialFrontier.candidateRecords[0]), [], "catalog results use CandidateV2 rights and provenance fields");
const spatialCandidate = spatialFrontier.candidateRecords[0];
assert.equal(spatialCandidate.providerId, "natural-earth");
assert.equal(spatialCandidate.provenance.rawRecordHash.length, 64);
const discovery = discoverMotionOptions({requirements: [taggedMap], providerFrontier: spatialFrontier, channelProfile: profile, capabilitySnapshot: snapshot});
assert.equal(discovery.motionOptionLedgers[0].options.length, 1, "map requirement gets a P04 catalog motion candidate");
assert.equal(discovery.motionOptionLedgers[0].options[0].providerId, "natural-earth");
assert.ok(discovery.dataSourceLedger.sources.some(row => row.candidateId === spatialCandidate.candidateId));

const ordinaryRequirement = {requirementId: "portrait", purpose: "A close portrait interview", dataRefs: [], candidateTreatmentIds: ["still-motion"]};
assert.equal(tagSpatialRequirement(ordinaryRequirement, {root}), ordinaryRequirement, "non-spatial requirements are unchanged");
const before = fs.readFileSync(new URL("./p08_gap_resolution.mjs", import.meta.url), "utf8");
// W753e applied the collection hook: P08 now calls the transparent-image work-order bridge on its production path.
assert.match(before, /image_work_orders|syncTransparentImageWorkOrders|makeTransparentImageWorkOrder/, "P08 calls the transparent-image work-order bridge");
const imageOrders = planP08TransparentImageWorkOrders({
  context: {root, episode: "EP900", jobId: "w753a-fixture"},
  resolutions: [{terminalCode: "RESOLVED", selectedGeneratedResidualId: "residual-cutout"}],
  workOrderInputs: {"residual-cutout": {packetFile: "build/runtime/pipeline/EP900/selection/transparent-cutout.json", artifactFile: "videos/EP900/_work/fixture/transparent-cutout.png"}},
});
assert.equal(imageOrders.length, 1);
assert.equal(imageOrders[0].stage, "P08");
assert.equal(imageOrders[0].type, "GENERATE_TRANSPARENT_IMAGE");
assert.equal(imageOrders[0].completionContract.alphaRequired, true);
assert.throws(() => planP08TransparentImageWorkOrders({context: {root, episode: "EP900", jobId: "w753a-fixture"}, resolutions: [{terminalCode: "RESOLVED", selectedGeneratedResidualId: "missing"}]}), /no transparent-image packet/);

console.log("test_w753a_wiring: PASS (media-only deterministic look layer, spatial P04 catalog frontier/provenance, non-spatial preservation, P08 transparent-image work orders)");
