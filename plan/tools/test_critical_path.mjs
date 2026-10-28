#!/usr/bin/env node
// Rule critical-path-checkpoints (DECISIONS 2026-10-28): the checkpoint plan is readable, the current checkpoint is the first not
// DONE, and the pulse alerts on unrecorded DONE evidence, an unstarted or overrun checkpoint, and off-path lanes.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateCriticalPath, loadCriticalPath, CRITICAL_PATH_FILE} from "./critical_path.mjs";
import {runWorkPulse} from "./work_pulse.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const real = loadCriticalPath(repo);
assert.ok(real.checkpoints.every((cp, i) => cp.id === `CP${i + 1}`), "checkpoints are CP1..CPn in order");
assert.ok(real.sideJobs.some(job => job.id === "SELECTION" && job.lanes.includes("W801")), "media-selection pathway is a declared side job");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "critical-path-"));
const write = plan => { fs.mkdirSync(path.join(root, path.dirname(CRITICAL_PATH_FILE)), {recursive: true}); fs.writeFileSync(path.join(root, CRITICAL_PATH_FILE), JSON.stringify(plan)); };
const now = Date.parse("2026-10-28T20:00:00+02:00");
const plan = {schemaVersion: "CriticalPathV1", startedAt: "2026-10-28T13:30:00+02:00", checkpoints: [
  {id: "CP1", status: "DONE", evidence: {kind: "manual"}},
  {id: "CP2", status: "IN_PROGRESS", checkpointStartedAt: "2026-10-28T14:00:00+02:00", budgetHours: 4, lanes: ["W806"], title: "t", doneWhen: "d", evidence: {kind: "file", path: "DONE.flag"}},
  {id: "CP3", status: "TODO", evidence: {kind: "gitLog", grep: "^release: engine", since: "startedAt"}},
], sideJobs: [{id: "SELECTION", lanes: ["W801"]}]};
write(plan);
const git = () => "";
let result = evaluateCriticalPath({root, now, runningLanes: ["W806", "W801", "W999"], git});
assert.equal(result.current, "CP2");
assert.deepEqual(result.done, ["CP1"]);
const keys = result.alerts.map(alert => alert.key);
assert.ok(keys.includes("cp-overrun:CP2"), "6 h on a 4 h checkpoint alerts");
assert.ok(keys.includes("cp-offpath:W999") && !keys.includes("cp-offpath:W806") && !keys.includes("cp-offpath:W801"), "only off-path lanes alert");
assert.ok(!keys.includes("cp-evidence:CP2"), "no evidence yet");
fs.writeFileSync(path.join(root, "DONE.flag"), "x");
result = evaluateCriticalPath({root, now: Date.parse("2026-10-28T15:00:00+02:00"), git});
assert.deepEqual(result.alerts.map(alert => alert.key), ["cp-evidence:CP2"], "met evidence with a stale status alerts; within budget no overrun");
plan.checkpoints[1].status = "DONE"; write(plan);
result = evaluateCriticalPath({root, now, git});
assert.equal(result.current, "CP3");
assert.ok(result.alerts.some(alert => alert.key === "cp-idle:CP3"), "unstarted current checkpoint alerts");
assert.ok(result.lines[1].startsWith("CURRENT CP3"), "summary names the current checkpoint for session start");

// The work pulse carries the critical-path alerts, and an unreadable plan is itself an alert.
const pulse = runWorkPulse({root, now, processes: [], lastCommitAt: now, criticalPathCheck: () => ({current: "CP3", alerts: [{key: "cp-idle:CP3", severity: "high", message: "m"}]})});
assert.equal(pulse.criticalPath, "CP3");
assert.ok(pulse.alerts.some(alert => alert.key === "cp-idle:CP3"));
fs.writeFileSync(path.join(root, CRITICAL_PATH_FILE), "{}");
assert.ok(runWorkPulse({root, now, processes: [], lastCommitAt: now}).alerts.some(alert => alert.key === "critical-path"));
fs.rmSync(root, {recursive: true, force: true});
console.log("test_critical_path: PASS (plan shape, current checkpoint, overrun, off-path lanes, unrecorded evidence, idle, pulse wiring)");
