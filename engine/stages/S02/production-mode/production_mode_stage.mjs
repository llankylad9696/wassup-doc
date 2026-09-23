import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { PRODUCTION_MODE_SCHEMA_VERSION, validateProductionModeInput } from "./production_mode_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(stable(value)).digest("hex");
}

function blocked(input, errors, reason) {
  return {
    schemaVersion: PRODUCTION_MODE_SCHEMA_VERSION,
    stageId: "S02",
    status: STAGE_STATUS.BLOCKED,
    reason,
    errors,
    exactHead: input.actualHead,
    outputHash: digest({ stageId: "S02", status: STAGE_STATUS.BLOCKED, reason, errors })
  };
}

/** Establish an episode-scoped mode document; no files or gates are touched. */
export function establishProductionMode(input = {}) {
  const shape = validateProductionModeInput(input);
  if (!shape.valid) return blocked(input, shape.errors, "invalid_input");
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, head.errors, "exact_head_mismatch");

  const modeDocument = {
    schemaVersion: PRODUCTION_MODE_SCHEMA_VERSION,
    mode: "production",
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    channel: input.channel,
    profile: input.profile,
    exactHead: input.actualHead.toLowerCase(),
    reapprovalRequired: false,
    deterministic: true
  };
  const result = {
    schemaVersion: PRODUCTION_MODE_SCHEMA_VERSION,
    stageId: "S02",
    status: STAGE_STATUS.SUCCEEDED,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    modeDocument,
    modeHash: digest(modeDocument),
    outputTargets: ["build/production_mode.json", "production/SUPERVISOR_POLICY.json"],
    errors: []
  };
  return { ...result, outputHash: digest(result) };
}

export const runProductionMode = establishProductionMode;
