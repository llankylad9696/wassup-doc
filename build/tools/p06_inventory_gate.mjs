import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {buildCoverageMatrix,buildInventorySummary,validateInventoryGate} from "./lib/inventory_summary.mjs";
import {recoverPInventory} from "./lib/p_gap_recovery.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
export async function produceP06(context){
  const candidatesArtifact=readPArtifact({context,stageId:"P05",role:"candidates",schema:"PipelineArtifactSetV1"});
  const checksArtifact=readPArtifact({context,stageId:"P05",role:"checks",schema:"PipelineArtifactSetV1"});
  const contextsArtifact=readPArtifact({context,stageId:"P05",role:"check-contexts",schema:"PipelineArtifactSetV1"});
  const optionsArtifact=readPArtifact({context,stageId:"P05",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  let candidates=[...candidatesArtifact.items],checks=[...checksArtifact.items],checkContexts=[...contextsArtifact.items],options=structuredClone(optionsArtifact.items);
  const recoveryEntries=[];let summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts});let matrix=buildCoverageMatrix(summary);let gate=validateInventoryGate({summary,coverageMatrix:matrix});
  for(let round=1;gate.status!=="PASS"&&round<=context.policy.maxWideningRounds;round++){
    const gaps=summary.terminalGap.map(row=>opportunities.find(op=>op.opportunityId===row.opportunityId)).filter(Boolean);if(!gaps.length)break;
    const recovered=await recoverPInventory({context,gaps,round});recoveryEntries.push(...recovered.entries);
    if(recovered.status==="DEFERRED")throw Object.assign(new Error("P06 transport or decision route is deferred; semantic widening round was not consumed"),{code:"AUTH_UNAVAILABLE"});
    if(recovered.results?.length){for(let index=0;index<recovered.results.length;index++){const row=recovered.results[index],requirement=gaps[index];if(!requirement)throw Object.assign(new Error("P06 recovery result does not bind a current requirement"),{code:"SCHEMA_MISMATCH"});for(const candidate of row.candidates||[]){candidates.push(candidate);const reviewed=await adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot:context.capabilitySnapshot});checks.push(reviewed.check);if(!checkContexts.some(item=>item.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId))checkContexts.push(reviewed.checkContext);if(reviewed.check.checks.some(item=>item.status==="UNKNOWN"&&item.type==="technical"))throw Object.assign(new Error("recovered candidate lacks bounded technical evidence"),{code:"AUTH_UNAVAILABLE"});}if(row.motionOptions)options=mergeOptions(options,row.motionOptions);}}
    summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts});matrix=buildCoverageMatrix(summary);gate=validateInventoryGate({summary,coverageMatrix:matrix});
    if(gate.status!=="PASS"&&round===context.policy.maxWideningRounds)break;
  }
  if(gate.status!=="PASS")throw Object.assign(new Error(`P06 essential inventory is blocked: ${gate.errors.join("; ")}`),{code:"COVERAGE_BLOCK"});
  const recovery={schemaVersion:"PRecoveryLedgerV1",episodeId:context.episode,runId:context.runId,entries:recoveryEntries};
  const material=readPArtifact({context,stageId:"P05",role:"source-materializations",schema:"AssetMaterializationManifestV1"});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/inventory`;
  return {outputs:[
    {role:"inventory-summary",relativePath:`${base}/summary.json`,payload:summary,schema:"InventorySummaryV1"},
    {role:"coverage-matrix",relativePath:`${base}/coverage.json`,payload:matrix,schema:"CoverageMatrixV1"},
    {role:"inventory-gate",relativePath:`${base}/gate.json`,payload:gate,schema:"InventoryGateV1"},
    {role:"recovery",relativePath:`${base}/recovery.json`,payload:recovery,schema:"PRecoveryLedgerV1"},
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:set(context.episode,context.runId,"candidates",candidates),schema:"PipelineArtifactSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:set(context.episode,context.runId,"motionOptions",options),schema:"PipelineArtifactSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:material,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
function mergeOptions(current,delta){const map=new Map(current.map(row=>[row.requirementId,row]));for(const row of delta){const prior=map.get(row.requirementId);if(!prior)map.set(row.requirementId,structuredClone(row));else{const ids=new Set(prior.options.map(x=>x.optionId));prior.options.push(...row.options.filter(x=>!ids.has(x.optionId)));}}return [...map.values()];}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P06",argv,produce:produceP06});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
