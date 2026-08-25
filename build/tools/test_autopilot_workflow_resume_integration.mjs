#!/usr/bin/env node
import assert from "node:assert/strict";

import {runWithS15RestoredResidualPreflight} from "./lib/autopilot_s15_restored_residual_preflight.mjs";

const s15NotApplicable = () => ({ok: true, applicable: false, prepared: false, canonicalPresent: false});

{
  let supervisorRuns = 0;
  let s15Calls = 0;
  const result = runWithS15RestoredResidualPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    prepare: () => { s15Calls += 1; return s15NotApplicable(); },
    prepareWorkflow: () => ({ok: false, blocked: true, status: "workflow-resume-cursor-blocked", reason: "fixture cursor failure"}),
  });
  assert.equal(result.status, "repair-required");
  assert.match(result.error, /fixture cursor failure/);
  assert.equal(supervisorRuns, 0);
  assert.equal(s15Calls, 0, "S15 preparation cannot run after workflow-state validation fails");
}

{
  let supervisorRuns = 0;
  const result = runWithS15RestoredResidualPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    options: {dryRun: true},
    prepare: s15NotApplicable,
    prepareWorkflow: () => ({
      ok: true,
      blocked: false,
      status: "workflow-resume-cursor-repair-planned",
      wouldRepair: true,
      adopted: ["WO-OLD"],
      invalidated: [],
      cascaded: [],
      snapshot: {boundary: {id: "S19"}, job: {episode: "EP777", jobId: "fixture"}},
    }),
  });
  assert.equal(result.status, "planned");
  assert.equal(result.stage, "S19");
  assert.equal(result.workflowResumeCursor.wouldRepair, true);
  assert.equal(supervisorRuns, 0);
}

{
  const calls = [];
  const result = runWithS15RestoredResidualPreflight({
    supervisor: {root: process.cwd(), run: () => { calls.push("supervisor"); return {status: "progressed", stage: "S20"}; }},
    prepare: () => { calls.push("s15"); return s15NotApplicable(); },
    prepareWorkflow: () => {
      calls.push("workflow-pre");
      return {ok: true, blocked: false, status: "workflow-resume-cursor-current", checked: 2, valid: 2, adopted: [], invalidated: [], cascaded: [], snapshot: {job: {episode: "EP777", jobId: "fixture"}}};
    },
    sealWorkflow: () => {
      calls.push("workflow-post");
      return {ok: true, blocked: false, status: "workflow-resume-cursor-sealed", checked: 3, valid: 2, adopted: ["WO-NEW"], invalidated: [], cascaded: [], changed: true};
    },
  });
  assert.deepEqual(calls, ["workflow-pre", "s15", "supervisor", "workflow-post"]);
  assert.equal(result.status, "progressed");
  assert.deepEqual(result.workflowResumeCursor.adopted, ["WO-NEW"]);
  assert.equal(result.workflowResumeCursor.changed, true);
}

{
  const result = runWithS15RestoredResidualPreflight({
    supervisor: {root: process.cwd(), run: () => ({status: "progressed", stage: "S20"})},
    prepare: s15NotApplicable,
    prepareWorkflow: () => ({ok: true, blocked: false, status: "workflow-resume-cursor-current", adopted: [], invalidated: [], cascaded: [], snapshot: {boundary: {id: "S20"}}}),
    sealWorkflow: () => ({ok: false, blocked: true, status: "workflow-resume-cursor-seal-failed", reason: "fixture post-run mismatch"}),
  });
  assert.equal(result.status, "repair-required");
  assert.match(result.error, /fixture post-run mismatch/);
  assert.equal(result.supervisorResult.status, "progressed", "the failed seal preserves the literal supervisor result for recovery diagnostics");
}

console.log("autopilot workflow resume integration: PASS");
