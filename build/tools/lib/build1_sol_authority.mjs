import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";

// Build-1 is deliberately a verify-only control-plane boundary. The active authority
// is the user-delegated Agent.Space Astra role. This module may only validate a
// state-bound delegation proof; it never reads or emits a provider secret and it
// cannot promote a route, worker, or stage by itself.
export const BUILD1_SCOPE = "Build-1";
export const BUILD1_AUTHORITY_SCHEMA_VERSION = 1;
export const BUILD1_AUTHORITY_STATUS = "APPROVED";
export const BUILD1_SIGNATURE_SCHEME = "ed25519";
export const BUILD1_DELEGATION_PROOF_SCHEME = "user-delegation";
export const BUILD1_AUTHORITY_ISSUER = "Astra";
export const BUILD1_ALLOWED_WORKERS = Object.freeze([
  "gpt-5.6-luna",
  "gpt-5.6-luna-xhigh",
  "luna",
  "luna-xhigh",
]);
export const BUILD1_AUTHORITY_ROUTES = Object.freeze([
  Object.freeze({provider: "agent-space", route: "gpt-6-astra", model: "gpt-6-astra", credential: "AGENT_SPACE_API_KEY", preferred: true}),
]);
export const BUILD1_PARALLELISM_POLICY = Object.freeze({
  safe: Object.freeze(["deterministic-local", "read-only-inspection", "independent-preparation", "independent-review-packets"]),
  serialized: Object.freeze(["canonical-integration", "protected-repin", "official-phase-1", "hosted-acceptance", "final-grocery-acceptance", "exact-head-acceptance"]),
  rule: "Safe independent preparation may overlap; canonical integration, protected re-pin, Phase-1, hosted acceptance, final Grocery acceptance, and exact-head acceptance remain serialized.",
});

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const slash = value => text(value).replaceAll("\\", "/");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const SHA256_RE = /^[a-f0-9]{64}$/i;
const TREE_RE = /^[a-f0-9]{40,64}$/i;

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  return value;
}

function readField(value, ...keys) {
  for (const key of keys) if (value && Object.prototype.hasOwnProperty.call(value, key)) return value[key];
  return undefined;
}

function authorityCandidate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const nested = value.build1Authority ?? value.build1_authority ?? value.authorityEnvelope ?? value.authority;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested;
  // A task's Build-1 scope marker is not itself an authority envelope. Only
  // authority-bearing identity/proof fields can make a top-level object an
  // authority; otherwise missing authority remains an explicit fail-closed
  // condition instead of being normalized into a synthetic empty envelope.
  const markers = ["authority_id", "authorityId", "issuer", "repo_tree_hash", "repo-tree-hash", "repoTreeHash", "input_hashes", "input-hashes", "inputHashes", "issued_at", "issuedAt", "expires_at", "expiresAt", "nonce", "signature", "status", "target", "workorder_id", "workOrderId"];
  return markers.some(key => Object.prototype.hasOwnProperty.call(value, key)) ? value : null;
}

function normalizeSignature(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return {scheme: lower(readField(raw, "scheme", "algorithm")), keyId: text(readField(raw, "keyId", "key_id", "kid")), value: text(readField(raw, "value", "signature", "digest"))};
  }
  const value = text(raw), match = value.match(/^([^:]+):([^:]+):(.+)$/);
  return match ? {scheme: lower(match[1]), keyId: text(match[2]), value: text(match[3])} : {scheme: "", keyId: "", value};
}

function normalizeTarget(raw) {
  const value = readField(raw, "target", "workorder_id", "workOrderId", "workorderId", "targetWorkOrderId");
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const id = text(readField(value, "workorder_id", "workOrderId", "workorderId", "id"));
    return {workorder_id: id, ...(text(readField(value, "kind", "type")) ? {kind: text(readField(value, "kind", "type"))} : {})};
  }
  return {workorder_id: text(value)};
}

function normalizeRoute(raw) {
  const routeRaw = readField(raw, "route", "routing");
  const routeObject = routeRaw && typeof routeRaw === "object" && !Array.isArray(routeRaw) ? routeRaw : {};
  const routeValue = typeof routeRaw === "string" ? routeRaw : readField(routeObject, "route", "target", "name") ?? readField(raw, "routeName", "routeId");
  const telemetry = readField(routeObject, "telemetry", "providerTelemetry", "projectKeyTelemetry") ?? readField(raw, "telemetry", "providerTelemetry", "projectKeyTelemetry") ?? null;
  const provider = lower(readField(routeObject, "provider", "gateway", "adapter") ?? readField(raw, "provider", "gateway", "adapter"));
  const model = text(readField(routeObject, "model", "modelId") ?? readField(raw, "model", "modelId"));
  let credential = text(readField(routeObject, "credential", "credentialName", "credentialEnv") ?? readField(raw, "credential", "credentialName", "credentialEnv")).toUpperCase();
  if (credential === "AGENTROUTER_API_KEY") credential = "AGENTROUTER_KEY";
  if (credential === "OMNIROUTE_API_KEY") credential = "OMNIROUTE_KEY";
  if (credential === "AGENT_SPACE_KEY") credential = "AGENT_SPACE_API_KEY";
  if (credential === "AGENT.SPACE_KEY") credential = "AGENT_SPACE_API_KEY";
  return {provider, route: text(routeValue), model, credential, ...(telemetry == null ? {} : {telemetry: canonicalize(telemetry)}), ...(readField(routeObject, "telemetryComplete", "telemetry_complete") === true || readField(raw, "telemetryComplete", "telemetry_complete") === true ? {telemetryComplete: true} : {})};
}

function normalizeInputHashes(raw) {
  const value = readField(raw, "input_hashes", "input-hashes", "inputHashes");
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, hash]) => [slash(key), lower(hash)]).sort(([a], [b]) => a.localeCompare(b)));
}

export function extractBuild1Authority(value) {
  const raw = authorityCandidate(value);
  if (!raw) return null;
  return {
    schemaVersion: Number(readField(raw, "schemaVersion", "schema_version") || BUILD1_AUTHORITY_SCHEMA_VERSION),
    authority_id: text(readField(raw, "authority_id", "authorityId", "id")),
    issuer: text(readField(raw, "issuer")),
    authority: text(readField(raw, "authority", "authorityType")),
    authorizedBy: text(readField(raw, "authorizedBy", "authorized_by")),
    delegationId: text(readField(raw, "delegationId", "delegation_id")),
    responseId: text(readField(raw, "responseId", "response_id", "modelResponseId", "model_response_id")),
    scope: text(readField(raw, "scope", "buildScope", "build_scope")),
    target: normalizeTarget(raw),
    repo_tree_hash: lower(readField(raw, "repo_tree_hash", "repo-tree-hash", "repoTreeHash")),
    input_hashes: normalizeInputHashes(raw),
    issued_at: text(readField(raw, "issued_at", "issuedAt")),
    expires_at: text(readField(raw, "expires_at", "expiresAt")),
    nonce: text(readField(raw, "nonce")),
    signature: normalizeSignature(readField(raw, "signature")),
    status: text(readField(raw, "status")),
    route: normalizeRoute(raw),
    ...(readField(raw, "telemetry", "providerTelemetry", "projectKeyTelemetry") != null ? {telemetry: canonicalize(readField(raw, "telemetry", "providerTelemetry", "projectKeyTelemetry"))} : {}),
    ...(readField(raw, "telemetryComplete", "telemetry_complete") === true ? {telemetryComplete: true} : {}),
  };
}

export function isBuild1Scoped(value) {
  if (!value || typeof value !== "object") return false;
  const inputs = value.inputs && typeof value.inputs === "object" ? value.inputs : {}, authority = authorityCandidate(value);
  const scope = readField(value, "buildScope", "build_scope") ?? readField(inputs, "buildScope", "build_scope") ?? readField(authority, "scope", "buildScope", "build_scope");
  return value.build1AuthorityRequired === true || value.build1_authority_required === true || inputs.build1AuthorityRequired === true || inputs.build1_authority_required === true || lower(scope) === lower(BUILD1_SCOPE);
}

// A Build-1 marker must be explicit.  In particular, episode names, job ids and
// stage numbers are intentionally not enough to reclassify a legacy production
// row.  This predicate is used at the bridge boundary to prevent a caller that
// claims Build-1 execution semantics (Agent.Space/execution-only/local-Sol
// forbidden) from silently falling through to the generic OpenCode route while
// still preserving ordinary unscoped compatibility workflows.
export function isBuild1LikeTask(value) {
  if (!value || typeof value !== "object") return false;
  if (isBuild1Scoped(value)) return true;
  const inputs = value.inputs && typeof value.inputs === "object" ? value.inputs : {};
  const authority = authorityCandidate(value);
  const orchestration = value.workerOrchestration && typeof value.workerOrchestration === "object" ? value.workerOrchestration : {};
  const model = value.model && typeof value.model === "object" ? value.model : {};
  const inputModel = inputs.model && typeof inputs.model === "object" ? inputs.model : {};
  const explicit = [
    value.build1 === true,
    value.build1Job === true,
    value.build1Task === true,
    value.executionOnly === true,
    value.localSolForbidden === true,
    value.build1WorkerModel !== undefined,
    value.build1_worker_model !== undefined,
    inputs.build1 === true,
    inputs.build1Job === true,
    inputs.build1Task === true,
    inputs.executionOnly === true,
    inputs.localSolForbidden === true,
    inputs.build1WorkerModel !== undefined,
    inputs.build1_worker_model !== undefined,
    orchestration.build1WorkerModel !== undefined,
    orchestration.build1_worker_model !== undefined,
    orchestration.executionOnly === true,
    orchestration.localSolForbidden === true,
    lower(orchestration.provider) === "agent-space",
    lower(orchestration.adapter) === "agent-space",
    lower(value.provider) === "agent-space",
    lower(value.adapter) === "agent-space",
    lower(model.provider) === "agent-space",
    lower(model.adapter) === "agent-space",
    lower(inputs.provider) === "agent-space",
    lower(inputs.adapter) === "agent-space",
    lower(inputModel.provider) === "agent-space",
    lower(inputModel.adapter) === "agent-space",
    lower(readField(value, "authorityIssuer", "authority_issuer")) === "astra",
    lower(readField(inputs, "authorityIssuer", "authority_issuer")) === "astra",
    lower(readField(authority, "issuer")) === "astra",
  ];
  return explicit.some(Boolean);
}

// Normalize the supported Build-1 declarations once at each boundary.  The
// returned values are additive metadata only; no authority is minted here.
export function normalizeBuild1Envelope(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const inputs = source.inputs && typeof source.inputs === "object" ? source.inputs : {};
  const orchestration = source.workerOrchestration && typeof source.workerOrchestration === "object" ? source.workerOrchestration : {};
  const containers = [{name: "task", value: source}, {name: "inputs", value: inputs}];
  const entries = (keys, extra = []) => [
    ...containers.flatMap(({name, value: container}) => keys.filter(key => Object.prototype.hasOwnProperty.call(container, key)).map(key => ({name: `${name}.${key}`, value: container[key]}))),
    ...extra,
  ];
  const declaredValues = (...keys) => entries(keys).map(entry => entry.value);
  const firstDeclared = (...keys) => declaredValues(...keys)[0];
  const scopeEntries = entries(["buildScope", "build_scope"]);
  const authorityRequiredEntries = entries(["build1AuthorityRequired", "build1_authority_required"]);
  const authorityEntries = entries(["build1Authority", "build1_authority", "authority"]);
  const scopeMalformed = scopeEntries.filter(({value: entryValue}) => typeof entryValue !== "string" || !entryValue.trim());
  const authorityRequiredMalformed = authorityRequiredEntries.filter(({value: entryValue}) => typeof entryValue !== "boolean");
  const authorityMalformed = authorityEntries.filter(({value: entryValue}) => !entryValue || typeof entryValue !== "object" || Array.isArray(entryValue));
  const buildScopeValues = scopeEntries.map(({value: entryValue}) => text(entryValue)).filter(Boolean);
  const authorityRequiredValues = authorityRequiredEntries.map(({value: entryValue}) => entryValue).filter(entryValue => typeof entryValue === "boolean");
  const buildScope = firstDeclared("buildScope", "build_scope");
  const build1AuthorityRequired = firstDeclared("build1AuthorityRequired", "build1_authority_required");
  const authorityValues = authorityEntries.map(entry => entry.value);
  const build1Authority = authorityValues.length ? authorityValues[0] : undefined;
  const dedicatedWorkerEntries = entries(["build1WorkerModel", "build1_worker_model"], [
    ...["build1WorkerModel", "build1_worker_model"].filter(key => Object.prototype.hasOwnProperty.call(orchestration, key)).map(key => ({name: `workerOrchestration.${key}`, value: orchestration[key]})),
  ]);
  const genericWorkerEntries = entries(["workerModel", "worker"], [
    ...["workerModel", "worker"].filter(key => Object.prototype.hasOwnProperty.call(orchestration, key)).map(key => ({name: `workerOrchestration.${key}`, value: orchestration[key]})),
  ]);
  const modelEntries = [{name: "task.model", value: source.model}, {name: "inputs.model", value: inputs.model}].filter(({value: entryValue}) => entryValue !== undefined);
  const workerEntries = [...dedicatedWorkerEntries, ...genericWorkerEntries, ...modelEntries.flatMap(({name, value: entryValue}) => {
    if (typeof entryValue === "string") return [{name, value: entryValue}];
    if (entryValue && typeof entryValue === "object" && !Array.isArray(entryValue)) return ["model", "modelId", "workerModel", "worker"].filter(key => Object.prototype.hasOwnProperty.call(entryValue, key)).map(key => ({name: `${name}.${key}`, value: entryValue[key]}));
    return [{name, value: entryValue}];
  })];
  const malformedWorker = workerEntries.filter(({value: entryValue}) => {
    if (typeof entryValue === "string") return !entryValue.trim();
    if (!entryValue || typeof entryValue !== "object" || Array.isArray(entryValue)) return true;
    return !resolveWorkerModel(entryValue);
  });
  const workerValues = workerEntries.map(({value: entryValue}) => entryValue).filter(entryValue => !malformedWorker.some(entry => entry.value === entryValue));
  const providerEntries = [
    ...entries(["provider", "adapter"]),
    ...["provider", "adapter"].filter(key => Object.prototype.hasOwnProperty.call(orchestration, key)).map(key => ({name: `workerOrchestration.${key}`, value: orchestration[key]})),
    ...modelEntries.flatMap(({name, value: entryValue}) => entryValue && typeof entryValue === "object" && !Array.isArray(entryValue)
      ? ["provider", "adapter"].filter(key => Object.prototype.hasOwnProperty.call(entryValue, key)).map(key => ({name: `${name}.${key}`, value: entryValue[key]}))
      : []),
  ];
  const malformedProvider = providerEntries.filter(({value: entryValue}) => typeof entryValue !== "string" || !entryValue.trim());
  const providerValues = providerEntries.map(({value: entryValue}) => lower(entryValue)).filter(Boolean);
  const uniqueProviders = [...new Set(providerValues)];
  const uniqueWorkers = [...new Set(workerValues.map(entryValue => lower(resolveWorkerModel(entryValue) || entryValue)).filter(Boolean))];
  // Dedicated Build-1 aliases take precedence when present, but generic worker
  // aliases are still part of the effective envelope and are never discarded.
  // This makes an explicitly forbidden generic worker fail closed instead of
  // being silently replaced by the Luna default.
  const effectiveWorkerEntry = workerEntries.find(({name, value: entryValue}) => !malformedWorker.some(entry => entry.name === name) && resolveWorkerModel(entryValue));
  const effectiveWorkerModel = effectiveWorkerEntry ? resolveWorkerModel(effectiveWorkerEntry.value) : undefined;
  const directInputHashes = source.inputHashes ?? source.input_hashes;
  const nestedInputHashes = inputs.inputHashes ?? inputs.input_hashes;
  const inputHashes = directInputHashes && typeof directInputHashes === "object" && Object.keys(directInputHashes).length ? directInputHashes : (nestedInputHashes || directInputHashes || null);
  const workOrderIdEntries = entries(["workOrderId", "workorderId", "workorder_id", "orderId"]);
  const malformedWorkOrderId = workOrderIdEntries.filter(({value: entryValue}) => typeof entryValue !== "string" || !entryValue.trim());
  const workOrderIdValues = workOrderIdEntries.map(({value: entryValue}) => text(entryValue)).filter(Boolean);
  const uniqueWorkOrderIds = [...new Set(workOrderIdValues)];
  const workOrderId = uniqueWorkOrderIds[0] || null;
  const buildScopeDeclared = scopeEntries.length > 0;
  const malformedAliases = {
    scope: scopeMalformed.map(entry => entry.name),
    authorityRequired: authorityRequiredMalformed.map(entry => entry.name),
    authority: authorityMalformed.map(entry => entry.name),
    worker: malformedWorker.map(entry => entry.name),
    provider: malformedProvider.map(entry => entry.name),
    workOrderId: malformedWorkOrderId.map(entry => entry.name),
  };
  return {
    ...(buildScope !== undefined ? {buildScope} : {}),
    ...(build1AuthorityRequired !== undefined ? {build1AuthorityRequired} : {}),
    ...(build1Authority !== undefined ? {build1Authority} : {}),
    ...(effectiveWorkerModel !== undefined ? {build1WorkerModel: effectiveWorkerModel, workerModel: effectiveWorkerModel} : {}),
    ...(inputHashes ? {inputHashes} : {}),
    ...(workOrderId ? {workOrderId} : {}),
    workOrderIdAliases: uniqueWorkOrderIds,
    workOrderIdConflict: uniqueWorkOrderIds.length > 1,
    buildScopeEmpty: buildScopeDeclared && scopeEntries.some(({value: entryValue}) => entryValue == null || (typeof entryValue === "string" && !entryValue.trim())),
    buildScopeMalformed: scopeMalformed.length > 0,
    build1AuthorityRequiredMalformed: authorityRequiredMalformed.length > 0,
    build1AuthorityMalformed: authorityMalformed.length > 0,
    build1WorkerModelMalformed: malformedWorker.length > 0,
    providerMalformed: malformedProvider.length > 0,
    workOrderIdMalformed: malformedWorkOrderId.length > 0,
    malformedAliases,
    buildScopeConflict: [...new Set(buildScopeValues.map(lower))].length > 1,
    build1AuthorityRequiredConflict: [...new Set(authorityRequiredValues)].length > 1,
    build1AuthorityConflict: authorityValues.length > 1 && new Set(authorityValues.map(entryValue => JSON.stringify(canonicalize(entryValue)))).size > 1,
    build1WorkerModelConflict: uniqueWorkers.length > 1,
    providerAliases: uniqueProviders,
    providerConflict: uniqueProviders.length > 1,
    workerAliases: uniqueWorkers,
    effectiveWorkerModel: effectiveWorkerModel || null,
    build1Like: isBuild1LikeTask(source),
  };
}

// Child workflow metadata may refine a legacy unscoped row, but it may never
// downgrade an already-declared Build-1 parent.  Keep this check shared by the
// planner and supervisor so scope/authority precedence cannot drift between
// durable projection and provider dispatch.
export function build1InheritanceConflict(parent, child) {
  if (!isBuild1Scoped(parent || {})) return null;
  const normalizedParent = normalizeBuild1Envelope(parent || {});
  const normalizedChild = normalizeBuild1Envelope(child || {});
  const childScope = normalizedChild.buildScope;
  if (normalizedParent.buildScopeMalformed || normalizedParent.build1AuthorityRequiredMalformed || normalizedParent.build1AuthorityMalformed || normalizedParent.build1WorkerModelMalformed || normalizedParent.providerMalformed || normalizedParent.workOrderIdMalformed ||
      normalizedChild.buildScopeMalformed || normalizedChild.build1AuthorityRequiredMalformed || normalizedChild.build1AuthorityMalformed || normalizedChild.build1WorkerModelMalformed || normalizedChild.providerMalformed || normalizedChild.workOrderIdMalformed)
    return "Build-1 envelope contains malformed scope, authority, worker, provider, or work-order-id declarations";
  if (normalizedChild.buildScopeConflict || normalizedChild.buildScopeEmpty || (childScope != null && text(childScope) && lower(childScope) !== lower(BUILD1_SCOPE))) return "Build-1 parent scope cannot be downgraded by a child";
  if (normalizedChild.build1AuthorityRequiredConflict || normalizedChild.build1AuthorityRequired === false) return "Build-1 parent authority requirement cannot be disabled by a child";
  const parentWorkers = normalizedParent.workerAliases?.length ? normalizedParent.workerAliases : [normalizedParent.effectiveWorkerModel || normalizedParent.build1WorkerModel].filter(Boolean);
  const childWorkers = normalizedChild.workerAliases?.length ? normalizedChild.workerAliases : [normalizedChild.effectiveWorkerModel || normalizedChild.build1WorkerModel].filter(Boolean);
  if (parentWorkers.some(worker => !isAllowedBuild1Worker(worker))) return "Build-1 parent declares a forbidden worker model";
  if (childWorkers.some(worker => !isAllowedBuild1Worker(worker))) return "Build-1 child declares a forbidden worker model";
  if (normalizedParent.buildScopeConflict || normalizedParent.build1AuthorityRequiredConflict || normalizedParent.build1AuthorityConflict || normalizedParent.build1WorkerModelConflict)
    return "Build-1 parent envelope declares conflicting scope, authority, requirement, or worker aliases";
  if (normalizedChild.build1AuthorityConflict || normalizedChild.build1WorkerModelConflict)
    return "Build-1 child envelope declares competing authority or worker aliases";
  const parentAuthority = normalizedParent.build1Authority, childAuthority = normalizedChild.build1Authority;
  if (parentAuthority && childAuthority) {
    const parentNorm = extractBuild1Authority(parentAuthority), childNorm = extractBuild1Authority(childAuthority);
    if (JSON.stringify(canonicalize(parentNorm)) !== JSON.stringify(canonicalize(childNorm)))
      return "Build-1 parent authority cannot be replaced by a competing child authority";
  }
  return null;
}

export function isDeterministicWork(value) {
  if (!value || typeof value !== "object") return false;
  const inputs = value.inputs && typeof value.inputs === "object" ? value.inputs : {};
  const nonDeterministic = readField(value, "nonDeterministic", "non_deterministic") ?? readField(inputs, "nonDeterministic", "non_deterministic");
  if (nonDeterministic === true) return false;
  const explicit = readField(value, "deterministic", "deterministicFirst") ?? readField(inputs, "deterministic", "deterministicFirst");
  if (explicit === true) return true;
  const operation = lower(readField(value, "operation", "taskType", "kind", "type") ?? readField(inputs, "operation", "taskType", "kind", "type"));
  return Boolean(operation && (/(?:^|[-_:])(?:deterministic|local)(?:$|[-_:])/.test(operation) || /(?:compile|serialize|hash|validate|verify|census|scaffold|lock|preflight)/.test(operation)));
}

export function resolveWorkerModel(value) {
  if (value == null) return null;
  if (typeof value === "string") return text(value).replace(/^`|`$/g, "");
  if (typeof value !== "object") return null;
  return text(value.model ?? value.modelId ?? value.workerModel ?? value.worker ?? value.id ?? value.name) || null;
}

export function isAllowedBuild1Worker(value) {
  const model = resolveWorkerModel(value);
  if (!model) return false;
  const raw = lower(model).replace(/^opencode-go\//, "").replace(/^local\//, "").replace(/^native\//, "");
  return BUILD1_ALLOWED_WORKERS.some(candidate => raw === lower(candidate));
}

export function isLocalSolModel(value) {
  const model = lower(resolveWorkerModel(value) || value);
  const externalRoute = /(?:^|[/:-])(?:omniroute|agentrouter)(?:$|[/:-])/.test(model);
  return /(?:^|[/:-])(?:sol|gpt-5\.6-sol)(?:$|[/:-])/.test(model) && !externalRoute;
}

export function resolveRepoTreeHashes(root = process.cwd(), options = {}) {
  if (options.repoIdentity && typeof options.repoIdentity === "object") return {head: lower(options.repoIdentity.head), tree: lower(options.repoIdentity.tree)};
  if (options.currentRepoTreeHash || options.repoTreeHash) { const hash = lower(options.currentRepoTreeHash || options.repoTreeHash); return {head: hash, tree: hash}; }
  const resolved = path.resolve(root), run = args => text(execFileSync("git", ["-c", `safe.directory=${resolved}`, ...args], {cwd: resolved, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]})).toLowerCase();
  try { return {head: run(["rev-parse", "HEAD"]), tree: run(["rev-parse", "HEAD^{tree}"])}; } catch { return {head: null, tree: null}; }
}

function safeFile(root, relative) {
  const rel = slash(relative);
  if (!rel || path.isAbsolute(rel) || rel.split("/").includes("..")) throw new Error(`authority input path is unsafe: ${relative}`);
  const rootReal = fs.realpathSync(root), file = path.resolve(root, rel), fileReal = fs.realpathSync(file), prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  if (fileReal !== rootReal && !fileReal.startsWith(prefix)) throw new Error(`authority input path escapes repository: ${relative}`);
  return fileReal;
}

function normalizedHashes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).map(([key, hash]) => [slash(key), lower(hash)]).sort(([a], [b]) => a.localeCompare(b)));
}

function inputHashError(root, declaredValue, expectedValue) {
  const declared = normalizedHashes(declaredValue);
  if (!declared) return "input_hashes must be an object";
  const expected = expectedValue == null ? null : normalizedHashes(expectedValue);
  if (expectedValue != null && !expected) return "declared input hashes are malformed";
  for (const [relative, expectedHash] of Object.entries(declared)) {
    if (!SHA256_RE.test(expectedHash)) return `input hash is malformed: ${relative}`;
    let file;
    try { file = safeFile(root, relative); } catch (error) { return error.message; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return `authority input is missing: ${relative}`;
    if (sha256(fs.readFileSync(file)) !== expectedHash) return `authority input hash mismatch: ${relative}`;
  }
  if (expected) {
    const declaredKeys = Object.keys(declared), expectedKeys = Object.keys(expected);
    if (declaredKeys.length !== expectedKeys.length || expectedKeys.some(key => declared[key] !== expected[key])) return "authority input hashes differ from declared work-order inputs";
  }
  return null;
}

function telemetryComplete(authority) {
  if (authority.telemetryComplete === true || authority.route.telemetryComplete === true) return true;
  const top = authority.telemetry, route = authority.route.telemetry;
  const complete = value => value?.complete === true || value?.status === "complete" || value?.state === "complete";
  if (complete(top)) return true;
  if (complete(top?.provider) && complete(top?.projectKey ?? top?.project_key ?? top?.credential)) return true;
  if (complete(route)) return true;
  if (complete(route?.provider) && complete(route?.projectKey ?? route?.project_key ?? route?.credential)) return true;
  return false;
}

function authoritySigningPayloadFromNormalized(normalized) {
  const signature = normalized.signature || {};
  return canonicalize({...normalized, signature: {scheme: signature.scheme, keyId: signature.keyId}});
}

export function authoritySigningPayload(authority) {
  const normalized = extractBuild1Authority(authority);
  return authoritySigningPayloadFromNormalized(normalized || authority);
}

export function authoritySigningBytes(authority) {
  return Buffer.from(JSON.stringify(authoritySigningPayload(authority)));
}

function trustedPublicKeys(root, options = {}) {
  if (options.trustedPublicKeys && typeof options.trustedPublicKeys === "object") return options.trustedPublicKeys;
  const fromEnv = text(process.env.BUILD1_SOL_PUBLIC_KEYS_JSON);
  if (fromEnv) { try { const parsed = JSON.parse(fromEnv); if (parsed && typeof parsed === "object") return parsed; } catch {} }
  const single = text(process.env.BUILD1_SOL_PUBLIC_KEY);
  if (single) return {default: single};
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/worker_orchestration.json"), "utf8"));
    return policy.build1Authority?.trustedPublicKeys || policy.build1?.authority?.trustedPublicKeys || {};
  } catch { return {}; }
}

function readActiveDelegation(root, override = null) {
  if (override && typeof override === "object") return override;
  try {
    const file = path.join(root, "build", "runtime", "build_delegation.json");
    if (!fs.existsSync(file)) return null;
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!state || state.status !== "active" || state.authority !== "delegated-by-user" || state.authorizedBy !== "user") return null;
    if (state.expiresAt && Date.parse(state.expiresAt) <= Date.now()) return null;
    return state;
  } catch {
    return null;
  }
}

function validateAstraDelegation(root, authority, options = {}) {
  const state = readActiveDelegation(root, options.delegationState);
  if (!state?.delegationId) return "an active user-delegated Build-1 state is required for Astra authority";
  if (authority.authority !== "delegated-by-user" || authority.authorizedBy !== "user") return "Astra authority must carry explicit user-delegation provenance";
  if (authority.delegationId !== state.delegationId) return "Astra authority delegationId does not match the active user delegation";
  if (!/^resp_[A-Za-z0-9._:-]{8,200}$/.test(authority.responseId)) return "Astra authority requires a current Agent.Space response id";
  const proof = authority.signature;
  if (!proof || proof.scheme !== BUILD1_DELEGATION_PROOF_SCHEME || proof.keyId !== state.delegationId || proof.value !== "state-bound")
    return "Astra authority requires the state-bound user-delegation proof";
  return null;
}

// Construct only a state-bound Astra envelope from an already active user delegation.
// This does not authorize a provider, mint a user approval, or write runtime state.
export function makeAstraBuild1Authority({root = process.cwd(), workOrderId, repoTreeHash, inputHashes, responseId, telemetry, issuedAt = new Date().toISOString(), expiresAt, nonce, episode = null} = {}) {
  const state = readActiveDelegation(root);
  if (!state?.delegationId) throw new Error("cannot construct Astra authority without an active user delegation");
  if (!workOrderId || !repoTreeHash || !inputHashes || !responseId) throw new Error("Astra authority requires work order, repository, input hashes, and response id");
  const authority = {
    schemaVersion: BUILD1_AUTHORITY_SCHEMA_VERSION,
    authority_id: `astra-${state.delegationId}-${String(workOrderId).replace(/[^A-Za-z0-9._:-]/g, "-")}`.slice(0, 200),
    issuer: BUILD1_AUTHORITY_ISSUER,
    authority: "delegated-by-user",
    authorizedBy: "user",
    delegationId: state.delegationId,
    scope: BUILD1_SCOPE,
    ...(episode ? {episode: String(episode).toUpperCase()} : {}),
    target: {workorder_id: String(workOrderId)},
    repo_tree_hash: String(repoTreeHash).toLowerCase(),
    input_hashes: inputHashes,
    issued_at: String(issuedAt),
    expires_at: String(expiresAt || new Date(Date.now() + 30 * 60_000).toISOString()),
    nonce: String(nonce || `astra-${crypto.randomUUID()}`),
    status: BUILD1_AUTHORITY_STATUS,
    route: {provider: "agent-space", route: "gpt-6-astra", model: "gpt-6-astra", credential: "AGENT_SPACE_API_KEY", telemetry: telemetry || {status: "complete"}},
    signature: {scheme: BUILD1_DELEGATION_PROOF_SCHEME, keyId: state.delegationId, value: "state-bound"},
    responseId: String(responseId),
  };
  return authority;
}

function verifySignature(root, authority, options = {}) {
  const signature = authority.signature;
  if (!signature || signature.scheme !== BUILD1_SIGNATURE_SCHEME || !signature.keyId || !signature.value) return "authority signature must use the configured Ed25519 scheme";
  const keyText = trustedPublicKeys(root, options)[signature.keyId];
  if (!keyText) return `authority signing key is not trusted: ${signature.keyId}`;
  try {
    const publicKey = String(keyText).includes("BEGIN") ? crypto.createPublicKey(String(keyText)) : crypto.createPublicKey({key: Buffer.from(String(keyText), "base64"), format: "der", type: "spki"});
    const value = signature.value.replace(/-/g, "+").replace(/_/g, "/"), signatureBytes = Buffer.from(value, "base64");
    if (!signatureBytes.length || !crypto.verify(null, authoritySigningBytes(authority), publicKey, signatureBytes)) return "authority signature verification failed";
  } catch { return "authority signing key or signature encoding is invalid"; }
  return null;
}

function failure(code, reason, authority = null) { return {ok: false, code, reason, authority}; }

export function validateBuild1Authority({root = process.cwd(), authority, expectedInputHashes = null, expectedWorkOrderId = null, repoTreeHash = null, currentRepoTreeHash = null, repoIdentity = null, now = Date.now(), requireWorker = false, workerModel = null, trustedPublicKeys = null, delegationState = null} = {}) {
  const normalized = extractBuild1Authority(authority);
  if (!normalized) return failure("BUILD1_AUTHORITY_MISSING", "an Astra-issued Build-1 authority is required");
  if (normalized.schemaVersion !== BUILD1_AUTHORITY_SCHEMA_VERSION) return failure("BUILD1_AUTHORITY_SCHEMA", "authority schema version is unsupported", normalized);
  if (!normalized.authority_id || !/^[A-Za-z0-9._:-]{8,200}$/.test(normalized.authority_id)) return failure("BUILD1_AUTHORITY_ID", "authority_id is missing or malformed", normalized);
  if (normalized.issuer !== BUILD1_AUTHORITY_ISSUER) return failure("BUILD1_AUTHORITY_ISSUER", "authority issuer must be Astra; legacy Sol authority is no longer accepted", normalized);
  if (normalized.scope !== BUILD1_SCOPE) return failure("BUILD1_AUTHORITY_SCOPE", "authority scope must be Build-1", normalized);
  if (!normalized.target?.workorder_id) return failure("BUILD1_AUTHORITY_TARGET", "authority target/workorder_id is required", normalized);
  if (expectedWorkOrderId != null && normalized.target.workorder_id !== text(expectedWorkOrderId)) return failure("BUILD1_AUTHORITY_TARGET", "authority target does not match the current work order", normalized);
  if (normalized.status !== BUILD1_AUTHORITY_STATUS) return failure("BUILD1_AUTHORITY_STATUS", "authority status must be APPROVED", normalized);
  if (!normalized.nonce || !/^[A-Za-z0-9._:-]{8,200}$/.test(normalized.nonce)) return failure("BUILD1_AUTHORITY_NONCE", "authority nonce is missing or malformed", normalized);
  const issued = Date.parse(normalized.issued_at), expires = Date.parse(normalized.expires_at), nowMs = now instanceof Date ? now.getTime() : typeof now === "string" ? Date.parse(now) : Number(now);
  if (!Number.isFinite(issued) || !Number.isFinite(expires) || !Number.isFinite(nowMs) || expires <= issued) return failure("BUILD1_AUTHORITY_TIME", "authority issued_at/expires_at timestamps are invalid", normalized);
  if (issued > nowMs) return failure("BUILD1_AUTHORITY_NOT_YET_VALID", "authority issued_at is in the future", normalized);
  if (expires <= nowMs) return failure("BUILD1_AUTHORITY_EXPIRED", "authority has expired", normalized);
  const route = normalized.route;
  const exactRoute = BUILD1_AUTHORITY_ROUTES.find(candidate => candidate.provider === route.provider && candidate.route === lower(route.route) && candidate.model === lower(route.model) && candidate.credential === route.credential);
  const routeMatch = exactRoute;
  if (!routeMatch) return failure("BUILD1_AUTHORITY_ROUTE", "authority route/model/credential metadata is not the exact Agent.Space gpt-6-astra route", normalized);
  if (!telemetryComplete(normalized)) return failure("BUILD1_AUTHORITY_TELEMETRY", "provider/project-key telemetry is incomplete", normalized);
  normalized.route = {...routeMatch, ...(route.telemetry ? {telemetry: route.telemetry} : {}), ...(route.telemetryComplete ? {telemetryComplete: true} : {})};
  const repoHash = normalized.repo_tree_hash;
  if (!TREE_RE.test(repoHash)) return failure("BUILD1_AUTHORITY_REPO_HASH", "repo_tree_hash is missing or malformed", normalized);
  const identity = resolveRepoTreeHashes(root, {repoIdentity, currentRepoTreeHash, repoTreeHash}), acceptable = new Set([identity.head, identity.tree, lower(repoTreeHash), lower(currentRepoTreeHash)].filter(Boolean));
  if (!acceptable.has(repoHash)) return failure("BUILD1_AUTHORITY_REPO_MISMATCH", "authority repo_tree_hash does not match the current canonical repository", normalized);
  const inputError = inputHashError(root, normalized.input_hashes, expectedInputHashes);
  if (inputError) return failure("BUILD1_AUTHORITY_INPUT_HASH", inputError, normalized);
  const delegationError = validateAstraDelegation(root, normalized, {delegationState});
  if (delegationError) return failure("BUILD1_AUTHORITY_DELEGATION", delegationError, normalized);
  if (requireWorker && !isAllowedBuild1Worker(workerModel)) return failure("BUILD1_WORKER_FORBIDDEN", "Build-1 authority may execute only on Luna or Luna-xhigh", normalized);
  return {ok: true, authority: normalized, workerModel: resolveWorkerModel(workerModel), scope: BUILD1_SCOPE, deterministic: false, localSolForbidden: true, route: normalized.route, telemetryComplete: true};
}

export function validateBuild1Task({root = process.cwd(), task, authority = null, expectedInputHashes = null, expectedWorkOrderId = null, now = Date.now(), workerModel = null, requireWorker = true, trustedPublicKeys = null, ...repoOptions} = {}) {
  const value = task && typeof task === "object" ? task : {}, scoped = isBuild1Scoped(value), deterministic = isDeterministicWork(value);
  if (!scoped) return {ok: true, required: false, scoped: false, deterministic, authority: null};
  if (deterministic) return {ok: true, required: false, scoped: true, deterministic: true, authority: null, scope: BUILD1_SCOPE, localSolForbidden: true};
  const selectedAuthority = authority || extractBuild1Authority(value);
  const evidenceHashes = Object.fromEntries((value.inputEvidence || []).map(row => [slash(row?.path), row?.sha256]).filter(([key, hash]) => key && hash));
  const declared = expectedInputHashes ?? value.inputHashes ?? value.input_hashes ?? (Object.keys(evidenceHashes).length ? evidenceHashes : null);
  return {...validateBuild1Authority({root, authority: selectedAuthority, expectedInputHashes: declared, expectedWorkOrderId, now, workerModel: workerModel || value.workerModel || value.worker || value.model, requireWorker, trustedPublicKeys, ...repoOptions}), required: true, scoped: true, deterministic: false};
}

export function assertBuild1Task(options = {}) {
  const result = validateBuild1Task(options);
  if (!result.ok) { const error = new Error(result.reason || "Build-1 authority validation failed"); error.code = result.code || "BUILD1_AUTHORITY_INVALID"; error.authority = result.authority || null; throw error; }
  return result;
}

export function validateBuild1WorkOrder({root = process.cwd(), order, now = Date.now(), requireWorker = false, workerModel = null, trustedPublicKeys = null, ...repoOptions} = {}) {
  const value = order && typeof order === "object" ? order : {}, scoped = isBuild1Scoped(value), deterministic = isDeterministicWork(value);
  if (!scoped) return {ok: true, required: false, scoped: false, deterministic, authority: null};
  if (deterministic) return {ok: true, required: false, scoped: true, deterministic: true, authority: null, scope: BUILD1_SCOPE, localSolForbidden: true};
  const expected = value.inputHashes || value.input_hashes || value.inputs?.inputHashes || null, selectedAuthority = value.build1Authority || value.build1_authority || value.authority || value;
  return {...validateBuild1Authority({root, authority: selectedAuthority, expectedInputHashes: expected, expectedWorkOrderId: value.id || value.workOrderId || value.workorder_id || null, now, workerModel: workerModel || value.workerModel || value.worker || value.model, requireWorker, trustedPublicKeys, ...repoOptions}), required: true, scoped: true, deterministic: false};
}

export function assertBuild1WorkOrder(options = {}) {
  const result = validateBuild1WorkOrder(options);
  if (!result.ok) { const error = new Error(result.reason || "Build-1 work-order authority validation failed"); error.code = result.code || "BUILD1_AUTHORITY_INVALID"; error.authority = result.authority || null; throw error; }
  return result;
}

export function build1ExecutionMetadata({authority = null, workerModel = null, executionOnly = true} = {}) {
  return {scope: BUILD1_SCOPE, authority: authority ? extractBuild1Authority(authority) : null, authorityIssuer: BUILD1_AUTHORITY_ISSUER, workerModel: resolveWorkerModel(workerModel), executionOnly: executionOnly === true, localSolForbidden: true};
}

export const isBuild1Task = isBuild1Scoped;
export const isBuild1WorkOrder = isBuild1Scoped;
export const validateSolAuthority = validateBuild1Authority;
