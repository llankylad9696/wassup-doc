/** Deterministic treatment-timeline -> S20 SFX plan authoring helpers.
 *
 * This module is deliberately offline. It reads an already-resolved beat list,
 * optional treatment cues, and optional word timings. It never searches or
 * downloads media. A row is selected in this order: approved owned library,
 * Freesound CC0 candidate slot, then a reviewed generated-SFX slot.
 */
import fs from "node:fs";
import path from "node:path";
import {readJson} from "./files.mjs";
import { loadPersistedAdaptiveContract } from "./adaptive_contract.mjs";
import { buildSectionBoundaries, sectionNameFor } from "./section_boundaries.mjs";
import { loadNarrationTimingSource, NARRATION_ALIGNMENT_BASENAME, validateNarrationAlignment } from "./narration_alignment.mjs";
import { DEFAULT_CUE_RULES, normalizeCues, deriveDefaultCues, deriveSemanticCues, CUE_KINDS, transitionCueRule, alignPeakCue, storyboardSfxTargets } from "./sfx_cues.mjs";

export const DEFAULT_SFX_POLICY = Object.freeze({
  minGapSec: 0.6,
  maxPerMinute: 5,
  highEnergyMaxPerMinute: 8,
  minTransientGapSec: 0.4,
  narrationStressSec: 0.15,
  narrationShiftSec: 0.12,
  defaultDuckDb: -10,
  defaultDurationSec: 0.75,
});

const KIND_SET = new Set(CUE_KINDS);
const text = value => String(value ?? "").trim();
const finite = value => Number.isFinite(Number(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = value => Number(Number(value).toFixed(4));
const slug = value => text(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cue";

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function beatId(beat, index) { return text(beat?.id || beat?.beatId || beat?.key) || `beat-${index + 1}`; }

function beatTiming(beat, index, priorEnd = 0) {
  const start = finite(beat?.startSec) ? Number(beat.startSec) : finite(beat?.start) ? Number(beat.start) : finite(beat?.announce) ? Number(beat.announce) : priorEnd;
  const duration = finite(beat?.durationSec) ? Number(beat.durationSec) : finite(beat?.duration) ? Number(beat.duration) : finite(beat?.endSec) ? Number(beat.endSec) - start : finite(beat?.end) ? Number(beat.end) - start : finite(beat?.approxDurationSec) ? Number(beat.approxDurationSec) : 0;
  const end = finite(beat?.endSec) ? Number(beat.endSec) : finite(beat?.end) ? Number(beat.end) : start + Math.max(0, duration);
  return { start: Math.max(0, start), end: Math.max(start, end), duration: Math.max(0, end - start), id: beatId(beat, index) };
}

function readTranscript(value, root = process.cwd(), episode = "") {
  if (value && typeof value === "object") return value;
  let episodeId = String(episode || "").toUpperCase();
  if (typeof value === "string" && value.trim()) {
    const absolute = path.resolve(root, value);
    const match = absolute.match(/^(.*?)[\\/]videos[\\/](EP\d{3})[\\/]build[\\/]transcript[\\/][^\\/]+$/i);
    if (!match) throw new Error("SFX timing path must identify a retained episode transcript artifact");
    root = match[1] || path.parse(absolute).root;
    episodeId = match[2].toUpperCase();
  }
  if (!/^EP\d{3}$/.test(episodeId)) return null;
  if (!value) {
    const transcriptDir = path.join(root, "videos", episodeId, "build", "transcript");
    if (!fs.existsSync(path.join(transcriptDir, "audio.json")) && !fs.existsSync(path.join(transcriptDir, NARRATION_ALIGNMENT_BASENAME))) return null;
  }
  return loadNarrationTimingSource({root, episodeId});
}

function wordRows(transcript) {
  if (!transcript || typeof transcript !== "object") return [];
  const validation = validateNarrationAlignment(transcript);
  if (!validation.valid) throw new Error("SFX timing requires NarrationAlignmentV1: " + validation.errors.join("; "));
  return transcript.words.map(word => ({start: word.startMs / 1000, end: word.endMs / 1000, text: text(word.text)}));
}

function intervalsFor(transcript, { stressSec = DEFAULT_SFX_POLICY.narrationStressSec } = {}) {
  const words = wordRows(transcript);
  return { words, stress: words.map(word => [word.start, word.start + stressSec]), gaps: words.slice(1).map((word, i) => [words[i].end, word.start]).filter(([a, b]) => b > a) };
}

function isStress(at, intervals) { return intervals.stress.some(([start, end]) => at >= start - 0.0001 && at < end - 0.0001); }
function isGap(at, intervals) { return intervals.words.length === 0 || !intervals.words.some(word => at >= word.start && at <= word.end); }

/** Find a nearby non-stressed landing, preferring an actual narration gap. */
export function shiftFromNarration(atSec, transcriptOrIntervals, options = {}) {
  const policy = { ...DEFAULT_SFX_POLICY, ...options };
  const intervals = transcriptOrIntervals?.stress && transcriptOrIntervals?.words ? transcriptOrIntervals : intervalsFor(transcriptOrIntervals, policy);
  if (!intervals.words.length || (!isStress(atSec, intervals) && isGap(atSec, intervals))) return { atSec: round(atSec), shifted: false, reason: "gap-or-no-word" };
  const candidates = [];
  const steps = 24;
  for (let index = 0; index <= steps; index += 1) {
    const offset = index === 0 ? 0 : Math.ceil(index / 2) * (index % 2 ? -1 : 1) * policy.narrationShiftSec / Math.ceil(steps / 2);
    const candidate = round(atSec + offset);
    if (candidate < 0 || isStress(candidate, intervals)) continue;
    candidates.push({ atSec: candidate, shifted: Math.abs(candidate - atSec) > 0.0001, gap: isGap(candidate, intervals), distance: Math.abs(candidate - atSec) });
  }
  candidates.sort((a, b) => Number(b.gap) - Number(a.gap) || a.distance - b.distance || a.atSec - b.atSec);
  const best = candidates[0];
  return best ? { atSec: best.atSec, shifted: best.shifted, reason: best.gap ? "shifted-to-narration-gap" : "shifted-from-word-stress" } : { dropped: true, reason: "narration-stress-within-shift-window" };
}

function normalizedMode(value) { return text(value).toLowerCase().replaceAll("_", "-"); }
function approvedEntries(library) {
  const reviewed = new Set((library?.review?.reviewedCueNames || []).map(text));
  return (library?.cues || []).filter(row => text(row?.name) && row?.status === "approved" && reviewed.has(text(row.name)) && row?.file);
}

function roleForKind(kind) {
  if (["map-ping", "sonar-ping", "telemetry-blip", "register-beep"].includes(kind)) return "semantic-ping";
  if (["paper-rustle", "radio-static", "archival-projector"].includes(kind)) return "semantic-foley";
  if (kind === "whoosh" || kind === "riser" || kind === "swell") return "transition";
  if (kind === "hit" || kind === "tick" || kind === "pop") return "reveal-stamp";
  return "impact";
}

function paletteNames(look, kind) {
  const palette = look?.sfxPalette;
  if (palette && !Array.isArray(palette) && typeof palette === "object") {
    const value = palette[kind] || palette[roleForKind(kind)] || palette.default;
    return Array.isArray(value) ? value.map(text).filter(Boolean) : [text(value)].filter(Boolean);
  }
  if (Array.isArray(palette)) return palette.filter(name => {
    const token = slug(name);
    return token.includes(slug(kind)) || token.includes(slug(roleForKind(kind)));
  });
  return [];
}

function findOwned(kind, look, library) {
  const entries = approvedEntries(library), names = paletteNames(look, kind), role = roleForKind(kind);
  const byName = new Map(entries.map(row => [text(row.name).toLowerCase(), row]));
  for (const name of names) if (byName.has(name.toLowerCase())) return byName.get(name.toLowerCase());
  const exact = entries.find(row => text(row.kind).toLowerCase() === text(kind).toLowerCase() || (Array.isArray(row.roles) && row.roles.includes(kind)));
  if (exact) return exact;
  const binding = library?.roleBindings?._default?.[role];
  if (binding && byName.has(text(binding).toLowerCase())) return byName.get(text(binding).toLowerCase());
  return entries.find(row => Array.isArray(row.roles) && row.roles.includes(role)) || null;
}

const SEARCH_TERMS = Object.freeze({
  hit: "short clean impact hit sound effect",
  whoosh: "soft cinematic whoosh transition sound effect",
  riser: "short cinematic riser build sound effect",
  tick: "subtle evidence tick click sound effect",
  pop: "short soft pop reveal sound effect",
  swell: "short warm cinematic swell sound effect",
  impact: "deep restrained impact hit sound effect",
  "map-ping": "short subtle map location ping sound effect",
  "sonar-ping": "short distant sonar ping sound effect",
  "paper-rustle": "short subtle paper rustle sound effect",
  "radio-static": "short restrained archival radio static sound effect",
  "register-beep": "short clean retail register beep sound effect",
  "telemetry-blip": "short clean spacecraft telemetry blip sound effect",
  "archival-projector": "short restrained archival projector sound effect",
});
const FOLEY_KINDS = new Set(["paper-rustle", "radio-static", "archival-projector"]);

function maxPerMinuteFrom(look, options) {
  const palette = look?.sfxPalette;
  const identity = look?.sonicIdentity || {};
  const values = [options?.maxPerMinute, look?.maxSfxPerMinute, look?.sfxMaxPerMinute, identity.densityCap, palette?.maxPerMinute, palette?.maxCuesPerMinute].map(Number).filter(Number.isFinite);
  const base = Math.max(0, values.length ? Math.min(...values) : DEFAULT_SFX_POLICY.maxPerMinute);
  const intensity = Number.isFinite(Number(identity.intensity)) ? Math.max(.35, Math.min(1, Number(identity.intensity) * 2.2)) : 1;
  const sectionFactor = Number.isFinite(Number(options?.sectionDensityFactor)) ? clamp(Number(options.sectionDensityFactor), 0, 1.5) : 1;
  return Math.max(0, Math.min(base, base * intensity * sectionFactor));
}

function durationOf(beats, explicit) {
  if (explicit !== null && explicit !== undefined && finite(explicit)) return Number(explicit);
  return beats.reduce((end, beat, index) => Math.max(end, beatTiming(beat, index, end).end), 0);
}

function cueInputFor(beat, index, renderCues) {
  if (Array.isArray(beat?.cues)) return { declared: true, cues: beat.cues };
  if (renderCues && typeof renderCues === "object" && Object.prototype.hasOwnProperty.call(renderCues, beatId(beat, index))) {
    return { declared: true, cues: Array.isArray(renderCues[beatId(beat, index)]) ? renderCues[beatId(beat, index)] : [] };
  }
  return { declared: false, cues: [] };
}

function transitionCuesFor(beat, durationSec) {
  const transitions = Array.isArray(beat?.transitions) ? beat.transitions : beat?.transition ? [beat.transition] : [];
  const rows = [];
  for (const transition of transitions) {
    const transitionType = text(transition?.type || transition?.kind || transition?.transitionType).toLowerCase().replaceAll("_", "-");
    const seamId = text(transition?.seamId || transition?.id);
    const reason = text(transition?.authoredReason || transition?.transitionReason || transition?.reason);
    if (!seamId || reason.length < 12) continue;
    const authoredSeam = { seamId, type: transitionType || "hard-cut", reason, ...(transition?.anchor ? { anchor: text(transition.anchor) } : {}) };
    const anchor = `transition-seam:${seamId}`;
    if (["hard-cut", "hard", "cut"].includes(transitionType)) {
      if (transition?.major === true || transition?.majorVisual === true || transition?.meaningful === true) {
        const atSec = Number(transition?.atSec ?? transition?.timeSec ?? 0);
        if (Number.isFinite(atSec) && atSec >= 0 && atSec <= Number(durationSec) + .001) rows.push({ atSec, kind: "whoosh", intensity: Number(transition?.intensity ?? .45), anchor, authoredSeam });
      }
      continue;
    }
    const rule = transitionCueRule(transition, { allowHardCutImpact: false });
    if (!rule.kind) continue;
    const reveal = Number(transition?.revealAtSec ?? transition?.landingAtSec ?? transition?.atSec ?? transition?.timeSec ?? 0);
    const peakOffset = Number(transition?.peakOffsetSec ?? transition?.measuredPeakOffsetSec ?? (rule.kind === "riser" ? transition?.durationSec : 0));
    const atSec = Number.isFinite(reveal) ? reveal - (Number.isFinite(peakOffset) && peakOffset > 0 ? peakOffset : 0) : 0;
    if (Number.isFinite(atSec) && atSec >= 0 && atSec <= Number(durationSec) + .001) rows.push({ atSec, kind: rule.kind, intensity: Number(transition?.intensity ?? .55), anchor, authoredSeam });
  }
  return rows;
}

function selectDensity(rows, { durationSec, minGapSec, maxPerMinute, eventPolicy = {}, sectionSoundPolicy = {}, adaptiveContract = null }) {
  const accepted = [];
  const ceilings = eventPolicy.ceilings || {};
  const sectionRules = sectionSoundPolicy.sfxRules || {};
  const defaultTotal = Math.max(0, Number(ceilings.totalEventsPerMinuteDefault ?? 5));
  const highEnergyTotal = Math.max(defaultTotal, Number(ceilings.totalEventsPerMinuteHighEnergyMax ?? defaultTotal));
  const totalLimit = Math.min(Math.ceil(maxPerMinute), highEnergyTotal);
  const sameCueGap = Math.max(0, Number(ceilings.sameCueMinimumSeparationSec ?? 12));
  const perBeatMax = Math.max(1, Number(ceilings.eventsPerBeatMax ?? 2));
  for (const row of rows.sort((a, b) => a.startSec - b.startSec || a.beatId.localeCompare(b.beatId) || a.kind.localeCompare(b.kind))) {
    if (accepted.some(prev => Math.abs(row.startSec - prev.startSec) < minGapSec)) continue;
    const sectionAudio = adaptiveContract?.values?.sections?.[row.sectionName]?.audio;
    const adaptiveGap = Number(sectionAudio?.sfxMinSpacingSec);
    const densitySpacing = Number(sectionAudio?.sfxDensityPerMinute?.[1]) > 0 ? 60 / Number(sectionAudio.sfxDensityPerMinute[1]) : Number.POSITIVE_INFINITY;
    const requiredSpacing = Math.max(Number.isFinite(adaptiveGap) ? adaptiveGap : 0, densitySpacing);
    if (sectionAudio && requiredSpacing === Number.POSITIVE_INFINITY) continue;
    if (Number.isFinite(requiredSpacing) && requiredSpacing > 0 && accepted.some(prev => prev.sectionName === row.sectionName && Math.abs(row.startSec - prev.startSec) < requiredSpacing)) continue;
    if (accepted.some(prev => prev.kind === row.kind && Math.abs(row.startSec - prev.startSec) < sameCueGap)) continue;
    if (accepted.filter(prev => prev.beatId === row.beatId).length >= perBeatMax) continue;
    const rolling = accepted.filter(prev => row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
    const rowLimit = Number(row.sectionArousal) >= Number(eventPolicy.editorialCues?.highEnergyArousalThreshold ?? 7) ? highEnergyTotal : defaultTotal;
    if (rolling >= Math.min(totalLimit, rowLimit)) continue;
    const sectionRolling = accepted.filter(prev => prev.sectionName === row.sectionName && row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
    const sectionCap = Number(sectionAudio?.sfxDensityPerMinute?.[1]);
    if (Number.isFinite(sectionCap) && (sectionCap <= 0 || sectionRolling >= Math.ceil(sectionCap))) continue;
    const rollingKind = window => accepted.filter(prev => prev.kind === row.kind && row.startSec - prev.startSec < window && row.startSec >= prev.startSec).length;
    const rollingImpacts = accepted.filter(prev => ["impact", "hit"].includes(prev.kind) && row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
    if (["impact", "hit"].includes(row.kind) && rollingImpacts >= Number(ceilings.impactsPerMinuteMax ?? 1)) continue;
    const rollingFoley = accepted.filter(prev => FOLEY_KINDS.has(prev.kind) && row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
    if (FOLEY_KINDS.has(row.kind) && rollingFoley >= Number(ceilings.foleyEventsPerMinuteDefault ?? 3)) continue;
    const kindDensityCap = row.kind === "riser" ? Number(sectionAudio?.riserDensityPerMinute) : row.kind === "whoosh" ? Number(sectionAudio?.whooshDensityPerMinute) : row.kind === "stinger" ? Number(sectionAudio?.stingerDensityPerMinute) : NaN;
    if (Number.isFinite(kindDensityCap)) {
      if (kindDensityCap <= 0 || accepted.some(prev => prev.kind === row.kind && prev.sectionName === row.sectionName && row.startSec - prev.startSec < 60 / kindDensityCap)) continue;
      if (rollingKind(60) >= Math.ceil(kindDensityCap)) continue;
    }
    if (row.kind === "riser" && rollingKind(300) >= Number(ceilings.risersPerFiveMinutesMax ?? 2)) continue;
    if (row.kind === "whoosh" && rollingKind(60) >= Number(ceilings.whooshesPerMinuteMax ?? 2)) continue;
    const factor = Number(row.sectionDensityFactor);
    if (Number.isFinite(factor)) {
      const sectionRolling = accepted.filter(prev => prev.sectionRole === row.sectionRole && row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
      if (factor <= Number(sectionRules.quietDensityMax ?? 0.08)) continue;
      if (sectionRolling >= Math.ceil(Math.max(0.1, defaultTotal * factor))) continue;
    }
    if (row.startSec < 0 || row.startSec >= durationSec) continue;
    accepted.push(row);
  }
  return accepted;
}

function sectionFor({ atSec, beat, sectionEmotionPlan, sectionSoundPolicy }) {
  const sectionRows = Array.isArray(sectionEmotionPlan) ? sectionEmotionPlan : sectionEmotionPlan?.sections;
  const section = sectionRows?.find(item => atSec >= Number(item.startSec || 0) && atSec < Number(item.endSec || Infinity));
  const role = text(section?.role || beat.sectionRole || beat.musicRole || beat.musicSection?.role || beat.musicSection?.id || beat.musicSection);
  const roleProfile = sectionSoundPolicy?.roleProfiles?.[role] || {};
  const factor = Number(section?.sfxDensityFactor ?? beat.sfxDensityFactor ?? roleProfile.sfxDensityFactor ?? 1);
  const arousal = Number(section?.arousal ?? section?.emotion?.arousal ?? beat.arousal ?? beat.emotion?.arousal ?? roleProfile.arousal ?? 5);
  return {
    role: role || null,
    factor: Number.isFinite(factor) ? factor : 1,
    arousal: Number.isFinite(arousal) ? arousal : 5,
  };
}

function sotDirective(beat) { return beat?.mixDirective || beat?.sotMixDirective || beat?.sot?.mixDirective || null; }

function sotBoundaries(rows, policy = {}, adaptiveContract = null, boundaries = null) {
  const editorial = policy.editorialCues || {};
  let priorEnd = 0;
  return rows.flatMap((beat, index) => {
    const kind = text(beat.kind || beat.beatKind || beat.role).toLowerCase();
    const timing = beatTiming(beat, index, priorEnd); priorEnd = timing.end;
    if (kind !== "sot" && !beat.sotId && !beat.sot?.sotId) return [];
    const directive = sotDirective(beat), gap = directive?.narrationGap || {};
    const sectionName = sectionNameFor(beat, timing.start, boundaries) || "body";
    const audio = adaptiveContract?.values?.sections?.[sectionName]?.audio;
    const leadInMs = Math.max(0, Number(gap.leadInMs ?? audio?.sotLeadInMs ?? editorial.sotLeadInMs ?? 150));
    const leadOutMs = Math.max(0, Number(gap.leadOutMs ?? audio?.sotLeadOutMs ?? editorial.sotLeadOutMs ?? 250));
    return [{ sotId: text(directive?.sotId || beat.sotId || beat.sot?.sotId) || timing.id, sectionName, startSec: round(Math.max(0, timing.start - leadInMs / 1000)), endSec: round(timing.end + leadOutMs / 1000), voiceStartSec: timing.start, voiceEndSec: timing.end, leadInMs, leadOutMs, duckMusicDb: Number(directive?.duckMusicDb ?? -Math.max(8, Number(audio?.voDominanceMarginDb || 0))), ambienceDb: Number.isFinite(Number(directive?.ambienceDb)) ? Number(directive.ambienceDb) : null }];
  });
}

function libraryRow(cue, beat, owned, duckDb, durationSec) {
  const role = roleForKind(cue.kind);
  return {
    name: `${slug(owned?.name || cue.kind)}-${slug(beat.id)}-${Math.round(cue.atSec * 1000)}`,
    libraryCueName: text(owned?.name) || null,
    mode: "owned-library",
    source: "owned-library",
    file: owned?.file,
    ...(owned?.fileSha256 || owned?.sha256 ? { fileSha256: owned.fileSha256 || owned.sha256 } : {}),
    libraryFile: owned?.libraryFile || null,
    kind: cue.kind,
    role,
    anchor: cue.anchor || null,
    intensity: cue.intensity,
    beatId: beat.id,
    startSec: round(cue.startSec),
    durationSeconds: round(Math.min(Number(cue.durationSeconds) || Math.max(DEFAULT_SFX_POLICY.defaultDurationSec, Number(owned?.durationSec) || DEFAULT_SFX_POLICY.defaultDurationSec), Math.max(DEFAULT_SFX_POLICY.defaultDurationSec, durationSec - cue.startSec))),
    volume: round(clamp(0.18 + cue.intensity * 0.22, 0.08, 0.5)),
    duckDb,
    status: "selected-owned",
  };
}

function candidateRow(cue, beat, query, duckDb) {
  return {
    name: `${cue.kind}-${slug(beat.id)}-${Math.round(cue.startSec * 1000)}`,
    mode: "freesound-candidate",
    source: "freesound",
    provider: "freesound",
    license: "CC0",
    searchQuery: query,
    kind: cue.kind,
    anchor: cue.anchor || null,
    intensity: cue.intensity,
    beatId: beat.id,
    startSec: round(cue.startSec),
    durationSeconds: Number(cue.durationSeconds) || DEFAULT_SFX_POLICY.defaultDurationSec,
    volume: round(clamp(0.16 + cue.intensity * 0.2, 0.08, 0.45)),
    duckDb,
    status: "candidate-unacquired",
  };
}

function generatedRow(cue, beat, query, duckDb) {
  return {
    name: `${cue.kind}-${slug(beat.id)}-${Math.round(cue.startSec * 1000)}`,
    mode: "generated-sfx",
    source: "generated-sfx",
    text: `A restrained ${cue.kind} sound effect for ${query}, short, clean, documentary mix, no music or voice`,
    kind: cue.kind,
    anchor: cue.anchor || null,
    intensity: cue.intensity,
    beatId: beat.id,
    startSec: round(cue.startSec),
    durationSeconds: Math.max(1, Number(cue.durationSeconds) || 1),
    volume: round(clamp(0.14 + cue.intensity * 0.18, 0.08, 0.4)),
    promptInfluence: 0.3,
    duckDb,
    priorMissEvidence: ["owned-library miss: no approved cue matched this kind/profile", "Freesound provider miss: candidate slot retained for later provider search"],
    status: "last-resort-generated-slot",
  };
}

/** Build a validator-compatible deterministic S20 plan from beat-relative cues. */
export function autoPlaceSfx({ episode = "", beats = [], cuesByBeat = null, renderOutputs = null, transcript = null, narration = null, look = {}, library = null, ownedLibrary = null, root = process.cwd(), durationSec = null, sectionEmotionPlan = null, sectionSoundPolicy = null, audioEventPolicy = null, adaptiveContract = null, ...options } = {}) {
  const rows = Array.isArray(beats) ? beats : [];
  // W541 and DECISIONS Audio/P09: unavailable owned-library evidence is a typed input failure.
  let resolvedLibrary = library || ownedLibrary;
  if (!resolvedLibrary) { try { resolvedLibrary = readJson(path.join(root, "production", "OWNED_SFX_LIBRARY.json")); } catch (cause) { const error = new Error(`owned SFX library cannot be read: ${cause?.message || cause}`); error.code = "SFX_OWNED_LIBRARY_INVALID"; throw error; } }
  const soundPolicy = sectionSoundPolicy || {}, eventPolicy = audioEventPolicy || {}, ceilings = eventPolicy.ceilings || {}, quietRules = soundPolicy.sfxRules || {};
  const sfxEnabled = options.sfxEnabled !== false && look?.sfxEnabled !== false && !(Array.isArray(look?.sfxPalette) && look.sfxPalette.length === 0);
  // W541 and DECISIONS Audio/P09: numerical decision limits come from declared policy or caller options.
  const highEnergySource = ceilings.totalEventsPerMinuteHighEnergyMax !== undefined ? "audio-event-policy" : options.maxPerMinute !== undefined ? "caller-policy" : "DEFAULT_SFX_POLICY";
  const highEnergyMax = Number(ceilings.totalEventsPerMinuteHighEnergyMax ?? options.maxPerMinute ?? DEFAULT_SFX_POLICY.highEnergyMaxPerMinute);
  if (!Number.isFinite(highEnergyMax) || highEnergyMax < 0) { const error = new Error("SFX high-energy event ceiling is missing or malformed"); error.code = "SFX_EVENT_CEILING_INVALID"; throw error; }
  const configuredMax = Math.min(maxPerMinuteFrom(look, { ...options, maxPerMinute: options.maxPerMinute ?? highEnergyMax }), highEnergyMax);
  const densityOptions = { ...options, maxPerMinute: configuredMax };
  if (!sfxEnabled) return { schemaVersion: 3, episode: text(episode).toUpperCase(), durationSec: round(durationOf(rows, durationSec)), policy: { minGapSec: Number(options.minGapSec ?? DEFAULT_SFX_POLICY.minGapSec), maxPerMinute: maxPerMinuteFrom(look, densityOptions), highEnergySource, narrationStressSec: Number(options.narrationStressSec ?? DEFAULT_SFX_POLICY.narrationStressSec), narrationShiftSec: Number(options.narrationShiftSec ?? DEFAULT_SFX_POLICY.narrationShiftSec) }, cues: [], dropped: [], disabled: true };
  const total = durationOf(rows, durationSec), policy = { ...DEFAULT_SFX_POLICY, ...options }, intervals = intervalsFor(readTranscript(transcript || narration, root, episode), policy), candidates = [];
  const contract = adaptiveContract || loadPersistedAdaptiveContract(root);
  const sectionRows = Array.isArray(sectionEmotionPlan) ? sectionEmotionPlan : sectionEmotionPlan?.sections || [];
  const boundaries = total > 0 ? buildSectionBoundaries({ durationSec: total, sections: sectionRows, beats: rows }) : null;
  let priorEnd = 0;
  rows.forEach((beat, index) => {
    const timing = beatTiming(beat, index, priorEnd); priorEnd = timing.end;
    const beatCueInput = cueInputFor(beat, index, cuesByBeat), beatCues = beatCueInput.cues;
    const renderOutput = renderOutputs && typeof renderOutputs === "object" ? renderOutputs[timing.id] || renderOutputs[beatId(beat, index)] || {} : {};
    const renderDeclared = Object.prototype.hasOwnProperty.call(renderOutput, "cues");
    const normalized = beatCueInput.declared || renderDeclared
      ? normalizeCues(beatCueInput.declared ? beatCues : renderOutput.cues, { durationSec: timing.duration || undefined })
      : deriveDefaultCues({ treatmentId: beat?.treatmentId || beat?.treatment, renderOutput, beat, durationSec: timing.duration });
    const semantic = deriveSemanticCues({ beat, durationSec: timing.duration || 1 });
    const transitionRows = transitionCuesFor(beat, timing.duration);
    const normalizedAll = normalizeCues([...normalized, ...transitionRows, ...semantic], { durationSec: timing.duration || undefined });
    const section = sectionFor({ atSec: timing.start, beat, sectionEmotionPlan, sectionSoundPolicy: soundPolicy });
    const quiet = section.arousal <= Number(quietRules.quietArousalMax ?? eventPolicy.editorialCues?.quietArousalThreshold ?? 3);
    const quietIntensity = Number(quietRules.quietIntensityMax ?? eventPolicy.editorialCues?.quietIntensityMax ?? 0.22);
    for (const sourceCue of normalizedAll) {
      if (!KIND_SET.has(sourceCue.kind)) continue;
      const seamCue = transitionRows.find(row => row.kind === sourceCue.kind && row.anchor === sourceCue.anchor && Math.abs(row.atSec - sourceCue.atSec) < 0.001);
      const cue = quiet ? { ...sourceCue, intensity: Math.min(sourceCue.intensity, quietIntensity) } : sourceCue;
      const shifted = shiftFromNarration(timing.start + cue.atSec, intervals, policy);
      if (shifted.dropped) continue;
      const metrics = sectionFor({ atSec: shifted.atSec, beat, sectionEmotionPlan, sectionSoundPolicy: soundPolicy });
      candidates.push({ cue, kind: cue.kind, beat: { ...beat, id: timing.id }, beatId: timing.id, startSec: shifted.atSec, shiftReason: shifted.reason, sectionName: sectionNameFor(beat, shifted.atSec, boundaries) || "body", sectionRole: metrics.role, sectionDensityFactor: metrics.factor, sectionArousal: metrics.arousal, ...(seamCue ? { editorialEvent: "transition-seam", authoredSeam: seamCue.authoredSeam } : {}) });
    }

    const targets = storyboardSfxTargets({ beat, durationSec: timing.duration, existingCues: normalizedAll, editorialPolicy: eventPolicy.editorialCues || {} });
    for (const target of targets) {
      const isSot = target.event === "sot-lead-in", isChapter = target.event === "chapter-turn";
      if (quiet || section.factor <= Number(quietRules.quietDensityMax ?? 0.08)) continue;
      const directive = isSot ? sotDirective(beat) : null, gap = directive?.narrationGap || {};
      const cueSection = sectionNameFor(beat, timing.start, boundaries) || "body";
      const contractAudio = contract?.values?.sections?.[cueSection]?.audio;
      const leadInMs = Math.max(0, Number(gap.leadInMs ?? contractAudio?.sotLeadInMs ?? eventPolicy.editorialCues?.sotLeadInMs ?? 150));
      const hitAtSec = isSot ? Math.max(0, timing.start - leadInMs / 1000) : isChapter ? timing.start : timing.start + target.atSec;
      if (!Number.isFinite(hitAtSec) || hitAtSec <= 0 || hitAtSec >= total) continue;
      const metrics = sectionFor({ atSec: hitAtSec, beat, sectionEmotionPlan, sectionSoundPolicy: soundPolicy });
      const riserDuration = Math.max(0.2, Number(eventPolicy.editorialCues?.riserDurationSec ?? 1.2));
      const aligned = alignPeakCue({ revealAtSec: hitAtSec, durationSec: riserDuration, peakOffsetSec: riserDuration, kind: "riser", cueId: `${timing.id}-${target.event}` });
      if (aligned.durationSec > 0.05) {
        const cue = { atSec: aligned.startSec, kind: "riser", intensity: 0.38, anchor: target.anchor, durationSeconds: aligned.durationSec, peakAtSec: aligned.peakAtSec, alignment: aligned.alignment };
        candidates.push({ cue, kind: cue.kind, beat: { ...beat, id: timing.id }, beatId: timing.id, startSec: aligned.startSec, peakAtSec: aligned.peakAtSec, durationSec: aligned.durationSec, alignment: aligned.alignment, sectionName: sectionNameFor(beat, aligned.startSec, boundaries) || "body", sectionRole: metrics.role, sectionDensityFactor: metrics.factor, sectionArousal: metrics.arousal, editorialEvent: target.event, sotId: isSot ? (directive?.sotId || beat.sotId || null) : null });
      }
      const hasHit = normalizedAll.some(cue => ["hit", "impact"].includes(cue.kind) && Math.abs(timing.start + cue.atSec - hitAtSec) <= 0.05);
      if (target.impact && !hasHit) {
        const cue = { atSec: hitAtSec, kind: "impact", intensity: 0.58, anchor: target.anchor, durationSeconds: DEFAULT_SFX_POLICY.defaultDurationSec, peakAtSec: hitAtSec, alignment: "hit" };
        candidates.push({ cue, kind: cue.kind, beat: { ...beat, id: timing.id }, beatId: timing.id, startSec: hitAtSec, peakAtSec: hitAtSec, durationSec: DEFAULT_SFX_POLICY.defaultDurationSec, alignment: "hit", sectionName: sectionNameFor(beat, hitAtSec, boundaries) || "body", sectionRole: metrics.role, sectionDensityFactor: metrics.factor, sectionArousal: metrics.arousal, editorialEvent: target.event });
      }
    }
  });

  const sotMixBoundaries = sotBoundaries(rows, eventPolicy, contract, boundaries);
  const safeCandidates = candidates.filter(row => {
    const eventDuration = Number(row.durationSec ?? row.cue?.durationSeconds ?? DEFAULT_SFX_POLICY.defaultDurationSec);
    const eventEnd = row.startSec + (Number.isFinite(eventDuration) && eventDuration > 0 ? eventDuration : DEFAULT_SFX_POLICY.defaultDurationSec);
    return !sotMixBoundaries.some(boundary => row.startSec < boundary.endSec && eventEnd > boundary.startSec);
  });
  const maxPerMinute = configuredMax;
  const shaped = selectDensity(safeCandidates, { durationSec: total, minGapSec: Math.max(Number(policy.minGapSec), Number(policy.minTransientGapSec ?? .4)), maxPerMinute, eventPolicy, sectionSoundPolicy: soundPolicy, adaptiveContract: contract });
  const policyDuckDb = Number(eventPolicy.ducking?.underNarrationGainDbDefault ?? DEFAULT_SFX_POLICY.defaultDuckDb);
  const requestedDuckDb = Number.isFinite(Number(options.duckDb)) ? Number(options.duckDb) : Number.isFinite(Number(look?.sfxDuckDb)) ? Number(look.sfxDuckDb) : policyDuckDb;
  const dropped = [];
  const cues = shaped.flatMap(row => {
    const cue = { ...row.cue, startSec: row.startSec };
    const contractMargin = Number(contract?.values?.sections?.[row.sectionName]?.audio?.voDominanceMarginDb);
    const duckDb = Math.min(requestedDuckDb, policyDuckDb, Number.isFinite(contractMargin) ? -contractMargin : policyDuckDb);
    const owned = findOwned(cue.kind, look, resolvedLibrary);
    const query = SEARCH_TERMS[cue.kind] || `${cue.kind} documentary sound effect`;
    if (options.approvedOwnedOnly && !owned) {
      dropped.push({ beatId: row.beat.id, kind: cue.kind, startSec: round(row.startSec), reason: "no-approved-owned-kit-cue" });
      return [];
    }
    const semanticOnly = ["sonar-ping", "paper-rustle", "radio-static", "register-beep", "telemetry-blip", "map-ping", "archival-projector"].includes(cue.kind);
    const output = owned ? libraryRow(cue, row.beat, owned, duckDb, total) : (options.allowProviderCandidates === false ? generatedRow(cue, row.beat, query, duckDb) : candidateRow(cue, row.beat, query, duckDb));
    output.semantic = semanticOnly;
    output.sectionRole = row.sectionRole;
    output.sectionName = row.sectionName;
    output.sectionArousal = row.sectionArousal;
    output.sectionDensityFactor = row.sectionDensityFactor;
    output.sonicIdentity = look?.sonicIdentity ? { id: look.sonicIdentity.id || null, character: look.sonicIdentity.sfxCharacter || null } : null;
    if (Number.isFinite(Number(row.peakAtSec))) output.peakAtSec = round(row.peakAtSec);
    if (row.alignment) output.alignment = row.alignment;
    if (row.editorialEvent) output.editorialEvent = row.editorialEvent;
    if (row.editorialEvent === "transition-seam") output.authoredSeam = row.authoredSeam;
    if (row.sotId) output.sotId = row.sotId;
    return [{ ...output, ...(row.shiftReason && row.shiftReason !== "gap-or-no-word" ? { timingNote: row.shiftReason } : {}) }];
  });
  cues.sort((a, b) => a.startSec - b.startSec || a.name.localeCompare(b.name));
  return {
    schemaVersion: 3,
    episode: text(episode).toUpperCase(),
    durationSec: round(total),
    policy: { minGapSec: Number(policy.minGapSec), maxPerMinute, highEnergySource, maxImpactsPerMinute: Number(ceilings.impactsPerMinuteMax ?? 1), maxRisersPerFiveMinutes: Number(ceilings.risersPerFiveMinutesMax ?? 2), sameCueMinimumSeparationSec: Number(ceilings.sameCueMinimumSeparationSec ?? 12), underNarrationGainDb: contract ? -Math.max(...Object.values(contract.values.sections).map(section => Number(section.audio.voDominanceMarginDb))) : policyDuckDb, narrationStressSec: Number(policy.narrationStressSec), narrationShiftSec: Number(policy.narrationShiftSec), quietArousalMax: Number(quietRules.quietArousalMax ?? eventPolicy.editorialCues?.quietArousalThreshold ?? 3), adaptiveContractSha256: contract?.contractSha256 || null, sectionBoundaries: boundaries },
    cues,
    sotMixBoundaries,
    ...(dropped.length ? { dropped } : {}),
  };
}

export const buildSfxCuePlan = autoPlaceSfx;
export const autoplaceSfx = autoPlaceSfx;
export const placeSfxCues = autoPlaceSfx;

export function deterministicSfxPlanHash(plan) {
  return JSON.stringify(canonical(plan));
}
