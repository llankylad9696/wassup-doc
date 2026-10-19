#!/usr/bin/env node
import assert from "node:assert/strict";
import {searchNara, searchUsgs} from "./lib/providers/archival_sources.mjs";
import {normalizeLicense} from "./lib/review.mjs";
import {P12_LICENSE_BASIS} from "./lib/p12_delivery_supplier.mjs";
import {SUPPORTED_LICENSES} from "./lib/rights_licenses.mjs";
import {createClipUseDecision} from "./lib/clip_use_decision.mjs";
import {fitSourcesCreditsToDescription} from "./lib/clip_credits.mjs";
import {buildYouTubeMetadata} from "./lib/youtube_packaging.mjs";

const naraSearch = async status => searchNara("NARA rights fixture", {
  limit: 1,
  env: {NARA_API_KEY: "fixture-key"},
  requestJson: async () => ({body: {hits: {total: {value: 1}, hits: [{_source: {record: {
    naId: `nara-${status.toLowerCase().replace(/\W+/g, "-")}`,
    title: "Archival photograph",
    creatingOrganizationName: "National Archives",
    useRestriction: {status},
    digitalObjects: [{objectUrl: "https://example.test/archive.jpg", objectType: "JPG"}],
  }}}]}}}),
});

const unrestricted = await naraSearch("Unrestricted");
assert.equal(unrestricted.candidates.length, 1);
assert.equal(unrestricted.candidates[0].license, "no-known-restrictions");
assert.equal(unrestricted.candidates[0].rights.status, "KNOWN");
assert.equal(unrestricted.candidates[0].rights.evidenceUri, unrestricted.candidates[0].recordUrl);
assert.equal(unrestricted.candidates[0].rights.statement, "NARA use restriction: Unrestricted (Unrestricted)");
assert.match(unrestricted.candidates[0].attribution, /National Archives/);
assert.match(unrestricted.candidates[0].attribution, /not endorsed or certified by NARA/);
assert.equal((await naraSearch("Restricted - Possibly")).candidates.length, 0);

const usgsMissing = await searchUsgs("USGS rights fixture", {limit: 1, requestJson: async () => ({items: [{
  id: "usgs-missing-rights",
  title: "River photograph",
  webLink: "https://www.sciencebase.gov/catalog/item/usgs-missing-rights",
  files: [{url: "https://example.test/river.jpg"}],
}]})});
assert.equal(usgsMissing.candidates[0].rightsStatus, "review-required");
assert.equal(usgsMissing.candidates[0].rights.statement, "USGS item has no rights field");

assert.equal(normalizeLicense("CC BY-NC-SA 4.0"), "review-required");
assert.equal(normalizeLicense("Attribution-NoDerivs"), "review-required");

for (const license of [...SUPPORTED_LICENSES, "owned", "generated-user-authorized"]) assert.ok(P12_LICENSE_BASIS[license], `P12 basis exists for ${license}`);
assert.equal(P12_LICENSE_BASIS["pexels-license"], "licensed");
assert.equal(P12_LICENSE_BASIS["pixabay-content-license"], "licensed");
assert.equal(P12_LICENSE_BASIS["unsplash-license"], "licensed");
assert.equal(P12_LICENSE_BASIS.owned, "licensed");
assert.equal(P12_LICENSE_BASIS["generated-user-authorized"], "creator-permission");

const packagingPatterns = {
  schemaVersion: 1,
  nicheId: "fixture-niche",
  measuredAt: "2026-10-19",
  researchEvidence: {sourceFiles: ["competitors.md", "packaging.md", "visual_measurements.json"].map(name => ({path: `research/channels/fixture-niche/${name}`, sha256: "a".repeat(64)}))},
  keywordResearch: {measuredAt: "2026-10-19", source: "measured channel keyword export", keywords: ["river", "engineering", "gate"].map(keyword => ({keyword, source: "fixture keyword export", monthlySearches: 1000, measuredAt: "2026-10-19"}))},
  patterns: ["object-hero", "contrast-versus", "text-led-curiosity"].map((composition, index) => ({
    id: `pattern-${index + 1}`,
    sourceVideos: [{videoId: `winner-${index + 1}`, title: `Winner ${index + 1}`, url: `https://youtube.com/watch?v=winner-${index + 1}`, channel: "Measured channel", views: 200000, outlierScore: 20, baselineType: "channel-average", metricSource: "fixture outlier viewRatio", evidenceFile: "research/channels/fixture-niche/competitors.md", measuredAt: "2026-10-19"}],
    thumbnailAnatomy: {composition, subjectFraming: "single focal subject", subjectScale: "large", textWordCountMax: 4, textPlacement: "left", colourContrast: "warm over dark", focalObject: "river gate", emotionStakesCue: "risk", backgroundTreatment: "real location"},
    titleFormula: {id: `formula-${index + 1}`, structure: "How [place] changed [system]", maxCharacters: 60, powerWords: ["changed"], curiosityGap: "unexpected outcome", numberUsage: "only when sourced"},
  })),
};
const titleVariants = ["How One River Gate Changed Everything", "Why the Old Gate Still Holds", "The River Turn That Changed the Town", "Engineering the Last Working Gate", "What the River Gate Reveals"].map((text, index) => ({text, patternId: `pattern-${(index % 3) + 1}`, formulaId: `formula-${(index % 3) + 1}`, sourceVideoIds: [`winner-${(index % 3) + 1}`]}));
const thumbnails = packagingPatterns.patterns.map((pattern, index) => ({variantId: `variant-${index + 1}`, concept: pattern.thumbnailAnatomy.composition, path: `thumbnail-${index + 1}.jpg`, sha256: String(index + 1).repeat(64), patternId: pattern.id, sourceVideoIds: [pattern.sourceVideos[0].videoId], patternAnatomy: pattern.thumbnailAnatomy}));
const metadataInputs = description => ({
  episode: "episode-fixture",
  finalSha256: "b".repeat(64),
  draft: {titleVariants, packagingPatterns, description, tags: ["river", "engineering"], hashtags: ["#river", "#engineering"], locale: "en-GB"},
  chapters: {chapters: [{timestamp: "0:00", title: "Opening"}]},
  thumbnailManifest: {packagingPatterns: {path: "research/channels/fixture-niche/packaging_patterns.json", sha256: "c".repeat(64), nicheId: packagingPatterns.nicheId}, thumbnails},
  compliance: {policy:{audience:{madeForKids:false}},synthetic:{containsSyntheticMedia:false,descriptionLines:["Narration is an AI-generated voice reading our original script."]}},
});

const ccByClip = createClipUseDecision({
  id: "cc-by-photo",
  sourceProvider: "archive",
  sourceUrl: "https://example.org/archive/photo",
  sourceTitle: "Archive photograph",
  sourceOwner: "archive-provider-id",
  sourceStartSec: 0,
  sourceEndSec: 20,
  sourceLengthSec: 30,
  usedStartSec: 1,
  usedEndSec: 4,
  rightsBasis: "open-license",
  rightsEvidence: "Creative Commons Attribution CC BY 4.0",
  creditText: "CREDIT: Photo: Jane Doe / CC BY 4.0",
  mediaType: "image",
});
ccByClip.credit.text = "Photo: Jane Doe / CC BY 4.0";
const metadata = buildYouTubeMetadata({
  ...metadataInputs("A factual description about the river gate and its engineering."),
  sourceRecords: [ccByClip],
  audioCredits: [{title: "River ambience", attribution: "Sound by Jane Doe", url: "https://example.org/river-audio", license: "CC BY 4.0"}],
  dataCredits: [{title: "River gauge data", attribution: "USGS", url: "https://example.org/river-data", license: "Public domain"}],
});
const sourcesSection = metadata.description.slice(metadata.description.indexOf("## Sources & credits"));
assert.match(sourcesSection, /Photo: Jane Doe \/ CC BY 4\.0/);
assert.match(sourcesSection, /Audio: River ambience; Sound by Jane Doe/);
assert.match(sourcesSection, /Data: River gauge data; USGS/);
assert.ok(sourcesSection.indexOf("Photo: Jane Doe") < sourcesSection.indexOf("Audio: River ambience"));
assert.ok(sourcesSection.indexOf("Audio: River ambience") < sourcesSection.indexOf("Data: River gauge data"));

const oversizedOptional = createClipUseDecision({
  id: "long-stock-credit",
  sourceProvider: "stock-library",
  sourceUrl: `https://example.org/${"source/".repeat(20)}`,
  sourceTitle: "Stock photograph",
  sourceOwner: "stock-provider",
  sourceStartSec: 0,
  sourceEndSec: 20,
  sourceLengthSec: 30,
  usedStartSec: 0,
  usedEndSec: 3,
  rightsBasis: "licensed",
  rightsEvidence: "Stock licence",
  creditText: "CREDIT: Agency credit",
  mediaType: "image",
});
const priorityFit = fitSourcesCreditsToDescription({
  prefix: "Short intro",
  records: [oversizedOptional],
  audioCredits: [{title: "Required audio", attribution: "Jane Doe", url: "https://example.org/audio", license: "CC BY 4.0"}],
  maxChars: 150,
});
assert.match(priorityFit.description, /Audio: Required audio/);
assert.match(priorityFit.pinnedComment, /Agency credit/);

const chapterSuffix = "\n\nChapters\n0:00 Opening";
const sourceHeaderLength = 2 + "## Sources & credits".length + 1;
const tightDescriptionLength = 5000 - chapterSuffix.length - sourceHeaderLength - 1;
const tightDescription = `river${"x".repeat(tightDescriptionLength - "river".length)}`;
assert.throws(() => buildYouTubeMetadata({
  ...metadataInputs(tightDescription),
  audioCredits: [{title: "Required audio", attribution: "Jane Doe", url: "https://example.org/audio", license: "CC BY 4.0"}],
}), /cannot fit an attribution-required source credit/);

console.log("test_w687_rights_credits: PASS");
