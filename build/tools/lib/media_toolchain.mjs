import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {Readable, Transform} from "node:stream";
import {pipeline} from "node:stream/promises";

const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export function ytDlpSpec(root,{platform=process.platform,arch=process.arch,executablePath=null}={}){
  const lock=JSON.parse(fs.readFileSync(path.join(root,"build","config","media_toolchain.json"),"utf8"));
  if(lock.schemaVersion!==1||!lock.ytDlp?.version||!lock.ytDlp?.releaseBaseUrl)throw new Error("media_toolchain.json ytDlp lock is invalid");
  const artifact=lock.ytDlp.artifacts?.[`${platform}-${arch}`];
  if(!artifact?.file||!/^[a-f0-9]{64}$/.test(artifact.sha256||""))throw new Error(`yt-dlp has no pinned artifact for ${platform}-${arch}`);
  const executable=executablePath===null?path.join(root,"build","runtime","bin",platform==="win32"?"yt-dlp.exe":"yt-dlp"):path.resolve(String(executablePath));
  if(executablePath!==null&&!path.isAbsolute(String(executablePath)))throw new Error("yt-dlp executablePath override must be absolute");
  return {...artifact,version:lock.ytDlp.version,url:`${lock.ytDlp.releaseBaseUrl}/${artifact.file}`,downloadTimeoutMs:Number(lock.ytDlp.downloadTimeoutMs),maxBytes:Number(lock.ytDlp.maxBytes),executable};
}

export function inspectYtDlp(root,options={}){
  const spec=ytDlpSpec(root,options);
  if(!fs.existsSync(spec.executable))return {ok:false,reason:"missing",spec};
  const actualSha256=sha256File(spec.executable);
  if(actualSha256!==spec.sha256)return {ok:false,reason:"hash-mismatch",actualSha256,spec};
  const run=(options.spawn||spawnSync)(spec.executable,["--version"],{shell:false,windowsHide:true,encoding:"utf8",timeout:30000});
  if(run.status!==0)return {ok:false,reason:`launch-failed:${run.error?.code||run.status}`,spec};
  return {ok:true,path:spec.executable,version:String(run.stdout||"").trim(),sha256:actualSha256,spec};
}

export async function ensureYtDlp(root,{fetchImpl=globalThis.fetch,...options}={}){
  const before=inspectYtDlp(root,options);
  if(before.ok)return {...before,provisioned:false};
  const {spec}=before;
  if(typeof fetchImpl!=="function")throw new Error("yt-dlp bootstrap requires fetch support");
  fs.mkdirSync(path.dirname(spec.executable),{recursive:true});
  const temporary=`${spec.executable}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),spec.downloadTimeoutMs);
  try{
    const response=await fetchImpl(spec.url,{signal:controller.signal,redirect:"follow"});
    if(!response.ok||!response.body)throw new Error(`official yt-dlp download returned HTTP ${response.status}`);
    const declared=Number(response.headers?.get?.("content-length")||0);
    if(declared>spec.maxBytes)throw new Error(`official yt-dlp download exceeds ${spec.maxBytes} bytes`);
    let bytes=0;
    const bound=new Transform({transform(chunk,_encoding,callback){bytes+=chunk.length;if(bytes>spec.maxBytes)callback(new Error(`official yt-dlp download exceeds ${spec.maxBytes} bytes`));else callback(null,chunk);}});
    await pipeline(Readable.fromWeb(response.body),bound,fs.createWriteStream(temporary,{flags:"wx"}));
    const actual=sha256File(temporary);
    if(actual!==spec.sha256)throw new Error(`yt-dlp checksum mismatch (${actual} != ${spec.sha256})`);
    if(process.platform!=="win32")fs.chmodSync(temporary,0o755);
    fs.rmSync(spec.executable,{force:true});
    fs.renameSync(temporary,spec.executable);
  }finally{
    clearTimeout(timer);
    fs.rmSync(temporary,{force:true});
  }
  const after=inspectYtDlp(root,options);
  if(!after.ok)throw new Error(`yt-dlp bootstrap produced an unusable tool: ${after.reason}`);
  return {...after,provisioned:true};
}

export async function resolveYtDlpForPreflight(root,{allowProvisioning=true,...options}={}){
  if(allowProvisioning!==false)return ensureYtDlp(root,options);
  const inspected=inspectYtDlp(root,options);
  return{...inspected,provisioned:false,provisioningAllowed:false};
}
