import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {buildQueryVariants,widenQueryVariant,validateQueryVariant} from "./query_builder.mjs";
import {loadProviderContract,contractHash} from "./provider_contracts.mjs";
import {qualifyProviderRoutes} from "./p_media_adapters.mjs";
import {providerAdapterFingerprint} from "./provider_clients.mjs";
import {readAdoptedProviderQualification} from "./provider_qualification_release.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {readPArtifact} from "./p_stage_runtime.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const hashPattern=/^[a-f0-9]{64}$/;
const plain=value=>String(value||"").replace(/^sha256:/," ").trim();
const keys=["entities","places","eras","exclusions"];
const schema=JSON.parse(fs.readFileSync(new URL("../../schemas/PRecoveryDecisionV1.schema.json",import.meta.url),"utf8"));
const stageReceiptSchema = JSON.parse(fs.readFileSync(
  new URL("../../schemas/PipelineStageReceiptV1.schema.json", import.meta.url),
  "utf8"
));
const judgeReceiptSchema=JSON.parse(fs.readFileSync(new URL("../../schemas/PJudgeReceiptSetV1.schema.json",import.meta.url),"utf8"));
const fail=(code,message)=>Object.assign(new Error(message),{code});
const contextFor=requirement=>requirement?.inventoryQuery?.protectedContext||requirement?.protectedContext||null;

export function buildPRecoveryDecision(input={}){
  const {context,requirement,priorVariant,resultVariant,round,frontierHash,p05ReceiptHash,inputManifestHashes=[],sourceCheckedPairs=[],sourceRelevanceReceipts=[],qualification,protectedContextQualificationHash}=input;
  const protectedContext=contextFor(requirement),qualificationIdentityDigest=qualification?.acceptedIdentityDigest||qualification?.projectionDigest||qualification?.binding?.projectionDigest||qualification?.snapshotHash;
  const value={schemaVersion:"PRecoveryDecisionV1",producer:"engine-approved-synonym-recovery-v1",episodeId:context?.episode,runId:context?.runId,parentStageId:"P06",requirementId:requirement?.opportunityId,requirementHash:sha(requirement),protectedContextHash:sha(protectedContext),p05ReceiptHash,inputManifestHashes:[...new Set(inputManifestHashes)].sort(),frontierHash,round,step:"add-approved-synonyms",priorVariant,resultVariant,contractHash:priorVariant?.contractHash,adapterFingerprint:input.adapterFingerprint,qualificationIdentityDigest,protectedContextQualificationHash,sourceCheckedPairHashes:sourceCheckedPairs.map(row=>row.checkedPair.candidateHash).sort(),sourceRelevanceReceiptHashes:sourceRelevanceReceipts.map(row=>sha(row)).sort(),decisionHash:null};
  const {decisionHash:_omit,...body}=value;value.decisionHash=sha(body);return value;
}

export function validatePRecoveryDecision(value,currentEvidence={}){
  const errors=validateSchema(value,schema);
  if(!errors.length){const {decisionHash,...body}=value;if(sha(body)!==decisionHash)errors.push("decisionHash is not canonical");}
  const {context,requirement,frontierHash,round,p05ReceiptHash,inputManifestHashes=[],sourceCheckedPairs=[],sourceRelevanceReceipts=[],qualification,adapterFingerprint,protectedContextQualificationHash,priorVariant,resultVariant}=currentEvidence;
  if(context&&requirement){if(value?.episodeId!==context.episode||value?.runId!==context.runId||value?.requirementId!==requirement.opportunityId||value?.requirementHash!==sha(requirement)||value?.protectedContextHash!==sha(contextFor(requirement)))errors.push("decision current episode, run, requirement, or context binding is stale");}
  if(frontierHash&&value?.frontierHash!==frontierHash||round&&value?.round!==round||p05ReceiptHash&&value?.p05ReceiptHash!==p05ReceiptHash)errors.push("decision current frontier, round, or P05 receipt binding is stale");
  if (!Array.isArray(inputManifestHashes) ||
      !Array.isArray(value?.inputManifestHashes) ||
      sha([...value.inputManifestHashes].sort()) !== sha([...inputManifestHashes].sort())) {
    errors.push("decision input manifest bindings are stale");
  }
  if (!Array.isArray(sourceCheckedPairs) ||
      sourceCheckedPairs.some(row => !hashPattern.test(String(row?.checkedPair?.candidateHash || ""))) ||
      !Array.isArray(value?.sourceCheckedPairHashes) ||
      sha([...value.sourceCheckedPairHashes].sort()) !==
        sha(sourceCheckedPairs.map(row => row.checkedPair.candidateHash).sort())) {
    errors.push("decision source checked-pair bindings are stale");
  }
  if (!Array.isArray(sourceRelevanceReceipts) ||
      !Array.isArray(value?.sourceRelevanceReceiptHashes) ||
      sha([...value.sourceRelevanceReceiptHashes].sort()) !==
        sha(sourceRelevanceReceipts.map(row => sha(row)).sort())) {
    errors.push("decision source relevance receipt bindings are stale");
  }
  if(qualification&&value?.qualificationIdentityDigest!==(qualification.acceptedIdentityDigest||qualification.projectionDigest||qualification.binding?.projectionDigest||qualification.snapshotHash))errors.push("decision qualification identity is stale");
  if(adapterFingerprint&&value?.adapterFingerprint!==adapterFingerprint||protectedContextQualificationHash&&value?.protectedContextQualificationHash!==protectedContextQualificationHash)errors.push("decision provider adapter or protected-context qualification binding is stale");
  if(priorVariant&&(sha(value?.priorVariant)!==sha(priorVariant)||value?.resultVariant?.canonicalKey===priorVariant.canonicalKey))errors.push("decision prior or result variant differs from current exact widening");
  if(resultVariant&&sha(value?.resultVariant)!==sha(resultVariant))errors.push("decision result variant is stale");
  return {ok:errors.length===0,errors};
}

function filesFor(context,stage){return path.join(context.root,"build","runtime","pipeline",context.episode,"receipts",`${stage}.json`);}
export function prefixedSha256(value){const text=String(value||"");return text.startsWith("sha256:")?text:`sha256:${text}`;}
function receiptHash(context,stage){const file=filesFor(context,stage);if(!fs.existsSync(file))throw fail("STALE_CHECKPOINT",`current ${stage} receipt is missing`);return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}
function loadP05(context) {
  try {
    const file = filesFor(context, "P05");
    const bytes = fs.readFileSync(file);
    const receipt = JSON.parse(bytes.toString("utf8"));
    if (validateSchema(receipt, stageReceiptSchema).length ||
        receipt.episodeId !== context.episode ||
        receipt.runId !== context.runId ||
        receipt.jobId !== context.jobId ||
        receipt.stageId !== "P05" ||
        receipt.gate?.status !== "PASS" ||
        receipt.gate?.id !== "p05-gate-v1") {
      throw fail("STALE_CHECKPOINT", "current P05 receipt identity is stale");
    }
    const artifactContext = {
      ...context,
      paths: {...context.paths, receipts: path.dirname(file)},
    };
    const get = role => readPArtifact({
      context: artifactContext, stageId: "P05", role,
    });
    const callSet=get("luna-call-receipts");
    if(validateSchema(callSet,judgeReceiptSchema).length||callSet.episodeId!==context.episode||callSet.runId!==context.runId)throw fail("STALE_CHECKPOINT","current P05 judge receipts are malformed or stale");
    return {
      receipt,
      p05ReceiptHash: crypto.createHash("sha256").update(bytes).digest("hex"),
      checks: get("checks").items || [],
      contexts: get("check-contexts").items || [],
      candidates: get("candidates").items || [],
      calls: callSet.calls,
      // Receipt output hashes are already "sha256:<hex>" (PRecoveryLedgerV1 refused "sha256:sha256:..." on the 2026-10-18 EP001 canary).
      manifestHashes: receipt.outputs.map(row => prefixedSha256(row.sha256)).sort(),
    };
  } catch (error) {
    if (error?.code === "STALE_CHECKPOINT") throw error;
    throw fail("STALE_CHECKPOINT", "current P05 receipt evidence is missing or stale");
  }
}

function eligibleSources({context,requirement,p05,protectedContextHash}){
  const candidateById=new Map(p05.candidates.map(row=>[row.candidateId,row]));
  const calls=p05.calls.filter(row=>plain(row.requirementHash)===sha(requirement));
  const eligible=[];
  for(const check of p05.checks.filter(row=>row.requirementId===requirement.opportunityId)){
    if(!candidateById.has(check.candidateId)||check.decision!=="REJECT"||!check.checkedPair||check.checkedPair.candidateHash!==check.candidateHash||check.checkedPair.contentHash!==candidateById.get(check.candidateId).contentHash||check.checkedPair.requirementHash!==sha(requirement))continue;
    const relevance=check.checks?.find(row=>row.type==="relevance");if(relevance?.status!=="REJECT")continue;
    const receipt=calls.find(row=>plain(row.candidateHash)===check.candidateHash&&plain(row.requirementHash)===sha(requirement));if(!receipt||validateSchema({schemaVersion:"PJudgeReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:[receipt]},judgeReceiptSchema).length)continue;
    const checkContext=p05.contexts.find(row=>row.contextHash===check.checkContextHash&&row.requirement?.opportunityId===requirement.opportunityId);if(!checkContext||sha(checkContext.requirement)!==sha(requirement))continue;
    if(contextFor(requirement)?.mode==="structured"){
      const assessment=check.checkedPair?.check?.protectedContextAssessment;
      if(!assessment||assessment.protectedContextHash!==protectedContextHash||[...keys].some(key=>!Array.isArray(assessment[key])||assessment[key].some(row=>row.verdict!=="SATISFIED")))continue;
    }
    eligible.push({check,receipt,candidate:candidateById.get(check.candidateId)});
  }
  return eligible;
}

export async function recoverProductionPInventory(request={}){
  const {context,gaps=[],round,semanticRounds,frontierHash,protectedGapContexts=[],resumeRecovery=[]}=request;
  if(!context||!Array.isArray(gaps)||!Number.isInteger(round)||round<1||round>2||semanticRounds!==round-1||!hashPattern.test(String(frontierHash||"")))throw fail("SCHEMA_MISMATCH","P06 production recovery request is malformed");
  const p05=loadP05(context),p04ReceiptHash=receiptHash(context,"P04"),qualification=qualifyProviderRoutes({context}),p04Receipt=JSON.parse(fs.readFileSync(filesFor(context,"P04"),"utf8")),p05Receipt=JSON.parse(fs.readFileSync(filesFor(context,"P05"),"utf8"));
  const p04get=role=>{const row=p04Receipt.outputs?.find(item=>item.role===role);if(!row)throw fail("STALE_CHECKPOINT",`P04 ${role} artifact is missing`);return JSON.parse(fs.readFileSync(path.resolve(context.root,row.path),"utf8"));};
  const p05get=role=>{const row=p05Receipt.outputs?.find(item=>item.role===role);if(!row)throw fail("STALE_CHECKPOINT",`P05 ${role} artifact is missing`);return JSON.parse(fs.readFileSync(path.resolve(context.root,row.path),"utf8"));};
  const queryLedger=p05get("query-ledger").items,candidateLedger=p05get("candidate-ledger").items,p05Candidates=p05get("candidates").items,p04Options=p04get("motion-options").items;
  const recomputedFrontierHash=crypto.createHash("sha256").update(JSON.stringify({runId:context.runId,queryLedger,candidateLedger,candidates:p05Candidates})).digest("hex");if(recomputedFrontierHash!==frontierHash)throw fail("STALE_CHECKPOINT","P06 recovery frontier hash does not bind current P05 artifacts");
  if(!qualification.eligibleProviderIds.length||!qualification.qualificationBinding)return gaps.map(gap=>({gapId:gap.opportunityId,disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[`sha256:${p04ReceiptHash}`,...p05.manifestHashes],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"CAPABILITY_UNAVAILABLE",action:"STOP",message:"current W401 provider qualification is unavailable",retryable:false}}));
  const adopted=readAdoptedProviderQualification({root:context.root,episodeId:context.episode});
  const results=[];
  const orderedGaps=[...gaps].sort((a,b)=>String(a.opportunityId).localeCompare(String(b.opportunityId)));
  for(const requirement of orderedGaps){
    const resume=resumeRecovery.find(row=>row.requirementId===requirement.opportunityId)?.pending||null;
    const protectedContext=contextFor(requirement),protectedContextHash=sha(protectedContext),source=eligibleSources({context,requirement,p05,protectedContextHash});
    const contextRow=protectedGapContexts.find(row=>row.requirementId===requirement.opportunityId);if(!contextRow||contextRow.protectedContextHash!==protectedContextHash||sha(contextRow.protectedContext)!==protectedContextHash)throw fail("STALE_CHECKPOINT","P06 protected gap context binding is stale");
    const allPriorOptions=p04Options.filter(row=>row.requirementId===requirement.opportunityId).flatMap(row=>row.options||[]);
    const allRequirementQueries=queryLedger.filter(row=>row.requirementId===requirement.opportunityId);
    if(allRequirementQueries.some(row=>["running","deferred"].includes(row.status)))throw fail("AUTH_UNAVAILABLE","P04 frontier has a running or transport-deferred query");
    const eligibleVariantIds=new Set(source.map(row=>row.candidate.provenance?.queryVariantId).filter(Boolean));
    for(const variantId of [...eligibleVariantIds]){
      const optionsForVariant=allPriorOptions.filter(option=>option.queryVariantId===variantId),fullyRejected=optionsForVariant.length>0&&optionsForVariant.every(option=>{const check=p05.checks.find(row=>row.candidateId===option.candidateId&&row.requirementId===requirement.opportunityId);return check?.decision==="REJECT"&&check.checks?.find(row=>row.type==="relevance")?.status==="REJECT"&&source.some(row=>row.check===check);});
      if(!fullyRejected)eligibleVariantIds.delete(variantId);
    }
    const eligibleSource=source.filter(row=>eligibleVariantIds.has(row.candidate.provenance?.queryVariantId));
    if(!eligibleSource.length){results.push({disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[`sha256:${p04ReceiptHash}`,...p05.manifestHashes],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"no current authenticated completed P05 relevance rejection is eligible for widening",retryable:false}});continue;}
    const providerIds=[...new Set(eligibleSource.map(row=>row.candidate.providerId))].filter(id=>qualification.eligibleProviderIds.includes(id)).sort();let variants=[];
    for(const providerId of providerIds){
      const contract=loadProviderContract(context.root,providerId),initial=buildQueryVariants({requirement,providerId,contract,protectedContext});
      for(const prior of initial){const currentP04=eligibleSource.some(row=>row.candidate.provenance?.queryVariantId===prior.variantId)||eligibleSource.some(row=>row.check.checkedPair?.source?.provenance?.queryVariantId===prior.variantId);if(!currentP04||!allRequirementQueries.some(row=>row.queryVariantId===prior.variantId&&row.status==="completed"))continue;try{const resultVariant=widenQueryVariant({previous:prior,step:"add-approved-synonyms",contract});variants.push({prior,resultVariant,contract});}catch(error){if(/duplicate query variant|widening produced/i.test(error.message))continue;throw error;}}
    }
    if(resume?.pendingVariants){const saved=resume.pendingVariants.map(row=>({priorVariant:row.priorVariant,resultVariant:row.resultVariant}));const current=variants.map(row=>({priorVariant:row.prior,resultVariant:row.resultVariant}));if(sha(saved)!==sha(current))throw fail("STALE_CHECKPOINT","pending P06 recovery query differs from the exact checkpointed variant set");}
    if(!variants.length){results.push({disposition:"BLOCKED",variantKeys:[],inputManifestHashes:p05.manifestHashes,outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"approved synonym widening produced no new current variant",retryable:false}});continue;}
    variants.sort((a,b)=>a.prior.requirementId.localeCompare(b.prior.requirementId)||a.prior.providerId.localeCompare(b.prior.providerId)||a.prior.canonicalKey.localeCompare(b.prior.canonicalKey));
    const produced=[];let deferred=null;
    for(const item of variants){
      const qualificationRow=adopted.snapshot.rows.find(row=>row.providerId===item.prior.providerId);if(!qualificationRow||qualificationRow.status!=="qualified"){deferred={code:"CAPABILITY_UNAVAILABLE",message:"provider qualification expired before recovery dispatch"};break;}
      const adapterFingerprint=providerAdapterFingerprint(item.prior.providerId),protectedQualification=qualification.protectedContextByProvider?.[item.prior.providerId];
      if(protectedContext?.mode==="structured"&&(!protectedQualification||protectedQualification.adapterFingerprint!==adapterFingerprint)){deferred={code:"CAPABILITY_UNAVAILABLE",message:"structured context capability is not current for recovery provider"};break;}
      const sourcePairs=eligibleSource.map(row=>row.check).filter(check=>check.checkedPair?.source?.providerId===item.prior.providerId&&check.checkedPair?.source?.provenance?.queryVariantId===item.prior.variantId),sourceReceipts=eligibleSource.filter(row=>row.check.checkedPair?.source?.providerId===item.prior.providerId&&row.check.checkedPair?.source?.provenance?.queryVariantId===item.prior.variantId).map(row=>row.receipt);
      const manifestHashes=[`sha256:${p04ReceiptHash}`,...p05.manifestHashes];
      const decisionQualification=adopted;
      const decision=buildPRecoveryDecision({context,requirement,priorVariant:item.prior,resultVariant:item.resultVariant,round,frontierHash,p05ReceiptHash:p05.p05ReceiptHash,inputManifestHashes:manifestHashes,sourceCheckedPairs:sourcePairs,sourceRelevanceReceipts:sourceReceipts,qualification:decisionQualification,adapterFingerprint,protectedContextQualificationHash:protectedQualification?sha(protectedQualification):sha(null)});
      const valid=validatePRecoveryDecision(decision,{context,requirement,frontierHash,round,p05ReceiptHash:p05.p05ReceiptHash,inputManifestHashes:manifestHashes,sourceCheckedPairs:sourcePairs,sourceRelevanceReceipts:sourceReceipts,qualification:decisionQualification,adapterFingerprint,protectedContextQualificationHash:protectedQualification?sha(protectedQualification):sha(null),priorVariant:item.prior,resultVariant:item.resultVariant});
      if(!valid.ok)throw fail("SCHEMA_MISMATCH",`engine recovery decision failed validation: ${valid.errors.join("; ")}`);
      const discovery=await (await import("./p_media_adapters.mjs")).adaptS12ProviderFrontier({context,requirements:[requirement],queries:[item.resultVariant]});
      if(discovery.frontier?.status==="deferred"||discovery.frontier?.status==="running"){const query=discovery.frontier.queryLedger?.find(row=>row.status==="deferred"||row.status==="running");deferred=query?.errors?.at(-1)||{code:"TRANSPORT_FAILURE",message:"provider recovery frontier deferred"};break;}
      const {discoverMotionOptions}=await import("../p04_discovery.mjs"),discovered=discoverMotionOptions({requirements:[requirement],providerFrontier:discovery.frontier,channelProfile:context.profile,capabilitySnapshot:context.capabilitySnapshot}),options=discovered.motionOptionLedgers[0]?.options||[];
      produced.push({decision,candidates:discovery.frontier?.candidateRecords||[],motionOptionLedgers:discovered.motionOptionLedgers,dataSources:discovered.dataSourceLedger.sources,variant:item.resultVariant,sourceCheckedPairs:sourcePairs,sourceRelevanceReceipts:sourceReceipts,adapterFingerprint,protectedContextQualificationHash:protectedQualification?sha(protectedQualification):sha(null),priorVariant:item.prior,resultVariant:item.resultVariant});
    }
    if(deferred){results.push({disposition:"DEFERRED",variantKeys:produced.map(row=>row.variant.canonicalKey),pendingVariants:variants.map(row=>({priorVariant:row.prior,resultVariant:row.resultVariant})),inputManifestHashes:[`sha256:${p04ReceiptHash}`,...p05.manifestHashes],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:deferred.code||"TRANSPORT_FAILURE",action:"DEFER",message:String(deferred.message||"provider recovery deferred"),retryable:true,nextEligibleAt:deferred.nextEligibleAt||null}});continue;}
    const allCandidates=produced.flatMap(row=>row.candidates),first=produced[0];
    if(!allCandidates.length){results.push({disposition:"BLOCKED",variantKeys:produced.map(row=>row.variant.canonicalKey),inputManifestHashes:[`sha256:${p04ReceiptHash}`,...p05.manifestHashes],outputManifestHashes:[],actualDecisionReceipt:first?{schemaVersion:"PRecoveryDecisionV1",...first.decision}:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"approved synonym frontier produced no candidates",retryable:false}});continue;}
    results.push({disposition:"RESOLVED",variantKeys:produced.map(row=>row.variant.canonicalKey),inputManifestHashes:[`sha256:${p04ReceiptHash}`,...p05.manifestHashes],outputManifestHashes:[],actualDecisionReceipt:first.decision,decisions:produced.map(row=>row.decision),decisionEvidence:produced.map(row=>({sourceCheckedPairs:row.sourceCheckedPairs,sourceRelevanceReceipts:row.sourceRelevanceReceipts,adapterFingerprint:row.adapterFingerprint,protectedContextQualificationHash:row.protectedContextQualificationHash,priorVariant:row.priorVariant,resultVariant:row.resultVariant})),candidates:allCandidates,motionOptions:produced.flatMap(row=>row.motionOptionLedgers||[]),dataSources:produced.flatMap(row=>row.dataSources||[]),protectedGapContexts});
  }
  return results.map((row,index)=>({...row,gapId:orderedGaps[index].opportunityId,dataSources:row.dataSources||[]}));
}
