#!/usr/bin/env node
// W727 (user 2026-10-24): stage check-ins prove only liveness (CPU or output grew), so a stage can burn wall clock while its work
// fails: EP001 P05 checked in PROGRESSING at 18:00 while every p05-gemini-judge row was a rate-limit error and pairs deferred
// claude-desktop-unavailable. The pulse reads the live stage's outcome signals over a sliding window -- LLM rows per task (ok/min,
// error share), work units (completed, decisions, deferrals by cause), bridge wait, elapsed vs budget -- and names each fault.
// director_watch returns DEGRADED on a new pulse alert; `--follow` prints ALERT/CLEAR lines as they change for a background monitor.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {episodeFrom, readStageJournal} from "./stage_journal.mjs";
import {writeRepairBrief} from "./repair_brief.mjs";
import {redactPersistedSecrets, redactSecretText} from "./secret_redaction.mjs";
export {episodeFrom};

const here = path.dirname(fileURLToPath(import.meta.url));
export const STAGE_PULSE_CONFIG = path.resolve(here, "../../config/engine_pulse_policy.json");
export const ENGINE_PULSE_POLICY = STAGE_PULSE_CONFIG;
const TERMINAL_EVENTS = new Set(["completed", "failed", "interrupted"]);

export function loadPulseConfig(file = STAGE_PULSE_CONFIG) { return JSON.parse(fs.readFileSync(file, "utf8")); }
export const loadEnginePulsePolicy = loadPulseConfig;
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

const EPISODE_ID = /^EP\d{3,4}$/;
const STAGE_ID = /^(?:P(?:0\d|1[0-3])|A0[1-6])$/;
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const pulsePath = (root, file) => path.join(root, ...file.split("/"));
const faultKey = fault => `${fault.scope}:${fault.code}:${fault.evidencePath}:${fault.key || ""}`;
const fault = ({code, scope = "engine", evidencePath, observed, threshold, minutesLost = null, severity = "ALERT", key = null, message = null}) => ({
  code, scope, evidencePath, observed, threshold, minutesLost, severity,
  key: key || `${scope}:${code}`,
  message: message || `${code} observed ${JSON.stringify(observed)} against ${JSON.stringify(threshold)}`,
});

function strictJson(file, {optional = false} = {}) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { if (optional && error?.code === "ENOENT") return null; throw error; }
}
function strictJsonl(file, {optional = true} = {}) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (error) { if (optional && error?.code === "ENOENT") return []; throw error; }
  const rows = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); }
    catch { throw new Error(`${relative(process.cwd(), file)} has malformed JSONL at line ${index + 1}`); }
  }
  return rows;
}
function checkJsonlTail(file, {maxBytes = 64 * 1024} = {}) {
  let fd;
  try { fd = fs.openSync(file, "r"); }
  catch (error) { if (error?.code === "ENOENT") return; throw error; }
  try {
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - maxBytes), bytes = Buffer.alloc(size - start);
    fs.readSync(fd, bytes, 0, bytes.length, start);
    const lines = bytes.toString("utf8").split(/\r?\n/);
    if (start > 0) lines.shift();
    for (const line of lines) if (line.trim()) JSON.parse(line);
  } finally { fs.closeSync(fd); }
}
function safeReadFault(code, scope, evidencePath, error) {
  return fault({code, scope, evidencePath, observed: {state: "UNKNOWN", reason: redactSecretText(String(error?.message || error))}, threshold: {state: "readable"}});
}

/** Return all active stage IDs in the production and authoring execution maps. */
export function resolveStageProfiles(root = process.cwd(), policy = loadEnginePulsePolicy()) {
  const maps = [
    {name: "production/EXECUTION_MAP.json", type: "production"},
    {name: "production/AUTHORING_MAP.json", type: "authoring"},
  ];
  const stages = [];
  for (const map of maps) {
    const value = strictJson(path.join(root, map.name));
    if (!Array.isArray(value.stages)) throw new Error(`${map.name} has no stages array`);
    for (const stage of value.stages) {
      if (!STAGE_ID.test(String(stage?.id || ""))) throw new Error(`${map.name} contains an invalid stage id`);
      const own = policy.stages?.[stage.id] || null;
      stages.push({id: stage.id, map: map.name, type: map.type, stage, profile: own || policy.stageDefaults?.profile || policy.default, profileSource: own ? "explicit" : "default"});
    }
  }
  if (new Set(stages.map(row => row.id)).size !== stages.length) throw new Error("stage maps contain duplicate stage IDs");
  return stages;
}

function readEngineLiveStage(root, episode, now) {
  const timingPath = path.join(root, "build/runtime/stage_timing", `${episode}.jsonl`);
  try {
    const rows = strictJsonl(timingPath);
    const ended = new Set(rows.filter(row => TERMINAL_EVENTS.has(row?.event)).map(row => row?.runId).filter(Boolean));
    const started = rows.filter(row => row?.event === "started" && row.runId && row.episode === episode).at(-1);
    if (started && !ended.has(started.runId)) {
      const start = Date.parse(started.startedAt || "");
      if (!Number.isFinite(start) || start > now) throw new Error("active stage timing start is invalid");
      return {live: {stage: started.stage, runId: started.runId, startedAt: start, budgetMs: started.budgetMs ?? null, source: "stage-timing"}, evidencePath: relative(root, timingPath)};
    }
  } catch (error) {
    return {live: null, error, evidencePath: relative(root, timingPath)};
  }
  const journalPath = path.join(root, "build/stage_journal.json");
  try {
    const journal = strictJson(journalPath, {optional: true});
    if (!journal) return {live: null, evidencePath: relative(root, journalPath)};
    const active = Object.values(journal.active || {}).filter(row => row?.status === "started" && String(row.episode || "").toUpperCase() === episode)
      .map(row => ({row, stage: row.details?.timingStageId || row.details?.declaredStage || row.stage}))
      .filter(value => STAGE_ID.test(String(value.stage || "")))
      .sort((a, b) => Date.parse(b.row.startedAt || "") - Date.parse(a.row.startedAt || ""))[0];
    if (!active) return {live: null, evidencePath: relative(root, journalPath)};
    const start = Date.parse(active.row.startedAt || "");
    if (!Number.isFinite(start) || start > now) throw new Error("active journal stage start is invalid");
    return {live: {stage: active.stage, runId: active.row.runId, startedAt: start, budgetMs: null, jobId: active.row.details?.jobId || null, source: "stage-journal"}, evidencePath: relative(root, journalPath)};
  } catch (error) {
    return {live: null, error, evidencePath: relative(root, journalPath)};
  }
}

function taskProfile(config, stage) {
  const own = config.stages?.[stage] || {};
  return {...config.default, taskPrefixes: [`${String(stage).toLowerCase()}-`], ...own};
}

function profileFaults(snap, config, root, episode, live) {
  const faults = [];
  const logPath = "build/analytics/llm_spend.jsonl";
  for (const row of snap.alerts || []) {
    const task = row.key.split(":").at(-1);
    if (row.key.includes(":llm-errors:")) {
      const item = snap.tasks?.[task] || {};
      faults.push(fault({code: "LLM_ERROR_SHARE", scope: live.stage, evidencePath: logPath,
        observed: {task, errors: item.error, calls: (item.ok || 0) + (item.error || 0), errorShare: item.errorShare},
        threshold: config.stages?.[live.stage]?.llmErrorShare || config.default.llmErrorShare, key: row.key, message: row.message}));
    } else if (row.key.endsWith(":deferrals")) {
      faults.push(fault({code: "UNIT_DEFERRED_SHARE", scope: live.stage, evidencePath: `build/runtime/pipeline/${episode}/runs/${read(path.join(root, "build/runtime/pipeline", episode, "current.json"))?.runId || "unknown"}/checks/units`,
        observed: snap.units, threshold: config.stages?.[live.stage]?.deferredShare || null, key: row.key, message: row.message}));
    } else if (row.key.includes(":throughput:")) {
      const item = snap.tasks?.[task] || {}, threshold = config.stages?.[live.stage]?.throughputFloors?.[task] || null;
      faults.push(fault({code: "LLM_THROUGHPUT_LOW", scope: live.stage, evidencePath: logPath, observed: {task, okPerMinute: item.okPerMinute, avgInFlight: item.avgInFlight}, threshold, key: row.key, message: row.message}));
    } else if (row.key.endsWith(":no-unit-progress")) {
      faults.push(fault({code: "UNIT_PROGRESS_STALLED", scope: live.stage, evidencePath: `build/runtime/pipeline/${episode}/runs/${read(path.join(root, "build/runtime/pipeline", episode, "current.json"))?.runId || "unknown"}/checks/units`, observed: snap.units, threshold: config.stages?.[live.stage]?.noUnitProgressSeconds || null, key: row.key, message: row.message}));
    } else if (row.key.endsWith(":bridge-wait")) {
      faults.push(fault({code: "CLAUDE_BRIDGE_WAIT", scope: live.stage, evidencePath: "build/runtime/claude_bridge/requests", observed: {bridgeWaitMs: snap.bridgeWaitMs}, threshold: (config.stages?.[live.stage]?.bridgeWaitSeconds || config.default.bridgeWaitSeconds) * 1000, key: row.key, message: row.message}));
    } else if (row.key.endsWith(":over-budget")) {
      faults.push(fault({code: "STAGE_BUDGET_EXCEEDED", scope: live.stage, evidencePath: "build/config/duration_budgets.json", observed: {elapsedMs: snap.elapsedMs}, threshold: {budgetMs: live.budgetMs}, minutesLost: Math.max(0, (snap.elapsedMs - live.budgetMs) / 60_000), key: row.key, message: row.message}));
    }
  }
  return faults;
}

function genericProgressFault({root, episode, live, descriptor, policy, now}) {
  if (live.stage === "P05" && policy.stages?.P05?.unitsDir) return null;
  const started = live.startedAt, candidates = [];
  const templates = descriptor.stage.outputs || descriptor.stage.evidence || [];
  for (const raw of templates) {
    const normalized = String(raw).replaceAll("EP###", episode).replaceAll("{episode}", episode).replaceAll("{runId}", read(path.join(root, "build/runtime/pipeline", episode, "current.json"))?.runId || "");
    if (normalized.includes("#")) continue;
    const file = path.join(root, ...normalized.split(/[\\/]/));
    try {
      const stat = fs.statSync(file);
      if (stat.mtimeMs >= started && stat.mtimeMs <= now) candidates.push({path: relative(root, file), at: stat.mtimeMs});
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  const last = Math.max(started, ...candidates.map(row => row.at));
  const quietMs = now - last, threshold = Number(policy.stageDefaults?.profile?.unitProgress?.quietSeconds) * 1000;
  if (!Number.isFinite(threshold) || threshold <= 0) throw new Error("default stage unit-progress threshold is invalid");
  const warmupMs = Number(policy.warmupSeconds) * 1000;
  if (now - started < warmupMs || quietMs < threshold) return null;
  return fault({code: "UNIT_PROGRESS_STALLED", scope: live.stage, evidencePath: candidates.at(-1)?.path || descriptor.map,
    observed: {completedOutputUnits: candidates.length, quietMs}, threshold: {quietSeconds: threshold / 1000},
    message: `no declared stage output changed for ${Math.round(quietMs / 60_000)}m`});
}

function activeStageSpendRows(root, episode, live, config, now) {
  const file = path.join(root, "build/analytics/llm_spend.jsonl");
  return tailRowsSince(file, Math.max(now - config.windowSeconds * 1000, live.startedAt), {until: now, maxBytes: config.spendTailMaxBytes})
    .filter(row => row.episode === episode && taskProfile(config, live.stage).taskPrefixes.some(prefix => String(row.task || "").startsWith(prefix)));
}
function allLiveStageSpendRows(root, episode, live, config, now) {
  const file = path.join(root, "build/analytics/llm_spend.jsonl");
  return tailRowsSince(file, live.startedAt, {until: now, maxBytes: config.spendTailMaxBytes})
    .filter(row => row.episode === episode && taskProfile(config, live.stage).taskPrefixes.some(prefix => String(row.task || "").startsWith(prefix)));
}

function providerProbe({root, episode, live, config, policy, now}) {
  const faults = [], stageRows = allLiveStageSpendRows(root, episode, live, config, now);
  const providers = [...new Set(stageRows.map(row => String(row.provider || "").toLowerCase()).filter(Boolean))];
  if (!providers.length) return faults;
  const candidates = ["build/runtime/maintenance/provider_contract_observations.json", "build/runtime/maintenance/provider_docs.json"];
  let file = candidates.find(item => fs.existsSync(path.join(root, item)));
  if (!file) return providers.map(provider => fault({code: "PROVIDER_ROUTE_UNKNOWN", scope: live.stage, evidencePath: candidates[0], observed: {provider, state: "UNKNOWN"}, threshold: "fresh provider contract observation", key: `${live.stage}:PROVIDER_ROUTE_UNKNOWN:${provider}`}));
  let value;
  try { value = strictJson(path.join(root, file)); }
  catch (error) { return [safeReadFault("PROVIDER_ROUTE_UNKNOWN", live.stage, file, error)]; }
  const checkedAt = Date.parse(value.checkedAt || value.verifiedAt || ""), maxAge = policy.probes.providerRoute.freshnessMaxAgeSeconds * 1000;
  if (!Number.isFinite(checkedAt) || checkedAt > now || now - checkedAt > maxAge)
    return providers.map(provider => fault({code: "PROVIDER_ROUTE_UNKNOWN", scope: live.stage, evidencePath: file, observed: {provider, checkedAt: value.checkedAt || value.verifiedAt || null}, threshold: {freshnessMaxAgeSeconds: maxAge / 1000}, key: `${live.stage}:PROVIDER_ROUTE_UNKNOWN:${provider}`}));
  for (const provider of providers) {
    const state = value.providers?.[provider];
    const degraded = Array.isArray(value.degraded) ? value.degraded.includes(provider) : state?.degraded === true;
    if (!Array.isArray(value.degraded) && typeof state?.degraded !== "boolean") faults.push(fault({code: "PROVIDER_ROUTE_UNKNOWN", scope: live.stage, evidencePath: file, observed: {provider, state: "UNKNOWN"}, threshold: "boolean degraded observation required", key: `${live.stage}:PROVIDER_ROUTE_UNKNOWN:${provider}`}));
    else if (degraded) faults.push(fault({code: "PROVIDER_ROUTE_DEGRADED", scope: live.stage, evidencePath: file, observed: {provider, degraded: true}, threshold: {degraded: false}, key: `${live.stage}:PROVIDER_ROUTE_DEGRADED:${provider}`}));
  }
  return faults;
}

function bridgeProbe({root, live, config, policy, now}) {
  const dir = path.join(root, "build/runtime/claude_bridge"), requestsDir = path.join(dir, "requests"), responsesDir = path.join(dir, "responses");
  let requests;
  try {
    if (!fs.existsSync(requestsDir)) return [];
    requests = fs.readdirSync(requestsDir).filter(name => /^[a-f0-9]{32}\.json$/.test(name)).map(name => strictJson(path.join(requestsDir, name)));
  } catch (error) { return [safeReadFault("CLAUDE_BRIDGE_UNKNOWN", live.stage, "build/runtime/claude_bridge/requests", error)]; }
  if (requests.some(row => !row || !/^[a-f0-9]{32}$/.test(String(row.requestId || "")) || !Number.isFinite(Date.parse(row.createdAt || ""))))
    return [fault({code: "CLAUDE_BRIDGE_UNKNOWN", scope: live.stage, evidencePath: "build/runtime/claude_bridge/requests", observed: {state: "UNKNOWN", reason: "malformed request row"}, threshold: "valid requestId and createdAt"})];
  const pending = requests.filter(row => row && !fs.existsSync(path.join(responsesDir, `${row.requestId}.json`)) && Date.parse(row.createdAt || "") >= live.startedAt);
  if (!pending.length) return [];
  const faults = [], registrationPath = "build/runtime/claude_bridge/registration.json";
  let registration;
  try { registration = strictJson(path.join(root, registrationPath), {optional: true}); }
  catch (error) { return [safeReadFault("CLAUDE_BRIDGE_UNKNOWN", live.stage, registrationPath, error)]; }
  if (registration && (registration.schemaVersion !== 1 || !Number.isFinite(Date.parse(registration.expiresAt))))
    return [fault({code: "CLAUDE_BRIDGE_UNKNOWN", scope: live.stage, evidencePath: registrationPath, observed: {state: "UNKNOWN", reason: "malformed registration"}, threshold: "schemaVersion one and valid expiresAt"})];
  const registered = registration?.schemaVersion === 1 && Number.isFinite(Date.parse(registration.expiresAt)) && Date.parse(registration.expiresAt) > now;
  if (!registered) faults.push(fault({code: "CLAUDE_BRIDGE_REGISTRATION_LAPSED", scope: live.stage, evidencePath: registrationPath,
    observed: {registered: false, expiresAt: registration?.expiresAt || null, pendingRequests: pending.length}, threshold: "valid unexpired registration"}));
  const waits = pending.map(row => Math.max(0, now - Date.parse(row.createdAt))).filter(Number.isFinite), oldest = Math.max(0, ...waits);
  const waitMs = Number(policy.probes.bridge.waitSeconds || config.default.bridgeWaitSeconds) * 1000;
  if (oldest >= waitMs) faults.push(fault({code: "CLAUDE_BRIDGE_WAIT", scope: live.stage, evidencePath: "build/runtime/claude_bridge/requests",
    observed: {pendingRequests: pending.length, oldestWaitMs: oldest}, threshold: {waitMs}}));
  return faults;
}

function diskProbe({root, live, policy, freeBytes}) {
  const evidencePath = "build/config/disk_budget.json";
  try {
    const disk = strictJson(path.join(root, evidencePath));
    const stats = freeBytes === undefined ? fs.statfsSync(root) : null;
    const free = freeBytes === undefined ? stats.bavail * stats.bsize : Number(freeBytes);
    if (!Number.isFinite(free) || free < 0 || !Number.isSafeInteger(disk.hardFloorBytes) || disk.hardFloorBytes < 0) throw new Error("disk capacity or floor is invalid");
    const floor = disk.hardFloorBytes + policy.probes.disk.marginBytes;
    return free < floor ? [fault({code: "DISK_RESERVE_LOW", scope: "engine", evidencePath,
      observed: {freeBytes: free}, threshold: {hardFloorBytes: disk.hardFloorBytes, marginBytes: policy.probes.disk.marginBytes, requiredBytes: floor}})] : [];
  } catch (error) { return [safeReadFault("DISK_CAPACITY_UNKNOWN", "engine", evidencePath, error)]; }
}

function staleLockProbe({root, live, policy, now}) {
  const file = path.join(root, "build/stage_journal.json.lock"), evidencePath = relative(root, file);
  try {
    const stat = fs.statSync(file), owner = strictJson(file), ageMs = now - stat.mtimeMs, pid = Number(owner.pid);
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("stage journal lock owner pid is invalid");
    let ownerAlive = true;
    try { process.kill(pid, 0); } catch (error) { ownerAlive = error?.code !== "ESRCH"; }
    const ageThresholdMs = policy.probes.lock.staleAgeSeconds * 1000;
    return ageMs > ageThresholdMs && !ownerAlive ? [fault({code: "STALE_STAGE_JOURNAL_LOCK", scope: "engine", evidencePath,
      observed: {ageMs, ownerAlive}, threshold: {staleAgeMs: ageThresholdMs}})] : [];
  } catch (error) { if (error?.code === "ENOENT") return []; return [safeReadFault("STAGE_JOURNAL_LOCK_UNKNOWN", "engine", evidencePath, error)]; }
}

function rateLimitProbe({root, episode, live, policy, now, config}) {
  const evidencePath = "build/runtime/rate_limit_events.jsonl", spendPath = "build/analytics/llm_spend.jsonl";
  try {
    const since = now - policy.probes.rateLimit.windowSeconds * 1000;
    const allEvents = strictJsonl(path.join(root, evidencePath));
    if (allEvents.some(row => !Number.isFinite(Number(row.t)) || !Number.isFinite(Number(row.status)) || typeof row.provider !== "string")) throw new Error("rate-limit event row is malformed");
    const events = allEvents.filter(row => Number(row.t) >= since && Number(row.t) <= now);
    if (!events.length) return [];
    const allCalls = strictJsonl(path.join(root, spendPath)).filter(row => row.episode === episode && Date.parse(row.at || "") >= since && Date.parse(row.at || "") <= now);
    const dependencies = new Set(activeStageSpendRows(root, episode, live, config, now).map(row => String(row.provider || "").toLowerCase()).filter(Boolean));
    const faults = [];
    for (const provider of dependencies) {
      const calls = allCalls.filter(row => String(row.provider || "").toLowerCase() === provider).length;
      const limited = events.filter(row => String(row.provider || "").toLowerCase() === provider);
      if (limited.length && calls < policy.probes.rateLimit.minCalls) {
        faults.push(fault({code: "RATE_LIMIT_SHARE_UNKNOWN", scope: live.stage, evidencePath, observed: {provider, rateLimitEvents: limited.length, calls}, threshold: {minCalls: policy.probes.rateLimit.minCalls}, key: `${live.stage}:RATE_LIMIT_SHARE_UNKNOWN:${provider}`}));
        continue;
      }
      if (calls < policy.probes.rateLimit.minCalls) continue;
      const share = limited.length / calls;
      if (share > policy.probes.rateLimit.maxShare) faults.push(fault({code: "PROVIDER_RATE_LIMIT_SHARE", scope: live.stage, evidencePath,
        observed: {provider, rateLimitEvents: limited.length, calls, distinctKeyBuckets: new Set(limited.map(row => row.bucket).filter(Boolean)).size, share},
        threshold: {maxShare: policy.probes.rateLimit.maxShare, minCalls: policy.probes.rateLimit.minCalls}, key: `${live.stage}:PROVIDER_RATE_LIMIT_SHARE:${provider}`}));
    }
    return faults;
  } catch (error) { return [safeReadFault("RATE_LIMIT_SIGNAL_UNKNOWN", live.stage, evidencePath, error)]; }
}

function reuseProbe({root, episode, live, now}) {
  const evidencePath = `build/runtime/pipeline/${episode}/reuse_audit.jsonl`;
  try {
    const rows = strictJsonl(path.join(root, evidencePath));
    const miss = rows.findLast(row => row.stageId === live.stage && Date.parse(row.at || "") >= live.startedAt && row.classification === "UNDECLARED_PATH" && row.component === "unchanged-identity-cache-miss");
    if (!miss) return [];
    const minutesLost = Math.max(0, (now - live.startedAt) / 60_000);
    return [fault({code: "STAGE_REUSE_MISS", scope: live.stage, evidencePath,
      observed: {classification: miss.classification, component: miss.component}, threshold: {invalidationReason: "required"}, minutesLost})];
  } catch (error) { return [safeReadFault("REUSE_SIGNAL_UNKNOWN", live.stage, evidencePath, error)]; }
}

function stageBudgetFault({root, live, descriptor, policy, now}) {
  let budgetMs = live.budgetMs;
  const evidencePath = "build/config/duration_budgets.json";
  try {
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) {
      const budgets = strictJson(path.join(root, evidencePath));
      budgetMs = budgets.stages?.[live.stage]?.budgetMs;
    }
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) budgetMs = policy.stageDefaults.profile.durationBudget.fallbackMs;
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) throw new Error(`declared budget missing for ${live.stage}`);
    const elapsedMs = Math.max(0, now - live.startedAt), share = elapsedMs / budgetMs;
    if (share < policy.probes.stageBudget.warnAtShare) return {faults: [], budgetMs};
    const severity = share >= policy.probes.stageBudget.alertAtShare ? "ALERT" : "WARN";
    return {budgetMs, faults: [fault({code: severity === "ALERT" ? "STAGE_BUDGET_EXCEEDED" : "STAGE_BUDGET_NEAR",
      scope: live.stage, evidencePath, observed: {elapsedMs, share}, threshold: {budgetMs, warnAtShare: policy.probes.stageBudget.warnAtShare, alertAtShare: policy.probes.stageBudget.alertAtShare},
      minutesLost: severity === "ALERT" ? Math.max(0, (elapsedMs - budgetMs) / 60_000) : 0, severity})]};
  } catch (error) { return {budgetMs: null, faults: [safeReadFault("STAGE_BUDGET_UNKNOWN", live.stage, evidencePath, error)]}; }
}

/** Full engine snapshot. It reads every stage profile and the engine-level probes without changing job state. */
export function enginePulseSnapshot({root = process.cwd(), episode = null, now = Date.now(), policy = loadEnginePulsePolicy(), freeBytes} = {}) {
  const faults = [], warnings = [];
  let resolvedEpisode = episode;
  try { if (!resolvedEpisode) resolvedEpisode = episodeFrom(root); }
  catch (error) { faults.push(safeReadFault("EPISODE_IDENTITY_UNKNOWN", "engine", "build/production_mode.json", error)); }
  if (resolvedEpisode && !EPISODE_ID.test(String(resolvedEpisode).toUpperCase())) faults.push(fault({code: "EPISODE_IDENTITY_UNKNOWN", scope: "engine", evidencePath: "build/production_mode.json", observed: {episode: "invalid"}, threshold: "EP###"}));
  const normalizedEpisode = String(resolvedEpisode || "").toUpperCase();
  faults.push(...diskProbe({root, live: null, policy, freeBytes}));
  let descriptors = [];
  try { descriptors = resolveStageProfiles(root, policy); }
  catch (error) { faults.push(safeReadFault("STAGE_MAP_UNKNOWN", "engine", "production/EXECUTION_MAP.json", error)); }
  if (!normalizedEpisode) return {schemaVersion: "EnginePulseV1", evaluatedAt: new Date(now).toISOString(), episode: null, stage: null, runId: null, faults, warnings, tickDurationMs: 0, tickBudgetMs: policy.probes.tick.budgetMs};
  const liveResult = readEngineLiveStage(root, normalizedEpisode, now);
  if (liveResult.error) faults.push(safeReadFault("STAGE_TIMING_UNKNOWN", "engine", liveResult.evidencePath, liveResult.error));
  const live = liveResult.live;
  if (!live) return {schemaVersion: "EnginePulseV1", evaluatedAt: new Date(now).toISOString(), episode: normalizedEpisode, stage: null, runId: null, faults, warnings, tickDurationMs: 0, tickBudgetMs: policy.probes.tick.budgetMs};
  if (!descriptors.some(row => row.id === live.stage)) faults.push(fault({code: "UNPROFILED_STAGE", scope: live.stage, evidencePath: liveResult.evidencePath, observed: {stage: live.stage}, threshold: "stage listed in execution map"}));
  const config = {...policy, default: policy.default || {}, stages: policy.stages || {}};
  const profile = taskProfile(config, live.stage);
  let stageSnap;
  try { checkJsonlTail(path.join(root, "build/analytics/llm_spend.jsonl")); }
  catch (error) { faults.push(safeReadFault("LLM_SPEND_SIGNAL_UNKNOWN", live.stage, "build/analytics/llm_spend.jsonl", error)); }
  try { stageSnap = pulseSnapshot({channel: root, episode: normalizedEpisode, config, now, live}); }
  catch (error) { faults.push(safeReadFault("STAGE_SIGNAL_UNKNOWN", live.stage, "build/analytics/llm_spend.jsonl", error)); stageSnap = {alerts: [], tasks: {}, units: null, elapsedMs: Math.max(0, now - live.startedAt), bridgeWaitMs: 0}; }
  const profileTyped = profileFaults(stageSnap, config, root, normalizedEpisode, live);
  faults.push(...profileTyped);
  const descriptor = descriptors.find(row => row.id === live.stage) || {stage: {}, map: liveResult.evidencePath};
  try {
    const progress = genericProgressFault({root, episode: normalizedEpisode, live, descriptor, policy, now});
    if (progress && !faults.some(row => row.code === progress.code && row.scope === progress.scope)) faults.push(progress);
  } catch (error) { faults.push(safeReadFault("UNIT_PROGRESS_UNKNOWN", live.stage, descriptor.map, error)); }
  const budget = stageBudgetFault({root, live, descriptor, policy, now});
  faults.push(...budget.faults.filter(row => !faults.some(existing => existing.code === row.code && existing.scope === row.scope)));
  try { faults.push(...providerProbe({root, episode: normalizedEpisode, live, config, policy, now})); }
  catch (error) { faults.push(safeReadFault("PROVIDER_ROUTE_UNKNOWN", live.stage, "build/runtime/maintenance/provider_contract_observations.json", error)); }
  try { faults.push(...bridgeProbe({root, live, config, policy, now})); }
  catch (error) { faults.push(safeReadFault("CLAUDE_BRIDGE_UNKNOWN", live.stage, "build/runtime/claude_bridge", error)); }
  try { faults.push(...rateLimitProbe({root, episode: normalizedEpisode, live, policy, now, config})); }
  catch (error) { faults.push(safeReadFault("RATE_LIMIT_SIGNAL_UNKNOWN", live.stage, "build/runtime/rate_limit_events.jsonl", error)); }
  try { faults.push(...staleLockProbe({root, live, policy, now})); }
  catch (error) { faults.push(safeReadFault("STAGE_JOURNAL_LOCK_UNKNOWN", "engine", "build/stage_journal.json.lock", error)); }
  try { faults.push(...reuseProbe({root, episode: normalizedEpisode, live, now})); }
  catch (error) { faults.push(safeReadFault("REUSE_SIGNAL_UNKNOWN", live.stage, `build/runtime/pipeline/${normalizedEpisode}/reuse_audit.jsonl`, error)); }
  const unique = new Map();
  for (const item of faults) unique.set(faultKey(item), item);
  const all = [...unique.values()];
  return {schemaVersion: "EnginePulseV1", evaluatedAt: new Date(now).toISOString(), episode: normalizedEpisode, stage: live.stage, runId: live.runId,
    elapsedMs: Math.max(0, now - live.startedAt), tasks: stageSnap.tasks || {}, units: stageSnap.units || null, bridgeWaitMs: stageSnap.bridgeWaitMs || 0,
    faults: all.filter(row => row.severity === "ALERT"), warnings: all.filter(row => row.severity === "WARN"), tickDurationMs: 0, tickBudgetMs: policy.probes.tick.budgetMs,
    profileSource: descriptor.profileSource, profileStage: profile, profileLine: stageSnap.line || null, budgetMs: budget.budgetMs};
}

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}
function currentAlertState(latestFile) {
  try {
    const value = strictJson(latestFile);
    if (value.schemaVersion !== "EnginePulseV1" || !Array.isArray(value.faults)) throw new Error("latest pulse snapshot shape is invalid");
    return new Map(value.faults.filter(row => row?.severity === "ALERT").map(row => [faultKey(row), row]));
  } catch (error) { if (error?.code === "ENOENT") return new Map(); throw error; }
}
function transitionRows({root, previous, current, at}) {
  const rows = [], active = new Map(current.filter(row => row.severity === "ALERT").map(row => [faultKey(row), row]));
  for (const [key, item] of active) if (!previous.has(key)) rows.push({schemaVersion: "EnginePulseAlertV1", at, transition: "ALERT", eventKey: key, fault: item});
  for (const [key, item] of previous) if (!active.has(key)) rows.push({schemaVersion: "EnginePulseAlertV1", at, transition: "CLEAR", eventKey: key, fault: item});
  return rows.map(row => redactPersistedSecrets(row, {root}));
}
function appendJsonl(file, rows) {
  if (!rows.length) return;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n", "utf8");
}

/** Persist one watch tick; alerts are transition-only and stage faults enqueue a typed repair brief once. */
export function runEnginePulseTick({root = process.cwd(), episode = null, now = Date.now(), policy = loadEnginePulsePolicy(), freeBytes, evaluate = enginePulseSnapshot, repairBrief = null} = {}) {
  const started = Date.now(), pulseDir = path.join(root, "build/runtime/pulse"), latestFile = path.join(pulseDir, "latest.json"), alertsFile = path.join(pulseDir, "alerts.jsonl");
  let snapshot;
  try { snapshot = evaluate({root, episode, now, policy, freeBytes}); }
  catch (error) { snapshot = {schemaVersion: "EnginePulseV1", evaluatedAt: new Date(now).toISOString(), episode: episode || null, stage: null, runId: null,
    faults: [safeReadFault("PULSE_EVALUATION_UNKNOWN", "engine", "build/tools/lib/engine_pulse.mjs", error)], warnings: [], tickBudgetMs: policy.probes.tick.budgetMs}; }
  snapshot.tickBudgetMs = policy.probes.tick.budgetMs;
  snapshot.tickDurationMs = 0;
  let previous;
  try { previous = currentAlertState(latestFile); }
  catch (error) {
    snapshot.faults.push(safeReadFault("PULSE_STATE_UNKNOWN", "engine", "build/runtime/pulse/latest.json", error));
    previous = new Map();
  }
  const at = new Date(now).toISOString();
  let rows = transitionRows({root, previous, current: [...snapshot.faults, ...snapshot.warnings], at});
  const briefs = [];
  for (const row of rows.filter(item => item.transition === "ALERT" && STAGE_ID.test(item.fault.scope))) {
    try {
      const brief = repairBrief ? repairBrief({root, episode: snapshot.episode, fault: row.fault, snapshot}) : writeRepairBrief({root, episode: snapshot.episode,
        jobId: null, stage: {id: row.fault.scope, script: row.fault.scope.toLowerCase(), evidence: []}, recovery: null, workflowStep: null,
        journal: readStageJournal(root), currentFailure: {kind: "engine-pulse", code: row.fault.code, fault: row.fault}, counters: {}, gateReadiness: "unknown", expectedNextStage: null, packageScript: row.fault.scope.toLowerCase(), args: []});
      row.repairBriefPath = typeof brief === "string" ? relative(root, brief) : brief || null;
      briefs.push(row.repairBriefPath);
    } catch (error) { row.repairBriefError = redactSecretText(String(error?.message || error), {root}); }
  }
  const measuredMs = Date.now() - started;
  snapshot.tickDurationMs = measuredMs;
  if (measuredMs > policy.probes.tick.budgetMs && !snapshot.faults.some(item => item.code === "PULSE_TICK_OVER_BUDGET")) {
    snapshot.faults.push(fault({code: "PULSE_TICK_OVER_BUDGET", scope: "engine", evidencePath: "build/config/engine_pulse_policy.json",
      observed: {tickDurationMs: measuredMs}, threshold: {tickBudgetMs: policy.probes.tick.budgetMs}}));
    const briefRows = new Map(rows.filter(row => row.transition === "ALERT").map(row => [row.eventKey, row]));
    rows = transitionRows({root, previous, current: [...snapshot.faults, ...snapshot.warnings], at});
    for (const row of rows) {
      const prior = briefRows.get(row.eventKey);
      if (prior?.repairBriefPath) row.repairBriefPath = prior.repairBriefPath;
      if (prior?.repairBriefError) row.repairBriefError = prior.repairBriefError;
    }
  }
  appendJsonl(alertsFile, rows.map(row => redactPersistedSecrets(row, {root})));
  snapshot = redactPersistedSecrets(snapshot, {root});
  snapshot.tickDurationMs = Date.now() - started;
  atomicWrite(latestFile, snapshot);
  return {snapshot, transitions: rows, repairBriefs: briefs};
}
