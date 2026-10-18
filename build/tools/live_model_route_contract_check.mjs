#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateGeminiActualMediaRequest,createGeminiActualMediaObserver,inspectGeminiActualMediaObserver} from "./lib/gemini_actual_media_observer.mjs";
import {validateGeminiPAudioBenchmark,validateGeminiPAudioAuthority,validateGeminiPAudioQualification} from "./lib/gemini_p_audio_qualification.mjs";
import {createGeminiPAudioAuditionServices} from "./lib/gemini_p_audio_audition.mjs";
import {createPFinalWatchthroughReviewTransport,inspectPFinalWatchthroughCapability} from "./lib/p_actual_media_review.mjs";
import {validatePActualMediaPolicy,validatePFinalWatchthroughPolicy,buildPipelinePolicy} from "./lib/p_pipeline_policy.mjs";
import {escalateGeminiMediaVerdict,validateGeminiMediaEscalationRoute} from "./lib/gemini_media_escalation.mjs";
import {geminiConfiguredKeyBucketPairs} from "./lib/llm_client.mjs";
import {loadEnv} from "./lib/env.mjs";

const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const actualManifest="build/qualification/benchmarks/gemini_actual_media_v1/manifest.json";
const imageManifest="build/qualification/benchmarks/gemini_watchthrough_image_v1/manifest.json";
const audioManifest="build/qualification/benchmarks/gemini_p_audio_v1/manifest.json";
const read=(root,p)=>JSON.parse(fs.readFileSync(path.join(root,p),"utf8"));
const value=row=>{assert(row&&row.status==="VALUE"&&["PASS","FAIL","UNCERTAIN"].includes(row.verdict),"a route returned UNKNOWN or malformed instead of a VALUE verdict");return row;};

// `now` lets a structural test validate the benchmark inside its approval window (the seven-day director approval is a live-run gate,
// not an engine-contract property; a test must not start failing because a week passed).
export function dryRun(root=process.cwd(),{now=new Date()}={}){
  const routing=read(root,"build/config/llm_routing.json"),actual=read(root,actualManifest),image=read(root,imageManifest),audio=validateGeminiPAudioBenchmark({root,manifestPath:audioManifest,now});
  assert(validatePActualMediaPolicy({routing}).ok,"actual-media route policy is invalid");
  assert(validatePFinalWatchthroughPolicy({routing}).ok,"watch-through route policy is invalid");
  buildPipelinePolicy({routing,root});
  validateGeminiMediaEscalationRoute(root);
  assert.equal(actual.model,"gemini-3.5-flash-lite");assert.equal(actual.cases.length,4);
  for(const c of actual.cases){validateGeminiActualMediaRequest(c.request);for(const m of [...c.request.frames,...c.request.audio])assert.equal(sha(fs.readFileSync(path.join(root,m.path))),m.sha256);}
  assert.equal(image.artifact,"GeminiWatchthroughImageBenchmarkV1");assert.equal(image.model,"gemini-3.5-flash-lite");assert.equal(image.task,"gemini-watchthrough-image-observer");assert.equal(image.cases.length,2);
  for(const c of image.cases){assert.equal(sha(fs.readFileSync(path.join(root,c.frame.path))),c.frame.sha256);assert(c.narration.includes(c.expectedVisibleWords));}
  assert(audio.cases.length>=6&&audio.cases.length<=8);
  return {status:"DRY_VALID",cases:{actualMedia:actual.cases.length,watchthroughImage:2,watchthroughAudio:2,p09Audio:audio.cases.length,forcedEscalation:1},routes:{actualMedia:"gemini-3.5-flash-lite",watchthroughImage:"gemini-3.5-flash-lite",watchthroughAudio:"gemini-3.5-flash-lite",p09Audio:"gemini-3.5-flash-lite",escalation:"gemini-3.8-flash"}};
}

// Progress goes to stderr so a slow or stuck live route is visible while the check runs (2026-10-16: two silent 28-minute runs).
const progress=label=>console.error(`CONTRACT_STEP ${new Date().toISOString()} ${label}`);
export async function liveRun(root=process.cwd()){
  const dry=dryRun(root),keys=geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env});
  if(keys.length!==19)return {...dry,status:"LIVE_BLOCKED",reason:"current checkout does not have the attested nineteen-key Gemini pool",configuredKeyCount:keys.length};
  const actualReady=inspectGeminiActualMediaObserver({root}),audioAuth=validateGeminiPAudioAuthority({root}),audioReady=validateGeminiPAudioQualification({root,authority:audioAuth});
  if(actualReady.status!=="PASS"||!audioReady.ok)return {...dry,status:"LIVE_BLOCKED",reason:"current Flash-Lite P12/P09 qualifications are required before the production path can dispatch",actualMedia:actualReady.code,p09Audio:audioReady.code};
  const manifest=read(root,actualManifest),imageBenchmark=read(root,imageManifest),audioBenchmark=read(root,audioManifest),routing=read(root,"build/config/llm_routing.json"),policy=buildPipelinePolicy({routing,root});
  const watchCapability=inspectPFinalWatchthroughCapability({root,policy});
  assert.equal(watchCapability.status,"PASS");
  assert.deepEqual(watchCapability.qualificationRefs,[actualReady.qualificationRefs[0],actualReady.qualificationRefs[0]],"both watch-through receipts must bind the current Flash-Lite qualification");
  const report={status:"LIVE_VALUE",routes:{}};
  const observer=createGeminiActualMediaObserver({root});
  progress("actual-media");
  const actualCases=manifest.cases.slice(0,2),actualRows=[];let started=Date.now();
  for(const c of actualCases){const req={...c.request,scope:"P12_FINAL",requestId:`w606-${crypto.randomUUID()}`};const result=await observer.observe(req);assert(result.ok,`actual-media ${c.caseId}: ${result.code||result.reason}`);actualRows.push(value({status:"VALUE",verdict:result.observation.verdict}));assert.equal(result.evidence.model,"gemini-3.5-flash-lite");}
  report.routes.actualMedia={model:"gemini-3.5-flash-lite",latencyMs:Date.now()-started,verdictStatus:actualRows.map(x=>x.status)};
  const cases=manifest.cases.slice(0,2),packets=imageBenchmark.cases.map((c,i)=>({sampleId:c.caseId,frames:[{path:c.frame.path,sha256:c.frame.sha256,mediaType:"image/jpeg"}],audio:{path:cases[i].request.audio[0].path,sha256:cases[i].request.audio[0].sha256,mediaType:"audio/wav"}}));
  const episode=cases[0].request.episode,runId=`w606-contract-${crypto.randomUUID()}`,sheet={episode,finalSha256:sha("w606-contract"),samples:imageBenchmark.cases.map((c,i)=>({beat:c.caseId,narration:c.narration,intent:{},window:{startMs:0,endMs:1000},frames:[c.frame],audio:cases[i].request.audio[0]}))};
  progress("watch-through");
  started=Date.now();const watch=await createPFinalWatchthroughReviewTransport({context:{root,stageId:"P12",episode,runId,policy}})({scope:"P12_FINAL_WATCHTHROUGH",episodeId:episode,runId,packets,sheet,producerId:"w606-benchmark-producer",producerRequestId:"w606-benchmark-producer-request"});
  for(const row of watch.review.verdicts)for(const part of row.modalityVerdicts)value({status:"VALUE",verdict:part.verdict});
  const latency=Date.now()-started;report.routes.watchthroughImage={model:"gemini-3.5-flash-lite",latencyMs:latency,verdictStatus:watch.review.verdicts.map(()=>"VALUE"),verdicts:watch.review.verdicts.map(x=>x.modalityVerdicts[0].verdict)};report.routes.watchthroughAudio={model:"gemini-3.5-flash-lite",latencyMs:latency,verdictStatus:watch.review.verdicts.map(()=>"VALUE"),verdicts:watch.review.verdicts.map(x=>x.modalityVerdicts[1].verdict),benchmarkNote:"The WAV fixtures contain tone bursts without speech; the watch-through prompt correctly requires audible narration, so FAIL is expected."};
  progress("p09-audio");
  const audioServices=createGeminiPAudioAuditionServices({context:{root,stageId:"P09",episode:audioBenchmark.episode,runId,stageRunId:runId}}),audioRows=[];started=Date.now();
  for(const c of audioBenchmark.cases.filter(x=>x.role==="REVIEWER").slice(0,2)){
    const req={episodeId:audioBenchmark.episode,runId,stageRunId:runId,candidateId:c.caseId,kind:"music",requirementId:`benchmark-${c.caseId}`,audioPath:c.audio.path,audioHash:c.audio.sha256,windowPath:c.audio.path,windowHash:c.audio.sha256,window:{startMs:0,endMs:1000},measurement:{durationMs:1000,sampleRateHz:48000,channels:2},requirement:c.criteria,audioPolicy:{},criteriaHash:sha(c.criteria),rightsReceiptHash:c.sourceRef.sha256,mediaKind:"audio",mayAccept:false};
    const row=await audioServices.review(req);assert.equal(row.execution.model,"gemini-3.5-flash-lite");audioRows.push(value({status:"VALUE",verdict:row.response.verdict}));
  }
  report.routes.p09Audio={model:"gemini-3.5-flash-lite",latencyMs:Date.now()-started,verdictStatus:audioRows.map(x=>x.status)};
  progress("escalation");
  const c=cases[0],media=[...c.request.frames,...c.request.audio].map(m=>({label:m.mediaId,mimeType:m.mimeType,base64:fs.readFileSync(path.join(root,m.path)).toString("base64")}));started=Date.now();const strong=await escalateGeminiMediaVerdict({root,episode,scope:"W606_FORCED_CONTRACT",itemId:c.caseId,firstVerdict:"UNCERTAIN",firstReason:"forced contract check",media});value({status:"VALUE",verdict:strong.effectiveVerdict});assert(strong.receipt?.route.model==="gemini-3.8-flash"&&(["confirmed","overridden"].includes(strong.outcome)?Boolean(strong.receipt.providerResponseId):strong.outcome==="unconfirmed"&&Boolean(strong.receipt.code)),"forced escalation must return either provider evidence or a typed unconfirmed receipt");report.routes.escalation={model:"gemini-3.8-flash",latencyMs:Date.now()-started,verdictStatus:strong.outcome==="unconfirmed"?"UNCONFIRMED":"VALUE",verdict:strong.effectiveVerdict,outcome:strong.outcome,...(strong.outcome==="unconfirmed"?{code:strong.receipt.code}:{})};
  return report;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const mode=process.argv.includes("--live")?"live":"dry";
  try{const result=mode==="live"?await liveRun():dryRun();console.log(JSON.stringify(result));if(result.status==="LIVE_BLOCKED")process.exitCode=2;}
  catch(error){console.log(JSON.stringify({status:mode==="live"?"LIVE_FAILED":"DRY_INVALID",code:error.code||"CONTRACT_FAILED",reason:String(error.message).slice(0,300)}));process.exitCode=2;}
}
