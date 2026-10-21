#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {loadExecutionMap,validateExecutionMap} from "./execution_map.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {loadProductionStageRegistry} from "../../engine/registry/stage_registry.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const map=loadExecutionMap(root),checked=validateExecutionMap(map),pkg=JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8"));
assert.equal(checked.valid,true,checked.errors.join("; "));
assert.equal(map.pipelineId,"p00-p13-v1");
assert.deepEqual(map.stages.map(row=>row.id),Array.from({length:14},(_,i)=>`P${String(i).padStart(2,"0")}`));
assert.deepEqual(map.phases.map(row=>[row.id,row.steps]),map.stages.map(row=>[row.id,[row.id]]));
assert.deepEqual(map.concurrency,{maxActiveJobs:1,maxActiveStagesPerJob:1,maxActiveProviderUnits:1,sideStages:[]});
const registry=await loadProductionStageRegistry({root});
assert.deepEqual(registry.map(row=>row.id),map.stages.map(row=>row.id));
const stageKeys=["id","name","stageRunnerName","script","executable","requires","next","requiresNarrationAlignment","evidence","gate","recovery","concurrency","owner"].sort();
for(const stage of map.stages){
  assert.deepEqual(Object.keys(stage).sort(),stageKeys,`${stage.id} must use the strict map row contract`);
  assert.equal(stage.requires.length,stage.id==="P00"?0:1);
  assert.deepEqual(stage.requires,stage.id==="P00"?[]:[`P${String(Number(stage.id.slice(1))-1).padStart(2,"0")}`]);
  assert.equal(stage.next,stage.id==="P13"?null:`P${String(Number(stage.id.slice(1))+1).padStart(2,"0")}`);
  assert.equal(stage.owner,"persistent-supervisor");
  assert.deepEqual(stage.gate,{id:`${stage.id.toLowerCase()}-gate-v1`,validator:`validate${stage.id}`,module:"build/tools/lib/p_stage_gates.mjs",mode:"enforce"});
  assert.equal(typeof validatePxx[stage.id],"function");
  assert.equal(stage.script,stage.id.toLowerCase());
  assert.equal(stage.stageRunnerName,stage.id);
  assert.deepEqual(stage.concurrency,{group:"episode-mutation",maxActive:1});
  assert.equal(stage.recovery.handler,"p-stage-checkpoint-v1");
  assert.equal(pkg.scripts[stage.script].includes(`stage_runner.mjs ${stage.id}`),true,`${stage.id} package route is missing`);
  assert(pkg.scripts[stage.script].includes(stage.executable),`${stage.id} route does not invoke its fixed executable`);
  assert.equal(fs.existsSync(path.join(root,stage.executable)),true,`${stage.id} executable is missing`);
}
const activePackages=new Set([...map.stages.map(stage=>stage.script),"autopilot","mode","pipeline:migrate","resume","cursor:refresh","state","verify:pipeline","autopilot:status","stage:timing","preflight:run","intake:authored"]);
const boundedOperatorPackages=new Set(["channel:propose","channel:approve","treatments:declare-capabilities","episode:clear"]);
for(const [name,command] of Object.entries(pkg.scripts))if(command.includes("build/tools/stage_runner.mjs")){
  assert(activePackages.has(name)||boundedOperatorPackages.has(name),`legacy stage package remains selectable: ${name}`);
  if(boundedOperatorPackages.has(name)){
    if(name==="episode:clear"){
      assert.match(command,/^node build\/tools\/stage_runner\.mjs episode-clear --next ".+" -- node build\/tools\/episode_clear\.mjs$/u,`${name} must remain the bounded user-confirmed episode clear route`);
    }else if(name==="treatments:declare-capabilities"){
      assert.match(command,/^node build\/tools\/stage_runner\.mjs treatments:declare-capabilities --next ".+" -- node build\/tools\/declare_treatment_capabilities\.mjs$/u,`${name} must remain a bounded treatment capability declaration route`);
    }else{
      assert.match(command,/^node build\/tools\/stage_runner\.mjs channel-profile-(?:propose|approve) --next ".+" -- node build\/tools\/channel_profile\.mjs (?:propose|approve)$/u,`${name} must remain a bounded channel profile operator route`);
    }
  }
}
// W309A: migration is journaled through stage_runner; --apply's gate check needs the wrapper capability.
assert.match(pkg.scripts["pipeline:migrate"],/^node build\/tools\/stage_runner\.mjs pipeline-migration --next ".+" -- node build\/tools\/migrate_p_pipeline\.mjs$/u,"guarded migration is a bounded, journaled operator route");
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,"build/audit/production_readiness_registry.json"),"utf8")).pipeline.expectedStageIds,map.stages.map(stage=>stage.id),"readiness inventory must bind the current P graph");
const altered=structuredClone(map);altered.stages[4].requires=["S12"];
assert.equal(validateExecutionMap(altered).valid,false,"legacy stage dependency must be rejected");
for (const stageId of ["P05","P06","P07"]) {
  const premature=structuredClone(map), stage=premature.stages.find(row=>row.id===stageId);
  stage.requires=[];
  assert.equal(validateExecutionMap(premature).valid,false,`W545 ${stageId} cannot bypass required preceding source evidence`);
}
process.stdout.write("production blueprint: PASS (P00-P13 map, gates, registry and package routes)\n");
