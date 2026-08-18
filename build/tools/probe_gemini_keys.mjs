#!/usr/bin/env node
// Per-credential Gemini capability probe. This is maintenance evidence, not production
// authority: it records only masked key identities, model usability, and bounded error classes.
// One tiny text request is used after the zero-token model catalogue check so a listed model is
// never mistaken for a callable model. No key material or response bodies are persisted.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./lib/env.mjs";
import { quotaBucketId } from "./lib/llm_rate_tracker.mjs";

const ROOT = process.cwd();
const OUT_FILE = path.join(ROOT, "build", "runtime", "maintenance", "gemini_key_capabilities.json");
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const timeoutMs = Number(process.env.GEMINI_PROBE_TIMEOUT_MS || 20_000);
const metadataOnly = process.argv.includes("--metadata-only");
const allModels = process.argv.includes("--all-models");

export function keyNames(env) {
  return Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY(?:_\d+)?$/.test(name) && credential(env, name))
    .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1));
}

function modelName(value) {
  return String(value || "").replace(/^models\//, "");
}

function safeMessage(text) {
  return String(text || "").replace(/[A-Za-z0-9_-]{20,}/g, "[redacted]").slice(0, 240);
}

export function classify(status, message = "") {
  const code = Number(status || 0);
  if (code === 408 || /probe timeout|aborted|timed out/i.test(String(message))) return "transport-timeout";
  const text = String(message);
  if (code === 401 || /api.?key|unauth|account.?state|permission.?denied/i.test(text)) return "credential-invalid";
  if (code === 403 && /quota|rate|resource.?exhaust|billing/i.test(text)) return "quota-exhausted";
  if (code === 429 || /rate.?limit|too many requests/i.test(text)) return "rate-limited";
  if (code === 404 || /not found|no longer available|unsupported model/i.test(text)) return "model-unavailable";
  if (code >= 500) return "provider-unavailable";
  if (code) return "http-error";
  return "transport-error";
}

async function request(url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok) {
      const message = body?.error?.message || text || `HTTP ${response.status}`;
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return body || {};
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeout = new Error(`probe timeout after ${timeoutMs}ms`);
      timeout.status = 408;
      throw timeout;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function probeKey({ key, models, base }) {
  const result = { metadataStatus: "unknown", metadataClass: null, listedModels: {}, attempts: [] };
  let catalogue;
  try {
    catalogue = await request(`${base}/v1beta/models`, {
      headers: { "x-goog-api-key": key, accept: "application/json" },
    });
    result.metadataStatus = "ok";
  } catch (error) {
    result.metadataStatus = "failed";
    result.metadataClass = classify(error.status, error.message);
    result.error = safeMessage(error.message);
    return result;
  }
  const available = new Set((Array.isArray(catalogue.models) ? catalogue.models : []).map((row) => modelName(row?.name)));
  for (const model of models) result.listedModels[model] = available.has(model);
  if (metadataOnly) return result;
  const candidates = allModels ? models : [models.find((model) => available.has(model)) || models[0]];
  for (const model of candidates) {
    if (!allModels && !available.has(model) && available.size) continue;
    const started = Date.now();
    try {
      const body = await request(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        // Four output tokens can be consumed by the model's hidden reasoning before a visible
        // answer is emitted. Sixteen remains a tiny probe while guaranteeing a usable candidate.
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with just OK." }] }], generationConfig: { maxOutputTokens: 16 } }),
      });
      const text = (body.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("").trim();
      if (!text) throw Object.assign(new Error("empty model response"), { status: 200, probeClass: "empty-response" });
      result.attempts.push({ model, status: "ok", elapsedMs: Date.now() - started });
      result.models = result.models || {};
      result.models[model] = { listed: available.has(model), live: true, elapsedMs: Date.now() - started };
      result.live = true;
      result.liveModel = result.liveModel || model;
      if (!allModels) return result;
    } catch (error) {
      const errorClass = error.probeClass || classify(error.status, error.message);
      result.attempts.push({ model, status: "failed", class: errorClass, elapsedMs: Date.now() - started, error: safeMessage(error.message) });
      result.models = result.models || {};
      result.models[model] = { listed: available.has(model), live: false, class: errorClass, elapsedMs: Date.now() - started };
    }
  }
  result.live = result.attempts.some((attempt) => attempt.status === "ok");
  result.liveClass = result.live ? null : result.attempts.find((attempt) => attempt.class)?.class || "model-unavailable";
  return result;
}

export async function run({ root = ROOT, now = new Date() } = {}) {
  const env = loadEnv(root);
  const names = keyNames(env);
  if (!names.length) throw new Error("no configured GEMINI_API_KEY credentials found");
  const models = String(process.env.GEMINI_PROBE_MODELS || "").split(",").map((value) => value.trim()).filter(Boolean);
  const targetModels = models.length ? [...new Set(models)] : DEFAULT_MODELS;
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const keys = [];
  for (const [index, name] of names.entries()) {
    const key = credential(env, name);
    const valueHash = crypto.createHash("sha256").update(key).digest("hex");
    const probe = await probeKey({ key, models: targetModels, base });
    keys.push({
      keyIndex: index,
      keyName: name,
      keyHash: valueHash.slice(0, 16),
      bucketId: quotaBucketId(key),
      ...probe,
    });
    const state = probe.live === true ? `LIVE ${probe.liveModel}` : `${probe.liveClass || probe.metadataClass || probe.metadataStatus}`;
    console.log(`${name}: ${state}`);
  }
  const doc = {
    schemaVersion: 1,
    checkedAt: now.toISOString(),
    source: "per-key-gemini-catalogue-and-minimal-generate-probe",
    metadataOnly,
    allModels,
    targetModels,
    keyCount: keys.length,
    liveKeyCount: keys.filter((row) => row.live === true).length,
    keys,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`probe_gemini_keys: ${doc.liveKeyCount}/${doc.keyCount} keys live; wrote ${path.relative(root, OUT_FILE)}`);
  return doc;
}

if (import.meta.url === `file://${process.argv[1]}`.replace(/\\/g, "/") || process.argv[1]?.endsWith("probe_gemini_keys.mjs")) {
  run().catch((error) => { console.error(`probe_gemini_keys: ${error.message}`); process.exit(1); });
}
