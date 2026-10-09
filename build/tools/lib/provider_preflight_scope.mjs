import crypto from "node:crypto";
import {SOURCE_QUERY_CONTRACTS} from "./source_query_contract.mjs";
import fs from "node:fs";
import path from "node:path";
import {appendReuseLedgerRow, readReuseLedger, reuseComponentDigests, reuseIdentitySha256, summarizeReuseLedger} from "./reuse_ledger.mjs";

/**
 * The only supported provider-scoped media preflight is the bounded ITEM10
 * source-acquisition health check.  Keep the intent typed here so a caller
 * cannot accidentally turn a provider selector into a broad refresh.
 */
export const SCOPED_PROVIDER_ITEM = "ITEM10";
export const SCOPED_PROVIDER_CAPABILITY = "source-acquisition";
export const SCOPED_PROVIDER_PURPOSE = "targeted-source-replenishment";
export const SCOPED_PROVIDER_SCOPE = `${SCOPED_PROVIDER_ITEM} ${SCOPED_PROVIDER_PURPOSE}`;

const text = value => String(value ?? "").trim();

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function hashCanonical(value) {
  return crypto.createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function providerPreflightReuseIdentity({root=process.cwd(),step,providerId="all",credentialFingerprint=null,route=null,adapter=null,validatorFiles=[],inputs={}}={}) {
  if (typeof step !== "string" || !step || typeof providerId !== "string" || !providerId) throw new TypeError("provider reuse identity requires a step and provider id");
  const files = ["build/config/provider_registry.json","build/config/provider_contracts.json","build/config/provider_docs_audit.json","build/config/provider_qualification_policy.json",...validatorFiles];
  const digests = Object.fromEntries([...new Set(files)].sort().map(relative=>{
    const parts=relative.split("/");let cursor=path.resolve(root);
    for(let index=0;index<parts.length;index++){cursor=path.join(cursor,parts[index]);try{const stat=fs.lstatSync(cursor);if(stat.isSymbolicLink()||(index<parts.length-1&&!stat.isDirectory()))throw new Error("provider reuse identity input is unsafe");}catch(error){if(error.code!=="ENOENT")throw error;break;}}
    const file=path.join(root,...parts);
    let digest=null;try{const stat=fs.lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile())throw new Error("provider reuse identity input is unsafe");digest=crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}catch(error){if(error.code!=="ENOENT")throw error;}
    return [relative,digest];
  }));
  const components = reuseComponentDigests({contractsAndPolicy:digests,route,adapter,keyFingerprint:credentialFingerprint,inputs});
  return {step,providerId,components,identitySha256:reuseIdentitySha256(components)};
}

export function recordProviderReuse({root=process.cwd(),identity,outcome="ran",missReason=null}={}) {
  if (!identity?.step || !identity?.providerId || !identity?.identitySha256 || !identity?.components) throw new TypeError("provider reuse record requires a complete identity");
  const ledgerPath=path.join(root,"build/runtime/reuse_ledger.jsonl"),unitId=identity.providerId;
  let rows=[];try{rows=readReuseLedger({ledgerPath});}catch{}
  const prior=[...rows].reverse().find(row=>row.step===identity.step&&row.unitId===unitId&&row.identitySha256===identity.identitySha256&&["ran","hit"].includes(row.outcome));
  const actualOutcome=outcome==="ran"&&prior?"hit":outcome;
  appendReuseLedgerRow({ledgerPath,row:{step:identity.step,unitId,identitySha256:identity.identitySha256,outcome:actualOutcome,missReason:actualOutcome==="miss"?(missReason||"no-record"):null,componentDigests:identity.components}});
  const current=readReuseLedger({ledgerPath});
  return {outcome:actualOutcome,identitySha256:identity.identitySha256,hitRates:summarizeReuseLedger(current).steps};
}

/**
 * Parse the optional provider selector without touching credentials or a
 * provider adapter.  Existing unscoped flags are intentionally left with
 * their historical duplicate semantics; only a duplicate provider selector
 * is rejected because it would make the acquisition window ambiguous.
 */
export function parseProviderScope(argv = []) {
  const args = Array.from(argv, value => String(value));
  let providerId = null;
  let providerFlagCount = 0;
  let episodeFlagCount = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--keys-only" || arg === "--acquisition-refresh" || arg === "--qualify-gemini-live") continue;
    // npm appends the supervisor's `-- EP###` to the stage_runner child argv.
    // This command derives episode authority from the active job, so accept the
    // routing token without treating it as a provider-scope option.
    if (/^EP\d{3}$/i.test(arg)) {
      episodeFlagCount += 1;
      if (episodeFlagCount > 1) throw new Error("episode selector is duplicated");
      continue;
    }
    if (arg === "--provider") {
      providerFlagCount += 1;
      if (providerFlagCount > 1) throw new Error("provider scope is duplicated; select exactly one provider");
      const value = args[index + 1];
      if (!value || value.startsWith("--")) throw new Error("provider scope is malformed; --provider requires one provider id");
      providerId = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--provider=")) {
      providerFlagCount += 1;
      if (providerFlagCount > 1) throw new Error("provider scope is duplicated; select exactly one provider");
      const value = arg.slice("--provider=".length);
      if (!value) throw new Error("provider scope is malformed; --provider requires one provider id");
      providerId = value;
      continue;
    }
    throw new Error("Usage: npm run media:preflight [-- --keys-only|--acquisition-refresh|--qualify-gemini-live] [--provider <id>]");
  }
  return {
    requested: providerId !== null,
    providerId,
    acquisitionRefresh: args.includes("--acquisition-refresh"),
    keysOnly: args.includes("--keys-only"),
  };
}

/**
 * Resolve one exact provider against the live registry.  This deliberately
 * fails before credentials, plan coverage, or adapter code is touched.
 */
export function selectProviderScope({argv = [], registry} = {}) {
  const parsed = parseProviderScope(argv);
  if (!parsed.requested) return null;
  if (!parsed.acquisitionRefresh) throw new Error("provider scope requires --acquisition-refresh");
  if (parsed.keysOnly) throw new Error("provider scope cannot be combined with --keys-only");
  if (!registry || !Array.isArray(registry.providers)) throw new Error("provider scope cannot resolve provider registry");

  const matches = registry.providers.filter(provider => provider?.id === parsed.providerId);
  if (matches.length !== 1) throw new Error(`unknown provider scope: ${parsed.providerId}`);
  const provider = matches[0];
  if (provider.enabled !== true || provider.required !== true) {
    throw new Error(`provider scope is disabled or non-required: ${parsed.providerId}`);
  }
  const contract = SOURCE_QUERY_CONTRACTS[provider.id];
  if (!contract?.operation || !contract?.endpoint) {
    throw new Error(`provider scope has no source-acquisition route contract: ${parsed.providerId}`);
  }
  return {
    provider,
    providerId: provider.id,
    credentialKeys: Array.isArray(provider.keys) ? [...provider.keys] : [],
    credentialProjectId: provider.projectId || provider.project || null,
    item: SCOPED_PROVIDER_ITEM,
    capability: SCOPED_PROVIDER_CAPABILITY,
    purpose: SCOPED_PROVIDER_PURPOSE,
    scope: SCOPED_PROVIDER_SCOPE,
    route: text(provider.route),
    operation: contract.operation,
    endpoint: contract.endpoint,
    responseShape: text(contract.responseShape),
  };
}

/**
 * Build a stable, hash-bound identity for the scoped acquisition window.
 * Timestamps and probe outcomes stay outside this identity so restarting the
 * same sealed scope cannot silently widen it or produce a different frontier.
 */
export function scopedAcquisitionWindowIdentity({
  episode = "",
  planSha256 = null,
  registrySha256 = null,
  contractsSha256 = null,
  providerDocsAuditSha256 = null,
  selection,
} = {}) {
  if (!selection?.providerId) throw new Error("scoped acquisition-window identity requires a selected provider");
  const identity = {
    schemaVersion: 1,
    episode: text(episode).toUpperCase(),
    item: selection.item,
    provider: selection.providerId,
    capability: selection.capability,
    purpose: selection.purpose,
    scope: selection.scope,
    route: selection.route,
    operation: selection.operation,
    endpoint: selection.endpoint,
    responseShape: selection.responseShape || null,
    planSha256: planSha256 || null,
    registrySha256: registrySha256 || null,
    contractsSha256: contractsSha256 || null,
    providerDocsAuditSha256: providerDocsAuditSha256 || null,
  };
  return {identity, identitySha256: hashCanonical(identity)};
}

/**
 * Construct the scoped health evidence without claiming candidate coverage.
 * The helper is pure: callers supply the probe result and current timestamps.
 */
export function makeScopedHealthStamp({
  episode = "",
  planSha256 = null,
  registrySha256 = null,
  contractsSha256 = null,
  providerDocsAuditSha256 = null,
  selection,
  credentialsReady = false,
  credentialPresent = credentialsReady,
  probe,
  at = new Date().toISOString(),
  expiresAt,
  ttlMs = 4 * 60 * 60 * 1000,
} = {}) {
  if (!selection?.providerId) throw new Error("scoped health stamp requires a selected provider");
  if (!probe || typeof probe !== "object") throw new Error("scoped health stamp requires a probe result");
  const startedAt = Date.parse(at);
  if (!Number.isFinite(startedAt)) throw new Error("scoped health stamp requires a parseable probe timestamp");
  const expiry = expiresAt || new Date(startedAt + ttlMs).toISOString();
  if (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= startedAt) throw new Error("scoped health stamp requires a valid expiry");
  const {identity, identitySha256} = scopedAcquisitionWindowIdentity({
    episode, planSha256, registrySha256, contractsSha256, providerDocsAuditSha256, selection,
  });
  const ok = probe.ok === true;
  const deferClass = new Set(["rate-limit", "quota", "transport"]).has(probe.deferClass) ? probe.deferClass : null;
  const deferred = !ok && deferClass !== null && Number.isFinite(Date.parse(probe.eligibleAt || ""));
  const responseShape = probe.shape || selection.responseShape || null;
  const providerEntry = {
    id: selection.providerId,
    name: selection.provider.name,
    required: true,
    credentialsReady: credentialsReady === true,
    credentialPresent: credentialPresent === true,
    credentialKeys: selection.credentialKeys || [],
    credentialProjectId: selection.credentialProjectId || null,
    liveProbe: ok,
    status: ok ? "pass" : deferred ? "deferred" : "fail",
    validatedShape: responseShape,
    responseShape,
    responseShapeValid: ok,
    error: probe.error || null,
    ...(deferred ? {deferClass, eligibleAt: probe.eligibleAt} : {}),
    route: selection.route,
    operation: selection.operation,
    endpoint: selection.endpoint,
  };
  return {
    schemaVersion: 1,
    kind: "provider-scoped-health-v1",
    status: ok ? "PASS" : deferred ? "DEFERRED" : "FAIL",
    episode: text(episode).toUpperCase(),
    at,
    expiresAt: expiry,
    scope: {
      item: selection.item,
      provider: selection.providerId,
      capability: selection.capability,
      purpose: selection.purpose,
    },
    scopeLabel: selection.scope,
    provider: selection.providerId,
    providerIds: [selection.providerId],
    capability: selection.capability,
    purpose: selection.purpose,
    route: selection.route,
    operation: selection.operation,
    endpoint: selection.endpoint,
    credentialPresent: credentialPresent === true,
    credentialsReady: credentialsReady === true,
    credentialKeyNames: selection.credentialKeys || [],
    credentialProjectId: selection.credentialProjectId || null,
    responseShape,
    responseShapeValid: ok,
    probe: {
      status: ok ? "pass" : deferred ? "deferred" : "fail",
      liveProbe: ok,
      credentialPresent: credentialPresent === true,
      responseShape,
      responseShapeValid: ok,
      route: selection.route,
      operation: selection.operation,
      endpoint: selection.endpoint,
      error: probe.error || null,
      ...(deferred ? {deferClass, eligibleAt: probe.eligibleAt} : {}),
    },
    providers: [providerEntry],
    // This is health evidence only.  Keeping the negative assertion explicit
    // prevents a scoped stamp from being mistaken for collective candidates.
    coverageMode: "scoped-provider-health",
    coverageBasis: "selected-provider-health-only",
    coverageVerified: false,
    candidateCoverage: false,
    candidateCoverageProviders: [],
    planSha256: planSha256 || null,
    registrySha256: registrySha256 || null,
    contractsSha256: contractsSha256 || null,
    providerDocsAuditSha256: providerDocsAuditSha256 || null,
    acquisitionWindow: {
      identity,
      identitySha256,
      provider: selection.providerId,
      capability: selection.capability,
      purpose: selection.purpose,
      scope: selection.scope,
      route: selection.route,
      operation: selection.operation,
    },
    acquisitionWindowIdentity: identitySha256,
    acquisitionWindowHash: identitySha256,
    scopeHash: identitySha256,
  };
}
