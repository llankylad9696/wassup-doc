import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";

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
    assert.match(source,/action=stageResult\?\.error\?\.action\|\|\(processExitedWithoutResult&&result\?\.ok!==true&&result\?\.classification!=="engine-not-ready"\?"PAUSE_CHECKPOINT"/);
    assert.match(source,/stderr:stderr\|\|null/);
  }finally{removeTempDirSafe(root);}
});
