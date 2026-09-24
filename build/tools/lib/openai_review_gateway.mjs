import fs from "node:fs";
import path from "node:path";
import {credential, loadEnv} from "./env.mjs";
import {redactSensitiveText, request, requestJson} from "./http.mjs";
import {prepareOmniRouteRequest, touchOmniRouteLease} from "./omniroute_lifecycle.mjs";
import {admitOutputBudget, normalizeStructuredContract, typedFailure, validateLlmCompletion} from "./llm_limits.mjs";

const POLICY_FILE = path.join("build", "config", "review_gateway_policy.json");

// Credential destinations are a security boundary, not runtime configuration. The qualification
// policy may describe funding/benchmarks, but it may never redirect an API key to a different host
// or read an arbitrary environment variable. This map deliberately duplicates only the tiny set of
// trust anchors that must remain invariant even while the rest of the policy evolves.
const TRUSTED_GATEWAYS = Object.freeze({
  bluesminds: Object.freeze({baseUrl: "https://api.bluesminds.com/v1", credentialEnv: "BLUESMINDS_API_KEY"}),
  agentrouter: Object.freeze({baseUrl: "https://agentrouter.org/v1", credentialEnv: "AGENTROUTER_API_KEY"}),
  orcarouter: Object.freeze({baseUrl: "https://api.orcarouter.ai/v1", credentialEnv: "ORCAROUTER_API_KEY"}),
  // OmniRoute is a local, operator-installed OpenAI-compatible proxy.  Its account/key
  // rotation remains inside the proxy; the pipeline may only select an explicit model id and
  // must retain the proxy's actual served model in evidence.  Keep the loopback destination
  // pinned so a mutable policy cannot redirect OMNIROUTE_KEY to a remote host.
  omniroute: Object.freeze({baseUrl: "http://localhost:20128/v1", credentialEnv: "OMNIROUTE_KEY"}),
});

function canonicalBase(value) {
  return String(value || "").trim().replace(/\/$/, "");
}

// A router alias hides the actual worker identity and is never admissible for an authoritative
// review. Keep this shared so qualification and dispatch cannot disagree about aliases such as
// auto/best-coding.
export function isOpaqueModelId(value) {
  return /^(?:auto(?:\/|$)|automatic(?:\/|$)|router(?:\/|$)|best-coding(?:\/|$)|best_coding(?:\/|$))/i.test(String(value || "").trim());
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

export function parseGatewayCatalog(doc) {
  const rows = Array.isArray(doc?.data) ? doc.data : Array.isArray(doc?.models) ? doc.models : Array.isArray(doc) ? doc : [];
  const seen = new Set();
  return rows.map(row => {
    const id = String(row?.id || row?.model || row?.name || "").trim();
    if (!id || seen.has(id)) return null;
    seen.add(id);
    return {
      id,
      ownedBy: row?.owned_by || row?.ownedBy || null,
      contextLength: Number.isFinite(Number(row?.context_length)) ? Number(row.context_length) : null,
      maxInputTokens: Number.isFinite(Number(row?.max_input_tokens)) ? Number(row.max_input_tokens) : null,
      maxOutputTokens: Number.isFinite(Number(row?.max_output_tokens)) ? Number(row.max_output_tokens) : null,
      capabilities: row?.capabilities && typeof row.capabilities === "object" ? row.capabilities : {},
      pricing: row?.pricing && typeof row.pricing === "object" ? row.pricing : null,
      apiStyle: row?.apiStyle || row?.api_style || null,
    };
  }).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
}

export function parseGatewayModels(doc) { return parseGatewayCatalog(doc).map(row => row.id); }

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
    const modelCatalog = parseGatewayCatalog(doc);
    const models = modelCatalog.map(row => row.id);
    return {
      ok: models.length > 0,
      gatewayId,
      state: models.length ? gateway.defaultRouteState : "UNQUALIFIED",
      credentialPresent: true,
      fundingState: gateway.fundingState,
      confirmedOpeningCreditUsd: gateway.confirmedOpeningCreditUsd ?? null,
      models,
      modelCatalog,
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

// OmniRoute currently emits Server-Sent Events even when a client omits stream=true.  Normalize
// that wire form at this boundary so callers retain the same OpenAI response contract as direct
// gateways.  The proxy also emits the resolved provider/model and cost as SSE comments.  Those
// comments are authoritative route provenance; dropping them makes a response look like
// `gemini-default`/`omniroute` and would allow an unverified fallback to masquerade as the
// requested lane.
export function parseOmniRouteSse(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { /* SSE form below */ }
  const chunks = [];
  const telemetry = {};
  const parseNumber = value => {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const parseTelemetry = line => {
    const comment = line.replace(/^:\s?/, "").trim();
    const separator = comment.indexOf("=");
    if (separator <= 0) return;
    const key = comment.slice(0, separator).trim().toLowerCase();
    const value = comment.slice(separator + 1).trim();
    if (!key.startsWith("x-omniroute-") || !value) return;
    switch (key) {
      case "x-omniroute-provider": telemetry.provider = value; break;
      case "x-omniroute-model": telemetry.model = value; break;
      case "x-omniroute-project": telemetry.providerProject = value; break;
      case "x-omniroute-key-bucket": telemetry.providerKeyBucket = value; break;
      case "x-omniroute-project-key-bucket": telemetry.providerProjectKeyBucket = value; break;
      case "x-omniroute-response-cost": telemetry.responseCostUsd = parseNumber(value); break;
      case "x-omniroute-tokens-in": telemetry.inputTokens = parseNumber(value); break;
      case "x-omniroute-tokens-out": telemetry.outputTokens = parseNumber(value); break;
      case "x-omniroute-latency-ms": telemetry.latencyMs = parseNumber(value); break;
      case "x-omniroute-cache-hit": telemetry.cacheHit = /^(?:1|true|yes)$/i.test(value); break;
      case "x-omniroute-version": telemetry.version = value; break;
      case "x-omniroute-decision": telemetry.decision = value; break;
      default: break;
    }
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith(":")) { parseTelemetry(line.trim()); continue; }
    const value = line.replace(/^data:\s?/, "").trim();
    if (!value || value === "[DONE]") continue;
    try { chunks.push(JSON.parse(value)); } catch { /* bounded malformed SSE is rejected below */ }
  }
  if (!chunks.length) return null;
  let content = "", id = null, keepaliveId = null, model = null, finishReason = null, usage = null;
  for (const chunk of chunks) {
    if (chunk?.id === "omniroute-keepalive") keepaliveId ||= chunk.id;
    else id = chunk?.id || id;
    model ||= chunk?.model || null;
    const delta = chunk?.choices?.[0]?.delta?.content;
    if (typeof delta === "string") content += delta;
    const message = chunk?.choices?.[0]?.message?.content;
    if (!content && typeof message === "string") content = message;
    finishReason ||= chunk?.choices?.[0]?.finish_reason || null;
    if (chunk?.usage && typeof chunk.usage === "object") usage = chunk.usage;
  }
  if (!usage && (telemetry.inputTokens != null || telemetry.outputTokens != null)) {
    usage = {
      ...(telemetry.inputTokens != null ? {prompt_tokens: telemetry.inputTokens} : {}),
      ...(telemetry.outputTokens != null ? {completion_tokens: telemetry.outputTokens} : {}),
      ...(telemetry.inputTokens != null && telemetry.outputTokens != null ? {total_tokens: telemetry.inputTokens + telemetry.outputTokens} : {}),
    };
  }
  const routeProvenance = Object.keys(telemetry).length
    ? {
      gateway: "omniroute",
      provider: telemetry.provider || null,
      model: telemetry.model || null,
      providerProject: telemetry.providerProject || null,
      providerKeyBucket: telemetry.providerKeyBucket || null,
      providerProjectKeyBucket: telemetry.providerProjectKeyBucket || null,
      responseCostUsd: telemetry.responseCostUsd,
      inputTokens: telemetry.inputTokens,
      outputTokens: telemetry.outputTokens,
      latencyMs: telemetry.latencyMs,
      cacheHit: telemetry.cacheHit,
      version: telemetry.version || null,
      decision: telemetry.decision || null,
      keepaliveId,
    }
    : null;
  return {id, model, choices:[{index:0, message:{role:"assistant", content}, finish_reason:finishReason}], ...(usage ? {usage} : {}), ...(routeProvenance ? {routeProvenance} : {})};
}

async function requestOmniRoute({root = process.cwd(), url, options, timeoutMs, requestJsonImpl}) {
  // Test doubles intentionally stay on the injected JSON seam.  Production uses the response
  // seam because the proxy's SSE envelope is not valid JSON for requestJson().
  if (requestJsonImpl !== requestJson) return requestJsonImpl(url, options, timeoutMs, 1);
  await prepareOmniRouteRequest({root, base: TRUSTED_GATEWAYS.omniroute.baseUrl});
  let attempted = false;
  try {
    const body = JSON.parse(String(options.body || "{}"));
    body.stream = true;
    attempted = true;
    const response = await request(url, {
      ...options,
      headers: {...(options.headers || {}), accept: "text/event-stream"},
      body: JSON.stringify(body),
    }, timeoutMs);
    const parsed = parseOmniRouteSse(await response.text());
    if (!parsed) throw new Error("OmniRoute returned an empty or malformed SSE response");
    const header = name => response.headers.get(name) || null;
    parsed.routeProvenance = {
      ...(parsed.routeProvenance || {gateway: "omniroute", provider: null, model: null}),
      requestId: header("x-request-id"),
      correlationId: header("x-correlation-id"),
      routeClass: header("x-omniroute-route-class"),
      providerProject: header("x-omniroute-project") || parsed.routeProvenance?.providerProject || null,
      providerKeyBucket: header("x-omniroute-key-bucket") || parsed.routeProvenance?.providerKeyBucket || null,
      providerProjectKeyBucket: header("x-omniroute-project-key-bucket") || parsed.routeProvenance?.providerProjectKeyBucket || null,
    };
    return parsed;
  } finally {
    if (attempted) touchOmniRouteLease(root);
  }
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
  for (const candidate of [doc?.routeProvenance?.responseCostUsd, doc?.cost, doc?.cost_usd, doc?.usage?.cost, doc?.usage?.cost_usd, doc?.meta?.cost, doc?.meta?.cost_usd]) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function requestedOmniIdentity(model) {
  const value = String(model || "").trim();
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) return {provider: null, model: value};
  return {provider: value.slice(0, slash), model: value.slice(slash + 1)};
}

function normalizeOmniResolvedModel(provider, model) {
  const value = String(model || "").trim();
  const prefix = `${String(provider || "").trim()}/`;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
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
  responseJsonSchema = null,
  providerMaxOutputTokens = null,
  modelMetadata = null,
  requestJsonImpl = requestJson,
  env = null,
} = {}) {
  const {policy, gateway} = gatewayConfig(root, gatewayId);
  const key = configuredGatewayCredential(root, gatewayId, env);
  if (!key) return typedFailure({errorClass: "AUTH_FAILED", reason: `${gateway.credentialEnv} is missing or PENDING`, provider: gatewayId, model, gatewayId});
  if (!String(model || "").trim() || isOpaqueModelId(model)) {
    return typedFailure({errorClass: "UNQUALIFIED", reason: "an explicit non-auto model id is required for authoritative review identity", provider: gatewayId, model, gatewayId});
  }
  const structured = normalizeStructuredContract({jsonMode: responseFormat != null || responseJsonSchema != null, responseFormat, responseJsonSchema});
  if (!structured.ok) {
    return typedFailure({errorClass: structured.errorClass, reason: structured.reason, completionStatus: "rejected-before-dispatch", provider: gatewayId, model, gatewayId, requestedModel: String(model), latencyMs: 0});
  }
  const outputBudget = admitOutputBudget({
    requestedOutputTokens: maxTokens,
    providerMaxOutputTokens: providerMaxOutputTokens ?? modelMetadata?.maxOutputTokens ?? null,
    contextWindow: modelMetadata?.contextWindow ?? modelMetadata?.context ?? null,
    provider: gatewayId,
    model,
    reservationControl: "max_tokens",
    capacitySource: providerMaxOutputTokens != null ? "caller-authoritative" : modelMetadata?.maxOutputTokens != null ? "catalog-metadata" : null,
  });
  if (!outputBudget.ok) {
    return typedFailure({errorClass: outputBudget.errorClass, reason: outputBudget.reason, completionStatus: "rejected-before-dispatch", provider: gatewayId, model, gatewayId, requestedModel: String(model), outputBudget: outputBudget.budget, latencyMs: 0});
  }
  const started = Date.now();
  try {
    const body = {
      model: String(model),
      messages: buildGatewayMessages({root, gatewayId, systemText, userText, media}),
      temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0,
      max_tokens: outputBudget.providerOutputTokens,
      ...(structured.responseFormat ? {response_format: structured.responseFormat} : {}),
    };
    const requestOptions = {
      method: "POST",
      headers: authHeaders(key, {gatewayId, includeCost: gatewayId === "orcarouter"}),
      body: JSON.stringify(body),
    };
    const doc = gatewayId === "omniroute"
      ? await requestOmniRoute({root, url: `${gateway.baseUrl}/chat/completions`, options: requestOptions, timeoutMs: Number(policy.requestTimeoutMs || 60000), requestJsonImpl})
      : await requestJsonImpl(`${gateway.baseUrl}/chat/completions`, requestOptions, Number(policy.requestTimeoutMs || 60000), 1);
    const text = extractText(doc);
    const requestedModel = String(model);
    const route = gatewayId === "omniroute" ? (doc?.routeProvenance || null) : null;
    const actualProvider = route?.provider ? String(route.provider) : null;
    const routeModel = route?.model ? normalizeOmniResolvedModel(actualProvider, route.model) : null;
    const actualModel = routeModel || String(doc?.model || model);
    const resolvedModel = actualProvider && actualModel ? `${actualProvider}/${actualModel}` : null;
    const providerProjectKeyBucket = route?.providerProjectKeyBucket || null;
    const requestId = route?.requestId || route?.correlationId || doc?.id || null;
    if (gatewayId === "omniroute") {
      const expected = requestedOmniIdentity(requestedModel);
      if (!actualProvider || !routeModel) {
        return typedFailure({errorClass: "resolved-provider-metadata-missing", reason: "OmniRoute response omitted authoritative provider/model telemetry", provider: gatewayId, model: requestedModel, gatewayId, requestedModel, actualProvider, actualModel: routeModel, resolvedModel, requestId, routeProvenance: route, outputBudget: outputBudget.budget, latencyMs: Date.now() - started});
      }
      if (!expected.provider || actualProvider !== expected.provider || routeModel !== expected.model) {
        return typedFailure({errorClass: "resolved-provider-mismatch", reason: `OmniRoute resolved ${resolvedModel} for requested ${requestedModel}`, provider: gatewayId, model: requestedModel, gatewayId, requestedModel, actualProvider, actualModel: routeModel, resolvedModel, requestId, routeProvenance: route, outputBudget: outputBudget.budget, latencyMs: Date.now() - started});
      }
      if (!providerProjectKeyBucket) {
        return typedFailure({errorClass: "resolved-provider-project-key-bucket-missing", reason: "OmniRoute response omitted the provider project/key bucket required for authoritative evidence", provider: gatewayId, model: requestedModel, gatewayId, requestedModel, actualProvider, actualModel: routeModel, resolvedModel, providerProjectKeyBucket: null, requestId, routeProvenance: route, outputBudget: outputBudget.budget, latencyMs: Date.now() - started});
      }
    }
    const completion = validateLlmCompletion({
      response: {...doc, text, requestId, responseId: doc?.id},
      provider: actualProvider || gatewayId,
      model: actualModel,
      budget: outputBudget.budget,
      strictJson: Boolean(structured.responseFormat),
      responseFormat: structured.responseFormat,
    });
    if (!completion.ok) {
      return typedFailure({errorClass: completion.errorClass, reason: completion.reason, provider: gatewayId, model: requestedModel, gatewayId, requestedModel, actualProvider, actualModel, resolvedModel, requestId, routeProvenance: route, outputBudget: completion.telemetry.budget, completionTelemetry: completion.telemetry, latencyMs: Date.now() - started});
    }
    return {
      ok: true,
      fallback: false,
      gatewayId,
      requestedModel,
      actualProvider,
      actualModel,
      resolvedModel,
      providerProjectKeyBucket,
      requestId,
      routeProvenance: route,
      text: completion.text,
      finishReason: completion.finishReason,
      responseId: completion.responseId,
      usage: usageOf(doc),
      outputBudget: outputBudget.budget,
      completionTelemetry: completion.telemetry,
      actualCostUsd: costOf(doc),
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return typedFailure({errorClass: classifyGatewayError(error), reason: safeError(error), provider: gatewayId, model, gatewayId, requestedModel: String(model), actualModel: null, requestId: null, outputBudget: outputBudget.budget, completionTelemetry: error?.completionTelemetry || null, retryAfterMs: Number(error?.retryAfterMs || 0) || null, latencyMs: Date.now() - started});
  }
}
