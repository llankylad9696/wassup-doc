#!/usr/bin/env node
// LAMBDA RENDER WRAPPER — PRODUCTION_MASTER §2.9 / AWS_GUIDE.md.
// Cloud-renders a chapter on AWS Lambda, then LANDS THE MP4 LOCALLY and EMPTIES S3:
//   1. npx hyperframes lambda render <chapterDir> --wait  (chunked render on AWS)
//   2. aws s3 cp <output> <chapterDir>/render.mp4         (download to the chapter dir)
//   3. ffprobe-verify duration vs the composition manifest (±0.5s, like render:ch)
//   4. aws s3 rm <output> (+ the uploaded project site)   (no lingering storage cost)
//   5. state-log render done/fail
// Usage: npm run lambda:render -- videos/EpXXX/chapters/<ch>   (no flags: fixed policy, see below)
//
// ⚠ ARCHITECTURAL LIMITATION (2026-07-09, confirmed after full debug):
// Hyperframes Lambda plan step extracts ALL video frames as PNGs to /tmp before rendering.
// A 3-min 1080p talking-head chapter = ~4-5 GB of frames per plan attempt.
// Step Functions retries on plan failure → 2 retries = ~9 GB → exceeds Lambda's 10 GB /tmp.
// This is unfixable by tuning — it is how the plan step works by design.
// → LOCAL RENDER (`npm run render:ch`) IS THE PRIMARY RENDER PATH FOR ALL CHAPTERS.
// → Lambda is reserved for graphics-only compositions (<30s, no embedded video).
// See AWS_GUIDE.md §3 and SUITE_LESSONS.md for full diagnosis.
import fs from "node:fs";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {chapterFingerprint,sha256File} from "./lib/render_fingerprint.mjs";
import {assertInside} from "./lib/files.mjs";
verifyGateIntegrity("lambda_render.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const chapterDir = argv.find(a => !a.startsWith("--"));
if (!chapterDir || !fs.existsSync(path.join(chapterDir, "index.html"))) {
  console.error("usage: lambda_render.mjs <chapterDir-with-index.html> (fixed policy; no retention or quality overrides)");
  process.exit(2);
}
if(argv.some(a=>a.startsWith("--"))){console.error("HARD FAIL: Lambda render accepts no override flags and never retains S3 output");process.exit(2);}
const envTxt = fs.existsSync(path.join(ROOT, ".env")) ? fs.readFileSync(path.join(ROOT, ".env"), "utf8") : "";
const envGet = (k) => process.env[k] || (envTxt.match(new RegExp(`^${k}=(.+)$`, "m")) || [])[1]?.trim() || "";
const PROFILE = envGet("AWS_PROFILE") || "lambda";
const REGION = envGet("AWS_REGION") || "eu-north-1";
const env = { ...process.env, AWS_PROFILE: PROFILE, AWS_REGION: REGION };

// aws CLI may not be on the session PATH (fresh installs) — fall back to the MSI location
const AWS_BIN = spawnSync("aws", ["--version"], { shell: false, stdio: "ignore" }).status === 0
  ? "aws" : "C:\\Program Files\\Amazon\\AWSCLIV2\\aws.exe";
const sh = (cmd, args, opts = {}) => {
  const executable = cmd === "aws" ? AWS_BIN : cmd === "node" ? process.execPath : cmd === "npx" && process.platform === "win32" ? "npx.cmd" : cmd;
  return spawnSync(executable, args, { shell: false, encoding: "utf8", env, ...opts });
};
const stateLog = (args) => sh("node",
  [path.join(path.dirname(fileURLToPath(import.meta.url)), "state.mjs"), ...args], { stdio: "pipe" });

const chId = path.basename(chapterDir);
console.log(`→ lambda render ${chId} (profile=${PROFILE} region=${REGION}; quality defaults high)`);
const stateStart=stateLog(["render", `${chId} (lambda)`, "--status", "start"]);if(stateStart.status!==0){console.error("HARD FAIL: could not record Lambda render start");process.exit(1);}

// Windows junctions (assets/fonts/vendor → project root) do NOT survive the tar upload —
// the Lambda plan step fails ENOENT on project/assets. Stage a junction-DEREFERENCED copy
// (robocopy follows junction content by default) and upload that instead. Prior renders of
// the same tree hit the content-addressed site cache, so re-uploads are skipped.
let renderDir = chapterDir;
let stageDir = null;
process.on("exit",()=>{if(stageDir)try{fs.rmSync(stageDir,{recursive:true,force:true});}catch{}});
{
  const os = await import("node:os");
  stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-lambda-stage-"));
  console.log(`→ staging referenced-assets-only copy → ${stageDir}`);
  // chapter-local FILES (index.html, input-video.mp4, …) — junction DIRS are skipped
  for (const f of fs.readdirSync(chapterDir)) {
    const p = path.join(chapterDir, f);
    if (f === "render.mp4" || !fs.statSync(p).isFile()) continue;
    fs.copyFileSync(p, path.join(stageDir, f));
  }
  // only the assets/fonts/vendor paths the chapter HTML actually references — resolved
  // through the project root (the junction targets); keeps the upload ~10x smaller than
  // shipping the whole library, which times out residential connections.
  const chHtml = fs.readFileSync(path.join(chapterDir, "index.html"), "utf8");
  const refs = new Set();
  for (const rm of chHtml.matchAll(/(?:src|href)="((?:\.\.\/)*(?:assets|fonts|vendor)\/[^"?#]+)"|url\('?((?:\.\.\/)*(?:assets|fonts)\/[^')?#]+)'?\)/g))
    refs.add((rm[1] || rm[2]).replace(/^(\.\.\/)+/, ""));
  let staged = 0, missing = 0, bytes = 0;
  for (const rel of refs) {
    // Reject any reference whose resolved path escapes ROOT/chapterDir (source) or stageDir
    // (destination) — the leading-"../" strip above only handles a prefix of dot-dot segments,
    // not one embedded mid-path (e.g. "assets/../../secret"), which path.join would otherwise
    // normalize straight through the project root.
    const src = [ROOT, chapterDir].find(b => {
      const p = path.join(b, rel);
      try { assertInside(b, p); } catch { return false; }
      return fs.existsSync(p) && fs.statSync(p).isFile();
    });
    const srcPath = src ? path.join(src, rel) : undefined;
    if (!srcPath) { missing++; console.error(`  ! referenced but not found on disk (or escapes project root): ${rel}`); continue; }
    const dst = path.join(stageDir, rel);
    try { assertInside(stageDir, dst); } catch { missing++; console.error(`  ! referenced asset escapes staging dir: ${rel}`); continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    staged++; bytes += fs.statSync(src).size;
  }
  console.log(`  staged ${staged} referenced assets (${(bytes / 1024 / 1024).toFixed(1)} MiB)${missing ? `, ${missing} MISSING` : ""}`);
  if (missing) { console.error("✘ missing referenced assets — fix before cloud render"); process.exit(1); }

  // Lambda's Sparticuz Chromium has no H.264 decode (no proprietary codecs) — video elements
  // with .mp4 files hang forever during frame capture. Convert any staged .mp4 chapter video
  // to WebM/VP8+Vorbis (royalty-free, fully software-decodable by Chrome everywhere) and patch
  // the index.html reference. The local ffmpeg does the conversion; Lambda gets a .webm.
  const stagedHtmlPath = path.join(stageDir, "index.html");
  let htmlContent = fs.readFileSync(stagedHtmlPath, "utf8");
  // Walk the WHOLE staging tree, not just its top level: a chapter-local input-video.mp4 lands at
  // the top, but any mp4 pulled in through an assets/... reference is staged into a subdirectory,
  // and an unconverted one there still hangs Lambda's Chromium exactly the same way.
  const stagedMp4s = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return stagedMp4s(full);
    return entry.isFile() && /\.mp4$/i.test(entry.name) ? [full] : [];
  });
  for (const srcMp4 of stagedMp4s(stageDir)) {
    const f = path.basename(srcMp4);
    const webmName = f.replace(/\.mp4$/i, ".webm");
    const dstWebm = path.join(path.dirname(srcMp4), webmName);
    console.log(`→ converting ${path.relative(stageDir, srcMp4)} → ${webmName} (VP8/Vorbis for Lambda Chrome H.264 workaround)…`);
    const conv = sh("ffmpeg", ["-y", "-i", srcMp4,
      "-c:v", "libvpx", "-crf", "12", "-b:v", "0", "-deadline", "realtime",
      "-c:a", "libvorbis", "-q:a", "4", dstWebm], { stdio: "inherit" });
    if (conv.status !== 0) { console.error(`✘ WebM conversion failed for ${f}`); process.exit(1); }
    fs.unlinkSync(srcMp4);
    // patch HTML: replace all references to the .mp4 filename with .webm (escape every regex
    // metacharacter -- the old `f.replace(".", "\\.")` only escaped the FIRST dot in the name)
    htmlContent = htmlContent.replace(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"), webmName);
    console.log(`  ✔ converted (${(fs.statSync(dstWebm).size / 1024 / 1024).toFixed(1)} MiB)`);
  }
  fs.writeFileSync(stagedHtmlPath, htmlContent);
  renderDir = stageDir;
}

// 1. cloud render (stream progress through; capture for the s3 URI)
// suite defaults: 1080p, quality high (channel policy 2026-07-09). These are FIXED, not defaults to
// override — the argv guard above rejects every flag, so any change is a deliberate policy edit.
const defaults = ["--quality","high","--width","1920","--height","1080"];
// lambda supports fps 24/30/60 only (25 rejected). Compositions are time-based, so 30fps
// output keeps timing/AV sync exact — but NEVER mix lambda (30fps) and local (25fps)
// chapters in one episode's concat (-c copy can't mix fps): render episodes uniformly.
defaults.push("--fps", "30","--stack-name", "hyperframes-suite");
// free-tier accounts have a Lambda account-concurrency limit of 10: the default fan-out of 16
// 429s to death (TooManyRequestsException). 4 leaves headroom for the coordinator/stitcher.
// Raise via AWS Service Quotas ("Lambda concurrent executions" → 1000) then pass a higher value.
defaults.push("--max-parallel-chunks", "4");
// chunk-size 60: keep each chunk short enough to complete under Lambda's 900s hard timeout.
// At 3008MB + cold start, smaller chunks are safer than the hyperframes default (whole-chapter).
defaults.push("--chunk-size", "60");
const r = sh("npx", ["hyperframes", "lambda", "render", renderDir,
  ...defaults, "--wait"], { stdio: ["inherit", "pipe", "inherit"] });
process.stdout.write(r.stdout || "");
if (stageDir) try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
const s3Uri = ((r.stdout || "").match(/s3:\/\/\S+\.(?:mp4|mov|webm)/g) || []).pop();
const cleanupS3=()=>{if(!s3Uri)return true;const result=sh("aws",["s3","rm",s3Uri,"--profile",PROFILE,"--region",REGION],{stdio:"inherit"});return result.status===0;};
if (r.status !== 0 || !s3Uri) {
  stateLog(["render", `${chId} (lambda)`, "--status", "fail", "--note", "lambda render failed or no output URI"]);
  console.error("✘ lambda render failed — falling back is a DECISION, not automatic (§14): fix or use npm run render:ch");
  process.exit(1);
}

// 2. download to the chapter dir (same filename convention as local render:ch)
const dest = path.join(chapterDir, "render.mp4");
console.log(`→ downloading ${s3Uri} → ${dest}`);
const dl = sh("aws", ["s3", "cp", s3Uri, dest, "--profile", PROFILE, "--region", REGION], { stdio: "inherit" });
if (dl.status !== 0 || !fs.existsSync(dest)) {
  stateLog(["render", `${chId} (lambda)`, "--status", "fail", "--note", `download failed from ${s3Uri}`]);
  if(!cleanupS3())console.error("HARD FAIL: S3 cleanup also failed");
  process.exit(1);
}

// 3. verify duration vs the composition (±0.5s) — identical guarantee to render:ch
let expected = null;
const html = fs.readFileSync(path.join(chapterDir, "index.html"), "utf8");
const m = html.match(/data-duration="([\d.]+)"[^>]*data-track-index="[01]"/) ||
          html.match(/data-composition-duration="([\d.]+)"/);
if (m) expected = parseFloat(m[1]);
const got = parseFloat(execFileSync("ffprobe",
  ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", dest],
  { shell: false, encoding: "utf8" }));
if (!Number.isFinite(got) || expected === null || Math.abs(got - expected) > 0.5) {
  stateLog(["render", `${chId} (lambda)`, "--status", "fail", "--note", `duration ${got}s vs expected ${expected}s`]);
  if(!cleanupS3())console.error("HARD FAIL: S3 cleanup also failed");
  console.error(`✘ VERIFY FAIL: rendered ${got}s vs expected ${expected}s — output kept for inspection, S3 NOT cleaned`);
  process.exit(1);
}
const size = (fs.statSync(dest).size / 1024 / 1024).toFixed(1);
console.log(`✔ verified: ${got.toFixed(2)}s${expected ? ` (expected ${expected.toFixed(2)}s)` : ""}, ${size} MiB → ${dest}`);

// 4. empty S3 (renders land locally; bucket carries no standing storage cost)
{
  if(!cleanupS3()){console.error("HARD FAIL: rendered output was downloaded but S3 cleanup failed");process.exit(1);}
  // No --keep-s3 (or any other flag) exists: the argv check above hard-fails on every "--" flag,
  // so retention is not an option to advertise here.
  console.log("✔ S3 output object removed");
}

const episode=(chapterDir.match(/[\\/](EP\d{3})[\\/]/i)||[])[1]?.toUpperCase();const inputFingerprint=chapterFingerprint(ROOT,chapterDir);if(!episode||!inputFingerprint){console.error("HARD FAIL: cannot bind Lambda render to episode inputs");process.exit(1);}
const provenance={schemaVersion:1,episode,chapter:chId,renderedAt:new Date().toISOString(),inputFingerprint,outputSha256:sha256File(dest),bytes:fs.statSync(dest).size,durationSeconds:got,quality:"high",fps:30,renderer:"hyperframes-lambda"};
const provenanceFile=path.join(chapterDir,"render_provenance.json"),provenanceTemp=`${provenanceFile}.${process.pid}.tmp`;fs.writeFileSync(provenanceTemp,`${JSON.stringify(provenance,null,2)}\n`,{flag:"wx"});fs.renameSync(provenanceTemp,provenanceFile);

// 5. record + surface cost
const stateDone=stateLog(["render", `${chId} (lambda)`, "--status", "done", "--auto"]);if(stateDone.status!==0){console.error("HARD FAIL: could not record verified Lambda render completion");process.exit(1);}
console.log("Check accrued cost: npx hyperframes lambda progress <renderId>  → record in PIPELINE_STATE (AWS_GUIDE.md)");
