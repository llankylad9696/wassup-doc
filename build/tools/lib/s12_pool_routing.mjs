import {providerQueryJobs} from "./sourcing_policy.mjs";

/** Build the pool-first routing closures shared by S12 and its offline plan diagnostic. */
export function createS12PoolRouting({registry, acquisitionProviderIds, configured, relevantProviders, onSkip = () => {}} = {}) {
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
          onSkip({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "media-capability"});
          continue;
        }
        if (!acquisitionProviderIds.has(provider.id)) {
          onSkip({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "not-preflight-authorized"});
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
        if (!relevant.some(row => row.id === provider.id)) onSkip({entityId: entity.entityId, mediaType, providerId: provider.id, reason: "profile-or-content-class"});
      }
    }
    // Profile routing must never strand an entity media class: when no profile-fit provider
    // carries this media type, fall back to every preflight-authorized provider that does.
    if (!byId.size) {
      for (const provider of registry.providers) {
        if (!provider.enabled || !(provider.capabilities || []).includes(mediaType) || !acquisitionProviderIds.has(provider.id) || !configured(provider)) continue;
        byId.set(provider.id, provider);
      }
    }
    return [...byId.values()];
  };
  return {providersFor, queryJobsForSlot};
}
