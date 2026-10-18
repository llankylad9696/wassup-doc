import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runLlmTask} from "./llm_client.mjs";
import {geminiConfiguredKeyBucketPairs} from "./llm_client.mjs";
import {loadEnv} from "./env.mjs";
import {validateGeminiActualMediaQualification, validateGeminiActualMediaSpendAuthority} from "./gemini_actual_media_qualification.mjs";
import {escalateGeminiMediaVerdict} from "./gemini_media_escalation.mjs";

export const GEMINI_ACTUAL_MEDIA_ADAPTER_ID = "gemini-generate-content-image-audio-v1";
const MODEL = "gemini-3.5-flash-lite";
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const OBSERVER_FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(OBSERVER_FILE), "../../..");

// Field rules stated in every observer and qualification prompt (live 2026-10-12: Gemini returned mayAccept=true on PASS
// and answered with ordinals instead of media ids; it does not honour enum on booleans).
export const GEMINI_ACTUAL_MEDIA_FIELD_RULES = "Response field rules: return only observations, verdict, and findings. The engine binds request identity and non-acceptance. In observations and findings, mediaIds use the media ids named in the ordinal list (the text after '='), never the ordinal numbers.";
export const GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["observations", "verdict", "findings"],
  properties: {
    // Wire subset for Gemini structured output: no const or string minLength/maxLength (ai.google.dev keyword list), and no
    // maxItems (gemini-3.5-flash-lite returns 400 INVALID_ARGUMENT for it; live keyword bisection 2026-10-10);
    // exact values, array caps and string lengths are enforced by the local response validation below.
    observations: {type:"array", minItems:1, items:{type:"object", additionalProperties:false, required:["questionId","mediaIds","answer"], properties:{questionId:{type:"string"},mediaIds:{type:"array", minItems:1, items:{type:"string"}},answer:{type:"string"}}}},
    verdict: {type:"string", enum:["PASS","FAIL","UNCERTAIN"]},
    findings: {type:"array", items:{type:"object", additionalProperties:false, required:["code","severity","mediaIds","detail"], properties:{code:{type:"string"},severity:{type:"string", enum:["info","warning","error"]},mediaIds:{type:"array", items:{type:"string"}},detail:{type:"string"}}}},
  },
};

export function bindGeminiActualMediaResponse(wire, request) {
  exactObject(wire,["observations","verdict","findings"],"Gemini judgment");
  const observation={schemaVersion:1,requestId:request.requestId,itemId:request.itemId,observations:wire.observations,verdict:wire.verdict,findings:wire.findings,mayAccept:false};
  validateObservation(observation,request);
  return observation;
}

function exactObject(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) throw new TypeError(`${label} must be a closed object`);
}
function boundedString(value, max, label, nonempty = true) {
  if (typeof value !== "string" || value.length > max || (nonempty && !value.trim())) throw new TypeError(`${label} must be a valid string`);
}
function hashString(value, label) { if (typeof value !== "string" || !HASH.test(value)) throw new TypeError(`${label} must be lowercase SHA256`); }
function insideRoot(root, relative) {
  if (typeof relative !== "string" || path.isAbsolute(relative) || relative.includes("\0")) throw new TypeError("media path must be relative to root");
  const absRoot = path.resolve(root), target = path.resolve(absRoot, relative);
  if (target === absRoot || !target.startsWith(`${absRoot}${path.sep}`)) throw new TypeError("media path escapes root");
  const rel = path.relative(absRoot, target); let cursor = absRoot;
  for (const part of rel.split(path.sep)) { cursor = path.join(cursor, part); const st = fs.lstatSync(cursor); if (st.isSymbolicLink()) throw new TypeError("media path cannot traverse symlinks"); }
  if (!fs.statSync(target).isFile()) throw new TypeError("media path must be a regular file");
  return target;
}
function inspectBytes(bytes, mimeType) {
  if (mimeType === "image/jpeg") return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") return false;
  const riffLength = bytes.readUInt32LE(4) + 8;
  if (riffLength !== bytes.length) return false;
  let offset = 12, fmt = false, data = false;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4), size = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + size;
    if (end > bytes.length) return false;
    if (id === "fmt ") fmt = size >= 16 && [1, 3, 0xfffe].includes(bytes.readUInt16LE(offset + 8)) && bytes.readUInt16LE(offset + 10) > 0 && bytes.readUInt32LE(offset + 12) > 0;
    if (id === "data") data = true;
    offset = end + (size % 2);
  }
  return offset === bytes.length && fmt && data;
}

export function validateGeminiActualMediaRequest(request) {
  exactObject(request, ["schemaVersion","requestId","episode","runId","scope","itemId","producer","frames","audio","promptQuestions","qualificationPath","spendAuthorityPath"], "request");
  if (request.schemaVersion !== 1 || !ID.test(request.requestId || "") || !["P05_OBSERVATION","P12_CHAPTERS","P12_FINAL","QUALIFICATION"].includes(request.scope)) throw new TypeError("request identity or scope is invalid");
  boundedString(request.episode, 160, "episode"); boundedString(request.runId, 160, "runId"); boundedString(request.itemId, 160, "itemId");
  exactObject(request.producer, ["provider","model","requestId","sessionId"], "producer");
  for (const key of ["provider","model","requestId"]) boundedString(request.producer[key], 160, `producer.${key}`);
  if (request.producer.sessionId !== null) boundedString(request.producer.sessionId, 160, "producer.sessionId");
  if (!Array.isArray(request.frames) || request.frames.length < 1 || request.frames.length > 16 || !Array.isArray(request.audio) || request.audio.length > 1 || !Array.isArray(request.promptQuestions) || request.promptQuestions.length < 1 || request.promptQuestions.length > 32) throw new TypeError("media/question counts are outside contract");
  const ids = new Set();
  for (const [i, row] of request.frames.entries()) validateMedia(row, "image/jpeg", ids, `frames[${i}]`);
  if(request.audio.length)validateMedia(request.audio[0], "audio/wav", ids, "audio[0]");
  const qids = new Set(), covered = new Set();
  for (const [i, q] of request.promptQuestions.entries()) {
    exactObject(q, ["questionId","mediaIds","question"], `promptQuestions[${i}]`);
    if (!ID.test(q.questionId || "") || qids.has(q.questionId)) throw new TypeError("question IDs must be unique valid IDs"); qids.add(q.questionId);
    if (!Array.isArray(q.mediaIds) || !q.mediaIds.length || q.mediaIds.some(id => !ids.has(id)) || new Set(q.mediaIds).size !== q.mediaIds.length) throw new TypeError("question mediaIds must target unique attached media");
    for (const id of q.mediaIds) covered.add(id);
    boundedString(q.question, 4096, "question");
  }
  if (covered.size !== ids.size) throw new TypeError("every attached medium must be targeted by a question");
  boundedString(request.qualificationPath, 1024, "qualificationPath"); boundedString(request.spendAuthorityPath, 1024, "spendAuthorityPath");
  return request;
}
function validateMedia(row, expectedMime, ids, label) {
  exactObject(row, ["mediaId","path","sha256","mimeType"], label);
  if (!ID.test(row.mediaId || "") || ids.has(row.mediaId)) throw new TypeError("media IDs must be unique valid IDs"); ids.add(row.mediaId);
  boundedString(row.path, 1024, `${label}.path`); hashString(row.sha256, `${label}.sha256`);
  if (row.mimeType !== expectedMime) throw new TypeError(`${label}.mimeType is invalid`);
}

function failure(code, reason, retryable = false, nextEligibleAt = null, preDispatch = false) { return {ok:false,errorClass:code,code,reason,retryable,nextEligibleAt,preDispatch}; }
function qualificationContext(root, request, now) {
  const auth = validateGeminiActualMediaSpendAuthority({root,path:request.spendAuthorityPath,model:MODEL,now});
  const qualification = validateGeminiActualMediaQualification({root,path:request.qualificationPath,model:MODEL,now});
  return {auth, qualification};
}

export function inspectGeminiActualMediaObserver({root = process.cwd(), model = MODEL, qualificationPath = "build/qualification/gemini_actual_media_v1.json", spendAuthorityPath = "build/config/standing_user_authorizations.json", now = new Date()} = {}) {
  const base = {status:"FAIL",code:"QUALIFICATION_REQUIRED",adapterId:GEMINI_ACTUAL_MEDIA_ADAPTER_ID,modalities:["image/jpeg","audio/wav"],transport:"generateContent",admissionClass:"gemini-measured-max-output-v1",qualificationRefs:[],serviceBindings:{factory:"createGeminiActualMediaObserver",observe:"observe",evidence:"mediaTransportEvidence"},independentIdentitySupported:true};
  if (model !== MODEL) return {...base,code:"MODEL_MISMATCH"};
  try {
    const routing = JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8"));
    const spec = routing.tasks?.["gemini-actual-media-observer"];
    const expected = {provider:"gemini",model:MODEL,requiresVision:true,requiresAudio:true,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:GEMINI_ACTUAL_MEDIA_ADAPTER_ID};
    if (!spec || canonical(spec)!==canonical(expected)) return {...base,code:"TASK_CONFIG_MISMATCH"};
    const auth = validateGeminiActualMediaSpendAuthority({root,path:spendAuthorityPath,model,now});
    if (!auth.ok) return {...base,code:auth.code || "SPEND_AUTHORITY_REQUIRED"};
    const qualification = validateGeminiActualMediaQualification({root,path:qualificationPath,model,now});
    if (!qualification.ok) return {...base,code:qualification.code || "QUALIFICATION_REQUIRED"};
    return {...base,status:"PASS",code:"QUALIFIED",qualificationRefs:[qualification.fingerprint]};
  } catch { return {...base,status:"UNKNOWN",code:"EVIDENCE_UNREADABLE"}; }
}

function validateActualMediaCallResult({result,request,userText,systemText,media,currentBuckets,qualificationFingerprint,spendAuthorityHash,root}) {
  const wire=result?.mediaTransportEvidence;
  if(!result||result.errorClass||typeof result.text!=="string"||!wire||wire.finishReason!=="STOP"||String(result.finishReason||"").toLowerCase()!=="stop")throw new TypeError("Gemini actual-media result is not a complete terminal response");
  const originalRequestId=wire.requestId;
  if(!ID.test(originalRequestId||""))throw new TypeError("Gemini actual-media source request identity is invalid");
  const validationRequest={...request,requestId:originalRequestId};
  const originalPrompt=userText.replace(`requestId=${request.requestId};`,`requestId=${originalRequestId};`);
  if(result.authoredBy?.promptSha256!==sha(Buffer.from(`${systemText}\n---\n${originalPrompt}`)))throw new TypeError("Gemini actual-media source prompt differs from the current semantic request");
  const observation=bindGeminiActualMediaResponse(JSON.parse(result.text),validationRequest);
  for(const row of [...request.frames,...request.audio]){const bytes=fs.readFileSync(insideRoot(root,row.path));if(sha(bytes)!==row.sha256)throw new TypeError("media file changed while Gemini was observing it");}
  const allowedBuckets=new Set(currentBuckets),expectedSchemaHash=sha(Buffer.from(canonical(GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA)));
  if(wire.requestId!==originalRequestId||wire.model!==MODEL||!wire.providerResponseId||wire.endpoint!=="generateContent"||wire.provider!=="gemini"||!allowedBuckets.has(wire.providerProjectKeyBucket)||wire.media.length!==media.length||wire.media.some((m,i)=>m.mediaId!==media[i].mediaId||m.mimeType!==media[i].mimeType||m.sha256!==media[i].sha256||m.byteLength!==media[i].byteLength||m.partIndex!==i+1)||!HASH.test(wire.requestBodySha256||"")||!HASH.test(wire.responseBodySha256||"")||wire.responseSchemaSha256!==expectedSchemaHash||wire.inputTokenSource!=="gemini-countTokens"||!Number.isFinite(wire.tokenCount)||!Number.isFinite(Date.parse(wire.startedAt))||!Number.isFinite(Date.parse(wire.completedAt)))throw new TypeError("Gemini transport evidence does not bind the sent media and route");
  if(request.producer.requestId===wire.requestId||(request.producer.sessionId&&request.producer.sessionId===wire.requestId))throw new TypeError("producer and reviewer request identities match");
  const adapterHash=sha(fs.readFileSync(OBSERVER_FILE));
  const evidence={schemaVersion:1,adapterId:GEMINI_ACTUAL_MEDIA_ADAPTER_ID,adapterHash,model:MODEL,provider:"gemini",endpoint:"generateContent",requestId:wire.requestId,providerResponseId:wire.providerResponseId,requestBodySha256:wire.requestBodySha256,responseBodySha256:wire.responseBodySha256,promptSha256:result.authoredBy.promptSha256,responseSchemaSha256:wire.responseSchemaSha256,media:wire.media,producer:request.producer,reviewer:{provider:"gemini",model:MODEL,providerProjectKeyBucket:wire.providerProjectKeyBucket,requestId:wire.requestId,providerResponseId:wire.providerResponseId,sessionId:null},qualificationFingerprint,spendAuthorityHash,finishReason:wire.finishReason,usage:result.usage,startedAt:wire.startedAt,completedAt:wire.completedAt,transport:wire,mayAccept:false};
  return {observation,evidence};
}

export function createGeminiActualMediaObserver({root = process.cwd(), runTask = runLlmTask, escalate = escalateGeminiMediaVerdict, qualificationMode = false, attemptLimit = 3} = {}) {
  const observe = async request => {
    let req;
    try { req = validateGeminiActualMediaRequest(request); } catch (error) { return failure("INVALID_MEDIA_REQUEST", error.message, false, null, true); }
    if (req.scope === "QUALIFICATION" && !qualificationMode) return failure("INVALID_MEDIA_REQUEST", "production observer rejects QUALIFICATION scope", false, null, true);
    const producer = req.producer;
    if ((producer.provider === "gemini" && producer.model === MODEL) || producer.requestId === req.requestId || (producer.sessionId && producer.sessionId === req.requestId)) return failure("PROVENANCE_INVALID", "producer and reviewer invocation identities are not independent", false, null, true);
    let checked;
    try { checked = qualificationMode ? {auth:{ok:true,fingerprint:sha(fs.readFileSync(insideRoot(root,req.spendAuthorityPath)))},qualification:{ok:true,fingerprint:sha(fs.readFileSync(insideRoot(root,req.qualificationPath)))}} : qualificationContext(root, req, new Date()); }
    catch { return failure("QUALIFICATION_REQUIRED", "current qualification or spend authority could not be validated", false, null, true); }
    if (!checked.auth.ok) return failure("SPEND_AUTHORITY_REQUIRED", checked.auth.reason || "free-tier authority is invalid", false, null, true);
    if (!checked.qualification.ok) return failure(checked.qualification.code || "QUALIFICATION_STALE", "current combined-media qualification is invalid", false, null, true);
    const media = [];
    try {
      for (const row of [...req.frames, ...req.audio]) {
        const file = insideRoot(root, row.path), bytes = fs.readFileSync(file);
        if (!inspectBytes(bytes, row.mimeType)) throw new Error("media file signature is invalid");
        const digest = sha(bytes); if (digest !== row.sha256) throw new Error("media file hash differs from request");
        media.push({mediaId:row.mediaId,mimeType:row.mimeType,sha256:digest,byteLength:bytes.length,bytes});
      }
    } catch (error) { return failure("INVALID_MEDIA_REQUEST", error.message, false, null, true); }
    const mediaQuestions = req.promptQuestions.map(q => `${q.questionId} targets ${q.mediaIds.join(",")}: ${q.question}`).join("\n");
    const ordinalMap = media.map((m,i) => `${i+1}=${m.mediaId}`).join("; ");
    const userText = `Actual-media observation contract v1. Observe only the attached JPEG image and WAV audio bytes. Do not infer from filenames, provenance, or expected answers. Report concrete visible/audible facts and uncertainty. This is observation only; never acceptance. requestId=${req.requestId}; itemId=${req.itemId}; media ordinals: ${ordinalMap}. ${GEMINI_ACTUAL_MEDIA_FIELD_RULES} Questions:\n${mediaQuestions}`;
    const systemText = "Observe the attached media independently. Answer the questions from visible and audible evidence only; never accept a production item.";
    const qualificationFingerprint = checked.qualification.fingerprint;
    const currentBuckets = geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env}).map(pair=>pair.bucketId).sort();
    if (!currentBuckets.length) return failure("SPEND_AUTHORITY_REQUIRED","no configured Gemini key/project bucket is currently available",false,null,true);
    const routeProvenance = {requestedProvider:"gemini",requestedModel:MODEL,adapterContractVersion:GEMINI_ACTUAL_MEDIA_ADAPTER_ID,qualificationFingerprint,providerContextWindow:1048576,providerMaxOutputTokens:65536,allowedProviderProjectKeyBuckets:currentBuckets,...(req.scope==="QUALIFICATION"?{}:{requestedCapability:"actual-media-observation"})};
    const semanticUserText=userText.replace(`requestId=${req.requestId};`,"requestId=<request-id>;");
    const implementationFiles={observer:OBSERVER_FILE,llmClient:path.resolve(path.dirname(OBSERVER_FILE),"llm_client.mjs"),qualification:path.resolve(path.dirname(OBSERVER_FILE),"gemini_actual_media_qualification.mjs")};
    const implementationHashes=Object.fromEntries(Object.entries(implementationFiles).map(([name,file])=>[name,sha(fs.readFileSync(file))]));
    const reuseFields={task:"gemini-actual-media-observer",provider:"gemini",model:MODEL,endpoint:"generateContent",role:"observer",scope:req.scope,itemId:req.itemId,producer,media:media.map(({mediaId,mimeType,sha256,byteLength},index)=>({mediaId,mimeType,sha256,byteLength,partIndex:index+1})),semanticPromptSha256:sha(Buffer.from(`${systemText}\n---\n${semanticUserText}`)),questionsSha256:sha(Buffer.from(canonical(req.promptQuestions))),responseSchemaSha256:sha(Buffer.from(canonical(GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA))),qualificationFingerprint,spendAuthorityHash:checked.auth.fingerprint,providerProjectKeyBuckets:currentBuckets,adapterId:GEMINI_ACTUAL_MEDIA_ADAPTER_ID,implementationHashes,attemptLimit:3,countTokenLimit:8};
    const validatorIdentityHash=`sha256:${sha(Buffer.from(canonical({owner:"gemini-actual-media-observer",version:1,implementationHashes})))}`;
    const validateReusableResult=value=>{try{return validateActualMediaCallResult({result:value,request:req,userText,systemText,media,currentBuckets,qualificationFingerprint,spendAuthorityHash:checked.auth.fingerprint,root}).observation.verdict==="PASS";}catch{return false;}};
    const callLedger=[];
    const call = (task, requestId) => runTask(root,task,{episode:req.episode,transmissionPurpose:req.scope==="QUALIFICATION"?"actual-media-qualification":"actual-media-observation",systemText,userText:userText.replace(`requestId=${req.requestId};`,`requestId=${requestId};`),media:media.map(m=>({label:`${m.mediaId} (${m.mimeType})`,mimeType:m.mimeType,base64:m.bytes.toString("base64")})),jsonMode:true,responseJsonSchema:GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA,routeProvenance,actualMediaRequestId:requestId,actualMediaAttemptLimit:Math.max(1,Math.min(3,attemptLimit)),actualMediaCountTokenLimit:8,actualMediaManifest:media.map(({bytes,...m},index)=>({...m,partIndex:index+1})),disableCache:true});
    const readCall = async (task,id) => { const raw=await call(task,id);const wire=raw?.mediaTransportEvidence;callLedger.push({task,requestId:id,route:wire?{provider:wire.provider,model:wire.model,providerProjectKeyBucket:wire.providerProjectKeyBucket}:null,responseId:wire?.providerResponseId||null,responseSha256:wire?.responseBodySha256||null,attempts:raw?.attempts||1,countTokensCalls:wire?.countTokensCalls||raw?.countTokensCalls||1,failed:Boolean(raw?.errorClass)});if(!raw||raw.errorClass)throw Object.assign(new Error(raw?.reason||"Gemini observer transport did not return a response"),{code:raw?.errorClass||"TRANSPORT_FAILURE",retryable:raw?.retryable,nextEligibleAt:raw?.nextEligibleAt,preDispatch:raw?.completionStatus==="rejected-before-dispatch"});const checkedResult=validateActualMediaCallResult({result:raw,request:req,userText:userText.replace(`requestId=${req.requestId};`,`requestId=${id};`),systemText,media,currentBuckets,qualificationFingerprint,spendAuthorityHash:checked.auth.fingerprint,root}); return {...checkedResult,raw}; };
    let result, first;
    try { first = await readCall("gemini-actual-media-observer",req.requestId); result=first.raw; }
    catch (error) { return failure(error?.code && error.code !== "unknown" ? error.code : "TRANSPORT_FAILURE",String(error?.message || error?.code || "Gemini actual-media dispatch failed").slice(0,300),Boolean(error?.retryable),error?.nextEligibleAt || null,Boolean(error?.preDispatch)); }
    if (!result || result.errorClass || typeof result.text !== "string" || !result.mediaTransportEvidence) {
      const codeMap = {"credential-required":"PROVIDER_DEFERRED","credential-blocked":"PROVIDER_DEFERRED","rate-limit":"PROVIDER_DEFERRED","quota-window-exhausted":"PROVIDER_DEFERRED","rate-limit-predicted":"PROVIDER_DEFERRED","output-budget-rejected":"OUTPUT_BUDGET_REJECTED","OUTPUT_BUDGET_REJECTED":"OUTPUT_BUDGET_REJECTED","token-count-unavailable":"TOKEN_COUNT_UNAVAILABLE","TOKEN_COUNT_UNAVAILABLE":"TOKEN_COUNT_UNAVAILABLE","packet-too-large":"PACKET_TOO_LARGE","PACKET_TOO_LARGE":"PACKET_TOO_LARGE","INVALID_COMPLETION":"INVALID_COMPLETION","qualification-required":"QUALIFICATION_REQUIRED","authorization-required":"SPEND_AUTHORITY_REQUIRED","bad-request":"INVALID_COMPLETION","invalid-completion":"INVALID_COMPLETION","resolved-provider-mismatch":"PROVENANCE_INVALID"};
      const code = codeMap[result?.errorClass] || (result?.retryable ? "PROVIDER_DEFERRED" : "TRANSPORT_FAILURE");
      return failure(code, result?.reason || "Gemini observer did not return transport evidence", Boolean(result?.retryable), result?.nextEligibleAt || result?.retryAfterAt || null, result?.completionStatus === "rejected-before-dispatch");
    }
    let validated;
    try { validated=first; }
    catch (error) { return failure(error.code || "INVALID_COMPLETION", error.message, false, null, false); }
    let observation=validated.observation,evidence=validated.evidence;
    if(["FAIL","UNCERTAIN"].includes(observation.verdict)){
      let escalation;try{escalation=await escalate({root,episode:req.episode,scope:req.scope,itemId:req.itemId,firstVerdict:observation.verdict,firstReason:observation.findings.map(f=>f.detail).join("; "),media:media.map(m=>({label:`${m.mediaId} (${m.mimeType})`,mimeType:m.mimeType,base64:m.bytes.toString("base64")}))});}
      catch(error){return failure(error.code||"route-config-invalid",error.message,false,null,true);}
      evidence={...evidence,firstPass:observation,firstPassSha256:sha(Buffer.from(canonical(observation))),escalation:escalation.receipt};
      observation={...observation,verdict:escalation.effectiveVerdict};
    }
    if(observation.verdict==="PASS"){
      let confirmation=null;
      try { confirmation=await readCall("gemini-actual-media-observer",`${req.requestId}-confirm`); } catch {}
      const sameAnswers=confirmation&&confirmation.observation.verdict==="PASS"&&observation.observations.every(row=>{const other=confirmation.observation.observations.find(x=>x.questionId===row.questionId);return other&&normalize(row.answer)===normalize(other.answer);});
      if(sameAnswers){evidence={...evidence,confirmation:confirmation.evidence,confirmationSha256:sha(Buffer.from(canonical(confirmation.observation)))};}
      else {
        let tie;try{tie=await escalate({root,episode:req.episode,scope:req.scope,itemId:req.itemId,firstVerdict:"UNCERTAIN",firstReason:"first-pass PASS not confirmed",media:media.map(m=>({label:`${m.mediaId} (${m.mimeType})`,mimeType:m.mimeType,base64:m.bytes.toString("base64")}))});}catch{tie={ok:false,code:"PROVIDER_DEFERRED"};}
        evidence={...evidence,confirmationAttempt:{task:"gemini-actual-media-observer",requestId:`${req.requestId}-confirm`},confirmation:confirmation?.evidence||null,confirmationSha256:confirmation?sha(Buffer.from(canonical(confirmation.observation))):null,tiebreak:tie.receipt||null};
        if(tie.ok===false||tie.code||tie.errorClass||!tie.effectiveVerdict||tie.outcome==="unconfirmed"){
          if(req.audio.length){evidence.thirdAttempt={task:"gemini-actual-media-observer",requestId:`${req.requestId}-third`};try{const third=await readCall("gemini-actual-media-observer",`${req.requestId}-third`);const votes=[validated.observation,confirmation?.observation,third.observation].filter(Boolean);const verdict=majority(votes.map(v=>v.verdict));const answers=majorityAnswers(votes,req.promptQuestions);if(!verdict||!answers)observation={...observation,verdict:"FAIL",findings:[...observation.findings,{code:"UNCONFIRMED_ACCEPT",severity:"error",mediaIds:[],detail:"No majority across three observations"}]};else observation={...observation,verdict,observations:answers};evidence={...evidence,third:third.evidence,thirdSha256:sha(Buffer.from(canonical(third.observation)))};}catch{observation={...observation,verdict:"FAIL",findings:[...observation.findings,{code:"UNCONFIRMED_ACCEPT",severity:"error",mediaIds:[],detail:"No majority across three observations"}]};}}
          else {try{const t=await runTask(root,"p12-media-tiebreak-image",{episode:req.episode,transmissionPurpose:"actual-media-observation",systemText,userText:userText.replace(`requestId=${req.requestId};`,`requestId=${req.requestId}-image-tie;`),media:media.map(m=>({label:`${m.mediaId} (${m.mimeType})`,mimeType:m.mimeType,base64:m.bytes.toString("base64")})),jsonMode:true,responseJsonSchema:GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA});const parsed=bindGeminiActualMediaResponse(JSON.parse(t.text),{...req,requestId:`${req.requestId}-image-tie`});observation={...parsed};evidence={...evidence,imageTiebreakTask:"p12-media-tiebreak-image",imageTiebreakRoute:{provider:t.authoredBy?.provider,model:t.authoredBy?.model},imageTiebreakResponseId:t.responseId||null,imageTiebreakSha256:sha(Buffer.from(t.text)),imageTiebreakRequestId:`${req.requestId}-image-tie`};}catch{observation={...observation,verdict:"FAIL",findings:[...observation.findings,{code:"UNCONFIRMED_ACCEPT",severity:"error",mediaIds:[],detail:"Image tie-break unavailable"}]};}}
        } else observation={...observation,verdict:tie.effectiveVerdict};
      }
    }
    evidence={...evidence,calls:callLedger};
    return {ok:true,observation,evidence,...(result.modelCallReuse?{modelCallReuse:result.modelCallReuse}:{})};
  };
  return {adapterId:GEMINI_ACTUAL_MEDIA_ADAPTER_ID,inspect:options=>inspectGeminiActualMediaObserver({root,...options}),observe};
}

function normalize(value){return String(value).normalize("NFC").trim().replace(/\s+/gu," ").toLowerCase();}
function majority(values){for(const v of ["PASS","FAIL","UNCERTAIN"]){if(values.filter(x=>x===v).length>=2)return v;}return null;}
function majorityAnswers(votes,questions){const answers=[];for(const q of questions){const rows=votes.map(v=>v.observations.find(r=>r.questionId===q.questionId)).filter(Boolean);const groups=new Map();for(const row of rows){const key=normalize(row.answer),group=groups.get(key)||{answer:row.answer,count:0};group.count++;groups.set(key,group);}const winner=[...groups.values()].find(x=>x.count>=2);if(!winner)return null;answers.push({questionId:q.questionId,mediaIds:q.mediaIds,answer:winner.answer});}return answers;}

function validateObservation(value, request) {
  const incomplete = message => Object.assign(new TypeError(message), {code:"INCOMPLETE_OBSERVATION"});
  const fields = ["schemaVersion","requestId","itemId","observations","verdict","findings","mayAccept"];
  exactObject(value,fields,"response");
  // The prompt names each attachment by ordinal ("media ordinals: 1=frame; 2=audio") and the model may answer with the ordinal.
  // Map an ordinal to the mediaId the prompt assigned it; the exact per-question media-set check below is unchanged.
  const orderedIds=[...request.frames,...request.audio].map(m=>String(m.mediaId));
  const byOrdinal=id=>{const text=String(id);return /^[1-9][0-9]*$/.test(text)&&!orderedIds.includes(text)&&orderedIds[Number(text)-1]?orderedIds[Number(text)-1]:id;};
  for(const row of [...(Array.isArray(value.observations)?value.observations:[]),...(Array.isArray(value.findings)?value.findings:[])])if(row&&Array.isArray(row.mediaIds))row.mediaIds=row.mediaIds.map(byOrdinal);
  if (value.schemaVersion!==1||value.requestId!==request.requestId||value.itemId!==request.itemId||value.mayAccept!==false||!["PASS","FAIL","UNCERTAIN"].includes(value.verdict)||!Array.isArray(value.observations)||!Array.isArray(value.findings)||value.findings.length>64) throw new TypeError("response envelope is invalid");
  if (value.observations.length!==request.promptQuestions.length) throw incomplete("response question coverage is incomplete");
  const seen=new Set();
  for(const row of value.observations){exactObject(row,["questionId","mediaIds","answer"],"observation");const q=request.promptQuestions.find(x=>x.questionId===row.questionId);if(!q||seen.has(row.questionId)||!Array.isArray(row.mediaIds)||JSON.stringify(row.mediaIds.slice().sort())!==JSON.stringify(q.mediaIds.slice().sort()))throw incomplete("per-question observation coverage is incomplete or differs from its exact media set");if(typeof row.answer!=="string"||!row.answer.trim()||row.answer.length>4096)throw new TypeError("per-question observation answer is invalid");seen.add(row.questionId);}
  for(const f of value.findings){exactObject(f,["code","severity","mediaIds","detail"],"finding");if(typeof f.code!=="string"||!f.code.trim()||f.code.length>80||!["info","warning","error"].includes(f.severity)||!Array.isArray(f.mediaIds)||f.mediaIds.some(id=>![...request.frames,...request.audio].some(m=>m.mediaId===id))||new Set(f.mediaIds).size!==f.mediaIds.length||typeof f.detail!=="string"||f.detail.length>4096)throw new TypeError("finding is invalid");}
}
