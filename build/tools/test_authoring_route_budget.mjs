#!/usr/bin/env node
// Every authoring route (A01-A04 and the benchmark classifier) is admitted by the output budget with its provider/model
// capacity, and no caller passes the task's own maxTokens as the provider capacity (that rejected every EP001 A02 call).
import assert from "node:assert/strict";
import fs from "node:fs";
import {admitOutputBudget} from "./lib/llm_limits.mjs";

const routing = JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8"));
const tasks = ["topic-candidates", "research-queries", "research-extract", "script-brief", "script-package-brief", "script-hook-variants",
  "script-hook-tournament", "script-outline", "script-draft", "script-revise", "script-independent-review", "script-pairwise-review", "benchmark-shot-classify"];
for (const task of tasks) {
  const route = routing.tasks[task];
  if (!route) { assert.notEqual(task, "research-queries", "research-queries route exists"); continue; }
  const capacity = route.provider === "gemini" ? routing.geminiModelLimits?.[route.model]?.maxOutputTokens : routing.providerOutputLimits?.[route.provider]?.[route.model]?.maxOutputTokens;
  assert.ok(Number.isInteger(capacity), `${task}: ${route.provider}/${route.model} declares its output capacity`);
  const admission = admitOutputBudget({requestedOutputTokens: route.maxTokens, providerMaxOutputTokens: capacity, provider: route.provider, model: route.model});
  assert.equal(admission.ok, true, `${task}: ${admission.reason || "admitted"}`);
}
for (const file of ["build/tools/author_script.mjs", "build/tools/research_retrieve.mjs", "build/tools/topic_candidates.mjs"]) {
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /providerMaxOutputTokens:\s*route\.maxTokens/u, `${file} must not pass the task ceiling as provider capacity`);
}
console.log("test_authoring_route_budget: PASS (authoring routes admitted with provider capacity)");
