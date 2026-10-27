#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {GATE_FILES,GATE_FILES_AUTO,GATE_FILES_HARDCODED,gateFilesForRoot,hashGateFiles} from "./lib/gate_integrity.mjs";
import {isChannelProject,isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {testProviderContracts} from "./test_provider_contracts.mjs";
import {computeEssentialProviders} from "./lib/provider_essentiality.mjs";
import {mediaObjectCachePaths} from "./lib/media_object_paths.mjs";
import {validateEditorialModelOptions} from "./lib/p_editorial_options.mjs";

const ROOT=process.cwd(),read=relative=>fs.readFileSync(path.join(ROOT,relative),"utf8");
const retiredProviderIds=[["deep","seek"].join(""),["ali","baba"].join("")];
const retiredRouteTerms=[...retiredProviderIds,["q","wen"].join("")];
const retiredModelPrefixes=[["deep","seek-"].join(""),["q","wen"].join("")];
assert(/import\s*\{[^}]*\breadJson\b[^}]*\}\s*from\s*["']\.\/lib\/files\.mjs/.test(read("build/tools/stage_runner.mjs")), "stage_runner recovery evidence must use the shared BOM-tolerant JSON reader");
assert(!/JSON\.parse\(fs\.readFileSync/.test(read("build/tools/stage_runner.mjs")), "stage_runner must not keep a private JSON parser on a canonical route");
for (const reviewer of ["llm_review_media.mjs", "llm_review_generated_media.mjs", "llm_review_frames.mjs"]) {
  const source = read(`build/tools/${reviewer}`);
  assert(/renameWithRetry/.test(source), `${reviewer} must use the shared transient Windows rename retry helper`);
  assert(!/fs\.renameSync\(/.test(source), `${reviewer} must not retain direct atomic rename calls`);
}
{
  const full="a".repeat(64),paths=mediaObjectCachePaths({root:ROOT,batchHash:full,sourceKey:"b".repeat(64),mediaSha256:"c".repeat(64),artifactType:"strip",ext:".mp4",pid:12345,nonce:"12345678-1234-4234-8234-123456789abc"});
  for(const [name,value] of Object.entries(paths))assert(value.length<240,`Windows-safe media cache ${name} exceeds 239 characters: ${value.length}`);
  assert(paths.objectDir.includes(path.join("build","runtime","media-cache","review")),"transient source objects must use the compact runtime cache, not long episode evidence paths");
}
assert.equal(GATE_FILES.length,new Set(GATE_FILES).size,"gate manifest list contains duplicates");
for(const relative of gateFilesForRoot(ROOT))assert(fs.existsSync(path.join(ROOT,relative)),`gate manifest target missing: ${relative}`);
assert.equal(gateFilesForRoot(ROOT).some(relative=>relative.startsWith("plan/")),!isChannelProject(ROOT),"director tooling gate targets apply only in the engine repository");
assert.equal(Object.keys(hashGateFiles(ROOT)).some(relative=>relative.startsWith("plan/")),!isChannelProject(ROOT),"director tooling is omitted from channel gate hashes");

const contracts=testProviderContracts(ROOT);
assert(contracts.contracts>=19&&contracts.adapters>=17,"complete provider contract/adapter suite regressed");
const registry=JSON.parse(read("build/config/provider_registry.json")),byId=new Map((registry.providers||[]).map(provider=>[provider.id,provider]));
const naraProvider=byId.get("nara");assert(naraProvider,"nara provider missing");assert.equal(naraProvider.enabled,true,"live-validated NARA must be active");assert.equal(naraProvider.required,true,"live-validated NARA must be in the required provider denominator");
for(const id of ["trove"]){const provider=byId.get(id);assert(provider,`${id} dormant provider missing`);assert.equal(provider.enabled,false,`${id} must remain disabled until its issued key is installed`);assert.equal(provider.required,false,`${id} must not fail the active-provider denominator while pending`);assert(/^pending-/.test(provider.status||""),`${id} pending status is not explicit`);}

// PROVIDER ESSENTIALITY (2026-07-28): demonstrate the classifier firing in BOTH directions on
// synthetic fixtures before trusting it -- CLAUDE.md's testing culture requires this, and this is
// exactly the kind of check that's useless if it always returns "essential" (fails safe but never
// actually relaxes anything) or always returns "non-essential" (relaxes but never actually blocks).
{
  const fakeRegistry={providers:[
    {id:"pexels",enabled:true,required:true,tier:"stock-api",capabilities:["image"],priority:10},
    {id:"pixabay",enabled:true,required:true,tier:"stock-api",capabilities:["image"],priority:20},
    {id:"nara",enabled:true,required:true,tier:"national-archives-api",capabilities:["video"],priority:10},
  ]};
  const fakePlan={planSha256:"plan-abc",items:[
    {name:"covered-item",tier:"historical-api",mediaType:"image",outcome:"selected"},
    {name:"blocked-item",tier:"national-archives-api",mediaType:"video",visualIntent:"1930s newsreel",outcome:"selected"},
  ]};
  // Case 1: a down provider WITH a healthy same-tier peer and no prior candidates -- redundancy
  // proxy must mark it non-essential (the whole point: continue without it).
  const redundancyCase=computeEssentialProviders({registry:fakeRegistry,plan:fakePlan,priorCandidates:null});
  assert(!redundancyCase.essential.has("pexels"),"provider with a healthy same-tier peer must be classified non-essential");
  // Case 2: a down provider with NO peer for its item -- must stay essential and name the blocked item.
  assert(redundancyCase.essential.has("nara"),"sole provider for an item's tier/capability must stay essential");
  assert.deepEqual(redundancyCase.blockedBy.get("nara"),["blocked-item"],"essential-provider failure must name the exact blocked item");
  // Case 3: already-fetched proxy -- prior candidates already clear the floor without this
  // provider's contribution, so it must be non-essential even with NO peer at all.
  const alreadyFetchedPlan={planSha256:"plan-xyz",items:[{name:"already-covered",tier:"stock-api",mediaType:"video",outcome:"selected"}]};
  const alreadyFetchedCandidates={planSha256:"plan-xyz",items:{"already-covered":{candidates:[
    {provider:"other-provider-a"},{provider:"other-provider-b"},{provider:"other-provider-c"},{provider:"other-provider-d"},
  ]}}};
  const alreadyFetchedRegistry={providers:[{id:"pixabay",enabled:true,required:true,tier:"stock-api",capabilities:["video"],priority:10}]};
  const alreadyFetchedCase=computeEssentialProviders({registry:alreadyFetchedRegistry,plan:alreadyFetchedPlan,priorCandidates:alreadyFetchedCandidates});
  assert(!alreadyFetchedCase.essential.has("pixabay"),"provider whose item already cleared the floor from other providers must be non-essential, even with no live peer");
  // Case 4: fail-closed bootstrap -- no plan at all yet must keep EVERY required provider essential.
  const bootstrapCase=computeEssentialProviders({registry:fakeRegistry,plan:null,priorCandidates:null});
  assert.deepEqual([...bootstrapCase.essential].sort(),["nara","pexels","pixabay"],"no-plan bootstrap must fail closed to every required provider essential");
}

const gate=read("build/tools/lib/gate_integrity.mjs");
assert(/production mode must be declared before any gated production command/.test(gate),"mode-first refusal missing");
assert(!/integrity check skipped/.test(gate),"pre-mode gate skip wording/path reappeared");
assert(GATE_FILES_HARDCODED.includes("build/approved_designed_assets.json"),"user-only designed assets allowlist is not HARDCODED");
assert(GATE_FILES_HARDCODED.includes("build/config/media_review_policy.json"),"executable media-review breadth policy must be HARDCODED");
assert(GATE_FILES_HARDCODED.includes("build/config/provider_capabilities.json"),"provider capability/pricing policy must be HARDCODED");
for(const intakeControlPlane of ["build/tools/lib/episode_intake.mjs","build/tools/test_episode_intake.mjs"])assert(GATE_FILES_HARDCODED.includes(intakeControlPlane),`${intakeControlPlane} controls intake safety and must be HARDCODED`);
assert(GATE_FILES_HARDCODED.includes("build/tools/test_channel_neutral_engine_invariants.mjs"),"channel-neutral generic engine invariants must remain protected");
for(const testPlanControl of ["build/tools/lib/hardening_test_catalog.mjs","build/tools/lib/test_timeouts.mjs","build/tools/verify_project_hardening.mjs","build/tools/affected_tests.mjs","build/tools/test_hardening_harness.mjs","build/tools/test_director_tooling_scope.mjs","build/tools/test_affected_tests_pool.mjs"])assert(GATE_FILES_HARDCODED.includes(testPlanControl),`${testPlanControl} controls canonical test coverage and must be HARDCODED`);
runEngineOnly(ROOT,"test_architecture_regressions.mjs director gate target assertion",()=>assert(GATE_FILES_HARDCODED.includes("plan/tools/preship_check.sh"),"engine preship control must be HARDCODED"));
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/build_delegation.mjs")&&GATE_FILES_HARDCODED.includes("build/tools/test_build_delegation.mjs"),"temporary build delegation authority and its regression proof must be HARDCODED");
assert(/autoApprovals:[\s\S]{0,160}Array\.isArray\(prior\?\.autoApprovals\)[\s\S]{0,160}\.\.\.\s*\(autoCommit/.test(gate),"protected/delegated gate re-pins must preserve append-only AUTO approval history and append delegated AUTO changes separately");
assert(/GATE_REPIN_CAPABILITY/.test(gate)&&/validateDelegatedValidationEvidence/.test(gate)&&/capability:GATE_REPIN_CAPABILITY/.test(gate),"delegated gate re-pin must require an explicit capability and commit-bound validation evidence");
const delegationSource=read("build/tools/lib/build_delegation.mjs"),productionModeSource=read("build/tools/production_mode.mjs");
assert(/protected-gate-repin/.test(delegationSource)&&/requires explicit capability scope/.test(delegationSource)&&/lacks capability/.test(delegationSource),"build delegation must explicitly scope protected gate re-pins");
assert(/production-recovery/.test(delegationSource)&&/recoveryCapabilities/.test(delegationSource)&&/recoveryCapabilities/.test(gate),"production recovery must be a separately snapshotted delegated capability, not an implication of gate re-pin");
assert(/validateDelegatedValidationEvidence\(approval\.validationEvidence/.test(delegationSource)&&/validationEvidenceHash/.test(delegationSource)&&!/validationEvidence:\s*approval\.validationEvidence\s*\|\|/.test(delegationSource),"delegated approval validates supplied evidence and persists only its content hash");
assert(/--validation-evidence/.test(productionModeSource)&&/agent === "agent" && !validationEvidence/.test(productionModeSource)&&/validationEvidence, episode/.test(productionModeSource),"agent gate re-pins must receive repository-local commit-bound validation evidence");
for(const autonomousControl of ["build/config/autonomous_recovery.json","build/tools/wassupdoc_autonomous.mjs","build/tools/lib/ox_engineering_writer.mjs","build/tools/test_ox_engineering_writer.mjs"])assert(GATE_FILES_HARDCODED.includes(autonomousControl),`${autonomousControl} controls autonomous recovery and must be HARDCODED`);
const autonomousPolicy=JSON.parse(read("build/config/autonomous_recovery.json")),autonomousSource=read("build/tools/wassupdoc_autonomous.mjs");
assert.equal(autonomousPolicy.schemaVersion,1);assert.equal(autonomousPolicy.stateFile,"build/runtime/autonomous_recovery.json");assert.equal(autonomousPolicy.canary?.stopBefore,"P7");assert.equal(autonomousPolicy.canary?.maxPhases,6);assert.equal(autonomousPolicy.repair?.primaryModel,"gpt-6-luna");assert.equal(autonomousPolicy.repair?.primaryWriter,"canonical-checkout");assert.deepEqual(autonomousPolicy.repair?.models,["gpt-6-luna"]);assert(!JSON.stringify(autonomousPolicy).includes("gpt-6-sol"),"autonomous recovery policy must never select Sol");
assert(/pathToFileURL\(path\.resolve\(process\.argv\[1\]\)\)\.href\s*===\s*import\.meta\.url/.test(autonomousSource),"autonomous CLI must use Windows-safe file URL main-module detection");assert(!/new URL\(import\.meta\.url\)\.pathname/.test(autonomousSource),"autonomous CLI may not use URL pathname main-module detection");assert(/validateControllerRequest\(episode\)/.test(autonomousSource)&&/EP900 is not an allowed live canary/.test(autonomousSource),"EP900 reserved-canary refusal is missing");assert(/stopBefore:STOP_BEFORE,maxPhases:MAX_CANARY_PHASES/.test(autonomousSource),"autonomous controller must hard-bind the P7/six-phase canary limits");assert(/refuses inherited PRODUCTION_AGENT=user/.test(autonomousSource)&&!/PRODUCTION_AGENT\s*=\s*["']user/.test(autonomousSource),"autonomous controller must refuse and never mint user authority");
const activeLeasePredicate=autonomousSource.match(/const activeLease = boundary => ([^;]+);/)?.[1]||"";
assert(/boundary\?\.activeLease/.test(activeLeasePredicate)&&/boundary\?\.lease\?\.active/.test(activeLeasePredicate)&&/boundary\?\.boundary\?\.state === "RUNNING"/.test(activeLeasePredicate)&&/boundary\?\.state === "RUNNING"/.test(activeLeasePredicate),"autonomous controller must preserve every explicit/computed active-lease signal");
assert(!/leaseOwner/.test(activeLeasePredicate),"raw lease-owner metadata must not establish lease liveness");
assert(/createReasoningAdapter/.test(autonomousSource)&&/reasoningAdapter:createReasoningAdapter\(\{root\}\)/.test(autonomousSource)&&/supervisor \|\| createAutonomousSupervisor\(\{root\}\)/.test(autonomousSource),"autonomous controller must wire the declared production reasoning adapter into the live supervisor");
assert(/codex-subscription-diagnosis/.test(autonomousSource),"engineering repair must use the configured Codex subscription diagnosis route");
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/assemblyai_language.mjs"),"AssemblyAI locale boundary must be HARDCODED");
assert(read("build/tools/transcribe_aai.mjs").includes('from "./lib/assemblyai_language.mjs"'),"transcriber must use the protected shared locale boundary");
for(const providerRatePolicy of ["build/config/provider_rate_limits.json","build/tools/lib/provider_rate_limits.mjs","build/tools/test_provider_rate_limits.mjs"])assert(GATE_FILES_HARDCODED.includes(providerRatePolicy),`${providerRatePolicy} provider-rate policy/proof must be HARDCODED`);
assert(GATE_FILES_AUTO.includes("build/tools/refresh_provider_limits.mjs"),"provider limit refresh producer must remain AUTO");
for(const maintenanceControl of ["build/config/maintenance_policy.json","build/tools/lib/maintenance.mjs","build/tools/test_maintenance.mjs"])assert(GATE_FILES_HARDCODED.includes(maintenanceControl),`${maintenanceControl} startup maintenance authority must be HARDCODED`);
for(const runtimeMaintenance of ["build/runtime/maintenance/status.json","build/runtime/maintenance/skills.json","build/runtime/maintenance/provider_docs.json","build/runtime/maintenance/llm_capabilities.json"])assert(!GATE_FILES.includes(runtimeMaintenance),`${runtimeMaintenance} external freshness evidence must remain runtime-only`);
const maintenanceSource=read("build/tools/lib/maintenance.mjs"),providerDocsRefresh=read("build/tools/refresh_provider_docs.mjs"),preflightSource=read("build/tools/preflight.mjs");
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/host_capabilities.mjs"),"shared host capability probe must remain HARDCODED");
const hostCapabilitySource=read("build/tools/lib/host_capabilities.mjs"),reviewSource=read("build/tools/llm_review_media.mjs");
assert(/probeHostCapabilities/.test(hostCapabilitySource)&&/(?:fs\.renameSync|renameWithRetry)/.test(hostCapabilitySource)&&/host-capability/.test(hostCapabilitySource),"host capability probe must verify write/rename and emit a stable blocker identity");
assert(/probeHostCapabilities/.test(preflightSource)&&/shared production state writable\+lockable/.test(preflightSource),"startup preflight must catch shared-state ACL blockers before provider fan-out");
assert(/probeHostCapabilities/.test(reviewSource)&&/quota-state-unavailable/.test(reviewSource),"S15 must use the same single host capability contract");
assert(/assertNoActiveBuildDelegation/.test(preflightSource)&&/process\.argv\.includes\("--final"\)/.test(preflightSource),"final preflight must refuse an active temporary build delegation");
const maintenancePolicy=JSON.parse(read("build/config/maintenance_policy.json")),maintenanceRuntimeFiles=[maintenancePolicy.statusFile,maintenancePolicy.domains.skills.stampFile,maintenancePolicy.domains.providerDocs.statusFile,maintenancePolicy.domains.llmCapabilities.statusFile,maintenancePolicy.domains.openCodeGo.catalogFile,maintenancePolicy.domains.providerLimits.catalogFile];
assert(maintenanceRuntimeFiles.every(relative=>typeof relative==="string"&&relative.startsWith("build/runtime/")),"maintenance policy freshness/catalog outputs must remain runtime-only");
assert(/maintenance refuses inherited PRODUCTION_AGENT=user authority/.test(maintenanceSource)&&!/process\.env\.PRODUCTION_AGENT\s*=(?!=)/.test(maintenanceSource),"maintenance must refuse user authority and never mint it");
assert(/runtime.*maintenance.*provider_docs/.test(providerDocsRefresh)&&!/stampFreshness\(DOCS_AUDIT/.test(providerDocsRefresh),"provider-doc refresh must not mutate protected provider_docs_audit.json merely to update freshness");
assert(!/build["'],\s*["']config["'],\s*["']skill_freshness\.json/.test(preflightSource),"preflight must not write routine skill freshness into config source");
assert(!GATE_FILES.includes("build/runtime/provider_rate_limit_state.json")&&!GATE_FILES.includes("build/runtime/provider_limits_catalog.json"),"runtime provider limit state/catalog must not be HARDCODED");
const workerPoolSource=read("build/tools/lib/model_worker_pool.mjs"),workerExecutorSource=read("build/tools/lib/opencode_worker_executor.mjs"),workerBridgeSource=read("build/tools/episode_diagnosis_bridge.mjs"),workerPolicy=JSON.parse(read("build/config/worker_orchestration.json")),schedulerSource=read("build/tools/lib/worker_scheduler.mjs"),workOrderSource=read("build/tools/lib/work_orders.mjs");
for(const episodeWorkerControl of ["build/tools/episode_worker_bridge.mjs","build/tools/test_episode_worker_boundary.mjs"])assert(GATE_FILES_HARDCODED.includes(episodeWorkerControl),`${episodeWorkerControl} controls bounded episode artifact authority and must be HARDCODED`);
assert(GATE_FILES_AUTO.includes("build/tools/lib/opencode_worker_executor.mjs"),"OpenCode Go transport adapter must be gate-tracked AUTO while routing policy remains HARDCODED");
assert(GATE_FILES_AUTO.includes("build/tools/lib/s15_provider_dispatch_boundary.mjs"),"S15 lower provider dispatch boundary must remain gate-tracked AUTO");
for(const [name,source] of [["model_worker_pool",workerPoolSource],["opencode_worker_executor",workerExecutorSource],["episode_diagnosis_bridge",workerBridgeSource]])assert(!/spawnSync\(\s*["']opencode|OPENCODE_EXECUTABLE/.test(source),`${name} restored the accidental local OpenCode CLI dependency`);
assert.equal(workerPolicy.discovery?.apiBaseUrl,"https://opencode.ai/zen/go/v1","OpenCode Go worker discovery must use the approved direct API base");
assert.equal(workerPolicy.discovery?.metadataUrl,"https://models.dev/api.json","OpenCode Go cost/capability metadata must remain refreshable rather than hard-coded per model");
assert.equal(workerPolicy.director?.adapter,"codex-subscription","the primary Luna worker must use the Codex subscription");
assert.equal(workerPolicy.director?.model,"gpt-6-luna","the primary worker must use the current Codex Luna model");
assert.equal(workerPolicy.director?.fallback,undefined,"the director has no undeclared worker fallback");
assert.equal(workerPolicy.director?.canonicalWriter,true,"local Luna must remain the canonical integrating engineering writer");
assert.equal(workerPolicy.director?.writesCanonicalCheckout,true,"the local execution host must own canonical checkout through the guarded writer");
assert.equal(workerPolicy.director?.directRepairDefault,true,"ordinary engineering repairs must default to the Astra-authorized local executor");
assert.equal(workerPolicy.director?.readOnly,false,"the active execution coordinator must not be frozen into a read-only role");
assert.deepEqual(workerPolicy.director?.delegatesTo,["gpt-6-luna-specialist"],"production episode routing must delegate only to the bounded Luna specialist");
assert.equal(workerPolicy.director?.freeModelDiscovery?.enabled,false,"production episode routing must not discover OpenCode catalog workers");
assert.equal(workerPolicy.routingContract?.schemaVersion,1,"model routing contract schema must be explicit");
assert.deepEqual(workerPolicy.routingContract?.authority,{model:"claude-opus-5-5",provider:"claude-local",protocol:"claude-code-cli",command:"claude",sameBuild1Scope:true,authorityCapabilities:["architecture","engineering","orchestration","policy","work-order-authorization","full-overhaul-scope"],auditOnly:false,exclusiveWith:["gpt-6-astra"],requiresAuthorityMode:"opus-fallback"},"production authority must retain the full, exclusive Build-1 Opus authority contract");
assert.equal(workerPolicy.routingContract?.fallbackAuthority,undefined,"the removed Opus-during-Astra-outage fallback must not remain after Opus promotion");
assert.equal(workerPolicy.routingContract?.localLuna?.model,"gpt-6-luna","Codex Luna route must name the exact model");
assert.equal(workerPolicy.routingContract?.localLuna?.primaryAdapter,"codex-subscription","Codex subscription must be the first Luna adapter");
assert.equal(workerPolicy.routingContract?.localLuna?.fallback,undefined,"the Luna route has no undeclared fallback");
assert.equal(workerPolicy.routingContract?.localLuna?.reasoningEffort,"high","Luna reasoning effort must remain explicit");
assert(!JSON.stringify({adapter:workerPolicy.director?.adapter,model:workerPolicy.director?.model,preferredModels:workerPolicy.director?.preferredModels,delegatesTo:workerPolicy.director?.delegatesTo}).includes("ox-alpha-free"),"deprecated Ox must not remain an active director selection");
assert(workerPolicy.routing?.excludedModels?.includes("opencode-go/ox-alpha-free"),"deprecated Ox must be explicitly excluded from optional catalog selection");
assert(/requireActiveBuildDelegation/.test(read("build/tools/lib/ox_engineering_writer.mjs"))&&/protected-engineering-repair/.test(read("build/tools/lib/ox_engineering_writer.mjs"))&&/runtime state/.test(read("build/tools/lib/ox_engineering_writer.mjs")),"Ox writer must enforce delegated engineering authority and runtime immutability");
assert(!/runOxCanonicalRepair|OX_PRIMARY_MODEL/.test(autonomousSource),"active autonomous repair path must not import the deprecated Ox writer");
assert(!/executeOpenCodeWorker|Ox Alpha Free/.test(workerBridgeSource),"active diagnosis bridge must not instantiate the deprecated Ox/OpenCode director");
assert(/OPENCODE_API_KEY/.test(workerPoolSource)&&/OPENCODE_API_KEY/.test(workerExecutorSource),"OpenCode Go discovery/execution must use the existing project API-key contract");
assert(!/bulkCheapMaxCost/.test(JSON.stringify(workerPolicy.routing||{}))&&Number(workerPolicy.routing?.bulkCheapMaxCombinedUsdPerMillion)>0,"worker cost threshold must declare its USD-per-million unit explicitly");
assert(/isLocalOnlyModel/.test(workerPoolSource)&&/localOnlyFamilies/.test(workerPoolSource),"OpenCode Go Luna must remain local-subscription-only and fail closed in the OpenCode worker pool");
assert(!/rateLimitCooldownSeconds/.test(workerPoolSource),"fixed rate-limit cooldown reappeared in worker pool");
assert(/fallbackEligibility/.test(workerPoolSource)&&/fallback-backoff/.test(read("build/tools/lib/provider_rate_limits.mjs"))&&/eligibleAt/.test(workerPoolSource),"provider reset/fallback eligibility is not persisted");
assert(/effectiveConcurrency/.test(schedulerSource),"scheduler lost quota-aware concurrency reducer");
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/work_orders.mjs"),"build/tools/lib/work_orders.mjs controls durable work-order execution and must be HARDCODED");
assert.equal(workerPolicy.workOrders?.schemaVersion,1,"durable work-order schema must be explicit");
assert(/WORK_ORDER_SCHEMA_VERSION/.test(workOrderSource)&&/immutableHash/.test(workOrderSource)&&/input drift/.test(workOrderSource),"durable work orders must bind immutable inputs and refuse drift");
assert(/runWorkerDag/.test(workOrderSource)&&/syncS15WorkOrders/.test(workOrderSource)&&/syncWorkflowWorkOrders/.test(workOrderSource),"durable work orders must reuse the existing DAG and cover S15 plus declared workflows");
assert(/redact/.test(workOrderSource)&&/evidenceProof/.test(workOrderSource),"work-order state must redact secrets and retain hash-bound completion evidence");
assert(/deferred-rate-limit/.test(workerPoolSource),"rate limits must defer rather than become production failures");
assert(/requiredCapabilities/.test(workerPoolSource)&&/capabilities\.has\(cap\)/.test(workerPoolSource),"OpenCode worker selection must filter by declared modality capability before dispatch");
assert(/openCodeImageContent/.test(workerExecutorSource)&&/image_url/.test(workerExecutorSource),"external image triage must use validated image_url attachments");
assert.equal(workerPolicy.taskTypes?.["image-triage"]?.resourceClass,"image-triage","image triage must have a bounded resource pool separate from text workers");
assert.deepEqual(workerPolicy.routing?.localOnlyFamilies,["luna"],"Luna must remain explicitly local-subscription-only");
const routingSource=read("build/tools/autopilot.mjs");
assert(/isLunaModel/.test(routingSource)&&/model_provider="openai"/.test(routingSource)&&!routingSource.includes("codex"+"RouterUp"),"the local reasoning adapter must pin the direct Codex subscription without probing a retired route");
assert(/routing-policy-violation/.test(routingSource)&&/isAstraModel/.test(routingSource),"the local reasoning adapter must reject Astra model dispatch");
const autoJudges=GATE_FILES_AUTO.filter(relative=>/(?:^|\/)(?:audit_|verify_|validate_|final_acceptance|reset_episode|run_episode|stage_|gate_integrity)/.test(relative));
assert.deepEqual(autoJudges,[],`trust-bearing judges/orchestrators remain AUTO: ${autoJudges.join(", ")}`);
for(const relative of ["build/tools/slice_episode.mjs","build/tools/render_chapter.mjs","build/tools/prepare_concat.mjs","build/tools/verify_final_media.mjs"])assert(/requireHandoffOrDeclare/.test(read(relative)),`${relative} lost user-orchestrator handoff guard`);

// No shell:true launch exceptions remain.
const SHELL_TRUE_AUDITED = new Set();
const toolsRoot=path.join(ROOT,"build","tools"),dangerous=[];
// Strip only "//" that is preceded by start-of-line or whitespace, so a real code line
// (e.g. a "https://" or "file://" literal earlier on the same line) can't hide a genuine
// shell:true from the scan by having its trailing text mistaken for a line comment.
// The match additionally REQUIRES object-literal position ("{" or "," before the key): the only
// way this flag reaches spawn/execFile is as a property of the options object, and a bare
// substring scan also matched shell:true inside prose -- e.g. run_episode.mjs's own error string
// "cannot run npm without shell:true" -- which failed this test for quoting the rule it obeys.
// Anything that genuinely sets the option still matches; `//`-stripping above is unchanged.
const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile()&&entry.name.endsWith(".mjs")){const source=fs.readFileSync(file,"utf8").replace(/(^|\s)\/\/[^\n]*/gm,"$1");if(/[{,]\s*shell\s*:\s*(?:true|process\.platform)/.test(source)){const rel=path.relative(ROOT,file);if(!SHELL_TRUE_AUDITED.has(rel))dangerous.push(rel);}}}};walk(toolsRoot);runEngineOnly(ROOT,"shell-free director tools",()=>walk(path.join(ROOT,"plan","tools")));
assert.equal(SHELL_TRUE_AUDITED.size,0,"shell:true allow-list must remain empty");
assert.deepEqual(dangerous,[],`shell-based process launch reappeared: ${dangerous.join(", ")}`);

const retired=spawnSync("python",[path.join(ROOT,"build","tools","transcribe_fast.py")],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false});
if(retired.error?.code==="EPERM"){
  // Restricted lane hosts may forbid child creation. Keep the direct behavioral assertion for
  // hosts that can spawn; on EPERM, inspect the entrypoint's refusal path without turning the
  // host limitation into an architecture regression failure.
  const retiredSource=read("build/tools/transcribe_fast.py");
  assert(/there is no local production fallback/.test(retiredSource),"retired transcription entrypoint must retain its explicit no-fallback refusal");
  assert(/raise SystemExit\(2\)/.test(retiredSource)||/sys\.exit\(2\)/.test(retiredSource),"retired transcription entrypoint must refuse with exit code two");
}else{
  assert.equal(retired.status,2,"retired local transcription entrypoint did not fail closed");
  assert(/there is no local production fallback/.test(retired.stderr||""),"retired transcription refusal is ambiguous");
}

const activeExecutionMap=JSON.parse(read("production/EXECUTION_MAP.json"));
const excerptPolicy=JSON.parse(read("build/config/credited_excerpt_policy.json"));
assert.equal(excerptPolicy.maximumClipSeconds,15,"credited-excerpt cap follows the user decision of 2026-10-23 (DECISIONS: Fair-use on relevance with strike guard)");
assert.equal(excerptPolicy.discovery.automatedYouTubeAudiovisualDownload,false);
assert.equal(excerptPolicy.maximumClipSeconds,15,"the credited-excerpt lane cap stays the decided 15 s, independent of the youtube-transformative lane");
if(activeExecutionMap.pipelineId==="p00-p13-v1"){
  const ids=Array.from({length:14},(_,index)=>`P${String(index).padStart(2,"0")}`),scripts=JSON.parse(read("package.json")).scripts||{};
  assert.deepEqual(activeExecutionMap.stages.map(stage=>stage.id),ids,"active production map must contain exactly P00-P13");
  assert.deepEqual(activeExecutionMap.stages.map(stage=>stage.script),ids.map(id=>id.toLowerCase()),"each P stage must have one canonical package route");
  for(const [index,stage] of activeExecutionMap.stages.entries()){
    assert.equal(stage.owner,"persistent-supervisor",`${stage.id} must remain supervisor-owned`);
    assert.equal(stage.stageRunnerName,stage.id,`${stage.id} runner identity is canonical`);
    assert.equal(stage.gate?.mode,"enforce",`${stage.id} must fail closed in enforce mode`);
    assert.equal(stage.gate?.validator,`validate${stage.id}`,`${stage.id} gate handler must be explicit`);
    assert.equal(stage.gate?.module,"build/tools/lib/p_stage_gates.mjs",`${stage.id} gate owner must be the P gate registry`);
    assert.deepEqual(stage.requires,index?[ids[index-1]]:[],`${stage.id} prerequisites must be the current P predecessor`);
    assert.equal(stage.next,ids[index+1]||null,`${stage.id} next stage must remain in the P graph`);
    assert.deepEqual(stage.evidence,[`build/runtime/pipeline/EP###/receipts/${stage.id}.json`],`${stage.id} receipt path is canonical`);
    const route=scripts[stage.script]||"";
    assert(route.includes(`node build/tools/stage_runner.mjs ${stage.id} --evidence build/runtime/pipeline/EP###/receipts/${stage.id}.json -- node ${stage.executable}`),`${stage.id} package route must bind the runner, receipt, and executable`);
  }
  assert.equal(scripts.p07a,undefined,"P07 substeps cannot become selectable package stages");
  assert.equal(scripts.p07b,undefined,"P07 substeps cannot become selectable package stages");
  const executor=read("build/tools/autopilot.mjs"),supervisor=read("build/tools/lib/autopilot_supervisor.mjs"),runner=read("build/tools/stage_runner.mjs"),runtime=read("build/tools/lib/p_pipeline_supervisor.mjs"),recovery=read("build/tools/lib/p_recovery_resolver.mjs"),engine=read("engine/runtime/engine_pipeline.mjs");
  assert(/if\(isPipelineMap\(activeMap\)\)[\s\S]{0,260}return pipelineStartup\(\{root,job,launcher:npmLauncher\}\)/.test(executor),"P startup must dispatch P00 before legacy prepare/mode/preflight");
  assert(/Branch before legacy startup recovery, S-stage[\s\S]{0,600}if\(isPipelineMap\(liveMap\)\)/.test(supervisor),"P recovery must branch before legacy recovery actions");
  assert(/resolvePRecovery/.test(runtime)&&/validatePStageReceipt/.test(recovery),"P resume must be receipt-validated and P-owned");
  assert(/const handler=validatePxx\[stage\][\s\S]{0,280}phase:"pre"/.test(runner),"P pre-dispatch gates must run before the producer child is spawned");
  assert(/validatePStageReceipt/.test(runner)&&/status!=="COMPLETE"/.test(runner),"stage runner must independently validate typed P results and receipts");
  assert(/loadExecutionMap\(root\)/.test(engine)&&/evaluatePStageEvidence/.test(engine)&&/P production is supervisor-owned/.test(engine),"engine pipeline must validate P receipts without running a second producer");
  assert.doesNotMatch(executor,/if\(isPipelineMap\(activeMap\)\)[\s\S]{0,700}runPackage\("prepare:episode"/,"P00 startup cannot fall through to legacy preparation");
  assert(!Object.keys(scripts).some(key=>/^s(?:0[1-9]|[12][0-9]|30)$/.test(key)),"legacy S stages cannot be package-selectable");
  assert.equal((activeExecutionMap.concurrency?.sideStages||[]).length,0,"P graph cannot dispatch side stages");
  console.log("TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified.");
}else{
const history=read("build/tools/fetch_history_media.mjs"),providerClients=read("build/tools/lib/provider_clients.mjs"),ledger=read("build/tools/lib/invocation_log.mjs");
assert(/mediaSearchConcurrencyPolicy/.test(history)&&/mediaSearchProviderConcurrency/.test(history)&&/concurrencyPolicy\.maxGlobal/.test(history)&&/adaptiveSearchCoverage/.test(history)&&!/QUERY_PROVIDER_CONCURRENCY/.test(history),"full-provider search lost provider-configured bounded concurrency or adaptive comparison depth");
assert(/candidate_progress\.json/.test(history)&&/running-not-usable/.test(history)&&/failed-not-usable/.test(history),"interrupted provider search diagnostics are no longer explicit and non-usable");
assert(/if \(hardFailures\)/.test(history)&&/candidate_failure\.json/.test(history)&&/No usable candidate batch was committed/.test(history),"provider failure path no longer refuses partial candidate batches");
assert(/coverageRepairByName/.test(history)&&/requestBatchHash !== priorCandidates\.batchHash/.test(history)&&/retryKeys/.test(history)&&/preservedRepairNames/.test(history),"coverage repair must be sparse, current-batch-bound, and preserve unaffected evidence");
// S15 uses the role-aware treatment ladder: evidence remains strict, designed visuals use the
// registry, and only narrative residuals can reach the generated-still route.
const gapResolver=read("build/tools/resolve_review_gaps.mjs"),s15Stage=JSON.parse(read("production/EXECUTION_MAP.json")).stages.find(stage=>stage.id==="S15");
assert(GATE_FILES_AUTO.includes("build/tools/resolve_review_gaps.mjs"),"bounded review-gap resolver must remain AUTO behind independent verification");
assert(/roleFor\(/.test(gapResolver)&&/createDesignedSceneTerminal/.test(gapResolver)&&/outcome: "generated-selected"/.test(gapResolver)&&/manifestName: item\.beatId/.test(gapResolver),"S15 must resolve designed scenes directly and reserve stable generated terminals for eligible residuals");
assert(/TERMINAL_MODE/.test(gapResolver)&&/validateTerminalReviewAttestation/.test(gapResolver)&&/gapSha256/.test(gapResolver)&&/treatment_ladder_receipt\.json/.test(gapResolver)&&/handed .* residual beat\(s\) to the sealed treatment ladder/.test(gapResolver),"terminal review resolution must validate current proof, seal rung outcomes, and hand remaining evidence gaps forward without a cliff");
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/terminal_review_recovery.mjs")&&GATE_FILES_HARDCODED.includes("build/tools/test_terminal_review_recovery.mjs"),"partial terminal recovery authority and regression must be HARDCODED");
assert(/plan\.items\.filter\(item=>item\.outcome==="generated-selected"\)/.test(history),"terminal miss attestation must inspect the full plan, not API-only sourceItems");
assert(s15Stage?.persistentSupervisor?.workflow?.some(step=>step.packageScript==="media:review:resolve-gaps"&&JSON.stringify(step.args)===JSON.stringify(["--max","5"])),"S15 must run the bounded small-gap resolver before independent verification");
assert.equal(s15Stage?.persistentSupervisor?.terminalMissRecovery?.packageScript,"media:review:resolve-gaps-terminal","S15 terminal quality recovery must use its dedicated bounded route");
assert.equal(s15Stage?.persistentSupervisor?.terminalMissRecovery?.repairPackageScript,"media:review:repair-terminal","S15 must repair only the known pre-transaction terminal partial-write shape");
assert.equal(s15Stage?.persistentSupervisor?.terminalMissRecovery?.verifyPackageScript,"history:review","terminal quality recovery must retain the independent verifier");
assert.deepEqual(s15Stage?.persistentSupervisor?.terminalMissRecovery?.requires,{proof:"supervisor-issued-current-bounded-exhaustion-attestation",roleFloors:"build/config/media_review_policy.json",designedTreatments:"build/config/treatment_registry.json",generatedRole:"narrative-broll-only",generatedRoute:"S17"},"terminal quality recovery must bind role floors, registry treatments, and narrative-only generated residuals");
assert(/completionState/.test(read("build/tools/verify_media_review.mjs"))&&/COMPLETE_WITH_TERMINAL_MISSES/.test(read("build/tools/fetch_history_media.mjs"))&&/completionState/.test(read("build/tools/media_census.mjs")),"S15/S16/S18 must carry and enforce an explicit sourced-versus-terminal-miss completion state");
assert(/terminalGapRows = qualityRecovery\.gaps\.map/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/designed-registry/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/narrative-broll/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"terminal recovery must attest every current gap and classify registry or narrative treatment eligibility");
assert(/summarizeReviewGapTaxonomy/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/aggregateBoundary/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"review-resourcing exhaustion must preserve a typed aggregate boundary instead of generic retry or mixed terminal conversion");
assert(/normalizeReviewGapReason/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/rawKinds/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"review-gap evidence must normalize historical reason variants while retaining their raw values for audit");
assert(/buildTypedReviewGapQueues/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/typed_review_gap_recovery\.json/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"mixed S15 gaps must produce a sparse typed recovery manifest instead of a generic replay");
assert(/semanticPairs/.test(read("build/tools/lib/autopilot_supervisor.mjs"))&&/typed-semantic-ledger-miss/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"bounded S15 residual recovery must activate exact ledger misses and one current-batch semantic candidate without broad replay");
assert(/uncaughtExceptionMonitor/.test(ledger)&&/outputSummary:summary/.test(ledger),"invocation ledger lost redacted uncaught-error diagnostics");

const sourcingPolicy=read("build/tools/lib/sourcing_policy.mjs"),planGate=read("build/tools/validate_media_plan.mjs"),reviewGate=read("build/tools/verify_media_review.mjs"),censusGate=read("build/tools/media_census.mjs");
for(const role of ["literal-subject","visible-action","contextual-substitute"])assert(sourcingPolicy.includes(role),`required contextual search role missing: ${role}`);
for(const role of ["named-entity","date-era","location","primary-source-artifact","archival-audiovisual"])assert(sourcingPolicy.includes(role),`required documentary evidence search role missing: ${role}`);
const documentaryPolicy=JSON.parse(read("build/config/documentary_sourcing_policy.json")),providerDocs=JSON.parse(read("build/config/provider_docs_audit.json")),providerRegistry=JSON.parse(read("build/config/provider_registry.json"));
assert.equal(documentaryPolicy.profile,"documentary-evidence-first");assert.equal(documentaryPolicy.requiredSearchRoles.length,7);
for(const provider of providerRegistry.providers) if (provider.tier !== "authoring" && provider.tier !== "deprecated") assert(providerDocs.providers?.[provider.id]?.docs?.length,`provider docs audit missing: ${provider.id}`);
assert.equal(providerRegistry.providers.find(provider=>provider.id==="nara")?.enabled,true,"live-validated NARA provider was not activated");
assert(/availableOnline/.test(providerClients)&&/typeOfMaterials/.test(providerClients),"NARA documentary search filters are missing");
assert(/X-Api-Key/.test(providerClients)&&!/wskey:key/.test(providerClients),"Europeana must use the documented X-Api-Key header, not deprecated URL credentials");
assert(/PLACEHOLDER/.test(sourcingPolicy)&&/validateSearchPasses/.test(planGate),"placeholder query families are not machine-refused at plan validation");
assert(/providerQueryJobs\(provider,record,searchPasses,\{includeGenericStockVideo: !fallbackMediaType\}\)/.test(history)&&!/queryFamilies\.slice\(0,4\)/.test(history),"provider engine does not execute every required contextual pass/query and the bounded generic narrative-video extension");
assert(/buildProviderSpecificQueryJobs\(provider\.id, item, searchPasses/.test(sourcingPolicy)&&/queryStage:\s*Number\(pass\.pass\)\s*\+\s*1/.test(sourcingPolicy),"providerQueryJobs no longer keeps provider-shaped planning and every authored query on the generic path");
assert(/validateExhaustionAttestation/.test(reviewGate)&&/validateExhaustionAttestation/.test(censusGate)&&/supervisorTerminalProof/.test(sourcingPolicy)&&/currentBatchHash/.test(sourcingPolicy)&&/coverageGaps/.test(sourcingPolicy),"documented misses require complete provider coverage or a current bounded supervisor proof that preserves incomplete query facts");
assert(/action_source_repair\.json/.test(history)&&/repairState !== \"pending\"/.test(history)&&/requestBatchHash/.test(history),"bounded action-source repair must be exact-batch, pending-only, and isolated from ordinary coverage repair");
const supervisorForActionRepair=read("build/tools/lib/autopilot_supervisor.mjs");
assert(/action-source-repair/.test(supervisorForActionRepair)&&/reviewScope: \"action-only\"/.test(supervisorForActionRepair)&&/actionSourceRepairAttempts/.test(supervisorForActionRepair),"action-source recovery must return through a one-shot action-only S15 frontier");

const generatedPolicy=JSON.parse(read("build/config/generated_image_profile.json")),registerGenerated=read("build/tools/register_generated_media.mjs"),reviewGenerated=read("build/tools/verify_generated_media.mjs"),storyboard=read("build/tools/storyboard.mjs"),layoutAudit=read("build/tools/audit_layout.mjs");
assert.deepEqual(generatedPolicy.routeOrder,["codex-in-house"],"Codex is the sole approved image route");
assert.equal(generatedPolicy.routes["codex-in-house"]?.enabled,true,"Codex subscription must be enabled as the image route");
assert.deepEqual(generatedPolicy.routes["codex-in-house"]?.models,["gpt-image-2"],"Codex image route must use gpt-image-2 only");
for(const routeId of ["ai33-api","pollinations-api"]) { assert.equal(generatedPolicy.routes[routeId]?.enabled,false,`${routeId} must be disabled`); assert.equal(generatedPolicy.routes[routeId]?.automatic,false,`${routeId} automatic mode must be disabled`); assert.equal(generatedPolicy.routes[routeId]?.declaredRun,false,`${routeId} declared-run mode must be disabled`); assert.equal(generatedPolicy.routes[routeId]?.manual,false,`${routeId} manual mode must be disabled`); }
assert(!Object.keys(generatedPolicy.routes).some(key=>/^openai/i.test(key))&&!Object.values(generatedPolicy.routes).some(route=>route.provider==="openai"),"ambiguous bare/direct OpenAI image API route reappeared");
assert.equal(generatedPolicy.routes["ai33-api"]?.owner,"claude-or-codex");assert.equal(generatedPolicy.routes["pollinations-api"]?.owner,"claude-or-codex");
assert.equal(generatedPolicy.minimumLandscapeWidth,1600);assert.equal(generatedPolicy.minimumLandscapeHeight,900);
for(const source of [registerGenerated,reviewGenerated,storyboard,censusGate])assert(!/below (?:the )?4K|<3840/.test(source),"retired native-4K generated-image requirement reappeared");
for(const field of ["clearSubject","artifactFree","textReadable","usableAt1080p"])assert(reviewGenerated.includes(field)||JSON.stringify(generatedPolicy).includes(field),`generated visual review lost ${field}`);
assert(/assets\\\/\(\?:illus\|generated\)/.test(layoutAudit)&&/generatedFiles/.test(layoutAudit)&&/minimumLandscapeWidth/.test(layoutAudit),"final layout audit does not enforce the protected generated-image floor for assets/generated");

const stageRunner=read("build/tools/stage_runner.mjs"),stageJournal=read("build/tools/lib/stage_journal.mjs"),sync=read("build/tools/sync_suite.mjs");
assert(/15000/.test(stageRunner)&&/heartbeat/.test(stageRunner),"15-second atomic stage heartbeat disappeared");
assert(/FFMPEG_PATH/.test(stageRunner)&&/FFPROBE_PATH/.test(stageRunner)&&/node_modules["']?,["']ffmpeg-static/.test(stageRunner),"atomic stages no longer inject project-pinned media binaries");
assert(/YT_DLP_PATH/.test(stageRunner)&&/build["']?,["']runtime["']?,["']bin/.test(stageRunner),"atomic stages no longer inject the checksum-pinned project-local yt-dlp runtime");
for(const field of ["agent","command","evidence","next","updatedAt"])assert(stageJournal.includes(field),`cross-agent stage checkpoint lost ${field}`);
assert(/Wassup Doc/.test(sync)&&!/Webber hyper|Herzchild hyper/.test(sync),"suite sync scope must remain Wassup Doc only");
assert(!/"\.env"/.test(sync),"suite sync must never overwrite project-local credentials");

const scripts=JSON.parse(read("package.json")).scripts||{},allowedDirect=new Set(["test:providers","test:work-orders","test:architecture","test:gate-evidence","gate:evidence:migrate","test:zero-touch","test:gates","test:blueprint","test:sfx","test:transcript","test:cost","test:sweep","test:schema","test:cue","test:review","test:corpus","test:frontier","test:lexical","test:router","test:flow","test:editorial","test:render-input","test:render-bridge","test:item-structure","test:timestamp-authority","engine:run","engine:release","test:engine","test:affected","test:rule-registry","test:release-train","test:stage-timing","resume","credentials","credentials:status","skills:check","maintenance:daily","stale-state:sweep","stale-state:report","test:stale-state","voices","lint:architecture"]);
allowedDirect.add("resume:audit"); // Read-only diagnostics must not create a stage-journal invocation.
for(const [name,command] of Object.entries(scripts))if(!/stage_runner\.mjs/.test(command)&&!allowedDirect.has(name)&&!/^powershell /.test(command))assert.fail(`production package route is not atomic-stage wrapped: ${name}=${command}`);

// Defect 011 architecture contract: every persistent-supervisor stage in the real
// production S05-S18 span must bind every canonical EXECUTION_MAP evidence path on
// the final package route of its persistent workflow. The map, not route naming
// conventions, is authoritative.
const executionMapForEvidence=JSON.parse(read("production/EXECUTION_MAP.json"));
const packageTokens=command=>String(command).match(/"[^"]*"|\S+/g)?.map(token=>token.replace(/^"|"$/g,""))||[];
const stageRunnerIdentity=command=>{const tokens=packageTokens(command),index=tokens.findIndex(token=>token.endsWith("stage_runner.mjs"));return index>=0?tokens[index+1]:null;};
const routeEvidence=command=>{const tokens=packageTokens(command),bound=[];for(let index=0;index<tokens.length-1;index++)if(tokens[index]==="--evidence")bound.push(tokens[index+1]);return bound;};
for(const stage of executionMapForEvidence.stages.filter(entry=>/^S(?:0[5-9]|1[0-8])$/.test(entry.id)&&entry.persistentSupervisor&&Array.isArray(entry.evidence))){
  const expectedRunner=stage.stageRunnerName||stage.name,workflow=stage.persistentSupervisor.workflow||[],packageSteps=workflow.filter(step=>step.packageScript);
  assert(packageSteps.length,`${stage.id} persistent workflow has no package-script completion route`);
  const finalStep=packageSteps.at(-1),finalRoute=scripts[finalStep.packageScript];
  assert(finalRoute,`${stage.id} final workflow package route is missing: ${finalStep.packageScript}`);
  assert.equal(stageRunnerIdentity(finalRoute),expectedRunner,`${stage.id} final workflow route must emit ${expectedRunner}`);
  assert.deepEqual(routeEvidence(finalRoute),stage.evidence,`${stage.id} final workflow route ${finalStep.packageScript} evidence binding must exactly equal EXECUTION_MAP canonical evidence`);
  const owningRoute=scripts[stage.script];
  if(owningRoute&&stageRunnerIdentity(owningRoute)===expectedRunner)assert.deepEqual(routeEvidence(owningRoute),stage.evidence,`${stage.id} canonical script route ${stage.script} must preserve exact evidence bindings`);
}
const s17ForDefect011=executionMapForEvidence.stages.find(stage=>stage.id==="S17"),s17FinalPackage=s17ForDefect011.persistentSupervisor.workflow.filter(step=>step.packageScript).at(-1);
const s17ResidualAuthor=s17ForDefect011.persistentSupervisor.workflow.find(step=>step.id==="author-generated-residual-prompts");
assert.equal(s17ResidualAuthor?.owner,"creative-author","S17 residual prompt authoring must use the policy-pinned Opus creative route");
assert.equal(s17ResidualAuthor?.creativeAuthorTask,"image-prompt-draft","S17 residual prompt decisions must use the configured image-prompt-draft Opus task");
assert.equal(s17ResidualAuthor?.kind,"author-if-terminal-miss","S17 prompt authoring must remain conditional on a validated terminal miss");
assert.deepEqual(s17ResidualAuthor?.inputs,["build/media_plan.json","assets/history/_review/candidates.json","assets/history/_review/selections.json","assets/history/history_manifest.json","assets/history/_review/review_attestation.json","assets/history/_review/terminal_miss_attestation.json"],"S17 prompt author must bind the media plan, applied manifest, candidate/review evidence, and exact terminal miss attestation");
const s17PromptRoute=JSON.parse(read("build/config/llm_routing.json")).tasks["image-prompt-draft"];
assert.equal(s17PromptRoute?.provider,"claude-local","S17 image prompt plan must resolve to the authenticated Claude route");
assert.equal(s17PromptRoute?.model,"claude-opus-5-5","S17 image prompt plan must use Opus 5.5");
assert(/80\+ characters/.test(s17ResidualAuthor?.instruction||""),"S17 prompt task must encode the residual generator's substantive-prompt contract");
assert.equal(s17FinalPackage.packageScript,"image:review","S17 final persistent workflow packageScript is image:review");
assert.equal(stageRunnerIdentity(scripts[s17FinalPackage.packageScript]),"independent-generated-media-review","S17 final workflow route emits the canonical stage runner identity");
assert.deepEqual(routeEvidence(scripts[s17FinalPackage.packageScript]),["assets/generated/generated_image_manifest.json","assets/generated/_review/generated_review_attestation.json"],"S17 final workflow route binds both canonical evidence paths");
assert.equal(s17ForDefect011.persistentSupervisor.workflow.find(step=>step.id==="bind-generated-residuals-to-plan")?.packageScript,"media:generated-register","S17 must register generated bytes before review");
assert.equal(s17ForDefect011.persistentSupervisor.workflow.find(step=>step.id==="draft-independent-generated-review")?.packageScript,"image:review:llm","S17 must use the real multimodal generated-image reviewer");
assert(/REVIEW=path\.join\(ROOT,"assets","generated","_review","generated_review\.json"\)/.test(read("build/tools/verify_generated_media.mjs")),"generated verifier must consume the independent visual review artifact");
const s15ForDefect011=executionMapForEvidence.stages.find(stage=>stage.id==="S15"),s15Draft=s15ForDefect011?.persistentSupervisor?.workflow?.find(step=>step.id==="draft-independent-media-review");
assert.equal(s15Draft?.packageScript,"media:review:llm","S15 must draft through the existing multimodal media-review route");
assert.deepEqual(s15Draft?.args,["--all","--episode","EP###"],"S15 media-review draft must be episode-neutral and review the complete batch");
assert(!JSON.stringify(s15Draft?.inputs||[]).includes("visible_review_bundle"),"S15 must not require the removed generic visible-review bundle");
assert.deepEqual(s15ForDefect011?.persistentSupervisor?.terminalRecovery?.stageIds,["S13","S14"],"exhausted S15 recovery must widen/materialize downstream only, never replay S09-S12");
assert.match(String(s15ForDefect011?.persistentSupervisor?.terminalRecovery?.description||""),/no generic S09-S12 replay|no provider search/i,"exhausted S15 recovery must remain no-search and bounded");
assert(/preflight\.schemaVersion!==4/.test(censusGate)&&/preflight\.episode!==plan\.episode/.test(censusGate)&&/preflight\.coverageVerified!==true/.test(censusGate)&&/preflightAt>candidatesGeneratedAt/.test(censusGate)&&/candidatesGeneratedAt>preflightExpiry/.test(censusGate)&&/coverageMode===\"current-batch\"/.test(censusGate)&&/assessProviderCoverage/.test(censusGate)&&/computeBatchHash/.test(censusGate),"media census must bind schema-v4 preflight identity, acquisition-time ordering, and exact current-batch coverage");
assert(!/Date\.now\(\)>=preflightExpiry/.test(censusGate),"media census must not reject an acquisition-valid batch solely because the preflight TTL elapsed afterward");
const shortlistProducer=fs.readFileSync(path.join(ROOT,"build","tools","author_media_shortlist.mjs"),"utf8");
assert(/computeBatchHash\(sheet\)/.test(shortlistProducer),"S13 must verify the immutable S12 batch before acting as its recovery identity witness");
assert(/ensureFreshRelevance\(sheet\)/.test(shortlistProducer),"S13 shortlist must rank with the current relevance derivation");
assert(!/writeFileSync\(CANDIDATES/.test(shortlistProducer),"S13 shortlist must never rewrite the S12-owned candidates.json input");
assert(/rankedForShortlist/.test(shortlistProducer)&&/priorExposure\s*>=\s*MAX_ASSET_REUSE/.test(shortlistProducer),"S13 must defer saturated assets behind under-exposed semantic alternatives so S15 is not fed repeated dead ends");
assert(/shortlist_gaps\.json/.test(shortlistProducer)&&/batchHash/.test(shortlistProducer)&&/REVIEW_FRONTIER_MAX_PER_BEAT/.test(shortlistProducer),"S13 must widen only current-batch review-gap beats to the bounded review ceiling");
assert(/currentBatchOnlyPreflight/.test(shortlistProducer)&&/localPreview/.test(shortlistProducer)&&/libraryMatch/.test(shortlistProducer),"gap widening under covered-by-current-batch preflight must prefer local/current bytes and avoid unauthorized remote acquisition");

const tracked=new Set(GATE_FILES),targetPattern=/(?:^|\s)(?:node|python)\s+("[^"]+"|[^\s]+)/g;
for(const [name,command] of Object.entries(scripts)){
  for(const match of String(command).matchAll(targetPattern)){
    const target=match[1].replaceAll('"',"").replaceAll("\\","/");
    if(!target.startsWith("build/")||target==="build/tools/stage_runner.mjs")continue;
    assert(tracked.has(target),`package production target is outside both integrity tiers: ${name} -> ${target}`);
  }
}
assert(/npm_lifecycle_event/.test(stageRunner)&&/approvedInvocation/.test(stageRunner),"stage runner lost the exact HARDCODED package-route allowlist");
assert(/PIPELINE_INTERNAL_TOKEN/.test(read("build/tools/lib/stage_context.mjs"))&&/timingSafeEqual/.test(read("build/tools/lib/stage_context.mjs")),"stage context lost secret capability verification");
// W309A bound every caller to its wrapping stage name, which refused gate pinning under the mode route (2026-10-04).
assert(/bindStage:true/.test(read("build/tools/lib/stage_context.mjs"))&&/stageMatches=!bindStage\|\|/.test(read("build/tools/lib/stage_context.mjs")),"stage-name binding must apply to P-stage producers only, not generic gated tools");
// The disabled S12 side lane must not be asserted against the P00-P13 map (rehearsal finding, 2026-10-04).
assert(/if\(sideLaneConfig\.enabled===true\)assertSideLaneEvidenceDisjoint/.test(read("build/tools/autopilot.mjs"))&&/if \(config\.enabled === true\) assertSideLaneEvidenceDisjoint/.test(read("build/tools/lib/autopilot_supervisor.mjs")),"side-lane evidence check must run only when the side lane is enabled");
const arbitrary=spawnSync(process.execPath,[path.join(ROOT,"build","tools","stage_runner.mjs"),"unauthorized-stage","--",process.execPath,"-e","process.exit(0)"],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,npm_lifecycle_event:""}});
assert.notEqual(arbitrary.status,0,"arbitrary stage/child execution unexpectedly succeeded");
const directPin=spawnSync(process.execPath,["--input-type=module","--eval",`import(${JSON.stringify(pathToFileURL(path.join(ROOT,"build","tools","lib","gate_integrity.mjs")).href)}).then(m=>m.pinGateManifest({reason:"unauthorized direct probe",reapprove:true}))`],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,STAGE_RUN_ID:"",PIPELINE_INTERNAL_TOKEN:""}});
assert.notEqual(directPin.status,0,"direct pinGateManifest import unexpectedly succeeded");

const excerptRegister=read("build/tools/register_credited_excerpt.mjs"),excerptGate=read("build/tools/validate_credited_excerpts.mjs"),libraryReview=read("build/tools/verify_library_review.mjs");
assert(excerptPolicy.allowedRightsBasis.includes("legal-reviewed-editorial-excerpt")&&excerptPolicy.rightsBasisRequiringLegalReviewId.includes("legal-reviewed-editorial-excerpt"),"editorial excerpt can bypass an external legal-review record");
for(const source of [excerptRegister,excerptGate,libraryReview])assert(/credit(?:Text|edExcerpt|EntireExcerpt|sourceCredit)/.test(source),"credited excerpt provenance/overlay contract is not end-to-end");

const youtubePolicy=JSON.parse(read("build/config/youtube_transformative_policy.json"));
assert.equal(youtubePolicy.maximumClipSeconds,9);
assert.equal(youtubePolicy.faceCheck.mandatory,true);
assert.equal(youtubePolicy.discovery.automatedYouTubeAudiovisualDownload,true,"youtube-transformative lane is the intentional, audited exception -- scoped to this file only");
assert(typeof youtubePolicy.perSourceBudgetFormula==="string"&&/max\(1,\s*distinctYoutubeSourcesPlannedThisEpisode\)/.test(youtubePolicy.perSourceBudgetFormula),"per-source youtube budget must stay a dynamic formula, never a flat constant");
// P2f fix (2026-07-27): the orphaned production/SCENES.json scenes[]-schema subsystem (validate_storyboard.mjs,
// SCENES.schema.json, CHAPTERS.schema.json) was deleted -- nothing in S08-S20 ever produced that file and
// build/gen.mjs never read it (confirmed dead in PIPELINE_STATE.md's 2026-07-19 investigation). Owned-library
// selection rejection is independently covered by the live media_census.mjs/validate_media_plan.mjs path, which
// this file is not touching, so removing these assertions drops no real coverage.

// MODEL-TIER CEILING (2026-07-26, user-directed cost architecture). Production stages run on the
// cheapest tier that can execute them reliably -- reliability here comes from the gates and evidence
// contracts, not from model capability. Opus is reserved for work ON the pipeline, never for running it.
// Without this assertion the ceiling is a comment, and comments drift.
const routing=JSON.parse(read("build/config/skill_routing.json"));
assert.equal(routing.models?.opusAllowedInProduction,false,"production model ceiling was removed from skill_routing.json");
assert.equal(routing.models?.productionCeiling,"sonnet-low","production model ceiling drifted above sonnet-low");
const ALLOWED_TIERS=new Set(["haiku","sonnet-low"]);
const overTier=Object.entries(routing.stageExecution||{}).filter(([stage,spec])=>stage!=="_note"&&!ALLOWED_TIERS.has(spec?.model));
assert.deepEqual(overTier.map(([stage])=>stage),[],`production stages declare a model above the ceiling: ${overTier.map(([s,v])=>`${s}=${v?.model}`).join(", ")}`);
// Every stage that names a worker must name one that actually exists, or the dispatch silently falls back
// to the (expensive) default agent -- the exact "gate DATA missing while gate CODE looks fine" failure.
for (const [stage,spec] of Object.entries(routing.stageExecution||{})) {
  if (stage==="_note"||!spec?.agent) continue;
  assert(fs.existsSync(path.join(ROOT,".claude","agents",`${spec.agent}.md`)),`stageExecution.${stage} routes to missing agent ${spec.agent}`);
}

// LLM ROUTING ENFORCEMENT (2026-07-27, D6). llm_routing.json is the ONLY place a caller can get a
// model -- runLlmTask() in llm_client.mjs resolves provider/model purely from a task name, so if
// this config is wrong, every caller is wrong the same way. These assertions are the mechanical
// backstop the plan called for: each one was hand-verified to actually fire against deliberately
// broken input (a fake multimodal-but-retired-provider task, a fake mayAccept:true triage task, a
// zeroed ceiling) before being trusted here, per the plan's own verification requirement.
const llmRouting=JSON.parse(read("build/config/llm_routing.json"));
assert.equal(validateEditorialModelOptions(llmRouting).ok,true,"W363's exact four-task options group remains independently validated");
const supervisorPolicy=JSON.parse(read("production/SUPERVISOR_POLICY.json"));
const KNOWN_PROVIDERS=new Set(["gemini","claude-local","codex-subscription"]);
const multimodalModels=new Set(llmRouting.multimodalModels||[]);
const NARROWING_TASKS=new Set(["media-triage-metadata","media-triage-visual"]);
for(const [taskName,spec] of Object.entries(llmRouting.tasks||{})){
  if(spec.editorialOptionsRef){assert.equal(spec.editorialOptionsRef,"p07-p09-editorial-v1",`only the exact W363 option tasks may omit a concrete provider (${taskName})`);assert(llmRouting.editorialModelOptions.tasks.includes(taskName),`${taskName} must be listed in W363 editorial options`);continue;}
  assert(KNOWN_PROVIDERS.has(spec.provider),`llm_routing.json task "${taskName}" names an unknown provider "${spec.provider}"`);
  if(spec.provider==="codex-subscription")assert(["p01-context-extract","p05-relevance","p07-independent-review","p08-independent-review","p09-independent-review","p12-independent-review"].includes(taskName)&&spec.model==="gpt-6-luna",`Codex subscription production routes are limited to exact W368 Luna tasks (${taskName})`);
  assert(typeof spec.model==="string"&&spec.model.length>0,`llm_routing.json task "${taskName}" has no model`);
  assert(!retiredRouteTerms.some(term=>JSON.stringify(spec).toLowerCase().includes(term)),`task "${taskName}" references a deprecated provider/model`);
  if(spec.requiresVision||spec.requiresAudio){
    assert(multimodalModels.has(spec.model),`llm_routing.json task "${taskName}" requires ${spec.requiresVision?"vision":"audio"} but "${spec.model}" is not in multimodalModels[]`);
  }
  if(NARROWING_TASKS.has(taskName))assert.equal(spec.mayAccept,false,`llm_routing.json narrowing task "${taskName}" must never have mayAccept:true -- narrowing tasks may only shortlist, never select`);
}
const perEpisodeCeiling=Number(llmRouting.ceilings?.perEpisodeUsd);
assert(Number.isFinite(perEpisodeCeiling)&&perEpisodeCeiling>0,"llm_routing.json ceilings.perEpisodeUsd must exist and be > 0, or LLM spend has no backstop");
const geminiFallback=Array.isArray(llmRouting.geminiModelFallback)?llmRouting.geminiModelFallback:[];
assert(/^gemini-3\.5-flash-lite$/.test(String(geminiFallback[0]||""))&&/^gemini-3\.1-flash-lite$/.test(String(geminiFallback[1]||"")),"Gemini fallback must start with the high-RPD Lite models; low-RPD flagship models are reserved for explicit quality routes");
assert.equal(llmRouting.tasks?.["media-review"]?.provider,"gemini","default media-review remains on the configured supported Gemini/Gemma route");
for(const taskName of ["narration-review","owned-library-review","music-review","sfx-review"]){assert.equal(llmRouting.tasks?.[taskName]?.model,"gemini-3.5-flash-lite",`${taskName} must start on the high-RPD Lite route; regular Flash is emergency fallback only`);}
assert.equal(llmRouting.tasks?.["semantic-frame-review"]?.model,"gemma-4-26b-a4b-it","semantic-frame-review starts on 26B per W322; qualification evidence is build/qualification/gemini_evidence_v1.json and W322 run 2026-10-03");
assert.deepEqual(llmRouting.tasks?.["semantic-frame-review"]?.fallbackModels,["gemma-4-31b-it","gemini-3.5-flash-lite","gemini-3.1-flash-lite"],"semantic-frame-review retains 31B then flash-lite fallback order per W322 evidence");
assert.equal(llmRouting.tasks?.["media-triage-visual"]?.model,"gemma-4-26b-a4b-it","media-triage-visual starts on the qualified 26B route per W322");
for (const [task, provider, model] of [["script-draft","claude-local","claude-opus-5-5"],["script-revise","claude-local","claude-opus-5-5"],["storyboard-revision-draft","claude-local","claude-opus-5-5"],["storyboard-review-draft","claude-local","claude-opus-5-5"],["youtube-metadata-draft","claude-local","claude-opus-5-5"],["doc-consolidation-draft","claude-local","claude-opus-5-5"],["script-critique","claude-local","claude-opus-5-5"]]) { assert.equal(llmRouting.tasks?.[task]?.provider,provider,`${task} provider drifted`); assert.equal(llmRouting.tasks?.[task]?.model,model,`${task} model drifted`); }
assert.equal(supervisorPolicy.creativeAuthor?.maxCallsPerEpisode?.["script-critique"],2,"script-critique must have a persistent per-episode Opus call ceiling");
for (const [model, ceiling] of Object.entries({"gemma-4-31b-it":[30,16000,14400],"gemma-4-26b-a4b-it":[30,16000,14400],"gemini-3.5-flash-lite":[15,250000,500],"gemini-3.1-flash-lite":[15,250000,500],"gemini-3.8-flash":[5,250000,20],"gemini-3.7-flash":[5,250000,20],"gemini-3.6-flash":[5,250000,20],"gemini-3.5-flash":[5,250000,20],"gemini-3-flash-preview":[5,250000,20]})) { const row=llmRouting.geminiModelLimits?.[model]; assert(row,`missing Gemini limit for ${model}`); /* User 2026-10-02: keys rotate under exact admission control (W299), so ceilings are the published per-key limits with fixed margins: RPM 100%, TPM 95%, RPD 98%. */ assert(row.rpm<=ceiling[0]&&row.tpm<=Math.floor(ceiling[1]*.95)&&row.rpd<=Math.floor(ceiling[2]*.98),`${model} exceeds the published-limit admission margins (RPM 100%, TPM 95%, RPD 98%)`); assert.equal(row.publishedSource,"user AI Studio dashboard 2026-10-02",`${model} limits must cite the published source`); }
for (const model of ["gemma-4-31b-it","gemma-4-26b-a4b-it","gemini-3.5-flash-lite","gemini-3.1-flash-lite","gemini-3.8-flash","gemini-3.7-flash","gemini-3.6-flash","gemini-3.5-flash","gemini-3-flash-preview"]) {
  assert(Number.isInteger(llmRouting.geminiModelLimits?.[model]?.maxOutputTokens) && llmRouting.geminiModelLimits[model].maxOutputTokens >= 4050, `${model} must declare durable output capacity with review headroom`);
}
const llmLimitsSrc=read("build/tools/lib/llm_limits.mjs"),llmClientSrc=read("build/tools/lib/llm_client.mjs"),mediaReviewSrc=read("build/tools/llm_review_media.mjs"),audioReviewSrc=read("build/tools/llm_review_audio.mjs"),frameReviewSrc=read("build/tools/llm_review_frames.mjs"),liveClientSrc=read("build/tools/lib/gemini_live_client.mjs"),temporalPacketSrc=read("build/tools/lib/temporal_frame_packet.mjs"),liveQualificationSrc=read("build/tools/qualify_gemini_live.mjs");
assert(/configuredGeminiKeyCount/.test(llmLimitsSrc)&&/mediaReviewConcurrency/.test(llmLimitsSrc),"media review lane sizing must be derived by the shared limits helper");
assert(/MEDIA_REVIEW_LANES/.test(mediaReviewSrc)&&/configuredGeminiKeyCount\(loadEnv\(ROOT\)\)/.test(mediaReviewSrc),"media review must size lanes from the configured credential pool");
assert(/MEDIA_REVIEW_LANES/.test(frameReviewSrc)&&/configuredGeminiKeyCount\(loadEnv\(ROOT\)\)/.test(frameReviewSrc)&&/recentGeminiSharedScopeSignal/.test(frameReviewSrc)&&!/REVIEW_CONCURRENCY/.test(frameReviewSrc),"semantic frame review must share adaptive media lane sizing and avoid a fixed burst");
assert(/FRONTIER_REQUEST/.test(mediaReviewSrc)&&/FRONTIER_ONLY/.test(mediaReviewSrc)&&/activation request/.test(mediaReviewSrc),"S15 must activate only current-batch frontier pairs after sparse S14 materialization");
assert(/LEDGER_MISS_ONLY/.test(mediaReviewSrc)&&/ledger-miss-only retry: semantic widening is frozen/.test(mediaReviewSrc)&&/reviewScope/.test(mediaReviewSrc),"S15 ledger-miss correction must freeze adaptive widening to the exact sparse marker");
assert(/ASSIGNMENT_ACTION_ONLY/.test(mediaReviewSrc)&&/assignment-action-only retry: semantic widening is frozen/.test(mediaReviewSrc)&&/\(ASSIGNMENT_ACTION_ONLY \|\| RECONCILIATION_ONLY\) && !sparseFrontierNames\.has\(name\)/.test(mediaReviewSrc),"S15 assignment/action and interrupted reconciliation recovery must review only their exact marker and must never enter adaptive semantic widening");
assert(/ACTION_ONLY/.test(mediaReviewSrc)&&/marker\?\.reviewScope === "action-only"/.test(mediaReviewSrc)&&/action-only retry: semantic widening is frozen/.test(mediaReviewSrc),"S15 legacy action-intent correction must remain bound to the exact action-only marker and must not widen semantically");
assert(/MATERIALIZATION_FOLLOWUP_ONLY/.test(mediaReviewSrc)&&/marker\?\.reviewScope === "materialization-follow-up"/.test(mediaReviewSrc)&&/review only the exact newly materialized pairs/.test(mediaReviewSrc),"S15 materialization follow-up must reconcile only the exact newly materialized pairs and must not reopen adaptive review");
assert(/TRANSPORT_FRONTIER_MARKER/.test(mediaReviewSrc)&&/TRANSPORT_ONLY/.test(mediaReviewSrc)&&/transport-only retry/.test(mediaReviewSrc)&&/currentTransportFailure/.test(mediaReviewSrc)&&/transportRetryNames\.delete\(name\)/.test(mediaReviewSrc),"S15 transport recovery must be a consumable current-batch sparse retry frontier, not a permanent semantic defer");
assert(/sparseMarkerNamesForPrecedence/.test(mediaReviewSrc)&&/transportRetryNames = new Set\(\[\.\.\.transportRetryNames\]\.filter\(name => sparseMarkerNamesForPrecedence\.has\(name\)\)\)/.test(mediaReviewSrc),"an unrelated historical transport marker cannot preempt a different active sparse S15 recovery scope");
assert(/transportResults/.test(mediaReviewSrc)&&/transportFailure/.test(mediaReviewSrc)&&/value\?\.transportFailure/.test(mediaReviewSrc),"S15 must preserve nested all-transport failures at beat level so a transport marker is not consumed by a terse semantic miss");
assert(/persistTransportRetry/.test(mediaReviewSrc)&&/deferClass/.test(mediaReviewSrc)&&/transport_deferred/.test(mediaReviewSrc),"S15 must persist typed transport/rate-limit evidence separately from review-quality gaps");
assert(/providerMaxOutputTokensSource/.test(llmClientSrc)&&/geminiModelLimits/.test(llmClientSrc)&&/routing-config/.test(llmClientSrc),"Gemini output capacity must resolve from durable routing metadata when a sealed route omits it");
assert(/preDispatchOnlyFailures/.test(mediaReviewSrc)&&/classifyPreDispatchFailure/.test(mediaReviewSrc)&&/process\.exit\(75\)/.test(mediaReviewSrc),"pre-dispatch review refusals must defer exact review work without semantic widening");
assert(/clearReviewQualityNames/.test(mediaReviewSrc)&&/provider_unavailable/.test(mediaReviewSrc),"pre-dispatch refusals must not persist review-quality widening gaps and stale rows must clear on retry");
const supervisorSourceForTransport=read("build/tools/lib/autopilot_supervisor.mjs");
assert(/bounded S15 action-intent correction/.test(supervisorSourceForTransport)&&/reviewScope: ledgerHydrationOnly \? "typed-frontier" : ledgerMissOnly \? "ledger-miss-only" : actionOnly \? "action-only"/.test(supervisorSourceForTransport),"supervisor must route the legacy action-intent correction through an exact action-only recovery scope while keeping ledger hydration distinct");
assert(/assignmentMaterialization\?\.readyPairs/.test(supervisorSourceForTransport)&&/restoration: "exact assignment\/action checkpoint"/.test(supervisorSourceForTransport)&&/marker\.reviewScope === "typed-frontier"/.test(supervisorSourceForTransport),"supervisor must restore an overwritten assignment/action frontier from the protected job checkpoint and must not broaden that scope for ledger hydration");
assert(/mediaReviewDeferEvidence/.test(supervisorSourceForTransport)&&/restoreMediaReviewTransportFrontier/.test(supervisorSourceForTransport)&&/deferClass: result\.deferClass/.test(supervisorSourceForTransport)&&/frontierSha256/.test(supervisorSourceForTransport)&&/failure: null/.test(supervisorSourceForTransport)&&/provider network transport/.test(supervisorSourceForTransport),"supervisor must persist or restore exact S15 transport frontier identity, clear stale failure state, and preserve network-versus-rate classification");
assert(/action-window cache-bypass retry/.test(supervisorSourceForTransport)&&/staleActionCheckpointAttempts/.test(supervisorSourceForTransport)&&/providerRequestRows/.test(supervisorSourceForTransport)&&/noDurableVerdict/.test(supervisorSourceForTransport),"supervisor may reopen only the exact current action scope after a zero-request cached-response attempt, with a one-shot counter");
assert(/blocked-recovery-evidence/.test(supervisorSourceForTransport)&&/refusing ordinary review replay/.test(supervisorSourceForTransport),"S15 must block when a deferred transport frontier cannot be reconstructed rather than falling back to broad review");
assert(/hydrateLedgerFrontier/.test(mediaReviewSrc)&&/ledgerOnly/.test(mediaReviewSrc)&&/hydrateLedger/.test(mediaReviewSrc)&&/transportRecovery: TRANSPORT_ONLY/.test(mediaReviewSrc),"sparse S15 recovery must rehydrate prior verdicts from exact or transport-context-bound ledger hits without provider calls");
assert(/const ledgerHydrationNames = TARGETED_SOURCE_REPLENISHMENT_ONLY \? names : reviewNames/.test(mediaReviewSrc)&&/await hydrateLedgerFrontier\(ledgerHydrationNames\)/.test(mediaReviewSrc),"ordinary sparse S15 hydration stays on the active frontier while targeted source replenishment has an explicit provider-free full-plan reconciliation");
assert(/const comparative = LEDGER_RECOVERY_ONLY \|\| exactReviewScope \? null : await comparativeAttempts/.test(mediaReviewSrc),"ledger-only and exact S15 recovery must disable comparative provider dispatch");
assert(/selectionDoc\.batchHash === sheet\.batchHash/.test(mediaReviewSrc)&&/resumableFrontier/.test(mediaReviewSrc)&&/checkpointHasAuthoredPrompt/.test(mediaReviewSrc)&&/stored\.contentHash === artifactHash/.test(mediaReviewSrc)&&/lookupLedgerVerdictByPrompt/.test(mediaReviewSrc)&&/TRANSPORT_ONLY \? TRANSPORT_FRONTIER_MARKER/.test(mediaReviewSrc)&&/TRANSPORT_REVIEW_CONTRACT_SHA256/.test(mediaReviewSrc),"review checkpoints must bind to the immutable batch, authored review provenance, and exact candidate bytes, while current policy floors can re-score stored verdicts without reopening provider work");
const checkpointWindowIndex=mediaReviewSrc.indexOf("const checkpointWindowValid");
const checkpointBuildIndex=mediaReviewSrc.indexOf("const checkpoint =");
assert(checkpointWindowIndex>0&&checkpointWindowIndex<checkpointBuildIndex&&/reviewWindowValid\(record, candidate\.mediaType, storedSelection \|\| stored, candidate\.duration\)/.test(mediaReviewSrc),"checkpoint reuse must validate the typed video action window before bypassing the provider");
assert(/const reviewWindowValid = \(record, mediaType, selection, duration\)/.test(mediaReviewSrc)&&/if \(!usable\) return !actionRequiredFor\(record\)/.test(mediaReviewSrc)&&/requiredSeconds/.test(mediaReviewSrc),"ledger and checkpoint reuse must share the action-window validity contract");
assert(/MEDIA_REVIEW_LANES/.test(audioReviewSrc)&&/configuredGeminiKeyCount\(loadEnv\(ROOT\)\)/.test(audioReviewSrc),"audio review must share adaptive media lane sizing");
const mediaReviewVerifierSrc=read("build/tools/verify_media_review.mjs");
assert(/assignPartial/.test(mediaReviewSrc)&&/status: "INCOMPLETE"/.test(mediaReviewSrc)&&/PROVISIONALLY_SELECTED/.test(mediaReviewSrc)&&/candidateVerdicts\?\.\[chosen\.name\]/.test(mediaReviewSrc)&&/preservedVerdict/.test(mediaReviewSrc)&&/FRONTIER_ONLY/.test(mediaReviewSrc)&&/partialAssignment/.test(mediaReviewVerifierSrc)&&/completionState: partialAssignment \? "INCOMPLETE"/.test(mediaReviewVerifierSrc)&&/assignmentState\.status !== "COMPLETE"/.test(read("build/tools/fetch_history_media.mjs")),"infeasible global review must preserve typed provisional evidence, reuse exact checkpoint verdicts during sparse frontier reconciliation, independently attest the partial checkpoint, and keep verification/census/apply completion-only");
assert(/media-review-current-v1/.test(read("build/tools/lib/recovery_resolver.mjs"))&&executionMapForEvidence.stages.find(entry=>entry.id==="S15")?.recoveryValidator === "media-review-current-v1","partial media-review attestations must not advance the ordered S15 frontier");
assert(/input\.disableCache \? null : readCache\(file, \{persistent: Boolean\(input\.creativeCallBudget\)\}\)/.test(llmClientSrc)&&/cacheable && !input\.disableCache/.test(llmClientSrc)&&/disableCache: candidate\.mediaType === "video" && actionRequiredFor\(record\)/.test(mediaReviewSrc),"action-required video reviews must bypass generic cache while creative decisions retain their hash-bound cache across resumes");
const capabilityRefreshSrc=read("build/tools/refresh_capabilities.mjs");
assert(/fetch failed/.test(llmClientSrc)&&/networkTransport/.test(llmClientSrc)&&/llm-client-transport-circuit/.test(llmClientSrc),"plain fetch transport failures must be classified, cooled down, and circuit after two same-model attempts");
assert(/providerTransportOnlyFailures/.test(mediaReviewSrc)&&/persistTransportRetry\(\)/.test(mediaReviewSrc)&&/process\.exit\(75\)/.test(mediaReviewSrc),"an all-transport media-review pass must persist a sparse retry frontier before deferring instead of terminalizing semantic gaps");
assert(/exhaustedGeminiModels/.test(llmClientSrc)&&/modelCooldownActive/.test(llmClientSrc),"Gemini 429 handling must cool down the whole shared model quota, not rotate through every key");
assert(/await recordCall\(root, model, keyIndex/.test(llmClientSrc),"Gemini usage must be persisted before releasing its in-flight reservation");
assert(/recordLimitObservation\(root/.test(llmClientSrc)&&/recordCooldown/.test(llmClientSrc),"Gemini model cooldown must survive a supervisor restart in the shared quota state");
assert(/quotaBucketId/.test(llmClientSrc)&&/bindLegacyKeyBuckets/.test(llmClientSrc),"Gemini quota accounting must bind usage to explicit shared-project or independent-key buckets");
assert(retiredProviderIds.every(provider=>llmRouting.deprecatedProviders?.[provider]==="provider-deprecated"), "deprecated providers must be explicitly typed and fail closed");
assert(!Object.values(llmRouting.tasks || {}).some(spec => retiredRouteTerms.some(term=>JSON.stringify(spec).toLowerCase().includes(term))), "no task may retain a deprecated provider/model reference");
assert(/mediaTransmissionDecision/.test(llmClientSrc)&&/input\.transmissionPurpose/.test(llmClientSrc)&&/authorization-required/.test(llmClientSrc)&&!retiredRouteTerms.some(term=>llmClientSrc.toLowerCase().includes(term)),"all active multimodal adapters must use the exact scoped transmission boundary without retired-provider dispatch code");
assert(/const poolTaskNames/.test(mediaReviewSrc),"media review must retain a bounded provider pool");
assert(!/GEMINI_LIVE_MODEL\s*=\s*["']gemini-/.test(liveClientSrc)&&llmRouting.geminiLive?.preferredModel==="gemini-3.8-live"&&llmRouting.geminiLive?.fallbackModels?.includes("gemini-3-flash-live")&&llmRouting.geminiLive?.qualificationFreshDays===30&&llmRouting.geminiLive?.limits?.tpm===Math.floor(65000*.95)&&llmRouting.geminiLive?.limits?.rpm==="unlimited"&&llmRouting.geminiLive?.limits?.rpd==="unlimited"&&/loadGeminiLiveQualification/.test(liveClientSrc)&&/geminiLiveLaneState/.test(liveClientSrc)&&/mediaReviewTransmissionAuthority/.test(liveClientSrc)&&/sendToolResponse/.test(liveClientSrc),"Gemini Live must use configured preferred/fallback models, per-model fresh qualifications, scoped authority, TPM-only quotas, and typed tool responses");
assert(/quotaHeadroom/.test(liveClientSrc)&&/orderGeminiLiveKeys/.test(liveClientSrc)&&/reserveIfAvailable/.test(liveClientSrc),"Gemini Live dispatch must spread key load by predicted headroom and reserve its shared per-key TPM budget");
assert(/buildTemporalFramePacket/.test(mediaReviewSrc)&&/runGeminiLiveTemporalReview/.test(mediaReviewSrc)&&/geminiLiveLaneState/.test(mediaReviewSrc),"action-required S15 video must use the guarded deterministic frame packet and Gemini Live temporal contract before ordinary semantic review");
assert(/geminiFlashLiteCapacityStatus\(ROOT,/.test(mediaReviewSrc)&&/runGeminiLiveStructuredReview/.test(mediaReviewSrc)&&/all-flash-lite-key-capacity-exhausted/.test(read("build/tools/lib/llm_client.mjs")),"non-sealed video scorecards may use qualified Live only after every configured Flash-Lite key lacks RPM, TPM, and RPD headroom");
assert(/freeFirstOnly: Boolean\(temporalPacket\)/.test(mediaReviewSrc),"temporal companion scoring must stay on the qualified free Gemini lane");
assert(/temporalReview\?\.fallback !== true && temporalReview\?\.reduced && temporalReview\.reduced\.ok === false/.test(mediaReviewSrc)&&/action-window-missing/.test(mediaReviewSrc)&&/retryable: false/.test(mediaReviewSrc),"a qualified temporal response without a valid action window must remain a non-retryable typed review finding, not provider-deferred");
assert(/TEMPORAL_FRAME_PACKET_CONTRACT/.test(temporalPacketSrc)&&/ffprobe/.test(temporalPacketSrc)&&/ffmpeg/.test(temporalPacketSrc)&&/frameHash/.test(temporalPacketSrc),"temporal frame extraction must be deterministic, bounded, and hash-bound");
assert(/qualificationProbe/.test(liveClientSrc)&&/qualifyGeminiLive/.test(liveQualificationSrc)&&/probeSha256/.test(liveQualificationSrc)&&/fs\.renameSync/.test(liveQualificationSrc),"Gemini Live qualification must be an explicit authority-gated probe that atomically publishes current evidence");
assert(/qualificationFreshDays/.test(read("build/tools/maintenance_daily.mjs"))&&/renewGeminiLiveQualifications/.test(read("build/tools/maintenance_daily.mjs")),"daily maintenance must renew stale or newly configured Gemini Live model qualifications");
const affectedTests = JSON.parse(read("build/config/affected_tests.json"));
for (const sourcePath of ["build/config/llm_routing.json", "build/tools/lib/gemini_live_client.mjs"]) {
  const mapped = new Set(affectedTests.mappings.filter(row => row.path === sourcePath).flatMap(row => row.tests || []));
  for (const requiredTest of ["build/tools/test_llm_cost.mjs", "build/tools/test_creative_routing.mjs", "build/tools/test_gemini_live_client.mjs", "build/tools/test_rule_registry.mjs"]) assert(mapped.has(requiredTest), `${sourcePath} must map to ${requiredTest}`);
}
assert(/transmission-denied/.test(read("build/tools/lib/review_provider_pool.mjs"))&&/transmissionAuthority/.test(read("build/tools/lib/review_provider_pool.mjs")),"paid provider dispatch must recheck scoped transmission authority immediately before transport");
assert(/runLlmTask\(ROOT,\s*["']media-review"/.test(mediaReviewSrc)&&/mediaReviewTransmissionAuthority/.test(mediaReviewSrc),"media launcher must use the current Gemini task and scoped transmission authorization");
assert(/standingGeminiTransmissionAuthority/.test(mediaReviewSrc)&&/FREE_GEMINI_MEDIA_FALLBACK/.test(mediaReviewSrc),"Gemini media fallback must require separate in-scope Gemini transmission authorization");
assert(/runLlmTask\(ROOT,\s*["']media-review"/.test(mediaReviewSrc),"media review must keep an explicit routed task name");
assert(/runMediaReviewTask\(\{ userText: (?:prompt|temporalPrompt) \+ retryNote/.test(mediaReviewSrc),"media review candidates must use the bounded free-route handoff helper rather than bypassing provider policy");
assert(retiredProviderIds.every(provider=>llmRouting.deprecatedProviders?.[provider]==="provider-deprecated"), "retired task routes require typed provider-deprecated handling");
assert(/path\.join\(ROOT,\s*["']build["'],\s*["']runtime["'],\s*["']maintenance["'],\s*["']llm_capabilities\.json/.test(capabilityRefreshSrc),"live LLM capability refresh must write runtime evidence, never mutate protected provider policy");
assert(/"build",\s*"runtime",\s*"maintenance",\s*"llm_capabilities\.json/.test(llmClientSrc),"LLM cost resolution must consume fresh runtime capability evidence before static policy");
assert(/deferred:\s*failures/.test(capabilityRefreshSrc)&&/status:\s*failures\.length\s*\?\s*["']DEGRADED["']/.test(capabilityRefreshSrc),"unavailable routed models must be recorded as deferred capability rather than aborting startup maintenance");
assert(/declaredMaxOutputTokens/.test(capabilityRefreshSrc)&&/geminiModelLimits/.test(capabilityRefreshSrc),"capability refresh must retain declared output capacity as refreshable runtime evidence");
assert(/const capabilityFile=path\.join\(root,d\.llmCapabilities\.statusFile\)/.test(maintenanceSource)&&/\.\.\.current/.test(maintenanceSource),"maintenance must preserve the full runtime LLM capability payload when stamping freshness");
// These assertions were verified live to actually fire (not just written and trusted) against:
// A vision task routed to a retired provider fails the provider-policy assertion.
// {mayAccept:true} on "media-triage-metadata" -> narrowing-task assert fails as expected
// {ceilings:{perEpisodeUsd:0}} -> ceiling assert fails as expected
// (see build/tools/llm_client.mjs's own runtime check for the equivalent production-path guard)

// H1 REGRESSION EVIDENCE (2026-07-27, GATE_HARDENING_AUDIT.md H1, approved by user before
// implementation). Static source-content assertions matching this file's own established style
// (e.g. the youtube/storyboard-gate assertions above) -- a full live episode run is too expensive
// to exercise here, so these check that the required behavior is actually wired into the source,
// not merely described in a comment.
const runEpisodeSrc=read("build/tools/run_episode.mjs"),stageJournalSrc=read("build/tools/lib/stage_journal.mjs"),stageRunnerSrc=read("build/tools/stage_runner.mjs");
// 1. first guarded run with no semantic pass extracts the current sheet and yields the exact SEMANTIC_REVIEW classification
assert(/SEMANTIC_EXTRACT/.test(runEpisodeSrc)&&/producer=SEMANTIC_REVIEW/.test(runEpisodeSrc),"run_episode.mjs must extract frames and yield the exact SEMANTIC_REVIEW classification on a first guarded run with no semantic pass");
// 2. current PASS evidence continues without re-extraction
assert(/SEMANTIC_VERIFY/.test(runEpisodeSrc)&&/if\s*\(!semanticOk\)/.test(runEpisodeSrc),"run_episode.mjs must check existing semantic evidence (SEMANTIC_VERIFY) and skip extraction when it already verifies");
// 3. stale/mismatched evidence yields review again (audit_semantic_frames.mjs's own --verify freshness check, invoked by SEMANTIC_VERIFY)
const semanticFramesSrc=read("build/tools/audit_semantic_frames.mjs");
assert(/OLDER than review_sheet\.json/.test(semanticFramesSrc),"audit_semantic_frames.mjs --verify must refuse stale semantic evidence (verdicts older than the frames they judge), which run_episode.mjs's SEMANTIC_VERIFY step relies on to yield review again");
// 4. any FAIL verdict blocks visual QA and concat (yield happens before the VISUALQA runStep call)
assert(runEpisodeSrc.indexOf("SEMANTIC_VERIFY")<runEpisodeSrc.indexOf('"VISUALQA"'),"run_episode.mjs must gate on semantic evidence BEFORE calling VISUALQA/CONCAT, not after");
// 5. rerun reuses unchanged chapter render fingerprints (render_chapter.mjs's own idempotent skip, untouched by this change)
const renderChapterSrc=read("build/tools/render_chapter.mjs");
assert(/chapterFingerprint/.test(renderChapterSrc)&&/already rendered/.test(renderChapterSrc),"render_chapter.mjs must still skip unchanged chapters via its fingerprint check on a semantic-review rerun");
// 6. direct render/concat remains refused (unchanged invocation guards -- render_chapter.mjs via
// verifyGateIntegrity+stage-context's STAGE_RUN_ID/parent-pid binding, final_concat.sh via its own
// explicit HYPERFRAMES_RUN_EPISODE marker check)
assert(/verifyGateIntegrity\("render_chapter\.mjs"\)/.test(renderChapterSrc),"render_chapter.mjs must still refuse direct invocation outside run_episode.mjs's stage context after the H1 change");
assert(/HYPERFRAMES_RUN_EPISODE/.test(read("build/final_concat.sh")),"final_concat.sh must still refuse direct invocation outside run_episode.mjs after the H1 change");
// PARKED status plumbing (the review-yield must not be misfiled as a failure in the stage journal)
assert(/REVIEW_YIELD_EXIT_CODE/.test(stageJournalSrc)&&/park\(/.test(stageJournalSrc),"stage_journal.mjs must export REVIEW_YIELD_EXIT_CODE and a park() tracker verb for the H1 review yield");
assert(/REVIEW_YIELD_EXIT_CODE/.test(stageRunnerSrc)&&/tracker\.park\(/.test(stageRunnerSrc),"stage_runner.mjs must call tracker.park() (not tracker.fail()) when a child exits with REVIEW_YIELD_EXIT_CODE");

// MOTION TREATMENT COVERAGE (2026-08-06). Every treatment a style profile offers its author must
// actually render differently. Before this check, emitStillShowcaseSegment ended in a bare `else`,
// so document-push, crop-reveal, pan-settle, hold, slow-push and map-route ALL fell through to
// detail-push -- six labels, one byte-identical output, while each beat's motionRationale
// explained why its particular treatment had been chosen. The profiles also carried treatments
// that had never existed at all (ken-burns, retired suite-wide; punch-in, a second name for
// detail-push; diagram-build and animated-graphic, which are designed-SCENE kinds, not still
// treatments). A declared-but-unrendered treatment is undetectable in review: the frame looks
// fine, it is just not the frame the storyboard promised.
//
// LANE_ROUTED is the one legitimate exception: a treatment handled by a different renderer rather
// than by emitStillShowcaseSegment. Each entry must name where it goes. An entry here is a routing
// fact, not a waiver -- gen.mjs still hard-exits if a beat asks for one before its lane is wired.
const LANE_ROUTED = new Map([
  ["map-route", "Remotion map lane (TOOLING_DECISIONS.md) — not a still treatment"],
]);
const stillShowcaseSrc = read("build/gen.mjs").split("function emitStillShowcaseSegment")[1] || "";
assert(stillShowcaseSrc, "gen.mjs must still define emitStillShowcaseSegment");
assert(!/\n    \} else \{\n      \/\/ detail-push/.test(stillShowcaseSrc) || /treatment !== "detail-push"/.test(stillShowcaseSrc),
  "emitStillShowcaseSegment must fail closed on an unknown motionTreatment, never fall through to detail-push");
const implementedTreatments = new Set([...stillShowcaseSrc.matchAll(/treatment === "([a-z0-9.\-]+)"/g)].map((m) => m[1]));
implementedTreatments.add("detail-push"); // the explicit final branch, matched by name in the guard above
for (const profileFile of fs.readdirSync(path.join(ROOT, "build/style_profiles"))) {
  if (!profileFile.endsWith(".json")) continue;
  const profile = JSON.parse(read(`build/style_profiles/${profileFile}`));
  for (const treatment of profile.motionGrammar?.treatments || []) {
    assert(implementedTreatments.has(treatment) || LANE_ROUTED.has(treatment),
      `style_profiles/${profileFile} offers motionTreatment "${treatment}" but gen.mjs has no renderer for it — implement it, route it in LANE_ROUTED with a destination, or remove it from the profile`);
  }
}

// Phase 3 F/G: compatibility data is serialized once, then only verified. The two historical
// renderer fallbacks were hidden creative decisions and must never return.
const snapSource = read("build/tools/snap_timestamps.mjs"), authorRenderInputSource = read("build/tools/author_render_input.mjs"), producerSource = read("build/tools/lib/render_input_producer.mjs"), genSource = read("build/gen.mjs");
assert(!/writeFileSync\(dataPath/.test(snapSource), "snap_timestamps.mjs must be a read-only verifier, never a data.mjs writer");
assert(!/snap_report\.json/.test(authorRenderInputSource), "author_render_input.mjs must not write or attest snap_report.json");
assert(!/end:\s*storyboardFinal\.durationSec/.test(producerSource), "render-input producer must not seed every final item end with unconditional storyboard duration");
assert(/finalItemEndSeed/.test(producerSource) && /FIELD OWNERSHIP BLOCKER: final item following-section boundary/.test(producerSource), "final item end must use the canonical following-section owner and fail clearly if absent");
const snapReportWriters = [];
const collectMjs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? collectMjs(file) : (entry.name.endsWith(".mjs") ? [file] : []);
});
for (const file of collectMjs(path.join(ROOT, "build/tools"))) {
  if (path.basename(file).startsWith("test_")) continue;
  const source = fs.readFileSync(file, "utf8");
  if (/(?:writeFileSync|writeFile)\([\s\S]{0,300}?snap_report\.json/.test(source)) snapReportWriters.push(path.relative(ROOT, file).replaceAll("\\", "/"));
}
assert.deepEqual(snapReportWriters, ["build/tools/snap_timestamps.mjs"], "snap_timestamps.mjs must be the sole production snap_report writer");
assert(!/\[1\s*,\s*4\s*,\s*5\s*,\s*7\]\s*\.includes\(it\.n\)/.test(genSource), "generated renderer must not restore the historical needsPlate rank fallback");
assert(!/it\.hold\s*\?\?\s*Math\.max\(2\.5/.test(genSource), "generated renderer must not restore the duration-derived hold fallback");
for (const [file, source] of [
  ["build/tools/verify_transcript_sync.mjs", read("build/tools/verify_transcript_sync.mjs")],
  ["build/tools/audit_semantic_frames.mjs", read("build/tools/audit_semantic_frames.mjs")],
  ["build/tools/audit_semantic_frames_core.mjs", read("build/tools/audit_semantic_frames_core.mjs")],
  ["build/tools/storyboard.mjs", read("build/tools/storyboard.mjs")],
  ["build/tools/author_storyboard_draft.mjs", read("build/tools/author_storyboard_draft.mjs")],
  ["build/tools/lib/render_input_producer.mjs", read("build/tools/lib/render_input_producer.mjs")],
  ["build/tools/lib/scene_bindings.mjs", read("build/tools/lib/scene_bindings.mjs")],
]) {
  if (["build/tools/verify_transcript_sync.mjs", "build/tools/audit_semantic_frames.mjs", "build/tools/lib/scene_bindings.mjs"].includes(file))
    assert(!/itemNumberForBeat|\^item\\\(\\d\+\\\)_|\^safe\\\(\\d\+\\\)_/.test(source), `${file} must not recover item identity/rank from beat-id spelling`);
  assert(/readEpisodeItemStructure/.test(source), `${file} must resolve profile-aware item structure through the canonical resolver`);
}
for (const [file, source] of [
  ["build/tools/verify_transcript_sync.mjs", read("build/tools/verify_transcript_sync.mjs")],
  ["build/tools/audit_semantic_frames.mjs", read("build/tools/audit_semantic_frames.mjs")],
  ["build/tools/lib/scene_bindings.mjs", read("build/tools/lib/scene_bindings.mjs")],
]) {
  assert(!/beat\.id\?\.startsWith|beatId\?\.startsWith|startsWith\(`\$\{.*id/.test(source), `${file} must not infer script ancestry from identifier spelling`);
  assert(/scriptBeatId/.test(source), `${file} must carry explicit scriptBeatId lineage`);
}
assert(/displayRank/.test(genSource), "generated display labels must use first-class displayRank");
const executionMap = JSON.parse(read("production/EXECUTION_MAP.json"));
const blueprint = read("PRODUCTION_EXECUTION_BLUEPRINT.md");
const bridgeStages = executionMap.stages.filter(stage => stage.id === "S22" && stage.name === "storyboard-lock-compile-render-input-bridge");
assert.equal(bridgeStages.length, 1, "canonical execution map must contain exactly one deterministic render-input bridge");
assert.equal(bridgeStages[0].next, "S23", "composition generation must follow the deterministic bridge");
assert.equal(executionMap.stages.find(stage => stage.id === "S23")?.requires?.join(","), "S22", "composition generation must not bypass render-input serialization");
assert.equal(Object.hasOwn(scripts, "render:bridge"), false, "render:bridge must not reappear as a competing production package route");
for (const recoveryControlPlane of ["build/tools/lib/recovery_resolver.mjs", "build/tools/resume_episode.mjs", "build/tools/test_recovery_resume.mjs"]) {
  assert(GATE_FILES_HARDCODED.includes(recoveryControlPlane), `${recoveryControlPlane} controls recovery routing and must remain HARDCODED`);
}
assert(GATE_FILES_HARDCODED.includes("build/tools/test_music_plan.mjs"), "music-plan correctness regression test must remain HARDCODED");
assert.equal(bridgeStages[0].script, "storyboard:bridge", "S22 must use the aggregate package route as its sole executable identity");
assert(/run_render_bridge\.mjs/.test(scripts["storyboard:bridge"] || ""), "storyboard:bridge must remain the sole package-reachable aggregate bridge");
assert.equal(Object.hasOwn(bridgeStages[0], "command"), false, "S22 must not retain a competing shell command");
assert.equal(bridgeStages[0].recoveryValidator, "aggregate-bridge-v1", "S22 historic recovery requires its explicit aggregate validator");
const stage = (id) => executionMap.stages.find((entry) => entry.id === id);
assert.equal(stage("S21")?.script, "storyboard:cycle", "S21 owns the revision/final creative cycle only");
assert.equal(stage("S21")?.name, "storyboard-cycles", "S21 must not own lock/compile execution");
assert(read("build/tools/storyboard.mjs").includes("finalSha256:fullSha(finalFile)"), "S21 storyboard lock must hash the declared final storyboard file path");
assert.equal(stage("S22")?.script, "storyboard:bridge", "S22 names storyboard:bridge as its only route");
assert.equal(stage("S23")?.script, "gen", "S23 owns composition generation");
// OUTER-SUPERVISOR AUTHORING BRIDGES (Phase 3.2). These are deliberately not recovery-safe:
// the controller identifies the boundary, while the outer agent authors creative inputs and runs
// producer/reviewer stages with their own machine-issued identities.
assert.equal(stage("S18")?.unattended?.safe, true, "S18 must remain deterministic unattended-safe");
assert.notEqual(stage("S19")?.unattended?.safe, true, "S19 must never become unattended-safe");
assert.equal(stage("S22")?.unattended?.safe, true, "S22 must remain deterministic unattended-safe");
assert.equal(stage("S25")?.owner, "outer-supervisor", "S25 must be outer-supervisor-owned through its scoped stage capability");
const outerWorkflow = (id) => stage(id)?.outerSupervisor?.workflow || [];
const workflowStep = (id, stepId) => outerWorkflow(id).find((step) => step.id === stepId);
const musicAuthor = workflowStep("S19", "author-music-plan");
assert.equal(stage("S19")?.outerSupervisor?.classification, "agent-owned-outer-supervisor-stage", "S19 must be classified as an outer-supervisor boundary, not a user boundary");
assert.equal(musicAuthor?.owner, "creative-author", "build/music_plan.json must have an Opus creative author");
assert.equal(musicAuthor?.creativeAuthorTask, "creative-music-plan-draft", "S19 must select the policy-routed Opus music decision task");
assert.equal(musicAuthor?.artifact, "build/music_plan.json", "S19 music authoring artifact drifted");
assert.deepEqual(workflowStep("S19", "validate-music-plan"), {id:"validate-music-plan",kind:"deterministic-validator",packageScript:"music:validate",args:["build/music_plan.json"]}, "music:validate must remain the sole deterministic music-plan validator");
const musicSteps = outerWorkflow("S19");
const musicIndex = (stepId) => musicSteps.findIndex((step) => step.id === stepId);
for (const [stepId, packageScript, args] of [
  ["generate-music-candidates", "music", ["--plan", "build/music_plan.json"]],
  ["draft-independent-music-review", "music:review:llm", ["--plan", "build/music_plan.json"]],
  ["verify-independent-music-review", "music:review", ["--plan", "build/music_plan.json"]],
  ["apply-attested-music-selection", "music:apply", ["--plan", "build/music_plan.json"]],
]) assert.deepEqual(workflowStep("S19", stepId), {id:stepId,kind:workflowStep("S19", stepId)?.kind,packageScript,args}, `${stepId} must retain its canonical plan-bound route`);
assert(musicIndex("author-music-plan") < musicIndex("validate-music-plan") && musicIndex("validate-music-plan") < musicIndex("generate-music-candidates") && musicIndex("generate-music-candidates") < musicIndex("draft-independent-music-review") && musicIndex("draft-independent-music-review") < musicIndex("verify-independent-music-review") && musicIndex("verify-independent-music-review") < musicIndex("apply-attested-music-selection"), "S19 author -> validate -> generate -> separate review -> verify -> apply order regressed");
assert.notEqual(workflowStep("S19", "generate-music-candidates")?.kind, workflowStep("S19", "verify-independent-music-review")?.kind, "music producer and reviewer must remain separate stages");
assert(stage("S19")?.evidence?.includes("assets/audio/music/music_manifest.json"),"S19 must complete only after the reviewed timed music manifest exists");
for (const step of [...outerWorkflow("S09"), ...outerWorkflow("S19"), ...outerWorkflow("S20"), ...outerWorkflow("S21"), ...outerWorkflow("S27")]) if (step.packageScript) assert(Object.hasOwn(scripts, step.packageScript), `outer workflow advertises missing package route ${step.packageScript}`);
const musicProducer=read("build/tools/generate_music_ai33.mjs"),musicReview=read("build/tools/verify_music_review.mjs"),musicDraft=read("build/tools/llm_review_audio.mjs"),sfxProducer=read("build/tools/generate_sfx_ai33.mjs"),sfxReview=read("build/tools/verify_sfx_review.mjs"),storyboardCycle=read("build/tools/storyboard_cycle.mjs");
assert(/value\("--plan"\)/.test(musicProducer) && /value\("--plan"\)/.test(musicReview) && /arg\("--plan"\)/.test(musicDraft), "every advertised S19 plan-bound route must accept --plan");
assert(/value\("--plan"\)/.test(sfxProducer) && /value\("--manifest"\)/.test(sfxReview) && /value\("--review"\)/.test(sfxReview), "generated SFX route forms must match their parsers");
assert(/--submit-revision/.test(storyboardCycle) && /--submit-review/.test(storyboardCycle) && /--lock/.test(storyboardCycle), "S21 workflow must use only storyboard-cycle accepted argument forms");
assert.equal(workflowStep("S20", "author-generated-sfx-plan-if-needed")?.artifact, "build/sfx_generation_plan.json", "S20 generated branch must declare its authored plan");
assert(!Object.hasOwn(scripts,"sfx"),"the bare fetch_history_media SFX route has no valid mode and must not be advertised");
assert(!workflowStep("S20","source-sfx-candidates"),"S20 must not call the retired mode-less sourcing route");
assert.equal(workflowStep("S20","generate-sfx-if-needed")?.kind,"producer","the truthful empty cues[] manifest and real generation share one deterministic producer route");
assert.deepEqual(workflowStep("S20","validate-generated-sfx-plan"),{id:"validate-generated-sfx-plan",kind:"deterministic-validator",packageScript:"sfx:validate",args:["build/sfx_generation_plan.json"]},"S20 must validate cost, timing, and source-first evidence before any generation client is created");
assert.deepEqual(stage("S20")?.evidence,["build/sfx_generation_plan.json","assets/audio/sfx/generated_sfx_manifest.json","assets/audio/sfx/generated_sfx_review_attestation.json"],"S20 must bind its plan, generated-or-empty manifest, and independent attestation");
assert(/plan\.cues\.length\?createAi33Client/.test(sfxProducer)&&/fileSha256/.test(sfxProducer)&&/startSec/.test(sfxProducer),"SFX zero-generation must avoid AI33 while generated cues retain exact bytes and timing");
assert(/producerRunId:manifest\.producerRunId,manifestSha256/.test(musicDraft),"SFX review drafts must bind the exact producer manifest");
const concatSource=read("build/final_concat.sh"),audioMixer=read("build/tools/mix_final_audio.mjs"),audioContract=read("build/tools/lib/audio_timeline.mjs"),deliveryIntegrity=read("build/tools/lib/delivery_integrity.mjs");
assert(/mix_final_audio\.mjs/.test(concatSource)&&!/assets\/bgm|bgmSelection|BGM_FROM_SB/.test(concatSource),"final concat must consume the reviewed audio timeline and expose no legacy single-BGM fallback");
assert(/validateMusicTimeline/.test(audioMixer)&&/validateSfxOverlays/.test(audioMixer)&&/audio_mix_/.test(audioMixer),"final audio mixer must validate and attest both reviewed manifests");
assert(/fileSha256/.test(musicProducer)&&/intentional-silence/.test(musicProducer),"music apply must hash-bind every audible cue while preserving explicit silence");
assert(/sidechaincompress/.test(audioContract)&&/adelay/.test(audioContract)&&/durationToleranceSec/.test(audioContract),"audio contract must execute timed cues, narration ducking, and bounded duration verification");
assert(/audio mix attestation/.test(deliveryIntegrity)&&/SFX manifest/.test(deliveryIntegrity),"S28-S30 must revalidate the final audio manifests and mix attestation");
const storyboardScaffold=workflowStep("S21","prepare-storyboard-scaffold"),storyboardAuthor=workflowStep("S21", "author-storyboard-revision");
assert.equal(storyboardScaffold?.packageScript,"storyboard:scaffold","S21 must build its deterministic timeline/media scaffold before spending a reasoning call");
assert.deepEqual(storyboardScaffold?.artifacts,["build/storyboard/outer_supervisor_scaffold.json","build/storyboard/outer_supervisor_editorial_scaffold.json"],"storyboard scaffold outputs must be explicit");
assert.equal(storyboardAuthor?.owner, "creative-author", "S21 revision intent must have an explicit Opus creative owner");
assert.equal(storyboardAuthor?.creativeAuthorTask, "creative-storyboard-intent-draft", "S21 actual storyboard authorship must use the Opus creative route");
assert.deepEqual(storyboardAuthor?.artifacts, ["build/storyboard/outer_supervisor_creative_intent.json", "build/storyboard/outer_supervisor_revision.json"], "S21 must retain both intent and exact bound revision artifacts");
assert(storyboardAuthor?.inputs?.includes("build/storyboard/outer_supervisor_scaffold.json")&&storyboardAuthor?.inputs?.includes("build/storyboard/outer_supervisor_review.json")&&storyboardAuthor?.inputs?.includes("production/FORMAT_DNA.json"),"storyboard author must receive scaffold, prior review, and channel contract evidence");
assert.match(storyboardAuthor?.instruction||"",/Preserve every census media\/file\/type\/timing binding/,"storyboard author must have an explicit bounded census-exact contract");
assert.equal(workflowStep("S21", "draft-independent-storyboard-review")?.packageScript, "storyboard:review:llm", "S21 reviewer stays a separate fresh Opus session");
assert.equal(stage("S21")?.creativeAuthor?.independentReviewer, "fresh claude-local storyboard-review-draft run; storyboard_cycle enforces authorRunId != reviewerRunId");
assert.equal(workflowStep("S21", "submit-independent-storyboard-review")?.kind, "deterministic-review-verifier", "S21 independent review submission must remain explicit");
const storyboardPolicy=JSON.parse(read("build/config/storyboard_intelligence.json"));
assert.equal(stage("S21")?.minimumRevisions,1,"S21 must permit immediate convergence after one clean independent review");
assert.equal(stage("S21")?.maximumRevisions,3,"S21 must bound failed-review repair churn");
assert.equal(storyboardPolicy.workflow.minimumDistinctRevisions,1,"storyboard policy must require at least one immutable revision");
assert.equal(storyboardPolicy.workflow.minimumIndependentReviews,1,"storyboard policy must require at least one independent review");
assert.equal(storyboardPolicy.workflow.maximumDistinctRevisions,3,"storyboard policy must cap revision attempts");
assert.match(storyboardCycle,/previous review is already clean; lock the cycle instead of fabricating another revision/,"clean review must converge instead of forcing churn");
assert.match(storyboardCycle,/later revision is forced churn/,"cycle lock must reject a revision appended after a clean review");
const generator=read("build/gen.mjs"),renderSignatureAudit=read("build/tools/audit_render_signature.mjs"),channelInitializer=read("build/tools/channel_init.mjs");
assert(!/accentGlitch|accentWhipPan|ACCENT_ITEM_PICKS|accent-glitch/.test(generator),"renderer must not schedule policy-forbidden automatic glitch/whip accents");
assert(!/accentRadialBlur|accentLightLeak|ACCENT_ITEM_PICKS/.test(generator),"renderer must not schedule any automatic accent family");
assert(!/id="stinger"|\.stinger|#stinger|accent-radialblur|accent-lightleak/.test(generator),"renderer must not retain automatic chapter transition washes or accent layers");
assert(!/clipPath:'inset\(0 (?:0 0 0|0 100% 0 0)'/.test(generator),"renderer must not schedule an automatic clip-path transition");
assert.match(generator,/emitCatalogTransitionOverlays[\s\S]{0,120}storyboard\/policy validation/,"only validated storyboard catalog transitions may enter the renderer");
assert.match(renderSignatureAudit,/renderer-owned accents\/transitions 0 permitted/,"render audit must enforce zero automatic accents and transitions");
assert.match(renderSignatureAudit,/validateAuthoredCatalogTransition[\s\S]{0,100}source: "storyboard"/,"render audit must validate authored transitions against the channel policy");
assert.match(channelInitializer,/renderer never schedules random or automatic transition accents/,"channel bootstrap must state that transitions are storyboard-authored only");
assert.match(channelInitializer,/catalog policy permits it[\s\S]{0,100}editorial reason/,"channel bootstrap must require a policy-approved authored transition reason");
const layoutAuditSource=read("build/tools/audit_layout.mjs");
assert(layoutAuditSource.includes("Chapter-edge clearance:")&&layoutAuditSource.includes("schedules no automatic wash,")&&layoutAuditSource.includes("transition, or boundary hit"),"layout audit must enforce quiet hard-cut margins without requiring automatic stingers");
// Stage audit tools consume PowerShell-authored JSON artifacts. Keep those paths on the single
// shared BOM-tolerant reader so UTF-8 BOMs cannot turn valid current evidence into parser errors.
for(const relative of ["build/tools/audit_layout.mjs","build/tools/audit_prose.mjs","build/tools/audit_text.mjs","build/tools/audit_readability.mjs","build/tools/audit_render_signature.mjs","build/tools/audit_sequence.mjs","build/tools/audit_visual.mjs","build/tools/audit_crossref.mjs","build/tools/verify_transcript_sync.mjs","build/tools/verify_final_media.mjs","build/tools/youtube_meta.mjs"]){
  const source=read(relative);
  assert.match(source,/from [\"']\.\/lib\/files\.mjs[\"']/ ,`${relative} must import the shared BOM-tolerant JSON reader`);
  assert.doesNotMatch(source,/JSON\.parse\(\s*fs\.readFileSync\(/,`${relative} must not parse file JSON outside the shared BOM-tolerant reader`);
}
assert.match(read("build/tools/lib/delivery_integrity.mjs"),/readJson\s*=\s*\(root, relative\)\s*=>\s*readSharedJson\(fullPath\(root,relative\)\)/,"S28-S30 delivery evidence must use the shared BOM-tolerant JSON reader");
const cycleFinalization = workflowStep("S21", "cycle-finalization-lock");
assert.deepEqual(cycleFinalization, {id:"cycle-finalization-lock",kind:"cycle-finalization-lock",packageScript:"storyboard:cycle",args:["--lock"],artifacts:["build/storyboard/final.json"],artifact:"build/storyboard_cycle_lock.json"}, "S21 cycle-finalization must publish the reviewed final storyboard and bind its cycle lock");
const canonicalS22Outputs = ["build/storyboard_lock.json", "build/storyboard_compiled.json", "build/media_geometry.json", "build/render_input.json", "build/data.mjs", "build/snap_report.json"];
assert(!outerWorkflow("S21").some(step => step.packageScript === "storyboard:bridge" || canonicalS22Outputs.includes(step.artifact)), "S21 workflow must not advertise storyboard:bridge or canonical S22 outputs");
assert.deepEqual(stage("S22")?.evidence, ["build/storyboard/final.json", ...canonicalS22Outputs], "S22 alone must aggregate the canonical storyboard lock/compile/render bridge outputs");
assert.match(blueprint, /S21 promotes the latest clean independently reviewed revision to `build\/storyboard\/final\.json` and writes `build\/storyboard_cycle_lock\.json`; canonical storyboard lock, compile, geometry, render-input, serialization, and timestamp verification remain S22-only/, "blueprint must distinguish S21 reviewed-cycle promotion from the S22 canonical bridge");
assert.match(storyboardCycle, /LOCK=path\.join\(ROOT,"build","storyboard_cycle_lock\.json"\)/, "storyboard_cycle --lock must target only its cycle lock");
assert.match(storyboardCycle, /FINAL=path\.join\(SB,"final\.json"\)/, "storyboard_cycle must identify S21's final storyboard artifact");
assert.match(storyboardCycle, /writeJson\(FINAL,last\.storyboard\)/, "storyboard_cycle must promote the latest independently reviewed revision to final.json");
for (const forbidden of canonicalS22Outputs) assert(!storyboardCycle.includes(forbidden), `storyboard_cycle must not own canonical S22 output ${forbidden}`);
assert(/OUTER_SUPERVISOR_BOUNDARY/.test(read("build/tools/lib/recovery_resolver.mjs")), "recovery must classify S19 as an outer-supervisor boundary");
// Blueprint/control-plane parity. Parse the canonical stage-contract table and verify its
// identities, prerequisites, and routes against the execution map.
const stateMachine = blueprint.match(/## S01-S30 stage contract\r?\n([\s\S]*?)(?=\r?\n## )/);
assert(stateMachine, "blueprint S01-S30 stage contract table missing");
const blueprintRows = stateMachine[1].split(/\r?\n/).filter((line) => /^\| S\d{2} /.test(line));
const blueprintById = new Map();
for (const row of blueprintRows) {
  const cells = row.split("|").slice(1, -1).map((cell) => cell.trim());
  const id = cells[0].match(/^(S\d{2})\s/)?.[1];
  assert(id, `blueprint stage row has no stage ID: ${row}`);
  assert(!blueprintById.has(id), `blueprint stage contract duplicates ${id}`);
  blueprintById.set(id, {row, cells});
}
assert.throws(() => {
  const seen = new Set();
  for (const row of blueprintRows.map((value) => value.replace(/^\| S25 /, "| S24 "))) {
    const id = row.split("|")[1].trim().match(/^(S\d{2})/)?.[1];
    assert(!seen.has(id), `blueprint stage contract duplicates ${id}`);
    seen.add(id);
  }
}, /duplicates S24/, "duplicate-ID guard must reject a repeated stage row");
const parityIds = Array.from({length: 17}, (_, offset) => `S${String(offset + 14).padStart(2, "0")}`);
assert.deepEqual([...blueprintById.keys()].filter((id) => /^S(?:1[4-9]|2\d|30)$/.test(id)), parityIds,
  "blueprint S14-S30 must appear once each in execution order with no gaps or duplicates");
const blueprintSemantics = new Map([
  ["S14", {name: "review-artifacts", terms: ["S14 review artifacts", "history:strips"]}],
  ["S15", {name: "media-review", terms: ["S15 media review", "history:review"]}],
  ["S16", {name: "apply-selections", terms: ["S16 apply selections", "history:apply"]}],
  ["S17", {name: "generated-residuals", terms: ["S17 generated residuals", "media:generated-review"]}],
  ["S18", {name: "media-census", terms: ["S18 media census", "media:census"]}],
  ["S19", {name: "music", terms: ["S19 music", "music:apply"]}],
  ["S20", {name: "sfx", terms: ["S20 SFX", "sfx:review"]}],
  ["S21", {name: "storyboard-cycles", terms: ["S21 storyboard cycles", "storyboard:cycle"], excludes: ["storyboard:lock", "storyboard:compile"]}],
  ["S22", {name: "storyboard-lock-compile-render-input-bridge", terms: ["S22 lock, compile, geometry, and bridge", "storyboard:bridge"], excludes: ["render:bridge"]}],
  ["S23", {name: "composition-generation", terms: ["S23 composition generation", "gen;"]}],
  ["S24", {name: "slice-and-audit", terms: ["S24 slice and audit", "audit;"]}],
  ["S25", {name: "autonomous-guarded-assembly", terms: ["S25 guarded assembly", "run:episode"]}],
  ["S26", {name: "run-summary-routing", terms: ["S26 run-summary routing", "run-summary:route"]}],
  ["S27", {name: "semantic-and-visual-qa", terms: ["S27 semantic and visual QA", "audit:semantic"]}],
  ["S28", {name: "delivery-verification", terms: ["S28 delivery verification", "delivery:verify"]}],
  ["S29", {name: "delivery-finalization", terms: ["S29 delivery finalization", "delivery:finalize"]}],
  ["S30", {name: "project-close", terms: ["S30 project close", "project:close"]}],
]);
for (const id of parityIds) {
  const stage = executionMap.stages.find((entry) => entry.id === id);
  const expected = blueprintSemantics.get(id), blueprintStage = blueprintById.get(id);
  assert(stage && expected, `missing parity authority for ${id}`);
  assert.equal(stage.name, expected.name, `EXECUTION_MAP ${id} identity drifted from its blueprint parity contract`);
  for (const term of expected.terms) assert(blueprintStage.row.includes(term), `blueprint ${id} must semantically match EXECUTION_MAP: missing ${term}`);
  for (const term of expected.excludes || []) assert(!blueprintStage.row.includes(term), `blueprint ${id} claims ownership reserved for a different stage: ${term}`);
  if (stage.script) assert(blueprintStage.row.includes(stage.script), `blueprint ${id} omits canonical EXECUTION_MAP package route ${stage.script}`);
  for (const requirement of (stage.requires || [])) {
    const predecessor = requirement.match(/^S\d{2}/)?.[0];
    if (predecessor) assert(blueprintStage.cells[1].includes(predecessor), `blueprint ${id} prerequisites contradict EXECUTION_MAP: missing ${requirement}`);
  }
}

// Phase 3.3 downstream zero-touch contract: no active delivery stage may smuggle a
// per-project user boundary back into the graph or bypass the canonical assembly guard.
const downstream=(executionMap.stages||[]).filter(stage=>/^S(?:2[5-9]|30)$/.test(stage.id));
assert.equal(downstream.length,6,"S25-S30 must all exist");
for(const stage of downstream){assert.notEqual(stage.owner,"user",`${stage.id} must not be user-owned`);assert(!JSON.stringify(stage).match(/user-confirmation|user rerun|ask the user|have user/i),`${stage.id} contains a forbidden human production boundary`);}
const s25=executionMap.stages.find(stage=>stage.id==="S25"),s26=executionMap.stages.find(stage=>stage.id==="S26"),s27=executionMap.stages.find(stage=>stage.id==="S27"),s28=executionMap.stages.find(stage=>stage.id==="S28"),s29=executionMap.stages.find(stage=>stage.id==="S29"),s30=executionMap.stages.find(stage=>stage.id==="S30");
assert.equal(s25.script,"run:episode");assert.equal(s25.owner,"outer-supervisor");assert.equal(s25.next,"S26");assert.deepEqual(s25.outerSupervisor.workflow[0].args,["EP###"]);assert(/requireStageContext\("run_episode\.mjs"\)/.test(runEpisodeSrc),"direct run_episode invocation must require the outer-supervisor stage capability");
assert(/requireHandoffOrDeclare/.test(renderChapterSrc)&&/HYPERFRAMES_RUN_EPISODE/.test(read("build/final_concat.sh")),"bare render and concat protections must remain");
assert.equal(s26.script,"run-summary:route");assert.equal(s26.next,"dynamic-by-classification");assert.deepEqual(s26.transitions,{"semantic-review-required":"S27","failed-producer":"repair-producing-artifact-then-S25","fresh-final-pass":"S28"});assert.equal(s27.owner,"independent-outer-supervisor-reviewer");assert.equal(s27.next,"S28");
const semanticReviewStep=workflowStep("S27","independent-semantic-review");assert.equal(semanticReviewStep.packageScript,"audit:semantic:llm","S27 must use the real multimodal frame reviewer, never a generic text-only author");assert.deepEqual(semanticReviewStep.args,["EP###"]);assert(semanticReviewStep.inputs.includes("build/semantic_qa/EP###/review_sheet.json")&&semanticReviewStep.inputs.includes("build/storyboard/final.json"),"S27 multimodal review must declare its frame sheet and locked intent inputs");assert.deepEqual(workflowStep("S27","return-through-guarded-assembly").args,["EP###"]);
const s27Steps=s27.outerSupervisor.workflow.map(step=>step.id);assert(s27Steps.indexOf("return-through-guarded-assembly")<s27Steps.indexOf("refresh-final-assembly-route")&&s27Steps.indexOf("refresh-final-assembly-route")<s27Steps.indexOf("extract-final-watchthrough-samples")&&s27Steps.indexOf("verify-final-watchthrough-review")<s27Steps.indexOf("author-final-creative-qa-verdict"),"S27 must review the final assembled file only after guarded concat and route refresh");assert.equal(workflowStep("S27","extract-final-watchthrough-samples")?.packageScript,"audit:semantic:final-extract");assert.equal(workflowStep("S27","independent-final-watchthrough-review")?.packageScript,"audit:semantic:final-watchthrough:llm");assert.equal(workflowStep("S27","verify-final-watchthrough-review")?.packageScript,"audit:semantic:final-verify");assert.equal(workflowStep("S27", "author-final-creative-qa-verdict")?.creativeAuthorTask, "creative-final-qa-verdict", "S27 must add an Opus final creative accept/reject decision after the assembled-file review");assert.equal(workflowStep("S27", "verify-final-creative-qa-verdict")?.packageScript, "creative-qa:verify", "S27 creative acceptance must be hash-verified deterministically");assert(s27.evidence.includes("build/creative_qa_pass.json")&&s27.evidence.includes("build/final_watchthrough_pass.json"), "S27 evidence must include current creative acceptance and final-file review");
assert.equal(s28.script,"delivery:verify");assert(s28.evidence.includes("build/final_media_pass.json")&&s28.evidence.includes("build/semantic_qa_pass.json")&&s28.evidence.includes("build/youtube_meta_pass.json")&&s28.evidence.includes(`videos/EP###/EP###_UPLOAD_1440P.mp4`),"S28 lacks required current delivery evidence");assert.deepEqual(s28.outerSupervisor.workflow.map(step=>step.packageScript),["audit:final-media","delivery:verify"],"S28 must perform final-file QA/master encoding before binding delivery identities");
assert.equal(s29.script,"delivery:finalize");assert(!read("build/tools/delivery_finalize.mjs").includes("FINAL RENDER PASSES"),"S29 must not fake user acceptance");assert.equal(s30.script,"project:close");assert.equal(s30.nonDestructive,false);assert.deepEqual(s30.cleanupScope,["episode candidate, preview, strip, selected/generated media, audio stems, slices, and intermediate renders","videos/EP###/EP###_UPLOAD_1440P.mp4","videos/EP###/_final_watchthrough/*.png"],"S30 must preserve existing transient-media purge and add upload-master and sampled-review-frame cleanup");assert(!read("build/tools/project_close.mjs").includes("reset_episode"),"S30 must not call reset_episode");
assert(/PIPELINE_RESET_TOKEN/.test(read("build/tools/reset_episode.mjs"))&&/PRODUCTION_AGENT/.test(read("build/tools/final_acceptance.mjs")),"destructive reset authorization must remain separately protected");
assert(!blueprint.match(/\| S(?:2[5-9]|30) \|[^\n]*(?:Give user|have user rerun|user says the render passes)/i),"active blueprint retains a downstream human bridge");
assert(GATE_FILES_HARDCODED.includes("build/tools/lib/delivery_integrity.mjs"),"delivery integrity helper must be HARDCODED");
{
  // Engine code runs inside channel projects, which never receive plan/: an engine import from plan/ ran a stale channel
  // copy and failed release adoption (2026-09-27). Shared engine modules live under build/tools and engine.
  const roots=["build/tools","engine"].map(relative=>path.join(ROOT,relative)).filter(fs.existsSync);
  const offenders=roots.flatMap(directory=>fs.readdirSync(directory,{recursive:true})
    .filter(name=>/\.mjs$/.test(String(name))&&!String(name).includes("node_modules"))
    .filter(name=>/from\s+["'][^"']*\/plan\/tools\//.test(fs.readFileSync(path.join(directory,String(name)),"utf8")))
    .map(name=>path.relative(ROOT,path.join(directory,String(name))).replaceAll("\\","/")));
  assert.deepEqual(offenders,[],"engine code must not import from plan/tools");
}
// W600: Claude calls use the lean direct executable with the desktop bridge as a typed fallback.
{
  const client=fs.readFileSync(path.join(ROOT,"build","tools","lib","claude_local_client.mjs"),"utf8");
  assert.match(client,/completeViaBridge/,"Claude client uses the desktop session bridge");
  assert.match(client,/CLAUDE_LEAN_ARGS/,"Claude direct calls retain the lean process flags");
  assert.match(client,/--input-format.*stream-json/,"Claude image calls use inline stream JSON");
  assert.match(client,/authenticatedAccount/,"Claude direct calls require current claude.ai login");
}
// W115 stale-reference guard: scan active source and documentation, while preserving
// immutable authority packets, work-order history, archived prototype material and runtime evidence.
{
  const oldRouter=["codex","-router"].join("");
  const oldModel=["gpt-5.6","-luna"].join("");
  const oldPort=["42","02"].join("");
  const oldEffort=["Luna","-xhigh"].join("");
  const oldChannel=["Grocery"," Verdict"].join("");
  const oldChannelId=["grocery","-verdict"].join("");
  const oldStrategy=["grocery-label-","investigation"].join("");
  const oldFixtureChannelId=["prototype","-archive"].join("");
  const oldEpisode=["EP","002"].join("");
  const oldJobFolder=["phase35","-canary"].join("");
  const retiredText=[oldRouter,oldModel,oldPort,oldEffort,oldChannel,oldChannelId,oldStrategy,oldFixtureChannelId,oldEpisode,oldJobFolder,...retiredRouteTerms];
  const pinnedProviderName=["Deep","Seek"].join("");
  const pinnedCoreHistoricalLine=`// ANTI-RUBBER-STAMP CONTROL #1 (2026-07-26): a machine reviewer (${pinnedProviderName}/Gemini via llm_client.mjs)`;
  const currentProviderPolicyFiles=new Set([
    "build/config/llm_routing.json","build/config/worker_orchestration.json","build/config/provider_registry.json",
    "build/config/provider_capabilities.json","build/config/provider_rate_limits.json","build/config/free_first_routing.json",
  ]);
  // OmniRoute is a frozen third-party documentation snapshot; its vendor list is not an engine route.
  // .agents/ holds vendored third-party skills (e.g. media-use); their provider names are not engine routes.
  const externalDocumentationSnapshots=new Set(["build/config/provider_specs/omniroute.json"]);
  const ignoredRoots=[".git/",".agents/",".codex/",".worktrees/","node_modules/","archive/","engine-tests-archive/","plan/orders/","build/audit/","build/analytics/","build/runtime/","build/releases/","production/jobs/","production/completed/","production/reservations/",".tmp/"];
  const textExtensions=new Set([".md",".mjs",".js",".cjs",".json",".yml",".yaml",".sh",".ps1",".txt",".toml"]);
  const staleReferences=[];
  let canonicalRetirementNoticeCount=0;
  let pinnedCoreHistoricalLineCount=0;
  const trackedFiles=new Set(spawnSync("git",["ls-files","-z"],{cwd:ROOT,encoding:"utf8",shell:false,maxBuffer:64*1024*1024}).stdout.split(" ").filter(Boolean));
  assert(trackedFiles.size>0,"retired-identifier guard needs the git file list");
  const scanDirectory=directory=>{
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
      const file=path.join(directory,entry.name),relative=path.relative(ROOT,file).replaceAll("\\","/");
      if(ignoredRoots.some(prefix=>relative===prefix.slice(0,-1)||relative.startsWith(prefix)))continue;
      if(entry.isDirectory()){scanDirectory(file);continue;}
      // Only what is released counts: untracked runtime/prototype leftovers are the stale-state sweeper's job.
      if(!trackedFiles.has(relative))continue;
      // In a channel project (release adoption runs this suite there) only engine-owned paths are the engine's
      // responsibility; director-only plan/ history and channel-owned files are not released engine content.
      if(!isEngineOwnedPath(relative,ROOT))continue;
      if(externalDocumentationSnapshots.has(relative))continue;
      // Byte-exact historical work-order records used as test inputs (moved out of plan/ by W140).
      if(relative.startsWith("build/fixtures/orders/"))continue;
      if(!entry.isFile()||relative==="build/gate_manifest.json"||!textExtensions.has(path.extname(entry.name).toLowerCase())||/^CHANGELOG(?:[._-]|$)/i.test(entry.name)||relative==="LESSONS.md")continue;
      const lines=fs.readFileSync(file,"utf8").split(/\r?\n/);
      for(let index=0;index<lines.length;index++){
        const line=lines[index];
        if(relative==="AGENTS.md"&&line.startsWith("Routing (current, user decisions 2026-09-24..27):")){
          const exactCounts=[oldRouter,oldModel,oldPort].map(token=>line.split(token).length-1);
          if(exactCounts.every(count=>count===1)&&line.includes("RETIRED:")){canonicalRetirementNoticeCount++;}
        }
        // This exact comment is part of the hash-bound protected legacy core. W115 forbids
        // re-pinning that wrapper, so allow only its byte-exact historical line until separate
        // protected gate-repin authority exists.
        if(relative==="build/tools/audit_semantic_frames_core.mjs"&&line===pinnedCoreHistoricalLine){pinnedCoreHistoricalLineCount++;continue;}
        for(const token of retiredText){
          if(!line.toLowerCase().includes(token.toLowerCase()))continue;
          if(relative==="AGENTS.md"&&[oldRouter,oldModel,oldPort].includes(token)&&line.startsWith("Routing (current, user decisions 2026-09-24..27):"))continue;
          if(retiredRouteTerms.includes(token)&&currentProviderPolicyFiles.has(relative))continue;
          staleReferences.push(`${relative}:${index+1} contains ${token}`);
        }
      }
    }
  };
  scanDirectory(ROOT);
  assert.equal(canonicalRetirementNoticeCount,1,"AGENTS.md must contain exactly one canonical notice for the retired routes");
  assert.equal(pinnedCoreHistoricalLineCount,1,"the hash-bound semantic core may retain only its exact pinned historical reviewer comment");
  assert.deepEqual(staleReferences,[],`retired route, channel, episode or job-folder reference reappeared outside the explicit history allow-list:\n${staleReferences.join("\n")}`);

  const workerPolicy=JSON.parse(read("build/config/worker_orchestration.json"));
  const retiredProviderPrefixes=retiredModelPrefixes;
  assert.deepEqual(workerPolicy.routing?.deprecatedModelPrefixes,retiredProviderPrefixes,"deprecated model families must stay explicitly blocked");
  for(const field of ["defaultBulkFamilies","strongerFamilies","legacyCheapModelPatterns"])assert(!(workerPolicy.routing?.[field]||[]).some(value=>retiredProviderPrefixes.some(prefix=>String(value).toLowerCase().includes(prefix))),`${field} must not route a deprecated model family`);
  assert(!(workerPolicy.director?.fallbackFamilies||[]).some(value=>retiredProviderPrefixes.some(prefix=>String(value).toLowerCase().includes(prefix))),"director fallback families must not include deprecated providers");
  const providerRegistry=JSON.parse(read("build/config/provider_registry.json"));
  for(const id of [["deep","seek"].join(""),["ali","baba"].join("")]){
    const provider=(providerRegistry.providers||[]).find(row=>row.id===id);
    assert(provider&&provider.enabled===false&&provider.tier==="deprecated"&&provider.host==="disabled"&&provider.keys?.length===0&&provider.capabilities?.length===0,`${id} must remain a minimal, explicitly disabled provider tombstone`);
  }
  const providerContracts=JSON.parse(read("build/config/provider_contracts.json")),providerDocsAudit=JSON.parse(read("build/config/provider_docs_audit.json"));
  for(const id of retiredProviderIds){
    assert(!Object.hasOwn(providerContracts.providers||{},id),`${id} must not retain an active provider contract`);
    assert(!Object.hasOwn(providerDocsAudit.providers||{},id),`${id} must not retain a current provider-doc audit`);
    assert(!fs.existsSync(path.join(ROOT,"build/config/provider_specs",`${id}.json`)),`${id} must not retain a current provider specification snapshot`);
  }
  const providerCapabilities=JSON.parse(read("build/config/provider_capabilities.json")),providerRateLimits=JSON.parse(read("build/config/provider_rate_limits.json")),freeFirst=JSON.parse(read("build/config/free_first_routing.json"));
  for(const id of retiredProviderIds){
    assert(providerCapabilities.deprecatedProviders?.[id]==="provider-deprecated",`${id} requires a typed capability tombstone`);
    assert(providerRateLimits.deprecatedProviders?.[id]?.enabled===false,`${id} rate limit policy must remain disabled`);
    assert(freeFirst.deprecatedProviders?.[id]==="provider-deprecated",`${id} free-first policy must remain fail closed`);
    assert((freeFirst.requiredBaseline?.mustNotRequire||[]).includes(id),`${id} must not become a free-first dependency`);
  }
  assert(retiredProviderIds.every(id=>!Object.hasOwn(freeFirst.deprecatedOptionalProviders||{},id)),"retired providers must not remain optional baseline dependencies");
  for(const script of [["deep","seek","_sweep.mjs"].join(""),["opencode","_sweep.mjs"].join(""),["triage","_findings.mjs"].join("")])assert(!fs.existsSync(path.join(ROOT,"build/tools",script)),`prototype sweep entrypoint remains active: ${script}`);
  const currentBlueprint=read("PRODUCTION_EXECUTION_BLUEPRINT.md");
  assert.match(currentBlueprint,/P00[\s\S]*P13[\s\S]*S01[\s\S]*S30/,"current blueprint must use the fourteen-stage P00-P13 map and retain S01-S30 only as historical adapters");
  const llmRouting=JSON.parse(read("build/config/llm_routing.json"));
  assert(retiredProviderIds.every(id=>llmRouting.deprecatedProviders?.[id]==="provider-deprecated"),"retired providers require typed routing tombstones");
  assert(Object.values(llmRouting.tasks||{}).every(spec=>!retiredProviderIds.includes(String(spec?.provider||"").toLowerCase())),"deprecated providers must not remain in active LLM task routes");
  const llmClientSource=read("build/tools/lib/llm_client.mjs"), mediaReviewSource=read("build/tools/llm_review_media.mjs");
  for(const symbol of [["call","Deep","seek"].join(""),["call","Ali","baba"].join(""),["ali","baba","MediaContent"].join(""),["parse","Ali","baba","Stream"].join("")])assert(!llmClientSource.includes(symbol),`retired adapter implementation remains: ${symbol}`);
  const retiredMediaProviderTerm=[["q","wen"].join("")];
  for(const symbol of [["media-review-",retiredMediaProviderTerm[0]].join(""),["Q","WEN","_MEDIA_ENABLED"].join(""),[retiredMediaProviderTerm[0],"Backoff"].join(""),["standing","Q","wen","TransmissionAuthority"].join("")])assert(!mediaReviewSource.toLowerCase().includes(symbol.toLowerCase()),`retired media dispatch path remains: ${symbol}`);
}
{
  const searchPolicy=JSON.parse(read("build/config/catalog_search_policy.json"));
  const intentSearch=read("build/tools/lib/catalog_intent_search.mjs"),hyperframesCatalog=read("build/tools/lib/hyperframes_catalog.mjs");
  const p07Base=read("build/tools/p07_base_allocation.mjs"),p07Allocate=read("build/tools/p07_allocate.mjs");
  const genericEmission=read("build/tools/lib/generic_catalog_emission.mjs"),p11Render=read("build/tools/p11_render_chapters.mjs"),p12Supplier=read("build/tools/lib/p12_delivery_supplier.mjs");
  assert.equal(searchPolicy.onDevice,true);assert.equal(searchPolicy.sendSearchMissReports,false);assert.equal(searchPolicy.maxResultsPerQuery,24);
  assert(/--query[\s\S]{0,80}--type[\s\S]{0,80}--json/.test(intentSearch)&&/--on-device/.test(intentSearch),"catalog selection must use the official structured CLI search");
  assert(!/feedback\s+--search-miss[^\n]*spawn|spawn[^\n]*feedback\s+--search-miss/i.test(intentSearch),"catalog search gap suggestions are evidence, never executed");
  assert(/searchCatalogFn/.test(hyperframesCatalog)&&/rankSource/.test(hyperframesCatalog),"word overlap is labelled as a fallback behind official catalog rank");
  assert(/catalogTierLine/.test(p07Base)&&/officialSkills\.text/.test(p07Base)&&/officialSkillSectionsHash/.test(p07Allocate),"P07 prompt tier and official skill sections participate in prompt reuse identity");
  assert(/data-variable-values/.test(genericEmission)&&/sourceSubstitutions/.test(genericEmission),"catalog mounts carry variable JSON and hash evidence for source substitutions");
  assert(/snapshotCatalogChapterReview/.test(p11Render)&&/snapshot[\s\S]{0,80}--review/.test(p11Render),"P11 records snapshot review evidence for catalog chapters");
  assert(/reviewerEvidence:\{scope:"P12_CHAPTERS",catalogReviewSnapshots:catalogReviewEvidence\}/.test(p12Supplier),"P12 package input carries the recorded chapter contact-sheet evidence");
  for(const relative of ["build/tools/lib/catalog_intent_search.mjs","build/tools/lib/official_skill_sections.mjs","build/tools/lib/hyperframes_catalog.mjs","build/tools/p07_base_allocation.mjs","build/tools/p07_allocate.mjs","build/tools/lib/generic_catalog_emission.mjs","build/tools/p11_render_chapters.mjs","build/tools/lib/p12_delivery_supplier.mjs"])
    assert(/^\/\/ UPSTREAM-DOCS:/m.test(read(relative)),`${relative} must cite its upstream HyperFrames contract`);
}
console.log(`TQP ARCHITECTURE REGRESSION PASS: ${GATE_FILES.length} gate files, ${contracts.contracts} provider contracts, ${contracts.adapters} adapters, mode-first, shell-safe execution, handoff guards, pending providers, retired local transcription, and the ${routing.models.productionCeiling} production model ceiling verified.`);
}
