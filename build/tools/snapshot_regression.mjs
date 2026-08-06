#!/usr/bin/env node
// Golden-frame visual regression (2026-07-22, vidrush-report idea, right-sized: no staged
// rollout/canary infra, just a fixed set of known beats captured via the already-available
// `hyperframes snapshot` capability and pixel-diffed via sharp -- the same mean-abs-diff (MAD)
// technique audit_all.mjs's NEAR-DUPE gate already uses). Catches unexpected visual drift from
// a gen.mjs render-logic edit before a full render/the user's review, mechanically, instead of
// needing a manual competitor-spec audit to surface it (as happened earlier this session).
//
// Usage:
//   node build/tools/snapshot_regression.mjs          # compare current render against baseline
//   node build/tools/snapshot_regression.mjs --accept # capture current render AS the new baseline
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("snapshot_regression.mjs");

const ROOT = process.cwd();
const ACCEPT = process.argv.includes("--accept");
// Episode-neutral: resolve the declared episode rather than hardcoding one (the EP001 literal that
// was here is exactly what test_execution_blueprint.mjs's reusability scan exists to catch).
const EPISODE = episodeFrom(ROOT, process.argv.find(a => /^EP\d{3}$/i.test(a)) || process.env.EPISODE_ID || "");
if (!EPISODE) { console.error("snapshot_regression: no declared episode — run `npm run mode -- <mode> --episode EPxxx` first, or pass EPxxx"); process.exit(2); }
const CHAPTERS_DIR = path.join(ROOT, "videos", EPISODE, "chapters");
// Baselines are PER EPISODE (2026-08-06). The directory used to be episode-independent while the
// file name is just the chapter name, so two episodes with a chapter called "ch1_items_10_9" wrote
// to the same baseline PNG: the second episode either silently overwrote the first's golden frame
// or, worse, was diffed against it and reported drift (or clean) against completely unrelated
// footage. The whole point is comparing an episode to ITS own accepted render.
const BASELINE_DIR = path.join(ROOT, "build", "analytics", "snapshot_baseline", EPISODE);
const MAD_THRESHOLD = 6; // matches audit_all.mjs's NEAR-DUPE threshold: below this, visually the same frame

// Same audited fix as render_chapter.mjs's sh(): spawnSync(exe,args,{shell:false}) throws EINVAL
// for the npx.cmd shim on Windows, so shell:true is genuinely required here -- but shell:true with
// an args array is itself unsafe/unquoted, so build one manually-quoted command-line string
// instead (guards a space in "TQP hyper" from splitting into two shell args). Fixed CLI flags only.
const quoteShellArg = (s) => (/\s/.test(String(s)) ? `"${s}"` : String(s));
const npxSnapshot = (cmdArgs, opts = {}) => {
  const isNpxShim = process.platform === "win32";
  const executable = isNpxShim ? "npx.cmd" : "npx";
  return isNpxShim
    ? spawnSync([executable, ...cmdArgs].map(quoteShellArg).join(" "), { shell: true, encoding: "utf8", ...opts })
    : spawnSync(executable, cmdArgs, { shell: false, encoding: "utf8", ...opts });
};

// Small, stable sample -- a drift trip-wire, not exhaustive coverage. Derived from whatever body
// chapters this episode actually has (adaptive per the standing no-hardcoding rule): skip the intro
// and outro, then sample up to 3 evenly-spread body chapters at a fixed offset. Deterministic for a
// given chapter set, so baselines stay comparable run to run.
const SAMPLE_AT_SEC = 8;
const MAX_TARGETS = 3;
function resolveTargets() {
  if (!fs.existsSync(CHAPTERS_DIR)) return [];
  const body = fs.readdirSync(CHAPTERS_DIR, {withFileTypes: true})
    .filter(e => e.isDirectory() && fs.existsSync(path.join(CHAPTERS_DIR, e.name, "index.html")))
    .map(e => e.name).sort()
    .filter(name => !/_(intro|outro)$/i.test(name));
  if (!body.length) return [];
  const count = Math.min(MAX_TARGETS, body.length);
  const indices = new Set();
  for (let i = 0; i < count; i++) indices.add(count === 1 ? 0 : Math.round(i * (body.length - 1) / (count - 1)));
  const picked = [...indices].sort((a, b) => a - b).map(i => body[i]);
  return picked.map(chapter => ({label: chapter, chapter, atSec: SAMPLE_AT_SEC}));
}
const TARGETS = resolveTargets();

function captureFrame(target) {
  const chapterDir = path.join(CHAPTERS_DIR, target.chapter);
  if (!fs.existsSync(path.join(chapterDir, "index.html"))) {
    return {label: target.label, error: `chapter not rendered: ${target.chapter}/index.html missing`};
  }
  const snapshotsDir = path.join(chapterDir, "snapshots");
  fs.rmSync(snapshotsDir, {recursive: true, force: true});
  const result = npxSnapshot(["hyperframes", "snapshot", "--at", String(target.atSec)], {cwd: chapterDir, timeout: 120000});
  if (result.status !== 0) return {label: target.label, error: `snapshot capture failed: ${(result.stderr || result.stdout || "").slice(-500)}`};
  const frames = fs.existsSync(snapshotsDir) ? fs.readdirSync(snapshotsDir).filter(f => /^frame-00-at-/.test(f)) : [];
  if (!frames.length) return {label: target.label, error: "no frame-00 snapshot produced"};
  const framePath = path.join(snapshotsDir, frames[0]);
  const bytes = fs.readFileSync(framePath);
  fs.rmSync(snapshotsDir, {recursive: true, force: true});
  return {label: target.label, bytes};
}

async function madBetween(bufferA, bufferB) {
  const [a, b] = await Promise.all([
    sharp(bufferA).resize(320, 180, {fit: "fill"}).greyscale().raw().toBuffer(),
    sharp(bufferB).resize(320, 180, {fit: "fill"}).greyscale().raw().toBuffer(),
  ]);
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

async function main() {
  fs.mkdirSync(BASELINE_DIR, {recursive: true});
  const results = [];
  for (const target of TARGETS) {
    const captured = captureFrame(target);
    if (captured.error) { results.push({label: target.label, status: "error", detail: captured.error}); continue; }
    const baselineFile = path.join(BASELINE_DIR, `${target.label}.png`);
    if (ACCEPT || !fs.existsSync(baselineFile)) {
      fs.writeFileSync(baselineFile, captured.bytes);
      results.push({label: target.label, status: ACCEPT ? "accepted" : "baseline-created"});
      continue;
    }
    const mad = await madBetween(captured.bytes, fs.readFileSync(baselineFile));
    results.push({label: target.label, status: mad >= MAD_THRESHOLD ? "DRIFT" : "clean", mad: Math.round(mad * 10) / 10});
  }
  for (const r of results) {
    const line = r.status === "DRIFT" ? `✘ DRIFT   ${r.label}  MAD=${r.mad} (>= ${MAD_THRESHOLD})`
      : r.status === "error" ? `!  SKIP    ${r.label}  ${r.detail}`
      : r.status === "clean" ? `✔ clean   ${r.label}  MAD=${r.mad}`
      : `✔ ${r.status.padEnd(8)} ${r.label}`;
    console.log(line);
  }
  const drifted = results.filter(r => r.status === "DRIFT");
  const errored = results.filter(r => r.status === "error");
  const checkedCount = results.length - errored.length;
  if (drifted.length) { console.error(`\nSNAPSHOT REGRESSION FAIL: ${drifted.length} beat(s) drifted unexpectedly.`); process.exitCode = 1; }
  else if (!results.length || checkedCount === 0) { console.error(`\nSNAPSHOT REGRESSION FAIL: 0/${results.length} beat(s) could be captured — regression could not be verified (fail-closed).`); process.exitCode = 1; }
  // ANY uncaptured target is a failure, not just all of them (2026-08-06). With 1 error and 2 clean
  // targets this printed "2 beat(s) checked, no unexpected drift" and exited 0 -- a pass claim
  // covering a beat that was never actually compared. Fail closed per target, not per run.
  else if (errored.length) { console.error(`\nSNAPSHOT REGRESSION FAIL: ${errored.length} of ${results.length} beat(s) could not be captured (${errored.map(r => r.label).join(", ")}) — those beats are unverified, so this run cannot claim "no drift".`); process.exitCode = 1; }
  else console.log(`\nSNAPSHOT REGRESSION: ${checkedCount} beat(s) checked, no unexpected drift.`);
}

main();
