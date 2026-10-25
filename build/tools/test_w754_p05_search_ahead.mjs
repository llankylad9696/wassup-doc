import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {buildP05PrefilterUnit,createP05SearchAhead,createP05StopTracker,validateP05StopConfig} from "./p05_checks.mjs";
import {orderOpenBeats,orderP05StarvedRequirements,orderP05WavePairs,p05StarvationRank} from "./lib/p05_replenish.mjs";
import {runP05CandidatePrefiltered,validateP05PrefilterConfig} from "./lib/p05_candidate_prefilter.mjs";
import {closedBeforeContent} from "./lib/p05_pair.mjs";
import {loadP05DemandConfig} from "./lib/p05_demand.mjs";

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const config=loadP05DemandConfig(process.cwd()).prefilter;
validateP05PrefilterConfig(config);
const stopConfig=loadP05DemandConfig(process.cwd()).stop;
validateP05StopConfig(stopConfig);

// Replenishment starts after the wave has begun and overlaps it instead of adding its latency to the wave.
{
  const started=performance.now();
  const ahead=createP05SearchAhead({enabled:true,maxInFlight:1,canStart:()=>true,prepareNext:()=>delay(200)});
  await ahead.runWave([{requirement:{opportunityId:"current"}}],()=>delay(300));
  await ahead.waitForNextSearch();
  assert.ok(performance.now()-started<450,"200 ms replenish must overlap the 300 ms wave");
}

// Search-ahead only appends work for other beats; selection and dispatch happen once, after it settles.
{
  const current={id:"pair-current",requirement:{opportunityId:"beat-current"},dispatched:false};
  const queue=[current],dispatches=new Map();let prepareCalls=0;
  const ahead=createP05SearchAhead({enabled:true,maxInFlight:1,canStart:()=>true,prepareNext:async({excludeRequirementIds})=>{
    assert.ok(excludeRequirementIds.has(prepareCalls++===0?"beat-current":"beat-next"));
    if(!queue.some(pair=>pair.id==="pair-next"))queue.push({id:"pair-next",requirement:{opportunityId:"beat-next"},dispatched:false});
  }});
  const dispatch=async wave=>{for(const pair of wave){assert.equal(pair.dispatched,false);pair.dispatched=true;dispatches.set(pair.id,(dispatches.get(pair.id)||0)+1);}};
  await ahead.runWave([current],dispatch);
  await ahead.waitForNextSearch();
  await ahead.runWave(queue.filter(pair=>!pair.dispatched),dispatch);
  await ahead.waitForNextSearch();
  assert.deepEqual([...dispatches.entries()].sort(),[["pair-current",1],["pair-next",1]]);
}

// A search-ahead error is retained during the active wave and surfaced at the next iteration boundary.
{
  const failure=new Error("injected replenish failure");
  const ahead=createP05SearchAhead({enabled:true,maxInFlight:1,canStart:()=>true,prepareNext:async()=>{throw failure;}});
  await ahead.runWave([],()=>delay(10));
  await assert.rejects(ahead.waitForNextSearch(),error=>error===failure);
  const falseyFailure=createP05SearchAhead({enabled:true,maxInFlight:1,canStart:()=>true,prepareNext:async()=>{throw null;}});
  await falseyFailure.runWave([],()=>delay(1));
  await assert.rejects(falseyFailure.waitForNextSearch(),error=>error===null);
}

// The first stop window compares against the reused met count and fires after three low-growth replenish rounds.
{
  let now=0;
  const tracker=createP05StopTracker({config:stopConfig,initialMet:230,startedAt:now,now:()=>now});
  assert.equal(tracker.record(230),null);
  assert.equal(tracker.record(231),null);
  const stop=tracker.record(231);
  assert.deepEqual({reason:stop.reason,met:stop.met,startMet:stop.startMet,newMet:stop.newMet,rounds:stop.rounds},
    {reason:"plateau",met:231,startMet:230,newMet:1,rounds:3});
}

// The elapsed-time cap fires independently of replenish growth.
{
  let now=0;
  const tracker=createP05StopTracker({config:{...stopConfig,maxMinutes:1},initialMet:7,startedAt:now,now:()=>now});
  now=60_000;
  const stop=tracker.checkTime();
  assert.equal(stop.reason,"time");
  assert.equal(stop.met,7);
  assert.equal(stop.elapsedMs,60_000);
}

// A full reuse-ledger rerun starts from its reused met count and reaches plateau on the first window.
{
  const reusedMet=230,tracker=createP05StopTracker({config:stopConfig,initialMet:reusedMet,startedAt:0,now:()=>1});
  let stop=null;
  for(const met of [230,230,231])stop=tracker.record(met);
  assert.equal(stop.reason,"plateau");
  assert.equal(stop.rounds,stopConfig.windowRounds);
  assert.equal(stop.startMet,reusedMet);
}

// Media beats with no completed candidate check sort before reject-only beats; designed data beats are outside the count.
{
  const requirements=[
    {opportunityId:"data",kind:"data"},
    {opportunityId:"accepted"},
    {opportunityId:"rejected"},
    {opportunityId:"never"}
  ];
  const checked=(decision)=>({unit:{status:"COMPLETE",reviewed:{check:{decision}}}});
  const finished=new Map([["accepted",[checked("ELIGIBLE_FOR_EDITORIAL_REVIEW")]], ["rejected",[checked("REJECT")]], ["data",[checked("REJECT")]]]);
  assert.equal(p05StarvationRank(requirements[0],finished),null);
  assert.deepEqual(orderP05StarvedRequirements(requirements,finished).map(row=>row.opportunityId),["never","rejected","accepted","data"]);
  const order=orderOpenBeats({states:requirements.map(row=>({requirementId:row.opportunityId,accepted:0})),requirementsById:new Map(requirements.map(row=>[row.opportunityId,row])),finished});
  assert.deepEqual(order,["never","rejected","accepted","data"]);
  const wave=[{requirement:{...requirements[1],claimLevel:"literal"}},{requirement:{...requirements[2],claimLevel:"abstract"}}];
  const selectionRequirements=[requirements[1],requirements[2]];
  assert.deepEqual(orderP05WavePairs(wave,selectionRequirements,finished).map(pair=>pair.requirement.opportunityId),["rejected","accepted"]);
  const crossClaimWave=[{requirement:{...requirements[2],claimLevel:"literal"}},{requirement:{...requirements[3],claimLevel:"abstract"}}];
  assert.deepEqual(orderP05WavePairs(crossClaimWave,crossClaimWave.map(pair=>pair.requirement),finished).map(pair=>pair.requirement.opportunityId),["never","rejected"]);
  const sameRankWave=[{requirement:{opportunityId:"abstract-never",claimLevel:"abstract"}},{requirement:{opportunityId:"literal-never",claimLevel:"literal"}}];
  assert.deepEqual(orderP05WavePairs(sameRankWave,sameRankWave.map(pair=>pair.requirement),new Map()).map(pair=>pair.requirement.opportunityId),["literal-never","abstract-never"]);
}

// Known page chrome and sub-threshold assets are rejected before the candidate callback can reach transfer or a judge.
{
  const candidates=[
    {candidateId:"seal",providerId:"web-discovery",directUrl:"https://www.usbr.gov/img/seal-white.png"},
    {candidateId:"logo",providerId:"web-discovery",directUrl:"https://example.gov/img/logo.svg"},
    {candidateId:"promo",providerId:"web-discovery",directUrl:"https://www.nps.gov/app-promo-background-large.png"},
    {candidateId:"small",providerId:"web-discovery",directUrl:"https://example.gov/img/asset.jpg",technical:{width:200,height:180}},
    {candidateId:"small-probe",providerId:"web-discovery",directUrl:"https://example.gov/img/probed.jpg",resolutionWidth:200,resolutionHeight:180},
    {candidateId:"decorative",providerId:"web-discovery",directUrl:"https://example.gov/img/header.jpg",pageMetadata:{elements:[{tagName:"nav",cssBackground:true,decorative:true}]}}
  ];
  let judgeCalls=0;
  for(const candidate of candidates){
    const unit=await runP05CandidatePrefiltered({candidate,config,
      onReject:rejection=>buildP05PrefilterUnit({capabilitySnapshot:{}},{candidate,requirement:{opportunityId:`${candidate.candidateId}-beat`}},rejection),
      onCandidate:async()=>{judgeCalls++;return {status:"COMPLETE"};}
    });
    assert.equal(unit.status,"COMPLETE");
    assert.equal(unit.cause.code,"PREFILTER_PAGE_CHROME");
    assert.equal(unit.reviewed.check.decision,"REJECT");
    assert.equal(closedBeforeContent(unit),true,"deterministic prefilter rejection needs no transferred-content pair hash");
  }
  assert.equal(judgeCalls,0);
  const accepted=await runP05CandidatePrefiltered({candidate:{candidateId:"useful",providerId:"web-discovery",directUrl:"https://example.gov/images/dam.jpg",technical:{width:800,height:600}},config,
    onReject:()=>{throw new Error("large relevant image should pass the page-chrome prefilter");},
    onCandidate:async()=>{judgeCalls++;return {status:"COMPLETE"};}
  });
  assert.equal(accepted.status,"COMPLETE");
  assert.equal(judgeCalls,1);
  const articleImage=await runP05CandidatePrefiltered({candidate:{candidateId:"article-image",providerId:"web-discovery",directUrl:"https://example.gov/images/dam.jpg",sourceUrl:"https://example.gov/share/dam-history",recordUrl:"https://example.gov/share/dam-history",width:800,height:600},config,
    onReject:()=>{throw new Error("page metadata must not make a relevant asset URL look like chrome");},
    onCandidate:async()=>({status:"COMPLETE"})
  });
  assert.equal(articleImage.status,"COMPLETE");
}

console.log("test_w754_p05_search_ahead: PASS (wave overlap, unique dispatch, deferred error, starvation order, page-chrome prefilter, plateau, time cap, reuse window)");
