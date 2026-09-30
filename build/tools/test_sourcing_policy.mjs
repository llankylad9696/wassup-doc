#!/usr/bin/env node
import assert from "node:assert/strict";
import {fallbackProviderEntries, mediaTypeFallbackLadder, normalizeFallbackCandidate, genericNarrativeVideoQueries, providerQueryJobs, narrativeStockVideoCoverage} from "./lib/sourcing_policy.mjs";

const registry = {providers: [
  {id: "pexels", enabled: true, capabilities: ["image", "video"]},
  {id: "youtube", enabled: true, capabilities: ["video"]},
  {id: "wikimedia", enabled: true, capabilities: ["image", "map"]},
  {id: "nara", enabled: true, capabilities: ["image", "video", "map"]},
  {id: "nasa-3d", enabled: true, capabilities: ["model3d"]},
  {id: "smithsonian", enabled: true, capabilities: ["model3d"]},
  {id: "polyhaven", enabled: true, capabilities: ["model3d"]},
]};
const resolveRelevantProviders = item => registry.providers.filter(provider => provider.enabled && provider.capabilities.includes(item.mediaType));
const item = {name: "harbour-gap", mediaType: "image", visualIntent: "Harbour wreck route footage"};
const primaryIds = resolveRelevantProviders(item).map(row => row.id);
const fallback = fallbackProviderEntries(item, resolveRelevantProviders);
assert.deepEqual(mediaTypeFallbackLadder("image"), ["video"]);
assert.deepEqual(mediaTypeFallbackLadder("image", item), ["video", "map", "model3d"]);
assert.deepEqual(fallback.map(row => [row.provider.id, row.fallbackMediaType]), [
  ["pexels", "video"], ["youtube", "video"], ["nara", "video"],
  ["wikimedia", "map"], ["nara", "map"],
  ["nasa-3d", "model3d"], ["smithsonian", "model3d"], ["polyhaven", "model3d"],
]);
assert(primaryIds.includes("pexels") && fallback.some(row => row.provider.id === "pexels"),
  "a provider queried for stills must still receive its distinct video endpoint query during widening");
assert.equal(normalizeFallbackCandidate({id: "map-a", mediaType: "map"}, "map").mediaType, "image",
  "map endpoint results enter the independent image review as stills");
assert.equal(normalizeFallbackCandidate({id: "model-a", mediaType: "model3d"}, "model3d").mediaType, "model3d",
  "licensed 3D results retain their reviewed 3D type");
const numberItem = {mediaType: "image", visualIntent: "a series of measured production totals"};
assert.deepEqual(mediaTypeFallbackLadder("image", numberItem), ["video"], "map and 3D searches are added only when narration content supports them");
assert.throws(() => fallbackProviderEntries(item), /authorized provider resolver/);
const narrative = {
  visualRole: "narrative-broll",
  mediaType: "image",
  visualIntent: "Show a ship engine room crew tending steam valves during a repair shift.",
  intendedUse: "Contextual footage of a workshop crew carrying out maintenance.",
  narrativeContext: "The Titanic engineers kept the machinery moving through a long night.",
  namedEntities: ["Titanic"],
  mustShow: ["A working crew and visible machinery"],
  searchPasses: [{pass: 1, role: "literal-subject", queries: ["Titanic engine room footage"]}],
  youtubeQueries: ["Titanic review footage"],
};
const genericQueries = genericNarrativeVideoQueries(narrative);
assert.equal(genericQueries.length, 2, "narrative beats receive two bounded visual stock queries");
assert(genericQueries.every(query => /(?:documentary footage|work process video)$/.test(query)), "queries use generic footage/process shapes");
assert(genericQueries.every(query => !/titanic|review|\b\d+\b/i.test(query)), "generic stock terms omit named entities, narration, and dates");
const damContextQueries = genericNarrativeVideoQueries({
  visualRole: "narrative-broll",
  visualIntent: "1930s construction workers excavating diversion tunnels through a desert canyon with jackhammers",
  intendedUse: "Period footage of labor crews cutting a river route through hard canyon rock.",
  namedEntities: ["Hoover Dam", "Black Canyon", "Colorado River"],
  mustShow: ["workers operating jackhammers underground"],
});
assert.equal(damContextQueries.length, 2);
assert(damContextQueries[0].includes("1930s") && damContextQueries[0].includes("construction workers"), "generic sourcing retains the beat's period and visible subject");
assert(damContextQueries.some(query => /diversion tunnels|desert canyon|jackhammers/.test(query)), "generic sourcing retains the setting and visible action");
assert(damContextQueries.every(query => !/hoover|black canyon|colorado river/i.test(query)), "generic searches remove named project entities while retaining their context");
const stockJobs = providerQueryJobs({id: "pexels"}, narrative, narrative.searchPasses);
const genericJobs = stockJobs.filter(job => job.queryRole === "narrative-stock-context");
assert.equal(genericJobs.length, 2);
assert(genericJobs.every(job => job.searchMediaType === "video" && job.resultLimit === 8), "generic stock queries explicitly prefer video and use a bounded result cap");
assert.equal(providerQueryJobs({id: "youtube"}, narrative, narrative.searchPasses).length, 0, "narrative B-roll cannot use the existing non-CC YouTube route");
assert.equal(providerQueryJobs({id: "pixabay"}, {...narrative, visualRole: "evidence"}, narrative.searchPasses).some(job => job.queryRole === "narrative-stock-context"), false,
  "generic stock wording is scoped to narrative B-roll");
const reviewableVideo = provider => ({
  id: `${provider}:video`, provider, mediaType: "video", queryRole: "narrative-stock-context",
  relevanceScore: 50, relevanceWarning: false, duration: 12, downloadUrl: `https://example.test/${provider}.mp4`,
});
assert.equal(narrativeStockVideoCoverage([reviewableVideo("pexels"), reviewableVideo("pixabay")], {
  minimumCandidates: 2, expectedProviders: ["pexels", "pixabay"],
}).complete, true, "the narrative video quality floor needs usable videos from the generic provider set");
assert.equal(narrativeStockVideoCoverage([reviewableVideo("pexels"), {...reviewableVideo("pixabay"), relevanceWarning: true}], {
  minimumCandidates: 2, expectedProviders: ["pexels", "pixabay"],
}).complete, false, "warnings do not count toward early-stop quality coverage");
assert.equal(narrativeStockVideoCoverage([reviewableVideo("pexels"), reviewableVideo("pixabay")], {
  minimumCandidates: 2, expectedProviders: ["pexels", "pixabay"], isAccepted: () => false,
}).complete, false, "rights and retrieval eligibility remain authoritative before an early stop");
console.log("sourcing policy: generic narrative video, rights-aware quality stop, and media widening rules pass");
