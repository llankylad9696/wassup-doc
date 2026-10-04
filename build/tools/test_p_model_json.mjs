import test from "node:test";
import assert from "node:assert/strict";
import {parsePModelJson} from "./lib/p_model_json.mjs";

const root=process.cwd();
test("P model parser accepts plain, fenced and prose wrapped JSON",()=>{
 for(const text of ['{"ok":true,"text":"brace } and \\\" quote"}','```json\n{"ok":true}\n```','Here is the result:\n{"ok":true}\nDone.'])assert.equal(parsePModelJson({text},{root,taskName:"fixture"}).value.ok,true);
});
test("P model parser rejects incomplete outer values, competing roots and empty replies",()=>{
 for(const text of ['{"outer":{"ok":true}','[{"ok":true}','{"ok":true} {"ok":false}',''])assert.throws(()=>parsePModelJson({text},{root,taskName:"fixture"}),error=>["truncated-completion","invalid-structured-completion"].includes(error.errorClass));
});
test("P model parser preserves typed pre-dispatch errors and reports bounded diagnostics",()=>{
 assert.throws(()=>parsePModelJson({errorClass:"output-budget-rejected",code:"OUTPUT_BUDGET_REJECTED",reason:"not dispatched",completionStatus:"rejected-before-dispatch"},{root,taskName:"fixture"}),error=>error.code==="OUTPUT_BUDGET_REJECTED"&&error.errorClass==="output-budget-rejected");
 assert.throws(()=>parsePModelJson({text:'{"api_key":"very-secret-value", broken'},{root,taskName:"fixture"}),error=>error.diagnostic.rawLengthChars>0&&!error.message.includes("very-secret-value")&&error.message.length<=600);
});
