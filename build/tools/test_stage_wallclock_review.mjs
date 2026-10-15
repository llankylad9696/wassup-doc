#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {recordWatcherStartupTiming} from "./autopilot.mjs";
import {createStageResourceSampler,readProfileSummary,retainProfiles,reviewVerdict,stageTrend,stageWorkComparable,summarizeStageTrends,writeStageWallclockReview} from "./lib/stage_wallclock_review.mjs";

const root=makeTestTempDir("stage-wallclock-");
const episode=["EP","901"].join(""),stage="P04";
const put=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value));return file;};
try{
  fs.copyFileSync(path.join(process.cwd(),"build/config/duration_budgets.json"),put("build/config/duration_budgets.json",""));
  fs.mkdirSync(path.join(root,"plan/tools"),{recursive:true});
  const profile={nodes:[{id:1,children:[2],callFrame:{functionName:"(root)",url:"",lineNumber:0}},{id:2,children:[3],callFrame:{functionName:"hot",url:`file://${root.replaceAll("\\","/")}/build/tools/p04_discovery.mjs?api_key=DO_NOT_PERSIST`,lineNumber:27}},{id:3,callFrame:{functionName:"child",url:`file://${root.replaceAll("\\","/")}/build/tools/p04_discovery.mjs`,lineNumber:33}}],samples:[2,2,2,3]};
  put(`build/runtime/stage_profiles/${episode}/${stage}/success.cpuprofile`,profile);
  const extracted=readProfileSummary(root,episode,stage,"success");
  assert(!fs.readFileSync(path.join(root,`build/runtime/stage_profiles/${episode}/${stage}/success.cpuprofile`),"utf8").includes("DO_NOT_PERSIST"),"raw CPU profile is sanitized before retention");
  assert.equal(extracted.summary.samples,4);
  assert.equal(extracted.summary.topSelf[0].share,0.75);
  assert.equal(extracted.summary.topInclusive.find(row=>row.location.endsWith("p04_discovery.mjs:28"))?.share,1);
  assert(!JSON.stringify(extracted).includes(root),"profile summary contains only relative paths");
  const startedAt="2026-10-12T10:00:00.000Z";
  put(`build/runtime/stage_timing/${episode}.jsonl`,`${JSON.stringify({stage,runId:"success",phase:"produce-commit",durationMs:700})}\n${JSON.stringify({stage,runId:"success",phase:"secret=should-not-persist",durationMs:10})}\n`);
  const base={root,episode,stage,startedAt,processCpuMs:700,peakRssBytes:4096,workUnits:{fresh:8,reused:2,failed:0,total:10},provider:{calls:4,latencyMs:300},modelCalls:1};
  const first=writeStageWallclockReview({...base,runId:"success",status:"completed",endedAt:"2026-10-12T10:00:01.000Z"});
  assert.equal(first.verdict,"CPU_BOUND_HOTSPOT");
  assert.equal(first.waitMs,300);
  assert.equal(first.workUnits.total,10);
  assert.deepEqual(first.phases,[{phase:"produce-commit",durationMs:700},{phase:"unknown",durationMs:10}]);
  assert(fs.existsSync(path.join(root,first.workItemPath)));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,first.reviewPath),"utf8")),first);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,first.workItemPath),"utf8")).latestReview,first.reviewPath,
    "W545 a P-stage timing overrun opens an owned speed-up review item");
  const second=writeStageWallclockReview({...base,runId:"failure",status:"failed",endedAt:"2026-10-12T12:00:01.000Z",profile:{path:null,status:"missing",summary:{samples:0,topSelf:[],topInclusive:[]}}});
  assert.equal(second.verdict,"SLOWER_FOR_SAME_WORK");
  assert(fs.existsSync(path.join(root,second.reviewPath)),"W545 a failed P stage also writes its wall-clock review");
  const budgetFile=path.join(root,"build/config/duration_budgets.json"),savedBudgets=fs.readFileSync(budgetFile);
  fs.writeFileSync(budgetFile,"{}\n");
  assert.throws(()=>writeStageWallclockReview({...base,runId:"missing-budget",status:"completed",endedAt:"2026-10-12T10:00:02.000Z"}),/duration budget missing/,
    "W545 P-stage closure cannot claim a complete wall-clock review without its current budget");
  fs.writeFileSync(budgetFile,savedBudgets);
  assert.equal(second.history.completedRuns,1);
  assert.equal(second.history.medianMs,1000);
  const third=writeStageWallclockReview({...base,runId:"success2",status:"completed",endedAt:"2026-10-12T10:00:02.000Z",profile:extracted});
  assert.equal(third.workItemPath,first.workItemPath,"same stage and hotspot deduplicate to one order");
  assert.equal(reviewVerdict({wallMs:1500,budgetMs:10000,medianMs:1000,profile:{topSelf:[]}}),"SLOWER_THAN_HISTORY");
  assert.equal(reviewVerdict({wallMs:500,budgetMs:10000,medianMs:1000,profile:{topSelf:[]}}),"OK");
  assert.equal(stageWorkComparable({workUnits:{total:10,fresh:8,reused:2},provider:{calls:4},modelCalls:1},{workUnits:{total:10,fresh:8,reused:2},provider:{calls:4},modelCalls:1}),true);
  assert.equal(stageWorkComparable({workUnits:{total:9,fresh:8,reused:1},provider:{calls:4},modelCalls:1},{workUnits:{total:10,fresh:8,reused:2},provider:{calls:4},modelCalls:1}),false);
  assert.equal(stageWorkComparable({workUnits:{total:10,fresh:9,reused:1},provider:{calls:4},modelCalls:1},{workUnits:{total:10,fresh:8,reused:2},provider:{calls:4},modelCalls:1}),true,"more fresh work dominates reused work at equal total");
  const noHotspot={path:null,status:"missing",summary:{samples:0,topSelf:[],topInclusive:[]}};
  const trendBase={...base,stage:"P00",workUnits:{fresh:2,reused:0,failed:0,total:2},provider:{calls:0,latencyMs:0},modelCalls:0,profile:noHotspot};
  const sequence=[];
  for(let n=0;n<5;n++){
    const start=new Date(Date.parse(startedAt)+n*60000).toISOString();
    sequence.push(writeStageWallclockReview({...trendBase,runId:`trend-${n}`,startedAt:start,endedAt:new Date(Date.parse(start)+(1000+n*100)).toISOString(),status:"completed"}));
  }
  assert.equal(sequence.at(-1).verdict,"SLOWER_FOR_SAME_WORK");
  assert.equal(sequence.at(-1).trend.monotonic,true);
  assert.equal(sequence.at(-1).trend.baselineMs,1000);
  assert.match(summarizeStageTrends(root,1),/P00:[\s\S]*SLOWER_FOR_SAME_WORK/);
  const diff=stageTrend({wallMs:1500,workUnits:trendBase.workUnits,provider:trendBase.provider,modelCalls:0,profile:{summary:{topInclusive:[{location:"fn",share:0.8}]}}},[{runId:"baseline",status:"completed",endedAt:startedAt,wallMs:1000,workUnits:trendBase.workUnits,provider:trendBase.provider,modelCalls:0,profile:{summary:{topInclusive:[{location:"fn",share:0.2}]}}}]);
  assert.equal(diff.hotspots[0].shareGrowth,0.6000000000000001);
  const startupMs=Date.now()-100;
  fs.writeFileSync(path.join(root,`build/runtime/stage_timing/${episode}.jsonl`),`${JSON.stringify({event:"supervisor-pass",eventId:"engine-rebind-fixture",episode,stage,phase:"engine-rebind",status:"observed",startedAt:new Date(startupMs+20).toISOString(),endedAt:new Date(startupMs+40).toISOString(),durationMs:20})}\n`);
  const startup=recordWatcherStartupTiming({root,supervisor:{inspectBoundary:()=>({job:{episode},boundary:{id:stage}})},startedMs:startupMs,phases:[{phase:"stale-state-sweep",startedMs:startupMs,endedMs:startupMs+10}]});
  assert(startup.some(row=>row.phase==="ready"&&row.durationMs>=100));
  assert(startup.some(row=>row.phase==="engine-rebind-decision"&&row.durationMs===20));
  assert(startup.some(row=>row.phase==="readiness"&&row.status==="not-reached"));
  assert.match(fs.readFileSync(path.join(root,"build/runtime/stage_timing/release.jsonl"),"utf8"),/"event":"watcher-startup"/);
  for(let n=0;n<5;n++)put(`build/runtime/stage_profiles/${episode}/${stage}/extra${n}.cpuprofile`,profile);
  put(`build/runtime/stage_profiles/${["EP","902"].join("")}/${stage}/cross-episode.cpuprofile`,profile);
  retainProfiles(root,episode,stage,3);
  const retained=[episode,["EP","902"].join("")].reduce((total,id)=>total+fs.readdirSync(path.join(root,`build/runtime/stage_profiles/${id}/${stage}`)).filter(name=>name.endsWith(".cpuprofile")).length,0);
  assert.equal(retained,3,"raw profile cap spans episodes for each stage");
  assert(!JSON.stringify(first).includes("DO_NOT_PERSIST"),"review records exclude profile URL query content");
  const sampler=createStageResourceSampler(100,{intervalMs:60000,readRows:async()=>[
    {pid:100,ppid:1,identity:"a",cpuMs:30,rssBytes:1000},
    {pid:101,ppid:100,identity:"b",cpuMs:70,rssBytes:2000},
    {pid:102,ppid:101,identity:"c",cpuMs:40,rssBytes:3000},
    {pid:200,ppid:1,identity:"x",cpuMs:999,rssBytes:9999},
  ]});
  await sampler.sample();
  assert.deepEqual(sampler.stop(),{rootCpuMs:30,childCpuMs:110,peakRssBytes:6000,cpuTreeObserved:true});
  const denied=createStageResourceSampler(100,{intervalMs:60000,readRows:async()=>[]});
  await denied.sample();
  assert.deepEqual(denied.stop(),{rootCpuMs:null,childCpuMs:null,peakRssBytes:null,cpuTreeObserved:false},"denied process-tree sampling cannot report partial CPU as complete");
  console.log("test_stage_wallclock_review: PASS (profile summary, success/failure records, verdicts, dedupe, retention, paths only)");
}finally{removeTempDirSafe(root);}
