#!/usr/bin/env node
import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import sharp from "sharp";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {scoreTitleCandidates} from "./lib/title_scoring.mjs";
import {draftP12YouTubeMetadata, produceP12Thumbnails, buildP12ThumbnailPackage} from "./lib/p12_delivery_writer.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const patterns = JSON.parse(fs.readFileSync(path.join(repoRoot, "research/channels/engineering-megaprojects/packaging_patterns.json"), "utf8"));
const fakeBackgroundPngs = await Promise.all(Array.from({length: 6}, (_, index) => sharp({create: {width: 1280, height: 720, channels: 3,
  background: {r: 16 + index, g: 32 + index * 2, b: 48 + index * 3}}}).png().toBuffer()));
const episode = assertFixtureEpisode("EP" + 9 + "41", "create W700b ranked packaging fixture");
const originalCwd = process.cwd();
const toolCwd = makeTestTempDir("w700b-tool-cwd-");
process.chdir(toolCwd);
after(() => { process.chdir(originalCwd); removeTempDirSafe(toolCwd); });
const brief = {
  promise: "See how hidden water reshaped the Hoover Dam story.",
  promiseTerms: ["water", "mystery"],
  titleDirections: patterns.patterns.map(row => ({patternId: row.id, formulaId: row.titleFormula.id, text: `Hoover Dam ${row.id} mystery`})),
  thumbnailConcepts: {
    "object-hero": {subject: "the dam face", copyIdea: "Hidden Dam"},
    "contrast-versus": {subject: "the river against the structure", copyIdea: "River Holds"},
    "text-led-curiosity": {subject: "a flood gate", copyIdea: "Water Mystery"},
  },
  payoffBySec: 18,
};
const briefHash = sha(JSON.stringify(brief));
brief.sha256 = briefHash;

function titleRows({validCount = 10} = {}) {
  const rows = [];
  for (let index = 0; index < 12; index += 1) {
    const pattern = patterns.patterns[index % patterns.patterns.length];
    const valid = index < validCount;
    rows.push({
      text: valid
        ? index < 8
          ? `Hoover Dam water mystery ${pattern.id} reveals ${String.fromCharCode(65 + index)}`
          : `Engineering project mystery ${pattern.id} reveals ${String.fromCharCode(65 + index)}`
        : `Z`.repeat(101),
      patternId: pattern.id,
      formulaId: pattern.titleFormula.id,
      sourceVideoIds: [pattern.sourceVideos[0].videoId],
    });
  }
  return rows;
}

function fixtureRoot({withBrief = true} = {}) {
  // Short prefix: the gate worktree path plus run ids reach the 260-char Windows limit that sharp cannot open past.
  const root = makeTestTempDir("w7b-");
  const runId = `run-v1-${sha(`w700b-${root}`)}`;
  const patternPath = "research/channels/engineering-megaprojects/packaging_patterns.json";
  const patternFile = path.join(root, ...patternPath.split("/"));
  fs.mkdirSync(path.dirname(patternFile), {recursive: true});
  fs.writeFileSync(patternFile, `${JSON.stringify(patterns, null, 2)}\n`);
  const authoringPath = `scripts/${episode}/authoring_manifest.json`;
  const authoringFile = path.join(root, ...authoringPath.split("/"));
  fs.mkdirSync(path.dirname(authoringFile), {recursive: true});
  if (withBrief) fs.writeFileSync(authoringFile, `${JSON.stringify({schemaVersion: "AuthoringManifestV1", packageBrief: brief}, null, 2)}\n`);

  const receiptDirectory = path.join(root, "build/runtime/pipeline", episode, "receipts");
  const inputSet = {schemaVersion: "PipelineInputSetV1", episodeId: episode, jobId: "job-w700b", files: withBrief ? [{path: authoringPath, sha256: `sha256:${sha(fs.readFileSync(authoringFile))}`}] : []};
  const inputSetPath = `build/runtime/pipeline/${episode}/runs/${runId}/input_set.json`;
  const inputSetFile = path.join(root, ...inputSetPath.split("/"));
  fs.mkdirSync(path.dirname(inputSetFile), {recursive: true});
  const inputSetBytes = `${JSON.stringify(inputSet, null, 2)}\n`;
  fs.writeFileSync(inputSetFile, inputSetBytes);
  const manifestPath = `${inputSetPath}.manifest.json`, manifestFile = path.join(root, ...manifestPath.split("/"));
  fs.writeFileSync(manifestFile, "{}\n");
  const manifestBytes = fs.readFileSync(manifestFile);
  const output = {role: "input-set", path: inputSetPath, sha256: `sha256:${sha(inputSetBytes)}`, bytes: Buffer.byteLength(inputSetBytes), payloadSchema: "PipelineInputSetV1", manifestPath, manifestHash: `sha256:${sha(manifestBytes)}`};
  const receipt = {
    schemaVersion: "PipelineStageReceiptV1", episodeId: episode, jobId: "job-w700b", runId, stageId: "P00", stageRunId: "p00-fixture", producerVersion: "fixture",
    inputHashes: {}, dependencies: [], outputs: [output], workUnits: [],
    gate: {id: "p00-gate-v1", version: "fixture", status: "PASS", validationHash: `sha256:${"1".repeat(64)}`}, completedAt: new Date().toISOString(),
  };
  fs.mkdirSync(receiptDirectory, {recursive: true});
  fs.writeFileSync(path.join(receiptDirectory, "P00.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  const imageProfile = path.join(root, "build/config/generated_image_profile.json");
  fs.mkdirSync(path.dirname(imageProfile), {recursive: true});
  fs.writeFileSync(imageProfile, JSON.stringify({routes: {"codex-in-house": {models: ["gpt-image-2"]}}}));
  const context = {
    root, episode, runId, stageRunId: "stage-p12-fixture", jobId: "job-w700b", paths: {receipts: receiptDirectory},
    services: {p12: {}},
  };
  return {root, context, runId, patternBinding: {path: patternPath, sha256: sha(fs.readFileSync(patternFile)), nicheId: patterns.nicheId}};
}

function metadataResponse(rows) {
  return {
    transportStatus: "complete", provider: "claude-local", model: "claude-opus-5-5", requestId: "w700b-request", responseId: "w700b-response", sessionId: "w700b-session",
    text: JSON.stringify({
      titleVariants: rows,
      description: "A measured description about Hoover Dam water and its engineering mystery.",
      tags: ["hoover dam", "lake mead"],
      hashtags: ["#hoover dam", "#lake mead"],
      thumbnailCopy: {"object-hero": "Hidden Dam", "contrast-versus": "River Holds", "text-led-curiosity": "Water Mystery"},
      locale: "en-GB",
    }),
  };
}

async function addThumbnailServices(context, {feedOk = true} = {}) {
  let generated = 0, refsCleaned = 0;
  const service = context.services.p12;
  service.generateThumbnailImage = async ({outputFile}) => {
    generated += 1;
    fs.mkdirSync(path.dirname(outputFile), {recursive: true});
    const png = fakeBackgroundPngs[(generated - 1) % fakeBackgroundPngs.length];
    fs.writeFileSync(outputFile, png);
    return {ok: true, provider: "codex-subscription", model: "gpt-image-2", threadId: `image-${generated}`, sha256: sha(png)};
  };
  service.competitorFeedRefs = async ({dir, patternsDoc, competitorSet}) => {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, "fixture.json"), "{}\n");
    assert.equal(patternsDoc.nicheId, patterns.nicheId);
    // Real competitorFeedRefs shape (W700c): {ok, refs: [{videoId, title, channel, path}], skipped, reason}.
    const refs = Array.from({length: 5}, (_, index) => ({videoId: `ref${index}`, title: `Competitor ${index}`, channel: "Rival", path: path.join(dir, `ref${index}.jpg`)}));
    return {ok: true, refs, skipped: [], reason: null};
  };
  service.cleanupFeedRefs = async dir => {
    refsCleaned += 1;
    fs.rmSync(dir, {recursive: true, force: true});
  };
  service.rankThumbnails = async args => {
    const {candidates, seed, niche, competitorRefs} = args;
    assert.ok(Array.isArray(competitorRefs) && competitorRefs.length === 5, "the ranker receives the refs array, not the competitorFeedRefs envelope");
    assert.ok(!Object.hasOwn(args, "judge"), "no judge override, so the ranker keeps its default Claude judge");
    assert.ok(candidates.every(row => path.isAbsolute(row.path) && fs.existsSync(row.path)), "candidate paths resolve to composed files");
    assert.ok(candidates.every(row => typeof row.channel === "string"), "candidates carry a channel label");
    assert.equal(seed, context.runId);
    assert.equal(niche, patterns.nicheId);
    assert.equal(candidates.length, 6);
    assert.ok(candidates.every(row => row.title === "Hoover Dam reveals the water mystery"));
    if (!feedOk) return {ok: false, reason: "competitor feed references unavailable"};
    return {
      ok: true,
      ranking: candidates.map(row => ({candidateId: row.candidateId, concept: row.concept, score: row.candidate === 2 ? 90 : 70,
        clickShare: row.candidate === 2 ? .7 : .3, ranks: [row.candidate], external: "none", finalScore: (row.concept === "text-led-curiosity" ? 99 : row.concept === "object-hero" ? 95 : 91) + (row.candidate === 2 ? 0 : -10)}))
        .sort((a, b) => b.finalScore - a.finalScore),
      evidence: {trialCount: 20},
    };
  };
  return {get generated() { return generated; }, get refsCleaned() { return refsCleaned; }};
}

test("W700b ranked packaging and feed-tested thumbnails", async () => {
  const scoreInput = {titles: [{text: "Hoover Dam water mystery", patternId: patterns.patterns[0].id, formulaId: patterns.patterns[0].titleFormula.id}],
    patternsDoc: patterns, brief, thumbnailCopy: {hero: "Hidden Dam"}};
  const baseline = scoreTitleCandidates(scoreInput)[0];
  const withExternal = scoreTitleCandidates({...scoreInput, externalScores: {[baseline.text]: {source: "vidIQ", score: 100, fetchedAt: "2026-10-20T00:00:00Z"}}})[0];
  assert.equal(withExternal.external.source, "vidIQ");
  assert.ok(Math.abs(withExternal.finalScore - (.8 * baseline.score + 20)) < 1e-6, "external signals blend at 20 percent");
  const noKeyword = scoreTitleCandidates({...scoreInput, titles: [{...scoreInput.titles[0], text: "Engineering project mystery"}]})[0];
  assert.equal(noKeyword.components.keywordDemand, 0, "titles without a measured keyword receive no demand points");

  const fixture = fixtureRoot();
  try {
    let promptPayload;
    const rows = titleRows();
    const draft = await draftP12YouTubeMetadata({context: fixture.context, routeClients: {opusClient: {complete: async request => {
      assert.match(request.systemText, /exactly 12 titleVariants/);
      promptPayload = JSON.parse(request.userText);
      return metadataResponse(rows);
    }}}, patterns: {...patterns, binding: fixture.patternBinding}, patternBinding: fixture.patternBinding,
    scriptPackage: {scriptText: "Hoover Dam hidden river holds water, a mystery in engineering."}, renderedChapters: [{id: "opening", title: "Water mystery"}], locale: "en-GB"});
    assert.equal(promptPayload.packageBrief.promise, brief.promise);
    assert.ok(promptPayload.measuredKeywords.every(row => typeof row.monthlySearches === "number" && typeof row.competitionScore === "number"));
    assert.equal(promptPayload.patterns[0].sourceVideos[0].titleCharacters, promptPayload.patterns[0].sourceVideos[0].title.length);
    assert.equal(draft.titleScores.length, 12);
    assert.equal(draft.titleVariants.length, 5);
    assert.equal(draft.titleSelection.rule, "finalScore desc, <=2 per pattern");
    assert.deepEqual(draft.titleSelection.kept, draft.titleVariants.map(row => row.text));
    assert.ok(draft.titleVariants.every((row, _, all) => all.filter(candidate => candidate.patternId === row.patternId).length <= 2));
    const validTop = scoreTitleCandidates({titles: rows.slice(0, 10), patternsDoc: patterns, brief, thumbnailCopy: {"object-hero": "Hidden Dam", "contrast-versus": "River Holds", "text-led-curiosity": "Water Mystery"}})[0];
    assert.equal(draft.titleVariants[0].text, validTop.text, "the highest-scoring valid candidate becomes the first variant");

    const feedServices = await addThumbnailServices(fixture.context);
    const thumbnailMetadata = {...draft, titleVariants: [{text: "Hoover Dam reveals the water mystery"}], thumbnailCopy: {"object-hero": "Hidden Dam", "contrast-versus": "River Holds", "text-led-curiosity": "Water Mystery"}};
    const manifest = await produceP12Thumbnails({context: fixture.context, patterns, patternBinding: fixture.patternBinding, metadataDraft: thumbnailMetadata, selectedAssets: {assets: []}});
    assert.equal(feedServices.generated, 6, "six candidate backgrounds are generated and composed");
    assert.equal(feedServices.refsCleaned, 1);
    assert.equal(fs.existsSync(path.join(fixture.root, "build/runtime/pipeline", episode, "runs", fixture.runId, "delivery/feed_refs")), false);
    assert.equal(manifest.variants.length, 3);
    assert.equal(manifest.selectedVariantId, "C-text-led-curiosity", "the feed ranker chooses the top-ranked concept");
    assert.equal(manifest.variants[0].variantId, manifest.selectedVariantId);
    assert.ok(manifest.variants.every(row => row.candidate === 2), "the best-scoring composed candidate is kept per concept");
    const thumbnailPackage = buildP12ThumbnailPackage({episode, runId: fixture.runId, stageRunId: fixture.context.stageRunId, finalSha256: sha("final"), thumbnailManifest: manifest, patternBinding: fixture.patternBinding});
    assert.deepEqual(thumbnailPackage.feedTest, manifest.feedTest);
  } finally { removeTempDirSafe(fixture.root); }
});

test("W700b fail-closed brief and title count", async () => {
  const missing = fixtureRoot({withBrief: false});
  try {
    await assert.rejects(draftP12YouTubeMetadata({context: missing.context, patterns: {...patterns, binding: missing.patternBinding}, patternBinding: missing.patternBinding,
      scriptPackage: {scriptText: "Hoover Dam water"}, renderedChapters: [], locale: "en-GB"}), error => error.code === "QA_BLOCK" && error.message === "P12 package brief missing");
  } finally { removeTempDirSafe(missing.root); }

  const fixture = fixtureRoot();
  try {
    const response = metadataResponse(titleRows({validCount: 9}));
    await assert.rejects(draftP12YouTubeMetadata({context: fixture.context, routeClients: {opusClient: {complete: async () => response}},
      patterns: {...patterns, binding: fixture.patternBinding}, patternBinding: fixture.patternBinding, scriptPackage: {scriptText: "Hoover Dam water mystery"}, renderedChapters: [], locale: "en-GB"}),
    error => error.code === "QA_BLOCK" && /fewer than 10 valid title variants/.test(error.message));
  } finally { removeTempDirSafe(fixture.root); }
});

test("W700b feed-unavailable selects first passing concept candidate", async () => {
  const fixture = fixtureRoot();
  try {
    const feedServices = await addThumbnailServices(fixture.context, {feedOk: false});
    const metadataDraft = {packageBriefSha256: brief.sha256, packageBrief: brief,
      titleVariants: [{text: "Hoover Dam reveals the water mystery"}], thumbnailCopy: {"object-hero": "Hidden Dam", "contrast-versus": "River Holds", "text-led-curiosity": "Water Mystery"}};
    const manifest = await produceP12Thumbnails({context: fixture.context, patterns, patternBinding: fixture.patternBinding, metadataDraft, selectedAssets: {assets: []}});
    assert.equal(feedServices.generated, 6);
    assert.equal(feedServices.refsCleaned, 1);
    assert.equal(manifest.selectedVariantId, "A-object-hero");
    assert.deepEqual(manifest.variants.map(row => row.candidate), [1, 1, 1]);
    assert.equal(manifest.feedTest.ok, false);
    assert.match(manifest.feedTest.reason, /delivery\/feed_refs/);
    assert.match(manifest.feedTest.reason, /competitor feed references unavailable/);
    assert.equal(fs.existsSync(path.join(fixture.root, "build/runtime/pipeline", episode, "runs", fixture.runId, "delivery/feed_refs")), false);
  } finally { removeTempDirSafe(fixture.root); }
});
