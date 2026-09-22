import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { DELIVERY_FINALIZATION_SCHEMA_VERSION, validateFinalizationInput } from "./finalization_contract.mjs";

/** Deterministic completion writer boundary. It never resets or deletes evidence. */
export function runDeliveryFinalization(input = {}) {
  const shape = validateFinalizationInput(input);
  if (!shape.valid) return blocked("S29", input, "invalid_input", shape.errors);
  const verification = input.verification.verification ?? input.verification;
  const completion = {
    schemaVersion: DELIVERY_FINALIZATION_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    deliveryVerificationHash: input.verification.deliveryVerificationHash,
    finalMediaSha256: verification.finalMediaSha256,
    completed: true,
    destructiveReset: false,
    evidenceRetained: true
  };
  return result("S29", input, {
    schemaVersion: DELIVERY_FINALIZATION_SCHEMA_VERSION,
    status: STAGE_STATUS.SUCCEEDED,
    complete: true,
    completion,
    deliveryCompleteHash: digest(completion),
    outputTargets: ["build/delivery_complete.json"],
    errors: []
  });
}

export const executeDeliveryFinalization = runDeliveryFinalization;
