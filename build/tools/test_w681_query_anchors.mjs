import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const protectedContext = {mode:"structured",exactQuery:null,entities:["Hoover Dam"],places:["Hoover Dam","Lake Mead"],eras:[],exclusions:[]};
const planned = {
  opportunityId:"anchor-fixture", query:"desert reservoir low water", purpose:"Lake Mead shoreline water level",
  context:{entities:[{name:"Hoover Dam"}],places:[{label:"Hoover Dam"},{label:"Lake Mead"}],claims:[],actions:[]},
  inventoryQuery:{protectedContext}, verbatimLadderStep:true,
  visualPlan:{schemaVersion:"VisualPlanV1",visualRole:"establishing",era:{toYear:2026},queries:{literal:"desert reservoir low water",location:"Lake Mead",generic:"desert reservoir low water"}},
};
const pexels = loadProviderContract(ROOT,"pexels");
const nasaSvs = loadProviderContract(ROOT,"nasa-svs");
const planVariants = buildQueryVariants({requirement:{...planned,queryKind:"archival"},providerId:"nasa-svs",contract:nasaSvs,protectedContext});
// archival-query-named-anchor assertions
assert.ok(planVariants.some(row => /^Lake Mead desert reservoir low water$/u.test(row.query)),"plan query receives its best ranked place/entity anchor");
assert.ok(planVariants.every(row => row.query !== "desert reservoir low water"),"anchored archival requirements never send the bare plan phrase");
// Stock libraries keep the W496 generic B-roll phrase: the anchor rule is archival only.
const stockVariants = buildQueryVariants({requirement:{...planned,queryKind:"stock"},providerId:"pexels",contract:pexels,protectedContext});
assert.ok(stockVariants.some(row => row.query === "desert reservoir low water"),"stock keeps the plan's generic phrase without an anchor");

const archive = loadProviderContract(ROOT,"internet-archive");
const profileRequirement = {...planned,verbatimLadderStep:false,visualPlan:{...planned.visualPlan,queries:{...planned.visualPlan.queries,literal:"planning horizon archive"}}};
const profileVariants = buildQueryVariants({requirement:profileRequirement,providerId:"internet-archive",contract:archive,protectedContext});
assert.ok(profileVariants.every(row => !row.query.includes("planning horizon")),"two-word profile shapes do not use plan-literal prefixes");
assert.ok(profileVariants.every(row => ["Hoover Dam","Lake Mead"].some(anchor => row.query.toLocaleLowerCase().startsWith(anchor.toLocaleLowerCase()))),"profile query variants carry an entity/place anchor");

const noAnchor = {opportunityId:"no-anchor",query:"desert reservoir low water",purpose:"water level",context:{entities:[],places:[],claims:[],actions:[]},inventoryQuery:{protectedContext:{mode:"structured",exactQuery:null,entities:[],places:[],eras:[],exclusions:[]}},verbatimLadderStep:true,visualPlan:{schemaVersion:"VisualPlanV1",visualRole:"establishing",queries:{generic:"desert reservoir low water",location:"water level"}}};
const exactVariants = buildQueryVariants({requirement:{...noAnchor,queryKind:"stock"},providerId:"pexels",contract:pexels,protectedContext:noAnchor.inventoryQuery.protectedContext});
assert.ok(exactVariants.some(row => row.query === "desert reservoir low water"),"requirements without place/entity anchors keep the plan query exact");

const contract = loadProviderContract(ROOT,"fixture-local"), query = buildQueryVariant({contract,query:"fixture media",queryKind:"text",requirementId:"requirement-1"});
const contractHash = hash(JSON.stringify(contract)), adapterFingerprint = hash("W681 fixture adapter"), corpusFingerprint = hash("W681 fixture corpus");
function candidate(id) {
  const h = hash(id);
  return {candidateV2:{schemaVersion:"2.0.0",candidateId:id,providerId:"fixture-local",providerItemId:id,mediaType:"image",sourceUrl:`https://example.test/${id}`,directUrl:`https://example.test/${id}.jpg`,thumbnailUrl:null,
    rights:{status:"UNKNOWN",license:null,statement:null,evidenceUri:null},technical:{mimeType:"image/jpeg",codec:null,bytes:null,width:null,height:null,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["fixture"],matchedTerms:[],coverage:0,score:0,warning:true},contentHash:null,requestHash:h,
    fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"UNKNOWN",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"UNKNOWN",width:"UNKNOWN",height:"UNKNOWN",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"ABSENT"},
    provenance:{contractHash,requestHash:h,rawRecordHash:h,queryVariantId:query.variantId,retrievedAt:"2026-10-03T00:00:00.000Z"},transferRecipe:{providerId:"fixture-local",providerItemId:id,recordUri:`https://example.test/${id}`,adapterHash:adapterFingerprint,contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}}}};
}
const storeRoot=makeTestTempDir("w681-query-anchor-frontier-");
fs.mkdirSync(path.join(storeRoot,"build/config"),{recursive:true});
for(const name of ["maintenance_policy.json","provider_registry.json"])fs.copyFileSync(path.join(ROOT,"build/config",name),path.join(storeRoot,"build/config",name));
try {
  const result=await runDiscoveryFrontier({root:storeRoot,runId:`run-v1-${"a".repeat(64)}`,checkpointStore:openCheckpointStore({root:storeRoot,runId:`run-v1-${"a".repeat(64)}`,stageId:"P04"}),reuseIdentity:hash("W681 frontier reuse"),requirements:[{requirementId:"requirement-1",purpose:"fixture"}],queries:[query],providers:{"fixture-local":{adapterFingerprint,corpusFingerprint,searchPage:async()=>({rawResponseHash:hash("fixture-page"),page:{cursor:null,nextCursor:null,rawResponseHash:hash("fixture-page")},candidates:[candidate("candidate-1")]})}}});
  const row=result.queryLedger[0];
  assert.equal(row.query,"fixture media");
  assert.equal(row.queryKind,"text");
  const replay=await runDiscoveryFrontier({root:storeRoot,runId:`run-v1-${"a".repeat(64)}`,reuseIdentity:hash("W681 frontier reuse"),requirements:[{requirementId:"requirement-1",purpose:"fixture"}],queries:[query],providers:{"fixture-local":{adapterFingerprint,corpusFingerprint,searchPage:async()=>{throw new Error("completed page should replay");}}}});
  assert.equal(replay.queryLedger[0].query,"fixture media");
  assert.equal(replay.queryLedger[0].queryKind,"text");
} finally { removeTempDirSafe(storeRoot); }
console.log("test_w681_query_anchors: PASS");
