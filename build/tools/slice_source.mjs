#!/usr/bin/env node
// SOURCE SLICER — multi-interval reuse of a single source clip (2026-07-13, user-directed).
// Turns an explicit [--in, --out] interval of a downloaded archive/stock source into a
// standalone per-beat clip, with HARD FAILURE CATCHES per the no-silent-fallback doctrine:
// verify the output exists, has nonzero duration, and duration matches (out-in) within ±0.5s
// before accepting it as done. On any failure: exit non-zero with a clear diagnostic — never
// auto-widen the interval or silently fall back to the whole source.
//
// Usage:
//   node build/tools/slice_source.mjs --src assets/archive/arc_arrest_0.mp4 --in 120 --out 165 \
//     --dest assets/archive/arc_arrest_0_clip2.mp4
//
// Strategy: try stream-copy first (-c copy, fast, no re-encode); if ffmpeg exits non-zero or the
// output fails verification (common when in/out don't land on keyframes), fall back to a re-encode
// pass. Both attempts are logged; only a verified re-encode result is ever accepted.
// Writes/updates build/slice_manifest.json: [{src, in, out, dest, actualDuration, mode, at}] —
// audit_all.mjs cross-checks beat.media.clipIn/clipOut against this manifest.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("slice_source.mjs");

const ROOT = process.cwd();
import { autoLogInvocation } from "./lib/invocation_log.mjs";
autoLogInvocation("slice_source.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const src = get("--src");
const inSec = get("--in") != null ? parseFloat(get("--in")) : null;
const outSec = get("--out") != null ? parseFloat(get("--out")) : null;
const dest = get("--dest");

const die = (m) => { console.error("✘ slice_source: " + m); process.exit(1); };

if (!src || inSec == null || outSec == null || !dest)
  die('usage: slice_source.mjs --src <file> --in <sec> --out <sec> --dest <outfile>');
if (!Number.isFinite(inSec) || !Number.isFinite(outSec) || outSec <= inSec)
  die(`--out (${outSec}) must be a number > --in (${inSec})`);

const srcPath = path.isAbsolute(src) ? src : path.join(ROOT, src);
const destPath = path.isAbsolute(dest) ? dest : path.join(ROOT, dest);
if (!fs.existsSync(srcPath)) die(`source not found: ${srcPath}`);
fs.mkdirSync(path.dirname(destPath), { recursive: true });

const probeDuration = (file) => {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const d = parseFloat((r.stdout || "").trim());
  return Number.isFinite(d) ? d : null;
};

const srcDuration = probeDuration(srcPath);
if (srcDuration != null && (inSec < 0 || outSec > srcDuration + 0.5))
  die(`interval [${inSec},${outSec}] outside source duration [0,${srcDuration.toFixed(2)}] for ${src}`);

const wantDur = outSec - inSec;

function attemptSlice(copyMode) {
  // Do NOT unlink destPath up front: ffmpeg is invoked with -y (overwrite) below, so a
  // successful run replaces it atomically-enough; a failed run simply doesn't write, leaving
  // any prior valid output intact instead of destroying it before the new slice is verified.
  const args = copyMode
    ? ["-y", "-ss", String(inSec), "-to", String(outSec), "-i", srcPath, "-c", "copy", destPath]
    : ["-y", "-ss", String(inSec), "-to", String(outSec), "-i", srcPath, "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", destPath];
  const r = spawnSync("ffmpeg", args, { encoding: "utf8" });
  return { ok: r.status === 0, stderr: r.stderr || "", stdout: r.stdout || "" };
}

function verify() {
  if (!fs.existsSync(destPath)) return { ok: false, reason: "output file does not exist" };
  const size = fs.statSync(destPath).size;
  if (size <= 0) return { ok: false, reason: "output file is zero bytes" };
  const dur = probeDuration(destPath);
  if (dur == null) return { ok: false, reason: "ffprobe could not read output duration" };
  if (Math.abs(dur - wantDur) > 0.5) return { ok: false, reason: `duration ${dur.toFixed(2)}s does not match requested ${wantDur.toFixed(2)}s (±0.5s)`, dur };
  return { ok: true, dur };
}

console.log(`slicing ${src} [${inSec}s → ${outSec}s] → ${path.relative(ROOT, destPath)} (stream-copy attempt)`);
let r1 = attemptSlice(true);
let v = r1.ok ? verify() : { ok: false, reason: `ffmpeg exit ${r1.stderr ? "(see stderr)" : ""}` };
let mode = "copy";
if (!v.ok) {
  console.log(`  stream-copy failed/unverified (${v.reason}) — retrying with re-encode`);
  const r2 = attemptSlice(false);
  if (!r2.ok) die(`ffmpeg re-encode failed:\n${r2.stderr}`);
  v = verify();
  mode = "reencode";
  if (!v.ok) die(`re-encoded output failed verification: ${v.reason}\nffmpeg stderr:\n${r2.stderr}`);
}

console.log(`✓ sliced (${mode}): ${path.relative(ROOT, destPath)} — ${v.dur.toFixed(2)}s`);

const manifestPath = path.join(ROOT, "build", "slice_manifest.json");
// A corrupt/truncated manifest (interrupted write) must NOT be silently replaced with a fresh []:
// that would drop every prior slice record audit_all.mjs cross-checks clipIn/clipOut against. Die
// with a diagnostic and let a human decide, same no-silent-fallback doctrine as the slice itself.
let manifest = [];
if (fs.existsSync(manifestPath)) {
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
  catch (error) { die(`${path.relative(ROOT, manifestPath)} is not valid JSON (${error.message}) — repair or remove it before slicing; refusing to overwrite existing slice records`); }
  if (!Array.isArray(manifest)) die(`${path.relative(ROOT, manifestPath)} must be an array of slice records`);
}
manifest.push({
  src: path.relative(ROOT, srcPath).replace(/\\/g, "/"),
  in: inSec, out: outSec,
  dest: path.relative(ROOT, destPath).replace(/\\/g, "/"),
  actualDuration: v.dur, mode, at: new Date().toISOString(),
});
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`  manifest → ${path.relative(ROOT, manifestPath)}`);
