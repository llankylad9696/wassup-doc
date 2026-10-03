#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {readRepairQueue} from "./lib/automatic_repair.mjs";
import {loadFailurePolicy, resolveFailureClassification} from "./lib/failure_policy.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {summarizeStageTiming} from "./lib/stage_timing.mjs";
import {inspectPBoundary} from "./lib/p_pipeline_supervisor.mjs";
import {loadExecutionMap} from "./execution_map.mjs";

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function jobDirectories(root, policy) {
  const directories = [];
  for (const relative of [policy.intakeRoot || "production/inbox", policy.activeRoot || "production/jobs", policy.completedRoot || "production/completed"]) {
    const base = path.join(root, relative);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, {withFileTypes: true})) if (entry.isDirectory() && !entry.name.startsWith(".")) directories.push({relative, directory: path.join(base, entry.name)});
  }
  return directories;
}

function unblockFor(job, failure, policy, root) {
  const state = job.state || {};
  if (state.status === "completed") return "complete";
  if (state.status === "blocked-unknown-failure-classification") {
    return state.failureDisposition?.blockedEngineTreeHash
      ? "adopt a newer validated engine release/tree hash; the supervisor re-evaluates this stage once"
      : "adopt a validated engine release; the legacy block is re-evaluated once";
  }
  if (!failure?.classification) return state.status === "inbox" ? "ready for supervisor claim" : "supervisor can evaluate the next stage";
  let disposition;
  try { disposition = resolveFailureClassification(failure.classification, policy); }
  catch { return `UNKNOWN classification '${failure.classification}' — human review required; policy has no safe retry route`; }
  const extra = state.failureDisposition || {};
  switch (disposition.class) {
    case "transient": return extra.circuitOpen
      ? extra.nextEligibleAt ? `one circuit probe after ${extra.nextEligibleAt}; if it fails, provider-health/environment fingerprint must change (${extra.attempt || 0}/${disposition.policy.maxAttempts})` : "provider-health/environment fingerprint must change before the single half-open probe"
      : extra.nextEligibleAt ? `retry after ${extra.nextEligibleAt} (${extra.attempt || 0}/${disposition.policy.maxAttempts}); bounded exponential backoff with jitter` : "retry is scheduled with bounded exponential backoff and jitter";
    case "infrastructure": return `environment fingerprint changes (${extra.environmentFingerprint || "not recorded"}); ${extra.unblockCondition || "repair the named environment dependency"}`;
    case "input-config": return "stage input/config fingerprint changes; W65 allows one retry per stage and episode";
    case "engine-defect": {
      const repairId = failure.repairId || extra.repairId;
      const repair = repairId ? readRepairQueue(root).find(row => row.repairId === repairId) : null;
      if (repair?.status === "blocked") return `repair ${repairId} is blocked: ${repair.blocker?.message || repair.blocker?.classification || "typed blocker"}; human/authority resolution required`;
      if (repair?.status === "awaiting-engine-release") return `repair ${repairId} completed; adopt a newer validated engine release/tree hash, then the supervisor retries this stage once`;
      if (repair?.status === "retry-authorized") return `repair ${repairId} is ready for its single supervisor retry on the adopted engine hash`;
      if (repair?.status === "dispatching") return `repair ${repairId} lane is running; wait for its validated report, then adopt a newer validated engine release/tree hash`;
      return repairId ? `run npm run repair:dispatch -- --repair-id ${repairId}; active protected-engineering-repair delegation is required; validate the report, then adopt a newer validated engine release/tree hash` : "repair order is written and queued; the supervisor requires a valid repair id before dispatch";
    }
    case "creative-quality": {
      const decision = extra.creativeAuthorDecision || {};
      const routeTask = decision.taskName ? ` via ${decision.taskName}` : " for this stage";
      const queue = decision.queuePath ? ` (queue ${decision.queuePath})` : "";
      return `W62 creative-author decision${routeTask}${queue}; max ${decision.maxRounds || disposition.policy.maxRounds} rounds; current review verdict remains binding`;
    }
    case "policy-rights": return `human review required: ${extra.unblockCondition || failure.message || "resolve the policy/rights finding"}`;
    default: return state.nextAction || "follow the current typed stage route";
  }
}

export function collectAutopilotStatus({root = process.cwd(), supervisorPolicy = null, failurePolicy = null, cursor = null, executionMap: suppliedMap = null} = {}) {
  const policy = supervisorPolicy || readJson(path.join(root, "production/SUPERVISOR_POLICY.json"));
  if (!policy || typeof policy !== "object") throw new Error("production supervisor policy is missing or unreadable");
  const taxonomy = failurePolicy || loadFailurePolicy(root);
  const currentCursor = cursor || readJson(path.join(root, "build/episode_cursor.json"));
  let executionMap = suppliedMap;
  if (!executionMap) try { executionMap = loadExecutionMap(root); } catch { /* report current jobs as blocked below */ }
  const rows = [];
  for (const location of jobDirectories(root, policy)) {
    const job = readJson(path.join(location.directory, "job.json"));
    if (!job) {
      rows.push({jobId: path.basename(location.directory), episode: "—", status: "invalid-job", currentStage: "—", failureClass: "unknown", nextEligibleAt: "—", unblocks: "human inspection: job.json is unreadable"});
      continue;
    }
    const state = job.state || {};
    const failure = state.failure || job.failure || null;
    const pBoundary = job.pipelineId === "p00-p13-v1"
      ? inspectPBoundary({root, job, map: executionMap}) : null;
    const stage = job.pipelineId === "p00-p13-v1"
      ? (pBoundary?.stage?.id || "—")
      : failure?.stage || state.currentStage || state.nextStage || state.lastProgressStage ||
        (currentCursor?.episode === job.episode ? currentCursor.stage?.id : null) || "—";
    let failureClass = failure?.classification || "—";
    if (failureClass !== "—") {
      try { failureClass = `${failureClass} (${resolveFailureClassification(failureClass, taxonomy).class})`; }
      catch { failureClass = `${failureClass} (UNKNOWN — fail closed)`; }
    }
    let nextEligibleAt = state.deferredWorker?.nextEligibleAt || state.blockedExternal?.nextProbeAt || state.failureDisposition?.nextEligibleAt || state.nextEligibleAt || "—";
    if (state.status === "blocked-unknown-failure-classification") {
      nextEligibleAt = state.failureDisposition?.blockedEngineTreeHash ? "after newer adopted engine release" : "on first adopted engine release (legacy block)";
    }
    if (nextEligibleAt === "—" && failure?.classification) {
      try {
        const kind = resolveFailureClassification(failure.classification, taxonomy).class;
        if (kind === "engine-defect") {
          const repair = readRepairQueue(root).find(row => row.repairId === failure.repairId || row.repairId === state.failureDisposition?.repairId);
          nextEligibleAt = repair?.status === "awaiting-engine-release" ? "after newer validated engine release adoption" : repair?.status === "blocked" ? "human/authority resolution required" : "after repair report and newer release adoption";
        } else if (kind === "infrastructure") nextEligibleAt = "when the environment fingerprint changes";
        else if (kind === "input-config") nextEligibleAt = "when stage input/config fingerprint changes";
        else if (kind === "creative-quality") nextEligibleAt = state.status === "blocked-human-review" ? "human review" : "when W62 route/cooldown is eligible";
      } catch { nextEligibleAt = "fail-closed: unknown classification"; }
    }
    rows.push({
      jobId: job.jobId || path.basename(location.directory),
      episode: job.episode || "—",
      status: state.status || "inbox",
      currentStage: stage,
      failureClass,
      nextEligibleAt,
      unblocks: pBoundary?.blocker ? `P pipeline blocked: ${pBoundary.blocker}` : unblockFor(job, failure, taxonomy, root),
      location: location.relative,
    });
  }
  if (currentCursor?.episode) {
    const episode = episodeFrom(root, currentCursor.episode);
    if (episode) {
      const timing = summarizeStageTiming(root, episode), top = timing.topTimeSinks[0];
      if (top) rows.push({jobId: `timing-summary-${episode}`, episode, status: "timing-summary", currentStage: top.name, failureClass: "observational", nextEligibleAt: "—", unblocks: `top time sink ${(top.wallClockMs / 60000).toFixed(1)} min across ${top.attempts} attempt(s)`});
      for (const alert of timing.budgetExceeded.slice(0, 10)) rows.push({jobId: `duration-budget-${alert.stage === "RELEASE" ? alert.step : alert.stage}-${alert.runId || alert.releaseId || "active"}`, episode, status: "duration-budget-exceeded", currentStage: alert.stage === "RELEASE" ? `release:${alert.step}` : alert.stage, failureClass: "observational; not a failure", nextEligibleAt: "—", unblocks: `${(alert.actualMs / 60000).toFixed(1)} min actual vs ${(alert.budgetMs / 60000).toFixed(1)} min budget; top time sink ${top?.name || "none"}`});
    }
  }
  return rows.sort((a, b) => a.episode.localeCompare(b.episode) || a.jobId.localeCompare(b.jobId));
}

export function formatAutopilotStatus(rows) {
  if (!rows.length) return "No production jobs.\n";
  const columns = [
    ["Job", "jobId"], ["Episode", "episode"], ["Status", "status"], ["Stage", "currentStage"],
    ["Failure class", "failureClass"], ["Next eligible", "nextEligibleAt"], ["Unblocks when", "unblocks"],
  ];
  const widths = columns.map(([label, key]) => Math.min(56, Math.max(label.length, ...rows.map(row => String(row[key] || "").length))));
  const render = values => values.map((value, index) => String(value || "").replaceAll("\n", " ").slice(0, widths[index]).padEnd(widths[index])).join(" | ");
  return `${render(columns.map(row => row[0]))}\n${widths.map(width => "-".repeat(width)).join("-+-")}\n${rows.map(row => render(columns.map(([, key]) => row[key]))).join("\n")}\n`;
}

function main() {
  const rows = collectAutopilotStatus({root: path.resolve(process.argv[2] || process.cwd())});
  if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
  else process.stdout.write(formatAutopilotStatus(rows));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) { console.error(`autopilot:status: ${error.message}`); process.exitCode = 1; }
}
