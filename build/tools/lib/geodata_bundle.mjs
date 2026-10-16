import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";
import { acquireMapTileBundle } from "./map_tiles.mjs";
import {
  GeodataError,
  NATURAL_EARTH_RIGHTS,
  WIKIDATA_RIGHTS,
  fetchNaturalEarthLayer,
  boundsForNaturalEarthRegions,
  choroplethRegionIdentity,
  joinNaturalEarthRegions,
  naturalEarthSourceUrl,
  rasterizeNaturalEarthLand,
  registerGeodataAsset,
} from "./geodata_adapters.mjs";

const text = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
const safeId = value => {
  const id = text(value);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) throw new GeodataError("geodata_bundle_id_invalid", `Invalid geodata bundle id ${JSON.stringify(value)}`);
  return id;
};
const relativeInside = (root, relative, label) => {
  if (!relative || path.isAbsolute(relative) || String(relative).split(/[\\/]/).includes("..")) throw new GeodataError("geodata_path_invalid", `${label} must be project-relative`);
  const base = path.resolve(root), target = path.resolve(base, ...String(relative).replaceAll("\\", "/").split("/"));
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new GeodataError("geodata_path_invalid", `${label} escapes project root`);
  return target;
};
const atomicWrite = (file, bytes) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, bytes);
  renameWithRetry(temporary, file, {removeSourceOnFailure: true});
};

function coordinateOf(place) {
  const coordinate = place?.coordinate || place?.coordinates || place;
  if (Array.isArray(coordinate) && coordinate.length >= 2) {
    const lon = Number(coordinate[0]), lat = Number(coordinate[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return [lon, lat];
  }
  const lat = Number(place?.lat), lon = Number(place?.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return [lon, lat];
  throw new GeodataError("geodata_coordinate_invalid", `Map place ${text(place?.label || place?.qid || "unknown")} has no valid coordinate`);
}

function normalizePlace(place, index) {
  const coordinate = coordinateOf(place);
  const label = text(place?.label || place?.name);
  if (!label) throw new GeodataError("geodata_label_missing", `Map place at index ${index} has no label`);
  if (!text(place?.sourceUrl) && !text(place?.qid)) throw new GeodataError("geodata_source_missing", `Map place ${label} has no source URL or Wikidata QID`);
  return {
    label,
    coordinate,
    qid: text(place?.qid) || null,
    sourceUrl: text(place?.sourceUrl) || (place?.qid ? `https://www.wikidata.org/entity/${text(place.qid).toUpperCase()}` : null),
    rights: { ...(place?.rights || WIKIDATA_RIGHTS) },
  };
}

function camerasForBounds(bounds) {
  const [west, south, east, north] = bounds;
  const center = [(west + east) / 2, (south + north) / 2];
  const merc = lat => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360));
  const xSpan = Math.max((east - west) / 360, 1 / 4096);
  const ySpan = Math.max((merc(north) - merc(south)) / (2 * Math.PI), 1 / 4096);
  const zoom = Math.max(0, Math.min(12, Math.log2(Math.min(.68 * 1920 / (512 * xSpan), .68 * 1080 / (512 * ySpan)))));
  return {
    wideCamera: { center, zoom: Math.max(0, zoom - .7), bearing: 0, pitch: 0 },
    targetCamera: { center, zoom, bearing: 0, pitch: 0 },
  };
}

function mapBeat(beat, naturalEarth, mapTilesManifest) {
  const kind = text(beat?.mapKind || beat?.treatmentId || beat?.kind);
  if (!["map-locator", "map-route", "map-choropleth", "globe-corridor"].includes(kind)) throw new GeodataError("geodata_treatment_invalid", `Unsupported geodata treatment ${JSON.stringify(kind)}`);
  const places = Array.isArray(beat?.places) ? beat.places.map(normalizePlace) : [];
  const coordinates = Array.isArray(beat?.coordinates) ? beat.coordinates.map(coordinateOf) : places.map(place => place.coordinate);
  if (kind !== "map-choropleth" && !coordinates.length) throw new GeodataError("geodata_coordinates_missing", `Map beat ${text(beat?.id)} has no coordinates`);
  const row = { id: text(beat?.id), treatmentId: kind, title: text(beat?.title), coordinates, places };
  if (kind === "map-choropleth") {
    if (!Array.isArray(beat?.regions) || !beat.regions.length) throw new GeodataError("geodata_regions_missing", `Choropleth beat ${row.id} has no sourced regions`);
    const identity = choroplethRegionIdentity(beat.regions, beat.regionIdProperty || "ISO_A3");
    row.regions = joinNaturalEarthRegions(beat.regions, naturalEarth, { regionIdProperty: identity.regionIdProperty, valueKey: beat.valueKey || "value" });
    row.regionsGeoJsonFile = "regions.geojson";
    row.regionIdProperty = identity.regionIdProperty;
    const bounds = boundsForNaturalEarthRegions(beat.regions, naturalEarth, identity.regionIdProperty);
    Object.assign(row, camerasForBounds(bounds), {
      ...(beat.wideCamera ? { wideCamera: beat.wideCamera } : {}),
      ...(beat.targetCamera ? { targetCamera: beat.targetCamera } : {}),
    });
  }
  if (kind === "globe-corridor" && !text(beat.textureFile)) row.textureFile = "natural-earth-land.png";
  else if (kind === "globe-corridor") row.textureFile = text(beat.textureFile);
  if (mapTilesManifest) {
    row.mapTiles = {
      directory: mapTilesManifest.directory,
      bundleFile: mapTilesManifest.manifestFile,
      manifestFile: mapTilesManifest.manifestFile,
      manifestSha256: mapTilesManifest.manifest.registrationSha256,
      rendererParams: mapTilesManifest.manifest.rendererParams,
      ...mapTilesManifest.manifest.rendererParams,
    };
    // treatment_planner's availability guard intentionally accepts only a bundle/file binding;
    // keep that compatibility field explicit instead of making it infer a nested shape.
    row.geodataBinding = {
      bundleFile: mapTilesManifest.manifestFile,
      manifestSha256: mapTilesManifest.manifest.registrationSha256,
      directory: mapTilesManifest.directory,
    };
  }
  return row;
}

/**
 * Assemble a hash-bound, per-beat geodata bundle. Network acquisition is injectable for tests;
 * when fetchers are omitted, Wikidata/Natural Earth/tile calls use their normal bounded provider
 * clients and ledger path. This function writes only to the caller-provided assetDir.
 */
export async function assembleGeodataBundle({
  root = process.cwd(), episode, bundleId, beats = [], assetDir = null, naturalEarth = {}, landGeoJson = null,
  adminGeoJson = null, adminLayer = "admin-0-countries", fetchJson = null, mapTileParams = null, fetchTile = null,
  fontBytes = null, includeManifestFile = true,
} = {}) {
  const episodeId = text(episode).toUpperCase();
  if (!/^EP\d{3}$/.test(episodeId)) throw new GeodataError("geodata_episode_invalid", "episode must be EP###");
  const id = safeId(bundleId);
  if (!Array.isArray(beats) || !beats.length) throw new GeodataError("geodata_beats_missing", "at least one map beat is required");
  const relativeRoot = assetDir || `assets/${episodeId}/maps`;
  const bundleRelative = `${relativeRoot}/${id}`;
  const bundleDir = relativeInside(root, bundleRelative, "assetDir");
  if (fs.existsSync(bundleDir)) throw new GeodataError("geodata_bundle_exists", `geodata bundle already exists: ${bundleRelative}`);
  fs.mkdirSync(bundleDir, { recursive: true });
  try {
    const land = landGeoJson || naturalEarth.land?.geojson || (naturalEarth.land?.type === "FeatureCollection" ? naturalEarth.land : null) || (await fetchNaturalEarthLayer("land", { root, fetchJson }))?.geojson;
    const choropleths = beats.filter(beat => text(beat?.mapKind || beat?.treatmentId || beat?.kind) === "map-choropleth");
    const requiredLayers = [...new Set(choropleths.map(beat => choroplethRegionIdentity(beat.regions, beat.regionIdProperty || "ISO_A3").layer))];
    if (requiredLayers.length > 1) throw new GeodataError("geodata_layers_mixed", "Country and state choropleths need separate geodata bundles");
    const selectedAdminLayer = requiredLayers[0] || adminLayer;
    const admin = adminGeoJson || naturalEarth.admin?.geojson || (naturalEarth.admin?.type === "FeatureCollection" ? naturalEarth.admin : null) || (await fetchNaturalEarthLayer(selectedAdminLayer, { root, fetchJson }))?.geojson;
    if (!land || !admin) throw new GeodataError("geodata_layers_missing", "land and admin Natural Earth layers are required");
    const beatsOut = beats.map(beat => mapBeat({ ...beat, textureFile: "" }, admin, null));
    const raster = await rasterizeNaturalEarthLand(land, { width: 2048, height: 1024, format: "png" });
    const textureFile = path.join(bundleDir, "natural-earth-land.png");
    atomicWrite(textureFile, raster.bytes);
    atomicWrite(path.join(bundleDir, "regions.geojson"), jsonBytes(admin));
    const lifetimeClass = "selected-asset";
    const landAsset = { ...registerGeodataAsset(root, textureFile, "natural-earth-land-texture", NATURAL_EARTH_RIGHTS), sourceUrl: naturalEarthSourceUrl("land"), sourceSha256: raster.sourceSha256, lifetimeClass };
    const regionsAsset = { ...registerGeodataAsset(root, path.join(bundleDir, "regions.geojson"), "natural-earth-regions", NATURAL_EARTH_RIGHTS), sourceUrl: naturalEarthSourceUrl(selectedAdminLayer), sourceSha256: sha256(jsonBytes(admin)), lifetimeClass };
    const assets = [
      landAsset,
      regionsAsset,
    ];
    let mapTiles = null;
    const effectiveTileParams = mapTileParams || (choropleths.length ? (() => {
      const bounds = choropleths.map(beat => boundsForNaturalEarthRegions(beat.regions, admin, choroplethRegionIdentity(beat.regions, beat.regionIdProperty || "ISO_A3").regionIdProperty));
      return { sourceId: "nasa-blue-marble", bbox: [Math.min(...bounds.map(b => b[0])), Math.min(...bounds.map(b => b[1])), Math.max(...bounds.map(b => b[2])), Math.max(...bounds.map(b => b[3]))], minZoom: 0, maxZoom: 0 };
    })() : null);
    if (effectiveTileParams) {
      mapTiles = await acquireMapTileBundle({
        root, episode: episodeId, bundleId: "tiles", assetDir: bundleRelative,
        params: effectiveTileParams, fetchTile, fontBytes, recordInvocation: fetchTile == null,
      });
      for (const asset of mapTiles.manifest.assets) assets.push({ ...asset, rights: { ...(asset.rights || {}) }, lifetimeClass });
      assets.push({ role: "map-tile-manifest", file: mapTiles.manifestFile, sha256: sha256(jsonBytes(mapTiles.manifest)), bytes: jsonBytes(mapTiles.manifest).length, rights: { ...(mapTiles.manifest.rights || {}) }, lifetimeClass });
    }
    const manifestFile = `${bundleRelative}/manifest.json`.replaceAll("\\", "/");
    for (const [index, beat] of beats.entries()) beatsOut[index] = mapBeat({ ...beat, textureFile: "" }, admin, mapTiles);
    for (const beat of beatsOut) if (beat.treatmentId === "globe-corridor") beat.textureFile = `${bundleRelative}/natural-earth-land.png`.replaceAll("\\", "/");
    for (const beat of beatsOut) {
      beat.geodataBinding = {
        ...(beat.geodataBinding || {}),
        bundleFile: manifestFile,
        directory: bundleRelative.replaceAll("\\", "/"),
        landFile: `${bundleRelative}/natural-earth-land.png`.replaceAll("\\", "/"),
        regionsFile: `${bundleRelative}/regions.geojson`.replaceAll("\\", "/"),
      };
      if (beat.treatmentId === "map-choropleth") {
        beat.regionsGeoJsonFile = beat.geodataBinding.regionsFile;
        beat.regionsGeoJsonSha256 = regionsAsset.sha256;
      }
    }
    const rights = {
      wikidata: { ...WIKIDATA_RIGHTS },
      naturalEarth: { ...NATURAL_EARTH_RIGHTS },
      mapTiles: mapTiles?.manifest?.rights || null,
    };
    const attribution = [...new Set([
      WIKIDATA_RIGHTS.attribution, NATURAL_EARTH_RIGHTS.attribution, mapTiles?.manifest?.rights?.attribution,
    ].filter(Boolean))].join("; ");
    const manifest = {
      schemaVersion: 1,
      kind: "registered-geodata-bundle",
      lifetimeClass: "selected-asset",
      episode: episodeId,
      bundleId: id,
      attribution,
      rights,
      layers: {
        land: { file: `${bundleRelative}/natural-earth-land.png`, sourceUrl: naturalEarthSourceUrl("land"), sourceSha256: raster.sourceSha256, rights: { ...NATURAL_EARTH_RIGHTS } },
        regions: { file: `${bundleRelative}/regions.geojson`, sourceUrl: naturalEarthSourceUrl(selectedAdminLayer), sourceSha256: sha256(jsonBytes(admin)), rights: { ...NATURAL_EARTH_RIGHTS } },
      },
      assets,
      beats: beatsOut,
      mapTiles: mapTiles ? { directory: mapTiles.directory, manifestFile: mapTiles.manifestFile, registrationSha256: mapTiles.manifest.registrationSha256 } : null,
    };
    manifest.registrationSha256 = sha256(jsonBytes(manifest));
    if (includeManifestFile) atomicWrite(path.join(root, manifestFile), jsonBytes(manifest));
    return { directory: bundleRelative.replaceAll("\\", "/"), manifestFile, manifest };
  } catch (error) {
    fs.rmSync(bundleDir, { recursive: true, force: true });
    throw error;
  }
}

export function verifyGeodataBundleManifest(root, manifest) {
  if (!manifest || manifest.kind !== "registered-geodata-bundle" || !/^[a-f0-9]{64}$/i.test(text(manifest.registrationSha256))) throw new GeodataError("geodata_manifest_invalid", "geodata manifest registration hash is missing");
  const copy = { ...manifest };
  delete copy.registrationSha256;
  if (sha256(jsonBytes(copy)) !== String(manifest.registrationSha256).toLowerCase()) throw new GeodataError("geodata_manifest_hash_mismatch", "geodata manifest registration hash does not verify");
  if (!text(manifest.attribution)) throw new GeodataError("geodata_attribution_missing", "geodata manifest attribution is required");
  for (const asset of manifest.assets || []) {
    const file = relativeInside(root, asset.file, "manifest asset");
    const actual = registerGeodataAsset(root, file, asset.role, asset.rights);
    if (actual.sha256 !== String(asset.sha256).toLowerCase()) throw new GeodataError("geodata_asset_hash_mismatch", `geodata asset hash does not verify: ${asset.file}`);
    if (!asset.rights?.license || !asset.rights?.attribution) throw new GeodataError("geodata_rights_missing", `geodata asset rights are incomplete: ${asset.file}`);
  }
  return true;
}

export const createGeodataBundle = assembleGeodataBundle;
export const assembleMapBundle = assembleGeodataBundle;
