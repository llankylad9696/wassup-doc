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
  const file = sourceFile(root, observation.source.path);
  const bytes = fs.readFileSync(file), actual = sha(bytes);
  if (actual !== String(observation.source.sha256).toLowerCase()) throw new Error("performance source evidence hash mismatch; fabricated or stale metrics are inadmissible");
  let sourceDoc;
  try { sourceDoc = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch { throw new Error("performance source evidence must be a normalized JSON export so measured values can be verified, not caller-asserted"); }
  const expectedSource = stable({
    channelId: observation.channelId,
    videoId: observation.videoId,
    publishedAt: observation.publishedAt,
    observedAt: observation.observedAt,
    metrics: observation.metrics,
  });
  if (JSON.stringify(stable(sourceDoc)) !== JSON.stringify(expectedSource)) throw new Error("performance observation metrics/identity do not match the hash-bound source export");
  return {file, sourceSha256: actual};
}

export function ingestChannelPerformance({root = process.cwd(), observation} = {}) {
  const receipt = activeChannel(root);
  validateObservation(root, observation, receipt);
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
    return {inserted: false, observationId, ledger};
  }
  ledger.observations.push({observationId, observationSha256, ...canonical});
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
    const {observationId, observationSha256, ...observation} = row;
    try { validateObservation(root, observation, receipt); }
    catch (error) { failures.push(`${observation.videoId || "unknown-video"}: ${error.message}`); continue; }
    const canonical = stable(observation);
    const expectedSha = sha(JSON.stringify(canonical));
    const expectedId = sha(JSON.stringify({channelId: observation.channelId, videoId: observation.videoId, observedAt: observation.observedAt, sourceSha256: observation.source.sha256}));
    if (observationSha256 !== expectedSha) failures.push(`${observation.videoId}: ledger observation hash does not match its typed fields`);
    if (observationId !== expectedId) failures.push(`${observation.videoId}: ledger observation identity does not match its typed fields/source`);
    if (seen.has(observationId)) failures.push(`${observation.videoId}: duplicate performance observation identity`);
    seen.add(observationId);
    observations.push({observationId, observationSha256, ...observation});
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
  const ageMs = Date.parse(row.observedAt) - Date.parse(row.publishedAt);
  return Number(row.metrics?.impressions || 0) >= 10000 || ageMs >= 7 * 24 * 60 * 60 * 1000;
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
    sample: {videos: rows.length, matureVideos: mature.length, maturityRule: "per-video impressions>=10000 OR observation age>=7d; pattern decisions require >=3 mature videos"},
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
