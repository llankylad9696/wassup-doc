import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {computeEngineTreeHash} from "../lib/engine_tree.mjs";
import {hashGateFiles} from "../lib/gate_integrity.mjs";
import {writeRegistry} from "../lib/channel_projects.mjs";
import {validateQualificationReceipt} from "../lib/provider_qualification_evidence.mjs";
import {acceptedQualificationIdentity,acceptedQualificationIdentityDigest,canonicalQualificationBytes,exactDigest,inventoryBindings,qualificationBinding,qualificationDomainDigest,readAdoptedProviderQualification,readQualificationPredecessor,resolveQualificationTarget,snapshotBytes} from "../lib/provider_qualification_release.mjs";
import {createProtectedValidationEvidence,sha256} from "../protected_validation_evidence.mjs";
import {validateProviderContract} from "../lib/provider_contracts.mjs";

const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../..");
const expectedEligible=["commons-agency","nasa","nasa-svs","openverse","unsplash","usgs-3dep","wikimedia"];
const unavailableIds=["agent-space","ai33","alibaba","claude-local","deepseek","gemini","gpt-image-2-codex"];
const qualificationInputs=["build/config/provider_registry.json","build/config/provider_contracts.json","build/config/provider_docs_audit.json","build/config/provider_qualification_policy.json"];
export const FIXTURE_SPARSE_PATTERNS=["/*","!/plan/orders/","/plan/orders/W287/","!/archive/"];
const hashBytes=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const requireCondition=(condition,message)=>{if(!condition)throw new Error(message);};
const equalBytes=(left,right,message)=>requireCondition(Buffer.from(left).equals(Buffer.from(right)),message);

function git(root,args,{input,encoding="utf8",tempRoot}={}){
  const temporary=tempRoot||path.join(path.dirname(root),"process-temp");
  fs.mkdirSync(temporary,{recursive:true});
  const result=spawnSync("git",args,{cwd:root,input,encoding,windowsHide:true,shell:false,maxBuffer:64*1024*1024,env:{...process.env,TEMP:temporary,TMP:temporary,TMPDIR:temporary}});
  if(result.error||result.status!==0)throw new Error(`git ${args.join(" ")} failed: ${result.error?.message||result.stderr||result.status}`);
  return Buffer.isBuffer(result.stdout)?result.stdout.toString("utf8").trim():String(result.stdout||"").trim();
}
function write(root,relative,value){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;}
function commit(root,message,tempRoot){git(root,["add","-A"],{tempRoot});git(root,["commit","-m",message],{tempRoot});return git(root,["rev-parse","HEAD"],{tempRoot});}

function cloneAtCapturedSource({canonicalRepo,destination,processTemp}){
  const safe=`safe.directory=${canonicalRepo}`;
  const before=git(repoRoot,["-c",safe,"-C",canonicalRepo,"rev-parse","--verify","HEAD^{commit}"],{tempRoot:processTemp});
  // The fixture installs its own branch and tag after cloning. Restrict the
  // source snapshot to its captured HEAD so unrelated source refs cannot
  // change the fixture's input identity while parallel tests run.
  git(repoRoot,["-c",safe,"clone","--shared","--no-checkout","--single-branch","--no-tags","--",canonicalRepo,destination],{tempRoot:processTemp});
  git(destination,["config","core.autocrlf","false"],{tempRoot:processTemp});
  git(destination,["config","core.longpaths","true"],{tempRoot:processTemp});
  git(destination,["config","checkout.workers","0"],{tempRoot:processTemp});
  git(destination,["config","core.preloadIndex","true"],{tempRoot:processTemp});
  git(destination,["config","core.fscache","true"],{tempRoot:processTemp});
  const after=git(repoRoot,["-c",safe,"-C",canonicalRepo,"rev-parse","--verify","HEAD^{commit}"],{tempRoot:processTemp});
  requireCondition(after===before,"source HEAD changed during shared fixture clone");
  git(destination,["cat-file","-e",`${before}^{commit}`],{tempRoot:processTemp});
  git(destination,["update-ref","refs/heads/w358-fixture",before,"0".repeat(before.length)],{tempRoot:processTemp});
  // Half the tracked files are order history and archives no fixture path reads; checking them out twice per fixture was most
  // of these tests' wall clock. Engine-tree identity reads git objects, so a sparse working tree leaves it unchanged.
  git(destination,["sparse-checkout","set","--no-cone",...FIXTURE_SPARSE_PATTERNS],{tempRoot:processTemp});
  git(destination,["checkout","w358-fixture"],{tempRoot:processTemp});
  requireCondition(git(destination,["rev-parse","HEAD"],{tempRoot:processTemp})===before,"fixture checkout differs from captured source HEAD");
  git(destination,["config","user.name","Fixture"],{tempRoot:processTemp});
  git(destination,["config","user.email","fixture@example.invalid"],{tempRoot:processTemp});
  return before;
}

function makeSnapshot(engineRoot,target,testClock){
  const read=relative=>fs.readFileSync(path.join(engineRoot,relative));
  const registryBytes=read("build/config/provider_registry.json"),contractsBytes=read("build/config/provider_contracts.json"),docsBytes=read("build/config/provider_docs_audit.json"),policyBytes=read("build/config/provider_qualification_policy.json");
  const registry=JSON.parse(registryBytes.toString("utf8")),contracts=JSON.parse(contractsBytes.toString("utf8")),docs=JSON.parse(docsBytes.toString("utf8"));
  const inventory=inventoryBindings(registry,contracts),receiptHashes=[],receipts=new Map();
  for(const {providerId} of inventory){
    const relative=`plan/orders/W287/receipts/${providerId}.live.receipt.json`,file=path.join(engineRoot,relative),channelFile=path.join(path.dirname(engineRoot),"channels","fixture",relative),sourceFile=path.join(repoRoot,relative);
    const present=fs.existsSync(file);
    requireCondition(fs.existsSync(channelFile)===present&&fs.existsSync(sourceFile)===present,`${providerId} receipt presence differs among fixture clones and source`);
    if(!present){receiptHashes.push({providerId,hash:null});continue;}
    const bytes=fs.readFileSync(file);equalBytes(bytes,fs.readFileSync(channelFile),`${providerId} receipt differs between engine and channel clones`);equalBytes(bytes,fs.readFileSync(sourceFile),`${providerId} receipt differs from source input`);
    receiptHashes.push({providerId,hash:hashBytes(bytes)});receipts.set(providerId,{bytes,receipt:JSON.parse(bytes.toString("utf8"))});
  }
  receiptHashes.sort((a,b)=>a.providerId.localeCompare(b.providerId));
  const eligible=[];
  for(const providerId of expectedEligible){
    const binding=inventory.find(row=>row.providerId===providerId),contract=contracts.providers?.[providerId]?.contract,audit=docs.providers?.[providerId],receipt=receipts.get(providerId);
    requireCondition(binding?.contractHash!==null&&contract&&audit?.status==="healthy"&&receipt,`${providerId} committed qualification inputs are unavailable`);
    requireCondition(validateProviderContract(contract).ok,`${providerId} committed contract is invalid`);
    requireCondition(contract.routeState==="QUALIFIED"&&contract.costPolicy?.billingClass==="free"&&contract.costPolicy?.incrementalCostUsd===0&&contract.costPolicy?.currency==="USD"&&contract.costPolicy?.evidenceRef,`${providerId} contract is not a free qualified route`);
    eligible.push({providerId,binding,contract,audit,bytes:receipt.bytes,receipt:receipt.receipt});
  }
  const start=Math.max(...eligible.flatMap(row=>[Date.parse(row.receipt.recordedAt),Date.parse(row.audit.verifiedAt),Date.parse(row.contract.queryLimitEvidence?.reviewedAt)]));
  const end=Math.min(...eligible.map(row=>Date.parse(row.receipt.recordedAt)+14_400_000));
  requireCondition(Number.isFinite(start)&&start<end,"committed receipts and documentation have no common four-hour qualification interval");
  const clock=start+Math.floor((end-start)/2);
  for(const row of eligible)requireCondition(validateQualificationReceipt({receipt:row.receipt,contract:row.contract,now:clock}).ok,`${row.providerId} receipt does not validate at the shared fixture clock`);
  const docsHash=hashBytes(docsBytes),eligibleSet=new Set(expectedEligible),rows=[];
  for(const binding of inventory){
    if(binding.contractHash===null){rows.push({providerId:binding.providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"});continue;}
    const row=eligible.find(item=>item.providerId===binding.providerId);
    if(!row||!eligibleSet.has(binding.providerId)){rows.push({providerId:binding.providerId,status:"absent",contractHash:binding.contractHash,reason:"missing"});continue;}
    const observed=Date.parse(row.receipt.recordedAt);
    rows.push({providerId:binding.providerId,status:"qualified",contractHash:binding.contractHash,receiptHash:hashBytes(row.bytes),docsHash,requestHash:row.receipt.requestHash,responseHash:row.receipt.responseHash,observedAt:new Date(observed).toISOString(),expiresAt:new Date(observed+14_400_000).toISOString()});
  }
  const missing=rows.filter(row=>row.contractHash===null).map(row=>row.providerId).sort();
  requireCondition(JSON.stringify(missing)===JSON.stringify(unavailableIds),`unavailable contract inventory differs: ${missing.join(", ")}`);
  const tree=computeEngineTreeHash(engineRoot,"HEAD").hash;
  const snapshot={schemaVersion:2,sourceKind:"W287",target,generation:0,predecessor:{generation:null,digest:null,adoptionDigest:null},inventoryHash:hashBytes(Buffer.from(JSON.stringify(inventory))),
    sourceHashes:{registry:hashBytes(registryBytes),contracts:hashBytes(contractsBytes),docs:docsHash,receipts:hashBytes(Buffer.from(JSON.stringify(receiptHashes)))},policyHash:hashBytes(policyBytes),validatorEngineTreeHash:tree,issuedAt:new Date(clock).toISOString(),rows};
  return {snapshot,bytes:snapshotBytes(snapshot),testClock:clock,tree,inventory,registryBytes,contractsBytes,docsBytes,policyBytes};
}

function buildRelease(engineRoot,sourceHead,projectionBytes,snapshot,tree,processTemp){
  const binding=qualificationBinding(snapshot,projectionBytes),projectionPath="build/audit/provider_qualification_release.json";
  write(engineRoot,projectionPath,projectionBytes);
  git(engineRoot,["add","-f","--",projectionPath],{tempRoot:processTemp});
  git(engineRoot,["commit","-m","install fixture qualification projection","--",projectionPath],{tempRoot:processTemp});
  const tagName=`engine-release-${tree}-${binding.projectionDigest}`,releaseFile=`build/releases/${tree}.${binding.projectionDigest}.json`,releaseIdentityHash=sha256({engineTreeHash:tree,projectionDigest:binding.projectionDigest});
  const suites=[["critical",1],["all",1]].map(([mode,outputLineCount])=>({mode,status:"passed",failed:0,outputSha256:sha256(`${mode}:fixture-pass`),outputLineCount}));
  suites.push({mode:"stress",status:"not-required",failed:0,reason:"no protected stress inputs changed",changedPaths:[]});
  const base=createProtectedValidationEvidence({sourceCommit:sourceHead,engineTreeHash:tree,protectedFiles:hashGateFiles(engineRoot),suites,stressRequired:false,changedPaths:[],qualificationProjectionBytes:projectionBytes,qualificationBinding:binding,generatedAt:new Date(snapshot.issuedAt).toISOString()});
  const release={...base,releaseRecordVersion:1,engineFileCount:computeEngineTreeHash(engineRoot,"HEAD").fileCount,branch:git(engineRoot,["branch","--show-current"],{tempRoot:processTemp}),tagName,tagCommand:`git tag -a ${tagName}`,releaseIdentityHash,releaseFile};
  write(engineRoot,releaseFile,JSON.stringify(release,null,2)+"\n");
  git(engineRoot,["add","-f","--",releaseFile],{tempRoot:processTemp});
  git(engineRoot,["commit","-m","record fixture qualification release evidence","--",releaseFile],{tempRoot:processTemp});
  git(engineRoot,["tag","-a",tagName,"-m",`engineTreeHash=${tree}`,"-m",`qualificationProjectionDigest=${binding.projectionDigest}`],{tempRoot:processTemp});
  return {release:{...release,qualificationBinding:binding},binding,tagName,releaseFile,releaseIdentityHash};
}

function seedLineage(channelRoot,release,tagCommit,target,processTemp){
  const identity=acceptedQualificationIdentity({binding:release.qualificationBinding,releaseEvidence:release});
  const acceptedDigest=acceptedQualificationIdentityDigest(identity);
  const body={schemaVersion:1,sequence:0,target,generation:0,acceptedIdentity:identity,acceptedIdentityDigest:acceptedDigest,previousEntryDigest:null,
    releaseEvidence:{releaseIdentityHash:release.releaseIdentityHash,tag:release.tagName,peeledCommit:tagCommit,evidencePath:release.releaseFile,projectionPath:"build/audit/provider_qualification_release.json"}};
  const row={...body,entryDigest:qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1",body)},ledgerBytes=Buffer.concat([canonicalQualificationBytes(row),Buffer.from("\n")]);
  write(channelRoot,`research/channel/provider-qualification/${target.episodeId}/lineage.jsonl`,ledgerBytes);
  const anchor={schemaVersion:1,target,sequence:0,entryDigest:row.entryDigest,acceptedIdentityDigest:acceptedDigest,ledgerByteLength:ledgerBytes.length,ledgerSha256:exactDigest(ledgerBytes)};
  const anchorBytes=Buffer.concat([Buffer.from("wassup-doc:provider-qualification-anchor:v1\n"),canonicalQualificationBytes(anchor),Buffer.from("\n")]);
  const oid=git(channelRoot,["hash-object","-w","--stdin"],{input:anchorBytes,tempRoot:processTemp});
  git(channelRoot,["update-ref",`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`,oid,"0".repeat(oid.length)],{tempRoot:processTemp});
  commit(channelRoot,"seed fixture qualification lineage",processTemp);
  write(channelRoot,"build/runtime/engine_release_adoption.json",JSON.stringify({qualificationBinding:release.qualificationBinding,releaseIdentityHash:release.releaseIdentityHash,highestAcceptedQualificationGeneration:0,acceptedIdentityDigest:acceptedDigest})+"\n");
  return {identity,acceptedDigest};
}

// A killed test run never reaches cleanup(); its 1-4 GB container stayed in .tmp (2026-10-26: 4.9 GB from 10-22). Containers
// older than any test run are removed under the same scope checks as cleanup(): direct child of .tmp, not a link, own prefix.
const STALE_CONTAINER_MS=12*60*60*1000;
function sweepStaleContainers(tmpRoot){
  for(const name of fs.readdirSync(tmpRoot)){
    if(!name.startsWith("w358-adopted-"))continue;
    const candidate=path.join(tmpRoot,name),stat=fs.lstatSync(candidate);
    if(stat.isSymbolicLink()||!stat.isDirectory()||performance.timeOrigin+performance.now()-stat.mtimeMs<STALE_CONTAINER_MS)continue; // real clock: tests mock Date.now
    if(path.dirname(fs.realpathSync.native(candidate))!==tmpRoot)continue;
    fs.rmSync(candidate,{recursive:true,force:true});
  }
}

export function createAdoptedProviderChannelFixture({seedLineage:shouldSeedLineage=true}={}){
  const tmpPath=path.join(repoRoot,".tmp");fs.mkdirSync(tmpPath,{recursive:true});
  const canonicalRepo=fs.realpathSync.native(repoRoot),tmpRoot=fs.realpathSync.native(tmpPath);
  requireCondition(path.dirname(tmpRoot)===canonicalRepo,"W383 .tmp is not a direct child of its canonical repository root");
  sweepStaleContainers(tmpRoot);
  const containerRoot=fs.mkdtempSync(path.join(tmpRoot,"w358-adopted-")),canonicalContainer=fs.realpathSync.native(containerRoot);
  requireCondition(path.dirname(canonicalContainer)===tmpRoot&&path.basename(canonicalContainer).startsWith("w358-adopted-"),"fixture container escaped its approved W383 .tmp location");
  const processTemp=path.join(canonicalContainer,"process-temp");fs.mkdirSync(processTemp,{recursive:true});
  let cleaned=false;
  const cleanup=()=>{
    if(cleaned)return;
    const stat=fs.lstatSync(containerRoot);
    requireCondition(!stat.isSymbolicLink(),"fixture cleanup refuses a linked container root");
    requireCondition(fs.realpathSync.native(containerRoot)===canonicalContainer,"fixture container identity changed before cleanup");
    requireCondition(path.dirname(canonicalContainer)===tmpRoot&&path.basename(canonicalContainer).startsWith("w358-adopted-"),"fixture container is outside approved cleanup scope");
    fs.rmSync(containerRoot,{recursive:true,force:true});cleaned=true;
  };
  try{
    const engineRoot=path.join(canonicalContainer,"engine"),channelRoot=path.join(canonicalContainer,"channels","fixture");
    fs.mkdirSync(path.dirname(channelRoot),{recursive:true});
    let sourceHead=cloneAtCapturedSource({canonicalRepo,destination:engineRoot,processTemp});
    const channelSourceHead=cloneAtCapturedSource({canonicalRepo,destination:channelRoot,processTemp});
    requireCondition(channelSourceHead===sourceHead,"engine and channel fixture clones do not share captured source HEAD");
    // Clones check out committed HEAD; a candidate tree (lane verify, preship) carries uncommitted qualification inputs.
    // Overlay the working-tree bytes as one engine commit and move the channel to that same commit, so both clones share
    // history and the fixture always qualifies the source under test.
    const changed=qualificationInputs.filter(relative=>!fs.readFileSync(path.join(engineRoot,relative)).equals(fs.readFileSync(path.join(repoRoot,relative))));
    if(changed.length){
      for(const relative of changed)fs.copyFileSync(path.join(repoRoot,relative),path.join(engineRoot,relative));
      sourceHead=commit(engineRoot,"overlay working-tree qualification inputs",processTemp);
      git(channelRoot,["fetch","--no-tags","--",engineRoot,"refs/heads/w358-fixture"],{tempRoot:processTemp});
      git(channelRoot,["reset","--hard",sourceHead],{tempRoot:processTemp});
      requireCondition(git(channelRoot,["rev-parse","HEAD"],{tempRoot:processTemp})===sourceHead,"channel fixture clone did not follow the overlay commit");
    }
    const target={slug:"fixture",episodeId:"EP001"};
    const engineFiles=new Map(qualificationInputs.map(relative=>[relative,fs.readFileSync(path.join(engineRoot,relative))]));
    const channelFiles=new Map(qualificationInputs.map(relative=>[relative,fs.readFileSync(path.join(channelRoot,relative))]));
    for(const relative of qualificationInputs){equalBytes(engineFiles.get(relative),channelFiles.get(relative),`fixture clones differ at ${relative}`);equalBytes(engineFiles.get(relative),fs.readFileSync(path.join(repoRoot,relative)),`fixture source input differs at ${relative}`);}
    const built=makeSnapshot(engineRoot,target,Date.now()),releaseInfo=buildRelease(engineRoot,sourceHead,built.bytes,built.snapshot,built.tree,processTemp);
    git(channelRoot,["fetch","--no-tags",engineRoot,`refs/tags/${releaseInfo.tagName}:refs/tags/${releaseInfo.tagName}`],{tempRoot:processTemp});
    git(channelRoot,["merge","--ff-only",releaseInfo.tagName],{tempRoot:processTemp});
    const registryFile=writeRegistry(engineRoot,{engine:{root:engineRoot},channels:{fixture:{slug:"fixture",root:channelRoot,engineRoot,branch:"w358-fixture"}}});
    requireCondition(path.resolve(registryFile)===path.join(canonicalContainer,"channels","registry.json"),"fixture registry was written outside the container layout");
    write(channelRoot,"build/channel_project.json",JSON.stringify({schemaVersion:1,slug:target.slug,engineRoot},null,2)+"\n");
    write(channelRoot,"build/production_mode.json",JSON.stringify({episode:target.episodeId},null,2)+"\n");
    commit(channelRoot,"install synthetic channel identity",processTemp);
    const taggedCommit=git(channelRoot,["rev-parse",`${releaseInfo.tagName}^{commit}`],{tempRoot:processTemp});
    const seeded=shouldSeedLineage?seedLineage(channelRoot,releaseInfo.release,taggedCommit,target,processTemp):null;
    const resolved=resolveQualificationTarget({engineRoot,targetRoot:channelRoot,targetSlug:target.slug,targetEpisode:target.episodeId});
    requireCondition(resolved.root===fs.realpathSync.native(channelRoot)&&resolved.target.slug===target.slug&&resolved.target.episodeId===target.episodeId,"fixture target resolution disagrees with the registered channel");
    if(shouldSeedLineage){
      const predecessor=readQualificationPredecessor({root:channelRoot,target});
      const adopted=readAdoptedProviderQualification({root:channelRoot,episodeId:target.episodeId,now:built.testClock});
      requireCondition(predecessor.generation===adopted.binding.generation&&predecessor.digest===adopted.binding.projectionDigest&&predecessor.adoptionDigest===adopted.acceptedIdentityDigest,"fixture predecessor differs from adopted lineage");
      requireCondition(adopted.acceptedIdentityDigest===seeded.acceptedDigest,"fixture accepted identity digest differs from anchored lineage");
    }
    const clockFile=path.join(canonicalContainer,"clock.mjs");write(canonicalContainer,"clock.mjs",`Date.now = () => ${built.testClock};\n`);
    return {containerRoot:canonicalContainer,engineRoot,channelRoot,target,testClock:built.testClock,snapshot:built.snapshot,release:releaseInfo.release,acceptedIdentityDigest:seeded?.acceptedDigest??null,clockFile,processTemp,cleanup};
  }catch(error){try{cleanup();}catch(cleanupError){error.cleanupError=cleanupError.message;}throw error;}
}
