import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { SFX_SCHEMA_VERSION, validateSfxInput } from "./sfx_contract.mjs";

/** Deterministic SFX timing/provenance boundary. It never generates audio or performs I/O. */
export function runSfx(input = {}) {
  const shape = validateSfxInput(input);
  if (!shape.valid) return blocked("S20", input, "invalid_input", shape.errors);
  const cues = [...input.cues].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.cueId.localeCompare(b.cueId));
  const durationMs = input.durationMs ?? input.census?.census?.durationMs ?? null;
  if (cues.length === 0) {
    const manifest = { schemaVersion: SFX_SCHEMA_VERSION, mode: "zero-generation", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), cues: [], durationMs };
    return result("S20", input, { status: STAGE_STATUS.SUCCEEDED, mode: "zero-generation", plan: manifest, manifest, sfxManifestHash: digest(manifest), review: { required: false, decision: "explicit-zero-generation" }, outputTargets: ["build/sfx_generation_plan.json", "assets/audio/sfx/generated_sfx_manifest.json"], errors: [] });
  }
  const reviewByCue = new Map((input.reviews ?? []).map((review) => [review.cueId, review]));
  const missingReviews = cues.filter((cue) => !reviewByCue.has(cue.cueId)).map((cue) => cue.cueId);
  if (missingReviews.length > 0) return blocked("S20", input, "review_required", missingReviews.map((id) => `${id}: final independent review is required`), { missingReviewCueIds: missingReviews });
  const manifest = { schemaVersion: SFX_SCHEMA_VERSION, mode: "cues", runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), durationMs, producerId: input.producerId, reviewerId: input.reviewerId, musicManifestHash: input.music.musicManifestHash ?? input.music.outputHash ?? null, cues: cues.map((cue) => ({ cueId: cue.cueId, kind: cue.kind, startMs: cue.startMs, endMs: cue.endMs, source: cue.source, mediaSha256: cue.mediaSha256.toLowerCase(), rights: cue.rights, provenance: cue.provenance, volumeDb: cue.volumeDb ?? 0 })) };
  return result("S20", input, { status: STAGE_STATUS.SUCCEEDED, mode: "cues", plan: manifest, manifest, sfxManifestHash: digest(manifest), review: { required: true, decision: "final", reviewIds: [...reviewByCue.keys()].sort() }, outputTargets: ["build/sfx_generation_plan.json", "assets/audio/sfx/generated_sfx_manifest.json", "assets/audio/sfx/generated_sfx_review_attestation.json"], errors: [] });
}

export const executeSfx = runSfx;
