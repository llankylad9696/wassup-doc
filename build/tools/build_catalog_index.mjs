import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import os from "node:os";
import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {pathToFileURL} from "node:url";
import {buildHyperFramesCatalogIndex, installHyperFramesCatalogItem} from "./lib/hyperframes_catalog.mjs";
import {deriveCatalogItemFields, sha256} from "./lib/catalog_item_qualification.mjs";
import {HYPERFRAMES_VERSION} from "./lib/hyperframes_version.mjs";

const ROOT=process.cwd();
const INDEX_REL="build/config/hyperframes_catalog_index.json";
const CACHE_REL="build/runtime/catalog-cache";
const PIN=HYPERFRAMES_VERSION;
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const atomicJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);};
const normalize=value=>String(value||"").replaceAll("\\","/");
const inside=(parent,child)=>{const rel=path.relative(path.resolve(parent),path.resolve(child));return rel!==""&&rel!==".."&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel);};

function packageInfo(root=ROOT){
  const project=readJson(path.join(root,"package.json"));
  const override=process.env.W760_HYPERFRAMES_PACKAGE_ROOT;
  const packageRoot=override?path.resolve(override):path.join(root,"node_modules","hyperframes");
  if(override&&!inside(root,packageRoot))throw new Error("catalog-index: package override must remain inside the current project root");
  const installed=readJson(path.join(packageRoot,"package.json"));
  const packagePin=String(project.devDependencies?.hyperframes||project.dependencies?.hyperframes||"").replace(/^[~^]/,"");
  if(packagePin!==PIN||installed.version!==PIN)throw new Error(`catalog-index: expected HyperFrames ${PIN}; package=${packagePin||"missing"}, installed=${installed.version||"missing"}`);
  const bin=path.resolve(packageRoot,typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  if(!fs.existsSync(bin))throw new Error("catalog-index: pinned HyperFrames CLI is missing");
  return{installed,bin,packageRoot};
}

export function parseCatalogOutput(stdout){
  let parsed;try{parsed=JSON.parse(String(stdout||""));}catch(error){throw new Error(`catalog-index: pinned CLI returned invalid JSON (${error.message})`);}
  const rows=Array.isArray(parsed)?parsed:Array.isArray(parsed?.items)?parsed.items:null;
  if(!rows||rows.some(row=>!row?.name||!(["block","component"].includes(String(row.type).toLowerCase()))))throw new Error("catalog-index: CLI JSON must be a complete block/component list");
  const seen=new Set();for(const row of rows){const key=String(row.name).toLowerCase();if(seen.has(key))throw new Error(`catalog-index: duplicate CLI item ${row.name}`);seen.add(key);}
  return rows.map(row=>({...row,type:String(row.type).toLowerCase(),name:String(row.name),tags:Array.isArray(row.tags)?row.tags.map(String):[]}));
}

function readLiveCatalog(root=ROOT,{run=spawnSync}={}){
  const {bin}=packageInfo(root);
  const result=run(process.execPath,[bin,"catalog","--json"],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:32*1024*1024,shell:false,env:{...process.env,USERPROFILE:path.join(root,CACHE_REL,".cli-home"),APPDATA:path.join(root,CACHE_REL,".cli-home","AppData"),LOCALAPPDATA:path.join(root,CACHE_REL,".cli-home","AppData","Local"),npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  if(result.error||result.status!==0)throw new Error(`catalog-index: CLI failed (${String(result.stderr||result.error?.message||`exit ${result.status}`).slice(0,1200)})`);
  return parseCatalogOutput(result.stdout);
}

function makeBaseIndex(root,rows,{now}={}){
  const inventory=readJson(path.join(root,"build/fixtures/orders/W63/catalog_inventory.json"));
  const adopted=readJson(path.join(root,"build/config/hyperframes_catalog_adopted.json"));
  return buildHyperFramesCatalogIndex({registryItems:rows,inventoryRecords:inventory.records||[],adopted,pinnedVersion:PIN,now});
}

function cliRowIdentity(row){return sha256(JSON.stringify({name:row.name,type:row.type,title:row.title||row.name,description:row.description||"",tags:row.tags||[],dimensions:row.dimensions||null,duration:row.duration||null}));}

function fileIsBinary(file,bytes){
  const ext=path.extname(file).toLowerCase();
  if([".png",".jpg",".jpeg",".webp",".gif",".mp4",".mov",".webm",".mp3",".wav",".ogg",".m4a",".aac",".flac",".woff",".woff2",".ttf",".otf",".glb",".gltf",".pdf",".zip"].includes(ext))return true;
  return bytes.includes(0);
}

function enforceSmallAssetBudget(root,cacheRoot,files){
  const budget=readJson(path.join(root,"build/config/disk_budget.json"))?.smallAssetPersistence;
  const maxFile=Number(budget?.maxFileBytes),maxTotal=Number(budget?.maxTotalBytes),allowed=budget?.allowedClasses?.["small-asset"];
  if(!Number.isSafeInteger(maxFile)||!Number.isSafeInteger(maxTotal)||!Array.isArray(allowed))throw new Error("catalog-index: disk_budget.json has no valid small-asset limits");
  let bytesTotal=0;
  for(const file of files){
    const bytes=file.bytes;
    if(!fileIsBinary(file.path,bytes))continue;
    const ext=path.extname(file.path).toLowerCase();
    const className=/\.(png|jpe?g|webp|gif|svg)$/i.test(ext)?"image":/\.(mp4|mov|webm)$/i.test(ext)?"video":/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(ext)?"audio":/\.(glb|gltf)$/i.test(ext)?"model3d":"document";
    if(!allowed.includes(className))throw new Error(`catalog-cache-asset-class-not-allowed: ${normalize(file.path)} (${className})`);
    if(bytes.length>maxFile)throw new Error(`catalog-cache-asset-over-file-limit: ${normalize(file.path)} (${bytes.length} > ${maxFile})`);
    bytesTotal+=bytes.length;
  }
  const priorBytes=fs.existsSync(cacheRoot)?fs.readdirSync(cacheRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&/@[a-f0-9]{64}$/i.test(entry.name)).flatMap(entry=>walkFiles(path.join(cacheRoot,entry.name))).filter(file=>fileIsBinary(file.path,file.bytes)).reduce((sum,file)=>sum+file.bytes.length,0):0;
  if(priorBytes+bytesTotal>maxTotal)throw new Error(`catalog-cache-assets-over-total-limit: ${priorBytes+bytesTotal} > ${maxTotal}`);
}

function walkFiles(directory){
  if(!fs.existsSync(directory))return[];
  const out=[];for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isSymbolicLink())continue;if(entry.isDirectory())out.push(...walkFiles(file));else if(entry.isFile())out.push({path:file,bytes:fs.readFileSync(file)});}return out;
}

function findCachedItem(cacheRoot,name,sourceIdentityHash=null){
  if(!fs.existsSync(cacheRoot))return null;
  const prefix=`${name}@`;
  for(const dirName of fs.readdirSync(cacheRoot).sort().reverse()){
    if(!dirName.startsWith(prefix))continue;
    const dir=path.join(cacheRoot,dirName),manifestFile=path.join(dir,"cache-manifest.json");
    try{
      const manifest=readJson(manifestFile);
      const valid=manifest.files?.every(row=>{const file=path.resolve(ROOT,row.cachePath);return inside(dir,file)&&fs.existsSync(file)&&sha256(fs.readFileSync(file))===row.sha256;});
      if(valid&&(!sourceIdentityHash||manifest.sourceIdentityHash===sourceIdentityHash))return{dir,manifest,registryItem:readJson(path.join(dir,"registry-item.json"))};
    }catch{}
  }
  return null;
}

function parseCliJson(stdout){
  const lines=String(stdout||"").split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  for(let i=lines.length-1;i>=0;i--){if(!lines[i].startsWith("{"))continue;try{return JSON.parse(lines[i]);}catch{}}
  throw new Error("catalog-install-failed: pinned CLI emitted no JSON response");
}

function findItemManifest(cacheHome,item){
  const cache=path.join(cacheHome,".hyperframes","cache");
  const type=item.type==="block"?"blocks":"components";
  if(!fs.existsSync(cache))throw new Error(`catalog-install-failed: registry item metadata cache missing for ${item.id}`);
  for(const name of fs.readdirSync(cache)){
    if(!name.endsWith(`__${type}__${item.id}.json`))continue;
    try{const envelope=readJson(path.join(cache,name));if(envelope?.data?.name===item.id&&envelope?.data?.type===`hyperframes:${item.type}`)return envelope.data;}catch{}
  }
  throw new Error(`catalog-install-failed: registry-item.json was not returned for ${item.id}`);
}

function itemTargets(item,registryItem){
  const targets=(registryItem.files||[]).map(file=>normalize(file.target)).filter(Boolean);
  if(!targets.length)throw new Error(`catalog-install-failed: registry item ${item.id} has no files`);
  for(const target of targets)if(path.isAbsolute(target)||target.split("/").includes(".."))throw new Error(`catalog-install-failed: unsafe registry target ${target}`);
  return[...targets,"registry-item.json"].sort();
}

function createInstaller(root,sourceRoot,item,cacheHome){
  return(executable,args,options)=>{
    const result=spawnSync(executable,args,{...options,env:{...options?.env,USERPROFILE:cacheHome,APPDATA:path.join(cacheHome,"AppData"),LOCALAPPDATA:path.join(cacheHome,"AppData","Local")}});
    if(result.error||result.status!==0)return{...result,stderr:result.stderr||result.error?.message||result.stdout||`exit ${result.status}`};
    const payload=parseCliJson(result.stdout);
    const registryItem=findItemManifest(cacheHome,item);
    fs.writeFileSync(path.join(sourceRoot,"registry-item.json"),`${JSON.stringify(registryItem,null,2)}\n`);
    const targets=itemTargets(item,registryItem),hashes={};
    for(const relative of targets){
      const file=path.resolve(sourceRoot,relative);
      if(!inside(sourceRoot,file)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`catalog-install-failed: CLI did not materialize registry file ${relative}`);
      hashes[relative]=sha256(fs.readFileSync(file));
    }
    const manifestPath=path.join(sourceRoot,"build/config/hyperframes_registry_hashes.json");
    fs.mkdirSync(path.dirname(manifestPath),{recursive:true});
    fs.writeFileSync(manifestPath,`${JSON.stringify({schemaVersion:1,pinnedHyperFramesVersion:PIN,items:{[item.id]:{itemVersion:item.version,hyperframesVersion:PIN,files:hashes}}},null,2)}\n`);
    payload.filesWritten=targets;
    return{...result,stdout:JSON.stringify(payload)};
  };
}

function preinstallRegistryItem(root,sourceRoot,item,cacheHome){
  const {bin}=packageInfo(root);
  const result=spawnSync(process.execPath,[bin,"add",item.id,"--dir",sourceRoot,"--no-clipboard","--json"],{cwd:sourceRoot,encoding:"utf8",timeout:180000,maxBuffer:8*1024*1024,shell:false,windowsHide:true,env:{...process.env,USERPROFILE:cacheHome,APPDATA:path.join(cacheHome,"AppData"),LOCALAPPDATA:path.join(cacheHome,"AppData","Local"),npm_config_ignore_scripts:"true",npm_config_offline:"true"}});
  if(result.error||result.status!==0)throw new Error(`catalog-prefetch-failed: ${String(result.stderr||result.error?.message||result.stdout||`exit ${result.status}`).slice(0,1200)}`);
  parseCliJson(result.stdout);
  const registryItem=findItemManifest(cacheHome,item);
  fs.writeFileSync(path.join(sourceRoot,"registry-item.json"),`${JSON.stringify(registryItem,null,2)}\n`);
  const targets=itemTargets(item,registryItem),hashes={};
  for(const relative of targets){
    const file=path.resolve(sourceRoot,relative);
    if(!inside(sourceRoot,file)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`catalog-prefetch-failed: CLI did not materialize ${relative}`);
    hashes[relative]=sha256(fs.readFileSync(file));
  }
  const pinFile=path.join(sourceRoot,"build/config/hyperframes_registry_hashes.json");
  fs.mkdirSync(path.dirname(pinFile),{recursive:true});
  fs.writeFileSync(pinFile,`${JSON.stringify({schemaVersion:1,pinnedHyperFramesVersion:PIN,items:{[item.id]:{itemVersion:item.version,hyperframesVersion:PIN,files:hashes}}},null,2)}\n`);
  return registryItem;
}

function copyItemToContentCache(root,cacheRoot,row,baseItem,stageRoot,installed,registryItem){
  const installedFiles=installed.files.map(file=>({path:normalize(file.path),bytes:fs.readFileSync(path.join(stageRoot,file.path))}));
  enforceSmallAssetBudget(root,cacheRoot,installedFiles);
  const itemManifest=installedFiles.find(file=>file.path==="registry-item.json");
  if(!itemManifest)throw new Error(`catalog-index: installer did not retain registry-item.json for ${row.name}`);
  const fileIdentity=installedFiles.filter(file=>file.path!=="registry-item.json").map(file=>({path:file.path,sha256:sha256(file.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
  const itemHash=sha256(JSON.stringify({schemaVersion:1,name:row.name,type:row.type,registryItemSha256:sha256(itemManifest.bytes),files:fileIdentity}));
  const finalDir=path.join(cacheRoot,`${row.name}@${itemHash}`);
  if(fs.existsSync(finalDir)){
    const existing=findCachedItem(cacheRoot,row.name,cliRowIdentity(row));
    if(existing?.manifest.itemHash===itemHash)return existing;
    throw new Error(`catalog-index: content-addressed cache target exists but is invalid for ${row.name}`);
  }
  fs.mkdirSync(finalDir,{recursive:true});
  const fileRows=[];
  for(const file of installedFiles){
    const target=path.join(finalDir,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,file.bytes);
    fileRows.push({path:file.path,cachePath:path.relative(root,target).replaceAll("\\","/"),sha256:sha256(file.bytes),bytes:file.bytes.length});
  }
  const sourceIdentityHash=cliRowIdentity(row);
  const manifest={schemaVersion:1,name:row.name,type:row.type,itemHash,sourceIdentityHash,registryItemSha256:sha256(itemManifest.bytes),files:fileRows.sort((a,b)=>a.path.localeCompare(b.path)),createdAt:new Date().toISOString()};
  atomicJson(path.join(finalDir,"cache-manifest.json"),manifest);
  return{dir:finalDir,manifest,registryItem};
}

function enrichBaseItem(baseItem,row,cached){
  const files=cached.manifest.files.map(file=>({path:file.path,cachePath:file.cachePath,sha256:file.sha256,bytes:Buffer.from(fs.readFileSync(path.join(ROOT,file.cachePath)))}));
  const metadata=files.find(file=>file.path==="registry-item.json");
  const registryItem=JSON.parse(metadata.bytes.toString("utf8"));
  const derived=deriveCatalogItemFields({row,registryItem,files:files.map(file=>({...file,text:file.bytes.toString("utf8")}))});
  const fileHashes=cached.manifest.files.map(file=>({path:file.path,cachePath:file.cachePath,sha256:file.sha256,bytes:file.bytes}));
  return{...baseItem,...derived,kind:derived.kind,itemHash:cached.manifest.itemHash,registryIdentityHash:cliRowIdentity(row),registryItemPath:path.relative(ROOT,path.join(cached.dir,"registry-item.json")).replaceAll("\\","/"),fileHashes,tier:baseItem.tier};
}

function buildFromCaches(root,rows,{generatedAt,baseIndex}={}){
  const cacheRoot=path.join(root,CACHE_REL),items=[];
  for(const row of rows){
    const cached=findCachedItem(cacheRoot,row.name,cliRowIdentity(row));
    if(!cached)throw new Error(`catalog-index: missing content-addressed cache for ${row.name}; run without --check first`);
    if(cached.manifest.sourceIdentityHash!==cliRowIdentity(row))throw new Error(`catalog-index: CLI metadata changed for ${row.name}; rebuild the cache`);
    const baseItem=baseIndex.items.find(item=>item.id===row.name);
    if(!baseItem)throw new Error(`catalog-index: builder omitted CLI item ${row.name}`);
    items.push(enrichBaseItem(baseItem,row,cached));
  }
  const byId=new Map(items.map(item=>[item.id.toLowerCase(),item]));
  for(const item of baseIndex.items)if(!byId.has(String(item.id).toLowerCase()))items.push(item);
  return{...baseIndex,generatedAt:generatedAt||baseIndex.generatedAt,counts:{...baseIndex.counts,registryItems:rows.length,total:items.length},items:items.sort((a,b)=>a.id.localeCompare(b.id))};
}

function checkCurrent(root,rows){
  const file=path.join(root,INDEX_REL);if(!fs.existsSync(file))throw new Error(`catalog-index: committed index missing: ${INDEX_REL}`);
  const current=readJson(file);const base=makeBaseIndex(root,rows,{now:new Date(current.generatedAt)});
  if(current.counts?.registryItems!==rows.length||current.counts?.total!==current.items?.length||current.items?.filter(item=>item.type!=="example-port").length!==rows.length)throw new Error(`catalog-index: index count does not match the pinned CLI (${rows.length})`);
  const rebuilt=buildFromCaches(root,rows,{generatedAt:current.generatedAt,baseIndex:base});
  if(JSON.stringify(rebuilt)!==JSON.stringify(current))throw new Error("catalog-index: committed index differs from the current pinned CLI or content-addressed cache (run build_catalog_index.mjs)");
  return{status:"current",count:rows.length,indexHash:sha256(fs.readFileSync(file))};
}

async function installOne(root,row,baseItem,cacheRoot,cacheHome){
  const reusable=findCachedItem(cacheRoot,row.name,cliRowIdentity(row));
  if(reusable?.manifest.sourceIdentityHash===cliRowIdentity(row))return reusable;
  const stagingRoot=path.join(cacheRoot,".staging",`${row.name}-${process.pid}-${crypto.randomUUID()}`);
  fs.mkdirSync(stagingRoot,{recursive:true});
  const packageInfoLocal=packageInfo(root);
  const stagePackage=path.join(stagingRoot,"package.json");
  fs.writeFileSync(stagePackage,JSON.stringify({private:true,devDependencies:{hyperframes:PIN}},null,2));
  const modules=path.join(stagingRoot,"node_modules");fs.mkdirSync(modules,{recursive:true});
  const link=path.join(modules,"hyperframes");fs.symlinkSync(packageInfoLocal.packageRoot,link,"junction");
  const pinFile=path.join(stagingRoot,"build/config/hyperframes_registry_hashes.json");fs.mkdirSync(path.dirname(pinFile),{recursive:true});fs.writeFileSync(pinFile,JSON.stringify({schemaVersion:1,pinnedHyperFramesVersion:PIN,items:{}},null,2));
  const item={...baseItem,id:row.name,type:row.type,version:baseItem.version,compatibility:{...baseItem.compatibility,pinnedHyperFrames:PIN}};
  try{
    const registryItem=preinstallRegistryItem(root,stagingRoot,item,cacheHome);
    const installed=await installHyperFramesCatalogItem({root:stagingRoot,item,timeoutMs:180000,run:createInstaller(root,stagingRoot,item,cacheHome)});
    if(installed.status!=="installed")throw new Error(`catalog-index: item installer did not confirm ${row.name}`);
    return copyItemToContentCache(root,cacheRoot,row,baseItem,stagingRoot,installed,registryItem);
  }finally{
    try{fs.unlinkSync(link);}catch{}
    const stagingBase=path.join(cacheRoot,".staging");
    const relative=path.relative(stagingBase,stagingRoot);
    if(relative&&relative!==".."&&!relative.startsWith(`..${path.sep}`)){
      try{fs.rmSync(stagingRoot,{recursive:true,force:true});}catch{}
    }
  }
}

export async function buildCatalogIndex({root=ROOT,check=false,run=spawnSync}={}){
  const rows=readLiveCatalog(root,{run});
  const expectedCount=rows.length;
  if(!expectedCount)throw new Error("catalog-index: pinned CLI returned no registry items");
  if(check)return checkCurrent(root,rows);
  const cacheRoot=path.join(root,CACHE_REL),cacheHome=path.join(cacheRoot,".cli-home");fs.mkdirSync(cacheHome,{recursive:true});
  const base=makeBaseIndex(root,rows,{now:new Date()});
  if(base.counts.registryItems!==expectedCount)throw new Error(`catalog-index: index item count ${base.counts.registryItems} != CLI count ${expectedCount}`);
  const baseById=new Map(base.items.map(item=>[item.id,item]));
  const installRows=rows.map(row=>({row,baseItem:baseById.get(row.name)}));
  if(installRows.some(entry=>!entry.baseItem))throw new Error("catalog-index: generated metadata is missing a CLI item");
  const poolSize=Math.max(1,Math.min(4,(os.cpus().length||2)-2));
  await installPool(root,installRows,cacheRoot,cacheHome,poolSize);
  const index=buildFromCaches(root,rows,{baseIndex:base});
  if(index.counts.registryItems!==expectedCount||index.items.filter(item=>item.type!=="example-port").length!==expectedCount)throw new Error(`catalog-index: emitted ${index.items.length} items for ${expectedCount} CLI entries`);
  atomicJson(path.join(root,INDEX_REL),index);
  return{status:"built",count:expectedCount,indexHash:sha256(fs.readFileSync(path.join(root,INDEX_REL)))};
}

function installPool(root,entries,cacheRoot,cacheHome,poolSize){
  return new Promise((resolve,reject)=>{
    let next=0,active=0,completed=0,firstError=null;
    const launch=()=>{
      while(active<poolSize&&next<entries.length){
        const {row,baseItem}=entries[next++];active++;
        const worker=new Worker(new URL(import.meta.url),{workerData:{root,row,baseItem,cacheRoot,cacheHome}});
        let settled=false;
        worker.once("message",message=>{
          settled=true;active--;completed++;
          if(!message?.ok&&!firstError)firstError=`${row.name}: ${message?.error||"catalog installer worker failed"}`;
          if(completed%10===0||completed===entries.length)process.stdout.write(`CATALOG_INDEX installed=${completed}/${entries.length}\n`);
          if(completed===entries.length){if(firstError)reject(new Error(`catalog-index: ${firstError}`));else resolve();return;}
          launch();
        });
        worker.once("error",error=>{
          if(settled)return;settled=true;active--;completed++;if(!firstError)firstError=`${row.name}: ${error.message}`;
          if(completed===entries.length)reject(new Error(`catalog-index: ${firstError}`));else launch();
        });
        worker.once("exit",code=>{
          if(settled)return;settled=true;active--;completed++;if(code!==0&&!firstError)firstError=`${row.name}: installer worker exited ${code}`;
          if(completed===entries.length){if(firstError)reject(new Error(`catalog-index: ${firstError}`));else resolve();}else launch();
        });
      }
    };
    launch();
  });
}

if(!isMainThread){
  installOne(workerData.root,workerData.row,workerData.baseItem,workerData.cacheRoot,workerData.cacheHome)
    .then(()=>parentPort.postMessage({ok:true}))
    .catch(error=>parentPort.postMessage({ok:false,error:String(error?.message||error)}));
}

async function main(){
  const args=process.argv.slice(2);const check=args.includes("--check");if(args.some(arg=>arg!=="--check"&&arg!=="--help"&&arg!=="-h"))throw new Error(`unknown argument: ${args.find(arg=>arg!=="--check")}`);
  if(args.includes("--help")||args.includes("-h")){process.stdout.write("Usage: node build/tools/build_catalog_index.mjs [--check]\n");return;}
  const result=await buildCatalogIndex({check});process.stdout.write(`CATALOG_INDEX ${result.status} count=${result.count} indexHash=${result.indexHash}\n`);
}
if(isMainThread&&process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  main().catch(error=>{process.stderr.write(`${error.message}\n`);process.exitCode=1;});
}
