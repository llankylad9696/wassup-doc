import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {validateCandidateCheck} from "../candidate_checks.mjs";
import {validateLunaReceipt} from "../p_luna_routes.mjs";
import {schema,byRole,result,setPayload,itemErrors} from "../p_stage_gate_common.mjs";

export function validateP05({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P04.json")))errors.push("missing prerequisite P04");return result(errors);}
  const checks=setPayload(outputs,"checks"),contexts=setPayload(outputs,"check-contexts"),candidates=setPayload(outputs,"candidates"),options=setPayload(outputs,"motion-options"),lunaCalls=byRole(outputs,"luna-call-receipts");
  for(const [value,name] of [[checks,"PipelineArtifactSetV1"],[contexts,"PipelineArtifactSetV1"],[candidates,"PipelineArtifactSetV1"],[options,"PipelineArtifactSetV1"]])errors.push(...itemErrors(value,name));
  if(!lunaCalls)errors.push("P05 Luna call receipt set is missing");else errors.push(...validateSchema(lunaCalls,schema("PLunaReceiptSetV1")));
  if(checks&&contexts&&candidates&&options){const candidateIds=new Set(candidates.items.map(row=>row.candidateId)),expected=new Set(options.items.flatMap(row=>row.options.map(option=>`${option.candidateId}\0${row.requirementId}`)));const seen=new Set();for(const check of checks.items){if(validateCandidateCheck(check).length)errors.push("P05 contains a malformed CandidateCheckV1");const key=`${check.candidateId}\0${check.requirementId}`;if(seen.has(key))errors.push("P05 repeats a candidate/requirement check");seen.add(key);if(!candidateIds.has(check.candidateId))errors.push("P05 check references a candidate outside P04");}if(expected.size!==seen.size||[...expected].some(key=>!seen.has(key)))errors.push("P05 check census does not cover every P04 option candidate/requirement pair");}
  if(lunaCalls&&checks){if(lunaCalls.episodeId!==context.episode||lunaCalls.runId!==context.runId)errors.push("P05 Luna call receipt set identity is stale");const seenCalls=new Set(),plain=value=>String(value||"").replace(/^sha256:/,"");for(const row of lunaCalls.calls||[]){const key=`${plain(row.candidateHash)}\0${plain(row.requirementHash)}`;if(seenCalls.has(key))errors.push("P05 repeats a Luna call receipt pair");seenCalls.add(key);const receipt=validateLunaReceipt(row.envelope,{context,taskName:"p05-relevance",policyHash:context.policy?.productionLunaTransport?.policyHash});if(!receipt.ok)errors.push(`P05 Luna call receipt is invalid: ${receipt.reason}`);if(!checks.items.some(check=>check.candidateHash===plain(row.candidateHash)&&check.requirementHash===plain(row.requirementHash)||check.checkedPair?.candidateHash===plain(row.candidateHash)&&check.checkedPair?.requirementHash===plain(row.requirementHash)))errors.push("P05 Luna call receipt does not match a checked pair");}}
  return result(errors);
}
