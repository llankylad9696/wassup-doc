import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./fixture_episode.mjs";
import {geminiReviewRetryMaxTokens, runLlmTask} from "./llm_client.mjs";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const inside = (parent, child) => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

function blocked({treatmentId, qaProfile, errorClass, reason, contactSheet, contactSheetSha256 = null, qaProfileSha256 = null, reviewInputSha256 = null, retryCount = 0}) {
  return {
    treatmentId,
    qaProfile,
    verdict: "BLOCKED",
    passed: false,
    errorClass,
    reason,
    contactSheet,
    contactSheetSha256,
    qaProfileSha256,
    reviewInputSha256,
    retryCount,
    mayAccept: false,
    authoredBy: null,
  };
}

function truncated(result) {
  return result?.errorClass === "truncated-completion"
    || result?.completionTelemetry?.failure && /terminated non-authoritatively \((?:length|max_tokens|truncated)\)/i.test(String(result.completionTelemetry.failure));
}

const LEGIBILITY_SAMPLE_LABELS = new Set(["10%", "50%", "90%"]);

function legibilityFramesFor(profile) {
  const frames = profile.legibilityFrames ?? ["final"];
  if (!Array.isArray(frames) || !frames.length || frames.some(frame =>
    typeof frame !== "string" || (frame !== "final" && !LEGIBILITY_SAMPLE_LABELS.has(frame)))) {
    throw new Error("treatment QA profile legibilityFrames must be a non-empty array of final, 10%, 50%, or 90% labels");
  }
  return [...new Set([...frames, "final"])];
}

export function buildTreatmentQaReviewPrompt({treatmentId, qaProfile, profile}) {
  const checks = profile.checks.map((check, index) => `${index + 1}. ${check}`).join("\n");
  const completenessFrame = profile.completenessFrame || "final";
  const legibilityFrames = legibilityFramesFor(profile);
  const legibilityLabels = legibilityFrames.map(frame => frame === "final" ? "90% (final-state)" : frame).join(", ");
  const completeness = completenessFrame === "final"
    ? "Completeness is judged at the 90% final-state column: all parameter-bound labels and values must be complete there. Judge the 10% and 50% columns for glitches and clipping."
    : "Completeness is judged in every column: all parameter-bound labels and values must be present at 10%, 50%, and 90%.";
  const legibility = `Judge text legibility and contrast only in these columns: ${legibilityLabels}. In other columns, do not fail low contrast during an entrance; still fail broken, garbled, or malformed glyphs. Ignore transitional mid-flip glyph combinations for spelling, but any settled characters must match their parameter-bound target; all settled text must match exactly in the 90% final-state column.`;
  return `You are an independent S27 semantic-frame reviewer for a labelled treatment contact sheet.\nTreatment: ${treatmentId}\nQA profile: ${qaProfile}\nChecks:\n${checks}\n${completeness}\n${legibility}\nThe columns are labelled 10%, 50%, and 90%. This review is an observation only; mayAccept is false and you do not qualify the treatment. Judge only visible evidence. Return ONLY JSON: {"verdict":"PASS"|"FAIL","note":"shows: <literal visible evidence> | checks: <which checks pass or fail> | verdict because: <reason>"}.`;
}

const promptTemplateSha256 = digest(buildTreatmentQaReviewPrompt.toString());

export function buildSemanticFrameReviewCacheIdentity({contactSheetSha256, qaProfile, qaProfileSha256, profile, routingSha256, modelIds, prompt = null} = {}) {
  const reviewText = prompt || buildTreatmentQaReviewPrompt({treatmentId: "cache-identity", qaProfile, profile});
  const completenessFrame = profile?.completenessFrame || "final";
  const legibilityFrames = legibilityFramesFor(profile || {});
  const identity = {
    contactSheetSha256: String(contactSheetSha256 || "").toLowerCase(),
    qaProfile: String(qaProfile || ""),
    qaProfileSha256: String(qaProfileSha256 || "").toLowerCase(),
    promptTemplateSha256,
    promptSha256: digest(reviewText),
    completenessFrame,
    legibilityFrames,
    modelIds: [...new Set((Array.isArray(modelIds) ? modelIds : []).map(value => String(value || "").trim()).filter(Boolean))],
    routingSha256: String(routingSha256 || "").toLowerCase(),
  };
  return {identity, sha256: digest(JSON.stringify(identity))};
}

/** Run one synthetic contact-sheet review through the configured S27 Gemini route and shared admission. */
export async function reviewTreatmentContactSheet({
  root = process.cwd(),
  episode,
  treatmentId,
  qaProfile,
  profile,
  contactSheetFile,
  contactSheetRelative = null,
  contactSheetSha256 = null,
  qaProfileSha256 = null,
} = {}) {
  const fixtureEpisode = assertFixtureEpisode(episode, "review a treatment qualification fixture");
  const contactPath = path.resolve(String(contactSheetFile || ""));
  const contactLabel = String(contactSheetRelative || path.relative(root, contactPath)).replaceAll("\\", "/");
  if (!treatmentId || !qaProfile || !Array.isArray(profile?.checks) || !profile.checks.length) {
    return blocked({treatmentId, qaProfile, errorClass: "qa-profile-missing", reason: "treatment QA profile is missing or malformed", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }
  try { legibilityFramesFor(profile); }
  catch (error) {
    return blocked({treatmentId, qaProfile, errorClass: "qa-profile-missing", reason: error.message, contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }
  if (!fs.existsSync(contactPath) || !fs.statSync(contactPath).isFile()) {
    return blocked({treatmentId, qaProfile, errorClass: "contact-sheet-missing", reason: "current treatment contact sheet is missing", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }
  const resolvedRoot = path.resolve(root);
  const resolvedTemp = path.resolve(os.tmpdir());
  const realPath = fs.realpathSync(contactPath);
  if (!inside(resolvedRoot, realPath) && !inside(resolvedTemp, realPath)) {
    return blocked({treatmentId, qaProfile, errorClass: "contact-sheet-outside-fixture-roots", reason: "contact sheet is outside the repository and bounded fixture temp root", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }

  const routingPath = path.join(root, "build", "config", "llm_routing.json");
  let routing;
  try { routing = JSON.parse(fs.readFileSync(routingPath, "utf8")); }
  catch { return blocked({treatmentId, qaProfile, errorClass: "review-route-invalid", reason: "semantic-frame-review routing is unreadable", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256}); }
  const spec = routing.tasks?.["semantic-frame-review"];
  const requestedOutputTokens = 4000;
  const reviewModels = [...new Set([spec?.model, ...(Array.isArray(spec?.fallbackModels) ? spec.fallbackModels : [])].map(value => String(value || "").trim()).filter(Boolean))];
  const modelOutputCaps = reviewModels.map(model => Number(routing.geminiModelLimits?.[model]?.maxOutputTokens || 0));
  const providerMaxOutputTokens = modelOutputCaps.length && modelOutputCaps.every(value => Number.isSafeInteger(value) && value > 0)
    ? Math.min(...modelOutputCaps)
    : 0;
  let retryOutputTokens = 0;
  try { retryOutputTokens = geminiReviewRetryMaxTokens(requestedOutputTokens, providerMaxOutputTokens); }
  catch { /* route validation below returns a typed BLOCKED row */ }
  if (spec?.provider !== "gemini" || Number(spec?.maxTokens) !== requestedOutputTokens || spec?.mayAccept !== false || spec?.allowModelFallback !== true
      || !reviewModels.length || modelOutputCaps.length !== reviewModels.length || !(providerMaxOutputTokens >= Math.ceil(requestedOutputTokens * 1.35))
      || retryOutputTokens < requestedOutputTokens) {
    return blocked({treatmentId, qaProfile, errorClass: "review-route-invalid", reason: "semantic-frame-review route must use a four-thousand-token first pass, a non-accepting configured fallback chain, and per-model output caps that preserve the doubled retry within thirty-five percent headroom", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }

  const bytes = fs.readFileSync(realPath);
  const observedContactHash = digest(bytes);
  if (contactSheetSha256 && observedContactHash !== contactSheetSha256) {
    return blocked({treatmentId, qaProfile, errorClass: "contact-sheet-hash-mismatch", reason: "contact sheet changed after fixture evidence was recorded", contactSheet: contactLabel, contactSheetSha256, qaProfileSha256});
  }
  const effectiveContactHash = contactSheetSha256 || observedContactHash;
  const prompt = buildTreatmentQaReviewPrompt({treatmentId, qaProfile, profile});
  const routingSha256 = digest(fs.readFileSync(routingPath));
  const effectiveProfileHash = qaProfileSha256 || digest(Buffer.from(JSON.stringify(profile)));
  const reviewCacheIdentity = buildSemanticFrameReviewCacheIdentity({
    contactSheetSha256: effectiveContactHash,
    qaProfile,
    qaProfileSha256: effectiveProfileHash,
    profile,
    routingSha256,
    modelIds: reviewModels,
    prompt,
  });
  const reviewInputSha256 = digest(Buffer.from(JSON.stringify({task: "semantic-frame-review", fixtureEpisode, treatmentId, ...reviewCacheIdentity.identity})));
  const media = [{mimeType: path.extname(realPath).toLowerCase() === ".png" ? "image/png" : "image/jpeg", base64: bytes.toString("base64")}];
  const request = budget => runLlmTask(root, "semantic-frame-review", {
    userText: prompt,
    media,
    jsonMode: true,
    episode: fixtureEpisode,
    transmissionPurpose: "semantic-frame-review",
    requestedOutputTokens: budget,
    providerMaxOutputTokens,
    requestCacheIdentity: reviewCacheIdentity.sha256,
  });

  let result = await request(requestedOutputTokens);
  let retryCount = 0;
  if (truncated(result)) {
    retryCount = 1;
    result = await request(retryOutputTokens);
  }
  const baseRow = {
    treatmentId,
    qaProfile,
    contactSheet: contactLabel,
    contactSheetSha256: effectiveContactHash,
    qaProfileSha256: effectiveProfileHash,
    reviewInputSha256,
    retryCount,
    mayAccept: false,
  };
  if (truncated(result)) {
    return {
      ...baseRow,
      verdict: "BLOCKED",
      passed: false,
      errorClass: "truncated-completion",
      reason: retryCount ? "semantic-frame-review completion was truncated after the doubled output budget" : "semantic-frame-review completion was truncated",
      authoredBy: result?.authoredBy || null,
      usage: result?.usage || null,
      requestId: result?.requestId || result?.completionTelemetry?.requestId || null,
      responseId: result?.responseId || result?.completionTelemetry?.responseId || null,
      routeProvenance: result?.routeProvenance || null,
    };
  }
  if (result?.fallback === true || result?.available === false || !result?.text) {
    return {
      ...baseRow,
      verdict: "BLOCKED",
      passed: false,
      errorClass: result?.errorClass || "provider-error",
      reason: retryCount && truncated(result) ? "semantic-frame-review completion was truncated after the doubled output budget" : result?.reason || "S27 review unavailable",
      authoredBy: null,
      usage: result?.usage || null,
      requestId: result?.requestId || result?.completionTelemetry?.requestId || null,
      responseId: result?.responseId || result?.completionTelemetry?.responseId || null,
    };
  }

  let parsed;
  try { parsed = JSON.parse(result.text); }
  catch (error) {
    return {...baseRow, verdict: "BLOCKED", passed: false, errorClass: "invalid-json", reason: error.message, authoredBy: result.authoredBy || null, usage: result.usage || null, requestId: result.requestId || null, responseId: result.responseId || null};
  }
  const verdict = String(parsed?.verdict || "").toUpperCase();
  const note = String(parsed?.note || "").trim();
  if (!["PASS", "FAIL"].includes(verdict) || !note) {
    return {...baseRow, verdict: "BLOCKED", passed: false, errorClass: "invalid-review-output", reason: "review response did not contain a supported verdict and evidence note", authoredBy: result.authoredBy || null, usage: result.usage || null, requestId: result.requestId || null, responseId: result.responseId || null};
  }
  return {
    ...baseRow,
    verdict,
    passed: verdict === "PASS",
    note,
    authoredBy: result.authoredBy || null,
    usage: result.usage || null,
    cacheHit: Boolean(result.cacheHit),
    requestId: result.requestId || null,
    responseId: result.responseId || null,
    outputBudget: result.outputBudget || null,
    routeProvenance: result.routeProvenance || null,
  };
}
