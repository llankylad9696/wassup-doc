import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  S15_RECOVERY_CONTINUATION_PATH,
  S15_RECOVERY_CONTINUATION_PURPOSE,
  S15_RECOVERY_PROVIDER_ROUTE,
  S15_RECOVERY_TEMPORAL_PROVIDER_ROUTE,
  validateS15RecoveryManifestIdentity,
} from "./s15_recovery_continuation.mjs";
import {loadWorkOrderStore, WorkOrderState} from "./work_orders.mjs";
import {assertInside} from "./files.mjs";

export const S15_EXACT_CONTINUATION_REASON = "bounded S15 exact recovery continuation";
export const S15_EXACT_CONTINUATION_CONTRACT = "s15-exact-recovery-continuation-v1";
const FAILURE_MESSAGE = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";

const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const inside = (root, value) => {
  const target = path.resolve(root, String(value || ""));
  try { return assertInside(root, target); }
  catch (error) {
    if (/Path escapes project root/.test(String(error?.message || ""))) throw new Error(`S15 continuation path escapes repository: ${value}`);
    throw error;
  }
};

function failureMatches(job) {
  const currentFailure = job?.state?.failure || job?.failure || {};
  const failure = currentFailure?.message === FAILURE_MESSAGE
    ? currentFailure
    : [...(job?.state?.failureHistory || [])].reverse().find(entry => entry?.stage === "S15" && entry?.message === FAILURE_MESSAGE) || currentFailure;
  const terminalContinuation = job?.state?.terminalRecovery?.reason === S15_EXACT_CONTINUATION_REASON;
  return /^EP\d{3,}$/.test(String(job?.episode || "").toUpperCase()) &&
    (job?.state?.status === "failed-nonretryable" || (terminalContinuation && ["claimed", "repair-required"].includes(job?.state?.status))) &&
    job?.state?.lastProgressStage === "S14" &&
    failure.stage === "S15" &&
    failure.classification === "review-resourcing-exhausted" &&
    failure.message === FAILURE_MESSAGE;
}

function authorityValid(authority) {
  if (!authority?.ok || !authority.commit) return false;
  if (authority.pinnedBy === "user") return true;
  if (authority.pinnedBy !== "agent" || authority.authority !== "delegated-by-user" || !authority.delegationId) return false;
  const capabilities = Array.isArray(authority.recoveryCapabilities) ? authority.recoveryCapabilities : [];
  return capabilities.includes("production-recovery");
}

function manifestPathFor(root, value = S15_RECOVERY_CONTINUATION_PATH) {
  const file = inside(root, value);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("exact S15 continuation manifest is missing");
  return file;
}

function validateManifestShape(root, manifest, job) {
  if (!manifest || manifest.schemaVersion !== 1 || manifest.kind !== "s15-exact-recovery-continuation") throw new Error("exact S15 continuation manifest schema is invalid");
  if (manifest.status !== "prepared" && manifest.status !== "activated") throw new Error("exact S15 continuation manifest is not activatable");
  if (manifest.episode !== String(job?.episode || "").toUpperCase() || manifest.stage !== "S15" || manifest.purpose !== S15_RECOVERY_CONTINUATION_PURPOSE) throw new Error("exact S15 continuation manifest is foreign to the current episode/S15 candidate review");
  const identity = validateS15RecoveryManifestIdentity({root, job, manifest});
  if (!identity.ok) throw new Error(identity.reason);
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(String(manifest.recoveryToken || ""))) throw new Error("exact S15 continuation token is malformed");
  const currentBatch = (job?.state?.failure || job?.failure)?.batchHash || job?.state?.terminalRecovery?.batchHash;
  if (!/^[a-f0-9]{64}$/i.test(String(manifest.batchHash || "")) || manifest.batchHash !== currentBatch) throw new Error("exact S15 continuation batch is not the current failed batch");
  if (!/^[a-f0-9]{64}$/i.test(String(manifest.gapSha256 || ""))) throw new Error("exact S15 continuation gap hash is malformed");
  if (!/^[a-f0-9]{64}$/i.test(String(manifest.workOrders?.orderDigest || "")) || !Array.isArray(manifest.workOrders?.ids) || !manifest.workOrders.ids.length) throw new Error("exact S15 continuation work-order binding is incomplete");
  return manifest;
}

function validateExactFrontierSeal(root, manifest, allocationRows, candidates = null, {allowSummaryHashRefresh = false} = {}) {
  const seal = manifest?.exactFrontier;
  if (!seal) return null;
  if (seal.kind !== "s15-exact-dispatch-summary-seal-v1" || !/^[a-f0-9]{64}$/i.test(String(seal.summarySha256 || "")))
    throw new Error("exact S15 continuation dispatch-summary seal is malformed");
  const summaryFile = inside(root, seal.summaryPath);
  const summarySha256 = fileSha(summaryFile);
  if (!allowSummaryHashRefresh && summarySha256 !== String(seal.summarySha256).toLowerCase()) throw new Error("exact S15 continuation dispatch summary changed");
  const summary = readJson(summaryFile);
  if (summary.status !== "read-only-plan" || summary.episode !== manifest.episode || summary.stage !== "S15" || summary.batchHash !== manifest.batchHash ||
      summary.recoveryId !== manifest.recoveryId || summary.frontierDigest !== manifest.frontierDigest || !Array.isArray(summary.units))
    throw new Error("exact S15 continuation dispatch summary is foreign to the manifest");
  const expected = new Map();
  for (const unit of summary.units) {
    const allocationIds = Array.isArray(unit?.allocationIds) ? [...new Set(unit.allocationIds.map(value => String(value || "").trim()).filter(Boolean))] : [];
    const candidateId = String(unit?.candidateId || "").trim();
    const artifactHash = String(unit?.artifactHash || "").trim().toLowerCase();
    const reviewContract = String(unit?.reviewContract || "").trim();
    if (allocationIds.length !== 1 || !candidateId || !/^[a-f0-9]{64}$/.test(artifactHash) || !reviewContract)
      throw new Error("exact S15 continuation dispatch summary contains an unbound unit");
    const candidate = candidates?.items?.[allocationIds[0]]?.candidates?.find(row => String(row?.id || "") === candidateId);
    if (candidates && (!candidate || String(candidate.reviewEvidence?.artifactSha256 || "").toLowerCase() !== artifactHash))
      throw new Error(`exact S15 continuation dispatch artifact hash drift: ${allocationIds[0]}/${candidateId}`);
    expected.set(`${allocationIds[0]}\u0000${candidateId}`, {artifactHash, reviewContract});
  }
  const seen = new Set();
  for (const row of allocationRows) {
    const allocationId = String(row?.allocationId || row?.name || "").trim();
    for (const candidateId of Array.isArray(row?.candidateIds) ? row.candidateIds : []) {
      const key = `${allocationId}\u0000${String(candidateId || "").trim()}`;
      if (!expected.has(key) || seen.has(key)) throw new Error(`exact S15 continuation dispatch frontier drift: ${allocationId}`);
      seen.add(key);
    }
  }
  if (seen.size !== expected.size || [...expected.keys()].some(key => !seen.has(key))) throw new Error("exact S15 continuation dispatch frontier is not the sealed summary exactly");
  const pairDigest = digest([...seen].sort());
  if (seal.pairDigest && String(seal.pairDigest).toLowerCase() !== pairDigest) throw new Error("exact S15 continuation dispatch pair digest changed");
  if (seal.pairCount != null && Number(seal.pairCount) !== expected.size) throw new Error("exact S15 continuation dispatch pair count changed");
  const allocationIds = [...new Set([...seen].map(key => key.split("\u0000", 1)[0]))].sort();
  if (Array.isArray(seal.allocationIds) && digest(seal.allocationIds.map(String).sort()) !== digest(allocationIds)) throw new Error("exact S15 continuation dispatch allocation set changed");
  const capabilityCounts = {};
  for (const unit of summary.units) {
    const capability = String(unit?.capability || "").trim();
    if (capability) capabilityCounts[capability] = (capabilityCounts[capability] || 0) + 1;
  }
  if (seal.capabilityCounts && digest(seal.capabilityCounts) !== digest(capabilityCounts)) throw new Error("exact S15 continuation dispatch capability partition changed");
  return {summaryFile, summary, summarySha256, pairDigest, allocationIds, capabilityCounts, pairCount: expected.size, needsRefresh: summarySha256 !== String(seal.summarySha256).toLowerCase()};
}

function validateCurrentEvidence(root, manifest, {allowSummaryHashRefresh = false} = {}) {
  const candidatesFile = inside(root, manifest.source?.candidates || "assets/history/_review/candidates.json");
  const gapsFile = inside(root, manifest.source?.gaps || "assets/history/_review/shortlist_gaps.json");
  const candidates = readJson(candidatesFile);
  const gaps = readJson(gapsFile);
  if (candidates.episode !== manifest.episode || candidates.batchHash !== manifest.batchHash) throw new Error("exact S15 continuation candidates are foreign or stale");
  if (gaps.episode !== manifest.episode || gaps.batchHash !== manifest.batchHash || !Array.isArray(gaps.gaps))
    throw new Error("exact S15 continuation gap frontier is foreign or malformed");
  const currentGapSha256 = fileSha(gapsFile);
  const gapHashChanged = currentGapSha256 !== String(manifest.gapSha256 || "").toLowerCase();
  // The exact manifest/dispatch seal owns the recovery frontier.  A normal solver pass may
  // rewrite the broad gap projection after provisional evidence lands (including removing an
  // action row that is still sealed in the exact continuation).  Permit that metadata-only
  // projection change only through the same canonical rebind path used for the read-only
  // dispatch summary; never use the changed gap rows to reconstruct or widen this frontier.
  if (gapHashChanged && !allowSummaryHashRefresh) throw new Error("exact S15 continuation gap frontier hash changed");
  const allocationRows = [...(manifest.queues?.ambiguousReview || []), ...(manifest.queues?.actionWindow || [])];
  if (!allocationRows.length) throw new Error("exact S15 continuation has an empty typed frontier");
  const seenNames = new Set();
  for (const row of allocationRows) {
    const name = String(row?.allocationId || row?.name || "");
    if (!name || seenNames.has(name)) throw new Error(`exact S15 continuation has a duplicate/missing allocation: ${name || "unknown"}`);
    seenNames.add(name);
    const item = candidates.items?.[name];
    if (!item || !Array.isArray(row.candidateIds) || !row.candidateIds.length) throw new Error(`exact S15 continuation allocation is not current: ${name}`);
    const ids = new Set((item.candidates || []).map(candidate => String(candidate?.id || "")));
    if (row.candidateIds.some(candidateId => !ids.has(String(candidateId)))) throw new Error(`exact S15 continuation candidate frontier is foreign: ${name}`);
    if (row.batchHash && row.batchHash !== manifest.batchHash) throw new Error(`exact S15 continuation allocation batch drift: ${name}`);
    if (row.actionRequired && String(item.mediaType || "").toLowerCase() !== "video") throw new Error(`exact S15 action-window row is not video: ${name}`);
    for (const artifact of Array.isArray(row.artifacts) ? row.artifacts : []) {
      const artifactPath = inside(root, artifact.path);
      if (!fs.existsSync(artifactPath) || !fs.statSync(artifactPath).isFile()) throw new Error(`exact S15 continuation review artifact is missing: ${artifact.path}`);
      if (!/^[a-f0-9]{64}$/i.test(String(artifact.sha256 || "")) || fileSha(artifactPath) !== String(artifact.sha256).toLowerCase())
        throw new Error(`exact S15 continuation review artifact hash changed: ${artifact.path}`);
    }
  }
  for (const provisional of Array.isArray(manifest.provisionalResults) ? manifest.provisionalResults : []) {
    const allocationId = String(provisional?.allocationId || "");
    const candidateId = String(provisional?.candidateId || "");
    const item = candidates.items?.[allocationId];
    const candidate = (item?.candidates || []).find(row => String(row?.id || "") === candidateId);
    if (!allocationId || !candidate) throw new Error(`exact S15 continuation provisional result is not current: ${allocationId}`);
    const evidence = provisional.evidence || {};
    const evidencePath = inside(root, evidence.path);
    if (!fs.existsSync(evidencePath) || fileSha(evidencePath) !== String(evidence.sha256 || "").toLowerCase())
      throw new Error(`exact S15 continuation provisional evidence changed: ${allocationId}`);
  }
  const exactFrontier = validateExactFrontierSeal(root, manifest, allocationRows, candidates, {allowSummaryHashRefresh});
  return {candidatesFile, gapsFile, candidates, gaps, gapSha256: currentGapSha256, gapHashChanged, allocationRows, names: [...seenNames].sort(), ...(exactFrontier ? {exactFrontier} : {})};
}

function validateDag(root, job, manifest) {
  const store = loadWorkOrderStore({root, episode: manifest.episode, jobId: job.jobId});
  const ids = [...manifest.workOrders.ids].map(String).sort();
  if (digest(ids) !== manifest.workOrders.orderDigest) throw new Error("exact S15 continuation work-order digest changed");
  const orders = ids.map(id => store.orders[id]);
  if (orders.some(order => !order)) throw new Error("exact S15 continuation work-order is missing");
  const token = String(manifest.recoveryToken);
  for (const order of orders) {
    if (!order.inputs || order.inputs.recoveryId !== manifest.recoveryId || order.inputs.recoveryToken !== token || order.inputs.purpose !== manifest.purpose || order.inputs.frontierDigest !== manifest.frontierDigest || order.inputs.batchHash !== manifest.batchHash)
      throw new Error(`exact S15 continuation work-order identity drift: ${order.id}`);
    if (!["S15", "S16"].includes(order.stage)) throw new Error(`exact S15 continuation work-order stage drift: ${order.id}`);
    if ([WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) throw new Error(`exact S15 continuation work-order is terminally blocked: ${order.id}`);
    for (const dependency of order.dependencies || []) if (!store.orders[dependency]) throw new Error(`exact S15 continuation dependency is missing: ${order.id}`);
    if (String(order.type || "").startsWith("REVIEW_")) {
      const route = order.inputs?.providerRoute;
      const temporal = order.type === "REVIEW_ACTION_WINDOW" || order.inputs?.actionRequired === true;
      const expectedRoute = temporal ? S15_RECOVERY_TEMPORAL_PROVIDER_ROUTE : S15_RECOVERY_PROVIDER_ROUTE;
      if (route?.provider !== expectedRoute.provider || route?.model !== expectedRoute.model ||
          (temporal && route?.adapterContractVersion !== expectedRoute.adapterContractVersion))
        throw new Error(`exact S15 continuation provider route drift: ${order.id}`);
      if (!order.inputs?.idempotencyKey) throw new Error(`exact S15 continuation idempotency key is missing: ${order.id}`);
    }
  }
  const reconcile = orders.find(order => order.type === "RECONCILE_S15_RECOVERY");
  if (!reconcile || ![WorkOrderState.READY, WorkOrderState.CLAIMED, WorkOrderState.COMPLETED].includes(reconcile.status)) throw new Error("exact S15 continuation reconciler is not runnable");
  return {store, orders};
}

export function validateExactS15Continuation({root = process.cwd(), job, authority, manifestPath = S15_RECOVERY_CONTINUATION_PATH, transmissionEligible = false, allowSummaryHashRefresh = false} = {}) {
  try {
    if (!failureMatches(job)) return {eligible: false, reason: "exact S15 continuation requires the current failed-nonretryable episode S15 boundary"};
    if (!authorityValid(authority)) return {eligible: false, reason: "exact S15 continuation requires active protected production-recovery authority"};
    const file = manifestPathFor(root, manifestPath);
    const manifest = validateManifestShape(root, readJson(file), job);
    const evidence = validateCurrentEvidence(root, manifest, {allowSummaryHashRefresh});
    const dag = validateDag(root, job, manifest);
    return {
      eligible: true,
      transmissionEligible: Boolean(transmissionEligible),
      reason: S15_EXACT_CONTINUATION_REASON,
      recoveryContract: S15_EXACT_CONTINUATION_CONTRACT,
      manifestPath: relative(root, file),
      manifestSha256: fileSha(file),
      manifest,
      evidence,
      dag,
      requiresTransmissionAuthorization: !transmissionEligible,
    };
  } catch (error) {
    return {eligible: false, reason: error.message};
  }
}

// A read-only dispatch summary may be regenerated after activation (for example, when its
// generatedAt/diagnostic metadata changes).  Rebind only that summary hash when the current
// summary still proves the exact sealed pair digest, allocation set, capability partition and
// current candidate artifact hashes.  No recovery token/frontier identity is minted or widened.
export function rebindExactS15SummarySeal({root = process.cwd(), manifest, candidates = null} = {}) {
  try {
    if (!manifest || manifest.kind !== "s15-exact-recovery-continuation" || !/^EP\d{3,}$/.test(String(manifest.episode || "")) || manifest.stage !== "S15")
      return {ok: false, reason: "exact S15 summary rebind manifest is foreign"};
    const identity = validateS15RecoveryManifestIdentity({root, job: {episode: manifest.episode}, manifest});
    if (!identity.ok) return {ok: false, reason: identity.reason};
    // Exact continuations compiled from the ordinary typed frontier do not carry a dispatch
    // summary seal.  They still need the activation-time manifest refresh path, but there is no
    // summary projection to rebind; treat this as an immutable no-op instead of dereferencing a
    // null projection or manufacturing a seal.
    if (!manifest.exactFrontier) return {ok: true, changed: false, manifest, projection: null};
    const candidatesDoc = candidates || readJson(inside(root, manifest.source?.candidates || "assets/history/_review/candidates.json"));
    const allocationRows = [...(manifest.queues?.ambiguousReview || []), ...(manifest.queues?.actionWindow || [])];
    const projection = validateExactFrontierSeal(root, manifest, allocationRows, candidatesDoc, {allowSummaryHashRefresh: true});
    let gapSha256 = String(manifest.gapSha256 || "").toLowerCase();
    let gapChanged = false;
    if (manifest.source?.gaps) {
      const gapsFile = inside(root, manifest.source.gaps);
      const gaps = readJson(gapsFile);
      if (gaps.episode !== manifest.episode || gaps.batchHash !== manifest.batchHash || !Array.isArray(gaps.gaps))
        return {ok: false, reason: "exact S15 gap projection is foreign or malformed"};
      gapSha256 = fileSha(gapsFile);
      gapChanged = gapSha256 !== String(manifest.gapSha256 || "").toLowerCase();
    }
    if (!projection.needsRefresh && !gapChanged) return {ok: true, changed: false, manifest, projection};
    const priorGapHashes = [...new Set([
      ...(Array.isArray(manifest.gapSha256History) ? manifest.gapSha256History : []),
      String(manifest.gapSha256 || "").toLowerCase(),
    ].filter(value => /^[a-f0-9]{64}$/i.test(value)))];
    const nextManifest = {
      ...manifest,
      ...(gapChanged ? {gapSha256, gapSha256History: priorGapHashes} : {}),
      exactFrontier: {
        ...manifest.exactFrontier,
        summarySha256: projection.summarySha256,
        pairDigest: projection.pairDigest,
        pairCount: projection.pairCount,
        allocationIds: projection.allocationIds,
        capabilityCounts: projection.capabilityCounts,
      },
    };
    return {ok: true, changed: true, gapChanged, manifest: nextManifest, projection};
  } catch (error) {
    return {ok: false, reason: error.message};
  }
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

export function activateExactS15ContinuationMarkers({root = process.cwd(), manifest, evidence, now = () => new Date().toISOString()} = {}) {
  if (!manifest || !evidence?.candidates || !Array.isArray(evidence.allocationRows)) throw new Error("exact S15 continuation activation requires validated evidence");
  const rows = evidence.allocationRows;
  const frontierPairs = rows.filter(row => !row.actionRequired).flatMap(row => row.candidateIds.map(candidateId => ({name: String(row.allocationId || row.name), candidateId: String(candidateId), reason: row.normalizedReason || row.reason || "REVIEW_NOT_COMPLETED"})));
  const actionRows = rows.filter(row => row.actionRequired).map(row => ({name: String(row.allocationId || row.name), candidateIds: row.candidateIds.map(String), reason: row.normalizedReason || row.reason || "ACTION_WINDOW_MISSING", batchHash: manifest.batchHash}));
  const markerPath = inside(root, "assets/history/_review/typed_frontier_review.json");
  const frontierPath = inside(root, "assets/history/_review/frontier_expansion.json");
  const actionPath = inside(root, "assets/history/_review/action_window_recovery.json");
  writeAtomic(frontierPath, {schemaVersion: 1, episode: manifest.episode, batchHash: manifest.batchHash, requestedBy: "supervisor exact S15 recovery continuation", requestedAt: now(), pairs: frontierPairs, assignmentPairs: [], semanticPairs: frontierPairs});
  writeAtomic(actionPath, {schemaVersion: 1, episode: manifest.episode, batchHash: manifest.batchHash, requestedBy: "supervisor exact S15 recovery continuation", requestedAt: now(), rows: actionRows});
  writeAtomic(markerPath, {schemaVersion: 1, mode: "frontier", episode: manifest.episode, batchHash: manifest.batchHash, names: evidence.names, requestedAt: now(), reviewScope: "exact-recovery-continuation", hydrateLedger: false, recoveryId: manifest.recoveryId, frontierDigest: manifest.frontierDigest});
  return {frontierFile: relative(root, frontierPath), actionFile: relative(root, actionPath), sparseReviewFile: relative(root, markerPath), names: evidence.names, pairCount: frontierPairs.length, actionCount: actionRows.length};
}
