import assert from "node:assert/strict";
import {buildQualificationMatrix,runQualificationCell} from "./lib/gemini_qualification.mjs";
const config={publishedLimits:{"gemini-3.5-flash-lite":{rpm:15,tpm:250000,rpd:500},"gemini-zero":{status:"zero-quota"}}};
const key={label:"GEMINI_API_KEY_3",fingerprint:"1234567890abcdef",value:"never-persist-this-secret"}; const matrix=buildQualificationMatrix({config,keys:[key]});
assert.equal(matrix.cells.length,1); assert.equal(matrix.cells[0].model,"gemini-3.5-flash-lite");
const cell=await runQualificationCell({matrix,key,model:matrix.cells[0].model,probe:async()=>({ok:true,validKey:true,latencyMs:7,providerRequestId:"req-123"}),now:new Date("2026-10-02T00:00:00Z")});
assert.equal(cell.status,"AVAILABLE"); assert.equal((await runQualificationCell({matrix,key,model:cell.model,probe:async()=>{throw Error("must resume")}})).attempts,1);
assert.ok(!JSON.stringify(matrix).includes(key.value)); assert.equal(matrix.cells[0].keyLabel,"GEMINI_API_KEY_3");
console.log("test_gemini_qualification: PASS");
