import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const SEMANTIC_QA_SCHEMA_VERSION = 1;

function requireNonEmptyArray(value, field, errors) {
  if (!Array.isArray(value) || value.length === 0) errors.push(`${field} must be a non-empty array`);
}

function validateChapter(chapter, index, errors) {
  if (!isObject(chapter)) {
    errors.push(`renderedChapters[${index}] must be an object`);
    return;
  }
  if (typeof chapter.chapterId !== "string" || !chapter.chapterId.trim()) errors.push(`renderedChapters[${index}].chapterId is required`);
  hashField(chapter.renderHash ?? chapter.mediaSha256, `renderedChapters[${index}].renderHash`, errors);
  if (!Array.isArray(chapter.frames) || chapter.frames.length === 0) errors.push(`renderedChapters[${index}].frames must be a non-empty array`);
  const seenFrameIndices = new Set();
  for (const [frameIndex, frame] of (chapter.frames ?? []).entries()) {
    if (!isObject(frame)) {
      errors.push(`renderedChapters[${index}].frames[${frameIndex}] must be an object`);
      continue;
    }
    if (!Number.isInteger(frame.frameIndex) || frame.frameIndex < 0) errors.push(`renderedChapters[${index}].frames[${frameIndex}].frameIndex must be a non-negative integer`);
    else if (seenFrameIndices.has(frame.frameIndex)) errors.push(`renderedChapters[${index}].frames[${frameIndex}].frameIndex is duplicated`);
    else seenFrameIndices.add(frame.frameIndex);
    hashField(frame.sha256 ?? frame.frameHash, `renderedChapters[${index}].frames[${frameIndex}].sha256`, errors);
  }
}

function validateReview(review, index, errors) {
  if (!isObject(review)) {
    errors.push(`reviews[${index}] must be an object`);
    return;
  }
  if (typeof review.chapterId !== "string" || !review.chapterId.trim()) errors.push(`reviews[${index}].chapterId is required`);
  hashField(review.renderHash, `reviews[${index}].renderHash`, errors);
  if (typeof review.reviewerId !== "string" || !review.reviewerId.trim()) errors.push(`reviews[${index}].reviewerId is required`);
  if (!Array.isArray(review.frameChecks)) errors.push(`reviews[${index}].frameChecks must be an array`);
  const seenFrameChecks = new Set();
  for (const [checkIndex, frameIndex] of (review.frameChecks ?? []).entries()) {
    if (!Number.isInteger(frameIndex) || frameIndex < 0) errors.push(`reviews[${index}].frameChecks[${checkIndex}] must be a non-negative integer`);
    else if (seenFrameChecks.has(frameIndex)) errors.push(`reviews[${index}].frameChecks[${checkIndex}] is duplicated`);
    else seenFrameChecks.add(frameIndex);
  }
  if (!["pass", "fail"].includes(review.decision)) errors.push(`reviews[${index}].decision must be pass or fail`);
  if (!Array.isArray(review.findings)) errors.push(`reviews[${index}].findings must be an array`);
  if (review.decision === "pass" && (review.findings ?? []).length > 0) errors.push(`reviews[${index}] pass cannot contain findings`);
}

export function validateSemanticQaInput(input = {}) {
  const errors = [];
  baseInput(input, "S27", errors);
  requireSucceeded(input.route, "S26", "route", errors);
  requireSucceeded(input.storyboard, "S21", "storyboard", errors);
  if (input.storyboard?.locked !== true) errors.push("storyboard must be locked");
  requireSucceeded(input.assembly, "S25", "assembly", errors);
  if (typeof input.producerId !== "string" || !input.producerId.trim()) errors.push("producerId is required");
  if (typeof input.reviewerId !== "string" || !input.reviewerId.trim()) errors.push("reviewerId is required");
  if (input.producerId === input.reviewerId) errors.push("producerId and reviewerId must differ");
  requireNonEmptyArray(input.renderedChapters, "renderedChapters", errors);
  for (const [index, chapter] of (input.renderedChapters ?? []).entries()) validateChapter(chapter, index, errors);
  requireNonEmptyArray(input.reviews, "reviews", errors);
  for (const [index, review] of (input.reviews ?? []).entries()) validateReview(review, index, errors);
  for (const [index, review] of (input.reviews ?? []).entries()) {
    if (review?.reviewerId !== input.reviewerId) errors.push(`reviews[${index}].reviewerId must match the current reviewerId`);
  }
  hashField(input.storyboard?.storyboardHash, "storyboard.storyboardHash", errors);
  return { valid: errors.length === 0, errors };
}

export function validateSemanticQaOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== SEMANTIC_QA_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S27") errors.push("stageId must be S27");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (output.completeCoverage !== true) errors.push("completeCoverage must be true");
  if (output.zeroFails !== true) errors.push("zeroFails must be true");
  hashField(output.semanticQaHash, "semanticQaHash", errors);
  return { valid: errors.length === 0, errors };
}
