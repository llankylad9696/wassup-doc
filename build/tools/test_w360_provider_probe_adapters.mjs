#!/usr/bin/env node
import assert from "node:assert/strict";
import {FIXTURE_RANGE_LABEL, isFixtureEpisode} from "./lib/fixture_episode.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {searchProviderQualificationProbe} from "./lib/provider_clients.mjs";

assert.equal(isFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), true);
const contract = loadProviderContract(process.cwd(), "internet-archive");
const nasaContract = loadProviderContract(process.cwd(), "nasa");
const dplaContract = loadProviderContract(process.cwd(), "dpla");
const previous = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url);
  calls.push({url:parsed,options});
  if (parsed.pathname === "/advancedsearch.php") return new Response(JSON.stringify({response:{numFound:1,docs:[{identifier:"hoover-dam-image"}]}}),{status:200,headers:{"content-type":"application/json"}});
  if (parsed.pathname === "/metadata/hoover-dam-image") return new Response(JSON.stringify({metadata:{identifier:"hoover-dam-image",mediatype:"image",licenseurl:"https://creativecommons.org/publicdomain/zero/1.0/",title:"Hoover Dam archival photograph"},files:[{name:"image.jpg",format:"JPEG",size:"2048",width:640,height:480}]}),{status:200,headers:{"content-type":"application/json"}});
  throw new Error(`unexpected archive request ${parsed.pathname}`);
};
let result;
try { result = await searchProviderQualificationProbe({providerId:"internet-archive",contract,env:{}}); }
finally { globalThis.fetch = previous; }
assert.equal(calls.length,2,"the archive canary must include search and one metadata request");
assert.equal(calls[0].url.searchParams.get("rows"),"1");
assert.equal(result.candidates.length,1);
assert.equal(result.candidates[0].candidateV2.technical.width,640);
assert.equal(result.candidates[0].candidateV2.technical.height,480);
assert.equal(result.candidates[0].candidateV2.technical.bytes,2048);
assert.match(result.candidates[0].rawRights,/creativecommons.org/);

const dplaCalls=[];
globalThis.fetch=async (url,options={})=>{
  const parsed=new URL(url);
  dplaCalls.push({url:parsed,options});
  if(parsed.hostname!=="api.dp.la"||parsed.pathname!=="/v2/items")throw new Error(`unexpected DPLA request ${parsed.hostname}${parsed.pathname}`);
  return new Response(JSON.stringify({docs:[],count:0,start:0,limit:1}),{status:200,headers:{"content-type":"application/json"}});
};
try { result=await searchProviderQualificationProbe({providerId:"dpla",contract:dplaContract,env:{DPLA_API_KEY:"fixture-only-not-a-real-key"}}); }
finally { globalThis.fetch=previous; }
assert.ok(dplaCalls.length>0&&dplaCalls.length<=6,"DPLA stays inside its six-operation budget while applying exact rights filters");
// Open-rights passes carry an exact rights filter; the final pass is unfiltered for the fair-use basis (user ruling 2026-10-23).
assert.ok(dplaCalls.every(({url})=>url.searchParams.get("exact_field_match")==="true"));
assert.ok(dplaCalls.slice(0,-1).every(({url})=>url.searchParams.has("rights"))&&!dplaCalls.at(-1).url.searchParams.has("rights"));
assert.equal(result.candidates.length,0,"an empty DPLA response set cannot fabricate a candidate");

const nasaCalls=[];
globalThis.fetch=async (url,options={})=>{
  const parsed=new URL(url),method=String(options.method||"GET").toUpperCase();
  nasaCalls.push({url:parsed,method});
  if(parsed.hostname==="images-api.nasa.gov"&&parsed.pathname==="/search")return new Response(JSON.stringify({collection:{items:[{href:"https://images-assets.nasa.gov/image/apollo/metadata.json",data:[{nasa_id:"APOLLO-ONE",title:"Apollo mission image"}],links:[]}],metadata:{total_hits:1}}}),{status:200,headers:{"content-type":"application/json"}});
  if(parsed.hostname==="images-assets.nasa.gov"&&parsed.pathname.endsWith("/metadata.json"))return new Response(JSON.stringify(["http://images-assets.nasa.gov/image/apollo/APOLLO-ONE~orig.png"]),{status:200,headers:{"content-type":"application/json"}});
  if(parsed.hostname==="images-assets.nasa.gov"&&method==="HEAD")return new Response(null,{status:200,headers:{"content-type":"image/png","content-length":"4096"}});
  throw new Error(`unexpected NASA request ${method} ${parsed.hostname}${parsed.pathname}`);
};
try { result=await searchProviderQualificationProbe({providerId:"nasa",contract:nasaContract,env:{}}); }
finally { globalThis.fetch=previous; }
assert.deepEqual(nasaCalls.map(({method,url})=>[method,url.hostname,url.pathname]),[
  ["GET","images-api.nasa.gov","/search"],
  ["GET","images-assets.nasa.gov","/image/apollo/metadata.json"],
  ["HEAD","images-assets.nasa.gov","/image/apollo/APOLLO-ONE~orig.png"],
]);
assert.equal(result.candidates.length,1);
assert.equal(result.candidates[0].technicalEvidence.mimeType,"image/png");
assert.equal(result.candidates[0].technicalEvidence.bytes,4096);
console.log("test_w360_provider_probe_adapters: PASS");
