import crypto from "node:crypto";
import {isProviderMaterializationError} from "./candidate_batch_integrity.mjs";
import {resolveChannelStandardsPath} from "./channel_standards.mjs";
import fs from "node:fs";
import path from "node:path";
import {createRunConfig, sha256Hex, canonicalizeForHash, pStageReceiptContentIdentity} from "./stage_input_fingerprint.mjs";
import {createArtifactManifest, validateArtifactManifest} from "./artifact_manifest.mjs";
import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {appendArtifactJournalEntry, readArtifactJournal} from "./artifact_journal.mjs";
import {openCheckpointStore} from "./checkpoint_store.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {renameWithRetry} from "./files.mjs";
import {requirePStageContext} from "./stage_context.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {validatePxx} from "./p_stage_gates.mjs";
import {buildPGateContext} from "./p_gate_context.mjs";
export {buildPGateContext} from "./p_gate_context.mjs";
import {loadTreatmentRegistry} from "./treatment_registry.mjs";
import {buildCapabilitySnapshot,validateCapabilitySnapshot} from "./capability_registry.mjs";
import {loadTreatmentQualifications,qualificationInputsHash} from "./qualification_identity.mjs";
import {loadDeliveryProfile} from "./delivery_profiles.mjs";
import {resolveApprovedProfile,loadBoundP00Context,assessP00Currency} from "./p00_context.mjs";
import {scriptAuthoringPaths} from "../validate_script_package.mjs";
import {execFileSync} from "node:child_process";
import {redactSecretText} from "./secret_redaction.mjs";
import {readEngineGateMode} from "./engine_gate.mjs";
import {openStageRetryStore,stageInputIdentity,stageRouteHealthHash,computePStageInputIdentity,reuseOrCreateWorkUnit,stageGateContentHash,currentAdoptedEngineTreeHash} from "./stage_retry_store.mjs";
import {latestPEngineRebind,rebindLedgerFile} from "./p_engine_rebind_ledger.mjs";
import {writePreRunStageResult} from "./p_pre_run_result.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./p_luna_routes.mjs";
import {buildPipelinePolicy} from "./p_pipeline_policy.mjs";
import {pRouteInputHashes,pRouteTaskStage,ROUTE_PREFIX} from "./p_route_identity.mjs";
import {frozenComponentDecision,restoreArchivedStage} from "./p_engine_rebind.mjs";
import {validatePMediaObservationCoverage} from "./p_media_observation_packets.mjs";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {buildTreatmentFitCatalog,essentialRuleFitErrors} from "./treatment_ranking.mjs";
import {appendReuseLedgerRow,readReuseLedger,summarizeReuseLedger,reuseComponentDigests,reuseIdentitySha256,compareReuseComponents} from "./reuse_ledger.mjs";
import {classifyReuseAudit,stageDeclaredReadSet,changedStageInputs,queueStageReuseDefect} from "./reuse_audit.mjs";
import {stableReuseProjection} from "./reuse_identity.mjs";
import {fileURLToPath} from "node:url";
import {appendStageTimingEvents} from "./stage_timing.mjs";
import {checkStageStorage} from "./production_storage.mjs";
import {appendLedgerEntry} from "./run_ledger.mjs";

const STAGES = new Set(Array.from({length: 14}, (_, i) => `P${String(i).padStart(2,"0")}`));
const P_RUNTIME_MODULE_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../..");
const P_ADAPTER_TOOLS = Object.freeze({
  "p12-guarded-concat": Object.freeze({stageId:"P12",tool:"guarded-concat",scope:"CONCAT"}),
  "p12-final-media-audit": Object.freeze({stageId:"P12",tool:"final-media-audit",scope:"FINAL_MEDIA_AUDIT"}),
  "p12-delivery-verification": Object.freeze({stageId:"P12",tool:"delivery-verification",scope:"DELIVERY_VERIFY"}),
});
const schema = name => JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), "utf8"));
const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
const hashFile = file => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
const validateArtifactPayload = (payload, schemaName) => validateSchema(payload, schema(schemaName));
export function channelBenchmarkPath(root = process.cwd()) {
  const projectFile = path.join(path.resolve(root), "build/channel_project.json");
  if (!fs.existsSync(projectFile)) return null;
  let project;
  try { project = json(projectFile); }
  catch (error) { throw new Error(`build/channel_project.json is unreadable or invalid JSON: ${error.message}`); }
  const strategy = typeof project?.domainStrategy === "string" ? project.domainStrategy.trim() : "";
  if (!strategy) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(strategy) || strategy === "." || strategy === "..") {
    throw new Error("build/channel_project.json domainStrategy must be a safe path segment");
  }
  return `research/channels/${strategy}/benchmark/benchmark.json`;
}
const safeRelative = p => typeof p === "string" && p.length > 0 && !p.includes("\0") && !path.isAbsolute(p) && !path.win32.isAbsolute(p) && !/^[a-z]:/i.test(p) && p.replaceAll("\\","/").split("/").every(x=>x && x!=="." && x!=="..");
const contained = (root, rel) => { if(!safeRelative(rel)) throw new Error("unsafe project-relative artifact path"); const f=path.resolve(root,rel); if(!f.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("artifact path escapes project root"); return f; };
export function validatePStageResult(value){const errors=validateSchema(value,schema("PipelineStageResultV1"));if(value?.status==="COMPLETE"){if(typeof value.receiptPath!=="string"||!value.receiptPath||typeof value.receiptHash!=="string"||value.error!==null||value.nextEligibleAt!==null)errors.push("COMPLETE result must bind a receipt and have no error or eligibility time");}else if(["DEFERRED","BACKOFF","BLOCKED"].includes(value?.status)){if(value.receiptPath!==null||value.receiptHash!==null||!value.error||typeof value.error!=="object")errors.push("failure result must contain a typed error and no receipt");}else errors.push("stage result status is invalid");return {ok:errors.length===0,errors};}
function atomic(file, bytes) { fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp,bytes,{flag:"wx"}); const fd=fs.openSync(tmp,"r+"); try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);} renameWithRetry(tmp,file,{removeSourceOnFailure:true}); }
function parseArgs(argv) { const out={}; for(let i=0;i<argv.length;i++){const k=argv[i]; if(!["--episode","--job"].includes(k)||out[k]||!argv[i+1]||argv[i+1].startsWith("--")) throw new Error("unsupported or incomplete stage arguments"); out[k]=argv[++i];} if(Object.keys(out).length!==2) throw new Error("--episode and --job are required"); return out; }
export function buildP00FreezeIdentity({root,episode,job}={}) {
    // A typed undeclared/unverifiable rebind decision must never become a fresh P00 run.
    const pointerFile=contained(root,`build/runtime/pipeline/${episode}/current.json`);
    if(fs.existsSync(pointerFile)){
      let pointer;try{pointer=json(pointerFile);}catch(error){throw Object.assign(new Error(`REBIND_UNVERIFIABLE: current pointer is malformed: ${error.message}`),{code:"REBIND_UNVERIFIABLE",action:"BLOCK_RUN",retryable:false});}
      if(typeof pointer?.runId!=="string"||!pointer.runId)throw Object.assign(new Error("REBIND_UNVERIFIABLE: current run identity is unavailable"),{code:"REBIND_UNVERIFIABLE",action:"BLOCK_RUN",retryable:false});
      const decision=latestPEngineRebind({root,episode,runId:pointer.runId});
      const markerFile=contained(root,`build/runtime/pipeline/${episode}/runs/${pointer.runId}/rebind_hard_failure.json`);
      let marker=null;if(fs.existsSync(markerFile)){try{marker=json(markerFile);}catch{throw Object.assign(new Error("REBIND_UNVERIFIABLE: hard failure marker is malformed"),{code:"REBIND_UNVERIFIABLE",action:"BLOCK_RUN",retryable:false});}}
      const currentHead=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
      if(marker&&marker.head===currentHead||decision?.action==="hard-failure"&&decision.engineCommit===currentHead){const blocked=marker||decision;
        throw Object.assign(new Error(`${blocked.code}: ${blocked.component}: ${blocked.reason}`),{code:blocked.code,action:"BLOCK_RUN",retryable:false});}
    }
    const channel=json(contained(root,"build/channel_project.json")), profileId=String(channel.profileId||channel.channelProfileId||"").trim();if(!profileId)throw new Error("channel project must explicitly select profileId");
    const selected=resolveApprovedProfile({root,profileId}),profile=selected.profile;
    let engineCommit="";try{engineCommit=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();}catch{throw new Error("current engine commit could not be resolved");}
    const registry=loadTreatmentRegistry(root),qualifications=loadTreatmentQualifications({root,registry}),qualificationInputs=qualificationInputsHash(root),capabilityInput={registry,qualifications,engineCommit,profileId,qualificationInputsHash:qualificationInputs},capabilitySnapshot=buildCapabilitySnapshot(capabilityInput);validateCapabilitySnapshot(capabilitySnapshot,capabilityInput);/* throws a typed error when invalid; returns true */
    {const fitErrors=essentialRuleFitErrors({profile,catalog:buildTreatmentFitCatalog({root,capabilitySnapshot})});if(fitErrors.length)throw new Error(fitErrors[0]);}
    const delivery=loadDeliveryProfile(root,channel.deliveryProfileId||null);
    const authoring=scriptAuthoringPaths({root,episode}),inputHashes={};const addHash=(name,file)=>{if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())throw new Error(`required P00 input is missing: ${name}`);inputHashes[name]=hashFile(file);};
    const jobProjection={jobId:job.jobId,episode,revision:job.revision??0,inputs:job.inputs||{},pipelineId:job.pipelineId||null};inputHashes["job-input-descriptor"]=sha256Hex(canonicalizeForHash(jobProjection));addHash(`production/reservations/${episode}/reservation.json`,contained(root,`production/reservations/${episode}/reservation.json`));addHash("build/channel_project.json",contained(root,"build/channel_project.json"));addHash("build/config/channel_profiles.json",contained(root,"build/config/channel_profiles.json"));const benchmarkPath=channelBenchmarkPath(root);if(benchmarkPath){const benchmarkFile=contained(root,benchmarkPath);if(fs.existsSync(benchmarkFile)){try{if(!fs.lstatSync(benchmarkFile).isFile())throw new Error("must be a regular file");const benchmark=json(benchmarkFile),benchmarkSchema=schema("BenchmarkV1"),metricsSchema=benchmarkSchema?.properties?.videos?.items?.properties?.metrics;if(Array.isArray(metricsSchema?.anyOf)){metricsSchema.oneOf=metricsSchema.anyOf;delete metricsSchema.anyOf;}const errors=validateSchema(benchmark,benchmarkSchema);if(!benchmark||typeof benchmark!=="object"||Array.isArray(benchmark)||benchmark.schemaVersion!=="BenchmarkV1"||errors.length)throw new Error(errors.slice(0,8).join("; ")||"schemaVersion must be BenchmarkV1");inputHashes[benchmarkPath]=hashFile(benchmarkFile);}catch(error){throw new Error(`P00 channel benchmark is invalid at ${benchmarkPath}: ${error.message}`);}}}{/* P12 packaging reads channel standards only through these P00-frozen hashes. */const intelligence=contained(root,"build/intelligence/channel_profile.json");if(fs.existsSync(intelligence)){addHash("build/intelligence/channel_profile.json",intelligence);const channelProfile=JSON.parse(fs.readFileSync(intelligence,"utf8")),standardsFile=channelProfile?.channel_id||channelProfile?.channel_standards_file||channelProfile?.channelStandardsFile?resolveChannelStandardsPath(root,channelProfile):null;if(standardsFile&&fs.existsSync(standardsFile))addHash(path.relative(root,standardsFile).replaceAll("\\","/"),standardsFile);}}addHash("build/config/treatment_registry.json",registry.file);addHash("build/config/delivery_profiles.json",contained(root,"build/config/delivery_profiles.json"));addHash("build/config/provider_contracts.json",contained(root,"build/config/provider_contracts.json"));addHash("build/config/provider_registry.json",contained(root,"build/config/provider_registry.json"));addHash("build/config/provider_rate_limits.json",contained(root,"build/config/provider_rate_limits.json"));addHash("build/config/worker_orchestration.json",contained(root,"build/config/worker_orchestration.json"));addHash("production/SUPERVISOR_POLICY.json",contained(root,"production/SUPERVISOR_POLICY.json"));addHash("production/EXECUTION_MAP.json",contained(root,"production/EXECUTION_MAP.json"));for(let number=0;number<=13;number++){const stage=`P${String(number).padStart(2,"0")}`;inputHashes[`build/tools/lib/p_stage_gates/${stage}.mjs`]=stageGateContentHash(root,stage);}inputHashes["build/gate_manifest.json"]=inputHashes["build/tools/lib/p_stage_gates/P00.mjs"];
    for(const rel of authoring.inputs){/* P02 produces narration_alignment.v1.json: freezing a prior run's copy made every later run's P02 find P00 stale (2026-10-11). */if(path.basename(rel)==="narration_alignment.v1.json")continue;addHash(rel,contained(root,rel));}for(const rel of ["assets/TH_Converted.mp3",`videos/${episode}/build/transcript/audio.json`,"build/config/narration_profile.json",`build/intake/${episode}.json`,`build/intake/current_input_binding.json`,...(["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>`scripts/${episode}/${name}`))])addHash(rel,contained(root,rel));
    addHash("build/config/provider_query_profiles.json",contained(root,"build/config/provider_query_profiles.json"));
    addHash("build/config/media_review_policy.json",contained(root,"build/config/media_review_policy.json"));
    addHash("build/config/channel_target_locks.json",contained(root,"build/config/channel_target_locks.json"));
    addHash("build/config/platform_compliance_policy.json",contained(root,"build/config/platform_compliance_policy.json"));
    addHash("build/config/platform_compliance_locks.json",contained(root,"build/config/platform_compliance_locks.json"));
    addHash("build/config/treatment_categories.json",contained(root,"build/config/treatment_categories.json"));
    addHash("build/config/p05_demand.json",contained(root,"build/config/p05_demand.json"));
    const editorialRouting=json(contained(root,"build/config/llm_routing.json"));
    Object.assign(inputHashes,pRouteInputHashes(editorialRouting));
    const audioPolicyRef=profile.audioPolicyRef;
    if(audioPolicyRef){const file=contained(root,audioPolicyRef.path);if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())throw Object.assign(new Error("approved audio policy file is unavailable"),{code:"MISSING_FIELD"});inputHashes[audioPolicyRef.path]=`sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;}
    const policy=buildPipelinePolicy({routing:editorialRouting,profile,root});
    const adoptedFile=path.join(root,"build/runtime/engine_release_adoption.json");let adoptedEngineTreeHash;
    if(fs.existsSync(adoptedFile)){const adopted=json(adoptedFile);adoptedEngineTreeHash=adopted.engineTreeHash;}
    else adoptedEngineTreeHash=computeEngineTreeHash(root).hash;
    if(!/^[0-9a-f]{64}$/.test(String(adoptedEngineTreeHash||"")))throw Object.assign(new Error("adopted engine tree identity is malformed"),{code:"SCHEMA_MISMATCH"});
    const contracts=json(contained(root,"build/config/provider_contracts.json"));const contractHash=hashFile(contained(root,"build/config/provider_contracts.json"));const identity={episodeId:episode,channelId:channel.channelId||channel.channelSlug||channel.slug,engineCommit,adoptedEngineTreeHash,profileHash:`sha256:${profile.profileHash}`,policyHash:sha256Hex(canonicalizeForHash(policy)),capabilitySnapshotHash:sha256Hex(canonicalizeForHash(capabilitySnapshot)),deliveryProfileHash:`sha256:${delivery.sha256}`,providerContractHashes:{contracts:contractHash},inputHashes,reasoningEffort:"medium"};void contracts;
  return {identity,policy,capabilitySnapshot,profile,delivery};
}

export async function resolvePStageContext({root=process.cwd(),stageId,argv=[],env=process.env,services:serviceOverrides}={}) {
  if(!STAGES.has(stageId)) throw new Error("unknown P stage");
  if(stageId==="P00"&&readEngineGateMode(root)!=="enforce")throw new Error("P00 requires the current enforce gate");
  const args=parseArgs(argv), episode=args["--episode"].toUpperCase(), jobRel=args["--job"].replaceAll("\\","/");
  if(!/^EP\d{3,}$/.test(episode)||!safeRelative(jobRel)||!jobRel.startsWith("production/jobs/")) throw new Error("invalid stage episode or job path");
  let claimedJobId=null;try{claimedJobId=json(path.join(contained(root,jobRel),"job.json")).jobId;}catch{throw new Error("P stage job manifest is missing or invalid");}
  requirePStageContext({stageId,episode,jobId:claimedJobId,jobDir:jobRel});
  const jobDir=contained(root,jobRel), job=json(path.join(jobDir,"job.json"));
  if(!job.jobId||path.resolve(jobDirectoryForEpisode(root,episode,job.jobId,{requireMatch:true}))!==path.resolve(jobDir)) throw new Error("job manifest identity does not match stage argument");
  if(String(job.episode||"").toUpperCase()!==episode) throw new Error("stage episode differs from claimed job");
  if(!env.STAGE_RUN_ID||!env.PIPELINE_INTERNAL_TOKEN) throw new Error("stage context token is required");
  const journal=json(path.join(root,"build","stage_journal.json"));
  if(!journal.active?.[env.STAGE_RUN_ID]) throw new Error("active stage journal entry is missing");
  const bdir=path.join(root,"build","runtime","pipeline",episode), pointerFile=path.join(bdir,"current.json");
  let pointer=null, runConfig=null,contextPolicy=null,contextCapability=null,contextProfile=null,contextDelivery=null;
  if(stageId!=="P00") {
    pointer=json(pointerFile);
    if(pointer.jobId!==job.jobId||pointer.episodeId!==episode) throw new Error("pipeline pointer owner mismatch");
    runConfig=json(contained(root,pointer.runConfigPath));
    if(runConfig.runId!==pointer.runId||hashFile(contained(root,pointer.runConfigPath))!==pointer.runConfigHash) throw new Error("pipeline pointer run identity or bytes mismatch");
    const p00File=path.join(bdir,"receipts","P00.json"),p00=json(p00File);
    const p00Check=await validatePStageReceipt({root,episode,jobId:job.jobId,runId:pointer.runId,stageId:"P00",receipt:p00,phase:"pre"});
    if(!p00Check.ok) throw new Error(`current P00 receipt is invalid: ${p00Check.errors.join("; ")}`);
    const loadRole=role=>{const row=p00.outputs.find(item=>item.role===role);if(!row)throw new Error(`P00 receipt lacks frozen ${role}`);const file=contained(root,row.path);if(hashFile(file)!==row.sha256)throw new Error(`frozen P00 ${role} bytes changed`);return json(file);};
    contextPolicy=loadRole("policy"); contextCapability=loadRole("capability-snapshot");
    if(contextPolicy.pipelineId!=="p00-p13-v1"||contextPolicy.gateMode!=="enforce"||contextPolicy.paidApiBudgetUsd!==0) throw new Error("frozen P00 policy is not current enforce/zero-paid policy");
    const frozenInputs=loadRole("input-set");
    if(frozenInputs.episodeId!==episode||frozenInputs.jobId!==job.jobId) throw new Error("frozen P00 input set owner mismatch");
    const channel=json(contained(root,"build/channel_project.json")),profileId=frozenInputs.profileId;
    if(!profileId||profileId!==(channel.profileId||channel.channelProfileId))throw new Error("frozen P00 profile identity differs from channel configuration");
    contextProfile=resolveApprovedProfile({root,profileId}).profile;
    contextDelivery=loadDeliveryProfile(root,channel.deliveryProfileId||null);
    if(runConfig.profileHash!==`sha256:${contextProfile.profileHash}`)throw new Error("frozen P00 profile hash mismatch");
  }
  else {
    const frozen=buildP00FreezeIdentity({root,episode,job});runConfig=createRunConfig(frozen.identity);contextPolicy=frozen.policy;contextCapability=frozen.capabilitySnapshot;contextProfile=frozen.profile;contextDelivery=frozen.delivery;
  }
  const runId=runConfig.runId, stageRunId=String(env.STAGE_RUN_ID), runDir=path.join(bdir,"runs",runId);
  fs.mkdirSync(runDir,{recursive:true});
  const inputIdentityHash=computePStageInputIdentity({root,episodeId:episode,stageId,job,jobDir:jobRel}),routeHealthHash=stageRouteHealthHash(contextPolicy||{},{root,env}),retryStore=openStageRetryStore({root}),priorRetry=retryStore.readStageAttempt({episodeId:episode,stageId,inputIdentityHash});
  const context={root:path.resolve(root),episode,jobId:job.jobId,jobDir,runId,runConfig,policy:contextPolicy||null,capabilitySnapshot:contextCapability||null,profile:contextProfile||null,deliveryProfile:contextDelivery||null,stageId,stageRunId,inputIdentityHash,routeHealthHash,adoptedEngineTreeHash:currentAdoptedEngineTreeHash(root),retryStore,attempt:(priorRetry?.attempt||0)+1,
    serviceCapability:Object.freeze({pipelineId:"p00-p13-v1",stageId,episodeId:episode,jobId:job.jobId,runId,stageRunId}),
    paths:{base:bdir,run:runDir,receipts:path.join(bdir,"receipts"),attempt:path.join(runDir,"stages",stageId,"attempts",stageRunId)},checkpointStore:openCheckpointStore({root,runId,stageId}),services:{...(serviceOverrides||{}),adapterTools:serviceOverrides?.adapterTools instanceof Map?serviceOverrides.adapterTools:new Map()}};
  // These lane-owned modules are installed by W358A/W358B in the combined checkout.
  // Resolve them lazily so this isolated lane still validates against its declared boundary.
  const p00ContextModule=path.join(root,"build","tools","lib","p00_context.mjs");
  if(stageId!=="P00"&&fs.existsSync(p00ContextModule)){
    const {loadBoundP00Context}=await import("./p00_context.mjs");
    if(typeof loadBoundP00Context!=="function")throw new Error("P00 bound-context interface is unavailable");
    const bound=await loadBoundP00Context({root,episode,runId});
    context.boundP00Context=bound;context.contextHash=bound.contextHash;context.runConfig=bound.runConfig;context.profile=bound.profile;
    context.capabilitySnapshot=bound.capabilitySnapshot;context.policy=bound.policy;context.deliveryProfile=bound.deliveryProfile;
    context.retainedBoundary=bound.retainedBoundary;context.inputHashes=bound.inputHashes;
  }
  await installPStageCodexServices(context,{env,dependencies:serviceOverrides?.codexAdmissionDependencies});
  if(fs.existsSync(path.join(root,"build","tools","lib","p_production_media_services.mjs"))&&["P05","P06","P09"].includes(stageId)){
    const {createProductionMediaServices}=await import("./p_production_media_services.mjs");
    if(typeof createProductionMediaServices!=="function")throw new Error("production media services interface is unavailable");
    // W578: the legacy Gemma p05VisualJudge never enters the stage services. Spread here, p05_checks took it for an injected
    // judge, so EP001 P05 (2026-10-14) judged with Gemma plus Luna text relevance and the W567 Haiku judge never ran.
    const {p05VisualJudge:legacyGemmaVisualJudge,...productionServices}=createProductionMediaServices({context});void legacyGemmaVisualJudge;
    context.services={...context.services,...productionServices};
  }
  context.services.runPAdapterTool=request=>runPAdapterTool({context,...request});
  if(stageId==="P12"||stageId==="P13"){
    const adapters=await import("./p_delivery_adapters.mjs");
    if(stageId==="P12"){
      const [{createPActualMediaReviewTransport},{createPRouteClients}]=await Promise.all([import("./p_actual_media_review.mjs"),import("./p_route_clients.mjs")]);
      const routeClients=createPRouteClients({context});
      context.services.p12ActualMediaReviewTransport=createPActualMediaReviewTransport({context,routeClients,services:{...context.services,...(serviceOverrides?.p12||{})}});
      context.services.p12={...adapters.createP12ProductionServices({context}),...(serviceOverrides?.p12||{})};
    }
    if(stageId==="P13")context.services.p13={...adapters.createP13ProductionServices({context}),...(serviceOverrides?.p13||{})};
  }
  return context;
}

export function installPStageCodexServices(context,{env=process.env,clock=Date.now,dependencies={}}={}){
  const existing=context.services||{};
  // Lazy local inspection keeps P00 service construction side-effect-free.
  return import("./p_codex_admission_services.mjs").then(({createProductionCodexAdmissionServices})=>{
    context.services={...createProductionCodexAdmissionServices({context,env,clock,dependencies}),...existing,adapterTools:existing.adapterTools instanceof Map?existing.adapterTools:new Map()};
    return context.services;
  });
}

/** Execute only a registered in-process P adapter with the live parent P capability. */
export async function runPAdapterTool({context,adapterId,tool,args={},scope}={}) {
  const allowed=P_ADAPTER_TOOLS[adapterId];
  if(!allowed||allowed.tool!==tool||allowed.scope!==scope||allowed.stageId!==context?.stageId)throw new Error("P adapter tool or scope is not allowlisted for this stage");
  const capability=context?.serviceCapability;
  if(!capability||capability.pipelineId!=="p00-p13-v1"||capability.stageId!==context.stageId||capability.episodeId!==context.episode||capability.runId!==context.runId||capability.stageRunId!==context.stageRunId)throw new Error("P adapter service capability is stale or invalid");
  const implementation=context.services?.adapterTools?.get(adapterId);
  if(typeof implementation!=="function")throw new Error(`P adapter implementation is unavailable: ${adapterId}`);
  const result=await implementation({context,args,scope,tool});
  if(!result||result.status!=="PASS"||result.adapterId!==adapterId||result.stageRunId!==context.stageRunId)throw new Error(`P adapter ${adapterId} returned an incomplete or unbound tool result`);
  return result;
}
export async function runPStage({stageId,argv=[],env=process.env,root=process.cwd(),produce,services,hooks={}}={}) {
  const cpuAtStart=process.cpuUsage();
  const stageStartedMs=Date.now();
  const phaseTimes=[];
  const resolveContext=hooks.resolveContext||resolvePStageContext;
  const checkStorage=hooks.checkStageStorage||checkStageStorage;
  const appendRunLedgerEntry=hooks.appendLedgerEntry||appendLedgerEntry;
  const completeStage=hooks.completePStage||completePStage;
  const stageOutputBytes=outputs=>{
    let total=0;
    for(const row of Array.isArray(outputs)?outputs:[]){
      const relative=typeof row==="string"?row:row?.path;
      if(typeof relative!=="string")continue;
      try{const file=contained(root,relative),stat=fs.lstatSync(file);if(stat.isFile()&&!stat.isSymbolicLink())total+=stat.size;}catch{}
    }
    return Number.isSafeInteger(total)?total:0;
  };
  const timed=async(phase,fn)=>{const startedAt=new Date().toISOString();try{return await fn();}finally{const endedAt=new Date().toISOString();phaseTimes.push({phase,startedAt,endedAt,durationMs:Math.max(0,Date.parse(endedAt)-Date.parse(startedAt))});}};
  const writePhaseTimes=episode=>{if(!/^EP\d{3}$/.test(String(episode||"")))return;try{appendStageTimingEvents(root,phaseTimes.map(row=>({event:"p-stage-phase",eventId:`${episode}:${env.STAGE_RUN_ID}:${row.phase}`,episode,stage:stageId,runId:String(env.STAGE_RUN_ID||"unknown"),tool:"p-stage-runtime",status:"observed",recordedAt:row.endedAt,...row})));}catch{/* observational timing cannot change a stage result */}};
  const writeWallclockMetrics=(context,receipt,reused,failed)=>{
    if(!context?.paths?.attempt)return;
    try{
      writePhaseTimes(context.episode);
      const cpu=process.cpuUsage(cpuAtStart);const units=receipt?Math.max(1,receipt.workUnits?.length||0):null;
      let workUnits={fresh:units===null?null:reused?0:units,reused:units===null?null:reused?units:0,failed:failed?1:0,total:units};
      let provider={calls:null,latencyMs:null};
      if(stageId==="P04"&&receipt){
        const queryOutput=receipt.outputs?.find(row=>row.role==="query-ledger");
        if(queryOutput){
          const queryLedger=json(contained(root,queryOutput.path)).items;
          if(Array.isArray(queryLedger)){
            const rows=queryLedger.filter(row=>row.providerId!=="owned-library"),dispatched=reused?[]:rows.filter(row=>Number.isFinite(Date.parse(row.dispatchedAt||""))&&Date.parse(row.dispatchedAt)>=stageStartedMs);
            const elapsed=dispatched.map(row=>Number(row.elapsedMs)).filter(value=>Number.isFinite(value)&&value>=0);
            provider={calls:dispatched.length,latencyMs:elapsed.length===dispatched.length?elapsed.reduce((sum,value)=>sum+value,0):null};
            workUnits={fresh:dispatched.length,reused:rows.filter(row=>row.status==="completed"&&!dispatched.includes(row)).length,failed:rows.filter(row=>["failed","error","blocked"].includes(row.status)).length,total:rows.length};
          }
        }
      }
      const row={processCpuMs:(cpu.user+cpu.system)/1000,peakRssBytes:process.resourceUsage().maxRSS*(process.platform==="darwin"?1:1024),workUnits,provider,modelCalls:Array.isArray(receipt?.modelCalls)?reused?0:receipt.modelCalls.filter(call=>!call.reusedFrom).length:null};
      atomic(path.join(context.paths.attempt,"wallclock_metrics.json"),`${JSON.stringify(row)}\n`);
    }catch{/* observational telemetry never changes a stage verdict */}
  };
  let context;
  let stageOutputs=null;
  let stageReceipt=null;
  let ledgerStatus="FAILED";
  let onDrain=null;
  try {
    context=await timed("context",()=>resolveContext({root,stageId,argv,env,services}));
    let storage;
    try{
      const budget=json(contained(context.root,"build/config/storage_budget.json")).production;
      storage=checkStorage({root:context.root,episode:context.episode,budget});
    }catch(error){storage={ok:false,reason:`storage check failed: ${String(error?.message||error)}`};}
    if(storage?.ok!==true){
      const reason=typeof storage?.reason==="string"&&storage.reason.trim()?storage.reason:"production storage check did not pass";
      throw Object.assign(new Error(`STORAGE_BLOCKED: ${reason}`),{code:"CAPABILITY_BLOCK",action:"BLOCK_RUN",retryable:false});
    }
    const pre=await timed("pre-gate",()=>hooks.validatePreGate?hooks.validatePreGate({context,outputs:[],phase:"pre"}):validatePxx[stageId]?.({context,outputs:[],phase:"pre"}));if(pre&&!pre.ok)throw new Error(`pre-stage gate failed: ${pre.errors.join("; ")}`);
    if(typeof produce!=="function") throw new Error("stage producer is required");
    // EP001 2026-10-25: a producer awaiting a promise nothing could settle let the event loop drain; Node exited 0 with no result and
    // the supervisor held the stage as nonretryable. A drained loop while the producer is pending is now a typed, bounded retry.
    const {receipt,reused}=await timed("produce-commit",()=>Promise.race([completeStage({context,produce:async stageContext=>{const produced=await produce(stageContext);if(Array.isArray(produced?.outputs))stageOutputs=produced.outputs;return produced;}}),
      new Promise((_,reject)=>{onDrain=()=>reject(Object.assign(new Error("EVENT_LOOP_DRAINED: the stage producer awaited a promise that nothing can settle"),{code:"TRANSPORT_FAILURE"}));process.once("beforeExit",onDrain);})]));
    stageReceipt=receipt;if(Array.isArray(receipt?.outputs))stageOutputs=receipt.outputs;
    const receiptPath=`build/runtime/pipeline/${context.episode}/receipts/${stageId}.json`;
    const receiptHash=hashFile(contained(root,receiptPath));
    // Supervisor completion binds the result to the receipt's producer attempt.
    // A reused receipt therefore retains its original stageRunId even though this
    // invocation writes a fresh result under the current attempt directory.
    const payload={schemaVersion:"PipelineStageResultV1",episodeId:context.episode,jobId:context.jobId,runId:context.runId,stageId,stageRunId:receipt.stageRunId,status:"COMPLETE",receiptPath,receiptHash,error:null,nextEligibleAt:null};
    const resultCheck=validatePStageResult(payload);if(!resultCheck.ok)throw new Error(`stage result invalid: ${resultCheck.errors.join("; ")}`);
    atomic(path.join(context.paths.attempt,"result.json"),`${JSON.stringify(payload,null,2)}\n`); writeWallclockMetrics(context,receipt,reused,false);ledgerStatus=payload.status;return payload;
  } catch(error) {
    let attempt=context?.attempt||Number(error?.attempt)||1;
    if(!context){try{const parsed={};for(let i=0;i<argv.length;i++)if(["--episode","--job"].includes(argv[i])&&argv[i+1])parsed[argv[i]]=argv[++i];const episode=String(parsed["--episode"]||"").toUpperCase(),jobPath=String(parsed["--job"]||"").replaceAll("\\","/"),job=json(contained(root,`${jobPath}/job.json`)),inputIdentityHash=computePStageInputIdentity({root,episodeId:episode,stageId,job,jobDir:jobPath}),prior=openStageRetryStore({root}).readStageAttempt({episodeId:episode,stageId,inputIdentityHash});attempt=(prior?.attempt||0)+1;}catch{/* a malformed pre-run invocation has no retry identity */}}
    const classified=classifyPFailure({error,attempt,policy:context?.policy||{},now:Date.now()});
    const code=classified.error.code;
    // The typed error keeps only a bounded message; record the redacted original (message, typed fields, stack, cause
    // chain) beside the attempt so a refusal is diagnosable without reconstruction (2026-10-10: P01 recorded only
    // "output-budget-rejected" twice and could not be traced).
    if(context?.paths?.attempt){try{const chain=[];for(let item=error,depth=0;item&&depth<4;item=item.cause,depth++)chain.push({message:String(item?.message||""),code:item?.code??null,errorClass:item?.errorClass??null,admissionReason:item?.admissionReason??null,reason:item?.reason??null,stack:String(item?.stack||"").split("\n").slice(0,12).join("\n")});atomic(path.join(context.paths.attempt,"error_detail.json"),`${redactSecretText(JSON.stringify({schemaVersion:1,stageId,chain},null,2),{env})}\n`);}catch{/* diagnostics never mask the stage failure */}}
    const err={...classified.error,message:redactSecretText(String(classified.error.message||"stage failed"),{env}).slice(0,500)};
    const invocationArgs={};for(let i=0;i<argv.length;i++)if(["--episode","--job"].includes(argv[i])&&argv[i+1])invocationArgs[argv[i]]=argv[++i];
    const payload={schemaVersion:"PipelineStageResultV1",episodeId:context?.episode||String(invocationArgs["--episode"]||"").toUpperCase()||null,jobId:context?.jobId||null,runId:context?.runId||null,stageId,stageRunId:context?.stageRunId||String(env.STAGE_RUN_ID||"unknown"),status:classified.status,receiptPath:null,receiptHash:null,error:err,nextEligibleAt:classified.nextEligibleAt,inputIdentityHash:context?.inputIdentityHash||null,routeHealthHash:context?.routeHealthHash||null,invocation:{episodeArg:invocationArgs["--episode"]||null,jobPath:String(invocationArgs["--job"]||"").replaceAll("\\","/")||null}};
    const resultCheck=validatePStageResult(payload);
    if(!resultCheck.ok) throw new Error(`stage result invalid: ${resultCheck.errors.join("; ")}`);
    if(context){recordPStageFailure(context,stageId,code,attempt,classified);atomic(path.join(context.paths.attempt,"result.json"),`${JSON.stringify(payload,null,2)}\n`);writeWallclockMetrics(context,null,false,true);}
    else {const written=writePreRunStageResult({root,stageId,argv,env,error:classified.error,classified});writePhaseTimes(written.payload.episodeId);try{const cpu=process.cpuUsage(cpuAtStart);atomic(path.join(path.dirname(contained(root,written.path)),"wallclock_metrics.json"),`${JSON.stringify({processCpuMs:(cpu.user+cpu.system)/1000,peakRssBytes:process.resourceUsage().maxRSS*(process.platform==="darwin"?1:1024),workUnits:{fresh:null,reused:null,failed:1,total:null},provider:{calls:null,latencyMs:null},modelCalls:null})}\n`);}catch{}ledgerStatus=written.payload.status;return written.payload;}
    ledgerStatus=payload.status;return payload;
  } finally {
    if(onDrain)process.removeListener("beforeExit",onDrain);
    if(context?.episode&&context?.runId){
      const endedAt=new Date(),outputs=Array.isArray(stageReceipt?.outputs)?stageReceipt.outputs:stageOutputs||[];
      try{
        appendRunLedgerEntry({root:context.root||root,episodeId:context.episode,runId:context.runId,stageId,attempt:Number.isSafeInteger(context.attempt)&&context.attempt>0?context.attempt:1,startedAt:new Date(stageStartedMs).toISOString(),endedAt:endedAt.toISOString(),wallClockMs:Math.max(0,endedAt.getTime()-stageStartedMs),modelCalls:Array.isArray(context.modelCalls)?context.modelCalls:[],providerCalls:context.providerCalls&&typeof context.providerCalls==="object"&&!Array.isArray(context.providerCalls)?context.providerCalls:{},bytesWritten:stageOutputBytes(outputs),bytesDeleted:0,status:ledgerStatus});
      }catch(error){
        console.error(`P-stage RunLedger append failed: ${redactSecretText(String(error?.message||error),{env}).slice(0,500)}`);
      }
    }
  }
}
export function readPArtifact({context,stageId,role,schema:schemaName}={}) {
  const receiptFile=path.join(context.paths.receipts,`${stageId}.json`), receipt=json(receiptFile);
  const check=awaitlessValidateReceipt(context,stageId,receipt); if(!check.ok) throw new Error(check.errors.join("; "));
  const row=receipt.outputs.find(o=>o.role===role); if(!row) throw new Error(`stage ${stageId} lacks output role ${role}`);
  if(schemaName&&row.payloadSchema!==schemaName) throw new Error("artifact payload schema mismatch");
  const file=contained(context.root,row.path); if(hashFile(file)!==row.sha256) throw new Error("artifact bytes no longer match receipt"); return json(file);
}
function awaitlessValidateReceipt(context,stageId,receipt) {const errors=validateSchema(receipt,schema("PipelineStageReceiptV1")); if(receipt.stageId!==stageId||receipt.episodeId!==context.episode||receipt.jobId!==context.jobId||receipt.runId!==context.runId) errors.push("receipt identity mismatch"); for(const o of receipt.outputs||[]) try{if(hashFile(contained(context.root,o.path))!==o.sha256) errors.push(`output hash mismatch: ${o.role}`); if(hashFile(contained(context.root,o.manifestPath))!==o.manifestHash) errors.push(`manifest hash mismatch: ${o.role}`);}catch(e){errors.push(e.message);} return {ok:errors.length===0,errors};}
function deriveModelCalls(payloads,root){const found=new Map(),seenReviews=new Set(),visit=value=>{if(!value||typeof value!=="object")return;if(value.routeEvidence){const r=value.routeEvidence,row={taskName:r.taskName,logicalUnitId:r.logicalUnitId,executionHash:r.executionHash,provider:r.provider,model:r.selectedModel,transport:r.transport,accountId:r.accountId??null,sessionId:r.sessionId,requestId:r.requestId,responseId:r.responseId??null,policyHash:r.policyHash,...(Object.hasOwn(value,"reusedFrom")?{reusedFrom:value.reusedFrom}:{})};found.set(`${row.logicalUnitId}:${row.executionHash}`,row);}if(value.mediaObservation?.kind==="gemini-actual-media-v1"&&!seenReviews.has(value.reviewId)){seenReviews.add(value.reviewId);const ref=value.mediaObservation,base=path.resolve(root),load=entry=>{if(typeof entry?.path!=="string"||path.isAbsolute(entry.path)||path.win32.isAbsolute(entry.path)||entry.path.replaceAll("\\","/").split("/").some(x=>!x||x==="."||x===".."))throw new Error("Gemini model-call evidence path is unsafe");const file=contained(root,entry.path);if(hashFile(file)!==entry.sha256)throw new Error("Gemini model-call evidence hash changed");return json(file);};void base;const manifest=load(ref.manifest),observation=load(ref.result),check=validatePMediaObservationCoverage({root,manifest,result:observation});if(!check.ok)throw new Error(`Gemini model-call evidence is invalid: ${check.errors.join("; ")}`);if(value.inputHashes?.manifest!==ref.manifest.sha256||value.inputHashes?.result!==ref.result.sha256)throw new Error("Gemini review does not bind model-call evidence");for(const unit of observation.unitResults){const evidence=unit.evidence,executionHash=sha256Hex(canonicalizeForHash({unitId:unit.unitId,observation:unit.observation,evidence})),logicalUnitId=`sha256:${unit.unitId}`,row={taskName:"gemini-actual-media-observer",logicalUnitId,executionHash:`sha256:${executionHash}`,provider:"gemini",model:"gemini-3-flash-preview",transport:"generateContent",accountId:null,sessionId:null,requestId:evidence.requestId,responseId:evidence.providerResponseId,policyHash:ref.policyHash};found.set(`${logicalUnitId}:${row.executionHash}`,row);}}for(const child of Array.isArray(value)?value:Object.values(value))visit(child);};for(const payload of payloads)visit(payload);return [...found.values()].sort((a,b)=>a.taskName.localeCompare(b.taskName)||a.logicalUnitId.localeCompare(b.logicalUnitId)||a.executionHash.localeCompare(b.executionHash));}
// Work-unit dependency identity is the previous stage's output content, not its receipt bytes: a re-run that
// reproduces identical outputs (new timestamps) keeps completed downstream units reusable; changed outputs still go stale.
function previousReceiptIdentity(file) {const receipt=json(file); return sha256Hex(JSON.stringify({stageId:receipt.stageId,runId:receipt.runId,outputs:(receipt.outputs||[]).map(o=>({role:o.role,sha256:o.sha256})).sort((a,b)=>a.role.localeCompare(b.role))}));}
export {pStageReceiptContentIdentity};

const P_REUSE_STAGE_FILES={P00:["build/tools/p00_bind_qualify.mjs"],P01:["build/tools/p01_script_evidence.mjs"],P02:["build/tools/p02_narration_alignment.mjs"],P03:["build/tools/p03_requirements.mjs"],P04:["build/tools/p04_discovery.mjs"],P05:["build/tools/p05_checks.mjs","build/tools/lib/p05_pair.mjs"],P06:["build/tools/p06_inventory_gate.mjs"],P07:["build/tools/p07_allocate.mjs","build/tools/p07_base_allocation.mjs","build/tools/p07_overlay_resolution.mjs"],P08:["build/tools/p08_gap_resolution.mjs"],P09:["build/tools/p09_audio_plan.mjs"],P10:["build/tools/p10_lock_compile.mjs"],P11:["build/tools/p11_render_chapters.mjs"],P12:["build/tools/p12_delivery.mjs"],P13:["build/tools/p13_finalize.mjs"]};
const pReuseLedgerPath=(root,episode)=>path.join(root,"build","runtime","pipeline",episode,"reuse_ledger.jsonl");
// P13 owns the purge/close side effect and must inspect the current transient-media census.
// W721 (2026-10-24): P04 was blanket non-reusable ("provider preflight and frontier eligibility are live checks") and re-spent its
// ~13 min search on each of 30 EP001 restarts. It now reuses under a live guard: results younger than P04_REUSE_MAX_AGE_MS and no
// deferred/running frontier work (those are exactly the parts a live recheck could change); its code and inputs are in the identity.
const P_NON_REUSABLE_STAGES=new Set(["P13"]);
const P04_REUSE_MAX_AGE_MS=24*60*60*1000;
export function p04LiveGuard(root,receipt){
  const age=Date.now()-Date.parse(receipt?.completedAt||"");
  if(!(age>=0&&age<=P04_REUSE_MAX_AGE_MS))return "p04-results-expired";
  const role=name=>{const row=(receipt.outputs||[]).find(item=>item.role===name);return row?json(contained(root,row.path)):null;};
  try{
    if((role("demand")?.deferred||[]).length)return "p04-deferred-work";
    if((role("query-ledger")?.items||[]).some(item=>["running","deferred"].includes(item?.status)))return "p04-frontier-unfinished";
  }catch{return "p04-outputs-unreadable";}
  return null;
}
function pReuseCodeDigests(root,stageId) {
  const entries={};
  for(const relative of [...P_REUSE_STAGE_FILES[stageId],"build/tools/lib/p_stage_runtime.mjs","build/tools/lib/p_stage_gates.mjs",`build/tools/lib/p_stage_gates/${stageId}.mjs`,"build/tools/lib/p00_context.mjs"]){let file=path.resolve(root,relative);if(!file.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error(`stage code read set is unsafe: ${relative}`);if(!fs.existsSync(file))file=path.resolve(P_RUNTIME_MODULE_ROOT,relative);if(!fs.existsSync(file))throw new Error(`stage code read set is incomplete: ${relative}`);entries[relative]=hashFile(file);}
  return entries;
}
function pReuseComponents({root,receipt,previousReceipt=null}={}) {
  const stageId=receipt?.stageId,outputs=receipt?.outputs;
  if(!STAGES.has(stageId)||!Array.isArray(outputs)||!outputs.length)throw new Error("stage receipt identity is incomplete");
  const runConfig=outputs.find(row=>row.role==="run-config"),policy=outputs.find(row=>row.role==="policy"),capability=outputs.find(row=>row.role==="capability-snapshot"),boundary=outputs.find(row=>row.role==="retained-boundary"),inputSet=outputs.find(row=>row.role==="input-set");
  const codeReadSet=pReuseCodeDigests(root,stageId);
  const inputHashes=receipt.inputHashes;
  if(!inputHashes||typeof inputHashes!=="object"||Array.isArray(inputHashes))throw new Error("recorded stage input read set is incomplete");
  const normalizedOutputs=Object.fromEntries(outputs.map(row=>{if(typeof row?.role!=="string"||!/^sha256:[0-9a-f]{64}$/.test(row.sha256||""))throw new Error("stage output content identity is untraceable");const payload=json(contained(root,row.path));return [row.role,`sha256:${crypto.createHash("sha256").update(canonicalizeForHash(stableReuseProjection(payload))).digest("hex")}`];}).sort(([a],[b])=>a.localeCompare(b)));
  let upstreamContent=null;
  if(stageId!=="P00"){
    const dependency=receipt.dependencies?.[0];
    if(!dependency?.contentIdentity||!/^sha256:[0-9a-f]{64}$/.test(dependency.contentIdentity))throw new Error("upstream artifact content identity is incomplete");
    upstreamContent=previousReceipt?pSemanticReceiptContentIdentity(root,previousReceipt):dependency.contentIdentity;
  }
  const runConfigPayload=runConfig?json(contained(root,runConfig.path)):null;
  // W605: a stage binds the inputs consumed at or before it (a later stage's route or config never reopens an earlier stage);
  // an input with no declared consumer binds every stage (conservative, never silently dropped).
  const firstConsumer=name=>name.startsWith(ROUTE_PREFIX)?(name===`${ROUTE_PREFIX}top-level`?"P00":pRouteTaskStage(name.slice(`${ROUTE_PREFIX}task/`.length))||"P00"):frozenComponentDecision(`inputHashes.${name}`)?.consumingStage||"P00";
  const consumed=Object.fromEntries(Object.entries(inputHashes).filter(([name])=>firstConsumer(name)<=stageId).sort(([a],[b])=>a.localeCompare(b)));
  const routePolicy={policyHash:stageId==="P00"?runConfigPayload?.policyHash||null:null,providerContractHashes:stageId>="P04"?runConfigPayload?.providerContractHashes||{}:{},routeInputs:Object.fromEntries(Object.entries(consumed).filter(([name])=>/routing|provider|qualification|policy/i.test(name)))};
  if(stageId==="P00"&&(!runConfig||!policy||!capability||!boundary||!inputSet))throw new Error("P00 retained/profile/capability/policy/job-input trace is incomplete");
  return {
    stageCodeReadSet:codeReadSet,
    configReadSet:Object.fromEntries(Object.entries(consumed).filter(([name])=>/^build\/config\/|^production\/.*POLICY|EXECUTION_MAP|gate_manifest/i.test(name))),
    upstreamArtifactContent:upstreamContent,
    currentInputContent:consumed,
    routePolicy,
    outputContent:normalizedOutputs,
    ...(stageId==="P00"?{p00Binding:{runConfig:normalizedOutputs["run-config"],policy:normalizedOutputs.policy,capability:normalizedOutputs["capability-snapshot"],retainedBoundary:normalizedOutputs["retained-boundary"],jobInputSet:normalizedOutputs["input-set"]}}:{}),
  };
}
function pSemanticReceiptContentIdentity(root,receipt){const outputs=receipt.outputs.map(row=>({role:row.role,sha256:`sha256:${crypto.createHash("sha256").update(canonicalizeForHash(stableReuseProjection(json(contained(root,row.path))))).digest("hex")}`})).sort((a,b)=>a.role.localeCompare(b.role));return sha256Hex(canonicalizeForHash({stageId:receipt.stageId,outputs}));}
export function pStageReuseIdentity({root=process.cwd(),receipt,previousReceipt=null}={}) {
  try{const components=pReuseComponents({root,receipt,previousReceipt}),componentDigests=reuseComponentDigests(components);return {complete:true,components,componentDigests,identitySha256:reuseIdentitySha256(componentDigests),errors:[]};}
  catch(error){return {complete:false,components:{},componentDigests:{},identitySha256:reuseIdentitySha256({incomplete:crypto.createHash("sha256").update(String(receipt?.stageId||"unknown")).digest("hex")}),errors:[String(error.message||error)]};}
}
// A kept receipt may retain an earlier run input set after a signed rebind. Its
// gate and P00 currency still validate the current effective inputs separately.
function keptRebindInputSet({root,episode,runId,stageId,receiptInputs,currentInputs}){
  if(!receiptInputs||typeof receiptInputs!=="object"||Array.isArray(receiptInputs)||!currentInputs||typeof currentInputs!=="object"||Array.isArray(currentInputs))return null;
  if(canonicalizeForHash(receiptInputs)===canonicalizeForHash(currentInputs))return currentInputs;
  const latest=latestPEngineRebind({root,episode,runId});
  if(!latest||!["rebind",undefined].includes(latest.action))return null;
  try{
    const original=json(contained(root,`build/runtime/pipeline/${episode}/runs/${runId}/run_config.json`)).inputHashes;
    const rows=fs.readFileSync(rebindLedgerFile(root,episode,runId),"utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
    const candidates=[original,...rows.map(row=>row.frozenIdentity?.inputHashes||null)];
    for(let index=0;index<candidates.length;index++){
      if(!candidates[index]||canonicalizeForHash(candidates[index])!==canonicalizeForHash(receiptInputs))continue;
      if(rows.slice(index).every(row=>["rebind",undefined].includes(row.action)&&(!row.firstReopened||stageId<row.firstReopened)))return receiptInputs;
    }
  }catch{}
  return null;
}
export function recordPStageReuseBoundary({root=process.cwd(),receipt,previousReceipt=null,outcome=null}={}) {
  const identity=pStageReuseIdentity({root,receipt,previousReceipt}),ledgerPath=pReuseLedgerPath(root,receipt.episodeId),step="p-stage-receipt",unitId=receipt.stageId;
  const rows=readReuseLedger({ledgerPath}),prior=[...rows].reverse().find(row=>row.step===step&&row.unitId===unitId);
  let resolved=outcome||(!identity.complete?"refused":!prior?"ran":prior.identitySha256===identity.identitySha256?"hit":"miss");
  const changed=prior?compareReuseComponents(prior.componentDigests,identity.componentDigests):[];
  if(prior&&identity.complete&&((prior.identitySha256===identity.identitySha256)!==(changed.length===0))){const error=new Error(`REUSE_REGRESSION: ${receipt.stageId} stable identity and component digests disagree`);error.code="REUSE_REGRESSION";throw error;}
  const missReason=resolved==="miss"?(changed[0]||"identity-changed"):null;
  if(resolved==="miss"||resolved==="ran"){
    const shortCircuit=rows.slice(prior?rows.lastIndexOf(prior)+1:0).findLast(row=>row.step==="p-stage-short-circuit"&&row.unitId===unitId&&row.outcome==="miss");
    const declared=stageDeclaredReadSet({root,episode:receipt.episodeId,stageId:unitId,receipt,identity});
    const detailed=shortCircuit?.missReason?.startsWith("identity-changed:")?[shortCircuit.missReason.slice("identity-changed:".length)]:[];
    const audit=classifyReuseAudit({outcome:resolved,reason:shortCircuit?.missReason||missReason,previous:prior?{outcome:"ran"}:null,changedComponents:detailed.length?detailed:changed.map(name=>name.slice("identity-changed:".length)),declaredReadSet:declared.reads,traceComplete:declared.traceComplete,traceReason:declared.traceReason});
    console.log(`REUSE_AUDIT ${unitId} ${audit.classification} ${audit.component}`);
    queueStageReuseDefect({root,episode:receipt.episodeId,stageId:unitId,audit});
  }
  appendReuseLedgerRow({ledgerPath,row:{step,unitId,identitySha256:identity.identitySha256,outcome:resolved,missReason,componentDigests:identity.componentDigests}});
  const summary=summarizeReuseLedger(readReuseLedger({ledgerPath})).steps[step];
  console.log(`P_REUSE ${receipt.stageId} hit=${summary.hit} miss=${summary.miss} fresh=${summary.ran+summary.miss} refused=${summary.refused}`);
  return {...identity,outcome:resolved,missReason};
}
export function readPStageReuseBoundary({root=process.cwd(),episode,stageId}={}) {
  const rows=readReuseLedger({ledgerPath:pReuseLedgerPath(root,episode)});
  return [...rows].reverse().find(row=>row.step==="p-stage-receipt"&&row.unitId===stageId)||null;
}

function recordPStageShortCircuit(context,identity,outcome,reason=null) {
  const ledgerPath=pReuseLedgerPath(context.root,context.episode);
  appendReuseLedgerRow({ledgerPath,row:{step:"p-stage-short-circuit",unitId:context.stageId,identitySha256:identity?.identitySha256||reuseIdentitySha256({stageId:context.stageId,incomplete:true}),outcome,missReason:outcome==="miss"?reason:null,componentDigests:identity?.componentDigests||{}}});
}

export async function tryReusePStageReceipt({context,validateReceipt=validatePStageReceipt}={}) {
  const stageId=context.stageId,receiptFile=path.join(context.paths.receipts,`${stageId}.json`);
  let restoredArchive=null;
  const reject=(reason,identity=null,priorReceipt=null)=>{
    if(restoredArchive){restoredArchive.undo();restoredArchive=null;}
    recordPStageShortCircuit(context,identity,"miss",reason);
    const previous=readPStageReuseBoundary({root:context.root,episode:context.episode,stageId});
    const changed=priorReceipt?changedStageInputs(priorReceipt,{inputHashes:context.runConfig?.inputHashes||{}}):[];
    const declared=stageDeclaredReadSet({root:context.root,episode:context.episode,stageId,receipt:priorReceipt,identity});
    const audit=classifyReuseAudit({outcome:"miss",reason,previous:previous?{outcome:"ran"}:null,changedComponents:changed.length?changed:reason.startsWith("identity-changed:")?[reason.slice("identity-changed:".length)]:[],declaredReadSet:declared.reads,traceComplete:declared.traceComplete,traceReason:declared.traceReason});
    console.log(`REUSE_AUDIT ${stageId} ${audit.classification} ${audit.component}`);
    queueStageReuseDefect({root:context.root,episode:context.episode,stageId,audit});
    return {receipt:null,reason};
  };
  if(P_NON_REUSABLE_STAGES.has(stageId))return reject("non-reusable-stage");
  if(!fs.existsSync(receiptFile)){
    // W721: a stage a rebind archived only because it is downstream of a changed stage offers its archived receipt back.
    let candidate=null;
    try{candidate=restoreArchivedStage({root:context.root,episode:context.episode,runId:context.runId,stageId});}
    catch(error){console.error(`P_REUSE_ARCHIVE_RESTORE_FAILED ${stageId} ${String(error?.message||error).slice(0,300)}`);}
    if(!candidate)return reject("receipt-missing");
    restoredArchive=candidate;
    console.log(`P_REUSE_ARCHIVE_CANDIDATE ${stageId} rebind=${candidate.seq} files=${candidate.restored.length} units=${candidate.workUnits.length}`);
  }
  let receipt;
  try{receipt=json(receiptFile);}catch{return reject("receipt-malformed");}
  if(receipt?.episodeId!==context.episode||receipt?.jobId!==context.jobId||receipt?.runId!==context.runId||receipt?.stageId!==stageId)return reject("receipt-owner-changed",null,receipt);
  if(stageId==="P04"){const live=p04LiveGuard(context.root,receipt);if(live)return reject(live,null,receipt);}
  const lastFailure=context.retryStore?.readStageAttempt?.({episodeId:context.episode,stageId,inputIdentityHash:context.inputIdentityHash});
  if(lastFailure&&!(Date.parse(receipt.completedAt||"")>Date.parse(lastFailure.lastAttemptAt||"")))return reject("retry-after-failure");
  for(const row of receipt.outputs||[]){
    try{if(hashFile(contained(context.root,row.path))!==row.sha256||hashFile(contained(context.root,row.manifestPath))!==row.manifestHash)return reject("artifact-hash-changed");}
    catch{return reject("artifact-missing");}
  }
  const prior=readPStageReuseBoundary({root:context.root,episode:context.episode,stageId});
  if(!prior||!(["ran","hit","miss"].includes(prior.outcome)))return reject("reuse-identity-missing");
  let previousReceipt=null;
  if(stageId!=="P00"){
    const previousId=`P${String(Number(stageId.slice(1))-1).padStart(2,"0")}`;
    try{previousReceipt=json(path.join(context.paths.receipts,`${previousId}.json`));}
    catch{return reject("predecessor-missing");}
    try{const previousCheck=await validateReceipt({root:context.root,episode:context.episode,jobId:context.jobId,runId:context.runId,stageId:previousId,receipt:previousReceipt,phase:"resume"});if(!previousCheck?.ok)return reject("predecessor-gate-failed");}
    catch{return reject("predecessor-gate-error");}
  }
  // The existing ledger identity binds the output content, upstream content,
  // implementation/read-set code, frozen inputs, config, and policy. Substitute
  // the current frozen input set so a stale receipt cannot supply its own truth.
  const keptInputs=keptRebindInputSet({root:context.root,episode:context.episode,runId:context.runId,stageId,receiptInputs:receipt.inputHashes,currentInputs:context.runConfig.inputHashes});
  if(!keptInputs)return reject("frozen-input-changed");
  const currentReceipt={...receipt,inputHashes:keptInputs};
  const identity=pStageReuseIdentity({root:context.root,receipt:currentReceipt,previousReceipt});
  if(!identity.complete)return reject("identity-incomplete",identity);
  if(identity.identitySha256!==prior.identitySha256){
    const changed=compareReuseComponents(prior.componentDigests,identity.componentDigests);
    const changedInputs=changedStageInputs(receipt,currentReceipt);
    return reject(changedInputs.length?`identity-changed:${changedInputs[0]}`:changed[0]||"identity-changed",identity,receipt);
  }
  let check;
  try{check=await validateReceipt({root:context.root,episode:context.episode,jobId:context.jobId,runId:context.runId,stageId,receipt,phase:"resume"});}
  catch{return reject("receipt-gate-error",identity);}
  if(!check?.ok)return reject("receipt-gate-failed",identity);
  recordPStageShortCircuit(context,identity,"hit");
  if(restoredArchive){console.log(`P_REUSE_ARCHIVE_HIT ${stageId} rebind=${restoredArchive.seq}`);restoredArchive=null;}
  return {receipt,reason:"hit"};
}

export async function completePStage({context,produce,commit=commitPStage,validateReceipt=validatePStageReceipt}={}) {
  const reused=await tryReusePStageReceipt({context,validateReceipt});
  if(reused.receipt)return {...reused,reused:true};
  const produced=await produce(context);
  const receipt=await commit({context,...produced});
  return {receipt,reason:reused.reason,reused:false};
}

// Caller independently validates receipt bytes, outputs, owner and gates.
export function pStageDependencyErrors({receipt, previousReceipt, previousReceiptHash,
  requireReceiptHash = false} = {}) {
  if (receipt?.stageId === "P00")
    return Array.isArray(receipt.dependencies) && receipt.dependencies.length === 0 ? [] :
      ["P00 must not have dependencies"];
  if (!/^P(?:0[1-9]|1[0-3])$/.test(String(receipt?.stageId || "")))
    return ["stage dependency stage identity is invalid"];
  const id = `P${String(Number(receipt.stageId.slice(1)) - 1).padStart(2, "0")}`;
  if (!previousReceipt || previousReceipt.stageId !== id ||
      previousReceipt.episodeId !== receipt.episodeId || previousReceipt.jobId !== receipt.jobId ||
      previousReceipt.runId !== receipt.runId)
    return ["stage dependency predecessor identity is missing or stale"];
  if (!Array.isArray(receipt.dependencies) || receipt.dependencies.length !== 1)
    return ["stage must bind exactly one immediate predecessor"];
  const dependency = receipt.dependencies[0];
  if (!dependency || dependency.stageId !== id ||
      dependency.receiptPath !== `build/runtime/pipeline/${receipt.episodeId}/receipts/${id}.json` ||
      typeof dependency.receiptHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(dependency.receiptHash) ||
      typeof previousReceiptHash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(previousReceiptHash))
    return ["stage dependency binding is malformed"];
  if (Object.hasOwn(dependency, "contentIdentity")) {
    if (typeof dependency.contentIdentity !== "string" || !/^sha256:[0-9a-f]{64}$/.test(dependency.contentIdentity))
      return ["stage dependency content identity is malformed"];
    try {
      if (dependency.contentIdentity !== pStageReceiptContentIdentity(previousReceipt))
        return ["stage dependency content identity is stale"];
    } catch { return ["stage dependency content identity cannot be verified"]; }
  } else if (dependency.receiptHash !== previousReceiptHash) {
    return ["stage dependency receipt hash is stale"];
  }
  if (requireReceiptHash && dependency.receiptHash !== previousReceiptHash)
    return ["closed stage dependency receipt hash is stale"];
  return [];
}
// Outputs at shared paths (scripts/<ep>/..., videos/<ep>/...) carry a run-bound manifest. The STALE_CHECKPOINT guards stop
// a rewrite inside the SAME run; a newer run supersedes an older run's output, which is first moved (never deleted) into
// that run's own folder (2026-10-11: every adoption starts a run, and P01 failed nonretryably on its predecessor's manifest).
function supersedeOlderRunOutput(context,relativePath){
  const f=contained(context.root,relativePath),manifestFile=`${f}.manifest.json`;let priorRunId=null;
  try{priorRunId=JSON.parse(fs.readFileSync(manifestFile,"utf8")).runId||null;}catch{return;}
  if(!/^run-v1-[0-9a-f]{64}$/.test(String(priorRunId))||priorRunId===context.runId)return;
  const rel=path.relative(context.root,f).replaceAll("\\","/"),dest=contained(context.root,`build/runtime/pipeline/${context.episode}/runs/${priorRunId}/superseded/${rel}`);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  if(fs.existsSync(f))fs.renameSync(f,dest);
  fs.renameSync(manifestFile,`${dest}.manifest.json`);
}
// An uncommitted stage's fresh output replaces an earlier attempt's (2026-10-18 rehearsal: the work unit keyed by the stage input
// identity silently returned an earlier attempt's P09 assets/auditions beside current ones, so the gate saw a mixed set). Once the
// stage receipt exists its outputs are final; before that the attempt that is committing now is the truth, and the replaced bytes
// are kept under the run's superseded/attempt-<n>/ area (never deleted).
function supersedeEarlierAttemptOutput({context,store,workUnitId,bytes}){
  const prior=store.readWorkUnit(workUnitId);if(!prior)return false;
  const receipt=context.paths?.receipts?path.join(context.paths.receipts,`${context.stageId}.json`):null;if(!receipt||fs.existsSync(receipt))return false;
  // Only an intact earlier output that differs from this attempt's bytes is superseded. Identical bytes are reused as they are, and a
  // missing or changed file is left to the reuse path, which fails closed with STALE_CHECKPOINT (tamper detection, test_p_stage_runtime).
  const priorHash=String(prior.outputBytesHash||"").replace(/^sha256:/,"");
  if(priorHash===sha256Hex(bytes)||typeof prior.artifact?.relativePath!=="string")return false;
  const f=contained(context.root,prior.artifact.relativePath),manifestFile=`${f}.manifest.json`,rel=path.relative(context.root,f).split(path.sep).join("/");
  if(!fs.existsSync(f)||hashFile(f)!==`sha256:${priorHash}`)return false;
  const dest=contained(context.root,`build/runtime/pipeline/${context.episode}/runs/${context.runId}/superseded/attempt-${priorHash.slice(0,16)}/${rel}`);
  fs.mkdirSync(path.dirname(dest),{recursive:true});fs.renameSync(f,dest);if(fs.existsSync(manifestFile))fs.renameSync(manifestFile,`${dest}.manifest.json`);
  store.deleteWorkUnits([workUnitId]);return true;
}
export async function writePArtifact({context,role,relativePath,payload,schema:schemaName,sourceRefs=[]}={}) {
  if(typeof schemaName!=="string"||!schemaName)throw new TypeError("artifact payload schema is required");
  supersedeOlderRunOutput(context,relativePath);
  const unitStore=context.retryStore||openStageRetryStore({root:context.root}),unitId=`${context.runId}:${context.stageId}:${role}`;
  supersedeEarlierAttemptOutput({context,store:unitStore,workUnitId:unitId,bytes:`${JSON.stringify(payload,null,2)}\n`});
  const artifact={role,relativePath,schemaName},unit=await reuseOrCreateWorkUnit({store:unitStore,workUnitId:unitId,inputIdentityHash:context.inputIdentityHash||stageInputIdentity(context.runConfig.inputHashes||{}),inputHashes:context.runConfig.inputHashes||{},dependencyIdentities:{previousStage:context.stageId==="P00"?null:(()=>{const previous=`P${String(Number(context.stageId.slice(1))-1).padStart(2,"0")}`;try{return previousReceiptIdentity(path.join(context.paths.receipts,`${previous}.json`));}catch{return null;}})(),contextHash:context.contextHash||null},artifact,produce:async()=>{const errors=validateArtifactPayload(payload,schemaName);if(errors.length)throw new Error(`artifact ${role} failed ${schemaName} validation: ${errors.join("; ")}`);return {bytes:`${JSON.stringify(payload,null,2)}\n`,responseEnvelope:payload.responseEnvelope??null,artifact};}});
  const committedPayload=JSON.parse(unit.outputBytes);const payloadErrors=validateArtifactPayload(committedPayload,schemaName);if(payloadErrors.length)throw new Error(`artifact ${role} failed ${schemaName} validation: ${payloadErrors.join("; ")}`);
  const f=contained(context.root,relativePath); const bytes=unit.outputBytes; const digest=sha256Hex(bytes);
  if(fs.existsSync(f)&&hashFile(f)!==digest){const error=new Error(`STALE_CHECKPOINT: refusing to replace changed output ${relativePath} under the same run identity`);error.code="STALE_CHECKPOINT";throw error;}
  if(!fs.existsSync(f))atomic(f,bytes);
  const schemaVersion=schemaName.match(/V(\d+)$/)?.[1];if(!schemaVersion)throw new TypeError(`artifact schema name has no version suffix: ${schemaName}`);
  const manifest=createArtifactManifest({runId:context.runId,artifactType:role,producerVersion:"p-stage-v1",contentHash:digest,payloadSchema:{name:schemaName,version:`V${schemaVersion}`},sourceRefs,metadata:{stageId:context.stageId,episodeId:context.episode}}); const mrel=`${path.relative(context.root,f).replaceAll("\\","/")}.manifest.json`; const manifestFile=contained(context.root,mrel),manifestBytes=`${JSON.stringify(manifest,null,2)}\n`;
  if(fs.existsSync(manifestFile)&&hashFile(manifestFile)!==hashFileBytes(manifestBytes)){const error=new Error(`STALE_CHECKPOINT: refusing to replace changed manifest ${mrel}`);error.code="STALE_CHECKPOINT";throw error;}
  if(!fs.existsSync(manifestFile))atomic(manifestFile,manifestBytes);
  return {role,path:relativePath,sha256:digest,bytes:Buffer.byteLength(bytes),payloadSchema:schemaName,manifestPath:mrel,manifestHash:hashFile(manifestFile),manifest};
}
const hashFileBytes=bytes=>`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
export async function commitPStage({context,outputs=[],workUnits=[]}={}) {
  if(!context||!STAGES.has(context.stageId)||!Array.isArray(outputs)||!Array.isArray(workUnits)) throw new TypeError("invalid stage commit");
  const normalized=[];
  for(const output of outputs) { const row=output.manifest?output:await writePArtifact({context,...output}); const payload=json(contained(context.root,row.path));const payloadErrors=validateArtifactPayload(payload,row.payloadSchema);if(payloadErrors.length)throw new Error(`artifact ${row.role} failed ${row.payloadSchema} validation: ${payloadErrors.join("; ")}`);const manifest=json(contained(context.root,row.manifestPath)),verified=validateArtifactManifest(manifest); if(!verified.ok||manifest.contentHash!==row.sha256||manifest.payloadSchema?.name!==row.payloadSchema||hashFile(contained(context.root,row.path))!==row.sha256||hashFile(contained(context.root,row.manifestPath))!==row.manifestHash) throw new Error("artifact failed post-write validation"); const {manifest:_manifest,...plain}=row; normalized.push(plain); }
  const handler=validatePxx[context.stageId];if(handler){const gateOutputs=normalized.map(row=>({...row,payload:json(contained(context.root,row.path))}));const gateContext=buildPGateContext({root:context.root,episode:context.episode,jobId:context.jobId,runId:context.runId,stageId:context.stageId,stageRunId:context.stageRunId,phase:"post",context,outputs:gateOutputs});const gate=await handler({context:gateContext,outputs:gateOutputs,phase:"post"});if(!gate.ok){const capabilityBlock=gate.errors.some(message=>String(message).startsWith("CAPABILITY_BLOCK:"));throw Object.assign(new Error(`post-stage gate failed: ${gate.errors.join("; ")}`),{code:capabilityBlock?"CAPABILITY_BLOCK":"SCHEMA_MISMATCH",action:capabilityBlock?"BLOCK_RUN":undefined,retryable:false});}context._gateValidationHash=sha256Hex(canonicalizeForHash({stageId:context.stageId,outputs:normalized,errors:gate.errors}));}
  const deps=[];
  if(context.stageId!=="P00") {const id=`P${String(Number(context.stageId.slice(1))-1).padStart(2,"0")}`,f=path.join(context.paths.receipts,`${id}.json`); if(!fs.existsSync(f)) throw new Error(`missing prerequisite receipt ${id}`);const prior=json(f),check=await validatePStageReceipt({root:context.root,episode:context.episode,jobId:context.jobId,runId:context.runId,stageId:id,receipt:prior,phase:"resume"});if(!check.ok)throw new Error(`invalid prerequisite receipt ${id}: ${check.errors.join("; ")}`);deps.push({stageId:id,receiptPath:path.relative(context.root,f).replaceAll("\\","/"),receiptHash:hashFile(f),contentIdentity:pStageReceiptContentIdentity(prior)});}
  const inputHashes=Object.fromEntries(Object.entries(context.runConfig.inputHashes||{})); const now=new Date().toISOString();
  for(const unit of workUnits) {const workUnitId=typeof unit==="string"?unit:unit.workUnitId; const cp=context.checkpointStore.readCheckpoint(workUnitId); if(!cp) throw new Error("work unit checkpoint must be opened before commit"); const manifestHash=normalized.find(x=>x.role===(typeof unit==="string"?null:unit.outputRole))?.manifestHash||(typeof unit==="string"?null:unit.outputManifestHash)||cp.outputManifestHash; if(!manifestHash)throw new Error("work unit must bind an output manifest hash");if(cp.status==="completed"&&cp.outputManifestHash!==manifestHash){const error=new Error("STALE_CHECKPOINT: completed work unit output manifest changed");error.code="STALE_CHECKPOINT";throw error;}if(cp.status!=="completed")context.checkpointStore.completeCheckpoint(workUnitId,manifestHash); const entry={schemaVersion:"ArtifactJournalEntryV1",journalEntryId:`${workUnitId}:${cp.attempt}:completed`,workUnitId,inputHashes:cp.inputHashes,outputManifestHash:manifestHash,status:"completed",attempt:cp.attempt,recoveryAction:"none",startedAt:cp.startedAt||now,completedAt:now}; appendArtifactJournalEntry({root:context.root,entry});}
  const validationHash=context._gateValidationHash||sha256Hex(canonicalizeForHash({stageId:context.stageId,runId:context.runId,outputs:normalized,dependencies:deps}));
  const modelCalls=(context.policy?.editorialModelOptions&&["P07","P08","P09"].includes(context.stageId))||context.policy?.productionLunaTransport&&["P01","P05","P07","P09","P12"].includes(context.stageId)||context.policy?.actualMediaReview&&context.stageId==="P12"?deriveModelCalls(normalized.map(row=>json(contained(context.root,row.path))),context.root):undefined;const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:context.episode,jobId:context.jobId,runId:context.runId,stageId:context.stageId,stageRunId:context.stageRunId,producerVersion:"p-stage-v1",inputHashes,dependencies:deps,outputs:normalized,workUnits:workUnits.map(x=>typeof x==="string"?x:x.workUnitId),...(modelCalls?{modelCalls}:{}),gate:{id:`${context.stageId.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash},completedAt:now};
  const errs=validateSchema(receipt,schema("PipelineStageReceiptV1")); if(errs.length){const bad=[...new Set(errs.flatMap(e=>[...e.matchAll(/\/modelCalls\/(\d+)/g)].map(m=>Number(m[1]))))].slice(0,2).map(i=>JSON.stringify(receipt.modelCalls?.[i]).slice(0,600));throw new Error(`stage receipt invalid: ${errs.join("; ")}${bad.length?` (model call: ${bad.join(" | ")})`:""}`);}
  const receiptFile=path.join(context.paths.run,"stages",context.stageId,"receipt.json"); atomic(receiptFile,`${JSON.stringify(receipt,null,2)}\n`); fs.mkdirSync(context.paths.receipts,{recursive:true}); atomic(path.join(context.paths.receipts,`${context.stageId}.json`),`${JSON.stringify(receipt,null,2)}\n`);
  if(context.stageId==="P00") {const config=normalized.find(row=>row.role==="run-config");if(!config)throw new Error("P00 must persist RunConfigV1");const pointer={schemaVersion:"PipelinePointerV1",episodeId:context.episode,jobId:context.jobId,runId:context.runId,runConfigPath:config.path,runConfigHash:config.sha256};const errors=validateSchema(pointer,schema("PipelinePointerV1"));if(errors.length)throw new Error(`pipeline pointer invalid: ${errors.join("; ")}`);atomic(path.join(context.paths.base,"current.json"),`${JSON.stringify(pointer,null,2)}\n`);}
  let previousReceipt=null;if(context.stageId!=="P00"){const previousId=`P${String(Number(context.stageId.slice(1))-1).padStart(2,"0")}`;previousReceipt=json(path.join(context.paths.receipts,`${previousId}.json`));}
  recordPStageReuseBoundary({root:context.root,receipt,previousReceipt});
  return receipt;
}
export async function validatePStageReceipt({root,episode,jobId,runId,stageId,receipt,phase="post"}={}) {
  const errors=validateSchema(receipt,schema("PipelineStageReceiptV1"));
  if(receipt?.episodeId!==episode||receipt?.jobId!==jobId||receipt?.runId!==runId||receipt?.stageId!==stageId) errors.push("receipt identity mismatch");
  if(stageId==="P00") errors.push(...pStageDependencyErrors({receipt}));
  else if(/^P(?:0[1-9]|1[0-3])$/.test(String(stageId||""))){
    const previousId=`P${String(Number(stageId.slice(1))-1).padStart(2,"0")}`;
    try {
      const predecessorFile=contained(root,`build/runtime/pipeline/${episode}/receipts/${previousId}.json`);
      const predecessorBytes=fs.readFileSync(predecessorFile),previousReceipt=JSON.parse(predecessorBytes.toString("utf8"));
      errors.push(...validateSchema(previousReceipt,schema("PipelineStageReceiptV1")));
      if(previousReceipt?.stageId!==previousId||previousReceipt?.episodeId!==episode||previousReceipt?.jobId!==jobId||previousReceipt?.runId!==runId)
        errors.push("stage dependency predecessor identity is missing or stale");
      errors.push(...pStageDependencyErrors({receipt,previousReceipt,previousReceiptHash:sha256Hex(predecessorBytes),requireReceiptHash:stageId==="P13"}));
    } catch(error) { errors.push(`stage dependency predecessor is missing or invalid: ${error.message}`); }
  } else errors.push(...pStageDependencyErrors({receipt}));
  const gateOutputs=[];
  for(const o of receipt?.outputs||[])try{
    if(hashFile(contained(root,o.path))!==o.sha256)errors.push(`output hash mismatch:${o.role}`);
    const m=json(contained(root,o.manifestPath));
    if(hashFile(contained(root,o.manifestPath))!==o.manifestHash||!validateArtifactManifest(m).ok||m.contentHash!==o.sha256)errors.push(`manifest invalid:${o.role}`);
    gateOutputs.push({...o,payload:json(contained(root,o.path))});
  }catch(e){errors.push(e.message);}
  if(["P01","P05","P07","P08","P09","P12"].includes(stageId)){try{const actual=deriveModelCalls(gateOutputs.map(row=>row.payload),root);if((actual.length||receipt?.modelCalls!==undefined)&&JSON.stringify(actual)!==JSON.stringify(receipt?.modelCalls))errors.push("stage modelCalls differs from validated output route evidence");}catch(error){errors.push(`stage modelCalls evidence is invalid: ${error.message}`);}}
  const handler=validatePxx[stageId];
  if(!handler) errors.push(`no current gate handler for ${stageId}`);
  else if(gateOutputs.length===(receipt?.outputs||[]).length){
    let context;try{context=buildPGateContext({root,episode,jobId,runId,stageId,stageRunId:receipt.stageRunId,receipt,phase,outputs:gateOutputs});}catch(error){errors.push(String(error.message||error));}
    if(context&&!keptRebindInputSet({root,episode,runId,stageId,receiptInputs:receipt?.inputHashes,currentInputs:context.inputHashes}))errors.push("receipt frozen input hashes differ from the current P00 RunConfigV1");
    const runConfig=gateOutputs.find(row=>row.role==="run-config")?.payload,capability=gateOutputs.find(row=>row.role==="capability-snapshot")?.payload;
    if(context&&runConfig&&stageId==="P00")context.runConfig=runConfig;if(context&&capability&&stageId==="P00")context.capabilitySnapshot=capability;
    if(!context)return {ok:false,errors,phase};
    const gate=await handler({context,outputs:gateOutputs,phase:"resume"});
    if(!gate.ok)errors.push(...gate.errors.map(message=>`gate ${stageId}: ${message}`));
    if(receipt?.gate?.status!=="PASS"||receipt?.gate?.id!==`${stageId.toLowerCase()}-gate-v1`) errors.push("receipt gate binding is invalid");
  }
  return {ok:!errors.length,errors,phase};
}
export const TRANSIENT_FAILURE_CODES=new Set(["ETIMEDOUT","ECONNRESET","ECONNREFUSED","ECONNABORTED","EPIPE","EAI_AGAIN","ENETUNREACH","EHOSTUNREACH","EBUSY","EPERM","EACCES","TIMEOUT","UND_ERR_CONNECT_TIMEOUT","UND_ERR_HEADERS_TIMEOUT","UND_ERR_BODY_TIMEOUT","UND_ERR_SOCKET","PROVIDER_REQUEST_FAILED","PROVIDER_DEFERRED"]);
export function recordPStageFailure(context,stageId,code,attempt,classified){
  if(code==="STAGE_PAUSED")return false;
  context.retryStore.recordStageClassification({identity:{episodeId:context.episode,stageId,inputIdentityHash:context.inputIdentityHash},classification:code,attempt,lastAttemptAt:new Date().toISOString(),nextEligibleAt:classified.nextEligibleAt,routeHealthHash:context.routeHealthHash,adoptedEngineTreeHash:context.adoptedEngineTreeHash});
  return true;
}
// One source of truth for stage error codes: CommonErrorV1 (PipelineStageResultV1.error.code must list the same codes; test_p_stage_runtime).
// EP001 rehearsal 2026-10-17: a classifier-only code (VISUAL_MIX_TARGET_MISSED) crashed the stage-result write instead of blocking cleanly.
export const P_STAGE_ERROR_CODES=Object.freeze([...JSON.parse(fs.readFileSync(new URL("../../schemas/CommonErrorV1.schema.json",import.meta.url),"utf8")).properties.code.enum]);
export function classifyPFailure({error,attempt=1,policy={},now=Date.now()}={}) {
  const allowed=new Set(P_STAGE_ERROR_CODES);
  // W583: transient network and Windows file-lock codes are transport failures (backoff + retry), and a provider content error
  // (one candidate's bytes) is a unit rejection, never SCHEMA_MISMATCH. EP001 2026-10-15: unknown codes blocked whole stages
  // as non-retryable and the unattended pipeline sat idle for hours.
  const transient=TRANSIENT_FAILURE_CODES.has(error?.code)||TRANSIENT_FAILURE_CODES.has(error?.cause?.code);
  const unitContent=!transient&&isProviderMaterializationError(error);
  const supplied=transient?"TRANSPORT_FAILURE":unitContent?"TECHNICAL_REJECT":allowed.has(error?.code)?error.code:allowed.has(error?.errorClass)?error.errorClass:null;
  const code=supplied||(/stale.?checkpoint/i.test(String(error?.message||""))?"STALE_CHECKPOINT":/schema|validation|malformed/i.test(String(error?.message||""))?"SCHEMA_MISMATCH":"SCHEMA_MISMATCH");
  const detail=code==="output-budget-rejected"&&typeof error?.admissionReason==="string"?`${code}:${error.admissionReason}`:error?.message||code;
  const message=String(detail).replace(/[\r\n]+/g," ").slice(0,500);
  const eligible=()=>{const value=error?.nextEligibleAt;if(value===null)return null;const parsed=value?new Date(value):null;return parsed&&Number.isFinite(parsed.getTime())?parsed.toISOString():null;};
  const explicitActions=new Set(["REPAIR_INPUT","DEFER","BACKOFF","RETRY","QUARANTINE_UNIT","REJECT_UNIT","BLOCK_RUN","REOPEN_CHECKPOINT","PAUSE_CHECKPOINT","STOP"]);
  if(code==="STAGE_PAUSED")return {error:{schemaVersion:"CommonErrorV1",code,action:"DEFER",message,retryable:true,nextEligibleAt:null},nextEligibleAt:null,status:"DEFERRED"};
  if(error?.action&&explicitActions.has(error.action)){const action=error.action,paused=action==="PAUSE_CHECKPOINT"||action==="STOP";return {error:{schemaVersion:"CommonErrorV1",code,action,message,retryable:error.retryable===true,nextEligibleAt:eligible()},nextEligibleAt:eligible(),status:paused?"BLOCKED":action==="DEFER"?"DEFERRED":action==="BACKOFF"||action==="RETRY"?"BACKOFF":"BLOCKED"};}
  if(supplied&&code==="output-budget-rejected")return {error:{schemaVersion:"CommonErrorV1",code,action:"BLOCK_RUN",message,retryable:false,nextEligibleAt:eligible()},nextEligibleAt:eligible(),status:"BLOCKED"};
  if(supplied&&["oversized-completion","invalid-structured-completion","truncated-completion","output-budget-rejected","CAPABILITY_UNAVAILABLE","BILLING_EVIDENCE_UNAVAILABLE","PAUSE_CHECKPOINT"].includes(code))return {error:{schemaVersion:"CommonErrorV1",code,action:"PAUSE_CHECKPOINT",message,retryable:error?.retryable===true,nextEligibleAt:eligible()},nextEligibleAt:eligible(),status:"BLOCKED"};
  if(["AUTH_UNAVAILABLE","QUOTA_EXHAUSTED"].includes(code)) {const nextEligibleAt=eligible();return {error:{schemaVersion:"CommonErrorV1",code,action:"DEFER",message,retryable:true,nextEligibleAt},nextEligibleAt,status:"DEFERRED"};}
  if(["TRANSPORT_FAILURE","RATE_LIMIT","RENDER_FAILURE"].includes(code)&&attempt<(code==="RENDER_FAILURE"?2:(policy.maxTransportAttempts||3))) {
    const delay=code==="RENDER_FAILURE"?60_000:attempt===1?60_000:300_000;
    const retryAt=new Date(now+delay),providerAt=error?.nextEligibleAt?new Date(error.nextEligibleAt):null;
    const nextEligibleAt=providerAt&&Number.isFinite(providerAt.getTime())&&providerAt>retryAt?providerAt.toISOString():retryAt.toISOString();
    return {error:{schemaVersion:"CommonErrorV1",code,action:code==="RENDER_FAILURE"?"RETRY":"BACKOFF",message,retryable:true,nextEligibleAt},nextEligibleAt,status:"BACKOFF"};
  }
  const action=code==="STALE_CHECKPOINT"?"REOPEN_CHECKPOINT":code==="AUTH_UNAVAILABLE"||code==="QUOTA_EXHAUSTED"?"DEFER":code==="RATE_LIMIT"?"BACKOFF":code==="TRANSPORT_FAILURE"||code==="RENDER_FAILURE"?"RETRY":code==="PROVIDER_SHAPE_ERROR"?"QUARANTINE_UNIT":["RIGHTS_REJECT","TECHNICAL_REJECT","RELEVANCE_REJECT"].includes(code)?"REJECT_UNIT":["COVERAGE_BLOCK","CAPABILITY_BLOCK","QA_BLOCK","CHANNEL_TARGETS_LOCK_MISMATCH","VISUAL_MIX_TARGET_MISSED"].includes(code)?"BLOCK_RUN":"REPAIR_INPUT";
  return {error:{schemaVersion:"CommonErrorV1",code,action,message,retryable:false,nextEligibleAt:eligible()},nextEligibleAt:eligible(),status:"BLOCKED"};
}
