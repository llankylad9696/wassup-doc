#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {loadExecutionMap} from "./execution_map.mjs";
import {resolvePRecovery,pStageInvocation} from "./lib/p_recovery_resolver.mjs";
import {resolvePipelineBoundary} from "./lib/p_pipeline_supervisor.mjs";
import {RecoveryState} from "./lib/recovery_resolver.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("p-recovery-resume-");
const episode=assertFixtureEpisode(`EP${String(900+process.pid%100).padStart(3,"0")}`,"exercise P recovery");
try {
  const map=loadExecutionMap(process.cwd());
  const job={jobId:"fixture-pipeline-job",episode,pipelineId:"p00-p13-v1"};
  const result=await resolvePRecovery({root,episode,job,map});
  assert.equal(result.pipelineId,"p00-p13-v1");
  assert.equal(result.states.length,14);
  assert.equal(result.firstRequired.id,"P00");
  assert.equal(result.lastValidCompleted,null);
  assert(result.states.every(row=>row.state===RecoveryState.NOT_STARTED));
  const selected=resolvePipelineBoundary({root,episode,job,map});
  assert.equal(selected.pipeline,true);
  assert.equal(selected.boundary.id,"P00","P recovery selection is synchronous so the supervisor cannot treat a Promise as an empty boundary");
  assert.deepEqual(pStageInvocation({stage:map.stages[0],episode,job:"production/jobs/fixture-pipeline-job"}),{
    packageScript:"p00",args:["--episode",episode,"--job","production/jobs/fixture-pipeline-job"],
    displayCommand:`npm.cmd run p00 -- --episode ${episode} --job production/jobs/fixture-pipeline-job`
  });
  assert.throws(()=>pStageInvocation({stage:{...map.stages[0],id:"S01"},episode,job:"production/jobs/fixture-pipeline-job"}),/declared stage/);
  assert.throws(()=>pStageInvocation({stage:map.stages[0],episode,job:"../foreign-job"}),/supervisor job path/);
} finally {removeTempDirSafe(root);}
process.stdout.write("test_recovery_resume: PASS (P00-P13 receipt frontier, no S fallback, exact invocation)\n");
