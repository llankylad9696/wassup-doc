// Claude desktop-session bridge (user 2026-10-13): "whichever Claude account is logged in here locally can also be used
// and interchangeable with account switches ... any process wanting a Claude model can route locally here".
// Production calls file requests in a channel-local mailbox and the director
// session (on the desktop account) answers it. The request id is the hash of the exact call, so a stage that pauses and
// re-runs re-attaches to the same request and picks up its answer; nothing is re-asked.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const BRIDGE_RELATIVE = "build/runtime/claude_bridge";
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest("hex");
const fail = (code, message, extra = {}) => Object.assign(new Error(message), {code, errorClass: code, ...extra});

export function bridgeDirectory(root) { return path.join(path.resolve(root), BRIDGE_RELATIVE); }
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }

// The director renews this while it is draining the mailbox; an expired registration means nobody will answer.
export function registerBridge(root, {minutes = 90, now = Date.now(), host = "claude-desktop"} = {}) {
  const value = {schemaVersion: 1, host, model: "claude-opus-5-5", registeredAt: new Date(now).toISOString(), expiresAt: new Date(now + minutes * 60_000).toISOString()};
  atomic(path.join(bridgeDirectory(root), "registration.json"), value);
  return value;
}
export function bridgeRegistration(root, {now = Date.now()} = {}) {
  const value = readJson(path.join(bridgeDirectory(root), "registration.json"));
  return value?.schemaVersion === 1 && Date.parse(value.expiresAt) > now ? value : null;
}

export function estimateClaudeInputTokens({systemText = "", userText = "", imageAttachments = []} = {}) {
  return Math.ceil((String(systemText).length + String(userText).length) / 3.5)
    + imageAttachments.reduce((sum, item) => sum + Math.min(1600, Math.ceil(item.width * item.height / 750)), 0);
}

function checkedAttachments(root, attachments) {
  if (!Array.isArray(attachments)) throw fail("PROVIDER_SHAPE_ERROR", "imageAttachments must be an array");
  const channelRoot = fs.realpathSync(root);
  return attachments.map(item => {
    if (!item || typeof item.path !== "string" || /^[a-z]+:\/\//i.test(item.path) || !path.isAbsolute(item.path)) throw fail("PROVIDER_SHAPE_ERROR", "image attachment needs a local absolute path");
    const resolved = fs.realpathSync(item.path);
    if (fs.lstatSync(item.path).isSymbolicLink() || path.relative(channelRoot, resolved).startsWith("..") || path.isAbsolute(path.relative(channelRoot, resolved)) || resolved === channelRoot) throw fail("PROVIDER_SHAPE_ERROR", "image attachment is a link or outside the channel root");
    if (!Number.isInteger(item.width) || item.width <= 0 || !Number.isInteger(item.height) || item.height <= 0 || !/^[a-f0-9]{64}$/i.test(item.sha256 || "")) throw fail("PROVIDER_SHAPE_ERROR", "image attachment metadata is invalid");
    if (sha256(fs.readFileSync(resolved)) !== item.sha256.toLowerCase()) throw fail("PROVIDER_SHAPE_ERROR", "image attachment hash mismatch");
    return {path: resolved, sha256: item.sha256.toLowerCase(), width: item.width, height: item.height};
  });
}

export function bridgeRequestId({model, systemText = "", userText = "", jsonMode = false, maxOutputTokens = null, imageAttachments = []}) {
  return sha256({model, systemText, userText, jsonMode: Boolean(jsonMode), maxOutputTokens, attachmentHashes: imageAttachments.map(item => item.sha256)}).slice(0, 32);
}

function readResponse(directory, request) {
  const response = readJson(path.join(directory, "responses", `${request.requestId}.json`));
  if (!response) return null;
  if (response.requestHash !== request.requestHash || typeof response.text !== "string" || !response.text.trim()) throw fail("PROVIDER_SHAPE_ERROR", `claude bridge response ${request.requestId} does not match its request`);
  return response;
}

function toEnvelope(request, response, {extractJsonPayload}) {
  const text = request.jsonMode ? extractJsonPayload(response.text) : response.text.trim();
  return {text, finishReason: "stop", usage: {available: false},
    requestId: request.requestId, responseId: response.sessionId,
    rawEnvelope: {session_id: response.sessionId, transportDetail: "claude-desktop-session", host: response.host, answeredAt: response.answeredAt}};
}

function unavailableReason(root, now) {
  if (!root) return "Claude desktop session is unavailable: no channel root";
  if (bridgeRegistration(root, {now})) return "Claude desktop session did not answer in time";
  const expiresAt = readJson(path.join(bridgeDirectory(root), "registration.json"))?.expiresAt;
  return `Claude desktop session is unavailable: bridge registration ${expiresAt ? `expired ${expiresAt}` : "missing"}; renew with plan/tools/claude_bridge.mjs register or watch`;
}

export async function completeViaBridge({root, model, systemText = "", userText = "", jsonMode = false, maxOutputTokens = null, waitMs = 20 * 60_000,
  imageAttachments = [], pollMs = 2000, extractJsonPayload, now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
  // The message names why: an expired registration needs the director watch loop (claude_bridge.mjs register/watch), a
  // timeout means the answerer is registered but slow (EP001 2026-10-22: an expired registration read as "QUOTA_EXHAUSTED").
  const unavailable = requestId => fail("claude-desktop-unavailable", unavailableReason(root, now()), {retryable: true, accepted: false, retryAfterMs: 5 * 60_000,
    retryAfterAt: new Date(now() + 5 * 60_000).toISOString(), bridgeRequestId: requestId});
  if (!root) throw unavailable(bridgeRequestId({model, systemText, userText, jsonMode, maxOutputTokens, imageAttachments}));
  const attachments = checkedAttachments(root, imageAttachments);
  const requestId = bridgeRequestId({model, systemText, userText, jsonMode, maxOutputTokens, imageAttachments: attachments});
  const config = JSON.parse(fs.readFileSync(new URL("../../config/llm_routing.json", import.meta.url), "utf8"));
  const ceiling = config.claudeDesktop?.maxInputTokensPerRequest;
  if (!Number.isInteger(ceiling) || ceiling <= 0) throw fail("SCHEMA_MISMATCH", "Claude desktop input ceiling is missing");
  const estimatedInputTokens = estimateClaudeInputTokens({systemText, userText, imageAttachments: attachments});
  if (estimatedInputTokens > ceiling) throw fail("output-budget-rejected", `Claude input estimate ${estimatedInputTokens} exceeds ${ceiling}`, {estimatedInputTokens, maxInputTokensPerRequest: ceiling});
  const directory = bridgeDirectory(root);
  const requestFile = path.join(directory, "requests", `${requestId}.json`);
  let request = readJson(requestFile);
  if (request) {
    if (request.requestId !== requestId || request.estimatedInputTokens !== estimatedInputTokens || JSON.stringify(request.imageAttachments || []) !== JSON.stringify(attachments)) {
      throw fail("PROVIDER_SHAPE_ERROR", `claude bridge request ${requestId} does not match its inputs`);
    }
    const response = readResponse(directory, request);
    if (response) return toEnvelope(request, response, {extractJsonPayload});
  }
  if (!bridgeRegistration(root, {now: now()})) throw unavailable(requestId);
  if (!request) {
    const body = {schemaVersion: 1, requestId, model, jsonMode: Boolean(jsonMode), maxOutputTokens, systemText, userText, imageAttachments: attachments, estimatedInputTokens, createdAt: new Date(now()).toISOString()};
    request = {...body, requestHash: sha256(body)};
    atomic(requestFile, request);
  }
  const deadline = now() + waitMs;
  for (;;) {
    const response = readResponse(directory, request);
    if (response) return toEnvelope(request, response, {extractJsonPayload});
    if (!bridgeRegistration(root, {now: now()})) throw unavailable(requestId);
    if (now() >= deadline) {
      // The request stays filed; the re-run after the pause finds the answer under the same id.
      throw unavailable(requestId);
    }
    await sleep(pollMs);
  }
}

export function pendingBridgeRequests(root) {
  const directory = bridgeDirectory(root), requests = path.join(directory, "requests");
  if (!fs.existsSync(requests)) return [];
  return fs.readdirSync(requests).filter(name => /^[a-f0-9]{32}\.json$/.test(name))
    .map(name => readJson(path.join(requests, name))).filter(Boolean)
    .filter(request => !fs.existsSync(path.join(directory, "responses", `${request.requestId}.json`)));
}

export function submitBridgeResponse(root, requestId, text, {sessionId, host = "claude-desktop", now = Date.now()} = {}) {
  if (!/^[a-f0-9]{32}$/.test(String(requestId))) throw fail("PROVIDER_SHAPE_ERROR", "claude bridge request id is invalid");
  const directory = bridgeDirectory(root), request = readJson(path.join(directory, "requests", `${requestId}.json`));
  if (!request) throw fail("PROVIDER_SHAPE_ERROR", `claude bridge request ${requestId} is missing`);
  if (typeof text !== "string" || !text.trim()) throw fail("PROVIDER_SHAPE_ERROR", "claude bridge response text is empty");
  if (!sessionId) throw fail("PROVIDER_SHAPE_ERROR", "claude bridge response needs the answering session id");
  const value = {schemaVersion: 1, requestId, requestHash: request.requestHash, model: request.model, host, sessionId, text, answeredAt: new Date(now).toISOString()};
  const file = path.join(directory, "responses", `${requestId}.json`);
  if (fs.existsSync(file)) return readJson(file);
  atomic(file, value);
  return value;
}
