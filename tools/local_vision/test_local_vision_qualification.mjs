#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  buildLocalVideoReviewSchema,
  parseLocalVideoReviewJson,
  runLocalVisionQualificationBenchmark,
  validateLocalVideoReviewAgainstS15,
  validateLocalVideoReviewJson,
  validateLocalVideoReviewOutput,
} from "./local_vision_qualification.mjs";
import {
  createLocalVisionProvider,
  LOCAL_VIDEO_REVIEW_CAPABILITY,
  LOCAL_VISION_STATUS,
  probeLocalVisionBackend,
} from "./local_vision_provider.mjs";

function validReply(row, overrides = {}) {
  return {
    verifiedContent: "A concrete visible video frame contains the requested subject.",
    scorecard: {semantic: 9, action: 9, tone: 8, audienceFit: 8, editability: 8, quality: 8},
    reason: "The selected frames visibly match the requested subject and show the requested action.",
    mustShowEvidence: row.mustShow.map((requirement) => ({requirement, evidence: "The requested subject is clearly visible in frame."})),
    mustAvoidEvidence: row.mustAvoid.map((exclusion) => ({exclusion, verifiedAbsent: true, evidence: "The forbidden visual is not visible in the supplied clip."})),
    actionVisibleFrom: 1,
    actionVisibleUntil: 3,
    hasCameraMotion: false,
    ...overrides,
  };
}

const row = {
  caseId: "case-01",
  candidateId: "candidate-01",
  videoFile: "fixture.mp4",
  durationSec: 5,
  mustShow: ["a person handling the item"],
  mustAvoid: ["a different item"],
  actionRequired: true,
  expected: {semantic: true, actionWindow: true},
};

const parsed = parseLocalVideoReviewJson(JSON.stringify(validReply(row)));
assert.equal(validateLocalVideoReviewOutput(parsed, row).schemaValid, true);
assert.equal(validateLocalVideoReviewJson("```json\n{}\n```", row).schemaValid, false, "markdown fences must not be repaired");
assert.equal(validateLocalVideoReviewOutput({...parsed, extra: true}, row).schemaValid, false, "extra keys must fail closed");
assert.equal(validateLocalVideoReviewOutput({...parsed, actionVisibleUntil: 0}, row).actionWindowValid, false, "empty action windows are invalid");
assert.equal(validateLocalVideoReviewOutput({...parsed, actionVisibleUntil: 9}, row).schemaValid, false, "action windows beyond duration must fail");

const contextual = {...validReply({...row, actionRequired: false}), actionVisibleFrom: null, actionVisibleUntil: null};
assert.equal(validateLocalVideoReviewOutput(contextual, {...row, actionRequired: false}).schemaValid, true, "contextual video may honestly report no discrete action");
const schema = buildLocalVideoReviewSchema(row);
assert.equal(schema.additionalProperties, false);
assert.equal(schema.properties.scorecard.additionalProperties, false);

const dryProvider = createLocalVisionProvider({dryRun: true});
assert.equal(dryProvider.capability, LOCAL_VIDEO_REVIEW_CAPABILITY);
const dry = await runLocalVisionQualificationBenchmark({cases: [row], provider: dryProvider, dryRun: true});
assert.equal(dry.qualificationOnly, true);
assert.equal(dry.productionEvidenceWritten, false);
assert.equal(dry.s15StateWritten, false);
assert.equal(dry.status, LOCAL_VISION_STATUS.DRY_RUN);
assert.equal(dry.metrics.caseCount, 1);
assert.equal(dry.metrics.schemaSuccessRate, 1);
assert.equal(dry.qualificationPassed, false, "dry-run must never qualify visual accuracy");

const wiredProvider = createLocalVisionProvider({
  backend: "siglip",
  probe: {available: true, status: LOCAL_VISION_STATUS.AVAILABLE, backend: "siglip", modelId: "test-model"},
  invoke: async ({request}) => ({ok: true, output: validReply(request), latencyMs: 12, modelLoadMs: 50, resources: {ramPeakMb: 500, diskBytes: 1024}}),
});
const benchmark = await runLocalVisionQualificationBenchmark({cases: [row, {...row, caseId: "case-02"}], provider: wiredProvider});
assert.equal(benchmark.metrics.schemaSuccessRate, 1);
assert.equal(benchmark.metrics.semanticAccuracy, 1);
assert.equal(benchmark.metrics.actionWindowAccuracy, 1);
assert.equal(benchmark.metrics.modelLoadMs, 50);
assert.equal(benchmark.metrics.latencyMs.median, 12);
assert.equal(benchmark.metrics.estimates.fiveCandidatesSeconds, 0.11);
assert.equal(benchmark.qualificationPassed, true);

const unavailable = createLocalVisionProvider({backend: "smolvlm", probe: {available: false, status: LOCAL_VISION_STATUS.UNAVAILABLE, reason: "missing-python"}});
const unavailableReport = await runLocalVisionQualificationBenchmark({cases: [row], provider: unavailable});
assert.equal(unavailableReport.status, LOCAL_VISION_STATUS.UNAVAILABLE);
assert.equal(unavailableReport.results[0].errorClass, "LOCAL_PROVIDER_UNAVAILABLE");
assert.equal(unavailableReport.qualificationPassed, false);

const badProbe = probeLocalVisionBackend({backend: "not-a-backend", spawnSyncImpl: () => ({status: 0, stdout: ""})});
assert.equal(badProbe.available, false);
assert.equal(badProbe.reason, "unknown-local-backend");

// Existing S15 validation is called only with a complete bound context.  The adapter never fills
// rights, identity, or ledger fields on its own.
const s15 = validateLocalVideoReviewAgainstS15(parsed, {
  localContext: row,
  candidate: {id: "candidate-01", mediaType: "video", duration: 5, license: "public-domain", rawRights: "public domain"},
  selectionContext: {rightsVerdict: "public-domain", rightsEvidence: "fixture rights record", rejected: []},
  requirements: {mustShow: row.mustShow, mustAvoid: row.mustAvoid, actionRequirement: {mode: "required"}},
});
assert.equal(s15.usedExistingS15Validator, true);
assert.equal(Array.isArray(s15.s15Errors), true);
assert.equal(s15.admissible, s15.schemaValid && s15.s15Errors.length === 0);

console.log("test_local_vision_qualification: PASS (strict compact contract, fail-closed backends, serial dry-run benchmark, S15 validator reuse without state writes)");
