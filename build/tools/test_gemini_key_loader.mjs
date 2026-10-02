import assert from "node:assert/strict";
import {loadGeminiKeys} from "./lib/gemini_key_loader.mjs";
import {buildQualificationMatrix} from "./lib/gemini_qualification.mjs";
const config={geminiKeyPool:{keyEnvNames:["GEMINI_API_KEY","GEMINI_API_KEY_2","GEMINI_API_KEY_23"]},publishedLimits:{"gemini-3.5-flash-lite":{rpm:15,tpm:250000,rpd:500}}};
const keys=loadGeminiKeys({env:{GEMINI_API_KEY:"secret-one",GEMINI_API_KEY_2:"secret-two",GEMINI_API_KEY_23:"secret-three"},config});
assert.deepEqual(keys.map(row=>row.label),["GEMINI_API_KEY","GEMINI_API_KEY_2","GEMINI_API_KEY_3","GEMINI_API_KEY_4","GEMINI_API_KEY_5","GEMINI_API_KEY_6","GEMINI_API_KEY_7","GEMINI_API_KEY_8","GEMINI_API_KEY_9","GEMINI_API_KEY_10","GEMINI_API_KEY_11","GEMINI_API_KEY_12","GEMINI_API_KEY_13","GEMINI_API_KEY_14","GEMINI_API_KEY_15","GEMINI_API_KEY_16","GEMINI_API_KEY_17","GEMINI_API_KEY_18","GEMINI_API_KEY_19","GEMINI_API_KEY_20","GEMINI_API_KEY_21","GEMINI_API_KEY_22","GEMINI_API_KEY_23"].filter(label=>["GEMINI_API_KEY","GEMINI_API_KEY_2","GEMINI_API_KEY_23"].includes(label)));
const matrix=buildQualificationMatrix({config,keys});assert.equal(matrix.cells.length,3);assert.ok(!JSON.stringify(matrix).includes("secret-one"));
console.log("test_gemini_key_loader: PASS");
