#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const SCORE_FIELDS = ["narrativeFit", "emotionalArc", "motifContinuity", "transitionFit", "narrationCompatibility", "editability", "quality"];

// PORTABILITY (2026-08-06). Three things here were channel choices frozen into gated tool code:
//   - which cue MODES get field validation (only the three this channel uses; any new mode the
//     policy declared got the generic checks and nothing else, silently),
//   - the loudness/ducking/tempo/narration-density ranges,
//   - the wording that a "silence" cue's reason must contain.
// All three now come from build/config/music_scoring_policy.json (the file that already owns
// allowedCueModes, requiredCueFields and mixDefaults), defaulting to exactly today's values so this
// channel is unchanged. A malformed override throws rather than falling back -- an unreadable limit
// must not quietly reinstate a different channel's ceiling.
const DEFAULT_LIMITS = {
  integratedLufsMin: -35, integratedLufsMax: -18,
  narrationDuckingDbMin: -18, narrationDuckingDbMax: -4,
  tempoBpmMin: 30, tempoBpmMax: 220,
};
const DEFAULT_NARRATION_DENSITY = ["low", "medium", "high"];
const DEFAULT_SILENCE_REASON = "silence|breath|pause|impact|absence";
function numericLimits(policy) {
  const limits = {...DEFAULT_LIMITS};
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    const configured = policy.limits?.[key];
    if (configured === undefined) continue;
    if (!Number.isFinite(Number(configured))) throw new Error(`music_scoring_policy.json limits.${key} must be a number`);
    limits[key] = Number(configured);
  }
  return limits;
}
function stringList(policy, key, fallback) {
  const configured = policy[key];
  if (configured === undefined) return fallback;
  if (!Array.isArray(configured) || !configured.length || configured.some(v => typeof v !== "string" || !v.trim())) {
    throw new Error(`music_scoring_policy.json ${key} must be a non-empty array of non-empty strings`);
  }
  return configured;
}

export function validateMusicPlan(plan, root = ROOT) {
  const policy = readJson(path.join(root, "build", "config", "music_scoring_policy.json"));
  const limits = numericLimits(policy);
  const narrationDensities = stringList(policy, "allowedNarrationDensity", DEFAULT_NARRATION_DENSITY);
  let silenceReasonRe;
  try { silenceReasonRe = new RegExp(policy.silenceReasonPattern || DEFAULT_SILENCE_REASON, "i"); }
  catch (error) { throw new Error(`music_scoring_policy.json silenceReasonPattern is not a valid regular expression (${error.message})`); }
  // Per-mode required fields, data-driven. sunoRequiredFields is the legacy single-mode form and is
  // still honoured as the "suno-generated" entry.
  const modeFields = {...(policy.modeRequiredFields || {})};
  if (policy.sunoRequiredFields && !modeFields["suno-generated"]) modeFields["suno-generated"] = policy.sunoRequiredFields;
  // FAIL CLOSED: a mode the policy ALLOWS but for which nothing here knows any field contract would
  // otherwise pass with only the generic checks -- i.e. adding a mode to allowedCueModes would
  // silently create an unvalidated lane. Modes with built-in semantic checks below are exempt.
  const MODES_WITH_BUILTIN_CHECKS = new Set(["suno-generated", "owned-library", "silence"]);
  const errors = [];
  for (const mode of policy.allowedCueModes || []) {
    if (!MODES_WITH_BUILTIN_CHECKS.has(mode) && !Array.isArray(modeFields[mode])) {
      errors.push(`policy allows cue mode "${mode}" but declares no modeRequiredFields["${mode}"] -- a mode with no field contract cannot be validated`);
    }
  }
  if (!/^EP\d{3}$/.test(String(plan.episode || ""))) errors.push("episode must match EP###");
  for (const skill of ["media-use", "premium-video-production"]) if (!(plan.skillsInvoked || []).includes(skill)) errors.push(`skillsInvoked missing ${skill}`);
  if (String(plan.motifBible?.primaryMotif || "").length < 24) errors.push("motifBible.primaryMotif is too thin");
  if (!Array.isArray(plan.motifBible?.palette) || plan.motifBible.palette.length < 2) errors.push("motifBible.palette requires at least two compatible elements");
  if (!Array.isArray(plan.cues) || !plan.cues.length) errors.push("cues[] is empty");

  // P2f fix (2026-07-27): production/SCENES.json was an orphaned scenes[]-schema subsystem that
  // nothing ever produced -- this cross-check was permanently a silent no-op (storyboardBeatIds
  // was always null), giving false confidence that cue beatIds were being verified against the
  // real storyboard when they never were. Removed rather than left as dead, always-passing code;
  // no real coverage is lost since the check never actually ran.
  const ids = new Set();
  let priorEnd = null;
  for (const [index, cue] of (plan.cues || []).entries()) {
    const label = cue.id || `cue ${index}`;
    if (!cue.id || ids.has(cue.id)) errors.push(`${label}: id is missing or duplicated`);
    ids.add(cue.id);
    if (!policy.allowedCueModes.includes(cue.mode)) errors.push(`${label}: mode must be ${policy.allowedCueModes.join(", ")}`);
    for (const field of policy.requiredCueFields) if (cue[field] === undefined || cue[field] === null || cue[field] === "") errors.push(`${label}: missing ${field}`);
    if (!Array.isArray(cue.beatIds) || !cue.beatIds.length) errors.push(`${label}: beatIds[] is empty`);
    if (typeof cue.chapterId !== "string" || !cue.chapterId.trim()) errors.push(`${label}: chapterId is required for chapter-turn scoring`);
    if (typeof cue.chapterTurn !== "boolean") errors.push(`${label}: chapterTurn must be an explicit boolean`);
    if (typeof cue.heroMoment !== "boolean") errors.push(`${label}: heroMoment must be an explicit boolean`);
    if (cue.heroMoment === true && Number.isFinite(cue.intensity?.start) && Number.isFinite(cue.intensity?.peak) && Number.isFinite(cue.intensity?.end) && cue.intensity.peak <= Math.max(cue.intensity.start, cue.intensity.end)) errors.push(`${label}: a heroMoment must have an earned intensity peak above its start and end`);
    if (!Number.isFinite(cue.startSec) || !Number.isFinite(cue.endSec) || cue.startSec < 0 || cue.endSec <= cue.startSec) errors.push(`${label}: invalid startSec/endSec`);
    if (priorEnd !== null && Math.abs(cue.startSec - priorEnd) > 0.05) errors.push(`${label}: timeline has an unplanned gap/overlap after ${priorEnd}s; represent silence as an explicit cue`);
    priorEnd = cue.endSec;
    if (String(cue.narrativeFunction || "").length < 24 || String(cue.reason || "").length < 30) errors.push(`${label}: narrativeFunction/reason is too thin`);
    if (!narrationDensities.includes(cue.narrationDensity)) errors.push(`${label}: narrationDensity must be ${narrationDensities.join(", ")}`);
    for (const key of ["start", "peak", "end"]) if (!Number.isFinite(cue.intensity?.[key]) || cue.intensity[key] < 0 || cue.intensity[key] > 10) errors.push(`${label}: intensity.${key} must be 0-10`);
    // Per-mode required fields for EVERY mode the policy declares, not just suno.
    for (const field of modeFields[cue.mode] || []) if (cue[field] === undefined || cue[field] === null || cue[field] === "") errors.push(`${label}: ${cue.mode} cue missing ${field}`);
    if (cue.mode === "suno-generated") {
      const bpm = cue.tempoBpm || {};
      if (![bpm.min, bpm.target, bpm.max].every(Number.isFinite) || bpm.min > bpm.target || bpm.target > bpm.max || bpm.min < limits.tempoBpmMin || bpm.max > limits.tempoBpmMax) errors.push(`${label}: tempoBpm requires sensible min <= target <= max within ${limits.tempoBpmMin}-${limits.tempoBpmMax}`);
      if (!Array.isArray(cue.instrumentation) || cue.instrumentation.length < 2) errors.push(`${label}: instrumentation needs at least two elements`);
      if (!Array.isArray(cue.avoid) || !cue.avoid.some(value => /vocal|lyric/i.test(value))) errors.push(`${label}: avoid[] must explicitly prohibit vocals/lyrics`);
      if (cue.makeInstrumental === false) errors.push(`${label}: vocals are prohibited`);
    }
    if (cue.preRevealDropoutSec !== undefined && (!Number.isFinite(Number(cue.preRevealDropoutSec)) || Number(cue.preRevealDropoutSec) < 0.5 || Number(cue.preRevealDropoutSec) > 1.5)) errors.push(`${label}: preRevealDropoutSec must be 0.5-1.5 seconds`);
    if (cue.revealAtSec !== undefined && (!Number.isFinite(Number(cue.revealAtSec)) || Number(cue.revealAtSec) < cue.startSec || Number(cue.revealAtSec) > cue.endSec)) errors.push(`${label}: revealAtSec must be inside the cue`);
    if (cue.mode === "owned-library") {
      if (!cue.file || !fs.existsSync(path.resolve(root, cue.file))) errors.push(`${label}: owned-library file is missing`);
      if (String(cue.rightsEvidence || "").length < 12) errors.push(`${label}: owned-library rightsEvidence is missing`);
    }
    if (cue.mode === "silence" && !silenceReasonRe.test(String(cue.reason || ""))) errors.push(`${label}: silence cue reason must explain the intentional absence of score`);
    const mix = {...policy.mixDefaults, ...(cue.mix || {})};
    if (!Number.isFinite(mix.integratedLufs) || mix.integratedLufs > limits.integratedLufsMax || mix.integratedLufs < limits.integratedLufsMin) errors.push(`${label}: integratedLufs must be between ${limits.integratedLufsMin} and ${limits.integratedLufsMax} to leave narration headroom`);
    if (!Number.isFinite(mix.narrationDuckingDb) || mix.narrationDuckingDb > limits.narrationDuckingDbMax || mix.narrationDuckingDb < limits.narrationDuckingDbMin) errors.push(`${label}: narrationDuckingDb must be between ${limits.narrationDuckingDbMin} and ${limits.narrationDuckingDbMax}`);
  }
  if (Array.isArray(plan.cues) && plan.cues.length && plan.cues[0].chapterTurn !== true) errors.push("the first cue must key the score to its opening chapter turn");
  for (let index = 1; index < (plan.cues || []).length; index += 1) {
    const cue = plan.cues[index], prior = plan.cues[index - 1];
    if (cue.chapterId && prior.chapterId && cue.chapterId !== prior.chapterId && cue.chapterTurn !== true) errors.push(`${cue.id || `cue ${index}`}: chapterId changes without chapterTurn=true`);
  }
  if (errors.length) throw new Error(`MUSIC PLAN FAIL:\n- ${errors.join("\n- ")}`);
  return {cues: plan.cues.length, generated: plan.cues.filter(cue => cue.mode === "suno-generated").length, scoreFields: SCORE_FIELDS};
}

export function readAndValidateMusicPlan(planPath, root = ROOT) {
  const file = path.resolve(root, planPath || "");
  if (!planPath || !fs.existsSync(file)) throw new Error(`music plan missing: ${planPath || "(none)"}`);
  return validateMusicPlan(readJson(file), root);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("validate_music_plan.mjs");
  const planArg = process.argv[2];
  if (!planArg || !fs.existsSync(path.resolve(ROOT, planArg))) throw new Error("Usage: npm run music:validate -- build/music_plan.json");
  const result = readAndValidateMusicPlan(planArg, ROOT);
  console.log(`MUSIC PLAN PASS: ${result.cues} cues (${result.generated} Suno), complete timing and adaptive score contracts verified.`);
}
