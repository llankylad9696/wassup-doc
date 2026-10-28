/** Subject-aware Ken Burns / restrained 2.5D still treatment.
 *
 * This renderer is intentionally self-contained: S23 can evaluate the fragment
 * in a paused HyperFrames timeline without importing project state or making a
 * network request. All visible media paths come from the reviewed media
 * descriptor or treatment params.
 */

export const TREATMENT_ID = "still-motion";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — foreground image grading uses the normalized data-color-grading attribute.
const mediaGradeAttribute=(grades,id)=>{const value=grades?.[id]||"";if(value&&(!/^data-color-grading="[^"]+"$/.test(value)))throw new TypeError(`normalized media grade ${id} is malformed`);return value;};

const VARIANTS = ["push-in", "pull-out", "pan", "parallax"];
const FALLBACK = { ink: "#101827", paper: "#F8FAFC", muted: "#64748B", signal: "#FFC53D", body: "Arial, sans-serif" };

export const PARAMS_SCHEMA = {
  type: "object",
  required: [],
  additionalProperties: true,
  properties: {
    variant: { type: "string", enum: VARIANTS },
    motionTreatment: { type: "string", enum: [...VARIANTS, "slow-push", "detail-push", "lateral-drift", "parallax-2.5d"] },
    frameStyle: { type: "string", enum: ["default", "dark-archive"] },
    focus: { type: "object" },
    foregroundFile: { type: "string", maxLength: 2048 },
    maskFile: { type: "string", maxLength: 2048 },
    maskConfidence: { type: "number", minimum: 0, maximum: 1 },
    intensity: { type: "number", minimum: 0, maximum: 1 },
    imageWidth: { type: "number", minimum: 1, maximum: 100000 },
    imageHeight: { type: "number", minimum: 1, maximum: 100000 },
  },
};

const text = value => typeof value === "string" ? value : "";
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, low, high) => Math.max(low, Math.min(high, Number(value)));
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const css = (value, fallback) => { const token = String(value ?? "").replace(/[;{}<>`]/g, "").trim(); return token || fallback; };
const cssFont = (value, fallback) => css(value, fallback).replaceAll('"', "'");
const js = value => JSON.stringify(String(value ?? ""));

function normalizeBox(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const x = finite(Number(source.x)) ? Number(source.x) : 1 / 3 - 0.12;
  const y = finite(Number(source.y)) ? Number(source.y) : 1 / 3 - 0.12;
  const w = finite(Number(source.w)) && Number(source.w) > 0 ? Number(source.w) : 0.24;
  const h = finite(Number(source.h)) && Number(source.h) > 0 ? Number(source.h) : 0.24;
  const nw = clamp(w, 0.04, 0.92), nh = clamp(h, 0.04, 0.92);
  return { x: clamp(x, 0, 1 - nw), y: clamp(y, 0, 1 - nh), w: nw, h: nh };
}

function normalizeVariant(params = {}) {
  const raw = text(params.variant || params.motionTreatment).trim().toLowerCase();
  if (raw === "slow-push" || raw === "detail-push") return "push-in";
  if (raw === "lateral-drift") return "pan";
  if (raw === "parallax-2.5d") return "parallax";
  return VARIANTS.includes(raw) ? raw : "push-in";
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const rawVariant = text(params.variant || params.motionTreatment).trim().toLowerCase();
  if (rawVariant && ![...VARIANTS, "slow-push", "detail-push", "lateral-drift", "parallax-2.5d"].includes(rawVariant)) errors.push(`variant must be one of: ${VARIANTS.join(", ")}`);
  if (params.frameStyle !== undefined && !["default", "dark-archive"].includes(String(params.frameStyle).toLowerCase())) errors.push("frameStyle must be default or dark-archive");
  if (params.focus !== undefined) {
    if (!params.focus || typeof params.focus !== "object" || Array.isArray(params.focus)) errors.push("focus must be an object");
    else for (const key of ["x", "y", "w", "h"]) if (params.focus[key] !== undefined && !finite(Number(params.focus[key]))) errors.push(`focus.${key} must be finite`);
  }
  for (const key of ["foregroundFile", "maskFile"]) if (params[key] !== undefined && typeof params[key] !== "string") errors.push(`${key} must be a string`);
  for (const key of ["maskConfidence", "intensity", "imageWidth", "imageHeight"]) if (params[key] !== undefined && !finite(Number(params[key]))) errors.push(`${key} must be finite`);
  if (finite(Number(params.maskConfidence)) && (Number(params.maskConfidence) < 0 || Number(params.maskConfidence) > 1)) errors.push("maskConfidence must be between 0 and 1");
  if (finite(Number(params.intensity)) && (Number(params.intensity) < 0 || Number(params.intensity) > 1)) errors.push("intensity must be between 0 and 1");
  return { valid: errors.length === 0, errors };
}

function resolvedCanvas(look, canvas) {
  const source = canvas && typeof canvas === "object" ? canvas : {};
  const fallback = look?.canvas || {};
  return {
    width: Number(source.width) > 0 ? Number(source.width) : Number(fallback.width) > 0 ? Number(fallback.width) : 1920,
    height: Number(source.height) > 0 ? Number(source.height) : Number(fallback.height) > 0 ? Number(fallback.height) : 1080,
    fps: Number(source.fps) > 0 ? Number(source.fps) : Number(fallback.fps) > 0 ? Number(fallback.fps) : 30,
  };
}

/** Minimum pixel scale that covers the canvas and leaves room for a path. */
export function calculateCoverScale(imageWidth, imageHeight, canvasWidth, canvasHeight, travel = { x: 0, y: 0 }) {
  const iw = Math.max(1, Number(imageWidth) || Number(canvasWidth) || 1), ih = Math.max(1, Number(imageHeight) || Number(canvasHeight) || 1);
  const cw = Math.max(1, Number(canvasWidth) || 1), ch = Math.max(1, Number(canvasHeight) || 1);
  const base = Math.max(cw / iw, ch / ih);
  const tx = Math.abs(Number(travel?.x) || 0), ty = Math.abs(Number(travel?.y) || 0);
  // The extra 3% is a small safety gutter for sub-pixel interpolation and
  // browser rounding at the extrema of an eased tween.
  return base * (1 + 2 * Math.max(tx / cw, ty / ch) + 0.03);
}

export function choosePanDirection(focus = {}) {
  const box = normalizeBox(focus);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const dx = cx < 0.42 ? 1 : cx > 0.58 ? -1 : 0;
  const dy = cy < 0.40 ? 1 : cy > 0.60 ? -1 : 0;
  if (dx) return { x: dx, y: 0 };
  if (dy) return { x: 0, y: dy };
  // Stable rule-of-thirds choice for a centered subject: alternate by the
  // subject's quadrant, never by time or a random source.
  return { x: cx <= 0.5 ? 1 : -1, y: 0 };
}

function palette(look = {}) {
  const p = look?.palette || {}, t = look?.typography || {};
  return {
    ink: css(p.ink || p.background || p.navy, FALLBACK.ink),
    paper: css(p.paper || p.white || p.cream, FALLBACK.paper),
    muted: css(p.muted || p.slate || p.brownmid, FALLBACK.muted),
    signal: css(p.signal || p.accent || p.butter || p.terra, FALLBACK.signal),
    grade: css(look?.grade, "none"),
    body: cssFont(t.body || t.display, FALLBACK.body),
  };
}

function assetDescriptor(value, fallbackRole) {
  if (typeof value === "string" && value.trim()) return { role: fallbackRole, file: value.trim() };
  if (!value || typeof value !== "object") return null;
  const file = value.file || value.path || value.src || value.url;
  if (!text(file).trim()) return null;
  const hash = value.sha256 || value.fileSha256;
  return { role: value.role || fallbackRole, file: String(file), ...(text(hash) ? { sha256: String(hash) } : {}) };
}

function imageSize(params, media, canvas) {
  const candidate = media && typeof media === "object" ? media : {};
  return {
    width: Number(params.imageWidth || candidate.width || candidate.imageWidth) > 0 ? Number(params.imageWidth || candidate.width || candidate.imageWidth) : canvas.width,
    height: Number(params.imageHeight || candidate.height || candidate.imageHeight) > 0 ? Number(params.imageHeight || candidate.height || candidate.imageHeight) : canvas.height,
  };
}

function duration(beat) { const value = Number(beat?.durationSec); return finite(value) && value > 0 ? value : 1; }
function beatId(beat) { return text(beat?.id).trim() || "beat"; }

function movement({ variant, focus, intensity, canvas, image }) {
  const amount = clamp(intensity, 0.25, 1);
  const safe = { left: 0.08, top: 0.10, right: 0.92, bottom: 0.90 };
  const focusBox = normalizeBox(focus);
  const cx = focusBox.x + focusBox.w / 2, cy = focusBox.y + focusBox.h / 2;
  const safeScaleLimit = Math.min(
    (cx - safe.left) / Math.max(0.001, focusBox.w / 2),
    (safe.right - cx) / Math.max(0.001, focusBox.w / 2),
    (cy - safe.top) / Math.max(0.001, focusBox.h / 2),
    (safe.bottom - cy) / Math.max(0.001, focusBox.h / 2),
  );
  const scaleDelta = Math.max(0.018, Math.min(0.035 + 0.045 * amount, Math.max(0.018, safeScaleLimit - 1)));
  const direction = choosePanDirection(focus);
  const requestedTravel = Math.min(canvas.width, canvas.height) * (0.018 + 0.022 * amount);
  const safeTravelX = direction.x > 0 ? (safe.right - (focusBox.x + focusBox.w)) * canvas.width : (focusBox.x - safe.left) * canvas.width;
  const safeTravelY = direction.y > 0 ? (safe.bottom - (focusBox.y + focusBox.h)) * canvas.height : (focusBox.y - safe.top) * canvas.height;
  const travel = variant === "pan" ? {
    x: direction.x * Math.min(requestedTravel, Math.max(0, safeTravelX)),
    y: direction.y * Math.min(requestedTravel, Math.max(0, safeTravelY)),
  } : { x: 0, y: 0 };
  const coverScale = calculateCoverScale(image.width, image.height, canvas.width, canvas.height, travel);
  const baseScale = Math.max(canvas.width / Math.max(1, image.width), canvas.height / Math.max(1, image.height));
  const edgeScale = Math.max(1.03, coverScale / baseScale);
  // Keep the transform pivot inside the usable source image, including when a
  // focus box touches an edge. Otherwise scaling cannot hide that source edge.
  const origin = { x: clamp(cx * 100, 12, 88), y: clamp(cy * 100, 12, 88) };
  return { amount, scaleDelta, direction, travel, coverScale, baseScale, edgeScale, origin, safe, canvas: { width: canvas.width, height: canvas.height } };
}

function timelineFor({ id, total, variant, movement: move, hasForeground }) {
  const intro = Math.min(0.42, Math.max(0.08, total * 0.16));
  const end = Math.max(0.01, total - intro * 0.25);
  const settle = Math.max(0, total - intro);
  const direction = move.direction;
  const travelX = move.travel.x;
  const travelY = move.travel.y;
  let startScale = move.edgeScale * (variant === "pull-out" ? 1 + move.scaleDelta : 1);
  let endScale = move.edgeScale * (variant === "pull-out" ? 1 : 1 + move.scaleDelta);
  const panStartX = variant === "pan" ? -travelX : 0;
  const panEndX = variant === "pan" ? travelX : 0;
  const panStartY = variant === "pan" ? -travelY : 0;
  const panEndY = variant === "pan" ? travelY : 0;
  let fgStart = hasForeground ? move.edgeScale * (variant === "parallax" ? 1.05 : variant === "pull-out" ? 1.025 : 1.01) : 1;
  let fgEnd = hasForeground ? move.edgeScale * (variant === "parallax" ? 1.12 : variant === "pull-out" ? 1.01 : 1.035) : 1;
  const parallaxDriftX = variant === "parallax" ? -26 : 0;
  if (variant === "parallax") {
    // GSAP eases x and scale throughout the beat. Bound both layers with the
    // greatest translation and the least scale over the whole tween, including
    // independent extrema. The inner 6% of the source is the usable image:
    // this also keeps a photographed/source border away from the frame edge.
    const inset = .06, gutter = 12, boxScale = 1.04;
    const required = (extent, originPercent, minScale, xValues) => {
      const boxLeft = -.02 * extent, boxWidth = boxScale * extent;
      const pivot = boxWidth * originPercent / 100;
      const leftRoom = pivot - inset * boxWidth;
      const rightRoom = (1 - inset) * boxWidth - pivot;
      const xMin = Math.min(...xValues), xMax = Math.max(...xValues);
      return Math.max(1,
        (boxLeft + xMax + pivot + gutter) / (leftRoom * minScale),
        (extent + gutter - boxLeft - xMin - pivot) / (rightRoom * minScale));
    };
    const width = move.canvas.width, height = move.canvas.height;
    const factor = Math.max(
      required(width, move.origin.x, Math.min(startScale, endScale), [0, 0]),
      required(height, move.origin.y, Math.min(startScale, endScale), [0, 0]),
      required(width, move.origin.x, Math.min(fgStart, fgEnd), [0, parallaxDriftX]),
      required(height, move.origin.y, Math.min(fgStart, fgEnd), [0, 0]),
    );
    startScale *= factor; endScale *= factor;
    fgStart *= factor; fgEnd *= factor;
  }
  const coveredOffset = (value, extent, scale, originPercent) => {
    const gutter = 12, bleed = extent * .02, imageExtent = extent * 1.04;
    const origin = imageExtent * originPercent / 100;
    const min = extent + gutter + bleed - imageExtent * scale + origin * (scale - 1);
    const max = -gutter + bleed + origin * (scale - 1);
    return clamp(value, min, max);
  };
  const width = move.canvas.width, height = move.canvas.height;
  const bgX0 = coveredOffset(panStartX, width, startScale, move.origin.x), bgY0 = coveredOffset(panStartY, height, startScale, move.origin.y);
  const bgX1 = coveredOffset(panEndX, width, endScale, move.origin.x), bgY1 = coveredOffset(panEndY, height, endScale, move.origin.y);
  const fgOffset = (value, extent, scale, originPercent) => coveredOffset(value, extent, scale, originPercent);
  const fgX0 = fgOffset(panStartX * 1.6, width, fgStart, move.origin.x), fgY0 = fgOffset(panStartY * 1.6, height, fgStart, move.origin.y);
  const fgX1 = fgOffset(panEndX * 1.6 + parallaxDriftX, width, fgEnd, move.origin.x), fgY1 = fgOffset(panEndY * 1.6, height, fgEnd, move.origin.y);
  return `{const root=Array.from(document.querySelectorAll(".tr-still-motion")).find((node)=>node.dataset.beat===${js(id)});if(root){const plate=root.querySelector("[data-role=still-motion-plate]");const bg=root.querySelector("[data-role=background]");const fg=root.querySelector("[data-role=foreground]");if(plate)tl.fromTo(plate,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);if(bg){tl.fromTo(bg,{scale:${startScale.toFixed(5)},x:${bgX0.toFixed(3)},y:${bgY0.toFixed(3)}},{scale:${endScale.toFixed(5)},x:${bgX1.toFixed(3)},y:${bgY1.toFixed(3)},duration:${settle.toFixed(4)},ease:"sine.inOut"},t0+${Math.min(intro * 0.35, Math.max(0, total - settle)).toFixed(4)});}if(fg){tl.fromTo(fg,{opacity:0,scale:${fgStart.toFixed(5)},x:${fgX0.toFixed(3)},y:${fgY0.toFixed(3)}},{opacity:1,scale:${fgEnd.toFixed(5)},x:${fgX1.toFixed(3)},y:${fgY1.toFixed(3)},duration:${settle.toFixed(4)},ease:"sine.inOut"},t0+${Math.min(intro * 0.45, Math.max(0, total - settle)).toFixed(4)});}}}`;
}

export function render({ params = {}, look = {}, media = null, beat = {}, canvas = {}, context = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`still-motion: invalid params: ${checked.errors.join("; ")}`);
  const size = resolvedCanvas(look, canvas);
  const id = beatId(beat), total = duration(beat);
  const beatStart = finite(Number(beat?.startSec)) ? Number(beat.startSec) : 0;
  const colors = palette(look);
  const focus = normalizeBox(params.focus || params.focusRegion || params.focus?.focus);
  const requestedVariant = normalizeVariant(params);
  const background = assetDescriptor(media, "reviewed-still");
  const mediaObject = media && typeof media === "object" ? media : {};
  const foreground = assetDescriptor(params.foregroundFile || params.maskFile || mediaObject.foregroundFile || mediaObject.maskFile, "foreground-mask");
  const confidence = finite(Number(params.maskConfidence)) ? Number(params.maskConfidence) : finite(Number(mediaObject.maskConfidence)) ? Number(mediaObject.maskConfidence) : foreground ? 0.75 : 0;
  const hasForeground = requestedVariant === "parallax" && Boolean(foreground) && confidence >= 0.55;
  const variant = hasForeground ? "parallax" : requestedVariant === "parallax" ? "push-in" : requestedVariant;
  const frameStyle = String(params.frameStyle || "default").toLowerCase();
  const image = imageSize(params, media, size);
  const intensity = finite(Number(params.intensity)) ? Number(params.intensity) : 0.62;
  const move = movement({ variant, focus, intensity, canvas: size, image });
  const origin = `${move.origin.x.toFixed(3)}% ${move.origin.y.toFixed(3)}%`;
  const bgMarkup = background ? `<img data-role="background" class="still-motion-image" src="${esc(background.file)}" alt="" draggable="false" />` : `<div data-role="background" class="still-motion-fallback" aria-hidden="true"></div>`;
  const fgMarkup = hasForeground ? `<img data-role="foreground" class="still-motion-image still-motion-foreground" ${mediaGradeAttribute(context.mediaTreatmentGrades,"still-motion:foreground")} src="${esc(foreground.file)}" alt="" draggable="false" />` : "";
  const html = `<div class="tr-still-motion${frameStyle === "dark-archive" ? " tr-still-motion--dark-archive" : ""}" data-treatment="${TREATMENT_ID}" data-beat="${esc(id)}" data-variant="${esc(variant)}" data-frame-style="${esc(frameStyle)}" data-focus-x="${focus.x.toFixed(6)}" data-focus-y="${focus.y.toFixed(6)}" data-focus-w="${focus.w.toFixed(6)}" data-focus-h="${focus.h.toFixed(6)}" data-safe-area="0.08,0.10,0.92,0.90" style="width:${size.width}px;height:${size.height}px;"><div id="still-motion-plate-${esc(id)}" data-role="still-motion-plate" class="still-motion-plate clip" data-start="${beatStart.toFixed(4)}" data-duration="${total.toFixed(4)}">${bgMarkup}${fgMarkup}<div class="still-motion-grade" aria-hidden="true"></div></div></div>`;
  const selector = `.tr-still-motion[data-beat="${css(id, "beat").replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`;
  const archiveFrameCss = frameStyle === "dark-archive" ? `${selector}.tr-still-motion--dark-archive{background:radial-gradient(ellipse at 50% 45%,#34414b 0%,#18212a 65%,#0d1319 100%);background-image:radial-gradient(ellipse at 50% 45%,#34414b 0%,#18212a 65%,#0d1319 100%),repeating-linear-gradient(0deg,rgba(255,255,255,.018) 0 1px,transparent 1px 4px)}${selector}.tr-still-motion--dark-archive .still-motion-plate{inset:8% 9%;border:18px solid #1d2933;box-sizing:border-box;background:#0b1117;box-shadow:0 20px 56px rgba(0,0,0,.52),inset 0 0 0 2px rgba(216,226,233,.46)}${selector}.tr-still-motion--dark-archive .still-motion-image,${selector}.tr-still-motion--dark-archive .still-motion-fallback{inset:3.5%;width:93%;height:93%;object-fit:contain;background:#090d11}${selector}.tr-still-motion--dark-archive .still-motion-plate::after{content:"";position:absolute;inset:2.5%;z-index:4;pointer-events:none;border:1px solid rgba(235,241,245,.38);box-shadow:inset 0 0 28px rgba(0,0,0,.26)}${selector}.tr-still-motion--dark-archive .still-motion-grade{inset:3.5%;}` : "";
  const cssText = `${selector}{position:absolute;inset:0;width:${size.width}px;height:${size.height}px;overflow:hidden;isolation:isolate;background:${colors.ink};font-family:"${colors.body}"}${selector} .still-motion-plate{position:absolute;inset:0;overflow:hidden;background:${colors.ink};contain:paint}${selector} .still-motion-image,${selector} .still-motion-fallback{position:absolute;inset:-2%;width:104%;height:104%;object-fit:cover;transform-origin:${origin};will-change:transform;backface-visibility:hidden}${selector} .still-motion-fallback{background:linear-gradient(135deg,${colors.ink},${colors.muted})}${selector} .still-motion-foreground{z-index:2;mix-blend-mode:normal}${selector} .still-motion-grade{position:absolute;inset:0;z-index:3;pointer-events:none;background:${colors.grade === "none" ? "transparent" : colors.grade};opacity:.12;mix-blend-mode:soft-light}${archiveFrameCss}`;
  const assets = [];
  if (background) assets.push(background);
  if (hasForeground && foreground) assets.push(foreground);
  return {
    html,
    css: cssText,
    timeline: timelineFor({ id, total, variant, movement: move, hasForeground }),
    assets,
    qa: { expectText: [], expectElements: ["still-motion-plate"], note: variant === "push-in" && requestedVariant === "parallax" ? "Parallax requested without an adequate reviewed foreground mask; deterministic push-in fallback applied." : undefined },
  };
}

export const STILL_MOTION_VARIANTS = [...VARIANTS];
