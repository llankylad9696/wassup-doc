import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { runWorkerDag } from "./worker_scheduler.mjs";
import { selectFreeFirstRoute } from "./free_first_router.mjs";
import { assertInside } from "./files.mjs";
import { redactSecrets } from "./secret_redaction.mjs";
import { validateBuild1WorkOrder, build1InheritanceConflict, normalizeBuild1Envelope, isBuild1Scoped, isBuild1LikeTask, isDeterministicWork, BUILD1_SCOPE, extractBuild1Authority, canonicalize, resolveWorkerModel, isAllowedBuild1Worker } from "./build1_sol_authority.mjs";

export const WORK_ORDER_SCHEMA_VERSION = 1;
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
const redact = redactSecrets;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const safe = value => String(value || "").replace(/[^a-z0-9._-]+/gi, "_").slice(0, 120);
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const fileSha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function assertEpisode(value) {
  if (!/^EP\d{3}$/i.test(String(value || ""))) throw new Error("work order requires a canonical episode");
  return String(value).toUpperCase();
}
function assertPathInside(root, relative) {
  const target = path.resolve(root, relative);
  try { return assertInside(root, target); }
  catch (error) {
    if (/Path escapes project root/.test(String(error?.message || ""))) throw new Error(`work-order path escapes repository: ${relative}`);
    throw error;
  }
}
function workOrderFile(root, jobId) {
  if (!jobId || safe(jobId) !== String(jobId)) throw new Error("work order requires a safe job id");
  return path.join(root, "production", "jobs", jobId, "work_orders.json");
}
function emptyStore(episode, jobId) {
  return {schemaVersion: WORK_ORDER_SCHEMA_VERSION, episode: assertEpisode(episode), jobId, updatedAt: now(), orders: {}, history: [], sourceStrategyRequeues: {}};
}
function validateStore(store, episode, jobId) {
  if (!store || store.schemaVersion !== WORK_ORDER_SCHEMA_VERSION || store.episode !== assertEpisode(episode) || store.jobId !== jobId || !store.orders || typeof store.orders !== "object" || Array.isArray(store.orders) || !Array.isArray(store.history))
    throw new Error("work-order store is malformed or bound to the wrong episode/job");
  // Retry/circuit decisions must outlive the bounded diagnostic history window. Older stores
  // predate this map; initialize the additive field and let the first exact retry migrate any
  // still-visible history into it without changing the schema identity of the store.
  if (store.sourceStrategyRequeues === undefined) store.sourceStrategyRequeues = {};
  if (!store.sourceStrategyRequeues || typeof store.sourceStrategyRequeues !== "object" || Array.isArray(store.sourceStrategyRequeues))
    throw new Error("work-order source strategy retry ledger is malformed");
  for (const [key, count] of Object.entries(store.sourceStrategyRequeues)) {
    if (!/^[a-f0-9]{64}$/i.test(String(key)) || !Number.isInteger(count) || count < 0)
      throw new Error("work-order source strategy retry ledger is malformed");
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
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}
function withStoreLock(root, episode, jobId, mutate) {
  const file = workOrderFile(root, jobId), lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let acquired = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try { fs.mkdirSync(lock); acquired = true; break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 120000) fs.rmSync(lock, {recursive: true, force: true}); } catch {}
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
function build1OrderMetadata(root, order, inputHashes) {
  const scoped = isBuild1Scoped(order), deterministic = isDeterministicWork({...order, inputHashes});
  if (!scoped) return {scoped: false, deterministic, required: false, authority: null};
  if (!deterministic && !String(order.id || "").trim()) throw new Error("Build-1 non-deterministic work orders require an explicit id bound by the Sol authority target");
  const checked = validateBuild1WorkOrder({root, order: {...order, inputHashes}, requireWorker: false});
  if (!checked.ok) throw new Error(`Build-1 work-order authority rejected: ${checked.reason}`);
  return {scoped: true, deterministic, required: !deterministic, authority: checked.authority || null};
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
    ...(order.buildScope ? {buildScope: order.buildScope} : {}),
    ...(order.build1AuthorityRequired !== undefined ? {build1AuthorityRequired: order.build1AuthorityRequired === true} : {}),
    ...(order.deterministic !== undefined ? {deterministic: order.deterministic === true} : {}),
    ...(order.build1WorkerModel ? {build1WorkerModel: String(order.build1WorkerModel)} : {}),
    ...(order.build1Authority ? {build1Authority: canonical(order.build1Authority)} : {}),
  };
}
function immutableKey(order) { return digest(orderCore(order)); }
function normalizeOrder(root, order) {
  const episode = assertEpisode(order.episode), type = String(order.type || "").trim(), stage = String(order.stage || "").trim();
  if (!stage || !type) throw new Error("work order requires stage and type");
  if (!Array.isArray(order.dependencies || [])) throw new Error(`work order ${order.id || type} dependencies must be an array`);
  const inputHashes = inputBinding(root, order.inputHashes || {}), build1 = build1OrderMetadata(root, {...order, episode, stage, type}, inputHashes), core = orderCore({...order, episode, stage, type, inputHashes,
    ...(build1.scoped ? {buildScope: BUILD1_SCOPE, build1AuthorityRequired: build1.required, deterministic: build1.deterministic, ...(build1.authority ? {build1Authority: build1.authority} : {})} : {})});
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
    claimedLeaseId: null,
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
  if (Number.isFinite(declared) && declared >= 1) return Math.floor(declared);
  // Older exact-review rows predate an explicit attempt policy. Preserve their immutable
  // identity while granting the same bounded second claim as newly created exact rows.
  if (order?.stage === "S15" && order?.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order?.inputs?.newOnly === true) return 2;
  return 1;
}

// Revalidate Build-1 rows at every durable queue boundary. Invalid/expired
// authority is terminally blocked; it is never retried as a generic worker task.
function reconcileBuild1AuthorityRows(root, store) {
  for (const order of Object.values(store.orders || {})) {
    if (!isBuild1Scoped(order) || isDeterministicWork(order) || terminalWorkOrderStates.has(order.status)) continue;
    const checked = validateBuild1WorkOrder({root, order, requireWorker: false});
    if (checked.ok) continue;
    order.status = WorkOrderState.BLOCKED;
    order.claimedBy = null;
    order.claimedAt = null;
    order.claimedPid = null;
    order.claimedLeaseId = null;
    order.nextEligibleAt = null;
    order.failure = {classification: "build1-authority-invalid", message: String(checked.reason || "Build-1 authority rejected")};
    order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: "build1-authority-blocked", orderId: order.id, code: checked.code || "BUILD1_AUTHORITY_INVALID"});
  }
  return store;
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
    order.claimedLeaseId = null;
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
    order.claimedLeaseId = null;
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
    order.claimedLeaseId = null;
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
      order.claimedLeaseId = null;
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

function reconcileRows(root, store, at = Date.now(), {activeBatchHash = null, recoveryToken = null, claimTtlMs = WORK_ORDER_CLAIM_TTL_MS, currentLeaseId = null} = {}) {
  assertDag(store.orders);
  // Build-1 authority is a durable queue boundary: an expired, drifted, or
  // otherwise invalid Sol envelope is terminally blocked before dependency
  // projection can expose it as runnable work.
  reconcileBuild1AuthorityRows(root, store);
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
      const supersededLease = Boolean(currentLeaseId && order.type === "RUN_STAGE_WORKFLOW" && order.claimedLeaseId !== currentLeaseId);
      // A definitively dead owner cannot resume the claim. Reclaim it immediately even when
      // its heartbeat age is below the normal TTL; the TTL remains the protection for live or
      // unprobeable owners, so a slow healthy worker is never stolen.
      const stale = aliveNow === false || (Number.isFinite(claimedAt) && at - claimedAt >= Math.max(1, Number(claimTtlMs || WORK_ORDER_CLAIM_TTL_MS)));
      const alive = stale ? aliveNow : null;
      if (supersededLease || (stale && alive === false)) {
        const maxAttempts = maxAttemptsForOrder(order);
        const priorOwner = order.claimedBy || null;
        const priorLeaseId = order.claimedLeaseId || null;
        order.claimedBy = null;
        order.claimedAt = null;
        order.claimedPid = null;
        order.claimedLeaseId = null;
        order.nextEligibleAt = null;
        if (Number(order.attempts || 0) < maxAttempts) {
          order.status = WorkOrderState.READY;
          order.failure = supersededLease
            ? {classification: "superseded-supervisor-lease-recovered", message: `reclaimed after supervisor lease ${priorLeaseId} was superseded by ${currentLeaseId}`}
            : {classification: "stale-claim-recovered", message: `reclaimed after owner ${priorOwner || "unknown"} exited`};
          store.history.push({at: now(), event: supersededLease ? "superseded-supervisor-lease-recovered" : "stale-claim-recovered", orderId: order.id, owner: priorOwner, ...(supersededLease ? {priorLeaseId, currentLeaseId} : {})});
        } else {
          order.status = WorkOrderState.FAILED;
          order.failure = supersededLease
            ? {classification: "superseded-supervisor-lease-attempt-exhausted", message: `supervisor lease ${priorLeaseId} was superseded after the attempt ceiling`}
            : {classification: "stale-claim-attempt-exhausted", message: `owner ${priorOwner || "unknown"} exited after the attempt ceiling`};
          store.history.push({at: now(), event: supersededLease ? "superseded-supervisor-lease-failed" : "stale-claim-failed", orderId: order.id, owner: priorOwner, ...(supersededLease ? {priorLeaseId, currentLeaseId} : {})});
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
        order.claimedLeaseId = null;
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
      order.claimedLeaseId = null;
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
      order.claimedLeaseId = null;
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
export function ensureWorkOrders({root = process.cwd(), episode, jobId, orders = [], activeBatchHash = null, recoveryToken = null, currentLeaseId = null, at = Date.now()} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    const sealed = activeBatchHash && Array.isArray(store.frontierSeals)
      ? store.frontierSeals.find(row => row?.episode === assertEpisode(episode) && row?.batchHash === activeBatchHash)
      : null;
    if (sealed && !recoveryToken) {
      store.history.push({at: now(), event: "s15-frontier-reactivation-denied", batchHash: activeBatchHash, frontierToken: sealed.token});
      reconcileRows(root, store, at, {activeBatchHash, recoveryToken, currentLeaseId});
      return store;
    }
    if (recoveryToken && !/^[A-Za-z0-9._:-]{8,200}$/.test(String(recoveryToken))) throw new Error("S15 recovery token is malformed");
    if (sealed && recoveryToken && String(recoveryToken) === sealed.token) throw new Error("S15 reactivation requires a new recovery token");
    const normalizedOrders = orders.map(raw => normalizeOrder(root, raw));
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
      store.orders[next.id] = next;
      store.history.push({at: now(), event: "created", orderId: next.id, type: next.type, stage: next.stage});
    }
    assertDag(store.orders);
    reconcileRows(root, store, at, {activeBatchHash, recoveryToken, currentLeaseId});
    return store;
  });
}
export function reconcileWorkOrders({root = process.cwd(), episode, jobId, activeBatchHash = null, recoveryToken = null, claimTtlMs = WORK_ORDER_CLAIM_TTL_MS, currentLeaseId = null} = {}) {
  return withStoreLock(root, episode, jobId, store => reconcileRows(root, store, Date.now(), {activeBatchHash, recoveryToken, claimTtlMs, currentLeaseId}));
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
  const scoped = isBuild1Scoped(order), deterministic = isDeterministicWork(order);
  if (scoped && !deterministic) {
    const checked = validateBuild1WorkOrder({root, order, requireWorker: false});
    if (!checked.ok) return {schemaVersion: 1, workOrderId: order.id || null, task: routeCapabilityTask(order), route: null, authorityMinted: false, status: "build1-authority-invalid", classification: "build1-authority-invalid", code: checked.code || "BUILD1_AUTHORITY_INVALID", reason: checked.reason || "Build-1 authority rejected"};
    return {schemaVersion: 1, workOrderId: order.id || null, task: routeCapabilityTask(order), route: null, authorityMinted: false, status: "build1-luna-dispatch-required", classification: "build1-authorized-execution", authority: checked.authority, routeAuthority: checked.route || checked.authority?.route || null};
  }
  const lanes = typeof laneResolver === "function" ? (laneResolver(order) || []) : (Array.isArray(order.routingLanes) ? order.routingLanes : availableLanes);
  const route = selectFreeFirstRoute({root, task: routeCapabilityTask(order), availableLanes: lanes, now, cachedEvidence});
  return {schemaVersion: 1, workOrderId: order.id || null, task: routeCapabilityTask(order), route, authorityMinted: false};
}

export function planReadyWorkOrderRoutes({root = process.cwd(), orders = [], availableLanes = [], laneResolver, now = Date.now()} = {}) {
  return orders.map(order => planWorkOrderRoute({root, order, availableLanes, laneResolver, now}));
}
function transition({root, episode, jobId, id, owner, leaseId = null, recoveryToken = null, next, mutate} = {}) {
  return withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken, currentLeaseId: leaseId});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    if (order.status !== next.from) throw new Error(`work order ${id} is ${order.status}, expected ${next.from}`);
    if (owner && order.claimedBy && order.claimedBy !== owner) throw new Error(`work order ${id} is claimed by another owner`);
    if (leaseId && order.claimedLeaseId && order.claimedLeaseId !== leaseId) throw new Error(`work order ${id} belongs to another supervisor lease`);
    mutate(order, store);
    order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: next.event, orderId: id, status: order.status, owner: owner || null});
    // Re-evaluate dependents after the transition itself. Reconciliation before mutation cannot
    // release the next DAG unit until a second supervisor boundary, which strands valid resumes.
    reconcileRows(root, store, Date.now(), {recoveryToken, currentLeaseId: leaseId});
    return store;
  });
}
export function claimWorkOrder({root = process.cwd(), episode, jobId, id, owner = `worker-${process.pid}`, leaseId = null, recoveryToken = null, workerModel = null} = {}) {
  let authorityError = null;
  const result = withStoreLock(root, episode, jobId, store => {
    reconcileRows(root, store, Date.now(), {recoveryToken, currentLeaseId: leaseId});
    const order = store.orders[id];
    if (!order) throw new Error(`unknown work order: ${id}`);
    if (order.status !== WorkOrderState.READY) throw new Error(`work order ${id} is not ready`);
    if (order.attempts >= maxAttemptsForOrder(order)) throw new Error(`work order ${id} attempt ceiling reached`);
    if (isBuild1Scoped(order) && !isDeterministicWork(order)) {
      const checked = validateBuild1WorkOrder({root, order, requireWorker: true, workerModel: workerModel || order.build1WorkerModel || order.build1_worker_model || order.workerModel || order.model || order.inputs?.build1WorkerModel || order.inputs?.build1_worker_model || order.inputs?.workerModel || order.inputs?.worker});
      if (!checked.ok) {
        order.status = WorkOrderState.BLOCKED;
        order.failure = {classification: "build1-authority-invalid", message: checked.reason, code: checked.code || "BUILD1_AUTHORITY_INVALID"};
        order.updatedAt = now();
        store.history.push({at: order.updatedAt, event: "build1-authority-blocked", orderId: order.id, code: checked.code || "BUILD1_AUTHORITY_INVALID"});
        const error = new Error(`Build-1 work-order authority rejected: ${checked.reason}`);
        error.code = checked.code || "BUILD1_AUTHORITY_INVALID";
        error.classification = "build1-authority-invalid";
        error.providerCalls = 0;
        error.orderId = order.id;
        // Return the mutated store so withStoreLock validates and atomically publishes
        // the BLOCKED checkpoint before the typed error is surfaced to the supervisor.
        authorityError = error;
        return store;
      }
    }
    order.status = WorkOrderState.CLAIMED; order.attempts += 1; order.claimedBy = owner; order.claimedPid = process.pid; order.claimedLeaseId = leaseId || null; order.claimedAt = now(); order.updatedAt = now();
    store.history.push({at: order.updatedAt, event: "claimed", orderId: id, attempt: order.attempts, owner, ...(leaseId ? {leaseId} : {})});
    return store;
  });
  if (authorityError) throw authorityError;
  return result;
}
export function completeWorkOrder({root = process.cwd(), episode, jobId, id, owner, leaseId = null, recoveryToken = null, result = {}, evidence = []} = {}) {
  return transition({root, episode, jobId, id, owner, leaseId, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "completed"}, mutate: (order) => { order.status = WorkOrderState.COMPLETED; order.result = {value: redact(result), evidence: evidenceProof(root, evidence)}; order.claimedBy = null; order.claimedPid = null; order.claimedLeaseId = null; order.claimedAt = null; }});
}
export function deferWorkOrder({root = process.cwd(), episode, jobId, id, owner, leaseId = null, recoveryToken = null, nextEligibleAt, reason} = {}) {
  return transition({root, episode, jobId, id, owner, leaseId, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "deferred"}, mutate: (order) => { if (!Number.isFinite(Date.parse(nextEligibleAt || ""))) throw new Error("deferred work order requires nextEligibleAt"); order.status = WorkOrderState.DEFERRED; order.nextEligibleAt = nextEligibleAt; order.failure = {classification: "deferred", message: redact(String(reason || "worker deferred"))}; order.claimedBy = null; order.claimedPid = null; order.claimedLeaseId = null; order.claimedAt = null; }});
}
export function failWorkOrder({root = process.cwd(), episode, jobId, id, owner, leaseId = null, recoveryToken = null, classification = "worker-failure", message = "work order failed"} = {}) {
  return transition({root, episode, jobId, id, owner, leaseId, recoveryToken, next: {from: WorkOrderState.CLAIMED, event: "failed"}, mutate: (order) => { order.status = WorkOrderState.FAILED; order.failure = {classification, message: redact(String(message))}; order.claimedBy = null; order.claimedPid = null; order.claimedLeaseId = null; order.claimedAt = null; }});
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
    order.claimedLeaseId = null;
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
      dependent.claimedLeaseId = null;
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
    order.claimedLeaseId = null;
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
      dependent.claimedLeaseId = null;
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
      order.claimedLeaseId = null;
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
export function workflowWorkOrderPlan({root = process.cwd(), episode, stage, jobId, workflow = [], recoveryToken = null, recoveryIdentity = null,
  buildScope = undefined, build_scope = undefined, build1AuthorityRequired = undefined, build1_authority_required = undefined, build1Authority = undefined, build1_authority = undefined, build1WorkerModel = undefined, build1_worker_model = undefined, inputHashes = {}, input_hashes = null, build1Marker = false} = {}) {
  const parentScopeDeclared = buildScope !== undefined || build_scope !== undefined;
  const rawBuildScope = buildScope, rawBuild_scope = build_scope,
    rawAuthorityRequired = build1AuthorityRequired, raw_authority_required = build1_authority_required,
    rawAuthority = build1Authority, raw_authority = build1_authority,
    rawWorkerModel = build1WorkerModel, raw_worker_model = build1_worker_model;
  const parentScopeRaw = [buildScope, build_scope].filter(value => value !== undefined);
  const parentRequiredRaw = [build1AuthorityRequired, build1_authority_required].filter(value => value !== undefined);
  const parentAuthorityRaw = [build1Authority, build1_authority].filter(value => value !== undefined);
  const parentWorkerRaw = [build1WorkerModel, build1_worker_model].filter(value => value !== undefined);
  const parentScopeAliases = parentScopeRaw.map(value => value == null ? "" : String(value).trim()).filter(Boolean);
  const parentRequiredAliases = parentRequiredRaw;
  const parentAuthorityAliases = parentAuthorityRaw;
  const parentWorkerAliases = parentWorkerRaw;
  const parentBuild1Declared = parentScopeDeclared || parentRequiredAliases.length > 0 || parentAuthorityAliases.length > 0 || parentWorkerAliases.length > 0 || build1Marker === true;
  if (parentBuild1Declared && parentScopeDeclared && parentScopeAliases.length === 0) { const error = new Error("Build-1 parent declares an empty scope"); error.code = "BUILD1_SCOPE_CONFLICT"; throw error; }
  if (parentBuild1Declared && new Set(parentScopeAliases.map(value => value.toLowerCase())).size > 1) { const error = new Error("Build-1 parent declares conflicting scope aliases"); error.code = "BUILD1_SCOPE_CONFLICT"; throw error; }
  if (parentBuild1Declared && new Set(parentRequiredAliases).size > 1) { const error = new Error("Build-1 parent declares conflicting authority requirement aliases"); error.code = "BUILD1_SCOPE_CONFLICT"; throw error; }
  if (parentBuild1Declared && new Set(parentAuthorityAliases.map(value => JSON.stringify(canonicalize(value)))).size > 1) { const error = new Error("Build-1 parent declares competing authority aliases"); error.code = "BUILD1_SCOPE_CONFLICT"; throw error; }
  if (parentBuild1Declared && new Set(parentWorkerAliases.map(value => String(resolveWorkerModel(value) || value).toLowerCase())).size > 1) { const error = new Error("Build-1 parent declares competing worker aliases"); error.code = "BUILD1_SCOPE_CONFLICT"; throw error; }
  buildScope = buildScope ?? build_scope ?? null;
  build1AuthorityRequired = build1AuthorityRequired ?? build1_authority_required;
  build1Authority = build1Authority ?? build1_authority ?? null;
  build1WorkerModel = build1WorkerModel ?? build1_worker_model ?? null;
  inputHashes = inputHashes && Object.keys(inputHashes).length ? inputHashes : (input_hashes || {});
  const parentRaw = {
    ...(rawBuildScope !== undefined ? {buildScope: rawBuildScope} : {}),
    ...(rawBuild_scope !== undefined ? {build_scope: rawBuild_scope} : {}),
    ...(rawAuthorityRequired !== undefined ? {build1AuthorityRequired: rawAuthorityRequired} : {}),
    ...(raw_authority_required !== undefined ? {build1_authority_required: raw_authority_required} : {}),
    ...(rawAuthority !== undefined ? {build1Authority: rawAuthority} : {}),
    ...(raw_authority !== undefined ? {build1_authority: raw_authority} : {}),
    ...(rawWorkerModel !== undefined ? {build1WorkerModel: rawWorkerModel} : {}),
    ...(raw_worker_model !== undefined ? {build1_worker_model: raw_worker_model} : {}),
    ...(build1Marker === true ? {executionOnly: true} : {}),
  };
  const parentNormalized = normalizeBuild1Envelope(parentRaw);
  const parentMalformed = parentNormalized.buildScopeMalformed || parentNormalized.build1AuthorityRequiredMalformed || parentNormalized.build1AuthorityMalformed || parentNormalized.build1WorkerModelMalformed || parentNormalized.providerMalformed || parentNormalized.workOrderIdMalformed;
  if (parentBuild1Declared && parentMalformed) {
    const error = new Error("Build-1 parent declares a malformed scope, authority, worker, provider, or work-order-id alias");
    error.code = parentNormalized.workOrderIdMalformed ? "BUILD1_AUTHORITY_TARGET" : "BUILD1_SCOPE_CONFLICT";
    throw error;
  }
  if (parentBuild1Declared && (parentNormalized.workerAliases || []).some(worker => !isAllowedBuild1Worker(worker))) {
    const error = new Error("Build-1 parent declares a forbidden worker model");
    error.code = "BUILD1_WORKER_FORBIDDEN";
    throw error;
  }
  if (workflow.length > 1 && build1Authority != null) {
    const error = new Error(buildScope == null
      ? "multi-step Build-1 workflow requires an explicit scope on the parent or each step"
      : "multi-step Build-1 workflows cannot inherit one target-bound parent authority; provide independent per-step authorities");
    error.code = buildScope == null ? "BUILD1_AUTHORITY_MISSING" : "BUILD1_AUTHORITY_TARGET";
    throw error;
  }
  const orders = [];
  const parentContext = {stage, ...(buildScope != null ? {buildScope} : {}), ...(build1AuthorityRequired !== undefined ? {build1AuthorityRequired} : {}), ...(build1Authority !== undefined && build1Authority !== null ? {build1Authority} : {}), ...(build1WorkerModel !== undefined && build1WorkerModel !== null ? {build1WorkerModel} : {}), ...(build1Marker === true ? {executionOnly: true} : {})};
  for (const [index, step] of workflow.entries()) {
    const prior = orders.at(-1)?.id;
    const inheritanceConflict = build1InheritanceConflict(parentContext, step);
    if (inheritanceConflict) {
      const error = new Error(inheritanceConflict);
      error.code = "BUILD1_SCOPE_CONFLICT";
      throw error;
    }
    const rawStepBuild1 = normalizeBuild1Envelope(step);
    if ((rawStepBuild1.workerAliases || []).some(worker => !isAllowedBuild1Worker(worker)) && (isBuild1LikeTask(step) || isBuild1Scoped(parentContext) || build1Marker === true)) {
      const error = new Error("Build-1 workflow step declares a forbidden worker model");
      error.code = "BUILD1_WORKER_FORBIDDEN";
      throw error;
    }
    if ((rawStepBuild1.workOrderIdConflict || rawStepBuild1.workOrderIdMalformed) && (isBuild1LikeTask(step) || isBuild1Scoped(parentContext) || build1Marker === true)) {
      const error = new Error("workflow step declares conflicting work-order id aliases");
      error.code = "BUILD1_AUTHORITY_TARGET";
      throw error;
    }
    if ((rawStepBuild1.buildScopeConflict || rawStepBuild1.buildScopeEmpty || rawStepBuild1.buildScopeMalformed || rawStepBuild1.build1AuthorityRequiredMalformed || rawStepBuild1.build1AuthorityRequiredConflict || rawStepBuild1.build1AuthorityMalformed || rawStepBuild1.build1AuthorityConflict || rawStepBuild1.build1WorkerModelMalformed || rawStepBuild1.build1WorkerModelConflict || rawStepBuild1.providerMalformed || rawStepBuild1.providerConflict || rawStepBuild1.workOrderIdMalformed || rawStepBuild1.providerAliases.some(value => value !== "agent-space")) &&
        (isBuild1LikeTask(step) || isBuild1Scoped(parentContext) || build1Marker === true)) {
      const error = new Error("workflow step declares conflicting Build-1 scope or authority requirement aliases");
      error.code = "BUILD1_SCOPE_CONFLICT";
      throw error;
    }
    const parentAuthorityForStep = workflow.length === 1 ? build1Authority : null;
    const parentWorkerForStep = build1WorkerModel;
    const hasStepScope = Object.prototype.hasOwnProperty.call(rawStepBuild1, "buildScope");
    const hasStepAuthorityRequired = Object.prototype.hasOwnProperty.call(rawStepBuild1, "build1AuthorityRequired");
    const hasStepAuthority = Object.prototype.hasOwnProperty.call(rawStepBuild1, "build1Authority");
    const hasStepWorker = Object.prototype.hasOwnProperty.call(rawStepBuild1, "build1WorkerModel");
    const stepBuild1Value = {
      stage,
      ...step,
      ...(!hasStepScope && buildScope != null ? {buildScope} : {}),
      ...(!hasStepAuthorityRequired && build1AuthorityRequired !== undefined ? {build1AuthorityRequired} : {}),
      ...(!hasStepAuthority && parentAuthorityForStep !== undefined && parentAuthorityForStep !== null ? {build1Authority: parentAuthorityForStep} : {}),
      ...(!hasStepWorker && parentWorkerForStep !== undefined && parentWorkerForStep !== null ? {build1WorkerModel: parentWorkerForStep} : {}),
      ...(build1Marker === true ? {executionOnly: true} : {}),
    };
    const parentBuild1Declaration = build1Authority != null || build1AuthorityRequired === true || buildScope != null || build1Marker === true;
    const classificationValue = stepBuild1Value;
    const normalizedStep = normalizeBuild1Envelope(stepBuild1Value);
    const stepBuild1Like = isBuild1LikeTask(classificationValue);
    const stepBuild1Scoped = isBuild1Scoped(classificationValue);
    if (workflow.length > 1 && parentBuild1Declaration && !Object.prototype.hasOwnProperty.call(rawStepBuild1, "buildScope") && buildScope == null) {
      const error = new Error("multi-step Build-1 workflow requires an explicit scope on the parent or each step");
      error.code = "BUILD1_AUTHORITY_MISSING";
      throw error;
    }
    if (stepBuild1Like && !stepBuild1Scoped) {
      const error = new Error("Build-1 execution marker requires explicit scope and Astra authority");
      error.code = "BUILD1_AUTHORITY_MISSING";
      throw error;
    }
    const effectiveBuildScope = Object.prototype.hasOwnProperty.call(normalizedStep, "buildScope")
      ? normalizedStep.buildScope
      : (buildScope ?? (stepBuild1Like ? BUILD1_SCOPE : undefined));
    const effectiveAuthorityRequired = Object.prototype.hasOwnProperty.call(normalizedStep, "build1AuthorityRequired")
      ? normalizedStep.build1AuthorityRequired
      : (build1AuthorityRequired ?? (stepBuild1Like ? true : undefined));
    // Astra envelopes are target-bound to one immutable work-order id.  A
    // stage/job-level envelope therefore may only be inherited by a single-step
    // workflow; multi-step workflows must carry one matching envelope per step.
    const inheritedAuthority = workflow.length === 1 ? build1Authority : null;
    const effectiveAuthority = Object.prototype.hasOwnProperty.call(normalizedStep, "build1Authority")
      ? normalizedStep.build1Authority
      : (inheritedAuthority ?? null);
    const normalizedAuthority = effectiveAuthority ? extractBuild1Authority(effectiveAuthority) : null;
    const inheritedInputHashes = workflow.length === 1 ? inputHashes : {};
    const effectiveInputHashes = Object.prototype.hasOwnProperty.call(normalizedStep, "inputHashes")
      ? normalizedStep.inputHashes
      : (Object.keys(inheritedInputHashes || {}).length ? inheritedInputHashes : (normalizedAuthority?.input_hashes || {}));
    const authorityTarget = normalizedAuthority?.target?.workorder_id || effectiveAuthority?.target?.workorder_id || effectiveAuthority?.targetWorkOrderId || null;
    const build1Targeted = stepBuild1Like || stepBuild1Scoped;
    const explicitWorkOrderId = build1Targeted ? (normalizedStep.workOrderId || authorityTarget || null) : null;
    if (authorityTarget && explicitWorkOrderId && authorityTarget !== explicitWorkOrderId) {
      const error = new Error("Astra authority target does not match the declared work-order id");
      error.code = "BUILD1_AUTHORITY_TARGET";
      throw error;
    }
    if (explicitWorkOrderId && orders.some(order => order.id === explicitWorkOrderId)) {
      const error = new Error("Astra authority target/work-order id is reused by multiple workflow steps");
      error.code = "BUILD1_AUTHORITY_TARGET";
      throw error;
    }
    if (effectiveBuildScope && effectiveAuthorityRequired === true && !effectiveAuthority && !isDeterministicWork({...step, stage, buildScope: effectiveBuildScope})) {
      const error = new Error("Build-1 work order requires an explicit Astra authority before dispatch");
      error.code = "BUILD1_AUTHORITY_MISSING";
      throw error;
    }
    const identity = recoveryIdentity && typeof recoveryIdentity === "object"
      ? {
          batchHash: recoveryIdentity.batchHash,
          recoveryId: recoveryIdentity.recoveryId,
          recoveryToken: recoveryIdentity.recoveryToken,
          purpose: recoveryIdentity.purpose,
          frontierDigest: recoveryIdentity.frontierDigest,
        }
      : null;
    orders.push(makeWorkOrder({root,
      episode,
      stage,
      type: "RUN_STAGE_WORKFLOW",
      ...(explicitWorkOrderId ? {id: explicitWorkOrderId} : {}),
      ...(effectiveBuildScope ? {buildScope: effectiveBuildScope} : {}),
      ...(effectiveAuthorityRequired !== undefined ? {build1AuthorityRequired: effectiveAuthorityRequired} : {}),
      ...(effectiveAuthority ? {build1Authority: effectiveAuthority} : {}),
      ...((normalizedStep.build1WorkerModel ?? build1WorkerModel) ? {build1WorkerModel: normalizedStep.build1WorkerModel ?? build1WorkerModel} : {}),
      ...(effectiveInputHashes && Object.keys(effectiveInputHashes).length ? {inputHashes: effectiveInputHashes} : {}),
      inputs: {
        jobId,
        ...(recoveryToken ? {recoveryToken} : {}),
        ...(identity ? identity : {}),
        stepId: step.id || `step-${index + 1}`,
        packageScript: step.packageScript || null,
        args: step.args || [],
      },
      dependencies: prior ? [prior] : [],
      allowedCapabilities: [step.kind || "stage-worker"],
      completionContract: {validation: "declared-stage-workflow-v1", stepId: step.id || `step-${index + 1}`},
      attemptPolicy: {maxAttempts: 2},
    }));
  }
  return orders;
}
export function syncWorkflowWorkOrders({root = process.cwd(), episode, jobId, stage, workflow, recoveryToken = null, recoveryIdentity = null,
  buildScope = undefined, build_scope = undefined, build1AuthorityRequired = undefined, build1_authority_required = undefined, build1Authority = undefined, build1_authority = undefined, build1WorkerModel = undefined, build1_worker_model = undefined, inputHashes = {}, input_hashes = null, build1Marker = false, currentLeaseId = null, at = Date.now()} = {}) {
  const plannedOrders = workflowWorkOrderPlan({
    root, episode, stage, jobId, workflow, recoveryToken, recoveryIdentity,
    buildScope, build_scope,
    build1AuthorityRequired, build1_authority_required,
    build1Authority, build1_authority,
    build1WorkerModel, build1_worker_model,
    inputHashes, input_hashes, build1Marker,
  });
  return ensureWorkOrders({root, episode, jobId, at, recoveryToken, currentLeaseId, orders: plannedOrders});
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
