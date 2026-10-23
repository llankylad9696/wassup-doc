#!/usr/bin/env node
import assert from "node:assert/strict";
import {buildCoverageMatrix, projectInventoryMix, validateInventoryGate} from "./lib/inventory_summary.mjs";

const targets = {minimumRealVisualShare: 0.55, maximumDesignedShare: 0.40};
function fixture(realCount, designedCount) {
  const opportunities = Array.from({length: realCount + designedCount}, (_, index) => {
    const designed = index >= realCount;
    return {
      opportunityId: `base-${index}`,
      required: true,
      status: "COVERED",
      candidateIds: [designed ? `designed:${index}` : `candidate-${index}`],
    };
  });
  const coverage = {covered: opportunities.length, total: opportunities.length, opportunities};
  const emptyCoverage = {covered: 0, total: 0, opportunities: []};
  const summary = {
    schemaVersion: "InventorySummaryV1",
    planHash: "a".repeat(64),
    candidateHash: "b".repeat(64),
    capabilitySnapshotHash: null,
    usableByKind: {},
    usable: [],
    baseCoverage: coverage,
    signatureCoverage: structuredClone(emptyCoverage),
    overlayCoverage: structuredClone(emptyCoverage),
    dataCoverage: structuredClone(emptyCoverage),
    qualifiedTreatmentCoverage: structuredClone(emptyCoverage),
    ladderPending: [],
    terminalGap: [],
  };
  return {summary, coverageMatrix: buildCoverageMatrix(summary)};
}

const dominated = fixture(2, 8);
assert.deepEqual(projectInventoryMix(dominated.summary, targets), {
  total: 10,
  real: 2,
  designedOnly: 8,
  realShare: 0.2,
  designedOnlyShare: 0.8,
  violations: [
    {key: "minimumRealVisualShare", actual: 0.2, target: 0.55},
    {key: "maximumDesignedShare", actual: 0.8, target: 0.4},
  ],
});
const blockedGate = validateInventoryGate({...dominated, mixTargets: targets});
assert.equal(blockedGate.status, "BLOCKED");
assert.equal(blockedGate.errors.filter(error => error.includes("P06_MIX_SHORTFALL")).length, 2);
assert.equal(validateInventoryGate(dominated).status, "PASS", "without channel targets the existing inventory gate remains unchanged");

const balanced = fixture(7, 3);
assert.deepEqual(projectInventoryMix(balanced.summary, targets), {
  total: 10,
  real: 7,
  designedOnly: 3,
  realShare: 0.7,
  designedOnlyShare: 0.3,
  violations: [],
});
assert.equal(validateInventoryGate({...balanced, mixTargets: targets}).status, "PASS");

// W710 part C: with narration spans the mix is weighted by time. Two long real beats outweigh eight short designed ones.
const timedOpportunities = Array.from({length: 10}, (_, index) => {
  const startMs = index < 2 ? index * 12000 : 24000 + (index - 2) * 1500;
  return {opportunityId: `base-${index}`, timing: {startMs, endMs: startMs + (index < 2 ? 12000 : 1500)}};
});
const timed = projectInventoryMix(dominated.summary, targets, {opportunities: timedOpportunities});
assert.equal(timed.basis, "narration-time");
assert.equal(timed.totalMs, 36000);
assert.equal(timed.realShare, 0.6667);
assert.equal(timed.designedOnlyShare, 0.3333);
assert.deepEqual(timed.violations, []);
assert.equal(timed.designedOnlySpans.length, 8);
assert.equal(validateInventoryGate({...dominated, mixTargets: targets, opportunities: timedOpportunities}).status, "PASS");
// The reverse: eight long designed beats block, and the error names the longest designed-only narration spans.
const longDesigned = timedOpportunities.map((row, index) => ({opportunityId: row.opportunityId, timing: index < 2 ? {startMs: index * 1000, endMs: index * 1000 + 1000} : {startMs: 2000 + (index - 2) * 10000, endMs: 2000 + (index - 1) * 10000 + (index === 9 ? 5000 : 0)}}));
const blockedTimed = validateInventoryGate({...dominated, mixTargets: targets, opportunities: longDesigned});
assert.equal(blockedTimed.status, "BLOCKED");
assert.match(blockedTimed.errors[0], /by narration-time; longest designed-only spans 1:12-1:27, /);
// Any required row without a narration span falls back to the requirement count, never a partial time weighting.
assert.equal(projectInventoryMix(dominated.summary, targets, {opportunities: timedOpportunities.slice(1)}).basis, undefined);
console.log("P06 projected visual mix PASS");
