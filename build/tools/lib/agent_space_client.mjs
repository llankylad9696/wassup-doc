import crypto from "node:crypto";
import {request, requestJson} from "./http.mjs";
import {credential} from "./env.mjs";
import {extractJsonPayload} from "./claude_local_client.mjs";

export const AGENT_SPACE_BASE_URL = "https://api.agent.space/v1";
export const ASTRA_MODEL = "gpt-6-astra";
export const AGENT_SPACE_IMAGE_MODELS = ["gpt-image-2.5-flare", "gpt-image-2"];

const clean = value => String(value ?? "").trim();
const asNumber = (value, fallback = 0) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : fallback;

function authError() {
  const error = new Error("AGENT_SPACE_API_KEY is missing or PENDING");
  error.code = "agent-space-auth-required";
  error.errorClass = "agent-space-auth-required";
  return error;
}

function usageFrom(value = {}) {
  const hasUsage = ["input_tokens", "prompt_tokens", "inputTokens", "output_tokens", "completion_tokens", "outputTokens", "total_tokens", "totalTokens"].some(key => value?.[key] != null);
  if (!hasUsage) return {available: false};
  const promptTokens = asNumber(value.input_tokens ?? value.prompt_tokens ?? value.inputTokens);
  const completionTokens = asNumber(value.output_tokens ?? value.completion_tokens ?? value.outputTokens);
  return {
    promptTokens,
    completionTokens,
    totalTokens: asNumber(value.total_tokens ?? value.totalTokens, promptTokens + completionTokens),
    thoughtsTokens: asNumber(value.reasoning_tokens ?? value.reasoningTokens), available: true,
  };
}

function responseText(response) {
  if (typeof response?.output_text === "string") return response.output_text;
  const parts = [];
  for (const item of response?.output || []) {
    for (const content of item?.content || []) {
      if (typeof content?.text === "string") parts.push(content.text);
      else if (typeof content?.output_text === "string") parts.push(content.output_text);
    }
  }
  if (parts.length) return parts.join("");
  if (typeof response?.text === "string") return response.text;
  return "";
}

function responseBody({systemText = "", userText = "", model, maxOutputTokens, responseFormat = null, reasoningEffort = null} = {}) {
  const input = [];
  if (clean(systemText)) input.push({role: "system", content: [{type: "input_text", text: String(systemText)}]});
  input.push({role: "user", content: [{type: "input_text", text: String(userText || "")} ]});
  const body = {model, input, max_output_tokens: maxOutputTokens};
  if (responseFormat) body.text = {format: responseFormat};
  if (reasoningEffort) body.reasoning = {effort: reasoningEffort};
  return body;
}

export function normalizeAgentSpaceResponse(response, {jsonMode = false, model = ASTRA_MODEL} = {}) {
  const rawText = responseText(response);
  if (!rawText.trim()) throw Object.assign(new Error("Agent.Space returned an empty response"), {code: "agent-space-empty-response", errorClass: "agent-space-empty-response"});
  const text = jsonMode ? extractJsonPayload(rawText) : rawText.trim();
  return {
    text,
    modelUsed: clean(response?.model || model),
    finishReason: clean(response?.finish_reason || response?.finishReason || response?.status) || "completed",
    usage: usageFrom(response?.usage),
    requestId: clean(response?.id || response?.request_id),
    responseId: clean(response?.id || response?.response_id),
  };
}

// A flat 120 s timed out Astra's 16k-token S09 media plan twice (241 s, no response; 2026-09-27). Long outputs need
// time proportional to the budget: 2 min floor plus ~50 ms per output token (16k tokens: ~15 min), 30 min cap.
export function agentSpaceTextTimeoutMs(maxOutputTokens = 4096) {
  return Math.min(30 * 60 * 1000, Math.max(120000, 120000 + Math.round((Number(maxOutputTokens) || 0) * 50)));
}

/** Direct OpenAI Responses-compatible Astra call. No Codex CLI is used for gpt-6-* models. */
export async function callAgentSpaceText({
  env = process.env, baseUrl = AGENT_SPACE_BASE_URL, apiKey = null, model = ASTRA_MODEL,
  systemText = "", userText = "", jsonMode = false, maxOutputTokens = 4096,
  responseFormat = null, requestJsonImpl = requestJson, timeoutMs = null, maxAttempts = 2, reasoningEffort = null,
} = {}) {
  const key = clean(apiKey || credential(env, "AGENT_SPACE_API_KEY"));
  timeoutMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : agentSpaceTextTimeoutMs(maxOutputTokens);
  if (!key || /^PENDING$/i.test(key)) throw authError();
  let response;
  try {
    response = await requestJsonImpl(`${String(baseUrl).replace(/\/$/, "")}/responses`, {
      method: "POST",
      headers: {authorization: `Bearer ${key}`, "content-type": "application/json"},
      body: JSON.stringify(responseBody({systemText, userText, model, maxOutputTokens, responseFormat, reasoningEffort})),
    }, timeoutMs, Math.max(1, Math.min(2, Number(maxAttempts) || 2)));
  } catch (error) {
    const status = Number(error?.status || 0);
    if (status === 401 || status === 403) { error.code = "agent-space-auth-required"; error.errorClass = error.code; }
    else if (status === 402) { error.code = "agent-space-quota-exhausted"; error.errorClass = error.code; error.normalizedCode="QUOTA_EXHAUSTED"; error.retryable = false; }
    else if (status === 429) { error.code = "agent-space-rate-limit"; error.errorClass = error.code; error.normalizedCode="RATE_LIMIT"; error.retryable = true; }
    else if (!error.code) { error.code = status >= 500 ? "agent-space-unavailable" : "agent-space-error"; error.errorClass = error.code; }
    throw error;
  }
  return normalizeAgentSpaceResponse(response, {jsonMode, model});
}

function imageBytesFromResponse(response) {
  const row = response?.data?.[0] || response?.images?.[0] || response?.result?.data?.[0] || response?.result || response;
  const b64 = row?.b64_json || row?.base64 || row?.bytes;
  if (b64) return Buffer.from(String(b64).replace(/^data:[^;]+;base64,/, ""), "base64");
  return null;
}

/** Generate one image, preferring gpt-image-2.5 then gpt-image-2, and return bytes only. */
export async function generateAgentSpaceImage({
  env = process.env, baseUrl = AGENT_SPACE_BASE_URL, apiKey = null, models = AGENT_SPACE_IMAGE_MODELS,
  prompt, size = "1024x1024", quality = "high", background = undefined,
  requestJsonImpl = requestJson, requestImpl = request, timeoutMs = 180000,
  maxAttempts = 2,
} = {}) {
  const key = clean(apiKey || credential(env, "AGENT_SPACE_API_KEY"));
  if (!key || /^PENDING$/i.test(key)) throw authError();
  let lastError = null, attempts = 0;
  for (const model of [...new Set(models.map(clean).filter(Boolean))]) {
    attempts += 1;
    const body = {model, prompt: String(prompt || ""), n: 1, size, quality};
    if (background !== undefined) body.background = background;
    try {
      const response = await requestJsonImpl(`${String(baseUrl).replace(/\/$/, "")}/images/generations`, {
        method: "POST",
        headers: {authorization: `Bearer ${key}`, "content-type": "application/json"},
        body: JSON.stringify(body),
      }, timeoutMs, Math.max(1, Math.min(2, Number(maxAttempts) || 2)));
      let bytes = imageBytesFromResponse(response);
      const row = response?.data?.[0] || response?.images?.[0] || response?.result?.data?.[0] || response?.result || {};
      if (!bytes && row?.url) {
        const imageResponse = await requestImpl(row.url, {method: "GET"}, timeoutMs);
        bytes = Buffer.from(await imageResponse.arrayBuffer());
      }
      if (!bytes?.length) throw Object.assign(new Error("Agent.Space image response contained no PNG/JPEG bytes or URL"), {code: "agent-space-image-empty", errorClass: "agent-space-image-empty"});
      return {
        bytes, mimeType: clean(row?.mime_type || row?.mimeType) || "image/png", modelUsed: model,
        requestId: clean(response?.id || response?.request_id), responseId: clean(response?.id || response?.response_id),
        finishReason: "completed", usage: usageFrom(response?.usage), attempts,
      };
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      const retryable = status === 408 || status === 409 || status === 429 || status >= 500 || /unavailable|timeout|temporar/i.test(String(error?.message || ""));
      if (!retryable && (status === 401 || status === 403)) { error.code = "agent-space-auth-required"; error.errorClass = error.code; throw error; }
      if (!retryable && attempts >= models.length) throw error;
    }
  }
  lastError ||= new Error("Agent.Space image generation failed");
  lastError.code ||= "agent-space-image-unavailable";
  lastError.errorClass ||= lastError.code;
  lastError.retryable = true;
  lastError.attempts = attempts;
  throw lastError;
}

export function imageRequestSha256({prompt, model, size, quality, background} = {}) {
  return crypto.createHash("sha256").update(JSON.stringify({prompt, model, size, quality, background: background ?? null})).digest("hex");
}

export function agentSpaceErrorEnvelope(error, {model = ASTRA_MODEL} = {}) {
  const errorClass = clean(error?.errorClass || error?.code || "agent-space-error");
  return {
    ok: false, errorClass, code: errorClass, reason: clean(error?.message || errorClass),
    provider: "agent-space", model, retryable: Boolean(error?.retryable),
    retryAfterMs: error?.retryAfterMs || null, retryAfterAt: error?.retryAfterAt || null,
  };
}
