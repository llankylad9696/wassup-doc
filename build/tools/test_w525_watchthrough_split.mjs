import test from "node:test";
import assert from "node:assert/strict";
import {createBoundedRequest,verifyBoundedRequest} from "./lib/codex_bounded_response.mjs";
import {validateFinalWatchthroughReview} from "./lib/final_watchthrough.mjs";

const h="sha256:"+"a".repeat(64),contract={type:"object",additionalProperties:false,required:["verdict"],properties:{verdict:{enum:["PASS","FAIL"]}}};
test("bounded Luna image admission binds exact JPEG byte measurements and order",()=>{
 const input={taskName:"p12-independent-review",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",reasoningEffort:"high",requestedOutputTokens:1200,request:{systemText:"review",userText:"describe",responseContract:contract,imageAttachments:[{path:"one.jpg",sha256:h,byteLength:11000},{path:"two.jpg",sha256:"sha256:"+"b".repeat(64),byteLength:9000}]},policyHash:h,launcher:{launcherHash:h,version:"test"},preparedRequestId:"test-request",boundedContextCeilingTokens:131072,clock:()=>1000};
 const admitted=createBoundedRequest(input);
 assert.equal(admitted.boundedResponse.imageInputTokens,16384);
 assert.deepEqual(verifyBoundedRequest({boundedResponse:admitted.boundedResponse,budget:admitted.budget,request:input.request,taskName:input.taskName,model:input.model,accountId:input.accountId,transport:input.transport,reasoningEffort:input.reasoningEffort,requestedOutputTokens:input.requestedOutputTokens,policyHash:h,launcher:input.launcher,clock:()=>1001}).wireSchema,admitted.wireSchema);
 assert.throws(()=>verifyBoundedRequest({boundedResponse:admitted.boundedResponse,budget:admitted.budget,request:{...input.request,imageAttachments:[...input.request.imageAttachments].reverse()},taskName:input.taskName,model:input.model,accountId:input.accountId,transport:input.transport,reasoningEffort:input.reasoningEffort,requestedOutputTokens:input.requestedOutputTokens,policyHash:h,launcher:input.launcher,clock:()=>1001}),/does not match/);
});
test("split watch-through review rejects forged modality authorship and conjunction",()=>{
 const frame={path:"frame.jpg",sha256:"a".repeat(64)},audio={path:"audio.wav",sha256:"b".repeat(64)},sheet={schemaVersion:1,episode:"EP901",producerRunId:"producer",finalSha256:"c".repeat(64),samples:[{beat:"one",narration:"Narration",frames:[frame],audio,window:[0,1]}],sourceHashes:{source:"d".repeat(64)}};
 const row={beat:"one",frames:[frame],reviewInputSha256:"e".repeat(64),verdict:"PASS",narrationVisualMatch:true,textOverflow:false,observedNarration:"A blue rectangle",note:"shows: a blue rectangle | narration: matching words | verdict because: both media agree",authoredBy:{provider:"split-observer",model:"two",modality:"image/jpeg+audio/wav"},modalityVerdicts:[{verdict:"PASS",narrationVisualMatch:true,textOverflow:false,authoredBy:{provider:"gemini",model:"gemini-3.5-flash-lite",modality:"image/jpeg"},receipt:{provider:"gemini",model:"gemini-3.5-flash-lite",taskName:"gemini-watchthrough-image-observer",endpoint:"generateContent",finishReason:"STOP",requestId:"review-image",media:[{sha256:frame.sha256,mimeType:"image/jpeg"}]},mediaHashes:[frame.sha256]},{verdict:"PASS",authoredBy:{provider:"gemini",model:"gemini-3.5-flash-lite",modality:"audio/wav"},receipt:{provider:"gemini",model:"gemini-3.5-flash-lite",endpoint:"generateContent",finishReason:"STOP",requestId:"review-audio",media:[{sha256:frame.sha256},{sha256:audio.sha256,mimeType:"audio/wav"}]},mediaHashes:[audio.sha256]}]};
 const review={schemaVersion:1,episode:"EP901",reviewerRunId:"reviewer",reviewSheetSha256:"f".repeat(64),finalSha256:sheet.finalSha256,sourceHashes:sheet.sourceHashes,inputHashes:{one:row.reviewInputSha256},observerContract:"p12-split-watchthrough-v1",verdicts:[row]};
 const check=value=>validateFinalWatchthroughReview({episode:"EP901",sheet,review:value,expectedSheetSha256:review.reviewSheetSha256});
 assert.equal(check(review).ok,true);
 assert.equal(check({...review,verdicts:[{...row,modalityVerdicts:[row.modalityVerdicts[1],row.modalityVerdicts[0]]}]}).ok,false);
 assert.equal(check({...review,verdicts:[{...row,modalityVerdicts:[row.modalityVerdicts[0],{...row.modalityVerdicts[1],verdict:"FAIL"}]}]}).ok,false);
});
