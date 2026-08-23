#!/usr/bin/env node
import assert from "node:assert/strict";
import {effectiveConcurrency, resourceLimit, runWorkerDag} from "./lib/worker_scheduler.mjs";

const policy = {
  routing: {
    maxParallelByResource: {
      "cheap-llm-text": 4,
    },
  },
};

// A worker failure stops new launches but does not let the stage return while an already-started
// sibling still owns provider capacity or can mutate cache/state.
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
assert.equal(caught.workerFailures?.length, 1, "the exact failed operation is retained for diagnosis");
assert.deepEqual(caught.workerFailures?.[0], {
  taskId: "fail-root",
  phase: "run",
  name: "Error",
  message: "synthetic provider failure",
  code: "E_SYNTHETIC",
});
assert.equal(siblingFinished, true, "the DAG must drain already-started siblings before returning failure");
assert.equal(childRan, false, "dependents of a failed task must never launch");
assert.equal(reducerRan, false, "a failed DAG must never publish a successful reduction");
assert.equal(reservations, 2, "only work that actually started may reserve provider capacity");
assert.equal(releases, reservations, "every reservation must be released before the failed DAG returns");

// Invalid topology is rejected before any independent task can create side effects.
let cycleCalls = 0;
await assert.rejects(
  runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [
      {taskId: "cycle-a", dependencies: ["cycle-b"]},
      {taskId: "cycle-b", dependencies: ["cycle-a"]},
      {taskId: "independent", dependencies: []},
    ],
    runTask: async () => { cycleCalls += 1; },
  }),
  /dependency cycle involving cycle-a, cycle-b/,
);
assert.equal(cycleCalls, 0, "cycle validation must happen before any worker launches");

// Malformed resource/quota numbers fail toward a bounded or zero lane, never NaN/unbounded work.
assert.equal(resourceLimit("cheap-llm-text", {routing:{maxParallelByResource:{"cheap-llm-text":"not-a-number"}}}), 1);
assert.equal(resourceLimit("cheap-llm-text", {routing:{maxParallelByResource:{"cheap-llm-text":2.9}}}), 2);
assert.equal(resourceLimit("cheap-llm-text", policy, 0), 1, "an explicit zero request ceiling must not mean unlimited concurrency");
assert.equal(effectiveConcurrency({resourceClass:"cheap-llm-text",policy,readyTasks:10,providerConcurrency:"bad"}), 0);
assert.equal(effectiveConcurrency({resourceClass:"cheap-llm-text",policy,readyTasks:10,remainingTokens:1000,estimatedTokensPerTask:"bad"}), 0);

// A provider-deferred parent cleanly defers its descendants instead of being misreported as a DAG
// cycle or failed parent. The reducer never publishes a partial result and the wake signal is once.
let wakeCalls = 0;
let deferRuns = 0;
const nextEligibleAt = "2030-01-01T00:00:00.000Z";
const deferred = await runWorkerDag({
  policy,
  resourceClass: "cheap-llm-text",
  tasks: [
    {taskId: "quota-root", dependencies: []},
    {taskId: "quota-child", dependencies: ["quota-root"]},
  ],
  quota: task => task.taskId === "quota-root"
    ? {authoritative:true, providerConcurrency:0, nextEligibleAt}
    : {authoritative:true, providerConcurrency:1},
  reserve: () => { throw new Error("a zero-capacity task must not reserve"); },
  runTask: async () => { deferRuns += 1; },
  reduce: () => { throw new Error("deferred DAG must not reduce"); },
  wake: rows => {
    wakeCalls += 1;
    assert.deepEqual(rows.map(row => row.taskId), ["quota-root", "quota-child"]);
  },
});
assert.equal(deferRuns, 0);
assert.equal(wakeCalls, 1);
assert.equal(deferred.reducerCalled, false);
assert.deepEqual(deferred.tasks.map(task => [task.taskId, task.status]), [["quota-root","deferred"],["quota-child","deferred"]]);
assert.equal(deferred.deferred[1].nextEligibleAt, nextEligibleAt, "dependency defer inherits the controlling eligibility time");

// An unauthoritative or malformed zero-capacity result must fail closed instead of leaving the
// same ready task pending forever. This protects the supervisor from a synchronous scheduler spin
// when a quota signal is absent, stale, or malformed.
caught = null;
let zeroCapacityRuns = 0;
try {
  await runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [{taskId: "zero-capacity", dependencies: []}],
    quota: () => ({providerConcurrency: 0}),
    runTask: async () => { zeroCapacityRuns += 1; },
  });
} catch (error) { caught = error; }
assert(caught instanceof AggregateError, "unauthoritative zero capacity must reject as a bounded quota failure");
assert.deepEqual(caught.workerFailures?.[0], {
  taskId: "zero-capacity",
  phase: "quota",
  name: "Error",
  message: "quota capacity is zero without authoritative deferral",
  code: "E_QUOTA_CAPACITY_ZERO",
});
assert.equal(zeroCapacityRuns, 0, "a zero-capacity task must never launch");

// A cooling-down branch must never park unrelated ready work. The scheduler immediately spends
// that time on independent tasks, then returns only the blocked dependency chain as deferred. This
// is the no-arbitrary-sleep/work-stealing invariant for provider waits.
const independentRuns = [];
let mixedWakeRows = null;
const mixedDeferred = await runWorkerDag({
  policy,
  resourceClass: "cheap-llm-text",
  tasks: [
    {taskId: "cooling-root", dependencies: []},
    {taskId: "cooling-child", dependencies: ["cooling-root"]},
    {taskId: "independent-ready", dependencies: []},
  ],
  quota: task => task.taskId === "cooling-root"
    ? {authoritative:true, providerConcurrency:0, nextEligibleAt}
    : {authoritative:true, providerConcurrency:1},
  reserve: task => ({taskId: task.taskId}),
  release: async () => {},
  runTask: async task => {
    independentRuns.push(task.taskId);
    return `${task.taskId}-done`;
  },
  reduce: () => { throw new Error("mixed deferred DAG must not publish a partial reduction"); },
  wake: rows => { mixedWakeRows = rows.map(row => row.taskId); },
});
assert.deepEqual(independentRuns, ["independent-ready"], "quota wait on one branch must not idle independent ready work");
assert.deepEqual(mixedWakeRows, ["cooling-root", "cooling-child"], "only the blocked dependency chain is deferred");
assert.deepEqual(mixedDeferred.tasks.map(task => [task.taskId, task.status]), [
  ["cooling-root", "deferred"],
  ["cooling-child", "deferred"],
  ["independent-ready", "done"],
]);
assert.equal(mixedDeferred.reducerCalled, false, "a partially deferred DAG cannot publish a final reduction");

// Quota/reservation/release code is part of the same failure boundary. No exception from those
// callbacks may escape while siblings are still running, and a release failure cannot look like a
// successful task.
let quotaSiblingFinished = false;
caught = null;
try {
  await runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [
      {taskId: "quota-sibling", dependencies: []},
      {taskId: "quota-throws", dependencies: []},
    ],
    quota: task => {
      if (task.taskId === "quota-throws") throw new Error("quota state unreadable");
      return {requested:2, providerConcurrency:2};
    },
    runTask: async task => {
      if (task.taskId === "quota-sibling") {
        await new Promise(resolve => setImmediate(resolve));
        quotaSiblingFinished = true;
      }
    },
  });
} catch (error) { caught = error; }
assert(caught instanceof AggregateError);
assert.equal(caught.workerFailures?.[0]?.phase, "quota");
assert.equal(quotaSiblingFinished, true, "quota callback failure drains a sibling already in flight");

caught = null;
try {
  await runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [{taskId:"reserve-throws",dependencies:[]}],
    quota: () => ({authoritative:true,providerConcurrency:1}),
    reserve: () => { throw new Error("reservation store unavailable"); },
    runTask: async () => { throw new Error("must not run"); },
  });
} catch (error) { caught = error; }
assert(caught instanceof AggregateError);
assert.equal(caught.workerFailures?.[0]?.phase, "reserve");

caught = null;
try {
  await runWorkerDag({
    policy,
    resourceClass: "cheap-llm-text",
    tasks: [{taskId:"release-throws",dependencies:[]}],
    quota: () => ({authoritative:true,providerConcurrency:1}),
    reserve: () => ({id:"reservation"}),
    release: async () => { throw new Error("reservation release failed"); },
    runTask: async () => "completed-provider-call",
  });
} catch (error) { caught = error; }
assert(caught instanceof AggregateError);
assert.equal(caught.workerFailures?.[0]?.phase, "release");
assert.equal(caught.tasks?.[0]?.status, "failed", "release failure cannot leave the task marked done");

console.log("test_worker_scheduler_failure: PASS (failures drain, cycles preflight, malformed quota fails closed, deferred branches do not idle independent work, cleanup errors are contained)");
