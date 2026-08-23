import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {syncS15WorkOrders} from "./work_orders.mjs";

export const S15_RECOVERY_CONTINUATION_SCHEMA_VERSION = 1;
export const S15_RECOVERY_CONTINUATION_PATH = "assets/history/_review/typed_review_gap_recovery.continuation.json";
export const S15_RECOVERY_CONTINUATION_PURPOSE = "candidate-review";
export const S15_RECOVERY_CONTINUATION_ID = "S15R-EP002-bb48198d-8539db52-6ddc62bc";
export const S15_RECOVERY_CONTINUATION_BATCH = "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc";
export const S15_RECOVERY_CONTINUATION_GAP_SHA256 = "8539db52ac560dfe4ebfa8be45dea444a42c5bb59b3c7e238f4a5dd6d248eccc";
export const S15_RECOVERY_CONTINUATION_FRONTIER = "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";

const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const objectSha256 = value => sha256(JSON.stringify(canonical(value)));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const assertInside = (root, relativePath) => {
  const base = path.resolve(root);
  const target = path.resolve(root, String(relativePath || ""));
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) throw new Error(`S15 continuation path escapes repository: ${relativePath}`);
  return target;
};

function freshRecoveryToken() {
  return `s15-recovery-${crypto.randomBytes(24).toString("hex")}`;
}

function normalizeCandidateIds(value) {
  if (Array.isArray(value)) return [...new Set(value.map(item => String(item || "").trim()).filter(Boolean))].sort();
  if (typeof value === "string") return [...new Set(value.split(/\s+/).map(item => item.trim()).filter(Boolean))].sort();
  return [];
}

function artifactForCandidate(root, candidate) {
  const artifactSha256 = String(candidate?.reviewEvidence?.artifactSha256 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(artifactSha256)) throw new Error(`S15 continuation candidate ${candidate?.id || "unknown"} lacks a hash-bound review artifact`);
  if (String(candidate.reviewEvidence?.batchHash || "") !== String(candidate.__continuationBatchHash))
    throw new Error(`S15 continuation candidate ${candidate.id} review evidence belongs to a different batch`);
  const artifactPath = candidate.mediaType === "video"
    ? (candidate.localStrip || candidate.localReviewMedia || candidate.localPreview)
    : (candidate.localPreview || candidate.localStrip || candidate.localReviewMedia);
  if (!artifactPath) throw new Error(`S15 continuation candidate ${candidate.id} has no review artifact path`);
  const absolute = assertInside(root, String(artifactPath).replaceAll("\\", "/"));
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error(`S15 continuation review artifact is missing: ${artifactPath}`);
  const actualSha256 = sha256(fs.readFileSync(absolute));
  if (actualSha256 !== artifactSha256) throw new Error(`S15 continuation review artifact hash mismatch: ${artifactPath}`);
  return {path: relative(root, absolute), sha256: actualSha256};
}

function normalizeQueue(root, queueName, rows, candidates, batchHash) {
  return (Array.isArray(rows) ? rows : []).map(row => {
    const allocationId = String(row?.allocationId || row?.name || "").trim();
    if (!allocationId) throw new Error(`S15 continuation ${queueName} row requires an allocation id`);
    const item = candidates.items?.[allocationId];
    if (!item || typeof item !== "object") throw new Error(`S15 continuation allocation is missing from current candidates: ${allocationId}`);
    const mediaType = String(row?.mediaType || item.mediaType || "").trim().toLowerCase();
    if (!["image", "video"].includes(mediaType) || mediaType !== String(item.mediaType || "").toLowerCase()) throw new Error(`S15 continuation media type mismatch: ${allocationId}`);
    if (queueName === "actionWindow" && mediaType !== "video") throw new Error(`S15 continuation action-window allocation must be video: ${allocationId}`);
    if (row?.batchHash && String(row.batchHash) !== batchHash) throw new Error(`S15 continuation allocation belongs to a different batch: ${allocationId}`);
    // A shortlist can contain the same provider identity more than once when distinct query
    // variants were retained. Prefer the first occurrence whose current artifact is actually
    // hash-valid; the last lexical duplicate is not necessarily the materialized one.
    const byId = new Map();
    for (const candidate of (Array.isArray(item.candidates) ? item.candidates : []).filter(candidate => candidate?.id)) {
      const key = String(candidate.id);
      const existing = byId.get(key);
      if (!existing) { byId.set(key, [candidate]); continue; }
      existing.push(candidate);
    }
    const candidateIds = normalizeCandidateIds(row?.candidateIds ?? row?.shortlistCandidateIds);
    if (!candidateIds.length) throw new Error(`S15 continuation ${queueName} row ${allocationId} requires exact candidate ids`);
    const artifacts = candidateIds.map(candidateId => {
      const options = byId.get(candidateId) || [];
      if (!options.length) throw new Error(`S15 continuation candidate ${candidateId} is not in current allocation ${allocationId}`);
      const candidate = options.find(option => {
        if (String(option.mediaType || "").toLowerCase() !== mediaType) return false;
        try {
          artifactForCandidate(root, {...option, __continuationBatchHash: batchHash});
          return true;
        } catch { return false; }
      }) || options[0];
      if (String(candidate.mediaType || "").toLowerCase() !== mediaType) throw new Error(`S15 continuation candidate media type mismatch: ${candidateId}`);
      const bound = {...candidate, __continuationBatchHash: batchHash};
      return {candidateId, ...artifactForCandidate(root, bound)};
    });
    return {
      allocationId,
      name: allocationId,
      candidateIds,
      mediaType,
      reason: String(row?.reason || row?.normalizedReason || "").slice(0, 500),
      normalizedReason: String(row?.normalizedReason || (queueName === "actionWindow" ? "ACTION_WINDOW_MISSING" : "REVIEW_NOT_COMPLETED")),
      actionRequired: queueName === "actionWindow",
      artifacts,
      batchHash,
    };
  }).sort((a, b) => a.allocationId.localeCompare(b.allocationId));
}

function readInputs({root, episode, candidatesPath, gapsPath, typedRecoveryPath, expectedBatchHash, expectedGapSha256}) {
  const candidatesFile = assertInside(root, candidatesPath);
  const gapsFile = assertInside(root, gapsPath);
  const typedFile = assertInside(root, typedRecoveryPath);
  const candidates = readJson(candidatesFile);
  const gaps = readJson(gapsFile);
  const typed = readJson(typedFile);
  if (String(candidates.episode || "").toUpperCase() !== episode || String(gaps.episode || "").toUpperCase() !== episode || String(typed.episode || "").toUpperCase() !== episode)
    throw new Error("S15 continuation inputs are not bound to the requested episode");
  if (!candidates.batchHash || candidates.batchHash !== gaps.batchHash || candidates.batchHash !== typed.batchHash || candidates.batchHash !== expectedBatchHash)
    throw new Error("S15 continuation inputs do not share one current batch hash");
  if (sha256(fs.readFileSync(gapsFile)) !== expectedGapSha256)
    throw new Error("S15 continuation gaps file is not the current hash-bound review frontier");
  return {candidatesFile, gapsFile, typedFile, candidates, gaps, typed};
}

/**
 * Reconcile the current immutable S14/S15 evidence into a fresh exact continuation.
 * This function only reads candidate/gap/recovery inputs, then uses the canonical work-order
 * synchronizer for its one durable write. It never enables provider transmission or changes job state.
 */
export function createS15RecoveryContinuation({
  root = process.cwd(),
  episode = "EP002",
  jobId,
  candidatesPath = "assets/history/_review/candidates.json",
  gapsPath = "assets/history/_review/shortlist_gaps.json",
  typedRecoveryPath = "assets/history/_review/typed_review_gap_recovery.json",
  manifestPath = S15_RECOVERY_CONTINUATION_PATH,
  recoveryId = S15_RECOVERY_CONTINUATION_ID,
  purpose = S15_RECOVERY_CONTINUATION_PURPOSE,
  frontierDigest = S15_RECOVERY_CONTINUATION_FRONTIER,
  expectedBatchHash = S15_RECOVERY_CONTINUATION_BATCH,
  expectedGapSha256 = S15_RECOVERY_CONTINUATION_GAP_SHA256,
  tokenFactory = freshRecoveryToken,
  now = () => new Date().toISOString(),
} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (normalizedEpisode !== "EP002") throw new Error("S15 continuation producer is currently scoped to EP002");
  if (!jobId) throw new Error("S15 continuation producer requires the canonical job id");
  if (recoveryId !== S15_RECOVERY_CONTINUATION_ID || purpose !== S15_RECOVERY_CONTINUATION_PURPOSE || frontierDigest !== S15_RECOVERY_CONTINUATION_FRONTIER)
    throw new Error("S15 continuation identity does not match the Sol-authorized exact EP002 frontier");
  if (!/^[a-f0-9]{64}$/.test(String(frontierDigest))) throw new Error("S15 continuation frontier digest is malformed");
  const input = readInputs({root, episode: normalizedEpisode, candidatesPath, gapsPath, typedRecoveryPath, expectedBatchHash, expectedGapSha256});
  const oldToken = String(input.typed.workOrders?.frontierToken || input.typed.workOrders?.seal?.token || "");
  const recoveryToken = String(tokenFactory() || "").trim();
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(recoveryToken) || recoveryToken === oldToken) throw new Error("S15 continuation requires a fresh recovery token");
  const queues = {
    ambiguousReview: normalizeQueue(root, "ambiguousReview", input.typed.queues?.ambiguousReview, input.candidates, input.candidates.batchHash),
    actionWindow: normalizeQueue(root, "actionWindow", input.typed.queues?.actionWindow, input.candidates, input.candidates.batchHash),
  };
  const rows = [...queues.ambiguousReview, ...queues.actionWindow];
  if (!rows.length) throw new Error("S15 continuation requires a non-empty exact typed frontier");
  const names = new Set(rows.map(row => row.allocationId));
  const gapNames = new Set((Array.isArray(input.gaps.gaps) ? input.gaps.gaps : []).map(gap => String(gap?.name || "").trim()).filter(Boolean));
  if (names.size !== gapNames.size || [...gapNames].some(name => !names.has(name))) throw new Error("S15 continuation queues do not cover the current gap frontier exactly");
  const normalizedQueues = {
    ambiguousReview: queues.ambiguousReview.map(({artifacts, ...row}) => row),
    actionWindow: queues.actionWindow.map(({artifacts, ...row}) => row),
  };
  const store = syncS15WorkOrders({root, episode: normalizedEpisode, jobId, batchHash: input.candidates.batchHash, queues: normalizedQueues, recoveryId, recoveryToken, purpose, frontierDigest});
  const orderIds = Object.values(store.orders).filter(order => order?.inputs?.recoveryId === recoveryId && order?.inputs?.recoveryToken === recoveryToken).map(order => order.id).sort();
  if (!orderIds.length) throw new Error("S15 continuation work-order synchronization produced no identity-bound orders");
  const workOrderDigest = objectSha256(orderIds);
  const manifest = {
    schemaVersion: S15_RECOVERY_CONTINUATION_SCHEMA_VERSION,
    kind: "s15-exact-recovery-continuation",
    status: "prepared",
    episode: normalizedEpisode,
    stage: "S15",
    purpose,
    recoveryId,
    recoveryToken,
    frontierDigest,
    batchHash: input.candidates.batchHash,
    gapSha256: sha256(fs.readFileSync(input.gapsFile)),
    source: {candidates: relative(root, input.candidatesFile), gaps: relative(root, input.gapsFile), priorRecovery: relative(root, input.typedFile)},
    queues: normalizedQueues,
    frontier: {allocationCount: rows.length, candidateCount: rows.reduce((total, row) => total + row.candidateIds.length, 0), pairCount: rows.reduce((total, row) => total + row.candidateIds.length, 0)},
    workOrders: {path: relative(root, path.join(root, "production", "jobs", jobId, "work_orders.json")), ids: orderIds, orderCount: orderIds.length, orderDigest: workOrderDigest, readyCount: Object.values(store.orders).filter(order => order?.status === "ready" && order?.inputs?.recoveryToken === recoveryToken).length},
    transmission: {authorized: false, provider: null, scope: null},
    createdAt: now(),
  };
  return {manifest, store, manifestPath: relative(root, assertInside(root, manifestPath))};
}

export function writeS15RecoveryContinuation({root = process.cwd(), ...options} = {}) {
  const result = createS15RecoveryContinuation({root, ...options});
  const file = assertInside(root, options.manifestPath || S15_RECOVERY_CONTINUATION_PATH);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(result.manifest, null, 2)}\n`);
  fs.renameSync(temp, file);
  return {...result, manifestPath: relative(root, file), manifestSha256: sha256(fs.readFileSync(file))};
}
