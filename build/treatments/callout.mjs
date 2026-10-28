/** Deterministic evidence annotation treatment for reviewed stills/documents/maps. */
export const TREATMENT_ID = "callout";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — image grading is carried by the CLI-normalized data-color-grading attribute.
const mediaGradeAttribute=(grades,id)=>{const value=grades?.[id]||"";if(value&&(!/^data-color-grading="[^"]+"$/.test(value)))throw new TypeError(`normalized media grade ${id} is malformed`);return value;};

const VARIANTS = ["highlight", "underline", "circle", "arrow", "dim-surround"];
const MAX_LABEL_LENGTH = 60;
const TARGET_SCHEMA = {
  type: "object",
  required: ["x", "y", "w", "h"],
  additionalProperties: false,
  properties: {
    x: { type: "number", minimum: 0, maximum: 1 },
    y: { type: "number", minimum: 0, maximum: 1 },
    w: { type: "number", exclusiveMinimum: 0, maximum: 1 },
    h: { type: "number", exclusiveMinimum: 0, maximum: 1 },
  },
};

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["variant", "target"],
  additionalProperties: true,
  properties: {
    variant: { type: "string", enum: VARIANTS },
    target: TARGET_SCHEMA,
    label: { type: "string", maxLength: MAX_LABEL_LENGTH },
    sequence: {
      type: "array",
      maxItems: 3,
      items: { anyOf: [TARGET_SCHEMA, { type: "object", required: ["target"], properties: { target: TARGET_SCHEMA, label: { type: "string", maxLength: MAX_LABEL_LENGTH } } }] },
    },
    colorRole: { type: "string", maxLength: 32 },
  },
};

const FALLBACK = { accent: "#FFC53D", ink: "#0E1626", paper: "#FFFFFF", muted: "#5B6472", body: "Arial, sans-serif", display: "Arial, sans-serif" };
const LABEL_GAP = 64;
const text = (value) => (typeof value === "string" ? value : "");
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const jsString = (value) => JSON.stringify(String(value ?? ""));

function htmlEscape(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function cssToken(value, fallback) {
  const candidate = String(value ?? "").replace(/[;{}<>`]/g, "").trim();
  return candidate || fallback;
}
function cssFont(value, fallback) { return cssToken(value, fallback).replaceAll('"', "'"); }

function targetErrors(target, label) {
  const errors = [];
  if (!target || typeof target !== "object" || Array.isArray(target)) return [`${label} must be an object`];
  for (const key of ["x", "y", "w", "h"]) if (!finite(target[key])) errors.push(`${label}.${key} must be a finite number`);
  if (["x", "y", "w", "h"].every((key) => finite(target[key]))) {
    if (target.x < 0 || target.x > 1 || target.y < 0 || target.y > 1 || target.w <= 0 || target.w > 1 || target.h <= 0 || target.h > 1) errors.push(`${label} coordinates must be normalized and in range 0..1`);
    if (target.x + target.w > 1 || target.y + target.h > 1) errors.push(`${label} must remain inside the normalized image bounds`);
  }
  return errors;
}
function sequenceTarget(entry) {
  return entry && typeof entry === "object" && entry.target && typeof entry.target === "object" ? { target: entry.target, label: entry.label } : { target: entry, label: undefined };
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  if (!VARIANTS.includes(text(params.variant).trim().toLowerCase())) errors.push(`variant must be one of: ${VARIANTS.join(", ")}`);
  if (!("target" in params)) errors.push("target is required");
  errors.push(...targetErrors(params.target, "target"));
  if (params.label !== undefined && typeof params.label !== "string") errors.push("label must be a string");
  if (typeof params.label === "string" && params.label.length > MAX_LABEL_LENGTH) errors.push(`label exceeds ${MAX_LABEL_LENGTH} characters`);
  if (params.sequence !== undefined && !Array.isArray(params.sequence)) errors.push("sequence must be an array");
  if (Array.isArray(params.sequence)) {
    if (params.sequence.length > 3) errors.push("sequence may contain at most 3 targets");
    params.sequence.forEach((entry, index) => {
      const row = sequenceTarget(entry);
      errors.push(...targetErrors(row.target, `sequence[${index}]${entry?.target ? ".target" : ""}`));
      if (row.label !== undefined && typeof row.label !== "string") errors.push(`sequence[${index}].label must be a string`);
      if (typeof row.label === "string" && row.label.length > MAX_LABEL_LENGTH) errors.push(`sequence[${index}].label exceeds ${MAX_LABEL_LENGTH} characters`);
    });
  }
  return { valid: errors.length === 0, errors };
}

function lookColors(look = {}) {
  const palette = look?.palette && typeof look.palette === "object" ? look.palette : {};
  const typography = look?.typography && typeof look.typography === "object" ? look.typography : {};
  return {
    accent: cssToken(palette.accent || palette.signal || palette.butter || palette.terra, FALLBACK.accent),
    ink: cssToken(palette.ink || palette.brown, FALLBACK.ink),
    paper: cssToken(palette.paper || palette.white || palette.cream, FALLBACK.paper),
    muted: cssToken(palette.muted || palette.brownmid, FALLBACK.muted),
    body: cssFont(typography.body || typography.display, FALLBACK.body),
    display: cssFont(typography.display || typography.title, FALLBACK.display),
  };
}
function resolvedCanvas(look, canvas) {
  const source = canvas && typeof canvas === "object" ? canvas : {};
  const lookCanvas = look?.canvas || {};
  return {
    width: Number(source.width) > 0 ? Number(source.width) : Number(lookCanvas.width) > 0 ? Number(lookCanvas.width) : 1920,
    height: Number(source.height) > 0 ? Number(source.height) : Number(lookCanvas.height) > 0 ? Number(lookCanvas.height) : 1080,
    fps: Number(source.fps) > 0 ? Number(source.fps) : Number(lookCanvas.fps) > 0 ? Number(lookCanvas.fps) : 30,
  };
}
function mediaAsset(media) {
  if (typeof media === "string" && media.trim()) return { file: media.trim() };
  if (!media || typeof media !== "object") return null;
  const file = media.file || media.path || media.src;
  if (!text(file).trim()) return null;
  const sha = media.sha256 || media.fileSha256;
  return { file: String(file), ...(text(sha) ? { sha256: String(sha) } : {}) };
}
function beatDuration(beat) { const duration = Number(beat?.durationSec); return Number.isFinite(duration) && duration > 0 ? duration : 1; }
function beatIdFor(beat) { return text(beat?.id).trim() || "beat"; }

function hashSeed(value) {
  let hash = 2166136261;
  for (const character of String(value)) { hash ^= character.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}
function seededUnit(seed, index) {
  let value = (seed + Math.imul(index + 1, 374761393)) >>> 0;
  value ^= value >>> 13; value = Math.imul(value, 1274126177) >>> 0;
  return (value >>> 0) / 4294967296;
}
function pointTarget(target, width, height) { return { x: target.x * width, y: target.y * height, w: target.w * width, h: target.h * height }; }
export function projectCalloutTarget(target, { sourceWidth, sourceHeight, width, height }) {
  if (![sourceWidth, sourceHeight, width, height, target?.x, target?.y, target?.w, target?.h].every(Number.isFinite) || [sourceWidth, sourceHeight, width, height, target.w, target.h].some(v => v <= 0)) throw new Error("CALLOUT_TARGET_UNSAFE: invalid dimensions or target");
  const scale = Math.max(width / sourceWidth, height / sourceHeight), offsetX = (width - sourceWidth * scale) / 2, offsetY = (height - sourceHeight * scale) / 2;
  const left = target.x * sourceWidth * scale + offsetX, top = target.y * sourceHeight * scale + offsetY, right = (target.x + target.w) * sourceWidth * scale + offsetX, bottom = (target.y + target.h) * sourceHeight * scale + offsetY;
  if (left < 0 || top < 0 || right > width || bottom > height) throw new Error("CALLOUT_TARGET_UNSAFE: target is outside the visible image");
  return { x: left, y: top, w: right - left, h: bottom - top };
}
function labelWidthFor(label) { return clamp(54 + text(label).length * 18, 150, 520); }
function cameraPose(target, width, height, variant = "", label = "", avoid = []) {
  const preferredScale = variant === "arrow" ? 1.04 : clamp(0.46 / Math.max(target.w / width, target.h / height, 0.0001), 1.04, 3.6);
  const centerX = target.x + target.w / 2, centerY = target.y + target.h / 2;
  const poseFor = (scale, cameraCenterX) => {
    const gutterX = Math.min(16, width * (scale - 1) * .4), gutterY = Math.min(16, height * (scale - 1) * .4);
    return { scale, x: clamp(width / 2 - cameraCenterX * scale, width - width * scale + gutterX, -gutterX), y: clamp(height / 2 - centerY * scale, height - height * scale + gutterY, -gutterY) };
  };
  if (text(label).trim()) {
    const labelWidth = labelWidthFor(label);
    const outward = centerX < width / 2 ? "left" : "right";
    let alternatePose = null;
    for (const side of [outward, outward === "left" ? "right" : "left"]) {
      const unionLeft = side === "right" ? target.x : target.x - LABEL_GAP - labelWidth;
      const unionRight = side === "right" ? target.x + target.w + LABEL_GAP + labelWidth : target.x + target.w;
      const scale = Math.min(preferredScale, width * .84 / (unionRight - unionLeft));
      if (scale < 1.04) continue;
      for (const candidateScale of [...new Set([scale, Math.min(scale, 1.5), 1.04])]) {
        const pose = poseFor(candidateScale, (unionLeft + unionRight) / 2);
        try {
          if (annotationGeometry(label, target, width, height, pose, avoid).side === side) return pose;
          alternatePose ??= pose;
        } catch { /* try a wider framing */ }
      }
    }
    if (alternatePose) return alternatePose;
  }
  return poseFor(preferredScale, centerX);
}
function circlePath(target, beatId, width, height) {
  const seed = hashSeed(`${beatId}:${target.x.toFixed(4)}:${target.y.toFixed(4)}:${target.w.toFixed(4)}:${target.h.toFixed(4)}`);
  const cx = target.x + target.w / 2, cy = target.y + target.h / 2, rx = Math.max(20, target.w * 0.58), ry = Math.max(16, target.h * 0.64), count = 20;
  const points = [];
  for (let index = 0; index < count; index += 1) {
    const angle = Math.PI * 2 * index / count;
    points.push({ x: cx + Math.cos(angle) * rx * (1 + (seededUnit(seed, index) - 0.5) * 0.12), y: cy + Math.sin(angle) * ry * (1 + (seededUnit(seed, index + count) - 0.5) * 0.12) });
  }
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${clamp(point.x, 0, width).toFixed(2)} ${clamp(point.y, 0, height).toFixed(2)}`).join(" ") + " Z";
  return { path, length: Math.max(100, Math.round(2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2))) };
}
function boxesIntersect(a, b, clearance = 0) {
  return a.x < b.x + b.w + clearance && a.x + a.w + clearance > b.x
    && a.y < b.y + b.h + clearance && a.y + a.h + clearance > b.y;
}
function annotationGeometry(label, target, width, height, pose, avoid = []) {
  const labelWidth = labelWidthFor(label), labelHeight = 54, gap = LABEL_GAP;
  const centerX = target.x + target.w / 2, centerY = target.y + target.h / 2;
  // The SVG moves with the camera. Place its label in the inverse of the
  // screen's safe area so the final composed frame keeps the full pill visible.
  const safe = {
    left: (width * .06 - pose.x) / pose.scale,
    top: (height * .06 - pose.y) / pose.scale,
    right: (width * .94 - pose.x) / pose.scale,
    bottom: (height * .94 - pose.y) / pose.scale,
  };
  const horizontalOffsets = [0, labelHeight + 16, -labelHeight - 16, 2 * (labelHeight + 16), -2 * (labelHeight + 16)];
  const verticalOffsets = [0, labelWidth / 2 + 20, -labelWidth / 2 - 20];
  const candidates = [
    ...["left", "right"].flatMap(side => horizontalOffsets.map(offset => ({ side, x: side === "left" ? target.x - gap - labelWidth : target.x + target.w + gap, y: centerY - labelHeight / 2 + offset }))),
    ...["below", "above"].flatMap(side => verticalOffsets.map(offset => ({ side, x: centerX - labelWidth / 2 + offset, y: side === "above" ? target.y - labelHeight - gap : target.y + target.h + gap }))),
  ].filter(candidate => candidate.x >= safe.left && candidate.y >= safe.top && candidate.x + labelWidth <= safe.right && candidate.y + labelHeight <= safe.bottom
    && ![target, ...avoid].some(box => boxesIntersect({ x: candidate.x, y: candidate.y, w: labelWidth, h: labelHeight }, box, 8)))
    .sort((a, b) => {
      const preferred = centerX < width / 2 ? ["left", "below", "above", "right"] : ["right", "below", "above", "left"];
      return preferred.indexOf(a.side) - preferred.indexOf(b.side);
    });
  if (!candidates.length) throw new RangeError("callout target leaves no camera-safe room for an adjacent label");
  const placement = candidates[0];
  const labelX = placement.x, labelY = placement.y;
  let anchorX, anchorY, endX, targetY;
  if (placement.side === "right") { anchorX = labelX; anchorY = labelY + labelHeight / 2; endX = target.x + target.w; targetY = clamp(anchorY, target.y, target.y + target.h); }
  else if (placement.side === "left") { anchorX = labelX + labelWidth; anchorY = labelY + labelHeight / 2; endX = target.x; targetY = clamp(anchorY, target.y, target.y + target.h); }
  else if (placement.side === "above") { anchorX = clamp(centerX, labelX + 12, labelX + labelWidth - 12); anchorY = labelY + labelHeight; endX = anchorX; targetY = target.y; }
  else { anchorX = clamp(centerX, labelX + 12, labelX + labelWidth - 12); anchorY = labelY; endX = anchorX; targetY = target.y + target.h; }
  return { endX, anchorX, anchorY, targetY, labelWidth, labelHeight, labelX, labelY, side: placement.side, gap };
}
function annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid) {
  if (!text(label).trim()) return "";
  const geometry = annotationGeometry(label, target, width, height, pose, avoid);
  if (variant === "arrow") {
    // Put the tip visibly inside the target, including after the fixture's 4x reduction.
    const inset = Math.min(36, Math.min(target.w, target.h) * .35);
    if (geometry.side === "left") geometry.endX += inset;
    else if (geometry.side === "right") geometry.endX -= inset;
    else if (geometry.side === "above") geometry.targetY += inset;
    else geometry.targetY -= inset;
  }
  const length = Math.max(1, Math.hypot(geometry.anchorX - geometry.endX, geometry.anchorY - geometry.targetY));
  const markerId = `callout-${variant === "arrow" ? "arrow" : "leader"}-${hashSeed(`${beatId}:0`)}`, leaderClass = variant === "arrow" ? "callout-arrow" : "callout-leader", lineRole = variant === "arrow" ? "shape" : "leader";
  return `<line data-role="${lineRole}" class="${leaderClass}" x1="${geometry.anchorX.toFixed(2)}" y1="${geometry.anchorY.toFixed(2)}" x2="${geometry.endX.toFixed(2)}" y2="${geometry.targetY.toFixed(2)}" stroke="${htmlEscape(colors.accent)}" stroke-width="${variant === "arrow" ? 12 : 6}" stroke-linecap="round" stroke-dasharray="${length.toFixed(2)}" stroke-dashoffset="${length.toFixed(2)}" marker-end="url(#${markerId})"/><g data-role="label" class="callout-label" transform="translate(${geometry.labelX.toFixed(2)} ${geometry.labelY.toFixed(2)})"><rect width="${geometry.labelWidth.toFixed(2)}" height="${geometry.labelHeight}" rx="27" fill="${htmlEscape(colors.ink)}" fill-opacity=".94" stroke="${htmlEscape(colors.accent)}" stroke-width="3"/><text x="${(geometry.labelWidth / 2).toFixed(2)}" y="35" text-anchor="middle" fill="${htmlEscape(colors.paper)}">${htmlEscape(label)}</text></g>`;
}

function shapeMarkup(variant, target, label, beatId, index, width, height, pose, colors, avoid) {
  const { x, y, w, h } = target;
  if (variant === "highlight") return `<rect data-role="shape" class="callout-highlight" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(16, h * 0.12).toFixed(2)}" fill="${htmlEscape(colors.accent)}" fill-opacity=".26" stroke="${htmlEscape(colors.accent)}" stroke-width="4"/>${annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid)}`;
  if (variant === "underline") {
    const lineY = clamp(y + h, 0, height), length = Math.max(1, w);
    return `<line data-role="shape" class="callout-underline" x1="${x.toFixed(2)}" y1="${lineY.toFixed(2)}" x2="${(x + w).toFixed(2)}" y2="${lineY.toFixed(2)}" stroke="${htmlEscape(colors.accent)}" stroke-width="${Math.max(5, height * 0.006).toFixed(2)}" stroke-linecap="round" stroke-dasharray="${length.toFixed(2)}" stroke-dashoffset="${length.toFixed(2)}"/>${annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid)}`;
  }
  if (variant === "circle") {
    const circle = circlePath(target, beatId, width, height);
    return `<path data-role="shape" class="callout-circle" d="${circle.path}" fill="none" stroke="${htmlEscape(colors.accent)}" stroke-width="${Math.max(6, height * 0.007).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${circle.length}" stroke-dashoffset="${circle.length}"/>${annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid)}`;
  }
  if (variant === "arrow") {
    if (!text(label).trim()) {
      const midY = y + h / 2;
      const leftRoom = x, rightRoom = width - x - w;
      const fromLeft = leftRoom >= rightRoom;
      const inset = Math.min(36, Math.min(w, h) * .35);
      const startX = fromLeft ? x - Math.min(96, leftRoom) : x + w + Math.min(96, rightRoom);
      const tipX = fromLeft ? x + inset : x + w - inset;
      const length = Math.max(1, Math.abs(tipX - startX));
      const markerId = `callout-arrow-${hashSeed(`${beatId}:0`)}`;
      return `<line data-role="shape" class="callout-arrow" x1="${startX.toFixed(2)}" y1="${midY.toFixed(2)}" x2="${tipX.toFixed(2)}" y2="${midY.toFixed(2)}" stroke="${htmlEscape(colors.accent)}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${length.toFixed(2)}" stroke-dashoffset="${length.toFixed(2)}" marker-end="url(#${markerId})"/>`;
    }
    return annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid);
  }
  return `<g data-role="shape" class="callout-dim-shape" fill="${htmlEscape(colors.ink)}" fill-opacity=".76"><rect x="0" y="0" width="${width}" height="${Math.max(0, y).toFixed(2)}"/><rect x="0" y="${(y + h).toFixed(2)}" width="${width}" height="${Math.max(0, height - y - h).toFixed(2)}"/><rect x="0" y="${y.toFixed(2)}" width="${Math.max(0, x).toFixed(2)}" height="${h.toFixed(2)}"/><rect x="${(x + w).toFixed(2)}" y="${y.toFixed(2)}" width="${Math.max(0, width - x - w).toFixed(2)}" height="${h.toFixed(2)}"/></g>${annotationLabel(label, target, width, height, pose, colors, beatId, variant, avoid)}`;
}
function defsMarkup(beatId, colors) {
  const seed = hashSeed(`${beatId}:0`);
  return `<defs><marker id="callout-arrow-${seed}" markerWidth="30" markerHeight="30" refX="30" refY="15" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L30,15 L0,30 Z" fill="${htmlEscape(colors.accent)}"/></marker><marker id="callout-leader-${seed}" markerWidth="14" markerHeight="14" refX="14" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L14,7 L0,14 Z" fill="${htmlEscape(colors.accent)}"/></marker></defs>`;
}

function timelineFor({ beatId, duration, variant, count, poses, width, height }) {
  const d = Math.max(0.05, duration), intro = Math.min(d * 0.18, 0.28), event = Math.min(d * 0.24, 0.34), available = Math.max(0, d - intro - event), spacing = count > 1 ? available / (count - 1) : 0, cameraIntro = Math.min(d * 0.46, Math.max(0.01, d - 0.001));
  const initial = { scale: Math.max(1.04, poses[0].scale * 0.92), x: poses[0].x * 0.92, y: poses[0].y * 0.92 };
  const gutterX = Math.min(16, width * (initial.scale - 1) * .4), gutterY = Math.min(16, height * (initial.scale - 1) * .4);
  const initialX = clamp(initial.x, width - width * initial.scale + gutterX, -gutterX), initialY = clamp(initial.y, height - height * initial.scale + gutterY, -gutterY);
  const lines = [`{const trRoots=Array.from(document.querySelectorAll(".tr-callout"));const trRoot=trRoots.find((node)=>node.dataset.beat===${jsString(beatId)});if(trRoot){const trCamera=trRoot.querySelector('[data-role="camera"]');`, `tl.fromTo(trCamera,{scale:${initial.scale.toFixed(4)},x:${initialX.toFixed(4)},y:${initialY.toFixed(4)}},{scale:${poses[0].scale.toFixed(4)},x:${poses[0].x.toFixed(4)},y:${poses[0].y.toFixed(4)},duration:${cameraIntro.toFixed(4)},ease:"power3.out"},t0);`];
  for (let index = 0; index < count; index += 1) {
    const at = intro + spacing * index, moveDuration = index > 0 ? Math.min(spacing, Math.max(0.01, d * 0.38), Math.max(0, d - at)) : 0, drawAt = Math.min(d - event, at + Math.min(event * 0.16, 0.06)), drawDuration = Math.max(0.005, Math.min(event * 0.84, d - drawAt));
    if (index > 0 && moveDuration > 0) lines.push(`tl.to(trCamera,{scale:${poses[index].scale.toFixed(4)},x:${poses[index].x.toFixed(4)},y:${poses[index].y.toFixed(4)},duration:${moveDuration.toFixed(4)},ease:"expo.inOut"},t0+${at.toFixed(4)});`);
    lines.push(`const trTarget${index}=trRoot.querySelector('[data-role="callout-target"][data-sequence-index="${index}"]');if(trTarget${index}){tl.fromTo(trTarget${index},{opacity:0},{opacity:1,duration:${Math.max(0.005, Math.min(event * 0.42, d - at)).toFixed(4)},ease:"power3.out"},t0+${at.toFixed(4)});`);
    if (["underline", "circle"].includes(variant)) {
      const stroke = variant === "circle" ? ".callout-circle" : ".callout-underline";
      lines.push(`const trStroke${index}=trTarget${index}.querySelector("${stroke}");if(trStroke${index}){tl.fromTo(trStroke${index},{strokeDashoffset:Number(trStroke${index}.getAttribute("stroke-dashoffset")||0)},{strokeDashoffset:0,duration:${drawDuration.toFixed(4)},ease:"power3.out"},t0+${drawAt.toFixed(4)});}`);
    } else if (variant === "highlight") lines.push(`const trHighlight${index}=trTarget${index}.querySelector(".callout-highlight");if(trHighlight${index}){tl.fromTo(trHighlight${index},{scaleX:0,transformOrigin:"left center"},{scaleX:1,duration:${drawDuration.toFixed(4)},ease:"power3.out"},t0+${drawAt.toFixed(4)});}`);
    else lines.push(`const trDim${index}=trTarget${index}.querySelector(".callout-dim-shape");if(trDim${index}){tl.fromTo(trDim${index},{opacity:0},{opacity:1,duration:${drawDuration.toFixed(4)},ease:"power2.out"},t0+${drawAt.toFixed(4)});}`);
    const leaderSelector = variant === "arrow" ? ".callout-arrow" : ".callout-leader";
    lines.push(`const trLeader${index}=trTarget${index}.querySelector("${leaderSelector}");if(trLeader${index}){tl.fromTo(trLeader${index},{strokeDashoffset:Number(trLeader${index}.getAttribute("stroke-dashoffset")||0)},{strokeDashoffset:0,duration:${drawDuration.toFixed(4)},ease:"power3.out"},t0+${drawAt.toFixed(4)});}`);
    // The label already carries an authored SVG translate(). Animating GSAP's `y` transform on
    // the same <g> replaced that placement in Chromium and moved the pill out of frame. Fade only.
    lines.push(`const trLabel${index}=trTarget${index}.querySelector('[data-role="label"]');if(trLabel${index}){tl.fromTo(trLabel${index},{opacity:0},{opacity:1,duration:${Math.max(0.005, Math.min(event * 0.45, d - drawAt)).toFixed(4)},ease:"power3.out"},t0+${Math.min(d - 0.001, drawAt + drawDuration * 0.52).toFixed(4)});}}`);
  }
  lines.push("}}");
  return lines.join("");
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {}, context = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`callout: invalid params: ${checked.errors.join("; ")}`);
  const variant = text(params.variant).trim().toLowerCase();
  const resolved = resolvedCanvas(look, canvas), colors = lookColors(look), beatId = beatIdFor(beat), duration = beatDuration(beat), asset = mediaAsset(media);
  const entries = [{ target: params.target, label: params.label }, ...(Array.isArray(params.sequence) ? params.sequence.map(sequenceTarget) : [])];
  const sourceWidth = Number(media?.width) > 0 ? Number(media.width) : resolved.width, sourceHeight = Number(media?.height) > 0 ? Number(media.height) : resolved.height;
  const targets = entries.map((entry) => projectCalloutTarget(entry.target, { sourceWidth, sourceHeight, width: resolved.width, height: resolved.height }));
  const placedLabels = [];
  const avoids = [], poses = targets.map((target, index) => {
    const label = entries[index].label ?? (index === 0 ? params.label : "");
    const avoid = [...targets.filter((_, other) => other !== index), ...placedLabels];
    const pose = cameraPose(target, resolved.width, resolved.height, variant, label, avoid);
    avoids.push(avoid);
    if (text(label).trim()) {
      const geometry = annotationGeometry(label, target, resolved.width, resolved.height, pose, avoid);
      placedLabels.push({ x: geometry.labelX, y: geometry.labelY, w: geometry.labelWidth, h: geometry.labelHeight });
    }
    return pose;
  });
  const image = asset ? `<img data-role="media" class="callout-media" ${mediaGradeAttribute(context.mediaTreatmentGrades,"callout:media")} src="${htmlEscape(asset.file)}" alt=""/>` : `<div data-role="media-fallback" class="callout-media-fallback" aria-hidden="true"></div>`;
  const shapes = entries.map((entry, index) => `<g data-role="callout-target" class="callout-target" data-sequence-index="${index}">${shapeMarkup(variant, targets[index], entry.label ?? (index === 0 ? params.label : ""), beatId, index, resolved.width, resolved.height, poses[index], colors, avoids[index])}</g>`).join("");
  const svg = `<svg data-role="overlay" viewBox="0 0 ${resolved.width} ${resolved.height}" preserveAspectRatio="none" aria-hidden="true">${defsMarkup(beatId, colors)}${shapes}</svg>`;
  const html = `<div class="tr-callout" data-treatment="${TREATMENT_ID}" data-beat="${htmlEscape(beatId)}" data-variant="${htmlEscape(variant)}" style="position:absolute;inset:0;width:${resolved.width}px;height:${resolved.height}px;"><div data-role="camera" class="callout-camera">${image}${svg}</div></div>`;
  const selector = `.tr-callout[data-beat="${cssToken(beatId, "beat")}"]`;
  const css = `${selector}{--callout-accent:${colors.accent};--callout-ink:${colors.ink};position:absolute;inset:0;width:${resolved.width}px;height:${resolved.height}px;overflow:hidden;background:${colors.paper};font-family:"${colors.body}";isolation:isolate}${selector} .callout-camera{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;transform-origin:0 0;will-change:transform}${selector} .callout-media,${selector} .callout-media-fallback{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}${selector} .callout-media-fallback{background:linear-gradient(135deg,${colors.ink},${colors.muted})}${selector} svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}${selector} .callout-target{transform-box:fill-box;transform-origin:center;opacity:0}${selector} .callout-label{transform-box:fill-box;transform-origin:center}${selector} .callout-label text{font-family:"${colors.display}";font-size:25px;font-weight:750;letter-spacing:.02em}${selector} .callout-dim-shape rect{filter:blur(3px)}${selector} .callout-highlight{transform-box:fill-box;transform-origin:left center}`;
  return { html, css, timeline: timelineFor({ beatId, duration, variant, count: targets.length, poses, width: resolved.width, height: resolved.height }), assets: asset ? [{ role: "background", file: asset.file, ...(asset.sha256 ? { sha256: asset.sha256 } : {}) }] : [], qa: { expectText: text(params.label) ? [text(params.label)] : [], expectElements: ["callout-target"] } };
}
