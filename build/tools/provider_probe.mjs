#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {contractHash, sha256} from "./lib/provider_contracts.mjs";
import {redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {loadEnv} from "./lib/env.mjs";
import {searchProviderQualificationProbe,resolveProjectYoutubeExecutable,youtubeQualificationArguments} from "./lib/provider_clients.mjs";
import {request as httpRequest, withFetchLimit} from "./lib/http.mjs";
import {collectQualificationEvidence, validateQualificationReceipt} from "./lib/provider_qualification_evidence.mjs";
import {queryTermsForLimit} from "./lib/provider_query_terms.mjs";
import {providerCredentialFingerprint, receiptIdentityFor, RECEIPT_IDENTITY_SUFFIX} from "./lib/provider_qualification_release.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";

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
  sketchfab: {key: "SKETCHFAB_API_TOKEN", header: "authorization", prefix: "Token "},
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
  brandfetch: {key: "BRANDFETCH_CLIENT_ID", query: "c"},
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
  if (!value || typeof value !== "object" || depth > 12 || output.length >= 128) return output;
  for (const key of Object.keys(value).sort()) {
    if (!/^[A-Za-z0-9_$-]{1,80}$/.test(key)) continue;
    if (output.length >= 128) break;
    const name = prefix ? `${prefix}.${key}` : key;
    output.push(name);
    if (output.length >= 128) break;
    safePaths(value[key], name, depth + 1, output);
  }
  return output;
}

function contractItemArray(value, contract) {
  const pathValue = contract?.qualificationProbe?.options?.evidenceItemsPath || contract?.response?.itemsPath;
  const items = String(pathValue || "").split(".").reduce((current, key) => current != null && Object.hasOwn(current, key) ? current[key] : undefined, value);
  return Array.isArray(items) ? items : null;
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

function result({providerId, contract, probeType, request, response = null, errorCode = null, errorMessage = null, responseBytes = null, responseHashOverride = null, requestHashOverride = null}) {
  const itemArray = response == null ? null : contractItemArray(response, contract);
  let code = errorCode;
  let message = errorMessage;
  if (!code && !itemArray) {
    code = "PROVIDER_SHAPE_ERROR";
    message = "response did not contain the contract-declared item array";
  }
  let evidence = {observedPaths: response == null ? [] : safePaths(response), rightsEvidencePaths: [], technicalEvidencePaths: []};
  if (!code && response != null) {
    try { evidence = collectQualificationEvidence({response, contract}); }
    catch (error) { code = ERROR_CODES.has(error?.code) ? error.code : "PROVIDER_SHAPE_ERROR"; message = error?.message || "provider evidence was invalid"; }
  }
  const responseHash = responseHashOverride || (responseBytes != null
    ? crypto.createHash("sha256").update(responseBytes).digest("hex")
    : response == null ? null : sha256(canonical(response)));
  const safeRequest = {
    providerId,
    method: String(request?.method || contract?.request?.method || "GET").toUpperCase(),
    endpointLabel: safeEndpointLabel(request?.endpoint || contract?.request?.endpoint),
    queryParameter: typeof contract?.query?.parameter === "string" ? contract.query.parameter : null,
    queryKind: contract?.qualificationProbe?.queryKind || "keyword",
    query: contract?.qualificationProbe?.query || "",
    queryOptions: contract?.qualificationProbe?.options || {},
    resultLimit: contract?.qualificationProbe?.pageSize || 1,
    maxRequests: contract?.qualificationProbe?.maxRequests || 1,
    contractHash: contractHash(contract),
    ...(providerId === "youtube" ? {transport:"yt-dlp-process",executable:path.basename(process.env.YT_DLP_PATH || process.env.YT_DLP_PYTHON || "python"),arguments:[...(process.env.YT_DLP_PATH?[]:["-m","yt_dlp"]),"--skip-download","--no-playlist","--playlist-end","1","--dump-single-json","--no-warnings","--socket-timeout","10","--retries","0",`ytsearch1:${contract.qualificationProbe.query}`]} : {}),
  };
  const receipt = {
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    providerId,
    probeType,
    endpointLabel: safeRequest.endpointLabel,
    contractHash: contractHash(contract),
    requestHash: requestHashOverride || sha256(canonical(safeRequest)),
    responseHash,
    observedPaths: evidence.observedPaths,
    declaredLimits: declaredLimits(contract),
    rightsEvidencePaths: evidence.rightsEvidencePaths,
    technicalEvidencePaths: evidence.technicalEvidencePaths,
    verdict: code ? (TRANSIENT_ERRORS.has(code) ? "DEFERRED" : "FAIL") : "PASS",
    error: code ? {code, message: String(message || "probe failed").slice(0, 180)} : null,
    recordedAt: new Date().toISOString(),
  };
  const validation = validateQualificationReceipt({receipt, contract});
  if (!validation.ok && receipt.verdict === "PASS") {
    receipt.verdict = "FAIL";
    receipt.error = {code: "PROVIDER_SHAPE_ERROR", message: "provider qualification evidence failed validation"};
  }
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
  const probe = contract?.qualificationProbe;
  if (!probe || !Array.isArray(probe.allowedEndpoints) || !probe.allowedEndpoints.length || providerId === "fixture-local") return "CAPABILITY_UNAVAILABLE";
  if (!providerHasReviewedFreeRoute(providerId, contract)) return "CAPABILITY_UNAVAILABLE";
  if (providerId === "youtube") return null;
  if (!new Set(["GET", "POST", "HEAD"]).has(method)) return "CAPABILITY_UNAVAILABLE";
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

function providerHasReviewedFreeRoute(providerId, contract) {
  try {
    const docs = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "provider_docs_audit.json"), "utf8"));
    const audit = docs.providers?.[providerId], evidence = contract.queryLimitEvidence;
    return contract.costPolicy?.billingClass === "free" && contract.costPolicy?.incrementalCostUsd === 0
      && contract.costPolicy?.currency === "USD" && typeof contract.costPolicy?.evidenceRef === "string"
      && ["healthy", "needs-live-probe"].includes(audit?.status) && Array.isArray(audit.docsUrls)
      && audit.docsUrls.includes(contract.costPolicy.evidenceRef) && audit.docsUrls.includes(evidence?.evidenceRef)
      && Array.isArray(audit.sourceHashes)
      && audit.sourceHashes.some(row => row.url === evidence.evidenceRef && row.sha256 === evidence.sourceSha256 && row.status === "fetched")
      && audit.sourceHashes.some(row => row.url === contract.costPolicy.evidenceRef && /^[a-f0-9]{64}$/.test(String(row.sha256 || "")) && row.status === "fetched")
      && Number.isFinite(Date.parse(audit.verifiedAt)) && Date.parse(audit.verifiedAt) <= Date.now()
      && Number.isFinite(Date.parse(evidence.reviewedAt)) && Date.parse(evidence.reviewedAt) <= Date.now();
  } catch { return false; }
}

async function fetchSketchfabArchiveBounded(url, {maxBytes, deadlineMs}) {
  let response;
  try {
    response = await httpRequest(url, {
      method: "GET",
      headers: {accept: "application/zip, model/gltf-binary"},
      signal: AbortSignal.timeout(deadlineMs),
      redirect: "error",
    }, deadlineMs);
  } catch {
    const error = new Error("Sketchfab bounded archive transfer failed");
    error.code = "TRANSPORT_FAILURE";
    throw error;
  }
  if (!response.ok) {
    const error = new Error("Sketchfab bounded archive transfer failed");
    error.status = response.status;
    error.headers = response.headers;
    await response.body?.cancel().catch(() => {});
    throw error;
  }
  const advertised = Number(response.headers.get("content-length"));
  if (Number.isSafeInteger(advertised) && advertised > maxBytes) {
    await response.body?.cancel().catch(() => {});
    const error = new Error("Sketchfab archive exceeds its declared qualification bound");
    error.code = "SIZE_LIMIT";
    throw error;
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks = [];
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      const bytes = Buffer.from(value);
      total += bytes.length;
      if (total > maxBytes) {
        await reader.cancel();
        const error = new Error("Sketchfab archive exceeds its declared qualification bound");
        error.code = "SIZE_LIMIT";
        throw error;
      }
      chunks.push(bytes);
    }
  } catch (error) {
    if (error?.code === "SIZE_LIMIT") throw error;
    const failure = new Error("Sketchfab bounded archive transfer failed");
    failure.code = "TRANSPORT_FAILURE";
    throw failure;
  }
  return Buffer.concat(chunks, total);
}

async function readBoundedBody(response, maxBytes = MAX_RESPONSE_BYTES, idleMs = 3000) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; void reader.cancel(); }, idleMs);
  try {
    while (size <= maxBytes) {
      const {done, value} = await reader.read();
      if (done) break;
      const remaining = maxBytes + 1 - size;
      const chunk = Buffer.from(value).subarray(0, remaining);
      chunks.push(chunk);
      size += chunk.length;
      if (size > maxBytes || chunk.length < value.length) {
        await reader.cancel();
        const error = new Error("provider probe response exceeds the bounded hash size");
        error.code = "PROBE_RESPONSE_TOO_LARGE";
        throw error;
      }
    }
    if (timedOut) {
      const error = new Error("provider probe response read timed out");
      error.code = "PROBE_RESPONSE_TIMEOUT";
      throw error;
    }
    if (size > maxBytes) {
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
  return Buffer.concat(chunks, Math.min(size,maxBytes));
}

function clampProviderResultLimit(url, options, method, desiredLimit = 1, providerId = "") {
  const actualMethod = String(options.method || "GET").toUpperCase();
  if (actualMethod !== String(method || "GET").toUpperCase()) {
    const error = new Error("provider adapter request method differs from the declared probe contract");
    error.code = "PROBE_METHOD_MISMATCH";
    throw error;
  }
  const parsed = new URL(url);
  const limitNames = new Set(["srlimit", "c", "rows", "page_size", "per_page", "limit", "count", "n", "num", "pagesize", "pageSize"]);
  for (const key of parsed.searchParams.keys()) {
    if (!limitNames.has(key) || providerId === "brandfetch" && key === "c") continue;
    const current = Number(parsed.searchParams.get(key));
    if (Number.isFinite(current)) parsed.searchParams.set(key, String(Math.max(Number(desiredLimit) || 1, current > desiredLimit ? desiredLimit : current)));
  }
  return {url: parsed.toString(), options: {...options, redirect: "error"}};
}

/** Make one bounded adapter request. Unsupported request shapes and absent auth defer safely. */
export async function runLiveProbe({providerId, contract, env = process.env} = {}) {
  if (!SAFE_ID.test(String(providerId || "")) || contract?.providerId !== providerId) throw new TypeError("providerId and matching contract are required");
  const preflightError = liveRequestError(providerId, contract, env || {});
  if (preflightError) return result({providerId, contract, probeType: "live", request: contract.request, errorCode: preflightError, errorMessage: safeErrorMessage(preflightError)});
  const yt = providerId === "youtube" ? resolveProjectYoutubeExecutable({qualificationOnly:true}) : null;
  const ytArgs = providerId === "youtube" ? youtubeQualificationArguments(contract.qualificationProbe?.query) : null;
  const requestDescriptor = providerId === "youtube" ? {executable:path.basename(yt.command),arguments:[...yt.argsPrefix,...ytArgs]} : {method: contract.request.method, endpoint: contract.request.endpoint};
  let responseBytes = null;
  let responseStatus = null;
  const exchanges = [];
  const probe = contract.qualificationProbe;
  if (!probe || probe.query.length > (contract.effectiveMaxQueryChars ?? contract.engineSafetyCap)) return result({providerId, contract, probeType: "live", request: requestDescriptor, errorCode: "CAPABILITY_UNAVAILABLE", errorMessage: "qualification query exceeds the effective character limit"});
  try {
    const adapterResult = await withFetchLimit({
      maxRequests: probe.maxRequests,
      fetchImpl: async (url, options) => {
        const response = await globalThis.fetch(url, {...options, redirect:"manual"});
        if (response.status >= 300 && response.status < 400) {
          const error = new Error("qualification probe received a redirect outside the bounded request transcript");
          error.code = "TRANSPORT_FAILURE";
          error.status = response.status;
          try { await response.body?.cancel(); } catch { /* Discard redirect body. */ }
          throw error;
        }
        return response;
      },
      onRequest: (url, options) => {
        const bounded = clampProviderResultLimit(url, options, options.method || contract.request.method, probe.pageSize, providerId);
        const parsed = new URL(bounded.url);
        const allowed = probe.allowedEndpoints.some(endpoint => { try { const u = new URL(endpoint); return u.origin === parsed.origin && (parsed.pathname === u.pathname || parsed.pathname.startsWith(u.pathname)); } catch { return false; } })
          || providerId === "sketchfab" && probe.allowedEndpoints.includes("https://s3.amazonaws.com/") && parsed.protocol === "https:" && /(?:^|\.)s3\.amazonaws\.com$/i.test(parsed.hostname) && parsed.pathname.startsWith("/archives/");
        if (!allowed) { const error = new Error("qualification probe destination is not allowed by its contract"); error.code = "CAPABILITY_UNAVAILABLE"; throw error; }
        const queryNames=new Set([contract.query?.parameter,"q","query","search","srsearch","search_api_fulltext"].filter(Boolean));
        const maxChars=contract.effectiveMaxQueryChars??contract.engineSafetyCap;
        for(const [key,value] of parsed.searchParams)if(queryNames.has(key)&&queryTermsForLimit(contract,value).length>maxChars){const error=new Error("query exceeds the effective character limit");error.code="CAPABILITY_UNAVAILABLE";throw error;}
        if(typeof bounded.options.body==="string"){try{const body=JSON.parse(bounded.options.body);for(const [key,value]of Object.entries(body))if(queryNames.has(key)&&typeof value==="string"&&value.length>maxChars){const error=new Error("query exceeds the effective character limit");error.code="CAPABILITY_UNAVAILABLE";throw error;}}catch(error){if(error?.code==="CAPABILITY_UNAVAILABLE")throw error;}}
        const params = Object.fromEntries([...parsed.searchParams.entries()].map(([key, value]) => [/^(?:key|api_key|token|c|client_id)$/i.test(key) ? key : key, /^(?:key|api_key|token|c|client_id)$/i.test(key) ? "[REDACTED]" : value]));
        let body;
        if (typeof bounded.options.body === "string") { try { body = JSON.parse(bounded.options.body); } catch { body = "[NON-JSON BODY OMITTED]"; } }
        const redactBody=(value,key="")=>/^(?:key|api[_-]?key|token|client[_-]?id|secret)$/i.test(key)?"[REDACTED]":Array.isArray(value)?value.map(item=>redactBody(item)):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([name,item])=>[name,redactBody(item,name)])):value;
        exchanges.push({sequence: exchanges.length + 1, method: String(bounded.options.method || "GET").toUpperCase(), endpoint: `${parsed.origin}${parsed.pathname}`, params, ...(body!==undefined?{body:redactBody(body)}:{})});
        return bounded;
      },
      onResponse: async response => {
        responseStatus = response.status;
        responseBytes = await readBoundedBody(response, probe.maxResponseBytes, Math.min(probe.deadlineMs, 10000));
        if (exchanges.length) exchanges.at(-1).response = {status: response.status, sha256: crypto.createHash("sha256").update(responseBytes).digest("hex")};
      },
    }, () => searchProviderQualificationProbe({
      providerId, contract, env, requestDeadlineMs: probe.deadlineMs,
      ...(providerId === "sketchfab" ? {fetchArchiveImpl: (url, limits) => fetchSketchfabArchiveBounded(url, {...limits, deadlineMs: probe.deadlineMs})} : {}),
    }));
    const responseHash = exchanges.length === 1 ? exchanges[0].response.sha256 : exchanges.length ? sha256(exchanges.map(row => ({sequence: row.sequence, method: row.method, endpointLabel: safeEndpointLabel(row.endpoint), status: row.response?.status, responseSha256: row.response?.sha256}))) : adapterResult.rawResponseHash || sha256(adapterResult);
    const requestHash = exchanges.length ? sha256(exchanges.map(({sequence, method, endpoint, params, body}) => ({sequence, method, endpoint, params, ...(body!==undefined?{body}:{}), contractHash: contractHash(contract)}))) : sha256({providerId,contractHash:contractHash(contract),probe:contract.qualificationProbe,executable:path.basename(yt.command),arguments:[...yt.argsPrefix,...ytArgs]});
    return result({
      providerId,
      contract,
      probeType: "live",
      request: requestDescriptor,
      response: adapterResult,
      responseHashOverride: responseHash,
      requestHashOverride: requestHash,
    });
  } catch (error) {
    const status = Number(responseStatus || error?.status || 0);
    const explicitCode = String(error?.code || "");
    const authRequired = Boolean(AUTH[providerId]);
    const code = status === 401 || status === 403 && authRequired || explicitCode === "AUTH_UNAVAILABLE" ? "AUTH_UNAVAILABLE"
      : explicitCode === "YOUTUBE_COOLDOWN" ? "RATE_LIMIT"
      : status === 429 || explicitCode === "RATE_LIMIT" ? "RATE_LIMIT"
        : providerId === "youtube" && ["ENOENT", "EPERM", "EACCES"].includes(explicitCode) ? "CAPABILITY_UNAVAILABLE"
        : ERROR_CODES.has(explicitCode) ? explicitCode
          : ["PROBE_REQUEST_LIMIT_REACHED", "PROBE_RESPONSE_TOO_LARGE", "PROBE_METHOD_MISMATCH"].includes(explicitCode) ? "CAPABILITY_UNAVAILABLE"
          : explicitCode === "PROBE_RESPONSE_TIMEOUT" || status === 403 || status >= 500 || explicitCode === "TRANSPORT_FAILURE" ? "TRANSPORT_FAILURE"
              : "PROVIDER_SHAPE_ERROR";
    let observedResponse = null;
    if (responseBytes != null) {
      try { observedResponse = JSON.parse(responseBytes.toString("utf8")); }
      catch { observedResponse = null; }
    }
    const responseHash = exchanges.length > 1 ? sha256(exchanges.filter(row => row.response).map(row => ({sequence: row.sequence, method: row.method, endpointLabel: safeEndpointLabel(row.endpoint), status: row.response.status, responseSha256: row.response.sha256}))) : responseBytes == null ? null : crypto.createHash("sha256").update(responseBytes).digest("hex");
    return result({
      providerId,
      contract,
      probeType: "live",
      request: requestDescriptor,
      response: observedResponse,
      responseHashOverride: responseHash,
      requestHashOverride: exchanges.length ? sha256(exchanges.map(({sequence, method, endpoint, params, body}) => ({sequence, method, endpoint, params, ...(body !== undefined ? {body} : {}), contractHash: contractHash(contract)}))) : null,
      errorCode: code,
      errorMessage: providerId === "youtube" && ["CAPABILITY_UNAVAILABLE","TRANSPORT_FAILURE"].includes(code) ? String(error?.message||safeErrorMessage(code)).slice(0,180) : safeErrorMessage(code),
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
  let credentialFingerprint=null;
  try { const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8")); const provider=registry.providers.find(row=>row.id===safe.providerId); credentialFingerprint=providerCredentialFingerprint({provider,env:{...loadEnv(root),...process.env}}); } catch {}
  const reuse=providerPreflightReuseIdentity({root,step:"provider-qualification",providerId:safe.providerId,credentialFingerprint,route:safe.endpointLabel,adapter:"provider-probe-v1",validatorFiles:["build/tools/provider_probe.mjs","build/tools/lib/provider_contracts.mjs"],inputs:{contractHash:safe.contractHash,requestHash:safe.requestHash,probeType:safe.probeType}});
  recordProviderReuse({root,identity:reuse,outcome:safe.verdict==="PASS"&&safe.error===null?"ran":"miss",missReason:"probe-error-or-deferred"});
  return file;
}

export function writeProviderReceiptIdentity({receiptFile, provider, env} = {}) {
  const receiptBytes = fs.readFileSync(receiptFile), receipt = JSON.parse(receiptBytes.toString("utf8"));
  if (receipt.probeType !== "live") return null;
  const identity = receiptIdentityFor({providerId: receipt.providerId, receiptBytes, receipt, credentialFingerprint: providerCredentialFingerprint({provider, env})});
  const file = path.join(path.dirname(receiptFile), `${receipt.providerId}${RECEIPT_IDENTITY_SUFFIX}`), temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(identity, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temp, file); } catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
  return file;
}

async function runLiveMatrix(providerFilter = null) {
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8"));
  const contracts = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_contracts.json"), "utf8"));
  const liveProviderIds = enabledMediaProviderIds(registry, contracts).filter(id => id !== "fixture-local");
  const registered = new Set(liveProviderIds);
  if (providerFilter && !registered.has(providerFilter)) throw new Error(`--provider must name an enabled registered media provider: ${providerFilter}`);
  const env = {...loadEnv(ROOT), ...process.env};
  for (const providerId of liveProviderIds.filter(id => !providerFilter || id === providerFilter)) {
    const contract = contracts.providers[providerId]?.contract;
    const receipt = await runLiveProbe({providerId, contract, env});
    const receiptFile = writeProviderQualificationReceipt({root: ROOT, receipt});
    writeProviderReceiptIdentity({receiptFile, provider: registry.providers.find(row => row.id === providerId), env});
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
    const providerIndex = process.argv.indexOf("--provider");
    const providerFilter = providerIndex >= 0 ? process.argv[providerIndex + 1] : null;
    if (providerIndex >= 0 && (!providerFilter || providerFilter.startsWith("--"))) throw new Error("--provider requires an enabled registered provider ID");
    await runLiveMatrix(providerFilter);
  } else if (process.argv.includes("--fixtures")) {
    await runFixtureMatrix();
  } else {
    process.stdout.write("Usage: node build/tools/provider_probe.mjs --fixtures | --live [--provider <registered-id>] (Director environment only)\n");
  }
}
