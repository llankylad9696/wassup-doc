// W511: channel media memory ledgers (usage, accepted/rejected, queries), Bayesian source trust, and the P04/P07 consumers.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";
import {readChannelMediaMemory, sourceTrust, priorMediaUse, priorUseFlag, recordRepairDecision, recordP05Decisions, recordP13Usage, recordChannelMemoryAtP13} from "./lib/channel_media_memory.mjs";

const H = ch => ch.repeat(64);
const loadedRhythmPolicy=loadEditRhythmPolicy(process.cwd()).policy;
const fixtureRhythmPlan=args=>{const requirements=Array.isArray(args?.opportunities)?args.opportunities:args?.opportunities?.requirements||[],ids=[...new Set(requirements.map(row=>row.beatId).filter(Boolean))];return {schemaVersion:"EditRhythmPlanV1",heroBeatIds:ids,sections:[{sectionId:"fixture",startMs:0,endMs:1_000_000_000,heroBeatIds:ids,graphicsBudget:{overlaysPerMinute:1_000_000,signatureTreatmentsPerSection:1_000_000},intensityCurve:ids.map(beatId=>({beatId,intensity:0})),restWindows:[]}]};};
const fixtureRhythmPolicy={...loadedRhythmPolicy,rest:{...loadedRhythmPolicy.rest,heavyIntensityThreshold:2},treatments:{...loadedRhythmPolicy.treatments,graphicCategories:[],heavyCategories:[],textTreatmentPatterns:[],animatedTreatmentPatterns:[]}};
const mkRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), "w511-memory-"));
const ledgerFile = (root, kind) => path.join(root, "research", "channel", "media_memory", `${kind}.jsonl`);
const rm = root => { assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)); fs.rmSync(root, {recursive: true, force: true}); };
const lines = (root, kind) => fs.readFileSync(ledgerFile(root, kind), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));

const candidates = [
  {candidateId: "wikimedia:a", providerId: "wikimedia", mediaType: "image"},
  {candidateId: "pexels:b", providerId: "pexels", mediaType: "video"},
  {candidateId: "wikimedia:c", providerId: "wikimedia", mediaType: "image"},
  {candidateId: "pexels:d", providerId: "pexels", mediaType: "video"},
];
const requirements = [
  {opportunityId: "r1", visualPlan: {subject: "dam wall", idealShot: "wide of the dam wall"}},
  {opportunityId: "r2", visualPlan: {idealShot: "workers pouring concrete"}},
];
const check = (candidateId, requirementId, statuses, hash) => ({candidateId, requirementId, decision: statuses.every(s => s === "PASS") ? "ELIGIBLE_FOR_EDITORIAL_REVIEW" : "REJECT",
  checks: statuses.map((status, index) => ({type: `c${index}`, status, reason: `why${index}`})), checkedPair: hash ? {sourceContentSha256: hash} : undefined, visualAssessment: {verdict: "MATCH", score: 80}});

test("first episode: missing memory is empty and neutral", () => {
  const root = mkRoot();
  try {
    const memory = readChannelMediaMemory(root);
    assert.equal(memory.usage.length + memory.decisions.length + memory.queries.length, 0);
    assert.equal(sourceTrust(memory, "wikimedia", "image"), 0.5);
    assert.deepEqual(priorMediaUse(memory, candidates[0], {episodeId: "EP001"}), {used: false, nearDuplicate: false, rejectedForSubject: false, episodes: []});
    assert.equal(priorUseFlag(memory, candidates[0], {episodeId: "EP001"}), null);
  } finally { rm(root); }
});

test("usage ledger: one row per distinct provider item, beats merged, idempotent, atomic", () => {
  const root = mkRoot();
  try {
    const assets = [{assetId: "A1", candidateId: "wikimedia:a", sourceHash: H("a"), kind: "image"}, {assetId: "A2", candidateId: "pexels:b", sourceHash: H("b"), kind: "video"}];
    const graph = {nodes: [{kind: "visual", assetId: "A1", beatId: "beat2"}, {kind: "visual", assetId: "A1", beatId: "beat1"}, {kind: "visual", assetId: "A2", beatId: "beat3"}, {kind: "audio", assetId: "MUSIC", beatId: "beat1"}]};
    const input = {root, episodeId: "EP001", runId: "run-1", assets, graph, candidates};
    assert.equal(recordP13Usage(input), 2);
    assert.equal(recordP13Usage(input), 0, "resumed P13 appends nothing twice");
    const rows = lines(root, "usage");
    assert.deepEqual(rows.map(row => row.itemId), ["pexels:b", "wikimedia:a"]);
    assert.deepEqual(rows.find(row => row.itemId === "wikimedia:a").beats, ["beat1", "beat2"]);
    assert.equal(rows.find(row => row.itemId === "wikimedia:a").contentHash, H("a"));
    assert.deepEqual(fs.readdirSync(path.dirname(ledgerFile(root, "usage"))).filter(name => name.endsWith(".tmp")), [], "no temp file is left behind");
    assert.throws(() => recordP13Usage({...input, graph: {nodes: [{kind: "visual", assetId: "GONE", beatId: "x"}]}}), /missing asset/);
    assert.throws(() => recordP13Usage({...input, assets: [{assetId: "A1", candidateId: "wikimedia:a", sourceHash: "short"}]}), /content hash/);
    const memory = readChannelMediaMemory(root);
    assert.equal(priorMediaUse(memory, {providerId: "wikimedia", candidateId: "wikimedia:a"}, {episodeId: "EP002"}).used, true);
    assert.deepEqual(priorMediaUse(memory, {providerId: "wikimedia", candidateId: "wikimedia:a"}, {episodeId: "EP002"}).episodes, ["EP001"]);
    assert.equal(priorMediaUse(memory, {providerId: "wikimedia", candidateId: "wikimedia:a"}, {episodeId: "EP001"}).used, false, "an episode's own earlier run is not prior use");
    assert.equal(priorMediaUse(memory, {providerId: "other", candidateId: "other:z", contentHash: H("b")}, {episodeId: "EP002"}).used, true, "same bytes from another provider id are the same asset");
    assert.deepEqual(priorUseFlag(memory, candidates[0], {episodeId: "EP002"}), {used: true, nearDuplicate: false, episodes: ["EP001"]});
  } finally { rm(root); }
});

test("accepted/rejected ledger from P05 checks: verdicts, inconclusive skipped, accepted queries recorded", () => {
  const root = mkRoot();
  try {
    const checks = [check("wikimedia:a", "r1", ["PASS", "PASS"], H("a")), check("pexels:b", "r1", ["PASS", "REJECT"], H("b")), check("wikimedia:c", "r2", ["PASS", "UNKNOWN"], H("c")), check("pexels:d", "r2", ["REJECT"], null)];
    const queryLedger = [{providerId: "wikimedia", requirementId: "r1", candidateIds: ["wikimedia:a"], queryVariantId: "qv1", canonicalKey: "dam wall"}, {providerId: "pexels", requirementId: "r1", candidateIds: ["pexels:b"], queryVariantId: "qv2"}];
    const result = recordP05Decisions({root, episodeId: "EP001", runId: "run-1", candidates, checks, requirements, queryLedger});
    assert.deepEqual(result, {decisions: 3, queries: 1});
    assert.equal(recordP05Decisions({root, episodeId: "EP001", runId: "run-1", candidates, checks, requirements, queryLedger}).decisions, 0, "idempotent");
    const rows = lines(root, "decisions");
    assert.deepEqual(rows.map(row => [row.itemId, row.verdict]), [["wikimedia:a", "ACCEPT"], ["pexels:b", "REJECT"], ["pexels:d", "REJECT"]], "UNKNOWN-only checks teach nothing");
    assert.equal(rows[1].subject, "dam wall");
    assert.equal(rows[0].subject, "dam wall");
    assert.deepEqual(rows[1].reasons, ["c1:why1"]);
    assert.equal(rows[2].contentHash, null, "a candidate rejected before download keeps provider+item identity only");
    assert.equal(lines(root, "queries")[0].queryKey, "dam wall");
    const memory = readChannelMediaMemory(root);
    assert.equal(priorMediaUse(memory, {providerId: "pexels", candidateId: "pexels:b"}, {subject: "dam wall", episodeId: "EP002"}).rejectedForSubject, true);
    assert.equal(priorMediaUse(memory, {providerId: "pexels", candidateId: "pexels:b"}, {subject: "other subject", episodeId: "EP002"}).rejectedForSubject, false, "rejection is subject-scoped");
    assert.equal(priorMediaUse(memory, {providerId: "x", candidateId: "x:1", contentHash: H("b")}, {subject: "dam wall", episodeId: "EP002"}).rejectedForSubject, true, "content hash matches across providers");
    assert.throws(() => recordP05Decisions({root, episodeId: "EP001", runId: "r", candidates, checks: [check("ghost:1", "r1", ["PASS"], H("a"))], requirements, queryLedger}), /current candidate or requirement/);
  } finally { rm(root); }
});

test("P12 repair decisions append through recordRepairDecision and validate identity", () => {
  const root = mkRoot();
  try {
    const decision = {root, episodeId: "EP001", runId: "run-1", providerId: "pexels", itemId: "pexels:b", contentHash: H("b"), subject: "dam wall", verdict: "REJECT", reason: "watermark visible in final", repairId: "repair-1"};
    assert.equal(recordRepairDecision(decision), 1);
    assert.equal(recordRepairDecision(decision), 0);
    assert.equal(lines(root, "decisions")[0].origin, "P12_REPAIR");
    assert.equal(priorMediaUse(readChannelMediaMemory(root), {providerId: "pexels", candidateId: "pexels:b"}, {subject: "dam wall", episodeId: "EP002"}).rejectedForSubject, true);
    assert.throws(() => recordRepairDecision({...decision, contentHash: "nope"}), TypeError);
    assert.throws(() => recordRepairDecision({...decision, verdict: "MAYBE"}), TypeError);
    assert.throws(() => recordRepairDecision({...decision, repairId: ""}), TypeError);
  } finally { rm(root); }
});

test("source trust: Beta(2,2) smoothing per provider x content class, one verdict per item per episode", () => {
  const root = mkRoot();
  try {
    const base = {root, episodeId: "EP001", runId: "r", providerId: "pexels", contentHash: H("1"), reason: "x", repairId: "r"};
    for (let index = 0; index < 8; index++) recordRepairDecision({...base, itemId: `pexels:ok${index}`, contentHash: H(String(index)), verdict: "ACCEPT", contentClass: "video"});
    for (let index = 0; index < 2; index++) recordRepairDecision({...base, itemId: `pexels:bad${index}`, contentHash: H("f"), verdict: "REJECT", contentClass: "video"});
    recordRepairDecision({...base, itemId: "pexels:bad0", verdict: "REJECT", contentClass: "video", repairId: "again"});
    recordRepairDecision({...base, providerId: "wikimedia", itemId: "wikimedia:bad", verdict: "REJECT", contentClass: "image"});
    const memory = readChannelMediaMemory(root);
    assert.equal(sourceTrust(memory, "pexels", "video"), (8 + 2) / (8 + 2 + 4), "duplicate verdicts for one item count once");
    assert.equal(sourceTrust(memory, "wikimedia", "image"), 2 / 5);
    assert.equal(sourceTrust(memory, "pexels", "image"), 0.5, "unseen class stays at the prior");
    assert.ok(sourceTrust(memory, "pexels", "video") > 0.5 && sourceTrust(memory, "wikimedia", "image") < 0.5);
  } finally { rm(root); }
});

test("corrupt, edited or unversioned rows fail closed; reads are cached per file state", () => {
  const root = mkRoot();
  try {
    recordRepairDecision({root, episodeId: "EP001", runId: "r", providerId: "pexels", itemId: "pexels:b", contentHash: H("b"), verdict: "ACCEPT", reason: "ok", repairId: "r1"});
    const first = readChannelMediaMemory(root);
    assert.equal(readChannelMediaMemory(root), first, "memory is read once per stage process while the files are unchanged");
    const original = fs.readFileSync(ledgerFile(root, "decisions"), "utf8");
    fs.writeFileSync(ledgerFile(root, "decisions"), original.replace('"ACCEPT"', '"REJECT"'));
    assert.throws(() => readChannelMediaMemory(root), /changed channel media memory decisions row 1/);
    fs.writeFileSync(ledgerFile(root, "decisions"), "{not json\n");
    assert.throws(() => readChannelMediaMemory(root), /malformed channel media memory/);
    fs.writeFileSync(ledgerFile(root, "decisions"), JSON.stringify({verdict: "ACCEPT"}) + "\n");
    assert.throws(() => readChannelMediaMemory(root), /invalid channel media memory/);
    assert.throws(() => recordRepairDecision({root, episodeId: "EP002", runId: "r", providerId: "pexels", itemId: "pexels:z", contentHash: H("e"), verdict: "ACCEPT", reason: "ok", repairId: "r2"}), /invalid channel media memory/, "writes also refuse a corrupt ledger");
    fs.writeFileSync(ledgerFile(root, "decisions"), original);
    assert.equal(readChannelMediaMemory(root).decisions.length, 1);
    for (const kind of ["usage", "decisions", "queries"]) if (fs.existsSync(ledgerFile(root, kind))) assert.doesNotMatch(fs.readFileSync(ledgerFile(root, kind), "utf8"), /\r/);
  } finally { rm(root); }
});

test("P13 close collector reads the committed P05/P08/P10 artifacts and writes both ledgers", () => {
  const root = mkRoot();
  try {
    const artifacts = {
      "P05/candidates": {items: candidates}, "P05/checks": {items: [check("wikimedia:a", "r1", ["PASS"], H("a")), check("pexels:b", "r1", ["REJECT"], H("b"))]},
      "P03/opportunities": {items: requirements}, "P05/query-ledger": {items: []},
      "P08/assets": {assets: [{assetId: "A1", candidateId: "wikimedia:a", sourceHash: H("a"), kind: "image"}]},
      "P10/graph": {nodes: [{kind: "visual", assetId: "A1", beatId: "beat1"}]}, "P06/candidates": {items: candidates},
    };
    const readArtifact = ({stageId, role}) => { const value = artifacts[`${stageId}/${role}`]; if (!value) throw new Error(`stage ${stageId} lacks output role ${role}`); return value; };
    const context = {root, episode: "EP001", runId: "run-1"};
    assert.deepEqual(recordChannelMemoryAtP13({context, readArtifact}), {usage: 1, decisions: 2, queries: 0});
    assert.deepEqual(recordChannelMemoryAtP13({context, readArtifact}), {usage: 0, decisions: 0, queries: 0});
    assert.throws(() => recordChannelMemoryAtP13({context, readArtifact: ({stageId, role}) => { if (stageId === "P10") throw new Error("artifact bytes no longer match receipt"); return readArtifact({stageId, role}); }}), /no longer match/, "stale artifacts block close instead of skipping memory");
    assert.throws(() => recordChannelMemoryAtP13({context: {root}, readArtifact}), TypeError);
  } finally { rm(root); }
});

test("P04 shortlist penalizes prior-episode and subject-rejected media and boosts trusted providers; first episode is unchanged", async () => {
  const {shortlistMotionOptions, memoryAdjustment, SHORTLIST_PRIOR_USE_PENALTY, SHORTLIST_REJECTED_PENALTY} = await import("./p04_discovery.mjs");
  const root = mkRoot();
  try {
    const records = Array.from({length: 12}, (_, index) => ({candidateId: `wikimedia:${index}`, mediaType: "image", relevance: {score: 80 - index}}));
    const options = records.map(row => ({candidateId: row.candidateId, providerId: "wikimedia", treatmentId: "t1"}));
    const ids = ledgers => [...new Set(ledgers[0].options.map(option => option.candidateId))];
    const baseline = ids(shortlistMotionOptions([{requirementId: "r1", options}], records));
    assert.deepEqual(ids(shortlistMotionOptions([{requirementId: "r1", options}], records, {memory: readChannelMediaMemory(root), episodeId: "EP002", subjectByRequirement: new Map()})), baseline, "empty memory changes nothing");
    assert.ok(baseline.includes("wikimedia:0") && baseline.includes("wikimedia:1"));

    recordP13Usage({root, episodeId: "EP001", runId: "r", candidates: records.map(row => ({...row, providerId: "wikimedia"})), assets: [{assetId: "A", candidateId: "wikimedia:0", sourceHash: H("a"), kind: "image"}], graph: {nodes: [{kind: "visual", assetId: "A", beatId: "b"}]}});
    recordRepairDecision({root, episodeId: "EP001", runId: "r", providerId: "wikimedia", itemId: "wikimedia:1", contentHash: H("b"), subject: "dam wall", verdict: "REJECT", reason: "wrong dam", repairId: "r1"});
    const context = {memory: readChannelMediaMemory(root), episodeId: "EP002", subjectByRequirement: new Map([["r1", "dam wall"], ["r2", "turbines"]])};
    const withMemory = ids(shortlistMotionOptions([{requirementId: "r1", options}], records, context));
    assert.ok(!withMemory.includes("wikimedia:0"), "media used in an earlier episode is dropped from the shortlist for a competing option");
    assert.ok(!withMemory.includes("wikimedia:1"), "media rejected for the same subject is dropped");
    assert.ok(withMemory.includes("wikimedia:2"));
    const otherSubject = ids(shortlistMotionOptions([{requirementId: "r2", options}], records, context));
    assert.ok(otherSubject.includes("wikimedia:1"), "a rejection for another subject does not penalize");
    assert.ok(!otherSubject.includes("wikimedia:0"), "prior use is subject-independent");
    assert.ok(ids(shortlistMotionOptions([{requirementId: "r1", options}], records, {...context, episodeId: "EP001"})).includes("wikimedia:0"), "an episode's own earlier run never penalizes it");

    const record = records[0], option = options[0];
    assert.equal(memoryAdjustment(context, record, option, "r2"), -SHORTLIST_PRIOR_USE_PENALTY, "prior-use penalty is exact when the provider has no trust evidence");
    assert.ok(memoryAdjustment(context, records[1], options[1], "r1") <= -SHORTLIST_REJECTED_PENALTY);

    for (let index = 0; index < 6; index++) recordRepairDecision({root, episodeId: "EP001", runId: "r", providerId: "pexels", itemId: `pexels:t${index}`, contentHash: H(String(index)), verdict: "ACCEPT", contentClass: "video", reason: "ok", repairId: `t${index}`});
    const trusted = {memory: readChannelMediaMemory(root), episodeId: "EP002", subjectByRequirement: new Map()};
    const tie = [{candidateId: "pexels:n", mediaType: "video", relevance: {score: 50}}, {candidateId: "wikimedia:n", mediaType: "video", relevance: {score: 50}}];
    const tieOptions = [{candidateId: "pexels:n", providerId: "pexels", treatmentId: "t"}, {candidateId: "wikimedia:n", providerId: "wikimedia", treatmentId: "t"}];
    assert.ok(memoryAdjustment(trusted, tie[0], tieOptions[0], "r1") > 0 && memoryAdjustment(trusted, tie[1], tieOptions[1], "r1") === 0, "accept history boosts only its provider and class");
  } finally { rm(root); }
});

test("P07 candidateSummary carries priorUse only for previously used media and the flag changes the hash-bound inputs", async () => {
  const {allocateBaseAndSignature, projectBaseAllocationInputs} = await import("./p07_base_allocation.mjs");
  const {FIXTURE_RANGE_LABEL, assertFixtureEpisode} = await import("./lib/fixture_episode.mjs");
  const episodeId = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build allocation test fixtures");
  const opportunities = {episodeId, requirements: [{opportunityId: "op-base", beatId: "beat-base", kind: "base", requiredness: "MANDATORY", candidateTreatmentIds: ["catalog:still-camera"], wordIds: ["w-000001"]}]};
  const wordAlignment = {episodeId, words: [{wordId: "w-000001", text: "first", startMs: 0, endMs: 500, confidence: 1}]};
  const inventory = {schemaVersion: "InventorySummaryV1", candidateHash: H("c"), capabilitySnapshotHash: H("d"), terminalGap: [],
    usable: [{candidateId: "wikimedia:a", opportunityId: "op-base", kind: "image", treatmentOptions: []}, {candidateId: "wikimedia:c", opportunityId: "op-base", kind: "image", treatmentOptions: []}],
    qualifiedTreatmentCoverage: {covered: 1, total: 1, opportunities: [{opportunityId: "op-base", status: "COVERED"}]}};
  inventory.capabilitySnapshot = {registryHash: inventory.capabilitySnapshotHash, treatments: [{id: "push", status: "qualified"}]};
  const root = mkRoot();
  try {
    recordP13Usage({root, episodeId: "EP001", runId: "r", candidates, assets: [{assetId: "A1", candidateId: "wikimedia:a", sourceHash: H("a"), kind: "image"}], graph: {nodes: [{kind: "visual", assetId: "A1", beatId: "b"}]}});
    const memory = readChannelMediaMemory(root);
    const annotated = candidates.map(row => { const priorUse = priorUseFlag(memory, row, {episodeId}); return priorUse ? {...row, priorUse} : row; });
    assert.deepEqual(annotated.filter(row => row.priorUse).map(row => row.candidateId), ["wikimedia:a"]);
    let request;
    const catalogTreatmentChoices = {"op-base": [{treatmentId: "catalog:still-camera", catalogItemId: "still-camera-01", assetClasses: ["image"], rank: 1, whenToUse: "A restrained camera move over a reviewed still", slots: [], slotBindings: {}, slotBindingSources: {}}]};
    const client = async req => { request = req; return {text: JSON.stringify({beats: [{beatId: "beat-base", candidateId: "wikimedia:c", treatmentId: "catalog:still-camera", opportunityIds: ["op-base"], rationale: "fresh media", fallbackChain: [], parameterOptions: []}]}),
      authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: req.requestId}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}}; };
    await allocateBaseAndSignature({inventory, opportunities, wordAlignment, candidates: annotated, checks: [], catalogTreatmentChoices, opusClient: client, opusBudget: {remainingUsd: 1, estimatedUsd: 0.2, reservationId: "budget-w511"},
      rhythmPlan: fixtureRhythmPlan({opportunities}), rhythmPolicy: fixtureRhythmPolicy});
    const summaries = Object.fromEntries(JSON.parse(request.userText).options[0].options.map(option => [option.candidateId, option.candidateSummary]));
    assert.deepEqual(summaries["wikimedia:a"].priorUse, {used: true, nearDuplicate: false, episodes: ["EP001"]});
    assert.equal("priorUse" in summaries["wikimedia:c"], false, "fresh media keeps the unchanged summary shape");
    assert.match(request.systemText, /candidateSummary.priorUse/);
    const hashOf = list => projectBaseAllocationInputs({inventory, opportunities: opportunities.requirements, wordAlignment, candidates: list, checks: []}).inventory.candidateHash;
    assert.notEqual(hashOf(annotated), hashOf(candidates), "new memory re-keys the P07 checkpoint instead of reusing a stale allocation");
  } finally { rm(root); }
  const wiring = fs.readFileSync(new URL("./p07_allocate.mjs", import.meta.url), "utf8");
  assert.match(wiring, /priorUseFlag\(channelMemory,row,\{episodeId:context\.episode\}\)/, "produceP07 annotates P06 candidates from the channel memory");
});
