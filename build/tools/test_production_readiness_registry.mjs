#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const readJson = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const map = readJson("production/EXECUTION_MAP.json");
const pkg = readJson("package.json");
const registry = readJson("build/audit/production_readiness_registry.json");
const gateways = readJson("build/config/review_gateway_policy.json");

const expectedIds = Array.from({length: 30}, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
assert.deepEqual((map.stages || []).map(stage => stage.id), expectedIds, "execution map must remain a contiguous S01-S30 contract");
assert.equal(new Set(map.stages.map(stage => stage.id)).size, 30, "S01-S30 stage IDs must be unique");
assert.equal(map.project, "Wassup Doc", "universal execution map must identify the engine, not one channel project");
assert.equal(map.normalOperation, "persistent-autopilot-zero-touch");
assert.deepEqual(map.userStops, [], "normal S01-S30 production must not encode obsolete routine human stops");

const packageScripts = new Set(Object.keys(pkg.scripts || {}));
const missing = [];
for (const stage of map.stages || []) {
  if (stage.script && !packageScripts.has(stage.script)) missing.push(`${stage.id}.script=${stage.script}`);
  for (const step of stage.persistentSupervisor?.workflow || []) {
    if (step.packageScript && !packageScripts.has(step.packageScript)) missing.push(`${stage.id}.${step.id}=${step.packageScript}`);
  }
  if (stage.staleRecovery?.packageScript && !packageScripts.has(stage.staleRecovery.packageScript)) missing.push(`${stage.id}.staleRecovery=${stage.staleRecovery.packageScript}`);
}
assert.deepEqual(missing, [], `every mapped package route must exist: ${missing.join(", ")}`);

assert.deepEqual(registry.pipeline.expectedStageRange, [1, 30]);
assert.equal(registry.pipeline.executionMapIsAuthority, true);
assert.equal(registry.pipeline.offlineContractState, "TESTED");
assert.equal(registry.pipeline.fullEpisodeProductionState, "NOT_YET_PROVEN", "offline tests must not be mislabeled as a completed real S01-S30 episode");
assert.equal(registry.capabilities["semantic-frame-qa-s27"].state, "TESTED", "S27 semantic QA is implemented/tested, not a deferred capability");

// Portability foundations that are already code-backed must not be mislabeled as the future
// analytics-learning adaptive director. The latter remains canary-gated, while the former are part
// of the current release and have dedicated regressions.
for (const id of ["domain-strategy-dispatch", "resolved-creative-contract", "style-profile-registry", "multilingual-language-routing", "spatial-visual-policy", "cross-context-portability"]) {
  assert.equal(registry.capabilities[id].state, "TESTED", `${id} is an installed/tested V1 foundation, not a merely declared future idea`);
}
assert.equal(registry.capabilities["adaptive-creative-director"].state, "DECLARED");
assert.equal(registry.capabilities["adaptive-creative-director"].activation, "POST_V1_MEASURED_CANARY_GATED");
for (const id of ["transition-policy", "audio-event-policy", "narrative-intelligence-policy", "presenter-mode-policy"]) {
  assert.equal(registry.capabilities[id].state, "TESTED", `${id} is resolved by S07 and supplied to its declared downstream authoring stage(s)`);
  assert.equal(registry.capabilities[id].productionProven, false, `${id} cannot become production-proven before real episode evidence exists`);
}

const s19 = map.stages.find(stage => stage.id === "S19")?.outerSupervisor?.workflow?.find(step => step.id === "author-music-plan");
const s20 = map.stages.find(stage => stage.id === "S20")?.outerSupervisor?.workflow?.find(step => step.id === "author-generated-sfx-plan-if-needed");
const s21 = map.stages.find(stage => stage.id === "S21")?.outerSupervisor?.workflow?.find(step => step.id === "author-storyboard-revision");
for (const required of ["build/creative_contract.json", "build/config/narrative_intelligence.json"])
  assert.ok(s19?.inputs?.includes(required), `S19 must consume ${required}`);
for (const required of ["build/creative_contract.json", "build/config/audio_event_policy.json", "build/config/transition_policy.json"])
  assert.ok(s20?.inputs?.includes(required), `S20 must consume ${required}`);
for (const required of ["build/creative_contract.json", "build/config/transition_policy.json", "build/config/audio_event_policy.json", "build/config/narrative_intelligence.json", "build/config/presenter_modes.json"])
  assert.ok(s21?.inputs?.includes(required), `S21 must consume ${required}`);
assert.match(s21?.instruction || "", /visible transitions need a semantic reason/i);
assert.match(s21?.instruction || "", /sound follows authored events rather than cuts/i);
assert.match(s21?.instruction || "", /presenter use must match the resolved ACTIVE mode/i);

for (const id of ["bluesminds-review-route", "agentrouter-review-route", "orcarouter-review-route"]) {
  assert.equal(registry.capabilities[id].activation, "UNQUALIFIED", `${id} must stay disabled until live key-bound qualification evidence exists`);
}
for (const [id, gateway] of Object.entries(gateways.gateways || {})) {
  assert.equal(gateway.defaultRouteState, "UNQUALIFIED", `${id} catalog/key presence must not automatically activate production review`);
}
assert.equal(gateways.qualificationRequired, true);
assert.equal(gateways.authoritativeAutoRouting, false);
// This policy currently governs the maintenance/qualification harness only; it cannot change an
// S15/S27 production route because no production consumer reads it yet. Once a gateway is proven
// against real evidence and wired into production, its activation policy becomes gate-tracked in
// that same protected wiring commit rather than pretending an unwired catalog is production state.
assert.equal(registry.capabilities["external-review-gateway-adapter"].state, "IMPLEMENTED");
assert.equal(registry.capabilities["external-review-gateway-adapter"].productionProven, false);
assert.equal(registry.capabilities["external-review-gateway-qualification"].state, "TESTED");
assert.equal(registry.capabilities["external-review-gateway-qualification"].activation, "LIVE_EVIDENCE_REQUIRED");

const render = read("build/tools/prepare_concat.mjs");
assert.doesNotMatch(render, /const candidates=[^\n]*_rendered\.mp4/, "concat must not accept the dead flat render convention");
const pending = read("build/audit/pending_hardcoded_fixes_chunk5.md");
assert.doesNotMatch(pending, /^# Pending HARDCODED-tier fixes/m, "resolved hardcoded render finding cannot remain marked pending");

const tooling = read("TOOLING_DECISIONS.md");
const migration = read("MIGRATION_ROADMAP.md");
assert.match(tooling, /TwelveLabs \| \*\*historical experiment, not current production route\*\*/i, "tooling inventory must keep TwelveLabs out of current production routing");
assert.match(migration, /TwelveLabs is \*\*not a current production route\*\*/i, "migration roadmap must agree that TwelveLabs is historical unless re-adopted by evidence");
assert.doesNotMatch(migration, /wired as tier-2 arbitration/i, "stale TwelveLabs production-wired wording must not return");

const afterV1 = read("AFTER_AUTONOMY_V1.md");
assert.match(afterV1, /Nothing here is in flight/i, "post-V1 roadmap must keep adoption-gated work out of the current production release");
assert.match(afterV1, /No new architectural work without evidence from a failing fixture or a real canary/i, "deferred capabilities require a failing fixture or measured canary, not speculative installation");

console.log("test_production_readiness_registry: PASS (contiguous zero-touch S01-S30 routes, wired creative policies, truthful lifecycle state, tooling-roadmap agreement, package reachability, external-gateway qualification boundary)");
