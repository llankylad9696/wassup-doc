#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  s15SolverSourceDeficiencyEligibility,
} from "./lib/autopilot_supervisor.mjs";
import {
  S15_DEFICIENCY_SUCCESSOR_CONFLICT_HASH,
  S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
  s15DeficiencySuccessorConflictCore,
} from "./lib/s15_deficiency_successor.mjs";

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const writeFixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-deficiency-eligibility-"));
  const batchHash = "b".repeat(64);
  const parentRecoveryId = "S15R-EP002-parent-recovery-identity";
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
    mediaType: "image",
    mustShow: [name],
    mustAvoid: ["unrelated subject"],
    visualIntent: `exact visual requirement for ${name}`,
    candidates: [{id: `${name}:prior`, mediaType: "image", contentHash: sha(`prior-${name}`)}],
  });
  const candidates = {
    schemaVersion: 2,
    episode: "EP002",
    batchHash,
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
  const assignmentDetails = Object.fromEntries(unresolved.map(name => [name, {reason: "review_not_completed", detail: "fixture"}]));
  const selections = {
    schemaVersion: 2,
    episode: "EP002",
    batchHash,
    assignmentState: {
      status: "INCOMPLETE",
      candidateBatchHash: batchHash,
      solverStatus: "SEMANTIC_PASS_GRAPH_INFEASIBLE",
      unresolved,
      unresolvedDetails: assignmentDetails,
      bindingBeats: [{beat: s15DeficiencySuccessorConflictCore.right.allocationId}],
    },
    verifierExclusions: {schemaVersion: 1, episode: "EP002", batchHash, entries: []},
  };
  writeJson(root, candidatesPath, candidates);
  writeJson(root, selectionsPath, selections);
  const summary = {
    schemaVersion: 1,
    kind: "s15-exact-dispatch-summary-seal-v1",
    status: "read-only-plan",
    episode: "EP002",
    stage: "S15",
    batchHash,
    recoveryId: parentRecoveryId,
    frontierDigest,
    units: [],
    transmissionOpened: false,
    providerCalls: 0,
  };
  writeJson(root, summaryPath, summary);
  const summarySha256 = sha(fs.readFileSync(path.join(root, summaryPath)));
  const manifest = {
    schemaVersion: 1,
    kind: "s15-exact-recovery-continuation",
    status: "activated",
    episode: "EP002",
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
    episode: "EP002",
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

console.log("test_s15_source_deficiency_eligibility: PASS (exact parent rehash, six residual/conflict proof, seven requirements, fresh deterministic identity, legacy/stale fail-closed)");
