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
  // DeepSeek sweep fix (2026-08-05): journal.lastCompleted is a pointer to the last entry already
  // present in journal.history, not a separate run -- appending it unconditionally double-counted
  // that one run's attempts/completedCount/retryCount/medianDurationSec. Dedupe by runId.
  const rawRuns = [...(journal.history || []), ...(journal.lastCompleted ? [journal.lastCompleted] : []), ...Object.values(journal.active || {})];
  const runsById = new Map();
  for (const run of rawRuns) runsById.set(run?.runId ?? Symbol(), run);
  const runs = [...runsById.values()];
  const byStage = new Map();
  for (const run of runs) {
    if (!run?.stage) continue;
    if (!byStage.has(run.stage)) byStage.set(run.stage, []);
    byStage.get(run.stage).push(run);
  }
  // lastStatus/lastAgent below read the LAST element, so attempt order has to be chronological.
  // Insertion order isn't: runs are concatenated history-then-active, so a still-running attempt
  // that started before the newest history entry landed after it and was reported as "last".
  // Sort by startedAt (stable, so untimestamped rows keep their relative insertion order).
  const startedAt = run => { const t = Date.parse(run?.startedAt ?? ""); return Number.isFinite(t) ? t : -Infinity; };
  for (const attempts of byStage.values()) attempts.sort((a, b) => startedAt(a) - startedAt(b));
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
      // DeepSeek sweep fix (2026-08-05): even-length duration sets used the upper-middle value
      // instead of averaging the two middle values (e.g. [1,10] reported 10s median, not 5.5s).
      medianDurationSec: durations.length ? (() => {
        const s = [...durations].sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
      })() : null,
    });
  }
  return stages.sort((a, b) => a.stage.localeCompare(b.stage));
}

// Tier breakdown mirrors provider_registry.json's fallbackOrder buckets, derived from what
// history_manifest.json's applySelections() already records per applied asset (`source`).
// DeepSeek sweep fix (2026-08-05): this used to be a hand-maintained copy of each provider's
// `tier` field from build/config/provider_registry.json -- exactly the duplicated-constant class
// this repo has been bitten by before (a registry change silently desyncs the copy). Load it from
// the registry directly; "library" isn't a registry provider (it's the locally-authored asset
// source), so it keeps its own fixed mapping.
function loadTierByProvider() {
  const map = { library: "owned-library" };
  try {
    const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "provider_registry.json"), "utf8"));
    for (const p of registry.providers || []) if (p.id && p.tier) map[p.id] = p.tier;
  } catch { /* fall through with just the library entry; unknown providers report as "unknown" */ }
  return map;
}
const TIER_BY_PROVIDER = loadTierByProvider();

// DeepSeek sweep fix (2026-08-05): this previously counted EVERY asset ever recorded in
// history_manifest.json with no episode filter -- across more than one episode, totals/tier
// percentages/realBrandFootageShare silently mixed in every prior episode's assets. Scope to the
// current episode's own media_plan.json beat ids, the same join realBrandFootageShare() already
// uses below.
function sourcingBreakdown(beatIds) {
  const manifestFile = path.join(ROOT, "assets", "history", "history_manifest.json");
  if (!fs.existsSync(manifestFile)) return {totalAssets: 0, byTier: {}, byProvider: {}};
  // A null beatIds set means media_plan.json is missing/unreadable -- there is no way to scope
  // history_manifest.json (an append-only, cross-episode ledger) to the current episode, so
  // reporting the unfiltered total would silently mix in every prior episode's assets (the exact
  // cross-episode contamination bug this scoping was added to fix). Fail closed to an explicit
  // "cannot scope" result instead of a misleadingly precise but wrong total.
  if (!beatIds) return {totalAssets: 0, byTier: {}, byProvider: {}, unscoped: "media_plan.json missing/unreadable — cannot scope history_manifest.json to this episode"};
  let assets = JSON.parse(fs.readFileSync(manifestFile, "utf8")).assets || [];
  assets = assets.filter(asset => beatIds.has(asset.beatId));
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
  const planFile = path.join(ROOT, "build", "media_plan.json");
  let beatIds = null;
  if (fs.existsSync(planFile)) {
    try { beatIds = new Set((JSON.parse(fs.readFileSync(planFile, "utf8")).items || []).map(item => item.beatId)); } catch { beatIds = null; }
  }
  const mediaSourcing = sourcingBreakdown(beatIds);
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
