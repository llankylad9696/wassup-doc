import {createPoolCatalogSearchAdapter, normalizePoolCatalogCandidate, POOL_CATALOG_CLASSES} from "../../lib/pool_catalog_adapter.mjs";

export function normalizeMapCatalogRecord(record, {providerId = "maps-catalog", mediaType = "image"} = {}) {
  return normalizePoolCatalogCandidate({catalogType: "maps", providerId, mediaType, record});
}

export function createMapsCatalogAdapter(options = {}) {
  const providerId = options.providerId || "maps-catalog";
  return createPoolCatalogSearchAdapter({
    ...options,
    catalogType: "maps",
    providerId,
    normalizeRecord: (record, context) => normalizeMapCatalogRecord(record, {providerId, mediaType: context.mediaType}),
  });
}

export const MAPS_CATALOG_ASSET_TYPE = POOL_CATALOG_CLASSES.maps.assetType;
