import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {renderGraphHash} from "../render_graph.mjs";
import {validateLunaReceipt} from "../p_luna_routes.mjs";
import {validatePActualMediaReviewRecord} from "../p_actual_media_review.mjs";
import {schema,digest,digestRaw,contained,readJson,result,byReceiptPath} from "../p_stage_gate_common.mjs";
import {assessRenderGraphVisualMix} from "../media_role_policy.mjs";
import {loadChannelTargetLock} from "../p00_context.mjs";
import {loadTreatmentRegistry} from "../treatment_registry.mjs";
import {loadPlatformCompliance} from "../platform_compliance.mjs";

const stableReceiptValue=value=>Array.isArray(value)?value.map(stableReceiptValue):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stableReceiptValue(value[key])])):value;
function validatePlatformComplianceReceipt(context,errors){
  const policyPath="build/config/platform_compliance_policy.json",inputHashes=context.runConfig?.inputHashes||{};
  if(!Object.hasOwn(inputHashes,policyPath))return;
  const frozenHash=inputHashes[policyPath];
  const relative=`videos/${context.episode}/delivery/platform_compliance_receipt.json`;
  let file;
  try{file=contained(context.root,relative);}catch{errors.push("PLATFORM_COMPLIANCE_RECEIPT_MISSING");return;}
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()){errors.push("PLATFORM_COMPLIANCE_RECEIPT_MISSING");return;}
  let receipt;
  try{receipt=readJson(file);}catch{errors.push("PLATFORM_COMPLIANCE_VIOLATION schema");return;}
  const schemaErrors=validateSchema(receipt,schema("PlatformComplianceReceiptV1"));
  if(schemaErrors.length)errors.push("PLATFORM_COMPLIANCE_VIOLATION schema");
  if(receipt?.episodeId!==context.episode)errors.push("PLATFORM_COMPLIANCE_VIOLATION episodeId");
  if(receipt?.runId!==context.runId)errors.push("PLATFORM_COMPLIANCE_VIOLATION runId");
  let currentPolicyHash=null;
  try{
    const policyFile=contained(context.root,policyPath);
    if(typeof frozenHash!=="string"||!/^sha256:[a-f0-9]{64}$/.test(frozenHash)||digestRaw(policyFile)!==frozenHash.slice(7))errors.push("PLATFORM_COMPLIANCE_VIOLATION frozenPolicy");
    currentPolicyHash=loadPlatformCompliance({root:context.root,profile:context.profile}).policyHash;
  }catch{errors.push("PLATFORM_COMPLIANCE_VIOLATION policy");}
  if(currentPolicyHash&&receipt?.policyHash!==currentPolicyHash)errors.push("PLATFORM_COMPLIANCE_VIOLATION policyHash");
  const {receiptHash,...body}=receipt||{};
  const expectedHash=`sha256:${crypto.createHash("sha256").update(JSON.stringify(stableReceiptValue(body))).digest("hex")}`;
  if(receiptHash!==expectedHash)errors.push("PLATFORM_COMPLIANCE_VIOLATION receiptHash");
  if(receipt?.status!=="PASS"){
    const failedRules=(receipt?.checks||[]).filter(row=>row?.status==="FAIL").map(row=>String(row.rule||"unknown"));
    for(const rule of new Set(failedRules.length?failedRules:["status"]))errors.push(`PLATFORM_COMPLIANCE_VIOLATION ${rule}`);
  }else if((receipt?.checks||[]).some(row=>row?.status==="FAIL"))errors.push("PLATFORM_COMPLIANCE_VIOLATION status");
}

export function validateP12({context,outputs=[],phase="post"}={}){
  const errors=[];
  if(phase==="pre"){
    if(!fs.existsSync(path.join(context.paths.receipts,"P11.json")))errors.push("missing prerequisite P11");
    return result(errors);
  }
  const payloads=new Map(outputs.map(row=>[row.role,row.payload]));
  if(context.runConfig?.inputHashes?.["build/config/channel_target_locks.json"]){
    try { const allocation=readJson(path.join(context.root,byReceiptPath(context,"P08","allocation")));
      const candidates=readJson(path.join(context.root,byReceiptPath(context,"P06","candidates"))).items;
      const graph=readJson(path.join(context.root,byReceiptPath(context,"P10","graph")));
      const assetManifest=readJson(path.join(context.root,byReceiptPath(context,"P10","enhanced-assets")));
      const {targets}=loadChannelTargetLock({root:context.root,profile:context.profile});
      const mix=assessRenderGraphVisualMix({graph,assetManifest,candidates,expectedAllocation:allocation,registry:loadTreatmentRegistry(context.root),targets});
      errors.push(...mix.violations.map(row=>`VISUAL_MIX_TARGET_MISSED ${row.key} actual ${row.actual} target ${row.target}`));
    } catch(error) { errors.push(`VISUAL_MIX_TARGET_MISSED classification actual unavailable target required: ${error.message}`); }
  }
  const expected=[["chapter-audit","PChapterAuditV1"],["reviews","PIndependentReviewSetV1"],["assembly","PAssemblyIdentityV1"],["verification","DeliveryVerificationV3"]];
  for(const [role,name] of expected){const value=payloads.get(role);if(!value){errors.push(`P12 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  validatePlatformComplianceReceipt(context,errors);
  const audit=payloads.get("chapter-audit"),reviews=payloads.get("reviews"),assembly=payloads.get("assembly"),verification=payloads.get("verification");
  if(audit&&reviews&&assembly&&verification){
    if([audit,reviewSetIdentity(reviews),assembly].some(value=>value.episodeId!==context.episode||value.runId!==context.runId)||verification.episode!==context.episode)errors.push("P12 payload episode/run identity mismatch");
    const graph=readJson(path.join(context.root,"build/render_graph.json")),manifestPath=`videos/${context.episode}/chapters/render_manifest.json`,manifestFile=contained(context.root,manifestPath);
    const manifestExists=fs.existsSync(manifestFile),manifest=manifestExists?readJson(manifestFile):null;
    if(!manifestExists)errors.push("P12 current chapter render manifest is missing");
    else {
      const manifestHash=digestRaw(manifestFile);
      if(manifest.episodeId!==context.episode||manifest.runId!==context.runId||manifest.renderGraphHash!==graph?.graphHash||audit.renderGraphHash!==graph?.graphHash||audit.chapterManifestHash!==manifestHash||assembly.graphHash!==graph?.graphHash||assembly.chapterManifestHash!==manifestHash)errors.push("P12 QA and assembly are not bound to current graph/chapter hashes");
      const chapterById=new Map((manifest.chapters||[]).map(row=>[row.id,row]));
      const audited=(audit.chapters||[]).map(row=>row.chapterId);
      for(const chapter of manifest.chapters||[]){
        try{const file=contained(context.root,chapter.path);if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||digestRaw(file)!==chapter.sha256)errors.push(`P12 current chapter bytes are missing, unsafe, or stale: ${chapter.id}`);}
        catch{errors.push(`P12 current chapter bytes are missing or unsafe: ${chapter.id}`);}
      }
      if(!chapterById.size||chapterById.size!==(manifest.chapters||[]).length||JSON.stringify([...chapterById.keys()].sort())!==JSON.stringify([...audited].sort())||audit.chapters.some(row=>{
        const chapter=chapterById.get(row.chapterId),checkIds=(row.checks||[]).map(check=>check.id);
        return row.pass!==true||!chapter||row.inputHash!==chapter.inputFingerprint||checkIds.length!==6||new Set(checkIds).size!==6||["structure","sequence","text","layout","content","media"].some(id=>!checkIds.includes(id))||row.checks.some(check=>check.status!=="PASS");
      }))errors.push("P12 chapter QA is not complete, current, and passing");
    }
    const reviewRows=reviews.reviews||[],chapterReview=reviewRows.find(row=>row.scope==="P12_CHAPTERS"),finalReview=reviewRows.find(row=>row.scope==="P12_FINAL"),creative=reviewRows.find(row=>row.scope==="P12_CREATIVE");
    if(reviewRows.length!==3||!chapterReview||!finalReview||!creative||reviewRows.some(row=>row.verdict!=="PASS"))errors.push("P12 lacks passing chapter, final, and creative review receipts");
    const finalHash=`sha256:${assembly.finalHash}`;
    const expectedChapterItems=(manifest?.chapters||[]).map(row=>({itemId:`chapter:${row.id}`,sha256:`sha256:${row.sha256}`}));
    const currentReview=(review,scope,items)=>{
      if(!review)return false;
      const findings=(review.findings||[]).map(row=>row.itemId),observed=[...(review.observedMediaHashes||[])].sort(),expected=[...items.map(row=>row.sha256)].sort();
      if(context.policy?.actualMediaReview){
        const check=validatePActualMediaReviewRecord({context,review,scope,items});if(!check.ok)return false;
        try{const manifest=readJson(contained(context.root,review.mediaObservation.manifest.path)),result=readJson(contained(context.root,review.mediaObservation.result.path));
          const census=items.map(x=>({itemId:x.itemId,sha256:x.sha256.replace(/^sha256:/,"" )}));
          return review.episodeId===context.episode&&review.runId===context.runId&&review.scope===scope&&review.verdict==="PASS"&&review.route?.provider==="gemini"&&review.route?.model==="gemini-3.5-flash-lite"&&review.route?.transport==="generateContent"&&review.route?.mayAccept===false&&review.reviewerIdentity?.sessionId===null&&review.producerIdentity?.requestId!==review.reviewerIdentity?.requestId&&findings.length===items.length&&JSON.stringify([...findings].sort())===JSON.stringify(items.map(row=>row.itemId).sort())&&observed.length===expected.length&&JSON.stringify(observed)===JSON.stringify(expected)&&manifest.sourcePackets.length===census.length&&census.every(item=>manifest.sourcePackets.some(p=>p.itemId===item.itemId&&p.sha256===item.sha256))&&result.status==="COMPLETE"&&result.verdict==="PASS";
        }catch{return false;}
      }
      const branchCheck=validatePActualMediaReviewRecord({context,review,scope,items});if(!branchCheck.ok)return false;
      const receipt=validateLunaReceipt(review.routeEvidence,{context,taskName:"p12-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});return receipt.ok&&review.episodeId===context.episode&&review.runId===context.runId&&review.scope===scope&&review.verdict==="PASS"&&review.route?.provider==="codex-subscription"&&review.route?.model==="gpt-6-luna"&&review.route?.transport===review.routeEvidence.transport&&review.route?.accountId===review.routeEvidence.accountId&&review.route?.reasoningEffort==="high"&&review.reviewerIdentity?.provider==="codex-subscription"&&review.reviewerIdentity?.model==="gpt-6-luna"&&review.producerIdentity?.sessionId!==review.reviewerIdentity?.sessionId&&review.producerIdentity?.requestId!==review.reviewerIdentity?.requestId&&findings.length===items.length&&JSON.stringify([...findings].sort())===JSON.stringify(items.map(row=>row.itemId).sort())&&observed.length===expected.length&&JSON.stringify(observed)===JSON.stringify(expected);
    };
    if(!currentReview(chapterReview,"P12_CHAPTERS",expectedChapterItems)||!currentReview(finalReview,"P12_FINAL",[{itemId:"assembled-final",sha256:finalHash}]))errors.push("P12 independent Luna reviews do not bind complete current chapter and final media coverage");
    if(chapterReview&&finalReview&&((chapterReview.reviewerIdentity?.sessionId!=null&&finalReview.reviewerIdentity?.sessionId!=null&&chapterReview.reviewerIdentity?.sessionId===finalReview.reviewerIdentity?.sessionId)||chapterReview.reviewerIdentity?.requestId===finalReview.reviewerIdentity?.requestId))errors.push("P12 chapter and final review identities are not independent");
    if(context.policy?.actualMediaReview&&chapterReview&&finalReview){try{const c=readJson(contained(context.root,chapterReview.mediaObservation.result.path)),f=readJson(contained(context.root,finalReview.mediaObservation.result.path)),requests=new Set(c.unitResults.map(x=>x.evidence.requestId)),responses=new Set(c.unitResults.map(x=>x.evidence.providerResponseId));if(f.unitResults.some(x=>requests.has(x.evidence.requestId)||responses.has(x.evidence.providerResponseId)))errors.push("P12 chapter and final Gemini observation units share request or response identities");}catch{errors.push("P12 Gemini observation result bindings are unavailable");}}
    if(creative?.reviewerIdentity?.provider!=="claude-local"||creative?.reviewerIdentity?.model!=="claude-opus-5-5"||creative?.route?.provider!=="claude-local"||creative?.route?.model!=="claude-opus-5-5"||creative?.route?.reasoningEffort!=="high")errors.push("P12 creative acceptance is not from the configured Opus route");
    if(creative&&(creative.episodeId!==context.episode||creative.runId!==context.runId||creative.scope!=="P12_CREATIVE"||creative.producerIdentity?.sessionId!==finalReview?.reviewerIdentity?.sessionId||creative.producerIdentity?.provider!==finalReview?.reviewerIdentity?.provider||creative.producerIdentity?.model!==finalReview?.reviewerIdentity?.model||creative.producerIdentity?.requestId!==finalReview?.reviewerIdentity?.requestId||creative.reviewerIdentity?.sessionId!=null&&finalReview?.reviewerIdentity?.sessionId!=null&&creative.reviewerIdentity.sessionId===finalReview.reviewerIdentity.sessionId||creative.reviewerIdentity?.requestId===finalReview?.reviewerIdentity?.requestId||creative.inputHashes?.assembly!==`sha256:${crypto.createHash("sha256").update(JSON.stringify(assembly)).digest("hex")}`||context.policy?.actualMediaReview&&(creative.producerIdentity?.sessionId!==null||creative.producerIdentity?.requestId!==finalReview?.reviewerIdentity?.requestId||JSON.stringify(creative.mediaObservation)!==JSON.stringify(finalReview?.mediaObservation)||!creative.reviewerIdentity?.sessionId)))errors.push("P12 Opus creative acceptance does not bind the current assembly and independent media review");
    const finalFile=contained(context.root,verification.final?.path||"");
    const summaryFile=path.join(context.root,"build/RUN_SUMMARY.md");
    if(assembly.stage!=="P12"||assembly.stageRunId!==context.stageRunId||assembly.classification!=="fresh-final-pass"||!fs.existsSync(summaryFile)||digestRaw(summaryFile)!==assembly.summaryHash||verification.status!=="delivery-verified"||verification.episode!==context.episode||verification.assemblyRunId!==assembly.assemblyRunId||verification.final?.path!==`videos/${context.episode}/${context.episode}_FINAL.mp4`||verification.final?.sha256!==assembly.finalHash||!fs.existsSync(finalFile)||digestRaw(finalFile)!==assembly.finalHash)errors.push("P12 delivery verification does not bind the current P12 assembly final");
  }
  return result(errors);
}
const reviewSetIdentity=value=>({episodeId:value.episodeId,runId:value.runId});
