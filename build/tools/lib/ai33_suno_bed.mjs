import crypto from "node:crypto";
import {buildAmbiencePrompt} from "../generate_ambience_ai33.mjs";

export const AI33_SUNO_ENDPOINTS=Object.freeze({create:"/v1s/task/music-generation",task:"/v1/task/",credits:"/v1/credits"});
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const err=(code,message)=>Object.assign(new Error(message),{code});
const number=value=>Number.isFinite(Number(value))?Number(value):null;

export function assertAi33Authority(cls){
  const authority=cls?.useAuthority;
  if(cls?.useStatus!=="APPROVED_USE"||!authority||typeof authority.statement!=="string"||hash(authority.statement)!==authority.statementSha256)throw err("AUTHORITY_MISSING","AI33 prepaid-credit authority is missing or invalid");
  return true;
}

export async function withAi33Backoff(fn,{sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),random=Math.random,maxAttempts=5}={}){
  let last=null;
  for(let attempt=0;attempt<maxAttempts;attempt++){
    try{return await fn(attempt);}catch(error){
      const status=Number(error?.status||error?.statusCode),busy=status===503||/server_busy/i.test(String(error?.code||error?.message||"")),limited=status===429||/rate.?limit/i.test(String(error?.code||error?.message||""));
      if(!busy&&!limited)throw error;
      last=error;if(attempt+1>=maxAttempts)break;
      const retryAfter=number(error?.retryAfter??error?.headers?.get?.("retry-after")??error?.headers?.["retry-after"]);
      const hasRetryAfter=limited&&retryAfter!==null,base=hasRetryAfter?Math.max(0,retryAfter*1000):Math.min(60000,2000*(2**attempt));
      await sleep(Math.max(0,Math.min(60000,Math.round(hasRetryAfter?base:base+base*Math.max(0,Math.min(1,Number(random())||0))*.2))));
    }
  }
  throw err(last&&(Number(last.status||last.statusCode)===429||/rate.?limit/i.test(String(last.code||last.message)))?"RATE_LIMIT":"TRANSPORT_FAILURE","AI33 temporary service failure exhausted bounded retries");
}

export async function generateSunoBed({cls,demand,client,sleep,now=()=>new Date(),spentCredits=0}={}){
  assertAi33Authority(cls);
  const budget=cls.cost?.budget?.maxPerEpisode;if(!Number.isInteger(budget)||budget<1)throw err("AUTHORITY_MISSING","AI33 class has no bounded episode credit budget");
  const credits=await client.get(AI33_SUNO_ENDPOINTS.credits);const before=number(credits?.credits??credits?.balance??credits?.data?.credits??credits?.data?.balance);
  if(before===null)throw err("PROVIDER_SHAPE_ERROR","AI33 credits response omitted numeric balance");
  const estimate=3600;if(spentCredits+estimate>budget)throw err("QUOTA_EXHAUSTED","AI33 episode credit budget would be exceeded");
  const prompt=buildAmbiencePrompt({role:demand.role||demand.query,durationSec:demand.durationSec});
  if(typeof prompt!=="string"||prompt.length<1||prompt.length>500)throw err("PROMPT_UNSAFE","AI33 ambience prompt failed its safety bounds");
  let created;
  try{created=await withAi33Backoff(()=>client.postJson(AI33_SUNO_ENDPOINTS.create,{create_mode:"simple",gpt_description_prompt:prompt,make_instrumental:true}),{sleep});}
  catch(error){if(error.code)throw error;throw err("TRANSPORT_FAILURE","AI33 create request failed");}
  const taskId=created?.task_id??created?.taskId??created?.data?.task_id??created?.data?.taskId;if(typeof taskId!=="string"||!taskId)throw err("PROVIDER_SHAPE_ERROR","AI33 create response omitted task id");
  let task;
  try{task=await withAi33Backoff(()=>client.poll?client.poll(created):client.get(`${AI33_SUNO_ENDPOINTS.task}${encodeURIComponent(taskId)}`),{sleep});task=task?.task||task?.data||task;}
  catch(error){if(error.code)throw error;throw err("TRANSPORT_FAILURE","AI33 task request failed");}
  const root=task?.data||task,metadata=root?.metadata||{},clips=metadata?.suno_result?.clips;
  if(root?.type!=="suno_music"||!Array.isArray(clips)||!clips.length)throw err("PROVIDER_SHAPE_ERROR","AI33 completed task omitted suno_music clips");
  const valid=clips.filter(row=>typeof row?.audio_url==="string"&&row.audio_url.startsWith("https://")&&Number.isFinite(Number(row.duration)));
  if(!valid.length)throw err("PROVIDER_SHAPE_ERROR","AI33 clips have invalid URL or duration");
  const clip=valid.find(row=>Number(row.duration)>=Math.min(Number(demand.durationSec)||0,60))||valid.reduce((a,b)=>Number(a.duration)>=Number(b.duration)?a:b);
  const afterResponse=await client.get(AI33_SUNO_ENDPOINTS.credits),after=number(afterResponse?.credits??afterResponse?.balance??afterResponse?.data?.credits??afterResponse?.data?.balance),creditCost=number(root.credit_cost??metadata.credit_cost);
  if(after===null||creditCost===null||creditCost<0)throw err("PROVIDER_SHAPE_ERROR","AI33 completion omitted credit accounting");
  const generatedAt=now().toISOString(),model=metadata.major_model_version||root.major_model_version||null,clipId=String(clip.id??clip.clip_id??"first");
  const provenance={taskId,model,promptSha256:hash(prompt),clipId,clipDurationSec:Number(clip.duration),creditsBefore:before,creditsAfter:after,creditCost,generatedAt};
  const id=`ai33-suno-${hash({taskId,clipId}).slice(0,24)}`,requestHash=hash({taskId,promptSha256:provenance.promptSha256});
  const candidate={schemaVersion:"2.0.0",candidateId:id,providerId:"ai33",providerItemId:taskId,mediaType:"music",sourceUrl:`https://api.ai33.pro/v1/task/${encodeURIComponent(taskId)}`,directUrl:clip.audio_url,thumbnailUrl:null,rights:{status:"KNOWN",license:"generated-user-authorized",statement:"Instrumental ambience generated via AI33 Suno for this episode under the user's recorded AI33 authority",evidenceUri:"https://api.ai33.pro/docs"},technical:{mimeType:null,codec:null,bytes:null,width:null,height:null,durationMs:Number(clip.duration)*1000,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:[],matchedTerms:[],coverage:null,score:null,warning:false},contentHash:null,requestHash,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"NOT_APPLICABLE",height:"NOT_APPLICABLE",durationMs:"VALUE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"UNKNOWN",contentHash:"UNKNOWN"},provenance:{contractHash:hash("ai33-suno-v1"),requestHash,rawRecordHash:hash({taskId,clip}),queryVariantId:`ai33-${taskId}`,retrievedAt:generatedAt},transferRecipe:{providerId:"ai33",providerItemId:taskId,recordUri:`https://api.ai33.pro/v1/task/${encodeURIComponent(taskId)}`,adapterHash:hash("ai33-suno-bed-v1"),contractHash:hash("ai33-suno-v1"),sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{downloadLocation:clip.audio_url}}};
  return {candidate,creditCost,provenance};
}
