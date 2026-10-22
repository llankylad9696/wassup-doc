// Explicit, time-bounded build authority delegated by the user.
// This is not a gate bypass: the protected baseline still hashes every judge and every
// delegated repin is committed, attributed, and recorded separately from user approval.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {createRequire} from "node:module";
// Loaded only on the delegated re-pin path (2026-10-22): a static import put the release-evidence validator and its git/test
// machinery in the runtime closure of every gate-integrity consumer (~400 tests). The test trace still records the load.
const requireLocal = createRequire(import.meta.url);
const validateProtectedValidationEvidence = (...args) => requireLocal("../protected_validation_evidence.mjs").validateProtectedValidationEvidence(...args);
import {renameWithRetry} from "./files.mjs";
import {redactPersistedSecrets,redactSecretText} from "./secret_redaction.mjs";
import {resolveGateEvidence,storeGateEvidence} from "./gate_evidence.mjs";

const STATE_RELATIVE = "build/runtime/build_delegation.json";
export const BUILD_DELEGATION_SCHEMA_VERSION = 2;
export const BUILD_DELEGATION_REQUIRED_FIELDS = Object.freeze([
  "schemaVersion", "delegationId", "status", "authority", "authorizedBy", "approvals", "userStatement", "userStatementSha256",
]);
export const BUILD_DELEGATION_FIELD_MIGRATIONS = Object.freeze({
  userStatement: {fromVersion: 1, migrate: migrateBuildDelegationRecord},
  userStatementSha256: {fromVersion: 1, migrate: migrateBuildDelegationRecord},
});
export const BUILD_DELEGATION_CAPABILITIES = Object.freeze([
  "protected-engineering-repair",
  "protected-validation",
  "protected-gate-repin",
  "production-resume",
  "production-recovery",
]);
export const GATE_REPIN_CAPABILITY = "protected-gate-repin";
export const PRODUCTION_RECOVERY_CAPABILITY = "production-recovery";
// Build-1 control-plane authority is deliberately orthogonal to the legacy
// per-episode build delegation below.  It grants only the C0 foundation writer and
// must never be treated as production recovery, provider, or gate authority.
export const BUILD1_CONTROL_PLANE_CAPABILITY = "control-plane.foundation.v1";
export const BUILD1_CONTROL_PLANE_DELEGATION_ID = "01a0abc9-c477-79d1-afb4-f18f3c98e260-build1-authority-v1";

export function validateBuild1ControlPlaneAuthority(authority, {path: requestedPath = null, action = null} = {}) {
  if (!authority || typeof authority !== "object" || Array.isArray(authority))
    throw new Error("Build-1 control-plane authority is malformed");
  if (authority.schemaVersion !== 2 || authority.recordType !== "build1-authority")
    throw new Error("Build-1 control-plane authority has an unsupported schema");
  if (authority.status !== "active" || authority.principal !== "Astra" || authority.owner !== "gpt-6-luna" || authority.authorityScope !== "Build-1" || authority.orderId !== "C0")
    throw new Error("Build-1 control-plane authority has invalid identity or scope");
  if (authority.delegationId !== BUILD1_CONTROL_PLANE_DELEGATION_ID ||
      !Array.isArray(authority.capabilities) || authority.capabilities.length !== 1 || authority.capabilities[0] !== BUILD1_CONTROL_PLANE_CAPABILITY)
    throw new Error("Build-1 control-plane authority contains an unknown capability or delegation");
  if (!Array.isArray(authority.allowedPaths) || !Array.isArray(authority.forbiddenActions) ||
      authority.ownership?.mode !== "exclusive" || authority.ownership?.writer !== "build/tools/control_plane_writer.mjs")
    throw new Error("Build-1 control-plane authority is not an exclusive C0 writer scope");
  if (requestedPath && !authority.allowedPaths.includes(String(requestedPath).replaceAll("\\", "/")))
    throw new Error(`Build-1 control-plane path is outside the authority allow-list: ${requestedPath}`);
  if (action && authority.forbiddenActions.includes(String(action)))
    throw new Error(`Build-1 control-plane action is forbidden: ${action}`);
  return authority;
}
const stateFile = root => path.join(root || process.cwd(), STATE_RELATIVE);
const lockFile = root => `${stateFile(root)}.lock`;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const isoNow = () => new Date().toISOString();
const normalizeCapabilities = (values = []) => [...new Set(values.map(value => String(value || "").trim().toLowerCase()).filter(Boolean))].sort();

function userStatementBinding(value) {
  if (typeof value !== "string" || !value.trim() || value !== value.trim())
    throw new Error("user authority requires the exact, unmodified user statement");
  if (redactSecretText(value) !== value)
    throw new Error("user authority statement contains credential material and cannot be recorded");
  return {userStatement: value, userStatementSha256: sha(value)};
}

export function validateDelegatedValidationEvidence(evidence, commit, {root = process.cwd(), protectedFiles = null, engineTreeHash = null} = {}) {
  if (!/^[0-9a-f]{40}$/i.test(String(commit || ""))) throw new Error("delegated gate target requires a full committed HEAD hash");
  const expectedTree = engineTreeHash || computeEngineTreeHash(root, "HEAD").hash;
  return validateProtectedValidationEvidence(evidence, {root, engineTreeHash: expectedTree, protectedFiles});
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(redactPersistedSecrets(value), null, 2)}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}

function withLock(root, fn) {
  const lock = lockFile(root);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 15_000;
  const owner = {pid: process.pid, acquiredAt: isoNow(), lockId: crypto.randomUUID()};
  while (true) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify(owner)}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lock, {recursive: true, force: true}); throw error; }
      break;
    }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("build delegation state lock timed out");
      sleep(20);
    }
  }
  try { return fn(); }
  finally {
    try {
      const ownerFile = path.join(lock, "owner.json"), current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
      if (current.pid === owner.pid && current.lockId === owner.lockId) { fs.unlinkSync(ownerFile); fs.rmdirSync(lock); }
    } catch { /* preserve a lock whose ownership cannot be proven */ }
  }
}

export function migrateBuildDelegationRecord(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  if (raw.schemaVersion === 2) return raw;
  if (raw.schemaVersion !== 1) throw new Error(`unsupported build delegation schema ${raw.schemaVersion}`);
  if (typeof raw.userStatement === "string" && typeof raw.userStatementSha256 === "string")
    return {...raw, schemaVersion: BUILD_DELEGATION_SCHEMA_VERSION, migration: {from: 1, to: 2, kind: "bound-user-statement"}};
  // Schema 1 predates verbatim statement binding. Preserve its prior, explicit delegation
  // identity and capabilities without inventing a statement; statement-gated transmission
  // authorization remains unavailable for this migrated legacy record.
  return {
    ...raw,
    schemaVersion: BUILD_DELEGATION_SCHEMA_VERSION,
    userStatement: null,
    userStatementSha256: null,
    migration: {from: 1, to: 2, kind: "legacy-unbound-user-statement"},
  };
}

export const BUILD_DELEGATION_SCHEMA_MIGRATIONS = Object.freeze({1: migrateBuildDelegationRecord});

function validateState(raw, root = process.cwd()) {
  if (!raw || typeof raw !== "object") throw new Error("build delegation state is malformed");
  if (raw.schemaVersion !== BUILD_DELEGATION_SCHEMA_VERSION) throw new Error(`unsupported build delegation schema ${raw.schemaVersion}`);
  if (!raw.delegationId || raw.authorizedBy !== "user" || raw.authority !== "delegated-by-user")
    throw new Error("build delegation state lacks explicit user delegation provenance");
  const legacyUnbound = raw.migration?.from === 1 && raw.migration?.to === 2 && raw.migration?.kind === "legacy-unbound-user-statement" && raw.userStatement === null && raw.userStatementSha256 === null;
  if (!legacyUnbound) {
    const statement = userStatementBinding(raw.userStatement);
    if (raw.userStatementSha256 !== statement.userStatementSha256)
      throw new Error("build delegation user statement hash does not match its verbatim text");
  }
  if (!["active", "revoked", "expired"].includes(raw.status)) throw new Error("build delegation state has an invalid status");
  if (!Array.isArray(raw.approvals)) throw new Error("build delegation approvals must be an array");
  for (const [index, approval] of raw.approvals.entries()) {
    if (!approval || typeof approval !== "object" || Array.isArray(approval) || Object.hasOwn(approval, "validationEvidence"))
      throw new Error(`build delegation approval ${index} embeds or lacks a content-addressed validation evidence reference`);
    // Integrity only: the reference must resolve to hash-verified evidence. Each approval was validated
    // against the rules in force when appendDelegatedApproval recorded it; re-validating history against
    // today's evidence schema rejected every pre-v2 approval and blocked adoption (2026-10-02).
    resolveGateEvidence(root, approval.validationEvidenceHash);
  }
  if (raw.capabilities !== undefined && !Array.isArray(raw.capabilities)) throw new Error("build delegation capabilities must be an array");
  if (raw.capabilities?.some(value => !BUILD_DELEGATION_CAPABILITIES.includes(String(value).toLowerCase())))
    throw new Error("build delegation contains an unknown capability");
  return raw;
}

function readRaw(root) {
  const file = stateFile(root);
  if (!fs.existsSync(file)) return null;
  return validateState(migrateBuildDelegationRecord(JSON.parse(fs.readFileSync(file, "utf8"))), root);
}

function activeState(root) {
  const state = readRaw(root);
  if (!state || state.status !== "active") return null;
  if (state.expiresAt && Date.parse(state.expiresAt) <= Date.now()) return null;
  return state;
}

export function buildDelegationPath(root = process.cwd()) { return stateFile(root); }
export function readBuildDelegation(root = process.cwd()) { return readRaw(root); }
export function isBuildDelegationActive(root = process.cwd()) { return Boolean(activeState(root)); }

export function hasBuildDelegationCapability(state, capability) {
  const wanted = String(capability || "").trim().toLowerCase();
  return Boolean(wanted && normalizeCapabilities(state?.capabilities || state?.scope?.capabilities || []).includes(wanted));
}

export function requireActiveBuildDelegation(root = process.cwd(), actor = process.env.PRODUCTION_AGENT || "", {capability = null, episode = null} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("delegated gate authority requires PRODUCTION_AGENT=agent");
  const state = activeState(root);
  if (!state) throw new Error("no active user-delegated build authority");
  if (capability && !hasBuildDelegationCapability(state, capability))
    throw new Error(`active build delegation lacks capability ${String(capability)}`);
  const scopedEpisode = String(state.scope?.episode || "").trim().toUpperCase();
  const requestedEpisode = String(episode || "").trim().toUpperCase();
  if (requestedEpisode && scopedEpisode && requestedEpisode !== scopedEpisode)
    throw new Error(`active build delegation is scoped to ${scopedEpisode}, not ${requestedEpisode}`);
  return state;
}

const normalizeList = (values = []) => [...new Set(values.map(value => String(value || "").trim().toLowerCase()).filter(Boolean))].sort();
function providerIsDeprecated(root, provider) {
  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/llm_routing.json"), "utf8"));
    return policy.deprecatedProviders?.[provider] === "provider-deprecated";
  } catch {
    throw new Error("current provider retirement policy is unavailable; media transmission fails closed");
  }
}

export function authorizeMediaReviewTransmission({
  root = process.cwd(),
  actor = process.env.PRODUCTION_AGENT || "",
  authorizedBy = "user",
  userStatement,
  reason,
  episodes = [],
  purposes = [],
  providers = [],
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("media-review transmission delegation must be recorded by the delegated agent");
  if (authorizedBy !== "user") throw new Error("media-review transmission delegation requires explicit user authorization");
  const userStatementEvidence = userStatementBinding(userStatement);
  if (String(reason || "").trim().length < 20) throw new Error("media-review transmission reason must be substantive (>=20 chars)");
  const episodeScope = normalizeList(episodes).map(value => value.toUpperCase());
  const allowedPurposes = normalizeList(purposes);
  const allowedProviders = normalizeList(providers);
  const deprecatedProviders = allowedProviders.filter(provider => providerIsDeprecated(root, provider));
  if (deprecatedProviders.length) throw new Error(`media-review transmission cannot authorize deprecated providers: ${deprecatedProviders.join(", ")}`);
  if (!episodeScope.length || !allowedPurposes.length || !allowedProviders.length)
    throw new Error("media-review transmission delegation requires episode, purpose, and provider scope");
  return withLock(root, () => {
    const state = activeState(root);
    if (!state) throw new Error("cannot authorize media-review transmission without an active build delegation");
    const authorization = {
      schemaVersion: 1,
      enabled: true,
      actor: "agent",
      authority: "delegated-by-user",
      authorizedBy: "user",
      ...userStatementEvidence,
      delegationId: state.delegationId,
      authorizedAt: isoNow(),
      reason: String(reason).trim(),
      episodeScope,
      allowedPurposes,
      allowedProviders,
      configuredProvidersOnly: true,
      minimumNecessaryPayload: true,
      secretsAllowed: false,
      autoRevokeAtProjectClose: true,
    };
    state.mediaReviewTransmission = authorization;
    atomicWrite(stateFile(root), state);
    return authorization;
  });
}

// Standing user authorization (2026-09-28): the user authorized Gemini media review for every channel, episode and
// project going forward. It lives in engine config so every channel sync carries it; the exact statement and its hash
// are verified on every read, secrets are never transmitted, and deprecated providers stay refused.
export const STANDING_USER_AUTHORIZATIONS_FILE = "build/config/standing_user_authorizations.json";
export function standingProviderRefreshAuthority(root = process.cwd(), {stage, cause} = {}) {
  let config;
  try { config = JSON.parse(fs.readFileSync(path.join(root, STANDING_USER_AUTHORIZATIONS_FILE), "utf8")); } catch { return null; }
  if (config?.schemaVersion !== 1 || !Array.isArray(config.boundedProviderRefresh)) return null;
  // This grant opens only the declared bounded refresh/review causes; it never opens generation or a new budget.
  const supported = {S08: "provider-preflight-refresh", S12: "candidate-source-refresh", S14: "review-artifact-materialization", S15: "independent-review"};
  if (!supported[stage] || cause !== supported[stage]) return null;
  for (const grant of config.boundedProviderRefresh) {
    if (grant?.enabled !== true || grant.authorizedBy !== "user" || !grant.id ||
        !Number.isFinite(Date.parse(grant.authorizedAt)) || grant.readOnlyFreeMediaAccess !== true ||
        grant.existingConfiguredReviewRoutesOnly !== true || grant.existingBudgetsOnly !== true ||
        grant.additionalBudgetUsd !== 0 || grant.fingerprintRepeatGuardRequired !== true || grant.secretsAllowed !== false ||
        !Array.isArray(grant.allowedStageCauses?.[stage]) || !grant.allowedStageCauses[stage].includes(cause)) continue;
    try { if (grant.userStatementSha256 !== userStatementBinding(grant.userStatement).userStatementSha256) continue; } catch { continue; }
    return {authority: "standing-user-authorization", grantId: grant.id, stage, cause, additionalBudgetUsd: 0};
  }
  return null;
}

export function standingMediaReviewAuthority(root = process.cwd(), {purpose, provider} = {}) {
  let config;
  try { config = JSON.parse(fs.readFileSync(path.join(root, STANDING_USER_AUTHORIZATIONS_FILE), "utf8")); } catch { return null; }
  const normalizedPurpose = String(purpose || "").trim().toLowerCase();
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  // Standing approval (2026-09-28) covers every media-review purpose, but hard safety limits still need the user's explicit
  // naming: a wildcard grant never turns review transmission into publication, upload or paid spend.
  if (/(?:^|[-_ ])(?:publish|publication|upload|post|paid|spend|purchase|billing)(?:$|[-_ ])/.test(normalizedPurpose)) return null;
  if (!normalizedPurpose || !normalizedProvider || providerIsDeprecated(root, normalizedProvider)) return null;
  for (const grant of config?.mediaReviewTransmission || []) {
    if (grant?.enabled !== true || grant.authorizedBy !== "user") continue;
    try { if (grant.userStatementSha256 !== userStatementBinding(grant.userStatement).userStatementSha256) continue; } catch { continue; }
    const purposes = grant.allowedPurposes || [], providers = grant.allowedProviders || [];
    if (!(purposes.includes("*") || purposes.includes(normalizedPurpose)) || !providers.includes(normalizedProvider)) continue;
    return {
      actor: "agent", authority: "standing-user-authorization", delegationId: null, grantId: grant.id,
      purpose: normalizedPurpose, provider: normalizedProvider, authorizedAt: grant.authorizedAt,
      minimumNecessaryPayload: true, secretsAllowed: false,
    };
  }
  return null;
}

export function mediaReviewTransmissionAuthority(root = process.cwd(), {episode, purpose, provider} = {}) {
  const standing = standingMediaReviewAuthority(root, {purpose, provider});
  if (standing) return standing;
  const state = activeState(root);
  const authorization = state?.mediaReviewTransmission;
  if (!authorization?.enabled || authorization.delegationId !== state.delegationId || authorization.authority !== "delegated-by-user") return null;
  try {
    if (authorization.userStatementSha256 !== userStatementBinding(authorization.userStatement).userStatementSha256) return null;
  } catch { return null; }
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  const normalizedPurpose = String(purpose || "").trim().toLowerCase();
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (providerIsDeprecated(root, normalizedProvider)) return null;
  if (!authorization.episodeScope?.includes(normalizedEpisode) ||
      !authorization.allowedPurposes?.includes(normalizedPurpose) ||
      !authorization.allowedProviders?.includes(normalizedProvider)) return null;
  return {
    actor: "agent",
    authority: "delegated-by-user",
    delegationId: state.delegationId,
    purpose: normalizedPurpose,
    provider: normalizedProvider,
    authorizedAt: authorization.authorizedAt,
    minimumNecessaryPayload: true,
    secretsAllowed: false,
  };
}

export function revokeMediaReviewTransmission({
  root = process.cwd(),
  actor = process.env.PRODUCTION_AGENT || "",
  reason,
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("media-review transmission revocation requires PRODUCTION_AGENT=agent");
  if (String(reason || "").trim().length < 20) throw new Error("media-review transmission revocation reason must be substantive (>=20 chars)");
  return withLock(root, () => {
    const state = activeState(root);
    if (!state) throw new Error("cannot revoke media-review transmission without an active build delegation");
    const authorization = state.mediaReviewTransmission;
    if (!authorization || authorization.enabled !== true)
      return {revoked: false, delegationId: state.delegationId, reason: "no-active-media-review-transmission"};
    const revokedAt = isoNow();
    state.mediaReviewTransmission = {
      ...authorization,
      enabled: false,
      revokedAt,
      revokedBy: "agent",
      revokeReason: String(reason).trim(),
    };
    atomicWrite(stateFile(root), state);
    return {revoked: true, delegationId: state.delegationId, revokedAt};
  });
}

export function activateBuildDelegation({
  root = process.cwd(),
  actor = process.env.PRODUCTION_AGENT || "",
  authorizedBy = "user",
  userStatement,
  reason,
  episode = null,
  expiresAt = null,
  completionArtifact = "build/project_close.json",
  capabilities = [],
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("activation must be performed by the delegated agent, never as user");
  if (authorizedBy !== "user") throw new Error("build delegation requires explicit user authorization");
  const userStatementEvidence = userStatementBinding(userStatement);
  if (String(reason || "").trim().length < 20) throw new Error("build delegation reason must be substantive (>=20 chars)");
  const normalizedCapabilities = normalizeCapabilities(capabilities);
  if (!normalizedCapabilities.length) throw new Error("build delegation requires explicit capability scope");
  if (normalizedCapabilities.some(value => !BUILD_DELEGATION_CAPABILITIES.includes(value)))
    throw new Error("build delegation contains an unknown capability");
  return withLock(root, () => {
    const prior = readRaw(root);
    if (prior?.status === "active") throw new Error(`build delegation ${prior.delegationId} is already active`);
    const now = isoNow();
    const state = {
      schemaVersion: BUILD_DELEGATION_SCHEMA_VERSION,
      status: "active",
      authority: "delegated-by-user",
      authorizedBy,
      ...userStatementEvidence,
      delegationId: `build-${crypto.randomUUID()}`,
      authorizedAt: now,
      activatedAt: now,
      expiresAt,
      reason: String(reason).trim(),
      scope: { kind: "video-agent-development-build", episode: episode ? String(episode).toUpperCase() : null },
      capabilities: normalizedCapabilities,
      completion: { trigger: "project-close", artifact: completionArtifact, episode: episode ? String(episode).toUpperCase() : null },
      approvals: [],
      revokedAt: null,
      revokedBy: null,
      revokeReason: null,
    };
    atomicWrite(stateFile(root), state);
    return state;
  });
}

export function appendDelegatedApproval(root = process.cwd(), approval = {}) {
  return withLock(root, () => {
    const state = readRaw(root);
    if (!state || state.status !== "active") throw new Error("cannot log approval without an active build delegation");
    if (approval.actor !== "agent" || approval.authority !== "delegated-by-user" || approval.delegationId !== state.delegationId)
      throw new Error("delegated approval provenance is invalid");
    if (!hasBuildDelegationCapability(state, GATE_REPIN_CAPABILITY))
      throw new Error(`active build delegation lacks capability ${GATE_REPIN_CAPABILITY}`);
    const scopedEpisode = String(state.scope?.episode || "").trim().toUpperCase();
    const approvalEpisode = String(approval.episode || "").trim().toUpperCase();
    if (approvalEpisode && scopedEpisode && approvalEpisode !== scopedEpisode)
      throw new Error(`delegated approval is scoped to ${scopedEpisode}, not ${approvalEpisode}`);
    if (!approval.commit || !/^[0-9a-f]{40}$/i.test(approval.commit)) throw new Error("delegated approval requires a full commit hash");
    if (!Array.isArray(approval.affectedProtectedState) || approval.affectedProtectedState.length === 0)
      throw new Error("delegated approval must name changed protected state");
    const engineTreeHash = computeEngineTreeHash(root, "HEAD").hash;
    validateDelegatedValidationEvidence(approval.validationEvidence, approval.commit, {root, engineTreeHash});
    const validationEvidenceHash = storeGateEvidence(root, approval.validationEvidence);
    if (state.approvals.some(item => item.commit === approval.commit)) throw new Error(`delegated approval already recorded for commit ${approval.commit}`);
    const record = {
      approvalId: `approval-${crypto.randomUUID()}`,
      actor: "agent",
      authority: "delegated-by-user",
      delegationId: state.delegationId,
      episode: approvalEpisode || scopedEpisode || null,
      commit: approval.commit,
      engineTreeHash,
      reason: String(approval.reason || state.reason).trim(),
      timestamp: approval.timestamp || isoNow(),
      affectedProtectedState: approval.affectedProtectedState,
      validationEvidenceHash,
      grantedCapabilities: normalizeCapabilities(state.capabilities),
      recoveryCapabilities: normalizeCapabilities(state.capabilities)
        .filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY),
      sourceHash: sha({ commit: approval.commit, engineTreeHash, affectedProtectedState: approval.affectedProtectedState, validationEvidenceHash, grantedCapabilities: normalizeCapabilities(state.capabilities), recoveryCapabilities: normalizeCapabilities(state.capabilities).filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY) }),
    };
    state.approvals.push(record);
    atomicWrite(stateFile(root), state);
    return record;
  });
}

export function revokeBuildDelegation({ root = process.cwd(), actor = "system", reason = "build completion", evidence = null } = {}) {
  return withLock(root, () => {
    const state = readRaw(root);
    if (!state || state.status !== "active") return state;
    state.status = "revoked";
    state.revokedAt = isoNow();
    state.revokedBy = actor;
    state.revokeReason = reason;
    state.revokeEvidence = evidence;
    atomicWrite(stateFile(root), state);
    return state;
  });
}

export function assertNoActiveBuildDelegation(root = process.cwd(), operation = "final production") {
  const state = activeState(root);
  if (state) throw new Error(`${operation} refused while build delegation ${state.delegationId} is active; complete/revoke the development build first`);
  return true;
}

export function autoRevokeOnBuildCompletion({ root = process.cwd(), episode, evidence = null, actor = "system" } = {}) {
  const state = activeState(root);
  if (!state) return null;
  const expected = state.completion || {};
  if (expected.episode && String(expected.episode).toUpperCase() !== String(episode || "").toUpperCase()) return null;
  return revokeBuildDelegation({ root, actor, reason: `development build completion at ${String(episode || "episode").toUpperCase()} project close`, evidence });
}
