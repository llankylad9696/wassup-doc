#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { checkRetention } from "./lib/retention_check.mjs";
import { buildTitleVariants, composeThumbnail, contrast, normalizeThumbnailCopy, ThumbnailCopyError } from "./lib/thumbnail_compose.mjs";
import { packageThumbnails, generateThumbnailBackground, resolveThumbnailLook } from "./package_thumbnails.mjs";
import { FIXTURE_RANGE_LABEL } from "./lib/fixture_episode.mjs";

// A reserved fixture-series episode id, derived rather than written as a literal (build/tools/CLAUDE.md).
const FIXTURE_EPISODE = FIXTURE_RANGE_LABEL.split("-").at(-1);

const bad = checkRetention({ text: `Welcome back. In this video we will explain bread. What is the hidden cost? We will reveal the answer. ${Array(320).fill("Bread is bread.").join(" ")}` });
assert(bad.suggestions.some(note => /throat-clearing|Cold-open/.test(note.message))); assert(bad.suggestions.some(note => /Dead zone/.test(note.message))); assert(bad.suggestions.some(note => /Open loop/.test(note.message)));
const good = checkRetention({ text: "Why can two loaves on the same shelf have different ingredients and prices? In the next ten minutes, we will compare three labels, trace the ownership, and give you one five-ingredient rule. The first clue is the label, because the ingredient order changes the verdict. But the ownership explains why the same claims recur. Here is the answer: the formula and the parent company shape what shoppers see. Now you can test any loaf yourself. The takeaway is simple: read the first five ingredients before the front-of-pack promise." });
assert(!good.suggestions.some(note => note.severity === "warning"), JSON.stringify(good.suggestions));
const titles = buildTitleVariants({ titleOptions: ["The 10 Worst Bread Brands in America (And the 2 Companies Behind Them)", "Why Your Healthy Bread Is a Lie: 10 Worst Supermarket Loaves", "Bread Brands Exposed: 10 Worst Loaves"], description: "bread brands supermarket companies loaves" });
assert.equal(titles.length, 5); assert(titles.every(title => title.length <= 60));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "thumbnail-compose-")), background = path.join(root, "hero.png");
await sharp({ create: { width: 1920, height: 1080, channels: 3, background: "#263846" } }).png().toFile(background);
const rows = []; for (let index = 0; index < 3; index += 1) rows.push(await composeThumbnail({ root, background: "hero.png", text: ["BREAD BUSTED", "LABELS LIE", "WHO OWNS BREAD"][index], output: `out/thumb-${index + 1}.jpg`, variant: index, look: { background: "#12202b", accent: "#f3c969", text: "#ffffff", shadow: "#071016" } }));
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
    title: "Bread labels",
    thumbnailCopy: ["BREAD BUSTED", "LABELS VS CLAIMS", "WHO OWNS BREAD"],
    titleOptions: ["The 10 Worst Bread Brands in America", "Why Bread Labels Mislead", "The Companies Behind Bread", "Bread Aisle Facts", "Five Ingredients Explained"],
    description: "bread brands labels companies aisle ingredients", shortHook: "Who owns bread?",
    look: { background: "#12202b", accent: "#f3c969", danger: "#ff304f", text: "#ffffff", shadow: "#071016" },
  },
});
assert.deepEqual(thumbnailPackage.thumbnails.map(row => row.concept), ["object-hero", "contrast-versus", "text-led-curiosity"]);
assert(thumbnailPackage.thumbnails.every(row => row.variantId && row.text && row.legibleAt168x94 && row.mobileTextRange >= 70));
assert.equal(thumbnailPackage.thumbnailTest, "YouTube Test & compare");
assert.equal(thumbnailPackage.brandLookSource, "package-data.look");
assert(fs.existsSync(path.join(root, thumbnailPackage.contactSheet.path)));
assert.deepEqual(thumbnailPackage.contactSheet.variants, thumbnailPackage.thumbnails.map(row => row.variantId));
const channelLook = resolveThumbnailLook({ root: process.cwd(), packageData: {} });
assert.equal(channelLook.look.background.toLowerCase(), "#0e1626");
assert.equal(channelLook.look.accent.toLowerCase(), "#ffc53d");
assert.equal(channelLook.look.text.toLowerCase(), "#ffffff");
assert.equal(channelLook.look.fontFamily, "Space Grotesk");
assert.deepEqual(normalizeThumbnailCopy("This is a deliberately overlong thumbnail phrase with filler"), ["deliberately", "overlong", "thumbnail", "phrase"]);
assert.deepEqual(normalizeThumbnailCopy("WHAT IS INSIDE", { short: true }), ["WHAT", "IS", "INSIDE"]);
assert.deepEqual(normalizeThumbnailCopy("A closer look at 5 labels", { short: true }), ["look", "at", "5", "labels"]);
assert.throws(() => normalizeThumbnailCopy("WHAT IS", { short: true }), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_NO_MEANINGFUL_SPAN");
assert.throws(() => normalizeThumbnailCopy("Bread"), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_TOO_SHORT");
assert.throws(() => normalizeThumbnailCopy("WHO IS", { shortHook: "IS THE" }), error => error instanceof ThumbnailCopyError && error.code === "THUMBNAIL_COPY_NO_MEANINGFUL_SPAN");
assert(contrast("#f3c969", "#071016") >= 4.5);
const generatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "thumbnail-generated-route-"));
try {
  fs.mkdirSync(path.join(generatedRoot, "build", "config"), { recursive: true });
  fs.writeFileSync(path.join(generatedRoot, "build", "config", "generated_image_profile.json"), JSON.stringify({ routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] }, "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] } } }));
  const mockPng = Buffer.from("89504e470d0a1a0a", "hex");
  await assert.rejects(
    () => packageThumbnails({ root: generatedRoot, episode: FIXTURE_EPISODE, packageData: { thumbnailCopy: ["BREAD TRUTH", "LABELS LIE", "WHO OWNS BREAD"], titleOptions: ["Bread Labels Explained", "Why Bread Labels Mislead", "Bread Ownership Explained", "Bread Facts Today", "Bread Aisle Guide"], look: { background: "#12202b", accent: "#f3c969" } }, outputDir: "out", generateBackground: true, apiKey: "test-key", requestJsonImpl: async () => ({ id: "mock-request", data: [{ b64_json: mockPng.toString("base64") }] }) }),
    error => error.code === "THUMBNAIL_GENERATED_REVIEW_REQUIRED" || error.code === "THUMBNAIL_GENERATED_REGISTRATION_MISSING"
  );
  assert(!fs.existsSync(path.join(generatedRoot, ".tmp", "thumbnail_generated", "ep999.png")));
  const codexFile = path.join(generatedRoot, ".tmp", "codex-thumbnail.png");
  const selected = await generateThumbnailBackground({ root: generatedRoot, episode: FIXTURE_EPISODE, title: "Bread", hook: "Bread labels", look: {}, profile: JSON.parse(fs.readFileSync(path.join(generatedRoot, "build", "config", "generated_image_profile.json"))), availability: { "agent-space-api": false, "codex-in-house": true }, outputFile: codexFile, codexGenerate: async ({ outputFile }) => { fs.writeFileSync(outputFile, Buffer.from("codex-png")); return { ok: true, file: outputFile, model: "gpt-image-2" }; } });
  assert.equal(selected.route, "codex-in-house"); assert.equal(selected.model, "gpt-image-2");
} finally { fs.rmSync(generatedRoot, { recursive: true, force: true }); }
fs.rmSync(root, { recursive: true, force: true }); console.log(`test_retention_thumbnail: PASS bad=${bad.score}/${bad.maxScore} good=${good.score}/${good.maxScore} thumbnails=${rows.length}`);
