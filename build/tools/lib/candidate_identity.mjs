import crypto from "node:crypto";

// Candidate identity is deliberately independent of materialized bytes. At S12 the source has
// not been downloaded yet, so the only truthful stable identity is the provider/source tuple.
// Keep the four-key shape and sorted-key serialization in one helper for producers and mappers.
function valueOrNull(value) {
  return value == null || value === "" ? null : value;
}

export function candidateIdentityFields(candidate = {}) {
  const sourceUrl = candidate.sourceUrl ?? candidate.recordUrl ?? null;
  return {
    mediaType: valueOrNull(candidate.mediaType),
    provider: valueOrNull(candidate.provider),
    providerAssetId: valueOrNull(candidate.providerAssetId ?? candidate.providerId),
    sourceUrl: valueOrNull(sourceUrl),
  };
}

export function canonicalCandidateIdentity(candidate = {}) {
  return JSON.stringify(candidateIdentityFields(candidate));
}

export function candidateIdentitySha256(candidate = {}) {
  return crypto.createHash("sha256").update(canonicalCandidateIdentity(candidate)).digest("hex");
}
