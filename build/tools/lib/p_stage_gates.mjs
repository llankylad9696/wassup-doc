import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./schema_check.mjs";
import {validateScriptPackage} from "./script_package.mjs";
import {validateNarrationAlignment} from "./narration_alignment.mjs";
import {validateSpokenText} from "./spoken_text.mjs";
import {deriveTreatmentOpportunities,validateRequirementDerivationReceipt} from "../p03_requirements.mjs";
import {validateCandidateV2} from "./candidate_normalizer.mjs";
import {validateCandidateCheck} from "./candidate_checks.mjs";
import {buildCoverageMatrix,validateInventoryGate} from "./inventory_summary.mjs";
import {validate as validateJson} from "./schema_check.mjs";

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

function setPayload(outputs,role){return byRole(outputs,role);}
function itemErrors(value,schemaName){return !value? [`missing ${schemaName}`]:validateJson(value,schema(schemaName));}
export async function validateP03({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){for(const id of ["P00","P01","P02"])if(!fs.existsSync(path.join(context.paths.receipts,`${id}.json`)))errors.push(`missing prerequisite ${id}`);return result(errors);}
  const set=setPayload(outputs,"requirements"),opps=setPayload(outputs,"opportunities"),receipt=setPayload(outputs,"requirement-derivation-receipt");
  errors.push(...itemErrors(set,"VisualRequirementSetV1"),...itemErrors(opps,"PipelineArtifactSetV1"),...itemErrors(receipt,"RequirementDerivationReceiptV1"));
  if(set&&opps&&receipt){const align=JSON.parse(fs.readFileSync(path.join(context.root,"videos",context.episode,"build","transcript","narration_alignment.v1.json"),"utf8"));if(set.episodeId!==context.episode||opps.episodeId!==context.episode||opps.runId!==context.runId||opps.kind!=="opportunities")errors.push("P03 output identity or opportunity collection kind is stale");const receiptCheck=validateRequirementDerivationReceipt(receipt);if(!receiptCheck.valid||receipt.episodeId!==context.episode||set.receipt.inputFingerprint!==receipt.inputFingerprint)errors.push("P03 requirement derivation receipt is invalid or differs from output");const expected=deriveTreatmentOpportunities({requirements:set.requirements,narrationAlignment:align,capabilitySnapshot:context.capabilitySnapshot});if(JSON.stringify(expected)!==JSON.stringify(opps.items))errors.push("P03 opportunities do not derive from the immutable requirements");const base=new Map(set.requirements.filter(row=>row.kind==="base").map(row=>[row.beatId,row]));const pkg=JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8"));if(base.size!==pkg.beats.length||pkg.beats.some(row=>!base.has(row.beatId)))errors.push("P03 does not cover every primary beat");}
  return result(errors);
}
export async function validateP04({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P03.json")))errors.push("missing prerequisite P03");return result(errors);}
  const preflight=setPayload(outputs,"provider-preflight"),candidates=setPayload(outputs,"candidates"),queries=setPayload(outputs,"query-ledger"),ledger=setPayload(outputs,"candidate-ledger"),material=setPayload(outputs,"source-materializations");
  for(const [value,name] of [[preflight,"ProviderPreflightV1"],[candidates,"PipelineArtifactSetV1"],[queries,"PipelineArtifactSetV1"],[ledger,"PipelineArtifactSetV1"],[material,"AssetMaterializationManifestV1"]])errors.push(...itemErrors(value,name));
  if(preflight){if(preflight.current!==true||preflight.providers.some(row=>!row.providerId||!['eligible','policy-ineligible'].includes(row.status)))errors.push("P04 provider preflight is stale or incomplete");}
  if(candidates&&queries&&ledger){if(candidates.kind!=="candidates"||queries.kind!=="queryLedger"||ledger.kind!=="candidateLedger")errors.push("P04 collection kind is invalid");if(queries.items.some(row=>["running","deferred"].includes(row.status)))errors.push("P04 transport-deferred or running provider page cannot be treated as exhausted");const byId=new Map(candidates.items.map(row=>[`${row.providerId}\0${row.candidateId}`,row]));if(candidates.items.some(row=>validateCandidateV2(row).length)||ledger.items.some(row=>row.status==="completed"&&row.candidateIds.some(id=>!byId.has(`${row.providerId}\0${id}`))))errors.push("P04 completed candidate ledger lacks its full CandidateV2 record");}
  return result(errors);
}
export async function validateP05({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P04.json")))errors.push("missing prerequisite P04");return result(errors);}
  const checks=setPayload(outputs,"checks"),contexts=setPayload(outputs,"check-contexts"),candidates=setPayload(outputs,"candidates"),options=setPayload(outputs,"motion-options");
  for(const [value,name] of [[checks,"PipelineArtifactSetV1"],[contexts,"PipelineArtifactSetV1"],[candidates,"PipelineArtifactSetV1"],[options,"PipelineArtifactSetV1"]])errors.push(...itemErrors(value,name));
  if(checks&&contexts&&candidates&&options){const candidateIds=new Set(candidates.items.map(row=>row.candidateId)),expected=new Set(options.items.flatMap(row=>row.options.map(option=>`${option.candidateId}\0${row.requirementId}`)));const seen=new Set();for(const check of checks.items){if(validateCandidateCheck(check).length)errors.push("P05 contains a malformed CandidateCheckV1");const key=`${check.candidateId}\0${check.requirementId}`;if(seen.has(key))errors.push("P05 repeats a candidate/requirement check");seen.add(key);if(!candidateIds.has(check.candidateId))errors.push("P05 check references a candidate outside P04");}if(expected.size!==seen.size||[...expected].some(key=>!seen.has(key)))errors.push("P05 check census does not cover every P04 option candidate/requirement pair");}
  return result(errors);
}
export async function validateP06({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P05.json")))errors.push("missing prerequisite P05");return result(errors);}
  const summary=setPayload(outputs,"inventory-summary"),matrix=setPayload(outputs,"coverage-matrix"),gate=setPayload(outputs,"inventory-gate"),recovery=setPayload(outputs,"recovery");for(const [value,name] of [[summary,"InventorySummaryV1"],[matrix,"CoverageMatrixV1"],[gate,"InventoryGateV1"],[recovery,"PRecoveryLedgerV1"]])errors.push(...itemErrors(value,name));
  if(summary&&matrix&&gate){const computed=buildCoverageMatrix(summary);if(JSON.stringify(computed)!==JSON.stringify(matrix))errors.push("P06 coverage matrix differs from the effective inventory summary");const verified=validateInventoryGate({summary,coverageMatrix:matrix});if(verified.status!=="PASS"||gate.status!=="PASS")errors.push(...verified.errors,"P06 essential inventory coverage is blocked");}
  return result(errors);
}
export const validatePxx=Object.freeze({P00:validateP00,P01:validateP01,P02:validateP02,P03:validateP03,P04:validateP04,P05:validateP05,P06:validateP06});
