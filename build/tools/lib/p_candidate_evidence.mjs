import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {episodePreviewPath} from "./episode_media_cas.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(canonical(value))).digest("hex");
const fail=(message,code="STALE_CHECKPOINT")=>Object.assign(new Error(message),{code});
const sourceView=candidate=>({candidateId:candidate?.candidateId,providerId:candidate?.providerId,providerItemId:candidate?.providerItemId,mediaType:candidate?.mediaType,sourceUrl:candidate?.sourceUrl||null,directUrl:candidate?.directUrl||null,rights:candidate?.rights,contentHash:candidate?.contentHash,requestHash:candidate?.requestHash,fieldStates:candidate?.fieldStates,provenance:candidate?.provenance});

export function buildPCheckedPair({candidate,requirement,check,checkContext,materialization=null,observation=null,adjudicationReceipt=null,routeVersion=null,rubricVersion=null,promptVersion=null,modelVersion=null,excerptWindow=null}={}){
  if(!candidate?.candidateId||!requirement?.opportunityId||!check||check.candidateId!==candidate.candidateId||check.requirementId!==requirement.opportunityId)throw fail("checked pair must bind one current candidate and requirement","MISSING_FIELD");
  const source=sourceView(candidate), sourceHash=hash(source), requirementHash=hash(requirement), contextHash=hash(checkContext||null);
  const technical=materialization?.probe||check.checks?.find(row=>row.type==="technical")?.evidenceRef||null;
  const sourceContentSha256=materialization?.sourceHash||materialization?.pcCandidate?.contentSha256;
  if(!/^[a-f0-9]{64}$/.test(String(sourceContentSha256||"")))throw fail("checked pair must bind materialized source bytes","MISSING_FIELD");
  const pairView={sourceHash,sourceContentSha256,contentHash:candidate.contentHash,requirementHash,technicalHash:hash(technical),previewHash:materialization?.preview?.previewSha256||null,score:candidate.relevance||null,contextHash,rubricVersion,promptVersion,modelVersion,routeVersion,observationHash:observation?hash(observation):null,adjudicationHash:adjudicationReceipt?hash(adjudicationReceipt):null};if(excerptWindow!=null)pairView.excerptWindowHash=hash(excerptWindow);
  const pairViewSha256=hash(pairView);
  const value={schemaVersion:"PCheckedPairV1",candidateId:candidate.candidateId,requirementId:requirement.opportunityId,source,sourceHash,sourceContentSha256,contentHash:candidate.contentHash,requirementHash,technical,preview:materialization?.preview||null,score:candidate.relevance||null,check:structuredClone(check),checkContext:structuredClone(checkContext)||null,observation:observation?structuredClone(observation):null,adjudicationReceipt:adjudicationReceipt?structuredClone(adjudicationReceipt):null,versions:{rubric:rubricVersion,prompt:promptVersion,model:modelVersion,route:routeVersion},candidateHash:pairViewSha256,pairViewSha256,...(excerptWindow!=null?{excerptWindow:structuredClone(excerptWindow)}:{})};
  const errors=validatePCheckedPair(value);if(!errors.ok)throw fail(`PCheckedPairV1 is invalid: ${errors.errors.join("; ")}`,"SCHEMA_MISMATCH");return value;
}

export function validatePCheckedPair(value){
  const errors=[];if(!value||value.schemaVersion!=="PCheckedPairV1")errors.push("schemaVersion must be PCheckedPairV1");
  for(const key of ["sourceHash","sourceContentSha256","contentHash","requirementHash","candidateHash","pairViewSha256"])if(!/^[a-f0-9]{64}$/.test(String(value?.[key]||"")))errors.push(`${key} must be a SHA-256 hash`);
  if(value?.candidateHash!==value?.pairViewSha256)errors.push("pair view identity aliases differ");
  if(value?.sourceHash&&value.sourceHash!==hash(value.source))errors.push("source identity hash is stale");
  if(!value?.candidateId||value?.source?.candidateId!==value?.candidateId)errors.push("source identity must bind candidateId");
  if(value?.source?.contentHash!==value?.contentHash)errors.push("source content hash differs from immutable content identity");
  if(value?.checkContext?.requirement&&hash(value.checkContext.requirement)!==value.requirementHash)errors.push("requirement hash differs from pair context");
  if(!value?.requirementId||!value?.checkContext||!value?.check)errors.push("requirement, check, and pair-specific checkContext are required");
  if(value?.check?.candidateId!==value?.candidateId||value?.check?.requirementId!==value?.requirementId)errors.push("check does not bind this pair");
  if(value?.preview&&(!/^[a-f0-9]{64}$/.test(String(value.preview.previewSha256||""))||value.preview.originalContentSha256===value.preview.previewSha256))errors.push("preview must bind a distinct measured derivative hash");
  if(value?.excerptWindow!=null&&(typeof value.excerptWindow!=="object"||Array.isArray(value.excerptWindow)))errors.push("excerpt window must be an object or null");
  if(!errors.length){const view={sourceHash:value.sourceHash,sourceContentSha256:value.sourceContentSha256,contentHash:value.contentHash,requirementHash:value.requirementHash,technicalHash:hash(value.technical),previewHash:value.preview?.previewSha256||null,score:value.score||null,contextHash:hash(value.checkContext),rubricVersion:value.versions?.rubric??null,promptVersion:value.versions?.prompt??null,modelVersion:value.versions?.model??null,routeVersion:value.versions?.route??null,observationHash:value.observation?hash(value.observation):null,adjudicationHash:value.adjudicationReceipt?hash(value.adjudicationReceipt):null};if(value.excerptWindow!=null)view.excerptWindowHash=hash(value.excerptWindow);if(hash(view)!==value.candidateHash)errors.push("canonical checked-pair hash is stale");}
  return {ok:errors.length===0,errors};
}

export function resolvePCheckedCandidate({candidate,requirement,check,checkContext,materialization}={}){
  const pair=buildPCheckedPair({candidate,requirement,check,checkContext,materialization,observation:materialization?.observation||null,adjudicationReceipt:check?.opusAdjudicationReceipt||null,routeVersion:checkContext?.routeVersion||null,rubricVersion:checkContext?.rubricVersion||null,promptVersion:checkContext?.promptVersion||null,modelVersion:checkContext?.modelVersion||null,excerptWindow:materialization?.excerptWindow||null});
  return {candidate,requirement,check,checkContext,materialization:materialization||null,pair,candidateHash:pair.candidateHash};
}

/** Create a measured preview derivative inside the declared transient run root. */
export async function buildPPreview({file,root,episode,runId,window,recipe,measure}={}){
  if(!file||!root||!/^EP\d{3}$/.test(String(episode||""))||!runId||!window||!Number.isFinite(window.startMs)||!Number.isFinite(window.endMs)||window.startMs<0||window.endMs<=window.startMs||window.endMs-window.startMs>30000)throw fail("bounded preview request is malformed","MISSING_FIELD");
  const base=path.resolve(root,"videos",episode,"_work",runId);fs.mkdirSync(base,{recursive:true});const realBase=fs.realpathSync(base);if(realBase!==base)throw fail("preview root contains a reparse point","TECHNICAL_REJECT");
  const sourceHash=await fileHash(file);const previewPath=episodePreviewPath({root,episode,sourceSha256:sourceHash,startMs:window.startMs,endMs:window.endMs,recipe});
  if(typeof measure?.probe!=="function")throw fail("preview measurement is missing or failed","TECHNICAL_REJECT");
  let measurement=null;
  const receiptFile=`${previewPath}.json`,recipeHash=hash({sourceHash,window,recipe:recipe||{}});
  for(let attempt=0;attempt<2;attempt++){
    if(fs.existsSync(previewPath)){
      let receipt=null,bytesHash=null;
      try{receipt=JSON.parse(fs.readFileSync(receiptFile,"utf8"));bytesHash=await fileHash(previewPath);}catch{}
      if(receipt?.schemaVersion!==1||receipt.recipeHash!==recipeHash||receipt.previewSha256!==bytesHash){
        const ext=path.extname(previewPath);for(const target of [previewPath,receiptFile])if(fs.existsSync(target))try{fs.renameSync(target,`${target.slice(0,target.length-(target===previewPath?ext.length:3))}.corrupt-${crypto.randomUUID()}${target===previewPath?ext:".json"}`);}catch{}
      }
    }
    if(attempt===1&&fs.existsSync(previewPath)){const ext=path.extname(previewPath);fs.renameSync(previewPath,`${previewPath.slice(0,previewPath.length-ext.length)}.corrupt-${crypto.randomUUID()}${ext}`);try{fs.rmSync(receiptFile,{force:true});}catch{}}
    if(!fs.existsSync(previewPath)){
      if(typeof measure?.extract!=="function")throw fail("bounded preview extractor is unavailable","AUTH_UNAVAILABLE");
      await measure.extract({input:file,output:previewPath,startMs:window.startMs,endMs:window.endMs,recipe});
    }
    try{measurement=await measure.probe(previewPath);}catch{measurement=null;}
    if(measurement?.status==="PASS")break;
    if(attempt===1)throw fail("preview measurement is missing or failed","TECHNICAL_REJECT");
  }
  const previewHash=await fileHash(previewPath);
  const receipt={schemaVersion:1,recipeHash,previewSha256:previewHash};
  const receiptTemp=`${receiptFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(receiptTemp,`${JSON.stringify(receipt)}\n`,{flag:"wx"});fs.renameSync(receiptTemp,receiptFile);
  return {schemaVersion:"PPreviewReceiptV1",sourceContentSha256:sourceHash,previewSha256:previewHash,recipe:recipe||{},measurement,temporalWindowMs:{start:window.startMs,end:window.endMs},relativePath:path.relative(root,previewPath).replaceAll("\\","/")};
}
async function fileHash(file){return await new Promise((resolve,reject)=>{const digest=crypto.createHash("sha256"),stream=fs.createReadStream(file);stream.on("data",chunk=>digest.update(chunk));stream.on("error",reject);stream.on("end",()=>resolve(digest.digest("hex")));});}
