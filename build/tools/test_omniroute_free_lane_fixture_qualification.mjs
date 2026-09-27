#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_CANDIDATES, runFixtureQualification} from "./qualify_omniroute_free_lanes_fixture.mjs";

const outputFile = path.join(os.tmpdir(), `omniroute-free-fixture-${process.pid}-${Date.now()}.json`);
try {
  const report = await runFixtureQualification({outputFile});
  assert.equal(report.qualificationOnly, true);
  assert.equal(report.transmissionOpened, false);
  assert.equal(report.projectArtifactTransmission, false);
  assert.equal(report.routingMutation, false);
  assert.equal(report.networkCalls, 0, "fixture qualification must never call a provider");
  assert.equal(report.opaqueAutoRouting, "forbidden");
  const routing = JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8"));
  assert.deepEqual(report.deprecatedProviders, Object.fromEntries(Object.keys(routing.deprecatedProviders || {}).sort().map(id => [id, "deprecated-and-not-considered"])));
  assert.equal(report.inventory.present, true, "fixture candidates must be checked against the read-only inventory");
  assert.equal(report.inventory.transmissionOpened, false, "inventory discovery must remain transmission-closed");
  assert(report.inventory.freeCandidateCount >= FIXTURE_CANDIDATES.length, "all fixture candidates must be present in the current free catalog snapshot");
  assert.match(report.inventoryEvidenceHash, /^[a-f0-9]{64}$/);
  assert.equal(report.fixture.caseCount, 20);
  assert.equal(report.summary.candidateCount, FIXTURE_CANDIDATES.length + 1);
  assert.equal(report.summary.qualifiedCount, 0, "fixture evidence must not promote a live lane");
  assert.equal(report.summary.promotedCount, 0);
  assert.equal(report.summary.failClosedCount, report.summary.candidateCount);
  assert.deepEqual(report.promotions, [], "fixture qualification cannot mutate restricted routes");
  assert.match(report.evidenceHash, /^[a-f0-9]{64}$/);
  assert.equal(report.contract.benchmarkSource, "fixture-only-free-lane-qualification");
  assert.equal(report.contract.productionSource, "already-adjudicated-current-project-evidence");

  const external = report.candidates.filter(row => row.provider !== "local");
  assert.equal(external.length, FIXTURE_CANDIDATES.length);
  for (const row of external) {
    assert.equal(row.checks.catalogPresence, true, `${row.modelId} must match an exact current catalog identity`);
    assert.equal(row.checks.structuredOutput, true, `${row.modelId} strict fixture JSON must pass`);
    assert.equal(row.checks.modalityFit, true, `${row.modelId} image contract modality must pass`);
    assert.equal(row.checks.resolvedProviderStable, true, `${row.modelId} fixture provider identity must be stable`);
    assert.equal(row.checks.resolvedModelStable, true, `${row.modelId} fixture model identity must be stable`);
    assert.equal(row.checks.providerProjectKeyBucket, false, `${row.modelId} must fail closed without live key-bucket telemetry`);
    assert.equal(row.qualificationPassed, false);
    assert.equal(row.promoted, false);
    assert(row.typedReasons.includes("resolved-provider-project-key-bucket-missing"));
    assert(row.typedReasons.includes("fixture-only-evidence-not-promotable"));
    assert.match(row.qualificationFingerprint, /^[a-f0-9]{64}$/);
    assert.equal(row.benchmark.caseCount, 20);
    assert.equal(row.benchmark.strictReviewSchema, true);
    assert.equal(row.benchmark.qualificationPassed, false);
  }

  const local = report.candidates.find(row => row.provider === "local");
  assert(local, "local Gemma probe row must be present");
  assert.equal(local.checks.localAdapterRegistered, false);
  assert.equal(local.qualificationPassed, false);
  assert.equal(local.promoted, false);
  assert(local.typedReasons.includes("local-gemma-adapter-not-registered"));
  const workerPolicy = JSON.parse(fs.readFileSync("build/config/worker_orchestration.json", "utf8"));
  const deprecatedPrefixes = workerPolicy.routing?.deprecatedModelPrefixes || [];
  assert.equal(report.candidates.some(row => deprecatedPrefixes.some(prefix => String(row.modelId).toLowerCase().startsWith(String(prefix).toLowerCase()))), false, "deprecated model families must not enter candidate or route state");
  console.log("test_omniroute_free_lane_fixture_qualification: PASS (20-case synthetic contract benchmark, stable identity checks, missing key-bucket fail-closed, no network or promotion)");
} finally {
  fs.rmSync(outputFile, {force: true});
}
