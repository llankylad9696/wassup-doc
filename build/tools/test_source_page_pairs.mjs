import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {extractDatedImages, selectMatchedPair, resolveSourcePagePair} from "./lib/source_page_pairs.mjs";
import {resolvePDataValues, sealDataValueRow, sealDataValueSet, validateDataValueSet} from "./lib/p_data_values.mjs";
import {materializeDesignedBeat} from "./lib/p_designed_assets.mjs";
import {validateTreatmentParams} from "./lib/treatment_registry.mjs";
import {validateCatalogAdoptedParams} from "../treatments/catalog_adopted.mjs";
import {validateParams as validateComparisonParams} from "../treatments/comparison.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const episodeId = "EP900", runId = "run-v1-" + "a".repeat(64), pageUrl = "https://earthobservatory.nasa.gov/example/lake-mead";
const base = "https://earthobservatory.nasa.gov/images/lake-mead/";
const html = '<html><head><title>Lake Mead Keeps Dropping</title></head><body><figure><img src="' + base + 'lake-2000.jpg"><figcaption>July 6, 2000 — Landsat 7</figcaption></figure><figure><img src="' + base + 'lake-2021.jpg"><figcaption>July 8, 2021 — Landsat 8</figcaption></figure><figure><img src="' + base + 'lake-2022.jpg"><figcaption>July 3, 2022 — Landsat 8</figcaption></figure></body></html>';
const opportunity = {opportunityId:"op-lake", context:{places:[{placeId:"place-lake-mead"}],entities:[{entityId:"entity-lake-mead"}],sources:[{sourceRefId:"S64",url:pageUrl,title:"Lake Mead Keeps Dropping"}]}};
const htmlImages = extractDatedImages(html,pageUrl);
// source page pair resolution
assert.equal(htmlImages.length,3,"extracts each captioned image URL");
assert.deepEqual(htmlImages.map(row=>row.date),["2000-07-06","2021-07-08","2022-07-03"]);
assert.equal(selectMatchedPair(htmlImages).before.date,"2000-07-06");
assert.equal(selectMatchedPair(htmlImages).after.date,"2022-07-03");
const yearOnly = html.replace(/July 6, 2000/g,"2000").replace(/July 8, 2021/g,"2021").replace(/July 3, 2022/g,"2022");
assert.equal(selectMatchedPair(extractDatedImages(yearOnly,pageUrl)),null,"year-only captions do not form a pair");
const splitFolders = [
  {url:"https://x.gov/a/one.jpg",date:"2000-01-01",caption:"2000-01-01"},
  {url:"https://x.gov/a/two.jpg",date:"2020-01-01",caption:"2020-01-01"},
  {url:"https://x.gov/b/one.jpg",date:"1990-01-01",caption:"1990-01-01"},
  {url:"https://x.gov/b/two.jpg",date:"1991-01-01",caption:"1991-01-01"},
  {url:"https://x.gov/b/three.jpg",date:"1992-01-01",caption:"1992-01-01"}
];
assert.equal(selectMatchedPair(splitFolders).folder,"https://x.gov/b/","selects the largest image folder");

const temp = makeTestTempDir("spp-");
try {
  const projectRoot = path.join(temp,"p"); fs.mkdirSync(projectRoot,{recursive:true});
  const sameImage = await sharp(Buffer.from('<svg width="96" height="64"><rect width="96" height="64" fill="#233344"/><circle cx="28" cy="26" r="16" fill="#d9e3ed"/></svg>')).png().toBuffer();
  const wideImage = await sharp(Buffer.from('<svg width="128" height="64"><rect width="128" height="64" fill="#233344"/><circle cx="28" cy="26" r="16" fill="#d9e3ed"/></svg>')).png().toBuffer();
  const downloadFactory = ({mismatch=false}={}) => async (url,destination) => {
    const bytes = mismatch && /2022/.test(url) ? wideImage : sameImage;
    fs.mkdirSync(path.dirname(destination),{recursive:true}); fs.writeFileSync(destination,bytes);
  };
  const fetchHtml = async () => html;
  const resolved = await resolveSourcePagePair({sourceRef:opportunity.context.sources[0],opportunity,root:projectRoot,episodeId,runId,fetchHtml,download:downloadFactory()});
  assert.equal(resolved.status,"RESOLVED",JSON.stringify(resolved).slice(0,600));
  assert.equal(resolved.value.states[0].date,"2000-07-06");
  assert.equal(resolved.value.states[1].date,"2022-07-03");
  assert.equal(resolved.value.placeId,"place-lake-mead");
  assert.equal(resolved.value.subjectId,"entity-lake-mead");
  const resolvedAgain = await resolveSourcePagePair({sourceRef:opportunity.context.sources[0],opportunity,root:projectRoot,episodeId,runId,fetchHtml,download:downloadFactory()});
  assert.equal(resolved.value.pairId,resolvedAgain.value.pairId,"pair identity is deterministic");
  assert.equal(resolved.value.viewpointId,resolvedAgain.value.viewpointId,"viewpoint identity is deterministic");
  const routedOpportunity={...opportunity,dataRefs:[{kind:"paired-states",refIds:["S64"]}]};
  const routedValues=await resolvePDataValues({opportunities:[routedOpportunity],episodeId,runId,registryRoot:process.cwd(),root:projectRoot,pairOptions:{fetchHtml,download:downloadFactory(),transportLabel:"synthetic"}});
  assert.equal(routedValues.values.length,1,"P04 demands one paired-media value for the cited source URL");
  assert.equal(routedValues.values[0].dataKind,"paired-media");
  assert.equal(routedValues.values[0].refId,"S64");
  assert.equal(routedValues.values[0].provenance.transport,"synthetic");
  assert.equal(validateDataValueSet(routedValues,{episodeId,runId}).ok,true,"P04 routed pair value validates as part of its sealed set");
  // An essential pair whose page fetch keeps failing is retried in-stage, then recorded as a miss with its message; it never
  // defers P04 (user 2026-10-18 footage fallback; EP001 2026-10-23 lost three P04 searches to "TRANSIENT_FAILURE for IBWC Minutes").
  let fetchCalls=0;const sleeps=[];
  const failingFetch=async()=>{fetchCalls++;throw Object.assign(new Error("socket hang up"),{code:"ECONNRESET"});};
  const missed=await resolvePDataValues({opportunities:[{...routedOpportunity,requiredness:"essential"}],episodeId,runId,registryRoot:process.cwd(),root:projectRoot,sleep:async ms=>{sleeps.push(ms);},pairOptions:{fetchHtml:failingFetch,download:downloadFactory(),transportLabel:"synthetic"}});
  assert.equal(fetchCalls,3,"a failed pair fetch is retried in-stage, bounded");
  assert.deepEqual(sleeps,[15000,30000]);
  assert.equal(missed.values[0].status,"UNRESOLVED");
  assert.equal(missed.values[0].code,"TRANSIENT_FAILURE");
  assert.match(missed.values[0].attempts[0].message,/socket hang up/,"the recorded miss carries the fetch error");
  assert.equal(validateDataValueSet(missed,{episodeId,runId}).ok,true,"the recorded miss validates");
  let recovered=0;
  const flakyFetch=async(...args)=>{if(recovered++===0)throw new Error("socket hang up");return fetchHtml(...args);};
  const retried=await resolvePDataValues({opportunities:[routedOpportunity],episodeId,runId,registryRoot:process.cwd(),root:projectRoot,sleep:async()=>{},pairOptions:{fetchHtml:flakyFetch,download:downloadFactory(),transportLabel:"synthetic"}});
  assert.equal(retried.values[0].status,"RESOLVED","a fetch that recovers on retry resolves the pair");
  const row = sealDataValueRow({opportunityId:opportunity.opportunityId,dataKind:"paired-media",refId:"S64",query:{label:"Lake Mead Keeps Dropping",contextTerms:[]},status:"RESOLVED",sourceId:resolved.sourceId,value:resolved.value,provenance:{sourceUrl:pageUrl,adapter:"source-page-pair-v1",contractRef:{file:"build/config/data_source_registry.json",path:"dataKinds.paired-media"},transport:"synthetic",exchanges:[{url:pageUrl,sha256:resolved.value.pageSha256},...resolved.value.states.map(state=>({url:state.url,sha256:state.sha256}))],disambiguation:{method:"exact-unique-label",matchedTerms:[]},retrievedAt:"2026-10-18T00:00:00.000Z"},rights:resolved.rights,attempts:[{sourceId:"source-page-pair",rank:1,status:"resolved",code:null,message:null,cached:false,nextEligibleAt:null,exchanges:[{url:pageUrl,sha256:resolved.value.pageSha256},...resolved.value.states.map(state=>({url:state.url,sha256:state.sha256}))]}],code:null});
  const values=sealDataValueSet({episodeId,runId,registryHash:hash("registry"),values:[row]});
  assert.deepEqual(validateDataValueSet(values,{episodeId,runId}),{ok:true,errors:[]},"resolved image-pair value seals and validates");

  const unknown=await resolveSourcePagePair({sourceRef:{url:"https://example.com/lake"},opportunity,root:projectRoot,episodeId,runId,fetchHtml,download:downloadFactory()});
  assert.equal(unknown.code,"RIGHTS_UNKNOWN");
  const mismatch=await resolveSourcePagePair({sourceRef:opportunity.context.sources[0],opportunity,root:projectRoot,episodeId,runId,fetchHtml,download:downloadFactory({mismatch:true})});
  assert.equal(mismatch.code,"PAIR_VIEWPOINT_MISMATCH");
  // Director 2026-10-18: a fetch failure is the value's outcome, never a P04 crash; codes stay inside the row-level schema enum.
  const offline=await resolveSourcePagePair({sourceRef:opportunity.context.sources[0],opportunity,root:projectRoot,episodeId,runId,fetchHtml:async()=>{throw new Error("socket hang up");},download:downloadFactory()});
  assert.equal(offline.code,"TRANSIENT_FAILURE");
  const noPair=await resolveSourcePagePair({sourceRef:opportunity.context.sources[0],opportunity,root:projectRoot,episodeId,runId,fetchHtml:async()=>"<html><body><p>no images</p></body></html>",download:downloadFactory()});
  assert.equal(noPair.code,"NOT_RESOLVED");
  const rowCodes=JSON.stringify(JSON.parse(fs.readFileSync(path.resolve("build/schemas/DataValueSetV1.schema.json"),"utf8")));
  for(const outcome of [unknown,mismatch,offline,noPair])assert.ok(rowCodes.includes(`"${outcome.code}"`),`${outcome.code} is a schema code`);

  const treatmentRegistry=JSON.parse(fs.readFileSync(path.resolve("build/config/treatment_registry.json"),"utf8"));
  const treatments=["before-after-wipe","comparison"];
  const inventory={usable:treatments.map((treatmentId,index)=>({candidateId:"designed:"+(index?"c":"b").repeat(24),kind:"designed",provenance:"project-designed",treatmentOptions:[treatmentId]}))};
  for(const treatmentId of treatments) {
    const treatment=treatmentRegistry.treatments.find(row=>row.id===treatmentId);
    const candidateId="designed:"+(treatmentId==="comparison"?"c":"b").repeat(24);
    const beat={beatId:"beat-"+treatmentId,candidateId,treatmentId,wordStartMs:0,wordEndMs:4000,opportunityIds:[opportunity.opportunityId],parameterOptions:[]};
    const built=await materializeDesignedBeat({root:projectRoot,episodeId,runId,beat,inventory,dataValues:values,registry:treatmentRegistry});
    const params=Object.fromEntries(built.beat.parameterOptions.map(item=>[item.name,item.value]));
    assert.deepEqual(validateTreatmentParams(treatment,params),[],treatmentId+" passes validateTreatmentParams");
    const rendererCheck=treatmentId==="before-after-wipe"?validateCatalogAdoptedParams(treatmentId,params,{beat:{durationSec:4}}):validateComparisonParams(params,{beat:{durationSec:4}});
    assert.equal(rendererCheck.valid,true,treatmentId+" passes renderer validation: "+rendererCheck.errors.join("; "));
    assert.equal(params.states?.length||params.items?.length,2);
  }
} finally { removeTempDirSafe(temp); }
console.log("PASS test_source_page_pairs");
