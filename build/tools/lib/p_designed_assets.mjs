import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assembleGeodataBundle, verifyGeodataBundleManifest} from "./geodata_bundle.mjs";
import {canonicalHash, canonicalJson} from "./data_source_router.mjs";
import {validateTreatmentParams} from "./treatment_registry.mjs";
import {validateCatalogAdoptedParams} from "../../treatments/catalog_adopted.mjs";
import {validateParams as validateComparisonParams} from "../../treatments/comparison.mjs";
import {DESIGNED_PROVENANCE, isDesignedCandidateId} from "./designed_candidate.mjs";

const MAPS = new Set(["map-locator", "map-route", "map-choropleth", "globe-corridor"]);
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const parameters = beat => Object.fromEntries((beat.parameterOptions || []).map(row => [row.name, row.value]));
const options = params => Object.entries(params).map(([name, value]) => ({name, value}));
const safeRelative = (root, relative) => {
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(base + path.sep)) throw new TypeError("designed asset path escapes project root");
  return target;
};
const boxOf = points => {
  if (!points.length || points.some(point => !Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value)))) throw new TypeError("map coordinates are missing or invalid");
  const lon = points.map(point => point[0]), lat = points.map(point => point[1]);
  return [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)];
};
const centerOf = box => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
// Camera framing for a 1920x1080 MapLibre canvas on 256 px tiles. The tile pyramid must cover what the cameras can see (the wide shot and the
// target shot, with margin); a pyramid sized only to the points leaves a postage-stamp map on an empty background. Zoom is capped so the
// request stays far below the 512-tile plan limit and the live fetch stays bounded.
const VIEWPORT = {width: 1920, height: 1080, tile: 256}, MIN_TARGET_ZOOM = 2, MAX_TARGET_ZOOM = 6, WIDE_ZOOM_STEPS = 1, TILE_MARGIN = 2.2, FIT_MARGIN = 1.6;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const framingFor = points => {
  const box = boxOf(points), center = centerOf(box), spanLon = box[2] - box[0], spanLat = box[3] - box[1];
  const needLon = Math.max(1, spanLon * FIT_MARGIN, spanLat * FIT_MARGIN * VIEWPORT.width / VIEWPORT.height);
  const zoom = clamp(Math.floor(Math.log2(VIEWPORT.width / VIEWPORT.tile * 360 / needLon)), MIN_TARGET_ZOOM, MAX_TARGET_ZOOM);
  const width = VIEWPORT.width / VIEWPORT.tile * 360 / 2 ** zoom, height = VIEWPORT.height / VIEWPORT.tile * 360 / 2 ** zoom * Math.cos(center[1] * Math.PI / 180);
  const tileBbox = [Math.max(-180, center[0] - width * TILE_MARGIN / 2), Math.max(-85, center[1] - height * TILE_MARGIN / 2), Math.min(180, center[0] + width * TILE_MARGIN / 2), Math.min(85, center[1] + height * TILE_MARGIN / 2)];
  return {box, center, zoom, wideZoom: Math.max(0, zoom - WIDE_ZOOM_STEPS), tileBbox};
};

/** Materialize a source-free graphic after its P04 bindings have been applied. */
export async function materializeDesignedBeat({root, episodeId, runId, beat, inventory, dataValues = null, registry, geodataOptions = {}, assetBaseDir = `videos/${episodeId}/_work/${runId}/designed`} = {}) {
  const row = inventory?.usable?.find(item => item.candidateId === beat?.candidateId && item.kind === "designed" && item.provenance === DESIGNED_PROVENANCE && item.treatmentOptions?.includes(beat.treatmentId));
  if (!row) throw new TypeError(`designed candidate ${beat?.candidateId} is absent or unqualified in P06 inventory`);
  const registered = registry?.treatments?.find(item => item.id === beat.treatmentId);
  if (!registered) throw new TypeError(`designed treatment ${beat.treatmentId} is not registered`);
  let params = parameters(beat), manifestBytes = "", manifest = null;
  if (!isDesignedCandidateId(beat.candidateId)) throw new TypeError("designed candidate identity is malformed");
  const key = beat.candidateId.slice("designed:".length);
  if (["before-after-wipe", "comparison"].includes(beat.treatmentId)) {
    const opportunities = new Set(beat.opportunityIds || []);
    const pairRow = (dataValues?.values || []).find(value => opportunities.has(value.opportunityId) && value.dataKind === "paired-media" && value.status === "RESOLVED");
    if ((registered.requiredDataKinds || []).includes("paired-states") && !pairRow) throw new TypeError(`designed ${beat.treatmentId} has no resolved P04 paired-media value`);
    if (pairRow) {
      const pair = pairRow.value, rightsReceipt = canonicalHash(pairRow.rights), sourceId = `src-${sha(pair.pageUrl).slice(0, 16)}`;
      if (beat.treatmentId === "before-after-wipe") {
        params = {...params, source: {sourceId, citation: pair.citation, sha256: pair.pageSha256, dateSourceId: sourceId}, states: pair.states.map(state => ({...state, dateSourceId: sourceId, sourceId, citation: pair.citation, rightsReceipt, colorSpace: "srgb", pairId: pair.pairId, subjectId: pair.subjectId || pair.placeId, placeId: pair.placeId, viewpointId: pair.viewpointId})), samePlaceAndAngle: true, pairId: pair.pairId, colorSpace: "srgb", transitionDurationSec: 0.5, transitionEasing: "power1.inOut", label: pair.states.map(state => state.date.slice(0, 4)).join(" / ")};
      } else {
        params = {...params, variant: "before-after", items: pair.states.map(state => ({label: state.label, facts: [`CREDIT: ${pair.citation.slice(0, 63)}`], media: {file: state.file, sha256: state.sha256, rightsReceipt, colorSpace: "srgb", pairId: pair.pairId, subjectId: pair.subjectId || pair.placeId, placeId: pair.placeId, viewpointId: pair.viewpointId, era: state.date.slice(0, 4), width: state.width, height: state.height, credit: pair.citation}})), transitionDurationSec: 0.5, transitionEasing: "power3.inOut"};
      }
    }
  }
  if (MAPS.has(beat.treatmentId)) {
    const points = beat.treatmentId === "map-locator" ? [params.targetCamera?.center] : beat.treatmentId === "map-route" ? params.coordinates : beat.treatmentId === "globe-corridor" ? (params.arcs || []).flatMap(arc => [arc.from, arc.to]) : (params.regions || []).map(region => region.coordinate || region.center).filter(Boolean);
    const framing = framingFor(points), {zoom, wideZoom, center} = framing, bundleId = key; // short path: Windows mkdtemp inside the bundle fails past MAX_PATH
    const mapTileParams = {bbox: framing.tileBbox, minZoom: wideZoom, maxZoom: zoom, sourceId: "nasa-blue-marble"};
    const spec = {candidateId: beat.candidateId, treatmentId: beat.treatmentId, params, dataValueSetHash: dataValues?.dataValueSetHash || null, mapTileParams};
    const bundleFile = `${assetBaseDir}/m/${bundleId}/manifest.json`, specFile = `${assetBaseDir}/m/${bundleId}/design-spec.json`;
    const absoluteManifest = safeRelative(root, bundleFile), absoluteSpec = safeRelative(root, specFile);
    if (fs.existsSync(absoluteManifest) || fs.existsSync(absoluteSpec)) {
      if (!fs.existsSync(absoluteManifest) || !fs.existsSync(absoluteSpec) || JSON.parse(fs.readFileSync(absoluteSpec, "utf8")).specHash !== canonicalHash(spec)) throw new TypeError("existing designed map bundle has a different input identity");
      manifest = JSON.parse(fs.readFileSync(absoluteManifest, "utf8"));
      verifyGeodataBundleManifest(root, manifest);
    } else {
      const rows = new Map((dataValues?.values || []).map(value => [value.valueId, value]));
      const bound = params.dataValueBinding?.valueIds || [];
      const places = points.map((coordinate, index) => {
        const value = rows.get(bound[index]);
        if (beat.treatmentId !== "map-choropleth" && (!value?.provenance?.sourceUrl || !value?.rights)) throw new TypeError(`designed map point ${index} lacks bound P04 source and rights`);
        return {coordinate, label: String(value?.value?.label || params.label || `Region ${index + 1}`), sourceUrl: value?.provenance?.sourceUrl || params.regions?.[index]?.sourceUrl, rights: value?.rights || params.regions?.[index]?.rights};
      });
      const mapBeat = {id: beat.beatId, treatmentId: beat.treatmentId, title: params.title || params.label || beat.beatId, coordinates: points, places: beat.treatmentId === "map-choropleth" ? [] : places, ...(beat.treatmentId === "map-choropleth" ? {regions: params.regions, regionIdProperty: params.regionIdProperty || "ISO_A3"} : {})};
      const built = await assembleGeodataBundle({root, episode: episodeId, bundleId, assetDir: `${assetBaseDir}/m`, beats: [mapBeat], mapTileParams, ...geodataOptions});
      manifest = built.manifest;
      fs.writeFileSync(absoluteSpec, JSON.stringify({specHash: canonicalHash(spec)}) + "\n");
    }
    manifestBytes = fs.readFileSync(absoluteManifest, "utf8");
    const map = manifest.beats.find(item => item.id === beat.beatId) || manifest.beats[0], tile = map?.mapTiles?.rendererParams;
    if (!tile) throw new TypeError("designed map bundle has no tile renderer params");
    params = {...params, ...tile, attribution: manifest.attribution.slice(0, 180), geodataBinding: {bundleFile, sha256: sha(manifestBytes)}, fallbackBehavior: "BLOCK", zoomBounds: {minZoom: 0, maxZoom: 16}};
    if (beat.treatmentId === "map-locator") params = {...params, wideCamera: {center, zoom: wideZoom}, targetCamera: {center: points[0], zoom}};
    if (beat.treatmentId === "map-route") params.zoom = zoom;
    if (beat.treatmentId === "map-choropleth") {
      const regionFile = map.geodataBinding.regionsFile;
      params = {...params, regions: map.regions, regionsGeoJsonFile: regionFile, regionsGeoJsonSha256: sha(fs.readFileSync(safeRelative(root, regionFile))), wideCamera: {center, zoom: wideZoom}, targetCamera: {center, zoom}, regionIdProperty: map.regionIdProperty, legendTitle: params.legendTitle || "Sourced values", sourceLine: params.sourceLine || map.regions.map(region => region.sourceLine).join("; ").slice(0, 240)};
    }
    if (beat.treatmentId === "globe-corridor") params = {...params, textureFile: map.textureFile, textureSha256: sha(fs.readFileSync(safeRelative(root, map.textureFile))), textureAttribution: manifest.rights.naturalEarth.attribution, title: params.title || beat.beatId};
  }
  const errors = validateTreatmentParams(registered, params);
  if (errors.length) throw new TypeError(`designed treatment parameters are invalid: ${errors.join("; ")}`);
  if (beat.treatmentId === "before-after-wipe") {
    const renderer = validateCatalogAdoptedParams("before-after-wipe", params, {beat: {durationSec: Math.max(0, (beat.wordEndMs - beat.wordStartMs) / 1000)}});
    if (!renderer.valid) throw new TypeError(`before-after-wipe renderer parameters are invalid: ${renderer.errors.join("; ")}`);
  }
  if (beat.treatmentId === "comparison") {
    const renderer = validateComparisonParams(params, {beat: {durationSec: Math.max(0, (beat.wordEndMs - beat.wordStartMs) / 1000)}});
    if (!renderer.valid) throw new TypeError(`comparison renderer parameters are invalid: ${renderer.errors.join("; ")}`);
  }
  const boundBeat = {...beat, parameterOptions: options(params)};
  const content = canonicalJson({params, bundleManifestBytes: manifestBytes});
  const relative = `${assetBaseDir}/${key}.json`, absolute = safeRelative(root, relative);
  fs.mkdirSync(path.dirname(absolute), {recursive: true});
  if (fs.existsSync(absolute) && fs.readFileSync(absolute, "utf8") !== content) throw new TypeError("designed asset has changed content");
  if (!fs.existsSync(absolute)) fs.writeFileSync(absolute, content);
  const sourceHash = sha(content), rights = {basis: DESIGNED_PROVENANCE, dataSources: (dataValues?.values || []).filter(value => params.dataValueBinding?.valueIds?.includes(value.valueId)).map(value => ({valueId: value.valueId, rights: value.rights})), naturalEarth: manifest?.rights?.naturalEarth || null, basemap: manifest?.rights?.mapTiles || null};
  const asset = {assetId: beat.candidateId, candidateId: beat.candidateId, kind: "designed", path: relative, sourceHash, rightsReceiptHash: canonicalHash(rights), recipe: {providerId: DESIGNED_PROVENANCE, sourceUrl: null, providerItemId: key, contractHash: canonicalHash("designed-beats-materialize-v1"), parametersHash: canonicalHash(params)}, geometry: {width: 1920, height: 1080}, probeHash: sourceHash, lifetime: "selected-asset", inputHashes: {params: canonicalHash(params), ...(manifest ? {bundle: sha(manifestBytes)} : {})}};
  return {beat: boundBeat, asset, manifest};
}
