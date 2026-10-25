import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {normalizeLabel, naturalEarthSourceUrl, withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const NATURAL_EARTH_QUERY_PROFILE = Object.freeze({
  id: "admin-0-country-feature-exact-v1",
  layer: "admin-0-countries",
  scale: "110m",
  file: "ne_110m_admin_0_countries.geojson",
  acceptedIdentityFields: Object.freeze(["ADMIN", "NAME", "ISO_A3", "ADM0_A3"]),
  testedRegion: "Germany",
});

const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function naturalEarthAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    const query = String(label || "").trim();
    if (!query || query.length > 100) throw new DataSourceError("INPUT_INVALID", "Natural Earth region label must contain between one and one hundred characters");
    const requestUrl = naturalEarthSourceUrl(NATURAL_EARTH_QUERY_PROFILE.layer);
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/geo+json, application/json"}}) : await requestJson(requestUrl, {headers: {accept: "application/geo+json, application/json"}, timeoutMs: 90_000}, 90_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 120_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: NATURAL_EARTH_QUERY_PROFILE.id, endpoint: "/geojson/ne_110m_admin_0_countries.geojson", scopeValue: query, fetcher: fetch}));
    if (body?.type !== "FeatureCollection" || !Array.isArray(body.features)) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Natural Earth response is not a GeoJSON FeatureCollection", {exchanges});
    const wanted = normalizeLabel(query), matches = body.features.filter(feature => NATURAL_EARTH_QUERY_PROFILE.acceptedIdentityFields.some(field => normalizeLabel(feature?.properties?.[field]) === wanted));
    if (!matches.length) throw new DataSourceError("NOT_FOUND", `Natural Earth contains no exact region match for ${query}`, {exchanges});
    if (matches.length !== 1) throw new DataSourceError("AMBIGUOUS", `Natural Earth returned multiple exact region features for ${query}`, {exchanges});
    const feature = matches[0];
    if (!feature.geometry || !["Polygon", "MultiPolygon"].includes(feature.geometry.type) || !Array.isArray(feature.geometry.coordinates)) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Natural Earth matching feature has no polygon geometry", {exchanges});
    const iso = feature.properties.ISO_A3 || feature.properties.ADM0_A3;
    if (typeof iso !== "string" || !iso) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Natural Earth matching feature has no stable country identifier", {exchanges});
    return {value: {type: "region-geometry-ref", crs: "OGC:CRS84", label: String(feature.properties.ADMIN || feature.properties.NAME || query), externalId: iso, layer: NATURAL_EARTH_QUERY_PROFILE.layer, geometry: feature.geometry, featureSha256: hashBody(feature)}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
