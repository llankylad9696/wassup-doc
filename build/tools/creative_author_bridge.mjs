#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {flagValue,renameWithRetry} from "./lib/files.mjs";
import {fileURLToPath} from "node:url";
import {runLlmTask, isCreativeAuthorRouteAllowed, releaseCreativeCallForRun} from "./lib/llm_client.mjs";
import {creativeAuthorRouteRevision, creativeAuthorReuseIdentity, sameCreativeReuseIdentity} from "./lib/creative_reuse_identity.mjs";
import {MEDIA_INTENT_MINIMUMS, mediaIntentRowConflicts} from "./bind_media_plan_intent.mjs";
import {validateCatalogAdoptedParams} from "../treatments/catalog_adopted.mjs";
import {
  bindOrFallbackCatalogItem, catalogEvidenceForBeat, createGenericCatalogBindingRecord, rankCatalogForBeat,
  catalogItemPolicyStatus, validateAuthoredCatalogTransition,
} from "./lib/hyperframes_catalog.mjs";
import {loadChannelStandards} from "./lib/channel_standards.mjs";
import {validateImageTreatmentBinding} from "./lib/image_treatment.mjs";

const ROOT = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const S09_PROMPT_TRIPWIRE_BYTES = 256 * 1024;
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const inside = (root, relative) => {
  const resolved = path.resolve(root, relative);
  if (resolved === root || !resolved.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error(`unsafe creative input path: ${relative}`);
  return resolved;
};

function readBoundInputs(root, task) {
  return (task.inputEvidence || []).map(evidence => {
    const relative = norm(evidence.path);
    const file = inside(root, relative);
    if (!evidence.exists || !fs.existsSync(file)) {
      if ((task.optionalInputs || []).includes(relative)) return null;
      throw new Error(`creative input missing: ${relative}`);
    }
    const bytes = fs.readFileSync(file);
    if (sha(bytes) !== evidence.sha256) throw new Error(`creative input changed after supervisor binding: ${relative}`);
    const content = evidence.content ?? bytes.toString("utf8");
    return {path: relative, sha256: evidence.sha256, content};
  }).filter(Boolean);
}

function approvedCatalog(root, scaffold = {}) {
  const catalog = readJson(inside(root, "build/config/hyperframes_catalog_adopted.json"));
  const domain = readJson(inside(root, "build/config/domain_strategies.json"));
  const profileFile = inside(root, "build/intelligence/channel_profile.json");
  const profile = fs.existsSync(profileFile) ? readJson(profileFile) : {};
  const strategyId = String(scaffold.domainStrategy || scaffold.domain_strategy || profile.domain_strategy || "engineering-megaprojects").toLowerCase();
  const strategy = domain.strategies?.[strategyId] || (domain.id === strategyId ? domain : null);
  const enabled = new Set(strategy?.treatments?.enabledTreatments || []);
  return catalog.items.filter(item => enabled.has(item.id));
}

function storyboardCatalog(root, scaffold = {}) {
  const indexPath = inside(root, "build/runtime/maintenance/hyperframes_catalog_index.json");
  if (!fs.existsSync(indexPath)) throw new Error("storyboard catalog index missing; run the daily pinned HyperFrames registry refresh before storyboarding");
  const index = readJson(indexPath);
  if (index?.kind !== "hyperframes-catalog-index" || !Array.isArray(index.items) || index.counts?.total !== index.items.length) throw new Error("storyboard catalog index is malformed or incomplete");
  const profile = readJson(inside(root, "build/intelligence/channel_profile.json"));
  const policy = profile.catalogPolicy;
  if (!policy || !Array.isArray(policy.allowCategories) || !Array.isArray(policy.avoidCategories) || !Array.isArray(policy.avoidItems) || !Array.isArray(policy.preferItems) || typeof policy.notes !== "string") throw new Error("channel catalogPolicy is missing or incomplete");
  const standards = loadChannelStandards(root, profile) || {};
  const historyPath = inside(root, "build/runtime/catalog_selection_history.json");
  const history = fs.existsSync(historyPath) ? readJson(historyPath) : {};
  const rankedByBeat = (Array.isArray(scaffold.beats) ? scaffold.beats : []).map(beat => ({
    beatId: beat.id,
    items: rankCatalogForBeat(index, {profile, beat: {
      ...beat,
      visual_intent: `${beat.visual_intent || ""} ${beat.media?.imageTreatmentAvailability?.parallax25d ? "verified foreground cutout and 2.5D parallax layers" : ""} ${beat.media?.imageTreatmentAvailability?.depthDriven ? "verified 16-bit depth map for camera-rig depth stack parallax zoom" : ""}`.trim(),
    }, standards, history}),
  }));
  return {index, policy, rankedByBeat};
}

export function formatStoryboardCatalog(root, scaffold) {
  const full = storyboardCatalog(root, scaffold);
  const enabledIntegratedIds = new Set(approvedCatalog(root, scaffold).map(item => item.id.toLowerCase()));
  const lines = [];
  const compactItems = new Map();
  const maxRank = new Map();
  for (const beat of scaffold.beats || []) {
    const ranked = full.rankedByBeat.find(row => row.beatId === beat.id)?.items || [];
    lines.push(`\nRANKED FOR BEAT ${beat.id}:`);
    const available = beat.media?.imageTreatmentAvailability;
    if (available) lines.push(`- Verified still layers: cutout=${available.cutout ? "yes" : "no"}; parallax-2.5d=${available.parallax25d ? "yes" : "no"}; depth-driven=${available.depthDriven ? "yes" : "no"}. Choose only an available layer-backed treatment; the binder supplies exact paths and hashes.`);
    const topIntegrated = ranked.filter(item => item.tier === "integrated").slice(0, 5);
    if (available?.depthDriven) {
      const depthItems = ranked.filter(item => item.tier === "integrated" && enabledIntegratedIds.has(item.id.toLowerCase()) && ["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom"].includes(item.id));
      for (const item of depthItems) if (!topIntegrated.some(existing => existing.id === item.id)) topIntegrated.push(item);
    }
    const topCatalog = ranked.filter(item => item.tier === "catalog" && item.allowed).slice(0, 8);
    for (const item of [...topIntegrated, ...topCatalog]) lines.push(`- ${item.id} [${item.tier}; ${item.allowed ? `score ${item.rankScore}` : `excluded: ${item.excludedBy}`}]; ${item.selectionHint}`);
    for (const item of ranked) {
      compactItems.set(item.id.toLowerCase(), item);
      maxRank.set(item.id.toLowerCase(), Math.max(maxRank.get(item.id.toLowerCase()) ?? -Infinity, item.rankScore));
    }
  }
  const fullIndex = [...compactItems.values()].sort((a, b) => (a.tier === "integrated" ? 0 : 1) - (b.tier === "integrated" ? 0 : 1)
    || Number(b.allowed) - Number(a.allowed) || (maxRank.get(b.id.toLowerCase()) || 0) - (maxRank.get(a.id.toLowerCase()) || 0) || a.id.localeCompare(b.id))
    .map(item => ({id:item.id,title:item.title,tier:item.tier,category:item.category,description:String(item.description || "").slice(0,360),tags:item.tags,slots:item.slots,tone:item.tone,energy:item.energy,nicheSuitabilityHints:item.nicheSuitabilityHints,factualSafetyNotes:item.factualSafetyNotes,compatibility:item.compatibility,license:item.license,licenseEvidence:item.licenseEvidence,allowed:item.allowed,excludedBy:item.excludedBy,rankScore:maxRank.get(item.id.toLowerCase()),selectionHint:item.selectionHint,integratedFit:item.integratedTreatment?.whenToUse || null}));
  return `\nFULL PINNED HYPERFRAMES CATALOG INDEX (${full.index.counts.total} items; ${full.index.counts.integratedRegistryItems + full.index.counts.integratedExamplePorts} integrated ports first, ${full.index.counts.genericCatalogItems} generic registry items), ranked per this video below:\nChannel policy: ${JSON.stringify(full.policy)}\nItems appear once in the ranked full index; integrated ports always precede generic entries. Per-beat shortlists reflect this channel's loaded standards, exact beat intent, policy, and available variation history. Excluded entries remain visible for transparency and must not be selected. Integrated treatments have source-aware typed contracts. Generic catalog items require a per-beat reason, typed slots, on-demand install, and a brand-token/version-keyed fixture render before use. If binding or verification fails, fail closed and use/report an already-bound integrated fallback. Treatments never provide factual evidence. Authored transitions must cite an editorial reason for the exact adjacent seam; renderer-scheduled or automatic transitions are forbidden.\nPER-BEAT SHORTLISTS:${lines.join("\n")}\n\nCOMPLETE VIDEO-RANKED INDEX (all ${fullIndex.length} items):\n${JSON.stringify(fullIndex)}`;
}

export async function bindAuthoredCatalogSelections({intent, scaffold, census, root = ROOT, install, verifyFixture} = {}) {
  const nextIntent = structuredClone(intent), nextScaffold = structuredClone(scaffold);
  const catalog = storyboardCatalog(root, nextScaffold), profile = readJson(inside(root, "build/intelligence/channel_profile.json"));
  const integratedItems = approvedCatalog(root, nextScaffold).map(item => ({...item, tier: "integrated"}));
  const beats = new Map(nextScaffold.beats.map(beat => [beat.id, beat]));
  const brandPalette = profile.lookProfile?.palette || {}, typography = profile.lookProfile?.typography || {};
  const brandTokens = {
    accent: brandPalette.signal || brandPalette.accent || "#dca64b",
    background: brandPalette.ink || brandPalette.background || "#111318",
    foreground: brandPalette.paper || brandPalette.foreground || "#f4f4f1",
    fontFamily: `${typography.body || typography.display || "Inter"}, sans-serif`,
  };
  const bound = [];
  for (const row of nextIntent.beats || []) {
    const itemId = row.treatment?.catalogItemId;
    if (!itemId) continue;
    const beat = beats.get(row.beatId);
    if (!beat) throw new Error(`catalog-storyboard: generic item ${itemId} names unknown beat ${row.beatId}`);
    const item = catalog.index.items.find(candidate => candidate.id.toLowerCase() === String(itemId).toLowerCase());
    if (!item || item.tier !== "catalog") throw new Error(`catalog-storyboard: generic item ${itemId} is not in the current non-integrated catalog`);
    const status = catalogItemPolicyStatus(item, catalog.policy);
    if (!status.allowed) throw new Error(`catalog-storyboard: item ${itemId} excluded by channel policy (${status.excludedBy})`);
    const reason = String(row.treatment.catalogReason || "").trim();
    if (reason.length < 24) throw new Error(`catalog-storyboard: generic item ${itemId} needs an item-specific beat reason`);

    const availableFallbacks = integratedItems.filter(candidate => beat.media?.catalogTreatmentParamsById?.[candidate.id]);
    const currentFallbackId = String(beat.media?.catalogTreatmentId || beat.media?.treatmentId || "").toLowerCase();
    const fallback = availableFallbacks.find(candidate => candidate.id.toLowerCase() === currentFallbackId) || availableFallbacks[0] || null;
    const fallbackMedia = fallback ? {...beat.media, catalogTreatmentId: fallback.id} : beat.media;
    const options = {
      root, item, slots: row.treatment.catalogSlots || {}, brandTokens,
      evidenceBinding: catalogEvidenceForBeat({root,episode:nextScaffold.episode,beatId:beat.id,allocationId:beat.media?.allocationId,census}),
      fallbackMedia, integratedItems,
      ...(install ? {install} : {}), ...(verifyFixture ? {verifyFixture} : {}),
    };
    const result = await bindOrFallbackCatalogItem(options);
    if (result.status === "bound") {
      beat.media.catalogBinding = createGenericCatalogBindingRecord(result.binding);
      bound.push({beatId: beat.id, itemId: item.id, status: "bound", fixtureCacheKey: result.binding.fixtureCacheKey});
      continue;
    }

    const fallbackItem = integratedItems.find(candidate => candidate.id.toLowerCase() === String(result.fallback?.fallbackItemId || "").toLowerCase());
    const fallbackParams = fallbackItem && beat.media?.catalogTreatmentParamsById?.[fallbackItem.id];
    if (!fallbackItem || !fallbackParams) throw new Error(`catalog-fallback-unavailable: ${item.id} failed binding and no prebound integrated fallback parameters are available for beat ${beat.id}`);
    const {catalogItemId: _discardId, catalogSlots: _discardSlots, ...treatment} = row.treatment;
    row.treatment = {
      ...treatment,
      catalogTreatmentId: fallbackItem.id,
      catalogFallback: {selectedItemId: item.id, fallbackItemId: fallbackItem.id, reason: result.error?.message || result.fallback.reason},
    };
    beat.media.catalogFallback = structuredClone(row.treatment.catalogFallback);
    bound.push({beatId: beat.id, itemId: item.id, status: "fallback-to-integrated", fallbackItemId: fallbackItem.id, errorClass: result.errorClass});
  }
  for (const beat of nextScaffold.beats || []) {
    const treatmentErrors = validateImageTreatmentBinding({root, episode: nextScaffold.episode, media: beat.media || {}});
    if (treatmentErrors.length) throw new Error(`catalog-storyboard: beat ${beat.id} selected an unbound still treatment: ${treatmentErrors.join("; ")}`);
  }
  return {intent: nextIntent, scaffold: nextScaffold, bindings: bound};
}

function chunkInputs(inputs, {beatChunk, allBeats, census, includeEditorial = false} = {}) {
  const activeIds = new Set(beatChunk.map(beat => beat.scriptBeatId).filter(Boolean));
  const activeAllocations = new Set(beatChunk.map(beat => beat.media?.allocationId).filter(Boolean));
  const outline = allBeats.map(beat => ({beatId: beat.id, scriptBeatId: beat.scriptBeatId, cue: beat.cue, sectionName: beat.sectionName, startSec: beat.timelineStartSec, endSec: beat.timelineEndSec, mediaType: beat.media?.mediaType, visualIntent: beat.visual_intent}));
  const output = [{path: "creative://episode-outline", sha256: sha(JSON.stringify(outline)), content: JSON.stringify(outline)}];
  for (const row of inputs) {
    let content = row.content;
    if (row.path === "build/storyboard/outer_supervisor_scaffold.json") {
      const doc = JSON.parse(content); const chosen = new Set(beatChunk.map(beat => beat.id));
      doc.beats = beatChunk;
      if (Array.isArray(doc.pacingPlan?.beatDecisions)) doc.pacingPlan.beatDecisions = doc.pacingPlan.beatDecisions.filter(item => chosen.has(item.beatId));
      content = JSON.stringify(doc);
    } else if (row.path === "build/storyboard/media_census.json") {
      content = JSON.stringify({...census, allocations: (census.allocations || []).filter(item => activeAllocations.has(item.allocationId))});
    } else if (row.path === "scripts/EP###/beats.json" || /scripts\/EP\d{3}\/beats\.json$/.test(row.path)) {
      const doc = JSON.parse(content), source = Array.isArray(doc) ? doc : doc.beats || [];
      content = JSON.stringify(Array.isArray(doc) ? {beats: source.filter(beat => activeIds.has(beat.id))} : {...doc, beats: source.filter(beat => activeIds.has(beat.id))});
    } else if (row.path === "build/media_plan.json") {
      const doc = JSON.parse(content); content = JSON.stringify({...doc, items: (doc.items || []).filter(item => activeIds.has(item.scriptBeatId))});
    } else if (row.path === "build/storyboard/outer_supervisor_editorial_scaffold.json" && !includeEditorial) {
      continue;
    } else if (/videos\/EP\d{3}\/build\/transcript\/audio\.json$/.test(row.path)) {
      // Exact transcript identity was hash-checked before dispatch; beat cue text and locked timing
      // are already present in the scaffold and full-episode outline.
      continue;
    } else if (row.path === "assets/history/history_manifest.json") {
      // The scaffold already carries the census-bound selection and its rationale. The full history
      // library can be large; avoid paying to repeat unrelated project media in every chunk.
      continue;
    }
    output.push({...row, content});
  }
  return output;
}

function storyboardConflict(intent, scaffold, census, root, priorReview) {
  const conflicts = [];
  if (priorReview?.verdict === "pass") conflicts.push({type: "previous-review-already-clean", instruction: "lock the cycle; do not author another revision"});
  if (intent?.schemaVersion !== 1 || String(intent?.episode || "").toUpperCase() !== String(scaffold?.episode || census?.episode || "").toUpperCase()) conflicts.push({type: "intent-identity-mismatch"});
  if (typeof intent?.summary !== "string" || intent.summary.trim().length < 30) conflicts.push({type: "summary-too-thin"});
  const beats = scaffold?.beats;
  if (!Array.isArray(beats) || !beats.length) return [{type: "scaffold-invalid", reason: "deterministic storyboard scaffold has no beats[]"}];
  const intended = Array.isArray(intent?.beats) ? intent.beats : [];
  const byId = new Map(intended.map(row => [String(row?.beatId || ""), row]));
  for (const beat of beats) if (!byId.has(beat.id)) conflicts.push({type: "intent-beat-missing", beatId: beat.id});
  for (const row of intended) if (!beats.some(beat => beat.id === row.beatId)) conflicts.push({type: "intent-beat-unknown", beatId: row.beatId});
  const allocations = new Map((census?.allocations || []).map(row => [row.allocationId, row]));
  const catalogIndexPath = inside(root, "build/runtime/maintenance/hyperframes_catalog_index.json");
  const catalogIndex = fs.existsSync(catalogIndexPath) ? readJson(catalogIndexPath) : null;
  const approvedById = new Map(approvedCatalog(root, scaffold).map(item => [item.id.toLowerCase(), {...item, tier: "integrated"}]));
  if (catalogIndex?.kind === "hyperframes-catalog-index" && Array.isArray(catalogIndex.items)) {
    for (const item of catalogIndex.items) if (item.tier === "catalog") approvedById.set(item.id.toLowerCase(), item);
  }
  const channelProfile = readJson(inside(root, "build/intelligence/channel_profile.json"));
  const channelPolicy = channelProfile.catalogPolicy;
  for (const beat of beats) {
    const row = byId.get(beat.id);
    if (!row) continue;
    if (typeof row.intent !== "string" || row.intent.trim().length < 24) conflicts.push({type: "intent-too-thin", beatId: beat.id});
    if (typeof row.rationale !== "string" || row.rationale.trim().length < 24) conflicts.push({type: "rationale-too-thin", beatId: beat.id});
    if (typeof row.timingNote !== "string" || row.timingNote.trim().length < 12) conflicts.push({type: "timing-note-too-thin", beatId: beat.id});
    if (typeof row.beatThemTreatment !== "string" || row.beatThemTreatment.trim().length < 12) conflicts.push({type: "beat-them-treatment-too-thin", beatId: beat.id});
    if (typeof row.variationNote !== "string" || row.variationNote.trim().length < 12) conflicts.push({type: "variation-note-too-thin", beatId: beat.id});
    const media = beat.media || {};
    const preferences = Array.isArray(row.mediaPreference) ? row.mediaPreference : [];
    if (!preferences.length || !preferences.some(preference => (typeof preference === "string" ? preference : String(preference?.allocationId || preference?.candidateId || "")) === media.allocationId)) conflicts.push({type: "current-census-preference-missing", beatId: beat.id, boundAllocationId: media.allocationId});
    for (const preference of preferences) {
      const allocationId = typeof preference === "string" ? preference : String(preference?.allocationId || preference?.candidateId || "");
      const allocation = allocations.get(allocationId);
      if (!allocation) conflicts.push({type: "census-candidate-unknown", beatId: beat.id, candidateId: allocationId});
      else if (allocation.beatId !== beat.id || allocation.allocationId !== media.allocationId) conflicts.push({type: "census-candidate-conflict", beatId: beat.id, candidateId: allocationId, boundAllocationId: media.allocationId, boundBeatId: allocation.beatId});
    }
    const catalogId = row.treatment?.catalogTreatmentId || null;
    const transitionId = row.transitionTreatmentId || row.treatment?.transitionTreatmentId || null;
    if (catalogId && transitionId) conflicts.push({type: "catalog-scene-and-transition-conflict", beatId: beat.id});
    if (catalogId) {
      const descriptor = approvedById.get(catalogId.toLowerCase());
        if (!descriptor || descriptor.tier !== "integrated" || descriptor.family === "seam-transition") conflicts.push({type: "catalog-treatment-not-enabled-or-not-a-scene", beatId: beat.id, treatmentId: catalogId});
      else {
        const boundParams = media.catalogTreatmentParamsById?.[catalogId];
        if (!boundParams || typeof boundParams !== "object") conflicts.push({type: "catalog-treatment-binding-missing", beatId: beat.id, treatmentId: catalogId, requiredBinding: `media.catalogTreatmentParamsById.${catalogId}`});
        else {
          const checked = validateCatalogAdoptedParams(catalogId, boundParams, {media, beat: {...beat, heroMoment: row.heroMoment === true || beat.heroMoment === true}});
          if (!checked.valid) conflicts.push({type: "catalog-treatment-input-invalid", beatId: beat.id, treatmentId: catalogId, errors: checked.errors});
        }
      }
    }
    const genericId = row.treatment?.catalogItemId || null;
    if (genericId) {
      const descriptor = approvedById.get(genericId.toLowerCase());
      if (!descriptor || descriptor.tier !== "catalog") conflicts.push({type: "generic-catalog-item-unknown", beatId: beat.id, itemId: genericId});
      else {
        const status = catalogItemPolicyStatus(descriptor, channelPolicy);
        if (!status.allowed) conflicts.push({type: "generic-catalog-item-excluded", beatId: beat.id, itemId: genericId, excludedBy: status.excludedBy});
        const reason = String(row.treatment.catalogReason || row.rationale || "").trim();
        if (reason.length < 24) conflicts.push({type: "generic-catalog-item-reason-thin", beatId: beat.id, itemId: genericId});
        if (catalogId || row.transitionTreatmentId || row.treatment?.transitionTreatmentId) conflicts.push({type: "generic-catalog-item-transition-conflict", beatId: beat.id, itemId: genericId});
        const binding = beat.media.catalogBinding;
        if (!binding || binding.status !== "bound" || binding.itemId?.toLowerCase() !== descriptor.id.toLowerCase() || binding.itemVersion !== descriptor.version || binding.fixtureStatus !== "passed" || !binding.fixtureCacheKey || !binding.slotContract) conflicts.push({type: "generic-catalog-item-not-bound-and-verified", beatId: beat.id, itemId: genericId});
      }
    }
    if (transitionId) {
      const descriptor = approvedById.get(transitionId.toLowerCase());
      const boundParams = media.catalogTransitionParamsById?.[transitionId];
      if (!descriptor || descriptor.family !== "seam-transition") conflicts.push({type: "catalog-transition-not-enabled", beatId: beat.id, treatmentId: transitionId});
      else if (!boundParams) conflicts.push({type: "catalog-transition-binding-missing", beatId: beat.id, treatmentId: transitionId});
      else {
        const checked = validateCatalogAdoptedParams(transitionId, boundParams, {media, beat: {...beat, heroMoment: row.heroMoment === true || beat.heroMoment === true}});
        if (!checked.valid) conflicts.push({type: "catalog-transition-input-invalid", beatId: beat.id, treatmentId: transitionId, errors: checked.errors});
        const position = beats.findIndex(item => item.id === beat.id);
        const next = beats[position + 1];
        const seam = boundParams.seam || {};
        if (!next || seam.incomingBeatId !== beat.id || seam.outgoingBeatId !== next.id || Math.abs(Number(beat.timelineEndSec) - Number(next.timelineStartSec)) > 0.05) conflicts.push({type: "catalog-transition-adjacency-conflict", beatId: beat.id, treatmentId: transitionId, expectedOutgoingBeatId: next?.id || null});
      }
      try { validateAuthoredCatalogTransition({item: descriptor, policy: channelPolicy, reason: row.transitionReason || row.rationale, source: "storyboard"}); }
      catch (error) { conflicts.push({type: "catalog-transition-policy-conflict", beatId: beat.id, treatmentId: transitionId, reason: error.message}); }
    }
    if (media.mediaType === "image" && !row.treatment?.motionTreatment && !catalogId) conflicts.push({type: "image-treatment-missing", beatId: beat.id});
    if (row.treatment?.motionTreatment && media.mediaType !== "image") conflicts.push({type: "treatment-media-type-conflict", beatId: beat.id, mediaType: media.mediaType, motionTreatment: row.treatment.motionTreatment});
    if (row.heroMoment !== undefined && typeof row.heroMoment !== "boolean") conflicts.push({type: "hero-moment-invalid", beatId: beat.id});
  }
  const stylePath = inside(root, path.join("build/style_profiles", `${scaffold.styleProfile}.json`));
  let allowedTreatments = [];
  try { allowedTreatments = readJson(stylePath).motionGrammar?.treatments || []; } catch {}
  for (const beat of beats) {
    const treatment = byId.get(beat.id)?.treatment?.motionTreatment;
    if (treatment && !allowedTreatments.includes(treatment)) conflicts.push({type: "treatment-not-channel-approved", beatId: beat.id, treatment, allowedTreatments});
  }
  const findings = Array.isArray(priorReview?.findings) ? priorReview.findings : [];
  const resolves = new Set(Array.isArray(intent?.resolvesFindingIds) ? intent.resolvesFindingIds : []);
  for (const finding of findings) if (!resolves.has(finding.id)) conflicts.push({type: "review-finding-unresolved", findingId: finding.id, beatId: finding.beatId, requiredChange: finding.requiredChange});
  return conflicts;
}

export function bindStoryboardIntent({intent, scaffold, census, editorialScaffold, priorReview, root = ROOT} = {}) {
  const conflicts = storyboardConflict(intent, scaffold, census, root, priorReview);
  if (conflicts.length) return {ok: false, errorClass: "creative-binding-conflict", conflicts};
  const storyboard = structuredClone(scaffold);
  const byId = new Map(intent.beats.map(row => [row.beatId, row]));
  for (const beat of storyboard.beats) {
    const row = byId.get(beat.id);
    beat.visual_intent = row.intent;
    beat.creativeIntent = {treatment: row.treatment || null, transitionTreatmentId: row.transitionTreatmentId || null, mediaPreference: row.mediaPreference || [], timingNote: row.timingNote, beatThemTreatment: row.beatThemTreatment, variationNote: row.variationNote, rationale: row.rationale};
    if (row.treatment?.motionTreatment) {
      beat.media.motionTreatment = row.treatment.motionTreatment;
      beat.media.motionRationale = `${row.rationale} ${row.timingNote}`.trim();
    }
    if (row.treatment?.catalogTreatmentId) {
      const id = row.treatment.catalogTreatmentId;
      beat.media.treatmentId = id;
      beat.media.treatmentParams = structuredClone(beat.media.catalogTreatmentParamsById[id]);
      beat.media.treatmentRationale = `${row.rationale} ${row.timingNote}`.trim();
      beat.media.catalogTreatmentId = id;
    }
    if (row.treatment?.catalogItemId) {
      const id = row.treatment.catalogItemId;
      beat.media.catalogSelection = {id, reason: row.treatment.catalogReason || row.rationale};
      const binding = beat.media.catalogBinding;
      beat.media.catalogItem = {id, version: binding.itemVersion, tier: "catalog", slots: binding.slotContract.slots, fixtureCacheKey: binding.fixtureCacheKey, fixtureStatus: binding.fixtureStatus, installedFiles: binding.installedFiles, brandTokens: binding.brandTokens};
    }
    if (row.treatment?.catalogFallback) beat.media.catalogFallback = structuredClone(row.treatment.catalogFallback);
    const transitionId = row.transitionTreatmentId || row.treatment?.transitionTreatmentId;
    if (transitionId) {
      beat.transition = {kind: transitionId, treatmentId: transitionId, reason: row.transitionReason || row.rationale, ...(row.transitionAudioSupportAllocationId ? {audioSupportAllocationId: row.transitionAudioSupportAllocationId} : {}), params: structuredClone(beat.media.catalogTransitionParamsById[transitionId])};
    }
    if (row.payoffBeat === true) beat.payoffBeat = true;
    if (row.stakesReveal && typeof row.stakesReveal === "object") beat.stakesReveal = structuredClone(row.stakesReveal);
    if (row.heroMoment) {
      const hero = row.heroMoment && typeof row.heroMoment === "object" ? row.heroMoment : {};
      beat.heroMoment = {
        type: hero.type || (beat.media?.sourceType === "designed-scene" ? "full-takeover" : "evidence-reveal"),
        rationale: hero.rationale || row.rationale,
        ...(hero.audioAccentAllocationId || row.audioAccentAllocationId ? {audioAccentAllocationId: hero.audioAccentAllocationId || row.audioAccentAllocationId} : {}),
      };
    } else beat.heroMoment = false;
  }
  const layerConflicts = storyboard.beats.flatMap(beat => validateImageTreatmentBinding({root, episode: storyboard.episode, media: beat.media || {}}).map(reason => ({type: "image-treatment-layer-unbound", beatId: beat.id, reason})));
  if (layerConflicts.length) return {ok: false, errorClass: "creative-binding-conflict", conflicts: layerConflicts};
  for (const decision of storyboard.pacingPlan?.beatDecisions || []) {
    const row = byId.get(decision.beatId);
    if (row) decision.rationale = `${row.timingNote} ${row.rationale}`.trim();
  }
  if (intent.editorialScenes !== undefined) storyboard.editorialScenes = intent.editorialScenes;
  const revisionSummary = String(intent.summary || "Creative storyboard intent bound to the exact deterministic media census.").trim();
  if (revisionSummary.length < 30) return {ok: false, errorClass: "creative-binding-conflict", conflicts: [{type: "revision-summary-too-thin"}]};
  const editorialRequired = Array.isArray(editorialScaffold?.globalSlots) && editorialScaffold.globalSlots.some(row => row.required)
    || Array.isArray(editorialScaffold?.items) && editorialScaffold.items.some(row => row.required);
  if (editorialRequired && !Array.isArray(storyboard.editorialScenes)) return {ok: false, errorClass: "creative-binding-conflict", conflicts: [{type: "editorial-scaffold-unbound"}]};
  return {ok: true, revision: {revisionSummary, resolvesFindingIds: intent.resolvesFindingIds || [], skillsInvoked: ["hyperframes-core", "hyperframes-creative"], storyboard}, intent};
}

function compactMediaPlanInputs(task, inputs, beatIds = null) {
  const byPath = new Map(inputs.map(row => [row.path, row]));
  const beatsPath = `scripts/${task.episode}/beats.json`;
  const beatsInput = byPath.get(beatsPath), domainInput = byPath.get("build/config/domain_strategies.json"), profileInput = byPath.get("build/intelligence/channel_profile.json");
  if (!beatsInput || !domainInput || !profileInput) throw new Error("S09 requires bound beats, domain strategies, and channel profile inputs");
  const beatDocument = JSON.parse(beatsInput.content), domainDocument = JSON.parse(domainInput.content), profile = JSON.parse(profileInput.content);
  const declaredStrategy = String(profile.domain_strategy || "").trim();
  const nicheStrategy = String(profile.niche_id || profile.nicheId || "").trim();
  const strategyId = declaredStrategy || nicheStrategy || "generic";
  const strategy = domainDocument.strategies?.[strategyId] || (domainDocument.id === strategyId ? domainDocument : null);
  if (!strategy) throw new Error(`S09 channel strategy is not registered: ${strategyId}`);
  const sourceBeats = Array.isArray(beatDocument) ? beatDocument : beatDocument.beats;
  if (!Array.isArray(sourceBeats)) throw new Error("S09 bound beats input has no beats array");
  const selectedBeatIds = beatIds ? new Set(beatIds.map(String)) : null;
  const beats = sourceBeats.filter(beat => !selectedBeatIds || selectedBeatIds.has(String(beat?.id))).map(beat => {
    const visualHints = {};
    for (const key of ["visualIntent", "visualAnchors", "queryFamilies", "onScreenText", "queryContext"]) {
      const value = beat?.[key];
      if (typeof value === "string" && value.trim()) visualHints[key] = value.trim();
      else if (Array.isArray(value) && value.length) visualHints[key] = value;
      else if (key === "queryContext" && value && typeof value === "object") visualHints[key] = value;
    }
    const section = String(beat?.section || beat?.sectionTitle || "").trim();
    return {id: beat?.id ?? null, section: section || null, narration: String(beat?.narration || ""), ...(Object.keys(visualHints).length ? {visualHints} : {})};
  });
  const bindings = [beatsInput, domainInput, profileInput].map(({path, sha256}) => ({path, sha256}));
  const compact = JSON.stringify({domainStrategy: {id: strategyId, strategy}, beats});
  return `--- DETERMINISTIC S09 COMPACT INPUTS sourceBindings=${JSON.stringify(bindings)} ---\n${compact}\n--- END S09 COMPACT INPUTS ---`;
}

function canonicalMediaPlanBeats(inputs) {
  const beatsInput = inputs.find(row => row.path.startsWith("scripts/") && row.path.endsWith("/beats.json"));
  const document = beatsInput ? JSON.parse(beatsInput.content) : null;
  const beats = Array.isArray(document) ? document : document?.beats;
  if (!Array.isArray(beats) || !beats.length || beats.some(beat => typeof beat?.id !== "string" || !beat.id.trim())) throw new Error("S09 bound beats input has no canonical beat ids");
  return beats;
}

function mediaIntentDocumentConflicts(intent, beatIds, episode) {
  const conflicts = [];
  if (intent?.schemaVersion !== 1 || String(intent?.episode || "").toUpperCase() !== String(episode).toUpperCase()) conflicts.push({type: "intent-identity", expectedEpisode: episode});
  if (!Array.isArray(intent?.beats)) return [...conflicts, {type: "intent-beats-invalid"}];
  const expected = new Set(beatIds), counts = new Map();
  for (const row of intent.beats) {
    const id = row?.scriptBeatId;
    if (!expected.has(id)) conflicts.push({type: "intent-unknown", scriptBeatId: id || null});
    counts.set(id, (counts.get(id) || 0) + 1);
    conflicts.push(...mediaIntentRowConflicts(row));
  }
  for (const id of beatIds) {
    const count = counts.get(id) || 0;
    if (!count) conflicts.push({type: "intent-missing", scriptBeatId: id});
    if (count > 1) conflicts.push({type: "intent-duplicate-script-beat", scriptBeatId: id});
  }
  return conflicts;
}

function mergeMediaIntentRows(existingRows, replacementRows, beatIds) {
  const byId = new Map(existingRows.map(row => [row?.scriptBeatId, row]));
  for (const row of replacementRows) byId.set(row?.scriptBeatId, row);
  return beatIds.filter(id => byId.has(id)).map(id => byId.get(id));
}

function appendAuthoringResponse(intent, response) {
  const previousAuthors = Array.isArray(intent.authoredBy) ? intent.authoredBy : intent.authoredBy ? [intent.authoredBy] : [];
  const previousRoutes = Array.isArray(intent.authoringRoute) ? intent.authoringRoute : intent.authoringRoute ? [intent.authoringRoute] : [];
  return {
    ...intent,
    authoredBy: [...previousAuthors, response.authoredBy],
    authoringRoute: [...previousRoutes, response.routeProvenance],
  };
}

export function promptFor(task, inputs, repairFeedback = null, root = ROOT) {
  const mediaPlan = task.creativeAuthorTask === "creative-media-plan-intent-draft";
  const documents = mediaPlan
    ? compactMediaPlanInputs(task, inputs, task.s09BeatIds || null)
    : inputs.map(row => `--- INPUT ${row.path} sha256=${row.sha256} ---\n${row.content}\n--- END INPUT ---`).join("\n\n");
  const authorRoute = `${task.model?.provider || "configured"}/${task.model?.model || "model"}`;
  const fallbackConstraints = mediaPlan
    ? "Use supplied beat narration and visual hints only; do not choose timing, providers, or tiers; never invent sources or evidence."
    : "Use only supplied inputs; keep exact source, rights, timing, and media identity bindings.";
  const stablePurpose = mediaPlan ? "Author the S09 media-plan intent from the bound episode inputs." : task.purpose;
  const common = `You are ${authorRoute} acting only as the creative author for stage ${task.stage}, episode ${task.episode}. Luna/Codex or deterministic code will implement your decisions. Do not edit source files or invent evidence.\n\nWORK ORDER: ${stablePurpose}\n${task.artifactContract?.instruction || ""}\n\nCONSTRAINTS:\n${(task.artifactContract?.constraints || []).join("\n") || fallbackConstraints}\n\nBOUND INPUTS:\n${documents}`;
  const catalog = task.creativeAuthorTask === "creative-storyboard-intent-draft" ? approvedCatalog(root, JSON.parse(inputs.find(row => row.path === "build/storyboard/outer_supervisor_scaffold.json")?.content || "{}")) : [];
  const catalogText = task.creativeAuthorTask === "creative-storyboard-intent-draft"
    ? formatStoryboardCatalog(root, JSON.parse(inputs.find(row => row.path === "build/storyboard/outer_supervisor_scaffold.json")?.content || "{}"))
    : "";
  const tailored = task.creativeAuthorTask === "creative-storyboard-intent-draft"
    ? `\n\nSTORYBOARD INTENT FORMAT: return only JSON {"schemaVersion":1,"episode":"${task.episode}","summary":"...","resolvesFindingIds":[],"beats":[{"beatId":"exact scaffold beat id","intent":"...","treatment":{"family":"...","motionTreatment":"profile-approved exact value or null","catalogTreatmentId":"exact approved integrated scene-treatment id or null","catalogItemId":"exact allowed tier=catalog registry item id or null","catalogReason":"specific reason this catalog item serves this beat, or empty when none","catalogSlots":{"text":{},"image":{},"video":{},"data":{},"timing":{}},"transitionTreatmentId":"null; use the separate transitionTreatmentId field"},"transitionTreatmentId":"exact approved seam-transition id or null","transitionReason":"specific reason for this exact adjacent seam or empty when none","mediaPreference":["exact current census allocationId"],"timingNote":"pacing/hold rationale; never propose changed time boundaries","beatThemTreatment":"...","variationNote":"...","rationale":"...","heroMoment":true}],"editorialScenes":[]}. Cover every beat in this chunk exactly once. ${task.editorialAuthoring ? "Complete editorialScenes against every required field in the supplied editorial scaffold; keep its item ids/slot ids exact and support claims only from script/transcript evidence." : "Return editorialScenes as an empty array; the first chunk owns that separate editorial layer."} ${catalogText} Select at most one of catalogTreatmentId and catalogItemId. Generic catalog slots must use exact values from the bound evidence and current beat media; never invent factual data, dates, labels, or source IDs. If exact registry slot keys or evidence-backed values are unavailable, choose no generic item. A generic selection is installed, typed-bound, and fixture-rendered after authorship; it is used only if that verification passes, otherwise the binder may use a prebound integrated fallback and records that result. Transition choices must use a catalog item allowed by this channel policy and include transitionReason for the exact adjacent seam. Select treatments that earn hero moments, beat-them turns, and visible variation while respecting the current channel standards and style profile; do not force identical beats into one treatment. Media preference is restricted to current census allocation IDs and may only name the allocation already bound to that beat. Preserve narration-locked times and every media binding. For prior findings resolve every id with a concrete change; if the clean review already passed, refuse to author another revision.`
    : task.creativeAuthorTask === "creative-media-plan-intent-draft"
      ? `\n\nMEDIA INTENT FORMAT: return only JSON {"schemaVersion":1,"episode":"${task.episode}","beats":[{"scriptBeatId":"exact canonical id","visualIntent":"...","mustShow":["..."],"mustAvoid":["..."],"evidenceIntent":"...","rationale":"..."}]}. Cover each provided canonical script beat exactly once. Minimums for every beat: visualIntent at least ${MEDIA_INTENT_MINIMUMS.visualIntentChars} characters; mustShow at least ${MEDIA_INTENT_MINIMUMS.mustShowItems} item, each at least ${MEDIA_INTENT_MINIMUMS.mustShowItemChars} characters; mustAvoid at least ${MEDIA_INTENT_MINIMUMS.mustAvoidItems} item, each at least ${MEDIA_INTENT_MINIMUMS.mustAvoidItemChars} characters; evidenceIntent at least ${MEDIA_INTENT_MINIMUMS.evidenceIntentChars} characters and name the claim/source basis; rationale at least ${MEDIA_INTENT_MINIMUMS.rationaleChars} characters. Every beat must be as specific as the first, including the final beat; do not let later beats become terse. evidenceIntent describes the claim and its source basis, never "Reuses sources." Do not invent source records, search results, providers, selection IDs, or timestamps.`
      : task.creativeAuthorTask === "creative-music-plan-draft"
        ? `\n\nMUSIC PLAN: return only a complete JSON plan accepted by build/tools/validate_music_plan.mjs, including schemaVersion, episode, skillsInvoked ["media-use","premium-video-production"], motifBible, sectionEmotionPlan, and cues[]. Honor the exact script/transcript section order and boundaries. Make sparse restrained choices; intentional silence is valid. Every cue must carry chapterId, chapterTurn (true at the opening and each authored chapter change), heroMoment (true only for an authored payoff), motifId, and intensity {start,peak,end}; intensity is the energy curve keyed to the chapter/hero fields. A heroMoment must have an earned intensity peak above its start and end. Keep transitions and motif variation compatible with the locked chapter timing. Never invent source evidence or alter timeline boundaries.`
        : task.creativeAuthorTask === "creative-sfx-plan-draft"
          ? `\n\nSFX PLAN: return only a complete JSON plan accepted by build/tools/validate_sfx_plan.mjs with schemaVersion, episode, and cues[]. Prefer cues:[] unless the supplied evidence establishes an eligible exact cue. Never invent owned-library assets, rights, provider-miss evidence, timing, or volume.`
          : task.creativeAuthorTask === "creative-final-qa-verdict"
            ? `\n\nFINAL CREATIVE QA: return only JSON {"schemaVersion":1,"episode":"${task.episode}","verdict":"accept"|"reject","summary":"...","issues":[]}. Gemini frame QA is the pixel reviewer; judge whether the locked creative intent is coherently realized from its current bound evidence. Reject if the Gemini evidence is failed, stale, or incomplete. Do not rewrite storyboard.`
      : "\n\nReturn one JSON object only that satisfies the declared artifact contract.";
  const mediaQueryContextGuidance = mediaPlan
    ? "\n\nPER-PROVIDER QUERY CONTEXT: On each intent beat, include queryContext:{subject:<exact named subject or empty>,namedEntities:[...],placeType:<specific setting or empty>,era:<stated period or empty>,activity:<visible process or empty>,action:<concrete visible action or empty>}. Use only the supplied canonical beat, visual anchors, and verified sources; leave unsupported fields empty. This context drives specific YouTube/archive queries and short stock noun/action queries. Review footage by whether it fits the beat's subject, place, era, and activity; keyword overlap alone does not establish fit."
    : "";
  const typedFeedback = repairFeedback || task.repairContext || null;
  const feedback = typedFeedback ? `\n\nTYPED BINDING/VALIDATION CONFLICT FEEDBACK (decide explicitly; do not ignore or silently replace intent):\n${JSON.stringify(typedFeedback)}` : "";
  const storyboardContracts = task.creativeAuthorTask === "creative-storyboard-intent-draft"
    ? "\n\nSTORYBOARD HARD CONTRACTS: Treat the supplied canonical scripts/<EP>/beats.json payoff metadata as authoritative: mark the firstMechanismPayoffBeatId, every openLoops payoffBeatId, and each explicitly flagged payoff beat with payoffBeat:true and heroMoment:true. Each such beat needs an earned treatment, substantive hero rationale, and audioAccentAllocationId copied from a real audioAllocations row at that beat's time. In the first 30 seconds, include a hero visual, a moving treatment, and one stakesReveal object {sourceId,claim,rationale}; sourceId must already be attached to that beat's evidence. Name any named place or factual place claim in namedPlace/placeClaim so its first locator can be audited. For every chart, provide source/date/units/definition and evidenceChanges within the hold. For every non-cut transition, include transitionAudioSupportAllocationId from a real SFX/audio accent row near the exact seam and a substantive transitionReason. Never invent an allocation id, claim, source, or timing."
    : "";
  return `${common}${tailored}${mediaQueryContextGuidance}${storyboardContracts}${feedback}\n\nReturn strict JSON only. No markdown or prose outside JSON.`;
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, content, {flag: "wx"});
  renameWithRetry(temporary, file, {removeSourceOnFailure:true});
}

export async function executeCreativeTask({root = ROOT, task, runLlmTaskImpl = runLlmTask, installCatalogItem, verifyCatalogFixture} = {}) {
  const taskName = String(task?.creativeAuthorTask || "").trim();
  let routing = null, configuredRoute = null;
  try { routing = readJson(inside(root, "build/config/llm_routing.json")); configuredRoute = routing.tasks?.[taskName] || null; } catch {}
  if (!taskName || task?.model?.adapter !== "llm-client" || !configuredRoute || task.model.provider !== configuredRoute.provider || task.model.model !== configuredRoute.model || Number(task.model.maxOutputTokens) !== Number(configuredRoute.maxTokens) || !isCreativeAuthorRouteAllowed(routing, configuredRoute)) {
    return {ok: false, classification: "routing-policy-violation", error: "creative authorship must match its configured allowlisted task route and output ceiling"};
  }
  const inputs = readBoundInputs(root, task);
  let creativeRouteRevision = null, creativeReuseIdentity = null, inputBindings = null;
  if (task.creativeAuthorTask) {
    try {
      creativeRouteRevision = creativeAuthorRouteRevision({root, episode: task.episode, taskName, provider: task.model.provider, model: task.model.model, maxOutputTokens: task.model.maxOutputTokens});
      if (task.creativeCallBudget?.routeRevisionId && task.creativeCallBudget.routeRevisionId !== creativeRouteRevision.routeRevisionId) {
        return {ok: false, classification: "engine-defect", error: `creative route revision changed after supervisor task binding for ${taskName}`};
      }
      if (taskName === "creative-media-plan-intent-draft") {
        inputBindings = Object.fromEntries(inputs.map(row => [row.path, row.sha256]));
        creativeReuseIdentity = creativeAuthorReuseIdentity({episode: task.episode, taskName, inputBindings, routeRevisionId: creativeRouteRevision.routeRevisionId, engineFileFingerprint: creativeRouteRevision.engineFileFingerprint});
        if (task.creativeReuseIdentity && !sameCreativeReuseIdentity(task.creativeReuseIdentity, creativeReuseIdentity)) {
          return {ok: false, classification: "engine-defect", error: "S09 input bindings changed after supervisor reuse-identity binding"};
        }
        if (task.creativeReuseIdentity) creativeReuseIdentity = task.creativeReuseIdentity;
      }
    } catch (error) {
      return {ok: false, classification: "engine-defect", error: `creative route/reuse identity could not be resolved for ${taskName}: ${error.message}`};
    }
  }
  const creativeCallBudget = {
    taskName: task.creativeAuthorTask,
    maxCalls: task.creativeCallBudget?.maxCalls || task.model.maxCalls,
    ...(creativeRouteRevision ? {routeRevisionId: creativeRouteRevision.routeRevisionId, engineFileFingerprint: creativeRouteRevision.engineFileFingerprint, runId: task.runId} : {}),
  };
  const releaseStaleS09Call = reason => task.runId
    ? releaseCreativeCallForRun(root, task.runId, {classification: "engine-defect", reason})
    : {released: 0};
  const currentS09Identity = () => {
    const currentInputs = readBoundInputs(root, task);
    const currentRevision = creativeAuthorRouteRevision({root, episode: task.episode, taskName, provider: task.model.provider, model: task.model.model, maxOutputTokens: task.model.maxOutputTokens});
    const currentIdentity = creativeAuthorReuseIdentity({episode: task.episode, taskName, inputBindings: Object.fromEntries(currentInputs.map(row => [row.path, row.sha256])), routeRevisionId: currentRevision.routeRevisionId, engineFileFingerprint: currentRevision.engineFileFingerprint});
    return sameCreativeReuseIdentity(creativeReuseIdentity, currentIdentity);
  };
  const invoke = async (feedback, callTask = task, callInputs = inputs) => {
    const prompt = promptFor(callTask, callInputs, feedback, root);
    // Tripwire against raw inputs creeping back (~900 KB before W99), not a size target: the real 50-beat Video 1
    // prompt is ~62 KB and a 60 KiB hard stop failed it (2026-09-27). Longer scripts scale with beats.
    if (callTask.creativeAuthorTask === "creative-media-plan-intent-draft" && Buffer.byteLength(prompt, "utf8") >= S09_PROMPT_TRIPWIRE_BYTES) return {ok: false, classification: "engine-defect", error: `S09 compact prompt is ${Buffer.byteLength(prompt, "utf8")} bytes; the compaction tripwire is ${S09_PROMPT_TRIPWIRE_BYTES}`};
    const response = await runLlmTaskImpl(root, callTask.creativeAuthorTask, {
      userText: prompt,
      jsonMode: true,
      episode: task.episode,
      requestedOutputTokens: task.model.maxOutputTokens,
      providerMaxOutputTokens: Math.ceil(Number(task.model.maxOutputTokens) * 1.5),
      creativeCallBudget,
      ...(creativeReuseIdentity ? {creativeReuseIdentity} : {}),
    });
    if (!response?.text || response.authoredBy?.provider !== task.model.provider || response.authoredBy?.model !== task.model.model) {
      const errorClass = response?.errorClass || "creative-author-unavailable";
      const retryable = response?.retryable === true || /network|provider|rate-limit|quota|timeout/i.test(errorClass);
      const classification = /credential|auth/i.test(errorClass) ? "credential-blocked" : retryable ? "provider-retryable" : errorClass === "creative-call-ceiling" ? "creative-call-ceiling" : /cli-missing|engine-not-ready/i.test(errorClass) ? "engine-not-ready" : "episode-repairable";
      return {ok: false, ...(retryable ? {status: "deferred-rate-limit", nextEligibleAt: response?.retryAfterAt || null, provider: task.model.provider} : {}), classification, error: response?.reason || `required creative route returned ${errorClass}; no fallback is permitted`, route: response?.routeProvenance || null, ...(response?.creativeBudgetRevisionId ? {creativeBudgetRevisionId: response.creativeBudgetRevisionId} : {})};
    }

    if (creativeReuseIdentity) {
      let current;
      try { current = currentS09Identity(); } catch { current = false; }
      if (!current) {
        releaseStaleS09Call("stale-reuse-input-or-route-changed-after-response");
        return {ok: false, classification: "engine-defect", error: "S09 author response was discarded because its bound inputs, route revision, or engine fingerprint changed while the call was running"};
      }
    }
    try { return {ok: true, value: JSON.parse(response.text), response}; }
    catch (error) { return {ok: false, classification: "episode-repairable", error: `creative-author response is not strict JSON: ${error.message}`}; }
  };

  let authored;
  if (task.creativeAuthorTask === "creative-media-plan-intent-draft") {
    if (task.allowedArtifacts.length !== 1) return {ok: false, classification: "engineering-repair-required", error: "S09 creative intent requires one declared artifact"};
    const beatRows = canonicalMediaPlanBeats(inputs), beatIds = beatRows.map(beat => beat.id);
    const compactInputs = compactMediaPlanInputs(task, inputs);
    const authoringContext = {
      compactInputsSha256: sha(compactInputs),
      task: {stage: task.stage || null, creativeAuthorTask: task.creativeAuthorTask},
      route: {provider: task.model.provider, model: task.model.model, maxOutputTokens: Number(task.model.maxOutputTokens)},
      creativeReuseIdentity,
    };
    const artifact = inside(root, task.allowedArtifacts[0]);
    let reused = false;
    if (fs.existsSync(artifact)) {
      try {
        const existing = readJson(artifact);
        if (sameCreativeReuseIdentity(existing.authoringContext?.creativeReuseIdentity, creativeReuseIdentity)) {
          authored = existing;
          reused = true;
        }
      } catch {}
    }

    if (!reused) {
      const chunks = [];
      for (let start = 0; start < beatRows.length; start += 25) chunks.push(beatRows.slice(start, start + 25));
      const responses = [];
      for (const [index, chunk] of chunks.entries()) {
        const response = await invoke(null, {...task, s09BeatIds: chunk.map(beat => beat.id)});
        if (!response.ok) return response;
        if (response.value.schemaVersion !== 1 || String(response.value.episode || "").toUpperCase() !== String(task.episode).toUpperCase() || !Array.isArray(response.value.beats)) {
          return {ok: false, classification: "episode-repairable", error: `S09 media intent chunk ${index + 1} has invalid schema, episode, or beats identity`};
        }
        responses.push(response);
      }
      authored = {
        schemaVersion: 1,
        episode: task.episode,
        beats: responses.flatMap(response => response.value.beats),
        authoredBy: responses.map(response => response.response.authoredBy),
        authoringRoute: responses.map(response => response.response.routeProvenance),
      };
    }

    let conflicts = mediaIntentDocumentConflicts(authored, beatIds, task.episode), repaired = false;
    if (conflicts.length) {
      const expected = new Set(beatIds);
      const targetIds = [...new Set(conflicts.map(conflict => conflict.scriptBeatId))].filter(id => expected.has(id));
      if (conflicts.some(conflict => !expected.has(conflict.scriptBeatId)) || !targetIds.length) {
        return {ok: false, classification: "episode-repairable", error: `media-plan-intent-unbindable: ${JSON.stringify(conflicts)}`};
      }
      const repair = await invoke({
        type: "media-plan-intent-row-repair",
        conflicts,
        instruction: "Return exactly one corrected row for each named scriptBeatId. Repair only those beats and preserve valid intent in every other beat.",
      }, {...task, s09BeatIds: targetIds});
      if (!repair.ok) return repair;
      repaired = true;
      const repairRows = Array.isArray(repair.value.beats) ? repair.value.beats : [];
      const targetSet = new Set(targetIds), repairCounts = new Map();
      const repairConflicts = [];
      if (repair.value.schemaVersion !== 1 || String(repair.value.episode || "").toUpperCase() !== String(task.episode).toUpperCase() || !Array.isArray(repair.value.beats)) {
        repairConflicts.push({type: "repair-response-identity", expectedEpisode: task.episode});
      }
      for (const row of repairRows) {
        const id = row?.scriptBeatId;
        if (!targetSet.has(id)) repairConflicts.push({type: "repair-unrequested-beat", scriptBeatId: id || null});
        repairCounts.set(id, (repairCounts.get(id) || 0) + 1);
      }
      for (const id of targetIds) {
        const count = repairCounts.get(id) || 0;
        if (!count) repairConflicts.push({type: "repair-row-missing", scriptBeatId: id});
        if (count > 1) repairConflicts.push({type: "repair-row-duplicate", scriptBeatId: id});
      }
      authored.beats = mergeMediaIntentRows(authored.beats, repairRows.filter(row => targetSet.has(row?.scriptBeatId)), beatIds);
      authored = appendAuthoringResponse(authored, repair.response);
      authored.beats = mergeMediaIntentRows([], authored.beats, beatIds);
      conflicts = [...mediaIntentDocumentConflicts(authored, beatIds, task.episode), ...repairConflicts];
    }

    authored.authoringContext = authoringContext;
    authored.inputBindings = inputBindings;
    if (!conflicts.length) authored.beats = mergeMediaIntentRows([], authored.beats, beatIds);
    if (conflicts.length) {
      writeAtomic(artifact, `${JSON.stringify(authored, null, 2)}\n`);
      return {ok: false, classification: "episode-repairable", error: `media-plan-intent-unbindable after one targeted repair: ${JSON.stringify(conflicts)}`};
    }
    try {
      if (!currentS09Identity()) {
        releaseStaleS09Call("stale-reuse-input-or-route-changed-before-artifact-commit");
        return {ok: false, classification: "engine-defect", error: "S09 authored output was discarded because its bound inputs, route revision, or engine fingerprint changed before artifact commit"};
      }
    } catch {
      releaseStaleS09Call("stale-reuse-identity-unavailable-before-artifact-commit");
      return {ok: false, classification: "engine-defect", error: "S09 authored output was discarded because its current reuse identity could not be verified"};
    }
    if (!reused || repaired) writeAtomic(artifact, `${JSON.stringify(authored, null, 2)}\n`);
    return {ok: true, model: task.model, selectedModels: authored.authoredBy || [], changedFiles: !reused || repaired ? [norm(task.allowedArtifacts[0])] : []};
  }

  if (task.creativeAuthorTask === "creative-storyboard-intent-draft") {
    const byPath = new Map(inputs.map(row => [row.path, row.content]));
    const scaffold = JSON.parse(byPath.get("build/storyboard/outer_supervisor_scaffold.json"));
    const census = JSON.parse(byPath.get("build/storyboard/media_census.json"));
    const editorialText = byPath.get("build/storyboard/outer_supervisor_editorial_scaffold.json");
    const priorReviewText = byPath.get("build/storyboard/outer_supervisor_review.json");
    const editorialScaffold = editorialText ? JSON.parse(editorialText) : null;
    const priorReview = priorReviewText ? JSON.parse(priorReviewText) : null;
    const beatChunks = [];
    for (let start = 0; start < scaffold.beats.length; start += 25) beatChunks.push(scaffold.beats.slice(start, start + 25));
    const chunkCalls = new Map();
    for (const [index, beatChunk] of beatChunks.entries()) {
      const response = await invoke(null, {...task, editorialAuthoring: index === 0}, chunkInputs(inputs, {beatChunk, allBeats: scaffold.beats, census, includeEditorial: index === 0}));
      if (!response.ok) return response;
      if (String(response.value.episode || "").toUpperCase() !== String(task.episode).toUpperCase() || !Array.isArray(response.value.beats)) return {ok: false, classification: "episode-repairable", error: `Creative storyboard chunk ${index + 1} has invalid episode/beats identity`};
      chunkCalls.set(index, {value: response.value, response: response.response});
    }
    const combine = () => {
      const rows = [...chunkCalls.values()];
      return {
        schemaVersion: 1,
        episode: task.episode,
        summary: rows.map(row => String(row.value.summary || "").trim()).filter(Boolean).join(" ").slice(0, 1800),
        resolvesFindingIds: [...new Set(rows.flatMap(row => Array.isArray(row.value.resolvesFindingIds) ? row.value.resolvesFindingIds : []))],
        beats: rows.flatMap(row => row.value.beats || []),
        editorialScenes: rows[0]?.value.editorialScenes || [],
      };
    };
    authored = combine();
    for (let round = 0; round < 2; round += 1) {
      const prepared = await bindAuthoredCatalogSelections({intent: authored, scaffold, census, root, install: installCatalogItem, verifyFixture: verifyCatalogFixture});
      const bound = bindStoryboardIntent({intent: prepared.intent, scaffold: prepared.scaffold, census, editorialScaffold, priorReview, root});
      if (bound.ok) {
        authored = prepared.intent;
        authored.authoredBy = [...chunkCalls.values()].map(row => row.response.authoredBy);
        authored.authoringRoute = [...chunkCalls.values()].map(row => row.response.routeProvenance);
        authored.inputBindings = Object.fromEntries(inputs.map(row => [row.path, row.sha256]));
        const intentPath = inside(root, "build/storyboard/outer_supervisor_creative_intent.json");
        const revisionPath = inside(root, "build/storyboard/outer_supervisor_revision.json");
        writeAtomic(intentPath, `${JSON.stringify(authored, null, 2)}\n`);
        writeAtomic(revisionPath, `${JSON.stringify(bound.revision, null, 2)}\n`);
        return {ok: true, model: "claude-opus-5-5", selectedModels: authored.authoredBy, changedFiles: ["build/storyboard/outer_supervisor_creative_intent.json", "build/storyboard/outer_supervisor_revision.json"]};
      }
      if (round === 1) return {ok: false, classification: "episode-repairable", error: `typed creative binding conflicts remain after 2 bounded repair rounds: ${JSON.stringify(bound.conflicts)}`};
      authored = prepared.intent;
      const targeted = new Map();
      for (const conflict of bound.conflicts) {
        let index = conflict.beatId ? beatChunks.findIndex(chunk => chunk.some(beat => beat.id === conflict.beatId)) : -1;
        if (index < 0) index = 0;
        const rows = targeted.get(index) || [];
        rows.push(conflict);
        targeted.set(index, rows);
      }
      for (const [index, conflicts] of targeted) {
        const prior = chunkCalls.get(index), beatChunk = beatChunks[index];
        const response = await invoke({type: "creative-binding-conflict", conflicts, instruction: "Return corrected decisions for the named beats only; preserve valid decisions in other beats and never change their census media identity."}, {...task, editorialAuthoring: index === 0}, chunkInputs(inputs, {beatChunk, allBeats: scaffold.beats, census, index, includeEditorial: index === 0}));
        if (!response.ok) return response;
        const replacements = new Map((response.value.beats || []).map(row => [row.beatId, row]));
        prior.value.beats = (prior.value.beats || []).map(row => replacements.get(row.beatId) || row);
        if (index === 0 && Array.isArray(response.value.editorialScenes)) prior.value.editorialScenes = response.value.editorialScenes;
        prior.value.summary = response.value.summary || prior.value.summary;
        prior.value.resolvesFindingIds = response.value.resolvesFindingIds || prior.value.resolvesFindingIds;
        prior.response = response.response;
      }
      authored = combine();
    }
    return {ok: false, classification: "episode-repairable", error: "storyboard intent did not reach a bound state"};
  }

  const response = await invoke(null);
  if (!response.ok) return response;
  authored = response.value;
  if (String(authored.episode || "").toUpperCase() !== String(task.episode).toUpperCase()) return {ok: false, classification: "episode-repairable", error: "creative artifact episode identity mismatch"};
  authored.authoredBy = response.response.authoredBy;
  authored.authoringRoute = response.response.routeProvenance;
  authored.inputBindings = Object.fromEntries(inputs.map(row => [row.path, row.sha256]));
  if (task.allowedArtifacts.length !== 1) return {ok: false, classification: "engineering-repair-required", error: "generic creative bridge requires one declared artifact"};
  const artifact = inside(root, task.allowedArtifacts[0]);
  writeAtomic(artifact, `${JSON.stringify(authored, null, 2)}\n`);
  return {ok: true, model: response.response.authoredBy, selectedModels: [response.response.authoredBy], changedFiles: [norm(task.allowedArtifacts[0])]};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), value = flag => flagValue(args, flag);
  const taskFile = value("--task"), resultFile = value("--output");
  if (!taskFile || !resultFile) throw new Error("usage: creative_author_bridge.mjs --task <file> --output <file>");
  const task = readJson(taskFile);
  executeCreativeTask({root: ROOT, task}).then(result => writeAtomic(path.resolve(resultFile), `${JSON.stringify(result, null, 2)}\n`)).catch(error => {
    writeAtomic(path.resolve(resultFile), `${JSON.stringify({ok: false, classification: "engine-not-ready", error: error.message}, null, 2)}\n`);
  });
}
