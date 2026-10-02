#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {allocateBaseAndSignature, validateStoryboardAllocation} from "./p07_base_allocation.mjs";

const episodeId = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build allocation test fixtures");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const opportunities = {episodeId, requirements: [
  {opportunityId: "op-base", beatId: "beat-base", kind: "base", requiredness: "MANDATORY", candidateTreatmentIds: ["push"], wordIds: ["w-000001"]},
  {opportunityId: "op-signature", beatId: "beat-signature", kind: "signature", requiredness: "MANDATORY", candidateTreatmentIds: ["map"], wordIds: ["w-000002"]},
]};
const wordAlignment = {episodeId, words: [
  {wordId: "w-000001", text: "first", startMs: 0, endMs: 500, confidence: 1},
  {wordId: "w-000002", text: "second", startMs: 500, endMs: 1000, confidence: 1},
]};
const inventory = {
  schemaVersion: "InventorySummaryV1", candidateHash: sha("candidate-ledger"), capabilitySnapshotHash: sha("capabilities"),
  terminalGap: [],
  usable: [
    {candidateId: "candidate-base", opportunityId: "op-base", treatmentOptions: ["push"]},
    {candidateId: "candidate-signature", opportunityId: "op-signature", treatmentOptions: ["map"]},
  ],
  qualifiedTreatmentCoverage: {covered: 2, total: 2, opportunities: [
    {opportunityId: "op-base", status: "COVERED"}, {opportunityId: "op-signature", status: "COVERED"},
  ]},
};
const capabilities = {registryHash: inventory.capabilitySnapshotHash, treatments: [
  {id: "push", status: "qualified"}, {id: "map", status: "qualified"},
]};
const decision = rows => ({beats: rows.map(row => ({...row, rationale: "The selected treatment fits the sourced beat.", fallbackChain: [], parameterOptions: []}))});
const choices = [
  {beatId: "beat-base", candidateId: "candidate-base", treatmentId: "push", opportunityIds: ["op-base"]},
  {beatId: "beat-signature", candidateId: "candidate-signature", treatmentId: "map", opportunityIds: ["op-signature"]},
];
const budget = {remainingUsd: 1, estimatedUsd: 0.2, reservationId: "budget-fixture-01"};
const clientFor = value => async request => ({text: JSON.stringify(value), authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: request.requestId}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}});
const context = {inventory, opportunities, wordAlignment, capabilitySnapshot: capabilities};

const valid = await allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: clientFor(decision(choices)), opusBudget: budget});
assert.equal(valid.episodeId, episodeId);
assert.equal(validateStoryboardAllocation(valid, context).ok, true);
assert.deepEqual(valid.beats.map(row => [row.wordStartMs, row.wordEndMs]), [[0, 500], [500, 1000]], "timing comes from word alignment");
assert.equal(valid.beats[1].opusDecisionReceipt.model, "claude-opus-5-5");

const fabricated = await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment,
  opusClient: clientFor(decision([{...choices[0], candidateId: "invented"}, choices[1]])), opusBudget: budget}), /allocation rejected.*stale or unqualified/i);
assert.equal(fabricated, undefined);

await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment,
  opusClient: clientFor(decision([choices[0]])), opusBudget: budget}), /mandatory signature opportunity op-signature is uncovered/);

const stale = validateStoryboardAllocation(valid, {...context, capabilitySnapshot: {...capabilities, registryHash: sha("stale")}});
assert.equal(stale.ok, false);
assert(stale.errors.some(error => error.includes("capability snapshot is stale")));

const wrongTiming = structuredClone(valid);
wrongTiming.beats[0].wordEndMs = 499;
assert.equal(validateStoryboardAllocation(wrongTiming, context).ok, false, "word timing is checked against the current aligned range");

let called = false;
await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: async () => {called = true;}, opusBudget: {remainingUsd: 0, estimatedUsd: 0.2}}), error => error.code === "QUOTA_EXHAUSTED");
assert.equal(called, false, "budget exhaustion prevents provider dispatch");

await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: async () => {throw new Error("offline");}, opusBudget: budget}), error => error.code === "AUTH_UNAVAILABLE" && error.action === "PAUSE_CHECKPOINT");

const noGapInventory = {...inventory, terminalGap: [{code: "CAPABILITY_SNAPSHOT_INVALID"}]};
await assert.rejects(allocateBaseAndSignature({inventory: noGapInventory, opportunities, wordAlignment, opusClient: clientFor(decision(choices)), opusBudget: budget}), /terminal gaps/);

console.log("P07a base allocation PASS: enumerated IDs, mandatory signature coverage, current capability, word timing, budget exhaustion, and Opus outage pause verified.");
