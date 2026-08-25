#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {admitS15RestoredResidualVerdict, buildS15RestoredResidualExecutionBridge, persistS15RestoredResidualExecutionSeal} from "./lib/s15_restored_residual_execution_bridge.mjs";
import {validateS15ProviderDispatchBoundary, validateS15ResolvedProvider} from "./lib/s15_provider_dispatch_boundary.mjs";
import {filterGeminiKeyBucketPairs, geminiBucketSetDigest, geminiConfiguredKeyBucketPairs} from "./lib/llm_client.mjs";
import {buildReviewAdmissibilityManifest, buildReviewExecutionManifest, buildSelectionProjectionManifest, executionContractSha256, reviewAdmissibilityContractSha256, selectionProjectionSha256} from "./lib/review_contract_identity.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-bridge-"));
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
write(".env", "GEMINI_API_KEY=fixture-key\n");
const fixtureBucket = geminiConfiguredKeyBucketPairs({GEMINI_API_KEY:"fixture-key"})[0].bucketId;
const artifact = write("assets/a.jpg", "fixture-image");
const artifactHash = hash(artifact);
const contract = "a".repeat(64);
const fixtureEpisode = "FIXTURE_EPISODE";
const candidates = {episode:fixtureEpisode,batchHash:"b".repeat(64),items:{shot:{mediaType:"image",candidates:[{id:"candidate",mediaType:"image",localPreview:"assets/a.jpg",reviewEvidence:{artifactSha256:artifactHash}}]}}};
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
assert.throws(() => buildS15RestoredResidualExecutionBridge({...args,unitSelector:"foreign::candidate"}), /outside/);
fs.writeFileSync(artifact, "drift");
assert.throws(() => buildS15RestoredResidualExecutionBridge(args), /hash-drifted/);
console.log("test_s15_restored_residual_execution_bridge: PASS");
