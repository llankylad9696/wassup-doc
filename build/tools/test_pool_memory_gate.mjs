#!/usr/bin/env node
// 2026-10-23: on the 17 GB / 15 W laptop the preship pool plus the live pipeline drove the page file to 9.9 GB and pooled tests
// ran 10-20x slower than alone (memo 19 s alone, 337 s pooled). Once the pool runs, a test starts only while enough physical
// memory is free; a test with nothing else running always starts, so a low-memory host still makes progress.
import assert from "node:assert/strict";
import {runPoolLanes, POOL_MIN_FREE_MEMORY_BYTES} from "./affected_tests.mjs";
import {testChildEnvironment} from "./affected_tests.mjs";

assert.ok(POOL_MIN_FREE_MEMORY_BYTES >= 1024 ** 3, "the free-memory floor is at least 1 GiB");
let free = 0, active = 0, peak = 0, waits = 0;
const releases = [], started = [];
const run = index => new Promise(resolve => { active += 1; peak = Math.max(peak, active); started.push(index); releases.push(() => { active -= 1; resolve(); }); });
const sleeps = [];
const pool = runPoolLanes([{queue: [0, 1, 2], workers: 3}], run, {freemem: () => free, minFreeBytes: 100, onWait: () => { waits += 1; },
  sleep: async () => { sleeps.push(1); await new Promise(resolve => setImmediate(resolve)); }});
for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(started, [0], "with no free memory only the first test starts");
assert.ok(waits >= 1 && sleeps.length >= 2, "the others wait and the wait is reported");
free = 1000;
while (started.length < 3) await new Promise(resolve => setImmediate(resolve));
assert.equal(peak, 3, "once memory frees, waiting tests start");
releases.forEach(release => release());
await pool;

let starved = 0;
const serial = runPoolLanes([{queue: [0, 1], workers: 2}], async () => { starved += 1; }, {freemem: () => 0, sleep: () => new Promise(resolve => setImmediate(resolve))});
await serial;
assert.equal(starved, 2, "a starved host still runs every test, one at a time");

const env = testChildEnvironment({PATH: process.env.PATH});
assert.ok(/tqp-tests$/.test(env.TEMP) && env.TMP === env.TEMP && env.TQP_TEST_TEMP_ROOT === env.TEMP, "test children write temp files under the one excluded root");
assert.equal(testChildEnvironment({...env}).TEMP, env.TEMP, "nested runners keep the same root");
console.log("test_pool_memory_gate: PASS");
