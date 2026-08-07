// TIMING PROVENANCE GUARD (no-skip doctrine, overhaul 2026-07-12).
// Imported as the FIRST import of gen.mjs — ESM executes it before data.mjs loads.
// gen CANNOT run on estimated timings any more:
//   1. Determines EPISODE_ID (env, else data.mjs header) and exports it via process.env.
//   2. If the episode transcript exists and data.mjs is unsnapped (inline [EST] tags present
//      OR no valid snap_report), AUTO-RUNS snap_timestamps.mjs once.
//   3. Verifies build/snap_report.json: transcriptHash matches the live transcript AND every
//      reported item announce matches data.mjs exactly. Any mismatch → hard abort (exit 2).
// EP020 shipped desynced because snap was skippable; EP021 shipped desynced because the audit
// only checked the transcript file existed. This guard makes the failure structurally impossible.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
verifyGateIntegrity("guard_snap.mjs");

const ROOT = process.cwd();
const dataPath = path.join(ROOT, "build", "data.mjs");
const die = (msg) => { console.error("\n✖ TIMING GUARD: " + msg + "\n  gen.mjs will not run on unverified timings. Fix and re-run."); process.exit(2); };

if (fs.existsSync(path.join(ROOT, "build", "BLOCKED.md")))
  die("build/BLOCKED.md exists — pipeline paused pending user approval (no-silent-fallback doctrine)");

// Every other missing prerequisite in this file dies with a named remedy; data.mjs alone threw a
// raw ENOENT stack out of readFileSync (2026-08-07), which reads as a crash in the guard rather
// than the guard reporting a missing input -- the same unhelpful-failure class as the corrupt
// snap_report case documented at reportValid() below. An absent data.mjs is the expected state
// after an episode reset, so this is the first thing an operator resuming a cleared episode hits.
if (!fs.existsSync(dataPath))
  die(`no build/data.mjs — there is no timeline to verify.\n` +
      `  After an episode reset this is expected: data.mjs is authored FROM the locked storyboard.\n` +
      `  Run the upstream chain first (transcript -> media plan -> storyboard lock ->\n` +
      `  node build/tools/compile_storyboard.mjs), then author build/data.mjs from the compiled\n` +
      `  skeleton. See PRODUCTION_MASTER.md §2 for the full sequence.`);
let dataSrc = fs.readFileSync(dataPath, "utf8");
const EP = (process.env.EPISODE_ID || (dataSrc.match(/\b(EP\d{3})\b/) || [])[1] || "").toUpperCase();
if (!EP) die("cannot determine EPISODE_ID (set env or put EPxxx in build/data.mjs header)");
process.env.EPISODE_ID = EP;

// Resolved, not constructed (2026-08-07) -- see lib/transcript_path.mjs. The resolver's own throw
// already names the episode, every path tried, and the remedy command, so the die() wrapper only
// has to preserve this tool's exit convention.
let transcriptPath;
try { transcriptPath = resolveTranscript(ROOT, EP).path; }
catch (error) { die(`${error.message}\n(master §2: transcript precedes gen, always)`); }

const reportPath = path.join(ROOT, "build", "snap_report.json");
const liveHash = () => crypto.createHash("sha256").update(fs.readFileSync(transcriptPath)).digest("hex").slice(0, 16);

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function reportValid() {
  if (!fs.existsSync(reportPath)) return "no build/snap_report.json";
  let rep;
  try { rep = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch { return "snap_report.json unreadable"; }
  // A file containing literal `null` (or a bare array/string) parses fine but is not a report:
  // without this, `rep.episode` threw a raw TypeError stack instead of this guard's own diagnostic,
  // so a corrupt-but-parseable state failed unhelpfully rather than telling the operator to re-snap.
  if (!rep || typeof rep !== "object" || Array.isArray(rep)) return "snap_report.json is not a report object";
  if (rep.episode !== EP) return `snap_report is for ${rep.episode}, current episode is ${EP}`;
  if (rep.transcriptHash !== liveHash()) return "transcript changed since snap ran (hash mismatch)";
  // Every reported announce must appear verbatim in data.mjs on its item's line
  for (const it of rep.items || []) {
    // item lines may carry flags between n: and announce: (e.g. `n: 10, fullStat: true, announce: …`)
    const re = new RegExp(`\\bn:\\s*${it.n}\\b[^\\n]*?\\bannounce:\\s*${escapeRegExp(it.announce)}(?:\\b|$)`);
    if (!re.test(dataSrc)) return `item ${it.n}: data.mjs announce differs from snap_report (${it.announce}) — data.mjs hand-edited after snap?`;
  }
  if (!(rep.items || []).length) return "snap_report has zero items";
  return null;
}

let why = reportValid();
const hasEstTags = /\/\/[^\n]*\[EST\]/.test(dataSrc.split("\n").filter(l => /\b(announce|start|end|t|src|dur)\s*:/.test(l)).join("\n"));
if (why || hasEstTags) {
  console.error(`TIMING GUARD: snap required (${why || "[EST] tags present"}) — auto-running snap_timestamps.mjs ${EP}`);
  try {
    execFileSync(process.execPath, [path.join(ROOT, "build", "tools", "snap_timestamps.mjs"), EP], { stdio: "inherit", cwd: ROOT });
  } catch { die("snap_timestamps.mjs failed — see output above (bad cues? missing transcript?)"); }
  dataSrc = fs.readFileSync(dataPath, "utf8");
  why = reportValid();
  if (why) die("snap ran but verification still fails: " + why);
  const stillEst = /\/\/[^\n]*\[EST\]/.test(dataSrc.split("\n").filter(l => /\b(announce|start|end|t|src|dur)\s*:/.test(l)).join("\n"));
  if (stillEst) die("snap_timestamps.mjs ran but [EST] tags remain in build/data.mjs — snap did not fully resolve estimated timings");
}
// INDEPENDENT TRANSCRIPT-TIMING TRUTH GATE (2026-07-19, EP001 timing-drift incident remediation
// -- see verify_transcript_sync.mjs header for the full incident). The snap_report check above
// only proves data.mjs matches ITS OWN LAST snap run; it does not independently re-derive
// anything, and it does not check that build/storyboard/final.json's beat timing still agrees
// with data.mjs's item timing (exactly how the incident produced two internally-"valid" but
// mutually-desynced artifacts). Run the independent re-verification unconditionally, every time,
// with no bypass flag.
{
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, [path.join(ROOT, "build", "tools", "verify_transcript_sync.mjs")], { stdio: "inherit", cwd: ROOT, env: process.env });
  if (r.status !== 0) die("independent transcript-timing verification failed — see verify_transcript_sync.mjs output above");
}
// STORYBOARD LOCK (staged storyboard engine) — UNCONDITIONAL as of 2026-07-13 (user-directed,
// all projects). This used to skip entirely if build/storyboard/final.json didn't exist ("legacy
// episodes without a storyboard dir skip this") — meaning an agent could hand-write data.mjs
// straight through, bypassing the ENTIRE staged storyboard system, including PASS 0 (niche
// confirmation + specific-footage research, PRODUCTION_MASTER §2 step 1). Every episode this
// whole session was produced exactly that way. No exemption now: gen cannot run without a
// locked, PASS-0-validated storyboard, full stop — the same "optional if it exists" pattern
// already root-caused and closed everywhere else in this pipeline (SUITE_LESSONS.md 2026-07-13).
{
  const finalPath = path.join(ROOT, "build", "storyboard", "final.json");
  if (!fs.existsSync(finalPath))
    die(`no build/storyboard/final.json — gen refuses to run without a locked storyboard.\n  Run the staged storyboard flow first: draft.json (PASS 0 niche confirmation + specific-\n  footage research, then PASS A full beat draft) -> node build/tools/storyboard.mjs review ->\n  review.json (critic pass) -> final.json -> node build/tools/storyboard.mjs lock.\n  See PRODUCTION_MASTER.md §2 step 1 for the full four-pass sequence.`);
  const r = (await import("node:child_process")).spawnSync(process.execPath,
    [path.join(ROOT, "build", "tools", "storyboard.mjs"), "verify"], { stdio: "inherit", cwd: ROOT });
  if (r.status !== 0) die("storyboard lock verification failed — run: node build/tools/storyboard.mjs lock");
  // STORYBOARD-COMPILER DRIFT CHECK (2026-07-13 architecture upgrade): data.mjs's mechanical
  // facts (files, clip bounds, beat order) must match build/storyboard_compiled.json, which is
  // stamped with the locked final.json hash. Hand-transcription drift can no longer reach gen.
  if (fs.existsSync(path.join(ROOT, "build", "storyboard_compiled.json"))) {
    const c = (await import("node:child_process")).spawnSync(process.execPath,
      [path.join(ROOT, "build", "tools", "compile_storyboard.mjs"), "--verify"], { stdio: "inherit", cwd: ROOT });
    if (c.status !== 0) die("data.mjs drifted from the locked storyboard — see compile_storyboard --verify output");
  } else {
    die("no build/storyboard_compiled.json — run: node build/tools/compile_storyboard.mjs (author data.mjs FROM the compiled skeleton, then --verify runs automatically here)");
  }
}
// PRODUCTION MODE (2026-07-13 dual-agent workflow, defense-in-depth): the mode file is the
// FIRST user-facing stop; pipeline.contract step "mode" is the primary gate, this duplicates
// it on gen's import path so no alternate invocation bypasses it (suite doctrine: triplicate
// the check, no single chokepoint).
{
  const mp = path.join(ROOT, "build", "production_mode.json");
  if (!fs.existsSync(mp))
    die(`no build/production_mode.json — ask the user which production mode (claude-only | codex-only | claude+codex), then: npm run mode -- <mode> --episode ${EP}`);
  try {
    const m = JSON.parse(fs.readFileSync(mp, "utf8"));
    if (m.episode?.toUpperCase() !== EP) die(`production_mode.json is for "${m.episode}", current episode is ${EP} — re-declare: npm run mode -- <mode> --episode ${EP}`);
  } catch (e) { if (e?.message?.startsWith("✖")) throw e; die("production_mode.json unreadable"); }
}
console.error(`TIMING GUARD OK: ${EP} — ${JSON.parse(fs.readFileSync(reportPath, "utf8")).items.length} items cue-verified against transcript ${liveHash()}`);
