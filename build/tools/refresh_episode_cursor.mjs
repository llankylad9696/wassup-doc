#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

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
const map = JSON.parse(mapText);
const planText = readText("build/media_plan.json");
const plan = planText ? JSON.parse(planText) : null;
const progress = readJson("assets/history/_review/candidate_progress.json");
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
const activeName = activeMatch?.[1]?.trim() || null;
const activeStage =
  map.stages.find(
    (stage) => stage.name === activeName || stage.stageRunnerName === activeName,
  ) || null;
const completedItems = Number(progress?.completedItems || 0);
const totalItems = Number(progress?.totalItems || primary.length || 0);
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
    name: activeName,
    status: activeMatch?.[2] || null,
    actor: activeMatch?.[3]?.trim() || null,
    runId: progress?.producerRunId || activeMatch?.[4] || null,
    heartbeat: progress?.updatedAt || activeMatch?.[5]?.trim() || null,
    exactCommand: activeStage?.script ? `npm.cmd run ${activeStage.script}` : null,
    nextStageId: activeStage?.next || null,
  },
  itemCursor: {
    completedItems,
    totalItems,
    remainingItems: Math.max(0, totalItems - completedItems),
    lastCompletedItem: progress?.lastCompletedItem || null,
    failuresSoFar: progress?.failuresSoFar || 0,
    remainingAllocationIds,
  },
  acquisitionBudget,
  nextAction:
    activeMatch?.[2] === "RUNNING"
      ? "Do not duplicate this stage. Monitor the heartbeat and item cursor; if stale, apply the recovery rules in PRODUCTION_EXECUTION_BLUEPRINT.md."
      : activeStage?.next
        ? `Continue at ${activeStage.next} only after the current stage evidence passes.`
        : "Resolve the first incomplete stage from PIPELINE_STATE.md and the execution map.",
};

const out = resolve(root, "build/episode_cursor.json");
const tmp = `${out}.tmp-${process.pid}`;
writeFileSync(tmp, `${JSON.stringify(cursorDocument, null, 2)}\n`);
renameSync(tmp, out);
console.log(
  `cursor ${episode}: ${cursorDocument.stage.id || "unknown"} ${completedItems}/${totalItems}; ` +
    `visual=${acquisitionBudget.visualPrimaryRequiredSec}s video=${acquisitionBudget.videoUsableRequiredSec}s ` +
    `remaining=${cursorDocument.itemCursor.remainingItems}`,
);
