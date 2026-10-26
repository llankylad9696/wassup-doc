import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {acceptedState, loadP05DemandConfig, requirementNeed, selectP05Wave} from "./lib/p05_demand.mjs";
import {advanceP05CascadeWindow, createP05EmbeddingCache, expandP05CascadeWave, orderP05PairsByEmbedding, rankP05Pairs} from "./lib/p05_embed_rank.mjs";
import {createP05WarmIndex} from "./lib/p05_warm_index.mjs";

const shippedConfig = loadP05DemandConfig(process.cwd());
assert.equal(shippedConfig.cascade.enabled, false, "bake-off has not selected a safe model, so cascade remains off");
// Director 2026-10-26: closure and the identity-bound warm index do not depend on embedding quality and ship ON.
assert.equal(shippedConfig.closeOnGoodEnough.enabled, true);
assert.equal(shippedConfig.warmIndex.enabled, true);
const baseConfig = {...shippedConfig, closeOnGoodEnough: {enabled: false}, warmIndex: {...shippedConfig.warmIndex, enabled: false}};
const requirement = {opportunityId: "beat-w762", mediaType: "image", shotSlots: 1, purpose: "boat", visualPlan: "boat on open water"};
const candidate = (id, vector) => ({candidateId: id, embeddingLabel: id, mediaType: "image", providerId: "archive", providerItemId: id,
  rights: {status: "KNOWN", license: "CC-BY", evidenceUri: `https://example.test/rights/${id}`}, transferRecipe: {kind: "source-url", url: `https://example.test/${id}`}, vector});
const pairs = [candidate("a", [1, 0]), candidate("b", [0.8, 0.2]), candidate("c", [0, 1]), candidate("d", [0.2, 0.8])]
  .map(value => ({candidate: value, requirement, dispatched: false, metadataBand: "strong"}));
const runtime = {
  async embedImages(rows) { return rows.map(bytes => pairs.find(pair => pair.candidate.embeddingLabel === bytes.toString()).candidate.vector); },
  async embedTexts(rows) { return rows.map(text => text.includes("boat") ? [1, 0] : [0, 1]); },
};
await rankP05Pairs(pairs, {runtime, previewResolver: async value => ({bytes: Buffer.from(value.embeddingLabel), contentHash: crypto.createHash("sha256").update(value.embeddingLabel).digest("hex")})});
assert.deepEqual(pairs.map(pair => pair.candidate.candidateId).sort(), ["a", "b", "c", "d"]);
assert.deepEqual(orderP05PairsByEmbedding([{candidate: {candidateId: "z"}, embeddingScore: 0.5}, {candidate: {candidateId: "a"}, embeddingScore: 0.5}]).map(row => row.candidate.candidateId), ["a", "z"], "equal scores break by candidate ID");

const queues = new Map([[requirement.opportunityId, pairs]]), windowByRequirement = new Map();
assert.deepEqual(selectP05Wave({requirements: [requirement], queues, finished: new Map(), config: baseConfig}), [pairs[0]],
  "with cascade, closure, and warm-index switches OFF, the original one-pair first wave is retained");
const ranked = orderP05PairsByEmbedding(pairs);
const judgeCalls = [];
const judge = async wave => {
  judgeCalls.push(wave.map(pair => pair.candidate.candidateId));
  return wave.map((pair, index) => ({status: "COMPLETE", reviewed: {check: {decision: judgeCalls.length === 1 || index === 0 ? "REJECT" : "ELIGIBLE_FOR_EDITORIAL_REVIEW"}}}));
};
const firstWave = expandP05CascadeWave([ranked[0]], {queues, windowByRequirement, initialK: 2});
assert.deepEqual(firstWave.map(pair => pair.candidate.candidateId), ["a", "b"], "only beat top-k pairs reach the injected judge");
const firstOutcomes = await judge(firstWave);
const widened = advanceP05CascadeWindow(windowByRequirement, firstWave, firstOutcomes, {initialK: 2, widenTo: [4]});
assert.deepEqual(widened, [{requirementId: requirement.opportunityId, k: 4, widened: true}], "all-REJECT advances to the next k");
const secondWave = expandP05CascadeWave([ranked[2]], {queues, windowByRequirement, initialK: 2});
assert.deepEqual(secondWave.map(pair => pair.candidate.candidateId), ranked.slice(2).map(pair => pair.candidate.candidateId));
const secondOutcomes = await judge(secondWave);
const stopped = advanceP05CascadeWindow(windowByRequirement, secondWave, secondOutcomes, {initialK: 2, widenTo: [4]});
assert.equal(stopped[0].blocked, true, "a non-REJECT result closes the cascade window");
assert.equal(windowByRequirement.get(requirement.opportunityId).blocked, true);
assert.deepEqual(judgeCalls, [["a", "b"], ranked.slice(2).map(pair => pair.candidate.candidateId)]);

const metRequirement = {...requirement, timing: {durationMs: 10_000}};
const idealPair = {candidate: candidate("ideal", [1, 0]), requirement: metRequirement};
const accepted = (pair, grade, durationMs = undefined) => ({pair, unit: {status: "COMPLETE", reviewed: {
  checkedCandidate: durationMs ? {technical: {durationMs}} : undefined,
  check: {decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", visualAssessment: {grade}},
}}});
const need = requirementNeed(metRequirement, {decisions: []}, baseConfig);
const closedConfig = {...baseConfig, closeOnGoodEnough: {enabled: true}};
const idealFinished = new Map([[metRequirement.opportunityId, [accepted(idealPair, "IDEAL")]]]);
assert.equal(acceptedState(need, idealFinished.get(metRequirement.opportunityId), closedConfig, metRequirement).closed, true, "one IDEAL closes its beat");
const openPair = {...idealPair, candidate: candidate("new", [0, 1]), dispatched: false};
const openQueues = new Map([[metRequirement.opportunityId, [openPair]]]);
assert.deepEqual(selectP05Wave({requirements: [metRequirement], queues: openQueues, finished: idealFinished, config: closedConfig}), [], "closed beats receive no new judge pairs");
const baselineConfig = {...baseConfig, closeOnGoodEnough: {enabled: false}};
assert.deepEqual(selectP05Wave({requirements: [metRequirement], queues: openQueues, finished: idealFinished, config: baselineConfig}), [openPair], "OFF retains the prior pair set");
const videoRequirement = {...metRequirement, mediaType: "video"};
const videoNeed = requirementNeed(videoRequirement, {decisions: []}, baseConfig);
const substitutes = ["clip-a", "clip-b"].map(id => {
  const pair = {...idealPair, candidate: {...candidate(id, [1, 0]), mediaType: "video", technical: {durationMs: 5_000}}, requirement: videoRequirement};
  return accepted(pair, "SUBSTITUTE", 5_000);
});
assert.equal(acceptedState(videoNeed, substitutes, closedConfig, videoRequirement).closed, true, "video SUBSTITUTE durations can cover a beat");

const temp = path.resolve(process.cwd(), "build", "runtime", `test-w762-warm-${process.pid}-${crypto.randomUUID()}`);
  assert.ok(temp.startsWith(`${path.resolve(process.cwd())}${path.sep}`), "warm test directory remains in this worktree");
try {
  const embeddingCache = createP05EmbeddingCache({root: temp, modelId: "fixture/model", revision: "a".repeat(40), dtype: "fp16"});
  await rankP05Pairs(pairs, {runtime, cache: embeddingCache, previewResolver: async value => ({bytes: Buffer.from(value.embeddingLabel), contentHash: crypto.createHash("sha256").update(value.embeddingLabel).digest("hex")})});
  const imageHash = crypto.createHash("sha256").update("a").digest("hex");
  assert.deepEqual(embeddingCache.readImage(imageHash), [1, 0], "embeddings cache by preview content hash");
  assert.equal(createP05EmbeddingCache({root: temp, modelId: "fixture/model", revision: "a".repeat(40), dtype: "q8"}).readImage(imageHash), null, "different runtime precision cannot reuse vectors");
  const warm = createP05WarmIndex({root: temp, judgePolicy: "p05-visual-v1"});
  const source = {...candidate("warm-asset", [1, 0]), contentHash: "content-a"};
  const warmPair = {candidate: source, requirement};
  warm.append([{pair: warmPair, unit: {status: "COMPLETE", reviewed: {check: {visualAssessment: {
    grade: "IDEAL", score: 91, model: "fixture", caption: "fixture verdict", flags: [], judgementKey: "fixture-key",
  }}}}}]);
  assert.equal(warm.lookup(source, requirement)?.verdict.grade, "IDEAL", "identical reuse identity hits the warm index");
  let searches = 0;
  const searchIfMiss = value => { if (!warm.lookup(value, requirement)) searches++; };
  searchIfMiss(source);
  assert.equal(searches, 0, "warm identity hit skips search");
  const changed = {...source, contentHash: "content-b"};
  assert.equal(warm.lookup(changed, requirement), null, "changed candidate identity misses the warm index");
  assert.equal(warm.lookup({...source, directUrl: "https://example.test/file?token=redacted"}, requirement), null, "credential-bearing recipes are never persisted or reused");
  searchIfMiss(changed);
  assert.equal(searches, 1);
  assert.equal(warm.lookup(source, {...requirement, visualPlan: "a different visual plan"}), null, "changed requirement fingerprint misses the warm index");
  const bytes = fs.readFileSync(warm.file, "utf8");
  assert.ok(!bytes.includes("embeddingLabel") && !bytes.includes("vector"), "warm index contains verdict metadata, never image bytes or embeddings");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }

console.log("test_w762_p05_cascade: PASS (injected embeddings/judge, top-k, reject widening, closure, warm identity, OFF behavior)");
