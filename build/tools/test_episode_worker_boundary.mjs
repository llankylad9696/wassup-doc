import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { validateArtifactProposal } from "./lib/autopilot_supervisor.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const syntheticEpisode=`EP${String(777).padStart(3,"0")}`;
const root=makeTestTempDir("episode-worker-boundary-"), file=path.join(root,"scripts",syntheticEpisode,"artifact.json"), content=JSON.stringify({episode:syntheticEpisode})+"\n";
fs.mkdirSync(path.join(root,"scripts",syntheticEpisode),{recursive:true}); fs.writeFileSync(path.join(root,"scripts",syntheticEpisode,"source.md"),"source\n");
const task={runId:"reasoning-test",episode:syntheticEpisode,stage:"S06",workflowStep:"author",allowedArtifacts:[`scripts/${syntheticEpisode}/artifact.json`],inputEvidence:[{path:`scripts/${syntheticEpisode}/source.md`,sha256:crypto.createHash("sha256").update("source\n").digest("hex"),exists:true}]};
const result={proposal:{runId:task.runId,episode:task.episode,stage:task.stage,workflowStep:task.workflowStep,inputEvidence:task.inputEvidence,artifacts:[{path:task.allowedArtifacts[0],content}]}};
assert.equal(validateArtifactProposal({root,task,result}).ok,true,"valid proposal is accepted");
assert.equal(fs.readFileSync(file,"utf8"),content,"supervisor materializes declared artifact");
for(const bad of ["../escape.json","C:/escape.json",`scripts/${syntheticEpisode}/other.json`]) {
  const check=validateArtifactProposal({root,task,result:{proposal:{...result.proposal,artifacts:[{path:bad,content}]}}});
  assert.equal(check.ok,false,`unsafe or undeclared path rejected: ${bad}`);
}
assert.equal(validateArtifactProposal({root,task,result:{proposal:{...result.proposal,inputEvidence:[{path:`scripts/${syntheticEpisode}/source.md`,sha256:"stale",exists:true}]}}}).ok,false,"stale evidence rejected");
assert.equal(validateArtifactProposal({root,task,result:{proposal:{...result.proposal,artifacts:[]}}}).ok,false,"empty proposal rejected");
removeTempDirSafe(root);
console.log("test_episode_worker_boundary: PASS (identity, evidence, exact paths, traversal, atomic materialization)");
