import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {reconcileWorkflowResumeCursor} from "./workflow_resume_cursor.mjs";

const text = value => String(value ?? "").trim();
const now = () => new Date().toISOString();
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const zeroWork = Object.freeze({checked: 0, valid: 0, adopted: [], invalidated: [], cascaded: [], changed: false});

function activeSnapshot(supervisor) {
  try { return supervisor?.inspectBoundary?.() || null; }
  catch (error) { return {inspectionError: error.message}; }
}

function context(root, snapshot) {
  const job = snapshot?.job;
  const episode = text(job?.episode).toUpperCase();
  const jobId = text(job?.jobId);
  if (!/^EP\d{3}$/i.test(episode) || !/^[A-Za-z0-9._-]+$/.test(jobId)) return null;
  const file = path.join(root, "production", "jobs", jobId, "work_orders.json");
  return {episode, jobId, file, lock: `${file}.lock`};
}

function acquire(lock) {
  fs.mkdirSync(path.dirname(lock), {recursive: true});
  const deadline = Date.now() + 15_000;
  for (;;) {
    try { fs.mkdirSync(lock); return; }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 120_000) fs.rmSync(lock, {recursive: true, force: true});
      } catch {}
      if (Date.now() >= deadline) throw new Error("workflow resume preflight lock timed out");
      sleep(25);
    }
  }
}

function atomicJson(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

function reset(order) {
  order.status = "pending";
  order.attempts = 0;
  order.claimedBy = null;
  order.claimedPid = null;
  order.claimedAt = null;
  order.nextEligibleAt = null;
  order.result = null;
  order.failure = null;
  order.updatedAt = now();
}

function dependentWorkflowIds(store, roots) {
  const affected = new Set(roots);
  let changed = true;
  while (changed) {
    changed = false;
    for (const order of Object.values(store.orders || {})) {
      if (order?.type !== "RUN_STAGE_WORKFLOW" || affected.has(order.id)) continue;
      if ((order.dependencies || []).some(id => affected.has(id))) {
        affected.add(order.id);
        changed = true;
      }
    }
  }
  return affected;
}

/**
 * A historical completion without a checkpoint is not evidence that today's inputs produced
 * today's outputs. It must replay once under the new cursor. Only the post-run seal may adopt a
 * completion, because that call is made immediately after the current supervisor invocation.
 */
export function invalidateHistoricalWorkflowCompletions({root = process.cwd(), snapshot, orderIds = []} = {}) {
  const current = context(root, snapshot);
  const roots = [...new Set(orderIds.map(text).filter(Boolean))].sort();
  if (!current || !roots.length || !fs.existsSync(current.file)) return {invalidated: [], cascaded: [], changed: false};
  acquire(current.lock);
  try {
    const store = JSON.parse(fs.readFileSync(current.file, "utf8"));
    if (!store?.orders || typeof store.orders !== "object" || !Array.isArray(store.history)) throw new Error("workflow resume preflight found a malformed work-order store");
    for (const id of roots) {
      const order = store.orders[id];
      if (!order || order.type !== "RUN_STAGE_WORKFLOW" || order.status !== "completed") throw new Error(`historical workflow completion is no longer replayable: ${id}`);
      if (order?.result?.workflowCheckpoint) throw new Error(`historical workflow completion already has a checkpoint: ${id}`);
    }
    const affected = dependentWorkflowIds(store, roots);
    const claimed = [...affected].map(id => store.orders[id]).find(order => order?.status === "claimed");
    if (claimed) throw new Error(`workflow resume preflight refuses to invalidate claimed order ${claimed.id}`);
    const at = now();
    const invalidated = [];
    const cascaded = [];
    for (const id of [...affected].sort()) {
      const order = store.orders[id];
      if (!order) continue;
      const priorStatus = order.status;
      reset(order);
      const rootOrder = roots.includes(id);
      (rootOrder ? invalidated : cascaded).push(id);
      store.history.push({
        at,
        event: rootOrder ? "workflow-uncheckpointed-completion-invalidated" : "workflow-uncheckpointed-dependent-invalidated",
        orderId: id,
        priorStatus,
        rootOrderIds: roots,
        reason: rootOrder ? "historical completion lacks a hash-bound workflow checkpoint" : "upstream historical workflow completion lacks a hash-bound checkpoint",
      });
    }
    store.updatedAt = at;
    store.history = store.history.slice(-999);
    atomicJson(current.file, store);
    return {invalidated, cascaded, changed: invalidated.length + cascaded.length > 0};
  } finally {
    fs.rmSync(current.lock, {recursive: true, force: true});
  }
}

export function prepareWorkflowResumeCursor({
  root = process.cwd(),
  supervisor,
  dryRun = false,
  reconcile = reconcileWorkflowResumeCursor,
  invalidate = invalidateHistoricalWorkflowCompletions,
} = {}) {
  const snapshot = activeSnapshot(supervisor);
  if (snapshot?.inspectionError) return {ok: false, blocked: true, status: "workflow-resume-cursor-inspection-failed", reason: snapshot.inspectionError, snapshot, ...zeroWork};
  const inspected = reconcile({root, supervisor, snapshot, mutate: false});
  if (inspected?.blocked) return {ok: false, blocked: true, status: "workflow-resume-cursor-blocked", reason: inspected.reason, snapshot, ...inspected};
  const historical = Array.isArray(inspected?.adopted) ? inspected.adopted : [];
  const hasRepair = historical.length > 0 || (inspected?.invalidated?.length || 0) > 0 || (inspected?.cascaded?.length || 0) > 0;
  if (dryRun) {
    return {ok: true, blocked: false, status: hasRepair ? "workflow-resume-cursor-repair-planned" : "workflow-resume-cursor-current", wouldRepair: hasRepair, snapshot, ...inspected};
  }
  let migration = {invalidated: [], cascaded: [], changed: false};
  if (historical.length) migration = invalidate({root, snapshot, orderIds: historical});
  const reconciled = reconcile({root, supervisor, snapshot, mutate: true});
  if (reconciled?.blocked) return {ok: false, blocked: true, status: "workflow-resume-cursor-blocked", reason: reconciled.reason, snapshot, migration, ...reconciled};
  return {
    ok: true,
    blocked: false,
    status: migration.changed || reconciled.changed ? "workflow-resume-cursor-reconciled" : "workflow-resume-cursor-current",
    snapshot,
    migration,
    ...reconciled,
  };
}

export function sealCurrentWorkflowResumeCursor({root = process.cwd(), supervisor, snapshot, reconcile = reconcileWorkflowResumeCursor} = {}) {
  const sealed = reconcile({root, supervisor, snapshot, mutate: true});
  if (sealed?.blocked) return {ok: false, blocked: true, status: "workflow-resume-cursor-seal-failed", reason: sealed.reason, ...sealed};
  return {ok: true, blocked: false, status: sealed?.changed ? "workflow-resume-cursor-sealed" : "workflow-resume-cursor-current", ...sealed};
}
