import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, isObject, result } from "./media_common.mjs";
import { MEDIA_PREFLIGHT_SCHEMA_VERSION, MEDIA_PREFLIGHT_STATUS, normalizeProviderObservation, validateMediaPreflightInput } from "./media_preflight_contract.mjs";

/**
 * S08 is an adapter boundary. Observations are supplied by the supervisor;
 * this function never probes a provider, reads credentials, or performs I/O.
 */
export function runMediaProviderPreflight(input = {}) {
  const shape = validateMediaPreflightInput(input);
  if (!shape.valid) return blocked("S08", input, "invalid_input", shape.errors);
  const observations = Object.entries(input.providers ?? {}).map(([name, value]) => normalizeProviderObservation(name, value)).sort((a, b) => a.provider.localeCompare(b.provider));
  if (input.zeroEgress === true && observations.length === 0) observations.push({ provider: "zero-egress", status: MEDIA_PREFLIGHT_STATUS.PASS, detail: "explicit zero-egress path", qualified: true, zeroEgress: true, ttlMs: null });
  const failed = observations.filter((item) => item.status === MEDIA_PREFLIGHT_STATUS.FAIL);
  const deferred = observations.filter((item) => item.status === MEDIA_PREFLIGHT_STATUS.DEFER);
  const status = failed.length > 0 ? STAGE_STATUS.BLOCKED : deferred.length > 0 ? STAGE_STATUS.DEFERRED : STAGE_STATUS.SUCCEEDED;
  const reason = failed.length > 0 ? "provider_not_qualified" : deferred.length > 0 ? "provider_or_transport_deferred" : "provider_paths_qualified";
  const capabilitySnapshot = { schemaVersion: MEDIA_PREFLIGHT_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), observations, ttlMs: input.ttlMs ?? null, zeroEgress: input.zeroEgress === true };
  if (input.flowBinding !== undefined) capabilitySnapshot.flowBinding = structuredClone(input.flowBinding);
  return result("S08", input, { status, reason, capabilitySnapshot, capabilityHash: digest(capabilitySnapshot), failedProviders: failed.map((item) => item.provider), deferredProviders: deferred.map((item) => item.provider), outputTargets: ["build/media_preflight_pass.json"], errors: failed.map((item) => `${item.provider}: ${item.detail}`) });
}

export const executeMediaProviderPreflight = runMediaProviderPreflight;
