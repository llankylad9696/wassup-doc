#!/usr/bin/env node
// NORMALIZE BACKDROPS (2026-08-06). Transcodes the durable backdrop library to 1080p H.264.
//
// WHY. The library arrived as a mix of H.264 and 4K ProRes .mov: 2.25GB across 14 files, one of
// them 751MB for twelve seconds. A backdrop is composited behind an inset card, tinted, and
// vignetted -- it is never seen at native resolution or full contrast. Carrying 4K ProRes for that
// costs decode time on every frame of every beat that uses one, for detail the viewer cannot see.
//
// Deterministic and idempotent: a file already at or below the target height and in H.264 is left
// alone, so re-running this is free. Writes to a temp file and renames only after ffmpeg exits
// clean and the result probes as valid -- never transcodes in place, because a half-written
// backdrop is an asset the render would happily composite.
//
// Usage: node build/tools/normalize_backdrops.mjs [--dry-run]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.argv.includes("--dry-run");
const LIB = path.join(ROOT, "production", "BACKDROP_LIBRARY.json");
const TARGET_HEIGHT = 1080;
const CRF = "20";

const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

function probe(file) {
  const r = spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height", "-of", "json", file], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const j = JSON.parse(r.stdout || "{}");
  const v = (j.streams || []).find((s) => s.codec_type === "video");
  return v ? { width: +v.width, height: +v.height, codec: v.codec_name, duration: +(j.format?.duration || 0) } : null;
}

const lib = JSON.parse(fs.readFileSync(LIB, "utf8"));
let saved = 0, converted = 0, skipped = 0;

for (const [name, spec] of Object.entries(lib.backdrops)) {
  if (spec.kind !== "asset-video") continue;
  const abs = path.join(ROOT, spec.file);
  if (!fs.existsSync(abs)) { console.error(`  MISSING ${name}: ${spec.file}`); process.exitCode = 1; continue; }

  const before = probe(abs);
  if (!before) { console.error(`  UNPROBEABLE ${name}`); process.exitCode = 1; continue; }
  const bytesBefore = fs.statSync(abs).size;

  if (before.height <= TARGET_HEIGHT && before.codec === "h264") {
    console.log(`  skip     ${name.padEnd(26)} already ${before.width}x${before.height} h264`);
    skipped++; continue;
  }
  if (DRY) { console.log(`  would   ${name.padEnd(26)} ${before.width}x${before.height} ${before.codec} (${(bytesBefore / 1048576).toFixed(1)}MB)`); continue; }

  // Always emit .mp4: a ProRes .mov re-encoded to H.264 should not keep an extension that implies
  // the old codec, and every consumer reads the path from this file anyway.
  const outRel = spec.file.replace(/\.(mov|mp4)$/i, ".mp4");
  const tmp = path.join(ROOT, `${outRel}.tmp.mp4`);
  const run = spawnSync(ffmpeg, [
    "-v", "error", "-y", "-i", abs,
    "-vf", `scale=-2:${TARGET_HEIGHT}:flags=lanczos`,
    "-c:v", "libx264", "-crf", CRF, "-preset", "slow", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-an", tmp,
  ], { encoding: "utf8", timeout: 900000 });

  if (run.status !== 0 || !fs.existsSync(tmp)) {
    console.error(`  FAILED   ${name}: ${String(run.stderr || run.error?.message || "").slice(-300)}`);
    fs.rmSync(tmp, { force: true });
    process.exitCode = 1;
    continue;
  }
  const after = probe(tmp);
  // Duration must survive: a truncated backdrop still probes fine and would silently loop short.
  if (!after || Math.abs(after.duration - before.duration) > 0.5) {
    console.error(`  REJECTED ${name}: duration drifted ${before.duration.toFixed(2)}s -> ${after?.duration?.toFixed(2)}s`);
    fs.rmSync(tmp, { force: true });
    process.exitCode = 1;
    continue;
  }

  const outAbs = path.join(ROOT, outRel);
  fs.rmSync(abs, { force: true });
  if (outAbs !== abs) fs.rmSync(outAbs, { force: true });
  fs.renameSync(tmp, outAbs);

  const buf = fs.readFileSync(outAbs);
  spec.file = outRel;
  spec.sha256 = createHash("sha256").update(buf).digest("hex").slice(0, 32);
  spec.bytes = buf.length;
  saved += bytesBefore - buf.length;
  converted++;
  console.log(`  ok       ${name.padEnd(26)} ${before.width}x${before.height} ${before.codec} ${(bytesBefore / 1048576).toFixed(1)}MB -> ${after.width}x${after.height} h264 ${(buf.length / 1048576).toFixed(1)}MB`);
}

if (!DRY && converted) {
  fs.writeFileSync(LIB, `${JSON.stringify(lib, null, 2)}\n`);
  console.log(`\n${converted} converted, ${skipped} already normal, ${(saved / 1073741824).toFixed(2)}GB reclaimed. BACKDROP_LIBRARY.json rewritten with new paths and checksums.`);
}
