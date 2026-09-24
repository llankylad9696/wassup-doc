// WHAT A FROZEN MEDIA SELECTION IS AN ANSWER TO (2026-08-08).
//
// A golden is only worth freezing if it can say precisely which question it answered, so that a
// changed question invalidates it and an unchanged one replays for free. This module defines those
// questions -- and deliberately defines TWO of them, because the pipeline asks two.
//
// SEMANTIC REVIEW asks a model: does this media satisfy this beat? Its inputs are the media bytes,
// the beat's semantic intent, the rubric, the schema the answer must fit, and which model answered.
//
// FINAL SELECTION asks a solver: given every verdict, which asset goes where? Its inputs are the
// verdicts plus the deterministic constraints -- eligibility, hard requirements, geometry, reuse.
//
// KEEPING THEM APART IS THE WHOLE POINT. A monolithic hash would throw away every paid verdict in
// the batch because MIN_REUSE_GAP changed, and would silently keep serving verdicts after the rubric
// changed. The concrete case this repo already hit: minWidth is a hard requirement the SELECTOR
// enforces and the reviewer never sees, so raising it must invalidate the assignment while leaving
// every semantic verdict perfectly reusable.
//
// VERSIONED BY BEHAVIOUR, NOT BY TIME -- the convention lib/relevance_derivation.mjs established. A
// policy fingerprint is computed from the rules actually in force, so editing a comment invalidates
// nothing and changing a threshold invalidates exactly what depends on it. A hand-maintained version
// constant is forgotten precisely once, and then the golden is quietly lying.
import { hashJson } from "./batch_hash.mjs";
import {
  REVIEW_FLOORS, MAX_ASSET_REUSE, MIN_REUSE_GAP,
  DEFAULT_IMAGE_MIN_WIDTH, LOGO_IMAGE_MIN_WIDTH, LOGO_PROVIDERS,
} from "./review.mjs";
import {
  INITIAL_REVIEW_BUDGET_PER_BEAT, MAX_EXPANSION_ROUNDS, MAX_REVIEWED_PER_BEAT, MAX_NEW_JUDGMENTS,
} from "./review_frontier.mjs";

const short = (value) => hashJson(value).slice(0, 24);

/**
 * Where a frozen golden lives -- deliberately NOT under assets/history/_review.
 *
 * That directory is gitignored, and reset_episode.mjs deletes every _review* staging directory
 * under the media roots on purpose, so one episode's attestation can never satisfy the next
 * episode's gates. Both properties are correct and must stay. They also make it precisely the wrong
 * home for a golden, which exists to outlive the run that produced it: freezing one there would
 * destroy it at the moment the episode was accepted, and it would never reach review in git.
 *
 * build/ is outside the reset's media roots -- the same reason build/media_library survives -- and
 * the filename carries the episode so one episode's golden can never be read as another's.
 */
export function goldenFileFor(root, episode) {
  const id = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(id)) throw new Error(`goldenFileFor: refusing to resolve a golden path for unusable episode identity "${episode}"`);
  return `${root}/build/goldens/${id}_selection_golden.json`.replaceAll("\\", "/");
}

/** What the reviewer is held to: the acceptance floors and the tiering rule they belong to. */
export function reviewFloorPolicyVersion() {
  return short({ schema: 1, floors: REVIEW_FLOORS });
}

/** What can be refused without asking a model at all. */
export function eligibilityPolicyVersion() {
  return short({
    schema: 1,
    defaultImageMinWidth: DEFAULT_IMAGE_MIN_WIDTH,
    logoImageMinWidth: LOGO_IMAGE_MIN_WIDTH,
    logoProviders: [...LOGO_PROVIDERS].sort(),
  });
}

/** How much review the run is allowed to buy, and where it may spend it. */
export function frontierPolicyVersion({ initialReviewBudgetBySection = null } = {}) {
  const budgets = initialReviewBudgetBySection && typeof initialReviewBudgetBySection === "object"
    ? Object.fromEntries(Object.entries(initialReviewBudgetBySection).sort(([a], [b]) => a.localeCompare(b)).map(([section, value]) => [section, Number(value)]))
    : null;
  return short({
    schema: 1,
    ...(budgets ? { initialReviewBudgetBySection: budgets } : { initialReviewBudgetPerBeat: INITIAL_REVIEW_BUDGET_PER_BEAT }),
    maxExpansionRounds: MAX_EXPANSION_ROUNDS,
    maxReviewedPerBeat: MAX_REVIEWED_PER_BEAT,
    maxNewJudgmentsPerRun: MAX_NEW_JUDGMENTS,
  });
}

/** The constraints the global assignment must satisfy. */
export function selectionPolicyVersion() {
  return short({ schema: 1, maxAssetReuse: MAX_ASSET_REUSE, minReuseGap: MIN_REUSE_GAP });
}

/**
 * Identity of ONE semantic verdict: everything the reviewer actually saw and was actually held to.
 *
 * actionRequirement is bound only when the beat genuinely carries one, matching how the reviewer
 * consumes it -- binding an absent decision as null would make every contextual beat's identity
 * depend on a field that never reached the model.
 *
 * minWidth is deliberately absent. The reviewer is never shown it and never reasons about it, so a
 * changed resolution floor must not throw away a verdict that remains exactly as true as it was.
 */
export function semanticReviewInputHash({ record = {}, candidate = {}, reviewer = {} } = {}) {
  const action = record.actionRequirement?.mode;
  return hashJson({
    schema: 1,
    // The bytes that were judged -- not the path they happened to sit at, and not the id, which a
    // corpus swap can keep stable while the media underneath it changes completely.
    mediaContentSha256: candidate.contentSha256 ?? candidate.artifactSha256 ?? null,
    mediaType: candidate.mediaType ?? record.mediaType ?? null,
    // Which slice was actually put in front of the model, where a segment rather than the whole
    // asset was reviewed. Absent for stills, and absent means absent rather than zero.
    segment: candidate.segment ?? null,
    // The question.
    visualIntent: record.visualIntent ?? null,
    intendedUse: record.intendedUse ?? null,
    narrativeContext: record.narrativeContext ?? null,
    mustShow: record.mustShow ?? [],
    mustAvoid: record.mustAvoid ?? [],
    ...(action === undefined ? {} : { actionRequirement: action }),
    // How the question was posed and how the answer had to be shaped.
    rubricSha256: reviewer.rubricSha256 ?? null,
    reviewSchemaVersion: reviewer.reviewSchemaVersion ?? null,
    floorPolicy: reviewFloorPolicyVersion(),
    // Who answered. A different model is a different judgement, however similar the prose.
    reviewerModel: reviewer.model ?? null,
    reviewerProvider: reviewer.provider ?? null,
  });
}

/**
 * Identity of the WHOLE assignment: the verdicts it drew on, plus every deterministic input that
 * decides where they may land. Episode is bound too -- one episode's assignment must never validate
 * another's, however alike the plans.
 */
export function finalSelectionInputHash({ episode = null, beats = [], initialReviewBudgetBySection = null } = {}) {
  return hashJson({
    schema: 1,
    episode: episode ? String(episode).toUpperCase() : null,
    eligibilityPolicy: eligibilityPolicyVersion(),
    frontierPolicy: frontierPolicyVersion({ initialReviewBudgetBySection }),
    selectionPolicy: selectionPolicyVersion(),
    floorPolicy: reviewFloorPolicyVersion(),
    // Sorted so the assignment's identity does not depend on the order beats happened to be walked.
    beats: [...beats]
      .map((beat) => ({
        name: beat.name,
        // The verdict identities this assignment consumed -- not the scores, which are already
        // inside those identities, and not the prose.
        semanticVerdicts: [...(beat.semanticVerdicts || [])].sort(),
        selectedContentSha256: beat.selectedContentSha256 ?? null,
        reviewTier: beat.reviewTier ?? "strict",
        // The hard requirements and the measurements they were applied to. Both halves matter: the
        // floor is meaningless without the geometry it judged, and a re-measured asset can cross a
        // floor that never moved.
        minWidth: beat.minWidth ?? null,
        mediaType: beat.mediaType ?? null,
        geometry: {
          width: beat.width ?? null,
          height: beat.height ?? null,
          duration: beat.duration ?? null,
        },
        allocationSec: beat.allocationSec ?? null,
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  });
}
