#!/usr/bin/env node
import assert from "node:assert/strict";
import {fallbackProviderEntries, mediaTypeFallbackLadder, normalizeFallbackCandidate} from "./lib/sourcing_policy.mjs";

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
console.log("sourcing policy: clip, map, and 3D widening queries every content-matched compatible route, including dual-type providers");
