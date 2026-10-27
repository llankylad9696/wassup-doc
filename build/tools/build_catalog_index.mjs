import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import os from "node:os";
import {Worker,isMainThread,parentPort,workerData} from "node:worker_threads";
import {fileURLToPath,pathToFileURL} from "node:url";
import {buildHyperFramesCatalogIndex, installHyperFramesCatalogItem} from "./lib/hyperframes_catalog.mjs";
import {deriveCatalogItemFields, sha256} from "./lib/catalog_item_qualification.mjs";
import {dominantEdgeColor} from "./lib/catalog_mount_harness.mjs";
import {localizeCatalogAssets} from "./lib/generic_catalog_emission.mjs";
import {HYPERFRAMES_VERSION} from "./lib/hyperframes_version.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/schema/registry-item.json and https://hyperframes.heygen.com/concepts/variables — the generated index retains each installed item's declared variable contract.

const ROOT=process.cwd();
const INDEX_REL="build/config/hyperframes_catalog_index.json";
const CACHE_REL="build/runtime/catalog-cache";
const ASSET_LOCALIZATION_VERSION=5;
// A cached localization is valid only for the localizer code and licence grants that produced it (a fix must never be hidden by the cache).
const TOOL_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
// The poster intake is part of what a cache entry holds, so its source is bound too (hoisted function declaration).
const LOCALIZER_IDENTITY=sha256(JSON.stringify([...["build/tools/lib/generic_catalog_emission.mjs","build/config/licence_grants.json"]
  .map(relative=>{const file=path.join(TOOL_ROOT,relative);return[relative,fs.existsSync(file)?fs.readFileSync(file,"utf8").replace(/\r\n/g,"\n"):null];}),
  ["fetchRegistryPreviewPoster",String(fetchRegistryPreviewPoster).replace(/\r\n/g,"\n")]]));
const PIN=HYPERFRAMES_VERSION;
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const atomicJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);};
const normalize=value=>String(value||"").replaceAll("\\","/");
const inside=(parent,child)=>{const rel=path.relative(path.resolve(parent),path.resolve(child));return rel!==""&&rel!==".."&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel);};
function catalogFamilyId(value){
  const slug=String(value||"").trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
  return slug?(/^[a-z]/.test(slug)?slug:`family-${slug}`):"";
}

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

const PREVIEW_POSTER_EXTENSIONS=new Map([["image/png",".png"],["image/jpeg",".jpg"],["image/webp",".webp"]]);

export async function fetchRegistryPreviewPoster({registryItem,fetchImpl=globalThis.fetch,maxFileBytes=5*1024*1024}={}){
  const declaration=registryItem?.preview?.poster;
  const url=typeof declaration==="string"?declaration:declaration&&typeof declaration==="object"?(declaration.url||declaration.src||declaration.href):null;
  if(typeof url!=="string"||!/^https?:\/\//i.test(url))return{status:"unavailable",reason:"preview-poster-url-missing",bytes:null,path:null,sha256:null,posterGround:null};
  try{
    const response=await fetchImpl(url,{signal:AbortSignal.timeout(15000),redirect:"follow"});
    if(!response?.ok)return{status:"unavailable",reason:"preview-poster-fetch-failed",bytes:null,path:null,sha256:null,posterGround:null};
    const contentType=String(response.headers?.get?.("content-type")||"").split(";")[0].trim().toLowerCase();
    const extension=PREVIEW_POSTER_EXTENSIONS.get(contentType);
    if(!extension)return{status:"unavailable",reason:"preview-poster-format-unsupported",bytes:null,path:null,sha256:null,posterGround:null};
    const bytes=Buffer.from(await response.arrayBuffer());
    if(!bytes.length||bytes.length>maxFileBytes)return{status:"unavailable",reason:"preview-poster-size-out-of-policy",bytes:null,path:null,sha256:null,posterGround:null};
    const ground=await dominantEdgeColor(bytes);
    if(!ground)return{status:"unavailable",reason:"preview-poster-image-unreadable",bytes:null,path:null,sha256:null,posterGround:null};
    // The poster is only a ground source and a review reference: keep a 640 px JPEG (full PNGs overran the 100 MB cache budget).
    const sharp=(await import("sharp")).default;
    const thumbnail=await sharp(bytes).resize({width:640,withoutEnlargement:true}).flatten({background:ground}).jpeg({quality:80}).toBuffer();
    return{status:"cached",reason:null,bytes:thumbnail,path:"preview/poster.jpg",sha256:sha256(thumbnail),sourceSha256:sha256(bytes),posterGround:ground};
  }catch{
    return{status:"unavailable",reason:"preview-poster-fetch-failed",bytes:null,path:null,sha256:null,posterGround:null};
  }
}

function sharedFontAssetPath(cacheRoot,relativePath,bytes){
  const normalized=normalize(relativePath);
  if(!normalized.startsWith("assets/fonts/")||!bytes||!fileIsBinary(normalized,bytes))return null;
  const extension=path.extname(normalized).toLowerCase();
  if(![".woff",".woff2",".ttf",".otf"].includes(extension))return null;
  return path.join(cacheRoot,"shared-assets","fonts",`${sha256(bytes)}${extension}`);
}

function ensureSharedFontAsset(cacheRoot,shared,bytes){
  const sharedRoot=path.join(cacheRoot,"shared-assets"),fontRoot=path.dirname(shared);
  for(const directory of [sharedRoot,fontRoot]){
    if(fs.existsSync(directory)&&fs.lstatSync(directory).isSymbolicLink())throw new Error(`catalog-index: shared font cache directory is a link: ${path.relative(cacheRoot,directory)}`);
  }
  fs.mkdirSync(fontRoot,{recursive:true});
  const expectedHash=sha256(bytes);
  if(!fs.existsSync(shared)){
    const temp=`${shared}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp,bytes,{flag:"wx"});
    try{fs.renameSync(temp,shared);}
    catch(error){
      if(!fs.existsSync(shared))throw error;
      fs.rmSync(temp,{force:true});
    }
  }
  if(fs.lstatSync(shared).isSymbolicLink()||!fs.statSync(shared).isFile()||sha256(fs.readFileSync(shared))!==expectedHash)throw new Error(`catalog-index: shared font cache integrity check failed: ${path.basename(shared)}`);
}

function persistCatalogCacheFile(cacheRoot,finalDir,file){
  const target=path.resolve(finalDir,...normalize(file.path).split("/"));
  if(!inside(finalDir,target))throw new Error(`catalog-index: unsafe content cache path ${normalize(file.path)}`);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  const shared=sharedFontAssetPath(cacheRoot,file.path,file.bytes);
  if(!shared){fs.writeFileSync(target,file.bytes);return;}
  ensureSharedFontAsset(cacheRoot,shared,file.bytes);
  const expectedHash=sha256(file.bytes);
  try{fs.linkSync(shared,target);}
  catch(error){
    if(error?.code==="EEXIST"&&fs.existsSync(target)&&sha256(fs.readFileSync(target))===expectedHash)return;
    throw new Error(`catalog-index: shared font hard-link failed for ${path.basename(shared)}: ${error.message}`);
  }
  if(sha256(fs.readFileSync(target))!==expectedHash)throw new Error(`catalog-index: linked font cache integrity check failed: ${path.basename(shared)}`);
}

function dedupeCatalogFontFiles(cacheRoot){
  let linked=0;
  const itemDirs=fs.readdirSync(cacheRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&/@[a-f0-9]{64}$/i.test(entry.name)).map(entry=>path.join(cacheRoot,entry.name));
  for(const directory of itemDirs){
    if(fs.lstatSync(directory).isSymbolicLink())throw new Error(`catalog-index: refusing to inspect linked cache directory ${path.basename(directory)}`);
    for(const file of walkFiles(directory)){
      const relative=normalize(path.relative(directory,file.path)),shared=sharedFontAssetPath(cacheRoot,relative,file.bytes);
      if(!shared)continue;
      ensureSharedFontAsset(cacheRoot,shared,file.bytes);
      const current=fs.statSync(file.path),source=fs.statSync(shared);
      if(current.dev===source.dev&&current.ino===source.ino)continue;
      fs.rmSync(file.path);
      try{fs.linkSync(shared,file.path);}
      catch(error){
        fs.writeFileSync(file.path,file.bytes,{flag:"wx"});
        throw new Error(`catalog-index: shared font hard-link migration failed for ${relative}: ${error.message}`);
      }
      if(sha256(fs.readFileSync(file.path))!==sha256(file.bytes))throw new Error(`catalog-index: hard-linked font changed during migration: ${relative}`);
      linked++;
    }
  }
  return linked;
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
    const shared=sharedFontAssetPath(cacheRoot,file.path,bytes);
    if(shared&&fs.existsSync(shared)){
      if(sha256(fs.readFileSync(shared))!==sha256(bytes))throw new Error(`catalog-cache-shared-font-hash-mismatch: ${normalize(file.path)}`);
      continue;
    }
    bytesTotal+=bytes.length;
  }
  const itemDirs=fs.existsSync(cacheRoot)?fs.readdirSync(cacheRoot,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&/@[a-f0-9]{64}$/i.test(entry.name)).map(entry=>path.join(cacheRoot,entry.name)):[];
  const itemBytes=itemDirs.reduce((total,directory)=>total+walkFiles(directory).filter(file=>fileIsBinary(file.path,file.bytes)&&!sharedFontAssetPath(cacheRoot,path.relative(directory,file.path),file.bytes)).reduce((sum,file)=>sum+file.bytes.length,0),0);
  const sharedRoot=path.join(cacheRoot,"shared-assets");
  const sharedBytes=walkFiles(sharedRoot).filter(file=>fileIsBinary(file.path,file.bytes)).reduce((sum,file)=>sum+file.bytes.length,0);
  const priorBytes=itemBytes+sharedBytes;
  if(priorBytes+bytesTotal>maxTotal)throw new Error(`catalog-cache-assets-over-total-limit: ${priorBytes+bytesTotal} > ${maxTotal}`);
}

function walkFiles(directory){
  if(!fs.existsSync(directory))return[];
  const out=[];for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isSymbolicLink())continue;if(entry.isDirectory())out.push(...walkFiles(file));else if(entry.isFile())out.push({path:file,bytes:fs.readFileSync(file)});}return out;
}

function cleanStaleCatalogStaging(cacheRoot){
  const stagingBase=path.resolve(cacheRoot,".staging");
  if(!inside(cacheRoot,stagingBase))throw new Error("catalog-index: staging directory escaped the cache root");
  if(!fs.existsSync(stagingBase))return 0;
  let removed=0;
  for(const entry of fs.readdirSync(stagingBase,{withFileTypes:true})){
    if(!/^.+-\d+-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry.name))throw new Error(`catalog-index: unrecognized stale staging entry ${entry.name}`);
    const target=path.resolve(stagingBase,entry.name),relative=path.relative(stagingBase,target);
    if(!relative||relative===".."||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error("catalog-index: unsafe stale staging target");
    fs.rmSync(target,{recursive:true,force:true,maxRetries:20,retryDelay:250});
    if(fs.existsSync(target))throw new Error(`catalog-index: stale staging cleanup did not remove ${entry.name}`);
    removed++;
  }
  return removed;
}

function findCachedItem(root,cacheRoot,name,sourceIdentityHash=null,{allowBudgetFailure=true}={}){
  if(!fs.existsSync(cacheRoot))return null;
  const prefix=`${name}@`;
  let budgetFailureFallback=null;
  for(const dirName of fs.readdirSync(cacheRoot).sort().reverse()){
    if(!dirName.startsWith(prefix))continue;
    const dir=path.join(cacheRoot,dirName),manifestFile=path.join(dir,"cache-manifest.json");
    try{
      const manifest=readJson(manifestFile);
      const valid=manifest.assetLocalizationVersion===ASSET_LOCALIZATION_VERSION&&manifest.localizerIdentity===LOCALIZER_IDENTITY&&manifest.files?.every(row=>{const file=path.resolve(root,row.cachePath);return inside(dir,file)&&fs.existsSync(file)&&sha256(fs.readFileSync(file))===row.sha256;});
      if(valid&&(!sourceIdentityHash||manifest.sourceIdentityHash===sourceIdentityHash)){
        const result={dir,manifest,registryItem:readJson(path.join(dir,"registry-item.json"))};
        const budgetFailed=(manifest.assetLocalization?.failures||[]).some(row=>row.class==="catalog-cache-asset-budget-exceeded");
        if(!budgetFailed)return result;
        if(allowBudgetFailure)budgetFailureFallback||=result;
      }
    }catch{}
  }
  return budgetFailureFallback;
}

function pruneStaleCatalogCaches(root,cacheRoot){
  let removed=0;
  for(const entry of fs.readdirSync(cacheRoot,{withFileTypes:true})){
    if(!entry.isDirectory()||!/@[a-f0-9]{64}$/i.test(entry.name))continue;
    const directory=path.resolve(cacheRoot,entry.name);
    if(!inside(cacheRoot,directory)||fs.lstatSync(directory).isSymbolicLink())throw new Error(`catalog-index: unsafe content cache entry ${entry.name}`);
    const manifestFile=path.join(directory,"cache-manifest.json");
    let manifest;try{manifest=readJson(manifestFile);}catch{throw new Error(`catalog-index: stale cache manifest is missing or malformed for ${entry.name}`);}
    if(manifest.assetLocalizationVersion===ASSET_LOCALIZATION_VERSION&&manifest.localizerIdentity===LOCALIZER_IDENTITY)continue;
    const split=entry.name.lastIndexOf("@"),name=entry.name.slice(0,split),itemHash=entry.name.slice(split+1);
    if(manifest.schemaVersion!==1||![1,2,3,4,5].includes(manifest.assetLocalizationVersion)||manifest.name!==name||manifest.itemHash!==itemHash||!Array.isArray(manifest.files))throw new Error(`catalog-index: refusing to prune unrecognized stale cache ${entry.name}`);
    for(const row of manifest.files){
      const file=path.resolve(root,row.cachePath);
      if(!inside(directory,file)||!fs.existsSync(file)||!fs.statSync(file).isFile()||sha256(fs.readFileSync(file))!==row.sha256)throw new Error(`catalog-index: stale cache integrity check failed for ${entry.name}`);
    }
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});
    if(fs.existsSync(directory))throw new Error(`catalog-index: stale cache cleanup did not remove ${entry.name}`);
    removed++;
  }
  return removed;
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

async function copyItemToContentCache(root,cacheRoot,row,baseItem,stageRoot,installed,registryItem){
  const sourceFiles=installed.files.map(file=>({path:normalize(file.path),bytes:fs.readFileSync(path.join(stageRoot,file.path))}));
  const grantsFile=path.join(root,"build/config/licence_grants.json");
  let localized=await localizeCatalogAssets({files:sourceFiles,registryItem,licenceGrants:fs.existsSync(grantsFile)?readJson(grantsFile).grants||[]:[]});
  let installedFiles=localized.files;
  const budget=readJson(path.join(root,"build/config/disk_budget.json"))?.smallAssetPersistence;
  const previewPoster=await fetchRegistryPreviewPoster({registryItem,maxFileBytes:Number(budget?.maxFileBytes)||0});
  let posterEvidence={status:previewPoster.status,reason:previewPoster.reason,path:null,sha256:null,posterGround:null,bytes:0};
  if(previewPoster.bytes){
    const posterFile={path:previewPoster.path,bytes:previewPoster.bytes};
    try{
      if(!budget?.allowedClasses?.["small-asset"]?.includes("image"))throw new Error("catalog-cache-asset-class-not-allowed: preview poster image");
      enforceSmallAssetBudget(root,cacheRoot,[...localized.files,posterFile]);
      installedFiles=[...localized.files,posterFile];
      posterEvidence={status:"cached",reason:null,path:previewPoster.path,sha256:previewPoster.sha256,posterGround:previewPoster.posterGround,bytes:previewPoster.bytes.length};
    }catch(error){
      posterEvidence={status:"unavailable",reason:/over-file-limit/.test(String(error?.message||error))?"preview-poster-size-out-of-policy":"preview-poster-budget-unavailable",path:null,sha256:null,posterGround:null,bytes:0};
    }
  }
  try{enforceSmallAssetBudget(root,cacheRoot,installedFiles);}
  catch(error){
    if(!/catalog-cache-asset-(?:class-not-allowed|over-file-limit|over-total-limit)|catalog-cache-assets-over-total-limit/.test(String(error?.message||error)))throw error;
    const omitted=sourceFiles.filter(file=>fileIsBinary(file.path,file.bytes));
    const persistable=sourceFiles.filter(file=>!fileIsBinary(file.path,file.bytes));
    localized={files:persistable,assetLocalization:{status:"failed",assets:[],licenses:[],failures:[...(localized.assetLocalization.failures||[]),{class:"catalog-cache-asset-budget-exceeded",reason:`${String(error?.message||error).slice(-3000)}; omitted binary catalog assets from persistent cache: ${omitted.map(file=>normalize(file.path)).join(", ")||"none"}`} ]}};
    installedFiles=persistable;
    enforceSmallAssetBudget(root,cacheRoot,installedFiles);
  }
  const itemManifest=installedFiles.find(file=>file.path==="registry-item.json");
  if(!itemManifest)throw new Error(`catalog-index: installer did not retain registry-item.json for ${row.name}`);
  const fileIdentity=installedFiles.filter(file=>file.path!=="registry-item.json").map(file=>({path:file.path,sha256:sha256(file.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
  const itemHash=sha256(JSON.stringify({schemaVersion:1,assetLocalizationVersion:ASSET_LOCALIZATION_VERSION,localizerIdentity:LOCALIZER_IDENTITY,name:row.name,type:row.type,registryItemSha256:sha256(itemManifest.bytes),files:fileIdentity,assetLocalization:localized.assetLocalization}));
  const finalDir=path.join(cacheRoot,`${row.name}@${itemHash}`);
  if(fs.existsSync(finalDir)){
    const existing=findCachedItem(root,cacheRoot,row.name,cliRowIdentity(row));
    if(existing?.manifest.itemHash===itemHash)return existing;
    throw new Error(`catalog-index: content-addressed cache target exists but is invalid for ${row.name}`);
  }
  fs.mkdirSync(finalDir,{recursive:true});
  const fileRows=[];
  for(const file of installedFiles){
    const target=path.resolve(finalDir,...normalize(file.path).split("/"));persistCatalogCacheFile(cacheRoot,finalDir,file);
    fileRows.push({path:file.path,cachePath:path.relative(root,target).replaceAll("\\","/"),sha256:sha256(file.bytes),bytes:file.bytes.length});
  }
  const sourceIdentityHash=cliRowIdentity(row);
  const manifest={schemaVersion:1,assetLocalizationVersion:ASSET_LOCALIZATION_VERSION,localizerIdentity:LOCALIZER_IDENTITY,name:row.name,type:row.type,itemHash,sourceIdentityHash,registryItemSha256:sha256(itemManifest.bytes),assetLocalization:localized.assetLocalization,previewPoster:posterEvidence,files:fileRows.sort((a,b)=>a.path.localeCompare(b.path)),createdAt:new Date().toISOString()};
  atomicJson(path.join(finalDir,"cache-manifest.json"),manifest);
  return{dir:finalDir,manifest,registryItem};
}

function enrichBaseItem(root,baseItem,row,cached){
  const files=cached.manifest.files.map(file=>({path:file.path,cachePath:file.cachePath,sha256:file.sha256,bytes:Buffer.from(fs.readFileSync(path.join(root,file.cachePath)))}));
  const metadata=files.find(file=>file.path==="registry-item.json");
  const registryItem=JSON.parse(metadata.bytes.toString("utf8"));
  const derived=deriveCatalogItemFields({row,registryItem,files:files.map(file=>({...file,text:file.bytes.toString("utf8")})),factualSafetyNotes:baseItem.factualSafetyNotes});
  const fileHashes=cached.manifest.files.map(file=>({path:file.path,cachePath:file.cachePath,sha256:file.sha256,bytes:file.bytes}));
  const families=[...new Set(derived.families.map(catalogFamilyId).filter(Boolean))].sort();
  const poster= cached.manifest.previewPoster || {status:"unavailable",reason:"preview-poster-not-cached",path:null,sha256:null,posterGround:null};
  const posterFile=cached.manifest.files.find(file=>file.path===poster.path);
  const variables=Array.isArray(registryItem.variables)?JSON.parse(JSON.stringify(registryItem.variables)):[];
  return{...baseItem,...derived,variables,families,kind:derived.kind,itemHash:cached.manifest.itemHash,registryIdentityHash:cliRowIdentity(row),registryItemPath:path.relative(root,path.join(cached.dir,"registry-item.json")).replaceAll("\\","/"),previewPosterStatus:poster.status,previewPosterPath:posterFile?.cachePath||null,previewPosterSha256:poster.sha256||null,posterGround:poster.posterGround||null,fileHashes,assetLocalization:cached.manifest.assetLocalization||{status:"none",assets:[],licenses:[],failures:[]},tier:baseItem.tier};
}

function buildFromCaches(root,rows,{generatedAt,baseIndex}={}){
  const cacheRoot=path.join(root,CACHE_REL),items=[];
  for(const row of rows){
    const cached=findCachedItem(root,cacheRoot,row.name,cliRowIdentity(row));
    if(!cached)throw new Error(`catalog-index: missing content-addressed cache for ${row.name}; run without --check first`);
    if(cached.manifest.sourceIdentityHash!==cliRowIdentity(row))throw new Error(`catalog-index: CLI metadata changed for ${row.name}; rebuild the cache`);
    const baseItem=baseIndex.items.find(item=>item.id===row.name);
    if(!baseItem)throw new Error(`catalog-index: builder omitted CLI item ${row.name}`);
    items.push(enrichBaseItem(root,baseItem,row,cached));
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
  const reusable=findCachedItem(root,cacheRoot,row.name,cliRowIdentity(row),{allowBudgetFailure:false});
  if(reusable?.manifest.sourceIdentityHash===cliRowIdentity(row))return reusable;
  const stagingBase=path.join(cacheRoot,".staging"),stagingRoot=path.join(stagingBase,`${sha256(row.name).slice(0,12)}-${process.pid}-${crypto.randomUUID()}`);
  fs.mkdirSync(stagingRoot,{recursive:true});
  let link=null;
  try{
    const packageInfoLocal=packageInfo(root);
    const stagePackage=path.join(stagingRoot,"package.json");
    fs.writeFileSync(stagePackage,JSON.stringify({private:true,devDependencies:{hyperframes:PIN}},null,2));
    const modules=path.join(stagingRoot,"node_modules");fs.mkdirSync(modules,{recursive:true});
    link=path.join(modules,"hyperframes");fs.symlinkSync(packageInfoLocal.packageRoot,link,"junction");
    const pinFile=path.join(stagingRoot,"build/config/hyperframes_registry_hashes.json");fs.mkdirSync(path.dirname(pinFile),{recursive:true});fs.writeFileSync(pinFile,JSON.stringify({schemaVersion:1,pinnedHyperFramesVersion:PIN,items:{}},null,2));
    const item={...baseItem,id:row.name,type:row.type,version:baseItem.version,compatibility:{...baseItem.compatibility,pinnedHyperFrames:PIN}};
    const registryItem=preinstallRegistryItem(root,stagingRoot,item,cacheHome);
    const installed=await installHyperFramesCatalogItem({root:stagingRoot,item,timeoutMs:180000,run:createInstaller(root,stagingRoot,item,cacheHome)});
    if(installed.status!=="installed")throw new Error(`catalog-index: item installer did not confirm ${row.name}`);
    return await copyItemToContentCache(root,cacheRoot,row,baseItem,stagingRoot,installed,registryItem);
  }finally{
    const relative=path.relative(stagingBase,stagingRoot);
    if(relative&&relative!==".."&&!relative.startsWith(`..${path.sep}`)){
      let deferred=false;
      if(link){
        try{
          if(fs.lstatSync(link).isSymbolicLink()){
            if(process.platform==="win32")fs.rmdirSync(link);
            else fs.unlinkSync(link);
          }
        }catch(error){if(error?.code==="ENOENT"){}else if(["EPERM","EBUSY","EACCES"].includes(error?.code))deferred=true;else throw error;}
      }
      try{fs.rmSync(stagingRoot,{recursive:true,force:true,maxRetries:20,retryDelay:250});}
      catch(error){if(["EPERM","EBUSY","EACCES"].includes(error?.code))deferred=true;else throw error;}
      if(fs.existsSync(stagingRoot)&&!deferred)throw new Error(`catalog-index: installer staging cleanup did not remove ${row.name}`);
    }
  }
}

export async function buildCatalogIndex({root=ROOT,check=false,run=spawnSync}={}){
  const rows=readLiveCatalog(root,{run});
  const expectedCount=rows.length;
  if(!expectedCount)throw new Error("catalog-index: pinned CLI returned no registry items");
  if(check)return checkCurrent(root,rows);
  const cacheRoot=path.join(root,CACHE_REL),cacheHome=path.join(cacheRoot,".cli-home");fs.mkdirSync(cacheHome,{recursive:true});
  const staleStaging=cleanStaleCatalogStaging(cacheRoot),staleCaches=pruneStaleCatalogCaches(root,cacheRoot);
  if(staleStaging||staleCaches)process.stdout.write(`CATALOG_INDEX cleaned_staging=${staleStaging} pruned_stale_caches=${staleCaches}\n`);
  const base=makeBaseIndex(root,rows,{now:new Date()});
  if(base.counts.registryItems!==expectedCount)throw new Error(`catalog-index: index item count ${base.counts.registryItems} != CLI count ${expectedCount}`);
  const baseById=new Map(base.items.map(item=>[item.id,item]));
  const installRows=rows.map(row=>({row,baseItem:baseById.get(row.name)}));
  if(installRows.some(entry=>!entry.baseItem))throw new Error("catalog-index: generated metadata is missing a CLI item");
  const poolSize=Math.max(1,Math.min(4,(os.cpus().length||2)-2));
  let installError=null;try{await installPool(root,installRows,cacheRoot,cacheHome,poolSize);}catch(error){installError=error;}
  const lateStaging=cleanStaleCatalogStaging(cacheRoot);
  if(lateStaging)process.stdout.write(`CATALOG_INDEX cleaned_after_workers=${lateStaging}\n`);
  if(installError)throw installError;
  const linkedFonts=dedupeCatalogFontFiles(cacheRoot);
  if(linkedFonts)process.stdout.write(`CATALOG_INDEX shared_fonts_linked=${linkedFonts}\n`);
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
