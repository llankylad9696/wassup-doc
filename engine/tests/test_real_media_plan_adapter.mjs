import assert from "node:assert/strict";
import { runOwnedLibrary } from "../stages/S10/owned-library/library_stage.mjs";
import { runMediaShortlist } from "../stages/S13/media-shortlist/shortlist_stage.mjs";
import { runMediaCensus } from "../stages/S18/media-census/media_census_stage.mjs";

const head = "a".repeat(40);
const base = { expectedHead: head, actualHead: head, runIdentity: "fixture-real-plan", projectIdentity: "fixture-channel", episodeIdentity: "EP900" };
const allocationRows = [
  { name: "beat_one_shot001_owned-miss", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{ id: "S1" }] },
  { name: "beat_one_shot001_history", allocationId: "beat-one-primary", timelineStartSec: 0, timelineEndSec: 0.5, visualIntent: "Harbour evidence frame", evidenceSources: [{ id: "S1" }] },
  { name: "beat_two_shot001_owned-miss", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{ id: "S2" }] },
  { name: "beat_two_shot001_history", allocationId: "beat-two-primary", timelineStartSec: 0.5, timelineEndSec: 1, visualIntent: "Colour marker comparison", evidenceSources: [{ id: "S2" }] },
];
const plan = { ...base, stageId: "S09", status: "succeeded", planHash: "b".repeat(64), durationMs: 1000, plan: { schemaVersion: 3, durationSec: 1, items: allocationRows } };
const emptyLibrary = runOwnedLibrary({ ...base, plan, library: [] });
assert.equal(emptyLibrary.status, "succeeded", "an empty owned-media inventory is a valid completed S10 result");
assert.deepEqual(emptyLibrary.inventory.items, []);
const candidates = {
  ...base,
  stageId: "S12",
  status: "succeeded",
  batchHash: "c".repeat(64),
  candidates: allocationRows.map((row, index) => ({ candidateId: `candidate-${index + 1}`, sha256: String(index + 1).padStart(64, "0"), allocationIds: [row.allocationId] })),
};

const shortlist = runMediaShortlist({ ...base, plan, candidates });
assert.equal(shortlist.status, "succeeded");
assert.deepEqual(shortlist.assignments.map((item) => item.allocationId), ["beat-one-primary", "beat-two-primary"]);
assert.equal(shortlist.assignments.length, 2, "multiple sourcing rows for one allocation collapse to one assignment");

const manifest = { ...base, stageId: "S16", status: "succeeded", manifestHash: "d".repeat(64), manifest: { selections: shortlist.assignments.map((item) => ({ ...item, decision: "final" })) } };
const generated = { ...base, stageId: "S17", status: "succeeded", generatedManifestHash: "e".repeat(64), manifest: { generated: [] } };
const census = runMediaCensus({ ...base, plan, manifest, generated });
assert.equal(census.status, "succeeded");
assert.equal(census.census.intervals.length, 2, "census uses unique allocation intervals from the real plan layout");
assert.equal(census.completeCoverage, true);

const conflictingPlan = { ...plan, plan: { ...plan.plan, items: [...allocationRows, { ...allocationRows[0], timelineEndSec: 0.6 }] } };
assert.equal(runMediaShortlist({ ...base, plan: conflictingPlan, candidates }).status, "blocked", "conflicting duplicate intervals fail closed");
console.log("real media plan adapter: PASS (deduped item rows and conflict detection)");
