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
  return {totalAssets, byTier, byTierPct, byProvider, assets};
}

// PHASE 4 (2026-07-30, soft/non-gating mix tracking -- see the media-first sourcing plan): report
// what share of applied assets are genuine brand/product evidence (author_grocery_media_plan.mjs's
// "product-proof" and "source-document" productionClasses -- exact package/label/document proof)
// versus generic moving context ("context-action"). This is purely observational, joined from the
// SAME media_plan.json every allocation was already authored against (not a new hardcoded rule) --
// it never gates verify_media_review.mjs or any other check, only reports the mix that resulted so
// a run can be compared against the ~40-60% real-brand-evidence target band mentioned in CLAUDE.md
// without turning that band into a hard assertion (that would just recreate the over-rigidity the
// tolerant review tier and entity inventory were built to fix).
function realBrandFootageShare(assets) {
  const planFile = path.join(ROOT, "build", "media_plan.json");
  if (!fs.existsSync(planFile) || !assets.length) return null;
  let plan;
  try { plan = JSON.parse(fs.readFileSync(planFile, "utf8")); } catch { return null; }
  const classByBeat = new Map((plan.items || []).map(item => [item.beatId, item.productionClass]));
  let brandEvidence = 0, counted = 0;
  for (const asset of assets) {
    const productionClass = classByBeat.get(asset.beatId);
    if (!productionClass) continue;
    counted++;
    if (productionClass === "product-proof" || productionClass === "source-document") brandEvidence++;
  }
  if (!counted) return null;
  const pct = Math.round((brandEvidence / counted) * 1000) / 10;
  return {realBrandFootageSharePct: pct, brandEvidenceAssets: brandEvidence, countedAssets: counted, targetBandPct: [40, 60]};
}

// Append (or refresh) a single non-blocking line in build/RUN_SUMMARY.md when it already exists --
// this stage is observational-only (package.json's "metrics" script says so explicitly) and must
// never create RUN_SUMMARY.md itself or interfere with run_episode.mjs's own gated composition of
// that file.
function surfaceInRunSummary(mix) {
  if (!mix) return;
  const summaryFile = path.join(ROOT, "build", "RUN_SUMMARY.md");
  if (!fs.existsSync(summaryFile)) return;
  const marker = "<!-- realBrandFootageSharePct -->";
  const line = `${marker} Real brand/product evidence: ${mix.realBrandFootageSharePct}% of applied assets (${mix.brandEvidenceAssets}/${mix.countedAssets}), target band ${mix.targetBandPct[0]}-${mix.targetBandPct[1]}% (soft, non-gating).`;
  let text = fs.readFileSync(summaryFile, "utf8");
  text = text.includes(marker) ? text.replace(new RegExp(`${marker}.*`), line) : `${text.trimEnd()}\n\n${line}\n`;
  fs.writeFileSync(summaryFile, text);
}

function main() {
  const outDir = path.join(ROOT, "build", "analytics");
  fs.mkdirSync(outDir, {recursive: true});
  const outFile = path.join(outDir, "episode_metrics.json");
  const existing = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, "utf8")) : {schemaVersion: 1, episodes: {}};
  const mediaSourcing = sourcingBreakdown();
  const mix = realBrandFootageShare(mediaSourcing.assets || []);
  delete mediaSourcing.assets; // raw manifest rows are large and already live in history_manifest.json
  if (mix) mediaSourcing.realBrandFootageMix = mix;
  existing.episodes[episode] = {
    episode,
    generatedAt: new Date().toISOString(),
    stages: stageMetrics(),
    mediaSourcing,
  };
  fs.writeFileSync(outFile, `${JSON.stringify(existing, null, 2)}\n`);
  surfaceInRunSummary(mix);
  console.log(`episode_metrics.mjs: wrote ${path.relative(ROOT, outFile)} for ${episode} (${existing.episodes[episode].stages.length} stages, ${mediaSourcing.totalAssets} sourced assets)${mix ? `, real brand evidence ${mix.realBrandFootageSharePct}% (target ${mix.targetBandPct[0]}-${mix.targetBandPct[1]}%, soft)` : ""}`);
}

main();
