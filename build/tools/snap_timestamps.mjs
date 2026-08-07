#!/usr/bin/env node
// Snap data.mjs timestamps to exact transcript word timestamps — CUE-BASED (overhaul 2026-07-12).
//
// Usage: node build/tools/snap_timestamps.mjs [EpXXX] [--transcript path.json] [--data build/data.mjs] [--dry]
//
// Two mechanisms, in priority order:
//   1. CUE MATCH (items): every ITEMS entry may carry `cue: "spoken phrase"` — the exact words
//      the host says when the visual must appear ("item number eleven"). The cue is located in
//      the transcript word stream (fuzzy: digit/word-number equivalence, punctuation stripped,
//      ordered — each item's match must come after the previous item's). announce = matched
//      word start. Items WITHOUT a cue get an auto-cue of "number <n>" variants.
//      `end` is DERIVED: next item's announce (or chapter end for the last item). `src` keeps
//      its authored offset relative to announce if tagged [EST], re-based onto the new announce.
//   2. NEAREST-WORD SNAP (legacy, SPECIAL/CHAPTERS lines): any line tagged `// [EST]` has its
//      timestamp numbers snapped to the nearest word start (end: keys get +TRAIL_OUT).
//
// PROVENANCE (no-skip doctrine): writes build/snap_report.json
//   { episode, transcript, transcriptHash, generatedAt, items:[{n, cue, matchedWords, announce}], legacySnaps }
// gen.mjs REFUSES to run without a snap_report whose transcriptHash matches the live transcript
// and whose announces match data.mjs. Auditors re-verify every announce is a word start ±0.05s.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("snap_timestamps.mjs");

const ROOT = process.cwd();
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
autoLogInvocation("snap_timestamps.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (flag, def) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i+1] : def; };
const DRY = argv.includes("--dry");

const epArg = argv.find(a => !a.startsWith("--") && /^EP\d+$/i.test(a));
const dataPath = get("--data", path.join(ROOT, "build", "data.mjs"));
// Episode id: positional arg, else parse from data.mjs header comment
const dataSrc0 = fs.readFileSync(dataPath, "utf8");
const EP = (epArg || (dataSrc0.match(/\b(EP\d{3})\b/) || [])[1] || "").toUpperCase();
if (!EP) { console.error("snap: cannot determine episode id (pass EPxxx or put it in data.mjs header)"); process.exit(1); }
// Resolved, not constructed (2026-08-07) -- see lib/transcript_path.mjs. --transcript still
// overrides, but a --transcript that does not exist now fails loudly instead of silently falling
// through to a default that happens to work.
let transcriptPath;
try { transcriptPath = resolveTranscript(ROOT, EP, { explicit: get("--transcript", "") }).path; }
catch (error) { console.error(`snap: ${error.message}`); process.exit(1); }

// ── Word index ────────────────────────────────────────────────────────────────
const transcriptRaw = fs.readFileSync(transcriptPath);
const transcriptHash = crypto.createHash("sha256").update(transcriptRaw).digest("hex").slice(0, 16);
const transcript = JSON.parse(transcriptRaw.toString("utf8"));
const words = []; // { text, norm, start, end }
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
if (Array.isArray(transcript.segments)) {
  for (const seg of transcript.segments) for (const w of (seg.words || [])) {
    const text = (w.word || "").trim();
    if (text) words.push({ text, norm: norm(text), start: w.start, end: w.end });
  }
} else if (Array.isArray(transcript.transcription)) {
  for (const seg of transcript.transcription) for (const tok of (seg.tokens || [])) {
    const text = (tok.text || "").trim();
    if (text && !text.startsWith("[")) words.push({ text, norm: norm(text), start: tok.offsets.from / 1000, end: tok.offsets.to / 1000 });
  }
} else { console.error("Unknown transcript format"); process.exit(1); }
console.log(`snap ${EP}: ${words.length} words, ~${words.at(-1)?.end?.toFixed(1)}s, transcript ${transcriptHash}`);

// digit ↔ spoken-number equivalence (1-30 covers item counts)
const NUM_WORDS = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,twentyone:21,twentytwo:22,twentythree:23,twentyfour:24,twentyfive:25,thirty:30 };
const canon = (n) => { const v = NUM_WORDS[n]; return v != null ? String(v) : n; };
const eq = (a, b) => a === b || canon(a) === canon(b);

// Find a cue phrase in words[], starting search at index `fromIdx`. Fuzzy: allows 1 skipped
// transcript word inside the phrase (filler/mis-split). Returns {idx, endIdx} or null.
function findCue(cueTokens, fromIdx) {
  for (let i = fromIdx; i < words.length; i++) {
    let wi = i, matched = 0, skips = 0;
    while (matched < cueTokens.length && wi < words.length) {
      if (eq(words[wi].norm, cueTokens[matched])) { matched++; wi++; }
      else if (matched > 0 && skips < 1) { skips++; wi++; }
      else break;
    }
    if (matched === cueTokens.length) return { idx: i, endIdx: wi - 1 };
  }
  return null;
}
const tokenize = (phrase) => phrase.toLowerCase().split(/\s+/).map(norm).filter(Boolean);

// ── Load data module for structured item access ───────────────────────────────
const dataMod = await import(pathToFileURL(dataPath).href + "?t=" + Date.now());
const ITEMS = dataMod.ITEMS || [];
const CHAPTERS = dataMod.CHAPTERS || [];

// ── Pass A: cue-match items (descending n = ascending time assumed by search order) ──
const itemsSorted = ITEMS.slice().sort((a, b) => a.announce - b.announce);
const report = { episode: EP, transcript: path.relative(ROOT, transcriptPath), transcriptHash, generatedAt: new Date().toISOString(), items: [], legacySnaps: 0 };
const failures = [];
let searchFrom = 0;
const snapped = new Map(); // n -> { announce, src, end }
for (const it of itemsSorted) {
  const cueVariants = it.cue ? [it.cue] : [`number ${it.n}`, `item ${it.n}`];
  let hit = null, usedCue = null;
  for (const c of cueVariants) {
    hit = findCue(tokenize(c), searchFrom);
    if (hit) { usedCue = c; break; }
  }
  if (!hit) { failures.push(`item ${it.n}: cue not found (${cueVariants.map(c=>`"${c}"`).join(", ")}) after t=${words[searchFrom]?.start?.toFixed(1)}s`); continue; }
  const announce = Math.round(words[hit.idx].start * 100) / 100; // centisecond — must survive the audit's ±0.05s word-start attestation
  const matchedWords = words.slice(hit.idx, hit.endIdx + 1).map(w => w.text).join(" ");
  const drift = announce - it.announce;
  console.log(`  ITEM ${String(it.n).padStart(2)}  ${it.announce}s -> ${announce}s (${drift>=0?"+":""}${drift.toFixed(1)}s)  cue "${usedCue}" = "${matchedWords}" @${announce}s`);
  snapped.set(it.n, { announce });
  report.items.push({ n: it.n, cue: usedCue, matchedWords, announce });
  searchFrom = hit.endIdx + 1;
}
if (failures.length) {
  console.error("\nCUE FAILURES — fix cues in data.mjs (add explicit `cue:` with the host's actual words):");
  for (const f of failures) console.error("  " + f);
  process.exit(1);
}
// Derive end = next announce; src re-based proportionally
for (let i = 0; i < itemsSorted.length; i++) {
  const it = itemsSorted[i], s = snapped.get(it.n);
  const nextAnn = i + 1 < itemsSorted.length ? snapped.get(itemsSorted[i+1].n).announce : null;
  const ch = CHAPTERS.find(c => s.announce >= c.start && s.announce < c.end);
  s.end = nextAnn ?? Math.round(((ch?.end ?? it.end)) * 100) / 100;
  const oldSpan = Math.max(1, it.end - it.announce);
  const frac = Math.min(0.9, Math.max(0.05, (it.src - it.announce) / oldSpan));
  s.src = Math.round((s.announce + frac * (s.end - s.announce)) * 100) / 100;
}
// ── Chapter boundary re-derivation ────────────────────────────────────────────
// Chapters are drafted to open ON an item's announce (ch1 starts where item 17 is announced,
// etc.). After snapping, those draft boundaries are stale by the same drift as the items —
// slices are cut from CHAPTERS and takeovers clamp to chapter ends, so boundaries MUST follow.
// Rule: a chapter whose draft start sits within 3s of an item's DRAFT announce is re-anchored
// to that item's SNAPPED announce; each chapter's end = next chapter's start (last keeps its end).
const newChapterStart = new Map(); // id -> start
for (const ch of CHAPTERS) {
  const anchor = itemsSorted.find(it => Math.abs(it.announce - ch.start) <= 3);
  newChapterStart.set(ch.id, anchor ? snapped.get(anchor.n).announce : ch.start);
}
const chFinal = CHAPTERS.map((ch, i) => ({
  id: ch.id,
  start: newChapterStart.get(ch.id),
  end: i + 1 < CHAPTERS.length ? newChapterStart.get(CHAPTERS[i + 1].id) : ch.end,
}));
for (const [i, ch] of chFinal.entries()) {
  if (ch.start !== CHAPTERS[i].start || ch.end !== CHAPTERS[i].end)
    console.log(`  CHAP  ${ch.id}  [${CHAPTERS[i].start}-${CHAPTERS[i].end}] -> [${ch.start}-${ch.end}]`);
  if (ch.end <= ch.start) { console.error(`  FATAL chapter ${ch.id} collapsed (${ch.start}>=${ch.end})`); process.exit(1); }
}
report.chapters = chFinal;
// Containment sanity: every item must live inside exactly its chapter
for (const it of itemsSorted) {
  const s = snapped.get(it.n);
  if (!chFinal.some(c => s.announce >= c.start - 0.01 && s.announce < c.end))
    failures.push(`item ${it.n}: snapped announce ${s.announce}s outside every chapter`);
}

// ── Patch data.mjs source ─────────────────────────────────────────────────────
let src = dataSrc0;
// A) item lines: rewrite announce/end/src on the line carrying `n: X,`
const patchedItems = new Set();
src = src.split("\n").map(line => {
  const nm = line.match(/\bn:\s*(\d+)\s*,/);
  if (!nm || !/\bannounce\s*:/.test(line)) return line;
  const s = snapped.get(parseInt(nm[1], 10));
  if (!s) return line;
  patchedItems.add(parseInt(nm[1], 10));
  let out = line
    .replace(/\bannounce:\s*[\d.]+/, `announce: ${s.announce}`)
    .replace(/\bend:\s*[\d.]+/, `end: ${s.end}`)
    .replace(/\bsrc:\s*[\d.]+/, `src: ${s.src}`)
    .replace(/\s*\/\/[^\n]*\[EST\][^\n]*/, "");
  return out;
}).join("\n");
// A2) chapter lines: rewrite start/end by chapter id
const patchedChapters = new Set();
src = src.split("\n").map(line => {
  // QUOTE-STYLE FIX (2026-07-20, same bug as pipeline.contract.mjs's identical regex): data.mjs's
  // CHAPTERS array is authored single-quoted (id: 'ch0_intro'); this regex hardcoded double-quotes
  // only, so it silently never matched a chapter line and skipped rewriting its start/end -- no
  // error, just a no-op. Accept either quote style.
  const cm = line.match(/\bid:\s*['"](ch[^'"]+)['"]/);
  if (!cm) return line;
  const ch = chFinal.find(c => c.id === cm[1]);
  if (!ch) return line;
  if (/\bstart:\s*[\d.]+/.test(line) && /\bend:\s*[\d.]+/.test(line)) patchedChapters.add(ch.id);
  return line
    .replace(/\bstart:\s*[\d.]+/, `start: ${ch.start}`)
    .replace(/\bend:\s*[\d.]+/, `end: ${ch.end}`);
}).join("\n");
// SILENT NO-OP GUARD (same failure class as the 2026-07-20 quote-style fix above): this patcher is
// line-based, so an item or chapter authored across MULTIPLE lines matches nothing, gets left at
// its stale draft time, and the run still exits 0 with a snap_report claiming the new values. Every
// entry we computed a new timestamp for must have been rewritten, or this is a hard failure.
for (const n of snapped.keys()) {
  if (!patchedItems.has(n)) failures.push(`item ${n}: no single-line \`n: ${n}, ... announce: ...\` entry found in ${path.relative(ROOT, dataPath)} -- its snapped timestamps were NOT written (multi-line item objects are not supported by this patcher)`);
}
for (const ch of chFinal) {
  if (!patchedChapters.has(ch.id)) failures.push(`chapter ${ch.id}: no single-line \`id: '${ch.id}' ... start: ... end: ...\` entry found in ${path.relative(ROOT, dataPath)} -- its re-derived boundaries were NOT written`);
}

// A3) TIME WARP for SPECIAL/RECAP: those blocks carry draft times with no cue of their own.
// The 17 cue-verified item anchors define a piecewise-linear draft→spoken time warp (drift
// accumulates roughly linearly between anchors); remap every start/end/t/exit value in the
// SPECIAL and RECAP blocks through it. Precision beats: give the entry an explicit `cue:` in
// data.mjs and it will be word-snapped instead (storyboard engine emits cues for all beats).
{
  // DURATION is the warp's final anchor. The old `?? 1e9` sentinel silently turned a missing
  // DURATION into a nearly-flat interpolation stretching to 1e9 seconds, collapsing every
  // SPECIAL/RECAP timestamp past the last item onto the last anchor. A warp that cannot be
  // anchored must fail, not guess.
  const duration = Number(dataMod.DURATION);
  if (!Number.isFinite(duration) || duration <= 0) { console.error(`snap: ${path.relative(ROOT, dataPath)} exports no usable DURATION (got ${dataMod.DURATION}) -- the SPECIAL/RECAP time warp has no final anchor`); process.exit(1); }
  const anchors = [[0, 0], ...itemsSorted.map(it => [it.announce, snapped.get(it.n).announce]), [duration, duration]]
    .sort((a, b) => a[0] - b[0]);
  const warp = (t) => {
    for (let i = 1; i < anchors.length; i++) {
      if (t <= anchors[i][0]) {
        const [d0, s0] = anchors[i - 1], [d1, s1] = anchors[i];
        const f = d1 === d0 ? 0 : (t - d0) / (d1 - d0);
        return Math.round((s0 + f * (s1 - s0)) * 100) / 100;
      }
    }
    return t;
  };
  const lines = src.split("\n");
  let inBlock = false, depth = 0, warped = 0;
  for (let li = 0; li < lines.length; li++) {
    if (/export const (SPECIAL|RECAP)\b/.test(lines[li])) { inBlock = true; depth = 0; }
    if (!inBlock) continue;
    depth += (lines[li].match(/[[{]/g) || []).length - (lines[li].match(/[\]}]/g) || []).length;
    const pairBefore = lines[li].match(/start:\s*([\d.]+),(\s*)end:\s*([\d.]+)/);
    lines[li] = lines[li].replace(/\b(start|end|t|exit):\s*([\d.]+)/g, (m, k, v) => {
      const nv = warp(parseFloat(v));
      if (nv !== parseFloat(v)) warped++;
      return `${k}: ${nv}`;
    });
    // Same-line start/end pairs are WINDOWS — the warp moves the window but must never stretch
    // it (EP021: title card grew 12s→14.7s, pbr holds blew past the 8s cap). Re-anchor the end
    // to warped start + ORIGINAL duration.
    if (pairBefore) {
      const origDur = (+pairBefore[3]) - (+pairBefore[1]);
      const m2 = lines[li].match(/start:\s*([\d.]+),(\s*)end:\s*([\d.]+)/);
      if (m2) lines[li] = lines[li].replace(m2[0], `start: ${m2[1]},${m2[2]}end: ${Math.round((+m2[1] + origDur) * 100) / 100}`);
    }
    if (inBlock && depth <= 0 && /[\]}];/.test(lines[li])) inBlock = false;
  }
  src = lines.join("\n");
  console.log(`  WARP  ${warped} SPECIAL/RECAP timestamps remapped through item anchors`);
}

// B) legacy nearest-word snap for remaining `// [EST]` lines (SPECIAL, CHAPTERS)
const TRAIL_OUT = 0.5;
const MAX_T = (words.at(-1)?.end ?? Infinity) - 0.05;
function snapNearest(estSec) {
  let best = null, bestDist = Infinity;
  for (const w of words) { const d = Math.abs(w.start - estSec); if (d < bestDist) { bestDist = d; best = w; } }
  return best ? { snapped: Math.round(best.start * 10) / 10, word: best.text, dist: bestDist } : null;
}
src = src.split("\n").map(line => {
  if (!line.includes("// [EST]")) return line;
  const numMatches = [...line.matchAll(/\b(\d+(?:\.\d+)?)\b/g)];
  const tsKeywords = /\b(start|end|exit|announce|src|t|dur)\s*[:=]\s*$/;
  const timeNums = numMatches.filter(m => {
    const v = parseFloat(m[1]);
    if (v < 3 || v > MAX_T) return false;
    const kw = line.slice(0, m.index).match(tsKeywords);
    if (!kw) return false;
    m.kw = kw[1]; return true;
  });
  if (!timeNums.length) return line;
  let patched = line, any = false;
  for (const m of timeNums.reverse()) {
    const est = parseFloat(m[1]);
    const r = snapNearest(est);
    if (!r || r.dist > 8) { failures.push(`legacy timestamp ${est}s cannot be transcript-bound within 8s${r?` (nearest "${r.word}" is ${r.dist.toFixed(1)}s away)`:""}`); continue; }
    const finalVal = m.kw === "end" ? Math.round(Math.min(r.snapped + TRAIL_OUT, MAX_T) * 10) / 10 : r.snapped;
    console.log(`  SNAP  ${est}s -> ${finalVal}s  "${r.word}"${m.kw === "end" ? " [+trail]" : ""}`);
    report.legacySnaps++; any = true;
    patched = patched.slice(0, m.index) + finalVal + patched.slice(m.index + m[1].length);
  }
  if (any) patched = patched.replace(/\s*\/\/[^\n]*\[EST\][^\n]*/, "");
  return patched;
}).join("\n");

// Strip any remaining bare [EST] header notes that describe (not tag) timestamps? NO — leave
// them; only value-line tags matter. But the guard greps value lines, so annotate:
console.log(`\nItems cue-snapped: ${report.items.length}; legacy snaps: ${report.legacySnaps}`);
if(failures.length){console.error("TIMING SNAP FAILURES:");for(const failure of failures)console.error(`  - ${failure}`);process.exit(1);}

if (DRY) { console.log("DRY RUN — nothing written."); process.exit(0); }
// only touch data.mjs when content actually changed — its mtime drives the slice-staleness
// postcondition in pipeline.contract.mjs; a no-op rewrite must not force a 10-chapter re-slice
if (src !== dataSrc0) fs.writeFileSync(dataPath, src);
else console.log("data.mjs unchanged — mtime preserved");
fs.writeFileSync(path.join(ROOT, "build", "snap_report.json"), JSON.stringify(report, null, 2));
console.log(`Written: ${dataPath} + build/snap_report.json (hash ${transcriptHash})`);
