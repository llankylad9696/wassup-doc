import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SECTION_NAMES, buildSectionBoundaries, normalizeSectionName, sectionNameFor } from "./section_boundaries.mjs";
import { loadChannelStandards } from "./channel_standards.mjs";

const round = value => Number(Number(value).toFixed(3));
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const clone = value => value == null ? value : structuredClone(value);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

export function spokenWordsPerMinute(contract, sectionName = "body") {
  const range = contract?.values?.sections?.[sectionName]?.voice?.wordsPerMinute;
  if (!Array.isArray(range) || range.length < 2 || !range.slice(0, 2).every(value => Number.isFinite(Number(value)) && Number(value) > 0)) {
    throw new Error(`adaptive contract requires ${sectionName}.voice.wordsPerMinute as a positive [min,max] range`);
  }
  return (Number(range[0]) + Number(range[1])) / 2;
}

export function spokenDurationSeconds(contract, sectionName, wordCount) {
  const count = Number(wordCount);
  if (!Number.isFinite(count) || count < 0) throw new Error("spokenDurationSeconds requires a non-negative word count");
  return count * 60 / spokenWordsPerMinute(contract, sectionName);
}

/** Resolve a normalized subject box already bound to a shot or its tracking evidence. */
export function subjectBboxForShot(shot = {}) {
  const assignment = shot?.assignment ?? shot?.assignedMedia ?? shot?.reviewedAssignment ?? {};
  const media = shot?.media && typeof shot.media === "object" ? shot.media : {};
  const candidates = [
    shot?.subjectBbox, shot?.subjectBBox, shot?.trackingBbox, shot?.targetBox, shot?.reviewGrounding, shot?.grounding,
    assignment?.subjectBbox, assignment?.trackingBbox, assignment?.targetBox, assignment?.reviewGrounding, assignment?.grounding,
    media?.subjectBbox, media?.trackingBbox, media?.targetBox, media?.reviewGrounding, media?.grounding,
  ];
  const normalized = value => {
    const box = value?.box || value?.bbox || value?.target || value;
    if (!box || typeof box !== "object" || Array.isArray(box)) return null;
    const result = Object.fromEntries(["x", "y", "w", "h"].map(key => [key, Number(box[key])]));
    if (!Object.values(result).every(Number.isFinite) || result.x < 0 || result.y < 0 || result.w <= 0 || result.h <= 0 || result.x + result.w > 1 || result.y + result.h > 1) return null;
    return result;
  };
  for (const candidate of candidates) {
    for (const value of Array.isArray(candidate) ? candidate : [candidate]) {
      const box = normalized(value);
      if (box) return box;
    }
  }
  const tracking = shot?.trackingResult || media?.trackingResult || assignment?.trackingResult;
  const boxes = (Array.isArray(tracking?.keyframes) ? tracking.keyframes : []).map(row => normalized(row?.bbox)).filter(Boolean);
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.w)), bottom = Math.max(...boxes.map(box => box.y + box.h));
  return normalized({x: left, y: top, w: right - left, h: bottom - top});
}

const FAMILY_IDS = Object.freeze(["map", "3d", "chart", "stat-callout", "callout-annotation", "tracked-annotation", "archival-still", "stock-video", "sot", "generated-designed-scene", "text-card", "annotation", "still-camera", "data-viz", "document", "archival-texture", "structure", "seam-transition"]);
const TRANSITION_RANK = Object.freeze({ cut: 0, dissolve: 1, push: 2, whip: 3, glitch: 4, flash: 5 });

const SECTION_FACTORS = Object.freeze({ coldOpen: 0.88, hook: 1.12, build: 0.95, body: 0.9, climax: 1.12, finale: 0.78 });

const BASE = Object.freeze({
  visual: { cutsPerMinute: [10, 18], minShotSec: 2.5, maxShotSec: 12, patternInterruptIntervalSec: 75 },
  transitions: { intensityCeiling: "push", maxPerMinute: 1, allowedKinds: ["cut", "dissolve", "push"], hardCutShareMin: 0.55 },
  variety: {
    heavyTreatmentsPerMinute: 2, noveltyRotation: true,
    families: Object.fromEntries(FAMILY_IDS.map(id => [id, { maxConsecutive: 2, minSpacingSec: 35, maxPerSection: id === "map" ? 2 : 4, maxEpisodeShare: id === "map" ? 0.16 : 0.3 }])),
  },
  sourceClassMix: { archival: 0.55, stock: 0.4, generated: 0.12, sot: 0.2, designed: 0.28, evidence: 0.35 },
  literalness: { mode: "balanced", contextualVisualMaxShare: 0.35, factualMustShow: true },
  audio: { voDominanceMarginDb: 12, ambienceLevelDb: -30, ambienceDensityPerMinute: 1, musicPresence: true, musicIntensityCeiling: 0.55, sfxDensityPerMinute: [0.3, 1.2], stingerDensityPerMinute: 0, riserDensityPerMinute: 0.3, whooshDensityPerMinute: 0.2, sfxMinSpacingSec: 18, sotMaxRuntimeShare: 0.12, sotLeadInMs: 150, sotLeadOutMs: 250 },
  voice: { wordsPerMinute: [130, 155], pauseScale: 1.08, maxSentenceWords: 24, presenceEqDb: 1.5, deEssStrength: 0.25 },
  text: { minReadSeconds: 2.6, readingSpeedWpm: 150, minFontPx1080: 40, maxWordsPerCard: 12, contrastFloor: 4.5, safeMarginPx: { left: 192, right: 192, top: 108, bottom: 108 }, captionsAlwaysForSot: true, captionsAlwaysForPhone: true, fullCaptions: false },
  review: { initialCandidatesPerBeat: 3 },
  hook: { coldOpenMaxSec: 12, firstPayoffMaxSec: 60, allowedDevices: ["question", "promise", "scale-reveal"], allowSotColdOpen: false },
  retention: { chapterRestartEverySec: 240, heroMomentsPerFiveMinutes: { min: 0, max: 2 }, exactAssetReuseMax: 2, callbackReuseMax: 2, callbackMinSpacingSec: 60 },
  spatial: { maxPerFiveMinutes: 3, minSameModeSpacingSec: 45 },
});

/** TV title-safe inset derived from the shared adaptive text margins. */
export function titleSafeInsets({ width, height } = {}) {
  const canvasWidth = Number(width), canvasHeight = Number(height);
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0 || !Number.isFinite(canvasHeight) || canvasHeight <= 0) {
    throw new TypeError("titleSafeInsets requires positive finite width and height");
  }
  const margins = BASE.text.safeMarginPx;
  const percent = (value, dimension) => `${Number((value / dimension * 100).toFixed(6)).toString()}%`;
  return Object.freeze({
    top: percent(margins.top, canvasHeight),
    right: percent(margins.right, canvasWidth),
    bottom: percent(margins.bottom, canvasHeight),
    left: percent(margins.left, canvasWidth),
  });
}

const CORE_PRESETS = Object.freeze({
  documentary: { cuts: [9, 17], minShot: 2.5, maxShot: 16, maxTransition: "dissolve", kinds: ["cut", "dissolve", "push"], ambience: -31, ambienceDensity: 0.65, voMargin: 12, wpm: [125, 150], pause: 1.12, read: 2.8, font: 42, words: 12, sfx: [0.2, 0.9], pattern: 105, cold: 12, payoff: 75, devices: ["question", "promise", "evidence-reveal"], maxMap: 2, mapSpace: 60, chapter: 300, source: { archival: 0.5, stock: 0.35, generated: 0.08, sot: 0.16, designed: 0.22, evidence: 0.5 }, literal: "literal-with-context" },
  listicle_senior: { cuts: [9, 12], minShot: 3, maxShot: 14, maxTransition: "push", kinds: ["cut", "dissolve", "push"], ambience: -36, ambienceDensity: 0.35, voMargin: 15, wpm: [118, 140], pause: 1.32, read: 3.2, font: 48, words: 10, sfx: [0.1, 0.65], pattern: 90, cold: 8, payoff: 36, devices: ["calm-question", "clear-promise", "relevance-first"], maxMap: 1, mapSpace: 90, source: { archival: 0.4, stock: 0.25, generated: 0.06, sot: 0.15, designed: 0.2, evidence: 0.5 }, literal: "literal-first" },
  true_crime: { cuts: [12, 22], hookCuts: [20, 30], minShot: 2, maxShot: 18, maxTransition: "whip", kinds: ["cut", "dissolve", "push", "whip"], ambience: -33, ambienceDensity: 0.55, voMargin: 13, wpm: [128, 150], pause: 1.14, read: 2.7, font: 42, words: 13, sfx: [0, 0.8], pattern: 65, cold: 10, payoff: 45, devices: ["verified-sot", "evidence-question", "chronology-reveal"], allowSot: true, maxMap: 2, mapSpace: 60, chapter: 240, source: { archival: 0.45, stock: 0.25, generated: 0.05, sot: 0.2, designed: 0.15, evidence: 0.65 }, literal: "evidence-literal" },
  sleep_documentary: { cuts: [2, 4], minShot: 8, maxShot: 45, maxTransition: "dissolve", kinds: ["dissolve"], ambience: -27, ambienceDensity: 1.2, voMargin: 10, wpm: [92, 118], pause: 1.55, read: 4.2, font: 42, words: 9, sfx: [0, 0.2], pattern: 420, cold: 30, payoff: 240, devices: ["calm-question", "sensory-orientation", "quiet-promise"], noStingers: true, maxMap: 1, mapSpace: 240, heavy: 0.35, chapter: 900, source: { archival: 0.5, stock: 0.65, generated: 0.02, sot: 0.03, designed: 0.08, evidence: 0.15 }, literal: "contextual-calm" },
  engineering_megaprojects: { cuts: [10, 18], hookCuts: [14, 24], minShot: 2.7, maxShot: 18, maxTransition: "push", kinds: ["cut", "dissolve", "push"], ambience: -32, ambienceDensity: 0.55, voMargin: 13, wpm: [132, 158], pause: 1.12, read: 2.8, font: 42, words: 12, sfx: [0.4, 1.2], pattern: 85, cold: 12, payoff: 60, devices: ["scale-reveal", "engineering-question", "constraint-first"], maxMap: 3, mapSpace: 30, heavy: 2, chapter: 300, source: { archival: 0.45, stock: 0.35, generated: 0.08, sot: 0.15, designed: 0.25, evidence: 0.6 }, literal: "literal-with-context" },
});

const STYLE_GROUP = Object.freeze({
  documentary: "documentary", explainer: "engineering_megaprojects", listicle_senior: "listicle_senior", true_crime: "true_crime", general_listicle: "listicle_senior", business_finance: "engineering_megaprojects", science_tech: "engineering_megaprojects", health_medical: "listicle_senior", biography: "documentary", news_analysis: "true_crime", mystery_unsolved: "true_crime", travel_geography: "documentary", sports_story: "engineering_megaprojects", video_essay: "documentary", sleep_documentary: "sleep_documentary", narrative_story: "documentary",
});

function makePreset(kind, sourceLabel) {
  const preset = CORE_PRESETS[kind] || CORE_PRESETS.documentary || CORE_PRESETS.engineering_megaprojects;
  const sections = {};
  for (const name of SECTION_NAMES) {
    const factor = kind === "sleep_documentary" ? Math.min(1, SECTION_FACTORS[name]) : SECTION_FACTORS[name];
    const baseCuts = name === "hook" || name === "coldOpen" ? (preset.hookCuts || preset.cuts) : preset.cuts;
    const maxShotSec = name === "coldOpen" || name === "hook" ? Math.max(preset.minShot, preset.maxShot * 0.72) : preset.maxShot;
    sections[name] = {
      visual: { cutsPerMinute: baseCuts.map(value => round(value * factor)), minShotSec: preset.minShot, maxShotSec, patternInterruptIntervalSec: Math.round(preset.pattern / Math.max(0.75, factor)) },
      transitions: { intensityCeiling: preset.maxTransition, maxPerMinute: kind === "true_crime" && (name === "hook" || name === "coldOpen") ? 2 : kind === "sleep_documentary" ? 0.25 : 1, allowedKinds: [...preset.kinds], hardCutShareMin: kind === "sleep_documentary" ? 0 : kind === "true_crime" ? 0.48 : 0.55 },
      variety: {
        heavyTreatmentsPerMinute: preset.heavy ?? 1.5, noveltyRotation: true,
        families: Object.fromEntries(FAMILY_IDS.map(id => [id, { maxConsecutive: id === "map" ? preset.maxMap : 3, minSpacingSec: id === "map" ? preset.mapSpace : 30, maxPerSection: id === "map" ? preset.maxMap : id === "sot" ? 3 : 5, maxEpisodeShare: id === "map" ? 0.16 : id === "sot" ? 0.2 : 0.55 }])),
      },
      sourceClassMix: { ...BASE.sourceClassMix, ...(preset.source || {}) },
      literalness: { ...BASE.literalness, mode: preset.literal || "balanced", contextualVisualMaxShare: preset.literal === "evidence-literal" ? 0.18 : preset.literal === "literal-first" ? 0.24 : 0.42 },
      audio: { ...BASE.audio, voDominanceMarginDb: preset.voMargin, ambienceLevelDb: preset.ambience, ambienceDensityPerMinute: preset.ambienceDensity, musicPresence: name !== "coldOpen" || kind !== "sleep_documentary", musicIntensityCeiling: kind === "sleep_documentary" ? 0.25 : kind === "true_crime" ? 0.62 : 0.5, sfxDensityPerMinute: [...preset.sfx], stingerDensityPerMinute: preset.noStingers ? 0 : kind === "true_crime" && name === "climax" ? 0.15 : 0, riserDensityPerMinute: preset.noStingers ? 0 : 0.25, whooshDensityPerMinute: preset.noStingers ? 0 : kind === "true_crime" ? 0.35 : 0.2, sfxMinSpacingSec: preset.noStingers ? 90 : 18, sotMaxRuntimeShare: preset.source?.sot ?? BASE.audio.sotMaxRuntimeShare, sotLeadInMs: 150, sotLeadOutMs: 250 },
      voice: { ...BASE.voice, wordsPerMinute: [...preset.wpm], pauseScale: preset.pause, maxSentenceWords: preset.words <= 10 ? 18 : 24, presenceEqDb: kind === "listicle_senior" ? 3 : kind === "sleep_documentary" ? 1 : 2, deEssStrength: kind === "listicle_senior" ? 0.42 : 0.3 },
      text: { ...BASE.text, minReadSeconds: preset.read, readingSpeedWpm: Math.round(60 * preset.words / preset.read), minFontPx1080: preset.font, maxWordsPerCard: preset.words, fullCaptions: kind === "listicle_senior" || kind === "sleep_documentary", contrastFloor: 4.5 },
      hook: { coldOpenMaxSec: preset.cold, firstPayoffMaxSec: preset.payoff, allowedDevices: [...preset.devices], allowSotColdOpen: Boolean(preset.allowSot) },
      retention: { ...BASE.retention, chapterRestartEverySec: preset.chapter || BASE.retention.chapterRestartEverySec, heroMomentsPerFiveMinutes: { min: kind === "sleep_documentary" ? 0 : 1, max: kind === "sleep_documentary" ? 1 : 2 } },
      review: { ...BASE.review },
      spatial: { maxPerFiveMinutes: kind === "sleep_documentary" ? 1 : kind === "engineering_megaprojects" ? 5 : 3, minSameModeSpacingSec: preset.mapSpace },
    };
  }
  return { sourceLabel, sections };
}

export function buildPresetForStyle(styleId) {
  return makePreset(STYLE_GROUP[String(styleId)] || "documentary", `style-profile:${styleId}`);
}

export function buildPresetForNiche(nicheId) {
  const kind = nicheId === "engineering-megaprojects" ? "engineering_megaprojects"
    : nicheId === "true-crime-investigative" ? "true_crime"
      : nicheId === "ambient-longform" ? "sleep_documentary"
          : nicheId === "earth-ocean-science" || nicheId === "space-explainer" ? "engineering_megaprojects"
            : nicheId === "lost-local-history" || nicheId === "landmark-history" || nicheId === "military-engineering-history" ? "documentary" : "documentary";
  const preset = makePreset(kind, `domain-strategy:${nicheId}`);
  if (nicheId === "ambient-longform") for (const section of Object.values(preset.sections)) section.audio.ambienceDensityPerMinute = 1.4;
  if (nicheId === "earth-ocean-science") for (const section of Object.values(preset.sections)) { section.visual.maxShotSec = Math.min(24, section.visual.maxShotSec + 4); section.spatial = { maxPerFiveMinutes: 5, minSameModeSpacingSec: 30 }; }
  return preset;
}

function leaves(value, prefix = "", out = new Map()) {
  if (isObject(value)) for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, out);
  else out.set(prefix, value);
  return out;
}

function assignPath(target, pathName, value) {
  const keys = pathName.split(".");
  let cursor = target;
  for (const key of keys.slice(0, -1)) cursor = cursor[key] ||= {};
  cursor[keys.at(-1)] = clone(value);
}

function weightedProfiles(entries) {
  const topWeight = Math.max(...entries.map(row => row.weight));
  const top = entries.find(row => row.weight === topWeight);
  const paths = new Set(entries.flatMap(row => [...leaves(row.profile.adaptiveContract?.sections || {}).keys()]));
  const values = {};
  const origins = {};
  for (const key of paths) {
    const sourceRows = entries.map(row => ({ row, value: leaves(row.profile.adaptiveContract?.sections || {}).get(key) })).filter(item => item.value !== undefined && item.value !== null);
    if (!sourceRows.length) continue;
    const allNumeric = sourceRows.every(item => typeof item.value === "number" || Array.isArray(item.value) && item.value.length === 2 && item.value.every(value => Number.isFinite(Number(value))));
    if (allNumeric) {
      const range = sourceRows.some(item => Array.isArray(item.value));
      const blend = index => round(sourceRows.reduce((sum, item) => sum + Number(Array.isArray(item.value) ? item.value[index] : item.value) * item.row.weight, 0) / sourceRows.reduce((sum, item) => sum + item.row.weight, 0));
      assignPath(values, `sections.${key}`, range ? [blend(0), blend(1)] : blend(0));
    } else {
      const winner = sourceRows.find(item => item.row === top) || sourceRows[0];
      assignPath(values, `sections.${key}`, winner.value);
    }
    origins[`sections.${key}`] = { source: "weighted-style-profile-mix", weights: Object.fromEntries(entries.map(row => [row.id, row.weight])), confidence: round(sourceRows.reduce((sum, item) => sum + item.row.weight * Number(item.row.profile.confidence ?? 0.5), 0)) };
  }
  return { values, origins };
}

function applyLayer(target, provenance, layer, source) {
  if (!isObject(layer)) return;
  for (const [key, value] of leaves(layer)) {
    if (value === undefined || value === null) continue;
    assignPath(target, key, value);
    provenance[key] = typeof source === "function" ? source(key, value) : source;
  }
}

function numericRange(value) {
  if (Array.isArray(value) && value.length === 2 && value.every(item => Number.isFinite(Number(item)))) return value.map(Number);
  if (isObject(value) && Number.isFinite(Number(value.p25)) && Number.isFinite(Number(value.p75))) return [Number(value.p25), Number(value.p75)];
  if (isObject(value) && Number.isFinite(Number(value.min)) && Number.isFinite(Number(value.max))) return [Number(value.min), Number(value.max)];
  if (isObject(value) && Number.isFinite(Number(value.median))) return [Number(value.median), Number(value.median)];
  return null;
}

function competitorLayer(editDna, profileValues, origins, provenance) {
  if (!editDna || typeof editDna !== "object") return { used: false, videosStudied: 0, confidence: 0 };
  const videosStudied = Array.isArray(editDna.videosStudied) ? editDna.videosStudied.length : Number(editDna.videosStudied || editDna.studiedVideoCount || 0);
  const confidence = clamp(Number(editDna.confidence ?? Math.min(1, videosStudied / 5)), 0, 1);
  const weight = clamp((videosStudied / (videosStudied + 4)) * confidence, 0, 0.65);
  const sections = { ...(editDna.measured?.aggregate || {}) };
  for (const [name, row] of Object.entries(editDna.perSection || {})) sections[name] = { ...(sections[name] || {}), ...(row || {}) };
  let used = false;
  for (const [rawName, row] of Object.entries(sections)) {
    const name = rawName === "hook_0_30s" ? "hook" : rawName === "build_30_120s" ? "build" : rawName === "final_60s" ? "finale" : rawName;
    if (!SECTION_NAMES.includes(name)) continue;
    const targetPath = `sections.${name}.visual.cutsPerMinute`;
    const distribution = numericRange(row?.cutsPerMinute ?? row?.cutsPerMinuteDistribution);
    if (!distribution || weight <= 0) continue;
    const profileRange = numericRange(leaves(profileValues).get(targetPath));
    if (!profileRange) continue;
    const blended = profileRange.map((value, index) => round(value * (1 - weight) + distribution[index] * weight));
    assignPath(profileValues, targetPath, blended);
    provenance[targetPath] = { source: "competitor-edit-dna", videosStudied, confidence, weight: round(weight), distribution: { p25: distribution[0], p75: distribution[1] }, blendedWith: origins[targetPath] || null };
    used = true;
  }
  return { used, videosStudied, confidence, weight: round(weight) };
}

function audienceEffects(audience = {}) {
  const ageRange = String(audience.age_range || audience.ageRange || "").match(/\d+/g)?.map(Number) || [];
  const age = ageRange.length ? Math.max(...ageRange) : Number(audience.age ?? 0);
  const reading = String(audience.reading_speed || audience.readingSpeed || "medium").toLowerCase();
  const sensitivity = String(audience.visual_sensitivity || audience.visualSensitivity || "medium").toLowerCase();
  const knowledge = String(audience.knowledge_level || audience.knowledgeLevel || "general").toLowerCase();
  return {
    cutRateMultiplier: clamp((age >= 60 ? 0.9 : 1) * (sensitivity.includes("high") ? 0.92 : 1) * (knowledge.includes("expert") ? 1.04 : 1), 0.72, 1.12),
    maxCutsPerMinute: clamp(age >= 70 ? 12 : age >= 60 ? 16 : sensitivity.includes("high") ? 18 : 30, 12, 30),
    transitionDensityMultiplier: clamp((age >= 60 ? 0.8 : 1) * (sensitivity.includes("high") ? 0.9 : 1), 0.55, 1),
    textHoldMultiplier: clamp((age >= 60 ? 1.16 : 1) * (reading.includes("slow") ? 1.25 : reading.includes("fast") ? 0.88 : 1) * (knowledge.includes("beginner") || knowledge.includes("low") ? 1.08 : 1), 0.82, 1.6),
    textWordsMultiplier: clamp((reading.includes("slow") ? 0.85 : 1) * (knowledge.includes("beginner") || knowledge.includes("low") ? 0.9 : 1), 0.65, 1),
    fontAddPx: clamp((age >= 70 ? 4 : age >= 60 ? 2 : 0) + (sensitivity.includes("high") ? 2 : 0), 0, 8),
    fullCaptions: age >= 60 || reading.includes("slow") || knowledge.includes("beginner") || knowledge.includes("low"),
    voiceRateMultiplier: clamp((age >= 60 ? 0.9 : 1) * (knowledge.includes("expert") ? 1.04 : 1), 0.75, 1.12),
    pauseMultiplier: clamp((age >= 60 ? 1.18 : 1) * (reading.includes("slow") ? 1.1 : 1), 0.9, 1.6),
    patternIntervalMultiplier: clamp((age >= 60 ? 1.18 : 1) * (sensitivity.includes("high") ? 1.1 : 1), 0.85, 1.4),
    ambienceDensityMultiplier: clamp(age >= 60 ? 0.65 : 1, 0.35, 1),
    sfxDensityMultiplier: clamp((age >= 60 ? 0.75 : 1) * (sensitivity.includes("high") ? 0.9 : 1), 0.4, 1),
    musicIntensityMultiplier: clamp(age >= 60 ? 0.85 : 1, 0.5, 1),
    heavyDensityMultiplier: clamp((age >= 60 ? 0.85 : 1) * (sensitivity.includes("high") ? 0.9 : 1), 0.5, 1),
    earlyPayoffMultiplier: clamp((knowledge.includes("beginner") || knowledge.includes("low") ? 0.85 : 1) * (age >= 60 ? 0.95 : 1), 0.7, 1),
    ambienceOffsetDb: clamp(age >= 70 || sensitivity.includes("high") ? -6 : age >= 60 ? -3 : 0, -6, 2),
    voMarginOffsetDb: clamp(age >= 60 || sensitivity.includes("high") ? 3 : 0, 0, 5),
    transitionRankCap: sensitivity.includes("high") ? TRANSITION_RANK.dissolve : TRANSITION_RANK.flash,
    source: { ageBand: age >= 70 ? "70+" : age >= 60 ? "60-69" : age >= 40 ? "40-59" : age > 0 ? "under-40" : "unspecified", readingSpeed: reading, visualSensitivity: sensitivity, knowledgeLevel: knowledge },
  };
}

function applyAudience(values, provenance, effects, audience) {
  for (const name of SECTION_NAMES) {
    const section = values.sections?.[name];
    if (!section) continue;
    const prior = Object.fromEntries(["visual.cutsPerMinute", "text.minReadSeconds", "text.readingSpeedWpm", "voice.wordsPerMinute", "voice.pauseScale", "audio.ambienceLevelDb", "audio.voDominanceMarginDb"].map(key => [key, provenance[`sections.${name}.${key}`]]));
    section.visual.cutsPerMinute = section.visual.cutsPerMinute.map(value => round(Math.min(value * effects.cutRateMultiplier, effects.maxCutsPerMinute)));
    provenance[`sections.${name}.visual.cutsPerMinute`] = { source: "audience-modifier", basedOn: prior["visual.cutsPerMinute"], effects: effects.source };
    section.text.minReadSeconds = round(section.text.minReadSeconds * effects.textHoldMultiplier);
    section.text.readingSpeedWpm = Math.round(section.text.readingSpeedWpm / effects.textHoldMultiplier);
    provenance[`sections.${name}.text.minReadSeconds`] = { source: "audience-modifier", basedOn: prior["text.minReadSeconds"], effects: effects.source };
    provenance[`sections.${name}.text.readingSpeedWpm`] = { source: "audience-modifier", basedOn: prior["text.readingSpeedWpm"], effects: effects.source };
    section.voice.wordsPerMinute = section.voice.wordsPerMinute.map(value => round(value * effects.voiceRateMultiplier));
    section.voice.pauseScale = round(section.voice.pauseScale * effects.pauseMultiplier);
    provenance[`sections.${name}.voice.wordsPerMinute`] = { source: "audience-modifier", basedOn: prior["voice.wordsPerMinute"], effects: effects.source };
    provenance[`sections.${name}.voice.pauseScale`] = { source: "audience-modifier", basedOn: prior["voice.pauseScale"], effects: effects.source };
    section.audio.ambienceLevelDb = round(section.audio.ambienceLevelDb + effects.ambienceOffsetDb);
    section.audio.voDominanceMarginDb = round(section.audio.voDominanceMarginDb + effects.voMarginOffsetDb);
    provenance[`sections.${name}.audio.ambienceLevelDb`] = { source: "audience-modifier", basedOn: prior["audio.ambienceLevelDb"], effects: effects.source };
    provenance[`sections.${name}.audio.voDominanceMarginDb`] = { source: "audience-modifier", basedOn: prior["audio.voDominanceMarginDb"], effects: effects.source };
    for (const [field, multiplier] of [["ambienceDensityPerMinute", effects.ambienceDensityMultiplier], ["musicIntensityCeiling", effects.musicIntensityMultiplier], ["sfxMinSpacingSec", 1 / Math.max(0.35, effects.sfxDensityMultiplier)]]) {
      const key = `sections.${name}.audio.${field}`;
      section.audio[field] = round(section.audio[field] * multiplier);
      provenance[key] = { source: "audience-modifier", basedOn: provenance[key], effects: effects.source };
    }
    for (const [field, multiplier] of [["sfxDensityPerMinute", effects.sfxDensityMultiplier], ["stingerDensityPerMinute", effects.sfxDensityMultiplier], ["riserDensityPerMinute", effects.sfxDensityMultiplier], ["whooshDensityPerMinute", effects.sfxDensityMultiplier]]) {
      const key = `sections.${name}.audio.${field}`;
      section.audio[field] = Array.isArray(section.audio[field]) ? section.audio[field].map(value => round(value * multiplier)) : round(section.audio[field] * multiplier);
      provenance[key] = { source: "audience-modifier", basedOn: provenance[key], effects: effects.source };
    }
    section.visual.patternInterruptIntervalSec = Math.round(section.visual.patternInterruptIntervalSec * effects.patternIntervalMultiplier);
    provenance[`sections.${name}.visual.patternInterruptIntervalSec`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.visual.patternInterruptIntervalSec`], effects: effects.source };
    section.transitions.maxPerMinute = round(section.transitions.maxPerMinute * effects.transitionDensityMultiplier);
    provenance[`sections.${name}.transitions.maxPerMinute`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.transitions.maxPerMinute`], effects: effects.source };
    section.text.minFontPx1080 = Math.min(96, Math.ceil(section.text.minFontPx1080 + effects.fontAddPx));
    section.text.maxWordsPerCard = Math.max(6, Math.floor(section.text.maxWordsPerCard * effects.textWordsMultiplier));
    provenance[`sections.${name}.text.minFontPx1080`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.text.minFontPx1080`], effects: effects.source };
    provenance[`sections.${name}.text.maxWordsPerCard`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.text.maxWordsPerCard`], effects: effects.source };
    if (effects.fullCaptions && !section.text.fullCaptions) {
      section.text.fullCaptions = true;
      provenance[`sections.${name}.text.fullCaptions`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.text.fullCaptions`], effects: effects.source };
    }
    section.variety.heavyTreatmentsPerMinute = round(section.variety.heavyTreatmentsPerMinute * effects.heavyDensityMultiplier);
    provenance[`sections.${name}.variety.heavyTreatmentsPerMinute`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.variety.heavyTreatmentsPerMinute`], effects: effects.source };
    section.hook.firstPayoffMaxSec = round(section.hook.firstPayoffMaxSec * effects.earlyPayoffMultiplier);
    provenance[`sections.${name}.hook.firstPayoffMaxSec`] = { source: "audience-modifier", basedOn: provenance[`sections.${name}.hook.firstPayoffMaxSec`], effects: effects.source };
    const rank = TRANSITION_RANK[section.transitions.intensityCeiling] ?? TRANSITION_RANK.push;
    if (rank > effects.transitionRankCap) {
      section.transitions.intensityCeiling = effects.transitionRankCap === TRANSITION_RANK.dissolve ? "dissolve" : "flash";
      section.transitions.allowedKinds = section.transitions.allowedKinds.filter(kind => (TRANSITION_RANK[kind] ?? 0) <= effects.transitionRankCap);
      provenance[`sections.${name}.transitions.intensityCeiling`] = { source: "audience-safety-clamp", basedOn: provenance[`sections.${name}.transitions.intensityCeiling`], effects: effects.source };
    }
  }
  return audience;
}

function enforceSafety(values, provenance) {
  for (const name of SECTION_NAMES) {
    const row = values.sections[name];
    const before = leaves(row);
    row.visual.cutsPerMinute = row.visual.cutsPerMinute.map(value => clamp(value, 0.5, 30));
    row.visual.minShotSec = clamp(row.visual.minShotSec, 0.5, 120);
    row.visual.maxShotSec = clamp(row.visual.maxShotSec, row.visual.minShotSec, 90);
    row.audio.voDominanceMarginDb = clamp(row.audio.voDominanceMarginDb, 0, 30);
    row.audio.ambienceLevelDb = clamp(row.audio.ambienceLevelDb, -48, -18);
    row.audio.ambienceDensityPerMinute = clamp(row.audio.ambienceDensityPerMinute, 0, 12);
    row.audio.sfxDensityPerMinute = row.audio.sfxDensityPerMinute.map(value => clamp(value, 0, 6));
    row.audio.stingerDensityPerMinute = clamp(row.audio.stingerDensityPerMinute, 0, 6);
    row.audio.riserDensityPerMinute = clamp(row.audio.riserDensityPerMinute, 0, 6);
    row.audio.whooshDensityPerMinute = clamp(row.audio.whooshDensityPerMinute, 0, 6);
    row.audio.sfxMinSpacingSec = clamp(row.audio.sfxMinSpacingSec, 0, 1800);
    row.audio.musicIntensityCeiling = clamp(row.audio.musicIntensityCeiling, 0, 1);
    row.audio.sotMaxRuntimeShare = clamp(row.audio.sotMaxRuntimeShare, 0, 1);
    for (const sourceClass of Object.keys(row.sourceClassMix)) row.sourceClassMix[sourceClass] = clamp(row.sourceClassMix[sourceClass], 0, 1);
    row.literalness.contextualVisualMaxShare = clamp(row.literalness.contextualVisualMaxShare, 0, 1);
    row.voice.pauseScale = clamp(row.voice.pauseScale, 0.5, 3);
    row.voice.maxSentenceWords = clamp(row.voice.maxSentenceWords, 5, 60);
    row.voice.presenceEqDb = clamp(row.voice.presenceEqDb, 0, 4);
    row.voice.deEssStrength = clamp(row.voice.deEssStrength, 0, 1);
    row.text.minReadSeconds = clamp(row.text.minReadSeconds, 0.75, 30);
    row.text.minFontPx1080 = clamp(row.text.minFontPx1080, 28, 160);
    row.text.readingSpeedWpm = clamp(row.text.readingSpeedWpm, 50, 400);
    row.review.initialCandidatesPerBeat = clamp(row.review.initialCandidatesPerBeat, 1, 6);
    row.text.maxWordsPerCard = clamp(row.text.maxWordsPerCard, 1, 100);
    row.text.contrastFloor = clamp(row.text.contrastFloor, 4.5, 7);
    row.voice.wordsPerMinute = row.voice.wordsPerMinute.map(value => clamp(value, 70, 210));
    row.hook.coldOpenMaxSec = clamp(row.hook.coldOpenMaxSec, 1, 600);
    row.hook.firstPayoffMaxSec = clamp(row.hook.firstPayoffMaxSec, 1, 1800);
    const ceilingRank = TRANSITION_RANK[row.transitions.intensityCeiling] ?? 2;
    const safeRank = Math.min(ceilingRank, TRANSITION_RANK.whip);
    row.transitions.intensityCeiling = Object.keys(TRANSITION_RANK).find(key => TRANSITION_RANK[key] === safeRank);
    row.transitions.allowedKinds = row.transitions.allowedKinds.filter(kind => kind in TRANSITION_RANK && TRANSITION_RANK[kind] <= safeRank && kind !== "flash" && kind !== "glitch");
    row.transitions.maxPerMinute = clamp(row.transitions.maxPerMinute, 0, 6);
    for (const [family, budget] of Object.entries(row.variety.families)) {
      budget.maxConsecutive = clamp(budget.maxConsecutive, 1, 12);
      budget.minSpacingSec = clamp(budget.minSpacingSec, 0, 1800);
      budget.maxPerSection = clamp(budget.maxPerSection, 1, 60);
      budget.maxEpisodeShare = clamp(budget.maxEpisodeShare, 0.01, 0.98);
    }
    provenance[`sections.${name}.safety`] = { source: "adaptive-safety-ceilings", ceilingSet: "adaptive-contract-v1" };
    for (const [key, value] of leaves(row)) if (JSON.stringify(before.get(key)) !== JSON.stringify(value)) {
      const fullPath = `sections.${name}.${key}`;
      provenance[fullPath] = { source: "safety-ceiling", basedOn: provenance[fullPath], ceilingSet: "adaptive-contract-v1" };
    }
  }
  values.episode = {
    sourceClassMix: { ...values.sections.body.sourceClassMix },
    families: Object.fromEntries(FAMILY_IDS.map(family => [family, { maxShare: values.sections.body.variety.families[family].maxEpisodeShare }])),
    mapMaxShare: values.sections.body.variety.families.map.maxEpisodeShare,
  };
  provenance["episode.sourceClassMix"] = { source: "body-section-episode-default", basedOn: provenance["sections.body.sourceClassMix"] };
  provenance["episode.families"] = { source: "body-section-episode-default", basedOn: provenance["sections.body.variety.families"] };
  provenance["episode.mapMaxShare"] = { source: "body-section-episode-default", basedOn: provenance["sections.body.variety.families.map.maxEpisodeShare"] };
}

function loadEditDna(root, channelProfile, supplied) {
  if (supplied && typeof supplied === "object") return { data: supplied, file: null };
  const candidates = [
    channelProfile?.edit_dna_path,
    channelProfile?.editDnaPath,
    channelProfile?.edit_dna && typeof channelProfile.edit_dna === "string" ? channelProfile.edit_dna : null,
    `briefs/study_${channelProfile?.channel_id || ""}/edit_dna_v2.json`,
  ].filter(Boolean).map(value => path.resolve(root, value));
  for (const file of candidates) if (fs.existsSync(file)) return { data: readJson(file), file };
  return { data: null, file: null };
}

function channelStrategy(root, channelProfile) {
  const configFile = path.join(root, "build", "config", "domain_strategies.json");
  const config = readJson(configFile);
  const alias = String(channelProfile.domain_strategy || channelProfile.niche_id || config.defaultStrategy || "generic").trim().toLowerCase();
  const id = config.aliases?.[alias] || alias;
  const row = config.strategies?.[id];
  if (!row) throw new Error(`adaptive-contract: unknown domain strategy ${id}`);
  const formatId = String(channelProfile.format_overlay || channelProfile.formatOverlay || "").trim().toLowerCase();
  return { id, row, overlayId: formatId || null, overlay: formatId ? config.formatOverlays?.[formatId] : null, configFile, config };
}

export function resolveAdaptiveContract({ root = process.cwd(), channelProfile, profileEntries = [], projectOverrides = null, editDna: suppliedEditDna = null, allowMissingChannelStandards = false } = {}) {
  if (!channelProfile || typeof channelProfile !== "object") throw new Error("adaptive-contract: channelProfile is required");
  const strategy = channelStrategy(root, channelProfile);
  const provenance = {};
  const strategyPreset = strategy.row.adaptiveContract || buildPresetForNiche(strategy.id);
  const defaultPreset = makePreset("documentary", "global-default");
  const domainValues = clone(strategyPreset.sections || {});
  const values = {};
  applyLayer(values, provenance, { sections: defaultPreset.sections }, { source: "global-default" });
  applyLayer(values, provenance, { sections: domainValues }, { source: "niche-domain-strategy", id: strategy.id, path: "build/config/domain_strategies.json" });
  if (strategy.overlay?.adaptiveContract?.sections) applyLayer(values, provenance, { sections: strategy.overlay.adaptiveContract.sections }, { source: "format-overlay", id: strategy.overlayId });

  const profileBlend = weightedProfiles(profileEntries);
  applyLayer(values, provenance, profileBlend.values, (key) => profileBlend.origins[key] || { source: "weighted-style-profile-mix" });
  const loadedDna = loadEditDna(root, channelProfile, suppliedEditDna);
  const competitor = competitorLayer(loadedDna.data, values, profileBlend.origins, provenance);
  if (competitor.used) for (const [key, value] of Object.entries(provenance)) if (key.startsWith("sections.") && value?.source === "competitor-edit-dna") {
    // confidence-weighted competitor pacing is already applied to the blended profile value.
  }

  const channelOverrides = channelProfile.adaptiveContract?.sections || channelProfile.adaptive_overrides?.sections || {};
  applyLayer(values, provenance, { sections: channelOverrides }, { source: "channel-override", channelId: channelProfile.channel_id || null });
  const channelStandards = loadChannelStandards(root, channelProfile, { required: Boolean(channelProfile.channel_id) && !allowMissingChannelStandards });
  if (channelStandards) {
    applyLayer(values, provenance, { sections: channelStandards.adaptiveContract.sections }, {
      source: "channel-override",
      channelId: channelProfile.channel_id || null,
      standardsVersion: channelStandards.version,
      standardsFile: channelStandards.__file,
      standardsSha256: channelStandards.__sha256,
    });
  }
  const project = projectOverrides?.sections || channelProfile.projectOverrides?.adaptiveContract?.sections || channelProfile.project_overrides?.adaptive_contract?.sections || {};
  applyLayer(values, provenance, { sections: project }, { source: "project-episode-override", projectId: channelProfile.project_id || channelProfile.episode_id || null });

  // Ensure every canonical section inherits a complete contract before audience adjustments.
  for (const name of SECTION_NAMES) {
    values.sections ||= {};
    const missing = leaves(defaultPreset.sections[name]);
    for (const [key, value] of missing) {
      const fullPath = `sections.${name}.${key}`;
      if (leaves(values).has(fullPath)) continue;
      assignPath(values, fullPath, value);
      provenance[fullPath] = { source: "global-default" };
    }
  }

  const audience = channelProfile.audience || {};
  const effects = audienceEffects(audience);
  applyAudience(values, provenance, effects, audience);
  enforceSafety(values, provenance);

  const channelProfileFile = channelProfile.__sourceFile || path.join(root, "build", "intelligence", "channel_profile.json");
  const policyFiles = [
    path.join(root, "build", "config", "style_profile_registry.json"),
    path.join(root, "build", "config", "transition_policy.json"),
    path.join(root, "build", "config", "audio_event_policy.json"),
    path.join(root, "build", "config", "section_sound_policy.json"),
    path.join(root, "build", "config", "music_scoring_policy.json"),
    path.join(root, "build", "config", "retention_policy.json"),
    strategy.row.sceneGrammar?.formatDnaFile ? path.resolve(root, strategy.row.sceneGrammar.formatDnaFile) : null,
    fs.existsSync(channelProfileFile) ? channelProfileFile : null,
    channelStandards ? path.resolve(root, channelStandards.__file) : null,
    ...profileEntries.map(row => row.file).filter(Boolean), loadedDna.file,
  ].filter((file, index, all) => Boolean(file) && all.indexOf(file) === index);
  const policyHashes = Object.fromEntries(policyFiles.map(file => [path.relative(root, file).replaceAll("\\", "/"), digest(fs.readFileSync(file))]));
  const result = {
    schemaVersion: 1,
    kind: "resolved-adaptive-production-contract",
    precedence: ["project-episode-override", "channel-override", "competitor-edit-dna", "weighted-style-profile-mix", "niche-domain-strategy", "audience-modifiers", "global-default", "safety-ceilings"],
    channel: { id: channelProfile.channel_id || null, nicheId: strategy.id, audience: clone(audience) },
    values,
    provenance,
    audienceModifiers: { effects, bounds: { cutRateMultiplier: [0.72, 1.12], maxCutsPerMinute: [12, 30], textHoldMultiplier: [0.82, 1.6], voiceRateMultiplier: [0.75, 1.12], pauseMultiplier: [0.9, 1.6], ambienceOffsetDb: [-6, 2], voMarginOffsetDb: [0, 5] } },
    competitor: { used: competitor.used, videosStudied: competitor.videosStudied, confidence: competitor.confidence, blendWeight: competitor.weight, path: loadedDna.file ? path.relative(root, loadedDna.file).replaceAll("\\", "/") : null },
    sectionNames: [...SECTION_NAMES],
    policyHashes,
  };
  result.contractSha256 = digest(JSON.stringify(result));
  return result;
}

/** Creative identity omits source/treatment budgets: those are refreshed by S09 and
 * bound to the media plan. The values remain in the full adaptive contract for use
 * by downstream reviewers and storyboard validators. */
export function creativeAdaptiveProjection(contract) {
  const projected = clone(contract);
  if (!projected || typeof projected !== "object") return projected;
  delete projected.contractSha256;
  delete projected.policyHashes?.["build/config/domain_strategies.json"];
  if (projected.values?.sections && typeof projected.values.sections === "object") {
    for (const section of Object.values(projected.values.sections)) {
      if (!section || typeof section !== "object") continue;
      delete section.sourceClassMix;
      delete section.variety;
    }
  }
  if (projected.values) delete projected.values.episode;
  if (projected.provenance && typeof projected.provenance === "object") {
    for (const key of Object.keys(projected.provenance)) {
      if (/^sections\.[^.]+\.(sourceClassMix|variety)(?:\.|$)/.test(key) || key.startsWith("episode.")) delete projected.provenance[key];
    }
  }
  return projected;
}

function profileEntriesFromCreativeLock(root, creative) {
  const entries = [];
  for (const [id, weight] of Object.entries(creative?.profiles?.mix || {})) {
    const source = creative.profiles?.sources?.[id];
    if (!source?.path || !/^[a-f0-9]{64}$/i.test(String(source.sha256 || ""))) throw new Error(`adaptive-contract: creative lock lacks profile source binding for ${id}`);
    const file = path.resolve(root, source.path);
    if (!fs.existsSync(file) || digest(fs.readFileSync(file)) !== source.sha256) throw new Error(`adaptive-contract: style profile is stale: ${source.path}`);
    entries.push({id, weight: Number(weight), file, profile: readJson(file)});
  }
  if (!entries.length) throw new Error("adaptive-contract: creative lock has no resolved style profiles");
  return entries;
}

export function adaptiveValue(contract, dottedPath, fallback = undefined) {
  return String(dottedPath || "").split(".").filter(Boolean).reduce((value, key) => value?.[key], contract?.values) ?? fallback;
}

export function scorecardFloorsForBeat(beat = {}, isVideo = false) {
  const requirements = beat.contractRequirements || beat.adaptiveRequirements || {};
  const actionRequired = Boolean(isVideo && (requirements.actionRequired === true || beat.actionRequired === true));
  const floors = [["semantic", 8], ["editability", 7], ["quality", 7]];
  const actionScoreFloor = Number(requirements.actionScoreFloor);
  if (actionRequired && Number.isFinite(actionScoreFloor)) floors.push(["action", actionScoreFloor]);
  return { floors, actionRequired, missingActionScoreFloor: actionRequired && !Number.isFinite(actionScoreFloor) };
}

export function loadPersistedAdaptiveContract(root = process.cwd(), { required = false } = {}) {
  const file = path.join(root, "build", "creative_contract.json");
  if (!fs.existsSync(file)) {
    if (required) throw new Error("adaptive-contract: build/creative_contract.json is missing");
    return null;
  }
  const creative = readJson(file);
  const contract = creative.adaptiveContract;
  if (!contract || contract.kind !== "resolved-adaptive-production-contract" || !contract.contractSha256) {
    if (required) throw new Error("adaptive-contract: persisted creative contract lacks a current adaptive contract");
    return null;
  }
  const copy = { ...contract };
  delete copy.contractSha256;
  if (digest(JSON.stringify(copy)) !== contract.contractSha256) throw new Error("adaptive-contract: persisted adaptive contract hash mismatch");
  const channelProfileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  if (!fs.existsSync(channelProfileFile)) throw new Error("adaptive-contract: current channel profile is missing");
  const currentAdaptive = resolveAdaptiveContract({
    root,
    channelProfile: readJson(channelProfileFile),
    profileEntries: profileEntriesFromCreativeLock(root, creative),
  });
  if (JSON.stringify(creativeAdaptiveProjection(currentAdaptive)) !== JSON.stringify(creativeAdaptiveProjection(contract))) {
    throw new Error("adaptive-contract: creative policy changed after lock; rerun briefing");
  }
  for (const [relative, expected] of Object.entries(contract.policyHashes || {})) {
    const source = path.resolve(root, relative);
    if (fs.existsSync(source) && digest(fs.readFileSync(source)) === expected) continue;
    if (relative === "build/config/domain_strategies.json") continue;
    throw new Error(`adaptive-contract: persisted policy is stale: ${relative}`);
  }
  return contract;
}

export function auditTreatmentCandidate({ treatmentId, beat = {}, history = [], adaptiveContract, durationSec = null } = {}) {
  const family = treatmentFamily(treatmentId, beat?.sourceClass || beat?.mediaType);
  if (!family || !adaptiveContract?.values?.sections) return [];
  const sectionName = normalizeSectionName(beat.sectionName || beat.section) || "body";
  const budget = adaptiveContract.values.sections[sectionName]?.variety?.families?.[family];
  if (!budget) return [];
  const rows = (Array.isArray(history) ? history : []).map(row => ({
    row,
    treatmentId: row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId,
    family: treatmentFamily(row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId, row.sourceClass || row.mediaType),
    start: Number(row.timelineStartSec ?? row.startSec),
    end: Number(row.timelineEndSec ?? row.endSec),
    section: row.sectionName || row.section || "body",
  })).filter(item => item.family && Number.isFinite(item.start)).sort((a, b) => a.start - b.start);
  const start = Number(beat.timelineStartSec ?? beat.startSec ?? beat.start ?? 0);
  const end = Number(beat.timelineEndSec ?? beat.endSec ?? beat.end ?? (start + Number(beat.holdSec || 0)));
  const sameFamily = rows.filter(item => item.family === family).sort((a, b) => a.start - b.start);
  let consecutive = 0;
  for (let index = rows.length - 1; index >= 0 && rows[index].family === family; index -= 1) consecutive += 1;
  const findings = [];
  const make = (code, details, message) => findings.push({ code, family, section: sectionName, details, message });
  if (consecutive >= Number(budget.maxConsecutive)) make("ADAPTIVE_FAMILY_CONSECUTIVE_CAP", { observed: consecutive + 1, maximum: budget.maxConsecutive }, `${family} family would exceed consecutive cap ${budget.maxConsecutive}`);
  const prior = sameFamily.filter(item => item.start <= start).at(-1);
  if (prior && Number.isFinite(end) && start < prior.end) make("ADAPTIVE_FAMILY_OVERLAP", { priorEndSec: prior.end, currentStartSec: start, overlapSec: round(prior.end - start) }, `${family} family overlaps itself`);
  else if (prior && Number.isFinite(end) && start - prior.end < Number(budget.minSpacingSec)) make("ADAPTIVE_FAMILY_MIN_SPACING", { priorEndSec: prior.end, currentStartSec: start, observedSec: round(start - prior.end), minimumSec: budget.minSpacingSec }, `${family} family spacing ${round(start - prior.end)}s is below ${budget.minSpacingSec}s`);
  const inSection = sameFamily.filter(item => item.section === sectionName);
  if (inSection.length >= Number(budget.maxPerSection)) make("ADAPTIVE_FAMILY_SECTION_CAP", { observed: inSection.length + 1, maximum: budget.maxPerSection }, `${family} family would exceed section cap ${budget.maxPerSection}`);
  const runtime = Number(durationSec);
  if (Number.isFinite(runtime) && runtime > 0 && Number.isFinite(end) && end > start) {
    const usedSec = sameFamily.reduce((sum, item) => sum + Math.max(0, Math.min(runtime, item.end) - Math.max(0, item.start)), 0) + end - start;
    const share = usedSec / runtime;
    if (share > Number(budget.maxEpisodeShare) + 0.001) make("ADAPTIVE_FAMILY_EPISODE_SHARE", { observed: round(share), maximum: budget.maxEpisodeShare, usedSec: round(usedSec), durationSec: runtime }, `${family} family would occupy ${(share * 100).toFixed(1)}% of runtime, above ${(budget.maxEpisodeShare * 100).toFixed(1)}%`);
  }
  return findings;
}

export function leastRecentlyUsedFamily(candidates, history = []) {
  const lastUse = new Map();
  for (const row of Array.isArray(history) ? history : []) {
    const family = treatmentFamily(row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId, row.sourceClass || row.mediaType);
    const start = Number(row.timelineStartSec ?? row.startSec);
    if (family && Number.isFinite(start)) lastUse.set(family, Math.max(lastUse.get(family) ?? -Infinity, start));
  }
  return [...candidates].sort((a, b) => {
    const fa = treatmentFamily(a.treatmentId || a.id), fb = treatmentFamily(b.treatmentId || b.id);
    return (lastUse.get(fa) ?? -Infinity) - (lastUse.get(fb) ?? -Infinity) || String(a.treatmentId || a.id).localeCompare(String(b.treatmentId || b.id));
  });
}

export function auditAdaptiveStoryboard({ beats = [], durationSec, adaptiveContract, boundaries = null } = {}) {
  if (!adaptiveContract?.values?.sections) return [{ code: "ADAPTIVE_CONTRACT_MISSING", message: "storyboard lock requires the resolved adaptive contract" }];
  const runtime = Number(durationSec);
  const resolvedBoundaries = boundaries || (Number.isFinite(runtime) && runtime > 0 ? buildSectionBoundaries({ durationSec: runtime, beats }) : null);
  const findings = [];
  const emit = (code, details, message) => findings.push({ code, details, message });
  const visuals = [];
  const transitions = new Map();
  const sourceRuntime = new Map();
  const contextualRuntime = new Map();
  const textRows = [];
  let priorEnd = 0;
  const normalized = beats.map((beat, index) => {
    const start = Number(beat.timelineStartSec ?? beat.startSec ?? priorEnd);
    const end = Number(beat.timelineEndSec ?? beat.endSec ?? start);
    priorEnd = end;
    const sectionName = sectionNameFor(beat, start, resolvedBoundaries) || "body";
    const mediaRows = [beat.media, ...(beat.segments || []).map(segment => segment.media)].filter(Boolean);
    for (const value of [beat.textElements, beat.onScreenText, beat.captions, ...mediaRows.map(media => media.textElements || media.captions)]) {
      for (const row of Array.isArray(value) ? value : value ? [value] : []) if (isObject(row)) textRows.push({ row, beat, sectionName });
    }
    const hasSot = Boolean(beat.sotId || beat.sot || mediaRows.some(media => sourceClassFor(media) === "sot"));
    const hasPhoneCall = /phone|call/i.test(`${beat.narrativeRole || ""} ${beat.visualIntent || ""} ${mediaRows.map(media => media.treatmentId || media.sourceType || "").join(" ")}`);
    const provisionalSection = adaptiveContract.values.sections[sectionName] || adaptiveContract.values.sections.body;
    if (hasSot && provisionalSection.text.captionsAlwaysForSot && !beat.captions && !mediaRows.some(media => media.captions || media.textElements?.some?.(row => row.kind === "caption"))) emit("ADAPTIVE_REQUIRED_CAPTION", { beatId: beat.id, section: sectionName, kind: "sot" }, `beat ${beat.id}: SOT requires captions under the section contract`);
    if (hasPhoneCall && provisionalSection.text.captionsAlwaysForPhone && !beat.captions && !mediaRows.some(media => media.captions)) emit("ADAPTIVE_REQUIRED_CAPTION", { beatId: beat.id, section: sectionName, kind: "phone-call" }, `beat ${beat.id}: phone-call audio requires captions under the section contract`);
    for (const media of mediaRows) {
      const mediaStart = Number(media.timelineStartSec ?? start), mediaEnd = Number(media.timelineEndSec ?? end);
      const span = mediaEnd - mediaStart;
      if (span > 0) {
        const row = { beat, media, start: mediaStart, end: mediaEnd, span, sectionName, family: treatmentFamily(media.treatmentId || beat.treatmentId, media.sourceClass || media.sourceType || media.source), sourceClass: sourceClassFor(media) };
        visuals.push(row);
        if (row.sourceClass) sourceRuntime.set(row.sourceClass, (sourceRuntime.get(row.sourceClass) || 0) + span);
        const contextual = /context|metaphor|thematic/i.test(String(media.relevanceType || media.matchType || beat.visualMatchType || beat.literalness || ""));
        if (contextual) contextualRuntime.set(sectionName || "body", (contextualRuntime.get(sectionName || "body") || 0) + span);
        const evidenceBearing = Boolean(beat.evidence || beat.claimEvidence || beat.sources?.length || media.sourceRecord || media.factualClaim);
        if (contextual && evidenceBearing && provisionalSection.literalness.factualMustShow) emit("ADAPTIVE_FACTUAL_LITERALNESS", { beatId: beat.id, section: sectionName, treatmentId: media.treatmentId || null }, `beat ${beat.id}: evidence-bearing claim uses contextual media where the niche contract requires a literal visual`);
      }
    }
    const transition = beat.transition?.kind || beat.transitionKind || beat.transition || beat.media?.transition?.kind || beat.media?.transitionKind;
    if (transition) transitions.set(sectionName || "body", (transitions.get(sectionName || "body") || 0) + 1);
    return { ...beat, timelineStartSec: start, timelineEndSec: end, sectionName: sectionName || "body" };
  });
  const past = [];
  for (const row of visuals.sort((a, b) => a.start - b.start)) {
    const sectionName = row.sectionName || "body";
    const section = adaptiveContract.values.sections[sectionName] || adaptiveContract.values.sections.body;
    const familyFinding = auditTreatmentCandidate({ treatmentId: row.media.treatmentId || row.beat.treatmentId || row.family, beat: { ...row.beat, sectionName, timelineStartSec: row.start, timelineEndSec: row.end }, history: past, adaptiveContract, durationSec: runtime });
    for (const finding of familyFinding) emit(finding.code, { ...finding.details, beatId: row.beat.id, section: sectionName, family: finding.family }, `beat ${row.beat.id}: ${finding.message}`);
    past.push({ treatmentId: row.media.treatmentId || row.beat.treatmentId || row.family, sectionName, timelineStartSec: row.start, timelineEndSec: row.end, mediaType: row.media.mediaType, sourceClass: row.sourceClass });
    if (row.span < section.visual.minShotSec - 0.05 || row.span > section.visual.maxShotSec + 0.05) emit("ADAPTIVE_SHOT_LENGTH", { beatId: row.beat.id, section: sectionName, shotSec: round(row.span), range: [section.visual.minShotSec, section.visual.maxShotSec] }, `beat ${row.beat.id}: ${round(row.span)}s shot is outside ${sectionName} range ${section.visual.minShotSec}-${section.visual.maxShotSec}s`);
    const transitionRaw = row.media.transition?.kind || row.media.transitionKind || row.beat.transition?.kind || row.beat.transitionKind || row.beat.transition;
    if (transitionRaw) {
      const transitionName = normalizeTransition(transitionRaw);
      const permitted = section.transitions.allowedKinds.map(normalizeTransition);
      const rank = TRANSITION_RANK[transitionName];
      const ceiling = TRANSITION_RANK[section.transitions.intensityCeiling] ?? TRANSITION_RANK.push;
      if (!permitted.includes(transitionName) || rank > ceiling) emit("ADAPTIVE_TRANSITION_KIND", { beatId: row.beat.id, section: sectionName, transition: transitionName, allowed: permitted, ceiling: section.transitions.intensityCeiling }, `beat ${row.beat.id}: ${transitionName} exceeds the ${sectionName} transition contract`);
    }
  }
  for (const { row, beat, sectionName } of textRows) {
    const section = adaptiveContract.values.sections[sectionName] || adaptiveContract.values.sections.body;
    const copy = String(row.text || row.copy || row.label || "").trim();
    const words = copy ? copy.split(/\s+/).filter(Boolean).length : 0;
    const hold = Number(row.holdSec ?? row.durationSec ?? row.timelineEndSec - row.timelineStartSec);
    const fontRaw = row.fontPxAt1080 ?? row.fontSize1080 ?? row.fontSizePx;
    const font = Number(fontRaw);
    if (Number.isFinite(hold) && words) {
      const required = Math.max(section.text.minReadSeconds, words * 60 / section.text.readingSpeedWpm);
      if (hold < required - 0.05) emit("ADAPTIVE_TEXT_HOLD", { beatId: beat.id, section: sectionName, holdSec: round(hold), requiredSec: round(required) }, `beat ${beat.id}: text hold ${round(hold)}s is shorter than ${round(required)}s for ${words} words`);
      if (words > Number(section.text.maxWordsPerCard)) emit("ADAPTIVE_TEXT_DENSITY", { beatId: beat.id, section: sectionName, words, maximum: section.text.maxWordsPerCard }, `beat ${beat.id}: ${words} words exceed the ${section.text.maxWordsPerCard}-word section card cap`);
    }
    if (copy && !Number.isFinite(font)) emit("ADAPTIVE_MOBILE_TEXT_SIZE", { beatId: beat.id, section: sectionName, fontPxAt1080: null, minimum: section.text.minFontPx1080 }, `beat ${beat.id}: visible text has no verifiable 1080p font size`);
    else if (Number.isFinite(font) && font < Number(section.text.minFontPx1080)) emit("ADAPTIVE_MOBILE_TEXT_SIZE", { beatId: beat.id, section: sectionName, fontPxAt1080: font, minimum: section.text.minFontPx1080 }, `beat ${beat.id}: ${font}px at 1080p is below the ${section.text.minFontPx1080}px mobile text minimum`);
    const box = row.box || row.rect || row.bounds;
    if (copy && (!box || ![box.x, box.y, box.width, box.height].every(value => Number.isFinite(Number(value))))) emit("ADAPTIVE_MOBILE_SAFE_MARGIN", { beatId: beat.id, section: sectionName, observed: null, required: section.text.safeMarginPx }, `beat ${beat.id}: visible text has no verifiable safe-margin bounds`);
    if (box && [box.x, box.y, box.width, box.height].every(value => Number.isFinite(Number(value)))) {
      const scale = Number(row.canvasHeight || row.canvas?.height || 1080) / 1080;
      const left = Number(box.x) / scale, top = Number(box.y) / scale, right = (Number(row.canvasWidth || row.canvas?.width || 1920) - Number(box.x) - Number(box.width)) / scale, bottom = (Number(row.canvasHeight || row.canvas?.height || 1080) - Number(box.y) - Number(box.height)) / scale;
      const safe = section.text.safeMarginPx;
      if (left < safe.left || right < safe.right || top < safe.top || bottom < safe.bottom) emit("ADAPTIVE_MOBILE_SAFE_MARGIN", { beatId: beat.id, section: sectionName, observed: { left: round(left), right: round(right), top: round(top), bottom: round(bottom) }, required: safe }, `beat ${beat.id}: visible text violates the section's mobile safe margins`);
    }
  }
  if (Number.isFinite(runtime) && runtime > 0) {
    const bounds = resolvedBoundaries || defaultBoundaries(runtime);
    const sectionLengths = Object.fromEntries(bounds.map(row => [row.name, Math.max(0, row.endSec - row.startSec)]));
    for (const name of SECTION_NAMES) {
      const section = adaptiveContract.values.sections[name];
      const rows = visuals.filter(row => (row.sectionName || "body") === name);
      const sectionSec = sectionLengths[name] || rows.reduce((sum, row) => sum + row.span, 0);
      const cpm = sectionSec > 0 ? Math.max(0, rows.length - 1) * 60 / sectionSec : 0;
      if (cpm > Number(section.visual.cutsPerMinute[1]) + 0.5) emit("ADAPTIVE_SECTION_CUT_RATE", { section: name, observed: round(cpm), maximum: section.visual.cutsPerMinute[1] }, `${name}: cut rate ${round(cpm)}/min exceeds ${section.visual.cutsPerMinute[1]}/min`);
      if (sectionSec >= 15 && rows.length > 1 && cpm < Number(section.visual.cutsPerMinute[0]) - 0.5) emit("ADAPTIVE_SECTION_CUT_RATE", { section: name, observed: round(cpm), minimum: section.visual.cutsPerMinute[0] }, `${name}: cut rate ${round(cpm)}/min is below the ${section.visual.cutsPerMinute[0]}/min section floor`);
      const transitionCount = transitions.get(name) || 0;
      if (sectionSec > 0 && transitionCount * 60 / sectionSec > Number(section.transitions.maxPerMinute) + 0.05) emit("ADAPTIVE_TRANSITION_DENSITY", { section: name, observed: round(transitionCount * 60 / sectionSec), maximum: section.transitions.maxPerMinute }, `${name}: transition density exceeds ${section.transitions.maxPerMinute}/min`);
      const sourceCounts = new Map();
      for (const row of rows) if (row.sourceClass) sourceCounts.set(row.sourceClass, (sourceCounts.get(row.sourceClass) || 0) + row.span);
      for (const [sourceClass, seconds] of sourceCounts) {
        const cap = Number(section.sourceClassMix[sourceClass]);
        if (Number.isFinite(cap) && sectionSec > 0 && seconds / sectionSec > cap + 0.01) emit("ADAPTIVE_SECTION_SOURCE_MIX", { section: name, sourceClass, observed: round(seconds / sectionSec), maximum: cap }, `${name}: ${sourceClass} occupies ${(seconds / sectionSec * 100).toFixed(1)}%, above ${(cap * 100).toFixed(1)}%`);
      }
      const contextualShare = (contextualRuntime.get(name) || 0) / (sectionSec || 1);
      if (contextualShare > Number(section.literalness.contextualVisualMaxShare) + 0.01) emit("ADAPTIVE_LITERALNESS_SHARE", { section: name, observed: round(contextualShare), maximum: section.literalness.contextualVisualMaxShare }, `${name}: contextual substitutes exceed the section literalness budget`);
    }
    for (const [sourceClass, seconds] of sourceRuntime) {
      const cap = Number(adaptiveContract.values.episode.sourceClassMix[sourceClass]);
      if (Number.isFinite(cap) && seconds / runtime > cap + 0.01) emit("ADAPTIVE_EPISODE_SOURCE_MIX", { sourceClass, observed: round(seconds / runtime), maximum: cap }, `episode: ${sourceClass} occupies ${(seconds / runtime * 100).toFixed(1)}%, above ${(cap * 100).toFixed(1)}%`);
    }
  }
  return findings;
}

function sourceClassFor(media = {}) {
  const value = `${media.sourceClass || ""} ${media.sourceType || ""} ${media.source || ""} ${media.treatmentId || ""}`.toLowerCase();
  if (/sot|sound.on.tape|interview/.test(value)) return "sot";
  if (/archive|nasa|historical|archival/.test(value)) return "archival";
  if (/stock|pexels|pixabay/.test(value)) return "stock";
  if (/generated|ai-gen|imagegen/.test(value)) return "generated";
  if (/evidence-card|source-document|designed|text-card/.test(value)) return /evidence|source-document/.test(value) ? "evidence" : "designed";
  return null;
}

function normalizeTransition(value) {
  const name = String(value || "").toLowerCase().replace(/_/g, "-");
  if (["hard-cut", "matched-cut", "match-cut", "text-match-cut", "cut-the-curve", "cut"].includes(name)) return "cut";
  if (["soft-dissolve", "crossfade", "dissolve", "fade-through", "light-sweep-pass"].includes(name)) return "dissolve";
  if (name === "directional-wipe") return "push";
  if (name.includes("zoom") || name.includes("push")) return "push";
  if (name.includes("whip")) return "whip";
  if (name.includes("flash")) return "flash";
  if (name.includes("glitch")) return "glitch";
  return name;
}

export function chooseAdaptiveTransition(adaptiveContract, sectionName, preferred = "hard-cut") {
  const section = adaptiveContract?.values?.sections?.[normalizeSectionName(sectionName) || "body"];
  if (!section) throw new Error("adaptive-contract: transition choice requires a resolved section");
  const allowed = section.transitions.allowedKinds.map(normalizeTransition).filter(kind => TRANSITION_RANK[kind] !== undefined && TRANSITION_RANK[kind] <= (TRANSITION_RANK[section.transitions.intensityCeiling] ?? 0));
  if (!allowed.length) throw new Error(`adaptive-contract: ${sectionName} has no transition kind below its ceiling`);
  const preferences = (Array.isArray(preferred) ? preferred : [preferred]).map(normalizeTransition);
  const selected = preferences.find(kind => allowed.includes(kind)) || [...allowed].sort((a, b) => TRANSITION_RANK[a] - TRANSITION_RANK[b])[0];
  return ({ cut: "hard-cut", dissolve: "soft-dissolve", push: "push", whip: "whip-motion", glitch: "glitch", flash: "flash" })[selected];
}

function defaultBoundaries(durationSec) {
  const portions = [[0, 0.05], [0.05, 0.14], [0.14, 0.28], [0.28, 0.72], [0.72, 0.9], [0.9, 1]];
  return SECTION_NAMES.map((name, index) => ({ name, startSec: durationSec * portions[index][0], endSec: durationSec * portions[index][1] }));
}

export function treatmentFamily(id, source = "") {
  const value = String(id || source).toLowerCase().replace(/_/g, "-");
  if (["hw-arrow", "hw-box-label", "hw-callout-circle", "outline-draw", "vox-annotate", "hw-path-text", "yt-circle-pointer", "freeze-frame-dressing"].includes(value)) return "annotation";
  if (["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "push-in", "pull-back-reveal", "rack-focus", "camera-dolly-zoom"].includes(value)) return "still-camera";
  if (["decline-chart", "count-up", "number-wheel", "split-flap-board", "mk-line-graph", "animated-bar-chart", "nyt-graph", "bar-chart-race", "comparison-split", "before-after-wipe"].includes(value)) return "data-viz";
  if (["marker-highlight", "strikethrough-replace"].includes(value)) return "document";
  if (["grain-overlay", "warm-grain", "vignette", "grade-split-reveal"].includes(value)) return "archival-texture";
  if (["pan-stations", "scroll-camera-story", "titlecard-calm", "vignelli", "swiss-grid", "lt-side-rule", "lt-accent-underline"].includes(value)) return "structure";
  if (["cut-the-curve", "match-cut", "text-match-cut", "directional-wipe", "fade-through", "light-sweep-pass"].includes(value)) return "seam-transition";
  if (/map|globe|choropleth|route|locator/.test(value)) return "map";
  if (/3d|3-d|globe-corridor/.test(value)) return "3d";
  if (/chart|graph|plot|data-viz/.test(value)) return "chart";
  if (/stat/.test(value)) return "stat-callout";
  if (/tracked-annotation|motion-tracking/.test(value)) return "tracked-annotation";
  if (/callout|annotation|pointer/.test(value)) return "callout-annotation";
  if (/archiv/.test(value) && /still|photo|image|photo/.test(value)) return "archival-still";
  if (/stock/.test(value) || value === "video" || value === "stock-video") return "stock-video";
  if (/sot|sound-on-tape|interview|quote-excerpt/.test(value)) return "sot";
  if (/generated|designed|evidence-card|text-card/.test(value)) return value.includes("text-card") ? "text-card" : "generated-designed-scene";
  return null;
}
