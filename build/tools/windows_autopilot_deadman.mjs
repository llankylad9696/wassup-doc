#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {evaluateBuild1GoalCompletion} from "./lib/build1_goal_completion.mjs";
import {currentHostBootId, gitBranch, gitHead} from "./lib/host_start_continuity.mjs";
import {claimAutopilotWatchFence, inspectAutopilotWatchFence, releaseAutopilotWatchFence} from "./lib/autopilot_watch_fence.mjs";
import {
  resolveWindowsStartupRuntime,
  runWindowsStartupOperation,
  sameWindowsPath,
  validateWindowsAutopilotWorkspace,
  workspaceStartupId,
} from "./windows_autopilot_startup.mjs";

export const WINDOWS_DEADMAN_CONTRACT_VERSION = 2;
export const WINDOWS_DEADMAN_INTERVAL = "PT1H";
export const WINDOWS_DEADMAN_RESTART_COUNT = 3;
export const WINDOWS_DEADMAN_RESTART_INTERVAL = "PT5M";
export const WINDOWS_DEADMAN_TASK_PREFIX = "WassupDoc-Deadman";
export const WINDOWS_WATCH_FENCE_KIND = "autopilot-watch-fence";

export const DEADMAN_CONTROL_PATHS = Object.freeze([
  "package.json",
  "production/SUPERVISOR_POLICY.json",
  "build/tools/stage_runner.mjs",
  "build/tools/autopilot.mjs",
  "build/tools/windows_autopilot_startup.mjs",
  "build/tools/windows_autopilot_startup.ps1",
  "build/tools/windows_autopilot_watch.ps1",
  "build/tools/windows_autopilot_deadman.mjs",
  "build/tools/windows_autopilot_deadman.ps1",
  "build/tools/windows_autopilot_deadman_watch.ps1",
  "build/tools/test_windows_autopilot_deadman.mjs",
  "build/tools/lib/build1_goal_completion.mjs",
  "build/tools/lib/autopilot_supervisor.mjs",
  "build/tools/lib/autopilot_watch_fence.mjs",
  "build/tools/lib/host_start_continuity.mjs",
]);

const SHA40 = /^[a-f0-9]{40}$/i;
const safeJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const toIso = ms => Number.isFinite(ms) ? new Date(ms).toISOString() : null;
const quote = value => {
  const text = String(value);
  if (/[\0\r\n"]/.test(text)) throw new Error("dead-man scheduled-task argument contains unsafe characters");
  return `"${text}"`;
};

function runGit(root, args) {
  return spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, ...args], {
    cwd: root, encoding: "utf8", windowsHide: true, shell: false,
  });
}

export function assertDeadmanSourcesAtHead(root = process.cwd()) {
  for (const relative of DEADMAN_CONTROL_PATHS) {
    const tracked = runGit(root, ["ls-files", "--error-unmatch", "--", relative]);
    if (tracked.status !== 0) throw new Error(`dead-man continuity requires committed control source at HEAD: ${relative}`);
    const expected = runGit(root, ["rev-parse", `HEAD:${relative}`]);
    const actual = runGit(root, ["hash-object", `--path=${relative}`, relative]);
    if (expected.status !== 0 || actual.status !== 0 || String(expected.stdout || "").trim() !== String(actual.stdout || "").trim()) {
      throw new Error(`dead-man continuity refuses control source that differs from current HEAD: ${relative}`);
    }
  }
  return true;
}

export function verifyDeadmanWatchIntegrity(root = process.cwd(), {
  sourceGuard = assertDeadmanSourcesAtHead, goalEvaluator = evaluateBuild1GoalCompletion,
  branchResolver = gitBranch, headResolver = gitHead,
} = {}) {
  let canonical;
  try { canonical = validateWindowsAutopilotWorkspace(root, {platform: process.platform, operation: "status"}); }
  catch (error) { return {ok:false, reason:"workspace-integrity-invalid", detail:error?.message || String(error)}; }
  try { sourceGuard(canonical); }
  catch (error) { return {ok:false, reason:"source-integrity-invalid", detail:error?.message || String(error)}; }
  let head, branch, goal;
  try { head = headResolver(canonical); branch = branchResolver(canonical); goal = goalEvaluator({root: canonical}); }
  catch (error) { return {ok:false, reason:"protected-integrity-unreadable", detail:error?.message || String(error)}; }
  const protectedRow = goal?.rows?.find?.(row => row?.id === "protected-engine-current");
  if (!SHA40.test(String(head || "")) || branch !== "Build-1") return {ok:false, reason:"protected-integrity-not-canonical-build1", head:head || null, branch:branch || null};
  if (String(goal?.currentHead || "").toLowerCase() !== String(head).toLowerCase()) return {ok:false, reason:"protected-integrity-head-mismatch", head, goalHead:goal?.currentHead || null};
  if (protectedRow?.ok !== true) return {ok:false, reason:"protected-integrity-not-current", head};
  return {ok:true, head:String(head).toLowerCase(), branch};
}

function existingFile(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`dead-man required file is missing: ${file}`);
  return fs.realpathSync.native(file);
}

export function resolveWindowsDeadmanRuntime(workspace, options = {}) {
  const startup = resolveWindowsStartupRuntime(workspace, options);
  return {
    ...startup,
    deadmanScriptPath: existingFile(path.join(workspace, "build", "tools", "windows_autopilot_deadman.mjs")),
    deadmanLauncherPath: existingFile(path.join(workspace, "build", "tools", "windows_autopilot_deadman_watch.ps1")),
    deadmanHelperPath: existingFile(path.join(workspace, "build", "tools", "windows_autopilot_deadman.ps1")),
  };
}

export function buildWindowsDeadmanSpec({workspace, runtime}) {
  const workspaceId = workspaceStartupId(workspace);
  const taskName = `${WINDOWS_DEADMAN_TASK_PREFIX}-${workspaceId.slice(0, 16)}`;
  const description = `Wassup Doc repo-owned hourly dead-man v${WINDOWS_DEADMAN_CONTRACT_VERSION}; workspaceId=${workspaceId}; workspace=${workspace}`;
  const actionArguments = [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
    "-File", quote(runtime.deadmanLauncherPath),
    "-Workspace", quote(workspace),
    "-NodePath", quote(runtime.nodePath),
    "-NpmPath", quote(runtime.npmPath),
    "-WorkspaceId", quote(workspaceId),
    "-TaskName", quote(taskName),
  ].join(" ");
  return {
    schemaVersion: WINDOWS_DEADMAN_CONTRACT_VERSION,
    taskName, description, workspace, workspaceId, runtime,
    action: {execute: runtime.powershellPath, arguments: actionArguments, workingDirectory: workspace},
    trigger: {kind: "Hourly", interval: WINDOWS_DEADMAN_INTERVAL},
    principal: {logonType: "Interactive", runLevel: "Limited"},
    settings: {
      multipleInstances: "IgnoreNew", startWhenAvailable: true, wakeToRun: true, executionTimeLimit: "PT10M",
      restartCount: WINDOWS_DEADMAN_RESTART_COUNT, restartInterval: WINDOWS_DEADMAN_RESTART_INTERVAL,
      disallowStartIfOnBatteries: false, stopIfGoingOnBatteries: false,
    },
  };
}

export function classifyDeadmanTaskSnapshot(spec, snapshot) {
  if (!snapshot?.installed) return {installed: false, owned: false, healthy: false, drift: []};
  const drift = [], owned = snapshot.description === spec.description;
  if (!owned) drift.push("description/ownership");
  if (!sameWindowsPath(snapshot?.action?.execute || "", spec.action.execute)) drift.push("action.execute");
  if (snapshot?.action?.arguments !== spec.action.arguments) drift.push("action.arguments");
  if (!sameWindowsPath(snapshot?.action?.workingDirectory || "", spec.workspace)) drift.push("action.workingDirectory");
  if (snapshot?.trigger?.kind !== "Hourly" || snapshot?.trigger?.interval !== WINDOWS_DEADMAN_INTERVAL) drift.push("trigger");
  if (snapshot?.principal?.logonType !== "Interactive" || snapshot?.principal?.runLevel !== "Limited" || snapshot?.principal?.currentUser !== true) drift.push("principal");
  const settings = snapshot?.settings || {};
  if (settings.multipleInstances !== "IgnoreNew" || settings.startWhenAvailable !== true || settings.wakeToRun !== true ||
      settings.executionTimeLimit !== "PT10M" || Number(settings.restartCount) !== WINDOWS_DEADMAN_RESTART_COUNT ||
      settings.restartInterval !== WINDOWS_DEADMAN_RESTART_INTERVAL || settings.disallowStartIfOnBatteries !== false ||
      settings.stopIfGoingOnBatteries !== false) drift.push("settings");
  return {installed: true, owned, healthy: owned && drift.length === 0, drift};
}

export function deadmanSchedulerInvocation(spec, operation) {
  if (!new Set(["install", "status", "uninstall"]).has(operation)) throw new Error("dead-man operation must be install, status, or uninstall");
  return {
    executable: spec.runtime.powershellPath,
    args: [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", spec.runtime.deadmanHelperPath,
      "-Operation", operation, "-TaskName", spec.taskName, "-Description", spec.description,
      "-Workspace", spec.workspace, "-WorkspaceId", spec.workspaceId, "-LauncherPath", spec.runtime.deadmanLauncherPath,
      "-NodePath", spec.runtime.nodePath, "-NpmPath", spec.runtime.npmPath, "-PowerShellPath", spec.runtime.powershellPath,
      "-ExpectedActionArguments", spec.action.arguments,
    ],
  };
}

export function runWindowsDeadmanOperation({operation, workspace = process.cwd(), platform = process.platform, env = process.env, spawn = spawnSync, sourceGuard = assertDeadmanSourcesAtHead} = {}) {
  const canonical = validateWindowsAutopilotWorkspace(workspace, {platform, operation: operation === "install" ? "install" : "status"});
  if (operation === "install") {
    sourceGuard(canonical);
    const head = gitHead(canonical), branch = gitBranch(canonical), goal = evaluateBuild1GoalCompletion({root: canonical});
    const protectedRow = goal.rows.find(row => row.id === "protected-engine-current");
    if (branch !== "Build-1") throw new Error("dead-man installation is restricted to canonical Build-1");
    if (!SHA40.test(head) || goal.currentHead !== head || protectedRow?.ok !== true) throw new Error("dead-man installation requires the exact current protected engine");
  }
  const runtime = resolveWindowsDeadmanRuntime(canonical, {platform, env});
  const spec = buildWindowsDeadmanSpec({workspace: canonical, runtime});
  const invocation = deadmanSchedulerInvocation(spec, operation);
  const child = spawn(invocation.executable, invocation.args, {cwd: canonical, encoding: "utf8", windowsHide: true, shell: false, env: {...env}});
  if (child.status !== 0) throw new Error(`Windows dead-man ${operation} failed: ${String(child.stderr || child.stdout || child.error?.message || child.status).trim().slice(0, 3000)}`);
  let scheduler;
  try { scheduler = JSON.parse(String(child.stdout || "").trim()); }
  catch { throw new Error(`Windows dead-man ${operation} returned malformed scheduler status`); }
  return {schemaVersion: WINDOWS_DEADMAN_CONTRACT_VERSION, operation, workspace: canonical, taskName: spec.taskName, scheduler};
}

function processAliveDefault(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; } catch (error) { return error?.code === "EPERM"; }
}
function parseTime(value) { const ms = Date.parse(String(value || "")); return Number.isFinite(ms) ? ms : null; }
function validReleasedOwner(owner) {
  return owner?.released === true && owner?.release?.instanceId === owner?.instanceId && owner?.release?.pid === owner?.pid &&
    (!owner?.leaseId || owner?.release?.leaseId === owner.leaseId) && ["engine-not-ready", "terminal-repair-ineligible"].includes(owner?.release?.reason) &&
    Number.isFinite(Date.parse(owner?.release?.releasedAt || ""));
}
function structurallyBoundOwner(owner) {
  return Boolean(String(owner?.instanceId || "").trim() && String(owner?.leaseId || "").trim() && Number.isInteger(Number(owner?.pid)) && Number(owner.pid) > 0 && String(owner?.hostBootId || "").trim());
}

export function inspectProductionContinuity(root, {nowMs = Date.now(), processAlive = processAliveDefault, bootId = currentHostBootId({nowMs, uptimeSeconds: os.uptime()})} = {}) {
  let policy;
  try { policy = safeJson(path.join(root, "production", "SUPERVISOR_POLICY.json")); }
  catch (error) { return {ok: false, failures: [`supervisor policy unreadable: ${error.message}`]}; }
  const activeRoot = String(policy?.activeRoot || "").replaceAll("/", path.sep);
  const leaseTimeoutMs = Math.max(1, Number(policy?.leaseTimeoutSeconds || 900)) * 1000;
  if (!activeRoot || path.isAbsolute(activeRoot) || activeRoot.split(/[\\/]/).includes("..")) return {ok: false, failures: ["supervisor activeRoot is unsafe"]};

  const failures = [], liveLeases = [], staleLeases = [], activeStages = [], staleStages = [];
  let latestAuthorityMs = null;
  const stageJournal = path.join(root, "build", "stage_journal.json");
  if (fs.existsSync(stageJournal)) {
    let journal;
    try { journal = safeJson(stageJournal); }
    catch (error) { failures.push(`stage journal unreadable: ${error.message}`); journal = null; }
    if (journal && (!journal.active || typeof journal.active !== "object" || Array.isArray(journal.active))) failures.push("stage journal active map is malformed");
    for (const row of Object.values(journal?.active || {})) {
      if (!row || row.status === "parked") continue;
      const pid = Number(row.pid), updatedMs = parseTime(row.updatedAt || row.startedAt), alive = processAlive(pid);
      const fresh = Number.isFinite(updatedMs) && nowMs >= updatedMs && nowMs - updatedMs <= leaseTimeoutMs;
      const bound = Boolean(String(row.runId || "").trim() && String(row.stage || "").trim() && Number.isInteger(pid) && pid > 0);
      const item = {runId: row.runId || null, stage: row.stage || null, episode: row.episode || null, pid: Number.isInteger(pid) ? pid : null, heartbeatAt: toIso(updatedMs)};
      if (bound && alive && fresh && row.stage !== "production-autopilot") {
        activeStages.push({...item, state: "live-authoritative-stage"});
        if (!Number.isFinite(latestAuthorityMs) || updatedMs > latestAuthorityMs) latestAuthorityMs = updatedMs;
      } else staleStages.push({...item, state: row.stage === "production-autopilot" && bound && alive && fresh ? "outer-watcher-shell-heartbeat-not-progress" : bound ? "stale-stage" : "unbound-stage"});
    }
  }

  const active = path.join(root, activeRoot);
  if (fs.existsSync(active)) {
    for (const entry of fs.readdirSync(active, {withFileTypes: true}).filter(item => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = path.join(active, entry.name), jobFile = path.join(dir, "job.json");
      if (!fs.existsSync(jobFile)) {
        let children = [];
        try { children = fs.readdirSync(dir, {withFileTypes: true}); }
        catch (error) { failures.push(`active directory unreadable: ${entry.name}: ${error.message}`); continue; }
        if (children.length === 0 || children.some(child => !child.name.startsWith("."))) failures.push(`active production directory lacks job.json: ${entry.name}`);
        continue;
      }
      let job;
      try { job = safeJson(jobFile); }
      catch (error) { failures.push(`active job unreadable: ${entry.name}: ${error.message}`); continue; }
      const jobRow = {jobId: job?.jobId || entry.name, episode: job?.episode || null, status: job?.state?.status || null};
      const ownerFile = path.join(dir, ".supervisor-lease", "owner.json");
      if (!fs.existsSync(path.dirname(ownerFile))) continue;
      if (!fs.existsSync(ownerFile)) { staleLeases.push({...jobRow, state: "orphan-reclaimable", heartbeatAt: null}); continue; }
      let owner;
      try { owner = safeJson(ownerFile); }
      catch (error) { failures.push(`supervisor lease owner unreadable: ${entry.name}: ${error.message}`); continue; }
      if (validReleasedOwner(owner)) continue;
      if (owner?.released === true) { failures.push(`supervisor lease has malformed release provenance: ${entry.name}`); continue; }
      const heartbeatMs = parseTime(owner?.heartbeatAt), heartbeatRecent = Number.isFinite(heartbeatMs) && nowMs >= heartbeatMs && nowMs - heartbeatMs <= leaseTimeoutMs;
      const pid = Number(owner?.pid), alive = processAlive(pid), sameBoot = String(owner?.hostBootId || "") === String(bootId || ""), bound = structurallyBoundOwner(owner);
      const leaseRow = {...jobRow, instanceId: owner?.instanceId || null, leaseId: owner?.leaseId || null, pid: Number.isInteger(pid) ? pid : null, heartbeatAt: toIso(heartbeatMs), hostBootId: owner?.hostBootId || null};
      if (bound && alive && sameBoot && heartbeatRecent) {
        liveLeases.push({...leaseRow, state: "live-authoritative-lease"});
        if (!Number.isFinite(latestAuthorityMs) || heartbeatMs > latestAuthorityMs) latestAuthorityMs = heartbeatMs;
      } else {
        staleLeases.push({...leaseRow, state: !bound ? "unbound-lease" : alive && sameBoot && !heartbeatRecent ? "live-pid-stale-heartbeat" : "stale-reclaimable"});
      }
    }
  }
  return {
    ok: failures.length === 0, failures, leaseTimeoutMs,
    latestAuthorityAt: toIso(latestAuthorityMs), latestAuthorityMs,
    liveLeases, staleLeases, activeStages, staleStages,
  };
}

export function evaluateDeadmanDecision({branch, goal, startupScheduler, deadmanScheduler, watchFence, production, scheduledInvocation = false, requireScheduledRunning = true} = {}) {
  const hold = (reason, detail = {}) => ({action: "hold", reason, ...detail});
  if (branch !== "Build-1") return hold("not-canonical-build1", {branch: branch || null});
  const protectedRow = goal?.rows?.find?.(row => row?.id === "protected-engine-current");
  if (!SHA40.test(String(goal?.currentHead || "")) || protectedRow?.ok !== true) return hold("protected-engine-not-current", {head: goal?.currentHead || null});
  if (goal?.complete === true) return hold("goal-complete", {head: goal?.currentHead || null});
  if (scheduledInvocation && (deadmanScheduler?.healthy !== true || deadmanScheduler?.owned !== true || (requireScheduledRunning && deadmanScheduler?.state !== "Running"))) {
    return hold("deadman-scheduled-invocation-not-live", {schedulerState: deadmanScheduler?.state || null});
  }
  if (watchFence?.malformed === true) return hold("watch-fence-invalid", {watchFenceReason: watchFence.reason || "malformed"});
  if (watchFence?.live === true) return hold("live-watcher-fence", {owner: watchFence.owner || null, heartbeatAt: watchFence.heartbeatAt || null});
  if (production?.ok !== true) return hold("production-continuity-invalid", {failures: production?.failures || ["unknown production continuity failure"]});
  if (production.activeStages?.length) return hold("active-authoritative-stage", {stages: production.activeStages});
  if (production.liveLeases?.length) return hold("live-supervisor-lease", {leases: production.liveLeases});
  return {action: scheduledInvocation ? "start-watch" : "would-start-watch", reason: "stalled-no-live-watcher-lease-or-authoritative-stage", head: goal.currentHead, staleLeases: production?.staleLeases || [], staleStages: production?.staleStages || [], latestAuthorityAt: production?.latestAuthorityAt || null};
}

function inspectCore({root, scheduledInvocation, taskName, workspaceId, expectedHead = null, finalSpawnCheck = false, sourceGuard, goalEvaluator, startupStatus, deadmanStatus, branchResolver, productionInspector, watchFenceInspector, nowMs, processAlive, bootId}) {
  const canonical = validateWindowsAutopilotWorkspace(root, {platform: process.platform, operation: "status"});
  sourceGuard(canonical);
  const exactHead = gitHead(canonical), branch = branchResolver(canonical);
  const expectedWorkspaceId = workspaceStartupId(canonical), expectedTaskName = `${WINDOWS_DEADMAN_TASK_PREFIX}-${expectedWorkspaceId.slice(0, 16)}`;
  if (scheduledInvocation && (String(taskName || "") !== expectedTaskName || String(workspaceId || "").toLowerCase() !== expectedWorkspaceId)) {
    return {action: "hold", reason: "deadman-scheduled-identity-mismatch", expectedTaskName, expectedWorkspaceId};
  }
  if (expectedHead && String(expectedHead).toLowerCase() !== exactHead) return {action: "hold", reason: "exact-head-changed-before-spawn", expectedHead: String(expectedHead).toLowerCase(), currentHead: exactHead};
  const goal = goalEvaluator({root: canonical});
  if (String(goal.currentHead || "").toLowerCase() !== exactHead) return {action: "hold", reason: "goal-head-mismatch", currentHead: exactHead, goalHead: goal.currentHead || null};
  const startup = startupStatus({operation: "status", workspace: canonical}), deadman = deadmanStatus({operation: "status", workspace: canonical});
  const production = productionInspector(canonical, {nowMs, processAlive, bootId});
  const watchFence = watchFenceInspector(canonical, {hostBootId:bootId, nowMs, processAlive});
  const decision = evaluateDeadmanDecision({branch, goal, startupScheduler: finalSpawnCheck ? {...startup.scheduler, state:"Ready"} : startup.scheduler, deadmanScheduler: deadman.scheduler, watchFence, production, scheduledInvocation, requireScheduledRunning: !finalSpawnCheck});
  return {
    schemaVersion: WINDOWS_DEADMAN_CONTRACT_VERSION, kind: finalSpawnCheck ? "windows-autopilot-deadman-spawn-guard" : "windows-autopilot-hourly-deadman-decision",
    workspace: canonical, workspaceId: expectedWorkspaceId, taskName: expectedTaskName, checkedAt: new Date(nowMs).toISOString(),
    goal: {complete: goal.complete, currentHead: goal.currentHead, protectedCurrent: goal.rows.find(row => row.id === "protected-engine-current")?.ok === true, firstUnmet: goal.firstUnmet || null},
    startup: {taskName: startup.taskName, state: startup.scheduler?.state || null, healthy: startup.scheduler?.healthy === true},
    deadman: {taskName: deadman.taskName, state: deadman.scheduler?.state || null, healthy: deadman.scheduler?.healthy === true},
    watchFence, production, ...decision,
    truthBoundary: "Hourly dead-man recovery is liveness-only and separate from Windows AtLogOn proof. It never authorizes host-start acceptance or any production, qualification, remote-execution, performance, or protected-repin semantic action.",
  };
}

export function inspectDeadmanDecision({
  root = process.cwd(), scheduledInvocation = false, taskName = null, workspaceId = null, expectedHead = null, finalSpawnCheck = false,
  sourceGuard = assertDeadmanSourcesAtHead, goalEvaluator = evaluateBuild1GoalCompletion,
  startupStatus = runWindowsStartupOperation, deadmanStatus = runWindowsDeadmanOperation,
  branchResolver = gitBranch, productionInspector = inspectProductionContinuity, watchFenceInspector = inspectAutopilotWatchFence, nowMs = Date.now(), processAlive = processAliveDefault,
  bootId = currentHostBootId({nowMs, uptimeSeconds: os.uptime()}),
} = {}) {
  return inspectCore({root, scheduledInvocation, taskName, workspaceId, expectedHead, finalSpawnCheck, sourceGuard, goalEvaluator, startupStatus, deadmanStatus, branchResolver, productionInspector, watchFenceInspector, nowMs, processAlive, bootId});
}

export function claimWatchLaunch({
  root = process.cwd(), launchKind, ownerPid, workspaceId = null, taskName = null, expectedHead = null,
  sourceGuard = assertDeadmanSourcesAtHead, productionInspector = inspectProductionContinuity,
  watchFenceInspector = inspectAutopilotWatchFence, claimFence = claimAutopilotWatchFence,
  processAlive = processAliveDefault, nowMs = Date.now(), bootId = currentHostBootId({nowMs, uptimeSeconds: os.uptime()}),
} = {}) {
  const canonical = validateWindowsAutopilotWorkspace(root, {platform: process.platform, operation: "status"});
  sourceGuard(canonical);
  const exactHead = gitHead(canonical), actualWorkspaceId = workspaceStartupId(canonical);
  if (String(workspaceId || "").toLowerCase() !== actualWorkspaceId) return {acquired:false, reason:"watch-claim-workspace-identity-mismatch", currentHead:exactHead};
  if (expectedHead && String(expectedHead).toLowerCase() !== exactHead) return {acquired:false, reason:"exact-head-changed-before-watch-claim", expectedHead:String(expectedHead).toLowerCase(), currentHead:exactHead};
  const production = productionInspector(canonical, {nowMs, processAlive, bootId});
  const watchFence = watchFenceInspector(canonical, {hostBootId:bootId, nowMs, processAlive});
  if (watchFence?.malformed) return {acquired:false, reason:"watch-fence-invalid", watchFence};
  if (watchFence?.live) return {acquired:false, reason:"live-watcher-fence", watchFence};
  if (production?.ok !== true) return {acquired:false, reason:"production-continuity-invalid", failures:production?.failures || []};
  if (production.activeStages?.length) return {acquired:false, reason:"active-authoritative-stage", stages:production.activeStages};
  if (production.liveLeases?.length) return {acquired:false, reason:"live-supervisor-lease", leases:production.liveLeases};
  if (launchKind === "Deadman") {
    const expectedTask = `${WINDOWS_DEADMAN_TASK_PREFIX}-${actualWorkspaceId.slice(0,16)}`;
    if (taskName !== expectedTask) return {acquired:false, reason:"deadman-watch-claim-task-identity-mismatch"};
    const goal = evaluateBuild1GoalCompletion({root:canonical}), protectedRow = goal.rows.find(row=>row.id==="protected-engine-current");
    if (gitBranch(canonical) !== "Build-1" || goal.currentHead !== exactHead || protectedRow?.ok !== true || goal.complete === true)
      return {acquired:false, reason:"deadman-watch-claim-not-current-incomplete-protected-head", currentHead:exactHead};
  }
  const claimed = claimFence(canonical, {workspaceId:actualWorkspaceId,gitHead:exactHead,hostBootId:bootId,launchKind,ownerPid:Number(ownerPid),nowMs,processAlive,allowTakeover:true});
  return {...claimed, currentHead:exactHead, workspaceId:actualWorkspaceId};
}

export function releaseWatchLaunch({root=process.cwd(),token,releaseFence=releaseAutopilotWatchFence}={}) {
  const canonical = validateWindowsAutopilotWorkspace(root, {platform: process.platform, operation:"status"});
  return releaseFence(canonical,{token});
}
export function parseDeadmanCli(argv) {
  const operation = argv[0];
  if (!new Set(["install", "status", "uninstall", "check", "spawn-guard", "claim-watch", "release-watch"]).has(operation)) throw new Error("usage: node build/tools/windows_autopilot_deadman.mjs install|status|uninstall|check|spawn-guard|claim-watch|release-watch [--workspace <path>] [--scheduled --task-name <name> --workspace-id <sha256>] [--expected-head <sha>]");
  const value = flag => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes("--workspace") && !value("--workspace")) throw new Error("--workspace requires a path");
  if (operation === "spawn-guard" && !SHA40.test(String(value("--expected-head") || ""))) throw new Error("spawn-guard requires --expected-head <40-hex>");
  if (operation === "claim-watch" && !new Set(["AtLogOn","Deadman","Manual"]).has(String(value("--launch-kind") || ""))) throw new Error("claim-watch requires --launch-kind AtLogOn|Deadman|Manual");
  if (operation === "claim-watch" && !/^\d+$/.test(String(value("--owner-pid") || ""))) throw new Error("claim-watch requires --owner-pid <pid>");
  if (operation === "release-watch" && !String(value("--watch-token") || "").trim()) throw new Error("release-watch requires --watch-token <token>");
  return {operation, workspace: value("--workspace") || process.cwd(), scheduledInvocation: argv.includes("--scheduled"), taskName: value("--task-name"), workspaceId: value("--workspace-id"), expectedHead: value("--expected-head"), launchKind:value("--launch-kind"), ownerPid:value("--owner-pid"), watchToken:value("--watch-token")};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const cli = parseDeadmanCli(process.argv.slice(2));
    const result = cli.operation === "check" || cli.operation === "spawn-guard"
      ? inspectDeadmanDecision({...cli, root: cli.workspace, finalSpawnCheck: cli.operation === "spawn-guard"})
      : cli.operation === "claim-watch"
        ? claimWatchLaunch({root:cli.workspace,launchKind:cli.launchKind,ownerPid:Number(cli.ownerPid),workspaceId:cli.workspaceId,taskName:cli.taskName,expectedHead:cli.expectedHead})
        : cli.operation === "release-watch"
          ? releaseWatchLaunch({root:cli.workspace,token:cli.watchToken})
          : runWindowsDeadmanOperation({operation: cli.operation, workspace: cli.workspace});
    console.log(JSON.stringify(result, null, 2));
    if (cli.operation === "spawn-guard" && result.action !== "start-watch") process.exitCode = 3;
  } catch (error) {
    console.error(error?.stack || error?.message || error);
    process.exitCode = 1;
  }
}
