#!/usr/bin/env node
// W584 (user 2026-10-15, after EP001 P05 sat BLOCKED from 02:49 to 08:29 unseen: "how can I know that I can reliably leave
// you working"). The only way the director waits on episode production. Stage-agnostic; it returns (exits) at the first of
//   ALERT      any stage's newest attempt ended non-COMPLETE with no newer live attempt, a live stage's last check-in is
//              STALLED, or the pipeline is idle (no live stage, no ship, newest result older than --idle-seconds) before P13;
//   BRIDGE     Claude bridge requests wait for an answer;
//   DONE       P13 COMPLETE;
//   HEARTBEAT  --max-seconds elapsed (at most 300: the user's five-minute check-in), with a one-line state summary.
// --ack <attemptId> silences one known terminal attempt while its fix ships; any newer attempt alerts again.
//   DEGRADED   W727: the live stage's pulse (plan/tools/stage_pulse.mjs) shows a fault: LLM error share, throughput floor, deferrals.
// Exit codes: 0 HEARTBEAT, 10 BRIDGE, 20 ALERT, 30 DONE, 40 DEGRADED, 2 usage. Output is one line beginning with the verdict.
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {pulseSnapshot} from "./stage_pulse.mjs";
import {bridgeDirectory, bridgeRegistration, pendingBridgeRequests, registerBridge, submitBridgeResponse} from "../../build/tools/lib/claude_session_bridge.mjs";

export const DIRECTOR_WATCH_MAX_SECONDS = 300;
// W587: the director is what answers Claude bridge requests, so the director watch renews the bridge registration on every
// poll. EP001 2026-10-15: the registration lapsed at 09:24 when the separate bridge watcher was stopped, and 348 P05 pairs
// deferred as claude-desktop-unavailable unseen. A lapsed registration is an ALERT.
export const BRIDGE_REGISTRATION_MINUTES = 15;
// The longest a bridge caller waits for an answer (completeViaBridge waitMs default; no caller overrides it).
export const BRIDGE_CALLER_WAIT_MS = 20 * 60_000;
export const DIRECTOR_WATCH_EXIT = Object.freeze({HEARTBEAT: 0, PAUSED: 0, BRIDGE: 10, ALERT: 20, DONE: 30, DEGRADED: 40});
const STAGES = Array.from({length: 14}, (_, i) => `P${String(i).padStart(2, "0")}`);
const LIVE_ATTEMPT_MAX_MS = 6 * 3600_000;
const read = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
const tail = (file, bytes) => { try { const fd = fs.openSync(file, "r"), size = fs.fstatSync(fd).size, start = Math.max(0, size - bytes), buffer = Buffer.alloc(size - start); fs.readSync(fd, buffer, 0, buffer.length, start); fs.closeSync(fd); return buffer.toString("utf8"); } catch { return ""; } };

// EP001 2026-10-16: five P03 answers were written but never submitted; the watch counted answer files as closed, so it showed
// bridgePending=0 while P03 waited, timed out and paused twice. Only a submitted response closes a request, and the watch submits
// every written answer on each poll (a JSON-mode answer that does not parse stays pending, so it returns as BRIDGE).
export function submitWrittenAnswers(root, {sessionId = "desktop-subagent", log = () => {}} = {}) {
  const submitted = [], invalid = [];
  for (const request of pendingBridgeRequests(root)) {
    const answerFile = path.join(bridgeDirectory(root), "answers", `${request.requestId}.txt`);
    if (!fs.existsSync(answerFile)) continue;
    // EP001 2026-10-23: four Haiku answers ended with a stray "</content>" (a subagent tool-call artifact) and sat INVALID_JSON
    // for three hours. That trailing tag is never part of an answer, so it is removed before validation and submission.
    const text = fs.readFileSync(answerFile, "utf8").replace(/\s*<\/content>\s*$/, "\n");
    if (request.jsonMode) { try { JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")); } catch { invalid.push(request.requestId); log(`INVALID_JSON ${request.requestId}`); continue; } }
    try { submitBridgeResponse(root, request.requestId, text, {sessionId}); submitted.push(request.requestId); log(`submitted ${request.requestId}`); }
    catch (error) { invalid.push(request.requestId); log(`SUBMIT_FAILED ${request.requestId} ${error.code || error.message}`); }
  }
  return {submitted, invalid};
}

/** One read of the episode's pipeline: verdict ALERT | BRIDGE | DONE | OK and a one-line state summary. */
export function directorSnapshot({channel, engine, episode, ack = null, idleMs = 600_000, bridgeGraceMs = 0, now = Date.now()}) {
  const pipeline = path.join(channel, "build/runtime/pipeline", episode);
  const pointer = read(path.join(pipeline, "current.json"));
  if (!pointer?.runId) return {verdict: "ALERT", line: `no current run pointer for ${episode}`};
  const attempts = [];
  for (const stage of STAGES) {
    const dir = path.join(pipeline, "runs", pointer.runId, "stages", stage, "attempts");
    for (const id of list(dir)) {
      const resultFile = path.join(dir, id, "result.json"), result = read(resultFile);
      attempts.push({stage, id, started: mtime(path.join(dir, id)), ended: result ? mtime(resultFile) : null, status: result?.status || "RUNNING", error: result?.error || null});
    }
  }
  // A running stage writes its attempt directory only when it ends; its start is the stage timing journal "started" event.
  const timing = path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`);
  for (const line of tail(timing, 512 * 1024).split("\n")) {
    let event = null; try { event = JSON.parse(line); } catch { continue; }
    if (event?.event !== "started" || !STAGES.includes(event.stage) || !event.runId || attempts.some(row => row.id === event.runId)) continue;
    const started = Date.parse(event.startedAt);
    if (Number.isFinite(started)) { for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i].status === "RUNNING" && attempts[i].stage === event.stage) attempts.splice(i, 1); attempts.push({stage: event.stage, id: event.runId, started, ended: null, status: "RUNNING", error: null}); }
  }
  for (let i = attempts.length - 1; i >= 0; i--) { const row = attempts[i]; if (row.status === "RUNNING" && attempts.some(other => other.stage === row.stage && other.status !== "RUNNING" && (other.ended ?? 0) >= row.started)) attempts.splice(i, 1); }
  const at = row => row.ended ?? row.started;
  attempts.sort((a, b) => at(b) - at(a));
  const live = attempts.filter(row => row.status === "RUNNING" && now - row.started < LIVE_ATTEMPT_MAX_MS), newest = attempts[0];
  const bridge = path.join(channel, "build/runtime/claude_bridge");
  const closed = new Set(list(path.join(bridge, "responses")).map(name => name.replace(/\.json$/, "")));
  // A request older than the bridge caller's wait has no caller left (EP001 2026-10-24: ~2,960 such orphans made every poll BRIDGE).
  const open = list(path.join(bridge, "requests")).map(name => name.replace(/\.json$/, "")).filter(id => !closed.has(id) && now - mtime(path.join(bridge, "requests", `${id}.json`)) < BRIDGE_CALLER_WAIT_MS);
  const pending = open.length, oldestPendingMs = open.reduce((oldest, id) => Math.max(oldest, now - mtime(path.join(bridge, "requests", `${id}.json`))), 0);
  const ship = fs.existsSync(path.join(engine, ".tmp/ship_release.active"));
  const state = `live=${live.map(row => row.stage).join(",") || "none"} newest=${newest ? `${newest.stage}:${newest.status}@${Math.round((now - at(newest)) / 60_000)}m` : "none"} bridgePending=${pending} ship=${ship ? "running" : "idle"}`;
  if (attempts.some(row => row.stage === "P13" && row.status === "COMPLETE")) return {verdict: "DONE", line: `P13 COMPLETE ${state}`};
  if (newest && !live.length && newest.status === "DEFERRED" &&
      ["STAGE_PAUSED", "PAUSE_CHECKPOINT"].includes(newest.error?.code) && String(newest.error?.message || "").startsWith("STAGE_PAUSED:"))
    return {verdict: "PAUSED", line: `${newest.stage} PAUSED ${state}`};
  if (newest && !live.length && !["COMPLETE", "RUNNING"].includes(newest.status) && newest.id !== ack)
    return {verdict: "ALERT", line: `${newest.stage} ${newest.status} ${newest.error?.code || ""} retryable=${newest.error?.retryable ?? "?"} "${String(newest.error?.message || "").slice(0, 160)}" ${state}`};
  for (const row of live) {
    const lines = (() => { try { return fs.readFileSync(path.join(channel, "build/runtime/stage_checkins", episode, `${row.stage}.jsonl`), "utf8").trim().split("\n"); } catch { return []; } })();
    let last = null; try { last = JSON.parse(lines.at(-1)); } catch {}
    if (last?.verdict === "STALLED" && last.runId === row.id) return {verdict: "ALERT", line: `${row.stage} STALLED at check-in ${last.checkin} ${state}`};
  }
  if (!bridgeRegistration(channel, {now})) return {verdict: "ALERT", line: `Claude bridge registration expired: nobody answers bridge requests ${state}`};
  // A bridge-answering agent may be working the queue; only a request older than the grace returns to the director.
  if (pending > 0 && oldestPendingMs >= bridgeGraceMs) return {verdict: "BRIDGE", line: state};
  // Idle counts from the latest pipeline activity of any kind (a stage attempt, the stage timing journal a ship or stage writes, the
  // autopilot log), so a just-restarted autopilot is not idle while it reconciles.
  const activity = Math.max(newest ? at(newest) : 0, mtime(path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`)), mtime(path.join(channel, "build/runtime/autopilot_watch.stdout.log")));
  if (!live.length && !ship && now - activity > idleMs) return {verdict: "ALERT", line: `pipeline IDLE ${state}`};
  return {verdict: "OK", line: state};
}

export async function runDirectorWatch({channel, engine, episode, ack = null, ackPulse = [], pulse = pulseSnapshot, maxSeconds = DIRECTOR_WATCH_MAX_SECONDS, idleSeconds = 600, pollSeconds = 15, readOnly = false, bridgeGraceSeconds = 0, log = console.log}) {
  const maxMs = Math.min(maxSeconds, DIRECTOR_WATCH_MAX_SECONDS) * 1000, started = Date.now(), stamp = () => new Date().toTimeString().slice(0, 8);
  for (;;) {
    if (!readOnly) { registerBridge(channel, {minutes: BRIDGE_REGISTRATION_MINUTES}); submitWrittenAnswers(channel); }
    const value = directorSnapshot({channel, engine, episode, ack, idleMs: idleSeconds * 1000, bridgeGraceMs: bridgeGraceSeconds * 1000});
    if (value.verdict !== "OK") { log(`${value.verdict} ${stamp()} ${value.line}`); return DIRECTOR_WATCH_EXIT[value.verdict]; }
    // W727: a live stage can be alive yet failing its work; a new pulse fault returns at once (--ack-pulse silences known keys).
    const faults = pulse({channel, episode}).alerts.filter(row => !ackPulse.includes(row.key));
    if (faults.length) { log(`DEGRADED ${stamp()} ${faults.map(row => `${row.key} ${row.message}`).join(" ; ")} ${value.line}`); return DIRECTOR_WATCH_EXIT.DEGRADED; }
    if (Date.now() - started >= maxMs) { log(`HEARTBEAT ${stamp()} ${value.line}`); return DIRECTOR_WATCH_EXIT.HEARTBEAT; }
    await new Promise(resolve => setTimeout(resolve, Math.min(pollSeconds * 1000, Math.max(0, maxMs - (Date.now() - started)) || 1)));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = Object.fromEntries(process.argv.slice(2).map((arg, i, all) => arg.startsWith("--") ? [arg.slice(2), all[i + 1]] : null).filter(Boolean));
  const episode = args.episode || "EP001";
  if (!args.channel || !args.engine || !/^EP\d{3}$/.test(episode)) { console.log("usage: director_watch.mjs --channel DIR --engine DIR [--episode EP001] [--max-seconds 300] [--ack ATTEMPT_ID] [--ack-pulse KEY,KEY] [--read-only]"); process.exit(2); }
  process.exitCode = await runDirectorWatch({channel: args.channel, engine: args.engine, episode, ack: args.ack || null, ackPulse: String(args["ack-pulse"] || "").split(",").filter(Boolean),
    readOnly: process.argv.includes("--read-only"), bridgeGraceSeconds: Number(args["bridge-grace-seconds"] || 0), maxSeconds: Number(args["max-seconds"] || DIRECTOR_WATCH_MAX_SECONDS), idleSeconds: Number(args["idle-seconds"] || 600), pollSeconds: Number(args["poll-seconds"] || 15)});
}
