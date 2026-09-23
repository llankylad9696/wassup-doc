import { EvidenceError, secToMs } from "../evidence_context.mjs";

const TRANSCRIPT = "videos/EP###/build/transcript/audio.json";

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
  const segments = source.segments.map((segment, index) => {
    if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end) || segment.end <= segment.start || typeof segment.text !== "string" || !segment.text.trim()) {
      throw new EvidenceError("evidence_malformed", [`${TRANSCRIPT} segments[${index}] has invalid timing or text`]);
    }
    return { startMs: secToMs(segment.start), endMs: secToMs(segment.end), text: segment.text };
  });
  const lastSegmentDurationMs = segments.at(-1).endMs;
  if (lastSegmentDurationMs <= 0) throw new EvidenceError("evidence_malformed", [`${TRANSCRIPT} does not contain a positive duration`]);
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
  let durationMs;
  let durationDerivedFrom;
  if (Number.isFinite(source.audioDurationMs) && source.audioDurationMs > 0) durationMs = source.audioDurationMs;
  else if (Number.isFinite(intakeDurationMs) && intakeDurationMs > 0) durationMs = intakeDurationMs;
  else {
    durationMs = lastSegmentDurationMs;
    durationDerivedFrom = "transcript-last-segment";
  }
  const providerTranscriptId = source.providerTranscriptId ?? source.provider?.transcriptId ?? source.transcriptId;
  if (providerTranscriptId !== undefined && providerTranscriptId !== null && (typeof providerTranscriptId !== "string" || !providerTranscriptId.trim())) {
    throw new EvidenceError("contract_producer_mismatch", [`${TRANSCRIPT} provider transcript id must be a non-empty string when present`]);
  }
  const audioSha = intake.currentInputBinding?.audio?.sha256 ?? intake.audio?.sha256;
  if (typeof audioSha !== "string" || !/^[a-f0-9]{64}$/i.test(audioSha)) {
    throw new EvidenceError("prior_stage_malformed", ["ctx.prior.S04 audio.sha256 must be a SHA-256 hash"]);
  }
  return {
    intake,
    audio: { sha256: audioSha, durationMs, ...(durationDerivedFrom ? { derivedFrom: durationDerivedFrom } : {}) },
    languageProfile: source.language ?? null,
    providerResult: {
      status: "succeeded",
      model: source.engine,
      requestId: providerTranscriptId?.trim() || null,
      transcript: { language: source.language ?? null, segments }
    }
  };
}
