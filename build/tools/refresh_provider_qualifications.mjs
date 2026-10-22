#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {MEDIA_PROVIDER_TIERS} from "./lib/p_media_adapters.mjs";
import {currentProviderCredentialFingerprints,receiptReuseWindow} from "./lib/provider_qualification_release.mjs";

const DEFAULT_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const HOUR_MS=3600000;
export const FAIL_RETRY_AFTER_MS=HOUR_MS;

function readJson(file){return JSON.parse(fs.readFileSync(file,"utf8"));}

export function planQualificationRefresh({root,now=Date.now(),withinHours=0,fingerprints=null}={}){
  if(!Number.isFinite(withinHours)||withinHours<0)throw new TypeError("withinHours must be a non-negative number");
  const registry=readJson(path.join(root,"build/config/provider_registry.json"));
  const contracts=readJson(path.join(root,"build/config/provider_contracts.json"));
  if(!Array.isArray(registry.providers)||!contracts.providers||typeof contracts.providers!=="object")throw new Error("provider registry or contracts are malformed");
  const planned=[],skipped=[],credentials=fingerprints||currentProviderCredentialFingerprints({root,registry});
  for(const provider of registry.providers){
    if(provider?.enabled!==true||provider.id==="fixture-local"||!MEDIA_PROVIDER_TIERS.has(provider.tier))continue;
    const contract=contracts.providers[provider.id]?.contract;
    if(contract?.routeState!=="QUALIFIED"){skipped.push({providerId:provider.id,reason:"route-not-qualified"});continue;}
    const receiptPath=path.join(root,"plan/orders/W287/receipts",`${provider.id}.live.receipt.json`);
    if(!fs.existsSync(receiptPath)){skipped.push({providerId:provider.id,reason:"no-receipt"});continue;}
    let receipt,receiptBytes;
    try{receiptBytes=fs.readFileSync(receiptPath);receipt=JSON.parse(receiptBytes);}catch{skipped.push({providerId:provider.id,reason:"invalid-receipt"});continue;}
    const observedMs=Date.parse(receipt.recordedAt||receipt.probedAt||receipt.createdAt);
    if(!Number.isFinite(observedMs)){skipped.push({providerId:provider.id,reason:"invalid-observed-at"});continue;}
    const observedAt=new Date(observedMs).toISOString();
    // A FAIL receipt is re-probed once it is an hour old: skipping it forever turned one slow or throttled live probe into a
    // permanently unqualified provider (Openverse 2026-10-20: a 35-48 s response hit the 30 s probe deadline).
    if(receipt.verdict==="FAIL"){if(now-observedMs>=FAIL_RETRY_AFTER_MS)planned.push({providerId:provider.id,observedAt,reason:"failed-retry"});else skipped.push({providerId:provider.id,reason:"recent-fail"});continue;}
    if(receipt.verdict!=="PASS"){skipped.push({providerId:provider.id,reason:"verdict-not-pass"});continue;}
    // The export's own reuse window decides: a changed credential or a receipt without its identity record expires far sooner
    // than the 7-day ceiling, and judging by age alone left Wikimedia and commons-agency excluded for good (EP001 2026-10-22).
    const window=receiptReuseWindow({receiptsDir:path.dirname(receiptPath),providerId:provider.id,receiptBytes,receipt,currentCredentialFingerprint:credentials.get(provider.id)??null});
    if(now-observedMs>=window.maxAgeMs-withinHours*HOUR_MS)planned.push({providerId:provider.id,observedAt,reason:window.reason==="identity-current"?"expired":window.reason});
  }
  planned.sort((a,b)=>a.providerId.localeCompare(b.providerId));
  skipped.sort((a,b)=>a.providerId.localeCompare(b.providerId));
  return {planned,skipped};
}

function probe(providerId,root){
  return new Promise(resolve=>{
    const child=spawn(process.execPath,["build/tools/provider_probe.mjs","--live","--provider",providerId],{cwd:root,shell:false,stdio:"ignore"});
    let settled=false;
    const finish=code=>{if(settled)return;settled=true;clearTimeout(timer);resolve(code);};
    const timer=setTimeout(()=>{child.kill();finish(null);},300000);
    child.once("error",()=>finish(null));
    child.once("close",code=>finish(code));
  });
}

async function refresh(planned,root){
  let next=0;
  const workers=Array.from({length:Math.min(4,planned.length)},async()=>{
    while(next<planned.length){
      const item=planned[next++],rc=await probe(item.providerId,root);
      let verdict="none";
      try{const value=readJson(path.join(root,"plan/orders/W287/receipts",`${item.providerId}.live.receipt.json`)).verdict;verdict=["PASS","FAIL"].includes(value)?value:"none";}catch{}
      process.stdout.write(`QUAL_REFRESH ${item.providerId} rc=${rc===null?"timeout":rc} verdict=${verdict}\n`);
    }
  });
  await Promise.all(workers);
}

export async function main(argv=process.argv.slice(2)){
  let root=DEFAULT_ROOT,withinHours=0,dryRun=false;
  for(let i=0;i<argv.length;i++){
    if(argv[i]==="--root"&&argv[i+1])root=path.resolve(argv[++i]);
    else if(argv[i]==="--within-hours"&&argv[i+1])withinHours=Number(argv[++i]);
    else if(argv[i]==="--dry-run")dryRun=true;
    else{process.stderr.write(`QUAL_REFRESH_ERROR unknown or incomplete argument: ${argv[i]}\n`);return 1;}
  }
  if(!Number.isFinite(withinHours)||withinHours<0){process.stderr.write("QUAL_REFRESH_ERROR --within-hours must be a non-negative number\n");return 1;}
  let plan;
  try{plan=planQualificationRefresh({root,withinHours});}
  catch(error){process.stderr.write(`QUAL_REFRESH_ERROR ${error.message}\n`);return 2;}
  for(const item of plan.planned)process.stdout.write(`QUAL_REFRESH_PLAN ${item.providerId} observedAt=${item.observedAt}\n`);
  for(const item of plan.skipped)process.stdout.write(`QUAL_REFRESH_SKIP ${item.providerId} reason=${item.reason}\n`);
  if(!dryRun)await refresh(plan.planned,root);
  return 0;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(code=>{process.exitCode=code;}).catch(error=>{process.stderr.write(`QUAL_REFRESH_ERROR ${error.message}\n`);process.exitCode=2;});
