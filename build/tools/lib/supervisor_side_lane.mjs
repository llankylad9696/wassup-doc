import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {inspectMediaPreflightFreshness} from "./media_preflight_freshness.mjs";
import {finishSupervisorSideLaneLease, readSupervisorSideLaneLease, releaseSupervisorSideLaneLease, reserveSupervisorSideLaneLease, updateSupervisorSideLaneLease} from "./supervisor_side_lane_lease.mjs";

const CONFIG = "build/config/supervisor_side_lane.json";
const STAGE_ID = /^S\d{2}$/;
const SIDE_LANE_STALE_MS = 120000;
const readJson = file => {
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
};

export function readSupervisorSideLaneConfig(root = process.cwd()) {
  const file = path.join(root, ...CONFIG.split("/"));
  let config;
  try { config = readJson(file); }
  catch (error) {
    if (error?.code === "ENOENT") return {schemaVersion: 1, enabled: false, stages: []};
    throw new Error(`supervisor side-lane config is unreadable: ${error.message}`);
  }
  if (config?.schemaVersion !== 1 || typeof config.enabled !== "boolean" || !Array.isArray(config.stages) ||
      Object.keys(config).some(key => !["schemaVersion", "enabled", "stages"].includes(key)) ||
      config.stages.some(stage => !STAGE_ID.test(String(stage))) || new Set(config.stages).size !== config.stages.length)
    throw new Error("supervisor side-lane config is malformed");
  return config;
}

function stageAncestors(map, stageId) {
  const ancestors = new Set(), byId = new Map((map.stages || []).map(stage => [stage.id, stage]));
  const visit = id => {
    const stage = byId.get(id);
    for (const requirement of stage?.requires || []) {
      const dependency = String(requirement).split(":")[0];
      if (!STAGE_ID.test(dependency) || ancestors.has(dependency)) continue;
      ancestors.add(dependency);
      visit(dependency);
    }
  };
  visit(stageId);
  return ancestors;
}

export function sideLaneMainPeers(map, sideStageId) {
  const stages = map?.stages || [], sideIndex = stages.findIndex(stage => stage.id === sideStageId);
  if (sideIndex < 0) throw new Error(`side-lane stage ${sideStageId} is missing from the execution map`);
  const ancestors = stageAncestors(map, sideStageId);
  return stages.slice(0, sideIndex).filter(stage => !ancestors.has(stage.id)).map(stage => stage.id);
}

function normalizedEvidencePath(value) {
  return String(value || "").replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
}

function evidencePathsOverlap(left, right) {
  const a = normalizedEvidencePath(left), b = normalizedEvidencePath(right);
  return Boolean(a && b && (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)));
}

export function assertSideLaneEvidenceDisjoint(map, stageIds = ["S12"]) {
  for (const sideId of stageIds) {
    const side = (map.stages || []).find(stage => stage.id === sideId);
    if (!side) throw new Error(`configured side-lane stage ${sideId} is missing from the execution map`);
    for (const mainId of sideLaneMainPeers(map, sideId)) {
      const main = (map.stages || []).find(stage => stage.id === mainId);
      for (const sidePath of side.evidence || []) for (const mainPath of main.evidence || [])
        if (evidencePathsOverlap(sidePath, mainPath))
          throw new Error(`side-lane evidence overlap: ${sideId}:${sidePath} and main ${mainId}:${mainPath}`);
    }
  }
  return true;
}

export function sideLaneCanRunBeside({root = process.cwd(), episode, map, recovery, mainStageId, sideStageId, nowMs = Date.now()} = {}) {
  if (!sideLaneMainPeers(map, sideStageId).includes(mainStageId)) return {eligible: false, reason: "main boundary is not an independent predecessor"};
  const rows = recovery?.stages || [], sideRow = rows.find(row => row.id === sideStageId), side = (map.stages || []).find(row => row.id === sideStageId);
  if (!sideRow || !side || sideRow.state === "COMPLETED_VALID") return {eligible: false, reason: "side stage is already complete or unavailable"};
  for (const requirement of side.requires || []) {
    const [dependency, condition] = String(requirement).split(":");
    if (STAGE_ID.test(dependency)) {
      if (rows.find(row => row.id === dependency)?.state !== "COMPLETED_VALID") return {eligible: false, reason: `side stage dependency ${dependency} is not valid`};
      if (condition === "fresh" && dependency === "S08") {
        const freshness = inspectMediaPreflightFreshness({root, episode, nowMs});
        if (!freshness.ok) return {eligible: false, reason: "S08 provider preflight is not fresh"};
      }
    } else if (!fs.existsSync(path.join(root, dependency))) return {eligible: false, reason: `side stage dependency ${dependency} is missing`};
  }
  return {eligible: true, reason: null};
}

function processAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}

function liveJournalOwner({root, episode, stage, map, journal, isProcessAlive = processAlive}) {
  const declared = (map.stages || []).find(row => row.id === stage), names = new Set([stage, declared?.stageRunnerName, ...(declared?.journalNames || [])].filter(Boolean));
  return Object.values(journal?.active || {}).find(row => String(row.episode || "").toUpperCase() === String(episode || "").toUpperCase() && names.has(row.stage) && isProcessAlive(Number(row.pid))) || null;
}

export function inspectSupervisorSideLane({jobDir, episode, stage, map, journal, isProcessAlive = processAlive, nowMs = Date.now()} = {}) {
  const current = readSupervisorSideLaneLease(jobDir, stage);
  if (current) {
    const {file, lease} = current;
    if (String(lease.episode).toUpperCase() !== String(episode).toUpperCase()) throw new Error("side-lane lease episode does not match active job");
    if (["completed", "failed"].includes(lease.status)) return {status: lease.status, ...current};
    const ownerPid = Number(lease.ownerPid), runnerPid = Number(lease.activeStageRunnerPid), ownerAlive = Number.isInteger(ownerPid) && ownerPid > 0 && isProcessAlive(ownerPid), runnerAlive = Number.isInteger(runnerPid) && runnerPid > 0 && isProcessAlive(runnerPid);
    if (nowMs - Date.parse(lease.heartbeatAt) > SIDE_LANE_STALE_MS && (ownerAlive || runnerAlive))
      return {status: "stale-heartbeat", ...current, stopPid: ownerAlive ? ownerPid : runnerPid};
    if (ownerAlive || runnerAlive) return {status: "active", ...current};
    const owner = liveJournalOwner({root: path.dirname(path.dirname(path.dirname(jobDir))), episode, stage, map, journal, isProcessAlive});
    if (owner) return {status: "active", ...current, journalOwner: owner};
    releaseSupervisorSideLaneLease({file, runId: lease.runId, stage});
    return {status: "stale", lease};
  }
  const owner = liveJournalOwner({root: path.dirname(path.dirname(path.dirname(jobDir))), episode, stage, map, journal, isProcessAlive});
  return owner ? {status: "active", journalOwner: owner} : {status: "free"};
}

export function finishSideLaneLease({file, runId, stage, ownerPid, status, now = new Date()} = {}) {
  return finishSupervisorSideLaneLease({file, runId, stage, ownerPid, status, now});
}

export function clearSupervisorSideLaneLease(current) {
  if (!current?.file || !current?.lease?.runId || !current?.lease?.stage) return false;
  return releaseSupervisorSideLaneLease({file: current.file, runId: current.lease.runId, stage: current.lease.stage});
}

export function stopSupervisorSideLaneChild({pid, root = process.cwd(), stopTree = null} = {}) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  if (stopTree) return stopTree(Number(pid));
  if (process.platform === "win32") {
    const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
    return result.status === 0;
  }
  try { process.kill(-Number(pid), "SIGTERM"); return true; }
  catch { try { process.kill(Number(pid), "SIGTERM"); return true; } catch (error) { return error?.code === "ESRCH"; } }
}

export function startSupervisorSideLane({root = process.cwd(), jobDir, job, stage, mainStageId, supervisorPid = process.pid, spawnChild = spawn, now = new Date()} = {}) {
  const reserved = reserveSupervisorSideLaneLease({jobDir, job, stage, supervisorPid, now});
  if (!reserved) return {status: "occupied"};
  const {file, lease} = reserved, relativeLease = path.relative(root, file).replaceAll("\\", "/"), worker = path.join(root, "build", "tools", "autopilot_side_stage.mjs");
  const args = [worker, "--stage", stage, "--main-stage", mainStageId, "--episode", String(job.episode).toUpperCase(), "--job-id", job.jobId, "--lease", relativeLease, "--run-id", lease.runId];
  try {
    const child = spawnChild(process.execPath, args, {cwd: root, detached: process.platform !== "win32", stdio: "ignore", windowsHide: true, shell: false});
    if (!Number.isInteger(Number(child?.pid))) throw new Error("side-stage child did not receive a process id");
    updateSupervisorSideLaneLease({file, runId: lease.runId, stage, patch: {ownerPid: Number(child.pid), status: "running"}, now});
    child.on?.("error", () => releaseSupervisorSideLaneLease({file, runId: lease.runId, stage}));
    child.unref?.();
    return {status: "started", stage, pid: Number(child.pid), runId: lease.runId, leaseFile: file};
  } catch (error) {
    releaseSupervisorSideLaneLease({file, runId: lease.runId, stage});
    return {status: "launch-failed", stage, reason: error.message};
  }
}

function leaseFiles(root) {
  const found = [];
  for (const base of ["production/jobs", "production/inbox"]) {
    const directory = path.join(root, base);
    let entries = [];
    try { entries = fs.readdirSync(directory, {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sideDir = path.join(directory, entry.name, ".supervisor-side-lane");
      let files = [];
      try { files = fs.readdirSync(sideDir, {withFileTypes: true}); } catch { continue; }
      for (const file of files) if (file.isFile() && /^S\d{2}\.json$/.test(file.name)) found.push(path.join(sideDir, file.name));
    }
  }
  return found;
}

export function stopSupervisorSideLaneChildren({root = process.cwd(), isProcessAlive = processAlive, stopTree = null} = {}) {
  const stop = stopTree || (pid => {
    if (process.platform === "win32") {
      const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
      return result.status === 0 || !isProcessAlive(pid);
    }
    try { process.kill(-Number(pid), "SIGTERM"); return true; }
    catch { try { process.kill(Number(pid), "SIGTERM"); return true; } catch (error) { return error?.code === "ESRCH"; } }
  });
  const stopped = [];
  for (const file of leaseFiles(root)) {
    let lease;
    try { lease = readJson(file); } catch { continue; }
    for (const pid of [...new Set([Number(lease.ownerPid), Number(lease.activeStageRunnerPid)].filter(Number.isInteger))]) {
      if (!isProcessAlive(pid)) continue;
      stop(pid);
      stopped.push({stage: lease.stage || null, pid});
      break;
    }
  }
  return stopped;
}
