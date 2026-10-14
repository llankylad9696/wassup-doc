import {completeViaBridge} from "./claude_session_bridge.mjs";

export const CLAUDE_MODEL = "claude-opus-5-5";
export const CLAUDE_DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

const clean = value => String(value ?? "").trim();

function balancedJson(text) {
  const source = String(text || "").trim();
  for (let start = 0; start < source.length; start += 1) {
    if (source[start] !== "{" && source[start] !== "[") continue;
    const stack = [], quote = {value: false};
    let escaped = false;
    for (let i = start; i < source.length; i += 1) {
      const ch = source[i];
      if (quote.value) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quote.value = false;
        continue;
      }
      if (ch === '"') { quote.value = true; continue; }
      if (ch === "{" || ch === "[") stack.push(ch);
      else if (ch === "}" || ch === "]") {
        const expected = ch === "}" ? "{" : "[";
        if (stack.pop() !== expected) break;
        if (!stack.length) return source.slice(start, i + 1);
      }
    }
  }
  return "";
}

/** Extract one complete JSON value from Claude's JSON envelope/result or fenced output. */
export function extractJsonPayload(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  const unfenced = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  try { JSON.parse(unfenced); return unfenced; } catch { /* balanced extraction below */ }
  const found = balancedJson(unfenced);
  if (!found) throw new Error("provider response did not contain a complete JSON object or array");
  JSON.parse(found);
  return found;
}

/** Route every Claude request through the logged-in desktop session mailbox. */
export async function callClaudeLocal(options = {}) {
  const root = options.bridgeRoot ?? options.root ?? options.context?.root ?? process.cwd();
  const remaining = Number.isFinite(options.deadline) ? Number(options.deadline) - Date.now() : Number(options.timeoutMs) || CLAUDE_DEFAULT_TIMEOUT_MS;
  return completeViaBridge({root, model: options.model || CLAUDE_MODEL, systemText: clean(options.systemText), userText: clean(options.userText),
    jsonMode: Boolean(options.jsonMode), imageAttachments: options.imageAttachments || [], maxOutputTokens: options.maxOutputTokens ?? null,
    waitMs: Math.max(0, Math.min(20 * 60_000, remaining - 30_000)), extractJsonPayload});
}

export function claudeLocalErrorEnvelope(error, {model = CLAUDE_MODEL} = {}) {
  const errorClass = clean(error?.errorClass || error?.code || "claude-desktop-unavailable");
  return {
    ok: false, errorClass, code: errorClass, reason: clean(error?.message || errorClass),
    provider: "claude-local", model, retryable: Boolean(error?.retryable),
    retryAfterMs: error?.retryAfterMs || null, retryAfterAt: error?.retryAfterAt || null,
  };
}
