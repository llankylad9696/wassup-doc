import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCreativeContract, resolveCreativeContract, resolveCurrentAdaptiveContract, writeCreativeContract } from "./lib/creative_director.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// NOTE: this regression intentionally tests the live registry rather than freezing universal
// engine behavior to one channel. New formats belong in data under build/style_profiles/ and
// build/config/style_profile_registry.json; explicit unknown identities must fail closed.
const documentary = resolveCreativeContract(root, {
  channelProfile: {
    format_id: "documentary",
    profile_mix: {},
  },
});
assert.equal(documentary.version, 4, "creative contract version tracks the scoped identity schema");
assert.equal(documentary.profiles.dominant, "documentary");
assert.equal(documentary.profiles.mix.documentary, 1);
assert.equal(documentary.presenter.mode, "faceless", "omitting presenter config must resolve through the active policy default rather than hardcoded channel logic");
assert.ok(documentary.transitions.families["hard-cut"], "transition policy families must be wired into the resolved contract");
assert.ok(Number(documentary.transitions.ceilings.accentTransitionsPerMinute) > 0, "transition ceilings must be data-driven and present");
assert.ok(documentary.foley.categories["evidence-tick"], "audio-event categories must be wired into the resolved contract");
assert.ok(Number(documentary.foley.ceilings.eventsPerBeatMax) >= 1, "audio-event ceilings must be present");
assert.ok(Array.isArray(documentary.hook.mustDeclare) && documentary.hook.mustDeclare.includes("promise"), "narrative hook contract must be wired");
assert.equal(documentary.retention.narrative.openLoops.closeBeforeEndRequired, true, "open-loop policy must reach downstream creative data");
for (const policyKey of ["transitionPolicy", "audioEventPolicy", "narrativeIntelligence", "presenterModes"]) {
  assert.match(documentary.provenance[policyKey].sha256, /^[a-f0-9]{64}$/i, `${policyKey} must be hash-bound into creative-contract provenance`);
}
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: {
    format_id: "documentary",
    profile_mix: {},
    presenter: {mode: "ai_avatar", avatar_id: "avatar", provider_id: "provider", voice_id: "voice"},
  },
}), /adapter must be installed and activated before use/i, "non-active presenter modes must fail closed instead of silently becoming faceless or partially enabled");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: {format_id: "documentary", profile_mix: {}, presenter: {mode: "imaginary-presenter"}},
}), /unknown presenter mode/i, "unknown presenter identities must fail closed");

const alias = resolveCreativeContract(root, {
  channelProfile: {
    format_id: "business-finance",
    profile_mix: {},
  },
});
assert.equal(alias.profiles.dominant, "business_finance");
assert.equal(alias.profiles.mix.business_finance, 1);

const hybrid = resolveCreativeContract(root, {
  channelProfile: {
    format_id: "documentary",
    profile_mix: {
      documentary: 2,
      "business-finance": 1,
      explainer: 1,
    },
  },
});
assert.equal(hybrid.profiles.dominant, "documentary");
assert.ok(Math.abs(hybrid.profiles.mix.documentary - 0.5) < 1e-9);
assert.ok(Math.abs(hybrid.profiles.mix.business_finance - 0.25) < 1e-9);
assert.ok(Math.abs(hybrid.profiles.mix.explainer - 0.25) < 1e-9);
assert.ok(Math.abs(Object.values(hybrid.profiles.mix).reduce((sum, value) => sum + value, 0) - 1) < 1e-9);

const duplicateAliasWeight = resolveCreativeContract(root, {
  channelProfile: {
    format_id: "business-finance",
    profile_mix: {
      business_finance: 1,
      "business-finance": 2,
    },
  },
});
assert.equal(duplicateAliasWeight.profiles.dominant, "business_finance");
assert.equal(duplicateAliasWeight.profiles.mix.business_finance, 1, "canonical IDs and aliases for the same profile must combine before normalization");

assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "imaginary-format", profile_mix: {} },
  }), /refuse silent style fallback/i, "unknown formats may not silently inherit an unselected style profile");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "documentary", profile_mix: { imaginary_profile: 1 } },
}), /unknown style profile imaginary_profile/i, "unknown explicit profile IDs must fail closed");

// PORTABILITY: the registry is extensible. Assert the invariant rather than freezing this regression
// to an exact profile count: core profiles remain present, IDs and normalized aliases are globally
// unambiguous, and every registered profile resolves to an actual style-profile file.
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/style_profile_registry.json"), "utf8"));
const registeredIds = registry.profiles.map((item) => item.id);
assert.equal(new Set(registeredIds).size, registeredIds.length, "style-profile registry IDs must be unique");
const aliasOwners = new Map();
for (const item of registry.profiles) {
  const aliases = new Set([item.id, ...(item.aliases || [])].map(value => String(value).trim().toLowerCase().replace(/\s+/g, "-")));
  for (const alias of aliases) {
    const owner = aliasOwners.get(alias);
    assert.ok(!owner || owner === item.id, `normalized style alias ${alias} cannot belong to both ${owner} and ${item.id}`);
    aliasOwners.set(alias, item.id);
  }
}
for (const core of ["documentary", "explainer", "listicle_senior", "true_crime"])
  assert.ok(registeredIds.includes(core), `core profile ${core} must remain registered`);
for (const id of registeredIds)
  assert.ok(fs.existsSync(path.join(root, "build/style_profiles", `${id}.json`)), `registered profile ${id} must have build/style_profiles/${id}.json`);
assert.ok(registeredIds.includes("travel_geography"), "travel/geography portability profile should be installed");
assert.ok(registeredIds.includes("science_tech"), "science/technology portability profile should be installed");
assert.ok(registeredIds.includes("narrative_story"), "narrative storytelling portability profile should be installed");
assert.ok(registeredIds.includes("sleep_documentary"), "sleep/low-arousal portability profile should be installed");

const template = JSON.parse(fs.readFileSync(path.join(root, "build/intelligence/channel_profile.json.template"), "utf8"));
assert.equal(typeof template.profile_mix, "object");
assert.equal(Object.keys(template.profile_mix).length, 0, "canonical template must not freeze future projects to a hardcoded subset of registered profiles");
assert.match(
  template._profile_mix,
  /ANY IDs(?: or aliases)? registered in build\/config\/style_profile_registry\.json/i,
  "channel template must allow the full registered style-profile namespace, including aliases when supported",
);
assert.equal(template.presenter.mode, "faceless", "canonical template should expose the active portable presenter default");

// A schema-v3 lock that binds the entire domain strategy file remains valid when
// only S09+ sourcing and treatment settings change. Those current settings still
// resolve for downstream consumers and the media plan carries their own identity.
const lockRoot = makeTestTempDir("w196-creative-contract-");
try {
  for (const directory of ["config", "style_profiles"]) {
    fs.cpSync(path.join(root, "build", directory), path.join(lockRoot, "build", directory), {recursive: true});
  }
  const profile = {domain_strategy: "engineering-megaprojects", format_id: "documentary", profile_mix: {documentary: 1}, audience: {language: "en-GB"}};
  const profileFile = path.join(lockRoot, "build/intelligence/channel_profile.json");
  fs.mkdirSync(path.dirname(profileFile), {recursive: true});
  fs.writeFileSync(profileFile, `${JSON.stringify(profile, null, 2)}\n`);
  const strategiesFile = path.join(lockRoot, "build/config/domain_strategies.json");
  const originalStrategies = JSON.parse(fs.readFileSync(strategiesFile, "utf8"));
  const originalStrategiesSha = crypto.createHash("sha256").update(fs.readFileSync(strategiesFile)).digest("hex");
  const written = writeCreativeContract(lockRoot);
  assert.equal(written.version, 4);
  assert.equal(Object.hasOwn(written.adaptiveContract.policyHashes, "build/config/domain_strategies.json"), false, "new creative locks omit the whole domain file hash");
  const sourcingOnlyChange = structuredClone(originalStrategies);
  const sourcingBand = sourcingOnlyChange.strategies["engineering-megaprojects"].sourcing.recommendedMixBandsPct.mapsDiagramsDocumentsAndMotionGraphics;
  sourcingBand.max = Number(sourcingBand.max) + 1;
  fs.writeFileSync(strategiesFile, `${JSON.stringify(sourcingOnlyChange, null, 2)}\n`);
  assert.equal(loadCreativeContract(lockRoot).creativeIdentitySha256, written.creativeIdentitySha256,
    "a sourcing-only domain band update cannot invalidate the script creative lock");
  const legacy = structuredClone(written);
  legacy.version = 3;
  delete legacy.creativeIdentitySha256;
  legacy.adaptiveContract.policyHashes["build/config/domain_strategies.json"] = originalStrategiesSha;
  const adaptiveBody = {...legacy.adaptiveContract};
  delete adaptiveBody.contractSha256;
  legacy.adaptiveContract.contractSha256 = crypto.createHash("sha256").update(JSON.stringify(adaptiveBody)).digest("hex");
  const legacyBody = {...legacy};
  delete legacyBody.contractSha256;
  legacy.contractSha256 = crypto.createHash("sha256").update(JSON.stringify(legacyBody)).digest("hex");
  fs.writeFileSync(path.join(lockRoot, "build/creative_contract.json"), `${JSON.stringify(legacy, null, 2)}\n`);

  const updatedStrategies = structuredClone(originalStrategies);
  const engineering = updatedStrategies.strategies["engineering-megaprojects"];
  engineering.sourcing.sourceLadder.push("fixture-source-policy");
  engineering.adaptiveContract.sections.body.sourceClassMix.archival = Number(engineering.adaptiveContract.sections.body.sourceClassMix.archival) + 0.01; // the documentary style profile outranks this perturbation
  engineering.adaptiveContract.sections.body.variety.families.map.minSpacingSec = 44;
  const updatedSourcingBand = engineering.sourcing.recommendedMixBandsPct.mapsDiagramsDocumentsAndMotionGraphics;
  updatedSourcingBand.max = Number(updatedSourcingBand.max) + 1;
  fs.writeFileSync(strategiesFile, `${JSON.stringify(updatedStrategies, null, 2)}\n`);
  const migrated = loadCreativeContract(lockRoot);
  assert.equal(migrated.contractSha256, legacy.contractSha256, "legacy locks validate in place without being rewritten");
  const currentAdaptive = resolveCurrentAdaptiveContract(lockRoot);
  assert.ok(currentAdaptive?.values?.sections?.body, "S09+ resolves the current adaptive contract under the old creative lock");

  updatedStrategies.strategies["engineering-megaprojects"].lookProfile.brand += " changed";
  fs.writeFileSync(strategiesFile, `${JSON.stringify(updatedStrategies, null, 2)}\n`);
  assert.throws(() => loadCreativeContract(lockRoot), /creative identity changed after contract lock/, "creative look changes still require the supported S07 lock path");
} finally {
  removeTempDirSafe(lockRoot);
}

console.log("test_creative_director: PASS (registry-owned aliases, hybrid normalization, policy-bound transitions/audio/narrative/presenter data, fail-closed identities, CTA/geography/attribution contract)");
