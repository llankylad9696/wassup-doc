import fs from "node:fs";
import path from "node:path";
import {canonicalizeForHash, sha256Hex} from "./stage_input_fingerprint.mjs";
import {redactPersistedSecrets} from "./secret_redaction.mjs";

const HASH = /^sha256:[a-f0-9]{64}$/;
// Generic fail-closed refusal on top of the owner validator: a failed, uncertain, deferred, truncated or
// nonterminal result is never reusable, whatever the owner validator says.
const NON_TERMINAL_REASONS = new Set(["length", "max_tokens", "max_output_tokens", "content_filter", "incomplete", "timeout", "error"]);
function refusedResult(result) {
  if (!result || typeof result !== "object") return "result-missing";
  if (["FAIL", "UNCERTAIN", "DEFERRED"].includes(String(result.status ?? result.verdict ?? "").toUpperCase())) return "result-not-pass";
  if (result.truncated === true || result.incomplete === true) return "result-truncated";
  for (const key of ["finishReason", "finish_reason", "stopReason", "stop_reason"])
    if (result[key] != null && NON_TERMINAL_REASONS.has(String(result[key]).toLowerCase())) return "result-nonterminal";
  return null;
}
const EPISODE = /^EP\d{3}$/;
const sha = value => sha256Hex(typeof value === "string" ? value : canonicalizeForHash(value));
const recordBody = record => Object.fromEntries(Object.entries(record).filter(([key]) => key !== "recordSha256"));

function assertIdentityInput(value, label) {
  if (value === undefined) throw new TypeError(`${label} is required`);
  if (value && typeof value === "object") {
    if (Array.isArray(value)) for (const item of value) assertIdentityInput(item, label);
    else for (const [key, item] of Object.entries(value)) {
      if (item === undefined) throw new TypeError(`${label}.${key} is undefined`);
      assertIdentityInput(item, `${label}.${key}`);
    }
  }
}

export function modelCallIdentity({episode, owner, fields} = {}) {
  if (typeof episode !== "string" || !EPISODE.test(episode)) throw new TypeError("episode must match EP###");
  if (typeof owner !== "string" || !owner.trim()) throw new TypeError("owner is required");
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TypeError("fields must be an object");
  assertIdentityInput(fields, "fields");
  const identity = canonicalizeForHash({schemaVersion: 1, episode, owner, fields});
  return {identity, identitySha256: sha(identity)};
}

function modelCallsDirectory(root, episode) {
  if (!EPISODE.test(String(episode || ""))) throw new TypeError("episode must match EP###");
  return path.resolve(root, "build", "runtime", "pipeline", episode, "model_calls");
}

function assertNoLinkedComponents(root, target) {
  const base = path.resolve(root);
  const relative = path.relative(base, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("store path escapes root");
  let current = base;
  for (const part of relative.split(path.sep)) {
    if (!part) continue;
    current = path.join(current, part);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error("store path contains a symlink or junction");
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
}

function validRecord(record, {episode, identitySha256, filename} = {}) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return false;
  const keys = ["identity", "identitySha256", "recordSha256", "result", "schemaVersion", "source", "validation"].sort();
  if (Object.keys(record).sort().join("\0") !== keys.join("\0") || record.schemaVersion !== 1 || record.identitySha256 !== identitySha256 || filename !== `${identitySha256.slice("sha256:".length)}.json`) return false;
  let identity;
  try { identity = JSON.parse(record.identity); } catch { return false; }
  if (!HASH.test(identitySha256) || sha(record.identity) !== identitySha256 || identity?.episode !== episode) return false;
  const sourceKeys = ["recordedAt", "requestId", "responseId", "runId", "sessionId", "stageRunId"].sort();
  if (!record.source || Object.keys(record.source).sort().join("\0") !== sourceKeys.join("\0") || typeof record.source.runId !== "string" || !record.source.runId || !Number.isFinite(Date.parse(record.source.recordedAt || ""))) return false;
  if (["requestId", "responseId", "sessionId", "stageRunId"].some(key => record.source[key] !== null && typeof record.source[key] !== "string")) return false;
  const validationKeys = ["responseSha256", "status", "validatorIdentityHash"].sort();
  if (!record.validation || Object.keys(record.validation).sort().join("\0") !== validationKeys.join("\0") || record.validation.status !== "PASS" || !HASH.test(record.validation.validatorIdentityHash || "") || record.validation.responseSha256 !== sha(record.result)) return false;
  return HASH.test(record.recordSha256 || "") && sha(recordBody(record)) === record.recordSha256;
}

function readRegularJson(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error("entry-not-regular-file");
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally { fs.closeSync(fd); }
}

function quarantine(file, directory) {
  try {
    const stat = fs.lstatSync(file);
    const quarantineDir = path.join(directory, "quarantine");
    fs.mkdirSync(quarantineDir, {recursive: true});
    if (fs.lstatSync(quarantineDir).isSymbolicLink()) return;
    const target = path.join(quarantineDir, `${path.basename(file)}.${process.pid}.${Date.now()}.bad`);
    fs.renameSync(file, target);
  } catch {}
}

export async function readModelCallReuse({root = process.cwd(), episode, identitySha256, validate} = {}) {
  if (typeof validate !== "function") return {hit: false, reason: "validator-missing"};
  if (!HASH.test(identitySha256 || "")) return {hit: false, reason: "identity-invalid"};
  const directory = modelCallsDirectory(root, episode), file = path.join(directory, `${identitySha256.slice("sha256:".length)}.json`);
  try {
    assertNoLinkedComponents(root, directory);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("entry-not-regular-file");
    const record = readRegularJson(file);
    if (!validRecord(record, {episode, identitySha256, filename: path.basename(file)})) throw new Error("record-invalid");
    const refused = refusedResult(record.result);
    if (refused) throw new Error(refused);
    if (await validate(record.result) !== true) throw new Error("owner-validation-failed");
    return {hit: true, record, reusedFrom: {runId: record.source.runId, requestId: record.source.requestId, identitySha256, recordSha256: record.recordSha256}};
  } catch (error) {
    if (error?.code === "ENOENT") return {hit: false, reason: "not-found"};
    quarantine(file, directory);
    return {hit: false, reason: String(error?.message || "invalid-entry").slice(0, 120)};
  }
}

export async function writeModelCallReuse({root = process.cwd(), episode, identity, identitySha256, source, result, validation} = {}) {
  let parsedIdentity;
  try { parsedIdentity = JSON.parse(identity); } catch { throw new TypeError("identity must be canonical JSON text"); }
  if (canonicalizeForHash(parsedIdentity) !== identity || !HASH.test(identitySha256 || "") || sha(identity) !== identitySha256 || parsedIdentity?.episode !== episode) throw new TypeError("identity binding is invalid");
  if (typeof validation?.validate !== "function" || validation.status !== "PASS") throw new TypeError("a passing owner validation is required");
  const refused = refusedResult(result);
  if (refused) throw new TypeError(`result is not reusable: ${refused}`);
  if (await validation.validate(result) !== true) throw new TypeError("owner validation rejected reusable result");
  const safeResult = redactPersistedSecrets(result, {root});
  if (await validation.validate(safeResult) !== true) throw new TypeError("redacted result failed owner validation");
  const safeSource = redactPersistedSecrets(source, {root});
  const directory = modelCallsDirectory(root, episode), filename = `${identitySha256.slice("sha256:".length)}.json`, target = path.join(directory, filename);
  assertNoLinkedComponents(root, directory);
  fs.mkdirSync(directory, {recursive: true});
  assertNoLinkedComponents(root, directory);
  const record = {schemaVersion: 1, identity, identitySha256, source: safeSource, result: safeResult, validation: {status: "PASS", validatorIdentityHash: validation.validatorIdentityHash, responseSha256: sha(safeResult)}};
  const sourceKeys = ["recordedAt", "requestId", "responseId", "runId", "sessionId", "stageRunId"].sort();
  if (!HASH.test(record.validation.validatorIdentityHash || "") || !record.source || Object.keys(record.source).sort().join("\0") !== sourceKeys.join("\0") || typeof record.source.runId !== "string" || !record.source.runId || !Number.isFinite(Date.parse(record.source.recordedAt || "")) || ["requestId", "responseId", "sessionId", "stageRunId"].some(key => record.source[key] !== null && typeof record.source[key] !== "string")) throw new TypeError("source and validator identity evidence are required");
  record.recordSha256 = sha(recordBody(record));
  const temp = path.join(directory, `.${filename}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`);
  fs.writeFileSync(temp, `${JSON.stringify(record)}\n`, {flag: "wx"});
  try {
    try { fs.linkSync(temp, target); }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let existing = null;
      try { const stat = fs.lstatSync(target); if (stat.isFile() && !stat.isSymbolicLink()) existing = readRegularJson(target); } catch {}
      if (existing && validRecord(existing, {episode, identitySha256, filename}) && await validation.validate(existing.result) === true) return existing;
      quarantine(target, directory);
      fs.linkSync(temp, target);
    }
    return record;
  } finally { try { fs.unlinkSync(temp); } catch {} }
}

export function verifyModelCallReuseSync({root = process.cwd(), episode, reusedFrom} = {}) {
  const errors = [];
  try {
    if (!reusedFrom || !HASH.test(reusedFrom.identitySha256 || "") || !HASH.test(reusedFrom.recordSha256 || "") || typeof reusedFrom.runId !== "string" || typeof reusedFrom.requestId !== "string") throw new Error("reuse reference is malformed");
    const directory = modelCallsDirectory(root, episode), file = path.join(directory, `${reusedFrom.identitySha256.slice("sha256:".length)}.json`);
    assertNoLinkedComponents(root, directory);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("reuse source is not a regular file");
    const record = readRegularJson(file);
    if (!validRecord(record, {episode, identitySha256: reusedFrom.identitySha256, filename: path.basename(file)}) || record.recordSha256 !== reusedFrom.recordSha256 || record.source.runId !== reusedFrom.runId || record.source.requestId !== reusedFrom.requestId) throw new Error("reuse source binding is invalid");
  } catch (error) { errors.push(String(error?.message || "reuse source is invalid")); }
  return {ok: errors.length === 0, errors};
}

export function reuseLedgerRow({episode, runId, task, provider, model, reusedFrom} = {}) {
  if (!EPISODE.test(String(episode || "")) || !runId || !task || !provider || !model || !reusedFrom) throw new TypeError("reuse ledger identity is incomplete");
  return {at: new Date().toISOString(), episode, runId, task, provider, model, kind: "model-call-reuse", billingClass: "reuse", costUsd: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0, attempts: 0, reusedFrom};
}
