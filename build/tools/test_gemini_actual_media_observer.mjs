import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {activateBuildDelegation,authorizeMediaReviewTransmission} from "./lib/build_delegation.mjs";
import {createGeminiActualMediaObserver,validateGeminiActualMediaRequest,GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA} from "./lib/gemini_actual_media_observer.mjs";
import {runLlmTask,geminiConfiguredKeyBucketPairs} from "./lib/llm_client.mjs";
import {loadEnv} from "./lib/env.mjs";

const root=makeTestTempDir("gemini-actual-media-observer-");
const episode=assertFixtureEpisode(`EP${"9"}${"01"}`);
const copy=(rel)=>{const dest=path.join(root,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(process.cwd(),rel),dest);};
for(const file of ["build/config/llm_routing.json","build/config/provider_rate_limits.json","build/config/standing_user_authorizations.json"])copy(file);
const userStatement="Synthetic fixture transmission authority for isolated transport test only.";
activateBuildDelegation({root,actor:"agent",userStatement,reason:"isolated actual media observer transport test delegation",episode,expiresAt:new Date(Date.now()+60000).toISOString(),capabilities:["production-recovery"]});
authorizeMediaReviewTransmission({root,actor:"agent",userStatement,reason:"isolated actual media observer transport test",episodes:[episode],purposes:["actual-media-observation"],providers:["gemini"]});
const jpeg=await sharp({create:{width:2,height:2,channels:3,background:{r:20,g:140,b:220}}}).jpeg().toBuffer();
const wav=Buffer.alloc(46);wav.write("RIFF",0);wav.writeUInt32LE(38,4);wav.write("WAVE",8);wav.write("fmt ",12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write("data",36);wav.writeUInt32LE(2,40);wav.writeInt16LE(0,44);
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
const canonicalTest=value=>Array.isArray(value)?`[${value.map(canonicalTest).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonicalTest(value[key])}`).join(",")}}`:JSON.stringify(value);
fs.mkdirSync(path.join(root,"media"),{recursive:true});fs.writeFileSync(path.join(root,"media/frame.jpg"),jpeg);fs.writeFileSync(path.join(root,"media/voice.wav"),wav);
const request={schemaVersion:1,requestId:"fixture-review-call",episode,runId:"fixture-run",scope:"P05_OBSERVATION",itemId:"fixture-item",producer:{provider:"local-renderer",model:"renderer-v1",requestId:"producer-render-1",sessionId:null},frames:[{mediaId:"frame-1",path:"media/frame.jpg",sha256:hash(jpeg),mimeType:"image/jpeg"}],audio:[{mediaId:"voice-1",path:"media/voice.wav",sha256:hash(wav),mimeType:"audio/wav"}],promptQuestions:[{questionId:"q-image",mediaIds:["frame-1"],question:"What is visibly shown?"},{questionId:"q-audio",mediaIds:["voice-1"],question:"What sound is audible?"},{questionId:"q-pair",mediaIds:["frame-1","voice-1"],question:"Describe the visible and audible facts separately."}],qualificationPath:"build/qualification/not-qualified.json",spendAuthorityPath:"build/config/standing_user_authorizations.json"};
assert.equal(validateGeminiActualMediaRequest(request).requestId,request.requestId);
const imageOnly={...request,audio:[],promptQuestions:[request.promptQuestions[0]]};
assert.equal(validateGeminiActualMediaRequest(imageOnly).audio.length,0,"image-only review requests are valid for the P12 fallback");
assert.throws(()=>validateGeminiActualMediaRequest({...request,promptQuestions:[request.promptQuestions[1]]}));
assert.throws(()=>validateGeminiActualMediaRequest({...request,promptQuestions:[{...request.promptQuestions[0],mediaIds:["frame-1","frame-1"]},request.promptQuestions[1],request.promptQuestions[2]]}));
const observer=createGeminiActualMediaObserver({root});
assert.equal(observer.adapterId,"gemini-generate-content-image-audio-v1");
assert.equal(Object.hasOwn(GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA.properties,"mayAccept"),false); // the engine binds non-acceptance
assert.equal((await observer.observe({...request,producer:{...request.producer,requestId:request.requestId}})).code,"PROVENANCE_INVALID","same producer request identity is rejected before qualification or dispatch");

const priorGeminiEnv=new Map(),prevAgent=process.env.PRODUCTION_AGENT,oldFetch=globalThis.fetch;
for(const name of Object.keys(process.env).filter(name=>/^GEMINI_API_KEY(_\d+)?$/.test(name))){priorGeminiEnv.set(name,process.env[name]);delete process.env[name];}
for(let index=0;index<8;index++){const name=index===0?"GEMINI_API_KEY":`GEMINI_API_KEY_${index+1}`;priorGeminiEnv.set(name,priorGeminiEnv.get(name));process.env[name]=`fixture-gemini-key-${index+1}`;}
process.env.PRODUCTION_AGENT="agent";
const env={...loadEnv(root),...process.env},buckets=geminiConfiguredKeyBucketPairs(env).map(pair=>pair.bucketId);
const injectedResult=(args,verdict,answer,sequence)=>{
  const hashText=value=>hash(Buffer.from(value));
  const attached=new Set((args.actualMediaManifest||[]).map(m=>m.mediaId));
  const rows=request.promptQuestions.filter(q=>q.mediaIds.every(id=>attached.has(id))).map(q=>({questionId:q.questionId,mediaIds:q.mediaIds,answer}));
  const text=JSON.stringify({observations:rows,verdict,findings:[]}),startedAt=new Date().toISOString(),completedAt=new Date(Date.now()+1).toISOString();
  const media=args.actualMediaManifest||[];
  return {text,finishReason:"stop",responseId:`injected-response-${sequence}`,authoredBy:{promptSha256:hashText(`${args.systemText}\n---\n${args.userText}`)},usage:{inputTokens:10,outputTokens:10},mediaTransportEvidence:{requestId:args.actualMediaRequestId,provider:"gemini",model:"gemini-3.5-flash-lite",endpoint:"generateContent",providerProjectKeyBucket:buckets[0],providerResponseId:`injected-provider-response-${sequence}`,requestBodySha256:"a".repeat(64),responseBodySha256:hashText(text),responseSchemaSha256:hashText(canonicalTest(GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA)),inputTokenSource:"gemini-countTokens",tokenCount:10,countTokensCalls:1,startedAt,completedAt,finishReason:"STOP",media:media.map(m=>({...m}))}};
};
const observeInjected=async({verdicts,answers=[],audio=true,escalation={effectiveVerdict:"FAIL",outcome:"confirmed",receipt:{outcome:"confirmed"}},imageAnswer="image tie-break"})=>{
  let sequence=0;const calls=[];const runTask=async(_root,task,args)=>{calls.push({task,id:args.actualMediaRequestId});sequence++;if(task==="p12-media-tiebreak-image")return {text:JSON.stringify({observations:[{questionId:"q-image",mediaIds:["frame-1"],answer:imageAnswer}],verdict:"PASS",findings:[]}),responseId:"image-tiebreak-response",authoredBy:{provider:"claude-local",model:"claude-haiku-5-5"}};return injectedResult(args,verdicts[sequence-1],answers[sequence-1]||"synthetic observation",sequence);};
  const escalate=async()=>typeof escalation==="function"?escalation():escalation;const injected=createGeminiActualMediaObserver({root,runTask,escalate,qualificationMode:true});
  const req=audio?request:imageOnly;return {result:await injected.observe(req),calls};
};
// Qualification mode fingerprints the qualification file it is given; the injected cases need it to exist.
fs.mkdirSync(path.join(root,"build/qualification"),{recursive:true});fs.writeFileSync(path.join(root,"build/qualification/not-qualified.json"),"{}\n");
const confirmed=await observeInjected({verdicts:["PASS","PASS"],answers:[" Café\nBLUE ","café blue"]});
assert.equal(confirmed.result.observation.verdict,"PASS");assert.equal(confirmed.calls.length,2);assert.ok(confirmed.result.evidence.confirmationSha256);
const mismatch=await observeInjected({verdicts:["PASS","FAIL"],escalation:{effectiveVerdict:"FAIL",outcome:"overridden",receipt:{outcome:"overridden"}}});
assert.equal(mismatch.result.observation.verdict,"FAIL");
const thirdMajority=await observeInjected({verdicts:["PASS","FAIL","PASS"],escalation:{effectiveVerdict:"PASS",outcome:"unconfirmed",receipt:{outcome:"unconfirmed"}}});
assert.equal(thirdMajority.result.observation.verdict,"PASS");assert.ok(thirdMajority.result.evidence.calls.some(c=>c.requestId.endsWith("-third")));
const noMajority=await observeInjected({verdicts:["PASS","FAIL","UNCERTAIN"],answers:["one","two","three"],escalation:{effectiveVerdict:"PASS",outcome:"unconfirmed",receipt:{outcome:"unconfirmed"}}});
assert.equal(noMajority.result.observation.verdict,"FAIL");assert.ok(noMajority.result.observation.findings.some(f=>f.code==="UNCONFIRMED_ACCEPT"));
const imageTie=await observeInjected({verdicts:["PASS","FAIL"],audio:false,escalation:{effectiveVerdict:"PASS",outcome:"unconfirmed",receipt:{outcome:"unconfirmed"}}});
assert.equal(imageTie.calls.at(-1).task,"p12-media-tiebreak-image");assert.equal(imageTie.result.observation.verdict,"PASS");
const firstFail=await observeInjected({verdicts:["FAIL"],escalation:{effectiveVerdict:"FAIL",outcome:"confirmed",receipt:{outcome:"confirmed"}}});
assert.equal(firstFail.calls.length,1);assert.equal(firstFail.result.observation.verdict,"FAIL");
let generateBody=null,countBody=null,generateCalls=0,countCalls=0;
globalThis.fetch=async (url,options={})=>{
  const body=JSON.parse(options.body);
  if(String(url).includes(":countTokens")){countBody=body;countCalls++;return new Response(JSON.stringify({totalTokens:120}),{status:200,headers:{"content-type":"application/json"}});}
  generateCalls++;
  generateBody=body;
  const prompt=body.contents[0].parts.at(-1).text;
  const id=/requestId=([^;]+)/.exec(prompt)?.[1];
  const item=/itemId=([^;]+)/.exec(prompt)?.[1];
  const response={observations:request.promptQuestions.map(q=>({questionId:q.questionId,mediaIds:q.mediaIds,answer:"synthetic observation"})),verdict:"PASS",findings:[]};
  return new Response(JSON.stringify({responseId:`provider-fixture-response-${generateCalls}`,candidates:[{content:{parts:[{text:JSON.stringify(response)}]},finishReason:"STOP"}],usageMetadata:{promptTokenCount:120,candidatesTokenCount:50,totalTokenCount:170}}),{status:200,headers:{"content-type":"application/json"}});
};
try{
  const baseFields={task:"gemini-actual-media-observer",producer:request.producer,media:[{mimeType:"image/jpeg",sha256:hash(jpeg),byteLength:jpeg.length,partIndex:1},{mimeType:"audio/wav",sha256:hash(wav),byteLength:wav.length,partIndex:2}],questionsHash:hash(Buffer.from(JSON.stringify(request.promptQuestions))),criteriaHash:"criteria-v1",qualificationFingerprint:"a".repeat(64),spendAuthorityHash:"b".repeat(64),adapterHash:"c".repeat(64)};
  const ownerValidate=value=>{try{const response=JSON.parse(value.text);return Object.keys(response).sort().join("|")==="findings|observations|verdict"&&value.mediaTransportEvidence.requestId&&String(value.finishReason||"").toLowerCase()==="stop";}catch{return false;}};
  const dispatch=async({id,fields=baseFields,runId="fixture-run",jpegBytes=jpeg,questionText="Describe the visible and audible facts separately.",qualificationFingerprint="a".repeat(64),reuse=true}={})=>{
    const media=[{label:"frame-1 (image/jpeg)",mimeType:"image/jpeg",base64:jpegBytes.toString("base64")},{label:"voice-1 (audio/wav)",mimeType:"audio/wav",base64:wav.toString("base64")}];
    const userText=`Observe attached media. requestId=${id}; itemId=${request.itemId}; media ordinals: 1=frame-1; 2=voice-1. ${request.promptQuestions.map((q,i)=>i===2?questionText:q.questionId).join(" ")}`;
    return runLlmTask(root,"gemini-actual-media-observer",{episode,transmissionPurpose:"actual-media-observation",userText,media,jsonMode:true,responseJsonSchema:GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA,routeProvenance:{requestedProvider:"gemini",requestedModel:"gemini-3.5-flash-lite",adapterContractVersion:"gemini-generate-content-image-audio-v1",qualificationFingerprint,providerContextWindow:1048576,providerMaxOutputTokens:65536,allowedProviderProjectKeyBuckets:buckets},actualMediaRequestId:id,actualMediaManifest:[{mediaId:"frame-1",mimeType:"image/jpeg",sha256:hash(jpegBytes),byteLength:jpegBytes.length,partIndex:1},{mediaId:"voice-1",mimeType:"audio/wav",sha256:hash(wav),byteLength:wav.length,partIndex:2}],...(reuse?{modelCallReuse:{owner:"gemini-actual-media-observer",fields,validatorIdentityHash:`sha256:${"d".repeat(64)}`,validate:ownerValidate,runId,stageRunId:null,sessionId:null}}:{}),disableCache:true});
  };
  const routed=await dispatch({id:request.requestId});
  assert.equal(routed.errorClass,undefined,JSON.stringify(routed));
  assert.equal(ownerValidate(routed),true);
  assert.equal(routed.cacheHit,false);assert.equal(routed.mediaTransportEvidence.providerResponseId,"provider-fixture-response-1");
  const countMedia=countBody.contents[0].parts.filter(p=>p.inline_data);const sentMedia=generateBody.contents[0].parts.filter(p=>p.inline_data);
  assert.deepEqual(countMedia.map(p=>p.inline_data),sentMedia.map(p=>p.inline_data));
  assert.equal(sentMedia[0].inline_data.data,jpeg.toString("base64"));assert.equal(sentMedia[1].inline_data.data,wav.toString("base64"));
  assert.equal(routed.mediaTransportEvidence.media.length,2);
  const unowned=await dispatch({id:"fixture-unowned-after-store",reuse:false});assert.equal(unowned.cacheHit,false,"disableCache callers without an owner reuse contract still dispatch");
  const callsAfterFresh={generateCalls,countCalls};
  const reused=await dispatch({id:"fixture-review-call-next-run",runId:"fixture-run-next"});
  assert.equal(reused.cacheHit,true);assert.deepEqual(reused.mediaTransportEvidence,routed.mediaTransportEvidence);assert.equal(reused.authoredBy.requestId,routed.authoredBy.requestId);assert.equal(reused.mediaTransportEvidence.requestId,request.requestId);assert.deepEqual({generateCalls,countCalls},callsAfterFresh,"identical semantic call reuses without countTokens or provider transport");
  const changedProducer={...baseFields,producer:{...request.producer,requestId:"producer-render-2"}};
  assert.equal((await dispatch({id:"producer-change",fields:changedProducer})).cacheHit,false);
  const altJpeg=await sharp({create:{width:2,height:2,channels:3,background:{r:180,g:40,b:90}}}).jpeg().toBuffer();
  const changedMedia={...baseFields,media:[{...baseFields.media[0],sha256:hash(altJpeg),byteLength:altJpeg.length},baseFields.media[1]]};
  assert.equal((await dispatch({id:"media-change",fields:changedMedia,jpegBytes:altJpeg})).cacheHit,false);
  assert.equal((await dispatch({id:"criteria-change",fields:{...baseFields,criteriaHash:"criteria-v2"},questionText:"What exact colors and shapes are visible?"})).cacheHit,false);
  assert.equal((await dispatch({id:"qualification-change",fields:{...baseFields,qualificationFingerprint:"e".repeat(64)},qualificationFingerprint:"e".repeat(64)})).cacheHit,false);
  assert.equal((await dispatch({id:"spend-authority-change",fields:{...baseFields,spendAuthorityHash:"f".repeat(64)}})).cacheHit,false);
  assert.equal(generateCalls,callsAfterFresh.generateCalls+5,"producer, bytes, criteria, qualification and authority changes each miss");
}finally{globalThis.fetch=oldFetch;for(const [name,value] of priorGeminiEnv){if(value===undefined)delete process.env[name];else process.env[name]=value;}if(prevAgent===undefined)delete process.env.PRODUCTION_AGENT;else process.env.PRODUCTION_AGENT=prevAgent;removeTempDirSafe(root);}
