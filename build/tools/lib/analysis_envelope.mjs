// Shared production-safe analysis envelope.
//
// Analysis may narrow or rank work, but it never creates review evidence or authority. Every
// result is bound to the input bytes (or an explicit immutable input hash), the executable
// provider/model/backend contract, and a reducer version. Cache entries are disposable and live
// only under the repository's bounded analysis cache.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {renameWithRetry} from "./files.mjs";
import {buildReuseIdentityFromPaths} from "./reuse_identity.mjs";

export const ANALYSIS_ENVELOPE_SCHEMA_VERSION = 1;
export const ANALYSIS_REDUCER_VERSION = "analysis-envelope-reducer-v1";

const text = (value) => String(value ?? "").trim();
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function stable(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(stable);
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]));
}

export function stableAnalysisJson(value) {
  return JSON.stringify(stable(value));
}

function safeNamespace(value) {
  const normalized = text(value).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "default";
}

function rootContained(root, candidate) {
  const projectRoot = path.resolve(root || process.cwd());
  const resolved = path.resolve(candidate);
  return resolved === projectRoot || resolved.startsWith(`${projectRoot}${path.sep}`);
}

export function analysisInputIdentity(input, {root = process.cwd(), allowExternalPaths = false} = {}) {
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    const bytes = Buffer.from(input);
    return {kind: "bytes", hash: sha256(bytes), bytes: bytes.length};
  }
  if (typeof input === "string") {
    const candidate = path.resolve(root, input);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      if (!allowExternalPaths && !rootContained(root, candidate)) return {kind: "path-rejected", hash: null, path: candidate};
      const bytes = fs.readFileSync(candidate);
      return {kind: "file", hash: sha256(bytes), bytes: bytes.length, path: candidate};
    }
    return {kind: "text", hash: sha256(Buffer.from(input)), bytes: Buffer.byteLength(input)};
  }
  if (input && typeof input === "object" && text(input.contentHash)) {
    return {kind: "bound", hash: text(input.contentHash), source: text(input.source || "explicit")};
  }
  const serialized = stableAnalysisJson(input ?? null);
  return {kind: "structured", hash: sha256(Buffer.from(serialized)), bytes: Buffer.byteLength(serialized)};
}

export function analysisIdentity({input, inputHash, root = process.cwd(), capability = "analysis", operation = "analyze", provider = "local", model = "deterministic", backend = "default", contract = {}, reducerVersion = ANALYSIS_REDUCER_VERSION} = {}) {
  const content = inputHash ? {kind: "bound", hash: text(inputHash)} : analysisInputIdentity(input, {root});
  const identity = {
    schemaVersion: ANALYSIS_ENVELOPE_SCHEMA_VERSION,
    capability: text(capability) || "analysis",
    operation: text(operation) || "analyze",
    input: content,
    provider: text(provider) || "local",
    model: text(model) || "deterministic",
    backend: text(backend) || "default",
    contract: stable(contract || {}),
    reducerVersion: text(reducerVersion) || ANALYSIS_REDUCER_VERSION,
  };
  const reuseIdentity = buildReuseIdentityFromPaths({
    scope: "task-cache:analysis",
    engineRoot: fs.existsSync(path.join(root, "build/tools/lib/analysis_envelope.mjs"))
      ? root
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.."),
    projectRoot: root,
    engineFiles: ["build/tools/lib/analysis_envelope.mjs"],
    routeRevision: {capability: identity.capability, operation: identity.operation, provider: identity.provider, model: identity.model, backend: identity.backend},
    inputs: {input: identity.input, contract: identity.contract, reducerVersion: identity.reducerVersion},
  });
  return {...identity, reuseIdentity, hash: reuseIdentity.identitySha256};
}

export function analysisCacheFile(root, namespace, identity) {
  const projectRoot = path.resolve(root || process.cwd());
  const cacheRoot = path.resolve(projectRoot, "build", "task_cache", "analysis", safeNamespace(namespace));
  const file = path.join(cacheRoot, `${text(identity?.hash) || "missing"}.json`);
  const relative = path.relative(projectRoot, file);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("analysis cache path escaped project root");
  return file;
}

export function readAnalysisCache(file, identity) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (doc?.schemaVersion !== ANALYSIS_ENVELOPE_SCHEMA_VERSION) return null;
    if (doc?.identity?.hash !== identity?.hash) return null;
    return doc;
  } catch {
    return null;
  }
}

export function writeAnalysisCache(file, envelope) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(envelope)}\n`);
  renameWithRetry(temporary, file, {removeSourceOnFailure: true});
  return file;
}

function timeoutError(timeoutMs) {
  const error = new Error(`analysis timed out after ${timeoutMs}ms`);
  error.code = "ANALYSIS_TIMEOUT";
  return error;
}

async function boundedInvoke(invoke, timeoutMs) {
  const limit = Math.max(1, Number(timeoutMs) || 30_000);
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(invoke),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError(limit)), limit); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runAnalysis({root = process.cwd(), namespace = "default", identity, invoke, fallback = null, timeoutMs = 30_000, cache = true, provenance = {}, allowCache = true} = {}) {
  if (!identity?.hash) throw new Error("analysis envelope requires a hash-bound identity");
  const file = analysisCacheFile(root, namespace, identity);
  const base = {
    schemaVersion: ANALYSIS_ENVELOPE_SCHEMA_VERSION,
    identity,
    provenance: {
      provider: text(provenance.provider) || "local",
      model: text(provenance.model) || "deterministic",
      backend: text(provenance.backend) || "default",
      authoritative: false,
      evidenceAdmission: false,
      ...provenance,
      authoritative: false,
      evidenceAdmission: false,
    },
    cache: {file, enabled: cache === true, hit: false},
  };
  if (cache && allowCache) {
    const cached = readAnalysisCache(file, identity);
    if (cached) return {...cached, status: "cache-hit", cache: {...cached.cache, file, enabled: true, hit: true}};
  }
  try {
    if (typeof invoke !== "function") throw new Error("analysis adapter is not wired");
    const value = await boundedInvoke(invoke, timeoutMs);
    const envelope = {...base, ok: true, status: "ok", value, fallback: false};
    if (cache) writeAnalysisCache(file, envelope);
    return envelope;
  } catch (error) {
    let value = null;
    if (typeof fallback === "function") {
      try { value = await fallback(error); } catch { value = null; }
    } else if (fallback !== undefined) value = fallback;
    return {
      ...base,
      ok: value !== null && value !== undefined,
      status: value !== null && value !== undefined ? "fallback" : "unavailable",
      value,
      fallback: true,
      error: {classification: text(error?.code) || "ANALYSIS_UNAVAILABLE", message: text(error?.message) || "analysis unavailable"},
    };
  }
}

/**
 * Deterministic local byte identity used by shortlist/triage stages. It is deliberately
 * non-authoritative: it can identify duplicate bytes and improve reuse accounting, but cannot
 * produce a semantic verdict or action window.
 */
export function localFileAnalysis({root = process.cwd(), filePath, operation = "content-identity", contract = {}, maxBytes = 32 * 1024 * 1024} = {}) {
  const resolved = path.resolve(root, String(filePath || ""));
  if (!rootContained(root, resolved) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return {ok: false, status: "unavailable", reason: "local-file-not-available", value: null};
  const stat = fs.statSync(resolved);
  if (Number.isFinite(Number(maxBytes)) && Number(maxBytes) >= 0 && stat.size > Number(maxBytes)) return {ok: false, status: "unavailable", reason: "local-file-size-cap", value: null};
  const identity = analysisIdentity({input: resolved, root, capability: "local-deterministic-analysis", operation, provider: "local-deterministic", model: "byte-identity-v1", backend: "node-fs", contract});
  const bytes = stat.size;
  return {
    ok: true,
    status: "ok",
    identity,
    value: {contentHash: identity.input.hash, bytes, path: resolved},
    provenance: {provider: "local-deterministic", model: "byte-identity-v1", backend: "node-fs", authoritative: false, evidenceAdmission: false},
    cache: {enabled: false, hit: false},
    fallback: false,
  };
}
