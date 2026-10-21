#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {validateQualificationReceiptEvidence} from "./lib/provider_qualification_evidence.mjs";
import {contractHash,validateProviderContract} from "./lib/provider_contracts.mjs";
import {inventoryBindings, loadQualificationPolicy, makeQualificationSuccessor, snapshotBytes, validateProviderQualificationSnapshot, resolveQualificationTarget, readQualificationPredecessor, readAdoptedProviderQualification, readQualificationLineage, currentProviderCredentialFingerprints, receiptReuseWindow, RECEIPT_IDENTITY_SUFFIX, VALIDATE_ONCE_CEILING_MS} from "./lib/provider_qualification_release.mjs";
import {providerAdapterFingerprint} from "./lib/provider_clients.mjs";
import {validateProtectedContextQualification} from "./lib/provider_protected_context.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const args = process.argv.slice(2);
const value = key => { const i=args.indexOf(key); return i<0?null:args[i+1]; };
export const GENESIS_PREDECESSOR = Object.freeze({generation: null, digest: null, adoptionDigest: null});
export function assertQualificationLineageAbsent({root, target} = {}) {
  try { readQualificationLineage({root, target}); }
  catch (error) { if (error?.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED") return true; throw error; }
  throw Object.assign(new Error("qualification lineage already exists for this target; genesis export is refused"), {code: "QUALIFICATION_GENESIS_REFUSED"});
}
export function validateGenesisProjection(snapshot, {target} = {}) {
  const errors = [];
  const check = validateProviderQualificationSnapshot(snapshot, {target, allowExpired: true});
  if (!check.ok) {
    errors.push(`genesis projection fails snapshot validation: ${check.errors.join("; ")}`);
    return {ok: false, errors};
  }
  if (snapshot.schemaVersion !== 3) errors.push("genesis projection schemaVersion must be 3");
  if (snapshot.generation !== 0) errors.push("genesis projection generation must be 0");
  const predecessor = snapshot.predecessor;
  if (!predecessor || Object.keys(predecessor).length !== 3 || predecessor.generation !== null || predecessor.digest !== null || predecessor.adoptionDigest !== null) errors.push("genesis projection predecessor must be null");
  const ids = (Array.isArray(snapshot.rows) ? snapshot.rows : []).filter(row => row?.status === "qualified").map(row => row.providerId).sort();
  if (ids.length) errors.push(`genesis projection must not qualify any provider: ${ids.join(", ")}`);
  return {ok: errors.length === 0, errors};
}
export function exportProviderQualification({root=process.cwd(),engineRoot=root,sourceRoot,sourceReceipts,targetRoot,targetSlug,targetEpisode,predecessorFile=null,outputFile,genesis=false}={}) {
  if(!sourceRoot||(!genesis&&!sourceReceipts)||!targetSlug||!/^EP\d{3}$/.test(targetEpisode||"")||!targetRoot||!outputFile) throw new Error("explicit source, registered target root and output are required");
  if(path.resolve(outputFile)!==path.resolve(root,"build/audit/provider_qualification_release.json"))throw new Error("qualification output must be the canonical release projection path");
  if(genesis&&predecessorFile)throw Object.assign(new Error("genesis export takes no predecessor file"),{code:"QUALIFICATION_GENESIS_REFUSED"});
  fs.rmSync(outputFile,{force:true});
  const resolved=resolveQualificationTarget({engineRoot,targetRoot,targetSlug,targetEpisode});
  const read=file=>{const bytes=fs.readFileSync(file);return {value:JSON.parse(bytes.toString("utf8")),bytes};};
  if(genesis){
    assertQualificationLineageAbsent({root:resolved.root,target:resolved.target});
    const policy=loadQualificationPolicy(root),registryFile=path.join(sourceRoot,"build/config/provider_registry.json"),contractsFile=path.join(sourceRoot,"build/config/provider_contracts.json"),docsFile=path.join(sourceRoot,"build/config/provider_docs_audit.json"),registrySource=read(registryFile),contractsSource=read(contractsFile),docsSource=read(docsFile),registry=registrySource.value,contracts=contractsSource.value,docs=docsSource.value;
    const inventory=inventoryBindings(registry,contracts),rows=inventory.map(binding=>binding.contractHash===null?{providerId:binding.providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"}:{providerId:binding.providerId,status:"unqualified",contractHash:binding.contractHash,reason:"unqualified"});
    for(const [file,expected] of [[registryFile,sha(registrySource.bytes)],[contractsFile,sha(contractsSource.bytes)],[docsFile,sha(docsSource.bytes)]])if(sha(fs.readFileSync(file))!==expected)throw new Error("director W287 source changed during qualification export; retry from a coherent snapshot");
    const now=Date.now(),snapshot={schemaVersion:3,sourceKind:"W287",target:resolved.target,generation:0,predecessor:{...GENESIS_PREDECESSOR},inventoryHash:sha(Buffer.from(JSON.stringify(inventory))),sourceHashes:{registry:sha(registrySource.bytes),contracts:sha(contractsSource.bytes),docs:sha(docsSource.bytes),receipts:sha(Buffer.from(JSON.stringify([])))},policyHash:sha(fs.readFileSync(path.join(root,"build/config/provider_qualification_policy.json"))),validatorEngineTreeHash:computeEngineTreeHash(root).hash,issuedAt:new Date(now).toISOString(),rows};
    const check=validateProviderQualificationSnapshot(snapshot,{now,allowExpired:true});if(!check.ok)throw new Error(check.errors.join("; "));
    const result=validateGenesisProjection(snapshot,{target:resolved.target});if(!result.ok)throw Object.assign(new Error(result.errors.join("; ")),{code:"QUALIFICATION_GENESIS_INVALID"});
    assertQualificationLineageAbsent({root:resolved.root,target:resolved.target});
    const again=resolveQualificationTarget({engineRoot,targetRoot,targetSlug,targetEpisode});
    if(again.registryIdentityDigest!==resolved.registryIdentityDigest)throw Object.assign(new Error("qualification target lineage or registry changed during export"),{code:"QUALIFICATION_CONFLICT"});
    const bytes=snapshotBytes(snapshot),tmp=`${outputFile}.${process.pid}.tmp`;fs.mkdirSync(path.dirname(outputFile),{recursive:true});fs.writeFileSync(tmp,bytes,{flag:"wx"});fs.renameSync(tmp,outputFile);
    const reuse=providerPreflightReuseIdentity({root,step:"qualification-export",providerId:`${targetSlug}-${targetEpisode}`,credentialFingerprint:sha(JSON.stringify([...currentProviderCredentialFingerprints({root:sourceRoot,registry}).entries()].sort())),route:"qualification-export",adapter:"export-provider-qualification-v1",validatorFiles:["build/tools/export_provider_qualification.mjs","build/tools/lib/provider_qualification_release.mjs"],inputs:{genesis:true,target:resolved.target,engineTreeHash:snapshot.validatorEngineTreeHash,registryHash:snapshot.sourceHashes.registry,contractsHash:snapshot.sourceHashes.contracts,docsHash:snapshot.sourceHashes.docs,policyHash:snapshot.policyHash}});recordProviderReuse({root,identity:reuse,outcome:"ran"});return snapshot;
  }
  const prior=readQualificationPredecessor({root:resolved.root,target:resolved.target});
  if(prior.registryIdentityDigest&&prior.registryIdentityDigest!==resolved.registryIdentityDigest)throw Object.assign(new Error("qualification target registry identity changed"),{code:"QUALIFICATION_CONFLICT"});
  if(predecessorFile){const allowed=path.resolve(resolved.root,"build/runtime/engine_release_adoption.json");if(path.resolve(predecessorFile)!==allowed)throw new Error("external predecessor paths are not qualification authority");if(fs.existsSync(allowed)){const cache=JSON.parse(fs.readFileSync(allowed,"utf8"));if(cache.acceptedIdentityDigest!==prior.adoptionDigest||cache.qualificationBinding?.projectionDigest!==prior.digest||cache.highestAcceptedQualificationGeneration!==prior.generation)throw Object.assign(new Error("runtime adoption cache differs from authenticated qualification lineage"),{code:"QUALIFICATION_LINEAGE_CORRUPT"});}}
  if(prior.identity!==null)readAdoptedProviderQualification({root:resolved.root,episodeId:targetEpisode});
  const initialAnchor=prior.anchorOid,initialRegistry=resolved.registryIdentityDigest;
  const policy=loadQualificationPolicy(root),registryFile=path.join(sourceRoot,"build/config/provider_registry.json"),contractsFile=path.join(sourceRoot,"build/config/provider_contracts.json"),docsFile=path.join(sourceRoot,"build/config/provider_docs_audit.json"),registrySource=read(registryFile),contractsSource=read(contractsFile),docsSource=read(docsFile),registry=registrySource.value,contracts=contractsSource.value,docs=docsSource.value;
  const now=Date.now();
  const fingerprints=currentProviderCredentialFingerprints({root:sourceRoot,registry}),identityByteHashes=[];
  const inventory=inventoryBindings(registry,contracts),rows=[],receiptByteHashes=[];
  for(const binding of inventory){
    const providerId=binding.providerId,contract=contracts.providers?.[providerId]?.contract,audit=docs.providers?.[providerId];
    const receiptPath=path.join(sourceReceipts,`${providerId}.live.receipt.json`);let receipt=null,receiptBytes=null,receiptStatus=fs.existsSync(receiptPath)?"invalid":"absent";
    if(!fs.existsSync(receiptPath))receiptByteHashes.push({providerId,hash:null});
    try{receiptBytes=fs.readFileSync(receiptPath);receiptByteHashes.push({providerId,hash:sha(receiptBytes)});receipt=JSON.parse(receiptBytes.toString("utf8"));receiptStatus="present";}catch{}
    const identityFile=path.join(sourceReceipts,`${providerId}${RECEIPT_IDENTITY_SUFFIX}`);identityByteHashes.push({file:identityFile,hash:fs.existsSync(identityFile)?sha(fs.readFileSync(identityFile)):null});
    const reuse=receiptBytes&&receipt?receiptReuseWindow({receiptsDir:sourceReceipts,providerId,receiptBytes,receipt,currentCredentialFingerprint:fingerprints.get(providerId)??null}):{maxAgeMs:policy.maximumAgeSeconds*1000,credentialFingerprint:null,reason:"identity-absent"};
    const source=receipt;
    const sourceHash=receiptBytes&&sha(receiptBytes);
    if(binding.contractHash===null){rows.push({providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"});continue;}
    const contractValidation=validateProviderContract(contract);
    if(!contractValidation.ok){rows.push({providerId,status:"invalid",contractHash:binding.contractHash,reason:"invalid"});continue;}
    const auditHash=sha(docsSource.bytes);
    const limit=contract?.queryLimitEvidence,docsCurrent=audit?.status==="healthy"&&audit.docsUrls?.includes(contract?.costPolicy?.evidenceRef)&&audit.docsUrls?.includes(limit?.evidenceRef)&&audit.sourceHashes?.some(x=>x.url===limit?.evidenceRef&&x.sha256===limit?.sourceSha256&&x.status==="fetched")&&Number.isFinite(Date.parse(audit.verifiedAt))&&Date.parse(audit.verifiedAt)<=now&&Number.isFinite(Date.parse(limit?.reviewedAt))&&Date.parse(limit.reviewedAt)<=now;
    const adapterFingerprint=(()=>{try{return providerAdapterFingerprint(providerId);}catch{return null;}})();
    const benchmarkFile=path.join(root,"build/tools/fixtures/protected_context_benchmark_v1.json");
    const benchmarkHash=fs.existsSync(benchmarkFile)?sha(fs.readFileSync(benchmarkFile)):null;
    const receiptEvidence=validateQualificationReceiptEvidence({receipt,contract,now,adapterFingerprint,benchmarkHash});
    const validation=receiptEvidence.baseline;
    const observation=Date.parse(receipt?.recordedAt||receipt?.probedAt||receipt?.createdAt);
    const valid=docsCurrent&&validation.ok&&contractValidation.ok&&receipt?.probeType==="live"&&receipt?.verdict==="PASS"&&contract?.routeState==="QUALIFIED"&&contract.costPolicy?.billingClass==="free"&&contract.costPolicy?.incrementalCostUsd===0&&contract.costPolicy?.currency==="USD"&&!!contract.costPolicy?.evidenceRef&&Number.isFinite(observation)&&observation<=now;
    const age=valid?now-observation:Infinity;
    const expired=valid&&age>=reuse.maxAgeMs;
    const receiptReuse=providerPreflightReuseIdentity({root,step:expired?"provider-qualification:refused:expired":"provider-qualification-receipt",providerId,credentialFingerprint:fingerprints.get(providerId)||null,route:contract?.routeState||null,adapter:adapterFingerprint,validatorFiles:["build/tools/export_provider_qualification.mjs","build/tools/lib/provider_qualification_evidence.mjs","build/tools/lib/provider_qualification_release.mjs"],inputs:{receiptHash:sourceHash,contractHash:binding.contractHash,docsHash:sha(docsSource.bytes),policyHash:sha(fs.readFileSync(path.join(root,"build/config/provider_qualification_policy.json")))}});
    recordProviderReuse({root,identity:receiptReuse,outcome:expired?"refused":valid?"ran":"miss",missReason:"qualification-evidence-invalid"});
    if(valid&&age<reuse.maxAgeMs){
      const cap=receiptEvidence.capability;
      const protectedContext=cap.ok&&receipt.protectedContextQualification?.probeType==="live"&&receipt.protectedContextQualification?.verdict==="PASS"?receipt.protectedContextQualification:null;
      rows.push({providerId,status:"qualified",contractHash:binding.contractHash,receiptHash:sourceHash,docsHash:auditHash,requestHash:receipt.requestHash,responseHash:receipt.responseHash,observedAt:new Date(observation).toISOString(),expiresAt:new Date(observation+(reuse.credentialFingerprint?VALIDATE_ONCE_CEILING_MS:policy.maximumAgeSeconds*1000)).toISOString(),protectedContext,credentialFingerprint:reuse.credentialFingerprint});
    }else{
      const missing=receiptStatus==="absent",expired=valid,sourceIncomplete=!docsCurrent;
      rows.push({providerId,status:missing?"absent":expired?"stale":sourceIncomplete?"invalid":validation.ok?"unqualified":"invalid",contractHash:binding.contractHash,reason:missing?"missing":expired?"expired":sourceIncomplete?"source-incomplete":validation.ok?"unqualified":"invalid"});
    }
  }
  const inventoryHash=sha(Buffer.from(JSON.stringify(inventory)));
  receiptByteHashes.sort((a,b)=>a.providerId.localeCompare(b.providerId));
  for(const [file,expected] of [[registryFile,sha(registrySource.bytes)],[contractsFile,sha(contractsSource.bytes)],[docsFile,sha(docsSource.bytes)]]) if(sha(fs.readFileSync(file))!==expected) throw new Error("director W287 source changed during qualification export; retry from a coherent snapshot");
  for(const {providerId,hash} of receiptByteHashes){const file=path.join(sourceReceipts,`${providerId}.live.receipt.json`);if(hash===null?fs.existsSync(file):!fs.existsSync(file)||sha(fs.readFileSync(file))!==hash)throw new Error("director W287 receipt changed during qualification export; retry from a coherent snapshot");}
  for(const {file,hash} of identityByteHashes)if(hash===null?fs.existsSync(file):!fs.existsSync(file)||sha(fs.readFileSync(file))!==hash)throw new Error("director W287 receipt identity changed during qualification export; retry from a coherent snapshot");
  const base={schemaVersion:4,sourceKind:"W287",target:resolved.target,generation:0,predecessor:{generation:null,digest:null,adoptionDigest:null},inventoryHash,sourceHashes:{registry:sha(registrySource.bytes),contracts:sha(contractsSource.bytes),docs:sha(docsSource.bytes),receipts:sha(Buffer.from(JSON.stringify(receiptByteHashes)))},policyHash:sha(fs.readFileSync(path.join(root,"build/config/provider_qualification_policy.json"))),validatorEngineTreeHash:computeEngineTreeHash(root).hash,issuedAt:new Date(now).toISOString(),rows};
  const predecessor={generation:prior.generation,digest:prior.digest,adoptionDigest:prior.adoptionDigest};
  const snapshot=makeQualificationSuccessor({snapshot:base,predecessor,target:base.target});
  const check=validateProviderQualificationSnapshot(snapshot,{now,allowExpired:true});if(!check.ok)throw new Error(check.errors.join("; "));
  const bytes=snapshotBytes(snapshot),latest=readQualificationPredecessor({root:resolved.root,target:resolved.target}),again=resolveQualificationTarget({engineRoot,targetRoot,targetSlug,targetEpisode});
  if(latest.anchorOid!==initialAnchor||again.registryIdentityDigest!==initialRegistry)throw Object.assign(new Error("qualification target lineage or registry changed during export"),{code:"QUALIFICATION_CONFLICT"});
  // A re-export whose content equals the installed projection except issuedAt keeps the installed bytes: issuedAt alone must not
  // change the release identity (2026-10-21: one timestamp re-ran a 28-minute engine:release for an unchanged engine).
  if(!sameProjectionExceptIssuedAt(outputFile,snapshot)){
  const tmp=`${outputFile}.${process.pid}.tmp`;fs.mkdirSync(path.dirname(outputFile),{recursive:true});fs.writeFileSync(tmp,bytes,{flag:"wx"});fs.renameSync(tmp,outputFile);
  }
  const reuse=providerPreflightReuseIdentity({root,step:"qualification-export",providerId:`${targetSlug}-${targetEpisode}`,credentialFingerprint:sha(JSON.stringify([...fingerprints].sort())),route:"qualification-export",adapter:"export-provider-qualification-v1",validatorFiles:["build/tools/export_provider_qualification.mjs","build/tools/lib/provider_qualification_release.mjs"],inputs:{target:resolved.target,engineTreeHash:snapshot.validatorEngineTreeHash,registryHash:snapshot.sourceHashes.registry,contractsHash:snapshot.sourceHashes.contracts,docsHash:snapshot.sourceHashes.docs,policyHash:snapshot.policyHash,receiptsHash:snapshot.sourceHashes.receipts}});recordProviderReuse({root,identity:reuse,outcome:"ran"});return snapshot;
}
export function sameProjectionExceptIssuedAt(file,snapshot){
  let bytes,installed;try{bytes=fs.readFileSync(file);installed=JSON.parse(bytes.toString("utf8"));}catch{return false;}
  if(!installed||typeof installed!=="object"||Array.isArray(installed)||!Number.isFinite(Date.parse(installed.issuedAt)))return false;
  return snapshotBytes({...snapshot,issuedAt:installed.issuedAt}).equals(bytes);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))try{if(args.includes("--genesis")&&args[args.indexOf("--genesis")+1]&&!args[args.indexOf("--genesis")+1].startsWith("--"))throw Object.assign(new Error("genesis flag takes no value"),{code:"QUALIFICATION_GENESIS_REFUSED"});exportProviderQualification({root:process.cwd(),engineRoot:value("--engine-root"),sourceRoot:value("--source-root"),sourceReceipts:value("--source-receipts"),targetRoot:value("--target-root"),targetSlug:value("--target-slug"),targetEpisode:value("--target-episode"),predecessorFile:value("--predecessor"),genesis:args.includes("--genesis"),outputFile:value("--output")});}catch(error){console.error(`qualification export refused: ${error.code||"ERROR"}: ${error.message}`);process.exitCode=1;}
