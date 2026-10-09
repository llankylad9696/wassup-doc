import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {resolveDeferredFrontier,deferredForUncovered} from "./p04_discovery.mjs";
import {p04DeferredPageErrors} from "./lib/p_stage_gates.mjs";

const q=(requirementId,providerId,status,code="RATE_LIMIT")=>({requirementId,providerId,status,errors:status==="deferred"||status==="running"?[{code,message:"m",nextEligibleAt:"2026-10-09T13:00:00.000Z"}]:[]});
const c=(requirementId,providerId,ids)=>({requirementId,providerId,status:"completed",candidateIds:ids});
const requirements=[{opportunityId:"R1",requiredness:"essential"},{opportunityId:"R2",requiredness:"optional"}];

test("a deferred page for a non-essential requirement degrades instead of deferring P04",()=>{
  const result=resolveDeferredFrontier({frontier:{status:"deferred",queryLedger:[q("R2","p1","deferred"),q("R1","p2","completed")],candidateLedger:[c("R1","p2",["x"])]},requirements});
  assert.equal(result.action,"continue");assert.equal(result.degraded.length,1);assert.equal(result.degraded[0].providerId,"p1");assert.equal(result.degraded[0].reason,"non-essential-requirement");
});

test("an essential requirement degrades only when another capable source completed",()=>{
  const queryLedger=[q("R1","p1","deferred"),q("R1","p2","completed")];
  assert.equal(resolveDeferredFrontier({frontier:{status:"deferred",queryLedger,candidateLedger:[c("R1","p2",["x"])]},requirements}).action,"continue");
  const blocked=resolveDeferredFrontier({frontier:{status:"deferred",queryLedger,candidateLedger:[c("R1","p2",[])]},requirements});assert.equal(blocked.action,"throw");assert.equal(blocked.row.providerId,"p1");
  assert.equal(resolveDeferredFrontier({frontier:{status:"deferred",queryLedger:[q("R1","p1","deferred")],candidateLedger:[c("R1","p1",["x"])]},requirements}).action,"throw");
});

test("running pages and running frontiers always wait",()=>{
  assert.equal(resolveDeferredFrontier({frontier:{status:"running",queryLedger:[q("R2","p1","running")],candidateLedger:[]},requirements}).action,"throw");
  const running=resolveDeferredFrontier({frontier:{status:"deferred",queryLedger:[q("R2","p1","running")],candidateLedger:[]},requirements});assert.equal(running.action,"throw");assert.equal(running.row.status,"running");
  assert.equal(resolveDeferredFrontier({frontier:{status:"deferred",queryLedger:[],candidateLedger:[]},requirements}).action,"throw");
  assert.deepEqual(resolveDeferredFrontier({frontier:{status:"completed",queryLedger:[],candidateLedger:[]},requirements}),{action:"continue",row:null,degraded:[]});
});

test("an uncovered essential requirement waits for its degraded provider",()=>{
  const degraded=[{requirementId:"R1",providerId:"p1",row:q("R1","p1","deferred")}];
  assert.equal(deferredForUncovered({degraded,uncovered:[{opportunityId:"R1"}]}),degraded[0]);assert.equal(deferredForUncovered({degraded,uncovered:[]}),null);
});

test("the P04 gate re-derives degradation and refuses unsafe deferrals",()=>{
  const essential=[q("R1","p1","deferred"),q("R1","p2","completed")],alternative=[c("R1","p2",["x"])];
  assert.deepEqual(p04DeferredPageErrors({queries:[q("R1","p1","running")],opportunities:requirements}),["P04 transport-deferred or running provider page cannot be treated as exhausted"]);
  assert.deepEqual(p04DeferredPageErrors({queries:essential,ledger:[],opportunities:requirements}),["P04 transport-deferred or running provider page cannot be treated as exhausted"]);
  assert.deepEqual(p04DeferredPageErrors({queries:[q("R2","p1","deferred")],opportunities:requirements}),[]);
  assert.deepEqual(p04DeferredPageErrors({queries:essential,ledger:alternative,opportunities:requirements,motionOptions:[{requirementId:"R1",options:[{}]}]}),[]);
  assert.deepEqual(p04DeferredPageErrors({queries:essential,ledger:alternative,opportunities:requirements,motionOptions:[{requirementId:"R1",options:[]}]}),["P04 degraded a deferred provider for an essential requirement that has no usable source option"]);
  assert.deepEqual(p04DeferredPageErrors({queries:[],opportunities:requirements}),[]);
});

test("P04 routes deferrals through the degrade helpers",()=>{
  const source=fs.readFileSync(new URL("./p04_discovery.mjs",import.meta.url),"utf8");
  assert.ok(source.includes("resolveDeferredFrontier({frontier,requirements:opportunities.items})"));
  const deferred=source.indexOf("deferredForUncovered({degraded:deferral.degraded,uncovered})");
  assert.ok(deferred<source.indexOf("P04 completed without a usable source option"));
});
