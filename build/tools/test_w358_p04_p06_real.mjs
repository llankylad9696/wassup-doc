#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import {isFixtureEpisode,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {qualifyProviderRoutes} from "./lib/p_media_adapters.mjs";
import {loadProviderContract,validateProviderContract} from "./lib/provider_contracts.mjs";

const root=process.cwd();
const fixtureEpisode=Array.from({length:1000},(_,index)=>`EP${String(index).padStart(3,"0")}`).find(isFixtureEpisode);
assert.ok(fixtureEpisode);
assert.equal(assertFixtureEpisode(fixtureEpisode,"validate fixture scope"),fixtureEpisode);

test("enabled non-fixture routes need docs, matching live probe, and evidenced free cost",()=>{
  const result=qualifyProviderRoutes({context:{root,episode:fixtureEpisode}});
  assert.deepEqual(result.eligibleProviderIds,["commons-agency","nasa","nasa-svs","openverse","unsplash","usgs-3dep","wikimedia"]);
  assert.equal(result.allProviderIds.length,24);
});

test("unknown incremental cost cannot qualify a provider contract",()=>{
  const contract=loadProviderContract(root,"fixture-local");
  contract.costPolicy={billingClass:"unknown",incrementalCostUsd:null,currency:"USD",evidenceRef:null};
  assert.equal(validateProviderContract(contract).ok,false);
});
