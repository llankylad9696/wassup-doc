#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {test} from "node:test";
import {checkCrlf,checkHandoff,checkMaintenance,checkMemory,checkWorkitems,checkWatch} from "./director_guard.mjs";
import {writeMaintenanceDigest} from "../../build/tools/lib/maintenance_digest.mjs";

function fixture(fn){const root=fs.mkdtempSync(path.join(os.tmpdir(),"director-guard-"));try{return fn(root);}finally{fs.rmSync(root,{recursive:true,force:true});}}
function write(root,name,body){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);return file;}
test("crlf rejects staged CRLF only when HEAD had LF",()=>{
  const before=Buffer.from("one\ntwo\n"),headRead=()=>({status:0,stdout:before});
  const gitRead=(_,args)=>args[0]==="diff"?Buffer.from("one.txt\0"):Buffer.from("one\r\ntwo\r\n");
  assert.match(checkCrlf("fixture",{gitRead,headRead}).lines.join(" "),/one.txt.*CRLF/);
  assert.equal(checkCrlf("fixture",{gitRead:(_,a)=>a[0]==="diff"?Buffer.from("one.txt\0"):before,headRead}).ok,true);
  assert.equal(checkCrlf("fixture",{gitRead,headRead:()=>({status:1,stdout:Buffer.alloc(0)})}).ok,true);
});

test("handoff requires the last numbered update after code commit while running",()=>fixture(root=>{
  const gitRead=()=>Buffer.from(String(Date.parse("2021-01-01T00:00:00Z")/1000));
  write(root,"plan/HANDOFF_CODEX_20261004.md","## UPDATE 1 (2020-01-01 00:00 SAST)\n");
  assert.match(checkHandoff(root,{running:true,gitRead}).lines.join(" "),/UPDATE 1 is older/);
  write(root,"plan/HANDOFF_CODEX_20261004.md","## UPDATE 2 (2099-01-01 00:00 SAST)\n");assert.equal(checkHandoff(root,{running:true,gitRead}).ok,true);
  assert.equal(checkHandoff(root,{running:false}).ok,true);
  // The newest UPDATE is judged in either header style; an old SAST-style header never masks it.
  write(root,"plan/HANDOFF_CODEX_20261004.md","## UPDATE 2 (2099-01-01 00:00 SAST)\n## UPDATE 3 - 2020-01-01 ~09:52 local\n");
  assert.match(checkHandoff(root,{running:true,gitRead}).lines.join(" "),/UPDATE 3 is older/);
  write(root,"plan/HANDOFF_CODEX_20261004.md","## UPDATE 2 (2020-01-01 00:00 SAST)\n## UPDATE 3 - 2099-01-01 ~09:52 local\n");
  assert.equal(checkHandoff(root,{running:true,gitRead}).ok,true);
  write(root,"plan/HANDOFF_CODEX_20261004.md","## UPDATE 2 (2099-01-01 00:00 SAST)\n## UPDATE 3 - no date\n");
  assert.match(checkHandoff(root,{running:true,gitRead}).lines.join(" "),/UPDATE 3 header has no parseable date/);
}));

test("memory requires valid registry pointers or superseded markers",()=>fixture(root=>{
  const reg=write(root,"registry.json",JSON.stringify({rules:[{id:"known-rule"}]}));const mem=path.join(root,"memory");
  write(root,"memory/feedback_valid.md","---\nregistry: known-rule\n---\n");
  write(root,"memory/project_old.md","---\nsuperseded: true\n---\n");
  write(root,"memory/feedback_missing.md","---\nname: missing\n---\n");
  write(root,"memory/project_unknown.md","---\nregistry: unknown\n---\n");
  write(root,"memory/feedback_nested.md","---\nname: nested\nmetadata:\n  registry: known-rule\n  type: feedback\n---\n");
  write(root,"memory/project_nested_old.md","---\nmetadata:\n  superseded: true\n---\n");
  const lines=checkMemory(mem,reg).lines;assert.equal(lines.length,2);assert(lines.some(x=>x.includes("feedback_missing")));assert(lines.some(x=>x.includes("project_unknown")));
}));

test("project memory may point at an existing repo document; feedback memory may not",()=>fixture(root=>{
  const reg=write(root,"registry.json",JSON.stringify({rules:[]}));const mem=path.join(root,"memory");
  write(root,"memory/project_plan.md","---\nrepo: plan/tools/director_guard.mjs\n---\n");
  write(root,"memory/project_nested_plan.md","---\nmetadata:\n  repo: plan/tools/director_guard.mjs\n---\n");
  write(root,"memory/project_gone.md","---\nrepo: plan/no_such_plan.md\n---\n");
  write(root,"memory/project_escape.md","---\nrepo: ../outside.md\n---\n");
  write(root,"memory/feedback_rule.md","---\nrepo: plan/tools/director_guard.mjs\n---\n");
  const lines=checkMemory(mem,reg).lines;assert.equal(lines.length,3);
  assert(lines.some(x=>x.includes("project_gone")&&x.includes("not an existing file")));assert(lines.some(x=>x.includes("project_escape")));assert(lines.some(x=>x.includes("feedback_rule")&&x.includes("missing registry")));
}));

test("workitems proxy catches old unlinked orders and accepts linked ones",()=>fixture(root=>{
  const file=write(root,"plan/orders/auto/old.md","# work item\n");const old=new Date(Date.now()-90000000);fs.utimesSync(file,old,old);
  assert.equal(checkWorkitems(root).lines.length,1);
  write(root,"plan/orders/W1/order.md","Consumes plan/orders/auto/old.md\n");assert.equal(checkWorkitems(root).ok,true);
}));

test("watch reuses selected job and watcher classification for blocked and failed logs",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"director-watch-"));try{
    write(root,"production/jobs/current/job.json",JSON.stringify({jobId:"current",episode:"EP001",pipelineId:"p00-p13-v1",state:{status:"blocked"}}));
    write(root,"build/production_mode.json",JSON.stringify({episode:"EP001"}));
    const log=write(root,"watch.log",JSON.stringify({status:"ACTIVE",jobId:"other"})+"\n");
    const state={status:"blocked"},snapshot={root,jobId:"current",episode:"EP001",jobStatus:"blocked",state,states:Array.from({length:14},(_,i)=>({id:`P${String(i).padStart(2,"0")}`,state:"NOT_STARTED"}))};
    let result=await checkWatch(root,log,{snapshotReader:async()=>snapshot});assert(result.lines.some(x=>x.includes("current job")));
    write(root,"watch.log",JSON.stringify({status:"BLOCKED",jobId:"current"})+"\n");
    result=await checkWatch(root,log,{snapshotReader:async()=>snapshot});assert.equal(result.ok,true);
    snapshot.jobStatus="failed";snapshot.state={status:"failed",failure:{code:"fixture"}};
    result=await checkWatch(root,log,{snapshotReader:async()=>snapshot});assert(result.lines.some(x=>x.includes("FAILED")));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("lane order evidence guard rejects missing START FROM, HISTORY and Acceptance before dispatch",()=>{
  const source=fs.readFileSync(new URL("./lane.sh",import.meta.url),"utf8");
  for(const phrase of ["START FROM:","HISTORY:","Acceptance","exit 69"])assert(source.includes(phrase));
  assert.match(source,/grep -qiE '\^START FROM:/);assert.match(source,/grep -qiE '\^HISTORY:/);
});
test("lane effort: Luna on the Fast tier, high for facts/mechanical, xhigh for implementation; LANE_EFFORT refuses max (2026-10-19)",()=>{
  const source=fs.readFileSync(new URL("./lane.sh",import.meta.url),"utf8");
  assert.match(source,/case "\$model" in \*luna\*\) case "\$\{kind:-\}" in facts\|mechanical\) effort=high ;; \*\) effort=xhigh ;; esac ;; esac/);
  assert.match(source,/case "\$LANE_EFFORT" in low\|medium\|high\|xhigh\) effort="\$LANE_EFFORT" ;;/);
  assert.match(source,/\*luna\*\) default_tier=priority ;;/);
  assert.match(source,/LANE_EFFORT '\$LANE_EFFORT' is not allowed[^\n]*exit 67/);
});

test("maintenance shows unlinked high findings until a director order names the auto order (W744)",()=>fixture(root=>{
  fs.mkdirSync(path.join(root,"plan/tools"),{recursive:true});
  const now=new Date("2026-10-25T06:00:00Z");
  const digest=writeMaintenanceDigest({root,findings:[{type:"npm-audit-high",severity:"high",message:"4 high"}],now});
  let result=checkMaintenance(root,{now:now.getTime()});
  assert.equal(result.ok,false);assert.match(result.lines[0],/npm-audit-high/);
  write(root,"plan/orders/W1/W1.opus.md",`dependency release covers ${digest.high[0].orderPath}`);
  assert.equal(checkMaintenance(root,{now:now.getTime()}).ok,true);
}));
