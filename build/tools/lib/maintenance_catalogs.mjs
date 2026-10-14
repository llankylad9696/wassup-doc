import crypto from "node:crypto";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { discoverOmniRouteModels } from "./omniroute_client.mjs";
import { touchOmniRouteLease } from "./omniroute_lifecycle.mjs";
import { CLAUDE_MODEL } from "./claude_local_client.mjs";
import {bridgeRegistration} from "./claude_session_bridge.mjs";

const text = (value) => String(value ?? "").trim();
const unique = (values) => [...new Set(values.filter(Boolean))].sort();

export function credentialNames(env = {}) {
  return Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY(?:_\d+)?$/.test(name) && credential(env, name))
    .sort((a, b) => (Number(a.split("_").pop()) || 1) - (Number(b.split("_").pop()) || 1));
}

export function redact(value, secrets = []) {
  let output = text(value);
  for (const secret of secrets.filter(Boolean)) output = output.split(String(secret)).join("[REDACTED]");
  return output
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/(?:sk|key|token|secret)[-_][A-Za-z0-9._-]{12,}/gi, "[REDACTED]")
    .replace(/([?&](?:key|token|api[_-]?key|access[_-]?token)=)[^&\s]+/gi, "$1[REDACTED]")
    .slice(0, 500);
}

function safeHeaders(headers) {
  const out = {};
  for (const name of ["retry-after", "x-ratelimit-limit-requests", "x-ratelimit-remaining-requests", "x-ratelimit-reset-requests"]) {
    const value = headers?.get?.(name) ?? headers?.[name] ?? headers?.[name.toLowerCase()];
    if (value !== undefined && value !== null) out[name] = text(value).slice(0, 80);
  }
  return out;
}

async function getJson(url, { headers = {}, timeoutMs = 12000, fetchImpl = globalThis.fetch, secrets = [] } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let bodyTimer = null;
  try {
    const response = await fetchImpl(url, { method: "GET", headers, signal: controller.signal });
    const bodyText = await Promise.race([
      response.text(),
      new Promise((_, reject) => { bodyTimer = setTimeout(() => { controller.abort(); reject(Object.assign(new Error(`catalog response body exceeded ${timeoutMs}ms`), {name: "AbortError"})); }, timeoutMs); }),
    ]);
    let payload = null;
    try { payload = bodyText ? JSON.parse(bodyText) : null; } catch { payload = null; }
    return {
      ok: response.ok,
      status: response.status,
      payload,
      headers: safeHeaders(response.headers),
      error: response.ok ? null : redact(payload?.error?.message || bodyText || `HTTP ${response.status}`, secrets),
    };
  } catch (error) {
    return { ok: false, status: 0, payload: null, headers: {}, error: redact(error?.message || error, secrets) };
  } finally { clearTimeout(timer); if (bodyTimer) clearTimeout(bodyTimer); }
}

function modelIds(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.models) ? payload.models : Array.isArray(payload) ? payload : [];
  return unique(rows.map((row) => text(typeof row === "string" ? row : row?.id || row?.name || row?.model)).map((id) => id.replace(/^models\//, "")));
}

function rateHints(value, out = {}, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return out;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:rpm|rpd|requestsPerMinute|requestsPerDay|rateLimit|limitRequests|requests)$/i.test(key)) {
      if (typeof child === "number" || typeof child === "string") out[key] = text(child).slice(0, 40);
      else if (child && typeof child === "object") rateHints(child, out, seen);
    }
    if (child && typeof child === "object") rateHints(child, out, seen);
  }
  return out;
}

function baseSnapshot({ provider, endpoint, checkedAt, result, models = [], extra = {} }) {
  return { schemaVersion: 1, provider, endpoint, checkedAt, status: result.ok ? "ok" : result.status === 0 ? "unavailable" : "error", httpStatus: result.status || null, models, rateLimitHeaders: result.headers || {}, rateLimitHints: rateHints(result.payload), error: result.error || null, ...extra };
}

export async function refreshGemini({ root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const env = { ...loadEnv(root), ...process.env };
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const names = credentialNames(env);
  const keys = [];
  for (const [index, name] of names.entries()) {
    const key = credential(env, name);
    const result = await getJson(`${base}/v1beta/models`, { fetchImpl, timeoutMs, headers: { "x-goog-api-key": key, accept: "application/json" }, secrets: [key] });
    keys.push({ keyIndex: index, keyName: name, keyHash: await digest(key), ...baseSnapshot({ provider: "gemini", endpoint: `${base}/v1beta/models`, checkedAt: now.toISOString(), result, models: modelIds(result.payload), extra: { invalidOrDisabled: [401, 403].includes(result.status) || /invalid|disabled|permission/i.test(result.error || "") } }) });
  }
  return { schemaVersion: 1, provider: "gemini", checkedAt: now.toISOString(), keyCount: keys.length, liveKeyCount: keys.filter((row) => row.status === "ok").length, keys };
}

async function digest(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 16);
}

export async function refreshAgentSpace({ root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const env = { ...loadEnv(root), ...process.env };
  const key = credential(env, "AGENT_SPACE_API_KEY");
  const base = String(env.AGENT_SPACE_BASE_URL || "https://api.agent.space/v1").replace(/\/$/, "");
  const result = key ? await getJson(`${base}/models`, { fetchImpl, timeoutMs, headers: { authorization: `Bearer ${key}`, accept: "application/json" }, secrets: [key] }) : { ok: false, status: 0, payload: null, headers: {}, error: "AGENT_SPACE_API_KEY is missing or PENDING" };
  return baseSnapshot({ provider: "agent-space", endpoint: `${base}/models`, checkedAt: now.toISOString(), result, models: modelIds(result.payload), extra: { credentialPresent: Boolean(key) } });
}

export async function refreshAi33({ root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const env = { ...loadEnv(root), ...process.env };
  const key = credential(env, "AI33_API_KEY");
  const base = String(env.AI33_BASE_URL || "https://api.ai33.pro").replace(/\/$/, "");
  const paths = ["/v1/models", "/v1/voices", "/v1i/models"];
  const listings = {};
  for (const pathname of paths) {
    const result = key ? await getJson(`${base}${pathname}`, { fetchImpl, timeoutMs, headers: { "xi-api-key": key, accept: "application/json" }, secrets: [key] }) : { ok: false, status: 0, payload: null, headers: {}, error: "AI33_API_KEY is missing or PENDING" };
    listings[pathname] = baseSnapshot({ provider: "ai33", endpoint: `${base}${pathname}`, checkedAt: now.toISOString(), result, models: modelIds(result.payload), extra: { credentialPresent: Boolean(key) } });
  }
  return { schemaVersion: 1, provider: "ai33", checkedAt: now.toISOString(), listings };
}

export async function refreshAssemblyAi({ root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  const env = { ...loadEnv(root), ...process.env };
  const key = credential(env, "ASSEMBLYAI_API_KEY");
  const base = String(env.ASSEMBLYAI_BASE_URL || "https://api.assemblyai.com").replace(/\/$/, "");
  const result = key ? await getJson(`${base}/v2/models`, { fetchImpl, timeoutMs, headers: { authorization: key, accept: "application/json" }, secrets: [key] }) : { ok: false, status: 0, payload: null, headers: {}, error: "ASSEMBLYAI_API_KEY is missing or PENDING" };
  return baseSnapshot({ provider: "assemblyai", endpoint: `${base}/v2/models`, checkedAt: now.toISOString(), result, models: modelIds(result.payload), extra: { credentialPresent: Boolean(key), listable: result.status !== 404 } });
}

export async function refreshOmniRoute({ root = process.cwd(), now = new Date(), discover = discoverOmniRouteModels } = {}) {
  const result = await discover({ root });
  if (discover === discoverOmniRouteModels && result.errorClass !== "credential-missing" && result.errorClass !== "untrusted-destination") touchOmniRouteLease(root);
  return { schemaVersion: 1, provider: "omniroute", checkedAt: now.toISOString(), endpoint: result.endpoint || "http://localhost:20128/v1/models", status: result.ok ? "ok" : result.status || "unavailable", models: result.models || [], exactSolDiscovered: result.exactSolDiscovered === true, lunaDiscovered: result.lunaDiscovered === true, error: result.error || result.errorClass || null };
}

/** Desktop bridge registration is the local availability proof. */
export function refreshClaudeLocal({ root = process.cwd(), now = new Date(), registration = bridgeRegistration } = {}) {
  const active = Boolean(registration(root, {now: now.getTime()}));
  return { schemaVersion: 1, provider: "claude-local", checkedAt: now.toISOString(), status: active ? "ok" : "unavailable", models: active ? [CLAUDE_MODEL] : [] };
}

export async function refreshCatalogs(options = {}) {
  const [gemini, agentSpace, ai33, assemblyai, omniroute] = await Promise.all([
    refreshGemini(options), refreshAgentSpace(options), refreshAi33(options), refreshAssemblyAi(options), refreshOmniRoute(options),
  ]);
  const claudeLocal = (options.refreshClaudeLocal || refreshClaudeLocal)(options);
  return { schemaVersion: 1, checkedAt: (options.now || new Date()).toISOString(), providers: { gemini, "agent-space": agentSpace, ai33, assemblyai, omniroute, "claude-local": claudeLocal } };
}

export function writeCatalogSnapshots(root, catalogs, writeJson) {
  const dir = path.join(root, "build", "runtime", "maintenance");
  writeJson(path.join(dir, "catalogs.json"), catalogs);
  for (const [provider, snapshot] of Object.entries(catalogs.providers || {})) writeJson(path.join(dir, `${provider.replace(/[^a-z0-9]+/gi, "_")}_catalog.json`), snapshot);
}
