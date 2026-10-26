#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
// W629 (F22): the treatment semantic reviewer. No network: the LLM adapter (runTask) is faked.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {buildGeminiRequestBody} from "./lib/llm_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {
  CALIBRATION_THRESHOLDS, CALIBRATION_PUBLISH_INPUT_KIND, SEMANTIC_REVIEW_TASK, SEMANTIC_TIEBREAK_TASK, TREATMENT_QA_REQUEST_FORMAT_VERSION,
  assertReviewerCalibrated, buildCalibrationReceipt, buildTreatmentQaRequest, buildTreatmentRenderIdentity, decideTreatmentReview,
  evaluateCalibration, parseTreatmentQaAnswer, readSemanticReviewRouting, readStoredVerdict, reviewTreatmentContactSheet, reviewTreatmentFrames,
  reviewerFingerprint, validateCalibrationReceipt, validateSemanticReviewRoutes,
} from "./lib/treatment_qa_review.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const realRoot = path.resolve(here, "../..");
const episode = FIXTURE_RANGE_LABEL.split("-").at(-1);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const { routing: realRouting } = readSemanticReviewRouting(realRoot);
const routes = validateSemanticReviewRoutes(realRouting);
assert.equal(routes.ok, true, routes.errors.join("; "));
const REVIEW_MODEL = routes.review.model, TIEBREAK_MODEL = routes.tiebreak.model;

// --- semantic-reviewer-pinned-no-fallback: the shipped config is one model, no fallback, thinking high, and a drift fails closed.
assert.equal(REVIEW_MODEL, "gemini-3.5-flash-lite", "semantic-reviewer-pinned-no-fallback: the first-pass reviewer is gemini-3.5-flash-lite");
assert.equal(TIEBREAK_MODEL, "claude-haiku-5-5", "semantic-tiebreak-haiku: Claude Haiku (an independent model family) breaks a Gemini split");
assert.equal(routes.tiebreak.provider, "claude-local", "the Haiku tie-break runs on the logged-in desktop account (bridge)");
assert.deepEqual(routes.review.fallbackModels, [], "semantic-reviewer-pinned-no-fallback: no fallback chain");
assert.equal(routes.review.allowModelFallback, false);
assert.equal(routes.review.googleRequestFormat.thinkingLevel, "high");
assert.equal(routes.review.googleRequestFormat.mediaResolution, "MEDIA_RESOLUTION_HIGH");
for (const [name, mutate] of Object.entries({
  "a fallback chain": r => { r.tasks[SEMANTIC_REVIEW_TASK].fallbackModels = ["gemini-3.1-flash-lite"]; },
  "allowModelFallback true": r => { r.tasks[SEMANTIC_REVIEW_TASK].allowModelFallback = true; },
  "thinking low": r => { r.tasks[SEMANTIC_REVIEW_TASK].googleRequestFormat.thinkingLevel = "low"; },
  "a same-model tie-break": r => { r.tasks[SEMANTIC_TIEBREAK_TASK].model = r.tasks[SEMANTIC_REVIEW_TASK].model; },
  "a missing tie-break": r => { delete r.tasks[SEMANTIC_TIEBREAK_TASK]; },
  "mayAccept true": r => { r.tasks[SEMANTIC_REVIEW_TASK].mayAccept = true; },
})) {
  const copy = structuredClone(realRouting);
  mutate(copy);
  assert.equal(validateSemanticReviewRoutes(copy).ok, false, `${name} must be rejected`);
  assert.throws(() => reviewerFingerprint(copy), /semantic review routes are invalid/, `${name}: no fingerprint for an invalid route`);
}

// --- fixtures
const profile = {checks: ["The label is complete and legible.", "The bar is anchored to its value."], completenessFrame: "final", legibilityFrames: ["final"]};
const root = makeTestTempDir("w629-review-");
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(realRoot, "build", "config", "llm_routing.json"), path.join(root, "build", "config", "llm_routing.json"));
const framesDir = path.join(root, "frames");
fs.mkdirSync(framesDir);
const frames = ["10", "50", "90"].map(n => { const file = path.join(framesDir, `t-${n}.png`); fs.writeFileSync(file, Buffer.concat([PNG, Buffer.from(`pad${n}`)])); return {label: `${n}%`, file, timeSec: Number(n) / 10}; });
const renderIdentity = buildTreatmentRenderIdentity({root, rendererSourceSha256: "a".repeat(64), params: {label: "Capacity"}, fixturePayload: {rows: 2}, sampleTimesSec: [0.6, 3, 5.4], hyperframesVersion: HYPERFRAMES_VERSION, engineTreeSha256: "b".repeat(64)});
const answerFor = (verdict, {observation = "The label reads Capacity in full and the bar reaches its value mark."} = {}) => JSON.stringify({
  checks: profile.checks.map((_, index) => ({checkId: `check-${index + 1}`, observation, pass: verdict === "PASS" || index > 0})),
  verdict,
});

function fakeModel(script) {
  const calls = [];
  const runTask = async (_root, task, input) => {
    calls.push({task, input});
    const step = typeof script === "function" ? script({task, index: calls.length - 1, input}) : script[Math.min(calls.length - 1, script.length - 1)];
    if (step.raw) return step.raw;
    const model = step.model || (task === SEMANTIC_TIEBREAK_TASK ? TIEBREAK_MODEL : REVIEW_MODEL);
    return {text: answerFor(step.verdict), authoredBy: {provider: "gemini", model, requestId: `req-${calls.length}`}, usage: {promptTokens: 100, completionTokens: 40}, routeProvenance: {actualResolvedModel: model}};
  };
  return {runTask, calls};
}
const review = (overrides = {}) => reviewTreatmentFrames({root, episode, treatmentId: "bar-test", qaProfile: "fixture-profile", profile, qaProfileSha256: "c".repeat(64), frames, deterministicSummary: "PASS: deterministic gate found no errors.", renderIdentity, sleep: async () => {}, ...overrides});

try {
  // --- request: Google recommended format - system instruction, label then own full-resolution frame, instruction after media.
  const request = buildTreatmentQaRequest({treatmentId: "bar-test", qaProfile: "fixture-profile", profile, frames: frames.map(f => ({...f, mimeType: "image/png", bytes: PNG})), deterministicSummary: "PASS"});
  assert.match(request.systemText, /check-1: The label is complete and legible\./);
  assert.match(request.systemText, /check-2: The bar is anchored to its value\./);
  assert.deepEqual(request.media.map(item => item.label), ["10% of the move", "50% of the move", "90% of the move"], "one text label per sample");
  assert.equal(request.media.length, 3, "one image per sample, not a strip");
  const body = buildGeminiRequestBody({models: [REVIEW_MODEL], userText: request.userText, media: request.media, systemText: request.systemText, googleRequestFormat: routes.review.googleRequestFormat, jsonMode: true, maxTokens: routes.review.maxTokens, responseJsonSchema: request.responseJsonSchema});
  assert.deepEqual(body.contents[0].parts.map(part => part.text ? "text" : "image"), ["text", "image", "text", "image", "text", "image", "text"], "label, frame, label, frame, label, frame, then the instruction");
  assert.equal(body.contents[0].parts[1].media_resolution.level, "MEDIA_RESOLUTION_HIGH");
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "high");
  assert.deepEqual(body.generationConfig.responseJsonSchema.properties.checks.items.properties.checkId.enum, ["check-1", "check-2"]);
  assert.deepEqual(body.generationConfig.responseJsonSchema.properties.checks.items.required, ["checkId", "observation", "pass"], "every check carries an observation and pass");

  // --- answer parsing: observation required, verdict derived from the checks and must agree.
  assert.equal(parseTreatmentQaAnswer(answerFor("PASS"), profile).verdict, "PASS");
  assert.equal(parseTreatmentQaAnswer(answerFor("FAIL"), profile).verdict, "FAIL");
  assert.equal(parseTreatmentQaAnswer(JSON.stringify({checks: [], verdict: "PASS"}), profile).ok, false);
  assert.equal(parseTreatmentQaAnswer(JSON.stringify({checks: profile.checks.map((_, i) => ({checkId: `check-${i + 1}`, observation: "", pass: true})), verdict: "PASS"}), profile).ok, false, "an empty observation is not a review");
  assert.equal(parseTreatmentQaAnswer(JSON.stringify({checks: profile.checks.map((_, i) => ({checkId: `check-${i + 1}`, observation: "Looks fine in the frames.", pass: i === 0})), verdict: "PASS"}), profile).ok, false, "PASS with a failed check is contradictory");
  assert.equal(parseTreatmentQaAnswer("not json", profile).errorClass, "invalid-json");

  // --- decision rule (pure)
  const votes = (...verdicts) => verdicts.map(verdict => ({verdict}));
  assert.equal(decideTreatmentReview({votes: votes("PASS", "PASS", "PASS")}).outcome, "PASS");
  assert.equal(decideTreatmentReview({votes: votes("FAIL", "FAIL", "FAIL")}).outcome, "FAIL");
  assert.equal(decideTreatmentReview({votes: votes("PASS", "PASS", "FAIL")}).needsTiebreak, true);
  assert.equal(decideTreatmentReview({votes: votes("PASS", "PASS", "FAIL"), tiebreakVerdict: "PASS"}).outcome, "PASS");
  assert.equal(decideTreatmentReview({votes: votes("PASS", "PASS", "FAIL"), tiebreakVerdict: "FAIL"}).outcome, "UNSURE", "semantic-split-votes-never-pass: a tie-break against the majority is UNSURE");
  assert.equal(decideTreatmentReview({votes: votes("FAIL", "FAIL", "PASS"), tiebreakVerdict: "PASS"}).outcome, "UNSURE");
  assert.equal(decideTreatmentReview({votes: votes("FAIL", "FAIL", "PASS"), tiebreakVerdict: "FAIL"}).outcome, "FAIL");

  // --- 3/3 PASS -> PASS, three first-pass calls only, cached by render identity (semantic-review-cache-by-render-identity).
  const unanimous = fakeModel([{verdict: "PASS"}]);
  const first = await review({runTask: unanimous.runTask});
  assert.equal(first.verdict, "PASS");
  assert.equal(first.passed, true);
  assert.equal(first.cacheHit, false);
  assert.equal(unanimous.calls.length, 3, "three independent first-pass votes");
  assert.ok(unanimous.calls.every(call => call.task === SEMANTIC_REVIEW_TASK && call.input.media.length === 3 && call.input.disableCache === true));
  assert.ok(first.votes.every(vote => vote.model === REVIEW_MODEL && vote.verdict === "PASS"));
  assert.deepEqual(first.reviewerFingerprint, reviewerFingerprint(realRouting));
  assert.equal(first.authoredBy.provider, "gemini");
  assert.equal(first.authoredBy.model, REVIEW_MODEL);
  assert.ok(readStoredVerdict(root, first.reviewInputSha256), "the verdict is stored under the render identity");
  const reuse = fakeModel([{verdict: "FAIL"}]);
  const second = await review({runTask: reuse.runTask});
  assert.equal(second.cacheHit, true, "semantic-review-cache-by-render-identity: the same render identity reuses the stored verdict");
  assert.equal(reuse.calls.length, 0, "semantic-review-cache-by-render-identity: no model call on a cache hit");
  assert.equal(second.verdict, "PASS");
  // Re-rendered frame bytes (a different JPEG/PNG) do NOT change the identity; the render inputs do.
  const rerenderedDir = path.join(root, "rerendered");
  fs.mkdirSync(rerenderedDir);
  const rerendered = frames.map(f => { const file = path.join(rerenderedDir, path.basename(f.file)); fs.writeFileSync(file, Buffer.concat([PNG, Buffer.from(`different bytes ${f.label}`)])); return {...f, file}; });
  const afterRerender = await review({runTask: reuse.runTask, frames: rerendered});
  assert.equal(afterRerender.cacheHit, true, "byte-different frames of the same render identity still hit the cache");
  assert.equal(reuse.calls.length, 0);
  const changedParams = await review({runTask: reuse.runTask, renderIdentity: {...renderIdentity, params: {label: "Other"}}});
  assert.equal(changedParams.cacheHit, false, "changed treatment params are a new identity");
  assert.equal(reuse.calls.length, 3);
  assert.notEqual(changedParams.reviewInputSha256, first.reviewInputSha256);
  const noCache = fakeModel([{verdict: "PASS"}]);
  await review({runTask: noCache.runTask, useCache: false});
  assert.equal(noCache.calls.length, 3, "calibration can bypass the store");

  // --- 3/3 FAIL -> FAIL (cached separately).
  const failing = fakeModel([{verdict: "FAIL"}]);
  const failed = await review({runTask: failing.runTask, renderIdentity: {...renderIdentity, params: {label: "Failing"}}});
  assert.equal(failed.verdict, "FAIL");
  assert.equal(failed.passed, false);
  assert.match(failed.note, /check-1/);

  // --- split: tie-break by the reserved model; a tie-break against the majority never passes.
  const agree = fakeModel(({task, index}) => task === SEMANTIC_TIEBREAK_TASK ? {verdict: "PASS"} : {verdict: index === 2 ? "FAIL" : "PASS"});
  const resolved = await review({runTask: agree.runTask, renderIdentity: {...renderIdentity, params: {label: "Split agree"}}});
  assert.equal(agree.calls.filter(call => call.task === SEMANTIC_TIEBREAK_TASK).length, 1, "exactly one tie-break call");
  const tiebreakInput = agree.calls.find(call => call.task === SEMANTIC_TIEBREAK_TASK).input;
  assert.equal(tiebreakInput.imageAttachments.length, 3, "the Haiku tie-break gets the same three frames as attachments");
  assert(tiebreakInput.imageAttachments.every(item => item.path && /^[a-f0-9]{64}$/.test(item.sha256) && item.width > 0 && item.height > 0), "attachments carry path, sha256 and size");
  assert.match(tiebreakInput.userText, /in order: 10% of the move, 50% of the move, 90% of the move/, "frame labels reach Claude in text");
  assert.equal(tiebreakInput.media, undefined, "no Gemini media payload goes to Claude");
  assert.equal(resolved.verdict, "PASS");
  assert.equal(resolved.unanimous, false);
  assert.equal(resolved.tiebreak.model, TIEBREAK_MODEL);
  const against = fakeModel(({task, index}) => task === SEMANTIC_TIEBREAK_TASK ? {verdict: "FAIL"} : {verdict: index === 2 ? "FAIL" : "PASS"});
  const unsure = await review({runTask: against.runTask, renderIdentity: {...renderIdentity, params: {label: "Split against"}}});
  assert.equal(unsure.passed, false, "semantic-split-votes-never-pass: a split that the tie-break does not confirm never passes");
  assert.equal(unsure.outcome, "UNSURE");
  assert.equal(unsure.verdict, "BLOCKED", "UNSURE publishes as a non-PASS row");
  assert.equal(unsure.directorAdjudication, true);
  assert.equal(unsure.errorClass, "split-vote-unsure");
  const noTiebreak = fakeModel(({task, index}) => task === SEMANTIC_TIEBREAK_TASK ? {raw: {fallback: true, available: false, errorClass: "rate-limit", reason: "no capacity"}} : {verdict: index === 2 ? "FAIL" : "PASS"});
  const blockedSplit = await review({runTask: noTiebreak.runTask, renderIdentity: {...renderIdentity, params: {label: "Split no tiebreak"}}});
  assert.equal(blockedSplit.passed, false, "semantic-split-votes-never-pass: an unavailable tie-break never passes");
  assert.equal(blockedSplit.errorClass, "tiebreak-unavailable");
  assert.equal(readStoredVerdict(root, blockedSplit.reviewInputSha256), null, "an unavailable tie-break stores nothing");

  // --- a vote answered by any other model is INVALID; an unavailable pinned model blocks (never a substitute, never a PASS).
  const substitute = fakeModel(() => ({verdict: "PASS", model: "gemma-4-26b-a4b-it"}));
  const mismatched = await review({runTask: substitute.runTask, renderIdentity: {...renderIdentity, params: {label: "Mismatch"}}});
  assert.equal(mismatched.passed, false, "semantic-reviewer-pinned-no-fallback: a substituted model can never produce a PASS");
  assert.equal(mismatched.errorClass, "review-unavailable");
  assert.ok(mismatched.votes.every(vote => vote.errorClass === "route-model-mismatch" && vote.verdict === "INVALID"));
  assert.equal(readStoredVerdict(root, mismatched.reviewInputSha256), null);
  const unknownModel = fakeModel(() => ({raw: {text: answerFor("PASS")}}));
  const noIdentity = await review({runTask: unknownModel.runTask, renderIdentity: {...renderIdentity, params: {label: "Unknown model"}}});
  assert.equal(noIdentity.passed, false, "an answer with no model identity cannot pass");
  assert.equal(noIdentity.votes[0].errorClass, "route-model-mismatch");
  let naps = 0;
  const down = fakeModel(() => ({raw: {fallback: true, available: false, errorClass: "provider-unavailable", reason: "503"}}));
  const unavailable = await review({runTask: down.runTask, renderIdentity: {...renderIdentity, params: {label: "Down"}}, sleep: async () => { naps += 1; }});
  assert.equal(unavailable.verdict, "BLOCKED");
  assert.equal(unavailable.errorClass, "review-unavailable");
  assert.equal(unavailable.passed, false);
  assert.ok(naps > 0 && down.calls.length <= 3 * 6, "unavailability is retried with backoff, boundedly");
  // A malformed answer is replaced, bounded; persistent garbage is insufficient-valid-votes.
  const garbage = fakeModel(() => ({raw: {text: "not json", authoredBy: {model: REVIEW_MODEL}}}));
  const garbled = await review({runTask: garbage.runTask, renderIdentity: {...renderIdentity, params: {label: "Garbage"}}});
  assert.equal(garbled.errorClass, "insufficient-valid-votes");
  assert.equal(garbage.calls.length, 3 + 2, "two replacement votes at most");
  const flaky = fakeModel(({index}) => index === 0 ? {raw: {text: "{}", authoredBy: {model: REVIEW_MODEL}}} : {verdict: "PASS"});
  const recovered = await review({runTask: flaky.runTask, renderIdentity: {...renderIdentity, params: {label: "Flaky"}}});
  assert.equal(recovered.verdict, "PASS", "a malformed vote is replaced by a fresh vote");
  assert.equal(flaky.calls.length, 4);

  // --- evidence and input guards
  const noFrames = await review({runTask: fakeModel([{verdict: "PASS"}]).runTask, frames: []});
  assert.equal(noFrames.errorClass, "review-frames-missing");
  const noIdentity2 = await review({runTask: fakeModel([{verdict: "PASS"}]).runTask, renderIdentity: {params: {}}});
  assert.equal(noIdentity2.errorClass, "render-identity-incomplete");
  assert.equal(noIdentity2.passed, false);
  assert.throws(() => buildTreatmentRenderIdentity({root, rendererModule: "build/treatments/does-not-exist.mjs#render", params: {}, sampleTimesSec: [1], hyperframesVersion: "x", engineTreeSha256: "a".repeat(64)}), /renderer source is missing/);

  // --- deterministic gate first (treatment-deterministic-check-gate): the reviewer never overrides a deterministic FAIL.
  const sheet = path.join(root, "sheet.jpg");
  fs.writeFileSync(sheet, Buffer.from("contact sheet evidence"));
  const sheetSha = digest(fs.readFileSync(sheet));
  const spy = fakeModel([{verdict: "PASS"}]);
  const common = {runTask: spy.runTask, root, episode, treatmentId: "bar-test", qaProfile: "fixture-profile", profile, qaProfileSha256: "c".repeat(64), frames, renderIdentity: {...renderIdentity, params: {label: "Deterministic"}}, contactSheetFile: sheet, contactSheetSha256: sheetSha, sleep: async () => {}};
  const detFail = await reviewTreatmentContactSheet({...common, deterministic: {passed: false, summary: "FAIL: 1 deterministic finding(s): probe probe_duplicate_disclosure (#x @3s)", identitySha256: "d".repeat(64)}});
  assert.equal(detFail.verdict, "FAIL");
  assert.equal(detFail.errorClass, "deterministic-fail");
  assert.equal(spy.calls.length, 0, "treatment-deterministic-check-gate: a deterministic FAIL spends no model call and cannot be overridden");
  assert.match(detFail.note, /probe_duplicate_disclosure/);
  const detMissing = await reviewTreatmentContactSheet({...common, deterministic: undefined});
  assert.equal(detMissing.errorClass, "deterministic-gate-missing", "treatment-deterministic-check-gate: no deterministic result, no review");
  assert.equal(detMissing.passed, false);
  assert.equal(spy.calls.length, 0);
  const detPass = await reviewTreatmentContactSheet({...common, deterministic: {passed: true, summary: "PASS: no errors", identitySha256: "d".repeat(64)}});
  assert.equal(detPass.verdict, "PASS");
  assert.equal(detPass.contactSheetSha256, sheetSha, "the contact sheet hash is recorded as evidence");
  assert.equal(detPass.deterministic.passed, true);
  assert.match(spy.calls[0].input.userText, /PASS: no errors/, "deterministic findings are passed to the reviewer as context text");
  const staleSheet = await reviewTreatmentContactSheet({...common, contactSheetSha256: "0".repeat(64), deterministic: {passed: true, summary: "PASS"}});
  assert.equal(staleSheet.errorClass, "contact-sheet-hash-mismatch");
  // Changing the evidence sheet bytes does not change the review identity.
  fs.writeFileSync(sheet, Buffer.from("a different re-encoded sheet"));
  const reSheet = await reviewTreatmentContactSheet({...common, contactSheetSha256: digest(fs.readFileSync(sheet)), deterministic: {passed: true, summary: "PASS: no errors"}});
  assert.equal(reSheet.cacheHit, true, "semantic-review-cache-by-render-identity: a re-encoded contact sheet is a cache hit");
  assert.equal(reSheet.reviewInputSha256, detPass.reviewInputSha256);

  // --- calibration (semantic-reviewer-calibrated)
  const fingerprint = reviewerFingerprint(realRouting);
  assert.equal(fingerprint.requestFormatVersion, TREATMENT_QA_REQUEST_FORMAT_VERSION);
  assert.equal(fingerprint.model, REVIEW_MODEL);
  const mutated = structuredClone(realRouting);
  mutated.tasks[SEMANTIC_REVIEW_TASK].maxTokens = 40000;
  assert.notEqual(reviewerFingerprint(mutated).routeSha256, fingerprint.routeSha256, "a routing change changes the fingerprint (re-calibrate)");
  const ruleOnly = structuredClone(realRouting);
  ruleOnly.tasks[SEMANTIC_REVIEW_TASK].rule = "reworded prose";
  assert.equal(reviewerFingerprint(ruleOnly).routeSha256, fingerprint.routeSha256, "prose in the route rule does not change the fingerprint");
  const goodRows = Array.from({length: 24}, (_, i) => ({id: `i${i}`, label: i % 2 ? "PASS" : "FAIL", verdicts: Array(3).fill(i % 2 ? "PASS" : "FAIL")}));
  const setHash = "9".repeat(64);
  const good = buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: goodRows});
  assert.equal(good.passed, true);
  assert.deepEqual(validateCalibrationReceipt({receipt: good, fingerprint, setHash}), {ok: true, errors: []});
  const expectInvalid = (name, receipt, over = {}) => assert.equal(validateCalibrationReceipt({receipt, fingerprint, setHash, ...over}).ok, false, `semantic-reviewer-calibrated: ${name} must be refused`);
  expectInvalid("a changed fingerprint", good, {fingerprint: {...fingerprint, model: "gemini-other"}});
  expectInvalid("a changed set", good, {setHash: "8".repeat(64)});
  expectInvalid("a forged receipt body", {...good, setHash: "8".repeat(64)}, {setHash: "8".repeat(64)});
  expectInvalid("a missing receipt", null);
  expectInvalid("contact-sheet panel calibration", buildCalibrationReceipt({fingerprint, setHash, inputKind: "contact-sheet-panels", repeats: 3, rows: goodRows}));
  expectInvalid("a four-item set", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: goodRows.slice(0, 4)}));
  const withFalseAccept = goodRows.map((row, i) => i === 0 ? {...row, verdicts: ["PASS", "FAIL", "FAIL"]} : row);
  assert.equal(evaluateCalibration(withFalseAccept).falseAccepts, 1);
  expectInvalid("one false accept", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: withFalseAccept}));
  const manyRejects = goodRows.map((row, i) => i === 1 || i === 3 ? {...row, verdicts: ["FAIL", "FAIL", "FAIL"]} : row);
  assert.ok(evaluateCalibration(manyRejects).falseRejectRate > CALIBRATION_THRESHOLDS.maxFalseRejectRate);
  expectInvalid("a false-reject rate above ten percent", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: manyRejects}));
  const flipping = goodRows.map((row, i) => i < 3 ? {...row, verdicts: row.label === "PASS" ? ["PASS", "PASS", "UNSURE"] : ["FAIL", "FAIL", "UNSURE"]} : row);
  expectInvalid("self-agreement below ninety-five percent", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: flipping}));
  expectInvalid("a blocked run", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 3, rows: goodRows.map((row, i) => i === 0 ? {...row, verdicts: ["FAIL", "FAIL", "BLOCKED"]} : row)}));
  expectInvalid("fewer than three repeats", buildCalibrationReceipt({fingerprint, setHash, inputKind: CALIBRATION_PUBLISH_INPUT_KIND, repeats: 2, rows: goodRows.map(row => ({...row, verdicts: row.verdicts.slice(0, 2)}))}));

  // Publication guard: PASS rows need the current fingerprint AND a passing receipt for the committed set.
  const passRow = {treatmentId: "bar-test", verdict: "PASS", reviewerFingerprint: fingerprint};
  assert.deepEqual(assertReviewerCalibrated({root, semanticRows: [{treatmentId: "x", verdict: "FAIL"}]}), {checked: 0}, "no PASS rows, nothing to certify");
  assert.throws(() => assertReviewerCalibrated({root, semanticRows: [{treatmentId: "x", verdict: "PASS"}], receipt: good, setHash}), /not produced by the current pinned reviewer fingerprint/, "a PASS row with no fingerprint is refused");
  assert.throws(() => assertReviewerCalibrated({root, semanticRows: [{...passRow, reviewerFingerprint: {...fingerprint, model: "gemma-4-26b-a4b-it"}}], receipt: good, setHash}), /not produced by the current pinned reviewer fingerprint/, "a PASS row from another model is refused");
  assert.throws(() => assertReviewerCalibrated({root, semanticRows: [passRow]}), /no calibration receipt/, "semantic-reviewer-calibrated: no receipt, no publication");
  assert.throws(() => assertReviewerCalibrated({root, semanticRows: [passRow], receipt: good, setHash: "8".repeat(64)}), /calibration set .* changed/);
  assert.equal(assertReviewerCalibrated({root, semanticRows: [passRow], receipt: good, setHash}).checked, 1);
  const publishSource = fs.readFileSync(path.join(realRoot, "build", "tools", "publish_treatment_qualification.mjs"), "utf8");
  assert.match(publishSource, /assertReviewerCalibrated\(\{root, semanticRows:/, "semantic-reviewer-calibrated: publishTreatmentQualifications runs the calibration guard before any write");
  assert.ok(publishSource.indexOf("assertReviewerCalibrated({root, semanticRows:") < publishSource.lastIndexOf("writePublication(root, publication)"));

  console.log("test_treatment_qa_review: PASS");
} finally {
  removeTempDirSafe(root);
}
