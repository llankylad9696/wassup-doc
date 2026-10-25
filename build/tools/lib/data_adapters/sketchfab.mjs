import crypto from "node:crypto";
import {DataSourceError} from "../data_source_router.mjs";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {loadEnv, credential} from "../env.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";

export const SKETCHFAB_API_ROOT = "https://api.sketchfab.com/v3";
export const SKETCHFAB_DATA_API_DOCS_URL = "https://sketchfab.com/developers/data-api/v3";
export const SKETCHFAB_DOWNLOAD_DOCS_URL = "https://sketchfab.com/developers/download-api/downloading-models";
export const SKETCHFAB_LICENSE_DOCS_URL = "https://sketchfab.com/blogs/community/refine-downloadable-model-searches-with-new-license-filters/";
export const SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES = 50_000_000;

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => String(value ?? "").trim();
const asObject = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
const endpointUrl = uid => `${SKETCHFAB_API_ROOT}/models/${encodeURIComponent(String(uid))}/download`;
const safeSearchUrl = value => {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) if (/token|key|secret|password/i.test(key)) url.searchParams.set(key, "[REDACTED]");
  return url.toString();
};
const redactSecret = (value, secret) => secret ? String(value ?? "").split(secret).join("[REDACTED:SKETCHFAB_API_TOKEN]") : String(value ?? "");
function isTransportFailure(error) {
  const seen = new Set();
  for (let current = error; current && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (["AbortError", "TimeoutError"].includes(current.name) || /fetch failed|network error|socket|timed out/i.test(String(current.message || ""))) return true;
    if (/^(?:ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT)$/.test(String(current.code || ""))) return true;
  }
  return false;
}

function loadToken(root, env) {
  const mergedEnv = env || {...loadEnv(root), ...process.env};
  const token = credential(mergedEnv, "SKETCHFAB_API_TOKEN");
  if (!token) throw new DataSourceError("AUTH_UNAVAILABLE", "Sketchfab API token is missing (SKETCHFAB_API_TOKEN)");
  return {token, mergedEnv};
}

function licenseValue(model) {
  const license = model?.license;
  if (typeof license === "string") return license.trim();
  const row = asObject(license);
  return text(row.slug || row.name || row.label || row.title);
}

function classifyLicense(value) {
  const raw = text(value);
  const normalized = raw.toLowerCase().replace(/[ _]+/g, "-").replace(/--+/g, "-");
  if (!normalized) return {allowed: false, reason: "license is absent"};
  if (/\b(?:editorial|non-commercial|noncommercial|nc|no-derivatives|no-derivative|nd)\b/.test(normalized) || /(?:^|-)nc(?:-|$)|(?:^|-)nd(?:-|$)/.test(normalized)) return {allowed: false, reason: `license restricts commercial use or modification: ${raw}`};
  if (["cc0", "cc-0", "public-domain", "public domain"].includes(normalized)) return {allowed: true, family: "cc0", label: raw, licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/"};
  if (["by", "cc-by", "cc-attribution", "cc-attribution-4.0", "cc-by-4.0", "cc-by-3.0", "cc-by-2.0"].includes(normalized)) return {allowed: true, family: "cc-by", label: raw, licenseUrl: "https://creativecommons.org/licenses/by/4.0/"};
  if (["by-sa", "cc-by-sa", "cc-attribution-sharealike", "cc-attribution-share-alike", "cc-by-sa-4.0", "cc-by-sa-3.0", "cc-by-sa-2.0"].includes(normalized)) return {allowed: true, family: "cc-by-sa", label: raw, licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/"};
  if (["standard", "standard-license", "standard-rf", "royalty-free-standard"].includes(normalized)) return {allowed: true, family: "sketchfab-standard", label: raw, licenseUrl: SKETCHFAB_LICENSE_DOCS_URL};
  return {allowed: false, reason: `license is not in the commercial-use allowlist: ${raw}`};
}

function modelUrl(model) {
  const candidate = text(model?.viewerUrl || model?.url);
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && /(^|\.)sketchfab\.com$/i.test(url.hostname) ? url.toString() : "";
  } catch { return ""; }
}

function authorDetails(model) {
  const user = asObject(model?.user || model?.author);
  const name = text(user.displayName || user.username || user.name || model?.authorName);
  const profile = text(user.profileUrl || user.url);
  return {name, profileUrl: /^https:\/\/(?:www\.)?sketchfab\.com\//i.test(profile) ? profile : null};
}

function attributionFor({title, author, modelUrl: url, license}) {
  const attribution = `"${title}" by ${author.name} on Sketchfab; ${url}; ${license.label} (${license.licenseUrl})`;
  if (license.family === "sketchfab-standard") return `${attribution}. Standard License permits commercial use; retain this model and license record.`;
  if (license.family === "cc0") return `${attribution}. Attribution is recorded for provenance; CC0 does not require attribution.`;
  return attribution;
}

export function sketchfabModelCandidate(model) {
  const uid = text(model?.uid || model?.id);
  const title = text(model?.name || model?.title);
  const licenseText = licenseValue(model);
  const license = classifyLicense(licenseText);
  const author = authorDetails(model);
  const recordUrl = modelUrl(model);
  if (model?.isDownloadable !== true) return {candidate: null, rejection: {uid: uid || null, title: title || null, license: licenseText || null, reason: "model is not marked downloadable"}};
  if (!license.allowed) return {candidate: null, rejection: {uid: uid || null, title: title || null, license: licenseText || null, reason: license.reason}};
  if (!uid) return {candidate: null, rejection: {uid: null, title: title || null, license: licenseText, reason: "model uid is missing"}};
  if (!title) return {candidate: null, rejection: {uid, title: null, license: licenseText, reason: "model title is missing"}};
  if (!recordUrl) return {candidate: null, rejection: {uid, title, license: licenseText, reason: "official Sketchfab model URL is missing"}};
  if (!author.name) return {candidate: null, rejection: {uid, title, license: licenseText, reason: "model author is missing, so required attribution cannot be built"}};
  const requiredAttribution = attributionFor({title, author, modelUrl: recordUrl, license});
  const downloadEndpoint = endpointUrl(uid);
  const rights = {license: license.label, attribution: requiredAttribution, commercialUse: true, evidenceRef: recordUrl, licenseUrl: license.licenseUrl, licenseFamily: license.family};
  return {
    candidate: {
      id: `sketchfab:${uid}`,
      provider: "sketchfab",
      providerId: uid,
      providerAssetId: uid,
      title,
      description: text(model?.description),
      mediaType: "model3d",
      format: null,
      assetType: "model",
      modelUrl: recordUrl,
      recordUrl,
      sourceUrl: recordUrl,
      downloadEndpoint,
      downloadUrl: downloadEndpoint,
      creator: author.name,
      author,
      license: license.label,
      requiredAttribution,
      attribution: requiredAttribution,
      rights,
      rawRights: license.label,
      rightsStatus: "machine-recognized",
      commercialUse: true,
      sizeBytes: null,
    },
    rejection: null,
  };
}

export function sanitizeSketchfabSearchResponse(body) {
  const results = Array.isArray(body?.results) ? body.results : Array.isArray(body?.results?.models) ? body.results.models : [];
  const models = results.map(model => ({
    uid: text(model?.uid || model?.id),
    name: text(model?.name || model?.title),
    description: text(model?.description),
    viewerUrl: modelUrl(model) || null,
    isDownloadable: model?.isDownloadable === true,
    license: licenseValue(model) || null,
    user: (() => { const author = authorDetails(model); return {displayName: author.name || null, profileUrl: author.profileUrl}; })(),
    archives: Array.isArray(model?.archives) ? model.archives.map(archive => ({format: text(archive?.format) || null, size: Number.isFinite(Number(archive?.size)) ? Number(archive.size) : null})) : undefined,
  }));
  return {results: models, next: typeof body?.next === "string" ? body.next : null, previous: typeof body?.previous === "string" ? body.previous : null, totalCount: Number.isFinite(Number(body?.totalCount)) ? Number(body.totalCount) : null};
}

export function sanitizeSketchfabDownloadResponse(body) {
  const safeArchive = value => {
    const row = asObject(value);
    return Object.keys(row).length ? {url: typeof row.url === "string" && /^https:\/\//i.test(row.url) ? "https://download.example.test/redacted-archive.zip" : null, expires: Number.isFinite(Number(row.expires)) ? Number(row.expires) : null, size: Number.isFinite(Number(row.size)) ? Number(row.size) : null} : undefined;
  };
  return {gltf: safeArchive(body?.gltf), usdz: safeArchive(body?.usdz)};
}

async function requestDocument(url, {token, transport = null, fetchJson: injectedFetch = null} = {}) {
  const options = {method: "GET", headers: {accept: "application/json", authorization: `Token ${token}`}, timeoutMs: 30_000};
  if (transport) return transport(url, options);
  if (injectedFetch) return injectedFetch(url, options);
  return requestJson(url, {headers: options.headers}, options.timeoutMs);
}

async function recordExchange({url, request, token, transport, fetchJson: injectedFetch, exchanges, projection, operation}) {
  try {
    const body = await requestDocument(url, {token, transport, fetchJson: injectedFetch});
    const safeBody = projection(body);
    exchanges.push({operation, method: "GET", url: safeSearchUrl(url), credentialEnvName: "SKETCHFAB_API_TOKEN", authorization: "[REDACTED:SKETCHFAB_API_TOKEN]", status: 200, response: safeBody, sha256: sha256(JSON.stringify(safeBody))});
    return body;
  } catch (error) {
    const status = Number(error?.status) || null;
    exchanges.push({operation, method: "GET", url: safeSearchUrl(url), credentialEnvName: "SKETCHFAB_API_TOKEN", authorization: "[REDACTED:SKETCHFAB_API_TOKEN]", status, response: null, sha256: null, errorCode: error?.code || null, message: redactSecret(error?.message, token).slice(0, 500)});
    if (error instanceof DataSourceError) throw new DataSourceError(error.code, redactSecret(error.message, token), {exchanges});
    if (status === 401 || status === 403) throw new DataSourceError("AUTH_UNAVAILABLE", "Sketchfab authorization is unavailable (SKETCHFAB_API_TOKEN)", {exchanges});
    if (status === 429) throw new DataSourceError("RATE_LIMIT", redactSecret(error?.message, token), {exchanges});
    if (status >= 500 || isTransportFailure(error)) throw new DataSourceError("TRANSPORT_FAILURE", redactSecret(error?.message, token), {exchanges});
    throw new DataSourceError("PROVIDER_SHAPE_ERROR", redactSecret(error?.message, token).slice(0, 500), {exchanges});
  }
}

/** Search the Sketchfab Data API v3 for downloadable models and keep explicit rights decisions. */
export async function searchSketchfabModels(query, {root = process.cwd(), env = null, transport = null, fetchJson: injectedFetch = null, exchanges = [], count = 10} = {}) {
  const textQuery = text(query);
  if (!textQuery) throw new DataSourceError("INPUT_INVALID", "Sketchfab model query is empty");
  const {token} = loadToken(root, env);
  const url = new URL(`${SKETCHFAB_API_ROOT}/search`);
  url.searchParams.set("type", "models");
  url.searchParams.set("q", textQuery);
  url.searchParams.set("downloadable", "true");
  url.searchParams.set("count", String(Math.min(20, Math.max(1, Math.trunc(Number(count) || 10)))));
  const body = await recordExchange({url: url.toString(), token, transport, fetchJson: injectedFetch, exchanges, projection: sanitizeSketchfabSearchResponse, operation: "search"});
  const rows = Array.isArray(body?.results) ? body.results : Array.isArray(body?.results?.models) ? body.results.models : null;
  if (!rows) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Sketchfab search response does not contain results[]", {exchanges});
  const candidates = [], rejected = [];
  for (const model of rows) {
    const result = sketchfabModelCandidate(model);
    if (result.candidate) candidates.push(result.candidate);
    else rejected.push(result.rejection);
  }
  return {query: textQuery, candidates, rejected, totalAvailable: Number(body?.totalCount ?? rows.length), next: typeof body?.next === "string" ? safeSearchUrl(body.next) : null, exchanges};
}

/** Request the temporary archive URL for one already-accepted model; it does not fetch or save archive bytes. */
export async function requestSketchfabDownload({candidate, uid, root = process.cwd(), env = null, transport = null, fetchJson: injectedFetch = null, exchanges = []} = {}) {
  const model = candidate || {};
  const modelId = text(uid || model.providerAssetId || model.providerId || model.uid);
  if (!modelId) throw new DataSourceError("INPUT_INVALID", "Sketchfab download requires a model uid");
  const license = classifyLicense(model.license);
  if (!candidate || candidate.provider !== "sketchfab" || !license.allowed || candidate.commercialUse !== true || !candidate.requiredAttribution || !candidate.modelUrl) throw new DataSourceError("RIGHTS_UNAVAILABLE", "Sketchfab download refused because the candidate lacks an allowed commercial-use license and attribution");
  const {token} = loadToken(root, env);
  const url = endpointUrl(modelId);
  const body = await recordExchange({url, token, transport, fetchJson: injectedFetch, exchanges, projection: sanitizeSketchfabDownloadResponse, operation: "download-info"});
  const archives = [body?.gltf, body?.usdz].filter(row => row && typeof row.url === "string" && /^https:\/\//i.test(row.url));
  if (!archives.length) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Sketchfab download endpoint returned no HTTPS model archive URL", {exchanges});
  const advertisedBytes = archives.map(row => Number(row.size)).filter(value => Number.isFinite(value) && value >= 0);
  if (advertisedBytes.some(size => size > SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES)) throw new DataSourceError("SIZE_LIMIT", "Sketchfab model archive exceeds the fifty MiB probe ceiling", {exchanges, maxBytes: SKETCHFAB_MAX_PROBE_DOWNLOAD_BYTES});
  return {modelUid: modelId, endpoint: url, archives: archives.map(row => ({format: row === body.gltf ? "gltf" : "usdz", expires: Number(row.expires) || null, sizeBytes: Number.isFinite(Number(row.size)) ? Number(row.size) : null})), downloadedBytes: 0, exchanges};
}

/** Router adapter matching the generic routed-value envelope used by wikidata-p625-v1. */
export async function sketchfabAdapter({label, source, root = process.cwd(), transport = null, env = null, fetchJson: injectedFetch = null} = {}) {
  const exchanges = [];
  const run = () => searchSketchfabModels(label, {root, env, transport, fetchJson: injectedFetch, exchanges});
  try {
    const result = await withRequestPolicy({totalDeadlineMs: 65_000}, transport || injectedFetch ? run : () => withProviderDispatch({root, provider: source?.ratePolicy?.providerKey || "sketchfab", model: "data-api-v3-search", endpoint: "/v3/search", scopeValue: label, fetcher: run}));
    if (!result.candidates.length) throw new DataSourceError("NOT_FOUND", `Sketchfab returned no commercially usable attributed model for ${JSON.stringify(label)}`, {rejected: result.rejected, exchanges});
    return {
      value: {type: "model-asset-ref", label: text(label), candidates: result.candidates},
      sourceUrl: result.candidates[0].modelUrl,
      disambiguation: {method: "downloadable-commercial-license-attribution-filter", matchedTerms: []},
      exchanges,
      rejected: result.rejected,
    };
  } catch (error) {
    if (error instanceof DataSourceError) throw error;
    const {token} = loadToken(root, env);
    throw new DataSourceError("PROVIDER_SHAPE_ERROR", redactSecret(error?.message, token).slice(0, 500), {exchanges});
  }
}
