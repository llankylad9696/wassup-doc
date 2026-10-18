import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

// p-stage-uncommitted-attempt-output-supersedes: before a stage's receipt exists, the attempt committing now replaces an earlier
// attempt's output for the same role (the replaced bytes move to runs/<run>/superseded/attempt-<hash>/); once the receipt exists the
// output is final and is never replaced (2026-10-18 EP001 rehearsal: P09 committed an older attempt's assets/auditions).
const root=makeTestTempDir("p-stage-supersede-"),episode="EP950";
try{
  const h=`sha256:${"a".repeat(64)}`,input={episodeId:episode,channelId:"fixture-channel",engineCommit:"0".repeat(40),adoptedEngineTreeHash:"1".repeat(64),profileHash:h,policyHash:h,capabilitySnapshotHash:h,deliveryProfileHash:h,providerContractHashes:{},inputHashes:{"fixture.json":h},reasoningEffort:"medium"};
  const runConfig=createRunConfig(input),payloads={1:runConfig,2:createRunConfig({...input,reasoningEffort:"high"}),3:createRunConfig({...input,engineCommit:"2".repeat(40)})},attemptOf=value=>Object.keys(payloads).map(Number).find(n=>JSON.stringify(payloads[n])===JSON.stringify(value)),base=path.join(root,"build","runtime","pipeline",episode),receipts=path.join(base,"receipts");
  const context={root,episode,jobId:"fixture-job",runId:runConfig.runId,runConfig,stageId:"P09",stageRunId:"attempt-1",contextHash:"c".repeat(64),paths:{base,run:path.join(base,"runs",runConfig.runId),receipts}};
  const rel=`build/runtime/pipeline/${episode}/runs/${runConfig.runId}/audio/options.json`,file=path.join(root,rel);
  await writePArtifact({context,role:"options",relativePath:rel,payload:payloads[1],schema:"RunConfigV1"});
  assert.equal(attemptOf(JSON.parse(fs.readFileSync(file,"utf8"))),1);
  const second=await writePArtifact({context:{...context,stageRunId:"attempt-2"},role:"options",relativePath:rel,payload:payloads[2],schema:"RunConfigV1"});
  assert.equal(attemptOf(JSON.parse(fs.readFileSync(file,"utf8"))),2,"the uncommitted stage's current attempt is committed, not the earlier attempt's bytes");
  assert.ok(second.path||second.relativePath||second.manifest,"the write returns the committed artifact row");
  const supersededRoot=path.join(base,"runs",runConfig.runId,"superseded");
  const kept=fs.readdirSync(supersededRoot).flatMap(dir=>{const f=path.join(supersededRoot,dir,rel);return fs.existsSync(f)?[attemptOf(JSON.parse(fs.readFileSync(f,"utf8")))]:[];});
  assert.deepEqual(kept,[1],"the replaced attempt's bytes are kept under superseded/, never deleted");
  await writePArtifact({context,role:"options",relativePath:rel,payload:payloads[2],schema:"RunConfigV1"});
  assert.equal(attemptOf(JSON.parse(fs.readFileSync(file,"utf8"))),2,"an identical payload is reused in place");
  fs.mkdirSync(receipts,{recursive:true});fs.writeFileSync(path.join(receipts,"P09.json"),"{}\n");
  await writePArtifact({context,role:"options",relativePath:rel,payload:payloads[3],schema:"RunConfigV1"});
  assert.equal(attemptOf(JSON.parse(fs.readFileSync(file,"utf8"))),2,"a committed stage's output is final: a later payload never replaces it");
}finally{removeTempDirSafe(root);}
console.log("test_p_stage_attempt_supersede: PASS");
