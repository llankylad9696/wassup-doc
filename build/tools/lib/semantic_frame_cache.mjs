import crypto from "node:crypto";

export const SEMANTIC_FRAME_EXTRACTION_CONTRACT = "semantic-frame-extraction-v2";

const text = value => String(value ?? "").trim();
const finite = value => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

/**
 * Bind one extracted semantic-QA frame to the exact rendered chapter bytes, local timestamp,
 * timing window, beat intent, and extractor contract. Metadata-only review-sheet fields such as
 * generatedAt and producerRunId are deliberately excluded so an unchanged extraction can survive
 * a supervisor restart without invalidating already-earned review evidence.
 */
export function semanticFrameExtractionIdentity({
  beat,
  frame,
  chapter,
  chapterRenderSha256,
  window,
  midpoint,
  localTimestamp,
  intent,
  contract = SEMANTIC_FRAME_EXTRACTION_CONTRACT,
} = {}) {
  const normalizedWindow = Array.isArray(window) ? window.map(Number) : [];
  if (!text(beat) || !text(frame) || !text(chapter) || !/^[a-f0-9]{64}$/i.test(text(chapterRenderSha256)) ||
      normalizedWindow.length !== 2 || !normalizedWindow.every(Number.isFinite) ||
      !finite(midpoint) || !finite(localTimestamp) || !text(contract)) {
    throw new Error("semantic frame extraction identity is incomplete");
  }
  return digest({
    contract: text(contract),
    beat: text(beat),
    frame: text(frame).replaceAll("\\", "/"),
    chapter: text(chapter),
    chapterRenderSha256: text(chapterRenderSha256).toLowerCase(),
    window: normalizedWindow,
    midpoint: Number(midpoint),
    localTimestamp: Number(localTimestamp),
    intent: canonical(intent || {}),
  });
}

/** Reuse requires both the immutable extraction identity and the current on-disk frame hash. */
export function reusableSemanticFrameRow({priorRow, expectedRow, currentFrameSha256} = {}) {
  if (!priorRow || !expectedRow || typeof priorRow !== "object" || typeof expectedRow !== "object") return false;
  const currentHash = text(currentFrameSha256).toLowerCase();
  return /^[a-f0-9]{64}$/.test(currentHash) &&
    text(priorRow.beat) === text(expectedRow.beat) &&
    text(priorRow.frame).replaceAll("\\", "/") === text(expectedRow.frame).replaceAll("\\", "/") &&
    text(priorRow.extractionInputSha256).toLowerCase() === text(expectedRow.extractionInputSha256).toLowerCase() &&
    text(priorRow.frameSha256).toLowerCase() === currentHash;
}

export function semanticFrameSourceProjectionMatches(priorSheet, {episode, sourceHashes, frames} = {}) {
  if (!priorSheet || text(priorSheet.episode) !== text(episode) || !Array.isArray(priorSheet.frames) || !Array.isArray(frames)) return false;
  return digest(priorSheet.sourceHashes || {}) === digest(sourceHashes || {}) &&
    digest(priorSheet.frames) === digest(frames);
}
