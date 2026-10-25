#!/usr/bin/env node
import assert from "node:assert/strict";
import {assertStagePrerequisites,loadExecutionMap} from "./execution_map.mjs";

const map=loadExecutionMap(process.cwd());
assert.equal(map.stages.find(row=>row.id==="P02").requiresNarrationAlignment,false,"P02 creates current alignment");
for(const stage of map.stages.filter(row=>Number(row.id.slice(1))>=3&&Number(row.id.slice(1))<=12))assert.equal(stage.requiresNarrationAlignment,true,`${stage.id} must require word alignment`);
assert.throws(()=>assertStagePrerequisites({map,stageId:"P03",evidence:{P02:true}}),error=>error.code==="MISSING_FIELD","a prior receipt identity cannot substitute for current alignment");
process.stdout.write("test_alignment_gate: PASS (P02 receipt boundary and P03-P12 alignment prerequisites)\n");
