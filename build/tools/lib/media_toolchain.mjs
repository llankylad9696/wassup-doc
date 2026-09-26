import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {Readable, Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {renameWithRetry} from "./files.mjs";

const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export function ytDlpSpec(root,{platform=process.platform,arch=process.arch}={}){
  const lock=JSON.parse(fs.readFileSync(path.join(root,"build","config","media_toolchain.json"),"utf8"));
  if(lock.schemaVersion!==1||!lock.ytDlp?.version||!lock.ytDlp?.releaseBaseUrl)throw new Error("media_toolchain.json ytDlp lock is invalid");
  const artifact=lock.ytDlp.artifacts?.[`${platform}-${arch}`];
  if(!artifact?.file||!/^[a-f0-9]{64}$/.test(artifact.sha256||""))throw new Error(`yt-dlp has no pinned artifact for ${platform}-${arch}`);
  const executable=path.join(root,"build","runtime","bin",platform==="win32"?"yt-dlp.exe":"yt-dlp");
  const spec={...artifact,version:lock.ytDlp.version,url:`${lock.ytDlp.releaseBaseUrl}/${artifact.file}`,downloadTimeoutMs:Number(lock.ytDlp.downloadTimeoutMs),maxBytes:Number(lock.ytDlp.maxBytes),executable};
  if(platform==="win32"&&arch==="x64"){
    try{
      const override=JSON.parse(fs.readFileSync(path.join(root,"build","runtime","yt-dlp-active.json"),"utf8"));
      const expectedUrl="https://github.com/yt-dlp/yt-dlp/releases/download/"+override.version+"/yt-dlp.exe";
      if(override.schemaVersion===1&&/^\d{4}\.\d{2}\.\d{2}$/.test(override.version||"")&&/^[a-f0-9]{64}$/.test(override.sha256||"")&&override.file==="yt-dlp.exe"&&override.url===expectedUrl){
        spec.version=override.version;spec.sha256=override.sha256;spec.url=override.url;spec.activeRelease=true;
      }
    }catch{}
  }
  return spec;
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
    renameWithRetry(temporary,spec.executable,{removeSourceOnFailure:true});
  }finally{
    clearTimeout(timer);
    fs.rmSync(temporary,{force:true});
  }
  const after=inspectYtDlp(root,options);
  if(!after.ok)throw new Error(`yt-dlp bootstrap produced an unusable tool: ${after.reason}`);
  return {...after,provisioned:true};
}

const YTDLP_RELEASE_API="https://api.github.com/repos/yt-dlp/yt-dlp/releases";
const YTDLP_RELEASE_ROOT="https://github.com/yt-dlp/yt-dlp/releases/download/";
const YTDLP_MAX_EXE_BYTES=80*1024*1024;
const YTDLP_SMOKE_URL="https://www.youtube.com/watch?v=aqz-KE-bpKQ";

function officialReleaseAsset(release,name){
  const asset=(release.assets||[]).find(row=>row.name===name);
  const expected=YTDLP_RELEASE_ROOT+release.tag_name+"/"+name;
  if(!asset||asset.browser_download_url!==expected)throw new Error("official yt-dlp release is missing expected asset: "+name);
  return {...asset,url:expected};
}

async function fetchText(fetchImpl,url,headers={},timeoutMs=120_000){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    const response=await fetchImpl(url,{headers:{accept:"application/vnd.github+json",...headers},redirect:"follow",signal:controller.signal});
    if(!response.ok)throw new Error("official yt-dlp metadata returned HTTP "+response.status);
    return await response.text();
  }finally{clearTimeout(timer);}
}

export function parseYtDlpSha256Sums(text){
  const checksums=new Map();
  for(const line of String(text||"").split(/\r?\n/)){
    const match=line.trim().match(/^([a-f0-9]{64})\s+\*?(.+?)\s*$/i);
    if(match)checksums.set(match[2],match[1].toLowerCase());
  }
  return checksums;
}

export async function resolveLatestYtDlpRelease({fetchImpl=globalThis.fetch,version=null}={}){
  if(typeof fetchImpl!=="function")throw new Error("yt-dlp updater requires fetch");
  const endpoint=version?YTDLP_RELEASE_API+"/tags/"+encodeURIComponent(version):YTDLP_RELEASE_API+"/latest";
  const doc=JSON.parse(await fetchText(fetchImpl,endpoint));
  const tag=String(doc.tag_name||"");
  if(!/^\d{4}\.\d{2}\.\d{2}$/.test(tag)||doc.draft===true||doc.prerelease===true)throw new Error("official yt-dlp release response is not a stable dated release");
  if(version&&tag!==version)throw new Error("requested yt-dlp release "+version+", received "+tag);
  const executable=officialReleaseAsset(doc,"yt-dlp.exe");
  const sums=officialReleaseAsset(doc,"SHA2-256SUMS");
  const checksumText=await fetchText(fetchImpl,sums.url);
  const checksum=parseYtDlpSha256Sums(checksumText).get("yt-dlp.exe");
  if(!/^[a-f0-9]{64}$/.test(checksum||""))throw new Error("published SHA2-256SUMS has no checksum for yt-dlp.exe ("+tag+")");
  return {version:tag,releaseUrl:doc.html_url,executable:{...executable,sha256:checksum},checksums:sums};
}

async function downloadBounded(fetchImpl,url,file,maxBytes,timeoutMs=600_000){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  let response;
  try{response=await fetchImpl(url,{redirect:"follow",signal:controller.signal});}
  catch(error){clearTimeout(timer);throw error;}
  if(!response.ok||!response.body){clearTimeout(timer);throw new Error("official yt-dlp download returned HTTP "+response.status);}
  const declared=Number(response.headers?.get?.("content-length")||0);
  if(declared>maxBytes){clearTimeout(timer);throw new Error("official yt-dlp asset exceeds "+maxBytes+" bytes");}
  let bytes=0;
  const bound=new Transform({transform(chunk,_encoding,callback){bytes+=chunk.length;if(bytes>maxBytes)callback(new Error("official yt-dlp asset exceeds "+maxBytes+" bytes"));else callback(null,chunk);}});
  try{await pipeline(Readable.fromWeb(response.body),bound,fs.createWriteStream(file,{flags:"wx"}));}
  finally{clearTimeout(timer);}
  return bytes;
}

export function runYtDlpSmoke(binary,{version,smokeUrl=YTDLP_SMOKE_URL,spawn=spawnSync}={}){
  const versionResult=spawn(binary,["--ignore-config","--version"],{shell:false,windowsHide:true,encoding:"utf8",timeout:30000});
  const actual=String(versionResult.stdout||"").trim();
  if(versionResult.status!==0||actual!==version)return {ok:false,stage:"version",expected:version,actual,error:String(versionResult.stderr||versionResult.error?.message||"version mismatch")};
  const metadataResult=spawn(binary,["--ignore-config","--no-warnings","--skip-download","--dump-single-json","--no-playlist",smokeUrl],{shell:false,windowsHide:true,encoding:"utf8",timeout:90000,maxBuffer:16*1024*1024});
  if(metadataResult.status!==0)return {ok:false,stage:"metadata",error:String(metadataResult.stderr||metadataResult.error?.message||"metadata extraction failed")};
  try{
    const metadata=JSON.parse(String(metadataResult.stdout||""));
    if(!metadata.id||!metadata.webpage_url)return {ok:false,stage:"metadata",error:"metadata extraction omitted video identity"};
    return {ok:true,stage:"complete",version:actual,metadata:{id:metadata.id,title:metadata.title||null,webpageUrl:metadata.webpage_url}};
  }catch(error){return {ok:false,stage:"metadata",error:"metadata extraction returned invalid JSON: "+error.message};}
}

function writeActiveRelease(root,release){
  const file=path.join(root,"build","runtime","yt-dlp-active.json");
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temporary=file+"."+process.pid+".tmp";
  fs.writeFileSync(temporary,JSON.stringify({schemaVersion:1,version:release.version,sha256:release.executable.sha256,url:release.executable.url,file:"yt-dlp.exe",releaseUrl:release.releaseUrl,updatedAt:new Date().toISOString()},null,2)+"\n");
  renameWithRetry(temporary,file,{removeSourceOnFailure:true});
}

export async function updateYtDlp(root,{
  fetchImpl=globalThis.fetch,version=null,dryRun=false,smokeUrl=YTDLP_SMOKE_URL,runner=spawnSync,
  smokeImpl=runYtDlpSmoke,platform=process.platform,arch=process.arch,
}={}){
  if(platform!=="win32"||arch!=="x64")throw new Error("official update route currently supports only Windows x64");
  const release=await resolveLatestYtDlpRelease({fetchImpl,version});
  const binDirectory=path.join(root,"build","runtime","bin");
  const executable=path.join(binDirectory,"yt-dlp.exe");
  const temporary=path.join(binDirectory,"yt-dlp.exe."+process.pid+"."+crypto.randomBytes(5).toString("hex")+".tmp");
  const previous=executable+".previous";
  fs.mkdirSync(binDirectory,{recursive:true});
  try{
    const bytes=await downloadBounded(fetchImpl,release.executable.url,temporary,Math.min(YTDLP_MAX_EXE_BYTES,Number(release.executable.size||YTDLP_MAX_EXE_BYTES)));
    const actual=sha256File(temporary);
    if(actual!==release.executable.sha256)throw new Error("yt-dlp checksum mismatch ("+actual+" != published "+release.executable.sha256+")");
    const smoke=smokeImpl(temporary,{version:release.version,smokeUrl,spawn:runner});
    if(!smoke.ok)throw new Error("yt-dlp update smoke failed at "+smoke.stage+": "+(smoke.error||"unknown"));
    if(dryRun)return {ok:true,dryRun:true,version:release.version,sha256:actual,bytes,releaseUrl:release.releaseUrl,assetUrl:release.executable.url,checksumSource:release.checksums.url,smoke,installed:false};

    const existed=fs.existsSync(executable);
    if(existed){
      fs.rmSync(previous,{force:true});
      fs.copyFileSync(executable,previous,fs.constants.COPYFILE_EXCL);
    }
    try{
      renameWithRetry(temporary,executable,{removeSourceOnFailure:true});
      const installedSmoke=smokeImpl(executable,{version:release.version,smokeUrl,spawn:runner});
      if(!installedSmoke.ok)throw new Error("installed yt-dlp failed smoke at "+installedSmoke.stage+": "+(installedSmoke.error||"unknown"));
      writeActiveRelease(root,release);
      return {ok:true,dryRun:false,version:release.version,sha256:actual,bytes,releaseUrl:release.releaseUrl,assetUrl:release.executable.url,checksumSource:release.checksums.url,smoke:installedSmoke,installed:true,previous:existed?previous:null};
    }catch(error){
      if(existed&&fs.existsSync(previous))fs.copyFileSync(previous,executable);
      else fs.rmSync(executable,{force:true});
      throw error;
    }
  }finally{fs.rmSync(temporary,{force:true});}
}
