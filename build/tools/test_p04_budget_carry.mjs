import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {p04DemandArtifact} from "./lib/p04_demand.mjs";
import {buildQueryVariant,loadProviderContract} from "./lib/provider_contracts.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");

test("P04 carries wall budget across attempts and resets only for changed demand inputs",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-budget-carry-"));
  try {
    fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
    for(const name of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])
      fs.copyFileSync(path.join(root,"build/config",name),path.join(temporary,"build/config",name));
    const duration=JSON.parse(fs.readFileSync(path.join(temporary,"build/config/duration_budgets.json"),"utf8"));
    duration.stages.P04.budgetMs=5;
    fs.writeFileSync(path.join(temporary,"build/config/duration_budgets.json"),JSON.stringify(duration));
    const demand={schemaVersion:"P04DemandV1",defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:0,maxPagesPerQuery:1,expectedAcceptsPerSlot:1,providerPriorWeight:10,seedCandidatesPerSlot:3,seedBasis:"W679 seed search fixture"};
    const demandPath=path.join(temporary,"build/config/p04_demand.json");
    fs.writeFileSync(demandPath,JSON.stringify(demand));
    const contract=loadProviderContract(root,"fixture-local");
    const queries=["first","second"].map(query=>buildQueryVariant({contract,query,requirementId:"one"}));
    let tick=0,calls=0;
    const provider={adapterFingerprint:hash("adapter"),corpusFingerprint:hash("corpus"),searchPage:async()=>{
      calls++;tick+=5;
      return {rawResponseHash:hash(`response-${calls}`),page:{cursor:null,nextCursor:null,rawResponseHash:hash(`response-${calls}`)},candidates:[]};
    }};
    const options={root:temporary,runId:`run-v1-${hash("budget-carry-run")}`,reuseIdentity:hash("budget-carry-reuse"),requirements:[{opportunityId:"one",mediaType:"image",contentClass:"modern-generic"}],queries,providers:{"fixture-local":provider},wallClock:()=>tick};
    const first=await runDiscoveryFrontier(options);
    assert.equal(calls,1);
    assert.equal(first.demand.gaps[0].reason,"wall-budget");
    assert.equal(first.demand.budgetSpentMs,5);
    assert.equal(first.demand.priorSpentMs,0);
    const began=performance.now();
    const second=await runDiscoveryFrontier(options);
    assert(performance.now()-began<5000,"a budget-exhausted replay finishes in under five seconds");
    assert.equal(calls,1,"same identity dispatches zero new queries");
    assert.equal(second.demand.requests,0);
    assert.equal(second.demand.priorSpentMs,5);
    assert.equal(second.demand.budgetSpentMs,5);
    assert.equal(second.demand.budgetIdentity,first.demand.budgetIdentity);
    assert.equal(second.demand.gaps[0].reason,"wall-budget");
    const artifact=p04DemandArtifact({episodeId:"episode",runId:options.runId,demand:second.demand});
    const schema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/P04DemandSetV1.schema.json"),"utf8"));
    assert.deepEqual(validateSchema(artifact,schema),[]);
    assert.equal(artifact.summary.priorSpentMs,5);
    assert.equal(artifact.summary.budgetIdentity,first.demand.budgetIdentity);
    fs.writeFileSync(demandPath,JSON.stringify({...demand,spareCandidates:1}));
    const changed=await runDiscoveryFrontier(options);
    assert.notEqual(changed.demand.budgetIdentity,first.demand.budgetIdentity);
    assert.equal(changed.demand.priorSpentMs,0);
    assert.equal(calls,2,"changed demand config opens a fresh budget for the next query");
  } finally {
    if(path.dirname(temporary)!==path.join(root,"build"))throw new Error("P04 test temporary path escaped the worktree");
    fs.rmSync(temporary,{recursive:true,force:true});
  }
});

test("P04 stops new provider requests mid-batch when the wall budget is spent",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-budget-stop-"));
  try {
    fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
    for(const name of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])
      fs.copyFileSync(path.join(root,"build/config",name),path.join(temporary,"build/config",name));
    const duration=JSON.parse(fs.readFileSync(path.join(temporary,"build/config/duration_budgets.json"),"utf8"));
    duration.stages.P04.budgetMs=12;
    fs.writeFileSync(path.join(temporary,"build/config/duration_budgets.json"),JSON.stringify(duration));
    fs.writeFileSync(path.join(temporary,"build/config/p04_demand.json"),JSON.stringify({schemaVersion:"P04DemandV1",defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:0,maxPagesPerQuery:1,expectedAcceptsPerSlot:1,providerPriorWeight:10,seedCandidatesPerSlot:3,seedBasis:"W679 seed search fixture"}));
    const contract=loadProviderContract(root,"fixture-local");
    const queries=["a","b","c","d","e","f","g","h"].map(query=>buildQueryVariant({contract,query,requirementId:"one"}));
    let tick=0,calls=0;
    const provider={adapterFingerprint:hash("adapter"),corpusFingerprint:hash("corpus"),searchPage:async()=>{
      calls++;tick+=5;
      return {rawResponseHash:hash(`stop-${calls}`),page:{cursor:null,nextCursor:null,rawResponseHash:hash(`stop-${calls}`)},candidates:[]};
    }};
    // EP001 2026-10-14: one stage batch kept dispatching yt-dlp searches 12+ minutes past the 30-minute budget.
    const result=await runDiscoveryFrontier({root:temporary,runId:`run-v1-${hash("budget-stop-run")}`,reuseIdentity:hash("budget-stop-reuse"),requirements:[{opportunityId:"one",mediaType:"image",contentClass:"modern-generic"}],queries,providers:{"fixture-local":provider},wallClock:()=>tick});
    assert(calls<queries.length,`budget stops dispatch inside the batch (calls=${calls})`);
    assert.equal(result.demand.gaps[0].reason,"wall-budget");
  } finally {
    if(path.dirname(temporary)!==path.join(root,"build"))throw new Error("P04 test temporary path escaped the worktree");
    fs.rmSync(temporary,{recursive:true,force:true});
  }
});
