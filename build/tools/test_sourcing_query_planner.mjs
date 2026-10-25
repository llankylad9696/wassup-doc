#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildProviderSpecificQueryJobs, buildSubjectLiteralQueryPlan, compactProviderQuery, contentClassFor, formatProviderNativeQuery, normalizeSpokenNumbers, providerFitsContentClass} from "./lib/sourcing_query_planner.mjs";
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

const historicSlot = {visualRole:"narrative-broll",mediaType:"video",visualIntent:"1930s bridge construction newsreel",narrativeContext:"Construction activity in the 1930s",queryContext:{era:"1930s",activity:"construction"}};
assert.equal(contentClassFor(historicSlot), "historical");
for (const id of ["pixabay", "pexels", "unsplash", "openverse"]) assert.equal(providerFitsContentClass(id, historicSlot), false, `${id} must not receive dated archival footage queries`);
const genericSlot = {visualRole:"narrative-broll",mediaType:"image",visualIntent:"water moving through a desert reservoir today",narrativeContext:"Present day water and landscape",queryContext:{era:"present day"}};
assert.equal(contentClassFor(genericSlot), "modern-generic");
assert.equal(providerFitsContentClass("nara", genericSlot), false, "NARA must not receive generic contemporary b-roll searches");
for (const id of ["pexels", "pixabay", "unsplash"]) assert.equal(providerFitsContentClass(id, genericSlot), true, `${id} should receive modern generic b-roll`);
assert.equal(providerFitsContentClass("unsplash", {...genericSlot,mediaType:"video"}), false, "photo-only Unsplash must not receive video slots");
const landmarkSlot = {visualRole:"narrative-broll",mediaType:"image",visualIntent:"present day Eiffel Tower at sunset",entityName:"Eiffel Tower",queryContext:{era:"present day"}};
assert.equal(contentClassFor(landmarkSlot), "named-landmark");
for (const id of ["pixabay", "pexels", "unsplash", "wikimedia", "commons-agency", "openverse"]) assert.equal(providerFitsContentClass(id, landmarkSlot), true);

const documentedFormats = {
  wikimedia:{endpoint:"/w/api.php", params:{srnamespace:6}},
  "commons-agency":{endpoint:"/w/api.php", params:{srnamespace:6}},
  "internet-archive":{endpoint:"/advancedsearch.php", params:{q:"mediatype:movies"}},
  nara:{endpoint:"/api/v2/records/search", params:{typeOfMaterials:"Moving Images"}},
  loc:{endpoint:"/film-and-videos/", params:{fo:"json"}},
  // W535: Europeana's probe-derived profile turns the YEAR filter off (it emptied every probed search).
  europeana:{endpoint:"/record/v2/search.json", params:{reusability:"open",qf:["TYPE:VIDEO"]}},
  // W535: DPLA's probe-derived profile turns its date range off (9/12 beats on-subject without it, 3/12 with it).
  dpla:{endpoint:"/v2/items", params:{}},
  smithsonian:{endpoint:"/openaccess/api/v1.0/search", params:{q:"bridge construction online_media_type:Images"}},
  openverse:{endpoint:"/v1/images/", params:{license_type:"commercial"}},
  pexels:{endpoint:"/v1/videos/search", params:{query:"bridge construction"}},
  pixabay:{endpoint:"/api/videos/", params:{q:"bridge construction"}},
  unsplash:{endpoint:"/search/photos", params:{query:"bridge construction"}},
  polyhaven:{endpoint:"https://api.polyhaven.com/search", params:{q:"bridge construction newsreel",t:"models"}},
  freesound:{endpoint:"/apiv2/search/", params:{query:"bridge construction newsreel",filter:"(license:\"Creative Commons 0\" OR license:\"Attribution\" OR license:\"Attribution Share Alike\")"}},
  klipy:{endpoint:"/api/v1/{app_key}/gifs/search", params:{q:"bridge construction newsreel",page:1,per_page:10}},
  youtube:{endpoint:"/youtube/v3/search", params:{type:"video"}},
};
for (const [provider, expected] of Object.entries(documentedFormats)) {
  const native = formatProviderNativeQuery(provider, "bridge construction newsreel", {...historicSlot,mediaType:"video"});
  assert.equal(native.endpoint, expected.endpoint, `${provider} endpoint follows documented API shape`);
  for (const [name, value] of Object.entries(expected.params)) {
    if (name === "q" && provider === "internet-archive") assert.match(native.params.q, /mediatype:movies/);
    else if (name === "q" && ["dpla", "nasa"].includes(provider)) assert.equal(native.params.q, "bridge construction", `${provider} compacts narrative queries to the API's concise subject terms`);
    else if (["query", "q"].includes(name) && ["pexels", "pixabay", "unsplash"].includes(provider)) assert.match(native.params[name], /^bridge construction/);
    else if (name === "q" && provider === "smithsonian") assert.match(native.params.q, /online_media_type:Images/);
    else if (name === "qf" && provider === "europeana") assert.deepEqual(native.params.qf, value);
    else assert.equal(native.params[name], value, `${provider} uses documented ${name} parameter`);
  }
}
const lakePlanQuery = "Lake Mead Keeps Dropping Present day Hoover Dam wall Today pale bathtub ring editorial image";
const lakePlanItem = {mediaType:"image",queryContext:{subject:"Hoover Dam",namedEntities:["Hoover Dam","Lake Mead","NASA"]}};
for (const provider of ["dpla","nasa"]) {
  assert.equal(formatProviderNativeQuery(provider,lakePlanQuery,lakePlanItem).params.q,"Lake Mead",`${provider} prioritizes the first named subject anchor in the live plan query`);
}
const scalerPlanQuery = "Dated high High scalers suspended ropes against editorial image";
const scalerPlanItem = {mediaType:"image",queryContext:{subject:"Hoover Dam high scalers",namedEntities:["Hoover Dam","Black Canyon","Colorado River"]}};
for (const provider of ["dpla","nasa"]) {
  assert.equal(formatProviderNativeQuery(provider,scalerPlanQuery,scalerPlanItem).params.q,"high scalers",`${provider} retains the visible worker subject when the plan query omits the place name`);
}
const campPlanQuery = "Ragtown Before Boulder City Rights cleared source identified Ragtown editorial image";
const campPlanItem = {mediaType:"image",queryContext:{subject:"Ragtown and Boulder City",namedEntities:["Ragtown","Boulder City","Bureau of Reclamation","Hoover Dam"]}};
for (const provider of ["dpla","nasa"]) {
  assert.equal(formatProviderNativeQuery(provider,campPlanQuery,campPlanItem).params.q,"Ragtown",`${provider} preserves the documented camp name instead of the next word in the shot prose`);
}
}

const providerRegistry = JSON.parse(fs.readFileSync("build/config/provider_registry.json", "utf8"));
const livePlanRoutes = relevantProviders({visualRole:"narrative-broll",mediaType:"image",visualIntent:"Dam construction workers pouring concrete",narrativeContext:"Hoover Dam construction",entityName:"Hoover Dam"}, providerRegistry).map(provider => provider.id);
assert(!livePlanRoutes.includes("nasa"), "NASA does not receive dam searches");
assert(!livePlanRoutes.includes("polyhaven"), "Poly Haven does not receive worker searches");
assert(!livePlanRoutes.includes("nasa-3d"), "NASA 3D does not receive ordinary dam visuals");
assert(!livePlanRoutes.includes("logo-dev") && !livePlanRoutes.includes("brandfetch"), "brand providers do not receive documentary searches");
const sportsProviderRows = providerQueryJobs({id:"pexels"}, nonHistoryPlan.items[0], [{pass:1,role:"literal-subject",queries:["Sports drinks are marketed for hydration after exercise"]}]);
assert(sportsProviderRows.every(row => row.query.split(/\s+/).length <= 3), "fetch_history_media caller uses short stock queries");

// W741: NASA (Earth observation) may serve an aerial/water-level beat named only in its visual plan, without making the beat
// scientific-space (which would reorder every provider for it).
{
  const lakeBeat={visualIntent:"Maintain a primary visual for this narrated beat",narrativeContext:"Reclamation reports the reservoir level.",queryContext:{activity:"",era:"2022",subject:"Lake Mead",places:["Lake Mead"],entities:["Lake Mead"]},visualRole:"location",
    visualPlan:{idealShot:"Aerial view of Lake Mead with the pale bathtub ring on the canyon walls",subject:"Lake Mead today",era:{label:"present-day drought, 2022-2026"}}};
  assert.equal(providerFitsContentClass("nasa",lakeBeat),true,"an aerial drought beat may ask NASA");
  assert.notEqual(contentClassFor(lakeBeat),"scientific-space","the earth-view gate never reclassifies the beat");
  assert.equal(providerFitsContentClass("nasa",{...lakeBeat,narrativeContext:"Crews placed concrete in columns.",visualPlan:{idealShot:"Workers pour concrete into a column form",subject:"concrete pour"}}),false,"a ground-level construction beat does not");
  const adapters=fs.readFileSync(new URL("./lib/p_media_adapters.mjs",import.meta.url),"utf8");
  assert.ok(adapters.includes("code:\"ROUTE_NOT_SELECTED\",reason:skip?.reason||\"not-selected\""),"a provider left out of a beat is recorded with the selector reason");
}
console.log("Sourcing query planner tests passed: seven recorded S12 examples, generic S09 niche, caller routing, compact digits and noise filtering.");
