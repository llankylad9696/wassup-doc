import path from "node:path";
import {asUrl, requestJson} from "./http.mjs";

export const MODEL3D_MEDIA_TYPE = "model3d";

export const NASA_3D_RIGHTS = Object.freeze({
  license: "NASA media usage guidelines / public domain",
  attribution: "NASA",
  commercialUse: true,
  endorsementRestriction: true,
  endorsementRestrictionNote: "NASA does not endorse commercial products or services; NASA insignia, identifiers, emblems and logos may not be used to imply endorsement or in a misleading way.",
});

export const CC0_RIGHTS = Object.freeze({
  license: "CC0",
  commercialUse: true,
});

const MODEL_EXTENSIONS = new Set([".gltf", ".glb", ".stl"]);
const POLYHAVEN_TYPES = Object.freeze(["models", "hdris", "textures"]);

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const titleFromPath = value => {
  const base = path.basename(text(value), path.extname(text(value)));
  return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() || "Untitled 3D asset";
};
const extensionOf = value => path.extname(text(value)).toLowerCase();
const formatOf = value => extensionOf(value).replace(/^\./, "").toLowerCase() || null;
const keywordTerms = value => [...new Set(lower(value).split(/[^a-z0-9]+/).filter(term => term.length >= 2))];

function scoreTerms(query, values) {
  const terms = keywordTerms(query);
  const haystack = lower(values.join(" "));
  const matchedTerms = terms.filter(term => haystack.includes(term));
  return {score: matchedTerms.length, matchedTerms, termCount: terms.length};
}

function model3dCandidate({provider, providerAssetId, title, description = "", sourceUrl, recordUrl = sourceUrl, format, assetType = "model", sizeBytes = null, polygonCount = null, rights, creator = "", hints = null}) {
  const normalizedRights = rights && typeof rights === "object" ? {...rights} : null;
  if (!text(sourceUrl) || !normalizedRights?.license || normalizedRights.commercialUse !== true) return null;
  const license = lower(normalizedRights.license) === "cc0" ? "cc0" : "public-domain";
  return {
    id: `${provider}:${providerAssetId}`,
    provider,
    providerId: String(providerAssetId),
    providerAssetId: String(providerAssetId),
    sourceUrl: text(sourceUrl),
    recordUrl: text(recordUrl),
    title: text(title) || "Untitled 3D asset",
    description: text(description),
    mediaType: MODEL3D_MEDIA_TYPE,
    format: format || null,
    assetType,
    sizeBytes: Number.isFinite(Number(sizeBytes)) && Number(sizeBytes) > 0 ? Number(sizeBytes) : null,
    polygonCount: Number.isFinite(Number(polygonCount)) && Number(polygonCount) > 0 ? Number(polygonCount) : null,
    hints: hints && typeof hints === "object" ? {...hints} : null,
    downloadUrl: text(sourceUrl),
    previewUrl: text(sourceUrl),
    creator: text(creator),
    rights: normalizedRights,
    rawRights: normalizedRights.license,
    license,
    rightsStatus: "machine-recognized",
    attribution: text(normalizedRights.attribution),
  };
}

/** Build the local NASA model index from a GitHub git-tree response. */
export function buildNASA3DIndex(treeDocument, {branch = "master"} = {}) {
  if (treeDocument?.truncated === true) throw Object.assign(new Error("NASA 3D Resources GitHub tree is truncated; refusing an incomplete model index"),{code:"PROVIDER_SHAPE_ERROR"});
  const rows = Array.isArray(treeDocument) ? treeDocument : treeDocument?.tree;
  if (!Array.isArray(rows)) throw Object.assign(new Error("NASA 3D Resources response does not contain tree[]"),{code:"PROVIDER_SHAPE_ERROR"});
  const encodedBranch = String(branch).split("/").map(encodeURIComponent).join("/");
  const rawRoot = `https://raw.githubusercontent.com/nasa/NASA-3D-Resources/${encodedBranch}`;
  const repoRoot = `https://github.com/nasa/NASA-3D-Resources/blob/${encodedBranch}`;
  return rows.flatMap(row => {
    const relativePath = text(row?.path).replace(/^\/+/, "");
    const extension = extensionOf(relativePath);
    if (!relativePath || row?.type === "tree" || !MODEL_EXTENSIONS.has(extension)) return [];
    const encodedPath = relativePath.split("/").map(encodeURIComponent).join("/");
    const providerAssetId = `NASA-3D-Resources:${relativePath}`;
    const sourceUrl = text(row?.download_url) || `${rawRoot}/${encodedPath}`;
    const recordUrl = text(row?.html_url) || `${repoRoot}/${encodedPath}`;
    const metadata = row?.metadata || row?.hints || {};
    return [{
      provider: "nasa-3d",
      providerAssetId,
      title: text(row?.title) || titleFromPath(relativePath),
      description: text(row?.description) || `NASA 3D Resources ${extension.slice(1).toUpperCase()} asset`,
      sourceUrl,
      recordUrl,
      format: formatOf(relativePath),
      sizeBytes: row?.size ?? metadata.sizeBytes ?? null,
      polygonCount: row?.polygonCount ?? metadata.polygonCount ?? metadata.polygons ?? null,
      hints: {path: relativePath, ...(metadata && typeof metadata === "object" ? metadata : {})},
      rights: NASA_3D_RIGHTS,
      creator: "NASA",
      assetType: "model",
    }];
  });
}

export function searchNASA3DIndex(index, query, {limit = 30} = {}) {
  const rows = Array.isArray(index) ? index : [];
  return rows
    .map(row => ({row, ...scoreTerms(query, [row.title, row.description, row.providerAssetId, row.hints?.path])}))
    .filter(({score, termCount}) => termCount === 0 || score > 0)
    .sort((a, b) => b.score - a.score || String(a.row.providerAssetId).localeCompare(String(b.row.providerAssetId)))
    .slice(0, Math.max(0, Number(limit) || 0))
    .map(({row}) => model3dCandidate(row))
    .filter(Boolean);
}

let nasaRuntimeIndex = null;
let nasaRuntimeIndexKey = null;

/** Runtime-only fetch. The caller's provider dispatch wraps this in request/rate-limit telemetry. */
let nasaDefaultBranch = null;

/** The repository has renamed its default branch before (main -> master 404); resolve it live. */
async function resolveNASA3DBranch(requestJsonImpl, {qualificationProbe = false} = {}) {
  if (nasaDefaultBranch && !qualificationProbe) return nasaDefaultBranch;
  const repo = await requestJsonImpl("https://api.github.com/repos/nasa/NASA-3D-Resources", {headers: {accept: "application/vnd.github+json", "user-agent": "TQP-hyper-media-pipeline/1.0"}});
  const branch = text(repo?.default_branch);
  if (!branch) throw new Error("NASA 3D Resources: GitHub repository metadata has no default_branch");
  if (!qualificationProbe) nasaDefaultBranch = branch;
  return branch;
}

export async function searchNASA3D(query, {limit = 30, branch = null, requestJsonImpl = requestJson, qualificationProbe = false} = {}) {
  branch = text(branch) || await resolveNASA3DBranch(requestJsonImpl,{qualificationProbe});
  const key = `${branch}`;
  if (qualificationProbe || !nasaRuntimeIndex || nasaRuntimeIndexKey !== key) {
    const encodedBranch = String(branch).split("/").map(encodeURIComponent).join("/");
    const treeUrl = `https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/${encodedBranch}`;
    const tree = await requestJsonImpl(asUrl(treeUrl, {recursive: "1"}), {headers: {accept: "application/vnd.github+json", "user-agent": "TQP-hyper-media-pipeline/1.0"}});
    const index=buildNASA3DIndex(tree,{branch});
    if(qualificationProbe)return {candidates:searchNASA3DIndex(index,query,{limit}),totalAvailable:index.length,next:null,responseShape:"repository metadata default_branch -> current recursive git tree array; actual blob sizes"};
    nasaRuntimeIndex = index;
    nasaRuntimeIndexKey = key;
  }
  const candidates = searchNASA3DIndex(nasaRuntimeIndex, query, {limit});
  return {candidates, totalAvailable: nasaRuntimeIndex.length, next: null, responseShape: "github git-tree recursive[] -> local model index"};
}

function polyType(value) {
  const normalized = lower(value);
  return normalized === "models" || normalized === "model" ? "model" : normalized === "hdris" || normalized === "hdri" ? "hdri" : "texture";
}

function polyFormat(row, info = {}) {
  const files = info.files || row.files || {};
  const urls = [];
  const walk = value => {
    if (typeof value === "string" && /^https?:\/\//i.test(value)) urls.push(value);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(files);
  const preferred = polyType(row.type || row.assetType) === "model" ? ["gltf", "glb"] : polyType(row.type || row.assetType) === "hdri" ? ["hdr", "exr"] : ["jpg", "png", "tif", "tiff"];
  const fromUrl = urls.map(extensionOf).map(ext => ext.replace(/^\./, "")).find(ext => preferred.includes(ext));
  const declared = lower(info.format || row.format).replace(/^\./, "");
  if (preferred.includes(declared)) return declared;
  return declared || fromUrl || null;
}

/** Byte size Poly Haven's files API declares for the selected download URL (measured technical evidence). */
function polyFileSize(row, info = {}, url = "") {
  let size = null;
  const walk = value => {
    if (size !== null || !value || typeof value !== "object") return;
    if (value.url === url && Number.isFinite(Number(value.size)) && Number(value.size) > 0) { size = Number(value.size); return; }
    Object.values(value).forEach(walk);
  };
  walk(info.files || row.files || {});
  return size;
}

function polySourceUrl(row, info = {}) {
  if (row.sourceUrl || row.downloadUrl) return row.sourceUrl || row.downloadUrl;
  const files = info.files || row.files || {};
  const urls = [];
  const walk = value => {
    if (typeof value === "string" && /^https?:\/\//i.test(value)) urls.push(value);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(files);
  const type = polyType(row.type || row.assetType);
  const wanted = type === "model" ? /\.gltf(?:\?|$)|\.glb(?:\?|$)/i : type === "hdri" ? /\.hdr(?:\?|$)|\.exr(?:\?|$)/i : /\.(?:jpe?g|png|tiff?)(?:\?|$)/i;
  return urls.find(url => wanted.test(url)) || null;
}

function polyRights(row) {
  // Poly Haven's public asset index does not repeat the site-wide licence on every row. The
  // provider contract binds this keyless catalogue to its CC0 licence; an explicit conflicting
  // row-level licence still wins and is rejected below.
  const declared = lower(row?.license || row?.rights || row?.usage || "cc0");
  return /\bcc0\b|creative commons zero/.test(declared) ? CC0_RIGHTS : null;
}

export function buildPolyHavenIndex(documents = {}) {
  const rows = [];
  for (const type of POLYHAVEN_TYPES) {
    const payload = documents[type] ?? documents;
    const entries = Array.isArray(payload) ? payload : Array.isArray(payload?.assets) ? payload.assets : payload && typeof payload === "object" ? Object.entries(payload).map(([id, value]) => ({id, ...(value && typeof value === "object" ? value : {name: value})})) : [];
    for (const row of entries) {
      const id = text(row?.id || row?.assetId || row?.providerAssetId || row?.name);
      if (!id) continue;
      const assetType = polyType(row?.type || row?.assetType || type);
      rows.push({
        provider: "polyhaven",
        providerAssetId: id,
        title: text(row?.name || row?.title) || id,
        description: text(row?.description) || `${assetType} from Poly Haven`,
        sourceUrl: row?.sourceUrl || row?.downloadUrl || null,
        recordUrl: text(row?.recordUrl) || `https://polyhaven.com/a/${encodeURIComponent(id)}`,
        format: polyFormat({...row, type: assetType}),
        sizeBytes: row?.sizeBytes ?? row?.size ?? null,
        polygonCount: row?.polygonCount ?? row?.geometry?.polygons ?? row?.geometry?.faces ?? null,
        hints: {categories: row?.categories || [], tags: row?.tags || [], maxResolution: row?.max_resolution || row?.maxResolution || null},
        rights: polyRights(row),
        creator: "Poly Haven",
        assetType,
        info: row?.info || null,
        files: row?.files || null,
      });
    }
  }
  const seen = new Set();
  return rows.filter(row => !seen.has(row.providerAssetId) && seen.add(row.providerAssetId) && row.rights);
}

export function searchPolyHavenIndex(index, query, {limit = 30} = {}) {
  return rankPolyHavenIndex(index, query, {limit})
    .map(row => model3dCandidate({...row, sourceUrl: polySourceUrl(row, row.info || {}), format: polyFormat(row, row.info || {})}))
    .filter(Boolean);
}

export function rankPolyHavenIndex(index, query, {limit = 30} = {}) {
  return (Array.isArray(index) ? index : [])
    .map(row => ({row, ...scoreTerms(query, [row.title, row.description, row.providerAssetId, ...(row.hints?.tags || []), ...(row.hints?.categories || [])])}))
    .filter(({score, termCount}) => termCount === 0 || score > 0)
    .sort((a, b) => b.score - a.score || String(a.row.providerAssetId).localeCompare(String(b.row.providerAssetId)))
    .slice(0, Math.max(0, Number(limit) || 0))
    .map(({row}) => row);
}

const polyRuntimeAssetCaches = new WeakMap();
const polyHavenHeaders = Object.freeze({
  accept: "application/json",
  "user-agent": "TQP-hyper-media-pipeline/1.0 (Poly Haven API client)",
});

async function polyHavenAssetDetails(id, requestJsonImpl, {useCache = true} = {}) {
  if (!useCache) {
    const [info,files]=await Promise.all([
      requestJsonImpl(`https://api.polyhaven.com/info/${encodeURIComponent(id)}`,{headers:polyHavenHeaders}),
      requestJsonImpl(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`,{headers:polyHavenHeaders}),
    ]);
    return {info,files};
  }
  let cache = polyRuntimeAssetCaches.get(requestJsonImpl);
  if (!cache) {
    cache = new Map();
    polyRuntimeAssetCaches.set(requestJsonImpl, cache);
  }
  const cached = cache.get(id);
  if (cached) return cached;
  const request = Promise.all([
    requestJsonImpl(`https://api.polyhaven.com/info/${encodeURIComponent(id)}`, {headers: polyHavenHeaders}),
    requestJsonImpl(`https://api.polyhaven.com/files/${encodeURIComponent(id)}`, {headers: polyHavenHeaders}),
  ]).then(([info, files]) => ({info, files}));
  cache.set(id, request);
  try {
    return await request;
  } catch (error) {
    cache.delete(id);
    throw error;
  }
}

export async function searchPolyHaven(query, {limit = 30, requestJsonImpl = requestJson, qualificationProbe = false} = {}) {
  const normalizedQuery = text(query).toLowerCase();
  if (!normalizedQuery) throw new TypeError("Poly Haven search requires a non-empty query");
  if(normalizedQuery.length>100)throw Object.assign(new Error("query exceeds the effective character limit"),{code:"CAPABILITY_UNAVAILABLE"});
  const requestedLimit = Number(limit);
  const resultLimit = Number.isFinite(requestedLimit) ? Math.min(10, Math.max(0, Math.floor(requestedLimit))) : 10;
  if (resultLimit === 0) return {candidates: [], totalAvailable: 0, next: null, responseShape: "search.results[].slug -> info/{slug} + files/{slug}"};

  const search = await requestJsonImpl(asUrl("https://api.polyhaven.com/search", {
    q: normalizedQuery,
    t: "models",
    limit: resultLimit,
  }), {headers: polyHavenHeaders});
  if (!Array.isArray(search?.results)) throw new Error("Poly Haven search response is missing results[]");

  const selected = search.results.slice(0, resultLimit);
  const resolved = await Promise.allSettled(selected.map(async result => {
    const id = text(typeof result === "string" ? result : result?.slug || result?.id || result?.assetId);
    if (!id) throw new Error("Poly Haven search result is missing its asset slug");
    const {info, files} = await polyHavenAssetDetails(id, requestJsonImpl,{useCache:!qualificationProbe});
    const rights = polyRights(info);
    if (!rights) return null;
    const row = {
      providerAssetId: id,
      type: "model",
      assetType: "model",
      files,
    };
    return model3dCandidate({
      provider: "polyhaven",
      providerAssetId: id,
      title: text(info?.name) || id,
      description: text(info?.description) || "3D model from Poly Haven",
      sourceUrl: polySourceUrl(row, info),
      sizeBytes: polyFileSize(row, info, polySourceUrl(row, info)),
      recordUrl: `https://polyhaven.com/a/${encodeURIComponent(id)}`,
      format: polyFormat(row, info),
      polygonCount: info?.polycount,
      hints: {
        categories: Array.isArray(info?.categories) ? info.categories : [],
        tags: Array.isArray(info?.tags) ? info.tags : [],
        maxResolution: info?.max_resolution || null,
      },
      rights,
      creator: "Poly Haven",
      assetType: "model",
    });
  }));
  if (qualificationProbe) { const failure = resolved.find(row => row.status === "rejected"); if (failure) throw failure.reason; }
  if (selected.length && resolved.every(row => row.status === "rejected")) throw new Error("Poly Haven metadata resolution failed for every search result");
  return {
    candidates: resolved.flatMap(row => row.status === "fulfilled" && row.value ? [row.value] : []),
    totalAvailable: Number(search.total ?? search.results.length),
    next: null,
    responseShape: "search?q=terms&t=models results[].slug -> info/{slug} metadata + files/{slug} download URLs",
  };
}

export function smithsonianModel3dMedia(row = {}) {
  const content = row.content || {};
  const media = content.descriptiveNonRepeating?.online_media?.media || [];
  const freetext = content.freetext || {};
  const indexed = content.indexedStructured || {};
  const selected = media.find(item => {
    const shape = `${item.type || ""} ${item.mime || ""} ${item.format || ""} ${item.content || ""}`;
    const rights = `${item.usage || ""} ${item.rights || ""} ${content.descriptiveNonRepeating?.metadata_usage?.access || ""}`;
    const isModel = /\.(?:gltf|glb|stl)(?:\?|$)/i.test(String(item.content || ""))
      || /(?:^|[\s./_-])(?:gltf|glb|stl)(?:$|[\s./_-])/i.test(shape)
      || /model\/gltf|model\/stl|application\/gltf|application\/x-3d/i.test(shape);
    return item.content && isModel && /\bcc0\b|creative commons zero/i.test(rights) && !/restricted/i.test(rights);
  });
  return selected ? {
    media: selected,
    freetext,
    indexed,
  } : null;
}

export function mapSmithsonianModel3d(row = {}, query = "") {
  const selected = smithsonianModel3dMedia(row);
  if (!selected) return null;
  const content = row.content || {};
  const media = selected.media;
  const rights = {...CC0_RIGHTS, attribution: "Smithsonian Open Access"};
  return model3dCandidate({
    provider: "smithsonian",
    providerAssetId: row.id,
    title: row.title,
    description: selected.freetext.notes?.[0]?.content,
    sourceUrl: media.content,
    recordUrl: content.descriptiveNonRepeating?.record_link || `https://www.si.edu/object/${row.url || row.id}`,
    format: formatOf(media.content) || (/(?:gltf)/i.test(`${media.format || ""} ${media.mime || ""}`) ? (/(?:binary|glb)/i.test(`${media.format || ""} ${media.mime || ""}`) ? "glb" : "gltf") : /(?:stl)/i.test(`${media.format || ""} ${media.mime || ""}`) ? "stl" : null),
    sizeBytes: media.size,
    polygonCount: media.polygonCount || media.polygons,
    hints: {query},
    rights,
    creator: selected.freetext.name?.[0]?.content || "Smithsonian Open Access",
  });
}
