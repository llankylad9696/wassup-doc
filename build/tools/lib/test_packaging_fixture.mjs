import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fitSourcesCreditsToDescription, writeCreditsDocuments} from "./clip_credits.mjs";

const nicheId = "fixture-engineering";
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) ? value : typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const hashFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const bind = (root, relative) => ({path: relative, sha256: hashFile(path.join(root, relative))});

/** Writes a complete, synthetic S28 package into a disposable test root. */
export function writePackagingFixture({root, episode, finalSha256, durationSec = 60} = {}) {
  if (!root || !/^EP\d{3}$/u.test(String(episode || "")) || !/^[a-f0-9]{64}$/iu.test(String(finalSha256 || ""))) {
    throw new Error("packaging fixture needs a root, episode, and final hash");
  }
  const measuredAt = "2026-09-24";
  write(root, "build/intelligence/channel_profile.json", {schemaVersion: 1, niche_id: nicheId});
  const researchPaths = ["competitors.md", "thumbnail-measurements.md", "keyword-research.csv"].map(name => `research/channels/${nicheId}/${name}`);
  for (const relative of researchPaths) write(root, relative, `Measured fixture research: ${relative}\n`);
  const patternsPath = `research/channels/${nicheId}/packaging_patterns.json`;
  const patterns = {
    schemaVersion: 1,
    nicheId,
    measuredAt,
    researchEvidence: {sourceFiles: researchPaths.map(relative => ({path: relative, sha256: hashFile(path.join(root, relative))}))},
    keywordResearch: {measuredAt, source: "synthetic measured keyword export", keywords: ["engineering", "bridge"].map(keyword => ({keyword, source: "fixture search export", monthlySearches: 1000, measuredAt}))},
    patterns: ["object-hero", "contrast-versus", "text-led-curiosity"].map((composition, index) => ({
      id: `pattern-${index + 1}`,
      sourceVideos: [{videoId: `winner-${index + 1}`, title: `Measured bridge project ${index + 1}`, url: `https://youtube.com/watch?v=winner-${index + 1}`,
        channel: "Measured engineering channel", views: 200000, outlierScore: 20, baselineType: "channel-average", metricSource: "fixture view-ratio analysis",
        evidenceFile: researchPaths[0], measuredAt}],
      thumbnailAnatomy: {composition, subjectFraming: "single focal subject", subjectScale: "large", textWordCountMax: 4, textPlacement: "left",
        colourContrast: "warm over dark", focalObject: "bridge mechanism", emotionStakesCue: "risk", backgroundTreatment: "episode hero still"},
      titleFormula: {id: `formula-${index + 1}`, structure: "How [place] changed [system]", maxCharacters: 60, powerWords: ["changed"],
        curiosityGap: "unexpected engineering outcome", numberUsage: "only when sourced"},
    })),
  };
  write(root, patternsPath, patterns);
  const patternBinding = {...bind(root, patternsPath), nicheId};

  const hero = `videos/${episode}/thumbnails/hero.png`;
  write(root, hero, Buffer.from("synthetic locked episode hero frame"));
  const heroBinding = {file: hero, beatId: "turn", sha256: hashFile(path.join(root, hero))};
  const thumbnails = patterns.patterns.map((pattern, index) => {
    const image = `videos/${episode}/thumbnails/variant-${index + 1}.jpg`;
    write(root, image, Buffer.from(`synthetic thumbnail ${index + 1}`));
    return {
      variantId: `thumbnail-${index + 1}`, concept: pattern.thumbnailAnatomy.composition, path: image, sha256: hashFile(path.join(root, image)),
      width: 1280, height: 720, format: "jpeg", legibleAt168x94: true, patternId: pattern.id, sourceVideoIds: [`winner-${index + 1}`],
      patternAnatomy: {...pattern.thumbnailAnatomy}, patternRef: patternBinding, layout: ["A", "B", "C"][index], text: "Bridge at risk",
      keyWordContrast: 7, textWidthRatio: 0.45, subjectTextOverlap: false, textGraphicOverlap: false,
      source: hero, heroBeatId: "turn",
    };
  });
  const thumbnailPath = `videos/${episode}/thumbnails/package.json`;
  write(root, thumbnailPath, {schemaVersion: 3, episode, finalSha256, packagingPatterns: patternBinding, episodeHeroFrames: [heroBinding], thumbnails});

  const srtPath = `videos/${episode}/${episode}.srt`, vttPath = `videos/${episode}/${episode}.vtt`;
  write(root, srtPath, "1\n00:00:01,000 --> 00:00:03,000\nEngineering changed the bridge.\n");
  write(root, vttPath, "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nEngineering changed the bridge.\n");
  const chaptersPath = `videos/${episode}/chapters.json`;
  write(root, chaptersPath, {schemaVersion: 1, episode, finalSha256, totalDurationSec: durationSec, chapters: [
    {startSec: 0, timestamp: "0:00", title: "The bridge", durationSec: durationSec / 2},
    {startSec: durationSec / 2, timestamp: `0:${String(durationSec / 2).padStart(2, "0")}`, title: "The mechanism", durationSec: durationSec / 2},
  ]});
  const endScreenPath = `videos/${episode}/end_screen.json`;
  write(root, endScreenPath, {schemaVersion: 1, episode, finalSha256, durationSec, window: {startSec: durationSec - 20, endSec: durationSec, durationSec: 20},
    safeZoneVisualReviewRequired: true, reservedSlots: [{x: 0.08, y: 0.12, width: 0.35, height: 0.35}]});
  const cardsPath = `videos/${episode}/cards.json`;
  write(root, cardsPath, {schemaVersion: 1, episode, finalSha256, destinationBindingRequired: true, recommended: [{atSec: 15, destinationId: null}]});
  const seoPath = `videos/${episode}/youtube_metadata.json`;
  const titleVariants = [
    "How engineers changed this bridge", "Why this bridge still stands", "The mechanism behind the bridge",
    "What the bridge reveals", "How engineering reshaped the crossing",
  ].map((text, index) => ({text, patternId: `pattern-${(index % 3) + 1}`, formulaId: `formula-${(index % 3) + 1}`, sourceVideoIds: [`winner-${(index % 3) + 1}`]}));
  write(root, `videos/${episode}/YOUTUBE.md`, `# Engineering changed the bridge\n\nA measured engineering story about how the bridge changed its crossing.\n`);
  const descriptionPrefix = "A measured engineering story about how the bridge changed its crossing.\n\nChapters\n0:00 The bridge\n0:30 The mechanism";
  const descriptionCredits = fitSourcesCreditsToDescription({prefix: descriptionPrefix, records: [], maxChars: 5000});
  write(root, seoPath, {schemaVersion: 1, episode, finalSha256, language: "en-GB", locale: "en-GB", titleVariants,
    description: descriptionCredits.description, sourceCredits: {includedCount: descriptionCredits.includedCount, overflowCount: descriptionCredits.overflowCount, maxChars: descriptionCredits.maxChars},
    tags: ["engineering"], hashtags: ["#engineering"],
    chapters: [{timestamp: "0:00", title: "The bridge"}, {timestamp: `0:${String(durationSec / 2).padStart(2, "0")}`, title: "The mechanism"}],
    packagingPatterns: patternBinding, thumbnailVariants: thumbnails.map(row => ({variantId: row.variantId, concept: row.concept, path: row.path, sha256: row.sha256, patternId: row.patternId, sourceVideoIds: row.sourceVideoIds})),
    captionDelivery: {srt: true, vtt: true, burnedInCaptions: false, keyTermEmphasis: "technical-lower-third"}});

  const rightsJson = `videos/${episode}/rights/rights_packet.json`, rightsMarkdown = `videos/${episode}/rights/rights_packet.md`;
  write(root, rightsJson, {schemaVersion: 1, episode, finalSha256, clips: [], assets: [], status: "publishable", publishable: true, unresolvedAssetIds: [], manifestBindings: []});
  write(root, rightsMarkdown, `# ${episode} rights and attribution packet\nNo third-party clips.\n`);
  const credits = writeCreditsDocuments({root, episode, records: []});
  const pinnedCommentDraft = `videos/${episode}/delivery/pinned_comment_draft.md`;
  write(root, pinnedCommentDraft, "");
  const creditsDocuments = {
    markdown: bind(root, `videos/${episode}/delivery/credits.md`),
    docx: bind(root, `videos/${episode}/delivery/credits.docx`),
    pinnedCommentDraft: bind(root, pinnedCommentDraft),
    clipCount: credits.clips,
    inDescription: descriptionCredits.includedCount,
    inPinnedComment: descriptionCredits.overflowCount,
  };
  const packaging = {
    schemaVersion: 1,
    captions: {accuracy: {status: "PASS", score: 1, minimumScore: 0.95}, cueCount: 1, burnedIn: false, srt: bind(root, srtPath), vtt: bind(root, vttPath)},
    chapters: bind(root, chaptersPath), endScreen: bind(root, endScreenPath), cards: bind(root, cardsPath), youtubeMetadata: bind(root, seoPath),
    thumbnailPackage: bind(root, thumbnailPath), rightsPacket: {json: bind(root, rightsJson), markdown: bind(root, rightsMarkdown), status: "publishable"},
    creditsDocuments,
    packagingPatterns: patternBinding,
  };
  const metadata = {episode, finalSha256, transcriptSha256: "a", youtubeSha256: hashFile(path.join(root, `videos/${episode}/YOUTUBE.md`)),
    srtSha256: packaging.captions.srt.sha256, vttSha256: packaging.captions.vtt.sha256,
    disputePacket: {json: packaging.rightsPacket.json, markdown: packaging.rightsPacket.markdown, clipCount: 0}, packaging};
  return {metadata, patternBinding, patternsPath, thumbnailPath, thumbnails};
}
