#!/usr/bin/env node
// Work pulse (user 2026-10-26: "add a pulse that watches the work being done to always make sure it is moving as intended and
// working"). The engine pulse (build/tools/lib/engine_pulse.mjs) watches production stages; this watches the BUILD work itself:
// every running lane and long director job. 2026-10-26 incidents it would have caught: W751d ran ~10 h in a sandbox without network
// (364/449 catalog items failed licence localization for environmental reasons) and re-ran the affected suite 12 times; for ~2 h only
// one lane ran while a ready, file-disjoint order (W770) waited behind a dependency that did not exist.
// --watch exits (printing the alerts) as soon as a new alert appears, so a background run re-invokes the director.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {evaluateCriticalPath} from "./critical_path.mjs";

export const WORK_PULSE_POLICY = Object.freeze({
  // Basis: lane logs append continuously while Codex works; 20 min of silence outside a declared quota wait has always meant a
  // hung lane (2026-10-02 1.5 h S12 loss; 2026-10-26 W760/W755a quota deaths).
  stallMinutes: 20,
  // Basis: measured lane durations 2026-10-26 (facts 40-60 min, implementation 1-3 h); budget = about 2x the observed upper end.
  budgetMinutesByKind: {facts: 120, mechanical: 120, review: 120, diagnosis: 180, design: 180, integration: 240, implementation: 300, complex: 360, architecture: 360},
  defaultBudgetMinutes: 300,
  // Basis: a converging lane runs the affected suite 2-4 times; W751d ran it 12 times without converging.
  maxSuiteRuns: 6,
  // Environment failure signatures in the log tail (sandbox without network, denied writes); W751d's tail repeated them.
  envFailurePattern: /getaddrinfo|ENOTFOUND|EAI_AGAIN|network is unreachable|net::ERR_[A-Z_]+|blocked by policy|sandbox denied|EACCES|operation not permitted/gi,
  envFailureThreshold: 15,
  envTailBytes: 400_000,
  // Basis: six disjoint lanes is the MANDATE ceiling; fewer running while ready orders wait is lost time.
  maxLanes: 6,
  recentOrderDays: 3,
  // Basis: the director commits or collects at least hourly while work is in flight; no lane and no commit for 45 min = idle.
  directorIdleMinutes: 45,
  // A director foreground/background job (e.g. an affected-suite run) older than this is reported.
  longJobMinutes: 90,
  realertMinutes: 60,
  intervalSeconds: 300,
  // Basis (user 2026-10-26, "is the pulse making sure we are always working as a top professional"): W772 named four provider
  // qualifications that only a networked run in main can do, and nothing ran them because they never became orders. Every blocker a
  // collected facts report names is transcribed to this ledger with an owner; facts reports older than this are not re-checked.
  blockersFile: "plan/blockers.json",
  factsLedgerDays: 7,
});

// Long director jobs worth watching: any engine/director tool or session scratch script run from the main checkout (suite runs,
// catalog intake/qualification, releases, live qualifications, storage purges); long-lived watchers are not jobs.
const JOB_PATTERN = /affected_tests\.mjs|qualify_catalog_items\.mjs|build_catalog_index\.mjs|engine_release\.mjs|ship_release\.[A-Za-z0-9.]*sh|build[\\/]tools[\\/][\w./\\-]+\.mjs|plan[\\/]tools[\\/][\w./\\-]+\.mjs|[\\/]scratchpad[\\/][\w./\\-]+\.m?js/;
// The production autopilot supervisor (stage_runner production-autopilot -> autopilot.mjs --watch) is meant to stay up for days.
const DAEMON_PATTERN = /work_pulse\.mjs|engine_pulse_sidecar\.mjs|claude_bridge\.mjs\s+(?:--)?watch|autopilot\.mjs\s+--watch|production-autopilot/;
const BLOCKER_STATUSES = new Set(["open", "ordered", "running", "waiting", "done"]);
const minutes = ms => Math.round(ms / 60000);
const readText = file => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
function tail(file, bytes) {
  try {
    const size = fs.statSync(file).size, fd = fs.openSync(file, "r"), length = Math.min(bytes, size), buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length); fs.closeSync(fd); return buffer.toString("utf8");
  } catch { return ""; }
}
function countMatches(text, pattern) { return (text.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`)) || []).length; }

/** Running lane dispatchers from the OS process list: bash running a lane.sh snapshot with an order path. */
export function listLaneProcesses() {
  if (process.platform !== "win32") {
    const out = execFileSync("ps", ["-eo", "pid,args"], {encoding: "utf8", windowsHide: true});
    return out.split(/\r?\n/).map(line => line.match(/^\s*(\d+)\s+(.*)$/)).filter(Boolean).map(([, pid, cmd]) => ({pid: Number(pid), cmd}));
  }
  const script = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'lane\\.[A-Za-z0-9]+\\.sh|${JOB_PATTERN.source.replaceAll("'", "''")}' } | ForEach-Object { "$($_.ProcessId)\`t$($_.CreationDate.ToString('o'))\`t$($_.CommandLine)" }`;
  const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {encoding: "utf8", windowsHide: true});
  return out.split(/\r?\n/).filter(Boolean).map(line => { const [pid, created, ...rest] = line.split("\t"); return {pid: Number(pid), createdAt: Date.parse(created), cmd: rest.join("\t")}; });
}

function orderKind(orderFile) {
  const match = readText(orderFile).match(/^Kind:\s*([a-z]+)/m);
  return match ? match[1] : null;
}

function quotaWaitUntil(logTail) {
  const lines = logTail.split(/\r?\n/).filter(line => line.startsWith("[lane]"));
  const last = lines.at(-1) || "";
  const match = last.match(/waiting until (\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})/);
  return match ? Date.parse(match[1].replace(" ", "T")) : null;
}

/** One pulse over the repo: returns {checkedAt, lanes, jobs, undispatched, alerts}. */
export function runWorkPulse({root, now = Date.now(), processes = listLaneProcesses(), policy = WORK_PULSE_POLICY, lastCommitAt = null, criticalPathCheck = evaluateCriticalPath} = {}) {
  const ordersDir = path.join(root, "plan", "orders"), alerts = [], lanes = [];
  const laneProcs = processes.filter(row => /lane\.[A-Za-z0-9]+\.sh/.test(row.cmd)), seenLanes = new Set();
  // One lane can show several matching processes (wrapper shell and lane script); report each order once, oldest first.
  for (const proc of [...laneProcs].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
    const match = proc.cmd.match(/plan\/orders\/([A-Za-z0-9]+)\/\1\.md/);
    if (!match || seenLanes.has(match[1])) continue;
    seenLanes.add(match[1]);
    const id = match[1], dir = path.join(ordersDir, id), log = path.join(dir, "lane.log");
    let stat = null; try { stat = fs.statSync(log); } catch { /* lane has not written its log yet */ }
    const startedAt = Number.isFinite(proc.createdAt) ? proc.createdAt : stat?.birthtimeMs ?? now;
    const kind = orderKind(path.join(dir, `${id}.md`));
    const budget = policy.budgetMinutesByKind[kind] ?? policy.defaultBudgetMinutes;
    const logTail = stat ? tail(log, policy.envTailBytes) : "";
    const fullLog = stat && stat.size < 200_000_000 ? readText(log) : logTail;
    // Executed suite commands only (Codex exec lines or a bare command line); report/diff text that quotes the command is not a run.
    const suiteRuns = countMatches(fullLog, /^(?:(?:"[^"\n]*"|\S+)\s+-(?:Command|lc|c)\s+'[^'\n]*|(?:\$\s*)?)npm(?:\.cmd)? run test:affected/gm);
    // Diff/patch lines (+/- prefixed) quote source code (e.g. an EACCES error-code set), not failures the lane hit.
    const envHits = countMatches(logTail.split("\n").filter(line => !/^[+-](?![+-])/.test(line)).join("\n"), policy.envFailurePattern);
    const waitUntil = quotaWaitUntil(logTail);
    const silentMin = stat ? minutes(now - stat.mtimeMs) : minutes(now - startedAt);
    const lane = {id, pid: proc.pid, kind, elapsedMin: minutes(now - startedAt), budgetMin: budget, logBytes: stat?.size ?? 0, silentMin, suiteRuns, envHits,
      quotaWaitUntil: waitUntil ? new Date(waitUntil).toISOString() : null};
    lanes.push(lane);
    // A director pause (plan/orders/<id>/PAUSED.md: process tree suspended so another lane gets the machine) mutes stall and
    // overrun for 6 h; the elapsed time it reports still includes the pause.
    const pauseFile = path.join(ordersDir, id, "PAUSED.md"), pauseAgeH = fs.existsSync(pauseFile) ? (now - fs.statSync(pauseFile).mtimeMs) / 3_600_000 : null;
    if (pauseAgeH !== null && pauseAgeH < 6) { lane.pausedBy = readText(pauseFile).split("\n")[0].slice(0, 120); continue; }
    const waiting = waitUntil && waitUntil > now;
    if (!waiting && silentMin >= policy.stallMinutes) alerts.push({key: `stall:${id}`, severity: "high", lane: id, message: `lane ${id} has written nothing for ${silentMin} min (stall threshold ${policy.stallMinutes})`});
    if (lane.elapsedMin >= budget) alerts.push({key: `overrun:${id}`, severity: "high", lane: id, message: `lane ${id} (${kind || "unknown kind"}) has run ${lane.elapsedMin} min, over its ${budget} min budget: check it is converging or take it over`});
    if (suiteRuns > policy.maxSuiteRuns) alerts.push({key: `loop:${id}`, severity: "high", lane: id, message: `lane ${id} has run the affected suite ${suiteRuns} times (limit ${policy.maxSuiteRuns}): likely not converging`});
    if (envHits >= policy.envFailureThreshold) alerts.push({key: `env:${id}`, severity: "high", lane: id, message: `lane ${id} log tail shows ${envHits} environment failure signatures (network/permission): its results may be environmental, not real`});
  }
  // Long director jobs (affected-suite runs outside lanes).
  // Director jobs only: the node process itself (not shell wrappers) running in the main checkout (lane suites live in .worktrees).
  // Lane orders run `test:affected -- --base HEAD` inside their worktree; the process list has no cwd, so that form is the lane's.
  const jobs = processes.filter(row => JOB_PATTERN.test(row.cmd) && !DAEMON_PATTERN.test(row.cmd) && /^(?:"[^"]*node(?:\.exe)?"|node(?:\.exe)?)\s/i.test(row.cmd) && !/\.worktrees/.test(row.cmd)
    && !/affected_tests\.mjs --base HEAD/.test(row.cmd) && Number.isFinite(row.createdAt)).map(row => ({pid: row.pid, ageMin: minutes(now - row.createdAt), cmd: row.cmd.slice(0, 160)}));
  // A job owned by a running ledger row with a declared budgetMin (e.g. the gated update, ~5 h) alerts only past that budget.
  const declared = declaredJobBudgets(root, policy);
  for (const job of jobs) {
    const owned = declared.find(row => job.cmd.includes(row.job));
    const limit = owned ? owned.budgetMin : policy.longJobMinutes;
    if (job.ageMin >= limit) alerts.push({key: `job:${job.pid}`, severity: "medium", message: `job ${job.pid} has run ${job.ageMin} min${owned ? `, over its declared ${limit} min budget (ledger ${owned.id})` : ""}: ${job.cmd}`});
  }
  const blockers = blockerAlerts({root, now, policy, alerts, jobs});
  // Orders written recently that no lane has started and nobody collected.
  const running = new Set(lanes.map(lane => lane.id)), undispatched = [];
  for (const id of fs.existsSync(ordersDir) ? fs.readdirSync(ordersDir) : []) {
    const dir = path.join(ordersDir, id), order = path.join(dir, `${id}.md`);
    if (!/^W\d+[a-z]*$/.test(id) || !fs.existsSync(order) || running.has(id)) continue;
    const ageDays = (now - fs.statSync(order).mtimeMs) / 86_400_000;
    if (ageDays > policy.recentOrderDays) continue;
    if (["lane.log", "COLLECTED", "report.md", "lane_summary.md", "lane-summary.md"].some(name => fs.existsSync(path.join(dir, name)))) continue;
    const startFrom = (readText(order).match(/^START FROM:\s*(.*)$/m) || [])[1] || "";
    // "START FROM: HEAD after W781 and W786 are collected": held while every named order is still running as a lane; a named order
    // that is neither running nor collected is stuck, so the waiting order alerts as before.
    const after = /\bafter\b/i.test(startFrom) ? [...new Set(startFrom.match(/\bW\d+[a-z]*\b/g) || [])].filter(dep => dep !== id) : [];
    const pendingDeps = after.filter(dep => !fs.existsSync(path.join(ordersDir, dep, "COLLECTED")));
    const held = pendingDeps.length > 0 && pendingDeps.every(dep => running.has(dep));
    // A director hold (plan/orders/<id>/HELD.md, first line = reason, e.g. machine capacity) is respected for 6 h, then alerts again.
    const holdFile = path.join(dir, "HELD.md"), holdAgeH = fs.existsSync(holdFile) ? (now - fs.statSync(holdFile).mtimeMs) / 3_600_000 : null;
    const directorHold = holdAgeH !== null && holdAgeH < 6 ? [`director-hold: ${readText(holdFile).split("\n")[0].slice(0, 120)}`] : null;
    undispatched.push({id, startFrom: startFrom.slice(0, 200), ...(held ? {heldBy: pendingDeps} : directorHold ? {heldBy: directorHold} : {})});
  }
  const waitingOrders = undispatched.filter(row => !row.heldBy);
  if (waitingOrders.length && lanes.length < policy.maxLanes)
    alerts.push({key: `occupancy:${waitingOrders.map(row => row.id).join(",")}`, severity: "medium", message: `${lanes.length}/${policy.maxLanes} lanes running while ${waitingOrders.length} recent order(s) wait: ${waitingOrders.map(row => `${row.id} [${row.startFrom}]`).join("; ")}`});
  if (!lanes.length && !jobs.length && Number.isFinite(lastCommitAt) && minutes(now - lastCommitAt) >= policy.directorIdleMinutes)
    alerts.push({key: "idle", severity: "high", message: `no lane or job running and no commit for ${minutes(now - lastCommitAt)} min: the build is idle`});
  // Critical path (user 2026-10-28): overrun, unrecorded DONE evidence, unstarted current checkpoint, off-path lanes.
  let criticalPath = null;
  try { criticalPath = criticalPathCheck({root, now, runningLanes: lanes.map(lane => lane.id)}); alerts.push(...criticalPath.alerts); }
  catch (error) { alerts.push({key: "critical-path", severity: "high", message: `critical path unreadable: ${error.message}`}); }
  return {schemaVersion: "WorkPulseV1", checkedAt: new Date(now).toISOString(), lanes, jobs, undispatched, blockers, criticalPath: criticalPath?.current ?? null, alerts};
}

function declaredJobBudgets(root, policy) {
  let rows;
  try { rows = JSON.parse(fs.readFileSync(path.join(root, policy.blockersFile), "utf8"))?.blockers; } catch { return []; }
  return (Array.isArray(rows) ? rows : []).filter(row => row?.status === "running" && String(row.job || "").trim() && Number.isFinite(row.budgetMin) && row.budgetMin > 0)
    .map(row => ({id: String(row.id), job: String(row.job), budgetMin: row.budgetMin}));
}

/** Every named blocker has an owner: an order, a running job, a stated wait, or done. A missing or malformed ledger fails closed. */
function blockerAlerts({root, now, policy, alerts, jobs}) {
  const file = path.join(root, policy.blockersFile), ordersDir = path.join(root, "plan", "orders");
  let ledger;
  try { ledger = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { alerts.push({key: "blockers-ledger", severity: "high", message: `${policy.blockersFile} is missing or unreadable (${error.code || error.message}): named blockers have no owner record`}); return []; }
  const rows = Array.isArray(ledger?.blockers) ? ledger.blockers : null;
  if (ledger?.schemaVersion !== "BuildBlockersV1" || !rows) { alerts.push({key: "blockers-ledger", severity: "high", message: `${policy.blockersFile} is not a BuildBlockersV1 ledger`}); return []; }
  const summary = [];
  for (const row of rows) {
    const id = String(row?.id || "?"), status = BLOCKER_STATUSES.has(row?.status) ? row.status : "open";
    summary.push({id, status, source: row?.source || null});
    const orderDir = row?.order ? path.join(ordersDir, row.order) : null;
    let problem = null;
    if (status === "open") problem = "has no order, job or stated wait";
    else if (status === "ordered" && (!orderDir || !fs.existsSync(path.join(orderDir, `${row.order}.md`)))) problem = `names order ${row?.order || "(none)"}, which does not exist`;
    else if (status === "ordered" && fs.existsSync(path.join(orderDir, "COLLECTED"))) problem = `its order ${row.order} is collected: mark it done or re-open it with what remains`;
    else if (status === "running" && !jobs.some(job => row?.job && job.cmd.includes(row.job))) problem = `is marked running but no job matching "${row?.job || ""}" is running`;
    else if (status === "waiting" && !String(row?.waitingOn || "").trim()) problem = "is waiting without saying on what";
    if (problem) alerts.push({key: `blocker:${id}`, severity: status === "open" ? "high" : "medium", message: `blocker ${id} (${row?.source || "no source"}) ${problem}: ${String(row?.summary || "").slice(0, 160)}`});
  }
  // A collected facts report whose blockers were never transcribed is the gap this ledger exists for.
  const sources = new Set(rows.map(row => String(row?.source || "").split(/[ #:]/)[0]));
  for (const id of fs.existsSync(ordersDir) ? fs.readdirSync(ordersDir) : []) {
    const facts = path.join(ordersDir, id, "facts.md"), collected = path.join(ordersDir, id, "COLLECTED");
    if (!/^W\d+[a-z]*$/.test(id) || !fs.existsSync(facts) || !fs.existsSync(collected)) continue;
    if ((now - fs.statSync(collected).mtimeMs) / 86_400_000 > policy.factsLedgerDays || sources.has(id)) continue;
    alerts.push({key: `facts-unledgered:${id}`, severity: "high", message: `collected facts report ${id} has no rows in ${policy.blockersFile}: transcribe its blockers (or one row saying it named none)`});
  }
  return summary;
}

/** Alerts not raised in the last realertMinutes (by key); updates the ack ledger. */
export function newAlerts(report, ackFile, {now = Date.now(), policy = WORK_PULSE_POLICY} = {}) {
  let ack = {};
  try { ack = JSON.parse(fs.readFileSync(ackFile, "utf8")); } catch { ack = {}; }
  const fresh = report.alerts.filter(alert => !ack[alert.key] || now - ack[alert.key] >= policy.realertMinutes * 60000);
  for (const alert of fresh) ack[alert.key] = now;
  fs.mkdirSync(path.dirname(ackFile), {recursive: true});
  fs.writeFileSync(ackFile, `${JSON.stringify(ack)}\n`);
  return fresh;
}

function lastCommitAt(root) {
  try { return Number(execFileSync("git", ["-C", root, "log", "-1", "--format=%ct"], {encoding: "utf8", windowsHide: true}).trim()) * 1000; } catch { return null; }
}

async function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const watch = argv.includes("--watch"), intervalIndex = argv.indexOf("--interval");
  const interval = intervalIndex >= 0 ? Number(argv[intervalIndex + 1]) : WORK_PULSE_POLICY.intervalSeconds;
  const statusFile = path.join(root, ".tmp", "work_pulse.json"), logFile = path.join(root, ".tmp", "work_pulse.log"), ackFile = path.join(root, ".tmp", "work_pulse_ack.json");
  for (;;) {
    const report = runWorkPulse({root, lastCommitAt: lastCommitAt(root)});
    fs.mkdirSync(path.dirname(statusFile), {recursive: true});
    fs.writeFileSync(statusFile, `${JSON.stringify(report, null, 2)}\n`);
    fs.appendFileSync(logFile, `${report.checkedAt} lanes=${report.lanes.map(l => `${l.id}:${l.elapsedMin}m/${l.silentMin}s`).join(",") || "-"} alerts=${report.alerts.length}\n`);
    const fresh = newAlerts(report, ackFile);
    if (!watch || fresh.length) {
      process.stdout.write(`${JSON.stringify({checkedAt: report.checkedAt, lanes: report.lanes, jobs: report.jobs, alerts: watch ? fresh : report.alerts}, null, 2)}\n`);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, interval * 1000));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(error => { process.stderr.write(`work pulse failed: ${error.message}\n`); process.exitCode = 1; });
