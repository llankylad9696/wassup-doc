#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AutopilotSupervisor,
  compileS15SolverSourceDeficiencySuccessor,
  normalizeS15ExactPackageResult,
  s15SolverSourceDeficiencyEligibility,
} from "./lib/autopilot_supervisor.mjs";
import {
  S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH,
  S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
  prepareS15DeficiencySuccessor,
  validateS15DeficiencySuccessorPreparation,
  s15DeficiencySuccessorConflictCore,
} from "./lib/s15_deficiency_successor.mjs";
import {claimWorkOrder, completeWorkOrder, ensureWorkOrders, failWorkOrder, makeWorkOrder, reconcileWorkOrders, readyWorkOrders} from "./lib/work_orders.mjs";
import {hashGateFiles} from "./lib/gate_integrity.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";
import {executionContractSha256, reviewAdmissibilityContractSha256, selectionProjectionSha256} from "./lib/review_contract_identity.mjs";

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fetchSource = fs.readFileSync(path.join(process.cwd(), "build/tools/fetch_history_media.mjs"), "utf8").replace(/\r\n/g, "\n");
const reviewSource = fs.readFileSync(path.join(process.cwd(), "build/tools/llm_review_media.mjs"), "utf8").replace(/\r\n/g, "\n");
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const sourceDispatchTrace = (root, jobId, manifestDoc, manifestSha256) => {
  const store = JSON.parse(fs.readFileSync(path.join(root, "production/jobs", jobId, "work_orders.json"), "utf8"));
  const byWork = new Map(Object.values(store.orders || {}).map(order => [String(order.inputs?.sourceWorkId || ""), order]));
  return manifestDoc.sourceQueries.flatMap(row => {
    const order = byWork.get(String(row.sourceWorkId));
    const base = {requirementId: row.requirementId, sourceWorkId: row.sourceWorkId, provider: row.provider, queryKind: row.queryKind, query: row.query, operation: row.operation, endpoint: row.endpoint, recoveryId: manifestDoc.recoveryId, recoveryToken: manifestDoc.recoveryToken, manifestSha256, workOrderHash: order?.immutableHash};
    return [{...base, phase: "provider-bound"}, {...base, phase: "adapter"}];
  });
};
const writeFixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-deficiency-eligibility-"));
  let batchHash = "b".repeat(64);
  const episode = "EP900";
  const parentRecoveryId = `S15R-${episode}-parent-recovery-identity`;
  const parentRecoveryToken = "s15-recovery-parent-token";
  const frontierDigest = "c".repeat(64);
  const manifestPath = "assets/history/_review/typed_review_gap_recovery.rebound.parent.json";
  const summaryPath = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
  const candidatesPath = "assets/history/_review/candidates.json";
  const selectionsPath = "assets/history/_review/selections.json";
  const outOfScopeNames = [
    "ownership_structure_shot003_stock",
    ...Array.from({length: 20}, (_, index) => `out-of-scope-${String(index + 1).padStart(2, "0")}`),
  ].sort();
  const unresolved = [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES, ...outOfScopeNames].sort();
  const residualDetails = Object.fromEntries(S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES.map(name => [name, {
    reason: "review_not_completed",
    detail: "exact solver proved no eligible edge remains in the current materialized pool",
  }]));
  const candidateRecord = name => ({
    outcome: "selected",
    mediaType: "image",
    mustShow: [name],
    mustAvoid: ["unrelated subject"],
    visualIntent: `exact visual requirement for ${name}`,
    candidates: [{id: `${name}:prior`, mediaType: "image", contentHash: sha(`prior-${name}`)}],
  });
  const candidates = {
    schemaVersion: 2,
    episode,
    batchHash,
    producerRunId: "fixture-producer-run",
    items: Object.fromEntries(S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES.map(name => [name, candidateRecord(name)])),
  };
  const conflictCandidate = {
    id: "pexels:20410045",
    mediaType: "image",
    contentHash: S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH,
    reviewEvidence: {artifactSha256: S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH},
  };
  candidates.items[s15DeficiencySuccessorConflictCore.left.allocationId] = {
    ...candidateRecord(s15DeficiencySuccessorConflictCore.left.allocationId),
    candidates: [conflictCandidate],
  };
  candidates.items[s15DeficiencySuccessorConflictCore.right.allocationId] = {
    ...candidateRecord(s15DeficiencySuccessorConflictCore.right.allocationId),
    candidates: [conflictCandidate],
  };
  batchHash = computeBatchHash(candidates);
  candidates.batchHash = batchHash;
  const assignmentDetails = Object.fromEntries(unresolved.map(name => [name, {reason: "review_not_completed", detail: "fixture"}]));
  const selections = {
    schemaVersion: 2,
    episode,
    batchHash,
    assignmentState: {
      status: "INCOMPLETE",
      candidateBatchHash: batchHash,
      solverStatus: "SEMANTIC_PASS_GRAPH_INFEASIBLE",
      unresolved,
      unresolvedDetails: assignmentDetails,
      bindingBeats: [{beat: s15DeficiencySuccessorConflictCore.right.allocationId}],
    },
    verifierExclusions: {schemaVersion: 1, episode, batchHash, entries: []},
  };
  writeJson(root, candidatesPath, candidates);
  writeJson(root, selectionsPath, selections);
  const summary = {
    schemaVersion: 1,
    // The production summary writer emits the canonical raw read-only plan;
    // the supervisor must accept it at the parent provider-bound boundary.
    kind: "s15-exact-dispatch-summary",
    status: "read-only-plan",
    episode,
    stage: "S15",
    batchHash,
    recoveryId: parentRecoveryId,
    frontierDigest,
    units: [],
    routing: {
      "image-semantic": {
        selected: "direct-qualified-gemini-fixture",
        // The read-only parent summary may not know the eventual direct-key
        // bucket.  The provider-bound verdict must still persist and verify
        // the actual bucket returned by the adapter, while comparing it to a
        // presealed bucket only when one is present.
        directQualifiedAdapter: {provider: "gemini", model: "gemini-3.5-flash-lite", route: "direct-qualified/gemini-3.5-flash-lite", qualificationFingerprint: "f".repeat(64), adapterContractVersion: "media-review-v4"},
        omniRoute: {provider: "omniroute", model: "gemma-free-alternative", route: "omniroute/gemma-free-alternative", qualificationFingerprint: "o".repeat(64), adapterContractVersion: "media-review-v4"},
        qualificationFingerprint: "f".repeat(64), contract: "media-review-v4",
      },
    },
    transmissionOpened: false,
    providerCalls: 0,
  };
  writeJson(root, summaryPath, summary);
  const summarySha256 = sha(fs.readFileSync(path.join(root, summaryPath)));
  const manifest = {
    schemaVersion: 1,
    kind: "s15-exact-recovery-continuation",
    status: "activated",
    episode,
    stage: "S15",
    purpose: "candidate-review",
    batchHash,
    recoveryId: parentRecoveryId,
    recoveryToken: parentRecoveryToken,
    frontierDigest,
    source: {candidates: candidatesPath, selections: selectionsPath},
    exactFrontier: {kind: "s15-exact-dispatch-summary-seal-v1", summaryPath, summarySha256},
  };
  writeJson(root, manifestPath, manifest);
  const manifestSha256 = sha(fs.readFileSync(path.join(root, manifestPath)));
  const selectionsSha256 = sha(fs.readFileSync(path.join(root, selectionsPath)));
  const residualFingerprint = sha(JSON.stringify({
    selectionSha256: selectionsSha256,
    recoveryId: parentRecoveryId,
    recoveryToken: parentRecoveryToken,
    frontierDigest,
    residualNames: [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES],
    outOfScopeNames,
    residualDetails,
  }));
  const job = {
    jobId: "source-deficiency-fixture",
    episode,
    state: {
      status: "claimed",
      lastProgressStage: "S14",
      terminalRecovery: {reason: "bounded S15 exact recovery continuation", manifestPath, manifestSha256, recoveryId: parentRecoveryId, recoveryToken: parentRecoveryToken, frontierDigest, batchHash},
      terminalRecoveryProgress: {activatedAt: "2026-08-24T00:00:00.000Z", manifestPath, manifestSha256, recoveryId: parentRecoveryId, recoveryToken: parentRecoveryToken, frontierDigest, batchHash},
      deferredWorker: {status: "deferred-exact-solver-circuit", residualFingerprint, residualNames: [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES], outOfScopeNames, residualDetails},
      qualityGapRecovery: {
        batchHash,
        // Preserved completed legacy receipts are historical evidence only; they must not block
        // the fresh exact source-deficiency projection.
        targetedSourceReplenishment: {status: "completed", resultingBatchHash: batchHash},
        targetedSourceReplenishmentContinuation: {status: "completed", resultingBatchHash: batchHash},
        typedRecovery: {status: "solver-residual-circuit", residualFingerprint, residualNames: [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES], outOfScopeNames},
      },
    },
  };
  return {root, job, manifestPath, summaryPath, candidatesPath, selectionsPath, outOfScopeNames};
};

{
  const fixture = writeFixture();
  const first = s15SolverSourceDeficiencyEligibility(fixture);
  assert.equal(first?.eligible, true, "current exact solver circuit reaches source-deficiency intent");
  assert.deepEqual(first.allowAllocationIds, [
    ...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
    s15DeficiencySuccessorConflictCore.left.allocationId,
    s15DeficiencySuccessorConflictCore.right.allocationId,
  ].sort(), "allow-set is six residuals plus two conflict alternatives");
  assert.equal(first.requirements.length, 7, "source intent has six singleton and one conflict requirement");
  assert.equal(first.requirements.filter(row => row.kind === "singleton").length, 6);
  assert.equal(first.requirements.find(row => row.kind === "conflict-any-of").requirementId, "conflict:any-of");
  assert.equal(first.sourceRequirements.length, 7, "source work specification has seven exact requirements");
  assert.equal(first.recovery.fresh, true);
  assert.notEqual(first.recovery.recoveryToken, fixture.job.state.terminalRecovery.recoveryToken);
  assert.equal(first.transmission.opened, false);
  assert.equal(first.transmission.providerCalls, 0);
  assert.equal(first.transmission.networkAllowed, false);
  assert.equal(first.adaptiveWidening, false);
  assert.equal(first.genericReplay, false);
  const second = s15SolverSourceDeficiencyEligibility(fixture);
  assert.deepEqual(second, first, "restart projection is deterministic");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

{
  const fixture = writeFixture();
  fixture.job.state.terminalRecovery.reason = "bounded S15 targeted source replenishment";
  assert.equal(s15SolverSourceDeficiencyEligibility(fixture), null, "legacy targeted-source recovery cannot enter deficiency intent");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

{
  const fixture = writeFixture();
  fixture.job.state.qualityGapRecovery.targetedSourceReplenishment = {status: "pending"};
  assert.equal(s15SolverSourceDeficiencyEligibility(fixture), null, "active legacy targeted-source recovery cannot enter deficiency intent");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

{
  const fixture = writeFixture();
  fs.appendFileSync(path.join(fixture.root, fixture.manifestPath), "\nforeign drift\n");
  assert.equal(s15SolverSourceDeficiencyEligibility(fixture), null, "stale parent manifest fails closed");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

{
  const fixture = writeFixture();
  fixture.job.state.deferredWorker.residualNames = fixture.job.state.deferredWorker.residualNames.slice(1);
  assert.equal(s15SolverSourceDeficiencyEligibility(fixture), null, "wrong residual proof fails closed");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

{
  const fixture = writeFixture();
  const candidatesFile = path.join(fixture.root, fixture.candidatesPath);
  const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
  candidates.items[s15DeficiencySuccessorConflictCore.right.allocationId].candidates[0].contentHash = "e".repeat(64);
  fs.writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);
  assert.equal(s15SolverSourceDeficiencyEligibility(fixture), null, "foreign conflict proof fails closed");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

assert.match(fetchSource, /const expectedManifestSha = deficiencyManifestExpectedShaArg;/, "source mode requires an external manifest bytes hash");
assert.doesNotMatch(fetchSource, /manifestHeader\?\.manifestBytesSha256|manifestHeader\?\.expectedManifestSha256|manifestHeader\?\.manifestSha256/, "source mode cannot self-attest its manifest hash from the header");
assert.match(fetchSource, /const deficiencyRowsForItem = deficiencyManifest \? \(deficiencySourceByName\.get\(item\.name\)/, "source mode uses the exact sealed per-allocation query rows");
assert.match(fetchSource, /const byWork = new Map\(\)/, "source queries dedupe by sourceWorkId/queryHash before provider jobs");
assert.match(fetchSource, /deficiencyManifest && deficiencyNames\.has\(item\.name\) && !deficiencySourceByName\.has\(item\.name\)/, "conflict sibling allocation is reused without a second provider dispatch");
assert.match(fetchSource, /sourceQueryDescriptor\(\{providerId: row\.provider/, "sealed source rows are normalized through the typed query contract");
assert.match(fetchSource, /const exactSourceRows = exactDeficiencySource/, "exact source rows remain the sealed typed frontier");
assert.match(fetchSource, /const primaryProviders = exactSourceItem\n      \? \[\.\.\.new Set\(exactSourceRows\.map\(row => String\(row\.provider/, "exact source providers come from sealed rows rather than generic item reconstruction");
assert.match(fetchSource, /provider\.id !== "brandfetch" \|\| hasValidDomain/, "ordinary brand-domain sourcing remains hostname-bound");
assert.match(fetchSource, /const exactDeficiencySource = Boolean\(deficiencyManifest && deficiencySourceByName\.has\(item\.name\)\)/, "exact deficiency rows are identified before incremental reuse");
assert.match(fetchSource, /!gapNames\.has\(item\.name\) && !exactDeficiencySource/, "exact deficiency rows cannot be reused before their sealed provider query runs");
assert.doesNotMatch(fetchSource, /allowlistedSingleTermQueries|exactSourceProvider/, "source dispatch has no Brandfetch-specific query-string allowlist");
assert.match(fetchSource, /failSourceQueryContractIdentity/, "typed query identity mismatch is distinct and fail-closed");
assert.match(fetchSource, /workOrderHash: deficiencyWorkOrderHashes\.get/, "provider jobs retain the sealed work-order identity");
assert.match(fetchSource, /sourceQueryTrace:/, "provider-bound telemetry carries the sealed query identity");
const sourcingPolicySource = fs.readFileSync(path.join(process.cwd(), "build/tools/lib/sourcing_policy.mjs"), "utf8");
assert.match(sourcingPolicySource, /query\.length < 12\)/, "keyword search retains its minimum length validation");
assert.match(sourcingPolicySource, /queryTerms\.length < 2\)/, "keyword search retains its concrete-term validation");
assert.match(fetchSource, /const sourceOnlySuccessor = deficiencyManifest\.sourceOnly === true && deficiencyManifest\.execution\?\.kind === "s15-source-only-successor-dag-v1"/, "provider boundary recognizes only the exact source-only successor contract");
assert.match(fetchSource, /\(!sourceOnlySuccessor && \(!fs\.existsSync\(selectionsFile\) \|\| sha256File\(selectionsFile\) !== deficiencyManifest\.current\.selectionsSha256\)\)/, "ordinary source/review manifests still require current selection bytes");
assert.match(fetchSource, /sourceOnlySuccessor && fs\.existsSync\(selectionsFile\) && sha256File\(selectionsFile\) !== deficiencyManifest\.current\.selectionsSha256/, "source-only provider dispatch rechecks selection bytes when they are present");
assert.match(fetchSource, /S15_EXACT_FRONTIER_SHA256/, "materializer has a successor-specific exact frontier SHA boundary");
assert.match(reviewSource, /EXACT_SUCCESSOR_FRONTIER_SHA256/, "reviewer has a successor-specific exact frontier SHA boundary");
assert.match(reviewSource, /writeExactSuccessorSidecars/, "reviewer writes identity-bound exact successor sidecars");
assert.match(reviewSource, /EXACT_SUCCESSOR_BOUNDARY/, "solver and review invocations share one exact successor boundary");
assert.match(reviewSource, /EXACT_SUCCESSOR_SOLVER_RESULT_PATH/, "solver publishes an exact successor result sidecar");
assert.match(reviewSource, /EXACT_SUCCESSOR_INFERENCE_QUALIFICATION_FINGERPRINT/, "review sidecar binds the qualified inference fingerprint");
assert.equal(normalizeS15ExactPackageResult({ok: true}).ok, false, "bare package success cannot advance an exact order");
assert.equal(normalizeS15ExactPackageResult({ok: true, result: {value: {kind: "typed"}}}).ok, true, "only the typed nested package result is admissible");

{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  assert.equal(first?.eligible, true, "exact solver circuit compiles a source-only successor");
  assert.equal(first.manifest.sourceOnly, true);
  assert.equal(first.manifest.transmission.opened, false);
  assert.equal(first.manifest.transmission.providerCalls, 0);
  assert.equal(first.manifest.sourceQueries.length, 7, "source DAG has seven exact query rows");
  assert.equal(first.manifest.sourceDeficiency.zeroEligibleAllocationIds.length, 6);
  assert.equal(first.manifest.allowedAllocationIds.length, 8);
  assert.match(first.manifest.recoveryId, /^S15R-EP900-/);
  assert.ok(first.manifest.recoveryToken && first.manifest.frontierDigest);
  assert.equal(first.manifest.sourceActivation.status, "pending", "source activation is not claimed before seal/proof");
  assert.ok(first.manifest.preparationPairs.every(pair => pair.candidateId == null), "source-only preparation cannot preselect historical candidates");
  assert.equal(first.manifest.dag.materializations.length, 0, "source-only DAG cannot expose placeholder materialization work");
  assert.ok(first.manifest.execution.fullCandidateBatchForbidden);
  assert.ok(first.manifest.execution.historicalAllocationsForbidden);
  const store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const exactOrders = Object.values(store.orders).filter(order => first.orderIds.includes(order.id));
  assert.equal(exactOrders.length, first.orderIds.length);
  assert.equal(exactOrders.filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES").length, 7);
  assert.ok(exactOrders.every(order => order.inputs?.batchHash === fixture.job.state.qualityGapRecovery.batchHash));
  assert.ok(exactOrders.every(order => order.inputs?.networkAllowed === false && order.inputs?.transmissionOpened === false && Number(order.inputs?.providerCalls) === 0));
  assert.ok(exactOrders.filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES").every(order => order.inputs?.queryKind && order.inputs?.operation && order.inputs?.endpoint), "source work orders retain the typed query contract");
  const sourceOrders = exactOrders.filter(order => order.type === "ACQUIRE_SOURCE_CANDIDATES");
  assert.ok(sourceOrders.every(order => !Object.prototype.hasOwnProperty.call(order.inputHashes || {}, fixture.candidatesPath)), "source acquisition rows remain parent-batch-bound until the result receipt rebind");
  assert.ok(sourceOrders.every(order => {
    const allowed = order.inputs?.allocationIds || [];
    return allowed.length === 1 || (allowed.length === 2 && allowed.every(id => [s15DeficiencySuccessorConflictCore.left.allocationId, s15DeficiencySuccessorConflictCore.right.allocationId].includes(id)));
  }), "source orders carry exact singleton/two-sided conflict allow sets");
  assert.equal(exactOrders.filter(order => order.type === "BUILD_S15_NEW_ONLY_REVIEW_FRONTIER")[0]?.inputs?.candidateIds.length, 0);
  const restarted = compileS15SolverSourceDeficiencySuccessor(fixture);
  assert.equal(restarted?.eligible, true);
  assert.equal(restarted.reused, true, "restart reuses the same per-recovery manifest");
  assert.equal(restarted.manifestPath, first.manifestPath);
  assert.deepEqual(restarted.orderIds, first.orderIds, "restart keeps the same exact source DAG identity");
  assert.equal(restarted.transmission.providerCalls, 0);

  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  fixture.job.state.terminalRecoveryProgress = {
    ...(fixture.job.state.terminalRecoveryProgress || {}),
    sourceDeficiencySuccessorCompiledAt: "2026-08-24T00:00:00.000Z",
    sourceDeficiencySuccessorManifestPath: first.manifestPath,
    sourceDeficiencySuccessorManifestSha256: first.manifestSha256,
  };
  fs.writeFileSync(jobPath, `${JSON.stringify(fixture.job, null, 2)}\n`);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9911;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  controller.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  };
  const step1 = controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: fixture.job});
  assert.equal(step1.status, "s15-source-deficiency-reconciled", "restarted source DAG executes its exact reconcile order");
  let currentJob = JSON.parse(fs.readFileSync(jobPath, "utf8"));
  const step2 = controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: currentJob});
  assert.equal(step2.status, "s15-source-deficiency-source-sealed");
  currentJob = JSON.parse(fs.readFileSync(jobPath, "utf8"));
  const step3 = controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: currentJob});
  assert.equal(step3.status, "s15-source-deficiency-source-proven");
  currentJob = JSON.parse(fs.readFileSync(jobPath, "utf8"));
  const step4 = controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: currentJob});
  assert.equal(step4.status, "s15-source-deficiency-source-activated");
  const activated = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(activated.status, "source-activated");
  assert.equal(activated.sourceActivation.recoveryId, activated.recoveryId);
  assert.equal(activated.sourceActivation.recoveryToken, activated.recoveryToken);
  const closed = controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  assert.equal(closed.status, "deferred-source-deficiency-transmission-closed", "activated source work remains blocked while transmission is closed");
  assert.equal(closed.workerCalls, 0);

  // A source-only control continuation may retain the selection hash from the
  // durable solver proof even when the historical selections bytes are absent.
  // The exception is phase- and contract-scoped; ordinary/review preparation and
  // a source manifest with a different execution kind still fail closed.
  fs.rmSync(path.join(fixture.root, fixture.selectionsPath), {force: true});
  const sourceOnlyPrepared = prepareS15DeficiencySuccessor({
    root: fixture.root,
    parent: first.manifest.parent,
    current: first.manifest.current,
    proof: first.manifest.solverProof,
    candidates: JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8")),
    sourceOnly: true,
  });
  assert.equal(sourceOnlyPrepared.sourceOnly, true, "source-only preparation survives absent historical selections bytes");
  assert.ok(sourceOnlyPrepared.preparationPairs.every(pair => pair.candidateId == null));
  assert.doesNotThrow(() => validateS15DeficiencySuccessorPreparation({root: fixture.root, preparation: first.manifest}));
  assert.throws(() => validateS15DeficiencySuccessorPreparation({
    root: fixture.root,
    preparation: {...first.manifest, execution: {...first.manifest.execution, kind: "foreign-source-dag"}},
  }), /current selections is missing/, "foreign execution kind cannot use the source-only exception");
  assert.throws(() => prepareS15DeficiencySuccessor({
    root: fixture.root,
    parent: first.manifest.parent,
    current: first.manifest.current,
    proof: first.manifest.solverProof,
    candidates: JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8")),
  }), /current selections is missing/, "ordinary preparation still requires current selections bytes");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

// The activated source successor opens one bounded adapter invocation only when
// the explicit scoped authority exists.  Metadata-only provider rows first
// become exact materialization orders; only verified bytes can enter review,
// then the bounded solver handoff.  The conflict:any-of row remains one
// logical sourceWorkId/query (seven provider calls total).
{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  fixture.job.state.terminalRecoveryProgress = {...(fixture.job.state.terminalRecoveryProgress || {}), sourceDeficiencySuccessorCompiledAt: "2026-08-24T00:00:00.000Z", sourceDeficiencySuccessorManifestPath: first.manifestPath, sourceDeficiencySuccessorManifestSha256: first.manifestSha256};
  fs.mkdirSync(path.dirname(jobPath), {recursive: true});
  fs.writeFileSync(jobPath, `${JSON.stringify(fixture.job, null, 2)}\n`);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9912;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  let simulateMidMaterializationRestart = false;
  let simulatedCrashInjected = false;
  controller.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
    const rows = patch.sourceDeficiencyMaterializedRows || patch.terminalRecoveryProgress?.sourceDeficiencyMaterializedRows;
    const materializedCount = Array.isArray(rows) ? rows.filter(row => /^[a-f0-9]{64}$/i.test(String(row?.artifactHash || "")) && row?.artifactPath).length : 0;
    if (simulateMidMaterializationRestart && !simulatedCrashInjected && materializedCount === 1) {
      simulatedCrashInjected = true;
      throw new Error("fixture simulated restart after first materialization checkpoint");
    }
  };
  const runControl = () => controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  runControl(); runControl(); runControl(); runControl();
  const activated = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  const providers = [...new Set([...activated.sourceQueries.map(row => String(row.provider).toLowerCase()), "gemini"] )];
  writeJson(fixture.root, "build/runtime/build_delegation.json", {
    schemaVersion: 1, status: "active", delegationId: "build-fixture-source-authority", authorizedBy: "user", authority: "delegated-by-user", approvals: [],
    capabilities: ["production-recovery"], scope: {episode: fixture.job.episode, capabilities: ["production-recovery"]}, expiresAt: "2099-01-01T00:00:00.000Z",
    mediaReviewTransmission: {enabled: true, delegationId: "build-fixture-source-authority", authority: "delegated-by-user", episodeScope: [fixture.job.episode], allowedPurposes: ["targeted-source-replenishment", "candidate-review"], allowedProviders: providers, authorizedAt: "2026-08-24T00:00:00.000Z"},
  });
  const activeBuildDelegation = JSON.parse(fs.readFileSync(path.join(fixture.root, "build/runtime/build_delegation.json"), "utf8"));
  const unrelatedSummarySha = sha(fs.readFileSync(path.join(fixture.root, fixture.summaryPath)));
  const unrelated = makeWorkOrder({root: fixture.root, episode: fixture.job.episode, stage: "S15", type: "UNRELATED_S15_WORK", inputs: {batchHash: "u".repeat(64), marker: "preserve-me"}, inputHashes: {[fixture.summaryPath]: unrelatedSummarySha}, dependencies: [], allowedCapabilities: ["deterministic"], completionContract: {validation: "fixture-unrelated-v1"}});
  ensureWorkOrders({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, orders: [unrelated]});
  let sourceAdapterCalls = 0;
  let materializationCalls = 0;
  let reviewCalls = 0;
  let solverCalls = 0;
  let sharedCandidateAllocations = null;
  controller.executor = {runPackage: call => {
      const candidatesFile = path.join(fixture.root, fixture.candidatesPath);
      if (call.script === "history:candidates") {
      sourceAdapterCalls += 1;
      assert.ok(call.env?.S15_EXACT_SOURCE_WORK_ORDER_HASHES, "canonical supervisor passes exact source work-order hashes to the provider package");
      const manifestArg = call.args[call.args.indexOf("--s15-deficiency-manifest") + 1];
      const hashArg = call.args[call.args.indexOf("--s15-deficiency-manifest-sha256") + 1];
      assert.equal(hashArg, sha(fs.readFileSync(path.join(fixture.root, manifestArg))));
      const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
      const manifestDoc = JSON.parse(fs.readFileSync(path.join(fixture.root, manifestArg), "utf8"));
      if (!sharedCandidateAllocations) sharedCandidateAllocations = new Set(manifestDoc.sourceQueries.slice(0, 2).map(row => String(row.allocationId)));
      for (const row of manifestDoc.sourceQueries) {
        const allocationId = String(row.allocationId);
        const entry = candidates.items[allocationId] || {mediaType: row.mediaType, candidates: []};
        // Provider-shaped metadata-only candidate: no contentHash/artifactHash.
        const candidateId = sharedCandidateAllocations.has(allocationId) ? "source:shared-sibling" : `source:${row.sourceWorkId}`;
        entry.candidates = [...(entry.candidates || []), {id: candidateId, mediaType: row.mediaType, sourceWorkId: row.sourceWorkId, queryHash: row.queryHash, sourceKey: `fixture:${row.sourceWorkId}` }];
        candidates.items[allocationId] = entry;
      }
      candidates.batchHash = computeBatchHash(candidates);
      fs.writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);
      writeJson(fixture.root, `build/runtime/maintenance/source_query_telemetry.${candidates.producerRunId}.json`, {
        schemaVersion: 1,
        episode: fixture.job.episode,
        stage: "S15",
        producerRunId: candidates.producerRunId,
        recoveryId: manifestDoc.recoveryId,
        recoveryToken: manifestDoc.recoveryToken,
        manifestPath: manifestArg,
        manifestSha256: hashArg,
        logicalSourceWorkUnits: manifestDoc.sourceQueries.length,
        adapterInvocations: manifestDoc.sourceQueries.length,
        networkRequests: manifestDoc.sourceQueries.length,
        providerResponses: manifestDoc.sourceQueries.length,
        rowsReturned: manifestDoc.sourceQueries.length,
        rowsNormalized: manifestDoc.sourceQueries.length,
        rowsMaterialized: 0,
        historicalRejects: 0,
        duplicateRejects: 0,
        freshRows: manifestDoc.sourceQueries.length,
        newEligibleSolverEdges: 0,
        dispatchTrace: sourceDispatchTrace(fixture.root, fixture.job.jobId, manifestDoc, hashArg),
      });
      return {ok: true, result: {acquired: true, sourceAdapter: "fixture"}};
    }
    if (call.script === "history:strips") {
      materializationCalls += 1;
      assert.equal(call.env.S15_EXACT_FRONTIER_PATH, call.env.S15_EXACT_NEW_ONLY_FRONTIER);
      assert.equal(call.env.S15_EXACT_FRONTIER_SHA256, sha(fs.readFileSync(path.join(fixture.root, call.env.S15_EXACT_FRONTIER_PATH))));
      assert.ok(call.env.S15_EXACT_ALLOCATION_ID && call.env.S15_EXACT_CANDIDATE_ID && call.env.S15_EXACT_RECOVERY_ID);
      const sourceWorkId = String(call.env?.S15_EXACT_SOURCE_WORK_ID || "");
      const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
      let target = null;
      for (const entry of Object.values(candidates.items || {})) target ||= (entry.candidates || []).find(candidate => candidate.sourceWorkId === sourceWorkId);
      assert.ok(target, `exact source candidate ${sourceWorkId} is materialized`);
      const relative = `assets/history/_review/fixture-materialized/${sourceWorkId.replace(/[^A-Za-z0-9._-]/g, "-")}.jpg`;
      writeJson(fixture.root, relative.replace(/\.jpg$/, ".meta.json"), {sourceWorkId});
      const file = path.join(fixture.root, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, Buffer.from(`fixture-bytes:${target.id}`));
      target.artifactPath = relative;
      target.localPreview = relative;
      target.previewUrl = relative;
      const artifactHash = sha(fs.readFileSync(file));
      target.artifactHash = artifactHash;
      target.reviewEvidence = {batchHash: candidates.batchHash, candidateId: target.id, artifactSha256: artifactHash, sourceSha256: artifactHash, sourceKey: target.sourceKey};
      fs.writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);
      return {ok: true, result: {materialized: true, sourceWorkId}};
    }
    if (call.script === "media:review:llm") {
      if (call.env?.S15_EXACT_CANDIDATE_ID) {
        reviewCalls += 1;
        assert.equal(call.env.S15_EXACT_FRONTIER_SHA256, sha(fs.readFileSync(path.join(fixture.root, call.env.S15_EXACT_FRONTIER_PATH))));
        assert.equal(call.env.S15_EXACT_INFERENCE_PROVIDER, "gemini");
        assert.equal(call.env.S15_EXACT_INFERENCE_MODEL, "gemini-3.5-flash-lite");
        const candidateId = String(call.env.S15_EXACT_CANDIDATE_ID);
        const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
        const allocationId = String(call.env.S15_EXACT_ALLOCATION_ID || "");
        const candidate = candidates.items?.[allocationId]?.candidates?.find(value => String(value.id) === candidateId);
        const artifactHash = candidate?.artifactHash || null;
        return {ok: true, result: {reviewVerdict: {admissible: true, allocationId, candidateId, sourceWorkId: String(call.env?.S15_EXACT_SOURCE_WORK_ID || ""), artifactHash, reviewContract: "media-review-v4", provider: "gemini", model: "gemini-3.5-flash-lite", requestedProvider: "gemini", requestedModel: "gemini-3.5-flash-lite", actualResolvedProvider: "gemini", actualResolvedModel: "gemini-3.5-flash-lite", qualificationFingerprint: "f".repeat(64), actualQualificationFingerprint: "f".repeat(64), providerProjectKeyBucket: "fixture-gemini-key", actualProviderProjectKeyBucket: "fixture-gemini-key"}}};
      }
      if (call.env?.S15_EXACT_SOLVER_ORDER_ID) {
        solverCalls += 1;
        const activatedDoc = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
        return {ok: true, result: {solverResult: {schemaVersion: 1, kind: "s15-deficiency-new-only-solver-result-v1", recoveryId: activatedDoc.recoveryId, recoveryToken: activatedDoc.recoveryToken, frontierDigest: activatedDoc.frontierDigest, admittedEdgeCount: 1, reviewedEdgesOnly: true, residualBefore: 7, residualAfter: 6}}};
      }
    }
    throw new Error(`unexpected exact package ${call.script}`);
  }};
  controller.timestamp = () => "2026-08-24T00:00:01.000Z";
  const dispatched = runControl();
  assert.equal(dispatched.status, "s15-source-deficiency-new-only-frontier-ready");
  assert.equal(dispatched.providerCalls, 7, "one provider query per exact sourceWorkId, including one conflict:any-of query");
  assert.equal(sourceAdapterCalls, 1, "the bounded source adapter is invoked once for the seven-query exact manifest");
  const receipt = JSON.parse(fs.readFileSync(path.join(fixture.root, dispatched.manifestPath.replace("s15_deficiency_successor", "s15_deficiency_source_receipt")), "utf8"));
  assert.equal(receipt.sourceWorkIds.length, 7);
  assert.equal(receipt.resultingCandidatesPath, "assets/history/_review/candidates.json", "schema-v2 source receipts bind the canonical candidates path for restart/reconciliation");
  assert.equal(new Set(receipt.freshRows.map(row => row.sourceWorkId)).size, 7);
  assert.equal(receipt.freshRows.filter(row => row.allocationId === s15DeficiencySuccessorConflictCore.left.allocationId).length, 0, "conflict sibling has no duplicate provider result");
  let resultManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(resultManifest.transmission.opened, false, "source authorization receipt does not reopen the review transmission flag");
  assert.equal(resultManifest.execution.newOnlyFrontierStatus, "materialization-pending");
  assert.equal(resultManifest.execution.reviewOrderIds.length, 0);
  assert.equal(resultManifest.execution.materializationOrderIds.length, 7);
  assert.equal(resultManifest.execution.solverOrderId, null);
  let frontier = JSON.parse(fs.readFileSync(path.join(fixture.root, resultManifest.execution.newOnlyFrontierPath), "utf8"));
  assert.equal(frontier.rows.length, 7);
  assert.equal(frontier.imageCount, 7);
  assert.equal(frontier.temporalCount, 0);
  assert.equal(resultManifest.execution.successorDispatchSummaryPath, null, "provider-bound child summary is not published before artifact materialization");
  assert.ok(frontier.rows.every(row => row.sourceProvider === "pexels" && row.inferenceProvider === "gemini" && row.inferenceModel === "gemini-3.5-flash-lite" && row.inferenceRouteSealPath === fixture.summaryPath && /^[a-f0-9]{64}$/.test(row.inferenceRouteSealSha256)), "staged rows remain bound to the immutable parent route until materialized");
  const sharedRows = frontier.rows.filter(row => row.candidateId === "source:shared-sibling");
  assert.equal(sharedRows.length, 2, "same candidate ID remains represented for both fresh sibling allocations");
  assert.equal(new Set(sharedRows.map(row => row.allocationId)).size, 2);
  assert.equal(new Set(sharedRows.map(row => row.sourceWorkId)).size, 2);
  assert.ok(Array.isArray(receipt.historicalArtifactHashes), "source receipt seals the global historical artifact-hash exclusion set");
  const frontierFile = path.join(fixture.root, resultManifest.execution.newOnlyFrontierPath);
  const frontierBytes = fs.readFileSync(frontierFile);
  fs.writeFileSync(frontierFile, `${JSON.stringify({...frontier, frontierDigest: "f".repeat(64)}, null, 2)}\n`);
  const staleFrontier = runControl();
  assert.equal(staleFrontier.status, "s15-source-deficiency-handoff-invalid", "foreign/drifted successor frontier fails closed before materialization");
  fs.writeFileSync(frontierFile, frontierBytes);
  const resultingStore = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const newOnlyOrders = Object.values(resultingStore.orders).filter(order => order.inputs?.newOnly === true);
  assert.equal(newOnlyOrders.filter(order => order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE").length, 7, "each exact source result has one bounded materialization handoff");
  assert.equal(newOnlyOrders.filter(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY").length, 0, "review waits for verified artifact hashes");
  assert.equal(newOnlyOrders.filter(order => order.type === "SOLVE_S15_DEFICIENCY_NEW_ONLY").length, 0, "solver waits for admitted exact review");
  assert.ok(newOnlyOrders.filter(order => order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE").every(order => order.inputs?.allocationId && order.inputs?.candidateId && order.inputs?.artifactHash == null && order.inputs?.sourceWorkId && order.inputs?.queryHash));
  assert.ok(newOnlyOrders.filter(order => order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE").every(order => Array.isArray(order.inputs?.historicalArtifactHashes)), "each materialization order carries the sealed global historical hash set");
  const derivedEvidenceCandidates = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8"));
  const derivedEvidenceRow = derivedEvidenceCandidates.items?.[frontier.rows[0].allocationId]?.candidates?.find(candidate => candidate.id === frontier.rows[0].candidateId);
  derivedEvidenceRow.reviewSkipped = "typed provider rendition rejection preserved before exact retry";
  assert.equal(computeBatchHash(derivedEvidenceCandidates), derivedEvidenceCandidates.batchHash, "materialization-only derived evidence does not change the immutable sourcing batch hash");
  writeJson(fixture.root, fixture.candidatesPath, derivedEvidenceCandidates);
  simulateMidMaterializationRestart = true;
  const interruptedMaterialization = runControl();
  assert.equal(interruptedMaterialization.status, "s15-source-deficiency-control-plane-failed", "a crash after one exact materialization is typed, not replayed broadly");
  simulateMidMaterializationRestart = false;
  const materialized = runControl();
  assert.equal(materialized.status, "s15-source-deficiency-materialized");
  assert.equal(materializationCalls, 7, "restart resumes the six missing materializations without replaying the completed first unit");
  assert.equal(materialized.reviewOrderIds.length, 7);
  assert.ok(materialized.solverOrderId);
  resultManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  frontier = JSON.parse(fs.readFileSync(path.join(fixture.root, resultManifest.execution.newOnlyFrontierPath), "utf8"));
  const successorSummary = JSON.parse(fs.readFileSync(path.join(fixture.root, resultManifest.execution.successorDispatchSummaryPath), "utf8"));
  assert.equal(successorSummary.kind, "s15-successor-dispatch-summary-seal-v1");
  assert.equal(successorSummary.parentDispatchSummaryPath, fixture.summaryPath);
  assert.equal(successorSummary.parentDispatchSummarySha256, sha(fs.readFileSync(path.join(fixture.root, fixture.summaryPath))));
  assert.equal(successorSummary.batchHash, frontier.resultingBatchHash);
  assert.equal(successorSummary.candidateBatchSha256, sha(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath))));
  assert.equal(successorSummary.routing["image-semantic"].selected, "direct-qualified-gemini-fixture", "selected direct route remains authoritative");
  assert.equal(successorSummary.routing["image-semantic"].directQualifiedAdapter.provider, "gemini");
  assert.equal(successorSummary.routing["image-semantic"].omniRoute.provider, "omniroute", "informational OmniRoute alternative is not selected");
  assert.ok(successorSummary.units.every(row => /^[a-f0-9]{64}$/.test(row.artifactHash) && row.artifactPath), "final provider summary has no null artifact hashes");
  assert.deepEqual(successorSummary.units.map(row => `${row.allocationId}\0${row.candidateId}\0${row.sourceWorkId}`).sort(), frontier.rows.map(row => `${row.allocationId}\0${row.candidateId}\0${row.sourceWorkId}`).sort(), "successor dispatch summary contains only exact new units");
  assert.ok(successorSummary.units.every(row => row.reviewAdmissibilityManifest && /^[a-f0-9]{64}$/.test(row.reviewAdmissibilityContractSha256) && row.reviewExecutionManifest && /^[a-f0-9]{64}$/.test(row.reviewExecutionContractSha256) && row.selectionProjectionManifest && /^[a-f0-9]{64}$/.test(row.selectionProjectionSha256)), "provider-bound units carry all canonical review identities");
  for (const unit of successorSummary.units) {
    assert.equal(reviewAdmissibilityContractSha256(unit.reviewAdmissibilityManifest), unit.reviewAdmissibilityContractSha256, "semantic identity is hash-bound");
    assert.equal(executionContractSha256(unit.reviewExecutionManifest), unit.reviewExecutionContractSha256, "execution identity is hash-bound");
    assert.equal(selectionProjectionSha256(unit.selectionProjectionManifest), unit.selectionProjectionSha256, "selection projection identity is hash-bound");
  }
  const materializedStore = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  assert.equal(Object.values(materializedStore.orders).filter(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order.inputs?.newOnly === true).length, 7);
  assert.ok(Object.values(materializedStore.orders).filter(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order.inputs?.newOnly === true).every(order => /^[a-f0-9]{64}$/.test(order.inputs.artifactHash)));
  assert.ok(Object.values(materializedStore.orders).filter(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order.inputs?.newOnly === true).every(order => order.inputs.reviewAdmissibilityManifest && order.inputs.reviewExecutionManifest && order.inputs.selectionProjectionManifest && /^[a-f0-9]{64}$/.test(order.inputs.reviewAdmissibilityContractSha256) && /^[a-f0-9]{64}$/.test(order.inputs.reviewExecutionContractSha256) && /^[a-f0-9]{64}$/.test(order.inputs.selectionProjectionSha256)), "review work orders carry all canonical review identities");
  assert.ok(Object.values(materializedStore.orders).filter(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order.inputs?.newOnly === true).every(order => order.inputs.sourceProvider === "pexels" && order.inputs.inferenceProvider === "gemini" && order.inputs.inferenceRouteSealPath === resultManifest.execution.successorDispatchSummaryPath && /^[a-f0-9]{64}$/.test(order.inputs.inferenceRouteSealSha256)));
  // Production-shaped package boundary: launch the real exact materializer/reviewer modules
  // inside a temporary EP900 root with a valid stage capability and fixture-local gate baseline.
  // The materializer sees only the sealed tuple and already-local bytes; the reviewer is
  // deliberately authority-closed and must defer before any network/provider attempt.
  const packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-deficiency-package-"));
  fs.cpSync(fixture.root, packageRoot, {recursive: true});
  fs.cpSync(path.join(process.cwd(), "build", "config"), path.join(packageRoot, "build", "config"), {recursive: true});
  fs.mkdirSync(path.join(packageRoot, "build", "intelligence"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build", "intelligence", "channel_profile.json"), path.join(packageRoot, "build", "intelligence", "channel_profile.json"));
  // The real reviewer computes a contract hash over its local review helpers. Copy the
  // production helper set into the disposable root so startup exercises the same contract
  // boundary (the gate manifest is sealed after this copy); no fixture implementation is used.
  fs.cpSync(path.join(process.cwd(), "build", "tools", "lib"), path.join(packageRoot, "build", "tools", "lib"), {recursive: true});
  const fixturePlan = {schemaVersion: 3, episode: fixture.job.episode, profile: "fixture", items: [{name: "fixture-source", allocationId: "fixture-source", mediaType: "image", tier: "open-media-api", outcome: "selected", sourcingProfile: "contextual-default", visualIntent: "fixture source proof", mustShow: ["fixture"], mustAvoid: [], searchPasses: [], queries: ["fixture"]}]};
  writeJson(packageRoot, "build/media_plan.json", fixturePlan);
  const fixtureCandidatesFile = path.join(packageRoot, fixture.candidatesPath);
  const fixtureCandidates = JSON.parse(fs.readFileSync(fixtureCandidatesFile, "utf8"));
  fixtureCandidates.items["fixture-source"] = {mediaType: "image", mustShow: ["fixture"], mustAvoid: [], visualIntent: "fixture source proof", candidates: ["a", "b", "c", "d"].map(id => ({id: `fixture:${id}`, provider: "pexels", mediaType: "image", previewUrl: `https://fixture.invalid/${id}.jpg`}))};
  Object.assign(fixtureCandidates, stampPlanBinding(path.join(packageRoot, "build/media_plan.json")));
  fixtureCandidates.batchHash = computeBatchHash(fixtureCandidates);
  for (const entry of Object.values(fixtureCandidates.items || {})) for (const candidate of entry.candidates || []) if (candidate.reviewEvidence) candidate.reviewEvidence.batchHash = fixtureCandidates.batchHash;
  writeJson(packageRoot, fixture.candidatesPath, fixtureCandidates);
  const fixtureSelectionsFile = path.join(packageRoot, fixture.selectionsPath);
  const fixtureSelections = JSON.parse(fs.readFileSync(fixtureSelectionsFile, "utf8"));
  fixtureSelections.batchHash = fixtureCandidates.batchHash;
  if (fixtureSelections.assignmentState) fixtureSelections.assignmentState.candidateBatchHash = fixtureCandidates.batchHash;
  if (fixtureSelections.verifierExclusions) fixtureSelections.verifierExclusions.batchHash = fixtureCandidates.batchHash;
  writeJson(packageRoot, fixture.selectionsPath, fixtureSelections);
  writeJson(packageRoot, "build/production_mode.json", {schemaVersion: 1, episode: fixture.job.episode, mode: "production"});
  const stageRunId = `fixture-stage-${Date.now()}`;
  const stageToken = crypto.randomBytes(32).toString("hex");
  writeJson(packageRoot, "build/stage_journal.json", {schemaVersion: 1, active: {[stageRunId]: {pid: process.pid, updatedAt: new Date().toISOString(), details: {internalTokenHash: sha(stageToken), allowDescendants: true}}}});
  writeJson(packageRoot, "build/gate_manifest.json", {schemaVersion: 1, pinnedAt: new Date().toISOString(), pinnedBy: "fixture", files: hashGateFiles(packageRoot)});
  writeJson(packageRoot, "build/runtime/build_delegation.json", {schemaVersion: 1, status: "revoked", delegationId: "fixture-revoked-delegation", authorizedBy: "user", authority: "delegated-by-user", approvals: [], capabilities: ["production-recovery"], scope: {episode: fixture.job.episode, capabilities: ["production-recovery"]}, mediaReviewTransmission: {enabled: false}});
  const packageStageEnv = {...process.env, STAGE_RUN_ID: stageRunId, PIPELINE_INTERNAL_TOKEN: stageToken, PIPELINE_STAGE_OWNER_PID: String(process.pid), EPISODE_ID: fixture.job.episode};
  const preflightRun = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/preflight_media_sources.mjs")], {cwd: packageRoot, env: packageStageEnv, encoding: "utf8"});
  assert.equal(preflightRun.status, 0, `fixture preflight must certify current-batch reuse without network: ${preflightRun.stderr || preflightRun.stdout}`);
  // Run the real package entrypoints in a disposable copy. Their legitimate candidates/strip
  // writes must not invalidate the supervisor's already-sealed successor order hashes; the copy
  // still contains the exact same EP900 frontier, preflight stamp, gate baseline and local bytes.
  const exactMaterialize = Object.values(materializedStore.orders).find(order => order.type === "MATERIALIZE_S15_DEFICIENCY_CANDIDATE" && order.inputs?.newOnly === true);
  const exactFrontierPath = materialized.frontierPath;
  const exactFrontierSha = sha(fs.readFileSync(path.join(packageRoot, exactFrontierPath)));
  const postMaterializedManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  const packageEnv = {...packageStageEnv, S15_EXACT_FRONTIER_PATH: exactFrontierPath, S15_EXACT_FRONTIER_SHA256: exactFrontierSha, S15_EXACT_NEW_ONLY_FRONTIER: exactFrontierPath, S15_EXACT_NEW_ONLY_FRONTIER_SHA256: exactFrontierSha, S15_EXACT_SOURCE_WORK_ID: exactMaterialize.inputs.sourceWorkId, S15_EXACT_ALLOCATION_ID: exactMaterialize.inputs.allocationId, S15_EXACT_CANDIDATE_ID: exactMaterialize.inputs.candidateId, S15_EXACT_RECOVERY_ID: exactMaterialize.inputs.recoveryId, S15_EXACT_REVIEW_CONTRACT: "media-review-v4", S15_EXACT_DISPATCH_SUMMARY_PATH: postMaterializedManifest.execution.successorDispatchSummaryPath, S15_EXACT_DISPATCH_SUMMARY_SHA256: postMaterializedManifest.execution.successorDispatchSummarySha256};
  const materializerRun = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/fetch_history_media.mjs"), "--strips", "--episode", fixture.job.episode], {cwd: packageRoot, env: packageEnv, encoding: "utf8"});
  assert.equal(materializerRun.status, 0, `real exact materializer startup failed: ${materializerRun.stderr || materializerRun.stdout}`);
  const exactReviewOrder = Object.values(materializedStore.orders).find(order => order.type === "REVIEW_S15_DEFICIENCY_NEW_ONLY" && order.inputs?.newOnly === true);
  const reviewerEnv = {...packageEnv, S15_EXACT_SOURCE_WORK_ID: exactReviewOrder.inputs.sourceWorkId, S15_EXACT_ALLOCATION_ID: exactReviewOrder.inputs.allocationId, S15_EXACT_CANDIDATE_ID: exactReviewOrder.inputs.candidateId, S15_EXACT_RECOVERY_ID: exactReviewOrder.inputs.recoveryId, S15_EXACT_VERDICT_PATH: `assets/history/_review/fixture-verdict-${exactReviewOrder.inputs.candidateId.replace(/[^A-Za-z0-9._-]/g, "-")}.json`, S15_EXACT_INFERENCE_PROVIDER: exactReviewOrder.inputs.inferenceProvider, S15_EXACT_INFERENCE_MODEL: exactReviewOrder.inputs.inferenceModel, S15_EXACT_INFERENCE_ROUTE: exactReviewOrder.inputs.inferenceRoute, S15_EXACT_INFERENCE_QUALIFICATION_FINGERPRINT: exactReviewOrder.inputs.inferenceQualificationFingerprint};
  const reviewerRun = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.job.episode], {cwd: packageRoot, env: reviewerEnv, encoding: "utf8"});
  assert.equal(reviewerRun.status, 76, `real exact reviewer must defer with closed authority: ${reviewerRun.stderr || reviewerRun.stdout}`);
  assert.match(`${reviewerRun.stderr}\n${reviewerRun.stdout}`, /authorization-required/, "real exact reviewer reaches the scoped authority boundary without network egress");
  const routeSummaryFile = path.join(fixture.root, postMaterializedManifest.execution.successorDispatchSummaryPath);
  const routeSummaryBytes = fs.readFileSync(routeSummaryFile);
  fs.appendFileSync(routeSummaryFile, "\n");
  const routeDrift = runControl();
  assert.equal(routeDrift.status, "s15-source-deficiency-handoff-invalid");
  assert.equal(routeDrift.classification, "qualified-route-seal-drift", "qualified inference route drift fails closed before provider execution");
  fs.writeFileSync(routeSummaryFile, routeSummaryBytes);
  writeJson(fixture.root, "build/runtime/build_delegation.json", activeBuildDelegation);
  const reviewed = runControl();
  assert.equal(reviewed.status, "s15-source-deficiency-reviewed");
  assert.equal(reviewCalls, 7, "review calls are exact and authority-gated");
  const solved = runControl();
  assert.equal(solved.status, "s15-source-deficiency-solver-progressed");
  assert.equal(solverCalls, 1, "one exact solver handoff consumes the admitted edges");
  const solvedManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(solvedManifest.execution.newOnlyFrontierStatus, "solver-complete");
  assert.equal(solvedManifest.execution.solverResult.residualAfter, 6);
  const completedHandoffOrderIds = Object.values(JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8")).orders).filter(order => order.inputs?.newOnly === true).map(order => order.id).sort();
  const afterRestart = runControl();
  assert.equal(afterRestart.status, "s15-source-deficiency-solver-complete", "restart preserves completed exact solver handoff without replay");
  assert.equal(sourceAdapterCalls, 1, "restart does not repeat the bounded source adapter");
  assert.equal(materializationCalls, 7);
  assert.equal(reviewCalls, 7);
  assert.equal(solverCalls, 1);
  const restartedStore = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  assert.deepEqual(Object.values(restartedStore.orders).filter(order => order.inputs?.newOnly === true).map(order => order.id).sort(), completedHandoffOrderIds, "restart does not create duplicate new-only work orders");
  assert.equal(restartedStore.orders[unrelated.id]?.status, "ready", "unrelated S15 work remains outstanding after source successor append");
  const unscopedRestart = reconcileWorkOrders({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId});
  assert.equal(unscopedRestart.orders[unrelated.id]?.status, "ready", "ordinary restart reconciliation keeps unrelated S15 work runnable");
  assert.ok(readyWorkOrders({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId}).some(order => order.id === unrelated.id), "unrelated order remains in the real ready queue after unscoped restart");
  assert.equal(unscopedRestart.orders[unrelated.id]?.inputHashes?.[fixture.summaryPath], unrelatedSummarySha, "unrelated order binds immutable dispatch-summary input, not mutable candidates.json");
  fs.rmSync(packageRoot, {recursive: true, force: true});
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

// Historical exclusion is global across the exact source allocation set.  A
// conflict:any-of query may inspect both alternatives, but an already-seen
// candidate ID/hash on either side can never become a fresh frontier row.
{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  fixture.job.state.terminalRecoveryProgress = {...(fixture.job.state.terminalRecoveryProgress || {}), sourceDeficiencySuccessorCompiledAt: "2026-08-24T00:00:00.000Z", sourceDeficiencySuccessorManifestPath: first.manifestPath, sourceDeficiencySuccessorManifestSha256: first.manifestSha256};
  fs.writeFileSync(jobPath, `${JSON.stringify(fixture.job, null, 2)}\n`);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9913;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  controller.persist = (dir, job, patch) => { job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()}; fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`); };
  const runControl = () => controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  runControl(); runControl(); runControl(); runControl();
  const activated = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  const providers = [...new Set(activated.sourceQueries.map(row => String(row.provider).toLowerCase()))];
  writeJson(fixture.root, "build/runtime/build_delegation.json", {
    schemaVersion: 1, status: "active", delegationId: "build-fixture-source-authority", authorizedBy: "user", authority: "delegated-by-user", approvals: [],
    capabilities: ["production-recovery"], scope: {episode: fixture.job.episode, capabilities: ["production-recovery"]}, expiresAt: "2099-01-01T00:00:00.000Z",
    mediaReviewTransmission: {enabled: true, delegationId: "build-fixture-source-authority", authority: "delegated-by-user", episodeScope: [fixture.job.episode], allowedPurposes: ["targeted-source-replenishment"], allowedProviders: providers, authorizedAt: "2026-08-24T00:00:00.000Z"},
  });
  let sourceCalls = 0;
  controller.executor = {runPackage: call => {
    sourceCalls += 1;
    assert.equal(call.script, "history:candidates");
    const manifestArg = call.args[call.args.indexOf("--s15-deficiency-manifest") + 1];
    const hashArg = call.args[call.args.indexOf("--s15-deficiency-manifest-sha256") + 1];
    assert.equal(hashArg, sha(fs.readFileSync(path.join(fixture.root, manifestArg))));
    // Keep only the exact prior IDs and conflict evidence already present in
    // the fixture; this exercises the global historical identity projection.
    const manifestDoc = JSON.parse(fs.readFileSync(path.join(fixture.root, manifestArg), "utf8"));
    const candidatesDoc = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8"));
    writeJson(fixture.root, `build/runtime/maintenance/source_query_telemetry.${candidatesDoc.producerRunId}.json`, {
      schemaVersion: 1,
      episode: fixture.job.episode,
      stage: "S15",
      producerRunId: candidatesDoc.producerRunId,
      recoveryId: manifestDoc.recoveryId,
      recoveryToken: manifestDoc.recoveryToken,
      manifestPath: manifestArg,
      manifestSha256: hashArg,
      logicalSourceWorkUnits: manifestDoc.sourceQueries.length,
      adapterInvocations: manifestDoc.sourceQueries.length,
      networkRequests: manifestDoc.sourceQueries.length,
      providerResponses: manifestDoc.sourceQueries.length,
      rowsReturned: 0,
      rowsNormalized: 0,
      rowsMaterialized: 0,
      historicalRejects: manifestDoc.sourceQueries.length,
      duplicateRejects: 0,
      freshRows: 0,
      newEligibleSolverEdges: 0,
      dispatchTrace: sourceDispatchTrace(fixture.root, fixture.job.jobId, manifestDoc, hashArg),
    });
    return {ok: true, result: {acquired: true, sourceAdapter: "fixture"}};
  }};
  const noYield = runControl();
  assert.equal(noYield.status, "s15-source-deficiency-no-yield-circuit");
  assert.equal(sourceCalls, 1);
  const receiptPath = path.join(fixture.root, `assets/history/_review/s15_deficiency_source_receipt.${first.manifest.recoveryId}.json`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
  assert.equal(receipt.freshRows.length, 0, "historical candidate IDs/hashes on either conflict side cannot enter the fresh frontier");
  const resultManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(resultManifest.execution.newOnlyFrontierStatus, "circuit-stopped");
  const store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  assert.equal(Object.values(store.orders).filter(order => order.inputs?.newOnly === true).length, 0, "historical-only source results create no materialization/review orders");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

// Materialization is work-conserving across the sealed exact rows. A terminal
// failed sibling is skipped without a new claim/requeue/cache read while all
// independent ready siblings still materialize and alone feed the child review
// frontier/solver order.
{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  fixture.job.state.terminalRecoveryProgress = {...(fixture.job.state.terminalRecoveryProgress || {}), sourceDeficiencySuccessorCompiledAt: "2026-08-24T00:00:00.000Z", sourceDeficiencySuccessorManifestPath: first.manifestPath, sourceDeficiencySuccessorManifestSha256: first.manifestSha256};
  fs.writeFileSync(jobPath, `${JSON.stringify(fixture.job, null, 2)}\n`);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9921;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  controller.persist = (dir, job, patch) => { job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()}; fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`); };
  const runControl = () => controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  runControl(); runControl(); runControl(); runControl();
  const activated = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  const sourceProvider = String(activated.sourceQueries[0].provider).toLowerCase();
  writeJson(fixture.root, "build/runtime/build_delegation.json", {
    schemaVersion: 1, status: "active", delegationId: "build-fixture-work-conserving", authorizedBy: "user", authority: "delegated-by-user", approvals: [],
    capabilities: ["production-recovery"], scope: {episode: fixture.job.episode, capabilities: ["production-recovery"]}, expiresAt: "2099-01-01T00:00:00.000Z",
    mediaReviewTransmission: {enabled: true, delegationId: "build-fixture-work-conserving", authority: "delegated-by-user", episodeScope: [fixture.job.episode], allowedPurposes: ["targeted-source-replenishment"], allowedProviders: [sourceProvider], authorizedAt: "2026-08-24T00:00:00.000Z"},
  });
  let sourceCalls = 0;
  let materializationCalls = 0;
  controller.executor = {runPackage: call => {
    if (call.script === "history:candidates") {
      sourceCalls += 1;
      const manifestArg = call.args[call.args.indexOf("--s15-deficiency-manifest") + 1];
      const manifestSha256 = call.args[call.args.indexOf("--s15-deficiency-manifest-sha256") + 1];
      const manifestDoc = JSON.parse(fs.readFileSync(path.join(fixture.root, manifestArg), "utf8"));
      const candidatesFile = path.join(fixture.root, fixture.candidatesPath);
      const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
      for (const row of manifestDoc.sourceQueries) {
        const allocationId = String(row.allocationId);
        const entry = candidates.items[allocationId] || {mediaType: row.mediaType, candidates: []};
        entry.candidates = [...(entry.candidates || []), {id: `fresh:${row.sourceWorkId}`, mediaType: row.mediaType, sourceWorkId: row.sourceWorkId, queryHash: row.queryHash, sourceKey: `fixture:${row.sourceWorkId}`}];
        candidates.items[allocationId] = entry;
      }
      candidates.batchHash = computeBatchHash(candidates);
      fs.writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);
      const store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
      const byWork = new Map(Object.values(store.orders).map(order => [String(order.inputs?.sourceWorkId || ""), order]));
      const dispatchTrace = manifestDoc.sourceQueries.flatMap(row => [{phase: "provider-bound"}, {phase: "adapter"}].map(phase => ({...phase, requirementId: row.requirementId, sourceWorkId: row.sourceWorkId, provider: row.provider, queryKind: row.queryKind, query: row.query, operation: row.operation, endpoint: row.endpoint, recoveryId: manifestDoc.recoveryId, recoveryToken: manifestDoc.recoveryToken, manifestSha256, workOrderHash: byWork.get(String(row.sourceWorkId))?.immutableHash})));
      writeJson(fixture.root, `build/runtime/maintenance/source_query_telemetry.${candidates.producerRunId}.json`, {schemaVersion: 1, episode: fixture.job.episode, stage: "S15", producerRunId: candidates.producerRunId, recoveryId: manifestDoc.recoveryId, recoveryToken: manifestDoc.recoveryToken, manifestPath: manifestArg, manifestSha256, logicalSourceWorkUnits: manifestDoc.sourceQueries.length, adapterInvocations: manifestDoc.sourceQueries.length, networkRequests: manifestDoc.sourceQueries.length, providerResponses: manifestDoc.sourceQueries.length, rowsReturned: manifestDoc.sourceQueries.length, rowsNormalized: manifestDoc.sourceQueries.length, rowsMaterialized: 0, historicalRejects: 0, duplicateRejects: 0, freshRows: manifestDoc.sourceQueries.length, newEligibleSolverEdges: 0, dispatchTrace});
      return {ok: true, result: {acquired: true, sourceAdapter: "fixture"}};
    }
    if (call.script === "history:strips") {
      materializationCalls += 1;
      const sourceWorkId = String(call.env.S15_EXACT_SOURCE_WORK_ID);
      const candidatesFile = path.join(fixture.root, fixture.candidatesPath);
      const candidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
      let target = null;
      for (const entry of Object.values(candidates.items || [])) target ||= (entry.candidates || []).find(candidate => String(candidate.sourceWorkId || "") === sourceWorkId);
      assert.ok(target, `fixture materialization target exists for ${sourceWorkId}`);
      const relative = `assets/history/_review/work-conserving/${sourceWorkId.replace(/[^A-Za-z0-9._-]/g, "-")}.jpg`;
      const file = path.join(fixture.root, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, Buffer.from(`work-conserving:${target.id}`));
      target.artifactPath = relative;
      target.localPreview = relative;
      fs.writeFileSync(candidatesFile, `${JSON.stringify(candidates, null, 2)}\n`);
      return {ok: true, result: {materialized: true, sourceWorkId}};
    }
    throw new Error(`unexpected work-conserving package ${call.script}`);
  }};
  const dispatched = runControl();
  assert.equal(dispatched.status, "s15-source-deficiency-new-only-frontier-ready");
  const manifestAfterSource = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  const materializationIds = manifestAfterSource.execution.materializationOrderIds;
  assert.equal(materializationIds.length, 7);
  const storeBeforeFailure = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const failedId = materializationIds[1];
  const failedOrderBefore = storeBeforeFailure.orders[failedId];
  claimWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: failedId, owner: "fixture-terminal-owner", recoveryToken: manifestAfterSource.recoveryToken});
  failWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: failedId, owner: "fixture-terminal-owner", recoveryToken: manifestAfterSource.recoveryToken, classification: "fixture-terminal-failure", message: "bounded fixture failure"});
  const storeAfterFailure = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const failedHistoryCount = storeAfterFailure.history.filter(event => event.orderId === failedId).length;
  const materialized = runControl();
  assert.equal(materialized.status, "s15-source-deficiency-materialized", "terminal failed sibling does not block ready siblings");
  assert.equal(materializationCalls, 6, "one terminal failed row is skipped while six independent siblings execute");
  const resultManifest = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(resultManifest.execution.materializationFailures.length, 1);
  assert.deepEqual(resultManifest.execution.materializationFailures[0], {
    orderId: failedId,
    allocationId: failedOrderBefore.inputs.allocationId,
    candidateId: failedOrderBefore.inputs.candidateId,
    sourceWorkId: failedOrderBefore.inputs.sourceWorkId,
    reviewContract: failedOrderBefore.inputs.reviewContract,
    classification: "fixture-terminal-failure",
  });
  assert.equal(resultManifest.execution.reviewOrderIds.length, 6, "review work is projected only for successful materializations");
  const frontier = JSON.parse(fs.readFileSync(path.join(fixture.root, resultManifest.execution.newOnlyFrontierPath), "utf8"));
  assert.equal(frontier.rows.length, 6);
  assert.ok(frontier.rows.every(row => row.allocationId !== failedOrderBefore.inputs.allocationId));
  const successorSummary = JSON.parse(fs.readFileSync(path.join(fixture.root, resultManifest.execution.successorDispatchSummaryPath), "utf8"));
  assert.equal(successorSummary.units.length, 6, "provider-bound summary excludes failed allocation");
  const storeAfter = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const failedOrderAfter = storeAfter.orders[failedId];
  assert.equal(failedOrderAfter.status, "failed");
  assert.equal(storeAfter.history.filter(event => event.orderId === failedId).length, failedHistoryCount, "failed row history is unchanged when skipped on resume");
  const solverOrder = storeAfter.orders[resultManifest.execution.solverOrderId];
  assert.equal(solverOrder.inputs.materializationOrderIds.length, 6, "solver input carries only successful materialization order IDs");
  assert.equal(solverOrder.inputs.materializationFailures.length, 1);
  const materializedCallsBeforeRestart = materializationCalls;
  const restarted = runControl();
  assert.equal(restarted.status, "deferred-source-deficiency-review-transmission-closed");
  assert.equal(materializationCalls, materializedCallsBeforeRestart, "restart does not replay completed or failed materialization");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

// A failed solver row may be persisted as its own continuation pointer by an
// older supervisor revision.  The real handoff must treat that self-pointer as
// stale, create exactly one same-recovery continuation, run it once, and keep a
// restart idempotent.  This fixture never opens a provider/network boundary.
{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  const allocationId = String(first.manifest.sourceQueries[0].allocationId);
  const sourceWorkId = String(first.manifest.sourceQueries[0].sourceWorkId);
  const candidateId = `${allocationId}:self-pointer-fresh`;
  const artifactPath = `assets/history/_review/self-pointer/${candidateId.replace(/[^A-Za-z0-9._-]/g, "-")}.jpg`;
  const artifactFile = path.join(fixture.root, artifactPath);
  fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
  fs.writeFileSync(artifactFile, Buffer.from("self-pointer-fixture-artifact"));
  const artifactHash = sha(fs.readFileSync(artifactFile));
  const candidates = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8"));
  candidates.items[allocationId].candidates.push({id: candidateId, mediaType: "image", contentHash: "d".repeat(64), artifactPath, localPreview: artifactPath, artifactHash});
  candidates.batchHash = computeBatchHash(candidates);
  writeJson(fixture.root, fixture.candidatesPath, candidates);
  const candidatesSha = sha(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath)));
  const routeSha = sha(fs.readFileSync(path.join(fixture.root, fixture.summaryPath)));
  const receiptPath = "assets/history/_review/self-pointer/source-receipt.json";
  const row = {
    allocationId,
    candidateId,
    artifactHash,
    artifactPath,
    sourceWorkId,
    queryHash: String(first.manifest.sourceQueries[0].queryHash),
    reviewContract: "media-review-v4",
    mediaType: "image",
    requestedCapability: "image-semantic",
    sourceProvider: String(first.manifest.sourceQueries[0].provider),
    inferenceProvider: "gemini",
    inferenceModel: "gemini-3.5-flash-lite",
    inferenceRoute: "direct-qualified/gemini-3.5-flash-lite",
    inferenceQualificationFingerprint: "f".repeat(64),
    inferenceAdapterContractVersion: "media-review-v4",
  };
  writeJson(fixture.root, receiptPath, {kind: "fixture-source-receipt", episode: fixture.job.episode, recoveryId: first.manifest.recoveryId, recoveryToken: first.manifest.recoveryToken, frontierDigest: first.manifest.frontierDigest, freshRows: [row]});
  const receiptSha = sha(fs.readFileSync(path.join(fixture.root, receiptPath)));
  const frontierPath = "assets/history/_review/self-pointer/frontier.json";
  const frontier = {
    schemaVersion: 1,
    kind: "s15-deficiency-new-only-review-frontier-v1",
    episode: fixture.job.episode,
    stage: "S15",
    recoveryId: first.manifest.recoveryId,
    recoveryToken: first.manifest.recoveryToken,
    frontierDigest: first.manifest.frontierDigest,
    sourceReceiptPath: receiptPath,
    sourceReceiptSha256: receiptSha,
    resultingCandidatesPath: fixture.candidatesPath,
    resultingCandidatesSha256: candidatesSha,
    resultingBatchHash: candidates.batchHash,
    rows: [row],
    candidateIds: [candidateId],
    sourceWorkIds: [sourceWorkId],
    inferenceRouteSealPath: fixture.summaryPath,
    inferenceRouteSealSha256: routeSha,
    parentDispatchSummaryPath: fixture.summaryPath,
    parentDispatchSummarySha256: routeSha,
    imageCount: 1,
    temporalCount: 0,
    adaptiveWidening: false,
    broadReplayForbidden: true,
  };
  writeJson(fixture.root, frontierPath, frontier);
  const frontierSha = sha(fs.readFileSync(path.join(fixture.root, frontierPath)));
  const solverResultPath = "assets/history/_review/self-pointer/solver-result.json";
  const failedSolver = makeWorkOrder({
    root: fixture.root,
    episode: fixture.job.episode,
    stage: "S15",
    type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
    inputs: {
      batchHash: candidates.batchHash,
      recoveryId: first.manifest.recoveryId,
      recoveryToken: first.manifest.recoveryToken,
      purpose: "targeted-source-replenishment",
      frontierDigest: first.manifest.frontierDigest,
      frontierPath,
      frontierSha256: frontierSha,
      resultingCandidatesSha256: candidatesSha,
      reviewOrderIds: [],
      materializationOrderIds: [],
      solverResultPath,
      newOnly: true,
      broadReplayForbidden: true,
    },
    inputHashes: {},
    dependencies: [],
    allowedCapabilities: ["global-assignment-solver"],
    completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
  });
  ensureWorkOrders({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, recoveryToken: first.manifest.recoveryToken, orders: [failedSolver]});
  claimWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: failedSolver.id, owner: "fixture-self-pointer", recoveryToken: first.manifest.recoveryToken});
  failWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: failedSolver.id, owner: "fixture-self-pointer", recoveryToken: first.manifest.recoveryToken, classification: "media:review:llm", message: "fixture failed solver"});
  const manifest = {
    ...first.manifest,
    status: "source-activated",
    sourceActivation: {...(first.manifest.sourceActivation || {}), status: "activated", transmissionOpened: false, providerCalls: 0},
    sourceAcquisition: {receiptPath, receiptSha256: receiptSha, resultingCandidatesSha256: candidatesSha, resultingBatchHash: candidates.batchHash, providerCalls: 0, transmissionOpened: false},
    execution: {
      ...(first.manifest.execution || {}),
      newOnlyFrontierStatus: "solver-pending",
      newOnlyFrontierPath: frontierPath,
      newOnlyFrontierSha256: frontierSha,
      resultingCandidatesSha256: candidatesSha,
      successorDispatchSummaryPath: fixture.summaryPath,
      successorDispatchSummarySha256: routeSha,
      materializationOrderIds: [],
      materializedRows: [row],
      materializationFailures: [],
      reviewOrderIds: [],
      solverOrderId: failedSolver.id,
      solverContinuationOrderId: failedSolver.id,
      solverPredecessorOrderId: "stale-foreign",
      solverResultPath,
      solverResultSha256: null,
    },
    workOrders: {ids: [failedSolver.id], orderCount: 1, orderDigest: sha(JSON.stringify([failedSolver.id]))},
  };
  writeJson(fixture.root, first.manifestPath, manifest);
  const manifestSha = sha(fs.readFileSync(path.join(fixture.root, first.manifestPath)));
  fixture.job.state.terminalRecoveryProgress = {
    ...(fixture.job.state.terminalRecoveryProgress || {}),
    sourceDeficiencySuccessorManifestPath: first.manifestPath,
    sourceDeficiencySuccessorManifestSha256: manifestSha,
  };
  writeJson(fixture.root, `production/jobs/${fixture.job.jobId}/job.json`, fixture.job);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9951;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  controller.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  };
  let solverCalls = 0;
  controller.executor = {runPackage: call => {
    solverCalls += 1;
    assert.equal(call.script, "media:review:llm");
    assert.equal(call.env.S15_EXACT_SOLVER_ORDER_ID.startsWith("WO-"), true);
    return {ok: true, result: {solverResult: {
      schemaVersion: 1,
      kind: "s15-deficiency-new-only-solver-result-v1",
      recoveryId: first.manifest.recoveryId,
      recoveryToken: first.manifest.recoveryToken,
      frontierDigest: first.manifest.frontierDigest,
      admittedEdgeCount: 1,
      reviewedEdgesOnly: true,
      residualBefore: 1,
      residualAfter: 0,
    }}};
  }};
  const runControl = () => controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  const progressed = runControl();
  assert.equal(progressed.status, "s15-source-deficiency-solver-progressed", `self-pointer is repaired and the exact continuation runs: ${JSON.stringify(progressed)}`);
  assert.equal(solverCalls, 1, "self-pointer repair performs one solver call");
  const afterProgress = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.notEqual(afterProgress.execution.solverContinuationOrderId, failedSolver.id, "self-pointer is never retained as the runnable continuation");
  assert.equal(afterProgress.execution.solverOrderId, afterProgress.execution.solverContinuationOrderId);
  const store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const continuations = Object.values(store.orders).filter(order => order.type === failedSolver.type && order.id !== failedSolver.id && order.inputs?.predecessorSolverOrderId === failedSolver.id);
  assert.equal(continuations.length, 1, "exactly one same-recovery continuation is created");
  assert.equal(continuations[0].inputs.recoveryId, first.manifest.recoveryId);
  assert.equal(continuations[0].inputs.recoveryToken, first.manifest.recoveryToken);
  const restarted = runControl();
  assert.equal(restarted.status, "s15-source-deficiency-solver-complete", "restart preserves the completed continuation");
  assert.equal(solverCalls, 1, "restart does not replay the solver");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

// A pre-egress exact-review contract failure is a same-recovery control-plane
// repair, not permission to replay the source frontier.  Replace only the
// failed review and its reviewed-edges-only solver once; preserve the failed
// rows as immutable history, keep completed siblings untouched, and make a
// second supervisor boundary unable to manufacture another retry.
{
  const fixture = writeFixture();
  const first = compileS15SolverSourceDeficiencySuccessor(fixture);
  const jobDir = path.join(fixture.root, "production/jobs", fixture.job.jobId);
  const jobPath = path.join(jobDir, "job.json");
  const source = first.manifest.sourceQueries[0];
  const allocationId = String(source.allocationId);
  const candidates = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath), "utf8"));
  const candidate = candidates.items[allocationId].candidates[0];
  const candidateId = String(candidate.id);
  const artifactPath = `assets/history/_review/pre-egress-retry/${candidateId.replace(/[^A-Za-z0-9._-]/g, "-")}.jpg`;
  const artifactFile = path.join(fixture.root, artifactPath);
  fs.mkdirSync(path.dirname(artifactFile), {recursive: true});
  fs.writeFileSync(artifactFile, Buffer.from("pre-egress-retry-fixture-artifact"));
  const artifactHash = sha(fs.readFileSync(artifactFile));
  candidate.artifactPath = artifactPath;
  candidate.localPreview = artifactPath;
  candidate.artifactHash = artifactHash;
  // Artifact-only fields are intentionally outside computeBatchHash's
  // immutable sourcing payload, so the current batch identity is unchanged.
  assert.equal(computeBatchHash(candidates), candidates.batchHash);
  writeJson(fixture.root, fixture.candidatesPath, candidates);
  const candidatesSha = sha(fs.readFileSync(path.join(fixture.root, fixture.candidatesPath)));
  const routeSha = sha(fs.readFileSync(path.join(fixture.root, fixture.summaryPath)));
  const row = {
    allocationId,
    candidateId,
    artifactHash,
    artifactPath,
    sourceWorkId: String(source.sourceWorkId),
    queryHash: String(source.queryHash),
    reviewContract: "media-review-v4",
    mediaType: "image",
    requestedCapability: "image-semantic",
    sourceProvider: String(source.provider),
    inferenceProvider: "gemini",
    inferenceModel: "gemini-3.5-flash-lite",
    inferenceRoute: "direct-qualified/gemini-3.5-flash-lite",
    inferenceQualificationFingerprint: "f".repeat(64),
    inferenceActualResolvedProvider: "gemini",
    inferenceActualResolvedModel: "gemini-3.5-flash-lite",
    inferenceActualQualificationFingerprint: "f".repeat(64),
    inferenceAdapterContractVersion: "media-review-v4",
    inferenceRouteSealPath: fixture.summaryPath,
    inferenceRouteSealSha256: routeSha,
  };
  const receiptPath = "assets/history/_review/pre-egress-retry/source-receipt.json";
  writeJson(fixture.root, receiptPath, {
    kind: "fixture-source-receipt",
    episode: fixture.job.episode,
    recoveryId: first.manifest.recoveryId,
    recoveryToken: first.manifest.recoveryToken,
    frontierDigest: first.manifest.frontierDigest,
    freshRows: [row],
  });
  const receiptSha = sha(fs.readFileSync(path.join(fixture.root, receiptPath)));
  const frontierPath = "assets/history/_review/pre-egress-retry/frontier.json";
  const frontier = {
    schemaVersion: 1,
    kind: "s15-deficiency-new-only-review-frontier-v1",
    episode: fixture.job.episode,
    stage: "S15",
    recoveryId: first.manifest.recoveryId,
    recoveryToken: first.manifest.recoveryToken,
    frontierDigest: first.manifest.frontierDigest,
    sourceReceiptPath: receiptPath,
    sourceReceiptSha256: receiptSha,
    resultingCandidatesPath: fixture.candidatesPath,
    resultingCandidatesSha256: candidatesSha,
    resultingBatchHash: candidates.batchHash,
    rows: [row],
    candidateIds: [candidateId],
    sourceWorkIds: [source.sourceWorkId],
    inferenceRouteSealPath: fixture.summaryPath,
    inferenceRouteSealSha256: routeSha,
    parentDispatchSummaryPath: fixture.summaryPath,
    parentDispatchSummarySha256: routeSha,
    successorDispatchSummaryPath: fixture.summaryPath,
    successorDispatchSummarySha256: routeSha,
    imageCount: 1,
    temporalCount: 0,
    adaptiveWidening: false,
    broadReplayForbidden: true,
  };
  writeJson(fixture.root, frontierPath, frontier);
  const frontierSha = sha(fs.readFileSync(path.join(fixture.root, frontierPath)));
  const inputHashes = {
    [fixture.candidatesPath]: candidatesSha,
    [frontierPath]: frontierSha,
    [receiptPath]: receiptSha,
    [fixture.summaryPath]: routeSha,
  };
  const reviewOrder = makeWorkOrder({
    root: fixture.root,
    episode: fixture.job.episode,
    stage: "S15",
    type: "REVIEW_S15_DEFICIENCY_NEW_ONLY",
    inputs: {
      batchHash: candidates.batchHash,
      recoveryId: first.manifest.recoveryId,
      recoveryToken: first.manifest.recoveryToken,
      purpose: "candidate-review",
      frontierDigest: first.manifest.frontierDigest,
      ...row,
      newOnly: true,
    },
    inputHashes,
    dependencies: [],
    allowedCapabilities: ["multimodal-review"],
    completionContract: {
      validation: "media-review-v4",
      exactFrontierRequired: true,
      sourceWorkId: row.sourceWorkId,
      artifactHash,
      inferenceProvider: row.inferenceProvider,
      inferenceModel: row.inferenceModel,
      inferenceRoute: row.inferenceRoute,
      qualificationFingerprint: row.inferenceQualificationFingerprint,
    },
    attemptPolicy: {maxAttempts: 1},
  });
  const solverResultPath = "assets/history/_review/pre-egress-retry/solver-result.json";
  const solverOrder = makeWorkOrder({
    root: fixture.root,
    episode: fixture.job.episode,
    stage: "S15",
    type: "SOLVE_S15_DEFICIENCY_NEW_ONLY",
    inputs: {
      batchHash: candidates.batchHash,
      recoveryId: first.manifest.recoveryId,
      recoveryToken: first.manifest.recoveryToken,
      purpose: "targeted-source-replenishment",
      frontierDigest: first.manifest.frontierDigest,
      frontierPath,
      frontierSha256: frontierSha,
      resultingCandidatesSha256: candidatesSha,
      reviewOrderIds: [reviewOrder.id],
      materializationOrderIds: [],
      solverResultPath,
      newOnly: true,
      broadReplayForbidden: true,
    },
    inputHashes,
    dependencies: [reviewOrder.id],
    allowedCapabilities: ["global-assignment-solver"],
    completionContract: {validation: "s15-deficiency-new-only-solver-v1", exactFrontierRequired: true, reviewedEdgesOnly: true, broadReplayForbidden: true},
  });
  ensureWorkOrders({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, recoveryToken: first.manifest.recoveryToken, orders: [reviewOrder, solverOrder]});
  claimWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: reviewOrder.id, owner: "fixture-pre-egress", recoveryToken: first.manifest.recoveryToken});
  failWorkOrder({root: fixture.root, episode: fixture.job.episode, jobId: fixture.job.jobId, id: reviewOrder.id, owner: "fixture-pre-egress", recoveryToken: first.manifest.recoveryToken, classification: "nonretryable", message: "media:review:llm exit: exit 3"});
  let store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  assert.equal(store.orders[solverOrder.id].status, "ready", "failed exact review leaves the reviewed-edges-only solver ready");
  const manifest = {
    ...first.manifest,
    status: "source-activated",
    current: {...first.manifest.current, candidatesSha256: candidatesSha},
    solverProof: {...first.manifest.solverProof, candidatesSha256: candidatesSha},
    sourceActivation: {...(first.manifest.sourceActivation || {}), status: "activated", transmissionOpened: false, providerCalls: 0},
    sourceAcquisition: {receiptPath, receiptSha256: receiptSha, resultingCandidatesSha256: candidatesSha, resultingBatchHash: candidates.batchHash, providerCalls: 0, transmissionOpened: false},
    execution: {
      ...(first.manifest.execution || {}),
      newOnlyFrontierStatus: "solver-pending",
      newOnlyFrontierPath: frontierPath,
      newOnlyFrontierSha256: frontierSha,
      resultingCandidatesSha256: candidatesSha,
      successorDispatchSummaryPath: fixture.summaryPath,
      successorDispatchSummarySha256: routeSha,
      materializationOrderIds: [],
      materializedRows: [row],
      materializationFailures: [],
      reviewOrderIds: [reviewOrder.id],
      solverOrderId: solverOrder.id,
      solverResultPath,
      solverResultSha256: null,
    },
    // This focused handoff fixture exposes only the already-materialized
    // review/solver continuation; source/reconcile predecessors are immutable
    // history and must not become a runnable control order here.
    workOrders: {ids: [reviewOrder.id, solverOrder.id].sort(), orderCount: 2, orderDigest: sha(JSON.stringify([reviewOrder.id, solverOrder.id].sort()))},
  };
  writeJson(fixture.root, first.manifestPath, manifest);
  const manifestSha = sha(fs.readFileSync(path.join(fixture.root, first.manifestPath)));
  fixture.job.state.terminalRecoveryProgress = {
    ...(fixture.job.state.terminalRecoveryProgress || {}),
    sourceDeficiencySuccessorManifestPath: first.manifestPath,
    sourceDeficiencySuccessorManifestSha256: manifestSha,
  };
  writeJson(fixture.root, `production/jobs/${fixture.job.jobId}/job.json`, fixture.job);
  const controller = Object.create(AutopilotSupervisor.prototype);
  controller.root = fixture.root;
  controller.processId = 9952;
  controller.timestamp = () => "2026-08-24T00:00:00.000Z";
  controller.persist = (dir, job, patch) => {
    job.state = {...(job.state || {}), ...patch, updatedAt: controller.timestamp(), heartbeatAt: controller.timestamp()};
    fs.writeFileSync(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`);
  };
  let providerCalls = 0;
  controller.executor = {runPackage: () => { providerCalls += 1; throw new Error("provider must not run during retry projection"); }};
  const runControl = () => controller.executeS15SolverSourceDeficiencyDag({dir: jobDir, job: JSON.parse(fs.readFileSync(jobPath, "utf8"))});
  const rebound = runControl();
  assert.equal(rebound.status, "s15-source-deficiency-review-retry-created", `one exact pre-egress retry is created: ${JSON.stringify(rebound)}`);
  assert.equal(providerCalls, 0, "retry projection performs no provider/network call");
  const afterRebound = JSON.parse(fs.readFileSync(path.join(fixture.root, first.manifestPath), "utf8"));
  assert.equal(afterRebound.execution.reviewOrderIds.length, 1);
  assert.notEqual(afterRebound.execution.reviewOrderIds[0], reviewOrder.id);
  assert.equal(afterRebound.execution.solverOrderId, rebound.solverOrderId);
  assert.equal(afterRebound.execution.newOnlyFrontierStatus, "review-pending");
  store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  const retryReview = store.orders[rebound.reviewOrderId];
  const retrySolver = store.orders[rebound.solverOrderId];
  assert.ok(retryReview && retryReview.inputs.retryOf === reviewOrder.id && retryReview.inputs.singleBoundedRetry === true);
  assert.ok(retrySolver && retrySolver.inputs.retryOf === solverOrder.id && retrySolver.inputs.singleBoundedContinuation === true);
  assert.equal(store.orders[reviewOrder.id].status, "failed", "failed predecessor remains immutable history");
  assert.equal(store.orders[solverOrder.id].status, "failed", "old runnable solver is terminalized before pointer replacement");
  const retryCount = Object.values(store.orders).filter(order => order.inputs?.retryOf === reviewOrder.id).length;
  assert.equal(retryCount, 1, "exactly one review retry exists");
  const second = runControl();
  assert.equal(second.status, "deferred-source-deficiency-review-transmission-closed", "restart sees the one retry but cannot manufacture another while authority is closed");
  assert.equal(providerCalls, 0);
  store = JSON.parse(fs.readFileSync(path.join(fixture.root, "production/jobs", fixture.job.jobId, "work_orders.json"), "utf8"));
  assert.equal(Object.values(store.orders).filter(order => order.inputs?.retryOf === reviewOrder.id).length, 1, "restart does not duplicate the bounded retry");
  fs.rmSync(fixture.root, {recursive: true, force: true});
}

console.log("test_s15_source_deficiency_eligibility: PASS (exact parent rehash, six residual/conflict proof, seven requirements, fresh deterministic identity, legacy/stale fail-closed)");
