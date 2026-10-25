#!/usr/bin/env node
// W727 (user 2026-10-24): stage check-ins prove only liveness (CPU or output grew), so a stage can burn wall clock while its work
// fails: EP001 P05 checked in PROGRESSING at 18:00 while every p05-gemini-judge row was a rate-limit error and pairs deferred
// claude-desktop-unavailable. The pulse reads the live stage's outcome signals over a sliding window -- LLM rows per task (ok/min,
// error share), work units (completed, decisions, deferrals by cause), bridge wait, elapsed vs budget -- and names each fault.
// director_watch returns DEGRADED on a new pulse alert; `--follow` prints ALERT/CLEAR lines as they change for a background monitor.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const STAGE_PULSE_CONFIG = path.join(here, "stage_pulse.config.json");
const TERMINAL_EVENTS = new Set(["completed", "failed", "interrupted"]);

export function loadPulseConfig(file = STAGE_PULSE_CONFIG) { return JSON.parse(fs.readFileSync(file, "utf8")); }
const read = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const list = dir => { try { return fs.readdirSync(dir); } catch { return []; } };
const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/** JSONL rows from the end of `file` whose `at` is at or after `since`, reading backwards at most `maxBytes`. */
export function tailRowsSince(file, since, {until = Infinity, maxBytes = 64 * 1024 * 1024, chunk = 4 * 1024 * 1024, field = "at"} = {}) {
  let fd; try { fd = fs.openSync(file, "r"); } catch { return []; }
  try {
    const size = fs.fstatSync(fd).size, rows = [];
    let end = size, carry = "", done = false;
    while (end > 0 && size - end < maxBytes && !done) {
      const start = Math.max(0, end - chunk), buffer = Buffer.alloc(end - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      const lines = (buffer.toString("utf8") + carry).split("\n");
      carry = start > 0 ? lines.shift() : "";
      for (let i = lines.length - 1; i >= 0; i--) {
        let row; try { row = JSON.parse(lines[i]); } catch { continue; }
        const at = Date.parse(row?.[field]);
        if (!Number.isFinite(at)) continue;
        if (at < since) { done = true; break; }
        if (at <= until) rows.push(row);
      }
      end = start;
    }
    return rows.reverse();
  } finally { fs.closeSync(fd); }
}

/** The episode's live stage from the stage timing journal: the newest `started` event with no terminal event for its runId. */
export function liveStage(channel, episode) {
  const journal = path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`);
  let text = ""; try { const size = fs.statSync(journal).size, fd = fs.openSync(journal, "r"), n = Math.min(size, 1024 * 1024), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n); fs.closeSync(fd); text = b.toString("utf8"); } catch { return null; }
  const ended = new Set(); let live = null;
  for (const line of text.split("\n")) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (TERMINAL_EVENTS.has(event?.event) && event.runId) ended.add(event.runId);
    if (event?.event === "started" && event.runId) live = event;
  }
  if (!live || ended.has(live.runId)) return null;
  return {stage: live.stage, runId: live.runId, startedAt: Date.parse(live.startedAt), budgetMs: live.budgetMs ?? null};
}

function stageConfig(config, stage) {
  const own = config.stages?.[stage] || {};
  return {...config.default, taskPrefixes: [`${stage.toLowerCase()}-`], ...own};
}

/** One read of the live stage's outcome signals and the faults they show. Pure apart from file reads. */
export function pulseSnapshot({channel, episode, config = loadPulseConfig(), now = Date.now(), live = liveStage(channel, episode)}) {
  if (!live) return {stage: null, alerts: [], line: "no live stage"};
  const cfg = stageConfig(config, live.stage), windowMs = config.windowSeconds * 1000, since = now - windowMs;
  const elapsedMs = now - live.startedAt, warm = elapsedMs >= (cfg.warmupSeconds ?? config.warmupSeconds) * 1000, minutes = Math.min(windowMs, elapsedMs) / 60_000;
  const alerts = [], alert = (key, message) => alerts.push({key: `${live.stage}:${key}`, message});

  // LLM rows of this stage's tasks inside the window (started after the stage started).
  const rows = tailRowsSince(path.join(channel, "build/analytics/llm_spend.jsonl"), Math.max(since, live.startedAt), {until: now, maxBytes: config.spendTailMaxBytes})
    .filter(row => row.episode === episode && cfg.taskPrefixes.some(prefix => String(row.task || "").startsWith(prefix)));
  const tasks = {};
  for (const row of rows) {
    const task = tasks[row.task] ||= {ok: 0, error: 0, errorClasses: {}, busyMs: 0};
    task.busyMs += Math.max(0, Number(row.durationMs) || 0);
    if (row.outcome === "ok" || row.outcome === "success") task.ok++;
    else { task.error++; task.errorClasses[row.errorClass || row.outcome || "unknown"] = (task.errorClasses[row.errorClass || row.outcome || "unknown"] || 0) + 1; }
  }
  for (const [name, task] of Object.entries(tasks)) {
    const calls = task.ok + task.error, share = calls ? task.error / calls : 0;
    task.okPerMinute = minutes > 0 ? +(task.ok / minutes).toFixed(1) : 0;
    task.errorShare = share;
    // Little's law: calls in flight on average = total call time / window.
    task.avgInFlight = minutes > 0 ? +(task.busyMs / (minutes * 60_000)).toFixed(1) : 0;
    if (calls >= cfg.llmErrorShare.minCalls && share > cfg.llmErrorShare.max)
      alert(`llm-errors:${name}`, `${name} ${Math.round(share * 100)}% errors (${task.error}/${calls}) ${JSON.stringify(task.errorClasses)}`);
  }

  // Work units written inside the window.
  let units = null;
  if (cfg.unitsDir) {
    const dir = path.join(channel, "build/runtime/pipeline", episode, "runs", read(path.join(channel, "build/runtime/pipeline", episode, "current.json"))?.runId || "-", cfg.unitsDir);
    units = {completed: 0, deferred: 0, decisions: {}, causes: {}, lastCompletedAt: 0};
    for (const name of list(dir)) {
      const file = path.join(dir, name), at = mtime(file);
      if (at > now) continue;
      if (name.startsWith("deferred-")) {
        if (at < Math.max(since, live.startedAt)) continue;
        units.deferred++;
        const cause = read(file)?.cause || {}, key = [cause.code || "unknown", cause.httpStatus, cause.host].filter(Boolean).join("|");
        units.causes[key] = (units.causes[key] || 0) + 1;
      } else {
        if (at >= live.startedAt) units.lastCompletedAt = Math.max(units.lastCompletedAt, at);
        if (at < Math.max(since, live.startedAt)) continue;
        units.completed++;
        const decision = read(file)?.reviewed?.check?.decision || "unknown";
        units.decisions[decision] = (units.decisions[decision] || 0) + 1;
      }
    }
    const total = units.completed + units.deferred;
    if (total >= cfg.deferredShare.minUnits && units.deferred / total > cfg.deferredShare.max) {
      const [top, count] = Object.entries(units.causes).sort((a, b) => b[1] - a[1])[0];
      const dominant = count / units.deferred >= cfg.dominantCauseShare ? ` dominant cause ${top} (${count})` : ` causes ${JSON.stringify(units.causes)}`;
      alert("deferrals", `${units.deferred}/${total} units deferred${dominant}`);
    }
    units.perMinute = minutes > 0 ? +(units.completed / minutes).toFixed(1) : 0;
    const quietMs = now - Math.max(units.lastCompletedAt, live.startedAt);
    if (warm && quietMs >= cfg.noUnitProgressSeconds * 1000) alert("no-unit-progress", `no unit completed for ${Math.round(quietMs / 60_000)}m`);
  }

  // A slow judge is a fault only while the work itself is slow: pairs replayed from the judgement cache need no calls.
  for (const [name, floor] of Object.entries(cfg.throughputFloors || {})) {
    // W748: a fallback route (Gemini judge) is on standby while its primary (Luna judge) answers; zero fallback calls is correct.
    if (floor.standbyWhileActive && (tasks[floor.standbyWhileActive]?.okPerMinute || 0) > 0) continue;
    const okPerMinute = tasks[name]?.okPerMinute || 0, min = floor.targetOkPerMinute * floor.alertBelowShare;
    // W733 (EP001 P05 2026-10-25 01:21): with errors near zero and few calls in flight the judge is waiting for work (media
    // fetch/probe paces the stage), not slow; that is reported in the PULSE line, not raised as a judge fault.
    const task = tasks[name], demandLimited = Boolean(task) && task.errorShare <= (floor.demandLimitedMaxErrorShare ?? 0.2) && task.avgInFlight < (floor.saturatedInFlight ?? Infinity);
    if (task) task.demandLimited = demandLimited;
    if (warm && okPerMinute < min && !(units && units.perMinute >= min) && !demandLimited)
      alert(`throughput:${name}`, `${name} ${okPerMinute} ok/min < ${min} (target ${floor.targetOkPerMinute})${units ? `, units ${units.perMinute}/min` : ""}`);
  }

  // Bridge requests this stage attempt made that still wait for an answer (older requests belong to callers that already gave up).
  const bridge = path.join(channel, "build/runtime/claude_bridge"), closed = new Set(list(path.join(bridge, "responses")));
  const waits = list(path.join(bridge, "requests")).filter(name => !closed.has(name)).map(name => mtime(path.join(bridge, "requests", name)))
    .filter(at => at >= live.startedAt).map(at => now - at);
  const bridgeWaitMs = Math.max(0, ...waits);
  if (bridgeWaitMs >= cfg.bridgeWaitSeconds * 1000) alert("bridge-wait", `${waits.length} bridge request(s) unanswered, oldest ${Math.round(bridgeWaitMs / 60_000)}m`);
  if (cfg.alertOverBudget && live.budgetMs && elapsedMs > live.budgetMs) alert("over-budget", `elapsed ${Math.round(elapsedMs / 60_000)}m > budget ${Math.round(live.budgetMs / 60_000)}m`);

  const llm = Object.entries(tasks).map(([name, t]) => `${name.replace(cfg.taskPrefixes[0], "")}=${t.okPerMinute}/min err=${t.error} inflight=${t.avgInFlight}${t.demandLimited ? " demand-limited" : ""}`).join(" ") || "none";
  const unitText = units ? ` units[done=${units.completed} (${units.perMinute}/min) ${Object.entries(units.decisions).map(([k, v]) => `${k}=${v}`).join(" ")} deferred=${units.deferred}]` : "";
  return {stage: live.stage, runId: live.runId, elapsedMs, tasks, units, bridgeWaitMs, alerts,
    line: `${live.stage} t=${Math.round(elapsedMs / 60_000)}m llm[${llm}]${unitText} bridge=${waits.length}`};
}

/** Follow mode: one PULSE line every `pulseEvery` polls, ALERT once when a fault appears, CLEAR when it goes. */
export async function followPulse({channel, episode, intervalSeconds = 60, pulseEvery = 5, log = console.log, polls = Infinity, sleep = ms => new Promise(r => setTimeout(r, ms))}) {
  const active = new Map(), stamp = () => new Date().toTimeString().slice(0, 8);
  let stage = null;
  for (let n = 0; n < polls; n++) {
    const snap = pulseSnapshot({channel, episode});
    if (snap.stage !== stage) { log(`STAGE ${stamp()} ${snap.stage || "none"}`); stage = snap.stage; active.clear(); }
    const seen = new Set();
    for (const {key, message} of snap.alerts) { seen.add(key); if (!active.has(key)) { log(`ALERT ${stamp()} ${key} ${message}`); active.set(key, message); } }
    for (const key of [...active.keys()]) if (!seen.has(key)) { log(`CLEAR ${stamp()} ${key}`); active.delete(key); }
    if (n % pulseEvery === 0) log(`PULSE ${stamp()} ${snap.line}`);
    if (n + 1 < polls) await sleep(intervalSeconds * 1000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = Object.fromEntries(process.argv.slice(2).map((arg, i, all) => arg.startsWith("--") ? [arg.slice(2), all[i + 1]] : null).filter(Boolean));
  const episode = args.episode || "EP001";
  if (!args.channel || !/^EP\d{3}$/.test(episode)) { console.log("usage: stage_pulse.mjs --channel DIR [--episode EP001] [--follow] [--interval-seconds 60] [--pulse-every 5]"); process.exit(2); }
  if (process.argv.includes("--follow")) await followPulse({channel: args.channel, episode, intervalSeconds: Number(args["interval-seconds"] || 60), pulseEvery: Number(args["pulse-every"] || 5)});
  else { const snap = pulseSnapshot({channel: args.channel, episode}); console.log(`PULSE ${snap.line}`); for (const a of snap.alerts) console.log(`ALERT ${a.key} ${a.message}`); }
}
