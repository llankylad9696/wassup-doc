import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./env.mjs";
import { requestJson } from "./http.mjs";
import { observeProviderResponse } from "./provider_rate_limits.mjs";

export const sanitizeSerialized = value => {
  if (Array.isArray(value)) return value.map(sanitizeSerialized);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, /(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)/i.test(k) ? "[REDACTED]" : sanitizeSerialized(v)]));
  if (typeof value !== "string") return value;
  return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi, "$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi, "Bearer [REDACTED]");
};
const scrub = value => String(sanitizeSerialized(String(value ?? "")));
const rawModelId = model => String(model || "").replace(/^opencode-go\//, "");
const policy = root => JSON.parse(fs.readFileSync(path.join(root, "build", "config", "worker_orchestration.json"), "utf8"));

function apiError(error, {model, apiStyle, endpoint} = {}) {
  const wrapped = new Error(scrub(error?.message || error || "OpenCode Go request failed"));
  wrapped.status = error?.status ?? error?.statusCode;
  wrapped.statusCode = wrapped.status;
  wrapped.retryAfterMs = error?.retryAfterMs ?? null;
  wrapped.headers = wrapped.retryAfterMs != null ? {"retry-after": String(Math.max(0, wrapped.retryAfterMs) / 1000)} : {};
  wrapped.body = sanitizeSerialized(error?.body || null);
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
  if (!value) throw new Error("OpenCode Go chat response has no assistant output");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function textFromMessagesResponse(json) {
  const blocks = Array.isArray(json?.content) ? json.content : [];
  const value = blocks.filter(block => block?.type === "text" && typeof block.text === "string").map(block => block.text).join("\n").trim();
  if (!value) throw new Error("OpenCode Go messages response has no assistant output");
  return value;
}

export function parseOpenCodeEventStream(stdout, stderr = "") {
  const events=[];
  for(const line of String(stdout||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)) {
    let event; try { event=JSON.parse(line); } catch { throw new Error("malformed OpenCode JSON event stream"); }
    events.push(event);
  }
  const rate=events.find(e=>e.status===429 || e.statusCode===429 || e.error?.status===429 || e.error?.statusCode===429 || ((e.type === "error" || e.event === "error") && /rate.?limit|quota/i.test(JSON.stringify(e))));
  if(rate) { const error=new Error("OpenCode provider rate limit"); error.status=429; error.body=rate; error.observation=observeProviderResponse({provider:"opencode-go",status:429,body:rate,headers:rate.headers||{}}); throw error; }
  const final=events.filter(e=>!/(progress|delta|started|thinking|tool)/i.test(String(e.type||e.event||"")) && (e.final === true || e.type === "assistant" || e.type === "output" || e.role === "assistant" || e.event === "assistant" || e.event === "message")).reverse().find(e=>e.content!=null || e.output!=null || e.message?.content!=null || e.data?.content!=null);
  if(!final) throw new Error("OpenCode event stream has no final assistant output");
  const value=final.output ?? final.content ?? final.message?.content ?? final.data?.content;
  if (value == null || value === "") throw new Error("OpenCode event stream has no final assistant output");
  return {value, events:events.length};
}

function openCodeImageContent(media = []) {
  if (!Array.isArray(media) || media.length === 0) return null;
  if (media.length > 4) throw new Error("OpenCode image triage accepts at most four image attachments");
  const parts = media.map((item, index) => {
    const mimeType = String(item?.mimeType || "").toLowerCase();
    const base64 = String(item?.base64 || "");
    if (!/^image\/[a-z0-9.+-]+$/i.test(mimeType) || !base64 || !/^[a-z0-9+/]+={0,2}$/i.test(base64))
      throw new Error(`OpenCode image triage attachment ${index + 1} is not a valid image Base64 payload`);
    if (Buffer.byteLength(base64, "base64") > 8 * 1024 * 1024)
      throw new Error(`OpenCode image triage attachment ${index + 1} exceeds the 8 MB safety cap`);
    return { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } };
  });
  return parts;
}

export async function executeOpenCodeWorker({root=process.cwd(),model,metadata=null,prompt,media=[],requestJsonImpl=requestJson,maxTokens=16000,responseFormat=null}={}) {
  if (!model) throw new Error("executeOpenCodeWorker requires model");
  if (!prompt) throw new Error("executeOpenCodeWorker requires prompt");
  const workerPolicy=policy(root), raw=rawModelId(model), localFamilies=(workerPolicy.routing?.localOnlyFamilies||[]).map(value=>String(value).toLowerCase()), family=raw.toLowerCase().split(/[-.]/)[0];
  if (localFamilies.includes(family) || /(?:^|[-./])gpt-5\.6-luna(?:$|[-./])/i.test(raw)) throw new Error(`OpenCode Go refuses local-subscription-only model ${model}; route Luna through the local subscription`);
  const env=loadEnv(root), key=credential(env,"OPENCODE_API_KEY");
  if(!key) throw new Error("OpenCode Go worker requires OPENCODE_API_KEY in .env");
  const apiStyle=metadata?.apiStyle;
  if(!["chat-completions","messages"].includes(apiStyle)) throw new Error(`OpenCode Go model ${model} has no validated API style`);
  const base=String(workerPolicy.discovery?.apiBaseUrl||"").replace(/\/$/,"");
  if(!/^https:\/\/opencode\.ai\/zen\/go\/v1$/i.test(base)) throw new Error("OpenCode Go API base URL is missing or unexpected");
  const endpoint=apiStyle==="messages"?`${base}/messages`:`${base}/chat/completions`;
  const headers=apiStyle==="messages"
    ? {"x-api-key":key,"anthropic-version":"2023-06-01","content-type":"application/json"}
    : {authorization:`Bearer ${key}`,"content-type":"application/json"};
  const imageParts = openCodeImageContent(media);
  // MiMo's OpenAI-compatible route accepts standard image_url content parts. Keep the messages
  // transport text-only until a provider-specific image probe exists; callers cannot silently
  // send video/audio through this triage adapter.
  if (imageParts && apiStyle !== "chat-completions") throw new Error("OpenCode image triage requires a validated chat-completions model");
  const content = imageParts ? [{ type: "text", text: prompt }, ...imageParts] : prompt;
  const body=apiStyle==="messages"
    ? {model:raw,max_tokens:maxTokens,messages:[{role:"user",content}]}
    : {model:raw,max_tokens:maxTokens,messages:[{role:"user",content}],...(responseFormat ? {response_format:responseFormat} : {})};
  try {
    // One HTTP attempt only: runModelTask owns provider defer/resume semantics. Generic requestJson
    // retries would otherwise hammer a shared Go subscription before the scheduler can persist reset state.
    const json=await requestJsonImpl(endpoint,{method:"POST",headers,body:JSON.stringify(body)},150000,1);
    return {value:apiStyle==="messages"?textFromMessagesResponse(json):textFromChatResponse(json),usage:json?.usage||null,apiStyle};
  } catch (error) {
    throw apiError(error,{model,apiStyle,endpoint});
  }
}
