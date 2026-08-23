import path from "node:path";
import {localFileAnalysis} from "./analysis_envelope.mjs";

export function localCandidatePath(candidate) {
  return [candidate?.localReviewMedia, candidate?.localPreview, candidate?.downloadUrl]
    .map(value => typeof value === "string" ? value.trim() : "")
    .find(value => value && !/^https?:\/\//i.test(value)) || null;
}

export function createLocalCandidateAnalyzer({root = process.cwd(), maxBytes = 32 * 1024 * 1024} = {}) {
  const byPath = new Map();
  const analysisFor = (candidate) => {
    const filePath = localCandidatePath(candidate);
    if (!filePath) return null;
    const cacheKey = path.resolve(root, filePath);
    if (byPath.has(cacheKey)) return byPath.get(cacheKey);
    const result = localFileAnalysis({root, filePath, maxBytes, operation: "candidate-byte-identity", contract: {stage: "S13-shortlist", reducer: "asset-reuse-v1"}});
    const value = result.ok ? {contentHash: result.value.contentHash, bytes: result.value.bytes, path: result.value.path, status: "ok"} : null;
    byPath.set(cacheKey, value);
    return value;
  };
  const assetKey = (candidate) => candidate?.localAnalysis?.contentHash
    ? `content:${candidate.localAnalysis.contentHash}`
    : `candidate:${String(candidate?.id || "")}`;
  return {analysisFor, assetKey};
}
