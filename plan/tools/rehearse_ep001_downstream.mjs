#!/usr/bin/env node
// Contained EP001 downstream rehearsal. Every output is synthetic and stays in scratch.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createContainedCopy,installNetworkGuard,runStageInProcess} from "./offline_p00_p13_rehearsal.mjs";
import {buildCandidateCheckContext,runCandidateChecks,validateCandidateCheck} from "../../build/tools/lib/candidate_checks.mjs";
import {buildPCheckedPair} from "../../build/tools/lib/p_candidate_evidence.mjs";
import {candidateDataKinds,treatmentDataSatisfied} from "../../build/tools/lib/treatment_data.mjs";
import {createArtifactManifest} from "../../build/tools/lib/artifact_manifest.mjs";
import {commitPStage,validatePStageReceipt} from "../../build/tools/lib/p_stage_runtime.mjs";
import {sealDataValueRow,sealDataValueSet} from "../../build/tools/lib/p_data_values.mjs";
import {loadFallbackLadderPolicy,planLadder} from "../../build/tools/lib/fallback_ladder.mjs";
import {assessP00Currency} from "../../build/tools/lib/p00_context.mjs";
import {canonicalizeForHash} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {makeLunaReceipt} from "../../build/tools/fixtures/p_luna_transport_fixture.mjs";

const engineRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const liveRoot=path.resolve(engineRoot,"../../../channels/titanic-works");
const scratchRoot=path.join(engineRoot,".tmp/w624-rehearsal");
const prefix="run-v1-ff3d1146";
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest("hex");
const require=createRequire(import.meta.url);
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n");};
const receiptPath=(root,episode,stage)=>path.join(root,"build/runtime/pipeline",episode,"receipts",`${stage}.json`);
const rolePayload=(root,receipt,role)=>read(path.join(root,receipt.outputs.find(row=>row.role===role).path));
const taggedHash=value=>`sha256:${hash(typeof value==="string"?value:canonicalizeForHash(value))}`;
function syntheticP07Services({copyRoot,episode,runId,responses}){
  const policy=rolePayload(copyRoot,read(receiptPath(copyRoot,episode,"P00")),"policy");
  let serial=0;
  const makeEditorial=(request,decision)=>{
    const text=JSON.stringify(decision),id=++serial,taskName=request.task,now=new Date().toISOString(),requestId=`w624-editorial-${id}`,responseId=`w624-editorial-response-${id}`,sessionId=`w624-editorial-session-${id}`,budgetReservationId=`w624-synthetic-budget-${id}`;
    const attempt={attemptId:`w624-attempt-${id}`,provider:"claude-local",transport:"claude-desktop-session",model:"claude-opus-5-5",accountId:null,status:"completed",code:null,nextEligibleAt:null,requestId,responseId,usage:{available:false},startedAt:now,completedAt:now};
    const body={schemaVersion:"PEditorialRouteEvidenceV1",taskName,stageId:"P07",runId,policyHash:policy.editorialModelOptions.policyHash,logicalUnitId:taggedHash({taskName,id}),configuredModels:[...policy.editorialModelOptions.group.models],selectedModel:"claude-opus-5-5",provider:"claude-local",transport:"claude-desktop-session",accountId:null,reasoningEffort:"high",returnedModel:"claude-opus-5-5",modelEvidence:"invocation",identitySource:"engine",sessionId,requestId,responseId,providerRequestId:null,providerResponseId:null,budgetReservationId,promptHash:taggedHash({systemText:request.systemText,userText:request.userText}),responseHash:taggedHash(text),usage:{available:false},startedAt:now,completedAt:now,attempts:[attempt]};
    const routeEvidence={...body,executionHash:taggedHash(body)};
    (responses.responses.P07.pRouteClients.opus[taskName]??=[]).push({requestSchema:request.responseJsonSchema||null,request:JSON.parse(request.userText),decision,synthetic:true});
    return {text,provider:"claude-local",model:"claude-opus-5-5",requestId,responseId,budgetReservationId,routeEvidence};
  };
  const opusClient={managedEditorialBudget:true,complete:async request=>{
    const input=JSON.parse(request.userText);
    if(request.task==="p07-base-allocation")return makeEditorial(request,{beats:input.options.map(unit=>({beatId:unit.beatId,candidateId:unit.options[0]?.candidateId,treatmentId:unit.options[0]?.treatmentId,opportunityIds:unit.opportunityIds,rationale:"SYNTHETIC: first judged option for this rehearsal unit",fallbackChain:[],parameterOptions:[]}))});
    if(request.task==="p07-overlay-resolution")return makeEditorial(request,{selectedOptionIds:[]});
    throw Object.assign(new Error(`no synthetic P07 editorial response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
  }};
  const lunaClient={complete:async request=>{
    if(request.task!=="p07-independent-review")throw Object.assign(new Error(`no synthetic P07 reviewer response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
    const input=JSON.parse(request.userText),decision={verdict:"PASS",findings:[],beatIds:input.expectedBeatIds,overlayOptionIds:input.expectedOverlayOptionIds},text=JSON.stringify(decision),id=++serial,receipt=makeLunaReceipt({context:{stageId:"P07",runId,policy},taskName:request.task,accountId:"codex-b",transport:"codex-session",sessionId:`w624-review-session-${id}`,requestId:`w624-review-request-${id}`,responseId:`w624-review-response-${id}`,text,requestedOutputTokens:request.requestedOutputTokens});
    (responses.responses.P07.pRouteClients.luna[request.task]??=[]).push({requestSchema:request.responseJsonSchema||null,decision,synthetic:true});
    return {text,provider:"codex-subscription",model:"gpt-6-luna",requestId:receipt.requestId,responseId:receipt.responseId,routeEvidence:receipt};
  }};
  return {pRouteClients:{opusClient,lunaClient,opusBudget:{remainingUsd:100,estimatedUsd:0},getTaskSpec:()=>({maxTokens:8000})}};
}
function git(cwd,args,input){const result=spawnSync("git",args,{cwd,input,encoding:"utf8",shell:false,windowsHide:true,timeout:120000});if(result.error||result.status!==0)throw new Error(`contained git setup failed: ${result.error?.message||result.stderr}`);return result.stdout.trim();}
export function isolateCopyGit({copyRoot,sourceRoot}){
  const dotGit=path.join(copyRoot,".git"),marker=path.join(copyRoot,"W623_ISOLATED_GIT.json");if(fs.existsSync(marker))return read(marker);
  if(fs.existsSync(dotGit)){const st=fs.lstatSync(dotGit);if(st.isSymbolicLink()||!st.isFile()&&!st.isDirectory())throw new Error("copy .git has an unsafe file type");if(st.isFile())fs.unlinkSync(dotGit);}
  const source=fs.realpathSync(sourceRoot),common=git(source,["-c",`safe.directory=${source}`,"rev-parse","--git-common-dir"]),commonPath=path.isAbsolute(common)?common:path.resolve(source,common),objects=path.join(commonPath,"objects");
  if(!fs.existsSync(objects))throw new Error("source Git object directory is unavailable");
  const gitDir=path.join(engineRoot,".tmp",`w623-git-${hash(copyRoot).slice(0,12)}`);
  fs.mkdirSync(path.dirname(gitDir),{recursive:true});
  git(copyRoot,["init","-q",`--separate-git-dir=${gitDir}`]);
  const info=path.join(gitDir,"objects/info");fs.mkdirSync(info,{recursive:true});fs.writeFileSync(path.join(info,"alternates"),objects.replaceAll("\\","/")+"\n");
  const refs=git(source,["-c",`safe.directory=${source}`,"show-ref"]).split("\n").filter(Boolean).map(line=>line.split(" "));
  fs.writeFileSync(path.join(gitDir,"packed-refs"),"# pack-refs with: fully-peeled sorted\n"+refs.sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0).map(([oid,ref])=>`${oid} ${ref}`).join("\n")+"\n");
  const head=git(source,["-c",`safe.directory=${source}`,"rev-parse","HEAD"]);git(copyRoot,["update-ref","refs/heads/w623-rehearsal",head]);git(copyRoot,["symbolic-ref","HEAD","refs/heads/w623-rehearsal"]);
  const value={synthetic:true,isolated:true,gitDir,sourceObjectsReadOnly:objects,sourceHead:head,refsCopied:refs.length};write(marker,value);return value;
}

export function bindCopiedQualificationLedger({copyRoot,sourceRoot,episode}){
  const ref=`refs/wassup-doc/provider-qualification/titanic-works/${episode}`;
  const blob=git(copyRoot,["cat-file","blob",ref]);
  const anchor=JSON.parse(blob.slice(blob.indexOf("\n")+1));
  const relative=path.join("research/channel/provider-qualification",episode,"lineage.jsonl");
  const bytes=fs.readFileSync(path.join(sourceRoot,relative));
  const prefix=bytes.subarray(0,anchor.ledgerByteLength);
  if(prefix.length!==anchor.ledgerByteLength||hash(prefix)!==anchor.ledgerSha256)throw new Error("source qualification ledger changed across the copied anchor");
  const destination=path.join(copyRoot,relative);
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  fs.writeFileSync(destination,prefix);
  const tail=JSON.parse(prefix.toString("utf8").trim().split("\n").at(-1));
  const projectionRelative="build/audit/provider_qualification_release.json";
  const projection=fs.readFileSync(path.join(sourceRoot,projectionRelative));
  if(hash(projection)!==tail.acceptedIdentity?.projectionDigest)throw new Error("source qualification projection changed across the copied anchor");
  const projectionPath=path.join(copyRoot,projectionRelative);
  fs.mkdirSync(path.dirname(projectionPath),{recursive:true});
  fs.writeFileSync(projectionPath,projection);
  return {synthetic:true,anchorRef:ref,ledgerBytes:prefix.length,ledgerSha256:anchor.ledgerSha256,projectionSha256:hash(projection)};
}

function replaceArtifact(root,receipt,role,payload){
  const row=receipt.outputs.find(item=>item.role===role);if(!row)throw new Error(`missing ${receipt.stageId}/${role}`);
  const file=path.join(root,row.path),old=read(path.join(root,row.manifestPath));
  write(file,payload);const digest=`sha256:${hash(fs.readFileSync(file))}`;
  const manifest=createArtifactManifest({runId:receipt.runId,artifactType:role,producerVersion:old.producerVersion,contentHash:digest,payloadSchema:old.payloadSchema,sourceRefs:old.sourceRefs,metadata:old.metadata});
  write(path.join(root,row.manifestPath),manifest);
  row.sha256=digest;row.bytes=fs.statSync(file).size;row.manifestHash=`sha256:${hash(fs.readFileSync(path.join(root,row.manifestPath)))}`;
  write(file+".synthetic.json",{synthetic:true,sourceStage:receipt.stageId,role,sha256:digest});
}

function syntheticStill(root,episode,runId){
  const relative=`videos/${episode}/_work/${runId}/W623_SYNTHETIC_owned_still.jpg`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.existsSync(file)){
    const ffmpeg=require("ffmpeg-static"),result=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=navy:s=1920x1080","-frames:v","1","-q:v","3","-y",file],{shell:false,windowsHide:true,encoding:"utf8",timeout:60000});
    if(result.error||result.status!==0)throw new Error(`synthetic still generation failed: ${result.error?.message||result.stderr}`);
  }
  write(file+".synthetic.json",{synthetic:true,kind:"owned-test-still",sha256:`sha256:${hash(fs.readFileSync(file))}`});
  return {relative,sha256:hash(fs.readFileSync(file)),bytes:fs.statSync(file).size};
}

export async function seedSyntheticP05({copyRoot,sourceRoot=liveRoot,episode,runId}){
  const p00=read(receiptPath(copyRoot,episode,"P00")),p03=read(receiptPath(copyRoot,episode,"P03")),p04=read(receiptPath(copyRoot,episode,"P04")),p05=read(receiptPath(copyRoot,episode,"P05"));
  const requirements=rolePayload(copyRoot,p03,"opportunities").items,candidates=rolePayload(copyRoot,p05,"candidates"),checks=rolePayload(copyRoot,p05,"checks"),contexts=rolePayload(copyRoot,p05,"check-contexts"),options=rolePayload(copyRoot,p05,"motion-options"),material=rolePayload(copyRoot,p05,"source-materializations"),demand=rolePayload(copyRoot,p05,"demand"),dataSources=rolePayload(copyRoot,p04,"data-sources"),dataValues=rolePayload(copyRoot,p04,"data-values"),capabilities=rolePayload(copyRoot,p00,"capability-snapshot");
  const still=syntheticStill(copyRoot,episode,runId),template=candidates.items.find(row=>row.mediaType==="image"&&row.contentHash&&row.fieldStates?.mimeType==="VALUE"),templateAsset=material.assets.find(row=>row.kind==="image");
  if(!template||!templateAsset)throw new Error("no checked image template is available for synthetic stills");
  const ladderPolicy=loadFallbackLadderPolicy(copyRoot),held=new Set(requirements.filter(row=>["MANDATORY","REQUIRED","essential"].includes(row.requiredness)&&row.claimLevel!=="abstract"&&planLadder(row,ladderPolicy).length).filter((_,index)=>index%10===0).map(row=>row.opportunityId));
  const currentById=new Map(requirements.map(row=>[row.opportunityId,row]));
  const accepted=checks.items.filter(row=>row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&!held.has(row.requirementId)&&contexts.items.some(ctx=>ctx.requirement?.opportunityId===row.requirementId&&JSON.stringify(ctx.requirement)===JSON.stringify(currentById.get(row.requirementId))&&ctx.contextHash===row.checkContextHash)),acceptedByReq=new Map();for(const row of accepted){const prior=acceptedByReq.get(row.requirementId);if(!prior||(row.visualAssessment?.score||row.luna?.score||0)>(prior.visualAssessment?.score||prior.luna?.score||0))acceptedByReq.set(row.requirementId,row);}
  if(held.size){checks.items=checks.items.filter(row=>!held.has(row.requirementId));for(const ledger of options.items.filter(row=>held.has(row.requirementId)))for(const option of ledger.options){option.status="not-needed";option.reason="budget";}demand.notNeeded=options.items.flatMap(row=>row.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:row.requirementId,candidateId:option.candidateId,status:"not-needed",reason:option.reason||"budget"})));demand.summary.notNeeded=demand.notNeeded.length;}
  const usedRealIds=new Set([...acceptedByReq.values()].map(row=>row.candidateId));for(const asset of material.assets.filter(row=>usedRealIds.has(row.candidateId))){const from=path.join(sourceRoot,asset.path),to=path.join(copyRoot,asset.path);if(!fs.existsSync(from))throw new Error(`accepted source material is absent: ${asset.candidateId}`);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}
  const capById=new Map(capabilities.treatments.map(row=>[row.id,row]));let syntheticCount=0;
  for(const requirement of requirements){
    if(acceptedByReq.has(requirement.opportunityId)||held.has(requirement.opportunityId))continue;
    const itemId=`SYNTHETIC-${hash(requirement.opportunityId).slice(0,20)}`,candidateId=`owned-library:${itemId}`,rightUrl=`https://synthetic.invalid/rights/${itemId}`,directUrl=`https://synthetic.invalid/media/${itemId}.jpg`;
    const candidate=structuredClone(template);candidate.candidateId=candidateId;candidate.providerId="owned-library";candidate.providerItemId=itemId;candidate.mediaType="image";candidate.sourceUrl=null;candidate.directUrl=directUrl;candidate.thumbnailUrl=null;candidate.rights={status:"KNOWN",license:"owned",statement:"SYNTHETIC W623 owned test still",evidenceUri:rightUrl};candidate.technical={mimeType:"image/jpeg",codec:"mjpeg",bytes:still.bytes,width:1920,height:1080,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null};candidate.relevance={queryTerms:[],matchedTerms:[],coverage:1,score:100,warning:false};candidate.contentHash=still.sha256;candidate.requestHash=hash(`SYNTHETIC:${candidateId}`);candidate.fieldStates={mediaType:"VALUE",sourceUrl:"NOT_APPLICABLE",directUrl:"VALUE",thumbnailUrl:"NOT_APPLICABLE",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"UNKNOWN",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"};candidate.provenance={contractHash:hash("SYNTHETIC-owned-contract"),requestHash:candidate.requestHash,rawRecordHash:hash(candidateId),queryVariantId:hash(candidateId).slice(0,24),retrievedAt:new Date().toISOString()};candidate.transferRecipe={providerId:"owned-library",providerItemId:itemId,recordUri:null,adapterHash:hash("SYNTHETIC-adapter"),contractHash:candidate.provenance.contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}};
    const rubric={...(requirement.relevanceRubric||{}),minimumScore:0,minimumCoverage:0,observationRequired:false},checkContext=buildCandidateCheckContext({requirement,rubric}),probe={status:"PASS",measured:{durationMs:null,bytes:still.bytes,codec:"mjpeg",width:1920,height:1080,mediaKind:"video",fileSha256:still.sha256},evidenceRef:{kind:"media-probe",sha256:still.sha256,source:"local-file",path:path.basename(still.relative)}};
    const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot:capabilities,mediaProbe:probe});if(check.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")throw new Error(`synthetic check rejected ${requirement.opportunityId}: ${check.checks.filter(row=>row.status!=="PASS"&&row.status!=="NOT_APPLICABLE").map(row=>row.type+":"+row.reason).join(";")}`);
    const asset=structuredClone(templateAsset);asset.assetId=`asset-v1-${hash(candidateId)}`;asset.candidateId=candidateId;asset.kind="image";asset.path=still.relative;asset.sourceHash=still.sha256;asset.rightsReceiptHash=check.checks.find(row=>row.type==="rights").evidenceRef.sha256;asset.recipe={providerId:"owned-library",sourceUrl:null,providerItemId:itemId,contractHash:candidate.provenance.contractHash,parametersHash:hash("SYNTHETIC-still")};asset.geometry={width:1920,height:1080};asset.probeHash=still.sha256;asset.lifetime="transient-candidate";asset.inputHashes={candidate:hash(candidate)};
    check.checkedPair=buildPCheckedPair({candidate,requirement,check,checkContext,materialization:{sourceHash:still.sha256,probe}});if(validateCandidateCheck(check).length)throw new Error(`synthetic pair is invalid for ${requirement.opportunityId}`);
    const treatmentId=(requirement.candidateTreatmentIds||[]).find(id=>{const row=capById.get(id);return row?.status==="qualified"&&treatmentDataSatisfied(row,candidateDataKinds(requirement));});if(!treatmentId)throw new Error(`no qualified synthetic still treatment for ${requirement.opportunityId}`);
    const ledger=options.items.find(row=>row.requirementId===requirement.opportunityId);if(!ledger)throw new Error(`missing motion options for ${requirement.opportunityId}`);const option=structuredClone(ledger.options[0]||options.items.find(row=>row.options.length)?.options[0]);if(!option)throw new Error("no motion option template");option.optionId=`motion-v1-${hash(candidateId+treatmentId).slice(0,32)}`;option.providerId="owned-library";option.queryVariantId=candidate.provenance.queryVariantId;option.pageKey=`page-v1-${hash(candidateId)}`;option.candidateId=candidateId;option.treatmentId=treatmentId;option.dataSourceHash=null;option.audioOption={kind:"none",candidateId:null,sourceHash:null};option.generationEligibility={eligible:false,reason:"POLICY_NOT_ELIGIBLE"};delete option.status;delete option.reason;
    if((requirement.dataRefs||[]).length){const dataSourceHash=hash(`SYNTHETIC-data:${candidateId}`),source={runId,requirementId:requirement.opportunityId,providerId:"owned-library",queryVariantId:candidate.provenance.queryVariantId,pageKey:option.pageKey,candidateId,dataSourceHash,dataKinds:[...new Set(requirement.dataRefs.map(row=>row.kind))],status:"completed",frontierEvidence:{status:"completed",attempt:1,nextEligibleAt:null,errors:[]}};dataSources.sources.push(source);option.dataSourceHash=dataSourceHash;}
    candidates.items.push(candidate);checks.items.push(check);contexts.items.push(checkContext);material.assets.push(asset);ledger.options.push(option);syntheticCount++;
  }
  demand.summary.checked=checks.items.length;
  const known={"Arizona":[-111.9,34.2],"Nevada":[-116.9,39.3],"Hoover Dam":[-114.74,36.02],"Lake Mead":[-114.6,36.15],"Colorado River":[-114.73,36.01]};let syntheticCoordinates=0;
  const rows=dataValues.values.map(row=>{if(row.dataKind!=="coordinates"||row.status==="RESOLVED")return row;const label=row.query.label||row.refId,coords=known[label]||[-110+(parseInt(hash(label).slice(0,4),16)%2000)/100,30+(parseInt(hash(label).slice(4,8),16)%1500)/100],url=`https://synthetic.invalid/coordinates/${encodeURIComponent(label)}`,exchange={url,sha256:hash(`SYNTHETIC:${label}`)};syntheticCoordinates++;return sealDataValueRow({...row,status:"RESOLVED",sourceId:"w623-synthetic",value:{type:"coordinate-point",crs:"OGC:CRS84",lon:coords[0],lat:coords[1],label,externalId:null},provenance:{sourceUrl:url,adapter:"w623-synthetic",contractRef:{file:"W623_SYNTHETIC.json",path:null},transport:"synthetic",exchanges:[exchange],disambiguation:{method:"exact-unique-label",matchedTerms:[label]},retrievedAt:new Date().toISOString()},rights:{license:"owned",attribution:"SYNTHETIC W623 coordinate",commercialUse:false,evidenceRef:url},attempts:[{sourceId:"w623-synthetic",rank:1,status:"resolved",code:null,message:"SYNTHETIC rehearsal coordinate",cached:false,nextEligibleAt:null,exchanges:[exchange]}],code:null});});
  const sealedValues=sealDataValueSet({episodeId:episode,runId,registryHash:dataValues.registryHash,values:rows});
  replaceArtifact(copyRoot,p04,"data-sources",dataSources);replaceArtifact(copyRoot,p04,"data-values",sealedValues);
  const discoveryDemand=rolePayload(copyRoot,p04,"demand");for(const row of discoveryDemand.requirements)row.expectedAccepts=Math.max(0,row.have*row.acceptRate);replaceArtifact(copyRoot,p04,"demand",discoveryDemand);
  const judgeCalls=rolePayload(copyRoot,p05,"luna-call-receipts");judgeCalls.calls=judgeCalls.calls.filter(call=>checks.items.some(check=>check.candidateHash===String(call.candidateHash||"").replace(/^sha256:/,"")&&check.requirementHash===String(call.requirementHash||"").replace(/^sha256:/,"")));
  for(const [role,payload] of [["candidates",candidates],["checks",checks],["check-contexts",contexts],["motion-options",options],["source-materializations",material],["demand",demand],["luna-call-receipts",judgeCalls]])replaceArtifact(copyRoot,p05,role,payload);
  const currency=assessP00Currency({root:copyRoot,episode,runId});if(!currency.ok)throw new Error(`synthetic seed cannot bind current P00: ${currency.errors.join("; ")}`);
  const runConfig={...currency.context.runConfig,inputHashes:currency.context.inputHashes},base=path.join(copyRoot,"build/runtime/pipeline",episode);
  for(const [stage,template] of [["P04",p04],["P05",p05]]){
    for(const row of template.outputs)write(path.join(copyRoot,row.path)+".synthetic.json",{synthetic:true,stage,role:row.role,sha256:row.sha256});
    fs.unlinkSync(receiptPath(copyRoot,episode,stage));
    const context={root:copyRoot,episode,jobId:template.jobId,runId,stageId:stage,stageRunId:template.stageRunId,runConfig,paths:{base,run:path.join(base,"runs",runId),receipts:path.join(base,"receipts")}};
    const outputs=template.outputs.map(row=>({...row,manifest:read(path.join(copyRoot,row.manifestPath))}));
    const receipt=await commitPStage({context,outputs,workUnits:[]});
    write(receiptPath(copyRoot,episode,stage)+".synthetic.json",{synthetic:true,reason:"W624 contained P04/P05 bridge",receiptHash:hash(fs.readFileSync(receiptPath(copyRoot,episode,stage)))});
    const valid=await validatePStageReceipt({root:copyRoot,episode,jobId:receipt.jobId,runId,stageId:stage,receipt,phase:"resume"});if(!valid.ok)throw new Error(`synthetic ${stage} receipt rejected: ${valid.errors.slice(0,8).join("; ")}`);
  }
  return {synthetic:true,syntheticCount,heldRequired:held.size,syntheticCoordinates,retainedJudgedRequirements:acceptedByReq.size,sourceAssetsCopied:material.assets.filter(row=>usedRealIds.has(row.candidateId)).length};
}

export function rehearsalCopyFilter(relative,isDirectory,runId,episode){
  const p=relative.replaceAll("\\","/");
  if(p==="archive"||p.startsWith("archive/")||p==="assets/history"||p.startsWith("assets/history/")||p==="assets/vendor"||p.startsWith("assets/vendor/"))return false;
  if(p==="videos")return true;
  if(p.startsWith("videos/"))return p==="videos/"+episode||p==="videos/"+episode+"/build"||p==="videos/"+episode+"/build/transcript"||p.startsWith("videos/"+episode+"/build/transcript/");
  if(p==="assets")return true;
  if(p.startsWith("assets/"))return isDirectory||p==="assets/TH_Converted.mp3";
  const runtime="build/runtime/";
  if(p.startsWith(runtime)){
    const rest=p.slice(runtime.length);
    for(const excluded of ["episode-media","provider_pages","loc-cache","venv-cv","claude_bridge","codex-text","checkpoints"]){if(rest===excluded||rest.startsWith(excluded+"/"))return false;}
    const runs=`pipeline/${episode}/runs/`;
    if(rest.startsWith(runs)){const tail=rest.slice(runs.length);if(tail&&tail.split("/")[0]!==runId)return false;}
  }
  return true;
}

export function prepareCopy({sourceRoot=liveRoot,scratch=scratchRoot}={}){
  const binding=read(path.join(sourceRoot,"build/intake/current_input_binding.json"));
  const pointer=read(path.join(sourceRoot,"build/runtime/pipeline",binding.episode,"current.json"));
  const {episodeId:episode,runId}=pointer;
  if(!runId.startsWith(prefix))throw new Error(`expected the W623 source run ${prefix}, got ${runId}`);
  const archiveRelative=path.join("build/runtime/pipeline",episode,"runs",runId,"reopen_archive/1/files");
  if(!fs.existsSync(path.join(sourceRoot,archiveRelative,"build/runtime/pipeline",episode,"receipts/P05.json")))throw new Error("archived P05 receipt missing");
  const reuse=process.env.W624_COPY_ROOT;
  if(reuse&&!path.resolve(reuse).startsWith(path.resolve(scratch)+path.sep))throw new Error("W624_COPY_ROOT must be inside rehearsal scratch");
  const copy=reuse?{copyRoot:path.resolve(reuse),runDir:path.dirname(path.resolve(reuse)),stats:{reused:true}}:createContainedCopy({sourceRoot,scratchRoot:scratch,withCodexCli:false,shouldCopy:(relative,isDirectory)=>rehearsalCopyFilter(relative,isDirectory,runId,episode)});
  isolateCopyGit({copyRoot:copy.copyRoot,sourceRoot});
  bindCopiedQualificationLedger({copyRoot:copy.copyRoot,sourceRoot,episode});
  if(!fs.existsSync(receiptPath(copy.copyRoot,episode,"P04"))){for(const stage of ["P04","P05"]){const archived=read(path.join(copy.copyRoot,archiveRelative,`build/runtime/pipeline/${episode}/receipts/${stage}.json`));for(const row of archived.outputs){for(const relative of [row.path,row.manifestPath]){const from=path.join(copy.copyRoot,archiveRelative,relative),to=path.join(copy.copyRoot,relative);if(!fs.existsSync(from))throw new Error(`archived ${stage} template is missing ${relative}`);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}}write(receiptPath(copy.copyRoot,episode,stage),archived);}}
  const jobRoot=path.join(copy.copyRoot,"production/jobs"),jobFolder=fs.readdirSync(jobRoot,{withFileTypes:true}).filter(row=>row.isDirectory()).find(row=>{try{return read(path.join(jobRoot,row.name,"job.json")).jobId===pointer.jobId;}catch{return false;}});
  if(!jobFolder)throw new Error(`job missing: ${pointer.jobId}`);
  const jobPath=path.join("production/jobs",jobFolder.name);
  const marker={schemaVersion:"W624DownstreamRehearsalV1",synthetic:true,episode,runId,sourceRunPrefix:prefix,sourceArchive:archiveRelative,preparedAt:new Date().toISOString()};
  fs.writeFileSync(path.join(copy.copyRoot,"W623_SYNTHETIC.json"),JSON.stringify(marker,null,2)+"\n");
  return {...copy,episode,runId,jobPath,marker};
}

export async function main(){
  const copy=prepareCopy();
  const ledger={network:[]},guard=installNetworkGuard({ledger});
  try{
    const seedMarker=path.join(copy.runDir,"synthetic-p05-seed.json");
    const seed=process.env.W624_RESEED==="1"||!fs.existsSync(seedMarker)?await seedSyntheticP05({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId}):read(seedMarker);
    if(process.env.W624_RESEED==="1"||!fs.existsSync(seedMarker))write(seedMarker,seed);
    const responses={schemaVersion:"OfflineRehearsalResponsesV1",label:"SYNTHETIC",episode:copy.episode,responses:{P07:{pRouteClients:{opus:{},luna:{}}}}},priorReportPath=path.join(copy.runDir,"report.json"),prior=process.env.W624_START_STAGE==="P07"&&fs.existsSync(priorReportPath)?read(priorReportPath):null,stages=Array.isArray(prior?.stages)?prior.stages.filter(row=>row.stageId==="P06"):[];
    if(process.env.W624_START_STAGE==="P07"&&!stages.length){const receipt=read(receiptPath(copy.copyRoot,copy.episode,"P06")),gate=rolePayload(copy.copyRoot,receipt,"inventory-gate");if(gate.status!=="PASS")throw new Error("P07 resume requires a passing contained P06 gate");stages.push({stageId:"P06",status:"COMPLETE",error:null,wallClockMs:null,receiptHash:hash(fs.readFileSync(receiptPath(copy.copyRoot,copy.episode,"P06")))});}
    for(const stageId of (process.env.W624_START_STAGE==="P07"?["P07"]:["P06","P07"])){
      const services=stageId==="P06"?{p06GapRecovery:async({gaps})=>gaps.map(gap=>({gapId:gap.opportunityId,disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"SYNTHETIC rehearsal gap",retryable:false}}))}:syntheticP07Services({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId,responses});
      const start=performance.now(),result=await runStageInProcess({copyRoot:copy.copyRoot,stageId,episode:copy.episode,jobPath:copy.jobPath,services});
      stages.push({stageId,status:result.status,error:result.error||null,wallClockMs:Math.round(performance.now()-start)});
      write(path.join(copy.runDir,"offline-responses.json"),responses);
      write(path.join(copy.runDir,"report.json"),{schemaVersion:"W624DownstreamRehearsalReportV1",synthetic:true,copyRoot:copy.copyRoot,seed,stages,networkAttempts:ledger.network});
      console.log(JSON.stringify(stages.at(-1)));
      if(result.status!=="COMPLETE")return 1;
    }
    return 0;
  }finally{guard.restore();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await main();
