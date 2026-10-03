import assert from "node:assert/strict";
import fs from "node:fs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";

const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
const fixtureEpisode = assertFixtureEpisode(`EP${fixtureSeries}03`, "exercise production routing policy");
assert.match(fixtureEpisode, /^EP\d{3}$/);
const llm = JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8"));
const workers = JSON.parse(fs.readFileSync("build/config/worker_orchestration.json", "utf8"));
for (const [name, config] of [["llm routing", llm], ["worker orchestration", workers]]) {
  const configuredModels = [];
  const collectRouteModels = (value, key = "") => {
    if (key === "exclusiveWith") return;
    if (Array.isArray(value)) {
      for (const item of value) collectRouteModels(item, key);
    } else if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) collectRouteModels(child, childKey);
    } else if (typeof value === "string" && /model/i.test(key)) {
      configuredModels.push(value.toLowerCase());
    }
  };
  collectRouteModels(config);
  assert.ok(configuredModels.every(model => !/gpt-6-astra|gpt-6-sol/.test(model)), `${name} cannot route production to Astra or Sol`);
}
assert.deepEqual(llm.creativeAuthorRoute, {provider: "claude-local", model: "claude-opus-5-5", reasoningEffort: "medium", mayAccept: false});
assert.equal(llm.opusOutageAction, "PAUSE_CHECKPOINT");
for (const task of ["p07-base-allocation", "p08-gap-resolution"]) {
  assert.equal(llm.tasks[task].provider, "claude-local", `${task} remains Opus-owned`);
  assert.equal(llm.tasks[task].model, "claude-opus-5-5", `${task} cannot substitute Luna on outage`);
  assert.equal(llm.tasks[task].onUnavailable, "PAUSE_CHECKPOINT");
}
for (const route of [llm.boundedWorkerRoute, workers.productionRoutes.boundedWorkerRoute]) {
  assert.deepEqual(route.routes.map(row => row.id), ["codex-a", "codex-b", "agent-space-overflow"]);
  assert.ok(route.routes.every(row => row.model === "gpt-6-luna"));
  assert.equal(route.mayAccept, false);
}
assert.equal(llm.boundedWorkerRoute.scope.join(","), "extraction,scoring,query-expansion");
assert.equal(llm.geminiObserverRoutes.mayAccept, false);
assert.equal(workers.productionRoutes.geminiObserverRoutes.mayAccept, false);
console.log("test_production_routing: PASS");
