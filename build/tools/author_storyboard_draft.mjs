#!/usr/bin/env node
// Storyboard draft generator (2026-07-19, replicable-workflow tool). GATE_FILES_HARDCODED
// (registered 2026-07-20, see gate_integrity.mjs) -- but it is a direct/manual entry point, not
// invoked through stage_runner.mjs, so it has no live STAGE_RUN_ID and cannot call
// verifyGateIntegrity() itself (that would hard-fail on every direct run, defeating its own
// purpose as a manually-invoked tool). Its hash pin still protects it: any edit is caught as
// HARDCODED drift by the next gated tool that runs (e.g. storyboard_cycle.mjs's own gate check
// on --submit-revision), the same one-run bootstrap exposure production_mode.mjs itself has.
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
//     [--music-manifest assets/audio/music/music_manifest.json]
//     [--style-profile listicle_senior]
//
// Output is the raw storyboard object (episode/styleProfile/.../beats[]) -- NOT wrapped in a
// storyboard_cycle.mjs revision-input envelope. Wrap it yourself (add revisionSummary,
// resolvesFindingIds, skillsInvoked, storyboard:<this object>) before --submit-revision, and
// copy the same object verbatim to build/storyboard/final.json for the last/clean revision.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { dominantStyleProfile } from "./lib/channel_framing.mjs";
import {flagValue, readJson as readSharedJson} from "./lib/files.mjs";
import { readEpisodeItemStructure, legacyItemNumbers, ItemStructureError } from "./lib/item_structure.mjs";
import {
  loadEditorialContract, buildEditorialScaffold, validateEditorialScenes,
  checkStatTraceability, hasSubstance,
} from "./lib/editorial_scenes.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { hasTreatmentPlannerSignals, planTreatment } from "./lib/treatment_planner.mjs";
import { GeodataError } from "./lib/geodata_adapters.mjs";
import { prepareGeodataForBeat } from "./lib/geodata_acquisition.mjs";
import { resolveCurrentAdaptiveContract } from "./lib/creative_director.mjs";
import { buildSectionBoundaries, sectionNameFor } from "./lib/section_boundaries.mjs";
import { chooseAdaptiveTransition, subjectBboxForShot } from "./lib/adaptive_contract.mjs";
import { validateImageTreatmentBinding } from "./lib/image_treatment.mjs";
import {validateReviewedStillAsset} from "./lib/reviewed_still_asset.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = (flag, fallback) => flagValue(args, flag, fallback);
const readJson = readSharedJson;
const censusPath = path.resolve(ROOT, value("--census", "build/storyboard/media_census.json"));
const planPath = path.resolve(ROOT, value("--plan", "build/media_plan.json"));
const manifestPath = path.resolve(ROOT, value("--manifest", "assets/history/history_manifest.json"));
const musicManifestPath = path.resolve(ROOT, value("--music-manifest", "assets/audio/music/music_manifest.json"));
const intelPath = path.resolve(ROOT, "build", "config", "storyboard_intelligence.json");
const channelProfilePath = path.resolve(ROOT, "build", "intelligence", "channel_profile.json");
const outPath = path.resolve(ROOT, value("--out", "build/storyboard/draft_storyboard.json"));
// The deterministic scaffold remains provider-free; any editorial storyboard author/revision
// that consumes it must be routed to a fresh local Claude Opus session. Keep the route explicit in
// the handoff so an outer supervisor cannot silently substitute a deprecated text provider.
const storyboardAuthorProvider = value("--provider", process.env.STORYBOARD_AUTHOR_PROVIDER || "claude-local");
if (storyboardAuthorProvider !== "claude-local") throw new Error(`author_storyboard_draft: storyboard authoring requires claude-local, received ${storyboardAuthorProvider}`);

const census = readJson(censusPath);
const plan = readJson(planPath);
const manifest = readJson(manifestPath);
const intel = readJson(intelPath);
const channelProfile = readJson(channelProfilePath);
const adaptiveContract = resolveCurrentAdaptiveContract(ROOT);

const treatmentRegistryPath = path.resolve(ROOT, "build", "config", "treatment_registry.json");
const treatmentRegistry = fs.existsSync(treatmentRegistryPath) ? readJson(treatmentRegistryPath) : null;
const catalogIndexPath = path.resolve(ROOT, "build", "runtime", "maintenance", "hyperframes_catalog_index.json");
const catalogIndex = fs.existsSync(catalogIndexPath) ? readJson(catalogIndexPath) : null;
const mediaReviewPolicy = readJson(path.resolve(ROOT, "build", "config", "media_review_policy.json"));
let treatmentStrategy = null;
const plannerStrategy = () => treatmentStrategy || (treatmentStrategy = resolveDomainStrategy(ROOT));

// STYLE PROFILE IS CHANNEL-DERIVED, NOT A CLI DEFAULT (2026-08-05). This file already computed the
// dominant profile from channel_profile.json's weighted profile_mix -- but only to write the
// `styleProfile` field and the nicheConfirmation prose. The pacing/shot-range/motion-grammar data
// actually driving the draft was loaded from `--style-profile`, defaulting to "listicle_senior".
// A documentary-dominant channel therefore DECLARED "documentary" while being BUILT with listicle
// pacing -- two copies of "which format is this" drifting apart, this repo's most-repeated failure
// class (build/tools/CLAUDE.md). The mix is now the single source of truth for both, so a new
// channel gets its own pacing from its own profile with no code change; --style-profile remains as
// an explicit override for deliberate one-off experiments, and is reported when used.
// The local copy of this derivation moved to lib/channel_framing.mjs on 2026-08-06: it had grown to
// four copies across this file, the media-plan author and plan_structure.mjs, two of them
// literal "listicle_senior" defaults. The comment above is exactly why that matters.
const styleProfileOverride = value("--style-profile", "");
const styleProfileId = styleProfileOverride || dominantStyleProfile(ROOT);
const stylePath = path.resolve(ROOT, "build", "style_profiles", `${styleProfileId}.json`);
if (!fs.existsSync(stylePath)) throw new Error(`author_storyboard_draft: style profile "${styleProfileId}" resolved from ${styleProfileOverride ? "--style-profile" : "channel_profile.json profile_mix"} but build/style_profiles/${styleProfileId}.json does not exist`);
const style = readJson(stylePath);
console.error(`author_storyboard_draft: style profile "${styleProfileId}" (${styleProfileOverride ? "explicit --style-profile override" : `channel_profile.json profile_mix dominant, confidence ${channelProfile.confidence}`})`);
if(!fs.existsSync(musicManifestPath))throw new Error(`author_storyboard_draft: reviewed music manifest is missing: ${path.relative(ROOT,musicManifestPath)}`);
const musicManifest=readJson(musicManifestPath),musicManifestSha256=crypto.createHash("sha256").update(fs.readFileSync(musicManifestPath)).digest("hex");
if(musicManifest.schemaVersion!==2||musicManifest.episode!==census.episode||!Array.isArray(musicManifest.cues)||!musicManifest.cues.length)throw new Error("author_storyboard_draft: reviewed music manifest is legacy, empty, or belongs to another episode");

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

// Planner input is opt-in. Existing S09/S15 plans do not carry these fields, so legacy
// storyboard bytes remain unchanged; a newer author may add one of the explicit planner signals
// once its S06 evidence/review grounding is bound.
function plannerInputFor(item, allocation, manifestEntry) {
  const explicit = item?.treatmentPlanner || item?.plannerSignals || allocation?.treatmentPlanner || allocation?.plannerSignals;
  const source = explicit && typeof explicit === "object" && !Array.isArray(explicit) ? explicit : {};
  const candidate = {
    ...source,
    ...(item || {}),
    mediaType: allocation?.selectedMediaType || item?.mediaType,
    assetClass: item?.assetClass || allocation?.mediaClass || allocation?.selectedMediaType,
    assignment: {
      ...(allocation || {}),
      ...(source.assignment || {}),
      ...(manifestEntry ? { reviewGrounding: manifestEntry.reviewGrounding || manifestEntry.grounding || manifestEntry.targetBox } : {}),
    },
    reviewedMediaCandidates: source.reviewedMediaCandidates || allocation?.reviewedMediaCandidates || (manifestEntry ? [manifestEntry] : []),
  };
  const signalSource = { ...source, ...item, ...allocation };
  return hasTreatmentPlannerSignals(signalSource) || Object.keys(source).length ? candidate : null;
}

async function applyPlannedTreatment(media, item, allocation, manifestEntry) {
  if (!treatmentRegistry) return null;
  let input = plannerInputFor(item, allocation, manifestEntry);
  if (!input) return null;
  const mapIntent = ["map-locator", "map-route", "map-choropleth", "globe-corridor"].includes(String(input.treatmentId || input.desiredTreatment || input.mapKind || ""))
    || Boolean(input.geodataBinding || input.geodata || input.tileBundle)
    || [input.coordinates, input.places, input.locations, input.geoPoints, input.regions, input.s06EvidenceRows].some(value => Array.isArray(value) && value.length);
  if (mapIntent) {
    try {
      input = await prepareGeodataForBeat({
        root: ROOT,
        episode: census.episode,
        allocationId: allocation.allocationId,
        input,
        assetDir: `assets/${census.episode}/maps`,
      });
      media.geodataBinding = structuredClone(input.geodataBinding);
      media.geodataPlaces = structuredClone(input.places || []);
      media.geodataCoordinates = structuredClone(input.coordinates || []);
    } catch (error) {
      if (!(error instanceof GeodataError)) throw error;
      if (error.code !== "geodata_ambiguous") throw error;
      // Do not widen or guess a place. The planner sees no geodata binding and therefore marks
      // every map rung ineligible; the next truthful ladder rung remains selectable.
      media.geodataError = { code: error.code, message: error.message, details: error.details || {} };
      input = { ...input, geodataBinding: null, geodata: null, tileBundle: null };
    }
  }
  const boundCatalogItem = input.catalogItem || input.treatmentParams?.catalogItem || input.assignment?.catalogItem;
  const catalogBindings = input.catalogBindings || input.assignment?.catalogBindings || (boundCatalogItem?.id ? {[boundCatalogItem.id]: {tier: boundCatalogItem.tier, version: boundCatalogItem.version, fixtureStatus: boundCatalogItem.fixtureStatus, installedFiles: boundCatalogItem.installedFiles, slotContract: {slots: boundCatalogItem.slots}, fixtureCacheKey: boundCatalogItem.fixtureCacheKey, brandTokens: boundCatalogItem.brandTokens}} : {});
  const result = planTreatment(input, {
    registry: treatmentRegistry,
    strategy: plannerStrategy(),
    look: plannerStrategy().lookProfile || style,
    catalogIndex,
    catalogBindings,
    engineWideFillPriority: true,
    fillFallbackOnly: true,
    noConsecutiveSameTreatment: true,
    noveltyRotation: true,
    maxConsecutiveHeavy: mediaReviewPolicy.visualFillPriority?.maxConsecutiveHeavy,
    history: plannerHistory.map(row => ({
      treatmentId: row.media?.treatmentId,
      timelineStartSec: row.timelineStartSec,
    })),
  });
  if (!result.selected) {
    media.treatmentLadder = result.treatmentLadder;
    media.catalogTreatmentCandidates = result.catalogCandidates || [];
    plannerHistory.push({ media, timelineStartSec: allocation?.timelineStartSec });
    return result;
  }
  // A designed evidence card has a separate, hash-bound spec and cannot be created by this
  // bridge from a planner skeleton. Keep the existing authored card unless its spec is present.
  if (result.treatmentId === "evidence-card" && !(allocation?.evidenceCardSpec || item?.evidenceCardSpec)) {
    media.treatmentLadder = result.treatmentLadder;
    plannerHistory.push({ media, timelineStartSec: allocation?.timelineStartSec });
    return result;
  }
  media.treatmentId = result.treatmentId;
  media.treatmentParams = structuredClone(result.treatmentParams || {});
  media.treatmentRationale = result.rationale;
  media.treatmentLadder = result.treatmentLadder;
  media.catalogTreatmentCandidates = result.catalogCandidates || [];
  if (result.treatmentParams?.catalogItem) media.catalogItem = structuredClone(result.treatmentParams.catalogItem);
  if (result.catalogBindings && typeof result.catalogBindings === "object") media.catalogBindings = structuredClone(result.catalogBindings);
  else if (catalogBindings && typeof catalogBindings === "object") media.catalogBindings = structuredClone(catalogBindings);
  if (boundCatalogItem && typeof boundCatalogItem === "object") media.catalogItem = structuredClone(boundCatalogItem);
  plannerHistory.push({ media, timelineStartSec: allocation?.timelineStartSec });
  return result;
}

// REAL SELECTION-ORDER MOTION TREATMENT (2026-07-20 fix, replaces the 2026-07-19 revision-2
// rotation): the previous version only ever rotated between two treatments (layered-blur and a
// 2-item MOTION_ALT_IMAGE alternate pool) regardless of what image_treatment_policy.json's own
// selectionOrder actually calls for -- 0 of EP001's 147 real-media beats ever received
// parallax-2.5d/contextual-evidence/collage-build, even where the underlying asset genuinely
// supported one. This version checks REAL signals before falling through to the restrained
// push/blur family, and never fabricates a treatment the asset can't honestly support:
//   1. parallax-2.5d -- only if a real cutout foregroundFile already exists for this exact
//      allocation (checked against assets/cutouts/<allocationId>.png). None exist yet for EP001
//      (assets/cutouts/ is empty); this stays correctly gated off until cutout.mjs actually runs
//      on a hero beat, not forced.
//   2. contextual-evidence -- only if the manifest's own relevance.reason for this asset
//      describes a genuine literal label/document match (readable/legible label or ingredient
//      list text), NOT this pipeline's honest thematic/category-level substitute language
//      ("truthfully carries ... context", "without impersonating a named brand" -- the sanctioned
//      fallback when no literal shot was found). Spot-checked against EP001's real manifest:
//      only 1 of 147 beats currently clears this bar, because almost none of the sourced stock
//      is an actual label/document photo -- that's a media-sourcing gap, not something this
//      selection function can or should paper over by mislabeling a lifestyle photo as archival
//      evidence.
//   3. collage-build -- only if collageCandidates (3-5 distinct already-reviewed real image
//      descriptors for a genuine recap/re-hook moment) was explicitly passed in; never invented.
//   4. Otherwise: the restrained push/blur family, rotated so consecutive same-kind stills don't
//      read as one unvarying treatment. detail-push and lateral-drift now render as genuinely
//      different camera motion in gen.mjs (2026-07-20 fix) -- previously both fell into gen.mjs's
//      shared else-branch and were visually identical despite the rotation here.
// PORTABILITY (2026-08-06): these two cue sets decide whether an asset gets the archival
// contextual-evidence treatment, and the literal set below is written in FOOD vocabulary
// ("ingredient list", "nutrition facts"). On a true-crime or finance channel a genuinely literal
// piece of evidence -- "the police report's case number is legible", "the filing's line items read
// clearly" -- would still match the niche-neutral half of the pattern, but nothing niche-specific
// would ever fire, so those channels could never reach contextual-evidence for their own document
// classes. The defaults below stay exactly as they were (this channel's behavior is unchanged);
// a channel that needs its own vocabulary now supplies it in its style profile as
// motionGrammar.evidenceCues.{literal,thematicFallback} (arrays of regex source strings) instead of
// hand-editing this gated tool. A present-but-malformed block is a hard FAIL, never a silent
// fall-back to this channel's food vocabulary -- silently using the wrong niche's cue list is the
// exact failure this override exists to prevent.
const DEFAULT_THEMATIC_FALLBACK = ["truthfully carries", "category-?level", "category context", "without impersonating", "thematic"];
const DEFAULT_LITERAL_EVIDENCE = ["legible", "readable text", "reads clearly", "document(?: text| line)?", "record(?: text| line)?", "source(?: text| line)?"];
function cueRegex(configured, fallback, where) {
  if (configured === undefined) return new RegExp(fallback.join("|"), "i");
  if (!Array.isArray(configured) || !configured.length || configured.some(p => typeof p !== "string" || !p.trim())) {
    throw new Error(`author_storyboard_draft: style profile motionGrammar.evidenceCues.${where} must be a non-empty array of non-empty regex source strings`);
  }
  try { return new RegExp(configured.join("|"), "i"); }
  catch (error) { throw new Error(`author_storyboard_draft: style profile motionGrammar.evidenceCues.${where} is not a valid regular expression (${error.message})`); }
}
const THEMATIC_FALLBACK_RE = cueRegex(style.motionGrammar?.evidenceCues?.thematicFallback, DEFAULT_THEMATIC_FALLBACK, "thematicFallback");
const LITERAL_EVIDENCE_RE = cueRegex(style.motionGrammar?.evidenceCues?.literal, DEFAULT_LITERAL_EVIDENCE, "literal");
function isLiteralEvidence(manifestEntry) {
  const reason = manifestEntry?.relevance?.reason || "";
  if (!reason || THEMATIC_FALLBACK_RE.test(reason)) return false;
  return LITERAL_EVIDENCE_RE.test(reason);
}
// PORTABILITY (2026-08-06): the layered-blur rationale used to index the style profile's rules by
// the literal key "product/food still", which exists ONLY in listicle_senior.json. Every other
// profile (documentary, true_crime, explainer -- all shipped in build/style_profiles/) has a rule
// covering the same treatment under its own niche-appropriate key ("single flattened editorial
// still", "single flattened location or evidence photo", "single flattened photo"), so a non-food
// channel emitted the string "undefined -- applied to this ... still" into every such beat's
// motionRationale. Look the rule up by the TREATMENT it prescribes instead of by one channel's key
// name; if the profile has no rule mentioning the treatment at all, say so plainly rather than
// interpolating undefined.
function ruleTextFor(treatment) {
  const rules = style.motionGrammar?.rules || {};
  for (const [key, text] of Object.entries(rules)) {
    if (typeof text === "string" && text.includes(treatment)) return `${key}: ${text}`;
  }
  return `profile "${style.id}" declares no motionGrammar rule mentioning ${treatment}`;
}
const MOTION_ALT_IMAGE = ["detail-push", "lateral-drift"];
// Counts CONSECUTIVE IMAGE beats regardless of productionClass -- resets only when a video or
// designed-scene beat interrupts the run. This targets the actual same-VISUAL-KIND runs the
// pattern-fatigue check measures (up to 6 consecutive image beats on EP001's real census), not
// same-productionClass runs, which are frequently shorter and under-trigger the rotation.
const _runState = { count: 0 };
// Short-beat override (2026-08-03, review-3 finding: layered-blur/lateral-drift's dual-layer or
// larger drift motion is imperceptible on a beat this brief; a beat this short is span-locked to
// its narration timing, so the fix is treatment choice, not duration). detail-push is the simplest
// single-axis push in the treatment set and the only one already used as the hero-beat escalation
// (see the HERO fix above) precisely because it reads fastest at a short hold.
const SHORT_BEAT_SEC = 3.0;
function motionTreatmentFor(isImage, {allocationId, manifestEntry, collageCandidates, span, imageTreatment} = {}) {
  if (!isImage) { _runState.count = 0; return undefined; }
  _runState.count += 1;
  if (allocationId && imageTreatment?.availability?.parallax25d && imageTreatment.foregroundFile && fs.existsSync(path.resolve(ROOT, imageTreatment.foregroundFile))) return {treatment: "parallax-2.5d", foregroundFile: imageTreatment.foregroundFile, foregroundSha256: imageTreatment.foregroundSha256};
  if (isLiteralEvidence(manifestEntry)) return {treatment: "contextual-evidence"};
  // provenance-frame modifier (2026-07-27, image_treatment_policy.json addition): collage-build
  // beats genuinely stitch 3-5 distinct real images that were sourced independently -- exactly the
  // mismatched-provenance/resolution case research/reference_videos/GEMINI_REANALYSIS_2026-07-27.md
  // finding #4 documented a shared vignette/border frame unifying. Auto-attach it here rather than
  // leaving it as an unused config entry, since every collage-build beat genuinely qualifies.
  if (Array.isArray(collageCandidates) && collageCandidates.length >= 3 && collageCandidates.length <= 5) return {treatment: "collage-build", collageFiles: collageCandidates, motionModifiers: ["provenance-frame"]};
  if (typeof span === "number" && span < SHORT_BEAT_SEC) return {treatment: "detail-push", shortBeatOverride: true};
  if (_runState.count % 3 === 0) return {treatment: MOTION_ALT_IMAGE[(Math.floor(_runState.count / 3) - 1) % MOTION_ALT_IMAGE.length]};
  return {treatment: "layered-blur"};
}

const allocations = [...census.allocations].sort((a, b) => a.timelineStartSec - b.timelineStartSec);
const adaptiveBoundaries = buildSectionBoundaries({ durationSec: census.durationSec, beats: allocations });
function fitPacing(span, naturalClass, sectionName) {
  const visual = adaptiveContract.values.sections[sectionName]?.visual;
  if (!visual) throw new Error(`author_storyboard_draft: adaptive contract has no ${sectionName} pacing section`);
  const range = [Number(visual.minShotSec), Number(visual.maxShotSec)];
  const normalized = (span - range[0]) / Math.max(0.001, range[1] - range[0]);
  const informationDensity = normalized < 0.33 ? "high" : normalized > 0.67 ? "low" : "medium";
  return { pacingClass: naturalClass, informationDensity, plannedShotSec: Number(span.toFixed(2)) };
}
const plannerHistory = [];

const beats = [];
for (const [index, allocation] of allocations.entries()) {
  const item = planByName.get(allocation.terminalItem);
  const selectedCensusItem = (Array.isArray(census.items) ? census.items : []).find(row => row.allocationId === allocation.allocationId && row.name === allocation.terminalItem);
  if (typeof allocation.scriptBeatId !== "string" || !allocation.scriptBeatId || item?.scriptBeatId !== allocation.scriptBeatId)
    throw new Error(`storyboard draft lineage missing or drifted for allocation ${allocation.allocationId} — refuse to infer from opaque storyboard beat id`);
  const span = allocation.timelineEndSec - allocation.timelineStartSec;
  const sectionName = sectionNameFor(allocation, allocation.timelineStartSec, adaptiveBoundaries) || "body";
  const cue = extractCue(item);
  const isEvidenceCard = allocation.selectedMediaType === "evidence-card" || allocation.assignmentResolution === "evidence-card" || item?.assignmentResolution === "evidence-card";
  const isDesigned = allocation.selectedMediaType === "designed" || isEvidenceCard;
  const manifestEntry = isDesigned ? null : (manifestByBasename.get(path.basename(String(allocation.selectedFile || ""))) || manifestByName.get(allocation.terminalItem));
  const rationale = rationaleFor(item, manifestEntry);
  const topicPoolMatch = item?.topicPoolMatch ?? allocation.topicPoolMatch ?? selectedCensusItem?.topicPoolMatch ?? (selectedCensusItem?.tier === "topic-pool" ? {
    tier: selectedCensusItem.tier,
    candidateId: selectedCensusItem.selected?.candidateId ?? null,
    fileSha256: selectedCensusItem.selected?.fileSha256 ?? null,
    mediaType: selectedCensusItem.selected?.mediaType ?? selectedCensusItem.mediaType ?? null,
    specSha256: selectedCensusItem.selected?.specSha256 ?? null,
  } : undefined);
  const sourceCandidateId = allocation.selectedCandidateId ?? selectedCensusItem?.selected?.candidateId ?? manifestEntry?.candidateId;
  let evidenceSpec = null;

  const media = {
    source: isDesigned ? "own" : "stock-api",
    allocationId: allocation.allocationId,
    mediaType: allocation.selectedMediaType,
    timelineStartSec: allocation.timelineStartSec,
    timelineEndSec: allocation.timelineEndSec,
    rationale,
    treatmentId: item?.treatmentId || (isEvidenceCard ? "evidence-card" : allocation.selectedMediaType === "video" ? "video" : isDesigned ? "designed-scene" : "still-motion"),
    treatmentParams: structuredClone(item?.treatmentParams || {}),
    assetClass: item?.assetClass || (isDesigned && !isEvidenceCard ? "designed-html" : allocation.selectedMediaType || "image"),
    rightsPolicyId: item?.rightsPolicyId || (isEvidenceCard ? "project-designed-sourced-claim" : isDesigned ? "project-designed" : allocation.selectedMediaType === "video" ? "reviewed-video" : "reviewed-media"),
    qaProfileId: item?.qaProfileId || (isEvidenceCard ? "evidence-card-v1" : isDesigned ? "designed-scene-v1" : allocation.selectedMediaType === "video" ? "video-v1" : "still-motion-v1"),
    treatmentRationale: item?.treatmentRationale || rationale,
    ...(item?.treatmentLadder !== undefined || allocation.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(item?.treatmentLadder ?? allocation.treatmentLadder) } : {}),
    ...(item?.motionTreatment !== undefined || allocation.motionTreatment !== undefined ? { motionTreatment: item?.motionTreatment ?? allocation.motionTreatment } : {}),
    ...(topicPoolMatch !== undefined ? { topicPoolMatch: structuredClone(topicPoolMatch) } : {}),
    ...((item?.generatedResidual ?? allocation.generatedResidual ?? allocation.generatedIllustration) !== undefined ? { generatedResidual: structuredClone(item?.generatedResidual ?? allocation.generatedResidual ?? allocation.generatedIllustration) } : {}),
    ...((item?.catalogItem ?? item?.treatmentParams?.catalogItem) !== undefined ? { catalogItem: structuredClone(item?.catalogItem ?? item.treatmentParams.catalogItem) } : {}),
    ...(item?.catalogBindings !== undefined ? { catalogBindings: structuredClone(item.catalogBindings) } : {}),
    ...(item?.sourceType !== undefined ? { sourceType: item.sourceType } : allocation.outcome === "generated-selected" ? { sourceType: "generated-residual" } : {}),
    ...(sourceCandidateId !== undefined ? { sourceCandidateId } : {}),
  };
  media.evidenceBearing = allocation.evidenceBearing === true;
  media.evidenceClaimIds = [...new Set((Array.isArray(allocation.evidenceClaimIds) ? allocation.evidenceClaimIds : []).map(String))];
  media.evidenceSources = structuredClone(Array.isArray(allocation.evidenceSources) ? allocation.evidenceSources : []);
  media.mustAvoid = structuredClone(Array.isArray(item?.mustAvoid) ? item.mustAvoid : []);
  media.mustAvoidEvidence = structuredClone(allocation.selectionVisualReview?.mustAvoidEvidence || manifestEntry?.mustAvoidEvidence || []);
  if (isDesigned) {
    media.sourceType = isEvidenceCard ? "evidence-card" : "designed-scene";
    media.designRationale = item?.designNote || rationale;
    if (!isEvidenceCard && item?.visualBaseAsset) {
      const errors = validateReviewedStillAsset({root: ROOT, asset: item.visualBaseAsset});
      if (errors.length) throw new Error(`author_storyboard_draft: allocation ${allocation.allocationId} has an invalid reviewed photo base: ${errors.join("; ")}`);
      media.visualBaseAsset = structuredClone(item.visualBaseAsset);
    }
    if (isEvidenceCard) {
      const spec = allocation.evidenceCardSpec || item?.evidenceCardSpec;
      if (!spec?.claimText || !spec?.source?.name) throw new Error(`storyboard draft: evidence-card ${allocation.allocationId} lacks its hash-bound claim/source spec`);
      evidenceSpec = spec;
      media.assignmentResolution = "evidence-card";
      media.evidenceCardSpec = spec;
      media.cardHeadline = spec.claimText;
      media.cardClaim = spec.claimText;
      media.evidenceSource = spec.source;
      media.evidenceSources = spec.sources;
      media.optionalAssets = spec.optionalAssets || {logo: null, still: null};
    }
  } else {
    media.file = allocation.selectedFile;
    if (allocation.selectedMediaType === "image") {
      const treatment = allocation.imageTreatment || {};
      media.imageTreatmentAvailability = {
        cutout: treatment.availability?.cutout === true,
        parallax25d: treatment.availability?.parallax25d === true,
        depthMap: treatment.availability?.depthMap === true,
        depthDriven: treatment.availability?.depthDriven === true,
      };
      if (treatment.evidence) media.imageTreatmentEvidence = { ...treatment.evidence, allocationId: allocation.allocationId };
      if (treatment.foregroundFile) { media.foregroundFile = treatment.foregroundFile; media.foregroundSha256 = treatment.foregroundSha256; media.maskConfidence = 0.9; }
      if (treatment.availability?.depthDriven && treatment.depthFile && treatment.sourceBinding) {
        const enabledIds = new Set(plannerStrategy()?.treatments?.enabledTreatments || []);
        const depthIds = ["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom"]
          .filter(id => enabledIds.has(id) && treatmentRegistry?.treatments?.some(row => row.id === id));
        media.catalogTreatmentParamsById = Object.fromEntries(depthIds.map(id => [id, {
          source: structuredClone(treatment.sourceBinding), imageFile: media.file,
          depthMap: { file: treatment.depthFile, sha256: treatment.depthSha256, maskConfidence: 0.9 },
          foregroundFile: treatment.foregroundFile, foregroundSha256: treatment.foregroundSha256,
        }]));
      }
      media._cameraSubjectBbox = subjectBboxForShot({
        ...item,
        subjectBbox: treatment.subjectBbox || treatment.trackingBbox,
        assignment: { ...allocation, reviewGrounding: manifestEntry?.reviewGrounding || manifestEntry?.grounding || manifestEntry?.targetBox },
        media: item?.media,
      });
      const pick = motionTreatmentFor(true, {allocationId: allocation.allocationId, manifestEntry, collageCandidates: allocation.collageCandidates, span, imageTreatment: treatment});
      media.motionTreatment = pick.treatment;
      if (pick.foregroundFile) media.foregroundFile = pick.foregroundFile;
      if (pick.foregroundSha256) media.foregroundSha256 = pick.foregroundSha256;
      if (pick.collageFiles) media.collageFiles = pick.collageFiles;
      if (pick.motionModifiers) media.motionModifiers = pick.motionModifiers;
      media.motionRationale = pick.shortBeatOverride
        ? `Short-beat override: this beat's span (${span.toFixed(2)}s, locked to its narration/census timing) is below the ${SHORT_BEAT_SEC}s threshold below which layered-blur/lateral-drift's larger or dual-layer motion can't register -- detail-push's single-axis push is the fastest-reading treatment in the set, so it is used here instead without altering the census-locked duration.`
        : pick.treatment === "parallax-2.5d"
        ? `Verified cutout foreground exists for this allocation; isolated-subject hero treatment per image_treatment_policy.json's selectionOrder.`
        : pick.treatment === "contextual-evidence"
        ? `Manifest evidence confirms a genuine legible label/document match (not a thematic substitute) for this beat -- archival-evidence treatment per image_treatment_policy.json's selectionOrder: ${manifestEntry?.relevance?.reason || rationale}`
        : pick.treatment === "collage-build"
        ? `3-5 distinct already-reviewed real images support a genuine collage moment for this recap/re-hook beat per image_treatment_policy.json's selectionOrder; provenance-frame modifier applied since these are independently-sourced images of mixed native resolution (image_treatment_policy.json modifiers.provenance-frame).`
        : pick.treatment === "layered-blur"
        ? `${ruleTextFor("layered-blur")} -- applied to this ${allocation.productionClass} still per profile "${style.id}".`
        : `Restrained alternate (${pick.treatment}) per profile "${style.id}"'s "lateral-drift or detail-push for restrained alternates" rule, rotated in to avoid a monotone treatment across this beat's run of consecutive ${allocation.productionClass} stills.`;
    }
  }

  if (media.imageTreatmentEvidence) {
    const treatmentErrors = validateImageTreatmentBinding({root: ROOT, episode: census.episode, media});
    if (treatmentErrors.length) throw new Error(`author_storyboard_draft: allocation ${allocation.allocationId} has invalid still-treatment evidence: ${treatmentErrors.join("; ")}`);
  }

  await applyPlannedTreatment(media, item, allocation, manifestEntry);

  const pacing = fitPacing(span, allocation.productionClass, sectionName);

  beats.push({
    id: allocation.beatId,
    scriptBeatId: allocation.scriptBeatId,
    cue,
    visual_intent: isEvidenceCard
      ? `Show the exact sourced claim text on a deterministic evidence card, with the source name ${evidenceSpec.source.name} visible for independent frame review; never imitate the product or document.`
      : item?.visualIntent || rationale,
    ...(isEvidenceCard ? {
      viewer_takeaway: `The viewer can read the sourced claim exactly as written and identify its source: ${evidenceSpec.source.name}.`,
      must_show: [evidenceSpec.claimText, `Source: ${evidenceSpec.source.name}`],
      avoid: ["fabricated packaging, labels, documents, certifications, or screenshots", "unattributed or altered claim text"],
    } : {}),
    narrativeRole: allocation.productionClass,
    sectionName,
    media,
    timelineStartSec: allocation.timelineStartSec,
    timelineEndSec: allocation.timelineEndSec,
    heroMoment: false,
    transition: chooseAdaptiveTransition(adaptiveContract, sectionName, "hard-cut"),
    _pacing: pacing,
    _productionClass: allocation.productionClass,
  });
}

// Hero-moment cadence is read from the same section contract enforced by storyboard lock.
const durationSec = census.durationSec;
const windows = Math.ceil(durationSec / 300);
// SPREAD-ACROSS-WINDOW SELECTION (2026-07-19, revision-2 fix): picking the first N candidates in
// chronological order clusters hero moments right at the window's opening seconds (confirmed on
// EP001's revision-1 draft: window 3's two hero beats landed 4.9s apart, both within the first 10s
// of a 278s window) -- a hero moment is meant to ANCHOR its window, which a beat needs real
// separation to do. Pick evenly spaced positions across the candidate pool's own chronological
// order instead of the first K.
function spreadPick(candidates, k) {
  const sorted = [...candidates].sort((a, b) => a.timelineStartSec - b.timelineStartSec);
  if (sorted.length <= k) return sorted;
  const picks = [];
  for (let i = 0; i < k; i++) picks.push(sorted[Math.round((i + 0.5) * sorted.length / k)] ?? sorted.at(-1));
  return [...new Set(picks)];
}
for (let w = 0; w < windows; w++) {
  const windowStart = w * 300, windowEnd = Math.min(durationSec, (w + 1) * 300);
  const sectionName = sectionNameFor({}, (windowStart + windowEnd) / 2, adaptiveBoundaries) || "body";
  const cadence = adaptiveContract.values.sections[sectionName].retention.heroMomentsPerFiveMinutes;
  const heroMin = Number(cadence.min), heroMax = Number(cadence.max);
  const inWindow = beats.filter((b) => b.timelineStartSec >= windowStart && b.timelineStartSec < windowEnd);
  const designedInWindow = inWindow.filter((b) => b._productionClass === "designed-takeover");
  const pool = designedInWindow.length >= 2 ? designedInWindow : inWindow;
  const picks = spreadPick(pool, Math.min(heroMax, Math.max(heroMin, Math.min(2, inWindow.length))));
  for (const b of picks) {
    b.heroMoment = {
      type: b._productionClass === "designed-takeover" ? "full-takeover" : "evidence-reveal",
      rationale: `Anchors window ${w + 1} (${windowStart}-${windowEnd.toFixed(0)}s): ${b.cue.slice(0, 80)}${b.cue.length > 80 ? "…" : ""}`,
    };
  }
}

// Hero-beat visual differentiation (2026-08-03, independent-review finding): heroMoment is decided
// AFTER motionTreatment is picked above, so a hero beat previously got the same treatment as any
// other beat of its type -- no visual signal that this is the anchor moment for its window. Keep
// timing untouched (it is locked to narration/census timing; stretching it would desync audio,
// which is a worse defect than a plain hold), but intensify the still treatment to the strongest
// tier and record why, so hero status is visually legible without changing the cut.
for (const b of beats) {
  const subjectBbox = b.media._cameraSubjectBbox;
  delete b.media._cameraSubjectBbox;
  if (b.heroMoment && subjectBbox && b.media.catalogTreatmentParamsById) {
    const enabledIds = new Set(plannerStrategy()?.treatments?.enabledTreatments || []);
    const base = b.media.catalogTreatmentParamsById["camera-rig-depth-stack"] || b.media.catalogTreatmentParamsById["parallax-zoom"];
    if (enabledIds.has("camera-dolly-zoom") && base && treatmentRegistry?.treatments?.some(row => row.id === "camera-dolly-zoom")) {
      b.media.catalogTreatmentParamsById["camera-dolly-zoom"] = { ...structuredClone(base), target: subjectBbox };
    }
  }
  if (!b.heroMoment) continue;
  if (b.media.mediaType === "image" && b.media.motionTreatment && b.media.motionTreatment !== "parallax-2.5d") {
    const priorTreatment = b.media.motionTreatment;
    b.media.motionTreatment = "detail-push";
    b.media.motionRationale = `HERO beat (${b.heroMoment.type}): upgraded from "${priorTreatment}" to a deliberate detail-push per image_treatment_policy.json's escalation for anchor moments -- distinguishes this beat's hold from surrounding non-hero stills without altering its census-locked duration.`;
  } else if (b.media.mediaType === "video") {
    b.media.heroRationale = `HERO beat (${b.heroMoment.type}): this video hold is the window's anchor moment; no motion treatment applies to video, so distinction comes from framing/pacing plan and the heroMoment cadence itself, not an added effect.`;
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

// EDITORIAL LAYER (2026-08-09, Phase 3.0 slice B). This tool assembles what is transcription and
// leaves what is judgment to the author -- editorialScenes[] is entirely judgment (card copy,
// placement, chapter grouping), so it is never generated here. Three states stay separate:
//
//   authoring scaffold  ->  authored payload  ->  locked valid storyboard
//
// --emit-editorial-scaffold writes the REQUIREMENTS (which slots, which item numbers, which field
// shapes, what may not be authored), derived wholly from legacy_data_contract.json. That file is
// prompt/worklist input; it is not a storyboard and is never embedded in one.
// --editorial reads a COMPLETED payload back and embeds it, but only after it passes the same
// strict slice-A validation the lock gate applies. An incomplete authoring response is a failed
// run, not a draft to be locked later: this tool refuses it rather than writing a storyboard whose
// invalidity is meant to be read as a to-do list. Without --editorial the draft simply carries no
// editorial layer, which is a legitimate pre-authoring draft state (the gate requires the layer at
// "final", not before) rather than a half-written one.
// The evidence a stat's NUMBER must come from: the script package's drawable claims and the
// canonical transcript. Never hardcodes an episode id -- it resolves from the census, per
// build/tools/CLAUDE.md. Fails closed by construction: if neither source is present the corpus is
// empty and every authored stat is reported as untraceable, rather than all of them passing.
const statCorpus = () => {
  const ep = String(census.episode || "");
  const parts = [];
  for (const rel of [["scripts", ep, "beats.json"], ["scripts", ep, "script.md"],
                     ["videos", ep, "build", "transcript", "audio.json"]]) {
    const p = path.join(ROOT, ...rel);
    if (fs.existsSync(p)) parts.push(fs.readFileSync(p, "utf8"));
  }
  if (!parts.length) console.error(`author_storyboard_draft: WARNING — no script package or transcript found for ${ep}; every authored stat value will be reported as untraceable (fail-closed, not a skip)`);
  return parts.join("\n");
};

const editorialScaffoldOut = value("--emit-editorial-scaffold");
const editorialPayloadPath = value("--editorial");
// THE EPISODE'S ITEM SET, from explicit script structure (2026-08-09, Phase 3.0 slice D).
//
// This used to be `beats.map(b => itemNumberForBeat(b.id))` over the STORYBOARD allocation beats, so
// the scaffold's item list depended on how those ids were spelled. On EP900 (`item_3_shot001`) that
// regex matched nothing, the scaffold published `itemNumbers: []`, and validateEditorialScenes()'s
// coverage check would then have rejected every authored item scene as belonging to no item -- a
// silent empty item set presented to the author as their mistake.
//
// The item set is now read from the authored script beats, where the user decision places it, and it
// FAILS CLOSED: an unreadable item set stops the run here, before any creative authoring happens,
// rather than becoming the empty one.
const scriptBeatsFile = path.join(ROOT, "scripts", String(census.episode || ""), "beats.json");
let itemNumbers;
try {
  if (!fs.existsSync(scriptBeatsFile))
    throw new ItemStructureError(`${path.relative(ROOT, scriptBeatsFile).split("\\").join("/")} is missing — the authored script beats are where an episode's item set is declared`);
  itemNumbers = legacyItemNumbers(readEpisodeItemStructure({ root: ROOT,
    beats: readJson(scriptBeatsFile).beats,
    source: path.relative(ROOT, scriptBeatsFile).split("\\").join("/"),
  }));
} catch (e) {
  console.error(`author_storyboard_draft: ${e.message}`);
  process.exit(1);
}
let editorialContract;
try { editorialContract = loadEditorialContract(ROOT, intel.editorialScenes?.contractFile); }
catch (e) { console.error(`author_storyboard_draft: ${e.message}`); process.exit(1); }

if (editorialScaffoldOut) {
  const scaffold = buildEditorialScaffold({ contract: editorialContract, itemNumbers });
  const p = path.resolve(ROOT, editorialScaffoldOut);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(scaffold, null, 2)}\n`);
  console.log(`author_storyboard_draft: wrote editorial authoring scaffold -> ${path.relative(ROOT, p)}`);
  console.log(`  ${scaffold.globalSlots.filter((s) => s.required).length} required global slot(s), ${itemNumbers.length} item(s), chapter grouping NOT supplied (creative decision)`);
}

let editorialScenes;
if (editorialPayloadPath) {
  const p = path.resolve(ROOT, editorialPayloadPath);
  let payload;
  try { payload = readJson(p); } catch (e) { console.error(`author_storyboard_draft: --editorial ${path.relative(ROOT, p)}: ${e.message}`); process.exit(1); }
  const scenes = Array.isArray(payload) ? payload : payload.editorialScenes;
  if (!Array.isArray(scenes)) { console.error(`author_storyboard_draft: --editorial ${path.relative(ROOT, p)} has no editorialScenes[] array`); process.exit(1); }
  const doc = { editorialScenes: scenes };
  // Validated at "final" strictness deliberately: an editorial layer that could not lock has no
  // business being embedded, and catching it here names the missing slot instead of surfacing it
  // much later as an unguarded gen.mjs dereference.
  const errs = validateEditorialScenes({
    doc, stage: "final", policy: intel.editorialScenes, contract: editorialContract,
    durationSec, continuity: Number(intel.timeline?.continuityToleranceSec || 0.05), hasSubstance,
    expectedItemNumbers: itemNumbers,
  });
  // Stat values are the one authored field with a sourced half: the number must be SELECTED from
  // the script or transcript, never composed. Checked here because this is the first stage that
  // has both the authored payload and the evidence corpus open.
  errs.push(...checkStatTraceability({ doc, contract: editorialContract, corpus: statCorpus() }));
  if (errs.length) {
    for (const e of errs) console.error(`  ✘ ${e}`);
    console.error(`author_storyboard_draft: --editorial payload has ${errs.length} violation(s) — an incomplete or untraceable editorial layer is a failed authoring run, not a draft. Fix the payload and re-run; nothing downstream has authority to fill these in.`);
    process.exit(1);
  }
  editorialScenes = scenes;
  console.log(`author_storyboard_draft: embedded ${scenes.length} editorial scene(s) (validated at lock strictness)`);
}

const storyboard = {
  episode: census.episode,
  authoringRoute: {provider: "claude-local", model: "claude-opus-5-5", role: "outer-supervisor-editorial-author", scaffold: "deterministic"},
  styleProfile: styleProfileId,
  durationSec,
  ...(editorialScenes ? { editorialScenes } : {}),
  nicheConfirmation: {
    method: "clear_from_script",
    confidence: channelProfile.confidence >= 0.6 ? "high" : "medium",
    details: `Derived from channel_profile.json's weighted mix (dominant "${Object.entries(channelProfile.profile_mix).sort((a, b) => b[1] - a[1])[0][0]}" at confidence ${channelProfile.confidence}); evidence: ${(channelProfile.evidence || []).join(" ")}`,
  },
  footageResearch: {
    specificQueries: [],
    note: `Specific-footage research was performed exhaustively at the S08-S17 sourcing stage (media_census.mjs), not re-run here: every allocation's media_plan.json item carries its own searchPasses[] (literal-subject/named-entity/date-era/location/primary-source-artifact/archival-audiovisual/contextual-substitute) and every documented miss is recorded in assets/history/_review/library_miss_*.json. This storyboard stage binds those already-verified results rather than re-searching.`,
  },
  musicTimeline: {
    manifest: path.relative(ROOT,musicManifestPath).replaceAll("\\","/"),
    sha256: musicManifestSha256,
    cueIds: musicManifest.cues.map(cue=>cue.id),
  },
  pacingPlan: { beatDecisions },
  beats,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(storyboard, null, 2)}\n`);
console.log(`author_storyboard_draft: wrote ${beats.length} beats -> ${path.relative(ROOT, outPath)}`);
console.log(`hero moments: ${beats.filter((b) => b.heroMoment).length}`);
