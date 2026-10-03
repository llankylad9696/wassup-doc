#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const config = readJson("build/config/domain_strategies.json");
assert.equal(config.defaultStrategy, "generic");
assert.ok(config.strategies.generic, "channel-neutral fallback strategy must be registered");
assert.equal(config.strategies.generic.researchMode, "generic-web-v1");
assert.equal(config.strategies.generic.mediaPlanMode, "generic-v1");
assert.equal(config.strategies.generic.id || "generic", "generic", "the neutral fallback remains registered");

for (const [alias, target] of Object.entries(config.aliases || {})) {
  assert.ok(config.strategies[target], `domain alias ${alias} must terminate at a registered strategy`);
}

const temp = makeTestTempDir("wassup-domain-portability-");
try {
  fs.mkdirSync(path.join(temp, "build", "config"), {recursive: true});
  fs.mkdirSync(path.join(temp, "build", "intelligence"), {recursive: true});
  const configFile = path.join(temp, "build", "config", "domain_strategies.json");
  const profileFile = path.join(temp, "build", "intelligence", "channel_profile.json");
  fs.copyFileSync(path.join(root, "build", "config", "domain_strategies.json"), configFile);
  fs.writeFileSync(profileFile, JSON.stringify({niche_id: "unregistered-example", format_id: "documentary"}));
  const fallback = resolveDomainStrategy(temp);
  assert.equal(fallback.id, "generic", "unregistered niche without an explicit strategy uses the neutral fallback");
  assert.equal(fallback.researchMode, "generic-web-v1");
  assert.equal(fallback.mediaPlanMode, "generic-v1");
  assert.equal(fallback.profile.format, "documentary", "profile format remains available to dynamic planning");
  assert.equal(fallback.sceneGrammar, null, "fallback must not inherit a strategy-specific scene grammar");

  const fixtureStrategies = [
    ["fixture-observatory", "space-explainer"],
    ["fixture-place-archive", "landmark-history"],
  ];
  const fixtureConfig = JSON.parse(fs.readFileSync(configFile, "utf8"));
  for (const [fixtureId, sourceId] of fixtureStrategies) {
    fixtureConfig.strategies[fixtureId] = {...fixtureConfig.strategies[sourceId], id: fixtureId};
  }
  fs.writeFileSync(configFile, JSON.stringify(fixtureConfig, null, 2));
  for (const [fixtureId] of fixtureStrategies) {
    fs.writeFileSync(profileFile, JSON.stringify({domain_strategy: fixtureId, niche_id: "fixture-niche"}));
    assert.equal(resolveDomainStrategy(temp).id, fixtureId, "independent synthetic strategies resolve without shared channel state");
  }

  fs.writeFileSync(profileFile, JSON.stringify({domain_strategy: "does-not-exist", niche_id: "space-explainer"}));
  assert.throws(() => resolveDomainStrategy(temp), /explicit strategy .* is not registered/i,
    "an explicit unknown strategy fails closed instead of silently changing production semantics");

  const broken = structuredClone(config);
  broken.aliases["broken-alias"] = "missing-strategy";
  fs.writeFileSync(configFile, JSON.stringify(broken));
  fs.writeFileSync(profileFile, JSON.stringify({niche_id: "unregistered-example"}));
  assert.throws(() => resolveDomainStrategy(temp), /alias .* targets unregistered strategy/i,
    "invalid domain aliases fail before dispatch");
} finally {
  removeTempDirSafe(temp);
}

const policy = readJson("build/config/documentary_sourcing_policy.json");
for (const subjectWord of ["food", "kitchen", "product", "finance", "crime", "health", "science", "travel", "sports"]) {
  assert.ok(!(policy.queryStopwords || []).includes(subjectWord), `shared stopwords must not erase subject word ${subjectWord}`);
  assert.ok(!(policy.queryFiller || []).includes(subjectWord), `shared filler must not erase subject word ${subjectWord}`);
}
assert.ok((policy.queryStopwords || []).includes("footage"), "shared stopwords may remove production vocabulary");
assert.ok((policy.queryFiller || []).includes("narration"), "shared filler may remove pipeline prose");

const planner = fs.readFileSync(path.join(root, "build/tools/author_media_plan_generic_impl.mjs"), "utf8");
assert.match(planner, /loadEntities/);
assert.match(planner, /resolveTranscript/);
assert.match(planner, /actionRequirementFor/);
assert.match(planner, /loadCreativeContract/);
assert.match(planner, /creativeContractSha256/);
assert.doesNotMatch(planner, /documentary_profile\.json/);
const researcher = fs.readFileSync(path.join(root, "build/tools/research_evidence_generic.mjs"), "utf8");
assert.match(researcher, /evidenceAuthority:\s*"none"/);
assert.match(researcher, /requiresLiveWebResearch:\s*normalized\.length\s*>\s*0/);
assert.doesNotMatch(researcher, /process\.env\.[A-Z0-9_]*(?:API_KEY|API_TOKEN)/i,
  "generic evidence research does not bind its route to a provider-specific credential name");

console.log("test_domain_portability: PASS (neutral fallback, fail-closed strategy registry, subject-safe query hygiene, generic planning and research)");
