#!/usr/bin/env node
// W575: every P stage is checked at five minutes and every five minutes after; a measurably idle stage (no CPU, no output,
// no pending Claude bridge request) across consecutive check-ins is stopped as STAGE_STALLED, and every check-in is recorded.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {STAGE_CHECKIN_INTERVAL_MS, STALL_STOP_CHECKINS, stageCheckinFile, stageCheckinVerdict, startStageCheckin} from "./lib/stage_checkin.mjs";

assert.equal(STAGE_CHECKIN_INTERVAL_MS, 5 * 60_000, "the user's rule is a check at five minutes");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 5000, outputDeltaBytes: 0, bridgePending: 0}), "PROGRESSING");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 0, outputDeltaBytes: 10, bridgePending: 0}), "PROGRESSING");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 100, outputDeltaBytes: 0, bridgePending: 3}), "WAITING_BRIDGE");
assert.equal(stageCheckinVerdict({cpuDeltaMs: 100, outputDeltaBytes: 0, bridgePending: 0}), "STALLED");
assert.equal(stageCheckinVerdict({cpuDeltaMs: null, outputDeltaBytes: 0, bridgePending: 0}), "UNOBSERVED", "unmeasured CPU never stops a stage");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w575-checkin-"));
try {
  let cpu = 0, output = 0, pending = 0, clock = 0, stopped = null;
  const lines = [];
  const checkin = startStageCheckin({root, episode: "EP001", stage: "P05", runId: "run-1", intervalMs: 3_600_000,
    readCpuMs: () => cpu, readOutputBytes: () => output, readBridgePending: () => pending, onStalled: record => { stopped = record; },
    now: () => clock, log: line => lines.push(line)});
  clock += 300_000; cpu += 60_000;
  assert.equal(checkin.check().verdict, "PROGRESSING");
  clock += 300_000; pending = 2;
  assert.equal(checkin.check().verdict, "WAITING_BRIDGE", "waiting on the director is not a stall");
  pending = 0; clock += 300_000;
  const first = checkin.check();
  assert.equal(first.verdict, "STALLED"); assert.equal(first.action, "CONTINUE"); assert.equal(stopped, null, "one idle check-in only reports");
  clock += 300_000; output += 1;
  assert.equal(checkin.check().verdict, "PROGRESSING", "any progress resets the stall count");
  for (let i = 0; i < STALL_STOP_CHECKINS; i++) { clock += 300_000; checkin.check(); }
  assert.equal(stopped?.action, "STOP", "consecutive idle check-ins stop the stage");
  assert.equal(stopped.consecutiveStalled, STALL_STOP_CHECKINS);
  assert.equal(checkin.check(), null, "a stopped check-in does nothing more");
  const rows = fs.readFileSync(stageCheckinFile(root, "EP001", "P05"), "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 4 + STALL_STOP_CHECKINS, "every check-in is recorded");
  assert.ok(rows.every(row => row.kind === "StageCheckinV1" && row.runId === "run-1"));
  assert.match(lines.at(-1), /^STAGE_CHECKIN P05 t=\d+m STALLED .* action=STOP STAGE_STALLED$/);
} finally { fs.rmSync(root, {recursive: true, force: true}); }

const runner = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "stage_runner.mjs"), "utf8");
assert.match(runner, /const stageCheckin=isPStage\?startStageCheckin\(/, "stage_runner checks every P stage");
assert.match(runner, /STAGE_STALLED: no CPU, output or Claude bridge request/, "a stall stop is a typed failure");
console.log("test_stage_checkin: PASS");
