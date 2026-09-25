import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { readSotPolicy } from "./sot_plan.mjs";
import { extractSotSection } from "./sot_extract.mjs";

export function buildAssemblyAiNavigationOptions({sourceType = "source-interview", speakerLabels = false, entityDetection = false, keyPhrases = false} = {}) {
  if (!["source-interview", "source-audio", "credited-excerpt"].includes(sourceType)) throw new Error("AssemblyAI navigation metadata is limited to source/interview audio; narration is excluded");
  return {
    ...(speakerLabels ? {speaker_labels: true} : {}),
    ...(entityDetection ? {entity_detection: true} : {}),
    ...(keyPhrases ? {auto_highlights: true} : {}),
  };
}

export function buildAssemblyAiNavigationCliArgs({file, outputDir, sourceType = "source-interview", navigationMetadata = {}} = {}) {
  const options = buildAssemblyAiNavigationOptions({sourceType, ...navigationMetadata});
  if (!file || !outputDir || !Object.values(options).some(Boolean)) throw new Error("AssemblyAI source navigation requires a file, explicit outputDir, and at least one opt-in feature");
  const args = [String(file), "--source-interview-navigation", "--output_dir", String(outputDir)];
  if (options.speaker_labels) args.push("--speaker-labels");
  if (options.entity_detection) args.push("--entity-detection");
  if (options.auto_highlights) args.push("--key-phrases");
  return args;
}

export async function transcribeSourceInterviewNavigation({file, outputDir, sourceType = "source-interview", navigationMetadata = {}, root = process.cwd(), runner = spawnSync} = {}) {
  const args = buildAssemblyAiNavigationCliArgs({file, outputDir, sourceType, navigationMetadata});
  const cli = path.join(root, "build", "tools", "transcribe_aai.mjs");
  const result = runner(process.execPath, [cli, ...args], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, timeout: 15 * 60 * 1000});
  if (result.status !== 0) {
    const error = new Error(`AssemblyAI source navigation adapter failed: ${String(result.stderr || result.error?.message || "unknown error").slice(0, 1200)}`);
    error.code = "ASSEMBLYAI_SOURCE_NAVIGATION_FAILED";
    throw error;
  }
  const navigationFile = path.join(outputDir, `${path.basename(file, path.extname(file))}.navigation.json`);
  const navigation = JSON.parse(fs.readFileSync(navigationFile, "utf8"));
  if (navigation?.kind !== "source-audio-navigation-metadata" || navigation.navigationOnly !== true) throw new Error("AssemblyAI returned a non-navigation transcript for source-audio metadata");
  return navigation;
}

export function normalizeTranscriptTokens(text) {
  return String(text || "").toLocaleLowerCase("en").replaceAll("\u2019", "'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];
}

export function buildSotSearchQuery({ quoteText, speaker, event, sourceHint = "" } = {}) {
  const quote = String(quoteText || "").replace(/[\r\n]+/g, " ").replaceAll('"', "").trim();
  const words = quote.split(/\s+/).slice(0, 18).join(" ");
  return [words ? '"' + words + '"' : "", speaker, event, sourceHint].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

export function buildCaptionFetchArgs({ videoUrl, outputTemplate, language = "en.*", downloadPolicy = readSotPolicy().download } = {}) {
  if (!/^https:\/\/(www\.)?youtube\.com\/|^https:\/\/youtu\.be\//i.test(String(videoUrl || ""))) {
    throw new Error("caption fetch requires a public YouTube URL");
  }
  if (!outputTemplate) throw new Error("caption fetch requires an output template");
  return [
    "--ignore-config", "--no-warnings", "--skip-download", "--write-subs", "--write-auto-subs",
    "--sleep-requests", String(downloadPolicy.sleepRequestsSeconds), "--sleep-interval", String(downloadPolicy.sleepIntervalSeconds),
    "--max-sleep-interval", String(downloadPolicy.maxSleepIntervalSeconds), "--retries", "0", "--extractor-retries", "0",
    "--sub-langs", language, "--sub-format", "json3/vtt", "--output", outputTemplate,
    "--no-playlist", videoUrl,
  ];
}

function editDistance(a, b) {
  let prior = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, prior[j] + 1, prior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prior = next;
  }
  return prior[b.length];
}

export function parseJson3Captions(source) {
  const doc = typeof source === "string" ? JSON.parse(source) : source;
  const words = [];
  for (const event of doc.events || []) {
    const start = Number(event.tStartMs) / 1000;
    const segs = event.segs || [];
    if (!Number.isFinite(start) || !segs.length) continue;
    const duration = Number(event.dDurationMs || 0) / 1000;
    const rows = segs.map(seg => {
      const text = String(seg.utf8 || "").trim();
      const tokens = normalizeTranscriptTokens(text);
      const offset = Number(seg.tOffsetMs || 0) / 1000;
      const begin = start + offset;
      const segmentDuration = Number(seg.dDurationMs || 0) / 1000;
      return { tokens, begin, explicitEnd: segmentDuration > 0 ? begin + segmentDuration : null };
    }).filter(row => row.tokens.length && Number.isFinite(row.begin));
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const nextBegin = rows.slice(index + 1).find(next => next.begin > row.begin + 0.005)?.begin;
      const eventEnd = duration > 0 ? start + duration : null;
      const inferredEnd = nextBegin ?? (eventEnd > row.begin ? eventEnd : row.begin + 0.22);
      const end = row.explicitEnd ?? inferredEnd;
      if (!row.tokens.length || end <= row.begin) continue;
      const timing = row.explicitEnd
        ? (row.tokens.length > 1 ? "estimated-within-caption-segment" : "caption-word")
        : (nextBegin ? "caption-word-start-inferred-end" : "caption-event-end-inferred");
      const span = Math.max(0.08, end - row.begin);
      const tokenWeight = row.tokens.map(token => Math.max(1, token.length));
      const totalWeight = tokenWeight.reduce((sum, value) => sum + value, 0);
      let tokenStart = row.begin;
      row.tokens.forEach((token, tokenIndex) => {
        const tokenEnd = tokenIndex === row.tokens.length - 1 ? end : tokenStart + span * tokenWeight[tokenIndex] / totalWeight;
        words.push({ word: token, start: tokenStart, end: tokenEnd, timing: row.tokens.length > 1 ? "estimated-within-caption-segment" : timing });
        tokenStart = tokenEnd;
      });
    }
  }
  words.sort((a, b) => a.start - b.start);
  for (let index = 0; index < words.length; index += 1) {
    const row = words[index];
    if (!String(row.timing).includes("inferred")) continue;
    const next = words.slice(index + 1).find(candidate => candidate.start > row.start + 0.005);
    if (next && row.end > next.start) row.end = next.start;
    else if (!next) row.end = Math.min(row.end, row.start + Math.min(0.8, Math.max(0.16, String(row.word).length * 0.06)));
    if (row.end <= row.start) row.end = row.start + 0.08;
  }
  return words;
}

export function parseVttCaptions(source) {
  const text = String(source || "").replace(/^\uFEFF/, "");
  const words = [];
  const cues = text.split(/\r?\n\r?\n/);
  for (const cue of cues) {
    const lines = cue.split(/\r?\n/).map(line => line.trim());
    const timingIndex = lines.findIndex(line => line.includes("-->"));
    if (timingIndex < 0) continue;
    const match = lines[timingIndex].match(/(\d{2}:)?(\d{2}):(\d{2})[.,](\d{3})\s+-->\s+(\d{2}:)?(\d{2}):(\d{2})[.,](\d{3})/);
    if (!match) continue;
    const time = (hours, minutes, seconds, millis) =>
      (Number(hours || 0) * 3600) + (Number(minutes) * 60) + Number(seconds) + (Number(millis) / 1000);
    const start = time(match[1] ? match[1].slice(0, 2) : 0, match[2], match[3], match[4]);
    const end = time(match[5] ? match[5].slice(0, 2) : 0, match[6], match[7], match[8]);
    const tokens = normalizeTranscriptTokens(lines.slice(timingIndex + 1).join(" "));
    if (!tokens.length || end <= start) continue;
    const step = (end - start) / tokens.length;
    tokens.forEach((word, index) => words.push({ word, start: start + step * index, end: start + step * (index + 1), timing: "estimated-within-vtt-cue" }));
  }
  return words;
}

function scoreWindow(expected, actual) {
  return 1 - editDistance(expected, actual) / Math.max(expected.length, actual.length, 1);
}

export function matchTranscriptQuote({ quoteText, words, minimumScore = 0.78, paddingSeconds = 0.25 } = {}) {
  const expected = normalizeTranscriptTokens(quoteText);
  if (!expected.length) return { status: "no-match", reason: "empty-quote", score: 0 };
  if (!Array.isArray(words) || !words.length) return { status: "no-match", reason: "transcript-empty", score: 0 };
  if (!Number.isFinite(Number(minimumScore)) || Number(minimumScore) < 0.5 || Number(minimumScore) > 1 ||
      !Number.isFinite(Number(paddingSeconds)) || Number(paddingSeconds) < 0 || Number(paddingSeconds) > 2) {
    return { status: "no-match", reason: "match-policy-invalid", score: 0 };
  }
  if (words.length > 50_000 || expected.length > 120) return { status: "no-match", reason: "transcript-window-over-policy-limit", score: 0 };
  let best = null;
  const minLength = Math.max(1, Math.floor(expected.length * 0.72));
  const maxLength = Math.ceil(expected.length * 1.32);
  for (let start = 0; start < words.length; start++) {
    for (let length = minLength; length <= maxLength && start + length <= words.length; length++) {
      const actual = words.slice(start, start + length).map(row => normalizeTranscriptTokens(row.word || row.text || "")).flat();
      if (!actual.length) continue;
      const score = scoreWindow(expected, actual);
      if (!best || score > best.score) best = { start, length, score, actual };
    }
  }
  if (!best || best.score < minimumScore) {
    return { status: "no-match", reason: "quote-below-threshold", score: best?.score || 0, threshold: minimumScore };
  }
  const first = words[best.start], last = words[best.start + best.length - 1];
  const start = Math.max(0, Number(first.start) - paddingSeconds);
  const end = Number(last.end) + paddingSeconds;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return { status: "no-match", reason: "invalid-caption-timing", score: best.score };
  return {
    status: "matched", score: best.score, threshold: minimumScore,
    startSec: start, endSec: end,
    quoteStartSec: Number(first.start), quoteEndSec: Number(last.end),
    snapped: { startWord: best.start, endWordExclusive: best.start + best.length },
    matchedText: best.actual.join(" "),
    wordTimings: words.slice(best.start, best.start + best.length),
    timingQuality: words.slice(best.start, best.start + best.length).some(row => /estimated|inferred/.test(row.timing || "")) ? "caption-offset-estimate" : "caption-word",
  };
}

export function matchQuoteFromCaptions({ quoteText, json3 = null, vtt = null, minimumScore, paddingSeconds } = {}) {
  const words = json3 ? parseJson3Captions(json3) : parseVttCaptions(vtt);
  return matchTranscriptQuote({ quoteText, words, minimumScore, paddingSeconds });
}

export async function transcribeArchiveWindow({ file, startSec, endSec, transcriber, sourceType = "source-interview", navigationMetadata = {}, outputDir = null, root = process.cwd(), runner = spawnSync } = {}) {
  if (!file || !(Number(endSec) > Number(startSec))) throw new Error("archive transcription window is invalid");
  const options = buildAssemblyAiNavigationOptions({sourceType, ...navigationMetadata});
  const optedIn = Object.values(options).some(Boolean);
  if (typeof transcriber !== "function" && optedIn && outputDir) {
    const navigation = await transcribeSourceInterviewNavigation({file, outputDir, sourceType, navigationMetadata, root, runner});
    return {...navigation, sourceWindow:{startSec:Number(startSec),endSec:Number(endSec)}};
  }
  if (typeof transcriber !== "function") {
    const error = new Error("archive transcription requires the AssemblyAI adapter seam; no paid call is made by Phase A");
    error.code = "ARCHIVE_TRANSCRIBER_REQUIRED";
    throw error;
  }
  return transcriber({ file, startSec: Number(startSec), endSec: Number(endSec), provider: "assemblyai-v2", purpose: "sot-transcript-match", metadataUse: "navigation-only", ...options });
}

export async function fetchYoutubeCaptions({ videoUrl, outputDir, ytDlpPath = process.env.YT_DLP_PATH || path.join(process.cwd(), "build", "runtime", "bin", "yt-dlp.exe"), runner = spawnSync, cooldownRecorder = null } = {}) {
  if (!outputDir) throw new Error("caption fetch outputDir is required");
  if (typeof cooldownRecorder !== "function") { const error = new Error("YouTube caption lookup requires a persistent cooldown recorder before network dispatch"); error.code = "SOT_COOLDOWN_HANDLER_REQUIRED"; throw error; }
  fs.mkdirSync(outputDir, { recursive: true });
  const outputTemplate = path.join(outputDir, "%(id)s.%(ext)s");
  const args = buildCaptionFetchArgs({ videoUrl, outputTemplate });
  const result = runner(ytDlpPath, args, { encoding: "utf8", windowsHide: true, shell: false, timeout: 120000 });
  if (result.status !== 0) {
    const message = String(result.stderr || result.error?.message || "");
    const error = new Error("YouTube caption fetch failed: " + message);
    const cooldown = /sign in to confirm|not a bot|429|too many requests/i.test(message);
    error.code = cooldown ? "YOUTUBE_COOLDOWN" : "YOUTUBE_CAPTION_FETCH_FAILED";
    if (cooldown) {
      const reason = /429|too many requests/i.test(message) ? "http-429" : "youtube-challenge";
      try { await cooldownRecorder({hostClass: "youtube", sourceUrl: videoUrl, reason, text: message.slice(0, 1200), operation: "caption-lookup"}); }
      catch (cause) { error.code = "SOT_COOLDOWN_PERSIST_FAILED"; error.cause = cause; }
    }
    throw error;
  }
  const files = fs.readdirSync(outputDir).filter(name => /\.(?:json3|vtt)$/i.test(name)).map(name => path.join(outputDir, name));
  const json3 = files.find(file => file.endsWith(".json3"));
  const vtt = files.find(file => file.endsWith(".vtt"));
  if (!json3 && !vtt) return { status: "no-captions", files: [] };
  return { status: "captions", files, json3: json3 ? fs.readFileSync(json3, "utf8") : null, vtt: vtt ? fs.readFileSync(vtt, "utf8") : null };
}

export async function locateSotQuoteAndExtract({videoUrl, quoteText, captionDir, cooldownRecorder, captionFetcher = fetchYoutubeCaptions, extractor = extractSotSection, minimumScore = 0.78, paddingSeconds = 0.25, extractOptions = {}} = {}) {
  const captions = await captionFetcher({videoUrl, outputDir: captionDir, cooldownRecorder});
  if (captions.status !== "captions") return {status: "no-captions", reason: captions.status || "caption-fetch-empty", captions};
  const match = matchQuoteFromCaptions({quoteText, json3: captions.json3, vtt: captions.vtt, minimumScore, paddingSeconds});
  if (match.status !== "matched") return {status: "quote-not-located", match, captions};
  const section = await extractor({...extractOptions, sourceUrl: videoUrl, startSec: match.startSec, endSec: match.endSec, cooldownRecorder});
  return {status: "located-and-extracted", match, section, selection: {kind: "caption-aligned-time-window", startSec: match.startSec, endSec: match.endSec, ytDlpOption: "--download-sections"}};
}
