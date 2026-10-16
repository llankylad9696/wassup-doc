import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isFixtureEpisode,isSyntheticArtifact} from "./fixture_episode.mjs";
import {AsyncLocalStorage} from "node:async_hooks";
import {redactSecretText} from "./secret_redaction.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {loadEnv} from "./env.mjs";
import {geminiConfiguredKeyBucketPairs,runLlmTask} from "./llm_client.mjs";
import {geminiKeyFingerprint} from "./gemini_key_loader.mjs";
import {routeImplementationIdentity} from "./route_implementation_identity.mjs";
import {GEMINI_P_AUDIO_RESPONSE_SCHEMAS,GEMINI_P_AUDIO_QUESTIONS,GEMINI_P_AUDIO_FINDING_CODES,bindGeminiPAudioResponse} from "./gemini_p_audio_audition.mjs";

export const GEMINI_P_AUDIO_ADAPTER_ID="gemini-generate-content-p-audio-v1";
export const GEMINI_P_AUDIO_MODEL="gemini-3.5-flash-lite";
const QUALIFICATION_SYSTEM="Listen to the attached WAV and answer only the requested audio questions from audible evidence.";
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const canon=value=>Array.isArray(value)?`[${value.map(canon).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canon(value[k])}`).join(",")}}`:JSON.stringify(value);
const resolve=(root,file)=>{if(typeof file!=="string"||!file||path.isAbsolute(file)||path.win32.isAbsolute(file)||file.split(/[\\/]/).includes(".."))throw new Error("qualification path must be project relative");const full=path.resolve(root,file);if(!full.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("qualification path escapes root");let cursor=path.resolve(root);for(const part of path.relative(cursor,full).split(path.sep)){cursor=path.join(cursor,part);if(fs.existsSync(cursor)&&fs.lstatSync(cursor).isSymbolicLink())throw new Error("qualification path traverses a link");}return full;};
// Unexported, async-scoped bootstrap capability: only the validated live producer
// can enter the existing pinned audio transport before the first receipt exists.
// It is never persisted and does not confer QUALIFIED status on any caller.
const admission=new AsyncLocalStorage();
const liveFetch=globalThis.fetch;
const HASH=/^[a-f0-9]{64}$/;
const RECEIPT="build/qualification/gemini_p_audio_v1.json";
const STATE="build/qualification/gemini_p_audio_v1.progress.json";
const read=(root,relative)=>JSON.parse(fs.readFileSync(resolve(root,relative),"utf8"));
function atomicJson(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=`${file}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx",mode:0o600});fs.renameSync(tmp,file);}
export function geminiPAudioImplementationHashes(root){
  const routing=read(root,"build/config/llm_routing.json");
  return {...routeImplementationIdentity(root,{
    "build/tools/lib/gemini_p_audio_qualification.mjs":{seeds:["qualifyGeminiPAudio","casePrompt","verifyCase","scoreGeminiPAudioCase"]},
    "build/tools/lib/gemini_p_audio_audition.mjs":{seeds:["createGeminiPAudioAuditionServices","validateGeminiPAudioTask","GEMINI_P_AUDIO_RESPONSE_SCHEMAS","GEMINI_P_AUDIO_QUESTIONS","GEMINI_P_AUDIO_FINDING_CODES"]},
    "build/tools/lib/llm_client.mjs":{seeds:["runLlmTask","callGemini","geminiConfiguredKeyBucketPairs"],exclude:["validateActualMediaTask","GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA_SHA256","GEMINI_ACTUAL_MEDIA_ADAPTER","GEMINI_ACTUAL_MEDIA_TASK"]}
  }),tasks:sha(canon([routing.tasks?.["gemini-p-audio-observer"],routing.tasks?.["gemini-p-audio-reviewer"],routing.pMediaEscalation,routing.tasks?.["gemini-media-escalator"]]))};
}
const implementationHashes=geminiPAudioImplementationHashes;
function wavValid(b){if(b.length<44||b.length>10*1024*1024||b.toString("ascii",0,4)!=="RIFF"||b.toString("ascii",8,12)!=="WAVE"||b.readUInt32LE(4)+8!==b.length)return false;let off=12,fmt=false,data=false;while(off+8<=b.length){const id=b.toString("ascii",off,off+4),len=b.readUInt32LE(off+4),end=off+8+len;if(end>b.length)return false;if(id==="fmt ")fmt=len>=16&&[1,3,0xfffe].includes(b.readUInt16LE(off+8))&&b.readUInt16LE(off+10)>0&&b.readUInt32LE(off+12)>0;if(id==="data")data=len>0;off=end+len%2;}return off===b.length&&fmt&&data;}
export function validateGeminiPAudioBenchmark({root=process.cwd(),manifestPath,now=new Date()}={}){
  if(!manifestPath)throw new Error("director-approved audio benchmark manifest is required");
  const m=read(root,manifestPath),time=new Date(now).getTime();
  if(m.schemaVersion!==1||m.artifact!=="GeminiPAudioBenchmarkV1"||m.source!=="real-audio"||!/^EP\d{3,}$/.test(m.episode||"")||isSyntheticArtifact(m)||m.fixture===true||m.approvedBy!=="director"||!Number.isFinite(Date.parse(m.approvedAt))||Date.parse(m.approvedAt)>time||!Number.isFinite(Date.parse(m.expiresAt))||Date.parse(m.expiresAt)<=time||Date.parse(m.expiresAt)-Date.parse(m.approvedAt)>7*86400000||typeof m.intendedUse!=="string"||!m.intendedUse.trim()||!Array.isArray(m.cases)||m.cases.length<6||m.cases.length>8)throw new Error("benchmark requires current director approval, real audio, intended use and six to eight cases (seven-day maximum validity)");
  const ids=new Set(),coverage=new Set();
  for(const c of m.cases){
    if(!c||!/^[a-z0-9-]{1,80}$/.test(c.caseId||"")||ids.has(c.caseId)||!["OBSERVER","REVIEWER"].includes(c.role)||!["positive","negative","uncertain"].includes(c.outcome)||c.source!=="real-audio"||typeof c.criteria!=="string"||!c.criteria.trim()||!HASH.test(c.audio?.sha256||"")||!HASH.test(c.sourceRef?.sha256||"")||!c.expected?.answers||!Array.isArray(c.expected.requiredFindingCodes))throw new Error("benchmark case or real-source provenance is invalid");
    ids.add(c.caseId);coverage.add(`${c.role}/${c.outcome}`);
    const b=fs.readFileSync(resolve(root,c.audio.path));if(!wavValid(b)||sha(b)!==c.audio.sha256||sha(fs.readFileSync(resolve(root,c.sourceRef.path)))!==c.sourceRef.sha256)throw new Error("benchmark WAV or source evidence hash is invalid");
    const questions=GEMINI_P_AUDIO_QUESTIONS.map(q=>q.questionId);
    if(Object.keys(c.expected.answers).sort().join("|")!==questions.slice().sort().join("|")||Object.entries(c.expected.answers).some(([id,a])=>!Array.isArray(a)||!a.length||a.some(v=>typeof v!=="string"||!qFor(id).includes(v)))||c.expected.requiredFindingCodes.some(v=>!GEMINI_P_AUDIO_FINDING_CODES.includes(v))||c.role==="REVIEWER"&&c.expected.verdict!==({positive:"PASS",negative:"FAIL",uncertain:"UNCERTAIN"})[c.outcome]||c.role==="OBSERVER"&&Object.hasOwn(c.expected,"verdict"))throw new Error("benchmark expected assertions must measure every closed answer vocabulary and the role outcome");
  }
  if(coverage.size!==6)throw new Error("benchmark requires positive, negative and uncertain cases for each independent role");
  return m;
}
function qFor(id){return GEMINI_P_AUDIO_QUESTIONS.find(q=>q.questionId===id)?.answerEnum||[];}
export function scoreGeminiPAudioCase(response,c){const answers=response?.answers,findings=response?.findings;return answers&&typeof answers==="object"&&!Array.isArray(answers)&&Array.isArray(findings)&&Object.entries(answers).every(([id,row])=>qFor(id).includes(row?.answer))&&findings.every(f=>GEMINI_P_AUDIO_FINDING_CODES.includes(f.code))&&Object.entries(c.expected.answers).every(([id,values])=>values.some(v=>v===answers[id]?.answer))&&c.expected.requiredFindingCodes.every(code=>findings.some(f=>f.code===code))&&(c.role!=="REVIEWER"||response?.verdict===c.expected.verdict);}
export function validateGeminiPAudioCheckpoint(progress,{identity,manifest,authority}={}){
  if(progress?.schemaVersion!==1||canon(progress.identity)!==canon(identity)||!Number.isInteger(progress.attemptsUsed)||progress.attemptsUsed<0||progress.attemptsUsed>identity.maxRequests||!Number.isInteger(progress.countTokensUsed)||progress.countTokensUsed!==progress.attemptsUsed||!progress.completed||typeof progress.completed!=="object"||Array.isArray(progress.completed)||Object.keys(progress.completed).length>progress.attemptsUsed)throw new Error("qualification checkpoint identity or counters are stale");
  if(progress.pending)throw new Error("interrupted provider request requires reconciliation; no blind retry");
  if(progress.failure?.retryable===false)throw new Error("nonretryable qualification failure requires reconciliation");
  if(progress.nextEligibleAt!==null&&!Number.isFinite(Date.parse(progress.nextEligibleAt)))throw new Error("invalid qualification cooldown");
  for(const [id,saved] of Object.entries(progress.completed)){const c=manifest.cases.find(c=>c.caseId===id);if(!c)throw new Error("checkpoint case is outside benchmark");verifyCase(c,saved,authority,GEMINI_P_AUDIO_RESPONSE_SCHEMAS);}
  return progress;
}
function casePrompt(c,requestId){return JSON.stringify({schemaVersion:1,role:c.role,requestId,instruction:c.role==="OBSERVER"?"Describe only the attached audible evidence; do not decide acceptance.":"Independently review only the attached WAV against the criteria. Do not rely on observer output.",questions:GEMINI_P_AUDIO_QUESTIONS,answerDetailPolicy:"answer must be one listed enum label; optional detail is free text for context and is not scored",...(c.role==="REVIEWER"?{criteria:c.criteria}:{}),responseContract:GEMINI_P_AUDIO_RESPONSE_SCHEMAS[c.role]});}
function verifyCase(c,saved,auth,schemas){
  const w=saved?.wireEvidence,r=saved?.response,bytes=saved?.audioBytes;
  if(saved?.caseId!==c.caseId||saved.role!==c.role||!saved.sessionId||saved.promptSha256!==sha(`${QUALIFICATION_SYSTEM}\n---\n${casePrompt(c,saved.requestId)}`)||!r||r.requestId!==saved.requestId||sha(canon(r))!==saved.responseHash||!scoreGeminiPAudioCase(r,c)||!w||validateSchema(w.response,schemas[c.role]).length||w.requestId!==saved.requestId||!w.providerResponseId||w.provider!=="gemini"||w.endpoint!=="generateContent"||w.model!==GEMINI_P_AUDIO_MODEL||w.finishReason!=="STOP"||w.inputTokenSource!=="gemini-countTokens"||w.taskName!==`gemini-p-audio-${c.role.toLowerCase()}`||!Number.isInteger(w.tokenCount)||w.tokenCount<1||w.attempt!==1||w.countTokensCalls!==1||w.responseHash!==sha(canon(w.response))||canon(bindGeminiPAudioResponse(w.response,c.role,saved.requestId))!==canon(r)||!auth.allowedBuckets.includes(w.providerProjectKeyBucket)||!HASH.test(w.requestBodySha256||"")||!HASH.test(w.responseBodySha256||"")||w.responseSchemaSha256!==sha(canon(schemas[c.role]))||!Number.isFinite(Date.parse(w.startedAt))||!Number.isFinite(Date.parse(w.completedAt))||w.media?.length!==1||w.media[0].partIndex!==1||w.media[0].mimeType!=="audio/wav"||w.media[0].sha256!==c.audio.sha256||w.media[0].byteLength!==bytes)throw new Error("qualification requires passing measured answers and complete real wire evidence for every case");
}

export function validateGeminiPAudioAuthority({root=process.cwd(),path:relative="build/config/standing_user_authorizations.json",now=new Date()}={}){
  try{
    const d=JSON.parse(fs.readFileSync(resolve(root,relative),"utf8"));
    const entry=d.geminiBillingDisabledAttestations?.find(x=>x?.id==="gemini-billing-disabled-existing-pool-20261007");
    const text="Yes, billing disabled";
    const digest=sha(text);
    if(!entry||entry.enabled!==true||entry.authorizedBy!=="user"||entry.authorizedOn!=="2026-10-07"||entry.timezone!=="Africa/Harare"||entry.userStatement!==text||entry.userStatementSha256!==digest||entry.scope!=="existing configured nineteen Gemini keys and their projects"||entry.configuredKeyCountAttested!==19||entry.billingDisabled!==true||entry.evidenceClass!=="user-attestation"||entry.existingConfiguredPoolOnly!==true||entry.additionalBudgetUsd!==0||entry.secretsAllowed!==false) return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"billing-disabled user attestation is missing or malformed"};
    const free=d.geminiFreeTierReview?.find(x=>x?.enabled===true&&x.provider==="gemini"&&x.mode==="free-tier-only"&&x.configuredKeyCountAttested===19&&x.additionalBudgetUsd===0&&x.secretsAllowed===false);
    const transmission=d.mediaReviewTransmission?.find(x=>x?.enabled===true&&x.allowedProviders?.includes("gemini")&&x.minimumNecessaryPayload===true&&x.secretsAllowed===false);
    if(!free||!transmission)return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"existing Gemini free-tier and media transmission authority are required"};
    const pairs=geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env});
    if(pairs.length!==19)return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"configured Gemini pool differs from the attested nineteen-key pool"};
    const poolFingerprint=sha(canon(pairs.map(p=>({bucketId:p.bucketId,keyFingerprint:geminiKeyFingerprint(p.key)})).sort((a,b)=>a.bucketId.localeCompare(b.bucketId))));
    return {ok:true,fingerprint:sha(canon({entry,free,transmission,poolFingerprint})),poolFingerprint,allowedBuckets:[...new Set(pairs.map(p=>p.bucketId))].sort(),evidenceClass:"user-attestation",additionalBudgetUsd:0};
  }catch{return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"authority or configured pool is unreadable"};}
}

export function validateGeminiPAudioQualification({root=process.cwd(),path:relative="build/qualification/gemini_p_audio_v1.json",authority=null,now=new Date()}={}){
  try{
    const active=admission.getStore();
    if(active?.root===path.resolve(root)&&relative===RECEIPT&&authority?.ok&&active.authorityFingerprint===authority.fingerprint&&active.poolFingerprint===authority.poolFingerprint)return {ok:true,status:"QUALIFYING",fingerprint:active.fingerprint,allowedBuckets:authority.allowedBuckets};
    const file=resolve(root,relative),record=JSON.parse(fs.readFileSync(file,"utf8"));
    if(record?.schemaVersion!==1||record?.artifact!=="GeminiPAudioQualificationV1"||record.status!=="QUALIFIED"||record.source!=="live"||record.adapterId!==GEMINI_P_AUDIO_ADAPTER_ID||record.model!==GEMINI_P_AUDIO_MODEL||!Number.isFinite(Date.parse(record.expiresAt))||Date.parse(record.expiresAt)<=new Date(now).getTime())return {ok:false,code:"QUALIFICATION_REQUIRED",reason:"no current live P09 audio qualification"};
    const {evidenceHash,...body}=record;if(sha(canon(body))!==evidenceHash)return {ok:false,code:"QUALIFICATION_STALE",reason:"P09 audio qualification evidence hash is stale"};
    if(!authority?.ok||record.authorityFingerprint!==authority.fingerprint||record.poolFingerprint!==authority.poolFingerprint)return {ok:false,code:"QUALIFICATION_STALE",reason:"P09 audio qualification authority or pool changed"};
    const manifest=validateGeminiPAudioBenchmark({root,manifestPath:record.manifestRef?.path,now});
    if(isFixtureEpisode(manifest.episode))throw new Error("fixture episodes cannot qualify production audio");
    if(sha(fs.readFileSync(resolve(root,record.manifestRef.path)))!==record.manifestRef.sha256||record.expiresAt!==manifest.expiresAt||canon(record.implementationHashes)!==canon(implementationHashes(root)))return {ok:false,code:"QUALIFICATION_STALE",reason:"P09 benchmark or implementation changed"};
    if(!Array.isArray(record.cases)||record.cases.length!==manifest.cases.length)throw new Error("incomplete case evidence");
    const identities=new Set();
    for(let i=0;i<manifest.cases.length;i++){const c=manifest.cases[i],saved=record.cases[i];if(saved.audioBytes!==fs.statSync(resolve(root,c.audio.path)).size)throw new Error("audio bytes changed");verifyCase(c,saved,authority,GEMINI_P_AUDIO_RESPONSE_SCHEMAS);for(const key of ["sessionId","requestId"]){const id=`${key}:${saved[key]}`;if(identities.has(id))throw new Error("independent execution identity reused");identities.add(id);}const responseId=saved.wireEvidence.providerResponseId;if(identities.has(`response:${responseId}`))throw new Error("provider response reused");identities.add(`response:${responseId}`);}
    return {ok:true,record,fingerprint:evidenceHash,allowedBuckets:authority.allowedBuckets};
  }catch{return {ok:false,code:"QUALIFICATION_REQUIRED",reason:"P09 audio qualification evidence is absent or malformed"};}
}

export async function qualifyGeminiPAudio({root=process.cwd(),manifestPath,spendAuthorityPath="build/config/standing_user_authorizations.json",maxRequests=8,maxUsd=0,live=false,resume=false}={}){
  let manifest,auth,identity;const deadline=Date.now()+20*60_000;
  try{
    if(maxUsd!==0||!Number.isInteger(maxRequests)||maxRequests<1||maxRequests>8)throw new Error("qualification caps are invalid");
    manifest=validateGeminiPAudioBenchmark({root,manifestPath});if(manifest.cases.length>maxRequests)throw new Error("request cap cannot cover benchmark");
    // Dry validation checks the approved benchmark and current implementation without requiring
    // credentials in the engineering checkout. Live dispatch still requires the attested pool.
    if(!live)return {exitCode:0,status:"DRY_VALID",networkCalls:0,caseCount:manifest.cases.length,manifestHash:sha(fs.readFileSync(resolve(root,manifestPath))),implementationHash:sha(canon(implementationHashes(root)))};
    auth=validateGeminiPAudioAuthority({root,path:spendAuthorityPath});if(!auth.ok)throw new Error(auth.reason);
    // The runtime task validator uses canonical authority; alternate files must agree.
    const canonical=validateGeminiPAudioAuthority({root});if(!canonical.ok||canonical.fingerprint!==auth.fingerprint)throw new Error("qualification authority differs from the runtime authority");
    const inputs=[manifestPath,spendAuthorityPath,...manifest.cases.flatMap(c=>[c.audio.path,c.sourceRef.path])];if(inputs.some(p=>[RECEIPT,STATE,`${STATE}.lock`].some(out=>resolve(root,p)===resolve(root,out))))throw new Error("qualification output overlaps input");
    identity={manifestRef:{path:manifestPath,sha256:sha(fs.readFileSync(resolve(root,manifestPath)))},implementationHashes:implementationHashes(root),authorityFingerprint:auth.fingerprint,poolFingerprint:auth.poolFingerprint,maxRequests,maxUsd};
    if(isFixtureEpisode(manifest.episode)||globalThis.fetch!==liveFetch||process.env.NODE_ENV==="test"||process.env.PRODUCTION_FIXTURE_MODE||process.env.LLM_FIXTURE_MODE||fs.existsSync(resolve(root,"build/fixture_episode.json")))throw new Error("fixtures or substituted transports cannot publish live qualification");
    const current=validateGeminiPAudioQualification({root,authority:auth});if(current.ok&&current.record.manifestRef.sha256===identity.manifestRef.sha256)return {exitCode:0,status:"QUALIFIED",reused:true,networkCalls:0,qualificationPath:RECEIPT,evidenceHash:current.fingerprint};
  }catch(error){return {exitCode:2,status:"INVALID",reason:redactSecretText(error.message,{root})};}
  const statePath=resolve(root,STATE),lock=`${statePath}.lock`;let locked=false;
  try{
    fs.mkdirSync(path.dirname(statePath),{recursive:true});fs.writeFileSync(lock,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}),{flag:"wx"});locked=true;
    let progress={schemaVersion:1,identity,attemptsUsed:0,countTokensUsed:0,completed:{},pending:null,nextEligibleAt:null};
    if(fs.existsSync(statePath)){
      // W585: a checkpoint for different inputs (code or manifest changed) can never resume; archive it and start fresh instead
      // of refusing both ways (fresh: "use --resume"; resume: "stale"), which left P09 unqualifiable on 2026-10-15.
      let prior=null;try{prior=read(root,STATE);}catch{}
      if(!resume&&prior&&canon(prior.identity)!==canon(identity))fs.renameSync(statePath,`${statePath}.stale-${new Date().toISOString().replace(/[:.]/g,"-")}`);
      else{if(!resume)throw new Error("qualification checkpoint exists; use --resume for identical inputs");
      progress=validateGeminiPAudioCheckpoint(read(root,STATE),{identity,manifest,authority:auth});}
    }else if(resume)throw new Error("qualification checkpoint is absent");
    for(const c of manifest.cases){
      if(progress.completed[c.caseId])continue;
      if(Date.now()>deadline||progress.attemptsUsed>=maxRequests||progress.countTokensUsed>=maxRequests)return {exitCode:75,status:"DEFERRED",reason:"qualification request or wall-clock bound reached"};
      if(progress.nextEligibleAt&&Date.parse(progress.nextEligibleAt)>Date.now())return {exitCode:75,status:"DEFERRED",reason:"provider cooldown is active",nextEligibleAt:progress.nextEligibleAt};
      const requestId=crypto.randomUUID(),sessionId=crypto.randomUUID(),schema=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[c.role],audio=fs.readFileSync(resolve(root,c.audio.path)),mediaManifest=[{mimeType:"audio/wav",sha256:sha(audio),byteLength:audio.length,partIndex:1}];
      if(sha(audio)!==c.audio.sha256)throw new Error("benchmark audio changed before dispatch");
      // Reserve before dispatch: even a process interruption cannot reset the cap.
      progress.attemptsUsed++;progress.countTokensUsed++;progress.pending={caseId:c.caseId,requestId,sessionId};atomicJson(statePath,progress);
      const fingerprint=sha(canon(identity));
      const result=await admission.run({root:path.resolve(root),fingerprint,authorityFingerprint:auth.fingerprint,poolFingerprint:auth.poolFingerprint},()=>runLlmTask(root,`gemini-p-audio-${c.role.toLowerCase()}`,{
        episode:manifest.episode,transmissionPurpose:"p09-audio-qualification",systemText:QUALIFICATION_SYSTEM,userText:casePrompt(c,requestId),
        media:[{label:"Audio benchmark (WAV)",mimeType:"audio/wav",base64:audio.toString("base64")}],jsonMode:true,responseJsonSchema:schema,
        routeProvenance:{requestedProvider:"gemini",requestedModel:GEMINI_P_AUDIO_MODEL,adapterContractVersion:GEMINI_P_AUDIO_ADAPTER_ID,qualificationFingerprint:fingerprint,providerContextWindow:1048576,providerMaxOutputTokens:65536,allowedProviderProjectKeyBuckets:auth.allowedBuckets,requestedCapability:"p09-audio-qualification"},
        pAudioRequest:{requestId,sessionId,role:c.role,mediaManifest},pAudioAttemptLimit:1,pAudioCountTokenLimit:1,disableCache:true,
      }));
      progress.pending=null;
      if(!result||result.errorClass){const eligible=Date.parse(result?.nextEligibleAt||result?.retryAfterAt||"");progress.nextEligibleAt=Number.isFinite(eligible)?new Date(eligible).toISOString():null;progress.failure={caseId:c.caseId,code:redactSecretText(String(result?.errorClass||"PROVIDER_FAILURE"),{root}),retryable:result?.retryable===true};atomicJson(statePath,progress);return {exitCode:result?.retryable?75:2,status:result?.retryable?"DEFERRED":"FAILED",reason:progress.failure.code,nextEligibleAt:progress.nextEligibleAt};}
      const response=bindGeminiPAudioResponse(JSON.parse(result.text),c.role,requestId),saved={caseId:c.caseId,role:c.role,requestId,sessionId,promptSha256:result.authoredBy?.promptSha256,audioBytes:audio.length,response,responseHash:sha(canon(response)),wireEvidence:result.mediaTransportEvidence};
      // Do not persist arbitrary provider prose without the central secret scrubber.
      if(redactSecretText(JSON.stringify(saved),{root})!==JSON.stringify(saved))throw new Error("provider evidence contains sensitive data");
      try{verifyCase(c,saved,auth,GEMINI_P_AUDIO_RESPONSE_SCHEMAS);}catch(error){progress.failure={caseId:c.caseId,code:"BENCHMARK_CASE_FAILED",retryable:false};progress.rejected=saved;atomicJson(statePath,progress);throw error;}
      progress.completed[c.caseId]=saved;progress.nextEligibleAt=null;atomicJson(statePath,progress);
    }
    const record={schemaVersion:1,artifact:"GeminiPAudioQualificationV1",status:"QUALIFIED",source:"live",adapterId:GEMINI_P_AUDIO_ADAPTER_ID,model:GEMINI_P_AUDIO_MODEL,...identity,cases:manifest.cases.map(c=>progress.completed[c.caseId]),createdAt:new Date().toISOString(),expiresAt:manifest.expiresAt};record.evidenceHash=sha(canon(record));
    // Validate uniqueness before atomic publication, including cross-role identity.
    for(const pick of [c=>c.requestId,c=>c.sessionId,c=>c.wireEvidence.providerResponseId])if(new Set(record.cases.map(pick)).size!==record.cases.length)throw new Error("qualification executions must be independent");
    if(canon(implementationHashes(root))!==canon(identity.implementationHashes)||sha(fs.readFileSync(resolve(root,manifestPath)))!==identity.manifestRef.sha256||validateGeminiPAudioAuthority({root}).fingerprint!==auth.fingerprint)throw new Error("qualification inputs changed during execution");
    validateGeminiPAudioBenchmark({root,manifestPath});
    atomicJson(resolve(root,RECEIPT),record);
    return {exitCode:0,status:"QUALIFIED",qualificationPath:RECEIPT,evidenceHash:record.evidenceHash,attemptsUsed:progress.attemptsUsed,countTokensUsed:progress.countTokensUsed};
  }catch(error){return {exitCode:2,status:"FAILED",reason:redactSecretText(error.message,{root})};}
  finally{if(locked)fs.unlinkSync(lock);}
}
