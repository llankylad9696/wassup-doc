import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {loadCoverageFeedback, loadCoverageFeedbackPolicy, sourceSpansHash} from "./coverage_feedback.mjs";
import {REOPEN_CAUSES, readReopenLedger, readReplacementFlags} from "./p_replacement_flags.mjs";
import {reopenPStages} from "./p_engine_rebind.mjs";

// W515: automatic recovery for the two COVERAGE_BLOCKs that name their own fix instead of parking the job as repair-required.
//   P10 "replacement required" (media with an overlay that cannot be removed without cutting the subject, W513) -> reopen P08, which replaces the flagged media
//   P06 COVERAGE_BLOCK with fresh CoverageFeedbackV1 replan requests (W512)                                   -> reopen P03, which re-plans only the weak shots
// Both go through reopenPStages (the engine-rebind archive: receipts, outputs and work units of the reopened stage and everything after it are
// moved aside, never deleted) so the stages re-run with their normal code and gates. Each cause is bounded; when the bound is spent, or anything is unclear,
// the block stands exactly as before (fail closed).

export const MAX_P10_OVERLAY_REOPENS = 2;
const sha = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const pointerFile = (root, episode) => path.join(path.resolve(root), "build", "runtime", "pipeline", episode, "current.json");

function p03Opportunities(root, episode) {
  const base = path.join(path.resolve(root), "build", "runtime", "pipeline", episode, "receipts"), receipt = JSON.parse(fs.readFileSync(path.join(base, "P03.json"), "utf8"));
  const row = receipt.outputs?.find(item => item.role === "opportunities");
  if (!row) throw new Error("P03 receipt has no opportunities output");
  const bytes = fs.readFileSync(path.resolve(root, row.path));
  if (`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}` !== row.sha256) throw new Error("P03 opportunities no longer match their receipt");
  return JSON.parse(bytes.toString("utf8")).items;
}

/** Pure decision. Returns {reopen:false, reason} or {reopen:true, cause, firstStage, details}. Never throws for "not eligible"; throws only on unreadable evidence. */
export function decideCoverageReopen({root, episode, runId, failedStage, errorCode, errorMessage = ""} = {}) {
  if (errorCode !== "COVERAGE_BLOCK") return {reopen: false, reason: "the block is not a COVERAGE_BLOCK"};
  const ledger = readReopenLedger({root, episode, runId});
  if (failedStage === "P10") {
    if (!/replacement required for/i.test(errorMessage)) return {reopen: false, reason: "the P10 coverage block is not a media replacement flag"};
    const flags = readReplacementFlags({root, episode, runId});
    if (!flags?.findings?.length) return {reopen: false, reason: "P10 left no replacement flags for this run"};
    const used = ledger.filter(row => row.cause === REOPEN_CAUSES.P10_OVERLAY).length;
    if (used >= MAX_P10_OVERLAY_REOPENS) return {reopen: false, reason: `the P08 replacement budget (${MAX_P10_OVERLAY_REOPENS} reopens) is spent`};
    const flaggedCandidateIds = [...new Set(flags.findings.map(row => row.candidateId))].sort();
    return {reopen: true, cause: REOPEN_CAUSES.P10_OVERLAY, firstStage: "P08", details: {flaggedCandidateIds, assetIds: [...new Set(flags.findings.map(row => row.assetId))].sort(), attempt: used + 1}};
  }
  if (failedStage === "P06") {
    const policy = loadCoverageFeedbackPolicy(root), items = p03Opportunities(root, episode);
    const feedback = loadCoverageFeedback({root, episodeId: episode, sourceSpansHash: sourceSpansHash(items)});
    if (!feedback?.replanRequests?.length) return {reopen: false, reason: "P06 emitted no replan requests for this narration"};
    // Only requests created or advanced by THIS run are news to P03; older sticky requests were already consumed by this run's first P03 pass.
    const fresh = feedback.replanRequests.filter(row => row.runId === runId);
    if (!fresh.length) return {reopen: false, reason: "no replan request is newer than this run's P03 pass"};
    const signature = sha({plan: feedback.inventoryPlanHash, requests: feedback.replanRequests.map(row => [row.opportunityId, row.attempts, row.requestedAgainstPlanHash]).sort()});
    const rows = ledger.filter(row => row.cause === REOPEN_CAUSES.P06_COVERAGE);
    if (rows.some(row => row.feedbackSignature === signature)) return {reopen: false, reason: "this exact coverage state was already re-planned"};
    if (rows.length >= policy.maxReplanAttemptsPerShot) return {reopen: false, reason: `the P03 re-plan budget (${policy.maxReplanAttemptsPerShot} reopens) is spent`};
    return {reopen: true, cause: REOPEN_CAUSES.P06_COVERAGE, firstStage: "P03", details: {feedbackSignature: signature, replanOpportunityIds: fresh.map(row => row.opportunityId).sort(), attempt: rows.length + 1}};
  }
  return {reopen: false, reason: `no automatic reopen is defined for a ${failedStage} coverage block`};
}

/** Decide and, when eligible, reopen. Any failure (unreadable evidence, archive error) leaves the block standing and reports why. */
export function attemptCoverageReopen({root, episode, job = null, failedStage, errorCode, errorMessage = "", reopen = reopenPStages} = {}) {
  try {
    const runId = JSON.parse(fs.readFileSync(pointerFile(root, episode), "utf8")).runId;
    const decision = decideCoverageReopen({root, episode, runId, failedStage, errorCode, errorMessage});
    if (!decision.reopen) return {reopened: false, reason: decision.reason};
    const record = reopen({root, episode, job, firstStage: decision.firstStage, cause: decision.cause, details: decision.details});
    return {reopened: true, record};
  } catch (error) {
    return {reopened: false, reason: `automatic reopen unavailable: ${String(error?.message || error).slice(0, 240)}`};
  }
}
