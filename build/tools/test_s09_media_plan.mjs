#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {evaluateVisualStandards} from "./lib/channel_standards.mjs";
import {evidenceCardEligibility} from "./lib/evidence_card.mjs";
import {evidenceSourcesForBeat, loadEpisodeResearchLedger} from "./lib/media_plan_evidence.mjs";
import {validateMediaPlan} from "./validate_media_plan.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("s09-media-plan-");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const metric = (floor, ceiling) => ({unit: "fixture", target: {range: [floor, ceiling]}, hardGate: {floor, ceiling}, variationBand: {floor, ceiling}, hardness: "hard"});

try {
  const standards = {metrics: {
    "visual.cutsPerMinute.hook_0_30s": metric(4, 4),
    "visual.shotLengthSec.hook_0_30s": metric(10, 10),
    "visual.stockShare": metric(0, 0.35),
    "visual.sourceClassShare.archival": metric(0, 0.55),
    "visual.familyShare.archival-still": metric(0, 0.5),
  }};
  const plan = {durationSec: 30, items: [
    {allocationId: "a0", beatId: "hook_a_shot001", lane: "visual-primary", outcome: "documented-miss", tier: "owned-library", productionClass: "stock", treatmentId: "stock-video", timelineStartSec: 0, timelineEndSec: 10},
    {allocationId: "a0", beatId: "hook_a_shot001", lane: "visual-primary", outcome: "selected", tier: "stock-api", productionClass: "stock", treatmentId: "stock-video", timelineStartSec: 0, timelineEndSec: 10},
    {allocationId: "a1", beatId: "hook_b_shot001", lane: "visual-primary", outcome: "documented-miss", tier: "owned-library", productionClass: "archival", treatmentId: "archival-still", timelineStartSec: 10, timelineEndSec: 20},
    {allocationId: "a2", beatId: "hook_c_shot001", lane: "visual-primary", outcome: "documented-miss", tier: "owned-library", productionClass: "archival", treatmentId: "archival-still", timelineStartSec: 20, timelineEndSec: 30},
  ]};
  const planned = evaluateVisualStandards({standards, plan, phase: "plan"});
  assert.equal(planned.observed["visual.cutsPerMinute.hook_0_30s"], 4, "one visual allocation is counted once across its sourcing rungs");
  assert.equal(planned.observed["visual.shotLengthSec.hook_0_30s"], 10);
  assert.equal(planned.metrics["visual.cutsPerMinute.hook_0_30s"].status, "pass");
  assert.equal(planned.metrics["visual.shotLengthSec.hook_0_30s"].status, "pass");
  assert.equal(planned.metrics["visual.stockShare"], undefined, "selection-dependent shares are deferred at plan phase");
  assert.equal(planned.metrics["visual.sourceClassShare.archival"], undefined);
  assert.equal(planned.metrics["visual.familyShare.archival-still"], undefined);
  const evidenceVocabulary = {productionClassTerms: ["evidence", "document", "source"]};
  assert.equal(evidenceCardEligibility({productionClass: "contextual-media", mediaType: "image", evidenceClassVocabulary: evidenceVocabulary}).reason, "not-evidence-bearing", "context-only allocations do not require a claim card");
  assert.equal(evidenceCardEligibility({productionClass: "source-document", mediaType: "document", evidenceClassVocabulary: evidenceVocabulary}).reason, "no-source-record", "true source-document allocations still fail closed without a supported claim");
  const slow = evaluateVisualStandards({standards, plan: {durationSec: 30, items: plan.items.filter(row => row.allocationId !== "a1")}, phase: "plan"});
  assert.equal(slow.ok, false, "out-of-band planned pacing still fails");
  assert(slow.errors.some(error => error.includes("visual.cutsPerMinute.hook_0_30s")));
  const selected = evaluateVisualStandards({standards, plan: {durationSec: 30, items: [plan.items[1], plan.items[2], plan.items[3]].map(row => ({...row, outcome: "selected"}))}, phase: "storyboard"});
  assert.equal(selected.metrics["visual.sourceClassShare.archival"].status, "hard-fail", "selection-dependent source shares remain enforced after selection");
  assert.equal(selected.metrics["visual.familyShare.archival-still"].status, "hard-fail");

  const episode = `EP${String(777).padStart(3, "0")}`;
  write("build/config/domain_strategies.json", JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/config/domain_strategies.json"), "utf8")));
  write("build/intelligence/channel_profile.json", {domain_strategy: "engineering-megaprojects", research: {claimsFile: "research/episodes/EP###/claims.json", sourcesFile: "research/episodes/EP###/sources.json"}});
  write(`research/episodes/${episode}/claims.json`, {claims: [
    {id: "C1", status: "verified", safe_wording: "Use the reviewed wording for claim one.", claim: "Alternate wording.", support: [{source_id: "S1"}]},
    {id: "C2", status: "verified", claim: "Fallback claim wording for claim two.", support: [{sourceId: "S2"}]},
    {id: "C3", status: "unverified", safe_wording: "This must not be shown as fact.", support: [{source_id: "S3"}]},
  ]});
  write(`research/episodes/${episode}/sources.json`, {sources: [
    {id: "S1", title: "Ledger title", url: "https://ledger.test/one", supports: ["C1"]},
    {id: "S2", title: "Ledger fallback", publisher: "Archive fixture", url: "https://ledger.test/two", supports: ["C2"]},
    {id: "S3", title: "Unverified source", url: "https://ledger.test/three", supports: ["C3"]},
  ]});
  const ledger = loadEpisodeResearchLedger({root, episode});
  const scriptSources = new Map([["S1", {id: "S1", title: "Script title", publisher: "Script publisher", url: "https://script.test/one", accessedAt: "2026-09-27"}]]);
  const evidence = evidenceSourcesForBeat({claimIds: ["C1", "C2", "C3"], sourceIds: ["S1", "S2", "S3"]}, {ledger, scriptSources});
  assert.deepEqual(evidence.map(row => row.id).sort(), ["S1", "S2"], "only verified claim-bearing supported sources are used");
  assert.equal(evidence.find(row => row.id === "S1").claimText, "Use the reviewed wording for claim one.");
  assert.deepEqual(evidence.find(row => row.id === "S1").claimIds, ["C1"], "evidence source preserves claim identity for the on-screen truth gate");
  assert.equal(evidence.find(row => row.id === "S1").title, undefined);
  assert.equal(evidence.find(row => row.id === "S1").name, "Script title", "script source metadata wins when present");
  assert.equal(evidence.find(row => row.id === "S2").claimText, "Fallback claim wording for claim two.");
  assert.equal(evidence.find(row => row.id === "S2").publisher, "Archive fixture", "ledger metadata fills script-source gaps");
  assert.deepEqual(evidenceSourcesForBeat({claimIds: [], sourceIds: ["S1"]}, {ledger, scriptSources}), [], "a citation without a claim binding remains ineligible");

  write("build/config/provider_registry.json", {providers: [], policy: {fallbackOrder: ["owned-library", "historical-api", "open-media-api", "stock-api", "evidence-card", "designed-scene", "generated-last"]}});
  write("build/config/storyboard_intelligence.json", {timeline: {hookSecondsPerVisual: 10}});
  write(`scripts/${episode}/beats.json`, {beats: ["b1", "b2", "b3"].map(id => ({id}))});
  const validPlan = {schemaVersion: 3, episode, durationSec: 30, domainStrategy: "engineering-megaprojects", domainStrategyPolicySha256: resolveDomainStrategy(root).provenance.configSha256, items: [0, 1, 2].map(index => ({
    name: `hook_part${index + 1}_shot001_designed`,
    beatId: `hook_part${index + 1}_shot001`,
    scriptBeatId: `b${index + 1}`,
    allocationId: `allocation-${index + 1}`,
    lane: "visual-primary",
    productionClass: "designed-takeover",
    treatmentId: "designed-scene",
    assetClass: "designed-html",
    timelineStartSec: index * 10,
    timelineEndSec: (index + 1) * 10,
    fallbackLadder: ["designed-scene"],
    excludedTierRationales: {},
    evidenceBearing: false,
    intendedUse: "A designed visual explains the specific narrated mechanism clearly.",
    narrativeContext: "The narrator explains a concrete mechanism within this exact timeline window.",
    visualIntent: "Show the mechanism as a legible, source-neutral explanatory diagram.",
    mustShow: ["The mechanism described by this beat"],
    mustAvoid: ["An unsupported event or identity claim"],
    mediaType: "image",
    searchPasses: [],
    queryFamilies: [],
    rung: 1,
    tier: "designed-scene",
    outcome: "designed-selected",
  }))};
  write("build/media_plan.json", validPlan);
  assert.deepEqual(await validateMediaPlan({root}), {episode, itemCount: 3, allocationCount: 3, durationSec: 30});
  const missingSource = structuredClone(validPlan);
  missingSource.items[0].evidenceBearing = true;
  missingSource.items[0].planningError = {code: "S09_EVIDENCE_SOURCE_MISSING"};
  write("build/media_plan.json", missingSource);
  await assert.rejects(() => validateMediaPlan({root}), /S09_EVIDENCE_SOURCE_MISSING/);
  const changedStrategy = JSON.parse(fs.readFileSync(path.join(root, "build/config/domain_strategies.json"), "utf8"));
  changedStrategy.strategies["engineering-megaprojects"].sourcePolicyFingerprintFixture = "changed";
  write("build/config/domain_strategies.json", changedStrategy);
  write("build/media_plan.json", validPlan);
  await assert.rejects(() => validateMediaPlan({root}), /domainStrategyPolicySha256 does not match/);
  const reboundPlan = {...validPlan, domainStrategyPolicySha256: resolveDomainStrategy(root).provenance.configSha256};
  write("build/media_plan.json", reboundPlan);
  assert.deepEqual(await validateMediaPlan({root}), {episode, itemCount: 3, allocationCount: 3, durationSec: 30}, "S09 rebinds a plan to the current source policy without changing the creative lock");
} finally {
  removeTempDirSafe(root);
}

console.log("S09 media-plan fixture regressions passed");
