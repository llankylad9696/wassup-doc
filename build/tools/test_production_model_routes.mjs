#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import {P_ROUTE_CLIENT_TASKS} from "./lib/p_route_clients.mjs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {selectWorkers} from "./lib/model_worker_pool.mjs";
import {resolveAutomaticRepairRoute, validateRepairReport} from "./lib/automatic_repair.mjs";
import {validateEditorialModelOptions,policyHash} from "./lib/p_editorial_options.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
const routes=readJson("build/config/llm_routing.json"),workerRoutes=readJson("build/config/worker_orchestration.json");
assert.equal(Object.hasOwn(routes.tasks,"p05-adjudicate"),false,"P05 has no Opus adjudication task");
for(const [name,provider,model,effort] of [["p01-context-extract","codex-subscription","gpt-6-luna","medium"],["p01-context-adjudicate","claude-local","claude-opus-5-5","high"],["p05-relevance","codex-subscription","gpt-6-luna","medium"],["p07-independent-review","codex-subscription","gpt-6-luna","high"],["p08-independent-review","codex-subscription","gpt-6-luna","high"],["p09-independent-review","codex-subscription","gpt-6-luna","high"],["p12-independent-review","codex-subscription","gpt-6-luna","high"],["p12-creative-acceptance","claude-local","claude-opus-5-5","high"]]) {const task=routes.tasks?.[name];assert.equal(task?.provider,provider,`${name} provider`);assert.equal(task?.model,model,`${name} model`);assert.equal(task?.reasoningEffort,effort,`${name} effort`);assert.equal(task?.mayAccept,false,`${name} acceptance authority`);assert.equal(task?.fallbackModels,undefined,`${name} may not overflow to another route`);}
assert.deepEqual(Object.fromEntries(["p01-context-extract","p05-relevance","p07-independent-review","p08-independent-review","p09-independent-review","p12-independent-review"].map(name=>[name,routes.tasks[name].maxTokens])),{"p01-context-extract":16000,"p05-relevance":1500,"p07-independent-review":8000,"p08-independent-review":8000,"p09-independent-review":8000,"p12-independent-review":6000});
assert.equal(routes.independentReviewerRoute.provider,"codex-subscription");
assert.equal(routes.productionLunaTransport.agentSpaceEnabled,false);
for(const name of ["p07-base-allocation","p07-overlay-resolution","p08-gap-resolution","p09-audio-selection"]){assert.equal(routes.tasks[name].editorialOptionsRef,routes.editorialModelOptions.id);assert.equal(routes.tasks[name].mayAccept,false);assert.equal(routes.tasks[name].fallbackModels,undefined);}
assert.deepEqual(routes.independentReviewerRoute.tasks,["p07-independent-review","p08-independent-review","p09-independent-review","p12-independent-review"]);assert.equal(routes.independentReviewerRoute.reasoningEffort,"high");assert.deepEqual(workerRoutes.productionRoutes.independentReviewerRoute.tasks,routes.independentReviewerRoute.tasks);
for(const [tier,tasks] of Object.entries(P_ROUTE_CLIENT_TASKS))for(const [name,effort] of Object.entries(tasks)){const configured=routes.tasks[name]?.reasoningEffort||routes.editorialModelOptions.reasoningEffort;assert.equal(configured,effort,`${tier}.${name} route client effort`);}assert.equal(P_ROUTE_CLIENT_TASKS.opus["youtube-metadata-draft"],"high");
const forbiddenPattern = /astra|gpt-6-sol|5\.6-sol/i;
const isForbiddenModel = value => typeof value === "string" && forbiddenPattern.test(value);

function findForbiddenModelRoutes(value, source, route = source, key = "") {
  const findings = [];
  if(source.endsWith("llm_routing.json")&&route.endsWith(".editorialModelOptions")&&value?.id==="p07-p09-editorial-v1")return findings;
  if (Array.isArray(value)) {
    for (const [index, child] of value.entries()) findings.push(...findForbiddenModelRoutes(child, source, `${route}[${index}]`, key));
    return findings;
  }
  if (!value || typeof value !== "object") {
    if (/(?:models?|modelname|modelid)$/i.test(key) && isForbiddenModel(value)) findings.push(`${route}=${value}`);
    return findings;
  }
  for (const [name, child] of Object.entries(value)) {
    findings.push(...findForbiddenModelRoutes(child, source, `${route}.${name}`, name));
  }
  return findings;
}

function findForbiddenRoutes(sources) {
  const findings = [];
  for (const [source, config] of Object.entries(sources)) {
    findings.push(...findForbiddenModelRoutes(config, source));
    if (source.endsWith("llm_routing.json")) {
      for (const [index, route] of (config.creativeAuthorRouteAllowlist || []).entries()) {
        if (isForbiddenModel(route)) findings.push(`${source}.creativeAuthorRouteAllowlist[${index}]=${route}`);
      }
    }
  }
  return findings;
}

function findUnboundedEfforts(value, route = "root", key = "") {
  if (Array.isArray(value)) return value.flatMap((child, index) => findUnboundedEfforts(child, `${route}[${index}]`, key));
  if (!value || typeof value !== "object") return key === "reasoningEffort" && !["medium", "high"].includes(value) ? [`${route}=${value}`] : [];
  return Object.entries(value).flatMap(([name, child]) => findUnboundedEfforts(child, `${route}.${name}`, name));
}

const routeSources = {
  "build/config/llm_routing.json": readJson("build/config/llm_routing.json"),
  "build/config/worker_orchestration.json": readJson("build/config/worker_orchestration.json"),
  "production/SUPERVISOR_POLICY.json": readJson("production/SUPERVISOR_POLICY.json"),
};
function assertAllowed(sources) {
  const findings = findForbiddenRoutes(sources);
  assert.deepEqual(findings, [], `production route sources contain forbidden model ids: ${findings.join(", ")}`);
}

assertAllowed(routeSources);
assert.equal(validateEditorialModelOptions(routes).ok,true,"the exact editorial option group passes its policy validator");
assert.deepEqual(findUnboundedEfforts(routeSources), [], "production routes must reject unbounded xhigh/max effort");
const allowedDecisionRoutes = new Set(["claude-local/claude-opus-5-5", "codex-subscription/gpt-6-luna", "agent-space/gpt-6-luna"]);
assert.equal(validateEditorialModelOptions(routeSources["build/config/llm_routing.json"]).ok,true,"the exact W363 editorial option group is valid");
assert.deepEqual(routeSources["build/config/llm_routing.json"].editorialModelOptions.models,["claude-opus-5-5"],"user 2026-10-12: creative decisions are Opus 5.5 only (DECISIONS.md)");
assert.match(policyHash(routeSources["build/config/llm_routing.json"]),/^sha256:[a-f0-9]{64}$/);
for(const models of [["gpt-6-astra"],["gpt-6-sol"],["claude-opus-5-5"],["gpt-6-sol","claude-opus-5-5"],["claude-opus-5-5","gpt-6-astra","gpt-6-sol"]])assert.equal(validateEditorialModelOptions({...routeSources["build/config/llm_routing.json"],editorialModelOptions:{...routeSources["build/config/llm_routing.json"].editorialModelOptions,models}}).ok,true);
for(const models of [[],["gpt-6-astra","gpt-6-astra"],["gpt-6-luna"],["astra"],["gpt-6-astra","foreign-model"],["gpt-6-astra","gpt-6-sol","claude-opus-5-5","extra"]])assert.equal(validateEditorialModelOptions({...routes,editorialModelOptions:{...routes.editorialModelOptions,models}}).ok,false,`invalid option list ${models}`);
for(const inject of [copy=>copy.tasks["p07-base-allocation"].model="gpt-6-astra",copy=>copy.tasks["p01-context-adjudicate"].fallbackModels=["gpt-6-sol"],copy=>copy.creativeAuthorRouteAllowlist.push("codex-subscription/gpt-6-astra"),copy=>copy.editorialModelOptions.extra="gpt-6-sol",copy=>copy.tasks["foreign-p07-task"]={editorialOptionsRef:"p07-p09-editorial-v1"}]){const copy=structuredClone(routes);inject(copy);assert.equal(validateEditorialModelOptions(copy).ok,false,"a valid group cannot exempt a forbidden sibling field");}
for (const [taskName, route] of Object.entries(routeSources["build/config/llm_routing.json"].tasks || {})) {
  if(route.editorialOptionsRef==="p07-p09-editorial-v1"){assert(["p03-visual-plan","p07-base-allocation","p07-overlay-resolution","p08-gap-resolution","p09-audio-selection"].includes(taskName));continue;}
  const key = `${route.provider}/${route.model}`;
  if (route.provider === "gemini") assert.equal(route.mayAccept, false, `${taskName} Gemini observation route must be non-authoritative`);
  // W629 (user 2026-10-17 "On tie breaks you can also use haiku surely at low cost"): Haiku only breaks a split vote, never accepts alone.
  // DECISIONS "P12 media review: accepts are confirmed; tie-break never stops production (2026-10-18)": Haiku is also the image-only
  // P12 tie-break when gemini-3.8-flash is unavailable. Both routes are non-accepting.
  else if (key === "claude-local/claude-haiku-5-5") assert.ok(["semantic-frame-review-tiebreak", "p12-media-tiebreak-image"].includes(taskName) && route.mayAccept === false, `${taskName}: Haiku is approved only as a non-accepting tie-break (treatment review or P12 image)`);
  else assert(allowedDecisionRoutes.has(key), `${taskName} must use an approved production route, found ${key}`);
  for (const model of route.fallbackModels || []) assert(!/astra|gpt-6-sol|opencode/i.test(model), `${taskName} fallback must reject ${model}`);
}
for (const route of routeSources["build/config/worker_orchestration.json"].productionRoutes?.boundedWorkerRoute?.routes || []) {
  assert(allowedDecisionRoutes.has(`${route.adapter}/${route.model}`), `bounded worker route ${route.id} is outside the Opus/Luna allowlist`);
}
assert.deepEqual((routeSources["build/config/worker_orchestration.json"].productionRoutes?.boundedWorkerRoute?.routes || []).map(route => route.id), ["codex-a", "codex-b", "agent-space-overflow"], "Luna quota fallback order is Codex A, Codex B, then Agent.Space");
assert.equal(routeSources["build/config/worker_orchestration.json"].routingContract?.localLuna?.fallback?.condition, "codex-quota-exhausted", "Agent.Space Luna overflow is quota-gated");
assert.equal(routeSources["build/config/worker_orchestration.json"].productionRoutes?.geminiObserverRoutes?.mayAccept, false, "Gemini observers cannot accept or decide");
assert.equal(routeSources["build/config/worker_orchestration.json"].productionRoutes?.opusOutageAction, "PAUSE_CHECKPOINT", "Opus outage must park the checkpoint without substitution");
assert(!routeSources["build/config/worker_orchestration.json"].director?.delegatesTo?.some(value => /dynamic-opencode|opencode/i.test(value)), "OpenCode catalog workers are not production delegates");
assert.equal(routeSources["build/config/worker_orchestration.json"].director?.freeModelDiscovery?.enabled, false, "episode tasks cannot turn on dynamic OpenCode catalog routing");
assert.deepEqual(resolveAutomaticRepairRoute(ROOT), {model: "gpt-6-luna", adapter: "codex-subscription", reasoningEffort: "high", maxOutputTokens: routeSources["build/config/llm_routing.json"].ceilings.perCallMaxTokens}, "repair route must require the declared Luna effort and per-call ceiling");
assert.equal(resolveAutomaticRepairRoute(ROOT, {quotaLive: true}).adapter, "agent-space", "repair overflow selects Agent.Space only under a live quota marker");
const repairReportFixture = {sourceRevision: "a".repeat(40), requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", requestedEffort: "high", returnedEffort: "high", protocol: "codex-subscription", authorityMode: "opus-fallback", requestId: null, responseId: null, completionStatus: "completed", changedPaths: ["build/tools/fixture.mjs"], tests: ["route fixture"], evidenceHashes: {test: "b".repeat(64)}, unresolvedBlockers: [], nextPermittedAction: "await-engine-release-adoption", usage: {inputTokens: 10, outputTokens: 10}, maxOutputTokens: routeSources["build/config/llm_routing.json"].ceilings.perCallMaxTokens, reservedHeadroomPercent: 35, outputCeiling: {complete: true, truncated: false, finishReason: "stop"}};
const configuredRepairRoute = resolveAutomaticRepairRoute(ROOT);
assert.equal(validateRepairReport(repairReportFixture, configuredRepairRoute).ok, true, "repair reports validate against an explicit configured route");
assert.equal(validateRepairReport(repairReportFixture).ok, false, "repair reports cannot inherit an effort or token default");
const ordinaryWorkerTask = {taskId: "route-fixture", role: "producer", risk: "normal", modality: "text", dependencies: [], requiredCapabilities: ["text"], outputSchema: {type: "object"}, promptVersion: "route-fixture", dynamicPool: false};
assert.equal(selectWorkers({root: ROOT, task: ordinaryWorkerTask}).selected.length, 0, "episode worker tasks cannot select dynamic OpenCode catalog models");
assert.throws(() => selectWorkers({root: ROOT, task: {...ordinaryWorkerTask, dynamicPool: true}}), /isolated engineering diagnostic/, "dynamic catalog selection requires explicit isolated diagnostic scope");
const diagnosticTask = {...ordinaryWorkerTask, dynamicPool: true, engineeringDiagnostic: true, isolatedWorktreeRoot: ROOT, writesEpisodeArtifacts: false, mayAccept: false, gateAuthority: false};
assert.doesNotThrow(() => selectWorkers({root: ROOT, task: diagnosticTask}), "OpenCode remains available to an explicitly isolated engineering diagnostic");
assert.deepEqual(
  {provider: routeSources["build/config/llm_routing.json"].tasks?.["script-critique"]?.provider, model: routeSources["build/config/llm_routing.json"].tasks?.["script-critique"]?.model},
  {provider: "claude-local", model: "claude-opus-5-5"},
  "script-critique must use the local Opus route",
);

for (const model of ["gpt-6-astra", "gpt-6-sol"]) {
  const primary = structuredClone(routeSources);
  primary["build/config/llm_routing.json"].tasks["fixture-primary"] = {provider: "agent-space", model};
  assert(findForbiddenRoutes(primary).length > 0, `primary task route must reject ${model}`);

  const fallback = structuredClone(routeSources);
  fallback["build/config/llm_routing.json"].tasks["fixture-fallback"] = {provider: "claude-local", model: "claude-opus-5-5", fallbackModels: [model]};
  assert(findForbiddenRoutes(fallback).length > 0, `fallback route must reject ${model}`);

  const allowlist = structuredClone(routeSources);
  allowlist["build/config/llm_routing.json"].creativeAuthorRouteAllowlist.push(`agent-space/${model}`);
  assert(findForbiddenRoutes(allowlist).length > 0, `creative allowlist must reject ${model}`);

  const orchestration = structuredClone(routeSources);
  orchestration["build/config/worker_orchestration.json"].routingContract.authority.model = model;
  assert(findForbiddenRoutes(orchestration).length > 0, `worker orchestration route must reject ${model}`);
}

const policyFixture = structuredClone(routeSources);
policyFixture["production/SUPERVISOR_POLICY.json"].reasoning.codexModel = "gpt-6-astra";
assert(findForbiddenRoutes(policyFixture).length > 0, "SUPERVISOR_POLICY reasoning.codexModel is a production route and must be checked");
console.log("PASS production route guard scopes Astra/Sol to the exact four-task option group and rejects forbidden sibling routes");
