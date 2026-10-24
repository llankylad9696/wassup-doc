#!/usr/bin/env node
// W584: the director watch returns within five minutes, and at once on a BLOCKED stage, a STALLED stage, an idle pipeline or
// a pending Claude bridge request, for any stage P00-P13 (EP001 P05 sat BLOCKED 02:49-08:29 2026-10-15 unseen).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {BRIDGE_CALLER_WAIT_MS, DIRECTOR_WATCH_EXIT, DIRECTOR_WATCH_MAX_SECONDS, directorSnapshot, runDirectorWatch, submitWrittenAnswers} from "./director_watch.mjs";
import {bridgeRegistration, registerBridge} from "../../build/tools/lib/claude_session_bridge.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w584-")), channel = path.join(root, "channel"), engine = path.join(root, "engine");
const episode = "EP938", runId = `run-v1-${"c".repeat(64)}`, pipeline = path.join(channel, "build/runtime/pipeline", episode);
const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); };
const attempt = (stage, id, result) => { const dir = path.join(pipeline, "runs", runId, "stages", stage, "attempts", id); fs.mkdirSync(dir, {recursive: true}); if (result) write(path.join(dir, "result.json"), result); };
const snap = (extra = {}) => directorSnapshot({channel, engine, episode, ...extra});
try {
  assert.equal(DIRECTOR_WATCH_MAX_SECONDS, 300, "the user's rule is a check at five minutes");
  assert.equal(snap().verdict, "ALERT", "a missing run pointer alerts");
  write(path.join(pipeline, "current.json"), {runId});
  assert.match(snap().line, /bridge registration expired/, "a lapsed bridge registration alerts (nobody would answer requests)");
  registerBridge(channel, {minutes: 15});
  attempt("P04", "p04-a", {status: "COMPLETE"});
  attempt("P05", "p05-a");
  assert.equal(snap().verdict, "OK", "a live stage with no problem is OK");
  write(path.join(channel, "build/runtime/stage_checkins", episode, "P05.jsonl"), `${JSON.stringify({runId: "p05-a", checkin: 2, verdict: "STALLED"})}\n`);
  assert.match(snap().line, /P05 STALLED/, "a stalled live stage alerts");
  fs.rmSync(path.join(channel, "build/runtime/stage_checkins"), {recursive: true});
  write(path.join(channel, "build/runtime/claude_bridge/requests/r1.json"), "{}");
  assert.equal(snap().verdict, "BRIDGE", "a pending bridge request returns to the director");
  assert.equal(snap({bridgeGraceMs: 180_000}).verdict, "OK", "a fresh request inside the grace is left to the answering agent");
  // An orphan (older than the bridge caller's wait) is not pending; the engine default and the director bound agree.
  const orphanFile = path.join(channel, "build/runtime/claude_bridge/requests/r1.json"), old = (Date.now() - BRIDGE_CALLER_WAIT_MS - 60_000) / 1000;
  fs.utimesSync(orphanFile, old, old); assert.equal(snap().verdict, "OK", "an orphaned request does not return BRIDGE");
  assert.equal(fs.readFileSync(new URL("../../build/tools/lib/claude_session_bridge.mjs", import.meta.url), "utf8").includes("waitMs = 20 * 60_000"), true, "bridge caller wait matches BRIDGE_CALLER_WAIT_MS");
  fs.utimesSync(orphanFile, Date.now() / 1000, Date.now() / 1000);
  assert.equal(snap({bridgeGraceMs: 180_000, now: Date.now() + 200_000}).verdict, "BRIDGE", "a request older than the grace returns to the director");
  write(path.join(channel, "build/runtime/claude_bridge/answers/r1.txt"), "answer");
  assert.equal(snap().verdict, "BRIDGE", "a written but unsubmitted answer still leaves the request pending (EP001 P03 2026-10-16)");
  // The running watch submits written answers itself; only the submitted response closes the request.
  const reqId = "a".repeat(32), jsonId = "b".repeat(32);
  fs.rmSync(path.join(channel, "build/runtime/claude_bridge"), {recursive: true}); registerBridge(channel, {minutes: 15});
  write(path.join(channel, `build/runtime/claude_bridge/requests/${reqId}.json`), {requestId: reqId, requestHash: "h", model: "claude-opus-5-5"});
  write(path.join(channel, `build/runtime/claude_bridge/requests/${jsonId}.json`), {requestId: jsonId, requestHash: "h", model: "claude-opus-5-5", jsonMode: true});
  write(path.join(channel, `build/runtime/claude_bridge/answers/${reqId}.txt`), "answer");
  write(path.join(channel, `build/runtime/claude_bridge/answers/${jsonId}.txt`), "not json");
  assert.deepEqual(submitWrittenAnswers(channel), {submitted: [reqId], invalid: [jsonId]}, "valid answers submit; an unparsable JSON answer stays pending");
  assert.ok(fs.existsSync(path.join(channel, `build/runtime/claude_bridge/responses/${reqId}.json`)));
  assert.equal(snap().verdict, "BRIDGE", "the invalid JSON answer returns to the director");
  // EP001 2026-10-23: a subagent's trailing "</content>" artifact is stripped, so the answer submits instead of sitting pending.
  write(path.join(channel, `build/runtime/claude_bridge/answers/${jsonId}.txt`), "{\"ok\":true}\n</content>\n");
  assert.deepEqual(submitWrittenAnswers(channel), {submitted: [jsonId], invalid: []});
  assert.equal(JSON.parse(JSON.parse(fs.readFileSync(path.join(channel, `build/runtime/claude_bridge/responses/${jsonId}.json`), "utf8")).text).ok, true);
  assert.equal(snap().verdict, "OK", "a submitted response is not pending");
  write(path.join(pipeline, "runs", runId, "stages", "P05", "attempts", "p05-a", "result.json"), {status: "DEFERRED", error: {code: "PAUSE_CHECKPOINT", action: "DEFER", message: "STAGE_PAUSED: switch account"}});
  assert.equal(snap({idleMs: 0, now: Date.now() + 1000}).verdict, "PAUSED", "a checkpointed pause is a state line, even past the idle threshold");
  assert.match(snap().line, /P05 PAUSED/);
  write(path.join(pipeline, "runs", runId, "stages", "P05", "attempts", "p05-a", "result.json"), {status: "BLOCKED", error: {code: "TECHNICAL_REJECT", retryable: false, message: "fixture"}});
  const blocked = snap();
  assert.equal(blocked.verdict, "ALERT", "a BLOCKED stage alerts at once");
  assert.match(blocked.line, /P05 BLOCKED TECHNICAL_REJECT retryable=false/);
  assert.equal(snap({ack: "p05-a"}).verdict, "OK", "an acknowledged attempt is silent while its fix ships");
  attempt("P09", "p09-a", {status: "FAILED", error: {code: "SCHEMA_MISMATCH"}});
  assert.match(snap({ack: "p05-a"}).line, /P09 FAILED/, "any other stage alerts too; the ack covers one attempt only");
  fs.rmSync(path.join(pipeline, "runs", runId, "stages", "P09"), {recursive: true});
  assert.match(snap({ack: "p05-a", idleMs: 0, now: Date.now() + 1000}).line, /^pipeline IDLE/, "with the ack, an idle pipeline still alerts");
  write(path.join(channel, "build/runtime/autopilot_watch.stdout.log"), "restarted");
  assert.equal(snap({ack: "p05-a", idleMs: 60_000}).verdict, "OK", "a just-restarted autopilot is not idle");
  assert.match(snap({ack: "p05-a", idleMs: 60_000, now: Date.now() + 120_000}).line, /^pipeline IDLE/, "but no activity for the idle window is");
  write(path.join(engine, ".tmp/ship_release.active"), "1");
  assert.equal(snap({ack: "p05-a", idleMs: 0, now: Date.now() + 1000}).verdict, "OK", "a running ship is not idleness");
  fs.rmSync(path.join(engine, ".tmp/ship_release.active"));
  write(path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`), `${JSON.stringify({event: "started", stage: "P06", runId: "p06-live", startedAt: new Date().toISOString()})}\n`);
  assert.match(snap({ack: "p05-a"}).line, /live=P06/, "a stage that has started but not yet written its attempt directory is live");
  attempt("P06", "p06-live", {status: "COMPLETE"});
  assert.doesNotMatch(snap({ack: "p05-a"}).line, /live=P06/, "a finished stage is no longer live");
  attempt("P13", "p13-a", {status: "COMPLETE"});
  assert.equal(snap().verdict, "DONE");
  fs.rmSync(path.join(channel, "build/runtime/claude_bridge/registration.json"));
  const lines = [], code = await runDirectorWatch({channel, engine, episode, maxSeconds: 9999, log: line => lines.push(line)});
  assert.ok(bridgeRegistration(channel), "the running director watch renews the bridge registration");
  assert.equal(code, DIRECTOR_WATCH_EXIT.DONE);
  assert.match(lines[0], /^DONE /);
} finally { fs.rmSync(root, {recursive: true, force: true}); }
console.log("test_director_watch: PASS");
