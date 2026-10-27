import fs from "node:fs";
import path from "node:path";
import {asUrl, request, request as httpRequest, requestJson, withTransientRetry} from "../http.mjs";
import {credential} from "../env.mjs";
import {normalizeToken, DEFAULT_LANGUAGE} from "../lexical_normalization.mjs";
import {HostRateLimiterError, requestWithHostRateLimit} from "../host_rate_limiter.mjs";
import {renameWithRetry} from "../files.mjs";
import {compactProviderQuery} from "../sourcing_query_planner.mjs";
import {RIGHTS_REPRODUCTION_PROHIBITED_RE} from "../rights_licenses.mjs";

const MEDIA_EXTENSIONS = Object.freeze({
  image: /\.(?:jpe?g|png|gif|webp|tiff?|bmp)(?:[?#].*)?$/i,
  video: /\.(?:mp4|mov|m4v|webm|mpeg|mpg|avi|wmv)(?:[?#].*)?$/i,
  audio: /\.(?:mp3|wav|ogg|oga|flac|m4a)(?:[?#].*)?$/i,
  document: /\.(?:pdf|jpe?g|png|tiff?|gif)(?:[?#].*)?$/i,
});

export const ARCHIVAL_RIGHTS_CLASSES = Object.freeze(["public-domain", "cc0", "cc-by", "cc-by-sa", "review-required"]);
export const ARCHIVAL_PROVIDER_IDS = Object.freeze(["nara", "loc", "dpla", "internet-archive", "noaa-photo", "usgs", "commons-agency"]);

export const LOC_LABS_PACKAGES = Object.freeze([
  Object.freeze({id: "free-to-use", url: "https://data.labs.loc.gov/free-to-use/metadata.jsonl"}),
  Object.freeze({id: "stereographs", url: "https://data.labs.loc.gov/stereographs/metadata.jsonl"}),
  Object.freeze({id: "sanborn", url: "https://loc-sanborn-maps.s3.amazonaws.com/metadata.jsonl"}),
]);
const LOC_LABS_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

export const DPLA_ALLOWED_RIGHTS = Object.freeze([
  "http://rightsstatements.org/vocab/NoC-US/1.0/",
  "https://rightsstatements.org/vocab/NoC-US/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  "https://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/mark/1.0/",
  "https://creativecommons.org/publicdomain/mark/1.0/",
  "http://creativecommons.org/licenses/by/4.0/",
  "https://creativecommons.org/licenses/by/4.0/",
]);
const DPLA_FILTER_RIGHTS = Object.freeze([
  "http://rightsstatements.org/vocab/NoC-US/1.0/",
  "http://creativecommons.org/publicdomain/zero/1.0/",
  "http://creativecommons.org/publicdomain/mark/1.0/",
  "http://creativecommons.org/licenses/by/4.0/",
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
const httpsUrl = value => typeof value === "string" ? value.replace(/^http:\/\//i, "https://") : value;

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
  if (mediaType === "video") return /video|mpeg|quicktime|mp4|mov|webm|film|moving image|wmv|avi|mpg|audio\/visual file/.test(value);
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

function dplaDateText(value) {
  return asArray(value).map(row => {
    if (typeof row === "string" || typeof row === "number") return text(row);
    if (!row || typeof row !== "object") return "";
    const display = text(row.displayDate || row.display_date || row.date);
    if (display) return display;
    const begin = text(row.begin || row.start || row.from);
    const end = text(row.end || row.finish || row.to);
    return begin && end && begin !== end ? `${begin}–${end}` : begin || end;
  }).filter(Boolean).join("; ");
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
  const mediaMaster = collectNamedValues(item, new Set(["mediaMaster", "media_master"]))
    .flatMap(value => collectUrls(value)).map(absoluteUrl).find(url => mediaUrl([url], mediaType));
  if (mediaMaster) {
    const width = Number(item?.width || item?.imageWidth || item?.sourceResource?.width || 0) || 0;
    const height = Number(item?.height || item?.imageHeight || item?.sourceResource?.height || 0) || 0;
    return {url: mediaMaster, width, height, source: "dpla-mediaMaster"};
  }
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
    // A partner host's failure or bot challenge leaves only this item pending; the rest of the DPLA page stands
    // (live 2026-10-13: one partner's challenge failed 208 whole DPLA pages).
    try { manifest = await json("dpla", manifest, {requestJson: request, requestOptions: {headers: {accept: "application/json"}}}); }
    catch { return {status: "pending", source: "iiif-manifest", reason: "manifest-request-failed"}; }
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
  const explicitRestriction = /\bunknown\b|undetermined|\b(?:nc|nd)\b|no.?derivatives|©|copyright\s+(?:\d|by)|rightsstatements\.org\/vocab\/(?:UND|CNE)/i.test(value) || PROPRIETARY_RIGHTS.test(value) || /rightsstatements\.org\/vocab\/(?:inc|inc-|restricted)/i.test(value);
  const locStatementAllowed = provider === "loc" && !explicitRestriction && /no known restrictions?|public[ -]?domain|free to use/i.test(value);
  const restricted = explicitRestriction;
  let license = "review-required";
  if (!restricted && locStatementAllowed) license = "public-domain";
  else if (!restricted && /(?:creativecommons\.org\/publicdomain\/zero|\bcc0\b|creative commons zero)/i.test(value)) license = "cc0";
  else if (!restricted && /(?:creativecommons\.org\/licenses\/by-sa|cc[- /]?by[- /]?sa|attribution[- ]sharealike)/i.test(value)) license = "cc-by-sa";
  else if (!restricted && /(?:creativecommons\.org\/licenses\/by(?:\/|\b)|cc[- /]?by\b|creative commons attribution)/i.test(value)) license = "cc-by";
  else if (!restricted && (/rightsstatements\.org\/vocab\/(?:noc|noc-|no known copyright)/i.test(value)
    || /no known copyright|not[_ -]?in[_ -]?copyright|public[ -]?domain|publicdomain|pd-usgov|\bunrestricted\b|u\.?s\.? government work|government work/i.test(value))) license = "public-domain";

  const usable = license !== "review-required";
  return {
    rawRights,
    normalizedClass: license,
    license,
    rightsStatus: usable ? "machine-recognized" : "review-required",
    usable,
    reason: usable ? "explicit-rights-evidence" : rawRights ? "rights-unknown-or-restricted" : "rights-missing",
    provider,
  };
}

function providerResult(candidates, {totalAvailable = candidates.length, next = null, responseShape = "unknown", diagnostics = null, facets = null, textSearch = null} = {}) {
  return {candidates, totalAvailable: Number(totalAvailable ?? candidates.length) || candidates.length, next, responseShape, ...(diagnostics ? {diagnostics} : {}), ...(facets ? {facets} : {}), ...(textSearch ? {textSearch} : {})};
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
  const downloadUrl = data.downloadUrl ?? data.mediaUrl ?? null;
  const previewUrl = data.previewUrl ?? null;
  const recordUrl = data.recordUrl ?? null;
  if (!providerId) throw new ProviderAdapterError(provider, "candidate-malformed", "candidate needs a provider item id", {providerId});
  const rights = data.rights && typeof data.rights === "object" ? data.rights : normalizeArchivalRights(provider, data.rawRights || (["usgs", "noaa-photo"].includes(provider) ? "public-domain" : ""));
  // DPLA records without open-licence evidence pass as review-required (fair-use basis downstream, user ruling 2026-10-23);
  // USGS and NOAA stay agency public domain only, and an explicit reproduction prohibition is refused everywhere.
  if (RIGHTS_REPRODUCTION_PROHIBITED_RE.test(rights.rawRights || "")) throw new ProviderAdapterError(provider, "rights-not-usable", "item rights prohibit reproduction");
  const fairUseArchival = provider === "dpla" && !rights.usable;
  if (["usgs", "noaa-photo", "dpla"].includes(provider) && !fairUseArchival) {
    const holder = data.rightsHolder || data.copyrightHolder || data.rights_holder || data.copyright_holder || data.providerMetadata?.rightsHolder;
    const agency = provider === "usgs" ? "USGS" : provider === "noaa-photo" ? "NOAA" : "";
    if (holder && (!agency || !new RegExp(`^(?:${agency}|${agency === "USGS" ? "U.S. Geological Survey|United States Geological Survey" : "National Oceanic and Atmospheric Administration"})$`, "i").test(text(holder))))
      throw new ProviderAdapterError(provider, "rights-not-usable", "third-party rights holder");
    const missingUsgsRights = provider === "usgs" && rights.rightsStatus === "review-required" && rights.statement === "USGS item has no rights field";
    if (!missingUsgsRights && (!rights.usable || !["public-domain", "cc0", "cc-by"].includes(rights.license))) throw new ProviderAdapterError(provider, "rights-not-usable", "item rights are unknown or restricted");
    data = {...data, creator: text(data.creator) || (rights.license === "cc-by" ? "" : agency)};
    if (rights.license === "cc-by" && (!text(data.creator) || !recordUrl))
      throw new ProviderAdapterError(provider, "rights-not-usable", "CC-BY requires creator and source credit");
    data.attribution = [data.creator, recordUrl, data.attribution].filter(Boolean).join("; ");
  }
  const title = text(data.title) || "Untitled";
  const rel = relevance(query, [title, data.description, recordUrl]);
  const mimeType = data.mimeType ?? data.mime ?? null;
  const license = rights.license === "review-required" && !rights.rawRights ? null : rights.license;
  return {
    id: `${provider}:${providerId}`,
    provider,
    providerId,
    providerAssetId: providerId,
    sourceUrl: recordUrl,
    query,
    title,
    description: text(data.description),
    mediaType: data.mediaType ?? null,
    mime: mimeType,
    mimeType,
    directUrl: downloadUrl,
    rightsEvidence: typeof data.rawRightsVerbatim === "string" ? data.rawRightsVerbatim : rights.rawRights,
    format: data.format ?? null,
    sizeBytes: data.sizeBytes ?? null,
    previewUrl,
    thumbnailUrl: data.thumbnailUrl ?? null,
    fullResolutionUrl: data.fullResolutionUrl ?? null,
    fullResolutionRequired: data.fullResolutionRequired === true,
    mediaResolutionSource: text(data.mediaResolutionSource),
    resolutionStatus: text(data.resolutionStatus) || (data.fullResolutionRequired ? "pending" : "resolved"),
    fullResolutionResolved: data.fullResolutionResolved === true,
    resolutionWidth: data.resolutionWidth ?? null,
    resolutionHeight: data.resolutionHeight ?? null,
    previewOnly: data.previewOnly === true,
    reviewable: data.reviewable !== false,
    finalMediaEligible: data.finalMediaEligible !== false,
    downloadUrl,
    recordUrl,
    sourcePageUrl: recordUrl,
    creator: text(data.creator),
    date: text(data.date),
    width: data.width ?? null,
    height: data.height ?? null,
    duration: data.duration ?? null,
    technicalEvidence: {
      mimeType,
      bytes: data.bytes ?? data.sizeBytes ?? null,
      width: data.width ?? null,
      height: data.height ?? null,
      durationMs: data.durationMs ?? null,
      frameRate: data.frameRate ?? null,
      codec: data.codec ?? null,
      colorSpace: data.colorSpace ?? null,
      audioChannels: data.audioChannels ?? null,
    },
    rawRights: typeof data.rawRightsVerbatim === "string" ? data.rawRightsVerbatim : rights.rawRights,
    rightsStatement: typeof data.rawRightsVerbatim === "string" ? data.rawRightsVerbatim : rights.rawRights,
    license,
    rightsStatus: rights.rightsStatus,
    attribution: text(data.attribution),
    originatingAgency: text(data.originatingAgency),
    commonsFilePageUrl: data.commonsFilePageUrl ?? null,
    licenseTemplate: text(data.licenseTemplate),
    rights,
    ...(data.providerMetadata ? {providerMetadata: boundedProviderMetadata(data.providerMetadata)} : {}),
    sourcePackage: text(data.sourcePackage) || null,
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

function boundedProviderMetadata(value, depth = 0) {
  if (depth > 5 || value == null) return value == null ? null : undefined;
  if (typeof value === "string") return value.slice(0, 20_000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 100).map(item => boundedProviderMetadata(item, depth + 1)).filter(item => item !== undefined);
  if (typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key, key === "previewFrames" && Array.isArray(item)
    ? item.filter(url => typeof url === "string" && /^https:\/\//i.test(url)).slice(0, 6)
    : boundedProviderMetadata(item, depth + 1)]).filter(([, item]) => item !== undefined));
}

// NARA catalog v2 filters are separate URL parameters. Written into q as field clauses ("x AND typeOfMaterials:...",
// "productionDate:[a TO b]") they match nothing: live 2026-10-13 "concrete dam" returned 0 that way and 617 as a parameter,
// so every P04 NARA search had come back empty.
function naraFilterValue(field, value) {
  const key = String(field || "").trim();
  if (!/^[A-Za-z][A-Za-z0-9_.]*$/.test(key)) throw new ProviderAdapterError("nara", "invalid-field-filter", `NARA field filter name is invalid: ${key}`);
  const normalized = String(value ?? "").trim();
  if (!normalized || Array.isArray(value) || /[\u0000-\u001f]/.test(normalized)) throw new ProviderAdapterError("nara", "invalid-field-filter", `NARA field filter ${key} must be one non-empty value`);
  return [key, normalized];
}
const naraDate = (value, edge) => {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}$/.test(text)) return edge === "start" ? `${text}-01-01` : `${text}-12-31`;
  throw new ProviderAdapterError("nara", "invalid-range-filter", `NARA ${edge} date is invalid: ${text}`);
};

export function buildNaraCatalogQuery(query, {fieldFilters = {}, startDate = "", endDate = "", series = "", typeOfMaterials = ""} = {}) {
  const params = {q: String(query || "").trim()};
  for (const [field, value] of Object.entries(fieldFilters || {}).sort(([a], [b]) => a.localeCompare(b))) { const [key, normalized] = naraFilterValue(field, value); params[key] = normalized; }
  if (startDate) params.startDate = naraDate(startDate, "start");
  if (endDate) params.endDate = naraDate(endDate, "end");
  if (series) params.seriesTitle = naraFilterValue("seriesTitle", series)[1];
  if (typeOfMaterials) params.typeOfMaterials = naraFilterValue("typeOfMaterials", typeOfMaterials)[1];
  return params;
}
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

export async function searchNara(query, {limit = 10, mediaType = "image", env = {}, nativeQuery = null, requestJson: request = null, startDate = "", endDate = "", series = "", typeOfMaterials = "", fieldFilters = {}, facets = true, page = 1} = {}) {
  const key = credential(env, "NARA_API_KEY");
  if (!key) throw new ProviderAdapterError("nara", "missing-credential", "NARA_API_KEY is missing", {credential: "NARA_API_KEY"});
  const wanted = limitOf(limit, 50);
  const pageSize = Math.max(25, Math.min(50, Math.max(wanted * 2, 25)));
  const sourceIncludes = "naId,title,useRestriction.status,digitalObjects.objectUrl,digitalObjects.objectType,digitalObjects.objectFilename,digitalObjects.objectFileSize,digitalObjects.objectTitle,digitalObjects.objectFormat,scopeAndContentNote,description,seriesTitle,typeOfMaterials,productionDates,extractedText";
  const era = nativeQuery?.era;
  const nativeFields = Object.fromEntries(["title", "subject", "recordGroupNumber"].filter(key => nativeQuery?.params?.[key]).map(key => [key, nativeQuery.params[key]]));
  const catalogQuery = buildNaraCatalogQuery(nativeQuery?.params?.q || query, {startDate: startDate || (era ? String(era.from) : ""), endDate: endDate || (era ? String(era.to) : ""), series, typeOfMaterials: typeOfMaterials || nativeQuery?.params?.typeOfMaterials || "", fieldFilters: {...fieldFilters, ...nativeFields}});
  const headers = {"x-api-key": key, "content-type": "application/json", accept: "application/json"};
  const output = [];
  const seen = new Set();
  let total = 0, next = null, responseFacets = null;
  const firstPage = Math.max(1, Number(page) || 1);
  for (let pageIndex = 0; pageIndex < 10 && output.length < wanted; pageIndex++) {
    const params = {...catalogQuery, q: catalogQuery.q || query, availableOnline: "true", page: firstPage + pageIndex, limit: pageSize, sourceIncludes};
    if (facets) { params.facet = "true"; params.facetFields = "typeOfMaterials,recordGroup,seriesTitle"; }
    const url = asUrl("https://catalog.archives.gov/api/v2/records/search", params);
    const data = await json("nara", url, {requestJson: request, requestOptions: {headers}});
    const hits = data.body?.hits?.hits || data.hits?.hits || [];
    responseFacets ||= data.body?.aggregations || data.body?.facets || data.aggregations || data.facets || null;
    total = data.body?.hits?.total?.value ?? data.body?.hits?.total ?? data.hits?.total?.value ?? data.hits?.total ?? total;
    const ordered = [...hits].sort((a, b) => Number(naraRestrictionIsUsable(naraRecord(b))) - Number(naraRestrictionIsUsable(naraRecord(a))));
    for (const hit of ordered) {
      const record = naraRecord(hit), id = record.naId || hit._id || record.identifier;
      if (!id || seen.has(String(id)) || !naraRestrictionIsUsable(record)) continue;
      seen.add(String(id));
      const digitalObjects = asArray(record.digitalObjects || record.objects);
      const videoObjectPriority = object => {
        const details = [object?.objectUrl, object?.url, object?.objectFilename, object?.filename, object?.objectType, object?.type, object?.objectFormat, object?.format].filter(Boolean).join(" ").toLowerCase();
        if (/\.mp4(?:[?#]|$)|\bmp4\b/.test(details)) return 0;
        if (/\.(?:mov|webm)(?:[?#]|$)|\b(?:mov|webm)\b/.test(details)) return 1;
        if (/\.(?:mpeg|mpg|avi)(?:[?#]|$)|\b(?:mpeg|mpg|avi)\b/.test(details)) return 2;
        if (/\.wmv(?:[?#]|$)|\bwmv\b/.test(details)) return 3;
        return 4;
      };
      const orderedObjects = mediaType === "video"
        ? [...digitalObjects].sort((a, b) => videoObjectPriority(a) - videoObjectPriority(b))
        : digitalObjects;
      const directObject = orderedObjects.find(object => findMediaUrl(object, mediaType)) || null;
      const direct = directObject ? findMediaUrl(directObject, mediaType) : findMediaUrl(record.digitalObjects || record.objects || hit, mediaType);
      if (!direct) continue;
      const rawRights = [record.useRestriction, record.useRestrictions, record.accessRestrictions, record.rights, record.rightsStatement, record.rightsNote].map(rightsText).filter(Boolean).join(" | ");
      const recordUrl = `https://catalog.archives.gov/id/${encodeURIComponent(id)}`;
      const creator = record.creatingOrganizationName || record.dataControlGroup?.groupName || "";
      const rightsStatement = `NARA use restriction: Unrestricted (${rawRights})`;
      // NARA reports the selected object's type and size; carry them as technical evidence.
      const directType = String(directObject?.objectType || directObject?.type || "");
      const directMime = /\bmp4\b/i.test(directType) ? "video/mp4" : /\bwmv\b/i.test(directType) ? "video/x-ms-wmv" : /\bavi\b/i.test(directType) ? "video/x-msvideo" : /\bmpg\b|\bmpeg\b/i.test(directType) ? "video/mpeg" : null;
      const directBytes = Number(directObject?.objectFileSize ?? directObject?.fileSize) || null;
      addCandidate(output, "nara", query, {
        providerId: id, title: record.title, description: record.scopeAndContentNote || record.description, mediaType,
        previewUrl: null, downloadUrl: direct, recordUrl, mimeType: directMime, sizeBytes: directBytes, creator,
        date: record.productionDates?.[0]?.logicalDate || record.productionDates?.[0]?.year || record.productionDateArray?.proposableQualifiableDate,
        rawRights: rightsStatement,
        rights: {rawRights: rightsStatement, normalizedClass: "no-known-restrictions", license: "no-known-restrictions", rightsStatus: "KNOWN", status: "KNOWN", statement: rightsStatement, evidenceUri: recordUrl, usable: true, reason: "explicit-rights-evidence", provider: "nara"},
        attribution: [creator, "This product uses the National Archives Catalog API; it is not endorsed or certified by NARA."].filter(Boolean).join("; "),
        providerMetadata: {
          arcId: String(id), series: record.seriesTitle || record.series || null, typeOfMaterials: record.typeOfMaterials || null,
          digitalObjects: asArray(record.digitalObjects || record.objects).slice(0, 30).map(object => ({url: object.objectUrl || object.url || null, type: object.objectType || object.type || null, filename: object.objectFilename || object.filename || null, format: object.objectFormat || object.format || null, sizeBytes: object.objectFileSize || object.fileSize || null})),
          ocrText: firstText(record.extractedText, record.ocrText, record.transcribedText).slice(0, 20_000),
        },
      });
      if (output.length >= wanted) break;
    }
    next = hits.length === pageSize && (firstPage + pageIndex) * pageSize < Number(total || 0) ? firstPage + pageIndex + 1 : null;
    if (output.length >= wanted || hits.length < pageSize) break;
  }
  return providerResult(output, {totalAvailable: total || output.length, next, responseShape: "body.hits.hits[]|hits.hits[] + hits.total; field/range URL parameters; availableOnline=true; sourceIncludes; up to 10 pages; client-side Unrestricted filter", facets: responseFacets});
}

function locSegment(mediaType) { return mediaType === "video" ? "film-and-videos" : mediaType === "map" ? "maps" : mediaType === "audio" ? "audio" : mediaType === "document" ? "newspapers" : "photos"; }

function locCacheRoot(root = process.cwd()) { return path.resolve(root, "build", "runtime", "loc-cache", "packages"); }
function locLabsDataFile(root, id) { return path.join(locCacheRoot(root), `${id}.jsonl`); }
function locLabsStateFile(root, id) { return path.join(locCacheRoot(root), `${id}.state.json`); }

function atomicLocWrite(file, data) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(temporary, data, {flag: "wx"});
  try { renameWithRetry(temporary, file, {removeSourceOnFailure: true}); }
  catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
}

function parseLocLabsMetadata(body) {
  const source = String(body || "").replace(/^\uFEFF/, "").trim();
  if (!source) return [];
  try {
    const parsed = JSON.parse(source);
    if (Array.isArray(parsed)) return parsed;
    for (const key of ["records", "items", "results", "data"]) if (Array.isArray(parsed?.[key])) return parsed[key];
  } catch { /* JSON Lines */ }
  return source.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) { throw new ProviderAdapterError("loc", "loc-labs-index-invalid", `invalid LoC Labs metadata line ${index + 1}: ${error.message}`); }
  });
}

function readLocLabsCache(root, id) {
  const file = locLabsDataFile(root, id);
  if (!fs.existsSync(file)) return null;
  const state = readLocLabsState(root, id);
  const body = fs.readFileSync(file, "utf8");
  return {records: parseLocLabsMetadata(body), body, state};
}

function readLocLabsState(root, id) {
  try { return JSON.parse(fs.readFileSync(locLabsStateFile(root, id), "utf8")); }
  catch { return {}; }
}

export async function refreshLocLabsIndex({root = process.cwd(), now = Date.now(), fetchImpl = globalThis.fetch, packageIds = LOC_LABS_PACKAGES.map(item => item.id), force = false} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("LoC Labs index refresh requires a fetch implementation");
  const at = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(at)) throw new TypeError("LoC Labs refresh time must be finite");
  const packages = [];
  const allRecords = [];
  for (const pkg of LOC_LABS_PACKAGES.filter(item => packageIds.includes(item.id))) {
    let cached = readLocLabsCache(root, pkg.id);
    const priorState = cached?.state || readLocLabsState(root, pkg.id);
    const lastChecked = Date.parse(priorState.lastAttemptAt || priorState.checkedAt || priorState.fetchedAt || "") || 0;
    if (cached && !force && at - lastChecked < LOC_LABS_REFRESH_MS) {
      const status = priorState.status === "stale-cache" ? "stale-cache" : "cached";
      packages.push({id: pkg.id, status, recordCount: cached.records.length, url: pkg.url, ...(priorState.error ? {error: priorState.error} : {})});
      allRecords.push(...cached.records.map(record => ({...record, _locLabsPackage: pkg.id})));
      continue;
    }
    if (!cached && !force && priorState.status === "unavailable" && at - lastChecked < LOC_LABS_REFRESH_MS) {
      packages.push({id: pkg.id, status: "unavailable-cooldown", recordCount: 0, url: pkg.url, error: priorState.error || "previous package refresh failed"});
      continue;
    }
    const headers = {};
    if (cached?.state?.etag) headers["If-None-Match"] = cached.state.etag;
    if (cached?.state?.lastModified) headers["If-Modified-Since"] = cached.state.lastModified;
    try {
      const response = await withTransientRetry(
        () => request(pkg.url, {method: "GET", headers, redirect: "follow"}, 120_000, fetchImpl, [304]),
      );
      const checkedAt = new Date(at).toISOString();
      if (response.status === 304 && cached) {
        const state = {...cached.state, schemaVersion: 1, id: pkg.id, sourceUrl: pkg.url, status: "ready", checkedAt, lastAttemptAt: checkedAt, error: null};
        atomicLocWrite(locLabsStateFile(root, pkg.id), `${JSON.stringify(state)}\n`);
        cached.state = state;
        packages.push({id: pkg.id, status: "not-modified", recordCount: cached.records.length, url: pkg.url});
      } else {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.text();
        const records = parseLocLabsMetadata(body);
        if (!records.length) throw new Error("metadata package contained no records");
        const state = {
          schemaVersion: 1,
          id: pkg.id,
          sourceUrl: pkg.url,
          status: "ready",
          fetchedAt: checkedAt,
          checkedAt,
          lastAttemptAt: checkedAt,
          etag: response.headers?.get?.("etag") || null,
          lastModified: response.headers?.get?.("last-modified") || null,
          recordCount: records.length,
          error: null,
        };
        atomicLocWrite(locLabsDataFile(root, pkg.id), body.endsWith("\n") ? body : `${body}\n`);
        atomicLocWrite(locLabsStateFile(root, pkg.id), `${JSON.stringify(state)}\n`);
        cached = {records, body, state};
        packages.push({id: pkg.id, status: "refreshed", recordCount: records.length, url: pkg.url});
      }
    } catch (error) {
      const checkedAt = new Date(at).toISOString();
      const state = {...priorState, schemaVersion: 1, id: pkg.id, sourceUrl: pkg.url, status: cached ? "stale-cache" : "unavailable", checkedAt, lastAttemptAt: checkedAt, error: error.message};
      atomicLocWrite(locLabsStateFile(root, pkg.id), `${JSON.stringify(state)}\n`);
      if (!cached) {
        packages.push({id: pkg.id, status: "unavailable", recordCount: 0, url: pkg.url, error: error.message});
        continue;
      }
      cached.state = state;
      packages.push({id: pkg.id, status: "stale-cache", recordCount: cached.records.length, url: pkg.url, error: error.message});
    }
    allRecords.push(...cached.records.map(record => ({...record, _locLabsPackage: pkg.id})));
  }
  return {records: allRecords, packages, recordCount: allRecords.length, complete: packages.every(item => ["cached", "refreshed", "not-modified"].includes(item.status)), checkedAt: new Date(at).toISOString()};
}

function locImageOptions(record) {
  const urls = [...new Set([
    ...collectUrls(record?.image_url), ...collectUrls(record?.imageUrl), ...collectUrls(record?.Preview_url),
    ...collectUrls(record?.preview_url), ...collectUrls(record?.resources), ...collectUrls(record?.item?.resources),
    ...collectUrls(record?.item?.service_medium), ...collectUrls(record?.item?.service_low),
  ])].map(value => value.replace(/#.*$/, ""));
  const score = value => {
    let points = 0;
    const match = value.match(/[?#]h=(\d+)&w=(\d+)/i);
    if (match) points += Number(match[1]) * Number(match[2]);
    const pct = value.match(/pct:(\d+(?:\.\d+)?)/i);
    if (pct) points += Number(pct[1]) * 100_000;
    if (/_150px\./i.test(value) || /t\.gif$/i.test(value)) points += 1;
    else if (/r\.jpe?g$/i.test(value)) points += 100_000;
    else if (/v\.jpe?g$/i.test(value)) points += 200_000;
    else if (/\.(?:jpe?g|jp2|tif|tiff)$/i.test(value)) points += 150_000;
    return points;
  };
  const preview = urls.find(value => /(?:_150px\.|t\.gif)/i.test(value)) || urls[0] || "";
  const largest = urls.slice().sort((a, b) => score(b) - score(a))[0] || "";
  return {preview: absoluteUrl(preview), largest: absoluteUrl(largest)};
}

export function locFullResolutionUrl(value) {
  const source = absoluteUrl(value);
  if (!source) return "";
  try {
    const url = new URL(source);
    if (url.hostname !== "tile.loc.gov") return source;
    const iiifMarker = "/image-services/iiif/";
    if (url.pathname.includes(iiifMarker)) {
      const identifier = url.pathname.slice(url.pathname.indexOf(iiifMarker) + iiifMarker.length).split("/full/")[0].replace(/\/(?:info\.json|full.*)$/i, "");
      return `${url.origin}${iiifMarker}${identifier}/full/pct:100/0/default.jpg`;
    }
    const storageMarker = "/storage-services/";
    if (url.pathname.includes(storageMarker)) {
      const identifier = url.pathname.slice(url.pathname.indexOf(storageMarker) + storageMarker.length)
        .replace(/\.(?:jpe?g|jp2|tif|tiff|gif|png)$/i, "").replaceAll("/", ":");
      return `${url.origin}/image-services/iiif/${identifier}/full/pct:100/0/default.jpg`;
    }
    return source;
  } catch { return source; }
}

function locIiifServiceUrl(value) {
  const source = absoluteUrl(value);
  if (!source) throw new ProviderAdapterError("loc", "iiif-service-invalid", "IIIF source URL is missing");
  const url = new URL(source);
  if (url.hostname !== "tile.loc.gov") throw new ProviderAdapterError("loc", "invalid-media-host", "LoC IIIF service must resolve to tile.loc.gov", {url: source});
  const iiifMarker = "/image-services/iiif/";
  if (url.pathname.includes(iiifMarker)) {
    const tail = url.pathname.slice(url.pathname.indexOf(iiifMarker) + iiifMarker.length);
    const identifier = tail.replace(/\/(?:info\.json|full(?:\/.*)?|pct:[^/]+(?:\/.*)?)$/i, "");
    if (!identifier) throw new ProviderAdapterError("loc", "iiif-service-invalid", "IIIF identifier is empty", {url: source});
    return `${url.origin}${iiifMarker}${identifier}`;
  }
  const storageMarker = "/storage-services/";
  if (url.pathname.includes(storageMarker)) {
    const identifier = url.pathname.slice(url.pathname.indexOf(storageMarker) + storageMarker.length).replace(/\.(?:jpe?g|jp2|tif|tiff|gif|png)$/i, "").replaceAll("/", ":");
    if (identifier) return `${url.origin}${iiifMarker}${identifier}`;
  }
  throw new ProviderAdapterError("loc", "iiif-service-invalid", "URL does not identify a LoC IIIF service", {url: source});
}

export function locIiifInfoUrl(value) { return `${locIiifServiceUrl(value)}/info.json`; }

function validIiifRegion(region) {
  if (region === "full") return true;
  const pct = String(region).match(/^pct:(\d+(?:\.\d+)?),(\d+(?:\.\d+)?),(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/);
  const pixel = String(region).match(/^(\d+),(\d+),(\d+),([1-9]\d*)$/);
  if (pct) { const [x,y,w,h]=pct.slice(1).map(Number);return x<=100&&y<=100&&w>0&&h>0&&x+w<=100.000001&&y+h<=100.000001; }
  if (pixel) { const [x,y,w,h]=pixel.slice(1).map(Number);return w>0&&h>0&&x+w<=100_000_000&&y+h<=100_000_000; }
  return false;
}

function validIiifSize(size) {
  if (size === "max") return true;
  if (String(size).startsWith("!")) return /^!\d+,[1-9]\d*$/.test(String(size));
  const value = String(size).replace(/^!/, "");
  if (!/^(?:\d+|,\d+|\d+,|\d+,\d+)$/.test(value)) return false;
  const dims=value.split(",");
  return dims.every(item=>!item||Number(item)>0);
}

export function locIiifCropUrl(value, {region = "full", size = "max", rotation = 0, quality = "default", format = "jpg"} = {}) {
  const degrees=Number(rotation);
  if (!validIiifRegion(String(region)) || !validIiifSize(String(size)) || !Number.isInteger(degrees) || degrees < 0 || degrees > 360 || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(quality) || !/^(?:jpg|png|tif|webp)$/i.test(format)) {
    throw new ProviderAdapterError("loc", "iiif-parameters-invalid", "IIIF region, size, rotation, quality, or format is invalid");
  }
  return `${locIiifServiceUrl(value)}/${region}/${size}/${degrees}/${quality}.${format}`;
}

async function locTileJson(url, request, stateDir, headers = {accept: "application/json"}) {
  try {
    const payload = await requestWithHostRateLimit({hostClass: "loc-media", url, stateDir, request: () => (request || requestJson)(url, {headers}, 75000, 1)});
    if (isBotChallengeResponse(payload)) throw new ProviderAdapterError("loc", "provider-blocked-bot-challenge", "LoC text/image service returned a challenge", {url});
    if (payload && typeof payload === "object" && payload.error) throw new ProviderAdapterError("loc", "provider-request-failed", `LoC tile service error: ${text(payload.error)}`, {url});
    return payload;
  } catch (error) {
    if (error instanceof ProviderAdapterError) throw error;
    if (error instanceof HostRateLimiterError) throw new ProviderAdapterError("loc", error.code, error.message, {cooldown: error.cooldown || null, nextEligibleAt: error.nextEligibleAt || null, hostClass: error.hostClass, cause: error});
    throw new ProviderAdapterError("loc", "provider-request-failed", String(error?.message || error), {url, status: Number(error?.status || 0), retryAfterMs: Number(error?.retryAfterMs || 0), cause: error});
  }
}

export async function fetchLocIiifInfo(value, {requestJson: request = null, stateDir} = {}) {
  const url = locIiifInfoUrl(value);
  const info = await locTileJson(url, request, stateDir);
  return {id: info.id || locIiifServiceUrl(value), width: Number(info.width || 0) || null, height: Number(info.height || 0) || null, profile: info.profile || null, tiles: asArray(info.tiles), preferredFormats: asArray(info.extraFormats), info};
}

export async function searchLocDocumentText(query, {segment, requestJson: request = null, stateDir, relevantSnippet = true} = {}) {
  const value = String(segment || "").trim();
  if (!value || /[\u0000-\u001f]/.test(value)) throw new ProviderAdapterError("loc", "text-segment-invalid", "LoC OCR lookup requires a non-empty segment identifier");
  const url = asUrl("https://tile.loc.gov/text-services/word-coordinates-service/", {segment: value, format: "json", full_text: "1", ...(query ? {q: query} : {}), ...(query && relevantSnippet ? {relevant_snippet: "1"} : {})});
  const data = await locTileJson(url, request, stateDir);
  const textValue = firstText(data.full_text, data.fullText, data.text, data.ocr, data.transcription).slice(0, 100_000);
  const words = asArray(data.words || data.word_coordinates || data.wordCoordinates || data.results).slice(0, 20_000).map(word => ({text: firstText(word.text, word.word, word.content), x: Number(word.x ?? word.left ?? word.x0 ?? 0), y: Number(word.y ?? word.top ?? word.y0 ?? 0), width: Number(word.width ?? (Number(word.x1) - Number(word.x0)) ?? 0), height: Number(word.height ?? (Number(word.y1) - Number(word.y0)) ?? 0)})).filter(word => word.text);
  return {segment: value, query: String(query || ""), text: textValue, words, matchedSnippets: asArray(data.relevant_snippets || data.snippets).slice(0, 100), sourceUrl: url, responseShape: "LoC word-coordinates-service full OCR text, relevant snippets and word coordinates"};
}

export async function fetchLocMedia(url, {fetchImpl = globalThis.fetch, stateDir, now = Date.now(), headers = {accept: "image/*"}} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("LoC media fetch requires a fetch implementation");
  const fullUrl = locFullResolutionUrl(url);
  let host = "";
  try { host = new URL(fullUrl).hostname; } catch { /* validation below returns a typed provider error */ }
  if (host !== "tile.loc.gov") throw new ProviderAdapterError("loc", "invalid-media-host", "LoC media must resolve to tile.loc.gov", {url: fullUrl || url});
  try {
    return await requestWithHostRateLimit({
      hostClass: "loc-media",
      url: fullUrl,
      stateDir,
      now,
      request: () => withTransientRetry(
        () => request(fullUrl, {method: "GET", headers}, 120_000, fetchImpl),
      ),
    });
  } catch (error) {
    if (error instanceof HostRateLimiterError) {
      throw new ProviderAdapterError("loc", error.code, error.message, {cooldown: error.cooldown || null, nextEligibleAt: error.nextEligibleAt || null, hostClass: error.hostClass, cause: error});
    }
    throw new ProviderAdapterError("loc", "provider-request-failed", String(error?.message || error), {url: fullUrl, cause: error});
  }
}

function locRecordRights(record) {
  return [record?.Rights, record?.rights, record?.rights_advisory, record?.rights_information, record?.Rights_statement,
    record?.item?.rights_advisory, record?.item?.rights_information, record?.item?.rights].filter(value => value != null && value !== "");
}

function locRecordDescription(record) {
  const subjects = [record?.Subjects, record?.Subject_headings, record?.subject, record?.subjects].flatMap(asArray).map(rightsText).filter(Boolean);
  const locations = [record?.Location_text, record?.Location, record?.location, record?.City_text, record?.State_text].flatMap(asArray).map(value => typeof value === "object" ? firstText(value?.Full_name, value?.Short_name, value?.State, value?.City) : rightsText(value)).filter(Boolean);
  const descriptions = [record?.Description, record?.description, record?.summary, record?.item?.summary].flatMap(asArray).map(rightsText).filter(Boolean);
  return [...descriptions, ...(subjects.length ? [`Subjects: ${subjects.join("; ")}`] : []), ...(locations.length ? [`Location: ${locations.join("; ")}`] : [])].join(". ");
}

function locDateYear(record) {
  const value = firstText(record?.Date, record?.date, record?.Date_text, record?.item?.sort_date, record?.dates);
  return Number(value.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[0] || 0);
}

function locDateBounds({dates, startDate, endDate} = {}) {
  const raw = String(dates || "");
  const match = raw.match(/(1[0-9]{3}|20[0-9]{2})\s*(?:-|–|\.\.)\s*(1[0-9]{3}|20[0-9]{2})/);
  const start = Number(String(startDate || (match && match[1]) || "").match(/\d{4}/)?.[0] || 0);
  const end = Number(String(endDate || (match && match[2]) || "").match(/\d{4}/)?.[0] || 0);
  return {start, end};
}

export const locLabsRequiredTerms = termCount => termCount <= 2 ? termCount : Math.ceil(termCount * 2 / 3);
export async function searchLocLabs(query, {limit = 10, mediaType = "image", location = "", dates = "", startDate = "", endDate = "", root = process.cwd(), now = Date.now(), fetchImpl = globalThis.fetch, records = null, packageIds = LOC_LABS_PACKAGES.map(item => item.id)} = {}) {
  const index = Array.isArray(records) ? {records, packages: [], recordCount: records.length, complete: true} : await refreshLocLabsIndex({root, now, fetchImpl, packageIds});
  const count = limitOf(limit, 100);
  const terms = [...new Set(String(query || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length > 1))];
  const bounds = locDateBounds({dates, startDate, endDate});
  const wantedLocation = String(location || "").toLowerCase().trim();
  const eligible = [];
  for (const record of index.records) {
    const rawRightsValues = locRecordRights(record);
    const rawRights = rawRightsValues.map(value => typeof value === "string" ? value : rightsText(value)).filter(Boolean).join(" | ");
    const rights = normalizeArchivalRights("loc", rawRights);
    if (!rights.usable) continue;
    const formats = [record?.Online_format, record?.online_format, record?.Type_of_resource, record?.type].flatMap(asArray).map(rightsText).join(" ").toLowerCase();
    if (mediaType === "video" || mediaType === "audio" || mediaType === "document") continue;
    if (formats && !/image|still|map|photo|photograph|cartographic|graphic/.test(formats)) continue;
    const title = firstText(record?.Title, record?.title, record?.item?.title);
    const description = locRecordDescription(record);
    const recordUrl = absoluteUrl(record?.Url || record?.url || record?.Id || record?.id || record?.item?.link);
    const image = locImageOptions(record);
    const downloadUrl = locFullResolutionUrl(image.largest);
    if (!title || !recordUrl || !downloadUrl) continue;
    // Whole words only ("dam" must not match "damage"/"Adams"), and most query terms must be present: one shared word is not a match.
    const searchable = `${title} ${description} ${recordUrl}`.toLowerCase();
    const words = new Set(`${title} ${description}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    const matched = terms.filter(term => words.has(term));
    if (terms.length && matched.length < locLabsRequiredTerms(terms.length)) continue;
    if (wantedLocation && !`${description} ${searchable}`.includes(wantedLocation)) continue;
    const year = locDateYear(record);
    if ((bounds.start || bounds.end) && (!year || (bounds.start && year < bounds.start) || (bounds.end && year > bounds.end))) continue;
    eligible.push({record, title, description, recordUrl, downloadUrl, previewUrl: image.preview || downloadUrl, rawRights, year, score: matched.length});
  }
  eligible.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const output = [];
  for (const row of eligible.slice(0, count)) {
    addCandidate(output, "loc", query, {
      providerId: row.record.Id || row.record.id || row.record.Url || row.record.url,
      title: row.title,
      description: row.description,
      mediaType: mediaType === "map" ? "map" : "image",
      previewUrl: row.previewUrl,
      downloadUrl: row.downloadUrl,
      fullResolutionUrl: row.downloadUrl,
      fullResolutionRequired: true,
      fullResolutionResolved: true,
      resolutionStatus: "resolved",
      mediaResolutionSource: "loc-labs-iiif-or-largest-storage-image",
      recordUrl: row.recordUrl,
      creator: firstText(row.record?.Creators, row.record?.Contributors, row.record?.creator),
      date: firstText(row.record?.Date, row.record?.Date_text, row.record?.date),
      rawRights: row.rawRights,
      rawRightsVerbatim: row.rawRights,
      rights: {...normalizeArchivalRights("loc", row.rawRights), reason: "loc-labs-record-rights"},
      attribution: "Library of Congress; rights statement retained from the LoC Labs metadata record.",
      sourcePackage: row.record?._locLabsPackage || null,
    });
  }
  return providerResult(output, {
    totalAvailable: eligible.length,
    next: eligible.length > count ? count : null,
    responseShape: "LoC Labs package metadata.jsonl records filtered locally; rights and date/location retained from package records",
    diagnostics: {packages: index.packages, indexedRecords: index.recordCount, matchingRecords: eligible.length, complete: index.complete !== false, unavailablePackages: (index.packages || []).filter(item => ["unavailable", "unavailable-cooldown", "stale-cache"].includes(item.status)), source: "loc-labs-offline-index"},
  });
}

function locSearchUrl(query, count, {dates = "", accessRestricted = true} = {}, mediaType = "image") {
  const url = new URL(`https://www.loc.gov/${locSegment(mediaType)}/`);
  url.searchParams.set("q", query);
  url.searchParams.set("fo", "json");
  url.searchParams.set("at", "results,pagination");
  url.searchParams.set("c", String(Math.min(count, 100)));
  const format = mediaType === "document" ? "pdf" : mediaType === "video" ? "video" : mediaType === "audio" ? "audio" : "image";
  url.searchParams.append("fa", `online-format:${format}`);
  if (accessRestricted) url.searchParams.append("fa", "access-restricted:false");
  if (dates) url.searchParams.set("dates", String(dates));
  return url.toString();
}

async function locApiJson(url, request, stateDir) {
  try {
    const payload = await requestWithHostRateLimit({
      hostClass: "loc-json", url, stateDir,
      request: () => (request || requestJson)(url, {headers: {
        accept: "application/json",
        // LoC documents a descriptive User-Agent for automated JSON API clients.
        "user-agent": "TQP-hyper-media-pipeline/1.0 (read-only Library of Congress API client)",
      }}, 75000, 1),
    });
    if (isBotChallengeResponse(payload)) throw new Error("HTML challenge response from LoC API");
    if (payload && typeof payload === "object" && payload.error) throw new Error(`LoC API error: ${text(payload.error)}`);
    return payload;
  } catch (error) {
    if (error instanceof HostRateLimiterError) {
      throw new ProviderAdapterError("loc", error.code, error.message, {cooldown: error.cooldown || null, nextEligibleAt: error.nextEligibleAt || null, hostClass: error.hostClass, cause: error});
    }
    if (error instanceof ProviderAdapterError) throw error;
    throw new ProviderAdapterError("loc", "provider-request-failed", String(error?.message || error), {url, status: Number(error?.status || 0), retryAfterMs: Number(error?.retryAfterMs || 0), cause: error});
  }
}

export async function searchLoc(query, {limit = 10, mediaType = "image", requestJson: request = null, dates = "", accessRestricted = true, includeLabs = null, labsOptions = {}, stateDir = undefined, textSegment = ""} = {}) {
  const count = limitOf(limit, 100);
  const labsEnabled = includeLabs == null ? request == null : includeLabs === true;
  const labsPromise = labsEnabled ? searchLocLabs(query, {...labsOptions, limit: count, mediaType}) : Promise.resolve(null);
  let apiResult = null;
  let apiError = null;
  try {
    const url = locSearchUrl(query, count, {dates, accessRestricted}, mediaType);
    const data = await locApiJson(url, request, stateDir);
    const output = [];
    for (const item of (data.results || []).slice(0, count)) {
      const image = locImageOptions(item);
      const downloadUrl = locFullResolutionUrl(image.largest);
      const recordUrl = absoluteUrl(item.id || item.url);
      const rightsValues = locRecordRights(item);
      const rawRights = rightsValues.map(value => typeof value === "string" ? value : rightsText(value)).filter(Boolean).join(" | ");
      if (!downloadUrl || !recordUrl || !normalizeArchivalRights("loc", rawRights).usable) continue;
      addCandidate(output, "loc", query, {
        providerId: item.id || item.url,
        title: item.title,
        description: locRecordDescription(item),
        mediaType: mediaType === "map" ? "map" : "image",
        previewUrl: image.preview || downloadUrl,
        downloadUrl,
        fullResolutionUrl: downloadUrl,
        fullResolutionRequired: true,
        fullResolutionResolved: true,
        resolutionStatus: "resolved",
        mediaResolutionSource: "loc-search-result-image-url",
        recordUrl,
        creator: firstText(item.contributor, item.creators, item.contributors),
        date: firstText(item.date, item.dates),
        rawRights,
        rawRightsVerbatim: rawRights,
        attribution: "Library of Congress; rights statement retained from the search record.",
      });
    }
    apiResult = providerResult(output, {totalAvailable: data.pagination?.total ?? output.length, next: data.pagination?.next || null, responseShape: "results[] + pagination; one bounded search request; no per-result item requests"});
  } catch (error) { apiError = error; }
  const labsResult = await labsPromise;
  if (apiError && !labsResult?.candidates?.length) throw apiError;
  const candidates = [...(apiResult?.candidates || []), ...(labsResult?.candidates || [])];
  const unique = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidate.providerId || candidate.recordUrl;
    if (seen.has(key)) continue;
    seen.add(key); unique.push(candidate);
    if (unique.length >= count) break;
  }
  let textSearch = null, textSearchStatus = "not-requested";
  if (mediaType === "document" && textSegment) {
    try { textSearch = await searchLocDocumentText(query, {segment: textSegment, requestJson: request, stateDir}); textSearchStatus = "available"; }
    catch (error) { textSearchStatus = error.code || "unavailable"; }
  }
  return providerResult(unique, {
    totalAvailable: Number(apiResult?.totalAvailable || 0) + Number(labsResult?.totalAvailable || 0),
    next: apiResult?.next || labsResult?.next || null,
    responseShape: apiResult?.responseShape || "LoC Labs local package index (LoC API in typed cooldown)",
    diagnostics: {apiStatus: apiResult ? "healthy" : apiError?.code || "skipped", cooldown: apiError?.cooldown || null, nextEligibleAt: apiError?.nextEligibleAt || null, labs: labsResult?.diagnostics || null, textSearchStatus},
    textSearch,
  });
}

export async function searchDpla(query, {limit = 10, mediaType = "image", env = {}, nativeQuery = null, requestJson: request = null, requestHead = httpRequest, geometryTarget = null, qualificationProbe = false, page = 1} = {}) {
  const key = credential(env, "DPLA_API_KEY");
  if (!key) throw new ProviderAdapterError("dpla", "missing-credential", "DPLA_API_KEY is missing", {credential: "DPLA_API_KEY"});
  const wanted = limitOf(limit, 50);
  const count = Math.max(25, wanted);
  const providerQuery = nativeQuery?.params?.q || compactProviderQuery(query, 2) || text(query);
  const output = [];
  const seen = new Set();
  const diagnostics = {rejectionReasons: {}, rejections: [], returnedDocs: 0, fullResolutionResolved: 0, fullResolutionPending: 0, resolutionReasons: {}, resolutionByPartner: {}};
  const resolutionState = {requests: 0, totalRequests: 0};
  const maxProviderRequests = qualificationProbe ? 6 : 12;
  let totalAvailable = 0, next = null;
  // Open-rights passes first (proven yield), then one unfiltered pass for records the fair-use basis admits (user ruling 2026-10-23).
  for (const rightsUri of [...DPLA_FILTER_RIGHTS, null]) {
    if (output.length >= wanted || resolutionState.totalRequests >= maxProviderRequests) break;
    const sourceType = mediaType === "video" ? "moving image" : mediaType === "document" ? "text" : mediaType === "audio" ? "sound" : "image";
    let rightsNext = null;
    for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
    const requestedPage = Math.max(1, Number(page) || 1) + pageIndex;
    if (output.length >= wanted || resolutionState.totalRequests >= maxProviderRequests) break;
    resolutionState.totalRequests++;
    const data = await json("dpla", asUrl("https://api.dp.la/v2/items", {q: providerQuery, page_size: count, page: requestedPage, ...(nativeQuery?.era ? {"sourceResource.date.after": nativeQuery.era.from, "sourceResource.date.before": nativeQuery.era.to} : {}), ...Object.fromEntries(["sourceResource.subject.name", "sourceResource.spatial"].filter(key => nativeQuery?.params?.[key]).map(key => [key, nativeQuery.params[key]])), ...(rightsUri ? {rights: `"${rightsUri}"`} : {}), exact_field_match: "true", "sourceResource.type": sourceType, api_key: key}), {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
    if (pageIndex === 0) totalAvailable += Number(data.count || 0);
    const docs = (data.docs || []).slice(0, count);
    diagnostics.returnedDocs += docs.length;
    for (const item of docs) {
    const source = item.sourceResource || {};
    const declaredType = asArray(source.type).map(rightsText).join(" ").toLowerCase();
    const expectedTypes = mediaType === "video" ? /moving image|video/ : mediaType === "document" ? /text|document/ : mediaType === "audio" ? /sound|audio/ : /image|still image/;
    if (declaredType && !expectedTypes.test(declaredType)) { reject(diagnostics, "media-type-mismatch", item.id || item.uri); continue; }
    const directFromView = asArray(item.hasView).flatMap(view => [
      view?.["@id"], view?.id, view?.url, view?.isShownBy, view?.isShownBy?.["@id"], view?.isShownBy?.id,
      ...collectUrls(view),
    ]).map(absoluteUrl).find(url => mediaUrl([url], mediaType)) || "";
    const preview = absoluteUrl(item.object) || directFromView;
    const id = item.id || item.uri;
    if (!preview) { reject(diagnostics, "no-preview-or-record-url", id); continue; }
    const rightsRaw = [item.rights, source.rights, item.edmRights, item.useRights].map(rightsText).filter(Boolean).join(" | ");
    if (RIGHTS_REPRODUCTION_PROHIBITED_RE.test(rightsRaw)) { reject(diagnostics, "rights-not-usable", id); continue; }
    if (!id) { reject(diagnostics, "missing-provider-id"); continue; }
    if (seen.has(String(id))) { reject(diagnostics, "duplicate-provider-id", id); continue; }
    seen.add(String(id));
    const partnerName = firstText(item.provider?.name, item.dataProvider, item.provider, source.dataProvider, source.provider) || "unknown";
    const resolved = await resolveDplaFullResolution(item, mediaType, request, {state: resolutionState, maxResolutionRequests: maxProviderRequests - 1, maxProviderRequests, geometryTarget});
    // Qualification observes the asset itself. Catalog formats and URL suffixes are
    // hints; a successful HEAD with a positive content-length supplies measured bytes.
    let measured = null;
    if (qualificationProbe && mediaType === "image" && output.length < wanted && resolved.url && resolutionState.totalRequests < maxProviderRequests) {
      resolutionState.totalRequests++;
      try {
        const response = await requestHead(httpsUrl(resolved.url), {method: "HEAD", headers: {accept: "image/*"}}, 10000);
        const contentLength = Number(response.headers.get("content-length"));
        const contentType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (Number.isSafeInteger(contentLength) && contentLength > 0) measured = {contentLength, contentType: /^image\/[a-z0-9.+-]+$/.test(contentType) ? contentType : null};
        await response.body?.cancel();
      }
      catch { /* Keep this record unmeasured; another candidate may be reachable. */ }
    }
    if (qualificationProbe && mediaType === "image" && !measured) { reject(diagnostics, "technical-unmeasured", id); continue; }
    const partnerStats = diagnostics.resolutionByPartner[partnerName] || {resolved: 0, pending: 0};
    if (resolved.status === "resolved") diagnostics.fullResolutionResolved++;
    else { diagnostics.fullResolutionPending++; incrementReason(diagnostics.resolutionReasons, resolved.reason || "pending"); }
    partnerStats[resolved.status === "resolved" ? "resolved" : "pending"] += 1;
    diagnostics.resolutionByPartner[partnerName] = partnerStats;
    if (resolved.status !== "resolved") continue;
    addCandidate(output, "dpla", query, {
      providerId: id, title: firstText(source.title, item.title), description: firstText(source.description, item.description), mediaType,
      // DPLA partners (e.g. NARA catalog.archives.gov) publish http:// record links; CandidateV2 accepts https only and
      // every DPLA candidate was quarantined (live probe PROVIDER_SHAPE_ERROR, 2026-10-11). Those hosts serve HTTPS.
      previewUrl: httpsUrl(absoluteUrl(item.object) || directFromView || preview), downloadUrl: httpsUrl(resolved.url || preview), recordUrl: httpsUrl(absoluteUrl(item.isShownAt)) || `https://dp.la/item/${encodeURIComponent(id)}`,
      thumbnailUrl: absoluteUrl(item.object), fullResolutionUrl: resolved.url || null, fullResolutionRequired: true,
      fullResolutionResolved: resolved.status === "resolved", resolutionWidth: resolved.width, resolutionHeight: resolved.height,
      resolutionPartner: partnerName, resolutionPath: resolved.source || "pending",
      resolutionStatus: resolved.status, mediaResolutionSource: resolved.source || "pending",
      previewOnly: resolved.status !== "resolved", reviewable: resolved.status === "resolved", finalMediaEligible: resolved.status === "resolved",
      rightsHolder: collectNamedValues(item, new Set(["rightsHolder", "rights_holder", "copyrightHolder", "copyright_holder"])).map(rightsText).filter(Boolean).join(" | "),
      creator: firstText(source.creator, source.contributor), date: dplaDateText(source.date), rawRights: rightsRaw,
      mimeType: measured?.contentType || null, sizeBytes: measured?.contentLength || null,
      attribution: "Digital Public Library of America; retain the contributing institution’s item rights statement.",
    }, diagnostics);
    }
    rightsNext = requestedPage * count < Number(data.count || 0) ? requestedPage + 1 : null;
    if (!docs.length || requestedPage * count >= Number(data.count || 0)) break;
    }
    if (rightsNext !== null) next = Math.max(next || 0, rightsNext);
  }
  return providerResult(output.slice(0, wanted), {totalAvailable: totalAvailable || output.length, next, diagnostics, responseShape: "docs[] + count/start/limit; exact top-level rights URI + exact_field_match=true + sourceResource.type; object/isShownAt preview allowed; IIIF/partner full-resolution resolution required before final use"});
}


export async function searchInternetArchive(query, {limit = 10, mediaType = "image", nativeQuery = null, requestJson: request = null, maxMetadataRequests = 80, qualificationProbe = false, page = 1} = {}) {
  const wanted = limitOf(limit, 12), count = qualificationProbe ? 1 : Math.max(20, Math.min(50, wanted * 2)), requestedType = mediaType === "video" ? "movies" : mediaType === "document" ? "texts" : mediaType === "image" || mediaType === "map" ? "image" : "audio";
  const demand = mediaType === "video" ? JSON.parse(fs.readFileSync(new URL("../../../config/p05_demand.json", import.meta.url), "utf8")) : null;
  const maxTransferBytes = Number(demand?.transfer?.maxBytes);
  const reviewHeights = Array.isArray(demand?.reviewRendition?.minHeights) ? demand.reviewRendition.minHeights.map(Number).filter(Number.isFinite) : [];
  const maxPreviewFrames = Math.max(0, Math.min(6, Number(demand?.preview?.maxFrames) || 0));
  // Fail closed: a missing cap or height ladder must stop the search, never silently reject every video.
  if (mediaType === "video" && (!(maxTransferBytes > 0) || !reviewHeights.length)) throw new ProviderAdapterError("internet-archive", "config-invalid", "p05_demand.json transfer.maxBytes and reviewRendition.minHeights are required for video renditions");
  const output = [];
  const diagnostics = {rejectionReasons: {}, rejections: []};
  let metadataRequests = 0;
  let totalAvailable = 0, next = null;
  const firstPage = Math.max(1, Number(page) || 1);
  for (let pageIndex = 0; pageIndex < 4 && output.length < wanted && metadataRequests < maxMetadataRequests; pageIndex++) {
  const pageNumber = firstPage + pageIndex;
  const search = await json("internet-archive", asUrl("https://archive.org/advancedsearch.php", {
    q: nativeQuery?.params?.q || `(${query}) AND (title:(${query}) OR subject:(${query}) OR description:(${query})) AND mediatype:(${requestedType})`,
    "fl[]": ["identifier", "title", "licenseurl", "possible-copyright-status", "collection", "year", "mediatype"], rows: count, page: pageNumber, output: "json",
  }), {requestJson: request});
  totalAvailable = Number(search.response?.numFound ?? totalAvailable);
  const rawDocs = search.response?.docs || [];
  const docs = [...rawDocs].filter(doc => String(doc.mediatype || requestedType).toLowerCase() === requestedType).slice(0, count);
  for (const doc of docs) {
    if (output.length >= wanted || metadataRequests >= Math.max(1, Number(maxMetadataRequests) || 80)) break;
    if (!doc.identifier) { reject(diagnostics, "missing-provider-id"); continue; }
    metadataRequests++;
    const meta = await json("internet-archive", `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`, {requestJson: request});
    const files = meta.files || [];
    let direct = files.find(file => {
      const descriptor = `${file.format || ""} ${file.name || ""}`;
      return mediaType === "video" ? /mpeg4|h\.264|mp4/i.test(descriptor)
        : mediaType === "audio" ? /mp3|mpeg audio|flac|waveform audio|\bwav\b|ogg|m4a/i.test(descriptor)
          : mediaType === "document" ? /pdf|jpeg|png|tiff/i.test(descriptor) : /jpeg|png|tiff/i.test(descriptor);
    });
    let previewFrames = [];
    if (mediaType === "video") {
      const videoFiles = files.filter(file => {
        const descriptor = `${file.format || ""} ${file.name || ""}`;
        return !/^thumbnail$/i.test(String(file.format || "").trim())
          && !/(?:^|\/)\.thumbs\//i.test(String(file.name || ""))
          && /mpeg4|h\.264|mp4/i.test(descriptor)
          && Number.isFinite(Number(file.size)) && Number(file.size) > 0;
      }).map(file => ({...file, _size: Number(file.size), _height: Number(file.height) || 0}));
      const underCap = videoFiles.filter(file => file._size <= maxTransferBytes);
      direct = null;
      for (const height of reviewHeights) {
        const rendition = underCap.filter(file => file._height >= height).sort((a, b) => a._size - b._size)[0];
        if (rendition) { direct = rendition; break; }
      }
      if (!direct) direct = underCap.sort((a, b) => b._size - a._size)[0] || null;
      if (!direct) { reject(diagnostics, "no-rendition-under-cap", doc.identifier); continue; }
      const thumbs = files.filter(file => /^thumbnail$/i.test(String(file.format || "").trim()) || /\.thumbs\/[^/]+\.jpg$/i.test(String(file.name || "")))
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
      const picks = Math.min(maxPreviewFrames, thumbs.length);
      const indexes = picks === 1 ? [0] : Array.from({length: picks}, (_, index) => Math.round(index * (thumbs.length - 1) / (picks - 1)));
      previewFrames = indexes.map(index => `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${String(thumbs[index].name || "").split("/").map(encodeURIComponent).join("/")}`);
    }
    if (!direct?.name) { reject(diagnostics, "no-media-file", doc.identifier); continue; }
    const thumbnail = files.find(file => /thumbnail|__ia_thumb\.jpg/i.test(`${file.format || ""} ${file.name || ""}`));
    const metadata = meta.metadata || {};
    const rawRights = [metadata.licenseurl, metadata.license, metadata.rights, metadata["possible-copyright-status"], doc.licenseurl, doc["possible-copyright-status"]].map(rightsText).filter(Boolean).join(" | ");
    if (RIGHTS_REPRODUCTION_PROHIBITED_RE.test(rawRights)) { reject(diagnostics, "rights-not-usable", doc.identifier); continue; }
    const actualSize = Number(direct.size);
    const sizeBytes = Number.isFinite(actualSize) && actualSize > 0 ? actualSize : null;
    const durationValue = Number(direct.duration ?? direct.length);
    const duration = Number.isFinite(durationValue) && durationValue > 0 && ["video", "audio"].includes(mediaType) ? durationValue : null;
    addCandidate(output, "internet-archive", query, {
      providerId: doc.identifier, title: metadata.title || doc.title, description: metadata.description, mediaType: mediaType === "map" ? "image" : mediaType,
      previewUrl: thumbnail ? `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(thumbnail.name)}` : `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
      downloadUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(direct.name)}`,
      recordUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`, creator: metadata.creator, date: metadata.date || doc.year,
      width: Number(direct.width) || null, height: Number(direct.height) || null, duration, sizeBytes, bytes: sizeBytes, format: direct.format || null, mimeType: direct.mimeType || direct.mimetype || null,
      technicalEvidence: {width: Number(direct.width) || null, height: Number(direct.height) || null, bytes: sizeBytes, durationMs: duration === null ? null : duration * 1000, format: direct.format || null, mimeType: direct.mimeType || direct.mimetype || null}, rawRights,
      ...(mediaType === "video" ? {providerMetadata: {previewFrames}} : {}),
      attribution: "Internet Archive; verify the item-level license or copyright-status evidence before publication.",
    });
  }
  next = rawDocs.length >= count && pageNumber * count < totalAvailable ? pageNumber + 1 : null;
  if (next === null) break;
  }
  return providerResult(output.slice(0, wanted), {totalAvailable: totalAvailable || output.length, next, diagnostics, responseShape: "response.docs[] + response.numFound; page/rows traversal up to four pages; mediatype filter; per-item metadata.files[]"});
}

function agencyAttribution(provider) { return provider === "noaa-photo" ? "NOAA Photo Library / NOAA Ocean Exploration; U.S. National Oceanic and Atmospheric Administration." : "U.S. Geological Survey; U.S. government work, with source credit retained."; }

function commonsAgencyForQuery(query, agency = "") {
  const value = String(agency || query).toLowerCase();
  if (/noaa|ocean|submersible|deep sea/.test(value)) return "NOAA";
  if (/usgs|earthquake|volcano|geolog/.test(value)) return "USGS";
  if (/nasa|space/.test(value)) return "NASA";
  if (/library of congress|loc|chronicling/.test(value)) return "LOC";
  if (/usbr|bureau of reclamation|reclamation/.test(value)) return "USBR";
  return String(agency || "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

// CirrusSearch rejects srsearch longer than $wgCirrusSearchMaxFullTextQueryLength (300 characters on Commons).
const COMMONS_MAX_SEARCH_CHARS = 300;
function commonsAgencySearchTerm(query, origin, reserve = 0) {
  const contentQuery = origin === "USBR" ? query.replace(/\b(?:USBR|Bureau of Reclamation|Reclamation)\b/gi, " ").replace(/\s+/g, " ").trim() : query;
  const templates = origin === "LOC" ? `(hastemplate:PD-USGov OR insource:"Library of Congress")`
    : origin ? `hastemplate:PD-USGov-${origin}`
      : `(hastemplate:PD-USGov-NASA OR hastemplate:PD-USGov-USGS OR hastemplate:PD-USGov-NOAA OR hastemplate:PD-USGov-USACE OR hastemplate:PD-USGov-NPS OR hastemplate:PD-USGov-NARA OR hastemplate:PD-USGov-USBR)`;
  const words = contentQuery.split(/\s+/).filter(Boolean);
  while (words.length > 1 && `${words.join(" ")} ${templates}`.length + reserve > COMMONS_MAX_SEARCH_CHARS) words.pop();
  return `${words.join(" ")} ${templates}`;
}

function commonsBroadFallbackQuery(query) {
  const cleaned = String(query || "")
    .replace(/\b(?:USBR|Bureau of Reclamation|Reclamation|NARA|NOAA|USGS|NASA|USACE|NPS|LOC)\b/gi, " ")
    .replace(/\b(?:early|late|mid)[- ]+(?=(?:18|19|20)\d{2}s?\b)/gi, " ")
    .replace(/\b(?:18|19|20)\d{2}s?\b/gi, " ");
  return compactProviderQuery(cleaned, 4);
}

function commonsPdGovTemplate(page) {
  for (const template of asArray(page?.templates)) {
    const title = String(template?.title || "").replace(/^Template:/i, "");
    if (template?.ns != null && Number(template.ns) !== 10) continue;
    if (/^PD-USGov-[A-Za-z0-9-]+$/.test(title)) return title;
  }
  return "";
}

function commonsTemplateAgency(templateName) {
  const suffix = String(templateName || "").match(/^PD-USGov-(.+)$/)?.[1] || "";
  if (!suffix) return "";
  const agencies = ["USGS", "NOAA", "NASA", "USACE", "USBR", "USDA", "USAF", "USN", "USCG", "USFWS", "FWS", "NARA", "NPS", "NIST", "NIH", "CDC", "EPA", "FEMA", "GPO", "LOC", "DOE", "DOT", "DOI", "DOD", "DOC"];
  for (const agency of agencies) if (new RegExp(`(?:^|-)${agency}(?:-|$)`, "i").test(suffix)) return agency;
  return suffix.split("-").filter(part => part && !/^DOC$/i.test(part)).at(-1)?.toUpperCase() || "";
}

function commonsHiddenCategories(page) {
  const relevant = /\b(?:PD|public[ -]?domain|CC(?:[ -]?(?:BY|0|ZERO|BY-SA|BY-NC|BY-ND))?|copyright|licen[cs]e|rights|no known restrictions|NOAA|USGS|NASA|USACE|USBR|USDA|NARA|NPS|USAF|USN|USCG|USFWS|NWS|LOC|FEMA|EPA|US\.? Geological Survey|United States Geologic(?:al)? Survey|National Oceanic|National Aeronautics|National Weather Service|National Archives|National Park Service|Army Corps of Engineers|Bureau of Reclamation|Department of Commerce|U\.?S\.? government|United States government)\b/i;
  return [...new Set(asArray(page?.categories)
    .map(category => String(category?.title || "").replace(/^Category:/i, "").replaceAll("_", " ").trim())
    .filter(name => name && relevant.test(name)))];
}

function commonsExternalSourceUrl(...values) {
  for (const value of values) {
    const html = String(value ?? "").replace(/&amp;|&#0*38;|&#x0*26;/gi, "&");
    for (const match of html.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      const candidate = match[0].replace(/[),.;]+$/g, "");
      try {
        const parsed = new URL(candidate);
        const host = parsed.hostname.toLowerCase();
        if (!/^https?:$/.test(parsed.protocol)
          || host === "wikimedia.org" || host.endsWith(".wikimedia.org")
          || host === "wikipedia.org" || host.endsWith(".wikipedia.org")) continue;
        return parsed.toString();
      } catch { /* Ignore malformed or relative links. */ }
    }
  }
  return "";
}

function commonsUpstreamSourceId(sourceUrl, fileTitle, sourceContext) {
  const noaaId = value => String(value || "").match(/\b(?:wea\d{4,}|r\d{2}[a-z]{3}\d{2})\b/i)?.[0] || "";
  const title = String(fileTitle || "");
  let parsedUrl = null;
  try { parsedUrl = sourceUrl ? new URL(sourceUrl) : null; } catch { /* URL was already filtered; stay conservative. */ }
  if (parsedUrl && /(?:^|\.)noaa\.gov$/i.test(parsedUrl.hostname)) {
    const fromUrl = noaaId(parsedUrl.pathname);
    if (fromUrl) return fromUrl;
  }
  const fromTitle = noaaId(title);
  if (fromTitle) return fromTitle;
  const isFlickrSource = Boolean(parsedUrl && /(?:^|\.)flickr\.com$/i.test(parsedUrl.hostname))
    || /flickr(?:\.com| stream)/i.test(String(sourceContext || ""));
  if (parsedUrl && /(?:^|\.)flickr\.com$/i.test(parsedUrl.hostname)) {
    const fromFlickrUrl = parsedUrl.pathname.match(/\/photos\/[^/]+\/(\d+)/i)?.[1]
      || parsedUrl.searchParams.get("id")
      || parsedUrl.pathname.match(/^\/p\/([A-Za-z0-9]+)(?:\/|$)/)?.[1];
    if (fromFlickrUrl) return fromFlickrUrl;
  }
  if (isFlickrSource) return title.match(/\((\d{8,20})\)(?=\.[^.]+$|$)/)?.[1] || "";
  return "";
}

export async function searchCommonsAgency(query, {limit = 10, mediaType = "image", agency = "", env = {}, nativeQuery = null, requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const origin = commonsAgencyForQuery(query, agency);
  const ua = credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (Commons agency adapter)";
  const headers = {"user-agent": ua, "api-user-agent": ua, accept: "application/json"};
  const diagnostics = {rejectionReasons: {}, rejections: []};
  const nativeSearch = String(nativeQuery?.params?.srsearch || "");
  const fileFilter = nativeSearch.match(/\bfiletype:\S+/i)?.[0] || "filetype:bitmap";
  const subjectQuery = nativeSearch.replace(/\bfiletype:\S+/ig, " ").replace(/\s+/g, " ").trim() || query;
  const makeSearchUrl = srsearch => asUrl("https://commons.wikimedia.org/w/api.php", {
    action: "query", list: "search", srnamespace: 6, srsearch: `${srsearch} ${fileFilter}`, srlimit: count, format: "json", origin: "*"
  });
  let searchTerm = commonsAgencySearchTerm(subjectQuery, origin, fileFilter.length + 1);
  let search = await json("commons-agency", makeSearchUrl(searchTerm), {requestJson: request, requestOptions: {headers}});
  let titles = (search.query?.search || []).map(item => item.title).filter(Boolean).slice(0, count);
  if (!titles.length) {
    const broadTerm = commonsBroadFallbackQuery(subjectQuery);
    if (broadTerm && broadTerm !== searchTerm) {
      searchTerm = broadTerm;
      search = await json("commons-agency", makeSearchUrl(searchTerm), {requestJson: request, requestOptions: {headers}});
      titles = (search.query?.search || []).map(item => item.title).filter(Boolean).slice(0, count);
    }
  }
  if (!titles.length) {
    reject(diagnostics, "no-search-results", "commons-search");
    return providerResult([], {totalAvailable: Number(search.query?.searchinfo?.totalhits || 0), diagnostics, responseShape: "Commons query.search[] + batched imageinfo.extmetadata/categories/templates; PD-USGov template search"});
  }
  const info = await json("commons-agency", asUrl("https://commons.wikimedia.org/w/api.php", {
    action: "query", prop: "imageinfo|categories|templates", titles: titles.join("|"), iiprop: "url|size|mime|extmetadata", iiurlwidth: 960,
    clshow: "hidden", cllimit: "max", tlnamespace: 10, tllimit: "max", format: "json", origin: "*"
  }), {requestJson: request, requestOptions: {headers}});
  const output = [];
  for (const page of Object.values(info.query?.pages || {})) {
    const ii = page.imageinfo?.[0];
    if (!ii?.url) { reject(diagnostics, "no-media-url", page.pageid); continue; }
    const mime = String(ii.mime || "").toLowerCase();
    const kind = mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : /pdf|djvu|tiff/.test(mime) ? "document" : "image";
    const expectedKind = mediaType === "map" ? "image" : mediaType;
    if (kind !== expectedKind) { reject(diagnostics, "media-type-mismatch", page.pageid); continue; }
    const meta = ii.extmetadata || {};
    const licenseEvidence = firstText(meta.License?.value, meta.LicenseShortName?.value, meta.UsageTerms?.value);
    const rightsFields = [meta.License?.value, meta.LicenseShortName?.value, meta.UsageTerms?.value, meta.Copyrighted?.value].filter(Boolean).join(" | ");
    if (/all rights reserved|restricted|permission required|copyrighted\s*[:=]?\s*true/i.test(rightsFields)) { reject(diagnostics, "rights-not-usable", page.pageid); continue; }
    const templateEvidence = /PD-USGov-|Library of Congress/i.test(licenseEvidence) ? licenseEvidence : "";
    const itemRights = normalizeArchivalRights("commons-agency", rightsFields);
    if (!itemRights.usable) { reject(diagnostics, "rights-not-usable", page.pageid); continue; }
    const pageTemplate = commonsPdGovTemplate(page);
    const itemAgency = commonsTemplateAgency(pageTemplate || templateEvidence)
      || (/Library of Congress/i.test(templateEvidence) ? "LOC" : origin);
    const licenseTemplate = pageTemplate || templateEvidence;
    const rightsEvidence = [pageTemplate, templateEvidence, rightsFields].filter(Boolean).join(" | ");
    const filePage = ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;
    const licenseCategories = commonsHiddenCategories(page);
    const sourceContext = [meta.Credit?.value, meta.Source?.value].filter(Boolean).join(" ");
    const upstreamSourceUrl = commonsExternalSourceUrl(meta.Credit?.value, meta.Source?.value);
    const upstreamSourceId = commonsUpstreamSourceId(upstreamSourceUrl, page.title, `${sourceContext} ${licenseCategories.join(" ")}`);
    const attributionMetadata = firstText(meta.AttributionRequired?.value);
    const attributionParts = [/^(?:true|false|yes|no|0|1)$/i.test(attributionMetadata) ? "" : attributionMetadata, itemAgency, upstreamSourceId ? `upstream source ID ${upstreamSourceId}` : ""].filter(Boolean);
    const priorLength = output.length;
    addCandidate(output, "commons-agency", query, {
      providerId: page.pageid, title: page.title.replace(/^File:/, ""), description: meta.ImageDescription?.value,
      mediaType: String(ii.mime).startsWith("video/") ? "video" : "image", previewUrl: ii.thumburl || ii.url, downloadUrl: ii.url,
      recordUrl: filePage, creator: meta.Artist?.value || meta.Credit?.value, date: meta.DateTimeOriginal?.value || meta.DateTime?.value,
      width: ii.width, height: ii.height, rawRights: rightsEvidence, rights: itemRights,
      originatingAgency: itemAgency, commonsFilePageUrl: filePage, licenseTemplate,
      attribution: attributionParts.join("; ") || "Wikimedia Commons file page and license template retained.",
    });
    if (output.length > priorLength) Object.assign(output.at(-1), {
      originatingAgency: itemAgency || null,
      licenseTemplate: licenseTemplate || null,
      licenseCategories: licenseCategories.length ? licenseCategories : null,
      upstreamSourceUrl: upstreamSourceUrl || null,
      upstreamSourceId: upstreamSourceId || null,
    });
  }
  return providerResult(output, {totalAvailable: Number(search.query?.searchinfo?.totalhits || output.length), next: search.continue?.sroffset ?? null, diagnostics, responseShape: "Commons query.search[] + batched imageinfo.extmetadata/categories/templates; explicit item-level usable rights required"});
}

const NOAA_PHOTO_SEARCH = "https://www.noaa.gov/noaa-collections/search/photo-library";
function noaaPhotoLinks(html) {
  const links = [], seen = new Set();
  for (const match of String(html).matchAll(/href=["']([^"']*\/noaa-collections\/photo-library\/[^"'?#]+)[^"']*["']/gi)) {
    const url = new URL(match[1].replaceAll("&amp;", "&"), NOAA_PHOTO_SEARCH).toString();
    if (new URL(url).hostname === "www.noaa.gov" && !seen.has(url)) { seen.add(url); links.push(url); }
  }
  return links;
}
async function noaaPhotoHtml(url, requestHtml) {
  try {
    if (requestHtml) return await requestHtml(url);
    const response = await httpRequest(url, {headers: {accept: "text/html", "user-agent": "TQP-hyper-media-pipeline/1.0 (read-only NOAA Photo Library client)"}}, 30000);
    return await response.text();
  } catch(error) {
    const status=Number(error?.status||0);
    throw new ProviderAdapterError("noaa-photo",status===429?"rate-limited":status===403?"provider-blocked-bot-challenge":"provider-request-failed","NOAA Photo Library request failed",{status,retryAfterMs:Number(error?.retryAfterMs||0)});
  }
}
export async function searchNoaaPhoto(query, {limit = 10, mediaType = "image", nativeQuery = null, requestHtml = null, requestHead = null, qualificationProbe = false} = {}) {
  if (mediaType !== "image") return providerResult([], {totalAvailable: 0, responseShape: "NOAA photo collection; image only"});
  const count = limitOf(limit, 10), searchUrl = asUrl(NOAA_PHOTO_SEARCH, {search_api_fulltext: nativeQuery?.params?.search_api_fulltext || query});
  const html = await noaaPhotoHtml(searchUrl, requestHtml);
  if (/access denied|just a moment|cf-chl-|verify you are human/i.test(html)) throw new ProviderAdapterError("noaa-photo", "provider-blocked-bot-challenge", "NOAA returned an HTML access challenge", {url: searchUrl});
  if (!/photo library/i.test(html)) throw new ProviderAdapterError("noaa-photo", "provider-shape-error", "NOAA response is not a photo-library search page", {url: searchUrl});
  const output = [];
  for (const recordUrl of noaaPhotoLinks(html).slice(0, count)) {
    const detail = await noaaPhotoHtml(recordUrl, requestHtml);
    const image = [...detail.matchAll(/href=["']([^"']+\.(?:jpe?g|png|tiff?)(?:\?[^"']*)?)["']/gi)].map(match => new URL(match[1].replaceAll("&amp;", "&"), recordUrl).toString()).find(url => {const host=new URL(url).hostname;return host==="noaa.gov"||host.endsWith(".noaa.gov");});
    const description = text(detail.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
    const credit = text(detail.match(/(?:<h[2-6][^>]*>\s*Credit\s*<\/h[2-6]>|<[^>]*>\s*Credit\s*<\/[^>]*>)\s*<[^>]*>([\s\S]*?)<\//i)?.[1] || "");
    if (!image || !description) continue;
    let mimeType=null,sizeBytes=null;
    if(qualificationProbe){
      const head=requestHead?await requestHead(image):await httpRequest(image,{method:"HEAD",headers:{accept:"image/*","user-agent":"TQP-hyper-media-pipeline/1.0 (read-only NOAA Photo Library client)"}},30000);
      mimeType=head.headers.get("content-type");sizeBytes=Number(head.headers.get("content-length"));
      if(!/^image\//i.test(mimeType||"")||!Number.isSafeInteger(sizeBytes)||sizeBytes<=0)throw new ProviderAdapterError("noaa-photo","provider-shape-error","NOAA image response lacks measured media type or size");
    }
    const agencyCredit = /^\s*(?:NOAA|National Oceanic and Atmospheric Administration)(?:\b|\/)/i.test(credit);
    const restricted = /all rights reserved|permission required|third.party copyright|copyrighted by/i.test(text(detail));
    addCandidate(output, "noaa-photo", query, {providerId: recordUrl.split("/").at(-1), title: description, description, mediaType: "image", previewUrl: image, downloadUrl: image, recordUrl, creator: credit, mimeType, sizeBytes, rawRights: agencyCredit && !restricted ? "NOAA public domain" : "rights require item review", attribution: credit || "NOAA Photo Library; item rights require review"});
  }
  return providerResult(output, {totalAvailable: output.length, responseShape: "NOAA HTML Photo Library search and item pages"});
}

export async function searchUsgs(query, {limit = 10, mediaType = "image", nativeQuery = null, requestJson: request = null} = {}) {
  const count = limitOf(limit, 25);
  const data = await json("usgs", asUrl("https://www.sciencebase.gov/catalog/items", {format: nativeQuery?.params?.format || "json", q: nativeQuery?.params?.q || query, max: Math.min(count, Number(nativeQuery?.params?.max) || count)}), {requestJson: request, requestOptions: {headers: {
    accept: "application/json",
    "user-agent": "TQP-hyper-media-pipeline/1.0 (read-only USGS ScienceBase API client)",
  }}});
  const items = data.items || data.results || [];
  const output = [];
  for (const item of items.slice(0, count)) {
    const direct = findMediaUrl(item.previewImage || item.image || item.files || item.onlineResources || item, mediaType);
    const id = item.id || item.identifier || item.name;
    const recordUrl = absoluteUrl(item.webLink || item.link?.url || item.link?.href || item.url || item.selfLink) || (/^[a-f0-9]{24}$/i.test(String(id)) ? `https://www.sciencebase.gov/catalog/item/${id}` : "");
    if (!direct || !id || !recordUrl) continue;
    if (PROPRIETARY_RIGHTS.test(text(item.credits))) continue;
    const rightsFields = [item.rights, item.license, item.usage, item.copyright === true ? "copyrighted" : item.copyright].map(rightsText).filter(Boolean);
    const rightsMissing = rightsFields.length === 0;
    const rawRights = rightsMissing ? "USGS item has no rights field" : rightsFields.join(" | ");
    const rights = rightsMissing ? {rawRights, normalizedClass: "review-required", license: "review-required", rightsStatus: "review-required", status: "UNKNOWN", statement: rawRights, evidenceUri: recordUrl, usable: false, reason: "rights-missing", provider: "usgs"} : undefined;
    addCandidate(output, "usgs", query, {
      providerId: id, title: firstText(item.title, item.name), description: firstText(item.description, item.summary), mediaType,
      previewUrl: absoluteUrl(item.thumbnail || item.preview) || direct, downloadUrl: direct, recordUrl,
      creator: firstText(item.creator, item.contributor, item.organization), date: firstText(item.date, item.releaseDate),
      rawRights, rights, rightsHolder: collectNamedValues(item, new Set(["rightsHolder", "rights_holder", "copyrightHolder", "copyright_holder"])).map(rightsText).filter(Boolean).join(" | "), attribution: firstText(item.credits, agencyAttribution("usgs")),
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

function normalizeTerrainPoint(value) {
  const lat = Number(Array.isArray(value) ? value[0] : value?.lat ?? value?.latitude);
  const lon = Number(Array.isArray(value) ? value[1] : value?.lon ?? value?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new ProviderAdapterError("usgs-3dep", "path-point-invalid", "3DEP path points must be finite WGS84 latitude/longitude pairs");
  }
  return {lat, lon};
}

function flattenTerrainSamples(value) {
  if (Array.isArray(value)) {
    if (value.length >= 3 && value.slice(0, 3).every(item => Number.isFinite(Number(item)))) return [{lon: Number(value[0]), lat: Number(value[1]), elevationM: Number(value[2])}];
    return value.flatMap(flattenTerrainSamples);
  }
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value.features)) return value.features.flatMap(feature => {
    const coordinates = feature?.geometry?.coordinates;
    const properties = feature?.properties || {};
    const elevationM = Number(properties.elevation_m ?? properties.elevation ?? properties.elevationM ?? properties.value);
    if (Array.isArray(coordinates) && coordinates.length >= 2 && Number.isFinite(Number(coordinates[0])) && Number.isFinite(Number(coordinates[1])) && Number.isFinite(elevationM)) {
      return [{lon:Number(coordinates[0]),lat:Number(coordinates[1]),elevationM,distanceM:Number(properties.distance_m ?? properties.distanceM)||null,resolutionM:Number(properties.resolution_m ?? properties.resolutionM)||null}];
    }
    return flattenTerrainSamples(coordinates || properties || feature);
  });
  if (Array.isArray(value.coordinates) && value.coordinates.length >= 3 && value.coordinates.slice(0, 3).every(item => Number.isFinite(Number(item)))) return [{lon: Number(value.coordinates[0]), lat: Number(value.coordinates[1]), elevationM: Number(value.coordinates[2])}];
  const lat = Number(value.lat ?? value.latitude ?? value.y), lon = Number(value.lon ?? value.longitude ?? value.x), elevationM = Number(value.elevation ?? value.elevation_m ?? value.elevationM ?? value.z ?? value.value);
  if (Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(elevationM)) return [{lat, lon, elevationM}];
  return Object.values(value).flatMap(flattenTerrainSamples);
}

export async function fetchUsgs3depProfile(points, {resolutionM = 10, pointsPerSegment = 100, requestJson: request = null} = {}) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 101) throw new ProviderAdapterError("usgs-3dep", "path-invalid", "3DEP path requires 2 to 101 ordered points");
  const requestedResolutionM = Number(resolutionM);
  if (![1, 3, 5, 10, 30].includes(requestedResolutionM)) throw new ProviderAdapterError("usgs-3dep", "resolution-invalid", "3DEP resolution must be one of 1, 3, 5, 10, or 30 metres");
  const count = Number(pointsPerSegment);
  if (!Number.isInteger(count) || count < 2 || count > 2000) throw new ProviderAdapterError("usgs-3dep", "sample-count-invalid", "3DEP sample count per path segment must be from 2 to 2000");
  const path = points.map(normalizeTerrainPoint);
  const samples = [];
  const requestSummaries = [];
  for (let index = 0; index < path.length - 1; index++) {
    const segment = [path[index], path[index + 1]];
    const url = "https://api.water.usgs.gov/nldi/pygeoapi/processes/nldi-xsatendpts/execution?f=json";
    // The live process accepts OGC API - Processes' typed inputs[] envelope. Its process
    // description exposes lat/lon as text/plain arrays and numpts/3dep_res as scalar strings.
    const body = {inputs: [
      {id:"lat",type:"text/plain",value:segment.map(point=>String(point.lat))},
      {id:"lon",type:"text/plain",value:segment.map(point=>String(point.lon))},
      {id:"numpts",type:"text/plain",value:String(count)},
      {id:"3dep_res",type:"text/plain",value:String(requestedResolutionM)},
    ]};
    const response = await json("usgs-3dep", url, {requestJson: request, requestOptions: {method: "POST", headers: {accept: "application/json", "content-type": "application/json"}, body: JSON.stringify(body)}});
    const data = response.outputs?.profile?.data || response.outputs?.result?.data || response.outputs?.data || response.profile || response.result || response.data || response;
    const rows = flattenTerrainSamples(data);
    const startIndex = index ? 1 : 0;
    samples.push(...rows.slice(startIndex));
    requestSummaries.push({segmentIndex: index, returnedSamples: rows.length, requestedSamples: count, requestedResolutionM, actualResolutionM: Number(response.actualResolutionM || response.resolutionM || response.metadata?.resolutionM || 0) || null, verticalDatum: text(response.verticalDatum || response.vertical_datum || response.metadata?.verticalDatum || response.crs?.verticalDatum) || null});
  }
  const verticalDatum = requestSummaries.map(row => row.verticalDatum).find(Boolean) || "not-reported";
  const actualResolutionM = requestSummaries.map(row => row.actualResolutionM).find(value => value > 0) || samples.map(row => Number(row.resolutionM || row.resolution || 0)).find(value => value > 0) || null;
  return {provider: "usgs-3dep", path, samples, requestedResolutionM, actualResolutionM, verticalDatum, verticalDatumStatus: verticalDatum === "not-reported" ? "not-reported-by-service" : "reported-by-service", segments: requestSummaries, responseShape: "NLDI nldi-xsatendpts GeoJSON/profile samples; one POST per adjacent path pair"};
}

export async function searchUsgs3depDemTiles({bbox, resolution = "1/3 arc-second", limit = 25, requestJson: request = null} = {}) {
  const extent = Array.isArray(bbox) ? bbox.map(Number) : String(bbox || "").split(",").map(Number);
  if (extent.length !== 4 || extent.some(value => !Number.isFinite(value)) || extent[0] >= extent[2] || extent[1] >= extent[3] || extent[0] < -180 || extent[2] > 180 || extent[1] < -90 || extent[3] > 90) throw new ProviderAdapterError("usgs-3dep", "bbox-invalid", "TNM DEM search requires [minLon,minLat,maxLon,maxLat] WGS84 bounds");
  if (!["1 meter", "1/3 arc-second", "1 arc-second", "1 arc-second (historical)", "2 arc-second", "5 meter", "10 meter", "30 meter"].includes(resolution)) throw new ProviderAdapterError("usgs-3dep", "resolution-invalid", "requested TNM DEM resolution is not a supported product label");
  const dataset = resolution.includes("meter") ? `Digital Elevation Model (DEM) ${resolution}` : `Digital Elevation Model (DEM) ${resolution}`;
  const url = asUrl("https://tnmaccess.nationalmap.gov/api/v1/products", {datasets: dataset, bbox: extent.join(","), prodFormats: "GeoTIFF", max: limitOf(limit, 100), outputFormat: "JSON"});
  const data = await json("usgs-3dep", url, {requestJson: request, requestOptions: {headers: {accept: "application/json"}}});
  const rows = asArray(data.items || data.products || data.results).slice(0, limitOf(limit, 100)).map(row => ({id: String(row.sourceOriginId || row.id || row.title || ""), title: text(row.title), downloadUrl: absoluteUrl(row.downloadURL || row.downloadUrl || row.urls?.download), format: text(row.format || row.prodFormat || "GeoTIFF"), requestedResolution: resolution, actualResolution: text(row.resolution || row.cellSize || row.pixelSize) || "not-reported", verticalDatum: text(row.verticalDatum || row.vertDatum || row.spatialReference?.verticalDatum) || "not-reported", bbox: row.extent || row.boundingBox || row.bbox || null, source: text(row.sourceOrigin || row.source) || "USGS The National Map"}));
  return {provider: "usgs-3dep", products: rows.filter(row => row.downloadUrl), totalAvailable: Number(data.total || data.totalResults || data.itemsTotal || rows.length), requestedResolution: resolution, responseShape: "TNM Access API products[] with GeoTIFF download URLs, extent, resolution and vertical datum where published"};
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

/** Relevant executable source for S12's per-provider incremental reuse identity. */
export function archivalAdapterFingerprintSource(providerId) {
  const shared = [providerResult, addCandidate, normalizeArchivalCandidate, normalizeArchivalRights, rightsText, mediaUrl, findMediaUrl];
  const specific = providerId === "dpla"
    ? [searchDpla, resolveDplaFullResolution, dplaPartnerResolution, iiifImageCandidates]
    : providerId === "internet-archive"
      ? [searchInternetArchive]
      : providerId === "commons-agency"
        ? [searchCommonsAgency, commonsAgencyForQuery, commonsAgencySearchTerm]
        : [archivalProviderAdapters[providerId]];
  return [...new Set([...specific, ...shared].filter(Boolean))].map(fn => fn.toString()).join("\n");
}
