#!/usr/bin/env node
/** Deterministic section-emotion producer for the existing S20 music contract. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { readJson, writeJson, flagValue } from "./lib/files.mjs";
import { validateMusicPlan } from "./validate_music_plan.mjs";
import { resolveSonicIdentity } from "./lib/ambience_planner.mjs";
import { resolveCurrentAdaptiveContractIfLocked } from "./lib/creative_director.mjs";
import { buildSectionBoundaries, sectionNameFor } from "./lib/section_boundaries.mjs";

const ROOT = process.cwd();
const text = value => String(value ?? "").trim();
const list = value => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
const norm = value => text(value).toLowerCase().replace(/[\u2013\u2014]/g, "-");
const clamp = (value, low, high) => Math.max(low, Math.min(high, Number(value)));
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function readSectionSoundPolicy(root = ROOT) { return readJson(path.join(root, "build", "config", "section_sound_policy.json")); }

function sectionText(section) {
  return [section.id, section.title, section.chapter, section.chapterTitle, section.narration, section.narrationText, section.text, section.description, section.intent, section.narrativeRole, section.beatIntent, section.mediaSubject, section.location, section.era].flat().filter(Boolean).join(" ");
}

function sectionTiming(section, index, priorEnd = 0, adaptiveContract = null) {
  const start = Number(section.startSec ?? section.start ?? priorEnd);
  const explicitEnd = Number(section.endSec ?? section.end);
  const duration = Number(section.durationSec ?? section.duration);
  const words = Number(section.wordCount ?? section.words ?? String(section.narration || section.narrationText || section.text || "").trim().split(/\s+/).filter(Boolean).length);
  const wpmRange = adaptiveContract?.values?.sections?.body?.voice?.wordsPerMinute;
  const contractWpm = Array.isArray(wpmRange) ? (Number(wpmRange[0]) + Number(wpmRange[1])) / 2 : 132;
  const end = Number.isFinite(explicitEnd) ? explicitEnd : start + (Number.isFinite(duration) && duration > 0 ? duration : Math.max(1, words * 60 / Math.max(70, Number(section.wordsPerMinute ?? contractWpm))));
  return { startSec: Math.max(0, start), endSec: Math.max(start, end), wordCount: words };
}

function positiveTermMatch(source, term) {
  const haystack = norm(source), needle = norm(term);
  let cursor = 0;
  while (cursor <= haystack.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found < 0) return false;
    const before = found === 0 ? "" : haystack[found - 1];
    const after = haystack[found + needle.length] || "";
    const bounded = !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
    if (bounded) {
      const clause = haystack.slice(Math.max(0, haystack.lastIndexOf(".", found - 1) + 1), found).trim();
      const negated = /(?:^|\s)(?:no|not|never|without|neither)\b[^.!?,;:]{0,40}$/i.test(clause) || /(?:rather than|instead of)\s*$/i.test(clause);
      if (!negated) return true;
    }
    cursor = found + Math.max(1, needle.length);
  }
  return false;
}

function makeEvidence(section, role, policy, timing, index = 0) {
  const haystack = norm(sectionText(section));
  const evidence = [];
  const roleConfig = policy.lexicon?.[role] || { terms: [], weight: 1 };
  for (const term of roleConfig.terms || []) if (positiveTermMatch(haystack, term)) evidence.push({ source: "narration-or-beat", term, weight: roleConfig.weight, matched: term });
  const declared = norm(section.narrativeRole || section.role || section.beatIntent || section.intent);
  if (declared && (declared === role || declared.includes(norm(role).replaceAll("-", " ")) || norm(role).includes(declared.replaceAll(" ", "-")))) evidence.push({ source: "storyboard-intent", term: declared, weight: 10, matched: declared });
  const chapter = norm(section.chapterTitle || section.chapter || section.title);
  if (chapter && (chapter.includes(norm(role).replaceAll("-", " ")) || (role === "conflict-action" && /war|battle|conflict/.test(chapter)) || (role === "sad-reflective-loss" && /loss|death|memorial/.test(chapter)))) evidence.push({ source: "chapter-title", term: chapter, weight: 6, matched: chapter });
  const wps = timing.wordCount / Math.max(0.1, timing.endSec - timing.startSec);
  const openingMaxSec = Number(policy.hysteresis?.openingHookMaxSec ?? 45);
  if (role === "hook" && index === 0 && timing.startSec <= openingMaxSec) evidence.push({ source: "positional-prior", term: "opening-section", weight: Number(policy.hysteresis?.openingHookPrior ?? 12), matched: timing.startSec });
  const pacingBoost = wps >= Number(policy.pacing?.highWps ?? 2.6) ? Number(policy.pacing?.arousalBoostHigh ?? 2) : wps >= Number(policy.pacing?.mediumWps ?? 1.6) ? Number(policy.pacing?.arousalBoostMedium ?? 1) : 0;
  // Pacing modulates a positively evidenced narrative role; it must never
  // manufacture evidence for a role that the words/title/intent reject.
  if (pacingBoost && evidence.length > 0 && ["hook", "rising-tension", "conflict-action", "reveal"].includes(role)) evidence.push({ source: "pacing", term: `${wps.toFixed(2)} words-per-second`, weight: pacingBoost, matched: wps });
  return { evidence, wps };
}

export function scoreSectionRoles(section = {}, { policy = readSectionSoundPolicy(), index = 0 } = {}) {
  const timing = sectionTiming(section, index, 0), rows = Object.entries(policy.roleProfiles || {}).map(([role, profile]) => {
    const evidence = makeEvidence(section, role, policy, timing, index);
    const score = evidence.evidence.reduce((sum, row) => sum + Number(row.weight || 0), 0);
    return { role, score, evidence: evidence.evidence, wps: evidence.wps };
  }).sort((a, b) => b.score - a.score || a.role.localeCompare(b.role));
  return { selected: rows[0], scores: rows, timing };
}

function sectionKey(section, index) { return text(section.id || section.sectionId || section.chapterId || section.chapter || `section-${index + 1}`); }

export function deriveSectionEmotionPlan(sections = [], { policy = readSectionSoundPolicy(), look = null, domainStrategy = null, sonicIdentity = null, adaptiveContract = null } = {}) {
  const identity = sonicIdentity || look?.sonicIdentity || resolveSonicIdentity({ look, domainStrategy });
  const aliases = [identity.id, look?.id, look?.profile, look?.domain, look?.channel, look?.brand].map(norm).filter(Boolean);
  const identityEntry = Object.entries(policy.identities || {}).find(([id, row]) => aliases.includes(norm(id)) || (row.aliases || []).map(norm).some(alias => aliases.includes(alias))) || ["documentary-neutral", policy.identities?.["documentary-neutral"]];
  const identityConfig = { id: identityEntry[0], ...(identityEntry[1] || {}) };
  const rows = [];
  let previous = null, priorEnd = 0;
  const timed = [];
  for (const [index, section] of (Array.isArray(sections) ? sections : []).entries()) { const timing = sectionTiming(section, index, priorEnd, adaptiveContract); priorEnd = timing.endSec; timed.push({ section, timing }); }
  const boundaries = priorEnd > 0 ? buildSectionBoundaries({ durationSec: priorEnd, sections: timed.map(({ section, timing }) => ({ ...section, ...timing, sectionName: section.sectionName || section.section || section.id })) }) : null;
  for (const [index, { section, timing }] of timed.entries()) {
    const scored = scoreSectionRoles(section, { policy, index });
    const candidate = scored.selected;
    const previousScore = previous ? scored.scores.find(row => row.role === previous.role)?.score || 0 : 0;
    const adjacent = Boolean(previous && Math.abs(timing.startSec - previous.endSec) <= 0.05);
    const contextKey = [section.chapterId, section.chapter, section.chapterTitle, section.title].map(norm).filter(Boolean).join("|");
    const previousContextKey = previous?.contextKey || "";
    const contextChanged = Boolean(previous && contextKey !== previousContextKey && (contextKey || previousContextKey));
    // W541 and DECISIONS Audio/P09: hysteresis values and fallback role are policy inputs.
    if (!Number.isFinite(Number(policy.hysteresis?.scoreMargin)) || !Number.isFinite(Number(policy.hysteresis?.minimumSectionSpanSec))) { const error = new Error("section sound policy hysteresis values are missing or invalid"); error.code = "MUSIC_HYSTERESIS_POLICY_INVALID"; throw error; }
    const margin = Number(policy.hysteresis.scoreMargin);
    const candidateHasEvidence = candidate.evidence.length > 0;
    const previousHasEvidence = Boolean(previous?.hasEvidence);
    const fallbackRole = policy.hysteresis?.noEvidenceFallbackRole;
    if (!fallbackRole || !policy.roleProfiles?.[fallbackRole]) { const error = new Error(`section sound policy no-evidence role is missing or unconfigured: ${fallbackRole || "<missing>"}`); error.code = "MUSIC_FALLBACK_ROLE_INVALID"; throw error; }
    let role = candidateHasEvidence ? candidate.role : fallbackRole, decision = candidateHasEvidence ? "highest-evidence-score" : "no-evidence-neutral-fallback";
    if (candidateHasEvidence && previousHasEvidence && previous && adjacent && !contextChanged && candidate.role !== previous.role && candidate.score < previousScore + margin && (previous.endSec - previous.startSec) < Number(policy.hysteresis?.minimumSectionSpanSec ?? 4)) { role = previous.role; decision = "hysteresis-minimum-section-span"; }
    else if (candidateHasEvidence && previousHasEvidence && previous && adjacent && !contextChanged && candidate.role !== previous.role && candidate.score < previousScore + margin) { role = previous.role; decision = "hysteresis-score-margin"; }
    else if (previous && contextChanged && candidate.role !== previous.role) decision = "chapter-context-change";
    const profile = policy.roleProfiles?.[role];
    if (!profile) { const error = new Error(`section sound policy role profile is missing: ${role}`); error.code = "MUSIC_ROLE_PROFILE_MISSING"; throw error; }
    const sectionName = sectionNameFor(section, timing.startSec, boundaries) || "body";
    const contractSection = adaptiveContract?.values?.sections?.[sectionName];
    const audioContract = contractSection?.audio;
    const intensityCeiling = Number(audioContract?.musicIntensityCeiling ?? 1);
    const musicIntensity = Object.fromEntries(Object.entries(profile.intensity || {}).map(([key, value]) => [key, Math.min(Number(value), intensityCeiling * 10)]));
    const wps = timing.wordCount / Math.max(0.1, timing.endSec - timing.startSec);
    const arousal = clamp(Number(profile.arousal ?? profile.intensity?.peak ?? 5) + (wps >= Number(policy.pacing?.highWps ?? 2.6) ? Number(policy.pacing?.arousalBoostHigh ?? 2) : 0), 1, 10);
    const key = sectionKey(section, index);
    const chapterId = text(section.chapterId || section.chapterTitle || section.chapter || section.title || key);
    const chapterTurn = !previous || previous.chapterId !== chapterId;
    const heroMoment = section.heroMoment === true || section.isHeroMoment === true || section.payoff === true;
    const evidence = (scored.scores.find(row => row.role === role)?.evidence || []).concat(decision.startsWith("hysteresis") ? [{ source: "hysteresis", term: previous.role, weight: 0, matched: previous.role }] : []);
    rows.push({
      id: key, sectionId: key, chapterId, chapterTurn, heroMoment, startSec: timing.startSec, endSec: timing.endSec, durationSec: timing.endSec - timing.startSec,
      role, sectionName, valence: profile.valence, arousal, wordsPerSecond: Number(wps.toFixed(3)), wordsPerMinute: Number((wps * 60).toFixed(2)), evidence, decision,
      identityId: identityConfig?.id || identity.id || "documentary-neutral", identityDescriptors: [...(identityConfig?.descriptors || []), ...(identity.descriptors || [])].filter(Boolean),
      instrumentation: [...(profile.instrumentation || []), ...(identityConfig?.instrumentationModifiers || [])].filter((item, itemIndex, all) => all.indexOf(item) === itemIndex),
      intensity: musicIntensity, tempoBpm: { ...profile.tempoBpm }, narrativeFunction: profile.narrativeFunction,
      transitionIn: profile.transitionIn, transitionOut: profile.transitionOut, sfxDensityFactor: Number(profile.sfxDensityFactor ?? 1) * Number(identityConfig?.densityMultiplier ?? 1), ambienceGain: Number(profile.ambienceGain ?? 0.5), revealDropoutSec: Number(profile.revealDropoutSec || 0),
      adaptiveAudio: audioContract ? { musicPresence: Boolean(audioContract.musicPresence), musicIntensityCeiling: intensityCeiling, voDominanceMarginDb: audioContract.voDominanceMarginDb, ambienceLevelDb: audioContract.ambienceLevelDb, ambienceDensityPerMinute: audioContract.ambienceDensityPerMinute, sfxDensityPerMinute: audioContract.sfxDensityPerMinute, stingerDensityPerMinute: audioContract.stingerDensityPerMinute, riserDensityPerMinute: audioContract.riserDensityPerMinute, whooshDensityPerMinute: audioContract.whooshDensityPerMinute } : null,
      adaptiveContractSha256: adaptiveContract?.contractSha256 || null,
    });
    previous = { role, endSec: timing.endSec, section, hasEvidence: candidateHasEvidence, contextKey, chapterId };
  }
  return { schemaVersion: 1, identity: identityConfig?.id || identity.id || "documentary-neutral", sections: rows, planSha256: hash(rows) };
}

function cueAvoid() { return ["instrumental only", "no vocals", "no lyrics", "no named-artist imitation", "no recognizable melodies", "leave speech frequencies clear"]; }
function cueFor(section, index, plan, motifId) {
  const role = section.role, isReveal = role === "reveal", end = section.endSec;
  const previous = plan.sections[index - 1];
  return {
    id: `section-${String(index + 1).padStart(2, "0")}-${section.id.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`,
    mode: section.adaptiveAudio?.musicPresence === false ? "silence" : "suno-generated", ...(section.adaptiveAudio?.musicPresence === false ? { status: "intentional-silence" } : {}), beatIds: [section.id], sectionName: section.sectionName, startSec: section.startSec, endSec: end,
    chapterId: section.chapterId, chapterTurn: section.chapterTurn === true, heroMoment: section.heroMoment === true,
    narrativeFunction: section.narrativeFunction, emotionalArc: `${role}; valence ${section.valence}/10, arousal ${section.arousal}/10${section.identityDescriptors.length ? `; sonic identity ${section.identityDescriptors.join(", ")}` : ""}`, intensity: section.intensity,
    motifId, continuityGroup: index === 0 || previous?.role !== role ? `section-${index + 1}` : `section-${index}`,
    transitionIn: section.transitionIn, transitionOut: section.transitionOut, narrationDensity: section.wordsPerSecond >= 2.6 ? "high" : section.wordsPerSecond >= 1.6 ? "medium" : "low",
    reason: `${section.adaptiveAudio?.musicPresence === false ? "Intentional silence" : "Section score"}: ${section.id} uses ${role} because ${section.evidence.slice(0, 3).map(row => `${row.source}:${row.term}`).join(", ") || "its declared narrative position"}; music remains below narration and phrase-crossfades at the boundary.`,
    tempoBpm: section.tempoBpm, instrumentation: section.instrumentation, avoid: cueAvoid(), makeInstrumental: true,
    mix: { integratedLufs: -25, narrationDuckingDb: -Math.max(8, Number(section.adaptiveAudio?.voDominanceMarginDb || 0)), fadeInSec: Math.min(1.5, Math.max(.25, section.durationSec / 6)), fadeOutSec: Math.min(1.5, Math.max(.25, section.durationSec / 5)) },
    sectionRole: role, sectionEvidence: section.evidence, emotion: { valence: section.valence, arousal: section.arousal }, sonicIdentity: { id: section.identityId, descriptors: section.identityDescriptors },
      ...(isReveal ? { preRevealDropoutSec: clamp(section.revealDropoutSec || 0.8, 0.5, 1.5), revealAtSec: Number(section.revealAtSec ?? section.startSec + Math.min(1.5, section.durationSec * 0.35)), revealImpact: true } : {}),
  };
}

export function authorMusicPlan({ episode = ["EP", "000"].join(""), sections = [], look = null, domainStrategy = null, sonicIdentity = null, root = ROOT, outputFile = null, motifId = "documentary-continuity", adaptiveContract: suppliedAdaptiveContract = null } = {}) {
  if (!/^EP\d{3}$/i.test(String(episode))) throw new Error("music plan requires an EP### episode");
  const adaptiveContract = suppliedAdaptiveContract || resolveCurrentAdaptiveContractIfLocked(root);
  const policy = readSectionSoundPolicy(root), emotionPlan = deriveSectionEmotionPlan(sections, { policy, look, domainStrategy, sonicIdentity, adaptiveContract });
  const allowedDescriptors = new Set(policy.controlledVocabulary?.descriptors || []), allowedInstrumentation = new Set(policy.controlledVocabulary?.instrumentation || []);
  for (const section of emotionPlan.sections) {
    for (const descriptor of section.identityDescriptors) if (!allowedDescriptors.has(String(descriptor).toLowerCase())) throw new Error(`section ${section.id} has uncontrolled sonic descriptor: ${descriptor}`);
    for (const instrument of section.instrumentation) if (!allowedInstrumentation.has(String(instrument).toLowerCase())) throw new Error(`section ${section.id} has uncontrolled instrumentation: ${instrument}`);
  }
  const cues = emotionPlan.sections.map((section, index) => cueFor(section, index, emotionPlan, motifId));
  const plan = { schemaVersion: 1, episode: String(episode).toUpperCase(), adaptiveContractSha256: adaptiveContract?.contractSha256 || null, skillsInvoked: ["media-use", "premium-video-production"], motifBible: { primaryMotif: "A restrained documentary continuity motif bends with each section's emotional arc while speech stays primary.", palette: ["felt piano", "soft strings", "filtered synth"] }, sectionEmotionPlan: emotionPlan, cues };
  validateMusicPlan(plan, root);
  if (outputFile) writeJson(path.resolve(root, outputFile), plan);
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), value = flag => flagValue(args, flag);
  const input = value("--sections") || value("--input"), output = value("--out") || "build/music_plan.json";
  if (!input) throw new Error("Usage: node build/tools/author_music_plan.mjs --episode EP### --sections build/sections.json --out build/music_plan.json");
  const sections = readJson(path.resolve(ROOT, input));
  const plan = authorMusicPlan({ episode: value("--episode"), sections: Array.isArray(sections) ? sections : sections.sections || sections.chapters || sections.beats, outputFile: output, root: ROOT });
  console.log(`MUSIC PLAN AUTHOR PASS: ${plan.cues.length} section cue(s), ${plan.sectionEmotionPlan.sections.length} explainable emotion rows`);
}
