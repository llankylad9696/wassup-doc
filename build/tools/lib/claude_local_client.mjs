import {completeViaBridge} from "./claude_session_bridge.mjs";

// W607 (user 2026-10-15, DECISIONS): no Claude CLI anywhere in the system. Every Claude call uses the logged-in desktop account
// and its quota through the desktop-session bridge. The CLI child (W600) ran on its own stored login, so after a desktop account
// switch it could keep spending the previous account's quota. The CLI launch code is removed, not bypassed.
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
  // Typed (EP001 P05 2026-10-16: an untyped throw here was classified SCHEMA_MISMATCH non-retryable and BLOCKED the stage).
  if (!found) throw Object.assign(new Error("provider response did not contain a complete JSON object or array"), {code: "claude-malformed-json"});
  JSON.parse(found);
  return found;
}

// The weekly limit reads "You've hit your weekly limit · resets Oct 14, 8pm (Africa/Harare)" (2026-10-12). Without a
// parse the cooldown defaulted to one hour and P03 retried hourly for two days.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function zoneOffsetMs(timeZone, utcMs) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"})
    .formatToParts(new Date(utcMs)).map(part => [part.type, part.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - utcMs;
}
export function resetWithMonthDay(text, now = Date.now()) {
  const match = String(text).match(/resets?\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?|UTC)\))?/i);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase());
  if (month < 0) return null;
  let hour = Number(match[3]) % 12; if (!match[5] && Number(match[3]) === 12) hour = 12; if (/pm/i.test(match[5] || "")) hour += 12;
  const minute = Number(match[4] || 0), timeZone = match[6] || "UTC";
  let year = new Date(now).getUTCFullYear(), wall = Date.UTC(year, month, Number(match[2]), hour, minute);
  try { zoneOffsetMs(timeZone, now); } catch { return null; }
  let at = wall - zoneOffsetMs(timeZone, wall);
  if (at < now - 86_400_000) { year += 1; wall = Date.UTC(year, month, Number(match[2]), hour, minute); at = wall - zoneOffsetMs(timeZone, wall); }
  return Number.isFinite(at) ? at : null;
}

function usageLimitError(raw) {
  const text = clean(raw);
  if (!/(usage|rate|quota|limit|capacity)/i.test(text)) return null;
  if (!/(limit|quota|capacity|rate)/i.test(text)) return null;
  const reset = text.match(/(?:reset|resets|available|try again)\D{0,80}(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?(?:\s*[A-Z]{2,5})?|\d{4}-\d{2}-\d{2}T[^\s,;.]+)/i);
  const relative = text.match(/(?:reset|resets|available|try again)\D{0,30}(\d+(?:\.\d+)?)\s*(seconds?|minutes?|hours?|days?)/i);
  const now = Date.now();
  const dated = reset ? null : resetWithMonthDay(text, now);
  if (dated) {
    const retryAfterMs = Math.max(60_000, dated - now);
    const error = new Error(`Claude usage limit reached; cooldown until ${new Date(dated).toISOString()}`);
    return Object.assign(error, {code: "claude-usage-limit", errorClass: "claude-usage-limit", retryable: true, retryAfterMs,
      retryAfterAt: new Date(now + retryAfterMs).toISOString(), resetAt: new Date(dated).toISOString()});
  }
  const relativeMs = relative ?Number(relative[1]) * ({second: 1000, seconds: 1000, minute: 60000, minutes: 60000, hour: 3600000, hours: 3600000, day: 86400000, days: 86400000}[String(relative[2]).toLowerCase()] || 0) : 0;
  const parsed = reset ? Date.parse(reset[1]) : NaN;
  const retryAfterMs = relativeMs > 0 ? Math.ceil(relativeMs) : Number.isFinite(parsed) && parsed > now ? parsed - now : 60 * 60 * 1000;
  const error = new Error(`Claude usage limit reached${Number.isFinite(parsed) ? `; cooldown until ${new Date(parsed).toISOString()}` : ""}`);
  error.code = "claude-usage-limit";
  error.errorClass = "claude-usage-limit";
  error.retryable = true;
  error.retryAfterMs = retryAfterMs;
  error.retryAfterAt = new Date(now + retryAfterMs).toISOString();
  error.resetAt = Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  return error;
}

export function parseClaudeUsageLimit(raw) {
  const error = usageLimitError(raw);
  return error ? {errorClass: error.errorClass, retryAfterMs: error.retryAfterMs, retryAfterAt: error.retryAfterAt, resetAt: error.resetAt} : null;
}

export function classifyClaudeCliError(errorOrText) {
  const text = clean(errorOrText?.message || errorOrText?.stderr || errorOrText);
  if (errorOrText?.errorClass) return errorOrText.errorClass;
  // The CLI rejected its own arguments before any model call (e.g. "unknown option '--max-tokens'", S09 2026-09-27).
  if (/unknown option|unknown argument|unexpected argument|invalid option|too many arguments/i.test(text)) return "claude-cli-usage";
  if (/usage|rate.?limit|quota|capacity/i.test(text)) return "claude-usage-limit";
  if (/auth|login|sign.?in|credential|unauthori[sz]ed|subscription/i.test(text)) return "claude-auth-required";
  if (/timed out|timeout|aborted/i.test(text)) return "claude-timeout";
  if (/unrecognized_model|model .*not (?:found|available|supported)/i.test(text)) return "claude-model-unavailable";
  if (/not found|enoent|cannot find/i.test(text)) return "claude-cli-missing";
  return "claude-cli-error";
}

/** Every assistant text block of a stream-json transcript, in order. The result event carries only the LAST block: EP001 P05
 * 2026-10-15 Haiku answers (5,311 output tokens, auto-continued past the cap without api_error) came back as a 242-char tail
 * and 22 of ~29 Gemini-accept confirmations parsed as "not JSON". */

/** Envelope labels of every bridge answer; editorial routes map exactly these to their own route labels (W654). */
export const CLAUDE_LOCAL_ENVELOPE = Object.freeze({provider: "claude-desktop", transport: "bridge"});

/** Every Claude call: the logged-in desktop account through the session bridge. Requests are filed concurrently so one
 * bridge-author run can answer several (W588); with no live desktop answerer the bridge raises typed claude-desktop-unavailable. */
export async function callClaudeLocal(options = {}) {
  const root = options.bridgeRoot ?? options.root ?? options.context?.root ?? process.cwd();
  const remaining = Number.isFinite(options.deadline) ? Number(options.deadline) - Date.now() : Number(options.timeoutMs) || CLAUDE_DEFAULT_TIMEOUT_MS;
  const answer = await (options.bridgeTransport || completeViaBridge)({root, model: options.model || CLAUDE_MODEL, systemText: clean(options.systemText), userText: clean(options.userText),
    imageAttachments: options.imageAttachments || [], jsonMode: Boolean(options.jsonMode), maxOutputTokens: options.maxOutputTokens ?? null,
    waitMs: Math.max(0, Math.min(20 * 60_000, remaining - 30_000)), extractJsonPayload});
  return {...answer, ...CLAUDE_LOCAL_ENVELOPE, fallbackReason: null};
}

export function claudeLocalErrorEnvelope(error, {model = CLAUDE_MODEL} = {}) {
  const errorClass = classifyClaudeCliError(error);
  return {
    ok: false, errorClass, code: errorClass, reason: clean(error?.message || errorClass),
    provider: "claude-local", model, retryable: Boolean(error?.retryable),
    retryAfterMs: error?.retryAfterMs || null, retryAfterAt: error?.retryAfterAt || null,
  };
}
