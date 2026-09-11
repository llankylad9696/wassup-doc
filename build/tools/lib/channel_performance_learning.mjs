import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertValid} from "./schema_check.mjs";
import {PROFILE_PACK_RECEIPT, validateProfilePackReceipt} from "./profile_pack.mjs";

export const CHANNEL_PERFORMANCE_LEDGER = "production/analytics/channel_performance_ledger.json";
export const CHANNEL_PERFORMANCE_REDUCTION = "build/analytics/channel_performance_reduction.json";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const canonicalJson = value => `${JSON.stringify(stable(value), null, 2)}\n`;
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, canonicalJson(value));
  fs.renameSync(tmp, file);
}

function activeChannel(root) {
  const checked = validateProfilePackReceipt(root);
  if (!checked.ok) throw new Error(`channel performance requires a valid ProfilePack receipt: ${checked.errors.join("; ")}`);
  return checked.receipt;
}

function sourceFile(root, relative) {
  const value = String(relative || "").replaceAll("\\", "/");
  if (!value || path.isAbsolute(value) || value.split("/").includes("..")) throw new Error("performance source path must be workspace-relative and traversal-free");
  const absoluteRoot = path.resolve(root), file = path.resolve(root, ...value.split("/"));
  if (file === absoluteRoot || !file.startsWith(`${absoluteRoot}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("performance source evidence file is missing or outside the workspace");
  return file;
}

const YOUTUBE_UC_RE = /^UC[A-Za-z0-9_-]{22}$/;
const headerKey = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

function parseCsv(text) {
  const rows = [], row = [];
  let cell = "", quoted = false;
  const input = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(cell); cell = ""; continue; }
    if (ch === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row.splice(0)); cell = ""; continue; }
    cell += ch;
  }
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, "")); rows.push(row); }
  return rows.filter(fields => fields.some(value => String(value).trim() !== ""));
}

function numeric(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = String(value ?? "").trim().replace(/,/g, "").replace(/%$/, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function percentFraction(value) {
  const parsed = numeric(value);
  if (parsed == null) return null;
  return /%\s*$/.test(String(value ?? "").trim()) || parsed > 1 ? parsed / 100 : parsed;
}

function durationSeconds(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const parts = text.split(":").map(Number);
  if ((parts.length === 2 || parts.length === 3) && parts.every(Number.isFinite)) {
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  }
  return null;
}

const METRIC_ALIASES = {
  impressions: ["impressions", "videothumbnailimpressions"],
  views: ["views"],
  browseCtr: ["browsectr", "impressionsclickthroughrate", "impressionsclickthroughratepercent", "videothumbnailimpressionsctr"],
  averageViewDurationSec: ["averageviewduration", "averageviewdurationsec", "averageviewdurationseconds"],
  averagePercentageViewed: ["averagepercentageviewed", "averagepercentageviewedpercent"],
  retention30s: ["retention30s", "retention30seconds"],
  retention60s: ["retention60s", "retention60seconds"],
};

function metricValue(metric, value) {
  if (["browseCtr", "averagePercentageViewed", "retention30s", "retention60s"].includes(metric)) return percentFraction(value);
  if (metric === "averageViewDurationSec") return durationSeconds(value);
  return numeric(value);
}

function rowClaims(headers, row) {
  const keyed = headers.map(headerKey), claims = {};
  for (const [metric, aliases] of Object.entries(METRIC_ALIASES)) {
    const index = keyed.findIndex(key => aliases.includes(key));
    if (index < 0) continue;
    const value = metricValue(metric, row[index]);
    if (value != null) claims[metric] = value;
  }
  return claims;
}

function measurementDate(headers, row) {
  const keyed = headers.map(headerKey);
  const index = keyed.findIndex(key => ["date", "day"].includes(key));
  if (index < 0) return null;
  const value = String(row?.[index] ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00.000Z`))) throw new Error("raw YouTube metric provenance has an invalid date/day measurement dimension");
  return value;
}

function tabularClaims(headers, rows, videoId) {
  const keyed = headers.map(headerKey);
  const videoIndex = keyed.findIndex(key => ["video", "videoid", "content"].includes(key));
  if (videoIndex < 0) throw new Error("raw YouTube metric provenance must include a video/video_id dimension");
  const row = rows.find(fields => String(fields?.[videoIndex] ?? "").trim() === String(videoId));
  if (!row) throw new Error(`raw YouTube metric provenance has no row for video ${videoId}`);
  return {claims: rowClaims(headers, row), measurementDate: measurementDate(headers, row)};
}

function analyticsApiClaims(bytes, videoId) {
  let doc;
  try { doc = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new Error("youtube-analytics-api-response provenance must be JSON"); }
  if (doc?.kind !== "youtubeAnalytics#resultTable" || !Array.isArray(doc?.columnHeaders) || !Array.isArray(doc?.rows)) throw new Error("youtube-analytics-api-response provenance has the wrong first-party result-table shape");
  const headers = doc.columnHeaders.map(header => String(header?.name || ""));
  return tabularClaims(headers, doc.rows, videoId);
}

function csvClaims(bytes, videoId, label) {
  const rows = parseCsv(bytes.toString("utf8"));
  if (rows.length < 2) throw new Error(`${label} provenance must contain a header and at least one data row`);
  return tabularClaims(rows[0], rows.slice(1), videoId);
}

function videoApiIdentity(bytes, videoId, platformChannelId, publishedAt) {
  let doc;
  try { doc = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new Error("youtube-data-api-video-response provenance must be JSON"); }
  if (doc?.kind !== "youtube#videoListResponse" || !Array.isArray(doc?.items)) throw new Error("youtube-data-api-video-response provenance has the wrong first-party video-list response shape");
  const matches = doc.items.filter(item => String(item?.id || "") === String(videoId));
  if (matches.length !== 1) throw new Error(`first-party YouTube video provenance must contain exactly one item for video ${videoId}`);
  const item = matches[0], snippet = item?.snippet || {};
  if (String(item?.kind || "") !== "youtube#video") throw new Error("first-party YouTube video provenance has the wrong video resource shape");
  if (String(snippet.channelId || "") !== String(platformChannelId || "")) throw new Error("first-party YouTube video channel does not match the OAuth-owned UC channel");
  const firstPartyPublishedAt = Date.parse(String(snippet.publishedAt || "")), submittedPublishedAt = Date.parse(String(publishedAt || ""));
  if (!Number.isFinite(firstPartyPublishedAt) || !Number.isFinite(submittedPublishedAt) || firstPartyPublishedAt !== submittedPublishedAt) throw new Error("performance publishedAt does not match retained first-party YouTube video metadata");
  return {channelId: String(snippet.channelId), publishedAt: String(snippet.publishedAt)};
}

function studioClaims(bytes, videoId) {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error("youtube-studio-export provenance is empty");
  if (text.startsWith("{") || text.startsWith("[")) {
    let doc;
    try { doc = JSON.parse(text); } catch { throw new Error("youtube-studio-export JSON provenance is malformed"); }
    const rows = Array.isArray(doc) ? doc : Array.isArray(doc?.rows) ? doc.rows : [];
    if (!rows.length || !rows.every(row => row && typeof row === "object" && !Array.isArray(row))) throw new Error("youtube-studio-export JSON provenance must contain object rows");
    const row = rows.find(item => String(item.videoId ?? item.video ?? item.Video ?? item.content ?? item.Content ?? "").trim() === String(videoId));
    if (!row) throw new Error(`youtube-studio-export provenance has no row for video ${videoId}`);
    const headers = Object.keys(row), values = headers.map(key => row[key]);
    return {claims: rowClaims(headers, values), measurementDate: measurementDate(headers, values)};
  }
  return csvClaims(bytes, videoId, "youtube-studio-export");
}

function rawClaims(kind, bytes, videoId) {
  if (kind === "youtube-analytics-api-response") return analyticsApiClaims(bytes, videoId);
  if (kind === "youtube-reporting-api-export") return csvClaims(bytes, videoId, "youtube-reporting-api-export");
  if (kind === "youtube-studio-export") return studioClaims(bytes, videoId);
  throw new Error(`unsupported raw YouTube provenance kind: ${kind}`);
}

function validateOwnedChannel(root, ownership, platformChannelId, channelName) {
  if (!YOUTUBE_UC_RE.test(String(platformChannelId || ""))) throw new Error("performance platformChannelId must be an owned YouTube UC channel ID");
  if (ownership?.kind !== "youtube-data-api-owned-channel-response" || ownership?.request?.mine !== true) throw new Error("performance ownership provenance must come from an authenticated YouTube Data API channels.list mine=true capture");
  const file = sourceFile(root, ownership.path), bytes = fs.readFileSync(file), actual = sha(bytes);
  if (actual !== String(ownership.sha256 || "").toLowerCase()) throw new Error("YouTube owned-channel provenance hash mismatch");
  let doc;
  try { doc = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new Error("YouTube owned-channel provenance must be the retained JSON response bytes"); }
  if (doc?.kind !== "youtube#channelListResponse" || !Array.isArray(doc?.items)) throw new Error("YouTube owned-channel provenance has the wrong first-party channel-list response shape");
  const owned = doc.items.find(item => String(item?.id || "") === platformChannelId);
  if (!owned) throw new Error("performance platformChannelId is not present in the retained OAuth-owned channel response");
  const expectedTitle = String(channelName || "").trim(), ownedTitle = String(owned?.snippet?.title || "").trim();
  if (!expectedTitle || ownedTitle !== expectedTitle) throw new Error("performance OAuth-owned channel title does not match the active ProfilePack channel name");
  return {file, sha256: actual};
}

function sameMetric(metric, observed, raw) {
  if (raw == null || !Number.isFinite(Number(raw))) return false;
  if (["impressions", "views"].includes(metric)) return Number(observed) === Number(raw);
  return Math.abs(Number(observed) - Number(raw)) <= 1e-9;
}

function validateObservation(root, observation, receipt) {
  const schema = readJson(path.join(root, "build/schemas/channel_performance_observation.schema.json"));
  assertValid(observation, schema, "channel performance observation");
  if (observation.channelId !== receipt.channelId) throw new Error("performance observation channelId does not match the active ProfilePack channel");
  const publishedAt = Date.parse(observation.publishedAt), observedAt = Date.parse(observation.observedAt);
  if (!Number.isFinite(publishedAt) || !Number.isFinite(observedAt) || observedAt < publishedAt) throw new Error("performance observation timestamps are invalid or observedAt predates publishedAt");
  const keys = Object.keys(observation.metrics || {});
  if (!keys.length) throw new Error("performance observation must contain at least one measured metric");
  if (observation.metrics.browseCtr != null && observation.metrics.impressions == null) throw new Error("browseCtr requires measured impressions");
  if (["averageViewDurationSec", "averagePercentageViewed", "retention30s", "retention60s"].some(key => observation.metrics[key] != null) && observation.metrics.views == null) throw new Error("view-duration/retention metrics require measured views");

  const ownership = validateOwnedChannel(root, observation.source.ownership, observation.platformChannelId, receipt.channelName);
  const normalizedFile = sourceFile(root, observation.source.path), normalizedBytes = fs.readFileSync(normalizedFile), normalizedSha = sha(normalizedBytes);
  if (normalizedSha !== String(observation.source.sha256).toLowerCase()) throw new Error("performance normalization manifest hash mismatch; fabricated or stale metrics are inadmissible");
  const provenancePaths = new Set([String(observation.source.path).replaceAll("\\", "/"), String(observation.source.ownership.path).replaceAll("\\", "/")]);
  const rawMetricValues = new Map();
  const rawFiles = [];
  let videoIdentityCount = 0;
  for (const provenance of observation.source.raw || []) {
    const relative = String(provenance.path || "").replaceAll("\\", "/");
    if (provenancePaths.has(relative)) throw new Error("performance raw provenance paths must be distinct from the normalization/ownership evidence and from each other");
    provenancePaths.add(relative);
    const file = sourceFile(root, relative), bytes = fs.readFileSync(file), actual = sha(bytes);
    if (actual !== String(provenance.sha256 || "").toLowerCase()) throw new Error(`performance raw provenance hash mismatch: ${relative}`);
    let evidence;
    if (provenance.kind === "youtube-data-api-video-response") {
      videoApiIdentity(bytes, observation.videoId, observation.platformChannelId, observation.publishedAt);
      videoIdentityCount++;
      evidence = {claims: {}, measurementDate: null};
    } else evidence = rawClaims(provenance.kind, bytes, observation.videoId);
    for (const [metric, value] of Object.entries(evidence.claims)) {
      if (!rawMetricValues.has(metric)) rawMetricValues.set(metric, []);
      rawMetricValues.get(metric).push({value, measurementDate: evidence.measurementDate});
    }
    rawFiles.push({file, path: relative, sha256: actual, kind: provenance.kind});
  }
  if (videoIdentityCount !== 1) throw new Error("performance observation requires exactly one retained first-party YouTube Data API video response");
  if (observation.source.kind === "youtube-studio-export" && !(observation.source.raw || []).some(row => row.kind === "youtube-studio-export")) throw new Error("youtube-studio-export normalization requires retained raw Studio export bytes");
  if (observation.source.kind === "youtube-analytics-export" && !(observation.source.raw || []).some(row => ["youtube-analytics-api-response", "youtube-reporting-api-export"].includes(row.kind))) throw new Error("youtube-analytics-export normalization requires retained raw Analytics/Reporting API bytes");
  const submittedObservedDate = String(observation.observedAt || "").slice(0, 10);
  let commonMeasurementDates = null;
  for (const [metric, value] of Object.entries(observation.metrics || {})) {
    const candidates = rawMetricValues.get(metric) || [];
    const matchingDates = new Set(candidates.filter(candidate => candidate.measurementDate && sameMetric(metric, value, candidate.value)).map(candidate => candidate.measurementDate));
    if (!matchingDates.size) throw new Error(`performance metric ${metric} is not derivable from retained raw first-party YouTube provenance with a date/day measurement dimension`);
    commonMeasurementDates = commonMeasurementDates == null ? matchingDates : new Set([...commonMeasurementDates].filter(date => matchingDates.has(date)));
  }
  if (!commonMeasurementDates?.size) throw new Error("performance submitted metrics do not share one retained first-party YouTube measurement date");
  if (!commonMeasurementDates.has(submittedObservedDate)) throw new Error("performance observedAt does not match the retained first-party YouTube measurement date");
  const boundMeasurementDate = submittedObservedDate;

  let sourceDoc;
  try { sourceDoc = JSON.parse(normalizedBytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new Error("performance source evidence must be a normalized JSON manifest bound to raw first-party provenance"); }
  const expectedSource = stable({
    schemaVersion: 1,
    kind: "youtube-performance-normalization",
    channelId: observation.channelId,
    platformChannelId: observation.platformChannelId,
    videoId: observation.videoId,
    publishedAt: observation.publishedAt,
    observedAt: observation.observedAt,
    metrics: observation.metrics,
    provenance: {ownership: observation.source.ownership, raw: observation.source.raw},
  });
  if (JSON.stringify(stable(sourceDoc)) !== JSON.stringify(expectedSource)) throw new Error("performance observation metrics/identity/provenance do not match the hash-bound normalization manifest");
  return {file: normalizedFile, sourceSha256: normalizedSha, ownership, rawFiles, measurementDate: boundMeasurementDate};
}

export function ingestChannelPerformance({root = process.cwd(), observation, now = () => new Date().toISOString()} = {}) {
  const receipt = activeChannel(root);
  const ingestedAt = String(now());
  const ingestedMs = Date.parse(ingestedAt), observedMs = Date.parse(String(observation?.observedAt || ""));
  if (!Number.isFinite(ingestedMs)) throw new Error("performance ingestion clock is invalid");
  if (Number.isFinite(observedMs) && observedMs > ingestedMs) throw new Error("performance observedAt is in the future relative to the ingestion clock");
  const validated = validateObservation(root, observation, receipt);
  const ledgerFile = path.join(root, ...CHANNEL_PERFORMANCE_LEDGER.split("/"));
  const ledger = fs.existsSync(ledgerFile) ? readJson(ledgerFile) : {
    schemaVersion: 1,
    kind: "channel-performance-ledger",
    truthBoundary: "Observed analytics only. The ledger cannot fabricate metrics or mutate production/creative state.",
    channelId: receipt.channelId,
    profilePackSha256: receipt.packSha256,
    observations: [],
  };
  if (ledger.channelId !== receipt.channelId || ledger.profilePackSha256 !== receipt.packSha256) throw new Error("performance ledger belongs to a different channel/ProfilePack; cross-channel mixing is forbidden");
  const canonical = stable(observation);
  const observationSha256 = sha(JSON.stringify(canonical));
  const observationId = sha(JSON.stringify({channelId: observation.channelId, videoId: observation.videoId, observedAt: observation.observedAt, sourceSha256: observation.source.sha256}));
  const existing = ledger.observations.find(row => row.observationId === observationId);
  if (existing) {
    if (existing.observationSha256 !== observationSha256) throw new Error("performance observation identity already exists with different metrics");
    if (existing.measurementDate !== validated.measurementDate) throw new Error("performance observation identity already exists without the current first-party measurement-date binding");
    return {inserted: false, observationId, ledger};
  }
  ledger.observations.push({observationId, observationSha256, measurementDate: validated.measurementDate, ...canonical});
  ledger.observations.sort((a, b) => a.videoId.localeCompare(b.videoId) || Date.parse(a.observedAt) - Date.parse(b.observedAt) || a.observationId.localeCompare(b.observationId));
  atomicJson(ledgerFile, ledger);
  return {inserted: true, observationId, ledger};
}

export function validateChannelPerformanceEvidence({root = process.cwd(), channelId = null} = {}) {
  const receipt = activeChannel(root), expectedChannel = channelId || receipt.channelId;
  if (expectedChannel !== receipt.channelId) throw new Error("performance evidence validator requested a channel other than the active ProfilePack channel");
  const ledgerFile = path.join(root, ...CHANNEL_PERFORMANCE_LEDGER.split("/"));
  if (!fs.existsSync(ledgerFile) || !fs.statSync(ledgerFile).isFile()) return {ok: false, failures: ["channel performance ledger is missing"], ledger: null, observations: []};
  const ledger = readJson(ledgerFile), failures = [], observations = [];
  if (ledger.schemaVersion !== 1 || ledger.kind !== "channel-performance-ledger") failures.push("channel performance ledger has the wrong contract");
  if (ledger.channelId !== receipt.channelId || ledger.profilePackSha256 !== receipt.packSha256) failures.push("channel performance ledger channel/ProfilePack binding does not match the active channel");
  const seen = new Set();
  for (const row of ledger.observations || []) {
    const {observationId, observationSha256, measurementDate, ...observation} = row;
    let validated;
    try { validated = validateObservation(root, observation, receipt); }
    catch (error) { failures.push(`${observation.videoId || "unknown-video"}: ${error.message}`); continue; }
    if (measurementDate !== validated.measurementDate) failures.push(`${observation.videoId}: ledger measurement date does not match retained first-party metric provenance`);
    const canonical = stable(observation);
    const expectedSha = sha(JSON.stringify(canonical));
    const expectedId = sha(JSON.stringify({channelId: observation.channelId, videoId: observation.videoId, observedAt: observation.observedAt, sourceSha256: observation.source.sha256}));
    if (observationSha256 !== expectedSha) failures.push(`${observation.videoId}: ledger observation hash does not match its typed fields`);
    if (observationId !== expectedId) failures.push(`${observation.videoId}: ledger observation identity does not match its typed fields/source`);
    if (seen.has(observationId)) failures.push(`${observation.videoId}: duplicate performance observation identity`);
    seen.add(observationId);
    observations.push({observationId, observationSha256, measurementDate, ...observation});
  }
  return {ok: failures.length === 0, failures, ledger, ledgerSha256: sha(fs.readFileSync(ledgerFile)), observations};
}

function latestPerVideo(observations) {
  const latest = new Map();
  for (const row of observations || []) {
    const prior = latest.get(row.videoId);
    if (!prior || Date.parse(row.observedAt) > Date.parse(prior.observedAt)) latest.set(row.videoId, row);
  }
  return [...latest.values()].sort((a, b) => a.videoId.localeCompare(b.videoId));
}

function weighted(rows, metric, weight) {
  const usable = rows.filter(row => Number.isFinite(Number(row.metrics?.[metric])) && Number(row.metrics?.[weight]) > 0);
  const denominator = usable.reduce((sum, row) => sum + Number(row.metrics[weight]), 0);
  return denominator ? {
    value: usable.reduce((sum, row) => sum + Number(row.metrics[metric]) * Number(row.metrics[weight]), 0) / denominator,
    videos: usable.length,
    denominator,
  } : {value: null, videos: 0, denominator: 0};
}

function maturity(row) {
  const measurementMs = Date.parse(`${String(row.measurementDate || "")}T00:00:00.000Z`);
  const ageMs = measurementMs - Date.parse(row.publishedAt);
  return Number(row.metrics?.impressions || 0) >= 10000 || (Number.isFinite(measurementMs) && ageMs >= 7 * 24 * 60 * 60 * 1000);
}

function classify(value, {target, alert}) {
  if (value == null) return "UNKNOWN";
  if (value < alert) return "LOW";
  if (value >= target) return "TARGET_OR_BETTER";
  return "WATCH";
}

export function reduceChannelPerformance({root = process.cwd(), channelId = null, write = true} = {}) {
  const receipt = activeChannel(root), expectedChannel = channelId || receipt.channelId;
  if (expectedChannel !== receipt.channelId) throw new Error("performance reducer requested a channel other than the active ProfilePack channel");
  const ledgerFile = path.join(root, ...CHANNEL_PERFORMANCE_LEDGER.split("/"));
  const ledger = fs.existsSync(ledgerFile) ? readJson(ledgerFile) : null;
  if (!ledger) return {schemaVersion: 1, kind: "channel-performance-reduction", channelId: expectedChannel, status: "NO_EVIDENCE", sample: {videos: 0, matureVideos: 0}, signals: {}, recommendations: []};
  if (ledger.channelId !== expectedChannel || ledger.profilePackSha256 !== receipt.packSha256) throw new Error("performance ledger channel/ProfilePack binding does not match the active channel");
  const rows = latestPerVideo(ledger.observations), mature = rows.filter(maturity);
  const ctr = weighted(mature, "browseCtr", "impressions");
  const avd = weighted(mature, "averageViewDurationSec", "views");
  const apv = weighted(mature, "averagePercentageViewed", "views");
  const r30 = weighted(mature, "retention30s", "views");
  const r60 = weighted(mature, "retention60s", "views");
  const enoughPattern = mature.length >= 3;
  const signals = {
    browseCtr: {...ctr, status: enoughPattern && ctr.videos >= 3 ? classify(ctr.value, {target: 0.055, alert: 0.045}) : "INSUFFICIENT_SAMPLE"},
    averageViewDurationSec: {...avd, status: enoughPattern && avd.videos >= 3 ? "MEASURED" : "INSUFFICIENT_SAMPLE", note: "Duration is reported as evidence but has no universal target because runtime/format determine the appropriate level."},
    averagePercentageViewed: {...apv, status: enoughPattern && apv.videos >= 3 ? classify(apv.value, {target: 0.42, alert: 0.32}) : "INSUFFICIENT_SAMPLE"},
    retention30s: {...r30, status: enoughPattern && r30.videos >= 3 ? classify(r30.value, {target: 0.72, alert: 0.62}) : "INSUFFICIENT_SAMPLE"},
    retention60s: {...r60, status: enoughPattern && r60.videos >= 3 ? classify(r60.value, {target: 0.62, alert: 0.52}) : "INSUFFICIENT_SAMPLE"},
  };
  const recommendations = [];
  if (signals.browseCtr.status === "LOW") recommendations.push({area: "packaging", action: "review title/thumbnail promise before changing body pacing", basis: "browse-ctr-below-alert-across-mature-sample"});
  if (signals.retention30s.status === "LOW") recommendations.push({area: "hook", action: "rewrite opening promise and remove setup", basis: "30s-retention-below-alert-across-mature-sample"});
  if (signals.retention60s.status === "LOW") recommendations.push({area: "early-payoff", action: "move first substantive payoff earlier and shorten authority setup", basis: "60s-retention-below-alert-across-mature-sample"});
  if (signals.averagePercentageViewed.status === "LOW") recommendations.push({area: "body-retention", action: "inspect transitions, repetition and unsupported detours", basis: "average-percentage-viewed-below-alert-across-mature-sample"});
  const result = {
    schemaVersion: 1,
    kind: "channel-performance-reduction",
    truthBoundary: "Evidence-derived advisory only. No profile, storyboard, source, gate or production state is mutated by this reducer.",
    channelId: expectedChannel,
    profilePackSha256: receipt.packSha256,
    ledgerSha256: sha(fs.readFileSync(ledgerFile)),
    status: enoughPattern ? "MEASURED_SAMPLE" : "INSUFFICIENT_SAMPLE",
    sample: {videos: rows.length, matureVideos: mature.length, maturityRule: "per-video impressions>=10000 OR retained first-party measurement day>=7d after first-party publication; pattern decisions require >=3 mature videos"},
    signals,
    recommendations,
  };
  if (write) atomicJson(path.join(root, ...CHANNEL_PERFORMANCE_REDUCTION.split("/")), result);
  return result;
}

export function channelPerformanceDecisionContext({root = process.cwd(), channelId = null} = {}) {
  const reduction = reduceChannelPerformance({root, channelId, write: false});
  const reductionSha256 = sha(JSON.stringify(stable(reduction)));
  return {
    schemaVersion: 1,
    kind: "future-creative-decision-performance-context",
    channelId: reduction.channelId,
    status: reduction.status,
    advisoryOnly: true,
    mayMutateCreativeContract: false,
    mayCrossChannel: false,
    sourceLedgerSha256: reduction.ledgerSha256 || null,
    reductionSha256,
    sample: reduction.sample,
    signals: reduction.signals,
    recommendations: reduction.recommendations,
    activationBoundary: "POST_V1_MEASURED_CANARY_GATED",
  };
}
