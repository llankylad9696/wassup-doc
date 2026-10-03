import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planTreatment as planTreatmentCore, treatmentFallbackContext, treatmentHistoryBeforeAllocation } from "./lib/treatment_planner.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const planTreatment = (beat, options = {}) => planTreatmentCore(beat, {adaptiveContract: {values: {}}, ...options});

const registry = JSON.parse(fs.readFileSync(path.resolve("build/config/treatment_registry.json"), "utf8"));
const enabled = registry.treatments.map(row => row.id);
const strategy = (id, preference = [], extra = {}) => ({ id, treatments: { enabledTreatments: enabled, preference, ...extra }, lookProfile: { aslTargetBand: [1.5, 3.5] } });

const investigation = planTreatment({
  intent: "numeric share series",
  mediaType: "image",
  evidenceRows: [{ label: "A", value: 41, source: "S06 table" }, { label: "B", value: 59, source: "S06 table" }],
}, { registry, strategy: strategy("fixture-numeric-evidence", ["chart", "stat-callout", "still-motion"]) });
assert.equal(investigation.treatmentId, "chart");
assert.deepEqual(investigation.treatmentParams.series.map(row => row.value), [41, 59]);
assert.equal(investigation.treatmentLadder.find(row => row.treatmentId === "chart").status, "selected");

const space = planTreatment({
  intent: "global route corridor geography",
  mediaType: "image",
  coordinates: [[18, -33], [151, -33]],
  geodataBinding: { bundleFile: "build/fixtures/geodata/route.pmtiles", sha256: "a".repeat(64) },
}, { registry, strategy: strategy("space-explainer", ["map-route", "map-locator", "globe-corridor", "still-motion"]) });
assert.equal(space.treatmentId, "map-route");
assert.deepEqual(space.treatmentParams.coordinates, [[18, -33], [151, -33]]);

const landmark = planTreatment({
  intent: "landmark history timeline",
  mediaType: "image",
  evidenceRows: [{ label: "1900", value: 1900, source: "archive" }, { label: "2000", value: 2000, source: "archive" }],
}, { registry, strategy: strategy("landmark-history", ["diagram", "still-motion"]) });
assert.equal(landmark.treatmentId, "diagram");
assert.equal(landmark.treatmentParams.variant, "timeline");

const anchorSchematic = {anchorId:"fixture-episode-dam-water-level", damHeight:{value:726,unit:"ft",source:"Bureau of Reclamation project record"}, waterLevel:{value:600,unit:"ft",source:"NPS Lake Mead gauge record"}};
const damAnchor = planTreatment({intent:"Hoover Dam cross-section water level",mediaType:"data",anchorSchematic}, {
  registry, strategy:strategy("engineering-megaprojects",["diagram","still-motion"]),
});
assert.equal(damAnchor.treatmentId,"diagram");
assert.equal(damAnchor.treatmentParams.variant,"cross-section");
assert.equal(damAnchor.treatmentParams.anchorId,"fixture-episode-dam-water-level");
assert.equal(planTreatment({intent:"dam cross-section water level",mediaType:"data",anchorSchematic:{...anchorSchematic,waterLevel:{...anchorSchematic.waterLevel,value:800}}},{registry,strategy:strategy("engineering-megaprojects",["diagram"])}).treatmentId,null,
  "the recurring schematic needs source-bound measurements that fit the same physical scale");

const archiveFrame = planTreatment({intent:"archival photo",mediaType:"image",archivalPhotoFrameStyle:"dark-archive",reviewedMediaCandidates:[{file:"assets/archive.jpg",mediaType:"image",provider:"nara",license:"public-domain",reviewed:true}]},{
  registry,strategy:strategy("engineering-megaprojects",["still-motion"]),
});
assert.equal(archiveFrame.treatmentParams.frameStyle,"dark-archive","only a reviewed public-domain archive image receives the archival mat");

const docHighlight = planTreatment({intent:"primary document highlight",mediaType:"document",productionClass:"source-document",evidenceBearing:true,
  highlightPrimaryDocuments:true,reviewGrounding:{x:.3,y:.25,w:.3,h:.15},reviewedMediaCandidates:[{file:"assets/source.pdf.png",mediaType:"document",reviewed:true}]},{
  registry,strategy:strategy("engineering-megaprojects",["callout","still-motion"]),
});
assert.equal(docHighlight.treatmentId,"callout");
assert.equal(docHighlight.treatmentParams.variant,"highlight");
assert.equal(docHighlight.treatmentParams.label,"Primary source detail");

const thenNow = planTreatment({intent:"then-vs-now comparison",mediaType:"image",comparisonItems:[
  {label:"Then",media:{file:"assets/archive.jpg"}},{label:"Now",media:{file:"assets/current.jpg"}},
],reviewedMediaCandidates:[{file:"assets/archive.jpg",mediaType:"image",reviewed:true},{file:"assets/current.jpg",mediaType:"image",reviewed:true}]},{
  registry,strategy:strategy("engineering-megaprojects",["comparison"]),
});
assert.equal(thenNow.treatmentId,"comparison");
assert.equal(thenNow.treatmentParams.variant,"grid");

const dualUnitBadge = planTreatment({intent:"numeric dam height stat",mediaType:"data",metricImperialBadges:true,
  dataSeries:[{label:"Dam height",value:221.4,unit:"m",source:"Bureau of Reclamation project record"}]},{
  registry,strategy:strategy("engineering-megaprojects",["stat-callout"]),
});
assert.equal(dualUnitBadge.treatmentParams.secondaryUnit,"ft");
assert.equal(dualUnitBadge.treatmentParams.secondaryValue,726.38);

const evidence = planTreatment({
  intent: "sourced claim proof",
  mediaType: "image",
  claimText: "The sourced claim",
  evidenceRows: [{ claimText: "The sourced claim", source: "Primary record" }],
}, { registry, strategy: strategy("generic", ["evidence-card", "still-motion"]) });
assert.equal(evidence.treatmentId, "evidence-card");
assert.match(evidence.treatmentParams.claimText, /sourced claim/);

const pacing = planTreatment({ intent: "numeric chart", mediaType: "image", timelineStartSec: 12, evidenceRows: [{ label: "a", value: 1 }, { label: "b", value: 2 }] }, {
  registry,
  strategy: strategy("generic", ["chart", "still-motion"], { pacing: { maxConsecutiveHeavy: 1, maxHeavyPerMinute: 1 } }),
  history: [{ treatmentId: "chart", timelineStartSec: 6 }],
});
assert.equal(pacing.treatmentId, "stat-callout", "a bound numeric callout remains available when the heavy chart hits its pacing cap; an unreviewed still is not promoted to the still rung");
assert.match(pacing.treatmentLadder.find(row => row.treatmentId === "chart").reason, /pacing/);

const priorAllocations = [
  {allocationId: "prior-card", name: "prior-card-source", lane: "visual-primary", timelineStartSec: 6, treatmentId: "chart", outcome: "selected"},
  {allocationId: "prior-card", name: "prior-card-design", lane: "visual-primary", timelineStartSec: 6,
    assignmentResolution: "evidence-card", outcome: "documented-miss"},
];
const cardHistory = treatmentHistoryBeforeAllocation(priorAllocations, {allocationId: "current-number", timelineStartSec: 12});
assert.equal(cardHistory[0].treatmentId, "evidence-card", "an evidence card assignment is carried into the next visual allocation's variety history");
assert.equal(cardHistory.length, 1, "alternate source rows for one allocation contribute only the active assignment to variety history");
const variedEvidence = planTreatment({intent: "numeric chart with sourced measurements", mediaType: "image",
  claimText: "The sourced claim", evidenceRows: [{label: "A", value: 41, source: "primary record"}, {label: "B", value: 59, source: "primary record"}]}, {
  root: process.cwd(), registry, engineWideFillPriority: true, fillFallbackOnly: true,
  noConsecutiveSameTreatment: true, history: cardHistory,
});
assert.equal(variedEvidence.treatmentId, "chart", "the planner selects an eligible varied chart treatment after an evidence card");

const failedVideoContext = treatmentFallbackContext({
  intent: "sourced claim",
  visualIntent: "Show the sourced claim with its source attribution.",
  mediaType: "video",
  treatmentId: "video",
  outcome: "documented-miss",
  candidates: [{mediaType: "video", id: "unreviewed"}],
  evidenceRows: [{claimText: "The sourced claim", source: "Primary record"}],
});
assert.equal(failedVideoContext.mediaType, undefined, "a failed video rung is not treated as reviewed footage by the lower-rung planner");
assert.deepEqual(failedVideoContext.mediaCandidates, [], "unreviewed candidates do not leak into fallback availability");
const failedVideoFallback = planTreatment(failedVideoContext, {
  root: process.cwd(), registry, engineWideFillPriority: true, fillFallbackOnly: true,
  noConsecutiveSameTreatment: true, noveltyRotation: true, history: [],
});
assert.equal(failedVideoFallback.treatmentId, "evidence-card", "the fallback preserves a sourced claim instead of reusing its failed video rung");

const denied = planTreatment({ intent: "route geography", mediaType: "image", coordinates: [[1, 2], [3, 4]], geodataBinding: { bundleFile: "x", sha256: "a".repeat(64) } }, {
  registry,
  strategy: strategy("fixture-route-study", ["map-route", "still-motion"], { deny: ["map-route"] }),
});
assert.equal(denied.treatmentId, "map-locator", "denying a route treatment does not hide a separate eligible locator treatment");
assert.match(denied.treatmentLadder.find(row => row.treatmentId === "map-route").reason, /allow/);

const servesGuard = structuredClone(registry);
servesGuard.treatments = servesGuard.treatments.map(row => row.id === "still-motion" ? { ...row, serves: ["source-document"] } : row);
const noStillServe = planTreatment({ intent: "ordinary still", mediaType: "image" }, {
  registry: servesGuard,
  strategy: strategy("generic", ["still-motion"]),
});
assert.equal(noStillServe.treatmentId, null, "media availability cannot bypass registry serves");

const root = makeTestTempDir("treatment-planner-");
assert.ok(root);
removeTempDirSafe(root);
console.log("test_treatment_planner: PASS (synthetic channel fixtures, space, landmark, evidence, pacing, domain deny)");
