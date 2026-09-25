#!/usr/bin/env node
// Splice narration inserts into an existing full voice read without re-reading it (user rule 2026-09-25:
// fix length/content with small inserts, never a full re-read). Each insert is anchored AFTER the paragraph
// ending with `afterParagraphEndsWith`; the cut lands in the middle of the natural pause after that anchor,
// and the insert is surrounded by the same pause length the read already used there, so rhythm is kept.
// Inputs are AI33 v3 reads made with with_transcript=true (word start/end timings).
// Usage: node plan/tools/voice_splice.mjs --base <read.mp3> --base-transcript <read.transcript.json>
//   --inserts <inserts.json> --audio <insertId>=<insert.mp3>|<insert.transcript.json> [--audio ...] --out <path-no-ext>
// The plan may also contain removals[{id,text}] and segments[]. Segments support text anchors,
// replacement of a removal, breath gaps, and speaker:"sot" transcript metadata.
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
const inserts = Array.isArray(insertsDoc) ? insertsDoc : (insertsDoc.inserts || []);
const removals = Array.isArray(insertsDoc) ? [] : (insertsDoc.removals || []);
const segments = Array.isArray(insertsDoc) ? [] : (insertsDoc.segments || []);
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

function findTextRange(text, afterWord = -1) {
  const wanted = tokens(text);
  if (!wanted.length) throw new Error("text anchor must contain words");
  const timed = [];
  baseWords.forEach((word, wordIndex) => tokens(word.text).forEach(token => timed.push({ token, wordIndex })));
  for (let i = 0; i + wanted.length <= timed.length; i++) {
    if (timed[i].wordIndex <= afterWord) continue;
    if (wanted.every((token, offset) => timed[i + offset].token === token)) {
      return { firstWord: timed[i].wordIndex, lastWord: timed[i + wanted.length - 1].wordIndex };
    }
  }
  throw new Error("text anchor not found: " + text);
}

function removalRange(removal) {
  const match = removal.text
    ? findTextRange(removal.text)
    : (() => {
        if (!removal.startText || !removal.endText) throw new Error("removal needs text or both startText and endText");
        const start = findTextRange(removal.startText);
        const end = findTextRange(removal.endText, start.lastWord - 1);
        if (end.lastWord < start.firstWord) throw new Error("removal endText precedes startText: " + removal.id);
        return { firstWord: start.firstWord, lastWord: end.lastWord };
      })();
  const first = match.firstWord, last = match.lastWord;
  const prior = baseWords[first - 1], next = baseWords[last + 1];
  const start = prior ? prior.end + Math.max(0, (baseWords[first].start - prior.end) / 2) : baseWords[first].start;
  const end = next ? baseWords[last].end + Math.max(0, (next.start - baseWords[last].end) / 2) : baseWords[last].end;
  return { ...removal, start, end, firstWord: first, lastWord: last };
}

function anchorGap(definition, removalsById) {
  if (definition.replaceRemovalId) {
    const removal = removalsById.get(definition.replaceRemovalId);
    if (!removal) throw new Error("unknown replaceRemovalId: " + definition.replaceRemovalId);
    return { start: removal.start, end: removal.end, replacementFor: removal.id, gapSec: 0 };
  }
  if (definition.afterParagraphEndsWith) {
    const index = findAnchor(definition.afterParagraphEndsWith);
    const previous = baseWords[index], next = baseWords[index + 1];
    const gapSec = Math.max(0.25, (next?.start ?? previous.end + 0.6) - previous.end);
    const cut = previous.end + gapSec / 2;
    return { start: cut, end: cut, gapSec, legacy: true };
  }
  if (definition.afterText) {
    const match = findTextRange(definition.afterText);
    const previous = baseWords[match.lastWord], next = baseWords[match.lastWord + 1];
    return { start: previous.end, end: next?.start ?? previous.end, gapSec: Math.max(0, (next?.start ?? previous.end) - previous.end) };
  }
  if (definition.beforeText) {
    const match = findTextRange(definition.beforeText);
    const next = baseWords[match.firstWord], previous = baseWords[match.firstWord - 1];
    return { start: previous?.end ?? 0, end: next.start, gapSec: Math.max(0, next.start - (previous?.end ?? 0)) };
  }
  throw new Error("segment needs afterText, beforeText, afterParagraphEndsWith, or replaceRemovalId: " + definition.id);
}

function runAdvancedSplice() {
  const removalPlans = removals.map(removalRange).sort((a, b) => a.start - b.start);
  for (let i = 1; i < removalPlans.length; i++) {
    if (removalPlans[i].start < removalPlans[i - 1].end) throw new Error("text-anchored removals overlap");
  }
  const removalsById = new Map(removalPlans.map(row => [row.id, row]));
  const definitions = [
    ...inserts.map(definition => ({ ...definition, _planKind: "insert" })),
    ...segments.map(definition => ({ ...definition, _planKind: "segment" })),
  ];
  const planned = definitions.map((definition, order) => {
    const audio = audioMap[definition.id];
    if (!audio) throw new Error("no --audio for segment " + definition.id);
    const anchor = anchorGap(definition, removalsById);
    const segmentWords = words(audio.transcript);
    if (!segmentWords.length) throw new Error("segment transcript has no timed words: " + definition.id);
    const mediaDuration = probe(audio.mp3);
    if (!(mediaDuration > 0)) throw new Error("segment audio duration is invalid: " + definition.id);
    const inStart = Math.max(0, Number(definition.inStart ?? segmentWords[0].start - 0.05));
    const inEnd = Math.min(mediaDuration, Number(definition.inEnd ?? segmentWords.at(-1).end + 0.08));
    if (!(inEnd > inStart)) throw new Error("segment audio trim is invalid: " + definition.id);
    const isSot = definition.speaker === "sot" || definition.kind === "sot";
    const inferredGap = anchor.legacy ? anchor.gapSec / 2 : Math.max(0.35, Math.min(0.6, anchor.gapSec || 0.45));
    const defaultGap = definition._planKind === "segment" || isSot ? inferredGap : (anchor.legacy ? inferredGap : 0);
    const gapBeforeSec = Number(definition.gapBeforeSec ?? defaultGap);
    const gapAfterSec = Number(definition.gapAfterSec ?? defaultGap);
    if (isSot && [gapBeforeSec, gapAfterSec].some(value => !Number.isFinite(value) || value < 0.35 || value > 0.6)) {
      throw new Error("SOT breath gaps must be between 0.35 and 0.6 seconds: " + definition.id);
    }
    if ([gapBeforeSec, gapAfterSec].some(value => !Number.isFinite(value) || value < 0 || value > 2)) throw new Error("segment gap is outside 0 to 2 seconds: " + definition.id);
    return { ...definition, ...anchor, order, audio, words: segmentWords, inStart, inEnd, gapBeforeSec, gapAfterSec, isSot };
  });

  const groupsByKey = new Map();
  for (const item of planned) {
    const key = item.replacementFor ? "remove:" + item.replacementFor : item.start.toFixed(6) + ":" + item.end.toFixed(6);
    if (!groupsByKey.has(key)) groupsByKey.set(key, { start: item.start, end: item.end, replacementFor: item.replacementFor || null, items: [] });
    groupsByKey.get(key).items.push(item);
  }
  const groups = [...groupsByKey.values()].map(group => {
    group.items.sort((a, b) => a.order - b.order);
    group.gapBeforeSec = group.items[0].gapBeforeSec;
    group.gapAfterSec = group.items.at(-1).gapAfterSec;
    group.betweenGaps = group.items.slice(0, -1).map((item, i) => Math.max(item.gapAfterSec, group.items[i + 1].gapBeforeSec));
    return group;
  });

  const replacedIds = new Set(groups.map(group => group.replacementFor).filter(Boolean));
  for (const group of groups) {
    if (group.replacementFor) continue;
    if (removalPlans.some(removal => group.start < removal.end && group.end > removal.start)) {
      throw new Error("segment overlaps a removal; use replaceRemovalId to attach it");
    }
  }
  const events = [
    ...removalPlans.filter(removal => !replacedIds.has(removal.id)).map(removal => ({ ...removal, type: "removal" })),
    ...groups.map(group => ({ ...group, type: "group" })),
  ].sort((a, b) => a.start - b.start || (a.type === "removal" ? -1 : 1));

  const allItems = groups.flatMap(group => group.items);
  const itemInput = new Map(allItems.map((item, index) => [item, index + 1]));
  const inputs = ["-i", base, ...allItems.flatMap(item => ["-i", item.audio.mp3])];
  const filters = [], parts = [];
  let label = 0, sourceCursor = 0, outputCursor = 0;
  const insertedWords = [], outputGroups = [];
  const seg = (from, to) => {
    if (!(to - from > 0.001)) return;
    const l = "s" + label++;
    filters.push("[0:a]atrim=start=" + from.toFixed(6) + ":end=" + to.toFixed(6) + ",asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=mono[" + l + "]");
    parts.push("[" + l + "]");
    outputCursor += to - from;
  };
  const pad = seconds => {
    if (!(seconds > 0.001)) return;
    const l = "p" + label++;
    filters.push("anullsrc=r=44100:cl=mono,atrim=0:" + seconds.toFixed(6) + "[" + l + "]");
    parts.push("[" + l + "]");
    outputCursor += seconds;
  };
  for (const event of events) {
    if (event.start < sourceCursor - 0.001) throw new Error("splice edits overlap in source time");
    seg(sourceCursor, event.start);
    if (event.type === "removal") {
      sourceCursor = event.end;
      continue;
    }
    sourceCursor = event.end;
    const groupStart = outputCursor;
    pad(event.gapBeforeSec);
    const clipRanges = [];
    for (let index = 0; index < event.items.length; index++) {
      const item = event.items[index];
      if (index) pad(event.betweenGaps[index - 1]);
      const clipStart = outputCursor;
      const inputIndex = itemInput.get(item);
      const l = "i" + label++;
      filters.push("[" + inputIndex + ":a]atrim=start=" + item.inStart.toFixed(6) + ":end=" + item.inEnd.toFixed(6) + ",asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=mono[" + l + "]");
      parts.push("[" + l + "]");
      outputCursor += item.inEnd - item.inStart;
      clipRanges.push({ item, startSec: clipStart, endSec: outputCursor });
      const offset = clipStart - item.inStart;
      for (const word of item.words) {
        const mapped = { text: word.text, start: +(word.start + offset).toFixed(3), end: +(word.end + offset).toFixed(3), type: "word", insert: item.id };
        if (item.isSot) { mapped.speaker = "sot"; mapped.sot = item.sot || item.id; }
        insertedWords.push(mapped);
      }
      if (index < event.items.length - 1) pad(event.betweenGaps[index]);
    }
    pad(event.gapAfterSec);
    outputGroups.push({ clips: clipRanges.map(({ item, startSec, endSec }) => ({ id: item.id, kind: item.isSot ? "sot" : "narration", speaker: item.isSot ? "sot" : (item.speaker || null), sot: item.isSot ? (item.sot || item.id) : null, startSec, endSec })), groupStartSec: groupStart });
  }
  const sourceDuration = probe(base);
  seg(sourceCursor, sourceDuration);
  if (!parts.length) throw new Error("splice produced no audio segments");
  filters.push(parts.join("") + "concat=n=" + parts.length + ":v=0:a=1[out]");
  const run = spawnSync(ffmpeg, ["-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", out + ".mp3"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error("ffmpeg splice failed: " + String(run.stderr || "").slice(-800));

  const removedWords = new Set(removalPlans.flatMap(removal => Array.from({ length: removal.lastWord - removal.firstWord + 1 }, (_, i) => removal.firstWord + i)));
  const merged = baseWords.flatMap((word, index) => {
    if (removedWords.has(index)) return [];
    let shift = 0;
    for (const event of events) {
      if (word.start >= event.end - 0.001) {
        const insertedDuration = event.type === "group"
          ? event.gapBeforeSec + event.gapAfterSec + event.items.reduce((sum, item) => sum + item.inEnd - item.inStart, 0) + event.betweenGaps.reduce((sum, value) => sum + value, 0)
          : 0;
        shift += insertedDuration - (event.end - event.start);
      }
    }
    return [{ text: word.text, start: +(word.start + shift).toFixed(3), end: +(word.end + shift).toFixed(3), type: "word" }];
  }).concat(insertedWords).sort((a, b) => a.start - b.start);
  const duration = probe(out + ".mp3");
  fs.writeFileSync(out + ".transcript.json", JSON.stringify({ audio_duration_secs: duration, words: merged }) + "\n");
  fs.writeFileSync(out + ".splice.json", JSON.stringify({ base, durationSec: duration, words: merged.length, removals: removalPlans.map(({ id, start, end, firstWord, lastWord }) => ({ id, startSec: start, endSec: end, firstWord, lastWord })), segments: outputGroups }, null, 2) + "\n");
  console.log(JSON.stringify({ durationSec: +duration.toFixed(1), minutes: +(duration / 60).toFixed(2), words: merged.length, removals: removalPlans.length, segments: outputGroups }));
}

if (!inserts.length && !removals.length && !segments.length) {
  fs.copyFileSync(base, out + ".mp3");
  fs.copyFileSync(baseTranscript, out + ".transcript.json");
  const duration = probe(base);
  fs.writeFileSync(out + ".splice.json", JSON.stringify({ base, durationSec: duration, words: baseWords.length, removals: [], inserts: [], segments: [], noOpCopied: true }, null, 2) + "\n");
  console.log(JSON.stringify({ durationSec: +duration.toFixed(1), minutes: +(duration / 60).toFixed(2), words: baseWords.length, noOpCopied: true }));
} else if (removals.length || segments.length) {
  runAdvancedSplice();
} else {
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
}
