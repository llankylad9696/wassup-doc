/** Deterministic 33^3 .cube generation and materialization-time FFmpeg application. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);

const text = (v) => String(v ?? "").trim(), clamp = (v) => Math.max(0, Math.min(1, Number(v) || 0)), rootPath = (root) => path.resolve(root || process.cwd()), rel = (root, file) => path.relative(rootPath(root), path.resolve(file)).replaceAll("\\", "/");
const LOOKS = Object.freeze({
  "deep-blue-teal": { aliases: ["deep-teal", "deep-blue"], contrast: 1.06, saturation: 1.14, lift: [0.015, 0.07, 0.08], tint: [0.02, 0.10, 0.11] },
  "sepia-archival": { aliases: ["sepia archival", "sepia-archival-place", "monochrome-archival-warm-modern", "warm-paper"], contrast: 1.04, saturation: 0.66, lift: [0.08, 0.045, 0.015], tint: [0.10, 0.045, -0.015] },
  "industrial-blueprint": { aliases: ["industrial blueprint", "industrial-blueprint-cool"], contrast: 1.12, saturation: 0.34, lift: [0.015, 0.045, 0.10], tint: [0.015, 0.07, 0.16] },
  "deep-teal-abyss": { aliases: ["deep-teal-abyss"], contrast: 1.09, saturation: 0.78, lift: [0.01, 0.045, 0.075], tint: [0.005, 0.055, 0.09] },
  "dark-low-archival-steel": { aliases: ["dark-low-archival-steel"], contrast: 1.08, saturation: 0.58, lift: [0.005, 0.025, 0.045], tint: [0.005, 0.025, 0.05] },
  "neutral-documentary": { aliases: ["neutral documentary", "documentary", "neutral"], contrast: 1.01, saturation: 1.01, lift: [0.01, 0.01, 0.01], tint: [0, 0, 0] },
});
function normalize(value) { return text(value).toLowerCase().replace(/[\s_]+/g, "-"); }
export function canonicalLookName(value) { const needle = normalize(value); return Object.entries(LOOKS).find(([id, spec]) => id === needle || spec.aliases.map(normalize).includes(needle))?.[0] || null; }
export function validateGradeColorSpacePolicy({ mediaKind, inputColorSpace, outputColorSpace } = {}) {
  const kindText = String(mediaKind || "").trim().toLowerCase();
  const kind = /video|clip|footage|movie/.test(kindText) ? "video" : /image|still|photo|photograph/.test(kindText) ? "image" : "";
  const input = String(inputColorSpace || "").trim().toLowerCase();
  const output = String(outputColorSpace || "").trim().toLowerCase();
  const required = kind === "video" ? "bt709" : kind === "image" || kind === "still" ? "srgb" : null;
  const errors = [];
  if (!required) errors.push("mediaKind must be image/still or video");
  if (!input) errors.push("source color space must be measured and explicit");
  else if (input !== required) errors.push(`source color space must be ${required}`);
  if (output !== required) errors.push(`graded output color space must be ${required}`);
  return { valid: errors.length === 0, errors, inputColorSpace: input || null, outputColorSpace: output || null, requiredColorSpace: required };
}
function hex(value, fallback) { const match = text(value).match(/^#?([0-9a-f]{6})$/i); if (!match) return fallback; return [0, 1, 2].map((i) => parseInt(match[1].slice(i * 2, i * 2 + 2), 16) / 255); }
function paletteTint(palette = {}, fallback) { return hex(palette.signal || palette.accent || palette.ink, fallback); }
function transform(rgb, look, palette) { const spec = LOOKS[look], p = paletteTint(palette, spec.tint.map((v, i) => clamp(0.5 + v * 2 + spec.lift[i]))), luma = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722; let out = rgb.map((v, i) => clamp((luma + (v - luma) * spec.saturation - 0.5) * spec.contrast + 0.5 + spec.lift[i])); return out.map((v, i) => clamp(v * 0.92 + p[i] * 0.08 + spec.tint[i])); }

export function generateLut({ look, palette = {}, outputFile }) { const canonical = canonicalLookName(look); if (!canonical) throw new Error(`unknown look grade: ${look}`); const size = 33, lines = [`TITLE "${canonical} deterministic W29-VIS"`, `LUT_3D_SIZE ${size}`, "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"]; for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) lines.push(transform([r / (size - 1), g / (size - 1), b / (size - 1)], canonical, palette).map((v) => v.toFixed(7)).join(" ")); const file = path.resolve(outputFile); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${lines.join("\n")}\n`, "utf8"); return { look: canonical, file, sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), size, entries: size ** 3 }; }
export function generateAllLookLuts({ root = process.cwd(), outputDir = path.join(rootPath(root), "build/config/look_luts"), palettes = {} } = {}) { return Object.keys(LOOKS).map((look) => generateLut({ look, palette: palettes[look] || {}, outputFile: path.join(outputDir, `${look}.cube`) })); }
function evidenceKind(kind, metadata = {}) {
  const labels = [kind, metadata.mediaKind, metadata.assetClass, metadata.sourceType, metadata.productionClass, metadata.treatmentId, metadata.reconstructionLabel].join(" ");
  return metadata.evidence === true || metadata.evidenceBearing === true || metadata.reconstruction === true
    || Boolean(String(metadata.reconstructionLabel || "").trim())
    || /document|screenshot|label|evidence|newspaper|chart|blueprint|reconstruction/i.test(labels);
}
function escapeFilterPath(file) { return path.resolve(file).replaceAll("\\", "/").replaceAll(":", "\\:").replaceAll("'", "\\'"); }
export function resolveLookFfmpegPath(root) { const bundled = process.platform === "win32" ? path.join(rootPath(root), "node_modules/ffmpeg-static/ffmpeg.exe") : path.join(rootPath(root), "node_modules/ffmpeg-static/ffmpeg"); if(process.env.FFMPEG_PATH)return process.env.FFMPEG_PATH;if(fs.existsSync(bundled))return bundled;try{return require("ffmpeg-static");}catch{return "ffmpeg";} }
export function applyLookGrade({ inputFile, outputFile, look, palette = {}, strength = 0.7, normalizationStrength = 0.18, normalizationSmoothing = 20, mediaKind = "image", inputColorSpace, outputColorSpace, metadata = {}, root = process.cwd(), lutDirectory, ffmpegPath, runner = spawnSync } = {}) {
  if (evidenceKind(mediaKind, metadata)) return { status: "skipped", reason: "evidence or reconstruction asset must remain truthful", inputFile: rel(root, inputFile) };
  const expectedColorSpace = /video|clip|footage|movie/i.test(String(mediaKind)) ? "bt709" : "srgb";
  const resolvedOutputColorSpace = outputColorSpace || expectedColorSpace;
  const colorPolicy = validateGradeColorSpacePolicy({ mediaKind, inputColorSpace, outputColorSpace: resolvedOutputColorSpace });
  if (!inputColorSpace) return { status: "skipped", reason: "source color space is not measured; grade would be ambiguous", inputFile: rel(root, inputFile), colorSpace: colorPolicy };
  if (!colorPolicy.valid) throw new Error(`look grade color-space policy failed: ${colorPolicy.errors.join("; ")}`);
  const canonical = canonicalLookName(look);
  if (!canonical) throw new Error(`unknown look grade: ${look}`);
  const paletteHash = crypto.createHash("sha256").update(JSON.stringify(palette || {})).digest("hex").slice(0, 12);
  const lutRoot = path.resolve(lutDirectory || path.join(rootPath(root), "build/config/look_luts"));
  const lut = path.join(lutRoot, `${canonical}-${paletteHash}.cube`);
  if (!fs.existsSync(lut)) generateLut({ look: canonical, palette, outputFile: lut });

  const mix = Math.max(0.6, Math.min(0.8, Number(strength) || 0.7));
  const normalize = Math.max(0, Math.min(0.25, Number(normalizationStrength) || 0));
  const smoothing = Math.max(0, Math.min(120, Math.round(Number(normalizationSmoothing) || 0)));
  const filter = `[0:v]split=2[base][source];[source]normalize=strength=${normalize.toFixed(3)}:independence=0:smoothing=${smoothing},lut3d='${escapeFilterPath(lut)}'[graded];[base][graded]blend=all_mode=normal:all_opacity=${mix.toFixed(3)}[out]`;
  const still = /\.(?:jpe?g|png|webp|tiff?)$/i.test(String(outputFile || inputFile));
  const args = ["-v", "error", "-i", inputFile, "-filter_complex", filter, "-map", "[out]"];
  if (!still) args.push("-map", "0:a?", "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-c:a", "copy", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709");
  else args.push("-frames:v", "1");
  args.push("-y", outputFile);
  const result = runner(ffmpegPath || resolveLookFfmpegPath(root), args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0 || !fs.existsSync(outputFile)) return { status: "failed", reason: text(result.error?.message || result.stderr).slice(-500) || `ffmpeg exit ${result.status}` };

  const sourceSha256 = crypto.createHash("sha256").update(fs.readFileSync(inputFile)).digest("hex");
  const derivativeSha256 = crypto.createHash("sha256").update(fs.readFileSync(outputFile)).digest("hex");
  const lutSha256 = crypto.createHash("sha256").update(fs.readFileSync(lut)).digest("hex");
  const provenance = {
    schemaVersion: 1, kind: "media-derivative", sourceFile: rel(root, inputFile), derivativeFile: rel(root, outputFile),
    originalSha256: sourceSha256, derivativeSha256, tool: "FFmpeg source normalization + deterministic LUT grade",
    grade: {look: canonical, strength: mix, normalizationStrength: normalize, normalizationSmoothing: smoothing, inputColorSpace: colorPolicy.inputColorSpace, outputColorSpace: colorPolicy.outputColorSpace, lutFile: rel(root, lut), lutSha256},
    retention: {lifetimeClass: "cache", evictAfter: "render"},
  };
  fs.writeFileSync(`${outputFile}.provenance.json`, `${JSON.stringify(provenance, null, 2)}\n`, "utf8");
  return { status: "graded", inputFile: rel(root, inputFile), outputFile: rel(root, outputFile), sourceSha256, derivativeSha256, look: canonical, strength: mix, normalizationStrength: normalize, normalizationSmoothing: smoothing, lutFile: rel(root, lut), lutSha256, provenance };
}
