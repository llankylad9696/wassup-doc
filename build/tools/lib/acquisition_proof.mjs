import fs from "node:fs";
import path from "node:path";

import {readJson, sha256File, assertInside} from "./files.mjs";
import {SOURCE_QUERY_CONTRACTS} from "./source_query_contract.mjs";
import {canonicalJson, hashCanonical} from "./provider_preflight_scope.mjs";

/**
 * Consumer-side validation for the S15 acquisition authorization boundary.
 *
 * The producer owns the shape of the evidence.  This module deliberately does
 * not run a probe, call an adapter, or widen a provider set: it only validates
 * the proof bytes and returns the provider ids that the caller may dispatch.
 * A scoped proof is intentionally much narrower than the schema-4 collective
 * stamp and can only authorize one sealed ITEM10 source allocation.
 */

export const ACQUISITION_PROOF_FAILURE = Object.freeze({
  malformedRequest: "acquisition-proof-request-malformed",
  missingProof: "acquisition-proof-missing",
  proofPath: "acquisition-proof-path-invalid",
  proofHash: "acquisition-proof-sha-mismatch",
  unsupportedSchema: "acquisition-proof-schema-unsupported",
  identityMismatch: "acquisition-proof-identity-mismatch",
  stale: "acquisition-proof-expired",
  providerMismatch: "acquisition-proof-provider-mismatch",
  contractMismatch: "acquisition-proof-contract-mismatch",
  credentialMismatch: "acquisition-proof-credential-mismatch",
  windowMismatch: "acquisition-proof-window-mismatch",
  coverageMismatch: "acquisition-proof-coverage-mismatch",
  sideEffects: "acquisition-proof-side-effects",
  collectiveInvalid: "acquisition-proof-collective-invalid",
});

const SCOPED_SCHEMA_VERSION = 1;
const SCOPED_KIND = "provider-scoped-health-v1";
const COLLECTIVE_SCHEMA_VERSION = 4;
const SCOPED_ITEM = "ITEM10";
const SCOPED_PROVIDER = "unsplash";
const SCOPED_CAPABILITY = "source-acquisition";
const SCOPED_PURPOSE = "targeted-source-replenishment";
const SCOPED_ROUTE = "npm run history";
const SCOPED_OPERATION = "photo-search";
const SCOPED_SCOPE_LABEL = `${SCOPED_ITEM} ${SCOPED_PURPOSE}`;

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const hash = value => lower(value);
const isHash = value => /^[a-f0-9]{64}$/.test(hash(value));

function fail(code, message, field = null) {
  return {ok: false, authorization: null, reason: {code, message, ...(field ? {field} : {})}};
}

function success(authorization) {
  return {ok: true, authorization, reason: null};
}

function inputRequest(input = {}) {
  // A small overload keeps the helper pleasant to use from focused tests while
  // retaining one canonical request object at the production call site.
  if (input && input.request && typeof input.request === "object" && !input.episode && !input.provider) {
    return {...input.request, proof: input.proof ?? input.request.proof, proofDocument: input.proofDocument ?? input.request.proofDocument};
  }
  return input && typeof input === "object" ? input : {};
}

function resolveRoot(request) {
  const root = path.resolve(text(request.root) || process.cwd());
  return root;
}

function readProofDocument(request, root, requirePath) {
  const proofPathValue = text(request.proofPath || request.path || "").replaceAll("\\", "/");
  const expectedSha = hash(request.expectedProofSha256 || request.proofSha256 || request.expectedSha256 || "");
  if (requirePath && (!proofPathValue || !isHash(expectedSha))) {
    return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, "proofPath and expectedProofSha256 are required for a scoped authorization", "proofPath");
  }

  if (proofPathValue) {
    let proofFile;
    try { proofFile = assertInside(root, path.resolve(root, proofPathValue)); }
    catch (error) { return fail(ACQUISITION_PROOF_FAILURE.proofPath, error.message || "proof path escapes project root", "proofPath"); }
    if (!fs.existsSync(proofFile) || !fs.statSync(proofFile).isFile()) return fail(ACQUISITION_PROOF_FAILURE.proofPath, "proof file is missing", "proofPath");
    let actualSha;
    try { actualSha = sha256File(proofFile); }
    catch (error) { return fail(ACQUISITION_PROOF_FAILURE.proofPath, `proof file cannot be read: ${error.message}`, "proofPath"); }
    if (isHash(expectedSha) && actualSha !== expectedSha) return fail(ACQUISITION_PROOF_FAILURE.proofHash, "proof bytes do not match the sealed expected SHA-256", "expectedProofSha256");
    try {
      return {ok: true, proof: readJson(proofFile), proofPath: proofPathValue, proofSha256: actualSha};
    } catch (error) {
      return fail(ACQUISITION_PROOF_FAILURE.missingProof, `proof JSON is malformed: ${error.message}`, "proofPath");
    }
  }

  if (request.proofDocument && typeof request.proofDocument === "object") return {ok: true, proof: request.proofDocument, proofPath: null, proofSha256: null};
  if (request.proof && typeof request.proof === "object") return {ok: true, proof: request.proof, proofPath: null, proofSha256: null};
  return fail(ACQUISITION_PROOF_FAILURE.missingProof, "acquisition proof document is missing", "proof");
}

function expectedHash(request, ...keys) {
  for (const key of keys) {
    if (request[key] != null && text(request[key])) return hash(request[key]);
  }
  return "";
}

function configuredDocument(request, root, name, supplied) {
  if (supplied && typeof supplied === "object") return supplied;
  const file = path.join(root, "build", "config", name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  try { return readJson(file); } catch { return null; }
}

function verifyCurrentHash(request, root, documentName, expected, field, explicitFile = null) {
  if (!isHash(expected)) return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, `${field} must be a 64-character SHA-256 hash`, field);
  const file = explicitFile ? path.resolve(root, text(explicitFile)) : path.join(root, "build", "config", documentName);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) {
    let actual;
    try { actual = sha256File(file); } catch (error) { return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, `${field} file cannot be hashed: ${error.message}`, field); }
    if (actual !== expected) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, `${field} does not match the current configuration bytes`, field);
  }
  return null;
}

function arrayEqual(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => String(value) === String(right[index]));
}

function normalizeShape(value) {
  return text(value).split(";")[0].toLowerCase().replace(/\s+/g, "").replace(/\+/g, "+");
}

function providerContract({request, contracts, providerId}) {
  const configured = contracts?.providers?.[providerId] || request.providerContract || null;
  const declared = SOURCE_QUERY_CONTRACTS[providerId] || {};
  return {
    endpoint: text(request.endpoint || configured?.endpoint || declared.endpoint),
    operation: text(request.operation || declared.operation),
    responseShape: text(configured?.responseShape || ""),
    configured,
  };
}

function requestScope(request) {
  const scope = request.sealedScope || request.scope || request.sourceScope || null;
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return null;
  const allocationId = text(scope.allocationId || scope.allocation || scope.itemAllocation || scope.sourceAllocation);
  return {
    ...scope,
    item: text(scope.item),
    allocationId,
    provider: lower(scope.provider || request.provider),
    capability: text(scope.capability),
    purpose: text(scope.purpose),
    route: text(scope.route),
    operation: text(scope.operation),
  };
}

function checkExplicitRequest(request, root, registry, contracts, docsAudit) {
  const episode = text(request.episode).toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, "request episode is missing or malformed", "episode");
  for (const [field, aliases] of Object.entries({
    registrySha256: ["registrySha256", "providerRegistrySha256"],
    contractsSha256: ["contractsSha256", "providerContractsSha256"],
    providerDocsAuditSha256: ["providerDocsAuditSha256", "docsAuditSha256"],
    planSha256: ["planSha256", "planHash"],
  })) {
    const value = expectedHash(request, ...aliases);
    const explicitFile = field === "planSha256" ? (request.planPath || request.planFile || null) : null;
    const missing = verifyCurrentHash(request, root,
      field === "registrySha256" ? "provider_registry.json" : field === "contractsSha256" ? "provider_contracts.json" : field === "providerDocsAuditSha256" ? "provider_docs_audit.json" : "media_plan.json",
      value, field, explicitFile);
    if (missing) return missing;
  }
  const providerId = lower(request.provider);
  if (!providerId) return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, "request provider is required", "provider");
  if (!text(request.route)) return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, "request route is required", "route");
  if (!text(request.operation)) return fail(ACQUISITION_PROOF_FAILURE.malformedRequest, "request operation is required", "operation");
  if (!registry || !Array.isArray(registry.providers)) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "provider registry is missing or malformed", "registry");
  const providers = registry.providers.filter(item => lower(item?.id) === providerId);
  if (providers.length !== 1) return fail(ACQUISITION_PROOF_FAILURE.providerMismatch, `provider ${providerId} is not uniquely configured`, "provider");
  const provider = providers[0];
  if (provider.enabled !== true || provider.required !== true) return fail(ACQUISITION_PROOF_FAILURE.providerMismatch, `provider ${providerId} is not an enabled required acquisition provider`, "provider");
  const contract = providerContract({request, contracts, providerId});
  if (!contract.endpoint || !contract.operation) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, `provider ${providerId} has no executable source contract`, "endpoint");
  if (text(provider.route) !== text(request.route)) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "request route does not match provider registry", "route");
  if (contract.operation !== text(request.operation)) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "request operation does not match provider source contract", "operation");
  if (request.endpoint != null && text(request.endpoint) !== contract.endpoint) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "request endpoint does not match provider source contract", "endpoint");
  if (request.responseShape != null && normalizeShape(request.responseShape) !== normalizeShape(contract.responseShape)) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "request response shape does not match provider source contract", "responseShape");
  return {ok: true, episode, providerId, provider, contract, registry, contracts, docsAudit};
}

function scanSecretMaterial(value, keyPath = "") {
  if (value == null) return null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const result = scanSecretMaterial(value[index], `${keyPath}[${index}]`);
      if (result) return result;
    }
    return null;
  }
  if (typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    const lowerKey = key.toLowerCase();
    const allowed = lowerKey === "credentialkeynames" || lowerKey === "credentialkeys" || lowerKey === "credentialprojectid";
    if (!allowed && /(secret|password|token|credentialvalue|access[_-]?key|api[_-]?key)/i.test(key) && child != null && text(child))
      return `${keyPath ? `${keyPath}.` : ""}${key}`;
    const result = scanSecretMaterial(child, `${keyPath ? `${keyPath}.` : ""}${key}`);
    if (result) return result;
  }
  return null;
}

function checkSealedQueryScope(request, scope, providerId) {
  const rows = request.queryJobs || request.providerRequests || request.sourceQueries || request.queries || [];
  if (rows == null) return null;
  if (!Array.isArray(rows)) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "sealed query scope must be an array", "queryJobs");
  for (const row of rows) {
    if (!row || typeof row !== "object") return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "sealed query scope contains a malformed request", "queryJobs");
    if (lower(row.provider || row.providerId) !== providerId) return fail(ACQUISITION_PROOF_FAILURE.providerMismatch, "scoped authorization cannot authorize a cross-provider query", "queryJobs");
    const rowItem = text(typeof row.item === "object" ? (row.item.name || row.item.allocationId || row.item.item) : (row.item || row.allocationId || row.allocation || row.scope?.item));
    if (rowItem && rowItem !== SCOPED_ITEM && rowItem !== scope.allocationId) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "scoped authorization cannot authorize a query outside the sealed ITEM10 allocation", "queryJobs");
    const rowAllocation = text(row.allocationId || row.allocation || row.itemAllocation);
    if (rowAllocation && rowAllocation !== scope.allocationId) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "scoped authorization cannot authorize a different allocation", "queryJobs");
  }
  return null;
}

function checkSideEffects(request, proof) {
  const telemetry = request.proofSideEffectTelemetry || request.sideEffectTelemetry || proof.proofSideEffectTelemetry || proof.sideEffectTelemetry || proof.telemetry?.sideEffects || null;
  if (!telemetry || typeof telemetry !== "object" || Array.isArray(telemetry)) return fail(ACQUISITION_PROOF_FAILURE.sideEffects, "scoped proof requires explicit zero-side-effect telemetry", "proofSideEffectTelemetry");
  const normalizeCounter = (name, aliases) => {
    const present = aliases.filter(alias => telemetry[alias] !== undefined && telemetry[alias] !== null && telemetry[alias] !== "");
    if (!present.length) return {ok: false, error: fail(ACQUISITION_PROOF_FAILURE.sideEffects, `side-effect telemetry must state ${name} call counts`, "proofSideEffectTelemetry")};
    const values = present.map(alias => Number(telemetry[alias]));
    if (values.some(value => !Number.isFinite(value) || !Number.isInteger(value) || value < 0)) return {ok: false, error: fail(ACQUISITION_PROOF_FAILURE.sideEffects, `${name} side-effect count is malformed`, "proofSideEffectTelemetry")};
    if (new Set(values).size > 1) return {ok: false, error: fail(ACQUISITION_PROOF_FAILURE.sideEffects, `${name} side-effect aliases contradict one another`, "proofSideEffectTelemetry")};
    if (values.some(value => value !== 0)) return {ok: false, error: fail(ACQUISITION_PROOF_FAILURE.sideEffects, `${name} side-effect count is non-zero`, "proofSideEffectTelemetry")};
    return {ok: true};
  };
  for (const [name, aliases] of [
    ["candidate", ["candidateCalls", "candidateAcquisitionCalls", "candidateAcquisitionNetworkRequests", "candidateNetworkRequests", "candidateRequests", "candidateAcquisitionRequests", "candidateSearchCalls"]],
    ["download", ["downloadCalls", "downloadRequests", "downloadNetworkRequests", "mediaDownloadCalls", "materializationCalls"]],
    ["source", ["sourceCalls", "sourceNetworkRequests", "sourceProviderCalls", "providerCalls", "providerNetworkRequests", "networkRequests", "sourceAcquisitionCalls", "sourceAcquisitionNetworkRequests"]],
  ]) {
    const result = normalizeCounter(name, aliases);
    if (!result.ok) return result.error;
  }
  const booleanAliases = ["authorityOpened", "sourceWorkOrderCreated", "candidateAuthorityOpened", "downloadAuthorityOpened", "sourceAuthorityOpened"];
  const presentBooleans = booleanAliases.filter(alias => telemetry[alias] !== undefined && telemetry[alias] !== null && telemetry[alias] !== "");
  const boolValues = presentBooleans.map(alias => {
    const value = telemetry[alias];
    if (typeof value === "boolean") return value;
    if (value === 0 || value === "0" || value === false) return false;
    if (value === 1 || value === "1" || value === true) return true;
    return null;
  });
  if (boolValues.some(value => value === null)) return fail(ACQUISITION_PROOF_FAILURE.sideEffects, "side-effect authority telemetry is malformed", "proofSideEffectTelemetry");
  if (new Set(boolValues).size > 1) return fail(ACQUISITION_PROOF_FAILURE.sideEffects, "side-effect authority aliases contradict one another", "proofSideEffectTelemetry");
  if (boolValues.some(value => value === true)) return fail(ACQUISITION_PROOF_FAILURE.sideEffects, "side-effect telemetry indicates an opened authority", "proofSideEffectTelemetry");
  return null;
}

function validateScoped(request, root, proofInfo, context) {
  const {proof, proofSha256, proofPath} = proofInfo;
  if (proof.schemaVersion !== SCOPED_SCHEMA_VERSION || proof.kind !== SCOPED_KIND || proof.status !== "PASS")
    return fail(ACQUISITION_PROOF_FAILURE.unsupportedSchema, "scoped acquisition proof must be schemaVersion 1 provider-scoped-health-v1 PASS");
  if (context.episode !== text(proof.episode).toUpperCase()) return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "proof episode does not match the request", "episode");
  const scope = requestScope(request);
  if (!scope || scope.item !== SCOPED_ITEM || !scope.allocationId)
    return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "scoped authorization requires an explicit sealed ITEM10 allocation", "scope");
  if (scope.provider !== SCOPED_PROVIDER || scope.capability !== SCOPED_CAPABILITY || scope.purpose !== SCOPED_PURPOSE)
    return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "sealed scope is not the exact ITEM10 Unsplash source-replenishment scope", "scope");
  if (text(request.capability) !== SCOPED_CAPABILITY || text(request.purpose) !== SCOPED_PURPOSE || lower(request.provider) !== SCOPED_PROVIDER || text(request.route) !== SCOPED_ROUTE || text(request.operation) !== SCOPED_OPERATION)
    return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "request is not the exact ITEM10 Unsplash source-acquisition operation");
  const proofScope = proof.scope;
  if (!proofScope || proofScope.item !== SCOPED_ITEM || lower(proofScope.provider) !== SCOPED_PROVIDER || proofScope.capability !== SCOPED_CAPABILITY || proofScope.purpose !== SCOPED_PURPOSE || proof.scopeLabel !== SCOPED_SCOPE_LABEL)
    return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "proof scope is not the exact ITEM10 Unsplash targeted-source scope", "scope");
  if (lower(proof.provider) !== SCOPED_PROVIDER || !arrayEqual(proof.providerIds, [SCOPED_PROVIDER])) return fail(ACQUISITION_PROOF_FAILURE.providerMismatch, "scoped proof must authorize Unsplash only", "providerIds");
  if (proof.route !== SCOPED_ROUTE || proof.operation !== SCOPED_OPERATION) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "proof route or operation does not match the configured Unsplash source contract", "route");
  if (proof.endpoint !== context.contract.endpoint) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "proof endpoint does not match the configured Unsplash source contract", "endpoint");
  const expectedShape = normalizeShape(context.contract.responseShape);
  const proofShape = normalizeShape(proof.responseShape);
  if (!proofShape || !expectedShape || proofShape !== expectedShape || proof.responseShapeValid !== true) return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "proof response shape does not match the configured Unsplash source contract", "responseShape");
  const expectedCredentialKeys = Array.isArray(context.provider.keys) ? context.provider.keys.map(text) : [];
  if (!proof.credentialsReady || !proof.credentialPresent || !arrayEqual(proof.credentialKeyNames, expectedCredentialKeys)) return fail(ACQUISITION_PROOF_FAILURE.credentialMismatch, "proof credential readiness or key names do not match the configured provider", "credentialKeyNames");
  const expectedProject = context.provider.projectId || context.provider.project || null;
  if ((proof.credentialProjectId || null) !== (expectedProject || null)) return fail(ACQUISITION_PROOF_FAILURE.credentialMismatch, "proof project bucket identity does not match the configured provider", "credentialProjectId");
  const providerEntry = Array.isArray(proof.providers) && proof.providers.length === 1 ? proof.providers[0] : null;
  if (!providerEntry || lower(providerEntry.id) !== SCOPED_PROVIDER || providerEntry.status !== "pass" || providerEntry.liveProbe !== true || providerEntry.responseShapeValid !== true || !providerEntry.credentialsReady || !providerEntry.credentialPresent || !arrayEqual(providerEntry.credentialKeys, expectedCredentialKeys) || (providerEntry.credentialProjectId || null) !== (expectedProject || null))
    return fail(ACQUISITION_PROOF_FAILURE.providerMismatch, "scoped provider entry is incomplete or authorizes another provider", "providers");
  if (!proof.probe || proof.probe.status !== "pass" || proof.probe.liveProbe !== true || proof.probe.responseShapeValid !== true || proof.probe.route !== SCOPED_ROUTE || proof.probe.operation !== SCOPED_OPERATION || proof.probe.endpoint !== context.contract.endpoint)
    return fail(ACQUISITION_PROOF_FAILURE.contractMismatch, "scoped live probe evidence is incomplete", "probe");
  if (!Number.isFinite(Date.parse(proof.at)) || !Number.isFinite(Date.parse(proof.expiresAt)) || Date.parse(proof.expiresAt) <= context.now)
    return fail(ACQUISITION_PROOF_FAILURE.stale, "scoped acquisition proof is expired or has an invalid expiry", "expiresAt");
  if (proof.coverageMode !== "scoped-provider-health" || proof.coverageBasis !== "selected-provider-health-only" || proof.coverageVerified !== false || proof.candidateCoverage !== false || (Array.isArray(proof.candidateCoverageProviders) && proof.candidateCoverageProviders.length !== 0))
    return fail(ACQUISITION_PROOF_FAILURE.coverageMismatch, "scoped health proof cannot claim collective candidate coverage", "coverageVerified");
  const expectedRegistry = context.registrySha256;
  const expectedContracts = context.contractsSha256;
  const expectedDocs = context.providerDocsAuditSha256;
  const expectedPlan = context.planSha256;
  if (hash(proof.registrySha256) !== expectedRegistry || hash(proof.contractsSha256) !== expectedContracts || hash(proof.providerDocsAuditSha256) !== expectedDocs || hash(proof.planSha256) !== expectedPlan)
    return fail(ACQUISITION_PROOF_FAILURE.identityMismatch, "scoped proof configuration or plan hashes are stale", "planSha256");
  const window = proof.acquisitionWindow;
  const windowHash = hash(proof.acquisitionWindowHash);
  if (!window || !isHash(windowHash) || hash(proof.acquisitionWindowIdentity) !== windowHash || hash(proof.scopeHash) !== windowHash || hash(window.identitySha256) !== windowHash || hashCanonical(window.identity) !== windowHash)
    return fail(ACQUISITION_PROOF_FAILURE.windowMismatch, "scoped acquisition-window hashes are missing, unequal, or invalid", "acquisitionWindowHash");
  const identity = window.identity;
  if (!identity || identity.schemaVersion !== 1 || text(identity.episode).toUpperCase() !== context.episode || identity.item !== SCOPED_ITEM || lower(identity.provider) !== SCOPED_PROVIDER || identity.capability !== SCOPED_CAPABILITY || identity.purpose !== SCOPED_PURPOSE || identity.scope !== SCOPED_SCOPE_LABEL || identity.route !== SCOPED_ROUTE || identity.operation !== SCOPED_OPERATION || identity.endpoint !== context.contract.endpoint || hash(identity.planSha256) !== expectedPlan || hash(identity.registrySha256) !== expectedRegistry || hash(identity.contractsSha256) !== expectedContracts || hash(identity.providerDocsAuditSha256) !== expectedDocs || (identity.responseShape != null && normalizeShape(identity.responseShape) !== expectedShape))
    return fail(ACQUISITION_PROOF_FAILURE.windowMismatch, "scoped acquisition-window identity does not match the explicit request", "acquisitionWindow");
  const expectedWindowHash = expectedHash(request, "acquisitionWindowHash", "scopeHash", "expectedAcquisitionWindowHash");
  if (expectedWindowHash && expectedWindowHash !== windowHash) return fail(ACQUISITION_PROOF_FAILURE.windowMismatch, "proof acquisition-window hash does not match the sealed request", "acquisitionWindowHash");
  const sideEffectFailure = checkSideEffects(request, proof);
  if (sideEffectFailure) return sideEffectFailure;
  const queryScopeFailure = checkSealedQueryScope(request, scope, SCOPED_PROVIDER);
  if (queryScopeFailure) return queryScopeFailure;
  const secretPath = scanSecretMaterial(proof);
  if (secretPath) return fail(ACQUISITION_PROOF_FAILURE.credentialMismatch, `proof contains secret material at ${secretPath}`);
  const authorization = {
    kind: SCOPED_KIND,
    schemaVersion: SCOPED_SCHEMA_VERSION,
    scoped: true,
    provider: SCOPED_PROVIDER,
    providerIds: [SCOPED_PROVIDER],
    acquisitionProviderIds: [SCOPED_PROVIDER],
    episode: context.episode,
    capability: SCOPED_CAPABILITY,
    purpose: SCOPED_PURPOSE,
    route: SCOPED_ROUTE,
    operation: SCOPED_OPERATION,
    endpoint: context.contract.endpoint,
    scope: {item: SCOPED_ITEM, allocationId: scope.allocationId},
    acquisitionWindowHash: windowHash,
    proofPath,
    proofSha256,
  };
  return success(authorization);
}

function validateCollective(request, root, proofInfo, context) {
  const {proof, proofSha256, proofPath} = proofInfo;
  if (proof.schemaVersion !== COLLECTIVE_SCHEMA_VERSION || proof.status !== "PASS") return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective acquisition proof must remain schemaVersion 4 PASS");
  if (text(proof.episode).toUpperCase() !== context.episode || text(request.capability) && text(request.capability) !== "source-acquisition" || text(request.route) && text(request.route) !== SCOPED_ROUTE)
    return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective acquisition proof episode or request identity is stale");
  if (hash(proof.registrySha256) !== context.registrySha256 || hash(proof.contractsSha256) !== context.contractsSha256 || hash(proof.providerDocsAuditSha256) !== context.providerDocsAuditSha256 || hash(proof.planSha256) !== context.planSha256)
    return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective acquisition proof configuration or plan hashes are stale");
  if (proof.coverageVerified !== true) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective acquisition proof does not verify coverage");
  if (!Number.isFinite(Date.parse(proof.expiresAt)) || Date.parse(proof.expiresAt) <= context.now) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective acquisition proof is expired", "expiresAt");
  const gate = request.collectiveValidation || request.collectiveGate || null;
  if (gate && gate.ok === false) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "existing collective acquisition gate rejected the proof");
  const providers = Array.isArray(proof.providers) ? proof.providers : [];
  const proofProviderIds = [...new Set(providers.filter(provider => provider?.liveProbe === true && provider?.status === "pass").map(provider => lower(provider.id)).filter(Boolean))];
  const registryProviderIds = new Set((context.registry?.providers || []).map(provider => lower(provider?.id)).filter(Boolean));
  if (proofProviderIds.some(providerId => !registryProviderIds.has(providerId))) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective proof contains a live provider not bound to the current registry", "providers");
  const suppliedProviderIds = gate && Object.prototype.hasOwnProperty.call(gate, "providerIds")
    ? gate.providerIds
    : request.collectiveProviderIds !== undefined
      ? request.collectiveProviderIds
      : request.collectiveValidation && Object.prototype.hasOwnProperty.call(request.collectiveValidation, "providerIds")
        ? request.collectiveValidation.providerIds
        : undefined;
  if (suppliedProviderIds !== undefined && !Array.isArray(suppliedProviderIds)) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective provider ids must be an array", "providerIds");
  const providerIds = suppliedProviderIds === undefined
    ? proofProviderIds
    : [...new Set(suppliedProviderIds.map(lower).filter(Boolean))];
  if (providerIds.some(providerId => !proofProviderIds.includes(providerId))) return fail(ACQUISITION_PROOF_FAILURE.collectiveInvalid, "collective caller provider ids are not a subset of live PASS providers in the proof", "providerIds");
  const authorization = {
    kind: "collective-acquisition-v4",
    schemaVersion: COLLECTIVE_SCHEMA_VERSION,
    scoped: false,
    provider: null,
    providerIds: [...new Set(providerIds.map(lower).filter(Boolean))],
    acquisitionProviderIds: [...new Set(providerIds.map(lower).filter(Boolean))],
    episode: context.episode,
    capability: text(request.capability || "source-acquisition"),
    purpose: text(request.purpose || "") || null,
    route: text(request.route || "") || null,
    operation: text(request.operation || "") || null,
    proofPath,
    proofSha256,
  };
  return success(authorization);
}

/**
 * Validate and normalize an S15 acquisition proof for an explicit request.
 * The return shape is always `{ok, authorization, reason}`; callers must
 * inspect `ok` before touching an adapter or scheduler.
 */
export function validateAcquisitionProofForRequest(input = {}) {
  const request = inputRequest(input);
  const root = resolveRoot(request);
  const episode = text(request.episode).toUpperCase();
  const registrySha256 = expectedHash(request, "registrySha256", "providerRegistrySha256");
  const contractsSha256 = expectedHash(request, "contractsSha256", "providerContractsSha256");
  const providerDocsAuditSha256 = expectedHash(request, "providerDocsAuditSha256", "docsAuditSha256");
  const planSha256 = expectedHash(request, "planSha256", "planHash");
  const docsAudit = configuredDocument(request, root, "provider_docs_audit.json", request.providerDocsAudit);
  const registry = configuredDocument(request, root, "provider_registry.json", request.registry);
  const contracts = configuredDocument(request, root, "provider_contracts.json", request.contracts);
  const explicit = checkExplicitRequest(request, root, registry, contracts, docsAudit);
  if (!explicit.ok) return explicit;
  const nowValue = request.now instanceof Date ? request.now.getTime() : Number(request.now ?? Date.now());
  const now = Number.isFinite(nowValue) ? nowValue : Date.now();
  const proofInfo = readProofDocument(request, root, false);
  if (!proofInfo.ok) return proofInfo;
  const proof = proofInfo.proof;
  const context = {episode, registrySha256, contractsSha256, providerDocsAuditSha256, planSha256, now, ...explicit};
  if (proof?.schemaVersion === SCOPED_SCHEMA_VERSION && proof?.kind === SCOPED_KIND) {
    const scopedProofInfo = readProofDocument(request, root, true);
    if (!scopedProofInfo.ok) return scopedProofInfo;
    return validateScoped(request, root, scopedProofInfo, context);
  }
  if (proof?.schemaVersion === COLLECTIVE_SCHEMA_VERSION) return validateCollective(request, root, proofInfo, context);
  return fail(ACQUISITION_PROOF_FAILURE.unsupportedSchema, "acquisition proof schema is not an accepted schema-1 scoped or schema-4 collective proof");
}

export default validateAcquisitionProofForRequest;
