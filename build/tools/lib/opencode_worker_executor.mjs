import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { requestJson } from "./http.mjs";
import { observeProviderResponse } from "./provider_rate_limits.mjs";
import { admitOutputBudget, normalizeStructuredContract, validateLlmCompletion } from "./llm_limits.mjs";

export const sanitizeSerialized = value => {
  if (Array.isArray(value)) return value.map(sanitizeSerialized);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)/i.test(k) ? "[REDACTED]" : sanitizeSerialized(v)]));
  if (typeof value !== "string") return value;
  return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi, "$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi, "Bearer [REDACTED]");
};
const scrub = value => String(sanitizeSerialized(String(value ?? "")));
const rawModelId = model => String(model || "").replace(/^opencode-go\//, "");
const policy = root => JSON.parse(fs.readFileSync(path.join(root, "build", "config", "worker_orchestration.json"), "utf8"));

function typedWorkerError(message, code = "worker-provider-failure", extra = {}) {
  const error = new Error(String(message || code));
  Object.assign(error, {
    code,
    errorClass: code,
    authoritative: false,
    quarantined: true,
    completionStatus: extra.completionStatus || "rejected-before-dispatch",
    available: false,
    availability: {available: false, status: "unavailable", provider: "opencode-go", reason: code},
    ...extra,
  });
  return error;
}

function apiError(error, {model, apiStyle, endpoint} = {}) {
  const wrapped = new Error(scrub(error?.message || error || "OpenCode Go request failed"));
  wrapped.status = error?.status ?? error?.statusCode;
  wrapped.statusCode = wrapped.status;
  wrapped.code = error?.code || error?.errorClass || "worker-provider-failure";
  wrapped.errorClass = wrapped.code;
  wrapped.retryAfterMs = error?.retryAfterMs ?? null;
  wrapped.headers = wrapped.retryAfterMs != null ? {"retry-after": String(Math.max(0, wrapped.retryAfterMs) / 1000)} : {};
  wrapped.body = sanitizeSerialized(error?.body || null);
  wrapped.outputBudget = error?.outputBudget || null;
  wrapped.completionTelemetry = error?.completionTelemetry || null;
  wrapped.authoritative = false;
  wrapped.quarantined = true;
  wrapped.completionStatus = error?.completionStatus || "non-authoritative";
  wrapped.available = false;
  wrapped.availability = {available: false, status: "unavailable", provider: "opencode-go", model: model || null, reason: wrapped.code};
  wrapped.provider = "opencode-go";
  wrapped.model = model || null;
  wrapped.apiStyle = apiStyle || null;
  wrapped.endpoint = endpoint || null;
  if (wrapped.status === 401 || wrapped.status === 403 || /permission|auth|invalid api key|missing api key/i.test(wrapped.message)) wrapped.retryable = false;
  if (wrapped.status === 429 || /rate.?limit|quota/i.test(wrapped.message)) {
    wrapped.status = 429;
    wrapped.statusCode = 429;
    wrapped.observation = observeProviderResponse({provider:"opencode-go",model,status:429,headers:wrapped.headers,body:wrapped.body});
  }
  return wrapped;
}

function textFromChatResponse(json) {
  const message = json?.choices?.[0]?.message || {};
  const value = message.content || message.reasoning_content || "";
  if (!value) throw typedWorkerError("OpenCode Go chat response has no assistant output", "empty-completion", {completionStatus: "non-authoritative"});
  return typeof value === "string" ? value : JSON.stringify(value);
}

function textFromMessagesResponse(json) {
  const blocks = Array.isArray(json?.content) ? json.content : [];
  const value = blocks.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("\n").trim();
  if (!value) throw typedWorkerError("OpenCode Go messages response has no assistant output", "empty-completion", {completionStatus: "non-authoritative"});
  return value;
}

export function parseOpenCodeEventStream(stdout, stderr = "") {
  const events=[];
  for(const line of String(stdout||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)) {
    let event; try { event=JSON.parse(line); } catch { throw typedWorkerError("malformed OpenCode JSON event stream", "invalid-structured-completion", {completionStatus: "non-authoritative"}); }
    events.push(event);
  }
  const rate=events.find(e=>e.status===429 || e.statusCode===429 || e.error?.status===429 || e.error?.statusCode===429 || ((e.type === "error" || e.event === "error") && /rate.?limit|quota/i.test(JSON.stringify(e))));
  if(rate) { const error=typedWorkerError("OpenCode provider rate limit", "rate-limit", {completionStatus: "non-authoritative"}); error.status=429; error.body=rate; error.observation=observeProviderResponse({provider:"opencode-go",status:429,body:rate,headers:rate.headers||{}}); throw error; }
  const final=events.filter(e=>!/(progress|delta|started|thinking|tool)/i.test(String(e.type||e.event||"")) && (e.final === true || e.type === "assistant" || e.type === "output" || e.role === "assistant" || e.event === "assistant" || e.event === "message")).reverse().find(e=>e.content!=null || e.output!=null || e.message?.content!=null || e.data?.content!=null);
  if(!final) throw typedWorkerError("OpenCode event stream has no final assistant output", "missing-termination", {completionStatus: "non-authoritative"});
  const value=final.output ?? final.content ?? final.message?.content ?? final.data?.content;
  if (value == null || value === "") throw typedWorkerError("OpenCode event stream has no final assistant output", "empty-completion", {completionStatus: "non-authoritative"});
  const completion = validateLlmCompletion({
    response: {text: typeof value === "string" ? value : JSON.stringify(value), finishReason: final.finishReason || final.finish_reason || final.stop_reason, requestId: final.requestId || final.id},
    provider: "opencode-go",
    model: final.model || null,
  });
  if (!completion.ok) throw typedWorkerError(completion.reason, completion.errorClass, {completionTelemetry: completion.telemetry, completionStatus: "non-authoritative"});
  return {value: completion.text, events:events.length, finishReason:completion.finishReason, requestId:completion.requestId, responseId:completion.responseId, completionTelemetry:completion.telemetry};
}

function openCodeImageContent(media = []) {
  if (!Array.isArray(media) || media.length === 0) return null;
  if (media.length > 4) throw typedWorkerError("OpenCode image triage accepts at most four image attachments", "media-count-cap");
  const parts = media.map((item, index) => {
    const mimeType = String(item?.mimeType || "").toLowerCase();
    const base64 = String(item?.base64 || "");
    if (!/^image\/[a-z0-9.+-]+$/i.test(mimeType) || !base64 || !/^[a-z0-9+/]+={0,2}$/i.test(base64))
      throw typedWorkerError(`OpenCode image triage attachment ${index + 1} is not a valid image Base64 payload`, "media-invalid");
    if (Buffer.byteLength(base64, "base64") > 8 * 1024 * 1024)
      throw typedWorkerError(`OpenCode image triage attachment ${index + 1} exceeds the 8 MB safety cap`, "media-size-cap");
    return { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } };
  });
  return parts;
}

export async function executeOpenCodeWorker({root=process.cwd(),model,metadata=null,prompt,media=[],requestJsonImpl=requestJson,maxTokens=16000,responseFormat=null,providerMaxOutputTokens=null,providerContextWindow=null}={}) {
  if (!model) throw typedWorkerError("executeOpenCodeWorker requires model", "worker-input-invalid");
  if (!prompt) throw typedWorkerError("executeOpenCodeWorker requires prompt", "worker-input-invalid");
  const workerPolicy=policy(root), raw=rawModelId(model), normalized=raw.toLowerCase(), localFamilies=(workerPolicy.routing?.localOnlyFamilies||[]).map(value=>String(value).toLowerCase()), family=normalized.split(/[-.]/)[0];
  if (localFamilies.includes(family) || /(?:^|[-./])gpt-6-luna(?:$|[-./])/i.test(raw)) throw typedWorkerError(`OpenCode Go refuses Codex-subscription-only model ${model}; route Luna through the Codex subscription`, "local-subscription-only");
  if ((workerPolicy.routing?.deprecatedModelPrefixes||[]).some(prefix=>normalized.startsWith(String(prefix).toLowerCase()))) throw typedWorkerError(`OpenCode Go refuses deprecated model ${model}`, "provider-deprecated");
  const env=loadEnv(root), key=credential(env,"OPENCODE_API_KEY");
  if(!key) throw typedWorkerError("OpenCode Go worker requires OPENCODE_API_KEY in .env", "credential-missing");
  const apiStyle=metadata?.apiStyle;
  if(!["chat-completions","messages"].includes(apiStyle)) throw typedWorkerError(`OpenCode Go model ${model} has no validated API style`, "api-style-unqualified");
  const base=String(workerPolicy.discovery?.apiBaseUrl||"").replace(/\/$/,"");
  if(!/^https:\/\/opencode\.ai\/zen\/go\/v1$/i.test(base)) throw typedWorkerError("OpenCode Go API base URL is missing or unexpected", "endpoint-unqualified");
  const endpoint=apiStyle==="messages"?`${base}/messages`:`${base}/chat/completions`;
  const headers=apiStyle==="messages"
    ? {"x-api-key":key,"anthropic-version":"2023-06-01","content-type":"application/json"}
    : {authorization:`Bearer ${key}`,"content-type":"application/json"};
  const imageParts = openCodeImageContent(media);
  // MiMo's OpenAI-compatible route accepts standard image_url content parts. Keep the messages
  // transport text-only until a provider-specific image probe exists; callers cannot silently
  // send video/audio through this triage adapter.
  if (imageParts && apiStyle !== "chat-completions") throw typedWorkerError("OpenCode image triage requires a validated chat-completions model", "modality-unqualified");
  const content = imageParts ? [{ type: "text", text: prompt }, ...imageParts] : prompt;
  const structured = normalizeStructuredContract({jsonMode: responseFormat != null, responseFormat});
  if (!structured.ok) throw typedWorkerError(structured.reason, structured.errorClass);
  if (structured.responseFormat && apiStyle === "messages") throw typedWorkerError("OpenCode messages API has no validated native response_format control", "structured-output-rejected");
  const outputBudget = admitOutputBudget({
    requestedOutputTokens: maxTokens,
    providerMaxOutputTokens: providerMaxOutputTokens ?? metadata?.maxOutputTokens ?? null,
    contextWindow: providerContextWindow ?? metadata?.contextWindow ?? metadata?.context ?? null,
    provider: "opencode-go",
    model: raw,
    reservationControl: "max_tokens",
    capacitySource: providerMaxOutputTokens != null ? "caller-authoritative" : metadata?.maxOutputTokens != null ? "catalog-metadata" : null,
  });
  if (!outputBudget.ok) {
    throw typedWorkerError(outputBudget.reason, outputBudget.errorClass, {outputBudget: outputBudget.budget});
  }
  const body=apiStyle==="messages"
    ? {model:raw,max_tokens:outputBudget.providerOutputTokens,messages:[{role:"user",content}]}
    : {model:raw,max_tokens:outputBudget.providerOutputTokens,messages:[{role:"user",content}],...(structured.responseFormat ? {response_format:structured.responseFormat} : {})};
  try {
    // One HTTP attempt only: runModelTask owns provider defer/resume semantics. Generic requestJson
    // retries would otherwise hammer a shared Go subscription before the scheduler can persist reset state.
    const json=await requestJsonImpl(endpoint,{method:"POST",headers,body:JSON.stringify(body)},150000,1);
    const value=apiStyle==="messages"?textFromMessagesResponse(json):textFromChatResponse(json);
    const completion=validateLlmCompletion({
      response: apiStyle==="messages"
        ? {...json, text:value, finishReason:json?.stop_reason, requestId:json?.request_id || json?.id, responseId:json?.id}
        : {...json, text:value, finishReason:json?.choices?.[0]?.finish_reason, requestId:json?.id, responseId:json?.id},
      provider:"opencode-go", model:raw, budget:outputBudget.budget, strictJson:Boolean(structured.responseFormat), responseFormat: structured.responseFormat,
    });
    if (!completion.ok) {
      const error=new Error(completion.reason);
      error.code=completion.errorClass;
      error.outputBudget=outputBudget.budget;
      error.completionTelemetry=completion.telemetry;
      error.quarantined=true;
      error.completionStatus="non-authoritative";
      throw error;
    }
    return {value:completion.text,usage:json?.usage||null,apiStyle,finishReason:completion.finishReason,requestId:completion.requestId,responseId:completion.responseId,outputBudget:outputBudget.budget,completionTelemetry:completion.telemetry};
  } catch (error) {
    throw apiError(error,{model,apiStyle,endpoint});
  }
}
