#!/usr/bin/env node
// Splice narration inserts into an existing full voice read without re-reading it (user rule 2026-09-25:
// fix length/content with small inserts, never a full re-read). Each insert is anchored AFTER the paragraph
// ending with `afterParagraphEndsWith`; the cut lands in the middle of the natural pause after that anchor,
// and the insert is surrounded by the same pause length the read already used there, so rhythm is kept.
// Inputs are AI33 v3 reads made with with_transcript=true (word start/end timings).
// Usage: node plan/tools/voice_splice.mjs --base <read.mp3> --base-transcript <read.transcript.json>
//   --inserts <inserts.json> --audio <insertId>=<insert.mp3>|<insert.transcript.json> [--audio ...] --out <path-no-ext>
// Output: <out>.mp3, <out>.transcript.json (merged word timings), <out>.splice.json (cut points, durations).
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const ffmpeg = require("ffmpeg-static");
const args = process.argv.slice(2);
const one = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const many = flag => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
const base = one("--base"), baseTranscript = one("--base-transcript"), insertsFile = one("--inserts"), out = one("--out");
if (!base || !baseTranscript || !insertsFile || !out) throw new Error("usage: see header");

const words = file => {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const doc = Array.isArray(raw) ? raw[0] : raw;
  return (doc.words || []).filter(w => w.type === "word").map(w => ({ text: w.text, start: Number(w.start), end: Number(w.end) }));
};
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9']+/g, " ").trim();
const tokens = s => norm(s).split(/\s+/).filter(Boolean);

const baseWords = words(baseTranscript);
const baseTokens = baseWords.map(w => norm(w.text));
const insertsDoc = JSON.parse(fs.readFileSync(insertsFile, "utf8"));
const inserts = Array.isArray(insertsDoc) ? insertsDoc : insertsDoc.inserts;
const audioMap = Object.fromEntries(many("--audio").map(spec => {
  const [id, rest] = spec.split("="); const [mp3, transcript] = rest.split("|");
  return [id, { mp3, transcript }];
}));

function findAnchor(anchorText) {
  const want = tokens(anchorText);
  for (let i = baseTokens.length - want.length; i >= 0; i--) {
    let ok = true;
    for (let k = 0; k < want.length; k++) if (baseTokens[i + k] !== want[k]) { ok = false; break; }
    if (ok) return i + want.length - 1;
  }
  // Fuzzy fallback: best overlap of the last 6 anchor tokens.
  const tail = want.slice(-6); let best = -1, bestScore = 0;
  for (let i = 0; i + tail.length <= baseTokens.length; i++) {
    let score = 0; for (let k = 0; k < tail.length; k++) if (baseTokens[i + k] === tail[k]) score++;
    if (score > bestScore) { bestScore = score; best = i + tail.length - 1; }
  }
  if (bestScore < Math.max(4, tail.length - 1)) throw new Error(`anchor not found in base read: "${anchorText}"`);
  return best;
}

const probe = file => Number(spawnSync(require("ffprobe-static").path, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { encoding: "utf8" }).stdout.trim());
const plan = inserts.map(ins => {
  const audio = audioMap[ins.id]; if (!audio) throw new Error(`no --audio for insert ${ins.id}`);
  const k = findAnchor(ins.afterParagraphEndsWith);
  const gap = Math.max(0.25, (baseWords[k + 1]?.start ?? baseWords[k].end + 0.6) - baseWords[k].end);
  const cut = baseWords[k].end + gap / 2;
  const iw = words(audio.transcript);
  const inStart = Math.max(0, iw[0].start - 0.05), inEnd = iw.at(-1).end + 0.08;
  return { id: ins.id, anchorWordIndex: k, anchorEndSec: baseWords[k].end, gapSec: +gap.toFixed(3), cutSec: +cut.toFixed(3), mp3: audio.mp3, inStart, inEnd, insertWords: iw };
}).sort((a, b) => a.cutSec - b.cutSec);

// Build the ffmpeg graph: base[0:cut1] + pad + ins1 + pad + base[cut1:cut2] + ...
const inputs = ["-i", base, ...plan.flatMap(p => ["-i", p.mp3])];
const parts = []; const filters = []; let prev = 0; let label = 0;
const seg = (input, from, to) => { const l = `s${label++}`; filters.push(`[${input}:a]atrim=start=${from}${to == null ? "" : `:end=${to}`},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=mono[${l}]`); parts.push(`[${l}]`); };
const pad = sec => { const l = `p${label++}`; filters.push(`anullsrc=r=44100:cl=mono,atrim=0:${sec.toFixed(3)}[${l}]`); parts.push(`[${l}]`); };
plan.forEach((p, i) => { seg(0, prev, p.cutSec); pad(p.gapSec / 2); seg(i + 1, p.inStart, p.inEnd); pad(p.gapSec / 2); prev = p.cutSec; });
seg(0, prev, null);
filters.push(`${parts.join("")}concat=n=${parts.length}:v=0:a=1[out]`);
const run = spawnSync(ffmpeg, ["-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", `${out}.mp3`], { encoding: "utf8" });
if (run.status !== 0) throw new Error(`ffmpeg splice failed: ${run.stderr.slice(-800)}`);

// Merged word timings: shift base words after each cut by the inserted duration; place insert words.
let shift = 0; const merged = []; let bi = 0;
for (const p of plan) {
  while (bi < baseWords.length && baseWords[bi].end <= p.cutSec) { merged.push({ ...baseWords[bi], start: +(baseWords[bi].start + shift).toFixed(3), end: +(baseWords[bi].end + shift).toFixed(3) }); bi++; }
  const insertOffset = p.cutSec + shift + p.gapSec / 2 - p.inStart;
  for (const w of p.insertWords) merged.push({ text: w.text, start: +(w.start + insertOffset).toFixed(3), end: +(w.end + insertOffset).toFixed(3), insert: p.id });
  shift += p.gapSec + (p.inEnd - p.inStart);
}
for (; bi < baseWords.length; bi++) merged.push({ ...baseWords[bi], start: +(baseWords[bi].start + shift).toFixed(3), end: +(baseWords[bi].end + shift).toFixed(3) });
const duration = probe(`${out}.mp3`);
fs.writeFileSync(`${out}.transcript.json`, `${JSON.stringify({ audio_duration_secs: duration, words: merged.map(w => ({ ...w, type: "word" })) })}\n`);
fs.writeFileSync(`${out}.splice.json`, `${JSON.stringify({ base, durationSec: duration, words: merged.length, inserts: plan.map(({ insertWords, ...rest }) => rest) }, null, 2)}\n`);
console.log(JSON.stringify({ durationSec: +duration.toFixed(1), minutes: +(duration / 60).toFixed(2), words: merged.length, cuts: plan.map(p => ({ id: p.id, cutSec: p.cutSec, gapSec: p.gapSec })) }));
