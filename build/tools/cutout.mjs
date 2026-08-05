#!/usr/bin/env node
// Meticulous cutout pipeline — PRODUCTION_MASTER.md §6.
// Usage: npm run cutout -- <file.png|dir> [--outdir assets/cutouts] [--keep-name]
// 1. Detects flat images (no real alpha) → npx hyperframes remove-background
// 2. Alpha QA with sharp: subject mass, interior holes, chroma-spill halo, bg islands
// 3. Contact sheet (checker/dark/light) next to every output for a 2-second eyeball verify
// 4. Exit non-zero on any FAIL — a failed cutout must be regenerated, never composited.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("cutout.mjs");

const args = process.argv.slice(2);
const ROOT = process.cwd();
const inside = input => { const resolved = path.resolve(ROOT, input); if (resolved === ROOT || !resolved.startsWith(`${ROOT}${path.sep}`)) throw new Error(`cutout path escapes project: ${input}`); return resolved; };
const inputs = [];
let outdir = null, keepName = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--outdir") {
    // DeepSeek sweep fix (2026-08-05): a missing value (flag last, or followed by another flag)
    // silently consumed the next flag as the dir name, writing output to a bogus "--keep-name"
    // directory with no error.
    outdir = args[++i];
    if (!outdir || outdir.startsWith("--")) { console.error("--outdir requires a directory path argument"); process.exit(2); }
  }
  else if (args[i] === "--keep-name") keepName = true;
  else inputs.push(args[i]);
}
if (!inputs.length) { console.error("usage: cutout.mjs <file|dir>... [--outdir d] [--keep-name]"); process.exit(2); }

const files = [];
for (const inp of inputs) {
  const safeInput = inside(inp);
  // A typo'd or stale path threw a raw ENOENT stack trace instead of the exit-2 usage error
  // every other bad-input path here produces.
  let st;
  try { st = fs.statSync(safeInput); }
  catch { console.error(`input not found: ${inp}`); process.exit(2); }
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(safeInput))
      if (/\.(png|webp|jpg|jpeg)$/i.test(f) && !/\.(cutout|contact)\.png$/i.test(f))
        files.push(path.join(safeInput, f));
  } else files.push(safeInput);
}
// DeepSeek sweep fix (2026-08-05): with no matching files, `files[0]` used below in the report
// path is undefined and path.dirname(undefined) throws an opaque "path must be a string" error
// instead of a clear message.
if (!files.length) { console.error("no matching image files (.png/.webp/.jpg/.jpeg) found in the given input(s)"); process.exit(2); }

const slug = (p) => path.basename(p).replace(/\.[^.]+$/, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

async function alphaStats(file, maxDim = 420) {
  const img = sharp(file).ensureAlpha();
  const meta = await img.metadata();
  const scale = Math.min(1, maxDim / Math.max(meta.width, meta.height));
  const w = Math.max(1, Math.round(meta.width * scale));
  const h = Math.max(1, Math.round(meta.height * scale));
  const buf = await img.resize(w, h, { kernel: "nearest" }).raw().toBuffer();
  const N = w * h;
  let transparent = 0, semi = 0, opaque = 0, greenSpill = 0, magentaSpill = 0;
  const alphaAt = (x, y) => buf[(y * w + x) * 4 + 3];
  for (let i = 0; i < N; i++) {
    const r = buf[i * 4], g = buf[i * 4 + 1], b = buf[i * 4 + 2], a = buf[i * 4 + 3];
    if (a < 25) transparent++;
    else if (a < 230) {
      semi++;
      if (g > r + 40 && g > b + 40) greenSpill++;
      if (r > g + 40 && b > g + 40) magentaSpill++;
    } else opaque++;
  }
  // BFS from border over transparent pixels → unreached transparent = enclosed (holes/gaps)
  const seen = new Uint8Array(N);
  const q = [];
  for (let x = 0; x < w; x++) for (const y of [0, h - 1])
    if (alphaAt(x, y) < 25 && !seen[y * w + x]) { seen[y * w + x] = 1; q.push(y * w + x); }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1])
    if (alphaAt(x, y) < 25 && !seen[y * w + x]) { seen[y * w + x] = 1; q.push(y * w + x); }
  while (q.length) {
    const p = q.pop(); const px = p % w, py = (p / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = px + dx, ny = py + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const np = ny * w + nx;
      if (!seen[np] && buf[np * 4 + 3] < 25) { seen[np] = 1; q.push(np); }
    }
  }
  let enclosed = 0;
  for (let i = 0; i < N; i++) if (buf[i * 4 + 3] < 25 && !seen[i]) enclosed++;
  return {
    width: meta.width, height: meta.height, hasAlpha: !!meta.hasAlpha,
    pctOpaque: opaque / N, pctTransparent: transparent / N, pctSemi: semi / N,
    pctEnclosedOfSubject: opaque ? enclosed / opaque : 0,
    pctGreenSpillOfSemi: semi ? greenSpill / semi : 0,
    pctMagentaSpillOfSemi: semi ? magentaSpill / semi : 0,
  };
}

async function contactSheet(cutout, dest) {
  const PANEL = 480;
  const img = await sharp(cutout).resize(PANEL - 40, PANEL - 40, { fit: "inside" }).png().toBuffer();
  const checkerSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PANEL}" height="${PANEL}">
      <defs><pattern id="c" width="32" height="32" patternUnits="userSpaceOnUse">
        <rect width="32" height="32" fill="#cfcfcf"/><rect width="16" height="16" fill="#9a9a9a"/>
        <rect x="16" y="16" width="16" height="16" fill="#9a9a9a"/></pattern></defs>
      <rect width="100%" height="100%" fill="url(#c)"/></svg>`);
  const panel = async (bg) => sharp(bg).composite([{ input: img, gravity: "centre" }]).png().toBuffer();
  const solid = (hex) => sharp({ create: { width: PANEL, height: PANEL, channels: 4, background: hex } }).png();
  const p1 = await panel(await sharp(checkerSvg).png().toBuffer());
  const p2 = await panel(await solid("#1E1E1E").toBuffer());
  const p3 = await panel(await solid("#F5F5F0").toBuffer());
  await sharp({ create: { width: PANEL * 3, height: PANEL, channels: 4, background: "#000" } })
    .composite([{ input: p1, left: 0, top: 0 }, { input: p2, left: PANEL, top: 0 }, { input: p3, left: PANEL * 2, top: 0 }])
    .png().toFile(dest);
}

const report = [];
let anyFail = false;
for (const file of files) {
  const name = keepName ? path.basename(file).replace(/\.[^.]+$/, "") : slug(file);
  const dir = outdir ? inside(outdir) : path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${name}.png`);
  const entry = { input: file, output: out, status: "PASS", notes: [] };
  try {
    let src = await alphaStats(file);
    let needsRemoval = !src.hasAlpha || src.pctTransparent < 0.005; // flat OR fake alpha (0.5% = tightly-framed but real key)
    if (needsRemoval) {
      // When --keep-name is used with no --outdir on a source that's already .png, `out` resolves
      // to the exact same path as `file` -- writing the tool's output directly to that path would
      // have hyperframes read and overwrite the same file in one step, risking the source image if
      // the process reads lazily or fails partway through. Write to a distinct temp path and
      // atomically rename over the original only after a successful run (same pattern already used
      // by chroma_key.mjs for its in-place overwrite).
      const samePath = path.resolve(file) === path.resolve(out);
      const writeTarget = samePath ? `${out}.${process.pid}.tmp.png` : out;
      execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["hyperframes", "remove-background", file, "-o", writeTarget, "--device", "cpu"],
        { stdio: "pipe", timeout: 300000, shell: false });
      if (samePath) fs.renameSync(writeTarget, out);
      entry.notes.push("remove-background applied");
    } else if (path.resolve(file) !== path.resolve(out)) {
      fs.copyFileSync(file, out);
      entry.notes.push("already had real alpha — copied");
    }
    const qa = await alphaStats(out);
    entry.qa = qa;
    if (qa.pctOpaque < 0.03) { entry.status = "FAIL"; entry.notes.push(`subject nearly gone (${(qa.pctOpaque * 100).toFixed(1)}% opaque) — matte ate the subject`); }
    if (qa.pctEnclosedOfSubject > 0.03) { entry.status = "FAIL"; entry.notes.push(`large enclosed transparent regions (${(qa.pctEnclosedOfSubject * 100).toFixed(1)}% of subject) — likely eaten label/interior (white-on-white class)`); }
    else if (qa.pctEnclosedOfSubject > 0.002) entry.notes.push(`small enclosed gaps (${(qa.pctEnclosedOfSubject * 100).toFixed(2)}%) — verify on contact sheet (may be legit handle/gap)`);
    // chroma spill is a HARD FAIL, not a warn — Ep005 shipped green fringes onto the
    // light-cream canvas where they are maximally visible. Threshold lowered 0.25 → 0.15.
    if (qa.pctGreenSpillOfSemi > 0.15) { entry.status = "FAIL"; entry.notes.push(`green fringe on edges (${(qa.pctGreenSpillOfSemi * 100).toFixed(0)}% of semi px) — chroma spill; despill and re-matte`); }
    if (qa.pctMagentaSpillOfSemi > 0.15) { entry.status = "FAIL"; entry.notes.push(`magenta fringe on edges (${(qa.pctMagentaSpillOfSemi * 100).toFixed(0)}% of semi px) — chroma spill; despill and re-matte`); }
    if (qa.pctTransparent < 0.05) { entry.status = "FAIL"; entry.notes.push("almost no background removed — removal failed"); }
    const sheet = path.join(dir, `${name}.contact.png`);
    await contactSheet(out, sheet);
    entry.contactSheet = sheet;
  } catch (e) {
    entry.status = "FAIL"; entry.notes.push(`error: ${e.message}`);
  }
  if (entry.status === "FAIL") anyFail = true;
  report.push(entry);
  console.log(`${entry.status}  ${path.basename(file)} -> ${path.basename(out)}  ${entry.notes.join(" | ")}`);
}
const dest = path.join(outdir || path.dirname(files[0]), "cutout_report.json");
fs.writeFileSync(dest, JSON.stringify(report, null, 2));
console.log(`\nreport: ${dest}  (${report.filter(r => r.status === "PASS").length}/${report.length} pass)`);
if (anyFail) { console.error("FAILURES present — regenerate or re-matte before compositing."); process.exit(1); }
