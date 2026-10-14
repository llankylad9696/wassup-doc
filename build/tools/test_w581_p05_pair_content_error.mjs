#!/usr/bin/env node
// W581: one candidate whose bytes are unusable (over the size cap, empty, undecodable) closes that pair only; it never fails
// P05 as a stage. EP001 P05 2026-10-15 was BLOCKED (SCHEMA_MISMATCH, non-retryable) by one 100 MB+ Wikimedia panorama.
// An engine defect (any other code) still fails the stage.
import assert from "node:assert/strict";
import {checkpointPair} from "./p05_checks.mjs";
import {ProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w581-p05-content"), runId = `run-v1-${"b".repeat(64)}`;
const requirement = {opportunityId: "requirement-a", relevanceRubric: {minimumScore: 50, minimumCoverage: 0.5}};
const contextFor = error => ({root, episode: "EP938", runId, stageId: "P05", policy: {productionLunaTransport: {policyHash: "fixture"}}, capabilitySnapshot: null,
  services: {candidateChecks: async () => { throw error; }, p05VisualJudge: async () => { throw new Error("unused"); }}});
try {
  for (const code of ["PROVIDER_CONTENT_TOO_LARGE", "PROVIDER_CONTENT_EMPTY", "PROVIDER_CONTENT_ERROR"]) {
    const candidate = {candidateId: `candidate-${code}`};
    const result = await checkpointPair(contextFor(new ProviderMaterializationError(`fixture ${code}`, code)), {candidate, requirement}, null);
    assert.equal(result.status, "DEFERRED", `${code} closes only this pair`);
    assert.equal(result.cause.code, code, "the pair records why");
    assert.equal(result.reviewed.check.decision, "REJECT", "an unusable candidate is never eligible");
  }
  await assert.rejects(checkpointPair(contextFor(Object.assign(new Error("engine bug"), {code: "SCHEMA_MISMATCH"})), {candidate: {candidateId: "candidate-defect"}, requirement}, null),
    /engine bug/, "an engine defect still fails the stage");
} finally { removeTempDirSafe(root); }
console.log("test_w581_p05_pair_content_error: PASS");
