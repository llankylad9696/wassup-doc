import crypto from "node:crypto";

// What makes two CandidateV2 records the same media asset. Query-bound fields (requestHash, provenance.queryVariantId,
// retrievedAt, relevance) legitimately differ when the same asset arrives from a live search and from the shot bank.
export function candidateAssetIdentity(row) {
  return {providerId: row?.providerId, providerItemId: row?.providerItemId, mediaType: row?.mediaType, sourceUrl: row?.sourceUrl,
    directUrl: row?.directUrl, contentHash: row?.contentHash, rights: row?.rights};
}
export function sameCandidateAsset(a, b) {
  const hash = row => crypto.createHash("sha256").update(JSON.stringify(candidateAssetIdentity(row))).digest("hex");
  return hash(a) === hash(b);
}
