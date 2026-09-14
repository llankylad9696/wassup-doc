/**
 * Local Luna S06 execution/admission boundary.
 *
 * This module is intentionally adapter-neutral.  It does not discover models, invoke a
 * provider, launch a process, or write runtime state.  A caller must provide a current,
 * exact qualification receipt and an isolated local `invoke` function.  Missing or stale
 * admission is reported as a typed result rather than silently routing to Agent.Space (or
 * to the retired Ox lane).  The episode bridge can therefore use this as the first rung of
 * an S06 ladder while retaining an explicit Agent.Space fallback at its own boundary.
 */

import fs from "node:fs";
import path from "node:path";

export const LOCAL_LUNA_ADAPTER_SCHEMA_VERSION = 1;
export const LOCAL_LUNA_PROVIDER_ID = "local-luna";
export const LOCAL_LUNA_CONTRACT = "s06-local-luna-worker-v1";
export const LOCAL_LUNA_QUALIFICATION_FILE = "build/runtime/local_luna_qualification.json";
export const LOCAL_LUNA_MODELS = Object.freeze([
  "gpt-5.6-luna",
  "gpt-5.6-luna-xhigh",
]);

export const LOCAL_LUNA_STATUS = Object.freeze({
  COMPLETED: "completed",
  QUALIFIED: "qualified",
  UNAVAILABLE: "unavailable",
  UNQUALIFIED: "unqualified",
  UNHEALTHY: "unhealthy",
  DEFERRED: "deferred",
});

export const LOCAL_LUNA_REMOTE_PROVIDER_PATTERN = /(?:agent[ ._-]?space|agentrouter|omniroute|opencode|sol|native)/i;

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const finiteTime = value => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(text(value));
  return Number.isFinite(parsed) ? parsed : NaN;
};
const nowMs = value => {
  const parsed = finiteTime(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
};

const MODEL_ALIASES = new Map([
  ["gpt-5.6-luna", "gpt-5.6-luna"],
  ["gpt-5.6-luna-xhigh", "gpt-5.6-luna-xhigh"],
  ["luna", "gpt-5.6-luna"],
  ["luna-xhigh", "gpt-5.6-luna-xhigh"],
  ["luna_xhigh", "gpt-5.6-luna-xhigh"],
]);

/**
 * Normalize only local Luna names.  Provider-prefixed names are accepted solely for the
 * explicit `local/` prefix; OpenCode, Agent.Space, native and Sol names remain rejected.
 */
export function normalizeLocalLunaModel(value) {
  let raw = lower(value).replace(/^`|`$/g, "");
  if (raw.startsWith("local/")) raw = raw.slice("local/".length);
  if (!raw || raw.includes("/") || /(?:opencode|agent-space|agentrouter|omniroute|native|sol)/i.test(raw)) return null;
  return MODEL_ALIASES.get(raw) || null;
}

export function isLocalLunaModel(value) {
  return normalizeLocalLunaModel(value) !== null;
}

function requiredModel(task = {}, supplied = null) {
  const candidate = supplied
    || task.workerModel
    || task.modelId
    || (typeof task.model === "string" ? task.model : task.model?.model)
    || task.preferredModels?.[0];
  return normalizeLocalLunaModel(candidate);
}

function requiredCapabilities(task = {}) {
  const values = task.requiredCapabilities || task.required_capabilities || task.capabilities || [];
  return [...new Set((Array.isArray(values) ? values : [values]).map(lower).filter(Boolean))].sort();
}

function admissionFile(root, file) {
  const relative = text(file || LOCAL_LUNA_QUALIFICATION_FILE).replaceAll("\\", "/");
  if (path.isAbsolute(relative) || relative.split("/").includes("..")) return null;
  return path.resolve(root, relative);
}

function readAdmissionDocument({root, file, admission}) {
  if (admission !== undefined) return {value: admission, source: "supplied"};
  const resolved = admissionFile(root, file);
  if (!resolved || !fs.existsSync(resolved)) return {value: null, source: resolved || text(file)};
  try {
    return {value: JSON.parse(fs.readFileSync(resolved, "utf8")), source: path.relative(root, resolved).replaceAll("\\", "/")};
  } catch (error) {
    return {value: null, source: path.relative(root, resolved).replaceAll("\\", "/"), parseError: text(error?.message || error)};
  }
}

function envelope({status, model = null, reason, classification, nextEligibleAt = null, admission = null, ...extra} = {}) {
  return {
    schemaVersion: LOCAL_LUNA_ADAPTER_SCHEMA_VERSION,
    ok: status === LOCAL_LUNA_STATUS.QUALIFIED || status === LOCAL_LUNA_STATUS.COMPLETED,
    status,
    provider: LOCAL_LUNA_PROVIDER_ID,
    providerId: LOCAL_LUNA_PROVIDER_ID,
    adapter: LOCAL_LUNA_PROVIDER_ID,
    model: model || null,
    contract: LOCAL_LUNA_CONTRACT,
    reason: text(reason) || null,
    classification: text(classification) || null,
    nextEligibleAt: nextEligibleAt || null,
    providerCalls: 0,
    networkRequests: 0,
    ...(admission ? {admission} : {}),
    ...extra,
  };
}

function explicitStatus(value) {
  const status = lower(value);
  return Object.values(LOCAL_LUNA_STATUS).includes(status) ? status : null;
}

function healthStatus(doc = {}) {
  const health = doc.health && typeof doc.health === "object" ? doc.health : {};
  if (doc.healthy === false || health.healthy === false || lower(health.status) === LOCAL_LUNA_STATUS.UNHEALTHY) return LOCAL_LUNA_STATUS.UNHEALTHY;
  if (doc.available === false || health.available === false || lower(health.status) === LOCAL_LUNA_STATUS.UNAVAILABLE) return LOCAL_LUNA_STATUS.UNAVAILABLE;
  return null;
}

function futureCooldown(doc, at) {
  const candidate = doc.nextEligibleAt || doc.next_eligible_at || doc.coolingUntil || doc.cooling_until || doc.deferredUntil || doc.deferred_until;
  const timestamp = finiteTime(candidate);
  return Number.isFinite(timestamp) && timestamp > at ? new Date(timestamp).toISOString() : null;
}

function qualificationSummary(doc, model, source) {
  return {
    schemaVersion: Number(doc.schemaVersion || LOCAL_LUNA_ADAPTER_SCHEMA_VERSION),
    provider: text(doc.provider || doc.providerId || LOCAL_LUNA_PROVIDER_ID),
    model: normalizeLocalLunaModel(doc.model || doc.modelId) || model,
    contract: text(doc.contract || doc.contractId || LOCAL_LUNA_CONTRACT),
    adapter: text(doc.adapter || LOCAL_LUNA_PROVIDER_ID),
    status: explicitStatus(doc.status) || lower(doc.status) || null,
    available: doc.available === true,
    healthy: doc.healthy !== false && doc.health?.healthy !== false,
    capabilities: Array.isArray(doc.capabilities) ? [...new Set(doc.capabilities.map(lower).filter(Boolean))].sort() : [],
    source,
    ...(doc.repoTreeHash || doc.repo_tree_hash ? {repoTreeHash: lower(doc.repoTreeHash || doc.repo_tree_hash)} : {}),
    ...(doc.expiresAt || doc.expires_at ? {expiresAt: text(doc.expiresAt || doc.expires_at)} : {}),
  };
}

/**
 * Read and validate the local Luna qualification/admission receipt.  This is read-only and
 * never promotes a model.  A receipt must explicitly assert availability, qualification,
 * health, contract identity and local/no-network execution.
 */
export function admitLocalLuna({root = process.cwd(), task = {}, model = null, admissionFile = LOCAL_LUNA_QUALIFICATION_FILE, admission: suppliedAdmission, now = Date.now()} = {}) {
  const requestedModel = requiredModel(task, model);
  if (!requestedModel) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, reason: "local Luna model id is missing or not an allowed local Luna id", classification: "LOCAL_LUNA_MODEL_INVALID"});

  const {value: doc, source, parseError} = readAdmissionDocument({root, file: admissionFile, admission: suppliedAdmission});
  if (parseError) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna qualification receipt is not valid JSON", classification: "LOCAL_LUNA_ADMISSION_INVALID"});
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna qualification receipt is missing", classification: "LOCAL_LUNA_ADMISSION_MISSING"});

  const qualification = qualificationSummary(doc, requestedModel, source);
  const status = explicitStatus(doc.status);
  if (status === LOCAL_LUNA_STATUS.UNAVAILABLE) return envelope({status, model: requestedModel, reason: "local Luna admission explicitly reports unavailable", classification: "LOCAL_LUNA_UNAVAILABLE", admission: qualification});
  if (status === LOCAL_LUNA_STATUS.UNHEALTHY) return envelope({status, model: requestedModel, reason: "local Luna admission explicitly reports unhealthy", classification: "LOCAL_LUNA_UNHEALTHY", admission: qualification});
  const deferredAt = futureCooldown(doc, nowMs(now));
  if (status === LOCAL_LUNA_STATUS.DEFERRED || deferredAt) return envelope({status: LOCAL_LUNA_STATUS.DEFERRED, model: requestedModel, reason: "local Luna lane is cooling down until its recorded eligibility time", classification: "LOCAL_LUNA_DEFERRED", nextEligibleAt: deferredAt || text(doc.nextEligibleAt || doc.next_eligible_at), admission: qualification});

  const health = healthStatus(doc);
  if (health === LOCAL_LUNA_STATUS.UNHEALTHY) return envelope({status: health, model: requestedModel, reason: "local Luna health receipt is unhealthy", classification: "LOCAL_LUNA_UNHEALTHY", admission: qualification});
  if (health === LOCAL_LUNA_STATUS.UNAVAILABLE) return envelope({status: health, model: requestedModel, reason: "local Luna runtime is unavailable", classification: "LOCAL_LUNA_UNAVAILABLE", admission: qualification});

  if (qualification.schemaVersion !== LOCAL_LUNA_ADAPTER_SCHEMA_VERSION) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission schema version is unsupported", classification: "LOCAL_LUNA_ADMISSION_SCHEMA", admission: qualification});
  if (qualification.provider !== LOCAL_LUNA_PROVIDER_ID || qualification.adapter !== LOCAL_LUNA_PROVIDER_ID) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission provider/adapter identity is not exact", classification: "LOCAL_LUNA_ADMISSION_IDENTITY", admission: qualification});
  if (qualification.model !== requestedModel) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission model does not match the requested worker", classification: "LOCAL_LUNA_ADMISSION_MODEL", admission: qualification});
  if (qualification.contract !== LOCAL_LUNA_CONTRACT) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission contract is not the current S06 contract", classification: "LOCAL_LUNA_ADMISSION_CONTRACT", admission: qualification});
  if (status !== LOCAL_LUNA_STATUS.QUALIFIED) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission does not explicitly report qualified", classification: "LOCAL_LUNA_NOT_QUALIFIED", admission: qualification});
  if (doc.available !== true) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission does not explicitly assert runtime availability", classification: "LOCAL_LUNA_AVAILABILITY_UNASSERTED", admission: qualification});
  if (doc.transmission && lower(doc.transmission) !== "none" || doc.networkAllowed === true || doc.network_allowed === true) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna admission permits network transmission", classification: "LOCAL_LUNA_NETWORK_FORBIDDEN", admission: qualification});

  const expiresAt = finiteTime(doc.expiresAt || doc.expires_at);
  if (Number.isFinite(expiresAt) && expiresAt <= nowMs(now)) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna qualification receipt is expired", classification: "LOCAL_LUNA_ADMISSION_EXPIRED", admission: qualification});
  const expectedTree = lower(task.repoTreeHash || task.repo_tree_hash || task.repoIdentity?.tree || task.repoIdentity?.head);
  if (expectedTree && qualification.repoTreeHash && expectedTree !== qualification.repoTreeHash) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: "local Luna qualification is bound to a different repository revision", classification: "LOCAL_LUNA_REPO_MISMATCH", admission: qualification});
  const required = requiredCapabilities(task);
  const missing = required.filter(capability => !qualification.capabilities.includes(capability));
  if (missing.length) return envelope({status: LOCAL_LUNA_STATUS.UNQUALIFIED, model: requestedModel, reason: `local Luna admission lacks required capabilities: ${missing.join(", ")}`, classification: "LOCAL_LUNA_CAPABILITY_MISMATCH", admission: {...qualification, missingCapabilities: missing}});

  return envelope({status: LOCAL_LUNA_STATUS.QUALIFIED, model: requestedModel, reason: "local Luna admission is current and exact", classification: "LOCAL_LUNA_ADMITTED", admission: qualification, capabilities: qualification.capabilities});
}

function outputAdmissible(value, schema = {}) {
  if (schema?.type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) return false;
  return (schema?.required || []).every(key => value && Object.prototype.hasOwnProperty.call(value, key));
}

function typedInvocationFailure({model, status, reason, classification, nextEligibleAt = null, admission = null} = {}) {
  const normalized = explicitStatus(status);
  const safeStatus = [LOCAL_LUNA_STATUS.UNAVAILABLE, LOCAL_LUNA_STATUS.UNQUALIFIED, LOCAL_LUNA_STATUS.UNHEALTHY, LOCAL_LUNA_STATUS.DEFERRED].includes(normalized)
    ? normalized
    : LOCAL_LUNA_STATUS.UNHEALTHY;
  return envelope({status: safeStatus, model, reason, classification: classification || `LOCAL_LUNA_${safeStatus.toUpperCase()}`, nextEligibleAt, admission});
}

/**
 * Execute one already-admitted local Luna task through a caller-supplied isolated function.
 * The function receives `networkAllowed:false`; any reported provider/network side effect or
 * output that fails the task schema is rejected as an unhealthy lane.  No retry, cache, or
 * runtime evidence mutation occurs here.
 */
export async function runLocalLunaTask({root = process.cwd(), task = {}, model = null, admissionFile = LOCAL_LUNA_QUALIFICATION_FILE, admission: suppliedAdmission, now = Date.now(), invoke, timeoutMs = 0} = {}) {
  const admitted = admitLocalLuna({root, task, model, admissionFile, admission: suppliedAdmission, now});
  if (!admitted.ok) return admitted;
  if (typeof invoke !== "function") return typedInvocationFailure({model: admitted.model, status: LOCAL_LUNA_STATUS.UNAVAILABLE, reason: "local Luna is qualified but no isolated local invoke function is wired", classification: "LOCAL_LUNA_ADAPTER_UNWIRED", admission: admitted.admission});

  const startedAt = Date.now();
  const context = {
    task,
    model: admitted.model,
    contract: LOCAL_LUNA_CONTRACT,
    admission: admitted.admission,
    networkAllowed: false,
    providerCalls: 0,
    networkRequests: 0,
  };
  let timer = null;
  try {
    const operation = Promise.resolve().then(() => invoke(context));
    const bounded = Number(timeoutMs) > 0
      ? Promise.race([
        operation,
        new Promise((_, reject) => { timer = setTimeout(() => { const error = new Error("local Luna invocation exceeded its bounded deadline"); error.code = "LOCAL_LUNA_TIMEOUT"; reject(error); }, Number(timeoutMs)); }),
      ])
      : operation;
    const response = await bounded;
    const reportedCalls = Number(response?.providerCalls ?? response?.provider_calls ?? 0);
    const reportedNetwork = Number(response?.networkRequests ?? response?.network_requests ?? 0);
    if ((Number.isFinite(reportedCalls) && reportedCalls !== 0) || (Number.isFinite(reportedNetwork) && reportedNetwork !== 0) || response?.networkAllowed === true) {
      return typedInvocationFailure({model: admitted.model, status: LOCAL_LUNA_STATUS.UNHEALTHY, reason: "local Luna invocation reported a forbidden provider or network side effect", classification: "LOCAL_LUNA_SIDE_EFFECT_CONTRACT", admission: admitted.admission});
    }
    if (response?.ok === false) return typedInvocationFailure({model: admitted.model, status: response.status, reason: response.reason || response.error || "local Luna invocation failed", classification: response.classification || response.errorClass, nextEligibleAt: response.nextEligibleAt, admission: admitted.admission});
    const value = response?.value ?? response?.output ?? response;
    if (!outputAdmissible(value, task.outputSchema || {})) return typedInvocationFailure({model: admitted.model, status: LOCAL_LUNA_STATUS.UNHEALTHY, reason: "local Luna output failed the declared S06 output schema", classification: "LOCAL_LUNA_OUTPUT_INVALID", admission: admitted.admission});
    return envelope({
      status: LOCAL_LUNA_STATUS.COMPLETED,
      model: admitted.model,
      reason: "local Luna task completed",
      classification: "LOCAL_LUNA_COMPLETED",
      admission: admitted.admission,
      value,
      modelCalls: 1,
      ...(response?.executionLocation ? {executionLocation: response.executionLocation} : {}),
      ...(response?.configuredProvider ? {configuredProvider: response.configuredProvider} : {}),
      ...(response?.verifiedProviderOrigin ? {verifiedProviderOrigin: response.verifiedProviderOrigin} : {}),
      ...(response?.providerOriginEvidence ? {providerOriginEvidence: response.providerOriginEvidence} : {}),
      telemetry: {startedAt: new Date(startedAt).toISOString(), finishedAt: new Date().toISOString(), latencyMs: Date.now() - startedAt},
    });
  } catch (error) {
    const status = explicitStatus(error?.status);
    return typedInvocationFailure({model: admitted.model, status: status || LOCAL_LUNA_STATUS.UNHEALTHY, reason: error?.message || error, classification: error?.code || error?.classification || "LOCAL_LUNA_INVOCATION_FAILED", nextEligibleAt: error?.nextEligibleAt, admission: admitted.admission});
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const checkLocalLunaAdmission = admitLocalLuna;
export const executeLocalLunaTask = runLocalLunaTask;
export const runLocalLunaWorker = runLocalLunaTask;

