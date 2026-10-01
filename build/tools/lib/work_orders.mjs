import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runWorkerDag } from "./worker_scheduler.mjs";
import { selectFreeFirstRoute } from "./free_first_router.mjs";
import { jobWorkOrderFile } from "./job_store.mjs";
import {writeJson} from "./files.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {readChannelProfile, resolveResearchPlaceholder, safeResearchPath} from "./channel_research.mjs";

export const WORK_ORDER_SCHEMA_VERSION = 1;
export const WORK_ORDER_REQUIRED_FIELDS = Object.freeze([
  "schemaVersion", "episode", "jobId", "orders", "history", "sourceStrategyRequeues", "workflowRetryCauses",
]);
export const WORK_ORDER_FIELD_MIGRATIONS = Object.freeze({
  sourceStrategyRequeues: {fromVersion: 1, migrate: store => ({...store, sourceStrategyRequeues: {}})},
  workflowRetryCauses: {fromVersion: 1, migrate: store => ({...store, workflowRetryCauses: {}})},
});
export const WorkOrderState = Object.freeze({
  PENDING: "pending",
  READY: "ready",
  CLAIMED: "claimed",
  COMPLETED: "completed",
  DEFERRED: "deferred",
  FAILED: "failed",
  BLOCKED: "blocked",
});

// A claim is a control-plane lease, not proof that a worker is still alive. Keep the
// reclamation window bounded and conservative: a fresh claim, or an old claim whose
// owner cannot be disproved as alive, is never stolen.
export const WORK_ORDER_CLAIM_TTL_MS = 15 * 60 * 1000;

const now = () => new Date().toISOString();
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const redact = (value, key = "") => {
  if (/(?:api[_-]?key|access[_-]?token|auth(?:orization)?|bearer|cookie|password|secret)/i.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  if (typeof value !== "string") return value;
  return redactSecretText(value).replace(/((?:api[_-]?key|access[_-]?token|authorization|bearer|cookie|password|secret)\s*[=:]\s*)([^\s,;]+)/gi, "$1[REDACTED]")
    .replace(/\b(?:sk|key|token|secret)[_-][A-Za-z0-9._~-]{12,}\b/gi, "[REDACTED]");
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const safe = value => String(value || "").replace(/[^a-z0-9._-]+/gi, "_").slice(0, 120);
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function assertEpisode(value) {
  if (!/^EP\d{3}$/i.test(String(value || ""))) throw new Error("work order requires a canonical episode");
  return String(value).toUpperCase();
}
function assertPathInside(root, relative) {
  const base = path.resolve(root), target = path.resolve(root, relative);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) throw new Error(`work-order path escapes repository: ${relative}`);
  return target;
}
function workOrderFile(root, jobId) {
  if (!jobId || safe(jobId) !== String(jobId)) throw new Error("work order requires a safe job id");
  return jobWorkOrderFile(root, jobId);
}
function emptyStore(episode, jobId) {
  return {schemaVersion: WORK_ORDER_SCHEMA_VERSION, episode: assertEpisode(episode), jobId, updatedAt: now(), orders: {}, history: [], sourceStrategyRequeues: {}, workflowRetryCauses: {}};
}
export function migrateWorkOrderStoreFields(store) {
  if (!store || typeof store !== "object" || Array.isArray(store)) return store;
  if (store.sourceStrategyRequeues === undefined) store.sourceStrategyRequeues = {};
  if (store.workflowRetryCauses === undefined) store.workflowRetryCauses = {};
  return store;
}

function validateStore(store, episode, jobId) {
  if (!store || store.schemaVersion !== WORK_ORDER_SCHEMA_VERSION || store.episode !== assertEpisode(episode) || store.jobId !== jobId || !store.orders || typeof store.orders !== "object" || Array.isArray(store.orders) || !Array.isArray(store.history))
    throw new Error("work-order store is malformed or bound to the wrong episode/job");
  migrateWorkOrderStoreFields(store);
  // Retry/circuit decisions must outlive the bounded diagnostic history window. Older stores
  // predate this map; initialize the additive field and let the first exact retry migrate any
  // still-visible history into it without changing the schema identity of the store.
  if (!store.sourceStrategyRequeues || typeof store.sourceStrategyRequeues !== "object" || Array.isArray(store.sourceStrategyRequeues))
    throw new Error("work-order source strategy retry ledger is malformed");
  for (const [key, count] of Object.entries(store.sourceStrategyRequeues)) {
    if (!/^[a-f0-9]{64}$/i.test(String(key)) || !Number.isInteger(count) || count < 0)
      throw new Error("work-order source strategy retry ledger is malformed");
  }
  if (!store.workflowRetryCauses || typeof store.workflowRetryCauses !== "object" || Array.isArray(store.workflowRetryCauses))
    throw new Error("work-order workflow retry ledger is malformed");
  for (const [key, record] of Object.entries(store.workflowRetryCauses)) {
    if (!/^[a-f0-9]{64}$/i.test(key) || !record || typeof record !== "object" ||
        !/^[a-f0-9]{64}$/i.test(String(record.causeId || "")) || !Array.isArray(record.successorOrderIds))
      throw new Error("work-order workflow retry ledger is malformed");
  }
  // Migrate visible retry events before any successful store write can compact the diagnostic
  // history. This keeps a legacy store's exhausted strategy circuit durable even if the first
  // post-upgrade operation is a rejected third retry or a history-compacting reconciliation.
  const historyCounts = new Map();
  for (const event of store.history) {
    if (event?.event !== "pre-egress-requeued") continue;
    const historicalOrder = store.orders[event.orderId];
    const key = event.strategyKey || (historicalOrder ? sourceStrategyKey(historicalOrder) : null);
    if (!/^[a-f0-9]{64}$/i.test(String(key || ""))) continue;
    historyCounts.set(key, (historyCounts.get(key) || 0) + 1);
  }
  for (const [key, count] of historyCounts) {
    if (!Object.prototype.hasOwnProperty.call(store.sourceStrategyRequeues, key) || store.sourceStrategyRequeues[key] < count)
      store.sourceStrategyRequeues[key] = count;
  }
  return store;
}
function loadUnlocked(root, episode, jobId) {
  const file = workOrderFile(root, jobId);
  if (!fs.existsSync(file)) return emptyStore(episode, jobId);
  return validateStore(readJson(file), episode, jobId);
}
function writeAtomic(file, value) {
  writeJson(file, value);
}
function withStoreLock(root, episode, jobId, mutate) {
  const file = workOrderFile(root, jobId), lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let acquired = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify({pid: process.pid, acquiredAt: now()})}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lock, {recursive: true, force: true}); throw error; }
      acquired = true;
      break;
    }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      sleep(25);
    }
  }
  if (!acquired) throw new Error("work-order store lock timeout");
  try {
    const store = loadUnlocked(root, episode, jobId), result = mutate(store) || store;
    validateStore(result, episode, jobId);
    result.updatedAt = now();
    result.history = result.history.slice(-999);
    writeAtomic(file, result);
    return result;
  } finally { fs.rmSync(lock, {recursive: true, force: true}); }
}
function inputBinding(root, inputHashes = {}) {
  const out = {};
  for (const [relative, expected] of Object.entries(inputHashes || {}).sort()) {
    const file = assertPathInside(root, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`work-order input is missing: ${relative}`);
    const actual = fileSha(file);
    if (expected && expected !== actual) throw new Error(`work-order input hash mismatch: ${relative}`);
    out[relative] = actual;
  }
  return out;
}
function inputDrift(root, order) {
  try {
    for (const [relative, expected] of Object.entries(order.inputHashes || {})) {
      const file = assertPathInside(root, relative);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fileSha(file) !== expected) return `input drift: ${relative}`;
    }
    return null;
  } catch (error) { return error.message; }
}

// A pre-egress source requeue is bounded by the immutable strategy that produced the
// work-order row, not by the transient launcher/error fingerprint supplied by the caller.
// Keep the complete input envelope in the key so a provider/candidate is never globally
// circuit-broken and a fresh exact recovery identity remains independent.  The order id is
// deliberately omitted: it is derived from this same immutable envelope and would prevent
// durable history from recognizing an equivalent row after a restart/reconciliation.
function sourceStrategyKey(order = {}) {
  return digest({stage: order.stage || null, type: order.type || null, inputs: canonical(redact(order.inputs || {}))});
}

function sourceStrategyFingerprint(order, strategyKey) {
  const explicit = String(order?.inputs?.strategyFingerprint || "").trim();
  return explicit || strategyKey;
}

function priorSourceStrategyRequeues(store, order, strategyKey) {
  if (Object.prototype.hasOwnProperty.call(store.sourceStrategyRequeues || {}, strategyKey))
    return store.sourceStrategyRequeues[strategyKey];
  return store.history.filter(event => {
    if (event?.event !== "pre-egress-requeued") return false;
    const historicalOrder = store.orders[event.orderId];
    const historicalKey = event.strategyKey || (historicalOrder ? sourceStrategyKey(historicalOrder) : null);
    return historicalKey === strategyKey;
  }).length;
}

function ownerPid(order = {}) {
  const explicit = Number(order.claimedPid);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  const match = String(order.claimedBy || "").match(/(?:^|[-_:])([0-9]+)$/);
  return match ? Number(match[1]) : null;
}

function ownerLiveness(order = {}) {
  const pid = ownerPid(order);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but is not probeable from this token. Treat it as
    // alive so a permission boundary can never turn into a duplicate execution.
    return error?.code === "ESRCH" ? false : true;
  }
}
function evidenceProof(root, evidence = []) {
  return evidence.map(value => {
    const relative = typeof value === "string" ? value : value?.path;
    if (!relative) throw new Error("work-order evidence path is required");
    const file = assertPathInside(root, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`work-order evidence is missing: ${relative}`);
    return {path: String(relative).replaceAll("\\", "/"), sha256: fileSha(file)};
  });
}
function orderCore(order) {
  return {
    episode: order.episode,
    stage: order.stage,
    type: order.type,
    inputs: canonical(redact(order.inputs || {})),
    inputHashes: canonical(order.inputHashes || {}),
    dependencies: [...(order.dependencies || [])].sort(),
    allowedCapabilities: [...(order.allowedCapabilities || [])].sort(),
    completionContract: canonical(order.completionContract || {}),
    attemptPolicy: canonical(order.attemptPolicy || {}),
  };
}
function immutableKey(order) { return digest(orderCore(order)); }
function normalizeOrder(root, order) {
  const episode = assertEpisode(order.episode), type = String(order.type || "").trim(), stage = String(order.stage || "").trim();
  if (!stage || !type) throw new Error("work order requires stage and type");
  if (!Array.isArray(order.dependencies || [])) throw new Error(`work order ${order.id || type} dependencies must be an array`);
  const inputHashes = inputBinding(root, order.inputHashes || {}), core = orderCore({...order, episode, stage, type, inputHashes});
  const id = order.id || `WO-${episode}-${safe(stage)}-${safe(type)}-${digest(core).slice(0, 16)}`;
  if (!/^WO-[A-Z0-9._-]+$/i.test(id)) throw new Error(`work order id is invalid: ${id}`);
  const at = now();
  return {
    ...core,
    id,
    schemaVersion: WORK_ORDER_SCHEMA_VERSION,
    immutableHash: immutableKey({...core, id}),
    status: WorkOrderState.PENDING,
    attempts: 0,
    createdAt: at,
    updatedAt: at,
    claimedBy: null,
    claimedAt: null,
    nextEligibleAt: null,
    result: null,
    failure: null,
  };
}
function assertDag(orders) {
  const ids = new Set(Object.keys(orders));
  for (const order of Object.values(orders)) for (const dependency of order.dependencies || []) if (!ids.has(dependency)) throw new Error(`work order ${order.id} depends on missing ${dependency}`);
  const visiting = new Set(), visited = new Set();
  const visit = id => { if (visiting.has(id)) throw new Error(`work-order dependency cycle at ${id}`); if (visited.has(id)) return; visiting.add(id); for (const dependency of orders[id].dependencies || []) visit(dependency); visiting.delete(id); visited.add(id); };
  for (const id of ids) visit(id);
}
const terminalWorkOrderStates = new Set([WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED]);
const preSealWorkflowStage = /^(?:S12|S13|S14)(?:-|$)/i;
function maxAttemptsForOrder(order = {}) {
  const declared = Number(order?.attemptPolicy?.maxAttempts);
  // Engine-release grants (see prepareWorkflowSupersession) extend the declared budget without touching identity.
  const granted = Array.isArray(order?.attemptBudgetGrants) ? order.attemptBudgetGrants.reduce((sum, grant) => sum + Math.max(0, Number(grant?.attempts) || 0), 0) : 0;
  if (Number.isFinite(declared) && declared >= 1) return Math.floor(declared) + granted;
  // Older exact-review rows predate an explicit attempt policy. Preserve their immutable
  // identity while granting the same bounded second claim as newly created exact rows.
  if (order?.stage === "S15" && order?.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order?.inputs?.newOnly === true) return 2;
  return 1;
}

function supersedePreSealWorkflows(store) {
  const seals = Array.isArray(store.frontierSeals) ? store.frontierSeals : [];
  if (!seals.length) return;
  for (const order of Object.values(store.orders)) {
    if (order.type !== "RUN_STAGE_WORKFLOW" || !preSealWorkflowStage.test(String(order.stage || "")) || terminalWorkOrderStates.has(order.status)) continue;
    const createdAt = Date.parse(order.createdAt || "");
    if (!Number.isFinite(createdAt)) continue;
    const seal = seals
      .filter(row => row?.episode === store.episode && Number.isFinite(Date.parse(row.sealedAt || "")) && createdAt <= Date.parse(row.sealedAt))
      .sort((a, b) => Date.parse(b.sealedAt) - Date.parse(a.sealedAt))[0];
    if (!seal) continue;
    // A fresh live claim is allowed to finish or release; the next reconciliation then
    // terminalizes it. This avoids stealing a valid lease while still preventing any
    // released/dead-owner work from re-entering the generic ready queue.
    if (order.status === WorkOrderState.CLAIMED && ownerLiveness(order) !== false) continue;
    const priorStatus = order.status;
    order.status = WorkOrderState.BLOCKED;
    order.claimedBy = null;
    order.claimedAt = null;
    order.claimedPid = null;
    order.nextEligibleAt = null;
    order.failure = {
      classification: "superseded-by-s15-frontier-seal",
      message: `pre-seal ${order.stage} workflow superseded by sealed S15 frontier`,
      frontierToken: seal.token,
      batchHash: seal.batchHash,
      sealedAt: seal.sealedAt,
    };
    order.updatedAt = now();
    store.history.push({
      at: order.updatedAt,
      event: "s15-frontier-superseded-workflow",
      orderId: order.id,
      priorStatus,
      stage: order.stage,
      batchHash: seal.batchHash,
      frontierToken: seal.token,
    });
  }
}

// Once an exact S15 frontier has been sealed, the generic stage workflow is no longer a
// valid continuation.  Older supervisors could leave a RUN_STAGE_WORKFLOW row at S15 with
// no batch/frontier identity (or with a token from a different recovery generation); letting
// reconciliation promote that row back to READY reopens broad review replay beside the
// immutable typed DAG.  Preserve the row and its history, but terminalize it as a typed
// supersession.  A definitively live claim is left alone so the owner is never stolen; its
// next store boundary applies the same terminalization after release/death.
function supersedeStaleS15Workflows(store) {
  const seals = (Array.isArray(store.frontierSeals) ? store.frontierSeals : [])
    .filter(row => row?.episode === store.episode && String(row.batchHash || "").trim() && String(row.token || "").trim())
    .sort((a, b) => Date.parse(b.sealedAt || "") - Date.parse(a.sealedAt || ""));
  const seal = seals[0];
  if (!seal) return;
  for (const order of Object.values(store.orders)) {
    if (order.type !== "RUN_STAGE_WORKFLOW" || !/^S15(?:-|$)/i.test(String(order.stage || "")) || terminalWorkOrderStates.has(order.status)) continue;
    // A declared workflow wrapper may accompany the exact typed continuation, but only when
    // it carries the complete current recovery identity.  Generic/foreign-token wrappers stay
    // blocked; the typed DAG remains the authority for the actual review frontier.
    const inputs = order.inputs || {};
    const exactIdentity = inputs.batchHash === seal.batchHash &&
      inputs.recoveryId && inputs.recoveryToken && inputs.purpose && inputs.frontierDigest &&
      String(inputs.recoveryToken) !== String(seal.token);
    if (exactIdentity) continue;
    if (order.status === WorkOrderState.CLAIMED && ownerLiveness(order) !== false) continue;
    const priorStatus = order.status;
    order.status = WorkOrderState.BLOCKED;
    order.claimedBy = null;
    order.claimedAt = null;
    order.claimedPid = null;
    order.nextEligibleAt = null;
    order.failure = {
      classification: "superseded-by-exact-frontier",
      message: "generic S15 workflow superseded by the sealed exact frontier",
      batchHash: seal.batchHash,
      frontierToken: seal.token,
      staleBatchHash: inputs.batchHash || null,
      staleRecoveryToken: inputs.recoveryToken || null,
      reason: "generic RUN_STAGE_WORKFLOW lacks the current immutable exact recovery identity",
    };
    order.updatedAt = now();
    store.history.push({
      at: order.updatedAt,
      event: "s15-exact-frontier-superseded-generic-workflow",
      orderId: order.id,
      priorStatus,
      batchHash: seal.batchHash,
      frontierToken: seal.token,
      staleBatchHash: inputs.batchHash || null,
      staleRecoveryToken: inputs.recoveryToken || null,
    });
  }
}

// An exact S15 continuation is immutable by batch/frontier identity, but its recovery token is
// intentionally single-use. When a fresh token is synchronized after a bounded attempt, the
// old token's pending/ready/deferred orders must not remain claimable beside the replacement DAG.
// Completed evidence is historical and remains untouched; a live claim is also left alone so a
// valid owner is never stolen. A dead claim is reconciled as a typed supersession instead.
function supersedePriorRecoveryOrders(store, {
  batchHash,
  recoveryId,
  purpose,
  frontierDigest,
  recoveryToken,
} = {}) {
  const normalizedBatch = String(batchHash || "").trim();
  const normalizedRecoveryId = String(recoveryId || "").trim();
  const normalizedPurpose = String(purpose || "").trim();
  const normalizedFrontierDigest = String(frontierDigest || "").trim().toLowerCase();
  const normalizedToken = String(recoveryToken || "").trim();
  if (!normalizedBatch || !normalizedRecoveryId || !normalizedPurpose || !normalizedFrontierDigest || !normalizedToken) return;
  for (const order of Object.values(store.orders)) {
    const inputs = order.inputs || {};
    if (inputs.batchHash !== normalizedBatch || inputs.recoveryId !== normalizedRecoveryId ||
        inputs.purpose !== normalizedPurpose || String(inputs.frontierDigest || "").toLowerCase() !== normalizedFrontierDigest ||
        inputs.recoveryToken === normalizedToken || terminalWorkOrderStates.has(order.status)) continue;
    // Do not steal a live claim. It is not claimable by a second worker, and its owner can
    // finish/release before the next reconciliation applies the supersession.
    if (order.status === WorkOrderState.CLAIMED && ownerLiveness(order) !== false) continue;
    const priorStatus = order.status;
    order.status = WorkOrderState.BLOCKED;
    order.claimedBy = null;
    order.claimedAt = null;
    order.claimedPid = null;
    order.nextEligibleAt = null;
    order.failure = {
      classification: "superseded-recovery-token",
      message: "prior exact S15 continuation superseded by a fresh recovery token",
      batchHash: normalizedBatch,
      recoveryId: normalizedRecoveryId,
      purpose: normalizedPurpose,
      frontierDigest: normalizedFrontierDigest,
    };
    order.updatedAt = now();
    store.history.push({
      at: order.updatedAt,
      event: "s15-recovery-order-superseded",
      orderId: order.id,
      priorStatus,
      batchHash: normalizedBatch,
      recoveryId: normalizedRecoveryId,
      purpose: normalizedPurpose,
      frontierDigest: normalizedFrontierDigest,
    });
  }
}

function sameExactRecoveryIdentity(order, identity) {
  const inputs = order?.inputs || {};
  return order?.stage === "S15" &&
    inputs.batchHash === identity.batchHash &&
    inputs.recoveryId === identity.recoveryId &&
    inputs.recoveryToken === identity.recoveryToken &&
    inputs.purpose === identity.purpose &&
    String(inputs.frontierDigest || "").toLowerCase() === String(identity.frontierDigest || "").toLowerCase();
}

// A package can exit after its exact workflow wrapper has been claimed, leaving that wrapper
// FAILED while the typed recovery DAG is still the only authorized scope.  Reclaim only that
// current identity once; never revive a generic/foreign wrapper or an order that has already
// consumed this recovery bridge.  Dependents blocked solely by the failed wrapper are moved back
// to pending so the normal dependency projection can expose them after the parent completes.
function reclaimExactWorkflowRows(store, identities = []) {
  for (const identity of identities) {
    const exact = Object.values(store.orders).filter(order => sameExactRecoveryIdentity(order, identity) && order.type === "RUN_STAGE_WORKFLOW");
    for (const order of exact) {
      if (order.status !== WorkOrderState.FAILED || !["workflow-step-failed", "attempt-exhausted"].includes(order.failure?.classification)) continue;
      const alreadyReclaimed = store.history.some(event => event?.event === "exact-workflow-reclaimed" && event.orderId === order.id && event.recoveryToken === identity.recoveryToken);
      if (alreadyReclaimed) continue;
      const priorFailure = order.failure;
      const priorAttempts = Math.max(0, Number(order.attempts || 0));
      const maxAttempts = maxAttemptsForOrder(order);
      const history = store.history.filter(event => event?.orderId === order.id);
      const deferredAttempts = history.filter(event => event?.event === "deferred").length;
      const exhaustedByTypedDefers = order.failure?.classification === "attempt-exhausted" &&
        order.inputs?.packageScript === "media:review:llm" &&
        priorAttempts >= maxAttempts && deferredAttempts === priorAttempts &&
        !history.some(event => event?.event === "failed" || event?.event === "stale-claim-failed");
      if (order.failure?.classification === "attempt-exhausted" && !exhaustedByTypedDefers) continue;
      order.status = WorkOrderState.READY;
      order.claimedBy = null;
      order.claimedPid = null;
      order.claimedAt = null;
      order.nextEligibleAt = null;
      // An exhausted wrapper has consumed its declared budget. Reclaiming it grants exactly one
      // final bounded claim while preserving the immutable attempt policy and the full prior
      // history. A second exhaustion is not reclaimable because the durable reclaim marker below
      // makes this bridge single-use for the exact recovery token.
      if (exhaustedByTypedDefers) order.attempts = Math.max(0, maxAttempts - 1);
      order.failure = {
        classification: "exact-workflow-reclaimed",
        message: "current exact S15 workflow wrapper reclaimed after a durable step failure",
        priorFailure,
        ...(exhaustedByTypedDefers ? {
          reclaimReason: "typed-deferral-attempt-exhausted",
          exhaustedAttempts: priorAttempts,
          maxAttempts,
        } : {}),
      };
      order.updatedAt = now();
      store.history.push({
        at: order.updatedAt,
        event: "exact-workflow-reclaimed",
        orderId: order.id,
        batchHash: identity.batchHash,
        recoveryId: identity.recoveryId,
        recoveryToken: identity.recoveryToken,
        purpose: identity.purpose,
        frontierDigest: identity.frontierDigest,
        priorFailure,
        ...(exhaustedByTypedDefers ? {
          reclaimReason: "typed-deferral-attempt-exhausted",
          exhaustedAttempts: priorAttempts,
          maxAttempts,
        } : {}),
      });
    }
    for (const order of exact) {
      if (order.status !== WorkOrderState.BLOCKED || order.failure?.classification !== "dependency-blocked") continue;
      const parents = (order.dependencies || []).map(id => store.orders[id]).filter(Boolean);
      if (!parents.length || parents.some(parent => [WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(parent.status))) continue;
      order.status = WorkOrderState.PENDING;
      order.failure = null;
      order.updatedAt = now();
      store.history.push({
        at: order.updatedAt,
        event: "exact-workflow-dependent-reopened",
        orderId: order.id,
        batchHash: identity.batchHash,
        recoveryId: identity.recoveryId,
        recoveryToken: identity.recoveryToken,
        purpose: identity.purpose,
        frontierDigest: identity.frontierDigest,
      });
    }
  }
}

function reconcileRows(root, store, at = Date.now(), {activeBatchHash = null, recoveryToken = null, claimTtlMs = WORK_ORDER_CLAIM_TTL_MS} = {}) {
  assertDag(store.orders);
  const partialExactSolver = (order, parents) => {
    if (order?.stage !== "S15" || order?.type !== "SOLVE_S15_DEFICIENCY_NEW_ONLY" || order?.inputs?.newOnly !== true || order?.completionContract?.reviewedEdgesOnly !== true) return false;
    const failed = parents.filter(parent => [WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(parent?.status));
    if (!failed.length) return false;
    return failed.every(parent => parent?.stage === "S15" && parent?.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && parent?.inputs?.newOnly === true && parent?.inputs?.batchHash === order.inputs?.batchHash && parent?.inputs?.recoveryId === order.inputs?.recoveryId && parent?.inputs?.recoveryToken === order.inputs?.recoveryToken && String(parent?.inputs?.frontierDigest || "").toLowerCase() === String(order.inputs?.frontierDigest || "").toLowerCase());
  };
  const parentsBlocked = (order, parents) => parents.some(parent => [WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(parent?.status)) && !partialExactSolver(order, parents);
  for (const order of Object.values(store.orders)) {
    // Recovery-scoped reconciliation is used while an exact successor rewrites the shared
    // candidates sheet. Only rows carrying this recovery token may be rebound; unrelated S15
    // work retains its real hash binding and remains runnable until its own recovery reconciles.
    const scoped = !recoveryToken || String(order.inputs?.recoveryToken || "") === String(recoveryToken);
    const drift = scoped ? inputDrift(root, order) : null;
    if (drift && ![WorkOrderState.COMPLETED, WorkOrderState.FAILED].includes(order.status)) {
      order.status = WorkOrderState.BLOCKED;
      order.failure = {classification: "input-drift", message: drift};
      order.updatedAt = now();
      continue;
    }
    if (order.status === WorkOrderState.CLAIMED) {
      const claimedAt = Date.parse(order.claimedAt || "");
      const aliveNow = ownerLiveness(order);
      // A definitively dead owner cannot resume the claim. Reclaim it immediately even when
      // its heartbeat age is below the normal TTL; the TTL remains the protection for live or
      // unprobeable owners, so a slow healthy worker is never stolen.
      const stale = aliveNow === false || (Number.isFinite(claimedAt) && at - claimedAt >= Math.max(1, Number(claimTtlMs || WORK_ORDER_CLAIM_TTL_MS)));
      const alive = stale ? aliveNow : null;
      if (stale && alive === false) {
        const maxAttempts = maxAttemptsForOrder(order);
        const priorOwner = order.claimedBy || null;
        order.claimedBy = null;
        order.claimedAt = null;
        order.claimedPid = null;
        order.nextEligibleAt = null;
        if (Number(order.attempts || 0) < maxAttempts) {
          order.status = WorkOrderState.READY;
          order.failure = {classification: "stale-claim-recovered", message: `reclaimed after owner ${priorOwner || "unknown"} exited`};
          store.history.push({at: now(), event: "stale-claim-recovered", orderId: order.id, owner: priorOwner});
        } else {
          order.status = WorkOrderState.FAILED;
          order.failure = {classification: "stale-claim-attempt-exhausted", message: `owner ${priorOwner || "unknown"} exited after the attempt ceiling`};
          store.history.push({at: now(), event: "stale-claim-failed", orderId: order.id, owner: priorOwner});
        }
      }
    }
    // S15 batches are immutable. Once a newer current batch is explicitly supplied, old
    // non-terminal frontier orders become typed superseded records and can never re-enter the
    // ready queue. A fresh/live claim is left alone until its owner releases it.
    const orderBatchHash = order.inputs?.batchHash;
    if (activeBatchHash && order.stage === "S15" && orderBatchHash && orderBatchHash !== activeBatchHash && ![WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) {
      if (order.status !== WorkOrderState.CLAIMED || ownerLiveness(order) === false) {
        const priorStatus = order.status;
        order.status = WorkOrderState.BLOCKED;
        order.claimedBy = null;
        order.claimedAt = null;
        order.claimedPid = null;
        order.nextEligibleAt = null;
        order.failure = {classification: "superseded-batch", message: `immutable S15 order belongs to obsolete batch ${orderBatchHash}`};
        store.history.push({at: now(), event: "superseded-batch", orderId: order.id, priorStatus, batchHash: orderBatchHash, activeBatchHash});
      }
    }
    // A deferred order is not a free retry.  Once its bounded attempt budget is consumed,
    // reconciliation must terminalize it before the dependency pass can expose it as ready.
    // The old ordering promoted an exhausted defer to pending/ready and let the later claim
    // throw, which stranded the supervisor with a terminal job and a runnable-looking order.
    const maxAttempts = maxAttemptsForOrder(order);
    const deferExpired = order.status !== WorkOrderState.DEFERRED || !order.nextEligibleAt || Date.parse(order.nextEligibleAt) <= at;
    if ([WorkOrderState.DEFERRED, WorkOrderState.PENDING, WorkOrderState.READY].includes(order.status) &&
        deferExpired && Number(order.attempts || 0) >= maxAttempts) {
      const priorStatus = order.status;
      order.status = WorkOrderState.FAILED;
      order.claimedBy = null;
      order.claimedAt = null;
      order.claimedPid = null;
      order.nextEligibleAt = null;
      order.failure = {
        classification: "attempt-exhausted",
        message: `work order ${order.id} attempt ceiling reached`,
        attempts: Number(order.attempts || 0),
        maxAttempts,
      };
      store.history.push({at: now(), event: "attempt-exhausted", orderId: order.id, priorStatus, attempts: order.attempts, maxAttempts});
    } else if (order.status === WorkOrderState.DEFERRED && (!order.nextEligibleAt || Date.parse(order.nextEligibleAt) <= at)) {
      order.status = WorkOrderState.PENDING;
      order.nextEligibleAt = null;
    }
    if ([WorkOrderState.PENDING, WorkOrderState.READY].includes(order.status)) {
      const parents = (order.dependencies || []).map(id => store.orders[id]);
      if (parentsBlocked(order, parents)) {
        order.status = WorkOrderState.BLOCKED;
        order.failure = {classification: "dependency-blocked", message: "a required work order failed or was blocked"};
      } else if (parents.every(parent => parent.status === WorkOrderState.COMPLETED || (partialExactSolver(order, parents) && [WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(parent.status)))) order.status = WorkOrderState.READY;
      else order.status = WorkOrderState.PENDING;
    }
    order.updatedAt = now();
  }
  // A seal may have been written by an older supervisor revision. Reconcile it on every
  // store boundary so a same-token retry heals stale pre-seal S12-S14 workflows atomically.
  supersedePreSealWorkflows(store);
  // A sealed exact S15 frontier also supersedes legacy/generic S15 workflow rows.  The exact
  // continuation DAG uses typed RECONCILE_S15_RECOVERY orders and remains eligible below.
  supersedeStaleS15Workflows(store);
  // A prior reconciliation may have terminalized the exact reviewed-edges-only solver while
  // one or more sibling reviews were still pending. Once those siblings become terminal
  // failures, reopen only the solver whose complete immutable recovery identity matches them;
  // failed review rows remain immutable residual evidence and foreign solvers stay blocked.
  for (const order of Object.values(store.orders)) {
    if (order.status !== WorkOrderState.BLOCKED || order.failure?.classification !== "dependency-blocked") continue;
    if (recoveryToken && String(order.inputs?.recoveryToken || "") !== String(recoveryToken)) continue;
    const parents = (order.dependencies || []).map(id => store.orders[id]).filter(Boolean);
    if (partialExactSolver(order, parents)) {
      // Reopen the projection first. It is READY only when every dependency is either a
      // completed edge or an identity-matching terminal exact-review residual; a live sibling
      // must continue to hold the solver at PENDING.
      order.status = WorkOrderState.PENDING;
      order.failure = null;
      order.claimedBy = null;
      order.claimedPid = null;
      order.claimedAt = null;
      order.nextEligibleAt = null;
      if (parents.every(parent => parent.status === WorkOrderState.COMPLETED || (partialExactSolver(order, parents) && [WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(parent.status)))) order.status = WorkOrderState.READY;
      order.updatedAt = now();
      store.history.push({
        at: order.updatedAt,
        event: "partial-exact-solver-reopened",
        orderId: order.id,
        batchHash: order.inputs?.batchHash || null,
        recoveryId: order.inputs?.recoveryId || null,
        recoveryToken: order.inputs?.recoveryToken || null,
        frontierDigest: order.inputs?.frontierDigest || null,
      });
    }
  }
  // Superseding a parent can newly invalidate a dependent that was visited earlier in the
  // pass. Re-run only the dependency projection; this is deterministic and idempotent.
  for (const order of Object.values(store.orders)) {
    if (![WorkOrderState.PENDING, WorkOrderState.READY].includes(order.status)) continue;
    const parents = (order.dependencies || []).map(id => store.orders[id]);
    if (parentsBlocked(order, parents)) {
      order.status = WorkOrderState.BLOCKED;
      order.failure = {classification: "dependency-blocked", message: "a required work order failed or was blocked"};
      order.updatedAt = now();
    }
  }
  return store;
}

export function workOrderPath(root, jobId) { return workOrderFile(root, jobId); }
export function loadWorkOrderStore({root = process.cwd(), episode, jobId} = {}) { return loadUnlocked(root, episode, jobId); }
export function workOrderId(order) { return `WO-${assertEpisode(order.episode)}-${safe(order.stage)}-${safe(order.type)}-${digest(orderCore({...order, episode: assertEpisode(order.episode)})).slice(0, 16)}`; }
export function makeWorkOrder({root = process.cwd(), ...order} = {}) { return normalizeOrder(root, {...order, id: order.id || workOrderId(order)}); }
const liveWorkflowStates = new Set([WorkOrderState.PENDING, WorkOrderState.READY, WorkOrderState.CLAIMED, WorkOrderState.DEFERRED]);
const workflowTerminalStates = new Set([WorkOrderState.FAILED, WorkOrderState.BLOCKED]);

function workflowRetryKey(stage, causeId) { return digest({stage, causeId}); }
// The newest ledgered retry cause for a stage whose generation still has a live (non-terminal) order, or null.
// Job-state cause markers can be cleared (input-change pending) or spent while their generation still runs.
export function liveWorkflowRetryCause(store, stage) {
  const live = Object.values(store?.workflowRetryCauses || {}).filter(use => use?.stage === stage && use.causeId && use.successorOrderIds?.length
    && use.successorOrderIds.some(id => store.orders?.[id] && !workflowTerminalStates.has(store.orders[id].status)));
  const newest = live.at(-1);
  return newest ? {id: newest.causeId, kind: newest.causeKind, reason: newest.reason, details: newest.causeDetails} : null;
}
// True when a retry cause already minted a generation and every order of it is terminal (the cause is spent).
export function workflowRetryCauseSpent(store, stage, causeId) {
  const use = store?.workflowRetryCauses?.[workflowRetryKey(stage, causeId)];
  return Boolean(use?.successorOrderIds?.length) && use.successorOrderIds.every(id => workflowTerminalStates.has(store.orders?.[id]?.status));
}

const S06_OUTPUT_FLAGS = new Set(["--out", "--output", "--output-dir", "--output_dir"]);
function s06DeclaredInputPaths(root, episode, step) {
  const profile = readChannelProfile(root), values = [...(Array.isArray(step.inputs) ? step.inputs : [])];
  for (let index = 0; index < (step.args || []).length; index += 1) {
    const flag = String(step.args[index] || "");
    if (!flag.startsWith("--") || S06_OUTPUT_FLAGS.has(flag)) continue;
    const value = String(step.args[index + 1] || "");
    if (value.includes("/") || value.includes("\\") || /\.[a-z0-9]{1,10}$/i.test(value)) values.push(value);
  }
  const paths = [];
  for (const raw of values) {
    const value = String(raw).replaceAll("EP###", episode);
    let resolved = value;
    if (value.startsWith("{channelProfile.research.")) {
      const field = value.slice("{channelProfile.research.".length, -1);
      resolved = field === "structureFile"
        ? safeResearchPath(root, profile?.research?.structureFile, episode, "structureFile")
        : resolveResearchPlaceholder(root, value, episode, profile);
    } else if (value === "{channelProfile.channel_standards_file}") {
      resolved = safeResearchPath(root, profile?.channel_standards_file || profile?.channelStandardsFile, episode, "channel_standards_file");
    }
    if (!resolved) {
      paths.push({declared: value, path: null, kind: "unresolved-profile-path"});
      continue;
    }
    const normalized = String(resolved).replaceAll("\\", "/");
    if (path.isAbsolute(normalized) || normalized.includes(":") || normalized.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("S06 workflow input path is unsafe: " + value);
    }
    paths.push({declared: value, path: normalized});
  }
  return paths;
}

function s06PathIdentity(root, relative) {
  const base = path.resolve(root), absolute = path.resolve(base, relative);
  if (absolute !== base && !absolute.startsWith(base + path.sep)) throw new Error("S06 workflow input escapes project root: " + relative);
  if (!fs.existsSync(absolute)) return {kind: "missing"};
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) throw new Error("S06 workflow input may not be a symlink: " + relative);
  if (stat.isFile()) return {kind: "file", bytes: stat.size, sha256: fileSha(absolute)};
  if (!stat.isDirectory()) throw new Error("S06 workflow input has an unsupported filesystem type: " + relative);
  const rows = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const current = path.join(directory, entry.name), child = path.relative(base, current).replaceAll("\\", "/");
      if (entry.isSymbolicLink()) throw new Error("S06 workflow input directory contains a symlink: " + child);
      if (entry.isDirectory()) visit(current);
      else if (entry.isFile()) rows.push({path: child, bytes: fs.statSync(current).size, sha256: fileSha(current)});
      else throw new Error("S06 workflow input directory contains an unsupported entry: " + child);
    }
  };
  visit(absolute);
  return {kind: "directory", entryCount: rows.length, sha256: digest(rows)};
}

function s06WorkflowInputIdentity(root, episode, step, predecessorIdentitySha256) {
  const replaceTokens = value => {
    if (Array.isArray(value)) return value.map(replaceTokens);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceTokens(item)]));
    return typeof value === "string" ? value.replaceAll("EP###", episode) : value;
  };
  const resolvedStep = canonical(redact(replaceTokens(step)));
  const inputs = s06DeclaredInputPaths(root, episode, step).map(row => ({
    declared: row.declared, path: row.path, projection: row.path ? s06PathIdentity(root, row.path) : {kind: row.kind},
  }));
  const basis = {stepContractSha256: digest(resolvedStep), predecessorIdentitySha256: predecessorIdentitySha256 || null, inputs};
  return {...basis, identitySha256: digest(basis)};
}

function prepareWorkflowSupersession(store, normalizedOrders, {engineTreeHash = null, supersedeLivePriorGeneration = false} = {}) {
  const workflowOrders = normalizedOrders.filter(order => order.type === "RUN_STAGE_WORKFLOW");
  if (!workflowOrders.length) return {previousByStep: new Map(), cause: null, ledgerKey: null};

  const stage = workflowOrders[0].stage;
  if (workflowOrders.some(order => order.stage !== stage)) throw new Error("workflow retry batch must contain one stage");
  const cause = workflowOrders[0].inputs?.workflowRetry || null;
  if (workflowOrders.some(order => JSON.stringify(order.inputs?.workflowRetry || null) !== JSON.stringify(cause)))
    throw new Error("workflow retry cause drift within stage DAG");

  const incomingIds = new Set(workflowOrders.map(order => order.id));
  const priorRows = Object.values(store.orders).filter(order =>
    order.type === "RUN_STAGE_WORKFLOW" && order.stage === stage && !incomingIds.has(order.id));
  if (!cause) return {previousByStep: new Map(), cause: null, ledgerKey: null};
  const livePrior = priorRows.filter(order => liveWorkflowStates.has(order.status));
  if (livePrior.length) {
    const s06InputChange = stage === "S06" && ["input-change", "s06-authoring-input-drift"].includes(cause.kind),
      liveClaims = livePrior.filter(order => order.status === WorkOrderState.CLAIMED && ownerLiveness(order) !== false);
    if ((!supersedeLivePriorGeneration && !s06InputChange) || liveClaims.length) {
      const details = (liveClaims.length ? liveClaims : livePrior).map(order => `${order.id}:${order.status}`).join(", ");
      throw new Error(`live workflow order prevents stage ${stage} retry/supersession: ${details}`);
    }
    for (const order of livePrior) {
      const priorStatus = order.status;
      order.status = WorkOrderState.BLOCKED;
      order.claimedBy = null;
      order.claimedAt = null;
      order.claimedPid = null;
      order.nextEligibleAt = null;
      order.failure = {
        classification: s06InputChange ? "superseded-by-s06-input-change" : "workflow-order-not-ready",
        message: s06InputChange ? "S06 authoring inputs changed; the previous workflow generation is stale" : `stage ${stage} has a newer workflow retry cause`,
        retryCauseId: cause.id,
        retryCauseKind: cause.kind,
      };
      order.updatedAt = now();
      store.history.push({
        at: order.updatedAt,
        event: s06InputChange ? "s06-workflow-superseded-by-input-change" : "workflow-order-superseded-by-stage-retry",
        stage,
        orderId: order.id,
        priorStatus,
        retryCauseId: cause.id,
        retryCauseKind: cause.kind,
      });
    }
  }
  const ledgerKey = workflowRetryKey(stage, cause.id);
  const priorUse = store.workflowRetryCauses[ledgerKey];
  if (priorUse) {
    const currentGeneration = workflowOrders.every(order => store.orders[order.id]);
    if (!currentGeneration || priorUse.successorOrderIds.some(id => !store.orders[id]))
      throw new Error(`workflow retry cause already consumed for ${stage}: ${cause.id}`);
    const terminalIds = priorUse.successorOrderIds.filter(id => workflowTerminalStates.has(store.orders[id].status));
    if (terminalIds.length) {
      // A step that failed within its attempt budget (e.g. its worker was interrupted by a host restart) is
      // resumable: requeue it and its dependency-blocked successors instead of stranding the generation
      // (Video 1 S06 after a laptop restart, 2026-09-26). Exhausted budgets and real blocks stay terminal.
      const dependencyBlocked = order => order.status === WorkOrderState.BLOCKED && order.failure?.classification === "dependency-blocked";
      const terminal = terminalIds.map(id => store.orders[id]);
      // A step that exhausted its attempts on one engine build gets ONE fresh budget per newly adopted engine
      // tree (same rule as the input-change retry budget): the release may be the fix for what failed it
      // (Video 1 S06 author step exhausted both attempts on a job-path defect, 2026-09-26). Never twice per build.
      const failedExhausted = order => order.status === WorkOrderState.FAILED && order.failure?.classification === "workflow-step-failed" && Number(order.attempts || 0) >= maxAttemptsForOrder(order);
      const grantable = order => engineTreeHash && failedExhausted(order) && !(order.attemptBudgetGrants || []).some(grant => grant?.engineTreeHash === engineTreeHash)
        && order.failure?.engineTreeHash !== engineTreeHash;
      if (terminal.some(grantable) && terminal.every(order => grantable(order) || dependencyBlocked(order) || !failedExhausted(order))) {
        const grantedAt = now();
        for (const order of terminal.filter(grantable)) {
          order.attemptBudgetGrants = [...(order.attemptBudgetGrants || []), {engineTreeHash, attempts: 1, at: grantedAt}];
          store.history.push({at: grantedAt, event: "workflow-order-attempt-budget-granted-for-engine-release", stage, orderId: order.id, engineTreeHash, attempts: Number(order.attempts || 0)});
        }
      }
      const inBudget = order => order.status === WorkOrderState.FAILED && Number(order.attempts || 0) < maxAttemptsForOrder(order);
      if (!terminal.some(inBudget) || !terminal.every(order => inBudget(order) || dependencyBlocked(order)))
        throw new Error(`workflow retry cause already produced a terminal order for ${stage}: ${cause.id}`);
      const at = now();
      for (const order of terminal) {
        const priorStatus = order.status;
        order.status = inBudget(order) ? WorkOrderState.READY : WorkOrderState.PENDING;
        order.claimedBy = null; order.claimedPid = null; order.claimedAt = null;
        order.previousFailure = order.failure || null; order.failure = null; order.updatedAt = at;
        store.history.push({at, event: "workflow-order-requeued-within-attempt-budget", stage, orderId: order.id, priorStatus, attempts: Number(order.attempts || 0), retryCauseId: cause.id});
      }
    }
    // A repeated supervisor pass for the same retry is a resume of the already-published DAG,
    // not permission to supersede its orders again.
    return {previousByStep: new Map(), cause, ledgerKey, existingGeneration: true};
  }

  const previousByStep = new Map(), previousRowsByStep = new Map();
  for (const order of priorRows) {
    const stepId = String(order.inputs?.stepId || "");
    if (!stepId) continue;
    const rows = previousRowsByStep.get(stepId) || [];
    rows.push(order);
    previousRowsByStep.set(stepId, rows);
    const previous = previousByStep.get(stepId);
    if (!previous || Date.parse(order.createdAt || "") >= Date.parse(previous.createdAt || "")) previousByStep.set(stepId, order);
  }
  return {previousByStep, previousRowsByStep, priorRows, cause, ledgerKey};
}

export function ensureWorkOrders({root = process.cwd(), episode, jobId, orders = [], activeBatchHash = null, recoveryToken = null, engineTreeHash = null, supersedeLivePriorGeneration = false, at = Date.now()} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    const sealed = activeBatchHash && Array.isArray(store.frontierSeals)
      ? store.frontierSeals.find(row => row?.episode === assertEpisode(episode) && row?.batchHash === activeBatchHash)
      : null;
    if (sealed && !recoveryToken) {
      store.history.push({at: now(), event: "s15-frontier-reactivation-denied", batchHash: activeBatchHash, frontierToken: sealed.token});
      reconcileRows(root, store, at, {activeBatchHash, recoveryToken});
      return store;
    }
    if (recoveryToken && !/^[A-Za-z0-9._:-]{8,200}$/.test(String(recoveryToken))) throw new Error("S15 recovery token is malformed");
    if (sealed && recoveryToken && String(recoveryToken) === sealed.token) throw new Error("S15 reactivation requires a new recovery token");
    const normalizedOrders = orders.map(raw => normalizeOrder(root, raw));
    const workflowRetry = prepareWorkflowSupersession(store, normalizedOrders, {engineTreeHash, supersedeLivePriorGeneration});
    // Synchronizing a replacement exact continuation is the sole operation allowed to reopen a
    // sealed batch. Before adding it, retire only prior orders with the same exact identity and
    // a different token; generic S15 orders and completed historical evidence remain untouched.
    const replacementIdentities = new Map();
    for (const next of normalizedOrders) {
      const inputs = next.inputs || {};
      if (!inputs.recoveryId || !inputs.recoveryToken || !inputs.purpose || !inputs.frontierDigest || !inputs.batchHash) continue;
      const key = [inputs.batchHash, inputs.recoveryId, inputs.purpose, String(inputs.frontierDigest).toLowerCase(), inputs.recoveryToken].join("\u0000");
      replacementIdentities.set(key, {
        batchHash: inputs.batchHash,
        recoveryId: inputs.recoveryId,
        purpose: inputs.purpose,
        frontierDigest: inputs.frontierDigest,
        recoveryToken: inputs.recoveryToken,
      });
    }
    for (const identity of replacementIdentities.values()) {
      supersedePriorRecoveryOrders(store, identity);
      reclaimExactWorkflowRows(store, [identity]);
    }
    for (const next of normalizedOrders) {
      const prior = store.orders[next.id];
      if (prior) {
        if (prior.immutableHash !== next.immutableHash) throw new Error(`work order identity drift: ${next.id}`);
        continue;
      }
      if (next.type === "RUN_STAGE_WORKFLOW" && workflowRetry.cause && !workflowRetry.existingGeneration) {
        const stepId = String(next.inputs?.stepId || ""),
          previous = workflowRetry.previousByStep.get(stepId),
          predecessors = workflowRetry.previousRowsByStep?.get(stepId) || [];
        // A job input revision changed this stage's inputs: its completed steps must re-run in every stage,
        // never be copied forward (Video 1 S05 reused a pre-revision transcription).
        const selectiveS06Retry = next.stage === "S06" && workflowRetry.cause.kind === "s06-authoring-input-drift";
        const priorStepIdentity = previous?.inputs?.workflowInputIdentity?.identitySha256;
        const nextStepIdentity = next.inputs?.workflowInputIdentity?.identitySha256;
        const sameS06Inputs = Boolean(priorStepIdentity && nextStepIdentity && priorStepIdentity === nextStepIdentity);
        const s06InputChangeRetry = next.stage === "S06" && workflowRetry.cause.kind === "input-change";
        // S15's independent verifier consumes a receipt produced by the preceding steps. A
        // recovered/adopted generation must re-run the whole small DAG so its review queue,
        // final selections, receipt, and verifier all describe the same current evidence.
        const s15ReceiptRefreshRetry = next.stage === "S15" && [
          "adopted-engine-repair", "bounded-stage-retry", "history-sourcing-invalidation", "input-change", "job-revision",
          "provider-preflight-refresh", "s15-quality-gap-recovery", "s15-transport-frontier", "terminal-recovery",
        ].includes(workflowRetry.cause.kind);
        // An adopted engine repair and the pool-first flow release both change the
        // executable contract for the stage. Reusing a completed predecessor step
        // here can make the supervisor report success without running the newly
        // declared package workflow (S08 provider preflight and S09 plan rebuild).
        const invalidateCompletedSteps = ["job-revision", "history-sourcing-invalidation", "adopted-engine-repair", "adopted-engine-release", "pool-first-flow-release"].includes(workflowRetry.cause.kind) || s06InputChangeRetry;
        const invalidateThisCompletedStep = invalidateCompletedSteps || s15ReceiptRefreshRetry || (selectiveS06Retry && previous?.status === WorkOrderState.COMPLETED && !sameS06Inputs);
        if (previous?.status === WorkOrderState.COMPLETED && !invalidateThisCompletedStep) {
          next.status = WorkOrderState.COMPLETED;
          next.result = previous.result || null;
          next.attempts = previous.attempts || 0;
          next.reusedFromOrderId = previous.id;
          next.completedAt = previous.completedAt || previous.updatedAt || previous.createdAt;
          store.history.push({at: now(), event: "workflow-order-reused-after-retry", stage: next.stage, orderId: next.id, sourceOrderId: previous.id, retryCauseId: workflowRetry.cause.id});
        } else {
          const supersededRows = predecessors.filter(order => workflowTerminalStates.has(order.status) || (invalidateThisCompletedStep && order.status === WorkOrderState.COMPLETED));
          if (supersededRows.length) {
            next.supersedes = {
              predecessorId: previous?.id || supersededRows.at(-1).id,
              predecessorIds: supersededRows.map(order => order.id),
              causeId: workflowRetry.cause.id,
              reason: workflowRetry.cause.reason,
            };
            for (const predecessor of supersededRows) {
              if (predecessor.status === WorkOrderState.COMPLETED && invalidateThisCompletedStep) {
                store.history.push({at: now(), event: s15ReceiptRefreshRetry ? "s15-treatment-ladder-workflow-step-invalidated-by-recovery" : selectiveS06Retry ? "s06-workflow-step-invalidated-by-input-identity" : s06InputChangeRetry ? "s06-workflow-step-invalidated-by-input-change" : "workflow-completed-step-invalidated-by-job-revision",
                  stage: next.stage, stepId: next.inputs?.stepId, predecessorId: predecessor.id, successorId: next.id,
                  priorInputIdentitySha256: priorStepIdentity || null, nextInputIdentitySha256: nextStepIdentity || null,
                  retryCauseId: workflowRetry.cause.id, retryCauseKind: workflowRetry.cause.kind, reason: workflowRetry.cause.reason,
                  engineTreeHash: s15ReceiptRefreshRetry ? engineTreeHash || null : undefined});
              } else if (workflowTerminalStates.has(predecessor.status)) {
                store.history.push({at: now(), event: "workflow-order-superseded", stage: next.stage, predecessorId: predecessor.id, successorId: next.id, causeId: workflowRetry.cause.id, causeKind: workflowRetry.cause.kind, reason: workflowRetry.cause.reason});
              }
            }
          }
        }
      }
      if (next.type === "RUN_STAGE_WORKFLOW" && workflowRetry.cause && !workflowRetry.existingGeneration) {
        const stagePredecessorIds = (workflowRetry.priorRows || []).map(order => order.id);
        if (stagePredecessorIds.length) next.supersedes = {...(next.supersedes || {}), stagePredecessorIds};
      }
      store.orders[next.id] = next;
      store.history.push({at: now(), event: "created", orderId: next.id, type: next.type, stage: next.stage});
    }
    if (workflowRetry.cause && !workflowRetry.existingGeneration) {
      const predecessors = workflowRetry.priorRows || [];
      store.workflowRetryCauses[workflowRetry.ledgerKey] = {
        stage: normalizedOrders[0].stage,
        causeId: workflowRetry.cause.id,
        causeKind: workflowRetry.cause.kind,
        reason: workflowRetry.cause.reason,
        ...(workflowRetry.cause.details ? {causeDetails: workflowRetry.cause.details} : {}),
        predecessorOrderIds: predecessors.map(order => order.id),
        successorOrderIds: normalizedOrders.map(order => order.id),
        recordedAt: now(),
      };
    }
    assertDag(store.orders);
    reconcileRows(root, store, at, {activeBatchHash, recoveryToken});
    return store;
  });
}
export function reconcileWorkOrders({root = process.cwd(), episode, jobId, activeBatchHash = null, recoveryToken = null, claimTtlMs = WORK_ORDER_CLAIM_TTL_MS} = {}) {
  return withStoreLock(root, episode, jobId, store => reconcileRows(root, store, Date.now(), {activeBatchHash, recoveryToken, claimTtlMs}));
}
export function readyWorkOrders({root = process.cwd(), episode, jobId, activeBatchHash = null, claimTtlMs = WORK_ORDER_CLAIM_TTL_MS} = {}) {
  const store = reconcileWorkOrders({root, episode, jobId, activeBatchHash, claimTtlMs});
  return Object.values(store.orders).filter(order => order.status === WorkOrderState.READY).sort((a, b) => a.id.localeCompare(b.id));
}

function routeCapabilityTask(order = {}) {
  const capabilities = new Set((order.allowedCapabilities || []).map(value => String(value || "").trim().toLowerCase()));
  const identity = `${String(order.type || "")} ${(order.stage || "")} ${[...capabilities].join(" ")}`.toLowerCase();
  if (capabilities.has("temporal-video-review") || /temporal|video|action-window/.test(identity)) {
    return {modality: "video", temporalRequired: true, authoritativeRequired: true};
  }
  if (capabilities.has("multimodal-review") || capabilities.has("image-semantic") || /visual|image|frame|review/.test(identity)) {
    return {modality: "image", authoritativeRequired: true};
  }
  return {operation: "deterministic", modality: "local", authoritativeRequired: true};
}

/**
 * Plan a route for a durable work order without granting provider authority or mutating the
 * order store. The caller supplies current lane qualification/health/authorization; a work order
 * may describe review work even when the route plan is currently empty or denied.
 */
export function planWorkOrderRoute({root = process.cwd(), order, availableLanes = [], laneResolver, now = Date.now(), cachedEvidence = false} = {}) {
  if (!order || typeof order !== "object") throw new Error("work-order route planning requires an order");
  const lanes = typeof laneResolver === "function" ? (laneResolver(order) || []) : (Array.isArray(order.routingLanes) ? order.routingLanes : availableLanes);
  const route = selectFreeFirstRoute({root, task: routeCapabilityTask(order), availableLanes: lanes, now, cachedEvidence});
  return {schemaVersion: 1, workOrderId: order.id || null, task: routeCapabilityTask(order), route, authorityMinted: false};
}

export function planReadyWorkOrderRoutes({root = process.cwd(), orders = [], availableLanes = [], laneResolver, now = Date.now()} = {}) {
  return orders.map(order => planWorkOrderRoute({root, order, availableLanes, laneResolver, now}));
}
function transition({root, episode, jobId, id, owner, recoveryToken = null, next, mutate} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    if (order.status !== next.from) throw new Error(`work order ${id} is ${order.status}, expected ${next.from}`);
    if (owner && order.claimedBy && order.claimedBy !== owner) throw new Error(`work order ${id} is claimed by another owner`);
    mutate(order, store);
    order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: next.event, orderId: id, status: order.status, owner: owner || null});
    // Re-evaluate dependents after the transition itself. Reconciliation before mutation cannot
    // release the next DAG unit until a second supervisor boundary, which strands valid resumes.
    reconcileRows(root, store, Date.now(), {recoveryToken});
    return store;
  });
}
export function claimWorkOrder({root = process.cwd(), episode, jobId, id, owner = `worker-${process.pid}`, recoveryToken = null} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    if (order.status !== WorkOrderState.READY) throw new Error(`work order ${id} is not ready`);
    if (order.attempts >= maxAttemptsForOrder(order)) throw new Error(`work order ${id} attempt ceiling reached`);
    order.status = WorkOrderState.CLAIMED; order.attempts += 1; order.claimedBy = owner; order.claimedPid = process.pid; order.claimedAt = now(); order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: "claimed", orderId: id, attempt: order.attempts, owner});
    return store;
  });
}
export function completeWorkOrder({root = process.cwd(), episode, jobId, id, owner, recoveryToken = null, result = {}, evidence = []} = {}) {
  return transition({root, episode, jobId, id, owner, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "completed"}, mutate: (order) => { order.status = WorkOrderState.COMPLETED; order.result = {value: redact(result), evidence: evidenceProof(root, evidence)}; order.claimedBy = null; order.claimedPid = null; order.claimedAt = null; }});
}
export function deferWorkOrder({root = process.cwd(), episode, jobId, id, owner, recoveryToken = null, nextEligibleAt, reason} = {}) {
  return transition({root, episode, jobId, id, owner, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "deferred"}, mutate: (order) => { if (!Number.isFinite(Date.parse(nextEligibleAt || ""))) throw new Error("deferred work order requires nextEligibleAt"); order.status = WorkOrderState.DEFERRED; order.nextEligibleAt = nextEligibleAt; order.failure = {classification: "deferred", message: redact(String(reason || "worker deferred"))}; order.claimedBy = null; order.claimedPid = null; order.claimedAt = null; }});
}
export function failWorkOrder({root = process.cwd(), episode, jobId, id, owner, recoveryToken = null, classification = "worker-failure", message = "work order failed", engineTreeHash = null} = {}) {
  return transition({root, episode, jobId, id, owner, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "failed"}, mutate: (order) => { order.status = WorkOrderState.FAILED; order.failure = {classification, message: redact(String(message)), ...(engineTreeHash ? {engineTreeHash} : {})}; order.claimedBy = null; order.claimedPid = null; order.claimedAt = null; }});
}

// A package launcher/validator can fail before a provider call or external side effect.  That
// boundary is retryable under the same sealed source generation for at most two zero-yield
// outcomes; resetting the attempt counter is safe only when the immutable source identity and
// zero-egress proof still match.  A repeated fingerprint or exhausted strategy is circuit-dead
// rather than a hidden third attempt.  The exact source and metadata-only materialization orders
// share this bridge; generic S15 work does not.  Materialization retains its stricter one-shot
// fallback guard below.
export function requeuePreEgressSourceWorkOrder({root = process.cwd(), episode, jobId, id, owner, recoveryToken = null, providerCalls = 0, networkRequests = 0, externalSideEffect = false, fingerprint, classification = "pre-egress-retryable", message = "pre-egress source execution failed before provider dispatch", countStrategyAttempt = true} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    const sourceOrder = order.stage === "S15" && order.type === "ACQUIRE_SOURCE_CANDIDATES";
    const materializationOrder = order.stage === "S15" && order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE";
    if (!sourceOrder && !materializationOrder) throw new Error(`pre-egress retry is limited to exact S15 source/materialization work: ${id}`);
    if (!recoveryToken || String(order.inputs?.recoveryToken || "") !== String(recoveryToken) || !order.inputs?.recoveryId || !order.inputs?.purpose || !order.inputs?.frontierDigest || !order.inputs?.batchHash)
      throw new Error(`pre-egress retry identity is incomplete for ${id}`);
    if (sourceOrder && (order.inputs.networkAllowed !== false || order.inputs.transmissionOpened !== false || Number(order.inputs.providerCalls || 0) !== 0))
      throw new Error(`pre-egress retry source order is not sealed closed: ${id}`);
    if (materializationOrder && (order.inputs.newOnly !== true || order.inputs.transmissionOpened === true || order.inputs.networkAllowed === true))
      throw new Error(`pre-egress retry materialization order is not an exact closed new-only unit: ${id}`);
    if (Number(providerCalls) !== 0 || Number(networkRequests) !== 0 || externalSideEffect === true) throw new Error(`pre-egress retry requires providerCalls=0, networkRequests=0, and no external side effect: ${id}`);
    const retryFingerprint = String(fingerprint || crypto.createHash("sha256").update(JSON.stringify({id, classification, message})).digest("hex"));
    if (store.history.some(event => event?.event === "pre-egress-requeued" && event.orderId === id && event.fingerprint === retryFingerprint))
      throw new Error(`pre-egress retry fingerprint already consumed for ${id}`);
    const strategyKey = sourceStrategyKey(order);
    const strategyFingerprint = sourceStrategyFingerprint(order, strategyKey);
    const priorStrategyRequeues = sourceOrder ? priorSourceStrategyRequeues(store, order, strategyKey) : 0;
    const infrastructureRetry = sourceOrder && countStrategyAttempt === false;
    const priorInfrastructureRequeues = store.history.filter(event => event?.event === "pre-egress-infrastructure-requeued" && event.orderId === id).length;
    if (infrastructureRetry && priorInfrastructureRequeues >= 2)
      throw new Error(`pre-egress infrastructure retry exhausted after two bounded outcomes for ${id}`);
    if (sourceOrder && countStrategyAttempt !== false && priorStrategyRequeues >= 2)
      throw new Error(`pre-egress retry strategy fingerprint exhausted after two zero-yield outcomes for ${id}`);
    if (order.status !== WorkOrderState.FAILED && order.status !== WorkOrderState.CLAIMED) throw new Error(`work order ${id} is ${order.status}, not a failed/claimed pre-egress exact order`);
    if (owner && order.claimedBy && order.claimedBy !== owner) throw new Error(`work order ${id} is claimed by another owner`);
    const priorStatus = order.status;
    order.status = WorkOrderState.READY;
    order.attempts = 0;
    order.claimedBy = null;
    order.claimedPid = null;
    order.claimedAt = null;
    order.nextEligibleAt = null;
    order.failure = {classification, message: redact(String(message)), retryFingerprint, providerCalls: 0, networkRequests: 0, externalSideEffect: false};
    order.updatedAt = now();
    if (sourceOrder && countStrategyAttempt !== false) store.sourceStrategyRequeues[strategyKey] = priorStrategyRequeues + 1;
    store.history.push({at: order.updatedAt, event: infrastructureRetry ? "pre-egress-infrastructure-requeued" : "pre-egress-requeued", orderId: id, priorStatus, fingerprint: retryFingerprint, strategyFingerprint, strategyKey, countStrategyAttempt: countStrategyAttempt !== false, batchHash: order.inputs.batchHash, recoveryId: order.inputs.recoveryId, recoveryToken: order.inputs.recoveryToken, purpose: order.inputs.purpose, frontierDigest: order.inputs.frontierDigest});
    // A failed source parent may have terminalized its exact frontier dependent. Reopen only
    // same-token dependency-blocked S15 rows; unrelated work and generic wrappers stay intact.
    for (const dependent of Object.values(store.orders)) {
      if (dependent.stage !== "S15" || dependent.inputs?.recoveryToken !== recoveryToken || dependent.inputs?.recoveryId !== order.inputs.recoveryId || dependent.inputs?.purpose !== order.inputs.purpose || String(dependent.inputs?.frontierDigest || "").toLowerCase() !== String(order.inputs.frontierDigest || "").toLowerCase()) continue;
      if (!(dependent.dependencies || []).includes(id) || dependent.status !== WorkOrderState.BLOCKED || dependent.failure?.classification !== "dependency-blocked") continue;
      dependent.status = WorkOrderState.PENDING;
      dependent.attempts = 0;
      dependent.claimedBy = null;
      dependent.claimedPid = null;
      dependent.claimedAt = null;
      dependent.nextEligibleAt = null;
      dependent.failure = null;
      dependent.updatedAt = now();
      store.history.push({at: dependent.updatedAt, event: "pre-egress-dependent-reopened", orderId: dependent.id, parentOrderId: id, recoveryId: order.inputs.recoveryId, recoveryToken});
    }
    reconcileRows(root, store, Date.now(), {recoveryToken});
    return store;
  });
}

// A bounded materialization adapter may have made one source request and still produce no local
// artifact (for example, a provider thumbnail can fail while its declared download URL remains
// usable). Reopen only that exact new-only unit once, with the observed request count recorded;
// no source work, generic review, or foreign recovery is admitted through this bridge.
export function requeueExactMaterializationWorkOrder({root = process.cwd(), episode, jobId, id, owner, recoveryToken = null, providerCalls = 0, networkRequests = 0, externalSideEffect = false, fingerprint, classification = "materialization-retryable", message = "exact materialization produced no artifact"} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    if (order.stage !== "S15" || order.type !== "MATERIALIZE_S15_DEFICIENCY_CANDIDATE" || order.inputs?.newOnly !== true)
      throw new Error(`materialization retry is limited to exact S15 new-only units: ${id}`);
    if (!recoveryToken || String(order.inputs?.recoveryToken || "") !== String(recoveryToken) || !order.inputs?.recoveryId || !order.inputs?.purpose || !order.inputs?.frontierDigest || !order.inputs?.batchHash)
      throw new Error(`materialization retry identity is incomplete for ${id}`);
    if (Number(providerCalls) !== 0 || ![1, 2].includes(Number(networkRequests)) || externalSideEffect === true)
      throw new Error(`materialization retry requires zero provider calls, one bounded source fallback window, and no external side effect: ${id}`);
    if (store.history.some(event => event?.event === "materialization-requeued" && event.orderId === id))
      throw new Error(`materialization retry already consumed for ${id}`);
    if (order.status !== WorkOrderState.FAILED && order.status !== WorkOrderState.CLAIMED)
      throw new Error(`work order ${id} is ${order.status}, not a failed/claimed materialization unit`);
    if (owner && order.claimedBy && order.claimedBy !== owner) throw new Error(`work order ${id} is claimed by another owner`);
    const priorStatus = order.status;
    const retryFingerprint = String(fingerprint || crypto.createHash("sha256").update(JSON.stringify({id, classification, message})).digest("hex"));
    order.status = WorkOrderState.READY;
    order.attempts = 0;
    order.claimedBy = null;
    order.claimedPid = null;
    order.claimedAt = null;
    order.nextEligibleAt = null;
    order.failure = {classification, message: redact(String(message)), retryFingerprint, providerCalls: Number(providerCalls), networkRequests: Number(networkRequests), externalSideEffect: false};
    order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: "materialization-requeued", orderId: id, priorStatus, fingerprint: retryFingerprint, recoveryId: order.inputs.recoveryId, recoveryToken: order.inputs.recoveryToken, providerCalls: Number(providerCalls), networkRequests: Number(networkRequests), externalSideEffect: false});
    for (const dependent of Object.values(store.orders)) {
      if (dependent.stage !== "S15" || dependent.inputs?.recoveryToken !== recoveryToken || dependent.inputs?.recoveryId !== order.inputs.recoveryId || dependent.inputs?.purpose !== order.inputs.purpose || String(dependent.inputs?.frontierDigest || "").toLowerCase() !== String(order.inputs.frontierDigest || "").toLowerCase()) continue;
      if (!(dependent.dependencies || []).includes(id) || dependent.status !== WorkOrderState.BLOCKED || dependent.failure?.classification !== "dependency-blocked") continue;
      dependent.status = WorkOrderState.PENDING;
      dependent.attempts = 0;
      dependent.claimedBy = null;
      dependent.claimedPid = null;
      dependent.claimedAt = null;
      dependent.nextEligibleAt = null;
      dependent.failure = null;
      dependent.updatedAt = now();
      store.history.push({at: dependent.updatedAt, event: "materialization-dependent-reopened", orderId: dependent.id, parentOrderId: id, recoveryId: order.inputs.recoveryId, recoveryToken});
    }
    reconcileRows(root, store, Date.now(), {recoveryToken});
    return store;
  });
}
function recoveryIdentity({episode, recoveryId = null, recoveryToken = null, purpose = null, frontierDigest = null} = {}) {
  const values = {recoveryId, recoveryToken, purpose, frontierDigest};
  const supplied = Object.entries(values).filter(([, value]) => String(value ?? "").trim() !== "");
  if (!supplied.length) return null;
  if (supplied.length !== 4) throw new Error("S15 recovery generation requires recoveryId, recoveryToken, purpose, and frontierDigest together; reusing a sealed frontier requires a new recovery token");
  const normalizedEpisode = assertEpisode(episode);
  const normalizedRecoveryId = String(recoveryId).trim();
  if (!normalizedRecoveryId.startsWith(`S15R-${normalizedEpisode}-`)) throw new Error("S15 recoveryId is not bound to the current episode");
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(String(recoveryToken))) throw new Error("S15 recovery token is malformed");
  const normalizedPurpose = String(purpose).trim();
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(normalizedPurpose)) throw new Error("S15 recovery purpose is malformed");
  const normalizedFrontierDigest = String(frontierDigest).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedFrontierDigest)) throw new Error("S15 recovery frontier digest is malformed");
  const normalizedToken = String(recoveryToken).trim();
  return Object.freeze({
    recoveryId: normalizedRecoveryId,
    recoveryToken: normalizedToken,
    purpose: normalizedPurpose,
    frontierDigest: normalizedFrontierDigest,
  });
}

function recoveryOrderId(identity, kind, allocationId = "", candidateIds = []) {
  const identityDigest = digest(identity).slice(0, 16);
  const sortedCandidateIds = [...new Set((candidateIds || []).map(value => String(value || "").trim()).filter(Boolean))].sort();
  const key = [identity.recoveryId, identity.purpose, identity.frontierDigest, allocationId, sortedCandidateIds.join(",")].join("|");
  const allocationDigest = crypto.createHash("sha256").update(key).digest("hex").slice(0, 16);
  return `WO-${safe(identity.recoveryId)}-${safe(kind)}-${identity.frontierDigest.slice(0, 8)}-${identityDigest}-${allocationDigest}`;
}

function exactRecoveryQueues({episode, batchHash, frontierPairs, queues, sourceRefreshRows, identity, providerRoute = null, provisionalResults = []} = {}) {
  const normalizedBatch = String(batchHash || "").trim();
  if (!normalizedBatch) throw new Error("S15 recovery generation requires the current batch hash");
  if (Array.isArray(frontierPairs) && frontierPairs.length) throw new Error("S15 recovery generation rejects legacy frontierPairs; provide exact typed queues");
  if (Array.isArray(sourceRefreshRows) && sourceRefreshRows.length) throw new Error("S15 recovery generation rejects source refresh replay");
  const genericQueues = ["semantic", "assignmentConflict", "providerCoverage", "providerDeferred", "illustrativeImageTerminal", "evidenceRequired", "rightsOrTechnical"];
  if (genericQueues.some(name => Array.isArray(queues?.[name]) && queues[name].length)) throw new Error("S15 recovery generation rejects generic review queues");
  const rows = [];
  const seenAllocations = new Set();
  const addRows = (queueName, values) => {
    for (const row of Array.isArray(values) ? values : []) {
      const allocationId = String(row?.allocationId || row?.name || "").trim();
      if (!allocationId) throw new Error(`S15 ${queueName} recovery row requires an allocation id`);
      if (seenAllocations.has(allocationId)) throw new Error(`S15 recovery allocation is duplicated: ${allocationId}`);
      if (row?.batchHash && String(row.batchHash) !== normalizedBatch) throw new Error(`S15 recovery allocation ${allocationId} belongs to a different batch`);
      const candidateIds = [...new Set((Array.isArray(row?.candidateIds) ? row.candidateIds : []).map(value => String(value || "").trim()).filter(Boolean))].sort();
      if (!candidateIds.length) throw new Error(`S15 ${queueName} recovery row ${allocationId} requires exact candidate ids`);
      seenAllocations.add(allocationId);
      const mediaType = String(row?.mediaType || "").trim().toLowerCase();
      if (!mediaType || !["image", "video"].includes(mediaType)) throw new Error(`S15 recovery allocation ${allocationId} requires image or video mediaType`);
      if (queueName === "actionWindow" && mediaType !== "video") throw new Error(`S15 action-window allocation ${allocationId} must be video`);
      rows.push({
        queueName,
        allocationId,
        candidateIds,
        mediaType,
        reason: String(row?.reason || row?.normalizedReason || "").slice(0, 500),
        actionRequired: queueName === "actionWindow",
        // Review successors are hash-bound to the already-materialized local evidence.  Keep
        // those bindings in the durable order inputs; the worker may never silently rematerialize
        // a different candidate or rubric for the same idempotency key.
        artifactBindings: Array.isArray(row?.artifacts) ? row.artifacts.map(artifact => ({
          candidateId: String(artifact?.candidateId || ""),
          path: String(artifact?.path || "").replaceAll("\\", "/"),
          sha256: String(artifact?.sha256 || "").toLowerCase(),
        })).filter(artifact => artifact.candidateId && artifact.path && artifact.sha256) : [],
        reviewBindings: Array.isArray(row?.reviewBindings) ? row.reviewBindings.map(binding => ({
          candidateId: String(binding?.candidateId || ""),
          reviewContract: String(binding?.reviewContract || ""),
          artifactHash: String(binding?.artifactHash || "").toLowerCase(),
          artifactPath: String(binding?.artifactPath || "").replaceAll("\\", "/"),
        })).filter(binding => binding.candidateId && binding.reviewContract && binding.artifactHash) : [],
        rubric: row?.rubric && typeof row.rubric === "object" ? row.rubric : null,
        priorEvidence: row?.priorEvidence && typeof row.priorEvidence === "object" ? row.priorEvidence : null,
        providerRoute: row?.providerRoute || providerRoute || null,
        idempotencyKey: String(row?.idempotencyKey || "").trim() || null,
      });
    }
  };
  addRows("ambiguousReview", queues?.ambiguousReview);
  addRows("actionWindow", queues?.actionWindow);
  if (!rows.length) throw new Error("S15 recovery generation requires a non-empty exact typed queue");
  return rows.sort((a, b) => a.allocationId.localeCompare(b.allocationId));
}

function recoveryWorkOrder({episode, batchHash, identity, kind, allocationId = "", candidateIds = [], inputs, dependencies = [], capabilities, completionContract}) {
  return makeWorkOrder({
    episode,
    stage: "S15",
    type: kind,
    id: recoveryOrderId(identity, kind, allocationId, candidateIds),
    inputs: {batchHash, ...identity, ...inputs},
    dependencies,
    allowedCapabilities: capabilities,
    completionContract,
    attemptPolicy: {maxAttempts: 1},
  });
}

function s15RecoveryWorkOrderPlan({episode, batchHash, queues, identity, providerRoute = null, provisionalResults = []} = {}) {
  const rows = exactRecoveryQueues({episode, batchHash, frontierPairs: [], queues, sourceRefreshRows: [], identity, providerRoute, provisionalResults});
  const orders = [];
  const reconcile = recoveryWorkOrder({
    episode,
    batchHash,
    identity,
    kind: "RECONCILE_S15_RECOVERY",
    inputs: {
      queue: "ambiguousReview+actionWindow",
      allocationCount: rows.length,
      candidateCount: rows.reduce((sum, row) => sum + row.candidateIds.length, 0),
      provisionalResults: Array.isArray(provisionalResults) ? provisionalResults : [],
      providerRoute: providerRoute || null,
    },
    capabilities: ["s15-reconciler"],
    completionContract: {validation: "s15-recovery-frontier-v1", exactFrontierRequired: true, networkForbidden: true},
  });
  orders.push(reconcile);
  const verifyArtifacts = recoveryWorkOrder({
    episode,
    batchHash,
    identity,
    kind: "VERIFY_S15_ARTIFACTS",
    inputs: {queue: "ambiguousReview+actionWindow", allocationCount: rows.length},
    dependencies: [reconcile.id],
    capabilities: ["artifact-verifier"],
    completionContract: {validation: "s15-recovery-artifacts-v1", exactFrontierRequired: true, networkForbidden: true},
  });
  orders.push(verifyArtifacts);
  const reviewOrders = [];
  for (const row of rows) {
    const kind = row.actionRequired ? "REVIEW_ACTION_WINDOW" : row.mediaType === "video" ? "REVIEW_VIDEO_FRONTIER" : "REVIEW_IMAGE_FRONTIER";
    const order = recoveryWorkOrder({
      episode,
      batchHash,
      identity,
      kind,
      allocationId: row.allocationId,
      candidateIds: row.candidateIds,
      inputs: {
        allocationId: row.allocationId,
        candidateIds: row.candidateIds,
        candidateCount: row.candidateIds.length,
        mediaType: row.mediaType,
        queue: row.queueName,
        reason: row.reason,
        actionRequired: row.actionRequired,
        artifactBindings: row.artifactBindings,
        reviewBindings: row.reviewBindings,
        rubric: row.rubric,
        priorEvidence: row.priorEvidence,
        providerRoute: row.providerRoute,
        idempotencyKey: row.idempotencyKey || recoveryOrderId(identity, kind, row.allocationId, row.candidateIds),
      },
      dependencies: [verifyArtifacts.id],
      capabilities: row.actionRequired || row.mediaType === "video" ? ["temporal-video-review"] : ["multimodal-review"],
      completionContract: {
        validation: row.actionRequired ? "gemini-live-action-window-v1" : "media-review-v4",
        exactFrontierRequired: true,
        finalSelectionRequired: true,
        actionWindowRequired: row.actionRequired,
      },
    });
    reviewOrders.push(order);
    orders.push(order);
  }
  const solve = recoveryWorkOrder({
    episode,
    batchHash,
    identity,
    kind: "SOLVE_S15_ASSIGNMENT",
    inputs: {allocationCount: rows.length, candidateCount: rows.reduce((sum, row) => sum + row.candidateIds.length, 0)},
    dependencies: reviewOrders.map(order => order.id),
    capabilities: ["global-assignment-solver"],
    completionContract: {validation: "assignment-solver-v2", exactFrontierRequired: true, finalSelectionRequired: true, provisionalForbidden: true},
  });
  orders.push(solve);
  const attest = recoveryWorkOrder({
    episode,
    batchHash,
    identity,
    kind: "ATTEST_S15_REVIEW",
    inputs: {allocationCount: rows.length},
    dependencies: [solve.id],
    capabilities: ["s15-attestation"],
    completionContract: {validation: "review-attestation-v2", exactFrontierRequired: true, finalSelectionRequired: true},
  });
  orders.push(attest);
  const verify = recoveryWorkOrder({
    episode,
    batchHash,
    identity,
    kind: "VERIFY_S15_FINAL",
    inputs: {allocationCount: rows.length},
    dependencies: [attest.id],
    capabilities: ["s15-verifier"],
    completionContract: {validation: "s15-final-verifier-v1", exactFrontierRequired: true, finalSelectionRequired: true, provisionalForbidden: true},
  });
  orders.push(verify);
  orders.push(makeWorkOrder({
    episode,
    stage: "S16",
    type: "APPLY_S16_FINAL_SELECTION",
    id: recoveryOrderId(identity, "APPLY_S16_FINAL_SELECTION"),
    inputs: {batchHash, ...identity, allocationCount: rows.length},
    dependencies: [verify.id],
    allowedCapabilities: ["final-selection-apply"],
    completionContract: {validation: "s16-final-selection-v1", exactFrontierRequired: true, finalSelectionRequired: true, provisionalForbidden: true},
    attemptPolicy: {maxAttempts: 1},
  }));
  return orders;
}

export function s15WorkOrderPlan({episode, stage = "S15", batchHash, frontierPairs = [], queues = {}, sourceRefreshRows = [], recoveryId = null, recoveryToken = null, purpose = null, frontierDigest = null, providerRoute = null, provisionalResults = []} = {}) {
  const identity = recoveryIdentity({episode, recoveryId, recoveryToken, purpose, frontierDigest});
  if (identity) return s15RecoveryWorkOrderPlan({episode, batchHash, queues, identity, providerRoute, provisionalResults});
  const orders = [], materializations = new Map();
  for (const row of sourceRefreshRows || []) {
    if (!row?.name || !row?.provider || !row?.queryHash) continue;
    orders.push(makeWorkOrder({
      episode,
      stage,
      type: "ACQUIRE_SOURCE_CANDIDATES",
      inputs: {beat: row.name, provider: row.provider, queryHash: row.queryHash, batchHash},
      inputHashes: row.inputHashes || {},
      dependencies: [],
      allowedCapabilities: ["source-acquisition"],
      completionContract: {validation: "candidate-source-refresh-v1", preserveAcceptedEvidence: true, deduplicateCanonicalIdentity: true},
      attemptPolicy: {maxAttempts: 1},
    }));
  }
  for (const pair of frontierPairs || []) {
    if (!pair?.name || !pair?.candidateId) continue;
    const materialize = makeWorkOrder({episode, stage, type: "MATERIALIZE_CANDIDATE", inputs: {beat: pair.name, candidateId: pair.candidateId, batchHash}, dependencies: [], allowedCapabilities: ["artifact-materialization"], completionContract: {validation: "candidate-materialization-v2", artifactRequired: true}, attemptPolicy: {maxAttempts: 1}});
    materializations.set(`${pair.name}\0${pair.candidateId}`, materialize.id); orders.push(materialize);
    orders.push(makeWorkOrder({episode, stage, type: "REVIEW_CANDIDATE", inputs: {beat: pair.name, candidateId: pair.candidateId, batchHash}, dependencies: [materialize.id], allowedCapabilities: ["multimodal-review"], completionContract: {validation: "media-review-v4", schemaRequired: true}, attemptPolicy: {maxAttempts: 1}}));
  }
  for (const row of queues.semantic || []) {
    if (!row?.name || frontierPairs.some(pair => pair?.name === row.name)) continue;
    orders.push(makeWorkOrder({episode, stage, type: "RESOLVE_SEMANTIC_GAP", inputs: {beat: row.name, reason: row.normalizedReason || row.rawReason || "semantic-gap", batchHash}, dependencies: [], allowedCapabilities: ["semantic-review"], completionContract: {validation: "media-review-v4", finalSelectionRequired: true}, attemptPolicy: {maxAttempts: 1}}));
  }
  for (const row of queues.assignmentConflict || []) if (row?.name) orders.push(makeWorkOrder({episode, stage, type: "RESOLVE_ASSIGNMENT_CONFLICT", inputs: {beat: row.name, candidateIds: row.shortlistCandidateIds || [], batchHash}, dependencies: [], allowedCapabilities: ["global-assignment-solver"], completionContract: {validation: "assignment-solver-v2", finalSelectionRequired: true}, attemptPolicy: {maxAttempts: 1}}));
  return orders;
}
export function syncS15WorkOrders({root = process.cwd(), episode, jobId, batchHash, frontierPairs, queues, sourceRefreshRows, recoveryId = null, recoveryToken = null, purpose = null, frontierDigest = null, providerRoute = null, provisionalResults = []} = {}) {
  return ensureWorkOrders({root, episode, jobId, activeBatchHash: batchHash, recoveryToken, orders: s15WorkOrderPlan({episode, batchHash, frontierPairs, queues, sourceRefreshRows, recoveryId, recoveryToken, purpose, frontierDigest, providerRoute, provisionalResults})});
}

// A typed S15 frontier exhaustion is a terminal control-plane boundary, not a hint to leave
// the rest of the batch runnable. Seal the exact immutable batch atomically so a supervisor
// restart cannot rediscover broad semantic/materialization work after the bounded frontier has
// been consumed. Re-opening a sealed batch is deliberately not implicit: a future recovery must
// publish a new token (and therefore a new recovery identity) before any new work is claimable.
export function sealS15Frontier({root = process.cwd(), episode, jobId, batchHash, frontierToken, reason = "typed-review-frontier-exhausted", at = Date.now()} = {}) {
  const normalizedEpisode = assertEpisode(episode);
  const normalizedBatch = String(batchHash || "").trim();
  const token = String(frontierToken || "").trim();
  if (!normalizedBatch) throw new Error("S15 frontier seal requires the current batch hash");
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(token)) throw new Error("S15 frontier seal requires a durable recovery token");
  return withStoreLock(root, normalizedEpisode, jobId, store => {
    store.frontierSeals = Array.isArray(store.frontierSeals) ? store.frontierSeals : [];
    const existing = store.frontierSeals.find(row => row?.episode === normalizedEpisode && row?.batchHash === normalizedBatch && row?.token === token);
    if (existing) {
      // Same-token callers are idempotent, but they must still reconcile stores created by
      // older revisions that sealed S15 without terminalizing stale S12-S14 workflows.
      reconcileRows(root, store, at, {activeBatchHash: normalizedBatch});
      existing.readyCount = Object.values(store.orders).filter(order =>
        order.stage === "S15" && order.inputs?.batchHash === normalizedBatch && order.status === WorkOrderState.READY
      ).length;
      existing.admissibleReadyCount = existing.readyCount;
      return store;
    }
    reconcileRows(root, store, at, {activeBatchHash: normalizedBatch});
    const active = Object.values(store.orders).filter(order => order.stage === "S15" && order.inputs?.batchHash === normalizedBatch);
    const before = {
      total: active.length,
      ready: active.filter(order => order.status === WorkOrderState.READY).length,
      nonterminal: active.filter(order => ![WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)).length,
    };
    let blocked = 0;
    for (const order of active) {
      if ([WorkOrderState.COMPLETED, WorkOrderState.FAILED, WorkOrderState.BLOCKED].includes(order.status)) continue;
      const priorStatus = order.status;
      order.status = WorkOrderState.BLOCKED;
      order.claimedBy = null;
      order.claimedPid = null;
      order.claimedAt = null;
      order.nextEligibleAt = null;
      order.failure = {
        classification: "frontier-exhausted",
        message: `S15 bounded frontier exhausted (${reason}); explicit recovery token required before reactivation`,
        frontierToken: token,
        batchHash: normalizedBatch,
      };
      order.updatedAt = now();
      store.history.push({at: order.updatedAt, event: "s15-frontier-sealed", orderId: order.id, priorStatus, batchHash: normalizedBatch, frontierToken: token});
      blocked += 1;
    }
    const sealedAt = new Date(at).toISOString();
    const sealRecord = {schemaVersion: 1, episode: normalizedEpisode, batchHash: normalizedBatch, token, reason: String(reason), sealedAt, blockedCount: blocked, readyCountBefore: before.ready, readyCount: 0, admissibleReadyCount: 0};
    store.frontierSeals.push(sealRecord);
    store.history.push({at: sealedAt, event: "s15-frontier-seal", episode: normalizedEpisode, batchHash: normalizedBatch, frontierToken: token, blockedCount: blocked, readyCountBefore: before.ready});
    reconcileRows(root, store, at);
    sealRecord.readyCount = Object.values(store.orders).filter(order =>
      order.stage === "S15" && order.inputs?.batchHash === normalizedBatch && order.status === WorkOrderState.READY
    ).length;
    sealRecord.admissibleReadyCount = sealRecord.readyCount;
    return store;
  });
}
export function workflowWorkOrderPlan({root = process.cwd(), episode, stage, jobId, workflow = [], recoveryToken = null, recoveryIdentity = null, retryCause = null} = {}) {
  const orders = [];
  let priorS06IdentitySha256 = null;
  const normalizedRetryCause = retryCause == null ? null : {
    id: String(retryCause.id || ""),
    kind: String(retryCause.kind || ""),
    reason: String(retryCause.reason || "").slice(0, 500),
    ...(retryCause.details && typeof retryCause.details === "object" && !Array.isArray(retryCause.details) ? {details: canonical(redact(retryCause.details))} : {}),
  };
  if (normalizedRetryCause && (!/^[a-f0-9]{64}$/i.test(normalizedRetryCause.id) || !normalizedRetryCause.kind || !normalizedRetryCause.reason))
    throw new Error("workflow retry cause requires a sha256 id, kind, and reason");
  for (const [index, step] of workflow.entries()) {
    const prior = orders.at(-1)?.id;
    const workflowInputIdentity = stage === "S06" ? s06WorkflowInputIdentity(root, episode, step, priorS06IdentitySha256) : null;
    const identity = recoveryIdentity && typeof recoveryIdentity === "object"
      ? {
          batchHash: recoveryIdentity.batchHash,
          recoveryId: recoveryIdentity.recoveryId,
          recoveryToken: recoveryIdentity.recoveryToken,
          purpose: recoveryIdentity.purpose,
          frontierDigest: recoveryIdentity.frontierDigest,
        }
      : null;
    orders.push(makeWorkOrder({
      episode,
      stage,
      type: "RUN_STAGE_WORKFLOW",
      inputs: {
        jobId,
        ...(recoveryToken ? {recoveryToken} : {}),
        ...(identity ? identity : {}),
        ...(normalizedRetryCause ? {workflowRetry: normalizedRetryCause} : {}),
        stepId: step.id || `step-${index + 1}`,
        packageScript: step.packageScript || null,
        args: step.args || [],
        ...(workflowInputIdentity ? {workflowInputIdentity} : {}),
      },
      dependencies: prior ? [prior] : [],
      allowedCapabilities: [step.kind || "stage-worker"],
      completionContract: {validation: "declared-stage-workflow-v1", stepId: step.id || `step-${index + 1}`},
      attemptPolicy: {maxAttempts: 2},
    }));
    if (workflowInputIdentity) priorS06IdentitySha256 = workflowInputIdentity.identitySha256;
  }
  return orders;
}
export function syncWorkflowWorkOrders({root = process.cwd(), episode, jobId, stage, workflow, recoveryToken = null, recoveryIdentity = null, retryCause = null, engineTreeHash = null, supersedeLivePriorGeneration = false, at = Date.now()} = {}) {
  return ensureWorkOrders({root, episode, jobId, at, recoveryToken, engineTreeHash, supersedeLivePriorGeneration, orders: workflowWorkOrderPlan({root, episode, stage, jobId, workflow, recoveryToken, recoveryIdentity, retryCause})});
}
export async function runReadyWorkOrders({root = process.cwd(), episode, jobId, policy, resourceClass = "cheap-llm-text", owner = `worker-${process.pid}`, worker, availableLanes = [], laneResolver, routeNow = Date.now, activeBatchHash = null} = {}) {
  if (typeof worker !== "function") throw new Error("runReadyWorkOrders requires a worker callback");
  const ready = readyWorkOrders({root, episode, jobId, activeBatchHash});
  if (!ready.length) return {tasks: [], orders: [], deferred: [], status: "idle"};
  const result = await runWorkerDag({policy, resourceClass, tasks: ready.map(order => ({taskId: order.id, dependencies: []})), runTask: async task => {
    claimWorkOrder({root, episode, jobId, id: task.taskId, owner});
      const order = loadWorkOrderStore({root, episode, jobId}).orders[task.taskId];
      try {
        const routePlan = planWorkOrderRoute({root, order, availableLanes, laneResolver, now: routeNow()});
        if (!routePlan.route?.ok) {
          const nextEligibleAt = new Date(routeNow() + 5 * 60 * 1000).toISOString();
          deferWorkOrder({root, episode, jobId, id: order.id, owner, nextEligibleAt, reason: routePlan.route?.reasonCode || "no qualified capable route"});
          return {status: "deferred", classification: "route-unavailable", reason: routePlan.route?.reasonCode || "NO_QUALIFIED_CAPABLE_AVAILABLE_LANE", nextEligibleAt, routePlan};
        }
        const outcome = await worker({...order, routePlan}, routePlan);
      if (outcome?.status === "deferred") { deferWorkOrder({root, episode, jobId, id: order.id, owner, nextEligibleAt: outcome.nextEligibleAt, reason: outcome.reason}); return outcome; }
      if (!outcome || outcome.ok === false) { failWorkOrder({root, episode, jobId, id: order.id, owner, classification: outcome?.classification || "worker-failure", message: outcome?.error || "worker returned an unusable result"}); throw new Error(outcome?.error || "work order failed"); }
      completeWorkOrder({root, episode, jobId, id: order.id, owner, result: outcome, evidence: outcome.evidence || []});
      return outcome;
    } catch (error) {
      const current = loadWorkOrderStore({root, episode, jobId}).orders[order.id];
      if (current?.status === WorkOrderState.CLAIMED) failWorkOrder({root, episode, jobId, id: order.id, owner, message: error.message});
      throw error;
    }
  }});
  const final = loadWorkOrderStore({root, episode, jobId}), taskIds = new Set(ready.map(order => order.id));
  return {...result, status: [...taskIds].some(id => final.orders[id]?.status === WorkOrderState.DEFERRED) ? "deferred" : "complete"};
}
