#!/usr/bin/env node
import assert from "node:assert/strict";
import {runWorkerDag} from "./lib/worker_scheduler.mjs";

const policy = {
  routing: {
    maxParallelByResource: {
      "cheap-llm-text": 4,
    },
  },
};

let siblingFinished = false;
let childRan = false;
let reducerRan = false;
let reservations = 0;
let releases = 0;
let caught = null;

try {
  await runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [
      {taskId: "fail-root", dependencies: []},
      {taskId: "sibling", dependencies: []},
      {taskId: "child", dependencies: ["fail-root", "sibling"]},
    ],
    quota: () => ({
      authoritative: true,
      requested: 2,
      providerConcurrency: 2,
      remainingRequests: 2,
      remainingTokens: 10_000,
      estimatedTokensPerTask: 100,
    }),
    reserve: task => ({taskId: task.taskId, reservation: ++reservations}),
    release: () => { releases += 1; },
    runTask: async task => {
      if (task.taskId === "fail-root") throw Object.assign(new Error("synthetic provider failure"), {code: "E_SYNTHETIC"});
      if (task.taskId === "sibling") {
        await new Promise(resolve => setImmediate(resolve));
        siblingFinished = true;
        return "sibling-complete";
      }
      childRan = true;
      return "child-must-not-run";
    },
    reduce: () => { reducerRan = true; },
  });
} catch (error) {
  caught = error;
}

assert(caught instanceof AggregateError, "a failed worker DAG must reject as one aggregate stage failure");
assert.equal(caught.workerFailures?.length, 1, "the exact failed task is retained for diagnosis");
assert.deepEqual(caught.workerFailures?.[0], {
  taskId: "fail-root",
  name: "Error",
  message: "synthetic provider failure",
  code: "E_SYNTHETIC",
});
assert.equal(siblingFinished, true, "the DAG must drain already-started siblings before returning failure");
assert.equal(childRan, false, "dependents of a failed task must never launch");
assert.equal(reducerRan, false, "a failed DAG must never publish a successful reduction");
assert.equal(reservations, 2, "only work that actually started may reserve provider capacity");
assert.equal(releases, reservations, "every reservation must be released before the failed DAG returns");

console.log("test_worker_scheduler_failure: PASS (failure stops new work, drains in-flight siblings, releases reservations, blocks dependents/reducer)");
