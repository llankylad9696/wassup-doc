// EP017 generator — emits one standalone HyperFrames composition per chapter.
// Each chapter embeds its own video slice (relative times) + a synchronous GSAP timeline.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./tools/lib/gate_integrity.mjs";
import {readJson} from "./tools/lib/files.mjs";
import { resolveEpisodeMode, sliceBasename } from "./tools/lib/episode_mode.mjs";
import { resolveTranscript, CANONICAL_BASENAME } from "./tools/lib/transcript_path.mjs";
import { isTransparentImageArtifact, transparentArtifactCss } from "./tools/lib/image_artifacts.mjs";
import { validateEvidenceCardSpec } from "./tools/lib/evidence_card.mjs";
import {validateReviewedStillAsset} from "./tools/lib/reviewed_still_asset.mjs";
import { resolveCreativeContract } from "./tools/lib/creative_director.mjs";
import {
  loadTreatmentRegistry,
  loadTreatmentRenderer,
  hoistTreatmentTimedMedia,
  renderTreatmentFragment,
  resolveTreatment,
  stageTreatmentFragmentAssets,
  stageTreatmentVendors,
  treatmentMarkupAttributes,
  treatmentVendorHead,
} from "./tools/lib/treatment_registry.mjs";
import { resolveLookLayer } from "./tools/lib/look_layer.mjs";
import { applyConfiguredMediaEnhancements, loadMediaEnhancePolicy } from "./tools/lib/media_enhance.mjs";
import { ledgerPath as mediaReviewLedgerPath } from "./tools/lib/media_review_ledger.mjs";
import { validateClipUseDecision } from "./tools/lib/clip_use_decision.mjs";
import { buildSotRenderWindows } from "./tools/lib/sot_phase_b.mjs";
import { collectStoryboardClipUse } from "./tools/lib/clip_credit_binding.mjs";
import { materializeGenericCatalogEmission } from "./tools/lib/generic_catalog_emission.mjs";
// TIMING GUARD runs (and if needed auto-snaps data.mjs to the transcript) BEFORE data.mjs is
// loaded. data.mjs MUST be a dynamic import: Node parses a static import graph before executing
// any module, which would capture the pre-snap file — the exact desync this guard exists to kill.
import "./tools/guard_snap.mjs";
verifyGateIntegrity("gen.mjs");
const { ITEMS, RECAP, SPECIAL, CHAPTERS, DURATION } =
  await import(new URL("./data.mjs?snap=" + Date.now(), import.meta.url).href);

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, "..");
const CREATIVE_CONTRACT = resolveCreativeContract(ROOT);
const SCENE_GRAMMAR = CREATIVE_CONTRACT.domainStrategy?.sceneGrammar || {};
const SHOW_RANKED_LIST_GRAMMAR = SCENE_GRAMMAR.rankedListEnabled === true;
let FORMAT_DNA = null;
if (SCENE_GRAMMAR.formatDnaFile) {
  const formatDnaPath = path.resolve(ROOT, SCENE_GRAMMAR.formatDnaFile);
  if (!formatDnaPath.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(formatDnaPath)) throw new Error(`gen: domain strategy scene grammar references a missing or out-of-root format DNA file: ${SCENE_GRAMMAR.formatDnaFile}`);
  FORMAT_DNA = readJson(formatDnaPath);
}
const LOOK = CREATIVE_CONTRACT.look;
const CANVAS_WIDTH = LOOK.canvas.width;
const CANVAS_HEIGHT = LOOK.canvas.height;
const FONT_DISPLAY = LOOK.typography.display || "Space Grotesk";
const FONT_BODY = LOOK.typography.body || "DM Sans";
const FONT_MONO = LOOK.typography.mono || "Space Mono";
const FONT_TITLE = LOOK.typography.title || FONT_DISPLAY;
// The locked storyboard is not merely a review artifact.  It is the source of the
// item visual schedule.  Loading it here means a compile-valid plan cannot silently
// degrade into the old single-card + one-clip generator path.
const STORYBOARD_FINAL = path.join(ROOT, "build", "storyboard", "final.json");
if (!fs.existsSync(STORYBOARD_FINAL)) {
  console.error("gen: locked storyboard final.json is missing — do not author a timeline without it");
  process.exit(2);
}
const STORYBOARD_DOC = readJson(STORYBOARD_FINAL);
collectStoryboardClipUse({ storyboard: STORYBOARD_DOC });
let STORYBOARD_BEATS = STORYBOARD_DOC.beats || [];
const SOT_BEATS = STORYBOARD_DOC.sotBeats || [];
const fileSha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
for (const sot of SOT_BEATS) {
  validateClipUseDecision(sot);
  const file = path.resolve(ROOT, sot.file || "");
  if (!sot.file || !file.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(file) || fileSha256(file) !== sot.fileSha256) throw new Error(`locked SOT ${sot.id} source file is missing, outside the project, or changed`);
}
// Source manifest identity follows each local media path into the renderer. Beat-level `source`
// flags are too coarse to credit the real owner; the S12 / stock / open-media records retain it.
const SOURCE_MANIFEST_BY_FILE = new Map();
for (const [manifestPath, base] of [
  ["assets/history/history_manifest.json", ""],
  ["assets/stock/stock_manifest.json", "assets/stock"],
  ["assets/openmedia/openmedia_manifest.json", "assets/openmedia"],
  ["assets/archive/archive_manifest.json", "assets/archive"],
  ["assets/credited_excerpts/manifest.json", ""],
]) {
  const file = path.join(ROOT, manifestPath);
  if (!fs.existsSync(file)) continue;
  const document = readJson(file);
  for (const entry of document.assets || document.media || document.items || []) {
    const raw = String(entry.file || entry.path || "").replaceAll("\\", "/").replace(/^\.\//, "");
    const key = raw.includes("/") || !base ? raw : `${base}/${raw}`;
    if (key) SOURCE_MANIFEST_BY_FILE.set(key, entry);
  }
}
function sourceCreditFor(assetPath) {
  const key = String(assetPath || "").replaceAll("\\", "/").replace(/^\.\//, "");
  const entry = SOURCE_MANIFEST_BY_FILE.get(key);
  if (!entry) return null;
  const attribution = String(entry.attribution || "").replace(/^Source:\s*/i, "").trim();
  const owner = entry.creator || entry.author || entry.photographer || entry.sourceChannel || entry.owner || entry.sourceOwner || attribution || entry.provider;
  if (!owner || /^(?:unknown source|stock|history|openmedia|youtube)$/i.test(String(owner).trim())) return null;
  return String(owner).replace(/[\r\n]+/g, " ").trim();
}
function youtubeCreditFor(assetPath) {
  const entry = SOURCE_MANIFEST_BY_FILE.get(String(assetPath).replaceAll("\\", "/"));
  if (!entry || entry.source !== "youtube") return null;
  return sourceCreditFor(assetPath);
}
function isThirdPartyVideo(media, assetPath) {
  const source = String(media?.source || media?.provider || media?.sourceProvider || "").toLowerCase();
  const key = String(assetPath || media?.file || "").replaceAll("\\", "/");
  return Boolean(media?.clipUseDecision || media?.rightsBasis || media?.sourceUrl
    || /(?:youtube|history|archive|stock|openmedia|nara|loc|wikimedia|pexels|pixabay|unsplash)/i.test(source)
    || /^assets\/(?:history|archive|stock|openmedia|credited_excerpts|sot)\//i.test(key));
}
function sourceCreditText(media, assetPath) {
  const bound = media?.clipUseDecision?.credit?.text;
  if (bound) return bound;
  const owner = sourceCreditFor(assetPath);
  return owner ? `CREDIT: ${owner}` : null;
}

// A `story` prop is an ordinary secondary image unless its own artifact metadata proves that it
// is a transparent cutout.  Do not label legacy opaque story assets as alpha artifacts merely
// because they happen to use the same visual slot.  Registered generated-image metadata is the
// canonical downstream proof; an explicit story contract is also accepted for future producers.
const GENERATED_IMAGE_MANIFEST_FILE = path.join(ROOT, "assets", "generated", "generated_image_manifest.json");
const GENERATED_IMAGE_ARTIFACT_BY_FILE = new Map();
if (fs.existsSync(GENERATED_IMAGE_MANIFEST_FILE)) {
  const generatedAssets = readJson(GENERATED_IMAGE_MANIFEST_FILE).assets || [];
  for (const entry of generatedAssets) {
    const key = String(entry.file || "").replaceAll("\\", "/").replace(/^\.\//, "");
    if (key) GENERATED_IMAGE_ARTIFACT_BY_FILE.set(key, entry);
  }
}
function transparentStoryArtifact(item) {
  const explicit = item?.storyArtifactContract || item?.storyArtifact || (item?.storyArtifactType ? {artifactType: item.storyArtifactType} : null);
  if (isTransparentImageArtifact(explicit)) return true;
  const key = `assets/${String(item?.story || "").replaceAll("\\", "/").replace(/^\.\//, "")}`;
  return isTransparentImageArtifact(GENERATED_IMAGE_ARTIFACT_BY_FILE.get(key));
}
// DIMENSION-AWARE FRAMING (2026-08-06). Every media host in this file used to be a flat
// `width:1920px;height:1080px;object-fit:cover`, which centre-crops any source that is not 16:9.
// Measured across the first full episode's 163 locked assets: 19 (11.7%) were being cropped --
// 800x800 cutouts losing 44% of their height, 4:3 archival clips losing 25%. For a food beauty
// shot that is ordinary editorial framing; for a document, a map or a product cutout it silently
// destroys the evidence the beat exists to show, and every gate still passes because the asset IS
// present and IS on screen.
//
// build/media_geometry.json carries the real measured dimensions and the resolved framing per
// asset (build/tools/measure_media_geometry.mjs). This file reads that decision; it never measures
// or guesses. An asset missing from the manifest is a hard failure -- falling back to `cover`
// would reinstate exactly the silent crop this replaces.
const MEDIA_GEOMETRY_FILE = path.join(ROOT, "build", "media_geometry.json");
if (!fs.existsSync(MEDIA_GEOMETRY_FILE)) {
  console.error("gen: build/media_geometry.json is missing — run `npm run media:geometry -- <EPxxx>` before generating.\n" +
    "  Without measured dimensions every non-16:9 source would be silently centre-cropped.");
  process.exit(2);
}
const MEDIA_GEOMETRY = readJson(MEDIA_GEOMETRY_FILE);
const GEOMETRY_BY_RENDER_FILE = new Map();
for (const [source, entry] of Object.entries(MEDIA_GEOMETRY.assets || {})) {
  for (const renderFile of [entry?.renderFile, entry?.enhancement?.renderFile]) {
    if (renderFile) GEOMETRY_BY_RENDER_FILE.set(String(renderFile).replaceAll("\\", "/").replace(/^\.\//, ""), entry);
  }
}
const mediaRows = STORYBOARD_BEATS.map((beat) => {
  const media = structuredClone(beat?.media || {});
  const key = String(media.file || "").replaceAll("\\", "/").replace(/^\.\//, "");
  return { ...media, allocationId: beat?.id || null, geometry: MEDIA_GEOMETRY.assets?.[key] || media.geometry || null };
});
const policy = loadMediaEnhancePolicy(ROOT);
const reviewLedger = mediaReviewLedgerPath(ROOT);
const root = ROOT;
const stillFocusByFile = Object.fromEntries(STORYBOARD_BEATS
  .filter((beat) => beat?.media?.file && (beat.media.stillFocus || beat.media.focus))
  .map((beat) => [String(beat.media.file).replaceAll("\\", "/"), beat.media.stillFocus || beat.media.focus]));
const mediaEnhancements = await applyConfiguredMediaEnhancements({ root, mediaRows, policy, reviewLedger, stillFocusByFile });
const enhancedMediaByBeat = new Map(mediaEnhancements.rows.map((row) => [row.allocationId, row]));
STORYBOARD_BEATS = STORYBOARD_BEATS.map((beat) => ({
  ...beat,
  media: (() => {
    const media = enhancedMediaByBeat.get(beat?.id) || beat?.media;
    if (!media?.file) return media;
    const key = String(media.sourceFile || media.file).replaceAll("\\", "/").replace(/^\.\//, "");
    const geometry = MEDIA_GEOMETRY.assets?.[key];
    if (!geometry || !geometry.grade || !geometry.renderFile) throw new Error(`gen: ${key} has no current grade/render provenance in build/media_geometry.json`);
    const renderFile = String(geometry.renderFile).replaceAll("\\", "/").replace(/^\.\//, "");
    const absoluteRenderFile = path.resolve(ROOT, renderFile);
    if (path.isAbsolute(renderFile) || renderFile.split("/").includes("..") || !fs.existsSync(absoluteRenderFile)) throw new Error(`gen: grade derivative is missing or unsafe for ${key}: ${renderFile}`);
    const expectedRenderSha = geometry.visualQuality?.renderedSha256;
    if (!expectedRenderSha || fileSha256(absoluteRenderFile) !== expectedRenderSha) throw new Error(`gen: grade derivative hash is missing or stale for ${key}: ${renderFile}`);
    return {...media, renderFile, gradeProvenance: geometry.grade};
  })(),
}));
const CONTAINED_FRAMINGS = new Set(["pillarbox-blur", "letterbox-blur", "document-fit", "detail-crop", "inset-card"]);

// CHANNEL BACKDROPS for inset media. production/ is the channel-scoped directory, so porting to a
// new channel means editing BACKDROP_LIBRARY.json and nothing in build/ -- the framing CLASSES in
// build/config/media_framing_policy.json stay portable, only their appearance is per-channel.
const BACKDROP_FILE = path.join(ROOT, "production", "BACKDROP_LIBRARY.json");
if (!fs.existsSync(BACKDROP_FILE)) {
  console.error("gen: production/BACKDROP_LIBRARY.json is missing — inset media has no channel backdrop to sit on.");
  process.exit(2);
}
const BACKDROPS = readJson(BACKDROP_FILE);
const BRAND_TOKEN_HEX = { ...LOOK.palette, ink: LOOK.palette.ink || LOOK.palette.brown || "#0E1626", paper: LOOK.palette.paper || LOOK.palette.cream || "#FFFFFF", signal: LOOK.palette.signal || LOOK.palette.butter || "#FFC53D", muted: LOOK.palette.muted || LOOK.palette.brownmid || "#5B6472", danger: LOOK.palette.danger || LOOK.palette.red || "#A13036", safe: LOOK.palette.safe || LOOK.palette.green || "#227A50" };
const tok = (name, fallback = "#0E1626") => BRAND_TOKEN_HEX[name] || fallback;

// BACKDROP SELECTION. Deterministic by construction -- a random pick would make the composition
// differ between renders and break snapshot_regression.mjs. Three inputs in priority order:
// luminance contrast against the inset itself, palette fit to the channel, then rotation purely so
// adjacent insets differ. Contrast outranks palette because a card that disappears into its
// background is a worse failure than one that is slightly off-brand.
let lastBackdrop = null;
function chooseBackdrop({mediaKind, cursor, meanLuminance}) {
  const sel = BACKDROPS.selection || {};
  const all = BACKDROPS.backdrops || {};
  const kind = String(mediaKind || "").toLowerCase();

  // Text-bearing insets bypass selection entirely: a moving grid behind a document competes with
  // reading it, which is the whole reason the document is on screen.
  const override = sel.kindOverrides?.[kind];
  if (override && all[override]) return override;

  const candidates = Object.entries(all)
    .filter(([name, spec]) => name !== "paper-plate" && (spec.kind === "procedural" || spec.kind === "asset-video"));

  const scored = candidates.map(([name, spec]) => {
    let score = 0;
    // Contrast. Unmeasurable luminance scores 0 here rather than guessing a value, so selection
    // degrades to palette + rotation instead of confidently choosing badly.
    if (Number.isFinite(meanLuminance) && Number.isFinite(spec.luminance)) {
      const separation = Math.abs(meanLuminance - spec.luminance);
      score += separation >= (sel.minLuminanceSeparation ?? 0.28) ? 2 : separation;
    }
    if ((sel.preferredPalettes || []).includes(spec.palette)) score += 0.6;
    if (name === lastBackdrop) score -= 5;   // never twice running
    return {name, score};
  });

  // Deterministic tiebreak on the beat's own start time, so equally-good backdrops still rotate
  // but the same beat always resolves to the same one.
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const top = scored.filter((s) => s.score >= scored[0].score - 0.01);
  const pick = top[Math.abs(Math.round(cursor * 3)) % top.length].name;
  lastBackdrop = pick;
  return pick;
}

/** Markup for one backdrop layer, filling the canvas behind an inset card. */
function backdropLayer(name, {id, start, dur}) {
  const spec = BACKDROPS.backdrops?.[name];
  if (!spec) { console.error(`gen: backdrop ${JSON.stringify(name)} is not defined in production/BACKDROP_LIBRARY.json`); process.exit(2); }
  const vignette = spec.vignette ? `<div style="position:absolute;inset:0;box-shadow:inset 0 0 240px 90px rgba(6,9,16,.72);pointer-events:none;"></div>` : "";

  if (spec.kind === "asset-video" || spec.kind === "asset") {
    if (!spec.file || !fs.existsSync(path.join(ROOT, spec.file))) {
      console.error(`gen: backdrop ${JSON.stringify(name)} declares file ${JSON.stringify(spec.file)}, which does not exist. A missing backdrop asset is a hard failure, never a silent fall back to procedural.`);
      process.exit(2);
    }
    if (spec.rights && !/^(cc0|public-domain|royalty-free|owned)/i.test(String(spec.rights.licence || ""))) {
      console.error(`gen: backdrop ${JSON.stringify(name)} has licence ${JSON.stringify(spec.rights.licence)}. A backdrop appears behind many beats; ship it only once its grant is recorded.`);
      process.exit(2);
    }
    const tint = `<div style="position:absolute;inset:0;background:${tok(spec.tint)};opacity:${spec.tintOpacity ?? 0.45};"></div>`;
    if (spec.kind === "asset") {
      return `<div style="position:absolute;inset:0;background:url('${esc(spec.file)}') center/cover no-repeat;"></div>${tint}${vignette}`;
    }
    // Offset into the loop by the beat's own start time so consecutive insets do not all show the
    // same few seconds. Deterministic (a pure function of the cursor) and bounded so a beat can
    // never seek past the loop's end.
    const headroom = Math.max(0, (spec.loopSec || 0) - dur - 0.5);
    const offset = headroom > 0 ? (Math.abs(Math.round(start * 7)) % Math.floor(headroom)) : 0;
    return `<video id="${id}_bdvid" class="clip" src="${esc(spec.file)}" muted playsinline data-start="${start.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-media-offset="${offset.toFixed(3)}" style="position:absolute;left:0;top:0;width:${CANVAS_WIDTH}px;height:${CANVAS_HEIGHT}px;object-fit:cover;"></video>${tint}${vignette}`;
  }

  // Procedural. No licence, no fetch, cannot go missing mid-render, and re-skins to a new channel
  // by changing token names in the library.
  if (name === "paper-plate") {
    return `<div style="position:absolute;inset:0;background:${tok(spec.tokens?.base, "#FFFFFF")};"></div>` +
      `<div style="position:absolute;inset:0;box-shadow:inset 0 0 0 2px ${tok(spec.tokens?.edge, "#5B6472")}33;"></div>`;
  }
  if (name === "soft-vignette") {
    return `<div style="position:absolute;inset:0;background:radial-gradient(ellipse at 50% 42%, ${tok(spec.tokens?.base)}CC, #05070C 78%);"></div>${vignette}`;
  }
  // perspective-grid: a receding floor built from two repeating gradients on a rotated plane.
  const g = spec.geometry || {};
  const line = tok(spec.tokens?.line, "#FFC53D");
  const cell = g.cellPx || 96;
  const horizon = ((g.horizonY ?? 0.42) * 100).toFixed(1);
  const alpha = spec.tokens?.lineOpacity ?? 0.16;
  return `<div style="position:absolute;inset:0;background:linear-gradient(180deg,${tok(spec.tokens?.base)} 0%,#05070C 100%);"></div>
    <div style="position:absolute;left:-50%;right:-50%;top:${horizon}%;bottom:-20%;transform:perspective(760px) rotateX(${g.perspectiveDeg || 62}deg);transform-origin:50% 0;background-image:repeating-linear-gradient(90deg,${line}00 0 ${cell - 2}px,${line} ${cell - 2}px ${cell}px),repeating-linear-gradient(0deg,${line}00 0 ${cell - 2}px,${line} ${cell - 2}px ${cell}px);opacity:${alpha};"></div>
    <div style="position:absolute;inset:0;background:linear-gradient(180deg,transparent 30%,${tok(spec.tokens?.base)}00 55%,#05070C 100%);"></div>${vignette}`;
}

function framingFor(assetPath) {
  const key = String(assetPath).replaceAll("\\", "/").replace(/^\.\//, "");
  const entry = MEDIA_GEOMETRY.assets?.[key] || GEOMETRY_BY_RENDER_FILE.get(key);
  if (!entry || !entry.framing) {
    console.error(`gen: ${key} has no measured framing in build/media_geometry.json` +
      `${entry?.error ? ` (${entry.error})` : ""} — re-run the geometry stage; this asset must not render on a guess.`);
    process.exit(2);
  }
  return entry;
}

function renderAssetFile(media, beatId) {
  const source = String(media?.file || "").replaceAll("\\", "/").replace(/^\.\//, "");
  const geometry = MEDIA_GEOMETRY.assets?.[source];
  const renderFile = String(media?.renderFile || geometry?.renderFile || "").replaceAll("\\", "/").replace(/^\.\//, "");
  if (!source || path.isAbsolute(source) || source.split("/").includes("..") || !fs.existsSync(path.resolve(ROOT, source))) throw new Error(`locked storyboard beat ${beatId} source asset is missing or unsafe: ${source}`);
  if (!geometry?.grade || !renderFile || path.isAbsolute(renderFile) || renderFile.split("/").includes("..") || !fs.existsSync(path.resolve(ROOT, renderFile))) throw new Error(`locked storyboard beat ${beatId} has no safe grade-bound render asset for ${source}`);
  const expectedSha = geometry.visualQuality?.renderedSha256;
  if (!expectedSha || fileSha256(path.resolve(ROOT, renderFile)) !== expectedSha) throw new Error(`locked storyboard beat ${beatId} grade-bound render asset hash is stale: ${renderFile}`);
  return renderFile;
}

/**
 * Style for a full-frame media element, honouring the asset's measured framing. A contained
 * source is centred at its own aspect ratio instead of being cropped to fill.
 */
function framedFit(assetPath) {
  const geometry = framingFor(assetPath);
  if (geometry.framing !== "inset-card") {
    return CONTAINED_FRAMINGS.has(geometry.framing) ? "object-fit:contain" : "object-fit:cover";
  }
  // Inset: size from the source's OWN pixels, not from the canvas. Scaling past insetMaxUpscale
  // would reintroduce the softness that routed it here in the first place, and capping the canvas
  // share keeps a framed card reading as a card rather than as a failed full-frame shot.
  const card = BACKDROPS.card || {};
  const maxUp = 1.25, maxShare = 0.72;
  const scale = Math.min(maxUp, (CANVAS_WIDTH * maxShare) / geometry.width, (CANVAS_HEIGHT * maxShare) / geometry.height);
  const w = Math.round(geometry.width * scale), h = Math.round(geometry.height * scale);
  return `object-fit:contain;width:${w}px;height:${h}px;left:${Math.round((CANVAS_WIDTH - w) / 2)}px;top:${Math.round((CANVAS_HEIGHT - h) / 2)}px;` +
    // Sharp stroke + outer glow + a deep soft shadow: the stroke frames it, the glow lifts it off
    // the grid, and the shadow is what makes it read as floating above the field rather than
    // pasted onto it. Both shadow layers are static -- an animated glow behind moving footage
    // reads as a glitch, and would also be one more thing to keep deterministic.
    `border:${card.borderPx ?? 3}px solid ${tok(card.borderToken, "#FFC53D")};border-radius:${card.radiusPx ?? 12}px;` +
    `box-shadow:${[card.glow, card.shadow].filter(Boolean).join(", ") || "0 42px 90px rgba(0,0,0,.62)"};box-sizing:border-box`;
}

/**
 * Backdrop layer for a contained source, emitted as its own sibling clip sharing the media
 * element's timing. Photographic sources get a blurred wash of themselves (from a mid-clip poster
 * frame for video, so there is no second decode and nothing that can drift out of sync). Text
 * -bearing sources get an opaque plate instead: a blurred copy of a document behind that same
 * document reads as an altered or duplicated record (media_framing_policy.json).
 * Returns "" when the asset is full-bleed and needs no backdrop.
 */
function framingBackdrop({ id, asset, start, dur, track, zIndex }) {
  const geometry = framingFor(asset);
  if (!CONTAINED_FRAMINGS.has(geometry.framing)) return "";
  const timing = `data-start="${start.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="${track}"`;
  const box = `position:absolute;left:0;top:0;width:${CANVAS_WIDTH}px;height:${CANVAS_HEIGHT}px;overflow:hidden;z-index:${zIndex};`;

  if (geometry.framing === "inset-card") {
    // A source too small for full frame sits at near-native size on a channel backdrop. The card
    // itself (border, entrance) is emitted with the media; this layer is only what sits behind it.
    const name = chooseBackdrop({mediaKind: geometry.mediaKind, cursor: start, meanLuminance: geometry.meanLuminance});
    return `<div id="${id}_inset" class="clip" ${timing} style="${box}">${backdropLayer(name, {id, start, dur})}</div>`;
  }
  if (geometry.framing === "document-fit" || geometry.framing === "detail-crop") {
    return `<div id="${id}_plate" class="clip" ${timing} style="${box}background:linear-gradient(135deg,#241610,#3a2419);">` +
      `<div style="position:absolute;inset:0;box-shadow:inset 0 0 180px 70px rgba(16,9,6,.6);"></div></div>`;
  }
  const washSrc = geometry.posterFile || asset;
  return `<div id="${id}_wash" class="clip" ${timing} style="${box}">` +
    `<div style="position:absolute;inset:-48px;background:url('${esc(washSrc)}') center/cover no-repeat;filter:blur(26px) brightness(.5) saturate(.8);"></div>` +
    `<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,12,8,.18),rgba(20,12,8,.42));"></div></div>`;
}
// FLAT-BEAT-PER-ALLOCATION MODEL (2026-07-19, user-approved fix — see PIPELINE_STATE.md "S22
// beat-consumption mismatch"). The current S12-S21 pipeline (media_census.mjs, storyboard_cycle.mjs,
// storyboard.mjs) natively produces ONE beat per census allocation — an item's narration window is
// therefore MANY top-level beats (item01_shot001, item01_shot002, ...), each with its own top-level
// `media`, never `segments[]`. STORYBOARD_ITEMS used to be a Map<number, singleBeat> (last-wins on
// key collision) written for an older one-beat-per-item-with-internal-segments convention; on the
// current model that silently discarded every beat but the last for each item. It is now
// Map<number, beat[]> — every beat for that item number, in chronological (already-locked) order —
// and buildStoryboardSchedule/buildBrollChain below consume the whole array, each beat contributing
// its own real, already-reviewed timelineStartSec/timelineEndSec rather than a synthesized
// equal-division schedule.
// Ranked-item and second-list identifiers come from this channel's domain grammar. The
// Channels that define a featured-pick list supply its prefix through scene grammar.
const STORYBOARD_ITEMS = new Map();
const itemPattern = new RegExp(`^${String(SCENE_GRAMMAR.rankedItemPrefix || "item").replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}(\\d+)_`);
const safePrefix = String(SCENE_GRAMMAR.safePickPrefix || "");
const safePattern = safePrefix ? new RegExp(`^${safePrefix.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}(\\d+)_`) : null;
for (const b of STORYBOARD_BEATS) {
  const itemMatch = itemPattern.exec(b.id || "");
  const safeMatch = safePattern?.exec(b.id || "");
  const m = itemMatch || safeMatch;
  if (!m) continue;
  const n = itemMatch ? Number(m[1]) : Number(SCENE_GRAMMAR.safePickItemNumberOffset || 0) + Number(m[1]);
  if (!STORYBOARD_ITEMS.has(n)) STORYBOARD_ITEMS.set(n, []);
  STORYBOARD_ITEMS.get(n).push(b);
}
for (const beats of STORYBOARD_ITEMS.values()) beats.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
// B-roll windows must never exceed the source clip (frozen last frame + orphaned tint over
// the TH — Webber Ep005 lesson). Probe the clip and clamp at generation time.
import { execFileSync } from "node:child_process";
// Never rely on a shell PATH for media integrity.  The bundled probe travels
// with node_modules, while FFPROBE_PATH supports a deliberately supplied system
// binary on upgraded machines.
const FFPROBE = process.env.FFPROBE_PATH || path.join(ROOT, "node_modules", "ffprobe-static", "bin", "win32", process.arch === "ia32" ? "ia32" : "x64", "ffprobe.exe");
const _durCache = new Map();
function stockDur(file){
  const normalized = String(file || "").replaceAll("\\", "/");
  const f = /^(assets\/|https?:)/i.test(normalized) ? path.resolve(ROOT, normalized) : path.join(ROOT, "assets", "stock", file);
  if (!_durCache.has(f)) {
    try {
      const arg = f;
      const v = parseFloat(execFileSync(FFPROBE,
        ["-v","error","-show_entries","format=duration","-of","csv=p=0",arg],
        { shell: false, encoding: "utf8" }));
      _durCache.set(f, Number.isFinite(v) ? v : null);
    } catch { _durCache.set(f, null); }
  }
  return _durCache.get(f);
}
function sfxDur(file){
  const f = path.join(ROOT, "assets", "sfx", file + ".mp3");
  if (!_durCache.has(f)) {
    try {
      const v = parseFloat(execFileSync(FFPROBE,
        ["-v","error","-show_entries","format=duration","-of","csv=p=0",f],
        { shell: false, encoding: "utf8" }));
      _durCache.set(f, Number.isFinite(v) ? v : null);
    } catch { _durCache.set(f, null); }
  }
  return _durCache.get(f);
}
// APPROVED-SFX GATE (2026-07-27, P2b fix): gen.mjs previously read assets/sfx/<name>.mp3 off the
// filesystem with zero cross-check against the reviewed manifest -- "impact-bass-1" plays in
// every rank-reveal despite never being planned, generated, or reviewed anywhere in the repo
// (absent from build/sfx_generation_plan.json, assets/audio/sfx/generated_sfx_manifest.json, and
// its review attestation). Fail closed: a cue name must be in the manifest's "approved" cues AND
// independently confirmed present in the review attestation's reviewedCueNames -- matching this
// repo's producer!=reviewer pattern rather than trusting the manifest's own status field alone.
// TWO POPULATIONS (2026-08-06 fix). The check above was written for EPISODE-GENERATED cues and was
// then applied to cues this file names in its own source. Those are not the same thing:
//
//   OWNED LIBRARY  - "soft-whoosh"/"evidence-tick", hardcoded at 15+ sites below. Permanent channel
//                    furniture. Approval lives in production/OWNED_SFX_LIBRARY.json and SURVIVES reset.
//   EPISODE CUES   - generated per episode into assets/audio/sfx/. Approval is per-episode evidence
//                    and reset_episode.mjs correctly deletes it.
//
// Reading only the episode manifest meant that after any reset -- the normal state at the start of
// every episode -- this threw, and gen.mjs could not render at all until two cues that were never
// episode-specific got regenerated and re-reviewed.
//
// Both sources keep the producer!=reviewer two-key check: a name must be status "approved" AND
// independently listed in a reviewedCueNames set. The owned library is REQUIRED (gen.mjs's own
// source references it, so its absence is a broken install). The episode manifest is OPTIONAL --
// an episode that generated no cues of its own is a valid, expected state, not a failure.
function approvedFromManifest(manifest, reviewedNames, into){
  const reviewed = new Set(reviewedNames || []);
  for (const cue of manifest.cues || []) {
    if (cue.status === "approved" && reviewed.has(cue.name)) into.add(cue.name);
  }
  return into;
}
let _approvedSfxNames = null;
function approvedSfxNames(){
  if (_approvedSfxNames) return _approvedSfxNames;
  const set = new Set();

  const ownedPath = path.join(ROOT, "production", "OWNED_SFX_LIBRARY.json");
  try {
    const owned = readJson(ownedPath);
    approvedFromManifest(owned, owned.review?.reviewedCueNames, set);
  } catch (e) {
    throw new Error(`gen: cannot load the owned SFX library (${ownedPath}): ${e.message} -- gen.mjs names cues from this library in its own source, so its absence is a broken install, not an empty episode`);
  }

  const manifestPath = path.join(ROOT, "assets", "audio", "sfx", "generated_sfx_manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = readJson(manifestPath);
      const attestation = readJson(path.resolve(ROOT, manifest.reviewAttestation));
      approvedFromManifest(manifest, attestation.reviewedCueNames, set);
    } catch (e) {
      // Present but unreadable is corruption, and still fails closed. Only ABSENCE is tolerated.
      throw new Error(`gen: episode SFX manifest/attestation exists but cannot be read (${manifestPath}): ${e.message} -- refusing to play any SFX without verified provenance`);
    }
  }

  _approvedSfxNames = set;
  return set;
}
// ROLE RESOLUTION (2026-08-06). gen.mjs used to name cue FILES inline -- sfx(t,"soft-whoosh") --
// so every episode of every channel punctuated identically. The niche sweep the same day measured
// transition punctuation as lane-specific (the true-crime outlier spends ~10% of its transitions on
// a shutter-flash that would be absurd in a consumer-verdict episode), so a filename baked into the
// renderer is a channel-level decision made in the wrong place.
//
// Callers now ask for a ROLE and production/OWNED_SFX_LIBRARY.json binds it, with a per-profile
// override. TIMING is untouched and stays derived from the computed beat -- that part was never the
// problem.
let _ownedLibrary = null;
function ownedSfxLibrary(){
  if (_ownedLibrary) return _ownedLibrary;
  const file = path.join(ROOT, "production", "OWNED_SFX_LIBRARY.json");
  try { _ownedLibrary = readJson(file); }
  catch (e) { throw new Error(`gen: cannot load the owned SFX library (${file}): ${e.message}`); }
  return _ownedLibrary;
}
/**
 * Resolve a semantic cue role to an approved cue name for the active style profile.
 * Fails closed: an unbound role throws at plan time rather than silently falling back to some other
 * cue, because a silent fallback invents an editorial decision nobody made.
 */
function cue(role){
  const lib = ownedSfxLibrary();
  const bindings = lib.roleBindings || {};
  const profileId = (typeof STYLE_PROFILE_ID !== "undefined" && STYLE_PROFILE_ID) || process.env.STYLE_PROFILE || "";
  const resolved = (bindings._perProfile?.[profileId] || {})[role] ?? (bindings._default || {})[role];
  if (!resolved) {
    const unbound = lib.unboundRoles?.[role];
    throw new Error(
      `gen: SFX role ${JSON.stringify(role)} is not bound to a cue` +
      (profileId ? ` for style profile ${JSON.stringify(profileId)}` : "") +
      ` in production/OWNED_SFX_LIBRARY.json.` +
      (unbound ? `\n  ${unbound.status}: ${unbound.resolution}` : "") +
      `\n  Bind it under roleBindings, or remove the call site.`);
  }
  assertSfxApproved(resolved);
  return resolved;
}
function assertSfxApproved(name){
  if (!approvedSfxNames().has(name)) {
    throw new Error(`gen: SFX cue "${name}" is not approved in either source -- production/OWNED_SFX_LIBRARY.json (permanent channel cues) or assets/audio/sfx/generated_sfx_manifest.json (this episode's cues). Generate and review it via generate_sfx_ai33.mjs, or add it to the owned library if gen.mjs names it directly.`);
  }
}
function mediaDur(relativeFile){
  const normalized = String(relativeFile || "").replaceAll("\\", "/");
  const f = path.resolve(ROOT, normalized);
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f)) return null;
  if (!_durCache.has(f)) {
    try {
      const v = parseFloat(execFileSync(FFPROBE,
        ["-v","error","-show_entries","format=duration","-of","csv=p=0",f],
        { shell: false, encoding: "utf8" }));
      _durCache.set(f, Number.isFinite(v) && v > 0 ? v : null);
    } catch { _durCache.set(f, null); }
  }
  return _durCache.get(f);
}
function clampBroll(file, want){
  const d = stockDur(file);
  if (d == null) throw new Error("gen: cannot probe b-roll source " + file + " — refusing an unbounded b-roll hold");
  if (want > d - 0.2) {
    console.error("gen: b-roll " + file + " clamped " + want.toFixed(1) + "s -> " + (d-0.2).toFixed(1) + "s (clip is " + d.toFixed(1) + "s)");
    return Math.max(1, d - 0.2);
  }
  return want;
}
function stockEntryType(file){ return /\.(png|jpe?g)$/i.test(file) ? "image" : "video"; }
const IMAGE_BEAT_DUR = 8; // fixed dwell for a still Ken-Burns plate inside a b-roll chain
const BROLL_HOLD_MAX = 7.5; // Keep a safety margin below the 8s hard cap after timeline quantization.

// EPISODE_ID is resolved (env or data.mjs header) and validated by guard_snap.mjs — no
// hardcoded fallback (the stale "EP020" default was a confirmed desync vector).
const EPISODE_ID = process.env.EPISODE_ID;
if (!EPISODE_ID) { console.error("gen: EPISODE_ID unresolved — guard_snap should have set it"); process.exit(2); }
const treatmentIdForMedia = media => media?.treatmentId || (media?.sourceType === "evidence-card" ? "evidence-card" : null);
const cssAttr = value => String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"');
const htmlAttr = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function adaptLegacyTreatment({ treatment, namespace, exportName }) {
  if (treatment.id !== "evidence-card" || exportName !== "renderEvidenceCardHtml" || typeof namespace[exportName] !== "function") return null;
  return {
    TREATMENT_ID: treatment.id,
    PARAMS_SCHEMA: treatment.paramsSchema,
    validateParams(params) {
      const errors = validateEvidenceCardSpec(params, { episode: EPISODE_ID, root: ROOT });
      return { valid: errors.length === 0, errors };
    },
    render({ params, look, beat, canvas }) {
      const beatId = String(beat?.id || "beat");
      const duration = Math.max(0.1, Number(beat?.durationSec) || 0.1);
      const enterDuration = Math.min(0.48, duration * 0.35);
      const exitDuration = Math.min(0.32, duration * 0.3);
      const selector = `.tr-evidence-card[data-beat="${cssAttr(beatId)}"]`;
      const body = namespace[exportName]({ ...params, lookProfile: look }, { id: `evidence-${beatId.replace(/[^a-zA-Z0-9_-]/g, "-")}` });
      const assets = [["still", params?.optionalAssets?.still], ["logo", params?.optionalAssets?.logo]].filter(([, asset]) => asset).map(([role, asset]) => ({
        role,
        file: String(asset.file || "").replaceAll("\\", "/"),
        ...(asset.fileSha256 ? { sha256: String(asset.fileSha256) } : {}),
      }));
      const source = params?.source || params?.sources?.[0] || {};
      const sourceText = [source.name, source.publisher, source.date].map(value => String(value || "").trim()).filter(Boolean);
      return {
        html: `<div class="tr-evidence-card" data-treatment="evidence-card" data-beat="${htmlAttr(beatId)}" data-brand-component-id="source-card" data-brand-component-version="1" style="position:absolute;inset:0;width:${Number(canvas?.width) || 1920}px;height:${Number(canvas?.height) || 1080}px;overflow:hidden">${body}</div>`,
        css: `${selector}{position:absolute;inset:0;overflow:hidden}`,
        timeline: `tl.fromTo(${JSON.stringify(selector)},{opacity:0,scale:.96,y:18},{opacity:1,scale:1,y:0,duration:${enterDuration.toFixed(4)},ease:'power3.out'},t0);tl.to(${JSON.stringify(selector)},{opacity:0,duration:${exitDuration.toFixed(4)},ease:'power2.in'},t0+${Math.max(0, duration - exitDuration).toFixed(4)});`,
        assets,
        qa: { expectText: [...new Set([String(params.claimText || "").trim(), ...sourceText].filter(Boolean))], expectElements: ["evidence-card", "claim", "source"] },
      };
    },
  };
}

const SUBCOMPOSITION_RENDERERS = new Map();
const TREATMENT_REGISTRY = loadTreatmentRegistry(ROOT);
const ATMOSPHERE_TREATMENT = TREATMENT_REGISTRY.treatments.find(treatment => treatment.id === "atmosphere");
if (!ATMOSPHERE_TREATMENT) throw new Error("gen: treatment registry is missing atmosphere");
const ATMOSPHERE_RENDERER = await loadTreatmentRenderer(ROOT, ATMOSPHERE_TREATMENT);
for (const beat of STORYBOARD_BEATS) {
  const treatmentId = treatmentIdForMedia(beat?.media);
  if (!treatmentId || SUBCOMPOSITION_RENDERERS.has(treatmentId)) continue;
  const treatment = resolveTreatment(ROOT, treatmentId, {
    intent: beat?.media?.treatmentRationale || beat?.visual_intent,
    productionClass: beat?.media?.productionClass,
    assetClass: beat?.media?.assetClass || beat?.media?.mediaType,
  });
  if (treatment.renderer.kind !== "subcomposition") continue;
  if (treatment.renderer.active === "legacy") continue;
  if (treatment.renderer.module.startsWith("build/gen.mjs#")) {
    throw new Error(`gen: treatment ${treatment.id} still points at a future legacy renderer (${treatment.renderer.module})`);
  }
  SUBCOMPOSITION_RENDERERS.set(treatment.id, await loadTreatmentRenderer(ROOT, treatment, { adaptLegacy: adaptLegacyTreatment }));
}

const EPISODE_MODE = resolveEpisodeMode(ROOT).mode;
if (EPISODE_MODE === "missing") { console.error("gen: no episode source found (assets/TH.mp4 or assets/TH_Converted.mp3)"); process.exit(2); }
const SLICE_BASENAME = sliceBasename(EPISODE_MODE);
const OUT = path.join(ROOT, "videos", EPISODE_ID, "chapters");
fs.mkdirSync(OUT, { recursive: true });

// ===== BURNED-IN CAPTIONS (production overhaul 2026-07-10) =====
// Retention driver: most viewers watch muted/social-scroll. Prior doctrine shipped SRT as a
// YouTube-sidecar only — never composited into the video itself. Load the episode transcript
// once here; word-level timing lets captions land in perfect sync with the VO (same source
// snap_timestamps.mjs already uses for card timing).
const TRANSCRIPT_WORDS = (() => {
  // 2026-08-07: this built videos/<EP>/build/transcript/TH_Converted.json, which
  // transcribe_aai.mjs has never written (it always emits audio.json -- its header, line 189).
  // Because reset_episode.mjs clears videos/<EP>/ by design, the throw below fired on every
  // freshly reset workspace, i.e. at the start of every episode: `npm run gen` could not
  // succeed. Resolved through the shared resolver so the producer's filename and the consumer's
  // expectation cannot drift apart again.
  const resolved = resolveTranscript(ROOT, EPISODE_ID);
  if (resolved.legacy) console.error(`gen: reading LEGACY transcript ${path.relative(ROOT, resolved.path)} -- re-run npm run transcribe to produce the canonical ${CANONICAL_BASENAME}`);
  const tr = readJson(resolved.path);
  const words = [];
  if (Array.isArray(tr.segments)) {
    for (const seg of tr.segments) for (const w of (seg.words || [])) {
      const text = (w.word || "").trim();
      if (text) words.push({ text, start: w.start, end: w.end });
    }
  } else if (Array.isArray(tr.transcription)) {
    for (const seg of tr.transcription) for (const tok of (seg.tokens || [])) {
      const text = (tok.text || "").trim();
      if (text && !text.startsWith("[")) words.push({ text, start: tok.offsets.from / 1000, end: tok.offsets.to / 1000 });
    }
  }
  return words;
})();
// Chunk words into readable caption cues. Prefers breaking at punctuation (clause/sentence
// boundaries read far better than an arbitrary word-count cutoff — "Not because it isn't
// nutritious—" should end there, not mid-clause), falling back to a natural pause (>=0.4s gap)
// or a length cap (~34 chars / 5 words) when no punctuation break is available.
function captionCues(words) {
  const cues = [];
  let cur = [];
  const flush = () => { if (cur.length) { cues.push({ text: cur.map(w => w.text).join(" "), start: cur[0].start, end: cur[cur.length - 1].end }); cur = []; } };
  const SENTENCE_END = /[.!?]$/;
  const CLAUSE_END = /[,;:—-]$/;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const would = (cur.map(x => x.text).join(" ") + " " + w.text).trim();
    const gap = i > 0 ? w.start - words[i - 1].end : 0;
    if (cur.length && (gap >= 0.4 || would.length > 34 || cur.length >= 5)) flush();
    cur.push(w);
    // Punctuation break: always at sentence end; at a clause mark only once the cue has enough
    // words to be worth its own beat (avoids flushing after every short comma-separated word).
    if (SENTENCE_END.test(w.text) || (CLAUSE_END.test(w.text) && cur.length >= 3)) flush();
  }
  flush();
  return cues;
}
const ALL_CAPTION_CUES = captionCues(TRANSCRIPT_WORDS);
// shared assets live at videos/EP020/{fonts,vendor,assets}; each chapter is chapters/<id>/index.html
const AP = "../../"; // asset prefix from chapters/<id>/index.html

const FPS = LOOK.canvas.fps;
const Q = (t) => Math.round(t * FPS) / FPS; // quantize to frame grid
// TRAIL_OUT (master §4): a card whose exit is snapped to a transcript word END gets +0.5s
// of breathing room past the spoken word. This generator consumes absolute times from
// data.mjs (already snapped via build/tools/snap_timestamps.mjs, which applies the trail to
// snapped `end:` values), so data.mjs authors apply TRAIL_OUT when deriving `end` manually —
// clamped so it never reduces the 0.4s gap to the next card in the same zone/track and
// never exceeds chapter end - 0.05s. No runtime end-derivation happens here.
const TRAIL_OUT = 0.5;
// Derived at runtime from the (guard-verified, transcript-snapped) ITEMS — a hardcoded span
// was an EP020 leftover that silently skewed chapter classification for every later episode.
const ITEMS_SPAN = {
  start: Math.min(...ITEMS.map(i => i.announce)),
  end:   Math.max(...ITEMS.map(i => i.end)),
};

// ---------- shared <head> (fonts, palette, component CSS) ----------
const HEAD = `
<meta charset="utf-8" />
<style>
@font-face{font-family:'${FONT_DISPLAY}';src:url('fonts/SpaceGrotesk-Variable.woff2') format('woff2');font-weight:300 900;font-display:block;}
@font-face{font-family:'${FONT_BODY}';src:url('fonts/DMSans.woff2') format('woff2');font-weight:400 700;font-display:block;}
@font-face{font-family:'${FONT_MONO}';src:url('fonts/SpaceMono-700.ttf') format('truetype');font-weight:700;font-display:block;}
:root{
  /* Palette tokens come from the active channel look. Shared render code uses neutral variable names.
     Contrast checks apply to settled and animated states. */
     opacity sample, not just at rest; the recap-item fade duration was also shortened (see
     RECAP.forEach below) to reduce how much of any future reveal is spent partially transparent. */
  --cream:${LOOK.palette.cream || LOOK.palette.paper || "#FFFFFF"}; --cream2:${LOOK.palette.cream2 || LOOK.palette.paper || "#F1F3F6"}; --butter:${LOOK.palette.butter || LOOK.palette.signal || "#FFC53D"}; --red:${LOOK.palette.red || LOOK.palette.danger || "#A13036"}; --terra:${LOOK.palette.terra || LOOK.palette.danger || "#A13036"};
  --brown:${LOOK.palette.brown || LOOK.palette.ink || "#0E1626"}; --brownmid:${LOOK.palette.brownmid || LOOK.palette.muted || "#5B6472"}; --green:${LOOK.palette.green || LOOK.palette.safe || "#227A50"}; --white:${LOOK.palette.white || LOOK.palette.paper || "#FFFFFF"};
  --canvas-width:${CANVAS_WIDTH}px; --canvas-height:${CANVAS_HEIGHT}px; --look-grade:${LOOK.grade}; --look-grain:${LOOK.grain}; --look-vignette:${LOOK.vignette ? 1 : 0}; --look-texture:${LOOK.textureOverlay};
  --font-display:'${FONT_DISPLAY}'; --font-body:'${FONT_BODY}'; --font-mono:'${FONT_MONO}'; --font-title:'${FONT_TITLE}';
  --glass:rgb(255,255,255);
}
*{box-sizing:border-box;margin:0;padding:0;}
html,body{width:100%;height:100%;overflow:hidden;background:#000;
  font-family:'DM Sans','Space Grotesk',ui-sans-serif,system-ui,sans-serif;}
#stage{position:relative;width:100%;height:100%;overflow:hidden;}
.video-wrapper{position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;}
.video-wrapper video{width:100%;height:100%;object-fit:cover;filter:brightness(.62);}
.card-host{position:absolute;pointer-events:none;overflow:visible;}

/* stock B-roll layer */
.broll-host{position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;z-index:5;}
.broll-host video{width:100%;height:100%;object-fit:cover;}
.broll-tint{display:none;}.broll-card{display:none;}
/* primaryBroll caption — lower-third, no tint on b-roll */
.broll-caption{position:absolute;bottom:230px;left:192px;right:192px;font-family:'DM Sans';font-weight:600;font-size:32px;color:var(--cream);padding:18px 30px;background:rgb(28,16,10);border-left:5px solid var(--butter);}
.card-host .card{position:relative;width:100%;height:100%;}

/* progress rail */
.rail{position:absolute;left:0;bottom:0;width:1920px;height:6px;background:rgba(44,24,16,0.10);z-index:30;}
.rail .fill{position:absolute;left:0;top:0;height:100%;width:1920px;background:linear-gradient(90deg,var(--terra),var(--butter));transform-origin:left center;transform:scaleX(0);}
.rail .knob{position:absolute;top:-4px;left:0;width:14px;height:14px;border-radius:50%;background:var(--terra);box-shadow:0 0 0 3px var(--cream);transform:translateX(0);}

/* === SAFE ZONES (avatar face centered x:580–1340 at 1920) ===
   Top-left: x:60 y:40 max-w:500 — numbers, product images, compact stats
   Bottom strip: y:840+ full width — name plates, sources, storage chips, longer cards
   Nothing wider than 540px in the top half */

/* number callout — top-left corner */
/* subtle broadcast grain — "produced not generated" texture, sits above everything */
.grain{position:fixed;inset:0;z-index:50;pointer-events:none;opacity:0.035;mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");}

.numc{position:absolute;left:192px;top:108px;}
.numc .kick{font-family:'Space Mono';font-weight:700;font-size:24px;letter-spacing:6px;color:var(--white);
  -webkit-text-stroke:1.5px var(--brown);paint-order:stroke fill;}
.numc .big{font-family:'Space Grotesk';font-weight:900;font-size:200px;line-height:0.9;color:var(--white);
  -webkit-text-stroke:4px var(--brown);paint-order:stroke fill;
  font-variant-numeric:tabular-nums;text-shadow:0 10px 40px rgba(0,0,0,0.35);}
.numc .rule{height:7px;width:260px;background:var(--terra);border-radius:4px;margin-top:6px;transform-origin:left center;transform:scaleX(0);}

/* product hero — image top-left, plate in bottom strip */
.phero{position:absolute;left:192px;top:108px;width:500px;height:960px;}
.phero .img{position:absolute;left:0;top:20px;width:380px;height:420px;
  background-position:center;background-repeat:no-repeat;background-size:contain;
  filter:drop-shadow(14px 24px 28px rgba(44,24,16,0.32));}
/* cream backing plate for originals that still have white bg */
.phero .img.needs-plate{background-color:var(--cream);border-radius:18px;padding:16px;
  box-shadow:0 12px 30px rgba(44,24,16,0.15);background-origin:content-box;}
.phero .shadow{position:absolute;left:40px;top:440px;width:300px;height:32px;border-radius:50%;
  background:radial-gradient(ellipse,rgba(44,24,16,0.28),rgba(44,24,16,0));}
.phero .plate{position:absolute;left:-60px;top:490px;width:540px;background:var(--glass);
  border-left:6px solid var(--terra);border-radius:0 14px 14px 0;padding:20px 30px;
  box-shadow:0 14px 36px rgba(44,24,16,0.18);}
.phero .pname{font-family:'Space Grotesk';font-weight:600;font-size:52px;color:var(--brown);line-height:1.02;}
.phero .psub{font-family:'DM Sans';font-weight:400;font-size:26px;color:var(--brownmid);margin-top:6px;}
.phero .pno{position:absolute;right:24px;top:6px;font-family:'Space Grotesk';font-weight:900;
  font-size:100px;color:rgba(200,64,42,0.12);line-height:1;}
.phero.noimg .plate{top:300px;}
.phero.noimg .img,.phero.noimg .shadow{display:none;}

/* source — bottom strip, full width OK (below shoulders) */
.srcc{position:absolute;left:0;bottom:150px;width:1920px;height:130px;background:rgba(255,255,255,.98);
  border-left:7px solid var(--green);padding:20px 50px;
  box-shadow:0 -8px 30px rgba(44,24,16,0.12);}
.srcc .badge{font-family:'Space Mono';font-weight:700;font-size:19px;letter-spacing:3px;color:var(--green);}
.srcc .org{font-family:'DM Sans';font-weight:600;font-size:34px;color:var(--brown);margin-top:4px;}
.srcc .det{font-family:'DM Sans';font-weight:400;font-size:22px;color:var(--brownmid);margin-top:2px;}

/* storage chip — mid-left, above source strip */
.chip{position:absolute;left:192px;top:650px;max-width:520px;background:rgba(200,64,42,0.95);
  border-radius:999px;padding:14px 30px;box-shadow:0 10px 26px rgba(200,64,42,0.3);}
.chip .lbl{font-family:'DM Sans';font-weight:600;font-size:24px;color:#fff;}
.chip .lbl b{font-weight:700;letter-spacing:2px;margin-right:12px;opacity:.85;}

/* stat callout — left side, below product image area */
.statc{position:absolute;left:192px;top:500px;width:480px;background:rgba(244,197,108,0.96);
  border:2px solid var(--terra);border-radius:18px;padding:36px 40px;box-shadow:0 16px 40px rgba(44,24,16,0.22);}
.statc .num{font-family:'Space Grotesk';font-weight:900;font-size:120px;line-height:0.9;color:var(--brown);font-variant-numeric:tabular-nums;}
.statc .num .pre,.statc .num .suf{font-size:60px;vertical-align:top;}
.statc .lbl{font-family:'DM Sans';font-weight:500;font-size:28px;color:var(--brown);margin-top:10px;}

/* full-frame washes */
.full{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;}
.full .clipwipe{position:absolute;inset:0;}
.title-bg{background:var(--butter);}
.title-strip{position:absolute;left:0;top:0;width:1920px;height:16px;background:var(--red);transform-origin:left;}
.title-wrap{padding:0 200px;}
.title-kick{font-family:'Space Mono';font-weight:700;font-size:28px;letter-spacing:8px;color:var(--terra);margin-bottom:24px;}
.title-h{font-family:var(--font-title);font-weight:900;font-size:150px;line-height:0.98;color:var(--brown);letter-spacing:-0.02em;}
.title-h .em{color:var(--terra);}
.title-sub{font-family:'DM Sans';font-weight:400;font-size:40px;color:var(--brownmid);margin-top:36px;}

.sec-bg{background:linear-gradient(135deg,var(--cream) 0%,var(--cream2) 100%);}
.sec-wrap{padding:0 180px;}
.sec-kick{font-family:'Space Mono';font-weight:700;font-size:26px;letter-spacing:7px;color:var(--green);}
.sec-h{font-family:'Space Grotesk';font-weight:600;font-size:110px;color:var(--brown);margin-top:18px;}
.sec-rule{height:10px;width:280px;background:var(--terra);border-radius:5px;margin-top:26px;transform-origin:left center;transform:scaleX(0);}
.sec-chips{display:flex;flex-direction:column;gap:22px;margin-top:48px;}
.sec-chip{font-family:'DM Sans';font-weight:500;font-size:44px;color:var(--brown);display:flex;align-items:center;gap:26px;}
.sec-chip .dot{width:26px;height:26px;border-radius:50%;border:4px solid var(--terra);flex:0 0 auto;}

/* poll */
.poll-bg{background:var(--cream);}
.poll-wrap{padding:0 180px;text-align:center;align-items:center;}
.poll-kick{font-family:'Space Mono';font-weight:700;font-size:26px;letter-spacing:7px;color:var(--terra);}
.poll-q{font-family:'Space Grotesk';font-weight:600;font-size:88px;color:var(--brown);margin-top:20px;line-height:1.05;}
.poll-opts{display:flex;justify-content:center;gap:40px;margin-top:60px;}
.poll-opt{font-family:'Space Grotesk';font-weight:600;font-size:56px;color:var(--terra);
  background:var(--white);border:3px solid var(--terra);border-radius:20px;padding:30px 60px;
  box-shadow:0 16px 40px rgba(44,24,16,0.14);}
.poll-foot{font-family:'DM Sans';font-weight:400;font-size:34px;color:var(--brownmid);margin-top:54px;}

/* recap */
.recap-bg{background:linear-gradient(135deg,var(--cream) 0%,var(--cream2) 100%);}
.sec-wash{background:linear-gradient(120deg,rgba(244,240,232,0.97) 0%,rgba(244,240,232,0.90) 45%,rgba(244,240,232,0.62) 100%);}
.recap-wrap{padding:70px 140px;justify-content:flex-start;}
.recap-title{font-family:'Space Grotesk';font-weight:900;font-size:84px;color:var(--brown);margin-bottom:30px;}
.recap-title em{color:var(--terra);}
.recap-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px 70px;}
.recap-item{display:flex;align-items:center;gap:22px;font-family:'DM Sans';font-weight:600;font-size:40px;color:var(--brown);}
.recap-item .rn{font-family:'Space Grotesk';font-weight:900;font-size:48px;color:var(--terra);width:64px;text-align:right;}
.recap-item .rt{width:64px;height:64px;border-radius:12px;background:var(--cream2) center/contain no-repeat;border:2px solid rgba(200,64,42,0.3);flex:0 0 auto;}

/* disclaimer */
.disc{position:absolute;left:0;bottom:150px;width:1920px;text-align:center;}
.disc .box{display:inline-block;background:rgba(44,24,16,0.82);border-radius:14px;padding:18px 40px;}
.disc .t{font-family:'DM Sans';font-weight:400;font-size:26px;color:var(--cream);letter-spacing:0.3px;}

/* outro */
.outro-bg{background:var(--brown);}
.outro-wrap{text-align:center;align-items:center;padding:0 200px;}
.outro-line{font-family:'Space Grotesk';font-weight:600;font-size:96px;color:var(--cream);}
.outro-mark{font-family:'DM Sans';font-weight:600;font-size:34px;letter-spacing:14px;color:var(--butter);margin-top:40px;}
.outro-rule{height:4px;width:300px;background:var(--terra);margin:30px auto 0;transform-origin:left center;transform:scaleX(0);}

/* promises — bottom-left, below shoulders */
.prom{position:absolute;left:192px;bottom:150px;width:700px;background:rgba(255,255,255,.98);
  border-radius:18px;padding:30px 38px;border-left:7px solid var(--butter);box-shadow:0 16px 40px rgba(44,24,16,0.18);}
.prom .h{font-family:'Space Grotesk';font-weight:600;font-size:42px;color:var(--brown);}
.prom .row{display:flex;align-items:center;gap:18px;margin-top:18px;font-family:'DM Sans';font-weight:500;font-size:28px;color:var(--brown);}
.prom .row .k{font-family:'Space Grotesk';font-weight:900;font-size:46px;color:var(--terra);min-width:110px;flex:0 0 auto;}
.prom .foot{font-family:'DM Sans';font-weight:600;font-size:24px;color:var(--green);margin-top:20px;letter-spacing:1px;}

/* hook stat — bottom-left, below shoulders */
.hook{position:absolute;left:192px;bottom:150px;width:700px;background:rgba(255,255,255,.98);
  border-radius:18px;padding:34px 44px;border-left:7px solid var(--green);box-shadow:0 16px 40px rgba(44,24,16,0.18);}
.hook .badge{font-family:'DM Sans';font-weight:600;font-size:22px;letter-spacing:4px;color:var(--green);}
.hook .line{font-family:'Space Grotesk';font-weight:600;font-size:38px;color:var(--brown);margin-top:12px;line-height:1.1;}
.hook .note{font-family:'DM Sans';font-weight:400;font-size:26px;color:var(--brownmid);margin-top:14px;}
/* Intro card hosts use their real visible panel bounds so pixel QA samples the panel,
   not the underlying full-frame footage. */
.card-host[data-card-id="hook"] .hook,
.card-host[data-card-id="intro_teaser"] .hook,
.card-host[data-card-id="subscribe_ask"] .hook{left:0;bottom:0;width:100%;}
.card-host[data-card-id="ch0_src"] .srcc{left:0;bottom:0;width:100%;}
.card-host[data-card-id="prom"] .prom{left:0;bottom:0;width:100%;}
/* BUG FIX (correction pass 2026-07-12): these five classes are all used as the opaque wash
   layer behind fullWash() full-frame section cards (sec_*, summary, rx/prescription, commentq,
   poll2) — but were shipped as empty stubs (or, for poll-bg, missing entirely), leaving the
   raw TH video showing through undimmed behind dark-brown text (confirmed via ground-truth
   hyperframes snapshot on ch9 t=123.5s/150.94s — the exact "text_occluded" gate failures).
   Every fullWash cls now gets a real cream wash matching .sec-wash/.recap-bg. */
/* CONTRAST FIX (2026-07-26, revived GATE 2D). The 0.62 far stop was the defect. These cards centre
   wide text (padding 0 180px => glyphs span ~9%-91% of frame width), so text DOES sit in the far
   stop. Over dark footage 0.62 cream blends to #979590, and the measured failures were exactly that:
   summary/rx #227A50 at 1.77:1 and poll #5B6472 at 2.00:1, against a 3:1 large-text floor. The
   colours were never wrong -- the wash was too transparent where text lands, so the background was
   nondeterministic (it depended on the b-roll underneath).
   Floor raised 0.62 -> 0.90. Worst case (over pure black) is now #DCD8D1, giving green 3.72:1,
   brownmid 4.21:1, brown 12.72:1, terra 3.19:1 -- every brand colour clears 3:1 over ANY footage.
   A directional falloff is retained (0.97 -> 0.90) so the wash still reads as a wash. These three are
   stop-and-read cards; legibility outranks decorative media bleed here. Media remains fully visible
   on the no-text full-frame types (hookmedia, sbmedia, broll-tint), which is where it belongs. */
.sec-summ{background:linear-gradient(120deg,rgba(244,240,232,0.97) 0%,rgba(244,240,232,0.93) 45%,rgba(244,240,232,0.90) 100%);}
.sec-presc{background:linear-gradient(120deg,rgba(244,240,232,0.97) 0%,rgba(244,240,232,0.93) 45%,rgba(244,240,232,0.90) 100%);}
.commentq-wash{background:linear-gradient(120deg,rgba(244,240,232,0.97) 0%,rgba(244,240,232,0.93) 45%,rgba(244,240,232,0.90) 100%);}
.poll-bg{background:linear-gradient(120deg,rgba(244,240,232,0.97) 0%,rgba(244,240,232,0.93) 45%,rgba(244,240,232,0.90) 100%);}
.like-cta{}

/* full-frame stat takeover (fullStat items) — host hidden, dark bg, massive number */
.statc-full{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--brown);text-align:center;padding:0 140px;}
.statc-full .num{font-family:'Space Grotesk';font-weight:900;font-size:280px;line-height:0.9;color:var(--butter);font-variant-numeric:tabular-nums;}
.statc-full .num .pre{font-size:140px;vertical-align:top;color:var(--butter);}
.statc-full .num .suf{font-size:120px;vertical-align:top;color:var(--terra);}
.statc-full .lbl{font-family:'DM Sans';font-weight:500;font-size:40px;color:var(--cream);margin-top:32px;max-width:1200px;line-height:1.3;}

/* item full-screen takeover (default per-item card, production overhaul 2026-07-10) —
   image + name + stat/store + source, all in one host over a branded wash on top of the
   item's own B-roll (its own <video> host sits directly behind, see tkobr in gen.mjs). */
.itemtko{position:absolute;inset:0;background:linear-gradient(180deg,rgba(44,24,16,0.55) 0%,rgba(44,24,16,0.82) 100%);}
.itemtko .tko-wash{position:absolute;inset:0;background:radial-gradient(ellipse at 30% 45%,rgba(44,24,16,0.55) 0%,rgba(44,24,16,0.92) 75%);}
.itemtko .tko-pno{position:absolute;top:108px;left:192px;font-family:'Space Grotesk';font-weight:900;font-size:64px;color:var(--white);
  -webkit-text-stroke:3px var(--brown);paint-order:stroke fill;text-shadow:0 4px 20px rgba(0,0,0,0.4);}
.itemtko .tko-img{position:absolute;right:192px;top:140px;width:640px;height:640px;background-position:center;background-size:contain;background-repeat:no-repeat;filter:drop-shadow(0 30px 50px rgba(0,0,0,0.5));}
.itemtko .tko-name{position:absolute;left:192px;top:200px;max-width:900px;}
.itemtko .tko-logo{height:64px;max-width:220px;object-fit:contain;display:block;margin-bottom:14px;background:var(--cream);border-radius:10px;padding:8px 14px;box-shadow:0 6px 18px rgba(0,0,0,0.35);}
.itemtko .tko-title{font-family:'Space Grotesk';font-weight:900;font-size:76px;color:var(--white);line-height:1.02;
  -webkit-text-stroke:2.5px var(--brown);paint-order:stroke fill;}
.itemtko .tko-sub{font-family:'DM Sans';font-weight:700;font-size:32px;color:var(--white);margin-top:16px;
  -webkit-text-stroke:1.5px var(--brown);paint-order:stroke fill;}
.itemtko .tko-stat{position:absolute;left:192px;bottom:200px;max-width:900px;}
.itemtko .tko-stat .num{font-family:'Space Grotesk';font-weight:900;font-size:150px;line-height:0.9;color:var(--white);
  -webkit-text-stroke:4px var(--brown);paint-order:stroke fill;font-variant-numeric:tabular-nums;}
.itemtko .tko-stat .num .pre{font-size:80px;vertical-align:top;}
.itemtko .tko-stat .num .suf{font-size:70px;vertical-align:top;color:var(--terra);}
.itemtko .tko-stat .lbl{font-family:'DM Sans';font-weight:500;font-size:30px;color:var(--cream);margin-top:14px;line-height:1.3;}
.itemtko .tko-store{position:absolute;left:192px;bottom:200px;max-width:820px;background:var(--glass);border-radius:14px;padding:24px 32px;border-left:6px solid var(--butter);font-family:'DM Sans';font-weight:500;font-size:30px;color:var(--brown);}
.itemtko .tko-store b{font-family:'Space Mono';font-weight:700;letter-spacing:2px;color:var(--terra);margin-right:12px;}
.itemtko .tko-src{position:absolute;left:192px;bottom:150px;font-family:'DM Sans';font-weight:400;font-size:24px;color:var(--cream);opacity:0.98;background:rgba(44,24,16,.78);padding:8px 14px;border-radius:8px;}
.itemtko .tko-store{background:rgba(44,24,16,.78);padding:8px 14px;border-radius:8px;color:var(--cream);}
.itemtko .tko-src .badge{font-family:'Space Mono';font-weight:700;font-size:18px;letter-spacing:3px;color:var(--butter);margin-right:10px;}

/* burned-in captions (production overhaul 2026-07-10) — fixed strip at the very bottom, semi-
   opaque pill so it reads over ANY background (takeover, TH, b-roll) without per-card contrast
   tuning. Sits above all cards, below the grain texture. */
.cc-bar{position:absolute;left:0;right:0;bottom:0;height:64px;z-index:45;display:flex;align-items:center;justify-content:center;pointer-events:none;background:rgba(0,0,0,.36);}
.cc-text{background:rgb(8,5,4);color:#FFFFFF;font-family:'DM Sans';font-weight:700;font-size:30px;padding:6px 24px;border-radius:8px;max-width:1700px;text-align:center;line-height:1.15;}

/* primary b-roll caption — lower-third text over pure footage */
.broll-caption{position:absolute;bottom:230px;left:192px;right:192px;font-family:'DM Sans';font-weight:600;font-size:34px;color:var(--cream);padding:20px 34px;background:rgb(28,16,10);border-left:6px solid var(--butter);}
</style>`.replaceAll("'Space Grotesk'", `'${FONT_DISPLAY}'`).replaceAll("'DM Sans'", `'${FONT_BODY}'`).replaceAll("'Space Mono'", `'${FONT_MONO}'`).replaceAll("1920px", `${CANVAS_WIDTH}px`).replaceAll("1080px", `${CANVAS_HEIGHT}px`);

// ---------- helpers to emit a card-host + collect timeline JS ----------
function esc(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}

const DESIGNED_HOLD_MAX = 12; // stays comfortably under audit_layout.mjs's 14s soft-WARN; module-scope so it's initialized before any per-chapter branch (e.g. ch0_intro's hook cards) can call emitDesignedCard

function declaredTreatmentStrings(value, into = new Set()) {
  if (typeof value === "string" && value.trim()) into.add(value.trim().replaceAll("\\", "/"));
  else if (Array.isArray(value)) value.forEach(item => declaredTreatmentStrings(item, into));
  else if (value && typeof value === "object") Object.values(value).forEach(item => declaredTreatmentStrings(item, into));
  return into;
}

function verifyTreatmentAssets(fragment, { treatmentId, beatId, params, media }) {
  const declared = declaredTreatmentStrings([params, media]);
  return fragment.assets.map(asset => {
    const relative = String(asset.file || "").replaceAll("\\", "/");
    if (!declared.has(relative)) throw new Error(`gen: treatment ${treatmentId} beat ${beatId} returned undeclared asset ${relative}`);
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) throw new Error(`gen: treatment ${treatmentId} beat ${beatId} returned unsafe asset ${relative}`);
    const file = path.resolve(ROOT, ...relative.split("/"));
    if (!file.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`gen: treatment ${treatmentId} beat ${beatId} asset is missing: ${relative}`);
    if (asset.sha256) {
      const observed = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      if (!/^[a-f0-9]{64}$/i.test(asset.sha256) || observed !== asset.sha256.toLowerCase()) throw new Error(`gen: treatment ${treatmentId} beat ${beatId} asset hash mismatch: ${relative}`);
    }
    return { ...asset, file: relative };
  });
}

// Transition accents and authored overlays are exclusively storyboard decisions. This engine
// never derives them from chapter identity, item count, index position, or random selection.

export function buildChapter(ch){
  const { id, start, end } = ch;
  const dur = Q(end - start);
  const rel = (abs) => Q(Math.max(0, abs - start));
  const chDir = path.join(OUT, id);
  fs.mkdirSync(chDir, { recursive: true });
  const hosts = [];   // html strings
  const treatmentMedia = []; // framework-owned media lifted out of timed treatment hosts
  const tlines = [];  // timeline js lines
  const catalogEmissions = [];
  const treatmentCss = [];
  let stagedTreatmentVendors = null;
  let treatmentHead = "";
  const emittedLookLayers = new Set();
  const ensureTreatmentVendors = () => {
    if (!stagedTreatmentVendors) {
      stagedTreatmentVendors = stageTreatmentVendors(ROOT, chDir);
      treatmentHead = treatmentVendorHead(stagedTreatmentVendors);
    }
    return stagedTreatmentVendors;
  };
  let z = 10;
  // Bounded so per-card z-index never climbs into fixed chrome z-bands (.cc-bar=45, .grain=50,
  // fixed chrome bands) — an unbounded counter across a long chapter (many cards) previously exceeded
  // 45, putting late cards above captions and causing text_occluded failures (ch9 root cause).
  function nextZ(){ const v = 10 + ((z - 10) % 30); z++; return v; }
  const isItemsChapter = end > ITEMS_SPAN.start && start < ITEMS_SPAN.end;
  // Chapter-role detection uses chapter identity and selected grammar, never episode numbering.
  // Chapter indexes can shift with script structure, so infer the current episode's boundaries.
  const isIntroChapter = /^ch0(_|$)/.test(id) || /_intro$/.test(id);

  for (const decision of STORYBOARD_DOC.clipUseDecisions || []) {
    if (decision.renderPlacement !== "audio-allocation") continue;
    const start = Number(decision.used?.startSec), end = Number(decision.used?.endSec);
    const overlapStart = Math.max(start, ch.start), overlapEnd = Math.min(end, ch.end);
    if (overlapEnd > overlapStart) emitSourceCreditChip(hosts, tlines, `audio_credit_${String(decision.id).replace(/[^a-z0-9_-]/gi, "_")}`, rel(overlapStart), overlapEnd - overlapStart, decision.credit.text, { entire: true, position: decision.credit.position });
  }

  for (const renderWindow of buildSotRenderWindows(SOT_BEATS, { chapterStartSec: ch.start, chapterEndSec: ch.end })) {
    const sot = renderWindow.clip, start = rel(renderWindow.startSec), span = Q(renderWindow.durationSec), safeId = `sot_${String(sot.id).replace(/[^a-z0-9_-]/gi, "_")}`;
    if (sot.visualMode === "source-footage") {
      const asset = String(sot.file).replaceAll("\\", "/");
      const sourceDuration = mediaDur(asset);
      const sourceOffset = renderWindow.sourceOffsetSec;
      if (path.isAbsolute(asset) || asset.includes("..") || !fs.existsSync(path.join(ROOT, asset)) || sourceDuration == null || !Number.isFinite(sourceOffset) || sourceOffset < 0 || sourceOffset + span > sourceDuration + 0.05) throw new Error(`locked SOT ${sot.id} source footage is missing, unsafe, or shorter than its selected local file window`);
      hosts.push(`<video id="${safeId}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(sot.id)}" data-credit-required="true" data-credit-for="${esc(safeId)}" data-credit-audio-policy="stripped" src="${esc(asset)}" muted playsinline data-start="${start.toFixed(4)}" data-duration="${span.toFixed(4)}" data-media-offset="${sourceOffset.toFixed(3)}" data-track-index="72" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(asset)};z-index:38;"></video>`);
    } else {
      const source = esc(sot.source?.owner || sot.source?.title || sot.speakerRole);
      const quote = esc(sot.transcript || sot.narrationQuote || "");
      hosts.push(`<div id="${safeId}" class="clip" data-storyboard-beat="${esc(sot.id)}" data-start="${start.toFixed(4)}" data-duration="${span.toFixed(4)}" data-track-index="72" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(120deg,rgba(9,18,26,.92),rgba(20,35,47,.84));z-index:38;padding:140px 220px;box-sizing:border-box;text-align:center;"><div style="max-width:1400px;color:#f7f3e9;font-family:var(--font-display);font-size:50px;line-height:1.2;font-weight:600;">“${quote}”<div style="margin-top:30px;font-family:var(--font-body);font-size:24px;letter-spacing:.12em;text-transform:uppercase;opacity:.78;">${esc(sot.speakerRole)} · ${source}</div></div></div>`);
    }
    if (!renderWindow.creditOverlay?.visible || renderWindow.credit !== renderWindow.creditOverlay.text) throw new Error(`locked SOT ${sot.id} has no bound on-screen credit overlay`);
    emitSourceCreditChip(hosts, tlines, `${safeId}_credit`, start, span, renderWindow.credit, { entire: true, position: renderWindow.creditOverlay.position, creditFor:safeId });
  }

  // host helper: visible window [enter, enter+vis]; fades handled in tl
  function host(cid, enter, vis, bounds, inner, trackOverride){
    // derive z-track from card-id prefix so simultaneous overlays never share a track
    let track = 2;
    if(/^ph/.test(cid)) track=3;
    else if(/^src/.test(cid)) track=4;
    else if(/^store/.test(cid)) track=5;
    else if(/^stat2/.test(cid)) track=8;
    else if(/^stat/.test(cid)) track=6;
    else if(/^story/.test(cid)) track=7;
    // BUG FIX (2026-07-20): the 6th param used to be a documented dead no-op (`_ignored`).
    // ch0_intro's hook cards (title/hook/intro_teaser/subscribe_ask/ch0_stat/ch0_src/prom)
    // all fall through to the default track=2 -- same track as the hookmedia_N backdrop
    // b-roll chain, which is pushed with a hardcoded data-track-index="2" bypassing host()
    // entirely. In every OTHER chapter this default is safe (these card types render
    // sequentially, never simultaneously with anything else on track 2), but ch0_intro runs
    // a continuous track-2 backdrop underneath its cards, so an explicit override is needed
    // there specifically. Repurposed the param rather than adding a new one.
    if (trackOverride != null) track = trackOverride;
    // num*, full-frame washes, title/hook/prom/poll/summary/disc/rx/recap/poll2/outro → track 2 (time-exclusive)
    // Clamp every card window inside the chapter (end - 0.05s) — warped/authored SPECIAL
    // windows must never overrun the chapter cut (audit OVERRUN would FAIL the episode).
    const e = Q(enter), d = Q(Math.min(vis, Math.max(0.5, dur - enter - 0.05)));
    hosts.push(`<div class="card-host clip" data-card-id="${cid}" data-start="${e.toFixed(4)}" data-duration="${d.toFixed(4)}" data-track-index="${track}" data-layout-allow-occlusion="true" style="left:${bounds.l}px;top:${bounds.t}px;width:${bounds.w}px;height:${bounds.h}px;z-index:${nextZ()};visibility:hidden;opacity:0;">${inner}</div>`);
    return { sel:`.card-host[data-card-id="${cid}"]`, csel:`.card[data-card-id="${cid}"]`, e, d };
  }
  // standard fade-in/out lifecycle for a host
  // NOTE: no explicit visibility tl.set() — host()'s element carries class="clip", so the
  // framework auto-manages visibility from data-start/data-duration; animating it ourselves is
  // an illegal double-drive the StaticGuard flags (confirmed root cause of the itemTakeover
  // card-invisibility bug this correction pass — same pattern, fixed here for every other card
  // type that shares this helper). Hard-kill opacity at the window's true end for safety against
  // non-linear seeking.
  function life(h, fadeIn=0.4, fadeOut=0.4){
    tlines.push(`tl.fromTo('${h.sel}',{opacity:0},{opacity:1,duration:${fadeIn},ease:'power2.out'},${h.e.toFixed(4)});`);
    const out = Q(h.e + h.d - fadeOut);
    tlines.push(`tl.to('${h.sel}',{opacity:0,duration:${fadeOut},ease:'power2.in'},${out.toFixed(4)});`);
    tlines.push(`tl.set('${h.sel}',{opacity:0},${Q(h.e+h.d).toFixed(4)});`);
  }
  const A = (t)=>Q(t).toFixed(4); // absolute->rel already applied before calling

  function emitBeatLookLayer({ id: hostId, beat, media = {}, cursor, dur: beatDur, track = 70 }) {
    const beatId = String(beat?.id || hostId);
    if (emittedLookLayers.has(beatId)) return;
    emittedLookLayers.add(beatId);
    const treatmentId = treatmentIdForMedia(media);
    const params = media?.sourceType === "evidence-card" ? media.evidenceCardSpec || {} : media?.treatmentParams || {};
    const beatInput = {
      id: beatId,
      startSec: cursor,
      endSec: Q(cursor + beatDur),
      durationSec: beatDur,
      narrationText: String(beat?.narrationText || beat?.cue || beat?.visual_intent || ""),
      treatmentId,
      productionClass: media?.productionClass,
      mediaType: media?.mediaType,
      sourceType: media?.sourceType,
      intent: media?.treatmentRationale || beat?.visual_intent,
    };
    const layer = resolveLookLayer(LOOK, beatInput, {}, params);
    const beatSelector = `.storyboard-media[data-storyboard-beat="${cssAttr(beatId)}"]`;
    if (layer.grade) {
      treatmentCss.push(`${beatSelector}:not([data-designed-scene="true"]){filter:${layer.grade}}${beatSelector} :is(img,video,canvas,[data-role="background"],[data-role="map"]){filter:${layer.grade}}`);
    }
    if (!layer.effects.length) return;
    const effectParams = {
      seed: beatId,
      effects: Object.fromEntries(layer.effects.map(effect => [effect.id, effect.intensity])),
      particleCount: layer.effects.find(effect => effect.id === "particles")?.params?.count || 7,
    };
    const fragment = renderTreatmentFragment(ATMOSPHERE_RENDERER, {
      params: effectParams,
      look: LOOK,
      media,
      beat: beatInput,
      canvas: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT, fps: FPS },
    });
    if (fragment.css.trim()) treatmentCss.push(fragment.css);
    const textFirst = new Set(["evidence-card", "callout", "chart", "stat-callout", "comparison", "diagram", "designed-scene"]);
    const layerZ = textFirst.has(treatmentId) ? 5 : 7;
    hosts.push(`<div id="${hostId}_atmosphere" class="clip treatment-atmosphere" data-atmosphere-for="${esc(beatId)}" data-start="${cursor.toFixed(4)}" data-duration="${beatDur.toFixed(4)}" data-track-index="${track}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;z-index:${layerZ};pointer-events:none;">${fragment.html}</div>`);
    tlines.push(`{const t0=${cursor.toFixed(4)};${fragment.timeline}\n}`);
  }

  function emitRegisteredSubcomposition({ id, beat, media, cursor, dur, track = 2 }) {
    emitBeatLookLayer({ id, beat, media, cursor, dur, track: 70 + track });
    const treatmentId = treatmentIdForMedia(media);
    if (!treatmentId) return false;
    const registered = resolveTreatment(ROOT, treatmentId, {
      intent: media?.treatmentRationale || beat?.visual_intent,
      productionClass: media?.productionClass,
      assetClass: media?.assetClass || media?.mediaType,
    });
    if (registered.renderer.kind !== "subcomposition") return false;
    if (registered.renderer.active === "legacy") return false;
    const loaded = SUBCOMPOSITION_RENDERERS.get(registered.id);
    if (!loaded) throw new Error(`gen: treatment ${registered.id} beat ${beat?.id || "unknown"} has no loaded renderer`);
    if (media?.qaProfileId && media.qaProfileId !== registered.qaProfile) {
      throw new Error(`gen: treatment ${registered.id} beat ${beat?.id || "unknown"} qaProfileId ${media.qaProfileId} does not match registry ${registered.qaProfile}`);
    }
    const params = media?.sourceType === "evidence-card" ? media.evidenceCardSpec : (media?.treatmentParams || {});
    const beatInput = {
      id: String(beat?.id || id),
      startSec: cursor,
      endSec: Q(cursor + dur),
      durationSec: dur,
      narrationText: String(beat?.narrationText || beat?.cue || beat?.visual_intent || ""),
    };
    let fragment = renderTreatmentFragment(loaded, { params, look: LOOK, media, beat: beatInput, canvas: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT, fps: FPS } });
    fragment.assets = verifyTreatmentAssets(fragment, { treatmentId: registered.id, beatId: beatInput.id, params, media });
    if (registered.id !== "evidence-card") {
      ensureTreatmentVendors();
      fragment = stageTreatmentFragmentAssets(ROOT, chDir, registered.id, fragment);
    }
    const lifted = hoistTreatmentTimedMedia(registered.id, fragment, { startSec: cursor, durationSec: dur, trackIndex: 80 });
    fragment = lifted.fragment;
    if (lifted.mediaHtml) treatmentMedia.push(lifted.mediaHtml);
    const treatmentAttrs = treatmentMarkupAttributes(registered, LOOK, {
      ...media,
      qaProfileId: registered.qaProfile,
      treatmentParams: params,
      treatmentAssets: fragment.assets,
      treatmentQa: fragment.qa,
    });
    if (fragment.css.trim()) treatmentCss.push(fragment.css);
    hosts.push(`<div id="${id}" class="card-host clip storyboard-media" data-card-id="${id}" data-storyboard-media="true" data-designed-scene="true" data-storyboard-beat="${esc(beatInput.id)}" ${treatmentAttrs} data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="${track}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;z-index:6;">${fragment.html}</div>`);
    tlines.push(`{const t0=${cursor.toFixed(4)};${fragment.timeline}\n}`);
    return true;
  }

  function emitCatalogTransitionOverlays() {
    const overlayIds = new Set(["directional-wipe", "fade-through", "light-sweep-pass"]);
    const transitionIds = new Set(["cut-the-curve", "match-cut", "text-match-cut", ...overlayIds]);
    for (const beat of STORYBOARD_BEATS) {
      const selection = beat.transition || beat.media?.transition || null;
      const transitionId = String(selection?.treatmentId || selection?.kind || beat.media?.transitionTreatmentId || "").toLowerCase();
      if (!transitionIds.has(transitionId)) continue;
      const params = selection?.params || beat.media?.catalogTransitionParamsById?.[transitionId];
      const seam = params?.seam || {};
      const incoming = STORYBOARD_BEATS.find(row => row.id === seam.incomingBeatId);
      const outgoing = STORYBOARD_BEATS.find(row => row.id === seam.outgoingBeatId);
      if (!incoming || !outgoing || STORYBOARD_BEATS.indexOf(outgoing) !== STORYBOARD_BEATS.indexOf(incoming) + 1) {
        throw new Error(`gen: ${transitionId} on beat ${beat.id} does not bind the exact adjacent storyboard beats`);
      }
      const boundary = Number(incoming.timelineEndSec);
      if (!Number.isFinite(boundary) || Math.abs(Number(outgoing.timelineStartSec) - boundary) > 0.05) throw new Error(`gen: ${transitionId} seam ${incoming.id} -> ${outgoing.id} is not an adjacent locked boundary`);
      const windowSec = Number(seam.transitionWindowSec);
      if (!Number.isFinite(windowSec) || windowSec < 0.25 || windowSec > 0.8) throw new Error(`gen: ${transitionId} has an invalid transition window`);
      const absStart = boundary - windowSec / 2;
      const absEnd = boundary + windowSec / 2;
      if (absStart < ch.start - 0.001 || absEnd > ch.end + 0.001) continue;
      const marker = `data-storyboard-beat="${esc(outgoing.id)}"`;
      const hostIndex = hosts.findIndex(html => html.includes(marker));
      if (hostIndex < 0) throw new Error(`gen: ${transitionId} has no rendered outgoing clip for ${outgoing.id}`);
      const transitionAttrs = `${marker} data-transition-treatment="${esc(transitionId)}" data-transition-match-axis="${esc(seam.matchAxis)}" data-transition-window-sec="${windowSec.toFixed(3)}"`;
      hosts[hostIndex] = hosts[hostIndex].replace(marker, transitionAttrs);
      if (!overlayIds.has(transitionId)) continue; // cuts/match-cuts stay cuts; alignment is audited above.
      const registered = resolveTreatment(ROOT, transitionId, { channel: beat.channel });
      const loaded = SUBCOMPOSITION_RENDERERS.get(transitionId);
      if (!registered || !loaded) throw new Error(`gen: ${transitionId} has no active renderer`);
      const cursor = rel(absStart), dur = Q(absEnd - absStart);
      const beatInput = { id: `seam-${incoming.id}-${outgoing.id}`, startSec: cursor, endSec: Q(cursor + dur), durationSec: dur };
      let fragment = renderTreatmentFragment(loaded, { params, look: LOOK, media: { mediaType: "transition", treatmentId: transitionId }, beat: beatInput, canvas: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT, fps: FPS } });
      fragment.assets = verifyTreatmentAssets(fragment, { treatmentId: transitionId, beatId: beatInput.id, params, media: {} });
      fragment = stageTreatmentFragmentAssets(ROOT, chDir, transitionId, fragment);
      const attrs = treatmentMarkupAttributes(registered, LOOK, { treatmentParams: params, treatmentAssets: fragment.assets, treatmentQa: fragment.qa, qaProfileId: registered.qaProfile });
      if (fragment.css.trim()) treatmentCss.push(fragment.css);
      hosts.push(`<div id="seam_${esc(incoming.id)}_${esc(outgoing.id)}" class="clip catalog-seam-overlay" data-transition-treatment="${esc(transitionId)}" data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="90" ${attrs} style="position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;z-index:90;pointer-events:none;">${fragment.html}</div>`);
      tlines.push(`{const t0=${cursor.toFixed(4)};${fragment.timeline}\n}`);
    }
  }

  // ===== INTRO chapter =====
  if(isIntroChapter){
    // Hook delivery follows the same asset-only contract as item delivery.  The
    // retired introseg path converted storyboard notes into a sequence of cards;
    // an opening must show its actual evidence, map, source capture, chart, image,
    // or footage — never merely announce "cold open" or describe the planned shot.
    // FLAT-BEAT-PER-ALLOCATION HOOK SCHEDULE (2026-07-19 — see STORYBOARD_ITEMS comment and
    // PIPELINE_STATE.md "S22 beat-consumption mismatch"). The old path read ONLY beat.segments[]
    // (a one-beat-with-internal-segments convention this pipeline no longer produces) and divided
    // a hardcoded [60.8s,107.6s] window equally among whatever it found. Every hook_*/
    // subscribe_ask beat already carries its own real, independently-reviewed
    // timelineStartSec/timelineEndSec spanning the FULL hook (0s through its own natural end) —
    // render each at its own real time instead.
    const hookBeats = STORYBOARD_BEATS.filter(b => /^(hook_|subscribe_ask)/.test(b.id || "")).sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    if (!hookBeats.length) throw new Error("hook storyboard supplies no hook_*/subscribe_ask beats — add distinct concrete assets rather than metadata cards");
    const hookVisualFiles = hookBeats.map(b => b.media?.file).filter(Boolean).map(f => String(f).replaceAll("\\", "/"));
    const repeatedHookVisuals = hookVisualFiles.filter((file, index) => hookVisualFiles.indexOf(file) !== index);
    if (repeatedHookVisuals.length) throw new Error(`hook storyboard repeats exact visual file(s): ${[...new Set(repeatedHookVisuals)].join(", ")}`);
    for (const [i, b] of hookBeats.entries()) {
      const media = b.media || {};
      const rawStart = Number(b.timelineStartSec), rawEnd = Number(b.timelineEndSec);
      const hookCursor = rel(rawStart);
      // BUG FIX (2026-07-20): hook beats are always exactly contiguous in the storyboard (each
      // beat's start === the previous beat's end), but independently Q()-quantizing this beat's
      // own raw (end-start) difference can round to a different frame than the NEXT beat's own
      // independently-anchored rel(rawStart) -- two mathematically-equal floats (this beat's raw
      // end === next beat's raw start) can round to different frames near a .5-frame boundary
      // (e.g. raw 8.62 alone rounds down to 8.60, while raw 8.62-7.38=1.24 rounds to a duration
      // that places the end at 8.64) -- a false 1-frame overlap `hyperframes check` then hard-
      // fails on. (An earlier attempt chained cursors additively across the whole sequence instead
      // -- that self-corrects nothing and accumulates ~half-a-frame of rounding error per beat,
      // eventually overrunning the chapter boundary itself; every cursor below stays independently
      // anchored to its own true absolute time, never derived from a running sum.) Fix: when the
      // next beat is genuinely contiguous, derive THIS beat's duration as the gap between the two
      // independently-anchored cursors, so they can never disagree; otherwise (a real gap, or the
      // last beat) fall back to the original Q(rawEnd-rawStart).
      const nextB = hookBeats[i + 1];
      const nextContiguous = nextB && Math.abs(Number(nextB.timelineStartSec) - rawEnd) < 1e-6;
      const hookDur = nextContiguous ? Q(rel(Number(nextB.timelineStartSec)) - hookCursor) : Q(rawEnd - rawStart);
      if (hookDur < 0.3) continue;
      const id = `hookmedia_${i}`;
      if (emitRegisteredSubcomposition({ id, beat: b, media, cursor: hookCursor, dur: hookDur })) continue;
      if (media.sourceType === "designed-scene") {
        emitDesignedCard({id, beatId:b.id, media, cue:b.cue || b.visual_intent || "", rationale:media.designRationale, cardHeadline:media.cardHeadline, cardClaim:media.cardClaim, cursor:hookCursor, dur:hookDur});
        continue;
      }
      if (!media.file) throw new Error(`hook storyboard beat ${b.id} has no media.file and is not a designed-scene beat — metadata cannot be rendered as a card`);
      // BUG FIX (2026-07-20): "\\\\" is a JS string of TWO backslash chars -- Windows paths use
      // ONE, so this replaceAll was a silent no-op and media.file's native backslashes leaked
      // into rendered `url(...)` refs unnormalized. The SAME still ends up referenced elsewhere
      // (e.g. the item's own hero card) via a forward-slash path, so the two literal strings for
      // one identical file registered as "two different images" to the NEAR-DUPE gate, which then
      // pixel-compared them, found MAD 0.0 (byte-identical), and flagged false duplication in
      // every chapter that hit this path (confirmed correct usage already exists two lines below
      // at media.foregroundFile.replaceAll("\\", "/") -- one backslash).
      const sourceAsset = String(media.sourceFile || media.file).replaceAll("\\", "/");
      const asset = renderAssetFile({...media, file: sourceAsset}, b.id);
      if (path.isAbsolute(asset) || asset.includes("..") || !fs.existsSync(path.join(ROOT, asset)))
        throw new Error(`hook storyboard beat ${b.id} asset is missing or unsafe: ${media.file}`);
      const isVideo=/\.(mp4|mov|webm)$/i.test(asset) || media.mediaType === "video";
      if(isVideo) {
        const sourceCredit = sourceCreditText(media, sourceAsset);
        if (isThirdPartyVideo(media, sourceAsset) && !sourceCredit) throw new Error(`hook storyboard beat ${b.id} has third-party footage without its source credit identity`);
        const creditAttrs = sourceCredit ? `data-credit-required="true" data-credit-for="${esc(id)}" data-credit-audio-policy="stripped"` : "";
        const wash = framingBackdrop({id, asset, start: hookCursor, dur: hookDur, track: 2, zIndex: 5});
        if (wash) hosts.push(wash);
        hosts.push(`<video id="${id}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(b.id)}" ${creditAttrs} src="${esc(asset)}" muted playsinline data-start="${hookCursor.toFixed(4)}" data-duration="${hookDur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(asset)};z-index:6;"></video>`);
        if (sourceCredit) emitSourceCreditChip(hosts, tlines, `${id}_credit`, hookCursor, hookDur, sourceCredit, {entire:true, position:"bottom-left", creditFor:id});
      }
      else hosts.push(`<div id="${id}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(b.id)}" data-start="${hookCursor.toFixed(4)}" data-duration="${hookDur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;background:url('${esc(asset)}') center/contain no-repeat,linear-gradient(135deg,#2C1810,#503223);z-index:6;"></div>`);
      tlines.push(`tl.fromTo('#${id}',{opacity:0},{opacity:1,duration:.32,ease:'power2.out'},${hookCursor.toFixed(4)});`);
      tlines.push(`tl.to('#${id}',{opacity:0,duration:.32,ease:'power2.in'},${Q(hookCursor+hookDur-.32).toFixed(4)});`);
      tlines.push(`tl.set('#${id}',{opacity:0},${Q(hookCursor+hookDur).toFixed(4)});`);
      if (!isVideo && media.motionTreatment === "animated-graphic") tlines.push(`tl.fromTo('#${id}',{scale:.96},{scale:1.03,ease:'none',duration:${hookDur.toFixed(4)}},${hookCursor.toFixed(4)});`);
    }
    // title card (full-frame)
    {const s=SPECIAL.title; const h=host("title", rel(s.start), s.end ? Q(s.end-s.start) : 5.6, {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="title"><div class="title-bg full clipwipe" data-el="bg"></div>
      <div class="title-strip" data-el="strip"></div>
      <div class="full"><div class="title-wrap">
        <div class="title-kick" data-el="kick">${esc(String(LOOK.brand).toUpperCase())}</div>
        <div class="title-h"><span data-el="h1">${esc(s.title)}</span><br><span class="em" data-el="h2">${esc(s.title2)}</span></div>
        <div class="title-sub" data-el="sub">${esc(s.sub)}</div>
      </div></div></div>`,9);
      life(h,0.5,0.5);
      tlines.push(`tl.fromTo('${h.csel} [data-el="strip"]',{scaleX:0},{scaleX:1,duration:0.6,ease:'power2.out'},${A(h.e+0.2)});`);
      tlines.push(`tl.from('${h.csel} [data-el="kick"]',{y:-20,opacity:0,duration:0.5,ease:'power2.out'},${A(h.e+0.3)});`);
      tlines.push(`tl.from('${h.csel} [data-el="h1"]',{y:50,opacity:0,duration:0.7,ease:'power3.out'},${A(h.e+0.5)});`);
      tlines.push(`tl.from('${h.csel} [data-el="h2"]',{y:50,opacity:0,duration:0.7,ease:'back.out(1.4)'},${A(h.e+0.8)});`);
      tlines.push(`tl.from('${h.csel} [data-el="sub"]',{y:24,opacity:0,duration:0.6,ease:'power2.out'},${A(h.e+1.3)});`);
      sfx(tlines, h.e+0.2, cue("transition"));
    }
    // hook stat
    {const s=SPECIAL.hookStat; const h=host("hook", rel(s.start), Q(s.end-s.start), {l:60,t:670,w:700,h:260}, `
      <div class="card" data-card-id="hook"><div class="hook">
        <div class="badge" data-el="b">${esc(s.org)}</div>
        <div class="line" data-el="l">${esc(s.line)}</div>
        <div class="note" data-el="n">${esc(s.note)}</div>
      </div></div>`,9);
      life(h);
      tlines.push(`tl.from('${h.csel} .hook',{y:30,opacity:0,duration:0.5,ease:'power3.out'},${A(h.e)});`);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{opacity:0,y:10,duration:0.4},${A(h.e+0.25)});`);
      tlines.push(`tl.from('${h.csel} [data-el="l"]',{opacity:0,y:20,duration:0.5,ease:'power2.out'},${A(h.e+0.4)});`);
      tlines.push(`tl.from('${h.csel} [data-el="n"]',{opacity:0,duration:0.5},${A(h.e+0.8)});`);
      sfx(tlines, h.e, cue("transition"));
    }
    // intro teaser card (data-driven from SPECIAL.introTeaser)
    if(SPECIAL.introTeaser){ const it2=SPECIAL.introTeaser;
      const teaserE=Q(rel(it2.start)); const teaserD=Q(it2.dur);
      const h=host("intro_teaser", teaserE, teaserD, {l:60,t:780,w:700,h:160}, `
        <div class="card" data-card-id="intro_teaser"><div class="hook">
          <div class="badge" data-el="b">${esc(it2.badge||"TODAY'S LIST")}</div>
          <div class="line" data-el="l">${esc(it2.line)}</div>
        </div></div>`,9);
      life(h,0.45,0.45);
      tlines.push(`tl.from('${h.csel} .hook',{y:30,opacity:0,duration:0.5,ease:'power3.out'},${A(teaserE)});`);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{opacity:0,y:10,duration:0.4},${A(teaserE+0.25)});`);
      tlines.push(`tl.from('${h.csel} [data-el="l"]',{opacity:0,y:20,duration:0.5,ease:'power2.out'},${A(teaserE+0.4)});`);
    }
    // early subscribe ask (2026-07-13, EP021 redo — independent critic review flagged the style
    // profile's "subscribe ask <=10s" structure beat as missing entirely; reuses the same .hook
    // bottom-left glass-card treatment as introTeaser, just a distinct short line)
    if(SPECIAL.subscribeAsk){ const sa=SPECIAL.subscribeAsk;
      const saE=Q(rel(sa.start)); const saD=Q(sa.end-sa.start);
      const h=host("subscribe_ask", saE, saD, {l:60,t:780,w:700,h:160}, `
        <div class="card" data-card-id="subscribe_ask"><div class="hook">
          <div class="badge" data-el="b">SUBSCRIBE</div>
          <div class="line" data-el="l">${esc(sa.line)}</div>
        </div></div>`,9);
      life(h,0.4,0.4);
      tlines.push(`tl.from('${h.csel} .hook',{y:30,opacity:0,duration:0.5,ease:'power3.out'},${A(saE)});`);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{opacity:0,y:10,duration:0.4},${A(saE+0.2)});`);
      tlines.push(`tl.from('${h.csel} [data-el="l"]',{opacity:0,y:20,duration:0.5,ease:'power2.out'},${A(saE+0.35)});`);
    }
    // ch0 stat callout (data-driven from SPECIAL.ch0Stat)
    if(SPECIAL.ch0Stat){ const cs=SPECIAL.ch0Stat;
      const statRel=Q(rel(cs.start)); const statDur=Q(cs.dur);
      const h=host("ch0_stat", statRel, statDur, {l:0,t:0,w:900,h:1080},
      `<div class="card" data-card-id="ch0_stat"><div class="statc" data-el="s">
        <div class="num"><span class="pre">+</span><span data-el="n">0</span><span class="suf">${esc(cs.suffix||"%")}</span></div>
        <div class="lbl">${esc(cs.label)}</div>
      </div></div>`,9);
      life(h,0.4,0.45);
      tlines.push(`tl.fromTo('${h.csel} .statc',{scale:0.85,opacity:0},{scale:1,opacity:1,duration:0.45,ease:'back.out(1.5)'},${A(statRel+0.05)});`);
      tlines.push(`countup(tl,'${h.csel} [data-el="n"]',${cs.value},'${cs.fmt||"int"}',0.0,1.0,${A(statRel+0.2)});`);
    }
    // ch0 source citation (data-driven from SPECIAL.ch0Src)
    if(SPECIAL.ch0Src){ const csrc=SPECIAL.ch0Src;
      const srcRel=Q(rel(csrc.start)); const srcDur=Q(csrc.dur);
      const h=host("ch0_src", srcRel, srcDur, {l:0,t:800,w:1920,h:130},
      `<div class="card" data-card-id="ch0_src"><div class="srcc">
        <div class="badge" data-el="b">${esc(csrc.badge||"DATA SOURCES")}</div>
        <div class="org" data-el="o">${esc(csrc.org)}</div>
        <div class="det" data-el="d">${esc(csrc.det)}</div>
      </div></div>`,9);
      life(h,0.35,0.4);
      tlines.push(`tl.from('${h.csel} .srcc',{y:30,duration:0.4,ease:'power3.out'},${A(srcRel)});`);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{opacity:0,duration:0.3},${A(srcRel+0.15)});`);
      tlines.push(`tl.from('${h.csel} [data-el="o"]',{opacity:0,y:10,duration:0.4,ease:'power2.out'},${A(srcRel+0.2)});`);
      tlines.push(`tl.from('${h.csel} [data-el="d"]',{opacity:0,duration:0.4},${A(srcRel+0.35)});`);
      sfx(tlines, srcRel, cue("reveal-stamp"));
    }
    // promises / open loops (data-driven from SPECIAL.promises.rows — no hardcoded content)
    {const s=SPECIAL.promises;
     const promRows=(s.rows||[]).map((r,i)=>`<div class="row" data-el="r${i+1}"><span class="k">${esc(r.k)}</span><span>${esc(r.label)}</span></div>`).join('\n        ');
     const h=host("prom", rel(s.start), Q(s.end-s.start), {l:60,t:590,w:700,h:320},
      `<div class="card" data-card-id="prom"><div class="prom">
        <div class="h" data-el="h">${esc(s.title)}</div>
        ${promRows}
        <div class="foot" data-el="f">${esc(s.foot)}</div>
      </div></div>`,9);
      life(h);
      tlines.push(`tl.from('${h.csel} .prom',{y:30,opacity:0,duration:0.5,ease:'power3.out'},${A(h.e)});`);
      tlines.push(`tl.from('${h.csel} [data-el="h"]',{opacity:0,y:18,duration:0.45},${A(h.e+0.2)});`);
      (s.rows||[]).forEach((r,i)=>{
        tlines.push(`tl.from('${h.csel} [data-el="r${i+1}"]',{opacity:0,x:-24,duration:0.45,ease:'power2.out'},${A(h.e+0.5+i*0.3)});`);
      });
      tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.5},${A(h.e+1.2)});`);
    }
  }

  // ===== PRIMARY B-ROLL (full-frame footage, host hidden — all chapters) =====
  // Renders SPECIAL.primaryBroll entries that fall within this chapter's time range.
  // No tint overlay — pure footage with optional lower-third caption.
  if(SPECIAL.primaryBroll){
    const chPrimary = SPECIAL.primaryBroll.filter(b => b.start >= start-0.01 && b.start < end-0.01);
    for(const br of chPrimary){
      // window capped at BROLL_HOLD_MAX (Gate 2O) AND the chapter end — a warped/authored
      // window must never overrun either.
      const brE = Q(rel(br.start));
      const brD = Q(Math.min(clampBroll(br.stock, br.end - br.start), BROLL_HOLD_MAX, Math.max(1, dur - brE - 0.1)));
      const brId = `pbr_${Math.round(br.start)}`;
      const brSrc = `assets/stock/${br.stock}`;
      const brOwner = sourceCreditFor(brSrc);
      if (!brOwner) throw new Error(`primary B-roll ${brSrc} has no source owner in its media manifest`);
      const brCredit = `CREDIT: ${brOwner}`;
      const brCreditAttrs = `data-credit-required="true" data-credit-for="${brId}" data-credit-audio-policy="stripped"`;
      // id uses "brvid" prefix so audit_layout.mjs broll regex (id="brvid[^"]*") picks it up
      hosts.push(`<video id="brvid_${brId}" class="clip" ${brCreditAttrs} src="${brSrc}" muted playsinline data-start="${brE.toFixed(4)}" data-duration="${brD.toFixed(4)}" data-track-index="25" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(brSrc)};z-index:7;visibility:hidden;opacity:0;"></video>`);
      emitSourceCreditChip(hosts,tlines,`${brId}_credit`,brE,brD,brCredit,{entire:true,position:"bottom-left",creditFor:brId});
      let capHtml = br.caption ? `<div class="broll-caption" data-el="cap">${esc(br.caption)}</div>` : '';
      hosts.push(`<div class="card-host clip" data-card-id="${brId}" data-start="${brE.toFixed(4)}" data-duration="${brD.toFixed(4)}" data-track-index="26" style="left:0px;top:0px;width:1920px;height:1080px;z-index:8;visibility:hidden;opacity:0;"><div class="card" data-card-id="${brId}">${capHtml}</div></div>`);
      tlines.push(`tl.fromTo('#brvid_${brId}',{opacity:0},{opacity:1,duration:0.8,ease:'power2.out'},${brE.toFixed(4)});`);
      tlines.push(`tl.fromTo('.card-host[data-card-id="${brId}"]',{opacity:0},{opacity:1,duration:0.01},${brE.toFixed(4)});`);
      const brOut = Q(brE + brD - 0.8);
      tlines.push(`tl.to('#brvid_${brId}',{opacity:0,duration:0.8,ease:'power2.in'},${brOut.toFixed(4)});`);
      tlines.push(`tl.to('.card-host[data-card-id="${brId}"]',{opacity:0,duration:0.8,ease:'power2.in'},${brOut.toFixed(4)});`);
      if(br.caption) tlines.push(`tl.from('.card-host[data-card-id="${brId}"] [data-el="cap"]',{y:20,opacity:0,duration:0.5,ease:'power2.out'},${(brE+0.5).toFixed(4)});`);
    }
  }

  // ===== AI ILLUSTRATIVE PLATES (SPECIAL.illustrations — master §7 tier 5b / §10) =====
  // Full-frame stills from assets/illus/ with tint + Ken Burns scale tween (Gate 2N QA).
  // Assigned to the owning chapter by time window, same as primaryBroll windows.
  if(SPECIAL.illustrations){
    for(const [ii, il] of SPECIAL.illustrations.entries()){
      if(il.start < start-0.01 || il.start >= end-0.01) continue;
      const n = ii + 1; // aibr ids are unique episode-wide (each plate lands in one chapter)
      const ilE = Q(rel(il.start)), ilD = Q(il.end - il.start);
      const capHtml = il.caption ? `<div class="broll-caption">${esc(il.caption)}</div>` : '';
      const ilPath = `assets/illus/${il.file}`;
      const ilWash = CONTAINED_FRAMINGS.has(framingFor(ilPath).framing)
        ? `<div style="position:absolute;inset:-48px;background:url('${esc(ilPath)}') center/cover no-repeat;filter:blur(26px) brightness(.5) saturate(.8);"></div>` : "";
      hosts.push(`<div class="card-host clip" data-card-id="aibr_${n}" data-start="${ilE.toFixed(4)}" data-duration="${ilD.toFixed(4)}" data-track-index="25" style="left:0px;top:0px;width:1920px;height:1080px;z-index:8;overflow:hidden">${ilWash}<img src="assets/illus/${esc(il.file)}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(ilPath)}"><div class="broll-tint"></div>${capHtml}</div>`);
      // Ken Burns: alternate push-in (1.0→1.08) / pull-out (1.08→1.0) across successive plates
      const kb = n % 2 === 1 ? [1.0, 1.08] : [1.08, 1.0];
      tlines.push(`tl.fromTo('.card-host[data-card-id="aibr_${n}"] img',{scale:${kb[0]}},{scale:${kb[1]},ease:'none',duration:${ilD.toFixed(4)}},${ilE.toFixed(4)});`);
      tlines.push(`tl.fromTo('.card-host[data-card-id="aibr_${n}"]',{opacity:0},{opacity:1,duration:0.6,ease:'power2.out'},${ilE.toFixed(4)});`);
      tlines.push(`tl.to('.card-host[data-card-id="aibr_${n}"]',{opacity:0,duration:0.6,ease:'power2.in'},${Q(ilE + ilD - 0.6).toFixed(4)});`);
    }
  }

  // ===== ITEM CHAPTERS =====
  // Production overhaul (2026-07-10): default per-item visual is ONE full-screen branded
  // takeover spanning exactly [announce, exit ?? next) — item image + name + stat/quote +
  // source citation, all inside a single host so it can never desync from what the VO is
  // saying at that moment (no separate num/phero/stat cards drifting independently).
  // Floating-card legacy path is opt-in only via `it.overlayStyle === 'floating'` — must be
  // set explicitly in the storyboard (data.mjs), never gen.mjs's default heuristic output.
  // Multi-clip B-roll chain. A source is shown at most once in an item's narration window.
  // Cycling a short pool to fill VO is visible repetition, not coverage; cards and the host own
  // the remaining time until the next distinct, relevant insert.
  function buildBrollChain(it, winStart, winDur){
    const itemBeats = STORYBOARD_ITEMS.get(it.n) || [];
    const stockPool = Array.isArray(it.stock) ? it.stock : [it.stock];
    const lockedStock = itemBeats.flatMap(beat => [
      ...(beat?.media?.source === "stock" && beat.media.file ? [beat.media.file] : []),
      ...((beat?.segments || []).filter(s => s.media?.source === "stock").map(s => s.media.file)),
      ...((beat?.media?.extraFiles || []).filter(m => m.source === "stock").map(m => m.file))
    ]).map(file => file.replaceAll("\\", "/").replace(/^assets\/stock\//, ""));
    // 2026-07-18 hardcoded, no-escape-hatch rule: buildStoryboardSchedule (the OTHER item-visual
    // renderer, drawing on beat.media + beat.segments + beat.media.extraFiles regardless of
    // `source`) and this function are two INDEPENDENT layers that can each paint a clip onto
    // screen. Earlier this session, data.mjs's `it.stock` pool duplicated files already rendered
    // by buildStoryboardSchedule (same clip counted as "two distinct visuals" by both layers),
    // which audit_all.mjs's NEAR-DUPE check correctly caught -- but only after a full render.
    // Refuse it here instead, unconditionally, the moment gen.mjs runs: `it.stock` must never
    // contain a file the locked storyboard already displays for this item, full stop. No flag
    // bypasses this -- if a clip belongs in the storyboard's authored sequence, it does not also
    // belong in the b-roll pool, and vice versa.
    const storyboardDisplayedFiles = new Set(itemBeats.flatMap(beat => [
      ...(beat?.media?.file ? [beat.media.file] : []),
      ...((beat?.segments || []).map(s => s.media?.file).filter(Boolean)),
      ...((beat?.media?.extraFiles || []).map(m => m.file).filter(Boolean)),
    ]).map(file => String(file).replaceAll("\\", "/").replace(/^assets\/stock\//, "")));
    const stockPoolOverlap = stockPool.filter(Boolean).map(f => String(f).replaceAll("\\", "/").replace(/^assets\/stock\//, "")).filter(f => storyboardDisplayedFiles.has(f));
    if (stockPoolOverlap.length) throw new Error(`item ${it.n}: data.mjs it.stock duplicates file(s) already rendered by the locked storyboard sequence: ${[...new Set(stockPoolOverlap)].join(", ")} -- a clip belongs in the storyboard sequence OR the b-roll pool, never both`);
    // Video clips belong to the literal b-roll lane; stills are emitted by
    // buildStoryboardSchedule as designed storyboard media so the audit can
    // distinguish finite footage from authored/generated visual beats.
    const rawPool = [...lockedStock, ...stockPool].filter(Boolean).filter(file => stockEntryType(file) === "video");
    const normalizedPool = rawPool.map(file => String(file).replaceAll("\\", "/").replace(/^assets\/stock\//, ""));
    const duplicateFiles = normalizedPool.filter((file, index) => normalizedPool.indexOf(file) !== index);
    if (duplicateFiles.length) throw new Error(`locked storyboard item ${it.n} repeats exact b-roll file(s): ${[...new Set(duplicateFiles)].join(", ")}`);
    const pool = normalizedPool;
    if(!pool.length) return 0;
    // Literal footage is evidence, not wallpaper. The item b-roll contract allows
    // one short proof window; the remaining release time must be covered by
    // distinct locked storyboard visuals or return to the governed host layer.
    const literalBudget = BROLL_HOLD_MAX;
    const segs = []; let t = 0;
    for(const file of pool){
      if(t >= Math.min(winDur, literalBudget) - 1.2) break;
      const type = stockEntryType(file);
      const segDur = type === "image"
        ? Math.min(IMAGE_BEAT_DUR, winDur - t, literalBudget - t)
        : Math.min(clampBroll(file, winDur - t), winDur - t, literalBudget - t, 8);
      if(segDur < 1.2) break;
      segs.push({file, type, offset: t, dur: segDur});
      t += segDur;
    }
    // Per-item dedicated track (30+it.n, item numbers 1-17 → tracks 31-47, never collides with
    // any other track in use: 0=voice,1=bg-video,2-8=card types,10+=sfx). Sharing one track
    // across the whole chapter (as "1" or a flat "20" did before) violates the framework's
    // same-track-no-overlap contract the instant two items' windows touch even by 0.1s —
    // StaticGuard flags this as "rendering conflicts", not just a lint nag (hyperframes-core
    // skill: "Track X: clip ending at Ns overlaps with clip starting at Ns"). A unique per-item
    // track guarantees no cross-item overlap regardless of any residual boundary rounding.
    const track = 30 + it.n;
    // Chain each segment's start from the PREVIOUS segment's own rounded end (not from the raw
    // accumulated `offset` float) — independently rounding offset and duration per segment left
    // sub-frame gaps between them (e.g. one segment's Q()-rounded end at 113.36s vs the next
    // segment's independently-rounded start at 113.32s), a same-track self-overlap StaticGuard
    // correctly flagged as a rendering conflict (confirmed: item 16's own chain in ch1).
    let cursor = rel(winStart);
    for(const [si, seg] of segs.entries()){
      const segE = cursor;
      const segD = Q(seg.dur);
      cursor = Q(segE + segD);
      const id = `tkobr${it.n}_${si}`;
      // Fixed low z — background B-roll, must always sit beneath the item card + captions.
      // Previously used the growing `z++` counter, which in long chapters climbed past the
      // card's own z-index and cc-bar's z:45, causing the background to paint OVER the card
      // and captions (ch9 root cause of text_occluded on div.card / div.cc-text inside tkobr*).
      const zi = 6;
      const mediaSrc = /^(assets[\\/]|https?:)/i.test(seg.file) ? seg.file.replaceAll('\\\\','/') : `assets/stock/${seg.file}`;
      if(seg.type === "video"){
        const owner = sourceCreditFor(mediaSrc);
        if (!owner) throw new Error(`third-party B-roll ${mediaSrc} has no source owner in its media manifest`);
        const creditText = `CREDIT: ${owner}`;
        const creditAttrs = `data-credit-required="true" data-credit-for="${esc(id)}" data-credit-audio-policy="stripped"`;
        const segWash = framingBackdrop({id, asset: mediaSrc, start: segE, dur: segD, track, zIndex: zi - 1});
        if (segWash) hosts.push(segWash);
        hosts.push(`<video id="${id}" class="clip" ${creditAttrs} src="${mediaSrc}" muted playsinline data-start="${segE.toFixed(4)}" data-duration="${segD.toFixed(4)}" data-track-index="${track}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(mediaSrc)};z-index:${zi};"></video>`);
        emitSourceCreditChip(hosts,tlines,`${id}_credit`,segE,segD,creditText,{entire:true,position:"bottom-left",creditFor:id});
      } else {
        const imageSrc = /^(assets[\\/]|https?:)/i.test(seg.file) ? mediaSrc : `assets/illus/${seg.file}`;
        hosts.push(`<div id="${id}" class="clip" data-start="${segE.toFixed(4)}" data-duration="${segD.toFixed(4)}" data-track-index="${track}" style="position:absolute;left:0;top:0;width:1920px;height:1080px;background-image:url('${imageSrc}');background-size:cover;background-position:center;z-index:${zi};"></div>`);
      }
      // NOTE: no explicit visibility tl.set() — the framework auto-manages visibility for
      // class="clip" elements from data-start/data-duration; animating it ourselves is an
      // illegal double-drive the StaticGuard flags ("do not animate these properties on clip
      // elements") and corrupts the element's actual render state. Only animate opacity/scale.
      tlines.push(`tl.fromTo('#${id}',{opacity:0},{opacity:1,duration:0.5,ease:'power2.out'},${segE.toFixed(4)});`);
      tlines.push(`tl.to('#${id}',{opacity:0,duration:0.4,ease:'power2.in'},${Q(segE+segD-0.4).toFixed(4)});`);
      tlines.push(`tl.set('#${id}',{opacity:0},${Q(segE+segD).toFixed(4)});`);
      if(seg.type === "image"){
        const kb = si % 2 === 0 ? [1.0, 1.08] : [1.08, 1.0];
        tlines.push(`tl.fromTo('#${id}',{scale:${kb[0]}},{scale:${kb[1]},ease:'none',duration:${segD.toFixed(4)}},${segE.toFixed(4)});`);
      }
    }
    return Q(cursor - rel(winStart));
  }

  // Emit the locked storyboard's ACTUAL media for the remainder of an item's
  // release window.  A query, rationale, or editorial label is never an asset.
  // This replaced the EP021 `sbseg` metadata-card path, which visually rendered
  // phrases such as WHY IT BELONGS / GUIDANCE rather than the promised diagram,
  // source capture, image, chart, or b-roll.  Do not add a text-card fallback.
  // BUG FIX (2026-07-20): plain image beats had NO hold-cap splitting at all -- unlike
  // emitDesignedCard's auto-split, a single locked beat authored (or re-planned) at >8.5s
  // duration rendered as one continuous card-host div and hard-failed audit_layout.mjs's
  // B-ROLL HOLD gate with no structural remediation path. Same fix shape as
  // emitDesignedCard/emitDesignedCardSegment above: split into sequential sub-cards sharing
  // one beatId, each re-running the SAME locked treatment/asset/motion choreography over its
  // own shorter window -- no storyboard content or lock-hash change, and audit_layout.mjs's
  // brIdPattern already tolerates the `${id}s${i}` suffix shape (added for the designed-card
  // splitter and written generally enough to cover this id shape too).
  function emitStillShowcase({id, beatId, media, asset, cursor, dur, track=2}) {
    if (dur <= BROLL_HOLD_MAX) {
      emitStillShowcaseSegment({id, beatId, media, asset, cursor, dur, track});
      return;
    }
    const segCount = Math.ceil(dur / BROLL_HOLD_MAX);
    const segLen = Q(dur / segCount);
    for (let i = 0; i < segCount; i++) {
      const segCursor = Q(cursor + i * segLen);
      const segDur = i === segCount - 1 ? Q(dur - segLen * (segCount - 1)) : segLen;
      const segId = i === 0 ? id : `${id}s${i}`;
      emitStillShowcaseSegment({id: segId, beatId, media, asset, cursor: segCursor, dur: segDur, track});
    }
  }
  function emitStillShowcaseSegment({id, beatId, media, asset, cursor, dur, track=2}) {
    const registered = resolveTreatment(ROOT, media.treatmentId || "still-motion", { intent: media.treatmentRationale || media.rationale, productionClass: media.productionClass, assetClass: media.assetClass || media.mediaType });
    const treatmentAttrs = treatmentMarkupAttributes(registered, LOOK, media);
    const treatment = media.motionTreatment || "slow-push";
    const modifiers = Array.isArray(media.motionModifiers) ? media.motionModifiers.join(",") : "";
    const stageId = `${id}_stage`;
    const bgId = `${id}_bg`;
    const fgId = `${id}_fg`;
    const common = `class="card-host clip storyboard-media" data-card-id="${id}" data-storyboard-media="true" data-storyboard-beat="${esc(beatId)}" ${treatmentAttrs} data-motion-treatment="${esc(treatment)}" data-motion-modifiers="${esc(modifiers)}" data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="${track}"`;
    const clipStyle = "position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:hidden;z-index:6;background:#2C1810;";
    let body = "";

    if (treatment === "layered-blur") {
      body = `<div id="${bgId}" style="position:absolute;inset:-40px;background:url('${esc(asset)}') center/cover no-repeat;filter:blur(18px) brightness(.72) saturate(.9);will-change:transform;"></div>
        <div id="${fgId}" style="position:absolute;left:110px;top:62px;width:1700px;height:956px;background:url('${esc(asset)}') center/contain no-repeat;border:7px solid rgba(244,240,232,.92);border-radius:16px;box-shadow:0 28px 80px rgba(44,24,16,.42);will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${bgId}',{scale:1.12,x:0},{scale:1.02,x:-24,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
      tlines.push(`tl.fromTo('#${fgId}',{scale:1,x:0},{scale:1.05,x:12,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
    } else if (treatment === "parallax-2.5d") {
      const foreground = media.foregroundFile.replaceAll("\\", "/");
      body = `<div id="${bgId}" style="position:absolute;inset:-30px;background:url('${esc(asset)}') center/cover no-repeat;filter:brightness(.78);will-change:transform;"></div>
        <div id="${fgId}" style="position:absolute;inset:40px;background:url('${esc(foreground)}') center/contain no-repeat;filter:drop-shadow(0 24px 30px rgba(44,24,16,.35));will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${bgId}',{scale:1.06,x:12,y:4},{scale:1.01,x:-10,y:-3,duration:${dur.toFixed(4)},ease:'sine.inOut'},${cursor.toFixed(4)});`);
      tlines.push(`tl.fromTo('#${fgId}',{scale:.96,x:-8,y:2},{scale:1.07,x:14,y:-4,duration:${dur.toFixed(4)},ease:'sine.inOut'},${cursor.toFixed(4)});`);
    } else if (treatment === "contextual-evidence") {
      body = `<div id="${bgId}" style="position:absolute;inset:0;background:radial-gradient(circle at 28% 20%,rgba(244,197,108,.28),transparent 38%),linear-gradient(135deg,#3a2419,#1f120d);will-change:transform;"></div>
        <div id="${fgId}" style="position:absolute;left:250px;top:75px;width:1420px;height:900px;background:#F4F0E8 url('${esc(asset)}') center/contain no-repeat;border:18px solid #F4F0E8;box-shadow:0 35px 100px rgba(0,0,0,.55);transform-origin:50% 50%;will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${fgId}',{x:-130,y:42,rotation:-4,scale:.92},{x:0,y:0,rotation:-1,scale:1,duration:.7,ease:'power3.out'},${cursor.toFixed(4)});`);
      tlines.push(`tl.to('#${fgId}',{x:28,scale:1.035,duration:${Math.max(.5,dur-.7).toFixed(4)},ease:'none'},${Q(cursor+.7).toFixed(4)});`);
    } else if (treatment === "collage-build") {
      const files = media.collageFiles.map(x => x.file);
      const poses = [[90,90,-5],[980,70,4],[160,560,3],[1000,550,-3],[545,300,1]];
      body = files.map((file, i) => {
        const [x,y,r] = poses[i];
        return `<div id="${id}_card${i}" style="position:absolute;left:${x}px;top:${y}px;width:760px;height:420px;background:#F4F0E8 url('${esc(file)}') center/cover no-repeat;border:12px solid #F4F0E8;box-shadow:0 18px 55px rgba(44,24,16,.38);transform:rotate(${r}deg);will-change:transform,opacity;"></div>`;
      }).join("\n");
      files.forEach((_, i) => {
        const at = Q(cursor + Math.min(i*.42, Math.max(0,dur-1.2)));
        const dir = i % 2 ? 1 : -1;
        tlines.push(`tl.fromTo('#${id}_card${i}',{x:${dir*260},y:80,scale:.82,opacity:0},{x:0,y:0,scale:1,opacity:1,duration:.42,ease:'power3.out'},${at.toFixed(4)});`);
        sfx(tlines, at, cue("transition"), 1);
      });
      tlines.push(`tl.fromTo('#${stageId}',{scale:1,x:0},{scale:1.025,x:-10,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
    } else if (treatment === "lateral-drift") {
      // Genuine horizontal camera-drift: full-bleed cover crop (not contain) so there is real
      // off-frame image to pan across, sliding left<->right instead of a pure scale push. Before
      // this fix "lateral-drift" and "detail-push" both fell into the old shared else-branch
      // below and rendered byte-identical output -- the two labels carried zero real visual
      // difference despite author_storyboard_draft.mjs rotating between them for "variety".
      body = `<div id="${fgId}" style="position:absolute;inset:-60px;background:url('${esc(asset)}') center/cover no-repeat;will-change:transform;"></div>`;
      const dir = (Math.round(cursor * 10) % 2 === 0) ? 1 : -1; // deterministic alternation by cursor time, not per-render random
      tlines.push(`tl.fromTo('#${fgId}',{x:${(-38*dir).toFixed(1)},scale:1.05},{x:${(38*dir).toFixed(1)},scale:1.08,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
    } else if (treatment === "document-push") {
      // Start wide on the whole page, then push toward the relevant line. The page sits on an
      // opaque plate, never a blur of itself (media_framing_policy.json): a blurred copy of a
      // document behind that same document reads as an altered or duplicated record.
      const region = media.region || media.labelRegion;
      // Push toward the declared region's centre when the beat named one, otherwise toward the
      // upper-middle, which is where a scanned document's substantive text almost always sits --
      // pushing to dead centre on a letterhead lands on whitespace.
      const fx = region ? (0.5 - (Number(region.x) + Number(region.w) / 2)) * 100 : 0;
      const fy = region ? (0.5 - (Number(region.y) + Number(region.h) / 2)) * 100 : 8;
      body = `<div id="${bgId}" style="position:absolute;inset:0;background:linear-gradient(135deg,#241610,#3a2419);"></div>
        <div id="${fgId}" style="position:absolute;inset:24px;background:#F4F0E8 url('${esc(asset)}') center/contain no-repeat;border:14px solid #F4F0E8;box-shadow:0 30px 90px rgba(0,0,0,.5);will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${fgId}',{scale:1,xPercent:0,yPercent:0},{scale:1.42,xPercent:${fx.toFixed(2)},yPercent:${fy.toFixed(2)},duration:${dur.toFixed(4)},ease:'power1.inOut'},${cursor.toFixed(4)});`);
    } else if (treatment === "crop-reveal") {
      // A wipe that uncovers the frame rather than moving it: the image is static and a mask
      // retreats across it. Reads as "here is the evidence, revealed" -- the opposite intent to
      // detail-push's "moving in to look closer", and previously rendered as the same thing.
      body = `<div id="${fgId}" style="position:absolute;inset:0;background:url('${esc(asset)}') center/contain no-repeat,linear-gradient(135deg,#2C1810,#503223);will-change:clip-path;clip-path:inset(0 100% 0 0);"></div>
        <div id="${id}_edge" style="position:absolute;top:0;bottom:0;left:0;width:5px;background:linear-gradient(180deg,rgba(244,197,108,0),rgba(244,197,108,.9),rgba(244,197,108,0));will-change:transform;opacity:0;"></div>`;
      const wipe = Math.min(0.9, Math.max(0.45, dur * 0.38));
      tlines.push(`tl.fromTo('#${fgId}',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:${wipe.toFixed(4)},ease:'power2.inOut'},${cursor.toFixed(4)});`);
      tlines.push(`tl.fromTo('#${id}_edge',{x:0,opacity:.85},{x:1920,opacity:0,duration:${wipe.toFixed(4)},ease:'power2.inOut'},${cursor.toFixed(4)});`);
    } else if (treatment === "pan-settle") {
      // Camera arrives already moving and comes to rest, instead of accelerating away from a
      // standstill. The settle is the whole point, so the ease is decelerating and the motion
      // stops well before the beat ends -- a pan that is still moving at the cut has not settled.
      const settle = Math.min(dur * 0.62, Math.max(0.8, dur - 0.5));
      const dir = (Math.round(cursor * 10) % 2 === 0) ? 1 : -1;
      body = `<div id="${fgId}" style="position:absolute;inset:-50px;background:url('${esc(asset)}') center/cover no-repeat;will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${fgId}',{x:${(46 * dir).toFixed(1)},scale:1.09},{x:0,scale:1.03,duration:${settle.toFixed(4)},ease:'power3.out'},${cursor.toFixed(4)});`);
    } else if (treatment === "hold") {
      // Genuinely still. Reserved for archival film that already carries its own camera movement
      // and for moments where restraint IS the edit -- documentary.json's motionGrammar calls for
      // it explicitly. It is exempt from the no-static-still rule by intent, not by oversight.
      body = `<div id="${fgId}" style="position:absolute;inset:0;background:url('${esc(asset)}') center/contain no-repeat,linear-gradient(135deg,#2C1810,#503223);"></div>`;
    } else if (treatment === "slow-push") {
      // The restrained default: a slow centre push, materially gentler than detail-push's
      // inspection move. These two were byte-identical before this change.
      body = `<div id="${fgId}" style="position:absolute;inset:0;background:url('${esc(asset)}') center/contain no-repeat,linear-gradient(135deg,#2C1810,#503223);will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${fgId}',{scale:1.01},{scale:1.045,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
    } else if (treatment !== "detail-push") {
      // FAIL CLOSED ON AN UNKNOWN TREATMENT (2026-08-06). This branch used to be a bare `else`,
      // so every treatment without an explicit implementation silently rendered as detail-push --
      // document-push, crop-reveal, pan-settle, hold, slow-push and map-route were six distinct
      // labels producing one byte-identical output, while the storyboard's motionRationale
      // confidently explained why each different treatment had been chosen. The style profiles
      // declare treatments this file must actually implement; a label with no renderer is a
      // planning error, not something to paper over with the nearest visual.
      console.error(`gen: beat ${beatId} declares motionTreatment ${JSON.stringify(treatment)}, which has no renderer in emitStillShowcaseSegment.\n` +
        `  Implement it, or change the beat to a treatment that exists. Rendering it as detail-push would make the storyboard's motionRationale a lie.` +
        (treatment === "map-route" ? `\n  NOTE: map-route belongs to the Remotion map lane (see TOOLING_DECISIONS.md); it is not a still treatment.` : ""));
      process.exit(2);
    } else {
      // detail-push: tighter contain-fit zoom-in, distinct from lateral-drift's cover-crop pan --
      // reads as "moving in to inspect a detail" rather than a lateral camera move.
      body = `<div id="${fgId}" style="position:absolute;inset:0;background:url('${esc(asset)}') center/contain no-repeat,linear-gradient(135deg,#2C1810,#503223);will-change:transform;"></div>`;
      tlines.push(`tl.fromTo('#${fgId}',{scale:1},{scale:1.08,duration:${dur.toFixed(4)},ease:'none'},${cursor.toFixed(4)});`);
    }

    const textureId = `${id}_texture`;
    const texture = Array.isArray(media.motionModifiers) && media.motionModifiers.includes("texture-overlay")
      ? `<div id="${textureId}" style="position:absolute;inset:-24px;background-image:radial-gradient(rgba(244,240,232,.42) .7px,transparent .8px);background-size:7px 7px;opacity:.12;mix-blend-mode:soft-light;pointer-events:none;will-change:transform;"></div>` : "";
    // PROVENANCE-FRAME MODIFIER (2026-07-27, image_treatment_policy.json addition per
    // research/reference_videos/GEMINI_REANALYSIS_2026-07-27.md finding #4): a shared soft
    // vignette plus a thin unifying border, applied on top of whatever primary treatment already
    // rendered this beat's asset(s), so mismatched-resolution/provenance sources read as one
    // coherent package rather than a visible seam. Static (no timeline tween) by design -- the
    // reference clips use this as a constant framing device, not an animated effect.
    const provenanceFrameId = `${id}_provframe`;
    const provenanceFrame = Array.isArray(media.motionModifiers) && media.motionModifiers.includes("provenance-frame")
      ? `<div id="${provenanceFrameId}" style="position:absolute;inset:0;box-shadow:inset 0 0 0 6px rgba(244,240,232,.85),inset 0 0 140px 60px rgba(20,12,8,.55);pointer-events:none;"></div>` : "";
    hosts.push(`<div id="${id}" ${common} style="${clipStyle}"><div id="${stageId}" style="position:absolute;inset:0;opacity:0;">${body}<div class="broll-tint" style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(44,24,16,.05),rgba(44,24,16,.18));pointer-events:none;"></div>${texture}${provenanceFrame}</div></div>`);
    if (texture) tlines.push(`tl.fromTo('#${textureId}',{x:-12,y:8},{x:12,y:-8,duration:${dur.toFixed(4)},ease:'steps(8)'},${cursor.toFixed(4)});`);
    tlines.push(`tl.fromTo('#${stageId}',{opacity:0},{opacity:1,duration:.32,ease:'power2.out'},${cursor.toFixed(4)});`);
    tlines.push(`tl.to('#${stageId}',{opacity:0,duration:.32,ease:'power2.in'},${Q(cursor+dur-.32).toFixed(4)});`);
    tlines.push(`tl.set('#${stageId}',{opacity:0},${Q(cursor+dur).toFixed(4)});`);
  }

  // Native card for a designed-scene beat (media.sourceType === "designed-scene", no file by
  // design — see storyboard.mjs's DESIGNED-SCENE EXEMPTION). This is the "Branded takeover" /
  // "Evidence" scene family from production/DESIGN.md for a beat with no genuine sourced
  // evidence, not a query-to-card fallback: the beat was reviewed and its designRationale is a
  // real, attested reason, exactly like every other beat's media.rationale.
  function emitDesignedCardSegment({id, beatId, media, cursor, dur, cue, cardHeadline, cardClaim}){
    const registered = resolveTreatment(ROOT, media?.treatmentId || "designed-scene", { intent: media?.treatmentRationale || cue, productionClass: media?.productionClass || "designed-scene", assetClass: media?.assetClass || "designed-html" });
    const treatmentAttrs = treatmentMarkupAttributes(registered, LOOK, media);
    const stageId = `${id}_stage`;
    const visualBase = media?.visualBaseAsset || null;
    if (visualBase) {
      const errors = validateReviewedStillAsset({root: ROOT, asset: visualBase});
      if (errors.length) throw new Error(`gen: designed scene ${beatId} has an invalid reviewed photo base: ${errors.join("; ")}`);
    }
    const photoBase = visualBase
      ? `<img class="designed-scene-photo-base" alt="" src="${esc(String(visualBase.file).replaceAll("\\", "/"))}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.46;" /><div style="position:absolute;inset:0;background:linear-gradient(120deg,rgba(7,19,31,.74),rgba(12,25,39,.58));"></div>`
      : "";
    // PROSE FAIL FIX (2026-08-04): this card used to render the raw beat `cue` (the spoken
    // narration line) verbatim as on-screen text -- since that same string is also quoted in
    // final.json/review.json evidence, audit_text.mjs's meta-vocabulary check correctly flagged
    // it as leaked production metadata. Every designed-scene beat is authored with a real
    // cardHeadline/cardClaim pair distinct from its narration line (see
    // build/storyboard/final.json beat.media.cardHeadline/cardClaim) -- use that intended card
    // copy when present, falling back to the cue only for the rare beat that predates this field.
    const bodyHtml = cardHeadline
      ? `<div style="font-family:var(--font-display);font-weight:800;font-size:72px;line-height:1.1;color:var(--white);text-align:center;max-width:1500px;margin-bottom:28px;">${esc(cardHeadline)}</div>${cardClaim ? `<div style="font-family:var(--font-display);font-weight:500;font-size:38px;line-height:1.3;color:var(--white);opacity:.88;text-align:center;max-width:1300px;">${esc(cardClaim)}</div>` : ""}`
      : `<div style="font-family:var(--font-display);font-weight:700;font-size:64px;line-height:1.15;color:var(--white);text-align:center;max-width:1500px;">${esc(cue)}</div>`;
    // data-designed-scene="true" is the ONLY reliable signal that this card-host is a genuine
    // multi-element designed card, not a plain single image/video beat that happens to share
    // the sbmedia{n}_{i} id shape (buildStoryboardSchedule assigns that same shape to all three
    // kinds -- see the id-shape regex this replaces in audit_layout.mjs's isDesignedSegment).
    hosts.push(`<div id="${id}" class="card-host clip storyboard-media" data-card-id="${id}" data-storyboard-media="true" data-designed-scene="true" ${treatmentAttrs} data-storyboard-beat="${esc(beatId)}" data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:6;">
      <div id="${stageId}" class="card" data-card-id="${id}" style="position:absolute;inset:0;opacity:0;background:linear-gradient(135deg,var(--brown),#16243a);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:160px;overflow:hidden;">
        ${photoBase}${bodyHtml}
      </div>
    </div>`);
    tlines.push(`tl.fromTo('#${stageId}',{opacity:0,scale:.97},{opacity:1,scale:1,duration:.4,ease:'power2.out'},${cursor.toFixed(4)});`);
    tlines.push(`tl.to('#${stageId}',{opacity:0,duration:.32,ease:'power2.in'},${Q(cursor+dur-.32).toFixed(4)});`);
    tlines.push(`tl.set('#${stageId}',{opacity:0},${Q(cursor+dur).toFixed(4)});`);
  }
  // BUG FIX (2026-07-20): a single locked beat can carry a long designed-scene hold (e.g. an
  // item with no sourceable evidence spanning its entire phase-B window) -- rendering it as one
  // continuous card-host div reads as a static wall past 14s (audit_layout.mjs's retention WARN)
  // and hard-fails GATE 2S FULL-FRAME HOLD past 35s. Splitting into sequential sub-cards is a
  // pure render-time fix: same beatId/cue/timing window, no storyboard content or lock-hash
  // change, just multiple fade-in/out card-host divs (sharing data-storyboard-beat) standing in
  // for one continuous static hold -- which also literally satisfies the gate's own "fine only
  // if internally animated in sequenced beats" exemption language, not just its letter.
  function emitDesignedCard({id, beatId, media, cue, rationale, cardHeadline, cardClaim, cursor, dur}){
    if (dur <= DESIGNED_HOLD_MAX) {
      emitDesignedCardSegment({id, beatId, media, cursor, dur, cue, cardHeadline, cardClaim});
      return;
    }
    const segCount = Math.ceil(dur / DESIGNED_HOLD_MAX);
    const segLen = Q(dur / segCount);
    for (let i = 0; i < segCount; i++) {
      const segCursor = Q(cursor + i * segLen);
      const segDur = i === segCount - 1 ? Q(dur - segLen * (segCount - 1)) : segLen;
      const segId = i === 0 ? id : `${id}s${i}`;
      emitDesignedCardSegment({id: segId, beatId, media, cursor: segCursor, dur: segDur, cue, cardHeadline, cardClaim});
    }
  }

  // FLAT-BEAT-PER-ALLOCATION SCHEDULE (2026-07-19, replaces the old single-beat/segments[]
  // equal-division model — see STORYBOARD_ITEMS comment above and PIPELINE_STATE.md "S22
  // beat-consumption mismatch"). Every beat this item owns already carries its own exact,
  // independently-reviewed timelineStartSec/timelineEndSec from the locked census/storyboard;
  // this renders each at ITS OWN real time instead of synthesizing an equal-division schedule
  // that discards that timing. `phaseStart`/`phaseDur` (chapter-relative-eligible absolute
  // window) are used only to CLIP beats to the window buildBrollChain/itemTakeover left open —
  // any beat portion inside the branded takeover's own phase-A hold is correctly not re-drawn
  // (the takeover card owns that time), matching DESIGN.md's ranked-card-then-evidence grammar.
  function buildStoryboardSchedule(it, phaseStart, phaseDur){
    const itemBeats = (STORYBOARD_ITEMS.get(it.n) || []).filter(b => b.media?.source !== "stock");
    if (!itemBeats.length) throw new Error(`locked storyboard has no non-stock item beats for #${it.n}`);
    const windowStart = phaseStart, windowEnd = phaseStart + phaseDur;
    const visualFiles = itemBeats.flatMap(b => {
      const m = b.media || {};
      return [m.file, ...(m.collageFiles || []).map(x => x.file), m.foregroundFile].filter(Boolean).map(x => String(x).replaceAll("\\", "/"));
    });
    const repeatedVisuals = visualFiles.filter((file, index) => visualFiles.indexOf(file) !== index);
    if (repeatedVisuals.length) throw new Error(`locked storyboard item #${it.n} repeats exact visual file(s): ${[...new Set(repeatedVisuals)].join(", ")}`);
    for (const [i, b] of itemBeats.entries()) {
      const media = b.media || {};
      const rawStart = Number(b.timelineStartSec), rawEnd = Number(b.timelineEndSec);
      const beatStart = Math.max(rawStart, windowStart);
      const beatEnd = Math.min(rawEnd, windowEnd);
      let dur = Q(beatEnd - beatStart);
      if (dur < 0.5) continue; // beat falls entirely inside the branded takeover's own phase-A hold
      const cursor = rel(beatStart);
      // BUG FIX (2026-07-20, see the identical hook-loop fix above for full rationale):
      // independently Q()-quantizing this beat's own raw (end-start) difference can round to a
      // different frame than the NEXT beat's own independently-anchored rel(rawStart), producing
      // a false 1-frame overlap. (A running-sum cursor chain was tried and rejected -- it
      // accumulates rounding error across many beats instead of self-correcting each one, and
      // overran the chapter boundary.) When this beat's end is NOT clipped by the takeover window
      // and the next beat is genuinely contiguous with it, derive this beat's duration as the gap
      // between the two independently-anchored cursors instead, so they can never disagree.
      if (beatEnd === rawEnd) {
        const nextB = itemBeats[i + 1];
        if (nextB && Math.abs(Number(nextB.timelineStartSec) - rawEnd) < 1e-6) {
          const nextBeatStart = Math.max(Number(nextB.timelineStartSec), windowStart);
          dur = Q(rel(nextBeatStart) - cursor);
        }
      }
      const id = `sbmedia${it.n}_${i}`;
      if (media.catalogItem?.tier === "catalog") {
        const emission = materializeGenericCatalogEmission({root: ROOT, media, episodeRoot: path.dirname(OUT), chapterDir: chDir, beatId: b.id, startSec: cursor, durationSec: dur, absoluteStartSec: beatStart, absoluteEndSec: beatEnd, track: 2, width: CANVAS_WIDTH, height: CANVAS_HEIGHT});
        hosts.push(emission.markup);
        catalogEmissions.push({chapterId: ch.id, beatId: b.id, itemId: emission.itemId, itemVersion: emission.itemVersion, fixtureCacheKey: emission.fixtureCacheKey, sourceHtmlPath: emission.sourceHtmlPath, sourceHtmlSha256: emission.sourceHtmlSha256, emittedHtmlPath: emission.emittedHtmlPath, emittedHtmlSha256: emission.emittedHtmlSha256, slotBindingsHash: emission.slotBindingsHash, brandTokensHash: emission.brandTokensHash, installedFiles: emission.installedFiles});
        tlines.push(`tl.fromTo('#${emission.frameId}',{opacity:0},{opacity:1,duration:.32,ease:'power2.out'},${cursor.toFixed(4)});`);
        tlines.push(`tl.to('#${emission.frameId}',{opacity:0,duration:.32,ease:'power2.in'},${Q(cursor+dur-.32).toFixed(4)});`);
        tlines.push(`tl.set('#${emission.frameId}',{opacity:0},${Q(cursor+dur).toFixed(4)});`);
        continue;
      }
      if (emitRegisteredSubcomposition({ id, beat: b, media, cursor, dur })) continue;
      if (media.sourceType === "designed-scene") {
        emitDesignedCard({id, beatId:b.id, media, cue:b.cue || b.visual_intent || "", rationale:media.designRationale, cardHeadline:media.cardHeadline, cardClaim:media.cardClaim, cursor, dur});
        continue;
      }
      if (!media.file) throw new Error(`locked storyboard beat ${b.id} has no media.file and is not a designed-scene beat — unresolved query cannot be rendered`);
      // BUG FIX (2026-07-20): "\\\\" is a JS string of TWO backslash chars -- Windows paths use
      // ONE, so this replaceAll was a silent no-op and media.file's native backslashes leaked
      // into rendered `url(...)` refs unnormalized. The SAME still ends up referenced elsewhere
      // (e.g. the item's own hero card) via a forward-slash path, so the two literal strings for
      // one identical file registered as "two different images" to the NEAR-DUPE gate, which then
      // pixel-compared them, found MAD 0.0 (byte-identical), and flagged false duplication in
      // every chapter that hit this path (confirmed correct usage already exists two lines below
      // at media.foregroundFile.replaceAll("\\", "/") -- one backslash).
      const sourceAsset = String(media.sourceFile || media.file).replaceAll("\\", "/");
      const asset = renderAssetFile({...media, file: sourceAsset}, b.id);
      if (path.isAbsolute(asset) || asset.includes("..") || !fs.existsSync(path.join(ROOT, asset)))
        throw new Error(`locked storyboard beat ${b.id} asset is missing or unsafe: ${media.file}`);
      const isVideo = /\.(mp4|mov|webm)$/i.test(asset) || media.mediaType === "video";
      if (isVideo) {
        const sourceDuration = mediaDur(asset);
        if (sourceDuration == null) throw new Error(`locked storyboard beat ${b.id} video cannot be probed: ${asset}`);
        if (dur > sourceDuration - 0.2) throw new Error(`locked storyboard beat ${b.id} requests ${dur}s from ${asset}, but the source is only ${sourceDuration.toFixed(3)}s`);
        const vWash = framingBackdrop({id, asset, start: cursor, dur, track: 2, zIndex: 5});
        if (vWash) hosts.push(vWash);
        const registered = resolveTreatment(ROOT, media.treatmentId || "video", { intent: media.treatmentRationale || media.rationale, productionClass: media.productionClass || "video", assetClass: "video" });
        const treatmentAttrs = treatmentMarkupAttributes(registered, LOOK, media);
        const sourceCredit = sourceCreditText(media, sourceAsset) || (youtubeCreditFor(sourceAsset) ? `CREDIT: ${youtubeCreditFor(sourceAsset)}` : null);
        if (isThirdPartyVideo(media, sourceAsset) && !sourceCredit) throw new Error(`storyboard beat ${b.id} has third-party footage without its source credit identity`);
        const creditAttrs = sourceCredit ? `data-credit-required="true" data-credit-for="${esc(id)}" data-credit-audio-policy="stripped"` : "";
        hosts.push(`<video id="${id}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(b.id)}" ${creditAttrs} ${treatmentAttrs} src="${esc(asset)}" muted playsinline data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(asset)};z-index:6;"></video>`);
        tlines.push(`tl.fromTo('#${id}',{opacity:0},{opacity:1,duration:.32,ease:'power2.out'},${cursor.toFixed(4)});`);
        tlines.push(`tl.to('#${id}',{opacity:0,duration:.32,ease:'power2.in'},${Q(cursor+dur-.32).toFixed(4)});`);
        tlines.push(`tl.set('#${id}',{opacity:0},${Q(cursor+dur).toFixed(4)});`);
        if (sourceCredit) emitSourceCreditChip(hosts, tlines, `${id}_credit`, cursor, dur, sourceCredit, { entire: media.mediaType === "video" || media.creditOverlay?.requiredForEntireClip === true, position: "bottom-left", creditFor:id });
      } else {
        emitStillShowcase({id, beatId:b.id, media, asset, cursor, dur, track:2});
      }
    }
  }

  // Renders a flat list of locked-storyboard beats (not itemized) at their own real timing,
  // clipped to [windowStart, windowEnd). Used for the outro's evidence beats (outro_shot*),
  // which precede the closing card sequence (SPECIAL.summary onward) rather than backing an
  // ITEMS entry. Reuses the same real-timing/designed-scene rendering emitStillShowcase and
  // emitDesignedCard already provide — no separate visual language for this one section.
  function renderBeatSequence(beats, windowStart, windowEnd, idPrefix){
    // Cursor/duration fix (2026-07-20) -- same fix and rationale as buildStoryboardSchedule above.
    for (const [i, b] of beats.entries()) {
      const media = b.media || {};
      const rawStart = Number(b.timelineStartSec), rawEnd = Number(b.timelineEndSec);
      const beatStart = Math.max(rawStart, windowStart);
      const beatEnd = Math.min(rawEnd, windowEnd);
      let dur = Q(beatEnd - beatStart);
      if (dur < 0.5) continue;
      const cursor = rel(beatStart);
      if (beatEnd === rawEnd) {
        const nextB = beats[i + 1];
        if (nextB && Math.abs(Number(nextB.timelineStartSec) - rawEnd) < 1e-6) {
          const nextBeatStart = Math.max(Number(nextB.timelineStartSec), windowStart);
          dur = Q(rel(nextBeatStart) - cursor);
        }
      }
      const id = `${idPrefix}_${i}`;
      if (emitRegisteredSubcomposition({ id, beat: b, media, cursor, dur })) continue;
      if (media.sourceType === "designed-scene") {
        emitDesignedCard({id, beatId:b.id, media, cue:b.cue || b.visual_intent || "", rationale:media.designRationale, cardHeadline:media.cardHeadline, cardClaim:media.cardClaim, cursor, dur});
        continue;
      }
      if (!media.file) throw new Error(`locked storyboard beat ${b.id} has no media.file and is not a designed-scene beat`);
      // BUG FIX (2026-07-20): "\\\\" is a JS string of TWO backslash chars -- Windows paths use
      // ONE, so this replaceAll was a silent no-op and media.file's native backslashes leaked
      // into rendered `url(...)` refs unnormalized. The SAME still ends up referenced elsewhere
      // (e.g. the item's own hero card) via a forward-slash path, so the two literal strings for
      // one identical file registered as "two different images" to the NEAR-DUPE gate, which then
      // pixel-compared them, found MAD 0.0 (byte-identical), and flagged false duplication in
      // every chapter that hit this path (confirmed correct usage already exists two lines below
      // at media.foregroundFile.replaceAll("\\", "/") -- one backslash).
      const sourceAsset = String(media.sourceFile || media.file).replaceAll("\\", "/");
      const asset = renderAssetFile({...media, file: sourceAsset}, b.id);
      if (path.isAbsolute(asset) || asset.includes("..") || !fs.existsSync(path.join(ROOT, asset)))
        throw new Error(`locked storyboard beat ${b.id} asset is missing or unsafe: ${media.file}`);
      const isVideo = /\.(mp4|mov|webm)$/i.test(asset) || media.mediaType === "video";
      if (isVideo) {
        const sourceDuration = mediaDur(asset);
        if (sourceDuration == null) throw new Error(`locked storyboard beat ${b.id} video cannot be probed: ${asset}`);
        if (dur > sourceDuration - 0.2) throw new Error(`locked storyboard beat ${b.id} requests ${dur}s from ${asset}, but the source is only ${sourceDuration.toFixed(3)}s`);
        const vWash = framingBackdrop({id, asset, start: cursor, dur, track: 2, zIndex: 5});
        if (vWash) hosts.push(vWash);
        const sourceCredit = sourceCreditText(media, sourceAsset) || (youtubeCreditFor(sourceAsset) ? `CREDIT: ${youtubeCreditFor(sourceAsset)}` : null);
        if (isThirdPartyVideo(media, sourceAsset) && !sourceCredit) throw new Error(`storyboard beat ${b.id} has third-party footage without its source credit identity`);
        const creditAttrs = sourceCredit ? `data-credit-required="true" data-credit-for="${esc(id)}" data-credit-audio-policy="stripped"` : "";
        hosts.push(`<video id="${id}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(b.id)}" ${creditAttrs} src="${esc(asset)}" muted playsinline data-start="${cursor.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="2" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(asset)};z-index:6;"></video>`);
        tlines.push(`tl.fromTo('#${id}',{opacity:0},{opacity:1,duration:.32,ease:'power2.out'},${cursor.toFixed(4)});`);
        tlines.push(`tl.to('#${id}',{opacity:0,duration:.32,ease:'power2.in'},${Q(cursor+dur-.32).toFixed(4)});`);
        tlines.push(`tl.set('#${id}',{opacity:0},${Q(cursor+dur).toFixed(4)});`);
        if (sourceCredit) emitSourceCreditChip(hosts, tlines, `${id}_credit`, cursor, dur, sourceCredit, { entire: media.mediaType === "video" || media.creditOverlay?.requiredForEntireClip === true, position: "bottom-left", creditFor:id });
      } else {
        emitStillShowcase({id, beatId:b.id, media, asset, cursor, dur, track:2});
      }
    }
  }

  function itemTakeover(it, next){
    // Clamp to the chapter's own boundary: an item's transcript-snapped `end` can drift a few
    // frames past the chapter cut (chapter boundaries are fixed round numbers), which would
    // otherwise overrun the chapter (Gate 2Q) — the takeover must fit inside its own chapter.
    // Margin widened 0.35→0.55 (correction pass 2026-07-11): `next` is the FOLLOWING item's own
    // `announce`, which is exactly where that item's card starts on the SAME shared track (all
    // itemtko cards use track 2, host()'s hardcoded default) — a 0.35s pullback left a residual
    // ~0.15s same-track overlap between every consecutive pair of items episode-wide, which the
    // framework's StaticGuard flags as an undefined-behavior "rendering conflict", not a cosmetic
    // lint nag. 0.55s guarantees a real gap given the other clamp term is itself -0.15.
    const winEnd = Math.min((it.exit ?? next) - 0.55, end - 0.15);
    const winStart = it.announce;
    const dur = Q(Math.max(3, winEnd - winStart));
    const imgUrl = `assets/${it.img}`;
    const hasStat = !!it.stat;
    const st = it.stat;
    const fmt = hasStat && st.fmt==="dec1" ? "dec1" : "int";
    // ===== THREE-PHASE ITEM WINDOW (overhaul 2026-07-12, EP021 delivery review) =====
    // The old single-phase takeover held one full-frame card for the entire 60-90s item window
    // ("takeover or takeover-on-top-of-b-roll the entire time" — the exact viewer complaint).
    // Phase A [0, holdA]         — full branded takeover (product, name, stat/store, source).
    //                              holdA capped at 5s (2026-07-20: was 8s/default 6-7s, but
    //                              TwelveLabs Pegasus analysis of all 5 reference channels
    //                              (build/analysis/TWELVELABS_COMPETITOR_ANALYSIS.md) puts every
    //                              observed item/section takeover at 1.5-5s, clustering 2-3s --
    //                              production/BRAND_SYSTEM.md's competitor contract documents
    //                              this as a hard 2-5s ceiling. EP001's own data.mjs already sets
    //                              an explicit hold:2.4 on every item (so this cap/default was
    //                              dead code for EP001), but the old 8s/6-7s fallback would have
    //                              exceeded the ceiling for any future episode that omits it.
    // Phase B [holdA, dur-thTail] — takeover RELEASES: clean full-frame b-roll, no overlay
    //                              except a small corner chip (item n + name) for orientation.
    // Phase C [dur-thTail, dur]  — b-roll ends early on long windows so the TH (host) is
    //                              visible again before the next item (keeps a human on screen
    //                              without breaching the TH ceiling — chip stays).
    if (!Number.isFinite(it.hold) || it.hold <= 0 || it.hold >= dur) throw new Error(`gen: ITEMS[${it.n}].hold must be an explicit authored value inside its item window`);
    const takeoverRange = FORMAT_DNA?.graphics?.itemTakeover?.durationSec;
    if (Array.isArray(takeoverRange) && (it.hold < Number(takeoverRange[0]) || it.hold > Number(takeoverRange[1]))) throw new Error(`gen: ITEMS[${it.n}].hold ${it.hold}s is outside the selected domain scene grammar ${takeoverRange[0]}-${takeoverRange[1]}s`);
    const holdA = Q(it.hold);
    const thTail = dur - holdA > 30 ? Q(Math.min(12, (dur - holdA) * 0.25)) : 0;
    // B-roll starts 0.5s before the card exits (crossfade under the fade-out) and stops at the
    // TH tail — during phase A the card owns the frame, so b-roll there would be wasted pixels.
    const brollFrom = Math.max(0, holdA - 0.5);
    const phaseBStartAbs = winStart + brollFrom;
    const phaseBDur = Q(Math.max(0, dur - brollFrom - thTail));
    const stockWindow = buildBrollChain(it, phaseBStartAbs, phaseBDur);
    // One reviewed stock insert may cover only eight seconds by contract.  The
    // remaining visual density comes from the locked storyboard's distinct
    // designed segments, never by looping that insert.
    const scheduleStart = phaseBStartAbs + stockWindow + (stockWindow ? 0 : 0.55);
    buildStoryboardSchedule(it, scheduleStart, Q(Math.max(0, phaseBStartAbs + phaseBDur - scheduleStart)));
    // Text-length-aware sizing: hardcoded font-sizes overflow their fixed-width boxes once
    // copy runs long (title/store text length varies a lot per-item, e.g. "Ghee" vs "King Oscar
    // Sardines in Olive Oil"). Step the font size down at length thresholds instead of a single
    // fixed size — cheap, no layout-engine needed, catches the common overflow cases.
    const titleSize = it.name.length > 34 ? 52 : it.name.length > 24 ? 62 : 76;
    const storeText = it.store ? `STORE IT${it.store}` : "";
    const storeSize = storeText.length > 60 ? 24 : storeText.length > 45 ? 27 : 30;
    const h=host(`tko${it.n}`, rel(winStart), holdA, {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="tko${it.n}"><div class="itemtko full clipwipe" data-el="bg">
        <div class="tko-wash"></div>
        ${SHOW_RANKED_LIST_GRAMMAR ? `<div class="tko-pno" data-el="pno">${it.displayRank}</div>` : ""}
        <div class="tko-img" data-el="img" style="background-image:url('${imgUrl}')"></div>
        <div class="tko-name" data-el="name">
          ${it.logo ? `<img class="tko-logo" src="assets/${esc(it.logo)}" alt="">` : ""}
          <div class="tko-title" style="font-size:${titleSize}px">${esc(it.name)}</div>
          <div class="tko-sub">${esc(it.sub)}</div>
        </div>
        ${hasStat ? `<div class="tko-stat" data-el="stat">
          <div class="num"><span class="pre">${esc(st.prefix||"")}</span><span data-el="statn">0</span><span class="suf">${esc(st.suffix||"")}</span></div>
          <div class="lbl">${esc(st.label)}</div>
        </div>` : it.store ? `<div class="tko-store" data-el="store" style="font-size:${storeSize}px"><b>STORE IT</b>${esc(it.store)}</div>` : ""}
        <div class="tko-src" data-el="src">
          <span class="badge">SOURCE</span> ${esc(it.org)} — ${esc(it.orgDetail)}
        </div>
      </div></div>`);
    // BUG FIX (correction pass 2026-07-11): this block never animated the host's own opacity
    // from 0→1 — only a fade-OUT existed. The host's inline style starts at opacity:0 (see
    // host()), so the whole card rendered fully transparent for its entire window; only the
    // inner [data-el="bg"] clip-path wipe ever animated, invisibly, inside an opacity:0 parent.
    // Confirmed via hyperframes snapshot + a minimal isolated test composition (video-under-
    // overlay layering itself works fine) and the StaticGuard validator (explicit `tl.set`
    // visibility calls on a class="clip" element are also illegal — the framework manages
    // visibility automatically from data-start/data-duration; only opacity needed animating).
    tlines.push(`tl.fromTo('${h.sel}',{opacity:0},{opacity:1,duration:0.3,ease:'power2.out'},${h.e.toFixed(4)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="bg"]',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:0.5,ease:'power2.inOut'},${h.e.toFixed(4)});`);
    const out=Q(h.e+h.d-0.4);
    tlines.push(`tl.to('${h.sel}',{opacity:0,duration:0.4,ease:'power2.in'},${out.toFixed(4)});`);
    tlines.push(`tl.set('${h.sel}',{opacity:0},${Q(h.e+h.d).toFixed(4)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="pno"]',{scale:0.6,opacity:0},{scale:1,opacity:1,duration:0.5,ease:'back.out(1.5)'},${A(h.e+0.1)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="img"]',{y:40,opacity:0},{y:0,opacity:1,duration:0.6,ease:'power2.out'},${A(h.e+0.2)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="name"]',{y:24,opacity:0},{y:0,opacity:1,duration:0.55,ease:'power2.out'},${A(h.e+0.45)});`);
    // Chapter-opening items land their card entry near chapter-relative t=0, inside the
    // mandatory [0,0.95] chapter-edge SFX quiet margin. Skipping that whoosh is intentional;
    // the renderer adds no automatic boundary hit.
    if (h.e + 0.1 >= 0.95) sfx(tlines, h.e+0.1, cue("transition"), 2);
    // PHASE-A PACING: all reveals (stat/store + source citation) complete inside the short
    // takeover hold — no long-tail dwell math needed any more, phase B carries the window.
    const hasSecondary = hasStat || !!it.store;
    const revealStat = h.e + Math.min(1.6, holdA * 0.25);
    const revealSrc = h.e + Math.max(holdA * 0.5, revealStat - h.e + 1.2);
    if(hasStat){
      tlines.push(`tl.fromTo('${h.csel} [data-el="stat"]',{scale:0.9,opacity:0},{scale:1,opacity:1,duration:0.5,ease:'power3.out'},${A(revealStat)});`);
      tlines.push(`countup(tl,'${h.csel} [data-el="statn"]',${st.value},'${fmt}',0.0,1.1,${A(revealStat)});`);
    } else if(it.store){
      tlines.push(`tl.fromTo('${h.csel} [data-el="store"]',{scale:0.9,opacity:0},{scale:1,opacity:1,duration:0.45,ease:'back.out(1.5)'},${A(revealStat)});`);
    }
    tlines.push(`tl.fromTo('${h.csel} [data-el="src"]',{y:16,opacity:0},{y:0,opacity:1,duration:0.4,ease:'power2.out'},${A(revealSrc)});`);
    sfx(tlines, revealSrc, cue("reveal-stamp"));
    // ===== PHASE B/C: corner chip — small persistent item tag over clean b-roll / TH =====
    // Own track (9) + top-left corner (face-zone and caption-bar safe); fades with the window.
    const chipStart = Q(rel(winStart) + holdA);
    // The chip orients the literal proof insert; designed storyboard panels
    // already carry their own labels, so leaving the chip up under them would
    // repeat the same words on screen and fail the duplication gate.
    const chipDur = Q(Math.max(0, stockWindow - 0.55));
    if(chipDur > 2){
      const chipId = `chip${it.n}`;
      const rankChip = SHOW_RANKED_LIST_GRAMMAR ? `<span style="font-family:var(--font-display);font-weight:900;font-size:34px;color:var(--terra);">#${it.displayRank}</span>` : "";
      hosts.push(`<div class="card-host clip" data-card-id="${chipId}" data-start="${chipStart.toFixed(4)}" data-duration="${chipDur.toFixed(4)}" data-track-index="9" data-layout-allow-occlusion="true" style="left:192px;top:108px;width:640px;height:84px;z-index:40;visibility:hidden;opacity:0;"><div class="card" data-card-id="${chipId}" style="display:flex;align-items:center;gap:16px;background:var(--glass);border-radius:12px;padding:12px 22px;border-left:6px solid var(--terra);width:max-content;max-width:640px;">${rankChip}<span style="font-family:var(--font-body);font-weight:700;font-size:28px;color:var(--brown);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.name)}</span></div></div>`);
      tlines.push(`tl.fromTo('.card-host[data-card-id="${chipId}"]',{opacity:0,x:-20},{opacity:1,x:0,duration:0.4,ease:'power2.out'},${chipStart.toFixed(4)});`);
      tlines.push(`tl.to('.card-host[data-card-id="${chipId}"]',{opacity:0,duration:0.35,ease:'power2.in'},${Q(chipStart+chipDur-0.35).toFixed(4)});`);
      tlines.push(`tl.set('.card-host[data-card-id="${chipId}"]',{opacity:0},${Q(chipStart+chipDur).toFixed(4)});`);
    }
  }

  // ===== ITEM CHAPTERS =====
  const chItems = ITEMS.filter(it=> it.announce>=start-0.05 && it.announce<end-0.05);
  for(const it of chItems){
    const accent = it.n; const next = it.end;
    if(it.overlayStyle !== 'floating'){ itemTakeover(it, next); continue; }
    // number callout (2.6s attention beat)
    if (SHOW_RANKED_LIST_GRAMMAR) {const h=host(`num${it.n}`, rel(it.announce), 2.8, {l:0,t:0,w:900,h:1080}, `
      <div class="card" data-card-id="num${it.n}"><div class="numc">
        <div class="kick" data-el="k">NUMBER</div>
        <div class="big" data-el="b">${it.displayRank}</div>
        <div class="rule" data-el="r"></div>
      </div></div>`);
      life(h,0.35,0.45);
      tlines.push(`tl.from('${h.csel} [data-el="k"]',{x:-30,opacity:0,duration:0.4,ease:'power2.out'},${A(h.e+0.1)});`);
      tlines.push(`tl.fromTo('${h.csel} [data-el="b"]',{scale:0.5,opacity:0},{scale:1,opacity:1,duration:0.6,ease:'back.out(1.5)'},${A(h.e+0.2)});`);
      tlines.push(`tl.fromTo('${h.csel} [data-el="r"]',{scaleX:0},{scaleX:1,duration:0.5,ease:'power2.out'},${A(h.e+0.6)});`);
      // SFX removed 2026-08-06: this called the "impact" role, which has no approved cue. Its old
      // literal, "impact-bass-1", arrived with a sibling-channel copy, was never planned/generated/
      // reviewed (see the approved-SFX gate note above), and an earlier episode reset deleted the
      // file — so this has been silent for some time regardless. Restoring sound here means
      // generating and reviewing a real impact cue and binding the role in OWNED_SFX_LIBRARY.json.
    }
    // stock B-roll (plays during the "scenario" portion — first ~6s after number callout)
    if(it.stock){
      const brStart = it.announce + 3.1; // start after number card exits (2.8s + 0.3s buffer)
      const brDur = Math.min(8, (next - brStart) * 0.6); // ~60% of item or 8s max (§4 cap)
      const brRel = rel(brStart);
      // B-roll video on track 20 — plays behind overlay cards (z-index 5), no card-host needed.
      // Removed card-host: empty 1920x1080 div would trip the takeover-overlap audit gate.
      const brE = Q(brRel), brD = Q(clampBroll(it.stock, brDur));
      const brSrc = `assets/stock/${it.stock}`;
      const brOwner = sourceCreditFor(brSrc);
      if (!brOwner) throw new Error(`legacy B-roll ${brSrc} has no source owner in its media manifest`);
      const brCredit = `CREDIT: ${brOwner}`;
      const brId = `brvid${it.n}`;
      hosts.push(`<video id="${brId}" class="clip" data-credit-required="true" data-credit-for="${brId}" data-credit-audio-policy="stripped" src="${brSrc}" muted playsinline data-start="${brE.toFixed(4)}" data-duration="${brD.toFixed(4)}" data-track-index="20" style="position:absolute;left:0;top:0;width:1920px;height:1080px;${framedFit(brSrc)};z-index:5;visibility:hidden;opacity:0;"></video>`);
      emitSourceCreditChip(hosts,tlines,`${brId}_credit`,brE,brD,brCredit,{entire:true,position:"bottom-left",creditFor:brId});
      tlines.push(`tl.fromTo('#brvid${it.n}',{opacity:0},{opacity:1,duration:0.6,ease:'power2.out'},${brE.toFixed(4)});`);
      const brOut = Q(brE + brD - 0.7);
      tlines.push(`tl.to('#brvid${it.n}',{opacity:0,duration:0.7,ease:'power2.in'},${brOut.toFixed(4)});`);
      sfx(tlines, brE+0.1, cue("transition"));
      // it.stock is legacy/currently-unused (every ITEMS entry's stock:[] pool is empty in the
      // current architecture -- the live schema-v3 video path is buildStoryboardSchedule/
      // renderBeatSequence's beat.media rendering above, which is where the real
      // youtube-transformative credit chip is wired via youtubeCreditFor()).
    }
    // === ZONE-SCHEDULED ITEM CARDS ===
    // Zone A (top-left, y:60-480): product image + number ghost — always safe, image only
    // Zone B (mid-left, y:490-780): plate → stat → storage (TIME-EXCLUSIVE, sequenced)
    // Zone C (bottom, y:840+): source citation — always safe, no overlap with A/B
    // Each Zone B occupant gets a fixed window, no two coexist.
    const itemDur = next - it.announce;
    const phStart = it.announce + 2.9;

    // --- Zone B schedule: divide mid-section time into sequential slots ---
    const zbStart = it.announce + 3.5; // Zone B opens after number+image entrance
    const zbEnd = next - 0.5;
    const zbTotal = zbEnd - zbStart;
    const hasStat = !!it.stat;
    const hasStore = (it.src + 3.2 < next - 1.5);
    const zbSlots = 1 + (hasStat?1:0) + (hasStore?1:0); // plate + stat? + store?
    const zbSlotDur = Math.min(8, zbTotal / zbSlots);

    const plateStart = zbStart;
    const plateDur = Math.min(zbSlotDur, 7);
    const statStart = hasStat ? plateStart + plateDur + 0.3 : 0;
    const statDur = hasStat ? Math.min(zbSlotDur, 6) : 0;
    const storeStart = hasStore ? (hasStat ? statStart + statDur + 0.3 : plateStart + plateDur + 0.3) : 0;
    const storeDur = hasStore ? Math.min(zbSlotDur, 5) : 0;

    // Product hero — Zone A (image) + Zone B (plate, timed slot)
    {const imgUrl = `assets/${it.img}`;
     // When fullStat takeover is used, phero must exit before the stat starts (TAKEOVER OVERLAP gate)
     // Cap non-fullStat phero at 55s so section cards / primaryBroll have unclaimed windows
     const phVis = it.fullStat
       ? Math.max(4, statStart - phStart - 0.25)
       : Math.min(55, Math.max(4, next - phStart - 0.5));
     const h=host(`ph${it.n}`, rel(phStart), Q(phVis), {l:0,t:0,w:900,h:1080}, `
      <div class="card" data-card-id="ph${it.n}"><div class="phero" data-el="ph">
        ${SHOW_RANKED_LIST_GRAMMAR ? `<div class="pno">${it.displayRank}</div>` : ""}
        <div class="shadow" data-el="sh"></div>
        <div class="img${it.needsPlate ? ' needs-plate' : ''}" data-el="img" style="background-image:url('${imgUrl}')"></div>
        <div class="plate" data-el="plate">
          <div class="pname">${esc(it.name)}</div>
          <div class="psub">${esc(it.sub)}</div>
        </div>
      </div></div>`);
      // Image stays visible for full duration (Zone A — no conflicts there)
      life(h,0.5,0.5);
      tlines.push(`tl.fromTo('${h.csel} [data-el="img"]',{y:60,opacity:0},{y:0,opacity:1,duration:0.7,ease:'power2.out'},${A(h.e+0.1)});`);
      const cycles = Math.max(1, Math.floor((phVis-1)/3.2));
      tlines.push(`tl.to('${h.csel} [data-el="img"]',{y:-16,duration:1.6,ease:'sine.inOut',yoyo:true,repeat:${cycles*2-1}},${A(h.e+0.9)});`);
      if (SHOW_RANKED_LIST_GRAMMAR) tlines.push(`tl.from('${h.csel} .pno',{opacity:0,duration:0.6},${A(h.e+0.3)});`);
      // Plate: fade in at plateStart, fade out at plateStart+plateDur (Zone B slot 1)
      const plateRel = rel(plateStart);
      tlines.push(`tl.fromTo('${h.csel} [data-el="plate"]',{x:-40,opacity:0},{x:0,opacity:1,duration:0.55,ease:'power3.out'},${A(plateRel)});`);
      tlines.push(`tl.to('${h.csel} [data-el="plate"]',{opacity:0,duration:0.4,ease:'power2.in'},${A(plateRel+plateDur-0.4)});`);
      sfx(tlines, h.e+0.1, cue("transition"));
    }
    // Source citation — Zone C (bottom strip).
    // For fullStat items: delay src until after stat exits to avoid takeover-overlap gate.
    {const srcAbsStart = it.fullStat ? Math.max(it.src, storeStart + storeDur + 0.4) : it.src;
     const srcVis = Math.min(6.5, Q(next - srcAbsStart - 0.3));
     const h=host(`src${it.n}`, rel(srcAbsStart), srcVis, {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="src${it.n}"><div class="srcc">
        <div class="badge" data-el="b">SOURCE</div>
        <div class="org" data-el="o">${esc(it.org)}</div>
        <div class="det" data-el="d">${esc(it.orgDetail)}</div>
      </div></div>`);
      life(h,0.35,0.4);
      tlines.push(`tl.from('${h.csel} .srcc',{y:30,duration:0.4,ease:'power3.out'},${A(h.e)});`);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{opacity:0,duration:0.3},${A(h.e+0.15)});`);
      tlines.push(`tl.from('${h.csel} [data-el="o"]',{opacity:0,y:10,duration:0.4,ease:'power2.out'},${A(h.e+0.2)});`);
      tlines.push(`tl.from('${h.csel} [data-el="d"]',{opacity:0,duration:0.4},${A(h.e+0.35)});`);
      sfx(tlines, h.e, cue("reveal-stamp"));
    }
    // Stat callout — Zone B slot 2 (after plate exits)
    // fullStat: full-frame dark brown takeover (1920×1080, host hidden during stat window)
    if(it.stat){ const st = it.stat;
      const fmt = st.fmt==="dec1"?"dec1":"int";
      if(it.fullStat){
        const h=host(`stat${it.n}`, rel(statStart), Q(statDur), {l:0,t:0,w:1920,h:1080}, `
        <div class="card" data-card-id="stat${it.n}"><div class="statc-full" data-el="s">
          <div class="num"><span class="pre">${esc(st.prefix||"")}</span><span data-el="n">0</span><span class="suf">${esc(st.suffix||"")}</span></div>
          <div class="lbl">${esc(st.label)}</div>
        </div></div>`);
        life(h,0.4,0.45);
        tlines.push(`tl.fromTo('${h.csel} .statc-full',{scale:0.92,opacity:0},{scale:1,opacity:1,duration:0.5,ease:'power3.out'},${A(h.e+0.05)});`);
        tlines.push(`countup(tl,'${h.csel} [data-el="n"]',${st.value},'${fmt}',0.0,1.2,${A(h.e+0.2)});`);
        // SFX removed 2026-08-06 -- unbound "impact" role, no approved cue (see the note near the first removal).
      } else {
        const h=host(`stat${it.n}`, rel(statStart), Q(statDur), {l:0,t:0,w:900,h:1080}, `
        <div class="card" data-card-id="stat${it.n}"><div class="statc" data-el="s">
          <div class="num"><span class="pre">${esc(st.prefix||"")}</span><span data-el="n">0</span><span class="suf">${esc(st.suffix||"")}</span></div>
          <div class="lbl">${esc(st.label)}</div>
        </div></div>`);
        life(h,0.4,0.45);
        tlines.push(`tl.fromTo('${h.csel} .statc',{scale:0.85,opacity:0},{scale:1,opacity:1,duration:0.45,ease:'back.out(1.5)'},${A(h.e+0.05)});`);
        tlines.push(`countup(tl,'${h.csel} [data-el="n"]',${st.value},'${fmt}',0.0,1.0,${A(h.e+0.2)});`);
      }
    }
    // Storage chip — Zone B slot 3 (after stat exits, or after plate if no stat)
    if(hasStore){
      const h=host(`store${it.n}`, rel(storeStart), Q(storeDur), {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="store${it.n}"><div class="chip" data-el="c">
        <div class="lbl"><b>STORE IT</b>${esc(it.store)}</div>
      </div></div>`);
      life(h,0.35,0.4);
      tlines.push(`tl.fromTo('${h.csel} [data-el="c"]',{scale:0.8,opacity:0},{scale:1,opacity:1,duration:0.45,ease:'back.out(1.6)'},${A(h.e+0.05)});`);
      }
    // Phase-2 phero: when fullStat takes over, phero exits early. Resume it after the store
    // card exits to cover the remainder of the item window and avoid bare-gap failures.
    if(it.fullStat){
      const ph2Start = storeStart + storeDur + 0.3;
      const ph2Dur = Q(Math.max(0, next - ph2Start - 0.5));
      if(ph2Dur >= 2){
        const imgUrl2 = `assets/${it.img}`;
        const h=host(`ph${it.n}b`, rel(ph2Start), ph2Dur, {l:0,t:0,w:900,h:1080}, `
        <div class="card" data-card-id="ph${it.n}b"><div class="phero" data-el="ph">
          ${SHOW_RANKED_LIST_GRAMMAR ? `<div class="pno">${it.displayRank}</div>` : ""}
          <div class="shadow" data-el="sh"></div>
          <div class="img${it.needsPlate ? ' needs-plate' : ''}" data-el="img" style="background-image:url('${imgUrl2}')"></div>
          <div class="plate" data-el="plate">
            <div class="pname">${esc(it.name)}</div>
            <div class="psub">${esc(it.sub)}</div>
          </div>
        </div></div>`);
        life(h,0.5,0.5);
        tlines.push(`tl.fromTo('${h.csel} [data-el="img"]',{opacity:0},{opacity:1,duration:0.5,ease:'power2.out'},${A(h.e+0.05)});`);
        tlines.push(`tl.fromTo('${h.csel} [data-el="plate"]',{y:20,opacity:0},{y:0,opacity:1,duration:0.5,ease:'power2.out'},${A(h.e+0.15)});`);
      }
    }
    // story prop — secondary cutout floats opposite side briefly (data-driven via it.story + it.storyAt)
    if(it.story){ const ss=it.storyAt+0.0; const sv=Math.min(7, Q(next-ss-0.5));
      const storyAsset = `assets/${String(it.story).replaceAll("\\", "/")}`;
      const transparent = transparentStoryArtifact(it);
      const artifactContract = transparent ? ' data-artifact-contract="transparent-image-v1"' : "";
      const storyImageStyle = transparent
        ? transparentArtifactCss(storyAsset)
        : `background:url('${esc(storyAsset)}') center/contain no-repeat;`;
      const h=host(`story${it.n}`, rel(ss), sv, {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="story${it.n}"><div style="position:absolute;left:192px;top:120px;width:560px;height:620px">
        <div data-el="si"${artifactContract} style="position:absolute;inset:0;${storyImageStyle}filter:drop-shadow(16px 28px 32px rgba(44,24,16,0.4))"></div>
      </div></div>`);
      life(h,0.5,0.6);
      tlines.push(`tl.fromTo('${h.csel} [data-el="si"]',{scale:0.9,opacity:0,y:30},{scale:1,opacity:1,y:0,duration:0.8,ease:'power2.out'},${A(h.e+0.1)});`);
      
    }
    // stat2 (beans beef) — must start AFTER story prop fades out (story runs up to 7s + 0.6s fade)
    if(it.stat2){ const storyEnd=it.storyAt+Math.min(7, Q(next-it.storyAt-0.5))+0.6;
      // stat2 sits at y:640-880 — overlaps the storage chip zone, so it must also wait for
      // the Zone B store slot to finish (audit-proven collision otherwise)
      const storeEnd = hasStore ? storeStart + storeDur + 0.3 : 0;
      const s2=Math.max(it.storyAt+6.0, storyEnd+0.3, storeEnd); if(s2<next-2){
      const h=host(`stat2_${it.n}`, rel(s2), Math.min(5, Q(next-s2-0.4)), {l:0,t:0,w:900,h:1080}, `
      <div class="card" data-card-id="stat2_${it.n}"><div class="statc" data-el="s" style="background:rgba(200,51,46,0.95);border-color:#fff;top:640px">
        <div class="num" style="color:#fff">${esc(it.stat2.value)}</div>
        <div class="lbl" style="color:#fff">${esc(it.stat2.label)}</div>
      </div></div>`);
      life(h,0.4,0.45);
      tlines.push(`tl.fromTo('${h.csel} .statc',{x:-40,opacity:0},{x:0,opacity:1,duration:0.5,ease:'power3.out'},${A(h.e+0.05)});`);
      // SFX removed 2026-08-06 -- unbound "impact" role, no approved cue (see the note near the first removal).
    }}
  }

  // ===== POLL interludes / OUTRO chapter content =====
  function fullWash(cid, s, cls, innerWrap, animFn, sfxRole="transition"){
    const h=host(cid, rel(s.start), Q(s.end-s.start), {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="${cid}"><div class="${cls} full clipwipe" data-el="bg"></div>${innerWrap}</div>`);
    // wipe reveal in, fade out (no explicit visibility tl.set — see life() note above; same
    // illegal-double-drive fix applied here)
    tlines.push(`tl.set('${h.sel}',{opacity:1},${h.e.toFixed(4)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="bg"]',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:0.5,ease:'power2.inOut'},${h.e.toFixed(4)});`);
    const out=Q(h.e+h.d-0.45);
    tlines.push(`tl.to('${h.sel}',{opacity:0,duration:0.45,ease:'power2.in'},${out.toFixed(4)});`);
    tlines.push(`tl.set('${h.sel}',{opacity:0},${Q(h.e+h.d).toFixed(4)});`);
    animFn(h);
    // Skip the card-entry whoosh when it would land inside the mandatory chapter-edge
    // quiet margin (first/last 0.95s). No boundary effect is inserted automatically.
    if (h.e + 0.1 >= 0.95) sfx(tlines, h.e+0.1, cue(sfxRole));
  }

  // comment-question interlude (full-frame, wherever it falls chapter-wise)
  // BUG FIX (correction pass 2026-07-12): unlike midLikeCTA/sectionCards, commentQ never had
  // an item-takeover-window skip guard — confirmed real Track 2 overlap (StaticGuard/lint
  // overlapping_clips_same_track) in ch5: commentQ at rel 60-76.88s landed inside item 9's
  // takeover window (0.52-84.88s).
  const commentQBlocked = chItems.some(it =>
    SPECIAL.commentQ.start >= it.announce && SPECIAL.commentQ.start < Math.min((it.exit ?? it.end) - 0.35, end - 0.15));
  if(!commentQBlocked && SPECIAL.commentQ.start>=start && SPECIAL.commentQ.start<end){const s=SPECIAL.commentQ;
    const inner=`<div class="full poll-bg-x" style="position:absolute;inset:0;justify-content:center;align-items:center;display:flex;flex-direction:column;padding:0 180px;text-align:center">
      <div class="poll-kick" data-el="k">A QUICK QUESTION</div>
      <div class="poll-q" data-el="q">${esc(s.q)}</div>
      <div class="poll-foot" data-el="f">${esc(s.foot)}</div></div>`;
    fullWash("commentq", s, "commentq-wash", inner, (h)=>{
      tlines.push(`tl.from('${h.csel} [data-el="k"]',{y:-16,opacity:0,duration:0.4},${A(h.e+0.4)});`);
      tlines.push(`tl.from('${h.csel} [data-el="q"]',{y:30,opacity:0,duration:0.6,ease:'power3.out'},${A(h.e+0.55)});`);
      tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.5},${A(h.e+1.2)});`);
    },"soft-whoosh");
  }
  // mid-roll like CTA — centered 960×200 card (not full-frame, avoids takeover-overlap gate
  // ON ITS OWN, but a full-screen itemTakeover covering the whole item window now still
  // collides with it — skip if it lands inside any item's takeover window this chapter
  // (production overhaul 2026-07-10: items no longer leave gaps for a floating CTA to sit in).
  const likeCtaBlocked = chItems.some(it =>
    SPECIAL.midLikeCTA.start >= it.announce && SPECIAL.midLikeCTA.start < Math.min((it.exit ?? it.end) - 0.35, end - 0.15));
  if(!likeCtaBlocked && SPECIAL.midLikeCTA.start>=start && SPECIAL.midLikeCTA.start<end){const s=SPECIAL.midLikeCTA;
    const h=host("likecta", rel(s.start), Q(s.end-s.start), {l:960,t:600,w:900,h:200},
      `<div class="card" data-card-id="likecta"><div class="like-cta-inline" style="padding:24px 40px;border-left:5px solid var(--terra);background:var(--glass);border-radius:4px;">
        <div class="poll-kick" data-el="k" style="font-size:20px">A SMALL FAVOR</div>
        <div class="poll-q" data-el="l" style="font-size:34px;line-height:1.3">${esc(s.line)}</div>
        <div class="poll-foot" data-el="f" style="font-size:24px;margin-top:8px">${esc(s.foot)}</div></div></div>`);
    life(h,0.4,0.4);
    tlines.push(`tl.from('${h.csel} [data-el="k"]',{y:-12,opacity:0,duration:0.35},${A(h.e+0.2)});`);
    tlines.push(`tl.from('${h.csel} [data-el="l"]',{y:20,opacity:0,duration:0.5,ease:'power3.out'},${A(h.e+0.35)});`);
    tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.4},${A(h.e+0.9)});`);
    }

  // section announce cards (satisfy takeover floor for pure-item chapters)
  // BUG FIX (correction pass 2026-07-11): unlike midLikeCTA just above (which correctly skips
  // itself when it lands inside an item's full-screen takeover window), this loop had NO such
  // guard — a sectionCard could land mid-item and collide on track 2 with that item's own tko
  // card (StaticGuard: "Track 2 clip ... overlaps ... rendering conflicts"), confirmed via
  // sec_179 landing at t=69s inside item 17's takeover window (0.52-85.16s) in ch1.
  for(const sc of (SPECIAL.sectionCards||[])){
    const scBlocked = chItems.some(it =>
      sc.start >= it.announce && sc.start < Math.min((it.exit ?? it.end) - 0.35, end - 0.15));
    if(scBlocked) continue;
    if(sc.start>=start && sc.start<end){
      const inner=`<div class="full"><div class="sec-wrap" data-brand-component-id="chapter-card" data-brand-component-version="1">
        <div class="sec-kick" data-el="k">${esc(sc.kicker)}</div>
        <div class="sec-h" data-el="h">${esc(sc.title)}</div>
        <div class="sec-rule" data-el="r"></div>
        <div class="poll-foot" data-el="s" style="margin-top:30px">${esc(sc.sub)}</div>
      </div></div>`;
      fullWash(`sec_${sc.start}`, sc, "sec-wash", inner, (h)=>{
        tlines.push(`tl.from('${h.csel} [data-el="k"]',{x:-24,opacity:0,duration:0.4},${A(h.e+0.3)});`);
        tlines.push(`tl.from('${h.csel} [data-el="h"]',{y:30,opacity:0,duration:0.6,ease:'power3.out'},${A(h.e+0.5)});`);
        tlines.push(`tl.fromTo('${h.csel} [data-el="r"]',{scaleX:0},{scaleX:1,duration:0.5,ease:'power2.out'},${A(h.e+0.9)});`);
        tlines.push(`tl.from('${h.csel} [data-el="s"]',{opacity:0,duration:0.4},${A(h.e+1.1)});`);
      });
    }
  }

  // midroll tip card (ch3 post-midroll gap filler — prom type adds card variety)
  if(SPECIAL.midrollTip && SPECIAL.midrollTip.start>=start && SPECIAL.midrollTip.start<end){
    const s=SPECIAL.midrollTip;
    const h=host("midroll_tip", rel(s.start), Q(s.end-s.start), {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="midroll_tip"><div class="prom">
        <div class="h" data-el="h">${esc(s.title)}</div>
        <div class="foot" data-el="f">${esc(s.foot)}</div>
      </div></div>`);
    life(h);
    tlines.push(`tl.from('${h.csel} .prom',{y:30,opacity:0,duration:0.5,ease:'power3.out'},${A(h.e)});`);
    tlines.push(`tl.from('${h.csel} [data-el="h"]',{opacity:0,y:18,duration:0.45},${A(h.e+0.2)});`);
    tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.5},${A(h.e+0.8)});`);
    }

  if(SPECIAL.outro.start>=start && SPECIAL.outro.start<end){
    // Outro evidence beats (outro_shot*) precede the closing card sequence — the same real-
    // timing rendering every other section uses, not a card-only close with reviewed evidence
    // sitting unused. Window: from the earliest outro_ beat's own start through SPECIAL.summary's
    // start (summary onward is the pure-card recap/CTA/disclaimer sequence).
    {
      const outroBeats = STORYBOARD_BEATS.filter(b => /^outro_/.test(b.id || "")).sort((a, b) => a.timelineStartSec - b.timelineStartSec);
      if (outroBeats.length) renderBeatSequence(outroBeats, outroBeats[0].timelineStartSec, SPECIAL.summary.start, "outromedia");
    }
    // summary section
    {const s=SPECIAL.summary; const inner=`<div class="full" style="padding:0 180px"><div class="sec-wrap" data-brand-component-id="chapter-card" data-brand-component-version="1">
      <div class="sec-kick" data-el="k">${esc(s.kicker)}</div>
      <div class="sec-h" data-el="h">${esc(s.title)}</div>
      <div class="sec-rule" data-el="r"></div>
      <div class="sec-chips">${s.chips.map((c,i)=>`<div class="sec-chip" data-el="c${i}"><span class="dot"></span><span>${esc(c)}</span></div>`).join("")}</div>
    </div></div>`;
    fullWash("summary", s, "sec-summ", inner, (h)=>{
      tlines.push(`tl.from('${h.csel} [data-el="k"]',{x:-24,opacity:0,duration:0.45},${A(h.e+0.4)});`);
      tlines.push(`tl.from('${h.csel} [data-el="h"]',{y:30,opacity:0,duration:0.6,ease:'power3.out'},${A(h.e+0.6)});`);
      tlines.push(`tl.fromTo('${h.csel} [data-el="r"]',{scaleX:0},{scaleX:1,duration:0.5,ease:'power2.out'},${A(h.e+1.0)});`);
      s.chips.forEach((c,i)=> tlines.push(`tl.from('${h.csel} [data-el="c${i}"]',{x:-30,opacity:0,duration:0.45,ease:'power2.out'},${A(h.e+1.2+i*0.3)});`));
    });}
    // disclaimer lower-third (non-wipe, subtle)
    {const s=SPECIAL.disclaimer; const h=host("disc", rel(s.start), Q(s.end-s.start), {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="disc"><div class="disc"><div class="box" data-el="b"><div class="t">${esc(s.line)}</div></div></div></div>`);
      life(h,0.5,0.5);
      tlines.push(`tl.from('${h.csel} [data-el="b"]',{y:30,opacity:0,duration:0.5,ease:'power2.out'},${A(h.e+0.1)});`);
    }
    // prescription section
    {const s=SPECIAL.prescription; const inner=`<div class="full" style="padding:0 180px"><div class="sec-wrap" data-brand-component-id="chapter-card" data-brand-component-version="1">
      <div class="sec-kick" data-el="k">${esc(s.kicker)}</div>
      <div class="sec-h" data-el="h">${esc(s.title)}</div>
      <div class="sec-rule" data-el="r"></div>
      <div class="sec-chips">${s.chips.map((c,i)=>`<div class="sec-chip" data-el="c${i}"><span class="dot"></span><span>${esc(c)}</span></div>`).join("")}</div>
      <div class="poll-foot" data-el="f" style="text-align:left;margin-top:40px">${esc(s.foot)}</div>
    </div></div>`;
    fullWash("rx", s, "sec-presc", inner, (h)=>{
      tlines.push(`tl.from('${h.csel} [data-el="k"]',{x:-24,opacity:0,duration:0.45},${A(h.e+0.4)});`);
      tlines.push(`tl.from('${h.csel} [data-el="h"]',{y:30,opacity:0,duration:0.6,ease:'power3.out'},${A(h.e+0.6)});`);
      tlines.push(`tl.fromTo('${h.csel} [data-el="r"]',{scaleX:0},{scaleX:1,duration:0.5,ease:'power2.out'},${A(h.e+1.0)});`);
      s.chips.forEach((c,i)=> tlines.push(`tl.from('${h.csel} [data-el="c${i}"]',{x:-30,opacity:0,duration:0.45,ease:'power2.out'},${A(h.e+1.2+i*0.3)});`));
      tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.5},${A(h.e+2.1)});`);
    });}
    // recap rapid-fire
    // recapEnd was previously == poll2.start with ZERO buffer — same-track (2) StaticGuard
    // flagged a self-overlap the instant Q()'s rounding pushed recap's computed end a hair past
    // poll2's start (confirmed EP021: ends 180.84 vs poll2 start 180.80). 0.15s buffer subtracted
    // from the duration (not from poll2.start itself, which stays data-driven) closes this
    // structurally for any episode, not just a one-off timing nudge.
    {const recapStart=SPECIAL.prescription.end, recapEnd=SPECIAL.poll2.start;
     const inner=`<div class="full recap-wrap"><div>
       <div class="recap-title" data-el="t">All <em>${RECAP.length}</em>, one more time</div>
       <div class="recap-grid">${RECAP.map((r,i)=>`<div class="recap-item" data-el="ri${i}"><span class="rn">${RECAP.length-i}</span><span class="rt" style="background-image:url('${r.img}')"></span><span>${esc(r.name)}</span></div>`).join("")}</div>
     </div></div>`;
     const h=host("recap", rel(recapStart), Q(recapEnd-recapStart-0.15), {l:0,t:0,w:1920,h:1080}, `
       <div class="card" data-card-id="recap"><div class="recap-bg full clipwipe" data-el="bg"></div>${inner}</div>`);
     tlines.push(`tl.set('${h.sel}',{opacity:1},${h.e.toFixed(4)});`);
     tlines.push(`tl.fromTo('${h.csel} [data-el="bg"]',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:0.5,ease:'power2.inOut'},${h.e.toFixed(4)});`);
     tlines.push(`tl.from('${h.csel} [data-el="t"]',{y:20,opacity:0,duration:0.5,ease:'power2.out'},${A(h.e+0.3)});`);
     RECAP.forEach((r,i)=>{ const at=rel(r.t);
       // Shortened from 0.35s (2026-07-20): a default-sampled contrast check timestamp can land
       // mid-fade on whichever recap-item is currently animating in; a shorter window reduces how
       // much of the reveal is spent at partial opacity for any future episode's sample points.
       tlines.push(`tl.fromTo('${h.csel} [data-el="ri${i}"]',{x:-20,opacity:0},{x:0,opacity:1,duration:0.22,ease:'back.out(1.4)'},${A(at)});`);
       sfx(tlines, at, cue("reveal-stamp"));
     });
     const out=Q(h.e+h.d-0.45);
     tlines.push(`tl.to('${h.sel}',{opacity:0,duration:0.45,ease:'power2.in'},${out.toFixed(4)});`);
     tlines.push(`tl.set('${h.sel}',{opacity:0},${Q(h.e+h.d).toFixed(4)});`);
    }
    // poll2
    {const s=SPECIAL.poll2; const inner=`<div class="full" style="justify-content:center;align-items:center;display:flex;flex-direction:column;padding:0 200px;text-align:center">
      <div class="poll-kick" data-el="k">ONE LAST QUESTION</div>
      <div class="poll-q" data-el="q">${esc(s.q)}</div>
      <div class="poll-foot" data-el="f">${esc(s.foot)}</div></div>`;
    fullWash("poll2", s, "poll-bg", inner, (h)=>{
      tlines.push(`tl.from('${h.csel} [data-el="k"]',{y:-16,opacity:0,duration:0.4},${A(h.e+0.4)});`);
      tlines.push(`tl.from('${h.csel} [data-el="q"]',{y:30,opacity:0,duration:0.6,ease:'power3.out'},${A(h.e+0.6)});`);
      tlines.push(`tl.from('${h.csel} [data-el="f"]',{opacity:0,duration:0.5},${A(h.e+1.2)});`);
    },"soft-whoosh");}
    // outro
    {const s=SPECIAL.outro; const inner=`<div class="full outro-wrap"><div>
      <div class="outro-line" data-el="l">${esc(s.line)}</div>
      <div class="outro-rule" data-el="r"></div>
      <div class="outro-mark" data-el="m">${esc(s.wordmark)}</div></div></div>`;
    const h=host("outro", rel(s.start), Q(s.end-s.start), {l:0,t:0,w:1920,h:1080}, `
      <div class="card" data-card-id="outro"><div class="outro-bg full" data-el="bg"></div>${inner}</div>`);
    tlines.push(`tl.fromTo('${h.sel}',{opacity:0},{opacity:1,duration:0.6,ease:'power2.out'},${h.e.toFixed(4)});`);
    tlines.push(`tl.from('${h.csel} [data-el="l"]',{y:30,opacity:0,duration:0.8,ease:'power3.out'},${A(h.e+0.5)});`);
    tlines.push(`tl.fromTo('${h.csel} [data-el="r"]',{scaleX:0},{scaleX:1,duration:0.6,ease:'power2.out'},${A(h.e+1.1)});`);
    tlines.push(`tl.from('${h.csel} [data-el="m"]',{opacity:0,x:20,duration:0.8,ease:'power2.out'},${A(h.e+1.3)});`);
    sfx(tlines, h.e+0.3, cue("transition"));
    }
  }

  // ===== progress rail (items chapters) =====
  let railHtml="";
  if(isItemsChapter){
    const span=ITEMS_SPAN.end-ITEMS_SPAN.start;
    const f0=Math.max(0,(start-ITEMS_SPAN.start)/span);
    const f1=Math.min(1,(end-ITEMS_SPAN.start)/span);
    railHtml=`<div class="rail" id="rail"><div class="fill" id="railfill"></div><div class="knob" id="railknob"></div></div>`;
    tlines.push(`tl.set('#railfill',{scaleX:${f0.toFixed(4)}},0);`);
    tlines.push(`tl.set('#railknob',{x:${(f0*1920-7).toFixed(0)}},0);`);
    tlines.push(`tl.to('#railfill',{scaleX:${f1.toFixed(4)},duration:${dur.toFixed(2)},ease:'none'},0);`); // scaleX, not width — width/left/top are banned animatable props
    tlines.push(`tl.to('#railknob',{x:${(f1*1920-7).toFixed(0)},duration:${dur.toFixed(2)},ease:'none'},0);`);
  }

  // ===== BURNED-IN CAPTIONS: emit every cue whose start falls in this chapter's window =====
  // Not a card-host (deliberately outside the collision/coverage/asset-utilization gates — a
  // caption strip is chrome, not overlay content); the fixed 64px bottom reservation plus every
  // bottom-anchored card type's CSS nudge (srcc/tko-src/broll-caption/hook/prom/disc) keeps it
  // collision-free by construction.
  for (let ci = 0; ci < ALL_CAPTION_CUES.length; ci++) {
    const cue = ALL_CAPTION_CUES[ci];
    if (cue.start < start - 0.01 || cue.start >= end - 0.01) continue;
    // READABILITY PACING (2026-07-10): a cue's raw duration (cue.end-cue.start) can be as short
    // as one quick word — flashing by too fast for an older audience to read. Floor the display
    // time at 1.1s, but never past the NEXT cue's actual start (no overlap between cues).
    const next = ALL_CAPTION_CUES[ci + 1];
    const rawD = Math.max(0.35, cue.end - cue.start + 0.15);
    // FIXED (2026-07-14): maxD previously took Math.max(rawD, gap-to-next) — when the padded raw
    // duration itself already crossed the next cue's start, the "no overlap" clamp silently
    // became a no-op and TWO cc-bars were visible at once (EP021 ~1440s double-print). The next
    // cue's start is a hard ceiling, never outvoted by rawD.
    const maxD = next ? Math.max(0.35, next.start - cue.start - 0.05) : rawD;
    const ccE = Q(rel(cue.start)), ccD = Q(Math.min(Math.max(1.1, rawD), maxD));
    const ccId = `cc_${id}_${ccE.toFixed(2).replace(".", "_")}`;
    hosts.push(`<div class="cc-bar" id="${ccId}" data-layout-allow-occlusion="true" style="visibility:hidden;opacity:0"><div class="cc-text">${esc(cue.text)}</div></div>`);
    tlines.push(`tl.set('#${ccId}',{visibility:'visible'},${ccE.toFixed(4)});`);
    tlines.push(`tl.fromTo('#${ccId}',{opacity:0},{opacity:1,duration:0.12},${ccE.toFixed(4)});`);
    tlines.push(`tl.to('#${ccId}',{opacity:0,duration:0.12},${Q(ccE + ccD - 0.12).toFixed(4)});`);
    tlines.push(`tl.set('#${ccId}',{visibility:'hidden'},${Q(ccE + ccD).toFixed(4)});`);
  }

  // No renderer-owned automatic accent or transition. Authored transitions are emitted by
  // emitCatalogTransitionOverlays after typed storyboard/policy validation.

  // ===== SFX SCHEDULER (overhaul 2026-07-12, replaces the 0.18s nudge) ==================
  // EP021 shipped audible SFX pileups and stings smearing into chapter cuts. Rules, enforced
  // here at emission (audit_layout re-verifies as a FAIL gate):
  //   1. MIN_GAP 0.35s between ANY two SFX, regardless of track.
  //   2. Priority classes resolve collisions: 2 = card-entry hits (whoosh/chime/impact),
  //      1 = secondary accents (ping/pop/riser…).
  //      Lower priority shifts later by up to MAX_SHIFT; if it still collides, generation
  //      fails so the authored cue plan is corrected rather than silently losing an element.
  //   3. CHAPTER-EDGE QUIET MARGIN: no SFX inside [0, 0.95] or [dur-0.95, dur]. The renderer
  //      uses a hard cut at chapter boundaries; it adds no wash or boundary hit.
  const MIN_GAP = 0.35, MAX_SHIFT = 0.8;
  const byPrio = SFX_CLIPS.slice().sort((a,b)=> (b.prio-a.prio) || (a.t-b.t));
  const accepted = [];
  const clashes = (t)=> accepted.some(x=>Math.abs(x.t-t)<MIN_GAP);
  for(const c of byPrio){
    if(c.t < 0.95 || c.t > dur-0.95) throw new Error(`gen sfx: ${c.name}@${c.t.toFixed(2)} (${id}) is inside the chapter-edge quiet margin`);
    let t = c.t;
    if(clashes(t)){
      // try shifting later in 0.05 steps up to MAX_SHIFT (never into the tail keep-out)
      let shifted = null;
      for(let s=0.05; s<=MAX_SHIFT; s+=0.05){
        const cand = Q(c.t + s);
        if(cand <= dur-0.95 && !clashes(cand)){ shifted = cand; break; }
      }
      if(shifted == null) throw new Error(`gen sfx: ${c.name}@${c.t.toFixed(2)} (${id}) collides (priority ${c.prio}) and has no legal shift room`);
      t = shifted;
    }
    accepted.push({ ...c, t });
  }
  accepted.sort((a,b)=>a.t-b.t);
  const sfxAudio = accepted.map((c,i)=>{
    assertSfxApproved(c.name);
    const actual = sfxDur(c.name);
    if (actual == null) throw new Error(`gen: cannot probe mandatory assets/sfx/${c.name}.mp3`);
    // Keep the authored interval strictly inside the verified media duration so the
    // clip_media_fit gate cannot accept a slot that outlives its real audio file.
    const slotDur = Math.max(0.05, actual - 0.02);
    return `<audio id="sfx_${id}_${i}" src="assets/sfx/${c.name}.mp3" data-start="${c.t.toFixed(3)}" data-duration="${slotDur.toFixed(4)}" data-track-index="${10+(i%8)}" data-volume="${c.vol}"></audio>`;
  }).join("\n      ");
  SFX_CLIPS.length=0; // reset for next chapter

  // voice audio (the slice's audio, separate from muted video). VO-only episodes have no host
  // footage to show — the storyboard's beat-driven visuals already give gap-free 0-dur coverage,
  // so the bg-video element is simply omitted rather than pointed at a nonexistent file.
  const voice = `<audio id="voice" src="${SLICE_BASENAME}" data-start="0" data-duration="${dur.toFixed(4)}" data-track-index="0" data-volume="1"></audio>`;
  const bgVideo = EPISODE_MODE === "vo-only" ? "" :
    `<div class="video-wrapper" id="video-wrap">
      <video id="bg-video" src="${SLICE_BASENAME}" muted playsinline data-start="0" data-duration="${dur.toFixed(4)}" data-track-index="1"></video>
    </div>`;

  emitCatalogTransitionOverlays();

  const html = `<!doctype html><html lang="en"><head>${HEAD}${treatmentHead}${treatmentCss.length ? `<style data-treatment-styles="true">${treatmentCss.join("\n")}</style>` : ""}</head><body>
  <div id="stage" data-composition-id="${id}" data-start="0" data-duration="${dur.toFixed(4)}" data-fps="${FPS}" data-width="${CANVAS_WIDTH}" data-height="${CANVAS_HEIGHT}" data-look-brand="${esc(LOOK.brand)}" data-look-grade="${esc(LOOK.grade)}" data-look-texture="${esc(LOOK.textureOverlay)}">
    ${bgVideo}
    ${treatmentMedia.join("\n    ")}
    ${railHtml}
    <div class="grain"></div>
    ${hosts.join("\n    ")}
    ${voice}
    ${sfxAudio}
    <script src="assets/vendor/gsap.min.js"></script>
    <script>
    (function(){
      function countup(tl,sel,to,fmt,from,dur,at){var o={v:from};tl.to(o,{v:to,duration:dur,ease:'power1.inOut',onUpdate:function(){var el=document.querySelector(sel);if(!el)return;el.textContent=fmt==='dec1'?o.v.toFixed(1):Math.round(o.v).toLocaleString();}},at);}
      var tl=window.gsap.timeline({paused:true});
      ${tlines.join("\n      ")}
      tl.set({},{}, ${dur.toFixed(4)});
      window.__timelines=window.__timelines||{};
      window.__timelines['${id}']=tl;
    })();
    </script>
  </div></body></html>`.replaceAll("1920px", `${CANVAS_WIDTH}px`).replaceAll("1080px", `${CANVAS_HEIGHT}px`);
  fs.writeFileSync(path.join(chDir, "index.html"), html);
  // Structured render plan: preserve the real timed DOM intervals for audit, rather than
  // letting a generator silently fall back to HTML-regex-only checks.
  const elements = [];
  let ordinal = 0;
  for (const tag of html.matchAll(/<([a-z][\w-]*)(?:\s[^>]*)?>/gi)) {
    const attrs = Object.fromEntries([...tag[0].matchAll(/\s([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const ts = Number(attrs["data-start"]), td = Number(attrs["data-duration"]), track = Number(attrs["data-track-index"]);
    if (!Number.isFinite(ts) || !Number.isFinite(td) || !Number.isFinite(track) || td <= 0) continue;
    let treatmentParams = {};
    if (attrs["data-treatment-params"]) {
      try { treatmentParams = JSON.parse(decodeURIComponent(attrs["data-treatment-params"])); }
      catch { throw new Error(`gen: element ${attrs.id || tag[1]} carries malformed treatmentParams`); }
    }
    const decodeTreatmentBinding = (name, fallback) => {
      if (!attrs[name]) return fallback;
      try { return JSON.parse(decodeURIComponent(attrs[name])); }
      catch { throw new Error(`gen: element ${attrs.id || tag[1]} carries malformed ${name}`); }
    };
    const treatmentAssets = decodeTreatmentBinding("data-treatment-assets", []);
    const treatmentQa = decodeTreatmentBinding("data-treatment-qa-binding", null);
    const treatmentLineage = decodeTreatmentBinding("data-treatment-lineage", {});
    if (!treatmentLineage || typeof treatmentLineage !== "object" || Array.isArray(treatmentLineage)) throw new Error(`gen: element ${attrs.id || tag[1]} carries malformed data-treatment-lineage`);
    if (attrs["data-generic-catalog"] === "true") {
      treatmentLineage.catalogItem ??= {id: attrs["data-catalog-item-id"], version: attrs["data-catalog-item-version"], fixtureCacheKey: attrs["data-catalog-fixture-cache-key"]};
      treatmentLineage.catalogEmission = {sourceSha256: attrs["data-catalog-source-sha256"], emissionSha256: attrs["data-catalog-emission-sha256"], fixtureCacheKey: attrs["data-catalog-fixture-cache-key"]};
    }
    elements.push({
      element_id: attrs.id || `${id}_${tag[1]}_${ordinal++}`,
      ...(attrs["data-storyboard-beat"] ? { beat_id: attrs["data-storyboard-beat"] } : {}),
      chapter: id,
      timeline_start: Q(start + ts),
      timeline_end: Q(start + ts + td),
      track,
      treatmentId: attrs["data-treatment-id"] || treatmentLineage.treatmentId || null,
      treatmentParams: attrs["data-treatment-params"] ? treatmentParams : (treatmentLineage.treatmentParams || treatmentParams),
      treatmentParamsHash: attrs["data-treatment-params-hash"] || null,
      ...(attrs["data-generic-catalog"] === "true" ? {catalogItemId: attrs["data-catalog-item-id"], catalogItemVersion: attrs["data-catalog-item-version"], catalogFixtureCacheKey: attrs["data-catalog-fixture-cache-key"], catalogSourceSha256: attrs["data-catalog-source-sha256"], catalogEmissionSha256: attrs["data-catalog-emission-sha256"]} : {}),
      assetClass: attrs["data-treatment-asset-class"] || treatmentLineage.assetClass || null,
      rightsPolicyId: attrs["data-treatment-rights"] || treatmentLineage.rightsPolicyId || null,
      qaProfileId: attrs["data-treatment-qa-profile"] || attrs["data-treatment-qa"] || treatmentLineage.qaProfileId || null,
      treatmentRationale: attrs["data-treatment-rationale"] || treatmentLineage.treatmentRationale || null,
      treatmentLineage,
      assets: treatmentAssets,
      qa: treatmentQa,
      renderer: attrs["data-treatment-renderer"] ? {
        id: attrs["data-treatment-id"] || "",
        kind: attrs["data-treatment-kind"] || "inline",
        module: attrs["data-treatment-renderer"],
        qaProfile: attrs["data-treatment-qa"] || "",
      } : null,
    });
  }
  return { id, start, dur, file: `${id}/index.html`, elements, catalogEmissions };
}

// SFX collection (module-level, flushed per chapter)
const SFX_CLIPS=[];
// Priority 2 = card-entry hit, 1 = secondary accent. Default derives from the sound's role.
const SFX_PRIO = {whoosh:2,chime:2,"impact-bass-1":2,"impact-bass-2":2,"whoosh-short":2,"whoosh-cinematic":2,"soft-whoosh":2,"evidence-tick":1,ping:1,pop:1,sparkle:1,notification:1,riser:1,"click-soft":1,click:1};
// Every third-party video carries a lower-left CREDIT label for its complete on-screen duration.
// The resolved channel config owns the small, semi-transparent, title-safe placement. Third-party
// source audio is never mixed.
function emitSourceCreditChip(hosts, tlines, id, startSec, durSec, creditText, { entire = false, position = "bottom-left", creditFor = id } = {}){
  const start = Q(startSec), dur = Q(durSec);
  if (dur <= 0) return;
  if (position !== "bottom-left") throw new Error(`credit annotation has unsupported position: ${position}`);
  const style = CREATIVE_CONTRACT.domainStrategy?.sourcing?.sourceCreditOverlay || CREATIVE_CONTRACT.attribution?.excerptPolicy?.overlay || {};
  const opacity = Number(style.opacity ?? 0.63), safe = Number(style.safeInsetPx ?? style.titleSafeInsetPx ?? 192), bottom = Number(style.bottomInsetPx ?? style.bottomSafeInsetPx ?? 300);
  const fontPx = Number(style.fontPxAt1080p ?? style.minimumFontPxAt1080p ?? 19) * CANVAS_HEIGHT / 1080;
  const weight = Number(style.fontWeight ?? 400), color = style.color || style.textColor || "#FFFFFF", shadow = style.shadow || "0 1px 4px rgba(0,0,0,0.42)";
  const label = /^CREDIT:\s*/i.test(String(creditText)) ? String(creditText) : `CREDIT: ${creditText}`;
  const height = Math.ceil(fontPx * 1.5), top = Math.round(CANVAS_HEIGHT - bottom - height);
  const width = Math.min(720, Math.max(120, Math.ceil(label.length * fontPx * 0.58 + 4)));
  hosts.push(`<div class="card-host clip" data-card-id="${id}" data-layout-role="source-credit" data-credit-for="${esc(creditFor)}" data-credit-position="bottom-left" data-start="${start.toFixed(4)}" data-duration="${dur.toFixed(4)}" data-track-index="9" style="left:${safe}px;top:${top}px;width:${width}px;height:${height}px;z-index:41;visibility:hidden;opacity:0;"><div class="card" data-card-id="${id}" style="display:block;width:${width}px;height:${height}px;overflow:hidden;background:none;border:0;box-shadow:none;padding:0;max-width:720px;"><span style="font-family:var(--font-body);font-weight:${weight};font-size:${fontPx.toFixed(2)}px;color:${color};opacity:${opacity};text-shadow:${shadow};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(label)}</span></div></div>`);
  if (entire || dur <= 0.6) {
    const fade = Math.min(0.15, dur / 4);
    tlines.push(`tl.fromTo('.card-host[data-card-id="${id}"]',{opacity:0},{opacity:1,duration:${fade},ease:'power2.out'},${start.toFixed(4)});`);
    tlines.push(`tl.to('.card-host[data-card-id="${id}"]',{opacity:1,duration:${Math.max(0,dur-2*fade)},ease:'none'},${Q(start+fade).toFixed(4)});`);
    tlines.push(`tl.to('.card-host[data-card-id="${id}"]',{opacity:0,duration:${fade},ease:'power2.in'},${Q(start+dur-fade).toFixed(4)});`);
    tlines.push(`tl.set('.card-host[data-card-id="${id}"]',{opacity:0},${Q(start+dur).toFixed(4)});`);
    return;
  }
  tlines.push(`tl.fromTo('.card-host[data-card-id="${id}"]',{opacity:0},{opacity:1,duration:.15,ease:'power2.out'},${start.toFixed(4)});`);
  tlines.push(`tl.to('.card-host[data-card-id="${id}"]',{opacity:1,duration:${Q(dur-.3).toFixed(4)},ease:'none'},${Q(start+.15).toFixed(4)});`);
  tlines.push(`tl.to('.card-host[data-card-id="${id}"]',{opacity:0,duration:.15,ease:'power2.in'},${Q(start+dur-.15).toFixed(4)});`);
}

function sfx(tlines, absRel, name, prio){
  const vol = ({chime:0.5,whoosh:0.45,"whoosh-short":0.4,ping:0.5,pop:0.4,sparkle:0.5,notification:0.5,"impact-bass-1":0.55,riser:0.4,"soft-whoosh":0.4,"evidence-tick":0.45})[name]||0.45;
  SFX_CLIPS.push({ t: Q(absRel), name, vol, prio: prio ?? SFX_PRIO[name] ?? 1 });
}

// ---- run ----
const manifest=[];
for(const ch of CHAPTERS){ manifest.push(buildChapter(ch)); }
fs.writeFileSync(path.join(OUT,"manifest.json"), JSON.stringify(manifest,null,2));
fs.writeFileSync(path.join(ROOT,"build","render_plan.json"), JSON.stringify({
  episode: EPISODE_ID,
  generatedAt: new Date().toISOString(),
  catalogEmissions: manifest.flatMap(chapter => chapter.catalogEmissions || []),
  elements: manifest.flatMap(m => m.elements || [])
}, null, 2));
console.log("Generated chapters:", manifest.map(m=>`${m.id} (${m.dur}s)`).join(", "));
