import {request, requestJson, download} from "./http.mjs";
import {loadEnv, requireCredential} from "./env.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {episodeFrom} from "./stage_journal.mjs";
import {loadLockedAi33NarrationProfile} from "./narration_profile.mjs";

const requireBin=createRequire(import.meta.url);
const ffprobeBin=(()=>{try{const value=requireBin("ffprobe-static"),file=typeof value==="string"?value:value?.path;return file&&fs.existsSync(file)?file:"ffprobe";}catch{return "ffprobe";}})();

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(canonical(value))).digest("hex");
const episodePattern=/^EP\d{3}$/;
const VOLATILE_KEYS=new Set(["requestId","request_id","taskId","task_id","retryAt","retry_at","retryTime","retry_time","tempPath","temporaryPath","outputPath","cachePath","rawCredentials"]);
function stableFields(value){
  if(Array.isArray(value))return value.map(stableFields);
  if(!value||typeof value!=="object")return value;
  return Object.fromEntries(Object.keys(value).filter(key=>!VOLATILE_KEYS.has(key)&&!/^(?:api[_-]?key|authorization|secret|password|token)$/i.test(key)).sort().map(key=>[key,stableFields(value[key])]));
}
function assertDefined(value,label="identity"){
  if(value===undefined)throw new TypeError(`${label} contains an undefined value`);
  if(value&&typeof value==="object")for(const [key,child] of Object.entries(value))assertDefined(child,`${label}.${key}`);
}

/** Stable identity for reusable AI33 work. Volatile request and filesystem details are excluded. */
export function ai33ReuseIdentity({episode,task,route,provider="ai33",model,fields,mediaHashes=[],producerIdentity,policy,contract,outputFormat,durationPolicy,postProcess}={}){
  if(!episodePattern.test(String(episode||""))||!task||!route||!model||!producerIdentity||!fields||typeof fields!=="object"||Array.isArray(fields))throw new TypeError("AI33 reuse identity is incomplete");
  if(!Array.isArray(mediaHashes)||mediaHashes.some(value=>!/^[a-f0-9]{64}$/.test(String(value))))throw new TypeError("AI33 media identity must contain SHA-256 hashes");
  assertDefined({task,route,provider,model,fields,mediaHashes,producerIdentity,policy:policy??null,contract:contract??null,outputFormat:outputFormat??null,durationPolicy:durationPolicy??null,postProcess:postProcess??null});
  const identity=canonical({schemaVersion:1,episode,task,route,provider,model,fields:stableFields(fields),mediaHashes:[...mediaHashes].sort(),producerIdentity:stableFields(producerIdentity),policy:stableFields(policy??null),contract:stableFields(contract??null),outputFormat:outputFormat??null,durationPolicy:stableFields(durationPolicy??null),postProcess:stableFields(postProcess??null)});
  return {identity,identitySha256:hash(identity)};
}

function ai33ReuseDirectory(root,episode){
  if(!episodePattern.test(String(episode||"")))throw new TypeError("AI33 reuse requires the current EP### episode");
  const base=path.resolve(root),target=path.resolve(base,"videos",episode,"_work","ai33_reuse");
  if(target===base||!target.startsWith(`${base}${path.sep}`))throw new Error("AI33 reuse path escaped project root");
  fs.mkdirSync(target,{recursive:true});let cursor=base;
  for(const part of path.relative(base,target).split(path.sep)){cursor=path.join(cursor,part);const stat=fs.lstatSync(cursor);if(stat.isSymbolicLink())throw new Error("AI33 reuse path contains a reparse point");}
  return target;
}
function pathModuleTmp(root,episode,bytes){const file=path.join(ai33ReuseDirectory(root,episode),`.probe-${process.pid}-${crypto.randomUUID()}.mp3`);fs.writeFileSync(file,bytes,{flag:"wx"});return file;}

/** Audio reuse is content-addressed, episode-scoped, and verified on each read. */
export function readAi33AudioReuse({root=process.cwd(),episode,identitySha256,validate=()=>true}={}){
  if(!/^[a-f0-9]{64}$/.test(String(identitySha256||"")))return {hit:false,reason:"identity-invalid"};
  try{
    const dir=ai33ReuseDirectory(root,episode),metaFile=path.join(dir,`${identitySha256}.json`),meta=JSON.parse(fs.readFileSync(metaFile,"utf8"));
    if(meta.schemaVersion!==1||meta.identitySha256!==identitySha256||!Number.isFinite(meta.durationSeconds)||meta.durationSeconds<=0||!/^audio-[a-f0-9]{64}\.(?:mp3|wav|m4a|aac|ogg|flac)$/.test(meta.objectName||""))return {hit:false,reason:"metadata-invalid"};
    const audioFile=path.join(dir,meta.objectName),stat=fs.lstatSync(audioFile);
    if(!stat.isFile()||stat.isSymbolicLink())return {hit:false,reason:"object-invalid"};
    const bytes=fs.readFileSync(audioFile),digest=hash(bytes);
    if(digest!==meta.contentSha256||meta.byteLength!==bytes.length||validate(bytes,meta)!==true)return {hit:false,reason:"content-invalid"};
    return {hit:true,bytes,meta};
  }catch{return {hit:false,reason:"not-found-or-invalid"};}
}

export function writeAi33AudioReuse({root=process.cwd(),episode,identitySha256,bytes,extension=".mp3",durationSeconds=null,sourceRequestId=null,validate=()=>true}={}){
  if(!/^[a-f0-9]{64}$/.test(String(identitySha256||""))||!Buffer.isBuffer(bytes)||!bytes.length||!Number.isFinite(durationSeconds)||durationSeconds<=0||validate(bytes,{durationSeconds})!==true)throw new TypeError("validated AI33 audio, duration, and identity are required");
  const dir=ai33ReuseDirectory(root,episode),contentSha256=hash(bytes),ext=String(extension).toLowerCase();
  if(!/^\.(?:mp3|wav|m4a|aac|ogg|flac)$/.test(ext))throw new TypeError("unsupported AI33 audio format");
  const objectName=`audio-${contentSha256}${ext}`,objectFile=path.join(dir,objectName),metaFile=path.join(dir,`${identitySha256}.json`);
  let objectOk=false;try{const stat=fs.lstatSync(objectFile);objectOk=stat.isFile()&&!stat.isSymbolicLink()&&hash(fs.readFileSync(objectFile))===contentSha256;}catch{}
  if(!objectOk){try{if(fs.existsSync(objectFile))fs.renameSync(objectFile,`${objectFile}.corrupt-${crypto.randomUUID()}`);}catch{}const temporary=`${objectFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temporary,bytes,{flag:"wx"});try{fs.linkSync(temporary,objectFile);}catch(error){if(error.code!=="EEXIST")throw error;}finally{try{fs.unlinkSync(temporary);}catch{}}}
  const existing=readAi33AudioReuse({root,episode,identitySha256,validate});
  if(existing.hit)return existing.meta;
  const meta={schemaVersion:1,identitySha256,contentSha256,objectName,byteLength:bytes.length,durationSeconds,sourceRequestId:typeof sourceRequestId==="string"?sourceRequestId:null,validatedAt:new Date().toISOString()};
  const temp=`${metaFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(meta)}\n`,{flag:"wx"});try{fs.renameSync(temp,metaFile);}finally{try{fs.unlinkSync(temp);}catch{}}
  return meta;
}

function deepFind(value, predicate, seen = new Set()) {
  if (value === null || value === undefined || seen.has(value)) return [];
  if (typeof value === "string") return predicate(value) ? [value] : [];
  if (typeof value !== "object") return [];
  seen.add(value);
  const output = [];
  for (const child of Array.isArray(value) ? value : Object.values(value)) output.push(...deepFind(child, predicate, seen));
  return output;
}

export function createAi33Client(root = process.cwd()) {
  const env = loadEnv(root);
  const key = requireCredential(env, "AI33_API_KEY");
  const base = String(env.AI33_BASE_URL || "https://api.ai33.pro").replace(/\/$/, "");
  const headers = {"xi-api-key": key};
  const pendingReuse=new Map(),completedReuse=new Map(),reuseByUrl=new Map();
  const currentEpisode=()=>{try{return episodeFrom(root);}catch{return null;}};
  const audioDuration=file=>{const result=spawnSync(ffprobeBin,["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",file],{encoding:"utf8",shell:false,windowsHide:true,timeout:30000});const seconds=Number(result.stdout?.trim());return result.status===0&&Number.isFinite(seconds)&&seconds>0?seconds:null;};
  const reuseContract=(route,fields)=>{
    if(!/^\/v3\/text-to-speech(?:\/dialogue)?$/.test(route))return null;
    const episode=currentEpisode();if(!episode)return null;
    try{const profile=loadLockedAi33NarrationProfile(root);return {episode,...ai33ReuseIdentity({episode,task:"tts",route,provider:"ai33",model:"elevenlabs-v3",fields,producerIdentity:{adapter:"ai33-client",version:1},policy:{locale:profile.locale||profile.language,voiceSelectionSource:profile.selectionSource,voiceId:profile.voiceId,pronunciationDictionarySha256:hash(profile.pronunciationLexicon||[])},outputFormat:"mp3",durationPolicy:{id:"positive-ffprobe-duration-v1",maxExpectedSeconds:Number(fields?.text?.length||0)*0.5},postProcess:"caller-audio-validation-v1"})};}catch{return null;}
  };

  return {
    base,
    async get(path) {
      return requestJson(`${base}${path}`, {headers});
    },
    async postJson(path, body) {
      return requestJson(`${base}${path}`, {method: "POST", headers: {...headers, "content-type":"application/json"}, body: JSON.stringify(body)}, 60000);
    },
    async postForm(path, fields) {
      const reuse=reuseContract(path,fields);
      if(reuse){
        const cached=readAi33AudioReuse({root,episode:reuse.episode,identitySha256:reuse.identitySha256,validate:(bytes,meta)=>{const temporary=pathModuleTmp(root,reuse.episode,bytes);try{return Math.abs((audioDuration(temporary)||0)-meta.durationSeconds)<0.03;}finally{try{fs.unlinkSync(temporary);}catch{}}}});
      if(cached.hit){const taskId=`reuse-${reuse.identitySha256}`;pendingReuse.set(taskId,{reuse,meta:cached.meta});return {task_id:taskId};}
      }
      const form = new FormData();
      for (const [name, value] of Object.entries(fields)) if (value !== undefined && value !== null && value !== "") form.set(name, typeof value === "string" ? value : JSON.stringify(value));
      const created=await requestJson(`${base}${path}`, {method: "POST", headers, body: form}, 60000);
      if(reuse){const taskId=created?.task_id||created?.taskId||created?.data?.task_id||created?.data?.taskId;if(taskId)pendingReuse.set(String(taskId),{reuse,meta:null,sourceRequestId:String(taskId)});}
      return created;
    },
    async poll(taskOrId, {intervalMs = 3000, timeoutMs = 30 * 60 * 1000} = {}) {
      const taskId = typeof taskOrId === "string" ? taskOrId : taskOrId?.task_id || taskOrId?.taskId || taskOrId?.data?.task_id || taskOrId?.data?.taskId;
      if (!taskId) throw new Error(`AI33 response did not include task_id: ${JSON.stringify(taskOrId).slice(0, 500)}`);
      if(String(taskId).startsWith("reuse-")){const saved=pendingReuse.get(String(taskId));if(!saved?.meta)throw new Error("AI33 reuse task has no verified audio object");const sourceTaskId=saved.meta.sourceRequestId||String(taskId),url=`https://ai33-reuse.invalid/${saved.meta.contentSha256}.mp3`;reuseByUrl.set(url,saved);return {taskId:sourceTaskId,task:{status:"completed",task_id:sourceTaskId,audio_url:url,model:"elevenlabs-v3",reused:true}};}
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        let task;
        try {
          task = await requestJson(`${base}/v1/task/${encodeURIComponent(taskId)}`, {headers}, 30000);
        } catch (error) {
          // Per docs (build/tools/lib/ai33_client.mjs's OpenSpeaker API doc): HTTP 503 with code
          // "server_busy" is temporary server capacity pressure, not a task failure or a user
          // rate-limit violation, and should be retried like any other transient poll -- a single
          // 503 during a 30-minute polling window must not kill an otherwise-succeeding task.
          if (error.status === 503 || /server_busy/i.test(String(error.message))) {
            await new Promise(resolve => setTimeout(resolve, intervalMs));
            continue;
          }
          throw error;
        }
        const status = String(task.status || task.state || task.data?.status || task.data?.state || "").toLowerCase();
        if (["completed", "complete", "succeeded", "success", "done"].includes(status)) {const saved=pendingReuse.get(String(taskId));if(saved)completedReuse.set(String(taskId),saved);return {taskId, task:saved?{...task,task_id:taskId}:task};}
        if (["failed", "error", "cancelled", "canceled"].includes(status)) throw new Error(`AI33 task ${taskId} failed: ${JSON.stringify(task).slice(0, 1000)}`);
        await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
      throw new Error(`AI33 task ${taskId} timed out after ${Math.round(timeoutMs / 1000)}s`);
    },
    outputUrls(task) {
      const urls=[...new Set(deepFind(task, value => /^https?:\/\//i.test(value) && /\.(mp3|wav|m4a|aac|ogg|flac)(\?|$)/i.test(value)))];
      const taskId=task?.task_id||task?.taskId||task?.id||task?.data?.task_id||task?.data?.taskId,saved=completedReuse.get(String(taskId||""));if(saved)for(const url of urls)reuseByUrl.set(url,saved);
      return urls;
    },
    imageOutputUrls(task) {
      return [...new Set(deepFind(task, value => /^https?:\/\//i.test(value) && /\.(png|jpe?g|webp|avif)(\?|$)/i.test(value)))];
    },
    async download(url, dest) {
      const cached=reuseByUrl.get(String(url));
      if(cached){const dir=ai33ReuseDirectory(root,cached.reuse.episode),object=path.join(dir,cached.meta.objectName),bytes=fs.readFileSync(object);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);return {reused:true,sha256:cached.meta.contentSha256};}
      let sameOrigin = false;
      try { sameOrigin = new URL(url).host === new URL(base).host; } catch { sameOrigin = false; }
      const result=await download(url, dest, {headers: sameOrigin ? headers : {}});
      const saved=reuseByUrl.get(String(url));
      if(saved){const bytes=fs.readFileSync(dest),durationSeconds=audioDuration(dest);if(durationSeconds){try{const meta=writeAi33AudioReuse({root,episode:saved.reuse.episode,identitySha256:saved.reuse.identitySha256,bytes,extension:path.extname(new URL(url).pathname)||".mp3",durationSeconds,sourceRequestId:saved.sourceRequestId||null,validate:(value,record)=>value.length===record.byteLength||record.byteLength===undefined});saved.meta=meta;}catch{}}}
      return result;
    },
    request
  };
}
