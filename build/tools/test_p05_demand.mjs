import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {loadP05DemandConfig,requirementNeed,acceptedState,orderP05Options,p05MetadataBand,selectP05Wave,p05Handoff,createP05Limiter,createP05WallBudget} from "./lib/p05_demand.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {validate} from "./lib/schema_check.mjs";
import {p05DispatchAllowed} from "./p05_checks.mjs";
import {stagePauseError} from "./lib/autopilot_drain.mjs";
import {classifyPFailure} from "./lib/p_stage_runtime.mjs";
import {measuredAcceptRate,orderOpenBeats,anchorOverlap} from "./lib/p05_replenish.mjs";

const config=loadP05DemandConfig(process.cwd());
assert.equal(config.modelRouteConcurrency["p05-claude-judge"],10,"ten concurrent judge batches (W602: Gemini first pass across per-project keys, Haiku confirms)");
const row=(id,mediaType="image")=>({opportunityId:id,shotSlots:1,mediaType});
{
  const stats=new Map([["provider\0visual",{reviewed:4,accepted:2}]]);
  assert.equal(measuredAcceptRate(stats,"provider","visual",{prior:0.15,weight:4}),(2+0.15*4)/(4+4));
  const requirements=new Map([["floor",{opportunityId:"floor",requiredness:"optional"}],["required",{opportunityId:"required",requiredness:"required"}],["essential",{opportunityId:"essential",requiredness:"essential"}],["optional",{opportunityId:"optional",requiredness:"optional"}]]);
  const states=[{requirementId:"optional",accepted:0},{requirementId:"essential",accepted:0},{requirementId:"floor",accepted:0,requiredKind:"footage",counts:{footage:0},slots:1},{requirementId:"required",accepted:0}],mix={slotKinds:new Map([["floor",["still"]]]),shortfalls:{minimumMovingFootageShare:1}};
  assert.deepEqual(orderOpenBeats({states,requirementsById:requirements,mix,attemptedCount:new Map([["essential",2]])}),["floor","required","essential","optional"]);
  assert.equal(anchorOverlap({context:{entities:[{name:"Ａssembly"}]}},{context:{places:[{label:"assembly"}]}}),true,"anchors normalize NFKC, case, and surrounding whitespace");
}
const pair=(id,requirement,mediaType="image",license="CC-BY",score=50)=>({candidate:{candidateId:id,mediaType,rights:{license},relevance:{score},sourceUrl:`https://images.pexels.com/${id}`},requirement,dispatched:false});
const accepted=entry=>({pair:entry,unit:{status:"COMPLETE",reviewed:{check:{decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checkedPair:{sourceContentSha256:entry.candidate.candidateId}}}}});
assert.equal(requirementNeed(row("one"),{decisions:[]},config).needed,1+config.spareAccepted);
assert.equal(requirementNeed(row("one"),{decisions:[]},config).acceptRate,config.defaultAcceptRate);
const history={decisions:[{providerId:"p",contentClass:"image",episodeId:"E",itemId:"a",verdict:"ACCEPT"},{providerId:"p",contentClass:"image",episodeId:"E",itemId:"b",verdict:"REJECT"},{providerId:"p",contentClass:"image",episodeId:"E",itemId:"c",verdict:"REJECT"}]};
assert.equal(requirementNeed(row("one"),history,config).acceptRate,1/3);
const need=requirementNeed(row("one","video"),{decisions:[]},config);
assert.equal(need.footageNeeded,1);
assert.equal(acceptedState(need,[accepted(pair("a",row("one"))),accepted(pair("b",row("one")))]).met,false);
assert.equal(acceptedState(need,[accepted(pair("a",row("one"),"video")),accepted(pair("b",row("one")))]).met,true);
assert.equal(acceptedState(need,[accepted(pair("a",row("one"),"video")),accepted(pair("a",row("one"),"video"))]).accepted,1);
const requirement=row("wave"),open=pair("open",requirement,"video","CC-BY",30),higher=pair("high",requirement,"video","CC-BY",80),fallback=pair("fallback",requirement,"video","fair-use-transformative-excerpt",100);
const sorted=orderP05Options([fallback,open,higher],{targets:{minimumMovingFootageShare:0.5},metadataBands:config.metadataBands});
assert.deepEqual(sorted.map(item=>item.candidate.candidateId),["high","open","fallback"]);
const queues=new Map([["wave",sorted]]),finished=new Map();
const first=selectP05Wave({requirements:[requirement],queues,finished,config,allowFallback:false});
// W620 breadth first: a requirement with nothing judged yet takes only its strongest option per wave.
assert.deepEqual(first.map(item=>item.candidate.candidateId),["high"]);
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config,allowFallback:false}).map(item=>item.candidate.candidateId),["open"]);
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config,allowFallback:false}),[]);
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config,allowFallback:true}).map(item=>item.candidate.candidateId),["fallback"]);
finished.set("wave",[accepted(higher),accepted(open)]);
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config,allowFallback:true}),[]);
// W610: metadata matches first. A strong catalogue match (no P04 warning, coverage >= strongCoverage) outranks a higher-scored
// weak-metadata video; a wave judges one band per requirement, so weaker bands are judged only while the beat is still unmet.
{const req=row("bands"),meta=(id,coverage,warning,mediaType="image",score=50)=>({...pair(id,req,mediaType,"CC-BY",score),candidate:{...pair(id,req,mediaType,"CC-BY",score).candidate,relevance:{score,coverage,warning}}});
  assert.equal(config.metadataBands.strongCoverage,0.67,"strong-band threshold lives in config");
  const strong=meta("strong",1,false),medium=meta("medium",0.5,false,"video",90),weak=meta("weak",0.33,true,"video",99),unknown=meta("unknown",null,null);
  assert.deepEqual([strong,medium,weak,unknown].map(entry=>p05MetadataBand(entry.candidate,config.metadataBands)),["strong","medium","weak","medium"]);
  assert.throws(()=>p05MetadataBand(strong.candidate,undefined),/metadataBands/,"no silent default band threshold");
  const ordered=orderP05Options([weak,unknown,medium,strong],{targets:{minimumMovingFootageShare:0.5},metadataBands:config.metadataBands});
  assert.deepEqual(ordered.map(item=>item.candidate.candidateId),["strong","medium","unknown","weak"],"band before media type and score");
  assert.deepEqual(ordered.map(item=>item.metadataBand),["strong","medium","medium","weak"],"each option records its band");
  const bandQueues=new Map([["bands",ordered]]),bandFinished=new Map();
  assert.deepEqual(selectP05Wave({requirements:[req],queues:bandQueues,finished:bandFinished,config,allowFallback:false}).map(item=>item.candidate.candidateId),["strong"],"first wave judges only the strong band");
  bandFinished.set("bands",[{pair:strong,unit:{status:"COMPLETE",reviewed:{check:{decision:"REJECT"}}}}]); // the wave finishes before the next is chosen
  assert.deepEqual(selectP05Wave({requirements:[req],queues:bandQueues,finished:bandFinished,config,allowFallback:false}).map(item=>item.candidate.candidateId),["medium","unknown"],"medium fills the gap while the beat is unmet");
  bandFinished.set("bands",[accepted(strong),accepted(medium)]);
  assert.deepEqual(selectP05Wave({requirements:[req],queues:bandQueues,finished:bandFinished,config,allowFallback:false}),[],"weak options are never judged once the beat is met");}
// W620: with a budget for only a few pairs, every unjudged requirement gets its strongest option before any gets a second, and an
// abstract shot (W619 claim level, data/map-fillable) is scheduled after literal ones.
{const reqs=["r1","r2","r3"].map(id=>row(id)),abstract={...row("r0"),claimLevel:"abstract"},q=new Map([...reqs,abstract].map(r=>[r.opportunityId,[pair(r.opportunityId+"-a",r,"video","CC-BY",90),pair(r.opportunityId+"-b",r,"video","CC-BY",80)]]));
  const wave=selectP05Wave({requirements:[abstract,...reqs],queues:q,finished:new Map(),config,allowFallback:false}).map(item=>item.candidate.candidateId);
  assert.deepEqual(wave,["r1-a","r2-a","r3-a","r0-a"],"one strongest option per unjudged requirement, abstract last");}
const handoff=p05Handoff([requirement],queues,finished,config,"budget");
assert.equal(handoff.met,1);assert.equal(handoff.gaps.length,0);
const extra=pair("extra",requirement);queues.get("wave").push(extra);
assert.deepEqual(p05Handoff([requirement],queues,finished,config,"budget").notNeeded,[{requirementId:"wave",candidateId:"extra",status:"not-needed",reason:"requirement-met"}]);
const gap=p05Handoff([row("gap")],new Map([["gap",[pair("pending",row("gap"))]]]),new Map(),config,"budget");
assert.equal(gap.gaps[0].code,"P05_REQUIREMENT_GAP");assert.equal(gap.gaps[0].reason,"budget");assert.equal(gap.notNeeded[0].reason,"budget");
const schema=name=>JSON.parse(fs.readFileSync(new URL(`../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const option={optionId:`motion-v1-${"a".repeat(32)}`,providerId:"fixture",queryVariantId:"query",pageKey:`page-v1-${"b".repeat(64)}`,candidateId:"pending",treatmentId:"still-motion",dataSourceHash:null,audioOption:{kind:"none",candidateId:null,sourceHash:null},generationEligibility:{eligible:false,reason:"EVIDENCE_REQUIRED"},capabilitySnapshotHash:"c".repeat(64),status:"not-needed",reason:"budget"};
assert.deepEqual(validate({runId:`run-v1-${"d".repeat(64)}`,requirementId:"gap",options:[option]},schema("MotionOptionLedgerV1")),[]);
assert.deepEqual(validate({schemaVersion:"PipelineArtifactSetV1",episodeId:"EP937",runId:`run-v1-${"d".repeat(64)}`,kind:"motionOptions",items:[{runId:`run-v1-${"d".repeat(64)}`,requirementId:"gap",options:[option]}]},schema("PipelineArtifactSetV1")),[]);
const demandArtifact={schemaVersion:"P05DemandSetV1",episodeId:"EP937",runId:`run-v1-${"d".repeat(64)}`,summary:{met:0,unmet:1,notNeeded:1,checked:0,reused:0,reason:"budget"},requirements:gap.states,gaps:gap.gaps,notNeeded:[{optionId:option.optionId,...gap.notNeeded[0]}]};
assert.deepEqual(validate(demandArtifact,schema("P05DemandSetV1")),[]);
const temp=makeTestTempDir("p05-demand-config");try{fs.mkdirSync(path.join(temp,"build/config"),{recursive:true});fs.writeFileSync(path.join(temp,"build/config/p05_demand.json"),JSON.stringify({...config,downloadHostConcurrency:{default:1,"wikimedia-media":1},modelRouteConcurrency:{"p05-relevance":1,"media-triage-visual":1,"p05-claude-judge":1,"p05-requirement-groups":1}}));const loaded=loadP05DemandConfig(temp),limit=createP05Limiter(loaded);let active=0,peak=0;await Promise.all(["a","b","c"].map(id=>limit(pair(id,requirement).candidate,async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,5));active--;})));assert.equal(peak,1);}finally{removeTempDirSafe(temp);}
const pauseRoot=makeTestTempDir("p05-pause-");try{
  let completed=0,started=0;const budget={expired:()=>false};
  assert.equal(p05DispatchAllowed(pauseRoot,budget),true);
  const inFlight=new Promise(resolve=>setTimeout(()=>{completed++;resolve();},10));started++;
  const file=path.join(pauseRoot,"build/runtime/autopilot_pause_request.json");fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify({schemaVersion:1,requestId:"p05-pause",requestedAt:new Date().toISOString(),reason:"switch account",requesterPid:process.pid}));
  assert.equal(p05DispatchAllowed(pauseRoot,budget),false,"pause stops a new group or pair");
  if(p05DispatchAllowed(pauseRoot,budget))started++;
  await inFlight;assert.equal(completed,1,"the in-flight unit completes before the pause boundary");assert.equal(started,1);
  const error=stagePauseError(pauseRoot),outcome=classifyPFailure({error});
  assert.equal(outcome.status,"DEFERRED","the stage has no completion receipt or P06 handoff");
  assert.equal(outcome.error.action,"DEFER");assert.match(outcome.error.message,/^STAGE_PAUSED:/);
  const pauseRunId=`run-v1-${"a".repeat(64)}`;
  const pauseHashes={fixture:`sha256:${"b".repeat(64)}`};
  let clock=10;const firstBudget=createP05WallBudget({root:pauseRoot,runId:pauseRunId,inputHashes:pauseHashes,budgetMs:100,clock:()=>clock});
  clock=15;assert.equal(firstBudget.close(),5);
  clock=1000;const resumedBudget=createP05WallBudget({root:pauseRoot,runId:pauseRunId,inputHashes:pauseHashes,budgetMs:100,clock:()=>clock});
  assert.equal(resumedBudget.priorSpentMs,5,"time between processes is excluded from the wall budget");resumedBudget.close();
  fs.rmSync(file);assert.equal(p05DispatchAllowed(pauseRoot,budget),true,"restart can dispatch remaining units");
}finally{removeTempDirSafe(pauseRoot);}
const invalid=makeTestTempDir("p05-demand-cap-");try{fs.mkdirSync(path.join(invalid,"build/config"),{recursive:true});fs.writeFileSync(path.join(invalid,"build/config/p05_demand.json"),JSON.stringify({...config,modelRouteConcurrency:{...config.modelRouteConcurrency,"p05-claude-judge":13}}));assert.throws(()=>loadP05DemandConfig(invalid),/malformed/,"the direct judge cap cannot exceed twelve");}finally{removeTempDirSafe(invalid);}
const hostConfig={...config,downloadHostConcurrency:{default:1},modelRouteConcurrency:{"p05-relevance":2,"media-triage-visual":2}},hostLimit=createP05Limiter(hostConfig);
let hostActive=0,hostPeak=0;await Promise.all(["a","b"].map(id=>hostLimit(pair(id,requirement).candidate,async()=>{hostActive++;hostPeak=Math.max(hostPeak,hostActive);await new Promise(resolve=>setTimeout(resolve,5));hostActive--;})));assert.equal(hostPeak,1,"download host cap is read from config");
const routeLimit=createP05Limiter({...hostConfig,downloadHostConcurrency:{default:2},modelRouteConcurrency:{"p05-relevance":1,"media-triage-visual":2}});
let routeActive=0,routePeak=0;await Promise.all(["a","b"].map(id=>routeLimit(pair(id,requirement).candidate,async()=>{routeActive++;routePeak=Math.max(routePeak,routeActive);await new Promise(resolve=>setTimeout(resolve,5));routeActive--;})));assert.equal(routePeak,1,"model route cap is read from config");
// EP001 P05 2026-10-23: Internet Archive took 831 of 1,092 judgements at 1.3% while better providers waited. Measured yield
// (with the replenish prior for untested providers) ranks ahead of the metadata band; without yieldOf the order is unchanged.
{const req=row("yield"),stats=new Map([["internet-archive\0historical",{reviewed:60,accepted:1}],["commons-agency\0historical",{reviewed:40,accepted:6}]]);
  const from=(id,providerId,coverage)=>{const base=pair(id,req);return {...base,candidate:{...base.candidate,providerId,relevance:{score:50,coverage,warning:false}}};};
  const ia=from("ia-strong","internet-archive",1),commons=from("commons-medium","commons-agency",0.5),fresh=from("dpla-medium","dpla",0.5);
  const yieldOf=candidate=>measuredAcceptRate(stats,candidate.providerId,"historical",{prior:config.replenish.priorAcceptRate,weight:config.replenish.priorWeight});
  assert.deepEqual(config.yieldTiers.floors,[0.08,0.03],"yield tiers live in config");
  const ranked=orderP05Options([ia,commons,fresh],{metadataBands:config.metadataBands,yieldOf,yieldTiers:config.yieldTiers.floors});
  assert.deepEqual(ranked.map(item=>item.candidate.candidateId),["commons-medium","dpla-medium","ia-strong"],"a proven low-yield provider ranks behind measured and untested ones");
  assert.deepEqual(orderP05Options([ia,commons,fresh],{metadataBands:config.metadataBands}).map(item=>item.candidate.candidateId)[0],"ia-strong","no yield evidence: band order");}
// W738: a run that returns null or throws synchronously rejects its own task; the limiter keeps serving the others.
{const limit=createP05Limiter(hostConfig,{mode:"relevance"});
 assert.equal(await limit({candidateId:"null-run",directUrl:"https://x.test/a"},()=>null),null,"a null run settles its task instead of crashing drain");
 await assert.rejects(limit({candidateId:"sync-throw",directUrl:"https://x.test/b"},()=>{throw new Error("sync");}),/sync/);
 assert.equal(await limit({candidateId:"ok",directUrl:"https://x.test/c"},async()=>"done"),"done","later tasks still run");}
console.log("P05 demand tests passed");
