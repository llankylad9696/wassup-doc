import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const atomicJson = (file, value) => {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
};

export function supervisorSideLaneLeaseFile(jobDir, stage) {
  if (!/^S\d{2}$/.test(String(stage || ""))) throw new Error("side-lane stage id is invalid");
  return path.join(jobDir, ".supervisor-side-lane", `${stage}.json`);
}

export function reserveSupervisorSideLaneLease({jobDir, job, stage, supervisorPid = process.pid, now = new Date()} = {}) {
  const file = supervisorSideLaneLeaseFile(jobDir, stage);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const lease = {
    schemaVersion: 1,
    runId: crypto.randomUUID(),
    jobId: job.jobId,
    episode: String(job.episode || "").toUpperCase(),
    stage,
    supervisorPid: Number(supervisorPid),
    ownerPid: null,
    activeStageRunnerPid: null,
    heartbeatAt: now.toISOString(),
    status: "starting",
  };
  let fd;
  try { fd = fs.openSync(file, "wx"); }
  catch (error) { if (error?.code === "EEXIST") return null; throw error; }
  try { fs.writeSync(fd, `${JSON.stringify(lease, null, 2)}\n`); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  return {file, lease};
}

export function readSupervisorSideLaneLease(jobDir, stage) {
  const file = supervisorSideLaneLeaseFile(jobDir, stage);
  try {
    const lease = readJson(file);
    if (lease?.schemaVersion !== 1 || lease.stage !== stage || typeof lease.runId !== "string" || !lease.runId ||
        typeof lease.jobId !== "string" || !/^EP\d{3,4}$/.test(String(lease.episode || "")) ||
        !Number.isFinite(Date.parse(lease.heartbeatAt || "")) || !Number.isInteger(lease.supervisorPid))
      throw new Error("side-lane lease is malformed");
    return {file, lease};
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export function updateSupervisorSideLaneLease({file, runId, stage, ownerPid, patch = {}, now = new Date()} = {}) {
  let current;
  try { current = readJson(file); }
  catch (error) { if (error?.code === "ENOENT") return false; throw error; }
  if (current?.schemaVersion !== 1 || current.runId !== runId || current.stage !== stage ||
      (ownerPid != null && current.ownerPid !== Number(ownerPid))) return false;
  atomicJson(file, {...current, ...patch, heartbeatAt: now.toISOString()});
  return true;
}

export function heartbeatSupervisorSideLaneLeaseFromEnv(root = process.cwd(), env = process.env, {
  stageRunnerPid = null,
  journalStage = null,
  stageRunId = null,
  clearStageRunner = false,
} = {}) {
  const relative = String(env.AUTOPILOT_SIDE_LANE_LEASE || "");
  const runId = String(env.AUTOPILOT_SIDE_LANE_RUN_ID || "");
  const stage = String(env.AUTOPILOT_SIDE_LANE_STAGE || "");
  const ownerPid = Number(env.AUTOPILOT_SIDE_LANE_OWNER_PID);
  if (!relative || path.isAbsolute(relative) || !runId || !/^S\d{2}$/.test(stage) || !Number.isInteger(ownerPid)) return false;
  const file = path.resolve(root, relative), rel = path.relative(path.resolve(root), file);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return false;
  const patch = clearStageRunner
    ? {activeStageRunnerPid: null, activeJournalStage: null, activeStageRunId: null}
    : stageRunnerPid == null
      ? {}
      : {activeStageRunnerPid: Number(stageRunnerPid), activeJournalStage: journalStage || null, activeStageRunId: stageRunId || null};
  return updateSupervisorSideLaneLease({file, runId, stage, ownerPid, patch});
}

export function releaseSupervisorSideLaneLease({file, runId, stage, ownerPid = null} = {}) {
  let current;
  try { current = readJson(file); }
  catch (error) { if (error?.code === "ENOENT") return false; throw error; }
  if (current?.runId !== runId || current?.stage !== stage || (ownerPid != null && current.ownerPid !== Number(ownerPid))) return false;
  fs.rmSync(file, {force: true});
  return true;
}

export function finishSupervisorSideLaneLease({file, runId, stage, ownerPid, status, now = new Date()} = {}) {
  if (!["completed", "failed"].includes(status)) throw new Error("side-lane terminal status is invalid");
  return updateSupervisorSideLaneLease({file, runId, stage, ownerPid, patch: {
    ownerPid: null,
    activeStageRunnerPid: null,
    activeJournalStage: null,
    activeStageRunId: null,
    status,
    finishedAt: now.toISOString(),
  }, now});
}
