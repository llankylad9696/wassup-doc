#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {loadEnv} from "./lib/env.mjs";
import {archivalProviderAdapters, ARCHIVAL_PROVIDER_IDS, ProviderAdapterError, fetchUsgsEarthquakeData} from "./lib/providers/archival_sources.mjs";

const root = process.cwd();
const env = {...loadEnv(root), ...process.env};
const jobs = [
  ["nara", "Hoover Dam construction", "image"],
  ["loc", "earthquake 1906 San Francisco", "image"],
  ["dpla", "Hoover Dam construction", "image"],
  ["internet-archive", "Hoover Dam construction", "video"],
  ["noaa-photo", "deep sea submersible", "image"],
  ["usgs", "earthquake 1906 San Francisco", "image"],
  ["commons-agency", "deep sea submersible", "image", "NOAA"],
  ["commons-agency", "1906 San Francisco earthquake", "image", "USGS"],
];
const output = {schemaVersion: 1, generatedAt: new Date().toISOString(), providers: {}};
for (const [provider, query, mediaType, agency] of jobs) {
  const started = Date.now();
  try {
    const result = await archivalProviderAdapters[provider](query, {limit: 5, maxMetadataRequests: 4, mediaType, env, agency});
    const classes = {};
    for (const item of result.candidates || []) classes[item.license] = (classes[item.license] || 0) + 1;
    const count = result.candidates?.length || 0;
    const key = output.providers[provider] ? `${provider}:${query}` : provider;
    const diagnostics = result.diagnostics || {rejectionReasons: {}, rejections: []};
    output.providers[key] = {
      status: count ? "pass" : "empty", query, count, usableCount: count,
      previewOnlyCount: (result.candidates || []).filter(item => item.previewOnly === true || item.finalMediaEligible === false).length,
      fullResolutionResolved: Number(diagnostics.fullResolutionResolved || (result.candidates || []).filter(item => item.fullResolutionResolved === true).length),
      returnedDocs: Number(diagnostics.returnedDocs || 0),
      totalAvailable: result.totalAvailable ?? null, rightsClasses: classes,
      rejectionReasons: diagnostics.rejectionReasons || {},
      resolutionReasons: diagnostics.resolutionReasons || {},
      diagnostics, httpErrors: diagnostics.httpErrors || [], elapsedMs: Date.now() - started,
    };
  } catch (error) {
    const typed = error instanceof ProviderAdapterError;
    const key = output.providers[provider] ? `${provider}:${query}` : provider;
    const skipped = typed && ["missing-credential", "provider-blocked-bot-challenge"].includes(error.code);
    const errorCode = typed ? error.code : "untyped-error";
    const errorDiagnostics = {rejectionReasons: {[errorCode]: 1}, rejections: [{reason: errorCode, message: String(error?.message || error).slice(0, 300)}]};
    output.providers[key] = {
      status: skipped ? "skipped" : "error", query, count: 0, usableCount: 0, previewOnlyCount: 0,
      fullResolutionResolved: 0, totalAvailable: null, rightsClasses: {}, rejectionReasons: errorDiagnostics.rejectionReasons,
      resolutionReasons: {}, diagnostics: errorDiagnostics,
      httpErrors: [{status: Number(error?.status || 0) || null, url: error?.url || null, code: errorCode}],
      errorType: errorCode, error: String(error?.message || error).replace(/([?&](?:api[_-]?key|key|token)=)[^&\s]+/gi, "$1[REDACTED]").slice(0, 300), elapsedMs: Date.now() - started,
    };
  }
}
try {
  const events = await fetchUsgsEarthquakeData({limit: 5, env, requestJson: undefined});
  output.providers.usgs.officialJson = {status: "pass", endpoint: "earthquake.usgs.gov FDSN event API", count: events.events.length, rightsClasses: {}, note: "data-only; not a media candidate"};
} catch (error) {
  const typed = error instanceof ProviderAdapterError;
  output.providers.usgs.officialJson = {status: "error", endpoint: "earthquake.usgs.gov FDSN event API", count: 0, rightsClasses: {}, errorType: typed ? error.code : "untyped-error", error: String(error?.message || error).slice(0, 300)};
}
const destination = path.join(root, ".tmp", "archival_smoke.json");
fs.mkdirSync(path.dirname(destination), {recursive: true});
fs.writeFileSync(destination, `${JSON.stringify(output, null, 2)}\n`);
console.log(JSON.stringify({file: ".tmp/archival_smoke.json", providers: Object.fromEntries(Object.keys(output.providers).map(id => [id, output.providers[id]?.status]))}));
