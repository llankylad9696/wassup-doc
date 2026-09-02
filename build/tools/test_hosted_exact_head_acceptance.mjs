#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  HOSTED_ACCEPTANCE_RELATIVE,
  HOSTED_WORKFLOW_PATH,
  hostedArtifactEntry,
  importHostedExactHeadAcceptance,
  stageHostedQualificationArtifact,
  validateHostedArtifactArchive,
  validateHostedGithubMetadata,
  verifyHostedExactHeadAcceptanceReceipt,
} from "./lib/hosted_exact_head_acceptance.mjs";
import {validatePhase1GoalReceipt} from "./lib/build1_goal_completion.mjs";

const head="a".repeat(40), repository="llankylad9696/wassup-doc", runId="123456789", artifactId="987654321";
const fixtureEpisodes=Array.from({length:5},(_,index)=>`EP${String(901+index).padStart(3,"0")}`);
const phase1={schemaVersion:1,status:"PASS",gitHead:head,sequential:[
  {canonicalEpisode:fixtureEpisodes[0],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[1],status:"PASS",restartProof:{freshProcessProof:true},faults:[]},
  {canonicalEpisode:fixtureEpisodes[2],status:"PASS",faults:[]},
  {canonicalEpisode:fixtureEpisodes[3],status:"PASS",restartProof:{freshProcessProof:true},faults:[]},
  {canonicalEpisode:fixtureEpisodes[4],status:"PASS",restartProof:{freshProcessProof:true},faults:[
    {type:"provider-429",mechanismProof:{status:"PASS"}},
    {type:"provider-timeout",mechanismProof:{status:"PASS"}},
    {type:"stale-cache",mechanismProof:{status:"PASS"}},
    {type:"interrupted-checkpoint",mechanismProof:{status:"PASS"}},
    {type:"worker-restart",restartProof:{freshProcessProof:true}},
  ]},
],concurrency:{status:"PASS",canonicalEpisodes:[fixtureEpisodes[1],fixtureEpisodes[2]],isolatedWorkspaceProof:true,temporalOverlapProof:{status:"PASS"}}};
const phaseValidator=receipt=>validatePhase1GoalReceipt(receipt,{head});

// Minimal stored-ZIP builder for deterministic artifact fixtures. Production code only reads
// GitHub's ZIP; the test writes two entries without depending on a zip CLI or package.
const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const value of bytes)c=crcTable[(c^value)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
function storedZip(entries){
  const locals=[],centrals=[];let offset=0;
  for(const [name,value] of entries){
    const nameBytes=Buffer.from(name),data=Buffer.from(value),crc=crc32(data);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0,6);local.writeUInt16LE(0,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);
    locals.push(local,nameBytes,data);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0,8);central.writeUInt16LE(0,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(nameBytes.length,28);central.writeUInt32LE(offset,42);
    centrals.push(central,nameBytes);offset+=local.length+nameBytes.length+data.length;
  }
  const centralBytes=Buffer.concat(centrals),localBytes=Buffer.concat(locals),eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(entries.length,8);eocd.writeUInt16LE(entries.length,10);eocd.writeUInt32LE(centralBytes.length,12);eocd.writeUInt32LE(localBytes.length,16);
  return Buffer.concat([localBytes,centralBytes,eocd]);
}

const root=fs.mkdtempSync(path.join(os.tmpdir(),"hosted-exact-head-")),stageRoot=fs.mkdtempSync(path.join(os.tmpdir(),"hosted-exact-head-stage-"));
try{
  const phaseFile=path.join(root,"phase1.json");fs.writeFileSync(phaseFile,`${JSON.stringify(phase1,null,2)}\n`);
  const env={
    GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:repository,GITHUB_RUN_ID:runId,GITHUB_RUN_ATTEMPT:"2",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_SHA:head,QUALIFICATION_HEAD:head,
    GITHUB_WORKFLOW_REF:`${repository}/${HOSTED_WORKFLOW_PATH}@refs/heads/Build-1`,
  };
  const staged=stageHostedQualificationArtifact({root,phase1File:phaseFile,outputDir:stageRoot,env,phase1Validator:phaseValidator,head,repository});
  assert.equal(staged.artifactName,`build1-phase1-${head}-attempt-2`);
  const manifestBytes=fs.readFileSync(path.join(stageRoot,"hosted-run-manifest.json")),phaseBytes=fs.readFileSync(path.join(stageRoot,"phase1-orchestration-receipt.json"));
  const archive=storedZip([["hosted-run-manifest.json",manifestBytes],["phase1-orchestration-receipt.json",phaseBytes]]),archiveSha=crypto.createHash("sha256").update(archive).digest("hex");
  assert.deepEqual(JSON.parse(hostedArtifactEntry(archive,"phase1-orchestration-receipt.json").toString("utf8")),phase1);

  const run={id:Number(runId),status:"completed",conclusion:"success",head_sha:head,repository:{id:4242,full_name:repository},path:HOSTED_WORKFLOW_PATH,event:"workflow_dispatch",run_attempt:2};
  const artifact={id:Number(artifactId),name:`build1-phase1-${head}-attempt-2`,expired:false,digest:`sha256:${archiveSha}`,workflow_run:{id:Number(runId),repository_id:4242,head_sha:head}};
  assert.equal(validateHostedGithubMetadata({run,artifact,head,repository,runId}).ok,true);
  assert.equal(validateHostedArtifactArchive(archive,{head,repository,run,artifact,phase1Validator:phaseValidator}).ok,true);

  const apiJson=async(_repo,suffix)=>suffix.startsWith(`/actions/runs/${runId}/artifacts`)?{total_count:1,artifacts:[artifact]}:run;
  const imported=await importHostedExactHeadAcceptance({root,runId,head,repository,phase1Validator:phaseValidator,apiJson,downloadArtifact:async()=>archive});
  assert.equal(imported.receipt.status,"PASS");
  assert.equal(imported.receipt.artifactDigest,artifact.digest);
  const receiptFile=path.join(root,...HOSTED_ACCEPTANCE_RELATIVE.split("/"));
  assert.equal(fs.existsSync(receiptFile),true,"verified hosted import writes the canonical runtime acceptance receipt");
  const apiJsonSync=(_repo,suffix)=>suffix===`/actions/runs/${runId}`?run:artifact;
  const verified=verifyHostedExactHeadAcceptanceReceipt(root,{doc:imported.receipt,head,repository,phase1Validator:phaseValidator,apiJsonSync});
  assert.equal(verified.ok,true,verified.failures.join("; "));

  const failedRun={...run,conclusion:"failure"};
  assert.equal(validateHostedGithubMetadata({run:failedRun,artifact,head,repository,runId}).ok,false,"a hosted artifact cannot rescue a failed workflow result");
  const staleRun={...run,head_sha:"b".repeat(40)};
  assert.equal(validateHostedGithubMetadata({run:staleRun,artifact,head,repository,runId}).ok,false,"a successful run for another commit cannot satisfy exact-HEAD acceptance");
  const forged={...imported.receipt,runId:"555555555"};
  const forgedCheck=verifyHostedExactHeadAcceptanceReceipt(root,{doc:forged,head,repository,phase1Validator:phaseValidator,apiJsonSync:()=>{throw new Error("GitHub API has no such run")}});
  assert.equal(forgedCheck.ok,false,"locally rewriting PASS/run metadata cannot satisfy the live GitHub verifier");
  assert.match(forgedCheck.failures.join("; "),/GitHub API has no such run/);
  const changed=Buffer.from(archive);changed[changed.length-1]^=1;
  const digestDrift=validateHostedArtifactArchive(changed,{head,repository,run,artifact,phase1Validator:phaseValidator});
  assert.equal(digestDrift.ok,false,"local archive mutation is rejected by the GitHub artifact digest");

  assert.throws(()=>stageHostedQualificationArtifact({root,phase1File:phaseFile,outputDir:stageRoot,env:{...env,GITHUB_ACTIONS:"false"},phase1Validator:phaseValidator,head,repository}),/only inside GitHub Actions/,"local staging cannot pose as a hosted run");

  const workflow=fs.readFileSync(path.join(process.cwd(),".github/workflows/full-project-hardening.yml"),"utf8");
  assert.match(workflow,/workflow_dispatch/);
  assert.match(workflow,/github\.event_name == 'workflow_dispatch' && github\.ref_name == 'Build-1'/,"manual Build-1 dispatch executes the hosted full-five job without PR mutation");
  assert.match(workflow,/github\.event\.pull_request\.head\.sha \|\| github\.sha/,"PR mode preserves exact PR head while dispatch mode binds the selected Build-1 commit");
  assert.match(workflow,/echo "QUALIFICATION_HEAD=\$actual" >> "\$GITHUB_ENV"/,"qualification head is recorded from git rev-parse HEAD after exact checkout verification");
  assert.match(workflow,/hosted_exact_head_acceptance\.mjs stage/);
  assert.match(workflow,/actions\/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a/,"hosted evidence upload action is immutable-SHA pinned");
  assert.match(workflow,/name: build1-phase1-\$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}-attempt-\$\{\{ github\.run_attempt \}\}/,"artifact name is exact-commit and run-attempt bound");
  assert.match(workflow,/permissions:\s*\n\s+contents: read/,"workflow preserves read-only repository token permissions");
}finally{
  fs.rmSync(root,{recursive:true,force:true});fs.rmSync(stageRoot,{recursive:true,force:true});
}

console.log("test_hosted_exact_head_acceptance: PASS (live GitHub run + exact HEAD + immutable artifact digest + hosted Phase1 semantics; local self-attestation rejected)");
