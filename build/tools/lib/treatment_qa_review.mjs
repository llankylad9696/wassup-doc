// Treatment semantic reviewer (W629, F22).
//
// WHY THIS WAS REBUILT. On 2026-10-16 the same frames got FAIL, FAIL, PASS and eight catalog treatments flipped PASS to FAIL with
// byte-identical frames. Causes: (a) the review route had a fallback chain, so the judging model silently changed with quota;
// (b) the vote cache was keyed by contact-sheet JPEG bytes, which differ on every re-render, so every rerun was a fresh random
// vote; (c) one 1440x310 strip gave ~480 px per frame with thinking off and one holistic verdict; (d) a 2/3 majority admits a
// coin flip. This module is the semantic half only. The deterministic half (`hyperframes check` + project probes) lives in
// treatment_check_gate.mjs and its FAIL is never overridden here.
//
// WHAT IT DOES NOW (build/config/llm_routing.json `semantic-frame-review` + `semantic-frame-review-tiebreak`):
//   1. exactly one pinned model, no fallback; a vote answered by any other model is INVALID (route-model-mismatch);
//      an unavailable pinned model blocks the review (review-unavailable), never a substitute and never a PASS;
//   2. cache identity is the RENDER INPUT identity (renderer source, params, fixture payload, HyperFrames version, engine tree,
//      sample times, QA profile, prompt, model) - the contact sheet hash is evidence only; the same identity reuses the stored
//      verdict (W450 validate-once);
//   3. Google recommended request: system instruction = the QA profile prompt; per sample one text label then that frame as its
//      own full-resolution image (media_resolution HIGH), instruction after the media, structured per-check observations;
//   4. three votes: 3/3 PASS -> PASS, 3/3 FAIL -> FAIL, any split -> one tie-break by the reserved complex model; agreement with
//      the two-vote majority stands, otherwise UNSURE (not qualified, listed for director adjudication). A split never passes;
//   5. publish_treatment_qualification.mjs refuses semantic-review results whose reviewer fingerprint has no passing calibration receipt
//      (calibrate_treatment_reviewer.mjs; set/receipt helpers live here so both tools share one definition).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./fixture_episode.mjs";
import {geminiReviewRetryMaxTokens, runLlmTask} from "./llm_client.mjs";
import {qualificationInputsHash} from "./qualification_identity.mjs";

export const SEMANTIC_REVIEW_TASK = "semantic-frame-review";
export const SEMANTIC_TIEBREAK_TASK = "semantic-frame-review-tiebreak";
export const CLAUDE_TIEBREAK_PROVIDER = "claude-local";
export const CLAUDE_TIEBREAK_MODELS = new Set(["claude-haiku-5-5"]);
export const SEMANTIC_VOTE_COUNT = 3;
export const SEMANTIC_MAX_REPLACEMENT_VOTES = 2;
export const SEMANTIC_SAMPLE_LABELS = Object.freeze(["10%", "50%", "90%"]);
export const TREATMENT_QA_REQUEST_FORMAT_VERSION = "semantic-per-frame-v2";
export const TREATMENT_QA_VERDICT_STORE_DIR = "build/runtime/treatment_qa_verdicts";
export const CALIBRATION_SET_DIR = "build/fixtures/treatment_qa_calibration";
export const CALIBRATION_RECEIPT_PATH = "build/qualification/treatment_reviewer_calibration/receipt.json";
export const CALIBRATION_RECEIPT_SCHEMA = "TreatmentReviewerCalibrationReceiptV1";
export const CALIBRATION_THRESHOLDS = Object.freeze({repeats: 3, maxFalseAccepts: 0, maxFalseRejectRate: 0.1, minSelfAgreement: 0.95, minItems: 20});
// Publication accepts only a receipt measured on the production request shape: separate full-resolution frames.
export const CALIBRATION_PUBLISH_INPUT_KIND = "full-frames";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const HASH = /^[a-f0-9]{64}$/;
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const canonicalJson = value => JSON.stringify(canonical(value));
const lf = text => String(text).split("\r").join("");
const inside = (parent, child) => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

// ---------------------------------------------------------------------------------------------------------------- routes

/** Structural validation of the two semantic-review routes. The model ids come from config; the pin is "one model, no fallback". */
export function validateSemanticReviewRoutes(routing) {
  const errors = [];
  const review = routing?.tasks?.[SEMANTIC_REVIEW_TASK];
  const tiebreak = routing?.tasks?.[SEMANTIC_TIEBREAK_TASK];
  const check = (name, spec) => {
    if (!spec || typeof spec !== "object") { errors.push(`${name} route is missing`); return; }
    if (spec.provider !== "gemini") errors.push(`${name} must use the gemini provider`);
    if (typeof spec.model !== "string" || !spec.model.trim()) errors.push(`${name} must name exactly one model`);
    if (!Array.isArray(spec.fallbackModels) || spec.fallbackModels.length) errors.push(`${name} must have an empty fallbackModels list`);
    if (spec.allowModelFallback !== false) errors.push(`${name} must set allowModelFallback to false`);
    if (spec.mayAccept !== false) errors.push(`${name} must set mayAccept to false`);
    if (spec.requiresVision !== true) errors.push(`${name} must require vision`);
    const format = spec.googleRequestFormat;
    if (format?.mediaResolution !== "MEDIA_RESOLUTION_HIGH" || format?.thinkingLevel !== "high") errors.push(`${name} must use the Google request format with MEDIA_RESOLUTION_HIGH and thinking high`);
    const cap = Number(routing?.geminiModelLimits?.[spec.model]?.maxOutputTokens);
    if (!Number.isSafeInteger(spec.maxTokens) || spec.maxTokens < 1) errors.push(`${name} needs a positive integer maxTokens`);
    else if (!Number.isSafeInteger(cap) || cap < Math.ceil(spec.maxTokens * 1.35)) errors.push(`${name} model output cap must leave 35 percent headroom over maxTokens`);
  };
  check(SEMANTIC_REVIEW_TASK, review);
  // The tie-break may be Claude Haiku on the desktop bridge (user 2026-10-17: "On tie breaks you can also use haiku surely at low
  // cost"): an independent model family breaks a Gemini split better than another Gemini, and gemini-3.8-flash has ~20 RPD per key.
  if (tiebreak?.provider === CLAUDE_TIEBREAK_PROVIDER) {
    if (!CLAUDE_TIEBREAK_MODELS.has(tiebreak.model)) errors.push(`${SEMANTIC_TIEBREAK_TASK} on Claude must be one of ${[...CLAUDE_TIEBREAK_MODELS].join(", ")}`);
    if (!Array.isArray(tiebreak.fallbackModels) || tiebreak.fallbackModels.length) errors.push(`${SEMANTIC_TIEBREAK_TASK} must have an empty fallbackModels list`);
    if (tiebreak.allowModelFallback !== false) errors.push(`${SEMANTIC_TIEBREAK_TASK} must set allowModelFallback to false`);
    if (tiebreak.mayAccept !== false) errors.push(`${SEMANTIC_TIEBREAK_TASK} must set mayAccept to false`);
    if (tiebreak.requiresVision !== true) errors.push(`${SEMANTIC_TIEBREAK_TASK} must require vision`);
    if (!Number.isSafeInteger(tiebreak.maxTokens) || tiebreak.maxTokens < 1) errors.push(`${SEMANTIC_TIEBREAK_TASK} needs a positive integer maxTokens`);
  } else check(SEMANTIC_TIEBREAK_TASK, tiebreak);
  if (review && tiebreak && review.model === tiebreak.model) errors.push("the tie-break must be a different model than the first-pass reviewer");
  return {ok: errors.length === 0, errors, review, tiebreak};
}

export function readSemanticReviewRouting(root) {
  const routingPath = path.join(root, "build", "config", "llm_routing.json");
  const bytes = fs.readFileSync(routingPath);
  return {routing: JSON.parse(bytes.toString("utf8")), routingSha256: digest(bytes)};
}

const stripRule = spec => { const {rule: _rule, ...rest} = spec || {}; return rest; };

// ------------------------------------------------------------------------------------------------------------------ prompt

const LEGIBILITY_SAMPLE_LABELS = new Set(["10%", "50%", "90%"]);

function legibilityFramesFor(profile) {
  const frames = profile.legibilityFrames ?? ["final"];
  if (!Array.isArray(frames) || !frames.length || frames.some(frame =>
    typeof frame !== "string" || (frame !== "final" && !LEGIBILITY_SAMPLE_LABELS.has(frame)))) {
    throw new Error("treatment QA profile legibilityFrames must be a non-empty array of final, 10%, 50%, or 90% labels");
  }
  return [...new Set([...frames, "final"])];
}

export const checkIdFor = index => `check-${index + 1}`;

/** The system instruction: the QA profile prompt. */
export function buildTreatmentQaReviewPrompt({treatmentId, qaProfile, profile}) {
  const checks = profile.checks.map((check, index) => `${checkIdFor(index)}: ${check}`).join("\n");
  const completenessFrame = profile.completenessFrame || "final";
  const legibilityFrames = legibilityFramesFor(profile);
  const legibilityLabels = legibilityFrames.map(frame => frame === "final" ? "90% (final-state)" : frame).join(", ");
  const completeness = completenessFrame === "final"
    ? "Completeness is judged at the 90% final-state frame: all parameter-bound labels and values must be complete there. Judge the 10% and 50% frames for glitches and clipping. In the 10% and 50% frames, values that are still counting, rolling, typing or revealing toward their final value are expected progress, not truncation or incompleteness."
    : "Completeness is judged in every frame: all parameter-bound labels and values must be present at 10%, 50%, and 90%.";
  const legibility = `Judge text legibility and contrast only in these frames: ${legibilityLabels}. In other frames, do not fail low contrast during an entrance; still fail broken, garbled, or malformed glyphs. Ignore transitional mid-flip glyph combinations for spelling, but any settled characters must match their parameter-bound target; all settled text must match exactly in the 90% final-state frame.`;
  return `You are an independent treatment semantic reviewer for one rendered motion-graphics treatment.\nTreatment: ${treatmentId}\nQA profile: ${qaProfile}\nYou receive full-resolution frames of the same treatment, each preceded by a text label ("10% of the move", "50% of the move", "90% of the move"). The 90% frame is the final settled state.\nChecks (judge every one, using only visible evidence):\n${checks}\n${completeness}\n${legibility}\nFor every check write an observation of what is actually visible in the frames that bears on that check, then set pass to true only if the check is satisfied by what is visible; set pass false if it is violated or cannot be verified from the frames. Do not assume anything that is not visible. A required subject, state, label or credit that is absent from every frame is a failure, never a pass. Layout, motion and contrast measurements ran in a separate deterministic gate; you judge what is shown and whether it is correct, complete and matches the parameters. This review is an observation only; mayAccept is false and you do not qualify the treatment.`;
}

/** The instruction placed AFTER the media (Google recommended order). */
export function buildTreatmentQaInstruction({treatmentId, profile, frameCount, deterministicSummary}) {
  const ids = profile.checks.map((_, index) => checkIdFor(index)).join(", ");
  return `Based on the ${frameCount} labelled frames above, judge every check (${ids}) for treatment ${treatmentId}.\nDeterministic gate context (already enforced, not yours to re-judge): ${deterministicSummary}\nReturn only JSON {"checks":[{"checkId","observation","pass"}, ...one entry per check in order],"verdict":"PASS" only if every check passes, otherwise "FAIL"}. Every observation must state what is visible.`;
}

export function buildTreatmentQaResponseSchema(profile) {
  const ids = profile.checks.map((_, index) => checkIdFor(index));
  return {
    type: "object",
    properties: {
      checks: {
        type: "array", minItems: ids.length, maxItems: ids.length,
        items: {
          type: "object",
          properties: {checkId: {type: "string", enum: ids}, observation: {type: "string", minLength: 8}, pass: {type: "boolean"}},
          required: ["checkId", "observation", "pass"],
        },
      },
      verdict: {type: "string", enum: ["PASS", "FAIL"]},
    },
    required: ["checks", "verdict"],
  };
}

const promptTemplateSource = () => lf([buildTreatmentQaReviewPrompt, buildTreatmentQaInstruction, buildTreatmentQaResponseSchema, legibilityFramesFor, checkIdFor].map(fn => fn.toString()).join("\n")) + `\n${TREATMENT_QA_REQUEST_FORMAT_VERSION}`;
export const promptTemplateSha256 = () => digest(promptTemplateSource());

/** The reviewer fingerprint a calibration receipt is bound to: model + prompt template + request format + route. */
export function reviewerFingerprint(routing) {
  const routes = validateSemanticReviewRoutes(routing);
  if (!routes.ok) throw Object.assign(new Error(`semantic review routes are invalid: ${routes.errors.join("; ")}`), {errorClass: "review-route-invalid"});
  return {
    model: routes.review.model,
    tiebreakModel: routes.tiebreak.model,
    thinkingLevel: routes.review.googleRequestFormat.thinkingLevel,
    mediaResolution: routes.review.googleRequestFormat.mediaResolution,
    promptTemplateSha256: promptTemplateSha256(),
    requestFormatVersion: TREATMENT_QA_REQUEST_FORMAT_VERSION,
    routeSha256: digest(canonicalJson({review: stripRule(routes.review), tiebreak: stripRule(routes.tiebreak)})),
  };
}

// ---------------------------------------------------------------------------------------------------------------- request

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return null;
}

/** Validate caller frames and read their bytes. Frames are the full-resolution samples, one file per label. */
/** Width/height from the PNG IHDR or the JPEG SOF marker; null when unreadable (the bridge then rejects the attachment). */
function imageSize(bytes, mimeType) {
  if (mimeType === "image/png" && bytes.length > 24) return {width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20)};
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1], length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return {height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7)};
    i += 2 + length;
  }
  return {width: null, height: null};
}

export function loadReviewFrames({root, frames}) {
  if (!Array.isArray(frames) || frames.length < 1) throw Object.assign(new Error("review needs at least one full-resolution frame"), {errorClass: "review-frames-missing"});
  const resolvedRoot = path.resolve(root);
  const resolvedTemp = path.resolve(os.tmpdir());
  return frames.map(frame => {
    const label = String(frame?.label || "");
    if (!/^\d{1,3}%$/.test(label)) throw Object.assign(new Error(`frame label must be a percentage such as 10%, got ${JSON.stringify(label)}`), {errorClass: "review-frames-invalid"});
    const file = path.resolve(String(frame?.file || ""));
    const mimeType = mimeFor(file);
    if (!mimeType || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw Object.assign(new Error(`frame ${label} is missing or not a PNG/JPEG file`), {errorClass: "review-frames-invalid"});
    const real = fs.realpathSync(file);
    if (!inside(resolvedRoot, real) && !inside(resolvedTemp, real) && !inside(fs.realpathSync(resolvedTemp), real)) {
      throw Object.assign(new Error(`frame ${label} is outside the repository and the bounded fixture temp root`), {errorClass: "contact-sheet-outside-fixture-roots"});
    }
    const bytes = fs.readFileSync(real);
    return {label, file: real, mimeType, bytes, sha256: digest(bytes), ...imageSize(bytes, mimeType), timeSec: Number.isFinite(Number(frame?.timeSec)) ? Number(frame.timeSec) : null};
  });
}

export function buildTreatmentQaRequest({treatmentId, qaProfile, profile, frames, deterministicSummary = "none"}) {
  return {
    systemText: buildTreatmentQaReviewPrompt({treatmentId, qaProfile, profile}),
    userText: buildTreatmentQaInstruction({treatmentId, profile, frameCount: frames.length, deterministicSummary}),
    media: frames.map(frame => ({mimeType: frame.mimeType, base64: frame.bytes.toString("base64"), label: `${frame.label} of the move`})),
    responseJsonSchema: buildTreatmentQaResponseSchema(profile),
    // Claude (tie-break) gets the same frames as attachments, in order, with their labels named in text.
    imageAttachments: frames.map(frame => ({path: frame.file, sha256: frame.sha256, width: frame.width, height: frame.height})),
    frameOrderText: `The attached images are, in order: ${frames.map(frame => `${frame.label} of the move`).join(", ")}.`,
  };
}

// ---------------------------------------------------------------------------------------------------------------- identity

/** Assemble the render-input identity fields a caller can know without the reviewer. */
export function buildTreatmentRenderIdentity({root = process.cwd(), rendererModule, params, fixturePayload, sampleTimesSec, hyperframesVersion, engineTreeSha256 = null, rendererSourceSha256 = null} = {}) {
  let rendererSource = rendererSourceSha256;
  if (!rendererSource) {
    const relative = String(rendererModule || "").split("#")[0];
    const file = path.resolve(root, ...relative.split("/"));
    if (!relative || !inside(root, file) || !fs.existsSync(file)) throw new Error(`treatment renderer source is missing: ${relative || "(none)"}`);
    rendererSource = digest(fs.readFileSync(file));
  }
  return {
    rendererSourceSha256: rendererSource,
    params,
    fixturePayload: fixturePayload === undefined ? params : fixturePayload,
    hyperframesVersion,
    engineTreeSha256: engineTreeSha256 || qualificationInputsHash(root),
    sampleTimesSec,
  };
}

function validateRenderIdentity(identity) {
  const errors = [];
  if (!identity || typeof identity !== "object") return ["render identity is missing"];
  if (!HASH.test(String(identity.rendererSourceSha256 || ""))) errors.push("rendererSourceSha256");
  if (!identity.params || typeof identity.params !== "object") errors.push("params");
  if (identity.fixturePayload === undefined || identity.fixturePayload === null) errors.push("fixturePayload");
  if (typeof identity.hyperframesVersion !== "string" || !identity.hyperframesVersion.trim()) errors.push("hyperframesVersion");
  if (!HASH.test(String(identity.engineTreeSha256 || ""))) errors.push("engineTreeSha256");
  if (!Array.isArray(identity.sampleTimesSec) || !identity.sampleTimesSec.length || identity.sampleTimesSec.some(value => !Number.isFinite(Number(value)))) errors.push("sampleTimesSec");
  return errors.length ? [`render identity is incomplete: ${errors.join(", ")}`] : [];
}

/** Cache identity = render input identity, never the contact-sheet or frame bytes. */
export function buildTreatmentReviewIdentity({renderIdentity, treatmentId, qaProfile, qaProfileSha256, systemText, fingerprint, deterministicSummary}) {
  const identity = {
    task: SEMANTIC_REVIEW_TASK,
    treatmentId,
    qaProfile,
    qaProfileSha256: String(qaProfileSha256 || "").toLowerCase(),
    renderIdentity: canonical(renderIdentity),
    promptSha256: digest(systemText),
    deterministicSummarySha256: digest(String(deterministicSummary ?? "")),
    pinnedModel: fingerprint.model,
    tiebreakModel: fingerprint.tiebreakModel,
    promptTemplateSha256: fingerprint.promptTemplateSha256,
    requestFormatVersion: fingerprint.requestFormatVersion,
    routeSha256: fingerprint.routeSha256,
  };
  return {identity, sha256: digest(canonicalJson(identity))};
}

// ------------------------------------------------------------------------------------------------------- verdict store

const storeFile = (root, sha) => path.join(root, ...TREATMENT_QA_VERDICT_STORE_DIR.split("/"), `${sha}.json`);

export function readStoredVerdict(root, sha) {
  try {
    const stored = JSON.parse(fs.readFileSync(storeFile(root, sha), "utf8"));
    if (stored?.schemaVersion === 1 && stored.identitySha256 === sha && stored.row && ["PASS", "FAIL", "UNSURE"].includes(stored.row.outcome)) return stored.row;
  } catch { /* absent or unreadable: no reuse */ }
  return null;
}

function writeStoredVerdict(root, sha, row) {
  const file = storeFile(root, sha);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, identitySha256: sha, storedAt: new Date().toISOString(), row}, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

// -------------------------------------------------------------------------------------------------------------- voting

// Bounded vote concurrency per process: a qualification run otherwise fires every vote of every treatment at once. Sized for the
// fixture's 6 concurrent treatment reviews x 3 votes. 2026-10-17: the upload link is not the limit (18 parallel 1.35 MB requests
// returned in 7.8 s); a vote takes ~45-60 s because of the pinned thinkingLevel=high. Earlier failures at this concurrency were the
// client's own admission (output budget counted against input TPM; only 2 keys considered per call), fixed in gemini_admission.mjs
// and llm_client.mjs: 18 concurrent votes now all succeed in ~67 s.
const REVIEW_CONCURRENCY = 18;
let activeReviews = 0;
const reviewQueue = [];
async function withReviewSlot(action) {
  if (activeReviews >= REVIEW_CONCURRENCY) await new Promise(resolve => reviewQueue.push(resolve));
  activeReviews += 1;
  try { return await action(); }
  finally { activeReviews -= 1; reviewQueue.shift()?.(); }
}

const truncated = result => result?.errorClass === "truncated-completion"
  || (result?.completionTelemetry?.failure && /terminated non-authoritatively \((?:length|max_tokens|truncated)\)/i.test(String(result.completionTelemetry.failure)));
const unavailable = result => result?.fallback === true || result?.available === false || !result?.text;

/** Parse and validate one structured answer. Verdict is derived from the checks and must agree with the model's own verdict. */
export function parseTreatmentQaAnswer(text, profile) {
  let parsed;
  try { parsed = JSON.parse(text); }
  catch (error) {
    const match = String(text || "").match(/\{[\s\S]*\}/);
    try { parsed = JSON.parse(match ? match[0] : ""); } catch { return {ok: false, errorClass: "invalid-json", reason: error.message}; }
  }
  const expected = profile.checks.map((_, index) => checkIdFor(index));
  const rows = Array.isArray(parsed?.checks) ? parsed.checks : null;
  if (!rows || rows.length !== expected.length) return {ok: false, errorClass: "invalid-review-output", reason: `answer must contain exactly ${expected.length} check entries`};
  const seen = new Set();
  for (const row of rows) {
    if (!row || !expected.includes(row.checkId) || seen.has(row.checkId)) return {ok: false, errorClass: "invalid-review-output", reason: "every check id must appear exactly once"};
    seen.add(row.checkId);
    if (typeof row.pass !== "boolean" || typeof row.observation !== "string" || row.observation.trim().length < 8) return {ok: false, errorClass: "invalid-review-output", reason: `check ${row.checkId} needs a boolean pass and a substantive observation`};
  }
  const verdict = rows.every(row => row.pass) ? "PASS" : "FAIL";
  if (String(parsed.verdict || "").toUpperCase() !== verdict) return {ok: false, errorClass: "invalid-review-output", reason: `answer verdict ${JSON.stringify(parsed.verdict)} contradicts its checks (${verdict})`};
  return {ok: true, verdict, checks: expected.map(id => { const row = rows.find(candidate => candidate.checkId === id); return {checkId: id, observation: row.observation.trim(), pass: row.pass}; })};
}

/** Pure decision rule. votes: three valid votes. tiebreakVerdict: PASS|FAIL when a split was tie-broken. */
export function decideTreatmentReview({votes, tiebreakVerdict = null}) {
  const verdicts = votes.map(vote => vote.verdict);
  const passes = verdicts.filter(verdict => verdict === "PASS").length;
  const fails = verdicts.filter(verdict => verdict === "FAIL").length;
  if (verdicts.length !== SEMANTIC_VOTE_COUNT || passes + fails !== SEMANTIC_VOTE_COUNT) return {outcome: "BLOCKED", split: false, majority: null, needsTiebreak: false};
  if (passes === SEMANTIC_VOTE_COUNT) return {outcome: "PASS", split: false, majority: "PASS", needsTiebreak: false};
  if (fails === SEMANTIC_VOTE_COUNT) return {outcome: "FAIL", split: false, majority: "FAIL", needsTiebreak: false};
  const majority = passes > fails ? "PASS" : "FAIL";
  if (!tiebreakVerdict) return {outcome: null, split: true, majority, needsTiebreak: true};
  return {outcome: tiebreakVerdict === majority ? majority : "UNSURE", split: true, majority, needsTiebreak: false};
}

// The desktop bridge accepts only attachments inside the root (no links, no outside paths); fixture frames live in the bounded
// os.tmpdir() fixture roots, so a Claude vote attaches content-addressed copies under build/runtime.
export const CLAUDE_ATTACHMENT_DIR = "build/runtime/semantic_review_frames";
function stageClaudeAttachments(root, attachments) {
  const dir = path.join(root, ...CLAUDE_ATTACHMENT_DIR.split("/"));
  fs.mkdirSync(dir, {recursive: true});
  return attachments.map(item => {
    const target = path.join(dir, `${item.sha256}${path.extname(item.path) || ".png"}`);
    if (!fs.existsSync(target) || digest(fs.readFileSync(target)) !== item.sha256) fs.copyFileSync(item.path, target);
    return {...item, path: target};
  });
}

async function castVote({root, episode, task, spec, request, providerMaxOutputTokens, profile, voteIndex, runTask, sleep}) {
  const retryTokens = geminiReviewRetryMaxTokens(spec.maxTokens, providerMaxOutputTokens);
  const claude = spec.provider === CLAUDE_TIEBREAK_PROVIDER;
  const attachments = claude ? stageClaudeAttachments(root, request.imageAttachments) : null;
  const call = budget => withReviewSlot(() => runTask(root, task, claude ? {
    systemText: request.systemText, userText: `${request.frameOrderText}
${request.userText}`, imageAttachments: attachments, jsonMode: true,
    episode, transmissionPurpose: "semantic-frame-review", requestedOutputTokens: budget, disableCache: true,
  } : {
    systemText: request.systemText, userText: request.userText, media: request.media, jsonMode: true,
    responseJsonSchema: request.responseJsonSchema, episode, transmissionPurpose: "semantic-frame-review",
    requestedOutputTokens: budget, providerMaxOutputTokens, disableCache: true,
  }));
  let result = await call(spec.maxTokens);
  let retryCount = 0;
  // Provider unavailability or 429 under batch load is not a review outcome; retry with backoff that outlasts the one-minute
  // RPM/TPM window instead of spending the vote (2026-10-03: ~200 parallel image reviews hit 429/500).
  for (let attempt = 1; attempt <= 5 && unavailable(result) && !truncated(result); attempt += 1) {
    await sleep((result?.errorClass === "rate-limit" ? 30000 : 5000) * attempt);
    retryCount += 1;
    result = await call(spec.maxTokens);
  }
  if (truncated(result)) { retryCount += 1; result = await call(retryTokens); }
  const requestId = result?.requestId || result?.completionTelemetry?.requestId || result?.routeProvenance?.requestId || result?.authoredBy?.requestId || null;
  const model = result?.authoredBy?.model || result?.routeProvenance?.actualResolvedModel || result?.model || null;
  const base = {voteIndex, model, requestId, usage: result?.usage || null, retryCount};
  const invalid = (errorClass, reason, extra = {}) => ({...base, valid: false, verdict: "INVALID", errorClass, reason, ...extra});
  if (truncated(result)) return invalid("truncated-completion", "review completion was truncated after the output-budget retry", {availability: false});
  if (unavailable(result)) return invalid(result?.errorClass || "provider-error", result?.reason || "semantic review unavailable", {availability: true});
  // The pinned model must have answered. A missing model identity is a mismatch too: the answer's origin is unknown.
  if (model !== spec.model) return invalid("route-model-mismatch", `vote was answered by ${model || "an unknown model"}, the pinned reviewer is ${spec.model}`, {availability: true});
  const parsed = parseTreatmentQaAnswer(result.text, profile);
  if (!parsed.ok) return invalid(parsed.errorClass, parsed.reason, {availability: false});
  return {...base, valid: true, verdict: parsed.verdict, checks: parsed.checks, authoredBy: result.authoredBy || null};
}

const publicVote = vote => ({voteIndex: vote.voteIndex, model: vote.model, verdict: vote.verdict, ...(vote.valid ? {checks: vote.checks} : {errorClass: vote.errorClass, reason: vote.reason}), requestId: vote.requestId, usage: vote.usage, retryCount: vote.retryCount});

function failingObservations(vote) {
  return (vote?.checks || []).filter(check => !check.pass).map(check => `${check.checkId}: ${check.observation}`).join(" | ");
}

function blockedRow(base, errorClass, reason, extra = {}) {
  return {...base, verdict: "BLOCKED", outcome: "BLOCKED", passed: false, errorClass, reason, mayAccept: false, authoredBy: null, ...extra};
}

/**
 * Semantic review of one treatment from its full-resolution sample frames: three pinned votes, tie-break on a split.
 * Returns a semantic-review row (verdict PASS|FAIL|BLOCKED; outcome additionally UNSURE, which is verdict BLOCKED so that publication
 * keeps its PASS|FAIL|BLOCKED contract while the director adjudication list is explicit).
 */
export async function reviewTreatmentFrames({
  root = process.cwd(), episode, treatmentId, qaProfile, profile, qaProfileSha256 = null,
  frames, deterministicSummary = "none", renderIdentity, useCache = true,
  runTask = runLlmTask, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), evidence = {},
} = {}) {
  const fixtureEpisode = assertFixtureEpisode(episode, "review a treatment qualification fixture");
  const base = {treatmentId, qaProfile, ...evidence, qaProfileSha256: qaProfileSha256 || null, reviewInputSha256: null, retryCount: 0, mayAccept: false};
  if (!treatmentId || !qaProfile || !Array.isArray(profile?.checks) || !profile.checks.length || profile.checks.some(check => typeof check !== "string" || !check.trim())) {
    return blockedRow(base, "qa-profile-missing", "treatment QA profile is missing or malformed");
  }
  try { legibilityFramesFor(profile); }
  catch (error) { return blockedRow(base, "qa-profile-missing", error.message); }
  let routing, routes, fingerprint;
  try {
    routing = readSemanticReviewRouting(root).routing;
    routes = validateSemanticReviewRoutes(routing);
    if (!routes.ok) return blockedRow(base, "review-route-invalid", `semantic review routes are invalid: ${routes.errors.join("; ")}`);
    fingerprint = reviewerFingerprint(routing);
  } catch (error) { return blockedRow(base, "review-route-invalid", `semantic review routing is unreadable: ${error.message}`); }
  base.reviewerFingerprint = fingerprint;
  let loaded;
  try { loaded = loadReviewFrames({root, frames}); }
  catch (error) { return blockedRow(base, error.errorClass || "review-frames-invalid", error.message); }
  base.frames = loaded.map(frame => ({label: frame.label, sha256: frame.sha256, timeSec: frame.timeSec}));
  const identityErrors = validateRenderIdentity(renderIdentity);
  if (identityErrors.length) return blockedRow(base, "render-identity-incomplete", identityErrors[0]);

  const effectiveProfileHash = qaProfileSha256 || digest(canonicalJson(profile));
  base.qaProfileSha256 = effectiveProfileHash;
  const request = buildTreatmentQaRequest({treatmentId, qaProfile, profile, frames: loaded, deterministicSummary});
  const review = buildTreatmentReviewIdentity({renderIdentity, treatmentId, qaProfile, qaProfileSha256: effectiveProfileHash, systemText: request.systemText, fingerprint, deterministicSummary});
  base.reviewInputSha256 = review.sha256;
  if (useCache) {
    const stored = readStoredVerdict(root, review.sha256);
    if (stored) return {...stored, ...evidence, cacheHit: true, mayAccept: false};
  }
  const providerCap = Number(routing.geminiModelLimits[routes.review.model].maxOutputTokens);
  const tiebreakCap = routes.tiebreak.provider === CLAUDE_TIEBREAK_PROVIDER ? routes.tiebreak.maxTokens : Number(routing.geminiModelLimits[routes.tiebreak.model].maxOutputTokens);
  const cast = (task, spec, cap, voteIndex) => castVote({root, episode: fixtureEpisode, task, spec, request, providerMaxOutputTokens: cap, profile, voteIndex, runTask, sleep});

  const attempts = await Promise.all(Array.from({length: SEMANTIC_VOTE_COUNT}, (_, index) => cast(SEMANTIC_REVIEW_TASK, routes.review, providerCap, index)));
  // A malformed answer is replaced (bounded); an unavailable or wrong-model answer is not a replaceable outcome.
  let replacements = 0;
  for (const attempt of [...attempts]) {
    if (attempt.valid || attempt.availability !== false || replacements >= SEMANTIC_MAX_REPLACEMENT_VOTES) continue;
    replacements += 1;
    attempts.push(await cast(SEMANTIC_REVIEW_TASK, routes.review, providerCap, SEMANTIC_VOTE_COUNT + replacements - 1));
  }
  const valid = attempts.filter(attempt => attempt.valid);
  const retryCount = attempts.reduce((sum, attempt) => sum + attempt.retryCount, 0);
  const usage = attempts.map(attempt => attempt.usage);
  const votes = attempts.map(publicVote);
  if (valid.length < SEMANTIC_VOTE_COUNT) {
    const pinnedUnavailable = attempts.some(attempt => !attempt.valid && attempt.availability === true);
    const lastInvalid = [...attempts].reverse().find(attempt => !attempt.valid);
    // Standing media-transmission authorization is a distinct, actionable class the fixtures report separately.
    if (attempts.some(attempt => attempt.errorClass === "authorization-required")) {
      return blockedRow({...base, retryCount}, "authorization-required", "media transmission is not authorized for the semantic review", {votes, usage});
    }
    return blockedRow({...base, retryCount}, pinnedUnavailable ? "review-unavailable" : "insufficient-valid-votes",
      pinnedUnavailable ? `the pinned reviewer ${routes.review.model} did not answer all ${SEMANTIC_VOTE_COUNT} votes (${lastInvalid?.errorClass || "unavailable"}); no substitute model is allowed`
        : `fewer than ${SEMANTIC_VOTE_COUNT} valid votes after ${SEMANTIC_MAX_REPLACEMENT_VOTES} replacements (${lastInvalid?.errorClass || "invalid"})`,
      {votes, usage});
  }
  const firstThree = valid.slice(0, SEMANTIC_VOTE_COUNT);
  let decision = decideTreatmentReview({votes: firstThree});
  let tiebreak = null;
  if (decision.needsTiebreak) {
    tiebreak = await cast(SEMANTIC_TIEBREAK_TASK, routes.tiebreak, tiebreakCap, 100);
    if (!tiebreak.valid) {
      return blockedRow({...base, retryCount: retryCount + tiebreak.retryCount}, "tiebreak-unavailable",
        `the votes split and the tie-break by ${routes.tiebreak.model} produced no valid answer (${tiebreak.errorClass}); a split never passes`,
        {votes, tiebreak: publicVote(tiebreak), majority: decision.majority, usage: [...usage, tiebreak.usage]});
    }
    decision = decideTreatmentReview({votes: firstThree, tiebreakVerdict: tiebreak.verdict});
  }
  const noteVote = decision.outcome === "PASS" ? firstThree.find(vote => vote.verdict === "PASS") : firstThree.find(vote => vote.verdict === "FAIL");
  const chosen = firstThree.find(vote => vote.verdict === decision.outcome) || firstThree[0];
  const outcome = decision.outcome;
  const row = {
    ...base,
    retryCount: retryCount + (tiebreak?.retryCount || 0),
    verdict: outcome === "UNSURE" ? "BLOCKED" : outcome,
    outcome,
    passed: outcome === "PASS",
    mayAccept: false,
    ...(outcome === "UNSURE" ? {errorClass: "split-vote-unsure", reason: `the votes split ${firstThree.map(vote => vote.verdict).join("/")} and the tie-break by ${routes.tiebreak.model} (${tiebreak.verdict}) did not confirm the majority (${decision.majority}); the treatment is not qualified and needs director adjudication`, directorAdjudication: true} : {}),
    note: outcome === "PASS" ? "all checks passed in three of three independent votes" : (failingObservations(noteVote) || failingObservations(tiebreak) || `split votes resolved to ${outcome}`),
    votes,
    tiebreak: tiebreak ? publicVote(tiebreak) : null,
    majority: decision.majority,
    unanimous: !decision.split,
    usage: tiebreak ? [...usage, tiebreak.usage] : usage,
    authoredBy: {...(chosen.authoredBy || {}), provider: chosen.authoredBy?.provider || "gemini", model: chosen.model, requestId: chosen.requestId},
    requestId: chosen.requestId,
    cacheHit: false,
  };
  if (["PASS", "FAIL", "UNSURE"].includes(outcome)) writeStoredVerdict(root, review.sha256, row);
  return row;
}

/**
 * semantic-review row for one treatment: the deterministic gate result is mandatory and decisive, then the semantic review of the frames.
 * `deterministic` is that treatment's result from runTreatmentQaGate ({passed, summary, identitySha256}).
 * `contactSheetFile` is evidence only (its sha is recorded and bound to the fixture summary, never part of the cache identity).
 */
export async function reviewTreatmentContactSheet({
  root = process.cwd(), episode, treatmentId, qaProfile, profile, qaProfileSha256 = null,
  contactSheetFile = null, contactSheetRelative = null, contactSheetSha256 = null,
  frames, deterministic, renderIdentity, useCache = true, runTask = runLlmTask, sleep,
} = {}) {
  const evidence = {contactSheet: null, contactSheetSha256: contactSheetSha256 || null};
  const earlyBase = {treatmentId, qaProfile, qaProfileSha256, reviewInputSha256: null, retryCount: 0, mayAccept: false};
  if (contactSheetFile) {
    const contactPath = path.resolve(String(contactSheetFile));
    evidence.contactSheet = String(contactSheetRelative || path.relative(root, contactPath)).replaceAll("\\", "/");
    if (!fs.existsSync(contactPath) || !fs.statSync(contactPath).isFile()) return blockedRow({...earlyBase, ...evidence}, "contact-sheet-missing", "current treatment contact sheet is missing");
    const observed = digest(fs.readFileSync(contactPath));
    if (contactSheetSha256 && observed !== contactSheetSha256) return blockedRow({...earlyBase, ...evidence}, "contact-sheet-hash-mismatch", "contact sheet changed after fixture evidence was recorded");
    evidence.contactSheetSha256 = contactSheetSha256 || observed;
  }
  if (!deterministic || typeof deterministic.passed !== "boolean" || typeof deterministic.summary !== "string") {
    return blockedRow({...earlyBase, ...evidence}, "deterministic-gate-missing", "the deterministic HyperFrames check gate result is required before any semantic review (runTreatmentQaGate)");
  }
  const deterministicEvidence = {passed: deterministic.passed, summary: deterministic.summary, identitySha256: deterministic.identitySha256 || null};
  if (deterministic.passed !== true) {
    // The semantic reviewer never overrides a deterministic FAIL, and no model call is spent on a treatment that already failed.
    return {...earlyBase, ...evidence, deterministic: deterministicEvidence, verdict: "FAIL", outcome: "FAIL", passed: false, errorClass: "deterministic-fail",
      reason: "the deterministic HyperFrames check gate failed", note: deterministic.summary, mayAccept: false, authoredBy: null};
  }
  const row = await reviewTreatmentFrames({root, episode, treatmentId, qaProfile, profile, qaProfileSha256, frames, deterministicSummary: deterministic.summary, renderIdentity, useCache, runTask, ...(sleep ? {sleep} : {}), evidence});
  return {...row, deterministic: deterministicEvidence};
}

// -------------------------------------------------------------------------------------------------------- calibration

/** The adjudicated set: labels.json + the committed contact sheets. Hash binds both. */
export function loadCalibrationSet(setDir, {allowUnlabelled = false} = {}) {
  const labelsPath = path.join(setDir, "labels.json");
  const doc = JSON.parse(fs.readFileSync(labelsPath, "utf8"));
  if (doc?.schemaVersion !== 1 || !Array.isArray(doc.items) || !doc.items.length) throw new Error("calibration labels.json needs schemaVersion 1 and a non-empty items list");
  const seen = new Set();
  const items = doc.items.map(item => {
    if (!item?.id || seen.has(item.id) || !item.treatmentId || !item.qaProfile || typeof item.sheet !== "string") throw new Error(`calibration item is malformed or duplicated: ${item?.id || "(no id)"}`);
    seen.add(item.id);
    if (item.label !== "PASS" && item.label !== "FAIL" && !(allowUnlabelled && (item.label === null || item.label === undefined))) {
      throw new Error(`calibration item ${item.id} has no director verdict (label must be PASS or FAIL); the real set awaits director labels`);
    }
    const sheet = path.resolve(setDir, ...item.sheet.split("/"));
    if (!inside(setDir, sheet) || !fs.existsSync(sheet) || !fs.statSync(sheet).isFile()) throw new Error(`calibration item ${item.id} sheet is missing: ${item.sheet}`);
    return {...item, sheetFile: sheet, sheetSha256: digest(fs.readFileSync(sheet))};
  });
  return {doc, items, setHash: calibrationSetHash(items)};
}

export function calibrationSetHash(items) {
  return digest(canonicalJson(items.map(item => ({id: item.id, treatmentId: item.treatmentId, qaProfile: item.qaProfile, label: item.label ?? null, sheetSha256: item.sheetSha256})).sort((a, b) => a.id.localeCompare(b.id))));
}

/** Metrics from per-item verdict lists. BLOCKED anywhere voids the measurement (it is not silently a reject). */
export function evaluateCalibration(rows) {
  let falseAccepts = 0, falseRejects = 0, passRuns = 0, failRuns = 0, blockedRuns = 0, unsureRuns = 0, agreeing = 0;
  for (const row of rows) {
    const verdicts = row.verdicts;
    if (new Set(verdicts).size === 1) agreeing += 1;
    for (const verdict of verdicts) {
      if (verdict === "BLOCKED") blockedRuns += 1;
      if (verdict === "UNSURE") unsureRuns += 1;
      if (row.label === "PASS") { passRuns += 1; if (verdict !== "PASS") falseRejects += 1; }
      else { failRuns += 1; if (verdict === "PASS") falseAccepts += 1; }
    }
  }
  return {
    items: rows.length, falseAccepts, falseRejects, passLabelledRuns: passRuns, failLabelledRuns: failRuns,
    falseRejectRate: passRuns ? falseRejects / passRuns : 0, selfAgreementItems: agreeing, selfAgreement: rows.length ? agreeing / rows.length : 0,
    blockedRuns, unsureRuns,
  };
}

export function calibrationMetricsPass(metrics, thresholds = CALIBRATION_THRESHOLDS) {
  return metrics.blockedRuns === 0 && metrics.falseAccepts <= thresholds.maxFalseAccepts
    && metrics.falseRejectRate <= thresholds.maxFalseRejectRate && metrics.selfAgreement >= thresholds.minSelfAgreement;
}

export function buildCalibrationReceipt({fingerprint, setHash, inputKind, repeats, rows, createdAt = new Date().toISOString(), engineCommit = null, frameInputsSha256 = null}) {
  const metrics = evaluateCalibration(rows);
  const body = {
    schemaVersion: CALIBRATION_RECEIPT_SCHEMA,
    passed: calibrationMetricsPass(metrics) && repeats >= CALIBRATION_THRESHOLDS.repeats,
    fingerprint, setHash, inputKind, repeats, thresholds: CALIBRATION_THRESHOLDS, metrics,
    items: rows.map(row => ({id: row.id, label: row.label, verdicts: row.verdicts})),
    frameInputsSha256, engineCommit, createdAt,
  };
  return {...body, receiptSha256: digest(canonicalJson(body))};
}

/** Verify a receipt against the CURRENT fingerprint and set; metrics are recomputed from the stored per-run verdicts. */
export function validateCalibrationReceipt({receipt, fingerprint, setHash, minItems = CALIBRATION_THRESHOLDS.minItems, requireInputKind = CALIBRATION_PUBLISH_INPUT_KIND}) {
  const errors = [];
  if (!receipt || receipt.schemaVersion !== CALIBRATION_RECEIPT_SCHEMA) return {ok: false, errors: ["calibration receipt is missing or has the wrong schema"]};
  const {receiptSha256, ...body} = receipt;
  if (receiptSha256 !== digest(canonicalJson(body))) errors.push("calibration receipt hash does not match its contents");
  if (receipt.passed !== true) errors.push("calibration receipt records a failed calibration");
  if (canonicalJson(receipt.fingerprint) !== canonicalJson(fingerprint)) errors.push("the reviewer fingerprint (model, prompt template, request format or route) changed since calibration; re-calibrate");
  if (receipt.setHash !== setHash) errors.push("the calibration set (labels or sheets) changed since calibration; re-calibrate");
  if (requireInputKind && receipt.inputKind !== requireInputKind) errors.push(`calibration was measured on ${receipt.inputKind || "unknown"} input, publication requires ${requireInputKind}`);
  const rows = Array.isArray(receipt.items) ? receipt.items : [];
  if (rows.length < minItems) errors.push(`calibration set has ${rows.length} items, at least ${minItems} are required`);
  if (!rows.some(row => row.label === "PASS") || !rows.some(row => row.label === "FAIL")) errors.push("calibration set must contain both PASS and FAIL labelled items");
  if (!Number.isInteger(receipt.repeats) || receipt.repeats < CALIBRATION_THRESHOLDS.repeats || rows.some(row => !Array.isArray(row.verdicts) || row.verdicts.length !== receipt.repeats)) errors.push(`every item needs ${CALIBRATION_THRESHOLDS.repeats} or more repeated runs`);
  else if (!calibrationMetricsPass(evaluateCalibration(rows))) errors.push("recomputed calibration metrics do not meet the thresholds (0 false accepts, false rejects <= 10%, self-agreement >= 95%)");
  return {ok: errors.length === 0, errors};
}

/**
 * Publication guard: every PASS semantic-review row must carry the current reviewer fingerprint and a passing calibration receipt must exist
 * for that fingerprint and the committed set. Throws; there is no skip.
 */
export function assertReviewerCalibrated({root = process.cwd(), semanticRows = [], receipt = undefined, setHash = undefined, minItems = undefined, requireInputKind = undefined} = {}) {
  const passRows = semanticRows.filter(row => row?.verdict === "PASS");
  if (!passRows.length) return {checked: 0};
  const fail = message => { throw new Error(`semantic reviewer is not calibrated: ${message}`); };
  let fingerprint;
  try { fingerprint = reviewerFingerprint(readSemanticReviewRouting(root).routing); }
  catch (error) { fail(error.message); }
  const staleRow = passRows.find(row => canonicalJson(row.reviewerFingerprint ?? null) !== canonicalJson(fingerprint));
  if (staleRow) fail(`PASS row for ${staleRow.treatmentId} was not produced by the current pinned reviewer fingerprint`);
  let current = receipt;
  if (current === undefined) {
    try { current = JSON.parse(fs.readFileSync(path.join(root, ...CALIBRATION_RECEIPT_PATH.split("/")), "utf8")); }
    catch { fail(`no calibration receipt at ${CALIBRATION_RECEIPT_PATH}; run calibrate_treatment_reviewer.mjs`); }
  }
  let currentSetHash = setHash;
  if (currentSetHash === undefined) {
    try { currentSetHash = loadCalibrationSet(path.join(root, ...CALIBRATION_SET_DIR.split("/"))).setHash; }
    catch (error) { fail(error.message); }
  }
  const checked = validateCalibrationReceipt({receipt: current, fingerprint, setHash: currentSetHash, ...(minItems === undefined ? {} : {minItems}), ...(requireInputKind === undefined ? {} : {requireInputKind})});
  if (!checked.ok) fail(checked.errors.join("; "));
  return {checked: passRows.length, receiptSha256: current.receiptSha256};
}
