import assert from "node:assert/strict";
import test from "node:test";
import {poolLanePlan, runPoolLanes, orderSerialLaneTests} from "./affected_tests.mjs";

const tests = [
  "build/tools/test_auto_repair_runner.mjs",
  "build/tools/test_engine_release_train.mjs",
  "build/tools/test_channel_projects.mjs",
  "build/tools/test_p_recovery_memo.mjs",
  "build/tools/test_general_probe.mjs",
];
const durations = new Map([
  [tests[0], 44_000],
  [tests[1], 748_000],
  [tests[2], 26_000],
  [tests[3], 200_000],
]);

test("serial lanes start with the pool and use longest-processing-time order", async () => {
  assert.deepEqual(orderSerialLaneTests(process.cwd(), tests.slice(0, 3), {durations}), [tests[1], tests[0], tests[2]]);
  const plan = poolLanePlan(process.cwd(), tests, 3, {durations});
  const byResource = new Map(plan.map(lane => [lane.resource, lane]));
  assert.deepEqual(byResource.get("git-heavy").queue.map(index => tests[index]), [tests[1], tests[0], tests[2]]);
  assert.deepEqual(byResource.get("fs-heavy").queue.map(index => tests[index]), [tests[3]]);
  assert.equal(byResource.get("git-heavy").workers, 3, "git-heavy runs three wide (2026-10-11: one serial lane set preship wall clock)");
  assert.equal(byResource.get("fs-heavy").workers, 1);

  const started = [];
  let releaseResolve;
  const release = new Promise(resolve => { releaseResolve = resolve; });
  const running = runPoolLanes(plan, async index => { started.push(index); await release; }, {freemem: () => Infinity});
  await new Promise(resolve => setImmediate(resolve));
  const firstByLane = plan.flatMap(lane => lane.queue.slice(0, lane.workers));
  assert.deepEqual(new Set(started), new Set(firstByLane), "every lane enters at pool start");
  releaseResolve();
  await running;
});

console.log("test_w471_pool_tail: PASS (serial lanes launch at t=0 and order by recorded duration)");
