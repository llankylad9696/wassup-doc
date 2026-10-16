import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";
import {nextPStageStaleCompletion} from "./lib/autopilot_supervisor.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const source=fs.readFileSync(new URL("./lib/autopilot_supervisor.mjs",import.meta.url),"utf8");

test("crashed P stage parks unchanged inputs and persists redacted stderr",()=>{
  const root=makeTestTempDir("autopilot-p-crash-");
  try{
    const store=openStageRetryStore({root}),identity={episodeId:episode,stageId:"P00",inputIdentityHash:`sha256:${"a".repeat(64)}`},
      routeHealthHash=`sha256:${"b".repeat(64)}`,stderr=redactSecretText("worker failed API_KEY=fixture-secret-value",{env:{API_KEY:"fixture-secret-value"},root});
    store.recordStageClassification({identity,classification:"STAGE_PROCESS_EXITED_WITHOUT_RESULT",attempt:1,routeHealthHash,lastAttemptAt:new Date().toISOString()});
    const parked=store.parkUnchanged({identity,routeHealthHash});
    assert.equal(parked.parked,true,"unchanged crashed stage is parked instead of redispatched");
    assert.equal(parked.record.lastClassification,"STAGE_PROCESS_EXITED_WITHOUT_RESULT");
    assert.match(stderr,/\[REDACTED\]/);
    assert.doesNotMatch(stderr,/fixture-secret-value/);
    assert.match(source,/STAGE_PROCESS_EXITED_WITHOUT_RESULT/);
    assert.match(source,/action=staleCompletion\?\.pause\?"PAUSE_CHECKPOINT":stageResult\?\.error\?\.action\|\|\(processExitedWithoutResult&&result\?\.ok!==true&&result\?\.classification!=="engine-not-ready"\?"PAUSE_CHECKPOINT"/);
    assert.match(source,/stderr:stderr\|\|null/);
    assert.match(source,/if\(processExitedWithoutResult&&result\?\.classification!=="engine-not-ready"\)\{\s*const retryStore/,"a launcher that never spawned must not park the stage");
  }finally{removeTempDirSafe(root);}
});

test("supervisor P00 parking consumes adopted engine release identity",()=>{
  assert.match(source,/parkUnchanged\(\{identity:.*adoptedEngineTreeHash:this\.adoptedReleaseEngineTreeHash\(\)/);
  assert.match(source,/pRetryRecovered=Boolean\(park\.routeChanged\|\|park\.engineChanged\|\|park\.inputChanged/);
});

test("same invocation-bound stale COMPLETE reason pauses on the second result",()=>{
  const identity={stageId:"P00",inputIdentityHash:`sha256:${"c".repeat(64)}`,reason:"P00 approved profile registrySnapshotHash is stale"};
  const first=nextPStageStaleCompletion(null,identity);
  assert.equal(first.count,1);
  assert.equal(first.pause,false);
  const second=nextPStageStaleCompletion(first,identity);
  assert.equal(second.count,2);
  assert.equal(second.pause,true);
  assert.equal(nextPStageStaleCompletion(second,{...identity,reason:"different stale receipt"}).pause,false);
  assert.equal(nextPStageStaleCompletion(second,{...identity,inputIdentityHash:`sha256:${"d".repeat(64)}`}).pause,false);
  assert.match(source,/staleCompletion\?\.pause\?"PAUSE_CHECKPOINT"/);
  assert.match(source,/reason=redactSecretText\(String\(staleCompletion\?\.reason/);
});

test("a rejected COMPLETE claim records its specific cause, not the generic fallback",()=>{
  // 2026-10-11: ship 58's P00 loop (stale treatment projection) was logged only as "did not produce one valid invocation-bound result".
  assert.match(source,/completionRejection=receiptBound\?`COMPLETE result revalidated as/);
  assert.match(source,/catch\(error\) \{ validResult=false; completionRejection=/);
  assert.match(source,/\(stageResult\?\.status==="COMPLETE"\?completionRejection:null\)\|\|stderr/);
});
