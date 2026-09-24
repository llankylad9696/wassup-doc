// OmniRoute discovery and bounded engineering-route qualification.
//
// Sol/Luna are architectural engineering lanes; only exact Sol may be selected after positive
// discovery + health + identity checks, and Luna is an explicit non-authoritative fallback.
// Explicitly qualified non-Sol OmniRoute models may be admitted by the broader review policy.
// `auto/*`, `best-coding`, and other router aliases are never acceptable for authoritative work
// because they hide the actual worker identity.
import {request as requestResponse, requestJson} from "./http.mjs";
import {loadEnv, credential} from "./env.mjs";
import {prepareOmniRouteRequest, touchOmniRouteLease} from "./omniroute_lifecycle.mjs";

export const OMNIROUTE_DEFAULT_BASE_URL = "http://localhost:20128/v1";
// OmniRoute's engineering route is a requested combo id.  The proxy deliberately resolves
// that combo to the BluesMinds provider/model below; these are separate identities and both
// must remain in the qualification result.  Never collapse them to an opaque auto alias.
export const OMNIROUTE_SOL_ROUTE = "bluesminds/gpt-5.6-sol";
export const OMNIROUTE_SOL_MODEL = OMNIROUTE_SOL_ROUTE;
export const OMNIROUTE_SOL_RESOLVED_PROVIDER = "bm";
export const OMNIROUTE_SOL_RESOLVED_MODEL = "gpt-5.6-sol";
export const OMNIROUTE_LUNA_MODEL = "aug/gpt5.6-luna";
export const OMNIROUTE_CONTRACT = "omniroute-exact-sol-qualification-v1";
export const OMNIROUTE_SOL_PURPOSE = "architecture-escalation";

const text = value => String(value ?? "").trim();
const baseUrl = value => text(value || OMNIROUTE_DEFAULT_BASE_URL).replace(/\/$/, "");
const routeId = value => text(value).toLowerCase();
const exactSol = value => routeId(value) === OMNIROUTE_SOL_MODEL;
const engineeringOnly = value => [OMNIROUTE_SOL_MODEL, OMNIROUTE_LUNA_MODEL].includes(routeId(value));
const aliasRoute = value => /^(?:auto(?:\/|$)|automatic(?:\/|$)|router(?:\/|$)|best-coding(?:\/|$)|best_coding(?:\/|$))/i.test(text(value));

function trustedBase(value) {
  const candidate = baseUrl(value);
  return candidate === OMNIROUTE_DEFAULT_BASE_URL ? candidate : null;
}

function destination(root, base) {
  // OMNIROUTE_URL is intentionally not consulted: the local loopback URL is a trust anchor and
  // must not be overridden into a remote destination carrying OMNIROUTE_KEY.
  const candidate = base == null ? OMNIROUTE_DEFAULT_BASE_URL : base;
  const endpoint = trustedBase(candidate);
  return endpoint ? {ok: true, endpoint} : {ok: false, endpoint: baseUrl(candidate), errorClass: "untrusted-destination"};
}

function envValue(root, name) {
  const env = {...loadEnv(root), ...process.env};
  return credential(env, name);
}

export function classifyOmniRouteError(error) {
  const status = Number(error?.status || error?.cause?.status || 0);
  const message = text(error?.message || error);
  if (error?.code === "OMNIROUTE_KEY_MISSING") return "credential-missing";
  if (status === 401 || status === 403 || /unauthori[sz]|invalid.*key|authentication/i.test(message)) return "auth-failed";
  if (status === 404 || /not found|unknown model/i.test(message)) return "route-missing";
  if (status === 429 || /rate.?limit|quota|too many requests/i.test(message)) return "rate-limit";
  if (status >= 500 || /timeout|fetch failed|socket|network|eof|exited with code/i.test(message)) return "provider-unavailable";
  if (status >= 400) return "request-invalid";
  return "provider-error";
}

function requestHeaders(key) {
  return {authorization: `Bearer ${key}`, "content-type": "application/json"};
}

export function parseOmniRouteSse(raw) {
  const source = text(raw);
  if (!source) return null;
  try { return JSON.parse(source); } catch { /* OmniRoute's normal stream form follows. */ }
  const chunks = [];
  const metadata = {};
  for (const line of source.split(/\r?\n/)) {
    const value = line.replace(/^data:\s?/, "").trim();
    if (!value) continue;
    // OmniRoute emits the resolved provider/model as SSE comment metadata, e.g.
    // `: x-omniroute-provider=bm`.  These comments are intentionally parsed only for
    // the two exact identity keys; no free-form comment can influence route qualification.
    if (value.startsWith(":")) {
      const match = value.slice(1).trim().match(/^x-omniroute-(provider|model)\s*=\s*(.+)$/i);
      if (match) metadata[match[1].toLowerCase()] = text(match[2]);
      continue;
    }
    if (value === "[DONE]") continue;
    try { chunks.push(JSON.parse(value)); } catch { /* malformed lines are ignored; no chunks means failure */ }
  }
  if (!chunks.length) return null;
  let content = "", id = null, model = null, usage = null, finishReason = null;
  for (const chunk of chunks) {
    id ||= chunk?.id || null;
    model ||= chunk?.model || null;
    const delta = chunk?.choices?.[0]?.delta?.content;
    if (typeof delta === "string") content += delta;
    const message = chunk?.choices?.[0]?.message?.content;
    if (!content && typeof message === "string") content = message;
    finishReason ||= chunk?.choices?.[0]?.finish_reason || null;
    if (chunk?.usage && typeof chunk.usage === "object") usage = chunk.usage;
  }
  return {
    id,
    model,
    choices: [{index: 0, message: {role: "assistant", content}, finish_reason: finishReason || "stop"}],
    ...(usage ? {usage} : {}),
    ...(Object.keys(metadata).length ? {metadata: {provider: metadata.provider || null, model: metadata.model || null}} : {}),
  };
}

async function requestOmniRouteCompletion(endpoint, options, timeoutMs, request) {
  if (request !== requestJson) {
    const result = await request(endpoint, options, timeoutMs, 1);
    // Test/injected seams may return response metadata next to the decoded payload.  Keep this
    // seam explicit so identity tests exercise the same requested-vs-resolved checks as live SSE.
    if (result && result.payload && typeof result.payload === "object") {
      return {payload: result.payload, headers: result.headers || result.responseHeaders || {}};
    }
    return {payload: result, headers: result?.headers || result?.responseHeaders || {}};
  }
  const body = JSON.parse(String(options.body || "{}"));
  body.stream = true;
  const response = await requestResponse(endpoint, {
    ...options,
    headers: {...(options.headers || {}), accept: "text/event-stream"},
    body: JSON.stringify(body),
  }, timeoutMs);
  const parsed = parseOmniRouteSse(await response.text());
  if (!parsed) throw new Error("OmniRoute returned an empty or malformed SSE response");
  return {payload: parsed, headers: response.headers};
}

function headerValue(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") return text(headers.get(name) || headers.get(name.toLowerCase()));
  const wanted = String(name).toLowerCase();
  const entry = Object.entries(headers).find(([key]) => String(key).toLowerCase() === wanted);
  return text(entry?.[1]);
}

function resolvedIdentity(payload, headers) {
  const metadata = payload?.metadata || payload?.meta || {};
  return {
    provider: headerValue(headers, "x-omniroute-provider") || text(payload?.provider || metadata.provider),
    model: headerValue(headers, "x-omniroute-model") || text(payload?.resolvedModel || metadata.model || payload?.model),
  };
}

function missingKey() {
  return Object.assign(new Error("OMNIROUTE_KEY is missing or PENDING"), {code: "OMNIROUTE_KEY_MISSING"});
}

/** Discover the router catalog without selecting an opaque alias. */
export async function discoverOmniRouteModels({root = process.cwd(), base = null, request = requestJson, timeoutMs = 10_000} = {}) {
  const key = envValue(root, "OMNIROUTE_KEY");
  const target = destination(root, base);
  const endpoint = `${target.endpoint}/models`;
  if (!target.ok) return {ok: false, status: "rejected", errorClass: target.errorClass, endpoint, models: []};
  if (!key) return {ok: false, status: "unavailable", errorClass: "credential-missing", endpoint, models: []};
  const realNetwork = request === requestJson;
  let attempted = false;
  try {
    if (realNetwork) await prepareOmniRouteRequest({root, base: target.endpoint});
    attempted = true;
    const payload = await request(endpoint, {method: "GET", headers: requestHeaders(key)}, timeoutMs, 1);
    const models = [...new Set((Array.isArray(payload?.data) ? payload.data : []).map(row => text(row?.id)).filter(Boolean))].sort();
    return {
      ok: true,
      status: "ok",
      endpoint,
      models,
      catalogCount: models.length,
      exactSolDiscovered: models.includes(OMNIROUTE_SOL_MODEL),
      lunaDiscovered: models.includes(OMNIROUTE_LUNA_MODEL),
      forbiddenAliases: models.filter(aliasRoute),
      contract: OMNIROUTE_CONTRACT,
    };
  } catch (error) {
    return {ok: false, status: "unavailable", endpoint, models: [], errorClass: classifyOmniRouteError(error), error: text(error.message)};
  } finally {
    if (realNetwork && attempted) touchOmniRouteLease(root);
  }
}

/** Probe only the exact Sol identifier.  A missing/rewritten response model fails identity. */
export async function probeExactSolRoute({root = process.cwd(), base = null, request = requestJson, timeoutMs = 20_000, model = OMNIROUTE_SOL_MODEL} = {}) {
  const key = envValue(root, "OMNIROUTE_KEY");
  const target = destination(root, base);
  const endpoint = `${target.endpoint}/chat/completions`;
  if (!target.ok) return {ok: false, status: "rejected", endpoint, model, errorClass: target.errorClass, identityVerified: false, health: false};
  if (!key) return {ok: false, status: "unavailable", endpoint, model, errorClass: "credential-missing", identityVerified: false, health: false};
  if (!exactSol(model)) return {ok: false, status: "rejected", endpoint, model, errorClass: "opaque-model-rejected", identityVerified: false, health: false};
  const started = Date.now();
  const realNetwork = request === requestJson;
  let attempted = false;
  try {
    if (realNetwork) await prepareOmniRouteRequest({root, base: target.endpoint});
    attempted = true;
    const completion = await requestOmniRouteCompletion(endpoint, {
      method: "POST",
      headers: requestHeaders(key),
      body: JSON.stringify({model: OMNIROUTE_SOL_MODEL, messages: [{role: "system", content: "Reply with exactly SOL_HEALTH_OK."}, {role: "user", content: "health"}], temperature: 0, max_tokens: 8, stream: true}),
    }, timeoutMs, request);
    const payload = completion.payload || {};
    const resolved = resolvedIdentity(payload, completion.headers);
    const actualProvider = resolved.provider || null;
    const actualModel = resolved.model || null;
    const content = text(payload?.choices?.[0]?.message?.content);
    const identityMissing = !actualProvider || !actualModel;
    const identityVerified = !identityMissing
      && actualProvider === OMNIROUTE_SOL_RESOLVED_PROVIDER
      && actualModel === OMNIROUTE_SOL_RESOLVED_MODEL;
    const identityError = identityMissing ? "resolved-provider-missing" : (identityVerified ? null : "resolved-provider-mismatch");
    const health = content === "SOL_HEALTH_OK";
    return {
      ok: identityVerified && health,
      status: identityVerified && health ? "qualified" : "rejected",
      endpoint,
      route: OMNIROUTE_SOL_ROUTE,
      model: OMNIROUTE_SOL_MODEL,
      requestedModel: OMNIROUTE_SOL_MODEL,
      actualProvider,
      actualModel,
      resolvedProvider: actualProvider,
      resolvedModel: actualModel,
      identityVerified,
      health,
      latencyMs: Date.now() - started,
      errorClass: identityError || (health ? null : "health-response-invalid"),
    };
  } catch (error) {
    return {ok: false, status: "unavailable", endpoint, route: OMNIROUTE_SOL_ROUTE, model: OMNIROUTE_SOL_MODEL, requestedModel: OMNIROUTE_SOL_MODEL, actualProvider: null, actualModel: null, resolvedProvider: null, resolvedModel: null, identityVerified: false, health: false, latencyMs: Date.now() - started, errorClass: classifyOmniRouteError(error), error: text(error.message)};
  } finally {
    if (realNetwork && attempted) touchOmniRouteLease(root);
  }
}

/** Qualify the exact Sol route; discovery and health are both required. */
export async function qualifyExactSolRoute({root = process.cwd(), base = null, request = requestJson, timeoutMs = 20_000} = {}) {
  const discovery = await discoverOmniRouteModels({root, base, request, timeoutMs: Math.min(timeoutMs, 10_000)});
  if (!discovery.ok || !discovery.exactSolDiscovered) return {ok: false, status: "unavailable", reason: discovery.ok ? "exact Sol model is not in the current catalog" : discovery.errorClass, discovery, probe: null, contract: OMNIROUTE_CONTRACT};
  const probe = await probeExactSolRoute({root, base, request, timeoutMs});
  return {ok: probe.ok, status: probe.ok ? "qualified" : probe.status, reason: probe.ok ? null : probe.errorClass, discovery, probe, contract: OMNIROUTE_CONTRACT};
}

/** Resolve an architectural engineering route.  Never returns an opaque auto alias. */
export async function resolveEngineeringRoute({root = process.cwd(), base = null, request = requestJson, authoritative = true, qualify = qualifyExactSolRoute, fallbackModel = OMNIROUTE_LUNA_MODEL} = {}) {
  const qualification = await qualify({root, base, request});
  if (qualification.ok) {
    const probe = qualification.probe || {};
    return {
      ok: true,
      provider: "omniroute",
      model: OMNIROUTE_SOL_MODEL,
      route: OMNIROUTE_SOL_ROUTE,
      requestedModel: OMNIROUTE_SOL_MODEL,
      resolvedProvider: probe.resolvedProvider || probe.actualProvider || null,
      resolvedModel: probe.resolvedModel || probe.actualModel || null,
      authoritative: Boolean(authoritative),
      qualification,
      fallback: null,
    };
  }
  const fallbackAllowed = !aliasRoute(fallbackModel) && routeId(fallbackModel) === OMNIROUTE_LUNA_MODEL;
  if (!fallbackAllowed) return {ok: false, provider: "omniroute", model: null, authoritative: false, reason: "no-qualified-lane", qualification, fallback: null};
  return {ok: true, provider: "omniroute", model: OMNIROUTE_LUNA_MODEL, route: OMNIROUTE_LUNA_MODEL, requestedModel: OMNIROUTE_LUNA_MODEL, resolvedProvider: null, resolvedModel: null, authoritative: false, reason: "exact-sol-unavailable", qualification, fallback: {model: OMNIROUTE_LUNA_MODEL, lane: "engineering", authoritative: false}};
}

export function authoritativeReviewRouteAllowed({provider, model} = {}) {
  // Sol/Luna are engineering lanes, not S15 reviewer authorities. Explicitly qualified visual
  // models served by OmniRoute may review media; opaque aliases and architectural models cannot.
  const normalizedModel = text(model);
  return Boolean(normalizedModel) && !aliasRoute(normalizedModel) && !engineeringOnly(normalizedModel);
}

export function omniRouteMayAuthorMediaReview({model} = {}) { return authoritativeReviewRouteAllowed({provider: "omniroute", model}); }
