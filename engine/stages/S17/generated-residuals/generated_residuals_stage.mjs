import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { GENERATED_RESIDUALS_SCHEMA_VERSION, validateGeneratedResidualsInput } from "./generated_residuals_contract.mjs";

/** Validate generation eligibility only; this boundary never invokes a generator or writes media. */
export function runGeneratedResiduals(input = {}) {
  const shape = validateGeneratedResidualsInput(input);
  if (!shape.valid) return blocked("S17", input, "invalid_input", shape.errors);
  const residuals = input.residuals ?? [];
  const invalid = residuals.filter((residual) => residual.terminalAttested !== true || residual.generationEligible !== true || typeof residual.generatedSha256 !== "string" || typeof residual.reviewAttestationHash !== "string" || !residual.rights);
  if (invalid.length > 0) return blocked("S17", input, "generation_not_eligible", invalid.map((residual) => `${residual.residualId}: terminal attestation, eligibility, generated hash, review attestation and rights are required`), { rejectedResidualIds: invalid.map((residual) => residual.residualId) });
  const generated = residuals.map((residual) => ({ residualId: residual.residualId, allocationId: residual.allocationId ?? null, generatedSha256: residual.generatedSha256.toLowerCase(), reviewAttestationHash: residual.reviewAttestationHash.toLowerCase(), rights: residual.rights, terminalAttested: true, generationEligible: true })).sort((a, b) => a.residualId.localeCompare(b.residualId));
  const manifest = { schemaVersion: GENERATED_RESIDUALS_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), sourceManifestHash: input.manifest.manifestHash ?? null, generated };
  return result("S17", input, { status: STAGE_STATUS.SUCCEEDED, manifest, generatedManifestHash: digest(manifest), noResiduals: generated.length === 0, outputTargets: ["assets/generated/generated_image_manifest.json", "assets/generated/_review/generated_review_attestation.json"], errors: [] });
}

export const executeGeneratedResiduals = runGeneratedResiduals;

