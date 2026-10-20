// Per-episode call ceilings for authoring tasks (2026-10-20). creativeAuthor.maxCallsPerEpisode is reserved for allowlisted
// creative-author routes (Opus; validateCreativeAuthorPolicy, ceiling <= 100). Review, extraction and classification tasks on other
// providers (Gemini) live in SUPERVISOR_POLICY.authoringReviewCalls.maxCallsPerEpisode; putting them under creativeAuthor made the
// whole supervisor policy invalid at start-up (W690h/W690n regression).
import {isCreativeAuthorRouteAllowed} from "./llm_client.mjs";

export const AUTHORING_REVIEW_CEILING_MAX = 1000;

export function validateAuthoringReviewCalls(policy = {}, routing = {}) {
  const section = policy.authoringReviewCalls;
  if (section === undefined) return;
  const ceilings = section?.maxCallsPerEpisode;
  if (!ceilings || typeof ceilings !== "object" || Array.isArray(ceilings)) throw new Error("SUPERVISOR_POLICY authoringReviewCalls.maxCallsPerEpisode must be an object");
  const creative = policy.creativeAuthor?.maxCallsPerEpisode || {};
  for (const [task, ceiling] of Object.entries(ceilings)) {
    if (!/^[a-z0-9-]+$/.test(task) || !Number.isInteger(ceiling) || ceiling < 1 || ceiling > AUTHORING_REVIEW_CEILING_MAX) throw new Error(`authoringReviewCalls has an invalid call ceiling for ${task}`);
    const route = routing.tasks?.[task];
    if (!route) throw new Error(`authoringReviewCalls task ${task} has no llm_routing.json route`);
    if (isCreativeAuthorRouteAllowed(routing, route)) throw new Error(`authoringReviewCalls task ${task} is a creative-author route; list it under creativeAuthor`);
    if (Object.hasOwn(creative, task)) throw new Error(`task ${task} has a ceiling in both creativeAuthor and authoringReviewCalls`);
  }
}

/** The single reader for an authoring task's per-episode ceiling; null when the task has none. */
export function authoringCallCeiling(policy = {}, task) {
  const value = policy.creativeAuthor?.maxCallsPerEpisode?.[task] ?? policy.authoringReviewCalls?.maxCallsPerEpisode?.[task];
  return Number.isInteger(value) && value >= 1 ? value : null;
}
