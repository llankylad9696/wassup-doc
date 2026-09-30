// DESIGNED SCENE ROUTER (2026-08-06). Chooses WHICH designed scene a beat renders as, from
// build/config/designed_scene_kinds.json, using only data the caller has actually bound.
//
// Why this exists: 'designed-takeover' was one hardcoded template in gen.mjs
// (emitDesignedCardSegment) and the first full episode sent 31 of 193 beats through it -- 16% of runtime as the same
// gradient headline card, every one of them carrying the same "two widened searches failed"
// rationale. The template was the sourcing ladder's dump bucket. This module turns "designed scene"
// into a real decision with a real input.
//
// DESIGN BOUNDARY (deliberate): this module does NO file IO for episode data. The caller extracts
// bindings from data.mjs / sources.json / entity_manifest / the geocode cache and passes them in.
// Two reasons: the router stays pure and unit-testable, and a schema change in any episode-shaped
// file cannot silently alter routing. The only file this module reads is its own policy config.
//
// DETERMINISM: selection must be stable across reruns or snapshot_regression.mjs will flap. Scores
// are computed from bound data only (no clocks, no randomness) and ties break by declaration order
// in the config. Same beat + same bindings + same history => same kind, always.
//
// FAIL CLOSED, in both directions:
//   - a kind whose `requires` are not fully satisfied by real bound data is NOT eligible; the router
//     never coerces, defaults, or invents a value to make a kind fit.
//   - an unreadable or self-inconsistent config THROWS. It does not fall back to the text card --
//     silently degrading to the old behaviour is precisely the failure this module replaces.
import fs from "node:fs";
import path from "node:path";

const CONFIG_REL = path.join("build", "config", "designed_scene_kinds.json");

/**
 * Load and structurally validate the scene-kind policy.
 * Validation is not optional politeness: a profileWeights block naming a kind that does not exist
 * (or a kind naming a renderer that does not exist) is a config typo that would otherwise surface as
 * "this kind is never chosen", i.e. as a silent quality regression rather than an error. Caught one
 * of exactly these ("relational", a CLASS name, in the true_crime weights) the first time this ran.
 * @param {string} root repository root
 */
export function loadSceneKinds(root) {
  const file = path.join(root, CONFIG_REL);
  if (!fs.existsSync(file)) throw new Error(`scene-kind policy missing: ${CONFIG_REL}`);
  let config;
  try { config = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`scene-kind policy ${CONFIG_REL} is not valid JSON: ${error.message}`); }
  if (config.schemaVersion !== 1) throw new Error(`scene-kind policy must be schemaVersion 1, got ${JSON.stringify(config.schemaVersion)}`);
  if (!Array.isArray(config.kinds) || !config.kinds.length) throw new Error("scene-kind policy declares no kinds[]");

  const ids = config.kinds.map((k) => k.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) throw new Error(`scene-kind policy has duplicate kind id(s): ${[...new Set(dupes)].join(", ")}`);

  for (const kind of config.kinds) {
    if (!kind.id || typeof kind.id !== "string") throw new Error("scene-kind policy has a kind with no id");
    if (!config.renderers?.[kind.renderer]) throw new Error(`kind ${kind.id} names unknown renderer ${JSON.stringify(kind.renderer)}`);
    const range = kind.durationSec;
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] > range[1]) {
      throw new Error(`kind ${kind.id} needs durationSec [min,max] with min <= max; got ${JSON.stringify(range)}`);
    }
    // NARRATIVE ROLES ARE MANDATORY (2026-08-07, Phase 2.5). roleMatches() reads
    // `kind.narrativeRoles || []`, and an empty role list matches no beat -- so a kind declared
    // without one is never selectable, for every beat, forever. That is exactly the "surfaces as
    // 'this kind is never chosen', i.e. as a silent quality regression rather than an error" failure
    // this function's own header says it exists to prevent; it just did not check for it. All 16
    // live kinds already declare roles, so this closes the hole rather than fixing a break.
    if (!Array.isArray(kind.narrativeRoles) || !kind.narrativeRoles.length
        || !kind.narrativeRoles.every((role) => typeof role === "string" && role.trim())) {
      throw new Error(`kind ${kind.id} needs a non-empty narrativeRoles[] of strings (use ["*"] to match any beat) -- a kind with no roles can never be chosen`);
    }
    if (kind.maxPerEpisode !== undefined && (!Number.isInteger(kind.maxPerEpisode) || kind.maxPerEpisode < 1)) {
      throw new Error(`kind ${kind.id} has maxPerEpisode ${JSON.stringify(kind.maxPerEpisode)}; omit it for uncapped, or give a positive integer -- 0 would declare a kind that may never be used`);
    }
    if (kind.requires !== undefined && (typeof kind.requires !== "object" || Array.isArray(kind.requires))) {
      throw new Error(`kind ${kind.id} has a non-object requires{}; dataCompleteness would read it as "no requirements" and treat the kind as fully bound`);
    }
  }
  const routing = config.routing || {};
  if (routing.minDataCompleteness !== undefined
      && (!Number.isFinite(routing.minDataCompleteness) || routing.minDataCompleteness < 0 || routing.minDataCompleteness > 1)) {
    throw new Error(`routing.minDataCompleteness must be a fraction between 0 and 1, got ${JSON.stringify(routing.minDataCompleteness)}`);
  }
  // Guards a genuine JavaScript trap in varietyBonus: history.slice(-0) is slice(0), i.e. the WHOLE
  // history rather than the last zero entries, so a 0 here would silently compare against every beat
  // routed so far instead of the intended tail.
  if (routing.maxConsecutiveSameKind !== undefined
      && (!Number.isInteger(routing.maxConsecutiveSameKind) || routing.maxConsecutiveSameKind < 1)) {
    throw new Error(`routing.maxConsecutiveSameKind must be an integer >= 1, got ${JSON.stringify(routing.maxConsecutiveSameKind)}`);
  }
  for (const [profile, weights] of Object.entries(config.profileWeights || {})) {
    if (profile === "_doc") continue;
    for (const [kindId, weight] of Object.entries(weights)) {
      if (!ids.includes(kindId)) throw new Error(`profileWeights.${profile} references unknown kind ${JSON.stringify(kindId)}`);
      if (!Number.isFinite(weight) || weight < 0) throw new Error(`profileWeights.${profile}.${kindId} must be a non-negative number`);
    }
  }
  const fallback = config.routing?.fallbackKind;
  if (!ids.includes(fallback)) throw new Error(`routing.fallbackKind ${JSON.stringify(fallback)} is not a declared kind`);
  return config;
}

// A requirement is met only by a value that is genuinely present and of the right shape. `null`,
// `""`, `NaN` and `[]` are all absence -- they are what an unresolved binding looks like, and
// treating any of them as satisfied is how a scene ends up rendering a blank.
function satisfies(spec, value) {
  if (spec === true) return value === true;
  if (typeof spec === "string") {
    const optional = spec.endsWith("?");
    const type = optional ? spec.slice(0, -1) : spec;
    if (value === undefined || value === null || value === "") return optional;
    if (type === "number") return Number.isFinite(value);
    if (type === "string") return typeof value === "string" && value.trim() !== "";
    if (type === "resolved") return Boolean(value);
    return true;
  }
  if (spec && typeof spec === "object") {
    if (spec.type === "array") {
      if (!Array.isArray(value)) return false;
      if (Number.isFinite(spec.minLength) && value.length < spec.minLength) return false;
      if (Number.isFinite(spec.maxLength) && value.length > spec.maxLength) return false;
      if (spec.of) return value.every((entry) => satisfies(spec.of, entry));
      return true;
    }
    if (value === undefined || value === null || typeof value !== "object") return false;
    return Object.entries(spec).every(([key, sub]) => satisfies(sub, value[key]));
  }
  return false;
}

/**
 * Fraction of a kind's requirements that the bound data satisfies. Used both as the eligibility
 * test (routing.minDataCompleteness, 1.0 by default -- partial data is not eligible) and as a score
 * input, so that if the floor is ever deliberately lowered for a channel the better-supported kind
 * still wins.
 */
export function dataCompleteness(kind, bindings) {
  const entries = Object.entries(kind.requires || {});
  if (!entries.length) return 1;
  const met = entries.filter(([key, spec]) => satisfies(spec, bindings?.[key])).length;
  return met / entries.length;
}

function roleMatches(kind, beat) {
  const roles = kind.narrativeRoles || [];
  if (roles.includes("*")) return true;
  const role = beat?.narrativeRole || beat?.media?.narrativeRole;
  return Boolean(role) && roles.includes(role);
}

/**
 * Variety pressure. Two identical scene kinds back to back read as a template, which is the exact
 * criticism of the old single-card behaviour -- so repetition is penalised rather than forbidden:
 * a genuinely better-bound kind can still win, but only on merit.
 * @param {Array<{kindId:string,startSec:number}>} history kinds already routed for this episode
 */
function varietyBonus(kindId, history, routing, startSec) {
  const prior = history.filter((h) => h.kindId === kindId);
  if (!prior.length) return 1;
  const tail = history.slice(-(routing.maxConsecutiveSameKind ?? 2));
  if (tail.length && tail.every((h) => h.kindId === kindId)) return 0;
  const nearest = prior.reduce((min, h) => Math.min(min, Math.abs((startSec ?? 0) - (h.startSec ?? 0))), Infinity);
  const minGap = routing.minSeparationSecSameKind ?? 45;
  return Number.isFinite(nearest) && nearest < minGap ? 0.35 : 0.75;
}

/** Shared deterministic variety score used by treatment-ladder selection as well as scene routing. */
export function sceneVarietyScore(kindId, history = [], routing = {}, startSec = 0) {
  return varietyBonus(kindId, Array.isArray(history) ? history : [], routing || {}, startSec);
}

/**
 * Choose the scene kind for one beat.
 *
 * @param {object}   options
 * @param {object}   options.beat      the storyboard beat (narrativeRole, timing, media)
 * @param {object}   options.bindings  structured data the CALLER resolved for this beat
 * @param {string}   options.profileId active style profile id, e.g. the episode's dominant profile
 * @param {Array}    options.history   kinds already routed, for variety pressure
 * @param {object}   options.config    result of loadSceneKinds()
 * @returns {{kindId:string, renderer:string, score:number, completeness:number, deficit:(object|null), considered:Array}}
 */
export function selectSceneKind({ beat, bindings = {}, profileId, history = [], config, noConsecutiveSameKind = false }) {
  if (!config) throw new Error("selectSceneKind requires a config from loadSceneKinds()");
  const routing = config.routing || {};
  const weights = routing.scoreWeights || {};
  const profileWeights = config.profileWeights?.[profileId] || {};
  const floor = Number.isFinite(routing.minDataCompleteness) ? routing.minDataCompleteness : 1;
  const startSec = Number(beat?.timelineStartSec ?? beat?.media?.timelineStartSec ?? 0);
  const fallbackId = routing.fallbackKind;

  const considered = [];
  let best = null;
  for (const kind of config.kinds) {
    if (kind.id === fallbackId) continue;                       // the fallback is never *chosen*, only fallen to
    const renderer = config.renderers[kind.renderer];
    const completeness = dataCompleteness(kind, bindings);
    // An unavailable renderer makes its kinds ineligible -- but the reason is recorded, so
    // "globe-orbit would have fired here if Remotion were wired" is visible rather than invisible.
    const reasons = [];
    if (noConsecutiveSameKind && history.at(-1)?.kindId === kind.id) reasons.push("variety rule forbids repeating the same scene kind on adjacent beats");
    if (!renderer.available) reasons.push(`renderer ${kind.renderer} unavailable: ${renderer.blockedBy || "not configured"}`);
    if (completeness < floor) reasons.push(`data completeness ${completeness.toFixed(2)} < ${floor}`);
    if (!roleMatches(kind, beat)) reasons.push(`narrativeRole ${JSON.stringify(beat?.narrativeRole ?? null)} not in ${JSON.stringify(kind.narrativeRoles)}`);
    // Per-episode cap. Some scenes are singular by nature and derive from episode-GLOBAL data, so
    // they are bindable on every beat and would otherwise take the whole episode: measured on the first full episode,
    // ownership-graph took 30 of 31 designed beats once rank-card was correctly gated to its announce.
    const used = history.filter((h) => h.kindId === kind.id).length;
    if (Number.isFinite(kind.maxPerEpisode) && used >= kind.maxPerEpisode) {
      reasons.push(`already used ${used}x this episode (maxPerEpisode ${kind.maxPerEpisode})`);
    }
    const profileWeight = profileWeights[kind.id] ?? 1;
    if (profileWeight === 0) reasons.push(`profile ${profileId} disables this kind`);

    if (reasons.length) { considered.push({ kindId: kind.id, eligible: false, reasons }); continue; }

    const score =
      (weights.dataCompleteness ?? 0.4) * completeness +
      (weights.profileWeight ?? 0.3) * Math.min(profileWeight / 2, 1) +
      (weights.narrativeRoleMatch ?? 0.2) * 1 +
      (weights.varietyBonus ?? 0.1) * varietyBonus(kind.id, history, routing, startSec);

    considered.push({ kindId: kind.id, eligible: true, score, completeness });
    // Strictly-greater keeps declaration order as the tie-break, which is what makes this deterministic.
    if (!best || score > best.score) best = { kindId: kind.id, renderer: kind.renderer, score, completeness };
  }

  if (best) return { ...best, deficit: null, considered };

  // Falling to the text card is a RECORDED deficit, never a neutral outcome. informational:false on
  // that kind means it also counts against the generic-filler budget, so an episode that leans on it
  // fails its own contract instead of quietly shipping gradient cards the way the first full episode did.
  const fallback = config.kinds.find((k) => k.id === fallbackId);
  return {
    kindId: fallbackId,
    renderer: fallback.renderer,
    score: 0,
    completeness: dataCompleteness(fallback, bindings),
    deficit: {
      beatId: beat?.id ?? null,
      reason: "no designed scene kind was eligible for this beat's bound data",
      nearest: considered
        .filter((c) => !c.eligible)
        .slice(0, 5)
        .map((c) => ({ kindId: c.kindId, reasons: c.reasons })),
    },
    considered,
  };
}

/**
 * Clamp a beat's duration into the chosen kind's declared range, reporting when the beat's own
 * timing cannot host the kind. Returning the conflict rather than silently stretching/squashing
 * matters: a rank-card held for 9s and a timeline crushed into 1.2s are both real defects, and the
 * storyboard -- not this module -- is the right place to resolve them.
 */
export function fitDuration(kind, durationSec) {
  const [min, max] = kind.durationSec;
  if (!Number.isFinite(durationSec)) return { durationSec: min, conflict: "beat has no finite duration" };
  if (durationSec < min) return { durationSec: min, conflict: `beat is ${durationSec.toFixed(2)}s, ${kind.id} needs >= ${min}s` };
  if (durationSec > max) return { durationSec: max, conflict: `beat is ${durationSec.toFixed(2)}s, ${kind.id} holds for at most ${max}s` };
  return { durationSec, conflict: null };
}
