#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { collectEpisodeHeroFrames } from "./package_thumbnails.mjs";
import { adaptRetainedS05 } from "./lib/narration_alignment.mjs";
import {
  buildCaptionPackage,
  buildDeliveryRightsPacket,
  buildEndScreenPlan,
  buildYouTubeChapters,
  buildYouTubeMetadata,
  formatDeliveryRightsMarkdown,
  packagingPatternsRelativePath,
  validatePackagingPatterns,
  validatePatternBoundTitles,
  validatePatternBoundThumbnailConcepts,
} from "./lib/youtube_packaging.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const sourceWords = [
  ["The", 0, 0.25], ["river", 0.28, 0.63], ["turns", 0.66, 0.96], ["here.", 1, 1.32],
  ["This", 1.75, 2.02], ["old", 2.05, 2.3], ["gate", 2.33, 2.65], ["still", 2.68, 2.98], ["holds.", 3.01, 3.4],
].map(([word, start, end]) => ({ word, start, end }));
const episode = "episode-fixture";
const alignmentFor = words => {
  const audioSha256 = "a".repeat(64);
  const durationMs = Math.max(1, ...words.map(word => Math.round(word.end * 1000)));
  const transcript = {audioSha256, audioDurationMs: durationMs, words: words.map(word => ({text: word.word, startMs: Math.round(word.start * 1000), endMs: Math.round(word.end * 1000), confidence: 0.99}))};
  return adaptRetainedS05({transcript, audio: {sha256: audioSha256, durationMs, sampleRateHz: 48000}, chapters: [], episodeId: "EP742", engineCommit: "b".repeat(40)});
};
const captionPackage = buildCaptionPackage({
  alignment: alignmentFor(sourceWords),
  scriptText: "The river turns here. This old gate still holds.",
});
assert.match(captionPackage.srt, /^1\r?\n00:00:00,000 --> /);
assert.match(captionPackage.vtt, /^WEBVTT\n\n00:00:00\.000 --> /);
assert.equal(captionPackage.accuracy.status, "PASS");
assert.equal(captionPackage.accuracy.score, 1);
assert.ok(captionPackage.cues.every(row => row.text.split("\n").length <= 2));
assert.ok(captionPackage.cues.every(row => row.text.split("\n").every(line => Array.from(line).length <= 42)));
assert.ok(captionPackage.cues.every(row => row.charactersPerSecond <= 20));
assert.throws(() => buildCaptionPackage({ alignment: alignmentFor([{word: "fast", start: 0, end: 0.1}]), scriptText: "fast" }), /characters per second/);
// Real retained S05 transcripts contain short overlaps (EP001: one of 224 ms); W358A clamps them, reversals still fail.
const clamped = alignmentFor([{word: "one", start: 0, end: 1}, {word: "two", start: 0.9, end: 2}]);
assert.deepEqual(clamped.words.map(word => [word.startMs, word.endMs]), [[0, 900], [900, 2000]]);
assert.throws(() => alignmentFor([{word: "one", start: 1, end: 2}, {word: "two", start: 0.5, end: 3}]), /reverses/);
assert.throws(() => buildCaptionPackage({ alignment: alignmentFor([{word: "other", start: 0, end: 1}]), scriptText: "expected" }), /accuracy/);
assert.throws(() => buildCaptionPackage({ segments: [{words: sourceWords}], scriptText: "The river turns here." }), /NarrationAlignmentV1/);

const chapters = buildYouTubeChapters({ renderedChapters: [
  { id: "opening", title: "The opening", durationSec: 6 },
  { id: "reveal", title: "The reveal", durationSec: 7 },
  { id: "mechanism", title: "How the gate works", durationSec: 12 },
  { id: "outro", title: "Outro", durationSec: 4 },
] });
assert.equal(chapters.chapters[0].timestamp, "0:00");
assert.equal(chapters.chapters[0].title, "The opening");
assert.ok(chapters.chapters.every((row, index) => !index || row.startSec - chapters.chapters[index - 1].startSec >= 10));
assert.equal(chapters.totalDurationSec, 29);
assert.throws(() => buildYouTubeChapters({ renderedChapters: [{ id: "short", title: "Short", durationSec: 9 }] }), /too short/);

const screen = buildEndScreenPlan({ episode, finalSha256: "a".repeat(64), durationSec: 240, chapters: chapters.chapters });
assert.equal(screen.window.startSec, 220);
assert.equal(screen.window.endSec - screen.window.startSec, 20);
assert.ok(screen.reservedSlots.every(row => row.x >= 0 && row.y >= 0 && row.x + row.width <= 1 && row.y + row.height <= 1));
assert.ok(screen.cardsPlan.recommended.every(row => row.destinationId === null && row.destinationBindingRequired !== false));

const packagingPatterns = {
  schemaVersion: 1, nicheId: "engineering-megaprojects", measuredAt: "2026-09-24",
  researchEvidence:{sourceFiles:["competitors.md","packaging.md","visual_measurements.json"].map(name=>({path:`research/channels/engineering-megaprojects/${name}`,sha256:"a".repeat(64)}))},
  keywordResearch: { measuredAt: "2026-09-24", source: "measured channel keyword export", keywords: ["river", "engineering", "gate"].map(keyword=>({keyword,source:"vidIQ search export",monthlySearches:1000,measuredAt:"2026-09-24"})) },
  patterns: ["object-hero", "contrast-versus", "text-led-curiosity"].map((composition, index) => ({
    id: `pattern-${index + 1}`,
    sourceVideos: [{ videoId: `winner-${index + 1}`, title: `Winner ${index + 1}`, url: `https://youtube.com/watch?v=winner-${index + 1}`, channel: "Measured channel", views: 200000, outlierScore: 20, baselineType: "channel-average", metricSource: "fixture outlier viewRatio", evidenceFile: "research/channels/fixture-niche/competitors.md", measuredAt: "2026-09-24" }],
    thumbnailAnatomy: { composition, subjectFraming: "single focal subject", subjectScale: "large", textWordCountMax: 4, textPlacement: "left", colourContrast: "warm over dark", focalObject: "river gate", emotionStakesCue: "risk", backgroundTreatment: "real location" },
    titleFormula: { id: `formula-${index + 1}`, structure: "How [place] changed [system]", maxCharacters: 60, powerWords: ["changed"], curiosityGap: "unexpected outcome", numberUsage: "only when sourced" },
  })),
};
validatePackagingPatterns(packagingPatterns, { nicheId: "engineering-megaprojects" });
const patternExample=JSON.parse(fs.readFileSync(new URL("../../research/channels/engineering-megaprojects/packaging_patterns.example.json",import.meta.url),"utf8"));
assert.equal(packagingPatternsRelativePath({niche_id:"engineering-megaprojects"}),"research/channels/engineering-megaprojects/packaging_patterns.json");
assert.equal(validatePackagingPatterns(patternExample,{nicheId:"engineering-megaprojects"}).patterns.length,3);
assert.deepEqual(patternExample.keywordResearch.keywords.find(row=>row.keyword==="hoover dam history"),{keyword:"hoover dam history",monthlySearches:12110,competitionScore:15.7,overallScore:70.3,growthPct:164.1,source:"research/channels/engineering-megaprojects/keywords.md",measuredAt:"2026-09-24"});
const titleVariants = ["How One River Gate Changed Everything", "Why the Old Gate Still Holds", "The River Turn That Changed the Town", "Engineering the Last Working Gate", "What the River Gate Reveals"].map((text, index) => ({ text, patternId: `pattern-${(index % 3) + 1}`, formulaId: `formula-${(index % 3) + 1}`, sourceVideoIds: [`winner-${(index % 3) + 1}`] }));
assert.equal(validatePatternBoundTitles(titleVariants, packagingPatterns).length, 5);
assert.throws(() => validatePatternBoundTitles(titleVariants.map((row, index) => index ? row : { ...row, sourceVideoIds: ["invented-source"] }), packagingPatterns), /source videos/);
const thumbnailVariants = packagingPatterns.patterns.map((pattern, index) => ({ variantId: `v${index + 1}`, concept: pattern.thumbnailAnatomy.composition, path: `${index + 1}.jpg`, sha256: String(index + 1), patternId: pattern.id, sourceVideoIds: [pattern.sourceVideos[0].videoId], patternAnatomy: pattern.thumbnailAnatomy }));
const conceptRows=packagingPatterns.patterns.map((pattern,index)=>({concept:pattern.thumbnailAnatomy.composition,patternId:pattern.id,sourceVideoIds:[pattern.sourceVideos[0].videoId],heroAsset:`hero-${index}.png`,thumbnailCopy:"River gate"}));
assert.equal(validatePatternBoundThumbnailConcepts(conceptRows,packagingPatterns).length,3);
assert.throws(()=>validatePackagingPatterns({...packagingPatterns,researchEvidence:{sourceFiles:[]}}),/hash-bound competitor/,
  "W545 packaging refuses patterns without current measured research bindings");
assert.throws(()=>validatePatternBoundThumbnailConcepts(conceptRows.slice(0,2),packagingPatterns),/three distinct/,
  "W545 thumbnail package refuses fewer than three measured variants");
assert.throws(()=>validatePatternBoundThumbnailConcepts([...conceptRows,conceptRows[0]],packagingPatterns),/three distinct/,
  "W545 thumbnail package refuses more than three variants");
assert.throws(()=>validatePatternBoundThumbnailConcepts(conceptRows.map((row,index)=>index?row:{...row,concept:"text-led-curiosity-unproven"}),packagingPatterns),/proven anatomy/);
const metadata = buildYouTubeMetadata({
  episode,
  draft: { titleVariants, packagingPatterns, description: "A supported, factual description about the river and its engineered gate.", tags: ["river", "engineering"], hashtags: ["#river", "#engineering"], locale: "en-GB" },
  chapters,
  thumbnailManifest: { packagingPatterns: { path: "research/channels/engineering-megaprojects/packaging_patterns.json", sha256: "b".repeat(64), nicheId: packagingPatterns.nicheId }, thumbnails: thumbnailVariants },
  audioCredits: [{title:"River ambience",attribution:"Sound by Jane Doe",url:"https://example.org/river-audio",license:"CC BY 4.0"}],
  dataCredits: [{title:"River gauge data",attribution:"USGS",url:"https://example.org/river-data",license:"Public domain"}],
  compliance: {policy:{audience:{madeForKids:false}},synthetic:{containsSyntheticMedia:false,descriptionLines:["Narration is an AI-generated voice reading our original script."]}},
});
assert.equal(metadata.locale, "en-GB");
assert.deepEqual(metadata.hashtags, ["#river", "#engineering"]);
assert.equal(metadata.captionDelivery.burnedInCaptions, false);
assert.equal(metadata.captionDelivery.keyTermEmphasis, "technical-lower-third");
assert.equal(metadata.titleVariants[0].patternId, "pattern-1");
assert.equal(metadata.packagingPatterns.nicheId, "engineering-megaprojects");
assert.match(metadata.description,/Audio: River ambience; Sound by Jane Doe; https:\/\/example\.org\/river-audio; License: CC BY 4\.0/);
assert.match(metadata.description,/Data: River gauge data; USGS; https:\/\/example\.org\/river-data; License: Public domain/);
assert.ok(metadata.description.indexOf("Audio: River ambience")<metadata.description.indexOf("Data: River gauge data"));

const rights = buildDeliveryRightsPacket({ episode, finalSha256: "a".repeat(64), musicManifest: { cues: [{ id: "music", provider: "mock", model: "gpt-audio", requestId: "request-1" }] } });
assert.equal(rights.status, "evidence-recorded");
assert.equal(rights.publishable, true);
assert.match(formatDeliveryRightsMarkdown(rights), /rights and attribution packet/i);
const unresolvedRights = buildDeliveryRightsPacket({ episode, finalSha256: "a".repeat(64), sfxManifest: { cues: [{ name: "unknown cue" }] } });
assert.equal(unresolvedRights.status, "human-review-required");
assert.equal(unresolvedRights.publishable, false);
const unmatchedMixAsset = buildDeliveryRightsPacket({ episode, finalSha256: "a".repeat(64), mixAttestation: { files: [{ path: "assets/audio/unmatched.wav", sha256: "c".repeat(64) }] } });
assert.equal(unmatchedMixAsset.assets[0].class, "unmatched-mix-asset");
assert.equal(unmatchedMixAsset.publishable, false);

const tempRoot = makeTestTempDir("youtube-hero-");
try {
  const heroFile = path.join(tempRoot, "videos", episode, "hero.png");
  fs.mkdirSync(path.dirname(heroFile), { recursive: true });
  fs.writeFileSync(heroFile, "locked episode hero still");
  const heroFrames = collectEpisodeHeroFrames({
    root: tempRoot,
    episode,
    storyboard: { episode, beats: [
      { id: "hero-beat", heroMoment: { type: "evidence-reveal" }, media: { file: `videos/${episode}/hero.png` } },
      { id: "non-hero", heroMoment: false, media: { file: `videos/${episode}/hero.png` } },
    ] },
  });
  assert.equal(heroFrames.length, 1);
  assert.equal(heroFrames[0].beatId, "hero-beat");
  assert.equal(heroFrames[0].sha256.length, 64);
  assert.throws(() => collectEpisodeHeroFrames({ root: tempRoot, episode, storyboard: { episode: "different", beats: [] } }), /current locked storyboard/);
} finally {
  removeTempDirSafe(tempRoot);
}

console.log("test_youtube_packaging: PASS");
