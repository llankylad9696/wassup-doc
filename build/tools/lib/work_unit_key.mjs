import {canonicalizeForHash, sha256Hex} from "./stage_input_fingerprint.mjs";

const WORK_UNIT_KEY_PATTERN = /^work-v1-[0-9a-f]{64}$/;

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Create a retry-stable key from the full logical work-unit identity tuple. */
export function computeWorkUnitKey(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TypeError("Work-unit key input must be an object");
  if (typeof input.runId !== "string" || !/^run-v1-[0-9a-f]{64}$/.test(input.runId))
    throw new TypeError("Work-unit key runId is invalid");
  for (const field of ["stageId", "unitType", "unitId", "producerVersion"])
    if (typeof input[field] !== "string" || !input[field].trim())
      throw new TypeError(`Work-unit key ${field} must be a non-empty string`);
  if (!input.inputHashes || typeof input.inputHashes !== "object" || Array.isArray(input.inputHashes))
    throw new TypeError("Work-unit key inputHashes must be an object");
  for (const [name, hash] of Object.entries(input.inputHashes)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || typeof hash !== "string" || !HASH_PATTERN.test(hash))
      throw new TypeError(`Work-unit key input hash entry is invalid: ${name}`);
  }
  const identity = {
    runId: input.runId,
    stageId: input.stageId,
    unitType: input.unitType,
    unitId: input.unitId,
    inputHashes: input.inputHashes,
    producerVersion: input.producerVersion,
  };
  return `work-v1-${sha256Hex(canonicalizeForHash(identity)).slice("sha256:".length)}`;
}

export function isWorkUnitKey(value) {
  return typeof value === "string" && WORK_UNIT_KEY_PATTERN.test(value);
}
