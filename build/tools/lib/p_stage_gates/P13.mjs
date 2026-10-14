import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {schema,digest,digestRaw,contained,result} from "../p_stage_gate_common.mjs";

export function validateP13({context,outputs=[],phase="post"}={}){
  const errors=[];
  if(phase==="pre"){
    if(!fs.existsSync(path.join(context.paths.receipts,"P12.json")))errors.push("missing prerequisite P12");
    return result(errors);
  }
  const payloads=new Map(outputs.map(row=>[row.role,row.payload]));
  const expected=[["completion","DeliveryCompleteV3"],["purge-receipt","P13MediaPurgeReceiptV1"],["retention-receipt","PRetentionReceiptV1"],["close","PProjectCloseV3"]];
  for(const [role,name] of expected){const value=payloads.get(role);if(!value){errors.push(`P13 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const completion=payloads.get("completion"),purge=payloads.get("purge-receipt"),retention=payloads.get("retention-receipt"),close=payloads.get("close");
  if(completion&&purge&&retention&&close){
    const episode=context.episode,runId=context.runId;
    if(completion.episode!==episode||completion.status!=="production-delivery-complete"||purge.episodeId!==episode||purge.runId!==runId||retention.episodeId!==episode||retention.runId!==runId||close.episodeId!==episode||close.runId!==runId)errors.push("P13 payload episode/run identity mismatch");
    const completeHash=digestRaw(contained(context.root,"build/delivery_complete.json")),verificationFile=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/verification.json`,verificationHash=digestRaw(contained(context.root,verificationFile));
    const purgePath=`build/runtime/pipeline/${episode}/runs/${runId}/finalization/purge.json`;
    const removed=[...(purge.removedPaths||[])],removedHash=crypto.createHash("sha256").update(removed.join("\n")).digest("hex");
    if(purge.completionHash!==completeHash||purge.verificationHash!==verificationHash||completion.deliveryVerification?.sha256!==verificationHash||retention.completionHash!==completeHash||retention.verificationHash!==verificationHash||close.completionHash!==completeHash||close.verificationHash!==verificationHash||retention.purgeReceiptHash!==digestRaw(contained(context.root,purgePath))||close.purgeReceiptHash!==retention.purgeReceiptHash||removedHash!==purge.removedPathsHash||new Set(removed).size!==removed.length||JSON.stringify(removed)!==JSON.stringify([...removed].sort()))errors.push("P13 completion, verification, retention, and purge hashes disagree");
    if(completion.final?.path!==`videos/${episode}/${episode}_FINAL.mp4`||JSON.stringify(retention.final)!==JSON.stringify(completion.final)||JSON.stringify(close.final)!==JSON.stringify(completion.final)||purge.final?.sha256!==completion.final?.sha256||close.stage!=="P13"||close.status!=="complete"||purge.status!=="RETAINED_AWAITING_CLEAR"||retention.status!==purge.status||removed.length)errors.push("P13 retained final or close identity is invalid");
    const finalFile=contained(context.root,completion.final?.path||"");
    if(!fs.existsSync(finalFile)||digestRaw(finalFile)!==completion.final.sha256)errors.push("P13 retained final video is missing or changed");
    if((purge.removedPaths||[]).some(relative=>fs.existsSync(contained(context.root,relative))))errors.push("P13 purge receipt names transient media that still exists");
  }
  return result(errors);
}
