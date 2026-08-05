#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { planContentHash } from "./lib/plan_binding.mjs";

const root = resolve(import.meta.dirname, "../..");
const readJson = (rel, fallback = null) => {
  const path = resolve(root, rel);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
};
const declaredMode = readJson("build/production_mode.json");
const requestedEpisode = process.argv[2]?.toUpperCase() || null;
const episode = requestedEpisode || declaredMode?.episode?.toUpperCase() || null;
if (!episode || !/^EP\d{3}$/.test(episode)) {
  throw new Error(
    "Episode is not declared. Run production mode for EP### or pass EP### explicitly.",
  );
}
if (
  requestedEpisode &&
  declaredMode?.episode &&
  requestedEpisode !== declaredMode.episode.toUpperCase()
) {
  throw new Error(
    `Cursor episode ${requestedEpisode} conflicts with production mode ${declaredMode.episode}. Declare/switch mode first.`,
  );
}
const readText = (rel) => {
  const path = resolve(root, rel);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};
const sha = (value) => createHash("sha256").update(value).digest("hex");
const round = (n) => Math.round(n * 1000) / 1000;

const mapText = readText("production/EXECUTION_MAP.json");
if (!mapText) throw new Error("missing production/EXECUTION_MAP.json -- cannot resolve the current stage without it");
const map = JSON.parse(mapText);
const planText = readText("build/media_plan.json");
const plan = planText ? JSON.parse(planText) : null;
const progress = readJson("assets/history/_review/candidate_progress.json");
const candidates = readJson("assets/history/_review/candidates.json");
const shortlist = readJson("assets/history/_review/shortlist.json");
const stripProgress = readJson("assets/history/_review/strip_progress.json");
const stageStatus = readText("build/STAGE_STATUS.md");
if (plan?.episode && plan.episode.toUpperCase() !== episode) {
  throw new Error(
    `Stale media plan belongs to ${plan.episode}; current episode is ${episode}. Reset/prepare the new episode before sourcing.`,
  );
}
if (progress?.episode && progress.episode.toUpperCase() !== episode) {
  throw new Error(
    `Stale candidate cursor belongs to ${progress.episode}; current episode is ${episode}. It cannot be reused.`,
  );
}

const allocations = new Map();
for (const item of plan?.items || []) {
  const key = item.allocationId || item.beatId || item.name;
  if (!key) continue;
  const existing = allocations.get(key);
  const tierRank = (item.rung || 0) + (item.tier === "owned-library" ? -100 : 0);
  if (!existing || tierRank > existing.tierRank) {
    allocations.set(key, {
      allocationId: key,
      beatId: item.beatId,
      startSec: Number(item.timelineStartSec),
      endSec: Number(item.timelineEndSec),
      mediaType: item.mediaType || "unknown",
      tier: item.tier,
      tierRank,
    });
  }
}

const primary = [...allocations.values()]
  .filter((item) => Number.isFinite(item.startSec) && Number.isFinite(item.endSec))
  .sort((a, b) => a.startSec - b.startSec);
const plannedSecondsByMediaType = {};
for (const item of primary) {
  const seconds = Math.max(0, item.endSec - item.startSec);
  plannedSecondsByMediaType[item.mediaType] =
    (plannedSecondsByMediaType[item.mediaType] || 0) + seconds;
}
for (const key of Object.keys(plannedSecondsByMediaType)) {
  plannedSecondsByMediaType[key] = round(plannedSecondsByMediaType[key]);
}

let gapSeconds = 0;
let overlapSeconds = 0;
let cursor = 0;
for (const item of primary) {
  if (item.startSec > cursor) gapSeconds += item.startSec - cursor;
  if (item.startSec < cursor) overlapSeconds += Math.min(cursor, item.endSec) - item.startSec;
  cursor = Math.max(cursor, item.endSec);
}
const episodeDurationSec = Number(plan?.durationSec || 0);
if (cursor < episodeDurationSec) gapSeconds += episodeDurationSec - cursor;

const activeMatch = stageStatus.match(
  /- ([^\n]+?) — (RUNNING|FAILED|INTERRUPTED|PASS) — ([^\n]+?) — run ([^\s—]+).*?heartbeat ([^\n]+)/,
);
const completedMatch = stageStatus.match(
  /## Last completed\s*\n- ([^\n]+?) by ([^\n]+?) at ([^\n]+)\s*\n- Next: ([^\n]+)/,
);
const activeName = activeMatch?.[1]?.trim() || completedMatch?.[1]?.trim() || null;
let activeStage =
  map.stages.find(
    (stage) => stage.name === activeName || stage.stageRunnerName === activeName,
  ) || null;
const candidateItemCount =
  candidates?.items && !Array.isArray(candidates.items)
    ? Object.keys(candidates.items).length
    : Array.isArray(candidates?.items)
      ? candidates.items.length
      : 0;
const completedImmutableCandidates =
  !progress &&
  candidates?.episode?.toUpperCase() === episode &&
  (candidates?.planSha256 === (planText ? sha(planText) : null) ||
    (candidates?.planContentSha256 && plan && candidates.planContentSha256 === planContentHash(plan))) &&
  candidateItemCount === primary.length;
const currentShortlist =
  completedImmutableCandidates &&
  shortlist?.batchHash === candidates?.batchHash &&
  shortlist?.items &&
  Object.keys(shortlist.items).length === primary.length;
if (!activeMatch && currentShortlist) {
  activeStage = map.stages.find((stage) => stage.id === "S13") || activeStage;
}
const effectiveStageName =
  !activeMatch && currentShortlist
    ? activeStage?.stageRunnerName || activeStage?.name
    : activeName;
const effectiveStatus =
  activeMatch?.[2] || (!activeMatch && currentShortlist ? "READY" : completedMatch ? "PASS" : null);
const completedItems = Number(
  progress?.completedItems || (completedImmutableCandidates ? candidateItemCount : 0),
);
const totalItems = Number(progress?.totalItems || primary.length || 0);
const stageCompletedItems =
  activeStage?.id === "S13" && stripProgress?.batchHash === candidates?.batchHash
    ? Number(stripProgress.completedCandidates || 0)
    : completedItems;
const stageTotalItems =
  activeStage?.id === "S13" && stripProgress?.batchHash === candidates?.batchHash
    ? Number(stripProgress.totalCandidates || 0)
    : totalItems;
const remainingAllocationIds =
  progress && completedItems < totalItems
    ? primary.slice(completedItems).map((item) => item.allocationId)
    : [];

const videoSeconds = plannedSecondsByMediaType.video || 0;
const acquisitionBudget = {
  episodeDurationSec: round(episodeDurationSec),
  visualPrimaryRequiredSec: round(episodeDurationSec),
  plannedSecondsByMediaType,
  videoUsableRequiredSec: round(videoSeconds),
  videoDownloadTargetSec: round(videoSeconds * 1.15),
  videoHandleReservePercent: 15,
  allocationCount: primary.length,
  comparisonTargetPerAllocation: 4,
  candidateTargetTotal: primary.length * 4,
  gapSeconds: round(gapSeconds),
  overlapSeconds: round(overlapSeconds),
  planIsGapFree: gapSeconds < 0.001 && overlapSeconds < 0.001,
  rule:
    "Fetch against the complete episode plan. Do not descend, storyboard, or render until every allocation has enough reviewed usable media for its full interval; video downloads include 15% edit handles and still/document allocations cover their exact planned seconds.",
  autonomousRecovery: {
    trigger:
      "Any allocation has insufficient reviewed usable duration, failed relevance, failed rights, failed technical QA, or a still hold longer than the active style-profile maximum.",
    scope: "Revise and invalidate only the deficient allocation and its dependent evidence.",
    order: [
      "retry unused truthful candidates from the same media type and current immutable batch",
      "complete every remaining enabled provider and required search pass for the same media type",
      "split the interval into smaller semantic sub-segments when one asset cannot truthfully cover it",
      "replace with a source document or evidence still when the beat is proof-led",
      "replace with a treated contextual still when motion is not required",
      "replace with a designed motion-graphics scene when the beat explains a mechanism, comparison, list, or verdict",
      "use generated media only after every applicable real-media rung has a terminal hash-bound miss"
    ],
    invariants: [
      "preserve narrativeContext, mustShow, mustAvoid, evidenceIntent, and exact timeline coverage",
      "record plan revision lineage and replacement rationale",
      "rerun media-plan validation and sourcing/review only for changed allocation keys",
      "never loop a short clip to conceal a duration deficit",
      "never use generic stock as counterfeit exact product or document evidence",
      "do not unlock storyboard until census proves zero uncovered seconds"
    ]
  },
};

const cursorDocument = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  episode,
  executionMapSha256: sha(mapText),
  planSha256: planText ? sha(planText) : null,
  stage: {
    id: activeStage?.id || null,
    name: effectiveStageName,
    status: effectiveStatus,
    actor: activeMatch?.[3]?.trim() || completedMatch?.[2]?.trim() || null,
    runId: activeMatch?.[4] || progress?.producerRunId || candidates?.producerRunId || null,
    heartbeat:
      progress?.updatedAt || activeMatch?.[5]?.trim() || completedMatch?.[3]?.trim() || null,
    exactCommand:
      activeMatch && activeStage?.script
        ? `npm.cmd run ${activeStage.script}`
        : currentShortlist && activeStage?.script
          ? `npm.cmd run ${activeStage.script}`
        : activeStage?.next
          ? map.stages.find((stage) => stage.id === activeStage.next)?.command ||
            (map.stages.find((stage) => stage.id === activeStage.next)?.script
              ? `npm.cmd run ${map.stages.find((stage) => stage.id === activeStage.next).script}`
              : null)
          : null,
    nextStageId: activeStage?.next || null,
  },
  itemCursor: {
    completedItems: stageCompletedItems,
    totalItems: stageTotalItems,
    remainingItems: Math.max(0, stageTotalItems - stageCompletedItems),
    lastCompletedItem:
      stripProgress?.lastCompletedCandidate || progress?.lastCompletedItem || null,
    failuresSoFar: progress?.failuresSoFar || 0,
    remainingAllocationIds: activeStage?.id === "S13" ? [] : remainingAllocationIds,
  },
  contextFiles: {
    startup: [
      "AGENTS.md",
      "CLAUDE.md",
      "PRODUCTION_MASTER.md",
      "CONTINUE_HERE.md",
      "PRODUCTION_EXECUTION_BLUEPRINT.md",
      "production/EXECUTION_MAP.json",
      "PIPELINE_STATE.md",
      "build/STAGE_STATUS.md",
    ],
    requiredNow: [
      "build/media_plan.json",
      ...(progress ? ["assets/history/_review/candidate_progress.json"] : []),
      ...(completedImmutableCandidates ? ["assets/history/_review/candidates.json"] : []),
      ...(currentShortlist ? ["assets/history/_review/shortlist.json"] : []),
      ...(stripProgress ? ["assets/history/_review/strip_progress.json"] : []),
      ...(activeStage?.evidence || []),
    ],
  },
  acquisitionBudget,
  nextAction:
    activeMatch?.[2] === "RUNNING"
      ? "Do not duplicate this stage. Monitor the heartbeat and item cursor; if stale, apply the recovery rules in PRODUCTION_EXECUTION_BLUEPRINT.md."
      : currentShortlist
        ? "S13 is ready. Run npm.cmd run history:strips to materialize the exact current shortlist; then inspect visible evidence in a separate review stage."
        : completedImmutableCandidates
        ? "Candidate batch is complete and immutable. Continue at S13: author the minimal comparative shortlist, then run npm.cmd run history:strips."
        : activeStage?.next
          ? `Continue at ${activeStage.next} only after the current stage evidence passes.`
        : "Resolve the first incomplete stage from PIPELINE_STATE.md and the execution map.",
};

const out = resolve(root, "build/episode_cursor.json");
const tmp = `${out}.tmp-${process.pid}`;
writeFileSync(tmp, `${JSON.stringify(cursorDocument, null, 2)}\n`);
renameSync(tmp, out);
console.log(
  `cursor ${episode}: ${cursorDocument.stage.id || "unknown"} ${stageCompletedItems}/${stageTotalItems}; ` +
    `visual=${acquisitionBudget.visualPrimaryRequiredSec}s video=${acquisitionBudget.videoUsableRequiredSec}s ` +
    `remaining=${cursorDocument.itemCursor.remainingItems}`,
);
