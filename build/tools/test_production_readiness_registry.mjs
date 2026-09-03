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
assert.deepEqual(registry.pipeline.requiredProofBeforeProductionProven, {
  completeEpisodes: 1,
  episode: "EP002",
  channel: "Grocery Verdict",
  exactProtectedEngineRequired: true,
  manualStateEdits: 0,
  normalSourceEdits: 0,
  unboundedRetries: 0,
  falseCompletion: 0,
  acceptedProgressRegression: 0,
}, "final real threshold must remain Grocery Verdict EP002 on the exact protected engine with zero integrity exceptions");
assert.deepEqual(registry.pipeline.promotionGate, {
  command: "npm run goal:status",
  requiredRow: "real-ep002-s0-s30",
  evidenceRoot: "production/completed",
  prospectiveEvidenceRequired: true,
  syntheticQualificationAccepted: false,
  mutatesLifecycleState: false,
}, "final real gate must remain Grocery Verdict EP002-specific, prospective, synthetic-excluding, and observational");
assert.equal(pkg.scripts?.["goal:status"], "node build/tools/build1_goal_completion_gate.mjs", "final real proof row must be package-reachable through the protected whole-goal evaluator");
assert.equal(registry.capabilities["semantic-frame-qa-s27"].state, "TESTED", "S27 semantic QA is implemented/tested, not a deferred capability");

// Portability foundations that are already code-backed must not be mislabeled as the future
// analytics-learning adaptive director. The latter remains canary-gated, while the former are part
// of the current release and have dedicated regressions.
for (const id of ["domain-strategy-dispatch", "resolved-creative-contract", "style-profile-registry", "multilingual-language-routing", "spatial-visual-policy", "cross-context-portability"]) {
  assert.equal(registry.capabilities[id].state, "TESTED", `${id} is an installed/tested V1 foundation, not a merely declared future idea`);
}
assert.equal(registry.capabilities["cross-context-portability"].activation, "QUALIFICATION_ONLY_EP901_EP905", "generic multi-context portability must remain qualification-only rather than becoming another real-channel gate");
assert.equal(registry.capabilities["cross-context-portability"].productionProven, false);
assert.equal(registry.capabilities["profilepack-new-channel-bootstrap"].state, "TESTED");
assert.equal(registry.capabilities["profilepack-new-channel-bootstrap"].activation, "GENERIC_MECHANISM_TESTED");
assert.match(registry.capabilities["profilepack-new-channel-bootstrap"].note, /does not require a new real channel/i);
assert.equal(registry.capabilities["channel-performance-learning"].state, "TESTED");
assert.equal(registry.capabilities["channel-performance-learning"].activation, "REAL_ANALYTICS_INPUT_ACCEPTANCE_REQUIRED");
assert.equal(registry.capabilities["adaptive-creative-director"].state, "TESTED");
assert.equal(registry.capabilities["adaptive-creative-director"].activation, "POST_V1_MEASURED_CANARY_GATED");
assert.equal(registry.capabilities["operator-control-backend"].state, "TESTED");
assert.equal(registry.capabilities["operator-control-backend"].activation, "GROCERY_EP002_EXACT_ENGINE_GATED");
assert.match(registry.capabilities["operator-control-backend"].note, /Grocery Verdict EP002.*exact current protected engine/i);
assert.equal(registry.capabilities["operator-read-model-ui"].state, "TESTED", "operator UI contract is implemented/tested but live adoption remains a separate acceptance condition");
assert.equal(registry.capabilities["operator-read-model-ui"].activation, "DETERMINISTIC_HEADLESS_BROWSER_ACCEPTANCE_REQUIRED");
assert.equal(registry.capabilities["operator-read-model-ui"].productionProven, false, "unit/UI contract tests may never self-promote the operator surface");
assert.equal(registry.capabilities["multi-channel-workspace-management"].state, "DECLARED", "a profile/channel registry must not pre-empt the current per-project channel boundary");
assert.equal(registry.capabilities["multi-channel-workspace-management"].activation, "MEASURED_CONCURRENT_CHANNEL_NEED_REQUIRED");
for (const script of ["operator:state","operator:command","operator:ui","operator:ui:adoption","operator:ui:accept","profilepack:validate","profilepack:init","profilepack:verify","profilepack:canary","profilepack:accept","profilepack:accept:verify","performance:ingest","performance:reduce","performance:decision","performance:accept:status","performance:accept","performance:accept:verify","test:phase2-backend","test:phase2-acceptance","test:operator-ui","test:operator-ui-acceptance"]) {
  assert.ok(pkg.scripts?.[script], `${script} must be package-reachable`);
}
for (const id of ["transition-policy", "audio-event-policy", "narrative-intelligence-policy", "presenter-mode-policy"]) {
  assert.equal(registry.capabilities[id].state, "IMPLEMENTED", `${id} must be tracked truthfully as installed contract data until a production consumer proves more`);
  assert.equal(registry.capabilities[id].productionProven, false);
}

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
assert.match(afterV1, /explicitly activated the\s+smallest operator UI, reusable ProfilePack canary\/mechanism contract and channel performance-learning loop/i, "post-V1 roadmap must record the user's explicit Phase-2 whole-goal exception without reviving a new-real-channel final requirement");
assert.match(afterV1, /No new architectural work without evidence from a failing fixture or a real canary/i, "deferred capabilities require a failing fixture or measured canary, not speculative installation");
const phase2 = read("build/audit/PHASE2_OPERATOR_ARCHITECTURE.md");
assert.match(phase2, /loopback-only HTTP\/browser projection/i, "Phase-2 UI must remain loopback-only rather than becoming a remote control plane");
assert.match(phase2, /no\s+database, no second orchestration framework and no UI-owned production state/i, "Phase-2 UI must not create a parallel durable authority");
assert.match(phase2, /one channel\s+context per workspace root/i, "Phase-2 channel management must preserve the current per-project profile boundary until measured concurrency need exists");

console.log("test_production_readiness_registry: PASS (contiguous S01-S30 routes, truthful creative/portability lifecycle state, tooling-roadmap agreement, package reachability, external-gateway qualification boundary)");
