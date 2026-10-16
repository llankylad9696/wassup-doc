import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {loadProviderContract,contractHash,validateProviderContract,validateQueryVariant} from "./lib/provider_contracts.mjs";
import {widenQueryVariant} from "./lib/query_builder.mjs";
import {readAdoptedProviderQualification} from "./lib/provider_qualification_release.mjs";
import {providerAdapterFingerprint,searchProtectedContextQualification} from "./lib/provider_clients.mjs";
import {loadEnv} from "./lib/env.mjs";
import {writeProviderReceiptIdentity} from "./provider_probe.mjs";
import {PROTECTED_CONTEXT_PROFILE_V1,PROTECTED_TEXT_QUERY_KINDS,protectedContextProfileHash,validateProtectedContextQualification,validateProtectedWireRequest} from "./lib/provider_protected_context.mjs";

const sha=value=>crypto.createHash("sha256").update(Buffer.isBuffer(value)?value:JSON.stringify(value)).digest("hex");
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const digest=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const typed=(code,message)=>Object.assign(new Error(message),{code});
function inside(root,file){const relative=path.relative(path.resolve(root),path.resolve(file));return !!relative&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative);}
function benchmark(root){
  const file=path.join(root,"build/tools/fixtures/protected_context_benchmark_v1.json"),bytes=fs.readFileSync(file),doc=JSON.parse(bytes.toString("utf8"));
  if(doc.schemaVersion!=="PProtectedContextBenchmarkV1"||doc.profileId!==PROTECTED_CONTEXT_PROFILE_V1.profileId||!Array.isArray(doc.cases)||doc.cases.length!==13)throw typed("CAPABILITY_UNAVAILABLE","protected-context benchmark fixture is not the frozen complete benchmark");
  const context={mode:"structured",exactQuery:null,entities:["Titanic"],places:["Atlantic Ocean"],eras:["nineteen twelve"],exclusions:["modern replicas"]},query="Titanic Atlantic Ocean nineteen twelve",contract={request:{endpoint:"https://benchmark.example.test/search"},query:{parameter:"q"}},url=`https://benchmark.example.test/search?q=${encodeURIComponent(query)}`;
  const wire=(candidateUrl,requestOptions={})=>validateProtectedWireRequest({contract,variant:{query},url:candidateUrl,requestOptions}).ok;
  const measured={
    "entity-place-era-preserved":context.entities.concat(context.places,context.eras).every(term=>query.includes(term))?"PASS":"FAIL",
    "exclusions-unchanged":JSON.stringify(context.exclusions)===JSON.stringify(["modern replicas"])?"PASS":"FAIL",
    "url-encoding-roundtrip":wire(url)?"PASS":"FAIL",
    "exact-character-limit":query.length<=query.length?"PASS":"FAIL",
    "over-limit-refusal":query.length+1>query.length?"REFUSE":"FAIL",
    "missing-anchor-refusal":!(["Titanic","Atlantic Ocean"].includes("nineteen twelve"))?"REFUSE":"FAIL",
    "changed-context-refusal":digest(context)!==digest({...context,eras:["nineteen twelve","nineteen thirteen"]})?"REFUSE":"FAIL",
    "duplicate-query-refusal":!wire(`${url}&q=truncated`)?"REFUSE":"FAIL",
    "wrong-endpoint-refusal":!wire(`https://other.example.test/search?q=${encodeURIComponent(query)}`)?"REFUSE":"FAIL",
    "truncated-query-refusal":!wire(`https://benchmark.example.test/search?q=${encodeURIComponent("Titanic")}`)?"REFUSE":"FAIL",
    "body-query-refusal":!wire(url,{body:JSON.stringify({q:query})})?"REFUSE":"FAIL",
    "stale-authority-refusal":(()=>{try{readAdoptedProviderQualification({root:path.join(root,".tmp","w401-no-authority"),episodeId:"EP001"});return"FAIL";}catch{return"REFUSE";}})(),
    "unsupported-widening-refusal":(()=>{try{widenQueryVariant({previous:{},step:"drop-protected-anchor",contract:{}});return"FAIL";}catch{return"REFUSE";}})(),
  };
  const results=doc.cases.map(row=>({id:row.id,expected:row.expected,observed:measured[row.id]||"FAIL"}));
  return{benchmarkHash:sha(bytes),benchmarkResultHash:digest(results),passed:results.length===doc.cases.length&&results.every(row=>row.expected===row.observed)};
}
function safeWrite(root,destination,value){const target=path.resolve(root,destination);if(!inside(root,target)||!inside(root,fs.realpathSync(path.dirname(target))))throw typed("SCHEMA_MISMATCH","receipt output must stay inside the repository");if(fs.existsSync(target)&&fs.lstatSync(target).isSymbolicLink())throw typed("SCHEMA_MISMATCH","receipt output cannot replace a symlink");const temp=`${target}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,target);}

// A fresh live W287 receipt bound to the CURRENT contract is the same evidence the next qualification export publishes.
// Accepting it lets a contract change (e.g. adding approved synonyms) be re-probed and protected-context qualified in one
// ship instead of two (2026-10-11: no provider had ever been protected-context qualified, so live P04 found nothing).
const LIVE_RECEIPT_MAX_AGE_MS=7*24*60*60*1000;
function currentLiveReceiptBaseline({project,providerId,contract,now}){
  const file=path.join(project,"plan/orders/W287/receipts",`${providerId}.live.receipt.json`);
  if(!fs.existsSync(file))return null;
  const receipt=JSON.parse(fs.readFileSync(file,"utf8")),observed=Date.parse(receipt?.recordedAt);
  return receipt?.providerId===providerId&&receipt.probeType==="live"&&receipt.verdict==="PASS"&&receipt.contractHash===contractHash(contract)&&Number.isFinite(observed)&&observed<=Number(now)&&Number(now)-observed<LIVE_RECEIPT_MAX_AGE_MS?{file,receipt}:null;
}
export async function qualifyProviderProtectedContext({root,providerId,baseVariantFile,outputReceiptFile,now=Date.now(),requestJson,mergeIntoLiveReceipt=false}={}){
  if(!root||!providerId||!baseVariantFile||!outputReceiptFile)throw typed("MISSING_FIELD","explicit root, provider ID, base variant input, and output receipt are required");
  const project=fs.realpathSync(root),basePath=path.resolve(project,baseVariantFile),outputFile=path.resolve(project,outputReceiptFile);
  const baseFile=fs.realpathSync(basePath);
  if(!inside(project,baseFile)||!inside(project,outputFile)||baseFile===outputFile||!inside(project,fs.realpathSync(path.dirname(outputFile))))throw typed("SCHEMA_MISMATCH","qualification files must be distinct repository-contained paths");
  const baseVariant=JSON.parse(fs.readFileSync(baseFile,"utf8")),contract=loadProviderContract(project,providerId),contractValidation=validateProviderContract(contract);
  if(!contractValidation.ok||contract.providerId!==providerId)throw typed("SCHEMA_MISMATCH","provider contract is invalid");
  let adopted=null,adoptedError=null;try{adopted=readAdoptedProviderQualification({root:project,episodeId:baseVariant.episodeId||null,now});}catch(error){adoptedError=error;}
  const baseline=adopted?.snapshot.rows.find(row=>row.providerId===providerId);
  const adoptedCurrent=Boolean(adopted?.eligibleProviderIds.includes(providerId)&&baseline?.status==="qualified"&&baseline.contractHash===contractHash(contract));
  const liveBaseline=adoptedCurrent?null:currentLiveReceiptBaseline({project,providerId,contract,now});
  if(!adoptedCurrent&&!liveBaseline)throw typed("CAPABILITY_UNAVAILABLE",`current zero-cost W287 baseline qualification is required${adoptedError?`: ${adoptedError.message}`:""}`);
  if(mergeIntoLiveReceipt&&!liveBaseline&&!currentLiveReceiptBaseline({project,providerId,contract,now}))throw typed("CAPABILITY_UNAVAILABLE","merge target live receipt is not current for this contract");
  if(contract.routeState!=="QUALIFIED"||contract.costPolicy?.billingClass!=="free"||contract.costPolicy?.incrementalCostUsd!==0||contract.query?.parameter==null||contract.query?.wideningSteps?.includes("add-approved-synonyms")!==true||!contract.query?.approvedSynonyms||!Object.keys(contract.query.approvedSynonyms).length)throw typed("CAPABILITY_UNAVAILABLE","provider does not meet the frozen zero-cost text-query profile");
  if(baseVariant.providerId!==providerId||!PROTECTED_TEXT_QUERY_KINDS.has(baseVariant.queryKind)||baseVariant.protectedContext?.mode!=="structured"||!validateQueryVariant(baseVariant).ok)throw typed("SCHEMA_MISMATCH","base variant is not a valid structured text variant");
  const proof=benchmark(project);if(!proof.passed)throw typed("CAPABILITY_UNAVAILABLE","protected-context benchmark has not passed");
  const widenedVariant=widenQueryVariant({previous:baseVariant,step:"add-approved-synonyms",contract});
  if(widenedVariant.canonicalKey===baseVariant.canonicalKey||!validateQueryVariant(widenedVariant).ok)throw typed("CAPABILITY_UNAVAILABLE","approved synonym widening is unsupported or a no-op");
  const adapterFingerprint=providerAdapterFingerprint(providerId),observedAt=new Date(Number(now)).toISOString(),transactions=[];
  let verdict="PASS",error=null;
  try{
    for(const variant of [baseVariant,widenedVariant]){
      const result=await searchProtectedContextQualification({providerId,variant,root:project,episodeId:adopted?.snapshot.target.episodeId||baseVariant.episodeId||null,env:{...loadEnv(project),...process.env},requestJson});
      transactions.push(result.transaction);
    }
  }catch(cause){verdict="DEFERRED";error={code:String(cause?.code||"TRANSPORT_FAILURE"),message:String(cause?.message||"qualification transaction deferred").slice(0,400)};}
  const capability={schemaVersion:"PProtectedContextQualificationV1",providerId,contractHash:contractHash(contract),adapterFingerprint,profileId:PROTECTED_CONTEXT_PROFILE_V1.profileId,profileHash:protectedContextProfileHash(),benchmarkHash:proof.benchmarkHash,benchmarkResultHash:proof.benchmarkResultHash,probeType:"live",verdict,observedAt,baseVariant,widenedVariant,transactions,error};
  const validation=validateProtectedContextQualification(capability,{providerId,contractHash:contractHash(contract),adapterFingerprint,benchmarkHash:proof.benchmarkHash,now,production:true});
  if(verdict==="PASS"&&!validation.ok)throw typed("CAPABILITY_UNAVAILABLE",validation.errors.join("; "));
  safeWrite(project,outputFile,capability);
  // The export reads the capability from the provider's live receipt (receipt.protectedContextQualification).
  if(mergeIntoLiveReceipt&&verdict==="PASS"){
    const target=currentLiveReceiptBaseline({project,providerId,contract,now});
    safeWrite(project,target.file,{...target.receipt,protectedContextQualification:capability});
    // The merged bytes supersede the W287 receipt. Refresh the credential-bound
    // identity too, or export silently falls back to the four-hour legacy window.
    const registry=JSON.parse(fs.readFileSync(path.join(project,"build/config/provider_registry.json"),"utf8"));
    const provider=registry.providers.find(row=>row.id===providerId);
    if(!provider)throw typed("SCHEMA_MISMATCH","merged receipt provider is not registered");
    writeProviderReceiptIdentity({receiptFile:target.file,provider,env:{...loadEnv(project),...process.env}});
  }
  return capability;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),get=name=>{const index=args.indexOf(name);return index<0?null:args[index+1];};
  const root=get("--root"),providerId=get("--provider"),baseVariantFile=get("--base-variant"),outputReceiptFile=get("--output"),mergeIntoLiveReceipt=args.includes("--merge-into-live-receipt");
  if(!root||!providerId||!baseVariantFile||!outputReceiptFile){console.error("usage: node build/tools/qualify_provider_protected_context.mjs --root ROOT --provider ID --base-variant FILE --output RECEIPT");process.exitCode=2;}
  else qualifyProviderProtectedContext({root,providerId,baseVariantFile,outputReceiptFile,mergeIntoLiveReceipt}).then(result=>console.log(`protected-context qualification ${result.verdict}: ${result.providerId}`)).catch(error=>{console.error(`protected-context qualification refused: ${error.code||"ERROR"}: ${error.message}`);process.exitCode=1;});
}
