#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolveCreativeContract } from "./lib/creative_director.mjs";

const root = process.cwd();
const contract = resolveCreativeContract(root);
assert.equal(contract.kind, "resolved-creative-contract");
assert.equal(contract.profiles.dominant, "listicle_senior", "current Grocery profile mix should resolve listicle_senior as dominant without changing domain strategy");
const weightSum = Object.values(contract.profiles.mix).reduce((sum, value) => sum + value, 0);
assert.ok(Math.abs(weightSum - 1) < 0.00001, "profile weights must normalize to 1");
assert.deepEqual(Object.keys(contract.profiles.mix).sort(), ["documentary", "explainer", "listicle_senior"], "current active mix must remain unchanged semantically");
assert.ok(Array.isArray(contract.motion.allowedTreatments) && contract.motion.allowedTreatments.includes("contextual-evidence"));
assert.ok(Array.isArray(contract.foley.densityPerMinute) && contract.foley.densityPerMinute.length === 2);
assert.ok(contract.cta.sensitiveContentRule, "creative contract must carry CTA dignity/safety policy");
assert.ok(contract.geography.availablePrimitives.includes("map-route"));
assert.ok(contract.attribution.excerptPolicy?.sha256, "credited-excerpt policy must be provenance-bound into the creative contract");
assert.match(contract.contractSha256, /^[a-f0-9]{64}$/);

const trueCrime = resolveCreativeContract(root, {
  channelProfile: {
    primary_niche: "case investigation",
    niche_id: "case-investigation",
    domain_strategy: "generic",
    format_id: "true-crime",
    profile_mix: {},
    audience: { language: "en-US" },
    editorial: {},
  },
});
assert.equal(trueCrime.profiles.dominant, "true_crime", "registered exact format alias should resolve a profile when mix is intentionally omitted");
assert.match(trueCrime.foley.character, /tense|sparse/i);
assert.ok(trueCrime.safetyConstraints.some((value) => /victims treated with dignity/i.test(value)), "true-crime safety rule must survive resolution");

assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "unknown-format", profile_mix: {} },
}), /refuse silent style fallback/i, "unknown formats may not silently inherit documentary/grocery styling");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "documentary", profile_mix: { imaginary_profile: 1 } },
}), /unknown style profile imaginary_profile/i, "unknown explicit profile IDs must fail closed");

// PORTABILITY: the registry is extensible. The former assertion froze the repository to exactly
// four profiles and therefore failed whenever a new legitimate channel profile was installed.
// Assert the invariant instead: core profiles remain present, IDs are unique, and every registered
// profile resolves to an actual style-profile file.
const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/style_profile_registry.json"), "utf8"));
const registeredIds = registry.profiles.map((item) => item.id);
assert.equal(new Set(registeredIds).size, registeredIds.length, "style-profile registry IDs must be unique");
for (const core of ["documentary", "explainer", "listicle_senior", "true_crime"])
  assert.ok(registeredIds.includes(core), `core profile ${core} must remain registered`);
for (const id of registeredIds)
  assert.ok(fs.existsSync(path.join(root, "build/style_profiles", `${id}.json`)), `registered profile ${id} must have build/style_profiles/${id}.json`);
assert.ok(registeredIds.includes("travel_geography"), "travel/geography portability profile should be installed");
assert.ok(registeredIds.includes("science_tech"), "science/technology portability profile should be installed");
assert.ok(registeredIds.includes("consumer_investigation"), "consumer investigation portability profile should be installed");

const template = JSON.parse(fs.readFileSync(path.join(root, "build/intelligence/channel_profile.json.template"), "utf8"));
assert.ok(Object.hasOwn(template.profile_mix, "true_crime"), "canonical template must expose the built-in true-crime profile");

console.log("test_creative_director: PASS (extensible profile registry, hybrid normalization, fail-closed aliases, CTA/geography/attribution contract)");
