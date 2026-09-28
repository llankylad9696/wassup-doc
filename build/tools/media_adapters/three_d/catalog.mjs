import {createPoolCatalogSearchAdapter, normalizePoolCatalogCandidate, POOL_CATALOG_CLASSES} from "../../lib/pool_catalog_adapter.mjs";

export function normalizeThreeDCatalogRecord(record, {providerId = "three-d-catalog", mediaType = "image"} = {}) {
  return normalizePoolCatalogCandidate({catalogType: "three_d", providerId, mediaType, record});
}

export function createThreeDCatalogAdapter(options = {}) {
  const providerId = options.providerId || "three-d-catalog";
  return createPoolCatalogSearchAdapter({
    ...options,
    catalogType: "three_d",
    providerId,
    normalizeRecord: (record, context) => normalizeThreeDCatalogRecord(record, {providerId, mediaType: context.mediaType}),
  });
}

export const THREE_D_CATALOG_ASSET_TYPE = POOL_CATALOG_CLASSES.three_d.assetType;
