#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  decodeFrontierMarkerScope,
  ledgerHydrationCandidateIds,
  MAX_LEDGER_HYDRATION_CANDIDATES,
} from "./lib/review_frontier_scope.mjs";

const current = {
  schemaVersion: 1,
  mode: "frontier",
  episode: ["EP", "002"].join(""),
  batchHash: "batch-current",
  hydrateLedger: true,
  reviewScope: "ledger-miss-only",
  names: ["beat-a", "beat-b"],
};

const scope = decodeFrontierMarkerScope(current, {
  episode: ["EP", "002"].join(""),
  batchHash: "batch-current",
  explicitFrontier: true,
});
assert.equal(scope.frontierOnly, true);
assert.equal(scope.ledgerRecoveryOnly, true);
assert.equal(scope.ledgerMissOnly, true);
assert.deepEqual([...scope.names], ["beat-a", "beat-b"]);

const exactContinuation = decodeFrontierMarkerScope({...current, reviewScope: "exact-recovery-continuation", hydrateLedger: false}, {
  episode: ["EP", "002"].join(""),
  batchHash: "batch-current",
  explicitFrontier: true,
});
assert.equal(exactContinuation.frontierOnly, true);
assert.equal(exactContinuation.reconciliationOnly, true, "exact S15 recovery must freeze adaptive widening");

const stale = decodeFrontierMarkerScope({...current, batchHash: "batch-old"}, {
  episode: ["EP", "002"].join(""),
  batchHash: "batch-current",
  explicitFrontier: true,
});
assert.equal(stale.frontierOnly, true);
assert.equal(stale.ledgerRecoveryOnly, false);
assert.equal(stale.ledgerMissOnly, false);
assert.equal(stale.names, null);

const record = {candidates: [
  {id: "late", reviewIndex: 5},
  {id: "first", reviewIndex: 0},
  {id: "second", reviewIndex: 1},
  {id: "no-index"},
]};
assert.deepEqual(ledgerHydrationCandidateIds(record, []), ["first", "second", "late"]);
assert.deepEqual(ledgerHydrationCandidateIds(record, ["shortlisted", "other"]), ["shortlisted", "other"]);
assert.equal(ledgerHydrationCandidateIds({candidates: Array.from({length: 20}, (_, i) => ({id: `c${i}`, reviewIndex: i}))}, []).length, MAX_LEDGER_HYDRATION_CANDIDATES);

console.log("REVIEW FRONTIER SCOPE PASS");
