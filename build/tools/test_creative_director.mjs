import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolveCreativeContract } from "./lib/creative_director.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = rel => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex");

// NOTE: this regression intentionally tests the live registry rather than freezing universal
// engine behavior to one channel. New formats belong in data under build/style_profiles/ and
// build/config/style_profile_registry.json; explicit unknown identities must fail closed.
const documentary = resolveCreativeContract(root, {
  channelProfile: {
    format_id: "documentary",
    profile_mix: {},
  },
});
assert.equal(documentary.version, 2, "resolved creative contract must include shared V1 creative-policy bindings");
assert.equal(documentary.profiles.dominant, "documentary");
assert.equal(documentary.profiles.mix.documentary, 1);
assert.equal(documentary.presenter.mode, "faceless", "missing presenter selection must resolve to the active faceless default");
assert.equal(documentary.presenter.productionState, "ACTIVE");
assert.equal(documentary.transitions.default, "hard-cut");
assert.ok(documentary.transitions.families["matched-cut"], "transition families must be resolved into the contract");
assert.ok(documentary.transitions.hardRules.some(rule => /semantic reason/i.test(rule)), "visible transitions must retain their semantic-reason hard rule");
assert.equal(documentary.audioEvents.ducking.voiceAlwaysPriority, true, "voice priority must survive audio-event policy resolution");
assert.ok(documentary.audioEvents.ceilings.totalEventsPerMinuteDefault > 0, "audio-event density ceiling must be resolved");
assert.equal(documentary.narrative.openLoops.closeBeforeEndRequired, true, "narrative open loops must be paid before close");
assert.match(documentary.narrative.chaptering.rule, /not arbitrary retention widgets/i);
assert.equal(documentary.provenance.policies.transitions.sha256, sha("build/config/transition_policy.json"));
assert.equal(documentary.provenance.policies.audioEvents.sha256, sha("build/config/audio_event_policy.json"));
assert.equal(documentary.provenance.policies.narrative.sha256, sha("build/config/narrative_intelligence.json"));
assert.equal(documentary.provenance.policies.presenter.sha256, sha("build/config/presenter_modes.json"));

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
}), /refuse silent style fallback/i, "unknown formats may not silently inherit documentary/grocery styling");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "documentary", profile_mix: { imaginary_profile: 1 } },
}), /unknown style profile imaginary_profile/i, "unknown explicit profile IDs must fail closed");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: { format_id: "documentary", profile_mix: {}, presenter: { mode: "imaginary-host" } },
}), /presenter mode .* is not registered/i, "unknown presenter identities must fail closed");
assert.throws(() => resolveCreativeContract(root, {
  channelProfile: {
    format_id: "documentary",
    profile_mix: {},
    presenter: { mode: "ai_avatar", avatar_id: "demo", provider_id: "demo", voice_id: "demo" },
  },
}), /ai_avatar is ADAPTER_REQUIRED/i, "declared avatar configuration cannot activate an adapter that is not installed/qualified");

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
assert.match(
  template._profile_mix,
  /ANY IDs(?: or aliases)? registered in build\/config\/style_profile_registry\.json/i,
  "channel template must allow the full registered style-profile namespace, including aliases when supported",
);
assert.equal(template.presenter.mode, "faceless", "new channels must start from the safe presenter default rather than an invented host");
assert.match(template._presenter, /fail closed/i);

console.log("test_creative_director: PASS (registry aliases, hybrid normalization, shared policy provenance, dynamic channel envelopes, fail-closed presenter identity/adapters)");
