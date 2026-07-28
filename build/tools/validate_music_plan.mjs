#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const SCORE_FIELDS = ["narrativeFit", "emotionalArc", "motifContinuity", "transitionFit", "narrationCompatibility", "editability", "quality"];

export function validateMusicPlan(plan, root = ROOT) {
  const policy = readJson(path.join(root, "build", "config", "music_scoring_policy.json"));
  const errors = [];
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
    if (!Number.isFinite(cue.startSec) || !Number.isFinite(cue.endSec) || cue.startSec < 0 || cue.endSec <= cue.startSec) errors.push(`${label}: invalid startSec/endSec`);
    if (priorEnd !== null && Math.abs(cue.startSec - priorEnd) > 0.05) errors.push(`${label}: timeline has an unplanned gap/overlap after ${priorEnd}s; represent silence as an explicit cue`);
    priorEnd = cue.endSec;
    if (String(cue.narrativeFunction || "").length < 24 || String(cue.reason || "").length < 30) errors.push(`${label}: narrativeFunction/reason is too thin`);
    if (!["low", "medium", "high"].includes(cue.narrationDensity)) errors.push(`${label}: narrationDensity must be low, medium, or high`);
    for (const key of ["start", "peak", "end"]) if (!Number.isFinite(cue.intensity?.[key]) || cue.intensity[key] < 0 || cue.intensity[key] > 10) errors.push(`${label}: intensity.${key} must be 0-10`);
    if (cue.mode === "suno-generated") {
      for (const field of policy.sunoRequiredFields) if (cue[field] === undefined || cue[field] === null || cue[field] === "") errors.push(`${label}: Suno cue missing ${field}`);
      const bpm = cue.tempoBpm || {};
      if (![bpm.min, bpm.target, bpm.max].every(Number.isFinite) || bpm.min > bpm.target || bpm.target > bpm.max || bpm.min < 30 || bpm.max > 220) errors.push(`${label}: tempoBpm requires sensible min <= target <= max`);
      if (!Array.isArray(cue.instrumentation) || cue.instrumentation.length < 2) errors.push(`${label}: instrumentation needs at least two elements`);
      if (!Array.isArray(cue.avoid) || !cue.avoid.some(value => /vocal|lyric/i.test(value))) errors.push(`${label}: avoid[] must explicitly prohibit vocals/lyrics`);
      if (cue.makeInstrumental === false) errors.push(`${label}: vocals are prohibited`);
    }
    if (cue.mode === "owned-library") {
      if (!cue.file || !fs.existsSync(path.resolve(root, cue.file))) errors.push(`${label}: owned-library file is missing`);
      if (String(cue.rightsEvidence || "").length < 12) errors.push(`${label}: owned-library rightsEvidence is missing`);
    }
    if (cue.mode === "silence" && !String(cue.reason || "").match(/silence|breath|pause|impact|absence/i)) errors.push(`${label}: silence cue reason must explain the intentional absence of score`);
    const mix = {...policy.mixDefaults, ...(cue.mix || {})};
    if (!Number.isFinite(mix.integratedLufs) || mix.integratedLufs > -18 || mix.integratedLufs < -35) errors.push(`${label}: integratedLufs must leave documentary narration headroom`);
    if (!Number.isFinite(mix.narrationDuckingDb) || mix.narrationDuckingDb > -4 || mix.narrationDuckingDb < -18) errors.push(`${label}: narrationDuckingDb must be between -18 and -4`);
  }
  if (errors.length) throw new Error(`MUSIC PLAN FAIL:\n- ${errors.join("\n- ")}`);
  return {cues: plan.cues.length, generated: plan.cues.filter(cue => cue.mode === "suno-generated").length, scoreFields: SCORE_FIELDS};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("validate_music_plan.mjs");
  const planArg = process.argv[2];
  if (!planArg || !fs.existsSync(path.resolve(ROOT, planArg))) throw new Error("Usage: npm run music:validate -- build/music_plan.json");
  const result = validateMusicPlan(readJson(path.resolve(ROOT, planArg)), ROOT);
  console.log(`MUSIC PLAN PASS: ${result.cues} cues (${result.generated} Suno), complete timing and adaptive score contracts verified.`);
}
