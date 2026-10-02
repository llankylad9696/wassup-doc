#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {contractHash, sha256} from "./lib/provider_contracts.mjs";
import {redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {loadEnv} from "./lib/env.mjs";
import {searchProviderQualificationProbe} from "./lib/provider_clients.mjs";
import {withFetchLimit} from "./lib/http.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RECEIPT_SCHEMA_VERSION = "1.0.0";
const MAX_RESPONSE_BYTES = 256 * 1024;
const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;
const MEDIA_PROVIDER_TIERS = new Set(["historical-api", "open-media-api", "stock-api", "logo-api", "youtube-transformative", "geodata-api", "fixture"]);
const TRANSIENT_ERRORS = new Set(["AUTH_UNAVAILABLE", "RATE_LIMIT", "TRANSPORT_FAILURE", "QUOTA_EXHAUSTED"]);
const ERROR_CODES = new Set([
  "SCHEMA_MISMATCH", "MISSING_FIELD", "AUTH_UNAVAILABLE", "RATE_LIMIT", "TRANSPORT_FAILURE",
  "PROVIDER_SHAPE_ERROR", "UNKNOWN_RIGHTS", "TECHNICAL_REJECT", "RELEVANCE_REJECT", "NO_COVERAGE",
  "CAPABILITY_UNAVAILABLE", "QUOTA_EXHAUSTED", "RENDER_FAILURE", "QA_FAILURE", "STALE_CHECKPOINT",
]);

const AUTH = Object.freeze({
  wikimedia: {key: "WIKIMEDIA_ACCESS_TOKEN", header: "authorization", prefix: "Bearer "},
  europeana: {key: "EUROPEANA_API_KEY", header: "x-api-key"},
  smithsonian: {key: "DATA_GOV_API_KEY", query: "api_key"},
  nara: {key: "NARA_API_KEY", header: "x-api-key"},
  dpla: {key: "DPLA_API_KEY", query: "api_key"},
  pexels: {key: "PEXELS_API_KEY", header: "authorization"},
  pixabay: {key: "PIXABAY_API_KEY", query: "key"},
  unsplash: {key: "UNSPLASH_ACCESS_KEY", header: "authorization", prefix: "Client-ID "},
  freesound: {key: "FREESOUND_API_KEY", header: "authorization", prefix: "Token "},
  trove: {key: "TROVE_API_KEY", query: "key"},
  "logo-dev": {key: "LOGODEV_SECRET_KEY", header: "authorization", prefix: "Bearer "},
  brandfetch: {key: "BRANDFETCH_API_KEY", header: "authorization", prefix: "Bearer "},
  klipy: {key: "KLIPY_API_KEY", query: "key"},
});

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function safeEndpointLabel(endpoint) {
  const raw = String(endpoint ?? "");
  try {
    const match = raw.match(/https?:\/\/[^\s,]+/i);
    if (match) return new URL(match[0].replace(/[|}].*$/, "")).hostname.toLowerCase() || "provider-endpoint";
  } catch { /* Deliberately fall through to a generic label. */ }
  if (/fixture|local/i.test(raw)) return "local-fixture";
  if (/yt-dlp|command/i.test(raw)) return "local-command";
  return "provider-endpoint";
}

function safePaths(value, prefix = "", depth = 0, output = []) {
  if (!value || typeof value !== "object" || depth > 3 || output.length >= 128) return output;
  for (const key of Object.keys(value).sort()) {
    if (!/^[A-Za-z0-9_$-]{1,80}$/.test(key)) continue;
    const name = prefix ? `${prefix}.${key}` : key;
    output.push(name);
    if (output.length >= 128) break;
    safePaths(value[key], name, depth + 1, output);
  }
  return output;
}

function atPath(value, pathValue) {
  return String(pathValue || "").split(".").filter(Boolean).reduce((current, key) => current?.[key], value);
}

function contractItemArray(value, contract) {
  const items = atPath(value, contract?.response?.itemsPath);
  return Array.isArray(items) ? items : null;
}

function pathsPresent(items, declaredPaths) {
  if (!Array.isArray(items) || !Array.isArray(declaredPaths)) return [];
  return [...new Set(declaredPaths.filter(pathValue => items.some(item => atPath(item, pathValue) != null)))].sort();
}

function declaredLimits(contract) {
  const integerOrNull = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  return {
    documentedMaxQueryChars: integerOrNull(contract?.documentedMaxQueryChars),
    effectiveMaxQueryChars: integerOrNull(contract?.effectiveMaxQueryChars),
    engineSafetyCap: integerOrNull(contract?.engineSafetyCap),
    pageSize: integerOrNull(contract?.pagination?.pageSize),
    maxPageSize: integerOrNull(contract?.pagination?.maxPageSize),
  };
}

function result({providerId, contract, probeType, request, response = null, errorCode = null, errorMessage = null, responseBytes = null, responseHashOverride = null}) {
  const itemArray = response == null ? null : contractItemArray(response, contract);
  let code = errorCode;
  let message = errorMessage;
  if (!code && !itemArray) {
    code = "PROVIDER_SHAPE_ERROR";
    message = "response did not contain the contract-declared item array";
  }
  const responseHash = responseHashOverride || (responseBytes != null
    ? crypto.createHash("sha256").update(responseBytes).digest("hex")
    : response == null ? null : sha256(canonical(response)));
  const safeRequest = {
    providerId,
    method: String(request?.method || contract?.request?.method || "GET").toUpperCase(),
    endpointLabel: safeEndpointLabel(request?.endpoint || contract?.request?.endpoint),
    queryParameter: typeof contract?.query?.parameter === "string" ? contract.query.parameter : null,
    queryValue: "[PROBE QUERY OMITTED]",
    resultLimit: 1,
  };
  const receipt = {
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    providerId,
    probeType,
    endpointLabel: safeRequest.endpointLabel,
    contractHash: contractHash(contract),
    requestHash: sha256(canonical(safeRequest)),
    responseHash,
    observedPaths: response == null ? [] : safePaths(response),
    declaredLimits: declaredLimits(contract),
    rightsEvidencePaths: pathsPresent(itemArray, contract?.rights?.evidencePaths),
    technicalEvidencePaths: pathsPresent(itemArray, [
      ...(contract?.technical?.mimePaths || []), ...(contract?.technical?.bytesPaths || []),
      ...(contract?.technical?.dimensionPaths || []), ...(contract?.technical?.durationPaths || []),
      ...(contract?.technical?.codecPaths || []), ...(contract?.technical?.frameRatePaths || []),
      ...(contract?.technical?.colorSpacePaths || []), ...(contract?.technical?.audioChannelsPaths || []),
    ]),
    verdict: code ? (TRANSIENT_ERRORS.has(code) ? "DEFERRED" : "FAIL") : "PASS",
    error: code ? {code, message: String(message || "probe failed").slice(0, 180)} : null,
    recordedAt: new Date().toISOString(),
  };
  return redactPersistedSecrets(receipt, {root: ROOT});
}

/** Evaluate a normalized, already-acquired adapter fixture without network access. */
export function runFixtureProbe({providerId, contract, fixture} = {}) {
  if (!SAFE_ID.test(String(providerId || "")) || contract?.providerId !== providerId) throw new TypeError("providerId and matching contract are required");
  if (!fixture || typeof fixture !== "object" || Array.isArray(fixture)) throw new TypeError("fixture must be an object");
  if (fixture.error) {
    const code = ERROR_CODES.has(String(fixture.error.code || "")) ? String(fixture.error.code) : "PROVIDER_SHAPE_ERROR";
    const message = code === "CAPABILITY_UNAVAILABLE"
      ? "normalized response fixture is unavailable for contract validation"
      : safeErrorMessage(code);
    return result({providerId, contract, probeType: "fixture", request: fixture.request, errorCode: code, errorMessage: message});
  }
  return result({providerId, contract, probeType: "fixture", request: fixture.request, response: fixture.response ?? fixture});
}

function safeErrorMessage(code) {
  const messages = {
    AUTH_UNAVAILABLE: "required provider credential is unavailable",
    RATE_LIMIT: "provider deferred the qualification request",
    QUOTA_EXHAUSTED: "provider quota is unavailable for qualification",
    TRANSPORT_FAILURE: "provider request could not be completed",
    PROVIDER_SHAPE_ERROR: "provider response did not match the declared shape",
    CAPABILITY_UNAVAILABLE: "contract does not define a safe live probe request",
  };
  return messages[code] || "provider qualification probe failed";
}

function enabledMediaProviderIds(registry, contracts) {
  const rows = (registry?.providers || []).filter(row => row?.enabled === true && MEDIA_PROVIDER_TIERS.has(row.tier));
  const ids = rows.map(row => row.id);
  if (ids.some(id => !SAFE_ID.test(String(id || ""))) || new Set(ids).size !== ids.length) throw new TypeError("provider registry has missing or duplicate enabled media provider IDs");
  const missing = ids.filter(id => !contracts?.providers?.[id]?.contract);
  if (missing.length) throw new Error(`enabled media providers lack contracts: ${missing.sort().join(", ")}`);
  return ids.sort();
}

function liveRequestError(providerId, contract, env) {
  const endpoint = String(contract?.request?.endpoint || "");
  const method = String(contract?.request?.method || "").toUpperCase();
  if (method !== "GET" || providerId === "fixture-local" || providerId === "youtube" || providerId === "usgs-3dep") return "CAPABILITY_UNAVAILABLE";
  const endpointUrl = endpoint.match(/^https?:\/\/[^\s,]+/i)?.[0];
  if (!endpointUrl) return "CAPABILITY_UNAVAILABLE";
  let url;
  try { url = new URL(endpointUrl); } catch { return "CAPABILITY_UNAVAILABLE"; }
  if (url.username || url.password) return "CAPABILITY_UNAVAILABLE";

  const auth = AUTH[providerId];
  const authText = String(contract?.request?.authentication || "");
  const authRequired = auth != null || !/(?:^|\b)(?:none|anonymous|public|keyless|no credential)(?:\b|$)/i.test(authText);
  if (authRequired) {
    if (!auth) return "CAPABILITY_UNAVAILABLE";
    const secret = String(env?.[auth.key] || "").trim();
    if (!secret || /^PENDING$/i.test(secret)) return "AUTH_UNAVAILABLE";
    if (!auth.header && !auth.query) return "CAPABILITY_UNAVAILABLE";
  }
  return null;
}

async function readBoundedBody(response) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  const timeout = setTimeout(() => { void reader.cancel(); }, 3000);
  try {
    while (size < MAX_RESPONSE_BYTES) {
      const {done, value} = await reader.read();
      if (done) break;
      const remaining = MAX_RESPONSE_BYTES - size;
      const chunk = Buffer.from(value).subarray(0, remaining);
      chunks.push(chunk);
      size += chunk.length;
      if (chunk.length < value.length) {
        await reader.cancel();
        const error = new Error("provider probe response exceeds the bounded hash size");
        error.code = "PROBE_RESPONSE_TOO_LARGE";
        throw error;
      }
    }
    if (size >= MAX_RESPONSE_BYTES) {
      await reader.cancel();
      const error = new Error("provider probe response exceeds the bounded hash size");
      error.code = "PROBE_RESPONSE_TOO_LARGE";
      throw error;
    }
  } catch (error) {
    if (error?.code) throw error;
    const timeoutError = new Error("provider probe response read timed out");
    timeoutError.code = "PROBE_RESPONSE_TIMEOUT";
    throw timeoutError;
  } finally { clearTimeout(timeout); reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}

function clampProviderResultLimit(url, options, method) {
  const actualMethod = String(options.method || "GET").toUpperCase();
  if (actualMethod !== String(method || "GET").toUpperCase()) {
    const error = new Error("provider adapter request method differs from the declared probe contract");
    error.code = "PROBE_METHOD_MISMATCH";
    throw error;
  }
  const parsed = new URL(url);
  const limitNames = new Set(["srlimit", "c", "rows", "page_size", "per_page", "limit", "count", "n", "num", "pagesize", "pageSize"]);
  for (const key of parsed.searchParams.keys()) {
    if (!limitNames.has(key)) continue;
    const current = Number(parsed.searchParams.get(key));
    if (Number.isFinite(current) && current > 1) parsed.searchParams.set(key, "1");
  }
  return {url: parsed.toString(), options: {...options, redirect: "error"}};
}

/** Make one bounded adapter request. Unsupported request shapes and absent auth defer safely. */
export async function runLiveProbe({providerId, contract, env = process.env} = {}) {
  if (!SAFE_ID.test(String(providerId || "")) || contract?.providerId !== providerId) throw new TypeError("providerId and matching contract are required");
  const preflightError = liveRequestError(providerId, contract, env || {});
  if (preflightError) return result({providerId, contract, probeType: "live", request: contract.request, errorCode: preflightError, errorMessage: safeErrorMessage(preflightError)});
  const requestDescriptor = {method: contract.request.method, endpoint: contract.request.endpoint};
  let responseBytes = null;
  let responseStatus = null;
  try {
    const adapterResult = await withFetchLimit({
      maxRequests: 1,
      onRequest: (url, options) => clampProviderResultLimit(url, options, contract.request.method),
      onResponse: async response => {
        responseStatus = response.status;
        responseBytes = await readBoundedBody(response);
      },
    }, () => searchProviderQualificationProbe({providerId, contract, env, requestDeadlineMs: 6500}));
    return result({
      providerId,
      contract,
      probeType: "live",
      request: requestDescriptor,
      response: adapterResult,
      responseHashOverride: responseBytes == null ? null : crypto.createHash("sha256").update(responseBytes).digest("hex"),
    });
  } catch (error) {
    const status = Number(responseStatus || error?.status || 0);
    const explicitCode = String(error?.code || "");
    const code = status === 401 || status === 403 || explicitCode === "AUTH_UNAVAILABLE" ? "AUTH_UNAVAILABLE"
      : status === 429 || explicitCode === "RATE_LIMIT" ? "RATE_LIMIT"
        : ["PROBE_REQUEST_LIMIT_REACHED", "PROBE_RESPONSE_TOO_LARGE", "PROBE_RESPONSE_TIMEOUT", "PROBE_METHOD_MISMATCH"].includes(explicitCode) ? "CAPABILITY_UNAVAILABLE"
          : ["PROVIDER_SHAPE_ERROR", "SCHEMA_MISMATCH", "MISSING_FIELD"].includes(explicitCode) ? explicitCode
            : status >= 500 || explicitCode === "TRANSPORT_FAILURE" ? "TRANSPORT_FAILURE"
              : "PROVIDER_SHAPE_ERROR";
    let observedResponse = null;
    if (responseBytes != null) {
      try { observedResponse = JSON.parse(responseBytes.toString("utf8")); }
      catch { observedResponse = null; }
    }
    return result({
      providerId,
      contract,
      probeType: "live",
      request: requestDescriptor,
      response: observedResponse,
      responseHashOverride: responseBytes == null ? null : crypto.createHash("sha256").update(responseBytes).digest("hex"),
      errorCode: code,
      errorMessage: safeErrorMessage(code),
    });
  }
}

function validateReceipt(receipt) {
  const required = ["schemaVersion", "providerId", "probeType", "endpointLabel", "contractHash", "requestHash", "responseHash", "observedPaths", "declaredLimits", "rightsEvidencePaths", "technicalEvidencePaths", "verdict", "error", "recordedAt"];
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) throw new TypeError("receipt must be an object");
  if (required.some(key => !Object.hasOwn(receipt, key)) || Object.keys(receipt).some(key => !required.includes(key))) throw new TypeError("receipt has missing or additional fields");
  if (receipt.schemaVersion !== RECEIPT_SCHEMA_VERSION || !SAFE_ID.test(receipt.providerId) || !["fixture", "live"].includes(receipt.probeType)) throw new TypeError("receipt identity is invalid");
  if (!/^[a-f0-9]{64}$/.test(receipt.contractHash) || !/^[a-f0-9]{64}$/.test(receipt.requestHash) || !(receipt.responseHash === null || /^[a-f0-9]{64}$/.test(receipt.responseHash))) throw new TypeError("receipt hashes are invalid");
  const pathListValid = value => Array.isArray(value) && value.length <= 128 && value.every(item => typeof item === "string" && item.length <= 320 && /^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/.test(item)) && new Set(value).size === value.length;
  if (!pathListValid(receipt.observedPaths) || !pathListValid(receipt.rightsEvidencePaths) || !pathListValid(receipt.technicalEvidencePaths)) throw new TypeError("receipt observations are invalid");
  const limitKeys = ["documentedMaxQueryChars", "effectiveMaxQueryChars", "engineSafetyCap", "pageSize", "maxPageSize"];
  if (!receipt.declaredLimits || typeof receipt.declaredLimits !== "object" || Array.isArray(receipt.declaredLimits) || JSON.stringify(Object.keys(receipt.declaredLimits).sort()) !== JSON.stringify([...limitKeys].sort())) throw new TypeError("receipt limits are invalid");
  if (limitKeys.some(key => receipt.declaredLimits[key] !== null && (!Number.isSafeInteger(receipt.declaredLimits[key]) || receipt.declaredLimits[key] < 1))) throw new TypeError("receipt limit values are invalid");
  if (typeof receipt.endpointLabel !== "string" || receipt.endpointLabel.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(receipt.endpointLabel)) throw new TypeError("receipt endpoint label is invalid");
  if (!["PASS", "FAIL", "DEFERRED"].includes(receipt.verdict)) throw new TypeError("receipt verdict is invalid");
  if (receipt.error !== null && (!receipt.error || !ERROR_CODES.has(receipt.error.code) || typeof receipt.error.message !== "string" || receipt.error.message.length < 1 || receipt.error.message.length > 180 || Object.keys(receipt.error).some(key => !["code", "message"].includes(key)))) throw new TypeError("receipt error is invalid");
  if ((receipt.verdict === "PASS") !== (receipt.error === null)) throw new TypeError("receipt verdict and error disagree");
  if (!Number.isFinite(Date.parse(receipt.recordedAt))) throw new TypeError("receipt timestamp is invalid");
  if (JSON.stringify(redactPersistedSecrets(receipt, {root: ROOT})) !== JSON.stringify(receipt)) throw new TypeError("receipt contains secret-shaped data");
  return receipt;
}

/** Persist one secret-safe receipt under this order's receipts directory. */
export function writeProviderQualificationReceipt({root = ROOT, receipt} = {}) {
  validateReceipt(receipt);
  const base = path.resolve(root, "plan", "orders", "W287", "receipts");
  fs.mkdirSync(base, {recursive: true});
  const file = path.join(base, `${receipt.providerId}.${receipt.probeType}.receipt.json`);
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const safe = redactPersistedSecrets(receipt, {root});
  fs.writeFileSync(temp, `${JSON.stringify(safe, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temp, file); }
  catch (error) { try { fs.rmSync(temp, {force: true}); } catch { /* Best effort cleanup. */ } throw error; }
  return file;
}

async function runLiveMatrix() {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8"));
  const contracts = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_contracts.json"), "utf8"));
  const env = {...loadEnv(ROOT), ...process.env};
  for (const providerId of enabledMediaProviderIds(registry, contracts)) {
    const contract = contracts.providers[providerId]?.contract;
    const receipt = await runLiveProbe({providerId, contract, env});
    writeProviderQualificationReceipt({root: ROOT, receipt});
    process.stdout.write(`${providerId}\t${receipt.verdict}\t${receipt.error?.code || "OK"}\n`);
  }
}

async function runFixtureMatrix() {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8"));
  const contracts = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_contracts.json"), "utf8"));
  for (const providerId of enabledMediaProviderIds(registry, contracts)) {
    const contract = contracts.providers[providerId]?.contract;
    const fixtureFile = path.join(ROOT, "build", "tools", "fixtures", "provider-probes", `${providerId}.json`);
    let fixture = null;
    if (fs.existsSync(fixtureFile)) {
      try { fixture = JSON.parse(fs.readFileSync(fixtureFile, "utf8")); }
      catch { fixture = null; }
    }
    const hasResponseBody = fixture && typeof fixture === "object" && !Array.isArray(fixture)
      && fixture.provider === providerId && Object.hasOwn(fixture, "response");
    const receipt = hasResponseBody
      ? runFixtureProbe({providerId, contract, fixture})
      : runFixtureProbe({providerId, contract, fixture: {error: {code: "CAPABILITY_UNAVAILABLE"}}});
    writeProviderQualificationReceipt({root: ROOT, receipt});
    process.stdout.write(`${providerId}\t${receipt.verdict}\t${receipt.error?.code || "OK"}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--live")) {
    await runLiveMatrix();
  } else if (process.argv.includes("--fixtures")) {
    await runFixtureMatrix();
  } else {
    process.stdout.write("Usage: node build/tools/provider_probe.mjs --fixtures | --live (Director environment only)\n");
  }
}
