import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { OWNED_LIBRARY_SCHEMA_VERSION, validateOwnedLibraryInput } from "./library_contract.mjs";

/** Deterministically inventory supplied owned media; no directory scan is performed. */
export function runOwnedLibrary(input = {}) {
  const shape = validateOwnedLibraryInput(input);
  if (!shape.valid) return blocked("S10", input, "invalid_input", shape.errors);
  const items = input.library.map((item) => ({ candidateId: item.candidateId, sha256: item.sha256.toLowerCase(), mediaType: item.mediaType ?? null, durationMs: item.durationMs ?? null, rights: item.rights, provenance: item.provenance ?? null, source: "owned-library" })).sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const inventory = { schemaVersion: OWNED_LIBRARY_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), planHash: input.plan.planHash ?? input.planHash ?? null, items };
  return result("S10", input, { status: STAGE_STATUS.SUCCEEDED, inventory, inventoryHash: digest(inventory), outputTargets: ["assets/history/_review/library_inventory.json"], errors: [] });
}

export const executeOwnedLibrary = runOwnedLibrary;
