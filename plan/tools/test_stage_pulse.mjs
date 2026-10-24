#!/usr/bin/env node
// W727: the stage pulse names a live stage's work faults within one poll after warm-up, from its own outcome signals, not from
// liveness (EP001 P05 2026-10-24 checked in PROGRESSING while 74% of judge calls were rate-limit errors and NARA fetches 403'd).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {liveStage, loadPulseConfig, pulseSnapshot, tailRowsSince, followPulse} from "./stage_pulse.mjs";
import {DIRECTOR_WATCH_EXIT, runDirectorWatch} from "./director_watch.mjs";
import {registerBridge} from "../../build/tools/lib/claude_session_bridge.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w727-")), channel = path.join(root, "channel"), episode = "EP937", runId = `run-v1-${"d".repeat(64)}`;
const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); };
const now = Date.parse("2026-10-24T16:10:00Z"), start = now - 10 * 60_000, iso = ms => new Date(ms).toISOString();
const pipeline = path.join(channel, "build/runtime/pipeline", episode), units = path.join(pipeline, "runs", runId, "checks/units");
const spend = path.join(channel, "build/analytics/llm_spend.jsonl");
const rows = (task, outcome, count, errorClass, at = now - 60_000) => Array.from({length: count}, () => JSON.stringify({at: iso(at), task, episode, outcome, errorClass})).join("\n") + "\n";
const unit = (name, value, at = now - 30_000) => { const file = path.join(units, name); write(file, value); fs.utimesSync(file, at / 1000, at / 1000); };
try {
  const config = loadPulseConfig();
  assert.equal(config.stages.P05.throughputFloors["p05-gemini-judge"].targetOkPerMinute, 150, "W722 judge target");
  write(path.join(pipeline, "current.json"), {runId});
  const timing = path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`);
  write(timing, `${JSON.stringify({event: "started", stage: "P04", runId: "a4", startedAt: iso(start - 60_000)})}\n${JSON.stringify({event: "completed", stage: "P04", runId: "a4"})}\n`);
  assert.equal(liveStage(channel, episode), null, "a finished stage is not live");
  fs.appendFileSync(timing, `${JSON.stringify({event: "started", stage: "P05", runId: "a5", startedAt: iso(start), budgetMs: 3_600_000})}\n`);
  assert.equal(liveStage(channel, episode).stage, "P05");

  // Healthy: judge at target, units completing, nothing deferred.
  write(spend, rows("p05-gemini-judge", "ok", 480, null, now - 60_000) + rows("p06-other", "error", 50, "rate-limit"));
  for (let i = 0; i < 30; i++) unit(`${String(i).padStart(64, "0")}.json`, {status: "COMPLETE", reviewed: {check: {decision: i % 3 ? "REJECT" : "ELIGIBLE_FOR_EDITORIAL_REVIEW"}}});
  let snap = pulseSnapshot({channel, episode, now});
  assert.deepEqual(snap.alerts, [], "a healthy stage raises nothing; other stages' rows are not counted");
  assert.equal(snap.tasks["p05-gemini-judge"].okPerMinute, 160);
  assert.equal(snap.units.completed, 30);

  // The EP001 shape: rate-limit errors, low throughput, deferrals dominated by one 403 host.
  write(spend, rows("p05-gemini-judge", "ok", 100) + rows("p05-gemini-judge", "error", 300, "rate-limit"));
  for (let i = 0; i < 40; i++) unit(`deferred-${String(i).padStart(64, "f")}.json`, {status: "DEFERRED", cause: {code: "TRANSPORT_FAILURE", httpStatus: 403, host: "s3.amazonaws.com"}});
  snap = pulseSnapshot({channel, episode, now});
  const keys = snap.alerts.map(row => row.key).sort();
  assert.deepEqual(keys, ["P05:deferrals", "P05:llm-errors:p05-gemini-judge", "P05:throughput:p05-gemini-judge"]);
  assert.match(snap.alerts.find(row => row.key === "P05:deferrals").message, /dominant cause TRANSPORT_FAILURE\|403\|s3\.amazonaws\.com \(40\)/);
  assert.match(snap.alerts.find(row => row.key.startsWith("P05:llm-errors")).message, /75% errors .*rate-limit/);

  // Pairs replayed from the judgement cache: few judge calls, but the work is fast, so no throughput fault.
  write(spend, rows("p05-gemini-judge", "ok", 5));
  for (let i = 0; i < 300; i++) unit(`c${String(i).padStart(63, "0")}.json`, {status: "COMPLETE", reviewed: {check: {decision: "REJECT"}}});
  assert.ok(!pulseSnapshot({channel, episode, now}).alerts.some(row => row.key.startsWith("P05:throughput")), "cache replay is not a slow judge");
  for (let i = 0; i < 300; i++) fs.rmSync(path.join(units, `c${String(i).padStart(63, "0")}.json`));
  write(spend, rows("p05-gemini-judge", "ok", 100) + rows("p05-gemini-judge", "error", 300, "rate-limit"));

  // W733: few calls in flight and no errors = the judge waits for pairs (demand-limited), not a judge fault.
  write(spend, rows("p05-gemini-judge", "ok", 30));
  const idle = pulseSnapshot({channel, episode, now});
  assert.ok(!idle.alerts.some(row => row.key.startsWith("P05:throughput")), "a demand-limited judge raises no throughput fault");
  assert.equal(idle.tasks["p05-gemini-judge"].demandLimited, true);
  write(spend, rows("p05-gemini-judge", "ok", 100) + rows("p05-gemini-judge", "error", 300, "rate-limit"));
  // Warm-up: throughput and no-progress are not judged before warmupSeconds; error share is (it is a fault at any time).
  const early = pulseSnapshot({channel, episode, now: start + 60_000 + 1000});
  assert.ok(!early.alerts.some(row => /throughput|no-unit-progress/.test(row.key)), "no throughput verdict during warm-up");
  assert.equal(config.stages.P05.warmupSeconds, 420, "W733: P05 warm-up covers its ~5.5 min prep");
  assert.ok(!pulseSnapshot({channel, episode, now: start + 6 * 60_000}).alerts.some(row => /throughput/.test(row.key)), "no P05 throughput verdict at t=6m");

  // No unit completed for noUnitProgressSeconds after warm-up.
  fs.rmSync(units, {recursive: true}); write(spend, rows("p05-gemini-judge", "ok", 480));
  assert.ok(pulseSnapshot({channel, episode, now}).alerts.some(row => row.key === "P05:no-unit-progress"));

  // Bridge: only this attempt's unanswered requests count; an orphan from an earlier caller does not.
  unit("a.json", {status: "COMPLETE", reviewed: {check: {decision: "REJECT"}}});
  const request = name => path.join(channel, "build/runtime/claude_bridge/requests", name);
  write(request("old.json"), "{}"); fs.utimesSync(request("old.json"), (start - 3_600_000) / 1000, (start - 3_600_000) / 1000);
  assert.ok(!pulseSnapshot({channel, episode, now}).alerts.some(row => row.key === "P05:bridge-wait"), "orphan requests are ignored");
  write(request("new.json"), "{}"); fs.utimesSync(request("new.json"), (now - 180_000) / 1000, (now - 180_000) / 1000);
  assert.ok(pulseSnapshot({channel, episode, now}).alerts.some(row => row.key === "P05:bridge-wait"), "a request waiting past bridgeWaitSeconds alerts");

  // Over budget.
  assert.ok(pulseSnapshot({channel, episode, now: start + 3_600_000 + 60_000}).alerts.some(row => row.key === "P05:over-budget"));

  // The tail reader stops at the window start and honours the upper bound.
  write(spend, rows("t", "ok", 3, null, now - 600_000) + rows("t", "ok", 2, null, now - 10_000) + rows("t", "ok", 1, null, now + 60_000));
  assert.equal(tailRowsSince(spend, now - 60_000, {until: now, chunk: 64}).length, 2);

  // Follow mode: ALERT once per fault, CLEAR when it goes, STAGE on change.
  const lines = [];
  await followPulse({channel, episode, polls: 1, log: line => lines.push(line)});
  assert.ok(lines[0].startsWith("STAGE ") && lines.some(line => line.startsWith("PULSE ")));

  // director_watch returns DEGRADED on a new pulse fault and keeps waiting on an acknowledged one.
  registerBridge(channel, {minutes: 15});
  fs.rmSync(path.join(channel, "build/runtime/claude_bridge/requests"), {recursive: true});
  fs.mkdirSync(path.join(pipeline, "runs", runId, "stages/P05/attempts/a5"), {recursive: true});
  const fault = () => ({alerts: [{key: "P05:throughput:p05-gemini-judge", message: "12 ok/min < 75"}]}), out = [];
  const engine = path.join(root, "engine");
  assert.equal(await runDirectorWatch({channel, engine, episode, readOnly: true, pulse: fault, maxSeconds: 1, pollSeconds: 1, log: line => out.push(line)}), DIRECTOR_WATCH_EXIT.DEGRADED);
  assert.match(out.at(-1), /^DEGRADED .*P05:throughput/);
  assert.equal(await runDirectorWatch({channel, engine, episode, readOnly: true, pulse: fault, ackPulse: ["P05:throughput:p05-gemini-judge"], maxSeconds: 1, pollSeconds: 1, log: () => {}}), DIRECTOR_WATCH_EXIT.HEARTBEAT);
  console.log("test_stage_pulse: PASS");
} finally { fs.rmSync(root, {recursive: true, force: true}); }
