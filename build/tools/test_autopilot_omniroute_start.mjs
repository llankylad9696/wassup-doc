import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {ensureOmniRouteForVideoRun, nextStageUsesOmniRoute, runOmniRouteReadyWatcherPass} from "./autopilot.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = "fixture-root";
let ensured = null;
assert.deepEqual(await ensureOmniRouteForVideoRun({root, ensure: async options => {
  ensured = options;
  return {ok: true, started: true};
}}), {ok: true, started: true});
assert.deepEqual(ensured, {root, base: "http://localhost:20128/v1"}, "watcher lifecycle is pinned to the local OmniRoute endpoint");

let passCalled = false;
const result = await runOmniRouteReadyWatcherPass({root, supervisor: {root},
  ensure: async () => { throw new Error("unrouted pass must not check OmniRoute"); },
  run: ({supervisor}) => { passCalled = true; return {status: "progressed", sameSupervisor: supervisor.root === root}; }
});
assert.equal(result.status, "progressed");
assert.equal(result.sameSupervisor, true);
assert.equal(passCalled, true);

passCalled = false;
const fixture = makeTestTempDir("autopilot-omniroute-scope-");
const write = (relative, value) => {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(value));
};
write("production/EXECUTION_MAP.json", {stages: [{id: "configured-omni-stage", persistentSupervisor: {workflow: [{kind: "author", creativeAuthorTask: "omni-task"}]}}, {id: "ordinary-stage", persistentSupervisor: {workflow: [{kind: "deterministic-producer"}]}}]});
write("build/config/llm_routing.json", {tasks: {"omni-task": {provider: "omniroute", model: "configured-model"}}});
write("build/config/review_gateway_policy.json", {gateways: {}});
const supervisorFor = id => ({root: fixture, inspectBoundary: () => ({boundary: {id}})});
assert.equal(nextStageUsesOmniRoute({root: fixture, supervisor: supervisorFor("configured-omni-stage")}), true, "the current route config identifies OmniRoute use without a stage-name list");
assert.equal(nextStageUsesOmniRoute({root: fixture, supervisor: supervisorFor("ordinary-stage")}), false);

passCalled = false;
const held = await runOmniRouteReadyWatcherPass({root: fixture, supervisor: supervisorFor("configured-omni-stage"),
  ensure: async () => { throw new Error("omniroute-start-failed"); },
  run: () => { passCalled = true; return {status: "progressed"}; }
});
assert.equal(held.status, "blocked-omniroute-health");
assert.equal(passCalled, false, "a failed health check holds a pass whose configured next stage uses OmniRoute");

const warning = await runOmniRouteReadyWatcherPass({root: fixture, supervisor: supervisorFor("ordinary-stage"),
  ensure: async () => { throw new Error("unrouted pass must not check OmniRoute"); },
  run: () => { passCalled = true; return {status: "progressed"}; }
});
assert.equal(warning.status, "progressed", "unrelated passes proceed despite a failed OmniRoute check");
assert.equal(warning.warning, undefined, "unrelated passes do not touch OmniRoute");
assert.equal(passCalled, true);
write("build/config/llm_routing.json", {tasks: {}});
assert.equal(nextStageUsesOmniRoute({root:fixture,supervisor:{inspectBoundary:()=>{throw new Error("route-free watcher must skip recovery");}}}),false);
assert.equal((await runOmniRouteReadyWatcherPass({root:fixture,supervisor:{root:fixture,inspectBoundary:()=>{throw new Error("route-free watcher must skip recovery");}},ensure:async()=>{throw new Error("route-free watcher must skip health");},run:()=>({status:"progressed"})})).status,"progressed");
removeTempDirSafe(fixture);

console.log("test_autopilot_omniroute_start: PASS (local endpoint, route-scoped health hold, unrelated pass skips health)");
