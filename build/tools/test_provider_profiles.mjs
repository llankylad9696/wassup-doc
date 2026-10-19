import assert from "node:assert/strict";
import fs from "node:fs";
import {formatProviderNativeQuery, providerTierRankFor} from "./lib/sourcing_query_planner.mjs";
import {providerQueryJobs, relevantProviders} from "./lib/sourcing_policy.mjs";

const config = JSON.parse(fs.readFileSync("build/config/provider_capabilities.json", "utf8"));
const registry = JSON.parse(fs.readFileSync("build/config/provider_registry.json", "utf8"));
// A zero-yield run must keep these source adapters available for later channels.
// Removing or disabling one is a policy change, not a sourcing optimization.
const retainedAfterLowYield = ["commons-agency", "dpla", "nasa", "polyhaven"];
function assertLowYieldProvidersRetained(value) {
  for (const id of retainedAfterLowYield) assert.equal(value.providers.find(row => row.id === id)?.enabled, true,
    `W545 low-yield provider ${id} cannot be disabled without an authorized policy change`);
}
assertLowYieldProvidersRetained(registry);
const disabledForLowYield = structuredClone(registry);
disabledForLowYield.providers.find(row => row.id === "dpla").enabled = false;
assert.throws(() => assertLowYieldProvidersRetained(disabledForLowYield), /cannot be disabled/,
  "W545 low-yield removal fixture fails the provider retention assertion");
const profiles = config.mediaProviders.profiles;
const NON_MEDIA_TIERS = new Set(["generated-last", "deprecated", "fixture", "authoring"]);
const mediaProviders = registry.providers.filter(provider => provider.enabled && !NON_MEDIA_TIERS.has(provider.tier));
const requiredNativeParams = {
  wikimedia:["action","srnamespace","srsearch"], "commons-agency":["action","srnamespace","srsearch"], "internet-archive":["q"], nara:["q","typeOfMaterials"], loc:["q","fo"],
  europeana:["query","qf","reusability"], dpla:["q","sourceResource.type"], smithsonian:["q"], "noaa-photo":["_format","search_api_fulltext"], usgs:["format","q","max"],
  trove:["category","q","n"], openverse:["q","license_type"], pexels:["query"], pixabay:["q"], unsplash:["query"], nasa:["q","media_type"], "nasa-svs":["search","limit","offset"],
  youtube:["q","type"], polyhaven:["q","t"], "nasa-3d":["recursive","localIndexQuery"], "usgs-3dep":["queryOperation","geometry"], freesound:["query","filter"],
  "web-discovery":["action","list","srsearch"], "logo-dev":["q"], brandfetch:["domain"], klipy:["q","page","per_page"], "fixture-local":["q"],
};
for (const provider of mediaProviders) {
  const profile = profiles[provider.id];
  assert.ok(profile, `${provider.id} must have a capability profile`);
  assert.ok(Array.isArray(profile.strengths) && Array.isArray(profile.mediaTypes) && Array.isArray(profile.licences), `${provider.id} needs capabilities, media and licence classes`);
  assert.match(profile.query.docs, /^https:\/\//, `${provider.id} needs an official documentation URL`);
  assert.ok(Object.keys(profile.query.filters || {}).length, `${provider.id} needs its supported native filters declared`);
  for (const strength of profile.strengths) assert.ok(Number.isInteger(profile.tierOrder[strength]), `${provider.id} needs a per-class tier order for ${strength}`);
  const formatted = formatProviderNativeQuery(provider.id, "hydroelectric construction workers", {mediaType:profile.mediaTypes[0] || "image", domain:"example.gov"});
  assert.equal(formatted.providerId, provider.id);
  assert.ok(formatted.endpoint && formatted.endpoint !== "provider-query" && formatted.params, `${provider.id} formatter must have a provider-specific endpoint`);
  for (const parameter of requiredNativeParams[provider.id] || []) assert.ok(Object.hasOwn(formatted.params, parameter), `${provider.id} must format its documented ${parameter} parameter`);
}

const item = {visualRole:"narrative-broll",mediaType:"video",visualIntent:"1930s bridge construction newsreel",narrativeContext:"Construction activity in the 1930s",queryContext:{era:"1930s",activity:"construction"}};
const archival = relevantProviders(item, registry).map(provider => provider.id);
for (const id of ["pixabay", "pexels", "unsplash", "openverse"]) assert.ok(!archival.includes(id), `${id} unexpectedly enters historical work`);
assert.ok(archival.length, "historical item must retain a fitting archive route");
const stock = relevantProviders({visualRole:"narrative-broll",mediaType:"video",visualIntent:"water in a present day reservoir",queryContext:{era:"present day"}}, registry).map(provider => provider.id);
assert.ok(stock.length, "modern generic item must have at least one fitting route");
assert.ok(!stock.includes("nara"), "NARA unexpectedly enters modern generic work");
const modernItem = {visualRole:"narrative-broll",mediaType:"video",visualIntent:"water in a present day reservoir",queryContext:{era:"present day"}};
const capableStock = relevantProviders(modernItem, registry).filter(provider => ["pexels", "pixabay"].includes(provider.id));
assert.equal(capableStock.length, 2, "W545 adaptive sourcing keeps both capable stock video providers");
for (const provider of capableStock) assert(providerQueryJobs(provider, modernItem, [{pass:1,role:"literal-subject",queries:["water reservoir"]}]).length > 0,
  "W545 every capable provider receives a native query job");
assert(!relevantProviders(modernItem, registry).some(provider => provider.id === "nara"), "W545 irrelevant archive route stays excluded");
assert.equal(providerTierRankFor("pexels",{mediaType:"video",visualIntent:"water in a present day reservoir",queryContext:{era:"present day"}}),1);
// W663 sourcing order (DECISIONS 2026-10-19): archives tier 1, openverse/stock tier 4 for named landmarks.
assert.equal(providerTierRankFor("wikimedia",{mediaType:"image",entityName:"Eiffel Tower",visualIntent:"present day landmark",queryContext:{era:"present day"}}),1);
assert.equal(providerTierRankFor("openverse",{mediaType:"image",entityName:"Eiffel Tower",visualIntent:"present day landmark",queryContext:{era:"present day"}}),4);

const example = providerQueryJobs(registry.providers.find(provider => provider.id === "pixabay"), {visualRole:"narrative-broll",mediaType:"video",visualIntent:"water in reservoir today",queryContext:{category:"nature"}}, [{pass:1,role:"literal-subject",queries:["water reservoir"]}]);
assert.equal(example[0].nativeQuery.endpoint, "/api/videos/");
assert.equal(example[0].nativeQuery.params.category, "nature");
const pexelsJob = providerQueryJobs(registry.providers.find(provider => provider.id === "pexels"), modernItem, [{pass:1,role:"literal-subject",queries:["water reservoir"]}])[0];
assert.notDeepEqual(pexelsJob.nativeQuery, example[0].nativeQuery, "W545 providers retain distinct native wire query shapes");

const successes = JSON.parse(fs.readFileSync("build/tools/fixtures/provider-probes/W213.json", "utf8").replace(/^\uFEFF/, "")).results;
for (const result of successes) {
  const fixture = JSON.parse(fs.readFileSync(`build/tools/fixtures/provider-probes/${result.provider}.json`, "utf8").replace(/^\uFEFF/, ""));
  assert.equal(fixture.probeStatus, 200);
  assert.ok(Array.isArray(fixture.responseKeys));
}
console.log(`Provider profile tests passed: ${mediaProviders.length} media providers; registered formats, profile coverage and routing.`);
