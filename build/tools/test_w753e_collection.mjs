#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {applyLookLayerToBeats,applyLookLayerToRenderGraph} from "./lib/p10_look_layer.mjs";
import {mediaGradeAttribute} from "./lib/media_treatment_grading.mjs";
import {addSpatialCatalogCandidates, tagSpatialRequirement} from "./lib/p_spatial_routing.mjs";
import {syncP08TransparentImageWorkOrders} from "./lib/p08_image_work_orders.mjs";
import {loadDataSourceRegistry, resolveDataKind} from "./lib/data_source_router.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_EPISODE = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "W753e collection hooks");
const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const source = relative => fs.readFileSync(path.join(ROOT, relative), "utf8");

test("P04 production frontier calls the spatial catalog hook with an injected catalog fixture", async () => {
  const p04 = source("build/tools/p04_discovery.mjs");
  const merge = p04.indexOf("frontier=mergeShotBankCandidates(frontier,opportunities.items,bank,beats);");
  const hook = p04.indexOf("frontier=await addSpatialCatalogCandidates({context,requirements:opportunities.items,frontier});");
  const rightsRebind = p04.indexOf("frontier.candidateRecords=frontier.candidateRecords.map(reprojectCandidateRights);");
  assert(merge >= 0 && hook > merge && rightsRebind > hook, "P04 must enrich the frontier after shot-bank merge and before current-rights projection");

  const requirement = tagSpatialRequirement({
    requirementId: "requirement-map", purpose: "Show the river route and regional change on a map",
    requiredness: "essential", dataRefs: [{kind: "coordinates", refIds: ["river-route"]}],
    candidateTreatmentIds: ["map-route"], fallbackTreatmentIds: ["map-route"],
    trigger: {event: "place_change", requiredFields: ["place"]},
    context: {places: [{label: "River basin"}], entities: [], actions: [], claims: []},
    visualPlan: {visualRole: "map", idealShot: "Map of the river route", mustShow: [], queries: {location: "river basin"}},
  }, {root: ROOT});
  const record = {
    providerAssetId: "natural-earth-fixture-map", recordUrl: "https://naturalearth.example.test/maps/fixture",
    sourceUrl: "https://naturalearth.example.test/maps/fixture-preview.png", sourceType: "map", title: "Fixture river map",
    description: "Fixture map candidate", license: "public domain", rawRights: "public domain", rightsUrl: "https://naturalearth.example.test/terms",
    creator: "Natural Earth", sourceVersion: "fixture-revision-one", contentSha256: sha("fixture map bytes"),
    scores: {editorialUtility: 1, factualFit: 1, sourceAuthority: 1, rightsClarity: 1, renderReliability: 1, costEfficiency: 1},
  };
  let loaderCalls = 0;
  const frontier = {runId: `run-v1-${"2".repeat(64)}`, queryLedger: [], candidateLedger: [], candidateRecords: []};
  const actual = await addSpatialCatalogCandidates({
    context: {root: ROOT, services: {spatialCatalogLoader: async ({providerId}) => {
      loaderCalls += 1;
      return {status: "complete", complete: true, hasMore: false, next: null, records: providerId === "natural-earth" ? [record] : []};
    }}},
    requirements: [requirement], frontier,
  });
  assert(loaderCalls > 0, "the injected P04 loader should be reached through the wired spatial hook");
  assert.equal(actual.candidateRecords.length, 1);
  assert.deepEqual(validateCandidateV2(actual.candidateRecords[0]), []);
  assert.equal(actual.candidateRecords[0].providerId, "natural-earth");
  assert.equal(actual.queryLedger.at(-1).status, "completed");
});

test("P10 production path binds the look after the final enhancement rebind and P11 styles only media", () => {
  const p10 = source("build/tools/p10_lock_compile.mjs");
  const render = source("build/tools/lib/p_render_adapters.mjs");
  const lastRebind = p10.lastIndexOf("compiled.renderGraph=rebound.renderGraph;compiled.assetClosure=rebound.assetClosure;finalAssets=enhanced.assetManifest;");
  const lookBeats = p10.indexOf("applyLookLayerToBeats({context,allocation:boundAllocation,chapters:alignment.chapters,channelIdentity:context.profile})");
  const lookGraph = p10.indexOf("applyLookLayerToRenderGraph({renderGraph:compiled.renderGraph,lookLayer,assetManifest:finalAssets})");
  const numberAudit = p10.indexOf("validateOnScreenNumbers({renderGraph:compiled.renderGraph,claims:scriptPackage})");
  assert(lastRebind >= 0 && lookBeats > lastRebind && lookGraph > lookBeats && numberAudit > lookGraph);
  assert.match(render, /gradeAttr=gradeId\?mediaGradeAttribute\(mediaTreatmentGrades,gradeId,\{required:true\}\):""/);
  assert.match(render, /gradePrefix=gradeAttr\?` \$\{gradeAttr\}`:""/);
  assert.doesNotMatch(render, /applyLookGradeToMediaStyle/);

  const allocation = {episodeId: FIXTURE_EPISODE, beats: [
    {beatId: "beat-media", candidateId: "candidate-photo", treatmentId: "still-motion", wordStartMs: 0, wordEndMs: 1000, mediaType: "image"},
    {beatId: "beat-evidence", candidateId: "candidate-document", treatmentId: "evidence-card", wordStartMs: 1000, wordEndMs: 2000, mediaType: "image"},
  ]};
  const chapters = [{chapterId: "chapter-one", startMs: 0, endMs: 2000}];
  const context = {root: ROOT, lookProfile: {brand: "fixture", grade: "warm-paper", grain: 0.1, vignette: true, textureOverlay: "paper", source: "fixture-channel-look"}};
  const identity = {channelId: "fixture-channel", profileId: "fixture-profile"};
  const lookLayer = applyLookLayerToBeats({context, allocation, chapters, channelIdentity: identity});
  const sourceHash = sha("source"), rightsHash = sha("rights");
  const graphNode = (nodeId, beatId, assetId) => {
    const treatmentParameters = {zoom: 1};
    return {nodeId, kind: "visual", beatId, assetId, treatmentId: "fixture-treatment", wordStartMs: beatId === "beat-media" ? 0 : 1000,
      wordEndMs: beatId === "beat-media" ? 1000 : 2000, startSec: beatId === "beat-media" ? 0 : 1, endSec: beatId === "beat-media" ? 1 : 2,
      sourceHash, rightsReceipt: rightsHash, treatmentParameters, treatmentParametersHash: renderGraphHash(treatmentParameters), geometry: null, rendererDependencies: []};
  };
  const nodes = [graphNode("node-media", "beat-media", "asset-media"), graphNode("node-evidence", "beat-evidence", "asset-evidence")];
  const graph = {schemaVersion: "RenderGraphV2", episodeId: FIXTURE_EPISODE, lockHash: sha("fixture lock"),
    sourceHashes: {allocation: sha("allocation"), overlays: sha("overlays"), audio: sha("audio"), assets: sha("assets"), capabilitySnapshot: sha("capabilities")},
    capabilitySnapshotHash: sha("capability registry"), foreignKeys: [{kind: "beat", id: "beat-media", ref: "candidate-photo"}, {kind: "beat", id: "beat-evidence", ref: "candidate-document"}],
    wordTiming: nodes.map(row => ({nodeId: row.nodeId, wordStartMs: row.wordStartMs, wordEndMs: row.wordEndMs, startSec: row.startSec, endSec: row.endSec})),
    nodes,
    edges: [], assetRefs: [{assetId: "asset-media", sourceHash, rightsReceipt: rightsHash}, {assetId: "asset-evidence", sourceHash, rightsReceipt: rightsHash}],
    rightsReceipts: [{assetId: "asset-media", receiptHash: rightsHash}, {assetId: "asset-evidence", receiptHash: rightsHash}], rendererDependencies: [], closed: true};
  graph.graphHash = renderGraphHash(graph);
  const assetManifest = {assets: [{assetId: "asset-media", assetKind: "image"}, {assetId: "asset-evidence", assetKind: "image", isEvidence: true}]};
  const bound = applyLookLayerToRenderGraph({renderGraph: graph, lookLayer, assetManifest});
  const media = bound.renderGraph.nodes.find(row => row.nodeId === "node-media");
  const evidence = bound.renderGraph.nodes.find(row => row.nodeId === "node-evidence");
  assert.equal(media.treatmentParameters.lookLayer.gradeCss, lookLayer.beats["beat-media"].gradeCss);
  assert.equal(evidence.treatmentParameters.lookLayer.gradeCss, null);
  const grade=mediaGradeAttribute({"look:warm-paper":'data-color-grading="{&quot;adjust&quot;:{&quot;temperature&quot;:0.1}}"'},"look:warm-paper",{required:true});
  assert.equal(grade,'data-color-grading="{&quot;adjust&quot;:{&quot;temperature&quot;:0.1}}"');
  assert.throws(()=>mediaGradeAttribute({},"look:warm-paper",{required:true}),/is missing/);
});

test("P08 production path syncs only bound generated residuals using an isolated fixture store", () => {
  const p08 = source("build/tools/p08_gap_resolution.mjs");
  assert.match(p08, /import \{[^}]*syncP08TransparentImageWorkOrders[^}]*\} from "\.\/lib\/p08_image_work_orders\.mjs";/);
  const hook = p08.indexOf("await syncP08TransparentImageWorkOrders({context,resolutions,workOrderInputs:allWorkOrderInputs});");
  const base = p08.indexOf("const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/selection`;");
  assert(hook >= 0 && base > hook, "P08 must sync after final resolution and before it publishes outputs");

  const tempRoot = makeTestTempDir("w753e-p08-collection-");
  const context = {root: tempRoot, episode: FIXTURE_EPISODE, jobId: "w753e-collection-fixture"};
  const result = syncP08TransparentImageWorkOrders({context, resolutions: [
    {terminalCode: "RESOLVED", selectedGeneratedResidualId: "residual-cutout"},
    {terminalCode: "RESOLVED", selectedCandidateId: "ordinary-source"},
  ], workOrderInputs: {"residual-cutout": {packetFile: "jobs/packet.json", artifactFile: "videos/fixture/cutout.png"}}});
  const orders = Object.values(result.orders);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].stage, "P08");
  assert.equal(orders[0].type, "GENERATE_TRANSPARENT_IMAGE");
  assert.equal(orders[0].completionContract.alphaRequired, true);
  assert.throws(() => syncP08TransparentImageWorkOrders({context, resolutions: [{terminalCode: "RESOLVED", selectedGeneratedResidualId: "unbound"}]}), /no transparent-image packet and output binding/);
});

test("registered keyed adapters are enabled and the router forwards a requirement fixture", async () => {
  const {registry} = loadDataSourceRegistry(ROOT);
  const geonames = registry.sources.find(row => row.id === "geonames");
  const sketchfab = registry.sources.find(row => row.id === "sketchfab");
  assert.equal(geonames.enabled, true);
  assert.equal(geonames.adapter, "geonames-search-v1");
  assert.equal(geonames.contractRef.path, "geodataProviders.geonames");
  assert.equal(sketchfab.enabled, true);
  assert.equal(sketchfab.adapter, "sketchfab-data-api-v3");
  assert.equal(sketchfab.contractRef.path, "model3dProviders.sketchfab");

  const requirement = {context: {places: [{label: "Fixture Place"}], geonames: {countryBias: "US", featureClass: "P"}}};
  const sourceRow = {...geonames, ratePolicy: {...geonames.ratePolicy, minIntervalMs: 0}};
  const fixtureRegistry = {...registry, sources: [sourceRow], dataKinds: {coordinates: {valueType: "coordinate-point"}}};
  let received = null;
  const transport = async () => ({});
  transport.provenanceLabel = "synthetic";
  const result = await resolveDataKind({registry: fixtureRegistry, ranking: {ranked: [{sourceId: sourceRow.id, selected: true, rank: 1}]},
    demand: {dataKind: "coordinates", label: "Fixture Place", requirement}, root: os.tmpdir(), transport,
    adapters: {"geonames-search-v1": async input => {received = input.requirement; return {value: {type: "coordinate-point", crs: "OGC:CRS84", lon: -1, lat: 1, label: "Fixture Place"}, sourceUrl: "https://example.test/place", disambiguation: {method: "fixture", matchedTerms: []}, exchanges: []};}},
    now: () => new Date("2026-10-25T00:00:00.000Z"), sleep: async () => { throw new Error("synthetic transport must not wait"); }});
  assert.equal(result.status, "RESOLVED");
  assert.deepEqual(received, requirement);
});

console.log("W753e collection hook tests passed");
