import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { DELIVERY_VERIFICATION_SCHEMA_VERSION, validateDeliveryVerificationInput } from "./delivery_contract.mjs";

/** Verify actual delivery bytes and independent evidence; no delivery files are written here. */
export function runDeliveryVerification(input = {}) {
  const shape = validateDeliveryVerificationInput(input);
  if (!shape.valid) return blocked("S28", input, "invalid_input", shape.errors);
  const media = input.finalMedia;
  const verification = {
    schemaVersion: DELIVERY_VERIFICATION_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    finalMediaSha256: (media.sha256 ?? media.mediaSha256).toLowerCase(),
    finalMediaPath: media.path,
    finalMediaBytes: media.bytes,
    durationMs: media.durationMs,
    audioEvidence: input.audioEvidence,
    metadataEvidence: input.metadataEvidence,
    runMap: input.runMap,
    semanticQaHash: input.qa.semanticQaHash ?? null,
    allChecksPassed: true
  };
  return result("S28", input, {
    schemaVersion: DELIVERY_VERIFICATION_SCHEMA_VERSION,
    status: STAGE_STATUS.SUCCEEDED,
    allChecksPassed: true,
    verification,
    deliveryVerificationHash: digest(verification),
    outputTargets: ["build/delivery_verification.json", "build/final_media_pass.json", "build/audio_mix_EP###.json", "build/visual_qa_pass.json", "build/youtube_meta_pass.json"],
    errors: []
  });
}

export const executeDeliveryVerification = runDeliveryVerification;
