import fs from "node:fs";
import path from "node:path";
import {providerQueryJobs} from "./sourcing_policy.mjs";

function recordFallback(event) {
  // W450 DECISIONS row Provider availability: an optional provider ladder must leave durable stage evidence.
  const file = path.join(process.cwd(), "build", "runtime", "s12_pool_routing_events.jsonl");
  try {
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.appendFileSync(file, `${JSON.stringify({schemaVersion:1, stageRunId:process.env.STAGE_RUN_ID || null, ...event})}\n`);
  } catch (cause) {
    throw Object.assign(new Error(`S12 provider fallback event cannot be recorded: ${cause?.message || cause}`), {code:"S12_PROVIDER_FALLBACK_EVIDENCE_FAILED", cause});
  }
}

/** Build the pool-first routing closures shared by S12 and its offline plan diagnostic. */
export function createS12PoolRouting({registry, acquisitionProviderIds, configured, relevantProviders, onSkip = null} = {}) {
  if (!registry || !Array.isArray(registry.providers) || !(acquisitionProviderIds instanceof Set) ||
      typeof configured !== "function" || typeof relevantProviders !== "function") {
    throw new TypeError("pool-first S12 routing requires registry, preflight providers, and routing functions");
  }
  const queryJobsForSlot = (provider, slot, pass) => providerQueryJobs(provider, slot, [pass], {
    includeGenericStockVideo: slot.visualRole === "narrative-broll" && slot.mediaType === "video",
  });
  const providersFor = ({entity, mediaType, slots}) => {
    const byId = new Map();
    for (const slot of slots) {
      const relevant = relevantProviders(slot);
      for (const provider of relevant) {
        if (!(provider.capabilities || []).includes(mediaType)) {
          onSkip?.({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "media-capability"});
          continue;
        }
        if (!acquisitionProviderIds.has(provider.id)) {
          onSkip?.({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "not-preflight-authorized"});
          continue;
        }
        if (!configured(provider)) {
          const error = new Error(`pool-first S12 preflight-authorized provider ${provider.id} lost a configured credential before dispatch`);
          error.code = "POOL_PROVIDER_CREDENTIAL_UNAVAILABLE";
          throw error;
        }
        byId.set(provider.id, provider);
      }
      for (const provider of registry.providers) {
        if (!provider.enabled || !(provider.capabilities || []).includes(mediaType) || byId.has(provider.id)) continue;
        if (!relevant.some(row => row.id === provider.id)) onSkip?.({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "profile-or-content-class"});
      }
    }
    // Profile routing must never strand an entity media class: when no profile-fit provider
    // carries this media type, fall back to every preflight-authorized provider that does.
    if (!byId.size) {
      // W450 DECISIONS Provider availability: the alternate capable-provider ladder is recorded.
      const fallbackEvent = {entityId: entity.entityId, mediaType, event: "provider-routing-fallback-ladder", reason: "no-profile-fit-provider", providerIds: registry.providers.filter(provider => provider.enabled && (provider.capabilities || []).includes(mediaType) && acquisitionProviderIds.has(provider.id) && configured(provider)).map(provider => provider.id)};
      if (onSkip) onSkip(fallbackEvent); else recordFallback(fallbackEvent);
      for (const provider of registry.providers) {
        if (!provider.enabled || !(provider.capabilities || []).includes(mediaType) || !acquisitionProviderIds.has(provider.id) || !configured(provider)) continue;
        byId.set(provider.id, provider);
      }
    }
    return [...byId.values()];
  };
  return {providersFor, queryJobsForSlot};
}
