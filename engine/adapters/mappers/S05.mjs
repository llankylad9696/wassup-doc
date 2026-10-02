import { EvidenceError } from "../evidence_context.mjs";
import { assertNarrationTimingSource, validateNarrationAlignment } from "../../../build/tools/lib/narration_alignment.mjs";

const TRANSCRIPT = "videos/EP###/build/transcript/audio.json";
const NARRATION_ALIGNMENT = "videos/EP###/build/transcript/narration_alignment.v1.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S05`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const intake = prior(ctx, "S04");
  const source = ctx.readJson(TRANSCRIPT);
  if (typeof source.engine !== "string" || !source.engine.trim() || !Array.isArray(source.segments) || source.segments.length === 0) {
    throw new EvidenceError("evidence_malformed", [`${TRANSCRIPT} requires engine and a non-empty segments array`]);
  }
  for (const [index, segment] of source.segments.entries()) {
    if (typeof segment.text !== "string" || !segment.text.trim() || !Array.isArray(segment.words) || segment.words.length === 0) {
      throw new EvidenceError("evidence_malformed", [`${TRANSCRIPT} segments[${index}] requires text and word records`]);
    }
  }
  if (source.audioDurationMs !== undefined && (!Number.isFinite(source.audioDurationMs) || source.audioDurationMs <= 0)) {
    throw new EvidenceError("contract_producer_mismatch", [`${TRANSCRIPT} audioDurationMs must be a positive ffprobe duration when present`]);
  }
  const intakeDurationMs = intake.audio?.durationMs ?? intake.currentInputBinding?.audio?.durationMs;
  if (intake.audio?.durationMs !== undefined && (!Number.isFinite(intake.audio.durationMs) || intake.audio.durationMs <= 0)) {
    throw new EvidenceError("contract_producer_mismatch", ["ctx.prior.S04.audio.durationMs must be a positive ffprobe duration when present"]);
  }
  if (intake.audio?.durationMs === undefined && intake.currentInputBinding?.audio?.durationMs !== undefined && (!Number.isFinite(intake.currentInputBinding.audio.durationMs) || intake.currentInputBinding.audio.durationMs <= 0)) {
    throw new EvidenceError("contract_producer_mismatch", ["ctx.prior.S04.currentInputBinding.audio.durationMs must be a positive ffprobe duration when present"]);
  }
  const providerTranscriptId = source.providerTranscriptId ?? source.provider?.transcriptId ?? source.transcriptId;
  if (providerTranscriptId !== undefined && providerTranscriptId !== null && (typeof providerTranscriptId !== "string" || !providerTranscriptId.trim())) {
    throw new EvidenceError("contract_producer_mismatch", [`${TRANSCRIPT} provider transcript id must be a non-empty string when present`]);
  }
  const audioSha = intake.currentInputBinding?.audio?.sha256 ?? intake.audio?.sha256;
  if (typeof audioSha !== "string" || !/^[a-f0-9]{64}$/i.test(audioSha)) {
    throw new EvidenceError("prior_stage_malformed", ["ctx.prior.S04 audio.sha256 must be a SHA-256 hash"]);
  }
  let alignment;
  try {
    alignment = ctx.readJson(NARRATION_ALIGNMENT);
    const validation = validateNarrationAlignment(alignment, {episodeId: ctx.episode, expectedAudioHash: audioSha});
    if (!validation.valid) throw new Error(validation.errors.join("; "));
    assertNarrationTimingSource({root: ctx.root, episode: ctx.episode, expectedAudioHash: audioSha});
  } catch (error) {
    throw new EvidenceError("evidence_malformed", [`${NARRATION_ALIGNMENT} is missing, stale, or invalid: ${error.message}`]);
  }
  if (alignment.provenance.engineCommit.toLowerCase() !== String(ctx.head || "").toLowerCase()) {
    throw new EvidenceError("evidence_stale", [`${NARRATION_ALIGNMENT} was produced by a different engine commit`]);
  }
  if (Number.isFinite(intakeDurationMs) && intakeDurationMs > 0 && intakeDurationMs !== alignment.audio.durationMs) {
    throw new EvidenceError("evidence_inconsistent", [`${NARRATION_ALIGNMENT} duration does not match the S04 audio duration`]);
  }
  let wordCursor = 0;
  const segments = source.segments.map((segment, index) => {
    const count = segment.words.length;
    const alignedWords = alignment.words.slice(wordCursor, wordCursor + count);
    if (alignedWords.length !== count) throw new EvidenceError("evidence_inconsistent", [`${TRANSCRIPT} segments[${index}] word count does not match ${NARRATION_ALIGNMENT}`]);
    wordCursor += count;
    return { startMs: alignedWords[0].startMs, endMs: alignedWords.at(-1).endMs, text: segment.text };
  });
  if (wordCursor !== alignment.words.length) throw new EvidenceError("evidence_inconsistent", [`${TRANSCRIPT} word records do not cover ${NARRATION_ALIGNMENT}`]);
  return {
    intake,
    audio: { sha256: audioSha, durationMs: alignment.audio.durationMs, sampleRateHz: alignment.audio.sampleRateHz },
    languageProfile: source.language ?? null,
    providerResult: {
      status: "succeeded",
      model: source.engine,
      requestId: providerTranscriptId?.trim() || null,
      transcript: { language: source.language ?? null, segments, words: alignment.words, chapters: alignment.chapters }
    }
  };
}
