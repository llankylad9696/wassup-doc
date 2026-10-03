#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  benchmarkEvidenceIsCurrent,
  loadQualificationManifest,
  reviewGatewayPolicyFingerprint,
  runGatewayQualificationBenchmark,
  scoreQualificationResults,
  validateQualificationResponse,
} from "./lib/review_gateway_qualification.mjs";
import {qualificationProbeSnapshot, ROUTE_PROVENANCE_FIELDS} from "./lib/review_gateway_probe.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const sourceRoot = process.cwd();
const root = makeTestTempDir("review-gateway-qualification-");
const mkdir = relative => fs.mkdirSync(path.join(root, relative), {recursive:true});
mkdir("build/config");
mkdir("build/tools/lib");
mkdir("benchmark");
fs.copyFileSync(path.join(sourceRoot, "build", "config", "review_gateway_policy.json"), path.join(root, "build", "config", "review_gateway_policy.json"));
fs.writeFileSync(path.join(root, "build", "tools", "llm_review_media.mjs"), "fixture reviewer contract\n");
fs.writeFileSync(path.join(root, "build", "tools", "lib", "review.mjs"), "fixture scoring contract\n");
fs.writeFileSync(path.join(root, "build", "tools", "lib", "review_schema.mjs"), "fixture schema contract\n");

const adjudicationRows = [];
const cases = [];
for (let index = 0; index < 20; index += 1) {
  const id = `candidate-${String(index).padStart(2, "0")}`;
  const mediaFile = `benchmark/${id}.png`;
  fs.writeFileSync(path.join(root, mediaFile), Buffer.from(`fixture-image-${index}`));
  adjudicationRows.push({candidateId:id, verdict:index % 3 === 0 ? "REJECT" : "PASS"});
  const chronology = index % 2 === 0;
  cases.push({
    caseId:`case-${String(index).padStart(2, "0")}`,
    adjudicationRef:id,
    mediaFile,
    intent:{mustShow:[`subject ${index}`], mustAvoid:[`wrong subject ${index}`]},
    expected:{
      subjectOptions:[{id:"correct",label:`the adjudicated subject ${index}`},{id:"decoy",label:`a different subject ${index}`}],
      subjectId:"correct",
      ...(chronology ? {chronologyOptions:[{id:"earlier",label:"earlier state"},{id:"later",label:"later state"}], chronologyId:index % 4 === 0 ? "earlier" : "later"} : {}),
      usable:index % 3 !== 0,
      claimOptions:[{id:"supported",label:`visible supported claim ${index}`},{id:"hallucinated",label:`unsupported decoy claim ${index}`}],
      supportedClaimIds:["supported"],
      requiredClaimIds:["supported"],
    },
  });
}
fs.writeFileSync(path.join(root, "benchmark", "adjudication.json"), `${JSON.stringify({rows:adjudicationRows}, null, 2)}\n`);
const manifest = {
  schemaVersion:1,
  source:"already-adjudicated-current-project-evidence",
  episodeId:"EPTEST",
  adjudicationFile:"benchmark/adjudication.json",
  cases,
};
fs.writeFileSync(path.join(root, "benchmark", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const policy = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), "utf8"));
const benchmarkPolicy = policy.qualification.benchmarkPolicy;

const loaded = loadQualificationManifest(root, "benchmark/manifest.json", benchmarkPolicy);
assert.equal(loaded.cases.length, 20);
assert.equal(loaded.episodeId, "EPTEST");
assert.match(loaded.manifestSha256, /^[a-f0-9]{64}$/);
assert.match(loaded.adjudicationSha256, /^[a-f0-9]{64}$/);

function replyFor(row, overrides = {}) {
  const chronologyId = row.expected.chronologyId ?? null;
  return {
    verifiedContent:`This fixture visibly contains the adjudicated subject for ${row.caseId}.`,
    scorecard:{semantic:9,tone:8,audienceFit:8,editability:8,quality:8},
    reason:`The visible fixture content matches the benchmark intent for ${row.caseId} without relying on outside knowledge.`,
    mustShowEvidence:row.intent.mustShow.map(requirement => ({requirement,evidence:`Visible evidence for ${requirement}`})),
    mustAvoidEvidence:row.intent.mustAvoid.map(exclusion => ({exclusion,verifiedAbsent:true,evidence:`No visible evidence of ${exclusion}`})),
    qualificationPanel:{subjectId:row.expected.subjectId,chronologyId,usable:row.expected.usable,claimIds:["supported"],...overrides},
  };
}

const firstValidation = validateQualificationResponse(replyFor(loaded.cases[0]), loaded.cases[0]);
assert.equal(firstValidation.schemaValid, true);
assert.equal(firstValidation.panelValid, true);
const malformed = replyFor(loaded.cases[0]);
malformed.extra = true;
assert.equal(validateQualificationResponse(malformed, loaded.cases[0]).schemaValid, false, "strict schema must reject extra top-level fields");

let callIndex = 0;
const passing = await runGatewayQualificationBenchmark({
  root,
  gatewayId:"bluesminds",
  model:"vision-qualified-candidate",
  manifestFile:"benchmark/manifest.json",
  benchmarkPolicy,
  callReviewGatewayImpl:async () => {
    const row = loaded.cases[callIndex++];
    return {ok:true,requestedModel:"vision-qualified-candidate",actualModel:"served-vision-1",requestId:`req-${callIndex}`,text:JSON.stringify(replyFor(row)),usage:{inputTokens:100,outputTokens:50,totalTokens:150},actualCostUsd:0.001,latencyMs:10};
  },
});
assert.equal(passing.strictReviewSchema, true);
assert.equal(passing.actualModelStable, true);
assert.equal(passing.actualModel, "served-vision-1");
assert.equal(passing.benchmark.pass, true);
assert.equal(passing.benchmark.metrics.panelCoverage, 1);
assert.equal(passing.benchmark.metrics.subjectAccuracy, 1);
assert.equal(passing.benchmark.metrics.chronologyAccuracy, 1);
assert.equal(passing.benchmark.metrics.hallucinationRate, 0);
assert.equal(passing.benchmark.metrics.weightedAccuracy, 1);
assert.equal(passing.qualificationPassed, true);
assert.equal(passing.cases.length, 20);
assert.equal(benchmarkEvidenceIsCurrent(passing, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), true);
assert.match(passing.gatewayPolicySha256, /^[a-f0-9]{64}$/);
assert.equal(passing.qualificationTtlSeconds, 7 * 24 * 60 * 60);
callIndex = 0;
const omniPassing = await runGatewayQualificationBenchmark({
  root,
  gatewayId:"omniroute",
  model:"antigravity/gemini-3.5-flash-low",
  manifestFile:"benchmark/manifest.json",
  benchmarkPolicy,
  callReviewGatewayImpl:async () => {
    const row = loaded.cases[callIndex++];
    return {ok:true,actualModel:"gemini-3.5-flash-low",actualProvider:"antigravity",providerProjectKeyBucket:"omni-project/key-1",requestId:`omni-${callIndex}`,text:JSON.stringify(replyFor(row)),actualCostUsd:0,latencyMs:10};
  },
});
assert.equal(omniPassing.provenanceQualified, true);
assert.equal(omniPassing.qualificationPassed, true, "OmniRoute qualification requires stable provider and project/key provenance");
assert.equal(benchmarkEvidenceIsCurrent(omniPassing, {root,gatewayId:"omniroute",model:"antigravity/gemini-3.5-flash-low"}), true);
callIndex = 0;
const omniMissingBucket = await runGatewayQualificationBenchmark({
  root,
  gatewayId:"omniroute",
  model:"antigravity/gemini-3.5-flash-low",
  manifestFile:"benchmark/manifest.json",
  benchmarkPolicy,
  callReviewGatewayImpl:async () => {
    const row = loaded.cases[callIndex++];
    return {ok:true,actualModel:"gemini-3.5-flash-low",actualProvider:"antigravity",requestId:`omni-missing-${callIndex}`,text:JSON.stringify(replyFor(row)),actualCostUsd:0,latencyMs:10};
  },
});
assert.equal(omniMissingBucket.provenanceQualified, false);
assert.equal(omniMissingBucket.qualificationPassed, false, "OmniRoute missing project/key provenance must remain unqualified");
assert.equal(benchmarkEvidenceIsCurrent(omniMissingBucket, {root,gatewayId:"omniroute",model:"antigravity/gemini-3.5-flash-low"}), false);

// Qualification maintenance evidence keeps an allowlisted route snapshot for both successful and
// failed text/image probes. Missing providerProjectKeyBucket remains an explicit null and cannot
// be inferred from providerProject or providerKeyBucket.
const successfulTextProbe = qualificationProbeSnapshot({
  ok:true,
  gatewayId:"omniroute",
  requestedModel:"gemini/gemma-4-31b-it",
  actualProvider:"gemini",
  actualModel:"gemma-4-31b-it",
  requestId:"text-request-1",
  usage:{inputTokens:2,outputTokens:3,totalTokens:5},
  actualCostUsd:0,
  latencyMs:12,
  text:'{"probe":"ok"}',
  media:[{mimeType:"image/png",base64:"data-must-not-persist"}],
  routeProvenance:{
    gateway:"omniroute",
    provider:"gemini",
    model:"gemma-4-31b-it",
    providerProject:"project-1",
    providerKeyBucket:"bucket-1",
    providerProjectKeyBucket:"project-1/bucket-1",
    routeClass:"free",
    requestId:"text-request-1",
    correlationId:"text-correlation-1",
    version:"3.8.49",
    decision:"provider=gemini",
    secretField:"must-not-persist",
  },
}, {gatewayId:"omniroute"});
const failedImageProbe = qualificationProbeSnapshot({
  ok:false,
  gatewayId:"omniroute",
  requestedModel:"gemini/gemma-4-31b-it",
  actualProvider:"gemini",
  actualModel:"gemma-4-31b-it",
  requestId:"image-request-1",
  errorClass:"resolved-provider-project-key-bucket-missing",
  error:"OmniRoute response omitted the provider project/key bucket required for authoritative evidence",
  text:'{"visible":true}',
  media:[{mimeType:"image/png",base64:"image-bytes-must-not-persist"}],
  routeProvenance:{
    gateway:"omniroute",
    provider:"gemini",
    model:"gemma-4-31b-it",
    providerProject:"project-1",
    providerKeyBucket:"bucket-1",
    providerProjectKeyBucket:null,
    routeClass:"free",
    requestId:"image-request-1",
    correlationId:"image-correlation-1",
    version:"3.8.49",
    decision:"provider=gemini",
  },
}, {gatewayId:"omniroute"});
const probeEvidenceFile = path.join(root, "probe-evidence.json");
fs.writeFileSync(probeEvidenceFile, `${JSON.stringify({lastTextProbe:successfulTextProbe,lastSingleImageProbe:failedImageProbe}, null, 2)}\n`);
const persistedProbeEvidence = JSON.parse(fs.readFileSync(probeEvidenceFile, "utf8"));
assert.deepEqual(Object.keys(persistedProbeEvidence.lastTextProbe.routeProvenance).sort(), [...ROUTE_PROVENANCE_FIELDS].sort());
assert.deepEqual(Object.keys(persistedProbeEvidence.lastSingleImageProbe.routeProvenance).sort(), [...ROUTE_PROVENANCE_FIELDS].sort());
assert.equal(persistedProbeEvidence.lastSingleImageProbe.errorClass, "resolved-provider-project-key-bucket-missing");
assert.equal(persistedProbeEvidence.lastSingleImageProbe.routeProvenance.providerProjectKeyBucket, null);
assert.equal(persistedProbeEvidence.lastSingleImageProbe.routeProvenance.providerProject, "project-1");
assert.equal(persistedProbeEvidence.lastSingleImageProbe.routeProvenance.providerKeyBucket, "bucket-1");
assert.equal(JSON.stringify(persistedProbeEvidence).includes("secretField"), false, "unknown route fields must not persist");
assert.equal(JSON.stringify(persistedProbeEvidence).includes("image-bytes-must-not-persist"), false, "media bytes must not persist");
assert.equal(benchmarkEvidenceIsCurrent({...passing, expiresAt:"2000-01-01T00:00:00.000Z"}, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), false, "expired qualification evidence must be rejected");

// Technical qualification is gateway-scoped. A sibling gateway endpoint/catalog change must not
// evict an otherwise-current BluesMinds benchmark, while a BluesMinds configuration change must.
const originalPolicy = fs.readFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), "utf8");
const siblingChanged = JSON.parse(originalPolicy);
siblingChanged.gateways.agentrouter.baseUrl = "https://agentrouter.example/v1";
fs.writeFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), `${JSON.stringify(siblingChanged, null, 2)}\n`);
assert.equal(reviewGatewayPolicyFingerprint(root, "bluesminds"), passing.gatewayPolicySha256);
assert.equal(benchmarkEvidenceIsCurrent(passing, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), true, "unrelated gateway policy changes must not stale BluesMinds qualification");
fs.writeFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), originalPolicy);
const gatewayChanged = JSON.parse(originalPolicy);
gatewayChanged.gateways.bluesminds.baseUrl = "https://bluesminds.example/v1";
fs.writeFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), `${JSON.stringify(gatewayChanged, null, 2)}\n`);
assert.equal(benchmarkEvidenceIsCurrent(passing, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), false, "the qualified gateway configuration must invalidate evidence");
fs.writeFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), originalPolicy);

const legacy = {...passing};
delete legacy.gatewayPolicySha256;
delete legacy.expiresAt;
delete legacy.qualificationTtlSeconds;
assert.equal(benchmarkEvidenceIsCurrent(legacy, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), true, "legacy evidence remains supported while its full policy is unchanged");

const syntheticResults = loaded.cases.map((row, index) => {
  const parsed = replyFor(row, index < 2 ? {subjectId:"decoy"} : index === 2 ? {claimIds:["supported","hallucinated"]} : {});
  return {case:row, parsed, schemaValid:true, panelValid:true};
});
const degraded = scoreQualificationResults(syntheticResults, benchmarkPolicy);
assert.equal(degraded.pass, false, "two subject misses and one unsupported claim must fail the configured thresholds");
assert(degraded.metrics.subjectAccuracy < benchmarkPolicy.minimumSubjectAccuracy);
assert(degraded.metrics.hallucinationRate > benchmarkPolicy.maximumHallucinationRate);

callIndex = 0;
const unstable = await runGatewayQualificationBenchmark({
  root,
  gatewayId:"agentrouter",
  model:"vision-qualified-candidate",
  manifestFile:"benchmark/manifest.json",
  benchmarkPolicy,
  callReviewGatewayImpl:async () => {
    const row = loaded.cases[callIndex++];
    return {ok:true,actualModel:callIndex % 2 ? "served-a" : "served-b",requestId:`unstable-${callIndex}`,text:JSON.stringify(replyFor(row)),latencyMs:5};
  },
});
assert.equal(unstable.benchmark.pass, true, "semantic benchmark can pass while router identity is unstable");
assert.equal(unstable.actualModelStable, false);
assert.equal(unstable.qualificationPassed, false, "unstable actual reviewer identity must remain fail-closed");

fs.appendFileSync(path.join(root, "build", "tools", "lib", "review.mjs"), "changed contract\n");
assert.equal(benchmarkEvidenceIsCurrent(passing, {root,gatewayId:"bluesminds",model:"vision-qualified-candidate"}), false, "review-contract changes must invalidate prior benchmark evidence");

const badManifest = JSON.parse(JSON.stringify(manifest));
badManifest.cases[0].adjudicationRef = "not-present";
fs.writeFileSync(path.join(root, "benchmark", "bad-manifest.json"), `${JSON.stringify(badManifest, null, 2)}\n`);
assert.throws(() => loadQualificationManifest(root, "benchmark/bad-manifest.json", benchmarkPolicy), /not an exact string value/);

removeTempDirSafe(root);
console.log("test_review_gateway_qualification: PASS (provenance-bound manifest, strict schema, deterministic benchmark metrics, actual-model stability, stale-evidence invalidation)");
