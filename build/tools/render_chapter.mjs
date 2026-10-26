#!/usr/bin/env node
// ASSEMBLY RENDER WRAPPER — PRODUCTION_MASTER.md §2 step 9. NEVER run bare `hyperframes
// render` for episode chapters: this wrapper renders at delivery quality, VERIFIES the
// output, and auto-updates PIPELINE_STATE.md — so any instance (Claude/Codex/Antigravity)
// can die mid-assembly and the next one resumes from the render checklist, exactly.
// Usage:
//   node build/tools/render_chapter.mjs videos/EP018/chapters/ch0_intro
//   node build/tools/render_chapter.mjs videos/EP018/chapters --all   (skips chapters already
//                                                                      marked DONE in state)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { requireHandoffOrDeclare } from "./lib/handoff_guard.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import {chapterFingerprint,sha256File as sha256} from "./lib/render_fingerprint.mjs";
import { resolveEpisodeMode, sliceBasename } from "./lib/episode_mode.mjs";
import { resolveHyperframesBinaries, withHyperframesSpawnOptions } from "./lib/hyperframes_binaries.mjs";
import {createNetworkIsolatedHyperFramesCli, runHyperFramesCheck, startHyperFramesRenderSession} from "./lib/hyperframes_render_wrapper.mjs";
import {verifyGenericCatalogChapter} from "./lib/generic_catalog_emission.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
verifyGateIntegrity("render_chapter.mjs");

const ROOT = process.cwd();
const P_MODE = process.argv.includes("--p-mode");
const SLICE_BASENAME = P_MODE ? "p" : sliceBasename(resolveEpisodeMode(ROOT).mode);
const here = path.dirname(fileURLToPath(import.meta.url));
const { ffprobePath } = resolveHyperframesBinaries();
const args = process.argv.slice(2);
const target = args.find(a => !a.startsWith("--"));
// Only gate the --all (whole-episode) path — a single-chapter re-render is exactly the
// "one-off diagnostic" exception PRODUCTION_MASTER.md §0 already carves out; the FULL sweep
// is the costly, deterministic step that must go through run_episode.mjs (or declare why not).
if (args.includes("--all")) requireHandoffOrDeclare("render_chapter.mjs --all", args);
const all = args.includes("--all");
if (!target) { console.error("usage: render_chapter.mjs <chapterDir>|<chaptersDir> --all"); process.exit(2); }
// arg validation BEFORE any junctions/state writes (Herzschild lesson: `render:ch -- Ep006
// ch2` treated "Ep006" as the path → ENOENT + junk state entries)
if (args.filter(a => !a.startsWith("--")).length > 1) {
  console.error(`usage error: ONE path argument. Got: ${args.filter(a => !a.startsWith("--")).join(" ")}\n  single chapter: render_chapter.mjs videos/EpXXX/chapters/<chId>\n  whole episode:  render_chapter.mjs videos/EpXXX/chapters --all`);
  process.exit(2);
}
if (P_MODE) {
  try {
    requireHandoffOrDeclare("render_chapter.mjs --all", args);
    if (!target || !args.includes("--all") || !args.includes("--gpu")) throw new Error("P-mode requires a granted chapter directory, --all and --gpu");
    const dir=path.resolve(ROOT,target),index=path.join(dir,"index.html"),timelineFile=path.join(dir,"timeline.json");
    if(!dir.startsWith(ROOT+path.sep)||!fs.existsSync(index)||!fs.existsSync(timelineFile))throw new Error("PChapter composition or deterministic timeline is missing/unsafe");
    const timeline=readJson(timelineFile);if(timeline.schemaVersion!=="PChapterTimelineV1"||!Array.isArray(timeline.items)||timeline.items.some(row=>!Number.isInteger(row.startMs)||!Number.isInteger(row.durationMs)||row.durationMs<0))throw new Error("PChapter timeline is malformed");
    const durationMs=Number(timeline.durationMs),out=path.join(dir,"render.mp4"),profile=loadDeliveryProfile(ROOT),fps=String(profile.profile.video.frameRate),quality=profile.profile.renderQuality||profile.profile.quality?.renderQuality||"delivery";
    if(!Number.isFinite(durationMs)||durationMs<1||!/^\d+(?:\.\d+)?$/.test(fps))throw new Error("PChapter timing or frozen delivery fps is invalid");
    const isolated=createNetworkIsolatedHyperFramesCli(ROOT),check=spawnSync(process.execPath,[isolated.cli,"check",dir],{cwd:ROOT,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:16*1024*1024,env:{...process.env,HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
    if(check.error||check.status!==0)throw new Error(`P-mode pinned HyperFrames check failed: ${check.error?.message||check.stderr||check.status}`);
    const session=await startHyperFramesRenderSession(ROOT,{maxDurationSeconds:durationMs/1000,env:process.env});
    try{await session.render({projectDir:dir,outputPath:out,fps,quality,timeoutMs:Math.max(900000,Math.round(durationMs*5))});}
    finally{await session.close();}
    if(!fs.existsSync(out))throw new Error("P-mode HyperFrames producer exited without a rendered chapter");
    const probe=spawnSync(ffprobePath,["-v","error","-show_streams","-show_format","-of","json",out],{cwd:ROOT,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});
    if(probe.error||probe.status!==0)throw new Error("P-mode HyperFrames render has no valid output probe");
    const parsed=JSON.parse(probe.stdout||"{}"),video=(parsed.streams||[]).find(row=>row.codec_type==="video"),measured=Number(parsed.format?.duration);
    if(!video||!Number.isFinite(measured)||Math.abs(measured-durationMs/1000)>0.5)throw new Error("P-mode rendered duration or video stream differs from the chapter lock");
    const inputFingerprint=chapterFingerprint(ROOT,dir);if(!inputFingerprint)throw new Error("P-mode chapter input fingerprint is missing");
    fs.writeFileSync(path.join(dir,"render_provenance.json"),JSON.stringify({schemaVersion:1,episode:path.basename(path.dirname(path.dirname(dir))).toUpperCase(),chapter:path.basename(dir),outputSha256:sha256(out),bytes:fs.statSync(out).size,inputFingerprint,toolchainHash:isolated.sha256,durationSeconds:measured,quality,fps:Number(fps),deliveryProfile:{id:profile.id,sha256:profile.sha256},gpu:true},null,2)+"\n");
    process.exit(0);
  } catch(error) { console.error(`P-mode render refused: ${error.message}`); process.exit(1); }
}
if (!all && !fs.existsSync(path.join(target, "index.html"))) {
  console.error(`usage error: ${target} has no index.html — pass a CHAPTER dir, or a chapters dir with --all`);
  process.exit(2);
}
if (all && !fs.existsSync(target)) { console.error(`usage error: ${target} not found`); process.exit(2); }

// PIPELINE CONTRACT chokepoint (overhaul 2026-07-12): rendering is the expensive step — refuse
// unless every upstream postcondition (transcribe→snap→stock→gen→slice→audit) verifies. A
// BLOCKED.md pause also refuses. There is no bypass flag by design.
{
  const v = spawnSync(process.execPath, [path.join(here, "state.mjs"), "verify", "audit"],
    { shell: false, encoding: "utf8" });
  if (v.status !== 0) {
    console.error(v.stderr || v.stdout || "");
    console.error("render refused: pipeline contract not satisfied (see failures above).");
    process.exit(2);
  }
}

// BUG FIX (2026-07-20, same root cause and fix as audit_all.mjs's run()): spawnSync(executable,
// args, {shell:false}) throws EINVAL for .cmd/.bat shims on Windows -- Node cannot exec a batch
// file directly without a shell. Every `hyperframes check <chapter>` call here (cmd==="npx", the
// only caller) was spawn-failing instantly with r.status===null and zero stdout, which this
// function's caller then reported as a bare unexplained "HARD STOP: hyperframes check FAILED"
// with no diagnostic output -- confirmed via EP001's RUN_LOG (0.8s, no check output at all,
// despite the SAME chapters passing this exact check cleanly seconds earlier inside AUDIT).
// shell:true is required for the .cmd shim, but shell:true with an args array is itself unsafe/
// unquoted (Node's own DEP0190 warning) -- build a single, manually-quoted command-line string
// instead so a path containing a space (e.g. "TQP hyper") still parses as one argument.
// Quote EVERY argument, not only the ones containing whitespace: cmd.exe also acts on & | ^ ( ) ; ,
// so an unquoted chapter path holding one of those would be parsed as a command separator rather
// than as part of the path. A literal double quote cannot be neutralised inside a cmd string at
// all, so refuse instead of shipping a half-escaped command line.
const quoteShellArg = (s) => {
  const value = String(s);
  if (value.includes('"')) throw new Error(`refusing to shell-quote an argument containing a double quote: ${value}`);
  return `"${value}"`;
};
const sh = (cmd, cmdArgs, opts = {}) => {
  const isNpxShim = cmd === "npx" && process.platform === "win32";
  const executable = cmd === "node" ? process.execPath : isNpxShim ? "npx.cmd" : cmd;
  return isNpxShim
    ? spawnSync([executable, ...cmdArgs].map(quoteShellArg).join(" "), { shell: true, encoding: "utf8", ...opts })
    : spawnSync(executable, cmdArgs, { shell: false, encoding: "utf8", ...opts });
};
const state = (kind, subject, status, note = "") =>
  sh("node", [path.join(here, "state.mjs"), kind, subject, "--status", status,
    ...(note ? ["--note", note] : []), ...(status === "done" ? ["--auto"] : [])], { stdio: "pipe",
    env: { ...process.env, PIPELINE_INTERNAL_CALL: "1" } });

function verifyCatalogChapterIfPresent(chDir) {
  const html = fs.readFileSync(path.join(chDir, "index.html"), "utf8");
  if (!/data-generic-catalog="true"/.test(html)) return false;
  const storyboard = readJson(path.join(ROOT, "build/storyboard/final.json"));
  verifyGenericCatalogChapter({root: ROOT, chapterDir: chDir, episodeRoot: path.resolve(chDir, "../.."), storyboard, html});
  return true;
}

function runHyperFrames(chDir, commandArgs, options = {}) {
  verifyCatalogChapterIfPresent(chDir);
  if (commandArgs[0] === "render") runHyperFramesCheck(ROOT, chDir, {env: options.env || process.env});
  const isolated = createNetworkIsolatedHyperFramesCli(ROOT);
  const spawnOptions = withHyperframesSpawnOptions(options);
  const baseEnv = spawnOptions.env || process.env;
  const env = {
    ...baseEnv,
    HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9",
    NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true",
  };
  return spawnSync(process.execPath, [isolated.cli, ...commandArgs], {...spawnOptions, cwd: ROOT, shell: false, windowsHide: true, encoding: spawnOptions.encoding || "utf8", env});
}

// checklist keys are EPISODE-SCOPED (EpXXX/chId) — chapter names recur across episodes
// (every episode has a ch0_intro); an unscoped DONE from a past episode must never skip
// a new episode's render.
const epOf = (chDir) => path.basename(path.dirname(path.dirname(chDir)));

// CLI contract (0.7.26, verified empirically): the render DIR must itself contain
// index.html (-c does NOT waive that), so each chapter dir is its own render root.
// Shared libraries are exposed INSIDE the chapter dir via idempotent Windows junctions
// (assets/fonts/vendor → project root) — zero duplication, refs like "assets/sfx/x.mp3"
// and "input-video.mp4" both resolve.
// FIX: this used to run only inside renderOne(), AFTER the mandatory `hyperframes check` QA
// gate already ran against the same chapter dir (see the `for (const d of dirs)` check loop
// below) — so a chapter's first-ever check on a fresh checkout could run without the
// assets/fonts/vendor junctions in place. Called for every chapter before the check loop now,
// so the resources check depends on are always present first.
function ensureChapterJunctions(chDir) {
  for (const d of ["assets", "fonts", "vendor"]) {
    const src = path.join(ROOT, d), link = path.join(chDir, d);
    if (!fs.existsSync(src)) continue;
    // existsSync FOLLOWS the link, so a junction left dangling by an earlier failed run reads as
    // absent here and symlinkSync would then throw EEXIST on the link that is really still there.
    // Drop the dangling link first; never touch a real directory.
    if (!fs.existsSync(link)) {
      let stats = null;
      try { stats = fs.lstatSync(link); } catch { stats = null; }
      if (stats?.isSymbolicLink()) fs.unlinkSync(link);
      fs.symlinkSync(src, link, "junction");
    }
  }
}

async function renderOne(chDir, renderSession = null) {
  const chId = path.basename(chDir);
  const key = `${epOf(chDir)}/${chId}`;
  const manifestPath = path.join(path.dirname(chDir), "manifest.json");
  let expected = null;
  try { expected = readJson(manifestPath).find(c => c.id === chId)?.dur ?? null; }
  catch (e) {
    console.error(`HARD STOP: ${manifestPath} is unreadable — render duration cannot be verified (${e.message})`);
    state("render", key, "fail", "chapter manifest unreadable");
    process.exit(1);
  }
  if (!Number.isFinite(expected) || expected <= 0) {
    console.error(`HARD STOP: ${manifestPath} has no valid expected duration for ${chId}`);
    state("render", key, "fail", "chapter manifest missing duration");
    process.exit(1);
  }
  // GATE: verify the slice file exists and is not the full unsliced source (slice missing)
  const inputVid = path.join(chDir, SLICE_BASENAME);
  if (!fs.existsSync(inputVid)) {
    console.error(`HARD STOP: ${chId}/${SLICE_BASENAME} missing — run npm run slice first`);
    state("render", key, "fail", `${SLICE_BASENAME} missing — slice step skipped`);
    process.exit(1);
  }
  if (expected != null) {
    const ivR = sh(ffprobePath, ["-v","error","-show_entries","format=duration","-of","csv=p=0", inputVid], { stdio: "pipe" });
    const ivDur = parseFloat(ivR.stdout || "0");
    if(ivR.status!==0||!Number.isFinite(ivDur)||ivDur<=0){console.error(`HARD STOP: ${chId}/${SLICE_BASENAME} cannot be probed`);state("render",key,"fail",`${SLICE_BASENAME} unprobeable`);process.exit(1);}
    if (Number.isFinite(ivDur) && ivDur > expected + 30) {
      console.error(`HARD STOP: ${chId}/${SLICE_BASENAME} is ${ivDur.toFixed(0)}s but chapter is ${expected.toFixed(0)}s — full unsliced source in place; run npm run slice`);
      state("render", key, "fail", `SLICE MISSING: iv=${ivDur.toFixed(0)}s vs expected=${expected.toFixed(0)}s`);
      process.exit(1);
    }
  }

  state("render", key, "start");
  ensureChapterJunctions(chDir);
  const idx = path.join(chDir, "index.html");
  const profileEntry=loadDeliveryProfile(ROOT);
  const fps=String(profileEntry.profile.video.frameRate);
  const out = path.join(chDir, "render.mp4");
  // Quality selection (EP018 debug log, Issue 4): HyperFrames has a hardcoded 10-min ffmpeg
  // encode timeout; at "high" this machine encodes ~5-7fps, so chapters >130s time out
  // (proven: 3 failures EP018, 4 failures Webber/Herzchild ch2 @315s). "medium" uses the
  // streaming encode (no separate encode phase) and is delivery-grade for YouTube.
  // This is a DELIBERATE machine-constraint rule, not a fallback: >130s → medium is the
  // first choice on this machine. RENDER_QUALITY env still overrides both ways.
  // (PRODUCER_FFMPEG_ENCODE_TIMEOUT_MS is NOT a real env var — but FFMPEG_ENCODE_TIMEOUT_MS
  // without the prefix IS: hyperframes cli.js `envNum("FFMPEG_ENCODE_TIMEOUT_MS", ...)`.
  // Proven Ep005: ch2_physio (499s) rendered at --quality high with it set to 3600000.)
  // Valid CLI tiers are draft|standard|high ("medium" is NOT accepted — the EP018 debug
  // log used the word loosely; the streaming-encode tier is "standard").
  const isLongChapter = (expected ?? 999) > 130;
  const autoQ = isLongChapter ? "standard" : "delivery";
  const validQualities = new Set(["draft", "looks", "delivery", "standard", "high"]);
  const quality = validQualities.has(process.env.RENDER_QUALITY) ? process.env.RENDER_QUALITY : autoQ;
  // Belt-and-braces: scale the encode timeout to 5× expected duration (floor 600s) so even
  // an explicit RENDER_QUALITY=high on a long chapter cannot hit the 10-min default kill.
  const encTimeout = process.env.FFMPEG_ENCODE_TIMEOUT_MS ||
    String(Math.max(900000, Math.round((expected || 600) * 5000)));
  console.log(`\n━━━ render ${chId} (--quality ${quality}, ${fps}fps, encTimeout=${encTimeout}ms) ━━━`);
  // Uses the same sh() helper as the check step above (same EINVAL fix) rather than a second
  // inline spawnSync -- this call would otherwise hit the identical Windows .cmd-shim crash.
  // HyperFrames 0.8.x can checkpoint long captures into independently verified segments.
  // Keep them after success so an interrupted re-render can resume rather than recapturing
  // several minutes of identical chapter frames. Short chapters retain the simpler path.
  const segmentedArgs = isLongChapter ? ["--resume", "--keep-segments"] : [];
  let r;
  let failure = "";
  if (renderSession) {
    try {
      r = await renderSession.render({ projectDir: chDir, outputPath: out, fps, quality, timeoutMs: Number(encTimeout) + 600_000 });
      console.log(`HyperFrames producer render ${chId}: ${r.elapsedSeconds.toFixed(2)}s; perf=${JSON.stringify(r.perf)}`);
    } catch (error) {
      failure = `${error.classification || "render-failed"}: ${error.message}`;
      r = { status: null };
    }
  } else {
    r = runHyperFrames(chDir, ["render", chDir,
      "-o", out, "--format", "mp4", "--quality", quality, "--fps", fps, "--gpu", ...segmentedArgs],
      withHyperframesSpawnOptions({ stdio: "inherit", cwd: ROOT,
        env: { ...process.env, FFMPEG_ENCODE_TIMEOUT_MS: encTimeout,
          ...(isLongChapter ? { HF_SEGMENTED_CAPTURE: "true" } : {}) } }));
  }
  if (r.status !== 0 || !fs.existsSync(out)) {
    state("render", key, "fail", failure || `exit=${r.status} output=${fs.existsSync(out) ? "present" : "MISSING"}`);
    console.error(`✘ ${chId} render FAILED`);
    return false;
  }
  const size = fs.statSync(out).size;
  const dur = parseFloat(sh(ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).stdout || "0");
  const durOk = expected == null || Math.abs(dur - expected) <= 0.5;
  const minSize = Math.max(200_000, (expected || dur || 1) * 30_000); // ~30KB/s floor catches empty/black encodes
  if (size < minSize || !dur || !durOk) {
    state("render", key, "fail", `verify failed: size=${size} dur=${dur.toFixed(2)} expected=${expected}`);
    console.error(`✘ ${chId} verification FAILED (size=${size}, dur=${dur.toFixed(2)}s vs ${expected}s)`);
    return false;
  }
  const provenancePath=path.join(chDir,"render_provenance.json"),inputFingerprint=chapterFingerprint(ROOT,chDir);
  if(!inputFingerprint){state("render",key,"fail","could not fingerprint render inputs");return false;}
  const provenance={schemaVersion:1,episode:epOf(chDir).toUpperCase(),chapter:chId,renderedAt:new Date().toISOString(),inputFingerprint,outputSha256:sha256(out),bytes:size,durationSeconds:dur,quality,fps:Number(fps),deliveryProfile:{id:profileEntry.id,sha256:profileEntry.sha256}};
  const provenanceTemp=`${provenancePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(provenanceTemp,`${JSON.stringify(provenance,null,2)}\n`,{flag:"wx"});
  renameWithRetry(provenanceTemp,provenancePath,{removeSourceOnFailure:true});
  state("render", key, "done", `${(size / 1e6).toFixed(0)}MB ${dur.toFixed(1)}s ${path.basename(out)}`);
  console.log(`✔ ${chId} rendered + verified (${dur.toFixed(1)}s, ${(size / 1e6).toFixed(0)}MB)`);
  return true;
}

let dirs;
if (all) {
  const statePath = path.join(ROOT, "PIPELINE_STATE.md");
  const done = fs.existsSync(statePath)
    ? [...fs.readFileSync(statePath, "utf8").matchAll(/^- \[x\] (\S+) — DONE/gm)].map(m => m[1]) : [];
  const ep = epOf(path.join(target, "x"));
  const allChDirs = fs.readdirSync(target).filter(d => fs.existsSync(path.join(target, d, "index.html")));
  // CONTENT-FRESHNESS CHECK (2026-07-13 fix, EP021 post-mortem, all projects): a DONE
  // checklist entry is NOT proof the render reflects the CURRENT source. Regenerating
  // chapters (npm run gen, e.g. after a data.mjs/gen.mjs fix) does not clear
  // PIPELINE_STATE.md — three consecutive EP021 runs silently reused a stale render.mp4
  // from BEFORE the mojibake/contrast/--glass/--green fixes were baked into index.html,
  // because this filter only checked "does a DONE line exist", never "is it still true".
  // Mirror slice_episode.mjs's content-based resume: compare mtimes, not just a checklist
  // mark. No bypass — this runs unconditionally inside --all, same as the DONE check did.
  const stale = [];
  dirs = allChDirs.filter(d => {
    const key = `${ep}/${d}`;
    if (!done.includes(key)) return true; // never rendered
    const idxPath = path.join(target, d, "index.html");
    const outPath = path.join(target, d, "render.mp4");
    const provenancePath=path.join(target,d,"render_provenance.json");
    if (!fs.existsSync(outPath)||!fs.existsSync(provenancePath)) return true;
    let provenance=null,currentFingerprint=null;
    try{provenance=readJson(provenancePath);currentFingerprint=chapterFingerprint(ROOT,path.join(target,d));}catch{return true;}
    if(!currentFingerprint||provenance.inputFingerprint!==currentFingerprint||provenance.outputSha256!==sha256(outPath)){stale.push(d);return true;}
    return false;
  }).map(d => path.join(target, d));
  if (stale.length) console.log(`STALE RENDER DETECTED (re-rendering despite DONE checklist entry — index.html is newer than render.mp4): ${stale.join(", ")}`);
  if (!dirs.length) { console.log("all chapters already rendered per state and up to date — nothing to do"); process.exit(0); }
  console.log(`resuming assembly: ${dirs.length} chapter(s) need render (${allChDirs.length - dirs.length} up to date)`);
} else dirs = [target];

// CONTRAST HARD GATE (2026-07-12, user-directed, all projects; updated 2026-07-13 for the
// `hyperframes check` merge): for this suite's 55+ audiences a sub-3:1 text card is a real
// readability defect. `check`'s own exit code already counts contrast findings as errors (see
// audit_all.mjs for the verified buildReport() logic), but this wrapper still scans and prints
// an explicit, unmissable message — belt-and-suspenders, no waiver path, unskippable. Format
// matches printContrastSection in hyperframes' own cli.js.
const CONTRAST_RE = /✗\s+(.+?)\s+([\d.]+):1\s+\(need\s+([\d.]+):1,\s*t=([\d.]+)s\)/g;

// MANDATORY QA GATE (2026-07-12, user-directed): was three separate lint/validate/inspect
// calls — all three are now deprecated in favor of the merged `hyperframes check` (one browser
// session, same lint+runtime+layout+motion+contrast coverage). Not optional pre-render hygiene
// an agent runs "when there's time" — load-bearing here. No bypass flag exists on purpose; a
// failing chapter must be fixed, not rendered anyway. Runs per CHAPTER dir (each is its own
// composition root with index.html) — running it against the parent chapters/ folder instead
// errors "No composition found" (no index.html at that level).
for (const d of dirs) {
  const epGuess = epOf(path.join(d, "x"));
  const chId = path.basename(d);
  const label = "check";
  ensureChapterJunctions(d);
  state("step", `hyperframes ${label} ${epGuess}/${chId}`, "start");
  // capture (not inherit) so contrast lines can be scanned; still printed below so the
  // live terminal view is unchanged for the user watching locally.
  const r = runHyperFrames(d, ["check", d], withHyperframesSpawnOptions({ stdio: "pipe" }));
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  let hardFail = r.status !== 0;
  const contrastHits = [...(r.stdout || "").matchAll(CONTRAST_RE)];
  if (contrastHits.length) {
    hardFail = true;
    for (const [, text, got, need, t] of contrastHits)
      console.error(`✘ CONTRAST FAIL [${chId} t=${t}s]: "${text}" ${got}:1 (need ${need}:1) — strengthen the card wash/scrim and re-run check. No waiver (2026-07-12 hard rule, all projects).`);
  }
  if (hardFail) {
    state("step", `hyperframes ${label} ${epGuess}/${chId}`, "fail", `exit=${r.status}`);
    console.error(`\nHARD STOP: hyperframes ${label} FAILED for ${d} — fix and re-run. No render without a clean ${label}. (mandatory QA gate, all projects, 2026-07-12)`);
    process.exit(1);
  }
  state("step", `hyperframes ${label} ${epGuess}/${chId}`, "done");
}

// FAIL-FAST (master §14): a failed chapter is a HARD STOP — fix the root cause before any
// further assembly. No "render the rest and hope"; deviation is a fail, not a detour.
let renderSession = null;
if (all) {
  const durations = dirs.map(d => Number(readJson(path.join(path.dirname(d), "manifest.json")).find(c => c.id === path.basename(d))?.dur) || 600);
  const maxDurationSeconds = Math.max(...durations);
  try {
    renderSession = await startHyperFramesRenderSession(ROOT, { maxDurationSeconds });
    console.log(`HyperFrames producer session ready in ${renderSession.startupSeconds.toFixed(2)}s; chapters render sequentially on its pooled browser.`);
  } catch (error) {
    const first = dirs[0];
    state("render", `${epOf(first)}/${path.basename(first)}`, "fail", `producer-session-startup: ${error.message}`);
    console.error(`HARD STOP: HyperFrames producer session failed to start: ${error.message}`);
    process.exit(1);
  }
}
for (const d of dirs) {
  if (!await renderOne(d, renderSession)) {
    await renderSession?.close();
    console.error("HARD STOP: fix the failed chapter (see PIPELINE_STATE/LESSONS) before continuing assembly.");
    process.exit(1);
  }
}
await renderSession?.close();
process.exit(0);
