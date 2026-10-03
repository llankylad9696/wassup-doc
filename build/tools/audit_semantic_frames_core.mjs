#!/usr/bin/env node
// SEMANTIC FRAME QA (2026-07-14, Codex-incident remediation, Fix 5 — architecture doc step 3,
// now MANDATORY). Every pre-existing gate checks a proxy (file exists, contrast ratio, class
// name); none asks "does the frame the viewer sees MATCH the beat's stated intent?" — which is
// exactly how 251 metadata plates shipped through a 10/10 gate pass. This tool has two halves:
//   HARD-CODE HALF (this file): extracts one real rendered frame at each beat window's midpoint
//     (ffmpeg, from the chapter render.mp4) into build/semantic_qa/<EP>/ and writes
//     review_sheet.json mapping frame → beat intent (viewer_takeaway / must_show / avoid /
//     visual_intent from final.json). `--verify` then refuses unless build/semantic_qa_pass.json
//     exists, covers ALL beats, contains zero FAILs, and every verdict carries a substantive note.
//   AGENT-JUDGMENT HALF (not this file): the verifying agent LOOKS at each frame, judges it
//     against the recorded intent, and writes semantic_qa_pass.json entries
//     {beat, frame, verdict: "PASS"|"FAIL", note}. The judgment cannot be automated honestly on
//     this hardware — but coverage can be enforced: NO COVERAGE, NO CONCAT (visualqa stamp and
//     pipeline.contract's visualqa step both require --verify to pass).
// Usage:
//   node build/tools/audit_semantic_frames.mjs <EPxxx>            # extract frames + sheet
//   node build/tools/audit_semantic_frames.mjs <EPxxx> --verify   # enforce coverage/verdicts
import fs from "node:fs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("audit_semantic_frames.mjs");
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { loadWords, tokenize } from "./lib/transcript_cue.mjs";
import { readEpisodeItemStructure } from "./lib/item_structure.mjs";
import { readJson } from "./lib/files.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const EP = (argv.find(a => /^EP\d{3}$/i.test(a)) || process.env.EPISODE_ID || "").toUpperCase();
if (!EP) { console.error("usage: audit_semantic_frames.mjs <EPxxx> [--verify]"); process.exit(2); }
const QA_DIR = path.join(ROOT, "build", "semantic_qa", EP);
const SHEET = path.join(QA_DIR, "review_sheet.json");
const PASS = path.join(ROOT, "build", "semantic_qa_pass.json");

const GENERIC_FILLER = new Set(["ok", "okay", "good", "fine", "x", "-", "n/a", "na", "yes", "no",
  "looks good", "correct", "valid", "done", "fits", "works", "matches", "matches intent", "pass"]);
const hasSubstance = (s, minLen = 25) => typeof s === "string" && s.trim().length >= minLen && !GENERIC_FILLER.has(s.trim().toLowerCase());
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function frameIndexAt(mp4, offsetSeconds) {
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate,start_time", "-of", "json", mp4], {encoding: "utf8", shell: false}));
  const stream = probe.streams?.[0] || {};
  const rate = String(stream.avg_frame_rate || stream.r_frame_rate || "").split("/");
  const fps = rate.length === 2 ? Number(rate[0]) / Number(rate[1]) : Number(rate[0]);
  const start = Number.isFinite(Number(stream.start_time)) ? Number(stream.start_time) : 0;
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("rendered chapter has no usable video frame rate");
  return Math.max(0, Math.round((Number(offsetSeconds) - start) * fps));
}

// ANTI-RUBBER-STAMP CONTROL #1 (2026-07-26): a machine reviewer (DeepSeek/Gemini via llm_client.mjs)
// can satisfy the 25-char + filler check with fluent-sounding but unobserved prose. Require the note
// to name concrete on-screen content, the bound intent, and the reasoning connecting them -- a model
// that did not actually look at the frame cannot produce a plausible "shows:" clause under scrutiny.
const OBSERVATION_FORMAT = /^shows:\s*(.+?)\s*\|\s*intent:\s*(.+?)\s*\|\s*verdict because:\s*(.+)$/i;
function hasObservationFormat(note) {
  const m = OBSERVATION_FORMAT.exec(String(note || "").trim());
  if (!m) return false;
  return [m[1], m[2], m[3]].every(part => part.trim().length >= 8);
}

// ANTI-RUBBER-STAMP CONTROL #3 (2026-07-26): this stage REQUIRES VISION (it exists because "does the
// frame match intent" cannot be judged from metadata). A verdict's authoredBy.model must be in
// llm_routing.json's multimodalModels[], or be Claude itself (Claude is presumed to have actually
// looked -- it is also the spot-audit control, so it cannot rubber-stamp its own audit). This makes
// "a text-only model signed off on a picture" structurally impossible, not just against convention.
function loadMultimodalModels() {
  try {
    const routing = readJson(path.join(ROOT, "build", "config", "llm_routing.json"));
    return new Set(routing.multimodalModels || []);
  } catch {
    return new Set();
  }
}

const finalP = path.join(ROOT, "build", "storyboard", "final.json");
if (!fs.existsSync(finalP)) { console.error("no build/storyboard/final.json — semantic QA needs the locked plan"); process.exit(1); }
const finalDoc = readJson(finalP);
const beats = finalDoc.beats || [];
const treatmentQaProfilesP = path.join(ROOT, "build", "config", "treatment_qa_profiles.json");
const renderPlanP = path.join(ROOT, "build", "render_plan.json");

function readTreatmentQaProfiles() {
  if (!fs.existsSync(treatmentQaProfilesP)) throw new Error("SEMANTIC QA: build/config/treatment_qa_profiles.json is missing");
  const doc = readJson(treatmentQaProfilesP);
  if (doc?.schemaVersion !== 1 || !doc.profiles || typeof doc.profiles !== "object" || Array.isArray(doc.profiles)) throw new Error("SEMANTIC QA: treatment QA profiles are invalid");
  for (const [id, profile] of Object.entries(doc.profiles)) {
    if (!profile || !Array.isArray(profile.checks) || !profile.checks.length || profile.checks.some(check => typeof check !== "string" || !check.trim())) {
      throw new Error(`SEMANTIC QA: treatment QA profile ${id} must declare non-empty checks`);
    }
    if (profile.completenessFrame !== undefined && profile.completenessFrame !== "final") {
      throw new Error(`SEMANTIC QA: treatment QA profile ${id} has unsupported completenessFrame`);
    }
    if (profile.legibilityFrames !== undefined && (!Array.isArray(profile.legibilityFrames) || !profile.legibilityFrames.length ||
        profile.legibilityFrames.some(frame => !["final", "10%", "50%", "90%"].includes(frame)))) {
      throw new Error(`SEMANTIC QA: treatment QA profile ${id} has invalid legibilityFrames`);
    }
  }
  return doc.profiles;
}

function treatmentQaBindings(profiles) {
  if (!fs.existsSync(renderPlanP)) return new Map();
  const plan = readJson(renderPlanP);
  const byBeat = new Map();
  for (const row of Array.isArray(plan?.elements) ? plan.elements : []) {
    const beatId = String(row?.beat_id || "").trim();
    if (!beatId) continue;
    if (row.qa !== undefined && row.qa !== null && (typeof row.qa !== "object" || Array.isArray(row.qa))) throw new Error(`SEMANTIC QA: beat ${beatId} has malformed dispatcher QA data`);
    const qa = row.qa || {};
    if ((qa.expectText !== undefined && !Array.isArray(qa.expectText)) || (qa.expectElements !== undefined && !Array.isArray(qa.expectElements)) ||
        (qa.expectText || []).some(value => typeof value !== "string" || !value.trim()) ||
        (qa.expectElements || []).some(value => typeof value !== "string" || !value.trim())) {
      throw new Error(`SEMANTIC QA: beat ${beatId} has malformed dispatcher QA expectations`);
    }
    const current = byBeat.get(beatId) || { profileId: null, treatmentId: null, params: {}, checks: [], expectText: [], expectElements: [], treatmentLineage: [] };
    const profileId = String(row.qaProfileId || "").trim() || null;
    if (current.profileId && profileId && current.profileId !== profileId) throw new Error(`SEMANTIC QA: beat ${beatId} has conflicting treatment QA profiles`);
    current.profileId ||= profileId;
    const completenessFrame = profileId ? profiles[profileId]?.completenessFrame || "final" : null;
    if (current.completenessFrame && completenessFrame && current.completenessFrame !== completenessFrame) throw new Error(`SEMANTIC QA: beat ${beatId} has conflicting treatment completeness frames`);
    if (completenessFrame) current.completenessFrame ||= completenessFrame;
    current.treatmentId ||= String(row.treatmentId || "").trim() || null;
    current.params = row.treatmentParams && typeof row.treatmentParams === "object" && !Array.isArray(row.treatmentParams) ? row.treatmentParams : current.params;
    current.checks = [...new Set([...(current.checks || []), ...(profiles[profileId]?.checks || [])])];
    current.expectText = [...new Set([...(current.expectText || []), ...(Array.isArray(qa.expectText) ? qa.expectText : [])].map(String).filter(Boolean))];
    current.expectElements = [...new Set([...(current.expectElements || []), ...(Array.isArray(qa.expectElements) ? qa.expectElements : [])].map(String).filter(Boolean))];
    const lineage = row.treatmentLineage && typeof row.treatmentLineage === "object" && !Array.isArray(row.treatmentLineage) ? row.treatmentLineage : {};
    const lineageKey = JSON.stringify(lineage);
    if (Object.keys(lineage).length && !current.treatmentLineage.some((entry) => JSON.stringify(entry) === lineageKey)) current.treatmentLineage.push(structuredClone(lineage));
    byBeat.set(beatId, current);
  }
  return byBeat;
}

let treatmentQaProfiles, treatmentQaByBeat;
try {
  treatmentQaProfiles = readTreatmentQaProfiles();
  treatmentQaByBeat = treatmentQaBindings(treatmentQaProfiles);
  for (const beat of beats) {
    const profileId = String(beat?.media?.qaProfileId || "").trim();
    if (profileId && treatmentQaProfiles[profileId]) {
      const binding = treatmentQaByBeat.get(String(beat.id || ""));
      if (!binding) throw new Error(`SEMANTIC QA: beat ${beat.id || "(unnamed)"} uses ${profileId} but render_plan.json has no dispatcher QA binding`);
      if (binding.profileId !== profileId) throw new Error(`SEMANTIC QA: beat ${beat.id || "(unnamed)"} expected ${profileId}, render plan binds ${binding.profileId || "none"}`);
    }
  }
} catch (error) {
  console.error(`SEMANTIC QA: ${error.message}`);
  process.exit(1);
}

if (argv.includes("--verify")) {
  if (!fs.existsSync(SHEET)) { console.error(`✘ SEMANTIC QA: no ${path.relative(ROOT, SHEET)} — run audit_semantic_frames.mjs ${EP} first (extract frames), then review them`); process.exit(1); }
  if (!fs.existsSync(PASS)) { console.error(`✘ SEMANTIC QA: no build/semantic_qa_pass.json — the verifying agent must review EVERY extracted frame against its beat intent and record {beat, frame, verdict, note}. No coverage, no concat.`); process.exit(1); }
  let sheet, pass;
  try { sheet = readJson(SHEET); pass = readJson(PASS); }
  catch { console.error("✘ SEMANTIC QA: review_sheet.json / semantic_qa_pass.json unreadable"); process.exit(1); }
  if (pass.episode !== EP) { console.error(`✘ SEMANTIC QA: semantic_qa_pass.json is for "${pass.episode}", current episode is ${EP}`); process.exit(1); }
  const verdicts = Array.isArray(pass.verdicts) ? pass.verdicts : [];
  const byBeat = new Map(verdicts.map(v => [v.beat, v]));
  const errs = [];
  if (sheet.episode !== EP) errs.push(`review sheet belongs to ${sheet.episode || "unknown"}, not ${EP}`);
  if (pass.reviewSheetSha256 !== sha256(SHEET)) errs.push("semantic pass is not bound to the exact current review_sheet.json hash");
  // ANTI-RUBBER-STAMP CONTROL #4 (producer != reviewer, 2026-07-26): this was the one review stage
  // in the whole pipeline with no code-enforced independence check -- it relied on procedural
  // instruction only. Now matches the other seven independent-review gates exactly.
  const reviewerRunId = String(pass.reviewerRunId || "");
  if (!reviewerRunId) errs.push("semantic_qa_pass.json is missing reviewerRunId -- review must run through stage_runner, not be hand-authored outside a stage");
  else if (!sheet.producerRunId) errs.push("review_sheet.json is missing producerRunId -- frame extraction must run through stage_runner (STAGE_RUN_ID) so producer/reviewer independence can be verified");
  else if (reviewerRunId === sheet.producerRunId) errs.push("semantic QA review must be a separate machine-issued stage from frame extraction (producerRunId === reviewerRunId)");
  const multimodalModels = loadMultimodalModels();
  if (verdicts.length !== (sheet.frames || []).length || byBeat.size !== verdicts.length) errs.push("verdict list must contain exactly one unique entry for every review-sheet frame");
  for (const [relative, expected] of Object.entries(sheet.sourceHashes || {})) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file) || sha256(file) !== expected) errs.push(`source changed after frame extraction: ${relative}`);
  }
  for (const row of sheet.frames || []) {
    const v = byBeat.get(row.beat);
    const frameFile = path.join(ROOT, row.frame);
    if (!fs.existsSync(frameFile) || sha256(frameFile) !== row.frameSha256) errs.push(`beat ${row.beat}: extracted frame is missing or changed after review-sheet creation`);
    if (!v) { errs.push(`beat ${row.beat}: NO verdict recorded — every extracted frame must be reviewed`); continue; }
    if (v.frame !== row.frame || v.frameSha256 !== row.frameSha256) errs.push(`beat ${row.beat}: verdict is not bound to the exact reviewed frame path/hash`);
    if (v.verdict !== "PASS" && v.verdict !== "FAIL") errs.push(`beat ${row.beat}: verdict "${v.verdict}" invalid`);
    if (v.verdict === "FAIL") errs.push(`beat ${row.beat}: verdict FAIL — "${v.note || ""}" (fix the visual, re-render, re-review)`);
    if (!hasSubstance(v.note)) errs.push(`beat ${row.beat}: verdict note missing/too thin ("${v.note || ""}") — say WHAT is on the frame and WHY it satisfies viewer_takeaway/must_show/avoid, >=25 chars of real observation`);
    if (!hasObservationFormat(v.note)) errs.push(`beat ${row.beat}: verdict note must follow "shows: <concrete elements visible> | intent: <bound intent> | verdict because: <reasoning>" — a model that did not look cannot produce this format`);
    // CONTROL #2: provenance required on every verdict.
    if (!v.authoredBy || typeof v.authoredBy !== "object") errs.push(`beat ${row.beat}: verdict missing authoredBy provenance {provider, model, ...}`);
    else if (v.authoredBy.provider !== "claude" && !multimodalModels.has(v.authoredBy.model)) errs.push(`beat ${row.beat}: verdict authored by non-multimodal model "${v.authoredBy.model}" for a VISION-required stage -- structurally forbidden`);
  }
  // freshness: verdicts must postdate the frames they judge
  if (fs.existsSync(PASS) && fs.existsSync(SHEET) && fs.statSync(PASS).mtimeMs < fs.statSync(SHEET).mtimeMs)
    errs.push("semantic_qa_pass.json is OLDER than review_sheet.json — frames were re-extracted after the review; re-review the current frames");
  if (errs.length) { for (const e of errs) console.error("  ✘ SEMANTIC QA: " + e); console.error(`\n✘ semantic QA verification failed (${errs.length})`); process.exit(1); }
  console.log(`✓ semantic QA: ${sheet.frames.length} beat frames all reviewed, zero FAILs, substantive notes`);
  process.exit(0);
}

// ---------- extraction ----------
const dataP = path.join(ROOT, "build", "data.mjs");
const dataSrc = fs.existsSync(dataP) ? fs.readFileSync(dataP, "utf8") : "";
// QUOTE-STYLE FIX (2026-07-20, same bug and fix as pipeline.contract.mjs's identical regex):
// data.mjs's CHAPTERS array is authored single-quoted (id: 'ch0_intro'); this regex hardcoded
// double-quotes only and matched zero entries against a valid export. Accept either quote style.
const chapters = [...dataSrc.matchAll(/id:\s*['"](ch[^'"]+)['"],\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)/g)]
  .map(m => ({ id: m[1], start: +m[2], end: +m[3] }));
const items = [...dataSrc.matchAll(/\bn:\s*(\d+)\b[^\n]*?\bannounce:\s*([\d.]+)[^\n]*?\bend:\s*([\d.]+)/g)]
  .map(m => ({ n: +m[1], announce: +m[2], end: +m[3] }));
if (!chapters.length) { console.error("cannot parse CHAPTERS from build/data.mjs — semantic QA needs chapter boundaries"); process.exit(1); }
const scriptPath = path.join(ROOT, "scripts", EP, "beats.json");
let structure;
try {
  const scriptDoc = readJson(scriptPath);
  structure = readEpisodeItemStructure({ root: ROOT, beats: Array.isArray(scriptDoc) ? scriptDoc : scriptDoc.beats, source: `scripts/${EP}/beats.json` });
} catch (error) { console.error(`✘ SEMANTIC QA: cannot read first-class item structure: ${error.message}`); process.exit(1); }
const itemByN = new Map(items.map(item => [item.n, item]));
const structuralFor = (beat) => {
  if (!structure.beatIds.has(beat.scriptBeatId)) throw new Error(`SEMANTIC QA: storyboard beat ${beat.id || "(unnamed)"} has missing or unknown scriptBeatId`);
  const exact = structure.byBeatId.get(beat.scriptBeatId);
  return exact ?? null;
};

// word-level transcript for non-item beat anchoring
// P2e-class fix (2026-07-27): transcribe_aai.mjs always writes audio.json regardless of the
// source audio file's own name -- TH_Converted.json is never produced (same bug as
// pipeline.contract.mjs's transcribe check, fixed the same day). This degraded silently to the
// timelineStartSec/timelineEndSec fallback below rather than crashing, so it went undetected.
const trP = path.join(ROOT, "videos", EP, "build", "transcript", "audio.json");
let words = [];
if (fs.existsSync(trP)) {
  // 2026-08-06: this file used to carry its OWN copy of the segments[]/transcription[] parsing and
  // its own word normalization, "matching" lib/transcript_cue.mjs's canonical loadWords() only by
  // convention -- the exact two-implementations-of-one-rule drift that lib/transcript_cue.mjs's
  // own header says caused the EP001 74-second timing incident. Call the canonical loader instead,
  // and normalize cue tokens with the same tokenize() it normalizes words with, so the two sides of
  // the comparison can no longer diverge. A transcript that exists but cannot be loaded is
  // reported, not swallowed: it degrades to the locked timelineStartSec fallback below, and any
  // beat that fallback cannot cover is already a hard fail at the coverage check.
  try { words = loadWords(trP).words.map(w => ({ t: w.start, w: w.norm })); }
  catch (error) { console.error(`⚠ SEMANTIC QA: transcript ${path.relative(ROOT, trP)} unusable for cue anchoring (${error.message}) -- falling back to locked storyboard timings`); }
}
const findCueStart = (cue) => {
  const target = tokenize(String(cue || "")).slice(0, 5);
  if (target.length < 3 || !words.length) return null;
  for (let i = 0; i + target.length <= words.length; i++) {
    let ok = true;
    for (let k = 0; k < target.length; k++) if (words[i + k].w !== target[k]) { ok = false; break; }
    if (ok) return words[i].t;
  }
  return null;
};

// derive [start,end] windows for every beat
const windows = [];
for (let i = 0; i < beats.length; i++) {
  const b = beats[i];
  const structural = structuralFor(b);
  let start = null, end = null;
  if (structural) {
    const it = itemByN.get(structural.n);
    if (it) { start = it.announce; end = it.end; }
  }
  if (start == null) start = findCueStart(b.cue);
  // FALLBACK (2026-07-20): a locked storyboard beat already carries its own real, reviewed
  // timelineStartSec/timelineEndSec -- the exact field gen.mjs renders from. Prefer it over
  // guessing when cue-transcript matching can't resolve a window, which happens for legitimately
  // short cues (e.g. "whole list.", 2 words) that findCueStart's 3-word minimum always rejects
  // regardless of whether the words actually appear in the transcript (confirmed blocking
  // safe03_shot020 after EP001's render finally passed).
  if (start == null && Number.isFinite(Number(b.timelineStartSec))) start = Number(b.timelineStartSec);
  if (start != null && end == null) {
    if (Number.isFinite(Number(b.timelineEndSec)) && Number(b.timelineEndSec) > start) {
      // Real locked end beats the heuristic below whenever it's available -- not just a
      // last-resort for short-cue beats, a strictly better source for any beat that reaches here.
      end = Number(b.timelineEndSec);
    } else {
      let next = null;
      for (let j = i + 1; j < beats.length && next == null; j++) {
        const nextStructural = structuralFor(beats[j]);
        next = nextStructural ? (itemByN.get(nextStructural.n)?.announce ?? null) : findCueStart(beats[j].cue);
      }
      end = next != null && next > start ? next : start + 10;
    }
  }
  windows.push({ beat: b.id || `beat${i}`, start, end,
    intent: {
      viewer_takeaway: b.viewer_takeaway,
      must_show: b.must_show,
      avoid: b.avoid,
      visual_intent: b.visual_intent,
      treatment_qa: treatmentQaByBeat.get(String(b.id || "")) || null,
  } });
}
for (const sot of finalDoc.sotBeats || []) {
  const start = Number(sot.timelineStartSec), end = Number(sot.timelineEndSec);
  windows.push({
    beat: `sot_${String(sot.id || "clip").replace(/[^a-z0-9._-]/gi, "_")}`,
    start,
    end,
    intent: {
      viewer_takeaway: `Original SOT ${sot.speakerRole}: ${sot.transcript}`,
      must_show: sot.visualMode === "source-footage" ? "the rights-approved source footage during its locked SOT window" : `a designed quote card with ${sot.speakerRole} and source credit`,
      avoid: "missing source credit, an unbound or different source, or replacing the locked quote",
      visual_intent: `Show ${sot.credit?.text || sot.source?.owner || "the source"} over ${start.toFixed(3)}–${end.toFixed(3)} seconds`,
    },
  });
}
const unresolved = windows.filter(w => w.start == null);
if (unresolved.length) {
  console.error(`✘ SEMANTIC QA: cannot derive a time window for ${unresolved.length} beat(s): ${unresolved.map(w => w.beat).join(", ")} — cue not found in transcript. Fix the cue anchoring; coverage must be 100% (fail-closed).`);
  process.exit(1);
}
// DUPLICATE BEAT-ID GUARD: each beat's frame is written to <QA_DIR>/<beat>.png -- a duplicate id
// would silently overwrite the earlier beat's frame with the later beat's, dropping the first
// beat's coverage while review_sheet.json still (falsely) claims it was reviewed. Fail closed.
{
  const seen = new Set(), dupes = new Set();
  for (const w of windows) { if (seen.has(w.beat)) dupes.add(w.beat); seen.add(w.beat); }
  if (dupes.size) {
    console.error(`✘ SEMANTIC QA: duplicate beat id(s) in build/storyboard/final.json: ${[...dupes].join(", ")} — each would overwrite the other's extracted frame. Fix the storyboard's beat ids before extraction.`);
    process.exit(1);
  }
}

fs.mkdirSync(QA_DIR, { recursive: true });
const frames = [];
let fails = 0;
for (const w of windows) {
  const mid = (w.start + w.end) / 2;
  const ch = chapters.find(c => mid >= c.start && mid < c.end)
    || (mid < chapters[0].start ? chapters[0] : chapters[chapters.length - 1]);
  const mp4 = path.join(ROOT, "videos", EP, "chapters", ch.id, "render.mp4");
  const framePath = path.join(QA_DIR, `${w.beat}.png`);
  // Beat ids come from build/storyboard/final.json -- constrain the resulting path to QA_DIR so a
  // malformed/hostile id (e.g. containing "..") cannot write outside the intended output folder.
  if (!(framePath === QA_DIR || framePath.startsWith(QA_DIR + path.sep))) {
    console.error(`✘ SEMANTIC QA: beat id "${w.beat}" produces a frame path outside ${path.relative(ROOT, QA_DIR)} — refusing to write it.`);
    fails++; continue;
  }
  if (!fs.existsSync(mp4)) { console.error(`✘ SEMANTIC QA: ${ch.id}/render.mp4 missing — render before semantic QA`); fails++; continue; }
  try {
    const chapterOffset = mid - ch.start;
    execFileSync("ffmpeg", ["-y", "-ss", chapterOffset.toFixed(2), "-i", mp4, "-frames:v", "1", framePath], { stdio: "pipe", shell: false });
    const frameIndex = frameIndexAt(mp4, chapterOffset);
    frames.push({ beat: w.beat, frame: path.relative(ROOT, framePath), frameSha256: sha256(framePath), frameIndex, window: [w.start, w.end], midpoint: mid, chapter: ch.id, intent: w.intent });
    console.log(`  frame ${w.beat} #${frameIndex} @${mid.toFixed(1)}s (${ch.id})`);
  } catch (e) { console.error(`✘ SEMANTIC QA: frame extract failed for ${w.beat}: ${e.message.split("\n")[0]}`); fails++; }
}
if (fails) { console.error(`\n✘ ${fails} frame(s) could not be extracted — coverage must be 100%`); process.exit(1); }
const sourceHashes = {};
// trP (the word-level transcript) is hashed too as of 2026-08-06: every non-item beat's review
// WINDOW is derived from it by cue search, so a transcript edited after extraction silently moves
// the windows the reviewer's verdicts were bound to, while --verify -- which only hashed
// final.json/data.mjs/storyboard_lock.json -- still reported the sources unchanged.
for (const file of [finalP, dataP, path.join(ROOT, "build", "storyboard_lock.json"), trP, renderPlanP, treatmentQaProfilesP]) if (fs.existsSync(file)) sourceHashes[path.relative(ROOT, file)] = sha256(file);
// producerRunId (CONTROL #4): this is the extraction/producer half's stage identity. --verify below
// refuses if the reviewer's STAGE_RUN_ID matches this one.
const producerRunId = String(process.env.STAGE_RUN_ID || "");
fs.writeFileSync(SHEET, JSON.stringify({ schemaVersion: 2, episode: EP, generatedAt: new Date().toISOString(), producerRunId, sourceHashes, frames }, null, 2));
console.log(`\n✓ ${frames.length} beat frames → ${path.relative(ROOT, QA_DIR)}; review sheet written.`);
console.log(`NEXT (agent-judgment half, a SEPARATE stage run from this one): view EACH frame against its intent and write build/semantic_qa_pass.json:`);
console.log(`  { "episode": "${EP}", "at": "<iso>", "reviewerRunId": "<current STAGE_RUN_ID, must differ from producerRunId ${producerRunId}>", "reviewSheetSha256": "${sha256(SHEET)}", "verdicts": [{ "beat": "...", "frame": "<exact row.frame>", "frameSha256": "<exact row.frameSha256>", "verdict": "PASS"|"FAIL", "note": "shows: <concrete elements actually visible> | intent: <bound intent> | verdict because: <reasoning>", "authoredBy": {"provider": "claude"|"gemini", "model": "...", ...} }] }`);
console.log(`then: node build/tools/audit_semantic_frames.mjs ${EP} --verify`);
