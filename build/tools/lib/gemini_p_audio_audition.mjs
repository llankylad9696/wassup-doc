import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runLlmTask,geminiConfiguredKeyBucketPairs} from "./llm_client.mjs";
import {loadEnv} from "./env.mjs";
import {RENDER_ORACLE_CODES} from "./render_oracle.mjs";
import {validateGeminiPAudioAuthority,validateGeminiPAudioQualification,GEMINI_P_AUDIO_ADAPTER_ID,GEMINI_P_AUDIO_MODEL} from "./gemini_p_audio_qualification.mjs";
import {escalateGeminiMediaVerdict,validateGeminiMediaEscalationReceipt} from "./gemini_media_escalation.mjs";
export {GEMINI_P_AUDIO_ADAPTER_ID};

export const GEMINI_P_AUDIO_ANSWER_ENUMS=Object.freeze({
 "audible-content":Object.freeze(["clear-speech","degraded-speech","masked-speech","music","sound-effects","mixed","silence","unclear"]),
 "rhythm-timing":Object.freeze(["steady","irregular","obscured","none","uncertain"]),
 speech:Object.freeze(["clear","audible-degraded","barely-audible","none"]),
 silence:Object.freeze(["none","brief-pauses","extended-silence","near-silence","uncertain"]),
 "audible-defects":Object.freeze(["none","clipping-distortion","dropout","noise","clicks","uncertain"]),
});
export const GEMINI_P_AUDIO_FINDING_CODES=Object.freeze([...RENDER_ORACLE_CODES]);
export const GEMINI_P_AUDIO_QUESTIONS=Object.freeze([
 {questionId:"audible-content",question:"Select the dominant audible content category.",answerEnum:GEMINI_P_AUDIO_ANSWER_ENUMS["audible-content"]},
 {questionId:"rhythm-timing",question:"Select the rhythm and timing condition.",answerEnum:GEMINI_P_AUDIO_ANSWER_ENUMS["rhythm-timing"]},
 {questionId:"speech",question:"Select the speech audibility condition, if speech is present.",answerEnum:GEMINI_P_AUDIO_ANSWER_ENUMS.speech},
 {questionId:"silence",question:"Select the silence or near-silence condition.",answerEnum:GEMINI_P_AUDIO_ANSWER_ENUMS.silence},
 {questionId:"audible-defects",question:"Select the most evident audible defect condition.",answerEnum:GEMINI_P_AUDIO_ANSWER_ENUMS["audible-defects"]},
]);
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const canon=value=>Array.isArray(value)?`[${value.map(canon).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canon(value[k])}`).join(",")}}`:JSON.stringify(value);
const hash=/^[a-f0-9]{64}$/;
const AUDITION_FILE=fileURLToPath(import.meta.url);
const qFor=id=>GEMINI_P_AUDIO_QUESTIONS.find(q=>q.questionId===id)?.answerEnum||[];
const closed=(v,keys,label)=>{if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).sort().join("|")!==[...keys].sort().join("|"))throw new TypeError(`${label} is not a closed object`);};
const inside=(root,relative)=>{if(typeof relative!=="string"||path.isAbsolute(relative)||relative.split(/[\\/]/).includes(".."))throw new Error("media path must be project-relative");const base=path.resolve(root),target=path.resolve(base,relative);if(!target.startsWith(`${base}${path.sep}`))throw new Error("media path escapes project");let cur=base;for(const part of path.relative(base,target).split(path.sep)){cur=path.join(cur,part);if(fs.lstatSync(cur).isSymbolicLink())throw new Error("media path traverses a symlink");}if(!fs.statSync(target).isFile())throw new Error("media path is not a regular file");return target;};
function validWav(b){if(!Buffer.isBuffer(b)||b.length<44||b.toString("ascii",0,4)!=="RIFF"||b.toString("ascii",8,12)!=="WAVE"||b.readUInt32LE(4)+8!==b.length)return false;let off=12,fmt=false,data=false;while(off+8<=b.length){const id=b.toString("ascii",off,off+4),len=b.readUInt32LE(off+4),end=off+8+len;if(end>b.length)return false;if(id==="fmt ")fmt=len>=16&&[1,3,0xfffe].includes(b.readUInt16LE(off+8))&&b.readUInt16LE(off+10)>0&&b.readUInt32LE(off+12)>0;if(id==="data")data=len>0;off=end+(len%2);}return off===b.length&&fmt&&data;}

const answerProperties=Object.fromEntries(GEMINI_P_AUDIO_QUESTIONS.map(q=>[q.questionId,{type:"object",additionalProperties:false,required:["answer"],properties:{answer:{type:"string",enum:[...q.answerEnum]},detail:{type:"string"}}}]));
// W606: Gemini judges only semantic fields. The engine binds role, request identity and mayAccept.
const responseSchema=role=>({type:"object",additionalProperties:false,required:["answers","summary","findings",...(role==="REVIEWER"?["verdict"]:[])],properties:{answers:{type:"object",additionalProperties:false,required:GEMINI_P_AUDIO_QUESTIONS.map(q=>q.questionId),properties:answerProperties},summary:{type:"string"},findings:{type:"array",items:{type:"object",additionalProperties:false,required:["code","severity","detail"],properties:{code:{type:"string",enum:GEMINI_P_AUDIO_FINDING_CODES},severity:{type:"string",enum:["info","warning","error"]},detail:{type:"string"}}}},...(role==="REVIEWER"?{verdict:{type:"string",enum:["PASS","FAIL","UNCERTAIN"]}}:{})}});
export const GEMINI_P_AUDIO_RESPONSE_SCHEMAS=Object.freeze({OBSERVER:responseSchema("OBSERVER"),REVIEWER:responseSchema("REVIEWER")});
export function bindGeminiPAudioResponse(wire,role,requestId){
 if(!wire||typeof wire!=="object"||Array.isArray(wire)||!GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role])throw shapeError("P09 audio wire response is malformed");
 const schema=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role];if(Object.keys(wire).sort().join("|")!==schema.required.slice().sort().join("|"))throw shapeError("P09 audio wire fields are incomplete or foreign");
 return {schemaVersion:1,role,requestId,...wire,mayAccept:false};
}

export function validateGeminiPAudioTask({root=process.cwd(),taskName,spec,route,input,media=[]}={}){
  if(!["gemini-p-audio-observer","gemini-p-audio-reviewer"].includes(taskName))return null;
 const routeFail=message=>Object.assign(new Error(message),{code:"route-config-invalid",errorClass:"route-config-invalid",preDispatch:true});
 const expected={provider:"gemini",model:GEMINI_P_AUDIO_MODEL,requiresVision:false,requiresAudio:true,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:GEMINI_P_AUDIO_ADAPTER_ID};
 if(!spec||Object.keys(spec).sort().join("|")!==Object.keys(expected).sort().join("|")||Object.keys(expected).some(k=>JSON.stringify(spec[k])!==JSON.stringify(expected[k])))throw routeFail("P09 audio task declaration differs from frozen route");
 if(route?.requestedProvider!=="gemini"||route?.requestedModel!==GEMINI_P_AUDIO_MODEL||route?.adapterContractVersion!==GEMINI_P_AUDIO_ADAPTER_ID||route?.providerContextWindow!==1048576||Number(route?.providerMaxOutputTokens)!==65536||!hash.test(route?.qualificationFingerprint||"")||!Array.isArray(route.allowedProviderProjectKeyBuckets)||!route.allowedProviderProjectKeyBuckets.length)throw routeFail("P09 audio route is not pinned to qualified capacity");
 if(input?.responseJsonSchema!==GEMINI_P_AUDIO_RESPONSE_SCHEMAS[taskName.endsWith("observer")?"OBSERVER":"REVIEWER"]||input?.jsonMode!==true)throw new TypeError("P09 audio response schema is not the frozen role schema");
 if(media.length!==1||media[0].mimeType!=="audio/wav")throw new TypeError("P09 audio requests require exactly one WAV part");
 const req=input.pAudioRequest;if(!req||req.requestId==null||!Array.isArray(req.mediaManifest)||req.mediaManifest.length!==1)throw new TypeError("P09 audio request manifest is missing");
 const bytes=Buffer.from(media[0].base64||"","base64"),row=req.mediaManifest[0];if(!validWav(bytes)||row.partIndex!==1||row.mimeType!=="audio/wav"||row.byteLength!==bytes.length||row.sha256!==sha(bytes))throw new TypeError("P09 audio wire WAV bytes do not match exact manifest");
  if((({...loadEnv(root),...process.env}).GEMINI_BASE_URL||"https://generativelanguage.googleapis.com").replace(/\/$/,"")!=="https://generativelanguage.googleapis.com")throw new TypeError("P09 audio endpoint override is forbidden");
 const auth=validateGeminiPAudioAuthority({root});if(!auth.ok)throw new TypeError(auth.reason);
 const qualification=validateGeminiPAudioQualification({root,authority:auth});if(!qualification.ok)throw new TypeError(qualification.reason);
 if(route.qualificationFingerprint!==qualification.fingerprint||JSON.stringify(route.allowedProviderProjectKeyBuckets.slice().sort())!==JSON.stringify(auth.allowedBuckets))throw new TypeError("P09 audio route qualification or sealed pool is stale");
 const actual=geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env}).map(x=>x.bucketId).sort();if(JSON.stringify(actual)!==JSON.stringify(auth.allowedBuckets))throw new TypeError("P09 audio configured pool changed");
 return {requestId:req.requestId,manifest:req.mediaManifest,authority:auth,qualification};
}

export function validateGeminiPAudioAuditionEvidence(value,{root=process.cwd()}={}){
 const required=["schemaVersion","adapterId","episodeId","runId","stageRunId","candidateId","requirementId","kind","source","window","criteriaHash","authorityFingerprint","poolFingerprint","qualificationFingerprint","implementationFingerprint","observer","reviewer"];
 try{closed(value,required,"audio audition evidence");if(value.schemaVersion!=="GeminiPAudioAuditionV1"||value.adapterId!==GEMINI_P_AUDIO_ADAPTER_ID)throw new Error("evidence identity is invalid");for(const k of ["criteriaHash","authorityFingerprint","poolFingerprint","qualificationFingerprint","implementationFingerprint"])if(!hash.test(value[k]||""))throw new Error(`${k} is invalid`);for(const role of ["observer","reviewer"]){const x=value[role];if(!x||x.role!==role.toUpperCase()||x.taskName!==`gemini-p-audio-${role}`||!x.sessionId||!x.requestId||!x.providerResponseId||x.provider!=="gemini"||x.model!==GEMINI_P_AUDIO_MODEL||x.endpoint!=="generateContent"||!x.wireMedia||x.wireMedia.length!==1||x.wireMedia[0].mimeType!=="audio/wav"||x.wireMedia[0].partIndex!==1)throw new Error(`${role} execution identity or wire is invalid`);}if(value.observer.sessionId===value.reviewer.sessionId||value.observer.requestId===value.reviewer.requestId||value.observer.providerResponseId===value.reviewer.providerResponseId)throw new Error("observer and reviewer executions are not distinct");
 const reviewer=value.reviewer,first=reviewer.firstPassResponse,es=reviewer.escalation;
 if(first){if(!validateGeminiMediaEscalationReceipt({root,receipt:es,scope:"P09_AUDIO",itemId:value.candidateId,firstVerdict:first.verdict,firstReason:first.summary,media:reviewer.wireMedia})||reviewer.effectiveVerdict!==(es.outcome==="unconfirmed"?first.verdict:es.verdict)||reviewer.response?.verdict!==first.verdict)throw new Error("P09 escalation evidence does not bind the first pass and audio bytes");}
 else if(["FAIL","UNCERTAIN"].includes(reviewer.response?.verdict))throw new Error("P09 repair-triggering review lacks escalation");
 return {ok:true};}catch(error){return {ok:false,errors:[error.message]};}
}

// W583: a blocked/truncated/malformed model answer is this candidate's provider content (PROVIDER_SHAPE_ERROR); identity and
// wire-binding mismatches below stay untyped TypeErrors because they are engine defects.
const shapeError=message=>Object.assign(new TypeError(message),{code:"PROVIDER_SHAPE_ERROR"});
function validatePAudioCallResult({result,role,taskName,requestId,userText,systemText,schema,audio,currentBuckets,sessionId}){
 const wire=result?.mediaTransportEvidence;if(!result||result.errorClass||!wire||typeof result.text!=="string"||wire.finishReason!=="STOP"||String(result.finishReason||"").toLowerCase()!=="stop")throw shapeError("P09 audio result is not a complete terminal response");
 const originalRequestId=wire.requestId;if(typeof originalRequestId!=="string"||!originalRequestId.trim())throw new TypeError("P09 audio source request identity is invalid");
 const originalText=userText.replace(JSON.stringify(requestId),JSON.stringify(originalRequestId));
 if(result.authoredBy?.promptSha256!==sha(Buffer.from(`${systemText}\n---\n${originalText}`)))throw new TypeError("P09 audio source prompt differs from the current semantic request");
 let response;try{response=bindGeminiPAudioResponse(JSON.parse(result.text),role,originalRequestId);}catch{throw shapeError("P09 audio response is not a closed JSON object");}
 const ids=response.answers&&typeof response.answers==="object"&&!Array.isArray(response.answers)?Object.keys(response.answers):[],expectedSchemaHash=sha(Buffer.from(canon(schema)));
 if(response.schemaVersion!==1||response.role!==role||response.requestId!==originalRequestId||response.mayAccept!==false||ids.length!==GEMINI_P_AUDIO_QUESTIONS.length||ids.slice().sort().join("|")!==GEMINI_P_AUDIO_QUESTIONS.map(q=>q.questionId).sort().join("|")||GEMINI_P_AUDIO_QUESTIONS.some(q=>{const row=response.answers?.[q.questionId];return !row||!qFor(q.questionId).includes(row.answer)||Object.hasOwn(row,"detail")&&typeof row.detail!=="string"||Object.hasOwn(row,"detail")&&row.detail.length>2048;})||!Array.isArray(response.findings)||response.findings.some(f=>!GEMINI_P_AUDIO_FINDING_CODES.includes(f?.code))||role==="OBSERVER"&&Object.hasOwn(response,"verdict")||role==="REVIEWER"&&!new Set(["PASS","FAIL","UNCERTAIN"]).has(response.verdict))throw shapeError("P09 audio response violates the closed role contract");
 const expectedBytes=Buffer.from(audio,"base64"),media=wire.media;
 if(wire.model!==GEMINI_P_AUDIO_MODEL||wire.provider!=="gemini"||wire.endpoint!=="generateContent"||!currentBuckets.includes(wire.providerProjectKeyBucket)||media?.length!==1||media[0].mimeType!=="audio/wav"||media[0].sha256!==sha(expectedBytes)||media[0].byteLength!==expectedBytes.length||media[0].partIndex!==1||wire.responseSchemaSha256!==expectedSchemaHash||!hash.test(wire.requestBodySha256||"")||!hash.test(wire.responseBodySha256||"")||!Number.isFinite(Date.parse(wire.startedAt))||!Number.isFinite(Date.parse(wire.completedAt)))throw new TypeError("P09 audio wire evidence does not bind the sent WAV and route");
 const execution={role,taskName,sessionId:result.modelCallReuseSource?.sessionId??sessionId,requestId:wire.requestId,providerResponseId:wire.providerResponseId,provider:"gemini",model:wire.model,endpoint:wire.endpoint,providerProjectKeyBucket:wire.providerProjectKeyBucket,requestBodySha256:wire.requestBodySha256,responseBodySha256:wire.responseBodySha256,responseSchemaSha256:wire.responseSchemaSha256,wireMedia:wire.media,inputTokenSource:wire.inputTokenSource,tokenCount:wire.tokenCount,startedAt:wire.startedAt,completedAt:wire.completedAt,finishReason:wire.finishReason,response,responseHash:sha(canon(response))};
 return {response,wire,execution};
}

export function createGeminiPAudioAuditionServices({context}={}){
 if(!context?.root)throw new TypeError("P09 audio services require current project context");
 const invoke=async(role,req)=>{
  const taskName=`gemini-p-audio-${role.toLowerCase()}`,requestId=crypto.randomUUID(),sessionId=crypto.randomUUID();
  const audio=fs.readFileSync(inside(context.root,req.windowPath));if(!validWav(audio)||sha(audio)!==req.windowHash)throw new Error("audition WAV differs from its bound bytes");
  const auth=validateGeminiPAudioAuthority({root:context.root});if(!auth.ok)throw new Error(auth.reason);const qualification=validateGeminiPAudioQualification({root:context.root,authority:auth});if(!qualification.ok)throw new Error(qualification.reason);
  const schema=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role],questions=GEMINI_P_AUDIO_QUESTIONS.map(q=>({questionId:q.questionId,question:q.question,answerEnum:[...q.answerEnum]}));
  const criteria={requirement:req.requirement,audioPolicy:req.audioPolicy};const systemText=role==="OBSERVER"?"Describe only audible evidence from the attached WAV. Do not make an acceptance decision.":"Assess the attached WAV against the supplied requirement and audio policy. The response must not rely on any observer output.";
  const userText=JSON.stringify({schemaVersion:1,role,requestId,questions,answerDetailPolicy:"answer must be one listed enum label; optional detail is free text for context and is not scored",...(role==="REVIEWER"?{criteria}:{}),responseContract:schema});
  const currentBuckets=geminiConfiguredKeyBucketPairs({...loadEnv(context.root),...process.env}).map(row=>row.bucketId);
  const semanticUserText=JSON.stringify({schemaVersion:1,role,requestId:"<request-id>",questions,answerDetailPolicy:"answer must be one listed enum label; optional detail is free text for context and is not scored",...(role==="REVIEWER"?{criteria}:{}),responseContract:schema});
  const implementationFiles={audition:AUDITION_FILE,llmClient:path.resolve(path.dirname(AUDITION_FILE),"llm_client.mjs"),qualification:path.resolve(path.dirname(AUDITION_FILE),"gemini_p_audio_qualification.mjs")};
  const implementationHashes=Object.fromEntries(Object.entries(implementationFiles).map(([name,file])=>[name,sha(fs.readFileSync(file))]));
  const reuseFields={taskName,role,provider:"gemini",model:GEMINI_P_AUDIO_MODEL,endpoint:"generateContent",adapterId:GEMINI_P_AUDIO_ADAPTER_ID,producerIdentity:{candidateId:req.candidateId,requirementId:req.requirementId,sourceHash:req.audioHash,rightsReceiptHash:req.rightsReceiptHash,windowHash:req.windowHash,window:req.window},media:[{mimeType:"audio/wav",sha256:sha(audio),byteLength:audio.length,partIndex:1}],questionsSha256:sha(Buffer.from(canon(questions))),criteriaSha256:role==="REVIEWER"?sha(Buffer.from(canon(criteria))):null,semanticPromptSha256:sha(Buffer.from(`${systemText}\n---\n${semanticUserText}`)),responseSchemaSha256:sha(Buffer.from(canon(schema))),authorityFingerprint:auth.fingerprint,poolFingerprint:auth.poolFingerprint,qualificationFingerprint:qualification.fingerprint,providerProjectKeyBuckets:currentBuckets,implementationHashes};
  const validatorIdentityHash=`sha256:${sha(Buffer.from(canon({owner:taskName,version:1,implementationHashes,responseSchemaSha256:reuseFields.responseSchemaSha256})))}`;
  const validateReusableResult=value=>{try{const valid=validatePAudioCallResult({result:value,role,taskName,requestId,userText,systemText,schema,audio:audio.toString("base64"),currentBuckets,sessionId});return role==="OBSERVER"||valid.response.verdict==="PASS";}catch{return false;}};
  const routeProvenance={requestedProvider:"gemini",requestedModel:GEMINI_P_AUDIO_MODEL,adapterContractVersion:GEMINI_P_AUDIO_ADAPTER_ID,qualificationFingerprint:qualification.fingerprint,providerContextWindow:1048576,providerMaxOutputTokens:65536,allowedProviderProjectKeyBuckets:auth.allowedBuckets,requestedCapability:"p09-audio-audition"};
  const result=await runLlmTask(context.root,taskName,{episode:context.episode,transmissionPurpose:"p09-audio-audition",systemText,userText,media:[{label:"Audio sample (WAV)",mimeType:"audio/wav",base64:audio.toString("base64")}],jsonMode:true,responseJsonSchema:schema,routeProvenance,pAudioRequest:{requestId,sessionId,role,mediaManifest:[{mimeType:"audio/wav",sha256:sha(audio),byteLength:audio.length,partIndex:1}]},pAudioAttemptLimit:3,modelCallReuse:{owner:taskName,fields:reuseFields,validatorIdentityHash,validate:validateReusableResult,runId:context.runId,stageRunId:context.stageRunId??null,sessionId},disableCache:true});
  // W583: a dispatched call that came back failed, blocked or malformed is a typed per-candidate UNKNOWN (like p_media_adapters'
  // {status:"UNKNOWN",reason}), never a stage throw. A request rejected before dispatch is route/config scope and still throws.
  const unknown=(code,reason,extra={})=>({role,status:"UNKNOWN",code,reason:String(reason||code).slice(0,500),response:null,execution:null,...extra});
  if(!result||result.errorClass||!result.mediaTransportEvidence){if(result?.errorClass&&result.preDispatch!==true&&result.completionStatus!=="rejected-before-dispatch")return unknown("PROVIDER_DEFERRED",result.reason||result.errorClass,{errorClass:result.errorClass,retryable:result.retryable===true,nextEligibleAt:result.nextEligibleAt||null});throw Object.assign(new Error("Gemini P09 audio execution did not produce qualified actual-wire evidence"),{code:result?.errorClass||"PROVIDER_DEFERRED"});}
  let validated;try{validated=validatePAudioCallResult({result,role,taskName,requestId,userText,systemText,schema,audio:audio.toString("base64"),currentBuckets,sessionId});}catch(error){if(error?.code!=="PROVIDER_SHAPE_ERROR")throw error;return unknown("PROVIDER_SHAPE_ERROR",error.message,{finishReason:result.mediaTransportEvidence?.finishReason??result.finishReason??null});}
  let response=validated.response,execution=validated.execution;
  if(role==="REVIEWER"&&["FAIL","UNCERTAIN"].includes(response.verdict)){
    const escalation=await escalateGeminiMediaVerdict({root:context.root,episode:context.episode,scope:"P09_AUDIO",itemId:req.candidateId,firstVerdict:response.verdict,firstReason:response.summary,media:[{label:"Audio sample (WAV)",mimeType:"audio/wav",base64:audio.toString("base64")}]});
    execution={...execution,firstPassResponse:response,escalation:escalation.receipt,effectiveVerdict:escalation.effectiveVerdict};
    response={...response,verdict:escalation.effectiveVerdict};
  }
  return {role,requestId:execution.requestId,sessionId:execution.sessionId,response,wire:validated.wire,execution,...(result.modelCallReuse?{modelCallReuse:result.modelCallReuse}:{})};
 };
 return {observe:req=>invoke("OBSERVER",req),review:req=>invoke("REVIEWER",req)};
}
