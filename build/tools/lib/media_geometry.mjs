// MEDIA GEOMETRY + FRAMING RESOLVER (2026-08-06).
//
// WHY THIS EXISTS. Every media host in gen.mjs was `width:1920px;height:1080px;object-fit:cover`
// -- b-roll video, storyboard video, illustration stills, background-image stills. `cover` on a
// source narrower than 16:9 centre-crops it. A 3:4 archival scan loses 44% of its height; a 1:1
// Wikimedia photograph loses 44%; a portrait phone clip loses 62%. For a food beauty shot that is
// ordinary editorial framing. For a document, a map, a newspaper page, or a scanned blueprint it
// silently destroys the evidence the beat was built to show, and every downstream gate still
// passes because the asset IS present and IS on screen.
//
// image_treatment_policy.json already says layered-blur is "bestFor ... portrait or mixed
// aspect-ratio source" -- but nothing measured a source's aspect ratio, so that sentence could
// never be acted on. This module supplies the measurement, and media_framing_policy.json supplies
// the rule that consumes it.
//
// FAIL CLOSED. An asset whose real pixel dimensions cannot be read returns framing `null` with a
// reason. The caller must treat that as a planning failure. Defaulting an unmeasured source to
// full-bleed is exactly the silent centre-crop this module exists to remove.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import sharp from "sharp";
const require=createRequire(import.meta.url);
const ffprobePath=()=>{if(process.env.FFPROBE_PATH)return process.env.FFPROBE_PATH;try{return require("ffprobe-static").path;}catch{return "ffprobe";}};

let cachedPolicy;

export function loadFramingPolicy(root) {
  if (cachedPolicy) return cachedPolicy;
  const file = path.join(root, "build", "config", "media_framing_policy.json");
  cachedPolicy = JSON.parse(fs.readFileSync(file, "utf8"));
  return cachedPolicy;
}

/** Reset the module-level policy cache. Tests load more than one policy in one process. */
export function _resetPolicyCache() { cachedPolicy = undefined; }

/**
 * Measure a media file's real pixel dimensions with ffprobe. Works for stills and video alike --
 * ffprobe reads PNG/JPEG/WebP/TIFF headers as single-frame streams.
 *
 * @returns {{width:number,height:number,durationSec:number,hasVideoStream:boolean}|{error:string}}
 */
export function probeGeometry(file) {
  if (!fs.existsSync(file)) return { error: `file does not exist: ${file}` };
  const probe = spawnSync(
    ffprobePath(),
    ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,color_space,color_transfer,color_primaries", "-of", "json", file],
    { encoding: "utf8" },
  );
  if (probe.status !== 0) return { error: `ffprobe failed: ${String(probe.stderr || "").slice(-300)}` };

  let info;
  try { info = JSON.parse(probe.stdout || "{}"); }
  catch { return { error: "ffprobe returned unparseable JSON" }; }

  const streams = Array.isArray(info.streams) ? info.streams : [];
  const visual = streams.find((s) => s.codec_type === "video" && Number(s.width) > 0 && Number(s.height) > 0);
  if (!visual) return { error: "no visual stream with readable dimensions" };

  return {
    width: Number(visual.width),
    height: Number(visual.height),
    durationSec: Number(info.format?.duration) || 0,
    hasVideoStream: streams.filter((s) => s.codec_type === "video").length > 0,
    colorSpace: ["", "unknown", "unspecified"].includes(String(visual.color_space || "").toLowerCase()) ? null : String(visual.color_space).toLowerCase(),
    colorTransfer: ["", "unknown", "unspecified"].includes(String(visual.color_transfer || "").toLowerCase()) ? null : String(visual.color_transfer).toLowerCase(),
    colorPrimaries: ["", "unknown", "unspecified"].includes(String(visual.color_primaries || "").toLowerCase()) ? null : String(visual.color_primaries).toLowerCase(),
  };
}

/**
 * Fraction of the source lost to a centre crop that fills the canvas.
 * Symmetric: it is the shortfall of the narrower ratio against the wider one, whichever side the
 * mismatch falls on. 16:9 into 16:9 is 0; 1:1 into 16:9 is 0.4375; 16:9 into 9:16 is 0.6836.
 */
export function cropLoss(sourceAspect, canvasAspect) {
  if (!(sourceAspect > 0) || !(canvasAspect > 0)) return NaN;
  return 1 - Math.min(sourceAspect, canvasAspect) / Math.max(sourceAspect, canvasAspect);
}

/**
 * Resolve how a measured source should occupy the canvas.
 *
 * @param {object}  options
 * @param {number}  options.width         measured source width in pixels
 * @param {number}  options.height        measured source height in pixels
 * @param {string}  [options.mediaKind]   e.g. "image","video","document","map","screenshot","newspaper"
 * @param {boolean} [options.textBearing] override; defaults to whether mediaKind is a text-bearing kind
 * @param {boolean} [options.hasRegion]   a labelRegion/crop region was declared for this asset
 * @param {object}  options.policy        loadFramingPolicy() result
 * @returns {{framing:string|null, reason:string, cropLoss:number, sourceAspect:number,
 *            upscaleRatio:number, upscale:"ok"|"warn"|"fail", allowsMotion:string[]}}
 */
export function resolveFraming({ width, height, mediaKind, textBearing, hasRegion = false, policy }) {
  const { canvas, thresholds, framings, textBearingKinds } = policy;
  const canvasAspect = canvas.width / canvas.height;

  if (!(Number(width) > 0) || !(Number(height) > 0)) {
    return {
      framing: null,
      reason: "source dimensions are unmeasured; framing must not fall back to a centre crop of an unknown source",
      cropLoss: NaN, sourceAspect: NaN, upscaleRatio: NaN, upscale: "fail", allowsMotion: [],
    };
  }

  const sourceAspect = width / height;
  const loss = cropLoss(sourceAspect, canvasAspect);
  const isText = textBearing ?? textBearingKinds.includes(String(mediaKind || "").toLowerCase());

  // Upscale is measured against the axis the source actually has to fill, which depends on the
  // fit: a contained portrait only has to reach canvas HEIGHT, so judging it on width would
  // reject perfectly usable tall scans.
  const neededScale = isText || loss > thresholds.acceptableCropLoss
    ? Math.min(canvas.width / width, canvas.height / height)   // contain
    : Math.max(canvas.width / width, canvas.height / height);  // cover
  const upscaleRatio = Math.max(1, neededScale);
  const upscale = upscaleRatio >= thresholds.upscaleFailRatio ? "fail"
    : upscaleRatio >= thresholds.upscaleWarnRatio ? "warn" : "ok";

  const decide = () => {
    // A source too small to fill the canvas is not a reject -- it is a source that must not be
    // BLOWN UP. Stretching a 640x480 clip 2.25x to fill 1080p ships visibly soft footage; showing
    // it at (or near) its native size on a branded backdrop is what an editor actually does, and
    // it reads as deliberate rather than degraded. This decision outranks aspect ratio: a small
    // source's problem is pixels, not shape.
    if (upscale === "fail") {
      return ["inset-card", `source is ${width}x${height}; filling the canvas would upscale it ${upscaleRatio.toFixed(2)}x, so it is presented inset on a branded backdrop at close to native size`];
    }
    if (isText) {
      const longEdgeRatio = Math.max(width, height) / Math.max(canvas.width, canvas.height);
      if (longEdgeRatio >= thresholds.detailCropMinLongEdgeRatio && hasRegion) {
        return ["detail-crop", `text-bearing source at ${longEdgeRatio.toFixed(1)}x the canvas long edge with a declared region: a whole-page fit would render the text illegible`];
      }
      return ["document-fit", longEdgeRatio >= thresholds.detailCropMinLongEdgeRatio
        ? `text-bearing source at ${longEdgeRatio.toFixed(1)}x the canvas long edge, but no region was declared, so it can only be shown whole`
        : "text-bearing source that fits the canvas at a legible size"];
    }
    if (loss <= thresholds.negligibleCropLoss) {
      return ["full-bleed", `aspect ${sourceAspect.toFixed(3)} matches the canvas within ${(thresholds.negligibleCropLoss * 100).toFixed(0)}%`];
    }
    if (loss <= thresholds.acceptableCropLoss) {
      return ["full-bleed", `centre crop loses ${(loss * 100).toFixed(0)}%, within the ${(thresholds.acceptableCropLoss * 100).toFixed(0)}% editorial tolerance`];
    }
    return sourceAspect < canvasAspect
      ? ["pillarbox-blur", `source is narrower than the canvas; a centre crop would discard ${(loss * 100).toFixed(0)}% of its height`]
      : ["letterbox-blur", `source is wider than the canvas; a centre crop would discard ${(loss * 100).toFixed(0)}% of its width`];
  };

  const [framing, reason] = decide();
  return {
    framing, reason,
    cropLoss: loss,
    sourceAspect,
    upscaleRatio,
    upscale,
    allowsMotion: framings[framing]?.allowsMotion ?? [],
  };
}

/**
 * Is a motion treatment compatible with a resolved framing? A push that relies on off-frame image
 * (lateral-drift) is meaningless once the source is contained inside a pillarbox -- there is no
 * off-frame image left to pan across.
 */
export function motionFitsFraming(motionTreatment, framing, policy) {
  const allowed = policy.framings?.[framing]?.allowsMotion;
  if (!Array.isArray(allowed)) return { ok: false, reason: `unknown framing ${JSON.stringify(framing)}` };
  if (allowed.includes(motionTreatment)) return { ok: true, reason: "" };
  return {
    ok: false,
    reason: `motionTreatment ${JSON.stringify(motionTreatment)} is not compatible with framing ${JSON.stringify(framing)} (allowed: ${allowed.join(", ")})`,
  };
}

const VISUAL_FINGERPRINT_SIZE = 32;
const VISUAL_EMBEDDING_GRID = 8;

/** Build a stable, local appearance embedding and DCT perceptual hash from decoded RGB pixels. */
export function fingerprintRgbPixels(pixels, width, height, channels = 3) {
  if (!(pixels instanceof Uint8Array) || width !== VISUAL_FINGERPRINT_SIZE || height !== VISUAL_FINGERPRINT_SIZE || channels < 3 || pixels.length < width * height * channels) {
    throw new Error("visual fingerprint requires a 32x32 RGB pixel buffer");
  }
  const gray = new Float64Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    const offset = i * channels;
    gray[i] = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114;
  }

  const coefficients = [];
  for (let v = 0; v < 8; v += 1) for (let u = 0; u < 8; u += 1) {
    let sum = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      sum += gray[y * width + x] * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * width)) * Math.cos(((2 * y + 1) * v * Math.PI) / (2 * height));
    }
    coefficients.push({u, v, value: sum});
  }
  const lowFrequency = coefficients.filter(row => row.u + row.v > 0).map(row => row.value).sort((a, b) => a - b);
  const median = lowFrequency[Math.floor(lowFrequency.length / 2)];
  let bits = 0n, bitIndex = 0n;
  for (const row of coefficients) {
    if (row.u + row.v === 0) continue;
    if (row.value >= median) bits |= 1n << bitIndex;
    bitIndex += 1n;
    if (bitIndex === 64n) break;
  }

  const luminance = [], chromaRG = [], chromaBG = [];
  for (let gy = 0; gy < VISUAL_EMBEDDING_GRID; gy += 1) for (let gx = 0; gx < VISUAL_EMBEDDING_GRID; gx += 1) {
    let r = 0, g = 0, b = 0, count = 0;
    for (let y = gy * 4; y < (gy + 1) * 4; y += 1) for (let x = gx * 4; x < (gx + 1) * 4; x += 1) {
      const offset = (y * width + x) * channels;
      r += pixels[offset]; g += pixels[offset + 1]; b += pixels[offset + 2]; count += 1;
    }
    r /= count; g /= count; b /= count;
    luminance.push((r * 0.299 + g * 0.587 + b * 0.114) / 255);
    chromaRG.push((r - g) / 255); chromaBG.push((b - g) / 255);
  }
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const yMean = mean(luminance), rgMean = mean(chromaRG), bgMean = mean(chromaBG);
  const vector = [yMean, rgMean, bgMean, ...luminance.map(value => value - yMean), ...chromaRG.map(value => value - rgMean), ...chromaBG.map(value => value - bgMean)];
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  const embedding = length > 1e-9 ? vector.map(value => Number((value / length).toFixed(6))) : vector.map(() => 0);
  return {algorithm: "dct-phash64+spatial-color-embedding-v1", perceptualHash: bits.toString(16).padStart(16, "0"), embedding};
}

export async function fingerprintVisualFile(file) {
  const {data, info} = await sharp(file).rotate().toColourspace("srgb").resize(VISUAL_FINGERPRINT_SIZE, VISUAL_FINGERPRINT_SIZE, {fit: "fill", kernel: "lanczos3"}).removeAlpha().raw().toBuffer({resolveWithObject: true});
  return fingerprintRgbPixels(data, info.width, info.height, info.channels);
}

/** Fingerprint a decoded P05/P08 frame without writing another media file. */
export async function fingerprintVisualBuffer(buffer) {
  const {data, info} = await sharp(buffer).rotate().toColourspace("srgb").resize(VISUAL_FINGERPRINT_SIZE, VISUAL_FINGERPRINT_SIZE, {fit: "fill", kernel: "lanczos3"}).removeAlpha().raw().toBuffer({resolveWithObject: true});
  return fingerprintRgbPixels(data, info.width, info.height, info.channels);
}

export async function fingerprintRgbFrame(pixels, width, height, channels = 3) {
  const {data, info} = await sharp(pixels, {raw: {width, height, channels}}).resize(VISUAL_FINGERPRINT_SIZE, VISUAL_FINGERPRINT_SIZE, {fit: "fill", kernel: "lanczos3"}).raw().toBuffer({resolveWithObject: true});
  return fingerprintRgbPixels(data, info.width, info.height, info.channels);
}

export function compareVisualFingerprints(a, b) {
  if (!a?.perceptualHash || !b?.perceptualHash || !Array.isArray(a.embedding) || !Array.isArray(b.embedding) || a.embedding.length !== b.embedding.length) {
    throw new Error("visual comparison requires two complete, compatible fingerprints");
  }
  let differing = BigInt(`0x${a.perceptualHash}`) ^ BigInt(`0x${b.perceptualHash}`), hammingDistance = 0;
  while (differing) { hammingDistance += Number(differing & 1n); differing >>= 1n; }
  const cosineSimilarity = a.embedding.reduce((sum, value, index) => sum + value * b.embedding[index], 0);
  return {hammingDistance, cosineSimilarity: Number(cosineSimilarity.toFixed(6))};
}

export function findVisualNearDuplicates(mediaRows, {maximumHammingDistance = 6, minimumEmbeddingSimilarity = 0.97} = {}) {
  const rows = Array.isArray(mediaRows) ? mediaRows : [], pairs = [];
  for (let leftIndex = 0; leftIndex < rows.length; leftIndex += 1) for (let rightIndex = leftIndex + 1; rightIndex < rows.length; rightIndex += 1) {
    const left = rows[leftIndex], right = rows[rightIndex];
    let best = null;
    for (const a of left.fingerprints || []) for (const b of right.fingerprints || []) {
      const comparison = compareVisualFingerprints(a, b);
      if (!best || comparison.hammingDistance < best.hammingDistance || (comparison.hammingDistance === best.hammingDistance && comparison.cosineSimilarity > best.cosineSimilarity)) best = comparison;
    }
    if (best && best.hammingDistance <= maximumHammingDistance && best.cosineSimilarity >= minimumEmbeddingSimilarity) {
      pairs.push({left: left.file, right: right.file, leftAllocationId: left.allocationId || null, rightAllocationId: right.allocationId || null, ...best, status: "near-duplicate"});
    }
  }
  return pairs;
}

/** A detected corner overlay is safe only when the renderer's normal cover crop removes it. */
export function watermarkCropDecision(overlay, {sourceWidth, sourceHeight, canvasWidth, canvasHeight, framing = "full-bleed", evidence = false, reconstruction = false} = {}) {
  if (!overlay || ![sourceWidth, sourceHeight, canvasWidth, canvasHeight].every(value => Number.isFinite(Number(value)) && Number(value) > 0)) throw new Error("watermark crop decision requires a detected box and measured source/canvas dimensions");
  if (evidence || reconstruction) return {action: "reject", reason: "evidence and reconstruction sources may not be cropped to conceal a mark"};
  if (framing !== "full-bleed") return {action: "reject", reason: `the measured ${framing} framing does not apply a cover crop that can conceal a mark`};
  const sourceAspect = Number(sourceWidth) / Number(sourceHeight), canvasAspect = Number(canvasWidth) / Number(canvasHeight);
  let visible = {left: 0, top: 0, right: 1, bottom: 1};
  if (sourceAspect > canvasAspect) {
    const visibleWidth = canvasAspect / sourceAspect;
    visible.left = (1 - visibleWidth) / 2; visible.right = visible.left + visibleWidth;
  } else if (sourceAspect < canvasAspect) {
    const visibleHeight = sourceAspect / canvasAspect;
    visible.top = (1 - visibleHeight) / 2; visible.bottom = visible.top + visibleHeight;
  }
  const rect = {left: Number(overlay.x) / Number(sourceWidth), top: Number(overlay.y) / Number(sourceHeight), right: (Number(overlay.x) + Number(overlay.width)) / Number(sourceWidth), bottom: (Number(overlay.y) + Number(overlay.height)) / Number(sourceHeight)};
  const outside = rect.right <= visible.left || rect.left >= visible.right || rect.bottom <= visible.top || rect.top >= visible.bottom;
  return outside
    ? {action: "crop", reason: "the existing measured cover crop removes the detected corner mark", visibleCrop: visible}
    : {action: "reject", reason: "the detected mark remains visible after the measured cover crop", visibleCrop: visible};
}

/**
 * Verify that every claim-bearing script beat keeps a cited evidence visual on screen for its
 * complete locked interval. The timeline is derived from the final storyboard, never inferred from
 * filenames or a render-time substitute.
 */
export function verifyClaimEvidenceTiming({scriptBeats = [], claimBindings = [], storyboardBeats = [], toleranceSec = 0.05} = {}) {
  const errors = [], rows = [], bindings = new Map((Array.isArray(claimBindings) ? claimBindings : []).map(row => [String(row?.beatId || ""), row]));
  for (const scriptBeat of Array.isArray(scriptBeats) ? scriptBeats : []) {
    const claimIds = Array.isArray(scriptBeat?.claimIds) ? scriptBeat.claimIds.map(String) : [];
    if (!claimIds.length) continue;
    const beatId = String(scriptBeat?.id || ""), binding = bindings.get(beatId), sourceIds = Array.isArray(binding?.sourceIds) ? binding.sourceIds.map(String) : [];
    if (!beatId || !binding || !sourceIds.length) {
      errors.push(`${beatId || "claim beat"}: verified claims lack a current source binding`);
      continue;
    }
    const scenes = (Array.isArray(storyboardBeats) ? storyboardBeats : []).filter(scene => String(scene?.scriptBeatId || "") === beatId);
    if (!scenes.length) { errors.push(`${beatId}: no storyboard interval is bound to the claim-bearing script beat`); continue; }
    const intervals = scenes.map(scene => {
      const media = scene?.media || {}, start = Number(media.timelineStartSec ?? scene.timelineStartSec), end = Number(media.timelineEndSec ?? scene.timelineEndSec);
      const mediaClaimIds = Array.isArray(media.evidenceClaimIds) ? media.evidenceClaimIds.map(String) : [];
      const evidenceSources = Array.isArray(media.evidenceSources) ? media.evidenceSources : [];
      const coveredClaims = claimIds.filter(claimId => evidenceSources.some(source => Array.isArray(source?.claimIds) && source.claimIds.map(String).includes(claimId)));
      const sourcesOk = sourceIds.every(sourceId => evidenceSources.some(source => String(source?.id || "") === sourceId));
      const claimsOk = claimIds.every(claimId => mediaClaimIds.includes(claimId) && coveredClaims.includes(claimId));
      const evidenceOk = media.evidenceBearing === true || media.sourceType === "evidence-card";
      const validTime = Number.isFinite(start) && Number.isFinite(end) && end > start;
      if (!validTime) errors.push(`${beatId}/${scene?.id || "visual"}: evidence visual has no positive locked on-screen interval`);
      if (!evidenceOk || !claimsOk || !sourcesOk) errors.push(`${beatId}/${scene?.id || "visual"}: on-screen media does not bind every spoken claim to its cited evidence source`);
      return {start, end, ok: validTime && evidenceOk && claimsOk && sourcesOk};
    });
    const ordered = intervals.filter(row => row.ok).sort((a, b) => a.start - b.start), expectedStart = Math.min(...intervals.map(row => row.start)), expectedEnd = Math.max(...intervals.map(row => row.end));
    let coveredUntil = expectedStart;
    for (const row of ordered) {
      if (row.start > coveredUntil + toleranceSec) break;
      coveredUntil = Math.max(coveredUntil, row.end);
    }
    if (ordered.length !== intervals.length || coveredUntil < expectedEnd - toleranceSec) errors.push(`${beatId}: cited evidence is not on screen across the complete claim interval`);
    rows.push({scriptBeatId: beatId, claimIds, sourceIds, interval: {startSec: expectedStart, endSec: expectedEnd}, status: errors.some(error => error.startsWith(`${beatId}:`) || error.startsWith(`${beatId}/`)) ? "FAIL" : "PASS"});
  }
  return {schemaVersion: 1, status: errors.length ? "FAIL" : "PASS", checkedClaims: rows.reduce((sum, row) => sum + row.claimIds.length, 0), rows, errors};
}
