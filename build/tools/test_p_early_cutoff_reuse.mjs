import assert from "node:assert/strict";
import test from "node:test";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {pRecoveryMemoEligibility} from "./lib/p_recovery_resolver.mjs";

const episode=assertFixtureEpisode(`EP9${String((process.pid+1)%100).padStart(2,"0")}`);
test("B7 memo eligibility stops after P05 and requires a complete verified trace",()=>{
  assert.ok(episode);
  for(let index=0;index<=5;index+=1){const stageId=`P${String(index).padStart(2,"0")}`;assert.equal(pRecoveryMemoEligibility({stageId,identityComplete:true,footprintVerified:true}),true);}
  for(let index=6;index<=13;index+=1){const stageId=`P${String(index).padStart(2,"0")}`;assert.equal(pRecoveryMemoEligibility({stageId,identityComplete:true,footprintVerified:true}),false);}
  assert.equal(pRecoveryMemoEligibility({stageId:"P03",identityComplete:false,footprintVerified:true}),false);
  assert.equal(pRecoveryMemoEligibility({stageId:"P03",identityComplete:true,footprintVerified:false}),false);
});
