// W512: P08 fallback ladder order + generated share, and the footage-availability feedback loop into the P03 visual planner.
// Run from the repository root: node build/tools/test_w512_fallback_ladder.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {resolveGaps, ladderPickEvidence, assertRequiredGapResolutions} from "./p08_gap_resolution.mjs";
import {loadFallbackLadderPolicy, planLadder, generatedEligibility, generatedAllowance, buildFallbackLadderLedger, ladderPolicyHash} from "./lib/fallback_ladder.mjs";
import {buildCoverageFeedback, emitCoverageFeedback, loadCoverageFeedback, sourceSpansHash, coverageFeedbackPath, loadCoverageFeedbackPolicy} from "./lib/coverage_feedback.mjs";
import {attachVisualPlans, finalizeVisualPlan} from "./lib/p03_visual_plan.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const episode = assertFixtureEpisode(`EP${String(900 + (process.pid % 100)).padStart(3, "0")}`);
const ladderPolicy = loadFallbackLadderPolicy(root);
const protectedContext = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon"], eras: [], exclusions: ["modern office"]};
const mkPlan = (role, queries, era = {label: "1930s", fromYear: 1931, toYear: 1936}) => finalizeVisualPlan({visualRole: role, idealShot: `ideal ${role}`, subject: "dam", place: "Black Canyon", era, mustShow: [], mustAvoid: [], queries});
const processPlan = mkPlan("process", {literal: "Hoover Dam", location: "Black Canyon aerial", action: "concrete pouring", era: "Hoover Dam construction", generic: "concrete pouring construction"});

// ---- policy: ladder order is configuration, validated fail-closed -------------------------------------------------------
assert.deepEqual(ladderPolicy.rungs.map(row => row.id), ["literal", "location", "era", "generic-stock", "map-data", "generated"]);
assert.ok(ladderPolicy.maxGeneratedShare <= 0.05, "generated media is capped at five percent");
{
  const bad = makeTestTempDir("w512-policy-");
  try {
    fs.mkdirSync(path.join(bad, "build/config"), {recursive: true});
    assert.throws(() => loadFallbackLadderPolicy(bad), {code: "SCHEMA_MISMATCH"}, "a missing policy fails closed");
    const write = patch => fs.writeFileSync(path.join(bad, "build/config/fallback_ladder.json"), JSON.stringify({...ladderPolicy, ...patch}));
    write({maxGeneratedShare: 0.2}); assert.throws(() => loadFallbackLadderPolicy(bad), /maxGeneratedShare/, "more than five percent generated is refused");
    write({rungs: [...ladderPolicy.rungs].reverse()}); assert.throws(() => loadFallbackLadderPolicy(bad), /out of ladder order|generated rung/, "a reordered ladder is refused");
    write({rungs: ladderPolicy.rungs.filter(row => row.id !== "generated")}); assert.throws(() => loadFallbackLadderPolicy(bad), /generated rung/, "the generated rung must exist and be last");
    write({}); assert.equal(ladderPolicyHash(loadFallbackLadderPolicy(bad)), ladderPolicyHash(ladderPolicy));
  } finally { removeTempDirSafe(bad); }
}

// ---- planLadder: query order, family mirroring, de-duplication ---------------------------------------------------------
const planned = planLadder({visualPlan: processPlan}, ladderPolicy);
assert.deepEqual(planned.map(row => row.id), ["literal", "location", "era", "generic-stock", "map-data"]);
assert.deepEqual(planned.find(row => row.id === "generic-stock").steps.map(step => `${step.family}:${step.key}`), ["stock:generic", "stock:action"]);
assert.deepEqual(planned.find(row => row.id === "map-data").steps.map(step => `${step.family}:${step.key}`), ["map:location", "data:location", "map:literal", "data:literal"]);
const modern = planLadder({visualPlan: mkPlan("establishing", {literal: "Lake Mead", location: "lake mead", generic: "reservoir shoreline"}, {label: "2020s", fromYear: 2020, toYear: 2024})}, ladderPolicy);
assert.equal(modern.some(row => row.id === "location"), false, "the same phrase is not searched twice on the same family");
assert.equal(modern.some(row => row.id === "era"), false, "a modern shot has no archival-era rung");
assert.deepEqual(planLadder({}, ladderPolicy), [], "a requirement without a visual plan has no ladder");
// F18 (user 2026-10-16): map/data/location shots and abstract claims try map/data right after the archives; literal shots keep it late.
const mapPlan = {...processPlan, visualRole: "map"};
assert.deepEqual(planLadder({visualPlan: mapPlan, claimLevel: "representative"}, ladderPolicy).map(row => row.id), ["literal", "location", "era", "map-data", "generic-stock"]);
assert.deepEqual(planLadder({visualPlan: processPlan, claimLevel: "abstract"}, ladderPolicy).map(row => row.id), ["literal", "location", "era", "map-data", "generic-stock"]);
assert.deepEqual(planLadder({visualPlan: mapPlan, claimLevel: "literal"}, ladderPolicy).map(row => row.id), ["literal", "location", "era", "generic-stock", "map-data"], "a literal shot keeps map/data late");

// ---- generated rung: mood beats only, hard 5% cap -----------------------------------------------------------------------
assert.equal(generatedAllowance({policy: ladderPolicy, totalShots: 100, alreadyGenerated: 0}), 5);
assert.equal(generatedAllowance({policy: ladderPolicy, totalShots: 100, alreadyGenerated: 5}), 0);
assert.equal(generatedAllowance({policy: ladderPolicy, totalShots: 19, alreadyGenerated: 0}), 0, "nineteen shots allow no generated media");
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {visualPlan: mkPlan("metaphor", {generic: "storm clouds"})}, allowance: 1}).eligible, true);
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {claimLevel: "literal", visualPlan: mkPlan("metaphor", {generic: "storm clouds"})}, allowance: 1}).eligible, false);
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {visualPlan: mkPlan("metaphor", {generic: "storm clouds"})}, allowance: 0}).eligible, false);
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {visualPlan: processPlan}, allowance: 3}).eligible, false, "a process shot is not a mood beat");
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {evidenceRequired: true, visualPlan: mkPlan("texture", {generic: "grain"})}, allowance: 3}).eligible, false, "evidence shots are never generated");
assert.equal(generatedEligibility({policy: ladderPolicy, requirement: {}, allowance: 3}).eligible, false);

// ---- ladder walk through resolveGaps ------------------------------------------------------------------------------------
const providerIds = ["wikimedia", "internet-archive", "pixabay", "usgs-3dep", "brandfetch"];
function makeFrontier(requirement, {hits = {}, failOn = null} = {}) {
  const issued = [], deferrals = [];
  const frontier = {
    root, runId: `run-v1-${"9".repeat(64)}`, requirements: new Map([[requirement.opportunityId, structuredClone(requirement)]]), queries: [], providers: new Map(providerIds.map(id => [id, {}])),
    nextPageWork({queryVariantId}) {
      const query = frontier.queries.find(row => row.variantId === queryVariantId);
      return {query, workUnitId: `wu-${queryVariantId}`, adapter: {fn: async (text, options) => {
        issued.push(`${query.providerId}|${query.queryKind}|${text}`);
        if (failOn?.(query)) throw Object.assign(new Error("provider down"), {code: "TRANSPORT_FAILURE"});
        return {providerId: query.providerId, query: text, options};
      }}};
    },
    recordPage(work, response) {
      const candidates = (hits[`${response.providerId}|${response.query}`] || []).map(candidateId => ({candidateId, providerId: response.providerId}));
      return {pageResponse: {candidateIds: candidates.map(row => row.candidateId), candidates}};
    },
    recordCandidate() {},
    deferFrontier(work, error) { deferrals.push(error.code); },
  };
  return {frontier, issued, deferrals};
}
const eligible = {decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", checks: [{status: "PASS"}]};
const rejected = {decision: "REJECT", checks: [{status: "REJECT"}]};
const opusAnswer = decision => ({...decision, authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: "opus-request"}, provider: "claude-local", model: "claude-opus-5-5"});
const gapFor = requirement => ({gapId: `gap-${requirement.opportunityId}`, originalRequirement: structuredClone(requirement), completedVariants: [], providersTried: [], rejectionReasons: [], protectedContext: structuredClone(protectedContext), allowableWidening: []});
const baseRequirement = {opportunityId: "opp-gap-1", visualPlan: processPlan};
const runLadder = async ({requirement = baseRequirement, hits, failOn, checker, opus, allowance = 1}) => {
  const {frontier, issued, deferrals} = makeFrontier(requirement, {hits, failOn});
  const requests = [];
  const policy = {wideningSteps: [], estimatedUsd: 0.1, maxOutputTokens: 1200, opusBudget: {reservationId: "reservation-w512", remainingUsd: 1}, fallbackLadder: ladderPolicy, checkCandidate: checker || (async ({candidate}) => candidate.candidateId.startsWith("good") ? eligible : rejected), generatedAllowance: allowance, generatedResidualIds: ["residual-1"]};
  const result = await resolveGaps({gaps: [gapFor(requirement)], frontier, policy, opusClient: async request => { requests.push(JSON.parse(request.userText)); return opusAnswer(opus ? opus(request) : {terminalCode: "NO_COVERAGE"}); }});
  return {result, issued, deferrals, requests, frontier};
};

// 1. First rung with an accepted candidate wins; earlier rungs are recorded empty and later rungs are never searched.
{
  const {result, issued, requests} = await runLadder({
    hits: {"pixabay|concrete pouring construction": ["good-stock", "bad-stock"], "wikimedia|Hoover Dam": ["bad-archive"]},
    opus: request => ({candidateId: JSON.parse(request.userText).options[0].candidateId, terminalCode: "RESOLVED"}),
  });
  assert.deepEqual(issued, [
    "internet-archive|archival|Hoover Dam", "wikimedia|archival|Hoover Dam",
    "internet-archive|archival|Black Canyon aerial", "wikimedia|archival|Black Canyon aerial",
    "internet-archive|archival|Hoover Dam construction", "wikimedia|archival|Hoover Dam construction",
    "pixabay|stock|concrete pouring construction", "pixabay|stock|concrete pouring",
  ], "literal -> location -> era -> generic stock, then the search stops: no map or data query is issued");
  const row = result.ladder[0];
  assert.deepEqual(row.rungs.map(item => `${item.rung}:${item.status}`), ["literal:empty", "location:empty", "era:empty", "generic-stock:accepted"]);
  assert.equal(row.acceptedRung, "generic-stock");
  assert.equal(row.selectedRung, "generic-stock", "the rung of the chosen candidate is recorded");
  assert.deepEqual(row.rungs[3].acceptedCandidateIds, ["good-stock"], "a rejected candidate is not an option");
  assert.deepEqual(requests[0].options.map(option => option.candidateId), ["good-stock"]);
  assert.equal(requests[0].options[0].rung, "generic-stock");
  assert.equal(result.resolutions[0].terminalCode, "RESOLVED");
  assert.equal(Object.keys(result.ladderCandidates).join(), "good-stock", "accepted candidates travel with the cached unit");
  assert.equal(buildFallbackLadderLedger({episodeId: episode, runId: "run-w512", policy: ladderPolicy, rows: result.ladder}).rows.length, 1);
}

// 2. A literal hit stops at once.
{
  const {issued, result} = await runLadder({hits: {"internet-archive|Hoover Dam": ["good-literal"]}, opus: request => ({candidateId: JSON.parse(request.userText).options[0].candidateId, terminalCode: "RESOLVED"})});
  assert.deepEqual(issued, ["internet-archive|archival|Hoover Dam", "wikimedia|archival|Hoover Dam"]);
  assert.equal(result.ladder[0].selectedRung, "literal");
}

// 3. Nothing found on archives or stock: map and data rungs run, then the shot is reported uncovered.
{
  const required={...baseRequirement,requiredness:"MANDATORY"};
  const found=await runLadder({requirement:required,hits:{"internet-archive|Black Canyon aerial":["good-location"]},opus:request=>({candidateId:JSON.parse(request.userText).options[0].candidateId,terminalCode:"RESOLVED"})});
  assert.equal(found.result.ladder[0].selectedRung,"location");
  assert.doesNotThrow(()=>assertRequiredGapResolutions({slots:[{opportunityId:required.opportunityId,eligibility:"REQUIRED_LADDER"}],resolutions:found.result.resolutions,ladderRows:found.result.ladder,requirements:[required]}));
  const exhausted=await runLadder({requirement:required});
  assert.throws(()=>assertRequiredGapResolutions({slots:[{opportunityId:required.opportunityId,eligibility:"REQUIRED_LADDER"}],resolutions:exhausted.result.resolutions,ladderRows:exhausted.result.ladder,requirements:[required]}),error=>error.code==="COVERAGE_BLOCK"&&error.rungs.length>0);
}
{
  const {issued, result, requests} = await runLadder({});
  assert.ok(issued.some(entry => entry.startsWith("usgs-3dep|map|")) && issued.some(entry => entry.startsWith("brandfetch|data|")), "map and data providers are searched last");
  assert.ok(issued.findIndex(entry => entry.startsWith("usgs-3dep")) > issued.findIndex(entry => entry.startsWith("pixabay")), "stock before map/data");
  assert.deepEqual(result.ladder[0].rungs.map(item => item.rung), ["literal", "location", "era", "generic-stock", "map-data"]);
  assert.equal(result.ladder[0].selectedRung, null);
  assert.equal(result.resolutions[0].terminalCode, "NO_COVERAGE");
  assert.deepEqual(requests[0].generatedResidualIds, [], "a process shot is never offered generated media");
  assert.equal(result.ladder[0].generated.eligible, false);
}

// 4. A mood beat inside the allowance may be offered a generated residual; the rung is recorded; no allowance, no offer.
{
  const mood = {opportunityId: "opp-mood", visualPlan: mkPlan("metaphor", {generic: "storm clouds gathering"})};
  const chosen = await runLadder({requirement: mood, allowance: 1, opus: () => ({generatedResidualId: "residual-1", terminalCode: "RESOLVED"})});
  assert.deepEqual(chosen.requests[0].generatedResidualIds, ["residual-1"]);
  assert.equal(chosen.result.ladder[0].selectedRung, "generated");
  assert.equal(chosen.result.resolutions[0].selectedGeneratedResidualId, "residual-1");
  const capped = await runLadder({requirement: mood, allowance: 0});
  assert.deepEqual(capped.requests[0].generatedResidualIds, [], "the five percent cap leaves nothing to offer");
  await assert.rejects(runLadder({requirement: mood, allowance: 0, opus: () => ({generatedResidualId: "residual-1", terminalCode: "RESOLVED"})}), /not eligible for policy-qualified generation/, "Opus cannot pick generated media past the cap");
  const evidence = await runLadder({requirement: {...mood, evidenceRequired: true}, allowance: 1});
  assert.deepEqual(evidence.requests[0].generatedResidualIds, [], "an evidence shot is never generated");
}

// 5. A provider outage defers the gap; deeper rungs are not searched around it.
{
  const {result, issued, deferrals} = await runLadder({failOn: query => query.providerId === "pixabay"});
  assert.equal(result.deferred.length, 1);
  assert.equal(result.deferred[0].code, "TRANSPORT_FAILURE");
  assert.deepEqual(deferrals, ["TRANSPORT_FAILURE"]);
  assert.equal(result.resolutions.length, 0, "a deferred gap commits no editorial decision");
  assert.equal(issued.some(entry => entry.startsWith("usgs-3dep") || entry.startsWith("brandfetch")), false);
  assert.equal(result.ladder[0].rungs.at(-1).status, "deferred");
}

// 6. Queries already issued for the shot (for example by P04) are not repeated.
{
  const {frontier, issued} = makeFrontier(baseRequirement);
  const first = await resolveGaps({gaps: [gapFor(baseRequirement)], frontier, policy: {wideningSteps: [], estimatedUsd: 0.1, opusBudget: {reservationId: "r", remainingUsd: 1}, fallbackLadder: ladderPolicy, checkCandidate: async () => rejected}, opusClient: async () => opusAnswer({terminalCode: "NO_COVERAGE"})});
  const firstCount = issued.length;
  assert.ok(firstCount > 0);
  const again = await resolveGaps({gaps: [gapFor(baseRequirement)], frontier, policy: {wideningSteps: [], estimatedUsd: 0.1, opusBudget: {reservationId: "r", remainingUsd: 1}, fallbackLadder: ladderPolicy, checkCandidate: async () => rejected}, opusClient: async () => opusAnswer({terminalCode: "NO_COVERAGE"})});
  assert.equal(issued.length, firstCount, "a repeated walk issues nothing new");
  assert.ok(again.ladder[0].rungs.flatMap(item => item.attempts).every(attempt => attempt.outcome === "duplicate" || attempt.outcome === "unavailable"));
  assert.equal(first.ladder.length, 1);
}

// 7. Without a ladder policy the legacy path is untouched.
{
  const {frontier} = makeFrontier(baseRequirement);
  const legacy = await resolveGaps({gaps: [gapFor(baseRequirement)], frontier, policy: {wideningSteps: [], estimatedUsd: 0.1, opusBudget: {reservationId: "r", remainingUsd: 1}}, opusClient: async () => opusAnswer({terminalCode: "NO_COVERAGE"})});
  assert.deepEqual(legacy.ladder, []);
  assert.equal(frontier.queries.length, 0);
}

// 8. A ladder pick that cannot be proven fails closed.
await assert.rejects(ladderPickEvidence({context: {}, picks: [{gapId: "g", selectedCandidateId: "missing", originalRequirement: {opportunityId: "opp-gap-1"}}], ladderCandidates: {}, checkPair: async () => ({}), opportunities: [baseRequirement], sourceMaterializations: {assets: []}, inventorySummary: {usable: []}}), {code: "COVERAGE_BLOCK"});

// ---- coverage feedback --------------------------------------------------------------------------------------------------
const feedbackPolicy = loadCoverageFeedbackPolicy(root);
assert.ok(feedbackPolicy.minimumAcceptedRatio > 0 && feedbackPolicy.minimumAcceptedRatio <= 1);
const shot = (opportunityId, beatId, chapterId, words, role = "establishing") => ({opportunityId, beatId, chapterId, kind: "base", sourceSpan: {wordIds: words, startMs: 0}, visualPlan: mkPlan(role, {generic: `generic ${opportunityId}`})});
const opportunities = [
  shot("o1", "b1", "c1", ["w1"]), shot("o2", "b1", "c1", ["w2"]), shot("o3", "b2", "c1", ["w3"]), shot("o4", "b2", "c1", ["w4"]), shot("o5", "b3", "c1", ["w5"]),
  shot("p1", "b4", "c2", ["w6"]), shot("p2", "b4", "c2", ["w7"]), {...shot("ov", "b4", "c2", ["w6"]), kind: "overlay"},
];
const usableRow = id => ({opportunityId: id, candidateId: `cand-${id}`, treatmentOptions: ["still-motion"]});
const summaryFor = (ids, planHash) => ({planHash, usable: ids.map(usableRow)});
const first = buildCoverageFeedback({episodeId: episode, runId: "run-a", opportunities, summary: summaryFor(["o1", "o2", "p1", "p2"], "a".repeat(64)), policy: feedbackPolicy});
assert.deepEqual(first.chapters.map(row => [row.chapterId, row.accepted, row.total]), [["c1", 2, 5], ["c2", 2, 2]]);
assert.deepEqual(first.chapters[0].weakShots.map(row => row.opportunityId), ["o3", "o4", "o5"]);
assert.deepEqual(first.chapters[1].weakShots, [], "a chapter at or above the threshold reports nothing");
assert.deepEqual(first.chapters[0].weakShots[0].foundInstead.map(row => row.opportunityId), ["o2", "o1"], "what was found is ordered by distance from the weak shot");
assert.equal(first.chapters[0].weakShots[0].foundInstead[0].idealShot, "ideal establishing", "found material carries its shot description");
assert.deepEqual(first.replanRequests.map(row => [row.opportunityId, row.attempts]), [["o3", 1], ["o4", 1], ["o5", 1]]);
// Same plan state is a retry, not a new attempt; a changed plan that is still weak is attempt two; the cap holds.
const retry = buildCoverageFeedback({episodeId: episode, runId: "run-b", opportunities, summary: summaryFor(["o1", "o2", "p1", "p2"], "a".repeat(64)), policy: feedbackPolicy, previous: first});
assert.deepEqual(retry.replanRequests.map(row => row.attempts), [1, 1, 1]);
const second = buildCoverageFeedback({episodeId: episode, runId: "run-c", opportunities, summary: summaryFor(["o1", "o2", "o3", "p1", "p2"], "b".repeat(64)), policy: feedbackPolicy, previous: retry});
assert.deepEqual(second.replanRequests.map(row => [row.opportunityId, row.attempts]), [["o3", 1], ["o4", 2], ["o5", 2]], "re-planned shots that are still weak get a second attempt; recovered shots keep their request");
assert.deepEqual(second.chapters[0].weakShots.map(row => row.opportunityId), ["o4", "o5"]);
const third = buildCoverageFeedback({episodeId: episode, runId: "run-d", opportunities, summary: summaryFor(["o1", "o2", "o3", "p1", "p2"], "c".repeat(64)), policy: feedbackPolicy, previous: second});
assert.deepEqual(third.replanRequests.map(row => row.attempts), [1, 2, 2], "attempts stop at the configured cap");
// A changed narration (different base spans) discards the old requests.
const changed = opportunities.map(row => row.opportunityId === "o3" ? {...row, sourceSpan: {wordIds: ["w3", "w3b"], startMs: 0}} : row);
const fresh = buildCoverageFeedback({episodeId: episode, runId: "run-e", opportunities: changed, summary: summaryFor(["o1", "o2", "o3", "p1", "p2"], "d".repeat(64)), policy: feedbackPolicy, previous: third});
assert.deepEqual(fresh.replanRequests.map(row => [row.opportunityId, row.attempts]), [["o4", 1], ["o5", 1]], "requests for the old narration are discarded");
assert.notEqual(fresh.sourceSpansHash, third.sourceSpansHash);
assert.throws(() => buildCoverageFeedback({episodeId: episode, runId: "x", opportunities, summary: {planHash: "short", usable: []}, policy: feedbackPolicy}), /inputs are invalid/);

// ---- emit / load round trip, atomic and keyed by narration identity ---------------------------------------------------
const store = makeTestTempDir("w512-feedback-");
try {
  fs.mkdirSync(path.join(store, "build/config"), {recursive: true});
  const silence = console.error; const messages = []; console.error = line => messages.push(String(line));
  const missing = emitCoverageFeedback({context: {root: store, episode, runId: "run-a"}, opportunities, summary: summaryFor(["o1"], "a".repeat(64))});
  console.error = silence;
  assert.equal(missing, null, "an unreadable policy is reported, never thrown into the stage");
  assert.match(messages.join(" "), /advisory, stage result unchanged/);
  fs.copyFileSync(path.join(root, "build/config/coverage_feedback.json"), path.join(store, "build/config/coverage_feedback.json"));
  const context = {root: store, episode, runId: "run-a"};
  const written = emitCoverageFeedback({context, opportunities, summary: summaryFor(["o1", "o2", "p1", "p2"], "a".repeat(64))});
  assert.ok(written && fs.existsSync(written.file));
  assert.equal(written.file, coverageFeedbackPath(store, episode, sourceSpansHash(opportunities)));
  assert.deepEqual(loadCoverageFeedback({root: store, episodeId: episode, sourceSpansHash: sourceSpansHash(opportunities)}).replanRequests.map(row => row.opportunityId), ["o3", "o4", "o5"]);
  emitCoverageFeedback({context: {...context, runId: "run-b"}, opportunities, summary: summaryFor(["o1", "o2", "o3", "p1", "p2"], "b".repeat(64))});
  assert.equal(loadCoverageFeedback({root: store, episodeId: episode, sourceSpansHash: sourceSpansHash(opportunities)}).replanRequests.find(row => row.opportunityId === "o4").attempts, 2, "the second emission merges over the first");
  assert.equal(loadCoverageFeedback({root: store, episodeId: episode, sourceSpansHash: sourceSpansHash(changed)}), null, "feedback for other narration is ignored");
  fs.writeFileSync(written.file, "{not json");
  assert.throws(() => loadCoverageFeedback({root: store, episodeId: episode, sourceSpansHash: sourceSpansHash(opportunities)}), {code: "SCHEMA_MISMATCH"}, "a corrupt feedback file is an error, not silence");
} finally { removeTempDirSafe(store); }

// ---- P03 re-plan: only the weak shots change, same narration, everything cached -----------------------------------------
const planRoot = makeTestTempDir("w512-replan-");
try {
  fs.mkdirSync(path.join(planRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(root, "build/config/coverage_feedback.json"), path.join(planRoot, "build/config/coverage_feedback.json"));
  const wordText = ["Workers", "poured", "concrete", "into", "forms", "daily", "Floods", "threatened", "towns"];
  const alignment = {words: wordText.map((text, index) => ({wordId: `w-${String(index + 1).padStart(6, "0")}`, text, startMs: index * 100, endMs: index * 100 + 90}))};
  const ids = start => [0, 1, 2].map(offset => `w-${String(start + offset).padStart(6, "0")}`);
  const row = (opportunityId, beatId, start) => ({opportunityId, beatId, chapterId: "c1", kind: "base", purpose: "show the work", context: {entities: [], places: [], eras: [], actions: [], claims: []}, sourceSpan: {wordIds: ids(start), startMs: (start - 1) * 100}});
  const requirements = [row("r1", "b1", 1), row("r2", "b1", 4), row("r3", "b2", 7)];
  const calls = [];
  const planRow = (shotId, tag) => ({shotId, visualRole: "process", idealShot: `${tag} ${shotId}`, subject: "dam", place: "Black Canyon", era: {label: "1930s", fromYear: 1931, toYear: 1935}, mustShow: [], mustAvoid: [], queries: {literal: `${tag} literal`, location: null, action: null, era: null, generic: `${tag} generic`}});
  const client = {
    getTaskSpec: () => ({model: "claude-opus-5-5", provider: "claude-local"}),
    async call(task, request) {
      const payload = JSON.parse(request.userText);
      calls.push({replan: request.systemText.includes("RE-PLAN MODE"), payload});
      if (request.systemText.includes("RE-PLAN MODE")) return {text: JSON.stringify({shots: payload.replan.map(item => planRow(item.shotId, "replanned"))})};
      return {text: JSON.stringify({shots: payload.shots.map(item => planRow(item.shotId, `base-${payload.shots.length}`))})};
    },
  };
  const attach = (reqs = requirements) => attachVisualPlans({context: {root: planRoot, episode}, requirements: reqs, alignment, client, concurrency: 1});

  const baseline = await attach();
  assert.equal(calls.length, 2, "one base call per beat");
  assert.equal(calls.some(call => call.replan), false, "no feedback file: nothing is re-planned and the base prompt is used");
  assert.equal(baseline.replanned, 0);
  const basePlans = baseline.requirements.map(item => item.visualPlan);

  // P06 reports shot r2 weak (the chapter is at two thirds) and what it did find for r1 and r3.
  const summary = summaryFor(["r1", "r3"], "e".repeat(64));
  const emitted = emitCoverageFeedback({context: {root: planRoot, episode, runId: "run-1"}, opportunities: baseline.requirements, summary});
  assert.deepEqual(emitted.feedback.replanRequests.map(item => item.opportunityId), ["r2"]);

  calls.length = 0;
  const replanned = await attach();
  assert.equal(calls.filter(call => !call.replan).length, 0, "base plans come from the content-identity cache");
  assert.equal(calls.filter(call => call.replan).length, 1, "one editorial call re-plans the weak shot's beat");
  const replanCall = calls.find(call => call.replan).payload;
  assert.deepEqual(replanCall.replan.map(item => item.shotId), ["s2"], "only the weak shot is re-planned");
  assert.deepEqual(replanCall.shots.map(item => item.narration), ["Workers poured concrete", "into forms daily"], "the planner sees the unchanged narration");
  assert.equal(replanCall.replan[0].tried.idealShot, basePlans[1].idealShot, "the failed plan is shown");
  assert.ok(replanCall.replan[0].availableMaterial.length >= 1 && replanCall.replan[0].availableMaterial.every(item => item.treatmentOptions.includes("still-motion")), "available material is described");
  assert.equal(replanned.replanned, 1);
  const [r1, r2, r3] = replanned.requirements;
  assert.deepEqual(r1.visualPlan, basePlans[0], "a covered shot keeps its plan");
  assert.deepEqual(r3.visualPlan, basePlans[2], "a covered shot in another beat keeps its plan");
  assert.match(r2.visualPlan.idealShot, /^replanned s2/);
  assert.notEqual(r2.visualPlan.planHash, basePlans[1].planHash);
  for (const [index, original] of requirements.entries()) {
    const { visualPlan, ...rest } = replanned.requirements[index];
    assert.deepEqual(rest, original, "narration, spans and facts are untouched; only visualPlan changes");
  }

  calls.length = 0;
  const cached = await attach();
  assert.equal(calls.length, 0, "an identical rerun makes no model call");
  assert.deepEqual(cached.requirements.map(item => item.visualPlan), replanned.requirements.map(item => item.visualPlan));

  // Changed narration: the feedback no longer applies.
  calls.length = 0;
  const edited = requirements.map(item => item.opportunityId === "r2" ? {...item, sourceSpan: {...item.sourceSpan, wordIds: [...item.sourceSpan.wordIds, "w-000009"]}} : item);
  await attach(edited);
  assert.equal(calls.some(call => call.replan), false, "feedback for other narration is ignored");
} finally { removeTempDirSafe(planRoot); }

console.log("W512 fallback ladder + coverage feedback tests passed");
