#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {admitS15RestoredResidualVerdict, buildS15RestoredResidualExecutionBridge, persistAdmittedS15RestoredResidualVerdict, persistS15RestoredResidualExecutionSeal} from "./lib/s15_restored_residual_execution_bridge.mjs";
import {validateS15ProviderDispatchBoundary, validateS15ResolvedProvider} from "./lib/s15_provider_dispatch_boundary.mjs";
import {filterGeminiKeyBucketPairs, geminiBucketSetDigest, geminiConfiguredKeyBucketPairs} from "./lib/llm_client.mjs";
import {closeLedger, lookupLedgerVerdict, lookupLedgerVerdictsByContent} from "./lib/media_review_ledger.mjs";
const {DatabaseSync} = await import("node:sqlite");
import {buildS15RestoredResidualPlan} from "./lib/s15_restored_residual_plan.mjs";
import {buildReviewAdmissibilityManifest, buildReviewExecutionManifest, buildSelectionProjectionManifest, executionContractSha256, reviewAdmissibilityContractSha256, selectionProjectionSha256} from "./lib/review_contract_identity.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-bridge-"));
const priorDataDir = process.env.WASSUP_DOC_DATA_DIR;
try {
process.env.WASSUP_DOC_DATA_DIR = path.join(root, ".ledger");
const ledgerDbPath = path.join(root, ".ledger", "media-knowledge", "ledger.sqlite3");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
write(".env", "GEMINI_API_KEY=fixture-key\n");
const fixtureBucket = geminiConfiguredKeyBucketPairs({GEMINI_API_KEY:"fixture-key"})[0].bucketId;
const artifact = write("assets/a.jpg", "fixture-image");
const artifactHash = hash(artifact);
const contract = "a".repeat(64);
const fixtureEpisode = "FIXTURE_EPISODE";
const candidates = {episode:fixtureEpisode,batchHash:"b".repeat(64),items:{shot:{mediaType:"image",visualIntent:"fixture image",mustShow:["fixture subject"],mustAvoid:[],candidates:[{id:"candidate",provider:"fixture",providerId:"candidate",mediaType:"image",localPreview:"assets/a.jpg",reviewEvidence:{artifactSha256:artifactHash}}]}}};
const candidateFile = write("assets/history/_review/candidates.json", candidates);
const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({requirements:{visualIntent:"fixture image",mustShow:["fixture subject"],mustAvoid:[],mediaType:"image"},candidate:{id:"candidate",mediaType:"image"},mediaType:"image",capability:"image-semantic",reviewerCapability:"image-semantic"});
const stableContract = reviewAdmissibilityContractSha256(reviewAdmissibilityManifest);
const reviewExecutionManifest = buildReviewExecutionManifest({execution:{episode:fixtureEpisode,stage:"S15",allocationId:"shot",candidateId:"candidate",artifactHash},route:{provider:"gemini",model:"gemini-fixture"},recovery:{recoveryId:"recovery-fixture",frontierDigest:"f".repeat(64)}});
const executionContract = executionContractSha256(reviewExecutionManifest);
const selectionProjectionManifest = buildSelectionProjectionManifest({selection:{allocationId:"shot",candidateId:"candidate",artifactHash},assignment:{batchHash:candidates.batchHash},planner:{attempt:1}});
const projectionContract = selectionProjectionSha256(selectionProjectionManifest);
write("assets/history/_review/selections.json", {episode:fixtureEpisode,batchHash:candidates.batchHash,reviewContractSha256:contract,reviewAdmissibilityContractSha256:stableContract,verifierExclusions:{schemaVersion:1,episode:fixtureEpisode,batchHash:candidates.batchHash,entries:[]}});
const unit = {allocationId:"shot",allocationIds:["shot"],candidateId:"candidate",sourceWorkId:"",artifactHash,reviewContract:contract,reviewAdmissibilityContractSha256:stableContract,reviewAdmissibilityManifest,reviewExecutionContractSha256:executionContract,reviewExecutionManifest,selectionProjectionSha256:projectionContract,selectionProjectionManifest,capability:"image-semantic",modality:"image",evidenceSources:[]};
const planFile = write("build/runtime/maintenance/plan.json", {kind:"s15-restored-residual-dispatch-summary-v1",status:"read-only-plan",episode:fixtureEpisode,stage:"S15",batchHash:candidates.batchHash,planIdentity:"c".repeat(64),units:[unit]});
const route = {capability:"image-semantic",selected:"direct-qualified-gemini-adapter",bypassReason:"fixture direct qualification",directQualifiedAdapter:{provider:"gemini",model:"gemini-fixture",route:"direct-qualified-gemini-adapter",actualResolvedProvider:"gemini",actualResolvedModel:"gemini-fixture",adapterContractVersion:"s15-image-semantic-v1",qualificationFingerprint:"d".repeat(64),providerProjectKeyBucket:fixtureBucket}};
const routeFile = write("build/runtime/maintenance/route.json", {episode:fixtureEpisode,stage:"S15",status:"read-only-plan",batchHash:candidates.batchHash,routing:{"image-semantic":route}});
const args = {root,planPath:path.relative(root,planFile),planSha256:hash(planFile),routeSummaryPath:path.relative(root,routeFile),routeSummarySha256:hash(routeFile),unitSelector:"shot::candidate"};
const built = buildS15RestoredResidualExecutionBridge(args);
assert.equal(built.summary.units.length, 1);
assert.equal(built.summary.units[0].artifactPath, "assets/a.jpg");
assert.equal(built.routeExpectation.providerProjectKeyBucket, fixtureBucket);
const restarted = buildS15RestoredResidualExecutionBridge(args);
assert.equal(restarted.executionIdentity, built.executionIdentity, "restart preserves sealed execution identity");
assert.deepEqual(restarted.summary.units[0], built.summary.units[0], "restart preserves the exact stable unit");
const semanticDriftPlan = write("build/runtime/maintenance/plan-semantic-drift.json", {...JSON.parse(fs.readFileSync(planFile, "utf8")), units:[{...unit, reviewAdmissibilityManifest:{...reviewAdmissibilityManifest, requirements:{...reviewAdmissibilityManifest.requirements, visualIntent:"foreign semantic requirement"}}}]});
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,planPath:path.relative(root,semanticDriftPlan),planSha256:hash(semanticDriftPlan)}), /manifest drifted/);
const executionDriftPlan = write("build/runtime/maintenance/plan-execution-drift.json", {...JSON.parse(fs.readFileSync(planFile, "utf8")), units:[{...unit, reviewExecutionManifest:{...reviewExecutionManifest, execution:{...reviewExecutionManifest.execution, recoveryId:"foreign-recovery"}}}]});
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,planPath:path.relative(root,executionDriftPlan),planSha256:hash(executionDriftPlan)}), /execution manifest drifted/);
const foreignRestrictedRoute = structuredClone(route);
foreignRestrictedRoute.directQualifiedAdapter.allowedProviderProjectKeyBuckets = ["bucket:" + "f".repeat(24)];
const foreignRestrictedRouteFile = write("build/runtime/maintenance/route-foreign.json", {episode:fixtureEpisode,stage:"S15",status:"read-only-plan",batchHash:candidates.batchHash,routing:{"image-semantic":foreignRestrictedRoute}});
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,routeSummaryPath:path.relative(root,foreignRestrictedRouteFile),routeSummarySha256:hash(foreignRestrictedRouteFile)}), /no currently configured allowed/);
const emptyRestrictedRoute = structuredClone(route);
emptyRestrictedRoute.directQualifiedAdapter.allowedProviderProjectKeyBuckets = [];
const emptyRestrictedRouteFile = write("build/runtime/maintenance/route-empty.json", {episode:fixtureEpisode,stage:"S15",status:"read-only-plan",batchHash:candidates.batchHash,routing:{"image-semantic":emptyRestrictedRoute}});
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,routeSummaryPath:path.relative(root,emptyRestrictedRouteFile),routeSummarySha256:hash(emptyRestrictedRouteFile)}), /no currently configured allowed/);
const seal = persistS15RestoredResidualExecutionSeal({root,summary:built.summary,outputPath:"build/runtime/maintenance/execution.json"});
const boundary = validateS15ProviderDispatchBoundary({root,routeProvenance:{...built.routeExpectation,dispatchSeal:{episode:fixtureEpisode,stage:"S15",batchHash:candidates.batchHash,recoveryId:"",frontierDigest:built.executionIdentity,dispatchSummaryPath:seal.path,dispatchSummarySha256:seal.sha256},reviewUnits:[built.summary.units[0]]}});
assert.equal(boundary.ok, true);
// A rotating direct-Gemini seal admits a different configured project bucket while preserving
// provider/model/contract/fingerprint authority. Foreign and missing telemetry fail before any
// adapter/cache/provider result can be admitted.
const bucketA = "bucket:" + "a".repeat(24);
const bucketB = "bucket:" + "b".repeat(24);
const rotatingBoundary = {
  ok: true,
  exact: true,
  units: [{...boundary.units[0], providerProjectKeyBucket: bucketA, allowedProviderProjectKeyBuckets: [bucketA, bucketB], allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest([bucketA, bucketB]), rotationOwner: "direct-gemini-adapter"}],
};
const actualB = {provider: "gemini", model: "gemini-fixture", adapterContractVersion: "s15-image-semantic-v1", qualificationFingerprint: "d".repeat(64), providerProjectKeyBucket: bucketB};
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: actualB}).ok, true, "configured rotating member B is admissible");
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: {...actualB, providerProjectKeyBucket: "bucket:" + "f".repeat(24)}}).ok, false, "foreign bucket fails closed");
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: {...actualB, providerProjectKeyBucket: null}}).ok, false, "missing bucket fails closed");
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: {...actualB, model: "foreign-model"}}).ok, false, "model mismatch remains fail-closed");
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: {...actualB, adapterContractVersion: "foreign-contract"}}).ok, false, "contract mismatch remains fail-closed");
assert.equal(validateS15ResolvedProvider({boundary: rotatingBoundary, actual: {...actualB, qualificationFingerprint: "e".repeat(64)}}).ok, false, "qualification mismatch remains fail-closed");
assert.deepEqual(filterGeminiKeyBucketPairs([{key: "A", bucketId: bucketA}, {key: "B", bucketId: bucketB}], [bucketB]), [{key: "B", bucketId: bucketB}], "pre-network filtering retains only the sealed member pair");
assert.deepEqual(filterGeminiKeyBucketPairs([{key: "A", bucketId: bucketA}, {key: "B", bucketId: bucketB}], ["bucket:" + "f".repeat(24)]), [], "foreign sealed membership produces no egress pair");
const fixedBoundary = {ok: true, exact: true, units: [{...rotatingBoundary.units[0], allowedProviderProjectKeyBuckets: [bucketA], allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest([bucketA])}]};
delete fixedBoundary.units[0].rotationOwner;
assert.equal(validateS15ResolvedProvider({boundary: fixedBoundary, actual: actualB}).ok, false, "fixed route retains exact bucket equality");
assert.equal(validateS15ResolvedProvider({boundary: fixedBoundary, actual: {...actualB, providerProjectKeyBucket: bucketA}}).ok, true, "fixed route admits its sealed bucket");
const singletonRotatingBoundary = {
  ok: true,
  exact: true,
  units: [{...boundary.units[0], providerProjectKeyBucket: bucketA, allowedProviderProjectKeyBuckets: [bucketB], allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest([bucketB]), rotationOwner: "direct-gemini-adapter"}],
};
assert.equal(validateS15ResolvedProvider({boundary: singletonRotatingBoundary, actual: actualB}).ok, true, "explicit singleton rotation admits current member B over historical A");
assert.equal(validateS15ResolvedProvider({boundary: {...singletonRotatingBoundary, units: [{...singletonRotatingBoundary.units[0], allowedProviderProjectKeyBucketsDigest: ""}]}, actual: actualB}).ok, false, "explicit singleton rotation requires a digest");
const authoredBy = {provider:"gemini",model:"gemini-fixture",actualResolvedProvider:"gemini",actualResolvedModel:"gemini-fixture",actualQualificationFingerprint:"d".repeat(64),actualProviderProjectKeyBucket:fixtureBucket,routeProvenance:{qualificationFingerprint:"d".repeat(64),providerProjectKeyBucket:fixtureBucket}};
const selection = {pick:"candidate",reviewAdmissibilityContractSha256:stableContract,reviewExecutionContractSha256:executionContract,selectionProjectionSha256:projectionContract,authoredBy};
const verdict = {id:"candidate",contentHash:artifactHash,reviewContract:contract,reviewAdmissibilityContractSha256:stableContract,reviewExecutionContractSha256:executionContract,selectionProjectionSha256:projectionContract,selection};
const original = {candidateVerdicts:{shot:[{id:"historical"}]}};
const admitted = admitS15RestoredResidualVerdict({execution:built,reviewVerdict:verdict,reviewSelection:selection,selectionDoc:original});
assert.equal(admitted.selectionDoc.candidateVerdicts.shot.length, 2);
assert.throws(() => admitS15RestoredResidualVerdict({execution:built,reviewVerdict:{...verdict,reviewAdmissibilityContractSha256:"e".repeat(64)},reviewSelection:selection,selectionDoc:original}), /identity or projection drifted/);
assert.deepEqual(original, {candidateVerdicts:{shot:[{id:"historical"}]}}, "identity mismatch cannot mutate selections");
// A sealed rotating route may resolve on B even though its historical expectation was A. The
// admitted candidate verdict must preserve B in both authoredBy and route provenance.
const rotatingExecution = {...built, routeExpectation:{...built.routeExpectation, providerProjectKeyBucket:bucketA, allowedProviderProjectKeyBuckets:[bucketA, bucketB], allowedProviderProjectKeyBucketsDigest:geminiBucketSetDigest([bucketA, bucketB]), rotationOwner:"direct-gemini-adapter"}};
const rotatingAuthoredBy = {provider:"gemini",model:"gemini-fixture",actualResolvedProvider:"gemini",actualResolvedModel:"gemini-fixture",actualQualificationFingerprint:"d".repeat(64),actualProviderProjectKeyBucket:bucketB,routeProvenance:{qualificationFingerprint:"d".repeat(64),actualQualificationFingerprint:"d".repeat(64),providerProjectKeyBucket:bucketA,actualProviderProjectKeyBucket:bucketB,allowedProviderProjectKeyBuckets:[bucketA, bucketB],allowedProviderProjectKeyBucketsDigest:geminiBucketSetDigest([bucketA, bucketB]),rotationOwner:"direct-gemini-adapter"}};
const rotatingSelection = {pick:"candidate",reviewAdmissibilityContractSha256:stableContract,reviewExecutionContractSha256:executionContract,selectionProjectionSha256:projectionContract,authoredBy:rotatingAuthoredBy};
const rotatingAdmitted = admitS15RestoredResidualVerdict({execution:rotatingExecution,reviewVerdict:{...verdict,selection:{...rotatingSelection,authoredBy:{...rotatingAuthoredBy,actualProviderProjectKeyBucket:bucketA}}},reviewSelection:rotatingSelection,selectionDoc:original});
const rotatingRow = rotatingAdmitted.selectionDoc.candidateVerdicts.shot.find(row => row.id === "candidate");
assert.equal(rotatingRow.selection.authoredBy.actualProviderProjectKeyBucket, bucketB, "admitted verdict retains actual rotated bucket");
assert.equal(rotatingRow.selection.authoredBy.routeProvenance.actualProviderProjectKeyBucket, bucketB, "admitted provenance retains actual rotated bucket");
const foreignSelection = {pick:"candidate",reviewAdmissibilityContractSha256:stableContract,reviewExecutionContractSha256:executionContract,selectionProjectionSha256:projectionContract,authoredBy:{...rotatingAuthoredBy,actualProviderProjectKeyBucket:"bucket:" + "f".repeat(24),routeProvenance:{...rotatingAuthoredBy.routeProvenance,actualProviderProjectKeyBucket:"bucket:" + "f".repeat(24)}}};
assert.throws(() => admitS15RestoredResidualVerdict({execution:rotatingExecution,reviewVerdict:{...verdict,selection:foreignSelection},reviewSelection:foreignSelection,selectionDoc:original}), /mismatched/);
assert.deepEqual(original, {candidateVerdicts:{shot:[{id:"historical"}]}}, "foreign rotated bucket cannot mutate selections");
const mismatched = structuredClone(selection);
mismatched.authoredBy.actualResolvedModel = "foreign-model";
assert.throws(() => admitS15RestoredResidualVerdict({execution:built,reviewVerdict:{...verdict,selection:mismatched},reviewSelection:mismatched,selectionDoc:original}), /mismatched/);
assert.deepEqual(original, {candidateVerdicts:{shot:[{id:"historical"}]}}, "mismatched cached provenance must leave selections unchanged");

// Hydration is a one-edge CAS merge.  It must preserve the restored parent projection (including
// all 159 locked assignments), unrelated verdicts, exclusions and top-level contract identities.
const lockedItems = Object.fromEntries(Array.from({length: 159}, (_, index) => [`locked_${index + 1}`, {pick: `locked-candidate-${index + 1}`} ]));
const hydrationSelections = {
  schemaVersion: 2,
  batchHash: candidates.batchHash,
  reviewContractSha256: contract,
  reviewAdmissibilityContractSha256: stableContract,
  reviewExecutionContractSha256: executionContract,
  selectionProjectionSha256: projectionContract,
  items: lockedItems,
  assignmentState: {status: "INCOMPLETE", provisionalSelections: structuredClone(lockedItems), unresolved: ["shot"], unresolvedDetails: {shot: {reason: "review_not_completed"}}},
  verifierExclusions: {schemaVersion: 1, episode: fixtureEpisode, batchHash: candidates.batchHash, entries: []},
  candidateVerdicts: {shot: [], unrelated: [{id: "unrelated", contentHash: "f".repeat(64), reviewContract: "unrelated-contract"}]},
};
const hydrationSelectionFile = write("assets/history/_review/hydration-selections.json", hydrationSelections);
const parentSnapshotFile = write("assets/history/_review/parent-snapshot.json", {schemaVersion: 1, kind: "s15-parent-assignment-snapshot-v1", episode: fixtureEpisode, currentBatchHash: candidates.batchHash, parentAssignmentSha256: "e".repeat(64), parentResidual: {allocationIds: ["shot"]}, currentCompatibleEdges: [], admittedDeltaEdges: []});
const plannerSnapshot = {schemaVersion: 1, kind: "s15-parent-assignment-snapshot-v1", episode: fixtureEpisode, currentBatchHash: candidates.batchHash, parentAssignmentSha256: "e".repeat(64), parentResidual: {allocationIds: ["shot"]}, currentCompatibleEdges: [], admittedDeltaEdges: []};
const reviewInputSha256 = "1".repeat(64);
const hydrationSelection = {pick: "candidate", reviewAdmissibilityContractSha256: stableContract, reviewExecutionContractSha256: executionContract, selectionProjectionSha256: projectionContract, scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9}, reason: "A fully inspected fixture image satisfies the exact visual requirement.", verifiedContent: "The fixture image is the exact inspected artifact for this allocation.", mustShowEvidence: [{requirement: "fixture subject", evidence: "The visible fixture subject is present in the inspected image."}], mustAvoidEvidence: [], rightsVerdict: "cc0", rightsEvidence: "Fixture rights evidence is bound to the exact source record.", rejected: [], authoredBy: {provider: "gemini", model: "gemini-fixture", actualResolvedProvider: "gemini", actualResolvedModel: "gemini-fixture", actualQualificationFingerprint: "d".repeat(64), actualProviderProjectKeyBucket: fixtureBucket, routeProvenance: {qualificationFingerprint: "d".repeat(64), providerProjectKeyBucket: fixtureBucket}}};
const hydrationVerdict = {id: "candidate", allocationId: "shot", candidateId: "candidate", sourceWorkId: "", contentHash: artifactHash, artifactHash, reviewContract: contract, reviewAdmissibilityContractSha256: stableContract, reviewExecutionContractSha256: executionContract, selectionProjectionSha256: projectionContract, weighted: 90, passesFloor: true, passesTolerance: true, reviewInputSha256, selection: hydrationSelection};
const hydrationSidecarFile = write("build/runtime/maintenance/hydration-sidecar.json", {schemaVersion: 1, kind: "s15-restored-residual-review-verdict-v1", admissible: true, episode: fixtureEpisode, planIdentity: built.plan.planIdentity, executionIdentity: built.executionIdentity, dispatchSummarySha256: seal.sha256, allocationId: "shot", candidateId: "candidate", sourceWorkId: "", artifactHash, reviewContract: contract, reviewAdmissibilityContractSha256: stableContract, reviewInputSha256, selection: hydrationSelection, verdict: hydrationVerdict});
const hydrationArgs = {root, execution: built, reviewVerdict: hydrationVerdict, reviewSelection: hydrationSelection, reviewInputSha256, sourceSidecarPath: path.relative(root, hydrationSidecarFile), sourceSidecarSha256: hash(hydrationSidecarFile), parentSnapshotPath: path.relative(root, parentSnapshotFile), parentSnapshotSha256: hash(parentSnapshotFile), planPath: path.relative(root, planFile), planSha256: hash(planFile), selectionsPath: path.relative(root, hydrationSelectionFile), expectedSelectionsSHA: hash(hydrationSelectionFile), receiptPath: "build/runtime/maintenance/hydration-receipt.json"};
const beforeHydration = JSON.parse(fs.readFileSync(hydrationSelectionFile, "utf8"));
const hydrated = persistAdmittedS15RestoredResidualVerdict(hydrationArgs);
assert.equal(hydrated.status, "persisted");
assert.equal(hydrated.receipt.providerCalls, 0, "hydration receipt records zero provider calls");
assert.equal(hydrated.receipt.networkRequests, 0, "hydration receipt records zero network requests");
assert.equal(hydrated.receipt.transmissionOpened, false, "hydration receipt records closed transmission");
assert.equal(hydrated.receipt.reviewExecutionContractSha256, built.summary.units[0].reviewExecutionContractSha256, "hydration receipt binds the sealed execution contract");
assert.equal(hydrated.receipt.selectionProjectionSha256, built.summary.units[0].selectionProjectionSha256, "hydration receipt binds the sealed selection projection");
const afterHydration = JSON.parse(fs.readFileSync(hydrationSelectionFile, "utf8"));
assert.equal(afterHydration.episode, fixtureEpisode, "hydration completes a missing episode identity from the sealed plan");
assert.equal(Object.keys(afterHydration.items).length, 159, "hydration preserves all 159 parent assignments");
assert.deepEqual(afterHydration.items, beforeHydration.items, "hydration does not mutate parent assignments");
assert.deepEqual(afterHydration.assignmentState, beforeHydration.assignmentState, "hydration does not mutate assignment state");
assert.deepEqual(afterHydration.verifierExclusions, beforeHydration.verifierExclusions, "hydration preserves exclusions");
assert.deepEqual(afterHydration.candidateVerdicts.unrelated, beforeHydration.candidateVerdicts.unrelated, "hydration preserves unrelated verdicts");
for (const key of ["reviewContractSha256", "reviewAdmissibilityContractSha256", "reviewExecutionContractSha256", "selectionProjectionSha256"]) assert.equal(afterHydration[key], beforeHydration[key], `hydration preserves top-level ${key}`);
assert.equal(afterHydration.candidateVerdicts.shot.length, 1, "hydration adds exactly one edge");
assert.equal(afterHydration.candidateVerdicts.shot[0].selection.reviewTier, "strict");
assert.deepEqual(afterHydration.candidateVerdicts.shot[0].selection.rejected, []);
const plannerSelections = structuredClone(afterHydration);
plannerSelections.items = {};
plannerSelections.assignmentState.provisionalSelections = {};
plannerSelections.assignmentState.unresolved = ["shot"];
const hydratedPlan = buildS15RestoredResidualPlan({snapshot: plannerSnapshot, candidates: JSON.parse(fs.readFileSync(candidateFile, "utf8")), selections: plannerSelections, historyManifestRows: [], lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(root, {provider: input.provider, providerId: input.providerId, contentSha256: input.contentSha256, mediaType: input.mediaType})});
assert.ok(hydratedPlan.summary.units.length < 2, "provider-free planner sees the persisted edge and reduces the missing frontier");
assert.equal(hydratedPlan.plan.ledger.hits, 1, "hydration ledger evidence is consumed without provider work");
assert.equal(hydratedPlan.summary.providerCalls, 0);
assert.equal(hydratedPlan.summary.networkRequests, 0);
assert.equal(hydratedPlan.summary.transmissionOpened, false);
const restartedHydration = persistAdmittedS15RestoredResidualVerdict(hydrationArgs);
assert.equal(restartedHydration.status, "already-applied", "hydration restart is byte-identical idempotent");
assert.deepEqual({providerCalls: restartedHydration.receipt.providerCalls, networkRequests: restartedHydration.receipt.networkRequests, transmissionOpened: restartedHydration.receipt.transmissionOpened}, {providerCalls: 0, networkRequests: 0, transmissionOpened: false}, "idempotent receipt retains zero-egress contract");
const postRestartHash = hash(hydrationSelectionFile);
assert.equal(postRestartHash, restartedHydration.afterSelectionsSha256);
// Crash/restart seam: retain the exact post-selection edge, remove only its
// ledger row, and prove the next invocation repairs the ledger without replaying
// or rewriting selections. The caller still presents the original pre-write CAS
// hash, as a real interrupted process would.
closeLedger(root);
const ledgerDb = new DatabaseSync(ledgerDbPath);
ledgerDb.prepare("DELETE FROM reviews WHERE ledger_key = ?").run(hydrated.ledger.ledgerKey);
ledgerDb.close();
const repairedLedger = persistAdmittedS15RestoredResidualVerdict({...hydrationArgs, receiptPath: "build/runtime/maintenance/hydration-receipt-ledger-repair.json"});
assert.equal(repairedLedger.status, "persisted", "restart repairs a missing ledger row after selections replace");
assert.equal(repairedLedger.idempotent, true, "ledger repair does not rewrite the exact selection edge");
assert.equal(hash(hydrationSelectionFile), postRestartHash, "ledger repair leaves selections byte-identical");
assert.ok(lookupLedgerVerdict(root, {provider: "fixture", providerId: "candidate", contentSha256: artifactHash, reviewInputSha256}), "ledger row is restored after restart");
assert.throws(() => persistAdmittedS15RestoredResidualVerdict({...hydrationArgs, receiptPath: "build/runtime/maintenance/hydration-receipt-stale.json", expectedSelectionsSHA: "0".repeat(64)}), /selections SHA drifted/, "stale CAS fails before mutation");
assert.equal(hash(hydrationSelectionFile), postRestartHash, "stale CAS performs zero mutation");
assert.throws(() => persistAdmittedS15RestoredResidualVerdict({...hydrationArgs, receiptPath: "build/runtime/maintenance/hydration-receipt-inadmissible.json", expectedSelectionsSHA: postRestartHash, reviewVerdict: {...hydrationVerdict, reviewAdmissibilityContractSha256: "f".repeat(64)}}), /identity or projection drifted/, "inadmissible evidence performs zero mutation");
assert.equal(hash(hydrationSelectionFile), postRestartHash, "inadmissible evidence performs zero mutation");

// Production-shaped restart seam: the exact edge may already be present in
// the old raw selection shape.  Canonicalization replaces that one row in
// place, preserving the prior reviewed denominator and every unrelated row.
const rawExistingRow = structuredClone(hydrationVerdict);
delete rawExistingRow.candidateId;
delete rawExistingRow.selection.rejected;
delete rawExistingRow.selection.reviewTier;
delete rawExistingRow.selection.honestMissNote;
rawExistingRow.selection.selectionState = "PROVISIONALLY_SELECTED";
const rawExistingSelections = structuredClone(beforeHydration);
rawExistingSelections.candidateVerdicts.shot = [rawExistingRow];
const rawExistingSelectionFile = write("assets/history/_review/raw-existing-selections.json", rawExistingSelections);
const rawExistingSelectionsSha = hash(rawExistingSelectionFile);
const rawHydration = persistAdmittedS15RestoredResidualVerdict({...hydrationArgs, selectionsPath: path.relative(root, rawExistingSelectionFile), expectedSelectionsSHA: rawExistingSelectionsSha, receiptPath: "build/runtime/maintenance/raw-existing-hydration-receipt.json"});
assert.equal(rawHydration.status, "persisted", "same-key raw edge is canonicalized in place");
const canonicalRawAfter = JSON.parse(fs.readFileSync(rawExistingSelectionFile, "utf8"));
assert.equal(canonicalRawAfter.candidateVerdicts.shot.length, 1, "raw same-key replacement does not duplicate the edge");
assert.equal(canonicalRawAfter.candidateVerdicts.shot[0].candidateId, "candidate", "canonical replacement binds candidateId");
assert.equal(canonicalRawAfter.candidateVerdicts.shot[0].selection.reviewTier, "strict", "canonical replacement binds review tier");
assert.deepEqual(canonicalRawAfter.candidateVerdicts.shot[0].selection.rejected, [], "canonical replacement binds explicit rejected array");
assert.equal(canonicalRawAfter.candidateVerdicts.shot[0].selection.selectionState, undefined, "canonical replacement does not persist planner-only provisional state");
const canonicalRawHash = hash(rawExistingSelectionFile);
closeLedger(root);
const rawCrashDb = new DatabaseSync(ledgerDbPath);
rawCrashDb.prepare("DELETE FROM reviews WHERE ledger_key = ?").run(rawHydration.ledger.ledgerKey);
rawCrashDb.close();
const repairedRawLedger = persistAdmittedS15RestoredResidualVerdict({...hydrationArgs, selectionsPath: path.relative(root, rawExistingSelectionFile), expectedSelectionsSHA: rawExistingSelectionsSha, receiptPath: "build/runtime/maintenance/raw-existing-ledger-repair-receipt.json"});
assert.equal(repairedRawLedger.status, "persisted", "restart after raw-edge replacement repairs only the ledger");
assert.equal(repairedRawLedger.idempotent, true, "canonical postimage restart is idempotent");
assert.equal(hash(rawExistingSelectionFile), canonicalRawHash, "canonical postimage restart leaves selections byte-identical");
assert.ok(lookupLedgerVerdict(root, {provider: "fixture", providerId: "candidate", contentSha256: artifactHash, reviewInputSha256}), "raw-edge ledger row is restored after restart");
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,unitSelector:"foreign::candidate"}), /outside/);
const artifactBytes = fs.readFileSync(artifact);
fs.writeFileSync(artifact, "drift");
assert.throws(() => buildS15RestoredResidualExecutionBridge(args), /hash-drifted/);
fs.writeFileSync(artifact, artifactBytes);

// The live planner may be regenerated after the sealed provider call. Hydration
// must use the immutable saved seal's plan/route SHAs, not those regenerated
// files, while the stable semantic unit remains identical.
const regeneratedPlan = structuredClone(JSON.parse(fs.readFileSync(planFile, "utf8")));
regeneratedPlan.units[0].reviewExecutionManifest.execution.recoveryId = "post-call-regenerated-plan";
regeneratedPlan.reviewContractSha256 = "1".repeat(64);
const regeneratedRoute = structuredClone(JSON.parse(fs.readFileSync(routeFile, "utf8")));
regeneratedRoute.routing["image-semantic"].bypassReason = "post-call-regenerated-route";
fs.writeFileSync(planFile, `${JSON.stringify(regeneratedPlan, null, 2)}\n`);
fs.writeFileSync(routeFile, `${JSON.stringify(regeneratedRoute, null, 2)}\n`);
const cliSelections = structuredClone(beforeHydration);
cliSelections.reviewContractSha256 = "1".repeat(64);
const cliSelectionFile = write("assets/history/_review/cli-selections.json", cliSelections);
const cliSelectionsSha = hash(cliSelectionFile);
const cliEnv = {...process.env, WASSUP_DOC_DATA_DIR: path.join(root, ".ledger")};
const hydrationCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, hydrationSidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, cliSelectionFile), "--expected-selections-sha256", cliSelectionsSha, "--receipt", "build/runtime/maintenance/hydration-receipt.json"], {cwd: root, env: cliEnv, encoding: "utf8"});
assert.equal(hydrationCli.status, 0, `provider-free hydration CLI succeeds: ${hydrationCli.stderr}`);
assert.match(hydrationCli.stdout, /"providerCalls": 0/);
assert.match(hydrationCli.stdout, /"networkRequests": 0/);
assert.match(hydrationCli.stdout, /"transmissionOpened": false/);
assert.equal(hash(cliSelectionFile) !== cliSelectionsSha, true, "CLI hydrates against the sealed plan despite regenerated planner bytes");
const cliAfter = JSON.parse(fs.readFileSync(cliSelectionFile, "utf8"));
assert.equal(cliAfter.reviewContractSha256, "1".repeat(64), "hydration preserves current monolithic contract drift");
assert.equal(cliAfter.candidateVerdicts.shot[0].reviewContract, contract, "hydrated edge retains the immutable sealed review contract");

// Legacy sidecars may lack reviewInputSha256. They are accepted only with an
// explicit exact hash and an existing raw ledger row; a shallow row is upgraded
// only after raw sidecar equivalence is proven before selections mutation.
const legacySidecar = structuredClone(JSON.parse(fs.readFileSync(hydrationSidecarFile, "utf8")));
delete legacySidecar.reviewInputSha256;
delete legacySidecar.verdict.reviewInputSha256;
const legacySidecarFile = write("build/runtime/maintenance/legacy-hydration-sidecar.json", legacySidecar);
closeLedger(root);
const shallowDb = new DatabaseSync(ledgerDbPath);
const shallowRow = shallowDb.prepare("SELECT verdict_json FROM reviews WHERE ledger_key = ?").get(hydrated.ledger.ledgerKey);
const shallowVerdict = JSON.parse(shallowRow.verdict_json);
delete shallowVerdict.allocationId;
delete shallowVerdict.reviewContract;
shallowDb.prepare("UPDATE reviews SET verdict_json = ? WHERE ledger_key = ?").run(JSON.stringify(shallowVerdict), hydrated.ledger.ledgerKey);
shallowDb.close();
const legacySelectionFile = write("assets/history/_review/legacy-selections.json", beforeHydration);
const legacySelectionsSha = hash(legacySelectionFile);
const legacyCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, legacySidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, legacySelectionFile), "--expected-selections-sha256", legacySelectionsSha, "--review-input-sha256", reviewInputSha256, "--receipt", "build/runtime/maintenance/legacy-hydration-receipt.json"], {cwd: root, env: cliEnv, encoding: "utf8"});
assert.equal(legacyCli.status, 0, `legacy sidecar explicit reviewInputSha256 succeeds: ${legacyCli.stderr}`);
const canonicalLedger = lookupLedgerVerdict(root, {provider: "fixture", providerId: "candidate", contentSha256: artifactHash, reviewInputSha256});
assert.equal(canonicalLedger.verdict.allocationId, "shot", `legacy shallow ledger row is canonically rewritten with allocation: ${JSON.stringify(canonicalLedger.verdict)}`);
assert.equal(canonicalLedger.verdict.reviewContract, contract, "legacy shallow ledger row is canonically rewritten with review contract");

for (const [column, value, label] of [["provider", "foreign-provider", "provider"], ["provider_id", "foreign-provider-id", "providerId"]]) {
  closeLedger(root);
  const foreignDb = new DatabaseSync(ledgerDbPath);
  // Each case starts from the same canonical row so provider-only and
  // providerId-only mismatches are independently exercised.
  foreignDb.prepare("UPDATE reviews SET provider = ?, provider_id = ?, verdict_json = ? WHERE ledger_key = ?").run("fixture", "candidate", JSON.stringify(canonicalLedger.verdict), hydrated.ledger.ledgerKey);
  foreignDb.prepare(`UPDATE reviews SET ${column} = ? WHERE ledger_key = ?`).run(value, hydrated.ledger.ledgerKey);
  foreignDb.close();
  const foreignSelectionFile = write(`assets/history/_review/foreign-${label}-selections.json`, beforeHydration);
  const foreignSelectionsSha = hash(foreignSelectionFile);
  const foreignReceiptPath = `build/runtime/maintenance/foreign-${label}-receipt.json`;
  const foreignCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, legacySidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, foreignSelectionFile), "--expected-selections-sha256", foreignSelectionsSha, "--review-input-sha256", reviewInputSha256, "--receipt", foreignReceiptPath], {cwd: root, env: cliEnv, encoding: "utf8"});
  assert.notEqual(foreignCli.status, 0, `foreign ledger ${label} fails closed`);
  assert.equal(hash(foreignSelectionFile), foreignSelectionsSha, `foreign ledger ${label} performs zero selection mutation`);
  assert.equal(fs.existsSync(path.join(root, foreignReceiptPath)), false, `foreign ledger ${label} writes no receipt`);
}

const wrongSelectionFile = write("assets/history/_review/legacy-wrong-selections.json", beforeHydration);
const wrongSelectionsSha = hash(wrongSelectionFile);
const wrongLegacyCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, legacySidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, wrongSelectionFile), "--expected-selections-sha256", wrongSelectionsSha, "--review-input-sha256", "2".repeat(64), "--receipt", "build/runtime/maintenance/legacy-wrong-receipt.json"], {cwd: root, env: cliEnv, encoding: "utf8"});
assert.notEqual(wrongLegacyCli.status, 0, "wrong legacy reviewInputSha256 fails closed");
assert.equal(hash(wrongSelectionFile), wrongSelectionsSha, "wrong legacy hash performs zero selection mutation");

const embeddedMismatchSelectionFile = write("assets/history/_review/embedded-mismatch-selections.json", beforeHydration);
const embeddedMismatchSelectionsSha = hash(embeddedMismatchSelectionFile);
const embeddedMismatchCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, hydrationSidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, embeddedMismatchSelectionFile), "--expected-selections-sha256", embeddedMismatchSelectionsSha, "--review-input-sha256", "2".repeat(64), "--receipt", "build/runtime/maintenance/embedded-mismatch-receipt.json"], {cwd: root, env: cliEnv, encoding: "utf8"});
assert.notEqual(embeddedMismatchCli.status, 0, "embedded/explicit reviewInputSha256 mismatch fails closed");
assert.equal(hash(embeddedMismatchSelectionFile), embeddedMismatchSelectionsSha, "embedded/explicit mismatch performs zero selection mutation");

closeLedger(root);
const mismatchDb = new DatabaseSync(ledgerDbPath);
const mismatchRow = mismatchDb.prepare("SELECT verdict_json FROM reviews WHERE ledger_key = ?").get(hydrated.ledger.ledgerKey);
const mismatchedVerdict = JSON.parse(mismatchRow.verdict_json);
mismatchedVerdict.weighted = 1;
mismatchDb.prepare("UPDATE reviews SET verdict_json = ? WHERE ledger_key = ?").run(JSON.stringify(mismatchedVerdict), hydrated.ledger.ledgerKey);
mismatchDb.close();
const mismatchedSelectionFile = write("assets/history/_review/mismatched-ledger-selections.json", beforeHydration);
const mismatchedSelectionsSha = hash(mismatchedSelectionFile);
const mismatchedLedgerCli = spawnSync(process.execPath, [path.join(process.cwd(), "build/tools/hydrate_s15_restored_residual_verdict.mjs"), "--sidecar", path.relative(root, legacySidecarFile), "--execution-seal", seal.path, "--plan", path.relative(root, planFile), "--route-summary", path.relative(root, routeFile), "--unit", "shot::candidate", "--parent-snapshot", path.relative(root, parentSnapshotFile), "--selections", path.relative(root, mismatchedSelectionFile), "--expected-selections-sha256", mismatchedSelectionsSha, "--review-input-sha256", reviewInputSha256, "--receipt", "build/runtime/maintenance/mismatched-ledger-receipt.json"], {cwd: root, env: cliEnv, encoding: "utf8"});
assert.notEqual(mismatchedLedgerCli.status, 0, "mismatched exact ledger row fails closed");
assert.equal(hash(mismatchedSelectionFile), mismatchedSelectionsSha, "mismatched exact ledger row performs zero selection mutation");
console.log("test_s15_restored_residual_execution_bridge: PASS");
} finally {
  try { closeLedger(root); } catch {}
  if (priorDataDir === undefined) delete process.env.WASSUP_DOC_DATA_DIR;
  else process.env.WASSUP_DOC_DATA_DIR = priorDataDir;
  fs.rmSync(root, {recursive: true, force: true, maxRetries: 3, retryDelay: 25});
}
