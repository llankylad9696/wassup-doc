import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assembleGeodataBundle, verifyGeodataBundleManifest } from "./geodata_bundle.mjs";
import { GeodataError, boundsForNaturalEarthRegions, choroplethRegionIdentity, fetchNaturalEarthLayer, resolveWikidataPlace } from "./geodata_adapters.mjs";

const text = value => String(value ?? "").trim();
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const list = value => Array.isArray(value) ? value : [];
const safeId = value => text(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "beat";
const COORDINATE_CRS = "OGC:CRS84";
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function coordinate(row) {
  const value = row?.coordinate || row?.coordinates || row?.location || row;
  if (Array.isArray(value) && value.length >= 2) return [Number(value[0]), Number(value[1])];
  if (Number.isFinite(Number(value?.lon)) && Number.isFinite(Number(value?.lat))) return [Number(value.lon), Number(value.lat)];
  if (Number.isFinite(Number(value?.longitude)) && Number.isFinite(Number(value?.latitude))) return [Number(value.longitude), Number(value.latitude)];
  return null;
}

function mapKindFor(input, coords) {
  const explicit = text(input?.mapKind || input?.treatmentId || input?.desiredTreatment);
  if (["map-locator", "map-route", "map-choropleth", "globe-corridor"].includes(explicit)) return explicit;
  const signalText = JSON.stringify(input || {}).toLowerCase();
  if (signalText.includes("choropleth") || signalText.includes("regional comparison") || list(input?.regions).length) return "map-choropleth";
  if (signalText.includes("globe") || signalText.includes("global") || signalText.includes("corridor")) return "globe-corridor";
  if (coords.length >= 2 || /\b(route|journey|travel|movement|from|to)\b/.test(signalText)) return "map-route";
  return "map-locator";
}

function authoredPlaceRows(input) {
  const rows = [
    ...list(input?.places), ...list(input?.locations), ...list(input?.geoPoints),
    ...list(input?.s06EvidenceRows).flatMap(row => [row?.place, row?.location, row?.from, row?.to, row?.origin, row?.destination].filter(Boolean)),
  ];
  for (const key of ["place", "location", "from", "to", "origin", "destination"]) if (input?.[key]) rows.push(input[key]);
  return rows.filter(Boolean);
}

function authoredRegions(input) {
  return list(input?.regions).length ? list(input.regions) : list(input?.s06EvidenceRows)
    .map(row => ({ id: row?.id || row?.iso || row?.iso_a3 || row?.isoA3 || row?.iso_3166_2 || row?.postal, label: row?.label || row?.name, value: row?.value ?? row?.amount ?? row?.number, sourceLine: row?.sourceLine || row?.claimText || row?.text }))
    .filter(row => text(row.id));
}

function tileParamsFor(input, coords, regionBounds = null) {
  if (object(input?.mapTileParams)) return input.mapTileParams;
  if (!coords.length && !regionBounds) return null;
  const lons = regionBounds ? [regionBounds[0], regionBounds[2]] : coords.map(row => Number(row[0]));
  const lats = regionBounds ? [regionBounds[1], regionBounds[3]] : coords.map(row => Number(row[1]));
  const pad = 0.25;
  return {
    sourceId: text(input?.mapSourceId || "nasa-blue-marble"),
    bbox: [Math.max(-180, Math.min(...lons) - pad), Math.max(-90, Math.min(...lats) - pad), Math.min(180, Math.max(...lons) + pad), Math.min(90, Math.max(...lats) + pad)],
    minZoom: Number.isInteger(Number(input?.mapMinZoom)) ? Number(input.mapMinZoom) : 0,
    maxZoom: Number.isInteger(Number(input?.mapMaxZoom)) ? Number(input.mapMaxZoom) : 0,
  };
}

/**
 * Acquisition-time owner for map treatments. It resolves named places against the authored S06
 * evidence, assembles one hash-bound Natural Earth/PMTiles bundle, and returns planner input with
 * the bundle binding. Ambiguous Wikidata names are typed and returned as ineligible rather than
 * widened or guessed.
 */
export async function prepareGeodataForBeat({ root = process.cwd(), episode, allocationId, input = {}, assetDir = null, fetchJson = null, naturalEarth = {}, landGeoJson = null, adminGeoJson = null, fetchTile = null, fontBytes = null } = {}) {
  const existingManifestFile = text(input?.geodataBinding?.bundleFile || input?.geodataBinding?.manifestFile);
  if (existingManifestFile && fs.existsSync(path.resolve(root, existingManifestFile))) {
    const existingManifest = JSON.parse(fs.readFileSync(path.resolve(root, existingManifestFile), "utf8"));
    verifyGeodataBundleManifest(root, existingManifest);
    const existingBeat = existingManifest.beats?.find(row => row.id === text(allocationId));
    if (mapKindFor(input, list(input?.coordinates)) === "map-choropleth" && (!existingBeat?.mapTiles || !existingBeat?.wideCamera || !existingBeat?.targetCamera)) {
      throw new GeodataError("geodata_bundle_stale", "Existing choropleth bundle lacks tiles or cameras");
    }
    return {
      ...input,
      ...(existingBeat?.treatmentId === "map-choropleth" ? {
        ...existingBeat.mapTiles.rendererParams,
        regions: existingBeat.regions,
        regionIdProperty: existingBeat.regionIdProperty,
        regionsGeoJsonFile: existingBeat.regionsGeoJsonFile,
        regionsGeoJsonSha256: existingBeat.regionsGeoJsonSha256,
        wideCamera: input.wideCamera || existingBeat.wideCamera,
        targetCamera: input.targetCamera || existingBeat.targetCamera,
        mapTiles: existingBeat.mapTiles,
      } : {}),
      coordinateCrs: input.coordinateCrs ?? COORDINATE_CRS,
      geodataBinding: {
        ...(input.geodataBinding || {}),
        bundleFile: existingManifestFile.replaceAll("\\", "/"),
        manifestSha256: existingManifest.registrationSha256,
        sha256: sha256File(path.resolve(root, existingManifestFile)),
      },
    };
  }
  const rows = authoredPlaceRows(input);
  const directCoords = list(input?.coordinates).map(coordinate).filter(Boolean);
  const places = [];
  for (const row of rows) {
    const value = typeof row === "string" ? { label: row } : row;
    const label = text(value?.label || value?.name || value?.place || value?.location || value?.title);
    const found = coordinate(value);
    if (found && (value?.sourceUrl || value?.qid || label)) {
      places.push({ label: label || "sourced place", coordinate: found, qid: value?.qid, sourceUrl: value?.sourceUrl || value?.url });
      continue;
    }
    if (!label) continue;
    places.push(await resolveWikidataPlace(label, { root, fetchJson, searchResponse: value?.searchResponse, entityResponses: value?.entityResponses }));
  }
  const coordinates = [...directCoords, ...places.map(row => [Number(row.lon ?? row.coordinate?.[0]), Number(row.lat ?? row.coordinate?.[1])]).filter(row => row.every(Number.isFinite))];
  const mapKind = mapKindFor(input, coordinates);
  const regions = authoredRegions(input);
  if (!coordinates.length && mapKind !== "map-choropleth") throw new GeodataError("geodata_coordinates_missing", `Map beat ${text(allocationId)} has no sourced coordinates`);
  if (mapKind === "map-choropleth" && !regions.length) throw new GeodataError("geodata_regions_missing", `Choropleth beat ${text(allocationId)} has no sourced regions`);
  let resolvedAdmin = adminGeoJson;
  let regionBounds = null;
  if (mapKind === "map-choropleth" && !coordinates.length && !object(input?.mapTileParams)) {
    const identity = choroplethRegionIdentity(regions, input.regionIdProperty || "ISO_A3");
    resolvedAdmin ||= naturalEarth.admin?.geojson || (naturalEarth.admin?.type === "FeatureCollection" ? naturalEarth.admin : null);
    resolvedAdmin ||= (await fetchNaturalEarthLayer(identity.layer, { root, fetchJson })).geojson;
    regionBounds = boundsForNaturalEarthRegions(regions, resolvedAdmin, identity.regionIdProperty);
  }
  const id = `s21-${safeId(allocationId)}`;
  const relativeDir = assetDir || `assets/${String(episode).toUpperCase()}/maps`;
  const manifestFile = `${relativeDir}/${id}/manifest.json`.replaceAll("\\", "/");
  let bundle;
  const manifestPath = path.resolve(root, manifestFile);
  if (fs.existsSync(manifestPath)) {
    bundle = { manifestFile, manifest: JSON.parse(fs.readFileSync(manifestPath, "utf8")), directory: path.posix.dirname(manifestFile) };
    verifyGeodataBundleManifest(root, bundle.manifest);
  } else {
    bundle = await assembleGeodataBundle({
      root, episode, bundleId: id, assetDir: relativeDir,
      beats: [{ id: text(allocationId), mapKind, places, coordinates, regions, regionIdProperty: input.regionIdProperty, valueKey: input.valueKey }],
      naturalEarth, landGeoJson, adminGeoJson: resolvedAdmin, fetchJson, mapTileParams: tileParamsFor(input, coordinates, regionBounds), fetchTile, fontBytes,
    });
  }
  const beat = bundle.manifest.beats?.find(row => row.id === text(allocationId)) || bundle.manifest.beats?.[0];
  return {
    ...input,
    ...(beat?.mapTiles?.rendererParams || {}),
    mapKind,
    coordinateCrs: COORDINATE_CRS,
    coordinates: beat?.coordinates || coordinates,
    places: beat?.places || places,
    ...(regions.length ? {
      regions: beat.regions,
      regionIdProperty: beat.regionIdProperty,
      regionsGeoJsonFile: beat.geodataBinding?.regionsFile,
      regionsGeoJsonSha256: beat.regionsGeoJsonSha256,
      wideCamera: input.wideCamera || beat.wideCamera,
      targetCamera: input.targetCamera || beat.targetCamera,
      mapTiles: beat.mapTiles,
    } : {}),
    geodataBinding: {
      ...(input.geodataBinding || {}),
      bundleFile: bundle.manifestFile,
      directory: bundle.directory,
      manifestSha256: bundle.manifest.registrationSha256,
      sha256: sha256File(path.resolve(root, bundle.manifestFile)),
    },
  };
}

export { mapKindFor, authoredPlaceRows, authoredRegions, tileParamsFor };
