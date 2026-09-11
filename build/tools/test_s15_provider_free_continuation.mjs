#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, exactS15SolverResidualProjection, s15ExactProviderFreeContinuationEligibility} from "./lib/autopilot_supervisor.mjs";
import {loadWorkOrderStore, readyWorkOrders, syncS15WorkOrders} from "./lib/work_orders.mjs";

const batchHash = "bb48198d7fac97753a44bdd61dbb61d84e628385943b3272360e65d325e114bc";
const recoveryId = "S15R-EP002-bb48198d-8539db52-6ddc62bc";
const frontierDigest = "6ddc62bcc3ef8b6d1ff6014f8f3c5b8e6c9da273f55a0f9fa79a2af64beb6688";
const recoveryToken = "s15-recovery-provider-free-fixture";
const allocationId = "provider-free-fixture";
const candidateId = "library:provider-free-fixture";
const reviewContract = "s15-image-semantic-v1:fixture";
const artifactHash = crypto.createHash("sha256").update("fixture-artifact").digest("hex");

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
}
function sha(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function pairDigest() { return sha(JSON.stringify([`${allocationId}\u0000${candidateId}`])); }
function fixture({evidence = true, excluded = false, count = 0, mutateIdentity = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-provider-free-"));
  const summary = {
    schemaVersion: 1,
    kind: "s15-exact-dispatch-summary",
    status: "read-only-plan",
    episode: "EP002",
    stage: "S15",
    batchHash,
    recoveryId: mutateIdentity ? "foreign-recovery" : recoveryId,
    frontierDigest,
    counts: {unitsActuallyRequiringNewExternalInference: count},
    units: [{
      allocationIds: [allocationId], candidateId, reviewContract, artifactHash,
      capability: "image-semantic", modality: "image",
      evidenceSources: evidence ? ["selection-candidate-verdict"] : [],
      evidenceValidation: {admissible: evidence, temporalProvenanceAdmissible: true, errors: []},
      verifierExcluded: excluded,
    }],
  };
  const summaryText = `${JSON.stringify(summary, null, 2)}\n`;
  write(root, "build/runtime/maintenance/s15_exact_dispatch_summary.json", summaryText);
  const exclusion = excluded ? {
    schemaVersion: 1, episode: "EP002", batchHash,
    entries: [{schemaVersion: 1, allocationId, candidateId, artifactHash, reviewContract, status: "active", reason: "verifier-contract-failure"}],
  } : {schemaVersion: 1, episode: "EP002", batchHash, entries: []};
  write(root, "assets/history/_review/selections.json", {batchHash, verifierExclusions: exclusion});
  const manifest = {
    schemaVersion: 1, kind: "s15-exact-recovery-continuation", status: "activated", episode: "EP002", stage: "S15",
    purpose: "candidate-review", batchHash, recoveryId, recoveryToken, frontierDigest,
    source: {selections: "assets/history/_review/selections.json"},
    queues: {ambiguousReview: [{allocationId, candidateIds: [candidateId]}], actionWindow: []},
    exactFrontier: {
      kind: "s15-exact-dispatch-summary-seal-v1",
      summaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json",
      summarySha256: sha(summaryText), pairDigest: pairDigest(), pairCount: 1,
      allocationIds: [allocationId], capabilityCounts: {"image-semantic": 1},
    },
  };
  return {root, manifest};
}

function leasedSupervisor(state, options = {}) {
  const supervisor = new AutopilotSupervisor({root: state.root, ...options});
  assert.equal(
    supervisor.acquireLease(state.jobDir, state.job, {leaseTimeoutSeconds: 30}),
    true,
    "direct exact S15 fixture must own the canonical supervisor lease before mutating durable state",
  );
  return supervisor;
}
function exactDagFixture() {
  const base = fixture();
  const jobId = "s15-provider-free-dag-fixture";
  const manifestPath = "assets/history/_review/typed_review_gap_recovery.successor.json";
  const boundRow = {
    ...base.manifest.queues.ambiguousReview[0],
    mediaType: "image",
    artifacts: [{candidateId, path: "assets/history/_review/previews/provider-free-fixture.jpg", sha256: artifactHash}],
    reviewBindings: [{candidateId, reviewContract, artifactHash, artifactPath: "assets/history/_review/previews/provider-free-fixture.jpg"}],
  };
  write(base.root, "assets/history/_review/previews/provider-free-fixture.jpg", "fixture-artifact");
  base.manifest.queues = {ambiguousReview: [boundRow], actionWindow: []};
  write(base.root, manifestPath, base.manifest);
  const jobDir = path.join(base.root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  const job = {
    episode: "EP002",
    jobId,
    state: {
      status: "claimed",
      terminalRecoveryProgress: {manifestPath},
      terminalRecovery: {manifestPath},
    },
  };
  const identity = {batchHash, recoveryId, recoveryToken, purpose: "candidate-review", frontierDigest};
  syncS15WorkOrders({
    root: base.root,
    episode: "EP002",
    jobId,
    batchHash,
    queues: {ambiguousReview: [boundRow], actionWindow: []},
    frontierPairs: [],
    sourceRefreshRows: [],
    ...identity,
  });
  return {...base, jobId, jobDir, manifestPath, job, identity};
}

{
  const {root, manifest} = fixture();
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, true, "fully evidenced exact continuation proceeds without transmission authority");
  assert.equal(result.counts.activeMissingUnits, 0, "provider-free gate has no active missing units");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({evidence: false, count: 1});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, false, "an active exact unit remains transmission-deferred");
  assert.match(result.reason, /requires external inference|active or inadmissible/, "active exact unit has a typed provider-free rejection");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({evidence: false, excluded: true});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, true, `a canonical exact-edge exclusion drains provider work without transmission: ${JSON.stringify(result)}`);
  assert.equal(result.counts.excludedUnits, 1, "canonical exclusion is counted in the drained scope");
  fs.rmSync(root, {recursive: true, force: true});
}
{
  const {root, manifest} = fixture({mutateIdentity: true});
  const result = s15ExactProviderFreeContinuationEligibility({root, manifest});
  assert.equal(result.eligible, false, "foreign summary identity fails closed");
  assert.match(result.reason, /identity|stale/, "foreign summary has a typed identity failure");
  fs.rmSync(root, {recursive: true, force: true});
}

// A drained exact continuation must execute only its typed DAG.  An incomplete provider-free
// solver is a durable exact residual; it must not fall through to RUN_STAGE_WORKFLOW, gap
// widening, or the historical verifier, and a restart must not replay the solver call.
{
  const state = exactDagFixture();
  const calls = [];
  const executor = {
    runPackage({script}) {
      calls.push(script);
      if (script === "media:review:llm") {
        const selections = JSON.parse(fs.readFileSync(path.join(state.root, "assets", "history", "_review", "selections.json"), "utf8"));
        selections.assignmentState = {
          status: "INCOMPLETE",
          unresolved: [allocationId, "outside-exact-frontier"],
          unresolvedDetails: {
            [allocationId]: {reason: "review_not_completed"},
            "outside-exact-frontier": {reason: "assignment_conflict"},
          },
        };
        write(state.root, "assets/history/_review/selections.json", selections);
        return {ok: false, error: "fixture solver residual"};
      }
      if (script === "history:review") return {ok: false, error: "history verifier must not run for an incomplete exact solve"};
      return {ok: true};
    },
  };
  const supervisor = leasedSupervisor(state, {executor, instanceId: "fixture-exact"});
  const first = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(first.status, "deferred-exact-solver-residual", "incomplete exact solver parks a typed residual");
  assert.deepEqual(calls, ["media:review:llm"], "incomplete exact continuation makes one bounded solver call only");
  assert.deepEqual(first.exactSolverResidual.unresolved, [allocationId, "outside-exact-frontier"].sort(), "full solver residual is preserved");
  assert.deepEqual(first.exactSolverResidual.residualNames, [allocationId], "only in-seal residual is projected for exact continuation");
  assert.deepEqual(first.exactSolverResidual.outOfScopeNames, ["outside-exact-frontier"], "out-of-scope residual is typed without widening");
  const after = loadWorkOrderStore({root: state.root, episode: "EP002", jobId: state.jobId});
  assert.equal(Object.values(after.orders).some(order => order.type === "RUN_STAGE_WORKFLOW"), false, "exact provider-free path does not create a generic workflow order");
  assert.equal(Object.values(after.orders).find(order => order.type === "SOLVE_S15_ASSIGNMENT")?.failure?.classification, "exact-solver-residual", "solver residual is typed on the exact SOLVE order");
  assert.equal(readyWorkOrders({root: state.root, episode: "EP002", jobId: state.jobId, activeBatchHash: batchHash}).some(order => order.type === "RETRY_S15_SOLVER_RESIDUAL"), true, "solver residual continuation is immediately runnable");
  assert.equal(after.history.some(event => event.event === "claimed" && event.orderId.includes("RUN_STAGE_WORKFLOW")), false, "generic workflow claims remain absent");
  const restarted = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(restarted.status, "deferred-exact-solver-circuit", "identical residual circuits without replay amplification");
  assert.equal(calls.includes("history:review"), false, "restart never invokes the historical verifier while the residual remains incomplete");
  assert.equal(calls.filter(script => script === "media:review:llm").length, 1, "identical residual restart makes no second solver call");
  const third = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(third.status, "exact-dag-not-runnable", "circuited residual has no implicit generic replay");
  fs.rmSync(state.root, {recursive: true, force: true});
}

// Activated successors produced before tuple propagation are upgraded by the supervisor into a
// fresh-token exact DAG. The old manifest/order identity remains history; no runtime hand edit or
// provider call is needed to make the 4-tuple-bound successor runnable.
{
  const state = exactDagFixture();
  state.manifest.queues.ambiguousReview[0].reviewBindings = [];
  write(state.root, state.manifestPath, state.manifest);
  const oldStore = loadWorkOrderStore({root: state.root, episode: "EP002", jobId: state.jobId});
  const oldReview = Object.values(oldStore.orders).find(order => order.type === "REVIEW_IMAGE_FRONTIER");
  oldReview.inputs.reviewBindings = [];
  write(state.root, `production/jobs/${state.jobId}/work_orders.json`, oldStore);
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: false, error: "fixture stops after rebind"}; }}, instanceId: "fixture-rebind"});
  const rebound = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(rebound.status, "exact-dag-rebound", `legacy no-binding successor is canonically rebound: ${JSON.stringify(rebound)}`);
  assert.deepEqual(calls, [], "binding rebind is provider-free");
  assert.notEqual(rebound.recoveryToken, recoveryToken, "rebind publishes a fresh recovery token");
  assert.equal(state.job.state.terminalRecoveryHistory.at(-1).recoveryToken, recoveryToken, "rebind preserves the old token in terminal history");
  const reboundManifest = JSON.parse(fs.readFileSync(path.join(state.root, rebound.manifestPath), "utf8"));
  assert.equal(reboundManifest.queues.ambiguousReview[0].reviewBindings.length, 1, "rebound manifest carries the exact review tuple");
  const reboundStore = loadWorkOrderStore({root: state.root, episode: "EP002", jobId: state.jobId});
  const reboundOrder = Object.values(reboundStore.orders).find(order => order.inputs?.recoveryToken === rebound.recoveryToken && order.type === "REVIEW_IMAGE_FRONTIER");
  assert.equal(reboundOrder.inputs.reviewBindings.length, 1, "rebound work order carries the exact review tuple");
  const resumed = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, {...state.identity, recoveryToken: rebound.recoveryToken});
  assert.notEqual(resumed.status, "exact-review-evidence-invalid", "rebound exact DAG passes tuple projection");
  assert.deepEqual(calls, ["media:review:llm"], "only bounded solver work follows the provider-free rebind");
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = exactDagFixture();
  state.manifest.queues.ambiguousReview[0].reviewBindings = [];
  write(state.root, state.manifestPath, state.manifest);
  const before = fs.readFileSync(path.join(state.root, "production", "jobs", state.jobId, "work_orders.json"), "utf8");
  state.job.state.terminalRecoveryProgress = {
    ...state.job.state.terminalRecoveryProgress,
    rebindPending: true,
    rebindToken: "s15-recovery-rebind-foreign",
    rebindManifestPath: "../outside.json",
    rebindSourceManifestSha256: "0".repeat(64),
    rebindSourceBatchHash: batchHash,
    rebindSourceRecoveryId: recoveryId,
    rebindSourceRecoveryToken: recoveryToken,
    rebindSourcePurpose: "candidate-review",
    rebindSourceFrontierDigest: frontierDigest,
  };
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: "fixture-foreign-pending"});
  const result = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(result.classification, "exact-review-binding-rebind-pending-invalid", "foreign pending marker fails closed");
  assert.deepEqual(calls, [], "foreign pending marker makes zero provider calls");
  assert.equal(fs.readFileSync(path.join(state.root, "production", "jobs", state.jobId, "work_orders.json"), "utf8"), before, "foreign pending marker makes zero work-order mutations");
  assert.equal(fs.existsSync(path.join(state.root, "assets", "history", "_review", "outside.json")), false, "foreign pending marker cannot write outside the canonical rebound path");
  fs.rmSync(state.root, {recursive: true, force: true});
}

// A foreign successor manifest is not a continuation of the sealed DAG.  The exact branch must
// return before claiming even its reconcile order, leaving the stale scope fail-closed.
{
  const state = exactDagFixture();
  const foreign = {...state.manifest, recoveryId: "S15R-EP002-foreign-recovery"};
  write(state.root, state.manifestPath, foreign);
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: "fixture-foreign"});
  const result = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(result.status, "exact-dag-not-runnable", "foreign exact scope fails closed before DAG execution");
  assert.equal(result.classification, "exact-manifest-identity-mismatch", "foreign exact scope has a typed identity failure");
  assert.deepEqual(calls, [], "foreign exact scope makes no provider or verifier calls");
  const store = loadWorkOrderStore({root: state.root, episode: "EP002", jobId: state.jobId});
  assert.equal(store.history.some(event => event.event === "claimed"), false, "foreign exact scope makes zero work-order claims");
  fs.rmSync(state.root, {recursive: true, force: true});
}

for (const mismatch of ["artifactHash", "reviewContract"]) {
  const state = exactDagFixture();
  const store = loadWorkOrderStore({root: state.root, episode: "EP002", jobId: state.jobId});
  const review = Object.values(store.orders).find(order => order.type === "REVIEW_IMAGE_FRONTIER");
  review.inputs.reviewBindings[0][mismatch] = mismatch === "artifactHash" ? "b".repeat(64) : "foreign-review-contract";
  write(state.root, `production/jobs/${state.jobId}/work_orders.json`, store);
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: `fixture-${mismatch}`});
  const result = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(result.status, "exact-review-evidence-invalid", `${mismatch} mismatch fails closed at the exact review boundary`);
  assert.deepEqual(calls, [], `${mismatch} mismatch makes zero provider/verifier calls`);
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = exactDagFixture();
  write(state.root, "assets/history/_review/previews/provider-free-fixture.jpg", "fixture-artifact-byte-drift");
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: "fixture-artifact-drift"});
  const result = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(result.status, "exact-review-evidence-invalid", "artifact byte drift fails closed before provider-free reuse");
  assert.deepEqual(calls, [], "artifact byte drift makes zero provider/verifier calls");
  fs.rmSync(state.root, {recursive: true, force: true});
}

{
  const state = exactDagFixture();
  const selections = JSON.parse(fs.readFileSync(path.join(state.root, "assets", "history", "_review", "selections.json"), "utf8"));
  selections.batchHash = "foreign-batch";
  selections.assignmentState = {status: "INCOMPLETE", unresolved: [allocationId], candidateBatchHash: "foreign-batch"};
  write(state.root, "assets/history/_review/selections.json", selections);
  const projected = exactS15SolverResidualProjection({root: state.root, manifest: state.manifest});
  assert.equal(projected.eligible, false, "foreign selection batch cannot project a solver residual");
  assert.match(projected.reason, /foreign candidate batch/, "foreign selection projection has a typed batch failure");
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: "fixture-foreign-selection"});
  const result = supervisor.executeExactS15ProviderFreeContinuation({id: "S15"}, state.job, state.jobDir, state.identity);
  assert.equal(result.classification, "exact-selection-batch-mismatch", "foreign selection checkpoint fails closed before the exact DAG");
  assert.deepEqual(calls, [], "foreign selection checkpoint makes zero provider/verifier calls");
  fs.rmSync(state.root, {recursive: true, force: true});
}

// A sealed summary hash drift is distinct from an active missing frontier: it is stale control
// plane evidence and must not authorize generic workflow synchronization or network execution.
{
  const state = exactDagFixture();
  const summaryPath = path.join(state.root, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
  fs.appendFileSync(summaryPath, "\n");
  state.manifest.status = "activated";
  write(state.root, state.manifestPath, state.manifest);
  const manifestFile = path.join(state.root, state.manifestPath);
  const manifestSha256 = crypto.createHash("sha256").update(fs.readFileSync(manifestFile)).digest("hex");
  write(state.root, "build/config/llm_routing.json", {ceilings: {productionCeiling: "cheap"}});
  state.job.state.terminalRecovery = {reason: "bounded S15 exact recovery continuation", manifestPath: state.manifestPath, batchHash, recoveryId, recoveryToken, purpose: "candidate-review", frontierDigest};
  state.job.state.terminalRecoveryProgress = {activatedAt: "2026-08-24T00:00:00.000Z", manifestPath: state.manifestPath, manifestSha256, batchHash, recoveryId, recoveryToken, purpose: "candidate-review", frontierDigest};
  const calls = [];
  const supervisor = leasedSupervisor(state, {executor: {runPackage({script}) { calls.push(script); return {ok: true}; }}, instanceId: "fixture-stale-summary"});
  const result = supervisor.executeWorkflow({id: "S15", persistentSupervisor: {workflow: [{id: "legacy-history", kind: "verifier", packageScript: "history:review"}]}}, state.job, state.jobDir, {costPolicy: "build/config/llm_routing.json", reasoning: {tier: "cheap", codexModel: "gpt-5.4"}});
  assert.equal(result.classification, "exact-continuation-not-drained", "stale sealed summary is typed before execution");
  assert.deepEqual(calls, [], "stale sealed summary makes zero provider/verifier calls");
  fs.rmSync(state.root, {recursive: true, force: true});
}

console.log("test_s15_provider_free_continuation: PASS");
