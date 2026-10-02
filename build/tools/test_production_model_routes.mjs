#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = relative => JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
const forbiddenPattern = /astra|gpt-6-sol|5\.6-sol/i;
const isForbiddenModel = value => typeof value === "string" && forbiddenPattern.test(value);

function findForbiddenModelRoutes(value, source, route = source, key = "") {
  const findings = [];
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
console.log("PASS production route guard scans task, fallback, creative, worker orchestration, and supervisor policy models; Astra and Sol fixtures are rejected");
