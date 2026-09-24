import {asUrl, requestJson} from "../http.mjs";
import {credential} from "../env.mjs";
import {normalizeToken, DEFAULT_LANGUAGE} from "../lexical_normalization.mjs";

const MEDIA_EXTENSIONS = Object.freeze({
  image: /\.(?:jpe?g|png|gif|webp|tiff?|bmp)(?:[?#].*)?$/i,
  video: /\.(?:mp4|mov|m4v|webm|mpeg|mpg|avi)(?:[?#].*)?$/i,
  audio: /\.(?:mp3|wav|ogg|oga|flac|m4a)(?:[?#].*)?$/i,
  document: /\.(?:pdf|jpe?g|png|tiff?|gif)(?:[?#].*)?$/i,
});

export const ARCHIVAL_RIGHTS_CLASSES = Object.freeze(["public-domain", "cc0", "cc-by", "cc-by-sa", "review-required"]);
export const ARCHIVAL_PROVIDER_IDS = Object.freeze(["nara", "loc", "dpla", "internet-archive", "noaa-photo", "usgs", "commons-agency"]);

export const DPLA_ALLOWED_RIGHTS = Object.freeze([
  "http://rightsstatements.org/vocab/NoC-US/1.0/",
  "https://rightsstatements.org/vocab/NoC-US/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  "https://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/mark/1.0/",
  "https://creativecommons.org/publicdomain/mark/1.0/",
  "http://creativecommons.org/licenses/by/4.0/",
  "https://creativecommons.org/licenses/by/4.0/",
  "http://creativecommons.org/licenses/by-sa/4.0/",
  "https://creativecommons.org/licenses/by-sa/4.0/",
]);
const DPLA_FILTER_RIGHTS = Object.freeze([
  "http://rightsstatements.org/vocab/NoC-US/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/mark/1.0/",
  "http://creativecommons.org/licenses/by/4.0/",
  "http://creativecommons.org/licenses/by-sa/4.0/",
]);

export class ProviderAdapterError extends Error {
  constructor(provider, code, message, details = {}) {
    super(`${provider}:${code}: ${message}`);
    this.name = "ProviderAdapterError";
    this.provider = provider;
    this.code = code;
    Object.assign(this, details);
  }
}

const text = value => String(value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const first = value => Array.isArray(value) ? value[0] : value;
const asArray = value => Array.isArray(value) ? value : value == null ? [] : [value];
const firstText = (...values) => values.flatMap(value => asArray(value)).map(text).find(Boolean) || "";
const absoluteUrl = value => {
  try { return /^https?:\/\//i.test(String(value)) ? String(value) : ""; } catch { return ""; }
};

export function collectUrls(value, output = []) {
  if (typeof value === "string") {
    const url = absoluteUrl(value);
    if (url && !output.includes(url)) output.push(url);
  } else if (Array.isArray(value)) {
    for (const item of value) collectUrls(item, output);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectUrls(item, output);
  }
  return output;
}

function collectNamedValues(value, names, output = [], seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return output;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) collectNamedValues(item, names, output, seen);
    return output;
  }
  for (const [key, item] of Object.entries(value)) {
    if (names.has(key)) output.push(item);
    collectNamedValues(item, names, output, seen);
  }
  return output;
}

function descriptorMatches(descriptor, mediaType) {
  const value = String(descriptor || "").toLowerCase();
  if (!value) return false;
  if (mediaType === "video") return /video|mpeg|quicktime|mp4|mov|webm|film|moving image/.test(value);
  if (mediaType === "audio") return /audio|mpeg audio|mp3|wav|ogg|flac|sound recording/.test(value);
  if (mediaType === "document") return /pdf|document|textual record|newspaper|djvu/.test(value);
  return /image|photo|photograph|jpeg|jpg|png|tiff|map|graphic/.test(value);
}

function mediaUrl(urls, mediaType) {
  const kind = mediaType === "map" ? "image" : mediaType === "document" ? "document" : mediaType;
  const expression = MEDIA_EXTENSIONS[kind] || MEDIA_EXTENSIONS.image;
  return urls.find(url => expression.test(url)) || null;
}

function incrementReason(reasons, reason) {
  if (!reasons) return;
  const key = String(reason || "unknown");
  reasons[key] = Number(reasons[key] || 0) + 1;
}

function reject(diagnostics, reason, providerId = "") {
  if (!diagnostics) return;
  incrementReason(diagnostics.rejectionReasons, reason);
  if (Array.isArray(diagnostics.rejections) && diagnostics.rejections.length < 100) diagnostics.rejections.push({providerId: providerId || null, reason});
}

function mimeFor(url, mediaType, explicit = "") {
  if (explicit) return String(explicit);
  const value = String(url || "").toLowerCase();
  if (/\.pdf(?:[?#]|$)/.test(value)) return "application/pdf";
  if (/\.(?:mp4|m4v)(?:[?#]|$)/.test(value)) return "video/mp4";
  if (/\.mov(?:[?#]|$)/.test(value)) return "video/quicktime";
  if (/\.webm(?:[?#]|$)/.test(value)) return "video/webm";
  if (/\.mp3(?:[?#]|$)/.test(value)) return "audio/mpeg";
  if (/\.wav(?:[?#]|$)/.test(value)) return "audio/wav";
  if (/\.png(?:[?#]|$)/.test(value)) return "image/png";
  if (/\.gif(?:[?#]|$)/.test(value)) return "image/gif";
  if (/\.webp(?:[?#]|$)/.test(value)) return "image/webp";
  if (/\.tiff?(?:[?#]|$)/.test(value)) return "image/tiff";
  if (/\.(?:jpe?g)(?:[?#]|$)/.test(value)) return "image/jpeg";
  return mediaType === "video" ? "video/*" : mediaType === "audio" ? "audio/*" : mediaType === "document" ? "application/octet-stream" : "image/*";
}

export function findMediaUrl(value, mediaType = "image") {
  const typed = [];
  const visit = (node, inheritedDescriptor = "", fieldName = "") => {
    if (typeof node === "string") {
      const url = absoluteUrl(node);
      if (url && (mediaUrl([url], mediaType) || descriptorMatches(`${inheritedDescriptor} ${fieldName}`, mediaType))) typed.push(url);
      return;
    }
    if (Array.isArray(node)) { for (const item of node) visit(item, inheritedDescriptor, fieldName); return; }
    if (!node || typeof node !== "object") return;
    const localDescriptor = [node.mime, node.mimeType, node.contentType, node.fileType, node.format, node.mediaType, node.objectType, node.type].filter(Boolean).join(" ") || inheritedDescriptor;
    for (const [key, item] of Object.entries(node)) visit(item, localDescriptor, key);
  };
  visit(value);
  return typed[0] || mediaUrl(collectUrls(value), mediaType);
}

function rightsText(value) {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(rightsText).filter(Boolean).join(" | ");
  if (value && typeof value === "object") return [value.uri, value.url, value.label, value.name, value.value, value.status, value.statement, value.text].map(rightsText).filter(Boolean).join(" | ");
  return "";
}

function rightsUriKey(value) {
  return String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "http://");
}

function dplaAllowedRights(values) {
  const allowed = new Set(DPLA_ALLOWED_RIGHTS.map(rightsUriKey));
  return values.flatMap(value => collectUrls(value)).some(value => allowed.has(rightsUriKey(value)));
}

function iiifImageCandidates(manifest) {
  const images = [];
  const add = (service, image, width = 0, height = 0) => {
    const serviceUrl = absoluteUrl(service);
    const imageUrl = absoluteUrl(image);
    if (serviceUrl) images.push({url: `${serviceUrl.replace(/\/$/, "")}/full/max/0/default.jpg`, width: Number(width) || 0, height: Number(height) || 0, source: "iiif-manifest"});
    else if (imageUrl) images.push({url: imageUrl, width: Number(width) || 0, height: Number(height) || 0, source: "iiif-manifest"});
  };
  const canvases = [
    ...asArray(manifest?.items),
    ...asArray(manifest?.sequences?.[0]?.canvases),
  ];
  for (const canvas of canvases) {
    const annotationPages = asArray(canvas?.items);
    for (const page of annotationPages) {
      for (const annotation of asArray(page?.items)) {
        const body = annotation?.body || annotation?.resource || {};
        const service = first(body?.service)?.id || first(body?.service)?.["@id"] || body?.service?.id || body?.service?.["@id"];
        add(service, body?.id || body?.["@id"], body?.width || canvas?.width, body?.height || canvas?.height);
      }
    }
    for (const annotation of asArray(canvas?.images)) {
      const resource = annotation?.resource || annotation?.body || {};
      const service = first(resource?.service)?.id || first(resource?.service)?.["@id"] || resource?.service?.id || resource?.service?.["@id"];
      add(service, resource?.id || resource?.["@id"], resource?.width || canvas?.width, resource?.height || canvas?.height);
    }
  }
  return images.sort((a, b) => (b.width * b.height) - (a.width * a.height));
}

function dplaPartnerResolution(item, mediaType) {
  const shownAt = absoluteUrl(item?.isShownAt);
  if (!shownAt || mediaType !== "image") return null;
  const width = Number(item?.width || item?.imageWidth || item?.sourceResource?.width || 0) || 0;
  const height = Number(item?.height || item?.imageHeight || item?.sourceResource?.height || 0) || 0;
  if (/loc\.gov|tile\.loc\.gov/i.test(shownAt)) return {status: "blocked-partner", reason: "loc-partner-blocked"};
  if (/catalog\.archives\.gov/i.test(shownAt)) {
    const objectUrl = collectNamedValues(item, new Set(["objectUrl", "objectURL"]))
      .flatMap(value => collectUrls(value)).find(url => mediaUrl([url], mediaType));
    if (objectUrl) return {url: objectUrl, width, height, source: "nara-objectUrl"};
  }
  if (/contentdm/i.test(shownAt)) {
    const image = collectNamedValues(item, new Set(["image", "imageUrl", "fileUrl"]))
      .flatMap(value => collectUrls(value)).find(url => mediaUrl([url], mediaType));
    if (image) return {url: image, width, height, source: "contentdm"};
    const match = shownAt.match(/^(https?:\/\/[^/]+).*?\/digital\/(?:api\/singleitem\/)?collection\/([^/]+)\/id\/([^/?#]+)/i);
    if (match) return {url: `${match[1]}/digital/api/singleitem/collection/${encodeURIComponent(match[2])}/id/${encodeURIComponent(match[3])}/file`, width, height, source: "contentdm"};
  }
  if (/digitalcommonwealth\.org|collections\.leventhalmap\.org/i.test(shownAt)) return {manifest: `${shownAt.replace(/\/$/, "")}/manifest`, source: "digital-commonwealth-iiif"};
  if (/calisphere/i.test(shownAt) && item?.calisphere?.iiifManifest) return {manifest: item.calisphere.iiifManifest, source: "calisphere-iiif"};
  return null;
}

function meetsGeometry(value, geometryTarget) {
  if (!geometryTarget) return true;
  const width = Number(value?.width || 0), height = Number(value?.height || 0);
  return width > 0 && height > 0 && width >= Number(geometryTarget.width || 0) && height >= Number(geometryTarget.height || 0);
}

async function resolveDplaFullResolution(item, mediaType, request, {maxResolutionRequests = 4, maxProviderRequests = 5, state = null, geometryTarget = null} = {}) {
  const manifestValue = [
    item?.iiifManifest, item?.iiif_manifest, item?.iiif?.manifest,
    ...collectNamedValues(item, new Set(["iiifManifest", "iiif_manifest", "manifest"])),
  ].find(Boolean);
  let manifest = manifestValue;
  if (typeof manifest === "string" && /^https?:\/\//i.test(manifest)) {
    if (state && (state.requests >= maxResolutionRequests || state.totalRequests >= maxProviderRequests)) return {status: "pending", source: "pending", reason: "resolution-request-budget"};
    if (state) { state.requests++; state.totalRequests++; }
    manifest = await json("dpla", manifest, {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
  }
  const fromManifest = iiifImageCandidates(manifest)[0];
  if (fromManifest) {
    if (geometryTarget && !meetsGeometry(fromManifest, geometryTarget)) return {status: "pending", source: fromManifest.source, reason: Number(fromManifest.width || 0) > 0 && Number(fromManifest.height || 0) > 0 ? "below-geometry-target" : "geometry-unverified", width: fromManifest.width, height: fromManifest.height};
    const manifestSource = item?.calisphere?.iiifManifest ? "calisphere-iiif" : fromManifest.source;
    return {status: "resolved", ...fromManifest, source: manifestSource};
  }
  const partner = dplaPartnerResolution(item, mediaType);
  if (partner?.url) {
    if (geometryTarget && !partner.width && !partner.height) return {status: "pending", source: partner.source, reason: "geometry-unverified"};
    if (!meetsGeometry(partner, geometryTarget)) return {status: "pending", source: partner.source, reason: "below-geometry-target", width: partner.width, height: partner.height};
    return {status: "resolved", ...partner};
  }
  if (partner?.manifest) {
    let partnerManifest = partner.manifest;
    if (typeof partnerManifest === "string" && /^https?:\/\//i.test(partnerManifest)) {
      if (state && (state.requests >= maxResolutionRequests || state.totalRequests >= maxProviderRequests)) return {status: "pending", source: partner.source, reason: "resolution-request-budget"};
      if (state) { state.requests++; state.totalRequests++; }
      try { partnerManifest = await json("dpla", partnerManifest, {requestJson: request, requestOptions: {headers: {accept: "application/json"}}}); }
      catch { return {status: "pending", source: partner.source, reason: "partner-manifest-request-failed"}; }
    }
    const image = iiifImageCandidates(partnerManifest)[0];
    if (image && meetsGeometry(image, geometryTarget)) return {status: "resolved", ...image, source: partner.source || image.source};
    if (image) return {status: "pending", source: partner.source || image.source, reason: "below-geometry-target", width: image.width, height: image.height};
  }
  const direct = asArray(item?.hasView).flatMap(view => [view?.["@id"], view?.id, view?.url, view?.isShownBy, ...collectUrls(view)]).map(absoluteUrl).find(url => mediaUrl([url], mediaType)) || "";
  if (direct) {
    if (geometryTarget) return {status: "pending", source: "hasView", reason: "geometry-unverified"};
    return {status: "resolved", url: direct, source: "hasView"};
  }
  return {status: "pending", source: "pending", reason: partner?.reason || "full-resolution-not-exposed"};
}

const PROPRIETARY_RIGHTS = /all rights reserved|rights[- ]managed|editorial use only|used by permission|with permission|copyright restrictions?|copyrighted|\b(?:under|in)[_ -]+copyright\b|copyright status(?: is)? unknown|\brestricted\b|permission required|third.?party|commercial license|not for redistribution|non.?commercial|\bnc\b|no.?derivatives|\bnd\b/i;

export function normalizeArchivalRights(provider, rawValue, {agencyPublicDomain = false} = {}) {
  const rawRights = rightsText(rawValue);
  const value = rawRights.toLowerCase();
  const restricted = PROPRIETARY_RIGHTS.test(value) || /rightsstatements\.org\/vocab\/(?:inc|inc-|restricted)/i.test(value);
  let license = "review-required";
  if (!restricted && /(?:creativecommons\.org\/publicdomain\/zero|\bcc0\b|creative commons zero)/i.test(value)) license = "cc0";
  else if (!restricted && /(?:creativecommons\.org\/licenses\/by-sa|cc[- /]?by[- /]?sa|attribution[- ]sharealike)/i.test(value)) license = "cc-by-sa";
  else if (!restricted && /(?:creativecommons\.org\/licenses\/by(?:\/|\b)|cc[- /]?by\b|creative commons attribution)/i.test(value)) license = "cc-by";
  else if (!restricted && (/rightsstatements\.org\/vocab\/(?:noc|noc-|no known copyright)/i.test(value)
    || /no known copyright|not[_ -]?in[_ -]?copyright|public[ -]?domain|publicdomain|pd-usgov|\bunrestricted\b|u\.?s\.? government work|government work/i.test(value))) license = "public-domain";
  else if (!restricted && agencyPublicDomain) license = "public-domain";
  const usable = license !== "review-required";
  return {
    rawRights,
    normalizedClass: license,
    license,
    rightsStatus: usable ? "machine-recognized" : "not-usable",
    usable,
    reason: usable ? "explicit-rights-evidence" : rawRights ? "rights-unknown-or-restricted" : "rights-missing",
    provider,
  };
}

function throwRights(provider, recordId, rights) {
  throw new ProviderAdapterError(provider, "rights-not-usable", `record ${recordId} has no explicit usable rights evidence`, {recordId, rightsClass: rights.normalizedClass, rawRights: rights.rawRights});
}

function providerResult(candidates, {totalAvailable = candidates.length, next = null, responseShape = "unknown", diagnostics = null} = {}) {
  return {candidates, totalAvailable: Number(totalAvailable ?? candidates.length) || candidates.length, next, responseShape, ...(diagnostics ? {diagnostics} : {})};
}

function relevance(query, values) {
  const queryTerms = [...new Set(text(query).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).filter(term => term.length >= 4))];
  const haystack = values.map(text).join(" ").toLowerCase();
  const haystackTerms = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
  const matchedTerms = queryTerms.filter(term => haystackTerms.has(term) || haystackTerms.has(normalizeToken(term, {language: DEFAULT_LANGUAGE})));
  const coverage = queryTerms.length ? matchedTerms.length / queryTerms.length : 0;
  return {queryTerms, matchedTerms, relevanceCoverage: coverage, relevanceScore: Math.round(coverage * 100), relevanceWarning: queryTerms.length > 0 && (matchedTerms.length < Math.min(2, queryTerms.length) || coverage < 0.5)};
}

export function normalizeArchivalCandidate(provider, query, data) {
  const providerId = String(data.providerId ?? data.providerAssetId ?? "").trim();
  const downloadUrl = absoluteUrl(data.downloadUrl || data.mediaUrl || data.sourceUrl);
  const previewUrl = absoluteUrl(data.previewUrl) || downloadUrl;
  const recordUrl = absoluteUrl(data.recordUrl);
  if (!providerId || !downloadUrl || !recordUrl) throw new ProviderAdapterError(provider, "candidate-malformed", "candidate needs provider id, media URL, and source page URL", {providerId});
  const rights = data.rights && typeof data.rights === "object" ? data.rights : normalizeArchivalRights(provider, data.rawRights, {agencyPublicDomain: data.agencyPublicDomain === true});
  if (!rights.usable) throwRights(provider, providerId, rights);
  const title = text(data.title) || "Untitled";
  const rel = relevance(query, [title, data.description, recordUrl]);
  return {
    id: `${provider}:${providerId}`,
    provider,
    providerId,
    providerAssetId: providerId,
    sourceUrl: downloadUrl,
    query,
    title,
    description: text(data.description),
    mediaType: data.mediaType || "image",
    mime: mimeFor(downloadUrl, data.mediaType || "image", data.mime || data.mimeType),
    format: data.format || null,
    sizeBytes: Number(data.sizeBytes || 0) || null,
    previewUrl,
    thumbnailUrl: absoluteUrl(data.thumbnailUrl),
    fullResolutionUrl: data.fullResolutionUrl ? absoluteUrl(data.fullResolutionUrl) : data.fullResolutionRequired ? null : downloadUrl,
    fullResolutionRequired: data.fullResolutionRequired === true,
    mediaResolutionSource: text(data.mediaResolutionSource),
    resolutionStatus: text(data.resolutionStatus) || (data.fullResolutionRequired ? "pending" : "resolved"),
    fullResolutionResolved: data.fullResolutionResolved === true,
    resolutionWidth: Number(data.resolutionWidth || 0) || null,
    resolutionHeight: Number(data.resolutionHeight || 0) || null,
    previewOnly: data.previewOnly === true,
    reviewable: data.reviewable !== false,
    finalMediaEligible: data.finalMediaEligible !== false,
    downloadUrl,
    recordUrl,
    sourcePageUrl: recordUrl,
    creator: text(data.creator) || "Unknown",
    date: text(data.date),
    width: Number(data.width || 0) || null,
    height: Number(data.height || 0) || null,
    duration: Number(data.duration || 0) || null,
    rawRights: rights.rawRights,
    rightsStatement: rights.rawRights,
    license: rights.license,
    rightsStatus: rights.rightsStatus,
    attribution: text(data.attribution),
    originatingAgency: text(data.originatingAgency),
    commonsFilePageUrl: absoluteUrl(data.commonsFilePageUrl),
    licenseTemplate: text(data.licenseTemplate),
    rights,
    downloadLocation: data.downloadLocation || "",
    fetchedAt: new Date().toISOString(),
    relevanceQueryTerms: rel.queryTerms,
    relevanceMatchedTerms: rel.matchedTerms,
    relevanceNormalizedMatches: [],
    relevanceTermCount: rel.queryTerms.length,
    relevanceMatchedTermCount: rel.matchedTerms.length,
    relevanceCoverage: rel.relevanceCoverage,
    relevanceScore: rel.relevanceScore,
    relevanceWarning: rel.relevanceWarning,
  };
}

export function isBotChallengeResponse(value) {
  const body = [value?.message, value?.responseBody, value?.body, value].map(item => typeof item === "string" ? item : "").join(" ");
  return /just a moment|cf-chl-|cloudflare|checking your browser|verify you are human|enable javascript and cookies|<!doctype html|<html[\s>]/i.test(body);
}

async function json(provider, url, options = {}, timeoutMs = 40000) {
  const fn = options.requestJson || requestJson;
  try {
    const result = await fn(url, options.requestOptions || {}, timeoutMs);
    if (isBotChallengeResponse(result)) throw new ProviderAdapterError(provider, "provider-blocked-bot-challenge", "provider returned a bot-protection challenge", {url});
    if (result && typeof result === "object" && result.error) {
      const message = typeof result.error === "string" ? result.error : result.error.message || JSON.stringify(result.error);
      throw new ProviderAdapterError(provider, "provider-request-failed", `${provider} API error: ${message}`, {url, apiError: result.error});
    }
    return result;
  }
  catch (error) {
    if (error instanceof ProviderAdapterError) throw error;
    if (isBotChallengeResponse(error)) throw new ProviderAdapterError(provider, "provider-blocked-bot-challenge", "provider returned a bot-protection challenge", {status: Number(error?.status || 0), url, cause: error});
    const status = Number(error?.status || 0);
    const code = status === 401 || status === 403 ? "provider-auth-failed" : status === 429 ? "rate-limited" : status >= 500 ? "provider-transient-failure" : "provider-request-failed";
    throw new ProviderAdapterError(provider, code, String(error?.message || error), {status, retryAfterMs: error?.retryAfterMs || 0, cause: error});
  }
}

function limitOf(value, ceiling = 25) { return Math.max(1, Math.min(Number(value) || 10, ceiling)); }
function addCandidate(output, provider, query, data, diagnostics = null) {
  try { output.push(normalizeArchivalCandidate(provider, query, data)); }
  catch (error) {
    if (error instanceof ProviderAdapterError && ["rights-not-usable", "candidate-malformed"].includes(error.code)) {
      reject(diagnostics, error.code, data.providerId);
      return;
    }
    throw error;
  }
}

function naraRecord(hit) { return hit?._source?.record || hit?._source || hit?.record || hit || {}; }

function naraRestrictionStatus(record) {
  const entries = [...asArray(record?.useRestriction), ...asArray(record?.useRestrictions)];
  return firstText(record?.useRestrictionStatus, record?.useRestrictionsStatus, ...entries.flatMap(item => [item?.status, item?.value, item?.label]), ...entries);
}

function naraRestrictionIsUsable(record) {
  const status = naraRestrictionStatus(record);
  return status.trim().toLowerCase() === "unrestricted";
}

export async function searchNara(query, {limit = 10, mediaType = "image", env = {}, requestJson: request = null} = {}) {
  const key = credential(env, "NARA_API_KEY");
  if (!key) throw new ProviderAdapterError("nara", "missing-credential", "NARA_API_KEY is missing", {credential: "NARA_API_KEY"});
  const wanted = limitOf(limit, 50);
  const pageSize = Math.max(25, Math.min(50, Math.max(wanted * 2, 25)));
  const sourceIncludes = "naId,title,useRestriction.status,digitalObjects.objectUrl,digitalObjects.objectType,digitalObjects.objectFilename,digitalObjects.objectFileSize";
  const headers = {"x-api-key": key, "content-type": "application/json", accept: "application/json"};
  const output = [];
  const seen = new Set();
  let total = 0, next = null;
  for (let page = 0; page < 3 && output.length < wanted; page++) {
    const url = asUrl("https://catalog.archives.gov/api/v2/records/search", {q: query, availableOnline: "true", page: page + 1, limit: pageSize, sourceIncludes});
    const data = await json("nara", url, {requestJson: request, requestOptions: {headers}});
    const hits = data.body?.hits?.hits || data.hits?.hits || [];
    total = data.body?.hits?.total?.value ?? data.body?.hits?.total ?? data.hits?.total?.value ?? data.hits?.total ?? total;
    const ordered = [...hits].sort((a, b) => Number(naraRestrictionIsUsable(naraRecord(b))) - Number(naraRestrictionIsUsable(naraRecord(a))));
    for (const hit of ordered) {
      const record = naraRecord(hit), id = record.naId || hit._id || record.identifier;
      if (!id || seen.has(String(id)) || !naraRestrictionIsUsable(record)) continue;
      seen.add(String(id));
      const direct = findMediaUrl(record.digitalObjects || record.objects || hit, mediaType);
      if (!direct) continue;
      const rawRights = [record.useRestriction, record.useRestrictions, record.accessRestrictions, record.rights, record.rightsStatement, record.rightsNote].map(rightsText).filter(Boolean).join(" | ");
      const recordUrl = `https://catalog.archives.gov/id/${encodeURIComponent(id)}`;
      addCandidate(output, "nara", query, {
        providerId: id, title: record.title, description: record.scopeAndContentNote || record.description, mediaType,
        previewUrl: direct, downloadUrl: direct, recordUrl, creator: record.creatingOrganizationName || record.dataControlGroup?.groupName,
        date: record.productionDates?.[0]?.logicalDate || record.productionDates?.[0]?.year || record.productionDateArray?.proposableQualifiableDate,
        rawRights, attribution: "This product uses the National Archives Catalog API; it is not endorsed or certified by NARA.",
      });
      if (output.length >= wanted) break;
    }
    if (output.length >= wanted || hits.length < pageSize) break;
    next = page + 2;
  }
  return providerResult(output, {totalAvailable: total || output.length, next, responseShape: "body.hits.hits[]|hits.hits[] + hits.total; availableOnline=true; sourceIncludes; up to 3 pages; client-side Unrestricted filter"});
}

function locSegment(mediaType) { return mediaType === "video" ? "film-and-videos" : mediaType === "map" ? "maps" : mediaType === "audio" ? "audio" : mediaType === "document" ? "newspapers" : "photos"; }

export async function searchLoc(query, {limit = 10, mediaType = "image", requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const data = await json("loc", asUrl(`https://www.loc.gov/${locSegment(mediaType)}/`, {q: query, fo: "json", c: count}), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}}, 75000);
  const items = (data.results || []).slice(0, count), resolved = [];
  for (const item of items) {
    const itemUrl = absoluteUrl(item.id || item.url);
    let detail = item;
    if (itemUrl) detail = await json("loc", asUrl(itemUrl, {fo: "json", at: "item,resources"}), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}}, 75000);
    resolved.push({item, detail});
  }
  const output = [];
  for (const {item, detail} of resolved) {
    const urls = collectUrls(detail.resources || item.resources || detail.resource || item.resource);
    const direct = findMediaUrl(urls, mediaType);
    if (!direct) continue;
    const rightsRaw = [detail.rights, detail.rights_advisory, detail.item?.rights, detail.item?.rights_advisory, item.rights, item.item?.rights, item.rights_advisory].map(rightsText).filter(Boolean).join(" | ");
    addCandidate(output, "loc", query, {
      providerId: item.id || item.url, title: detail.title || item.title, description: firstText(detail.description, item.description), mediaType,
      previewUrl: firstText(item.image_url) || direct, downloadUrl: direct, recordUrl: absoluteUrl(item.id || item.url),
      creator: firstText(detail.contributor, detail.item?.contributors, item.contributor), date: firstText(detail.date, item.date), rawRights: rightsRaw,
      attribution: "Library of Congress; verify the item-specific rights advisory before publication.",
    });
  }
  return providerResult(output, {totalAvailable: data.pagination?.total ?? output.length, next: data.pagination?.next || null, responseShape: "results[] + pagination; per-item resources[]"});
}

export async function searchDpla(query, {limit = 10, mediaType = "image", env = {}, requestJson: request = null, geometryTarget = null} = {}) {
  const key = credential(env, "DPLA_API_KEY");
  if (!key) throw new ProviderAdapterError("dpla", "missing-credential", "DPLA_API_KEY is missing", {credential: "DPLA_API_KEY"});
  const wanted = limitOf(limit, 50);
  const count = Math.max(25, wanted);
  const output = [];
  const seen = new Set();
  const diagnostics = {rejectionReasons: {}, rejections: [], returnedDocs: 0, fullResolutionResolved: 0, fullResolutionPending: 0, resolutionReasons: {}, resolutionByPartner: {}};
  const resolutionState = {requests: 0, totalRequests: 0};
  const maxProviderRequests = 5;
  let totalAvailable = 0, next = null;
  for (const rightsUri of DPLA_FILTER_RIGHTS) {
    if (output.length >= wanted || resolutionState.totalRequests >= maxProviderRequests) break;
    const sourceType = mediaType === "video" ? "moving image" : mediaType === "document" ? "text" : "image";
    resolutionState.totalRequests++;
    const data = await json("dpla", asUrl("https://api.dp.la/v2/items", {q: query, page_size: count, rights: `\"${rightsUri}\"`, exact_field_match: "true", "sourceResource.type": sourceType, api_key: key}), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
    totalAvailable += Number(data.count || 0);
    const docs = (data.docs || []).slice(0, count);
    diagnostics.returnedDocs += docs.length;
    for (const item of docs) {
    const source = item.sourceResource || {};
    const directFromView = asArray(item.hasView).flatMap(view => [
      view?.["@id"], view?.id, view?.url, view?.isShownBy, view?.isShownBy?.["@id"], view?.isShownBy?.id,
      ...collectUrls(view),
    ]).map(absoluteUrl).find(url => mediaUrl([url], mediaType)) || "";
    const preview = absoluteUrl(item.object) || directFromView;
    const id = item.id || item.uri;
    if (!preview) { reject(diagnostics, "no-preview-or-record-url", id); continue; }
    const rightsRaw = [item.rights, source.rights, item.edmRights, item.useRights].map(rightsText).filter(Boolean).join(" | ");
    if (!dplaAllowedRights([item.rights, source.rights, item.edmRights, item.useRights])) { reject(diagnostics, "rights-not-usable", id); continue; }
    if (!id) { reject(diagnostics, "missing-provider-id"); continue; }
    if (seen.has(String(id))) { reject(diagnostics, "duplicate-provider-id", id); continue; }
    seen.add(String(id));
    const partnerName = firstText(item.provider?.name, item.dataProvider, item.provider, source.dataProvider, source.provider) || "unknown";
    const resolved = await resolveDplaFullResolution(item, mediaType, request, {state: resolutionState, maxResolutionRequests: maxProviderRequests - 1, maxProviderRequests, geometryTarget});
    const partnerStats = diagnostics.resolutionByPartner[partnerName] || {resolved: 0, pending: 0};
    if (resolved.status === "resolved") diagnostics.fullResolutionResolved++;
    else { diagnostics.fullResolutionPending++; incrementReason(diagnostics.resolutionReasons, resolved.reason || "pending"); }
    partnerStats[resolved.status === "resolved" ? "resolved" : "pending"] += 1;
    diagnostics.resolutionByPartner[partnerName] = partnerStats;
    addCandidate(output, "dpla", query, {
      providerId: id, title: firstText(source.title, item.title), description: firstText(source.description, item.description), mediaType,
      previewUrl: absoluteUrl(item.object) || directFromView || preview, downloadUrl: resolved.url || preview, recordUrl: absoluteUrl(item.isShownAt) || `https://dp.la/item/${encodeURIComponent(id)}`,
      thumbnailUrl: absoluteUrl(item.object), fullResolutionUrl: resolved.url || null, fullResolutionRequired: true,
      fullResolutionResolved: resolved.status === "resolved", resolutionWidth: resolved.width, resolutionHeight: resolved.height,
      resolutionPartner: partnerName, resolutionPath: resolved.source || "pending",
      resolutionStatus: resolved.status, mediaResolutionSource: resolved.source || "pending",
      previewOnly: resolved.status !== "resolved", reviewable: resolved.status === "resolved", finalMediaEligible: resolved.status === "resolved",
      creator: firstText(source.creator, source.contributor), date: firstText(source.date), rawRights: rightsRaw,
      attribution: "Digital Public Library of America; retain the contributing institution’s item rights statement.",
    }, diagnostics);
    }
    if (Number(data.start || 0) + count < Number(data.count || 0)) next = Number(data.start || 0) + count;
  }
  return providerResult(output.slice(0, wanted), {totalAvailable: totalAvailable || output.length, next, diagnostics, responseShape: "docs[] + count/start/limit; quoted exact rights URI + exact_field_match=true + case-sensitive sourceResource.type; object/isShownAt preview allowed; IIIF/partner full-resolution resolution required before final use"});
}

function iaCollectionScore(doc) {
  const value = asArray(doc.collection).flat(Infinity).join(" ").toLowerCase();
  return /prelinger/.test(value) ? 0 : /public.?domain|opensource_movies/.test(value) ? 1 : 2;
}

function iaAllowedCollection(doc) {
  return /(?:^|\b)(?:prelinger|fedflix|usgovernmentdocuments|usgovernmentdocumentsandimages)(?:\b|$)/i.test(asArray(doc.collection).flat(Infinity).join(" "));
}

function iaAllowedRights(value) {
  const raw = rightsText(value);
  if (!raw) return false;
  return /not[_ -]?in[_ -]?copyright|public[ -]?domain|publicdomain|creativecommons\.org\/(?:publicdomain|licenses\/(?:publicdomain|by(?:-sa)?)(?:\/|\b))/i.test(raw)
    && !/under[_ -]?copyright|copyright status unknown|all rights reserved|restricted/i.test(raw);
}

export async function searchInternetArchive(query, {limit = 10, mediaType = "image", requestJson: request = null, maxMetadataRequests = 20} = {}) {
  const wanted = limitOf(limit, 12), count = Math.max(25, Math.min(50, wanted * 2)), requestedType = mediaType === "video" ? "movies" : mediaType === "document" ? "texts" : mediaType === "image" || mediaType === "map" ? "image" : "audio";
  const search = await json("internet-archive", asUrl("https://archive.org/advancedsearch.php", {
    q: `(${query}) AND collection:(prelinger OR fedflix) AND mediatype:(${requestedType})`,
    "fl[]": ["identifier", "title", "licenseurl", "possible-copyright-status", "collection", "year", "mediatype"], rows: count, output: "json",
  }), {requestJson: request});
  const output = [];
  const diagnostics = {rejectionReasons: {}, rejections: []};
  const docs = [...(search.response?.docs || [])].filter(doc => iaAllowedCollection(doc) && String(doc.mediatype || requestedType).toLowerCase() === requestedType).sort((a, b) => iaCollectionScore(a) - iaCollectionScore(b)).slice(0, count);
  let metadataRequests = 0;
  for (const doc of docs) {
    if (output.length >= wanted || metadataRequests >= Math.max(1, Number(maxMetadataRequests) || 20)) break;
    if (!doc.identifier) { reject(diagnostics, "missing-provider-id"); continue; }
    metadataRequests++;
    const meta = await json("internet-archive", `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`, {requestJson: request});
    const files = meta.files || [], direct = files.find(file => {
      const descriptor = `${file.format || ""} ${file.name || ""}`;
      return mediaType === "video" ? /mpeg4|h\.264|mp4/i.test(descriptor) : mediaType === "document" ? /pdf|jpeg|png|tiff/i.test(descriptor) : /jpeg|png|tiff/i.test(descriptor);
    });
    if (!direct?.name) { reject(diagnostics, "no-media-file", doc.identifier); continue; }
    const thumbnail = files.find(file => /thumbnail|__ia_thumb\.jpg/i.test(`${file.format || ""} ${file.name || ""}`));
    const metadata = meta.metadata || {};
    const rawRights = [metadata.licenseurl, metadata.license, metadata.rights, metadata["possible-copyright-status"], doc.licenseurl, doc["possible-copyright-status"]].map(rightsText).filter(Boolean).join(" | ");
    if (!iaAllowedCollection({collection: [metadata.collection, doc.collection]})) { reject(diagnostics, "collection-not-allowed", doc.identifier); continue; }
    if (!iaAllowedRights(rawRights)) { reject(diagnostics, "rights-not-usable", doc.identifier); continue; }
    addCandidate(output, "internet-archive", query, {
      providerId: doc.identifier, title: metadata.title || doc.title, description: metadata.description, mediaType: mediaType === "map" ? "image" : mediaType,
      previewUrl: thumbnail ? `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(thumbnail.name)}` : `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
      downloadUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(direct.name)}`,
      recordUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`, creator: metadata.creator, date: metadata.date || doc.year,
      width: direct.width, height: direct.height, duration: direct.length, rawRights,
      attribution: "Internet Archive; verify the item-level license or copyright-status evidence before publication.",
    });
  }
  return providerResult(output.slice(0, wanted), {totalAvailable: search.response?.numFound ?? output.length, next: docs.length >= count ? count : null, diagnostics, responseShape: "response.docs[] + response.numFound; collection:(prelinger OR fedflix); mediatype:(movies|image); item metadata rights; per-item metadata.files[]"});
}

function agencyAttribution(provider) { return provider === "noaa-photo" ? "NOAA Photo Library / NOAA Ocean Exploration; U.S. National Oceanic and Atmospheric Administration." : "U.S. Geological Survey; U.S. government work, with source credit retained."; }

function commonsAgencyForQuery(query, agency = "") {
  const value = String(agency || query).toLowerCase();
  if (/noaa|ocean|submersible|deep sea/.test(value)) return "NOAA";
  if (/usgs|earthquake|volcano|geolog/.test(value)) return "USGS";
  if (/nasa|space/.test(value)) return "NASA";
  if (/library of congress|loc|chronicling/.test(value)) return "LOC";
  return String(agency || "NOAA").toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

function commonsAgencySearchTerm(query, origin) {
  if (origin === "LOC") return `${query} (hastemplate:PD-USGov OR insource:"Library of Congress")`;
  return `${query} hastemplate:PD-USGov-${origin}`;
}

export async function searchCommonsAgency(query, {limit = 10, mediaType = "image", agency = "", env = {}, requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const origin = commonsAgencyForQuery(query, agency);
  const ua = credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (Commons agency adapter)";
  const headers = {"user-agent": ua, "api-user-agent": ua, accept: "application/json"};
  const diagnostics = {rejectionReasons: {}, rejections: []};
  const searchUrl = asUrl("https://commons.wikimedia.org/w/api.php", {
    action: "query", list: "search", srnamespace: 6, srsearch: commonsAgencySearchTerm(query, origin), srlimit: count, format: "json", origin: "*"
  });
  const search = await json("commons-agency", searchUrl, {requestJson: request, requestOptions: {headers}});
  const titles = (search.query?.search || []).map(item => item.title).filter(Boolean).slice(0, count);
  if (!titles.length) {
    reject(diagnostics, "no-search-results", "commons-search");
    return providerResult([], {totalAvailable: Number(search.query?.searchinfo?.totalhits || 0), diagnostics, responseShape: "Commons query.search[] + imageinfo.extmetadata[]; PD-USGov template search"});
  }
  const info = await json("commons-agency", asUrl("https://commons.wikimedia.org/w/api.php", {
    action: "query", prop: "imageinfo", titles: titles.join("|"), iiprop: "url|size|mime|extmetadata", iiurlwidth: 960, format: "json", origin: "*"
  }), {requestJson: request, requestOptions: {headers}});
  const output = [];
  for (const page of Object.values(info.query?.pages || {})) {
    const ii = page.imageinfo?.[0];
    if (!ii?.url) { reject(diagnostics, "no-media-url", page.pageid); continue; }
    if ((mediaType === "video" && !String(ii.mime).startsWith("video/")) || (mediaType !== "video" && String(ii.mime).startsWith("video/"))) { reject(diagnostics, "media-type-mismatch", page.pageid); continue; }
    const meta = ii.extmetadata || {};
    const licenseEvidence = firstText(meta.License?.value, meta.LicenseShortName?.value, meta.UsageTerms?.value);
    const rightsFields = [meta.License?.value, meta.LicenseShortName?.value, meta.UsageTerms?.value, meta.Copyrighted?.value].filter(Boolean).join(" | ");
    if (/all rights reserved|restricted|permission required|copyrighted\s*[:=]?\s*true/i.test(rightsFields)) { reject(diagnostics, "rights-not-usable", page.pageid); continue; }
    const templateEvidence = origin === "LOC" ? "Library of Congress source/collection; public domain" : `PD-USGov-${origin}`;
    const licenseTemplate = /PD-USGov-|Library of Congress/i.test(licenseEvidence) ? licenseEvidence : templateEvidence;
    const rightsEvidence = [templateEvidence, rightsFields].filter(Boolean).join(" | ");
    const filePage = ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;
    addCandidate(output, "commons-agency", query, {
      providerId: page.pageid, title: page.title.replace(/^File:/, ""), description: meta.ImageDescription?.value,
      mediaType: String(ii.mime).startsWith("video/") ? "video" : "image", previewUrl: ii.thumburl || ii.url, downloadUrl: ii.url,
      recordUrl: filePage, creator: meta.Artist?.value || meta.Credit?.value, date: meta.DateTimeOriginal?.value || meta.DateTime?.value,
      width: ii.width, height: ii.height, rawRights: rightsEvidence, agencyPublicDomain: true,
      originatingAgency: origin, commonsFilePageUrl: filePage, licenseTemplate: licenseTemplate || `PD-USGov-${origin}`,
      attribution: firstText(meta.AttributionRequired?.value, `${origin}; Wikimedia Commons file page and license template retained.`),
    });
  }
  return providerResult(output, {totalAvailable: Number(search.query?.searchinfo?.totalhits || output.length), next: search.continue?.sroffset ?? null, diagnostics, responseShape: "Commons query.search[] + imageinfo.extmetadata[]; PD-USGov template search"});
}

export async function searchNoaaPhoto(query, {limit = 10, mediaType = "image", requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const url = asUrl("https://www.photolib.noaa.gov/search", {_format: "json", search_api_fulltext: query, page: 0, items_per_page: count});
  const data = await json("noaa-photo", url, {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
  const items = data.results || data.items || data.data || [];
  const output = [];
  for (const item of items.slice(0, count)) {
    const direct = findMediaUrl(item, mediaType);
    const id = item.id || item.uuid || item.identifier || item.url;
    const recordUrl = absoluteUrl(item.url || item.link || item.record_url || item.sourceUrl);
    if (!direct || !id || !recordUrl) continue;
    const rawRights = [item.rights, item.license, item.usage, item.credit].map(rightsText).filter(Boolean).join(" | ");
    addCandidate(output, "noaa-photo", query, {
      providerId: id, title: firstText(item.title, item.name), description: firstText(item.description, item.caption), mediaType,
      previewUrl: absoluteUrl(item.thumbnail || item.preview || item.image) || direct, downloadUrl: direct, recordUrl,
      creator: firstText(item.creator, item.photographer, item.credit), date: firstText(item.date, item.created), width: item.width, height: item.height,
      rawRights, agencyPublicDomain: true, attribution: firstText(item.credit, agencyAttribution("noaa-photo")),
    });
  }
  return providerResult(output, {totalAvailable: data.total ?? data.count ?? items.length, next: items.length >= count ? count : null, responseShape: "NOAA search results/items[] with direct image URL"});
}

export async function searchUsgs(query, {limit = 10, mediaType = "image", requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const data = await json("usgs", asUrl("https://www.sciencebase.gov/catalog/items", {format: "json", q: query, max: count}), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
  const items = data.items || data.results || [];
  const output = [];
  for (const item of items.slice(0, count)) {
    const direct = findMediaUrl(item.previewImage || item.image || item.files || item.onlineResources || item, mediaType);
    const id = item.id || item.identifier || item.name;
    const recordUrl = absoluteUrl(item.webLink || item.link || item.url || item.selfLink);
    if (!direct || !id || !recordUrl) continue;
    const rawRights = [item.rights, item.license, item.usage, item.credits].map(rightsText).filter(Boolean).join(" | ");
    addCandidate(output, "usgs", query, {
      providerId: id, title: firstText(item.title, item.name), description: firstText(item.description, item.summary), mediaType,
      previewUrl: absoluteUrl(item.thumbnail || item.preview) || direct, downloadUrl: direct, recordUrl,
      creator: firstText(item.creator, item.contributor, item.organization), date: firstText(item.date, item.releaseDate),
      rawRights, agencyPublicDomain: true, attribution: firstText(item.credits, agencyAttribution("usgs")),
    });
  }
  return providerResult(output, {totalAvailable: data.total || data.totalResults || items.length, next: items.length >= count ? count : null, responseShape: "ScienceBase catalog items[] with multimedia links"});
}

/**
 * Official USGS FDSN event data is JSON and useful as factual context, but it is
 * not a reviewable media asset. Keep it separate from the media candidate path.
 */
export async function fetchUsgsEarthquakeData({starttime = "1906-04-18", endtime = "1906-04-19", latitude = 37.77, longitude = -122.42, maxradiuskm = 50, limit = 25, requestJson: request = null} = {}) {
  const data = await json("usgs", asUrl("https://earthquake.usgs.gov/fdsnws/event/1/query", {
    format: "geojson", starttime, endtime, latitude, longitude, maxradiuskm, limit: limitOf(limit, 50), orderby: "time",
  }), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
  return {events: Array.isArray(data.features) ? data.features : [], totalAvailable: Number(data.metadata?.count || data.features?.length || 0), responseShape: "FDSN GeoJSON feature[]; data-only, no media candidate"};
}

export const archivalProviderAdapters = Object.freeze({
  nara: searchNara,
  loc: searchLoc,
  dpla: searchDpla,
  "internet-archive": searchInternetArchive,
  "noaa-photo": searchNoaaPhoto,
  usgs: searchUsgs,
  "commons-agency": searchCommonsAgency,
});
