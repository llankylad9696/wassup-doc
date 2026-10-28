#!/usr/bin/env node
// Critical path checkpoints (user 2026-10-28: "make sure it is followed through compaction and any and all account changes ... we
// need checkpoints and pulse's watching and overseeing everything is being done as intended"). plan/ONE_SHOT_BUILD/CRITICAL_PATH.json
// is the ordered plan until EP001; session_start_guard prints the current checkpoint into every start/resume/compaction and
// work_pulse raises these alerts. Evidence is read, never inferred from conversation.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

export const CRITICAL_PATH_FILE = "plan/ONE_SHOT_BUILD/CRITICAL_PATH.json";
const STATUSES = new Set(["TODO", "IN_PROGRESS", "DONE"]);

function gitText(root, args) {
  try { return execFileSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"]}).trim(); } catch { return null; }
}

export function loadCriticalPath(root) {
  const plan = JSON.parse(fs.readFileSync(path.join(root, CRITICAL_PATH_FILE), "utf8"));
  if (plan?.schemaVersion !== "CriticalPathV1" || !Array.isArray(plan.checkpoints) || !plan.checkpoints.length) throw new Error(`${CRITICAL_PATH_FILE} is not a CriticalPathV1 plan`);
  for (const cp of plan.checkpoints) if (!cp?.id || !STATUSES.has(cp.status)) throw new Error(`${CRITICAL_PATH_FILE}: checkpoint ${cp?.id || "?"} has no id or an unknown status`);
  return plan;
}

/** true / false from the checkpoint's declared evidence; null when the evidence is manual or unreadable. */
export function evidenceMet(root, plan, cp, {git = args => gitText(root, args)} = {}) {
  const ev = cp.evidence || {kind: "manual"};
  if (ev.kind === "file") return fs.existsSync(path.join(root, ev.path));
  if (ev.kind === "pushed") {
    const ahead = git(["rev-list", "--count", `origin/${ev.branch}..${ev.branch}`]);
    return ahead === null ? null : Number(ahead) === 0;
  }
  if (ev.kind === "gitLog") {
    const since = ev.since === "startedAt" ? plan.startedAt : ev.since;
    const out = git(["log", `--since=${since}`, "--format=%h", "-E", `--grep=${ev.grep}`]);
    return out === null ? null : out.length > 0;
  }
  return null;
}

/** {current, done, lines, alerts}: the first not-DONE checkpoint, a short summary and pulse alerts. */
export function evaluateCriticalPath({root, now = Date.now(), runningLanes = [], git} = {}) {
  const plan = loadCriticalPath(root), alerts = [];
  const current = plan.checkpoints.find(cp => cp.status !== "DONE") || null;
  const done = plan.checkpoints.filter(cp => cp.status === "DONE").map(cp => cp.id);
  for (const cp of plan.checkpoints) {
    if (cp.status !== "DONE" && evidenceMet(root, plan, cp, git ? {git} : {}) === true)
      alerts.push({key: `cp-evidence:${cp.id}`, severity: "high", message: `${cp.id} evidence is met (${cp.doneWhen}) but its status is ${cp.status}: mark it DONE with the sha and move to the next checkpoint`});
  }
  if (current) {
    if (current.status === "TODO") alerts.push({key: `cp-idle:${current.id}`, severity: "high", message: `current checkpoint ${current.id} is not started: ${current.title}`});
    const started = Date.parse(current.checkpointStartedAt || "");
    if (Number.isFinite(started) && Number.isFinite(current.budgetHours) && now - started > current.budgetHours * 3_600_000)
      alerts.push({key: `cp-overrun:${current.id}`, severity: "high", message: `${current.id} has run ${Math.round((now - started) / 3_600_000 * 10) / 10} h, over its ${current.budgetHours} h budget: find the blocker, cut scope, or record why in DECISIONS`});
    const allowed = new Set([...(current.lanes || []), ...(plan.sideJobs || []).flatMap(job => job.lanes || [])]);
    for (const lane of runningLanes) if (!allowed.has(lane))
      alerts.push({key: `cp-offpath:${lane}`, severity: "high", message: `lane ${lane} is running but is not on checkpoint ${current.id} or a declared side job: off-path work (stop it, or add a DECISIONS row + sideJobs entry)`});
  }
  const lines = [
    `CRITICAL PATH (${CRITICAL_PATH_FILE}; DECISIONS 2026-10-28): done ${done.join(", ") || "none"}.`,
    current ? `CURRENT ${current.id} [${current.status}]: ${current.title}. Done when: ${current.doneWhen}.` : "All checkpoints DONE.",
    "Work only this checkpoint (or a declared side job); anything else needs a DECISIONS row first.",
    ...alerts.map(alert => `ALERT ${alert.message}`),
  ];
  return {current: current?.id || null, done, lines, alerts};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  try { const result = evaluateCriticalPath({root}); console.log(result.lines.join("\n")); process.exitCode = result.alerts.length ? 1 : 0; }
  catch (error) { console.error(`critical path unreadable: ${error.message}`); process.exitCode = 2; }
}
