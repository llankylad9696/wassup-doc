#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "../../build/tools/lib/director_tooling.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
function git(repo,...args){
  const result=spawnSync("git",args,{cwd:repo,encoding:"utf8",windowsHide:true});
  assert.equal(result.status,0,`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}
function fixture(){
  const repo=fs.mkdtempSync(path.join(os.tmpdir(),"collect-lane-"));
  fs.mkdirSync(path.join(repo,"plan","tools"),{recursive:true});
  fs.mkdirSync(path.join(repo,"plan","orders","W642"),{recursive:true});
  fs.copyFileSync(path.join(root,"plan","tools","collect_lane.sh"),path.join(repo,"plan","tools","collect_lane.sh"));
  fs.copyFileSync(path.join(root,"plan","tools","retire_worktrees.sh"),path.join(repo,"plan","tools","retire_worktrees.sh"));
  git(repo,"init","-b","main"); git(repo,"config","user.name","Collect Lane Test"); git(repo,"config","user.email","collect-lane@example.invalid");
  fs.writeFileSync(path.join(repo,"base.txt"),"base\n");
  fs.writeFileSync(path.join(repo,"plan","orders","W642","order.md"),"fixture order\n");
  git(repo,"add","base.txt","plan/orders/W642/order.md","plan/tools/collect_lane.sh","plan/tools/retire_worktrees.sh"); git(repo,"commit","-m","base");
  return repo;
}
function laneCommit(repo,files){
  git(repo,"checkout","-b","lane");
  for(const [relative,value] of Object.entries(files)){
    const target=path.join(repo,relative); fs.mkdirSync(path.dirname(target),{recursive:true}); fs.writeFileSync(target,value);
  }
  git(repo,"add","."); git(repo,"commit","-m","lane work"); const sha=git(repo,"rev-parse","HEAD"); git(repo,"checkout","main");
  return sha;
}
function collect(repo,sha,testCommand){
  const script=path.join(repo,"plan","tools","collect_lane.sh").replace(/^([A-Za-z]):\\/,(_,drive)=>`/${drive.toLowerCase()}/`).replaceAll("\\","/");
  return spawnSync("bash",[script,"--merge","W642",sha],{
    cwd:repo,encoding:"utf8",windowsHide:true,env:{...process.env,COLLECT_TEST_CMD:testCommand}
  });
}
function remove(repo){fs.rmSync(repo,{recursive:true,force:true});}

runEngineOnly(root,"lane-collect-merges-through-affected-gate engine-only merge collection assertions",()=>{
  {
    const repo=fixture();
    try{
      const sha=laneCommit(repo,{"lane.txt":"lane\n","plan/orders/W642/report.md":"lane report\n"});
      fs.writeFileSync(path.join(repo,"plan/orders/W642/report.md"),"director report\n");
      const result=collect(repo,sha,'node -e "process.exit(0)"');
      assert.equal(result.status,0,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_OK W642/);
      assert.match(fs.readFileSync(path.join(repo,"plan/orders/W642/COLLECTED.md"),"utf8"),/^COLLECTED .* merge=[0-9a-f]+ lane=[0-9a-f]+ gate=pass base=[0-9a-f]+\r?\n$/);
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.lane-copy.md"),"utf8"),"director report\n");
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.md"),"utf8").replaceAll("\r\n","\n"),"lane report\n");
      assert.equal(git(repo,"log","-1","--pretty=%s"),"W642 COLLECTED");
      assert.equal(git(repo,"log","--format=%s","--grep=^Merge W642$"),"Merge W642");
    }finally{remove(repo);}
  }
  {
    const repo=fixture();
    try{
      const sha=laneCommit(repo,{"lane.txt":"lane\n"}); const preTree=git(repo,"rev-parse","HEAD^{tree}");
      const result=collect(repo,sha,'node -e "process.exit(1)"');
      assert.equal(result.status,66,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_GATE_FAILED W642 see plan\/orders\/W642\/collect_gate\.log/);
      assert.equal(git(repo,"rev-parse","HEAD^{tree}"),preTree,"gate failure revert must restore the pre-merge tree");
      assert.match(git(repo,"log","-1","--pretty=%s"),/^Revert "Merge W642"/);
      assert.ok(fs.existsSync(path.join(repo,"plan/orders/W642/collect_gate.log")),"gate output must be retained");
    }finally{remove(repo);}
  }
  {
    const repo=fixture();
    try{
      fs.writeFileSync(path.join(repo,"shared.txt"),"base version\n"); git(repo,"add","shared.txt"); git(repo,"commit","-m","shared base");
      git(repo,"checkout","-b","lane"); fs.writeFileSync(path.join(repo,"shared.txt"),"lane version\n"); git(repo,"commit","-am","lane change"); const sha=git(repo,"rev-parse","HEAD");
      git(repo,"checkout","main"); fs.writeFileSync(path.join(repo,"shared.txt"),"main version\n"); git(repo,"commit","-am","main change");
      const result=collect(repo,sha,'node -e "process.exit(0)"');
      assert.equal(result.status,65,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_CONFLICT W642 shared\.txt/);
      assert.notEqual(spawnSync("git",["rev-parse","--verify","MERGE_HEAD"],{cwd:repo,encoding:"utf8"}).status,0,"conflict must be aborted");
    }finally{remove(repo);}
  }
  {
    const repo=fixture();
    try{
      const sha=laneCommit(repo,{"lane.txt":"lane\n"}); const head=git(repo,"rev-parse","HEAD");
      fs.writeFileSync(path.join(repo,"base.txt"),"dirty\n");
      const result=collect(repo,sha,'node -e "process.exit(0)"');
      assert.equal(result.status,64,result.stderr+result.stdout);
      assert.equal(git(repo,"rev-parse","HEAD"),head);
    }finally{remove(repo);}
  }
  const laneSource=fs.readFileSync(path.join(root,"plan/tools/lane.sh"),"utf8");
  const collectSource=fs.readFileSync(path.join(root,"plan/tools/collect_lane.sh"),"utf8");
  assert.ok(collectSource.includes('git diff --name-only "$pre"..HEAD -- plan/tools/')&&collectSource.includes("git ls-files 'plan/tools/test_*.mjs'")&&collectSource.includes('grep -Fq -- "$changed_base" "$test_file"')&&collectSource.includes('node "$test_file"')&&collectSource.includes('COLLECT_TEST_CMD+x'),"collect_lane.sh selects changed and dependent plan/tools tests outside fixture mode");
  assert.ok(laneSource.includes("lane refused: design changes a schema but has no Consumers: line"),"lane.sh must refuse schema designs without Consumers:");
  // lane-codex-listed-accounts-first (DECISIONS "Overnight 2026-10-18"): listed homes (B, C) rotate first; the default home is last.
  const homes=laneSource.match(/codex_all_homes\(\) \{\n([\s\S]*?)\n\}/)?.[1]?.split("\n").map(line=>line.trim())||[];
  assert.deepEqual(homes.map(line=>line.startsWith("[ -f")?"listed":line),["listed",'echo "default"'],"lane.sh lists the extra Codex homes before the default home");
});
