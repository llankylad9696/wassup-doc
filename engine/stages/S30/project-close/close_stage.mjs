import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { PROJECT_CLOSE_SCHEMA_VERSION, validateProjectCloseInput } from "./close_contract.mjs";

/** Non-destructive close boundary that preserves resumable evidence and project identity. */
export function runProjectClose(input = {}) {
  const shape = validateProjectCloseInput(input);
  if (!shape.valid) return blocked("S30", input, "invalid_input", shape.errors);
  const retainedEvidence = [...input.retainedEvidence].sort((a, b) => a.path.localeCompare(b.path));
  const close = {
    schemaVersion: PROJECT_CLOSE_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    deliveryCompleteHash: input.completion.deliveryCompleteHash,
    retainedEvidence,
    closed: true,
    destructiveReset: false,
    resumable: true
  };
  return result("S30", input, {
    schemaVersion: PROJECT_CLOSE_SCHEMA_VERSION,
    status: STAGE_STATUS.SUCCEEDED,
    closed: true,
    destructiveReset: false,
    resumable: true,
    close,
    projectCloseHash: digest(close),
    outputTargets: ["build/project_close.json"],
    errors: []
  });
}

export const executeProjectClose = runProjectClose;
