import path from "node:path";
import { fitSourcesCreditsToDescription } from "./clip_credits.mjs";
import { validateNarrationAlignment } from "./narration_alignment.mjs";
import { comparableWords } from "../p02_narration_alignment.mjs";

const CAPTION_MAX_LINE = 42;
const CAPTION_MAX_CPS = 20;
const CAPTION_HARD_MAX_CPS = 25;
const CAPTION_LINGER_SEC = 1;
const CAPTION_MAX_DURATION_SEC = 6;
const CAPTION_ACCURACY_FLOOR = 0.98;

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const wordKey = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const measuredDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));

function timedWordsFromAlignment(alignment) {
  const validation = validateNarrationAlignment(alignment);
  if (!validation.valid) throw new Error("caption source requires NarrationAlignmentV1: " + validation.errors.join("; "));
  return alignment.words.map(word => ({text: clean(word.text), start: word.startMs / 1000, end: word.endMs / 1000}));
}

function normalizeCaptionText(value) {
  return String(value ?? "")
    .replace(/\s+([,.;:!?%)}\]])/g, "$1")
    .replace(/([([{])\s+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function layoutCaption(tokens) {
  const lines = [];
  let line = "";
  for (const token of tokens) {
    const punctuation = /^[,.;:!?%)\]}]+$/u.test(token);
    const next = punctuation ? `${line}${token}` : line ? `${line} ${token}` : token;
    if (Array.from(next).length > CAPTION_MAX_LINE && line) {
      lines.push(line);
      line = token;
    } else line = next;
    if (Array.from(line).length > CAPTION_MAX_LINE) throw new Error(`caption token exceeds ${CAPTION_MAX_LINE} characters`);
  }
  if (line) lines.push(line);
  if (lines.length > 2) throw new Error("caption cue exceeds two lines at 42 characters per line");
  return lines;
}

function captionText(words) {
  const tokens = words.map(row => row.text.replace(/\s+/g, " ").trim()).filter(Boolean);
  let result = "";
  for (const token of tokens) {
    if (/^[,.;:!?%)\]}]+$/u.test(token)) result += token;
    else result += `${result ? " " : ""}${token}`;
  }
  return normalizeCaptionText(result);
}

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

// Accuracy is measured after P02's spoken-number normalisation: the script spells every number out (user rule) while the
// recogniser writes digits, so "nineteen thirty-one" against "1931" is the same speech, not two caption errors.
function validateScriptAccuracy(words, scriptText) {
  const expected = comparableWords([{ text: String(scriptText ?? "") }]).map(row => row.value);
  const observed = comparableWords(words).map(row => row.value);
  if (!expected.length) throw new Error("canonical narration text is required for caption accuracy verification");
  const distance = editDistance(expected, observed);
  const score = 1 - distance / Math.max(expected.length, observed.length, 1);
  const result = {
    status: score >= CAPTION_ACCURACY_FLOOR ? "PASS" : "FAIL",
    score: Number(score.toFixed(5)),
    minimumScore: CAPTION_ACCURACY_FLOOR,
    editDistance: distance,
    scriptWordCount: expected.length,
    transcriptWordCount: observed.length,
  };
  if (result.status !== "PASS") throw Object.assign(new Error(`caption transcript accuracy ${result.score} is below ${CAPTION_ACCURACY_FLOOR}`), { accuracy: result });
  return result;
}

// Captions carry the script's words, not the recogniser's spelling: narration is synthesised from the script, so "weight"
// for "wait" or "15000 946" for "fifteen thousand nine hundred forty-six" is a recogniser error (user 2026-10-22). The
// heard words only time the script: exact matches anchor, each run between anchors shares its heard span by length, and a
// run the recogniser did not hear at all shares its preceding anchor's span. Banded alignment keeps memory linear.
function scriptTimedWords(heard, scriptText) {
  const tokens = [];
  let lead = "";
  for (const raw of String(scriptText ?? "").split(/\s+/)) {
    if (!raw) continue;
    const key = wordKey(raw);
    if (!key) { if (tokens.length) tokens.at(-1).text += ` ${raw}`; else lead += `${raw} `; continue; }
    tokens.push({ text: `${lead}${raw}`, key });
    lead = "";
  }
  const spoken = heard.map(row => ({ ...row, key: wordKey(row.text) })).filter(row => row.key);
  const n = tokens.length, m = spoken.length, NONE = 0xffffffff;
  if (!n || !m) throw new Error("caption timing needs script words and heard words");
  const band = Math.max(64, Math.abs(n - m) + 64), width = 2 * band + 1;
  const lo = i => Math.max(0, Math.round(i * m / n) - band);
  const at = (i, j) => { const k = j - lo(i); return k >= 0 && k < width && j <= m ? i * width + k : -1; };
  const cost = new Uint32Array((n + 1) * width).fill(NONE), move = new Uint8Array((n + 1) * width);
  for (let j = 0; j < width && j <= m; j += 1) { cost[at(0, j)] = j; move[at(0, j)] = 2; }
  for (let i = 1; i <= n; i += 1) {
    const start = lo(i), end = Math.min(m, start + width - 1);
    for (let j = start; j <= end; j += 1) {
      const cell = at(i, j);
      let best = NONE, dir = 0;
      const diag = j > 0 ? at(i - 1, j - 1) : -1, up = at(i - 1, j);
      if (diag >= 0 && cost[diag] !== NONE) { best = cost[diag] + (tokens[i - 1].key === spoken[j - 1].key ? 0 : 1); dir = 0; }
      if (up >= 0 && cost[up] !== NONE && cost[up] + 1 < best) { best = cost[up] + 1; dir = 1; }
      if (j > start && cost[cell - 1] !== NONE && cost[cell - 1] + 1 < best) { best = cost[cell - 1] + 1; dir = 2; }
      cost[cell] = best;
      move[cell] = dir;
    }
  }
  if (at(n, m) < 0 || cost[at(n, m)] === NONE) throw new Error("caption timing could not align the script to the heard words");
  const pairs = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const dir = move[at(i, j)];
    if (i > 0 && j > 0 && dir === 0) { pairs.push([i - 1, j - 1]); i -= 1; j -= 1; }
    else if (i > 0 && (dir === 1 || j === 0)) { pairs.push([i - 1, null]); i -= 1; }
    else { pairs.push([null, j - 1]); j -= 1; }
  }
  pairs.reverse();
  const segments = [];
  let open = null;
  for (const [s, h] of pairs) {
    if (s !== null && h !== null && tokens[s].key === spoken[h].key) { open = null; segments.push({ script: [s], heard: [h], exact: true }); continue; }
    if (!open) { open = { script: [], heard: [], exact: false }; segments.push(open); }
    if (s !== null) open.script.push(s);
    if (h !== null) open.heard.push(h);
  }
  const timed = [];
  let unheard = [];
  for (const segment of segments) {
    if (!segment.script.length) continue;
    if (!segment.heard.length) {
      if (timed.length) Object.assign(timed.at(-1), { exact: false }).script.push(...segment.script);
      else unheard.push(...segment.script);
      continue;
    }
    timed.push({ ...segment, script: [...unheard, ...segment.script], exact: segment.exact && !unheard.length });
    unheard = [];
  }
  if (unheard.length || !timed.length) throw new Error("caption timing found no heard word for the script");
  // Recognisers stamp a long spoken number as one short token ("$48,890,995." for 0.67 s, then 4.6 s of "silence" that is the
  // number being read, EP001 2026-10-22). A differing run shorter than its script words need at this narrator's measured rate
  // extends into the following gap, never past the next heard word.
  const exactRows = timed.filter(segment => segment.exact).map(segment => spoken[segment.heard[0]]).filter(row => row.end > row.start);
  const exactSeconds = exactRows.reduce((sum, row) => sum + row.end - row.start, 0);
  const rate = exactSeconds > 0 ? exactRows.reduce((sum, row) => sum + row.key.length, 0) / exactSeconds : 15;
  const words = [], differences = [];
  for (const [position, segment] of timed.entries()) {
    const total = segment.script.reduce((sum, index) => sum + tokens[index].key.length, 0);
    const start = spoken[segment.heard[0]].start, heardEnd = spoken[segment.heard.at(-1)].end;
    const nextStart = position + 1 < timed.length ? spoken[timed[position + 1].heard[0]].start : heardEnd;
    const end = segment.exact ? heardEnd : Math.max(heardEnd, Math.min(nextStart, start + total / rate));
    let time = start;
    for (const index of segment.script) {
      const next = time + (end - start) * tokens[index].key.length / total;
      words.push({ text: tokens[index].text, start: time, end: next });
      time = next;
    }
    if (!segment.exact) differences.push({ script: segment.script.map(index => tokens[index].text).join(" "), heard: segment.heard.map(index => spoken[index].text).join(" ") });
  }
  return { words, differences };
}

// A cue read faster than the target lingers into the following silence (at most CAPTION_LINGER_SEC past its last word, never
// into the next cue), as broadcast captioning does; spelled-out script numbers make some cues denser than the recogniser's
// digits did. A cue still above the target is listed; above the hard ceiling the timing itself is broken and fails.
function wrapTimedWords(words) {
  const groups = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    groups.push(current);
    current = [];
  };
  for (const word of words) {
    if (current.length) {
      const prior = current.at(-1), gap = word.start - prior.end;
      const trial = [...current, word];
      const trialDuration = word.end - current[0].start;
      let fits = gap < 0.55 && trialDuration <= CAPTION_MAX_DURATION_SEC;
      // Reading speed is not a split criterion: splitting keeps the same characters in the same time and only orphans words.
      if (fits) {
        try { layoutCaption(trial.map(row => row.text)); } catch { fits = false; }
      }
      if (!fits) flush();
    }
    current.push(word);
    if (/[.!?…][”’\"')\]]*$/.test(word.text)) flush();
  }
  flush();
  const cues = groups.map((group, index) => {
    const text = captionText(group), lines = layoutCaption(group.map(row => row.text)), characters = Array.from(text).length;
    const start = group[0].start, spokenEnd = group.at(-1).end, nextStart = groups[index + 1]?.[0].start ?? Infinity;
    if (!(spokenEnd - start > 0)) throw new Error("caption cue has no readable duration");
    const end = Math.max(spokenEnd, Math.min(start + characters / CAPTION_MAX_CPS, spokenEnd + CAPTION_LINGER_SEC, nextStart, start + CAPTION_MAX_DURATION_SEC));
    const duration = end - start, cps = characters / duration;
    if (cps > CAPTION_HARD_MAX_CPS + 1e-6) throw new Error(`caption cue exceeds ${CAPTION_HARD_MAX_CPS} characters per second (${cps.toFixed(2)} cps): ${text}`);
    if (duration > CAPTION_MAX_DURATION_SEC + 1e-6) throw new Error("caption cue exceeds six seconds");
    return { start, end, text: lines.join("\n"), charactersPerSecond: Number(cps.toFixed(2)), wordCount: group.length };
  });
  for (let index = 1; index < cues.length; index += 1) {
    if (cues[index].start < cues[index - 1].end) throw new Error(`caption cues overlap at cue ${index + 1}`);
  }
  return cues;
}

function formatTimestamp(seconds, separator) {
  const totalMs = Math.max(0, Math.round(Number(seconds) * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}${separator}${String(ms).padStart(3, "0")}`;
}

export function buildCaptionPackage({ alignment, scriptText } = {}) {
  const heard = timedWordsFromAlignment(alignment);
  const accuracy = validateScriptAccuracy(heard, scriptText);
  const { words, differences } = scriptTimedWords(heard, scriptText);
  const cues = wrapTimedWords(words);
  if (!cues.length) throw new Error("caption compiler emitted no cues");
  const srt = `${cues.map((cue, index) => `${index + 1}\n${formatTimestamp(cue.start, ",")} --> ${formatTimestamp(cue.end, ",")}\n${cue.text}\n`).join("\n")}`;
  const vtt = `WEBVTT\n\n${cues.map(cue => `${formatTimestamp(cue.start, ".")} --> ${formatTimestamp(cue.end, ".")}\n${cue.text}\n`).join("\n")}`;
  return {
    schemaVersion: 1,
    timingSource: "attested-word-timings",
    textSource: "script",
    recogniserDifferences: { count: differences.length, rows: differences.slice(0, 200) },
    captionRules: { linesMax: 2, charactersPerLineMax: CAPTION_MAX_LINE, targetCps: [15, CAPTION_MAX_CPS], hardMaxCps: CAPTION_HARD_MAX_CPS, lingerSec: CAPTION_LINGER_SEC, punctuationNormalized: true, overlapChecked: true },
    readingSpeedExceptions: cues.filter(cue => cue.charactersPerSecond > CAPTION_MAX_CPS).map(cue => ({ start: cue.start, charactersPerSecond: cue.charactersPerSecond, text: cue.text })),
    accuracy,
    cueCount: cues.length,
    averageCps: Number((cues.reduce((sum, cue) => sum + cue.charactersPerSecond, 0) / cues.length).toFixed(2)),
    cues,
    srt,
    vtt,
  };
}

const chapterLabel = row => clean(row?.title || row?.label || row?.id).replace(/[\r\n]+/g, " ");
const displayChapterTime = seconds => {
  const whole = Math.floor(seconds + 1e-6), hours = Math.floor(whole / 3600), minutes = Math.floor((whole % 3600) / 60), secs = whole % 60;
  return `${hours ? `${hours}:` : ""}${String(minutes).padStart(hours ? 2 : 1, "0")}:${String(secs).padStart(2, "0")}`;
};

export function buildYouTubeChapters({ renderedChapters } = {}) {
  if (!Array.isArray(renderedChapters) || !renderedChapters.length) throw new Error("rendered chapter records are required");
  const segments = renderedChapters.map(row => {
    const durationSec = Number(row?.durationSec);
    const title = chapterLabel(row);
    if (!title || !Number.isFinite(durationSec) || durationSec <= 0) throw new Error("rendered chapter needs a title and positive measured duration");
    return { id: clean(row.id), title, durationSec };
  });
  const groups = [];
  let pending = null;
  for (const segment of segments) {
    if (!pending) {
      const startSec = groups.length ? groups.at(-1).endSec : 0;
      pending = { startSec, endSec: startSec, title: segment.title, sourceIds: [] };
    }
    pending.sourceIds.push(segment.id);
    pending.endSec += segment.durationSec;
    if (pending.endSec - pending.startSec >= 10) { groups.push(pending); pending = null; }
  }
  if (pending) {
    if (!groups.length) throw new Error("episode is too short to form a valid YouTube chapter");
    groups.at(-1).endSec += pending.endSec - pending.startSec;
    groups.at(-1).sourceIds.push(...pending.sourceIds);
  }
  const chapters = groups.map((row, index) => ({
    index: index + 1,
    title: row.title,
    startSec: Number(row.startSec.toFixed(3)),
    endSec: Number(row.endSec.toFixed(3)),
    timestamp: displayChapterTime(row.startSec),
    sourceChapterIds: row.sourceIds,
  }));
  if (chapters[0].startSec !== 0 || chapters[0].timestamp !== "0:00") throw new Error("first YouTube chapter must start at 0:00");
  for (let index = 1; index < chapters.length; index += 1) {
    if (chapters[index].startSec - chapters[index - 1].startSec < 10) throw new Error("YouTube chapter starts must be at least ten seconds apart");
  }
  if (chapters.some(row => !row.title)) throw new Error("YouTube chapter title is empty");
  return { schemaVersion: 1, totalDurationSec: Number(segments.reduce((sum, row) => sum + row.durationSec, 0).toFixed(3)), chapters };
}

export function buildEndScreenPlan({ episode, finalSha256, durationSec, chapters } = {}) {
  const duration = Number(durationSec);
  if (!Number.isFinite(duration) || duration < 20) throw new Error("final video must provide a full twenty-second end-screen window");
  const cards = (chapters || []).filter(row => Number(row.startSec) > 0 && Number(row.startSec) + 15 < duration - 20).slice(0, 4);
  return {
    schemaVersion: 1,
    episode,
    finalSha256,
    durationSec: Number(duration.toFixed(3)),
    window: { startSec: Number((duration - 20).toFixed(3)), endSec: Number(duration.toFixed(3)), durationSec: 20 },
    reservedSlots: [
      { slot: "subscribe", x: 0.06, y: 0.3, width: 0.28, height: 0.4 },
      { slot: "watch-next", x: 0.54, y: 0.2, width: 0.4, height: 0.55 },
    ],
    cardsPlan: {
      status: cards.length ? "destination-binding-required" : "no-eligible-chapter-anchor",
      destinationBindingRequired: true,
      recommended: cards.map(row => ({ atSec: Number((row.startSec + 15).toFixed(3)), anchorChapter: row.title, targetType: "video-or-playlist", destinationId: null })),
    },
    safeZoneVisualReviewRequired: true,
  };
}

const uniqueText = values => [...new Map((Array.isArray(values) ? values : []).map(clean).filter(Boolean).map(value => [value.toLocaleLowerCase(), value])).values()];
const hashtag = value => {
  const words = clean(value).replace(/^#+/, "").match(/[\p{L}\p{N}]+/gu) || [];
  return words.length ? `#${words.join("")}` : "";
};

export function packagingPatternsRelativePath(profile = {}) {
  const nicheId = clean(profile.niche_id);
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(nicheId)) throw new Error("channel profile needs a stable niche_id for proven packaging patterns");
  return `research/channels/${nicheId}/packaging_patterns.json`;
}

export function validatePackagingPatterns(doc, { nicheId } = {}) {
  if (!doc || doc.schemaVersion !== 1 || !clean(doc.nicheId) || (nicheId && doc.nicheId !== nicheId) || !measuredDate(doc.measuredAt) || !Array.isArray(doc.patterns) || doc.patterns.length < 3) {
    throw new Error("channel packaging patterns need a current schema, niche, measurement date, and at least three measured patterns");
  }
  const sourceFiles=doc.researchEvidence?.sourceFiles;
  if(!Array.isArray(sourceFiles)||sourceFiles.length<3||sourceFiles.some(row=>!clean(row?.path)||path.isAbsolute(String(row?.path||""))||String(row.path).split(/[\\/]/u).includes("..")||!/^[a-f0-9]{64}$/iu.test(String(row?.sha256||""))))throw new Error("packaging patterns must cite hash-bound competitor, thumbnail, and keyword research files");
  const keywordResearch = doc.keywordResearch;
  if (!measuredDate(keywordResearch?.measuredAt) || !clean(keywordResearch.source) || !Array.isArray(keywordResearch.keywords) || !keywordResearch.keywords.length) {
    throw new Error("packaging patterns need measured channel keyword research");
  }
  const keywordSet = new Set(keywordResearch.keywords.map(row => clean(row?.keyword).toLocaleLowerCase()).filter(Boolean));
  if (!keywordSet.size || keywordResearch.keywords.some(row => !clean(row?.source) || !clean(row?.keyword) || !measuredDate(row?.measuredAt) || !(Number(row?.monthlySearches) > 0 || Number(row?.demandScore) > 0))) throw new Error("every measured keyword needs a source, measurement date, and demand metric");
  const ids = new Set();
  for (const pattern of doc.patterns) {
    if (!/^[a-z0-9][a-z0-9-]*$/u.test(clean(pattern?.id)) || ids.has(pattern.id)) throw new Error("packaging pattern ids must be unique stable identifiers");
    ids.add(pattern.id);
    if (!Array.isArray(pattern.sourceVideos) || !pattern.sourceVideos.length) throw new Error(`packaging pattern ${pattern.id} needs measured outlier source videos`);
    for (const source of pattern.sourceVideos) {
      if (!clean(source?.videoId) || !clean(source?.title) || !clean(source?.channel) || !/^https:\/\//u.test(clean(source?.url)) || !(Number(source.views) > 0) || !(Number(source.outlierScore) >= 2) || !clean(source.baselineType) || !clean(source.metricSource) || !clean(source.evidenceFile) || !measuredDate(source.measuredAt)) {
        throw new Error(`packaging pattern ${pattern.id} has an incomplete measured outlier source`);
      }
    }
    const anatomy = pattern.thumbnailAnatomy;
    if (!anatomy || !["object-hero", "contrast-versus", "text-led-curiosity"].includes(anatomy.composition) ||
        !clean(anatomy.subjectFraming) || !clean(anatomy.subjectScale) || !Number.isInteger(Number(anatomy.textWordCountMax)) || Number(anatomy.textWordCountMax) < 2 || Number(anatomy.textWordCountMax) > 4 ||
        !clean(anatomy.textPlacement) || !clean(anatomy.colourContrast) || !clean(anatomy.focalObject) || !clean(anatomy.emotionStakesCue) || !clean(anatomy.backgroundTreatment)) {
      throw new Error(`packaging pattern ${pattern.id} needs a complete thumbnail anatomy contract`);
    }
    const formula = pattern.titleFormula;
    if (!clean(formula?.id) || !clean(formula?.structure) || !Number.isInteger(Number(formula?.maxCharacters)) || Number(formula.maxCharacters) < 12 || Number(formula.maxCharacters) > 100 ||
        !Array.isArray(formula?.powerWords) || !formula.powerWords.length || formula.powerWords.some(word => !clean(word)) || !clean(formula?.curiosityGap) || !clean(formula?.numberUsage)) {
      throw new Error(`packaging pattern ${pattern.id} needs a bounded, evidenced title formula`);
    }
  }
  return { nicheId: doc.nicheId, patterns: doc.patterns, keywordSet };
}

function validatePatternSources(pattern, sourceVideoIds, label) {
  const allowed = new Set(pattern.sourceVideos.map(row => row.videoId));
  if (!Array.isArray(sourceVideoIds) || !sourceVideoIds.length || sourceVideoIds.some(id => !allowed.has(id))) throw new Error(`${label} must cite source videos from its declared proven pattern`);
}

export function validatePatternBoundTitles(titleVariants, patternsDoc) {
  const { patterns } = validatePackagingPatterns(patternsDoc);
  const byId = new Map(patterns.map(pattern => [pattern.id, pattern]));
  if (!Array.isArray(titleVariants) || titleVariants.length < 5) throw new Error("five title variants with proven pattern citations are required");
  const rows = titleVariants.slice(0, 5).map((row, index) => {
    const text = clean(typeof row === "string" ? row : row?.text);
    const pattern = byId.get(row?.patternId);
    if (!pattern || row?.formulaId !== pattern.titleFormula.id) throw new Error(`title variant ${index + 1} does not bind a proven title formula`);
    validatePatternSources(pattern, row.sourceVideoIds, `title variant ${index + 1}`);
    if (!text || text.length > pattern.titleFormula.maxCharacters || text.length > 100) throw new Error(`title variant ${index + 1} exceeds its measured formula length`);
    return { text, patternId: pattern.id, formulaId: pattern.titleFormula.id, sourceVideoIds: [...row.sourceVideoIds] };
  });
  if (uniqueText(rows.map(row => row.text)).length !== 5) throw new Error("five distinct proven title variants are required");
  return rows;
}

export function validatePatternBoundThumbnailConcepts(concepts, patternsDoc) {
  const { patterns } = validatePackagingPatterns(patternsDoc);
  const byId = new Map(patterns.map(pattern => [pattern.id, pattern]));
  if (!Array.isArray(concepts) || concepts.length !== 3 || new Set(concepts.map(row => row?.concept)).size !== 3) throw new Error("three distinct pattern-backed thumbnail concepts are required");
  return concepts.map((row, index) => {
    const pattern = byId.get(row?.patternId);
    if (!pattern || row.concept !== pattern.thumbnailAnatomy.composition) throw new Error(`thumbnail concept ${index + 1} does not instantiate its proven anatomy`);
    validatePatternSources(pattern, row.sourceVideoIds, `thumbnail concept ${index + 1}`);
    const textWords = clean(row.thumbnailCopy).split(/\s+/u).filter(Boolean).length;
    if (!row.heroAsset || textWords < 2 || textWords > pattern.thumbnailAnatomy.textWordCountMax) throw new Error(`thumbnail concept ${index + 1} does not fit the proven copy and hero anatomy`);
    return { ...row, patternAnatomy: { ...pattern.thumbnailAnatomy }, patternSourceVideoIds: [...row.sourceVideoIds] };
  });
}

export function buildYouTubeMetadata({ episode, finalSha256, draft, locale, chapters, thumbnailManifest, credits = "", sourceRecords = [], audioCredits = [], dataCredits = [], burnedInCaptions = false, keyTermEmphasis = "technical-lower-third", compliance } = {}) {
  if (!compliance?.policy || typeof compliance.policy.audience?.madeForKids !== "boolean" || !compliance.synthetic ||
      typeof compliance.synthetic.containsSyntheticMedia !== "boolean" || !Array.isArray(compliance.synthetic.descriptionLines)) {
    throw Object.assign(new Error("YouTube metadata requires the locked platform compliance policy and synthetic disclosure"), {code: "PLATFORM_COMPLIANCE_MISSING"});
  }
  if (!draft || typeof draft !== "object") throw new Error("YouTube metadata draft is required");
  const patternsDoc = draft.packagingPatterns;
  const { keywordSet } = validatePackagingPatterns(patternsDoc, { nicheId: patternsDoc?.nicheId });
  const description = clean(draft.description).split(/##\s*Sources\s*&\s*credits\b/iu, 1)[0].trim();
  const language = clean(draft.locale || locale);
  const tags = uniqueText(draft.tags);
  const rawHashtags = Array.isArray(draft.hashtags) && draft.hashtags.length ? draft.hashtags : tags.slice(0, 3).map(hashtag);
  const hashtags = uniqueText(rawHashtags.map(hashtag));
  const titleVariants = validatePatternBoundTitles(draft.titleVariants, patternsDoc);
  if (!description || description.length < 40) throw new Error("YouTube description must contain at least 40 supported characters");
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(language)) throw new Error("YouTube metadata needs an explicit BCP-47 language/locale from the draft or channel profile");
  if (!tags.length || !hashtags.length) throw new Error("YouTube metadata needs at least one tag and one hashtag");
  if (tags.some(tag => !keywordSet.has(tag.toLocaleLowerCase())) || ![...keywordSet].some(keyword => description.toLocaleLowerCase().includes(keyword))) throw new Error("SEO metadata must use channel-measured keywords");
  const measuredHashtags = new Set([...keywordSet].map(value => hashtag(value).toLocaleLowerCase()));
  if (hashtags.some(tag => !measuredHashtags.has(tag.toLocaleLowerCase()))) throw new Error("YouTube hashtags must come from channel-measured keyword research");
  const thumbnailRows = thumbnailManifest?.thumbnails || [];
  if (thumbnailRows.length !== 3 || new Set(thumbnailRows.map(row => row.concept)).size !== 3) throw new Error("SEO metadata must bind the three distinct packaged thumbnail concepts");
  for (const row of thumbnailRows) {
    const pattern = patternsDoc.patterns.find(candidate => candidate.id === row.patternId);
    if (!pattern || row.concept !== pattern.thumbnailAnatomy.composition || JSON.stringify(row.patternAnatomy) !== JSON.stringify(pattern.thumbnailAnatomy) ||
        !Array.isArray(row.sourceVideoIds) || !row.sourceVideoIds.length || row.sourceVideoIds.some(id => !pattern.sourceVideos.some(source => source.videoId === id))) {
      throw new Error("thumbnail metadata must cite a proven pattern and match its measured anatomy");
    }
  }
  const chapterLines = chapters.chapters.map(row => `${row.timestamp} ${row.title}`);
  const creditBlock = String(credits ?? "").trim();
  const disclosureLines = compliance.synthetic.descriptionLines.map(value => String(value).trim()).filter(Boolean);
  const disclosureParagraph = disclosureLines.length ? `Disclosure\n${disclosureLines.join("\n")}` : "";
  const descriptionBase = `${description}\n\nChapters\n${chapterLines.join("\n")}${disclosureParagraph ? `\n\n${disclosureParagraph}` : ""}${creditBlock ? `\n\n${creditBlock}` : ""}`;
  const fittedCredits = fitSourcesCreditsToDescription({prefix:descriptionBase,records:sourceRecords,audioCredits,dataCredits,maxChars:5000});
  const descriptionWithChapters = fittedCredits.description;
  return {
    schemaVersion: 1,
    episode,
    finalSha256,
    language,
    locale: language,
    titleVariants,
    description: descriptionWithChapters,
    status: {containsSyntheticMedia: compliance.synthetic.containsSyntheticMedia, selfDeclaredMadeForKids: compliance.policy.audience.madeForKids},
    sourceCredits: {includedCount:fittedCredits.includedCount,overflowCount:fittedCredits.overflowCount,maxChars:fittedCredits.maxChars,pinnedCommentDraft:fittedCredits.pinnedComment},
    tags,
    hashtags,
    chapters: chapters.chapters,
    packagingPatterns: thumbnailManifest.packagingPatterns,
    thumbnailVariants: (thumbnailManifest?.thumbnails || []).map(row => ({ variantId: row.variantId, concept: row.concept, path: row.path, sha256: row.sha256, patternId: row.patternId, sourceVideoIds: row.patternSourceVideoIds })),
    captionDelivery: { srt: true, vtt: true, burnedInCaptions: burnedInCaptions === true, keyTermEmphasis: clean(keyTermEmphasis) || "technical-lower-third" },
  };
}

const rightsEvidence = record => record?.rightsEvidence || record?.licenseEvidence || record?.provenance?.rightsEvidence || record?.provenance?.reason || null;

export function buildDeliveryRightsPacket({ episode, finalSha256, clipRecords = [], musicManifest = {}, sfxManifest = {}, ambienceManifest = {}, dataItems = [], mixAttestation = {}, manifestBindings = [] } = {}) {
  const assets = [];
  for (const record of clipRecords) {
    const rightsBasis = record.rightsBasis || null;
    const sourceUrl = record.source?.url || null;
    const status = rightsBasis === "fair-use-assessed" ? "human-review-required" : rightsBasis && rightsEvidence(record) ? "recorded" : "review-required";
    assets.push({
      id: record.id,
      class: record.mediaType || "visual-clip",
      title: record.source?.title || record.id,
      creator: record.source?.owner || null,
      sourceUrl,
      file: record.localMedia?.file || null,
      sha256: record.localMedia?.sha256 || null,
      rightsBasis,
      rightsEvidence: rightsEvidence(record),
      attribution: record.credit?.text || null,
      use: record.used || null,
      attributionIsPermission: false,
      status,
      ...(status !== "recorded" ? {reason: record.rightsReviewReason || (status === "human-review-required" ? "Fair use requires human review before upload." : "Rights evidence needs confirmation before upload.")} : {}),
    });
  }
  const audioClass = (cue, fallback) => [cue?.class, cue?.kind, cue?.type].some(value => ["ambience", "ambient"].includes(String(value || "").toLowerCase())) ? "ambience" : fallback;
  const audioCues = [
    ...(Array.isArray(musicManifest.cues) ? musicManifest.cues.map(row => ({ ...row, class: audioClass(row, "music") })) : []),
    ...(Array.isArray(sfxManifest.cues) ? sfxManifest.cues.map(row => ({ ...row, class: audioClass(row, "sound-effect") })) : []),
    ...(Array.isArray(ambienceManifest.cues) ? ambienceManifest.cues.map(row => ({ ...row, class: "ambience" })) : []),
    ...(Array.isArray(ambienceManifest.beds) ? ambienceManifest.beds.map(row => ({ ...row, class: "ambience" })) : []),
  ];
  for (const cue of audioCues) {
    const mixUse = (mixAttestation.files || []).find(row => row.cueId === cue.id || row.cueId === cue.name || row.id === cue.id);
    const rightsBasis = cue.rights?.basis || cue.rightsBasis || cue.license || cue.licence || (cue.rights?.provider || cue.provider || cue.provenance?.provider ? "generated" : null);
    const sourceUrl = cue.sourceUrl || cue.source_url || cue.recordUrl || cue.provenance?.sourcePageUrl || cue.provenance?.rightsUri || null;
    const hasEvidence = Boolean(rightsEvidence(cue) || sourceUrl || ((cue.rights?.provider || cue.provider || cue.provenance?.provider) && (cue.rights?.model || cue.model || cue.provenance?.model) && (cue.rights?.requestId || cue.requestId || cue.provenance?.requestId)));
    const status = cue.rightsStatus || (rightsBasis && hasEvidence ? "recorded" : "review-required");
    assets.push({
      id: String(cue.id || cue.name || "audio-cue"),
      class: cue.class,
      title: clean(cue.title || cue.name || cue.id),
      creator: cue.creator || cue.author || cue.provider || null,
      sourceUrl,
      file: mixUse?.path || cue.file || cue.path || null,
      sha256: mixUse?.sha256 || cue.sha256 || cue.fileSha256 || null,
      rightsBasis,
      rightsEvidence: rightsEvidence(cue),
      attribution: cue.attribution || cue.credit || null,
      provider: cue.rights?.provider || cue.provider || cue.provenance?.provider || null,
      model: cue.rights?.model || cue.model || cue.provenance?.model || null,
      requestId: cue.rights?.requestId || cue.requestId || cue.provenance?.requestId || null,
      derivative: Boolean(cue.derivative || cue.upscaled || cue.stemOf),
      status,
      ...(status !== "recorded" ? {reason: cue.rightsReason || cue.reviewReason || "Audio rights evidence needs confirmation before upload."} : {}),
    });
  }
  for (const [index, sourceItem] of (Array.isArray(dataItems) ? dataItems : []).entries()) {
    const item = sourceItem && typeof sourceItem === "object" ? sourceItem : {};
    const id = String(item.id || item.valueId || item.title || `data-item-${index + 1}`);
    const rightsBasis = item.rightsBasis || item.rights?.basis || item.rights?.license || item.license || item.licence || null;
    const sourceUrl = item.sourceUrl || item.provenance?.sourceUrl || item.rights?.evidenceUri || item.url || item.evidenceUri || null;
    const rightsEvidenceValue = item.rightsEvidence || item.rights?.statement || item.evidence || null;
    const suppliedRightsStatus = item.rightsStatus || (!item.valueId && !item.dataKind ? item.status : null);
    const status = suppliedRightsStatus || (rightsBasis && (rightsEvidenceValue || sourceUrl) ? "recorded" : "review-required");
    assets.push({
      id,
      class: "data",
      title: clean(item.title || item.label || id),
      creator: item.creator || item.attribution || null,
      sourceUrl,
      rightsBasis,
      rightsEvidence: rightsEvidenceValue,
      attribution: item.attribution || item.credit || null,
      status,
      ...(status !== "recorded" ? {reason: item.reason || item.reviewReason || "Data rights evidence needs confirmation before upload."} : {}),
    });
  }
  const coveredMixUses = new Set();
  for (const cue of audioCues) {
    const mixUse = (mixAttestation.files || []).find(row => row.cueId === cue.id || row.cueId === cue.name || row.id === cue.id);
    if (mixUse) coveredMixUses.add(mixUse);
  }
  for (const mixUse of Array.isArray(mixAttestation.files) ? mixAttestation.files : []) {
    if (coveredMixUses.has(mixUse)) continue;
    const rightsBasis = mixUse.rights?.basis || mixUse.rightsBasis || mixUse.license || mixUse.licence || null;
    const sourceUrl = mixUse.sourceUrl || mixUse.source_url || mixUse.recordUrl || mixUse.rights?.evidenceUri || mixUse.provenance?.sourcePageUrl || mixUse.provenance?.rightsUri || null;
    const status = mixUse.rightsStatus || (rightsBasis && (rightsEvidence(mixUse) || sourceUrl) ? "recorded" : "review-required");
    const kind = String(mixUse.class || mixUse.kind || mixUse.type || "").toLowerCase();
    const assetClass = ["ambience", "ambient"].includes(kind) ? "ambience" : kind === "music" ? "music" : ["sfx", "sound-effect"].includes(kind) ? "sound-effect" : "unmatched-mix-asset";
    assets.push({
      id: String(mixUse.id || mixUse.cueId || mixUse.path || "unmatched-mix-asset"),
      class: assetClass,
      title: clean(mixUse.title || mixUse.path || mixUse.id),
      creator: mixUse.creator || mixUse.provider || null,
      sourceUrl,
      file: mixUse.path || null,
      sha256: mixUse.sha256 || null,
      rightsBasis,
      rightsEvidence: rightsEvidence(mixUse),
      attributionIsPermission: false,
      status,
      ...(status !== "recorded" ? {reason: mixUse.rightsReason || mixUse.reviewReason || "The mixed audio file has no matched cue-level rights record."} : {}),
    });
  }
  const unresolved = assets.filter(row => row.status !== "recorded").map(row => row.id);
  return {
    schemaVersion: 1,
    episode,
    finalSha256,
    status: unresolved.length ? "human-review-required" : "evidence-recorded",
    publishable: unresolved.length === 0,
    attributionIsPermission: false,
    assets,
    unresolvedAssetIds: unresolved,
    manifestBindings,
    audioSourceFileCount: Array.isArray(mixAttestation.files) ? mixAttestation.files.length : 0,
    notice: "This packet records supplied rights and attribution evidence; it does not grant rights or convert attribution into permission.",
  };
}

const DELIVERY_RIGHTS_STATUSES = new Set(["recorded", "review-required", "human-review-required"]);
const MISSING_RIGHTS_BASES = new Set(["", "unknown", "unresolved", "none", "not provided", "not-recorded", "review-required", "human-review-required"]);
const hasRightsSourceUrl = value => /^https?:\/\/\S+$/iu.test(clean(value));

/** Fail P12 when an item has no identifiable rights basis or a malformed ledger state. */
export function validateDeliveryRightsPacket(packet) {
  const assets = packet?.assets;
  if (!Array.isArray(assets)) throw Object.assign(new Error("P12 rights rejected: rights packet assets are missing"), {code: "RIGHTS_REJECT"});
  const failures = [];
  for (const [index, row] of assets.entries()) {
    const id = clean(row?.id || row?.title) || `rights-item-${index + 1}`;
    const problems = [];
    if (!DELIVERY_RIGHTS_STATUSES.has(row?.status)) problems.push(`status ${row?.status == null || row.status === "" ? "is missing" : `is unknown (${row.status})`}`);
    const basis = clean(row?.rightsBasis).toLowerCase();
    if (MISSING_RIGHTS_BASES.has(basis)) problems.push("licence basis is missing or unknown");
    const generatedReceipt = clean(row?.provider) && clean(row?.model) && clean(row?.requestId);
    if (row?.status === "recorded" && !clean(row?.rightsEvidence) && !hasRightsSourceUrl(row?.sourceUrl) && !generatedReceipt) problems.push("recorded rights evidence, source URL, and generation receipt are missing");
    if (["review-required", "human-review-required"].includes(row?.status)) {
      if (!clean(row?.reason)) problems.push("review reason is missing");
      if (!hasRightsSourceUrl(row?.sourceUrl)) problems.push("source URL is missing or invalid");
    }
    if (problems.length) failures.push(`${id}: ${problems.join(", ")}`);
  }
  if (failures.length) throw Object.assign(new Error(`P12 rights rejected: ${failures.join("; ")}`), {code: "RIGHTS_REJECT"});
  return packet;
}

export function formatDeliveryRightsMarkdown(packet) {
  const rows = packet.assets.length
    ? packet.assets.map(row => `| ${row.class} | ${row.id} | ${row.title || ""} | ${row.rightsBasis || "unresolved"} | ${row.attribution || row.creator || "unresolved"} | ${row.status} |`)
    : ["| none | none | No third-party assets recorded | none | none | recorded |"];
  return [
    `# ${packet.episode} — Delivery rights and attribution packet`,
    "",
    `Final media SHA-256: \`${packet.finalSha256}\`  `,
    `Status: **${packet.status}**  `,
    `Publishable from recorded rights: **${packet.publishable ? "yes" : "no — review required"}**`,
    "",
    packet.notice,
    "",
    "| Class | Asset ID | Title | Rights basis | Attribution / creator | Status |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    packet.unresolvedAssetIds.length ? `Human review required for: ${packet.unresolvedAssetIds.join(", ")}` : "No unresolved asset rights records.",
    "",
  ].join("\n");
}
