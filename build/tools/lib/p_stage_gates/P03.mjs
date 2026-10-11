import fs from "node:fs";
import path from "node:path";
import {deriveTreatmentOpportunities,validateRequirementDerivationReceipt,verifyBaseShotPlan} from "../../p03_requirements.mjs";
import {loadFrozenShotPacing} from "../shot_pacing.mjs";
import {result,setPayload,itemErrors} from "../p_stage_gate_common.mjs";

export function validateP03({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){for(const id of ["P00","P01","P02"])if(!fs.existsSync(path.join(context.paths.receipts,`${id}.json`)))errors.push(`missing prerequisite ${id}`);return result(errors);}
  const set=setPayload(outputs,"requirements"),opps=setPayload(outputs,"opportunities"),receipt=setPayload(outputs,"requirement-derivation-receipt");
  errors.push(...itemErrors(set,"VisualRequirementSetV1"),...itemErrors(opps,"PipelineArtifactSetV1"),...itemErrors(receipt,"RequirementDerivationReceiptV1"));
  if(set&&opps&&receipt){const align=JSON.parse(fs.readFileSync(path.join(context.root,"videos",context.episode,"build","transcript","narration_alignment.v1.json"),"utf8"));if(set.episodeId!==context.episode||opps.episodeId!==context.episode||opps.runId!==context.runId||opps.kind!=="opportunities")errors.push("P03 output identity or opportunity collection kind is stale");const receiptCheck=validateRequirementDerivationReceipt(receipt);if(!receiptCheck.valid||receipt.episodeId!==context.episode||set.receipt.inputFingerprint!==receipt.inputFingerprint)errors.push("P03 requirement derivation receipt is invalid or differs from output");const expected=deriveTreatmentOpportunities({requirements:set.requirements,narrationAlignment:align,capabilitySnapshot:context.capabilitySnapshot});if(JSON.stringify(expected)!==JSON.stringify(opps.items))errors.push("P03 opportunities do not derive from the immutable requirements");try{const shotCheck=verifyBaseShotPlan({requirements:set.requirements,narrationAlignment:align,shotPacing:loadFrozenShotPacing(context),episodeId:set.episodeId});if(!shotCheck.ok)errors.push(...shotCheck.errors.map(issue=>`P03 shot plan: ${issue}`));}catch(error){errors.push(`P03 shot plan could not be verified: ${error.message}`);}const base=new Map(set.requirements.filter(row=>row.kind==="base").map(row=>[row.beatId,row]));const pkg=JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8"));if(base.size!==pkg.beats.length||pkg.beats.some(row=>!base.has(row.beatId)))errors.push("P03 does not cover every primary beat");}
  return result(errors);
}
