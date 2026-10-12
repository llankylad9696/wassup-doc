import crypto from "node:crypto";
import { canonicalCodexValue, hashCodexValue } from "./codex_admission_catalogue.mjs";
import { validateStructuredSchema, validateStructuredValue } from "./llm_limits.mjs";
import {isCodexAccount} from "./codex_accounts.mjs";

export const CODEX_CLI_OVERHEAD_TOKENS = 24576;
const HASH = /^sha256:[0-9a-f]{64}$/;
// P00RunContextV1.contextHash is a bare SHA256; other callers use qualified hashes.
// Preserve the caller's exact representation in evidence: the production transport
// compares it with the still-current P00 context immediately before dispatch.
const P00_CONTEXT_HASH = /^[0-9a-f]{64}$/;
const error = (code, message = "bounded Codex completion is invalid") => {
  throw Object.assign(new Error(message), { code, errorClass: code, preDispatch: code === "output-budget-rejected" });
};
const sha = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const byteLength = value => Buffer.byteLength(value, "utf8");
const sameValue = (left, right) => JSON.stringify(canonicalCodexValue(left)) === JSON.stringify(canonicalCodexValue(right));
const schemaOf = contract => contract && typeof contract === "object" && !Array.isArray(contract) && contract.schema ? contract.schema : contract;
function strictSchema(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return false;
  if (schema.type === "object") {
    if (schema.additionalProperties !== false || !Array.isArray(schema.required) || !schema.properties || schema.required.some(key => !Object.prototype.hasOwnProperty.call(schema.properties, key))) return false;
    return Object.values(schema.properties).every(strictSchema);
  }
  if (schema.type === "array") return strictSchema(schema.items);
  return true;
}
function validateContract(contract) {
  if (contract === null || contract === undefined) return null;
  const schema = schemaOf(contract), checked = validateStructuredSchema(schema);
  if (!checked?.ok || !strictSchema(schema)) error("output-budget-rejected", "caller response schema is invalid or not strict");
  return schema;
}
function validatePayload(text, maxResponseBytes, responseContract, code = "invalid-structured-completion") {
  if (typeof text !== "string" || byteLength(text) > maxResponseBytes) error("oversized-completion", "decoded bounded payload exceeds its UTF-8 byte ceiling");
  let value;
  try { value = JSON.parse(text); } catch { error(code, "bounded payload is not one complete JSON value"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) error(code, "bounded payload must be a non-null JSON object");
  const schema = validateContract(responseContract);
  if (schema) {
    const checked = validateStructuredValue(value, schema);
    if (!checked?.ok) error("invalid-structured-completion", "bounded payload does not match its response schema");
  }
  return value;
}
function assertBoundedEvidence(boundedResponse) {
  try {
    const budget = { admissionClass: "bounded-response-v1", admitted: true, requestedOutputTokens: boundedResponse.requestedOutputTokens, maxResponseBytes: boundedResponse.maxResponseBytes, maxWireBytes: boundedResponse.maxWireBytes, reservationSupported: false, reservationControl: null, reservedOutputTokens: null, providerOutputTokens: null, inputTokens: null, measurementStatus: "unavailable", requestHash: boundedResponse.requestHash, admissionEvidenceHash: boundedResponse.evidenceHash };
    verifyBoundedRequest({ boundedResponse, budget, request: boundedResponse.request, taskName: boundedResponse.taskName, model: boundedResponse.model, accountId: boundedResponse.accountId, transport: boundedResponse.transport, reasoningEffort: boundedResponse.reasoningEffort, requestedOutputTokens: boundedResponse.requestedOutputTokens, policyHash: boundedResponse.policyHash, launcher: { launcherHash: boundedResponse.launcherHash, version: boundedResponse.launcherVersion }, clock: () => boundedResponse.observedAt + 1 });
  } catch { error("PROVIDER_SHAPE_ERROR", "bounded response admission evidence is malformed or mismatched"); }
}
function requestBody({ taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, request, policyHash, launcher, preparedRequestId, boundedContextCeilingTokens, clock }) {
  const fail = () => error("output-budget-rejected", "bounded response admission evidence is invalid");
  if (!taskName || model !== "gpt-6-luna" || !isCodexAccount(accountId) || transport !== "codex-exec" || !["medium", "high"].includes(reasoningEffort) || !Number.isSafeInteger(requestedOutputTokens) || requestedOutputTokens < 1 || !HASH.test(policyHash || "") || !launcher?.launcherHash || !HASH.test(launcher.launcherHash) || typeof launcher.version !== "string" || !launcher.version || !Number.isFinite(clock)) fail();
  const maxResponseBytes = requestedOutputTokens * 4, maxWireBytes = maxResponseBytes * 6 + 256;
  if (!Number.isSafeInteger(maxResponseBytes) || !Number.isSafeInteger(maxWireBytes)) fail();
  if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).some(key => !["systemText", "userText", "responseContract", "configurationManifestHash", "inputManifestHash", "imageAttachments"].includes(key))) fail();
  const normalizedRequest = {
    systemText: request.systemText === undefined ? "" : request.systemText,
    userText: request.userText === undefined ? "" : request.userText,
    responseContract: request.responseContract === undefined ? null : request.responseContract,
    configurationManifestHash: request.configurationManifestHash === undefined ? null : request.configurationManifestHash,
    inputManifestHash: request.inputManifestHash === undefined ? null : request.inputManifestHash,
  };
  const images=request.imageAttachments===undefined?[]:request.imageAttachments;
  if (!Array.isArray(images) || images.length > 16 || images.some(row => !row || Object.keys(row).sort().join("|") !== "byteLength|path|sha256" || typeof row.path !== "string" || !row.path || row.path.includes("\0") || !HASH.test(row.sha256 || "") || !Number.isSafeInteger(row.byteLength) || row.byteLength < 4 || row.byteLength > 20_000_000)) fail();
  if(images.length)normalizedRequest.imageAttachments=images;
  const configurationHash = normalizedRequest.configurationManifestHash;
  if (configurationHash !== null && (typeof configurationHash !== "string" || (!P00_CONTEXT_HASH.test(configurationHash) && !HASH.test(configurationHash)))) error("output-budget-rejected", "bounded configuration manifest hash is invalid");
  if (typeof normalizedRequest.systemText !== "string" || typeof normalizedRequest.userText !== "string" || (normalizedRequest.inputManifestHash !== null && !HASH.test(normalizedRequest.inputManifestHash))) fail();
  const responseSchema = validateContract(normalizedRequest.responseContract);
  if (!responseSchema || responseSchema.type !== "object" || responseSchema.additionalProperties !== false || !Array.isArray(responseSchema.required) || !responseSchema.properties || Object.keys(responseSchema).some(key => !["type", "properties", "required", "additionalProperties"].includes(key)) || responseSchema.required.some(key => !Object.prototype.hasOwnProperty.call(responseSchema.properties, key))) fail();
  const wireSchema = { type: "object", additionalProperties: false, required: ["payload"], properties: { payload: { type: "string", maxLength: maxResponseBytes } } };
  const boundedInstruction = `Return exactly one JSON object matching the supplied wire schema. Its payload must be a string containing one complete JSON object matching responseContract. Do not include fences or commentary. Do not execute tools. Keep the payload at or below ${requestedOutputTokens} logical output tokens and ${maxResponseBytes} UTF-8 bytes. These are response instructions; no native token reservation is claimed.`;
  const stdinPayload = JSON.stringify({ systemText: normalizedRequest.systemText, boundedInstruction, responseContract: normalizedRequest.responseContract, userText: normalizedRequest.userText });
  if (!Number.isSafeInteger(boundedContextCeilingTokens) || boundedContextCeilingTokens < 1) fail();
  const requestBytes = byteLength(stdinPayload) + byteLength(JSON.stringify(wireSchema));
  // Codex CLI adds its own system/tool prompt: live usage for a 20-byte prompt was 20,687 and 23,184 input tokens
  // (codex 0.156.1, 2026-10-10), so the old 2,048 allowance under-counted unsafely.
  // The CLI does not expose image-token counts before dispatch. Hash and measure
  // the JPEG bytes, then reserve a conservative image estimate plus CLI overhead.
  const imageInputTokens = images.reduce((sum, row) => sum + Math.max(8192, Math.ceil(row.byteLength / 8)), 0);
  const estimatedInputTokens = Math.ceil(requestBytes / 2) + CODEX_CLI_OVERHEAD_TOKENS + imageInputTokens;
  const reservedOutputTokens = requestedOutputTokens + Math.ceil(requestedOutputTokens * 0.35);
  if (!Number.isSafeInteger(requestBytes) || estimatedInputTokens + reservedOutputTokens > boundedContextCeilingTokens) fail();
  const body = {
    schemaVersion: 1, admissionClass: "bounded-response-v1", provider: "codex-subscription", transport, model, accountId, taskName, reasoningEffort, requestedOutputTokens,
    maxResponseBytes, maxWireBytes, boundedContextCeilingTokens, requestBytes, ...(images.length?{imageInputTokens}:{}), estimatedInputTokens, reservedOutputTokens, request: normalizedRequest, configurationManifestHash: normalizedRequest.configurationManifestHash, inputManifestHash: normalizedRequest.inputManifestHash,
    policyHash, launcherHash: launcher.launcherHash, launcherVersion: launcher.version, wireSchemaHash: hashCodexValue(wireSchema), stdinHash: sha(stdinPayload), preparedRequestId,
    observedAt: clock, expiresAt: clock + 60_000,
  };
  if (typeof preparedRequestId !== "string" || !preparedRequestId || !Number.isSafeInteger(body.expiresAt)) fail();
  const requestHash = hashCodexValue({ taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, boundedContextCeilingTokens, requestBytes, ...(images.length?{imageInputTokens}:{}), estimatedInputTokens, reservedOutputTokens, request: normalizedRequest, policyHash, launcherHash: body.launcherHash, wireSchemaHash: body.wireSchemaHash, stdinHash: body.stdinHash });
  const boundedResponse = { ...body, requestHash };
  boundedResponse.evidenceHash = hashCodexValue(boundedResponse);
  const budget = {
    admissionClass: "bounded-response-v1", admitted: true, requestedOutputTokens, maxResponseBytes, maxWireBytes, reservationSupported: false,
    reservationControl: null, reservedOutputTokens: null, providerOutputTokens: null, inputTokens: null, measurementStatus: "unavailable",
    requestHash, admissionEvidenceHash: boundedResponse.evidenceHash,
  };
  return { budget, boundedResponse, stdinPayload, wireSchema };
}

export function createBoundedRequest(input = {}) {
  const launcher = input.launcher;
  return requestBody({ ...input, clock: input.clock?.() ?? Date.now() });
}

export function verifyBoundedRequest({ boundedResponse, budget, request, taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, policyHash, launcher, clock = Date.now } = {}) {
  const now = clock();
  if (!boundedResponse || !Number.isSafeInteger(now) || !Number.isSafeInteger(boundedResponse.observedAt) || boundedResponse.observedAt > now || boundedResponse.expiresAt !== boundedResponse.observedAt + 60_000 || boundedResponse.expiresAt <= now) error("output-budget-rejected", "bounded admission is expired or future dated");
  const regenerated = requestBody({ taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, request, policyHash, launcher, preparedRequestId: boundedResponse.preparedRequestId, boundedContextCeilingTokens: boundedResponse.boundedContextCeilingTokens, clock: boundedResponse.observedAt });
  if (JSON.stringify(regenerated.boundedResponse) !== JSON.stringify(boundedResponse) || JSON.stringify(regenerated.budget) !== JSON.stringify(budget)) error("output-budget-rejected", "bounded admission evidence does not match its request");
  return { stdinPayload: regenerated.stdinPayload, wireSchema: regenerated.wireSchema };
}

export function validateBoundedWireResponse({ rawText, boundedResponse, finishReason, terminalEventType, responseContract } = {}) {
  if (!boundedResponse || finishReason !== "completed" || !["turn.completed", "turn.finished", "response.completed"].includes(terminalEventType)) error("truncated-completion", "bounded output lacks an accepted successful terminal event");
  assertBoundedEvidence(boundedResponse);
  const effectiveContract = responseContract === undefined ? boundedResponse.request.responseContract : responseContract;
  if (!sameValue(effectiveContract, boundedResponse.request.responseContract)) error("invalid-structured-completion", "bounded response schema differs from its admitted request");
  if (typeof rawText !== "string" || byteLength(rawText) > boundedResponse.maxWireBytes) error("oversized-completion", "bounded wire response exceeds its byte ceiling");
  let wrapper;
  try { wrapper = JSON.parse(rawText); } catch { error("PROVIDER_SHAPE_ERROR", "bounded wire response is not strict JSON"); }
  if (!wrapper || typeof wrapper !== "object" || Array.isArray(wrapper) || Object.keys(wrapper).length !== 1 || typeof wrapper.payload !== "string" || wrapper.payload.length > boundedResponse.maxResponseBytes) error("PROVIDER_SHAPE_ERROR", "bounded wire wrapper does not match its schema");
  const value = validatePayload(wrapper.payload, boundedResponse.maxResponseBytes, effectiveContract);
  const body = {
    schemaVersion: 1, admissionClass: "bounded-response-v1", requestHash: boundedResponse.requestHash, admissionEvidenceHash: boundedResponse.evidenceHash,
    launcherHash: boundedResponse.launcherHash, wireSchemaHash: boundedResponse.wireSchemaHash, rawResponseHash: sha(rawText), responseHash: sha(wrapper.payload),
    responseBytes: byteLength(wrapper.payload), wireBytes: byteLength(rawText), finishReason, terminalEventType,
  };
  return { text: wrapper.payload, value, validation: { ...body, validationHash: hashCodexValue(body) } };
}

export function validateBoundedCompletion({ text, boundedResponse, validation, responseContract } = {}) {
  if (!boundedResponse || !validation || typeof text !== "string") error("invalid-structured-completion", "bounded completion validation is missing");
  assertBoundedEvidence(boundedResponse);
  const effectiveContract = responseContract === undefined ? boundedResponse.request.responseContract : responseContract;
  if (!sameValue(effectiveContract, boundedResponse.request.responseContract)) error("invalid-structured-completion", "bounded completion schema differs from its admitted request");
  const value = validatePayload(text, boundedResponse.maxResponseBytes, effectiveContract);
  const { validationHash, ...body } = validation;
  const expectedKeys = ["schemaVersion", "admissionClass", "requestHash", "admissionEvidenceHash", "launcherHash", "wireSchemaHash", "rawResponseHash", "responseHash", "responseBytes", "wireBytes", "finishReason", "terminalEventType"];
  const invalid = [];
  if (Object.keys(body).sort().join("|") !== expectedKeys.sort().join("|")) invalid.push("fields");
  if (hashCodexValue(body) !== validationHash) invalid.push("validationHash");
  if (body.schemaVersion !== 1 || body.admissionClass !== "bounded-response-v1") invalid.push("class");
  if (body.requestHash !== boundedResponse.requestHash || body.admissionEvidenceHash !== boundedResponse.evidenceHash || body.launcherHash !== boundedResponse.launcherHash || body.wireSchemaHash !== boundedResponse.wireSchemaHash) invalid.push("admission-binding");
  if (body.responseHash !== sha(text) || body.responseBytes !== byteLength(text)) invalid.push("response-binding");
  if (!Number.isSafeInteger(body.wireBytes) || body.wireBytes < 1 || body.wireBytes > boundedResponse.maxWireBytes || !HASH.test(body.rawResponseHash || "")) invalid.push("wire-evidence");
  if (body.finishReason !== "completed" || !["turn.completed", "turn.finished", "response.completed"].includes(body.terminalEventType)) invalid.push("terminal");
  if (invalid.length) error("invalid-structured-completion", `bounded completion evidence is changed or inconsistent (${invalid.join(",")})`);
  return { value };
}
