import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {CRITIC_DEFECT_CONTRACT, CRITIC_DEFECT_SCHEMA, validateCriticDefect} from "./lib/p12_critic_defect.mjs";
import {finalWatchthroughPrompt, validateFinalWatchthroughReview} from "./lib/final_watchthrough.mjs";
import {defectMapFromWatchthrough} from "./lib/p12_targeted_repair.mjs";
import {createPActualMediaReviewTransport} from "./lib/p_actual_media_review.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {WATERMARK_MUST_AVOID} from "./lib/media_enhance.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "w515-critic-"));
after(() => removeTempDirSafe(root));

// ---------------------------------------------------------------- critic defect object (item 2)
const FINAL = hash("final"), episode = "EP901";
const frame = {path: "videos/EP901/_final_watchthrough/sample-0001-1.jpg", sha256: hash("frame"), timestampSeconds: 1};
const sample = {beat: "b1", chapterId: "chapter-one", narration: "The dam wall rose above the canyon.", window: [0, 2], intent: {sourceCandidateId: "cand-b1"}, frames: [frame]};
const sourceHashes = {"build/p08/allocation.json": hash("allocation")};
const sheet = {schemaVersion: 1, episode, producerRunId: "producer-stage", finalSha256: FINAL, sourceHashes, samples: [sample]};
const defectOf = (extra = {}) => ({problem: "The footage shows a modern highway, not the 1930s canyon", severity: "major", timestamp: 1.2, cause: "retrieval", recommendedAction: "re-search", replacementConstraints: {excludeCandidateIds: ["cand-b1"], mustAvoid: ["modern vehicles"]}, ...extra});
const reviewWith = ({verdict = "FAIL", defect, match = false} = {}) => ({schemaVersion: 1, episode, reviewerRunId: "reviewer-stage", finalSha256: FINAL, sourceHashes, inputHashes: {b1: hash("input")},
  verdicts: [{beat: "b1", verdict, narrationVisualMatch: verdict === "PASS" ? true : match, textOverflow: false, observedNarration: "a highway at dusk", note: "shows: a highway | narration: the dam wall | verdict because: wrong place and era",
    authoredBy: {model: "gpt-6-luna"}, reviewInputSha256: hash("input"), frames: [frame], ...(defect === undefined ? {} : {defect})}]});
const errorsOf = review => validateFinalWatchthroughReview({episode, sheet, review}).errors;

test("the critic prompt asks for the optional per-FAIL defect object and the contract carries its schema", () => {
  const prompt = finalWatchthroughPrompt(sample);
  assert.match(prompt, /"defect":\{"problem"/);
  assert.match(prompt, /recommendedAction/);
  assert.match(prompt, /Omit "defect" on PASS/);
  assert.equal(CRITIC_DEFECT_CONTRACT.schema, CRITIC_DEFECT_SCHEMA);
  assert.equal(CRITIC_DEFECT_CONTRACT.optional, true);
});

test("a defect is optional, schema-validated and bound to its sample", () => {
  assert.deepEqual(errorsOf(reviewWith({defect: undefined})), ["final watch-through failed for beat b1"], "absent defect: only the existing failure, heuristics apply");
  assert.deepEqual(errorsOf(reviewWith({defect: defectOf()})), ["final watch-through failed for beat b1"], "a valid defect changes nothing else");
  assert.deepEqual(errorsOf(reviewWith({defect: defectOf({beatId: "b1", chapterId: "chapter-one"})})), ["final watch-through failed for beat b1"]);
  for (const [label, defect, pattern] of [
    ["unknown cause", defectOf({cause: "weather"}), /defect for beat b1/],
    ["action that does not fit the cause", defectOf({recommendedAction: "retime"}), /does not fit cause retrieval/],
    ["extra key", defectOf({confidence: 0.9}), /defect for beat b1/],
    ["severity outside the enum", defectOf({severity: "huge"}), /defect for beat b1/],
    ["short problem", defectOf({problem: "bad"}), /defect for beat b1/],
    ["another beat", defectOf({beatId: "b9"}), /different beat/],
    ["another chapter", defectOf({chapterId: "chapter-nine"}), /different chapter/],
    ["timestamp outside the sampled segment", defectOf({timestamp: 9}), /outside the sampled segment/],
    ["constraint of the wrong type", defectOf({replacementConstraints: {excludeCandidateIds: "cand"}}), /defect for beat b1/],
  ]) {
    const errors = errorsOf(reviewWith({defect}));
    assert.ok(errors.some(message => pattern.test(message)), `${label}: ${errors.join(" | ")}`);
    assert.ok(!errors.includes("final watch-through failed for beat b1"), `${label}: a malformed defect invalidates the row instead of being half-trusted`);
  }
  assert.ok(errorsOf(reviewWith({verdict: "PASS", defect: defectOf()})).some(message => /only valid on a FAIL verdict/.test(message)));
  assert.deepEqual(errorsOf(reviewWith({verdict: "PASS"})), []);
  assert.deepEqual(validateCriticDefect(undefined), []);
});

test("the defect map honours the critic's cause, severity, constraints and moment, and falls back without it", () => {
  const withDefect = defectMapFromWatchthrough({sheet, review: reviewWith({defect: defectOf({severity: "critical"})})}).at(0);
  assert.deepEqual([withDefect.cause, withDefect.severity, withDefect.timestamp, withDefect.timestampEnd, withDefect.beatId, withDefect.chapterId], ["retrieval", "critical", 1.2, 2, "b1", "chapter-one"]);
  assert.deepEqual(withDefect.replacementConstraints.excludeCandidateIds, ["cand-b1"]);
  assert.deepEqual(withDefect.currentCandidateIds, ["cand-b1"]);
  const heuristic = defectMapFromWatchthrough({sheet, review: reviewWith({defect: undefined, match: false})}).at(0);
  assert.deepEqual([heuristic.cause, heuristic.recommendedAction, heuristic.timestamp, heuristic.severity], ["retrieval", "re-search", 0, "major"], "no defect object: the existing heuristic and segment start");
  assert.throws(() => defectMapFromWatchthrough({sheet, review: reviewWith({defect: defectOf({cause: "weather"})})}), /malformed/);
});

test("the P12 transport forwards the defect contract to the sample observer and rejects a malformed defect", async () => {
  const context = {root, stageId: "P12", episode, runId: `run-v1-${hash("run")}`, policy: {}};
  const seen = [];
  const observer = defect => async request => { seen.push(request); return {review: {verdicts: [{beat: "b1", verdict: "FAIL", ...(defect === undefined ? {} : {defect})}]}}; };
  const request = {scope: "P12_FINAL_WATCHTHROUGH", episodeId: episode, runId: context.runId, packets: [{sampleId: "b1"}]};
  const ok = await createPActualMediaReviewTransport({context, routeClients: {}, services: {finalWatchthroughReviewTransport: observer(defectOf())}})(request);
  assert.equal(ok.review.verdicts[0].defect.cause, "retrieval");
  assert.equal(seen[0].defectContract.schema, CRITIC_DEFECT_SCHEMA, "the observer is told what shape the optional defect must have");
  await createPActualMediaReviewTransport({context, routeClients: {}, services: {finalWatchthroughReviewTransport: observer(undefined)}})(request);
  await assert.rejects(createPActualMediaReviewTransport({context, routeClients: {}, services: {finalWatchthroughReviewTransport: observer(defectOf({cause: "weather"}))}})(request), error => error.code === "QA_BLOCK" && /defect object is malformed/.test(error.message));
  await assert.rejects(createPActualMediaReviewTransport({context, routeClients: {}, services: {}})(request), error => error.code === "CAPABILITY_UNAVAILABLE");
});

// ---------------------------------------------------------------- P05 judge must-avoid (item 3)
const bytes = Buffer.from("fixture image bytes"), sourceHash = hash(bytes), runId = `run-v1-${hash("w515")}`;
const file = path.join(root, "videos", episode, "_work", runId, "image.jpg");
fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes);
const candidate = {schemaVersion: "2.0.0", candidateId: "visual-candidate", providerId: "fixture", providerItemId: "image", mediaType: "image", sourceUrl: "https://fixture.invalid/image", directUrl: "https://fixture.invalid/image.jpg", thumbnailUrl: null, rights: {status: "KNOWN", license: "cc-by", statement: "Fixture attribution", evidenceUri: "https://fixture.invalid/rights"}, technical: {mimeType: "image/jpeg", codec: null, bytes: bytes.length, width: 640, height: 480, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null}, relevance: {queryTerms: ["workers"], matchedTerms: ["workers"], coverage: 1, score: 90, warning: false}, contentHash: sourceHash, requestHash: hash("request"), fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "VALUE", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "VALUE", width: "VALUE", height: "VALUE", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "VALUE"}, provenance: {contractHash: hash("contract"), requestHash: hash("request"), rawRecordHash: hash("raw"), queryVariantId: "q", retrievedAt: "2026-10-12T00:00:00.000Z"}, transferRecipe: {providerId: "fixture", providerItemId: "image", recordUri: "https://fixture.invalid/image", adapterHash: hash("adapter"), contractHash: hash("contract"), sourceKind: "image", renditionPolicy: "provider-default", providerMetadata: {}}};
const plan = {visualRole: "process", idealShot: "Construction workers on a dam site", subject: "construction workers", place: "dam site", era: null, mustShow: ["workers at a dam"], mustAvoid: ["office workers"]};
const requirement = {opportunityId: "dam-workers", purpose: "Show workers building a dam", candidateTreatmentIds: ["still-motion"], visualPlan: plan};
const capabilitySnapshot = {schemaVersion: "CapabilitySnapshotV1", registryHash: hash("registry"), treatments: [{id: "still-motion", status: "qualified", requiredDataKinds: []}]};
const probe = {status: "PASS", measured: {fileSha256: sourceHash, mimeType: "image/jpeg", bytes: bytes.length, width: 640, height: 480}, evidenceRef: {sha256: sourceHash, source: "fixture"}};

async function judge(req, response) {
  let sent;
  const context = {root, episode, runId, stageId: "P05", services: {extractP05VisualFrame: () => Buffer.from("jpeg"), p05VisualJudgeTransport: async input => { sent = input; return {text: JSON.stringify(response), authoredBy: {model: "gemma-4-26b-a4b-it"}, requestId: "vision-w515"}; }}};
  const assessment = await createProductionMediaServices({context}).p05VisualJudge({candidate, requirement: req, file, mediaKind: "image"});
  return {assessment, shot: JSON.parse(sent.userText).shot, instruction: JSON.parse(sent.userText).instruction};
}

test("the P05 judge always forbids a persistent watermark, exactly once, and tells the model how to report it", async () => {
  const clean = {verdict: "MATCH", score: 90, caption: "Workers on a dam", shotScale: "wide", violated: []};
  const withPlan = await judge(requirement, clean);
  assert.deepEqual(withPlan.shot.mustAvoid, ["office workers", WATERMARK_MUST_AVOID]);
  assert.match(withPlan.instruction, /copy the exact mustAvoid text into violated/);
  const alreadyThere = await judge({...requirement, visualPlan: {...plan, mustAvoid: [WATERMARK_MUST_AVOID]}}, clean);
  assert.deepEqual(alreadyThere.shot.mustAvoid, [WATERMARK_MUST_AVOID], "added exactly once");
  const noExclusions = await judge({...requirement, visualPlan: {...plan, mustAvoid: undefined}}, clean);
  assert.deepEqual(noExclusions.shot.mustAvoid, [WATERMARK_MUST_AVOID]);
  const noPlan = await judge({opportunityId: "x", purpose: "p", context: "c"}, clean);
  assert.deepEqual(noPlan.shot.mustAvoid, [WATERMARK_MUST_AVOID]);
  assert.equal(withPlan.assessment.verdict, "MATCH");
});

test("a visible watermark reported as violated rejects the pair through the existing visual-context-mismatch path", async () => {
  const caught = await judge(requirement, {verdict: "MISMATCH", score: 8, caption: "Workers on a dam with a news network logo burned into the corner", shotScale: "wide", violated: [WATERMARK_MUST_AVOID]});
  assert.equal(caught.assessment.verdict, "MISMATCH");
  assert.deepEqual(caught.assessment.violated, [WATERMARK_MUST_AVOID]);
  const context = {root, episode, runId, stageId: "P05", policy: {relevanceRubric: {minimumScore: 60, minimumCoverage: 0.5}}, services: {
    materializeCandidate: async () => ({file, probe, rightsReceiptHash: hash("rights"), recipeHash: hash("recipe")}),
    p05Relevance: async () => ({status: "VALUE", value: {queryTerms: ["workers"], matchedTerms: ["workers"], coverage: 1, score: 90, warning: false}, routeVersion: "fixture/luna", authoredBy: {model: "gpt-6-luna"}}),
    p05VisualJudge: async () => caught.assessment}};
  const result = await adaptS13S15CandidateChecks({context, candidate, requirement, capabilitySnapshot});
  assert.equal(result.check.decision, "REJECT");
  assert.equal(result.check.checks.find(row => row.type === "relevance").reason, "visual-context-mismatch");
  // The P05 path records violations by exact exclusion text in VisualAssessmentV1.violated; the S-era per-exclusion mustAvoidEvidence rows belong to
  // review.mjs (legacy S15) and have no counterpart in the P pipeline, so nothing further is required of the judge response.
  assert.equal("mustAvoidEvidence" in caught.assessment, false);
});
