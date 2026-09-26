#!/usr/bin/env node
// WEEKLY LLM CAPABILITY REFRESH (2026-07-27, D5). Probes every model actually named in
// build/config/llm_routing.json with a real 1-token call and writes runtime-only capability evidence.
// FAILS CLOSED: listing a model in a provider's /models endpoint does not prove it is usable --
// gemini-2.5-flash was confirmed live this session to 404 ("no longer available to new users")
// despite appearing in the list -- so this always issues a real generate call, never trusts
// enumeration alone.
//
// Usage: node build/tools/refresh_capabilities.mjs [--dry-run]
//
// checkFreshness() below is a pure reader with no side effects, exported so preflight.mjs (and any
// other diagnostic) can import it directly -- matching test_provider_contracts.mjs's pattern, the
// gate check only fires on actual CLI execution (the import.meta.url guard at the bottom), never
// merely on import. Gating the import itself would make this helper unusable from any other tool.
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { loadEnv, credential } from "./lib/env.mjs";
import { requestJson } from "./lib/http.mjs";
import { checkAvailability, quotaBucketId, recordCooldown } from "./lib/llm_rate_tracker.mjs";
import { providerBackoffSnapshot, recordProviderBackoff } from "./lib/provider_rate_limits.mjs";
import { alibabaQuotaEligibleAt, classifyLlmError } from "./lib/llm_client.mjs";
import { run as runGeminiKeyProbe } from "./probe_gemini_keys.mjs";
import { resolveClaudeCli } from "./lib/claude_local_client.mjs";

const ROOT = process.cwd();
const DRY_RUN = process.argv.includes("--dry-run");
const ROUTING_FILE = path.join(ROOT, "build", "config", "llm_routing.json");
// Live timestamps/usability are maintenance evidence, not protected policy. Keep the checked-in
// provider_capabilities.json immutable so a routine refresh cannot create gate drift.
const OUT_FILE = path.join(ROOT, "build", "runtime", "maintenance", "llm_capabilities.json");
const MAX_AGE_WARN_DAYS = 7;
const MAX_AGE_FAIL_DAYS = 30;

const routing = JSON.parse(fs.readFileSync(ROUTING_FILE, "utf8"));
const env = loadEnv(ROOT);
const alibabaKey = credential(env, "ALIBABA_KEY") || credential(env, "ALIBABA_DASHSCOPE_API_KEY") || "";
const alibabaBucket = alibabaKey ? quotaBucketId(alibabaKey) : null;

const modelsUsed = new Map(); // "provider/model" -> {provider, model}
for (const spec of Object.values(routing.tasks || {})) {
  modelsUsed.set(`${spec.provider}/${spec.model}`, { provider: spec.provider, model: spec.model });
}

const PRICING = {
  deepseek: {
    "deepseek-v4-flash": { inputCacheMiss: 0.14, inputCacheHit: 0.0028, output: 0.28 },
    "deepseek-v4-pro": { inputCacheMiss: 0.435, inputCacheHit: 0.003625, output: 0.87 },
  },
  gemini: {
    "gemini-3.6-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
  },
  alibaba: {
    // These Singapore free-quota visual lanes were live-probed with semantic image checks on
    // 2026-08-18. Keep cost at zero while ALIBABA_FREE_QUOTA_ONLY is enforced; the separate
    // shared token ledger still stops use before the 1M-token grant is exhausted.
    "qwen3.6-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3.7-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3.6-plus": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3.7-plus": { inputCacheMiss: 0.4, inputCacheHit: 0.1, output: 1.6 },
    // Qwen3.5-Omni-Plus is routed only with ALIBABA_FREE_QUOTA_ONLY=true in production; the
    // runtime ledger therefore records this approved free-tier route at zero rather than inventing
    // a billable price that could trip the episode ceiling while free quota remains available.
    "qwen3.5-omni-plus": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3.5-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3.5-122b-a10b": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    // The VL capacity lanes are covered by the same explicit Alibaba free-quota authorization.
    // Keep them priced at zero in runtime telemetry while the free grant is available; quota
    // enforcement remains the separate shared RPM/TPM/monthly reservation system.
    "qwen3-vl-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3-vl-plus": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    "qwen3-vl-32b-instruct": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
  },
};

async function probeDeepseek(model) {
  const key = credential(env, "DEEPSEEK_API_KEY");
  const base = String(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const json = await requestJson(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    // Alibaba Model Studio rejects max_tokens below 10.  Five was enough for a tiny probe on
    // other OpenAI-compatible providers but made a healthy Omni/VL route look unavailable during
    // startup maintenance, which then polluted the shared capability evidence with a false defer.
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with just: OK" }], thinking: { type: "disabled" }, max_tokens: 16 }),
  }, 30000);
  const text = json.choices?.[0]?.message?.content || "";
  // Thinking models can spend a tiny probe budget on reasoning and stop at MAX_TOKENS with no text;
  // the model still answered, so that is usable (it was misreported as an outage).
  if (!text && json.candidates?.[0]?.finishReason !== "MAX_TOKENS") throw new Error(`empty response (${json.candidates?.[0]?.finishReason || "no candidate"})`);
  return true;
}

async function probeGemini(model) {
  const key = credential(env, "GEMINI_API_KEY");
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with just: OK" }] }], generationConfig: { maxOutputTokens: 5 } }),
  }, 30000);
  if (json.error) throw new Error(`${json.error.code || ""} ${json.error.message || "request failed"}`);
  const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text) throw new Error("empty response");
  return true;
}

async function probeAlibaba(model) {
  const key = credential(env, "ALIBABA_KEY") || credential(env, "ALIBABA_DASHSCOPE_API_KEY");
  if (!key) throw new Error("ALIBABA_KEY or ALIBABA_DASHSCOPE_API_KEY is missing or PENDING in .env");
  if (String(env.ALIBABA_FREE_QUOTA_ONLY || "true").toLowerCase() !== "true" && String(env.ALIBABA_ALLOW_BILLING || "").toLowerCase() !== "true")
    throw new Error("Alibaba billing is disabled; set ALIBABA_FREE_QUOTA_ONLY=true or explicitly ALIBABA_ALLOW_BILLING=true");
  const base = String(env.ALIBABA_BASE_URL || env.ALIBABA_DASHSCOPE_OPENAI_COMPATIBLE_BASE_URL || "https://ws-yutj3ui042o9ex08.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1").replace(/\/$/, "");
  const json = await requestJson(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, enable_thinking: false, messages: [{ role: "user", content: "Reply with just: OK" }], max_tokens: 16 }),
  }, 30000);
  const text = json.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("empty response");
  return true;
}

export const run = async () => {
  // Keep per-project credential health beside aggregate model capability evidence. The existing
  // model probe uses the primary key for compatibility; this bounded companion probe verifies the
  // complete configured pool so a dead credential is not rediscovered inside every review call.
  if (!DRY_RUN && Object.keys(env).some((name) => /^GEMINI_API_KEY(?:_\d+)?$/.test(name))) {
    await runGeminiKeyProbe({ root: ROOT });
  }
  const results = {};
  const failures = [];
  for (const [key, { provider, model }] of modelsUsed) {
    if (DRY_RUN) { results[key] = { provider, model, usable: null, note: "dry-run, not probed" }; continue; }
    // Capability maintenance must not re-hammer a model that the shared scheduler already knows
    // is cooling or quota-exhausted. New/healthy siblings remain eligible and are probed normally;
    // a skipped model is recorded as deferred evidence and will be reconsidered after its persisted
    // eligibility window rather than burning another request just to rediscover the same 403/429.
    const backoff = providerBackoffSnapshot(ROOT, {
      provider, model,
      endpoint: provider === "alibaba" ? "chat-completions" : provider === "gemini" ? "generateContent" : "*",
      modelPrefix: provider === "alibaba" && /^qwen3/i.test(model) ? "qwen3" : "",
    });
    const quotaUnavailable = provider === "alibaba" && alibabaBucket && routing.alibabaModelLimits?.[model] &&
      !checkAvailability(ROOT, model, 0, routing.alibabaModelLimits[model], undefined, alibabaBucket).available;
    if (backoff.modelCooling || (provider === "alibaba" && backoff.providerCooling) || quotaUnavailable) {
      const reason = quotaUnavailable ? "shared quota ledger says unavailable" : `persisted provider cooldown until ${backoff.nextEligibleAt || "a later maintenance window"}`;
      results[key] = { provider, model, usable: false, checkedAt: new Date().toISOString(), error: `probe skipped: ${reason}` };
      failures.push(`${key}: probe skipped (${reason})`);
      console.log(`  SKIP ${key} (${reason})`);
      continue;
    }
    try {
      if (provider === "deepseek") await probeDeepseek(model);
      else if (provider === "gemini") await probeGemini(model);
      else if (provider === "alibaba") await probeAlibaba(model);
      // Subscription routes are checked without spending a model call: the local Claude Code CLI must
      // resolve, and Agent.Space must have a configured credential (never printed).
      else if (provider === "claude-local") resolveClaudeCli({ env: { ...process.env, ...env } });
      else if (provider === "agent-space") { const key = String(credential(env, "AGENT_SPACE_API_KEY") || "").trim(); if (!key || /^PENDING$/i.test(key)) throw new Error("AGENT_SPACE_API_KEY is not configured"); }
      else throw new Error(`unknown provider ${provider}`);
      results[key] = { provider, model, usable: true, checkedAt: new Date().toISOString() };
      console.log(`  OK ${key}`);
    } catch (error) {
      results[key] = { provider, model, usable: false, checkedAt: new Date().toISOString(), error: error.message };
      failures.push(`${key}: ${error.message}`);
      // Maintenance observes the same provider response as production. Persist a model-specific
      // free-quota quarantine immediately so the next review stage does not spend its first call
      // rediscovering an exhausted lane. This deliberately does not create a wildcard provider
      // hold; healthy sibling models remain eligible.
      const errorClass = classifyLlmError(error);
      if (provider === "alibaba" && errorClass === "quota-window-exhausted") {
        const eligibleAt = alibabaQuotaEligibleAt(env);
        if (alibabaBucket) recordCooldown(ROOT, model, alibabaBucket, eligibleAt, errorClass);
        recordProviderBackoff(ROOT, {
          provider: "alibaba", model, modelPrefix: /^qwen3/i.test(model) ? "qwen3" : "",
          endpoint: "chat-completions", scope: "project-model-endpoint", observedAt: new Date().toISOString(),
          eligibleAt, retryAfterMs: Math.max(0, Date.parse(eligibleAt) - Date.now()), status: Number(error?.status || 403),
          classification: errorClass, source: "refresh-capabilities-quota-observation",
        });
      }
      console.error(`  FAIL ${key}: ${error.message}`);
    }
  }

  // A routed model outage is deferred capability, not a startup-wide failure. Other providers may
  // still satisfy the current stage, and the task runner will surface a precise deferred result
  // when a task actually requires this model. Never invent usability: failed models remain marked
  // unusable and are retried by the next maintenance window.
  if (!DRY_RUN && failures.length) console.error(`refresh_capabilities: ${failures.length} routed model(s) deferred; continuing with usable capabilities:\n- ${failures.join("\n- ")}`);

  const unpricedModels = [];
  const doc = {
    schemaVersion: 1,
    checkedAt: DRY_RUN ? null : new Date().toISOString(),
    maxAgeWarnDays: MAX_AGE_WARN_DAYS,
    maxAgeFailDays: MAX_AGE_FAIL_DAYS,
    models: Object.values(results).reduce((acc, r) => {
      acc[r.provider] = acc[r.provider] || {};
      // A model the routing config uses but PRICING does not list writes pricing:null. That is not a
      // break -- nothing consumes this field yet -- but a silent null is how a stale price table
      // stops being noticed. Record WHY it is null so the doc says "unpriced model" rather than
      // looking like a model that is genuinely free (2026-08-06).
      const priced = PRICING[r.provider]?.[r.model] || null;
      if (!priced) unpricedModels.push(`${r.provider}/${r.model}`);
      acc[r.provider][r.model] = { usable: r.usable, checkedAt: r.checkedAt, pricing: priced, pricingKnown: Boolean(priced) };
      return acc;
    }, {}),
  deferred: failures,
  status: failures.length ? "DEGRADED" : "PASS"};
  if (unpricedModels.length) {
    console.error(`refresh_capabilities: ${unpricedModels.length} routed model(s) have no entry in the PRICING table and are recorded as pricingKnown:false -- ${unpricedModels.join(", ")}. Add their rates if cost reporting is meant to cover them.`);
  }
  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, `${JSON.stringify(doc, null, 2)}\n`);
    console.log(`refresh_capabilities: wrote ${path.relative(ROOT, OUT_FILE)} -- ${modelsUsed.size - failures.length} usable, ${failures.length} deferred/skipped.`);
  } else {
    console.log(`refresh_capabilities: dry-run, ${modelsUsed.size} model(s) named in routing config, no calls made.`);
  }
};

export function checkFreshness(root = ROOT) {
  const runtimeFile = path.join(root, "build", "runtime", "maintenance", "llm_capabilities.json");
  const legacyFile = path.join(root, "build", "config", "provider_capabilities.json");
  const file = fs.existsSync(runtimeFile) ? runtimeFile : legacyFile;
  if (!fs.existsSync(file)) return { status: "missing" };
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!doc.checkedAt) return { status: "missing" };
  const ageDays = (Date.now() - new Date(doc.checkedAt).getTime()) / 86400000;
  if (!Number.isFinite(ageDays)) return { status: "fail", ageDays: null, reason: `unparseable checkedAt: ${doc.checkedAt}` };
  if (ageDays > (doc.maxAgeFailDays || MAX_AGE_FAIL_DAYS)) return { status: "fail", ageDays };
  if (ageDays > (doc.maxAgeWarnDays || MAX_AGE_WARN_DAYS)) return { status: "warn", ageDays };
  return { status: "ok", ageDays };
}

if (import.meta.url === `file://${process.argv[1]}`.replace(/\\/g, "/") || process.argv[1]?.endsWith("refresh_capabilities.mjs")) {
  verifyGateIntegrity("refresh_capabilities.mjs");
  run().catch((error) => { console.error(`refresh_capabilities: ${error.message}`); process.exit(1); });
}
