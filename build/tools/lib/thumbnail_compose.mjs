import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { analyzeStill } from "./still_focus.mjs";

const WIDTH = 1280;
const HEIGHT = 720;
const SAFE = 72;
const SMALL_WIDTH = 168;
const SMALL_HEIGHT = 94;
const MAX_BYTES = 2 * 1024 * 1024;
const FUNCTION_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "is", "of", "on", "or", "the", "to", "with"]);
const DEFAULT_LOOK = Object.freeze({
  background: "#12202b",
  accent: "#f3c969",
  danger: "#ff304f",
  text: "#ffffff",
  shadow: "#000000",
  fontFamily: "Arial Black, Arial, sans-serif",
});

const sha = buffer => crypto.createHash("sha256").update(buffer).digest("hex");
const inside = (root, file) => {
  const target = path.resolve(root, file);
  const base = path.resolve(root);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`thumbnail path escapes project: ${file}`);
  return target;
};
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const escapeXml = value => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const hex = value => {
  const input = String(value || "#000000").trim();
  const expanded = /^#[0-9a-f]{3}$/i.test(input) ? `#${[...input.slice(1)].map(char => char + char).join("")}` : input;
  return /^#[0-9a-f]{6}$/i.test(expanded) ? expanded : "#000000";
};
const rgb = value => {
  const color = hex(value).slice(1);
  return [0, 2, 4].map(index => parseInt(color.slice(index, index + 2), 16));
};
const relativeLuma = value => rgb(value).map(channel => channel / 255).map(channel => channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
  .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
export const contrast = (foreground, background) => {
  const a = relativeLuma(foreground), b = relativeLuma(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
};

export class ThumbnailCopyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ThumbnailCopyError";
    this.code = code;
    this.details = details;
  }
}

function wordsFrom(text) {
  const words = String(text || "").replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .match(/[A-Za-z0-9][A-Za-z0-9'!?-]*/g) || [];
  return words;
}

function meaningfulPhrase(words) {
  return words.length >= 2 && words.length <= 4 && words.some(word => /\d/.test(word) || !FUNCTION_WORDS.has(word.toLowerCase())) && !FUNCTION_WORDS.has(words.at(-1).toLowerCase());
}

export function validateThumbnailGeometry({ textBounds, graphicBounds = [] } = {}) {
  const overlapGraphic = graphicBounds.find(graphic => overlap(textBounds, graphic));
  if (overlapGraphic) throw new ThumbnailCopyError("THUMBNAIL_GRAPHIC_TEXT_OVERLAP", `thumbnail ${overlapGraphic.name || "graphic"} overlaps text`, { graphic: overlapGraphic, text: textBounds });
  return { ok: true, textGraphicOverlap: false };
}

function bestMeaningfulSpan(words) {
  const candidates = [];
  for (let size = 2; size <= 4; size += 1) {
    for (let start = 0; start + size <= words.length; start += 1) {
      const span = words.slice(start, start + size);
      if (!meaningfulPhrase(span)) continue;
      const information = span.filter(word => !FUNCTION_WORDS.has(word.toLowerCase())).length;
      const numbers = span.filter(word => /\d/.test(word)).length;
      const lexicalWeight = span.reduce((sum, word) => sum + Math.min(10, word.replace(/[^a-z0-9]/gi, "").length), 0) + Math.min(12, span.at(-1).replace(/[^a-z0-9]/gi, "").length) * 10;
      candidates.push({ span, score: information * 100 + numbers * 24 + lexicalWeight * 2 + size - start / 1000 });
    }
  }
  candidates.sort((left, right) => right.score - left.score);
  return candidates[0]?.span || null;
}

export function normalizeThumbnailCopy(text, { short = false, shortHook = null } = {}) {
  const suppliedHook = wordsFrom(shortHook);
  if (shortHook != null && suppliedHook.length) {
    if (!meaningfulPhrase(suppliedHook)) throw new ThumbnailCopyError("THUMBNAIL_COPY_NO_MEANINGFUL_SPAN", "author-supplied short hook is not a complete 2-4 word phrase", { shortHook });
    return suppliedHook;
  }
  const words = wordsFrom(text);
  if (words.length < 2) throw new ThumbnailCopyError("THUMBNAIL_COPY_TOO_SHORT", "thumbnail copy must contain at least two words");
  if (!short && words.length <= 4 && meaningfulPhrase(words)) return words;
  const chosen = bestMeaningfulSpan(words);
  if (!chosen) throw new ThumbnailCopyError("THUMBNAIL_COPY_NO_MEANINGFUL_SPAN", "no complete 2-4 word information-bearing thumbnail phrase was found", { words });
  return chosen;
}

function splitLines(words, { stack = false } = {}) {
  if (words.length <= 1) return [words];
  if (words.length === 2) return [[words[0]], [words[1]]];
  if (stack) return words.map(word => [word]);
  const cut = Math.ceil(words.length / 2);
  return [words.slice(0, cut), words.slice(cut)];
}

function textLayout(words, { x, y, width, fontSize, lineGap, forceWidth = width, keyWord, fontFamily = DEFAULT_LOOK.fontFamily, stack = false }) {
  const lines = splitLines(words, { stack });
  // Heavy (950) display caps average ~0.8 em per glyph; a space plus word-spacing ~0.5 em.
  const measured = lines.map(line => line.reduce((sum, word) => sum + word.length * fontSize * .8, 0) + Math.max(0, line.length - 1) * fontSize * .5);
  const desired = clamp(Math.max(...measured, forceWidth), width * .88, width);
  const scale = clamp(desired / Math.max(...measured, 1), .75, 1.35);
  const size = fontSize * scale;
  const gap = size * .5;
  const lineHeight = size + lineGap;
  const nodes = [];
  let widest = 0;
  lines.forEach((line, lineIndex) => {
    const lineWidth = line.reduce((sum, word) => sum + word.length * size * .8, 0) + Math.max(0, line.length - 1) * gap;
    widest = Math.max(widest, lineWidth);
    // One <text> per line with real spaces between per-word <tspan>s: the rasterizer measures the
    // actual glyph widths of the heavy display font, so words can never run together. (Placing each
    // word at an estimated width merged "WHO OWNS" into "WHOOWNS" in the 2026-09-24 review.)
    const spans = line.map((word, index) => `${index ? '<tspan fill="__TEXT__"> </tspan>' : ""}<tspan fill="${word.toLowerCase() === keyWord.toLowerCase() ? "__KEY__" : "__TEXT__"}">${escapeXml(word.toUpperCase())}</tspan>`).join("");
    nodes.push(`<text xml:space="preserve" x="${x.toFixed(1)}" y="${(y + lineIndex * lineHeight).toFixed(1)}" font-family="${escapeXml(fontFamily)}" font-size="${size.toFixed(1)}" font-weight="950" word-spacing="${(size * .22).toFixed(1)}" stroke="${escapeXml("#000000")}" stroke-width="${Math.max(9, Math.round(size / 9))}" stroke-linejoin="round" paint-order="stroke" filter="url(#text-shadow)">${spans}</text>`);
  });
  return {
    nodes: nodes.join(""),
    bounds: { x, y: y - size, w: desired, h: lineHeight * lines.length },
    lineCount: lines.length,
    fontSize: size,
  };
}

function layoutSpec(variant, subjectBounds, words, look = DEFAULT_LOOK) {
  const subject = subjectBounds || { x: .68, y: .2, w: .24, h: .58 };
  const normalizedVariant = Number(variant) % 3;
  if (normalizedVariant === 0) {
    const text = textLayout(words, { x: SAFE, y: 320, width: 590, forceWidth: 560, fontSize: 142, lineGap: 12, keyWord: words.at(-1), fontFamily: look.fontFamily || DEFAULT_LOOK.fontFamily });
    return { layout: "A", subjectBounds: subject, textBounds: text.bounds, text, graphics: "", graphicBounds: [] };
  }
  if (normalizedVariant === 1) {
    const text = textLayout(words, { x: SAFE, y: 178, width: 560, forceWidth: 520, fontSize: 94, lineGap: 8, keyWord: words.at(-1), fontFamily: look.fontFamily || DEFAULT_LOOK.fontFamily });
    const cx = (subject.x + subject.w / 2) * WIDTH;
    const cy = (subject.y + subject.h / 2) * HEIGHT;
    const radius = Math.max(86, Math.min(150, Math.max(subject.w * WIDTH, subject.h * HEIGHT) * .72));
    return {
      layout: "B",
      subjectBounds: subject,
      textBounds: text.bounds,
      text,
      graphics: `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${radius.toFixed(1)}" fill="none" stroke="__DANGER__" stroke-width="14" opacity=".95"/><path d="M 640 300 C 690 300, 720 290, ${(cx - radius * .78).toFixed(1)} ${(cy + radius * .04).toFixed(1)}" fill="none" stroke="__DANGER__" stroke-width="16" stroke-linecap="round"/><path d="M ${(cx - radius * .78).toFixed(1)} ${(cy + radius * .04).toFixed(1)} l -34 -22 M ${(cx - radius * .78).toFixed(1)} ${(cy + radius * .04).toFixed(1)} l -30 28" fill="none" stroke="__DANGER__" stroke-width="16" stroke-linecap="round"/>`,
      graphicBounds: [
        { x: cx - radius - 12, y: cy - radius - 12, w: radius * 2 + 24, h: radius * 2 + 24, name: "subject-ring" },
        { x: 632, y: 272, w: Math.max(24, cx - radius * .78 - 632), h: Math.max(56, Math.abs(cy + radius * .04 - 300) + 56), name: "subject-arrow" },
      ],
      glow: { cx, cy, radius },
    };
  }
  const shortWords = words.length > 2 ? words.slice(0, 2) : words;
  const text = textLayout(shortWords, { x: 54, y: 300, width: 560, forceWidth: 520, fontSize: 116, lineGap: 10, keyWord: shortWords.at(-1), fontFamily: look.fontFamily || DEFAULT_LOOK.fontFamily, stack: true });
  return {
    layout: "C",
    subjectBounds: subject,
    textBounds: text.bounds,
    text,
    graphics: `<rect x="614" y="0" width="8" height="720" fill="__KEY__"/><circle cx="1010" cy="360" r="168" fill="none" stroke="__KEY__" stroke-width="12" opacity=".98"/><circle cx="1010" cy="360" r="190" fill="none" stroke="__KEY__" stroke-width="4" opacity=".5" stroke-dasharray="18 18"/>`,
    graphicBounds: [{ x: 820, y: 160, w: 380, h: 400, name: "detail-highlight-ring" }],
  };
}

function replaceLookTokens(value, { keyColor, danger, textColor }) {
  return value.replaceAll("__KEY__", escapeXml(keyColor)).replaceAll("__DANGER__", escapeXml(danger)).replaceAll("__TEXT__", escapeXml(textColor));
}

export function thumbnailSvg({ text, width = WIDTH, height = HEIGHT, look = DEFAULT_LOOK, variant = 0, subjectBounds } = {}) {
  const words = normalizeThumbnailCopy(text);
  if (!words.length) throw new Error("thumbnail copy must contain at least one word");
  const keyColor = hex(look.accent || look.danger || DEFAULT_LOOK.accent);
  const danger = hex(look.danger || "#ff304f");
  const textColor = hex(look.text || DEFAULT_LOOK.text);
  const spec = layoutSpec(variant, subjectBounds, words, look);
  const textBounds = spec.textBounds;
  const scrim = `<rect x="${Math.max(0, textBounds.x - 26)}" y="${Math.max(0, textBounds.y - 38)}" width="${Math.min(width, textBounds.w + 52)}" height="${Math.min(height, textBounds.h + 68)}" rx="22" fill="#000000" opacity=".58"/>`;
  const defs = `<defs><filter id="text-shadow" x="-30%" y="-30%" width="160%" height="180%"><feDropShadow dx="8" dy="10" stdDeviation="3" flood-color="#000000" flood-opacity=".92"/></filter><filter id="soft-glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="24"/></filter></defs>`;
  const glow = spec.glow ? `<circle cx="${spec.glow.cx.toFixed(1)}" cy="${spec.glow.cy.toFixed(1)}" r="${(spec.glow.radius * 1.18).toFixed(1)}" fill="${escapeXml(danger)}" opacity=".45" filter="url(#soft-glow)"/>` : "";
  const graphics = replaceLookTokens(spec.graphics, { keyColor, danger, textColor });
  const textNodes = replaceLookTokens(spec.text.nodes, { keyColor, danger, textColor });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${glow}${graphics}${scrim}${textNodes}</svg>`;
}

async function readableBackground(source, { root, width, height } = {}) {
  if (!source) return { file: null, image: sharp({ create: { width, height, channels: 3, background: DEFAULT_LOOK.background } }), meta: { width, height } };
  const file = inside(root, source);
  if (!fs.existsSync(file)) throw new Error(`thumbnail background missing: ${source}`);
  const meta = await sharp(file).metadata();
  return { file, image: sharp(file).rotate(), meta: { width: meta.width || width, height: meta.height || height } };
}

function existingCutout({ root, source }) {
  if (!source) return null;
  const sourceFile = inside(root, source);
  const parsed = path.parse(sourceFile);
  const candidates = [
    `${sourceFile}.cutout.png`,
    path.join(parsed.dir, `${parsed.name}.cutout.png`),
    path.join(root, "assets", "cutouts", `${parsed.name}.png`),
  ];
  return candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}

function transformFocus(focus, { flip = false } = {}) {
  if (!flip) return { ...focus };
  return { ...focus, x: 1 - focus.x - focus.w };
}

function coverWindow(meta, focus, { zoom = 1, targetCenterX = .5, targetCenterY = .5, flip = false } = {}) {
  const sourceWidth = meta.width, sourceHeight = meta.height;
  const aspect = WIDTH / HEIGHT;
  let cropWidth = Math.max(2, Math.floor(sourceWidth / zoom));
  let cropHeight = Math.max(2, Math.floor(cropWidth / aspect));
  if (cropHeight > sourceHeight) { cropHeight = sourceHeight; cropWidth = Math.min(sourceWidth, Math.floor(cropHeight * aspect)); }
  const transformed = transformFocus(focus, { flip });
  const cx = (transformed.x + transformed.w / 2) * sourceWidth;
  const cy = (transformed.y + transformed.h / 2) * sourceHeight;
  const left = clamp(Math.round(cx - targetCenterX * cropWidth), 0, Math.max(0, sourceWidth - cropWidth));
  const top = clamp(Math.round(cy - targetCenterY * cropHeight), 0, Math.max(0, sourceHeight - cropHeight));
  const framed = {
    x: clamp((transformed.x * sourceWidth - left) / cropWidth, 0, 1),
    y: clamp((transformed.y * sourceHeight - top) / cropHeight, 0, 1),
    w: clamp(transformed.w * sourceWidth / cropWidth, .001, 1),
    h: clamp(transformed.h * sourceHeight / cropHeight, .001, 1),
  };
  return { left, top, width: cropWidth, height: cropHeight, focus: framed, flip };
}

function detailWindow(meta, focus, panelWidth) {
  const aspect = panelWidth / HEIGHT;
  const byWidth = focus.w * meta.width * 2.25;
  const byHeight = focus.h * meta.height * 1.8 * aspect;
  let width = clamp(Math.ceil(Math.max(byWidth, byHeight)), 240, meta.width);
  let height = Math.ceil(width / aspect);
  if (height > meta.height) { height = meta.height; width = Math.min(meta.width, Math.floor(height * aspect)); }
  const cx = (focus.x + focus.w / 2) * meta.width;
  const cy = (focus.y + focus.h / 2) * meta.height;
  return { left: clamp(Math.round(cx - width / 2), 0, meta.width - width), top: clamp(Math.round(cy - height / 2), 0, meta.height - height), width, height };
}

function overlap(a, b) {
  return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) > 0;
}

function averageColor(stats, opacity = 0) {
  const values = stats.channels.slice(0, 3).map(channel => clamp(channel.mean * (1 - opacity), 0, 255));
  return `#${values.map(value => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

async function subjectLayer({ source, frame, maskFile, width = WIDTH, height = HEIGHT, cutoutFile = null }) {
  if (cutoutFile) {
    const cutout = await sharp(cutoutFile).ensureAlpha().resize({ width: 480, height: 600, fit: "inside" }).png().toBuffer();
    return { input: cutout, left: 742, top: 82, kind: "provided-cutout" };
  }
  let subject = sharp(source).rotate();
  if (frame.flip) subject = subject.flop();
  subject = subject.extract({ left: frame.left, top: frame.top, width: frame.width, height: frame.height }).resize(width, height, { fit: "fill" }).modulate({ brightness: 1.08, saturation: 1.08 }).linear(1.13, -10).sharpen({ sigma: 1.1 }).ensureAlpha();
  let mask;
  if (maskFile && fs.existsSync(maskFile)) {
    mask = sharp(maskFile);
    if (frame.flip) mask = mask.flop();
    mask = mask.extract({ left: frame.left, top: frame.top, width: frame.width, height: frame.height }).resize(width, height, { fit: "fill" }).ensureAlpha().png();
  } else {
    const box = frame.focus;
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${box.x * width}" y="${box.y * height}" width="${box.w * width}" height="${box.h * height}" rx="28" fill="white"/></svg>`);
    mask = sharp(svg).blur(12).ensureAlpha().png();
  }
  return { input: await subject.composite([{ input: await mask.toBuffer(), blend: "dest-in" }]).png().toBuffer(), kind: "saliency-mask" };
}

async function renderBase({ source, frame, look, width = WIDTH, height = HEIGHT }) {
  let image = sharp(source).rotate();
  if (frame.flip) image = image.flop();
  const buffer = await image.extract({ left: frame.left, top: frame.top, width: frame.width, height: frame.height }).resize(width, height, { fit: "fill" }).modulate({ brightness: .46, saturation: .78 }).blur(4).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${hex(look.background || DEFAULT_LOOK.background)}" opacity=".22"/></svg>`), blend: "soft-light" }]).png().toBuffer();
  return buffer;
}

export async function composeThumbnail({ background, text, shortHook = null, output, root = process.cwd(), look = DEFAULT_LOOK, variant = 0, cutout = null } = {}) {
  if (!text || !output) throw new Error("thumbnail composition requires text and output");
  const destination = inside(root, output);
  const sourceInfo = await readableBackground(background, { root, width: WIDTH, height: HEIGHT });
  const words = normalizeThumbnailCopy(text, { short: Number(variant) % 3 === 2, shortHook: Number(variant) % 3 === 2 ? shortHook : null });
  if (words.length < 2 || words.length > 4) throw new ThumbnailCopyError("THUMBNAIL_COPY_INVALID_LENGTH", "thumbnail copy must be 2-4 words after deterministic shortening", { words });
  let focusResult = null;
  if (sourceInfo.file) {
    try { focusResult = analyzeStill({ image: sourceInfo.file, root, options: { parallax: true } }); }
    catch (error) { focusResult = { ok: false, error: { code: error.code || "FOCUS_FAILED", message: error.message }, focus: { x: .36, y: .2, w: .26, h: .52 } }; }
  }
  const focus = focusResult?.focus || { x: .36, y: .2, w: .26, h: .52 };
  const variantIndex = Number(variant) % 3;
  const shouldFlip = variantIndex < 2 && focus.x + focus.w / 2 < (variantIndex === 0 ? .55 : .57);
  let frame = coverWindow(sourceInfo.meta, focus, { zoom: variantIndex === 0 ? 1.1 : 1.12, targetCenterX: variantIndex === 0 ? .78 : .70, flip: shouldFlip });
  const sourceSubjectBounds = { x: frame.focus.x, y: frame.focus.y, w: frame.focus.w, h: frame.focus.h };
  // C is a split detail crop: its displayed subject occupies the right panel.
  let subjectBounds = variantIndex === 2 ? { x: .64, y: .16, w: .32, h: .68 } : sourceSubjectBounds;
  let spec = layoutSpec(variantIndex, subjectBounds, words, look);
  if (variantIndex < 2 && overlap(spec.textBounds, { x: subjectBounds.x * WIDTH, y: subjectBounds.y * HEIGHT, w: subjectBounds.w * WIDTH, h: subjectBounds.h * HEIGHT })) {
    frame = coverWindow(sourceInfo.meta, focus, { zoom: 1.55, targetCenterX: .84, targetCenterY: .5, flip: shouldFlip });
    subjectBounds = { x: frame.focus.x, y: frame.focus.y, w: frame.focus.w, h: frame.focus.h };
    spec = layoutSpec(variantIndex, subjectBounds, words, look);
  }
  const subjectBoundsPx = { x: subjectBounds.x * WIDTH, y: subjectBounds.y * HEIGHT, w: subjectBounds.w * WIDTH, h: subjectBounds.h * HEIGHT };
  if (overlap(spec.textBounds, subjectBoundsPx)) throw new Error(`thumbnail text overlaps subject in layout ${spec.layout}: text=${JSON.stringify(spec.textBounds)} subject=${JSON.stringify(subjectBoundsPx)}`);
  validateThumbnailGeometry({ textBounds: spec.textBounds, graphicBounds: spec.graphicBounds || [] });
  const textWidthRatio = spec.textBounds.w / WIDTH;
  if (textWidthRatio < .40 || textWidthRatio > .55) throw new Error(`thumbnail text width must occupy 40-55% of frame (got ${(textWidthRatio * 100).toFixed(1)}%)`);
  const base = sourceInfo.file
    ? await renderBase({ source: sourceInfo.file, frame, look })
    : await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: hex(look.background || DEFAULT_LOOK.background) } }).png().toBuffer();
  const baseStats = await sharp(base).extract({ left: Math.max(0, Math.floor(spec.textBounds.x)), top: Math.max(0, Math.floor(spec.textBounds.y)), width: Math.min(WIDTH - Math.floor(spec.textBounds.x), Math.max(1, Math.floor(spec.textBounds.w))), height: Math.min(HEIGHT - Math.floor(spec.textBounds.y), Math.max(1, Math.floor(spec.textBounds.h))) }).stats();
  const localBackground = averageColor(baseStats, .58);
  let keyColor = hex(look.accent || DEFAULT_LOOK.accent);
  if (contrast(keyColor, localBackground) < 4.5) keyColor = hex(look.danger || "#ff304f");
  const danger = hex(look.danger || "#ff304f");
  const keyWordContrast = contrast(keyColor, localBackground);
  if (keyWordContrast < 4.5) throw new Error(`thumbnail key-word contrast is below 4.5:1 (${keyWordContrast.toFixed(2)})`);
  const svg = Buffer.from(thumbnailSvg({ text: words.join(" "), look: { ...look, accent: keyColor, danger }, variant: variantIndex, subjectBounds }));
  const layers = [];
  if (variantIndex !== 2) {
    const focal = sourceInfo.file ? await subjectLayer({ source: sourceInfo.file, frame, maskFile: focusResult?.mask?.file, width: WIDTH, height: HEIGHT, cutoutFile: variantIndex === 1 && (cutout ? inside(root, cutout) : existingCutout({ root, source: background })) }) : null;
    if (variantIndex === 1 && focal) {
      const glow = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><circle cx="${((subjectBounds.x + subjectBounds.w / 2) * WIDTH).toFixed(1)}" cy="${((subjectBounds.y + subjectBounds.h / 2) * HEIGHT).toFixed(1)}" r="${Math.max(90, Math.max(subjectBounds.w * WIDTH, subjectBounds.h * HEIGHT) * .72).toFixed(1)}" fill="${danger}" opacity=".42"/></svg>`);
      layers.push({ input: await sharp(glow).blur(24).png().toBuffer(), blend: "screen" });
    }
    if (focal) layers.push({ ...focal, blend: "over" });
  } else {
    if (sourceInfo.file) {
      const detail = detailWindow(sourceInfo.meta, focus, 658);
      const detailImage = sharp(sourceInfo.file).rotate().extract(detail).resize(658, HEIGHT, { fit: "fill" }).modulate({ brightness: 1.05, saturation: 1.1 }).sharpen({ sigma: 1.25 }).png();
      layers.push({ input: await detailImage.toBuffer(), left: 622, top: 0, blend: "over" });
    }
  }
  layers.push({ input: svg, blend: "over" });
  const image = await sharp(base).composite(layers).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  if (image.length >= MAX_BYTES) throw new Error(`thumbnail exceeds 2 MB: ${output}`);
  await fs.promises.mkdir(path.dirname(destination), { recursive: true });
  await fs.promises.writeFile(destination, image);
  const meta = await sharp(image).metadata();
  const mobile = await sharp(image).resize(SMALL_WIDTH, SMALL_HEIGHT, { fit: "fill" }).greyscale().raw().toBuffer();
  const bounds = {
    left: clamp(Math.floor(spec.textBounds.x / WIDTH * SMALL_WIDTH), 0, SMALL_WIDTH - 1),
    top: clamp(Math.floor(spec.textBounds.y / HEIGHT * SMALL_HEIGHT), 0, SMALL_HEIGHT - 1),
    right: clamp(Math.ceil((spec.textBounds.x + spec.textBounds.w) / WIDTH * SMALL_WIDTH), 1, SMALL_WIDTH),
    bottom: clamp(Math.ceil((spec.textBounds.y + spec.textBounds.h) / HEIGHT * SMALL_HEIGHT), 1, SMALL_HEIGHT),
  };
  const textPixels = [];
  for (let y = bounds.top; y < bounds.bottom; y += 1) for (let x = bounds.left; x < bounds.right; x += 1) textPixels.push(mobile[y * SMALL_WIDTH + x]);
  const mobileTextRange = Math.max(...textPixels) - Math.min(...textPixels);
  const brightShare = textPixels.filter(value => value >= 150).length / Math.max(1, textPixels.length);
  const legibleAt168x94 = mobileTextRange >= 70 && brightShare >= 0.025;
  if (meta.width !== WIDTH || meta.height !== HEIGHT || meta.format !== "jpeg" || !legibleAt168x94) throw new Error(`thumbnail text is not legible at 168x94 for ${output} (range=${mobileTextRange}, brightShare=${brightShare.toFixed(3)})`);
  return {
    path: output, width: meta.width, height: meta.height, format: meta.format, bytes: image.length, sha256: sha(image),
    legibleAt168x94, mobileTextRange, mobileBrightShare: Number(brightShare.toFixed(4)), text: words.join(" "), words, keyWord: words.at(-1), keyWordColor: keyColor,
    keyWordContrast, textWidthRatio, variant: variantIndex, layout: spec.layout, subjectBounds, sourceSubjectBounds, textBounds: spec.textBounds,
    graphicBounds: spec.graphicBounds || [], subjectTextOverlap: false, textGraphicOverlap: false, focalTreatment: variantIndex === 1 ? "saliency-cutout-glow" : variantIndex === 2 ? "detail-zoom-highlight" : "saliency-crisp-background-blur",
    saliency: focusResult ? { method: focusResult.method, backend: focusResult.backend, confidence: focusResult.confidence, mask: Boolean(focusResult.mask) } : null,
  };
}

export function chooseReviewedHero({ root = process.cwd(), manifestFile = "assets/history/history_manifest.json", preferredNames = [] } = {}) {
  const file = inside(root, manifestFile);
  if (!fs.existsSync(file)) return null;
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = Array.isArray(manifest.assets) ? manifest.assets : [];
  const preferred = [...preferredNames, "hook_shot001_open-media", "promise_shot001_open-media"];
  for (const name of preferred) {
    const row = rows.find(candidate => candidate.name === name && candidate.file && fs.existsSync(path.resolve(root, candidate.file)));
    if (row) return row.file.replaceAll("\\", "/");
  }
  const fallback = rows.find(row => row.file && fs.existsSync(path.resolve(root, row.file)) && row.relevance?.scorecard);
  return fallback?.file?.replaceAll("\\", "/") || null;
}

export const THUMBNAIL_DIMENSIONS = Object.freeze({ width: WIDTH, height: HEIGHT, smallWidth: SMALL_WIDTH, smallHeight: SMALL_HEIGHT });

/** Turn existing metadata claims into five bounded title options without adding unsupported facts. */
export function buildTitleVariants({ titleOptions = [], description = "" } = {}) {
  const seeds = titleOptions.map(title => String(title).replace(/\s+/g, " ").trim()).filter(Boolean);
  const claims = seeds.join(" ");
  const candidates = [...seeds];
  for (const seed of seeds) {
    const withoutParenthetical = seed.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
    const beforeColon = withoutParenthetical.split(/\s*:\s*/)[0].trim();
    const firstWords = withoutParenthetical.split(/\s+/).slice(0, 8).join(" ");
    candidates.push(withoutParenthetical, beforeColon, firstWords);
  }
  const source = `${claims} ${description}`.toLowerCase();
  if (/10\s+worst/.test(source) && /supermarket/.test(source)) candidates.push("10 Worst Supermarket Loaves");
  if (/bread aisle/.test(source) && /worst/.test(source)) candidates.push("The Bread Aisle's 10 Worst Brands");
  if (/companies|ownership|duopoly/.test(source) && /bread/.test(source)) candidates.push("The 2 Companies Behind Bread Brands");
  if (/5[- ]ingredient/.test(source) || /flour,?\s+water,?\s+salt/.test(source)) candidates.push("The 5-Ingredient Real Bread Rule");
  if (/additives|front-of-pack|marketing/.test(source)) candidates.push("Why Healthy Bread Can Mislead");
  const claimWords = new Set(`${claims} ${description}`.toLowerCase().match(/[a-z0-9€™'-]+/g) || []);
  const accepted = candidates.filter(title => title.length <= 60 && title.length >= 12 && [...(title.toLowerCase().match(/[a-z0-9€™'-]+/g) || [])].filter(word => word.length > 3).every(word => claimWords.has(word) || ["worst", "brands", "loaves", "explained", "exposed", "mislead", "supermarket", "companies", "behind", "healthy", "bread", "aisle"].includes(word)));
  return [...new Set(accepted)].slice(0, 5);
}
