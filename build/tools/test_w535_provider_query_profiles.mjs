import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {profileQueries, providerQueryProfile, providerQueryProfiles} from "./lib/provider_query_profiles.mjs";
import {formatProviderNativeQuery} from "./lib/sourcing_query_planner.mjs";
import {variantContextMatchesRequirement} from "./lib/p_media_adapters.mjs";

// W535 (user 2026-10-13): each provider is queried the way its own live probes showed it answers best; no global shape.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_query_profiles.json"), "utf8"));

// Every profile carries its probe evidence, so a profile can never be a guess.
for (const [providerId, profile] of Object.entries(config.providers)) {
  assert.ok(profile.evidence?.probedAt && profile.evidence?.source, `${providerId} profile records its probe evidence`);
  assert.ok(Number.isInteger(profile.evidence?.sampledRequirements) && profile.evidence.sampledRequirements > 0, `${providerId} evidence names its sample`);
}
assert.ok(providerQueryProfile("internet-archive"), "Internet Archive has its own profile");
assert.ok(providerQueryProfile("europeana"), "Europeana has its own profile");

// Shapes resolve in profile order; duplicates, empties and overlapping anchors drop out.
const shapes = profileQueries({shapes: ["entity", "place", "entity+place", "plan.literal", "entity+year", "literal.2words"], dateFilter: false},
  {plan: {literal: "Hoover Dam spillway"}, entity: "Hoover Dam", place: "Black Canyon", era: "1930s"});
assert.deepEqual(shapes.map(row => row.query), ["Hoover Dam", "Black Canyon", "Hoover Dam Black Canyon", "Hoover Dam spillway", "Hoover Dam 1930s"]);
assert.deepEqual(profileQueries({shapes: ["place", "entity+place"], dateFilter: true}, {entity: "Lake Mead reservoir", place: "Lake Mead"}).map(row => row.query), []);

// The date filter is the provider's own choice: off where its profile says the filter empties results.
const iaProfile = providerQueryProfile("internet-archive");
const ia = formatProviderNativeQuery("internet-archive", "Hoover Dam", {exactQuery: true, mediaType: "image", queryContext: {era: "1930s"}});
assert.equal(/date:\[/.test(ia.params.q), iaProfile.dateFilter, "Internet Archive date clause follows its profile");
const eu = formatProviderNativeQuery("europeana", "Hoover Dam", {exactQuery: true, mediaType: "image", queryContext: {era: "1930s"}});
assert.equal(eu.params.qf.some(value => value.startsWith("YEAR:")), providerQueryProfile("europeana").dateFilter, "Europeana YEAR filter follows its profile");

// A malformed profile fails closed instead of silently falling back.
const temp = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w535-"));
try {
  const bad = path.join(temp, "profiles.json");
  fs.writeFileSync(bad, JSON.stringify({providers: {x: {shapes: ["everything"], dateFilter: false}}}));
  assert.throws(() => providerQueryProfiles(bad), /invalid shapes: everything/);
  fs.writeFileSync(bad, JSON.stringify({providers: {x: {shapes: ["entity"]}}}));
  assert.throws(() => providerQueryProfiles(bad), /dateFilter/);
} finally { fs.rmSync(temp, {recursive: true, force: true}); }
// W536: P04 admission accepts a short-keyword shape only when it is the opening words of the requirement's own anchor.
const required = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon"], eras: [], exclusions: []};
const exact = query => ({mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []});
assert.equal(variantContextMatchesRequirement(exact("Hoover"), required, []), true);
assert.equal(variantContextMatchesRequirement(exact("Black Canyon"), required, []), false, "the whole anchor travels as a structured variant");
assert.equal(variantContextMatchesRequirement(exact("Canyon"), required, []), false, "only leading words of an anchor");
assert.equal(variantContextMatchesRequirement(exact("anything else"), required, []), false);
console.log("test_w535_provider_query_profiles: PASS");
