import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {adaptRetainedS05} from "./lib/narration_alignment.mjs";
import {producePDeliveryPackage} from "./lib/p_delivery_packaging.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const sourceWords = [
  ["The", 0, 0.25], ["river", 0.28, 0.63], ["turns", 0.66, 0.96], ["here.", 1, 1.32],
  ["This", 1.75, 2.02], ["old", 2.05, 2.3], ["gate", 2.33, 2.65], ["still", 2.68, 2.98], ["holds.", 3.01, 3.4],
];
const fixtureEpisode = () => assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const alignmentFor = episode => {
  const audioSha256 = "a".repeat(64), durationMs = Math.max(...sourceWords.map(([, , end]) => Math.round(end * 1000)));
  const transcript = {audioSha256, audioDurationMs: durationMs, words: sourceWords.map(([word, start, end]) => ({text: word, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000), confidence: 0.99}))};
  return adaptRetainedS05({transcript, audio: {sha256: audioSha256, durationMs, sampleRateHz: 48000}, chapters: [], episodeId: episode, engineCommit: "b".repeat(40)});
};
const chapters = [
  {id: "chapter-one", title: "The opening", durationSec: 6},
  {id: "chapter-two", title: "The reveal", durationSec: 6},
  {id: "chapter-three", title: "How it works", durationSec: 24},
  {id: "chapter-four", title: "The outcome", durationSec: 24},
];
const makeFixture = ({manifest = chapters.map(({id}) => ({id})), rendered = chapters, inputOverrides = {}, writer} = {}) => {
  const root = makeTestTempDir("p12-delivery-boundary-"), episode = fixtureEpisode(), runId = `run-v1-${"b".repeat(64)}`;
  const context = {root, stageId: "P12", episode, runId, stageRunId: "stage-fixture"};
  const assembly = {episodeId: episode, runId, assemblyRunId: "assembly-fixture", finalHash: "a".repeat(64)};
  const review = {verdict: "PASS", reviewId: "review-fixture"};
  const input = {
    episodeId: episode, runId, finalSha256: assembly.finalHash, alignment: alignmentFor(episode), scriptText: "The river turns here. This old gate still holds.",
    chapterManifest: {chapters: manifest}, renderedChapters: rendered, finalDurationSec: 60,
    metadataDraft: {}, thumbnailManifest: {}, patterns: {}, profile: {}, clipUseRecords: [], musicManifest: {cues: []},
    sfxManifest: {cues: []}, mixAttestation: {files: []}, manifestBindings: [], ...inputOverrides,
  };
  let writerCalls = 0;
  const services = {collectDeliveryPackageInputs: () => input};
  const produce = (overrides = {}) => {
    const combined = {...services, ...overrides};
    const selectedWriter = Object.hasOwn(overrides, "writeDeliveryPackageArtifacts") ? overrides.writeDeliveryPackageArtifacts : writer || (args => {throw Object.assign(new Error("writer spy stop"), {code: "WRITER_SPY_STOP"});});
    combined.writeDeliveryPackageArtifacts = typeof selectedWriter === "function" ? args => {writerCalls += 1; return selectedWriter(args);} : selectedWriter;
    return producePDeliveryPackage({context, assembly, chapterAudit: {episodeId: episode, runId}, chapterReview: review, independentReview: review,
      audioEvidence: {status: "PASS", measured: true, finalSha256: assembly.finalHash}, services: combined});
  };
  return {root, context, assembly, input, services, produce, writerCalls: () => writerCalls};
};
const withFixture = async (options, fn) => {const base = makeFixture(options);try{return await fn(base);}finally{fs.rmSync(base.root, {recursive: true, force: true});}};

test("P12 grouped YouTube chapters preserve every rendered source exactly once", async () => withFixture({}, async base => {
  let observed;
  await assert.rejects(() => base.produce({writeDeliveryPackageArtifacts: args => {observed = args; throw Object.assign(new Error("spy stop"), {code: "WRITER_SPY_STOP"});}}), error => error.code === "WRITER_SPY_STOP");
  assert.equal(base.writerCalls(), 1);
  assert.deepEqual(observed.chapters.chapters.map(row => row.startSec), [0, 12, 36]);
  assert.deepEqual(observed.chapters.chapters.flatMap(row => row.sourceChapterIds), chapters.map(row => row.id));
  assert.deepEqual(observed.chapters.chapters.map(row => row.sourceChapterIds), [["chapter-one", "chapter-two"], ["chapter-three"], ["chapter-four"]]);
}));

test("P12 rejects missing duplicate reordered or foreign rendered chapter ids before package writing", async () => {
  const invalid = [
    {label: "missing", rendered: chapters.slice(0, 3)},
    {label: "duplicate", rendered: [chapters[0], chapters[0], chapters[2], chapters[3]]},
    {label: "reordered", rendered: [chapters[1], chapters[0], chapters[2], chapters[3]]},
    {label: "foreign", rendered: [chapters[0], chapters[1], {...chapters[2], id: "foreign"}, chapters[3]]},
  ];
  for (const row of invalid) await withFixture({rendered: row.rendered}, async base => {
    await assert.rejects(() => base.produce(), error => error.code === "QA_BLOCK", row.label);
    assert.equal(base.writerCalls(), 0, `${row.label} source ids stop before the package writer`);
    assert.equal(fs.existsSync(`${base.context.root}/build/runtime/pipeline/${base.context.episode}/runs/${base.context.runId}/delivery/package.json`), false);
  });
  await withFixture({manifest: [{id: "chapter-one"}, {id: "chapter-one"}, {id: "chapter-three"}, {id: "chapter-four"}]}, async base => {
    await assert.rejects(() => base.produce(), error => error.code === "QA_BLOCK");
    assert.equal(base.writerCalls(), 0, "duplicate manifest ids stop before the package writer");
  });
});

test("P12 end-screen planning receives normalized chapter rows", async () => withFixture({}, async base => {
  let observed;
  await assert.rejects(() => base.produce({writeDeliveryPackageArtifacts: args => {observed = args; throw Object.assign(new Error("spy stop"), {code: "WRITER_SPY_STOP"});}}), error => error.code === "WRITER_SPY_STOP");
  assert(Array.isArray(observed.chapters.chapters));
  assert.equal(observed.endScreen.window.startSec, 40);
  assert.equal(observed.endScreen.window.endSec, 60);
  assert.deepEqual(observed.endScreen.cardsPlan.recommended, [{atSec: 27, anchorChapter: "How it works", targetType: "video-or-playlist", destinationId: null}]);
}));

test("P12 retains caption rights and package supplier failures", async () => {
  await withFixture({}, async base => {
    await assert.rejects(() => base.produce({collectDeliveryPackageInputs: undefined}), error => error.code === "MISSING_FIELD");
    await assert.rejects(() => producePDeliveryPackage({context: base.context, assembly: base.assembly, chapterAudit: {episodeId: base.context.episode, runId: base.context.runId},
      chapterReview: {verdict: "PASS"}, independentReview: {verdict: "PASS"}, audioEvidence: {status: "PASS", measured: false, finalSha256: base.assembly.finalHash}, services: base.services}), error => error.code === "MISSING_FIELD");
    await assert.rejects(() => base.produce({writeDeliveryPackageArtifacts: undefined}), error => error.code === "MISSING_FIELD");
  });
  await withFixture({inputOverrides: {alignment: {}}}, async base => {
    await assert.rejects(() => base.produce(), /NarrationAlignmentV1/);
    assert.equal(base.writerCalls(), 0, "caption validation remains fail-closed");
  });
  await withFixture({inputOverrides: {clipUseRecords: [{id: "unresolved-rights"}]}}, async base => {
    await assert.rejects(() => base.produce(), error => error.code === "RIGHTS_REJECT" && /unresolved-rights/.test(error.message));
    assert.equal(base.writerCalls(), 0, "rights validation remains fail-closed");
  });
});

test("P12 accepts recorded rights and rejects unresolved rights before package writing", async () => {
  await withFixture({}, async base => {
    let observed;
    await assert.rejects(() => base.produce({
      writeDeliveryPackageArtifacts: args => {
        observed = args.rightsPacket;
        throw Object.assign(new Error("rights writer spy stop"), {code: "WRITER_SPY_STOP"});
      },
    }), error => error.code === "WRITER_SPY_STOP");
    assert.equal(base.writerCalls(), 1);
    assert.equal(observed.status, "evidence-recorded");
    assert.equal(observed.publishable, true);
    assert.deepEqual(observed.assets, []);
    assert.deepEqual(observed.unresolvedAssetIds, []);
  });
  await withFixture({
    inputOverrides: {clipUseRecords: [{id: "unresolved-rights"}]},
  }, async base => {
    await assert.rejects(() => base.produce(), error =>
      error.code === "RIGHTS_REJECT" && /unresolved-rights/.test(error.message));
    assert.equal(base.writerCalls(), 0);
    assert.equal(fs.existsSync(
      `${base.context.root}/build/runtime/pipeline/${base.context.episode}/runs/${base.context.runId}/delivery/package.json`
    ), false);
  });
});
