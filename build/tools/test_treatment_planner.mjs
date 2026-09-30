import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planTreatment, treatmentFallbackContext, treatmentHistoryBeforeAllocation } from "./lib/treatment_planner.mjs";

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

const root = fs.mkdtempSync(path.join(os.tmpdir(), "treatment-planner-"));
assert.ok(root);
fs.rmSync(root, { recursive: true, force: true });
console.log("test_treatment_planner: PASS (synthetic channel fixtures, space, landmark, evidence, pacing, domain deny)");
