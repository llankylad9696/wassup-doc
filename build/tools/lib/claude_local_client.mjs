import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {bridgeDirectory, completeViaBridge} from "./claude_session_bridge.mjs";

export const CLAUDE_MODEL = "claude-opus-5-5";
export const CLAUDE_LEAN_ARGS = Object.freeze(["--tools", "", "--strict-mcp-config", "--setting-sources", "", "--system-prompt", "You are a JSON-only creative author for a video production engine. Follow the user message exactly and return only what it asks for."]);
export const CLAUDE_DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

const clean = value => String(value ?? "").trim();

function cliCandidates(env = process.env) {
  const explicit = clean(env.CLAUDE_CLI_PATH || env.CLAUDE_BIN);
  const appData = clean(env.APPDATA);
  const userProfile = clean(env.USERPROFILE || os.homedir());
  return [
    explicit,
    "claude.cmd",
    "claude",
    appData ? path.join(appData, "npm", "claude.cmd") : "",
    userProfile ? path.join(userProfile, "AppData", "Roaming", "npm", "claude.cmd") : "",
  ].filter(Boolean);
}

/** Resolve the Claude Code executable without assuming a POSIX shell or a fixed npm prefix. */
export function resolveClaudeCli({env = process.env, exists = fs.existsSync, which = null} = {}) {
  const explicit = clean(env.CLAUDE_CLI_PATH || env.CLAUDE_BIN);
  if (explicit && (!path.isAbsolute(explicit) || exists(explicit))) return explicit;
  const absoluteCandidates = cliCandidates(env).filter(value => path.isAbsolute(value));
  try {
    const npm = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["prefix", "-g"], {encoding: "utf8", windowsHide: true, shell: false});
    const prefix = clean(npm.stdout);
    if (prefix) absoluteCandidates.push(path.join(prefix, "claude.cmd"), path.join(prefix, "bin", "claude"));
  } catch { /* npm is optional; where/npm-bin probing below remains authoritative */ }
  for (const candidate of absoluteCandidates) if (exists(candidate)) return candidate;
  if (typeof which === "function") {
    for (const name of ["claude.cmd", "claude"]) {
      const found = clean(which(name));
      if (found) return found;
    }
  } else {
    for (const name of ["claude.cmd", "claude"]) {
      try {
        const result = spawnSync(process.platform === "win32" ? "where.exe" : "which", [name], {
          encoding: "utf8", windowsHide: true, shell: false,
        });
        const found = clean(result.stdout).split(/\r?\n/)[0];
        if (result.status === 0 && found) return found;
      } catch { /* keep trying the other Windows/npm locations */ }
    }
  }
  const error = new Error("Claude Code CLI was not found; install/enable claude.cmd or set CLAUDE_CLI_PATH");
  error.code = "claude-cli-missing";
  error.errorClass = "claude-cli-missing";
  throw error;
}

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

function usageFrom(value) {
  const usage = value && typeof value === "object" ? value : {};
  const hasUsage = ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "output_tokens", "outputTokens", "completion_tokens", "completionTokens", "total_tokens", "totalTokens"].some(key => usage[key] != null);
  if (!hasUsage) return {available: false};
  const number = (...keys) => {
    for (const key of keys) {
      const n = Number(usage[key]);
      if (Number.isFinite(n) && n >= 0) return n;
    }
    return 0;
  };
  // The CLI reports uncached input separately from prompt-cache writes and reads (input_tokens was 2 for a
  // 62k-token S09 call): the real prompt size is their sum; cache reads are reported as cachedTokens.
  const cacheWriteTokens = number("cache_creation_input_tokens", "cacheCreationInputTokens");
  const cachedTokens = number("cache_read_input_tokens", "cacheReadInputTokens");
  const promptTokens = number("input_tokens", "inputTokens", "prompt_tokens", "promptTokens") + cacheWriteTokens + cachedTokens;
  const completionTokens = number("output_tokens", "outputTokens", "completion_tokens", "completionTokens");
  const totalTokens = number("total_tokens", "totalTokens") || promptTokens + completionTokens;
  return {promptTokens, completionTokens, totalTokens, cachedTokens, cacheWriteTokens, available: true};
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
  if (/not found|enoent|cannot find/i.test(text)) return "claude-cli-missing";
  return "claude-cli-error";
}

function parseEnvelope(stdout, {jsonMode = false} = {}) {
  const raw = clean(stdout);
  let envelope = null;
  try { envelope = JSON.parse(raw); } catch {
    const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0 && !envelope; i -= 1) {
      try { envelope = JSON.parse(lines[i]); } catch { /* CLI may prefix a diagnostic line */ }
    }
  }
  const text = envelope && typeof envelope === "object"
    ? (envelope.result ?? envelope.text ?? envelope.content ?? envelope.message?.content ?? "")
    : raw;
  if (envelope?.is_error === true || envelope?.error) {
    const detail = clean(envelope.error?.message || envelope.error || text || "Claude CLI reported an error");
    const error = new Error(detail);
    error.code = classifyClaudeCliError(error);
    error.errorClass = error.code;
    throw error;
  }
  if (!clean(text)) throw Object.assign(new Error("Claude CLI returned an empty result"), {code: "claude-empty-response", errorClass: "claude-empty-response"});
  const output = jsonMode ? extractJsonPayload(text) : String(text).trim();
  return {
    text: output,
    finishReason: clean(envelope?.finish_reason || envelope?.finishReason || envelope?.stop_reason) || "stop",
    usage: usageFrom(envelope?.usage || envelope?.usageMetadata),
    requestId: clean(envelope?.request_id || envelope?.requestId || envelope?.session_id || envelope?.sessionId),
    responseId: clean(envelope?.response_id || envelope?.responseId || envelope?.session_id || envelope?.sessionId),
    rawEnvelope: envelope,
  };
}

// The npm shim claude.cmd only forwards to its bundled native claude.exe. Spawning the .cmd needs a shell, which
// mangles empty and multi-word arguments (the lean --tools "" / --system-prompt flags); run the exe directly.
export function directClaudeExecutable(executable) {
  if (!/\.cmd$/i.test(String(executable || ""))) return executable;
  const exe = path.join(path.dirname(executable), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  return fs.existsSync(exe) ? exe : executable;
}

/** Invoke a fresh, tool-free Claude Code CLI process. The spawn function is injectable for tests. */
async function callClaudeLocalOnce({
  model = CLAUDE_MODEL, systemText = "", userText = "", jsonMode = false,
  maxOutputTokens = null,
  timeoutMs = CLAUDE_DEFAULT_TIMEOUT_MS, command = null, env = process.env,
  spawnImpl = spawn, resolveCli = resolveClaudeCli,
} = {}) {
  const executable = directClaudeExecutable(command || resolveCli({env}));
  const prompt = [clean(systemText), clean(userText)].filter(Boolean).join("\n---\n");
  return await new Promise((resolve, reject) => {
    let child;
    try {
      // Lean author process: the default CLI context (tool schemas, MCP servers, settings, CLAUDE.md/memory) cost
      // ~48k cache-write tokens per call for a 7-word prompt vs ~2.6k lean (measured 2026-09-27); creative authoring
      // needs none of it. --bare is not usable: it disables the subscription OAuth login.
      const args = ["-p", "--model", model, "--output-format", "json", ...CLAUDE_LEAN_ARGS];
      // The CLI has no --max-tokens flag ("unknown option", Video 1 S09 2026-09-27); its output cap is this env var.
      const childEnv = {...env};
      if (Number.isFinite(Number(maxOutputTokens)) && Number(maxOutputTokens) > 0) childEnv.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(Math.floor(Number(maxOutputTokens)));
      child = spawnImpl(executable, args, {
        cwd: process.cwd(), env: childEnv, shell: /\.cmd$/i.test(executable), windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) { reject(error); return; }
    let stdout = "", stderr = "", settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => {
      try { child.kill?.("SIGTERM"); } catch { /* process may already be gone */ }
      const error = new Error(`Claude Code CLI timed out after ${timeoutMs}ms`);
      error.code = "claude-timeout"; error.errorClass = "claude-timeout"; error.retryable = true;
      finish(reject, error);
    }, timeoutMs);
    child.stdout?.on("data", chunk => { stdout += String(chunk); });
    child.stderr?.on("data", chunk => { stderr += String(chunk); });
    child.once("error", error => {
      error.code = error.code === "ENOENT" ? "claude-cli-missing" : classifyClaudeCliError(error);
      error.errorClass = error.code; finish(reject, error);
    });
    child.once("close", code => {
      // Authentication first: the JSON envelope's "usage"/"rate" keys otherwise read as a usage limit (2026-09-27).
      if (code !== 0 && /not logged in|please run \/login|invalid api key|authentication/i.test(`${stdout}\n${stderr}`)) {
        const error = new Error("Claude Code CLI is not logged in (run `claude` then /login)");
        error.code = "claude-auth-required"; error.errorClass = "claude-auth-required"; error.retryable = false;
        finish(reject, error); return;
      }
      // Only an ERROR result can be a usage limit. Scanning a successful reply discarded a 139 s Opus S09 media plan
      // whose Hoover Dam text naturally says "usage", "capacity" and "rate" (2026-09-27).
      let envelope = null;
      try { envelope = JSON.parse(stdout.trim()); } catch { /* not a single JSON envelope */ }
      const errorText = code !== 0
        ? `${envelope ? String(envelope.result ?? envelope.error ?? "") : stdout}\n${stderr}`
        : (envelope?.is_error === true ? String(envelope.result ?? envelope.error ?? "") : "");
      const limit = errorText ? usageLimitError(errorText) : null;
      if (limit) { finish(reject, limit); return; }
      if (code !== 0) {
        // The CLI prints some failures (e.g. "Not logged in · Please run /login") on stdout, not stderr.
        const error = new Error(stderr.trim() || stdout.trim().slice(-500) || `Claude Code CLI exited with code ${code}`);
        error.code = classifyClaudeCliError(error); error.errorClass = error.code; error.retryable = error.code === "claude-timeout";
        finish(reject, error); return;
      }
      try { finish(resolve, parseEnvelope(stdout, {jsonMode})); }
      catch (error) { error.errorClass ||= "claude-invalid-response"; error.code ||= error.errorClass; finish(reject, error); }
    });
    // A CLI that exits before reading its prompt (not logged in) makes the stdin write fail with EOF/EPIPE; that
    // must not crash the bridge -- the close handler classifies the exit (Video 1 S08, 2026-09-27).
    child.stdin?.on?.("error", () => {});
    child.stdin?.end(prompt);
  });
}

/** Retry only a bounded transient timeout; auth, usage-limit and malformed-output errors stop. */
export async function callClaudeLocal(options = {}) {
  const maxAttempts = Math.max(1, Math.min(2, Number(options.maxAttempts ?? 2) || 2));
  const bridgeRoot = options.bridgeRoot ?? options.root ?? options.context?.root ?? process.cwd();
  // A CLI account already known to be out of quota is not asked again until its reset: go straight to the session bridge.
  const known = options.spawnImpl ? null : knownCliCooldown(bridgeRoot);
  if (known) return bridgeOrThrow(options, bridgeRoot, known);
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try { return await callClaudeLocalOnce(options); }
    catch (error) {
      lastError = error;
      if ((error?.errorClass || error?.code) === "claude-usage-limit" && !options.spawnImpl) {
        rememberCliCooldown(bridgeRoot, error);
        return bridgeOrThrow(options, bridgeRoot, error);
      }
      const transient = error?.errorClass === "claude-timeout" || error?.code === "claude-timeout";
      if (!transient || attempt >= maxAttempts) throw error;
    }
  }
  throw lastError;
}

function cooldownFile(root) { return path.join(bridgeDirectory(root), "cli_cooldown.json"); }
function knownCliCooldown(root) {
  try {
    const value = JSON.parse(fs.readFileSync(cooldownFile(root), "utf8"));
    if (!(Date.parse(value.retryAfterAt) > Date.now())) return null;
    return Object.assign(new Error(`Claude usage limit reached; cooldown until ${value.retryAfterAt}`), {code: "claude-usage-limit", errorClass: "claude-usage-limit",
      retryable: true, retryAfterAt: value.retryAfterAt, retryAfterMs: Date.parse(value.retryAfterAt) - Date.now(), resetAt: value.resetAt || null});
  } catch { return null; }
}
function rememberCliCooldown(root, error) {
  // Only an exact provider reset is remembered; the one-hour default stays a fresh probe each time.
  if (!error?.resetAt) return;
  try { fs.mkdirSync(bridgeDirectory(root), {recursive: true}); fs.writeFileSync(cooldownFile(root), `${JSON.stringify({retryAfterAt: error.resetAt, resetAt: error.resetAt})}\n`); } catch {}
}
async function bridgeOrThrow(options, root, limitError) {
  // Callers with their own fallback (editorial options: Sol 6.1 on Codex) opt out to keep desktop Claude quota.
  if (options.bridge === false) throw limitError;
  const remaining = Number.isFinite(options.deadline) ? Number(options.deadline) - Date.now() : Number(options.timeoutMs) || CLAUDE_DEFAULT_TIMEOUT_MS;
  return completeViaBridge({root, model: options.model || CLAUDE_MODEL, systemText: clean(options.systemText), userText: clean(options.userText),
    jsonMode: Boolean(options.jsonMode), maxOutputTokens: options.maxOutputTokens ?? null, waitMs: Math.max(0, Math.min(20 * 60_000, remaining - 30_000)),
    limitError, extractJsonPayload});
}

export function claudeLocalErrorEnvelope(error, {model = CLAUDE_MODEL} = {}) {
  const errorClass = classifyClaudeCliError(error);
  return {
    ok: false, errorClass, code: errorClass, reason: clean(error?.message || errorClass),
    provider: "claude-local", model, retryable: Boolean(error?.retryable),
    retryAfterMs: error?.retryAfterMs || null, retryAfterAt: error?.retryAfterAt || null,
  };
}
