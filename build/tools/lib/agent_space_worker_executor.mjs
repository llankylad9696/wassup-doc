import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { requestJson } from "./http.mjs";
import { observeProviderResponse } from "./provider_rate_limits.mjs";
import { redactSecrets } from "./secret_redaction.mjs";

export const sanitizeSerialized = redactSecrets;

function scrub(value) {
  return String(sanitizeSerialized(String(value ?? "")));
}

function loadWorkerPolicy(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "build", "config", "worker_orchestration.json"), "utf8"));
}

function agentSpaceConfig(root) {
  const config = loadWorkerPolicy(root)?.build1Authority?.agentSpace || {};
  const baseUrl = String(config.baseUrl || "").replace(/\/$/, "");
  const modelsUrl = String(config.modelsUrl || `${baseUrl}/models`);
  if (!/^https:\/\/api\.agent\.space\/v1$/i.test(baseUrl)) throw new Error("Agent.Space API base URL is missing or unexpected");
  if (!/^https:\/\/api\.agent\.space\/v1\/models$/i.test(modelsUrl)) throw new Error("Agent.Space model discovery URL is missing or unexpected");
  if (String(config.wireApi || "").toLowerCase() !== "responses") throw new Error("Agent.Space worker requires the OpenAI Responses protocol");
  return { ...config, baseUrl, modelsUrl, credential: String(config.credential || "AGENT_SPACE_API_KEY") };
}

function exactModelId(value) {
  const model = String(value || "").trim();
  if (!model || /\//.test(model) || /^(?:opencode-go|local|native|agent-space)[:/]/i.test(model)) return null;
  if (/secret|token|key|cookie|oauth|bearer/i.test(model)) return null;
  return model;
}

function discoveredRows(document) {
  const rows = Array.isArray(document?.data) ? document.data : Array.isArray(document) ? document : [];
  return rows
    .map(row => {
      const id = exactModelId(row?.id || row?.model || row?.name);
      if (!id) return null;
      const protocols = Array.isArray(row?.protocols) ? row.protocols.map(String) : [];
      return { ...row, id, protocols };
    })
    .filter(Boolean);
}

function apiError(error, { model = null, endpoint = null } = {}) {
  const wrapped = new Error(scrub(error?.message || error || "Agent.Space request failed"));
  wrapped.status = error?.status ?? error?.statusCode;
  wrapped.statusCode = wrapped.status;
  wrapped.retryAfterMs = error?.retryAfterMs ?? null;
  wrapped.headers = error?.headers || (wrapped.retryAfterMs != null ? { "retry-after": String(Math.max(0, wrapped.retryAfterMs) / 1000) } : {});
  wrapped.body = sanitizeSerialized(error?.responseBody ?? error?.body ?? null);
  wrapped.provider = "agent-space";
  wrapped.model = model;
  wrapped.apiStyle = "responses";
  wrapped.endpoint = endpoint;
  if (wrapped.status === 401 || wrapped.status === 403 || /permission|auth|invalid api key|missing api key/i.test(wrapped.message)) wrapped.retryable = false;
  if (wrapped.status === 429 || /rate.?limit|quota/i.test(wrapped.message)) {
    wrapped.status = 429;
    wrapped.statusCode = 429;
    wrapped.observation = observeProviderResponse({ provider: "agent-space", model, endpoint, status: 429, headers: wrapped.headers, body: wrapped.body, message: wrapped.message });
  }
  return wrapped;
}

function responseText(document) {
  if (typeof document?.output_text === "string" && document.output_text.trim()) return document.output_text.trim();
  const parts = [];
  for (const item of Array.isArray(document?.output) ? document.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) {
      if ((content?.type === "output_text" || content?.type === "text") && typeof content.text === "string") parts.push(content.text);
    }
  }
  const value = parts.join("\n").trim();
  if (!value) throw new Error("Agent.Space Responses response has no assistant output");
  return value;
}

function modelCapabilities(row) {
  const efforts = row?.reasoningEfforts || row?.reasoning_efforts || row?.capabilities?.reasoningEfforts || row?.capabilities?.reasoning_efforts;
  return Array.isArray(efforts) ? efforts.map(String) : [];
}

export async function discoverAgentSpaceModels({ root = process.cwd(), requestJsonImpl = requestJson, envLoader = loadEnv } = {}) {
  const config = agentSpaceConfig(root);
  const env = { ...envLoader(root), ...process.env };
  const key = credential(env, config.credential);
  if (!key) return { ok: false, models: [], error: `${config.credential} is missing or PENDING`, endpoint: config.modelsUrl, provider: "agent-space" };
  try {
    const document = await requestJsonImpl(config.modelsUrl, { method: "GET", headers: { authorization: `Bearer ${key}`, accept: "application/json" } }, Number(config.discoveryTimeoutMs || 30000), 1);
    const models = discoveredRows(document);
    if (!models.length) return { ok: false, models: [], error: "Agent.Space /v1/models returned no usable models", endpoint: config.modelsUrl, provider: "agent-space" };
    return { ok: true, models, endpoint: config.modelsUrl, provider: "agent-space", requestId: document?.request_id || document?.requestId || null, networkRequests: 1, discoveredAt: new Date().toISOString() };
  } catch (error) {
    throw apiError(error, { endpoint: config.modelsUrl });
  }
}

export async function executeAgentSpaceWorker({ root = process.cwd(), model, prompt, requestJsonImpl = requestJson, envLoader = loadEnv, maxOutputTokens = 6000, reasoningEffort = null } = {}) {
  const config = agentSpaceConfig(root);
  const exactModel = exactModelId(model);
  if (!exactModel) throw new Error("Agent.Space worker requires an exact discovered model id without a provider prefix");
  if (!prompt) throw new Error("executeAgentSpaceWorker requires prompt");
  const env = { ...envLoader(root), ...process.env };
  const key = credential(env, config.credential);
  if (!key) throw new Error(`Agent.Space worker requires ${config.credential} in .env`);
  const discovery = await discoverAgentSpaceModels({ root, requestJsonImpl, envLoader });
  if (!discovery.ok) throw new Error(discovery.error || "Agent.Space model discovery failed");
  const row = discovery.models.find(candidate => candidate.id === exactModel);
  if (!row) throw new Error(`Agent.Space model ${exactModel} was not returned by live discovery`);
  if (!row.protocols.includes("openai.responses")) throw new Error(`Agent.Space model ${exactModel} does not advertise openai.responses`);
  const efforts = modelCapabilities(row);
  if (reasoningEffort != null && (!efforts.length || !efforts.includes(String(reasoningEffort)))) throw new Error(`Agent.Space model ${exactModel} has no verified reasoning effort ${reasoningEffort}`);
  const endpoint = `${config.baseUrl}/responses`;
  const body = {
    model: exactModel,
    input: String(prompt),
    max_output_tokens: Math.max(1, Math.min(Number(maxOutputTokens) || 6000, Number(row.maxOutputTokens || row.max_output_tokens || 128000))),
    ...(reasoningEffort != null ? { reasoning: { effort: String(reasoningEffort) } } : {}),
  };
  try {
    const document = await requestJsonImpl(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }, Number(config.requestTimeoutMs || 150000), 1);
    return {
      value: responseText(document),
      usage: document?.usage || null,
      requestId: document?.id || document?.request_id || document?.requestId || null,
      model: exactModel,
      provider: "agent-space",
      apiStyle: "responses",
      endpoint,
      discoveryRequestId: discovery.requestId || null,
      networkRequests: 2,
    };
  } catch (error) {
    throw apiError(error, { model: exactModel, endpoint });
  }
}
