#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {compileS15RestoredResidualSupervisorHandoff} from "./lib/s15_restored_residual_supervisor_handoff.mjs";
import {hashGateFiles} from "./lib/gate_integrity.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PATH,
} from "./lib/s15_recovery_continuation.mjs";
import {validateExactS15Continuation} from "./lib/s15_recovery_activation.mjs";
import {s15ExactProviderFreeContinuationEligibility} from "./lib/autopilot_supervisor.mjs";
import {loadWorkOrderStore} from "./lib/work_orders.mjs";
import {mergeS15ExactAssignment, s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  selectionProjectionSha256,
} from "./lib/review_contract_identity.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

function fixture({hydrateSelections = true} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-continuation-"));
  const episode = "EP002";
  const allocationId = "restored_fixture";
  const candidateId = "fixture:restored";
  const sourceWorkId = "source-work-restored-1";
  const artifactFile = write(root, "assets/history/_review/previews/restored-fixture.jpg", "restored-fixture-image");
  const artifactHash = sha(fs.readFileSync(artifactFile));
  const candidate = {
    id: candidateId,
    provider: "fixture",
    providerId: candidateId,
    sourceWorkId,
    mediaType: "image",
    license: "cc0",
    width: 1920,
    height: 1080,
    relevanceScore: 10,
    localPreview: "assets/history/_review/previews/restored-fixture.jpg",
    reviewContract: "media-review-v4",
    reviewEvidence: {artifactSha256: artifactHash, batchHash: S15_RECOVERY_CONTINUATION_BATCH},
  };
  const item = {
    outcome: "selected",
    mediaType: "image",
    visualIntent: "A clearly visible restored fixture image",
    narrativeContext: "Provider-free restored residual fixture",
    mustShow: [],
    mustAvoid: [],
    candidates: [candidate],
  };
  const candidates = {
    schemaVersion: 2,
    episode,
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    items: {[allocationId]: item},
  };
  const snapshot = {
    schemaVersion: 1,
    kind: "s15-parent-assignment-snapshot-v1",
    episode,
    currentBatchHash: S15_RECOVERY_CONTINUATION_BATCH,
    historicalBatchHash: sha("historical-restored-fixture"),
    parentAssignmentSha256: sha("parent-restored-fixture"),
    parentResidual: {allocationIds: [allocationId]},
    currentCompatibleEdges: [],
    admittedDeltaEdges: [],
  };
  const selection = {
    pick: candidateId,
    scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9},
    reason: "The exact hydrated fixture artifact clearly matches the current visual requirement.",
    verifiedContent: "The reviewed image visibly contains the exact fixture subject required by this allocation.",
    mustShowEvidence: [],
    mustAvoidEvidence: [],
    rightsVerdict: "cc0",
    rightsEvidence: "Fixture CC0 provenance is bound to the exact reviewed artifact.",
    rejected: [],
    authoredBy: {provider: "fixture", model: "fixture-reviewer"},
  };
  const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({requirements: item, candidate, mediaType: "image", capability: "image-semantic", reviewerCapability: "image-semantic"});
  const reviewExecutionManifest = buildReviewExecutionManifest({
    execution: {episode, stage: "S15", allocationId, candidateId, artifactHash},
    route: {},
    recovery: {recoveryId: "", frontierDigest: ""},
  });
  const selectionProjectionManifest = buildSelectionProjectionManifest({
    selection: {allocationId, candidateId, artifactHash},
    assignment: {batchHash: S15_RECOVERY_CONTINUATION_BATCH},
    planner: {reviewContract: "media-review-v4"},
  });
  const verdict = {
    id: candidateId,
    candidateId,
    allocationId,
    sourceWorkId,
    contentHash: artifactHash,
    artifactHash,
    weighted: 91,
    passesFloor: true,
    passesTolerance: true,
    selection,
    reviewContract: "media-review-v4",
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256(reviewAdmissibilityManifest),
    reviewExecutionManifest,
    reviewExecutionContractSha256: executionContractSha256(reviewExecutionManifest),
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256(selectionProjectionManifest),
  };
  const selections = {
    schemaVersion: 2,
    episode,
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    reviewContractSha256: "media-review-v4",
    candidateVerdicts: hydrateSelections ? {[allocationId]: [verdict]} : {},
    verifierExclusions: {schemaVersion: 1, episode, batchHash: S15_RECOVERY_CONTINUATION_BATCH, entries: []},
    assignmentState: {
      status: "INCOMPLETE",
      candidateBatchHash: S15_RECOVERY_CONTINUATION_BATCH,
      provisionalSelections: {},
      unresolved: [allocationId],
      unresolvedDetails: {[allocationId]: {reason: "review_not_completed", detail: "restored fixture verdict hydration"}},
    },
  };
  write(root, "assets/history/_review/candidates.json", candidates);
  write(root, "assets/history/_review/selections.json", selections);
  write(root, "assets/history/_review/s15_parent_assignment_snapshot.v1.json", snapshot);
  write(root, "assets/history/history_manifest.json", []);
  write(root, "assets/history/_review/shortlist_gaps.json", {
    schemaVersion: 1,
    episode,
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    gaps: [{name: allocationId, classification: {kind: "review-not-completed"}, reason: "REVIEW_NOT_COMPLETED"}],
  });
  write(root, "assets/history/_review/typed_review_gap_recovery.json", {
    schemaVersion: 1,
    episode,
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    queues: {ambiguousReview: [{allocationId, candidateIds: [candidateId]}], actionWindow: []},
    workOrders: {frontierToken: "s15-old-restored-fixture-token"},
  });
  return {root, episode, allocationId, candidateId, sourceWorkId, artifactHash, verdict};
}

// The exact solver seam is a parent-assignment merge, not a fresh whole-episode projection. Keep
// this regression beside the restored-residual fixture so a future solver entry point cannot
// discard unrelated parent rows or admit a stale CAS while still claiming provider-free progress.
{
  const state = fixture({hydrateSelections: true});
  const selectionsPath = path.join(state.root, "assets", "history", "_review", "selections.json");
  const before = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
  const parentHash = s15ExactParentAssignmentSha256(before);
  const merged = mergeS15ExactAssignment({
    parentSelectionDoc: before,
    currentSelectionDoc: before,
    expectedParentAssignmentSha256: parentHash,
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    selectedEdges: [{
      allocationId: state.allocationId,
      candidateId: state.candidateId,
      artifactHash: state.artifactHash,
      reviewContract: "media-review-v4",
      sourceWorkId: state.sourceWorkId,
      selection: state.verdict.selection,
    }],
  });
  assert.equal(merged.admittedEdges.length, 1, "only the exact hydrated edge is admitted");
  assert.equal(merged.selectionDoc.assignmentState.provisionalSelections[state.allocationId].pick, state.candidateId);
  assert.equal(merged.selectionDoc.assignmentState.unresolved.includes(state.allocationId), false);
  for (const [name, prior] of Object.entries(before.assignmentState.unresolvedDetails || {})) {
    if (name === state.allocationId) continue;
    assert.deepEqual(merged.selectionDoc.assignmentState.unresolvedDetails[name], prior, `unrelated unresolved detail preserved for ${name}`);
  }
  assert.equal(merged.selectionDoc.verifierExclusions.entries.length, 0, "canonical exclusions remain untouched");
  assert.throws(() => mergeS15ExactAssignment({
    parentSelectionDoc: before,
    currentSelectionDoc: before,
    expectedParentAssignmentSha256: "f".repeat(64),
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    selectedEdges: [{allocationId: state.allocationId, candidateId: state.candidateId, artifactHash: state.artifactHash, reviewContract: "media-review-v4", sourceWorkId: state.sourceWorkId, selection: state.verdict.selection}],
  }), /parent assignment hash mismatch/, "stale parent CAS fails closed");
  assert.equal(merged.admittedEdges[0].selection.pick, state.candidateId, "pure merge returns evidence only; no provider result is synthesized");
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = fixture({hydrateSelections: true});
  const jobId = "restored-residual-provider-free-fixture";
  const result = compileS15RestoredResidualSupervisorHandoff({
    root: state.root,
    jobId,
    lookupVerdictsByContent: input => input.contentSha256 === state.artifactHash ? [{verdict: state.verdict}] : [],
    tokenFactory: () => "s15-restored-provider-free-token",
    now: () => "2026-08-25T17:00:00.000Z",
  });
  assert.equal(result.eligible, true, `hydrated restored residual compiles provider-free: ${JSON.stringify(result)}`);
  assert.equal(result.status, "restored-residual-continuation-compiled");
  assert.equal(result.manifestPath, S15_RECOVERY_CONTINUATION_PATH, "restored residual is published at the canonical supervisor manifest path");
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
  assert.equal(result.transmissionOpened, false);
  assert.equal(result.exactUnitCount, 1);
  assert.equal(result.manifest.recoveryId, S15_RECOVERY_CONTINUATION_ID);
  assert.equal(result.manifest.frontierDigest, S15_RECOVERY_CONTINUATION_FRONTIER);
  assert.equal(result.manifest.restoredResidual.providerCalls, 0);
  const exactSummary = JSON.parse(fs.readFileSync(path.join(state.root, result.exactSummaryPath), "utf8"));
  assert.equal(exactSummary.counts.unitsActuallyRequiringNewExternalInference, 0);
  assert.equal(exactSummary.units[0].sourceWorkId, state.sourceWorkId, "source lineage remains part of the exact evidence identity");
  assert.deepEqual(exactSummary.units[0].evidenceSources, ["selection-candidate-verdict"]);
  const eligibility = s15ExactProviderFreeContinuationEligibility({root: state.root, manifest: result.manifest});
  assert.equal(eligibility.eligible, true, `compiled exact continuation is provider-free despite a non-empty sourceWorkId: ${JSON.stringify(eligibility)}`);
  assert.equal(eligibility.counts.activeMissingUnits, 0);
  assert.equal(eligibility.counts.evidenceBearingUnits, 1);
  const activation = validateExactS15Continuation({
    root: state.root,
    job: {
      episode: state.episode,
      jobId,
      state: {
        status: "failed-nonretryable",
        lastProgressStage: "S14",
        failure: {
          stage: "S15",
          classification: "review-resourcing-exhausted",
          message: "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld",
          batchHash: S15_RECOVERY_CONTINUATION_BATCH,
        },
      },
    },
    authority: {ok: true, commit: true, pinnedBy: "user"},
  });
  assert.equal(activation.eligible, true, `canonical restored manifest is accepted by the existing supervisor activation contract: ${JSON.stringify(activation)}`);
  assert.equal(activation.manifestPath, S15_RECOVERY_CONTINUATION_PATH);
  assert.equal(activation.transmissionEligible, false, "activation remains provider-closed before the provider-free drain");
  const store = loadWorkOrderStore({root: state.root, episode: state.episode, jobId});
  const currentOrders = Object.values(store.orders).filter(order => order.inputs?.recoveryToken === result.manifest.recoveryToken);
  assert.ok(currentOrders.some(order => order.type === "SOLVE_S15_ASSIGNMENT"), "existing exact global solver ownership is reused");
  assert.ok(currentOrders.some(order => order.type === "REVIEW_IMAGE_FRONTIER"), "existing exact review order is retained and can be drained provider-free");
  assert.equal(currentOrders.some(order => order.type === "RUN_STAGE_WORKFLOW"), false, "no generic workflow replay is created");
  const reviewOrder = currentOrders.find(order => order.type === "REVIEW_IMAGE_FRONTIER");
  assert.equal(reviewOrder.inputs.reviewBindings[0].reviewContract, "media-review-v4");
  assert.equal(reviewOrder.inputs.reviewBindings[0].artifactHash, state.artifactHash);
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = fixture({hydrateSelections: false});
  const jobId = "restored-residual-hydration-pending-fixture";
  const result = compileS15RestoredResidualSupervisorHandoff({
    root: state.root,
    jobId,
    lookupVerdictsByContent: input => input.contentSha256 === state.artifactHash ? [{verdict: state.verdict}] : [],
    tokenFactory: () => "s15-restored-hydration-pending-token",
  });
  assert.equal(result.eligible, false, "ledger-only evidence cannot advance before canonical selection hydration");
  assert.equal(result.status, "restored-residual-hydration-pending");
  assert.match(result.reason, /not been hydrated/);
  assert.equal(fs.existsSync(path.join(state.root, "production", "jobs", jobId, "work_orders.json")), false, "hydration-pending state creates no durable execution DAG");
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = fixture({hydrateSelections: false});
  const jobId = "restored-residual-external-review-pending-fixture";
  const result = compileS15RestoredResidualSupervisorHandoff({
    root: state.root,
    jobId,
    lookupVerdictsByContent: () => [],
    tokenFactory: () => "s15-restored-external-pending-token",
  });
  assert.equal(result.eligible, false, "unreviewed restored residual remains provider-deferred");
  assert.equal(result.status, "restored-residual-external-review-pending");
  assert.equal(result.externalActionsGenuinelyRequired.length, 1);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
  assert.equal(result.transmissionOpened, false);
  assert.equal(fs.existsSync(path.join(state.root, "production", "jobs", jobId, "work_orders.json")), false, "external-review-pending state creates no provider or solver DAG");
  fs.rmSync(state.root, {recursive: true, force: true});
}

// Exercise the approved production CLI route, rather than only the pure merge helper above.
// The temporary detached worktree carries the committed gate/source baseline; all fixture state
// is local to that worktree and the command is explicitly zero-egress.
{
  const sourceRoot = process.cwd();
  const expectedBatch = "e03458ba3f7a2ccb265f1d6c049bcd7461316fdc094ab3a597d7f634326f84cc";
  const worktree = path.join(os.tmpdir(), `s15-restored-cli-${crypto.randomUUID()}`);
  const add = spawnSync("git", ["worktree", "add", "--detach", worktree, "HEAD"], {
    cwd: sourceRoot,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(add.status, 0, `detached CLI fixture worktree: ${add.stderr || add.stdout}`);
  let state = null;
  try {
    state = fixture({hydrateSelections: true});
    const copy = relative => {
      const from = path.join(state.root, relative);
      const to = path.join(worktree, relative);
      fs.mkdirSync(path.dirname(to), {recursive: true});
      fs.copyFileSync(from, to);
    };
    copy("assets/history/_review/candidates.json");
    copy("assets/history/_review/selections.json");
    copy("assets/history/_review/s15_parent_assignment_snapshot.v1.json");
    copy("assets/history/_review/previews/restored-fixture.jpg");

    const candidatesPath = path.join(worktree, "assets/history/_review/candidates.json");
    const candidates = JSON.parse(fs.readFileSync(candidatesPath, "utf8"));
    candidates.episode = "EP002";
    candidates.batchHash = expectedBatch;
    candidates.producerRunId = "fixture-producer-run";
    candidates.items[state.allocationId].candidates[0].reviewEvidence.batchHash = expectedBatch;
    write(worktree, "assets/history/_review/candidates.json", candidates);
    const selectionsPath = path.join(worktree, "assets/history/_review/selections.json");
    const selections = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
    selections.episode = "EP002";
    selections.batchHash = expectedBatch;
    selections.verifierExclusions = {schemaVersion: 1, episode: "EP002", batchHash: expectedBatch, entries: []};
    write(worktree, "assets/history/_review/selections.json", selections);
    const snapshot = JSON.parse(fs.readFileSync(path.join(worktree, "assets/history/_review/s15_parent_assignment_snapshot.v1.json"), "utf8"));
    snapshot.episode = "EP002";
    snapshot.stage = "S15";
    snapshot.currentBatchHash = expectedBatch;
    write(worktree, "assets/history/_review/s15_parent_assignment_snapshot.v1.json", snapshot);

    const digestFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const artifactHash = state.artifactHash;
    const verdict = selections.candidateVerdicts[state.allocationId][0];
    const plan = {
      schemaVersion: 1,
      kind: "s15-restored-residual-dispatch-summary-v1",
      status: "read-only-plan",
      stage: "S15",
      episode: "EP002",
      batchHash: expectedBatch,
      planIdentity: sha("restored-residual-cli-plan"),
      units: [{
        allocationId: state.allocationId,
        candidateId: state.candidateId,
        sourceWorkId: state.sourceWorkId,
        artifactHash,
        artifactPath: "assets/history/_review/previews/restored-fixture.jpg",
        capability: "image-semantic",
        modality: "image",
        reviewContract: verdict.reviewContract,
        reviewAdmissibilityManifest: verdict.reviewAdmissibilityManifest,
        reviewAdmissibilityContractSha256: verdict.reviewAdmissibilityContractSha256,
        reviewExecutionManifest: verdict.reviewExecutionManifest,
        reviewExecutionContractSha256: verdict.reviewExecutionContractSha256,
        selectionProjectionManifest: verdict.selectionProjectionManifest,
        selectionProjectionSha256: verdict.selectionProjectionSha256,
        evidenceSources: [],
      }],
    };
    const planPath = "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json";
    write(worktree, planPath, plan);
    const planSha = digestFile(path.join(worktree, planPath));
    const executionIdentity = sha(`restored-residual-cli-execution:${planSha}`);
    const seal = {
      schemaVersion: 1,
      kind: "s15-restored-residual-execution-seal-v1",
      status: "read-only-plan",
      stage: "S15",
      episode: "EP002",
      batchHash: expectedBatch,
      executionIdentity,
      frontierDigest: executionIdentity,
      planIdentity: plan.planIdentity,
      parentPlanSha256: planSha,
      units: plan.units,
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
    };
    const sealPath = "build/runtime/maintenance/s15_restored_residual_execution_seal.cli-fixture.json";
    write(worktree, sealPath, seal);
    const sealSha = digestFile(path.join(worktree, sealPath));
    const parentSnapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json";
    const parentSnapshotSha = digestFile(path.join(worktree, parentSnapshotPath));
    const sidecarPath = "build/runtime/maintenance/s15_restored_residual_verdict.cli-fixture.json";
    write(worktree, sidecarPath, {
      schemaVersion: 1,
      kind: "s15-restored-residual-review-verdict-v1",
      admissible: true,
      executionIdentity,
      allocationId: state.allocationId,
      candidateId: state.candidateId,
      artifactHash,
      reviewContract: verdict.reviewContract,
    });
    const sidecarSha = digestFile(path.join(worktree, sidecarPath));
    const selectionsSha = digestFile(path.join(worktree, "assets/history/_review/selections.json"));
    const receiptPath = "build/runtime/maintenance/s15_restored_residual_hydration_receipt.cli-fixture.json";
    write(worktree, receiptPath, {
      schemaVersion: 1,
      kind: "s15-restored-residual-hydration-receipt-v1",
      status: "complete",
      episode: "EP002",
      batchHash: expectedBatch,
      planIdentity: plan.planIdentity,
      executionIdentity,
      allocationId: state.allocationId,
      candidateId: state.candidateId,
      artifactHash,
      reviewContract: verdict.reviewContract,
      reviewAdmissibilityContractSha256: verdict.reviewAdmissibilityContractSha256,
      reviewExecutionContractSha256: verdict.reviewExecutionContractSha256,
      selectionProjectionSha256: verdict.selectionProjectionSha256,
      sourceSidecarPath: sidecarPath,
      sourceSidecarSha256: sidecarSha,
      parentSnapshotPath,
      parentSnapshotSha256: parentSnapshotSha,
      planPath: sealPath,
      planSha256: sealSha,
      afterSelectionsSha256: selectionsSha,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    });
    const receiptSha = digestFile(path.join(worktree, receiptPath));

    // This detached worktree is an explicit test fixture: it owns a minimal mode declaration and
    // computes its own gate hashes. Never copy ignored runtime authority from the real checkout.
    write(worktree, "build/production_mode.json", {
      mode: "codex-only",
      episode: "EP002",
      declaredAt: "2026-08-26T00:00:00.000Z",
      agent: "test-fixture",
      authority: "test-fixture",
    });
    const gate = {
      schemaVersion: 1,
      pinnedAt: "2026-08-26T00:00:00.000Z",
      pinnedBy: "test-fixture",
      authority: "test-fixture",
      reason: "detached restored residual CLI regression fixture",
      commit: "test-fixture",
      files: hashGateFiles(worktree),
    };
    assert.equal(gate.authority, "test-fixture");
    write(worktree, "build/gate_manifest.json", gate);
    write(worktree, ".env", "GEMINI_API_KEY=fixture-key\n");
    const sourceNodeModules = path.join(sourceRoot, "node_modules");
    const worktreeNodeModules = path.join(worktree, "node_modules");
    if (!fs.existsSync(worktreeNodeModules) && fs.existsSync(sourceNodeModules)) {
      fs.symlinkSync(sourceNodeModules, worktreeNodeModules, "junction");
    }

    const solverArgs = [
      "build/tools/stage_runner.mjs",
      "llm-media-review-draft",
      "--next", "run history:review as a separate stage to independently verify this evidence",
      "--",
      "node", "build/tools/llm_review_media.mjs",
      "--solve-restored-residual",
      "--episode", "EP002",
      "--restored-residual-solver-unit", `${state.allocationId}::${state.candidateId}`,
      "--restored-residual-solver-seal", sealPath,
      "--restored-residual-solver-seal-sha256", sealSha,
      "--restored-residual-parent-snapshot", parentSnapshotPath,
      "--restored-residual-parent-snapshot-sha256", parentSnapshotSha,
      "--restored-residual-receipt", receiptPath,
      "--restored-residual-receipt-sha256", receiptSha,
      "--restored-residual-selections-sha256", selectionsSha,
      "--restored-residual-solver-result", "build/runtime/maintenance/s15_restored_residual_solver_result.cli-fixture.json",
    ];
    const runSolver = ({omitPlanSha = false, planShaArgument = planSha, selectionHash = selectionsSha} = {}) => {
      const args = [...solverArgs];
      const sealIndex = args.indexOf("--restored-residual-solver-seal");
      if (!omitPlanSha) args.splice(sealIndex, 0, "--restored-residual-solver-plan-sha256", planShaArgument);
      const selectionsIndex = args.indexOf("--restored-residual-selections-sha256");
      args[selectionsIndex + 1] = selectionHash;
      return spawnSync(process.execPath, args, {
        cwd: worktree,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        env: {...process.env, npm_lifecycle_event: "media:review:llm", PRODUCTION_AGENT: "luna-xhigh", WASSUP_DOC_DATA_DIR: path.join(worktree, ".ledger")},
      });
    };
    const missingPlanSha = runSolver({omitPlanSha: true});
    assert.notEqual(missingPlanSha.status, 0, "missing solver plan SHA fails closed");
    assert.match(`${missingPlanSha.stdout || ""}\n${missingPlanSha.stderr || ""}`, /restored residual plan SHA is missing or malformed/);
    assert.equal(digestFile(selectionsPath), selectionsSha, "missing plan SHA cannot mutate selections");
    const malformedPlanSha = runSolver({planShaArgument: "not-a-plan-sha"});
    assert.notEqual(malformedPlanSha.status, 0, "malformed solver plan SHA fails closed");
    assert.match(`${malformedPlanSha.stdout || ""}\n${malformedPlanSha.stderr || ""}`, /restored residual plan SHA is missing or malformed/);
    assert.equal(digestFile(selectionsPath), selectionsSha, "malformed plan SHA cannot mutate selections");
    const driftedSelections = {...selections, batchHash: "f".repeat(64)};
    write(worktree, "assets/history/_review/selections.json", driftedSelections);
    const driftedSelectionsSha = digestFile(selectionsPath);
    const crossFileDrift = runSolver({selectionHash: driftedSelectionsSha});
    assert.notEqual(crossFileDrift.status, 0, "cross-file batch drift fails closed");
    assert.match(`${crossFileDrift.stdout || ""}\n${crossFileDrift.stderr || ""}`, /sealed inputs disagree on episode\/batch identity/);
    assert.equal(digestFile(selectionsPath), driftedSelectionsSha, "cross-file drift cannot mutate selections");
    write(worktree, "assets/history/_review/selections.json", selections);
    const child = runSolver();
    assert.equal(child.status, 0, `production CLI solver exits zero: ${child.error?.message || child.stderr || child.stdout}`);
    assert.match(child.stdout, /restored residual exact solver .*provider-free/);
    assert.match(child.stdout, /providerCalls=0/);
    assert.match(child.stdout, /networkRequests=0/);
    assert.match(child.stdout, /transmissionOpened=false/);
    const solverResult = JSON.parse(fs.readFileSync(path.join(worktree, "build/runtime/maintenance/s15_restored_residual_solver_result.cli-fixture.json"), "utf8"));
    assert.equal(solverResult.providerCalls, 0);
    assert.equal(solverResult.networkRequests, 0);
    assert.equal(solverResult.transmissionOpened, false);
    assert.equal(solverResult.residualBefore, 1);
    assert.equal(solverResult.residualAfter, 0);
    assert.equal(solverResult.exactUnit.candidateId, state.candidateId);
    const solvedSelections = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
    assert.equal(solvedSelections.assignmentState.unresolved.includes(state.allocationId), false);
    assert.equal(solvedSelections.assignmentState.provisionalSelections[state.allocationId].pick, state.candidateId);
  } finally {
    if (state?.root) fs.rmSync(state.root, {recursive: true, force: true});
    const remove = spawnSync("git", ["worktree", "remove", "--force", worktree], {cwd: sourceRoot, encoding: "utf8", windowsHide: true});
    if (remove.status !== 0) fs.rmSync(worktree, {recursive: true, force: true});
  }
}

console.log("s15 restored residual continuation: PASS");
