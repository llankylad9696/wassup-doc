#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";
import {hashGateFiles} from "./lib/gate_integrity.mjs";
import {s15ExactParentAssignmentSha256} from "./lib/s15_exact_assignment_merge.mjs";
import {buildReviewAdmissibilityManifest, buildReviewResponseJsonSchema, buildReviewExecutionManifest, buildSelectionProjectionManifest, executionContractSha256, reviewAdmissibilityContractSha256 as hashReviewAdmissibilityContract, selectionProjectionSha256 as hashSelectionProjection} from "./lib/review_contract_identity.mjs";
import {s15MaterializationFollowupDispatchPath} from "./lib/s15_materialization_followup_dispatch.mjs";
import {sealMaterializationFollowupDispatch} from "./lib/autopilot_supervisor.mjs";

const ROOT = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const copyTree = (root, relative) => {
  const source = path.join(ROOT, relative), target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.cpSync(source, target, {recursive: true});
};

function fixtureRoot({semanticReject = false, transportFailure = false, differentWinner = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-exact-review-execution-"));
  copyTree(root, "build/tools/lib");
  copyTree(root, "build/config");
  copyTree(root, "build/intelligence");
  copyTree(root, "build/style_profiles");
  copyTree(root, "build/tools/llm_review_media.mjs");
  // llm_review_media now imports the exact qualification-only fixture reviewer, whose
  // activation resolver lives beside the campaign runner. Keep this disposable checkout
  // module-complete even though the ordinary exact-review fixture is not qualification-active.
  copyTree(root, "build/tools/build1_qualification_campaign.mjs");
  copyTree(root, "node_modules/undici");
  // The image-only fixture never enters Gemini Live. Keep the disposable runtime focused and avoid
  // pulling the Live SDK's transitive auth/WebSocket tree into each temporary copy.
  fs.writeFileSync(path.join(root, "build/tools/lib/gemini_live_client.mjs"), `export const GEMINI_LIVE_MODEL = "fixture-live"; export const geminiLiveLaneState = () => ({qualified: false, reason: "fixture-image-only"}); export async function runGeminiLiveTemporalReview() { return {fallback: true, retryable: false, errorClass: "fixture-image-only"}; }\n`);
  fs.mkdirSync(path.join(root, "build", "analytics"), {recursive: true});
  // llm_client.loadEnv() intentionally reads the checkout-local .env rather than process.env;
  // give the disposable fixture one non-secret synthetic Gemini credential so the stubbed
  // provider path reaches the exact semantic verdict code.
  fs.writeFileSync(path.join(root, ".env"), "GEMINI_API_KEY=fixture-gemini-key\nGEMINI_API_KEY_QUOTA_GROUP=fixture-gemini-project\n");

  const episode = `EP${String(900).padStart(3, "0")}`;
  const recoveryId = `S15R-${episode}-exact-review-fixture`;
  const recoveryToken = "s15-exact-review-fixture-token";
  const frontierDigest = "f".repeat(64);
  const sourceWorkId = "source-work-exact-fixture";
  const allocationId = "exact-allocation";
  const candidateId = "fixture:exact-candidate";
  const competingCandidateId = "fixture:aaa-global-winner";
  const reviewContract = "media-review-v4";
  const artifactRelative = "assets/history/_review/fixture-exact-preview.jpg";
  const artifactBytes = Buffer.from("fixture preview bytes for exact S15 review");
  const artifactHash = sha(artifactBytes);
  fs.mkdirSync(path.dirname(path.join(root, artifactRelative)), {recursive: true});
  fs.writeFileSync(path.join(root, artifactRelative), artifactBytes);
  const batchHash = "b".repeat(64);
  const candidate = {
    id: candidateId,
    provider: "pexels",
    providerId: "fixture-exact-provider-id",
    mediaType: "image",
    mediaUrl: "https://fixture.invalid/exact.jpg",
    previewUrl: "https://fixture.invalid/exact.jpg",
    localPreview: artifactRelative,
    rawRights: "pexels-license",
    license: "pexels-license",
    sourceWorkId,
    reviewEvidence: {batchHash, artifactSha256: artifactHash},
  };
  const competingSourceWorkId = "source-work-global-winner";
  const siblingSourceWorkId = "source-work-foreign-sibling";
  const competingArtifactRelative = "assets/history/_review/fixture-global-winner-preview.jpg";
  const competingArtifactBytes = Buffer.from("fixture preview bytes for the higher-scoring global winner");
  const competingArtifactHash = sha(competingArtifactBytes);
  if (differentWinner) {
    fs.mkdirSync(path.dirname(path.join(root, competingArtifactRelative)), {recursive: true});
    fs.writeFileSync(path.join(root, competingArtifactRelative), competingArtifactBytes);
  }
  const competingCandidate = differentWinner ? {
    id: competingCandidateId,
    provider: "pexels",
    providerId: "fixture-global-winner-provider-id",
    mediaType: "image",
    mediaUrl: "https://fixture.invalid/global-winner.jpg",
    previewUrl: "https://fixture.invalid/global-winner.jpg",
    localPreview: competingArtifactRelative,
    query: competingCandidateId,
    rawRights: "pexels-license",
    license: "pexels-license",
    sourceWorkId: competingSourceWorkId,
    reviewEvidence: {batchHash, artifactSha256: competingArtifactHash},
  } : null;
  candidate.query = candidateId;
  const targetRecord = {
    outcome: "selected",
    mediaType: "image",
    mustShow: ["the exact documentary subject"],
    mustAvoid: ["a competing subject"],
    intendedUse: "exact S15 fixture review",
    narrativeContext: "A documentary beat about the exact documentary subject.",
    candidates: [candidate, ...(competingCandidate ? [competingCandidate] : [])],
  };
  // Keep a deliberately incomplete legacy graph in the same candidate batch. The exact per-unit
  // route must never ask solve()/resolveByExpansion() to reason about these rows.
  const legacyItems = Object.fromEntries(Array.from({length: 194}, (_, index) => {
    const name = `legacy-allocation-${String(index).padStart(3, "0")}`;
    return [name, {outcome: "selected", mediaType: "image", mustShow: [name], mustAvoid: [], candidates: [{id: `legacy:${index}`, mediaType: "image"}]}];
  }));
  const candidates = {schemaVersion: 2, episode, batchHash, producerRunId: "fixture-producer", items: {[allocationId]: targetRecord, ...legacyItems}};
  const candidatesPath = "assets/history/_review/candidates.json";
  writeJson(root, candidatesPath, candidates);
  const shortlistPath = "assets/history/_review/shortlist.json";
  writeJson(root, shortlistPath, {schemaVersion: 1, episode, batchHash, items: {[allocationId]: [candidateId, ...(competingCandidate ? [competingCandidateId] : [])]}});

  const priorItems = {"legacy-allocation-000": {pick: "legacy:prior", authoredBy: {provider: "fixture", model: "prior"}}};
  const priorAssignment = {status: "INCOMPLETE", candidateBatchHash: batchHash, finalSelections: 0, provisionalSelections: priorItems, unresolved: [allocationId, ...Object.keys(legacyItems)], unresolvedDetails: {}};
  const selectionsPath = "assets/history/_review/selections.json";
  writeJson(root, selectionsPath, {schemaVersion: 2, episode, batchHash, items: priorItems, assignmentState: priorAssignment, verifierExclusions: {schemaVersion: 1, episode, batchHash, entries: []}});
  const parentSelectionsSha256 = sha(fs.readFileSync(path.join(root, selectionsPath)));

  const routeFingerprint = "a".repeat(64);
  const providerBucket = `bucket:${sha("fixture-gemini-project").slice(0, 24)}`;
  // Keep the sealed fixture identity on the same canonical inputs as the producer. A schema
  // drift must make this exact unit stale rather than silently rebinding the old verdict.
  const reviewResponseSchema = buildReviewResponseJsonSchema({requirements: targetRecord, candidate});
  const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({requirements: targetRecord, candidate, mediaType: candidate.mediaType, capability: "image-semantic", reviewerCapability: "image-semantic", schema: reviewResponseSchema});
  const stableReviewContract = hashReviewAdmissibilityContract(reviewAdmissibilityManifest);
  const reviewExecutionManifest = buildReviewExecutionManifest({execution: {episode, stage: "S15", allocationId, candidateId, artifactHash}, route: {provider: "gemini", model: "gemini-3.5-flash-lite", route: "direct-qualified/gemini-3.5-flash-lite"}, recovery: {recoveryId, frontierDigest}});
  const stableExecutionContract = executionContractSha256(reviewExecutionManifest);
  const selectionProjectionManifest = buildSelectionProjectionManifest({selection: {allocationId, candidateId, artifactHash}, assignment: {batchHash}, planner: {reviewContract}});
  const stableProjectionContract = hashSelectionProjection(selectionProjectionManifest);
  const stableUnit = {reviewAdmissibilityContractSha256: stableReviewContract, reviewAdmissibilityManifest, reviewExecutionContractSha256: stableExecutionContract, reviewExecutionManifest, selectionProjectionSha256: stableProjectionContract, selectionProjectionManifest};
  const competingExecutionManifest = buildReviewExecutionManifest({execution: {episode, stage: "S15", allocationId, candidateId: competingCandidateId, artifactHash: competingArtifactHash}, route: {provider: "gemini", model: "gemini-3.5-flash-lite", route: "direct-qualified/gemini-3.5-flash-lite"}, recovery: {recoveryId, frontierDigest}});
  const competingProjectionManifest = buildSelectionProjectionManifest({selection: {allocationId, candidateId: competingCandidateId, artifactHash: competingArtifactHash}, assignment: {batchHash}, planner: {reviewContract}});
  const competingStableUnit = {reviewAdmissibilityContractSha256: stableReviewContract, reviewAdmissibilityManifest, reviewExecutionContractSha256: executionContractSha256(competingExecutionManifest), reviewExecutionManifest: competingExecutionManifest, selectionProjectionSha256: hashSelectionProjection(competingProjectionManifest), selectionProjectionManifest: competingProjectionManifest};
  const routeAdapter = {
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    route: "direct-qualified/gemini-3.5-flash-lite",
    actualResolvedProvider: "gemini",
    actualResolvedModel: "gemini-3.5-flash-lite",
    qualificationFingerprint: routeFingerprint,
    actualQualificationFingerprint: routeFingerprint,
    providerProjectKeyBucket: providerBucket,
    actualProviderProjectKeyBucket: providerBucket,
    adapterContractVersion: reviewContract,
  };
  const routing = {"image-semantic": {selected: "direct-qualified-gemini-fixture", directQualifiedAdapter: routeAdapter, contract: reviewContract}};
  const summaryBase = {schemaVersion: 1, status: "read-only-plan", episode, stage: "S15", recoveryId, recoveryToken, frontierDigest, batchHash, routing, transmissionOpened: false, providerCalls: 0, adaptiveWidening: false, broadReplayForbidden: true};
  const parentSummaryRelative = "build/runtime/maintenance/s15-parent-summary.json";
  const successorSummaryRelative = "build/runtime/maintenance/s15-successor-summary.json";
  writeJson(root, parentSummaryRelative, {...summaryBase, kind: "s15-exact-dispatch-summary", units: []});
  const candidateBatchSha256 = sha(fs.readFileSync(path.join(root, candidatesPath)));
  const successorUnits = [{allocationIds: [allocationId], allocationId, candidateId, sourceWorkId, artifactHash, artifactPath: artifactRelative, reviewContract, ...stableUnit, capability: "image-semantic", modality: "image"}];
  if (competingCandidate) successorUnits.push({allocationIds: [allocationId], allocationId, candidateId: competingCandidateId, sourceWorkId: competingSourceWorkId, artifactHash: competingArtifactHash, artifactPath: competingArtifactRelative, reviewContract, ...competingStableUnit, capability: "image-semantic", modality: "image"});
  if (competingCandidate) successorUnits.push({...successorUnits[0], sourceWorkId: siblingSourceWorkId});
  const successor = {...summaryBase, kind: "s15-successor-dispatch-summary-seal-v1", parentDispatchSummaryPath: parentSummaryRelative, parentDispatchSummarySha256: sha(fs.readFileSync(path.join(root, parentSummaryRelative))), candidateBatchPath: candidatesPath, candidateBatchSha256, units: successorUnits};
  writeJson(root, successorSummaryRelative, successor);
  const frontierRelative = "assets/history/_review/fixture-exact-frontier.json";
  const frontierRows = [{allocationId, candidateId, sourceWorkId, artifactHash, reviewContract, ...stableUnit, mediaType: "image", capability: "image-semantic", modality: "image"}];
  if (competingCandidate) frontierRows.push({allocationId, candidateId: competingCandidateId, sourceWorkId: competingSourceWorkId, artifactHash: competingArtifactHash, reviewContract, ...competingStableUnit, mediaType: "image", capability: "image-semantic", modality: "image"});
  if (competingCandidate) frontierRows.push({...frontierRows[0], sourceWorkId: siblingSourceWorkId});
  writeJson(root, frontierRelative, {schemaVersion: 1, kind: "s15-deficiency-new-only-review-frontier-v1", episode, recoveryId, recoveryToken, frontierDigest, batchHash, inferenceRouteSealPath: successorSummaryRelative, rows: frontierRows});
  const frontierSha256 = sha(fs.readFileSync(path.join(root, frontierRelative)));

  const stageRunId = `fixture-stage-${Date.now()}`;
  const stageToken = crypto.randomBytes(32).toString("hex");
  writeJson(root, "build/production_mode.json", {schemaVersion: 1, episode, mode: "production"});
  writeJson(root, "build/stage_journal.json", {schemaVersion: 1, active: {[stageRunId]: {pid: process.pid, updatedAt: new Date().toISOString(), details: {internalTokenHash: sha(stageToken), allowDescendants: true}}}});
  writeJson(root, "build/runtime/build_delegation.json", {schemaVersion: 1, status: "active", delegationId: "fixture-delegation", authorizedBy: "user", authority: "delegated-by-user", approvals: [], capabilities: ["production-recovery"], scope: {episode, capabilities: ["production-recovery"]}, expiresAt: "2099-01-01T00:00:00.000Z", mediaReviewTransmission: {schemaVersion: 1, enabled: true, delegationId: "fixture-delegation", authority: "delegated-by-user", episodeScope: [episode], allowedPurposes: ["candidate-review"], allowedProviders: ["gemini"], authorizedAt: new Date().toISOString()}});
  writeJson(root, "build/gate_manifest.json", {schemaVersion: 1, pinnedAt: new Date().toISOString(), pinnedBy: "fixture", files: hashGateFiles(root)});

  const preloadPath = path.join(root, "fixture_provider_preload.mjs");
  const providerCallCounterPath = path.join(root, "fixture_provider_calls.txt");
  const score = semanticReject ? 1 : (differentWinner ? 8 : 9);
  const response = {verifiedContent: "The exact documentary subject is visibly present in the fixture preview.", scorecard: {semantic: score, tone: score, audienceFit: score, editability: score, quality: score}, reason: semanticReject ? "The fixture preview does not substantively support the declared documentary subject." : "The fixture preview visibly supports the exact documentary subject with clear framing.", mustShowEvidence: [{requirement: "the exact documentary subject", evidence: semanticReject ? "The declared subject is not visibly supported." : "The exact documentary subject is clearly visible in frame."}], mustAvoidEvidence: [{exclusion: "a competing subject", verifiedAbsent: true, evidence: "No competing subject appears in the fixture preview."}]};
  const competingResponse = {...response, verifiedContent: "The higher-scoring global winner visibly supports the exact documentary subject.", scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9}, reason: "The higher-scoring global winner visibly supports the exact documentary subject with clear framing.", mustShowEvidence: [{requirement: "the exact documentary subject", evidence: "The exact documentary subject is clearly visible in the global winner frame."}]};
  fs.writeFileSync(preloadPath, `import fs from "node:fs";\nconst providerCallCounterPath = ${JSON.stringify(providerCallCounterPath)};\nconst noteProviderCall = () => { let count = 0; try { count = Number(fs.readFileSync(providerCallCounterPath, "utf8")) || 0; } catch {} fs.writeFileSync(providerCallCounterPath, String(count + 1)); };\nconst response = ${JSON.stringify(response)}; const competingResponse = ${JSON.stringify(competingResponse)};\nconst json = async () => ({totalTokens: 1});\nglobalThis.fetch = async (input, init) => { noteProviderCall(); const url = String(input?.url || input); if (url.includes(":countTokens")) return new Response(JSON.stringify(await json()), {status: 200, headers: {"content-type": "application/json"}}); if (url.includes(":generateContent")) { const body = String(init?.body || ""); const chosen = ${differentWinner ? `body.includes(${JSON.stringify(competingCandidateId)}) ? competingResponse : response` : "response"}; return ${transportFailure ? `new Response(JSON.stringify({error: {message: "fixture provider unavailable"}}), {status: 503, headers: {"content-type": "application/json"}})` : `new Response(JSON.stringify({candidates: [{content: {parts: [{text: JSON.stringify(chosen)}]}, finishReason: "STOP"}], usageMetadata: {promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2}}), {status: 200, headers: {"content-type": "application/json"}})`}; } throw new Error("unexpected fixture provider URL: " + url); };\n`);

  return {root, episode, recoveryId, recoveryToken, frontierDigest, batchHash, sourceWorkId, allocationId, candidateId, artifactHash, reviewContract, frontierRelative, frontierSha256, successorSummaryRelative, providerFingerprint: routeFingerprint, providerBucket, selectionsPath, parentSelectionsSha256, priorItems, priorAssignment, legacyItems, stageRunId, stageToken, preloadPath, providerCallCounterPath, response, competingCandidateId, competingSourceWorkId, competingArtifactHash, siblingSourceWorkId};
}

function readAdmissibleExactSidecars(fixture) {
  const dir = path.join(fixture.root, "assets/history/_review");
  return fs.readdirSync(dir).filter(name => name.endsWith(".json")).flatMap(name => {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      return value?.kind === "s15-deficiency-review-verdict-v1" && value?.admissible === true ? [{name, value}] : [];
    } catch {
      return [];
    }
  });
}

function runFixture(options = {}) {
  const fixture = fixtureRoot(options);
  if (options.solverMode) {
    // Solver mode receives the sealed frontier, not a per-unit sourceWorkId. Keep the
    // production-shaped candidate row source-free so this proves the resolver consumes the
    // frontier tuple rather than accidentally passing because candidate provenance was copied.
    const candidatesPath = path.join(fixture.root, "assets/history/_review/candidates.json");
    const candidates = JSON.parse(fs.readFileSync(candidatesPath, "utf8"));
    if (options.solverForeign) candidates.items[fixture.allocationId].candidates[0].sourceWorkId = fixture.sourceWorkId;
    else delete candidates.items[fixture.allocationId].candidates[0].sourceWorkId;
    // Isolate the exact solver row from the intentionally incomplete legacy graph. Those rows
    // remain in the batch but are not selected work for this invocation.
    if (!options.reconciliationMode) for (const [name, item] of Object.entries(candidates.items)) if (name !== fixture.allocationId) item.outcome = "unselected";
    fs.writeFileSync(candidatesPath, `${JSON.stringify(candidates, null, 2)}\n`);

    const successorPath = path.join(fixture.root, fixture.successorSummaryRelative);
    const successor = JSON.parse(fs.readFileSync(successorPath, "utf8"));
    successor.candidateBatchSha256 = sha(fs.readFileSync(candidatesPath));
    const frontierPath = path.join(fixture.root, fixture.frontierRelative);
    const frontier = JSON.parse(fs.readFileSync(frontierPath, "utf8"));
    if (options.solverAmbiguous) {
      const alternateSourceWorkId = `${fixture.sourceWorkId}-ambiguous`;
      successor.units.push({...successor.units[0], sourceWorkId: alternateSourceWorkId});
      frontier.rows.push({...frontier.rows[0], sourceWorkId: alternateSourceWorkId});
    } else if (options.solverForeign) {
      frontier.rows[0] = {...frontier.rows[0], sourceWorkId: `${fixture.sourceWorkId}-foreign`};
    }
    fs.writeFileSync(successorPath, `${JSON.stringify(successor, null, 2)}\n`);
    fs.writeFileSync(frontierPath, `${JSON.stringify(frontier, null, 2)}\n`);
    fixture.frontierSha256 = sha(fs.readFileSync(frontierPath));
    if (options.reconciliationMode) {
      const selectionsPath = path.join(fixture.root, fixture.selectionsPath);
      const selections = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
      const selection = {pick: fixture.candidateId, scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9}, reason: "Fixture evidence confirms the exact documentary subject is visibly present and usable.", verifiedContent: "The exact documentary subject is clearly visible in the fixture preview.", reviewTier: "strict", rejected: []};
      selections.candidateVerdicts = {};
      selections.assignmentState = {...selections.assignmentState, provisionalSelections: options.differentWinner ? {} : {[fixture.allocationId]: {...selection, selectionState: "PROVISIONALLY_SELECTED"}}, unresolved: [fixture.allocationId, ...Object.keys(fixture.legacyItems)]};
      fs.writeFileSync(selectionsPath, `${JSON.stringify(selections, null, 2)}\n`);
    }
  }
  const expectedBucket = options.expectedBucket === null ? "" : (options.expectedBucket || fixture.providerBucket);
  const env = {
    ...process.env,
    PRODUCTION_AGENT: "agent",
    STAGE_RUN_ID: fixture.stageRunId,
    PIPELINE_INTERNAL_TOKEN: fixture.stageToken,
    PIPELINE_STAGE_OWNER_PID: String(process.pid),
    EPISODE_ID: fixture.episode,
    WASSUP_DOC_DATA_DIR: path.join(fixture.root, "data"),
    GEMINI_API_KEY: "fixture-gemini-key",
    GEMINI_API_KEY_QUOTA_GROUP: "fixture-gemini-project",
    S15_EXACT_FRONTIER_PATH: fixture.frontierRelative,
    S15_EXACT_FRONTIER_SHA256: fixture.frontierSha256,
    S15_EXACT_NEW_ONLY_FRONTIER: fixture.frontierRelative,
    S15_EXACT_NEW_ONLY_FRONTIER_SHA256: fixture.frontierSha256,
    S15_EXACT_SOURCE_WORK_ID: fixture.sourceWorkId,
    S15_EXACT_ALLOCATION_ID: fixture.allocationId,
    S15_EXACT_CANDIDATE_ID: fixture.candidateId,
    S15_EXACT_RECOVERY_ID: fixture.recoveryId,
    S15_EXACT_RECOVERY_TOKEN: fixture.recoveryToken,
    S15_EXACT_FRONTIER_DIGEST: fixture.frontierDigest,
    S15_EXACT_REVIEW_CONTRACT: fixture.reviewContract,
    S15_EXACT_VERDICT_PATH: "assets/history/_review/fixture-exact-verdict.json",
    S15_EXACT_DISPATCH_SUMMARY_PATH: fixture.successorSummaryRelative,
    S15_EXACT_DISPATCH_SUMMARY_SHA256: sha(fs.readFileSync(path.join(fixture.root, fixture.successorSummaryRelative))),
    S15_EXACT_PARENT_SELECTIONS_PATH: fixture.selectionsPath,
    S15_EXACT_PARENT_SELECTIONS_SHA256: fixture.parentSelectionsSha256,
    S15_EXACT_PARENT_ASSIGNMENT_SHA256: s15ExactParentAssignmentSha256(JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.selectionsPath), "utf8"))),
    S15_EXACT_INFERENCE_PROVIDER: "gemini",
    S15_EXACT_INFERENCE_MODEL: "gemini-3.5-flash-lite",
    S15_EXACT_INFERENCE_ACTUAL_RESOLVED_PROVIDER: "gemini",
    S15_EXACT_INFERENCE_ACTUAL_RESOLVED_MODEL: "gemini-3.5-flash-lite",
    S15_EXACT_INFERENCE_ROUTE: "direct-qualified/gemini-3.5-flash-lite",
    S15_EXACT_INFERENCE_QUALIFICATION_FINGERPRINT: fixture.providerFingerprint,
    S15_EXACT_INFERENCE_ACTUAL_QUALIFICATION_FINGERPRINT: fixture.providerFingerprint,
    S15_EXACT_INFERENCE_PROVIDER_PROJECT_KEY_BUCKET: expectedBucket,
    S15_EXACT_INFERENCE_ACTUAL_PROVIDER_PROJECT_KEY_BUCKET: options.provenanceMismatch ? "bucket:wrong-project" : fixture.providerBucket,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --import=${pathToFileURL(fixture.preloadPath).href}`.trim(),
  };
  if (options.reconciliationMode) {
    // Warm the isolated schema-2 ledger through the real exact review path, then emulate the live
    // overwritten checkpoint by removing only its candidateVerdicts. The reconstruction run below
    // must recover the target from this eligible ledger row, not from a seeded checkpoint verdict.
    const warmResult = spawnSync(process.execPath, [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode], {cwd: fixture.root, env, encoding: "utf8", timeout: 120000});
    if (warmResult.status !== 0) throw new Error(`fixture ledger warm-up failed: ${warmResult.stderr}\n${warmResult.stdout}`);
    if (options.differentWinner) {
      // Each fixture call is a distinct provider project for scoring purposes; remove only the
      // isolated harness counters so the second canonical ledger row is authored without waiting
      // on the first call's synthetic one-request quota.
      for (const relative of ["build/analytics/llm_gemini_usage.json", "build/runtime/provider_rate_limit_state.json"]) {
        fs.rmSync(path.join(fixture.root, relative), {force: true});
      }
      const competingEnv = {
        ...env,
        S15_EXACT_SOURCE_WORK_ID: fixture.competingSourceWorkId,
        S15_EXACT_CANDIDATE_ID: fixture.competingCandidateId,
        S15_EXACT_VERDICT_PATH: "assets/history/_review/fixture-competing-verdict.json",
      };
      const competingWarmResult = spawnSync(process.execPath, [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode], {cwd: fixture.root, env: competingEnv, encoding: "utf8", timeout: 120000});
      if (competingWarmResult.status !== 0) throw new Error(`competing fixture ledger warm-up failed: ${competingWarmResult.stderr}\n${competingWarmResult.stdout}`);
    }
    const selectionsPath = path.join(fixture.root, fixture.selectionsPath);
    const warmed = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
    const expectedWarmVerdicts = options.differentWinner ? 2 : 1;
    if ((warmed.candidateVerdicts?.[fixture.allocationId]?.length || 0) !== expectedWarmVerdicts) throw new Error(`fixture ledger warm-up produced ${warmed.candidateVerdicts?.[fixture.allocationId]?.length || 0}/${expectedWarmVerdicts} exact verdicts`);
    warmed.candidateVerdicts = {};
    warmed.items = fixture.priorItems;
    warmed.assignmentState = {...warmed.assignmentState, provisionalSelections: options.differentWinner ? {} : {[fixture.allocationId]: {pick: fixture.candidateId, selectionState: "PROVISIONALLY_SELECTED"}}, unresolved: [fixture.allocationId, ...Object.keys(fixture.legacyItems)]};
    fs.writeFileSync(selectionsPath, `${JSON.stringify(warmed, null, 2)}\n`);
  }
  if (options.ledgerReconcile) {
    // Warm one eligible schema-2 row through the real reviewer, then emulate the live overwritten
    // checkpoint and exhausted recovery history. The ledger-reconcile mode must recover only this
    // current shortlist row, with transmission closed, without touching recovery/work-order state.
    const selectionsPath = path.join(fixture.root, fixture.selectionsPath);
    let warmed;
    if (!options.ledgerAllMiss) {
      const warmResult = spawnSync(process.execPath, [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode], {cwd: fixture.root, env, encoding: "utf8", timeout: 120000});
      if (warmResult.status !== 0) throw new Error(`ledger fixture warm-up failed: ${warmResult.stderr}\n${warmResult.stdout}`);
      warmed = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
      if ((warmed.candidateVerdicts?.[fixture.allocationId]?.length || 0) !== 1) throw new Error("ledger fixture warm-up did not publish one schema-2 verdict");
      // Emulate a real contract/prompt evolution without changing the current candidate bytes. The
      // ordinary signature and prompt lookups must miss, while exact route provenance remains bound
      // to the current episode, candidate batch, allocation, source work, artifact and contract.
      const ledgerFile = path.join(fixture.root, "data", "media-knowledge", "ledger.sqlite3");
      const db = new DatabaseSync(ledgerFile);
      const row = db.prepare("SELECT * FROM reviews WHERE provider = ? AND provider_id = ? AND content_sha256 = ?").get("pexels", "fixture-exact-provider-id", fixture.artifactHash);
      if (!row) throw new Error("ledger fixture warm-up produced no canonical database row");
      const authored = JSON.parse(row.authored_by_json);
      authored.promptSha256 = "f".repeat(64);
      db.prepare("UPDATE reviews SET ledger_key = ?, signature = ?, authored_by_json = ? WHERE ledger_key = ?").run("fixture-prompt-drift-valid", "e".repeat(64), JSON.stringify(authored), row.ledger_key);
      const foreign = structuredClone(authored);
      foreign.routeProvenance.reviewUnits = foreign.routeProvenance.reviewUnits.map(unit => ({...unit, sourceWorkId: "source-work-foreign-sibling"}));
      db.prepare(`INSERT INTO reviews (ledger_key, provider, provider_id, content_sha256, signature, media_type, verdict_json, authored_by_json, review_eligible, first_recorded_at, last_recorded_at, episode_ids_json, reuse_count, last_reused_at, legacy)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, NULL, 0)`).run("fixture-prompt-drift-foreign", row.provider, row.provider_id, row.content_sha256, "d".repeat(64), row.media_type, row.verdict_json, JSON.stringify(foreign), row.first_recorded_at, "9999-12-31T23:59:59.999Z", row.episode_ids_json);
      if (options.ledgerInadmissible) {
        const malformedVerdict = JSON.parse(row.verdict_json);
        malformedVerdict.selection.mustAvoidEvidence[0].verifiedAbsent = false;
        db.prepare("UPDATE reviews SET verdict_json = ? WHERE ledger_key = ?").run(JSON.stringify(malformedVerdict), "fixture-prompt-drift-valid");
      }
      if (options.ledgerMalformedFloor) {
        const malformedVerdict = JSON.parse(row.verdict_json);
        malformedVerdict.passesFloor = "false";
        malformedVerdict.passesTolerance = false;
        db.prepare("UPDATE reviews SET verdict_json = ? WHERE ledger_key = ?").run(JSON.stringify(malformedVerdict), "fixture-prompt-drift-valid");
      }
      db.close();
    } else {
      warmed = JSON.parse(fs.readFileSync(selectionsPath, "utf8"));
    }
    warmed.candidateVerdicts = {};
    warmed.items = fixture.priorItems;
    warmed.assignmentState = {...warmed.assignmentState, provisionalSelections: {}, unresolved: [fixture.allocationId, ...Object.keys(fixture.legacyItems)]};
    fs.writeFileSync(selectionsPath, `${JSON.stringify(warmed, null, 2)}\n`);
    const exhaustedMarker = {
      schemaVersion: 1,
      episode: fixture.episode,
      batchHash: fixture.batchHash,
      mode: "frontier",
      status: "exhausted",
      recoveryId: fixture.recoveryId,
      adaptiveWidening: false,
      names: [fixture.allocationId],
    };
    const exhaustedMarkerPath = writeJson(fixture.root, "assets/history/_review/typed_frontier_review.json", exhaustedMarker);
    fixture.ledgerMarkerRelative = "assets/history/_review/typed_frontier_review.json";
    fixture.ledgerMarkerSha256 = sha(fs.readFileSync(exhaustedMarkerPath));
    const delegationPath = path.join(fixture.root, "build/runtime/build_delegation.json");
    const delegation = JSON.parse(fs.readFileSync(delegationPath, "utf8"));
    delegation.mediaReviewTransmission.enabled = false;
    fs.writeFileSync(delegationPath, `${JSON.stringify(delegation, null, 2)}\n`);
    for (const key of Object.keys(env)) if (key.startsWith("S15_EXACT_")) delete env[key];
  }
  if (options.solverMode) {
    // This mirrors the canonical supervisor solver step: no per-unit source identity is passed;
    // only the sealed frontier and its hash-bound solver result path are supplied.
    delete env.S15_EXACT_SOURCE_WORK_ID;
    delete env.S15_EXACT_ALLOCATION_ID;
    delete env.S15_EXACT_CANDIDATE_ID;
    delete env.S15_EXACT_REVIEW_CONTRACT;
    delete env.S15_EXACT_VERDICT_PATH;
    env.S15_EXACT_SOLVER_ORDER_ID = "fixture-exact-solver-order";
    env.S15_EXACT_SOLVER_RESULT_PATH = "assets/history/_review/fixture-exact-solver-result.json";
    if (options.reconciliationMode) {
      env.S15_EXACT_PARENT_RECONCILIATION = "1";
      env.S15_EXACT_RECONSTRUCTION_RECEIPT_PATH = "assets/history/_review/fixture-exact-parent-reconstruction.json";
    }
  }
  const args = options.ledgerReconcile
    ? [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--ledger-reconcile", "--all", "--episode", fixture.episode]
    : [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode];
  const result = spawnSync(process.execPath, args, {cwd: fixture.root, env, encoding: "utf8", timeout: 120000});
  const selections = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.selectionsPath), "utf8"));
  const verdictPath = path.join(fixture.root, "assets/history/_review/fixture-exact-verdict.json");
  const verdict = fs.existsSync(verdictPath) ? JSON.parse(fs.readFileSync(verdictPath, "utf8")) : null;
  const solverPath = path.join(fixture.root, "assets/history/_review/fixture-exact-solver-result.json");
  const solverResult = fs.existsSync(solverPath) ? JSON.parse(fs.readFileSync(solverPath, "utf8")) : null;
  const reconstructionPath = path.join(fixture.root, "assets/history/_review/fixture-exact-parent-reconstruction.json");
  const reconstructionReceipt = fs.existsSync(reconstructionPath) ? JSON.parse(fs.readFileSync(reconstructionPath, "utf8")) : null;
  return {fixture, result, selections, verdict, solverResult, reconstructionReceipt, env, admissibleExactSidecars: readAdmissibleExactSidecars(fixture)};
}

function runMaterializationFollowupConsumer({missingPath = false, missingSha = false, foreignIdentity = false, globalReplacement = false, driftSummary = false, noAuthority = false} = {}) {
  const fixture = fixtureRoot();
  const jobId = "materialization-production-fixture";
  const canonicalSummaryRelative = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
  const successor = JSON.parse(fs.readFileSync(path.join(fixture.root, fixture.successorSummaryRelative), "utf8"));
  const parentSummary = {
    ...successor,
    kind: "s15-exact-dispatch-summary",
  };
  writeJson(fixture.root, canonicalSummaryRelative, parentSummary);
  writeJson(fixture.root, "assets/history/_review/frontier_expansion.json", {
    schemaVersion: 1,
    episode: fixture.episode,
    batchHash: fixture.batchHash,
    requestedAt: new Date().toISOString(),
    pairs: [{name: fixture.allocationId, candidateId: fixture.candidateId}],
  });
  const requestSha256 = sha(fs.readFileSync(path.join(fixture.root, "assets/history/_review/frontier_expansion.json")));
  const stage = {id: "S15", persistentSupervisor: {materializationRecovery: {stageId: "S14", requestFile: "assets/history/_review/frontier_expansion.json", maxAttempts: 1}}};
  const recovery = {stageId: "S14", batchHash: fixture.batchHash, requestSha256, pairs: [{name: fixture.allocationId, candidateId: fixture.candidateId}], attempts: 1, maxAttempts: 1};
  const sealed = sealMaterializationFollowupDispatch({root: fixture.root, job: {episode: fixture.episode, jobId, state: {}}, stage, recovery});
  assert.ok(sealed, "real-production materialization producer must mint a marker-bound child seal from the canonical S15 route/contract plan");
  const materializationSummaryRelative = sealed.summaryPath;
  assert.equal(materializationSummaryRelative, s15MaterializationFollowupDispatchPath(sealed.recoveryId));
  assert.equal(sealed.summary.jobId, jobId);
  assert.equal(sealed.summary.transmissionOpened, false);
  assert.equal(sealed.summary.providerCalls, 0);
  assert.equal(sealed.summary.networkRequests, 0);
  assert.equal(sealed.summary.productionTransmissionAuthority?.grantedBySeal, false, "production child seal never grants transmission authority");
  const summarySha256 = sealed.summarySha256;
  const marker = {
    schemaVersion: 1,
    mode: "frontier",
    episode: fixture.episode,
    jobId: foreignIdentity ? `${jobId}-foreign` : jobId,
    batchHash: fixture.batchHash,
    names: [fixture.allocationId],
    reviewScope: "materialization-follow-up",
    hydrateLedger: false,
    recoveryId: sealed.recoveryId,
    frontierDigest: sealed.frontierDigest,
    dispatchSummaryPath: missingPath ? "" : (globalReplacement ? canonicalSummaryRelative : materializationSummaryRelative),
    dispatchSummarySha256: missingSha ? "" : summarySha256,
  };
  if (globalReplacement) {
    // Forge the GLOBAL file with the materialization child kind and exact child identities. The
    // consumer must still reject it structurally because only the derived per-recovery path is
    // admissible for a materialization-follow-up marker.
    const forgedGlobal = {...sealed.summary};
    writeJson(fixture.root, canonicalSummaryRelative, forgedGlobal);
    marker.dispatchSummarySha256 = sha(fs.readFileSync(path.join(fixture.root, canonicalSummaryRelative)));
  }
  writeJson(fixture.root, "assets/history/_review/typed_frontier_review.json", marker);
  if (driftSummary) fs.appendFileSync(path.join(fixture.root, materializationSummaryRelative), "\n");
  if (noAuthority) {
    const delegationPath = path.join(fixture.root, "build/runtime/build_delegation.json");
    const delegation = JSON.parse(fs.readFileSync(delegationPath, "utf8"));
    delegation.mediaReviewTransmission = {...delegation.mediaReviewTransmission, enabled: false};
    fs.writeFileSync(delegationPath, `${JSON.stringify(delegation, null, 2)}\n`);
  }
  const env = {
    ...process.env,
    PRODUCTION_AGENT: "agent",
    STAGE_RUN_ID: fixture.stageRunId,
    PIPELINE_INTERNAL_TOKEN: fixture.stageToken,
    PIPELINE_STAGE_OWNER_PID: String(process.pid),
    EPISODE_ID: fixture.episode,
    WASSUP_DOC_JOB_ID: jobId,
    WASSUP_DOC_DATA_DIR: path.join(fixture.root, "data"),
    GEMINI_API_KEY: "fixture-gemini-key",
    GEMINI_API_KEY_QUOTA_GROUP: "fixture-gemini-project",
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --import=${pathToFileURL(fixture.preloadPath).href}`.trim(),
  };
  for (const key of Object.keys(env)) if (key.startsWith("S15_EXACT_")) delete env[key];
  const result = spawnSync(process.execPath, [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode], {
    cwd: fixture.root, env, encoding: "utf8", timeout: 120000,
  });
  let providerCalls = 0;
  try { providerCalls = Number(fs.readFileSync(fixture.providerCallCounterPath, "utf8")) || 0; } catch {}
  return {fixture, result, providerCalls, sealed, recovery, stage, jobId};
}

const success = runFixture({expectedBucket: null});
assert.equal(success.result.status, 0, `exact review with an incomplete legacy graph must succeed:\n${success.result.stderr}\n${success.result.stdout}`);
assert.equal(success.verdict?.kind, "s15-deficiency-review-verdict-v1");
assert.equal(success.verdict?.admissible, true);
assert.equal(success.admissibleExactSidecars.length, 1, "exact review emits one admissible sidecar");
for (const field of ["recoveryId", "recoveryToken", "frontierDigest", "allocationId", "candidateId", "sourceWorkId", "artifactHash", "reviewContract", "requestedCapability", "route", "requestedProvider", "requestedModel", "actualResolvedProvider", "actualResolvedModel", "qualificationFingerprint", "providerProjectKeyBucket", "selection", "verdict"]) assert.ok(success.verdict?.[field], `sidecar binds ${field}`);
// The real sealed-unit projection must carry all stable identities at the top level, not only
// inside selection.  The restored residual admission boundary consumes these exact fields before
// mutating selections, so a dropped/mismatched identity cannot be rebuilt from the current
// candidate or an unrelated parent row.  The bridge regression separately exercises the
// provider-free admission/mismatch path; this assertion proves the producer emitted its inputs.
for (const field of ["reviewAdmissibilityContractSha256", "reviewExecutionContractSha256", "selectionProjectionSha256"]) assert.match(String(success.verdict?.[field] || ""), /^[a-f0-9]{64}$/, `sidecar binds ${field}`);
assert.equal(success.verdict?.sourceWorkId, success.fixture.sourceWorkId, "projected verdict binds sealed sourceWorkId");
assert.equal(success.verdict?.selection?.sourceWorkId, success.fixture.sourceWorkId, "projected selection binds sealed sourceWorkId");
for (const field of ["reviewAdmissibilityContractSha256", "reviewExecutionContractSha256", "selectionProjectionSha256"]) assert.equal(success.verdict?.selection?.[field], success.verdict?.[field], `selection and verdict agree on ${field}`);
assert.equal(success.verdict.providerProjectKeyBucket, success.fixture.providerBucket, "sidecar persists the provider-resolved bucket when the presealed expectation is absent");
assert.deepEqual(success.selections.items, success.fixture.priorItems, "exact review does not mutate global selectionDoc.items");
assert.deepEqual(success.selections.assignmentState, success.fixture.priorAssignment, "exact review does not mutate assignmentState");
assert.doesNotMatch(`${success.result.stdout}\n${success.result.stderr}`, /\bsolve\(\)|ADAPTIVE REVIEW FRONTIER|frontier_expansion\.json|shortlist_gaps\.json|unresolved gaps/i, "exact review does not enter global/adaptive work");

const materializationConsumer = runMaterializationFollowupConsumer();
assert.notEqual(materializationConsumer.result.status, 3, `real materialization-follow-up consumer must pass the marker-selected read-only summary boundary before any later solver residual:\n${materializationConsumer.result.stderr}\n${materializationConsumer.result.stdout}`);
assert.match(`${materializationConsumer.result.stdout}\n${materializationConsumer.result.stderr}`, /sealed exact S15 scope 1 missing unit/i,
  "actual consumer reports one admitted hash-bound materialization unit");
assert.doesNotMatch(`${materializationConsumer.result.stdout}\n${materializationConsumer.result.stderr}`, /refusing global-summary fallback|unsealed exact S15 frontier/i,
  "actual consumer does not fall back to or reject through the global summary when the marker seal is current");
assert.equal(materializationConsumer.sealed.summary.parentDispatchSummaryPath, "build/runtime/maintenance/s15_exact_dispatch_summary.json",
  "production child seal records its canonical parent route/contract plan without making that global path consumer authority");
assert.equal(sealMaterializationFollowupDispatch({root: materializationConsumer.fixture.root,
  job: {episode: materializationConsumer.fixture.episode, jobId: materializationConsumer.jobId, state: {}}, stage: materializationConsumer.stage,
  recovery: {...materializationConsumer.recovery, pairs: [{name: materializationConsumer.fixture.allocationId, candidateId: "fixture:same-count-substitution"}]}}), null,
  "real-production producer rejects same-count recovery pair substitution against the reread materialization request");
for (const [label, options] of [
  ["missing marker path", {missingPath: true}],
  ["missing marker SHA", {missingSha: true}],
  ["foreign marker identity", {foreignIdentity: true}],
  ["summary bytes drift", {driftSummary: true}],
  ["global-summary replacement", {globalReplacement: true}],
]) {
  const rejected = runMaterializationFollowupConsumer(options);
  assert.equal(rejected.result.status, 3, `${label} must fail at the actual consumer seal boundary`);
  assert.equal(rejected.providerCalls, 0, `${label} must fail before any provider review`);
  assert.match(`${rejected.result.stdout}\n${rejected.result.stderr}`, /materialization follow-up dispatch seal invalid.*refusing global-summary fallback/i,
    `${label} must report the typed no-fallback materialization boundary`);
}
const materializationNoAuthority = runMaterializationFollowupConsumer({noAuthority: true});
assert.equal(materializationNoAuthority.result.status, 76, `valid production materialization seal without current candidate-review transmission authority must stop at authorization:\n${materializationNoAuthority.result.stderr}\n${materializationNoAuthority.result.stdout}`);
assert.equal(materializationNoAuthority.providerCalls, 0, "no-authority production materialization follow-up performs zero provider/network review calls");
assert.match(`${materializationNoAuthority.result.stdout}\n${materializationNoAuthority.result.stderr}`, /authorization-required/i,
  "no-authority negative reaches the ordinary production transmission boundary after exact seal admission");
assert.doesNotMatch(`${materializationNoAuthority.result.stdout}\n${materializationNoAuthority.result.stderr}`, /materialization follow-up dispatch seal invalid|refusing global-summary fallback/i,
  "missing production transmission authority is not misclassified as a dispatch-seal failure");

const rejection = runFixture({semanticReject: true});
assert.notEqual(rejection.result.status, 0, "semantic rejection fails closed");
assert.equal(rejection.verdict, null, "semantic rejection emits no admissible exact sidecar");
assert.equal(rejection.admissibleExactSidecars.length, 0);
const semanticExclusion = rejection.selections.verifierExclusions?.entries?.find(row => row.allocationId === rejection.fixture.allocationId && row.candidateId === rejection.fixture.candidateId);
assert.equal(semanticExclusion?.reason, "semantic-miss", "exact semantic miss retires the canonical allocation/candidate edge");
assert.equal(semanticExclusion?.artifactHash, rejection.fixture.artifactHash);
assert.equal(semanticExclusion?.sourceWorkId, rejection.fixture.sourceWorkId);
assert.match(String(semanticExclusion?.evidence?.reviewInputSha256 || ""), /^[a-f0-9]{64}$/, "semantic exclusion retains the exact review-input hash");
assert.equal(semanticExclusion?.evidence?.provider, "gemini");
const firstSemanticProviderCalls = Number(fs.readFileSync(rejection.fixture.providerCallCounterPath, "utf8"));
assert.ok(firstSemanticProviderCalls > 0, "semantic fixture performed the one real provider review");
const semanticRetry = spawnSync(process.execPath, [path.join(rejection.fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", rejection.fixture.episode], {cwd: rejection.fixture.root, env: rejection.env, encoding: "utf8", timeout: 120000});
assert.notEqual(semanticRetry.status, 0, "retired exact semantic edge remains fail-closed on restart");
assert.match(`${semanticRetry.stdout}\n${semanticRetry.stderr}`, /canonically verifier-rejected|verifier-rejected/i, "restart reports the canonical exact exclusion");
const retrySemanticProviderCalls = Number(fs.readFileSync(rejection.fixture.providerCallCounterPath, "utf8"));
assert.equal(retrySemanticProviderCalls, firstSemanticProviderCalls, "an exact semantic miss cannot trigger a second provider/network call");

const provenance = runFixture({provenanceMismatch: true});
assert.notEqual(provenance.result.status, 0, "provider provenance mismatch fails closed");
assert.equal(provenance.verdict, null, "provenance mismatch emits no admissible exact sidecar");
assert.equal(provenance.admissibleExactSidecars.length, 0);

const transport = runFixture({transportFailure: true});
assert.equal(transport.result.status, 75, "retryable exact provider transport exits through the sparse defer contract");
assert.equal(transport.verdict, null, "transport defer emits no admissible exact sidecar");
assert.equal(transport.admissibleExactSidecars.length, 0);
assert.ok(fs.existsSync(path.join(transport.fixture.root, "assets/history/_review/transport_review_frontier.json")), "transport defer persists the exact retry frontier");

// The canonical supervisor's solver step has no per-unit sourceWorkId environment value. The
// exact sealed frontier must supply it from the unique allocation/candidate/artifact/contract row.
const solver = runFixture({solverMode: true, expectedBucket: null});
assert.equal(solver.result.status, 0, `exact solver with a source-free candidate must succeed:\n${solver.result.stderr}\n${solver.result.stdout}`);
assert.equal(solver.solverResult?.kind, "s15-deficiency-new-only-solver-result-v1");
assert.equal(solver.solverResult?.admittedEdgeCount, 1);
assert.equal(solver.solverResult?.admittedEdges?.[0]?.sourceWorkId, solver.fixture.sourceWorkId, "solver sidecar recovers sourceWorkId from the sealed frontier row");
assert.deepEqual(solver.selections.items, solver.fixture.priorItems, "exact solver preserves unrelated parent final selections");
assert.equal(solver.selections.assignmentState.provisionalSelections[solver.fixture.allocationId]?.pick, solver.fixture.candidateId, "exact solver merges the newly admitted frontier edge as provisional");
assert.ok(solver.selections.assignmentState.unresolved.includes("legacy-allocation-193"), "exact solver preserves unrelated parent residual allocations");
assert.deepEqual(solver.selections.verifierExclusions, {schemaVersion: 1, episode: solver.fixture.episode, batchHash: "b".repeat(64), entries: []}, "exact solver preserves typed parent exclusions");

const ambiguousSolver = runFixture({solverMode: true, solverAmbiguous: true, expectedBucket: null});
assert.notEqual(ambiguousSolver.result.status, 0, "ambiguous sealed solver tuple fails closed");
assert.doesNotMatch(`${ambiguousSolver.result.stdout}\n${ambiguousSolver.result.stderr}`, /wrote exact successor solver result/i);
assert.equal(ambiguousSolver.solverResult, null, "ambiguous solver scope cannot publish an admitted edge");

const foreignSolver = runFixture({solverMode: true, solverForeign: true, expectedBucket: null});
assert.notEqual(foreignSolver.result.status, 0, "foreign sealed solver tuple fails closed");
assert.doesNotMatch(`${foreignSolver.result.stdout}\n${foreignSolver.result.stderr}`, /wrote exact successor solver result/i);
assert.equal(foreignSolver.solverResult, null, "foreign solver scope cannot publish an admitted edge");

const reconstructed = runFixture({solverMode: true, reconciliationMode: true, expectedBucket: null});
assert.equal(reconstructed.result.status, 0, `provider-free exact parent reconstruction must succeed:\n${reconstructed.result.stderr}\n${reconstructed.result.stdout}`);
assert.equal(reconstructed.solverResult?.reconstructed, true, "solver result records typed provider-free reconstruction");
assert.equal(reconstructed.solverResult?.providerCalls, 0);
assert.equal(reconstructed.solverResult?.networkRequests, 0);
assert.equal(reconstructed.solverResult?.transmissionOpened, false);
assert.equal(reconstructed.reconstructionReceipt?.kind, "s15-exact-parent-reconstruction-v1");
assert.equal(reconstructed.reconstructionReceipt?.providerCalls, 0);
assert.equal(reconstructed.reconstructionReceipt?.transmissionOpened, false);
assert.equal(reconstructed.reconstructionReceipt?.batchHash, reconstructed.fixture.batchHash);
assert.equal(reconstructed.selections.assignmentState.provisionalSelections[reconstructed.fixture.allocationId]?.pick, reconstructed.fixture.candidateId, "reconstruction preserves the already-admitted exact target verdict");
assert.ok(reconstructed.selections.assignmentState.unresolved.includes("legacy-allocation-193"), "ledger misses remain typed unresolved");
// A non-winning exact edge can still be admissible evidence when another candidate wins the
// global assignment. Both rows are reconstructed from the canonical ledger after the
// checkpoint verdict projection is removed; the successor sidecar must retain both edges.
const differentWinner = runFixture({solverMode: true, reconciliationMode: true, differentWinner: true, expectedBucket: null});
assert.equal(differentWinner.result.status, 0, `provider-free reconstruction with a non-winning exact edge must succeed:\n${differentWinner.result.stderr}\n${differentWinner.result.stdout}`);
assert.equal(differentWinner.selections.assignmentState.provisionalSelections[differentWinner.fixture.allocationId]?.pick, differentWinner.fixture.competingCandidateId, "global assignment selects the higher-scoring competing candidate");
assert.equal(differentWinner.solverResult?.admittedEdgeCount, 2, "solver sidecar retains every admissible sealed frontier edge, not only the global winner");
assert.ok(differentWinner.solverResult.admittedEdges.some(row => row.candidateId === differentWinner.fixture.candidateId && row.artifactHash === differentWinner.fixture.artifactHash), "solver sidecar admits the non-winning exact frontier edge from ledger evidence");
assert.ok(differentWinner.solverResult.admittedEdges.some(row => row.candidateId === differentWinner.fixture.competingCandidateId), "solver sidecar also reports the globally selected edge");
assert.ok(!differentWinner.solverResult.admittedEdges.some(row => row.sourceWorkId === differentWinner.fixture.siblingSourceWorkId), "same candidate/artifact under foreign source lineage is not admitted");
assert.equal(differentWinner.solverResult?.providerCalls, 0);
assert.equal(differentWinner.solverResult?.networkRequests, 0);
assert.equal(differentWinner.solverResult?.transmissionOpened, false);
assert.ok(differentWinner.reconstructionReceipt.admittedExactFrontierEdges.some(row => row.candidateId === differentWinner.fixture.candidateId), "reconstruction receipt preserves the non-winning admitted edge");

const restartReconstruction = (fixture, label) => {
  const receiptFile = path.join(fixture.root, "assets/history/_review/fixture-exact-parent-reconstruction.json");
  const receiptSha = sha(fs.readFileSync(receiptFile));
  const env = {
    ...process.env,
    PRODUCTION_AGENT: "agent",
    STAGE_RUN_ID: fixture.stageRunId,
    PIPELINE_INTERNAL_TOKEN: fixture.stageToken,
    PIPELINE_STAGE_OWNER_PID: String(process.pid),
    EPISODE_ID: fixture.episode,
    WASSUP_DOC_DATA_DIR: path.join(fixture.root, "data"),
    GEMINI_API_KEY: "fixture-gemini-key",
    GEMINI_API_KEY_QUOTA_GROUP: "fixture-gemini-project",
    S15_EXACT_FRONTIER_PATH: fixture.frontierRelative,
    S15_EXACT_FRONTIER_SHA256: fixture.frontierSha256,
    S15_EXACT_NEW_ONLY_FRONTIER: fixture.frontierRelative,
    S15_EXACT_NEW_ONLY_FRONTIER_SHA256: fixture.frontierSha256,
    S15_EXACT_RECOVERY_ID: fixture.recoveryId,
    S15_EXACT_RECOVERY_TOKEN: fixture.recoveryToken,
    S15_EXACT_FRONTIER_DIGEST: fixture.frontierDigest,
    S15_EXACT_DISPATCH_SUMMARY_PATH: fixture.successorSummaryRelative,
    S15_EXACT_DISPATCH_SUMMARY_SHA256: sha(fs.readFileSync(path.join(fixture.root, fixture.successorSummaryRelative))),
    S15_EXACT_PARENT_SELECTIONS_PATH: fixture.selectionsPath,
    S15_EXACT_PARENT_SELECTIONS_SHA256: fixture.parentSelectionsSha256,
    S15_EXACT_PARENT_RECONCILIATION: "1",
    S15_EXACT_RECONSTRUCTION_RECEIPT_PATH: "assets/history/_review/fixture-exact-parent-reconstruction.json",
    S15_EXACT_SOLVER_ORDER_ID: "fixture-exact-solver-order",
    S15_EXACT_SOLVER_RESULT_PATH: "assets/history/_review/fixture-exact-solver-result.json",
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --import=${pathToFileURL(fixture.preloadPath).href}`.trim(),
  };
  const restart = spawnSync(process.execPath, [path.join(fixture.root, "build/tools/llm_review_media.mjs"), "--frontier", "--episode", fixture.episode], {cwd: fixture.root, env, encoding: "utf8", timeout: 120000});
  assert.equal(restart.status, 0, `${label} reconstruction restart must reuse the sealed receipt without provider work:\n${restart.stderr}\n${restart.stdout}`);
  assert.equal(sha(fs.readFileSync(receiptFile)), receiptSha, `${label} reconstruction receipt identity is stable across restart`);
};
restartReconstruction(reconstructed.fixture, "single-edge");
restartReconstruction(differentWinner.fixture, "non-winning-edge");

// Normal-S15 provider-free ledger exit: the exact recovery marker/history is exhausted, the
// checkpoint was overwritten, and transmission is closed. Only the current shortlist universe is
// hydrated from schema-2 ledger evidence; misses remain typed and no successor/work-order state is
// mutated. A second identical invocation must serialize the same assignment projection.
const ledgerReconcile = runFixture({ledgerReconcile: true, expectedBucket: null});
assert.equal(ledgerReconcile.result.status, 0, `ledger reconciliation must complete provider-free:\n${ledgerReconcile.result.stderr}\n${ledgerReconcile.result.stdout}`);
assert.equal(ledgerReconcile.selections.candidateVerdicts?.[ledgerReconcile.fixture.allocationId]?.length, 1, "durable schema-2 ledger target is admitted");
assert.equal(ledgerReconcile.selections.assignmentState?.ledgerReconciliation?.providerCalls, 0);
assert.equal(ledgerReconcile.selections.assignmentState?.ledgerReconciliation?.networkRequests, 0);
assert.equal(ledgerReconcile.selections.assignmentState?.ledgerReconciliation?.transmissionOpened, false);
assert.equal(ledgerReconcile.selections.assignmentState?.ledgerReconciliation?.ledgerHits, 1, "prompt-drift row is admitted once through exact provenance; foreign source lineage is ignored");
assert.equal(ledgerReconcile.selections.assignmentState?.solverStatus, "SEMANTIC_PASS_GRAPH_INCOMPLETE", "a starved graph cannot report feasible merely because its schedulable subset is empty");
assert.ok(ledgerReconcile.selections.assignmentState?.unresolved.includes("legacy-allocation-193"), "ledger misses remain typed residuals");
assert.equal(ledgerReconcile.selections.assignmentState?.provisionalSelections?.[ledgerReconcile.fixture.allocationId]?.pick, ledgerReconcile.fixture.candidateId, "target is admitted to the normal reducer's provisional assignment");
assert.doesNotMatch(`${ledgerReconcile.result.stdout}\n${ledgerReconcile.result.stderr}`, /ADAPTIVE REVIEW FRONTIER|frontier_expansion\.json|provider dispatch|generateContent/i, "ledger reconciliation does not widen or dispatch");
assert.equal(sha(fs.readFileSync(path.join(ledgerReconcile.fixture.root, ledgerReconcile.fixture.ledgerMarkerRelative))), ledgerReconcile.fixture.ledgerMarkerSha256, "exhausted recovery marker is immutable");
const ledgerProjection = JSON.stringify({candidateVerdicts: ledgerReconcile.selections.candidateVerdicts, assignmentState: ledgerReconcile.selections.assignmentState});
const ledgerRestart = spawnSync(process.execPath, [path.join(ledgerReconcile.fixture.root, "build/tools/llm_review_media.mjs"), "--ledger-reconcile", "--all", "--episode", ledgerReconcile.fixture.episode], {cwd: ledgerReconcile.fixture.root, env: ledgerReconcile.env, encoding: "utf8", timeout: 120000});
assert.equal(ledgerRestart.status, 0, `ledger reconciliation restart must remain provider-free:\n${ledgerRestart.stderr}\n${ledgerRestart.stdout}`);
const ledgerRestartSelections = JSON.parse(fs.readFileSync(path.join(ledgerReconcile.fixture.root, ledgerReconcile.fixture.selectionsPath), "utf8"));
assert.equal(JSON.stringify({candidateVerdicts: ledgerRestartSelections.candidateVerdicts, assignmentState: ledgerRestartSelections.assignmentState}), ledgerProjection, "ledger reconciliation restart is deterministic");
const incompatibleLedger = spawnSync(process.execPath, [path.join(ledgerReconcile.fixture.root, "build/tools/llm_review_media.mjs"), "--ledger-reconcile", "--all", "--frontier", "--episode", ledgerReconcile.fixture.episode], {cwd: ledgerReconcile.fixture.root, env: ledgerReconcile.env, encoding: "utf8", timeout: 120000});
assert.equal(incompatibleLedger.status, 2, "ledger reconciliation rejects an incompatible frontier mode");

const ledgerAllMiss = runFixture({ledgerReconcile: true, ledgerAllMiss: true, expectedBucket: null});
assert.equal(ledgerAllMiss.result.status, 0, `all-miss ledger reconciliation remains a typed provider-free residual:\n${ledgerAllMiss.result.stderr}\n${ledgerAllMiss.result.stdout}`);
assert.equal(ledgerAllMiss.selections.assignmentState?.ledgerReconciliation?.ledgerHits, 0);
assert.ok(ledgerAllMiss.selections.assignmentState?.ledgerReconciliation?.ledgerMisses > 0, "every attempted all-miss unit is counted");
assert.equal(ledgerAllMiss.selections.assignmentState?.solverStatus, "SEMANTIC_PASS_GRAPH_INCOMPLETE");
assert.equal(ledgerAllMiss.selections.assignmentState?.ledgerReconciliation?.providerCalls, 0);
assert.equal(ledgerAllMiss.selections.assignmentState?.ledgerReconciliation?.networkRequests, 0);
assert.equal(ledgerAllMiss.selections.assignmentState?.ledgerReconciliation?.transmissionOpened, false);

const ledgerInadmissible = runFixture({ledgerReconcile: true, ledgerInadmissible: true, expectedBucket: null});
assert.equal(ledgerInadmissible.result.status, 0, `inadmissible prompt-drift evidence remains a typed provider-free residual:\n${ledgerInadmissible.result.stderr}\n${ledgerInadmissible.result.stdout}`);
assert.equal(ledgerInadmissible.selections.candidateVerdicts?.[ledgerInadmissible.fixture.allocationId]?.length, 0, "structurally inadmissible stored evidence cannot enter candidate verdicts");
assert.equal(ledgerInadmissible.selections.assignmentState?.ledgerReconciliation?.ledgerHits, 0);
assert.ok(ledgerInadmissible.selections.assignmentState?.ledgerReconciliation?.ledgerMisses > 0);
assert.equal(ledgerInadmissible.selections.assignmentState?.solverStatus, "SEMANTIC_PASS_GRAPH_INCOMPLETE");
assert.equal(ledgerInadmissible.selections.assignmentState?.ledgerReconciliation?.providerCalls, 0);
assert.equal(ledgerInadmissible.selections.assignmentState?.ledgerReconciliation?.networkRequests, 0);
assert.equal(ledgerInadmissible.selections.assignmentState?.ledgerReconciliation?.transmissionOpened, false);

const ledgerMalformedFloor = runFixture({ledgerReconcile: true, ledgerMalformedFloor: true, expectedBucket: null});
assert.equal(ledgerMalformedFloor.result.status, 0, `truthy non-boolean floor flags remain a typed provider-free residual:\n${ledgerMalformedFloor.result.stderr}\n${ledgerMalformedFloor.result.stdout}`);
assert.equal(ledgerMalformedFloor.selections.candidateVerdicts?.[ledgerMalformedFloor.fixture.allocationId]?.length, 0, "malformed truthy floor flags cannot enter the solver graph");
assert.equal(ledgerMalformedFloor.selections.assignmentState?.ledgerReconciliation?.ledgerHits, 0);
assert.ok(ledgerMalformedFloor.selections.assignmentState?.ledgerReconciliation?.ledgerMisses > 0);
assert.equal(ledgerMalformedFloor.selections.assignmentState?.ledgerReconciliation?.providerCalls, 0);
assert.equal(ledgerMalformedFloor.selections.assignmentState?.ledgerReconciliation?.networkRequests, 0);
assert.equal(ledgerMalformedFloor.selections.assignmentState?.ledgerReconciliation?.transmissionOpened, false);

for (const fixture of [success.fixture, rejection.fixture, provenance.fixture, transport.fixture, solver.fixture, ambiguousSolver.fixture, foreignSolver.fixture, reconstructed.fixture, differentWinner.fixture, ledgerReconcile.fixture, ledgerAllMiss.fixture, ledgerInadmissible.fixture, ledgerMalformedFloor.fixture]) fs.rmSync(fixture.root, {recursive: true, force: true});
console.log("test_s15_exact_review_execution: PASS");
