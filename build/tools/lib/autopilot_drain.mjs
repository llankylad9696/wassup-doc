import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {redactSecretText} from "./secret_redaction.mjs";

const REQUEST_FILE = "build/runtime/autopilot_drain_request.json";
const PAUSE_FILE = "build/runtime/autopilot_pause_request.json";
const STATUS_FILE = "build/runtime/autopilot_drain_status.json";
const OWNER_FILE = "build/runtime/autopilot_watch_owner.json";
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}

export const SUPERVISOR_WRAPPER_STAGE = "production-autopilot";
function stageOwners(root) {
  const journal = readJson(path.join(root, "build", "stage_journal.json"));
  if (!journal) return [];
  if (!journal.active || typeof journal.active !== "object" || Array.isArray(journal.active))
    throw new Error("stage journal active-owner index is malformed; refusing autopilot stop");
  // The supervisor's own `production-autopilot` wrapper is the process being drained, not a stage package: counting it
  // meant a drained, idle supervisor could never acknowledge and the ship waited out its 15-minute stop (2026-09-28).
  return Object.values(journal.active).filter(event => event?.stage !== SUPERVISOR_WRAPPER_STAGE && Number.isInteger(Number(event?.pid)) && isProcessAlive(event.pid))
    .map(event => ({pid: Number(event.pid), stage: event.stage || null, episode: event.episode || null, runId: event.runId || null}));
}

export function registerAutopilotWatcher(root, pid = process.pid) {
  const file = path.join(root, ...OWNER_FILE.split("/"));
  const owner = {schemaVersion: 1, pid: Number(pid), startedAt: new Date().toISOString()};
  atomicJson(file, owner);
  return owner;
}

export function removeAutopilotWatcher(root, pid = process.pid) {
  const file = path.join(root, ...OWNER_FILE.split("/"));
  const current = readJson(file);
  if (current?.pid === Number(pid)) fs.rmSync(file, {force: true});
}

export function autopilotDrainRequested(root, pid = process.pid) {
  const file = path.join(root, ...REQUEST_FILE.split("/"));
  const request = readJson(file);
  // A ship owns its request. A ship that has returned (including a timed-out
  // ship) must never keep the watcher from claiming the next stage.
  if (request?.action !== "pause-and-stop" && request?.shipPid && !isProcessAlive(request.shipPid)) {
    if (readJson(file)?.requestId === request.requestId) fs.rmSync(file, {force: true});
    return null;
  }
  return request?.schemaVersion === 1 && request.supervisorPid === Number(pid) ? request : null;
}

const pauseCache = new Map();
export function stagePauseRequested(root) {
  const file = path.join(root, ...PAUSE_FILE.split("/"));
  let stat;
  try { stat = fs.statSync(file); }
  catch (error) { if (error?.code !== "ENOENT") throw error; pauseCache.delete(file); return null; }
  const cached = pauseCache.get(file);
  if (cached?.mtimeMs === stat.mtimeMs && cached?.size === stat.size) return cached.value;
  const value = readJson(file);
  if (value?.schemaVersion !== 1 || typeof value.requestId !== "string" || !value.requestId ||
      !Number.isInteger(value.requesterPid) || value.requesterPid < 1 || typeof value.requestedAt !== "string" ||
      typeof value.reason !== "string") throw new Error("autopilot pause request is malformed");
  pauseCache.set(file, {mtimeMs: stat.mtimeMs, size: stat.size, value});
  return value;
}

export function clearStagePauseRequest(root, requestId) {
  const file = path.join(root, ...PAUSE_FILE.split("/"));
  if (readJson(file)?.requestId !== requestId) return false;
  fs.rmSync(file, {force: true});
  pauseCache.delete(file);
  return true;
}

// W720 (2026-10-24): a ship whose drain timed out pauses the running P stage (it stops at its next dispatch check with its work
// checkpointed) so the release adopts in minutes instead of at the stage's budget end. The pause carries the ship id; the ship
// clears it before starting the new watcher, and a watcher that meets a ship pause at a boundary releases it and continues (the
// supervisor applies any pending adoption first). An operator pause (no adoptionShipId) still stops the watcher.
export function requestShipAdoptionPause(root, {shipId, release}) {
  if (!String(shipId || "").trim()) throw new Error("ship adoption pause requires a ship id");
  const requestId = `ship-adoption-${shipId}`;
  atomicJson(path.join(root, ...PAUSE_FILE.split("/")), {schemaVersion: 1, requestId, requesterPid: process.pid,
    requestedAt: new Date().toISOString(), adoptionShipId: String(shipId),
    reason: `ship ${shipId} pauses the running stage at its next dispatch check to adopt ${String(release || "the new engine release")}`});
  return requestId;
}

export function releaseShipAdoptionPause(root) {
  const request = stagePauseRequested(root);
  if (!request?.adoptionShipId) return null;
  return clearStagePauseRequest(root, request.requestId) ? request.requestId : null;
}

// W732 (EP001 2026-10-24): a ship whose second stop timed out released its own pause before the paused stage reached its
// boundary; the watcher then met paused-p-stage with no pause left, treated it as a stop and idled with the adoption queued.
// The watcher continues after a paused-p-stage unless an operator pause is still in effect.
export function resumeAfterStagePause(root) {
  return Boolean(releaseShipAdoptionPause(root)) || !stagePauseRequested(root);
}

export function stagePauseError(root) {
  const request = stagePauseRequested(root);
  return request ? Object.assign(new Error(`STAGE_PAUSED: ${request.reason}`), {code: "STAGE_PAUSED", action: "DEFER", retryable: true}) : null;
}

export function liveStageOwners(root) { return stageOwners(root); }

export function clearShipDrainRequest(root, shipPid) {
  const file = path.join(root, ...REQUEST_FILE.split("/"));
  const request = readJson(file);
  if (request?.shipPid !== Number(shipPid)) return false;
  if (readJson(file)?.requestId === request.requestId) fs.rmSync(file, {force: true});
  return true;
}

export function acknowledgeAutopilotDrain(root, pid = process.pid) {
  const request = autopilotDrainRequested(root, pid);
  if (!request) return null;
  const owners = stageOwners(root);
  if (owners.length) return null;
  const status = {schemaVersion: 1, requestId: request.requestId, supervisorPid: Number(pid), status: "drained", drainedAt: new Date().toISOString(), stageOwners: []};
  atomicJson(path.join(root, ...STATUS_FILE.split("/")), status);
  clearStagePauseRequest(root, request.requestId);
  const requestFile = path.join(root, ...REQUEST_FILE.split("/"));
  if (readJson(requestFile)?.requestId === request.requestId) fs.rmSync(requestFile, {force: true});
  return status;
}

function liveSupervisorPids(root) {
  const pids = new Set();
  const owner = readJson(path.join(root, ...OWNER_FILE.split("/")));
  if (isProcessAlive(owner?.pid)) pids.add(Number(owner.pid));
  for (const base of ["production/jobs", "production/inbox"]) {
    const directory = path.join(root, ...base.split("/"));
    let entries = [];
    try { entries = fs.readdirSync(directory, {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const lease = readJson(path.join(directory, entry.name, ".supervisor-lease", "owner.json"));
      if (lease && lease.released !== true && isProcessAlive(lease.pid)) pids.add(Number(lease.pid));
    }
  }
  return [...pids];
}

// Read-only counterpart to stopAutopilot's initial ownership checks. Ship preflight uses this
// before it starts the release so an ambiguous supervisor or malformed owner journal fails fast.
export function inspectAutopilotStop(root = process.cwd()) {
  const supervisorPids = liveSupervisorPids(root);
  if (supervisorPids.length > 1)
    return {feasible: false, reason: `multiple live autopilot supervisors own this channel (${supervisorPids.join(", ")}); refusing to stop ambiguously`};
  const owners = stageOwners(root);
  return {feasible: true, supervisorPid: supervisorPids[0] || null, liveStageOwners: owners};
}

function stopDescendants(pid) {
  if (process.platform === "win32") {
    const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {encoding: "utf8", windowsHide: true, shell: false});
    return result.status === 0 || !isProcessAlive(pid);
  }
  try { process.kill(pid, "SIGTERM"); return true; }
  catch (error) { return error?.code === "ESRCH"; }
}

export function stopAutopilot({root = process.cwd(), waitMs = 15 * 60 * 1000, pollMs = 250, now = () => Date.now(), stopTree = stopDescendants,
  retainOnTimeout = process.env.TQP_RETAIN_DRAIN_ON_TIMEOUT === "1", pause = false, reason = ""} = {}) {
  const started = now(), supervisorPids = liveSupervisorPids(root);
  if (supervisorPids.length > 1) throw new Error(`multiple live autopilot supervisors own this channel (${supervisorPids.join(", ")}); refusing to stop ambiguously`);
  const supervisorPid = supervisorPids[0] || null;
  const requestId = crypto.randomUUID();
  if (pause) atomicJson(path.join(root, ...PAUSE_FILE.split("/")), {schemaVersion: 1, requestId, requestedAt: new Date().toISOString(), reason: redactSecretText(String(reason), {root}).slice(0, 500), requesterPid: process.pid});
  if (supervisorPid) {
    atomicJson(path.join(root, ...REQUEST_FILE.split("/")), {schemaVersion: 1, requestId, supervisorPid, shipPid: pause ? process.pid : Number(process.env.TQP_SHIP_PARENT_PID) || process.pid, requestedAt: new Date().toISOString(), action: pause ? "pause-and-stop" : "drain-and-stop"});
  }
  const clearOwnRequest = () => {
    const file = path.join(root, ...REQUEST_FILE.split("/"));
    if (readJson(file)?.requestId === requestId) fs.rmSync(file, {force: true});
  };
  let treeStopped = false, timedOut = false;
  try {
    while (now() - started <= waitMs) {
      const owners = stageOwners(root);
      if (supervisorPid) {
        const status = readJson(path.join(root, ...STATUS_FILE.split("/")));
        if (status?.requestId === requestId && status.status === "drained" && owners.length === 0) {
          if (!treeStopped && isProcessAlive(supervisorPid)) treeStopped = stopTree(supervisorPid);
          if (!isProcessAlive(supervisorPid) && stageOwners(root).length === 0) {
            if (pause) clearStagePauseRequest(root, requestId);
            return {status: "stopped", supervisorPid, requestId, stageOwners: [], descendantsStopped: treeStopped};
          }
        } else if (!isProcessAlive(supervisorPid) && owners.length === 0) {
          if (pause) clearStagePauseRequest(root, requestId);
          return {status: "stopped", supervisorPid, requestId, stageOwners: [], descendantsStopped: false, reason: "supervisor-exited-after-package-boundary"};
        }
      } else if (!owners.length) {
        if (pause) clearStagePauseRequest(root, requestId);
        return {status: "stopped", supervisorPid: null, requestId, stageOwners: [], descendantsStopped: false, reason: "no-live-supervisor-or-stage-owner"};
      }
      sleep(Math.min(pollMs, Math.max(1, waitMs - (now() - started))));
    }
    const owners = stageOwners(root);
    timedOut = true;
    throw new Error(`autopilot drain timed out after ${waitMs}ms; no stage owner was killed; liveStageOwners=${JSON.stringify(owners)}`);
  } finally { if (!timedOut || (!retainOnTimeout && !pause)) clearOwnRequest(); }
}

export const AUTOPILOT_DRAIN_FILES = Object.freeze({request: REQUEST_FILE, pause: PAUSE_FILE, status: STATUS_FILE, owner: OWNER_FILE});
