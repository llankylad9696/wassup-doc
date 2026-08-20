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

const finance = resolveCreativeContract(root, {
  channelProfile: {
    primary_niche: "macro and industry analysis",
    niche_id: "macro-industry",
    domain_strategy: "generic",
    format_id: "business-finance",
    profile_mix: { business_finance: 0.75, explainer: 0.25 },
    audience: { language: "en-GB" },
    editorial: { evidence_burden: "high" },
  },
});
assert.equal(finance.profiles.dominant, "business_finance");
assert.deepEqual(Object.keys(finance.profiles.mix).sort(), ["business_finance", "explainer"]);
assert.ok(finance.pacing.cutsPerMinute.every(Number.isFinite));

const sleep = resolveCreativeContract(root, {
  channelProfile: {
    primary_niche: "relaxing history",
    niche_id: "sleep-history",
    domain_strategy: "generic",
    format_id: "sleep-documentary",
    profile_mix: {},
    audience: { language: "fr-FR" },
    editorial: {},
  },
});
assert.equal(sleep.profiles.dominant, "sleep_documentary", "same engine should resolve a slow-format profile from project data");
assert.notDeepEqual(sleep.pacing.cutsPerMinute, finance.pacing.cutsPerMinute, "different channels/formats must resolve different creative envelopes without source edits");

const mergedAliasMix = resolveCreativeContract(root, {
  channelProfile: {
    primary_niche: "history",
    niche_id: "history",
    domain_strategy: "generic",
    format_id: "documentary",
    profile_mix: { documentary: 0.4, "faceless-documentary": 0.6 },
    audience: { language: "en-US" },
    editorial: {},
  },
});
assert.deepEqual(mergedAliasMix.profiles.mix, {documentary:1}, "canonical id + alias weights must merge before normalization instead of silently overwriting one another");

assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "unknown-format", profile_mix: {} },
}), /refuse silent style fallback/i, "unknown formats may not silently inherit documentary/grocery styling");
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
assert.ok(registeredIds.includes("consumer_investigation"), "consumer investigation portability profile should be installed");
assert.ok(registeredIds.includes("narrative_story"), "narrative storytelling portability profile should be installed");
assert.ok(registeredIds.includes("sleep_documentary"), "sleep/low-arousal portability profile should be installed");

const template = JSON.parse(fs.readFileSync(path.join(root, "build/intelligence/channel_profile.json.template"), "utf8"));
assert.equal(typeof template.profile_mix, "object");
assert.equal(Object.keys(template.profile_mix).length, 0, "canonical template must not freeze future projects to a hardcoded subset of registered profiles");
assert.match(template._profile_mix, /ANY IDs registered in build\/config\/style_profile_registry\.json/i);

console.log("test_creative_director: PASS (validated registry, alias-safe hybrid normalization, cross-format envelopes, fail-closed aliases, CTA/geography/attribution contract)");
