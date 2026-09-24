#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  loadSpatialPolicy,
  routeSpatialIntent,
  rankSpatialCandidates,
  shouldUseSpatialCandidate,
  validateSpatialAssetProvenance,
  validateSpatialContract,
  providerPreferenceForMode,
} from "./lib/spatial_visuals.mjs";

const context = loadSpatialPolicy(process.cwd());
const spatialContext = {
  ...context,
  adaptiveContract: {values: {sections: {body: {spatial: {maxPerFiveMinutes: 3, minSameModeSpacingSec: 45}}}}},
};

assert.equal(routeSpatialIntent("worldwide animal distribution", context)[0]?.mode, "GLOBE_3D");
assert.equal(routeSpatialIntent("animal specimen morphology", context)[0]?.mode, "SPECIMEN_3D");
assert.equal(routeSpatialIntent("storm satellite environmental change", context)[0]?.mode, "EARTH_IMAGERY");
assert.equal(routeSpatialIntent("ordinary interview portrait", context).length, 0, "non-spatial narration must not force spatial treatment");

const provenance = {
  providerId: "smithsonian-open-access",
  sourceUrl: "https://www.si.edu/openaccess/example",
  sourceAssetId: "specimen-1",
  sourceVersion: "catalog-record-1",
  retrievedAt: "2026-08-20T00:00:00.000Z",
  contentSha256: "a".repeat(64),
  rightsStatus: "resolved",
  licenseOrUsageBasis: "CC0 item record",
  attribution: "Smithsonian Open Access",
  mediaKind: "3d-model"
};
assert.equal(validateSpatialAssetProvenance(provenance, context), true);
assert.throws(() => validateSpatialAssetProvenance({...provenance, rightsStatus: "unchecked"}, context), /rights status/i);
assert.throws(() => validateSpatialAssetProvenance({...provenance, providerId: "random-web-model"}, context), /unregistered spatial provider/i);

const candidates = [
  {
    assetId: "decorative",
    mode: "SPECIMEN_3D",
    timelineStartSec: 100,
    scores: {editorialUtility: 0.4, factualFit: 0.95, sourceAuthority: 1, rightsClarity: 1, renderReliability: 0.9, costEfficiency: 0.8}
  },
  {
    assetId: "useful",
    mode: "SPECIMEN_3D",
    timelineStartSec: 100,
    scores: {editorialUtility: 0.9, factualFit: 0.95, sourceAuthority: 1, rightsClarity: 1, renderReliability: 0.9, costEfficiency: 0.8}
  }
];
const ranked = rankSpatialCandidates(candidates, context);
assert.deepEqual(ranked.map(row => row.assetId), ["useful"], "availability alone must not elevate decorative 3D");
assert.equal(shouldUseSpatialCandidate(ranked[0], [], spatialContext).use, true);
assert.equal(shouldUseSpatialCandidate(ranked[0], [], context).reason, "adaptive-spatial-contract-required", "spatial cadence fails closed without a section contract");
assert.equal(shouldUseSpatialCandidate({...ranked[0], timelineStartSec: 120}, [{mode: "SPECIMEN_3D", timelineStartSec: 100}], spatialContext).reason, "same-mode-spacing");
assert.equal(shouldUseSpatialCandidate({...ranked[0], timelineStartSec: 290}, [
  {mode: "MAP_2D", timelineStartSec: 10},
  {mode: "GLOBE_3D", timelineStartSec: 100},
  {mode: "EARTH_IMAGERY", timelineStartSec: 200}
], spatialContext).reason, "spatial-density-cap");
const adaptiveSpatialContext = {
  ...context,
  adaptiveContract: { values: { sections: { body: { spatial: { maxPerFiveMinutes: 1, minSameModeSpacingSec: 90 } } } } },
};
assert.equal(shouldUseSpatialCandidate({...ranked[0], sectionName: "body", timelineStartSec: 150}, [{mode: "MAP_2D", timelineStartSec: 100}], adaptiveSpatialContext).reason, "spatial-density-cap", "section contract overrides the global spatial frequency constant");
const adaptiveSpacingContext = {...adaptiveSpatialContext, adaptiveContract: {values: {sections: {body: {spatial: {maxPerFiveMinutes: 3, minSameModeSpacingSec: 90}}}}}};
assert.equal(shouldUseSpatialCandidate({...ranked[0], sectionName: "body", timelineStartSec: 150}, [{mode: "SPECIMEN_3D", timelineStartSec: 100}], adaptiveSpacingContext).reason, "same-mode-spacing", "section contract controls same-mode spacing");

const baseContract = {
  schemaVersion: 1,
  mode: "SPECIMEN_3D",
  intent: "explain specimen morphology",
  editorialRationale: "A rotatable verified specimen reveals the shape relation more clearly than a still image.",
  timelineStartSec: 30,
  timelineEndSec: 36,
  camera: {move: "orbit-20deg"},
  claimSupportRequired: false,
  assets: [{assetId: "specimen-1", localFile: "assets/spatial/aa/model.glb", provenance}]
};
assert.equal(validateSpatialContract(baseContract, context), true);
assert.throws(() => validateSpatialContract({...baseContract, mode: "MAGIC_GLOBE"}, context), /unknown spatial mode/i);
assert.throws(() => validateSpatialContract({...baseContract, claimSupportRequired: true}, context), /supports\[\]/i);
assert.equal(validateSpatialContract({
  ...baseContract,
  claimSupportRequired: true,
  supports: [{evidenceId: "claim-1", evidenceSha256: "b".repeat(64)}]
}, context), true);

assert.equal(providerPreferenceForMode("EARTH_IMAGERY", context)[0], "nasa-earthdata-gibs");
assert.equal(providerPreferenceForMode("SPECIMEN_3D", context)[0], "smithsonian-open-access");
assert.throws(() => providerPreferenceForMode("UNKNOWN", context), /unknown spatial mode/i);

console.log("PASS spatial visual routing, provenance, novelty, and truth contracts");
