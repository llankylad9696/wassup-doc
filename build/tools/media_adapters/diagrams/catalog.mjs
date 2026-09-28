import {createPoolCatalogSearchAdapter, normalizePoolCatalogCandidate, POOL_CATALOG_CLASSES} from "../../lib/pool_catalog_adapter.mjs";

export function normalizeDiagramCatalogRecord(record, {providerId = "diagrams-catalog", mediaType = "image"} = {}) {
  return normalizePoolCatalogCandidate({catalogType: "diagrams", providerId, mediaType, record});
}

export function createDiagramsCatalogAdapter(options = {}) {
  const providerId = options.providerId || "diagrams-catalog";
  return createPoolCatalogSearchAdapter({
    ...options,
    catalogType: "diagrams",
    providerId,
    normalizeRecord: (record, context) => normalizeDiagramCatalogRecord(record, {providerId, mediaType: context.mediaType}),
  });
}

export const DIAGRAMS_CATALOG_ASSET_TYPE = POOL_CATALOG_CLASSES.diagrams.assetType;
