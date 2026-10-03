#!/usr/bin/env node
import assert from "node:assert/strict";
import {runWithWorkflowPreflight} from "./autopilot.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);

{
  let supervisorRuns = 0;
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    prepareWorkflow: () => ({ok: false, blocked: true, status: "workflow-resume-cursor-blocked", reason: "fixture cursor failure"}),
    readMap: () => ({pipelineId: "legacy-test-map"}),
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
    readMap: () => ({pipelineId: "legacy-test-map"}),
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
    readMap: () => ({pipelineId: "legacy-test-map"}),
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
    readMap: () => ({pipelineId: "legacy-test-map"}),
  });
  assert.equal(result.status, "repair-required");
  assert.match(result.error, /fixture post-run mismatch/);
  assert.equal(result.supervisorResult.status, "progressed");
}

{
  const calls = [];
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: options => { calls.push(["supervisor", options]); return {status: "progressed", stage: "P00", pipelineId: "p00-p13-v1"}; }},
    options: {dryRun: true},
    prepareWorkflow: () => { calls.push(["legacy-preflight"]); throw new Error("P route must not inspect the legacy cursor"); },
    sealWorkflow: () => { calls.push(["legacy-seal"]); throw new Error("P route must not seal the legacy cursor"); },
    readMap: () => loadExecutionMap(process.cwd()),
  });
  assert.equal(result.status, "progressed", "W309 v2 §4.3 validated P map selects the P supervisor");
  assert.deepEqual(calls, [["supervisor", {dryRun: true}]], "W309 v2 §4.3 P execution uses the receipt-owned supervisor without legacy cursor mutation");
}

{
  let supervisorRuns = 0;
  const result = runWithWorkflowPreflight({
    supervisor: {root: process.cwd(), run: () => { supervisorRuns += 1; return {status: "unexpected"}; }},
    prepareWorkflow: () => { throw new Error("malformed map must stop before cursor work"); },
    readMap: () => { throw new Error("missing P stage"); },
  });
  assert.equal(result.status, "engine-not-ready");
  assert.match(result.reason, /execution map is malformed/);
  assert.equal(supervisorRuns, 0, "a malformed map stops before cursor or supervisor work");
}

console.log("test_autopilot_workflow_resume_integration: PASS (generic workflow cursor preflight, dry-run planning, supervisor order, and post-run sealing)");
