#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isFixtureEpisode,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {qualifyProviderRoutes} from "./lib/p_media_adapters.mjs";
import {loadProviderContract,validateProviderContract} from "./lib/provider_contracts.mjs";
import {createW705dAdoptedProviderChannelFixture} from "./fixtures/w705d/adopted_provider_channel.mjs";

const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const fixtureEpisode=Array.from({length:1000},(_,index)=>`EP${String(index).padStart(3,"0")}`).find(isFixtureEpisode);
assert.ok(fixtureEpisode);
assert.equal(assertFixtureEpisode(fixtureEpisode,"validate fixture scope"),fixtureEpisode);
const expectedEligible=["commons-agency","nasa","nasa-svs","openverse","unsplash","usgs-3dep","wikimedia"];
const unavailableContracts=["agent-space","ai33","alibaba","claude-local","deepseek","gemini","gpt-image-2-codex"];
// Derived, not a literal: every enabled non-fixture provider with a contract (the literal 24 went stale when web-discovery was added).
function enabledRealCensus(fixture){
  const registry=JSON.parse(fs.readFileSync(path.join(fixture.channelRoot,"build/config/provider_registry.json"),"utf8")),rows=Array.isArray(registry.providers)?registry.providers:Object.entries(registry.providers||{}).map(([id,row])=>({id,...row}));
  const enabledReal=new Set(rows.filter(row=>row.enabled===true&&row.tier!=="fixture").map(row=>row.id||row.providerId));
  return fixture.snapshot.rows.filter(row=>row.contractHash!==null&&enabledReal.has(row.providerId)).map(row=>row.providerId).sort();
}

test("adopted qualification controls provider routes through an independent channel fixture",async t=>{
  const fixture=createW705dAdoptedProviderChannelFixture();
  t.after(fixture.cleanup);
  const unavailableRows=fixture.snapshot.rows.filter(row=>row.contractHash===null);
  assert.deepEqual(unavailableRows.map(row=>row.providerId).sort(),unavailableContracts);
  for(const row of unavailableRows)assert.deepEqual(row,{providerId:row.providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"});
  const previousNow=Date.now;
  try{
    Date.now=()=>fixture.testClock;
    const result=qualifyProviderRoutes({context:{root:fixture.channelRoot,episode:fixture.target.episodeId}});
    const expectedCensus=enabledRealCensus(fixture);
    assert.ok(expectedCensus.length>=24,"the census fixture covers the real provider set");
    assert.deepEqual([...result.allProviderIds].sort(),expectedCensus,"enabled real-provider census remains complete");
    assert.deepEqual(result.eligibleProviderIds,expectedEligible,"anchored adopted evidence qualifies the seven committed free documented routes");
    assert.equal(result.qualificationError,undefined);
  }finally{Date.now=previousNow;}
  await t.test("missing anchored lineage refuses qualification without changing provider census",()=>{
    const ledger=path.join(fixture.channelRoot,`research/channel/provider-qualification/${fixture.target.episodeId}/lineage.jsonl`);
    fs.rmSync(ledger,{force:true});
    const temporary=path.join(fixture.containerRoot,"process-temp");
    const removed=spawnSync("git",["update-ref","-d",`refs/wassup-doc/provider-qualification/${fixture.target.slug}/${fixture.target.episodeId}`],{cwd:fixture.channelRoot,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,TEMP:temporary,TMP:temporary,TMPDIR:temporary}});
    assert.ok(!removed.error&&removed.status===0,`git update-ref failed: ${removed.error?.message||removed.stderr||removed.status}`);
    const originalNow=Date.now;
    try{
      Date.now=()=>fixture.testClock;
      const result=qualifyProviderRoutes({context:{root:fixture.channelRoot,episode:fixture.target.episodeId}});
      assert.deepEqual([...result.allProviderIds].sort(),enabledRealCensus(fixture));
      assert.deepEqual(result.eligibleProviderIds,[]);
      assert.match(result.qualificationError,/qualification-lineage|lineage/i);
    }finally{Date.now=originalNow;}
  });
});

test("unknown incremental cost cannot qualify a provider contract",()=>{
  const contract=loadProviderContract(repoRoot,"fixture-local");
  contract.costPolicy={billingClass:"unknown",incrementalCostUsd:null,currency:"USD",evidenceRef:null};
  assert.equal(validateProviderContract(contract).ok,false);
});
