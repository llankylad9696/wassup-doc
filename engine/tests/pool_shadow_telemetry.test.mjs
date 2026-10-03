import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  FLOW_IDS,
  createFlowIdentity,
  resolveMediaFlow,
} from "../../build/tools/lib/media_flow_identity.mjs";
import {computeBatchHash, computeItemHash, candidateBatchSemanticBinding} from "../../build/tools/lib/batch_hash.mjs";
import {computeStageInputFingerprint} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {hashPath, indexedTerminalEvent} from "../../build/tools/lib/stage_journal.mjs";
import {assertObservationalToolRegistered, GATE_FILES, GATE_FILES_OBSERVATIONAL} from "../../build/tools/lib/gate_integrity.mjs";
import {S12_OUTPUT_FILES_FOR_IDENTITY} from "../../build/tools/lib/s12_reuse_identity.mjs";
import {buildPoolShadowReport, validatePoolShadowReport} from "../../build/tools/pool_shadow_compare.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const ROOT = process.cwd();
const BASELINE_FILE = path.join(ROOT, "engine/tests/fixtures/pool_shadow_telemetry/legacy_identity_baseline.json");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const COST_CEILING_USD = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/llm_routing.json"), "utf8")).ceilings.perEpisodeUsd;
const TELEMETRY_SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, "build/contracts/pool_shadow_telemetry.schema.json"), "utf8"));

function sourceHashes() {
  return {
    sourcePlanSha256: "1".repeat(64),
    candidateBatchSha256: "2".repeat(64),
    stageJournalSha256: "3".repeat(64),
    episodeMetricsSha256: "4".repeat(64),
    llmRoutingSha256: "5".repeat(64),
  };
}

function observation(fields, hashes = sourceHashes()) {
  return {
    observationId: "obs-1",
    kind: "stage-run",
    stage: "S12",
    provider: null,
    entityId: null,
    mediaType: null,
    requiredPass: null,
    page: null,
    cacheHit: null,
    model: {requested: null, returned: null, inputTokens: null, outputTokens: null},
    reviewerIdentity: null,
    completionStatus: "completed",
    requestCount: 0,
    candidateCount: 0,
    bytesTransferred: 0,
    previewBytes: null,
    attachmentBytes: null,
    materializations: null,
    reuseCount: null,
    imagesPerRequest: null,
    retryCount: 0,
    activeWorkMs: 20,
    cooldownWaitMs: 0,
    defer: null,
    finalDisposition: "completed",
    rightsOutcome: null,
    sourceHashes: hashes,
    cost: {status: "not-applicable", amountUsd: null},
    ...fields,
  };
}

function makeProjection(hashes = sourceHashes()) {
  const candidates = Array.from({length: 251}, (_, index) => ({
    candidateId: `candidate-${String(index).padStart(3, "0")}`,
    contentSha256: sha(`content-${index}`),
  }));
  candidates.push({candidateId: "candidate-alias", contentSha256: candidates[0].contentSha256});
  return {
    sourceHashes: hashes,
    entities: [{
      entityId: "entity-northstar",
      mediaType: "image",
      candidates,
      overflowGaps: [{reason: "omitted-by-cap", omittedCandidateCount: 5, frontierKind: "resume-page"}],
    }],
  };
}

function makeCapture() {
  const hashes = sourceHashes();
  const rows = [
    observation({observationId: "stage-s12", kind: "stage-run", stage: "S12", activeWorkMs: 80}),
    observation({observationId: "search-page-1", kind: "provider-search", stage: "S12", provider: "pexels", entityId: "entity-northstar", mediaType: "image", requiredPass: "primary", page: 1, cacheHit: false, requestCount: 1, candidateCount: 2, bytesTransferred: 300, activeWorkMs: 10, finalDisposition: "page-complete"}),
    observation({observationId: "search-page-2", kind: "provider-search", stage: "S12", provider: "pexels", entityId: "entity-northstar", mediaType: "image", requiredPass: "primary", page: 2, cacheHit: false, requestCount: 1, candidateCount: 3, bytesTransferred: 200, activeWorkMs: 20, retryCount: 1, finalDisposition: "page-complete"}),
    observation({observationId: "search-cache", kind: "provider-search", stage: "S12", provider: "pexels", entityId: "entity-northstar", mediaType: "image", requiredPass: "primary", page: 2, cacheHit: true, requestCount: 0, candidateCount: 0, bytesTransferred: 0, activeWorkMs: 0, finalDisposition: "cache-hit"}),
    observation({observationId: "quota-defer", kind: "provider-search", stage: "S12", provider: "pexels", entityId: "entity-northstar", mediaType: "image", requiredPass: "primary", page: 3, cacheHit: false, completionStatus: "deferred", requestCount: 1, candidateCount: 0, bytesTransferred: 0, activeWorkMs: 4, defer: {type: "quota", nextEligibleAt: "2026-09-29T10:00:00.000Z"}, finalDisposition: "deferred"}),
    observation({observationId: "transport-defer", kind: "provider-search", stage: "S12", provider: "pexels", entityId: "entity-northstar", mediaType: "image", requiredPass: "primary", page: 4, cacheHit: false, completionStatus: "deferred", requestCount: 1, candidateCount: 0, bytesTransferred: 0, activeWorkMs: 5, defer: {type: "transport", nextEligibleAt: "2026-09-29T10:05:00.000Z"}, finalDisposition: "deferred"}),
    observation({observationId: "tag-request", kind: "vision-tag", stage: "S13", provider: "gemini", model: {requested: "gemini-3.1-flash-lite", returned: "gemini-3.1-flash-lite", inputTokens: 120, outputTokens: 12}, reviewerIdentity: "triage-gemini", requestCount: 1, imagesPerRequest: 1, attachmentBytes: 20000, retryCount: 0, activeWorkMs: 12, cost: {status: "unavailable", amountUsd: null}, finalDisposition: "tagged"}),
    observation({observationId: "exact-use-review", kind: "exact-use", stage: "S15", provider: "agent-space", model: {requested: "gpt-6-astra", returned: "gpt-6-astra", inputTokens: 800, outputTokens: 100}, reviewerIdentity: "independent-reviewer", requestCount: 1, imagesPerRequest: 2, attachmentBytes: 45000, retryCount: 0, activeWorkMs: 45, cost: {status: "known", amountUsd: 0.04}, finalDisposition: "accepted"}),
    observation({observationId: "exact-use-gap", kind: "exact-use", stage: "S15", provider: "agent-space", model: {requested: "gpt-6-astra", returned: "gpt-6-astra", inputTokens: 600, outputTokens: 80}, reviewerIdentity: "independent-reviewer", requestCount: 1, imagesPerRequest: 1, attachmentBytes: 1000, retryCount: 0, activeWorkMs: 35, cost: {status: "unavailable", amountUsd: null}, finalDisposition: "gap"}),
    observation({observationId: "preview-materialization", kind: "materialization", stage: "S14", previewBytes: 50000, materializations: 1, reuseCount: 0, activeWorkMs: 30}),
    observation({observationId: "rights-status", kind: "rights-recheck", stage: "S15", rightsOutcome: "available", activeWorkMs: 2}),
  ];
  const capture = {
    episode: "fixture-episode",
    identity: {channelId: "fixture-channel", strategyId: "fixture-strategy", profileSha256: sha("fixture-profile")},
    sourceHashes: {...hashes},
    observations: rows.map(row => ({...row, sourceHashes: {...hashes}})),
    projectionInput: makeProjection({...hashes}),
    requiredProviderIds: ["pexels"],
  };
  return capture;
}

function fixtureBatch(planText) {
  const record = {
    beatId: "beat-fixture",
    allocationId: "allocation-fixture",
    rung: "primary",
    tier: "pexels",
    lane: "image",
    productionClass: "source-document",
    sourcingProfile: "fixture-profile",
    evidenceIntent: "show the verified source context",
    timelineStartSec: 0,
    timelineEndSec: 5,
    fallbackLadder: ["pexels"],
    excludedTierRationales: [],
    outcome: "searched",
    fallbackTerminal: null,
    intendedUse: "contextual proof",
    narrativeContext: "fixture narrative",
    visualIntent: "a verified source document",
    mustShow: [],
    mustAvoid: [],
    mediaType: "image",
    searchPasses: ["primary"],
    queries: ["fixture query"],
    expectedProviders: ["pexels"],
    providersAttempted: ["pexels"],
    unavailableProviders: [],
    candidates: [{
      id: "candidate-fixture",
      provider: "pexels",
      providerId: "pexels",
      query: "fixture query",
      queryPass: "primary",
      queryRole: "search",
      title: "fixture source image",
      mediaType: "image",
      previewUrl: "https://example.test/preview",
      downloadUrl: "https://example.test/media",
      recordUrl: "https://example.test/record",
      creator: "fixture creator",
      date: "2026-01-01",
      width: 640,
      height: 360,
      duration: null,
      rawRights: "CC0",
      license: "CC0",
      rightsStatus: "available",
      downloadLocation: "episode",
    }],
  };
  const sheet = {
    schemaVersion: 2,
    episode: "fixture-episode",
    producerAgent: "fixture-producer",
    producerRunId: "run-fixture",
    plan: "build/media_plan.json",
    planSha256: sha(planText),
    items: {allocation_fixture: record},
  };
  sheet.batchHash = computeBatchHash(sheet);
  return sheet;
}

function computeLegacyFixtureSnapshot() {
  const temp = makeTestTempDir("w110a-legacy-fingerprint-");
  try {
    const planText = `${JSON.stringify({schemaVersion: 3, episode: "fixture-episode", items: [{allocationId: "allocation-fixture", beatId: "beat-fixture", mediaType: "image", startSec: 0, endSec: 5}]}, null, 2)}\n`;
    const sheet = fixtureBatch(planText);
    const candidateText = `${JSON.stringify(sheet, null, 2)}\n`;
    const journal = {
      schemaVersion: 1,
      project: "fixture-project",
      episode: "fixture-episode",
      updatedAt: "2026-09-28T12:00:00.000Z",
      lastCompleted: null,
      active: {},
      terminalIndex: {"FIXTURE-EPISODE": {S12: {stage: "S12", episode: "fixture-episode", event: "completed", updatedAt: "2026-09-28T12:00:00.000Z", inputFingerprintSha256: "6".repeat(64), outputIdentitySha256: "7".repeat(64)}}},
      history: [],
    };
    const journalText = `${JSON.stringify(journal, null, 2)}\n`;
    const write = (relative, text) => {
      const file = path.join(temp, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, text, "utf8");
      return file;
    };
    write("build/channel_project.json", `${JSON.stringify({schemaVersion: 1, engineRoot: "engine"}, null, 2)}\n`);
    write("build/media_plan.json", planText);
    write("assets/history/_review/candidates.json", candidateText);
    const journalFile = write("build/stage_journal.json", journalText);
    write("engine/build/gate_manifest.json", `${JSON.stringify({schemaVersion: 1, files: {}}, null, 2)}\n`);
    write("engine/production/EXECUTION_MAP.json", `${JSON.stringify({schemaVersion: 3, failureInputFingerprint: {}, stages: [{id: "S12", requires: [], inputs: ["build/media_plan.json", "assets/history/_review/candidates.json", "build/stage_journal.json"]}]}, null, 2)}\n`);
    for (const relative of S12_OUTPUT_FILES_FOR_IDENTITY) {
      const source = path.join(ROOT, relative);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`S12 shadow fixture engine source is missing: ${relative}`);
      write(`engine/${relative}`, fs.readFileSync(source));
    }
    const flowIdentity = createFlowIdentity({flowId: FLOW_IDS.LEGACY, episode: "fixture-episode", channelId: "fixture-channel", strategyId: "fixture-strategy", profileSha256: sha("fixture-profile")});
    const semanticBinding = candidateBatchSemanticBinding(sheet);
    assert.match(computeStageInputFingerprint({root: temp, episode: "fixture-episode", stage: "S12", gitHead: "fixture-engine-revision"}).sha256, /^[a-f0-9]{64}$/);
    const terminal = indexedTerminalEvent(journal, "fixture-episode", "S12");
    return {
      defaultFlowId: resolveMediaFlow().flowId,
      flowContractSha256: flowIdentity.flowContractSha256,
      flowIdentitySha256: flowIdentity.flowIdentitySha256,
      batchHash: sheet.batchHash,
      itemHash: computeItemHash("allocation_fixture", sheet),
      semanticBindingSha256: sha(JSON.stringify(semanticBinding)),
      // The S12 stage input fingerprint hashes engine files by design (a release re-fingerprints), so it is not pinned.
      stageJournalBindingSha256: hashPath(journalFile),
      terminalEventSha256: sha(JSON.stringify(terminal)),
      mediaPlanArtifactSha256: sha(planText),
      candidateBatchArtifactSha256: sha(candidateText),
    };
  } finally {
    removeTempDirSafe(temp);
  }
}

test("measured and projected fields stay separate and share current W101 source bindings", () => {
  const report = buildPoolShadowReport(makeCapture(), {costCeilingUsd: COST_CEILING_USD, generatedAt: "2026-09-28T12:00:00.000Z"});
  assert.equal(validatePoolShadowReport(report), true);
  assert.equal(report.measured.flowId, FLOW_IDS.LEGACY);
  assert.equal(report.projected.flowId, FLOW_IDS.POOL_FIRST);
  assert.equal(report.projected.sourceHashes.sourcePlanSha256, report.measured.sourceHashes.sourcePlanSha256);
  assert.equal(report.projected.candidatePoolSize, 251);
  assert.equal(report.projected.sourceCandidateCount, 252);
  assert.equal(report.projected.sliceCount, 2, "more than 250 projected items are paged rather than truncated");
  assert.equal(report.projected.overflowGapCount, 1);
  assert.equal(report.projected.omittedCandidateCount, 5);
  assert.equal(report.projected.rightsEligibility, "not-projected");
  assert.equal(TELEMETRY_SCHEMA.$defs.report.additionalProperties, false);
  assert.equal(TELEMETRY_SCHEMA.$defs.observation.additionalProperties, false);
  assert.equal(TELEMETRY_SCHEMA.$defs.projected.properties.exactUseAcceptance.const, "not-projected");
  assert.equal(Object.hasOwn(report.measured.summary, "candidatePoolSize"), false);
  assert.equal(Object.hasOwn(report.projected, "requestCounts"), false);
  for (const row of report.measured.observations) {
    assert.deepEqual(row.sourceHashes, report.measured.sourceHashes);
    assert.match(row.bindingSha256, /^[a-f0-9]{64}$/);
  }
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("https://"), false, "source and media URLs are not copied into the report");
  assert.equal(serialized.includes("candidate-000"), false, "candidate IDs remain in source evidence only");
});

test("measured report includes p50/p95, retries, bytes, typed defers, and cost-unavailable", () => {
  const report = buildPoolShadowReport(makeCapture(), {costCeilingUsd: COST_CEILING_USD, generatedAt: "2026-09-28T12:00:00.000Z"});
  const search = report.measured.summary.byProviderModel.find(row => row.stage === "S12" && row.provider === "pexels");
  assert.equal(search.activeWorkMsP50, 10);
  assert.equal(search.activeWorkMsP95, 20);
  assert.equal(search.percentileMethod, "nearest-rank-v1");
  assert.equal(report.measured.summary.requestCounts.providerSearch.value, 4);
  assert.equal(report.measured.summary.retries.value, 1);
  assert.equal(report.measured.summary.bytesTransferred.value, 500);
  assert.equal(report.measured.summary.attachmentBytes.value, 66000);
  assert.equal(report.measured.summary.quotaDeferCount, 1);
  assert.equal(report.measured.summary.transportDeferCount, 1);
  assert.equal(report.measured.summary.cooldownWaitMs.value, 0);
  assert.equal(report.measured.summary.exactUseOutcomes.accepted, 1);
  assert.equal(report.measured.summary.exactUseOutcomes.gaps, 1);
  assert.equal(report.measured.summary.exactUseOutcomes.acceptanceRate, 0.5);
  assert.equal(report.measured.summary.exactUseOutcomes.gapRate, 0.5);
  assert.equal(report.measured.summary.nextEligibleAt.length, 2);
  assert.equal(report.measured.summary.cost.status, "unavailable");
  assert.equal(report.measured.summary.cost.amountUsd, null);
  assert.equal(report.measured.summary.cost.episodeCeilingUsd, COST_CEILING_USD);
  assert.equal(report.measured.summary.cost.withinEpisodeCeiling, null);
  assert.equal(report.measured.readiness.cutoverEligible, false);
  assert.equal(report.measured.readiness.sufficientForW110BReview, true);
});

test("pool projection stays deterministic when candidate input order changes", () => {
  const first = buildPoolShadowReport(makeCapture(), {costCeilingUsd: COST_CEILING_USD, generatedAt: "2026-09-28T12:00:00.000Z"});
  const reordered = makeCapture();
  reordered.projectionInput.entities[0].candidates.reverse();
  const second = buildPoolShadowReport(reordered, {costCeilingUsd: COST_CEILING_USD, generatedAt: "2026-09-28T12:00:00.000Z"});
  assert.deepEqual(second.projected, first.projected);
});

test("stale observation hashes, unknown overflow types, and tampered report hashes fail closed", () => {
  const capture = makeCapture();
  capture.observations[0].sourceHashes.sourcePlanSha256 = "f".repeat(64);
  assert.throws(() => buildPoolShadowReport(capture, {costCeilingUsd: COST_CEILING_USD}), /not bound to the current source hashes/);
  const staleProjection = makeCapture();
  staleProjection.projectionInput.sourceHashes.candidateBatchSha256 = "f".repeat(64);
  assert.throws(() => buildPoolShadowReport(staleProjection, {costCeilingUsd: COST_CEILING_USD}), /does not use the measured source hashes/);
  const badOverflow = makeCapture();
  badOverflow.projectionInput.entities[0].overflowGaps[0].reason = "inferred-miss";
  assert.throws(() => buildPoolShadowReport(badOverflow, {costCeilingUsd: COST_CEILING_USD}), /reason is unsupported/);
  const report = buildPoolShadowReport(makeCapture(), {costCeilingUsd: COST_CEILING_USD, generatedAt: "2026-09-28T12:00:00.000Z"});
  report.projected.candidatePoolSize += 1;
  assert.throws(() => validatePoolShadowReport(report), /reportSha256 does not bind/);
});

test("offline reporter is registered outside production gate hashes", () => {
  assert.deepEqual(GATE_FILES_OBSERVATIONAL, ["build/tools/pool_shadow_compare.mjs"]);
  assert.equal(assertObservationalToolRegistered("build/tools/pool_shadow_compare.mjs"), true);
  assert.equal(GATE_FILES.includes("build/tools/pool_shadow_compare.mjs"), false);
  const source = fs.readFileSync(path.join(ROOT, "build/tools/pool_shadow_compare.mjs"), "utf8");
  assert.doesNotMatch(source, /node:https|node:http|fetch\s*\(|provider_clients|llm_client/);
});

test("legacy flow hashes, journal binding, stage fingerprint, and fixture bytes match the pre-change snapshot", () => {
  const expected = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8"));
  const actual = computeLegacyFixtureSnapshot();
  assert.equal(actual.defaultFlowId, FLOW_IDS.LEGACY);
  assert.deepEqual(actual, expected);
});
