import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";

const EPISODE_ID = /^EP\d{3}$/i;
const STAGE_ID = /^(?:S(?:0[1-9]|[12]\d|30)|P(?:0\d|1[0-3]))$/;
const TERMINAL = new Set(["completed", "failed", "interrupted", "parked", "superseded"]);
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function loadDurationBudgets(root = process.cwd()) {
  const file = path.join(root, "build", "config", "duration_budgets.json");
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  if (config.schemaVersion !== 1 || !config.ledger || !Number.isSafeInteger(config.ledger.maxEventsPerEpisode) || config.ledger.maxEventsPerEpisode < 1 || !Number.isSafeInteger(config.ledger.maxReleaseEvents) || config.ledger.maxReleaseEvents < 1 || !config.stages || !config.releaseSteps) throw new Error("duration_budgets.json is malformed");
  for (let n = 1; n <= 30; n++) {
    const id = `S${String(n).padStart(2, "0")}`, budgetMs = config.stages[id]?.budgetMs;
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) throw new Error(`duration budget is missing or invalid for ${id}`);
  }
  for (let n = 0; n <= 13; n++) {
    const id = `P${String(n).padStart(2, "0")}`, budgetMs = config.stages[id]?.budgetMs;
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) throw new Error(`duration budget is missing or invalid for ${id}`);
  }
  for (const step of ["preship", "affected", "critical", "all", "stress", "sync", "adopt"]) {
    const budgetMs = config.releaseSteps[step]?.budgetMs;
    if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) throw new Error(`duration budget is missing or invalid for release step ${step}`);
  }
  return config;
}

function validateTimingEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event) || typeof event.event !== "string" || !event.event || typeof event.eventId !== "string" || !event.eventId || typeof event.stage !== "string" || !event.stage || typeof event.status !== "string" || !event.status) throw new Error("stage timing event is malformed");
  if (event.episode != null && !EPISODE_ID.test(event.episode)) throw new Error("stage timing event has an invalid episode");
  if (event.runId != null && (typeof event.runId !== "string" || !event.runId)) throw new Error("stage timing event has an invalid runId");
  for (const key of ["durationMs", "actualMs", "budgetMs", "attempt"]) if (event[key] != null && (!Number.isSafeInteger(event[key]) || event[key] < 0)) throw new Error(`stage timing event has an invalid ${key}`);
  for (const key of ["startedAt", "endedAt", "recordedAt"]) if (event[key] != null && !Number.isFinite(Date.parse(event[key]))) throw new Error(`stage timing event has an invalid ${key}`);
  return event;
}

function timingPath(root, episode) {
  return path.join(root, "build", "runtime", "stage_timing", `${episode}.jsonl`);
}

function readRows(file) {
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, "utf8");
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line, index) => {
    try { return validateTimingEvent(JSON.parse(line)); }
    catch (error) { throw new Error(`stage timing ledger is malformed at ${file}:${index + 1}: ${error.message}`); }
  });
}

function withLedgerLock(file, fn) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const lock = `${file}.lock`;
  let fd = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    try { fd = fs.openSync(lock, "wx"); break; }
    catch (error) { if (error.code !== "EEXIST") throw error; sleep(25); }
  }
  if (fd == null) throw new Error(`stage timing ledger lock timeout: ${path.basename(file)}`);
  try {
    fs.writeSync(fd, JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()}));
    fs.fsyncSync(fd);
    return fn();
  } finally { try { fs.closeSync(fd); } catch {} fs.rmSync(lock, {force: true}); }
}

function appendBounded(file, events, maxEvents) {
  return withLedgerLock(file, () => {
    const rows = readRows(file), known = new Map(rows.map(row => [row.eventId, row]));
    const appended = [];
    for (const input of events) {
      let row = validateTimingEvent({...input});
      if (known.has(row.eventId)) { appended.push(known.get(row.eventId)); continue; }
      if (row.event === "started" && row.attempt == null) row.attempt = 1 + rows.filter(item => item.event === "started" && item.stage === row.stage).length;
      if (row.runId && row.attempt == null) row.attempt = rows.findLast(item => item.runId === row.runId && item.stage === row.stage && Number.isSafeInteger(item.attempt))?.attempt || 1;
      row = validateTimingEvent(redactPersistedSecrets(row));
      rows.push(row); known.set(row.eventId, row); appended.push(row);
    }
    const retained = rows.slice(-maxEvents);
    const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, retained.map(row => JSON.stringify(row)).join("\n") + (retained.length ? "\n" : ""), "utf8");
    renameWithRetry(tmp, file, {attempts: 5, baseDelayMs: 25, removeSourceOnFailure: true});
    return appended;
  });
}

export function appendStageTimingEvents(root, events) {
  if (!Array.isArray(events)) throw new Error("stage timing events must be an array");
  const groups = new Map();
  for (const event of events) {
    validateTimingEvent(event);
    if (!EPISODE_ID.test(String(event.episode || ""))) throw new Error("per-episode timing event requires a valid episode");
    const episode = String(event.episode).toUpperCase();
    groups.set(episode, [...(groups.get(episode) || []), {...event, episode}]);
  }
  const config = loadDurationBudgets(root);
  const results = [];
  for (const [episode, rows] of groups) results.push(...appendBounded(timingPath(root, episode), rows, config.ledger.maxEventsPerEpisode));
  return results;
}

export function appendReleaseTimingEvents(root, events, {episode = null, configRoot = root} = {}) {
  if (!Array.isArray(events)) throw new Error("release timing events must be an array");
  const config = loadDurationBudgets(configRoot);
  const normalizedEpisode = episode == null ? null : String(episode).toUpperCase();
  if (normalizedEpisode && !EPISODE_ID.test(normalizedEpisode)) throw new Error("release timing episode is invalid");
  const file = normalizedEpisode ? timingPath(root, normalizedEpisode) : path.join(root, "build", "runtime", "stage_timing", "release.jsonl");
  const rows = events.map(event => validateTimingEvent({...event, episode: normalizedEpisode}));
  return appendBounded(file, rows, normalizedEpisode ? config.ledger.maxEventsPerEpisode : config.ledger.maxReleaseEvents);
}

export function stageIdForRunner(root, runnerName, packageScript) {
  const map = JSON.parse(fs.readFileSync(path.join(root, "production", "EXECUTION_MAP.json"), "utf8"));
  if (!Array.isArray(map.stages)) throw new Error("execution map stages are malformed");
  const matches = map.stages.filter(stage => stage && ((runnerName && stage.stageRunnerName === runnerName) || (packageScript && stage.script === packageScript)));
  if (matches.length > 1) throw new Error(`execution map has ambiguous timing stage for ${runnerName}/${packageScript}`);
  return matches[0]?.id || null;
}

export function stageBudget(root, stage) {
  if (!STAGE_ID.test(String(stage || ""))) return null;
  const config = loadDurationBudgets(root);
  return config.stages[stage].budgetMs;
}

export function recordStageRunStart(root, {episode, stage, tool, runId, startedAt}) {
  if (!EPISODE_ID.test(String(episode || "")) || !STAGE_ID.test(String(stage || ""))) return null;
  const budgetMs = stageBudget(root, stage);
  const row = {event: "started", eventId: `${episode}:${runId}:started`, episode, stage, tool, runId, startedAt, recordedAt: startedAt, status: "running", budgetMs};
  return appendStageTimingEvents(root, [row])[0];
}

export function recordStageRunTerminal(root, {episode, stage, tool, runId, startedAt, endedAt, status, cause}) {
  if (!EPISODE_ID.test(String(episode || "")) || !STAGE_ID.test(String(stage || ""))) return null;
  const budgetMs = stageBudget(root, stage), durationMs = Math.max(0, Date.parse(endedAt) - Date.parse(startedAt));
  const terminal = {event: status, eventId: `${episode}:${runId}:terminal`, episode, stage, tool, runId, startedAt, endedAt, recordedAt: endedAt, status, durationMs, actualMs: durationMs, budgetMs, cause: cause || null};
  const rows = [terminal];
  if (Number.isSafeInteger(budgetMs) && durationMs > budgetMs) rows.push({event: "duration-budget-exceeded", eventId: `${episode}:${runId}:duration-budget-exceeded:terminal`, episode, stage, tool, runId, startedAt, endedAt, recordedAt: endedAt, status: "observed", actualMs: durationMs, budgetMs, cause: "duration-budget-exceeded"});
  return appendStageTimingEvents(root, rows)[0];
}

export function recordActiveStageBudgetExceeded(root, {episode, stage, tool, runId, startedAt, at = new Date().toISOString()}) {
  if (!EPISODE_ID.test(String(episode || ""))) return null;
  const budgetMs = stageBudget(root, stage);
  if (!Number.isSafeInteger(budgetMs)) return null;
  const actualMs = Math.max(0, Date.parse(at) - Date.parse(startedAt));
  if (actualMs <= budgetMs) return null;
  return appendStageTimingEvents(root, [{event: "duration-budget-exceeded", eventId: `${episode}:${runId}:duration-budget-exceeded`, episode, stage, tool, runId, startedAt, endedAt: at, recordedAt: at, status: "observed", actualMs, budgetMs, cause: "duration-budget-exceeded", active: true}])[0];
}

export function recordReleaseStepTiming(root, {step, releaseId, episode = null, actualMs, status = "completed", startedAt = new Date(Date.now() - actualMs).toISOString(), endedAt = new Date().toISOString(), configRoot = root}) {
  const config = loadDurationBudgets(configRoot), rule = config.releaseSteps[step];
  if (!rule) throw new Error(`unknown release timing step: ${step}`);
 if (!Number.isSafeInteger(actualMs) || actualMs < 0 || typeof releaseId !== "string" || !releaseId || !["completed", "failed", "not-required"].includes(status)) throw new Error("release timing record is malformed");
  const normalizedEpisode = episode == null ? null : String(episode).toUpperCase();
  if (normalizedEpisode && !EPISODE_ID.test(normalizedEpisode)) throw new Error("release timing episode is invalid");
  const file = normalizedEpisode ? timingPath(root, normalizedEpisode) : path.join(root, "build", "runtime", "stage_timing", "release.jsonl");
 const previous = readRows(file).filter(row => row.event === "release-step" && row.step === step && row.releaseId === releaseId);
 const attempt = previous.length + 1, budgetMs = rule.budgetMs;
 const eventId = `${releaseId}:${step}:${attempt}`;
  const row = {event: "release-step", eventId, stage: "RELEASE", tool: "engine-release", step, releaseId, episode: normalizedEpisode, attempt, startedAt, endedAt, recordedAt: endedAt, status, actualMs, durationMs: actualMs, budgetMs, budgetExceeded: actualMs > budgetMs};
 const events = [row];
  if (actualMs > budgetMs) events.push({event: "duration-budget-exceeded", eventId: `${eventId}:duration-budget-exceeded`, stage: "RELEASE", tool: "engine-release", step, releaseId, episode: normalizedEpisode, attempt, startedAt, endedAt, recordedAt: endedAt, status: "observed", actualMs, budgetMs, cause: "duration-budget-exceeded"});
  return appendReleaseTimingEvents(root, events, {episode: normalizedEpisode, configRoot})[0];
}

function readDurableJson(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`timing backfill refuses unsafe evidence file: ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function recoveredRun({episode, stage, runId, tool, startedAt, endedAt, status, source, attempt = 1, cause = null}) {
  const start = Date.parse(startedAt || ""), end = Date.parse(endedAt || "");
  if (!STAGE_ID.test(String(stage || "")) || !runId || !Number.isFinite(start) || !Number.isFinite(end) || end < start || !["completed", "failed", "interrupted"].includes(status)) return null;
  const durationMs = end - start;
  return {event: "recovered", eventId: `recovered:${source}:${runId}`, episode, stage, runId, tool, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(), recordedAt: new Date(end).toISOString(), durationMs, actualMs: durationMs, status, attempt, cause, recovered: true, recoverySource: source};
}

export function backfillStageTimingFromDurableRecords(root, episode) {
  const normalized = String(episode || "").toUpperCase();
  if (!EPISODE_ID.test(normalized)) throw new Error("timing backfill requires an EP### episode");
  const existing = durationRows(root, normalized), knownRuns = new Set(existing.filter(row => TERMINAL.has(row.event) || row.event === "recovered").map(row => row.runId).filter(Boolean)), recovered = [], journalFile = path.join(root, "build", "stage_journal.json");
  const journalTerminal = new Map();
  if (fs.existsSync(journalFile)) {
    const journal = readDurableJson(journalFile);
    if (!Array.isArray(journal.history) || journal.terminalIndex != null && (typeof journal.terminalIndex !== "object" || Array.isArray(journal.terminalIndex))) throw new Error("stage journal is malformed during timing backfill");
    for (const event of [...journal.history, ...Object.values(journal.terminalIndex?.[normalized] || {})]) {
      if (String(event?.episode || "").toUpperCase() !== normalized || !["completed", "failed", "interrupted"].includes(event?.event)) continue;
      const stage = STAGE_ID.test(String(event.stage || "")) ? event.stage : stageIdForRunner(root, event.stage, event.details?.approvedScript);
      const runId = event.runId || `journal:${stage}:${event.updatedAt}`;
      if (!stage || knownRuns.has(runId)) continue;
      const row = recoveredRun({episode: normalized, stage, runId, tool: event.details?.timingTool || event.details?.approvedScript || event.stage, startedAt: event.startedAt, endedAt: event.completedAt || event.failedAt || event.updatedAt, status: event.event, source: "stage-journal", cause: event.event === "failed" ? "recovered-stage-failure" : null});
      if (row) { row.budgetMs = stageBudget(root, stage); journalTerminal.set(runId, row); knownRuns.add(runId); }
    }
    recovered.push(...journalTerminal.values());
  }

  const jobDirectories = [];
  for (const base of ["production/jobs", "production/completed"]) {
    const directory = path.join(root, base);
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const jobFile = path.join(directory, entry.name, "job.json");
      if (!fs.existsSync(jobFile)) continue;
      const job = readDurableJson(jobFile);
      if (String(job.episode || "").toUpperCase() === normalized) jobDirectories.push({directory: path.dirname(jobFile), job});
    }
  }

 for (const {directory, job} of jobDirectories) {
    const workOrdersFile = path.join(directory, "work_orders.json");
    if (fs.existsSync(workOrdersFile)) {
     const store = readDurableJson(workOrdersFile);
      if (store.schemaVersion !== 1 || store.episode !== normalized || store.jobId !== job.jobId || !store.orders || typeof store.orders !== "object" || Array.isArray(store.orders) || !Array.isArray(store.history)) throw new Error("work-order timing evidence is malformed or bound to another episode");
      const intervals = [...existing, ...recovered].filter(row => STAGE_ID.test(String(row.stage || "")) && Number.isFinite(Date.parse(row.startedAt || "")) && Number.isFinite(Date.parse(row.endedAt || "")));
      const orderAttempts = new Map();
      for (const event of store.history) {
        if (!event || typeof event !== "object" || typeof event.orderId !== "string") continue;
        if (event.event === "claimed") {
          if (!Number.isSafeInteger(event.attempt) || event.attempt < 1 || !Number.isFinite(Date.parse(event.at || ""))) continue;
          orderAttempts.set(event.orderId, {attempt: event.attempt, startedAt: event.at});
          continue;
        }
        const pending = orderAttempts.get(event.orderId);
        if (!pending) continue;
        if (["completed", "failed"].includes(event.event)) {
          const order = store.orders[event.orderId];
          if (order?.type === "RUN_STAGE_WORKFLOW" && STAGE_ID.test(String(order.stage || ""))) {
            const runId = `work-order:${event.orderId}:${pending.attempt}`;
            const row = recoveredRun({episode: normalized, stage: order.stage, runId, tool: "work-order:RUN_STAGE_WORKFLOW", startedAt: pending.startedAt, endedAt: event.at, status: event.event, source: "work-orders", attempt: pending.attempt, cause: event.event === "failed" ? "recovered-work-order-failure" : null});
            if (row && !knownRuns.has(runId)) {
              row.budgetMs = stageBudget(root, order.stage);
              const startMs = Date.parse(row.startedAt), endMs = Date.parse(row.endedAt), duplicate = intervals.some(item => item.stage === order.stage && Date.parse(item.startedAt) <= endMs && Date.parse(item.endedAt) >= startMs);
              if (duplicate) { row.event = "work-order-observation"; row.eventId = `recovered:work-order-observation:${event.orderId}:${pending.attempt}`; row.timingScope = "supervisor-work-order"; row.notCountedAsStageDuration = true; }
              else intervals.push(row);
              recovered.push(row); knownRuns.add(runId);
            }
          }
          orderAttempts.delete(event.orderId);
        } else if (["deferred", "attempt-exhausted", "pre-egress-requeued", "pre-egress-infrastructure-requeued", "materialization-requeued", "cancelled"].includes(event.event)) orderAttempts.delete(event.orderId);
      }
    }
    const reasoning = path.join(directory, "reasoning-runs");
    if (fs.existsSync(reasoning)) for (const entry of fs.readdirSync(reasoning, {withFileTypes: true})) {
      if (!entry.isFile() || !entry.name.endsWith(".task.json")) continue;
      const taskFile = path.join(reasoning, entry.name), task = readDurableJson(taskFile), resultFile = taskFile.replace(/\.task\.json$/, ".result.json");
      if (String(task.episode || "").toUpperCase() !== normalized || !fs.existsSync(resultFile)) continue;
      const result = readDurableJson(resultFile), stage = STAGE_ID.test(String(task.stage || "")) ? task.stage : stageIdForRunner(root, task.stage, "");
      if (!stage || result.runId && result.runId !== task.runId) continue;
      const start = fs.statSync(taskFile).mtimeMs, end = fs.statSync(resultFile).mtimeMs;
      if (end <= start) continue;
      const durationMs = Math.round(end - start), runId = `reasoning:${task.runId}`;
      recovered.push({event: "reasoning-observation", eventId: `recovered:reasoning:${task.runId}`, episode: normalized, stage, runId, tool: `reasoning:${task.workflowStep || task.purpose || "worker"}`, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(), recordedAt: new Date(end).toISOString(), durationMs, actualMs: durationMs, status: result.ok === true ? "completed" : "failed", recovered: true, recoverySource: "reasoning-run-sidecars", timingScope: "reasoning-call"});
    }
  }

  const ledgerFiles = jobDirectories.map(({directory}) => path.join(directory, "revision_ledger.json")).filter(fs.existsSync);
  let revisionsWithoutDuration = 0;
  for (const file of ledgerFiles) {
    const ledger = readDurableJson(file);
    if (ledger.episode !== normalized || !Array.isArray(ledger.revisions)) throw new Error("revision timing evidence is malformed or bound to another episode");
    revisionsWithoutDuration += ledger.revisions.filter(row => Number.isFinite(Date.parse(row.at || ""))).length;
  }
  const rows = recovered.length ? appendStageTimingEvents(root, recovered) : [];
  return {episode: normalized, recovered: rows.filter(row => row.event === "recovered").length, reasoningObservations: rows.filter(row => row.event === "reasoning-observation").length, revisionsWithoutDuration};
}

function durationRows(root, episode) {
  const file = timingPath(root, String(episode).toUpperCase());
  return readRows(file);
}

export function summarizeStageTiming(root, episode, {nowMs = Date.now()} = {}) {
  if (!EPISODE_ID.test(String(episode || ""))) throw new Error("stage timing report requires an EP### episode");
  const normalized = String(episode).toUpperCase(), events = durationRows(root, normalized), runs = new Map(), releaseSteps = [];
  for (const row of events) {
    if (row.event === "release-step") { releaseSteps.push(row); continue; }
    if (row.event === "started") runs.set(row.runId, {...row, status: "running"});
    else if (TERMINAL.has(row.event) || row.event === "recovered") {
      const prior = runs.get(row.runId) || {};
      runs.set(row.runId, {...prior, ...row, status: row.status || row.event});
    }
  }
  const byStage = new Map();
  for (const run of runs.values()) {
    if (!STAGE_ID.test(String(run.stage || ""))) continue;
    const summary = byStage.get(run.stage) || {stage: run.stage, wallClockMs: 0, attempts: 0, failures: 0, interrupted: 0, runs: []};
    const elapsed = Number.isSafeInteger(run.durationMs) ? run.durationMs : Number.isFinite(Date.parse(run.startedAt || "")) ? Math.max(0, nowMs - Date.parse(run.startedAt)) : 0;
    summary.wallClockMs += elapsed; summary.attempts += 1;
    if (run.status === "failed") summary.failures += 1;
    if (["interrupted", "parked", "superseded"].includes(run.status)) summary.interrupted += 1;
    summary.runs.push(run); byStage.set(run.stage, summary);
  }
  const stages = Array.from({length: 30}, (_, index) => `S${String(index + 1).padStart(2, "0")}`).map(stage => byStage.get(stage) || {stage, wallClockMs: null, attempts: 0, failures: 0, interrupted: 0, runs: []});
  const topTimeSinks = stages.filter(row => row.wallClockMs != null).map(row => ({kind: "stage", name: row.stage, wallClockMs: row.wallClockMs, attempts: row.attempts}));
  for (const row of releaseSteps) topTimeSinks.push({kind: "release", name: `release:${row.step}`, wallClockMs: row.actualMs, attempts: row.attempt});
  topTimeSinks.sort((a, b) => b.wallClockMs - a.wallClockMs);
  const exceededByRun = new Map();
  for (const row of events.filter(item => item.event === "duration-budget-exceeded")) {
    const key = row.runId || row.eventId, prior = exceededByRun.get(key);
    if (!prior || (row.actualMs || 0) > (prior.actualMs || 0)) exceededByRun.set(key, row);
  }
  const budgetExceeded = [...exceededByRun.values()], alertRuns = new Set(budgetExceeded.map(row => row.runId).filter(Boolean));
  const journalFile = path.join(root, "build", "stage_journal.json");
  if (fs.existsSync(journalFile)) {
    const journal = JSON.parse(fs.readFileSync(journalFile, "utf8"));
    if (!journal.active || typeof journal.active !== "object" || Array.isArray(journal.active)) throw new Error("stage journal active map is malformed while reading timing budgets");
    for (const active of Object.values(journal.active)) {
      const stage = active?.details?.timingStageId || active?.stage;
      if (String(active?.episode || "").toUpperCase() !== normalized || !STAGE_ID.test(String(stage || "")) || alertRuns.has(active.runId)) continue;
      const budgetMs = stageBudget(root, stage), startedAt = Date.parse(active.startedAt || "");
      if (Number.isSafeInteger(budgetMs) && Number.isFinite(startedAt) && nowMs - startedAt > budgetMs) budgetExceeded.push({event: "duration-budget-exceeded", episode: normalized, stage, runId: active.runId, status: "observed", active: true, actualMs: nowMs - startedAt, budgetMs, cause: "duration-budget-exceeded"});
    }
  }
  budgetExceeded.sort((a, b) => (b.actualMs || 0) - (a.actualMs || 0));
  return {episode: normalized, generatedAt: new Date(nowMs).toISOString(), stages, topTimeSinks: topTimeSinks.slice(0, 5), releaseSteps, budgetExceeded, recoveredRuns: events.filter(row => row.event === "recovered").length, reasoningObservations: events.filter(row => row.event === "reasoning-observation").length, eventCount: events.length};
}

export function formatStageTimingReport(report) {
  const lines = [`Stage timing — ${report.episode}`, "", "| Stage | Wall clock (min) | Attempts | Failures |", "| --- | ---: | ---: | ---: |"];
  for (const row of report.stages) lines.push(`| ${row.stage} | ${row.wallClockMs == null ? "—" : (row.wallClockMs / 60000).toFixed(1)} | ${row.attempts} | ${row.failures} |`);
  lines.push("", "Top time sinks:");
  if (!report.topTimeSinks.length) lines.push("- No timing runs recorded.");
  else for (const row of report.topTimeSinks) lines.push(`- ${row.name}: ${(row.wallClockMs / 60000).toFixed(1)} min (${row.attempts} attempt${row.attempts === 1 ? "" : "s"})`);
  lines.push("", "Duration budget alerts:");
  if (!report.budgetExceeded.length) lines.push("- None.");
  else for (const row of report.budgetExceeded) lines.push(`- ${row.stage === "RELEASE" ? `release:${row.step}` : row.stage}: ${(row.actualMs / 60000).toFixed(1)} min vs ${(row.budgetMs / 60000).toFixed(1)} min (observational; not a failure)`);
  if (report.recoveredRuns || report.reasoningObservations || report.revisionRowsWithoutDuration) lines.push("", `Recovered evidence: ${report.recoveredRuns} stage run(s), ${report.reasoningObservations} reasoning-call observation(s); ${report.revisionRowsWithoutDuration || 0} revision row(s) had no duration interval.`);
  return `${lines.join("\n")}\n`;
}
