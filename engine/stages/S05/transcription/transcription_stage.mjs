import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { TRANSCRIPTION_SCHEMA_VERSION, TRANSCRIPTION_STATUS, validateTranscript, validateTranscriptionInput } from "./transcription_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function digest(value) { return createHash("sha256").update(stable(value)).digest("hex"); }
function blocked(input, reason, errors, status = STAGE_STATUS.BLOCKED) {
  return { schemaVersion: TRANSCRIPTION_SCHEMA_VERSION, stageId: "S05", status, reason, exactHead: input.actualHead, errors, outputHash: digest({ stageId: "S05", status, reason, errors }) };
}

/** Normalize a supervisor/provider transcript; no local fallback text is invented. */
export function transcribeNarration(input = {}) {
  const shape = validateTranscriptionInput(input);
  if (!shape.valid) return blocked(input, "invalid_input", shape.errors);
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, "exact_head_mismatch", head.errors);
  const provider = shape.provider;
  const providerStatus = String(provider.status ?? "").toLowerCase();
  if (["deferred", "unavailable", "cooldown"].includes(providerStatus)) return blocked(input, "provider_deferred", [`provider status: ${provider.status}`], STAGE_STATUS.DEFERRED);
  if (providerStatus !== "succeeded" && providerStatus !== "success" && providerStatus !== "complete") return blocked(input, "provider_failed", ["provider did not attest a successful transcript"]);
  const source = provider.transcript ?? input.transcript;
  if (!source) return blocked(input, "missing_provider_transcript", ["successful provider response did not include transcript"]);
  const audio = shape.audio;
  const transcript = {
    schemaVersion: TRANSCRIPTION_SCHEMA_VERSION,
    stageId: "S05",
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    audioSha256: audio.sha256.toLowerCase(),
    durationMs: audio.durationMs,
    language: source.language ?? input.languageProfile ?? input.language ?? null,
    segments: (source.segments ?? []).map((segment) => ({ startMs: segment.startMs, endMs: segment.endMs, text: segment.text })),
    provider: { model: provider.model ?? null, requestId: provider.requestId ?? null }
  };
  const result = validateTranscript(transcript, { durationMs: audio.durationMs });
  if (!result.valid) return blocked(input, "invalid_transcript", result.errors);
  const output = {
    schemaVersion: TRANSCRIPTION_SCHEMA_VERSION,
    stageId: "S05",
    status: STAGE_STATUS.SUCCEEDED,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    transcript,
    transcriptHash: digest(transcript),
    outputTargets: [
      `videos/${input.episodeIdentity}/build/transcript/audio.json`,
      `videos/${input.episodeIdentity}/build/transcript/narration_alignment.v1.json`,
    ],
    providerTelemetry: { status: provider.status, model: provider.model ?? null, requestId: provider.requestId ?? null },
    errors: []
  };
  return { ...output, outputHash: digest(output) };
}

export const runTranscription = transcribeNarration;
export const executeTranscription = transcribeNarration;
