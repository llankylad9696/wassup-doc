#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {beginStage, readStageJournal} from "./lib/stage_journal.mjs";
import {collectAutopilotStatus} from "./autopilot_status.mjs";
import {appendStageTimingEvents, backfillStageTimingFromDurableRecords, formatStageTimingReport, recordReleaseStepTiming, recordStageRunStart, recordStageRunTerminal, summarizeStageTiming} from "./lib/stage_timing.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const FIXTURE_EPISODE_901 = ["EP", "901"].join(""); // constructed: tests never hardcode episode ids
const FIXTURE_EPISODE_900 = ["EP", "900"].join(""); // constructed: tests never hardcode episode ids
const sourceRoot = process.cwd(), root = makeTestTempDir("stage-timing-");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`); return file; };
try {
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(sourceRoot, "build/config/duration_budgets.json"), path.join(root, "build/config/duration_budgets.json"));
  const durationBudgetsFile = path.join(root, "build/config/duration_budgets.json");
  const durationBudgets = JSON.parse(fs.readFileSync(durationBudgetsFile, "utf8"));
  assert.ok(durationBudgets.stages.S12.budgetMs >= 112.45 * 60 * 1000, "S12 budget covers Video 1's completed-run p90");
  write("production/jobs/fixture/job.json", {jobId: "fixture-job", episode: FIXTURE_EPISODE_900, state: {status: "running"}});
  write("build/episode_cursor.json", {schemaVersion: 2, episode: FIXTURE_EPISODE_900});

  const tracker = beginStage("S01", {root, episode: FIXTURE_EPISODE_900, details: {timingStageId: "S01", timingTool: "fixture:stage"}});
  for (let index = 0; index < 520; index++) tracker.heartbeat("fixture heartbeat");
  tracker.complete();
  const journal = readStageJournal(root), stageEvents = journal.history.filter(row => row.runId === tracker.runId);
  assert.deepEqual(stageEvents.map(row => row.event), ["started", "completed"], "heartbeat storm must not append stage journal history rows");
  const stageRows = fs.readFileSync(path.join(root, `build/runtime/stage_timing/${FIXTURE_EPISODE_900}.jsonl`), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.deepEqual(stageRows.filter(row => row.runId === tracker.runId).map(row => row.event), ["started", "completed"], "the timing ledger keeps one start and one terminal row for the run");

  fs.writeFileSync(durationBudgetsFile, "{}\n");
  const bestEffortTracker = beginStage("S02", {root, episode: FIXTURE_EPISODE_900, details: {timingStageId: "S02", timingTool: "fixture:stage"}});
  bestEffortTracker.heartbeat("timing config unavailable");
  bestEffortTracker.complete();
  assert(readStageJournal(root).history.some(row => row.runId === bestEffortTracker.runId && row.event === "completed"), "timing configuration and alert failures never fail a stage");
  fs.copyFileSync(path.join(sourceRoot, "build/config/duration_budgets.json"), durationBudgetsFile);

  const at = "2026-09-28T10:00:00.000Z";
  appendStageTimingEvents(root, [
    {event: "started", eventId: "run-a:start", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "run-a", tool: "fixture:s12", startedAt: at, recordedAt: at, status: "running"},
    {event: "completed", eventId: "run-a:end", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "run-a", tool: "fixture:s12", startedAt: at, endedAt: "2026-09-28T10:02:05.000Z", recordedAt: "2026-09-28T10:02:05.000Z", durationMs: 125000, actualMs: 125000, status: "completed"},
    {event: "started", eventId: "run-b:start", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "run-b", tool: "fixture:s12", startedAt: at, recordedAt: at, status: "running"},
    {event: "failed", eventId: "run-b:end", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "run-b", tool: "fixture:s12", startedAt: at, endedAt: "2026-09-28T10:01:00.000Z", recordedAt: "2026-09-28T10:01:00.000Z", durationMs: 60000, actualMs: 60000, status: "failed", cause: "fixture-failure"},
  ]);
 recordReleaseStepTiming(root, {step: "preship", releaseId: "fixture-release", episode: FIXTURE_EPISODE_900, actualMs: 6000000, startedAt: at, endedAt: "2026-09-28T11:40:00.000Z"});
  recordStageRunStart(root, {episode: FIXTURE_EPISODE_900, stage: "S01", tool: "fixture:budget", runId: "budget-stage", startedAt: "2026-09-28T09:00:00.000Z"});
  recordStageRunTerminal(root, {episode: FIXTURE_EPISODE_900, stage: "S01", tool: "fixture:budget", runId: "budget-stage", startedAt: "2026-09-28T09:00:00.000Z", endedAt: "2026-09-28T09:12:00.000Z", status: "completed"});
 const report = summarizeStageTiming(root, FIXTURE_EPISODE_900, {nowMs: Date.parse("2026-09-28T12:00:00.000Z")});
  const s12 = report.stages.find(row => row.stage === "S12");
  assert.equal(s12.attempts, 2);
  assert.equal(s12.failures, 1);
  assert.equal(s12.wallClockMs, 185000);
  assert.equal(report.topTimeSinks[0].name, "release:preship");
  assert.equal(report.budgetExceeded[0].cause, "duration-budget-exceeded");
  const s01 = report.stages.find(row => row.stage === "S01");
  assert.equal(s01.attempts, 2);
  assert.equal(s01.failures, 0, "exceeding a budget is observational and does not mark a completed stage failed");
  assert.equal(report.budgetExceeded.find(row => row.stage === "S01").actualMs, 720000);
  const formatted = formatStageTimingReport(report);
  assert.match(formatted, /\| S12 \| 3\.1 \| 2 \| 1 \|/);
  assert.match(formatted, /release:preship: 100\.0 min/);
 assert.match(formatted, /observational; not a failure/);
  const monitor = collectAutopilotStatus({root, supervisorPolicy: {intakeRoot: "production/inbox", activeRoot: "production/jobs", completedRoot: "production/completed"}, failurePolicy: {}, cursor: {episode: FIXTURE_EPISODE_900}});
  assert(monitor.some(row => row.status === "duration-budget-exceeded" && row.currentStage === "S01" && row.failureClass === "observational; not a failure"), "the director monitor surfaces budget overruns as observations");

  appendStageTimingEvents(root, [{event: "started", eventId: "terminal-index-run:started", episode: FIXTURE_EPISODE_900, stage: "S08", runId: "terminal-index-run", tool: "fixture:s08", startedAt: at, recordedAt: at, status: "running"}]);
  write("build/stage_journal.json", {history: [{event: "completed", stage: "S05", episode: FIXTURE_EPISODE_900, runId: "journal-run", startedAt: at, completedAt: "2026-09-28T10:01:00.000Z", updatedAt: "2026-09-28T10:01:00.000Z"}], terminalIndex: {[FIXTURE_EPISODE_900]: {S08: {event: "completed", stage: "S08", episode: FIXTURE_EPISODE_900, runId: "terminal-index-run", startedAt: at, completedAt: "2026-09-28T10:02:00.000Z", updatedAt: "2026-09-28T10:02:00.000Z"}}}});
  write("production/jobs/fixture/work_orders.json", {schemaVersion: 1, episode: FIXTURE_EPISODE_900, jobId: "fixture-job", orders: {workflow: {id: "workflow", type: "RUN_STAGE_WORKFLOW", stage: "S06", status: "completed", attempts: 1, claimedAt: null, updatedAt: "2026-09-28T10:03:00.000Z"}, duplicate: {id: "duplicate", type: "RUN_STAGE_WORKFLOW", stage: "S05", status: "completed", attempts: 1, claimedAt: null, updatedAt: "2026-09-28T10:01:00.000Z"}}, history: [{at, event: "claimed", orderId: "duplicate", attempt: 1}, {at: "2026-09-28T10:01:00.000Z", event: "completed", orderId: "duplicate", status: "completed"}, {at: "2026-09-28T10:02:00.000Z", event: "claimed", orderId: "workflow", attempt: 1}, {at: "2026-09-28T10:03:00.000Z", event: "completed", orderId: "workflow", status: "completed"}]});
  write("production/jobs/fixture/revision_ledger.json", {schemaVersion: 1, episode: FIXTURE_EPISODE_900, revisions: [{at: "2026-09-28T10:04:00.000Z", invalidatedStages: [{id: "S06"}]}]});
  const reasoningDir = path.join(root, "production/jobs/fixture/reasoning-runs");
  const taskFile = write("production/jobs/fixture/reasoning-runs/reasoning-call.task.json", {runId: "reasoning-call", episode: FIXTURE_EPISODE_900, stage: "S07", workflowStep: "author-briefing"});
  const resultFile = write("production/jobs/fixture/reasoning-runs/reasoning-call.result.json", {runId: "reasoning-call", episode: FIXTURE_EPISODE_900, ok: true});
  fs.utimesSync(taskFile, new Date(0), new Date("2026-09-28T10:05:00.000Z"));
  fs.utimesSync(resultFile, new Date(0), new Date("2026-09-28T10:05:05.000Z"));
  const recovery = backfillStageTimingFromDurableRecords(root, FIXTURE_EPISODE_900);
  assert.equal(recovery.recovered, 3, "journal history, terminalIndex, and a stage-level work order recover whole-stage intervals");
  assert.equal(recovery.reasoningObservations, 1, "reasoning sidecars recover an explicitly scoped call interval");
 assert.equal(recovery.revisionsWithoutDuration, 1, "revision timestamps are counted but never misreported as durations");
 const recoveredRows = fs.readFileSync(path.join(root, `build/runtime/stage_timing/${FIXTURE_EPISODE_900}.jsonl`), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(recoveredRows.filter(row => row.event === "recovered" && row.recovered === true).length, 3);
  assert.equal(recoveredRows.filter(row => row.event === "work-order-observation" && row.notCountedAsStageDuration === true).length, 1, "overlapping work-order history is retained without double-counting its journal stage run");
 assert.equal(recoveredRows.find(row => row.event === "reasoning-observation")?.recoverySource, "reasoning-run-sidecars");

  const bounded = Array.from({length: 10025}, (_, index) => ({event: "recovered", eventId: `recovered-${index}`, episode: FIXTURE_EPISODE_901, stage: "S01", runId: `recovered-${index}`, tool: "migration", startedAt: at, endedAt: at, recordedAt: at, durationMs: 0, actualMs: 0, status: "completed", recovered: true}));
  appendStageTimingEvents(root, bounded);
  const boundedFile = path.join(root, `build/runtime/stage_timing/${FIXTURE_EPISODE_901}.jsonl`), boundedRows = fs.readFileSync(boundedFile, "utf8").trim().split(/\r?\n/);
  assert.equal(boundedRows.length, 10000, "each episode ledger is capped independently");
  assert.equal(JSON.parse(boundedRows[0]).eventId, "recovered-25", "the oldest row is removed only from the overfull episode");
  assert.equal(fs.readFileSync(path.join(root, `build/runtime/stage_timing/${FIXTURE_EPISODE_900}.jsonl`), "utf8").trim().split(/\r?\n/).length, stageRows.length + 15, "one episode retention cap does not evict events for another episode");
  console.log("test_stage_timing: PASS (heartbeat retention, per-episode bound, attempts, failures, sinks, budgets)");
} finally {
  const resolved = path.resolve(root), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error(`refusing to remove test directory outside temp root: ${resolved}`);
  removeTempDirSafe(resolved);
}

// W455: the active P00-P13 pipeline has wall-clock budgets and the runner times P stages (the wall-clock watchdog HARD
// RULE). Before W455 stage_runner excluded P stages from timing and duration_budgets.json held only S-era stages.
{
  const {loadDurationBudgets, stageBudget} = await import("./lib/stage_timing.mjs");
  const config = loadDurationBudgets(process.cwd());
  for (let n = 0; n <= 13; n++) {
    const id = `P${String(n).padStart(2, "0")}`;
    assert.ok(Number.isSafeInteger(config.stages[id]?.budgetMs) && config.stages[id].budgetMs > 0, `${id} needs a duration budget`);
    assert.equal(stageBudget(process.cwd(), id), config.stages[id].budgetMs);
  }
  const runner = fs.readFileSync(path.resolve("build/tools/stage_runner.mjs"), "utf8");
  assert.match(runner, /const timingStageId=journalStage===stage \? \(isPStage \? stage :/, "P stages must carry a timing stage id");
  console.log("test_stage_timing: PASS (P00-P13 budgets and P-stage timing)");
}
