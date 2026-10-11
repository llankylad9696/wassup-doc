import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {schema,digest,byRole,result} from "../p_stage_gate_common.mjs";
import {optionReceiptErrors} from "../p_stage_gate_editorial.mjs";

export function validateP08({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P07.json")))errors.push("missing prerequisite P07");return result(errors);}
  const gaps=byRole(outputs,"gap-resolutions"),terminal=byRole(outputs,"terminal-gaps"),closure=byRole(outputs,"closure"),allocation=byRole(outputs,"allocation"),overlays=byRole(outputs,"overlays"),review=byRole(outputs,"review"),assets=byRole(outputs,"assets"),census=byRole(outputs,"census");
  for(const [v,n] of [[gaps,"PGapResolutionSetV1"],[terminal,"TerminalGapLedgerV1"],[closure,"PSelectionClosureV1"],[allocation,"StoryboardAllocationV1"],[overlays,"OverlayResolutionV1"],[review,"PIndependentReviewV1"],[assets,"AssetMaterializationManifestV1"],[census,"SelectedMediaCensusV3"]])if(!v)errors.push(`P08 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(closure&&allocation&&overlays&&assets&&census){const hash=x=>crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex");if(closure.episodeId!==context.episode||closure.runId!==context.runId||closure.closed!==true||closure.allocationHash!==hash(allocation)||closure.overlayHash!==hash(overlays)||closure.assetsHash!==hash(assets)||closure.censusHash!==census.censusHash)errors.push("P08 selection closure is stale");const payload={...census};delete payload.censusHash;delete payload.generatedAt;if(crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex")!==census.censusHash)errors.push("P08 selected census hash is stale");}
  if(terminal?.rows?.length)errors.push("P08 has unresolved terminal gaps");
  if(context.policy?.editorialModelOptions)for(const item of gaps?.items||[])if(item.opusDecisionReceipt)optionReceiptErrors(item.opusDecisionReceipt,"p08-gap-resolution",context,errors);
  if(review&&(review.verdict!=="PASS"||review.episodeId!==context.episode||review.runId!==context.runId))errors.push("P08 review binding is stale");
  return result(errors);
}
