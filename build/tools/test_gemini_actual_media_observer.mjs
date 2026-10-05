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
fs.mkdirSync(path.join(root,"media"),{recursive:true});fs.writeFileSync(path.join(root,"media/frame.jpg"),jpeg);fs.writeFileSync(path.join(root,"media/voice.wav"),wav);
const request={schemaVersion:1,requestId:"fixture-review-call",episode,runId:"fixture-run",scope:"P05_OBSERVATION",itemId:"fixture-item",producer:{provider:"local-renderer",model:"renderer-v1",requestId:"producer-render-1",sessionId:null},frames:[{mediaId:"frame-1",path:"media/frame.jpg",sha256:hash(jpeg),mimeType:"image/jpeg"}],audio:[{mediaId:"voice-1",path:"media/voice.wav",sha256:hash(wav),mimeType:"audio/wav"}],promptQuestions:[{questionId:"q-image",mediaIds:["frame-1"],question:"What is visibly shown?"},{questionId:"q-audio",mediaIds:["voice-1"],question:"What sound is audible?"},{questionId:"q-pair",mediaIds:["frame-1","voice-1"],question:"Describe the visible and audible facts separately."}],qualificationPath:"build/qualification/not-qualified.json",spendAuthorityPath:"build/config/standing_user_authorizations.json"};
assert.equal(validateGeminiActualMediaRequest(request).requestId,request.requestId);
assert.throws(()=>validateGeminiActualMediaRequest({...request,promptQuestions:[request.promptQuestions[1]]}));
assert.throws(()=>validateGeminiActualMediaRequest({...request,promptQuestions:[{...request.promptQuestions[0],mediaIds:["frame-1","frame-1"]},request.promptQuestions[1],request.promptQuestions[2]]}));
const observer=createGeminiActualMediaObserver({root});
assert.equal(observer.adapterId,"gemini-generate-content-image-audio-v1");
assert.equal(GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA.properties.mayAccept.const,false);
assert.equal((await observer.observe({...request,producer:{...request.producer,requestId:request.requestId}})).code,"PROVENANCE_INVALID","same producer request identity is rejected before qualification or dispatch");

const prevKey=process.env.GEMINI_API_KEY,prevAgent=process.env.PRODUCTION_AGENT,oldFetch=globalThis.fetch;
process.env.GEMINI_API_KEY="fixture-key-never-real";process.env.PRODUCTION_AGENT="agent";
const env={...loadEnv(root),...process.env},bucket=geminiConfiguredKeyBucketPairs(env)[0].bucketId;
let generateBody=null,countBody=null;
globalThis.fetch=async (url,options={})=>{
  const body=JSON.parse(options.body);
  if(String(url).includes(":countTokens")){countBody=body;return new Response(JSON.stringify({totalTokens:120}),{status:200,headers:{"content-type":"application/json"}});}
  generateBody=body;
  const prompt=body.contents[0].parts[0].text;
  const id=/requestId=([^;]+)/.exec(prompt)?.[1];
  const item=/itemId=([^;]+)/.exec(prompt)?.[1];
  const response={schemaVersion:1,requestId:id,itemId:item,observations:request.promptQuestions.map(q=>({questionId:q.questionId,mediaIds:q.mediaIds,answer:"synthetic observation"})),verdict:"UNCERTAIN",findings:[],mayAccept:false};
  return new Response(JSON.stringify({responseId:"provider-fixture-response",candidates:[{content:{parts:[{text:JSON.stringify(response)}]},finishReason:"STOP"}],usageMetadata:{promptTokenCount:120,candidatesTokenCount:50,totalTokenCount:170}}),{status:200,headers:{"content-type":"application/json"}});
};
try{
  const media=[{mimeType:"image/jpeg",base64:jpeg.toString("base64")},{mimeType:"audio/wav",base64:wav.toString("base64")}];
  const routed=await runLlmTask(root,"gemini-actual-media-observer",{episode,transmissionPurpose:"actual-media-observation",userText:`Observe attached media. requestId=${request.requestId}; itemId=${request.itemId}; media ordinals: 1=frame-1; 2=voice-1. ${request.promptQuestions.map(q=>q.questionId).join(" ")}`,media,jsonMode:true,responseJsonSchema:GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA,routeProvenance:{requestedProvider:"gemini",requestedModel:"gemini-3-flash-preview",adapterContractVersion:"gemini-generate-content-image-audio-v1",qualificationFingerprint:"a".repeat(64),providerContextWindow:1048576,providerMaxOutputTokens:8192,allowedProviderProjectKeyBuckets:[bucket]},actualMediaRequestId:request.requestId,actualMediaManifest:[{mediaId:"frame-1",mimeType:"image/jpeg",sha256:hash(jpeg),byteLength:jpeg.length,partIndex:1},{mediaId:"voice-1",mimeType:"audio/wav",sha256:hash(wav),byteLength:wav.length,partIndex:2}],disableCache:true});
  assert.equal(routed.errorClass,undefined,JSON.stringify(routed));
  assert.equal(routed.cacheHit,false);assert.equal(routed.mediaTransportEvidence.providerResponseId,"provider-fixture-response");
  const countMedia=countBody.contents[0].parts.filter(p=>p.inline_data);const sentMedia=generateBody.contents[0].parts.filter(p=>p.inline_data);
  assert.deepEqual(countMedia.map(p=>p.inline_data),sentMedia.map(p=>p.inline_data));
  assert.equal(sentMedia[0].inline_data.data,media[0].base64);assert.equal(sentMedia[1].inline_data.data,media[1].base64);
  assert.equal(routed.mediaTransportEvidence.media.length,2);
}finally{globalThis.fetch=oldFetch;if(prevKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=prevKey;if(prevAgent===undefined)delete process.env.PRODUCTION_AGENT;else process.env.PRODUCTION_AGENT=prevAgent;removeTempDirSafe(root);}
