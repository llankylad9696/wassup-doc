#!/usr/bin/env node
// Lightweight local episode-metrics ledger (2026-07-22, vidrush-report idea, right-sized: no
// Prometheus/Grafana, just a structured per-episode record derived from data the pipeline
// already writes). Read-only: parses build/stage_journal.json (already timestamps every stage
// run) and assets/history/history_manifest.json (already records each applied asset's source
// provider) rather than hooking stage_runner.mjs's live execution path, so this carries zero
// risk to the actual pipeline. Serves the standing "adaptive, not hardcoded, consistent
// episode-to-episode" goal: lets a future session see whether a later episode is drifting
// toward more AI-generated fallback than an earlier one, instead of guessing.
import fs from "node:fs";
import path from "node:path";
import {readStageJournal} from "./lib/stage_journal.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("episode_metrics.mjs");

const ROOT = process.cwd();
const journal = readStageJournal(ROOT);
const episode = journal.episode || journal.lastCompleted?.episode || "unknown";

function stageMetrics() {
  const runs = [...(journal.history || []), ...(journal.lastCompleted ? [journal.lastCompleted] : []), ...Object.values(journal.active || {})];
  const byStage = new Map();
  for (const run of runs) {
    if (!run?.stage) continue;
    if (!byStage.has(run.stage)) byStage.set(run.stage, []);
    byStage.get(run.stage).push(run);
  }
  const stages = [];
  for (const [stage, attempts] of byStage) {
    const completed = attempts.filter(a => a.status === "completed");
    const failed = attempts.filter(a => a.status === "failed" || a.status === "error");
    const durations = completed
      .map(a => (a.completedAt || a.updatedAt) && a.startedAt ? (new Date(a.completedAt || a.updatedAt) - new Date(a.startedAt)) / 1000 : null)
      .filter(d => Number.isFinite(d) && d >= 0);
    stages.push({
      stage,
      attempts: attempts.length,
      completedCount: completed.length,
      failedCount: failed.length,
      retryCount: Math.max(0, attempts.length - 1),
      lastStatus: attempts[attempts.length - 1]?.status || null,
      lastAgent: attempts[attempts.length - 1]?.agent || null,
      medianDurationSec: durations.length ? durations.sort((a, b) => a - b)[Math.floor(durations.length / 2)] : null,
    });
  }
  return stages.sort((a, b) => a.stage.localeCompare(b.stage));
}

// Tier breakdown mirrors provider_registry.json's fallbackOrder buckets, derived from what
// history_manifest.json's applySelections() already records per applied asset (`source`).
const TIER_BY_PROVIDER = {
  library: "owned-library",
  wikimedia: "historical-api", loc: "historical-api", europeana: "historical-api",
  smithsonian: "historical-api", "internet-archive": "historical-api", nara: "historical-api", trove: "historical-api",
  openverse: "open-media-api", freesound: "open-media-api", nasa: "open-media-api",
  pexels: "stock-api", pixabay: "stock-api", unsplash: "stock-api", klipy: "stock-api",
  "logo-dev": "logo-api", brandfetch: "logo-api",
  youtube: "youtube-transformative",
  "gpt-image-2-codex": "generated-last", ai33: "generated-last",
};

function sourcingBreakdown() {
  const manifestFile = path.join(ROOT, "assets", "history", "history_manifest.json");
  if (!fs.existsSync(manifestFile)) return {totalAssets: 0, byTier: {}, byProvider: {}};
  const assets = JSON.parse(fs.readFileSync(manifestFile, "utf8")).assets || [];
  const byTier = {}, byProvider = {};
  for (const asset of assets) {
    const provider = asset.source || "unknown";
    const tier = TIER_BY_PROVIDER[provider] || "unknown";
    byProvider[provider] = (byProvider[provider] || 0) + 1;
    byTier[tier] = (byTier[tier] || 0) + 1;
  }
  const totalAssets = assets.length;
  const byTierPct = Object.fromEntries(Object.entries(byTier).map(([tier, count]) => [tier, totalAssets ? Math.round((count / totalAssets) * 1000) / 10 : 0]));
  return {totalAssets, byTier, byTierPct, byProvider};
}

function main() {
  const outDir = path.join(ROOT, "build", "analytics");
  fs.mkdirSync(outDir, {recursive: true});
  const outFile = path.join(outDir, "episode_metrics.json");
  const existing = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : {schemaVersion: 1, episodes: {}};
  existing.episodes[episode] = {
    episode,
    generatedAt: new Date().toISOString(),
    stages: stageMetrics(),
    mediaSourcing: sourcingBreakdown(),
  };
  fs.writeFileSync(outFile, `${JSON.stringify(existing, null, 2)}\n`);
  console.log(`episode_metrics.mjs: wrote ${path.relative(ROOT, outFile)} for ${episode} (${existing.episodes[episode].stages.length} stages, ${existing.episodes[episode].mediaSourcing.totalAssets} sourced assets)`);
}

main();
