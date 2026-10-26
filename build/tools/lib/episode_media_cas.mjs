import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HEX=/^[a-f0-9]{64}$/;
const safeExt=value=>String(value||"").replace(/[^.a-z0-9]/gi,"").slice(0,12);
function storeDir(root,episode,...parts){
  if(!/^EP\d{3,}$/.test(String(episode||"")))throw Object.assign(new Error("episode media store needs a canonical episode"),{code:"MISSING_FIELD"});
  const base=path.resolve(root),dir=path.resolve(base,"videos",episode,"_work","cas",...parts);
  fs.mkdirSync(dir,{recursive:true});
  const real=fs.realpathSync(dir),realBase=fs.realpathSync(base);
  if(real!==dir||!real.startsWith(`${realBase}${path.sep}`))throw Object.assign(new Error("episode media store contains a reparse point or escapes the project"),{code:"TECHNICAL_REJECT"});
  return dir;
}
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const stable=value=>Array.isArray(value)?`[${value.map(stable).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`:JSON.stringify(value??null);
function sourceKey({providerId,providerItemId,sourceUrl,contractHash,transferHash=null}){
  if(!providerId||!providerItemId||!sourceUrl||!HEX.test(String(contractHash||"")))throw new TypeError("episode media source needs provider, item, URL and contract hash");
  if(transferHash!==null&&!HEX.test(String(transferHash)))throw new TypeError("episode media transfer hash is invalid");
  return sha(stable({providerId,providerItemId,sourceUrl,contractHash,transferHash}));
}
function verifiedRead(file,expected){
  let stat;try{stat=fs.lstatSync(file);}catch{return null;}
  if(!stat.isFile()||stat.isSymbolicLink())return null;
  const bytes=fs.readFileSync(file);
  if(sha(bytes)===expected)return bytes;
  const ext=path.extname(file);
  try{fs.renameSync(file,`${file.slice(0,file.length-ext.length)}.corrupt-${crypto.randomUUID()}${ext}`);}catch{}
  return null;
}
function writeOnce(file,bytes){
  if(fs.existsSync(file))return;
  const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp,bytes,{flag:"wx"});
  try{fs.renameSync(temp,file);}catch(error){try{fs.rmSync(temp,{force:true});}catch{}if(!fs.existsSync(file))throw error;}
}
function findContentObject({root,episode,sha256}){
  const dir=storeDir(root,episode);
  for(const name of fs.readdirSync(dir).filter(name=>name.startsWith(`${sha256}.`)).sort()){
    const file=path.join(dir,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink())continue;
    if(verifiedRead(file,sha256))return file;
  }
  return null;
}
export function episodeMediaObjectPath({root,episode,sha256,extension}){
  if(!HEX.test(String(sha256||"")))throw new TypeError("episode media object needs a sha256");
  return path.join(storeDir(root,episode),`${sha256}${safeExt(extension)}`);
}
export function getEpisodeMedia({root,episode,sha256,extension}){
  const expected=episodeMediaObjectPath({root,episode,sha256,extension});
  const bytes=verifiedRead(expected,sha256);
  if(bytes)return bytes;
  const existing=findContentObject({root,episode,sha256});
  return existing?verifiedRead(existing,sha256):null;
}
export function putEpisodeMedia({root,episode,bytes,extension}){
  const digest=sha(bytes),existing=findContentObject({root,episode,sha256:digest});
  if(existing)return {sha256:digest,path:existing};
  const file=episodeMediaObjectPath({root,episode,sha256:digest,extension});
  writeOnce(file,bytes);
  if(!verifiedRead(file,digest))throw Object.assign(new Error("episode CAS object failed content verification after write"),{code:"TECHNICAL_REJECT"});
  return {sha256:digest,path:file};
}
/** Store one verified object in the episode CAS and make the run copy a hard link where supported. */
export function linkEpisodeMediaIntoRun({root,episode,runId,bytes,extension,destination,object:providedObject=null,link=fs.linkSync}){
  if(typeof runId!=="string"||!/^[-a-zA-Z0-9_.]+$/.test(runId)||!Buffer.isBuffer(bytes))throw new TypeError("episode run media link needs a run identity and verified bytes");
  const base=path.resolve(root),workspace=path.resolve(base,"videos",episode,"_work",runId),target=path.resolve(destination);
  const targetRelative=path.relative(workspace,target);
  if(!targetRelative||targetRelative===".."||targetRelative.startsWith(`..${path.sep}`)||path.isAbsolute(targetRelative))throw Object.assign(new Error("episode run media destination is outside the current _work run"),{code:"TECHNICAL_REJECT"});
  const realBase=fs.realpathSync(base),realWorkspace=fs.realpathSync(workspace);
  if(realWorkspace!==workspace||!realWorkspace.startsWith(`${realBase}${path.sep}`))throw Object.assign(new Error("episode run media workspace contains a reparse point or escapes the project"),{code:"TECHNICAL_REJECT"});
  let cursor=workspace;
  for(const part of path.relative(workspace,path.dirname(target)).split(path.sep).filter(Boolean)){
    cursor=path.join(cursor,part);
    const stat=fs.lstatSync(cursor);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw Object.assign(new Error("episode run media destination contains a reparse point"),{code:"TECHNICAL_REJECT"});
  }
  const digest=sha(bytes),object=providedObject||putEpisodeMedia({root,episode,bytes,extension});
  if(object.sha256!==digest)throw Object.assign(new Error("episode CAS object identity differs from verified run bytes"),{code:"STALE_CHECKPOINT"});
  const casRoot=storeDir(root,episode),realObject=fs.realpathSync(object.path);
  if(realObject!==object.path||!realObject.startsWith(`${casRoot}${path.sep}`))throw Object.assign(new Error("episode CAS object contains a reparse point or escapes the episode store"),{code:"TECHNICAL_REJECT"});
  const objectStat=fs.lstatSync(object.path);
  if(!objectStat.isFile()||objectStat.isSymbolicLink())throw Object.assign(new Error("episode CAS object is unsafe"),{code:"TECHNICAL_REJECT"});
  let prior=null;
  try{
    const stat=fs.lstatSync(target);
    if(!stat.isFile()||stat.isSymbolicLink()||sha(fs.readFileSync(target))!==digest)throw Object.assign(new Error("existing episode run media differs from verified bytes"),{code:"STALE_CHECKPOINT"});
    prior=stat;
    if(stat.dev===objectStat.dev&&stat.ino===objectStat.ino)return {sha256:digest,path:target,casPath:object.path,mode:"hardlink"};
  }catch(error){if(error?.code!=="ENOENT")throw error;}
  const temporary=`${target}.${process.pid}.${crypto.randomUUID()}.link`;
  let linkError=null;
  try{
    link(object.path,temporary);
    if(prior)fs.unlinkSync(target);
    fs.renameSync(temporary,target);
    return {sha256:digest,path:target,casPath:object.path,mode:"hardlink"};
  }catch(error){
    linkError=error;
    try{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}catch{}
  }
  if(!fs.existsSync(target))fs.writeFileSync(target,bytes,{flag:"wx"});
  const fallbackStat=fs.lstatSync(target);
  if(!fallbackStat.isFile()||fallbackStat.isSymbolicLink()||sha(fs.readFileSync(target))!==digest)throw Object.assign(new Error("episode media link failed and verified copy fallback could not be established"),{code:"TECHNICAL_REJECT",cause:linkError});
  return {sha256:digest,path:target,casPath:object.path,mode:"copy",linkFallback:{code:String(linkError?.code||"LINK_FAILED"),reason:String(linkError?.message||linkError).slice(0,240)}};
}
/** Index only a refetch identity and digest. The bytes remain in the transient episode CAS. */
export function putEpisodeMediaSource({root,episode,providerId,providerItemId,sourceUrl,contractHash,transferHash=null,bytes,extension}){
  const key=sourceKey({providerId,providerItemId,sourceUrl,contractHash,transferHash});
  const object=putEpisodeMedia({root,episode,bytes,extension});
  const file=path.join(storeDir(root,episode,"sources"),`${key}.json`);
  const record={schemaVersion:1,key,sha256:object.sha256,extension:safeExt(extension)};
  const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp,`${JSON.stringify(record)}\n`,{flag:"wx"});
  fs.renameSync(temp,file);
  return object;
}
export function getEpisodeMediaSource({root,episode,providerId,providerItemId,sourceUrl,contractHash,transferHash=null,extension}){
  const key=sourceKey({providerId,providerItemId,sourceUrl,contractHash,transferHash});
  const file=path.join(storeDir(root,episode,"sources"),`${key}.json`);
  let record;try{if(!fs.lstatSync(file).isFile())return null;record=JSON.parse(fs.readFileSync(file,"utf8"));}catch{return null;}
  if(record?.schemaVersion!==1||record.key!==key||!HEX.test(String(record.sha256||""))||record.extension!==safeExt(extension))return null;
  const bytes=getEpisodeMedia({root,episode,sha256:record.sha256,extension});
  return bytes?{bytes,sha256:record.sha256}:null;
}
export function episodePreviewPath({root,episode,sourceSha256,startMs,endMs,recipe}){
  if(!HEX.test(String(sourceSha256||"")))throw new TypeError("preview key needs the source sha256");
  const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`:JSON.stringify(value??null);
  return path.join(storeDir(root,episode,"previews"),`preview-${sha(canonical({sourceSha256,startMs,endMs,recipe:recipe||{}}))}.mp4`);
}
