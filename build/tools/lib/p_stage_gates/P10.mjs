import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {buildTreatmentUsageRecord,treatmentFitCatalogFor} from "../treatment_ranking.mjs";
import {verifyTreatmentFallbackReceipt} from "../treatment_fallback.mjs";
import {validateRenderGraph,buildAssetClosure,renderGraphHash} from "../render_graph.mjs";
import {renderGraphNeedsDataValues,verifyDataValueBindings} from "../p_data_values.mjs";
import {validatePChapterInputIndex} from "../p_chapter_inputs.mjs";
import {schema,digest,contained,readJson,byRole,result,byReceiptPath} from "../p_stage_gate_common.mjs";

/**
 * W518: the W513 media-enhancement outputs are part of P10's contract. P11 renders `enhanced-assets`, so it must be schema-valid, bound to
 * this run, the exact manifest the chapter inputs hash, and every derivative it names must be the byte-identical file the provenance records.
 * A replacement-required row can never pass (P10 throws COVERAGE_BLOCK before publishing; this re-checks on resume).
 */
export function validateP10Enhancement({context,provenance,enhanced,input}={}){
  const errors=[];
  for(const [v,n] of [[provenance,"MediaEnhancementV1"],[enhanced,"AssetMaterializationManifestV1"]])if(!v)errors.push(`P10 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)).map(issue=>`P10 ${n}: ${issue}`));
  if(!provenance||!enhanced||!Array.isArray(provenance.rows)||!Array.isArray(enhanced.assets))return errors;
  if(provenance.episodeId!==context.episode||provenance.runId!==context.runId)errors.push("P10 media enhancement provenance is bound to another episode or run");
  const assets=new Map(enhanced.assets.map(asset=>[asset.assetId,asset]));
  for(const row of provenance.rows){
    if(row.replacementRequired)errors.push(`P10 media enhancement row ${row.assetId} still requires replacement`);
    if(!row.derivativePath)continue;
    const asset=assets.get(row.assetId);
    if(!asset||asset.path!==row.derivativePath||asset.sourceHash!==row.derivativeSha256)errors.push(`P10 enhanced asset ${row.assetId} does not point at its recorded derivative`);
    try{if(digest(contained(context.root,row.derivativePath))!==`sha256:${row.derivativeSha256}`)errors.push(`P10 enhanced derivative ${row.assetId} bytes differ from the provenance`);}
    catch(error){errors.push(`P10 enhanced derivative ${row.assetId} is unreadable: ${error.message}`);}
  }
  const manifestHash=crypto.createHash("sha256").update(`${JSON.stringify(enhanced.assets,null,2)}\n`).digest("hex");
  if(input&&input.assetManifestHash!==manifestHash)errors.push("P10 chapter inputs are not bound to the published enhanced asset manifest");
  return errors;
}

export function validateStillDerivations({context,graph,set}={}){
  const errors=[];
  if(!set){return ["P10 output StillDerivationSetV1 missing"];}
  errors.push(...validateSchema(set,schema("StillDerivationSetV1")).map(issue=>`P10 StillDerivationSetV1: ${issue}`));
  if(set.episodeId!==context.episode||set.runId!==context.runId)errors.push("P10 still derivations belong to another episode or run");
  const payload={...set};delete payload.setHash;if(renderGraphHash(payload)!==set.setHash)errors.push("P10 still derivation set hash is stale");
  const byAsset=new Map((set.rows||[]).filter(row=>row.status==="DERIVED").map(row=>[row.assetId,row]));
  for(const row of byAsset.values()){
    for(const [field,hashField] of [["foregroundFile","foregroundSha256"],["depthFile","depthSha256"]])try{if(digest(contained(context.root,row[field]))!==`sha256:${row[hashField]}`)errors.push(`P10 still derivation ${row.assetId} ${field} bytes differ from its record`);}catch(error){errors.push(`P10 still derivation ${row.assetId} ${field} is unreadable: ${error.message}`);}
  }
  for(const node of graph?.nodes||[]){const params=node.treatmentParameters||{},row=byAsset.get(node.assetId);if(params.depthMap||params.foregroundFile||params.foregroundSha256||params.target){
    if(!row)errors.push(`P10 graph node ${node.nodeId} has still derivation params without a DERIVED row`);
    else {
      if(params.depthMap&&(params.depthMap.file!==row.depthFile||params.depthMap.sha256!==row.depthSha256||params.depthMap.maskConfidence!==row.maskConfidence))errors.push(`P10 graph node ${node.nodeId} depth params differ from the DERIVED row`);
      if(params.foregroundFile&&(params.foregroundFile!==row.foregroundFile||params.foregroundSha256!==row.foregroundSha256))errors.push(`P10 graph node ${node.nodeId} foreground params differ from the DERIVED row`);
      if(params.target){const {points,...target}=params.target;if(JSON.stringify(target)!==JSON.stringify(row.target))errors.push(`P10 graph node ${node.nodeId} target differs from the DERIVED row`);if(points){const expected=[[row.target.x,row.target.y],[row.target.x+row.target.w,row.target.y],[row.target.x+row.target.w,row.target.y+row.target.h],[row.target.x,row.target.y+row.target.h]];if(JSON.stringify(points)!==JSON.stringify(expected))errors.push(`P10 graph node ${node.nodeId} outline points differ from the grounded target rectangle`);}}
      if(params.source?.sha256!==node.sourceHash)errors.push(`P10 graph node ${node.nodeId} source hash is not bound to final media bytes`);
    }
  }}
  return errors;
}

export function validateP10({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P09.json")))errors.push("missing prerequisite P09");return result(errors);}
  const lock=byRole(outputs,"lock"),graph=byRole(outputs,"graph"),closure=byRole(outputs,"closure"),census=byRole(outputs,"census"),input=byRole(outputs,"chapter-input"),audioBinding=byRole(outputs,"retained-audio-binding");
  for(const [v,n] of [[lock,"StoryboardLockV2"],[graph,"RenderGraphV2"],[closure,"AssetClosureV1"],[census,"SelectedMediaCensusV3"],[input,"PChapterInputIndexV1"],[audioBinding,"P02NarrationAlignmentV1"]])if(!v)errors.push(`P10 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(graph&&closure){const checked=validateRenderGraph(graph,{root:context.root});if(!checked.ok)errors.push(...checked.errors);if(renderGraphHash(buildAssetClosure(graph))!==renderGraphHash(closure)||closure.graphHash!==graph.graphHash)errors.push("P10 asset closure differs from the current render graph");}
  if(graph&&renderGraphNeedsDataValues({renderGraph:graph,capabilitySnapshot:context.capabilitySnapshot})){try{const dataValues=readJson(path.join(context.root,byReceiptPath(context,"P04","data-values")));const bound=verifyDataValueBindings({renderGraph:graph,dataValues,capabilitySnapshot:context.capabilitySnapshot,episodeId:context.episode,runId:context.runId});if(!bound.ok)errors.push(...bound.errors.map(issue=>`P10 data-value binding: ${issue}`));}catch(error){errors.push(`P10 data-value binding could not be verified: ${error.message}`);}}
  const treatmentFallbacks=byRole(outputs,"treatment-fallbacks"),treatmentUsage=byRole(outputs,"treatment-usage");for(const [v,n] of [[treatmentFallbacks,"TreatmentFallbackReceiptV1"],[treatmentUsage,"TreatmentUsageRecordV1"]])if(!v)errors.push(`P10 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(graph&&treatmentFallbacks&&treatmentUsage){try{const fallbackCheck=verifyTreatmentFallbackReceipt({receipt:treatmentFallbacks,renderGraph:graph,allocation:readJson(path.join(context.root,byReceiptPath(context,"P08","allocation"))),episodeId:context.episode,runId:context.runId});if(!fallbackCheck.ok)errors.push(...fallbackCheck.errors.map(issue=>`P10 treatment fallbacks: ${issue}`));const expectedUsage=buildTreatmentUsageRecord({channelId:context.profile?.channelId,episodeId:context.episode,runId:context.runId,renderGraph:graph,catalog:treatmentFitCatalogFor(context)});if(expectedUsage.recordHash!==treatmentUsage.recordHash)errors.push("P10 treatment usage record differs from the render graph");}catch(error){errors.push(`P10 treatment fallbacks or usage could not be verified: ${error.message}`);}}
  errors.push(...validateP10Enhancement({context,provenance:byRole(outputs,"media-enhancement"),enhanced:byRole(outputs,"enhanced-assets"),input}));
  errors.push(...validateStillDerivations({context,graph,set:byRole(outputs,"still-derivations")}));
  if(input){const children=outputs.filter(row=>String(row.role||"").startsWith("chapter-input:")).map(row=>({path:row.path,payload:row.payload}));const checked=validatePChapterInputIndex({index:input,children,alignmentBinding:audioBinding,context});if(!checked.ok)errors.push(...checked.errors);if(input.episodeId!==context.episode||input.runId!==context.runId||input.graphHash!==graph?.graphHash||input.closureHash!==closure?.closureHash)errors.push("P10 chapter input index identity is stale");}
  try{const prior=readJson(path.join(context.root,byReceiptPath(context,"P02","alignment-binding")));if(JSON.stringify(audioBinding)!==JSON.stringify(prior))errors.push("P10 retained-audio envelope changed after P02");if(audioBinding?.audioInput?.audioPath&&digest(contained(context.root,audioBinding.audioInput.audioPath))!==`sha256:${audioBinding.audioInput.audioSha256}`)errors.push("P10 retained narration bytes differ from the P02 envelope");}catch(error){errors.push(`P10 retained-audio binding failed: ${error.message}`);}return result(errors);
}
