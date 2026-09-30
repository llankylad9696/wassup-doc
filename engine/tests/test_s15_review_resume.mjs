import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {parse} from "acorn";
import {simple} from "acorn-walk";
import {lookupLedgerVerdict, recordLedgerVerdict, markLedgerReused, closeLedger} from "../../build/tools/lib/media_review_ledger.mjs";
import {classifyCandidates} from "../../build/tools/lib/review_frontier.mjs";
import {AutopilotSupervisor} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {classifyPreDispatchFailure, isPreDispatchFailure} from "../../build/tools/lib/llm_limits.mjs";
import {classifyReviewGap, qualityGapRecoveryEligibility} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {computeStageInputFingerprint} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {scoreCandidate} from "../../build/tools/lib/review.mjs";
import {candidatesMissingStoredVerdict} from "../../build/tools/lib/terminal_assignment.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = fs.readFileSync(path.join(root, "build/tools/llm_review_media.mjs"), "utf8");
const nodes = new Map();
simple(parse(source, {ecmaVersion: "latest", sourceType: "module"}), {
  FunctionDeclaration(node) { nodes.set(node.id.name, node); },
  VariableDeclarator(node) { if (node.id.type === "Identifier") nodes.set(node.id.name, node); },
});
// Evaluate the actual CLI functions without its startup side effects or provider imports.
function harness(names, bindings) {
  const context = vm.createContext({console, ...bindings});
  for (const name of names) {
    const node = nodes.get(name);
    assert(node, `production function ${name} exists`);
    const body = source.slice(node.start, node.end);
    vm.runInContext(`${node.type === "VariableDeclarator" ? "var " : ""}${body}`, context, {filename: "llm_review_media.mjs", lineOffset: source.slice(0, node.start).split("\n").length - 1});
  }
  return context;
}
fs.mkdirSync(path.join(root, "build/runtime"), {recursive: true});
const temp = fs.mkdtempSync(path.join(root, "build/runtime/w160-review-test-"));
const priorDataDir = process.env.WASSUP_DOC_DATA_DIR;
process.env.WASSUP_DOC_DATA_DIR = path.join(temp, "data");
const put = (relative, value) => {
  const file = path.join(temp, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
  return file;
};
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
let record = {mediaType: "image", candidates: []};
let name = "fixture-beat";
let candidates = ["one", "two", "three"].map(id => ({id: `fixture:${id}`, provider: "fixture", providerId: id, mediaType: "image", reviewEvidence: {artifactSha256: hash(id)}}));
const liveIndex = process.argv.indexOf("--live-root");
try {
  if (liveIndex !== -1) {
    const live = path.resolve(process.argv[liveIndex + 1]);
    for (const relative of ["assets/history/_review/candidates.json", "assets/history/_review/shortlist.json", "assets/history/_review/selections.json", "build/analytics/media_review_metrics.jsonl"]) {
      const target = path.join(temp, relative);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.copyFileSync(path.join(live, relative), target);
    }
    const sheet = JSON.parse(fs.readFileSync(path.join(temp, "assets/history/_review/candidates.json")));
    const shortlist = JSON.parse(fs.readFileSync(path.join(temp, "assets/history/_review/shortlist.json")));
    name = Object.keys(shortlist.items)[0];
    record = sheet.items[name];
    candidates = shortlist.items[name].map(id => record.candidates.find(c => c.id === id && c.reviewEvidence?.artifactSha256)).filter(Boolean);
    assert(candidates.length > 0, "live beat has materialized review inputs");
    console.log(`copied live metadata fixture: ${name}, ${candidates.length} hash-bound candidate rows, batch ${sheet.batchHash}`);
  }
  record = {...record, candidates};
  const failure = {ok: false, fallback: true, retryable: false, errorClass: "resolved-provider-mismatch", error: "S15 exact dispatch summary is missing or malformed; refusing media dispatch"};
  const beatState = new Map(), scoredBeats = new Map(), failures = [];
  const state = harness(["scoreBeatInternal", "failedBeat", "summarizeBeat", "reviewPair", "poolOf"], {
    rematerializeRecipeArtifacts: async () => {},
    reviewableCandidates: (_name, ids) => ({record, candidates: ids ? candidates.filter(c => ids.includes(c.id)) : candidates, skipped: [], ineligible: [], ineligibleReason: new Map()}),
    initialReviewBudgetFor: () => 3,
    LEDGER_RECOVERY_ONLY: false, LEDGER_RECONCILE_ONLY: false, exactReviewScope: null, comparativeAttempts: async () => null,
    reviewWindowValid: () => true,
    selectionDoc: {candidateVerdicts: {}}, resumableFrontier: false,
    reviewCandidate: async (_name, _record, candidate) => ({...failure, candidate}),
    isRateLimitFailure: r => r.errorClass === "rate-limit", transportClassFor: r => r.errorClass === "rate-limit" ? "rate-limit" : null,
    beatState, scoredBeats, failures, totalCostUsd: 0, rateLimitBlocked: false,
    TRANSPORT_ONLY: false, markTransportRetry: () => {}, recordVerdicts: () => {}, flush: () => {},
    materializationRequests: [], exactDispatchUnitFor: () => null, verifierReviewContractFor: () => "fixture-contract",
    candidatesMissingStoredVerdict,
    sheet: {items: {[name]: record}}, hasArtifact: () => true, disqualify: () => null,
    knownContentByCandidateId: new Map(), classifyCandidates, isPreDispatchFailure,
  });
  state.scoreBeat = state.scoreBeatInternal;
  const prior = await state.scoreBeatInternal(name);
  beatState.set(name, prior);
  if (process.argv.includes("--expect-crash")) {
    await assert.rejects(state.reviewPair({beat: name, candidateId: candidates[0].id}), error => {
      assert.match(error.message, /reading 'candidates'/);
      console.log(error.stack);
      return true;
    });
  } else {
    assert.equal(prior.context.candidates.length, candidates.length, "failed attempts retain their actual review context");
    assert.equal(prior.record, record);
    assert.equal(prior.needsResourcing, undefined, "dispatch failure is not semantic exhaustion");
    assert.equal(state.poolOf(name).length, 0, "uncompleted attempts cannot open semantic expansion");
    await state.reviewPair({beat: name, candidateId: candidates[0].id});
    assert.equal(beatState.get(name).errorClass, failure.errorClass);
    const successful = {ok: true, candidate: candidates[0], selection: {scorecard: {}, reason: "fixture reviewed evidence"}, weighted: 90, passesFloor: true, passesTolerance: true};
    state.reviewCandidate = async () => successful;
    await state.reviewPair({beat: name, candidateId: candidates[0].id});
    assert.equal(beatState.get(name).ok, true, "a later successful attempt can be reduced with prior attempts");
    assert.equal(beatState.get(name).candidateVerdicts.length, 1);
    state.reviewCandidate = async (_n, _r, candidate) => ({...successful, candidate, passesFloor: false, passesTolerance: false});
    const semantic = await state.scoreBeatInternal(name);
    assert.equal(semantic.needsResourcing, true);
    assert.equal(semantic.candidateVerdicts.length, candidates.length);
    assert(Array.isArray(semantic.context.deferred), "semantic failure retains the unreviewed reservoir");
    const mixed = state.summarizeBeat({name, record, results: [{...successful, passesFloor: false, passesTolerance: false}, {...failure, candidate: candidates[0]}], context: prior.context, costUsd: 0});
    assert.equal(mixed.errorClass, failure.errorClass);
    assert.equal(mixed.needsResourcing, undefined);
    assert.equal(mixed.candidateVerdicts.length, 1, "real negative evidence survives alongside an execution failure");
    assert.equal(classifyPreDispatchFailure({results: [{...successful, passesFloor: false}, failure]}), null, "mixed reviewed and refused results are not wholly pre-dispatch");
    assert.equal(classifyPreDispatchFailure({preDispatchPending: true, results: [{...successful, passesFloor: false}, failure]}), "provider_unavailable", "a beat with an unreviewed refused candidate stays infrastructure-retryable");
    const rate = state.failedBeat({name, record, results: [{...failure, errorClass: "rate-limit"}], context: prior.context, costUsd: 0});
    assert.equal(rate.transportFailure, true);
    assert.equal(rate.rateLimitBlocked, true);
    const capacity = state.failedBeat({name, record, results: [{...failure, errorClass: "output-budget-rejected", completionStatus: "rejected-before-dispatch", preDispatch: true}], context: prior.context, costUsd: 0});
    assert.equal(capacity.preDispatch, true, "pre-dispatch capacity refusals remain infrastructure evidence at beat level");
    assert.equal(capacity.needsResourcing, undefined, "pre-dispatch capacity refusals do not authorize semantic widening");

    assert.equal(classifyReviewGap({gap: {classification: "review_failed", reason: "provider output capacity is missing or unverifiable"}, record: {name}}).kind, "provider-deferred", "legacy capacity rows are infrastructure gaps");
    put("assets/history/_review/candidates.json", {batchHash: "fixture-batch", items: {[name]: {...record, name}}});
    put("assets/history/_review/shortlist_gaps.json", {episode: "EP900", batchHash: "fixture-batch", gaps: [{name, source: "review-quality", classification: "review_failed", reason: "provider output capacity is missing or unverifiable"}]});
    const recovery = qualityGapRecoveryEligibility({
      root: temp,
      episode: "EP900",
      stage: {persistentSupervisor: {qualityGapRecovery: {stageIds: ["S12", "S13", "S14"], gapFile: "assets/history/_review/shortlist_gaps.json", maxEpisodeWideningCycles: 2}}},
      beforeSha256: null,
      alreadyRecovered: null,
    });
    assert.equal(recovery, null, "legacy pre-dispatch capacity gaps cannot authorize S12 widening");

    let adapterCalls = 0;
    const dispatch = harness(["readS15DispatchSummary", "s15MediaRouteExpectation", "runMediaReviewTask"], {
      ROOT: temp, EP: "EP900", VERIFIER_REPAIR_ONLY_ARG: false,
      S15_DISPATCH_SUMMARY_FILE: path.join(temp, "absent-summary.json"),
      readSharedJson: file => JSON.parse(fs.readFileSync(file, "utf8")),
      reviewMetrics: {logicalReviewTasks: 0, reviewTaskCalls: 0, providerDispatches: 0, freeFirstRoutes: []},
      quotaStateBlocked: null, exactReviewScope: null, FREE_GEMINI_MEDIA_FALLBACK: true,
      standingGeminiTransmissionAuthority: {kind: "fixture"}, eligibleReviewGatewayLanes: () => [],
      ROUTING: {tasks: {"media-review": {model: "fixture-configured-gemini"}}},
      selectFreeFirstRoute: () => ({ok: false, reasonCode: "fixture"}), workConservingLaneOrder: lanes => lanes,
      runLlmTask: async () => { adapterCalls++; return {fallback: true, retryable: false, errorClass: "fixture-stop"}; },
      normalizeResolvedReviewResult: result => result, reviewerModels: new Set(), isRetryableVisualFailure: () => false,
    });
    const input = {media: [{mimeType: "image/jpeg"}]};
    const normal = await dispatch.runMediaReviewTask(input);
    assert.equal(normal.errorClass, "fixture-stop", "ordinary review reaches the configured adapter without a recovery summary");
    assert.equal(adapterCalls, 1);
    const sealed = await dispatch.runMediaReviewTask({...input, routeProvenance: {dispatchSeal: {episode: "EP900"}, reviewUnits: []}});
    assert.equal(sealed.errorClass, "resolved-provider-mismatch");
    dispatch.exactReviewScope = {ok: true};
    assert.equal((await dispatch.runMediaReviewTask(input)).errorClass, "resolved-provider-mismatch");
    assert.equal(adapterCalls, 1, "missing/malformed exact recovery evidence never reaches an adapter");
    dispatch.exactReviewScope = null;
    put("absent-summary.json", {episode: "EP900", stage: "S15", status: "read-only-plan", routing: {"image-semantic": {selected: "direct", directQualifiedAdapter: {provider: "foreign", model: "stale"}}}});
    assert.equal((await dispatch.runMediaReviewTask(input)).errorClass, "fixture-stop", "normal review ignores leftover recovery routing");

    const artifact = put("fixture.jpg", "fixture media bytes");
    const contentSha256 = hash(fs.readFileSync(artifact));
    const candidate = {...candidates[0], relevanceWarning: false, provider: "fixture", providerId: "cached", mediaType: "image", reviewEvidence: {artifactSha256: contentSha256}};
    const prompt = "Same exact channel and beat review prompt";
    const reviewContractSha256 = hash("unchanged rubric, schema and routing");
    const reviewInputSha256 = hash(JSON.stringify({schemaVersion: 1, task: "media-review", contentSha256, mimeType: "image/jpeg", prompt, reviewContractSha256}));
    const verdict = {...successful, candidate: undefined, selection: {scorecard: {semantic: 9, tone: 9, audienceFit: 9, editability: 9, quality: 9}, reason: "Previously completed independent review"}};
    recordLedgerVerdict(temp, {provider: candidate.provider, providerId: candidate.providerId, contentSha256, reviewInputSha256, mediaType: "image", verdict, episodeId: "EP900", authoredBy: {provider: "gemini", model: "fixture-qualified-reviewer"}});
    const cached = harness(["reviewCandidate", "comparativeAttempts"], {
      ROOT: temp, EP: "EP900", crypto, fs, exactReviewScope: null, exactDispatchUnitFor: () => null,
      selectionDoc: {candidateVerdicts: {}}, isS15VerifierEdgeExcluded: () => false,
      actionRequiredFor: () => false, buildReview: () => ({resolvedArtifact: artifact, mimeType: "image/jpeg", isVideo: false, isAudio: false, prompt}),
      sha256File: file => hash(fs.readFileSync(file)), reviewUnitIdentityFor: () => ({ok: true}),
      REVIEW_CONTRACT_SHA256: reviewContractSha256, lookupLedgerVerdict, markLedgerReused,
      scoreCandidate,
      LEDGER_RECONCILE_ONLY: false, VERIFIER_REPAIR_ONLY_ARG: false, reviewWindowValidForCapability: () => true,
      reviewMetrics: {ledgerHits: 0}, reviewerModels: new Set(), comparativeMediaReviewLimits: {maxCandidates: 4},
      runMediaReviewTask: () => { throw new Error("provider dispatch forbidden during ledger replay"); },
    });
    assert.equal(await cached.comparativeAttempts(name, record, [candidate, candidates[1] || candidate]), null, "an exact ledger hit vetoes comparative dispatch");
    for (let retry = 0; retry < 2; retry++) {
      const replay = await cached.reviewCandidate(name, record, candidate);
      assert.equal(replay.cacheHit, "ledger");
      assert.equal(replay.costUsd, 0);
      assert.equal(replay.passesFloor, true);
    }
    assert.equal(cached.reviewMetrics.ledgerHits, 2);
    cached.buildReview = () => ({resolvedArtifact: artifact, mimeType: "image/jpeg", isVideo: false, isAudio: false, prompt: `${prompt} changed intent`});
    assert.equal((await cached.reviewCandidate(name, record, candidate, null, {ledgerOnly: true})).errorClass, "ledger-miss", "changed semantic inputs cannot reuse old reviews");
    cached.buildReview = () => ({resolvedArtifact: artifact, mimeType: "video/mp4", isVideo: true, isAudio: false, prompt: "action required"});
    cached.actionRequiredFor = () => true;
    cached.temporalReviewRequired = () => true;
    cached.temporalAuthoritativeProvenanceValid = () => ({ok: false});
    cached.s15MediaRouteExpectation = () => null;
    cached.geminiLiveLaneState = () => { throw new Error("fixture reached qualified temporal lane check"); };
    await assert.rejects(cached.reviewCandidate(name, record, {...candidate, mediaType: "video"}), /reached qualified temporal lane check/, "ordinary temporal review also uses the configured qualification path");
    cached.exactReviewScope = {ok: true};
    cached.exactDispatchUnitFor = () => ({capability: "temporal-video-review"});
    assert.equal((await cached.reviewCandidate(name, record, {...candidate, mediaType: "video"})).errorClass, "resolved-provider-mismatch", "exact temporal review still requires its sealed route");

    for (const relative of ["production/EXECUTION_MAP.json", "build/config/failure_policy.json", "build/schemas/failure_policy.schema.json"]) put(relative, fs.readFileSync(path.join(root, relative), "utf8"));
    put("build/channel_project.json", {schemaVersion: 1, engineRoot: "."});
    put("build/tools/llm_review_media.mjs", "old reviewer\n");
    const episode = "EP900";
    const before = computeStageInputFingerprint({root: temp, episode, stage: "S15"});
    const job = {episode, state: {status: "failed-nonretryable", failure: {stage: "S15", classification: "nonretryable", inputFingerprint: before}, counters: {S15: {retries: 1}}, inputChangeRetryCounts: {S15: 1}, inputChangeRetryEngine: {S15: "old-release"}}};
    const supervisor = {
      root: temp, gitHead: null, currentEngineTreeHash: () => "adopted-release",
      timestamp: () => new Date().toISOString(),
      persist: (_dir, target, patch) => Object.assign(target.state, patch),
    };
    const reopen = () => AutopilotSupervisor.prototype.reopenInputChangedFailure.call(supervisor, {dir: temp, job});
    assert.equal(reopen(), null, "unchanged parked S15 failure remains parked");
    put("build/tools/llm_review_media.mjs", source);
    const reopened = reopen();
    assert.equal(reopened.stage, "S15");
    assert(reopened.changedPaths.includes("@engine/build/tools/llm_review_media.mjs"));
    assert.equal(job.state.status, "claimed");
    assert.equal(job.state.inputChangeRetryPending.stage, "S15");
    assert.equal(job.state.inputChangeRetryCounts.S15, 1, "an adopted repair restores one bounded attempt");
    job.state.status = "failed-nonretryable";
    job.state.failure = {stage: "S15", classification: "nonretryable", inputFingerprint: before};
    assert.equal(reopen(), null, "a fingerprint already attempted is never repeatedly reopened");
  }
} finally {
  closeLedger(temp);
  if (priorDataDir === undefined) delete process.env.WASSUP_DOC_DATA_DIR;
  else process.env.WASSUP_DOC_DATA_DIR = priorDataDir;
  assert(path.resolve(temp).startsWith(`${path.join(root, "build/runtime")}${path.sep}`));
  fs.rmSync(temp, {recursive: true, force: true});
}
console.log("s15_review_resume: PASS");
