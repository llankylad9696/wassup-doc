#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  prepareWorkflowResumeCursor,
  sealCurrentWorkflowResumeCursor,
} from "./lib/workflow_resume_preflight.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-resume-preflight-"));
const episode = "EP905";
const jobId = "workflow-preflight-fixture";
const jobDir = path.join(root, "production", "jobs", jobId);
const map = {
  stages: [
    {
      id: "S16",
      outerSupervisor: {workflow: [{
        id: "apply-selection",
        kind: "deterministic-producer",
        packageScript: "fixture:apply",
        args: [],
        inputs: [`build/${episode}/selection.json`],
        artifact: `build/${episode}/applied.json`,
      }]},
    },
    {
      id: "S17",
      outerSupervisor: {workflow: [{
        id: "generate-residual",
        kind: "deterministic-producer",
        packageScript: "fixture:generate",
        args: [],
        inputs: [`build/${episode}/applied.json`],
        artifact: `build/${episode}/generated.json`,
      }]},
    },
  ],
};
const snapshot = {job: {episode, jobId}, map, boundary: map.stages[0]};
const supervisor = {root, inspectBoundary: () => snapshot};
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
};
const completed = ({id, stage, stepId, packageScript, dependencies = []}) => ({
  id,
  schemaVersion: 1,
  episode,
  stage,
  type: "RUN_STAGE_WORKFLOW",
  inputs: {stepId, packageScript, args: []},
  inputHashes: {},
  dependencies,
  status: "completed",
  attempts: 1,
  result: {value: {ok: true}, evidence: []},
  failure: null,
  createdAt: "2026-08-25T00:00:00.000Z",
  updatedAt: "2026-08-25T00:01:00.000Z",
});

write(`build/${episode}/selection.json`, "selection\n");
write(`build/${episode}/applied.json`, "applied\n");
write(`build/${episode}/generated.json`, "generated\n");
fs.mkdirSync(jobDir, {recursive: true});
const storeFile = path.join(jobDir, "work_orders.json");
fs.writeFileSync(storeFile, `${JSON.stringify({
  schemaVersion: 1,
  episode,
  jobId,
  updatedAt: "2026-08-25T00:01:00.000Z",
  orders: {
    "WO-S16": completed({id: "WO-S16", stage: "S16", stepId: "apply-selection", packageScript: "fixture:apply"}),
    "WO-S17": completed({id: "WO-S17", stage: "S17", stepId: "generate-residual", packageScript: "fixture:generate", dependencies: ["WO-S16"]}),
  },
  history: [],
}, null, 2)}\n`);

const planned = prepareWorkflowResumeCursor({root, supervisor, dryRun: true});
assert.equal(planned.ok, true);
assert.equal(planned.wouldRepair, true);
assert.deepEqual(planned.adopted, ["WO-S16", "WO-S17"]);
let store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
assert.equal(store.orders["WO-S16"].status, "completed", "dry-run never mutates historical work");

const prepared = prepareWorkflowResumeCursor({root, supervisor, dryRun: false});
assert.equal(prepared.ok, true);
assert.equal(prepared.migration.changed, true);
assert.deepEqual(prepared.migration.invalidated, ["WO-S16", "WO-S17"]);
store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
assert.equal(store.orders["WO-S16"].status, "pending");
assert.equal(store.orders["WO-S17"].status, "pending");
assert.equal(store.history.some(row => row.event === "workflow-uncheckpointed-completion-invalidated"), true);

store.orders["WO-S16"].status = "completed";
store.orders["WO-S16"].attempts = 1;
store.orders["WO-S16"].result = {value: {ok: true}, evidence: []};
store.orders["WO-S16"].updatedAt = new Date().toISOString();
fs.writeFileSync(storeFile, `${JSON.stringify(store, null, 2)}\n`);
const sealed = sealCurrentWorkflowResumeCursor({root, supervisor, snapshot});
assert.equal(sealed.ok, true);
assert.deepEqual(sealed.adopted, ["WO-S16"]);
store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
assert.equal(store.orders["WO-S16"].status, "completed");
assert.equal(store.orders["WO-S16"].result.workflowCheckpoint.kind, "workflow-resume-checkpoint-v1");
assert.equal(store.orders["WO-S17"].status, "pending");

fs.rmSync(root, {recursive: true, force: true});
console.log("workflow resume preflight: PASS");
