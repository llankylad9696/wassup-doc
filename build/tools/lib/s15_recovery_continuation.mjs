import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {syncS15WorkOrders} from "./work_orders.mjs";
import {OMNIROUTE_CONTRACT, OMNIROUTE_LUNA_MODEL, OMNIROUTE_SOL_MODEL} from "./omniroute_client.mjs";
import {assertInside as assertContainedPath} from "./files.mjs";

export const S15_RECOVERY_CONTINUATION_SCHEMA_VERSION = 1;
export const S15_RECOVERY_CONTINUATION_PATH = "assets/history/_review/typed_review_gap_recovery.continuation.json";
export const S15_RECOVERY_CONTINUATION_PURPOSE = "candidate-review";
// Preserved one-off recovery identity for the current real production lane. These values are the
// immutable identity of the already-issued Grocery Verdict EP002 recovery; restored-residual
// compatibility adapters import them, while fresh episode/channel continuations derive their own
// identity from current durable workspace state.
export const S15_RECOVERY_CONTINUATION_EPISODE = "EP002";
export const S15_RECOVERY_CONTINUATION_ID = `S15R-${S15_RECOVERY_CONTINUATION_EPISODE}-bb48198d-8539db52-6ddc62bc`;
export const S15_RECOVERY_CONTINUATION_BATCH = "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc";
export const S15_RECOVERY_CONTINUATION_GAP_SHA256 = "8539db52ac560dfe4ebfa8be45dea444a42c5bb59b3c7e238f4a5dd6d248eccc";
export const S15_RECOVERY_CONTINUATION_FRONTIER = "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";
export const S15_RECOVERY_IDENTITY_MODE_LEGACY_GROCERY_EP002 = "legacy-grocery-ep002-v1";
export const S15_RECOVERY_IDENTITY_MODE_DERIVED = "derived-workspace-exact-v1";
// The bounded successor route is deliberately explicit.  It is a free, qualified reviewer lane;
// no Qwen/AgentRouter/Orca or paid provider is implied by an exact recovery order.
export const S15_RECOVERY_PROVIDER_ROUTE = Object.freeze({
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  task: "media-review",
});
// Action-window orders use the dedicated qualified temporal identity. Flash-Lite remains the
// image/strip scorecard lane, but it is not a substitute for native temporal adjudication.
export const S15_RECOVERY_TEMPORAL_PROVIDER_ROUTE = Object.freeze({
  provider: "gemini",
  model: "gemini-3.1-flash-live-preview",
  task: "media-review",
  requestedCapability: "temporal-video-review",
  adapterContractVersion: "gemini-live-temporal-review-v1",
});

const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const objectSha256 = value => sha256(JSON.stringify(canonical(value)));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");

function maybeJson(file) {
  try { return fs.existsSync(file) && fs.statSync(file).isFile() ? readJson(file) : null; }
  catch { return null; }
}

function channelNameFromMarkdown(file) {
  try {
    const match = fs.readFileSync(file, "utf8").match(/^[-*]\s*Name:\s*(.+?)\s*$/m);
    return match ? String(match[1]).trim() : null;
  } catch { return null; }
}

/**
 * Channel/episode context is workspace-owned data, not a global runtime default.  Keep this
 * projection deliberately small and deterministic so exact S15 recovery can bind one workspace
 * without importing Grocery semantics into the generic work-order machinery.
 */
export function s15RecoveryWorkspaceContext(root = process.cwd(), episode = null) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  const intake = normalizedEpisode ? maybeJson(path.join(root, "build", "intake", `${normalizedEpisode}.json`)) : null;
  const intelligence = maybeJson(path.join(root, "build", "intelligence", "channel_profile.json"));
  const profileChannel = channelNameFromMarkdown(path.join(root, "production", "CHANNEL_PROFILE.md"));
  const intakeChannel = String(intake?.channel || intake?.profile?.channel || "").trim() || null;
  return {
    episode: normalizedEpisode || null,
    channel: intakeChannel || profileChannel || null,
    intakeChannel,
    profileChannel,
    nicheId: String(intelligence?.niche_id || "").trim() || null,
    domainStrategy: intelligence?.domain_strategy == null ? null : (String(intelligence.domain_strategy).trim() || null),
    profileSha256: String(intake?.profile?.sha256 || "").trim().toLowerCase() || null,
  };
}

/**
 * The fixed EP002 identity is a compatibility adapter for preserved Grocery Verdict evidence,
 * not an episode-number feature flag.  A real workspace that declares another channel/domain may
 * never inherit it merely because that channel also happens to be producing its EP002.
 *
 * Old low-level fixtures predate channel-context receipts and intentionally contain no channel
 * data; keep those mechanical tests admissible while real initialized workspaces fail closed on
 * an explicit foreign identity.
 */
export function legacyGroceryEp002RecoveryScopeEligible({root = process.cwd(), episode = null} = {}) {
  if (String(episode || "").toUpperCase() !== S15_RECOVERY_CONTINUATION_EPISODE) return false;
  const context = s15RecoveryWorkspaceContext(root, episode);
  const explicitChannels = [context.intakeChannel, context.profileChannel].filter(Boolean);
  if (explicitChannels.some(value => value !== "Grocery Verdict")) return false;
  if (context.nicheId && context.nicheId !== "grocery-label-investigation") return false;
  if (context.domainStrategy && context.domainStrategy !== "grocery-label-investigation") return false;
  return explicitChannels.length > 0 || (!context.nicheId && !context.domainStrategy);
}

function recoveryQueueIdentity(queues = {}) {
  const project = (queueName, rows) => (Array.isArray(rows) ? rows : []).map(row => ({
    allocationId: String(row?.allocationId || row?.name || ""),
    candidateIds: [...new Set((row?.candidateIds || row?.shortlistCandidateIds || []).map(String))].sort(),
    // Source documents are reviewed through materialized image previews.  The identity must
    // hash the provider-bound modality, not the source label, otherwise create() derives one
    // frontier from `document` while the persisted manifest validates another from `image`.
    mediaType: String(row?.mediaType || "").trim().toLowerCase() === "document"
      ? "image"
      : String(row?.mediaType || "").trim().toLowerCase(),
    normalizedReason: String(row?.normalizedReason || ""),
    actionRequired: queueName === "actionWindow",
  })).sort((a, b) => a.allocationId.localeCompare(b.allocationId));
  return {
    ambiguousReview: project("ambiguousReview", queues.ambiguousReview),
    actionWindow: project("actionWindow", queues.actionWindow),
  };
}

/** Derive a fresh exact-S15 identity from current episode/batch/gap/workspace data. */
export function deriveS15RecoveryIdentity({root = process.cwd(), episode, batchHash, gapSha256, purpose = S15_RECOVERY_CONTINUATION_PURPOSE, queues = {}} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  const batch = String(batchHash || "").toLowerCase();
  const gap = String(gapSha256 || "").toLowerCase();
  if (!/^EP\d{3,}$/.test(normalizedEpisode) || !/^[a-f0-9]{64}$/.test(batch) || !/^[a-f0-9]{64}$/.test(gap))
    throw new Error("derived S15 continuation identity requires EP### plus current batch/gap hashes");
  const workspaceContext = s15RecoveryWorkspaceContext(root, normalizedEpisode);
  const projection = {
    schemaVersion: 1,
    kind: S15_RECOVERY_IDENTITY_MODE_DERIVED,
    episode: normalizedEpisode,
    stage: "S15",
    purpose,
    batchHash: batch,
    gapSha256: gap,
    workspaceContext,
    queues: recoveryQueueIdentity(queues),
  };
  const frontierDigest = objectSha256(projection);
  return {
    identityMode: S15_RECOVERY_IDENTITY_MODE_DERIVED,
    recoveryId: `S15R-${normalizedEpisode}-${batch.slice(0, 8)}-${gap.slice(0, 8)}-${frontierDigest.slice(0, 8)}`,
    frontierDigest,
    workspaceContext,
  };
}

export function isLegacyGroceryEp002RecoveryIdentity(manifest = {}) {
  return manifest?.episode === "EP002" && manifest?.batchHash === S15_RECOVERY_CONTINUATION_BATCH &&
    manifest?.recoveryId === S15_RECOVERY_CONTINUATION_ID && manifest?.frontierDigest === S15_RECOVERY_CONTINUATION_FRONTIER;
}

export function validateS15RecoveryManifestIdentity({root = process.cwd(), job = null, manifest = null} = {}) {
  const episode = String(job?.episode || manifest?.episode || "").toUpperCase();
  if (!manifest || manifest.episode !== episode) return {ok: false, reason: "S15 continuation episode identity is foreign"};
  if (isLegacyGroceryEp002RecoveryIdentity(manifest)) {
    if (!legacyGroceryEp002RecoveryScopeEligible({root, episode}))
      return {ok: false, reason: "legacy Grocery Verdict EP002 continuation is foreign to this channel workspace"};
    return {ok: true, mode: S15_RECOVERY_IDENTITY_MODE_LEGACY_GROCERY_EP002};
  }
  if (manifest.identityMode !== S15_RECOVERY_IDENTITY_MODE_DERIVED)
    return {ok: false, reason: "S15 continuation has no recognized derived or legacy identity mode"};
  let expected;
  try {
    expected = deriveS15RecoveryIdentity({root, episode, batchHash: manifest.batchHash, gapSha256: manifest.gapSha256, purpose: manifest.purpose, queues: manifest.queues});
  } catch (error) { return {ok: false, reason: error.message}; }
  if (manifest.recoveryId !== expected.recoveryId || String(manifest.frontierDigest || "").toLowerCase() !== expected.frontierDigest)
    return {ok: false, reason: "derived S15 continuation identity does not match current episode/batch/gap/context scope"};
  if (objectSha256(manifest.workspaceContext || {}) !== objectSha256(expected.workspaceContext || {}))
    return {ok: false, reason: "derived S15 continuation workspace context changed"};
  return {ok: true, mode: S15_RECOVERY_IDENTITY_MODE_DERIVED, expected};
}
const assertInside = (root, relativePath) => {
  const target = path.resolve(root, String(relativePath || ""));
  try { return assertContainedPath(root, target); }
  catch (error) {
    if (/Path escapes project root/.test(String(error?.message || ""))) throw new Error(`S15 continuation path escapes repository: ${relativePath}`);
    throw error;
  }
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

function normalizeQueue(root, queueName, rows, candidates, batchHash, providerRoute = S15_RECOVERY_PROVIDER_ROUTE, identity = {}) {
  return (Array.isArray(rows) ? rows : []).map(row => {
    const allocationId = String(row?.allocationId || row?.name || "").trim();
    if (!allocationId) throw new Error(`S15 continuation ${queueName} row requires an allocation id`);
    const item = candidates.items?.[allocationId];
    if (!item || typeof item !== "object") throw new Error(`S15 continuation allocation is missing from current candidates: ${allocationId}`);
    const sourceMediaType = String(row?.mediaType || item.mediaType || "").trim().toLowerCase();
    // Documentary source records are reviewed through their materialized image preview. Keep
    // the source record's mediaType intact in candidates.json, but use the image modality for
    // the provider-bound continuation contract.
    const mediaType = sourceMediaType === "document" ? "image" : sourceMediaType;
    const itemReviewMediaType = String(item.mediaType || "").trim().toLowerCase() === "document" ? "image" : String(item.mediaType || "").trim().toLowerCase();
    if (!["image", "video"].includes(mediaType) || mediaType !== itemReviewMediaType) throw new Error(`S15 continuation media type mismatch: ${allocationId}`);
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
        const optionReviewMediaType = String(option.mediaType || "").toLowerCase() === "document" ? "image" : String(option.mediaType || "").toLowerCase();
        if (optionReviewMediaType !== mediaType) return false;
        try {
          artifactForCandidate(root, {...option, __continuationBatchHash: batchHash});
          return true;
        } catch { return false; }
      }) || options[0];
      const candidateReviewMediaType = String(candidate.mediaType || "").toLowerCase() === "document" ? "image" : String(candidate.mediaType || "").toLowerCase();
      if (candidateReviewMediaType !== mediaType) throw new Error(`S15 continuation candidate media type mismatch: ${candidateId}`);
      const bound = {...candidate, __continuationBatchHash: batchHash};
      return {candidateId, ...artifactForCandidate(root, bound)};
    });
    const rubric = {
      mustShow: Array.isArray(item.mustShow) ? item.mustShow : [],
      mustAvoid: Array.isArray(item.mustAvoid) ? item.mustAvoid : [],
      visualIntent: item.visualIntent || null,
      narrativeContext: item.narrativeContext || null,
      actionRequirement: item.actionRequirement || null,
      mediaType,
    };
    const idempotencyKey = `s15-review:${identity.recoveryId || S15_RECOVERY_CONTINUATION_ID}:${identity.frontierDigest || S15_RECOVERY_CONTINUATION_FRONTIER}:${allocationId}:${sha256(JSON.stringify(candidateIds)).slice(0, 20)}`;
    const requestedRoute = row?.providerRoute || providerRoute || S15_RECOVERY_PROVIDER_ROUTE;
    const resolvedRoute = queueName === "actionWindow"
      ? {...requestedRoute, ...S15_RECOVERY_TEMPORAL_PROVIDER_ROUTE}
      : {...requestedRoute, requestedCapability: "image-semantic"};
    return {
      allocationId,
      name: allocationId,
      candidateIds,
      mediaType,
      reason: String(row?.reason || row?.normalizedReason || "").slice(0, 500),
      normalizedReason: String(row?.normalizedReason || (queueName === "actionWindow" ? "ACTION_WINDOW_MISSING" : "REVIEW_NOT_COMPLETED")),
      actionRequired: queueName === "actionWindow",
      artifacts,
      rubric,
      // Action-window work is allowed to use the prior evidence as a starting point, but must
      // produce a fresh temporal verdict before S15 can advance.
      priorEvidence: queueName === "actionWindow" ? {candidateIds: artifacts.map(artifact => artifact.candidateId), artifacts} : null,
      providerRoute: resolvedRoute,
      idempotencyKey,
      batchHash,
    };
  }).sort((a, b) => a.allocationId.localeCompare(b.allocationId));
}

// Only these durable gap classifications authorize a provider-bound S15
// continuation.  Assignment, semantic, rights and other non-inference gaps
// remain solver/source work and must not be smuggled into a review queue merely
// because they happen to be present in the current gap document.
function inferenceQueueForGap(gap = {}) {
  // The supervisor's typed projection is the authoritative normalization for the
  // current gap. Honor it before re-deriving from the raw gap prose so a durable
  // ACTION_WINDOW_MISSING classification cannot be collapsed back to the generic
  // REVIEW_NOT_COMPLETED queue during continuation validation.
  const normalizedReason = String(gap?.normalizedReason || "").trim().toUpperCase().replaceAll("-", "_");
  if (normalizedReason === "ACTION_WINDOW_MISSING") return "actionWindow";
  if (normalizedReason === "REVIEW_NOT_COMPLETED") return "ambiguousReview";
  const classification = typeof gap?.classification === "object"
    ? gap.classification?.kind
    : gap?.classification;
  const rawKind = String(classification || gap?.kind || "").trim().toLowerCase().replaceAll("_", "-");
  const kind = rawKind.toUpperCase();
  const reason = String(gap?.reason || "").trim().toUpperCase();
  // An explicit durable classification outranks prose in the reason.  An
  // assignment conflict can mention a short usable window while still being
  // solver-only; it must never become a temporal provider unit.
  if (rawKind === "global-assignment-conflict" || rawKind === "assignment-conflict" ||
      rawKind === "assignment-or-reuse" || rawKind === "reuse-conflict" ||
      rawKind === "semantic-exhausted" || rawKind === "semantic-gap" ||
      rawKind === "semantic-floor-failure" || rawKind === "review-failed") {
    if (rawKind === "review-failed" && reason === "GEMINI LIVE DID NOT PRODUCE A VALID ACTION WINDOW") return "actionWindow";
    return null;
  }
  if (rawKind === "action-window-missing" || rawKind === "video-action-window-missing" || reason === "ACTION_WINDOW_MISSING") {
    return "actionWindow";
  }
  if (rawKind === "review-not-completed" || reason === "REVIEW_NOT_COMPLETED") return "ambiguousReview";
  // No explicit classification means there is no authoritative inference
  // frontier.  Do not infer one from free-form prose.
  return null;
}

function validateExactFrontierProjection({exactFrontier, rows, batchHash, candidates = null} = {}) {
  const summary = exactFrontier?.summary && typeof exactFrontier.summary === "object" ? exactFrontier.summary : null;
  if (!summary || summary.status !== "read-only-plan" || String(summary.stage || "") !== "S15" || String(summary.batchHash || "") !== String(batchHash))
    throw new Error("S15 exact continuation frontier seal is missing or foreign");
  if (!Array.isArray(summary.units) || !summary.units.length) throw new Error("S15 exact continuation frontier seal has no review units");
  const expected = new Map();
  for (const unit of summary.units) {
    const allocationIds = Array.isArray(unit?.allocationIds) ? [...new Set(unit.allocationIds.map(value => String(value || "").trim()).filter(Boolean))] : [];
    const candidateId = String(unit?.candidateId || "").trim();
    const artifactHash = String(unit?.artifactHash || "").trim().toLowerCase();
    if (allocationIds.length !== 1 || !candidateId || !/^[a-f0-9]{64}$/.test(artifactHash))
      throw new Error("S15 exact continuation frontier seal contains an unbound review unit");
    const reviewContract = String(unit?.reviewContract || "").trim();
    if (!reviewContract) throw new Error("S15 exact continuation frontier seal contains a review unit without a contract");
    expected.set(`${allocationIds[0]}\u0000${candidateId}`, {artifactHash, reviewContract});
  }
  const seen = new Set();
  for (const row of rows) {
    const allocationId = String(row?.allocationId || row?.name || "").trim();
    for (const candidateId of Array.isArray(row?.candidateIds) ? row.candidateIds : []) {
      const key = `${allocationId}\u0000${String(candidateId || "").trim()}`;
      const expectedUnit = expected.get(key);
      const artifact = Array.isArray(row?.artifacts) ? row.artifacts.find(value => String(value?.candidateId || "") === String(candidateId || "")) : null;
      if (!allocationId || !String(candidateId || "").trim() || !expectedUnit || String(artifact?.sha256 || "").toLowerCase() !== expectedUnit.artifactHash)
        throw new Error(`S15 exact continuation frontier projection contains a foreign review unit: ${allocationId}`);
      if (seen.has(key)) throw new Error(`S15 exact continuation frontier projection contains a duplicate review unit: ${allocationId}`);
      seen.add(key);
    }
  }
  if (seen.size !== expected.size || [...expected.keys()].some(key => !seen.has(key)))
    throw new Error("S15 exact continuation frontier projection does not cover the sealed dispatch summary exactly");
  const pairKeys = [...seen].sort();
  const capabilityCounts = {};
  for (const unit of summary.units) {
    const capability = String(unit?.capability || "").trim();
    if (capability) capabilityCounts[capability] = (capabilityCounts[capability] || 0) + 1;
  }
  return {
    kind: "s15-exact-dispatch-summary-seal-v1",
    summaryPath: String(exactFrontier.summaryPath || "").replaceAll("\\", "/") || null,
    summarySha256: /^[a-f0-9]{64}$/i.test(String(exactFrontier.summarySha256 || "")) ? String(exactFrontier.summarySha256).toLowerCase() : null,
    pairDigest: objectSha256(pairKeys),
    pairCount: pairKeys.length,
    allocationIds: [...new Set(pairKeys.map(key => key.split("\u0000", 1)[0]))].sort(),
    capabilityCounts,
  };
}

function validateTypedQueueProjection({typedQueues, gaps, rows, queues, batchHash, candidates = null, exactFrontier = null}) {
  const allowedQueues = new Set([
    "assignmentConflict", "actionWindow", "illustrativeImageTerminal", "providerCoverage",
    "providerDeferred", "evidenceRequired", "rightsOrTechnical", "semantic", "ambiguousReview",
  ]);
  const unknownKeys = Object.keys(typedQueues || {}).filter(key => !allowedQueues.has(key));
  if (unknownKeys.length) throw new Error(`S15 continuation typed frontier has unknown queue: ${unknownKeys[0]}`);
  const gapRows = Array.isArray(gaps?.gaps) ? gaps.gaps : [];
  const gapByName = new Map(gapRows
    .map(gap => [String(gap?.name || "").trim(), gap])
    .filter(([name]) => name));
  const projectedByName = new Map(Object.values(typedQueues || {}).flatMap(queueRows =>
    (Array.isArray(queueRows) ? queueRows : []).map(row => [String(row?.name || row?.allocationId || "").trim(), row])
  ).filter(([name]) => name));
  const expected = new Map([...gapByName.entries()]
    .map(([name, gap]) => {
      const projection = projectedByName.get(name);
      const rawQueue = inferenceQueueForGap(gap);
      const projectedQueue = projection ? inferenceQueueForGap({...gap, ...projection}) : rawQueue;
      // A typed projection may refine an otherwise ambiguous review_not_completed
      // video into ACTION_WINDOW_MISSING when the durable row carries the explicit
      // normalized reason. It may not override a conflicting authoritative gap type.
      const validActionRefinement = rawQueue === "ambiguousReview" && projectedQueue === "actionWindow" &&
        String(projection?.normalizedReason || "").trim().toUpperCase().replaceAll("-", "_") === "ACTION_WINDOW_MISSING" &&
        String(projection?.mediaType || "").trim().toLowerCase() === "video";
      if (projection && rawQueue && projectedQueue && rawQueue !== projectedQueue && !validActionRefinement)
        throw new Error(`S15 continuation typed frontier projection conflicts with the current gap: ${name}`);
      return [name, projectedQueue];
    })
    .filter(([, queueName]) => queueName));
  // An exact dispatch-summary continuation is intentionally narrower than the
  // broad quality-gap document.  Its sealed units are the authority for the
  // provider queues, including when reconciliation has already removed those
  // allocation names from the broad projection.  Keep the fallback scoped to
  // the two provider-bound queue classes; anything outside the broad gaps or
  // this sealed set remains foreign and fails closed.
  const exactExpected = new Map();
  if (exactFrontier?.summary && typeof exactFrontier.summary === "object" && Array.isArray(exactFrontier.summary.units)) {
    for (const unit of exactFrontier.summary.units) {
      const allocationIds = Array.isArray(unit?.allocationIds)
        ? [...new Set(unit.allocationIds.map(value => String(value || "").trim()).filter(Boolean))]
        : [];
      if (allocationIds.length !== 1) continue;
      const capability = String(unit?.capability || "").trim();
      const modality = String(unit?.modality || "").trim().toLowerCase();
      const queueName = capability === "temporal-video-review" || modality === "video"
        ? "actionWindow"
        : capability === "image-semantic" || modality === "image"
          ? "ambiguousReview"
          : null;
      if (!queueName) throw new Error(`S15 exact continuation frontier unit has no typed queue classification: ${allocationIds[0]}`);
      const prior = exactExpected.get(allocationIds[0]);
      if (prior && prior !== queueName) throw new Error(`S15 exact continuation frontier queue classification conflicts: ${allocationIds[0]}`);
      exactExpected.set(allocationIds[0], queueName);
    }
  }
  const seen = new Set();
  const providerSeen = new Set();
  for (const [queueName, queueRows] of Object.entries(typedQueues || {})) {
    if (!Array.isArray(queueRows)) throw new Error(`S15 continuation typed frontier queue must be an array: ${queueName}`);
    for (const row of queueRows) {
      const allocationId = String(row?.allocationId || row?.name || "").trim();
      if (!allocationId) throw new Error(`S15 continuation typed frontier row requires an allocation id: ${queueName}`);
      if (!gapByName.has(allocationId) && !exactExpected.has(allocationId))
        throw new Error(`S15 continuation typed frontier contains a foreign allocation: ${allocationId}`);
      if (seen.has(allocationId)) throw new Error(`S15 continuation typed frontier contains duplicate allocation: ${allocationId}`);
      seen.add(allocationId);
      const expectedQueue = exactExpected.get(allocationId) || expected.get(allocationId);
      if (expectedQueue && expectedQueue !== queueName)
        throw new Error(`S15 continuation typed frontier queue classification mismatch: ${allocationId}`);
      if (!expectedQueue && ["ambiguousReview", "actionWindow"].includes(queueName))
        throw new Error(`S15 continuation typed frontier contains a non-inference allocation: ${allocationId}`);
      if (["ambiguousReview", "actionWindow"].includes(queueName)) providerSeen.add(allocationId);
    }
  }
  // `rows` contains only the provider-bound queues after normalization. Keep a
  // second check here because normalizeQueue resolves name/allocationId and the
  // provider boundary must still agree with the current typed classification.
  for (const row of rows) {
    const allocationId = String(row?.allocationId || "").trim();
    const queueName = queues.ambiguousReview.includes(row) ? "ambiguousReview" : "actionWindow";
    const expectedQueue = exactExpected.get(allocationId) || expected.get(allocationId);
    if (!expectedQueue) throw new Error(`S15 continuation typed frontier contains a foreign or non-inference allocation: ${allocationId}`);
    if (expectedQueue !== queueName) throw new Error(`S15 continuation typed frontier queue classification mismatch: ${allocationId}`);
  }
  if (!exactFrontier && (providerSeen.size !== expected.size || [...expected.keys()].some(name => !providerSeen.has(name)))) {
    throw new Error("S15 continuation typed frontier does not cover the current inference gaps exactly");
  }
  if (exactFrontier) validateExactFrontierProjection({exactFrontier, rows, batchHash, candidates});
}

function readInputs({root, episode, candidatesPath, gapsPath, typedRecoveryPath, selectionsPath, expectedBatchHash, expectedGapSha256, requireTypedRecovery = true}) {
  const candidatesFile = assertInside(root, candidatesPath);
  const gapsFile = assertInside(root, gapsPath);
  const typedFile = typedRecoveryPath ? assertInside(root, typedRecoveryPath) : null;
  const selectionsFile = selectionsPath ? assertInside(root, selectionsPath) : null;
  const candidates = readJson(candidatesFile);
  const gaps = readJson(gapsFile);
  const typed = typedFile && fs.existsSync(typedFile) ? readJson(typedFile) : null;
  const selections = selectionsFile && fs.existsSync(selectionsFile) ? readJson(selectionsFile) : null;
  if (requireTypedRecovery && !typed) throw new Error("S15 continuation typed recovery input is unavailable");
  if (String(candidates.episode || "").toUpperCase() !== episode || String(gaps.episode || "").toUpperCase() !== episode || (typed && String(typed.episode || "").toUpperCase() !== episode))
    throw new Error("S15 continuation inputs are not bound to the requested episode");
  if (!candidates.batchHash || candidates.batchHash !== gaps.batchHash || (typed && candidates.batchHash !== typed.batchHash) || (expectedBatchHash && candidates.batchHash !== expectedBatchHash))
    throw new Error("S15 continuation inputs do not share one current batch hash");
  const actualGapSha256 = sha256(fs.readFileSync(gapsFile));
  if (expectedGapSha256 && actualGapSha256 !== expectedGapSha256)
    throw new Error("S15 continuation gaps file is not the current hash-bound review frontier");
  return {candidatesFile, gapsFile, typedFile, selectionsFile, candidates, gaps, typed, selections, actualGapSha256};
}

/**
 * Reconcile the current immutable S14/S15 evidence into a fresh exact continuation.
 * This function only reads candidate/gap/recovery inputs, then uses the canonical work-order
 * synchronizer for its one durable write. It never enables provider transmission or changes job state.
 */
export function createS15RecoveryContinuation({
  root = process.cwd(),
  episode = S15_RECOVERY_CONTINUATION_EPISODE,
  jobId,
  candidatesPath = "assets/history/_review/candidates.json",
  gapsPath = "assets/history/_review/shortlist_gaps.json",
  typedRecoveryPath = "assets/history/_review/typed_review_gap_recovery.json",
  selectionsPath = "assets/history/_review/selections.json",
  manifestPath = S15_RECOVERY_CONTINUATION_PATH,
  recoveryId = null,
  purpose = S15_RECOVERY_CONTINUATION_PURPOSE,
  frontierDigest = null,
  expectedBatchHash = null,
  expectedGapSha256 = null,
  // A stale successor manifest may carry an older typed queue projection even when the
  // current shortlist gap file is still the same exact S15 boundary.  Callers that have
  // already read and classified that current file may provide the queue projection directly;
  // this keeps compilation hash-bound to current durable evidence without mutating the stale
  // receipt or reconstructing the full candidate universe.
  typedQueues = null,
   providerRoute = S15_RECOVERY_PROVIDER_ROUTE,
   // A sealed dispatch summary may intentionally be a strict subset of the current broad
   // quality-gap document.  This is only for an evidence-bound exact continuation repair;
   // ordinary continuations remain strict and must cover every current inference gap.
   exactFrontier = null,
   omniRouteReport = null,
  tokenFactory = freshRecoveryToken,
  now = () => new Date().toISOString(),
} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3,}$/.test(normalizedEpisode)) throw new Error("S15 continuation producer requires an EP### episode identity");
  if (!jobId) throw new Error("S15 continuation producer requires the canonical job id");
  if (purpose !== S15_RECOVERY_CONTINUATION_PURPOSE) throw new Error("S15 continuation purpose is not candidate-review");
  const hasExplicitProjection = typedQueues !== null && typedQueues !== undefined;
  const input = readInputs({root, episode: normalizedEpisode, candidatesPath, gapsPath, typedRecoveryPath, selectionsPath, expectedBatchHash, expectedGapSha256, requireTypedRecovery: !hasExplicitProjection});
  const oldToken = String(input.typed?.workOrders?.frontierToken || input.typed?.workOrders?.seal?.token || "");
  const recoveryToken = String(tokenFactory() || "").trim();
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(recoveryToken) || recoveryToken === oldToken) throw new Error("S15 continuation requires a fresh recovery token");
  if (hasExplicitProjection && (typeof typedQueues !== "object" || Array.isArray(typedQueues)))
    throw new Error("S15 continuation typed frontier projection must be an object");
  const queueProjection = hasExplicitProjection ? typedQueues : (input.typed.queues || {});
  const explicitLegacyIdentity = recoveryId === S15_RECOVERY_CONTINUATION_ID && frontierDigest === S15_RECOVERY_CONTINUATION_FRONTIER;
  const legacyScopeEligible = legacyGroceryEp002RecoveryScopeEligible({root, episode: normalizedEpisode});
  if (explicitLegacyIdentity && !legacyScopeEligible)
    throw new Error("legacy Grocery Verdict EP002 continuation identity is foreign to this channel workspace");
  const implicitLegacyIdentity = legacyScopeEligible && recoveryId == null && frontierDigest == null && expectedBatchHash == null &&
    normalizedEpisode === S15_RECOVERY_CONTINUATION_EPISODE && input.candidates.batchHash === S15_RECOVERY_CONTINUATION_BATCH;
  const identity = explicitLegacyIdentity || implicitLegacyIdentity
    ? {
        identityMode: S15_RECOVERY_IDENTITY_MODE_LEGACY_GROCERY_EP002,
        recoveryId: S15_RECOVERY_CONTINUATION_ID,
        frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
        workspaceContext: s15RecoveryWorkspaceContext(root, normalizedEpisode),
      }
    : deriveS15RecoveryIdentity({root, episode: normalizedEpisode, batchHash: input.candidates.batchHash, gapSha256: input.actualGapSha256, purpose, queues: queueProjection});
  if ((recoveryId && recoveryId !== identity.recoveryId) || (frontierDigest && frontierDigest !== identity.frontierDigest))
    throw new Error("S15 continuation explicit identity does not match the current derived or legacy scope");
  recoveryId = identity.recoveryId;
  frontierDigest = identity.frontierDigest;
  if (!/^[a-f0-9]{64}$/.test(String(frontierDigest))) throw new Error("S15 continuation frontier digest is malformed");
  const queues = {
    ambiguousReview: normalizeQueue(root, "ambiguousReview", queueProjection.ambiguousReview, input.candidates, input.candidates.batchHash, providerRoute, {recoveryId, frontierDigest}),
    actionWindow: normalizeQueue(root, "actionWindow", queueProjection.actionWindow, input.candidates, input.candidates.batchHash, providerRoute, {recoveryId, frontierDigest}),
  };
  const rows = [...queues.ambiguousReview, ...queues.actionWindow];
  if (!rows.length) throw new Error("S15 continuation requires a non-empty exact typed frontier");
  // Carry the sealed review-unit identity onto every exact queue row.  Pair identity is not
  // sufficient for provider-free reuse: the same candidate may be reviewed under different
  // contracts or artifact bytes in different allocations.  The successor therefore owns the
  // exact (allocation,candidate,reviewContract,artifactHash) tuple that its DAG may reuse.
  const exactUnits = Array.isArray(exactFrontier?.summary?.units) ? exactFrontier.summary.units : [];
  const exactUnitByPair = new Map(exactUnits.flatMap(unit => {
    const allocationId = Array.isArray(unit?.allocationIds) && unit.allocationIds.length === 1 ? String(unit.allocationIds[0] || "").trim() : "";
    const candidateId = String(unit?.candidateId || "").trim();
    if (!allocationId || !candidateId) return [];
    return [[`${allocationId}\u0000${candidateId}`, {reviewContract: String(unit?.reviewContract || "").trim(), artifactHash: String(unit?.artifactHash || "").trim().toLowerCase()}]];
  }));
  const boundRows = exactFrontier?.summary
    ? rows.map(row => ({
        ...row,
        reviewBindings: row.candidateIds.map(candidateId => {
          const unit = exactUnitByPair.get(`${row.allocationId}\u0000${candidateId}`);
          const artifact = Array.isArray(row.artifacts) ? row.artifacts.find(value => String(value?.candidateId || "") === String(candidateId)) : null;
          return {candidateId: String(candidateId), reviewContract: unit?.reviewContract || "", artifactHash: unit?.artifactHash || "", artifactPath: String(artifact?.path || "").replaceAll("\\", "/")};
        }),
      }))
    : rows;
  rows.splice(0, rows.length, ...boundRows);
  if (exactFrontier?.summary) {
    const boundByAllocation = new Map(boundRows.map(row => [row.allocationId, row]));
    queues.ambiguousReview = queues.ambiguousReview.map(row => boundByAllocation.get(row.allocationId) || row);
    queues.actionWindow = queues.actionWindow.map(row => boundByAllocation.get(row.allocationId) || row);
  }
  if (hasExplicitProjection) validateTypedQueueProjection({typedQueues: queueProjection, gaps: input.gaps, rows, queues, batchHash: input.candidates.batchHash, candidates: input.candidates, exactFrontier});
  const names = new Set(rows.map(row => row.allocationId));
  const gapNames = new Set((Array.isArray(input.gaps.gaps) ? input.gaps.gaps : []).map(gap => String(gap?.name || "").trim()).filter(Boolean));
  if (!hasExplicitProjection && (names.size !== gapNames.size || [...gapNames].some(name => !names.has(name))))
    throw new Error("S15 continuation queues do not cover the current gap frontier exactly");
  const normalizedQueues = {
    ambiguousReview: queues.ambiguousReview.map(row => row),
    actionWindow: queues.actionWindow.map(row => row),
  };
  const provisionalResults = Object.entries(input.selections?.assignmentState?.provisionalSelections || {}).map(([allocationId, selection]) => {
    const pick = String(selection?.pick || "").trim();
    const item = input.candidates.items?.[allocationId];
    const candidate = (item?.candidates || []).find(row => String(row?.id || "") === pick);
    if (!candidate) throw new Error(`S15 continuation provisional result ${allocationId} is not current`);
    const artifact = artifactForCandidate(root, {...candidate, __continuationBatchHash: input.candidates.batchHash});
    return {
      allocationId,
      candidateId: pick,
      selectionState: String(selection?.selectionState || "PROVISIONALLY_SELECTED"),
      evidence: {path: artifact.path, sha256: artifact.sha256},
      providerRoute: {...S15_RECOVERY_PROVIDER_ROUTE, ...(providerRoute || {})},
      idempotencyKey: `s15-provisional:${recoveryId}:${frontierDigest}:${allocationId}:${pick}`,
    };
  }).sort((a, b) => a.allocationId.localeCompare(b.allocationId));
  const store = syncS15WorkOrders({root, episode: normalizedEpisode, jobId, batchHash: input.candidates.batchHash, queues: normalizedQueues, recoveryId, recoveryToken, purpose, frontierDigest, providerRoute, provisionalResults});
  const orderIds = Object.values(store.orders).filter(order => order?.inputs?.recoveryId === recoveryId && order?.inputs?.recoveryToken === recoveryToken).map(order => order.id).sort();
  if (!orderIds.length) throw new Error("S15 continuation work-order synchronization produced no identity-bound orders");
  const workOrderDigest = objectSha256(orderIds);
  const exactFrontierSeal = exactFrontier ? validateExactFrontierProjection({exactFrontier, rows, batchHash: input.candidates.batchHash, candidates: input.candidates}) : null;
  const manifest = {
    schemaVersion: S15_RECOVERY_CONTINUATION_SCHEMA_VERSION,
    kind: "s15-exact-recovery-continuation",
    status: "prepared",
    episode: normalizedEpisode,
    stage: "S15",
    purpose,
    identityMode: identity.identityMode,
    workspaceContext: identity.workspaceContext,
    recoveryId,
    recoveryToken,
    frontierDigest,
    batchHash: input.candidates.batchHash,
    gapSha256: input.actualGapSha256,
    source: {candidates: relative(root, input.candidatesFile), gaps: relative(root, input.gapsFile), ...(input.typed ? {priorRecovery: relative(root, input.typedFile)} : {})},
    queues: normalizedQueues,
    provisionalResults,
    frontier: {allocationCount: rows.length, candidateCount: rows.reduce((total, row) => total + row.candidateIds.length, 0), pairCount: rows.reduce((total, row) => total + row.candidateIds.length, 0)},
    ...(exactFrontierSeal ? {exactFrontier: exactFrontierSeal} : {}),
    workOrders: {path: relative(root, path.join(root, "production", "jobs", jobId, "work_orders.json")), ids: orderIds, orderCount: orderIds.length, orderDigest: workOrderDigest, readyCount: Object.values(store.orders).filter(order => order?.status === "ready" && order?.inputs?.recoveryToken === recoveryToken).length},
    transmission: {authorized: false, provider: null, scope: null},
    // Sol is an architectural escalation, never an S15 reviewer.  Persist the route contract
    // and caller-supplied discovery/qualification snapshot so a later handoff cannot silently
    // substitute an opaque auto/best-coding alias.  The default is intentionally not-probed: S15
    // remains runnable on its qualified Gemini/Gemma lanes when OmniRoute is unavailable.
    omniRoute: {
      contract: OMNIROUTE_CONTRACT,
      requestedModel: OMNIROUTE_SOL_MODEL,
      fallbackModel: OMNIROUTE_LUNA_MODEL,
      mediaReviewAllowed: false,
      qualification: omniRouteReport && typeof omniRouteReport === "object"
        ? omniRouteReport
        : {status: "not-probed", reason: "architectural escalation is lane-local and does not gate S15 media review"},
    },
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
