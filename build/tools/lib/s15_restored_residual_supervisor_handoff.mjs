import {compileS15RestoredResidualContinuation} from "./s15_restored_residual_continuation.mjs";
import {S15_RECOVERY_CONTINUATION_PATH} from "./s15_recovery_continuation.mjs";

export const S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH = S15_RECOVERY_CONTINUATION_PATH;

/**
 * Publish a hydrated restored-residual continuation at the canonical manifest watched by the
 * existing S15 supervisor. This adapter does not create a second orchestration route: it only
 * fixes the output path before delegating to the existing exact continuation compiler/DAG.
 */
export function compileS15RestoredResidualSupervisorHandoff(options = {}) {
  const requestedPath = String(options?.manifestPath || S15_RECOVERY_CONTINUATION_PATH).replaceAll("\\", "/");
  if (requestedPath !== S15_RECOVERY_CONTINUATION_PATH) {
    throw new Error(`restored residual supervisor handoff requires canonical manifest path: ${S15_RECOVERY_CONTINUATION_PATH}`);
  }
  return compileS15RestoredResidualContinuation({...options, manifestPath: S15_RECOVERY_CONTINUATION_PATH});
}
