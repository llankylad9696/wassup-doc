#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { checkRetention } from "./lib/retention_check.mjs";
import { buildTitleVariants, composeThumbnail, contrast, normalizeThumbnailCopy, ThumbnailCopyError } from "./lib/thumbnail_compose.mjs";
import { packageThumbnails, generateThumbnailBackground, resolveThumbnailLook } from "./package_thumbnails.mjs";
import { FIXTURE_RANGE_LABEL } from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

// A reserved fixture-series episode id, derived rather than written as a literal (build/tools/CLAUDE.md).
const FIXTURE_EPISODE = FIXTURE_RANGE_LABEL.split("-").at(-1);

const adaptiveContract = { contractSha256: "a".repeat(64), values: { sections: { body: { voice: { wordsPerMinute: [130, 155] } } } } };
const bad = checkRetention({ text: `Welcome back. In this video we will explain a signal. What is the hidden cost? We will reveal the answer. ${Array(320).fill("The signal carries information.").join(" ")}`, adaptiveContract });
assert(bad.suggestions.some(note => /throat-clearing|Cold-open/.test(note.message))); assert(bad.suggestions.some(note => /Dead zone/.test(note.message))); assert(bad.suggestions.some(note => /Open loop/.test(note.message)));
const good = checkRetention({ text: "Why can two signals from the same source carry different information? In the next ten minutes, we will compare three examples, trace the sequence, and give you one simple test. The first clue is the timestamp, because the order changes the interpretation. But the source explains why the same patterns recur. Here is the answer: the format and the context shape what observers see. Now you can test any signal yourself. The takeaway is simple: check the first five observations before trusting the summary.", adaptiveContract });
assert(!good.suggestions.some(note => note.severity === "warning"), JSON.stringify(good.suggestions));
const titles = buildTitleVariants({ titleOptions: ["The 10 Signals That Changed the Mission", "Why This Signal Rewrote the Timeline", "Signals Explained: The Mission Behind Them", "What the Timeline Reveals", "A Signal Worth Tracking"], description: "signals timeline mission evidence" });
assert.equal(titles.length, 5); assert(titles.every(title => title.length <= 60));
const originalCwd = process.cwd();
const root = makeTestTempDir("thumbnail-compose-");
process.chdir(root);
const background = path.join(root, "hero.png");
await sharp({ create: { width: 1920, height: 1080, channels: 3, background: "#263846" } }).png().toFile(background);
const nicheId="thumbnail-fixture",patternsPath=`research/channels/${nicheId}/packaging_patterns.json`;
const patterns={schemaVersion:1,nicheId,measuredAt:"2026-09-24",researchEvidence:{sourceFiles:["competitors.md","packaging.md","keywords.md"].map(name=>({path:`research/channels/fixture-niche/${name}`,sha256:"a".repeat(64)}))},keywordResearch:{measuredAt:"2026-09-24",source:"fixture measured keyword export",keywords:["signal","mission","engineering"].map(keyword=>({keyword,source:"vidIQ search export",monthlySearches:1000,measuredAt:"2026-09-24"}))},patterns:["object-hero","contrast-versus","text-led-curiosity"].map((composition,index)=>({id:`pattern-${index+1}`,sourceVideos:[{videoId:`winner-${index+1}`,title:`Winner ${index+1}`,url:`https://youtube.com/watch?v=winner-${index+1}`,channel:"fixture channel",views:200000,outlierScore:20,baselineType:"channel-average",metricSource:"fixture outlier viewRatio",evidenceFile:"research/channels/fixture-niche/competitors.md",measuredAt:"2026-09-24"}],thumbnailAnatomy:{composition,subjectFraming:"single focal subject",subjectScale:"large",textWordCountMax:4,textPlacement:"left",colourContrast:"warm over dark",focalObject:"signal source",emotionStakesCue:"uncertainty",backgroundTreatment:"episode hero still"},titleFormula:{id:`formula-${index+1}`,structure:"How [source] changed [mission]",maxCharacters:60,powerWords:["changed"],curiosityGap:"unexpected signal",numberUsage:"only when sourced"}}))};
function writePatternSetup(targetRoot){
  fs.mkdirSync(path.join(targetRoot,"build","intelligence"),{recursive:true});fs.writeFileSync(path.join(targetRoot,"build","intelligence","channel_profile.json"),JSON.stringify({niche_id:nicheId}));
  fs.mkdirSync(path.dirname(path.join(targetRoot,patternsPath)),{recursive:true});fs.writeFileSync(path.join(targetRoot,patternsPath),JSON.stringify(patterns));
  fs.mkdirSync(path.join(targetRoot,"build","storyboard"),{recursive:true});fs.writeFileSync(path.join(targetRoot,"build","storyboard","final.json"),JSON.stringify({episode:FIXTURE_EPISODE,beats:[{id:"hero",heroMoment:{type:"signal"},media:{file:"hero.png"}}]}));
}
writePatternSetup(root);
const rows = []; for (let index = 0; index < 3; index += 1) rows.push(await composeThumbnail({ root, background: "hero.png", text: ["SIGNAL FOUND", "DATA VS CLAIMS", "MISSION REVEALED"][index], output: `out/thumb-${index + 1}.jpg`, variant: index, look: { background: "#12202b", accent: "#f3c969", text: "#ffffff", shadow: "#071016" } }));
assert.equal(rows.length, 3); assert(rows.every(row => row.width === 1280 && row.height === 720 && row.format === "jpeg" && row.bytes < 2 * 1024 * 1024 && row.legibleAt168x94));
assert.deepEqual(rows.map(row => row.layout), ["A", "B", "C"]);
assert.equal(new Set(rows.map(row => row.sha256)).size, 3);
assert(rows.every(row => row.words.length >= 2 && row.words.length <= 4));
assert(rows.every(row => row.textWidthRatio >= .40 && row.textWidthRatio <= .55));
assert(rows.every(row => row.subjectTextOverlap === false));
assert(rows.every(row => row.keyWordContrast >= 4.5));
const thumbnailPackage = await packageThumbnails({
  root, episode: FIXTURE_EPISODE, source: "hero.png", outputDir: "out/package",
  packageData: {
    title: "Signal analysis",
    thumbnailConcepts: ["object-hero","contrast-versus","text-led-curiosity"].map((concept,index)=>({concept,patternId:`pattern-${index+1}`,sourceVideoIds:[`winner-${index+1}`],heroAsset:"hero.png",thumbnailCopy:["SIGNAL FOUND","DATA VS CLAIMS","MISSION REVEALED"][index]})),
    titleVariants: ["The Signals That Changed the Mission", "How This Signal Changed the Timeline", "The Evidence Behind the Signal", "Mission Timeline Explained", "Five Observations Explained"].map((text,index)=>({text,patternId:"pattern-1",formulaId:"formula-1",sourceVideoIds:["winner-1"]})),
    description: "signal mission timeline evidence observations", shortHook: "What did it reveal?",
    look: { background: "#12202b", accent: "#f3c969", danger: "#ff304f", text: "#ffffff", shadow: "#071016" },
  },
});
assert.deepEqual(thumbnailPackage.thumbnails.map(row => row.concept), ["object-hero", "contrast-versus", "text-led-curiosity"]);
assert(thumbnailPackage.thumbnails.every(row => row.variantId && row.text && row.legibleAt168x94 && row.mobileTextRange >= 70));
assert.equal(thumbnailPackage.thumbnailTest, "YouTube Test & compare");
assert.equal(thumbnailPackage.brandLookSource, "package-data.look");
assert(fs.existsSync(path.join(root, thumbnailPackage.contactSheet.path)));
assert.deepEqual(thumbnailPackage.contactSheet.variants, thumbnailPackage.thumbnails.map(row => row.variantId));
const channelLookRoot = makeTestTempDir("thumbnail-channel-look-");
try {
  const configDir = path.join(channelLookRoot, "build", "config");
  const intelligenceDir = path.join(channelLookRoot, "build", "intelligence");
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(intelligenceDir, { recursive: true });
  const fixtureLook = {
    brand: "Thumbnail Fixture",
    palette: { background: "#0e1626", accent: "#ffc53d", text: "#ffffff" },
    typography: { display: "Space Grotesk" },
    canvas: { width: 1920, height: 1080, fps: 25, aspect: "16:9" },
    grade: "neutral-documentary",
    grain: 0,
    vignette: false,
    textureOverlay: "none",
    transitionPalette: ["fixture-cut"],
    captionStyle: "fixture-quiet",
    aslTargetBand: [130, 155],
  };
  fs.writeFileSync(path.join(configDir, "domain_strategies.json"), JSON.stringify({
    schemaVersion: 1,
    defaultStrategy: "fixture-documentary",
    strategies: { "fixture-documentary": { id: "fixture-documentary", researchMode: "generic-web-v1", mediaPlanMode: "generic-v1", lookProfile: fixtureLook } },
    aliases: {},
  }));
  fs.writeFileSync(path.join(intelligenceDir, "channel_profile.json"), JSON.stringify({ channel_id: "thumbnail-fixture", domain_strategy: "fixture-documentary" }));
  const channelLook = resolveThumbnailLook({ root: channelLookRoot, packageData: {} });
  assert.equal(channelLook.look.background.toLowerCase(), "#0e1626");
  assert.equal(channelLook.look.accent.toLowerCase(), "#ffc53d");
  assert.equal(channelLook.look.text.toLowerCase(), "#ffffff");
  assert.equal(channelLook.look.fontFamily, "Space Grotesk");
} finally {
  removeTempDirSafe(channelLookRoot);
}
assert.deepEqual(normalizeThumbnailCopy("This is a deliberately overlong thumbnail phrase with filler"), ["deliberately", "overlong", "thumbnail", "phrase"]);
assert.deepEqual(normalizeThumbnailCopy("WHAT IS INSIDE", { short: true }), ["WHAT", "IS", "INSIDE"]);
assert.deepEqual(normalizeThumbnailCopy("A closer look at 5 labels", { short: true }), ["look", "at", "5", "labels"]);
assert.throws(() => normalizeThumbnailCopy("WHAT IS", { short: true }), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_NO_MEANINGFUL_SPAN");
assert.throws(() => normalizeThumbnailCopy("Signal"), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_TOO_SHORT");
assert.throws(() => normalizeThumbnailCopy("WHO IS", { shortHook: "IS THE" }), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_NO_MEANINGFUL_SPAN");
assert(contrast("#f3c969", "#071016") >= 4.5);
const generatedRoot = makeTestTempDir("thumbnail-generated-route-");
try {
  fs.mkdirSync(path.join(generatedRoot, "build", "config"), { recursive: true });
  writePatternSetup(generatedRoot);
  await sharp({ create: { width: 1920, height: 1080, channels: 3, background: "#263846" } }).png().toFile(path.join(generatedRoot,"hero.png"));
  fs.writeFileSync(path.join(generatedRoot, "build", "config", "generated_image_profile.json"), JSON.stringify({ routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] }, "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] } } }));
  const mockPng = Buffer.from("89504e470d0a1a0a", "hex");
  let requestJsonCalls = 0;
  await assert.rejects(
    () => packageThumbnails({ root: generatedRoot, episode: FIXTURE_EPISODE, packageData: {thumbnailConcepts:["object-hero","contrast-versus","text-led-curiosity"].map((concept,index)=>({concept,patternId:`pattern-${index+1}`,sourceVideoIds:[`winner-${index+1}`],heroAsset:"hero.png",thumbnailCopy:["SIGNAL FOUND","DATA VS CLAIMS","MISSION REVEALED"][index]})),titleVariants:["Signal Timeline Explained","Why This Signal Matters","Mission Evidence Explained","Timeline Facts Today","Five Observations"].map((text,index)=>({text,patternId:"pattern-1",formulaId:"formula-1",sourceVideoIds:["winner-1"]})),look:{background:"#12202b",accent:"#f3c969"}}, outputDir: "out", generateBackground: true, apiKey: "test-key", availability: {"agent-space-api":true,"codex-in-house":false}, requestJsonImpl: async () => { requestJsonCalls++; return { id: "mock-request", data: [{ b64_json: mockPng.toString("base64") }] }; }, codexGenerate: async () => { throw new Error("Codex generation must not run in this rejection fixture"); } }),
    error => error.code === "THUMBNAIL_GENERATED_REVIEW_REQUIRED" || error.code === "THUMBNAIL_GENERATED_REGISTRATION_MISSING"
  );
  assert.equal(requestJsonCalls, 1);
  assert(!fs.existsSync(path.join(generatedRoot, ".tmp", "thumbnail_generated", `${FIXTURE_EPISODE.toLowerCase()}.png`)));
  const codexFile = path.join(generatedRoot, ".tmp", "codex-thumbnail.png");
  const selected = await generateThumbnailBackground({ root: generatedRoot, episode: FIXTURE_EPISODE, title: "Signal", hook: "Mission timeline", look: {}, profile: JSON.parse(fs.readFileSync(path.join(generatedRoot, "build", "config", "generated_image_profile.json"))), availability: { "agent-space-api": false, "codex-in-house": true }, outputFile: codexFile, codexGenerate: async ({ outputFile }) => { fs.writeFileSync(outputFile, Buffer.from("codex-png")); return { ok: true, file: outputFile, model: "gpt-image-2" }; } });
  assert.equal(selected.route, "codex-in-house"); assert.equal(selected.model, "gpt-image-2");
} finally { removeTempDirSafe(generatedRoot); }
process.chdir(originalCwd);
removeTempDirSafe(root); console.log(`test_retention_thumbnail: PASS bad=${bad.score}/${bad.maxScore} good=${good.score}/${good.maxScore} thumbnails=${rows.length}`);
