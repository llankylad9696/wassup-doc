import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { requestJson } from "./http.mjs";
import { observeProviderResponse } from "./provider_rate_limits.mjs";
import { redactSecrets } from "./secret_redaction.mjs";

// This is an isolated preparation path for Agent.Space models that advertise the
// Anthropic Messages protocol. It is deliberately not wired into the Build-1
// production worker pool until a route is explicitly qualified and allowed.
const OFFICIAL_BASE_URL = "https://api.agent.space";
const DISCOVERY_URL = `${OFFICIAL_BASE_URL}/v1/models`;
const MESSAGES_URL = `${OFFICIAL_BASE_URL}/v1/messages`;

const scrub = value => String(redactSecrets(String(value ?? "")));

function loadWorkerPolicy(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "build", "config", "worker_orchestration.json"), "utf8"));
}

function exactModelId(value) {
  const model = String(value || "").trim();
  if (!model || /\//.test(model) || /^(?:opencode-go|local|native|agent-space)[:/]/i.test(model)) return null;
  if (/secret|token|key|cookie|oauth|bearer/i.test(model)) return null;
  return model;
}

function discoveredRows(document) {
  const rows = Array.isArray(document?.data) ? document.data : Array.isArray(document) ? document : [];
  return rows.map(row => {
    const id = exactModelId(row?.id || row?.model || row?.name);
    if (!id) return null;
    const protocols = Array.isArray(row?.protocols) ? row.protocols.map(String) : [];
    return { ...row, id, protocols };
  }).filter(Boolean);
}

function apiError(error, { model = null, endpoint = null } = {}) {
  const wrapped = new Error(scrub(error?.message || error || "Agent.Space Messages request failed"));
  wrapped.status = error?.status ?? error?.statusCode;
  wrapped.statusCode = wrapped.status;
  wrapped.retryAfterMs = error?.retryAfterMs ?? null;
  wrapped.headers = error?.headers || (wrapped.retryAfterMs != null ? { "retry-after": String(Math.max(0, wrapped.retryAfterMs) / 1000) } : {});
  wrapped.body = redactSecrets(error?.responseBody ?? error?.body ?? null);
  wrapped.provider = "agent-space";
  wrapped.model = model;
  wrapped.apiStyle = "messages";
  wrapped.endpoint = endpoint;
  if (wrapped.status === 401 || wrapped.status === 403 || /permission|auth|invalid api key|missing api key/i.test(wrapped.message)) wrapped.retryable = false;
  if (wrapped.status === 429 || /rate.?limit|quota/i.test(wrapped.message)) {
    wrapped.status = 429;
    wrapped.statusCode = 429;
    wrapped.observation = observeProviderResponse({ provider: "agent-space", model, endpoint, status: 429, headers: wrapped.headers, body: wrapped.body, message: wrapped.message });
  }
  return wrapped;
}

function messageText(document) {
  const blocks = Array.isArray(document?.content) ? document.content : [];
  const value = blocks.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("\n").trim();
  if (!value) throw new Error("Agent.Space Messages response has no assistant output");
  return value;
}

function maxOutputFor(row, requested) {
  const providerLimit = Number(row?.maxOutputTokens || row?.max_output_tokens || 128000);
  return Math.max(1, Math.min(Number(requested) || 6000, Number.isFinite(providerLimit) && providerLimit > 0 ? providerLimit : 128000));
}

/**
 * Discover Agent.Space models and retain only the live protocol metadata.
 * Discovery is addressability evidence, not qualification or funding evidence.
 */
export async function discoverAgentSpaceMessagesModels({ root = process.cwd(), requestJsonImpl = requestJson, envLoader = loadEnv } = {}) {
  const policy = loadWorkerPolicy(root);
  const configuredCredential = String(policy?.build1Authority?.agentSpace?.credential || "AGENT_SPACE_API_KEY");
  const env = { ...envLoader(root), ...process.env };
  const key = credential(env, configuredCredential);
  if (!key) return { ok: false, models: [], error: `${configuredCredential} is missing or PENDING`, endpoint: DISCOVERY_URL, provider: "agent-space", apiStyle: "messages" };
  try {
    const document = await requestJsonImpl(DISCOVERY_URL, { method: "GET", headers: { authorization: `Bearer ${key}`, accept: "application/json" } }, Number(policy?.build1Authority?.agentSpace?.discoveryTimeoutMs || 30000), 1);
    const models = discoveredRows(document);
    if (!models.length) return { ok: false, models: [], error: "Agent.Space /v1/models returned no usable models", endpoint: DISCOVERY_URL, provider: "agent-space", apiStyle: "messages" };
    return { ok: true, models, endpoint: DISCOVERY_URL, provider: "agent-space", apiStyle: "messages", requestId: document?.request_id || document?.requestId || null, networkRequests: 1, discoveredAt: new Date().toISOString() };
  } catch (error) {
    throw apiError(error, { endpoint: DISCOVERY_URL });
  }
}

/**
 * Execute exactly one Anthropic Messages request after live model discovery.
 * The caller owns retry/defer policy; this function never performs hidden retries.
 */
export async function executeAgentSpaceMessagesWorker({ root = process.cwd(), model, prompt, requestJsonImpl = requestJson, envLoader = loadEnv, maxTokens = 6000 } = {}) {
  const exactModel = exactModelId(model);
  if (!exactModel) throw new Error("Agent.Space Messages worker requires an exact discovered model id without a provider prefix");
  if (!prompt) throw new Error("executeAgentSpaceMessagesWorker requires prompt");
  const policy = loadWorkerPolicy(root);
  const configuredCredential = String(policy?.build1Authority?.agentSpace?.credential || "AGENT_SPACE_API_KEY");
  const env = { ...envLoader(root), ...process.env };
  const key = credential(env, configuredCredential);
  if (!key) throw new Error(`Agent.Space Messages worker requires ${configuredCredential} in .env`);
  const discovery = await discoverAgentSpaceMessagesModels({ root, requestJsonImpl, envLoader });
  if (!discovery.ok) throw new Error(discovery.error || "Agent.Space model discovery failed");
  const row = discovery.models.find(candidate => candidate.id === exactModel);
  if (!row) throw new Error(`Agent.Space model ${exactModel} was not returned by live discovery`);
  if (!row.protocols.includes("anthropic.messages")) throw new Error(`Agent.Space model ${exactModel} does not advertise anthropic.messages`);
  const endpoint = MESSAGES_URL;
  const body = {
    model: exactModel,
    max_tokens: maxOutputFor(row, maxTokens),
    messages: [{ role: "user", content: String(prompt) }],
  };
  try {
    const document = await requestJsonImpl(endpoint, {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    }, Number(policy?.build1Authority?.agentSpace?.requestTimeoutMs || 150000), 1);
    return {
      value: messageText(document),
      usage: document?.usage || null,
      requestId: document?.id || document?.request_id || document?.requestId || null,
      model: exactModel,
      provider: "agent-space",
      apiStyle: "messages",
      endpoint,
      discoveryRequestId: discovery.requestId || null,
      networkRequests: 2,
    };
  } catch (error) {
    throw apiError(error, { model: exactModel, endpoint });
  }
}

