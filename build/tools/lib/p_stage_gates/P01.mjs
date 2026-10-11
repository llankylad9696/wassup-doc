import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {validateScriptPackage} from "../script_package.mjs";
import {validateSpokenText} from "../spoken_text.mjs";
import {validateLunaReceipt} from "../p_luna_routes.mjs";
import {schema,digest,contained,readJson,byRole,result} from "../p_stage_gate_common.mjs";

export function validateP01({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P00.json")))errors.push("missing prerequisite P00");return result(errors);}
  for(const [role,name] of [["script-package","ScriptPackageV2"],["script-context","RetainedScriptContextV1"],["script-validation","PScriptValidationV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P01 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const pkg=byRole(outputs,"script-package"),contextArtifact=byRole(outputs,"script-context"),validation=byRole(outputs,"script-validation");
  if(pkg){const check=validateScriptPackage(pkg,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors.map(issue=>issue.message));if(pkg.episodeId!==context.episode)errors.push("P01 package episode is stale");}
  if(contextArtifact&&(contextArtifact.episodeId!==context.episode||contextArtifact.scriptHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 typed context does not bind the retained prose");if(contextArtifact&&context.policy?.productionLunaTransport){/* P01 extracts per chapter: every chapter receipt must be a valid Luna route receipt. */const chapterReceipts=contextArtifact.extractionReceipt?.chapterReceipts,checked={ok:Array.isArray(chapterReceipts)&&chapterReceipts.length>0&&new Set(chapterReceipts.map(row=>row?.chapterId)).size===chapterReceipts.length&&chapterReceipts.every(row=>validateLunaReceipt(row?.routeEvidence,{context,taskName:"p01-context-extract",policyHash:context.policy.productionLunaTransport.policyHash}).ok&&row.provider==="codex-subscription"&&row.model==="gpt-6-luna"&&row.accountId===row.routeEvidence?.accountId&&row.transport===row.routeEvidence?.transport)};if(!checked.ok||contextArtifact.extractionReceipt?.provider!=="codex-subscription"||contextArtifact.extractionReceipt?.model!=="gpt-6-luna")errors.push(`P01 Luna extraction receipt is invalid: ${checked.reason||"actual identity mismatch"}`);}
  if(validation&&(validation.episodeId!==context.episode||validation.runId!==context.runId||validation.status!=="PASS"||validation.proseHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 validation evidence is stale");
  try{const p00=readJson(path.join(context.paths.receipts,"P00.json")),boundaryOutput=p00.outputs.find(row=>row.role==="retained-boundary"),boundary=readJson(contained(context.root,boundaryOutput.path));for(const row of boundary.artifacts.filter(item=>item.legacyStageId==="S06"&&item.role.includes("narration"))){const file=contained(context.root,row.path);if(digest(file)!==row.sha256)errors.push("retained narration bytes changed after P00");}const script=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-script.md");if(script&&pkg?.scriptHash!==script.sha256.slice(7))errors.push("P01 package prose hash differs from retained script bytes");const narration=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-narration.txt");if(narration){const findings=validateSpokenText(fs.readFileSync(contained(context.root,narration.path),"utf8"),{locale:"en-GB"});if(findings.length)errors.push("retained spoken narration contains numeric or invalid notation");}}catch(error){errors.push(`P01 retained boundary could not be verified: ${error.message}`);}
  return result(errors);
}

