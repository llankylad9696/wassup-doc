import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {buildCoverageMatrix,buildInventorySummary,validateInventoryGate} from "./lib/inventory_summary.mjs";
import {recoverPInventory} from "./lib/p_gap_recovery.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {qualifyProviderRoutes} from "./lib/p_media_adapters.mjs";
import {readAdoptedProviderQualification} from "./lib/provider_qualification_release.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
function mergeMaterialization(assets,incoming){const rows=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of rows)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting content, rights, or recipe identity`),{code:"STALE_CHECKPOINT"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
function mergeCandidate(candidates,incoming){const prior=candidates.find(row=>row.candidateId===incoming.candidateId);if(!prior){candidates.push(incoming);return;}if(prior.contentHash!==incoming.contentHash||sha(prior.rights)!==sha(incoming.rights)||prior.providerId!==incoming.providerId||prior.providerItemId!==incoming.providerItemId)throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes or rights across P06 recovery`),{code:"STALE_CHECKPOINT"});}
function currentP05Evidence(context) {
  const receiptSchema = JSON.parse(fs.readFileSync(
    new URL("../schemas/PipelineStageReceiptV1.schema.json", import.meta.url),
    "utf8"
  ));
  const readCurrent = stageId => {
    try {
      const bytes = fs.readFileSync(path.join(context.paths.receipts, `${stageId}.json`));
      const receipt = JSON.parse(bytes.toString("utf8"));
      if (validateJsonSchema(receipt, receiptSchema).length ||
          receipt.stageId !== stageId ||
          receipt.runId !== context.runId ||
          receipt.episodeId !== context.episode ||
          receipt.jobId !== context.jobId ||
          receipt.gate?.status !== "PASS" ||
          receipt.gate?.id !== `${stageId.toLowerCase()}-gate-v1`) {
        throw new Error("receipt contract mismatch");
      }
      return {bytes, receipt};
    } catch {
      throw Object.assign(
        new Error("P06 current P04/P05 receipt is missing or stale"),
        {code: "STALE_CHECKPOINT"}
      );
    }
  };
  const p05 = readCurrent("P05"), p04 = readCurrent("P04");
  return {
    p05ReceiptHash: crypto.createHash("sha256").update(p05.bytes).digest("hex"),
    inputManifestHashes: [
      `sha256:${crypto.createHash("sha256").update(p04.bytes).digest("hex")}`,
      ...p05.receipt.outputs.map(row => `sha256:${row.sha256}`),
    ].sort(),
  };
}
function currentQualification(context){try{return readAdoptedProviderQualification({root:context.root,episodeId:context.episode});}catch{return null;}}
export async function produceP06(context){
  const candidatesArtifact=readPArtifact({context,stageId:"P05",role:"candidates",schema:"PipelineArtifactSetV1"});
  const checksArtifact=readPArtifact({context,stageId:"P05",role:"checks",schema:"PipelineArtifactSetV1"});
  const contextsArtifact=readPArtifact({context,stageId:"P05",role:"check-contexts",schema:"PipelineArtifactSetV1"});
  const optionsArtifact=readPArtifact({context,stageId:"P05",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const material=structuredClone(readPArtifact({context,stageId:"P05",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  const p04Queries=readPArtifact({context,stageId:"P04",role:"query-ledger",schema:"PipelineArtifactSetV1"}).items;
  const p04Candidates=readPArtifact({context,stageId:"P04",role:"candidate-ledger",schema:"PipelineArtifactSetV1"}).items;
  const frontierHash=sha({runId:context.runId,queryLedger:p04Queries,candidateLedger:p04Candidates,candidates:readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"}).items});
  let candidates=[...candidatesArtifact.items],checks=[...checksArtifact.items],checkContexts=[...contextsArtifact.items],options=structuredClone(optionsArtifact.items);
  const recoveryEntries=[],lunaCalls=[];const currentEvidence={...currentP05Evidence(context),qualification:currentQualification(context)};let summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts});let matrix=buildCoverageMatrix(summary);let gate=validateInventoryGate({summary,coverageMatrix:matrix});
  for(let round=1;gate.status!=="PASS"&&round<=context.policy.maxWideningRounds;round++){
    const gaps=summary.terminalGap.map(row=>opportunities.find(op=>op.opportunityId===row.opportunityId)).filter(Boolean);if(!gaps.length)break;
    const recovered=await recoverPInventory({context,gaps,round,frontierHash,currentEvidence});recoveryEntries.push(...recovered.entries);
    if(recovered.results?.length){for(let index=0;index<recovered.results.length;index++){const row=recovered.results[index],requirement=gaps[index];if(!requirement)throw Object.assign(new Error("P06 recovery result does not bind a current requirement"),{code:"SCHEMA_MISMATCH"});if(row.disposition==="DEFERRED")continue;const cached=row.checkpointResult,checkStart=checks.length;let checkedCandidates=[];if(cached){for(const item of cached.candidates||[])mergeCandidate(candidates,item);checks.push(...(cached.checks||[]));for(const item of cached.checkContexts||[])if(!checkContexts.some(ctx=>ctx.requirement.opportunityId===item.requirement.opportunityId&&ctx.contextHash===item.contextHash))checkContexts.push(item);for(const asset of cached.materializations||[])mergeMaterialization(material.assets,asset);if(cached.options)options=mergeOptions(options,cached.options);checkedCandidates=cached.candidates||[];}else{for(const candidate of row.candidates||[]){const prior=checks.find(item=>item.candidateId===candidate.candidateId&&item.requirementId===requirement.opportunityId&&item.candidateHash===sha(candidate)&&item.requirementHash===sha(requirement)&&item.checkedPair?.sourceHash&&item.checkedPair?.contentHash===candidate.contentHash&&item.checkedPair?.requirementHash===sha(requirement));if(prior){checkedCandidates.push(candidate);continue;}const reviewed=await adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot:context.capabilitySnapshot});const checked=reviewed.checkedCandidate||candidate;mergeCandidate(candidates,checked);reviewed.check.candidateHash=sha(checked);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);if(reviewed.relevanceReceipt)lunaCalls.push(reviewed.relevanceReceipt);if(reviewed.materialization?.asset)mergeMaterialization(material.assets,reviewed.materialization.asset);if(!checkContexts.some(item=>item.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&item.contextHash===reviewed.checkContext.contextHash))checkContexts.push(reviewed.checkContext);if(reviewed.check.checks.some(item=>item.status==="UNKNOWN"&&item.type==="technical"))throw Object.assign(new Error("recovered candidate lacks bounded technical evidence"),{code:"AUTH_UNAVAILABLE"});checkedCandidates.push(checked);}}for(const asset of row.materializations||[])mergeMaterialization(material.assets,asset);if(row.materialization)mergeMaterialization(material.assets,row.materialization.asset||row.materialization);if(row.motionOptions)options=mergeOptions(options,row.motionOptions);if(!cached)recovered.persistGapResult?.(requirement.opportunityId,{candidates:checkedCandidates,checks:checks.slice(checkStart),checkContexts:checkContexts.filter(item=>item.requirement.opportunityId===requirement.opportunityId),materializations:material.assets.filter(item=>checkedCandidates.some(candidate=>candidate.candidateId===item.candidateId)),options:row.motionOptions||[],frontierHash,nextRound:round+1});}}
    if(recovered.status==="DEFERRED")throw Object.assign(new Error("P06 transport or decision route is deferred; semantic widening round was not consumed"),{code:"AUTH_UNAVAILABLE"});
    summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts});matrix=buildCoverageMatrix(summary);gate=validateInventoryGate({summary,coverageMatrix:matrix});
    if(gate.status!=="PASS"&&round===context.policy.maxWideningRounds)break;
  }
  if(gate.status!=="PASS")throw Object.assign(new Error(`P06 essential inventory is blocked: ${gate.errors.join("; ")}`),{code:"COVERAGE_BLOCK"});
  const recovery={schemaVersion:"PRecoveryLedgerV1",episodeId:context.episode,runId:context.runId,entries:recoveryEntries};
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/inventory`;
  return {outputs:[
    {role:"inventory-summary",relativePath:`${base}/summary.json`,payload:summary,schema:"InventorySummaryV1"},
    {role:"coverage-matrix",relativePath:`${base}/coverage.json`,payload:matrix,schema:"CoverageMatrixV1"},
    {role:"inventory-gate",relativePath:`${base}/gate.json`,payload:gate,schema:"InventoryGateV1"},
    {role:"recovery",relativePath:`${base}/recovery.json`,payload:recovery,schema:"PRecoveryLedgerV1"},
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:set(context.episode,context.runId,"candidates",candidates),schema:"PipelineArtifactSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"check-contexts",relativePath:`${base}/check_contexts.json`,payload:set(context.episode,context.runId,"checkContexts",checkContexts),schema:"PipelineArtifactSetV1"},
    {role:"luna-call-receipts",relativePath:`${base}/luna_call_receipts.json`,payload:{schemaVersion:"PLunaReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:lunaCalls},schema:"PLunaReceiptSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:set(context.episode,context.runId,"motionOptions",options),schema:"PipelineArtifactSetV1"},
    {role:"observations",relativePath:`${base}/observations.json`,payload:readPArtifact({context,stageId:"P05",role:"observations",schema:"PipelineArtifactSetV1"}),schema:"PipelineArtifactSetV1"},
    {role:"review-receipts",relativePath:`${base}/review_receipts.json`,payload:readPArtifact({context,stageId:"P05",role:"review-receipts",schema:"PipelineArtifactSetV1"}),schema:"PipelineArtifactSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:material,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
function mergeOptions(current,delta){const map=new Map(current.map(row=>[row.requirementId,row]));for(const row of delta){const prior=map.get(row.requirementId);if(!prior)map.set(row.requirementId,structuredClone(row));else{const ids=new Set(prior.options.map(x=>x.optionId));prior.options.push(...row.options.filter(x=>!ids.has(x.optionId)));}}return [...map.values()];}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P06",argv,produce:produceP06});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
