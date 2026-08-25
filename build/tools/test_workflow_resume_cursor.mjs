#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  reconcileWorkflowResumeCursor,
  WORKFLOW_RESUME_CHECKPOINT_KIND,
  workflowStepContractSha256,
} from "./lib/workflow_resume_cursor.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-resume-cursor-"));
const episode = "EP904";
const jobId = "workflow-resume-fixture";
const jobDir = path.join(root, "production", "jobs", jobId);
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
};

const map = {
  stages: [
    {
      id: "S16",
      outerSupervisor: {
        workflow: [{
          id: "apply-selection",
          kind: "deterministic-producer",
          packageScript: "fixture:apply",
          args: ["--input", `build/${episode}/selection.json`],
          inputs: [`build/${episode}/selection.json`],
          artifact: `build/${episode}/applied.json`,
        }],
      },
    },
    {
      id: "S17",
      outerSupervisor: {
        workflow: [{
          id: "generate-residual",
          kind: "deterministic-producer",
          packageScript: "fixture:generate",
          args: ["--input", `build/${episode}/applied.json`],
          inputs: [`build/${episode}/applied.json`],
          artifact: `build/${episode}/generated.json`,
        }],
      },
    },
  ],
};
const order = ({id, stage, stepId, packageScript, args, dependencies = []}) => ({
  id,
  schemaVersion: 1,
  episode,
  stage,
  type: "RUN_STAGE_WORKFLOW",
  inputs: {stepId, packageScript, args},
  inputHashes: {},
  dependencies,
  status: "completed",
  attempts: 1,
  result: {value: {ok: true}, evidence: []},
  failure: null,
  createdAt: "2026-08-25T00:00:00.000Z",
  updatedAt: "2026-08-25T00:01:00.000Z",
});

write(`build/${episode}/selection.json`, "selection-v1\n");
write(`build/${episode}/applied.json`, "applied-v1\n");
write(`build/${episode}/generated.json`, "generated-v1\n");
fs.mkdirSync(jobDir, {recursive: true});
const storeFile = path.join(jobDir, "work_orders.json");
fs.writeFileSync(storeFile, `${JSON.stringify({
  schemaVersion: 1,
  episode,
  jobId,
  updatedAt: "2026-08-25T00:01:00.000Z",
  orders: {
    "WO-S16": order({id: "WO-S16", stage: "S16", stepId: "apply-selection", packageScript: "fixture:apply", args: ["--input", `build/${episode}/selection.json`]}),
    "WO-S17": order({id: "WO-S17", stage: "S17", stepId: "generate-residual", packageScript: "fixture:generate", args: ["--input", `build/${episode}/applied.json`], dependencies: ["WO-S16"]}),
  },
  history: [],
}, null, 2)}\n`);

const snapshot = {job: {episode, jobId}, map};
const inspected = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
assert.deepEqual(inspected.adopted, ["WO-S16", "WO-S17"], "legacy completions are visible but not silently trusted during inspection");
assert.equal(inspected.changed, false);

const adopted = reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
assert.equal(adopted.changed, true);
assert.deepEqual(adopted.adopted, ["WO-S16", "WO-S17"]);
let store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
for (const id of ["WO-S16", "WO-S17"]) {
  const checkpoint = store.orders[id].result.workflowCheckpoint;
  assert.equal(checkpoint.kind, WORKFLOW_RESUME_CHECKPOINT_KIND);
  assert.equal(checkpoint.orderId, id);
  assert.match(checkpoint.inputProjectionSha256, /^[a-f0-9]{64}$/);
  assert.match(checkpoint.outputProjectionSha256, /^[a-f0-9]{64}$/);
}
const contract = workflowStepContractSha256({stage: map.stages[0], step: map.stages[0].outerSupervisor.workflow[0], episode});
assert.equal(store.orders["WO-S16"].result.workflowCheckpoint.stepContractSha256, contract);
assert.equal(reconcileWorkflowResumeCursor({root, snapshot, mutate: false}).valid, 2);

write(`build/${episode}/selection.json`, "selection-v2\n");
const drift = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
assert.deepEqual(drift.invalidated, ["WO-S16"]);
assert.deepEqual(drift.cascaded, ["WO-S17"]);
assert.match(drift.status, /reconciled|current/);

const repaired = reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
assert.equal(repaired.changed, true);
assert.deepEqual(repaired.invalidated, ["WO-S16"]);
assert.deepEqual(repaired.cascaded, ["WO-S17"]);
store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
assert.equal(store.orders["WO-S16"].status, "pending");
assert.equal(store.orders["WO-S17"].status, "pending");
assert.equal(store.orders["WO-S16"].result, null);
assert.equal(store.orders["WO-S17"].result, null);
assert.equal(store.history.some(row => row.event === "workflow-checkpoint-invalidated" && row.orderId === "WO-S16"), true);
assert.equal(store.history.some(row => row.event === "workflow-dependent-invalidated" && row.orderId === "WO-S17"), true);

fs.rmSync(root, {recursive: true, force: true});
console.log("workflow resume cursor: PASS");
