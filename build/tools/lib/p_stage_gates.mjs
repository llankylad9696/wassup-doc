import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./schema_check.mjs";
import {validateScriptPackage} from "./script_package.mjs";
import {validateNarrationAlignment} from "./narration_alignment.mjs";
import {validateSpokenText} from "./spoken_text.mjs";

const schema=name=>JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const digest=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const contained=(root,rel)=>{if(typeof rel!=="string"||path.isAbsolute(rel)||path.win32.isAbsolute(rel)||rel.replaceAll("\\","/").split("/").some(part=>!part||part==="."||part===".."))throw new Error("unsafe retained path");const file=path.resolve(root,rel);if(!file.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("retained path escapes project root");return file;};
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const byRole=(outputs,role)=>outputs.find(row=>row.role===role)?.payload;
const result=errors=>({ok:errors.length===0,errors});

export async function validateP00({context,outputs=[],phase="post"}={}) {
  const errors=[];
  if(phase==="pre")return result(errors);
  for(const [role,name] of [["run-config","RunConfigV1"],["input-set","PipelineInputSetV1"],["policy","PipelinePolicyV1"],["capability-snapshot","CapabilitySnapshotV1"],["retained-boundary","RetainedBoundaryV1"],["readiness","PReadinessV1"]]){
    const value=byRole(outputs,role);if(!value){errors.push(`P00 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));
  }
  const run=byRole(outputs,"run-config"),inputs=byRole(outputs,"input-set"),policy=byRole(outputs,"policy"),capability=byRole(outputs,"capability-snapshot"),boundary=byRole(outputs,"retained-boundary"),readiness=byRole(outputs,"readiness");
  if(run&&run.runId!==context.runId)errors.push("P00 RunConfigV1 runId is stale");
  if(policy&&(policy.pipelineId!=="p00-p13-v1"||policy.gateMode!=="enforce"||policy.paidApiBudgetUsd!==0))errors.push("P00 policy must enforce the current zero-paid pipeline");
  if(inputs&&(inputs.episodeId!==context.episode||inputs.jobId!==context.jobId))errors.push("P00 input set owner is stale");
  if(inputs){const roles=new Set();for(const file of inputs.files||[]){if(roles.has(file.role))errors.push(`P00 input role is duplicated: ${file.role}`);roles.add(file.role);try{const target=contained(context.root,file.path);if(!fs.lstatSync(target).isFile()||fs.lstatSync(target).isSymbolicLink())throw new Error();if(digest(target)!==file.sha256||fs.statSync(target).size!==file.bytes)errors.push(`P00 frozen input changed: ${file.role}`);}catch{errors.push(`P00 input is missing or unsafe: ${file.role}`);}}}
  if(boundary){if(boundary.episodeId!==context.episode||boundary.sourceJobId!==context.jobId)errors.push("P00 retained boundary owner is stale");const roles=new Set();for(const item of boundary.artifacts||[]){if(roles.has(item.role))errors.push(`P00 retained role is duplicated: ${item.role}`);roles.add(item.role);if(item.availability==="present"){try{const file=contained(context.root,item.path);if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||digest(file)!==item.sha256||fs.statSync(file).size!==item.bytes)errors.push(`retained artifact bytes changed: ${item.role}`);}catch{errors.push(`retained artifact is missing or unsafe: ${item.role}`);}}else if((boundary.requiredRoles||[]).includes(item.role))errors.push(`required retained artifact is absent: ${item.role}`);}}
  if(boundary?.availability!=="COMPLETE")errors.push("P00 requires a complete retained boundary");
  if(!capability||capability.profileId!==context.profile?.profileId||capability.engineCommit!==context.runConfig.engineCommit)errors.push("P00 capability snapshot binding is stale");
  if(readiness&&(readiness.status!=="PASS"||readiness.episodeId!==context.episode||readiness.runId!==context.runId||readiness.profileHash!==context.runConfig.profileHash||readiness.capabilityHash!==context.runConfig.capabilitySnapshotHash||readiness.routePolicyHash!==context.runConfig.policyHash))errors.push("P00 readiness is missing or stale");
  return result(errors);
}

export async function validateP01({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P00.json")))errors.push("missing prerequisite P00");return result(errors);}
  for(const [role,name] of [["script-package","ScriptPackageV2"],["script-context","RetainedScriptContextV1"],["script-validation","PScriptValidationV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P01 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const pkg=byRole(outputs,"script-package"),contextArtifact=byRole(outputs,"script-context"),validation=byRole(outputs,"script-validation");
  if(pkg){const check=validateScriptPackage(pkg,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors.map(issue=>issue.message));if(pkg.episodeId!==context.episode)errors.push("P01 package episode is stale");}
  if(contextArtifact&&(contextArtifact.episodeId!==context.episode||contextArtifact.scriptHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 typed context does not bind the retained prose");
  if(validation&&(validation.episodeId!==context.episode||validation.runId!==context.runId||validation.status!=="PASS"||validation.proseHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 validation evidence is stale");
  try{const p00=readJson(path.join(context.paths.receipts,"P00.json")),boundaryOutput=p00.outputs.find(row=>row.role==="retained-boundary"),boundary=readJson(contained(context.root,boundaryOutput.path));for(const row of boundary.artifacts.filter(item=>item.legacyStageId==="S06"&&item.role.includes("narration"))){const file=contained(context.root,row.path);if(digest(file)!==row.sha256)errors.push("retained narration bytes changed after P00");}const script=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-script.md");if(script&&pkg?.scriptHash!==script.sha256.slice(7))errors.push("P01 package prose hash differs from retained script bytes");const narration=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-narration.txt");if(narration){const findings=validateSpokenText(fs.readFileSync(contained(context.root,narration.path),"utf8"),{locale:"en-GB"});if(findings.length)errors.push("retained spoken narration contains numeric or invalid notation");}}catch(error){errors.push(`P01 retained boundary could not be verified: ${error.message}`);}
  return result(errors);
}

export async function validateP02({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P01.json")))errors.push("missing prerequisite P01");return result(errors);}
  for(const [role,name] of [["narration-alignment","NarrationAlignmentV1"],["alignment-receipt","RequirementDerivationReceiptV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P02 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const alignment=byRole(outputs,"narration-alignment"),receipt=byRole(outputs,"alignment-receipt");
  if(alignment){const check=validateNarrationAlignment(alignment,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors);if(alignment.words.some(word=>Object.hasOwn(word,"phoneme")||Object.hasOwn(word,"phonemes"))||Object.hasOwn(alignment,"phonemes"))errors.push("P02 word alignment may not contain phoneme data");}
  if(receipt&&alignment&&(receipt.episodeId!==context.episode||receipt.alignmentHash!==alignment.provenance?.inputFingerprint||receipt.inputFingerprint!==alignment.provenance?.inputFingerprint||receipt.wordFrontier?.wordCount!==alignment.words?.length))errors.push("P02 alignment receipt does not bind the complete current word frontier");
  try{const transcript=readJson(path.join(context.root,"videos",context.episode,"build","transcript","audio.json"));const audioHash=transcript.audioSha256||transcript.audioHash||transcript.audio?.sha256;const audioFile=transcript.audioFile;if(!audioHash||!audioFile||!alignment||alignment.audio?.sha256!==audioHash)errors.push("P02 transcript and alignment audio binding is missing or stale");else if(digest(contained(context.root,audioFile))!==`sha256:${String(audioHash).replace(/^sha256:/,"")}`)errors.push("P02 retained audio bytes changed");}catch(error){errors.push(`P02 retained transcript/audio could not be verified: ${error.message}`);}
  return result(errors);
}

export const validatePxx=Object.freeze({P00:validateP00,P01:validateP01,P02:validateP02});
