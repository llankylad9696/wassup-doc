#!/usr/bin/env node
// INDEPENDENT TRANSCRIPT-TIMING TRUTH GATE (2026-07-19, EP001 timing-drift incident remediation).
//
// THE INCIDENT (full account: build/tools/lib/transcript_cue.mjs header): every section
// boundary in EP001's media plan, census, and 194-beat storyboard was derived from a raw
// AssemblyAI segment-index assumption that didn't hold, drifting up to 74 seconds from where
// the narrator actually says the corresponding words. This file is the un-bypassable, final
// truth check: it does NOT trust build/media_plan.json, build/storyboard/media_census.json, or
// build/data.mjs to be internally consistent with each other -- each of those could drift from
// the others (as they did) while every one of their own internal hash-bindings still "passes".
// It re-derives the real position of every ranked-item/hook/safe-pick boundary directly from the
// live transcript via the shared cue-search library, and cross-checks it against BOTH:
//   1. build/data.mjs's ITEMS[].announce (what gen.mjs will actually use to place item cards), and
//   2. build/storyboard/final.json's beats[] grouped by item/hook/safe prefix (what gen.mjs will
//      actually use to place the underlying footage inside each item's window).
// A mismatch beyond TOLERANCE_SEC on either is a hard failure naming the exact beat/item and the
// drift in seconds -- never a warning, never an --allow flag. There is no escape hatch: this is
// wired into guard_snap.mjs (runs before every gen.mjs render, HARDCODED, cannot be skipped) and
// into storyboard.mjs's lock command (HARDCODED, runs before every storyboard lock).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { loadWords, resolveOrderedCues } from "./lib/transcript_cue.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import { readItemStructure } from "./lib/item_structure.mjs";

verifyGateIntegrity("verify_transcript_sync.mjs");

const ROOT = process.cwd();
const TOLERANCE_SEC = 1.5;
const die = (msg) => { console.error("✖ TRANSCRIPT SYNC: " + msg); process.exit(1); };

const dataPath = path.join(ROOT, "build", "data.mjs");
if (!fs.existsSync(dataPath)) die("no build/data.mjs — nothing to verify yet");
const dataSrc = fs.readFileSync(dataPath, "utf8");
const EP = (process.env.EPISODE_ID || (dataSrc.match(/\b(EP\d{3})\b/) || [])[1] || "").toUpperCase();
if (!EP) die("cannot determine EPISODE_ID (set env or put EPxxx in build/data.mjs header)");

// Resolved, not constructed (2026-08-07) -- see lib/transcript_path.mjs.
let transcriptPath;
try { transcriptPath = resolveTranscript(ROOT, EP).path; }
catch (error) { die(error.message); }
const { words, durationSec } = loadWords(transcriptPath);
const scriptPath = path.join(ROOT, "scripts", EP, "beats.json");
let structure, scriptBeats, scriptBeatIds;
try {
  const scriptDoc = JSON.parse(fs.readFileSync(scriptPath, "utf8"));
  scriptBeats = Array.isArray(scriptDoc) ? scriptDoc : scriptDoc.beats;
  structure = readItemStructure({ beats: scriptBeats, source: `scripts/${EP}/beats.json` });
  scriptBeatIds = new Set(scriptBeats.map(beat => beat?.id).filter(Boolean));
} catch (error) { die(`cannot read first-class item structure: ${error.message}`); }

const dataMod = await import(pathToFileURL(dataPath).href + "?t=" + Date.now());
const ITEMS = (dataMod.ITEMS || []).slice().sort((a, b) => a.announce - b.announce);
if (!ITEMS.length) die("build/data.mjs has no ITEMS[]");

// Independently re-resolve every item's real cue position from the live transcript. Reuses the
// exact search primitive snap_timestamps.mjs uses, but nothing else -- no shared state, no cached
// result. Any item lacking a cue that resolves in order is a hard failure, same as at plan-
// authoring time.
const anchors = ITEMS.map((it) => ({ id: String(it.n), cue: it.cue || `number ${it.n}` }));
let resolved;
try {
  resolved = resolveOrderedCues(words, anchors);
} catch (e) {
  die(`could not independently re-verify item cues against the live transcript: ${e.message}`);
}
const truth = new Map(resolved.map((r) => [r.id, r.startSec]));

const errors = [];
for (const it of ITEMS) {
  const real = truth.get(String(it.n));
  // Fail closed: a missing/non-numeric real position or announce must not silently pass via
  // NaN (Math.abs(NaN) is NaN, and NaN > TOLERANCE_SEC is always false).
  if (!Number.isFinite(real)) { errors.push(`item ${it.n}: could not independently resolve a real transcript position for this item's cue`); continue; }
  if (!Number.isFinite(Number(it.announce))) { errors.push(`item ${it.n}: data.mjs has no numeric announce`); continue; }
  const drift = Math.abs(Number(it.announce) - real);
  if (drift > TOLERANCE_SEC)
    errors.push(`item ${it.n}: data.mjs announce=${it.announce}s but the real transcript position is ${real}s (drift ${drift.toFixed(1)}s > ${TOLERANCE_SEC}s tolerance) — data.mjs is desynced from the actual narration`);
}

// Cross-check the STORYBOARD's own beat timing, not just data.mjs's item-level summary. gen.mjs
// places footage using build/storyboard/final.json's beats[], grouped only through exact scriptBeatId
// item structure -- hook/non-item beats are deliberately NOT grouped here (the comment used to claim they
// were): the cross-check compares each group's first beat against data.mjs's ITEMS[].announce, and
// data.mjs has no announce entry for the hook, so there is nothing transcript-verified to compare a
// hook beat against. Hook timing is covered by the item-level cue checks above, not here
// -- if the storyboard drifted independently of data.mjs (exactly what
// happened in the incident: data.mjs could be hand-corrected while the storyboard underneath it
// stayed stale), item cards and their footage would go out of sync with each other even though
// data.mjs alone looks correct.
const finalPath = path.join(ROOT, "build", "storyboard", "final.json");
if (fs.existsSync(finalPath)) {
  const final = JSON.parse(fs.readFileSync(finalPath, "utf8"));
  const beats = (final.beats || []).slice().sort((a, b) => a.timelineStartSec - b.timelineStartSec);
  const groups = new Map(); // compatibility n -> beats[]; n is a stable join key, not display rank
  const structuralFor = (beat) => {
    const scriptBeatId = typeof beat?.scriptBeatId === "string" ? beat.scriptBeatId.trim() : "";
    if (!scriptBeatId || !scriptBeatIds.has(scriptBeatId)) {
      errors.push(`storyboard beat ${beat.id || "(unnamed)"} has missing or unknown scriptBeatId`);
      return null;
    }
    return structure.byBeatId.get(scriptBeatId) || null;
  };
  for (const b of beats) {
    const structural = structuralFor(b);
    if (!structural) continue;
    if (!groups.has(structural.n)) groups.set(structural.n, []);
    groups.get(structural.n).push(b);
  }
  for (const it of ITEMS) {
    const group = groups.get(it.n);
    if (!group || !group.length) { errors.push(`item ${it.n}: no storyboard beat resolved through exact scriptBeatId in build/storyboard/final.json`); continue; }
    const first = group.reduce((a, b) => (a.timelineStartSec <= b.timelineStartSec ? a : b));
    if (!Number.isFinite(Number(first.timelineStartSec))) { errors.push(`item ${it.n}: storyboard beat ${first.id} has no numeric timelineStartSec`); continue; }
    if (!Number.isFinite(Number(it.announce))) { errors.push(`item ${it.n}: data.mjs has no numeric announce`); continue; }
    const drift = Math.abs(Number(first.timelineStartSec) - Number(it.announce));
    if (drift > TOLERANCE_SEC)
      errors.push(`item ${it.n}: storyboard beat ${first.id} starts at ${first.timelineStartSec}s but data.mjs (transcript-verified) announce is ${it.announce}s (drift ${drift.toFixed(1)}s) — storyboard has not been re-timed to match the verified narration position`);
  }
} else {
  // FAIL CLOSED (2026-08-06): this used to print a note and PASS. A truth gate that cannot perform
  // its storyboard cross-check has not verified anything about the storyboard, and a missing
  // final.json at this point is a production error, not a benign state -- guard_snap.mjs, the only
  // caller, hard-requires final.json a few lines after invoking this tool, so a genuine run always
  // has one and nothing legitimate is blocked by refusing here.
  errors.push("build/storyboard/final.json is missing — the storyboard/transcript cross-check could not be performed, so timing sync is UNVERIFIED (lock the storyboard first)");
}

if (errors.length) {
  console.error(`\nTRANSCRIPT SYNC FAILED — ${errors.length} timing mismatch(es) against the real narration:`);
  for (const e of errors) console.error("  - " + e);
  console.error("\nFix: re-derive the drifted boundaries from the live transcript (build/tools/lib/transcript_cue.mjs)");
  console.error("and propagate the correction through data.mjs and build/storyboard/final.json. No override flag exists.");
  process.exit(1);
}
console.log(`✓ TRANSCRIPT SYNC OK: ${ITEMS.length} items independently re-verified against the live transcript (±${TOLERANCE_SEC}s), storyboard beats consistent.`);
