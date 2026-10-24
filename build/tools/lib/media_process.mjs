// W722 (EP001 P05 2026-10-24): candidate preparation ran ffmpeg/ffprobe through spawnSync and hashed whole media files with
// readSync on the stage's one main thread, so downloads, dispatch and judge replies stalled behind every sheet and probe and
// the 19-key judge route saw ~5 calls/min. Media processes now run asynchronously in a pool sized to the machine, and file
// hashes are streamed and remembered per file identity (path, size, mtime, ctime) so one file is read once per process.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";

// Two cores stay free for the stage's event loop and the watcher.
export const MEDIA_PROCESS_SLOTS=Math.max(2,(typeof os.availableParallelism==="function"?os.availableParallelism():os.cpus().length)-2);
let active=0;const waiting=[];
const acquire=()=>active<MEDIA_PROCESS_SLOTS?(active++,Promise.resolve()):new Promise(resolve=>waiting.push(resolve));
const releaseSlot=()=>{const next=waiting.shift();if(next)next();else active--;};
export function mediaProcessLoad(){return {active,waiting:waiting.length,slots:MEDIA_PROCESS_SLOTS};}

/** spawnSync-shaped result ({status, stdout, stderr, error}) without blocking the event loop. */
export async function runMediaProcess(executable,args,{cwd,timeout=120000,encoding="buffer",maxBuffer=16*1024*1024}={}){
  await acquire();
  try{
    return await new Promise(resolve=>{
      const out=[],err=[];let outBytes=0,errBytes=0,settled=false,error=null,timer=null;
      let child;
      const finish=status=>{if(settled)return;settled=true;if(timer)clearTimeout(timer);
        const stdout=Buffer.concat(out),stderr=Buffer.concat(err);
        resolve({status,error,stdout:encoding==="buffer"?stdout:stdout.toString(encoding),stderr:encoding==="buffer"?stderr:stderr.toString(encoding)});};
      try{child=spawn(executable,args,{cwd,shell:false,windowsHide:true,stdio:["ignore","pipe","pipe"]});}
      catch(spawnError){error=spawnError;finish(null);return;}
      const overflow=()=>{if(!error){error=Object.assign(new Error("media process output exceeded maxBuffer"),{code:"ENOBUFS"});child.kill();}};
      child.stdout.on("data",chunk=>{outBytes+=chunk.length;if(outBytes>maxBuffer)return overflow();out.push(chunk);});
      child.stderr.on("data",chunk=>{errBytes+=chunk.length;if(errBytes<=maxBuffer)err.push(chunk);});
      child.on("error",spawnError=>{error??=spawnError;finish(null);});
      child.on("close",code=>finish(error?null:code));
      if(timeout>0)timer=setTimeout(()=>{error??=Object.assign(new Error("media process timed out"),{code:"ETIMEDOUT"});child.kill();},timeout);
    });
  }finally{releaseSlot();}
}

const hashes=new Map();
function identityOf(file){const stat=fs.statSync(file);if(!stat.isFile())throw Object.assign(new Error(`not a file: ${file}`),{code:"EISDIR"});return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;}
const keyOf=file=>path.resolve(file);

/** sha256 hex of a file, streamed; repeated calls for an unchanged file return the remembered digest. */
export async function hashFileCached(file){
  const key=keyOf(file),identity=identityOf(file),known=hashes.get(key);
  if(known?.identity===identity)return known.pending||known.digest;
  const pending=new Promise((resolve,reject)=>{const hash=crypto.createHash("sha256");fs.createReadStream(key,{highWaterMark:1<<20}).on("data",chunk=>hash.update(chunk)).on("error",reject).on("end",()=>resolve(hash.digest("hex")));});
  hashes.set(key,{identity,pending});
  try{const digest=await pending;
    // A file rewritten while it was read is hashed again on its next request.
    if(identityOf(file)===identity)hashes.set(key,{identity,digest});else hashes.delete(key);
    return digest;
  }catch(error){hashes.delete(key);throw error;}
}
/** Remember a digest already computed from a file's bytes (the caller just hashed or wrote them). */
export function rememberFileHash(file,digest){if(/^[a-f0-9]{64}$/.test(String(digest||"")))hashes.set(keyOf(file),{identity:identityOf(file),digest});}
/** Synchronous lookup for callers that cannot await; computes and remembers on a miss. */
export function hashFileCachedSync(file){
  const key=keyOf(file),identity=identityOf(file),known=hashes.get(key);
  if(known?.identity===identity&&known.digest)return known.digest;
  const hash=crypto.createHash("sha256"),fd=fs.openSync(key,"r"),buffer=Buffer.allocUnsafe(1<<20);
  try{for(let n;(n=fs.readSync(fd,buffer,0,buffer.length,null))>0;)hash.update(buffer.subarray(0,n));}finally{fs.closeSync(fd);}
  const digest=hash.digest("hex");hashes.set(key,{identity,digest});return digest;
}
