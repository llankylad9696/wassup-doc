import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {loadEnv, credential} from "../env.mjs";
import {requestJson as defaultRequestJson} from "../http.mjs";

export const SKETCHFAB_API_ROOT = "https://api.sketchfab.com/v3";
export const SKETCHFAB_MAX_ARCHIVE_BYTES = 150_000_000;
export const SKETCHFAB_PROBE_MAX_BYTES = 50_000_000;
export const SKETCHFAB_MAX_FACE_COUNT = 2_000_000;
const ALLOWED_LICENSE_FILTERS = Object.freeze(["cc0", "by", "by-sa"]);
const CC_LICENSE_BASES = new Set(["cc0", "cc-by", "cc-by-sa"]);
const CLASS_TERMS = Object.freeze(["dam", "turbine", "generator", "spillway", "intake tower", "penstock", "bridge", "crane"]);
const LICENSES = Object.freeze({
  cc0: {basis: "cc0", label: "CC0", attributionLabel: "CC0"},
  "cc-0": {basis: "cc0", label: "CC0", attributionLabel: "CC0"},
  pd: {basis: "public-domain", label: "Public Domain", attributionLabel: "Public Domain"},
  "public-domain": {basis: "public-domain", label: "Public Domain", attributionLabel: "Public Domain"},
  by: {basis: "cc-by", label: "CC BY", attributionLabel: "CC BY"},
  "cc-by": {basis: "cc-by", label: "CC BY", attributionLabel: "CC BY"},
  "cc-attribution": {basis: "cc-by", label: "CC BY", attributionLabel: "CC BY"},
  "by-sa": {basis: "cc-by-sa", label: "CC BY-SA", attributionLabel: "CC BY-SA"},
  "cc-by-sa": {basis: "cc-by-sa", label: "CC BY-SA", attributionLabel: "CC BY-SA"},
  "cc-attribution-sharealike": {basis: "cc-by-sa", label: "CC BY-SA", attributionLabel: "CC BY-SA"},
  st: {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  standard: {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  "standard-license": {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  "standard-rf": {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  "royalty-free-standard": {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  "sketchfab-standard": {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
  "free-to-use": {basis: "free-to-use", label: "Sketchfab Standard", attributionLabel: "Sketchfab Standard"},
});

const asObject = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const cleanText = value => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const asCount = value => value === null || value === undefined || value === "" ? null : Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

function apiToken(root, env) {
  const source = env === null || env === undefined ? loadEnv(root) : env;
  const token = credential(source, "SKETCHFAB_API_TOKEN");
  if (!token) throw typed("AUTH_UNAVAILABLE", "Sketchfab API token is unavailable (SKETCHFAB_API_TOKEN)");
  return token;
}

function typed(code, message, details = {}) {
  return Object.assign(new Error(message), {code, ...details});
}

function retryAfterMs(error) {
  const direct = Number(error?.retryAfterMs);
  if (Number.isFinite(direct) && direct >= 0) return direct;
  const value = error?.headers?.get?.("retry-after") ?? error?.headers?.["retry-after"] ?? error?.response?.headers?.get?.("retry-after");
  if (value == null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const time = Date.parse(String(value));
  return Number.isFinite(time) ? Math.max(0, time - Date.now()) : null;
}

function classifyError(error, token = "") {
  const status = Number(error?.status || error?.response?.status || 0);
  if (status === 401 || status === 403 || error?.code === "AUTH_UNAVAILABLE") return typed("AUTH_UNAVAILABLE", "Sketchfab authorization is unavailable (SKETCHFAB_API_TOKEN)");
  if (status === 429 || error?.code === "RATE_LIMIT") return typed("RATE_LIMIT", "Sketchfab rate limit reached", {retryAfterMs: retryAfterMs(error)});
  if (["TECHNICAL_REJECT", "RIGHTS_UNAVAILABLE", "SIZE_LIMIT", "PROVIDER_SHAPE_ERROR", "CAPABILITY_UNAVAILABLE", "TRANSPORT_FAILURE"].includes(error?.code)) return typed(error.code, safeMessage(error, token));
  return typed("TRANSPORT_FAILURE", safeMessage(error, token));
}

function safeMessage(error, token) {
  let value = cleanText(error?.message || "Sketchfab request failed");
  if (token) value = value.split(token).join("[REDACTED:SKETCHFAB_API_TOKEN]");
  return value.slice(0, 240) || "Sketchfab request failed";
}

function licenseInfo(model) {
  const source = model?.license;
  const row = asObject(source);
  const raw = cleanText(typeof source === "string" ? source : row.slug || row.name || row.label || row.title);
  const slug = raw.toLowerCase().replace(/[ _]+/g, "-").replace(/--+/g, "-");
  if (!slug) return {license: null, reason: "license is missing"};
  if (/editorial/.test(slug) || slug === "ed") return {license: null, reason: "editorial license is not commercially usable"};
  if (/(?:^|-)(?:nc|non-commercial|noncommercial)(?:-|$)/.test(slug)) return {license: null, reason: "non-commercial license is not usable"};
  if (/(?:^|-)(?:nd|no-derivatives|no-derivative)(?:-|$)/.test(slug)) return {license: null, reason: "no-derivatives license is not usable"};
  let normalized = LICENSES[slug];
  if (!normalized && /^(?:cc-)?(?:by|attribution)(?:-\d+\.\d+)?(?:-international)?$/.test(slug)) normalized = LICENSES.by;
  if (!normalized && /^(?:cc-)?(?:by-sa|attribution-share-?alike)(?:-\d+\.\d+)?(?:-international)?$/.test(slug)) normalized = LICENSES["by-sa"];
  if (!normalized && ["standard-rf", "royalty-free-standard", "sketchfab-standard"].includes(slug)) normalized = LICENSES.standard;
  if (!normalized) return {license: null, reason: `license is outside the commercial-use allowlist: ${raw}`};
  const url = cleanText(row.url || row.licenseUrl || model?.licenseUrl);
  const version = cleanText(row.version || url.match(/(?:by|by-sa)\/(\d+\.\d+)/i)?.[1] || raw.match(/(\d+\.\d+)/)?.[1] || "4.0");
  const label = normalized.basis === "cc-by" || normalized.basis === "cc-by-sa" ? `${normalized.label} ${version}` : normalized.label;
  return {basis: normalized.basis, raw: raw || normalized.label, label, attributionLabel: label, version, family: slug, allowed: true};
}

function authorName(model) {
  const user = asObject(model?.user || model?.author);
  return cleanText(user.displayName || user.username || user.name || model?.authorName);
}

function modelPageUrl(model, uid) {
  const value = cleanText(model?.viewerUrl || model?.url || model?.modelUrl);
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "https:" && /(^|\.)sketchfab\.com$/i.test(parsed.hostname) && !parsed.username && !parsed.password) return parsed.toString();
  } catch {}
  if (uid && /^[a-f0-9-]{8,80}$/i.test(uid) && model?.slug) return `https://sketchfab.com/3d-models/${encodeURIComponent(String(model.slug))}-${encodeURIComponent(uid)}`;
  return "";
}

function thumbnailImages(model) {
  const raw = model?.thumbnails?.images || model?.thumbnail?.images || model?.thumbnails || [];
  if (!Array.isArray(raw)) return [];
  const unique = new Map();
  for (const image of raw) {
    const row = asObject(image), url = cleanText(row.url || row.src);
    const width = asCount(row.width), height = asCount(row.height);
    if (!url || !/^https:\/\//i.test(url) || !width || !height || Math.max(width, height) > 1280) continue;
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) continue;
    } catch { continue; }
    unique.set(url, {url, width, height, area: width * height});
  }
  return [...unique.values()].sort((a, b) => b.area - a.area || b.width - a.width || a.url.localeCompare(b.url)).slice(0, 6);
}

function archiveInfo(model) {
  const archives = asObject(model?.archives);
  const gltf = asObject(archives.gltf || archives.glTF || model?.gltfArchive);
  const values = [gltf.size, gltf.sizeBytes, model?.archiveSizeBytes, model?.sizeBytes, model?.archiveSize, model?.size];
  const sizeBytes = values.map(asCount).find(value => value !== null) ?? null;
  return sizeBytes;
}

function faceCount(model) {
  const archives = asObject(model?.archives), gltf = asObject(archives.gltf || archives.glTF);
  return [model?.faceCount, model?.face_count, model?.polygonCount, model?.face_count_total, gltf.faceCount, gltf.face_count]
    .map(asCount).find(value => value !== null) ?? null;
}

function vertexCount(model) {
  const archives = asObject(model?.archives), gltf = asObject(archives.gltf || archives.glTF);
  return [model?.vertexCount, model?.vertex_count, gltf.vertexCount, gltf.vertex_count]
    .map(asCount).find(value => value !== null) ?? null;
}

function modelCandidate(model, {query, searchQuery} = {}) {
  const uid = cleanText(model?.uid || model?.id);
  const title = cleanText(model?.name || model?.title);
  const author = authorName(model);
  const page = modelPageUrl(model, uid);
  const rights = licenseInfo(model);
  const tags = (Array.isArray(model?.tags) ? model.tags : []).map(value => cleanText(typeof value === "string" ? value : value?.name || value?.slug)).filter(Boolean);
  const previews = thumbnailImages(model);
  const archiveBytes = archiveInfo(model);
  const faces = faceCount(model);
  const vertices = vertexCount(model);
  const common = {uid: uid || null, title: title || null, license: rights.raw || null};
  if (model?.isDownloadable !== true) return {candidate: null, rejection: {...common, code: "NON_DOWNLOADABLE", reason: "model is not downloadable"}};
  if (!rights.allowed || !CC_LICENSE_BASES.has(rights.basis)) return {candidate: null, rejection: {...common, code: "RIGHTS_UNAVAILABLE", reason: rights.allowed ? "license is not an allowed downloadable CC license" : rights.reason}};
  if (archiveBytes !== null && archiveBytes > SKETCHFAB_MAX_ARCHIVE_BYTES) return {candidate: null, rejection: {...common, code: "SIZE_LIMIT", archiveSizeBytes: archiveBytes, reason: "model archive exceeds 150 MB"}};
  if (faces !== null && faces > SKETCHFAB_MAX_FACE_COUNT) return {candidate: null, rejection: {...common, code: "TECHNICAL_REJECT", faceCount: faces, reason: "model exceeds 2,000,000 faces"}};
  if (!uid) return {candidate: null, rejection: {...common, code: "PROVIDER_SHAPE_ERROR", reason: "model uid is missing"}};
  if (!title) return {candidate: null, rejection: {...common, code: "PROVIDER_SHAPE_ERROR", reason: "model title is missing"}};
  if (!author) return {candidate: null, rejection: {...common, code: "UNKNOWN_RIGHTS", reason: "model author is missing"}};
  if (!page) return {candidate: null, rejection: {...common, code: "PROVIDER_SHAPE_ERROR", reason: "official Sketchfab model page is missing"}};
  if (!previews.length) return {candidate: null, rejection: {...common, code: "TECHNICAL_REJECT", reason: "model has no usable thumbnail at or below 1280 pixels"}};
  const attribution = `${title} by ${author}, licensed ${rights.attributionLabel}, via Sketchfab`;
  const likes = asCount(model?.likeCount || model?.likes) ?? 0;
  const searchTerms = new Set(cleanText(searchQuery || query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(term => term.length > 1));
  const haystack = `${title} ${cleanText(model?.description)} ${tags.join(" ")}`.toLowerCase();
  const haystackTerms = new Set(haystack.split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const matchedTerms = [...searchTerms].filter(term => haystackTerms.has(term));
  const relevance = searchTerms.size ? matchedTerms.length / searchTerms.size : 0;
  const downloadEndpoint = `${SKETCHFAB_API_ROOT}/models/${encodeURIComponent(uid)}/download`;
  return {
    candidate: {
      uid, providerItemId: uid, providerAssetId: uid, title,
      description: cleanText(model?.description), tags, author, creator: author,
      modelUrl: page, recordUrl: page, sourceUrl: page, downloadEndpoint,
      license: rights.basis, sourceLicense: rights.raw, licenseLabel: rights.label,
      requiredAttribution: attribution, attribution,
      mediaType: "model3d", assetType: "model", downloadable: true,
      rightsStatus: "KNOWN", rights: {status: "KNOWN", license: rights.basis, statement: `${rights.raw}; ${attribution}`, attribution, evidenceUri: page, uri: page},
      rightsUri: page, rawRights: `${rights.raw}; ${attribution}`,
      previewUrl: previews[0].url, previewFrames: previews.map(image => image.url), previewMetadata: previews.map(({url, width, height}) => ({url, width, height})),
      faceCount: faces, vertexCount: vertices, polygonCount: faces, archiveSizeBytes: archiveBytes, sizeBytes: archiveBytes,
      likeCount: likes, relevanceScore: relevance, relevanceMatchedTerms: matchedTerms,
      providerMetadata: {previewFrames: previews.map(image => image.url), sketchfabLicense: rights.raw, licenseLabel: rights.label, licenseVersion: rights.version, faceCount: faces, vertexCount: vertices, archiveSizeBytes: archiveBytes, likeCount: likes, downloadEndpoint},
      technicalEvidence: {mimeType: null, bytes: archiveBytes, faceCount: faces, vertexCount: vertices, archiveSizeBytes: archiveBytes},
      query, searchQuery,
    },
    rejection: null,
  };
}

function classTermsFor(requirement, query) {
  const positiveParts = [];
  const visit = (value, key = "") => {
    if (/(?:avoid|exclude|negative|forbidden|must.?not|must.?avoid)/i.test(key)) return;
    if (typeof value === "string") { positiveParts.push(value); return; }
    if (Array.isArray(value)) { for (const item of value) visit(item); return; }
    if (value && typeof value === "object") for (const [childKey, child] of Object.entries(value)) visit(child, childKey);
  };
  visit(requirement);
  const content = `${String(query || "")} ${positiveParts.join(" ")}`;
  const lower = content.toLowerCase();
  return CLASS_TERMS.filter(term => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+");
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "iu").test(lower);
  });
}

export function buildSketchfabQueryProfile({entity, requirement} = {}) {
  const name = cleanText(entity);
  const classTerms = classTermsFor(requirement, name);
  const seen = new Set(), words = [];
  for (const word of `${name} ${classTerms.join(" ")}`.split(/\s+/).filter(Boolean)) {
    const key = word.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return {entity: name, classTerms, query: words.join(" ").trim()};
}

function responseRows(body) {
  const rows = body?.results?.models || body?.results;
  if (!Array.isArray(rows)) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab search response is missing results[]");
  return rows;
}

async function apiGet(url, token, requestJson) {
  try {
    return await requestJson(url, {headers: {accept: "application/json", authorization: `Token ${token}`}}, 30_000, 1);
  } catch (error) {
    throw classifyError(error, token);
  }
}

function makeSearchUrl({query, count, license, maxFaceCount = SKETCHFAB_MAX_FACE_COUNT}) {
  const url = new URL(`${SKETCHFAB_API_ROOT}/search`);
  url.searchParams.set("type", "models");
  url.searchParams.set("q", query);
  url.searchParams.set("downloadable", "true");
  url.searchParams.set("license", license);
  url.searchParams.set("sort_by", "relevance");
  url.searchParams.set("count", String(Math.max(1, Math.min(30, Math.trunc(Number(count) || 10)))));
  url.searchParams.set("archives_max_face_count", String(maxFaceCount));
  url.searchParams.set("archives_max_size", String(SKETCHFAB_MAX_ARCHIVE_BYTES));
  return url.toString();
}

/** Search downloadable commercial-use Sketchfab models and retain explicit rejection reasons. */
export async function searchSketchfabModels(query, {root = process.cwd(), env = null, requestJson = defaultRequestJson, requirement = null, limit = 10, qualificationProbe = false, probeQueries = null, licenseFilters = null} = {}) {
  const token = apiToken(root, env);
  const profile = buildSketchfabQueryProfile({entity: query, requirement});
  if (!profile.query) throw typed("MISSING_FIELD", "Sketchfab model query is empty");
  const queries = Array.isArray(probeQueries) && probeQueries.length
    ? probeQueries.map(value => buildSketchfabQueryProfile({entity: value, requirement}).query).filter(Boolean)
    : [profile.query];
  const filters = Array.isArray(licenseFilters) && licenseFilters.length ? licenseFilters : ALLOWED_LICENSE_FILTERS;
  if (filters.some(value => !ALLOWED_LICENSE_FILTERS.includes(value)) || new Set(filters).size !== filters.length || filters.length !== ALLOWED_LICENSE_FILTERS.length || ALLOWED_LICENSE_FILTERS.some(value => !filters.includes(value))) throw typed("SCHEMA_MISMATCH", "Sketchfab search must use the complete downloadable CC license allowlist");
  const unique = new Map(), rejected = [], responseHashes = [];
  let totalAvailable = 0;
  for (const searchQuery of [...new Set(queries)]) {
    for (const license of filters) {
      const url = makeSearchUrl({query: searchQuery, count: limit, license});
      const body = await apiGet(url, token, requestJson);
      const rows = responseRows(body);
      totalAvailable += Number.isFinite(Number(body?.totalCount)) ? Number(body.totalCount) : rows.length;
      responseHashes.push(sha256(JSON.stringify(body)));
      for (const model of rows) {
        const result = modelCandidate(model, {query, searchQuery});
        if (!result.candidate) { rejected.push(result.rejection); continue; }
        const current = unique.get(result.candidate.uid);
        if (!current || result.candidate.relevanceScore > current.relevanceScore || result.candidate.relevanceScore === current.relevanceScore && result.candidate.likeCount > current.likeCount) unique.set(result.candidate.uid, result.candidate);
      }
    }
  }
  const candidates = [...unique.values()].sort((a, b) => b.relevanceScore - a.relevanceScore || b.likeCount - a.likeCount || a.title.localeCompare(b.title)).slice(0, Math.max(1, Math.min(30, Number(limit) || 10)));
  return {query: profile.query, classTerms: profile.classTerms, queries, licenseFilters: filters, candidates, rejected, totalAvailable, responseHashes, responseShape: "Data API v3 /search results[]; downloadable plus license-filtered; relevance then likes"};
}

function crcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
const CRC_TABLE = crcTable();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function safeArchivePath(value) {
  const name = String(value).replaceAll("\\", "/");
  if (!name || name.includes("\0") || name.startsWith("/") || /^[a-z]:/i.test(name)) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive contains an unsafe path");
  const parts = name.split("/").filter(Boolean);
  if (parts.some(part => part === "." || part === "..")) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive contains a path traversal entry");
  return parts.join("/");
}

function unzipArchive(archive, {maxExtractedBytes = 300_000_000, maxFiles = 10_000} = {}) {
  const min = Math.max(0, archive.length - 65_557), eocdSig = 0x06054b50;
  let eocd = -1;
  for (let cursor = archive.length - 22; cursor >= min; cursor--) if (archive.readUInt32LE(cursor) === eocdSig) { eocd = cursor; break; }
  if (eocd < 0 || archive.length < 22) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab model archive is not a valid ZIP file");
  const disk = archive.readUInt16LE(eocd + 4), centralDisk = archive.readUInt16LE(eocd + 6);
  const entriesCount = archive.readUInt16LE(eocd + 10), centralSize = archive.readUInt32LE(eocd + 12), centralOffset = archive.readUInt32LE(eocd + 16);
  if (disk !== 0 || centralDisk !== 0 || entriesCount > maxFiles || centralOffset + centralSize > eocd) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP archive bounds are invalid or unsupported");
  const files = new Map();
  let cursor = centralOffset, extractedTotal = 0;
  for (let index = 0; index < entriesCount; index++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 0x02014b50) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP central directory is malformed");
    const flags = archive.readUInt16LE(cursor + 8), method = archive.readUInt16LE(cursor + 10), expectedCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20), uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28), extraLength = archive.readUInt16LE(cursor + 30), commentLength = archive.readUInt16LE(cursor + 32);
    const externalAttributes = archive.readUInt32LE(cursor + 38), localOffset = archive.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > archive.length || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP64 or truncated entries are unsupported");
    const rawName = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const directoryEntry = rawName.endsWith("/") || rawName.endsWith("\\");
    const name = safeArchivePath(rawName);
    cursor = end;
    if (directoryEntry) continue;
    if ((flags & 1) !== 0) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive contains an encrypted file");
    const unixMode = externalAttributes >>> 16;
    if ((unixMode & 0xf000) === 0xa000) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive contains a symbolic link");
    extractedTotal += uncompressedSize;
    if (extractedTotal > maxExtractedBytes) throw typed("SIZE_LIMIT", "Sketchfab archive expands beyond the bounded extraction size");
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP local header is malformed");
    const localNameLength = archive.readUInt16LE(localOffset + 26), localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength, dataEnd = dataStart + compressedSize;
    if (dataEnd > archive.length) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP entry exceeds the archive boundary");
    const compressed = archive.subarray(dataStart, dataEnd);
    let data;
    try {
      data = method === 0 ? Buffer.from(compressed) : method === 8 ? zlib.inflateRawSync(compressed, {maxOutputLength: Math.max(1, uncompressedSize)}) : null;
    } catch { throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP entry could not be decompressed"); }
    if (!data || data.length !== uncompressedSize || crc32(data) !== expectedCrc) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab ZIP entry failed size or CRC validation");
    if (files.has(name)) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive repeats a file path");
    files.set(name, data);
  }
  return files;
}

function parseGltfJson(bytes, fileName) {
  try {
    if (fileName.toLowerCase().endsWith(".glb")) {
      if (bytes.length < 20 || bytes.toString("ascii", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) > bytes.length) throw new Error("GLB header is not glTF 2.0");
      const jsonLength = bytes.readUInt32LE(12), jsonType = bytes.readUInt32LE(16);
      if (jsonType !== 0x4e4f534a || 20 + jsonLength > bytes.length) throw new Error("GLB JSON chunk is missing");
      const jsonBytes = bytes.subarray(20, 20 + jsonLength).toString("utf8").replace(/[\0\s]+$/g, "");
      const document = JSON.parse(jsonBytes);
      if (document?.asset?.version !== "2.0") throw new Error("GLB asset version is not 2.0");
      return document;
    }
    const document = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    if (document?.asset?.version !== "2.0") throw new Error("glTF asset version is not 2.0");
    return document;
  } catch (error) {
    throw typed("PROVIDER_SHAPE_ERROR", `Sketchfab model is not a valid glTF 2.0 document: ${cleanText(error.message).slice(0, 120)}`);
  }
}

function referencedFiles(document, mainPath, files) {
  const result = new Set([mainPath]);
  for (const reference of [...(document.buffers || []), ...(document.images || [])]) {
    const uri = reference?.uri;
    if (typeof uri !== "string" || !uri || /^data:/i.test(uri)) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith("/")) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab glTF references an external resource");
    let decoded;
    try { decoded = decodeURIComponent(uri.split(/[?#]/, 1)[0]).replaceAll("\\", "/"); }
    catch { throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab glTF resource URI is malformed"); }
    const resource = path.posix.normalize(path.posix.join(path.posix.dirname(mainPath), decoded));
    if (!resource || resource === ".." || resource.startsWith("../") || !files.has(resource)) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab glTF dependency is missing or escapes its archive");
    result.add(resource);
  }
  return result;
}

function chooseModelFile(files) {
  const names = [...files.keys()].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const glb = names.find(name => name.toLowerCase().endsWith(".glb"));
  if (glb) return {name: glb, kind: "glb"};
  const gltf = names.find(name => name.toLowerCase().endsWith(".gltf"));
  if (gltf) return {name: gltf, kind: "gltf"};
  throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive contains neither GLB nor glTF");
}

async function fetchArchive(url, {maxBytes, fetchImpl = globalThis.fetch, fetchArchiveImpl = null} = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab returned an invalid temporary archive URL"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !/(?:^|\.)s3\.amazonaws\.com$/i.test(parsed.hostname)) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab temporary archive host is not allowlisted");
  if (typeof fetchArchiveImpl === "function") {
    try {
      const value = await fetchArchiveImpl(url, {maxBytes});
      const bytes = Buffer.isBuffer(value) ? value : value instanceof Uint8Array ? Buffer.from(value) : null;
      if (!bytes) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab archive transfer did not return bytes");
      if (bytes.length > maxBytes) throw typed("SIZE_LIMIT", "Sketchfab archive exceeds the configured byte ceiling");
      return bytes;
    } catch (error) {
      if (["RATE_LIMIT", "AUTH_UNAVAILABLE", "SIZE_LIMIT", "PROVIDER_SHAPE_ERROR"].includes(error?.code) || [401, 403, 429].includes(Number(error?.status))) throw classifyError(error);
      throw typed("TRANSPORT_FAILURE", "Sketchfab archive transfer failed", {retryAfterMs: retryAfterMs(error)});
    }
  }
  let response;
  try { response = await fetchImpl(url, {method: "GET", headers: {accept: "application/zip, model/gltf-binary"}, redirect: "error"}); }
  catch { throw typed("TRANSPORT_FAILURE", "Sketchfab archive transfer failed"); }
  if (!response.ok) {
    const error = {status: response.status, headers: response.headers};
    await response.body?.cancel().catch(() => {});
    throw classifyError(error);
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isSafeInteger(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw typed("SIZE_LIMIT", "Sketchfab archive exceeds the configured byte ceiling");
  }
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of response.body) {
      const bytes = Buffer.from(chunk);
      total += bytes.length;
      if (total > maxBytes) {
        await response.body.cancel().catch(() => {});
        throw typed("SIZE_LIMIT", "Sketchfab archive exceeds the configured byte ceiling");
      }
      chunks.push(bytes);
    }
  } catch (error) {
    if (error?.code === "SIZE_LIMIT") throw error;
    throw typed("TRANSPORT_FAILURE", "Sketchfab archive transfer failed");
  }
  return Buffer.concat(chunks, total);
}

function safeDestination(root, value) {
  const base = path.resolve(root), absolute = path.resolve(base, value);
  const relative = path.relative(base, absolute);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw typed("CAPABILITY_UNAVAILABLE", "Sketchfab model destination must be inside the worktree");
  let ancestor = path.dirname(absolute);
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw typed("CAPABILITY_UNAVAILABLE", "Sketchfab model destination has no existing worktree parent");
    ancestor = parent;
  }
  const realBase = fs.realpathSync(base), realAncestor = fs.realpathSync(ancestor), realRelative = path.relative(realBase, realAncestor);
  if (realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) throw typed("CAPABILITY_UNAVAILABLE", "Sketchfab model destination resolves outside the worktree");
  return absolute;
}

/** Fetch, verify, extract and hash one model. The temporary archive URL and archive bytes stay transient. */
export async function downloadSketchfabModel({candidate, root = process.cwd(), destinationDir, env = null, requestJson = defaultRequestJson, fetchImpl = globalThis.fetch, fetchArchiveImpl = null, maxBytes = SKETCHFAB_MAX_ARCHIVE_BYTES} = {}) {
  const uid = cleanText(candidate?.providerItemId || candidate?.providerAssetId || candidate?.uid);
  const license = cleanText(candidate?.rights?.license || candidate?.license || candidate?.candidateV2?.rights?.license).toLowerCase();
  const rightsStatus = candidate?.rights?.status || candidate?.candidateV2?.rights?.status;
  const evidenceUri = candidate?.rights?.evidenceUri || candidate?.candidateV2?.rights?.evidenceUri || candidate?.recordUrl;
  const attribution = cleanText(candidate?.requiredAttribution || candidate?.attribution || candidate?.rights?.statement || candidate?.candidateV2?.rights?.statement);
  if (candidate?.provider !== "sketchfab" && candidate?.providerId !== "sketchfab") throw typed("RIGHTS_UNAVAILABLE", "Sketchfab transfer requires a Sketchfab candidate");
  if (!uid || !CC_LICENSE_BASES.has(license) || rightsStatus !== "KNOWN" || !evidenceUri || !attribution) throw typed("RIGHTS_UNAVAILABLE", "Sketchfab transfer refused because a downloadable CC license, current rights evidence, or attribution is missing");
  if (asCount(candidate?.faceCount ?? candidate?.providerMetadata?.faceCount) > SKETCHFAB_MAX_FACE_COUNT) throw typed("TECHNICAL_REJECT", "Sketchfab model exceeds 2,000,000 faces");
  const ceiling = Math.min(Number(maxBytes) || SKETCHFAB_MAX_ARCHIVE_BYTES, SKETCHFAB_MAX_ARCHIVE_BYTES);
  if (!Number.isSafeInteger(ceiling) || ceiling < 1) throw typed("SIZE_LIMIT", "Sketchfab archive byte ceiling is invalid");
  const destination = safeDestination(root, destinationDir);
  if (!destinationDir || fs.existsSync(destination)) throw typed("CAPABILITY_UNAVAILABLE", "Sketchfab model destination must be a new transient directory");
  const token = apiToken(root, env);
  const endpoint = `${SKETCHFAB_API_ROOT}/models/${encodeURIComponent(uid)}/download`;
  let info;
  try { info = await requestJson(endpoint, {headers: {accept: "application/json", authorization: `Token ${token}`}}, 30_000, 1); }
  catch (error) { throw classifyError(error, token); }
  const archive = asObject(info?.gltf);
  if (typeof archive.url !== "string" || !archive.url) throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab download response has no glTF archive");
  const advertised = asCount(archive.size);
  if (advertised !== null && advertised > ceiling) throw typed("SIZE_LIMIT", "Sketchfab model archive exceeds the configured byte ceiling");
  const archiveBytes = await fetchArchive(archive.url, {maxBytes: ceiling, fetchImpl, fetchArchiveImpl});
  const files = archiveBytes.subarray(0, 4).toString("ascii") === "glTF"
    ? new Map([["model.glb", archiveBytes]])
    : archiveBytes.toString("utf8", 0, Math.min(archiveBytes.length, 32)).trimStart().startsWith("{")
      ? new Map([["model.gltf", archiveBytes]])
      : unzipArchive(archiveBytes);
  if (advertised !== null && archiveBytes.length > ceiling) throw typed("SIZE_LIMIT", "Sketchfab model archive exceeds the configured byte ceiling");
  const main = chooseModelFile(files);
  const document = parseGltfJson(files.get(main.name), main.name);
  const keep = main.kind === "glb" ? new Set([main.name]) : referencedFiles(document, main.name, files);
  const extractedBytes = [...keep].reduce((sum, name) => sum + files.get(name).length, 0);
  if (extractedBytes > 300_000_000) throw typed("SIZE_LIMIT", "Sketchfab model dependency bundle exceeds the bounded extraction size");
  const packageHash = crypto.createHash("sha256");
  for (const name of [...keep].sort()) packageHash.update(name).update("\0").update(sha256(files.get(name))).update("\n");
  const parent = path.dirname(destination), stage = path.join(parent, `.sketchfab-${uid}-${crypto.randomUUID()}`);
  fs.mkdirSync(parent, {recursive: true});
  fs.mkdirSync(stage, {recursive: false});
  try {
    for (const name of keep) {
      const target = path.join(stage, ...name.split("/"));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, files.get(name), {flag: "wx"});
    }
    fs.renameSync(stage, destination);
  } catch (error) {
    fs.rmSync(stage, {recursive: true, force: true});
    throw classifyError(error, token);
  }
  const modelFile = path.join(destination, ...main.name.split("/"));
  return {providerId: "sketchfab", providerItemId: uid, modelFile, modelFormat: main.kind, archiveSizeBytes: archiveBytes.length, extractedBytes, contentHash: packageHash.digest("hex"), modelSha256: sha256(files.get(main.name)), extractedFiles: [...keep].sort()};
}
