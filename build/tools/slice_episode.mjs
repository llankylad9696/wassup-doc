#!/usr/bin/env node
// Slice TH.mp4 into per-chapter input-video.mp4 files.
// Usage: node build/tools/slice_episode.mjs [EPISODE_ID]
// Windows-compatible alternative to slice_video.sh (bash cannot find node in WSL context)
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHAPTERS } from "../data.mjs";
import { requireHandoffOrDeclare } from "./lib/handoff_guard.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import { resolveEpisodeMode, sliceBasename } from "./lib/episode_mode.mjs";
import { readJson, renameWithRetry } from "./lib/files.mjs";
verifyGateIntegrity("slice_episode.mjs");
const handoff=requireHandoffOrDeclare("slice_episode.mjs", process.argv.slice(2));

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// No hardcoded episode fallback (same desync vector as gen.mjs's old "EP020" default) —
// resolve from arg/env/data.mjs header or refuse.
import { readFileSync } from "node:fs";
// data.mjs is the source of CHAPTERS below, so the episode it was authored for is not just a
// fallback id -- it has to MATCH whatever episode we were asked to slice, or one episode's source
// gets cut against another episode's chapter windows. Take every EP### the file mentions: more than one is
// ambiguous (the old "first regex match wins" also happily picked a stale id out of a leftover
// comment), and ambiguity fails closed rather than guessing which one owns CHAPTERS.
const DATA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data.mjs");
const DATA_EPISODES = [...new Set([...readFileSync(DATA_FILE, "utf8").matchAll(/\bEP\d{3}\b/g)].map(m => m[0].toUpperCase()))];
if (DATA_EPISODES.length > 1) { console.error(`ERROR: build/data.mjs names more than one episode (${DATA_EPISODES.join(", ")}) — cannot tell which episode CHAPTERS belongs to`); process.exit(1); }
const DATA_EPISODE = DATA_EPISODES[0] || "";
const EPISODE_ID = process.argv[2] || process.env.EPISODE_ID || DATA_EPISODE;
if (!EPISODE_ID) { console.error("ERROR: cannot resolve EPISODE_ID (arg/env/data.mjs header)"); process.exit(1); }
if (DATA_EPISODE && DATA_EPISODE !== EPISODE_ID.toUpperCase()) { console.error(`ERROR: build/data.mjs (the source of CHAPTERS) is authored for ${DATA_EPISODE}, but this run slices ${EPISODE_ID.toUpperCase()} — regenerate build/data.mjs for this episode`); process.exit(1); }
if(!/^EP\d{3}$/i.test(EPISODE_ID)||handoff.episode!==EPISODE_ID.toUpperCase()){console.error(`ERROR: slice episode ${EPISODE_ID} does not match token-bound run ${handoff.episode}`);process.exit(1);}
const { mode, sourcePath: TH } = resolveEpisodeMode(ROOT);
if (mode === "missing") { console.error(`ERROR: no episode source found (assets/TH.mp4 or assets/TH_Converted.mp3)`); process.exit(1); }
const sliceFile = sliceBasename(mode);
const CHAPTERS_DIR = path.join(ROOT, "videos", EPISODE_ID, "chapters");
const SLICE_MANIFEST=path.join(ROOT,"build",`chapter_slice_manifest_${EPISODE_ID.toUpperCase()}.json`);
const sha256=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Guard: refuse to run if the source is suspiciously small (corrupted/empty) — the video
// floor doesn't apply to an audio-only VO source, which is legitimately much smaller.
const thStat = fs.statSync(TH);
const MIN_SOURCE_BYTES = mode === "vo-only" ? 1_000_000 : 10_000_000;
if (thStat.size < MIN_SOURCE_BYTES) {
  console.error(`ERROR: ${TH} is only ${thStat.size} bytes — file is corrupted or missing. Restore from original recording.`);
  process.exit(1);
}

if (!fs.existsSync(CHAPTERS_DIR)) { console.error(`ERROR: ${CHAPTERS_DIR} not found — run npm run gen first`); process.exit(1); }

console.log(`=== Slicing ${TH} (${(thStat.size/1024/1024).toFixed(0)} MB, ${mode}) into chapters for ${EPISODE_ID} ===`);
const sourceSha256=sha256(TH);
let prior={};try{prior=readJson(SLICE_MANIFEST);}catch{}
const records=[];

for (const c of CHAPTERS) {
  const dir = path.join(CHAPTERS_DIR, c.id);
  if (!fs.existsSync(dir)) { console.error(`HARD STOP: locked chapter directory is missing: ${dir}`); process.exit(1); }
  const dur = (c.end - c.start).toFixed(4);
  const out = path.join(dir, sliceFile);

  // Safety: output must never equal input
  if (path.resolve(out) === path.resolve(TH)) {
    console.error(`HARD STOP: output path equals input path — aborting`); process.exit(1);
  }

  // RESUME: skip a slice whose real duration already matches the chapter window (±0.3s) —
  // same content-based check as pipeline.contract.mjs; a killed run resumes where it died.
  if (!process.argv.includes("--force") && fs.existsSync(out)) {
    try {
      const d = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], { encoding: "utf8" }));
      const old=(prior.entries||[]).find(entry=>entry.id===c.id);
      const outputSha256=sha256(out);
      if (Math.abs(d - (c.end - c.start)) <= 0.3&&prior.sourceSha256===sourceSha256&&old?.start===c.start&&old?.end===c.end&&old?.outputSha256===outputSha256) {
        console.log(`OK (content-verified resume) ${c.id}: source, bounds, output hash, and ${d.toFixed(1)}s duration match`);
        records.push({...old,durationSeconds:d,outputSha256});continue;
      }
    } catch {}
  }
  console.log(`Slicing ${c.id}: ss=${c.start} dur=${dur} → ${out}`);
  try {
    // -ss before -i = fast seek to keyframe (safe with re-encode; avoids decode-from-0 on late chapters)
    const args = mode === "vo-only"
      ? ["-y", "-ss", String(c.start), "-i", TH, "-t", dur,
         "-vn", "-c:a", "libmp3lame", "-b:a", "128k",
         "-avoid_negative_ts", "make_zero", out]
      : ["-y", "-ss", String(c.start), "-i", TH, "-t", dur,
         "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-g", "48", "-keyint_min", "24",
         "-c:a", "aac", "-b:a", "128k",
         "-avoid_negative_ts", "make_zero", out];
    execFileSync("ffmpeg", args, { stdio: "inherit" });
  } catch (e) {
    console.error(`ffmpeg failed for ${c.id} (exit ${e.status}) — aborting`);
    process.exit(1);
  }

  // Empty-output floor. A flat 100KB was a video-sized number: a vo-only slice is 128kbps mp3
  // (~16KB/s, see the encoder args above), so any chapter under ~6s failed as "empty" despite
  // being a correct slice. Derive the vo-only floor from the chapter's own length instead —
  // stricter than 100KB for every normal-length chapter, and still correct for a short one.
  const stat = fs.statSync(out);
  const minOutputBytes = mode === "vo-only" ? Math.max(2_000, Math.round((c.end - c.start) * 16_000 * 0.5)) : 100_000;
  if (stat.size < minOutputBytes) {
    console.error(`ERROR: ${out} is only ${stat.size} bytes (expected at least ${minOutputBytes}) — empty or truncated output. Check ${TH} and chapter timings.`);
    process.exit(1);
  }
  console.log(`  → done (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
  const actualDuration=parseFloat(execFileSync("ffprobe",["-v","error","-show_entries","format=duration","-of","csv=p=0",out],{encoding:"utf8",shell:false}));
  if(!Number.isFinite(actualDuration)||Math.abs(actualDuration-(c.end-c.start))>.3){console.error(`ERROR: ${c.id} slice duration ${actualDuration} does not match locked window ${c.end-c.start}`);process.exit(1);}
  records.push({id:c.id,start:c.start,end:c.end,durationSeconds:actualDuration,file:path.relative(ROOT,out).replaceAll("\\","/"),outputSha256:sha256(out)});
}

if(records.length!==CHAPTERS.length){console.error(`ERROR: slice evidence covers ${records.length}/${CHAPTERS.length} chapters`);process.exit(1);}
const sliceDoc={schemaVersion:1,episode:EPISODE_ID.toUpperCase(),createdAt:new Date().toISOString(),runId:handoff.runId,source:path.relative(ROOT,TH).replaceAll("\\","/"),sourceSha256,mode,entries:records};
const sliceTemp=`${SLICE_MANIFEST}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(sliceTemp,`${JSON.stringify(sliceDoc,null,2)}\n`,{flag:"wx"});renameWithRetry(sliceTemp,SLICE_MANIFEST,{removeSourceOnFailure:true});
console.log(`=== All slices done for ${EPISODE_ID} ===`);
// AUTO-LOG (2026-07-12): step logs itself — see transcribe_aai.mjs for doctrine note. Slice was
// the exact class of step LESSONS.md's EP020 post-mortem found silently skipped mid-resume.
try {
  const { execFileSync: run } = await import("node:child_process");
  run("node", [path.join(ROOT, "build", "tools", "state.mjs"), "step", `slice ${EPISODE_ID}`, "--status", "done", "--auto"], { stdio: "inherit", env: { ...process.env, PIPELINE_INTERNAL_CALL: "1" } });
} catch (error) { console.error(`slice state logging failed: ${error.message}`); process.exit(1); }
