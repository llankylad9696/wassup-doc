import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runDiscoveryFrontier as runFrontier} from "./lib/provider_frontier.mjs";
import {mergeOwnedCandidates} from "./p04_discovery.mjs";
import {demandSnapshot,assertDemandHandoffEdges} from "./lib/p04_demand.mjs";
import {buildQueryVariant,loadProviderContract} from "./lib/provider_contracts.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const runId=`run-v1-${hash("p04-edge-handoff")}`;
const requirements=["one","two","three"].map(opportunityId=>({opportunityId,mediaType:"image",contentClass:"modern-generic"}));
const config={defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:0};

test("P04 preserves every shared-page candidate edge across two frontier batches and cached rerun",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-handoff-edges-"));
  try {
  fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
  for(const file of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])
    fs.copyFileSync(path.join(root,"build/config",file),path.join(temporary,"build/config",file));
  const contract=loadProviderContract(root,"fixture-local"),contractHash=hash(JSON.stringify(contract));
  const queries=requirements.map(row=>buildQueryVariant({contract,query:"same shared image search",requirementId:row.opportunityId}));
  const adapterFingerprint=hash("edge-adapter"),corpusFingerprint=hash("edge-corpus");
  let calls=0;
  const provider={adapterFingerprint,corpusFingerprint,searchPage:async()=>{
    calls++;
    const candidates=["asset-a","asset-b","asset-c","asset-d"].map(candidateId=>{
      const requestHash=hash(candidateId);
      return {candidateV2:{schemaVersion:"2.0.0",candidateId,providerId:"fixture-local",providerItemId:candidateId,mediaType:"image",sourceUrl:`https://example.test/${candidateId}`,directUrl:`https://example.test/${candidateId}.jpg`,thumbnailUrl:null,rights:{status:"KNOWN",license:"cc0",statement:"fixture",evidenceUri:"https://example.test/rights"},technical:{mimeType:"image/jpeg",codec:null,bytes:null,width:100,height:100,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["shared"],matchedTerms:[],coverage:0,score:0,warning:true},contentHash:null,requestHash,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"UNKNOWN",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"ABSENT"},provenance:{contractHash,requestHash,rawRecordHash:requestHash,queryVariantId:queries[0].variantId,retrievedAt:"2026-10-03T00:00:00.000Z"},transferRecipe:{providerId:"fixture-local",providerItemId:candidateId,recordUri:`https://example.test/${candidateId}`,adapterHash:adapterFingerprint,contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}}}};
    });
    return {rawResponseHash:hash("same shared response"),page:{cursor:null,nextCursor:null,rawResponseHash:hash("same shared response")},candidates};
  }};
  const base={root:temporary,runId,reuseIdentity:hash("edge-reuse"),requirements,providers:{"fixture-local":provider},pagesPerQuery:1,demandMode:true};
  const first=await runFrontier({...base,queries:queries.slice(0,2)});
  const second=await runFrontier({...base,queries:queries.slice(2)});
  const callsAfterBatches=calls;
  const cached=await runFrontier({...base,queries,allowQuery:()=>false});
  assert(callsAfterBatches>=2,"both frontier batches searched the shared query text");
  assert.equal(calls,callsAfterBatches,"the cached rerun did not refetch");
  assert.equal(first.candidateLedger.length,8);
  assert.equal(second.candidateLedger.length,4);
  assert.equal(cached.candidateLedger.length,12);
  const merged=mergeOwnedCandidates(cached,requirements,{assets:[]});
  const snapshot=demandSnapshot(requirements,merged,{decisions:[]},config);
  assert.deepEqual(snapshot.map(row=>row.have),[4,4,4]);
  assert.equal(merged.candidateLedger.length,12);
  assert.deepEqual(assertDemandHandoffEdges({requirements,snapshot,frontier:merged,memory:{decisions:[]},config}).map(row=>row.have),[4,4,4]);
  const collapsed={...merged,candidateLedger:[...new Map(merged.candidateLedger.map(row=>[[row.requirementId,row.providerId,row.queryVariantId,row.pageKey].join("|"),row])).values()]};
  assert.throws(()=>assertDemandHandoffEdges({requirements,snapshot,frontier:collapsed,memory:{decisions:[]},config}),error=>error.code==="STALE_CHECKPOINT"&&error.requirementGaps.length===3);
  } finally {
    if(path.dirname(temporary)!==path.join(root,"build"))throw new Error("P04 test temporary path escaped the worktree");
    fs.rmSync(temporary,{recursive:true,force:true});
  }
});
