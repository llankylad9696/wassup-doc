#!/usr/bin/env node
// Work pulse (user 2026-10-26): stall, budget overrun, suite loop, environment failures, occupancy, long jobs and director idleness.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {WORK_PULSE_POLICY, newAlerts, runWorkPulse} from "./work_pulse.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "work-pulse-"));
const now = Date.parse("2026-10-26T12:00:00Z"), minute = 60000;
const order = (id, kind, extra = {}) => {
  const dir = path.join(root, "plan", "orders", id); fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, `${id}.md`), `# ${id}\nKind: ${kind}\nSTART FROM: HEAD (${extra.startFrom || "now"})\n`);
  if (extra.log !== undefined) {
    const log = path.join(dir, "lane.log"); fs.writeFileSync(log, extra.log);
    const at = new Date(now - (extra.silentMin || 0) * minute); fs.utimesSync(log, at, at);
  }
  for (const name of extra.markers || []) fs.writeFileSync(path.join(dir, name), "x");
};
const proc = (id, startedMinAgo) => ({pid: 1000 + startedMinAgo, createdAt: now - startedMinAgo * minute, cmd: `"bash.exe" /tmp/lane.Ab12Cd.sh plan/orders/${id}/${id}.md plan/orders/${id}/report.md plan/orders/${id}/lane.log`});
try {
  order("W1", "implementation", {log: "[lane] Codex account: b\nworking\n" + "\"C:\\\\WINDOWS\\\\powershell.exe\" -Command 'npm.cmd run test:affected -- --base HEAD' in C:\\wt\n" +
    "+- `npm run test:affected -- --base HEAD` — running; outcome recorded here.\n".repeat(15), silentMin: 2});
  order("W2", "implementation", {log: "[lane] Codex account: b\n", silentMin: 35});
  order("W3", "facts", {log: "[lane] Codex account: c\n", silentMin: 1});
  order("W4", "implementation", {log: "[lane] Codex account: c\n" + "npm.cmd run test:affected -- --base HEAD\n".repeat(9), silentMin: 1});
  order("W5", "implementation", {log: "[lane] Codex account: c\n" + "Error: getaddrinfo ENOTFOUND fonts.googleapis.com\n".repeat(20), silentMin: 1});
  order("W11", "implementation", {log: "[lane] Codex account: b\n" + "+  catch (error) { if (!new Set([\"EPERM\", \"EACCES\"]).has(error.code)) throw error; }\n".repeat(20), silentMin: 1});
  order("W6", "implementation", {log: "[lane] Codex quota exhausted; waiting until 2026-10-26 23:30 to resume on Codex (wait 1)\n", silentMin: 40});
  order("W7", "implementation", {startFrom: "after W1"});
  order("W8", "implementation", {markers: ["COLLECTED"]});
  const processes = [proc("W1", 30), {...proc("W1", 29), pid: 999}, proc("W2", 60), proc("W3", 150), proc("W4", 60), proc("W5", 60), proc("W6", 60), proc("W11", 60),
    {pid: 77, createdAt: now - 120 * minute, cmd: "node build/tools/affected_tests.mjs --base 1a2b3c4d"}];
  const report = runWorkPulse({root, now, processes, lastCommitAt: now - 10 * minute});
  const keys = report.alerts.map(alert => alert.key);
  assert.ok(!keys.some(key => key.endsWith(":W1")), "a healthy lane raises nothing");
  assert.equal(report.lanes.filter(lane => lane.id === "W1").length, 1, "a lane with two matching processes is reported once");
  assert.ok(keys.includes("stall:W2"), "35 silent minutes is a stall");
  fs.writeFileSync(path.join(root, "plan", "orders", "W2", "PAUSED.md"), "paused for W789 machine budget\n");
  const pausedAt = new Date(now); fs.utimesSync(path.join(root, "plan", "orders", "W2", "PAUSED.md"), pausedAt, pausedAt);
  const paused = runWorkPulse({root, now, processes, lastCommitAt: now - 10 * minute});
  assert.ok(!paused.alerts.some(alert => alert.key === "stall:W2"), "a director-paused lane is not a stall");
  assert.match(paused.lanes.find(lane => lane.id === "W2").pausedBy, /^paused for W789/, "the pause reason is reported");
  fs.rmSync(path.join(root, "plan", "orders", "W2", "PAUSED.md"));
  assert.ok(!keys.includes("stall:W6"), "a declared Codex quota wait in the future is not a stall");
  assert.ok(keys.includes("overrun:W3"), "a facts lane past its 120 min budget is an overrun");
  assert.ok(keys.includes("loop:W4"), "nine affected-suite runs is a non-converging loop");
  assert.ok(keys.includes("env:W5"), "repeated network failures mark results as environmental");
  assert.ok(!keys.includes("env:W11"), "error codes quoted in a diff line are not environment failures");
  assert.ok(keys.includes("job:77"), "a 120 min director suite run is reported");
  assert.deepEqual(report.undispatched.map(row => row.id), ["W7"], "a recent undispatched order is listed; a collected one is not");
  assert.ok(!keys.some(key => key.startsWith("occupancy:")), "no occupancy alert when all six lane slots are busy");
  assert.equal(report.undispatched.find(row => row.id === "W7").startFrom, "HEAD (after W1)", "the dependency text is shown so the director can judge it");
  assert.ok(!keys.includes("idle"), "work in flight is not idle");

  const idle = runWorkPulse({root, now, processes: [], lastCommitAt: now - 50 * minute});
  assert.ok(idle.alerts.some(alert => alert.key === "idle"), "no lane, no job and no commit for 50 min is idle");
  assert.ok(idle.alerts.some(alert => alert.key === "occupancy:W7"), "free lane capacity with a waiting order is an occupancy alert");
  // An order declared "after <running lane> ... collected" is held, not idle capacity; a stuck dependency still alerts.
  order("W10", "implementation", {startFrom: "after W2 and W8 are collected"});
  const partial = runWorkPulse({root, now, processes: [proc("W2", 20)], lastCommitAt: now - 10 * minute});
  assert.deepEqual(partial.undispatched.find(row => row.id === "W10").heldBy, ["W2"], "a collected dependency (W8) no longer holds; a running one (W2) does");
  assert.ok(partial.alerts.some(alert => alert.key === "occupancy:W7"), "W7 waits on W1, which is neither running nor collected: still an alert");
  assert.ok(!partial.alerts.some(alert => /W10/.test(alert.key)), "an order held by a running lane raises no occupancy alert");
  fs.rmSync(path.join(root, "plan", "orders", "W10"), {recursive: true});
  // A director hold marker suppresses the occupancy alert for 6 h, then the order alerts again.
  order("W12", "implementation", {});
  fs.writeFileSync(path.join(root, "plan", "orders", "W12", "HELD.md"), "machine capacity: wait for <=1 suite\n");
  const atNow = new Date(now); fs.utimesSync(path.join(root, "plan", "orders", "W12", "HELD.md"), atNow, atNow);
  const heldNow = runWorkPulse({root, now, processes: [proc("W2", 20)], lastCommitAt: now - 10 * minute});
  assert.match(heldNow.undispatched.find(row => row.id === "W12").heldBy[0], /^director-hold: machine capacity/, "the hold reason is shown");
  assert.ok(!heldNow.alerts.some(alert => /W12/.test(alert.key)), "a fresh director hold raises no occupancy alert");
  const stale = new Date(now - 7 * 3_600_000); fs.utimesSync(path.join(root, "plan", "orders", "W12", "HELD.md"), stale, stale);
  assert.ok(runWorkPulse({root, now, processes: [proc("W2", 20)], lastCommitAt: now - 10 * minute}).alerts.some(alert => /W12/.test(alert.key)), "a hold older than 6 h alerts again");
  fs.rmSync(path.join(root, "plan", "orders", "W12"), {recursive: true});

  // Blocker ledger: absent fails closed; every named blocker needs an owner; a collected facts report must be transcribed.
  assert.ok(keys.includes("blockers-ledger"), "a missing blocker ledger is an alert, never a silent pass");
  order("W9", "facts", {markers: ["COLLECTED", "facts.md"]});
  const jobProcs = [{pid: 88, createdAt: now - 100 * minute, cmd: "\"C:\\Program Files\\nodejs\\node.exe\" C:/Users/x/AppData/Local/Temp/claude/s/scratchpad/purge_dry.mjs --apply"},
    {pid: 89, createdAt: now - 300 * minute, cmd: "\"C:\\Program Files\\nodejs\\node.exe\" plan/tools/work_pulse.mjs --watch"},
    {pid: 90, createdAt: now - 1800 * minute, cmd: "\"C:\\Program Files\\nodejs\\node.exe\" build/tools/autopilot.mjs --watch"},
    {pid: 91, createdAt: now - 300 * minute, cmd: "\"C:\\Program Files\\nodejs\\node.exe\" plan/tools/claude_bridge.mjs watch --interval 30 --max-minutes 300"}];
  const writeLedger = blockers => fs.writeFileSync(path.join(root, "plan", "blockers.json"), JSON.stringify({schemaVersion: "BuildBlockersV1", blockers}));
  writeLedger([{id: "B1", source: "W1 facts.md#E1", summary: "provider needs a live run", status: "open"},
    {id: "B2", source: "W1 facts.md#S1", status: "ordered", order: "W8"},
    {id: "B3", source: "W1 facts.md#R1", status: "waiting"},
    {id: "B4", source: "W1 facts.md#G1", status: "done"},
    {id: "B5", source: "W1 facts.md#X", status: "running", job: "purge_dry.mjs"},
    {id: "B6", source: "W1 facts.md#Y", status: "ordered", order: "W7"}]);
  const ledgered = runWorkPulse({root, now, processes: [...processes, ...jobProcs], lastCommitAt: now - 10 * minute});
  const lkeys = ledgered.alerts.map(alert => alert.key);
  assert.ok(lkeys.includes("blocker:B1"), "an open blocker with no owner is an alert");
  assert.ok(lkeys.includes("blocker:B2"), "a blocker whose order was collected must be closed or re-opened");
  assert.ok(lkeys.includes("blocker:B3"), "a wait must say what it waits on");
  assert.ok(!lkeys.includes("blocker:B4") && !lkeys.includes("blocker:B5") && !lkeys.includes("blocker:B6"), "done, a matching running job, and a live order are owned");
  assert.ok(lkeys.includes("facts-unledgered:W9"), "a collected facts report with no ledger rows is an alert");
  assert.ok(lkeys.includes("job:88") && !lkeys.includes("job:89") && !lkeys.includes("job:90") && !lkeys.includes("job:91"), "a 100 min scratch job is a long job; the pulse's own watcher and the autopilot supervisor are not");
  // A running ledger row with a declared budget owns its long job until the budget passes.
  writeLedger([{id: "B7", source: "director", status: "running", job: "purge_dry.mjs", budgetMin: 300}]);
  assert.ok(!runWorkPulse({root, now, processes: jobProcs, lastCommitAt: now - 10 * minute}).alerts.some(alert => alert.key === "job:88"), "a job within its declared ledger budget raises nothing");
  writeLedger([{id: "B7", source: "director", status: "running", job: "purge_dry.mjs", budgetMin: 60}]);
  assert.ok(runWorkPulse({root, now, processes: jobProcs, lastCommitAt: now - 10 * minute}).alerts.some(alert => alert.key === "job:88" && /declared 60 min/.test(alert.message)), "a job past its declared budget alerts and names it");
  writeLedger([{id: "B4", source: "W9 facts.md (named none)", status: "done"}]);
  assert.ok(!runWorkPulse({root, now, processes, lastCommitAt: now - 10 * minute}).alerts.some(alert => alert.key.startsWith("facts-unledgered") || alert.key.startsWith("blocker")),
    "a transcribed facts report and owned blockers raise nothing");

  const ack = path.join(root, "ack.json");
  assert.equal(newAlerts(report, ack, {now}).length, report.alerts.length, "first sight raises every alert");
  assert.equal(newAlerts(report, ack, {now: now + 10 * minute}).length, 0, "the same alerts are not repeated within the re-alert window");
  assert.equal(newAlerts(report, ack, {now: now + (WORK_PULSE_POLICY.realertMinutes + 1) * minute}).length, report.alerts.length, "unresolved alerts are raised again after the window");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
console.log("test_work_pulse: PASS (stall, quota wait, overrun, suite loop, environment failures, long job, occupancy, idle, blocker ledger, unledgered facts, re-alert)");
