import assert from "node:assert/strict";
import {PROFILE_SHAPES, profileQueries} from "./lib/provider_query_profiles.mjs";
import {formatProviderNativeQuery} from "./lib/sourcing_query_planner.mjs";
import {searchDpla, searchInternetArchive, searchNara} from "./lib/providers/archival_sources.mjs";
import {searchProvider} from "./lib/provider_clients.mjs";

const context = {entity:"Hoover Dam", place:"Black Canyon", plan:{literal:"Hoover Dam spillway"}};
for (const shape of ["ia.subject", "ia.collection", "europeana.who", "europeana.what", "europeana.where", "smithsonian.title", "commons.category", "nara.title", "nara.recordGroupNumber", "dpla.subject", "dpla.spatial", "entity.1word", "place.2words"]) assert.ok(PROFILE_SHAPES.includes(shape), `${shape} can be selected in a provider profile`);
assert.deepEqual(profileQueries({shapes:["ia.subject", "europeana.where", "entity.1word"]}, context).map(row => row.query), ['subject:"Hoover Dam"', 'proxy_dcterms_spatial:"Black Canyon"', "Hoover"]);
const naraNative = formatProviderNativeQuery("nara", "Hoover Dam", {exactQuery:true, mediaType:"image", queryShape:"nara.title"});
assert.equal(naraNative.params.q, "Hoover Dam");
assert.equal(naraNative.params.title, "Hoover Dam");
const dplaNative = formatProviderNativeQuery("dpla", "Black Canyon", {exactQuery:true, mediaType:"image", queryShape:"dpla.spatial"});
assert.equal(dplaNative.params.q, "Black Canyon");
assert.equal(dplaNative.params["sourceResource.spatial"], "Black Canyon");

const naraCalls = [];
const nara = await searchNara("Hoover Dam", {limit:1, page:2, env:{NARA_API_KEY:"fixture"}, nativeQuery:naraNative, requestJson:async url => {
  const params = new URL(url).searchParams;
  naraCalls.push(params);
  if (naraCalls.length === 1) return {body:{hits:{total:{value:75},hits:Array.from({length:25}, (_,i) => ({_source:{record:{naId:`restricted-${i}`, useRestriction:{status:"Restricted"}}}}))}}};
  return {body:{hits:{total:{value:75},hits:[{_source:{record:{naId:"usable",title:"Hoover Dam",digitalObjects:[{objectUrl:"https://example.test/dam.jpg"}],useRestriction:{status:"Unrestricted"}}}}]}}};
}});
assert.deepEqual(naraCalls.map(params => params.get("page")), ["2", "3"]);
assert.ok(naraCalls.every(params => params.get("q") === "Hoover Dam" && params.get("title") === "Hoover Dam"));
assert.equal(nara.candidates[0].providerId, "usable");

const dplaCalls = [];
const dpla = await searchDpla("Black Canyon", {limit:1, env:{DPLA_API_KEY:"fixture"}, nativeQuery:dplaNative, requestJson:async url => {
  const params = new URL(url).searchParams;
  dplaCalls.push(params);
  if (params.get("page") === "1") return {count:26,start:0,docs:Array.from({length:25}, (_,i) => ({id:`restricted-${i}`,object:"https://example.test/thumb.jpg",rights:"All rights reserved",sourceResource:{type:"image"}}))};
  return {count:26,start:25,docs:[{id:"usable",object:"https://example.test/thumb.jpg",isShownAt:"https://example.test/item",mediaMaster:"https://example.test/full.jpg",rights:"http://rightsstatements.org/vocab/NoC-US/1.0/",sourceResource:{type:"image",title:"Black Canyon"}}]};
}});
assert.equal(dpla.candidates[0].providerId, "usable");
assert.equal(dpla.next, null, "DPLA does not retain a stale offset cursor after the final page");
assert.deepEqual(dplaCalls.slice(0,2).map(params => params.get("page")), ["1", "2"]);
assert.ok(dplaCalls.every(params => params.get("q") === "Black Canyon" && params.get("sourceResource.spatial") === "Black Canyon"));

const iaCalls = [];
const ia = await searchInternetArchive("Hoover Dam", {limit:1, mediaType:"image", nativeQuery:{params:{q:'subject:"Hoover Dam" AND mediatype:image AND possible-copyright-status:NOT_IN_COPYRIGHT'}}, requestJson:async url => {
  const parsed = new URL(url);
  if (parsed.pathname === "/advancedsearch.php") {
    iaCalls.push(parsed.searchParams);
    if (parsed.searchParams.get("page") === "1") return {response:{numFound:21,docs:Array.from({length:20}, (_,i) => ({identifier:`empty-${i}`,mediatype:"image"}))}};
    return {response:{numFound:21,docs:[{identifier:"usable",mediatype:"image"}]}};
  }
  if (parsed.pathname.endsWith("/usable")) return {metadata:{title:"Hoover Dam",licenseurl:"https://creativecommons.org/publicdomain/zero/1.0/"},files:[{name:"dam.jpg",format:"JPEG"}]};
  return {metadata:{licenseurl:"https://creativecommons.org/publicdomain/zero/1.0/"},files:[]};
}});
assert.equal(ia.candidates[0].providerId, "usable");
assert.equal(ia.next, null, "Internet Archive pagination stops at the reported total");
assert.deepEqual(iaCalls.map(params => params.get("page")), ["1", "2"]);
assert.ok(iaCalls.every(params => params.get("q").startsWith('subject:"Hoover Dam"')));

let europeanaUrl = "";
await searchProvider("europeana", "Hoover Dam", {limit:1, mediaType:"image", cursor:"cursor-two", env:{EUROPEANA_API_KEY:"fixture"}, disableProviderCache:true, requestJson:async url => {
  europeanaUrl = String(url);
  return {success:true,totalResults:0,items:[]};
}});
assert.equal(new URL(europeanaUrl).searchParams.get("cursor"), "cursor-two");

const pageFixtures = [
  ["pexels", {PEXELS_API_KEY:"fixture"}, {photos:[],total_results:0}, "page", "3", {query:"Hoover Dam"}],
  ["pixabay", {PIXABAY_API_KEY:"fixture"}, {hits:[],totalHits:0}, "page", "3", {q:"Hoover Dam"}],
  ["unsplash", {UNSPLASH_ACCESS_KEY:"fixture"}, {results:[],total:0,total_pages:0}, "page", "3", {query:"Hoover Dam"}],
  ["nasa", {}, {collection:{items:[],metadata:{total_hits:0}}}, "page", "3", {q:"Hoover Dam"}],
  ["openverse", {}, {results:[],result_count:0,next:null}, "page", "3", {q:"Hoover Dam"}],
];
for (const [id, env, payload, parameter, expected, nativeParams] of pageFixtures) {
  let captured = "";
  await searchProvider(id, "Hoover Dam", {limit:3, mediaType:"image", page:3, env, nativeQuery:{params:nativeParams}, disableProviderCache:true, requestJson:async url => {captured=String(url); return payload;}});
  const params = new URL(captured).searchParams;
  assert.equal(params.get(parameter), expected, `${id} forwards the requested page`);
  assert.equal(params.get(id === "pexels" || id === "unsplash" ? "query" : "q"), "Hoover Dam", `${id} preserves an exact native query`);
}
let svsUrl = "";
await searchProvider("nasa-svs", "Hoover Dam", {limit:3, mediaType:"video", offset:50, disableProviderCache:true, requestJson:async url => {svsUrl=String(url); return {count:0,results:[],next:null};}});
assert.equal(new URL(svsUrl).searchParams.get("offset"), "50");
let smithsonianUrl = "";
await searchProvider("smithsonian", "Hoover Dam", {limit:3, mediaType:"image", offset:100, env:{DATA_GOV_API_KEY:"fixture"}, disableProviderCache:true, requestJson:async url => {smithsonianUrl=String(url); return {response:{rows:[],rowCount:0}};}});
assert.equal(new URL(smithsonianUrl).searchParams.get("start"), "100");
console.log("test_w536_provider_native: PASS");
