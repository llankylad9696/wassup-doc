import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {Worker,isMainThread,parentPort} from "node:worker_threads";
import {pathToFileURL} from "node:url";
import {catalogImplementationHash,qualifyCatalogItem,sha256} from "./lib/catalog_item_qualification.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT=process.cwd();
const INDEX="build/config/hyperframes_catalog_index.json";
const QUALIFICATION_ROOT="build/qualification/catalog_items";
const INTAKE="build/qualification/catalog_items/intake.json";
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const atomicJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);};
// UPSTREAM-DOCS: https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/component-quality-bar.md — qualification evidence is reused only for the same item and implementation identity.

function parseArgs(argv){
  const options={only:[],max:null};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==="--only")options.only.push(...String(argv[++i]||"").split(/[\s,]+/).filter(Boolean));
    else if(argv[i]==="--max"){const value=Number(argv[++i]);if(!Number.isInteger(value)||value<1)throw new Error("--max requires a positive integer");options.max=value;}
    else if(argv[i]==="--help"||argv[i]==="-h")options.help=true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return options;
}

function isEnvironmentRetryFailure(failure){
  const cause=String(failure?.cause||"");
  const failureClass=String(failure?.class||"");
  return ["chrome-start/timeout","gpu-device","check-process"].includes(cause)
    || /^(?:chrome-start-timeout|gpu-device-unavailable|hyperframes-check-(?:process-failed|output-invalid|timeout))$/.test(failureClass)
    || /catalog-cache-file-(?:missing|hash-mismatch)|catalog-registry-item-missing/.test(failureClass);
}

export function catalogQualificationRecordIsReusable(record,item,implementationHash){
  if(!record||!item||record.itemHash!==item.itemHash||record.implementationHash!==implementationHash)return false;
  if(record.status==="PASS")return true;
  if(record.status!=="FAIL"||!Array.isArray(record.failures)||!record.failures.length)return false;
  return record.failures.every(failure=>failure?.origin==="item"&&!isEnvironmentRetryFailure(failure));
}

function currentRecord(root,item,implementationHash){
  const file=path.join(root,QUALIFICATION_ROOT,`${item.id}.json`);
  try{const record=readJson(file);return catalogQualificationRecordIsReusable(record,item,implementationHash)?record:null;}catch{return null;}
}

function validateCachedItem(root,item){
  if(!/^[a-f0-9]{64}$/i.test(String(item.itemHash||""))||!Array.isArray(item.fileHashes)||!item.fileHashes.length)return{valid:false,reason:"catalog-cache-identity-missing"};
  for(const row of item.fileHashes){
    const relative=String(row.cachePath||"").replaceAll("\\","/");
    if(!relative||path.isAbsolute(relative)||relative.split("/").includes(".."))return{valid:false,reason:"catalog-cache-path-invalid"};
    const file=path.resolve(root,relative);
    if(!file.startsWith(`${path.resolve(root)}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return{valid:false,reason:"catalog-cache-file-missing"};
    if(sha256(fs.readFileSync(file))!==row.sha256)return{valid:false,reason:"catalog-cache-file-hash-mismatch"};
  }
  return{valid:true,files:item.fileHashes.map(row=>({path:row.cachePath}))};
}

function updateIntake(root,completed){
  const file=path.join(root,INTAKE);let intake;
  try{intake=readJson(file);}catch{intake={schemaVersion:1,status:"clear",items:[]};}
  const byName=new Map((Array.isArray(intake.items)?intake.items:[]).filter(row=>row?.name).map(row=>[String(row.name).toLowerCase(),row]));
  for(const record of completed){
    const name=String(record.id||record.name||"");if(!name)continue;
    const previous=byName.get(name.toLowerCase())||{};
    byName.set(name.toLowerCase(),{...previous,name,type:record.type||previous.type,status:"qualified",qualificationStatus:record.status,itemHash:record.itemHash,implementationHash:record.implementationHash,qualifiedAt:record.renderedAt});
  }
  const items=[...byName.values()].sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  atomicJson(file,{schemaVersion:1,status:items.some(row=>row.status==="pending")?"pending":"clear",updatedAt:new Date().toISOString(),items});
}

async function runPool(rows,size,worker,onComplete){
  let next=0;const results=new Array(rows.length);
  const workers=Array.from({length:Math.min(size,rows.length)},async()=>{
    while(true){const index=next++;if(index>=rows.length)return;results[index]=await worker(rows[index]);await onComplete?.(results[index],index);}
  });
  await Promise.all(workers);return results;
}

async function qualifyIndexedItem({root,item,implementationHash,now=()=>new Date()}={}){
  const cached=validateCachedItem(root,item),registryItemPath=item.registryItemPath?path.resolve(root,item.registryItemPath):null;
  let registryItem=null;try{registryItem=registryItemPath&&fs.existsSync(registryItemPath)?readJson(registryItemPath):null;}catch{}
  let result;
  if(!cached.valid||!registryItem){
    const reason=!cached.valid?cached.reason:"catalog-registry-item-missing";
    result={status:"FAIL",checks:{cache:{pass:false,reason}},reasons:[reason],itemHash:item.itemHash,implementationHash,renderedAt:now().toISOString(),contactSheet:null};
  }else{
    result=await qualifyCatalogItem({root,item,registryItem,installedFiles:cached.files,implementationHash});
  }
  const failures=Array.isArray(result.failures)?result.failures:(result.status==="PASS"?[]:[{class:result.reasons?.[0]||"catalog-qualification-failed",reason:result.reasons?.[0]||"qualification failed",stderrTail:"",origin:"item"}]);
  return{schemaVersion:1,name:item.id,type:item.type,status:["PASS","UNREVIEWED"].includes(result.status)?result.status:"FAIL",failureClass:failures[0]?.class||null,stderrTail:failures[0]?.stderrTail||"",failures,checks:result.checks||{},reasons:[...new Set(result.reasons||failures.map(row=>row.reason))],itemHash:item.itemHash,implementationHash,renderedAt:result.renderedAt||now().toISOString(),contactSheet:result.contactSheet||null,...(result.contactSheetBytes?{contactSheetBytes:result.contactSheetBytes}:{}),...(result.contactSheetSha256?{contactSheetSha256:result.contactSheetSha256}:{})};
}

function runQualificationWorkerPool(root,rows,size,implementationHash,onComplete){
  if(!rows.length)return Promise.resolve([]);
  return new Promise((resolve,reject)=>{
    const results=[],queue=rows.slice(),workers=new Set();let completed=0,settled=false;
    const fail=error=>{if(settled)return;settled=true;for(const worker of workers)worker.terminate().catch(()=>{});reject(error);};
    const stop=worker=>{worker.postMessage({type:"stop"});};
    const launch=()=>{
      if(settled)return;
      const worker=new Worker(new URL(import.meta.url),{workerData:{mode:"qualification-worker"}});workers.add(worker);
      let current=null,stopping=false;
      const sendNext=()=>{
        if(settled)return;
        current=queue.shift()||null;
        if(current)worker.postMessage({type:"qualify",root,item:current,implementationHash});
        else{stopping=true;stop(worker);}
      };
      worker.on("message",message=>{
        if(message?.type!=="complete"||!current){fail(new Error(`catalog qualification worker returned an invalid message${message?.error?`: ${message.error}`:""}`));return;}
        const item=current,record={...message.record,id:item.id};
        atomicJson(path.join(root,QUALIFICATION_ROOT,`${item.id}.json`),record);results.push(record);completed++;
        try{onComplete?.(record,completed-1);}catch(error){fail(error);return;}
        if(completed===rows.length){settled=true;for(const active of workers)active.terminate().catch(()=>{});resolve(results);return;}
        sendNext();
      });
      worker.once("error",error=>fail(new Error(`catalog qualification worker failed${current?` on ${current.id}`:""}: ${error.message}`)));
      worker.once("exit",code=>{workers.delete(worker);if(!settled&&code!==0&&!stopping)fail(new Error(`catalog qualification worker exited ${code}${current?` on ${current.id}`:""}`));});
      sendNext();
    };
    for(let index=0;index<Math.min(size,rows.length);index++)launch();
  });
}

export async function qualifyCatalogItems({root=ROOT,only=[],max=null,qualify=qualifyCatalogItem,now=()=>new Date(),implementationHashOverride=null}={}){
  const indexFile=path.join(root,INDEX);if(!fs.existsSync(indexFile))throw new Error(`catalog qualification index missing: ${INDEX}`);
  const index=readJson(indexFile);if(index?.kind!=="hyperframes-catalog-index"||!Array.isArray(index.items)||index.counts?.registryItems<1)throw new Error("catalog qualification index is malformed");
  const registryItems=index.items.filter(item=>item.type!=="example-port");
  const selectedNames=new Set(only.map(value=>String(value).toLowerCase()));
  let items=selectedNames.size?registryItems.filter(item=>selectedNames.has(String(item.id).toLowerCase())):registryItems;
  if(selectedNames.size&&items.length!==selectedNames.size){const missing=[...selectedNames].filter(name=>!items.some(item=>item.id.toLowerCase()===name));throw new Error(`unknown catalog items: ${missing.join(", ")}`);}
  let intake={};try{intake=readJson(path.join(root,INTAKE));}catch{}
  const selectedIds=new Set(items.map(item=>item.id.toLowerCase()));
  const unresolved=(Array.isArray(intake.items)?intake.items:[]).filter(row=>row.status==="pending"&&(!selectedNames.size||selectedIds.has(String(row.name).toLowerCase()))&&!index.items.some(item=>item.id.toLowerCase()===String(row.name).toLowerCase()));
  if(unresolved.length)throw new Error(`pending catalog intake items are absent from the current index: ${unresolved.map(row=>row.name).join(", ")}; rebuild the index first`);
  const implementationHash=implementationHashOverride||catalogImplementationHash(root),skipped=[],pending=[];
  for(const item of items){const prior=currentRecord(root,item,implementationHash);if(prior)skipped.push(prior);else pending.push(item);}
  const pendingBatch=Number.isInteger(max)?pending.slice(0,max):pending;
  const cores=os.cpus().length||2,poolSize=Math.max(1,Math.min(4,cores-2));
  let completedCount=0;
  const onComplete=result=>{completedCount++;process.stdout.write(`CATALOG_QUALIFY item=${result.name} status=${result.status} completed=${completedCount}/${pendingBatch.length}\n`);};
  const completed=qualify===qualifyCatalogItem
    ?await runQualificationWorkerPool(root,pendingBatch,poolSize,implementationHash,onComplete)
    :await runPool(pendingBatch,poolSize,async item=>{
      const cached=validateCachedItem(root,item),registryItemPath=item.registryItemPath?path.resolve(root,item.registryItemPath):null;
      let registryItem=null;try{registryItem=registryItemPath&&fs.existsSync(registryItemPath)?readJson(registryItemPath):null;}catch{}
      let result;
      if(!cached.valid||!registryItem){const reason=!cached.valid?cached.reason:"catalog-registry-item-missing";result={status:"FAIL",checks:{cache:{pass:false,reason}},reasons:[reason],itemHash:item.itemHash,implementationHash,renderedAt:now().toISOString(),contactSheet:null};}
      else result=await qualify({root,item,registryItem,installedFiles:cached.files,implementationHash});
      const failures=Array.isArray(result.failures)?result.failures:(result.status==="PASS"?[]:[{class:result.reasons?.[0]||"catalog-qualification-failed",reason:result.reasons?.[0]||"qualification failed",stderrTail:"",origin:"item"}]);
      const record={schemaVersion:1,name:item.id,type:item.type,status:["PASS","UNREVIEWED"].includes(result.status)?result.status:"FAIL",failureClass:failures[0]?.class||null,stderrTail:failures[0]?.stderrTail||"",failures,checks:result.checks||{},reasons:[...new Set(result.reasons||failures.map(row=>row.reason))],itemHash:item.itemHash,implementationHash,renderedAt:result.renderedAt||now().toISOString(),contactSheet:result.contactSheet||null,...(result.contactSheetBytes?{contactSheetBytes:result.contactSheetBytes}:{}),...(result.contactSheetSha256?{contactSheetSha256:result.contactSheetSha256}:{})};
      atomicJson(path.join(root,QUALIFICATION_ROOT,`${item.id}.json`),record);return{...record,id:item.id};
    },async result=>onComplete(result));
  const allRecords=[...skipped,...completed];
  updateIntake(root,completed);
  const pass=completed.filter(row=>row.status==="PASS").length,fail=allRecords.filter(row=>row.status==="FAIL").length,unreviewed=allRecords.filter(row=>row.status==="UNREVIEWED").length;
  const summary={pass,fail,unreviewed,skipped:skipped.length,pool:poolSize,total:items.length,pending:pending.length,batchLimit:Number.isInteger(max)?max:null,implementationHash,records:allRecords};
  process.stdout.write(`CATALOG_QUALIFY pass=${pass} fail=${fail} unreviewed=${unreviewed} skipped=${skipped.length}\n`);
  return summary;
}

if(!isMainThread&&parentPort){
  parentPort.on("message",async message=>{
    if(message?.type==="stop"){parentPort.close();return;}
    if(message?.type!=="qualify")return;
    try{const record=await qualifyIndexedItem(message);parentPort.postMessage({type:"complete",record});}
    catch(error){const diagnostic=String(error?.stderrTail||"").slice(-4000);parentPort.postMessage({type:"complete",record:{schemaVersion:1,name:message.item?.id||"unknown",type:message.item?.type||null,status:"FAIL",failureClass:"qualification-worker-execution-failed",stderrTail:diagnostic,failures:[{class:"qualification-worker-execution-failed",reason:String(error?.message||error).slice(0,500),stderrTail:diagnostic,origin:"environment"}],checks:{execution:{pass:false,reason:String(error?.message||error).slice(0,500),stderrTail:diagnostic}},reasons:["qualification-worker-execution-failed"],itemHash:message.item?.itemHash||null,implementationHash:message.implementationHash,renderedAt:new Date().toISOString(),contactSheet:null}});}
  });
}

/** Interrupted runs leave per-item render roots (2.7 GB found 2026-10-26); remove those older than maxAgeMs, links unlinked first. */
export function sweepStaleRenderRoots(root=ROOT,{nowMs=Date.now(),maxAgeMs=6*3600_000,remove=removeTempDirSafe}={}){
  const base=path.join(root,"build/runtime/catalog-fixtures/render-roots");
  if(!fs.existsSync(base)||fs.lstatSync(base).isSymbolicLink())return{removed:0};
  let removed=0;
  for(const entry of fs.readdirSync(base,{withFileTypes:true})){
    const dir=path.join(base,entry.name),stat=fs.lstatSync(dir);
    if(nowMs-stat.mtimeMs<maxAgeMs)continue;
    if(stat.isSymbolicLink())fs.unlinkSync(dir);else if(stat.isDirectory())remove(dir,{allowedRoot:base,maxRetries:5,retryDelay:200});else continue;
    removed++;
  }
  return{removed};
}

async function main(){
  const options=parseArgs(process.argv.slice(2));
  if(options.help){process.stdout.write("Usage: node build/tools/qualify_catalog_items.mjs [--only <name[,name...]>] [--max <n>]\n");return;}
  const swept=sweepStaleRenderRoots();if(swept.removed)process.stdout.write(`CATALOG_QUALIFY swept_stale_render_roots=${swept.removed}\n`);
  await qualifyCatalogItems({only:options.only,max:options.max});
}

if(isMainThread&&process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  main().catch(error=>{process.stderr.write(`${error.message}\n`);process.exitCode=1;});
}
