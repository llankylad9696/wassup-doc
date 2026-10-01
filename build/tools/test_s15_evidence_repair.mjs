import assert from "node:assert/strict";
import fs from "node:fs";
import {buildS15VerifierRepairWorkOrder, classifyS15SelectedWinner, recoverS15WinnerProviderFree} from "./lib/s15_evidence_repair.mjs";

const hash = char => String(char).repeat(64);
const fixtureEpisode = "fixture-episode";
const imageCandidate = id => ({id, mediaType: "image", provider: "pexels", providerId: id, license: "pexels-license", rawRights: "pexels-license", reviewEvidence: {artifactSha256: hash("a")}});
const baseSelection = id => ({pick: id, contextFit: {fit: true, subjectEvidence: "mission control consoles and operators are visible", placeTypeEvidence: "a spaceflight operations control room interior", eraEvidence: "period-appropriate consoles and equipment for the beat", activityEvidence: "operators monitoring telemetry at their stations"}, scorecard: {semantic: 10, tone: 10, audienceFit: 10, editability: 10, quality: 10}, reason: "A clearly visible mission control image supports the exact beat requirements.", verifiedContent: "A clearly visible mission control image with no fabricated readouts.", mustShowEvidence: [{requirement: "mission control context", evidence: "Mission control context is plainly visible in the frame."}], mustAvoidEvidence: [{exclusion: "fabricated instrument readings", verifiedAbsent: false, evidence: "The selected checkpoint did not record this absence."}], rightsVerdict: "pexels-license", rightsEvidence: "Pexels license recorded on the candidate source.", rejected: []});
const imageItem = {mediaType: "image", mustShow: ["mission control context"], mustAvoid: ["fabricated instrument readings"], candidates: [], actionRequirement: {mode: "none"}};
const imageCandidateRow = imageCandidate("image-winner"); imageItem.candidates = [imageCandidateRow];
const imageVerdict = {id: imageCandidateRow.id, contentHash: hash("a"), weighted: 95, passesFloor: true, passesTolerance: true, selection: baseSelection(imageCandidateRow.id)};

const missingAbsence = classifyS15SelectedWinner({allocationId: "image-absence", candidate: imageCandidateRow, item: imageItem, verdict: imageVerdict, selectionOverride: imageVerdict.selection, artifactHash: hash("a"), reviewedCount: 1, unit: {reviewContract: "s15-image-semantic-v1", capability: "image-semantic", modality: "image"}});
assert.equal(missingAbsence.canonicalEvidenceComplete, false);
assert.equal(missingAbsence.rawInferenceExists, false, "selection prose is not raw provider evidence");
assert.equal(missingAbsence.classification, "VERIFIED_ABSENCE_MISSING");
assert.equal(missingAbsence.requiresFreshInference, true);
assert.equal(missingAbsence.providerFreeRecovery, false);

// A durable structured raw response can repair the dropped field provider-free, but only when it
// contains the exact exclusion and a substantive positive absence claim. No prose inference is
// accepted and the repaired selection is rechecked against the same verifier contract.
const rawAbsence = {mustAvoidEvidence: [{exclusion: "fabricated instrument readings", verifiedAbsent: true, evidence: "No fabricated instrument readings are visible anywhere in the supplied frame."}], rawResponseHash: hash("r")};
const recoverable = classifyS15SelectedWinner({allocationId: "image-absence", candidate: imageCandidateRow, item: imageItem, verdict: imageVerdict, selectionOverride: imageVerdict.selection, artifactHash: hash("a"), reviewedCount: 1, rawInference: rawAbsence, unit: {reviewContract: "s15-image-semantic-v1", capability: "image-semantic", modality: "image"}});
assert.equal(recoverable.rawInferenceExists, true);
assert.equal(recoverable.providerFreeRecovery, true);
assert.equal(recoverable.requiresFreshInference, false);
assert.equal(recoverable.classification, "NORMALIZER_DROPPED_REQUIRED_FIELD");
const repaired = recoverS15WinnerProviderFree({classification: recoverable, candidate: imageCandidateRow, item: imageItem, verdict: imageVerdict, selectionOverride: imageVerdict.selection, artifactHash: hash("a"), reviewedCount: 1, rawInference: rawAbsence});
assert.equal(repaired.ok, true);
assert.equal(repaired.selection.mustAvoidEvidence[0].verifiedAbsent, true);

// Temporal missing-window failures remain a true inference gap when neither a raw action window
// nor explicit timestamp/frame reducer input is durable. A source video and a descriptive note do
// not authorize inventing timestamps.
const video = {...imageCandidate("temporal-winner"), id: "temporal-winner", mediaType: "video", duration: 12};
const videoItem = {...imageItem, mediaType: "video", candidates: [video], actionRequirement: {mode: "required"}};
const videoSelection = {...baseSelection(video.id), mustAvoidEvidence: [{exclusion: "fabricated instrument readings", verifiedAbsent: true, evidence: "No fabricated instrument readings are visible anywhere in the supplied frame."}], hasCameraMotion: true, authoredBy: {provider: "gemini", model: "gemini-3.5-flash-lite", adapterContractVersion: "s15-image-semantic-v1"}, authoritativeAuthoredBy: {provider: "gemini", model: "gemini-3.1-flash-live-preview", actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.1-flash-live-preview", adapterContractVersion: "gemini-live-temporal-review-v1", providerProjectKeyBucket: "bucket:temporal", qualificationFingerprint: "live-fixture"}};
const videoVerdict = {id: video.id, contentHash: hash("a"), weighted: 95, passesFloor: true, passesTolerance: true, selection: videoSelection};
const temporalGap = classifyS15SelectedWinner({allocationId: "temporal-gap", candidate: video, item: videoItem, verdict: videoVerdict, selectionOverride: videoSelection, artifactHash: hash("a"), reviewedCount: 1, unit: {reviewContract: "s15-temporal-fallback-v1", capability: "temporal-video-review", modality: "video"}});
assert.equal(temporalGap.classification, "TEMPORAL_ACTION_WINDOW_MISSING");
assert.equal(temporalGap.requiresFreshInference, true);
assert.equal(temporalGap.providerFreeRecovery, false);
assert.equal(temporalGap.binding.provider, "gemini", "selected-winner repair binds the authoritative temporal provider");
assert.equal(temporalGap.binding.model, "gemini-3.1-flash-live-preview", "selected-winner repair does not mistake the scorecard companion for the temporal author");

const units = [...Array(6)].map((_, i) => ({...missingAbsence, allocationId: `absence-${i}`, candidateId: `image-${i}`, unit: {reviewContract: "s15-image-semantic-v1", capability: "image-semantic", modality: "image"}}));
units.push(...[...Array(2)].map((_, i) => ({...temporalGap, allocationId: `temporal-${i}`, candidateId: `temporal-${i}`, unit: {reviewContract: "s15-temporal-fallback-v1", capability: "temporal-video-review", modality: "video"}})));
const plan = buildS15VerifierRepairWorkOrder({episode: fixtureEpisode, batchHash: hash("b"), recoveryId: "S15R-eight", frontierDigest: hash("f"), generatedAt: "fixture", units});
assert.equal(plan.kind, "s15-verifier-selected-winner-repair");
assert.equal(plan.count, 8, "repair producer remains bounded to the explicit selected-winner set");
assert.equal(plan.adaptiveWidening, false);
assert.equal(plan.units.filter(row => row.capability === "image-semantic").length, 6);
assert.equal(plan.units.filter(row => row.capability === "temporal-video-review").length, 2);
assert.equal(plan.units.some(row => row.classification === "RAW_OBSERVATION_INCOMPLETE"), false, "classification records the concrete verifier defect while rawInferenceExists remains explicit");

// The executor consumes only this generated eight-unit plan.  Source-level guards protect the
// boundary against a future refactor that accidentally merges the 44-unit frontier or the full
// 1,060-pair expansion back into verifier repair.
const reviewerSource = fs.readFileSync(new URL("./llm_review_media.mjs", import.meta.url), "utf8");
const repairProducerSource = fs.readFileSync(new URL("./emit_s15_verifier_repair_work_order.mjs", import.meta.url), "utf8");
assert.match(reviewerSource, /VERIFIER_REPAIR_ONLY_ARG/);
assert.match(reviewerSource, /!VERIFIER_REPAIR_ONLY_ARG && !TARGETED_SOURCE_REPLENISHMENT_ONLY && fs\.existsSync\(FRONTIER_REQUEST\)/);
assert.match(reviewerSource, /!VERIFIER_REPAIR_ONLY_ARG && FRONTIER_ONLY && fs\.existsSync\(path\.join\(REVIEW_DIR, "action_window_recovery\.json"\)\)/);
assert.match(reviewerSource, /exactFrontierMarker = verifierRepairPlan/);
assert.match(reviewerSource, /S15_VERIFIER_REPAIR_SUMMARY_FILE/);
assert.match(reviewerSource, /VERIFIER_REPAIR_ONLY_ARG \? S15_VERIFIER_REPAIR_SUMMARY_FILE/);
assert.match(reviewerSource, /const exactMediaRoute = Boolean\(input\?\.routeProvenance\?\.dispatchSeal\)/);
for (const retiredMediaToken of [
  ["media-review-", ["q", "wen"].join("")].join(""),
  ["Q", "WEN", "_MEDIA_ENABLED"].join(""),
  ["ALI", "BABA", "_MAX_INLINE_MEDIA_BYTES"].join(""),
]) assert(!reviewerSource.includes(retiredMediaToken), `retired media route remains in reviewer: ${retiredMediaToken}`);
assert.match(reviewerSource, /const includeGeminiLane = Boolean\(FREE_GEMINI_MEDIA_FALLBACK/);
assert.match(reviewerSource, /exact S15 route has no eligible adapter lane; refusing optional-provider substitution/);
assert.match(repairProducerSource, /TEMPORAL_ACTION_WINDOW_MISSING/);
assert.match(repairProducerSource, /capability: "temporal-video-review"/);
assert.match(repairProducerSource, /reviewContract: "s15-temporal-fallback-v1"/);
console.log("test_s15_evidence_repair: PASS");
