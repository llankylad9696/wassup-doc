import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyCensusFresh } from "./census_integrity.mjs";
import { candidateBatchSemanticBinding, computeBatchHash } from "./batch_hash.mjs";
import { readJson } from "./files.mjs";
import { validateCurrentInputBinding } from "./episode_intake.mjs";
import { hashPath, indexedTerminalEvent } from "./stage_journal.mjs";
import { resolveActiveTargetedSourceReviewOperation } from "./targeted_source_replenishment_recovery.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {inspectMediaPreflightFreshness} from "./media_preflight_freshness.mjs";

export const RecoveryState = Object.freeze({
  NOT_STARTED: "NOT_STARTED",
  RUNNING: "RUNNING",
  COMPLETED_VALID: "COMPLETED_VALID",
  COMPLETED_STALE: "COMPLETED_STALE",
  FAILED_RETRYABLE: "FAILED_RETRYABLE",
  FAILED_NONRETRYABLE: "FAILED_NONRETRYABLE",
  AWAITING_REVIEW: "AWAITING_REVIEW",
});
export const ResumeAction = Object.freeze({
  RUN: "RUN",
  SKIP: "SKIP",
  STOP: "STOP",
});
export function phasePosition(map, stepId) {
  const phases = Array.isArray(map?.phases) ? map.phases : [];
  const phaseIndex = phases.findIndex(phase => Array.isArray(phase?.steps) && phase.steps.includes(stepId));
  if (phaseIndex < 0) return null;
  const phase = phases[phaseIndex], stepIndex = phase.steps.indexOf(stepId), stage = (map.stages || []).find(row => row.id === stepId),
    nextStepId = /^S\d{2}$/.test(String(stage?.next || "")) ? stage.next : null,
    nextPhaseId = nextStepId ? phases.find(phaseRow => phaseRow.steps?.includes(nextStepId))?.id || null : null;
  return {id: phase.id, name: phase.name, index: phaseIndex, stepIndex, stepCount: phase.steps.length, stepId, nextStepId, nextPhaseId: nextPhaseId !== phase.id ? nextPhaseId : null};
}
function annotatePhaseRows(map, rows) {
  return (rows || []).map(row => {
    const phase = phasePosition(map, row?.id);
    return phase ? {...row, phase} : row;
  });
}
const sha = (file) => hashPath(file);
const json = readJson;
const normal = (value) => String(value || "").replaceAll("\\", "/");
const failureFingerprint = (failure) => crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
const terminalRecoveryFailure = (state) => {
  const recovery = state?.terminalRecovery;
  if (!recovery?.stage || !recovery?.failureFingerprint || !recovery?.failureRecordedAt || !Array.isArray(state?.failureHistory)) return null;
  return [...state.failureHistory].reverse().find(entry =>
    entry?.stage === recovery.stage &&
    entry?.recordedAt === recovery.failureRecordedAt &&
    (failureFingerprint(entry) === recovery.failureFingerprint || (() => {
      // The supervisor appends preservation metadata after recording the immutable failure
      // fingerprint. Remove only that known envelope field; arbitrary history reshaping remains
      // ineligible and therefore fail-closed.
      if (!Object.prototype.hasOwnProperty.call(entry, "preservedAt")) return false;
      const {preservedAt: _preservedAt, ...historicalFailure} = entry;
      return failureFingerprint(historicalFailure) === recovery.failureFingerprint;
    })())
  ) || null;
};
// One legacy S15 receipt was written after its workflow order hit the claim ceiling.
// Its fingerprint intentionally points at the preserved current-batch typed review
// failure, while its recordedAt/engine fields point at the later workflow wrapper. Keep
// this compatibility projection narrow and read-only: every runtime identity must agree,
// the failed order must be at its attempt ceiling, and the receipt fingerprint must match
// the exact preserved typed row. Any mismatch falls back to the ordinary resolver.
const workflowClaimCompatibilityFailure = ({root, dir, job, state}) => {
  const receipt = state?.terminalRecovery || {}, compatibility = receipt.workflowClaimFailureCompatibility || {};
  if (state?.status !== "claimed" || state?.lastProgressStage !== "S14" ||
      receipt.stage !== "S15" || receipt.reason !== "bounded S15 targeted source review continuation" ||
      compatibility.kind !== "legacy-s15-workflow-claim-ceiling" ||
      state?.deferredWorker?.status !== "deferred-transmission-authorization" ||
      state?.qualityGapRecovery?.typedRecovery?.status !== "frontier-materialized" ||
      !/^[a-f0-9]{64}$/i.test(String(compatibility.batchHash || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(receipt.failureFingerprint || "")) ||
      !compatibility.orderId || !compatibility.recoveryToken) return null;
  try {
    const orderFile = path.join(dir, "work_orders.json");
    const store = json(orderFile), order = store?.orders?.[compatibility.orderId];
    const maxAttempts = Math.max(1, Number(order?.attemptPolicy?.maxAttempts || 1));
    if (!order || order.episode !== job?.episode || order.stage !== "S15" ||
        order.type !== "RUN_STAGE_WORKFLOW" || order.status !== "failed" ||
        order.inputs?.packageScript !== "media:review:llm" ||
        order.inputs?.stepId !== "draft-independent-media-review" ||
        order.inputs?.recoveryToken !== compatibility.recoveryToken ||
        Number(order.attempts || 0) < maxAttempts ||
        order.failure?.classification !== "attempt-exhausted" ||
        order.failure?.message !== `work order ${compatibility.orderId} attempt ceiling reached`) return null;
    const batchHash = String(compatibility.batchHash);
    const preserved = [...(state.failureHistory || [])].reverse().find(entry =>
      entry?.stage === "S15" && entry?.classification === "review-resourcing-exhausted" &&
      entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
      entry?.batchHash === batchHash && Object.prototype.hasOwnProperty.call(entry, "preservedAt") &&
      failureFingerprint(entry) === receipt.failureFingerprint
    );
    return preserved || null;
  } catch { return null; }
};
const evidenceFor = (stage, episode) =>
  (stage.evidence || []).map((x) => normal(x).replaceAll("EP###", episode));
const namesFor = (stage) => [stage.stageRunnerName, stage.name].filter(Boolean);
// A stage may have a deliberately route-scoped journal identity.  Prefer that
// explicit set when present, while retaining the historical runner/name aliases
// for every stage that has not opted into collision-safe routing.
const journalNames = (stage) =>
  Array.isArray(stage.journalNames) && stage.journalNames.length
    ? stage.journalNames.filter(Boolean)
    : namesFor(stage);
const journalEventEligible=(stage,event)=>{
  const excluded=Array.isArray(stage.journalExcludeArgs)?stage.journalExcludeArgs.filter(Boolean):[];
  if(!excluded.length)return true;
  const command=Array.isArray(event?.command)?event.command.map(String):[];
  return !excluded.some(value=>command.includes(String(value)));
};
const S15_EXACT_CONTINUATION_REASON = "bounded S15 exact recovery continuation";
const validDigest = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const normalizedIdentityPath = value => normal(value).replace(/^\.\//, "");
// Exact continuation state is an identity-bound recovery contract, not merely a stage marker.
// The resolver does not activate or mutate that contract, but it must refuse to project a
// terminal S15 boundary when the durable receipt, successor DAG, and manifest describe
// different token/hash generations. Otherwise a stale terminal receipt could hide the live
// recovery generation (or a later journal row could make the cursor look runnable again).
const exactS15ContinuationIdentity = ({root, state, failure}) => {
  const receipt = state?.terminalRecovery;
  if (receipt?.reason !== S15_EXACT_CONTINUATION_REASON || receipt?.stage !== "S15") return {checked: false, ok: true};
  const successor = failure?.successorDAG && typeof failure.successorDAG === "object"
    ? failure.successorDAG
    : state?.successorDAG && typeof state.successorDAG === "object" ? state.successorDAG : null;
  const manifestPath = receipt.manifestPath || successor?.manifest;
  const drift = reason => ({checked: true, ok: false, reason: `exact S15 continuation identity drift: ${reason}`});
  if (!manifestPath) return drift("manifest path is missing");
  try {
    const base = path.resolve(root), target = path.resolve(root, String(manifestPath));
    if (target !== base && !target.startsWith(`${base}${path.sep}`)) return drift("manifest path escapes repository");
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return drift("manifest is missing");
    const manifest = json(target), actualSha = hashPath(target);
    const compare = (owner, field, expected, actual) => {
      if (expected === undefined || expected === null || String(expected) === "") return drift(`${owner}.${field} is missing`);
      if (String(expected) !== String(actual ?? "")) return drift(`${owner}.${field} does not match manifest`);
      return null;
    };
    const receiptPath = normalizedIdentityPath(receipt.manifestPath || manifestPath);
    const manifestRelative = normalizedIdentityPath(path.relative(root, target));
    if (receiptPath !== manifestRelative) return drift("terminalRecovery.manifestPath does not match manifest");
    for (const field of ["recoveryId", "recoveryToken", "frontierDigest", "batchHash"]) {
      const mismatch = compare("terminalRecovery", field, receipt[field], manifest[field]);
      if (mismatch) return mismatch;
    }
    const receiptHash = compare("terminalRecovery", "manifestSha256", receipt.manifestSha256, actualSha);
    if (receiptHash) return receiptHash;
    if (successor) {
      if (normalizedIdentityPath(successor.manifest || manifestPath) !== manifestRelative) return drift("successorDAG.manifest does not match manifest");
      const successorHash = compare("successorDAG", "manifestSha256", successor.manifestSha256, actualSha);
      if (successorHash) return successorHash;
      for (const field of ["recoveryId", "recoveryToken", "frontierDigest", "batchHash"]) {
        const mismatch = compare("successorDAG", field, successor[field], manifest[field]);
        if (mismatch) return mismatch;
      }
    }
    // Keep malformed identity values fail-closed even if a coincidentally matching manifest
    // happens to exist. Tokens are intentionally less restrictive than the continuation
    // validator's lexical policy here; this is only a projection guard.
    if (!validDigest(receipt.frontierDigest) || !validDigest(receipt.batchHash) || !validDigest(actualSha)) return drift("digest is malformed");
    return {checked: true, ok: true, manifestSha256: actualSha, recoveryId: manifest.recoveryId, recoveryToken: manifest.recoveryToken, frontierDigest: manifest.frontierDigest, batchHash: manifest.batchHash};
  } catch (error) {
    return drift(error.message || "manifest is unreadable");
  }
};
// The active supervisor job is authoritative for the current terminal state, while the stage
// journal remains the source of historical producer events.  A supervisor-owned stage can fail
// after its child workflow has written only a substage event; in that case the old stage-runner
// alias is not a current projection of job.json.  Derive a non-mutating projection event from the
// unique active job so the cursor cannot rewind to an older retryable failure.  Never copy the
// historical failure object into the journal or cursor: only the minimum state needed to classify
// the current recovery frontier is projected.
const authoritativeJobFailureEvent = (root, episode, stage) => {
  const jobsRoot = path.join(root, "production", "jobs");
  if (!fs.existsSync(jobsRoot)) return null;
  const matches = fs.readdirSync(jobsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(jobsRoot, entry.name))
    .map(dir => {
      try {
        const job = json(path.join(dir, "job.json")), state = job.state || {};
        const stateFailure = state.failure && typeof state.failure === "object" ? state.failure : null;
        const recoveryFailure = terminalRecoveryFailure(state);
        const workflowClaimCompatibilityFailureValue = workflowClaimCompatibilityFailure({root, dir, job, state});
        const activeReviewOperation = state.lastProgressStage === "S15" &&
          state.terminalRecovery?.stage === "S15" &&
          state.qualityGapRecovery?.typedRecovery?.status === "frontier-materialized"
          ? resolveActiveTargetedSourceReviewOperation({root, episode})
          : null;
        const activeReviewFailure = activeReviewOperation
          ? [...(state.failureHistory || [])].reverse().find(entry =>
            entry?.stage === "S15" &&
            entry?.classification === "review-resourcing-exhausted" &&
            entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld" &&
            entry?.batchHash === activeReviewOperation.batchHash
          ) || null
          : null;
        // A bounded terminal-recovery route may clear the transient failure while it is making
        // deterministic progress. Prefer the exact fingerprinted history entry over the stale
        // intake envelope, and otherwise keep the normal state.failure-first legacy fallback.
        const failure = stateFailure || activeReviewFailure || recoveryFailure || workflowClaimCompatibilityFailureValue || job.failure;
        const exactIdentity = exactS15ContinuationIdentity({root, state, failure});
        return { dir, job, failure, recoveryFailure, activeReviewFailure, exactIdentity, workflowClaimCompatibilityFailure: workflowClaimCompatibilityFailureValue };
      }
      catch { return null; }
    })
    .filter(item => {
      if (item?.job?.episode !== episode) return false;
      if (item.failure?.stage === stage.id) return true;
      // Targeted source-refresh completion advances the deterministic S14 boundary while
      // retaining the fingerprinted S15 failure as its recovery anchor.  Do not discard that
      // valid mixed-stage projection merely because the historical failure belongs to S15.
      const state = item.job?.state || {}, targeted = state.qualityGapRecovery?.targetedSourceRefresh || {};
      return stage.id === "S14" &&
        (state.status === "claimed" || state.status === "repair-required") &&
        state.lastProgressStage === "S14" &&
        state.terminalRecovery?.stage === "S15" &&
        state.terminalRecovery?.reason === "bounded S15 targeted source-refresh artifact follow-up" &&
        targeted.status === "completed" &&
        /^[a-f0-9]{64}$/i.test(String(targeted.resultingBatchHash || "")) &&
        Array.isArray(targeted.freshNames) && targeted.freshNames.length > 0 &&
        Number(targeted.freshCandidateCount) >= targeted.freshNames.length &&
        Number.isFinite(Date.parse(targeted.completedAt || "")) &&
        !state.terminalRecoveryProgress?.failedStage;
    });
  if (matches.length !== 1) return null;
  const { dir, job, failure, recoveryFailure, activeReviewFailure, exactIdentity, workflowClaimCompatibilityFailure: workflowClaimCompatibilityFailureValue } = matches[0], status = String(job.state?.status || ""),
    terminalRecoveryProjection = (status === "claimed" || status === "repair-required") &&
      job.state?.terminalRecovery?.stage === stage.id &&
      Boolean(job.state?.terminalRecovery?.authorityCommit) &&
      Number.isFinite(Date.parse(job.state?.terminalRecovery?.attemptedAt || ""));
  const targeted = job.state?.qualityGapRecovery?.targetedSourceRefresh || {};
  const targetedSourceRefreshProgress = stage.id === "S14" &&
    (status === "claimed" || status === "repair-required") &&
    job.state?.lastProgressStage === "S14" &&
    ["S14", "S15"].includes(String(job.state?.terminalRecovery?.stage || "")) &&
    job.state?.terminalRecovery?.reason === "bounded S15 targeted source-refresh artifact follow-up" &&
    targeted.status === "completed" &&
    /^[a-f0-9]{64}$/i.test(String(targeted.resultingBatchHash || "")) &&
    Array.isArray(targeted.freshNames) && targeted.freshNames.length > 0 &&
    Number(targeted.freshCandidateCount) >= targeted.freshNames.length &&
    Number.isFinite(Date.parse(targeted.completedAt || "")) &&
    !job.state?.terminalRecoveryProgress?.failedStage;
  if (status !== "failed-nonretryable" && status !== "failed-retryable" && !terminalRecoveryProjection && !targetedSourceRefreshProgress) return null;
  const updatedAt = targetedSourceRefreshProgress
    ? (job.state?.updatedAt || job.state?.heartbeatAt || targeted.completedAt)
    : workflowClaimCompatibilityFailureValue
      ? (job.state?.terminalRecovery?.attemptedAt || workflowClaimCompatibilityFailureValue.recordedAt)
    : (failure.recordedAt || job.state?.updatedAt || job.state?.heartbeatAt);
  if (!Number.isFinite(Date.parse(updatedAt || ""))) return null;
  if (targetedSourceRefreshProgress) {
    return {
      stage: stage.stageRunnerName || stage.name,
      event: "completed",
      status: "completed",
      episode,
      updatedAt,
      projectionSource: "active-supervisor-targeted-source-refresh-progress",
      jobId: job.jobId || path.basename(dir),
      lastProgressStage: "S14",
      targetedSourceRefreshBatchHash: targeted.resultingBatchHash,
      targetedSourceRefreshCompletedAt: targeted.completedAt,
      terminalRecoveryStage: "S14",
      terminalRecoveryReason: "bounded S15 targeted source-refresh artifact follow-up",
    };
  }
  // Timestamp-independent precedence is reserved for the exact S15 continuation contract.
  // Ordinary failed S15 job projections remain derived diagnostics and may still be superseded
  // by a later hash-bound aggregate completion under the legacy resolver rules.
  const s15TerminalProjection = stage.id === "S15" && status === "failed-nonretryable" && failure?.stage === "S15" && exactIdentity?.checked === true;
  const identityDrift = exactIdentity?.checked && exactIdentity.ok === false;
  return {
    stage: stage.stageRunnerName || stage.name,
    event: "failed",
    status: "failed",
    episode,
    updatedAt,
    nonretryable: status === "failed-nonretryable" || terminalRecoveryProjection || identityDrift,
    error: identityDrift ? exactIdentity.reason : failure.message || failure.classification || "authoritative supervisor job failure",
    projectionSource: identityDrift
      ? "active-supervisor-terminal-recovery-identity-drift"
      : activeReviewFailure
      ? "active-supervisor-targeted-review-frontier"
      : workflowClaimCompatibilityFailureValue
        ? "active-supervisor-workflow-claim-compatibility"
      : recoveryFailure ? "active-supervisor-terminal-recovery-history" : "active-supervisor-job",
    jobId: job.jobId || path.basename(dir),
    lastProgressStage: job.state?.lastProgressStage || null,
    terminalRecoveryStage: job.state?.terminalRecovery?.stage || null,
    terminalRecoveryReason: job.state?.terminalRecovery?.reason || null,
    projectionAuthority: s15TerminalProjection ? "active-supervisor-terminal-s15" : null,
    exactContinuationIdentity: exactIdentity?.checked ? {ok: exactIdentity.ok, reason: exactIdentity.reason || null} : null,
  };
};
const eventFor = (stage, journal, episode, jobEvent = null) => {
  const names=journalNames(stage), indexed=names.map(name=>indexedTerminalEvent(journal,episode,name)).filter(event=>event&&journalEventEligible(stage,event));
  // A terminal S15 supervisor projection is an authority boundary, not another timestamped
  // producer event. Child/aggregate journal rows can be emitted after the supervisor records
  // the terminal decision; sorting those rows by updatedAt would incorrectly rewind recovery.
  if (jobEvent?.projectionAuthority === "active-supervisor-terminal-s15") return jobEvent;
  return [...(journal.history || []).filter((x) => x.episode === episode && names.includes(x.stage)&&journalEventEligible(stage,x)),...indexed, ...(jobEvent ? [jobEvent] : [])]
    .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
    .at(-1) || null;
};

function censusValidator(root, episode, evidence) {
  const file = path.join(root, evidence[0]);
  if (!fs.existsSync(file))
    return { ok: false, reason: "media census is missing" };
  try {
    const doc = json(file);
    if (
      String(doc.episode).toUpperCase() !== episode ||
      !Array.isArray(doc.allocations) ||
      doc.allocations.some((x) => x.status !== "ready")
    )
      return {
        ok: false,
        reason: "media census is not a ready gap-free current episode",
      };
    const errors = verifyCensusFresh(root, doc);
    if (errors.length)
      return {
        ok: false,
        reason: `canonical census validation failed: ${errors.join("; ")}`,
      };
    return {
      ok: true,
      reason: "canonical schema-v3 census and selected-media bindings validate",
    };
  } catch (error) {
    return { ok: false, reason: `media census unreadable: ${error.message}` };
  }
}
function aggregateBridgeValidator(root, episode, evidence) {
  if (!evidence.every((x) => fs.existsSync(path.join(root, x))))
    return { ok: false, reason: "aggregate bridge artifacts are incomplete" };
  try {
    const [final, lock, compiled, , , input, data] = [
      json(path.join(root, evidence[0])),
      json(path.join(root, evidence[1])),
      json(path.join(root, evidence[2])),
      null,
      null,
      json(path.join(root, evidence[4])),
      fs.readFileSync(path.join(root, evidence[5]), "utf8"),
    ];
    if (
      [final, lock, compiled, input].some(
        (x) => String(x.episode).toUpperCase() !== episode,
      ) ||
      lock.finalSha256 !== sha(path.join(root, evidence[0])) ||
      compiled.finalSha256 !== sha(path.join(root, evidence[0])) ||
      !input.sources ||
      !data.includes("LOCKED_MEDIA_PATHS")
    )
      return {
        ok: false,
        reason: "aggregate bridge bindings are stale or incomplete",
      };
    return {
      ok: true,
      reason:
        "aggregate lock compile geometry render-input serializer verification and timestamp proof validate",
    };
  } catch (error) {
    return {
      ok: false,
      reason: `aggregate bridge validation failed: ${error.message}`,
    };
  }
}

const validMode = value => ["claude-only", "codex-only", "claude+codex"].includes(value);
const validHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const sameFile = (left, right) => {
  try { return fs.realpathSync.native(left) === fs.realpathSync.native(right); }
  catch { return false; }
};

function productionModeStartupValidator(root, episode, evidence) {
  const modeFile = path.join(root, evidence[0]), policyFile = path.join(root, evidence[1]);
  try {
    const mode = json(modeFile), policy = json(policyFile);
    if (String(mode.episode).toUpperCase() !== episode || !validMode(mode.mode) || policy.productionMode !== mode.mode)
      return { ok: false, reason: "production mode is not bound to the requested episode and configured mode" };
    return { ok: true, reason: "canonical production-mode artifact and configured supervisor mode validate" };
  } catch (error) { return { ok: false, reason: `production mode validation failed: ${error.message}` }; }
}

function preflightStartupValidator(root, episode, evidence, legacy = false) {
  const modeFile = path.join(root, evidence[0]), resultFile = path.join(root, evidence[1]), passFile = path.join(root, evidence[2]);
  try {
    const mode = json(modeFile), result = json(resultFile), pass = json(passFile), modeTime = Date.parse(mode.declaredAt), resultTime = Date.parse(result.checkedAt), passTime = Date.parse(pass.passedAt);
    if (String(mode.episode).toUpperCase() !== episode || !validMode(mode.mode) || result.status !== "PASS" || !Array.isArray(result.failedChecks) || result.failedChecks.length || !Number.isFinite(modeTime) || !Number.isFinite(resultTime) || !Number.isFinite(passTime) || resultTime < modeTime || passTime < resultTime)
      return { ok: false, reason: "preflight pass is failed, stale, or not bound to the current mode" };
    if (!legacy && (result.schemaVersion !== 2 || String(result.episode).toUpperCase() !== episode || result.productionMode !== mode.mode || pass.schemaVersion !== 2 || String(pass.episode).toUpperCase() !== episode || pass.productionMode !== mode.mode || pass.preflightResultSha256 !== sha(resultFile) || pass.productionModeSha256 !== sha(modeFile)))
      return { ok: false, reason: "preflight hashes or episode/mode bindings are stale or tampered" };
    return { ok: true, reason: legacy ? "canonical preflight PASS and mode chronology validate legacy record" : "hash-bound canonical preflight PASS validates" };
  } catch (error) { return { ok: false, reason: `preflight validation failed: ${error.message}` }; }
}

function intakeStartupValidator(root, episode, evidence) {
  const intakeFile = path.join(root, evidence[0]), bindingFile = path.join(root, evidence[1]);
  try {
    const intake = json(intakeFile), binding = validateCurrentInputBinding(json(bindingFile));
    if (String(intake.episode).toUpperCase() !== episode || intake.schemaVersion !== 2 || !intake.supervisor?.jobId || intake.supervisor.binding !== "build/intake/current_input_binding.json" || binding.episode !== episode || binding.jobId !== intake.supervisor.jobId || binding.audio.sha256 !== intake.inputs?.audio?.sha256 || binding.script.sha256 !== intake.inputs?.script?.sha256 || (intake.inputs?.structure?.sha256||null)!==(binding.structure?.sha256||null))
      return { ok: false, reason: "intake episode, supervisor job, or input binding mismatch" };
    const jobDirectory = jobDirectoryForEpisode(root, episode, binding.jobId), job = json(path.join(jobDirectory, "job.json")), audioSource = path.join(jobDirectory, job.inputs?.audio || ""), scriptSource = path.join(jobDirectory, job.inputs?.script || ""), reservationFile = path.join(root, binding.reservation), reservation = json(reservationFile);
    if (job.episode !== episode || job.inputs?.audio !== binding.audio.source || job.inputs?.script !== binding.script.source || reservation.episode !== episode || reservation.jobId !== binding.jobId || !fs.existsSync(audioSource) || !fs.existsSync(scriptSource) || sha(audioSource) !== binding.audio.sha256 || sha(scriptSource) !== binding.script.sha256 || !sameFile(intake.inputs.audio.originalPath, audioSource) || !sameFile(intake.inputs.script.originalPath, scriptSource) || sha(path.join(root, binding.audio.path)) !== binding.audio.sha256 || sha(path.join(root, binding.script.path)) !== binding.script.sha256)
      return { ok: false, reason: "intake source, reservation, job, or destination binding is stale or foreign" };
    return { ok: true, reason: "episode intake, supervisor job/input, reservation, and canonical destinations validate" };
  } catch (error) { return { ok: false, reason: `intake validation failed: ${error.message}` }; }
}
function mediaProviderPreflightValidator(root, episode) {
  try {
    const freshness = inspectMediaPreflightFreshness({root, episode});
    return freshness.ok
      ? {ok: true, reason: "S08 provider stamp, episode, provider configuration, live coverage, and TTL validate", fingerprint: freshness.fingerprint}
      : {ok: false, causeCode: "provider-preflight-refresh", reason: `S08 provider preflight is stale: ${freshness.failures.join(", ")}`, failures: freshness.failures, fingerprint: freshness.fingerprint, expiryWindow: {at: freshness.stamp?.at || null, expiresAt: freshness.stamp?.expiresAt || null}};
  } catch (error) {
    return {ok: false, reason: `S08 provider preflight could not be validated: ${error.message}`};
  }
}
function mediaReviewValidator(root, episode, evidence) {
  try {
    const selectionsFile = path.join(root, evidence[0] || "assets/history/_review/selections.json");
    const attestationFile = path.join(root, evidence[1] || "assets/history/_review/review_attestation.json");
    const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    if (![selectionsFile, attestationFile, candidatesFile].every(fs.existsSync)) return { ok: false, reason: "media review completion evidence is missing" };
    const selections = json(selectionsFile), attestation = json(attestationFile), candidates = json(candidatesFile);
    const expectedCompletion = Object.values(candidates.items || {}).some(record => record?.outcome === "documented-miss") ? "COMPLETE_WITH_TERMINAL_MISSES" : "COMPLETE";
    if (selections.assignmentState?.status !== "COMPLETE" || Object.keys(selections.assignmentState?.provisionalSelections || {}).length || selections.assignmentState?.candidateBatchHash !== candidates.batchHash)
      return { ok: false, reason: "media review assignment remains incomplete or provisional" };
    if (attestation.schemaVersion !== 2 || attestation.batchHash !== candidates.batchHash || attestation.selectionFileSha256 !== sha(selectionsFile) || attestation.candidateFileSha256 !== sha(candidatesFile) || attestation.completionState !== expectedCompletion)
      return { ok: false, reason: "media review attestation is stale, partial, or mismatched" };
    return { ok: true, reason: "complete hash-bound independent media review validates" };
  } catch (error) { return { ok: false, reason: `media review validation failed: ${error.message}` }; }
}
function mediaShortlistValidator(root, episode, evidence) {
  try {
    const shortlistFile = path.join(root, evidence[0] || "assets/history/_review/shortlist.json"),
      candidatesFile = path.join(root, "assets/history/_review/candidates.json");
    if (![shortlistFile, candidatesFile].every(fs.existsSync)) return {ok: false, reason: "candidate shortlist or S12 batch is missing"};
    const shortlist = json(shortlistFile), sheet = json(candidatesFile), identity = candidateBatchSemanticBinding(sheet);
    if (sheet.schemaVersion !== 2 || String(sheet.episode || "").toUpperCase() !== episode ||
        String(shortlist.episode || "").toUpperCase() !== episode || shortlist.producedBy !== "author_media_shortlist.mjs" ||
        !validHash(sheet.batchHash) || shortlist.batchHash !== sheet.batchHash || !shortlist.items || typeof shortlist.items !== "object")
      return {ok: false, reason: "candidate shortlist is not bound to the current S12 batch"};
    const planFile = path.resolve(root, String(sheet.plan || "")), relativePlan = normal(path.relative(root, planFile));
    if (!relativePlan || relativePlan.startsWith("../") || !fs.existsSync(planFile) || sheet.planSha256 !== sha(planFile))
      return {ok: false, reason: "candidate plan binding is stale or outside the project"};
    if (shortlist.candidateIdentityBinding && !sameCandidateSemanticBinding(shortlist.candidateIdentityBinding, identity))
      return {ok: false, reason: "shortlist candidate identity or source/rights binding changed"};
    const identityFile = path.join(root, "assets/history/_review/candidate_identity.json");
    if (fs.existsSync(identityFile) && !sameCandidateSemanticBinding(json(identityFile), identity))
      return {ok: false, reason: "candidate source/rights identity differs from the S12 binding"};
    for (const [name, ids] of Object.entries(shortlist.items)) {
      const record = sheet.items?.[name];
      if (!record || !Array.isArray(ids) || !ids.length || ids.some(id => !(record.candidates || []).some(candidate => candidate.id === id)))
        return {ok: false, reason: `shortlist candidate membership is invalid for ${name}`};
    }
    return {ok: true, reason: "current shortlist batch, plan, and candidate membership validate"};
  } catch (error) { return {ok: false, reason: `candidate shortlist validation failed: ${error.message}`}; }
}
export function candidateReviewArtifactsValidator(root, episode) {
  const candidatesStage = {id: "S12", evidence: ["assets/history/_review/candidates.json"]},
    shortlistStage = {id: "S13", evidence: ["assets/history/_review/shortlist.json"]};
  return validateDownstreamCandidateEnrichment(root, episode, candidatesStage, shortlistStage, {allowLegacyDerivedState: true});
}
const validators = Object.freeze({
  "media-census-current-v1": censusValidator,
  "aggregate-bridge-v1": aggregateBridgeValidator,
  "production-mode-startup-v1": productionModeStartupValidator,
  "preflight-startup-v1": preflightStartupValidator,
  "intake-startup-v1": intakeStartupValidator,
  "media-provider-preflight-current-v1": mediaProviderPreflightValidator,
  "candidate-shortlist-current-v1": mediaShortlistValidator,
  "candidate-review-artifacts-current-v1": candidateReviewArtifactsValidator,
  "media-review-current-v1": mediaReviewValidator,
});
function validateDeclared(root, stage, episode, legacy = false) {
  const validator = validators[stage.recoveryValidator];
  return validator
    ? validator(root, episode, evidenceFor(stage, episode), legacy)
    : { ok: false, reason: "no explicit recovery validator" };
}
function conditionallySkipped(root, stage, episode) {
  const condition = stage?.conditional;
  if (
    condition?.kind !== "validated-terminal-miss-attestation" ||
    typeof condition.evidence !== "string" ||
    typeof condition.field !== "string"
  )
    return false;
  try {
    const file = path.join(root, condition.evidence),
      doc = json(file),
      required = (condition.requires || []).map((rel) => path.join(root, rel));
    if (
      doc.schemaVersion !== 1 ||
      String(doc.episode || "").toUpperCase() !==
        String(episode).toUpperCase() ||
      !Array.isArray(doc[condition.field]) ||
      !required.every(fs.existsSync) ||
      !doc.bindings ||
      typeof doc.bindings !== "object"
    )
      return false;
    for (const target of required) {
      const rel = normal(path.relative(root, target));
      if (doc.bindings[rel] !== sha(target)) return false;
    }
    return doc[condition.field].length === 0;
  } catch {
    return false;
  }
}
function sameCandidateSemanticBinding(left, right) {
  return left?.schemaVersion === 1 && right?.schemaVersion === 1 &&
    left?.kind === "candidate-batch-semantic-v1" && right?.kind === "candidate-batch-semantic-v1" &&
    left?.episode === right?.episode && left?.batchHash === right?.batchHash &&
    left?.candidateIdentitySha256 === right?.candidateIdentitySha256 &&
    left?.sourceRightsSha256 === right?.sourceRightsSha256 &&
    left?.itemCount === right?.itemCount && left?.candidateCount === right?.candidateCount;
}
function sameCandidateSemanticSources(left, right) {
  return left?.schemaVersion === 1 && right?.schemaVersion === 1 &&
    left?.kind === "candidate-batch-semantic-v1" && right?.kind === "candidate-batch-semantic-v1" &&
    left?.episode === right?.episode &&
    left?.candidateIdentitySha256 === right?.candidateIdentitySha256 &&
    left?.sourceRightsSha256 === right?.sourceRightsSha256 &&
    left?.itemCount === right?.itemCount && left?.candidateCount === right?.candidateCount;
}

function s12SemanticBindingMatch(root, event, stage) {
  if (stage?.id !== "S12") return null;
  const expected = evidenceFor(stage, event?.episode), candidateRel = expected.find(file => file.endsWith("/candidates.json")),
    identityRel = normal(stage.recoveryCheckpoint?.semanticIdentity || expected.find(file => file.endsWith("/candidate_identity.json")));
  if (!candidateRel || !identityRel) return null;
  const candidateProof = (event.evidence || []).find(proof => normal(proof?.path) === candidateRel),
    identityProof = (event.evidence || []).find(proof => normal(proof?.path) === identityRel);
  if (!candidateProof || !identityProof || candidateProof.exists !== true || identityProof.exists !== true) return null;
  const candidateFile = path.join(root, candidateRel), identityFile = path.join(root, identityRel);
  try {
    if (!fs.existsSync(candidateFile) || !fs.existsSync(identityFile) || sha(identityFile) !== identityProof.sha256)
      return {ok: false, causeCode: "candidate-source-refresh", reason: "candidate identity evidence is missing or stale"};
    if (sha(candidateFile) === candidateProof.sha256) return null;
    const sheet = json(candidateFile), recorded = json(identityFile), current = candidateBatchSemanticBinding(sheet);
    if (sameCandidateSemanticBinding(recorded, current))
      return {ok: true, causeCode: "candidate-enrichment-binding", reason: "candidate batch identity matches its S12 semantic binding; only downstream enrichment changed"};
    return {ok: false, causeCode: "candidate-source-refresh", reason: "candidate batch hash, identity set, or source/rights fields changed"};
  } catch {
    return {ok: false, causeCode: "candidate-source-refresh", reason: "candidate semantic identity could not be validated"};
  }
}

function bindingsMatch(root, event, stage = null) {
  if (!Array.isArray(event?.evidence) || !event.evidence.length)
    return {
      ok: false,
      reason: "journal completion has no bound evidence hashes",
      missing: true,
    };
  const semantic = s12SemanticBindingMatch(root, event, stage);
  if (semantic && !semantic.ok) return semantic;
  for (const proof of event.evidence) {
    const file = path.join(root, proof.path);
    if (semantic?.ok && normal(proof.path).endsWith("/candidates.json")) continue;
    if (!proof.exists || !fs.existsSync(file) || sha(file) !== proof.sha256)
      return { ok: false, reason: `journal binding is stale: ${proof.path}`, ...(stage?.id === "S12" ? {causeCode: "candidate-source-refresh"} : {}) };
  }
  return semantic?.ok
    ? { ok: true, reason: `causeCode=candidate-enrichment-binding; ${semantic.reason}`, causeCode: semantic.causeCode }
    : { ok: true, reason: "journal evidence hashes match" };
}

function validateDownstreamCandidateEnrichment(root, episode, stage, identityStage, {allowLegacyDerivedState = false, allowOutcomeRebind = false} = {}) {
  try {
    const candidateRel = evidenceFor(stage, episode)[0], shortlistRel = evidenceFor(identityStage, episode)[0];
    if (!candidateRel || !shortlistRel) return { ok: false, reason: "candidate enrichment checkpoint evidence is incomplete" };
    const candidateFile = path.join(root, candidateRel), shortlistFile = path.join(root, shortlistRel);
    if (!fs.existsSync(candidateFile) || !fs.existsSync(shortlistFile)) return { ok: false, reason: "candidate sheet or shortlist is missing" };
    const sheet = json(candidateFile), shortlist = json(shortlistFile);
    if (sheet.schemaVersion !== 2 || String(sheet.episode || "").toUpperCase() !== episode || String(shortlist.episode || "").toUpperCase() !== episode || shortlist.producedBy !== "author_media_shortlist.mjs")
      return { ok: false, reason: "candidate sheet or shortlist identity is invalid" };
    const canonicalBatchValid = validHash(sheet.batchHash) && sheet.batchHash === computeBatchHash(sheet);
    if (!validHash(sheet.batchHash) || shortlist.batchHash !== sheet.batchHash || (!canonicalBatchValid && !allowLegacyDerivedState))
      return { ok: false, reason: "candidate immutable batch or shortlist binding is stale" };
    if (shortlist.candidateIdentityBinding && !sameCandidateSemanticBinding(shortlist.candidateIdentityBinding, candidateBatchSemanticBinding(sheet)))
      return {ok: false, reason: "shortlist candidate identity binding is stale"};
    const identityFile = path.join(root, "assets/history/_review/candidate_identity.json");
    if (fs.existsSync(identityFile)) {
      const recordedIdentity = json(identityFile), currentIdentity = candidateBatchSemanticBinding(sheet), sameIdentity = sameCandidateSemanticBinding(recordedIdentity, currentIdentity),
        outcomeOnlyRebind = allowOutcomeRebind && recordedIdentity.batchHash !== currentIdentity.batchHash && sameCandidateSemanticSources(recordedIdentity, currentIdentity);
      if (!sameIdentity && !outcomeOnlyRebind) return {ok: false, reason: "candidate identity sidecar is stale"};
    }
    const planFile = path.resolve(root, String(sheet.plan || ""));
    if (!normal(path.relative(root, planFile)) || normal(path.relative(root, planFile)).startsWith("../") || !fs.existsSync(planFile) || sheet.planSha256 !== sha(planFile))
      return { ok: false, reason: "candidate plan binding is stale or outside the project" };
    const entries = Object.entries(shortlist.items || {});
    if (!entries.length) return { ok: false, reason: "shortlist has no items" };
    for (const [name, ids] of entries) {
      const record = sheet.items?.[name];
      if (!record || !Array.isArray(ids) || !ids.length) return { ok: false, reason: `shortlist entry ${name} is invalid` };
      for (const id of ids) {
        const candidate = (record.candidates || []).find(item => item.id === id);
        if (!candidate) return { ok: false, reason: `shortlist candidate ${name}/${id} is absent from the immutable batch` };
        if (candidate.reviewEvidence) {
          const proof = candidate.reviewEvidence, artifactRel = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.mediaType === "model3d" ? candidate.localTurntableContactSheet : candidate.localPreview;
          const artifact = artifactRel ? path.resolve(root, artifactRel) : null;
          if (proof.batchHash !== sheet.batchHash || proof.candidateId !== id || !validHash(proof.artifactSha256) || !artifact || normal(path.relative(root, artifact)).startsWith("../") || !fs.existsSync(artifact) || sha(artifact) !== proof.artifactSha256)
            return { ok: false, reason: `review artifact proof ${name}/${id} is stale or invalid` };
        } else if (typeof candidate.reviewSkipped !== "string" || !candidate.reviewSkipped.trim()) {
          return { ok: false, reason: `shortlist candidate ${name}/${id} has no terminal materialization outcome` };
        }
      }
    }
    return { ok: true, reason: allowLegacyDerivedState && !canonicalBatchValid
      ? "causeCode=candidate-enrichment-binding; legacy S12 batch header matches current S13 identity and S14 completion"
      : "immutable candidate batch and current S13-S14 enrichment chain validate" };
  } catch (error) {
    return { ok: false, reason: `candidate enrichment validation failed: ${error.message}` };
  }
}

// A metadata-only outcome rebind restamps the immutable candidate batch after S13/S14 have
// already consumed it.  The journal hashes for S12/S13 necessarily point at the pre-rebind
// bytes, so the ordinary binding check marks them stale.  Accept exactly this map-declared proof:
// current candidate/shortlist enrichment is independently valid, the receipt proves zero provider
// calls and unchanged candidate identities, and the original S12->S13->S14 completion chain is
// real and chronological.  This restores the consumed frontier; it never authorizes S12 search.
export function validateOutcomeRebindCheckpoint(root, episode, stage, identityStage, consumedStage, checkpoint) {
  try {
    const receiptRel = normal(String(checkpoint?.receipt || checkpoint?.outcomeRebind?.receipt || "")), receiptFile = path.resolve(root, receiptRel),
      candidateRel = evidenceFor(stage, episode)[0], candidateFile = path.join(root, candidateRel),
      shortlistRel = evidenceFor(identityStage, episode)[0], shortlistFile = path.join(root, shortlistRel);
    if (!receiptRel || receiptRel.startsWith("../") || !fs.existsSync(receiptFile) || !fs.existsSync(candidateFile) || !fs.existsSync(shortlistFile))
      return {ok: false, reason: "outcome-rebind receipt or current candidate evidence is missing"};
    const receipt = json(receiptFile), sheet = json(candidateFile), shortlist = json(shortlistFile), planFile = path.resolve(root, String(sheet.plan || "")),
      identityFile = path.join(root, "assets/history/_review/candidate_identity.json"), currentIdentity = candidateBatchSemanticBinding(sheet), recordedIdentity = fs.existsSync(identityFile) ? json(identityFile) : null;
    if (receipt.schemaVersion !== 1 || receipt.status !== "applied" || String(receipt.episode || "").toUpperCase() !== String(episode).toUpperCase() ||
        receipt.providerQueries !== 0 || !validHash(receipt.oldBatchHash) || !validHash(receipt.newBatchHash) || receipt.newBatchHash !== sheet.batchHash ||
        receipt.candidateIdentitySha256 !== receipt.reboundCandidateIdentitySha256 || receipt.sourceRightsSha256 !== currentIdentity.sourceRightsSha256 ||
        !recordedIdentity || recordedIdentity.batchHash !== receipt.oldBatchHash || !sameCandidateSemanticSources(recordedIdentity, currentIdentity) ||
        sheet.batchHash !== computeBatchHash(sheet) || shortlist.batchHash !== sheet.batchHash ||
        !fs.existsSync(planFile) || sheet.planSha256 !== sha(planFile) || !Number.isFinite(Date.parse(receipt.appliedAt || "")))
      return {ok: false, reason: "outcome-rebind receipt is not current, zero-call, or identity-preserving"};
    const enrichment = validateDownstreamCandidateEnrichment(root, episode, stage, identityStage, {allowOutcomeRebind: true});
    if (!enrichment.ok) return enrichment;
    return {ok: true, reason: "current outcome-rebind receipt and S13-S14 enrichment validate", receipt};
  } catch (error) {
    return {ok: false, reason: `outcome-rebind checkpoint validation failed: ${error.message}`};
  }
}

export function decideResumeAction(row, stage) {
  const safe = stage?.unattended?.safe === true,
    retry = stage?.recovery?.retrySafe === true,
    rebuild = stage?.recovery?.rebuildSafe === true;
  if (row.state === RecoveryState.COMPLETED_VALID)
    return { action: ResumeAction.SKIP, reason: "valid completion" };
  if (row.state === RecoveryState.NOT_STARTED)
    return safe
      ? { action: ResumeAction.RUN, reason: "explicit unattended.safe" }
      : stage?.outerSupervisor?.classification ===
          "agent-owned-outer-supervisor-stage"
        ? {
            action: ResumeAction.STOP,
            reason:
              "OUTER_SUPERVISOR_BOUNDARY: agent-owned creative/remote workflow requires the outer supervisor",
          }
        : {
            action: ResumeAction.STOP,
            reason: "NOT_STARTED lacks explicit unattended.safe",
          };
  if (row.state === RecoveryState.FAILED_RETRYABLE)
    return safe && retry
      ? {
          action: ResumeAction.RUN,
          reason: "explicit unattended.safe and retrySafe",
        }
      : {
          action: ResumeAction.STOP,
          reason: "FAILED_RETRYABLE requires unattended.safe and retrySafe",
        };
  if (row.state === RecoveryState.COMPLETED_STALE)
    return safe && rebuild
      ? {
          action: ResumeAction.RUN,
          reason: "explicit unattended.safe and rebuildSafe",
        }
      : {
          action: ResumeAction.STOP,
          reason:
            "COMPLETED_STALE requires explicit rebuildSafe recovery policy",
        };
  if (row.state === RecoveryState.FAILED_NONRETRYABLE)
    return {
      action: ResumeAction.STOP,
      reason: "FAILED_NONRETRYABLE never auto-runs",
    };
  if (row.state === RecoveryState.RUNNING)
    return {
      action: ResumeAction.STOP,
      reason: "RUNNING stage must not be duplicated",
    };
  if (row.state === RecoveryState.AWAITING_REVIEW)
    return {
      action: ResumeAction.STOP,
      reason: "AWAITING_REVIEW requires a separate reviewer",
    };
  return {
    action: ResumeAction.STOP,
    reason: "unknown recovery state fails closed",
  };
}
export function resolveRecovery({
  root = process.cwd(),
  episode,
  map,
  journal,
  gateState = { ok: false, reason: "gate state not inspected" },
}) {
  if (!episode) throw new Error("recovery resolver requires an episode");
  const rows = [];
  const activeRevision = (() => {
    try {
      const jobsRoot=path.join(root,"production","jobs");
      const matches=fs.existsSync(jobsRoot)?fs.readdirSync(jobsRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>path.join(jobsRoot,entry.name)).filter(dir=>{
        try { const job=json(path.join(dir,"job.json"));return job.episode===episode&&(Number(job.revision)||0)>0; } catch { return false; }
      }):[];
      if(matches.length!==1)return null;
      const job=json(path.join(matches[0],"job.json")),record=job.state?.revision;
      if(!record||!Array.isArray(record.changedStageFingerprints))return null;
      return {jobId:job.jobId,invalidated:new Set((record.invalidatedStages||[]).map(row=>String(row.id))),changed:new Set(record.changedStageFingerprints.map(row=>String(row.id)))};
    } catch { return null; }
  })();
  const activeFlowRevision = (() => {
    try {
      const jobsRoot = path.join(root, "production", "jobs");
      const matches = fs.existsSync(jobsRoot) ? fs.readdirSync(jobsRoot, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => path.join(jobsRoot, entry.name)).filter(dir => {
        try { const job = json(path.join(dir, "job.json")); return job.episode === episode && job.state?.status !== "completed" && job.state?.poolFirstFlowReleaseRevision?.kind === "validated-engine-release-media-flow-revision"; } catch { return false; }
      }) : [];
      if (matches.length !== 1) return null;
      const job = json(path.join(matches[0], "job.json")), record = job.state.poolFirstFlowReleaseRevision;
      if (!Array.isArray(record.invalidatedStages) || !record.invalidatedStages.length || !Date.parse(record.adoptedAt || "")) return null;
      return {jobId: job.jobId, invalidated: new Set(record.invalidatedStages.map(row => String(row))), routeRevisionId: record.routeRevisionId, at: record.adoptedAt};
    } catch { return null; }
  })();
  for (const stage of map.stages || []) {
    if (stage.recoveryExcluded === true) continue;
    let event = eventFor(stage, journal, episode, authoritativeJobFailureEvent(root, episode, stage));
    if(activeRevision?.invalidated.has(stage.id)){
      const names=journalNames(stage),revised=(journal.jobInputRevisions||[]).filter(row=>row.episode===episode&&row.jobId===activeRevision.jobId).at(-1),at=revised?.at||revised?.updatedAt||new Date(0).toISOString();
      if(!event||!Date.parse(event.updatedAt||"")||Date.parse(event.updatedAt||"")<Date.parse(at))event={event:"superseded",stage:names[0]||stage.id,episode,updatedAt:at,revision:revised?.revision||null};
    }
    if(activeFlowRevision?.invalidated.has(stage.id)
      && (!event || !Date.parse(event.updatedAt || "") || Date.parse(event.updatedAt || "") < Date.parse(activeFlowRevision.at))) {
      const names = journalNames(stage);
      event = {event: "flow-revision", stage: names[0] || stage.id, episode, updatedAt: activeFlowRevision.at, routeRevisionId: activeFlowRevision.routeRevisionId, projectionSource: "active-supervisor-pool-first-flow-revision"};
    }
    const active = Object.values(journal.active || {}).find(
        (x) => x.episode === episode && journalNames(stage).includes(x.stage) && journalEventEligible(stage,x),
      );
    let state = RecoveryState.NOT_STARTED,
      reason = "no valid producer completion",
      validator = null,
      staleCause = null;
    if (conditionallySkipped(root, stage, episode)) {
      state = RecoveryState.COMPLETED_VALID;
      reason =
        "conditional stage explicitly skipped: validated zero terminal misses";
    } else if (active) {
      state =
        active.status === "parked"
          ? RecoveryState.AWAITING_REVIEW
          : RecoveryState.RUNNING;
      reason = active.note || active.error || "active journal run";
    } else if (event?.event === "completed") {
      const binding = bindingsMatch(root, event, stage);
      validator = stage.recoveryValidator
        ? validateDeclared(root, stage, episode, binding.missing)
        : null;
      const authoritativeLegacy =
        stage.recoveryAuthoritativeCheckpoint === true &&
        binding.missing &&
        validator?.ok === true;
      if ((binding.ok && (!validator || validator.ok)) || authoritativeLegacy) {
        state = RecoveryState.COMPLETED_VALID;
        reason = authoritativeLegacy
          ? `authoritative canonical validator recovered legacy producer record: ${validator.reason}`
          : validator
            ? `${binding.reason}; ${validator.reason}`
            : binding.reason;
      } else {
        state = RecoveryState.COMPLETED_STALE;
        staleCause = validator?.causeCode || binding.causeCode || ({S12: "candidate-source-refresh", S13: "shortlist-deterministic", S14: "review-artifact-materialization", S15: "independent-review"})[stage.id] || null;
        reason = [
          binding.ok ? null : binding.reason,
          validator && !validator.ok ? validator.reason : null,
        ]
          .filter(Boolean)
          .join("; ");
      }
    } else if (event?.event === "flow-revision") {
      state = RecoveryState.NOT_STARTED;
      reason = `validated engine release changed media flow; route revision ${String(event.routeRevisionId || "").slice(0, 12)} invalidated this stage`;
    } else if (event?.event === "superseded") {
      state = RecoveryState.NOT_STARTED;
      reason = `stage input fingerprint changed in adopted job revision ${event.revision || ""}`.trim();
    } else if (event?.event === "invalidated") {
      state = RecoveryState.NOT_STARTED;
      reason = `stage completion retired by history sourcing receipt ${event.receiptSha256}`;
    } else if (event?.event === "failed" || event?.event === "interrupted") {
      state = event.nonretryable
        ? RecoveryState.FAILED_NONRETRYABLE
        : RecoveryState.FAILED_RETRYABLE;
      reason = event.error || "journal failure";
    } else {
      validator = validateDeclared(root, stage, episode);
      const artifacts = evidenceFor(stage, episode);
      if (stage.recoveryAuthoritativeCheckpoint === true && validator.ok) {
        state = RecoveryState.COMPLETED_VALID;
        reason = `authoritative startup validator recovered absent producer record: ${validator.reason}`;
      } else if (validator.ok || artifacts.some((x) => fs.existsSync(path.join(root, x)))) {
        state = RecoveryState.COMPLETED_STALE;
        reason = "artifact exists without a producing-stage completion";
      }
    }
    if (state === RecoveryState.COMPLETED_STALE && !staleCause)
      staleCause = ({S12: "candidate-source-refresh", S13: "shortlist-deterministic", S14: "review-artifact-materialization", S15: "independent-review"})[stage.id] || null;
    if (staleCause && !String(reason).startsWith(`causeCode=${staleCause};`)) reason = `causeCode=${staleCause}; ${reason}`;
    rows.push({
      id: stage.id,
      name: stage.name,
      state,
      reason,
      event,
      validator,
      ...(staleCause ? {staleCause} : {}),
    });
  }
  // Some evidence is deliberately volatile after it has served its ordered purpose. S08's
  // provider stamp is refreshed again immediately before S12, so that canonical refresh changes
  // the file hash without invalidating the already completed S09-S11 plan/library chain. Recover
  // only an explicit map-declared checkpoint, only from a real hash-bearing completion, and only
  // when every intervening stage is intrinsically current and completed in chronological order.
  for(const stage of map.stages||[]){
    const checkpoint=stage.recoveryCheckpoint;
    if(checkpoint?.kind!=="consumed-volatile"||!checkpoint.consumedThrough)continue;
    const row=rows.find(item=>item.id===stage.id);
    if(row?.state!==RecoveryState.COMPLETED_STALE||row.event?.event!=="completed")continue;
    // A volatile-consumption proof may restore the historical S08 journal binding only
    // after the canonical S08 validator has proved the current stamp itself is still fresh.
    // Downstream S09-S11 completion cannot extend an expired provider TTL.
    if(row.validator?.ok===false)continue;
    const expected=evidenceFor(stage,episode),recorded=Array.isArray(row.event.evidence)?row.event.evidence:[];
    const hasRecordedProof=expected.length>0&&expected.every(file=>recorded.some(item=>normal(item?.path)===file&&item?.exists===true&&/^[a-f0-9]{64}$/i.test(String(item?.sha256||""))));
    if(!hasRecordedProof)continue;
    const from=(map.stages||[]).findIndex(item=>item.id===stage.id),through=(map.stages||[]).findIndex(item=>item.id===checkpoint.consumedThrough);
    if(from<0||through<=from)continue;
    const chain=(map.stages||[]).slice(from+1,through+1).filter(item=>item.recoveryExcluded!==true).map(item=>rows.find(candidate=>candidate.id===item.id));
    const times=chain.map(item=>Date.parse(item?.event?.updatedAt||""));
    const ordered=times.every((value,index)=>Number.isFinite(value)&&(index===0||value>=times[index-1]));
    if(chain.length&&chain.every(item=>item?.state===RecoveryState.COMPLETED_VALID&&item?.event?.event==="completed")&&ordered){
      row.state=RecoveryState.COMPLETED_VALID;
      row.reason=`volatile checkpoint restored from recorded proof and current ${checkpoint.consumedThrough} chain; current stamp is later or absent`;
    }
  }
  // S14 deliberately enriches candidates.json with hash-bound review artifacts and explicit
  // materialization rejections. That changes the raw S12 file hash without changing the immutable
  // candidate batch. Recover only this exact map-declared checkpoint and only when the current
  // journal-bound S13/S14 chain proves every shortlisted candidate reached a terminal outcome.
  for(const stage of map.stages||[]){
    const checkpoint=stage.recoveryCheckpoint;
    if(checkpoint?.kind!=="downstream-candidate-enrichment"||!checkpoint.identityStage||!checkpoint.consumedThrough)continue;
    const row=rows.find(item=>item.id===stage.id);
    if(row?.state!==RecoveryState.COMPLETED_STALE||row.event?.event!=="completed")continue;
    const expected=evidenceFor(stage,episode),recorded=Array.isArray(row.event.evidence)?row.event.evidence:[],
      semanticIdentity=normal(checkpoint.semanticIdentity||expected.find(file=>file.endsWith("/candidate_identity.json"))||""),
      hasRecordedProof=expected.length>0&&expected.filter(file=>file!==semanticIdentity||recorded.some(item=>normal(item?.path)===file)).every(file=>recorded.some(item=>normal(item?.path)===file&&item?.exists===true&&validHash(item?.sha256)));
    if(!hasRecordedProof)continue;
    const from=(map.stages||[]).findIndex(item=>item.id===stage.id),identityIndex=(map.stages||[]).findIndex(item=>item.id===checkpoint.identityStage),through=(map.stages||[]).findIndex(item=>item.id===checkpoint.consumedThrough);
    if(from<0||identityIndex<=from||through<identityIndex)continue;
    const identityStage=(map.stages||[])[identityIndex],chain=(map.stages||[]).slice(from+1,through+1).filter(item=>item.recoveryExcluded!==true).map(item=>rows.find(candidate=>candidate.id===item.id));
    const times=[row,...chain].map(item=>Date.parse(item?.event?.updatedAt||""));
    const ordered=times.every((value,index)=>Number.isFinite(value)&&(index===0||value>=times[index-1]));
    const hasSemanticIdentityProof=Boolean(semanticIdentity&&recorded.some(item=>normal(item?.path)===semanticIdentity)),
      validation=validateDownstreamCandidateEnrichment(root,episode,stage,identityStage,{allowLegacyDerivedState:!hasSemanticIdentityProof}),
      candidateRel=expected.find(file=>file.endsWith("/candidates.json")),candidateFile=candidateRel?path.join(root,candidateRel):null,
      modifiedAt=candidateFile&&fs.existsSync(candidateFile)?fs.statSync(candidateFile).mtimeMs:NaN,
      consumedEvent=chain.at(-1)?.event,
      materializedDuringS14=!hasSemanticIdentityProof&&Number.isFinite(modifiedAt)&&Number.isFinite(Date.parse(consumedEvent?.startedAt||""))&&Number.isFinite(Date.parse(consumedEvent?.updatedAt||""))&&modifiedAt>=Date.parse(consumedEvent.startedAt)-5000&&modifiedAt<=Date.parse(consumedEvent.updatedAt)+5000;
    if(chain.length&&chain.every(item=>item?.state===RecoveryState.COMPLETED_VALID&&item?.event?.event==="completed")&&ordered&&validation.ok&&(hasSemanticIdentityProof||materializedDuringS14)){
      row.state=RecoveryState.COMPLETED_VALID;
      row.staleCause="candidate-enrichment-binding";
      row.reason=`causeCode=candidate-enrichment-binding; downstream candidate enrichment restored from the S12 batch identity and current ${checkpoint.identityStage}-${checkpoint.consumedThrough} proof`;
      row.validator=validation;
    }
  }
  // S12 records this exact stale-preflight failure before retrying its consumer workflow.
  // Re-enter canonical S08 once when the S08 completion predates that diagnosis, even when
  // its generic stamp checks happen to pass (for example, a stale plan/candidate binding).
  // A later S08 completion acknowledges the refresh and lets the preserved S12 workflow
  // failure resume through the supervisor's new workflow generation.
  const preflightRetryFailure = (() => {
    try {
      const jobsRoot=path.join(root,"production","jobs");
      if(!fs.existsSync(jobsRoot))return null;
      const matches=fs.readdirSync(jobsRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>path.join(jobsRoot,entry.name)).map(dir=>{
        try { const job=json(path.join(dir,"job.json")),state=job.state||{},failure=state.failure||job.failure||{},recovery=state.terminalRecovery||{};return job.episode===episode?{job,state,failure,recovery}:null; }
        catch { return null; }
      }).filter(Boolean);
      if(matches.length!==1)return null;
      const {state,failure,recovery}=matches[0];
      const typed= failure.stage==="S12"&&failure.classification==="provider-preflight-stale";
      const legacy= failure.stage==="S12"&&failure.classification==="nonretryable"&&failure.message==="history:candidates exit: exit 1";
      const pendingRefresh=state.providerPreflightRetry?.status==="refresh-pending"&&state.providerPreflightRetry.refreshStage==="S08";
      const terminalReasons=new Set(["bounded S12 legacy stale-preflight recovery","bounded S12 stale-preflight recovery","bounded S12 AUTO producer recovery"]);
      const terminal=state.status==="claimed"&&recovery.stage==="S12"&&terminalReasons.has(recovery.reason);
      if(!typed&&!legacy&&!terminal&&!pendingRefresh)return null;
      const at=Date.parse(pendingRefresh?state.providerPreflightRetry.requestedAt:terminal?recovery.attemptedAt:failure.recordedAt||state.updatedAt||"");
      return Number.isFinite(at)?{at,classification:pendingRefresh?"provider-preflight-refresh":typed?failure.classification:legacy?"legacy-s12-stale-preflight":recovery.reason,pendingRefresh}:null;
    } catch { return null; }
  })();
  if(preflightRetryFailure){
    const row=rows.find(item=>item.id==="S08");
    const s08EventAt=Date.parse(row?.event?.updatedAt||"");
    const refreshedAfterRequest=preflightRetryFailure.pendingRefresh&&Number.isFinite(s08EventAt)&&s08EventAt>preflightRetryFailure.at&&row?.validator?.ok===true;
    // A bare "history:candidates exit 1" is only a guess at a stale preflight. When the current S08 preflight
    // validates (PASS, in TTL, bindings current) the S12 exit had another cause: forcing S08 stale parked Video 1
    // at unclassified human input after an unrelated S12 crash (2026-09-28).
    const legacyGuessRefuted=preflightRetryFailure.classification==="legacy-s12-stale-preflight"&&row?.validator?.ok===true;
    if(row&&!refreshedAfterRequest&&!legacyGuessRefuted&&[RecoveryState.COMPLETED_VALID,RecoveryState.COMPLETED_STALE].includes(row.state)&&
        (preflightRetryFailure.pendingRefresh||!Number.isFinite(s08EventAt)||s08EventAt<=preflightRetryFailure.at)){
      row.state=RecoveryState.COMPLETED_STALE;
      row.staleCause="media-provider-preflight-stale";
      row.reason=`causeCode=media-provider-preflight-stale; S12 ${preflightRetryFailure.classification} requires canonical S08 refresh`;
    }
  }
  // Outcome-only candidate rebinding is a separate, one-shot consumed checkpoint. Unlike the
  // generic S12 enrichment bridge above, it deliberately accepts the stale S12/S13 journal hashes
  // because the receipt proves that only the canonical outcome binding changed after S14.
  for (const stage of map.stages || []) {
    const checkpoint = stage.recoveryCheckpoint;
    if (checkpoint?.kind !== "downstream-candidate-enrichment" || !checkpoint.outcomeRebind?.receipt || !checkpoint.identityStage || !checkpoint.consumedThrough) continue;
    const row = rows.find(item => item.id === stage.id), identityRow = rows.find(item => item.id === checkpoint.identityStage), consumedRow = rows.find(item => item.id === checkpoint.consumedThrough);
    if (row?.state !== RecoveryState.COMPLETED_STALE || row.event?.event !== "completed" || identityRow?.event?.event !== "completed" || consumedRow?.event?.event !== "completed") continue;
    const from = (map.stages || []).findIndex(item => item.id === stage.id), identityIndex = (map.stages || []).findIndex(item => item.id === checkpoint.identityStage), through = (map.stages || []).findIndex(item => item.id === checkpoint.consumedThrough);
    if (from < 0 || identityIndex <= from || through < identityIndex) continue;
    const consumedStage = (map.stages || [])[through], consumedBinding = bindingsMatch(root, consumedRow.event, consumedStage);
    if (consumedRow.state === RecoveryState.COMPLETED_STALE && !consumedBinding.ok) continue;
    const times = [row, identityRow, consumedRow].map(item => Date.parse(item?.event?.updatedAt || "")), ordered = times.every((value, index) => Number.isFinite(value) && (index === 0 || value >= times[index - 1]));
    const validation = validateOutcomeRebindCheckpoint(root, episode, stage, (map.stages || [])[identityIndex], (map.stages || [])[through], checkpoint);
    const receiptAt = Date.parse(validation.receipt?.appliedAt || "");
    if (ordered && validation.ok && Number.isFinite(receiptAt) && receiptAt >= times[2]) {
      row.state = RecoveryState.COMPLETED_VALID;
      row.staleCause = "candidate-enrichment-binding";
      row.reason = `causeCode=candidate-enrichment-binding; candidate outcome rebind restored from zero-call receipt and current ${checkpoint.identityStage}-${checkpoint.consumedThrough} proof`;
      row.validator = validation;
      if (identityRow.state === RecoveryState.COMPLETED_STALE) {
        identityRow.state = RecoveryState.COMPLETED_VALID;
        identityRow.staleCause = "candidate-enrichment-binding";
        identityRow.reason = `causeCode=candidate-enrichment-binding; shortlist binding restored from candidate outcome rebind receipt and current ${checkpoint.consumedThrough} proof`;
        identityRow.validator = validation;
      }
      if (consumedRow.state === RecoveryState.COMPLETED_STALE) {
        consumedRow.state = RecoveryState.COMPLETED_VALID;
        consumedRow.staleCause = "candidate-enrichment-binding";
        consumedRow.reason = `causeCode=candidate-enrichment-binding; S14 completion binding preserved by the zero-call outcome rebind`;
        consumedRow.validator = validation;
      }
    }
  }
  for (const row of rows)
    if (row.state === RecoveryState.COMPLETED_VALID) {
      const stage = (map.stages || []).find((x) => x.id === row.id);
      const unmet = (stage.requires || [])
        .map((x) => String(x).split(":")[0])
        .filter((x) => /^S\d+$/.test(x))
        .find(
          (id) => {
            const required = (map.stages || []).find((x) => x.id === id);
            return (
              required?.recoveryExcluded !== true &&
              rows.find((x) => x.id === id)?.state !==
                RecoveryState.COMPLETED_VALID
            );
          },
        );
      if (unmet) {
        row.state = RecoveryState.COMPLETED_STALE;
        row.staleCause = "upstream-pending";
        row.upstreamStage = unmet;
        row.reason = `causeCode=upstream-pending; required canonical stage ${unmet} is not valid`;
      }
    }
  // Recovery is an ordered frontier, not a search from the last valid row.
  // A later authoritative checkpoint may recover its own legacy producer
  // record, but it cannot hide an invalid required predecessor.
  let first = rows.find((x) => x.state !== RecoveryState.COMPLETED_VALID) || null,
    last = first
      ? rows[rows.findIndex((x) => x.id === first.id) - 1] || null
      : rows.at(-1) || null,
    episodeEvidenceValid = !!last;
  // A unique supervisor-owned terminal job is the current production boundary.  An older
  // journal binding before that boundary may be stale after a protected source change, but it
  // must not rewind the cursor ahead of the authoritative job failure.  Keep those row states
  // untouched for diagnostics and project only the job's immediately preceding last-progress
  // stage as the current completed boundary.  Ambiguous/malformed/non-terminal jobs never enter
  // authoritativeJobFailureEvent, so the ordinary ordered resolver remains fail-closed there.
  const projectedFailureIndex = rows.findIndex(row =>
    ["active-supervisor-job", "active-supervisor-terminal-recovery-history", "active-supervisor-terminal-recovery-identity-drift", "active-supervisor-targeted-review-frontier", "active-supervisor-workflow-claim-compatibility"].includes(row.event?.projectionSource) &&
    (row.state === RecoveryState.FAILED_NONRETRYABLE || row.state === RecoveryState.FAILED_RETRYABLE));
  if (projectedFailureIndex >= 0) {
    const projectedFailure = rows[projectedFailureIndex], prior = rows[projectedFailureIndex - 1],
      priorId = projectedFailure.event?.lastProgressStage || null,
      priorIndex = priorId ? rows.findIndex(row => row.id === priorId) : -1,
      // Deterministic S15 hydration records progress in the failed stage while retaining the
      // fingerprinted terminal-recovery history as the authoritative projection anchor. Keep
      // this compatibility path narrower than ordinary same-stage terminal failures.
      currentStageProgress = projectedFailure.id === "S15" &&
        priorId === projectedFailure.id &&
        (
          ["active-supervisor-terminal-recovery-history", "active-supervisor-terminal-recovery-identity-drift", "active-supervisor-targeted-review-frontier", "active-supervisor-workflow-claim-compatibility"].includes(projectedFailure.event?.projectionSource) ||
          (
            projectedFailure.event?.projectionSource === "active-supervisor-job" &&
            projectedFailure.state === RecoveryState.FAILED_NONRETRYABLE &&
            projectedFailure.event?.terminalRecoveryStage === "S15"
          )
        );
    const targetedSourceRefreshArtifactFollowup = projectedFailure.id === "S14" &&
      ["active-supervisor-terminal-recovery-history", "active-supervisor-job"].includes(projectedFailure.event?.projectionSource) &&
      projectedFailure.event?.terminalRecoveryStage === "S14" &&
      projectedFailure.event?.terminalRecoveryReason === "bounded S15 targeted source-refresh artifact follow-up" &&
      priorId === projectedFailure.id;
    if (prior && (priorIndex === projectedFailureIndex - 1 || currentStageProgress || targetedSourceRefreshArtifactFollowup)) {
      first = projectedFailure;
      last = {
        ...prior,
        state: RecoveryState.COMPLETED_VALID,
        reason: "authoritative supervisor job last-progress boundary projected over stale journal rows",
        projectionSource: projectedFailure.event?.projectionSource || "active-supervisor-job",
      };
      episodeEvidenceValid = true;
    }
  }
  // A successful targeted source-refresh artifact follow-up is a deterministic S14 boundary,
  // not a new provider/recovery authorization.  Project only this exact receipt over stale
  // journal bindings so the cursor advances to the existing S15 frontier without fabricating
  // earlier-stage evidence or replaying accepted candidates.
  const targetedSourceRefreshProgressIndex = rows.findIndex(row =>
    row.id === "S14" &&
    row.event?.event === "completed" &&
    row.event?.projectionSource === "active-supervisor-targeted-source-refresh-progress" &&
    row.event?.lastProgressStage === "S14" &&
    row.event?.terminalRecoveryReason === "bounded S15 targeted source-refresh artifact follow-up"
  );
  if (targetedSourceRefreshProgressIndex >= 0) {
    const projectedProgress = rows[targetedSourceRefreshProgressIndex], next = rows[targetedSourceRefreshProgressIndex + 1];
    if (next) {
      first = next;
      last = {
        ...projectedProgress,
        state: RecoveryState.COMPLETED_VALID,
        reason: "authoritative targeted source-refresh artifact progress projected over stale journal rows",
        projectionSource: projectedProgress.event.projectionSource,
      };
      episodeEvidenceValid = true;
    }
  }
  // Terminal projections preserve content identities, but cannot extend a provider health
  // window. Refresh this prerequisite before re-entering the preserved consumer boundary.
  const expiredPreflightIndex = rows.findIndex(row => row.id === "S08" && row.state === RecoveryState.COMPLETED_STALE &&
    (row.validator?.ok === false || row.staleCause === "media-provider-preflight-stale"));
  if (expiredPreflightIndex >= 0 && first && rows.findIndex(row => row.id === first.id) > expiredPreflightIndex) {
    first = rows[expiredPreflightIndex];
    last = rows[expiredPreflightIndex - 1] || null;
    episodeEvidenceValid = Boolean(last);
  }
  return {
    episode,
    stages: annotatePhaseRows(map, rows),
    lastValidCompleted: last,
    firstRequired: first,
    phase: phasePosition(map, first?.id),
    phaseStep: first?.id ? {phaseId: phasePosition(map, first.id)?.id || null, stepId: first.id, stage: first} : null,
    episodeEvidenceValid,
    engineGateReady: gateState.ok === true,
    gateState,
    mapSha256: crypto
      .createHash("sha256")
      .update(JSON.stringify(map))
      .digest("hex"),
  };
}
export function commandFor(stage, episode) {
  // Outer-supervisor workflows declare their real sub-operation routes in EXECUTION_MAP.json.
  // A stage-level route would be a lie for a multi-step creative/review workflow (and formerly
  // rendered `music:apply -- EP###`, although that producer requires `--plan`). Recovery never
  // executes this boundary, so it must report the boundary rather than invent a command.
  if (
    stage?.outerSupervisor?.classification ===
    "agent-owned-outer-supervisor-stage"
  )
    return null;
  return invocationFor(stage, episode)?.displayCommand || null;
}
// The same restricted object is used for display and execution; arbitrary shell
// text is never parsed or executed by recovery.
export function invocationFor(stage, episode) {
  if (
    stage?.outerSupervisor?.classification ===
      "agent-owned-outer-supervisor-stage" ||
    !stage?.script ||
    !episode
  )
    return null;
  const argv = [episode],
    displayCommand = `npm run ${stage.script} -- ${episode}`;
  return {
    launchKind: "npm-package",
    argv,
    displayCommand,
    packageScript: stage.script,
    episode,
  };
}
export function runRecoveryController({
  root = process.cwd(),
  episode,
  map,
  getJournal,
  inspectGate,
  execute,
  emit = () => {},
}) {
  let gateState = inspectGate(),
    recovery = resolveRecovery({
      root,
      episode,
      map,
      journal: getJournal(),
      gateState,
    }),
    advances = 0;
  for (;;) {
    const row = recovery.firstRequired;
    if (!row) return { outcome: "complete", recovery, gateState, advances };
    if (!gateState.ok)
      return { outcome: "gate-not-ready", recovery, gateState };
    const stage = (map.stages || []).find((x) => x.id === row.id),
      decision = decideResumeAction(row, stage);
    if (decision.action !== ResumeAction.RUN)
      return {
        outcome: advances ? "progressed-to-boundary" : "stop",
        recovery,
        gateState,
        stage,
        decision,
        advances,
      };
    const invocation = invocationFor(stage, episode);
    if (!invocation)
      return {
        outcome: advances ? "progressed-to-boundary" : "stop",
        recovery,
        gateState,
        stage,
        decision: {
          action: ResumeAction.STOP,
          reason: "no canonical package-script invocation is declared",
        },
        advances,
      };
    emit({
      type: "execute",
      stage,
      command: invocation.displayCommand,
      invocation,
    });
    const result = execute({ stage, invocation });
    if (result?.status !== 0)
      return {
        outcome: "execution-failed",
        recovery,
        gateState,
        stage,
        command: invocation.displayCommand,
        invocation,
        result,
        advances,
      };
    const before = { id: row.id, state: row.state };
    gateState = inspectGate();
    recovery = resolveRecovery({
      root,
      episode,
      map,
      journal: getJournal(),
      gateState,
    });
    const after = recovery.firstRequired;
    if (after?.id === before.id && after?.state === before.state)
      return {
        outcome: "no-progress",
        recovery,
        gateState,
        stage,
        command: invocation.displayCommand,
        invocation,
        result,
        advances,
        error: `${stage.id} reported success but recovery position did not advance`,
      };
    advances++;
  }
}
export function writeRecoveryFailureBundle({
  root = process.cwd(),
  episode,
  stage,
  event,
  map,
  journal,
  error,
  gateState,
}) {
  const dir = path.join(root, "build", "recovery_failures");
  fs.mkdirSync(dir, { recursive: true });
  const artifacts = evidenceFor(stage, episode).map((p) => ({
    path: p,
    exists: fs.existsSync(path.join(root, p)),
    sha256: fs.existsSync(path.join(root, p)) ? sha(path.join(root, p)) : null,
  }));
  const row = resolveRecovery({
    root,
    episode,
    map,
    journal,
    gateState,
  }).stages.find((x) => x.id === stage.id);
  const bundle = {
    schemaVersion: 2,
    createdAt: new Date().toISOString(),
    episode,
    stage: { id: stage.id, name: stage.name },
    runId: event?.runId || row?.event?.runId || null,
    command: commandFor(stage, episode),
    exitOrError: {
      classification: row?.state || "UNKNOWN",
      detail: String(error || row?.reason || "unknown"),
    },
    artifacts,
    gateState,
    executionMapPosition: {
      requires: stage.requires || [],
      next: stage.next || null,
    },
    recentJournalEvidence: (journal.history || [])
      .filter((x) => x.episode === episode)
      .slice(-25),
    retryability: decideResumeAction(row || { state: "UNKNOWN" }, stage),
    suggestedRepairScope: [
      "inspect this stage's deterministic producer and listed artifacts",
      "do not edit gate or policy source from production resume",
    ],
  };
  const file = path.join(dir, `${episode}-${stage.id}-${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(bundle, null, 2)}\n`);
  return file;
}
