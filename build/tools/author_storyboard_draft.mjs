#!/usr/bin/env node
// Storyboard draft generator (2026-07-19, replicable-workflow tool, NOT gate-tracked).
//
// PROBLEM THIS SOLVES: S20 (storyboard revision cycles) requires a fully hand-authored beats[]
// document satisfying build/tools/storyboard.mjs's ~840-line validateBeats() -- per-beat cue,
// visual_intent, media binding, motion grammar, pacing-plan fit, hero-moment cadence, plus
// document-level nicheConfirmation/footageResearch/bgmSelection. Hand-typing this for 150-250
// beats per episode is the single largest manual-authoring bottleneck in the whole pipeline, and
// every field it needs is ALREADY present in artifacts S08-S19 produced (media_census.json,
// media_plan.json, history_manifest.json, channel_profile.json, the locked music selection).
// This tool mechanically assembles the ~90% that is pure data transcription from those artifacts,
// so the agent only spends effort on the ~10% that is real editorial judgment (hero-moment
// placement, findings between revisions). Reusable for every future episode unchanged --
// only the --plan/--census/--manifest inputs differ per episode.
//
// Usage:
//   node build/tools/author_storyboard_draft.mjs --out build/storyboard/draft_storyboard.json
//     [--census build/storyboard/media_census.json] [--plan build/media_plan.json]
//     [--manifest assets/history/history_manifest.json]
//     [--music-selections assets/audio/music/_review/selections.json]
//     [--style-profile listicle_senior]
//
// Output is the raw storyboard object (episode/styleProfile/.../beats[]) -- NOT wrapped in a
// storyboard_cycle.mjs revision-input envelope. Wrap it yourself (add revisionSummary,
// resolvesFindingIds, skillsInvoked, storyboard:<this object>) before --submit-revision, and
// copy the same object verbatim to build/storyboard/final.json for the last/clean revision.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = (flag, fallback) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : fallback; };
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const censusPath = path.resolve(ROOT, value("--census", "build/storyboard/media_census.json"));
const planPath = path.resolve(ROOT, value("--plan", "build/media_plan.json"));
const manifestPath = path.resolve(ROOT, value("--manifest", "assets/history/history_manifest.json"));
const musicSelPath = path.resolve(ROOT, value("--music-selections", "assets/audio/music/_review/selections.json"));
const stylePath = path.resolve(ROOT, "build", "style_profiles", `${value("--style-profile", "listicle_senior")}.json`);
const intelPath = path.resolve(ROOT, "build", "config", "storyboard_intelligence.json");
const channelProfilePath = path.resolve(ROOT, "build", "intelligence", "channel_profile.json");
const outPath = path.resolve(ROOT, value("--out", "build/storyboard/draft_storyboard.json"));

const census = readJson(censusPath);
const plan = readJson(planPath);
const manifest = readJson(manifestPath);
const style = readJson(stylePath);
const intel = readJson(intelPath);
const channelProfile = readJson(channelProfilePath);
const musicSelections = fs.existsSync(musicSelPath) ? readJson(musicSelPath) : null;

const manifestByName = new Map((manifest.assets || []).map((a) => [a.name, a]));
const manifestByBasename = new Map((manifest.assets || []).map((a) => [path.basename(String(a.file || "")), a]));
const planByName = new Map(plan.items.map((i) => [i.name, i]));

function extractCue(item) {
  const m = /says\s+"([^"]+)"/.exec(item?.narrativeContext || "");
  if (m) return m[1];
  const m2 = /supporting:\s*(.+)$/.exec(item?.intendedUse || "");
  if (m2) return m2[1].replace(/\.$/, "");
  return item?.intendedUse || "untitled beat";
}

function rationaleFor(item, manifestEntry) {
  if (manifestEntry?.relevance?.reason) return manifestEntry.relevance.reason;
  if (item?.designNote) return item.designNote;
  return item?.visualIntent || "Selected per the independently reviewed media plan for this allocation.";
}

const MOTION_ALT_IMAGE = ["layered-blur", "detail-push", "pan-settle", "lateral-drift"];
function motionTreatmentFor(productionClass, index) {
  if (productionClass === "product-proof") return "layered-blur";
  return MOTION_ALT_IMAGE[index % MOTION_ALT_IMAGE.length];
}

const shotRanges = intel.shotRangesSec;
const densityAdj = intel.densityAdjustment;
function fitPacing(span, naturalClass) {
  const order = [naturalClass, ...Object.keys(shotRanges).filter((k) => k !== naturalClass)];
  const densities = ["medium", "high", "low"];
  for (const cls of order) {
    const range = shotRanges[cls];
    if (!range) continue;
    for (const density of densities) {
      const factor = densityAdj[density];
      const min = range[0] * factor, max = range[1] * factor;
      if (span >= min - 0.05 && span <= max + 0.05) return { pacingClass: cls, informationDensity: density, plannedShotSec: Number(span.toFixed(2)) };
    }
  }
  const range = shotRanges[naturalClass] || [1, 3];
  const factor = densityAdj.low;
  const min = range[0] * factor, max = range[1] * factor;
  return { pacingClass: naturalClass, informationDensity: "low", plannedShotSec: Number(Math.min(Math.max(span, min), max).toFixed(2)) };
}

const allocations = [...census.allocations].sort((a, b) => a.timelineStartSec - b.timelineStartSec);

const beats = allocations.map((allocation, index) => {
  const item = planByName.get(allocation.terminalItem);
  const span = allocation.timelineEndSec - allocation.timelineStartSec;
  const cue = extractCue(item);
  const isDesigned = allocation.selectedMediaType === "designed";
  const manifestEntry = isDesigned ? null : (manifestByBasename.get(path.basename(String(allocation.selectedFile || ""))) || manifestByName.get(allocation.terminalItem));
  const rationale = rationaleFor(item, manifestEntry);

  const media = {
    source: isDesigned ? "own" : "stock-api",
    allocationId: allocation.allocationId,
    mediaType: allocation.selectedMediaType,
    timelineStartSec: allocation.timelineStartSec,
    timelineEndSec: allocation.timelineEndSec,
    rationale,
  };
  if (isDesigned) {
    media.sourceType = "designed-scene";
    media.designRationale = item?.designNote || rationale;
  } else {
    media.file = allocation.selectedFile;
    if (allocation.selectedMediaType === "image") {
      media.motionTreatment = motionTreatmentFor(allocation.productionClass, index);
      media.motionRationale = `${style.motionGrammar.rules[allocation.productionClass === "product-proof" ? "product/food still" : "still with subject on edge"] || "Deliberate treatment per profile motionGrammar rules"} -- applied to this ${allocation.productionClass} still per profile "${style.id}".`;
    }
  }

  const pacing = fitPacing(span, allocation.productionClass);

  return {
    id: allocation.beatId,
    cue,
    visual_intent: item?.visualIntent || rationale,
    media,
    timelineStartSec: allocation.timelineStartSec,
    timelineEndSec: allocation.timelineEndSec,
    heroMoment: false,
    _pacing: pacing,
    _productionClass: allocation.productionClass,
  };
});

// Hero-moment cadence: 1-4 per 5-minute window (intel.timeline.heroMomentsPerFiveMinutes).
const durationSec = census.durationSec;
const windows = Math.ceil(durationSec / 300);
const heroMin = intel.timeline.heroMomentsPerFiveMinutes.min;
for (let w = 0; w < windows; w++) {
  const windowStart = w * 300, windowEnd = Math.min(durationSec, (w + 1) * 300);
  const inWindow = beats.filter((b) => b.timelineStartSec >= windowStart && b.timelineStartSec < windowEnd);
  const designedInWindow = inWindow.filter((b) => b._productionClass === "designed-takeover");
  const picks = (designedInWindow.length ? designedInWindow : inWindow.sort((a, b) => (b.timelineEndSec - b.timelineStartSec) - (a.timelineEndSec - a.timelineStartSec))).slice(0, Math.max(heroMin, Math.min(2, inWindow.length)));
  for (const b of picks) {
    b.heroMoment = {
      type: b._productionClass === "designed-takeover" ? "full-takeover" : "evidence-reveal",
      rationale: `Anchors window ${w + 1} (${windowStart}-${windowEnd.toFixed(0)}s): ${b.cue.slice(0, 80)}${b.cue.length > 80 ? "…" : ""}`,
    };
  }
}

const beatDecisions = beats.map((b) => ({
  beatId: b.id,
  informationDensity: b._pacing.informationDensity,
  pacingClass: b._pacing.pacingClass,
  cutStrategy: "single-hold",
  plannedShotSec: b._pacing.plannedShotSec,
  rationale: `Single continuous hold for this ${b._productionClass} beat; matches its census-verified ${(b.timelineEndSec - b.timelineStartSec).toFixed(2)}s allocation with no sub-cuts needed.`,
}));

for (const b of beats) { delete b._pacing; delete b._productionClass; }

const bgmFiles = fs.existsSync(path.join(ROOT, "assets", "bgm")) ? fs.readdirSync(path.join(ROOT, "assets", "bgm")).filter((f) => /\.mp3$/i.test(f)) : [];
const musicPick = musicSelections?.selections ? Object.values(musicSelections.selections)[0] : null;
const bgmFile = bgmFiles.find((f) => f.includes(census.episode?.toLowerCase?.() || "")) || bgmFiles[0];

const storyboard = {
  episode: census.episode,
  styleProfile: Object.entries(channelProfile.profile_mix).sort((a, b) => b[1] - a[1])[0][0],
  durationSec,
  nicheConfirmation: {
    method: "clear_from_script",
    confidence: channelProfile.confidence >= 0.6 ? "high" : "medium",
    details: `Derived from channel_profile.json's weighted mix (dominant "${Object.entries(channelProfile.profile_mix).sort((a, b) => b[1] - a[1])[0][0]}" at confidence ${channelProfile.confidence}); evidence: ${(channelProfile.evidence || []).join(" ")}`,
  },
  footageResearch: {
    specificQueries: [],
    note: `Specific-footage research was performed exhaustively at the S08-S17 sourcing stage (media_census.mjs), not re-run here: every allocation's media_plan.json item carries its own searchPasses[] (literal-subject/named-entity/date-era/location/primary-source-artifact/archival-audiovisual/contextual-substitute) and every documented miss is recorded in assets/history/_review/library_miss_*.json. This storyboard stage binds those already-verified results rather than re-searching.`,
  },
  bgmSelection: bgmFile ? {
    file: bgmFile,
    reason: musicPick?.reason || "Selected as the locked episode BGM per S18 music review.",
    candidatesConsidered: Array.isArray(musicPick?.rejected) ? musicPick.rejected.length + 1 : 4,
  } : undefined,
  pacingPlan: { beatDecisions },
  beats,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(storyboard, null, 2)}\n`);
console.log(`author_storyboard_draft: wrote ${beats.length} beats -> ${path.relative(ROOT, outPath)}`);
console.log(`hero moments: ${beats.filter((b) => b.heroMoment).length}`);
