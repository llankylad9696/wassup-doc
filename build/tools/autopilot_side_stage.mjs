#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createAutopilotExecutor, createReasoningAdapter} from "./autopilot.mjs";
import {inspectGateIntegrity} from "./lib/gate_integrity.mjs";
import {AutopilotSupervisor, readPolicy} from "./lib/autopilot_supervisor.mjs";
import {readStageJournal} from "./lib/stage_journal.mjs";
import {resolveRecovery} from "./lib/recovery_resolver.mjs";
import {readSupervisorSideLaneConfig, sideLaneCanRunBeside, assertSideLaneEvidenceDisjoint} from "./lib/supervisor_side_lane.mjs";
import {finishSupervisorSideLaneLease, heartbeatSupervisorSideLaneLeaseFromEnv, readSupervisorSideLaneLease, updateSupervisorSideLaneLease} from "./lib/supervisor_side_lane_lease.mjs";

function options(args) {
  const result = {};
  for (let index = 0; index < args.length; index++) {
    if (!args[index].startsWith("--") || typeof args[index + 1] !== "string" || args[index + 1].startsWith("--")) throw new Error("side-stage arguments are malformed");
    result[args[index].slice(2)] = args[++index];
  }
  return result;
}

function readJson(file) {
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function waitForOwnedLease({jobDir, stage, leaseFile, runId, jobId}) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const current = readSupervisorSideLaneLease(jobDir, stage);
    if (current && path.resolve(current.file) === leaseFile && current.lease.runId === runId && current.lease.ownerPid === process.pid && current.lease.jobId === jobId) return current;
    pause(10);
  }
  throw new Error("side-stage lease ownership was not published by the supervisor");
}

function findJobDir(root, jobId) {
  const matches = [];
  for (const base of ["production/jobs", "production/inbox"]) {
    const dir = path.join(root, base, jobId);
    if (!fs.existsSync(path.join(dir, "job.json"))) continue;
    const job = readJson(path.join(dir, "job.json"));
    if (job.jobId === jobId) matches.push({dir, job});
  }
  if (matches.length !== 1) throw new Error("side-stage job identity is missing or ambiguous");
  return matches[0];
}

export function runSideStage({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const input = options(args), stageId = String(input.stage || ""), mainStageId = String(input["main-stage"] || ""), episode = String(input.episode || "").toUpperCase(), jobId = String(input["job-id"] || ""), runId = String(input["run-id"] || ""), leaseRelative = String(input.lease || "");
  if (!/^S\d{2}$/.test(stageId) || !/^S\d{2}$/.test(mainStageId) || !/^EP\d{3,4}$/.test(episode) || !jobId || !runId || !leaseRelative || path.isAbsolute(leaseRelative)) throw new Error("side-stage identity is incomplete");
  const config = readSupervisorSideLaneConfig(root), map = readJson(path.join(root, "production", "EXECUTION_MAP.json"));
  assertSideLaneEvidenceDisjoint(map, config.stages);
  if (config.enabled !== true || !config.stages.includes(stageId)) throw new Error("side-stage is not enabled by supervisor configuration");
  const {dir, job} = findJobDir(root, jobId);
  if (job.episode !== episode) throw new Error("side-stage episode does not match its active job");
  const leaseFile = path.resolve(root, leaseRelative), relative = path.relative(path.resolve(root), leaseFile);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("side-stage lease path escapes the engine root");
  const lease = waitForOwnedLease({jobDir: dir, stage: stageId, leaseFile, runId, jobId});
  const heartbeat = () => heartbeatSupervisorSideLaneLeaseFromEnv(root);
  process.env.EPISODE_ID = episode;
  process.env.AUTOPILOT_SIDE_LANE_RUN_ID = runId;
  process.env.AUTOPILOT_SIDE_LANE_STAGE = stageId;
  process.env.AUTOPILOT_SIDE_LANE_OWNER_PID = String(process.pid);
  process.env.AUTOPILOT_SIDE_LANE_LEASE = leaseRelative;
  heartbeat();
  const timer = setInterval(heartbeat, 15000);
  let terminalStatus = "failed";
  try {
    const gateState = inspectGateIntegrity(root), journal = readStageJournal(root), recovery = resolveRecovery({root, episode, map, journal, gateState});
    if (!gateState.ok) throw new Error("side-stage engine gate is not ready");
    const stage = map.stages.find(row => row.id === stageId);
    const eligibility = sideLaneCanRunBeside({root, episode, map, recovery, mainStageId, sideStageId: stageId});
    const stageRow = recovery.stages.find(row => row.id === stageId);
    if (!eligibility.eligible && stageRow?.state !== "COMPLETED_VALID") throw new Error(`side-stage is no longer eligible: ${eligibility.reason}`);
    if (stageRow?.state === "COMPLETED_VALID") { terminalStatus = "completed"; return {status: "adopted", stage: stageId}; }
    const baseExecutor = createAutopilotExecutor({root}), executor = {
      ...baseExecutor,
      runPackage(call) {
        heartbeat();
        const result = baseExecutor.runPackage(call);
        heartbeatSupervisorSideLaneLeaseFromEnv(root, process.env, {clearStageRunner: true});
        heartbeat();
        return result;
      },
    };
    const supervisor = new AutopilotSupervisor({root, executor, reasoningAdapter: createReasoningAdapter({root})});
    const result = supervisor.executeWorkflow(stage, job, dir, readPolicy(root));
    if (!result?.ok) throw new Error(`side-stage workflow failed (${result?.classification || "unknown"})`);
    terminalStatus = "completed";
    return {status: "completed", stage: stageId};
  } finally {
    clearInterval(timer);
    finishSupervisorSideLaneLease({file: leaseFile, runId, stage: stageId, ownerPid: process.pid, status: terminalStatus});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { runSideStage(); }
  catch (error) {
    const input = (() => { try { return options(process.argv.slice(2)); } catch { return {}; } })();
    const stage = String(input.stage || ""), leaseRelative = String(input.lease || ""), runId = String(input["run-id"] || "");
    if (leaseRelative && runId && /^S\d{2}$/.test(stage)) {
      const file = path.resolve(process.cwd(), leaseRelative);
      updateSupervisorSideLaneLease({file, runId, stage, patch: {status: "failed", ownerPid: null, activeStageRunnerPid: null, activeJournalStage: null, activeStageRunId: null, finishedAt: new Date().toISOString()}});
    }
    console.error(`side-stage failed: ${error?.message || String(error)}`);
    process.exitCode = 1;
  }
}
