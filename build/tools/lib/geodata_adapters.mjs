import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { geoEquirectangular, geoPath } from "d3-geo";
import sharp from "sharp";
import { requestJson, withRequestPolicy } from "./http.mjs";
import {
  recordProviderBackoff,
  releaseProviderDispatch,
  reserveProviderDispatch,
  scopeIdHash,
} from "./provider_rate_limits.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => String(value ?? "").trim();
export const normalizeLabel = value => text(value).normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").toLocaleLowerCase();
const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");

export const WIKIDATA_RIGHTS = Object.freeze({
  license: "CC0",
  attribution: "Wikidata",
  commercialUse: true,
});

export const NATURAL_EARTH_RIGHTS = Object.freeze({
  license: "public domain",
  attribution: "Natural Earth",
  commercialUse: true,
});

export const NATURAL_EARTH_MIRROR = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master";

const PLACE_TYPE_IDS = new Set([
  // Common Wikidata classes.  The label/description fallback below deliberately remains
  // conservative: a coordinate alone is never enough to auto-accept a result.
  "Q515", "Q486972", "Q532", "Q3957", "Q1637706", "Q1549591", "Q82794", "Q8502", "Q23397", "Q16521",
]);
const PLACE_TYPE_WORDS = /\b(city|town|village|municipality|country|state|province|region|island|archipelago|landmark|monument|mountain|lake|river|sea|ocean|bay|strait|body of water|place)\b/i;

export class GeodataError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "GeodataError";
    this.code = code;
    this.details = details;
  }
}

function finiteCoordinate(lat, lon) {
  const latitude = Number(lat), longitude = Number(lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { lat: latitude, lon: longitude };
}

/** Normalize Wikidata P625's JSON value (and the compact fixture tuple form). */
export function parseWikidataCoordinate(value) {
  if (Array.isArray(value) && value.length >= 2) return finiteCoordinate(value[0], value[1]);
  const point = value?.value ?? value;
  if (!point || typeof point !== "object") return null;
  return finiteCoordinate(point.latitude ?? point.lat, point.longitude ?? point.lon ?? point.lng);
}

function claimsFor(entity) {
  return entity?.claims || entity?.claimsByProperty || {};
}

function claimIds(entity, property) {
  const claims = claimsFor(entity)[property] || [];
  return claims.map(row => row?.mainsnak?.datavalue?.value?.id ?? row?.value?.id ?? row?.id).filter(Boolean).map(String);
}

function coordinateFromEntity(entity) {
  const claims = claimsFor(entity);
  const p625 = claims.P625 || claims["p625"] || [];
  for (const claim of p625) {
    const coordinate = parseWikidataCoordinate(claim?.mainsnak?.datavalue ?? claim?.datavalue ?? claim?.value ?? claim);
    if (coordinate) return coordinate;
  }
  return parseWikidataCoordinate(entity?.coordinate || entity?.coordinates);
}

function candidateFromSearch(row, entity = null) {
  const coordinate = coordinateFromEntity(entity || row);
  const id = text(row?.id || row?.qid || entity?.id);
  if (!/^Q\d+$/i.test(id)) return null;
  const label = text(row?.label || entity?.labels?.en?.value || entity?.labels?.en || entity?.name || id);
  const description = text(row?.description || entity?.descriptions?.en?.value || entity?.descriptions?.en || entity?.description);
  const ids = new Set([...claimIds(entity, "P31"), ...claimIds(entity, "p31"), ...(row?.instanceOf || [])].map(String));
  const placeType = [...ids].some(value => PLACE_TYPE_IDS.has(value)) || PLACE_TYPE_WORDS.test(description) || PLACE_TYPE_WORDS.test(text(row?.type));
  return {
    qid: id.toUpperCase(), label, description, coordinate, placeType,
    sourceUrl: `https://www.wikidata.org/entity/${id.toUpperCase()}`,
    rights: { ...WIKIDATA_RIGHTS },
  };
}

/**
 * Apply the explicit auto-accept policy to already fetched Wikidata candidates.
 * A caller can therefore test the policy without a network request.
 */
export function disambiguateWikidataCandidates(query, candidates = []) {
  const normalized = normalizeLabel(query);
  const rows = candidates.map(row => ({ ...row, qid: text(row.qid).toUpperCase(), label: text(row.label), description: text(row.description) }))
    .filter(row => /^Q\d+$/i.test(row.qid));
  const exact = rows.filter(row => normalizeLabel(row.label) === normalized && row.coordinate && row.placeType === true);
  if (exact.length !== 1) {
    throw new GeodataError("geodata_ambiguous", `Wikidata place ${JSON.stringify(query)} is not an exact unique place match`, {
      query: text(query), candidates: rows.map(row => ({ qid: row.qid, label: row.label, description: row.description, coordinate: row.coordinate || null, placeType: Boolean(row.placeType), sourceUrl: row.sourceUrl })),
    });
  }
  const selected = exact[0];
  return { qid: selected.qid, label: selected.label, lat: selected.coordinate.lat, lon: selected.coordinate.lon, sourceUrl: selected.sourceUrl, rights: { ...WIKIDATA_RIGHTS } };
}

async function providerJson(fetchJson, url, options = {}) {
  if (typeof fetchJson === "function") return fetchJson(url, options);
  return requestJson(url, options, Number(options.timeoutMs || 30_000));
}

export async function withProviderDispatch({ root, provider, model, endpoint, scopeValue, fetcher }) {
  const dispatch = reserveProviderDispatch(root, {
    provider, model, endpoint, scope: "project-provider-endpoint", scopeIdHash: scopeIdHash(scopeValue),
    contract: "geodata-acquisition-v1", ttlMs: 10 * 60_000,
  });
  if (!dispatch.acquired) throw new GeodataError("geodata_provider_cooldown", `${provider} is cooling down`, { nextEligibleAt: dispatch.nextEligibleAt || null });
  try { return await fetcher(); }
  catch (error) {
    if ([403, 429].includes(Number(error?.status))) recordProviderBackoff(root, {
      provider, model, endpoint, scope: "project-provider-endpoint", scopeIdHash: scopeIdHash(scopeValue), status: Number(error.status),
      classification: Number(error.status) === 429 ? "rate-limited" : "permission-blocked", retryAfterMs: Number(error.retryAfterMs || 0), source: "geodata-acquisition",
    });
    throw error;
  } finally { releaseProviderDispatch(root, dispatch.dispatchId); }
}

/** Search Wikidata and resolve P625 coordinates using the normal bounded HTTP path. */
export async function resolveWikidataPlace(query, {
  root = process.cwd(), limit = 8, language = "en", fetchJson = null, searchResponse = null, entityResponses = null,
} = {}) {
  const value = text(query);
  if (!value) throw new GeodataError("geodata_query_invalid", "Wikidata place query is empty");
  const searchUrl = new URL("https://www.wikidata.org/w/api.php");
  for (const [key, val] of Object.entries({ action: "wbsearchentities", search: value, language, format: "json", limit: Math.min(20, Math.max(1, Number(limit) || 8)), uselang: language })) searchUrl.searchParams.set(key, String(val));
  const fetch = async () => {
    const search = searchResponse || await providerJson(fetchJson, searchUrl.toString(), { headers: { accept: "application/json" }, timeoutMs: 30_000 });
    const rows = Array.isArray(search?.search) ? search.search : Array.isArray(search?.results) ? search.results : [];
    if (!rows.length) throw new GeodataError("geodata_not_found", `Wikidata returned no place candidates for ${JSON.stringify(value)}`, { query: value, candidates: [] });
    const ids = [...new Set(rows.map(row => text(row.id || row.qid)).filter(id => /^Q\d+$/i.test(id)))];
    const entities = entityResponses || (ids.length ? await providerJson(fetchJson, (() => { const url = new URL("https://www.wikidata.org/w/api.php"); for (const [key, val] of Object.entries({ action: "wbgetentities", ids: ids.join("|"), props: "claims|labels|descriptions", languages: language, format: "json" })) url.searchParams.set(key, val); return url.toString(); })(), { headers: { accept: "application/json" }, timeoutMs: 30_000 }) : {});
    const byId = entities?.entities || {};
    const candidates = rows.map(row => candidateFromSearch(row, byId[row.id] || byId[String(row.id).toUpperCase()])).filter(Boolean);
    return disambiguateWikidataCandidates(value, candidates);
  };
  const endpoint = "/w/api.php";
  return fetchJson ? fetch() : withRequestPolicy({ totalDeadlineMs: 65_000 }, () => withProviderDispatch({ root, provider: "wikidata", model: "wbsearchentities+wbgetentities", endpoint, scopeValue: value, fetcher: fetch }));
}

const NATURAL_EARTH_FILES = Object.freeze({
  land: { scale: "110m", file: "ne_110m_land.geojson", role: "land" },
  "land-110m": { scale: "110m", file: "ne_110m_land.geojson", role: "land" },
  "admin-0-countries": { scale: "110m", file: "ne_110m_admin_0_countries.geojson", role: "admin-0-countries" },
  "admin-0-countries-110m": { scale: "110m", file: "ne_110m_admin_0_countries.geojson", role: "admin-0-countries" },
  "admin-1-states-110m": { scale: "110m", file: "ne_110m_admin_1_states_provinces.geojson", role: "admin-1-states" },
  "admin-1-states-50m": { scale: "50m", file: "ne_50m_admin_1_states_provinces.geojson", role: "admin-1-states" },
  "admin-1-states": { scale: "110m", file: "ne_110m_admin_1_states_provinces.geojson", role: "admin-1-states" },
});

export function naturalEarthSourceUrl(layer) {
  const spec = NATURAL_EARTH_FILES[layer] || NATURAL_EARTH_FILES[String(layer).toLowerCase()];
  if (!spec) throw new GeodataError("geodata_layer_invalid", `Unknown Natural Earth layer ${JSON.stringify(layer)}`);
  return `${NATURAL_EARTH_MIRROR}/geojson/${spec.file}`;
}

export async function fetchNaturalEarthLayer(layer, { root = process.cwd(), fetchJson = null, response = null } = {}) {
  const spec = NATURAL_EARTH_FILES[layer] || NATURAL_EARTH_FILES[String(layer).toLowerCase()];
  if (!spec) throw new GeodataError("geodata_layer_invalid", `Unknown Natural Earth layer ${JSON.stringify(layer)}`);
  const sourceUrl = naturalEarthSourceUrl(layer);
  const load = async () => {
    const value = response || await providerJson(fetchJson, sourceUrl, { headers: { accept: "application/geo+json, application/json" }, timeoutMs: 60_000 });
    if (value?.type !== "FeatureCollection" || !Array.isArray(value.features)) throw new GeodataError("geodata_payload_invalid", `Natural Earth ${layer} response is not a GeoJSON FeatureCollection`, { sourceUrl });
    return { layer, scale: spec.scale, role: spec.role, sourceUrl, rights: { ...NATURAL_EARTH_RIGHTS }, geojson: value };
  };
  return fetchJson || response ? load() : withRequestPolicy({ totalDeadlineMs: 120_000 }, () => withProviderDispatch({ root, provider: "natural-earth", model: `natural-earth-${spec.scale}`, endpoint: "/geojson", scopeValue: sourceUrl, fetcher: load }));
}

/** Deterministically rasterize Natural Earth land using an equirectangular d3-geo projection. */
export async function rasterizeNaturalEarthLand(geojson, { width = 2048, height = 1024, format = "png", background = { r: 0, g: 0, b: 0, alpha: 0 }, landColor = { r: 255, g: 255, b: 255, alpha: 1 } } = {}) {
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) throw new GeodataError("geodata_payload_invalid", "Natural Earth land must be a GeoJSON FeatureCollection");
  const w = Number(width), h = Number(height);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 8 || w > 8192 || h > 4096) throw new GeodataError("geodata_raster_invalid", "texture dimensions are outside bounded limits");
  const projection = geoEquirectangular().fitSize([w, h], geojson);
  const pathGenerator = geoPath(projection);
  const fill = `rgba(${landColor.r},${landColor.g},${landColor.b},${landColor.alpha ?? 1})`;
  const paths = geojson.features.map(feature => {
    const d = pathGenerator(feature);
    return d ? `<path d="${d}"/>` : "";
  }).filter(Boolean).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="rgba(${background.r},${background.g},${background.b},${background.alpha ?? 0})"/><g fill="${fill}">${paths}</g></svg>`;
  const input = Buffer.from(svg, "utf8");
  const bytes = format === "svg" ? input : await sharp(input, { density: 72 }).png({ compressionLevel: 9, adaptiveFiltering: false, palette: false }).toBuffer();
  return { bytes, format: format === "svg" ? "svg" : "png", width: w, height: h, sha256: sha256(bytes), sourceSha256: sha256(jsonBytes(geojson)), rights: { ...NATURAL_EARTH_RIGHTS }, attribution: NATURAL_EARTH_RIGHTS.attribution };
}

function featureIds(feature, regionIdProperty) {
  const props = feature?.properties || {};
  const wanted = text(regionIdProperty);
  const candidates = [props[wanted], props[wanted.toUpperCase()], props[wanted.toLowerCase()], props.ISO_A3, props.iso_a3, props.ISO_3166_2, props.iso_3166_2, props.postal, props.POSTAL, feature?.id];
  return [...new Set(candidates.map(value => text(value).toUpperCase()).filter(Boolean))];
}

function regionRowId(row) {
  return text(row?.id || row?.iso || row?.iso_a3 || row?.isoA3 || row?.iso_3166_2 || row?.postal).toUpperCase();
}

export function choroplethRegionIdentity(regions, regionIdProperty = "ISO_A3") {
  const ids = Array.isArray(regions) ? regions.map(regionRowId) : [];
  const states = ids.some(id => /^[A-Z]{2}-[A-Z0-9]{1,3}$/i.test(id)) || /^(?:iso_3166_2|postal)$/i.test(text(regionIdProperty));
  return {
    layer: states ? "admin-1-states-50m" : "admin-0-countries",
    regionIdProperty: states && ids.some(id => /^[A-Z]{2}-[A-Z0-9]{1,3}$/i.test(id)) ? "iso_3166_2" : regionIdProperty,
  };
}

export function boundsForNaturalEarthRegions(regions, geojson, regionIdProperty = "ISO_A3") {
  // Resolve through the same IDs as the join, then bound only the valued polygons.
  const byId = new Map();
  for (const feature of geojson?.features || []) for (const id of featureIds(feature, regionIdProperty)) {
    const matches = byId.get(id) || [];
    matches.push(feature);
    byId.set(id, matches);
  }
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const row of regions || []) {
    const id = regionRowId(row);
    const matches = byId.get(id) || [];
    if (matches.length > 1) throw new GeodataError("geodata_region_ambiguous", `Multiple Natural Earth polygons match ${id}`);
    const feature = matches[0];
    if (!feature || !["Polygon", "MultiPolygon"].includes(feature.geometry?.type)) throw new GeodataError("geodata_region_unmatched", `No polygon for sourced region ${id}`);
    const visit = coordinates => {
      if (Array.isArray(coordinates) && coordinates.length >= 2 && typeof coordinates[0] === "number") {
        const [lon, lat] = coordinates;
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new GeodataError("geodata_geometry_invalid", `Invalid polygon coordinate for ${id}`);
        bounds[0] = Math.min(bounds[0], lon); bounds[1] = Math.min(bounds[1], lat);
        bounds[2] = Math.max(bounds[2], lon); bounds[3] = Math.max(bounds[3], lat);
      } else if (Array.isArray(coordinates)) coordinates.forEach(visit);
      else throw new GeodataError("geodata_geometry_invalid", `Invalid polygon coordinates for ${id}`);
    };
    visit(feature.geometry.coordinates);
  }
  if (!bounds.every(Number.isFinite) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) throw new GeodataError("geodata_geometry_invalid", "Valued regions have no usable bounds");
  return bounds;
}

/** Join sourced S06 region rows to Natural Earth feature IDs; no value is fabricated. */
export function joinNaturalEarthRegions(regions, geojson, { regionIdProperty = "ISO_A3", valueKey = "value" } = {}) {
  if (!Array.isArray(regions) || !geojson || !Array.isArray(geojson.features)) throw new GeodataError("geodata_payload_invalid", "region rows and Natural Earth features are required");
  const byId = new Map();
  for (const feature of geojson.features) for (const id of featureIds(feature, regionIdProperty)) {
    const matches = byId.get(id) || [];
    matches.push(feature);
    byId.set(id, matches);
  }
  const unmatched = [];
  const joined = regions.map((row, index) => {
    const id = regionRowId(row);
    const matches = byId.get(id) || [];
    if (matches.length > 1) throw new GeodataError("geodata_region_ambiguous", `Multiple Natural Earth polygons match ${id}`, { index, id });
    const feature = matches[0];
    if (!feature) { unmatched.push({ index, id, label: text(row?.label) }); return null; }
    const sourceLine = text(row?.sourceLine || row?.source?.line || row?.source?.sourceLine);
    if (!sourceLine) throw new GeodataError("geodata_source_line_missing", `Choropleth row ${id} has no S06 source line`, { index, id });
    const rawValue = row?.[valueKey];
    if (rawValue === undefined || rawValue === null || rawValue === "" || !Number.isFinite(Number(rawValue))) throw new GeodataError("geodata_value_invalid", `Choropleth row ${id} has no finite sourced value`, { index, id });
    return { id, label: text(row?.label || id), value: Number(rawValue), sourceLine, featureId: feature.id ?? feature.properties?.[regionIdProperty] ?? id };
  });
  if (unmatched.length) throw new GeodataError("geodata_region_unmatched", "One or more sourced regions do not join Natural Earth", { unmatched, regionIdProperty });
  return joined;
}

export function registerGeodataAsset(root, file, role, rights) {
  const absolute = path.resolve(root, file);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new GeodataError("geodata_asset_missing", `geodata asset is missing: ${file}`);
  const bytes = fs.readFileSync(absolute);
  return { role, file: path.relative(root, absolute).replaceAll("\\", "/"), sha256: sha256(bytes), bytes: bytes.length, rights: { ...(rights || {}) } };
}

// Stable aliases keep the adapter convenient for S22/precompute callers while the descriptive
// names above remain the canonical implementation API.
export const parseCoordinate = parseWikidataCoordinate;
export const resolvePlace = resolveWikidataPlace;
export const rasterizeNaturalEarthTexture = rasterizeNaturalEarthLand;
