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
export function episodeMediaObjectPath({root,episode,sha256,extension}){
  if(!HEX.test(String(sha256||"")))throw new TypeError("episode media object needs a sha256");
  return path.join(storeDir(root,episode),`${sha256}${safeExt(extension)}`);
}
export function getEpisodeMedia({root,episode,sha256,extension}){return verifiedRead(episodeMediaObjectPath({root,episode,sha256,extension}),sha256);}
export function putEpisodeMedia({root,episode,bytes,extension}){
  const digest=sha(bytes),file=episodeMediaObjectPath({root,episode,sha256:digest,extension});
  writeOnce(file,bytes);
  return {sha256:digest,path:file};
}
export function episodePreviewPath({root,episode,sourceSha256,startMs,endMs,recipe}){
  if(!HEX.test(String(sourceSha256||"")))throw new TypeError("preview key needs the source sha256");
  const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`:JSON.stringify(value??null);
  return path.join(storeDir(root,episode,"previews"),`preview-${sha(canonical({sourceSha256,startMs,endMs,recipe:recipe||{}}))}.mp4`);
}
