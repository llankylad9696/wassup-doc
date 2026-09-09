import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyCensusFresh } from "./census_integrity.mjs";
import { computeBatchHash } from "./batch_hash.mjs";
import { validateIntakeStartupEvidence } from "./episode_intake.mjs";
import { hashPath, indexedTerminalEvent, validateAuditPassEvidence, validateCompositionEvidence, validateJournalProof, validateSliceEvidence } from "./stage_journal.mjs";
import { resolveActiveTargetedSourceReviewOperation } from "./targeted_source_replenishment_recovery.mjs";
import { validateBriefingAcknowledgement } from "./briefing_ack.mjs";
import { validateTranscriptEvidence } from "./transcript_integrity.mjs";
import { validateLibraryReviewEvidence } from "./library_review_integrity.mjs";
import { assertInside } from "./files.mjs";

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
const sha = (file) => hashPath(file);
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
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
    let target;
    try { target = assertInside(root, path.resolve(root, String(manifestPath))); }
    catch (error) { if (/Path escapes project root/.test(String(error?.message || ""))) return drift("manifest path escapes repository"); throw error; }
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
        const consumedMaterializationProgress = consumedMaterializationS15Progress({root, episode, stage, dir, job});
        // A bounded terminal-recovery route may clear the transient failure while it is making
        // deterministic progress. Prefer the exact fingerprinted history entry over the stale
        // intake envelope, and otherwise keep the normal state.failure-first legacy fallback.
        const failure = stateFailure || activeReviewFailure || recoveryFailure || workflowClaimCompatibilityFailureValue || job.failure;
        const exactIdentity = exactS15ContinuationIdentity({root, state, failure});
        return { dir, job, failure, recoveryFailure, activeReviewFailure, consumedMaterializationProgress, exactIdentity, workflowClaimCompatibilityFailure: workflowClaimCompatibilityFailureValue };
      }
      catch { return null; }
    })
    .filter(item => {
      if (item?.job?.episode !== episode) return false;
      if (item?.consumedMaterializationProgress) return true;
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
  const { dir, job, failure, recoveryFailure, activeReviewFailure, consumedMaterializationProgress, exactIdentity, workflowClaimCompatibilityFailure: workflowClaimCompatibilityFailureValue } = matches[0], status = String(job.state?.status || ""),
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
  if (consumedMaterializationProgress) return consumedMaterializationProgress;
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

// A consumed-materialization qualification resume is allowed to cross the stale S08/S09/S12-S14
// journal projection only after the *ordinary* S15 workflow has actually completed.  The
// materialization receipt alone is not enough: a fresh process may still be queued at S15, and
// forcing that process to S16 would hide an unreviewed boundary.  The supervisor's durable
// lastProgressStage can briefly remain S14 while the S15 workflow has completed (before the
// outer boundary persist), and after S16 it can advance beyond S15; the exact completion marker
// is required for that latter shape so the projection cannot be revived by an unrelated stale
// job.  Keep this projection narrow and read-only.  It proves the one-use materialization seal,
// the no-egress dispatch summary, all three current qualification workflow units, and the current
// independent S15 attestation.  The request file is deliberately not required here: consuming the
// marker removes the transient frontier request, while the dispatch summary retains its exact
// request hash and unit set.
function consumedMaterializationS15Progress({root, episode, stage, dir, job} = {}) {
  if (stage?.id !== "S15") return null;
  const state = job?.state || {}, terminal = state.terminalRecovery || {}, terminalRecoveryProgress = state.terminalRecoveryProgress || {}, consumed = terminal.consumedMaterializationRecovery || {}, materialization = state.materializationRecovery || {};
  const cursorRefreshRepair = state.status === "repair-required" && state.failure?.classification === "episode-repairable" &&
    state.failure?.completedStage === "S15" && state.failure?.stage !== "S15" && /^cursor:refresh\b/i.test(String(state.failure?.message || ""));
  const lastProgressStage = String(state.lastProgressStage || "").toUpperCase();
  const lastProgressNumber = /^S\d{2}$/.test(lastProgressStage) ? Number(lastProgressStage.slice(1)) : NaN;
  const postS15Completion = lastProgressNumber >= 16 && lastProgressNumber <= 30 &&
    terminal.stage === "S15" &&
    terminalRecoveryProgress?.stage === "S15" &&
    Number.isFinite(Date.parse(terminalRecoveryProgress?.consumedMaterializationS15CompletedAt || ""));
  if ((state.status !== "claimed" && !cursorRefreshRepair) || (state.failure != null && !cursorRefreshRepair) ||
      (!["S14", "S15"].includes(lastProgressStage) && !postS15Completion) ||
      terminal.stage !== "S15" || terminal.reason !== "bounded S15 consumed materialization ordinary resume" ||
      materialization.stage !== "S14" || materialization.reviewPending !== false) return null;
  const identityFields = ["recoveryId", "recoveryToken", "frontierDigest", "requestSha256", "batchHash"];
  if (identityFields.some(field => !consumed[field] || String(consumed[field]) !== String(materialization[field])) ||
      !/^[a-f0-9]{64}$/i.test(String(consumed.frontierDigest || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(consumed.requestSha256 || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(consumed.batchHash || "")) ||
      !/^[a-f0-9]{64}$/i.test(String(consumed.dispatchSummarySha256 || materialization.dispatchSummarySha256 || ""))) return null;
  const consumedAt = Date.parse(materialization.consumedAt || 0), updatedAt = Date.parse(state.updatedAt || state.heartbeatAt || 0);
  if (!Number.isFinite(consumedAt) || !Number.isFinite(updatedAt) || updatedAt < consumedAt) return null;
  try {
    const summaryRelative = normal(materialization.dispatchSummaryPath || "");
    if (!summaryRelative || summaryRelative.startsWith("../") || path.isAbsolute(summaryRelative)) return null;
    const summaryFile = path.resolve(root, summaryRelative);
    if (!fs.existsSync(summaryFile) || !fs.statSync(summaryFile).isFile() || sha(summaryFile) !== String(materialization.dispatchSummarySha256 || "").toLowerCase()) return null;
    const summary = json(summaryFile);
    if (summary?.schemaVersion !== 1 || summary?.kind !== "s15-materialization-followup-dispatch-summary-v1" ||
        summary?.status !== "read-only-plan" || summary?.episode !== episode || summary?.jobId !== job.jobId ||
        summary?.stage !== "S15" || summary?.batchHash !== consumed.batchHash || summary?.recoveryId !== consumed.recoveryId ||
        summary?.recoveryToken !== consumed.recoveryToken || String(summary?.frontierDigest || "").toLowerCase() !== String(consumed.frontierDigest).toLowerCase() ||
        String(summary?.materializationRequestSha256 || "").toLowerCase() !== String(consumed.requestSha256).toLowerCase() ||
        (materialization.generationId != null && String(summary?.materializationGenerationId || "") !== String(materialization.generationId)) ||
        summary?.transmissionOpened !== false || Number(summary?.providerCalls || 0) !== 0 || Number(summary?.networkRequests || 0) !== 0 ||
        summary?.adaptiveWidening !== false || summary?.broadReplayForbidden !== true) return null;
    const requestRelative = normal(summary.materializationRequestPath || "");
    if (!requestRelative || requestRelative.startsWith("../") || path.isAbsolute(requestRelative)) return null;
    const pairKeys = rows => {
      const normalized = (Array.isArray(rows) ? rows : []).map(row => ({name: String(row?.name || ""), candidateId: String(row?.candidateId || "")}));
      if (!normalized.length || normalized.some(row => !row.name || !row.candidateId)) return null;
      const keys = normalized.map(row => `${row.name}\u0000${row.candidateId}`).sort();
      return new Set(keys).size === keys.length ? keys : null;
    };
    const summaryPairKeys = pairKeys((summary.units || []).map(unit => ({name: unit?.allocationId, candidateId: unit?.candidateId})));
    const materializationPairKeys = pairKeys(materialization.pairSet);
    if (!summaryPairKeys || !materializationPairKeys || summaryPairKeys.join("\u0001") !== materializationPairKeys.join("\u0001")) return null;

    const validator = mediaReviewValidator(root, episode, evidenceFor(stage, episode));
    if (!validator.ok) return null;
    const orderFile = path.join(dir, "work_orders.json");
    if (!fs.existsSync(orderFile) || !fs.statSync(orderFile).isFile()) return null;
    const store = json(orderFile), orders = Object.values(store?.orders || {});
    const requiredSteps = ["draft-independent-media-review", "resolve-small-review-gaps", "verify-independent-media-review"];
    const current = orders.filter(order => order?.episode === episode && order?.stage === "S15" && order?.type === "RUN_STAGE_WORKFLOW" &&
      order?.status === "completed" && order?.inputs?.purpose === "qualification-ordinary-s15-resume" &&
      order?.inputs?.jobId === job.jobId && order?.inputs?.recoveryId === consumed.recoveryId &&
      String(order?.inputs?.frontierDigest || "").toLowerCase() === String(consumed.frontierDigest).toLowerCase() &&
      order?.inputs?.batchHash === consumed.batchHash && /^s15-qualification-materialization-resume-[a-f0-9]{48}$/i.test(String(order?.inputs?.recoveryToken || "")) &&
      requiredSteps.includes(String(order?.inputs?.stepId || "")));
    const tokens = [...new Set(current.map(order => String(order.inputs.recoveryToken)))];
    const token = tokens.find(value => requiredSteps.every(step => current.some(order => String(order.inputs.recoveryToken) === value && String(order.inputs.stepId) === step)));
    if (!token) return null;
    const evidence = evidenceFor(stage, episode).map(relative => {
      const file = path.join(root, relative);
      return {path: relative, exists: fs.existsSync(file), sha256: fs.existsSync(file) && fs.statSync(file).isFile() ? sha(file) : null};
    });
    const orderTimes = current.filter(order => String(order.inputs.recoveryToken) === token).map(order => Date.parse(order.updatedAt || order.createdAt || 0)).filter(Number.isFinite);
    const eventTime = Math.max(updatedAt, consumedAt, ...orderTimes);
    return {
      stage: stage.stageRunnerName || stage.name,
      event: "completed",
      status: "completed",
      episode,
      updatedAt: new Date(eventTime).toISOString(),
      evidence,
      projectionSource: "active-supervisor-consumed-materialization-s15-progress",
      jobId: job.jobId || path.basename(dir),
      lastProgressStage: "S15",
      terminalRecoveryStage: "S15",
      terminalRecoveryReason: "bounded S15 consumed materialization ordinary resume",
      consumedMaterializationBatchHash: consumed.batchHash,
      ordinaryResumeRecoveryToken: token,
      validator: validator.reason,
    };
  } catch { return null; }
}
const validators = Object.freeze({
  "media-census-current-v1": censusValidator,
  "aggregate-bridge-v1": aggregateBridgeValidator,
  "production-mode-startup-v1": productionModeStartupValidator,
  "preflight-startup-v1": preflightStartupValidator,
  "intake-startup-v1": validateIntakeStartupEvidence,
  "intake-startup-v2": validateIntakeStartupEvidence,
  "transcript-startup-v1": (root, episode, evidence) => validateTranscriptEvidence(root, episode, path.join(root, evidence[0])),
  "briefing-startup-v1": (root, episode) => validateBriefingAcknowledgement(root, episode),
  "library-review-current-v2": (root, episode, evidence) => validateLibraryReviewEvidence(root, episode, evidence[0]),
  "media-review-current-v1": mediaReviewValidator,
  "composition-evidence-v2": (root, episode) => validateCompositionEvidence(root, episode),
  "slice-audit-evidence-v2": (root, episode) => {
    const slice = validateSliceEvidence(root, episode);
    if (!slice.ok) return slice;
    return validateAuditPassEvidence(root, episode);
  },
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
function bindingsMatch(root, event) {
  if (!Array.isArray(event?.evidence) || !event.evidence.length)
    return {
      ok: false,
      reason: "journal completion has no bound evidence hashes",
      missing: true,
    };
  for (const proof of event.evidence) {
    const file = path.join(root, proof.path);
    if (!proof.exists || !fs.existsSync(file) || sha(file) !== proof.sha256)
      return { ok: false, reason: `journal binding is stale: ${proof.path}` };
  }
  return { ok: true, reason: "journal evidence hashes match" };
}

function scopedEvidenceBindingsMatch(root, event, episode, stage) {
  if (!["composition-evidence-v2", "slice-audit-evidence-v2"].includes(stage?.recoveryValidator)) return bindingsMatch(root, event);
  if (!Array.isArray(event?.evidence) || !event.evidence.length)
    return { ok:false, reason:"journal completion has no bound evidence hashes", missing:true };
  for (const proof of event.evidence) {
    if (path.isAbsolute(String(proof?.path || ""))) return {ok:false, reason:`journal binding is malformed absolute evidence: ${proof.path}`};
    if (proof?.bindingKind) {
      const checked = validateJournalProof(root, episode, proof, hashPath);
      if (!checked.ok) return checked;
    } else {
      const ordinary = bindingsMatch(root, {evidence:[proof]});
      if (!ordinary.ok) return ordinary;
    }
  }
  return {ok:true, reason:"journal evidence hashes and scoped semantic receipts match"};
}
function validateDownstreamCandidateEnrichment(root, episode, stage, identityStage) {
  try {
    const candidateRel = evidenceFor(stage, episode)[0], shortlistRel = evidenceFor(identityStage, episode)[0];
    if (!candidateRel || !shortlistRel) return { ok: false, reason: "candidate enrichment checkpoint evidence is incomplete" };
    const candidateFile = path.join(root, candidateRel), shortlistFile = path.join(root, shortlistRel);
    if (!fs.existsSync(candidateFile) || !fs.existsSync(shortlistFile)) return { ok: false, reason: "candidate sheet or shortlist is missing" };
    const sheet = json(candidateFile), shortlist = json(shortlistFile);
    if (sheet.schemaVersion !== 2 || String(sheet.episode || "").toUpperCase() !== episode || String(shortlist.episode || "").toUpperCase() !== episode || shortlist.producedBy !== "author_media_shortlist.mjs")
      return { ok: false, reason: "candidate sheet or shortlist identity is invalid" };
    if (!validHash(sheet.batchHash) || sheet.batchHash !== computeBatchHash(sheet) || shortlist.batchHash !== sheet.batchHash)
      return { ok: false, reason: "candidate immutable batch or shortlist binding is stale" };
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
          const proof = candidate.reviewEvidence, artifactRel = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
          const artifact = artifactRel ? path.resolve(root, artifactRel) : null;
          if (proof.batchHash !== sheet.batchHash || proof.candidateId !== id || !validHash(proof.artifactSha256) || !artifact || normal(path.relative(root, artifact)).startsWith("../") || !fs.existsSync(artifact) || sha(artifact) !== proof.artifactSha256)
            return { ok: false, reason: `review artifact proof ${name}/${id} is stale or invalid` };
        } else if (typeof candidate.reviewSkipped !== "string" || !candidate.reviewSkipped.trim()) {
          return { ok: false, reason: `shortlist candidate ${name}/${id} has no terminal materialization outcome` };
        }
      }
    }
    return { ok: true, reason: "immutable candidate batch and current S13-S14 enrichment chain validate" };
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
    const receipt = json(receiptFile), sheet = json(candidateFile), shortlist = json(shortlistFile), planFile = path.resolve(root, String(sheet.plan || ""));
    if (receipt.schemaVersion !== 1 || receipt.status !== "applied" || String(receipt.episode || "").toUpperCase() !== String(episode).toUpperCase() ||
        receipt.providerQueries !== 0 || !validHash(receipt.oldBatchHash) || !validHash(receipt.newBatchHash) || receipt.newBatchHash !== sheet.batchHash ||
        receipt.candidateIdentitySha256 !== receipt.reboundCandidateIdentitySha256 || sheet.batchHash !== computeBatchHash(sheet) || shortlist.batchHash !== sheet.batchHash ||
        !fs.existsSync(planFile) || sheet.planSha256 !== sha(planFile) || !Number.isFinite(Date.parse(receipt.appliedAt || "")))
      return {ok: false, reason: "outcome-rebind receipt is not current, zero-call, or identity-preserving"};
    const enrichment = validateDownstreamCandidateEnrichment(root, episode, stage, identityStage);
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
  for (const stage of map.stages || []) {
    if (stage.recoveryExcluded === true) continue;
    const event = eventFor(stage, journal, episode, authoritativeJobFailureEvent(root, episode, stage)),
      active = Object.values(journal.active || {}).find(
        (x) => x.episode === episode && journalNames(stage).includes(x.stage) && journalEventEligible(stage,x),
      );
    let state = RecoveryState.NOT_STARTED,
      reason = "no valid producer completion",
      validator = null;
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
      const binding = scopedEvidenceBindingsMatch(root, event, episode, stage);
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
        reason = [
          binding.ok ? null : binding.reason,
          validator && !validator.ok ? validator.reason : null,
        ]
          .filter(Boolean)
          .join("; ");
      }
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
    rows.push({
      id: stage.id,
      name: stage.name,
      state,
      reason,
      event,
      validator,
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
    const expected=evidenceFor(stage,episode),recorded=Array.isArray(row.event.evidence)?row.event.evidence:[];
    const hasRecordedProof=expected.length>0&&expected.every(file=>recorded.some(item=>normal(item?.path)===file&&item?.exists===true&&validHash(item?.sha256)));
    if(!hasRecordedProof)continue;
    const from=(map.stages||[]).findIndex(item=>item.id===stage.id),identityIndex=(map.stages||[]).findIndex(item=>item.id===checkpoint.identityStage),through=(map.stages||[]).findIndex(item=>item.id===checkpoint.consumedThrough);
    if(from<0||identityIndex<=from||through<identityIndex)continue;
    const identityStage=(map.stages||[])[identityIndex],chain=(map.stages||[]).slice(from+1,through+1).filter(item=>item.recoveryExcluded!==true).map(item=>rows.find(candidate=>candidate.id===item.id));
    const times=[row,...chain].map(item=>Date.parse(item?.event?.updatedAt||""));
    const ordered=times.every((value,index)=>Number.isFinite(value)&&(index===0||value>=times[index-1]));
    const validation=validateDownstreamCandidateEnrichment(root,episode,stage,identityStage);
    if(chain.length&&chain.every(item=>item?.state===RecoveryState.COMPLETED_VALID&&item?.event?.event==="completed")&&ordered&&validation.ok){
      row.state=RecoveryState.COMPLETED_VALID;
      row.reason=`downstream candidate enrichment restored from immutable batch and current ${checkpoint.identityStage}-${checkpoint.consumedThrough} proof`;
      row.validator=validation;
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
    const times = [row, identityRow, consumedRow].map(item => Date.parse(item?.event?.updatedAt || "")), ordered = times.every((value, index) => Number.isFinite(value) && (index === 0 || value >= times[index - 1]));
    const validation = validateOutcomeRebindCheckpoint(root, episode, stage, (map.stages || [])[identityIndex], (map.stages || [])[through], checkpoint);
    const receiptAt = Date.parse(validation.receipt?.appliedAt || "");
    if (ordered && validation.ok && Number.isFinite(receiptAt) && receiptAt >= times[2]) {
      row.state = RecoveryState.COMPLETED_VALID;
      row.reason = `candidate outcome rebind restored from zero-call receipt and current ${checkpoint.identityStage}-${checkpoint.consumedThrough} proof`;
      row.validator = validation;
      if (identityRow.state === RecoveryState.COMPLETED_STALE) {
        identityRow.state = RecoveryState.COMPLETED_VALID;
        identityRow.reason = `shortlist binding restored from candidate outcome rebind receipt and current ${checkpoint.consumedThrough} proof`;
        identityRow.validator = validation;
      }
    }
  }
  // The consumed-materialization S15 projection is a separately validated, one-use bridge. It
  // deliberately crosses stale S14 history without rewriting that diagnostic row. Treat only
  // the projected S15 prerequisite as satisfied for downstream stages; leave S15's own state
  // stale so the ordinary historical rows remain truthful and the bridge cannot authorize an
  // unrelated or forged dependency.
  const consumedMaterializationS15Projection = row =>
    row?.id === "S15" && row?.event?.projectionSource === "active-supervisor-consumed-materialization-s15-progress";
  const hasConsumedMaterializationS15Projection = rows.some(consumedMaterializationS15Projection);
  for (const row of rows)
    if (row.state === RecoveryState.COMPLETED_VALID) {
      const stage = (map.stages || []).find((x) => x.id === row.id);
      const unmet = (stage.requires || [])
        .map((x) => String(x).split(":")[0])
        .filter((x) => /^S\d+$/.test(x))
        .find(
          (id) => {
            const required = (map.stages || []).find((x) => x.id === id);
            const consumedProjectionSatisfiesS15 = hasConsumedMaterializationS15Projection && id === "S15" && required?.id === "S15";
            return (
              required?.recoveryExcluded !== true &&
              !consumedProjectionSatisfiesS15 &&
              rows.find((x) => x.id === id)?.state !==
                RecoveryState.COMPLETED_VALID
            );
          },
        );
      if (unmet) {
        row.state = RecoveryState.COMPLETED_STALE;
        row.reason = `required canonical stage ${unmet} is not valid`;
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
  // A consumed-materialization qualification resume is the other narrowly scoped bridge that
  // may cross stale pre-S15 journal hashes. Its progress event already proves the exact current
  // S15 workflow and attestation; project only the immediately following S16 boundary and only
  // while S16 itself is not valid. Generic stale rows remain visible in `stages` and are never
  // treated as permission to skip an unproven stage.
  const consumedMaterializationProgressIndex = rows.findIndex(row =>
    row.id === "S15" &&
    row.event?.event === "completed" &&
    row.event?.projectionSource === "active-supervisor-consumed-materialization-s15-progress" &&
    row.event?.lastProgressStage === "S15" &&
    row.event?.terminalRecoveryReason === "bounded S15 consumed materialization ordinary resume"
  );
  if (consumedMaterializationProgressIndex >= 0) {
    const projectedProgress = rows[consumedMaterializationProgressIndex], next = rows[consumedMaterializationProgressIndex + 1], currentIndex = first ? rows.findIndex(row => row.id === first.id) : rows.length;
    if (next && next.id === "S16" && (currentIndex < 0 || currentIndex <= consumedMaterializationProgressIndex)) {
      if (next.state === RecoveryState.COMPLETED_VALID) {
        // S16 has its own current hash-bound completion. Ignore only the stale rows before the
        // consumed bridge and continue the ordered frontier from the first unresolved successor.
        const successorIndex = rows.findIndex((row, index) => index > consumedMaterializationProgressIndex + 1 && row.state !== RecoveryState.COMPLETED_VALID);
        first = successorIndex >= 0 ? rows[successorIndex] : null;
        last = successorIndex >= 0 ? rows[successorIndex - 1] || next : rows.at(-1) || next;
      } else {
        first = next;
        last = {
          ...projectedProgress,
          state: RecoveryState.COMPLETED_VALID,
          reason: "authoritative consumed-materialization S15 progress projected over stale journal rows",
          projectionSource: projectedProgress.event.projectionSource,
        };
      }
      episodeEvidenceValid = true;
    }
  }
  return {
    episode,
    stages: rows,
    lastValidCompleted: last,
    firstRequired: first,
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
