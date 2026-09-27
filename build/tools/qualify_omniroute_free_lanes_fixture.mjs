#!/usr/bin/env node

// Fixture-only qualification for promising free OmniRoute multimodal candidates.
//
// This tool is deliberately not a provider client.  It invokes the existing strict benchmark
// reducer with an in-memory adapter over synthetic adjudicated fixtures, then records exactly
// which gates remain unproven for live promotion.  No S15 artifact, ledger, authority, cache,
// routing configuration, or project media is touched.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {
  qualificationContractSha256,
  reviewGatewayPolicyFingerprint,
  runGatewayQualificationBenchmark,
} from "./lib/review_gateway_qualification.mjs";
import {probeLocalVisionBackend} from "../../tools/local_vision/local_vision_provider.mjs";

const ROOT = process.cwd();
const DEFAULT_OUTPUT = path.join(ROOT, "build", "runtime", "maintenance", "omniroute_free_lane_fixture_qualification.json");
const IMAGE_CONTRACT = "s15-image-semantic-v1";
const QUALIFICATION_SCHEMA_VERSION = 1;

const text = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

// These are exact catalog identities observed in the read-only inventory.  They are candidates,
// not an allow-list: every one remains disabled until live route identity and key-bucket evidence
// is independently qualified.
export const FIXTURE_CANDIDATES = Object.freeze([
  {
    provider: "nvidia",
    modelId: "nvidia/nvidia/nemotron-nano-12b-v2-vl",
    actualProvider: "nvidia",
    actualModel: "nemotron-nano-12b-v2-vl",
    capability: "image-semantic",
    modality: ["image", "video"],
    contract: IMAGE_CONTRACT,
  },
  {
    provider: "nvidia",
    modelId: "nvidia/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    actualProvider: "nvidia",
    actualModel: "nemotron-3-nano-omni-30b-a3b-reasoning",
    capability: "image-semantic",
    modality: ["image", "video"],
    contract: IMAGE_CONTRACT,
  },
  {
    provider: "openrouter",
    modelId: "openrouter/google/gemma-4-26b-a4b-it:free",
    actualProvider: "google",
    actualModel: "google/gemma-4-26b-a4b-it:free",
    capability: "image-semantic",
    modality: ["text", "image"],
    contract: IMAGE_CONTRACT,
  },
  {
    provider: "openrouter",
    modelId: "openrouter/google/gemma-4-31b-it:free",
    actualProvider: "google",
    actualModel: "google/gemma-4-31b-it:free",
    capability: "image-semantic",
    modality: ["text", "image"],
    contract: IMAGE_CONTRACT,
  },
  {
    provider: "openrouter",
    modelId: "openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    actualProvider: "nvidia",
    actualModel: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    capability: "image-semantic",
    modality: ["text", "image"],
    contract: IMAGE_CONTRACT,
  },
]);

const LOCAL_GEMMA_CANDIDATE = Object.freeze({
  provider: "local",
  modelId: "gemma-local-visual-adapter",
  capability: "image-semantic",
  modality: ["image"],
  contract: IMAGE_CONTRACT,
});

function replyFor(row) {
  return {
    verifiedContent: `The synthetic adjudicated fixture visibly contains the expected subject for ${row.caseId}.`,
    scorecard: {semantic: 9, tone: 8, audienceFit: 8, editability: 8, quality: 8},
    reason: `The synthetic fixture response matches the adjudicated visual intent for ${row.caseId} without outside knowledge.`,
    mustShowEvidence: row.intent.mustShow.map(requirement => ({requirement, evidence: `Visible fixture evidence confirms ${requirement}.`})),
    mustAvoidEvidence: row.intent.mustAvoid.map(exclusion => ({exclusion, verifiedAbsent: true, evidence: `No ${exclusion} appears in this synthetic fixture.`})),
    qualificationPanel: {
      subjectId: row.expected.subjectId,
      chronologyId: row.expected.chronologyId ?? null,
      usable: row.expected.usable,
      claimIds: row.expected.supportedClaimIds,
    },
  };
}

function makeFixture(root) {
  const fixtureRoot = fs.mkdtempSync(path.join(root, ".omniroute-free-fixture-"));
  const benchmarkDir = path.join(fixtureRoot, "benchmark");
  fs.mkdirSync(benchmarkDir, {recursive: true});
  const fixturePrefix = path.relative(root, fixtureRoot).replaceAll("\\", "/");
  const adjudicationRows = [];
  const cases = [];
  for (let index = 0; index < 20; index += 1) {
    const id = `fixture-image-${String(index).padStart(2, "0")}`;
    const mediaFile = `${fixturePrefix}/benchmark/${id}.png`;
    // The benchmark only hashes/transmits bytes to the injected fixture adapter.  This is not
    // project media and never leaves the process.
    fs.writeFileSync(path.join(root, mediaFile), Buffer.from(`synthetic-visual-fixture-${index}`));
    adjudicationRows.push({candidateId: id, verdict: "PASS"});
    const chronology = index % 2 === 0;
    cases.push({
      caseId: `case-${String(index).padStart(2, "0")}`,
      adjudicationRef: id,
      mediaFile,
      intent: {mustShow: [`subject ${index}`], mustAvoid: [`wrong subject ${index}`]},
      expected: {
        subjectOptions: [{id: "correct", label: `the adjudicated subject ${index}`}, {id: "decoy", label: `a different subject ${index}`}],
        subjectId: "correct",
        ...(chronology ? {chronologyOptions: [{id: "earlier", label: "earlier state"}, {id: "later", label: "later state"}], chronologyId: index % 4 === 0 ? "earlier" : "later"} : {}),
        usable: true,
        claimOptions: [{id: "supported", label: `visible supported claim ${index}`}],
        supportedClaimIds: ["supported"],
        requiredClaimIds: ["supported"],
      },
    });
  }
  const adjudicationFile = path.join(fixtureRoot, "benchmark", "adjudication.json");
  fs.writeFileSync(adjudicationFile, `${JSON.stringify({rows: adjudicationRows}, null, 2)}\n`);
  const manifestFile = path.join(fixtureRoot, "benchmark", "manifest.json");
  fs.writeFileSync(manifestFile, `${JSON.stringify({
    schemaVersion: 1,
    source: "fixture-only-free-lane-qualification",
    episodeId: "FIXTURE-QUALIFICATION",
    adjudicationFile: `${fixturePrefix}/benchmark/adjudication.json`,
    cases,
  }, null, 2)}\n`);
  return {fixtureRoot, manifestFile};
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}

function parseOutput(argv) {
  const index = argv.indexOf("--output");
  return index >= 0 && argv[index + 1] ? path.resolve(ROOT, argv[index + 1]) : DEFAULT_OUTPUT;
}

function fixtureFingerprint({candidate, manifestSha256, policySha256, contractSha256}) {
  return sha256({
    schemaVersion: QUALIFICATION_SCHEMA_VERSION,
    provider: candidate.provider,
    modelId: candidate.modelId,
    capability: candidate.capability,
    contract: candidate.contract,
    manifestSha256,
    policySha256,
    contractSha256,
  });
}

async function qualifyCandidate({candidate, manifestFile, manifestSha256, policySha256, contractSha256, benchmarkPolicy, catalogModelIds}) {
  let callIndex = 0;
  const manifestCases = readJson(manifestFile).cases;
  const benchmark = await runGatewayQualificationBenchmark({
    root: ROOT,
    gatewayId: "omniroute",
    model: candidate.modelId,
    manifestFile,
    benchmarkPolicy,
    callReviewGatewayImpl: async ({model}) => {
      callIndex += 1;
      const row = manifestCases[callIndex - 1];
      return {
        ok: true,
        requestedModel: model,
        actualProvider: candidate.actualProvider,
        actualModel: candidate.actualModel,
        // The key-bucket field is intentionally absent in this fixture adapter.  A synthetic
        // bucket must never be mistaken for live project/key telemetry and must not promote a lane.
        providerProjectKeyBucket: null,
        requestId: `fixture-${callIndex}`,
        text: JSON.stringify(replyFor(row)),
        usage: {inputTokens: 32, outputTokens: 48, totalTokens: 80},
        actualCostUsd: 0,
        latencyMs: 0,
      };
    },
  });
  const catalogPresence = catalogModelIds.has(candidate.modelId);
  const modalityFit = candidate.modality.includes("image") && candidate.contract === IMAGE_CONTRACT && candidate.capability === "image-semantic";
  const checks = {
    catalogPresence,
    structuredOutput: benchmark.strictReviewSchema === true && benchmark.benchmark?.pass === true,
    modalityFit,
    resolvedProviderStable: benchmark.actualProviderStable === true && text(benchmark.actualProvider) === text(candidate.actualProvider),
    resolvedModelStable: benchmark.actualModelStable === true && text(benchmark.actualModel) === text(candidate.actualModel),
    providerProjectKeyBucket: benchmark.providerProjectKeyBucketStable === true && Boolean(text(benchmark.providerProjectKeyBucket)),
    qualificationFingerprint: true,
  };
  const reasons = [];
  if (!checks.catalogPresence) reasons.push("catalog-identity-not-current-or-unverified");
  if (!checks.structuredOutput) reasons.push("structured-output-or-benchmark-failed");
  if (!checks.modalityFit) reasons.push("modality-contract-mismatch");
  if (!checks.resolvedProviderStable) reasons.push("resolved-provider-telemetry-unstable-or-mismatch");
  if (!checks.resolvedModelStable) reasons.push("resolved-model-telemetry-unstable-or-mismatch");
  if (!checks.providerProjectKeyBucket) reasons.push("resolved-provider-project-key-bucket-missing");
  // A fixture fingerprint proves the reducer inputs, not a live route.  Promotion requires a
  // real provider response carrying the same identity and key bucket, so this remains explicit.
  reasons.push("fixture-only-evidence-not-promotable");
  return {
    provider: candidate.provider,
    modelId: candidate.modelId,
    requestedCapability: candidate.capability,
    modality: candidate.modality,
    adapterContractVersion: candidate.contract,
    actualResolvedProvider: benchmark.actualProvider,
    actualResolvedModel: benchmark.actualModel,
    providerProjectKeyBucket: benchmark.providerProjectKeyBucket,
    qualificationFingerprint: fixtureFingerprint({candidate, manifestSha256, policySha256, contractSha256}),
    checks,
    benchmark: {
      caseCount: benchmark.benchmark?.metrics?.caseCount || 0,
      weightedAccuracy: benchmark.benchmark?.metrics?.weightedAccuracy ?? null,
      panelCoverage: benchmark.benchmark?.metrics?.panelCoverage ?? null,
      subjectAccuracy: benchmark.benchmark?.metrics?.subjectAccuracy ?? null,
      chronologyAccuracy: benchmark.benchmark?.metrics?.chronologyAccuracy ?? null,
      hallucinationRate: benchmark.benchmark?.metrics?.hallucinationRate ?? null,
      strictReviewSchema: benchmark.strictReviewSchema,
      qualificationPassed: benchmark.qualificationPassed,
      evidenceHash: sha256(benchmark),
    },
    qualificationPassed: false,
    promoted: false,
    typedReasons: [...new Set(reasons)],
  };
}

export async function runFixtureQualification({root = ROOT, outputFile = DEFAULT_OUTPUT} = {}) {
  const routePolicy = readJson(path.join(root, "build", "config", "llm_routing.json"));
  const deprecatedProviders = Object.fromEntries(Object.keys(routePolicy.deprecatedProviders || {}).sort().map(id => [id, "deprecated-and-not-considered"]));
  const inventoryFile = path.join(root, "build", "runtime", "maintenance", "omniroute_free_lane_inventory.json");
  const inventory = fs.existsSync(inventoryFile) ? readJson(inventoryFile) : null;
  const catalogModelIds = new Set((inventory?.freeCandidates || []).map(row => text(row?.modelId)).filter(Boolean));
  const policyFile = path.join(root, "build", "config", "review_gateway_policy.json");
  const policy = readJson(policyFile);
  const benchmarkPolicy = policy.qualification?.benchmarkPolicy || {};
  // The canonical production policy intentionally requires current project adjudications.  This
  // isolated experiment uses a different source label so that its synthetic fixtures cannot be
  // mistaken for production benchmark evidence or make a live route eligible.
  const fixtureBenchmarkPolicy = {...benchmarkPolicy, source: "fixture-only-free-lane-qualification"};
  const policySha256 = reviewGatewayPolicyFingerprint(root, "omniroute");
  const contractSha256 = qualificationContractSha256(root);
  const {fixtureRoot, manifestFile} = makeFixture(root);
  try {
    const manifestSha256 = sha256(fs.readFileSync(manifestFile));
    const candidates = [];
    for (const candidate of FIXTURE_CANDIDATES) candidates.push(await qualifyCandidate({candidate, manifestFile, manifestSha256, policySha256, contractSha256, benchmarkPolicy: fixtureBenchmarkPolicy, catalogModelIds}));
    const localProbe = probeLocalVisionBackend({backend: "gemma"});
    const localFingerprint = sha256({schemaVersion: QUALIFICATION_SCHEMA_VERSION, candidate: LOCAL_GEMMA_CANDIDATE, manifestSha256, policySha256, contractSha256});
    candidates.push({
      provider: LOCAL_GEMMA_CANDIDATE.provider,
      modelId: LOCAL_GEMMA_CANDIDATE.modelId,
      requestedCapability: LOCAL_GEMMA_CANDIDATE.capability,
      modality: LOCAL_GEMMA_CANDIDATE.modality,
      adapterContractVersion: LOCAL_GEMMA_CANDIDATE.contract,
      actualResolvedProvider: null,
      actualResolvedModel: null,
      providerProjectKeyBucket: null,
      qualificationFingerprint: localFingerprint,
      checks: {
        structuredOutput: false,
        modalityFit: true,
        resolvedProviderStable: false,
        resolvedModelStable: false,
        providerProjectKeyBucket: false,
        qualificationFingerprint: true,
        localAdapterRegistered: false,
      },
      localProbe: {backend: "gemma", status: localProbe.status, available: localProbe.available, reason: localProbe.reason},
      benchmark: null,
      qualificationPassed: false,
      promoted: false,
      typedReasons: ["local-gemma-adapter-not-registered", "fixture-only-evidence-not-promotable"],
    });
    const report = {
      schemaVersion: QUALIFICATION_SCHEMA_VERSION,
      kind: "omniroute-free-lane-fixture-qualification",
      qualificationOnly: true,
      generatedAt: new Date().toISOString(),
      transmissionOpened: false,
      networkCalls: 0,
      projectArtifactTransmission: false,
      routingMutation: false,
      opaqueAutoRouting: "forbidden",
      deprecatedProviders,
      inventoryEvidenceHash: inventory?.evidenceHash || null,
      inventory: {
        present: Boolean(inventory),
        transmissionOpened: inventory?.transmissionOpened === true,
        freeCandidateCount: catalogModelIds.size,
      },
      fixture: {source: "synthetic-adjudicated-images", caseCount: 20, manifestSha256},
      contract: {id: IMAGE_CONTRACT, policySha256, contractSha256, benchmarkSource: fixtureBenchmarkPolicy.source, productionSource: benchmarkPolicy.source},
      candidates,
      promotions: [],
      summary: {
        candidateCount: candidates.length,
        qualifiedCount: candidates.filter(row => row.qualificationPassed === true).length,
        promotedCount: candidates.filter(row => row.promoted === true).length,
        failClosedCount: candidates.length,
        networkCalls: 0,
      },
    };
    const immutable = {...report, generatedAt: null, evidenceHash: null};
    report.evidenceHash = sha256(immutable);
    writeAtomic(outputFile, report);
    return report;
  } finally {
    fs.rmSync(fixtureRoot, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outputFile = parseOutput(process.argv.slice(2));
  const report = await runFixtureQualification({outputFile});
  console.log(JSON.stringify({outputFile: path.relative(ROOT, outputFile), candidateCount: report.summary.candidateCount, qualifiedCount: report.summary.qualifiedCount, promotedCount: report.summary.promotedCount, networkCalls: report.networkCalls, evidenceHash: report.evidenceHash}, null, 2));
}
