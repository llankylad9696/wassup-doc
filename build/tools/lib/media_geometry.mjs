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
    process.env.FFPROBE_PATH || "ffprobe",
    ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file],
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
