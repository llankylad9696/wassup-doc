#!/usr/bin/env node
import fs from "node:fs";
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
  // A fresh collect integration worktree has no .tmp/ (untracked), so create it before mkdtemp.
  fs.mkdirSync(path.join(root,".tmp"),{recursive:true});
  const repo=fs.mkdtempSync(path.join(root,".tmp","collect-lane-"));
  fs.mkdirSync(path.join(repo,"plan","tools"),{recursive:true});
  fs.mkdirSync(path.join(repo,"plan","orders","W642"),{recursive:true});
  fs.mkdirSync(path.join(repo,".worktrees"),{recursive:true});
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
      assert.match(fs.readFileSync(path.join(repo,"plan/orders/W642/COLLECTED.md"),"utf8"),/^COLLECTED .* merge=[0-9a-f]+ lane=[0-9a-f]+ gate=pass base=[0-9a-f]+ integration=[0-9a-f]+\r?\n$/);
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.lane-copy.md"),"utf8"),"director report\n");
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.md"),"utf8").replaceAll("\r\n","\n"),"lane report\n");
      assert.equal(git(repo,"log","-1","--pretty=%s"),"W642 COLLECTED");
      assert.equal(git(repo,"log","--format=%s","--grep=^Merge W642$"),"Merge W642");
      assert.ok(!fs.existsSync(path.join(repo,".worktrees/collect-W642")),"successful collection retires the integration worktree");
    }finally{remove(repo);}
  }
  {
    // 2026-10-19 W671: a tracked report.md modified in main (a dispatch's last message) and a leftover integration worktree from a
    // failed collect no longer block the retry.
    const repo=fixture();
    try{
      fs.writeFileSync(path.join(repo,"plan/orders/W642/report.md"),"old report\n"); git(repo,"add","plan/orders/W642/report.md"); git(repo,"commit","-m","tracked report");
      const sha=laneCommit(repo,{"lane.txt":"lane\n","plan/orders/W642/report.md":"lane report\n"});
      fs.writeFileSync(path.join(repo,"plan/orders/W642/report.md"),"dispatch last message\n");
      git(repo,"worktree","add","--detach",path.join(repo,".worktrees","collect-W642"),"HEAD");
      const result=collect(repo,sha,'node -e "process.exit(0)"');
      assert.equal(result.status,0,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_OK W642/);
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.md"),"utf8").replaceAll("\r\n","\n"),"lane report\n");
      assert.equal(fs.readFileSync(path.join(repo,"plan/orders/W642/report.lane-copy.md"),"utf8"),"dispatch last message\n","the modified local report is kept as a copy");
      assert.ok(!fs.existsSync(path.join(repo,".worktrees/collect-W642")));
    }finally{remove(repo);}
  }
  {
    const repo=fixture();
    try{
      const sha=laneCommit(repo,{"lane.txt":"lane\n"}); const preHead=git(repo,"rev-parse","HEAD");
      const result=collect(repo,sha,'node -e "process.exit(1)"');
      assert.equal(result.status,66,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_GATE_FAILED W642 see plan\/orders\/W642\/collect_gate\.log/);
      assert.equal(git(repo,"rev-parse","HEAD"),preHead,"gate failure must leave main HEAD unchanged without a revert commit");
      assert.ok(!fs.existsSync(path.join(repo,".worktrees/collect-W642")),"gate failure retires the integration worktree");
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
      assert.notEqual(spawnSync("git",["rev-parse","--verify","MERGE_HEAD"],{cwd:repo,encoding:"utf8"}).status,0,"conflict must be aborted in its integration worktree");
      assert.ok(!fs.existsSync(path.join(repo,".worktrees/collect-W642")),"conflict retires the integration worktree");
    }finally{remove(repo);}
  }
  {
    const repo=fixture();
    try{
      const sha=laneCommit(repo,{"lane.txt":"lane\n"});
      const command='printf "director\\n" > "$MAIN_WORKTREE_ROOT/director.txt" && git -C "$MAIN_WORKTREE_ROOT" add director.txt && git -C "$MAIN_WORKTREE_ROOT" commit -m "director during gate"';
      const result=collect(repo,sha,command);
      assert.equal(result.status,0,result.stderr+result.stdout);
      assert.match(result.stdout,/COLLECT_OK W642/);
      assert.equal(fs.readFileSync(path.join(repo,"director.txt"),"utf8").replaceAll("\r\n","\n"),"director\n","director commit made during the gate remains on main");
      assert.equal(fs.readFileSync(path.join(repo,"lane.txt"),"utf8").replaceAll("\r\n","\n"),"lane\n","gated lane merge is added after the director commit");
      const history=git(repo,"log","--format=%s");
      assert.ok(history.includes("director during gate")&&history.includes("Merge W642 (gated at "),"final main history contains both the director commit and the gated integration");
    }finally{remove(repo);}
  }
  const laneSource=fs.readFileSync(path.join(root,"plan/tools/lane.sh"),"utf8");
  const collectSource=fs.readFileSync(path.join(root,"plan/tools/collect_lane.sh"),"utf8");
  assert.ok(!collectSource.includes("git revert"),"collect_lane.sh never reverts main after a failed gate");
  assert.ok(collectSource.includes('git worktree add --detach "$integration" "$pre"')&&collectSource.includes('git -C "$integration" merge --no-ff -m "Merge $id"'),"the candidate is merged in a detached integration worktree");
  assert.ok(!collectSource.includes("tracked modifications in main worktree"),"collect no longer refuses a changing main worktree");
  assert.ok(collectSource.includes("export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.longpaths GIT_CONFIG_VALUE_0=true"),"the integration gate enables git long paths (Windows 260-character limit)");
  assert.ok(collectSource.includes('cygpath -w "$main_root/build/runtime/venv-cv/Scripts/python.exe"')&&collectSource.includes('cygpath -w "$main_root/node_modules"'),"the integration gate uses the MAIN checkout venv and node_modules by absolute path (the integration worktree has neither)");
  const retireSource=fs.readFileSync(path.join(root,"plan/tools/retire_worktrees.sh"),"utf8");
  assert.ok(!/\^\(W\[0-9A-Z\]\+\|collect-W/.test(retireSource),"retire keeps accepting every current lane name (e.g. W648a, collect-W650)");
  // 2026-10-18 live retire of W650: a relative root broke `cd "$wt" && ... < "$out/..."` and made the cache env roots relative.
  assert.ok(!/^\s*root=\.\s*$/m.test(retireSource)&&!/root=\.\s*$/m.test(collectSource),"collect and retire keep an absolute repository root");
  assert.ok(collectSource.includes('git -C "$integration" diff --name-only "$pre"..HEAD -- plan/tools/')&&collectSource.includes("git -C \"$integration\" ls-files 'plan/tools/test_*.mjs'")&&collectSource.includes('grep -Fq -- "$changed_base" "$integration/$test_file"')&&collectSource.includes('node "$test_file"')&&collectSource.includes('COLLECT_TEST_CMD+x'),"collect_lane.sh selects changed and dependent plan/tools tests outside fixture mode");
  // 2026-10-19: the gate shares the git-common-dir test cache with ship preship, and a batched integration moves other orders'
  // untracked report.md lane copies aside before the final merge.
  assert.ok(!collectSource.includes("TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT")&&!collectSource.includes("TQP_TEST_LOCAL_REUSE_LEDGER_ROOT"),"the collect gate uses the shared test cache, not a cold integration-local cache");
  assert.ok(collectSource.includes('git -C "$integration" diff --name-only --diff-filter=A "$pre"..HEAD')&&collectSource.includes('report.lane-copy.md'),"batched collects move untracked lane report copies aside before merging into main");
  // collect-accepts-lettered-order-ids (2026-10-19: lane.sh dispatched W688a but collect refused "bad order id: W688a").
  {
    const collectSource=fs.readFileSync(path.join(root,"plan/tools/collect_lane.sh"),"utf8");
    const patterns=[...collectSource.matchAll(/\[\[ "\$id" =~ (\^W\S+) \]\]/g)].map(match=>new RegExp(match[1]));
    assert.equal(patterns.length,2,"both collect modes validate the order id");
    for(const pattern of patterns){
      for(const id of ["W642","W688a","W685e","W12AB"])assert.match(id,pattern,`collect accepts ${id}`);
      for(const id of ["W1/../x","w12","W 1",""])assert.doesNotMatch(id,pattern,`collect refuses ${JSON.stringify(id)}`);
    }
  }
  assert.ok(laneSource.includes("lane refused: design changes a schema but has no Consumers: line"),"lane.sh must refuse schema designs without Consumers:");
  // lane-codex-listed-accounts-first (DECISIONS "Overnight 2026-10-18"): listed homes (B, C) rotate first; the default home is last.
  const homes=laneSource.match(/codex_all_homes\(\) \{\n([\s\S]*?)\n\}/)?.[1]?.split("\n").map(line=>line.trim())||[];
  assert.deepEqual(homes.map(line=>line.startsWith("[ -f")?"listed":line),["listed",'echo "default"'],"lane.sh lists the extra Codex homes before the default home");
  // 2026-10-27: like engine:release, a test that also fails alone at the base commit is pre-existing (collected, recorded); a failure
  // the merge introduces still blocks.
  for(const scenario of [
    {name:"pre-existing",baseTest:"process.exit(1)\n",expectCollected:true},
    {name:"regression",baseTest:"process.exit(0)\n",laneTest:"process.exit(1)\n",expectCollected:false},
    {name:"load-only",baseTest:"process.exit(0)\n",expectCollected:true,loadFlake:true},
  ]){
    const repo=fixture();
    try{
      fs.writeFileSync(path.join(repo,"plan","tools","known_fail.mjs"),scenario.baseTest);git(repo,"add","plan/tools/known_fail.mjs");git(repo,"commit","-m","base test");
      const sha=laneCommit(repo,{"lane.txt":"lane\n",...(scenario.laneTest?{"plan/tools/known_fail.mjs":scenario.laneTest}:{})});
      const result=collect(repo,sha,'node -e "console.log(\'FAIL plan/tools/known_fail.mjs exit=1\');process.exit(1)"');
      const gateLog=fs.readFileSync(path.join(repo,"plan/orders/W642/collect_gate.log"),"utf8");
      if(scenario.expectCollected){
        assert.equal(result.status,0,`${scenario.name}: ${result.stderr}${result.stdout}`);
        assert.match(gateLog,scenario.loadFlake?/COLLECT_LOAD_FLAKE plan\/tools\/known_fail\.mjs/:/COLLECT_PREEXISTING_FAILURE plan\/tools\/known_fail\.mjs/,"passing alone on base and merged is load-only; failing at base is pre-existing");
        assert.match(fs.readFileSync(path.join(repo,"plan/orders/W642/COLLECTED.md"),"utf8"),/gate=pass-preexisting:1 /,"the collection record names the pre-existing failures");
      }else{
        assert.equal(result.status,66,`${scenario.name}: a failure the base does not have blocks`);
        assert.match(gateLog,/COLLECT_NEW_FAILURE plan\/tools\/known_fail\.mjs/);
      }
      assert.ok(!fs.existsSync(path.join(repo,".worktrees/collect-W642-base")),`${scenario.name}: the base worktree is retired`);
    }finally{remove(repo);}
  }
});
