import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Compression, TileType, zxyToTileId } from "pmtiles";
import { request, safeUrl } from "./http.mjs";
import {
  recordProviderBackoff,
  releaseProviderDispatch,
  reserveProviderDispatch,
  scopeIdHash,
} from "./provider_rate_limits.mjs";
import { logInvocation } from "./invocation_log.mjs";
import {renameWithRetry} from "./files.mjs";

export const PROTOMAPS_RIGHTS = Object.freeze({
  license: "ODbL (OpenStreetMap contributors) via Protomaps",
  attribution: "© OpenStreetMap contributors, Protomaps",
  commercialUse: true,
});

export const SATELLITE_SOURCES = Object.freeze({
  "nasa-blue-marble": Object.freeze({
    id: "nasa-blue-marble",
    provider: "nasa-gibs",
    kind: "raster",
    tileType: TileType.Jpeg,
    format: "jpeg",
    urlTemplate: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg",
    documentation: "https://www.earthdata.nasa.gov/data/tools/gibs",
    rights: Object.freeze({
      license: "United States Government public domain",
      attribution: "NASA Earth Observations / GIBS",
      commercialUse: true,
    }),
  }),
  "usgs-imagery": Object.freeze({
    id: "usgs-imagery",
    provider: "usgs-national-map",
    kind: "raster",
    tileType: TileType.Jpeg,
    format: "jpeg",
    urlTemplate: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
    documentation: "https://apps.nationalmap.gov/services/",
    rights: Object.freeze({
      license: "United States Government public domain",
      attribution: "U.S. Geological Survey, The National Map",
      commercialUse: true,
    }),
  }),
});

const PROTOMAPS_SOURCE = Object.freeze({
  id: "protomaps",
  provider: "protomaps",
  kind: "vector",
  tileType: TileType.Mvt,
  format: "mvt",
  requiresCredential: "PROTOMAPS_API_KEY",
  urlTemplate: "https://api.protomaps.com/tiles/v4/{z}/{x}/{y}.mvt?key={PROTOMAPS_API_KEY}",
  documentation: "https://protomaps.com/docs/basemaps/",
  rights: PROTOMAPS_RIGHTS,
});

const SOURCE_DEFINITIONS = Object.freeze({
  protomaps: PROTOMAPS_SOURCE,
  ...SATELLITE_SOURCES,
});
const MAX_MERCATOR_LAT = 85.05112878;
const DEFAULT_MAX_TILES = 512;
const MAX_TILE_BYTES = 8 * 1024 * 1024;
const PMTILES_HEADER_BYTES = 127;
const PMTILES_INITIAL_RANGE_BYTES = 16_384;
const TRANSPARENT_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XxYNkwAAAABJRU5ErkJggg==", "base64");

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
const asBuffer = (value) => Buffer.isBuffer(value) ? value : value instanceof Uint8Array ? Buffer.from(value) : Buffer.from(value || []);
const cleanId = (value, label) => {
  const id = String(value || "").trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) throw new Error(`map_tiles: ${label} must be a safe id`);
  return id;
};

function sourceDefinition(sourceId = "protomaps") {
  const source = SOURCE_DEFINITIONS[String(sourceId || "").trim().toLowerCase()];
  if (!source) throw new Error(`map_tiles: unsupported source ${JSON.stringify(sourceId)}`);
  return source;
}

export function validateMapBounds(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || bbox.some((value) => !Number.isFinite(Number(value)))) {
    throw new Error("map_tiles: bbox must be [west,south,east,north]");
  }
  const [west, south, east, north] = bbox.map(Number);
  if (west < -180 || west > 180 || east < -180 || east > 180) throw new Error("map_tiles: bbox longitude must be within [-180,180]");
  if (south < -90 || north > 90 || south >= north) throw new Error("map_tiles: bbox latitude must be ordered within [-90,90]");
  return [west, clamp(south, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT), east, clamp(north, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT)];
}

function xForLongitude(longitude, zoom) {
  const count = 2 ** zoom;
  return clamp(Math.floor((Number(longitude) + 180) / 360 * count), 0, count - 1);
}

function yForLatitude(latitude, zoom) {
  const count = 2 ** zoom;
  const radians = clamp(Number(latitude), -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT) * Math.PI / 180;
  const raw = (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * count;
  return clamp(Math.floor(raw), 0, count - 1);
}

function zoomRange(minZoom, maxZoom) {
  const min = Number(minZoom), max = Number(maxZoom);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 16 || min > max) {
    throw new Error("map_tiles: zoom range must be ordered integers within [0,16]");
  }
  return [min, max];
}

export function buildMapTileRequestPlan({ bbox, minZoom, maxZoom, sourceId = "protomaps", maxTiles = DEFAULT_MAX_TILES } = {}) {
  const bounds = validateMapBounds(bbox);
  const [min, max] = zoomRange(minZoom, maxZoom);
  const source = sourceDefinition(sourceId);
  const limit = Number(maxTiles);
  if (!Number.isInteger(limit) || limit < 1 || limit > 4096) throw new Error("map_tiles: maxTiles must be an integer within [1,4096]");
  const [west, south, east, north] = bounds;
  const longitudeRanges = west <= east ? [[west, east]] : [[west, 180], [-180, east]];
  const byId = new Map();
  for (let z = min; z <= max; z += 1) {
    const yMin = yForLatitude(north, z), yMax = yForLatitude(south, z);
    for (const [rangeWest, rangeEast] of longitudeRanges) {
      const xMin = xForLongitude(rangeWest, z), xMax = xForLongitude(rangeEast, z);
      for (let x = xMin; x <= xMax; x += 1) {
        for (let y = yMin; y <= yMax; y += 1) {
          const tileId = zxyToTileId(z, x, y);
          byId.set(tileId, { z, x, y, tileId });
          if (byId.size > limit) throw new Error(`map_tiles: request would contain more than ${limit} tiles`);
        }
      }
    }
  }
  const tiles = [...byId.values()].sort((a, b) => a.tileId - b.tileId).map((tile) => ({
    ...tile,
    provider: source.provider,
    sourceId: source.id,
    urlTemplate: source.urlTemplate,
  }));
  const material = { schemaVersion: 1, sourceId: source.id, kind: source.kind, format: source.format, bbox: bounds, minZoom: min, maxZoom: max, tiles };
  return {
    ...material,
    provider: source.provider,
    documentation: source.documentation,
    requiresCredential: source.requiresCredential || null,
    rights: { ...source.rights },
    planSha256: sha256(JSON.stringify(material)),
  };
}

function encodeVarint(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`map_tiles: cannot encode varint ${value}`);
  const bytes = [];
  let remaining = value;
  while (remaining >= 128) {
    bytes.push((remaining % 128) | 128);
    remaining = Math.floor(remaining / 128);
  }
  bytes.push(remaining);
  return Buffer.from(bytes);
}

function serializeDirectory(entries) {
  const chunks = [encodeVarint(entries.length)];
  let priorId = 0;
  for (const entry of entries) {
    chunks.push(encodeVarint(entry.tileId - priorId));
    priorId = entry.tileId;
  }
  for (const entry of entries) chunks.push(encodeVarint(entry.runLength || 1));
  for (const entry of entries) chunks.push(encodeVarint(entry.length));
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index], prior = entries[index - 1];
    const contiguous = index > 0 && entry.offset === prior.offset + prior.length;
    chunks.push(encodeVarint(contiguous ? 0 : entry.offset + 1));
  }
  return Buffer.concat(chunks);
}

function setUint64(view, offset, value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`map_tiles: invalid uint64 ${value}`);
  view.setUint32(offset, value >>> 0, true);
  view.setUint32(offset + 4, Math.floor(value / 2 ** 32), true);
}

function headerBytes({ rootLength, metadataLength, tileDataLength, tileCount, tileType, minZoom, maxZoom, bbox }) {
  const bytes = Buffer.alloc(PMTILES_HEADER_BYTES);
  bytes.write("PMTiles", 0, "ascii");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint8(7, 3);
  const rootOffset = PMTILES_HEADER_BYTES;
  const metadataOffset = rootOffset + rootLength;
  const leafOffset = metadataOffset + metadataLength;
  const tileOffset = leafOffset;
  setUint64(view, 8, rootOffset);
  setUint64(view, 16, rootLength);
  setUint64(view, 24, metadataOffset);
  setUint64(view, 32, metadataLength);
  setUint64(view, 40, leafOffset);
  setUint64(view, 48, 0);
  setUint64(view, 56, tileOffset);
  setUint64(view, 64, tileDataLength);
  setUint64(view, 72, tileCount);
  setUint64(view, 80, tileCount);
  setUint64(view, 88, tileCount);
  view.setUint8(96, 1);
  view.setUint8(97, Compression.None);
  view.setUint8(98, Compression.None);
  view.setUint8(99, tileType);
  view.setUint8(100, minZoom);
  view.setUint8(101, maxZoom);
  const [west, south, east, north] = bbox;
  view.setInt32(102, Math.round(west * 1e7), true);
  view.setInt32(106, Math.round(south * 1e7), true);
  view.setInt32(110, Math.round(east * 1e7), true);
  view.setInt32(114, Math.round(north * 1e7), true);
  view.setUint8(118, Math.round((minZoom + maxZoom) / 2));
  const centerLon = west <= east ? (west + east) / 2 : ((west + east + 360) / 2 + 540) % 360 - 180;
  view.setInt32(119, Math.round(centerLon * 1e7), true);
  view.setInt32(123, Math.round((south + north) / 2 * 1e7), true);
  return bytes;
}

export function createPmtilesArchive({ plan, tiles } = {}) {
  if (!plan || !Array.isArray(plan.tiles)) throw new Error("map_tiles: plan is required");
  if (!Array.isArray(tiles) || tiles.length !== plan.tiles.length) throw new Error("map_tiles: fetched tile count does not match plan");
  let offset = 0;
  const directoryEntries = [];
  const tileBuffers = tiles.map((value, index) => {
    const data = asBuffer(value?.data ?? value);
    if (!data.length || data.length > MAX_TILE_BYTES) throw new Error(`map_tiles: tile ${index} has invalid byte length ${data.length}`);
    directoryEntries.push({ tileId: plan.tiles[index].tileId, offset, length: data.length, runLength: 1 });
    offset += data.length;
    return data;
  });
  const directory = serializeDirectory(directoryEntries);
  if (PMTILES_HEADER_BYTES + directory.length > PMTILES_INITIAL_RANGE_BYTES) {
    throw new Error("map_tiles: root directory exceeds the PMTiles initial range; reduce bbox/zoom/maxTiles");
  }
  const metadata = jsonBytes({
    name: `${plan.sourceId} offline extract`,
    description: `Bounded offline tile extract ${plan.planSha256}`,
    attribution: plan.rights.attribution,
    bounds: plan.bbox,
    minzoom: plan.minZoom,
    maxzoom: plan.maxZoom,
    vector_layers: plan.kind === "vector" ? ["earth", "landuse", "natural", "water", "roads", "buildings", "places"].map((id) => ({ id, fields: {} })) : undefined,
  });
  const source = sourceDefinition(plan.sourceId);
  const header = headerBytes({ rootLength: directory.length, metadataLength: metadata.length, tileDataLength: offset, tileCount: tiles.length, tileType: source.tileType, minZoom: plan.minZoom, maxZoom: plan.maxZoom, bbox: plan.bbox });
  return Buffer.concat([header, directory, metadata, ...tileBuffers]);
}

function createStyle(plan) {
  const vector = plan.kind === "vector";
  const source = vector
    ? { type: "vector", url: "pmtiles://__PMTILES_URL__", attribution: plan.rights.attribution, minzoom: plan.minZoom, maxzoom: plan.maxZoom }
    : { type: "raster", url: "pmtiles://__PMTILES_URL__", attribution: plan.rights.attribution, tileSize: 256, minzoom: plan.minZoom, maxzoom: plan.maxZoom };
  const layers = vector ? [
    { id: "map-background", type: "background", paint: { "background-color": "#101827" } },
    { id: "map-land", type: "fill", source: "basemap", "source-layer": "earth", paint: { "fill-color": "#243647" } },
    { id: "map-landuse", type: "fill", source: "basemap", "source-layer": "landuse", paint: { "fill-color": "#2F4858", "fill-opacity": 0.55 } },
    { id: "map-water", type: "fill", source: "basemap", "source-layer": "water", paint: { "fill-color": "#173B59" } },
    { id: "map-roads", type: "line", source: "basemap", "source-layer": "roads", paint: { "line-color": "#9EB6C4", "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 12, 3] } },
  ] : [
    { id: "map-background", type: "background", paint: { "background-color": "#101827" } },
    { id: "map-satellite", type: "raster", source: "basemap", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } },
  ];
  return {
    version: 8,
    name: `${plan.sourceId} offline treatment style`,
    metadata: {
      "wassup-doc:offline": true,
      "wassup-doc:planSha256": plan.planSha256,
      "wassup-doc:rights": plan.rights,
      "wassup-doc:labelFontAsset": "__LABEL_FONT_URL__",
    },
    sprite: "__SPRITE_URL__",
    sources: { basemap: source },
    layers,
    transition: { duration: 0, delay: 0 },
  };
}

function resolveInside(root, relative, label) {
  if (!relative || path.isAbsolute(relative)) throw new Error(`map_tiles: ${label} must be project-relative`);
  const base = path.resolve(root), target = path.resolve(base, ...String(relative).replaceAll("\\", "/").split("/"));
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`map_tiles: ${label} escapes the project root`);
  return target;
}

function tileUrl(requestRow, source, env) {
  let url = source.urlTemplate.replaceAll("{z}", String(requestRow.z)).replaceAll("{x}", String(requestRow.x)).replaceAll("{y}", String(requestRow.y));
  if (source.requiresCredential) {
    const credential = String(env?.[source.requiresCredential] || "").trim();
    if (!credential) throw new Error(`map_tiles: ${source.requiresCredential} is required for ${source.id}`);
    url = url.replaceAll(`{${source.requiresCredential}}`, encodeURIComponent(credential));
  }
  return url;
}

async function defaultFetchTile(requestRow, { source, env }) {
  const url = tileUrl(requestRow, source, env);
  const response = await request(url, { headers: { accept: source.kind === "vector" ? "application/vnd.mapbox-vector-tile" : "image/*" } }, 30_000);
  const bytes = asBuffer(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_TILE_BYTES) throw new Error(`map_tiles: provider returned ${bytes.length} bytes for ${safeUrl(url)}`);
  return bytes;
}

function registeredAsset(root, file, role, rights) {
  const bytes = fs.readFileSync(file);
  return { role, file: path.relative(root, file).replaceAll("\\", "/"), sha256: sha256(bytes), bytes: bytes.length, rights: { ...rights } };
}

/**
 * Acquisition-time only. The default path is networked and credentialed; tests pass fetchTile.
 * All output is staged and atomically renamed after hashes and rights are recorded.
 */
export async function acquireMapTileBundle({
  root = process.cwd(), episode, bundleId, params = {}, assetDir,
  fetchTile = null, env = process.env, fontSource = "fonts/SpaceGrotesk-Variable.woff2", fontBytes = null,
  maxTiles = DEFAULT_MAX_TILES, recordInvocation = fetchTile == null,
} = {}) {
  const episodeId = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episodeId)) throw new Error("map_tiles: episode must be EP###");
  const safeBundle = cleanId(bundleId, "bundleId");
  const sourceId = params.sourceId || params.basemap || "protomaps";
  const plan = buildMapTileRequestPlan({ bbox: params.bbox, minZoom: params.minZoom, maxZoom: params.maxZoom, sourceId, maxTiles });
  const source = sourceDefinition(sourceId);
  const relativeParent = assetDir || `assets/${episodeId}/maps`;
  const parent = resolveInside(root, relativeParent, "assetDir");
  const finalDir = path.join(parent, safeBundle);
  if (fs.existsSync(finalDir)) throw new Error(`map_tiles: bundle already exists: ${path.relative(root, finalDir)}`);
  fs.mkdirSync(parent, { recursive: true });
  const staging = fs.mkdtempSync(path.join(parent, `.${safeBundle}-`));
  let dispatch = null;
  const fetcher = fetchTile || defaultFetchTile;
  try {
    if (!fetchTile) {
      dispatch = reserveProviderDispatch(root, {
        provider: source.provider,
        model: source.id,
        endpoint: new URL(source.urlTemplate).pathname,
        scope: "project-provider-endpoint",
        scopeIdHash: scopeIdHash(plan.planSha256),
        contract: "map-tile-acquisition-v1",
        ttlMs: 10 * 60_000,
      });
      if (!dispatch.acquired) throw new Error(`map_tiles: provider circuit active until ${dispatch.nextEligibleAt || "unknown"}`);
    }
    const fetched = [];
    for (const row of plan.tiles) fetched.push(asBuffer(await fetcher(row, { plan, source, env })));
    const archive = createPmtilesArchive({ plan, tiles: fetched });
    const pmtilesFile = path.join(staging, "basemap.pmtiles");
    const styleFile = path.join(staging, "style.json");
    const spriteDir = path.join(staging, "sprites"), glyphDir = path.join(staging, "glyphs");
    fs.mkdirSync(spriteDir, { recursive: true });
    fs.mkdirSync(glyphDir, { recursive: true });
    fs.writeFileSync(pmtilesFile, archive);
    fs.writeFileSync(styleFile, jsonBytes(createStyle(plan)));
    fs.writeFileSync(path.join(spriteDir, "sprite.json"), "{}\n", "utf8");
    fs.writeFileSync(path.join(spriteDir, "sprite.png"), TRANSPARENT_PNG);
    const fontData = fontBytes == null ? fs.readFileSync(resolveInside(root, fontSource, "fontSource")) : asBuffer(fontBytes);
    if (!fontData.length) throw new Error("map_tiles: label font asset is empty");
    fs.writeFileSync(path.join(glyphDir, "LabelFont.woff2"), fontData);
    const assets = [
      registeredAsset(staging, pmtilesFile, "pmtiles", plan.rights),
      registeredAsset(staging, styleFile, "style", plan.rights),
      registeredAsset(staging, path.join(spriteDir, "sprite.json"), "sprite-json", plan.rights),
      registeredAsset(staging, path.join(spriteDir, "sprite.png"), "sprite-image", plan.rights),
      registeredAsset(staging, path.join(glyphDir, "LabelFont.woff2"), "glyph-font", plan.rights),
    ];
    const finalPrefix = path.relative(root, finalDir).replaceAll("\\", "/");
    const registered = assets.map((asset) => ({ ...asset, file: `${finalPrefix}/${asset.file}` }));
    const registeredByRole = Object.fromEntries(registered.map((asset) => [asset.role, asset]));
    const manifest = {
      schemaVersion: 1,
      kind: "registered-map-bundle",
      episode: episodeId,
      bundleId: safeBundle,
      plan,
      rights: { ...plan.rights },
      assets: registered,
      rendererParams: {
        pmtilesFile: `${finalPrefix}/basemap.pmtiles`,
        pmtilesSha256: registeredByRole.pmtiles.sha256,
        styleFile: `${finalPrefix}/style.json`,
        styleSha256: registeredByRole.style.sha256,
        spriteJsonFile: `${finalPrefix}/sprites/sprite.json`,
        spriteJsonSha256: registeredByRole["sprite-json"].sha256,
        spritePngFile: `${finalPrefix}/sprites/sprite.png`,
        spritePngSha256: registeredByRole["sprite-image"].sha256,
        glyphFontFile: `${finalPrefix}/glyphs/LabelFont.woff2`,
        glyphFontSha256: registeredByRole["glyph-font"].sha256,
        attribution: plan.rights.attribution,
      },
    };
    manifest.registrationSha256 = sha256(JSON.stringify(manifest));
    fs.writeFileSync(path.join(staging, "manifest.json"), jsonBytes(manifest));
    renameWithRetry(staging, finalDir, {removeSourceOnFailure: true});
    if (recordInvocation) logInvocation({ tool: "map_tiles", args: [episodeId, safeBundle, source.id, plan.planSha256], exitCode: 0, outputSummary: `registered ${plan.tiles.length} offline map tiles`, metadata: { planSha256: plan.planSha256, registrationSha256: manifest.registrationSha256 } });
    return { directory: finalPrefix, manifestFile: `${finalPrefix}/manifest.json`, manifest };
  } catch (error) {
    if (!fetchTile && [403, 429].includes(Number(error?.status))) {
      recordProviderBackoff(root, { provider: source.provider, model: source.id, endpoint: new URL(source.urlTemplate).pathname, scope: "project-provider-endpoint", scopeIdHash: scopeIdHash(plan.planSha256), classification: Number(error.status) === 429 ? "rate-limited" : "permission-blocked", status: Number(error.status), retryAfterMs: Number(error.retryAfterMs || 0), source: "map-tile-acquisition" });
    }
    if (recordInvocation) logInvocation({ tool: "map_tiles", args: [episodeId, safeBundle, source.id, plan.planSha256], exitCode: 1, outputSummary: `failed: ${error?.message || error}` });
    throw error;
  } finally {
    if (dispatch?.acquired) releaseProviderDispatch(root, dispatch.dispatchId);
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  }
}

export const acquireMapTiles = acquireMapTileBundle;
