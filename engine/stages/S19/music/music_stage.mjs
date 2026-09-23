import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { MUSIC_SCHEMA_VERSION, validateMusicInput } from "./music_contract.mjs";

/** Deterministic music planning/review boundary. It never generates audio or performs I/O. */
export function runMusic(input = {}) {
  const shape = validateMusicInput(input);
  if (!shape.valid) return blocked("S19", input, "invalid_input", shape.errors);
  const cues = [...input.cues].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.cueId.localeCompare(b.cueId));
  const durationMs = input.durationMs ?? input.census?.census?.durationMs ?? null;
  if (cues.length === 0) {
    const manifest = { schemaVersion: MUSIC_SCHEMA_VERSION, mode: "silence", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), cues: [], durationMs };
    return result("S19", input, { status: STAGE_STATUS.SUCCEEDED, mode: "silence", plan: manifest, manifest, musicManifestHash: digest(manifest), review: { required: false, decision: "explicit-silence" }, outputTargets: ["build/music_plan.json", "assets/audio/music/music_manifest.json"], errors: [] });
  }
  const reviewByCue = new Map((input.reviews ?? []).map((review) => [review.cueId, review]));
  const missingReviews = cues.filter((cue) => !reviewByCue.has(cue.cueId)).map((cue) => cue.cueId);
  if (missingReviews.length > 0) return blocked("S19", input, "review_required", missingReviews.map((id) => `${id}: final independent review is required`), { missingReviewCueIds: missingReviews });
  const manifest = { schemaVersion: MUSIC_SCHEMA_VERSION, mode: "cues", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), durationMs, producerId: input.producerId, reviewerId: input.reviewerId, cues: cues.map((cue) => ({ cueId: cue.cueId, startMs: cue.startMs, endMs: cue.endMs, source: cue.source, mediaSha256: cue.mediaSha256?.toLowerCase() ?? null, rights: cue.rights ?? null, provenance: cue.provenance ?? null, volumeDb: cue.volumeDb ?? 0 })) };
  return result("S19", input, { status: STAGE_STATUS.SUCCEEDED, mode: "cues", plan: manifest, manifest, musicManifestHash: digest(manifest), review: { required: true, decision: "final", reviewIds: [...reviewByCue.keys()].sort() }, outputTargets: ["build/music_plan.json", "assets/audio/music/music_manifest.json", "assets/audio/music/_review/review_attestation.json"], errors: [] });
}

export const executeMusic = runMusic;
