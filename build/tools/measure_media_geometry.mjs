#!/usr/bin/env node
// MEASURE MEDIA GEOMETRY (2026-08-06). Probes the real pixel dimensions of every asset the locked
// storyboard actually uses and resolves each one's framing per build/config/media_framing_policy.json,
// writing build/media_geometry.json for gen.mjs and the audit gates to consume.
//
// WHY IT IS A SEPARATE STAGE. gen.mjs must stay deterministic and fast: shelling out ~200 ffprobes
// inside the render path would make the composition's content depend on process timing and on
// ffprobe's presence, and a probe failure mid-render is unrecoverable. Measuring once, up front,
// into a hash-checkable artifact keeps the renderer reading numbers instead of measuring them.
//
// WHY IT FAILS CLOSED. An asset that cannot be probed gets framing:null and is counted in
// `unmeasured`. Callers must refuse to render it rather than fall back to a centre crop -- see
// lib/media_geometry.mjs's header for what a silent centre crop costs on a document or map.
//
// Usage: node build/tools/measure_media_geometry.mjs <EPxxx> [--json]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadFramingPolicy, motionFitsFraming, probeGeometry, resolveFraming } from "./lib/media_geometry.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const episode = args.find((a) => /^EP\d{3}$/i.test(a))?.toUpperCase();
if (!episode) {
  console.error("usage: node build/tools/measure_media_geometry.mjs <EPxxx> [--json]");
  process.exit(1);
}

verifyGateIntegrity("measure_media_geometry.mjs");

const policy = loadFramingPolicy(ROOT);
const OUT = path.join(ROOT, "build", "media_geometry.json");

// Media kind is resolved from the storyboard's own declaration where it exists, because a scanned
// newspaper and a food photograph are both ".jpg" and only the plan knows which is which. The
// extension is the last resort, never the first.
const finalPath = path.join(ROOT, "build", "storyboard", "final.json");
const declaredKinds = new Map();
const declaredRegions = new Set();
const declaredMotion = new Map();
if (fs.existsSync(finalPath)) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(finalPath, "utf8")); }
  catch (error) { console.error(`storyboard final.json is unparseable: ${error.message}`); process.exit(1); }
  for (const beat of doc?.beats || doc?.scenes || []) {
    const media = beat?.media;
    if (!media?.file) continue;
    const key = String(media.file).replaceAll("\\", "/");
    if (media.mediaKind || media.sourceKind || media.mediaType) {
      declaredKinds.set(key, String(media.mediaKind || media.sourceKind || media.mediaType).toLowerCase());
    }
    if (media.region || media.labelRegion) declaredRegions.add(key);
    if (media.motionTreatment) {
      const rows = declaredMotion.get(key) || [];
      rows.push({ beatId: String(beat?.id || "unknown"), motionTreatment: String(media.motionTreatment) });
      declaredMotion.set(key, rows);
    }
  }
}

// Geometry runs before the compatibility serializer. The compiled storyboard is the authoritative
// producer for this exact bound order; compile_storyboard verifies its mediaRows element by element.
const compiledPath = path.join(ROOT, "build", "storyboard_compiled.json");
let compiled;
try { compiled = JSON.parse(fs.readFileSync(compiledPath, "utf8")); }
catch (error) { console.error(`storyboard_compiled.json is required for LOCKED_MEDIA_PATHS: ${error.message}`); process.exit(1); }
if (!Array.isArray(compiled.mediaRows)) { console.error("storyboard_compiled.json has no mediaRows[] — cannot measure a guessed locked-media set"); process.exit(1); }
const lockedMediaPaths = compiled.mediaRows.map((row, index) => {
  if (!row?.file) { console.error(`storyboard_compiled.json mediaRows[${index}].file is missing — locked media completeness cannot be evaluated`); process.exit(1); }
  return String(row.file).replaceAll("\\", "/");
});

// LOCKED_MEDIA_PATHS covers the storyboard's bound media, but gen.mjs also hosts b-roll from
// assets/stock (ITEMS[].stock) and illustrations from assets/illus, and those hosts need framing
// for the same reason. Measuring only the locked list would leave gen.mjs's framingFor() failing
// closed on assets that are legitimately in use, so sweep the media roots as well. Measuring an
// asset that turns out to be unused is free; missing one that IS used halts the render.
const MEDIA_ROOTS = ["assets/history", "assets/stock", "assets/illus", "assets/cutouts", "assets/generated", "assets/maps"];
const VIDEO_EXT = /\.(mp4|mov|webm|mkv|m4v)$/i;
const MEDIA_EXT = /\.(jpe?g|png|webp|gif|bmp|tiff?|mp4|mov|webm|mkv|m4v)$/i;

function walkMedia(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // _review/ holds candidate pools and JSON staging, not bound media -- skip it or the sweep
    // balloons from ~200 files to several thousand rejected candidates.
    if (entry.isDirectory()) { if (entry.name !== "_review") walkMedia(path.join(dir, entry.name), out); }
    else if (MEDIA_EXT.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

const discovered = MEDIA_ROOTS.flatMap((rel) => walkMedia(path.join(ROOT, rel)))
  .map((abs) => path.relative(ROOT, abs).replaceAll("\\", "/"));
const paths = [...new Set([
  ...lockedMediaPaths,
  ...discovered,
])].sort();
if (!paths.length) {
  console.error("no bound media found in LOCKED_MEDIA_PATHS or the media roots -- gen.mjs would have nothing to host");
  process.exit(1);
}

// POSTER FRAMES FOR PILLARBOX/LETTERBOX VIDEO. A blurred backdrop behind a contained clip needs a
// source to blur. Running a SECOND <video> of the same file as the backdrop would double decode
// cost on every such beat and put two independently-seeked media elements on one frame, which is
// exactly the kind of timing coupling that makes a deterministic capture flap. A single still
// frame is cheaper, cannot drift, and is what the look actually calls for -- the backdrop is a
// colour-and-shape wash, and animating it would fight the contained clip for attention.
// Generated posters are episode-scoped media, not build metadata. Keep them below assets/ so
// chapter-local assets junctions expose the same URL on Windows, local HyperFrames, EC2 and Lambda.
const POSTER_DIR = path.join(ROOT, "assets", "framing_posters");

function extractPoster(absFile, rel, durationSec) {
  fs.mkdirSync(POSTER_DIR, { recursive: true });
  // Name by content identity, not by beat: the same clip reused across beats yields one poster.
  const stat = fs.statSync(absFile);
  const key = createHash("sha256").update(`${rel}:${stat.size}:${Math.round(durationSec * 1000)}`).digest("hex").slice(0, 16);
  const out = path.join(POSTER_DIR, `${key}.jpg`);
  const relOut = path.relative(ROOT, out).replaceAll("\\", "/");
  if (fs.existsSync(out)) return relOut;

  // Seek to the midpoint: the first frame of a stock clip is frequently a fade-in from black,
  // which would make the backdrop a black rectangle rather than a wash of the clip's own colour.
  const seek = durationSec > 0 ? Math.max(0, durationSec / 2) : 0;
  const run = spawnSync(
    process.env.FFMPEG_PATH || "ffmpeg",
    ["-v", "error", "-ss", seek.toFixed(3), "-i", absFile, "-frames:v", "1", "-q:v", "4", "-y", out],
    { encoding: "utf8" },
  );
  if (run.status !== 0 || !fs.existsSync(out)) return null;
  return relOut;
}

/**
 * Mean luminance of a source, 0..1. Used to pick a backdrop that CONTRASTS with the inset so the
 * card separates from what is behind it -- a dark clip on a dark grid is a card that disappears.
 * Measured by scaling the whole frame to a single pixel, which is exactly a mean and costs one
 * cheap ffmpeg call. Returns undefined when it cannot be read; the caller then falls back to
 * palette-only selection rather than assuming a value and choosing badly on a guess.
 */
function meanLuminance(absFile, isVideo, durationSec) {
  const seek = isVideo && durationSec > 0 ? ["-ss", (durationSec / 2).toFixed(3)] : [];
  const run = spawnSync(
    process.env.FFMPEG_PATH || "ffmpeg",
    ["-v", "error", ...seek, "-i", absFile, "-vf", "scale=1:1", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
    { encoding: "buffer", maxBuffer: 1024 },
  );
  if (run.status !== 0 || !run.stdout?.length) return undefined;
  return Number((run.stdout[0] / 255).toFixed(3));
}

const assets = {};
const unmeasured = [];
const tally = {};
const upscaleFails = [];
const posterFailures = [];
const motionIncompatibilities = [];

for (const rel of paths) {
  const abs = path.join(ROOT, rel);
  const probe = probeGeometry(abs);
  if (probe.error) {
    unmeasured.push({ file: rel, error: probe.error });
    assets[rel] = { framing: null, error: probe.error };
    continue;
  }
  const mediaKind = declaredKinds.get(rel) || (/\.(mp4|mov|webm|mkv)$/i.test(rel) ? "video" : "image");
  const resolved = resolveFraming({
    width: probe.width,
    height: probe.height,
    mediaKind,
    hasRegion: declaredRegions.has(rel),
    policy,
  });
  tally[resolved.framing] = (tally[resolved.framing] || 0) + 1;
  if (resolved.upscale === "fail") upscaleFails.push({ file: rel, ratio: Number(resolved.upscaleRatio.toFixed(2)) });

  // The locked storyboard authors motion before real pixel geometry is measured. Resolve that
  // dependency here, at the first stage that knows both facts. Without this check a portrait or
  // low-resolution still can declare lateral-drift while geometry requires containment/inset.
  for (const row of declaredMotion.get(rel) || []) {
    const verdict = motionFitsFraming(row.motionTreatment, resolved.framing, policy);
    if (!verdict.ok) motionIncompatibilities.push({
      file: rel, beatId: row.beatId, motionTreatment: row.motionTreatment,
      framing: resolved.framing, reason: verdict.reason,
    });
  }

  // Only moving sources that will actually be contained need a poster; a still can blur a scaled
  // copy of itself directly in CSS with no extra file.
  //
  // The discriminator is the container, NOT ffprobe's stream type: ffprobe reports a JPEG as a
  // codec_type=video mjpeg stream, so `hasVideoStream` is true for every still and routed nine of
  // them into pointless poster extraction on the first real run.
  let posterFile;
  if (VIDEO_EXT.test(rel) && probe.durationSec > 0 && ["pillarbox-blur", "letterbox-blur"].includes(resolved.framing)) {
    posterFile = extractPoster(abs, rel, probe.durationSec);
    if (!posterFile) posterFailures.push(rel);
  }

  assets[rel] = {
    width: probe.width,
    height: probe.height,
    durationSec: probe.durationSec || undefined,
    mediaKind,
    framing: resolved.framing,
    framingReason: resolved.reason,
    cropLoss: Number(resolved.cropLoss.toFixed(4)),
    upscaleRatio: Number(resolved.upscaleRatio.toFixed(3)),
    upscale: resolved.upscale,
    allowsMotion: resolved.allowsMotion,
    posterFile,
    // Only insets need this -- it exists solely to drive contrast-based backdrop selection, and
    // measuring all 238 assets would spend an ffmpeg call per file for a value nothing reads.
    meanLuminance: resolved.framing === "inset-card"
      ? meanLuminance(abs, VIDEO_EXT.test(rel), probe.durationSec)
      : undefined,
  };
}

const document = {
  schemaVersion: 1,
  episode,
  measuredAt: new Date().toISOString(),
  policyVersion: policy.schemaVersion,
  canvas: policy.canvas,
  totals: {
    assets: paths.length,
    unmeasured: unmeasured.length,
    byFraming: tally,
    upscaleFails: upscaleFails.length,
    posterFailures: posterFailures.length,
    motionIncompatibilities: motionIncompatibilities.length,
  },
  assets,
  unmeasured,
  upscaleFails,
  posterFailures,
  motionIncompatibilities,
};
fs.writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);

if (asJson) { console.log(JSON.stringify(document.totals, null, 2)); }
else {
  console.log(`MEDIA GEOMETRY (${episode}): ${paths.length} assets measured -> ${path.relative(ROOT, OUT)}`);
  for (const [framing, count] of Object.entries(tally).sort((a, b) => b[1] - a[1])) {
    const share = ((count / paths.length) * 100).toFixed(1);
    console.log(`  ${framing.padEnd(16)} ${String(count).padStart(4)}  ${share}%`);
  }
  if (upscaleFails.length) console.log(`  ! ${upscaleFails.length} asset(s) exceed the upscale-fail ratio and may not be used full-frame`);
  if (unmeasured.length) console.log(`  ! ${unmeasured.length} asset(s) could not be measured; these must not render`);
  if (motionIncompatibilities.length) console.log(`  ! ${motionIncompatibilities.length} locked motion treatment(s) contradict resolved framing`);
}

// Unmeasured assets are a hard failure: the whole point is that an unknown source may not be
// silently centre-cropped. A missing poster is equally fatal for the clip that needed it -- the
// alternative is falling back to the centre crop this stage exists to prevent. Upscale failures
// are reported but do not block here: the storyboard gate decides whether the asset is used
// full-frame or reframed as an inset.
if (posterFailures.length) {
  console.error(`  ! ${posterFailures.length} contained clip(s) have no backdrop poster; they cannot be framed without one`);
}
if (motionIncompatibilities.length) {
  for (const row of motionIncompatibilities) console.error(`  ! ${row.beatId}: ${row.file}: ${row.reason}`);
}
if (unmeasured.length || posterFailures.length || motionIncompatibilities.length) process.exit(1);
