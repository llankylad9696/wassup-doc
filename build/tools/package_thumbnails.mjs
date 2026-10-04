#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { composeThumbnail } from "./lib/thumbnail_compose.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { generateAgentSpaceImage, imageRequestSha256 } from "./lib/agent_space_client.mjs";
import { recordApprovedImageRouteFailure, selectApprovedImageRoute } from "./lib/generated_image_route_policy.mjs";
import { generateCodexImage } from "./generate_image_codex.mjs";
import { packagingPatternsRelativePath, validatePackagingPatterns, validatePatternBoundThumbnailConcepts, validatePatternBoundTitles } from "./lib/youtube_packaging.mjs";

const clean = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const valueOf = (args, flag) => { const index = args.indexOf(flag); return index >= 0 ? String(args[index + 1] || "") : ""; };

export class ThumbnailBackgroundRouteError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ThumbnailBackgroundRouteError";
    this.code = code;
    this.details = details;
  }
}

export function buildThumbnailGenerationPrompt({ episode, title, hook, look, reviewedHero, patternAnatomy } = {}) {
  return [
    "Use case: faceless documentary YouTube thumbnail background scene.",
    `Episode: ${clean(episode) || "unspecified"}.`,
    `Title or central hook: ${clean(title) || clean(hook) || "specific documentary question"}.`,
    `Hook guidance: ${clean(hook) || "show one clear, intriguing subject with negative space for code-rendered text"}.`,
    `Look palette: background ${clean(look?.background) || "deep blue"}, accent ${clean(look?.accent) || "warm yellow"}, danger ${clean(look?.danger) || "red"}.`,
    patternAnatomy ? `Proven outlier anatomy to complete: ${JSON.stringify(patternAnatomy)}.` : "",
    reviewedHero ? "Use the reviewed hero only as subject, crop, lighting, and colour guidance; preserve no logos or readable labels." : "Create an original scene with a clear focal subject and usable negative space.",
    "Create no words, captions, logos, labels, counterfeit packaging, fake evidence, watermarks, or readable brand marks in the image. All thumbnail text will be rendered by code.",
    "Photoreal, high-contrast, editorial, original composition, 16:9-safe crop with the focal subject to the right and a clean text-safe side.",
  ].join(" ");
}

function ensureInside(root, file) {
  const absolute = path.resolve(root, file);
  const base = path.resolve(root);
  if (absolute === base || !absolute.startsWith(`${base}${path.sep}`)) throw new ThumbnailBackgroundRouteError("THUMBNAIL_PATH_UNSAFE", `thumbnail background escapes project: ${file}`);
  return absolute;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }

const DEFAULT_THUMB_LOOK = Object.freeze({ background: "#12202b", accent: "#f3c969", danger: "#ff304f", text: "#ffffff", shadow: "#071016" });
const validHex = value => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(value || ""));

export function resolveThumbnailLook({ root = process.cwd(), packageData = {} } = {}) {
  const explicit = packageData.look || packageData.brandStyle?.thumbnail || packageData.brandStyle?.lookProfile || packageData.brandStyle || null;
  if (explicit && typeof explicit === "object") {
    const palette = explicit.palette || explicit, look = { ...DEFAULT_THUMB_LOOK, ...explicit };
    const choose = (key, aliases) => {
      const value = [explicit[key], ...aliases.map(alias => palette[alias])].find(validHex);
      look[key] = value || DEFAULT_THUMB_LOOK[key];
    };
    choose("background", ["background", "bg", "base", "canvas", "navy", "ink"]);
    choose("accent", ["accent", "highlight", "primary", "key", "signal"]);
    choose("danger", ["danger", "alert", "negative", "secondary"]);
    choose("text", ["text", "foreground", "white", "paper"]);
    choose("shadow", ["shadow", "ink"]);
    look.fontFamily ||= explicit.typography?.thumbnailFamily || explicit.typography?.displayFamily || explicit.typography?.headingFamily || explicit.typography?.display || explicit.typography?.title;
    return { look, source: packageData.look ? "package-data.look" : "package-data.brandStyle" };
  }
  try {
    const profile = readJson(path.join(root, "build", "intelligence", "channel_profile.json"));
    const resolved = resolveLookProfile(root, profile), palette = resolved.palette || {}, typography = resolved.typography || {};
    const pick = (values, fallback) => values.find(validHex) || fallback;
    return {
      look: {
        ...DEFAULT_THUMB_LOOK,
        background: pick([palette.background, palette.bg, palette.base, palette.canvas, palette.navy, palette.ink], DEFAULT_THUMB_LOOK.background),
        accent: pick([palette.accent, palette.highlight, palette.primary, palette.key, palette.signal], DEFAULT_THUMB_LOOK.accent),
        danger: pick([palette.danger, palette.alert, palette.negative, palette.secondary], DEFAULT_THUMB_LOOK.danger),
        text: pick([palette.text, palette.foreground, palette.white, palette.paper], DEFAULT_THUMB_LOOK.text),
        shadow: pick([palette.shadow, palette.ink], DEFAULT_THUMB_LOOK.shadow),
        fontFamily: typography.thumbnailFamily || typography.displayFamily || typography.headingFamily || typography.display || typography.title,
      },
      source: resolved.source,
    };
  } catch {
    return { look: { ...DEFAULT_THUMB_LOOK }, source: "default-documentary-look" };
  }
}

/**
 * Generate a transient thumbnail background through the existing Agent.Space image client.
 * The returned bytes are deliberately not usable until the existing generated-image
 * registration and independent-review path attests the registered file.
 */
export async function generateThumbnailBackground({ root = process.cwd(), episode, title, hook, look, reviewedHero = null, patternAnatomy = null, outputFile, profile, apiKey = null, requestJsonImpl, requestImpl, availability, codexGenerate = generateCodexImage, codexLauncher, codexSpawn } = {}) {
  const selected = selectApprovedImageRoute(profile, { mode: "automatic", availability, root });
  const prompt = buildThumbnailGenerationPrompt({ episode, title, hook, look, reviewedHero, patternAnatomy });
  const file = ensureInside(root, outputFile || path.join(".tmp", "thumbnail_generated", `${clean(episode).toLowerCase() || "thumbnail"}.png`));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let result;
  if (selected.id === "agent-space-api") {
    try {
      result = await generateAgentSpaceImage({ apiKey, prompt, models: selected.models, size: "1536x1024", quality: "high", requestJsonImpl, requestImpl });
    } catch (error) {
      recordApprovedImageRouteFailure({root, routeId: selected.id, error});
      throw error;
    }
    if (!result?.bytes?.length) throw new ThumbnailBackgroundRouteError("THUMBNAIL_AGENT_SPACE_EMPTY", "Agent.Space returned no thumbnail background bytes");
    fs.writeFileSync(file, result.bytes);
  } else if (selected.id === "codex-in-house") {
    const packetFile = path.join(root, ".tmp", "thumbnail_generated", `${clean(episode).toLowerCase() || "thumbnail"}.packet.json`);
    fs.mkdirSync(path.dirname(packetFile), {recursive: true});
    fs.writeFileSync(packetFile, `${JSON.stringify({schemaVersion: 1, modelFamily: "gpt-image-2", generationRoute: selected.id, routeProvider: selected.route.provider, generationModels: selected.models, quality: "high", target: {aspectRatio: "16:9", width: 1536, height: 1024}, episode, beatId: "thumbnail-background", intendedUse: "thumbnail", sourceType: "ai-reconstruction", historicalConstraints: ["thumbnail background only"], sourceNotes: ["thumbnail brief"], priorMissEvidence: [{provider: "thumbnail-package", outcome: "candidates-rejected"}], prompt, status: "ready-for-generation"}, null, 2)}\n`);
    try {
      result = await codexGenerate({root, packetFile, outputFile: file, launcher: codexLauncher, spawn: codexSpawn});
    } catch (error) {
      recordApprovedImageRouteFailure({root, routeId: selected.id, error});
      throw error;
    }
    if (!result?.ok || !fs.existsSync(file)) throw new ThumbnailBackgroundRouteError("THUMBNAIL_CODEX_EMPTY", "Codex subscription returned no thumbnail background bytes", {result});
  } else {
    throw new ThumbnailBackgroundRouteError("THUMBNAIL_ROUTE_UNSUPPORTED", `unsupported approved thumbnail route ${selected.id}`);
  }
  const model = result.modelUsed || result.model || selected.models[0];
  return {
    file: path.relative(root, file).replaceAll("\\", "/"),
    prompt,
    promptSha256: sha256(prompt),
    requestId: result.requestId || result.responseId || null,
    responseId: result.responseId || null,
    model,
    route: selected.id,
    routeModels: selected.models,
    provider: selected.route.provider,
    requestSha256: imageRequestSha256({ prompt, model, size: "1536x1024", quality: "high" }),
    bytes: result.bytes?.length || fs.statSync(file).size,
    transient: true,
  };
}

function approvedGeneratedBackground({ root, packageData, generated }) {
  const approval = packageData.generatedBackgroundApproval;
  if (!approval || !approval.registeredFile || !approval.reviewAttestation) {
    throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REVIEW_REQUIRED", "generated thumbnail background cannot be used before existing registration and independent review attest it", { generated });
  }
  const registeredFile = ensureInside(root, approval.registeredFile);
  const reviewFile = ensureInside(root, approval.reviewAttestation);
  if (!fs.existsSync(registeredFile) || !fs.existsSync(reviewFile)) throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REVIEW_MISSING", "registered thumbnail background or independent review attestation is missing", { registeredFile, reviewFile });
  const manifestFile = ensureInside(root, approval.generatedManifest || "assets/generated/generated_image_manifest.json");
  if (!fs.existsSync(manifestFile)) throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REGISTRATION_MISSING", "generated background is missing the canonical generated-image manifest");
  const manifest = readJson(manifestFile);
  const relativeFile = path.relative(root, registeredFile).replaceAll("\\", "/");
  const entry = (manifest.assets || []).find(row => row.file === relativeFile || path.resolve(root, row.file || "") === registeredFile);
  if (!entry || entry.status !== "approved" || entry.fileSha256 !== sha256(fs.readFileSync(registeredFile))) throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REGISTRATION_INVALID", "registered generated background is not current and approved in the canonical manifest", { registeredFile });
  const review = readJson(reviewFile);
  if (review.manifest && path.resolve(root, review.manifest) !== manifestFile) throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REVIEW_STALE", "independent review attestation is bound to a different generated-image manifest", { reviewFile });
  if (!review.reviewedAt || (Array.isArray(review.itemNames) && !review.itemNames.includes(entry.name))) throw new ThumbnailBackgroundRouteError("THUMBNAIL_GENERATED_REVIEW_STALE", "independent generated-media review attestation does not bind the thumbnail background", { reviewFile, entry: entry.name });
  return { file: path.relative(root, registeredFile).replaceAll("\\", "/"), registeredFile: approval.registeredFile, reviewAttestation: approval.reviewAttestation };
}

export function collectEpisodeHeroFrames({ root = process.cwd(), episode, storyboard } = {}) {
  if (String(storyboard?.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) throw new Error("thumbnail hero frames require the current locked storyboard");
  const rows = [];
  for (const beat of storyboard.beats || []) {
    if (!beat.heroMoment) continue;
    const mediaRows = [beat.media, ...(beat.segments || []).map(segment => segment.media)].filter(Boolean);
    for (const media of mediaRows) {
      const file = String(media.file || "");
      if (!/\.(?:png|jpe?g|webp|avif|tiff?)$/i.test(file)) continue;
      const absolute = ensureInside(root, file);
      if (!fs.existsSync(absolute)) throw new Error(`locked hero still is missing: ${file}`);
      const digest = sha256(fs.readFileSync(absolute));
      if (media.fileSha256 && media.fileSha256 !== digest) throw new Error(`locked hero still changed after review: ${file}`);
      if (!rows.some(row => row.file === file)) rows.push({ file: file.replaceAll("\\", "/"), sha256: digest, beatId: beat.id, cutout: media.cutoutFile || null });
    }
  }
  return rows;
}

export async function packageThumbnails({ root = process.cwd(), episode, packageData, outputDir, source, generateBackground = false, apiKey = null, requestJsonImpl, requestImpl, availability, codexGenerate, codexLauncher, codexSpawn } = {}) {
  const { look, source: brandLookSource } = resolveThumbnailLook({ root, packageData });
  const storyboardFile = path.join(root, "build", "storyboard", "final.json");
  if (!fs.existsSync(storyboardFile)) throw new Error("thumbnail package requires the locked storyboard final.json");
  const heroFrames = collectEpisodeHeroFrames({ root, episode, storyboard: readJson(storyboardFile) });
  const channelProfileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  if (!fs.existsSync(channelProfileFile)) throw new Error("thumbnail package requires the channel-owned profile and niche id");
  const channelProfile = readJson(channelProfileFile);
  const patternsRelative = packagingPatternsRelativePath(channelProfile);
  const patternsFile = ensureInside(root, patternsRelative);
  if (!fs.existsSync(patternsFile)) throw new Error(`channel measured packaging patterns are required: ${patternsRelative}`);
  const patternsDoc = readJson(patternsFile), patternValidation = validatePackagingPatterns(patternsDoc, { nicheId: channelProfile.niche_id });
  const patternSha256 = sha256(fs.readFileSync(patternsFile));
  const requestedConcepts = validatePatternBoundThumbnailConcepts(packageData.thumbnailConcepts, patternsDoc);
  const titleVariants = validatePatternBoundTitles(packageData.titleVariants, patternsDoc);
  const expectedCompositions=["object-hero","contrast-versus","text-led-curiosity"];
  if(requestedConcepts.some((row,index)=>row.concept!==expectedCompositions[index]))throw new Error("thumbnailConcepts must follow object-hero, contrast-versus, text-led-curiosity composition order");
  const requestedSources = requestedConcepts.map(row => clean(row.heroAsset)).filter(Boolean);
  const heroFiles = new Set(heroFrames.map(row => row.file));
  if (requestedSources.some(file => !heroFiles.has(file.replaceAll("\\", "/")))) throw new Error("thumbnail concept hero assets must come from locked episode hero beats");
  const explicitBackground = source || packageData.heroAsset || packageData.background || null;
  if (explicitBackground && !heroFiles.has(String(explicitBackground).replaceAll("\\", "/"))) throw new Error("thumbnail background must be a still from a locked episode hero beat");
  const conceptBackgrounds = requestedConcepts.map(row => row.heroAsset);
  if (explicitBackground && !requestedConcepts.length) conceptBackgrounds.fill(explicitBackground);
  let background = explicitBackground || conceptBackgrounds[0] || null;
  let generatedBackground = null;
  if (generateBackground) {
    const profile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
    const generatedOutput = path.join(".tmp", "thumbnail_generated", `${episode.toLowerCase()}.png`);
    let generated;
    try {
      generated = await generateThumbnailBackground({ root, episode, title: packageData.title || packageData.titleVariants?.[0]?.text, hook: packageData.hook || packageData.thumbnailHook, look, reviewedHero: background, patternAnatomy: requestedConcepts[0].patternAnatomy, profile, apiKey, requestJsonImpl, requestImpl, availability, codexGenerate, codexLauncher, codexSpawn, outputFile: generatedOutput });
      const approved = approvedGeneratedBackground({ root, packageData, generated });
      background = approved.file;
      generatedBackground = { ...generated, ...approved, transient: false };
    } catch (error) {
      try { fs.rmSync(ensureInside(root, generatedOutput), { force: true }); } catch { /* cleanup is best effort; the generated bytes remain unusable */ }
      throw error;
    }
  }
  const copy = requestedConcepts.map(row => clean(row.thumbnailCopy));
  if (copy.length !== 3) throw new Error("thumbnail package requires exactly three thumbnailCopy strings");
  if (!background && !generateBackground) throw new ThumbnailBackgroundRouteError("THUMBNAIL_BACKGROUND_MISSING", "no reviewed still is attached to a locked hero beat; use an approved generated background only when needed");
  const concepts = [
    { variantId: "A-object-hero", concept: "object-hero", intent: "One reviewed hero object following its measured pattern anatomy." },
    { variantId: "B-contrast-versus", concept: "contrast-versus", intent: "High-contrast subject emphasis following its measured pattern anatomy." },
    { variantId: "C-text-led-curiosity", concept: "text-led-curiosity", intent: "Short curiosity copy following its measured pattern anatomy." },
  ];
  const variants = [];
  for (let index = 0; index < copy.length; index += 1) {
    const conceptBackground = generatedBackground ? background : conceptBackgrounds[index] || background;
    const composed = await composeThumbnail({ root, background: conceptBackground, text: copy[index], shortHook: packageData.shortHook || packageData.thumbnailHook, output: path.join(outputDir, `${episode.toLowerCase()}-thumbnail-${index + 1}.jpg`), look, variant: index, cutout: heroFrames.find(row => row.file === conceptBackground)?.cutout || null });
    const patternConcept = requestedConcepts[index];
    variants.push({ ...composed, ...concepts[index], source: conceptBackground, heroBeatId: heroFrames.find(row => row.file === conceptBackground)?.beatId || null,
      patternId: patternConcept.patternId, sourceVideoIds: patternConcept.patternSourceVideoIds, patternSourceVideoIds: patternConcept.patternSourceVideoIds, patternAnatomy: patternConcept.patternAnatomy,
      patternRef: { path: patternsRelative, sha256: patternSha256, nicheId: patternValidation.nicheId } });
  }
  const contactSheet = await buildThumbnailContactSheet({ root, outputDir, variants, look });
  return { schemaVersion: 3, episode, source: background, episodeHeroFrames: heroFrames, packagingPatterns: { path: patternsRelative, sha256: patternSha256, nicheId: patternValidation.nicheId }, brandLookSource, generatedMediaPolicy: "locked-episode-hero-frames-first; gpt-image-2.5-flare-or-gpt-image-2-only-when-needed; registration-and-independent-review-required; no counterfeit labels", thumbnailTest: "YouTube Test & compare", thumbnails: variants, contactSheet, titleVariants, ...(generatedBackground ? { generatedBackground } : {}) };
}

export async function buildThumbnailContactSheet({ root = process.cwd(), outputDir, variants, look = {} } = {}) {
  if (!Array.isArray(variants) || variants.length !== 3) throw new Error("thumbnail contact sheet requires exactly three variants");
  const cellWidth = 384, imageHeight = 216, labelHeight = 58, width = cellWidth * 3, height = imageHeight + labelHeight;
  const layers = [];
  for (let index = 0; index < variants.length; index += 1) {
    const row = variants[index], file = path.resolve(root, row.path);
    if (!fs.existsSync(file)) throw new Error(`thumbnail variant is missing for contact sheet: ${row.path}`);
    layers.push({ input: await sharp(file).resize(cellWidth, imageHeight, { fit: "cover" }).jpeg({ quality: 88 }).toBuffer(), left: index * cellWidth, top: 0 });
  }
  const safe = value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]);
  const captions = variants.map((row, index) => `<text x="${index * cellWidth + 12}" y="238" fill="${safe(look.text || "#ffffff")}" font-family="Arial, sans-serif" font-size="18" font-weight="700">${safe(row.variantId)} · ${safe(row.text)}</text>`).join("");
  layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect y="${imageHeight}" width="100%" height="${labelHeight}" fill="${safe(look.background || "#12202b")}"/>${captions}</svg>`), left: 0, top: 0 });
  const relative = path.join(outputDir, "thumbnail-contact-sheet.jpg");
  const destination = path.resolve(root, relative);
  if (destination !== root && !destination.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("thumbnail contact sheet path escapes project root");
  await fs.promises.mkdir(path.dirname(destination), { recursive: true });
  const buffer = await sharp({ create: { width, height, channels: 3, background: look.background || "#12202b" } }).composite(layers).jpeg({ quality: 90 }).toBuffer();
  await fs.promises.writeFile(destination, buffer);
  return { path: relative.replaceAll("\\", "/"), width, height, variants: variants.map(row => row.variantId) };
}

async function main() {
  const args = process.argv.slice(2);
  const root = process.cwd();
  const episode = clean(valueOf(args, "--episode") || process.env.EPISODE_ID).toUpperCase();
  if (!/^EP\d{3,4}$/.test(episode)) throw new Error("usage: node build/tools/package_thumbnails.mjs --episode EP### --input package.json [--outdir videos/EP###/thumbnails]");
  const input = valueOf(args, "--input") || "build/drafts/youtube_metadata_draft.json";
  const packageData = readJson(path.resolve(root, input));
  const outputDir = valueOf(args, "--outdir") || path.join("videos", episode, "thumbnails");
  const manifest = await packageThumbnails({ root, episode, packageData, outputDir, source: valueOf(args, "--background") || null, generateBackground: args.includes("--generate-background") });
  const manifestFile = path.resolve(root, outputDir, "package.json");
  fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
  const stageRunId = String(process.env.STAGE_RUN_ID || ""), pipelineRunId = String(process.env.PIPELINE_RUN_ID || "");
  if (!stageRunId || !/^run-v1-[a-f0-9]{64}$/.test(pipelineRunId)) throw new Error("thumbnail packaging requires current P12 stage and pipeline identities");
  fs.writeFileSync(manifestFile, `${JSON.stringify({ ...manifest, runId: pipelineRunId, producerRunId: stageRunId, createdAt: new Date().toISOString() }, null, 2)}\n`);
  console.log(JSON.stringify(manifest, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) await main();
