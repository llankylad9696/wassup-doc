#!/usr/bin/env node
// preship-pool-cpu-bounded-budget (W641): the preship pool never runs more workers than CPUs - 1 (ship 20261018f ran 15 workers on 12 CPUs; pooled tests ran up to 16x
// slower than solo). Resource lanes keep their caps; the general lane gets the remainder, never fewer than two.
import assert from "node:assert/strict";
import fs from "node:fs";
import {poolLanePlan} from "./affected_tests.mjs";
import {poolWorkerBudget} from "./lib/hardening_test_catalog.mjs";

assert.deepEqual(poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 7, "fs-heavy": 4}}),
  {total: 11, general: 6, resources: {"git-heavy": 3, "fs-heavy": 2}});
assert.equal(poolWorkerBudget({cpuCount: 4, requestedGeneral: 8, resourceQueues: {"git-heavy": 7, "fs-heavy": 4}}).general, 2, "general keeps a floor of two");
assert.deepEqual(poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 1}}).resources, {"git-heavy": 1}, "a lane never gets more workers than queued tests");
assert.equal(poolWorkerBudget({cpuCount: 12, requestedGeneral: 4, resourceQueues: {}}).general, 4, "the requested general concurrency is an upper bound");
const constrained = poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 7, "fs-heavy": 4}, machineGranted: 3, generalQueueLength: 10});
assert.equal(constrained.total, 3, "the machine grant caps the pool's combined worker budget");
assert.equal(constrained.general + Object.values(constrained.resources).reduce((sum, workers) => sum + workers, 0), 3);
assert.deepEqual(constrained.resources, {"git-heavy": 1, "fs-heavy": 1});
const resourceOnly = poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 4}, machineGranted: 1, generalQueueLength: 0});
assert.equal(resourceOnly.general, 0);
assert.equal(resourceOnly.resources["git-heavy"], 1, "a resource-only suite still receives its one worker");
const narrowPlan = poolLanePlan(process.cwd(), ["test_channel_init_portability.mjs", "test_p_recovery_memo.mjs", "test_general.mjs"], 1, {machineGranted: 1});
assert.equal(narrowPlan.reduce((sum, lane) => sum + lane.workers, 0), 1);
assert.deepEqual(narrowPlan.flatMap(lane => lane.queue).sort(), [0, 1, 2], "narrow grants fold queues without skipping tests");
assert.throws(() => poolWorkerBudget({cpuCount: 0, requestedGeneral: 8, resourceQueues: {}}), TypeError);
assert.throws(() => poolWorkerBudget({cpuCount: 12, requestedGeneral: 1.5, resourceQueues: {}}), TypeError);

const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
assert.ok(source.includes("machineGranted: concurrency}), runOne"), "the pool runner passes its machine grant into poolLanePlan");
assert.ok(source.includes("options.machineGranted") && source.includes("generalQueueLength"), "poolLanePlan caps resource and general lanes when given a machine grant");
assert.ok(source.includes("workers: resource === \"general\" ? budget.general : budget.resources[resource]"), "pool lanes use the machine-capped worker allocation");
console.log("test_pool_worker_budget: PASS");
