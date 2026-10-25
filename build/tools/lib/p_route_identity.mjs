import fs from "node:fs";
import path from "node:path";
import {canonicalizeForHash, sha256Hex} from "./stage_input_fingerprint.mjs";

// P-stage consumers are explicit. Historical/non-P routes have no P-stage consumer,
// so their changes remain a conservative P00 freeze until one is declared.
export const P_ROUTE_TASK_STAGES = Object.freeze({
  "p01-context-extract":"P01", "p01-context-adjudicate":"P01", "p03-visual-plan":"P03",
  "p05-relevance":"P05", "p05-gemini-judge":"P05", "p05-gemini-tiebreak":"P05", "p05-asset-log":"P05", "p05-placement":"P05", "p06-relevance":"P06",
  "p07-overlay-resolution":"P07", "p07-independent-review":"P07", "p07-base-allocation":"P07",
  "p08-independent-review":"P08", "p08-gap-resolution":"P08",
  "p09-audio-selection":"P09", "p09-independent-review":"P09",
  "p12-independent-review":"P12", "p12-creative-acceptance":"P12", "gemini-actual-media-observer":"P12", "gemini-watchthrough-image-observer":"P12", "gemini-media-escalator":"P09",
  "gemini-p-audio-observer":"P09", "gemini-p-audio-reviewer":"P09",
  "media-triage-metadata":"P00", "media-triage-visual":"P00", "media-review":"P00",
  "media-review-structured":"P00", "media-review-strong":"P00", "semantic-frame-review":"P00", "semantic-frame-review-tiebreak":"P00", "p12-media-tiebreak-image":"P12", "p06-subject-grounding":"P06", "p06-subject-grounding-check":"P06",
  "snapshot-smoke-review":"P00", "generated-image-review":"P00", "temporal-frame-verdict-review":"P00",
  "narration-review":"P00", "music-review":"P00", "sfx-review":"P00", "owned-library-review":"P00",
  "script-brief":"P00","script-package-brief":"P00", "script-hook-variants":"P00", "script-hook-tournament":"P00",
  "script-draft":"P00", "script-revise":"P00", "script-outline":"P00", "script-independent-review":"P00", "script-pairwise-review":"P00", "script-anchors":"P00",
  "research-queries":"P00", "topic-candidates":"P00", "research-extract":"P00", "benchmark-shot-classify":"P00", "storyboard-revision-draft":"P00",
  "creative-storyboard-intent-draft":"P00", "creative-media-plan-intent-draft":"P00",
  "creative-music-plan-draft":"P00", "creative-sfx-plan-draft":"P00", "creative-final-qa-verdict":"P00",
  "storyboard-review-draft":"P00", "youtube-metadata-draft":"P00", "doc-consolidation-draft":"P00",
  "script-critique":"P00", "image-prompt-draft":"P00"
});
export const ROUTE_PREFIX = "build/config/llm_routing.json#";
export function pRouteTaskStage(task) {
  return Object.hasOwn(P_ROUTE_TASK_STAGES, task) ? P_ROUTE_TASK_STAGES[task] : null;
}
export function pRouteInputHashes(routing) {
  if (!routing || typeof routing !== "object" || Array.isArray(routing) ||
      !routing.tasks || typeof routing.tasks !== "object" || Array.isArray(routing.tasks)) throw new Error("routing tasks are malformed");
  const hashes = {}, topLevel = {...routing}; delete topLevel.tasks;
  hashes[`${ROUTE_PREFIX}top-level`] = sha256Hex(canonicalizeForHash(topLevel));
  for (const [task, row] of Object.entries(routing.tasks)) {
    if (!/^[a-z0-9-]+$/.test(task) || !row || typeof row !== "object" || Array.isArray(row)) throw new Error(`routing task is malformed: ${task}`);
    // Unknown rows fail closed at P00; they are never silently dropped.
    hashes[`${ROUTE_PREFIX}task/${task}`] = sha256Hex(canonicalizeForHash(row));
  }
  return hashes;
}
export function pPolicyIdentityHash(policy) {
  const projected = structuredClone(policy);
  for (const name of ["editorialModelOptions", "productionLunaTransport", "actualMediaReview"]) {
    if (!projected[name]) continue;
    delete projected[name].taskSpecs;
    delete projected[name].taskSpec;
    delete projected[name].policyHash; // Derived from the task specs above.
  }
  return sha256Hex(canonicalizeForHash(projected));
}

// Every reader of run-config/checkpoint inputHashes shares these (2026-10-16: the RunConfigV1 schema, the work-unit checkpoint key
// check and P00 readiness each treated a projection key as a file path and failed every live P00 refreeze).
export const INPUT_HASH_KEY_PATTERN = /^(?:[A-Za-z0-9][A-Za-z0-9._/-]*|build\/config\/llm_routing\.json#(?:top-level|task\/[a-z0-9-]+))$/;
export const isRouteProjectionKey = key => typeof key === "string" && key.startsWith(ROUTE_PREFIX);
/** Current hash of one route projection key in this checkout (null when the routing file or the task is absent). */
export function currentRouteProjectionHash(root, key) {
  try { return pRouteInputHashes(JSON.parse(fs.readFileSync(path.join(root, "build/config/llm_routing.json"), "utf8")))[key] ?? null; }
  catch { return null; }
}
