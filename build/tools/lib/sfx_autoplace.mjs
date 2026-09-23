/** Deterministic treatment-timeline -> S20 SFX plan authoring helpers.
 *
 * This module is deliberately offline. It reads an already-resolved beat list,
 * optional treatment cues, and optional word timings. It never searches or
 * downloads media. A row is selected in this order: approved owned library,
 * Freesound CC0 candidate slot, then a reviewed generated-SFX slot.
 */
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CUE_RULES, normalizeCues, deriveDefaultCues, deriveSemanticCues, CUE_KINDS, transitionCueRule } from "./sfx_cues.mjs";

export const DEFAULT_SFX_POLICY = Object.freeze({
  minGapSec: 0.6,
  maxPerMinute: 1.5,
  minTransientGapSec: 0.4,
  narrationStressSec: 0.15,
  narrationShiftSec: 0.12,
  defaultDuckDb: -8,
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
  if (typeof value === "string" && fs.existsSync(path.resolve(root, value))) {
    try { return JSON.parse(fs.readFileSync(path.resolve(root, value), "utf8")); } catch { return null; }
  }
  if (episode) {
    const file = path.join(root, "videos", episode, "build", "transcript", "audio.json");
    if (fs.existsSync(file)) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
  }
  return null;
}

function wordRows(transcript) {
  if (!transcript || typeof transcript !== "object") return [];
  const rows = [];
  const add = word => {
    const start = Number(word?.start ?? word?.startSec ?? word?.offset);
    const end = Number(word?.end ?? word?.endSec ?? (Number.isFinite(start) ? start + Number(word?.duration || 0) : NaN));
    if (Number.isFinite(start) && start >= 0) rows.push({ start, end: Number.isFinite(end) && end >= start ? end : start, text: text(word?.text || word?.word) });
  };
  if (Array.isArray(transcript.words)) transcript.words.forEach(add);
  for (const segment of transcript.segments || []) {
    if (Array.isArray(segment?.words)) segment.words.forEach(add);
  }
  return rows.sort((a, b) => a.start - b.start || a.end - b.end);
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

function maxPerMinuteFrom(look, options) {
  const palette = look?.sfxPalette;
  const identity = look?.sonicIdentity || {};
  const values = [options?.maxPerMinute, look?.maxSfxPerMinute, look?.sfxMaxPerMinute, identity.densityCap, palette?.maxPerMinute, palette?.maxCuesPerMinute].map(Number).filter(Number.isFinite);
  const base = Math.max(0, values.length ? values[0] : DEFAULT_SFX_POLICY.maxPerMinute);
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
    const rule = transitionCueRule(transition, { allowHardCutImpact: transition?.allowImpact !== false });
    if (!rule.kind) continue;
    const reveal = Number(transition?.revealAtSec ?? transition?.landingAtSec ?? transition?.atSec ?? transition?.timeSec ?? 0);
    const peakOffset = Number(transition?.peakOffsetSec ?? transition?.measuredPeakOffsetSec ?? (rule.kind === "riser" ? transition?.durationSec : 0));
    const atSec = Number.isFinite(reveal) ? reveal - (Number.isFinite(peakOffset) && peakOffset > 0 ? peakOffset : 0) : 0;
    if (Number.isFinite(atSec) && atSec >= 0 && atSec <= Number(durationSec) + .001) rows.push({ atSec, kind: rule.kind, intensity: Number(transition?.intensity ?? .55), anchor: transition?.anchor || rule.reason });
  }
  return rows;
}

function selectDensity(rows, { durationSec, minGapSec, maxPerMinute }) {
  const accepted = [];
  for (const row of rows.sort((a, b) => a.startSec - b.startSec || a.beatId.localeCompare(b.beatId) || a.kind.localeCompare(b.kind))) {
    if (accepted.some(prev => Math.abs(row.startSec - prev.startSec) < minGapSec)) continue;
    const rolling = accepted.filter(prev => row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
    if (rolling >= Math.ceil(maxPerMinute)) continue;
    const factor = Number(row.sectionDensityFactor);
    if (Number.isFinite(factor)) {
      const sectionRolling = accepted.filter(prev => prev.sectionRole === row.sectionRole && row.startSec - prev.startSec < 60 && row.startSec >= prev.startSec).length;
      if (sectionRolling >= Math.ceil(Math.max(0.1, maxPerMinute * factor))) continue;
    }
    if (row.startSec < 0 || row.startSec >= durationSec) continue;
    accepted.push(row);
  }
  return accepted;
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
    durationSeconds: round(Math.min(Math.max(DEFAULT_SFX_POLICY.defaultDurationSec, Number(owned?.durationSec) || DEFAULT_SFX_POLICY.defaultDurationSec), Math.max(DEFAULT_SFX_POLICY.defaultDurationSec, durationSec - cue.startSec))),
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
    durationSeconds: DEFAULT_SFX_POLICY.defaultDurationSec,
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
    durationSeconds: 1,
    volume: round(clamp(0.14 + cue.intensity * 0.18, 0.08, 0.4)),
    promptInfluence: 0.3,
    duckDb,
    priorMissEvidence: ["owned-library miss: no approved cue matched this kind/profile", "Freesound provider miss: candidate slot retained for later provider search"],
    status: "last-resort-generated-slot",
  };
}

/** Build a validator-compatible deterministic S20 plan from beat-relative cues. */
export function autoPlaceSfx({ episode = "", beats = [], cuesByBeat = null, renderOutputs = null, transcript = null, narration = null, look = {}, library = null, ownedLibrary = null, root = process.cwd(), durationSec = null, sectionEmotionPlan = null, ...options } = {}) {
  const rows = Array.isArray(beats) ? beats : [];
  const resolvedLibrary = library || ownedLibrary || (() => { try { return JSON.parse(fs.readFileSync(path.join(root, "production", "OWNED_SFX_LIBRARY.json"), "utf8")); } catch { return null; } })();
  const sfxEnabled = options.sfxEnabled !== false && look?.sfxEnabled !== false && !(Array.isArray(look?.sfxPalette) && look.sfxPalette.length === 0);
  if (!sfxEnabled) return { schemaVersion: 3, episode: text(episode).toUpperCase(), durationSec: round(durationOf(rows, durationSec)), policy: { minGapSec: Number(options.minGapSec ?? DEFAULT_SFX_POLICY.minGapSec), maxPerMinute: maxPerMinuteFrom(look, options), narrationStressSec: Number(options.narrationStressSec ?? DEFAULT_SFX_POLICY.narrationStressSec), narrationShiftSec: Number(options.narrationShiftSec ?? DEFAULT_SFX_POLICY.narrationShiftSec) }, cues: [], dropped: [], disabled: true };
  const total = durationOf(rows, durationSec), policy = { ...DEFAULT_SFX_POLICY, ...options }, intervals = intervalsFor(readTranscript(transcript || narration, root, episode), policy), candidates = [];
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
    for (const cue of normalizeCues([...normalized, ...transitionRows, ...semantic], { durationSec: timing.duration || undefined })) {
      if (!KIND_SET.has(cue.kind)) continue;
      const desired = timing.start + cue.atSec;
      const shifted = shiftFromNarration(desired, intervals, policy);
      if (shifted.dropped) continue;
      const absoluteSec = shifted.atSec;
      const sectionRows = Array.isArray(sectionEmotionPlan) ? sectionEmotionPlan : sectionEmotionPlan?.sections;
      const section = sectionRows?.find(item => absoluteSec >= Number(item.startSec || 0) && absoluteSec < Number(item.endSec || Infinity));
      candidates.push({ cue, beat: { ...beat, id: timing.id }, startSec: shifted.atSec, shiftReason: shifted.reason, sectionRole: section?.role || null, sectionDensityFactor: Number(section?.sfxDensityFactor ?? 1), sectionArousal: Number(section?.arousal ?? 5) });
    }
  });
  const shaped = selectDensity(candidates.filter(row => row.sectionDensityFactor > 0.08 || !row.sectionRole).map(row => ({ ...row, startSec: row.startSec })), { durationSec: total, minGapSec: Math.max(Number(policy.minGapSec), Number(policy.minTransientGapSec ?? .4)), maxPerMinute: maxPerMinuteFrom(look, { ...options, sectionDensityFactor: candidates.length ? Math.max(...candidates.map(row => row.sectionDensityFactor || 1)) : 1 }) });
  const duckDb = Number.isFinite(Number(options.duckDb)) ? Number(options.duckDb) : Number.isFinite(Number(look?.sfxDuckDb)) ? Number(look.sfxDuckDb) : DEFAULT_SFX_POLICY.defaultDuckDb;
  const dropped = [];
  const cues = shaped.flatMap(row => {
    const cue = { ...row.cue, startSec: row.startSec };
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
    output.sectionArousal = row.sectionArousal;
    output.sectionDensityFactor = row.sectionDensityFactor;
    output.sonicIdentity = look?.sonicIdentity ? { id: look.sonicIdentity.id || null, character: look.sonicIdentity.sfxCharacter || null } : null;
    return [{ ...output, ...(row.shiftReason && row.shiftReason !== "gap-or-no-word" ? { timingNote: row.shiftReason } : {}) }];
  });
  cues.sort((a, b) => a.startSec - b.startSec || a.name.localeCompare(b.name));
  return {
    schemaVersion: 3,
    episode: text(episode).toUpperCase(),
    durationSec: round(total),
    policy: { minGapSec: Number(policy.minGapSec), maxPerMinute: maxPerMinuteFrom(look, options), narrationStressSec: Number(policy.narrationStressSec), narrationShiftSec: Number(policy.narrationShiftSec) },
    cues,
    ...(dropped.length ? { dropped } : {}),
  };
}

export const buildSfxCuePlan = autoPlaceSfx;
export const autoplaceSfx = autoPlaceSfx;
export const placeSfxCues = autoPlaceSfx;

export function deterministicSfxPlanHash(plan) {
  return JSON.stringify(canonical(plan));
}
