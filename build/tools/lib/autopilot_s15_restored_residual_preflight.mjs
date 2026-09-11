import {prepareS15RestoredResidualSupervisorHandoff} from "./s15_restored_residual_supervisor_handoff.mjs";
import {compileS15RestoredResidualStable} from "./s15_restored_residual_stable_compile.mjs";
import {
  prepareWorkflowResumeCursor,
  sealCurrentWorkflowResumeCursor,
} from "./workflow_resume_preflight.mjs";

const zeroEgress = Object.freeze({providerCalls: 0, networkRequests: 0, transmissionOpened: false});

function receipt(preflight) {
  const result = preflight?.result || {};
  return {
    status: preflight?.status || null,
    prepared: preflight?.prepared === true,
    canonicalPresent: preflight?.canonicalPresent === true,
    manifestPath: result.manifestPath || preflight?.canonical?.manifestPath || null,
    manifestSha256: result.manifestSha256 || null,
    planIdentity: result.planIdentity || null,
    exactUnitCount: result.exactUnitCount ?? null,
    ...zeroEgress,
  };
}

function workflowReceipt(cursor) {
  return {
    status: cursor?.status || null,
    jobId: cursor?.jobId || cursor?.snapshot?.job?.jobId || null,
    episode: cursor?.episode || cursor?.snapshot?.job?.episode || null,
    checked: Number(cursor?.checked || 0),
    valid: Number(cursor?.valid || 0),
    adopted: Array.isArray(cursor?.adopted) ? cursor.adopted : [],
    invalidated: Array.isArray(cursor?.invalidated) ? cursor.invalidated : [],
    cascaded: Array.isArray(cursor?.cascaded) ? cursor.cascaded : [],
    migratedHistorical: Array.isArray(cursor?.migration?.invalidated) ? cursor.migration.invalidated : [],
    migratedDependents: Array.isArray(cursor?.migration?.cascaded) ? cursor.migration.cascaded : [],
    changed: cursor?.changed === true || cursor?.migration?.changed === true,
    wouldRepair: cursor?.wouldRepair === true,
  };
}

/**
 * Run the durable workflow cursor and the exact S15 bootstrap before the existing supervisor.
 * The cursor invalidates stale completed workflow steps before resolution and seals only work
 * completed by the current pass afterwards. Neither preflight grants network/provider authority.
 */
export function runWithS15RestoredResidualPreflight({
  supervisor,
  options = {},
  authorityResolver,
  tokenFactory,
  now,
  prepare = prepareS15RestoredResidualSupervisorHandoff,
  prepareWorkflow = prepareWorkflowResumeCursor,
  sealWorkflow = sealCurrentWorkflowResumeCursor,
} = {}) {
  const root = supervisor?.root || process.cwd();
  const workflow = prepareWorkflow({root, supervisor, dryRun: options?.dryRun === true, episode: options?.episode || null, jobId: options?.jobId || null});
  if (workflow?.blocked || workflow?.ok === false) {
    return {
      status: "repair-required",
      stage: workflow?.snapshot?.boundary?.id || null,
      reason: workflow?.status || "workflow-resume-cursor-blocked",
      error: workflow?.reason || null,
      workflowResumeCursor: workflowReceipt(workflow),
      ...zeroEgress,
    };
  }
  if (options?.dryRun === true && workflow?.wouldRepair) {
    return {
      status: "planned",
      stage: workflow?.snapshot?.boundary?.id || null,
      reason: "workflow-resume-cursor-repair-required-before-reuse",
      workflowResumeCursor: workflowReceipt(workflow),
      ...zeroEgress,
    };
  }

  const preflightOptions = {
    root,
    supervisor,
    authorityResolver,
    dryRun: options?.dryRun === true,
    compileContinuation: compileS15RestoredResidualStable,
    episode: options?.episode || null,
    jobId: options?.jobId || null,
  };
  if (typeof tokenFactory === "function") preflightOptions.tokenFactory = tokenFactory;
  if (typeof now === "function") preflightOptions.now = now;
  const preflight = prepare(preflightOptions);
  if (preflight?.blocked || preflight?.ok === false) {
    return {
      status: "repair-required",
      stage: "S15",
      reason: preflight?.status || "restored-residual-provider-free-handoff-blocked",
      error: preflight?.reason || null,
      restoredResidualPreflight: receipt(preflight),
      workflowResumeCursor: workflowReceipt(workflow),
      ...zeroEgress,
    };
  }
  if (preflight?.requiresExternalReview) {
    return {
      status: "parked",
      stage: "S15",
      reason: preflight.status,
      error: preflight.reason || null,
      restoredResidualPreflight: receipt(preflight),
      workflowResumeCursor: workflowReceipt(workflow),
      ...zeroEgress,
    };
  }
  if (preflight?.wouldPrepare && options?.dryRun === true) {
    return {
      status: "planned",
      stage: "S15",
      reason: "restored-residual-provider-free-continuation-ready",
      restoredResidualPreflight: receipt(preflight),
      workflowResumeCursor: workflowReceipt(workflow),
      ...zeroEgress,
    };
  }

  const result = supervisor.run(options);
  const sealed = options?.dryRun === true
    ? workflow
    : sealWorkflow({root, supervisor, snapshot: workflow?.snapshot});
  if (sealed?.blocked || sealed?.ok === false) {
    return {
      status: "repair-required",
      stage: sealed?.snapshot?.boundary?.id || workflow?.snapshot?.boundary?.id || null,
      reason: sealed?.status || "workflow-resume-cursor-seal-failed",
      error: sealed?.reason || null,
      supervisorResult: result,
      restoredResidualPreflight: receipt(preflight),
      workflowResumeCursor: workflowReceipt(sealed),
      ...zeroEgress,
    };
  }
  const workflowSummary = workflowReceipt(sealed);
  if (!preflight?.applicable && !preflight?.prepared && !preflight?.canonicalPresent) {
    return {...result, workflowResumeCursor: workflowSummary};
  }
  return {
    ...result,
    restoredResidualPreflight: receipt(preflight),
    workflowResumeCursor: workflowSummary,
  };
}
