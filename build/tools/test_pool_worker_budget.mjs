#!/usr/bin/env node
// preship-pool-cpu-bounded-budget (W641): the preship pool never runs more workers than CPUs - 1 (ship 20261018f ran 15 workers on 12 CPUs; pooled tests ran up to 16x
// slower than solo). Resource lanes keep their caps; the general lane gets the remainder, never fewer than two.
import assert from "node:assert/strict";
import fs from "node:fs";
import {poolWorkerBudget} from "./lib/hardening_test_catalog.mjs";

assert.deepEqual(poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 7, "fs-heavy": 4}}),
  {total: 11, general: 6, resources: {"git-heavy": 3, "fs-heavy": 2}});
assert.equal(poolWorkerBudget({cpuCount: 4, requestedGeneral: 8, resourceQueues: {"git-heavy": 7, "fs-heavy": 4}}).general, 2, "general keeps a floor of two");
assert.deepEqual(poolWorkerBudget({cpuCount: 12, requestedGeneral: 8, resourceQueues: {"git-heavy": 1}}).resources, {"git-heavy": 1}, "a lane never gets more workers than queued tests");
assert.equal(poolWorkerBudget({cpuCount: 12, requestedGeneral: 4, resourceQueues: {}}).general, 4, "the requested general concurrency is an upper bound");
assert.throws(() => poolWorkerBudget({cpuCount: 0, requestedGeneral: 8, resourceQueues: {}}), TypeError);
assert.throws(() => poolWorkerBudget({cpuCount: 12, requestedGeneral: 1.5, resourceQueues: {}}), TypeError);

const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
assert.ok(source.includes("poolWorkerBudget({cpuCount: os.cpus().length, requestedGeneral: concurrency, resourceQueues})"), "poolLanePlan sizes lanes from the CPU budget");
assert.ok(source.includes("Math.min(budget.general, queue.length)"), "the general lane never exceeds its queue");
console.log("test_pool_worker_budget: PASS");
