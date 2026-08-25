#!/usr/bin/env node
import assert from "node:assert/strict";

import {
  compileS15RestoredResidualSupervisorHandoff,
  S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH,
} from "./lib/s15_restored_residual_supervisor_handoff.mjs";
import {S15_RECOVERY_CONTINUATION_PATH} from "./lib/s15_recovery_continuation.mjs";

assert.equal(S15_RESTORED_RESIDUAL_SUPERVISOR_MANIFEST_PATH, S15_RECOVERY_CONTINUATION_PATH);
assert.throws(
  () => compileS15RestoredResidualSupervisorHandoff({manifestPath: "assets/history/_review/parallel-restored-residual.json"}),
  /requires canonical manifest path/,
  "restored residual handoff must not create a parallel orchestration manifest",
);

console.log("s15 restored residual supervisor handoff: PASS");
