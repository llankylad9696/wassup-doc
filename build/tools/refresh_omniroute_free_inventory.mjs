#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {credential, loadEnv} from "./lib/env.mjs";
import {writeJson} from "./lib/files.mjs";

const ROOT = process.cwd();
const BASE = "http://localhost:20128";
const OUTPUT = path.join(ROOT, "build", "runtime", "maintenance", "omniroute_free_lane_inventory.json");
const SOURCES = path.join(ROOT, "build", "config", "omniroute_free_lane_sources.json");
const OMNIROUTE_KEY = credential({...loadEnv(ROOT), ...process.env}, "OMNIROUTE_KEY");
const text = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const unique = values => [...new Set(values.filter(Boolean))].sort();

function redactConnection(row = {}) {
  return {
    id: text(row.id || row.provider || row.name) || null,
    provider: text(row.provider || row.id || row.name) || null,
    name: text(row.name) || null,
    status: text(row.status || row.testStatus) || null,
    testStatus: text(row.testStatus) || null,
    enabled: row.enabled !== false,
    quotaVisible: row.quotaVisible === true,
    importFreeModelsOnly: row.importFreeModelsOnly === true,
    capabilities: Array.isArray(row.capabilities) ? unique(row.capabilities.map(text)) : [],
  };
}

async function getJson(pathname, fetchImpl = globalThis.fetch) {
  const url = `${BASE}${pathname}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const headers = {accept: "application/json"};
    if (OMNIROUTE_KEY) headers.authorization = `Bearer ${OMNIROUTE_KEY}`;
    const response = await fetchImpl(url, {headers, signal: controller.signal});
    const body = await response.text();
    let payload = null;
    try { payload = body ? JSON.parse(body) : null; } catch { payload = null; }
    return {ok: response.ok, status: response.status, payload, error: response.ok ? null : `HTTP ${response.status}`};
  } catch (error) {
    return {ok: false, status: 0, payload: null, error: text(error?.message || error)};
  } finally {
    clearTimeout(timer);
  }
}

function modelClassification(id, docs) {
  const normalized = text(id).toLowerCase();
  const provider = normalized.split("/")[0] || null;
  const freeVariant = normalized.startsWith("openrouter/") && normalized.endsWith(":free");
  const geminiFree = provider === "gemini" && /gemini-(?:embedding|3\.1-flash-live|3\.5-flash-lite|3\.1-flash-lite|3-flash|2\.5-flash|2\.5-flash-lite|2\.5-flash-native-audio|gemma)/.test(normalized);
  const nvidiaFreeNames = ["muse-glimmer", "inkling", "cosmos3-nano-reasoner", "nemotron-3-nano-omni", "nemotron-nano-12b-v2-vl", "nemotron-3-embed-1b"];
  const nvidiaFree = provider === "nvidia" && nvidiaFreeNames.some(name => normalized.includes(name));
  const claimed = freeVariant || geminiFree || nvidiaFree;
  const modality = nvidiaFree && /embed/.test(normalized) ? ["embedding"] : nvidiaFree && /video|omni|vl|cosmos|muse|inkling/.test(normalized) ? ["image", "video"] : geminiFree && /embedding/.test(normalized) ? ["embedding"] : geminiFree && /live|video|audio/.test(normalized) ? ["image", "video", "audio"] : claimed ? ["text", "image"] : ["unknown"];
  const sourceKey = freeVariant ? "openrouter" : provider === "gemini" ? "gemini" : provider === "nvidia" ? "nvidia" : null;
  return {
    provider,
    modelId: id,
    modality,
    claimedFreeTier: claimed ? (freeVariant ? "openrouter-free-variant" : "provider-documentation-conditional") : "unknown",
    sourceUrls: sourceKey ? docs.sources?.[sourceKey]?.urls || [] : [],
    qualificationStatus: "unqualified",
    enabled: false,
    disableReason: claimed ? "requires exact model+provider+project-key provenance and contract qualification" : "free eligibility not proven from authoritative provider metadata",
  };
}

export async function buildInventory({fetchImpl = globalThis.fetch, now = new Date()} = {}) {
  const docs = JSON.parse(fs.readFileSync(SOURCES, "utf8"));
  if (docs.opaqueAutoRouting !== "forbidden") {
    throw new Error("free-lane inventory refuses sources without opaqueAutoRouting=forbidden");
  }
  const docsRetrievedAt = Date.parse(docs.retrievedAt || "");
  const docsStaleAfterSeconds = Number(docs.staleAfterSeconds || 0);
  const docsStale = !Number.isFinite(docsRetrievedAt) || !Number.isFinite(docsStaleAfterSeconds) || docsStaleAfterSeconds <= 0 || docsRetrievedAt + docsStaleAfterSeconds * 1000 < now.getTime();
  const [providers, keys, combos, health, models] = await Promise.all([
    getJson("/api/providers", fetchImpl),
    getJson("/api/keys", fetchImpl),
    getJson("/api/combos", fetchImpl),
    getJson("/api/monitoring/health", fetchImpl),
    getJson("/v1/models", fetchImpl),
  ]);
  const modelRows = Array.isArray(models.payload?.data) ? models.payload.data : [];
  const modelIds = unique(modelRows.map(row => text(row?.id)));
  const candidates = modelIds.map(id => modelClassification(id, docs)).filter(row => row.claimedFreeTier !== "unknown");
  const providerRows = Array.isArray(providers.payload) ? providers.payload : Array.isArray(providers.payload?.providers) ? providers.payload.providers : Array.isArray(providers.payload?.connections) ? providers.payload.connections : [];
  const keyRows = Array.isArray(keys.payload) ? keys.payload : Array.isArray(keys.payload?.keys) ? keys.payload.keys : [];
  const comboRows = Array.isArray(combos.payload) ? combos.payload : Array.isArray(combos.payload?.combos) ? combos.payload.combos : [];
  const connectionSummary = providerRows.map(redactConnection).filter(row => row.id);
  const sourceSnapshot = {
    schemaVersion: docs.schemaVersion,
    retrievedAt: docs.retrievedAt,
    staleAfterSeconds: docsStaleAfterSeconds,
    stale: docsStale,
    opaqueAutoRouting: docs.opaqueAutoRouting,
    sources: docs.sources,
  };
  const body = {
    schemaVersion: 2,
    kind: "omniroute-free-lane-inventory",
    generatedAt: now.toISOString(),
    endpoint: BASE,
    transmissionOpened: false,
    routingMutation: false,
    health: health.payload ? {status: text(health.payload.status) || null, activeConnections: Number(health.payload.activeConnections || 0), circuitBreakers: health.payload.circuitBreakers || null} : {status: null},
    connections: {count: connectionSummary.length, active: connectionSummary.filter(row => row.status === "active" || row.testStatus === "active").length, rows: connectionSummary},
    keyMetadata: {count: keyRows.length, quotaVisibleCount: keyRows.filter(row => row?.quotaVisible === true || row?.quota?.visible === true).length},
    combos: {count: comboRows.length, ids: unique(comboRows.map(row => text(row?.id || row?.name || row)))},
    catalog: {count: modelIds.length, freeCandidateCount: candidates.length, models: modelIds},
    freeCandidates: candidates,
    providerDocumentation: sourceSnapshot,
    opaqueAutoRouting: "forbidden",
    quotaPolicy: "Documented limits are advisory until live provider/project telemetry confirms the exact bucket. Never infer quota from a key, catalog row, or free suffix.",
    defaultRouteState: "DISABLED_UNQUALIFIED",
  };
  body.evidenceHash = sha256(body);
  return body;
}

function writeAtomic(file, value) {
  writeJson(file, value);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inventory = await buildInventory();
  writeAtomic(OUTPUT, inventory);
  console.log(JSON.stringify({outputFile: path.relative(ROOT, OUTPUT), connections: inventory.connections.count, activeConnections: inventory.connections.active, catalogModels: inventory.catalog.count, freeCandidates: inventory.catalog.freeCandidateCount, combos: inventory.combos.count, transmissionOpened: inventory.transmissionOpened, defaultRouteState: inventory.defaultRouteState, evidenceHash: inventory.evidenceHash}, null, 2));
}
