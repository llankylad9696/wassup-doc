export const MUSIC_SCORE_FIELDS = ["narrativeFit", "emotionalArc", "motifContinuity", "transitionFit", "narrationCompatibility", "editability", "quality"];

const substantive = (value, minimum) => typeof value === "string" && value.trim().length >= minimum;
const validHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));

function validatedReview(candidate, review) {
  if (!review || review.candidateId !== candidate.candidateId || review.fileSha256 !== candidate.fileSha256 || !validHash(review.fileSha256))
    throw new Error(`${candidate.candidateId}: review identity or audio hash mismatch`);
  if (review.auditioned !== true || !substantive(review.observedMusic, 40) || !substantive(review.reason, 30))
    throw new Error(`${candidate.candidateId}: complete independent audition evidence required`);
  const scores = MUSIC_SCORE_FIELDS.map(field => Number(review.scorecard?.[field]));
  if (scores.some(score => !Number.isFinite(score) || score < 0 || score > 10))
    throw new Error(`${candidate.candidateId}: every music score must be 0-10`);
  if (!review.authoredBy || typeof review.authoredBy !== "object")
    throw new Error(`${candidate.candidateId}: reviewer provenance is missing`);
  return { review, average: scores.reduce((sum, score) => sum + score, 0) / scores.length };
}

export function buildComparativeMusicSelection(candidates, reviews) {
  if (!Array.isArray(candidates) || candidates.length < 2) throw new Error("comparative music review requires at least two candidates");
  if (new Set(candidates.map(row => row.candidateId)).size !== candidates.length) throw new Error("music candidate ids must be unique");
  const ranked = candidates.map(candidate => ({ candidate, ...validatedReview(candidate, reviews.find(row => row.candidateId === candidate.candidateId)) }))
    .sort((left, right) => right.average - left.average || left.candidate.candidateId.localeCompare(right.candidate.candidateId));
  if (reviews.length !== candidates.length) throw new Error("every and only current music candidate must be reviewed");
  const winner = ranked[0], rejected = ranked.slice(1).map(({ candidate, review }) => {
    const failedDimension = MUSIC_SCORE_FIELDS.reduce((lowest, field) => Number(review.scorecard[field]) < Number(review.scorecard[lowest]) ? field : lowest, MUSIC_SCORE_FIELDS[0]);
    return { candidateId: candidate.candidateId, failedDimension, note: `${review.observedMusic} ${review.reason}`.trim().slice(0, 500) };
  });
  return {
    pick: winner.candidate.candidateId,
    reviewerRole: "independent-critic",
    auditioned: true,
    observedMusic: winner.review.observedMusic,
    reason: winner.review.reason,
    scorecard: winner.review.scorecard,
    authoredBy: winner.review.authoredBy,
    candidateReviews: ranked.map(({ review }) => review).sort((a, b) => a.candidateId.localeCompare(b.candidateId)),
    rejected,
  };
}

export function validateComparativeMusicSelection(candidates, selection) {
  const errors = [];
  try {
    const rebuilt = buildComparativeMusicSelection(candidates, selection?.candidateReviews || []);
    if (selection?.pick !== rebuilt.pick) errors.push("pick is not the deterministic highest-scoring reviewed candidate");
    if (JSON.stringify(selection?.rejected || []) !== JSON.stringify(rebuilt.rejected)) errors.push("rejections do not derive from actual candidate auditions");
    if (selection?.reviewerRole !== "independent-critic" || selection?.auditioned !== true) errors.push("independent comparative audition is missing");
    for (const field of MUSIC_SCORE_FIELDS) {
      const score = Number(selection?.scorecard?.[field]);
      if (!Number.isFinite(score) || score < 8 || score > 10) errors.push(`scorecard.${field} must be 8-10`);
    }
  } catch (error) { errors.push(error.message); }
  return { ok: errors.length === 0, errors };
}
