#!/usr/bin/env node
// preship-pool-critical-path-priority: the longest recorded preship tests run at normal priority.
import assert from "node:assert/strict";
import fs from "node:fs";
import {poolPriorityTests} from "./affected_tests.mjs";

const selected = values => [...poolPriorityTests(Object.keys(values), values)];
assert.deepEqual(selected({a: 900_000, b: 500_000, c: 300_000, d: 100_000}), ["a", "b"]);
assert.deepEqual(selected({a: 900_000, b: 300_000}), ["a"]);
assert.deepEqual(selected({a: 119_999, b: 90_000}), []);
assert.deepEqual([...poolPriorityTests(["known", "unknown"], new Map([["known", 240_000]]))], ["known"], "unknown durations are ignored");

const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
assert.ok(source.includes('process.env.TQP_POOL_PRIORITY === "0" ? new Set()'), "TQP_POOL_PRIORITY=0 disables normal-priority selection");
assert.ok(source.includes("if (priority.size > 0 && !priority.has(normalize(test)))"), "only tests outside the priority set are lowered");
assert.ok(source.includes("os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)"), "non-priority children use below-normal priority");
console.log("test_pool_priority: PASS");
