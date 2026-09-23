import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { INTAKE_SCHEMA_VERSION, validateIntakeInput } from "./intake_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

function bytesHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function sourceHash(value) {
  if (value instanceof Uint8Array) return bytesHash(value);
  return bytesHash(Buffer.from(String(value), "utf8"));
}

function blocked(input, reason, errors) {
  return {
    schemaVersion: INTAKE_SCHEMA_VERSION,
    stageId: "S04",
    status: STAGE_STATUS.BLOCKED,
    reason,
    exactHead: input.actualHead,
    errors,
    outputHash: digest({ stageId: "S04", status: STAGE_STATUS.BLOCKED, reason, errors })
  };
}

/** Bind the current audio/script package without writing it to disk. */
export function bindIntake(input = {}) {
  const shape = validateIntakeInput(input);
  if (!shape.valid) return blocked(input, "invalid_input", shape.errors);
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, "exact_head_mismatch", head.errors);

  const audioBytes = input.audio.bytes;
  const audioHash = audioBytes !== undefined ? sourceHash(audioBytes) : input.audio.sha256.toLowerCase();
  if (input.audio.sha256 && audioBytes !== undefined && input.audio.sha256.toLowerCase() !== audioHash) return blocked(input, "audio_hash_mismatch", ["audio.sha256 does not match supplied bytes"]);
  const scriptText = typeof input.script === "string" ? input.script : input.script.text;
  const scriptHash = sourceHash(scriptText);
  if (input.script?.sha256 && input.script.sha256.toLowerCase() !== scriptHash) return blocked(input, "script_hash_mismatch", ["script.sha256 does not match supplied text"]);

  const bindingBody = {
    schemaVersion: INTAKE_SCHEMA_VERSION,
    stageId: "S04",
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    channel: input.channel,
    profile: input.profile,
    exactHead: input.actualHead.toLowerCase(),
    audio: { sha256: audioHash, durationMs: input.audio.durationMs, mimeType: input.audio.mimeType ?? null },
    script: { sha256: scriptHash, language: input.script?.language ?? input.language ?? null, characterCount: scriptText.length },
    rights: input.rights,
    atomic: true,
    immutable: true
  };
  const binding = { ...bindingBody, bindingHash: digest(bindingBody) };
  const result = {
    schemaVersion: INTAKE_SCHEMA_VERSION,
    stageId: "S04",
    status: STAGE_STATUS.SUCCEEDED,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    currentInputBinding: binding,
    outputTargets: [`build/intake/${input.episodeIdentity}.json`, "build/intake/current_input_binding.json"],
    errors: []
  };
  return { ...result, outputHash: digest(result) };
}

export const runIntake = bindIntake;
export const createIntakeBinding = bindIntake;
