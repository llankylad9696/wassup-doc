// LLM judgment-work client: DeepSeek (text-only bulk drafting/triage) + Gemini (vision/audio/video
// review). Mirrors ai33_client.mjs's shape and reuses lib/http.mjs's retry/backoff/redaction rather
// than reimplementing it. See build/config/llm_routing.json for the task allowlist this reads.
//
// Callers pass a TASK NAME, never a model id or provider name -- resolveTask() below is the only
// place a model gets chosen, so a caller cannot silently escalate to an expensive model. If a task
// is not listed in llm_routing.json's tasks{}, it cannot run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {request, requestJson} from "./http.mjs";
import {loadEnv, credential} from "./env.mjs";

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // provider responses are deterministic-ish text/JSON; keep 30d
const CACHE_SCHEMA_VERSION = 1;

function readRoutingConfig(root) {
  const file = path.join(root, "build", "config", "llm_routing.json");
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`llm_client: unreadable build/config/llm_routing.json: ${error.message}`); }
  if (!doc.tasks || typeof doc.tasks !== "object") throw new Error("llm_client: llm_routing.json has no tasks{} allowlist");
  return doc;
}

function resolveTask(root, taskName) {
  const routing = readRoutingConfig(root);
  const spec = routing.tasks[taskName];
  if (!spec) throw new Error(`llm_client: task "${taskName}" is not in build/config/llm_routing.json's tasks{} allowlist -- add it there first, never call an unlisted task`);
  if (!["deepseek", "gemini"].includes(spec.provider)) throw new Error(`llm_client: task "${taskName}" names an unknown provider "${spec.provider}"`);
  if (!spec.model) throw new Error(`llm_client: task "${taskName}" has no model configured`);
  return { routing, spec };
}

function cacheFile(root, task, model, promptText, schemaVersion) {
  const key = JSON.stringify({ task, model, promptText, schemaVersion: schemaVersion || 1 });
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return path.join(root, "build", "task_cache", "llm", `${task}-${hash}.json`);
}

function readCache(file) {
  try {
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > CACHE_TTL_MS) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    return doc?.schemaVersion === CACHE_SCHEMA_VERSION ? doc.result : null;
  } catch {
    return null;
  }
}

function writeCache(file, result) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ schemaVersion: CACHE_SCHEMA_VERSION, cachedAt: new Date().toISOString(), result })}\n`);
  fs.renameSync(temp, file);
}

// Gemini (unlike DeepSeek) has no native response_format:json_object -- it frequently wraps JSON in
// a markdown code fence even when explicitly asked for "ONLY a JSON object". Strip that fence before
// the caller attempts JSON.parse, or every jsonMode caller has to reimplement this defensively.
// Verified live 2026-07-26: a real Gemini media-review response came back as "```json\n{...}\n```".
function stripJsonFence(text) {
  const trimmed = String(text || "").trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

function appendSpendLedger(root, entry) {
  const file = path.join(root, "build", "analytics", "llm_spend.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { doc = { schemaVersion: 1, entries: [] }; }
  if (!Array.isArray(doc.entries)) doc.entries = [];
  doc.entries.push(entry);
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(temp, file);
}

function episodeSpendTotal(root, episode) {
  const file = path.join(root, "build", "analytics", "llm_spend.json");
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return 0; }
  return (doc.entries || []).filter(e => e.episode === episode).reduce((sum, e) => sum + Number(e.costUsd || 0), 0);
}

// --- DeepSeek adapter -------------------------------------------------------------------------
// Text-only. Reject any caller that hands us image/audio/video content -- catching that here is
// cheap insurance against a caller silently degrading to a hollow "trust me" text description
// instead of failing loud when a vision/audio task was misrouted to a text-only provider.
async function callDeepseek({ env, model, systemText, userText, jsonMode, maxTokens, thinking }) {
  const key = credential(env, "DEEPSEEK_API_KEY");
  if (!key) throw new Error("llm_client: DEEPSEEK_API_KEY is missing or PENDING in .env");
  const base = String(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const messages = [];
  if (systemText) messages.push({ role: "system", content: systemText });
  messages.push({ role: "user", content: userText });
  const body = {
    model,
    messages,
    thinking: { type: thinking ? "enabled" : "disabled" },
    max_tokens: maxTokens || 2000,
  };
  if (jsonMode) body.response_format = { type: "json_object" };
  const json = await requestJson(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }, 90000);
  const choice = json.choices?.[0];
  const text = choice?.message?.content ?? "";
  const usage = json.usage || {};
  return {
    text,
    finishReason: choice?.finish_reason || "",
    usage: {
      promptTokens: usage.prompt_tokens || 0,
      completionTokens: usage.completion_tokens || 0,
      cachedTokens: usage.prompt_cache_hit_tokens || 0,
      totalTokens: usage.total_tokens || 0,
    },
    requestId: json.id || "",
  };
}

// --- Gemini adapter ---------------------------------------------------------------------------
// Vision + audio + native video. Auth is x-goog-api-key header, NOT Authorization: Bearer (401 --
// verified live 2026-07-26). media is an optional array of {mimeType, base64} inline parts.
// Key rotation (2026-07-28, user-provided second key): Gemini's free tier is quota-limited
// per key. Collect every GEMINI_API_KEY / GEMINI_API_KEY_2 / GEMINI_API_KEY_3 ... present and
// non-PENDING, and on a 429 (rate) or 403 (quota-exhausted) response from one key, retry the
// same request against the next before giving up -- keeps a stage moving instead of hard-
// failing an episode run just because the first key's daily allowance ran out mid-run.
function geminiKeys(env) {
  const keys = [];
  for (const name of ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4"]) {
    const key = credential(env, name);
    if (key) keys.push(key);
  }
  if (!keys.length) throw new Error("llm_client: GEMINI_API_KEY is missing or PENDING in .env");
  return keys;
}

async function callGemini({ env, model, userText, media, maxTokens }) {
  const keys = geminiKeys(env);
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const parts = [{ text: userText }];
  for (const item of media || []) parts.push({ inline_data: { mime_type: item.mimeType, data: item.base64 } });
  const body = { contents: [{ parts }], generationConfig: { maxOutputTokens: maxTokens || 2000 } };
  let json, lastError;
  for (let i = 0; i < keys.length; i++) {
    try {
      json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": keys[i], "content-type": "application/json" },
        body: JSON.stringify(body),
      }, 120000);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      const rotatable = error.status === 429 || error.status === 403;
      if (!rotatable || i === keys.length - 1) throw error;
      console.error(`llm_client: Gemini key ${i + 1}/${keys.length} failed (${error.status}); rotating to next key`);
    }
  }
  if (lastError) throw lastError;
  if (json.error) throw new Error(`llm_client: Gemini ${json.error.code || ""} ${json.error.message || "request failed"}`);
  const candidate = json.candidates?.[0];
  const text = (candidate?.content?.parts || []).map(p => p.text || "").join("").trim();
  const usage = json.usageMetadata || {};
  return {
    text,
    finishReason: candidate?.finishReason || "",
    usage: {
      promptTokens: usage.promptTokenCount || 0,
      completionTokens: usage.candidatesTokenCount || 0,
      totalTokens: usage.totalTokenCount || 0,
      thoughtsTokens: usage.thoughtsTokenCount || 0,
    },
    requestId: "",
  };
}

// Rough USD estimate for the spend ledger. Pricing is stamped by refresh_capabilities.mjs into
// provider_capabilities.json; fall back to the last-probed rates (2026-07-26) if that file is
// missing or stale, rather than silently recording a zero-cost entry.
function estimateCostUsd(root, provider, model, usage) {
  let pricing;
  try { pricing = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "provider_capabilities.json"), "utf8")); }
  catch { pricing = null; }
  const rate = pricing?.models?.[provider]?.[model]?.pricing;
  const fallback = {
    deepseek: {
      "deepseek-v4-flash": { inputCacheMiss: 0.14, inputCacheHit: 0.0028, output: 0.28 },
      "deepseek-v4-pro": { inputCacheMiss: 0.435, inputCacheHit: 0.003625, output: 0.87 },
    },
    gemini: {
      "gemini-3.6-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 }, // free tier
    },
  };
  const rates = rate || fallback[provider]?.[model];
  if (!rates) return 0;
  const cachedTokens = Number(usage.cachedTokens || 0);
  const missTokens = Math.max(0, Number(usage.promptTokens || 0) - cachedTokens);
  const outputTokens = Number(usage.completionTokens || 0);
  return (missTokens * rates.inputCacheMiss + cachedTokens * rates.inputCacheHit + outputTokens * rates.output) / 1_000_000;
}

/**
 * Run a routed LLM task.
 * @param {string} root - project root (process.cwd() from the calling tool)
 * @param {string} taskName - a key in build/config/llm_routing.json's tasks{}
 * @param {object} input - {systemText, userText, media: [{mimeType, base64}], jsonMode, episode}
 * @returns {Promise<{text, usage, costUsd, cacheHit, authoredBy}>}
 */
export async function runLlmTask(root, taskName, input = {}) {
  const env = loadEnv(root);
  const { routing, spec } = resolveTask(root, taskName);

  if (spec.requiresVision || spec.requiresAudio) {
    const multimodal = new Set(routing.multimodalModels || []);
    if (!multimodal.has(spec.model)) throw new Error(`llm_client: task "${taskName}" requires ${spec.requiresVision ? "vision" : "audio"} but is routed to non-multimodal model "${spec.model}" -- this is a mechanical safety check, fix llm_routing.json`);
    if (spec.provider === "deepseek") throw new Error(`llm_client: task "${taskName}" requires ${spec.requiresVision ? "vision" : "audio"} but is routed to DeepSeek, which is text-only`);
  }

  const episode = input.episode || "";
  const ceilingUsd = Number(routing.ceilings?.perEpisodeUsd || 0);
  if (episode && ceilingUsd > 0) {
    const spentSoFar = episodeSpendTotal(root, episode);
    if (spentSoFar >= ceilingUsd) {
      return { fallback: true, reason: `episode ${episode} LLM spend $${spentSoFar.toFixed(4)} has reached the $${ceilingUsd} ceiling`, text: "", usage: {}, costUsd: 0 };
    }
  }

  const promptText = `${input.systemText || ""}\n---\n${input.userText || ""}`;
  const file = cacheFile(root, taskName, spec.model, promptText, spec.schemaVersion || 1);
  const cached = readCache(file);
  if (cached) return { ...cached, cacheHit: true };

  let result;
  try {
    if (spec.provider === "deepseek") {
      result = await callDeepseek({
        env, model: spec.model,
        systemText: input.systemText, userText: input.userText,
        jsonMode: input.jsonMode, maxTokens: spec.maxTokens, thinking: spec.thinking,
      });
    } else {
      result = await callGemini({
        env, model: spec.model,
        userText: input.userText, media: input.media, maxTokens: spec.maxTokens,
      });
    }
  } catch (error) {
    return { fallback: true, reason: `${spec.provider} call failed: ${error.message}`, text: "", usage: {}, costUsd: 0 };
  }

  const costUsd = estimateCostUsd(root, spec.provider, spec.model, result.usage);
  const authoredBy = {
    provider: spec.provider,
    model: spec.model,
    thinking: !!spec.thinking,
    promptSha256: crypto.createHash("sha256").update(promptText).digest("hex"),
    requestId: result.requestId || "",
    costUsd,
  };
  const outText = input.jsonMode ? stripJsonFence(result.text) : result.text;
  const out = { text: outText, finishReason: result.finishReason, usage: result.usage, costUsd, authoredBy, cacheHit: false };

  appendSpendLedger(root, {
    at: new Date().toISOString(), task: taskName, episode: episode || null,
    provider: spec.provider, model: spec.model,
    promptTokens: result.usage.promptTokens || 0, completionTokens: result.usage.completionTokens || 0,
    cachedTokens: result.usage.cachedTokens || 0, costUsd,
  });
  writeCache(file, out);
  return out;
}

export function isMayAcceptTask(root, taskName) {
  const { spec } = resolveTask(root, taskName);
  return !!spec.mayAccept;
}
