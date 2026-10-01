#!/usr/bin/env node
import assert from "node:assert/strict";
import {fallbackProviderEntries, mediaTypeFallbackLadder, normalizeFallbackCandidate, genericNarrativeVideoQueries, providerQueryJobs, narrativeStockVideoCoverage, relevantProviders} from "./lib/sourcing_policy.mjs";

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
assert(genericQueries.every(query => query.split(/\s+/).length >= 1 && query.split(/\s+/).length <= 3), "stock queries stay within the short noun/action limit");
assert(genericQueries.some(query => /engine room|steam valves|maintenance/i.test(query)), "stock queries use concrete visual nouns/actions");
assert(genericQueries.every(query => !/titanic|review|\b\d+\b|footage|documentary/i.test(query)), "generic stock terms omit named entities, narration, dates, and filler");
const damContextQueries = genericNarrativeVideoQueries({
  visualRole: "narrative-broll",
  visualIntent: "1930s construction workers excavating diversion tunnels through a desert canyon with jackhammers",
  intendedUse: "Period footage of labor crews cutting a river route through hard canyon rock.",
  namedEntities: ["Hoover Dam", "Black Canyon", "Colorado River"],
  mustShow: ["workers operating jackhammers underground"],
});
assert.equal(damContextQueries.length, 2);
assert(damContextQueries.every(query => query.split(/\s+/).length <= 3), "stock searches never use long era phrases");
assert(damContextQueries.includes("construction workers"), "generic sourcing retains the visible industrial subject");
assert(damContextQueries.some(query => /rock drilling|rock scalers/.test(query)), "generic sourcing retains concrete construction action nouns");
assert(damContextQueries.every(query => !/hoover|black canyon|colorado river/i.test(query)), "generic searches remove named project entities while retaining their context");
const stockJobs = providerQueryJobs({id: "pexels"}, narrative, narrative.searchPasses);
const genericJobs = stockJobs.filter(job => job.queryRole === "narrative-stock-context");
assert.equal(genericJobs.length, 2);
assert(genericJobs.every(job => job.searchMediaType === "video" && job.resultLimit === 8), "generic stock queries explicitly prefer video and use a bounded result cap");
const youtubeJobs = providerQueryJobs({id: "youtube"}, narrative, narrative.searchPasses);
assert(youtubeJobs.length >= 3 && new Set(youtubeJobs.map(job => job.query)).size === youtubeJobs.length, "subject-specific narrative beats receive distinct literal YouTube attempts before generic stock");
assert(youtubeJobs[0].query.includes("Titanic") && youtubeJobs[0].query.includes("engine room") && youtubeJobs[0].query.includes("steam valves"), "YouTube receives the named subject plus the relevant scene/action");
assert(youtubeJobs.every((job, index) => index === 0 || job.queryStage > youtubeJobs[index - 1].queryStage) && !youtubeJobs.some(job => job.query === "Titanic"), "relaxations are staged specific-first and a bare subject without an era is never queried");
const damConstruction = {...narrative, name:"b_0999bff40d62_shot002_owned_miss", visualIntent:"Dated archival stills of high scalers hanging on ropes against canyon walls with jackhammers.", queryContext:{subject:"Hoover Dam",namedEntities:["Black Canyon"],placeType:"Black Canyon",era:"1930s",activity:"construction",action:"high scalers jackhammers"}};
const archiveJobs = providerQueryJobs({id: "nara"}, damConstruction, narrative.searchPasses, {queryPlan:{historyAgencyQueryScopes:{nara:"NARA USBR"}}});
assert(archiveJobs[0].query.includes("Hoover Dam") && archiveJobs[0].query.includes("1930s") && archiveJobs[0].query.includes("NARA"), "history archives receive the subject, era, and configured repository scope first");
assert(archiveJobs.every(job => /NARA USBR/.test(job.query)), "archive repository scope stays attached while era and setting are relaxed");
assert(archiveJobs.some(job => job.query.includes("Black Canyon")) && archiveJobs.some(job => job.query.includes("high scalers")), "the archive ladder binds the exact place and construction activity in its widened attempts (W208: compact queries)");
assert(archiveJobs.every(job => !job.query.includes("b_0999bff40d62")), "machine allocation IDs never leak into provider search queries");
const damYoutubeJobs = providerQueryJobs({id:"youtube"},damConstruction,narrative.searchPasses,{queryPlan:{historyAgencyQueryScopes:{nara:"NARA USBR"}}});
assert(damYoutubeJobs[0].query.includes("Hoover Dam") && damYoutubeJobs[0].query.includes("1930s") && damYoutubeJobs[0].query.includes("high scalers"), "YouTube receives an actual-subject, era, and activity query first");
const damStockJobs = providerQueryJobs({id:"pexels"},damConstruction,narrative.searchPasses,{queryPlan:{stockQueryWordLimit:[1,3]}});
assert(damStockJobs.every(job => job.query.split(/\s+/).length <= 3 && !/hoover|1930s|black canyon/i.test(job.query)), "stock gets short contextual nouns without entity or era query noise");
assert(damStockJobs.some(job => job.query === "rock scalers" || job.query === "rock drilling"), "stock fallback describes the visible industrial work instead of generic office workers");
const historyRegistry = {providers:[
  {id:"pexels",enabled:true,capabilities:["video"],priority:1},
  {id:"youtube",enabled:true,capabilities:["video"],priority:90},
  {id:"loc",enabled:true,capabilities:["video"],priority:20},
  {id:"nara",enabled:true,capabilities:["video"],priority:5},
]};
assert.deepEqual(relevantProviders({...damConstruction,mediaType:"video",visualRole:"narrative-broll"},historyRegistry).map(row=>row.id),
  ["loc","nara","youtube","pexels"], "a numeric era queryContext selects archive-first providers before stock video");
assert.equal(providerQueryJobs({id: "pixabay"}, {...narrative, visualRole: "evidence"}, narrative.searchPasses).some(job => job.queryRole === "narrative-stock-context"), false,
  "generic stock wording is scoped to narrative B-roll");
const evidenceStockJobs = providerQueryJobs({id:"pixabay"}, {...narrative,visualRole:"evidence"}, narrative.searchPasses);
assert(evidenceStockJobs.length > 0 && evidenceStockJobs.every(job => job.queryRole === "evidence-stock-context" && job.queryStage === 15 && job.query.split(/\s+/).length <= 3),
  "evidence stock is a short, delayed fallback after subject and archive searches");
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
