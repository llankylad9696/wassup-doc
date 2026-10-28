import assert from "node:assert/strict";
import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  enforceSmallAssetBudget,
  installPool,
  isDocumentedDownloadTimeoutEnvelope,
  runCatalogAddWithRetry,
  scanCatalogFiles,
  sumCommittedCatalogAssetBytes,
} from "./build_catalog_index.mjs";

const tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),"w799-catalog-"));
const atomicTemp=file=>`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
const writeManifest=(directory,manifest)=>{
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,"cache-manifest.json"),JSON.stringify(manifest));
};

try{
  const scanRoot=path.join(tempRoot,"scan");
  fs.mkdirSync(path.join(scanRoot,".staging","partial"),{recursive:true});
  fs.writeFileSync(path.join(scanRoot,"stable.txt"),"stable");
  fs.writeFileSync(path.join(scanRoot,".staging","partial","stage.bin"),Buffer.from([1,2,3]));
  const transient=path.join(scanRoot,"vanished.txt");
  fs.writeFileSync(transient,"vanish");
  const atomic=atomicTemp(path.join(scanRoot,"cache-manifest.json"));
  fs.writeFileSync(atomic,"temporary");
  const originalReaddir=fs.readdirSync;
  fs.readdirSync=function(directory,...args){
    const entries=originalReaddir.call(this,directory,...args);
    if(path.resolve(String(directory))===path.resolve(scanRoot)){
      fs.rmSync(transient,{force:true});
      fs.rmSync(atomic,{force:true});
    }
    return entries;
  };
  let scanRows;
  try{scanRows=scanCatalogFiles(scanRoot);}finally{fs.readdirSync=originalReaddir;}
  assert.deepEqual(scanRows.map(row=>path.basename(row.path)).sort(),["stable.txt"],"vanished files, atomic temp files, and staging contents are absent from a scan");

  const unreadable=path.join(scanRoot,"unreadable.txt");
  fs.writeFileSync(unreadable,"fixture");
  const originalRead=fs.readFileSync;
  fs.readFileSync=function(file,...args){
    if(path.resolve(String(file))===path.resolve(unreadable)){
      const error=new Error("fixture read denied");error.code="EACCES";throw error;
    }
    return originalRead.call(this,file,...args);
  };
  try{assert.throws(()=>scanCatalogFiles(scanRoot),error=>error?.code==="EACCES");}
  finally{fs.readFileSync=originalRead;}

  const cacheRoot=path.join(tempRoot,"cache"),diskConfig=path.join(tempRoot,"build","config","disk_budget.json");
  fs.mkdirSync(path.dirname(diskConfig),{recursive:true});
  fs.writeFileSync(diskConfig,JSON.stringify({smallAssetPersistence:{maxFileBytes:1024,maxTotalBytes:138,allowedClasses:{"small-asset":["image","document"]}}}));
  const firstAsset=path.join(cacheRoot,`first@${"a".repeat(64)}`),secondAsset=path.join(cacheRoot,`second@${"b".repeat(64)}`);
  const firstPath=path.join(firstAsset,"assets","first.png"),secondPath=path.join(secondAsset,"assets","second.png");
  fs.mkdirSync(path.dirname(firstPath),{recursive:true});fs.mkdirSync(path.dirname(secondPath),{recursive:true});
  fs.writeFileSync(firstPath,Buffer.alloc(64));fs.writeFileSync(secondPath,Buffer.alloc(48));
  writeManifest(firstAsset,{schemaVersion:2,files:[{path:"assets/first.png",cachePath:path.relative(tempRoot,firstPath),bytes:64,binary:true,sharedAssetPath:null}]});
  writeManifest(secondAsset,{schemaVersion:2,files:[{path:"assets/second.png",cachePath:path.relative(tempRoot,secondPath),bytes:48,binary:true,sharedAssetPath:null}]});
  const shared=path.join(cacheRoot,"shared-assets","fonts","fixture.woff2");
  fs.mkdirSync(path.dirname(shared),{recursive:true});fs.writeFileSync(shared,Buffer.alloc(23));
  const readAssetPaths=new Set([firstPath,secondPath]);let forbiddenAssetReads=0;
  fs.readFileSync=function(file,...args){if(readAssetPaths.has(path.resolve(String(file))))forbiddenAssetReads++;return originalRead.call(this,file,...args);};
  let committedBytes;
  try{committedBytes=sumCommittedCatalogAssetBytes(tempRoot,cacheRoot);}finally{fs.readFileSync=originalRead;}
  assert.equal(committedBytes,135,"committed per-file manifest sizes and shared asset sizes are summed");
  assert.equal(forbiddenAssetReads,0,"budget accounting reads manifests but never reads other item asset bytes");
  assert.deepEqual(enforceSmallAssetBudget(tempRoot,cacheRoot,[{path:"candidate.png",bytes:Buffer.alloc(3)}]),{bytes:3,reserved:0},"budget preflight uses committed manifest sizes");
  fs.writeFileSync(diskConfig,JSON.stringify({smallAssetPersistence:{maxFileBytes:1024,maxTotalBytes:137,allowedClasses:{"small-asset":["image","document"]}}}));
  assert.throws(()=>enforceSmallAssetBudget(tempRoot,cacheRoot,[{path:"candidate.png",bytes:Buffer.alloc(3)}]),/catalog-cache-assets-over-total-limit/);

  const timeoutEnvelope={ok:false,error:"Install failed: could not download the item's files.\n The operation was aborted due to timeout while fetching files. Retry the install."};
  assert.equal(isDocumentedDownloadTimeoutEnvelope(timeoutEnvelope),true);
  let timeoutCalls=0;const delays=[];
  const failedRetry=runCatalogAddWithRetry({executable:"hyperframes",args:["add"],options:{},sleep:ms=>delays.push(ms),run:()=>{timeoutCalls++;return{status:1,stdout:JSON.stringify(timeoutEnvelope),stderr:""};}});
  assert.equal(timeoutCalls,3,"the documented timeout receives the initial attempt and two retries");
  assert.equal(failedRetry.attempts.length,3,"failed retry history is retained");
  assert.deepEqual(delays,[15000,45000],"retry backoff is bounded to the ordered delays");
  assert.equal(failedRetry.result.status,1);
  let otherCalls=0;
  const otherFailure=runCatalogAddWithRetry({executable:"hyperframes",args:["add"],options:{},sleep:()=>assert.fail("non-timeout errors must not sleep"),run:()=>{otherCalls++;return{status:1,stdout:JSON.stringify({ok:false,error:"Install failed: registry rejected the item."}),stderr:""};}});
  assert.equal(otherCalls,1,"a different CLI error fails immediately");
  assert.equal(otherFailure.attempts.length,1);

  const poolRoot=path.join(tempRoot,"pool-cache"),poolCounter=new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const entries=Array.from({length:8},(_,index)=>({row:{name:`fake-${index}`},baseItem:{}}));
  let active=0,maxActive=0;
  class FakeWorker extends EventEmitter{
    constructor(data){
      super();
      queueMicrotask(async()=>{
        try{
          active++;maxActive=Math.max(maxActive,active);
          const directory=path.join(poolRoot,`${data.row.name}@${String(data.row.name.length).padStart(64,"0")}`);
          fs.mkdirSync(directory,{recursive:true});
          const finalFile=path.join(directory,"cache-manifest.json"),tempFile=atomicTemp(finalFile);
          fs.writeFileSync(tempFile,JSON.stringify({name:data.row.name}));
          await new Promise(resolve=>setTimeout(resolve,8));
          scanCatalogFiles(poolRoot);
          fs.renameSync(tempFile,finalFile);
          active--;
          this.emit("message",{ok:true,attempts:[]});
          this.emit("exit",0);
        }catch(error){active=Math.max(0,active-1);this.emit("error",error);}
      });
    }
  }
  const poolAttempts=await installPool(tempRoot,entries,poolRoot,"fixture-home",4,poolCounter,{workerFactory:data=>new FakeWorker(data)});
  assert.equal(maxActive,4,"the install pool keeps four fake installs in flight");
  assert.equal(poolAttempts.length,0);
  assert.equal(scanCatalogFiles(poolRoot).length,entries.length,"atomic temp writes finish as committed files without ENOENT");
  console.log("test_w799_catalog_build_robustness: PASS");
}finally{
  fs.rmSync(tempRoot,{recursive:true,force:true});
}
