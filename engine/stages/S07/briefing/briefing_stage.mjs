import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { BRIEFING_SCHEMA_VERSION, validateBriefingInput, validateBriefingOutput } from "./briefing_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function digest(value) { return createHash("sha256").update(stable(value)).digest("hex"); }
function blocked(input, reason, errors) { return { schemaVersion: BRIEFING_SCHEMA_VERSION, stageId: "S07", status: STAGE_STATUS.BLOCKED, reason, exactHead: input.actualHead, errors, outputHash: digest({ stageId: "S07", status: STAGE_STATUS.BLOCKED, reason, errors }) }; }

/** Build a deterministic, episode-bound strategy brief; no creative decisions are invented downstream. */
export function createBriefing(input = {}) {
  const shape = validateBriefingInput(input);
  if (!shape.valid) return blocked(input, "invalid_input", shape.errors);
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, "exact_head_mismatch", head.errors);
  const evidence = shape.evidence;
  const evidenceHash = evidence.outputHash ?? digest(evidence);
  const brief = {
    schemaVersion: BRIEFING_SCHEMA_VERSION,
    stageId: "S07",
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    policy: { channel: shape.policy.channel, audience: shape.policy.audience, format: shape.policy.format, language: shape.policy.language ?? null },
    evidence: { outputHash: evidenceHash, scriptHash: evidence.scriptHash, beatsHash: evidence.beatsHash, sourcesHash: evidence.sourcesHash },
    deterministic: true
  };
  const output = {
    schemaVersion: BRIEFING_SCHEMA_VERSION,
    stageId: "S07",
    status: STAGE_STATUS.SUCCEEDED,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    brief,
    briefHash: digest(brief),
    inputEvidenceHash: evidenceHash,
    outputTargets: ["build/briefing_ack.json"],
    current: true,
    errors: []
  };
  const validity = validateBriefingOutput(output);
  if (!validity.valid) return blocked(input, "invalid_output", validity.errors);
  return { ...output, outputHash: digest(output) };
}

export const runBriefing = createBriefing;
export const executeBriefing = createBriefing;
