#!/usr/bin/env node
import assert from "node:assert/strict";
import {runWithWorkflowPreflight} from "./autopilot.mjs";
const fixtureEpisode = "fixture-episode";

{
  let supervisorRuns = 0;
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    prepareWorkflow: () => ({ok: false, blocked: true, status: "workflow-resume-cursor-blocked", reason: "fixture cursor failure"}),
  });
  assert.equal(result.status, "repair-required");
  assert.match(result.error, /fixture cursor failure/);
  assert.equal(supervisorRuns, 0, "a blocked generic cursor stops the persistent supervisor before work starts");
}

{
  let supervisorRuns = 0;
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    options: {dryRun: true},
    prepareWorkflow: () => ({ok: true, blocked: false, status: "workflow-resume-cursor-repair-planned", wouldRepair: true, adopted: ["WO-OLD"], invalidated: [], cascaded: [], snapshot: {boundary: {id: "S19"}, job: {episode: fixtureEpisode, jobId: "fixture"}}}),
  });
  assert.equal(result.status, "planned");
  assert.equal(result.stage, "S19");
  assert.equal(result.workflowResumeCursor.wouldRepair, true);
  assert.equal(supervisorRuns, 0, "dry-run cursor repairs do not launch production work");
}

{
  const calls = [];
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => { calls.push("supervisor"); return {status: "progressed", stage: "S20"}; }},
    prepareWorkflow: () => { calls.push("cursor-pre"); return {ok: true, blocked: false, status: "workflow-resume-cursor-current", checked: 2, valid: 2, adopted: [], invalidated: [], cascaded: [], snapshot: {job: {episode: fixtureEpisode, jobId: "fixture"}}}; },
    sealWorkflow: () => { calls.push("cursor-post"); return {ok: true, blocked: false, status: "workflow-resume-cursor-sealed", checked: 3, valid: 2, adopted: ["WO-NEW"], invalidated: [], cascaded: [], changed: true}; },
  });
  assert.deepEqual(calls, ["cursor-pre", "supervisor", "cursor-post"]);
  assert.equal(result.status, "progressed");
  assert.deepEqual(result.workflowResumeCursor.adopted, ["WO-NEW"]);
  assert.equal(result.workflowResumeCursor.changed, true);
}

{
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => ({status: "progressed", stage: "S20"})},
    prepareWorkflow: () => ({ok: true, blocked: false, status: "workflow-resume-cursor-current", adopted: [], invalidated: [], cascaded: [], snapshot: {boundary: {id: "S20"}}}),
    sealWorkflow: () => ({ok: false, blocked: true, status: "workflow-resume-cursor-seal-failed", reason: "fixture post-run mismatch"}),
  });
  assert.equal(result.status, "repair-required");
  assert.match(result.error, /fixture post-run mismatch/);
  assert.equal(result.supervisorResult.status, "progressed");
}

console.log("test_autopilot_workflow_resume_integration: PASS (generic workflow cursor preflight, dry-run planning, supervisor order, and post-run sealing)");
