import fs from "node:fs";
import path from "node:path";
import {credential, loadEnv} from "./env.mjs";
import {redactSensitiveText, requestJson} from "./http.mjs";

const POLICY_FILE = path.join("build", "config", "review_gateway_policy.json");

// Credential destinations are a security boundary, not runtime configuration. The qualification
// policy may describe funding/benchmarks, but it may never redirect an API key to a different host
// or read an arbitrary environment variable. This map deliberately duplicates only the tiny set of
// trust anchors that must remain invariant even while the rest of the policy evolves.
const TRUSTED_GATEWAYS = Object.freeze({
  bluesminds: Object.freeze({baseUrl: "https://api.bluesminds.com/v1", credentialEnv: "BLUESMINDS_API_KEY"}),
  agentrouter: Object.freeze({baseUrl: "https://agentrouter.org/v1", credentialEnv: "AGENTROUTER_API_KEY"}),
  orcarouter: Object.freeze({baseUrl: "https://api.orcarouter.ai/v1", credentialEnv: "ORCAROUTER_API_KEY"}),
});

function canonicalBase(value) {
  return String(value || "").trim().replace(/\/$/, "");
}

export function loadReviewGatewayPolicy(root = process.cwd()) {
  const file = path.join(root, POLICY_FILE);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  if (doc?.schemaVersion !== 1 || !doc.gateways || typeof doc.gateways !== "object") {
    throw new Error("review_gateway_policy.json is missing or malformed");
  }
  return doc;
}

export function gatewayConfig(root, gatewayId) {
  const id = String(gatewayId || "");
  const trust = TRUSTED_GATEWAYS[id];
  if (!trust) throw new Error(`unknown review gateway ${id}`);
  const policy = loadReviewGatewayPolicy(root);
  const gateway = policy.gateways?.[id];
  if (!gateway) throw new Error(`review gateway policy is missing trusted gateway ${id}`);
  const configuredBase = canonicalBase(gateway.baseUrl);
  if (configuredBase !== trust.baseUrl) throw new Error(`${id}: review gateway baseUrl does not match the trusted credential destination`);
  if (gateway.credentialEnv !== trust.credentialEnv) throw new Error(`${id}: review gateway credentialEnv does not match the trusted credential binding`);
  if (gateway.protocol !== "openai-chat-completions") throw new Error(`${id}: unsupported review gateway protocol ${gateway.protocol}`);
  return {policy, gateway: {...gateway, baseUrl: trust.baseUrl, credentialEnv: trust.credentialEnv}};
}

export function configuredGatewayCredential(root, gatewayId, env = null) {
  const {gateway} = gatewayConfig(root, gatewayId);
  const loaded = env || {...loadEnv(root), ...process.env};
  return credential(loaded, gateway.credentialEnv);
}

function authHeaders(key, {includeCost = false, gatewayId = ""} = {}) {
  return {
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
    // agentrouter.org's WAF requires a recognized client user-agent before it
    // will evaluate an otherwise valid bearer token. Keep this provider-specific
    // compatibility header scoped to AgentRouter; other gateways remain unchanged.
    ...(gatewayId === "agentrouter" ? {"user-agent": "RooCode/1.0"} : {}),
    ...(includeCost ? {"x-orcarouter-include-cost": "true"} : {}),
  };
}

export function classifyGatewayError(error) {
  const status = Number(error?.status || 0);
  const responseBody = String(error?.responseBody || "");
  if (status === 403 && /free_quota_exhausted/i.test(responseBody)) return "QUOTA_EXHAUSTED";
  if (status === 402 || (status === 403 && /insufficient_user_quota|pre_consume_token_quota_failed|credit floor|insufficient credits|wallet/i.test(responseBody))) return "CREDIT_EXHAUSTED";
  if (status === 401 || status === 403) return "AUTH_FAILED";
  if (status === 429) return "COOLDOWN";
  if (status >= 500 && status <= 599) return "PROVIDER_UNAVAILABLE";
  const message = String(error?.message || error || "");
  if (/fetch failed|timed? ?out|abort|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|socket/i.test(message)) return "TRANSPORT_DEGRADED";
  return "REQUEST_FAILED";
}

function safeError(error) {
  return redactSensitiveText(String(error?.message || error || "review gateway request failed"));
}

export function parseGatewayModels(doc) {
  const rows = Array.isArray(doc?.data) ? doc.data : Array.isArray(doc?.models) ? doc.models : Array.isArray(doc) ? doc : [];
  return [...new Set(rows.map(row => String(row?.id || row?.model || row?.name || "").trim()).filter(Boolean))].sort();
}

export async function discoverGatewayModels({
  root = process.cwd(),
  gatewayId,
  requestJsonImpl = requestJson,
  env = null,
} = {}) {
  const {policy, gateway} = gatewayConfig(root, gatewayId);
  const key = configuredGatewayCredential(root, gatewayId, env);
  if (!key) return {ok: false, gatewayId, state: "AUTH_FAILED", credentialPresent: false, models: [], error: `${gateway.credentialEnv} is missing or PENDING`};
  try {
    const doc = await requestJsonImpl(`${gateway.baseUrl}/models`, {headers: authHeaders(key, {gatewayId})}, Number(policy.requestTimeoutMs || 60000), 1);
    const models = parseGatewayModels(doc);
    return {
      ok: models.length > 0,
      gatewayId,
      state: models.length ? gateway.defaultRouteState : "UNQUALIFIED",
      credentialPresent: true,
      fundingState: gateway.fundingState,
      confirmedOpeningCreditUsd: gateway.confirmedOpeningCreditUsd ?? null,
      models,
      error: models.length ? null : "gateway model catalog returned no model identifiers",
    };
  } catch (error) {
    return {ok: false, gatewayId, state: classifyGatewayError(error), credentialPresent: true, models: [], error: safeError(error)};
  }
}

function inlineBytes(base64) {
  const value = String(base64 || "");
  if (!value) return 0;
  return Buffer.byteLength(value, "base64");
}

export function buildGatewayMessages({root = process.cwd(), gatewayId, systemText = "", userText = "", media = []} = {}) {
  const {policy} = gatewayConfig(root, gatewayId);
  if (!Array.isArray(media)) throw new TypeError("media must be an array");
  if (media.length > Number(policy.maxImagesPerRequest || 16)) throw new Error(`review gateway permits at most ${policy.maxImagesPerRequest} images per request`);
  let total = 0;
  const content = [];
  if (String(userText || "")) content.push({type: "text", text: String(userText)});
  for (const item of media) {
    const mimeType = String(item?.mimeType || "").toLowerCase();
    if (!/^image\/(?:jpeg|png|webp|gif)$/.test(mimeType)) throw new Error(`review gateway inline media currently supports image/jpeg, image/png, image/webp, or image/gif; received ${mimeType || "missing mimeType"}`);
    const bytes = inlineBytes(item?.base64);
    if (!bytes) throw new Error("review gateway image is missing base64 bytes");
    if (bytes > Number(policy.maxInlineMediaBytesPerItem || 10_000_000)) throw new Error(`review gateway image exceeds ${policy.maxInlineMediaBytesPerItem} byte per-item ceiling`);
    total += bytes;
    if (total > Number(policy.maxInlineMediaBytesTotal || 24_000_000)) throw new Error(`review gateway media exceeds ${policy.maxInlineMediaBytesTotal} byte total ceiling`);
    content.push({type: "image_url", image_url: {url: `data:${mimeType};base64,${item.base64}`}});
  }
  const messages = [];
  if (String(systemText || "")) messages.push({role: "system", content: String(systemText)});
  messages.push({role: "user", content: media.length ? content : String(userText || "")});
  return messages;
}

function extractText(doc) {
  const content = doc?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(row => typeof row === "string" ? row : row?.text || "").join("").trim();
  return "";
}

function usageOf(doc) {
  const usage = doc?.usage;
  if (!usage || typeof usage !== "object") return null;
  const pick = (...keys) => {
    for (const key of keys) if (Number.isFinite(Number(usage[key]))) return Number(usage[key]);
    return null;
  };
  return {
    inputTokens: pick("prompt_tokens", "input_tokens"),
    outputTokens: pick("completion_tokens", "output_tokens"),
    totalTokens: pick("total_tokens"),
  };
}

function costOf(doc) {
  for (const candidate of [doc?.cost, doc?.cost_usd, doc?.usage?.cost, doc?.usage?.cost_usd, doc?.meta?.cost, doc?.meta?.cost_usd]) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

export async function callReviewGateway({
  root = process.cwd(),
  gatewayId,
  model,
  systemText = "",
  userText = "",
  media = [],
  temperature = 0,
  maxTokens = 4096,
  responseFormat = null,
  requestJsonImpl = requestJson,
  env = null,
} = {}) {
  const {policy, gateway} = gatewayConfig(root, gatewayId);
  const key = configuredGatewayCredential(root, gatewayId, env);
  if (!key) return {ok: false, fallback: true, gatewayId, errorClass: "AUTH_FAILED", error: `${gateway.credentialEnv} is missing or PENDING`};
  if (!String(model || "").trim() || /^(?:auto|automatic|router)$/i.test(String(model).trim())) {
    return {ok: false, fallback: true, gatewayId, errorClass: "UNQUALIFIED", error: "an explicit non-auto model id is required for authoritative review identity"};
  }
  const body = {
    model: String(model),
    messages: buildGatewayMessages({root, gatewayId, systemText, userText, media}),
    temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0,
    max_tokens: Math.max(1, Math.floor(Number(maxTokens) || 4096)),
    ...(responseFormat ? {response_format: responseFormat} : {}),
  };
  const started = Date.now();
  try {
    const doc = await requestJsonImpl(`${gateway.baseUrl}/chat/completions`, {
      method: "POST",
      headers: authHeaders(key, {gatewayId, includeCost: gatewayId === "orcarouter"}),
      body: JSON.stringify(body),
    }, Number(policy.requestTimeoutMs || 60000), 1);
    const text = extractText(doc);
    if (!text) return {ok: false, fallback: true, gatewayId, requestedModel: String(model), actualModel: String(doc?.model || model), requestId: doc?.id || null, errorClass: "EMPTY_RESPONSE", error: "gateway returned no assistant text", latencyMs: Date.now() - started};
    return {
      ok: true,
      fallback: false,
      gatewayId,
      requestedModel: String(model),
      actualModel: String(doc?.model || model),
      requestId: doc?.id || null,
      text,
      usage: usageOf(doc),
      actualCostUsd: costOf(doc),
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      ok: false,
      fallback: true,
      gatewayId,
      requestedModel: String(model),
      actualModel: null,
      requestId: null,
      errorClass: classifyGatewayError(error),
      error: safeError(error),
      retryAfterMs: Number(error?.retryAfterMs || 0) || null,
      latencyMs: Date.now() - started,
    };
  }
}
