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
console.log("P06 projected visual mix PASS");
