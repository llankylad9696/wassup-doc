/**
 * Small, anonymous Openverse audio adapter.  Search is metadata-only: callers
 * materialize a reviewed URL just-in-time and must retain the returned hash and
 * recipe, never this module's response body or media bytes.
 */
const OPENVERSE = "https://api.openverse.org/v1/audio/";
const ALLOWED = new Set(["cc0", "pdm"]);
const text = value => String(value ?? "").trim();

export class OpenverseAudioError extends Error {
  constructor(message, code = "openverse-audio-invalid") { super(message); this.name = "OpenverseAudioError"; this.code = code; }
}

function licenseOf(row) {
  const value = text(row?.license).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (value === "publicdomain" || value === "pdm") return "pdm";
  if (value === "cc0") return "cc0";
  return value;
}

function candidate(row, query) {
  const license = licenseOf(row);
  const url = text(row?.url || row?.original_url);
  if (!url || !/^https?:\/\//i.test(url) || !ALLOWED.has(license)) return null;
  return {
    provider: "openverse",
    providerId: text(row?.id),
    title: text(row?.title),
    query,
    mediaType: "audio",
    license,
    licenseVersion: text(row?.license_version) || null,
    creator: text(row?.creator) || null,
    downloadUrl: url,
    previewUrl: text(row?.thumbnail || row?.preview_url) || url,
    recordUrl: text(row?.foreign_landing_url || row?.detail_url) || null,
    durationSec: Number.isFinite(Number(row?.duration)) ? Number(row.duration) : null,
    attribution: text(row?.attribution) || null,
    sourceRecipe: { provider: "openverse", query, providerId: text(row?.id), url, license },
  };
}

/** Search Openverse's public audio endpoint. Inject fetch for offline tests. */
export async function searchOpenverseAudio(query, {
  limit = 10,
  fetchImpl = globalThis.fetch,
  endpoint = OPENVERSE,
  signal,
  licenses = ["cc0", "pdm"],
} = {}) {
  const q = text(query);
  if (!q) throw new OpenverseAudioError("query is required", "openverse-audio-query");
  if (typeof fetchImpl !== "function") throw new OpenverseAudioError("fetch implementation is unavailable", "openverse-audio-transport");
  const url = new URL(endpoint);
  url.searchParams.set("q", q);
  url.searchParams.set("page_size", String(Math.max(1, Math.min(20, Number(limit) || 10))));
  url.searchParams.set("license", licenses.filter(value => ALLOWED.has(String(value).toLowerCase())).join(",") || "cc0,pdm");
  let response;
  try { response = await fetchImpl(url, { headers: { accept: "application/json" }, signal }); }
  catch (error) { throw new OpenverseAudioError(`request failed: ${error.message}`, "openverse-audio-transport"); }
  if (!response?.ok) throw new OpenverseAudioError(`HTTP ${response?.status || "unknown"}`, "openverse-audio-http");
  let body;
  try { body = await response.json(); } catch (error) { throw new OpenverseAudioError(`invalid JSON: ${error.message}`, "openverse-audio-shape"); }
  if (!Array.isArray(body?.results)) throw new OpenverseAudioError("response is missing results[]", "openverse-audio-shape");
  const results = body.results.map(row => candidate(row, q)).filter(Boolean);
  return { provider: "openverse", query: q, results, resultCount: Number(body.result_count) || results.length, next: body.next || null, responseShape: "results[] + result_count + next" };
}

export function admissibleOpenverseAudio(row, { allowCcBy = false } = {}) {
  const license = licenseOf(row);
  return ALLOWED.has(license) || (allowCcBy && license === "ccby");
}

export { OPENVERSE as OPENVERSE_AUDIO_ENDPOINT };
