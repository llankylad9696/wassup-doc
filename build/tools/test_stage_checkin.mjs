#!/usr/bin/env node
// W575: every P stage is checked at five minutes and every five minutes after; a measurably idle stage (no CPU, no output,
// no pending Claude bridge request, no recorded long timer) across consecutive check-ins is stopped as STAGE_STALLED, and
// every check-in is recorded. W577: a stage idle on a long timer it recorded is WAITING_TIMER, never stopped for it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {STAGE_CHECKIN_INTERVAL_MS, STALL_STOP_CHECKINS, pendingLongTimerUntil, stageCheckinFile, stageCheckinVerdict, startStageCheckin} from "./lib/stage_checkin.mjs";

assert.equal(STAGE_CHECKIN_INTERVAL_MS, 5 * 60_000, "the user's rule is a check at five minutes");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 5000, outputDeltaBytes: 0, bridgePending: 0}), "PROGRESSING");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 0, outputDeltaBytes: 10, bridgePending: 0}), "PROGRESSING");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 100, outputDeltaBytes: 0, bridgePending: 3}), "WAITING_BRIDGE");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 100, outputDeltaBytes: 0, bridgePending: 0, timerPending: true}), "WAITING_TIMER", "a recorded long timer is a wait, not a stall");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 100, outputDeltaBytes: 0, bridgePending: 0}), "STALLED");
assert.equal(stageCheckinVerdict({cpuDeltaMs: null, outputDeltaBytes: 0, bridgePending: 0}), "UNOBSERVED", "unmeasured CPU never stops a stage");

{
  let cpu = null; const late = startStageCheckin({root: fs.mkdtempSync(path.join(os.tmpdir(), "w575-late-")), episode: "EP001", stage: "P06", runId: "late", intervalMs: 3_600_000,
    readCpuMs: () => cpu, readOutputBytes: () => 0, readBridgePending: () => 0, readTimerUntil: () => null, now: () => 0, log: () => {}});
  cpu = 9_000; const row = late.check(); late.stop();
  assert.equal(row.cpuDeltaMs, 9_000, "a first CPU sample that lands after start counts from zero");
  assert.equal(row.verdict, "PROGRESSING");
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), "w575-checkin-"));
try {
  let cpu = 0, output = 0, pending = 0, clock = 0, stopped = null, timerUntil = null;
  const lines = [];
  const checkin = startStageCheckin({root, episode: "EP001", stage: "P05", runId: "run-1", intervalMs: 3_600_000,
    readCpuMs: () => cpu, readOutputBytes: () => output, readBridgePending: () => pending, readTimerUntil: () => timerUntil,
    onStalled: record => { stopped = record; }, now: () => clock, log: line => lines.push(line)});
  clock += 300_000; cpu += 60_000;
  assert.equal(checkin.check().verdict, "PROGRESSING");
  clock += 300_000; pending = 2;
  assert.equal(checkin.check().verdict, "WAITING_BRIDGE", "waiting on the director is not a stall");
  pending = 0; clock += 300_000; timerUntil = clock + 60_000;
  assert.equal(checkin.check().verdict, "WAITING_TIMER");
  clock += 300_000;
  const first = checkin.check();
  assert.equal(first.verdict, "STALLED", "a fired timer no longer explains idleness");
  assert.equal(first.action, "CONTINUE"); assert.equal(stopped, null, "one idle check-in only reports");
  clock += 300_000; output += 1;
  assert.equal(checkin.check().verdict, "PROGRESSING", "any progress resets the stall count");
  for (let i = 0; i < STALL_STOP_CHECKINS; i++) { clock += 300_000; checkin.check(); }
  assert.equal(stopped?.action, "STOP", "consecutive idle check-ins stop the stage");
  assert.equal(stopped.consecutiveStalled, STALL_STOP_CHECKINS);
  assert.equal(checkin.check(), null, "a stopped check-in does nothing more");
  const rows = fs.readFileSync(stageCheckinFile(root, "EP001", "P05"), "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 5 + STALL_STOP_CHECKINS, "every check-in is recorded");
  assert.ok(rows.every(row => row.kind === "StageCheckinV1" && row.runId === "run-1"));
  assert.match(lines.at(-1), /^STAGE_CHECKIN P05 t=\d+m STALLED .* action=STOP STAGE_STALLED$/);
  const timers = path.join(root, "build/runtime/stage_checkins/EP001/P04.timers.jsonl");
  fs.writeFileSync(timers, [JSON.stringify({at: "2026-10-14T20:00:00.000Z", firesAt: "2026-10-14T20:10:00.000Z"}), "not json",
    JSON.stringify({at: "2026-10-14T19:00:00.000Z", firesAt: "2026-10-14T23:00:00.000Z"})].join("\n"));
  assert.equal(pendingLongTimerUntil(root, "EP001", "P04", Date.parse("2026-10-14T19:30:00.000Z")), Date.parse("2026-10-14T20:10:00.000Z"), "only this run's timers count");
  assert.equal(pendingLongTimerUntil(root, "EP001", "P06", 0), null, "no record means no pending timer");
} finally { fs.rmSync(root, {recursive: true, force: true}); }

const runner = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "stage_runner.mjs"), "utf8");
assert.match(runner, /const stageCheckin=isPStage\?startStageCheckin\(/, "stage_runner checks every P stage");
assert.match(runner, /STAGE_STALLED: no CPU, output or Claude bridge request/, "a stall stop is a typed failure");
assert.match(runner, /`--import=\$\{longTimerAudit\}`/, "every P stage child loads the long-timer audit");
console.log("test_stage_checkin: PASS");
