// Explicit, time-bounded build authority delegated by the user.
// This is not a gate bypass: the protected baseline still hashes every judge and every
// delegated repin is committed, attributed, and recorded separately from user approval.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const STATE_RELATIVE = "build/runtime/build_delegation.json";
export const BUILD_DELEGATION_CAPABILITIES = Object.freeze([
  "architecture-orchestration",
  "protected-engineering-repair",
  "protected-validation",
  "protected-gate-repin",
  "production-resume",
  "production-recovery",
]);
export const GATE_REPIN_CAPABILITY = "protected-gate-repin";
export const PRODUCTION_RECOVERY_CAPABILITY = "production-recovery";
export const DELEGATED_GATE_APPROVAL_KINDS = Object.freeze(["protected-drift-repin", "exact-head-rebind"]);
const stateFile = root => path.join(root || process.cwd(), STATE_RELATIVE);
const lockFile = root => `${stateFile(root)}.lock`;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const isoNow = () => new Date().toISOString();
const normalizeCapabilities = (values = []) => [...new Set(values.map(value => String(value || "").trim().toLowerCase()).filter(Boolean))].sort();

export function validateDelegatedValidationEvidence(evidence, commit, {protectedFiles = null, runtimeEnv = process.env} = {}) {
  if (!evidence || typeof evidence !== "object") throw new Error("delegated gate re-pin requires protected validation evidence");
  if (evidence.schemaVersion !== 1) throw new Error("delegated validation evidence has an unsupported schemaVersion");
  if (evidence.status !== "passed") throw new Error("delegated validation evidence is not marked passed");
  const evidenceCommit = String(evidence.commit || "");
  const expectedCommit = String(commit || "");
  const exactCommitBinding = evidenceCommit === expectedCommit && /^[0-9a-f]{40}$/i.test(evidenceCommit);
  let normalizedEvidence = evidence;
  if (!exactCommitBinding) {
    const mergeCommit = String(runtimeEnv.GITHUB_SHA || "");
    const eventPath = String(runtimeEnv.GITHUB_EVENT_PATH || "");
    let event = null;
    try {
      event = eventPath ? JSON.parse(fs.readFileSync(eventPath, "utf8")) : null;
    } catch {
      event = null;
    }
    const head = event?.pull_request?.head;
    const verifiedPullRequestBinding =
      runtimeEnv.GITHUB_ACTIONS === "true" &&
      runtimeEnv.GITHUB_EVENT_NAME === "pull_request" &&
      /^[0-9a-f]{40}$/i.test(evidenceCommit) &&
      /^[0-9a-f]{40}$/i.test(expectedCommit) &&
      mergeCommit === evidenceCommit &&
      String(head?.sha || "") === expectedCommit &&
      String(head?.ref || "") === String(runtimeEnv.GITHUB_HEAD_REF || "") &&
      String(head?.repo?.full_name || "") === String(runtimeEnv.GITHUB_REPOSITORY || "") &&
      String(event?.repository?.full_name || "") === String(runtimeEnv.GITHUB_REPOSITORY || "");
    if (!verifiedPullRequestBinding)
      throw new Error("delegated validation evidence commit does not match the committed protected baseline");
    normalizedEvidence = {
      ...evidence,
      commit: expectedCommit,
      checkoutCommit: expectedCommit,
      workflowContextCommit: evidenceCommit,
      commitBinding: "github-pull-request-head",
    };
  } else {
    normalizedEvidence = {...evidence, checkoutCommit: expectedCommit, commitBinding: "exact"};
  }
  if (!evidence.generatedAt || !Number.isFinite(Date.parse(evidence.generatedAt)))
    throw new Error("delegated validation evidence requires a valid generatedAt timestamp");
  if (!Array.isArray(evidence.suites) || !["critical", "all", "stress"].every(mode => evidence.suites.some(suite => {
    const row = typeof suite === "string" ? {mode: suite, status: "passed"} : suite;
    return row?.mode === mode && row?.status === "passed" && Number(row?.failed || 0) === 0;
  })))
    throw new Error("delegated gate re-pin requires passed critical, all, and stress protected validation suites");
  if (!evidence.protectedFiles || typeof evidence.protectedFiles !== "object")
    throw new Error("delegated validation evidence must bind protected file hashes");
  if (protectedFiles) {
    for (const [file, hash] of Object.entries(protectedFiles)) {
      if (evidence.protectedFiles[file] !== hash)
        throw new Error(`delegated validation evidence does not match protected file ${file}`);
    }
  }
  return normalizedEvidence;
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

function withLock(root, fn) {
  const lock = lockFile(root);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 15_000;
  while (true) {
    try { fs.mkdirSync(lock); break; }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("build delegation state lock timed out");
      sleep(20);
    }
  }
  try { return fn(); }
  finally { try { fs.rmSync(lock, { recursive: true, force: true }); } catch {} }
}

function validateState(raw) {
  if (!raw || typeof raw !== "object") throw new Error("build delegation state is malformed");
  if (raw.schemaVersion !== 1) throw new Error(`unsupported build delegation schema ${raw.schemaVersion}`);
  if (!raw.delegationId || raw.authorizedBy !== "user" || raw.authority !== "delegated-by-user")
    throw new Error("build delegation state lacks explicit user delegation provenance");
  if (!["active", "revoked", "expired"].includes(raw.status)) throw new Error("build delegation state has an invalid status");
  if (!Array.isArray(raw.approvals)) throw new Error("build delegation approvals must be an array");
  if (raw.capabilities !== undefined && !Array.isArray(raw.capabilities)) throw new Error("build delegation capabilities must be an array");
  if (raw.capabilities?.some(value => !BUILD_DELEGATION_CAPABILITIES.includes(String(value).toLowerCase())))
    throw new Error("build delegation contains an unknown capability");
  return raw;
}

function readRaw(root) {
  const file = stateFile(root);
  if (!fs.existsSync(file)) return null;
  return validateState(JSON.parse(fs.readFileSync(file, "utf8")));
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

export function authorizeMediaReviewTransmission({
  root = process.cwd(),
  actor = process.env.PRODUCTION_AGENT || "",
  authorizedBy = "user",
  reason,
  episodes = [],
  purposes = [],
  providers = [],
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("media-review transmission delegation must be recorded by the delegated agent");
  if (authorizedBy !== "user") throw new Error("media-review transmission delegation requires explicit user authorization");
  if (String(reason || "").trim().length < 20) throw new Error("media-review transmission reason must be substantive (>=20 chars)");
  const episodeScope = normalizeList(episodes).map(value => value.toUpperCase());
  const allowedPurposes = normalizeList(purposes);
  const allowedProviders = normalizeList(providers);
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

export function mediaReviewTransmissionAuthority(root = process.cwd(), {episode, purpose, provider} = {}) {
  const state = activeState(root);
  const authorization = state?.mediaReviewTransmission;
  if (!authorization?.enabled || authorization.delegationId !== state.delegationId || authorization.authority !== "delegated-by-user") return null;
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  const normalizedPurpose = String(purpose || "").trim().toLowerCase();
  const normalizedProvider = String(provider || "").trim().toLowerCase();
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
  reason,
  episode = null,
  expiresAt = null,
  completionArtifact = "build/project_close.json",
  capabilities = [],
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("activation must be performed by the delegated agent, never as user");
  if (authorizedBy !== "user") throw new Error("build delegation requires explicit user authorization");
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
      schemaVersion: 1,
      status: "active",
      authority: "delegated-by-user",
      authorizedBy,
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

// Update an already active user delegation without destroying its approval history.
// This is the durable handoff used when the user changes the Build-1 architecture
// authority (for example, from a prior Sol plan to Agent.Space Astra). It cannot
// mint approval, expand media egress, or bypass the separate gate capabilities.
export function updateBuildDelegation({
  root = process.cwd(),
  actor = process.env.PRODUCTION_AGENT || "",
  authorizedBy = "user",
  reason,
  authorityRole = undefined,
  episode = undefined,
  capabilities = [],
} = {}) {
  if (String(actor).toLowerCase() !== "agent") throw new Error("build delegation update must be performed by the delegated agent");
  if (authorizedBy !== "user") throw new Error("build delegation update requires explicit user authorization");
  if (String(reason || "").trim().length < 20) throw new Error("build delegation update reason must be substantive (>=20 characters)");
  const additions = normalizeCapabilities(capabilities);
  if (additions.some(value => !BUILD_DELEGATION_CAPABILITIES.includes(value))) throw new Error("build delegation update contains an unknown capability");
  return withLock(root, () => {
    const state = readRaw(root);
    if (!state || state.status !== "active") throw new Error("cannot update a non-active build delegation");
    const before = {authorityRole: state.authorityRole || null, episode: state.scope?.episode || null, capabilities: normalizeCapabilities(state.capabilities || [])};
    state.authorityRole = String(authorityRole ?? state.authorityRole ?? "").trim() || null;
    const nextEpisode = episode !== undefined ? (episode ? String(episode).toUpperCase() : null) : undefined;
    state.scope = {...(state.scope || {kind: "video-agent-development-build"}), ...(nextEpisode !== undefined ? {episode: nextEpisode} : {})};
    // A broadened takeover must also broaden the completion trigger; otherwise
    // auto-revocation would remain accidentally tied to the former canary episode.
    if (nextEpisode !== undefined) state.completion = {...(state.completion || {trigger: "project-close", artifact: "build/project_close.json"}), episode: nextEpisode};
    state.capabilities = normalizeCapabilities([...(state.capabilities || []), ...additions]);
    state.reason = String(reason).trim();
    state.authorityHistory = Array.isArray(state.authorityHistory) ? state.authorityHistory : [];
    state.authorityHistory.push({
      at: isoNow(),
      actor: "agent",
      authority: "delegated-by-user",
      authorizedBy: "user",
      delegationId: state.delegationId,
      reason: state.reason,
      before,
      after: {authorityRole: state.authorityRole, episode: state.scope.episode || null, capabilities: [...state.capabilities]},
    });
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
    const approvalKind = String(approval.approvalKind || "protected-drift-repin").trim().toLowerCase();
    if (!DELEGATED_GATE_APPROVAL_KINDS.includes(approvalKind)) throw new Error("delegated approval has an unsupported approvalKind");
    if (approvalEpisode && scopedEpisode && approvalEpisode !== scopedEpisode)
      throw new Error(`delegated approval is scoped to ${scopedEpisode}, not ${approvalEpisode}`);
    if (!approval.commit || !/^[0-9a-f]{40}$/i.test(approval.commit)) throw new Error("delegated approval requires a full commit hash");
    if (!Array.isArray(approval.affectedProtectedState)) throw new Error("delegated approval requires an affectedProtectedState array");
    if (approvalKind === "protected-drift-repin" && approval.affectedProtectedState.length === 0)
      throw new Error("delegated protected-drift approval must name changed protected state");
    if (approvalKind === "exact-head-rebind") {
      if (approval.affectedProtectedState.length !== 0) throw new Error("delegated exact-head rebind cannot claim protected drift");
      if (!/^[0-9a-f]{40}$/i.test(String(approval.reboundFromCommit || "")) || approval.reboundFromCommit === approval.commit)
        throw new Error("delegated exact-head rebind requires a distinct prior full commit hash");
    }
    const validationEvidence = validateDelegatedValidationEvidence(approval.validationEvidence, approval.commit);
    if (state.approvals.some(item => item.commit === approval.commit)) throw new Error(`delegated approval already recorded for commit ${approval.commit}`);
    const record = {
      approvalId: `approval-${crypto.randomUUID()}`,
      actor: "agent",
      authority: "delegated-by-user",
      delegationId: state.delegationId,
      episode: approvalEpisode || scopedEpisode || null,
      commit: approval.commit,
      approvalKind,
      ...(approvalKind === "exact-head-rebind" ? { reboundFromCommit: String(approval.reboundFromCommit).toLowerCase() } : {}),
      reason: String(approval.reason || state.reason).trim(),
      timestamp: approval.timestamp || isoNow(),
      affectedProtectedState: approval.affectedProtectedState,
      validationEvidence,
      grantedCapabilities: normalizeCapabilities(state.capabilities),
      recoveryCapabilities: normalizeCapabilities(state.capabilities)
        .filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY),
      sourceHash: sha({ commit: approval.commit, approvalKind, reboundFromCommit: approvalKind === "exact-head-rebind" ? String(approval.reboundFromCommit).toLowerCase() : null, affectedProtectedState: approval.affectedProtectedState, validationEvidence, grantedCapabilities: normalizeCapabilities(state.capabilities), recoveryCapabilities: normalizeCapabilities(state.capabilities).filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY) }),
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
