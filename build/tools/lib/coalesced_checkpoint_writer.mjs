import fs from "node:fs";
import path from "node:path";
import {readJson, writeJson} from "./files.mjs";

export function readPoolSourcingPolicy(root = process.cwd()) {
  const file = path.join(root, "build", "runtime", "pool_streaming.json");
  if (!fs.existsSync(file)) return {checkpointCoalesceMs: 2000, maxConcurrentSliceConsumers: 1, sliceReviewWaitMs: 600_000};
  const value = readJson(file);
  if (value?.schemaVersion !== 1 || value.checkpointCoalesceMs !== undefined && (!Number.isInteger(value.checkpointCoalesceMs) || value.checkpointCoalesceMs < 1) ||
      value.maxConcurrentSliceConsumers !== undefined && (!Number.isInteger(value.maxConcurrentSliceConsumers) || value.maxConcurrentSliceConsumers < 1 || value.maxConcurrentSliceConsumers > 8) ||
      value.sliceReviewWaitMs !== undefined && (!Number.isInteger(value.sliceReviewWaitMs) || value.sliceReviewWaitMs < 1 || value.sliceReviewWaitMs > 2_147_483_647))
    throw new Error("pool sourcing config is invalid");
  return {
    checkpointCoalesceMs: value.checkpointCoalesceMs ?? 2000,
    maxConcurrentSliceConsumers: value.maxConcurrentSliceConsumers ?? 1,
    sliceReviewWaitMs: value.sliceReviewWaitMs ?? 600_000,
  };
}

/** Keep the newest complete checkpoint snapshot and atomically flush it at most once per window. */
export function createCoalescedCheckpointWriter({write, intervalMs = 2000, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
  if (typeof write !== "function" || !Number.isInteger(intervalMs) || intervalMs < 1) throw new TypeError("checkpoint writer requires a write callback and positive interval");
  let pendingFactory;
  let timer = null;
  let failure = null;
  const flush = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (failure) throw failure;
    if (pendingFactory === undefined) return;
    const factory = pendingFactory;
    pendingFactory = undefined;
    const snapshot = factory();
    try { write(snapshot); } catch (error) { failure = error; throw error; }
  };
  const queueFactory = factory => {
    if (failure) throw failure;
    if (typeof factory !== "function") throw new TypeError("checkpoint snapshot factory must be a function");
    pendingFactory = factory;
    if (timer === null) timer = setTimer(() => { timer = null; try { flush(); } catch {} }, intervalMs);
  };
  return {
    write(snapshot) { queueFactory(() => snapshot); },
    writeFactory(factory) { queueFactory(factory); },
    flush,
  };
}
