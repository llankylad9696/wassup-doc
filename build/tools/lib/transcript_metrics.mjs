const SECTION_NAMES = Object.freeze(["hook_0_30s", "build_30_120s", "body", "final_60s"]);
const NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand",
]);
const UNITS = new Set(["feet", "metres", "meters", "tons", "tonnes", "miles", "km", "dollars", "billion", "million", "percent"]);
const PROMISE_PATTERN = /\b(?:by\s+the\s+end|you[’']ll|you\s+will|here[’']s\s+why|here\s+is\s+why|the\s+answer|what\s+happened\s+next|find\s+out|the\s+real\s+reason|the\s+truth)\b/giu;
const OPEN_LOOP_PATTERN = /(?:^|,)\s*(but\s+then|but\s+that|what\s+nobody|no\s+one\s+knew|there\s+was\s+a\s+problem|the\s+catch|that[’']s\s+when|until|but|yet)\b/giu;
const TIMESTAMP_RE = /^(?:(\d{1,2}):)?(\d{2}):(\d{2})\.(\d{3})$/;

function timestampMs(value) {
  const match = String(value).match(TIMESTAMP_RE);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  return ((hours * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4]);
}

function cleanTagText(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function wordsInText(value) {
  return cleanTagText(value).match(/[\p{L}\p{N}$]+(?:[’'][\p{L}\p{N}]+)*(?:[.,]\d+)?%?[.!?,;:]*/gu) || [];
}

function cueLineTokens(line, cueStartMs, cueEndMs) {
  const chunks = [];
  let currentStartMs = null;
  let plain = "";
  const flush = () => {
    if (plain.trim()) chunks.push({ text: plain, startMs: currentStartMs });
    plain = "";
  };
  const tags = /<((?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})>|<\/?c(?:\s[^>]*)?>|<[^>]+>/giu;
  let lastIndex = 0;
  for (const match of line.matchAll(tags)) {
    plain += line.slice(lastIndex, match.index);
    flush();
    if (match[1]) currentStartMs = timestampMs(match[1]);
    lastIndex = match.index + match[0].length;
  }
  plain += line.slice(lastIndex);
  flush();

  const hasInlineTimes = chunks.some(chunk => Number.isFinite(chunk.startMs));
  const result = [];
  if (!hasInlineTimes) {
    const tokens = chunks.flatMap(chunk => wordsInText(chunk.text));
    const span = Math.max(0, cueEndMs - cueStartMs);
    tokens.forEach((text, index) => {
      const startMs = cueStartMs + span * index / Math.max(tokens.length, 1);
      const endMs = cueStartMs + span * (index + 1) / Math.max(tokens.length, 1);
      result.push({ text, startMs, endMs });
    });
    return result;
  }

  let priorStartMs = cueStartMs;
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    const tokens = wordsInText(chunk.text);
    if (!tokens.length) continue;
    const nextTimed = chunks.slice(chunkIndex + 1).find(item => Number.isFinite(item.startMs))?.startMs;
    const startMs = Number.isFinite(chunk.startMs) ? chunk.startMs : priorStartMs;
    const endMs = Math.max(startMs, Number.isFinite(nextTimed) ? nextTimed : cueEndMs);
    const span = endMs - startMs;
    tokens.forEach((text, index) => {
      result.push({
        text,
        startMs: startMs + span * index / tokens.length,
        endMs: startMs + span * (index + 1) / tokens.length,
      });
    });
    priorStartMs = endMs;
  }
  return result;
}

function tokenKey(token) {
  return token.text.toLocaleLowerCase().replace(/[^\p{L}\p{N}’']+/gu, "");
}

function mergeRollingLines(lines) {
  let selected = [];
  for (const lineTokens of lines) {
    if (!lineTokens.length) continue;
    const currentKeys = selected.map(tokenKey);
    const nextKeys = lineTokens.map(tokenKey);
    if (nextKeys.length <= currentKeys.length && nextKeys.every((key, index) => key === currentKeys[index])) continue;
    if (currentKeys.length <= nextKeys.length && currentKeys.every((key, index) => key === nextKeys[index])) {
      selected = lineTokens;
      continue;
    }
    let overlap = Math.min(currentKeys.length, nextKeys.length);
    while (overlap > 0 && !currentKeys.slice(-overlap).every((key, index) => key === nextKeys[index])) overlap--;
    selected = [...selected, ...lineTokens.slice(overlap)];
  }
  return selected;
}

function parseCueBlocks(vttText) {
  const normalized = String(vttText ?? "").replace(/^\uFEFF/, "").replace(/\r/g, "");
  const cues = [];
  for (const block of normalized.split(/\n\s*\n/u)) {
    const lines = block.split("\n");
    const timeIndex = lines.findIndex(line => /(?:^|\s)(?:(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})\s+-->\s+(?:(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})/u.test(line));
    if (timeIndex < 0) continue;
    const times = lines[timeIndex].match(/(?:(?:\d{1,2}:)?\d{2}:\d{2}\.\d{3})/gu) || [];
    const startMs = timestampMs(times[0]);
    const endMs = timestampMs(times[1]);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) continue;
    let bodyLines = lines.slice(timeIndex + 1).filter(line => line.trim());
    // YouTube auto captions: each cue repeats the previous line as plain text and carries its NEW words on the line with inline
    // <hh:mm:ss.mmm><c> timestamps; 10 ms "transition" cues only repeat text. Keep only the timed line (2026-10-20: counting the
    // repeated lines tripled word counts - 471 wpm vs 159 wpm from the manual captions of the same video).
    if (bodyLines.some(line => /<d{2}:d{2}:d{2}.d{3}>|<c>/u.test(line))) {
      if (endMs - startMs < 50) continue;
      bodyLines = bodyLines.filter(line => /<d{2}:d{2}:d{2}.d{3}>|<c>/u.test(line));
    } else if (endMs - startMs < 50) continue;
    const rollingLines = bodyLines.map(line => cueLineTokens(line, startMs, endMs));
    const words = mergeRollingLines(rollingLines);
    if (words.length) cues.push({ startMs, endMs, words });
  }
  return cues;
}

/** Parse WebVTT word tokens, including YouTube rolling captions and inline word timestamps. */
export function parseVttWords(vttText) {
  const output = [];
  let priorCue = null;
  for (const cue of parseCueBlocks(vttText)) {
    const cueWords = cue.words;
    let overlap = 0;
    if (priorCue && cue.startMs <= priorCue.endMs) {
      const max = Math.min(output.length, cueWords.length);
      for (let length = max; length > 0; length--) {
        const prior = output.slice(-length);
        const next = cueWords.slice(0, length);
        const same = prior.every((word, index) => tokenKey(word) === tokenKey(next[index]) && Math.abs(word.startMs - next[index].startMs) <= 500);
        if (same) { overlap = length; break; }
      }
    }
    output.push(...cueWords.slice(overlap));
    priorCue = cue;
  }
  return output.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

/** Group timed words into sentence-like units using terminal punctuation and long pauses. */
export function sentences(words) {
  const result = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    result.push({
      text: current.map(word => word.text).join(" "),
      startMs: current[0].startMs,
      endMs: current.at(-1).endMs,
      words: [...current],
    });
    current = [];
  };
  for (const word of Array.isArray(words) ? words : []) {
    if (current.length && word.startMs - current.at(-1).endMs > 1200) flush();
    current.push(word);
    if (/[.!?]["')\]]*$/u.test(word.text)) flush();
  }
  flush();
  return result;
}

function quantile(values, probability) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function roundMetric(value) {
  return value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100;
}

function intervalWordCount(words, startMs, endMs) {
  return words.filter(word => word.startMs >= startMs && word.startMs < endMs).length;
}

function cleanToken(word) {
  return word.text.replace(/^[^\p{L}\p{N}$]+/u, "").replace(/[^\p{L}\p{N}%]+$/u, "").toLocaleLowerCase();
}

function chapterStats(chapters, durationMs) {
  const rows = Array.isArray(chapters) ? chapters.filter(chapter => Number.isFinite(Number(chapter?.start_time ?? chapter?.startSec))) : [];
  const lengths = rows.map((chapter, index) => {
    const start = Number(chapter.start_time ?? chapter.startSec) * 1000;
    const fallbackEnd = Number(rows[index + 1]?.start_time ?? rows[index + 1]?.startSec) * 1000;
    const endValue = Number(chapter.end_time ?? chapter.endSec);
    const end = Number.isFinite(endValue) ? endValue * 1000 : Number.isFinite(fallbackEnd) ? fallbackEnd : durationMs;
    return Math.max(0, end - start);
  }).filter(length => length > 0);
  return { count: rows.length, meanMs: lengths.length ? roundMetric(lengths.reduce((sum, length) => sum + length, 0) / lengths.length) : null };
}

function isSpecific(word) {
  const clean = cleanToken(word);
  return /^\$?\d[\d,]*(?:\.\d+)?%?$/u.test(clean)
    || NUMBER_WORDS.has(clean)
    || /^(?:17|18|19|20)\d{2}$/u.test(clean)
    || UNITS.has(clean);
}

function phraseCount(text, pattern) {
  pattern.lastIndex = 0;
  return [...text.matchAll(pattern)].length;
}

/** Deterministically measure timing, hook devices, sentence length, and chapter structure. */
export function transcriptMetrics({ words = [], durationMs, chapters = [] } = {}) {
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0) throw new TypeError("transcriptMetrics: durationMs must be positive");
  const rows = Array.isArray(words) ? words.filter(word => Number.isFinite(word?.startMs) && Number.isFinite(word?.endMs) && typeof word.text === "string") : [];
  const sentenceRows = sentences(rows);
  const finalStartMs = Math.max(120_000, duration - 60_000);
  const intervals = {
    hook_0_30s: [0, Math.min(30_000, duration)],
    build_30_120s: [Math.min(30_000, duration), Math.min(120_000, duration)],
    body: [Math.min(120_000, duration), Math.min(finalStartMs, duration)],
    final_60s: [Math.min(finalStartMs, duration), duration],
  };
  const wpmFor = (startMs, endMs) => endMs > startMs
    ? roundMetric(intervalWordCount(rows, startMs, endMs) * 60_000 / (endMs - startMs))
    : null;
  const first30 = rows.filter(word => word.startMs >= 0 && word.startMs < Math.min(30_000, duration));
  const first60 = rows.filter(word => word.startMs >= 0 && word.startMs < Math.min(60_000, duration));
  const first60Text = first60.map(word => word.text).join(" ");
  const firstQuestion = sentenceRows.find(sentence => sentence.endMs <= Math.min(60_000, duration) && /\?\s*["')\]]*$/u.test(sentence.text));
  const firstNamedEntity = sentenceRows.flatMap(sentence => sentence.words.slice(1))
    .find(word => /^[\p{Lu}][\p{L}’'-]*$/u.test(word.text));
  const body = intervals.body;
  const bodySentences = sentenceRows.filter(sentence => sentence.startMs >= body[0] && sentence.startMs < body[1]);
  const openLoops = bodySentences.reduce((sum, sentence) => sum + phraseCount(sentence.text, OPEN_LOOP_PATTERN), 0);
  const bodyMinutes = Math.max(0, body[1] - body[0]) / 60_000;
  const patternInterrupts = sentenceRows.reduce((sum, sentence) => {
    const count = sentence.words.length;
    return sum + (/[?]["')\]]*$/u.test(sentence.text) ? 1 : 0) + (count <= 5 ? 1 : 0);
  }, 0);
  const sentenceWordCounts = sentenceRows.map(sentence => sentence.words.length);
  return {
    wpm: {
      overall: wpmFor(0, duration),
      ...Object.fromEntries(SECTION_NAMES.map(name => [name, wpmFor(...intervals[name])])),
    },
    hook: {
      wordsFirst30s: first30.length,
      firstQuestionMs: firstQuestion?.endMs ?? null,
      promiseCount60s: phraseCount(first60Text, PROMISE_PATTERN),
      specificsFirst60s: first60.filter(isSpecific).length,
      firstNamedEntityMs: firstNamedEntity?.startMs ?? null,
    },
    openLoopsPerMin: bodyMinutes > 0 ? roundMetric(openLoops / bodyMinutes) : null,
    patternInterruptsPerMin: roundMetric(patternInterrupts * 60_000 / duration),
    sentenceWords: {
      p25: roundMetric(quantile(sentenceWordCounts, 0.25)),
      p50: roundMetric(quantile(sentenceWordCounts, 0.5)),
      p75: roundMetric(quantile(sentenceWordCounts, 0.75)),
    },
    chapters: chapterStats(chapters, duration),
    durationMs: duration,
  };
}

/** Summarize a sample with linearly interpolated quartiles; small samples keep counts only. */
export function bands(values = []) {
  const sample = (Array.isArray(values) ? values : []).filter(value => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (sample.length < 3) return { n: sample.length, p25: null, p50: null, p75: null };
  return {
    n: sample.length,
    p25: roundMetric(quantile(sample, 0.25)),
    p50: roundMetric(quantile(sample, 0.5)),
    p75: roundMetric(quantile(sample, 0.75)),
  };
}
