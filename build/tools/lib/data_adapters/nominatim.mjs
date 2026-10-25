import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {normalizeLabel, withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const NOMINATIM_QUERY_PROFILE = Object.freeze({
  id: "nominatim-single-place-search-v1",
  endpoint: "https://nominatim.openstreetmap.org/search",
  format: "jsonv2",
  limit: 1,
  minIntervalMs: 1000,
  maxConcurrent: 1,
  bulk: false,
  userAgent: "WassupDocDataRouter/1.0",
});

const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function nominatimAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    const query = String(label || "").trim();
    if (!query || query.length > 200 || /[\r\n\u0000-\u001f]/.test(query)) throw new DataSourceError("INPUT_INVALID", "Nominatim accepts one plain place label up to two hundred characters");
    const url = new URL(NOMINATIM_QUERY_PROFILE.endpoint);
    url.searchParams.set("format", NOMINATIM_QUERY_PROFILE.format);
    url.searchParams.set("q", query);
    url.searchParams.set("limit", String(NOMINATIM_QUERY_PROFILE.limit));
    const requestUrl = url.toString().replaceAll("+", "%20"), headers = {"user-agent": NOMINATIM_QUERY_PROFILE.userAgent, accept: "application/json"};
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers}) : await requestJson(requestUrl, {headers, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: NOMINATIM_QUERY_PROFILE.id, endpoint: "/search", scopeValue: query, fetcher: fetch}));
    if (!Array.isArray(body)) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Nominatim returned a non-array search response", {exchanges});
    if (!body.length) throw new DataSourceError("NOT_FOUND", `Nominatim returned no place for ${query}`, {exchanges});
    const row = body[0], resultLabel = String(row.name || String(row.display_name || "").split(",")[0] || "").trim();
    if (normalizeLabel(resultLabel) !== normalizeLabel(query)) throw new DataSourceError("AMBIGUOUS", `Nominatim top result does not exactly match ${query}`, {exchanges});
    const lat = Number(row.lat), lon = Number(row.lon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180 || !row.osm_type || !Number.isFinite(Number(row.osm_id))) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Nominatim response lacks a valid coordinate and OSM identity", {exchanges});
    const externalId = `${row.osm_type}:${row.osm_id}`;
    return {value: {type: "coordinate-point", crs: "OGC:CRS84", lon, lat, label: resultLabel, externalId}, sourceUrl: `https://www.openstreetmap.org/${row.osm_type}/${row.osm_id}`, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
