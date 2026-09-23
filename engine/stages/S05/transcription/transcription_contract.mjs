export const TRANSCRIPTION_SCHEMA_VERSION = 1;
export const TRANSCRIPTION_STATUS = Object.freeze({ SUCCEEDED: "succeeded", DEFERRED: "deferred", BLOCKED: "blocked" });
export const MAX_EDGE_SILENCE_MS = 2000;

const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function required(value, field, errors) { if (typeof value !== "string" || value.trim() === "") errors.push(`${field} must be a non-empty string`); }
function hash(value, field, errors) { if (typeof value !== "string" || !SHA256.test(value)) errors.push(`${field} must be a SHA-256 hash`); }

export function validateTranscriptionInput(input = {}) {
  const errors = [];
  if (!object(input)) return { valid: false, errors: ["input must be an object"] };
  const intake = input.intake ?? input.inputBinding;
  if (!object(intake) || intake.stageId !== "S04" || intake.status !== "succeeded") errors.push("intake must be a succeeded S04 result");
  required(input.runIdentity, "runIdentity", errors);
  required(input.projectIdentity, "projectIdentity", errors);
  required(input.episodeIdentity, "episodeIdentity", errors);
  if (!SHA1.test(input.expectedHead ?? "")) errors.push("expectedHead must be a 40-character commit SHA");
  if (!SHA1.test(input.actualHead ?? "")) errors.push("actualHead must be a 40-character commit SHA");
  const audio = input.audio ?? intake?.currentInputBinding?.audio;
  if (!object(audio)) errors.push("audio must be an object");
  else {
    hash(audio.sha256, "audio.sha256", errors);
    if (!Number.isFinite(audio.durationMs) || audio.durationMs <= 0) errors.push("audio.durationMs must be positive");
  }
  const language = input.languageProfile ?? input.language ?? audio?.language;
  if (language !== undefined && typeof language !== "string" && !object(language)) errors.push("languageProfile must be a string or object");
  const provider = input.providerResult ?? input.provider;
  if (!object(provider)) errors.push("providerResult must be an object; transcript cannot be fabricated locally");
  return { valid: errors.length === 0, errors, intake, audio, provider };
}

export function validateTranscript(transcript = {}, { durationMs } = {}) {
  const errors = [];
  if (!object(transcript)) return { valid: false, errors: ["transcript must be an object"] };
  if (transcript.schemaVersion !== TRANSCRIPTION_SCHEMA_VERSION) errors.push("transcript schemaVersion mismatch");
  if (transcript.stageId !== "S05") errors.push("transcript stageId must be S05");
  hash(transcript.audioSha256, "transcript.audioSha256", errors);
  if (!Number.isFinite(transcript.durationMs) || transcript.durationMs <= 0) errors.push("transcript.durationMs must be positive");
  if (durationMs !== undefined && transcript.durationMs !== durationMs) errors.push("transcript duration does not match bound audio");
  if (!Array.isArray(transcript.segments) || transcript.segments.length === 0) errors.push("transcript.segments must be a non-empty array");
  let priorEnd = 0;
  for (const [index, segment] of (transcript.segments ?? []).entries()) {
    if (!object(segment)) { errors.push(`segments[${index}] must be an object`); continue; }
    if (!Number.isFinite(segment.startMs) || !Number.isFinite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs) errors.push(`segments[${index}] has invalid timing`);
    if (segment.startMs < priorEnd) errors.push(`segments[${index}] overlaps the prior segment`);
    if (typeof segment.text !== "string" || segment.text.trim() === "") errors.push(`segments[${index}].text must be non-empty`);
    priorEnd = Math.max(priorEnd, Number(segment.endMs) || 0);
  }
  if (transcript.segments?.length) {
    // Real voiceovers carry a breath or room tone at the edges: speech segments may start after 0 ms
    // and end before the audio does, but only within MAX_EDGE_SILENCE_MS. Beyond that the transcript
    // is treated as not covering the bound audio (truncated file or missed speech).
    const first = transcript.segments[0];
    const last = transcript.segments[transcript.segments.length - 1];
    if (!(first.startMs <= MAX_EDGE_SILENCE_MS)) errors.push(`transcript must start within ${MAX_EDGE_SILENCE_MS}ms of the bound audio start`);
    if (durationMs !== undefined && last.endMs > durationMs) errors.push("transcript must not extend past the bound audio duration");
    if (durationMs !== undefined && !(durationMs - last.endMs <= MAX_EDGE_SILENCE_MS)) errors.push(`transcript must end within ${MAX_EDGE_SILENCE_MS}ms of the bound audio duration`);
  }
  return { valid: errors.length === 0, errors };
}

export const validateTranscriptionOutput = validateTranscript;
