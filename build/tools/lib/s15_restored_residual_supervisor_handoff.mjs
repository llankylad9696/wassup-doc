import fs from "node:fs";
import path from "node:path";
import {assertInside} from "./files.mjs";

import {compileS15RestoredResidualContinuation} from "./s15_restored_residual_continuation.mjs";
import {validateExactS15Continuation} from "./s15_recovery_activation.mjs";
import {s15ExactProviderFreeContinuationEligibility} from "./autopilot_supervisor.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_EPISODE,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PATH,
  S15_RECOVERY_CONTINUATION_PURPOSE,
} from "./s15_recovery_continuation.mjs";

export const S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH = S15_RECOVERY_CONTINUATION_PATH;
export const S15_RESTORED_RESIDUAL_AUTOPILOT_REASON = "bounded S15 restored residual provider-free continuation";
export const S15_RESTORED_RESIDUAL_TYPED_FAILURE_MESSAGE = "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld";

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const zeroEgress = Object.freeze({providerCalls: 0, networkRequests: 0, transmissionOpened: false});

function inside(root, relativePath) {
  try {
    const target=assertInside(root,path.resolve(root,text(relativePath).replaceAll("\\", "/")));
    return target===path.resolve(root)?null:target;
  } catch { return null; }
}

function readJson(file) {
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
}

function productionRecoveryAuthority(authority) {
  if (!authority?.ok || !text(authority.commit)) return false;
  if (authority.pinnedBy === "user") return true;
  return authority.pinnedBy === "agent"
    && authority.authority === "delegated-by-user"
    && Boolean(authority.delegationId)
    && Array.isArray(authority.recoveryCapabilities)
    && authority.recoveryCapabilities.includes("production-recovery");
}

function authorityPostdatesFailure(authority, failure) {
  const pinnedAt = typeof authority?.pinnedAt === "number" ? authority.pinnedAt : Date.parse(authority?.pinnedAt || "");
  const failedAt = Date.parse(failure?.recordedAt || "");
  return Number.isFinite(pinnedAt) && Number.isFinite(failedAt) && pinnedAt > failedAt;
}

function exactBoundary({root, job, failure, snapshotPath}) {
  const state = job?.state || {};
  const quality = state.qualityGapRecovery || {};
  const snapshot = inside(root, snapshotPath);
  return Boolean(
    text(job?.jobId)
      && job?.episode === S15_RECOVERY_CONTINUATION_EPISODE
      && state.status === "failed-nonretryable"
      && state.lastProgressStage === "S14"
      && failure?.stage === "S15"
      && failure?.classification === "review-resourcing-exhausted"
      && failure?.message === S15_RESTORED_RESIDUAL_TYPED_FAILURE_MESSAGE
      && lower(failure?.batchHash) === S15_RECOVERY_CONTINUATION_BATCH
      && quality.aggregateBoundary === "REVIEW_RESOURCE_EXHAUSTED"
      && quality.typedRecovery?.status === "exhausted"
      && lower(quality.batchHash || failure?.batchHash) === S15_RECOVERY_CONTINUATION_BATCH
      && !state.terminalRecoveryProgress?.sourceDeficiencySuccessorCompiledAt
      && snapshot
      && fs.existsSync(snapshot)
      && fs.statSync(snapshot).isFile()
  );
}

function canonicalState({root, job, authority, validateContinuation, providerFreeEligibility}) {
  const file = inside(root, S15_RECOVERY_CONTINUATION_PATH);
  if (!file || !fs.existsSync(file)) return {exists: false, current: false};
  if (!fs.statSync(file).isFile()) {
    return {
      exists: true,
      current: false,
      conflict: true,
      manifestPath: S15_RECOVERY_CONTINUATION_PATH,
      reason: "canonical exact continuation path is not a file",
    };
  }
  try {
    const manifest = readJson(file);
    const identityMatches = manifest?.schemaVersion === 1
      && manifest.kind === "s15-exact-recovery-continuation"
      && ["prepared", "activated"].includes(manifest.status)
      && manifest.episode === S15_RECOVERY_CONTINUATION_EPISODE
      && manifest.stage === "S15"
      && manifest.purpose === S15_RECOVERY_CONTINUATION_PURPOSE
      && lower(manifest.batchHash) === S15_RECOVERY_CONTINUATION_BATCH
      && manifest.recoveryId === S15_RECOVERY_CONTINUATION_ID
      && lower(manifest.frontierDigest) === S15_RECOVERY_CONTINUATION_FRONTIER;
    if (!identityMatches) {
      return {
        exists: true,
        current: false,
        conflict: true,
        manifestPath: S15_RECOVERY_CONTINUATION_PATH,
        manifest,
        reason: "canonical continuation contains a foreign recovery identity",
      };
    }
    const checked = validateContinuation({
      root,
      job,
      authority,
      manifestPath: S15_RECOVERY_CONTINUATION_PATH,
      transmissionEligible: false,
    });
    const providerFree = checked?.eligible
      ? providerFreeEligibility({root, manifest, checked, job})
      : {eligible: false, reason: checked?.reason};
    if (checked?.eligible && providerFree?.eligible) {
      return {
        exists: true,
        current: true,
        conflict: false,
        manifestPath: S15_RECOVERY_CONTINUATION_PATH,
        manifest,
        checked,
        providerFree,
      };
    }
    return {
      exists: true,
      current: false,
      conflict: true,
      manifestPath: S15_RECOVERY_CONTINUATION_PATH,
      manifest,
      reason: providerFree?.reason || checked?.reason || "canonical exact continuation failed provider-free validation",
    };
  } catch (error) {
    return {
      exists: true,
      current: false,
      conflict: true,
      manifestPath: S15_RECOVERY_CONTINUATION_PATH,
      reason: `canonical exact continuation is malformed: ${error.message}`,
    };
  }
}

export function s15RestoredResidualSupervisorHandoffEligibility({
  root = process.cwd(),
  job,
  failure = job?.state?.failure || job?.failure,
  authority = null,
  snapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json",
  validateContinuation = validateExactS15Continuation,
  providerFreeEligibility = s15ExactProviderFreeContinuationEligibility,
} = {}) {
  if (!exactBoundary({root, job, failure, snapshotPath})) {
    return {applicable: false, ready: false, blocked: false, status: "restored-residual-handoff-not-applicable", ...zeroEgress};
  }
  if (!productionRecoveryAuthority(authority) || !authorityPostdatesFailure(authority, failure)) {
    return {
      applicable: true,
      ready: false,
      blocked: false,
      status: "restored-residual-authority-unavailable",
      reason: "provider-free restored-residual compilation requires a newer committed production-recovery authority",
      ...zeroEgress,
    };
  }
  const canonical = canonicalState({root, job, authority, validateContinuation, providerFreeEligibility});
  if (canonical.conflict) {
    return {
      applicable: true,
      ready: false,
      blocked: true,
      status: "restored-residual-canonical-manifest-conflict",
      reason: canonical.reason,
      canonical,
      ...zeroEgress,
    };
  }
  if (canonical.current) {
    return {
      applicable: true,
      ready: false,
      blocked: false,
      canonicalPresent: true,
      status: "restored-residual-canonical-continuation-present",
      canonical,
      ...zeroEgress,
    };
  }
  return {
    applicable: true,
    ready: true,
    blocked: false,
    status: "restored-residual-provider-free-handoff-ready",
    reason: S15_RESTORED_RESIDUAL_AUTOPILOT_REASON,
    ...zeroEgress,
  };
}

export function compileS15RestoredResidualSupervisorHandoff(options = {}) {
  const requestedPath = text(options?.manifestPath || S15_RECOVERY_CONTINUATION_PATH).replaceAll("\\", "/");
  if (requestedPath !== S15_RECOVERY_CONTINUATION_PATH) {
    throw new Error(`restored residual supervisor handoff requires canonical manifest path: ${S15_RECOVERY_CONTINUATION_PATH}`);
  }
  return compileS15RestoredResidualContinuation({...options, manifestPath: S15_RECOVERY_CONTINUATION_PATH});
}

export function prepareS15RestoredResidualSupervisorHandoff({
  root = process.cwd(),
  supervisor,
  authorityResolver,
  dryRun = false,
  episode = null,
  jobId = null,
  tokenFactory,
  now,
  compileContinuation = compileS15RestoredResidualSupervisorHandoff,
  validateContinuation = validateExactS15Continuation,
  providerFreeEligibility = s15ExactProviderFreeContinuationEligibility,
} = {}) {
  let boundary;
  try { boundary = supervisor?.inspectBoundary?.({episode, jobId}) || null; }
  catch (error) { return {ok: true, applicable: false, prepared: false, status: "restored-residual-boundary-unavailable", reason: error.message, ...zeroEgress}; }
  const job = boundary?.job;
  if (!job) return {ok: true, applicable: false, prepared: false, status: "restored-residual-no-active-job", ...zeroEgress};
  const preliminary = s15RestoredResidualSupervisorHandoffEligibility({root, job, authority: null, validateContinuation, providerFreeEligibility});
  if (!preliminary.applicable) return {ok: true, prepared: false, ...preliminary};
  let authority;
  try { authority = authorityResolver?.(root, {gitHead: supervisor?.gitHead}) || null; }
  catch (error) { return {ok: true, applicable: true, prepared: false, status: "restored-residual-authority-unavailable", reason: error.message, ...zeroEgress}; }
  const eligibility = s15RestoredResidualSupervisorHandoffEligibility({root, job, authority, validateContinuation, providerFreeEligibility});
  if (eligibility.canonicalPresent || !eligibility.ready) return {ok: !eligibility.blocked, prepared: false, ...eligibility};
  if (dryRun) return {ok: true, applicable: true, prepared: false, wouldPrepare: true, status: "restored-residual-provider-free-handoff-planned", ...zeroEgress};
  try {
    const compileOptions = {root, jobId: job.jobId};
    if (typeof tokenFactory === "function") compileOptions.tokenFactory = tokenFactory;
    if (typeof now === "function") compileOptions.now = now;
    const result = compileContinuation(compileOptions);
    if (!result?.eligible) {
      const external = result?.status === "restored-residual-external-review-pending";
      return {
        ok: external,
        applicable: true,
        prepared: false,
        blocked: !external,
        requiresExternalReview: external,
        status: result?.status || "restored-residual-provider-free-handoff-failed",
        reason: result?.reason || null,
        result,
        ...zeroEgress,
      };
    }
    if (result.providerCalls !== 0 || result.networkRequests !== 0 || result.transmissionOpened !== false) {
      return {ok: false, applicable: true, prepared: false, blocked: true, status: "restored-residual-zero-egress-violation", result, ...zeroEgress};
    }
    const providerFree = providerFreeEligibility({root, manifest: result.manifest, job});
    if (!providerFree?.eligible) {
      return {ok: false, applicable: true, prepared: false, blocked: true, status: "restored-residual-provider-free-proof-failed", reason: providerFree?.reason, result, ...zeroEgress};
    }
    return {ok: true, applicable: true, prepared: true, blocked: false, status: result.status, result, providerFree, ...zeroEgress};
  } catch (error) {
    return {ok: false, applicable: true, prepared: false, blocked: true, status: "restored-residual-provider-free-handoff-failed", reason: error.message, ...zeroEgress};
  }
}
