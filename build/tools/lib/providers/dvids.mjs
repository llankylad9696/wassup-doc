// DVIDS (Defense Visual Information Distribution Service; user approved 2026-10-23, W709): U.S. Department of War photos and
// video. Visual information produced by government staff is a U.S. Government work with no copyright
// (https://www.dvidshub.net/about/copyright); a record credited "courtesy" or to a non-government holder makes no such claim and
// enters as review-required, so the fair-use basis and its strike guard decide it downstream. Records that declare AI-generated
// imagery are refused. The API key travels only in request URLs, which the http layer redacts; the HLS and caption URLs that
// embed it are never stored.
import fs from "node:fs";
import {asUrl, redactSensitiveText, requestJson as httpRequestJson} from "../http.mjs";
import {credential} from "../env.mjs";
import {ProviderAdapterError, normalizeArchivalCandidate} from "./archival_sources.mjs";

export const DVIDS_PROVIDER_ID = "dvids";
const SEARCH_URL = "https://api.dvidshub.net/search";
const ASSET_URL = "https://api.dvidshub.net/asset";
// page * max_results above 1000 returns the last valid page again (https://api.dvidshub.net/docs/search_api).
const MAX_WINDOW = 1000;
export const DVIDS_RIGHTS_STATEMENT = "U.S. Department of War visual information produced by government staff is a U.S. Government work not subject to copyright (https://www.dvidshub.net/about/copyright)";
export const DVIDS_DISCLAIMER = "The appearance of U.S. Department of War (DoW) visual information does not imply or constitute DoW endorsement.";
const THIRD_PARTY = /\bcourtesy\b|©|\bcopyrighted\b|all rights reserved|used with permission|\bphoto by [^.;]*\b(?:inc|llc|ltd|corp)\b/i;
const AI_GENERATED = /\b(?:ai[- ]generated|generated (?:with|using|by) (?:ai|artificial intelligence)|artificial intelligence[- ]generated|created (?:with|using) (?:ai|generative ai))\b/i;

const text = value => String(value ?? "").replace(/\s+/g, " ").trim();
const reject = (diagnostics, reason, id) => { diagnostics.rejectionReasons[reason] = (diagnostics.rejectionReasons[reason] || 0) + 1; if (diagnostics.rejections.length < 50) diagnostics.rejections.push({reason, providerId: id ?? null}); };

function demandBounds() {
  const demand = JSON.parse(fs.readFileSync(new URL("../../../config/p05_demand.json", import.meta.url), "utf8"));
  const maxBytes = Number(demand?.transfer?.maxBytes), heights = Array.isArray(demand?.reviewRendition?.minHeights) ? demand.reviewRendition.minHeights.map(Number).filter(Number.isFinite) : [];
  // Fail closed: a missing cap or height ladder must stop the search, never silently reject every video.
  if (!(maxBytes > 0) || !heights.length) throw new ProviderAdapterError(DVIDS_PROVIDER_ID, "config-invalid", "p05_demand.json transfer.maxBytes and reviewRendition.minHeights are required for video renditions");
  return {maxBytes, heights};
}

/** The smallest MP4 rendition at or above the first review height that fits the transfer cap (same ladder as Internet Archive). */
export function chooseDvidsRendition(files, {maxBytes, heights}) {
  const mp4 = (Array.isArray(files) ? files : []).filter(file => /^video\/mp4$/i.test(String(file?.type || "")) && /^https:\/\//i.test(String(file?.src || "")) && Number(file.size) > 0 && Number(file.size) <= maxBytes)
    .map(file => ({...file, size: Number(file.size), height: Number(file.height) || 0, width: Number(file.width) || 0}));
  for (const height of heights) { const pick = mp4.filter(file => file.height >= height).sort((a, b) => a.size - b.size)[0]; if (pick) return pick; }
  return mp4.sort((a, b) => b.height - a.height || a.size - b.size)[0] || null;
}

/** Rights evidence for one asset record: federal work unless the record credits a third party. */
export function dvidsRights(asset) {
  const credits = (Array.isArray(asset?.credit) ? asset.credit : []).map(row => text(row?.name)).filter(Boolean);
  const evidence = [asset?.description, ...credits].map(text).join(" ");
  return THIRD_PARTY.test(evidence)
    ? {rawRights: "DVIDS record credits a third-party source; rights stay with that source (review required)", federal: false}
    : {rawRights: DVIDS_RIGHTS_STATEMENT, federal: true};
}

async function getJson(url, request) {
  let body;
  try { body = await request(url, {headers: {accept: "application/json"}}, 20000); }
  catch (error) {
    const status = Number(error?.status || 0);
    const code = status === 401 || status === 403 ? "provider-auth-failed" : status === 429 ? "rate-limited" : status >= 500 ? "provider-transient-failure" : "provider-request-failed";
    throw new ProviderAdapterError(DVIDS_PROVIDER_ID, code, redactSensitiveText(String(error?.message || error)), {status, retryAfterMs: error?.retryAfterMs || 0});
  }
  if (body && typeof body === "object" && body.errors) throw new ProviderAdapterError(DVIDS_PROVIDER_ID, "provider-request-failed", `DVIDS API error: ${redactSensitiveText(JSON.stringify(body.errors)).slice(0, 300)}`);
  return body;
}

export async function searchDvids(query, {limit = 10, mediaType = "image", env = {}, nativeQuery = null, requestJson: request = httpRequestJson, page = 1, qualificationProbe = false} = {}) {
  const key = credential(env, "DVIDS_KEY");
  if (!key) throw new ProviderAdapterError(DVIDS_PROVIDER_ID, "missing-credential", "DVIDS_KEY is missing", {credential: "DVIDS_KEY"});
  if (!["image", "video"].includes(mediaType)) return {candidates: [], totalAvailable: 0, next: null, responseShape: `DVIDS has no ${mediaType} search route`};
  const bounds = mediaType === "video" ? demandBounds() : null;
  const wanted = Math.max(1, Math.min(Number(limit) || 10, qualificationProbe ? 1 : 25));
  const count = qualificationProbe ? 1 : Math.min(50, Math.max(wanted * 2, 10));
  const pageNumber = Math.max(1, Number(page) || 1);
  const era = nativeQuery?.era;
  const search = await getJson(asUrl(SEARCH_URL, {
    q: nativeQuery?.params?.q || text(query), "type[]": mediaType, max_results: count, page: pageNumber, sort: "score",
    ...(era?.from ? {from_date: `${era.from}-01-01T00:00:00Z`} : {}), ...(era?.to ? {to_date: `${era.to}-12-31T23:59:59Z`} : {}), api_key: key,
  }), request);
  const totalAvailable = Number(search?.page_info?.total_results || 0);
  const diagnostics = {rejectionReasons: {}, rejections: [], returnedDocs: 0};
  const output = [];
  for (const row of Array.isArray(search?.results) ? search.results : []) {
    if (output.length >= wanted) break;
    diagnostics.returnedDocs++;
    const id = text(row?.id);
    if (!/^(?:image|video):\d+$/.test(id) || row.type !== mediaType) { reject(diagnostics, "media-type-mismatch", id); continue; }
    const asset = (await getJson(asUrl(ASSET_URL, {id, api_key: key}), request))?.results;
    if (!asset || asset.id !== id) { reject(diagnostics, "asset-missing", id); continue; }
    if (AI_GENERATED.test(`${asset.title || ""} ${asset.description || ""} ${asset.keywords || ""}`)) { reject(diagnostics, "ai-generated-imagery", id); continue; }
    const recordUrl = /^https:\/\/www\.dvidshub\.net\//.test(String(asset.url || row.url || "")) ? asset.url || row.url : null;
    if (!recordUrl) { reject(diagnostics, "no-record-url", id); continue; }
    let direct, width, height, duration = null, previewFrames = [];
    if (mediaType === "video") {
      const rendition = chooseDvidsRendition(asset.files, bounds);
      if (!rendition) { reject(diagnostics, "no-rendition-under-cap", id); continue; }
      direct = rendition; width = rendition.width || null; height = rendition.height || null; duration = Number(asset.duration) > 0 ? Number(asset.duration) : null;
      if (/^https:\/\//i.test(String(asset.image || ""))) previewFrames = [asset.image];
    } else {
      if (!/^https:\/\//i.test(String(asset.image || ""))) { reject(diagnostics, "no-media-file", id); continue; }
      direct = {src: asset.image, type: "image/jpeg"}; width = Number(asset.dimensions?.width) || Number(row.width) || null; height = Number(asset.dimensions?.height) || Number(row.height) || null;
    }
    const rights = dvidsRights(asset);
    const creator = (Array.isArray(asset.credit) ? asset.credit : []).map(row => text(row?.name)).filter(Boolean).join(", ");
    const unit = text(asset.unit_name);
    try {
      output.push(normalizeArchivalCandidate(DVIDS_PROVIDER_ID, query, {
        providerId: id, title: text(asset.title) || text(row.title), description: text(asset.description), mediaType,
        previewUrl: /^https:\/\//i.test(String(row.thumbnail || "")) ? row.thumbnail : direct.src, thumbnailUrl: /^https:\/\//i.test(String(row.thumbnail || "")) ? row.thumbnail : null,
        downloadUrl: direct.src, recordUrl, creator, originatingAgency: unit, date: text(asset.date || row.date),
        width, height, duration, sizeBytes: Number(direct.size) || null, bytes: Number(direct.size) || null, format: mediaType === "video" ? "MP4" : "JPEG", mimeType: direct.type,
        technicalEvidence: {width, height, bytes: Number(direct.size) || null, durationMs: duration === null ? null : duration * 1000, mimeType: direct.type},
        rawRights: rights.rawRights,
        ...(mediaType === "video" ? {providerMetadata: {previewFrames, virin: text(asset.virin), branch: text(asset.branch)}} : {providerMetadata: {virin: text(asset.virin), branch: text(asset.branch)}}),
        attribution: [creator, unit, "DVIDS", recordUrl, DVIDS_DISCLAIMER].filter(Boolean).join("; "),
      }));
    } catch (error) {
      if (error instanceof ProviderAdapterError && ["rights-not-usable", "candidate-malformed"].includes(error.code)) { reject(diagnostics, error.code, id); continue; }
      throw error;
    }
  }
  const next = !qualificationProbe && pageNumber * count < Math.min(totalAvailable, MAX_WINDOW) ? pageNumber + 1 : null;
  return {candidates: output, totalAvailable: totalAvailable || output.length, next, diagnostics, responseShape: "search results[] + page_info.total_results (sort=score); per-item /asset for image URL or files[] MP4 renditions"};
}
