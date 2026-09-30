import { EvidenceError, secToMs } from "../evidence_context.mjs";

const LOCK = "build/storyboard_cycle_lock.json";
const FINAL = "build/storyboard/final.json";

const LINEAGE_FIELDS = ["motionTreatment", "topicPoolMatch", "generatedResidual", "catalogItem", "catalogBindings", "sourceType", "sourceCandidateId"];

function treatmentLineage(item) {
  return Object.fromEntries(LINEAGE_FIELDS
    .filter((field) => item[field] !== undefined && item[field] !== null)
    .map((field) => [field, structuredClone(item[field])]));
}

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S21`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function scene(beat, file) {
  if (!beat || typeof beat !== "object") throw new EvidenceError("evidence_malformed", [`${file} contains a non-object beat`]);
  if (typeof beat.id !== "string" || !beat.id.trim()) throw new EvidenceError("evidence_malformed", [`${file} beat id is required`]);
  if (!Number.isFinite(Number(beat.timelineStartSec)) || !Number.isFinite(Number(beat.timelineEndSec)) || Number(beat.timelineEndSec) <= Number(beat.timelineStartSec)) throw new EvidenceError("evidence_malformed", [`${file} beat ${beat.id} has an invalid timeline`]);
  if (beat.segments !== undefined && !Array.isArray(beat.segments)) throw new EvidenceError("evidence_malformed", [`${file} beat ${beat.id}.segments must be an array`]);
  const media = [beat.media, ...(beat.segments ?? []).map((segment) => segment?.media)].filter(Boolean);
  const treatmentRows = media.filter(item => item && typeof item === "object").map(item => ({
    allocationId: item.allocationId ?? null,
    treatmentId: item.treatmentId ?? null,
    treatmentParams: structuredClone(item.treatmentParams || {}),
    assetClass: item.assetClass ?? item.mediaType ?? null,
    rightsPolicyId: item.rightsPolicyId ?? null,
    qaProfileId: item.qaProfileId ?? null,
    treatmentRationale: item.treatmentRationale ?? item.rationale ?? null,
    ...(item.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(item.treatmentLadder) } : {}),
    ...treatmentLineage(item),
  }));
  const first = treatmentRows[0] || {};
  return { sceneId: beat.id, startMs: secToMs(beat.timelineStartSec), endMs: secToMs(beat.timelineEndSec), allocationIds: media.map((item) => item.allocationId).filter((id) => typeof id === "string" && id.trim()), transition: beat.transition, visualIntent: beat.visual_intent ?? beat.visualIntent, text: beat.cue, treatmentId: first.treatmentId ?? null, treatmentParams: first.treatmentParams || {}, assetClass: first.assetClass ?? null, rightsPolicyId: first.rightsPolicyId ?? null, qaProfileId: first.qaProfileId ?? null, treatmentRationale: first.treatmentRationale ?? null, ...(first.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(first.treatmentLadder) } : {}), ...treatmentLineage(first), treatments: treatmentRows };
}

export function mapInput(ctx) {
  const census = prior(ctx, "S18");
  const music = prior(ctx, "S19");
  const sfx = prior(ctx, "S20");
  const lock = ctx.readJson(LOCK);
  const final = ctx.readJson(FINAL);
  ctx.requireEpisode(lock.episode, LOCK);
  ctx.requireEpisode(final.episode, FINAL);
  if (!Array.isArray(lock.revisions) || !lock.revisions.length || !Array.isArray(lock.reviews) || !lock.reviews.length) throw new EvidenceError("evidence_malformed", [`${LOCK} must contain non-empty revisions[] and reviews[]`]);
  if (!Array.isArray(final.beats) || !final.beats.length) throw new EvidenceError("evidence_malformed", [`${FINAL} beats must be a non-empty array`]);
  const reviews = new Map();
  for (const binding of lock.reviews) {
    if (typeof binding.file !== "string" || !binding.file.trim()) throw new EvidenceError("evidence_malformed", [`${LOCK} review binding file is required`]);
    const review = ctx.readJson(binding.file.replaceAll("\\", "/"));
    if (review.episode !== ctx.episode) throw new EvidenceError("evidence_episode_mismatch", [`${binding.file} is bound to ${review.episode ?? "no episode"}, expected ${ctx.episode}`]);
    if (binding.reviewHash && review.reviewHash && binding.reviewHash !== review.reviewHash) throw new EvidenceError("evidence_inconsistent", [`${binding.file} reviewHash does not match ${LOCK}`]);
    reviews.set(review.revisionHash, review);
  }
  const revisions = [];
  for (const binding of lock.revisions) {
    if (typeof binding.file !== "string" || !binding.file.trim()) throw new EvidenceError("evidence_malformed", [`${LOCK} revision binding file is required`]);
    const file = binding.file.replaceAll("\\", "/");
    const revision = ctx.readJson(file);
    ctx.requireEpisode(revision.episode, file);
    if (!revision.storyboard || !Array.isArray(revision.storyboard.beats)) throw new EvidenceError("evidence_malformed", [`${file} storyboard.beats must be an array`]);
    const review = reviews.get(revision.revisionHash);
    if (!review) throw new EvidenceError("evidence_inconsistent", [`${file} has no independent review in ${LOCK}`]);
    if (!Array.isArray(review.findings)) throw new EvidenceError("evidence_malformed", [`${binding.file} findings must be an array`]);
    const reviewerId = review.reviewerRunId ?? review.reviewerAgent;
    const producerId = revision.authorRunId ?? revision.authorAgent;
    if (typeof producerId !== "string" || !producerId.trim() || typeof reviewerId !== "string" || !reviewerId.trim()) throw new EvidenceError("evidence_malformed", [`${file} and its review must carry producer/reviewer identities`]);
    revisions.push({ revisionId: revision.revisionHash ?? binding.revisionHash, scenes: revision.storyboard.beats.map((beat) => scene(beat, file)), review: { reviewerId, clean: review.verdict === "pass" && (review.findings ?? []).length === 0, findings: review.findings ?? [] }, producerId });
  }
  const last = revisions.at(-1);
  const finalIds = final.beats.map((beat) => beat.id);
  const lastIds = last.scenes.map((row) => row.sceneId);
  if (JSON.stringify(finalIds) !== JSON.stringify(lastIds)) throw new EvidenceError("evidence_inconsistent", [`${FINAL} does not match the last reviewed revision listed in ${LOCK}`]);
  return { census, music, sfx, durationMs: secToMs(final.durationSec), producerId: last.producerId, revisions: revisions.map(({ producerId: _producerId, ...revision }) => revision) };
}
