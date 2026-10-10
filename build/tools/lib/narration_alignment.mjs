import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import * as mediaDurationAdapter from "./media_duration.mjs";
import {renameWithRetry} from "./files.mjs";
import {buildNarrationAlignmentInputFingerprint} from "./stage_input_fingerprint.mjs";

export const NARRATION_ALIGNMENT_SCHEMA_VERSION = "1.0.0";
export const NARRATION_ALIGNMENT_VALIDATOR_ID = "narration-alignment-v1";
export const NARRATION_ALIGNMENT_ARTIFACT_TYPE = "NarrationAlignmentV1";
export const NARRATION_ALIGNMENT_BASENAME = "narration_alignment.v1.json";

const HASH = /^[a-f0-9]{64}$/i;
const COMMIT = /^[a-f0-9]{40,64}$/i;

function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function canonicalHash(value) { return sha256(stable(value)); }
function fileSha256(file) {
  const hash = crypto.createHash("sha256"), fd = fs.openSync(file, "r"), buffer = Buffer.alloc(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytesRead));
  } finally { fs.closeSync(fd); }
  return hash.digest("hex");
}
function mp3SampleRateHz(file) {
  const bytes = fs.readFileSync(file);
  const baseRates = [44100, 48000, 32000];
  for (let index = 0; index + 3 < bytes.length; index++) {
    if (bytes[index] !== 0xff || (bytes[index + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[index + 1] >> 3) & 0x03;
    const layer = (bytes[index + 1] >> 1) & 0x03;
    const bitrateIndex = (bytes[index + 2] >> 4) & 0x0f;
    const sampleRateIndex = (bytes[index + 2] >> 2) & 0x03;
    if (version === 0x01 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 0x0f || sampleRateIndex === 0x03) continue;
    const divisor = version === 0x03 ? 1 : version === 0x02 ? 2 : 4;
    return baseRates[sampleRateIndex] / divisor;
  }
  return null;
}
function normalizedEpisode(value) {
  const episode = String(value || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("episodeId must match EP###");
  return episode;
}
function artifactPath(root, episode) {
  return path.join(path.resolve(root), "videos", normalizedEpisode(episode), "build", "transcript", NARRATION_ALIGNMENT_BASENAME);
}
function transcriptPath(root, episode) {
  return path.join(path.resolve(root), "videos", normalizedEpisode(episode), "build", "transcript", "audio.json");
}
function ensureInside(root, target) {
  const base = path.resolve(root), absolute = path.resolve(target);
  if (absolute !== base && !absolute.startsWith(`${base}${path.sep}`)) throw new Error("retained S05 path escapes project root");
  return absolute;
}
// The running code's own checkout HEAD, the same identity P00 freezes as runConfig.engineCommit (p_stage_runtime).
// A channel's engineRoot pointer names the dev engine repo, whose HEAD moves with every engine commit, so following it
// made every P02 publication fail as "produced by a different engine commit" (2026-10-10, W472 shadow).
function currentEngineCommit(root) {
  const engineRoot = path.resolve(root);
  if (fs.existsSync(path.join(engineRoot, ".git"))) {
    const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false});
    const commit = result.status === 0 ? String(result.stdout || "").trim() : "";
    if (!COMMIT.test(commit)) throw fail("NARRATION_ALIGNMENT_ENGINE_UNAVAILABLE", "current engine commit cannot be resolved");
    return commit.toLowerCase();
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(engineRoot, "build", "gate_manifest.json"), "utf8"));
    if (COMMIT.test(String(manifest.commit || ""))) return String(manifest.commit).toLowerCase();
  } catch {}
  return null;
}
function fail(code, message, details = []) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  return error;
}
function collectAlias(values, label, normalize, errors) {
  const present = values.filter(([, value]) => value !== undefined && value !== null);
  if (!present.length) return undefined;
  const normalized = present.map(([name, value]) => [name, normalize(value, name)]);
  if (normalized.some(([, value]) => value === undefined || value === null || (typeof value === "number" && !Number.isFinite(value)))) {
    errors.push(`${label} contains an invalid alias value`);
    return undefined;
  }
  if (normalized.some(([, value]) => value !== normalized[0][1])) {
    errors.push(`${label} aliases disagree (${normalized.map(([name]) => name).join(", ")})`);
    return undefined;
  }
  return normalized[0][1];
}
function hashAlias(value) { return typeof value === "string" && HASH.test(value) ? value.toLowerCase() : undefined; }
function positiveInteger(value) { return Number.isSafeInteger(value) && value > 0 ? value : undefined; }
function millis(value) { return Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined; }
function segmentedWordRows(transcript) {
  if (!Array.isArray(transcript?.segments)) return null;
  return transcript.segments.flatMap(segment => Array.isArray(segment?.words) ? segment.words : []);
}
function normalizeWord(source, index, errors) {
  if (!isObject(source)) { errors.push(`words[${index}] must be an object`); return null; }
  const text = collectAlias([["text", source.text], ["word", source.word]], `words[${index}].text`, value => typeof value === "string" && value.trim() ? value.trim() : undefined, errors);
  const startMs = collectAlias([
    ["startMs", source.startMs], ["start_ms", source.start_ms], ["start", source.start],
  ], `words[${index}].startMs`, (value, name) => {
    if (!Number.isFinite(value)) return undefined;
    return name === "start" ? millis(value * 1000) : millis(value);
  }, errors);
  const endMs = collectAlias([
    ["endMs", source.endMs], ["end_ms", source.end_ms], ["end", source.end],
  ], `words[${index}].endMs`, (value, name) => {
    if (!Number.isFinite(value)) return undefined;
    return name === "end" ? millis(value * 1000) : millis(value);
  }, errors);
  const measured = source.confidence !== undefined && source.confidence !== null;
  const confidence = measured ? source.confidence : 0;
  if (typeof text !== "string" || !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)
      || typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    errors.push(`words[${index}] requires text, start/end timing, and confidence in the range zero to one`);
    return null;
  }
  const word = {wordId: `w-${String(index + 1).padStart(6, "0")}`, text, startMs, endMs, confidence};
  Object.defineProperty(word, "confidenceSource", {value: measured ? "measured" : "legacy-unmeasured", enumerable: false});
  return word;
}
const fingerprint = ({audio, transcript, chapters, episodeId, engineCommit, words}) => {
  const sourceWords = Array.isArray(transcript?.words) && transcript.words.length ? transcript.words : segmentedWordRows(transcript) || [];
  return buildNarrationAlignmentInputFingerprint({audio, transcript:{transcript, confidenceSources:words.map((word,index)=>({wordId:word.wordId,confidence:word.confidence,confidenceSource:sourceWords[index]?.confidence == null ? "legacy-unmeasured" : "measured"}))}, chapters, episodeId, engineCommit});
};
function normalizeChapter(source, index, errors) {
  if (!isObject(source)) { errors.push(`chapters[${index}] must be an object`); return null; }
  const chapterId = collectAlias([["chapterId", source.chapterId], ["id", source.id]], `chapters[${index}].chapterId`, value => typeof value === "string" && value.trim() ? value.trim() : undefined, errors);
  const startMs = collectAlias([["startMs", source.startMs], ["start", source.start]], `chapters[${index}].startMs`, (value, name) => Number.isFinite(value) ? (name === "start" ? millis(value * 1000) : millis(value)) : undefined, errors);
  const endMs = collectAlias([["endMs", source.endMs], ["end", source.end]], `chapters[${index}].endMs`, (value, name) => Number.isFinite(value) ? (name === "end" ? millis(value * 1000) : millis(value)) : undefined, errors);
  const startWordId = source.startWordId;
  const endWordId = source.endWordId;
  if (typeof chapterId !== "string" || !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)
      || typeof startWordId !== "string" || typeof endWordId !== "string") {
    errors.push(`chapters[${index}] requires chapterId, start/end timing, and start/end word IDs`);
    return null;
  }
  return {chapterId, startMs, endMs, startWordId, endWordId};
}

export {buildNarrationAlignmentInputFingerprint};

/** Validate the strict retained word-alignment artifact. */
export function validateNarrationAlignment(value, context = {}) {
  const errors = [];
  if (!isObject(value)) return {valid: false, errors: ["artifact must be an object"]};
  const topFields = ["artifactType", "schemaVersion", "audio", "words", "chapters", "provenance"];
  for (const field of Object.keys(value)) if (!topFields.includes(field)) errors.push(`unknown artifact field: ${field}`);
  for (const field of topFields) if (!Object.hasOwn(value, field)) errors.push(`missing artifact field: ${field}`);
  if (value.artifactType !== NARRATION_ALIGNMENT_ARTIFACT_TYPE) errors.push("artifactType mismatch");
  if (value.schemaVersion !== NARRATION_ALIGNMENT_SCHEMA_VERSION) errors.push("schemaVersion mismatch");

  const audio = value.audio;
  if (!isObject(audio)) errors.push("audio must be an object");
  else {
    for (const field of Object.keys(audio)) if (!["sha256", "durationMs", "sampleRateHz"].includes(field)) errors.push(`unknown audio field: ${field}`);
    if (!HASH.test(String(audio.sha256 || ""))) errors.push("audio.sha256 must be a SHA-256 hash");
    if (!Number.isSafeInteger(audio.durationMs) || audio.durationMs <= 0) errors.push("audio.durationMs must be a positive integer");
    if (!Number.isSafeInteger(audio.sampleRateHz) || audio.sampleRateHz <= 0) errors.push("audio.sampleRateHz must be a positive integer");
    if (context.expectedAudioHash && String(audio.sha256).toLowerCase() !== String(context.expectedAudioHash).toLowerCase()) errors.push("audio.sha256 does not match expected audio hash");
  }

  const words = value.words;
  const ids = new Set();
  if (!Array.isArray(words) || words.length === 0) errors.push("words must be a non-empty array");
  else {
    let priorEnd = -1;
    words.forEach((word, index) => {
      if (!isObject(word)) { errors.push(`words[${index}] must be an object`); return; }
      for (const field of Object.keys(word)) if (!["wordId", "text", "startMs", "endMs", "confidence"].includes(field)) errors.push(`unknown words[${index}] field: ${field}`);
      if (word.wordId !== `w-${String(index + 1).padStart(6, "0")}`) errors.push(`words[${index}].wordId must be sequential`);
      if (ids.has(word.wordId)) errors.push(`words[${index}].wordId is duplicated`);
      ids.add(word.wordId);
      if (typeof word.text !== "string" || !word.text.trim()) errors.push(`words[${index}].text must be non-empty`);
      if (!Number.isSafeInteger(word.startMs) || word.startMs < 0 || !Number.isSafeInteger(word.endMs) || word.endMs <= word.startMs) errors.push(`words[${index}] has invalid timing`);
      else {
        if (word.startMs < priorEnd) errors.push(`words[${index}] overlaps or reverses the prior word`);
        if (Number.isSafeInteger(audio?.durationMs) && word.endMs > audio.durationMs) errors.push(`words[${index}] exceeds audio duration`);
        priorEnd = word.endMs;
      }
      if (typeof word.confidence !== "number" || !Number.isFinite(word.confidence) || word.confidence < 0 || word.confidence > 1) errors.push(`words[${index}].confidence must be between zero and one`);
      if (word.confidenceSource !== undefined && (!(["measured","legacy-unmeasured"].includes(word.confidenceSource)) || word.confidenceSource === "legacy-unmeasured" && word.confidence !== 0)) errors.push(`words[${index}].confidenceSource is invalid`);
    });
  }

  const chapters = value.chapters;
  if (!Array.isArray(chapters)) errors.push("chapters must be an array");
  else {
    const chapterIds = new Set();
    let priorChapterEnd = -1;
    chapters.forEach((chapter, index) => {
      if (!isObject(chapter)) { errors.push(`chapters[${index}] must be an object`); return; }
      for (const field of Object.keys(chapter)) if (!["chapterId", "startMs", "endMs", "startWordId", "endWordId"].includes(field)) errors.push(`unknown chapters[${index}] field: ${field}`);
      if (typeof chapter.chapterId !== "string" || !chapter.chapterId.trim()) errors.push(`chapters[${index}].chapterId must be non-empty`);
      if (chapterIds.has(chapter.chapterId)) errors.push(`chapters[${index}].chapterId is duplicated`);
      chapterIds.add(chapter.chapterId);
      if (!Number.isSafeInteger(chapter.startMs) || !Number.isSafeInteger(chapter.endMs) || chapter.startMs < 0 || chapter.endMs <= chapter.startMs) errors.push(`chapters[${index}] has invalid timing`);
      else {
        if (chapter.startMs < priorChapterEnd) errors.push(`chapters[${index}] overlaps or reverses the prior chapter`);
        if (Number.isSafeInteger(audio?.durationMs) && chapter.endMs > audio.durationMs) errors.push(`chapters[${index}] exceeds audio duration`);
        priorChapterEnd = chapter.endMs;
      }
      const validWords = Array.isArray(words) ? words : [];
      const startWord = validWords.find(row => row?.wordId === chapter.startWordId);
      const endWord = validWords.find(row => row?.wordId === chapter.endWordId);
      if (!startWord || !endWord) errors.push(`chapters[${index}] references an unknown word ID`);
      else {
        if (chapter.startMs !== startWord.startMs) errors.push(`chapters[${index}].startMs must match its start word`);
        if (chapter.endMs !== endWord.endMs) errors.push(`chapters[${index}].endMs must match its end word`);
        if (validWords.indexOf(startWord) > validWords.indexOf(endWord)) errors.push(`chapters[${index}] word IDs are reversed`);
      }
    });
  }

  const provenance = value.provenance;
  if (!isObject(provenance)) errors.push("provenance must be an object");
  else {
    const fields = ["source", "retained", "sourceArtifactPath", "sourceArtifactHash", "adapter", "adapterVersion", "engineCommit", "inputFingerprint"];
    for (const field of Object.keys(provenance)) if (!fields.includes(field)) errors.push(`unknown provenance field: ${field}`);
    for (const field of fields) if (!Object.hasOwn(provenance, field)) errors.push(`missing provenance field: ${field}`);
    if (provenance.source !== "S05") errors.push("provenance.source must be S05");
    if (provenance.retained !== true) errors.push("provenance.retained must be true");
    if (typeof provenance.sourceArtifactPath !== "string" || !/^videos\/EP\d{3}\/build\/transcript\/audio\.json$/.test(provenance.sourceArtifactPath)) errors.push("provenance.sourceArtifactPath must identify the retained S05 audio.json");
    if (!HASH.test(String(provenance.sourceArtifactHash || ""))) errors.push("provenance.sourceArtifactHash must be a SHA-256 hash");
    if (provenance.adapter !== NARRATION_ALIGNMENT_VALIDATOR_ID) errors.push("provenance.adapter mismatch");
    if (provenance.adapterVersion !== NARRATION_ALIGNMENT_SCHEMA_VERSION) errors.push("provenance.adapterVersion mismatch");
    if (!COMMIT.test(String(provenance.engineCommit || ""))) errors.push("provenance.engineCommit must be a commit hash");
    if (!HASH.test(String(provenance.inputFingerprint || ""))) errors.push("provenance.inputFingerprint must be a SHA-256 hash");
    if (context.episodeId) {
      try { if (provenance.sourceArtifactPath !== `videos/${normalizedEpisode(context.episodeId)}/build/transcript/audio.json`) errors.push("provenance source episode does not match requested episode"); }
      catch (error) { errors.push(error.message); }
    }
  }
  return {valid: errors.length === 0, errors};
}

/** Adapt retained S05 word records into a canonical, sequential NarrationAlignmentV1 artifact. */
export function adaptRetainedS05({transcript, audio, chapters = [], episodeId, engineCommit} = {}) {
  const errors = [];
  if (!isObject(transcript)) throw fail("NARRATION_ALIGNMENT_MISSING", "retained S05 transcript is missing");
  if (Object.hasOwn(transcript, "phonemes") || Object.hasOwn(transcript, "phonemeRecords")) throw fail("NARRATION_ALIGNMENT_SCHEMA", "phoneme records are outside NarrationAlignmentV1");
  if (!isObject(audio)) throw fail("NARRATION_ALIGNMENT_MISSING", "retained S05 audio metadata is missing");
  if (!Array.isArray(chapters)) throw fail("NARRATION_ALIGNMENT_SCHEMA", "chapters must be an array");
  const episode = normalizedEpisode(episodeId);
  if (!COMMIT.test(String(engineCommit || ""))) throw fail("NARRATION_ALIGNMENT_PROVENANCE", "engineCommit must be a commit hash");

  const audioHash = collectAlias([
    ["audio.sha256", audio.sha256], ["transcript.audioSha256", transcript.audioSha256],
    ["transcript.audioHash", transcript.audioHash], ["transcript.audio.sha256", transcript.audio?.sha256],
  ], "audio hash", hashAlias, errors);
  const durationMs = collectAlias([
    ["audio.durationMs", audio.durationMs], ["transcript.durationMs", transcript.durationMs], ["transcript.audioDurationMs", transcript.audioDurationMs],
  ], "audio duration", (value) => Number.isSafeInteger(value) && value > 0 ? value : undefined, errors);
  const sampleRateHz = collectAlias([
    ["audio.sampleRateHz", audio.sampleRateHz], ["audio.sampleRate", audio.sampleRate],
    ["transcript.sampleRateHz", transcript.sampleRateHz], ["transcript.sampleRate", transcript.sampleRate],
  ], "audio sample rate", positiveInteger, errors);
  const nestedWords = segmentedWordRows(transcript);
  const topLevelWords = Array.isArray(transcript.words) ? transcript.words : null;
  const sourceWords = topLevelWords?.length ? topLevelWords : nestedWords || [];
  if (topLevelWords && nestedWords) {
    if (topLevelWords.length !== nestedWords.length) errors.push("transcript.words and transcript.segments[].words aliases disagree in length");
    else {
      topLevelWords.forEach((word, index) => {
        const topNormalized = normalizeWord(word, index, errors);
        const nestedNormalized = normalizeWord(nestedWords[index], index, errors);
        if (JSON.stringify(topNormalized) !== JSON.stringify(nestedNormalized)) errors.push(`transcript word aliases disagree at index ${index}`);
      });
    }
  }
  if (!sourceWords.length) errors.push("retained S05 transcript has no word-level timings");
  const words = sourceWords.map((word, index) => normalizeWord(word, index, errors)).filter(Boolean);
  for (let index = 1; index < words.length; index++) {
    const previous = words[index - 1], current = words[index];
    if (current.startMs < previous.endMs) {
      if (current.startMs < previous.startMs || current.startMs >= previous.endMs) {
        errors.push(`words[${index}] reverses the prior word timing`);
      } else {
        // Retained S05 may contain short overlapping word intervals. Keep every word
        // and its start, while making adjacent intervals valid for downstream gates.
        previous.endMs = current.startMs;
      }
    }
  }
  const normalizedChapters = chapters.map((chapter, index) => normalizeChapter(chapter, index, errors)).filter(Boolean);
  if (errors.length) throw fail("NARRATION_ALIGNMENT_SCHEMA", errors.join("; "), errors);

  const sourceArtifactPath = `videos/${episode}/build/transcript/audio.json`;
  const inputFingerprint = fingerprint({audio: {sha256: audioHash}, transcript, chapters: normalizedChapters, episodeId: episode, engineCommit, words});
  const artifact = {
    artifactType: NARRATION_ALIGNMENT_ARTIFACT_TYPE,
    schemaVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
    audio: {sha256: audioHash, durationMs, sampleRateHz},
    words,
    chapters: normalizedChapters,
    provenance: {
      source: "S05",
      retained: true,
      sourceArtifactPath,
      sourceArtifactHash: canonicalHash(transcript),
      adapter: NARRATION_ALIGNMENT_VALIDATOR_ID,
      adapterVersion: NARRATION_ALIGNMENT_SCHEMA_VERSION,
      engineCommit: engineCommit.toLowerCase(),
      inputFingerprint,
    },
  };
  const validation = validateNarrationAlignment(artifact, {episodeId: episode, expectedAudioHash: audioHash});
  if (!validation.valid) throw fail("NARRATION_ALIGNMENT_SCHEMA", validation.errors.join("; "), validation.errors);
  return artifact;
}

/** Read the retained S05 transcript and its declared audio metadata from an episode tree. */
export function readRetainedS05({root = process.cwd(), episode} = {}) {
  const episodeId = normalizedEpisode(episode);
  const transcriptFile = transcriptPath(root, episodeId);
  if (!fs.existsSync(transcriptFile)) throw fail("NARRATION_ALIGNMENT_MISSING", `retained S05 transcript is missing: ${path.relative(root, transcriptFile).replaceAll("\\", "/")}`);
  let transcript;
  try { transcript = JSON.parse(fs.readFileSync(transcriptFile, "utf8")); }
  catch (error) { throw fail("NARRATION_ALIGNMENT_SCHEMA", `retained S05 transcript is unreadable: ${error.message}`); }
  const metadataErrors = [];
  const intakeBindingFile = path.join(root, "build", "intake", "current_input_binding.json");
  const episodeIntakeFile = path.join(root, "build", "intake", `${episodeId}.json`);
  let intakeBinding, episodeIntake;
  const selfDeclaredFile = typeof transcript?.audioFile === "string" && transcript.audioFile.trim() ? transcript.audioFile : null;
  const selfDeclaredHash = hashAlias(String(transcript?.audioSha256 ?? transcript?.audioHash ?? transcript?.audio?.sha256 ?? "").replace(/^sha256:/, ""));
  if (!fs.existsSync(intakeBindingFile) && !fs.existsSync(episodeIntakeFile) && selfDeclaredFile && selfDeclaredHash) {
    // No intake record: a transcript that declares its own audio file and hash binds itself; the bytes are still verified below.
    intakeBinding = {episode: episodeId, audio: {path: selfDeclaredFile, sha256: selfDeclaredHash}};
    episodeIntake = {inputs: {audio: {file: selfDeclaredFile, durationMs: transcript?.audioDurationMs}}};
  } else try {
    intakeBinding = JSON.parse(fs.readFileSync(intakeBindingFile, "utf8"));
    episodeIntake = JSON.parse(fs.readFileSync(episodeIntakeFile, "utf8"));
  } catch (error) { throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", `current retained audio intake is unavailable: ${error.message}`); }
  const bindingAudio = intakeBinding?.audio;
  const intakeAudio = episodeIntake?.inputs?.audio;
  const boundPath = intakeAudio?.file;
  const boundHash = bindingAudio?.sha256;
  if (intakeBinding.episode !== episodeId || !bindingAudio || !intakeAudio || boundPath !== bindingAudio.path || typeof boundHash !== "string" || !HASH.test(boundHash)) {
    throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "current retained audio intake binding is malformed or inconsistent");
  }
  const declaredTranscriptHash = transcript?.audioSha256 ?? transcript?.audioHash ?? transcript?.audio?.sha256;
  const declaredTranscriptFile = transcript?.audioFile;
  if (declaredTranscriptHash != null && String(declaredTranscriptHash).replace(/^sha256:/, "").toLowerCase() !== boundHash.toLowerCase()) {
    throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained transcript audio hash differs from the current intake binding");
  }
  if (declaredTranscriptFile != null && declaredTranscriptFile !== boundPath) {
    throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained transcript audio file differs from the current intake binding");
  }
  if (transcript?.audioDurationMs !== intakeAudio.durationMs) {
    throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained transcript duration differs from the current intake binding");
  }
  const audioFile = ensureInside(root, path.resolve(root, boundPath));
  if (!fs.existsSync(audioFile) || !fs.statSync(audioFile).isFile() || fileSha256(audioFile) !== boundHash.toLowerCase()) {
    throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained audio bytes do not match the current intake binding");
  }
  const audioHash = collectAlias([
    ["transcript.audioSha256", transcript?.audioSha256], ["transcript.audioHash", transcript?.audioHash], ["transcript.audio.sha256", transcript?.audio?.sha256],
  ], "audio hash", hashAlias, metadataErrors);
  const durationMs = collectAlias([
    ["transcript.audioDurationMs", transcript?.audioDurationMs], ["transcript.durationMs", transcript?.durationMs], ["transcript.audio.durationMs", transcript?.audio?.durationMs],
  ], "audio duration", positiveInteger, metadataErrors);
  let sampleRateHz = collectAlias([
    ["transcript.sampleRateHz", transcript?.sampleRateHz], ["transcript.sampleRate", transcript?.sampleRate],
    ["transcript.audio.sampleRateHz", transcript?.audio?.sampleRateHz], ["transcript.audio.sampleRate", transcript?.audio?.sampleRate],
  ], "audio sample rate", positiveInteger, metadataErrors);
  if (metadataErrors.length) throw fail("NARRATION_ALIGNMENT_SCHEMA", metadataErrors.join("; "), metadataErrors);
  const effectiveAudioHash = audioHash || boundHash;
  const effectiveDurationMs = durationMs || intakeAudio.durationMs;
  if (typeof effectiveAudioHash !== "string" || !HASH.test(effectiveAudioHash) || fileSha256(audioFile) !== effectiveAudioHash.toLowerCase()) throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained S05 audio bytes do not match the current intake hash");
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw fail("NARRATION_ALIGNMENT_SCHEMA", "retained S05 audio duration is missing or invalid");
  if ((!Number.isSafeInteger(sampleRateHz) || sampleRateHz <= 0) && audioFile && fs.existsSync(audioFile)) {
    // Keep the adapter independent from provider calls; metadata is probed only from the retained source bytes.
    try { sampleRateHz = mediaDurationAdapter.probeAudioSampleRateHz(audioFile); }
    catch (error) {
      sampleRateHz = mp3SampleRateHz(audioFile);
      if (!Number.isSafeInteger(sampleRateHz) || sampleRateHz <= 0) throw error;
    }
  }
  if (!Number.isSafeInteger(sampleRateHz) || sampleRateHz <= 0) throw fail("NARRATION_ALIGNMENT_SCHEMA", "retained S05 audio sample rate is missing or invalid");
  return {
    transcript,
    audio: {sha256: effectiveAudioHash, durationMs: effectiveDurationMs, sampleRateHz},
    chapters: Array.isArray(transcript?.chapters) ? transcript.chapters : [],
    episodeId,
    sourceArtifactPath: `videos/${episodeId}/build/transcript/audio.json`,
    sourceArtifactHash: canonicalHash(transcript),
    ...(audioFile ? {audioFile} : {}),
  };
}

/** Atomically retain a validated alignment artifact at its canonical episode path. */
export function writeNarrationAlignmentArtifact({root = process.cwd(), episode, artifact} = {}) {
  const episodeId = normalizedEpisode(episode);
  const result = validateNarrationAlignment(artifact, {episodeId});
  if (!result.valid) throw fail("NARRATION_ALIGNMENT_SCHEMA", result.errors.join("; "), result.errors);
  const target = artifactPath(root, episodeId);
  const transcriptFile = transcriptPath(root, episodeId);
  ensureInside(root, target);
  if (!fs.existsSync(transcriptFile)) throw fail("NARRATION_ALIGNMENT_MISSING", "retained S05 audio.json must exist before its alignment is written");
  const sourceTranscript = JSON.parse(fs.readFileSync(transcriptFile, "utf8"));
  if (canonicalHash(sourceTranscript) !== artifact.provenance.sourceArtifactHash) throw fail("NARRATION_ALIGNMENT_STALE", "retained S05 audio.json changed before alignment publication");
  const retained = readRetainedS05({root, episode: episodeId});
  if (retained.audio.sha256.toLowerCase() !== artifact.audio.sha256.toLowerCase()) throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained S05 audio hash does not match NarrationAlignmentV1");
  const audioFile = retained.audioFile;
  if (!fs.existsSync(audioFile) || fileSha256(audioFile) !== artifact.audio.sha256.toLowerCase()) throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained S05 audio bytes do not match NarrationAlignmentV1");
  const expectedFingerprint = fingerprint({
    audio: artifact.audio,
    transcript: sourceTranscript,
    chapters: artifact.chapters,
    episodeId,
    engineCommit: artifact.provenance.engineCommit,
    words: artifact.words,
  });
  if (expectedFingerprint !== artifact.provenance.inputFingerprint) throw fail("NARRATION_ALIGNMENT_STALE", "NarrationAlignmentV1 input fingerprint does not match retained inputs");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(artifact, null, 2)}\n`, {flag: "wx"});
    renameWithRetry(temporary, target, {removeSourceOnFailure: true});
  } catch (error) {
    try { fs.rmSync(temporary, {force: true}); } catch {}
    throw error;
  }
  return target;
}

/** Assert the retained alignment still matches its S05 transcript and bound audio. */
export function assertNarrationTimingSource({root = process.cwd(), episode, expectedAudioHash} = {}) {
  const episodeId = normalizedEpisode(episode);
  const target = artifactPath(root, episodeId), transcriptFile = transcriptPath(root, episodeId);
  if (!fs.existsSync(target)) throw fail("NARRATION_ALIGNMENT_MISSING", `NarrationAlignmentV1 is missing for ${episodeId}`);
  if (!fs.existsSync(transcriptFile)) throw fail("NARRATION_ALIGNMENT_SOURCE_MISSING", `retained S05 audio.json is missing for ${episodeId}`);
  let artifact, transcript;
  try {
    artifact = JSON.parse(fs.readFileSync(target, "utf8"));
    transcript = JSON.parse(fs.readFileSync(transcriptFile, "utf8"));
  } catch (error) { throw fail("NARRATION_ALIGNMENT_SCHEMA", `retained timing source is unreadable: ${error.message}`); }
  const validation = validateNarrationAlignment(artifact, {episodeId, expectedAudioHash});
  if (!validation.valid) {
    const mismatch = expectedAudioHash && validation.errors.some(error => error.includes("expected audio hash"));
    throw fail(mismatch ? "NARRATION_ALIGNMENT_AUDIO_MISMATCH" : "NARRATION_ALIGNMENT_SCHEMA", validation.errors.join("; "), validation.errors);
  }
  const liveEngineCommit = currentEngineCommit(root);
  if (liveEngineCommit && liveEngineCommit !== artifact.provenance.engineCommit.toLowerCase()) throw fail("NARRATION_ALIGNMENT_STALE", "NarrationAlignmentV1 was produced by a different engine commit");
  if (artifact.provenance.sourceArtifactHash !== canonicalHash(transcript)) throw fail("NARRATION_ALIGNMENT_STALE", "retained S05 audio.json no longer matches the alignment provenance");
  const retained = readRetainedS05({root, episode: episodeId});
  if (retained.audio.sha256.toLowerCase() !== artifact.audio.sha256.toLowerCase()) throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained S05 audio hash does not match NarrationAlignmentV1");
  const audioFile = retained.audioFile;
  if (!fs.existsSync(audioFile) || !fs.statSync(audioFile).isFile()) throw fail("NARRATION_ALIGNMENT_SOURCE_MISSING", "retained S05 audio bytes are missing");
  if (fileSha256(audioFile) !== artifact.audio.sha256.toLowerCase()) throw fail("NARRATION_ALIGNMENT_AUDIO_MISMATCH", "retained S05 audio bytes no longer match NarrationAlignmentV1");
  const rebuilt = fingerprint({
    audio: artifact.audio,
    transcript,
    chapters: artifact.chapters,
    episodeId,
    engineCommit: artifact.provenance.engineCommit,
    words: artifact.words,
  });
  if (rebuilt !== artifact.provenance.inputFingerprint) throw fail("NARRATION_ALIGNMENT_STALE", "NarrationAlignmentV1 input fingerprint is stale");
  return artifact;
}

/** Load the one permitted pacing source; raw audio.json and phoneme records are never fallbacks. */
export function loadNarrationTimingSource({root = process.cwd(), episodeId} = {}) {
  return assertNarrationTimingSource({root, episode: episodeId});
}
