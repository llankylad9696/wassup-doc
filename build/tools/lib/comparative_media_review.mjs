// BOUNDED COMPARATIVE MEDIA REVIEW (2026-08-17).
//
// This module only builds and validates a multi-image review envelope. It deliberately does not
// score, select, write a ledger row, or infer a verdict. The caller remains responsible for
// running each returned verdict through the existing single-candidate normalizer, ledger key, and
// selection authority. Native video, audio, and action-sensitive evidence must stay on that path.

const DEFAULT_MAX_CANDIDATES = 4;
const DEFAULT_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const IMAGE_MIME = /^image\/(?:jpeg|jpg|png|webp)$/i;

const asId = value => String(value ?? "");

/**
 * Return a deterministic image-only batch, or null when the conservative single-item route must
 * be used. `entries` are expected to contain `{ candidate, mimeType, base64, prompt }`.
 */
export function buildComparativeBatch(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  const maxCandidates = Number.isInteger(options.maxCandidates) && options.maxCandidates > 1
    ? options.maxCandidates : DEFAULT_MAX_CANDIDATES;
  const maxTotalBytes = Number.isFinite(options.maxTotalBytes) && options.maxTotalBytes > 0
    ? options.maxTotalBytes : DEFAULT_MAX_TOTAL_BYTES;
  if (entries.length > maxCandidates) return null;

  const normalized = entries.map((entry, index) => {
    const candidate = entry?.candidate || {};
    const id = asId(candidate.id);
    const mimeType = String(entry?.mimeType || "");
    const base64 = String(entry?.base64 || "");
    return { entry, candidate, id, mimeType, base64, index };
  });
  if (normalized.some(row => !row.id || !IMAGE_MIME.test(row.mimeType) || !row.base64)) return null;
  const ids = normalized.map(row => row.id);
  if (new Set(ids).size !== ids.length) return null;

  // Input order is authored shortlist order and is part of the review contract. Do not sort the
  // media array: the ordinal in the envelope is the only stable mapping some providers preserve.
  let totalBytes = 0;
  for (const row of normalized) {
    const bytes = Buffer.byteLength(row.base64, "base64");
    if (!Number.isFinite(bytes) || bytes <= 0) return null;
    totalBytes += bytes;
  }
  if (totalBytes > maxTotalBytes) return null;

  const userText = [
    "Review the attached candidates comparatively for the same documentary beat.",
    "Return ONLY one JSON object with this exact shape:",
    '{"verdicts":[{"candidateId":"...","verdict":{...single-candidate verdict fields...}}]}',
    "The candidateId must match the attached candidate's ordinal mapping exactly.",
    "Return exactly one verdict for every candidate and no extra candidates.",
    "Do not compare candidates by ordinal text alone: inspect each attached image.",
    ...normalized.map((row, index) => `Candidate ${index + 1} (candidateId=${JSON.stringify(row.id)}):\n${String(row.entry.prompt || "")}`),
  ].join("\n\n");

  return {
    schemaVersion: 1,
    candidateIds: ids,
    totalBytes,
    userText,
    media: normalized.map(row => ({ mimeType: row.mimeType, base64: row.base64 })),
    entries: normalized.map(row => row.entry),
  };
}

/**
 * Strictly parse a comparative response. No array unwrapping, missing-row filling, ID coercion,
 * or verdict repair is allowed: any mismatch must make the caller retry or fall back to the
 * existing single-candidate route.
 */
export function parseComparativeResponse(value, expectedIds) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "comparative response must be a JSON object" };
  }
  if (!Array.isArray(value.verdicts)) {
    return { ok: false, error: "comparative response must contain a verdicts array" };
  }
  const ids = Array.isArray(expectedIds) ? expectedIds.map(asId) : [];
  if (!ids.length || new Set(ids).size !== ids.length) {
    return { ok: false, error: "comparative expectedIds must be a unique non-empty array" };
  }
  if (value.verdicts.length !== ids.length) {
    return { ok: false, error: `comparative response returned ${value.verdicts.length} verdicts for ${ids.length} candidates` };
  }
  const expected = new Set(ids);
  const seen = new Set();
  const byId = new Map();
  for (const row of value.verdicts) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return { ok: false, error: "comparative verdict row is not an object" };
    const id = asId(row.candidateId);
    if (!expected.has(id)) return { ok: false, error: `comparative response returned unknown candidateId ${id}` };
    if (seen.has(id)) return { ok: false, error: `comparative response duplicated candidateId ${id}` };
    if (!row.verdict || typeof row.verdict !== "object" || Array.isArray(row.verdict)) return { ok: false, error: `comparative verdict ${id} is missing its verdict object` };
    seen.add(id);
    byId.set(id, row.verdict);
  }
  if (seen.size !== expected.size) return { ok: false, error: "comparative response omitted a candidate" };
  return { ok: true, verdicts: ids.map(id => ({ candidateId: id, verdict: byId.get(id) })) };
}

export const comparativeMediaReviewLimits = Object.freeze({
  maxCandidates: DEFAULT_MAX_CANDIDATES,
  maxTotalBytes: DEFAULT_MAX_TOTAL_BYTES,
});
