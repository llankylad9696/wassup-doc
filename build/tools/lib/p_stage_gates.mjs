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
import {validateStoryboardAllocation} from "../p07_base_allocation.mjs";
import {validateOverlayResolution} from "../p07_overlay_resolution.mjs";
import {validateGapResolution} from "../p08_gap_resolution.mjs";
import {validateAudioCuePlan} from "../p09_audio_plan.mjs";
import {validateEditorialReceipt,validateEditorialModelOptions,policyHash as editorialPolicyHash} from "./p_editorial_options.mjs";
import {validateRenderGraph,buildAssetClosure,renderGraphHash} from "./render_graph.mjs";
import {validateChapterManifest} from "../p11_render_chapters.mjs";
import {buildCoverageMatrix,validateInventoryGate} from "./inventory_summary.mjs";
import {validate as validateJson} from "./schema_check.mjs";
import {validateLunaReceipt} from "./p_luna_routes.mjs";

const schema=name=>JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`,import.meta.url),"utf8"));
const digest=file=>`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const digestRaw=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const contained=(root,rel)=>{if(typeof rel!=="string"||path.isAbsolute(rel)||path.win32.isAbsolute(rel)||rel.replaceAll("\\","/").split("/").some(part=>!part||part==="."||part===".."))throw new Error("unsafe retained path");const file=path.resolve(root,rel);if(!file.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("retained path escapes project root");return file;};
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const byRole=(outputs,role)=>outputs.find(row=>row.role===role)?.payload;
const result=errors=>({ok:errors.length===0,errors});

export function validateP00({context,outputs=[],phase="post"}={}) {
  const errors=[];
  if(phase==="pre")return result(errors);
  for(const [role,name] of [["run-config","RunConfigV1"],["input-set","PipelineInputSetV1"],["policy","PipelinePolicyV1"],["capability-snapshot","CapabilitySnapshotV1"],["retained-boundary","RetainedBoundaryV1"],["readiness","PReadinessV1"]]){
    const value=byRole(outputs,role);if(!value){errors.push(`P00 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));
  }
  const run=byRole(outputs,"run-config"),inputs=byRole(outputs,"input-set"),policy=byRole(outputs,"policy"),capability=byRole(outputs,"capability-snapshot"),boundary=byRole(outputs,"retained-boundary"),readiness=byRole(outputs,"readiness");
  if(run&&run.runId!==context.runId)errors.push("P00 RunConfigV1 runId is stale");
  if(policy&&(policy.pipelineId!=="p00-p13-v1"||policy.gateMode!=="enforce"||policy.paidApiBudgetUsd!==0))errors.push("P00 policy must enforce the current zero-paid pipeline");
  if(policy?.editorialModelOptions){try{const routing=readJson(contained(context.root,"build/config/llm_routing.json")),check=validateEditorialModelOptions(routing),group=routing.editorialModelOptions,taskSpecs=Object.fromEntries(group.tasks.map(name=>[name,routing.tasks[name]]));if(!check.ok||policy.editorialModelOptions.policyHash!==editorialPolicyHash(routing)||JSON.stringify(policy.editorialModelOptions.group)!==JSON.stringify(group)||JSON.stringify(policy.editorialModelOptions.taskSpecs)!==JSON.stringify(taskSpecs))errors.push("P00 editorial model option freeze differs from the current validated routing policy");}catch{errors.push("P00 editorial model option freeze cannot be validated against current routing");}}
  if(inputs&&(inputs.episodeId!==context.episode||inputs.jobId!==context.jobId))errors.push("P00 input set owner is stale");
  if(inputs){const roles=new Set();for(const file of inputs.files||[]){if(roles.has(file.role))errors.push(`P00 input role is duplicated: ${file.role}`);roles.add(file.role);try{const target=contained(context.root,file.path);if(!fs.lstatSync(target).isFile()||fs.lstatSync(target).isSymbolicLink())throw new Error();if(digest(target)!==file.sha256||fs.statSync(target).size!==file.bytes)errors.push(`P00 frozen input changed: ${file.role}`);}catch{errors.push(`P00 input is missing or unsafe: ${file.role}`);}}}
  if(boundary){if(boundary.episodeId!==context.episode||boundary.sourceJobId!==context.jobId)errors.push("P00 retained boundary owner is stale");const roles=new Set();for(const item of boundary.artifacts||[]){if(roles.has(item.role))errors.push(`P00 retained role is duplicated: ${item.role}`);roles.add(item.role);if(item.availability==="present"){try{const file=contained(context.root,item.path);if(!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink()||digest(file)!==item.sha256||fs.statSync(file).size!==item.bytes)errors.push(`retained artifact bytes changed: ${item.role}`);}catch{errors.push(`retained artifact is missing or unsafe: ${item.role}`);}}else if((boundary.requiredRoles||[]).includes(item.role))errors.push(`required retained artifact is absent: ${item.role}`);}}
  if(boundary?.availability!=="COMPLETE")errors.push("P00 requires a complete retained boundary");
  if(!capability||capability.profileId!==context.profile?.profileId||capability.engineCommit!==context.runConfig.engineCommit)errors.push("P00 capability snapshot binding is stale");
  if(readiness&&(readiness.status!=="PASS"||readiness.episodeId!==context.episode||readiness.runId!==context.runId||readiness.profileHash!==context.runConfig.profileHash||readiness.capabilityHash!==context.runConfig.capabilitySnapshotHash||readiness.routePolicyHash!==context.runConfig.policyHash))errors.push("P00 readiness is missing or stale");
  return result(errors);
}

export function validateP01({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P00.json")))errors.push("missing prerequisite P00");return result(errors);}
  for(const [role,name] of [["script-package","ScriptPackageV2"],["script-context","RetainedScriptContextV1"],["script-validation","PScriptValidationV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P01 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const pkg=byRole(outputs,"script-package"),contextArtifact=byRole(outputs,"script-context"),validation=byRole(outputs,"script-validation");
  if(pkg){const check=validateScriptPackage(pkg,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors.map(issue=>issue.message));if(pkg.episodeId!==context.episode)errors.push("P01 package episode is stale");}
  if(contextArtifact&&(contextArtifact.episodeId!==context.episode||contextArtifact.scriptHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 typed context does not bind the retained prose");if(contextArtifact&&context.policy?.productionLunaTransport){const checked=validateLunaReceipt(contextArtifact.extractionReceipt?.routeEvidence,{context,taskName:"p01-context-extract",policyHash:context.policy.productionLunaTransport.policyHash});if(!checked.ok||contextArtifact.extractionReceipt?.provider!=="codex-subscription"||contextArtifact.extractionReceipt?.model!=="gpt-6-luna"||contextArtifact.extractionReceipt?.accountId!==contextArtifact.extractionReceipt?.routeEvidence?.accountId||contextArtifact.extractionReceipt?.transport!==contextArtifact.extractionReceipt?.routeEvidence?.transport)errors.push(`P01 Luna extraction receipt is invalid: ${checked.reason||"actual identity mismatch"}`);}
  if(validation&&(validation.episodeId!==context.episode||validation.runId!==context.runId||validation.status!=="PASS"||validation.proseHash!==`sha256:${crypto.createHash("sha256").update(pkg?.scriptText||"").digest("hex")}`))errors.push("P01 validation evidence is stale");
  try{const p00=readJson(path.join(context.paths.receipts,"P00.json")),boundaryOutput=p00.outputs.find(row=>row.role==="retained-boundary"),boundary=readJson(contained(context.root,boundaryOutput.path));for(const row of boundary.artifacts.filter(item=>item.legacyStageId==="S06"&&item.role.includes("narration"))){const file=contained(context.root,row.path);if(digest(file)!==row.sha256)errors.push("retained narration bytes changed after P00");}const script=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-script.md");if(script&&pkg?.scriptHash!==script.sha256.slice(7))errors.push("P01 package prose hash differs from retained script bytes");const narration=boundary.artifacts.find(item=>item.legacyStageId==="S06"&&item.role==="script-narration.txt");if(narration){const findings=validateSpokenText(fs.readFileSync(contained(context.root,narration.path),"utf8"),{locale:"en-GB"});if(findings.length)errors.push("retained spoken narration contains numeric or invalid notation");}}catch(error){errors.push(`P01 retained boundary could not be verified: ${error.message}`);}
  return result(errors);
}

export function validateP02({context,outputs=[],phase="post"}={}) {
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P01.json")))errors.push("missing prerequisite P01");return result(errors);}
  for(const [role,name] of [["narration-alignment","NarrationAlignmentV1"],["alignment-binding","P02NarrationAlignmentV1"],["alignment-receipt","RequirementDerivationReceiptV1"]]){const value=byRole(outputs,role);if(!value){errors.push(`P02 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
  const alignment=byRole(outputs,"narration-alignment"),binding=byRole(outputs,"alignment-binding"),receipt=byRole(outputs,"alignment-receipt");
  if(alignment){const check=validateNarrationAlignment(alignment,{episodeId:context.episode});if(!check.valid)errors.push(...check.errors);if(alignment.words.some(word=>Object.hasOwn(word,"phoneme")||Object.hasOwn(word,"phonemes"))||Object.hasOwn(alignment,"phonemes"))errors.push("P02 word alignment may not contain phoneme data");}
  if(binding&&alignment){if(binding.beatWordSpans.length!==JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8")).beats.length||binding.chapterWordSpans.length!==8)errors.push("P02 retained word spans do not cover all beats and eight chapters");if(binding.audioInput.audioSha256!==alignment.audio?.sha256||binding.audioInput.durationMs!==alignment.audio?.durationMs||binding.audioInput.sampleRateHz!==alignment.audio?.sampleRateHz)errors.push("P02 retained-audio envelope differs from the word alignment");}
  if(binding){try{const intake=readJson(path.join(context.root,"build","intake",`${context.episode}.json`)),current=readJson(path.join(context.root,"build","intake","current_input_binding.json"));if(binding.audioInput.audioPath!==intake.inputs?.audio?.file||binding.audioInput.audioPath!==current.audio?.path||digest(contained(context.root,binding.audioInput.audioPath))!==`sha256:${binding.audioInput.audioSha256}`)errors.push("P02 retained-audio envelope does not bind the declared audio bytes");}catch(error){errors.push(`P02 retained-audio bytes could not be verified: ${error.message}`);}}
  if(receipt&&alignment&&(receipt.episodeId!==context.episode||receipt.alignmentHash!==alignment.provenance?.inputFingerprint||receipt.inputFingerprint!==alignment.provenance?.inputFingerprint||receipt.wordFrontier?.wordCount!==alignment.words?.length))errors.push("P02 alignment receipt does not bind the complete current word frontier");
  try{const transcript=readJson(path.join(context.root,"videos",context.episode,"build","transcript","audio.json")),bindingInput=readJson(path.join(context.root,"build","intake","current_input_binding.json")),episodeInput=readJson(path.join(context.root,"build","intake",`${context.episode}.json`));const declaredHash=transcript.audioSha256||transcript.audioHash||transcript.audio?.sha256,declaredFile=transcript.audioFile;if((declaredHash&&String(declaredHash).replace(/^sha256:/,"")!==bindingInput.audio?.sha256)||(declaredFile&&declaredFile!==episodeInput.inputs?.audio?.file)||transcript.audioDurationMs!==episodeInput.inputs?.audio?.durationMs||bindingInput.episode!==context.episode||episodeInput.inputs?.audio?.file!==bindingInput.audio?.path||!alignment||alignment.audio?.sha256!==bindingInput.audio?.sha256||alignment.audio?.durationMs!==episodeInput.inputs?.audio?.durationMs)errors.push("P02 transcript and intake audio binding is missing or stale");else if(digest(contained(context.root,episodeInput.inputs.audio.file))!==`sha256:${bindingInput.audio.sha256}`)errors.push("P02 retained audio bytes changed");}catch(error){errors.push(`P02 retained transcript/audio could not be verified: ${error.message}`);}
  return result(errors);
}

function setPayload(outputs,role){return byRole(outputs,role);}
function itemErrors(value,schemaName){return !value? [`missing ${schemaName}`]:validateJson(value,schema(schemaName));}
export function validateP03({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){for(const id of ["P00","P01","P02"])if(!fs.existsSync(path.join(context.paths.receipts,`${id}.json`)))errors.push(`missing prerequisite ${id}`);return result(errors);}
  const set=setPayload(outputs,"requirements"),opps=setPayload(outputs,"opportunities"),receipt=setPayload(outputs,"requirement-derivation-receipt");
  errors.push(...itemErrors(set,"VisualRequirementSetV1"),...itemErrors(opps,"PipelineArtifactSetV1"),...itemErrors(receipt,"RequirementDerivationReceiptV1"));
  if(set&&opps&&receipt){const align=JSON.parse(fs.readFileSync(path.join(context.root,"videos",context.episode,"build","transcript","narration_alignment.v1.json"),"utf8"));if(set.episodeId!==context.episode||opps.episodeId!==context.episode||opps.runId!==context.runId||opps.kind!=="opportunities")errors.push("P03 output identity or opportunity collection kind is stale");const receiptCheck=validateRequirementDerivationReceipt(receipt);if(!receiptCheck.valid||receipt.episodeId!==context.episode||set.receipt.inputFingerprint!==receipt.inputFingerprint)errors.push("P03 requirement derivation receipt is invalid or differs from output");const expected=deriveTreatmentOpportunities({requirements:set.requirements,narrationAlignment:align,capabilitySnapshot:context.capabilitySnapshot});if(JSON.stringify(expected)!==JSON.stringify(opps.items))errors.push("P03 opportunities do not derive from the immutable requirements");const base=new Map(set.requirements.filter(row=>row.kind==="base").map(row=>[row.beatId,row]));const pkg=JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8"));if(base.size!==pkg.beats.length||pkg.beats.some(row=>!base.has(row.beatId)))errors.push("P03 does not cover every primary beat");}
  return result(errors);
}
export function validateP04({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P03.json")))errors.push("missing prerequisite P03");return result(errors);}
  const preflight=setPayload(outputs,"provider-preflight"),candidates=setPayload(outputs,"candidates"),queries=setPayload(outputs,"query-ledger"),ledger=setPayload(outputs,"candidate-ledger"),material=setPayload(outputs,"source-materializations");
  for(const [value,name] of [[preflight,"ProviderPreflightV1"],[candidates,"PipelineArtifactSetV1"],[queries,"PipelineArtifactSetV1"],[ledger,"PipelineArtifactSetV1"],[material,"AssetMaterializationManifestV1"]])errors.push(...itemErrors(value,name));
  if(preflight){if(preflight.current!==true||preflight.providers.some(row=>!row.providerId||!['eligible','policy-ineligible'].includes(row.status)))errors.push("P04 provider preflight is stale or incomplete");}
  if(candidates&&queries&&ledger){if(candidates.kind!=="candidates"||queries.kind!=="queryLedger"||ledger.kind!=="candidateLedger")errors.push("P04 collection kind is invalid");if(queries.items.some(row=>["running","deferred"].includes(row.status)))errors.push("P04 transport-deferred or running provider page cannot be treated as exhausted");const byId=new Map(candidates.items.map(row=>[`${row.providerId}\0${row.candidateId}`,row]));if(candidates.items.some(row=>validateCandidateV2(row).length)||ledger.items.some(row=>row.status==="completed"&&row.candidateIds.some(id=>!byId.has(`${row.providerId}\0${id}`))))errors.push("P04 completed candidate ledger lacks its full CandidateV2 record");}
  return result(errors);
}
export function validateP05({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P04.json")))errors.push("missing prerequisite P04");return result(errors);}
  const checks=setPayload(outputs,"checks"),contexts=setPayload(outputs,"check-contexts"),candidates=setPayload(outputs,"candidates"),options=setPayload(outputs,"motion-options"),lunaCalls=byRole(outputs,"luna-call-receipts");
  for(const [value,name] of [[checks,"PipelineArtifactSetV1"],[contexts,"PipelineArtifactSetV1"],[candidates,"PipelineArtifactSetV1"],[options,"PipelineArtifactSetV1"]])errors.push(...itemErrors(value,name));
  if(!lunaCalls)errors.push("P05 Luna call receipt set is missing");else errors.push(...validateSchema(lunaCalls,schema("PLunaReceiptSetV1")));
  if(checks&&contexts&&candidates&&options){const candidateIds=new Set(candidates.items.map(row=>row.candidateId)),expected=new Set(options.items.flatMap(row=>row.options.map(option=>`${option.candidateId}\0${row.requirementId}`)));const seen=new Set();for(const check of checks.items){if(validateCandidateCheck(check).length)errors.push("P05 contains a malformed CandidateCheckV1");const key=`${check.candidateId}\0${check.requirementId}`;if(seen.has(key))errors.push("P05 repeats a candidate/requirement check");seen.add(key);if(!candidateIds.has(check.candidateId))errors.push("P05 check references a candidate outside P04");}if(expected.size!==seen.size||[...expected].some(key=>!seen.has(key)))errors.push("P05 check census does not cover every P04 option candidate/requirement pair");}
  if(lunaCalls&&checks){if(lunaCalls.episodeId!==context.episode||lunaCalls.runId!==context.runId)errors.push("P05 Luna call receipt set identity is stale");const seenCalls=new Set();for(const row of lunaCalls.calls||[]){const key=`${row.candidateHash}\0${row.requirementHash}`;if(seenCalls.has(key))errors.push("P05 repeats a Luna call receipt pair");seenCalls.add(key);const receipt=validateLunaReceipt(row.envelope,{context,taskName:"p05-relevance",policyHash:context.policy?.productionLunaTransport?.policyHash});if(!receipt.ok)errors.push(`P05 Luna call receipt is invalid: ${receipt.reason}`);if(!checks.items.some(check=>check.candidateHash===row.candidateHash&&check.requirementHash===row.requirementHash||check.checkedPair?.candidateHash===row.candidateHash&&check.checkedPair?.requirementHash===row.requirementHash))errors.push("P05 Luna call receipt does not match a checked pair");}}
  return result(errors);
}
export function validateP06({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P05.json")))errors.push("missing prerequisite P05");return result(errors);}
  const summary=setPayload(outputs,"inventory-summary"),matrix=setPayload(outputs,"coverage-matrix"),gate=setPayload(outputs,"inventory-gate"),recovery=setPayload(outputs,"recovery");for(const [value,name] of [[summary,"InventorySummaryV1"],[matrix,"CoverageMatrixV1"],[gate,"InventoryGateV1"],[recovery,"PRecoveryLedgerV1"]])errors.push(...itemErrors(value,name));
  if(summary&&matrix&&gate){const computed=buildCoverageMatrix(summary);if(JSON.stringify(computed)!==JSON.stringify(matrix))errors.push("P06 coverage matrix differs from the effective inventory summary");const verified=validateInventoryGate({summary,coverageMatrix:matrix});if(verified.status!=="PASS"||gate.status!=="PASS")errors.push(...verified.errors,"P06 essential inventory coverage is blocked");}
  return result(errors);
}
export function validateP07({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P06.json")))errors.push("missing prerequisite P06");return result(errors);}
  const allocation=byRole(outputs,"allocation"),overlays=byRole(outputs,"overlays"),tracking=byRole(outputs,"tracking"),review=byRole(outputs,"review"),gaps=byRole(outputs,"optional-gaps");
  for(const [v,n] of [[allocation,"StoryboardAllocationV1"],[overlays,"OverlayResolutionV1"],[tracking,"TrackingResultSetV1"],[review,"PIndependentReviewV1"],[gaps,"PGapSetV1"]])if(!v)errors.push(`P07 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(allocation&&overlays){try{const opportunities=readJson(path.join(context.root,byReceiptPath(context,"P03","opportunities")));const alignment=readJson(path.join(context.root,byReceiptPath(context,"P02","narration-alignment")));const candidates=readJson(path.join(context.root,byReceiptPath(context,"P06","candidates")));const inventory=readJson(path.join(context.root,byReceiptPath(context,"P06","inventory-summary")));const checked=validateStoryboardAllocation(allocation,{inventory:{...inventory,episodeId:context.episode,capabilitySnapshot:context.capabilitySnapshot},opportunities:{episodeId:context.episode,requirements:opportunities.items},wordAlignment:alignment});if(!checked.ok)errors.push(...checked.errors);const overlayCheck=validateOverlayResolution(overlays,{baseAllocation:allocation,options:[],wordAlignment:alignment});if(!overlayCheck.valid)errors.push(...overlayCheck.errors);const ids=new Set(candidates.items.map(row=>row.candidateId));if(allocation.beats.some(row=>!ids.has(row.candidateId)))errors.push("P07 allocation selects a candidate outside P06");}catch(error){errors.push(`P07 input binding failed: ${error.message}`);}}
  if(context.policy?.editorialModelOptions){optionReceiptErrors(allocation?.opusDecisionReceipt,"p07-base-allocation",context,errors);for(const beat of allocation?.beats||[])optionReceiptErrors(beat.opusDecisionReceipt,"p07-base-allocation",context,errors);optionReceiptErrors(overlays?.opusDecisionReceipt,"p07-overlay-resolution",context,errors);}
  if(review&&(review.verdict!=="PASS"||review.episodeId!==context.episode||review.runId!==context.runId||review.reviewerIdentity?.sessionId===review.producerIdentity?.sessionId||review.reviewerIdentity?.requestId===review.producerIdentity?.requestId))errors.push("P07 independent review is stale, rejected, or self-reviewed");if(context.policy?.productionLunaTransport&&review?.scope==="P07_COMPLETE"){const checked=validateLunaReceipt(review.routeEvidence,{context,taskName:"p07-independent-review",policyHash:context.policy.productionLunaTransport.policyHash});if(!checked.ok||review.route?.provider!=="codex-subscription"||review.route?.model!=="gpt-6-luna"||review.route?.accountId!==review.routeEvidence?.accountId||review.route?.transport!==review.routeEvidence?.transport)errors.push(`P07 Luna review route evidence is invalid: ${checked.reason||"route mismatch"}`);}
  if(context.policy?.editorialModelOptions&&review?.scope==="P07_COMPLETE"){const expected=[allocation?.opusDecisionReceipt?.routeEvidence,overlays?.opusDecisionReceipt?.routeEvidence];if(expected.some(x=>!x)||review.producerIdentities?.length!==2)errors.push("P07 complete review lacks both editorial producer identities");else{const actual=review.producerIdentities.map(x=>`${x.provider}/${x.model}/${x.sessionId}/${x.requestId}/${x.accountId||""}/${x.executionHash||""}`).sort(),wanted=expected.map(x=>`${x.provider}/${x.selectedModel}/${x.sessionId}/${x.requestId}/${x.accountId||""}/${x.executionHash}`).sort();if(JSON.stringify(actual)!==JSON.stringify(wanted))errors.push("P07 complete review producer identities differ from outputs");for(const x of expected)if(review.reviewerIdentity?.sessionId===x.sessionId||review.reviewerIdentity?.requestId===x.requestId)errors.push("P07 reviewer identity matches an editorial producer");if(!review.inputHashes?.allocation||!review.inputHashes?.overlays)errors.push("P07 complete review does not bind both artifacts");}}
  return result(errors);
}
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
export function validateP09({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P08.json")))errors.push("missing prerequisite P08");return result(errors);}
  const options=byRole(outputs,"options"),selection=byRole(outputs,"selection"),music=byRole(outputs,"music"),sfx=byRole(outputs,"sfx"),review=byRole(outputs,"review"),assets=byRole(outputs,"assets");
  for(const [v,n] of [[options,"PAudioOptionSetV1"],[selection,"PAudioSelectionV1"],[music,"MusicPlanV2"],[sfx,"SfxPlanV2"],[review,"PIndependentReviewV1"],[assets,"AssetMaterializationManifestV1"]])if(!v)errors.push(`P09 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(music&&sfx&&selection){try{const allocation=readJson(path.join(context.root,byReceiptPath(context,"P08","allocation"))),alignment=readJson(path.join(context.root,byReceiptPath(context,"P02","narration-alignment"))),binding=readJson(path.join(context.root,byReceiptPath(context,"P02","alignment-binding")));if(binding.audioInput.audioSha256!==alignment.audio?.sha256||digest(contained(context.root,binding.audioInput.audioPath))!==`sha256:${binding.audioInput.audioSha256}`)errors.push("P09 retained-audio envelope is stale");const selected=selection.selections.filter(row=>row.candidateId),audioOptions=[];for(const row of selected){const matches=(options?.options||[]).filter(option=>option.candidateId===row.candidateId);if(matches.length!==1)errors.push(`P09 selected audio candidate ${row.candidateId} does not resolve exactly once in the current options output`);else audioOptions.push(matches[0]);}for(const plan of [music,sfx]){const check=validateAudioCuePlan(plan,{allocation,audioOptions,wordAlignment:alignment,retainedAudioInput:binding.audioInput,silencePolicies:context.profile?.audioSilencePolicies||[]});if(!check.ok)errors.push(...check.errors);}}catch(error){errors.push(`P09 audio bindings failed: ${error.message}`);}}
  if(context.policy?.editorialModelOptions)optionReceiptErrors(selection?.decisionReceipt,"p09-audio-selection",context,errors);
  if(review&&(review.verdict!=="PASS"||review.episodeId!==context.episode||review.runId!==context.runId||review.reviewerIdentity?.sessionId===review.producerIdentity?.sessionId||review.reviewerIdentity?.requestId===review.producerIdentity?.requestId))errors.push("P09 independent review is invalid");if(context.policy?.productionLunaTransport){const luna=validateLunaReceipt(review?.routeEvidence,{context,taskName:"p09-independent-review",policyHash:context.policy.productionLunaTransport.policyHash});if(!luna.ok||review?.route?.provider!=="codex-subscription"||review?.route?.model!=="gpt-6-luna"||review?.route?.accountId!==review?.routeEvidence?.accountId||review?.route?.transport!==review?.routeEvidence?.transport)errors.push(`P09 Luna review route evidence is invalid: ${luna.reason||"route mismatch"}`);}if(context.policy?.editorialModelOptions&&selection?.decisionReceipt?.routeEvidence){const r=selection.decisionReceipt.routeEvidence;if(review?.producerIdentity?.sessionId!==r.sessionId||review?.producerIdentity?.requestId!==r.requestId||review?.producerIdentity?.executionHash!==r.executionHash||review?.inputHashes?.selection!==`sha256:${crypto.createHash("sha256").update(JSON.stringify(selection.decisionReceipt)).digest("hex")}`)errors.push("P09 review producer identity or selection binding is stale");}return result(errors);
}
export function validateP10({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P09.json")))errors.push("missing prerequisite P09");return result(errors);}
  const lock=byRole(outputs,"lock"),graph=byRole(outputs,"graph"),closure=byRole(outputs,"closure"),census=byRole(outputs,"census"),input=byRole(outputs,"chapter-input"),audioBinding=byRole(outputs,"retained-audio-binding");
  for(const [v,n] of [[lock,"StoryboardLockV2"],[graph,"RenderGraphV2"],[closure,"AssetClosureV1"],[census,"SelectedMediaCensusV3"],[input,"PChapterInputV1"],[audioBinding,"P02NarrationAlignmentV1"]])if(!v)errors.push(`P10 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(graph&&closure){const checked=validateRenderGraph(graph,{root:context.root});if(!checked.ok)errors.push(...checked.errors);if(renderGraphHash(buildAssetClosure(graph))!==renderGraphHash(closure)||closure.graphHash!==graph.graphHash)errors.push("P10 asset closure differs from the current render graph");}
  if(input&&(input.episodeId!==context.episode||input.runId!==context.runId||input.graphHash!==graph?.graphHash||input.closureHash!==closure?.closureHash||!input.chapters.length||input.narrationPath!==audioBinding?.audioInput?.audioPath||input.narrationSha256!==audioBinding?.audioInput?.audioSha256))errors.push("P10 chapter input identity or narration binding is stale");
  try{const prior=readJson(path.join(context.root,byReceiptPath(context,"P02","alignment-binding")));if(JSON.stringify(audioBinding)!==JSON.stringify(prior))errors.push("P10 retained-audio envelope changed after P02");if(audioBinding?.audioInput?.audioPath&&digest(contained(context.root,audioBinding.audioInput.audioPath))!==`sha256:${audioBinding.audioInput.audioSha256}`)errors.push("P10 retained narration bytes differ from the P02 envelope");}catch(error){errors.push(`P10 retained-audio binding failed: ${error.message}`);}return result(errors);
}
export function validateP11({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P10.json")))errors.push("missing prerequisite P10");return result(errors);}
  const audit=byRole(outputs,"chapter-audit"),manifest=byRole(outputs,"chapter-render-manifest");for(const [v,n] of [[audit,"PChapterAuditV1"],[manifest,"ChapterRenderManifestV1"]])if(!v)errors.push(`P11 output ${n} missing`);else errors.push(...validateSchema(v,schema(n)));
  if(audit&&manifest){const input=readJson(path.join(context.root,byReceiptPath(context,"P10","chapter-input")));const expected=input.chapters.map(row=>row.chapterId).sort(),actual=manifest.chapters.map(row=>row.id).sort();if(audit.status!=="PASS"||audit.chapters.some(row=>row.status!=="PASS")||JSON.stringify(expected)!==JSON.stringify(actual)||manifest.episodeId!==context.episode||manifest.runId!==context.runId||manifest.stageRunId!==context.stageRunId)errors.push("P11 audit or current render manifest does not cover every locked chapter");const legacy={episode:context.episode,chapters:manifest.chapters.map(row=>({id:row.id,dur:input.chapters.find(ch=>ch.chapterId===row.id)?.endMs/1000-input.chapters.find(ch=>ch.chapterId===row.id)?.startMs/1000}))};const checked=validateChapterManifest({manifest:legacy,root:context.root,episode:context.episode});if(!checked.ok)errors.push(...checked.errors);}
  return result(errors);
}
function byReceiptPath(context,stageId,role){const file=path.join(context.paths.receipts,`${stageId}.json`);const receipt=readJson(file),row=receipt.outputs.find(item=>item.role===role);if(!row)throw new Error(`${stageId} lacks output ${role}`);return row.path;}
function optionReceiptErrors(receipt,taskName,context,errors){const policy=context.policy?.editorialModelOptions;if(!policy)return;if(!receipt?.routeEvidence){errors.push(`${taskName} receipt lacks W363 route evidence`);return;}const checked=validateEditorialReceipt(receipt,{taskName,policy:{group:policy.group,policyHash:policy.policyHash},requireRouteEvidence:true});if(!checked.ok)errors.push(...checked.errors.map(x=>`${taskName}: ${x}`));}
export function validateP12({context,outputs=[],phase="post"}={}){
  const errors=[];
  if(phase==="pre"){
    if(!fs.existsSync(path.join(context.paths.receipts,"P11.json")))errors.push("missing prerequisite P11");
    return result(errors);
  }
  const payloads=new Map(outputs.map(row=>[row.role,row.payload]));
  const expected=[["chapter-audit","PChapterAuditV1"],["reviews","PIndependentReviewSetV1"],["assembly","PAssemblyIdentityV1"],["verification","DeliveryVerificationV3"]];
  for(const [role,name] of expected){const value=payloads.get(role);if(!value){errors.push(`P12 output ${role} is missing`);continue;}errors.push(...validateSchema(value,schema(name)).map(issue=>`${role}: ${issue}`));}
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
        return row.pass!==true||!chapter||row.inputHash!==chapter.sha256||checkIds.length!==6||new Set(checkIds).size!==6||["structure","sequence","text","layout","content","media"].some(id=>!checkIds.includes(id))||row.checks.some(check=>check.status!=="PASS");
      }))errors.push("P12 chapter QA is not complete, current, and passing");
    }
    const reviewRows=reviews.reviews||[],chapterReview=reviewRows.find(row=>row.scope==="P12_CHAPTERS"),finalReview=reviewRows.find(row=>row.scope==="P12_FINAL"),creative=reviewRows.find(row=>row.scope==="P12_CREATIVE");
    if(reviewRows.length!==3||!chapterReview||!finalReview||!creative||reviewRows.some(row=>row.verdict!=="PASS"))errors.push("P12 lacks passing chapter, final, and creative review receipts");
    const finalHash=`sha256:${assembly.finalHash}`;
    const expectedChapterItems=(manifest?.chapters||[]).map(row=>({itemId:`chapter:${row.id}`,sha256:`sha256:${row.sha256}`}));
    const currentReview=(review,scope,items)=>{
      if(!review)return false;
      const findings=(review.findings||[]).map(row=>row.itemId),observed=[...(review.observedMediaHashes||[])].sort(),expected=[...items.map(row=>row.sha256)].sort();
      const receipt=validateLunaReceipt(review.routeEvidence,{context,taskName:"p12-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});return receipt.ok&&review.episodeId===context.episode&&review.runId===context.runId&&review.scope===scope&&review.verdict==="PASS"&&review.route?.provider==="codex-subscription"&&review.route?.model==="gpt-6-luna"&&review.route?.transport===review.routeEvidence.transport&&review.route?.accountId===review.routeEvidence.accountId&&review.route?.reasoningEffort==="high"&&review.reviewerIdentity?.provider==="codex-subscription"&&review.reviewerIdentity?.model==="gpt-6-luna"&&review.producerIdentity?.sessionId!==review.reviewerIdentity?.sessionId&&review.producerIdentity?.requestId!==review.reviewerIdentity?.requestId&&findings.length===items.length&&JSON.stringify([...findings].sort())===JSON.stringify(items.map(row=>row.itemId).sort())&&observed.length===expected.length&&JSON.stringify(observed)===JSON.stringify(expected);
    };
    if(!currentReview(chapterReview,"P12_CHAPTERS",expectedChapterItems)||!currentReview(finalReview,"P12_FINAL",[{itemId:"assembled-final",sha256:finalHash}]))errors.push("P12 independent Luna reviews do not bind complete current chapter and final media coverage");
    if(chapterReview&&finalReview&&(chapterReview.reviewerIdentity?.sessionId===finalReview.reviewerIdentity?.sessionId||chapterReview.reviewerIdentity?.requestId===finalReview.reviewerIdentity?.requestId))errors.push("P12 chapter and final review identities are not independent");
    if(creative?.reviewerIdentity?.provider!=="claude-local"||creative?.reviewerIdentity?.model!=="claude-opus-5-5"||creative?.route?.provider!=="claude-local"||creative?.route?.model!=="claude-opus-5-5"||creative?.route?.reasoningEffort!=="high")errors.push("P12 creative acceptance is not from the configured Opus route");
    if(creative&&(creative.episodeId!==context.episode||creative.runId!==context.runId||creative.scope!=="P12_CREATIVE"||creative.producerIdentity?.sessionId!==finalReview?.reviewerIdentity?.sessionId||creative.producerIdentity?.requestId!==finalReview?.reviewerIdentity?.requestId||creative.reviewerIdentity?.sessionId===finalReview?.reviewerIdentity?.sessionId||creative.reviewerIdentity?.requestId===finalReview?.reviewerIdentity?.requestId||creative.inputHashes?.assembly!==`sha256:${crypto.createHash("sha256").update(JSON.stringify(assembly)).digest("hex")}`))errors.push("P12 Opus creative acceptance does not bind the current assembly and independent media review");
    const finalFile=contained(context.root,verification.final?.path||"");
    const summaryFile=path.join(context.root,"build/RUN_SUMMARY.md");
    if(assembly.stage!=="P12"||assembly.stageRunId!==context.stageRunId||assembly.classification!=="fresh-final-pass"||!fs.existsSync(summaryFile)||digestRaw(summaryFile)!==assembly.summaryHash||verification.status!=="delivery-verified"||verification.episode!==context.episode||verification.assemblyRunId!==assembly.assemblyRunId||verification.final?.path!==`videos/${context.episode}/${context.episode}_FINAL.mp4`||verification.final?.sha256!==assembly.finalHash||!fs.existsSync(finalFile)||digestRaw(finalFile)!==assembly.finalHash)errors.push("P12 delivery verification does not bind the current P12 assembly final");
  }
  return result(errors);
}
const reviewSetIdentity=value=>({episodeId:value.episodeId,runId:value.runId});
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
    if(completion.final?.path!==`videos/${episode}/${episode}_FINAL.mp4`||JSON.stringify(retention.final)!==JSON.stringify(completion.final)||JSON.stringify(close.final)!==JSON.stringify(completion.final)||purge.final?.sha256!==completion.final?.sha256||close.stage!=="P13"||close.status!=="complete"||purge.status!=="PURGED")errors.push("P13 retained final or close identity is invalid");
    const finalFile=contained(context.root,completion.final?.path||"");
    if(!fs.existsSync(finalFile)||digestRaw(finalFile)!==completion.final.sha256)errors.push("P13 retained final video is missing or changed");
    if((purge.removedPaths||[]).some(relative=>fs.existsSync(contained(context.root,relative))))errors.push("P13 purge receipt names transient media that still exists");
  }
  return result(errors);
}

export function validatePStage({root,episode,jobId,runId,stageId,stageRunId=null,phase="resume",outputs=[]}={}){
  const handler=validatePxx[stageId];
  if(!handler)return result([`no P gate handler for ${stageId||"(missing)"}`]);
  const context={root,episode,jobId,runId,stageRunId,paths:{receipts:path.join(root,"build/runtime/pipeline",episode,"receipts")}};
  const runConfig=outputs.find(row=>row.role==="run-config")?.payload;
  const capabilitySnapshot=outputs.find(row=>row.role==="capability-snapshot")?.payload;
  if(runConfig)context.runConfig=runConfig;
  if(capabilitySnapshot){context.capabilitySnapshot=capabilitySnapshot;context.profile={profileId:capabilitySnapshot.profileId};}
  return handler({context,outputs,phase});
}
export const validatePxx=Object.freeze({P00:validateP00,P01:validateP01,P02:validateP02,P03:validateP03,P04:validateP04,P05:validateP05,P06:validateP06,P07:validateP07,P08:validateP08,P09:validateP09,P10:validateP10,P11:validateP11,P12:validateP12,P13:validateP13});
