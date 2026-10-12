#!/usr/bin/env node
import assert from "node:assert/strict";
import {splitPReadinessBlockingRows} from "./lib/p_readiness.mjs";

const row=(id,stages,status="FAIL",extra={})=>({id,stages,status,required:true,applicability:"applicable",...extra});

{
  const result=splitPReadinessBlockingRows([
    row("route.actual-media:p12-independent-review",["P12"],"FAIL"),
    row("route.watchthrough:p12-independent-review",["P12"],"FAIL"),
    row("p00-route",["P00"],"FAIL"),
    row("p11-route",["P11"],"UNKNOWN"),
    row("undetermined-ahead",["P12"],"PASS",{applicability:"undetermined"}),
    row("optional-ahead",["P12"],"FAIL",{required:false}),
  ],"P00");
  assert.deepEqual(result.aheadBlockingIds,["route.actual-media:p12-independent-review","route.watchthrough:p12-independent-review","p11-route"]);
  assert.deepEqual(result.blockingIds,["p00-route","undetermined-ahead"]);
}

{
  const result=splitPReadinessBlockingRows([row("current",["P00","P12"],"UNKNOWN"),row("deferred",["P12"],"DEFERRED")],"P00");
  assert.deepEqual(result,{blockingIds:["current"],aheadBlockingIds:[]});
}

{
  const result=splitPReadinessBlockingRows([row("future",["P12"],"FAIL")],"P12");
  assert.deepEqual(result,{blockingIds:["future"],aheadBlockingIds:[]});
}

{
  const audio=row("route.audio:p09-qualification",["P09"],"UNKNOWN",{applicability:"undetermined"});
  assert.equal(audio.required,true);
  assert.equal(audio.status,"UNKNOWN");
  assert.equal(audio.applicability,"undetermined");
  assert.deepEqual(splitPReadinessBlockingRows([audio],"P02"),{blockingIds:[],aheadBlockingIds:[audio.id]});
  assert.deepEqual(splitPReadinessBlockingRows([audio],"P09"),{blockingIds:[audio.id],aheadBlockingIds:[]});
}

console.log("PASS P readiness ahead gaps");
