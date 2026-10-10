import test from "node:test";
import assert from "node:assert/strict";
import {createBoundedRequest, verifyBoundedRequest, validateBoundedWireResponse, validateBoundedCompletion, CODEX_CLI_OVERHEAD_TOKENS} from "./lib/codex_bounded_response.mjs";

const hash = `sha256:${"a".repeat(64)}`;
const schema = {type:"object",additionalProperties:false,required:["ok"],properties:{ok:{type:"boolean"}}};
const permissiveSchema = {type:"object",additionalProperties:false,required:[],properties:{"ab":{},"\u00e9":{}}};
function prepare({tokens=100,contract=permissiveSchema,ceiling=131072}={}) { return createBoundedRequest({taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",reasoningEffort:"medium",requestedOutputTokens:tokens,request:{systemText:"stable",userText:"payload",responseContract:contract},policyHash:hash,launcher:{launcherHash:hash,version:"fixture"},preparedRequestId:"fixture-request",boundedContextCeilingTokens:ceiling,clock:()=>1000}); }
function wire(payload) { return JSON.stringify({payload}); }

test("bounded admission is distinct from native reservation",()=>{
 const {budget,boundedResponse,stdinPayload,wireSchema}=prepare();
 assert.equal(budget.admissionClass,"bounded-response-v1");assert.equal(budget.reservationSupported,false);assert.equal(budget.measurementStatus,"unavailable");assert.equal(budget.inputTokens,null);assert.equal(boundedResponse.requestedOutputTokens,100);assert.equal(boundedResponse.maxResponseBytes,400);assert.equal(boundedResponse.maxWireBytes,2656);assert.deepEqual(Object.keys(wireSchema),["type","additionalProperties","required","properties"]);assert.match(stdinPayload,/100 logical output tokens and 400 UTF-8 bytes/);assert.match(stdinPayload,/no native token reservation is claimed/);
});

test("bounded response accepts exact UTF-8 byte limit and rejects one-byte overflow",()=>{
 const {boundedResponse}=prepare({tokens:2});
 const ascii=validateBoundedWireResponse({rawText:wire('{"ab":1}'),boundedResponse,finishReason:"completed",terminalEventType:"turn.completed"});
 assert.equal(Buffer.byteLength(ascii.text),boundedResponse.maxResponseBytes);
 const accepted=validateBoundedWireResponse({rawText:wire('{"é":1}'),boundedResponse,finishReason:"completed",terminalEventType:"turn.completed"});
 assert.equal(Buffer.byteLength(accepted.text),boundedResponse.maxResponseBytes);assert.deepEqual(accepted.value,{"é":1});
 assert.throws(()=>validateBoundedWireResponse({rawText:wire('{"é":10}'),boundedResponse,finishReason:"completed",terminalEventType:"turn.completed"}),e=>e.code==="oversized-completion");
});

test("bounded validation rejects absent terminal evidence and a changed caller schema",()=>{
 const contract={type:"object",additionalProperties:false,required:["ok"],properties:{ok:{type:"boolean"}}};
 const {boundedResponse}=prepare({tokens:100,contract});
 assert.throws(()=>validateBoundedWireResponse({rawText:wire('{"ok":true}'),boundedResponse,finishReason:"length",terminalEventType:"turn.completed",responseContract:contract}),e=>e.code==="truncated-completion");
 assert.throws(()=>validateBoundedWireResponse({rawText:wire('{"ok":true}'),boundedResponse,finishReason:"completed",terminalEventType:"turn.completed",responseContract:{type:"object"}}),e=>e.code==="invalid-structured-completion");
});

test("bounded wire rejects malformed wrapper and invalid or multiple payload JSON",()=>{
 const {boundedResponse}=prepare();
 for(const rawText of ["", "not json", "```json\n{}\n```", JSON.stringify({payload:"{}",extra:true}), wire(""), wire("{} {}"), wire("[]")]) assert.throws(()=>validateBoundedWireResponse({rawText,boundedResponse,finishReason:"completed",terminalEventType:"turn.completed"}));
});

test("bounded response enforces supplied schema",()=>{
 const {boundedResponse}=prepare({contract:schema});
 const decoded=validateBoundedWireResponse({rawText:wire('{"ok":true}'),boundedResponse,finishReason:"completed",terminalEventType:"response.completed",responseContract:schema});
 assert.deepEqual(decoded.value,{ok:true});assert.throws(()=>validateBoundedWireResponse({rawText:wire('{"ok":"yes"}'),boundedResponse,finishReason:"completed",terminalEventType:"response.completed",responseContract:schema}),e=>e.code==="invalid-structured-completion");
 const done=validateBoundedCompletion({text:decoded.text,boundedResponse,validation:decoded.validation,responseContract:schema});assert.deepEqual(done.value,{ok:true});
 assert.throws(()=>validateBoundedCompletion({text:decoded.text,boundedResponse,validation:{...decoded.validation,wireBytes:999999},responseContract:schema}),e=>e.code==="invalid-structured-completion");
});
test("bounded preparation rejects changed request policy launcher and identity hashes",()=>{
 const request={systemText:"stable",userText:"payload",responseContract:permissiveSchema},launcher={launcherHash:hash,version:"fixture"},input={taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",reasoningEffort:"medium",requestedOutputTokens:10,request,policyHash:hash,launcher,preparedRequestId:"prepared",boundedContextCeilingTokens:32768,clock:()=>1000},built=createBoundedRequest(input),base={...input,boundedResponse:built.boundedResponse,budget:built.budget,clock:()=>1001};
 assert.deepEqual(verifyBoundedRequest(base).wireSchema,built.wireSchema);
 for(const altered of [{request:{...request,userText:"changed"}},{policyHash:`sha256:${"b".repeat(64)}`},{launcher:{...launcher,launcherHash:`sha256:${"c".repeat(64)}`}},{accountId:"codex-b"},{boundedResponse:{...built.boundedResponse,evidenceHash:`sha256:${"d".repeat(64)}`}}]) assert.throws(()=>verifyBoundedRequest({...base,...altered}),e=>e.code==="output-budget-rejected");
});

test("bounded admission requires a strict schema and accounts for UTF-8 request bytes plus output headroom",()=>{assert.throws(()=>prepare({contract:null}),e=>e.code==="output-budget-rejected");assert.throws(()=>prepare({ceiling:1}),e=>e.code==="output-budget-rejected");const admitted=prepare({tokens:100});assert.equal(admitted.boundedResponse.requestBytes,Buffer.byteLength(admitted.stdinPayload,"utf8")+Buffer.byteLength(JSON.stringify(admitted.wireSchema),"utf8"));assert.equal(admitted.boundedResponse.estimatedInputTokens,Math.ceil(admitted.boundedResponse.requestBytes/2)+CODEX_CLI_OVERHEAD_TOKENS);assert.equal(admitted.boundedResponse.reservedOutputTokens,135);});
test("bounded response admits schema-bound Codex route",()=>{const admitted=prepare({contract:schema});assert.equal(admitted.boundedResponse.request.responseContract,schema);assert.equal(admitted.budget.admissionClass,"bounded-response-v1");});
test("bounded route without schema rejects",()=>{assert.throws(()=>prepare({contract:null}),error=>error.code==="output-budget-rejected");});
test("unknown context ceiling rejects",()=>{assert.throws(()=>prepare({ceiling:null}),error=>error.code==="output-budget-rejected");});
test("oversized request rejects before process start",()=>{assert.throws(()=>createBoundedRequest({taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",reasoningEffort:"medium",requestedOutputTokens:16000,request:{systemText:"s".repeat(80_000),userText:"u",responseContract:permissiveSchema},policyHash:hash,launcher:{launcherHash:hash,version:"fixture"},preparedRequestId:"oversized",boundedContextCeilingTokens:32768,clock:()=>1000}),error=>error.code==="output-budget-rejected");});
test("truncated and extra output rejects",()=>{const {boundedResponse}=prepare();assert.throws(()=>validateBoundedWireResponse({rawText:wire("{} {}"),boundedResponse,finishReason:"completed",terminalEventType:"turn.completed"}),error=>error.code==="invalid-structured-completion");assert.throws(()=>validateBoundedWireResponse({rawText:wire("{}"),boundedResponse,finishReason:"length",terminalEventType:"turn.completed"}),error=>error.code==="truncated-completion");});
