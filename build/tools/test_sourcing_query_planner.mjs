#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildProviderSpecificQueryJobs, buildSubjectLiteralQueryPlan, compactProviderQuery, normalizeSpokenNumbers, providerFitsContentClass} from "./lib/sourcing_query_planner.mjs";
import {normalizePoolProviderQuery} from "./lib/media_pool_adapter.mjs";
import {providerQueryJobs, relevantProviders} from "./lib/sourcing_policy.mjs";

const liveExamples = [
  {provider:"wikimedia", role:"archive-archive-literal-specific", query:"diverting river water Hoover Dam construction canyon dam construction site 1930s high-scalers working on canyon", section:"diverting river water", item:{evidenceBearing:true,visualRole:"narrative-broll",mediaType:"image",entityName:"Hoover Dam",entityNames:["Boulder Dam"],narrativeContext:"Hoover Dam construction in the canyon during the nineteen thirties",visualIntent:"High scalers working on canyon dam construction",queryContext:{activity:"construction",era:"1930s"}}},
  {provider:"nasa", role:"archive-subject-literal-specific", query:"diverting river water Hoover Dam first concrete pour dam foundation blocks June sixth nineteen thirty-three bucket lift", section:"diverting river water", item:{evidenceBearing:true,visualRole:"evidence",mediaType:"image",entityName:"Hoover Dam",narrativeContext:"First concrete pour at Hoover Dam on June sixth nineteen thirty-three",visualIntent:"Dam foundation concrete pour",queryContext:{activity:"construction",era:"nineteen thirty-three"}}},
  {provider:"internet-archive", role:"archive-archive-literal-core", query:"diverting river water Hoover Dam first concrete pour", section:"diverting river water", item:{evidenceBearing:true,visualRole:"narrative-broll",mediaType:"video",entityName:"Hoover Dam",narrativeContext:"The first concrete pour at Hoover Dam",visualIntent:"Hoover Dam construction concrete pour",queryContext:{activity:"concrete pour"}}},
  {provider:"polyhaven", role:"visible-action", query:"diverting river water Return from worker faces concrete left machine that close up", section:"diverting river water", item:{visualRole:"narrative-broll",mediaType:"image",entityName:"Hoover Dam",visualIntent:"Worker faces close up beside concrete machine",narrativeContext:"A worker operating machinery at a dam"}},
  {provider:"pexels", role:"narrative-stock-image-context", query:"diverting river water photograph june sixth", section:"diverting river water", item:{visualRole:"narrative-broll",mediaType:"image",entityName:"Hoover Dam",visualIntent:"Photograph June sixth",narrativeContext:"Dam construction workers pouring concrete beside a canyon river",queryContext:{activity:"construction"}}},
  {provider:"logo-dev", role:"literal-subject", query:"diverting river water Technical elevation section Base width six hundred sixty", section:"diverting river water", item:{evidenceBearing:true,visualRole:"evidence",mediaType:"image",entityName:"Hoover Dam",visualIntent:"Technical elevation section base width six hundred sixty meters",narrativeContext:"Hoover Dam engineering drawing"}},
  {provider:"openverse", role:"narrative-stock-image-context", query:"diverting river water technical elevation section", section:"diverting river water", item:{visualRole:"narrative-broll",mediaType:"image",entityName:"Hoover Dam",visualIntent:"Engineering drawing showing a dam elevation section",narrativeContext:"Technical drawing of a concrete dam"}},
];

for (const example of liveExamples) {
  const rows = buildProviderSpecificQueryJobs(example.provider, example.item, [{pass:1,role:example.role,queries:[example.query]}], {queryPlan:{}});
  const routeMatches = example.provider === "nasa" || example.provider === "polyhaven" || example.provider === "logo-dev"
    ? rows.length === 0
    : Array.isArray(rows) && rows.length > 0;
  assert.equal(routeMatches, true, `${example.provider} relevance route`);
  for (const row of rows) {
    const query = normalizePoolProviderQuery(row, {pass:1,role:example.role}).query;
    assert(query.split(/\s+/).length <= 6, `${example.provider} query is too long: ${query}`);
    assert(!query.toLowerCase().includes(example.section), `${example.provider} leaked its chapter title: ${query}`);
    assert(!/\b(?:nineteen|thirty|six hundred|sixth)\b/i.test(query), `${example.provider} retained spoken numbers: ${query}`);
    assert(!/\b(?:photograph|editorial|return|close.?up|left)\b/i.test(query), `${example.provider} retained shot/editing noise: ${query}`);
  }
}

assert.equal(normalizeSpokenNumbers("June sixth, nineteen thirty-three; width six hundred sixty"), "June 6, 1933; width 660");
assert.equal(normalizeSpokenNumbers("early nineteen thirties; the nineteen-thirties"), "early 1930s; the 1930s");
const roundTwoContexts = [
  {input:"Hoover Dam high scalers early nineteen thirties hang from ropes and", forbidden:/\b(?:nineteen|thirties|hang|from|and)\b/i, required:/1930s/},
  {input:"Colorado River Compact signing the", forbidden:/\b(?:signing|the)\b/i, required:/Colorado River Compact/},
  {input:"camera reveals bathtub ring above lowered", forbidden:/\b(?:camera|reveals|above|lowered)\b/i, required:/bathtub ring/},
  {input:"chapter bargain upstream", forbidden:/\b(?:chapter|bargain|upstream)\b/i, required:null},
  {input:"bargain upstream card", forbidden:/\b(?:bargain|upstream|card)\b/i, required:null},
  {input:"dated tunnel work contemporary", forbidden:/\b(?:dated|work|contemporary)\b/i, required:/tunnel/},
];
for (const row of roundTwoContexts) {
  const compact = compactProviderQuery(row.input, 6);
  assert(compact.split(/\s+/).filter(Boolean).length <= 6, `round-two query is too long: ${compact}`);
  assert(!row.forbidden.test(compact), `round-two noise leaked into query: ${compact}`);
  if (row.required) assert(row.required.test(compact), `round-two subject was lost: ${compact}`);
}
assert.equal(compactProviderQuery("worker faces documentary b roll"), "", "visual-action role prose cannot leak into a provider query");
assert.equal(compactProviderQuery("Hoover Dam dimensions arch gravity cross"), "Hoover Dam", "structural narration noise is stripped while the named subject remains");
assert.equal(compactProviderQuery("worker faces Archival construction Ragtown"), "construction Ragtown", "archive labels and visible-action phrasing do not become search terms");
const tunnelStock = buildProviderSpecificQueryJobs("pexels", {visualRole:"narrative-broll",mediaType:"image",visualIntent:"dated tunnel work contemporary",narrativeContext:"Tunnel construction activity"}, [{pass:1,role:"visible-action",queries:["dated tunnel work contemporary"]}], {queryPlan:{}});
assert(tunnelStock.some(row => row.query === "tunnel construction workers"), "tunnel stock context resolves to concrete visual nouns");
const abstractStock = buildProviderSpecificQueryJobs("pexels", {visualRole:"narrative-broll",mediaType:"image",visualIntent:"chapter bargain upstream card"}, [{pass:1,role:"visible-action",queries:["chapter bargain upstream card"]}], {queryPlan:{}});
assert(abstractStock.length > 0 && abstractStock.every(row => /worksite|worker|document|river|tunnel|construction|signing/i.test(row.query)), "abstract stock context falls back to concrete visual terms");
const hoover = buildSubjectLiteralQueryPlan(liveExamples[0].item, {historical:true});
assert(/^Hoover Dam 1930s/.test(hoover[0]?.query || ""), "archive ladder starts with named subject and era (plus the scene activity when known)");
assert(hoover.some(row => row.query === "Boulder Dam construction"), "episode alternate entity name is included");
assert(providerFitsContentClass("nasa", {visualIntent:"Satellite launch into orbit"}));
assert(!providerFitsContentClass("nasa", {visualIntent:"Dam construction workers"}));
assert(!providerFitsContentClass("nasa-3d", {mediaType:"model3d",visualIntent:"Hoover Dam engineering history"}));
assert(providerFitsContentClass("nasa-3d", {mediaType:"model3d",visualIntent:"Satellite spacecraft model"}));
assert(!providerFitsContentClass("polyhaven", {mediaType:"image",visualIntent:"Worker faces close up"}));
assert(!providerFitsContentClass("brandfetch", {mediaType:"image",visualIntent:"Dam construction"}));

const nonHistoryPlan = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "tests/fixtures/s09_consumer_goods_media_plan.json"), "utf8"));
assert.equal(nonHistoryPlan.stageId, "S09");
for (const item of nonHistoryPlan.items) {
  const stock = buildProviderSpecificQueryJobs("pexels", item, [{pass:1,role:"literal-subject",queries:["sports drink runner" ]}], {queryPlan:{}});
  assert(stock.length > 0, "S09 consumer-goods fixture produces b-roll terms");
  assert(stock.every(row => row.query.split(/\s+/).length <= 3), "stock queries stay compact");
  assert(!stock.some(row => /hoover|titanic|1930/i.test(row.query)), "planner remains niche agnostic");
  assert.deepEqual(buildProviderSpecificQueryJobs("nasa", item, [{pass:1,role:"literal-subject",queries:["sports drink runner"]}], {queryPlan:{}}), [], "NASA is excluded for consumer-goods visuals");
}

const providerRegistry = JSON.parse(fs.readFileSync("build/config/provider_registry.json", "utf8"));
const livePlanRoutes = relevantProviders({visualRole:"narrative-broll",mediaType:"image",visualIntent:"Dam construction workers pouring concrete",narrativeContext:"Hoover Dam construction",entityName:"Hoover Dam"}, providerRegistry).map(provider => provider.id);
assert(!livePlanRoutes.includes("nasa"), "NASA does not receive dam searches");
assert(!livePlanRoutes.includes("polyhaven"), "Poly Haven does not receive worker searches");
assert(!livePlanRoutes.includes("nasa-3d"), "NASA 3D does not receive ordinary dam visuals");
assert(!livePlanRoutes.includes("logo-dev") && !livePlanRoutes.includes("brandfetch"), "brand providers do not receive documentary searches");
const sportsProviderRows = providerQueryJobs({id:"pexels"}, nonHistoryPlan.items[0], [{pass:1,role:"literal-subject",queries:["Sports drinks are marketed for hydration after exercise"]}]);
assert(sportsProviderRows.every(row => row.query.split(/\s+/).length <= 3), "fetch_history_media caller uses short stock queries");

console.log("Sourcing query planner tests passed: seven recorded S12 examples, generic S09 niche, caller routing, compact digits and noise filtering.");
