import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createContainedCopy} from "./offline_p00_p13_rehearsal.mjs";
import {isolateCopyGit,rehearsalCopyFilter} from "./rehearse_ep001_downstream.mjs";

const workspace=path.resolve(import.meta.dirname,"../..");
const git=(cwd,...args)=>{const result=spawnSync("git",args,{cwd,encoding:"utf8",windowsHide:true,shell:false});assert.equal(result.status,0,result.stderr);return result.stdout.trim();};

test("W623 copy filters live media and keeps the selected archived run",()=>{
  const runId=`run-v1-${"a".repeat(64)}`;
  assert.equal(rehearsalCopyFilter(`build/runtime/pipeline/EP001/runs/${runId}/receipt.json`,false,runId,"EP001"),true);
  assert.equal(rehearsalCopyFilter(`build/runtime/pipeline/EP001/runs/run-v1-${"b".repeat(64)}/receipt.json`,false,runId,"EP001"),false);
  assert.equal(rehearsalCopyFilter("build/runtime/episode-media/raw.mp4",false,runId,"EP001"),false);
  assert.equal(rehearsalCopyFilter("assets/history/raw.mp4",false,runId,"EP001"),false);
  assert.equal(rehearsalCopyFilter("videos/EP001/build/transcript/narration_alignment.v1.json",false,runId,"EP001"),true);
});

test("W623 isolated Git copy resolves copied refs without writing source Git",()=>{
  const base=path.join(workspace,".tmp",`w623-test-${crypto.randomBytes(6).toString("hex")}`),source=path.join(base,"source"),scratch=path.join(base,"scratch");
  fs.mkdirSync(source,{recursive:true});let isolated;
  try{
    git(source,"init","-q");
    fs.writeFileSync(path.join(source,"fixture.txt"),"fixture\n");
    git(source,"add","fixture.txt");
    git(source,"-c","user.name=W623 Test","-c","user.email=w623@example.invalid","commit","-qm","fixture");
    const head=git(source,"rev-parse","HEAD");
    git(source,"update-ref","refs/wassup-doc/provider-qualification/test/EP901",head);
    const sourceHead=fs.readFileSync(path.join(source,".git","HEAD"));
    const copy=createContainedCopy({sourceRoot:source,scratchRoot:scratch,withCodexCli:false});
    isolated=isolateCopyGit({copyRoot:copy.copyRoot,sourceRoot:source});
    assert.equal(git(copy.copyRoot,"rev-parse","refs/wassup-doc/provider-qualification/test/EP901"),head);
    assert.equal(fs.statSync(path.join(copy.copyRoot,".git")).isFile(),true);
    assert.equal(fs.readFileSync(path.join(source,".git","HEAD")).equals(sourceHead),true);
  }finally{
    if(isolated?.gitDir){assert.equal(path.resolve(isolated.gitDir).startsWith(workspace+path.sep),true);fs.rmSync(isolated.gitDir,{recursive:true,force:true});}
    assert.equal(path.resolve(base).startsWith(workspace+path.sep),true);fs.rmSync(base,{recursive:true,force:true});
  }
});
