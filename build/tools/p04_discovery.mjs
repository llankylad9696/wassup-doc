import crypto from "node:crypto";
import {sameCandidateAsset} from "./lib/candidate_asset_identity.mjs";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {QUERY_LEDGER_V2_SCHEMA, CANDIDATE_LEDGER_V2_SCHEMA, runDiscoveryFrontier as runFrontier} from "./lib/provider_frontier.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {illustrativeResidualEligibility} from "./lib/terminal_review_recovery.mjs";
import {validateCandidateV2,reprojectCandidateRights} from "./lib/candidate_normalizer.mjs";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS10OwnedInventory,adaptS12ProviderFrontier} from "./lib/p_media_adapters.mjs";
import {resolvePDataValues} from "./lib/p_data_values.mjs";
import {audioKindForCandidate,loadAudioSourceClassRegistry} from "./lib/audio_source_classes.mjs";
import {classifyDeferredDiscovery} from "./lib/p_provider_requests.mjs";
import {assessCandidateRelevance} from "./lib/provider_clients.mjs";
import {readChannelMediaMemory,priorMediaUse,sourceTrust} from "./lib/channel_media_memory.mjs";
import {addSpatialCatalogCandidates} from "./lib/p_spatial_routing.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {loadP04DemandConfig,readP04DemandMemory,demandSnapshot,assertDemandHandoffEdges,orderDemandQueries,demandHandoff,p04DemandArtifact,projectP04VisualMix,mixPriority,orderMixDrivenStages,optionCoverageReport} from "./lib/p04_demand.mjs";
import {emitOptionCoverageFeedback} from "./lib/coverage_feedback.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";
import {stagePauseError} from "./lib/autopilot_drain.mjs";

const SCHEMA_DIR = fileURLToPath(new URL("../schemas/", import.meta.url));
const MOTION_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "MotionOptionLedgerV1.schema.json"), "utf8"));
const DATA_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, "DataSourceLedgerV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const TERMINAL_QUERY_STATES = new Set(["completed", "terminal", "deferred"]);
// Data-kind treatment sets derive from capability metadata (W439, DECISIONS.md "Adaptive treatments"), never hand lists.
function treatmentsRequiringKind(capabilitySnapshot, kind) {
  if (kind === "media-candidate") return [];
  return capabilitySnapshot.treatments.filter(row => row.status === "qualified" && Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.includes(kind)).map(row => row.id).sort();
}
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const fail = (code, message) => Object.assign(new Error(message), {code});

export function p04Model3dCandidateMatchesEntity(requirement,candidate){
  if(!(requirement?.dataRefs||[]).some(ref=>ref.kind==="model3d")||candidate?.mediaType!=="model3d")return false;
  const entityTerms=candidate?.relevance?.queryTerms;
  if(!Array.isArray(entityTerms)||!entityTerms.some(value=>typeof value==="string"&&value.trim()))return false;
  return assessCandidateRelevance(entityTerms.join(" "),[candidate?.title,candidate?.description]).relevanceCoverage>0;
}

export function resolveDeferredFrontier({frontier, requirements = []} = {}) {
  const classified = classifyDeferredDiscovery({requirements, queryLedger: frontier?.queryLedger || [], candidateLedger: frontier?.candidateLedger || []});
  const firstUnfinished = () => (frontier?.queryLedger || []).find(item => ["running", "deferred"].includes(item.status)) || null;
  if (frontier?.status === "running") return {action: "throw", row: classified.running[0]?.row || firstUnfinished(), degraded: []};
  if (frontier?.status !== "deferred") return {action: "continue", row: null, degraded: []};
  if (classified.running.length || classified.blocking.length || !classified.degradable.length) return {action: "throw", row: (classified.running[0] || classified.blocking[0])?.row || firstUnfinished(), degraded: []};
  return {action: "continue", row: null, degraded: classified.degradable};
}
export function deferredForUncovered({degraded = [], uncovered = []} = {}) {
  const ids = new Set(uncovered.map(row => row.opportunityId ?? row.requirementId));
  return degraded.find(entry => ids.has(entry.requirementId)) || null;
}
const deferralError = row => { const cause = row?.errors?.at(-1) || {}; return Object.assign(new Error(cause.message || "provider frontier has unfinished work"), {code: cause.code || "TRANSPORT_FAILURE", nextEligibleAt: cause.nextEligibleAt || undefined}); };

/** Execute the resumable provider/query/page discovery frontier. */
const P04_IN_RUN_WAIT_MS=10000;

export async function runDiscoveryFrontier({requirements, queries, providers, checkpointStore, root = process.cwd(), episodeId, runId, reuseIdentity, now, pagesPerQuery, sharedCacheDir, runDeadlineMs, wallClock = Date.now, channelProfile = {}} = {}) {
  if (!fs.existsSync(path.join(root, "build/config/p04_demand.json"))) {
    if (fs.existsSync(path.join(root,"build/channel_project.json"))) throw new TypeError("production P04 demand config is missing");
    return runFrontier({requirements, queries, providers, checkpointStore, root, episodeId, runId, reuseIdentity, now, pagesPerQuery, sharedCacheDir, runDeadlineMs});
  }
  const config=loadP04DemandConfig(root), memory=readP04DemandMemory(root);
  // W554: the mix projection uses the hard-locked channel targets (lock hash re-checked here, not only at P00).
  // A production channel must name itself: an anonymous profile would silently resolve default targets (W541).
  if(fs.existsSync(path.join(root,"build/channel_project.json"))&&!String(channelProfile?.channelId||channelProfile?.channel_id||"").trim())
    throw Object.assign(new TypeError("P04 channel profile has no channel identity; locked visual targets cannot be resolved"),{code:"MISSING_FIELD"});
  const targetLock=loadChannelTargetLock({root,profile:channelProfile}),mixTargets=targetLock.targets;
  const duration=JSON.parse(fs.readFileSync(path.join(root,"build/config/duration_budgets.json"),"utf8")).stages?.P04;
  const wall=duration?.budgetMs;
  if (!Number.isSafeInteger(wall)||wall<1) throw new TypeError("P04 wall budget is missing");
  const inputHashes={requirements:`sha256:${digest(requirements)}`,demandConfig:`sha256:${digest(config)}`,targetLock:targetLock.targetHash,durationBudget:`sha256:${digest(duration)}`};
  const budgetIdentity=`sha256:${digest({runId,inputHashes})}`;
  const budgetStore=openCheckpointStore({root,runId,stageId:"P04"});
  const budgetUnit=computeWorkUnitKey({runId,stageId:"P04",unitType:"demand-wall-budget",unitId:"search",producerVersion:"1",inputHashes});
  const prior=budgetStore.readCheckpoint(budgetUnit);
  if(prior&&(!Number.isFinite(prior.budgetSpentMs)||prior.budgetSpentMs<0||prior.budgetIdentity!==budgetIdentity))throw fail("STALE_CHECKPOINT","P04 demand budget checkpoint is malformed or mismatched");
  const priorSpentMs=prior?.budgetSpentMs||0;
  const alreadyExhausted=priorSpentMs>=wall;
  const started=wallClock();
  const elapsed=()=>Math.max(0,wallClock()-started);
  // A batch may wait out a short provider cooldown (a transient failure's retry) so the page is retried in this run; a zero
  // deadline deferred every retry to no later pass (test_p04_transient_classification, ship p 2026-10-22). Longer windows (a
  // rate limit) are handed off rather than holding later batches behind one cooled provider. A getter: each batch call spreads
  // base and reads the budget remaining at that moment.
  const base={requirements,queries,providers,checkpointStore,root,episodeId,runId,reuseIdentity,now,sharedCacheDir,get runDeadlineMs(){return Math.max(0,Math.min(P04_IN_RUN_WAIT_MS,wall-priorSpentMs-elapsed()));},demandMode:true,stopDispatch:()=>Boolean(stagePauseError(root))||priorSpentMs+elapsed()>=wall};
  let budgetSpentMs=priorSpentMs;
  const saveBudget=()=>{
    if(!alreadyExhausted)budgetSpentMs=Math.max(budgetSpentMs,priorSpentMs+elapsed());
    budgetStore.writeCheckpoint(budgetUnit,{runId,workUnitId:budgetUnit,inputHashes,status:"pending",attempt:1,retryClass:"none",budgetIdentity,budgetSpentMs});
  };
  saveBudget();
  const heartbeat=setInterval(saveBudget,5000);heartbeat.unref();
  let completed=false;
  try {
  // The first pass projects every completed/deferred checkpoint without asking a provider for anything.
  const initial=await runFrontier({...base,pagesPerQuery:config.maxPagesPerQuery,allowQuery:()=>false});
  if(stagePauseError(root))throw stagePauseError(root);
  const queryMap=new Map(),candidateMap=new Map(),recordMap=new Map(),evidenceMap=new Map();
  const merge=result=>{
    for(const row of result.queryLedger)queryMap.set(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`,row);
    for(const row of result.candidateLedger)candidateMap.set(row.edgeKey||`${row.requirementId}\0${row.providerId}\0${row.pageKey}\0${row.candidateIds.join("|")}`,row);
    for(const row of result.candidateRecords)recordMap.set(`${row.providerId}\0${row.candidateId}`,row);
    for(const row of result.recordEvidence||[])evidenceMap.set(`${row.providerId}\0${row.candidateId}`,row);
  };
  merge(initial);
  const current=()=>({runId:initial.runId,queryLedger:[...queryMap.values()],candidateLedger:[...candidateMap.values()],candidateRecords:[...recordMap.values()],recordEvidence:[...evidenceMap.values()]});
  let snapshot=demandSnapshot(requirements,current(),memory,config),mix=projectP04VisualMix(requirements,current(),mixTargets),requests=0;
  const capabilities=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_capabilities.json"),"utf8"));
  const stages=orderDemandQueries(requirements,queries,capabilities,config);
  const pending=[...stages],reqById=new Map(requirements.map(row=>[row.opportunityId||row.requirementId||row.id,row]));
  while(pending.length){
    if(stagePauseError(root))throw stagePauseError(root);
    if((snapshot.every(row=>row.met)&&mix.met)||priorSpentMs+elapsed()>=wall)break;
    const stage=orderMixDrivenStages(pending,requirements,snapshot,mix)[0];
    pending.splice(pending.indexOf(stage),1);
    const active=new Set(snapshot.filter(row=>!row.met||mixPriority(reqById.get(row.requirementId),row,mix)>0).map(row=>row.requirementId));
    const batch=stage.queries.filter(value=>active.has((value.queryVariant||value).requirementId));
    if(!batch.length)continue;
    const before=new Set([...queryMap.values()].filter(row=>row.dispatchedAt).map(row=>`${row.requirementId}\0${row.providerId}\0${row.pageKey}`));
    const result=await runFrontier({...base,queries:batch,pagesPerQuery:stage.page,allowQuery:query=>active.has(query.requirementId)});
    saveBudget();
    if(stagePauseError(root))throw stagePauseError(root);
    merge(result);
    requests += [...queryMap.values()].filter(row=>row.dispatchedAt&&!before.has(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)).length;
    snapshot=demandSnapshot(requirements,current(),memory,config);
    mix=projectP04VisualMix(requirements,current(),mixTargets);
  }
  saveBudget();
  if(stagePauseError(root))throw stagePauseError(root);
  const reason=budgetSpentMs>=wall?"wall-budget": "search-frontier-exhausted";
  const currentFrontier=current();
  const optionCoverage=optionCoverageReport(requirements,queries,currentFrontier);
  const handoff=demandHandoff({requirements,snapshot,frontier:currentFrontier,queries,reason,mix});
  const ledger=currentFrontier;
  // Deferred and running evidence is retained in the demand handoff; P04's source ledger contains
  // only pages with a final search result, so P05 can consume the bounded handoff immediately.
  ledger.queryLedger=ledger.queryLedger.filter(row=>!["deferred","running"].includes(row.status));
  const completedPages=new Set(ledger.queryLedger.filter(row=>row.status==="completed").map(row=>`${row.requirementId}\0${row.providerId}\0${row.pageKey}`));
  ledger.candidateLedger=ledger.candidateLedger.filter(row=>row.status==="completed"&&completedPages.has(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`));
  const referenced=new Set(ledger.candidateLedger.flatMap(row=>row.candidateIds.map(id=>`${row.providerId}\0${id}`)));
  ledger.candidateRecords=ledger.candidateRecords.filter(row=>referenced.has(`${row.providerId}\0${row.candidateId}`));
  const kept=new Map(ledger.candidateRecords.map(row=>[`${row.providerId}\0${row.candidateId}`,row.provenance?.rawRecordHash]));
  ledger.recordEvidence=ledger.recordEvidence.filter(row=>kept.get(`${row.providerId}\0${row.candidateId}`)===row.rawRecordHash);
  assertDemandHandoffEdges({requirements,snapshot,frontier:ledger,memory,config});
  const elapsedMs=elapsed(),budgetRemainingMs=Math.max(0,wall-budgetSpentMs);
  console.log(`P04_DEMAND met=${handoff.met} unmet=${handoff.unmet} notNeeded=${handoff.notNeeded.length} requests=${requests} budgetSpentMs=${budgetSpentMs} budgetRemainingMs=${budgetRemainingMs}`);
  completed=true;
  console.error(`P04_OPTION_COVERAGE options=${optionCoverage.length} sourced=${optionCoverage.filter(row=>row.status==="sourced").length} searchedEmpty=${optionCoverage.filter(row=>row.status==="searched-empty").length} unsearched=${optionCoverage.filter(row=>["deferred","not-searched","not-routed"].includes(row.status)).length}`);
  return {...ledger,status:"completed",demand:{...handoff,snapshot,requests,elapsedMs,budgetSpentMs,priorSpentMs,budgetRemainingMs,budgetIdentity,optionCoverage},counts:{planned:queries.length,dispatched:requests,completed:ledger.queryLedger.filter(row=>row.status==="completed").length,deferred:handoff.deferred.length,terminal:ledger.queryLedger.filter(row=>row.status==="terminal").length,notNeeded:handoff.notNeeded.length,elapsedMs}};
  } finally { clearInterval(heartbeat); if(!completed)saveBudget(); }
}

export function mergeOwnedCandidates(frontier,requirements,owned){
  const candidateRecords=new Map((frontier.candidateRecords||[]).map(row=>[`${row.providerId}\0${row.candidateId}`,row]));
  const contentByCandidate=new Map();
  for(const row of candidateRecords.values())if(row.providerId==="owned-library")contentByCandidate.set(row.candidateId,row.contentHash);
  const queries=new Map((frontier.queryLedger||[]).map(row=>[`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`,row]));
  // Candidate ledger rows are edges, not pages. Several candidates from one saved page must
  // survive this merge so P05 receives exactly the edges that P04 counted for demand.
  const edgeKey=row=>row.edgeKey||`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}\0${JSON.stringify(row.cursor)}\0${row.candidateIds.join("|")}`;
  const edges=new Map((frontier.candidateLedger||[]).map(row=>[edgeKey(row),row]));
  for(const candidate of owned.assets||[]){
    const oldHash=contentByCandidate.get(candidate.candidateId);if(oldHash&&oldHash!==candidate.contentHash)throw fail("SCHEMA_MISMATCH","owned candidate identity conflicts across content hashes");
    const key=`owned-library\0${candidate.candidateId}`,prior=candidateRecords.get(key);if(prior&&digest(prior)!==digest(candidate))throw fail("SCHEMA_MISMATCH","owned candidate identity has conflicting rights or metadata");candidateRecords.set(key,candidate);contentByCandidate.set(candidate.candidateId,candidate.contentHash);
    for(const requirement of requirements){const id=requirementId(requirement),queryVariantId=`owned-${digest({candidateId:candidate.candidateId,requirementId:id}).slice(0,24)}`,pageKey=`page-v1-${digest({candidateId:candidate.candidateId,requirementId:id})}`,entryKey=`${id}\0owned-library\0${queryVariantId}\0${pageKey}`,query={runId:frontier.runId,requirementId:id,providerId:"owned-library",queryVariantId,pageKey,cursor:null,rawResponseHash:candidate.contentHash,status:"completed",attempt:1,nextCursor:null,candidateIds:[candidate.candidateId],errors:[]};queries.set(entryKey,query);edges.set(edgeKey(query),query);}
  }
  return {...frontier,candidateRecords:[...candidateRecords.values()],queryLedger:[...queries.values()],candidateLedger:[...edges.values()]};
}

export function mergeShotBankCandidates(frontier,requirements,bank,beats){
  if(!bank||bank.schemaVersion!=="ShotBankV1"||!Array.isArray(bank.items)||!Array.isArray(requirements)||!beats||!Array.isArray(beats.beats))throw fail("SCHEMA_MISMATCH","shot bank merge requires ShotBankV1, requirements, and beats[]");
  const candidateRecords=new Map((frontier.candidateRecords||[]).map(row=>[`${row.providerId}\0${row.candidateId}`,row]));
  const candidateIdOwners=new Map();for(const row of frontier.candidateRecords||[]){const owner=candidateIdOwners.get(row.candidateId);if(owner&&owner!==row.providerId)throw fail("SCHEMA_MISMATCH","frontier candidate identity conflicts across providers");candidateIdOwners.set(row.candidateId,row.providerId);}
  const queries=new Map((frontier.queryLedger||[]).map(row=>[`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`,row]));
  const edgeKey=row=>row.edgeKey||`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}\0${JSON.stringify(row.cursor)}\0${(row.candidateIds||[]).join("|")}`;
  const edges=new Map((frontier.candidateLedger||[]).map(row=>[edgeKey(row),row]));
  const beatById=new Map(beats.beats.map(beat=>[String(beat?.id??beat?.beatId??""),beat]));
  for(const item of bank.items){
    const candidate=item?.candidate;if(!candidate||candidate.providerId!==item.providerId||candidate.candidateId!==item.candidateId||validateCandidateV2(candidate).length)throw fail("SCHEMA_MISMATCH","shot bank item does not bind its valid CandidateV2 identity");
    const candidateKey=`${candidate.providerId}\0${candidate.candidateId}`,prior=candidateRecords.get(candidateKey),owner=candidateIdOwners.get(candidate.candidateId);
    if(owner&&owner!==candidate.providerId)throw fail("SCHEMA_MISMATCH","shot bank candidate identity conflicts across providers");
    // The same asset found again by a live search carries query-bound fields (request hash, query variant, retrieval time,
    // relevance) that differ from its shot-bank record; that is not a conflict (EP001 P04 2026-10-23, first run with the
    // archives searched). The search record stands. A different asset under the same id still fails.
    if(prior&&digest(prior)!==digest(candidate)&&!sameCandidateAsset(prior,candidate))throw fail("SCHEMA_MISMATCH","shot bank candidate identity has conflicting rights or metadata");
    if(!prior)candidateRecords.set(candidateKey,candidate);candidateIdOwners.set(candidate.candidateId,candidate.providerId);
    for(const requirement of requirements){
      const id=requirementId(requirement),beat=beatById.get(String(requirement?.beatId??""));
      if(!id||!beat||!Array.isArray(beat.shotBankIds)||!beat.shotBankIds.includes(item.id))continue;
      const identity={candidateId:candidate.candidateId,requirementId:id},queryVariantId=`bank-${digest(identity)}`,pageKey=`page-v1-${digest(identity)}`;
      const entryKey=`${id}\0${candidate.providerId}\0${queryVariantId}\0${pageKey}`;
      const query={runId:frontier.runId,requirementId:id,providerId:candidate.providerId,queryVariantId,pageKey,cursor:null,rawResponseHash:candidate.provenance.rawRecordHash,status:"completed",attempt:1,nextCursor:null,candidateIds:[candidate.candidateId],errors:[]};
      const priorQuery=queries.get(entryKey);if(priorQuery&&digest(priorQuery)!==digest(query))throw fail("SCHEMA_MISMATCH","shot bank query identity has conflicting ledger metadata");
      queries.set(entryKey,query);
      const priorEdge=edges.get(edgeKey(query));if(priorEdge&&digest(priorEdge)!==digest(query))throw fail("SCHEMA_MISMATCH","shot bank candidate edge has conflicting ledger metadata");
      edges.set(edgeKey(query),query);
    }
  }
  return {...frontier,candidateRecords:[...candidateRecords.values()],queryLedger:[...queries.values()],candidateLedger:[...edges.values()]};
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function assertSchema(value, schema, label) {
  const errors = validateJsonSchema(value, schema);
  if (errors.length) throw fail("SCHEMA_MISMATCH", `${label} failed schema validation: ${errors.join("; ")}`);
}

function validateCapabilityShape(snapshot) {
  const keys = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
  if (!isObject(snapshot) || Object.keys(snapshot).length !== keys.length || keys.some(key => !Object.hasOwn(snapshot, key)) ||
      snapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(snapshot.registryHash || "") ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(snapshot.engineCommit || "") || !text(snapshot.profileId) || !Array.isArray(snapshot.treatments)) {
    throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 has an invalid shape");
  }
  const seen = new Set();
  let previousId = "";
  for (const row of snapshot.treatments) {
    const rowKeys = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
    if (!isObject(row) || Object.keys(row).length !== rowKeys.length || rowKeys.some(key => !Object.hasOwn(row, key)) ||
        !text(row.id) || seen.has(row.id) || previousId && previousId.localeCompare(row.id) >= 0 ||
        !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) || !Array.isArray(row.qualificationRefs) ||
        row.qualificationRefs.some(ref => !HASH.test(ref)) || new Set(row.qualificationRefs).size !== row.qualificationRefs.length ||
        !(row.requiredDataKinds === null || Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(text) && new Set(row.requiredDataKinds).size === row.requiredDataKinds.length) ||
        !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies) && row.rendererDependencies.every(dep =>
          isObject(dep) && Object.keys(dep).length === 2 && text(dep.rendererId) && HASH.test(dep.manifestHash || ""))) ||
        !Array.isArray(row.fallbackTreatmentIds) || row.fallbackTreatmentIds.some(id => !text(id)) || new Set(row.fallbackTreatmentIds).size !== row.fallbackTreatmentIds.length ||
        row.status === "qualified" && (!row.qualificationRefs.length || row.requiredDataKinds === null || row.rendererDependencies === null)) {
      throw fail("SCHEMA_MISMATCH", "CapabilitySnapshotV1 contains a malformed treatment row");
    }
    seen.add(row.id);
    previousId = row.id;
  }
  for (const row of snapshot.treatments) {
    if (row.fallbackTreatmentIds.some(id => !seen.has(id) || id === row.id)) throw fail("SCHEMA_MISMATCH", `CapabilitySnapshotV1 has an invalid fallback for ${row.id}`);
  }
}

function requirementId(requirement) {
  const id = requirement?.requirementId ?? requirement?.opportunityId ?? requirement?.id;
  if (!text(id)) throw fail("MISSING_FIELD", "requirement must have requirementId or opportunityId");
  return id;
}

function contextTreatments(requirement) {
  return [...new Set([...(requirement.candidateTreatmentIds || []), ...(requirement.fallbackTreatmentIds || [])])];
}

function validateInputs({requirements, providerFrontier, channelProfile, capabilitySnapshot}) {
  if (!Array.isArray(requirements) || !requirements.length) throw fail("MISSING_FIELD", "requirements must be a nonempty array");
  if (!isObject(providerFrontier) || !text(providerFrontier.runId) || !Array.isArray(providerFrontier.queryLedger) || !Array.isArray(providerFrontier.candidateLedger)) {
    throw fail("MISSING_FIELD", "providerFrontier must contain runId, queryLedger and candidateLedger");
  }
  if (!isObject(channelProfile) || !text(channelProfile.profileId)) throw fail("MISSING_FIELD", "an approved channelProfile is required");
  if (channelProfile.status !== "APPROVED") throw fail("CAPABILITY_UNAVAILABLE", "P04 requires an approved channel profile");
  validateCapabilityShape(capabilitySnapshot);
  if (capabilitySnapshot.profileId !== channelProfile.profileId || channelProfile.registrySnapshotHash !== hashTreatmentRegistrySnapshot(capabilitySnapshot)) {
    throw fail("STALE_CHECKPOINT", "capability snapshot does not match the approved channel profile");
  }
  const reqById = new Map();
  for (const requirement of requirements) {
    if (!isObject(requirement)) throw fail("SCHEMA_MISMATCH", "requirements must contain objects");
    const id = requirementId(requirement);
    if (reqById.has(id)) throw fail("SCHEMA_MISMATCH", `duplicate requirement identity ${id}`);
    reqById.set(id, requirement);
  }
  if(!Array.isArray(providerFrontier.candidateRecords))throw fail("MISSING_FIELD","providerFrontier must persist complete CandidateV2 records");
  const fullRecords=new Map();for(const candidate of providerFrontier.candidateRecords){const errors=validateCandidateV2(candidate);if(errors.length)throw fail("SCHEMA_MISMATCH",`persisted candidate is malformed: ${errors.join("; ")}`);const key=`${candidate.providerId}\0${candidate.candidateId}`;if(fullRecords.has(key)&&digest(fullRecords.get(key))!==digest(candidate))throw fail("SCHEMA_MISMATCH","duplicate candidate identity has conflicting payload or rights bytes");fullRecords.set(key,candidate);}
  const queries = new Map();
  for (const row of providerFrontier.queryLedger) {
    assertSchema(row, QUERY_LEDGER_V2_SCHEMA, "QueryLedgerV2");
    if (row.runId !== providerFrontier.runId || !reqById.has(row.requirementId)) throw fail("STALE_CHECKPOINT", "query ledger contains a foreign run or requirement");
    const key = `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`;
    if (queries.has(key)) throw fail("SCHEMA_MISMATCH", `duplicate query/page identity ${row.pageKey}`);
    queries.set(key, row);
  }
  const candidates = [];
  const candidateKeys = new Set();
  for (const row of providerFrontier.candidateLedger) {
    assertSchema(row, CANDIDATE_LEDGER_V2_SCHEMA, "CandidateLedgerV2");
    if (row.runId !== providerFrontier.runId || !reqById.has(row.requirementId)) throw fail("STALE_CHECKPOINT", "candidate ledger contains a foreign run or requirement");
    const key = `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`;
    const query = queries.get(key);
    if (!query || query.cursor !== row.cursor || query.status !== row.status) throw fail("STALE_CHECKPOINT", "candidate page does not match its query frontier entry");
    for (const candidateId of row.candidateIds) {
      const identity = row.edgeKey || `${row.requirementId}\0${row.queryVariantId}\0${row.providerId}\0${row.pageKey}\0${row.cursor}\0${candidateId}`;
      if (candidateKeys.has(identity)) throw fail("SCHEMA_MISMATCH", `duplicate candidate identity ${candidateId}`);
      candidateKeys.add(identity);
      if(row.status==="completed"&&!fullRecords.has(`${row.providerId}\0${candidateId}`))throw fail("STALE_CHECKPOINT",`candidate ${candidateId} has no durable CandidateV2 record`);
      candidates.push({row, candidateId, query});
    }
  }
  return {reqById, queries, candidates,fullRecords};
}

function treatmentsFor(requirement, capabilitySnapshot, kind) {
  const available = new Set(capabilitySnapshot.treatments.filter(row => row.status === "qualified").map(row => row.id));
  const allowedByKind = treatmentsRequiringKind(capabilitySnapshot, kind);
  // A blocked fallback is simply unavailable; the requirement blocks only when none of its primary treatments is qualified.
  const primary = [...new Set(requirement.candidateTreatmentIds || [])];
  if (primary.length && !primary.some(id => available.has(id))) throw fail("CAPABILITY_UNAVAILABLE", `every primary treatment of ${requirement.opportunityId || "requirement"} is not qualified in the current capability snapshot: ${primary.join(", ")}`);
  return contextTreatments(requirement).filter(id => available.has(id) && (!allowedByKind.length || allowedByKind.includes(id)));
}

function generationDecision(requirement) {
  const decision = illustrativeResidualEligibility({
    visualRole: requirement.visualRole || "unknown",
    evidenceBearing: (requirement.dataRefs || []).some(ref => ref.kind === "source-claim") || (requirement.sourceSpan?.claimIds || []).length > 0,
    actionRequirement: {mode: (requirement.trigger?.requiredFields || []).includes("action") || (requirement.context?.actions || []).length ? "required" : "none"},
  });
  const allowed = decision.eligible && requirement.requiredness === "optional";
  const hasEvidence = (requirement.dataRefs || []).some(ref => ref.kind === "source-claim") || (requirement.sourceSpan?.claimIds || []).length > 0;
  const hasAction = (requirement.trigger?.requiredFields || []).includes("action") || (requirement.context?.actions || []).length > 0;
  return {
    eligible: allowed,
    reason: allowed ? "POLICY_ELIGIBLE_ILLUSTRATIVE_RESIDUAL" : hasEvidence ? "EVIDENCE_REQUIRED" : hasAction ? "ACTION_REQUIRED" : "POLICY_NOT_ELIGIBLE",
  };
}

function sourceKind(requirement, candidateId, providerId, mediaType) {
  if (providerId === "hyperframes") return "hyperframes";
  if (["audio", "music", "sfx"].includes(mediaType)) return "audio";
  const kinds = (requirement.dataRefs || []).map(row => row.kind);
  if (kinds.includes("model3d")) return "model3d";
  if (kinds.includes("coordinates")) return "map";
  if (kinds.includes("numeric-series") || kinds.includes("paired-states")) return "data";
  return candidateId.toLowerCase().includes("archive") ? "archival" : "contemporary";
}

function frontierEvidence(query) {
  return {
    status: query.status,
    attempt: query.attempt,
    nextEligibleAt: query.errors.map(error => error.nextEligibleAt).find(Boolean) ?? null,
    errors: query.errors,
  };
}

/** Bind completed frontier candidates to requirement, provider, query, page and qualified treatments. */
export function discoverMotionOptions({requirements, providerFrontier, channelProfile, capabilitySnapshot} = {}) {
  const {reqById, queries, candidates,fullRecords} = validateInputs({requirements, providerFrontier, channelProfile, capabilitySnapshot});
  const optionsByRequirement = new Map([...reqById.keys()].map(id => [id, []]));
  const dataSources = [];
  const dataSourceKeys = new Set();
  const capabilitySnapshotHash = digest(capabilitySnapshot);
  let audioRegistry = null;
  for (const {row, candidateId, query} of candidates) {
    if (query.status !== "completed") continue;
    const requirement = reqById.get(row.requirementId);
    const candidateRecord=fullRecords.get(`${row.providerId}\0${candidateId}`);
    if(query.mediaType==="model3d"||candidateRecord?.mediaType==="model3d"){
      if(!p04Model3dCandidateMatchesEntity(requirement,candidateRecord))continue;
    }
    const kinds = [...new Set((requirement.dataRefs || []).map(ref => ref.kind))];
    const matchedKinds = kinds.filter(kind => treatmentsRequiringKind(capabilitySnapshot, kind).length);
    const treatmentIds = matchedKinds.length
      ? [...new Set(matchedKinds.flatMap(kind => treatmentsFor(requirement, capabilitySnapshot, kind)))]
      : treatmentsFor(requirement, capabilitySnapshot, "media-candidate");
    const kind = sourceKind(requirement, candidateId, row.providerId, candidateRecord?.mediaType);
    const dataSourceHash = digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId, kind,contentHash:candidateRecord?.contentHash||null,requestHash:candidateRecord?.requestHash||null,rawRecordHash:candidateRecord?.provenance?.rawRecordHash||null});
    if (matchedKinds.length) {
      const sourceKey = `${row.requirementId}\0${dataSourceHash}`;
      if (dataSourceKeys.has(sourceKey)) throw fail("SCHEMA_MISMATCH", `duplicate data source identity ${dataSourceHash}`);
      dataSourceKeys.add(sourceKey);
      dataSources.push({
        runId: row.runId, requirementId: row.requirementId, providerId: row.providerId,
        queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId,
        dataSourceHash, dataKinds: matchedKinds, status: "completed", frontierEvidence: frontierEvidence(query),
      });
    }
    for (const treatmentId of treatmentIds) {
      const optionId = `motion-v1-${digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId, treatmentId}).slice(0, 32)}`;
      const audioOption = kind === "audio"
        ? {kind: audioKindForCandidate({registry: (audioRegistry ??= loadAudioSourceClassRegistry().registry), providerId: row.providerId, mediaType: candidateRecord?.mediaType}), candidateId, sourceHash: dataSourceHash}
        : {kind: "none", candidateId: null, sourceHash: null};
      optionsByRequirement.get(row.requirementId).push({
        optionId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey,
        candidateId, treatmentId, dataSourceHash: matchedKinds.length ? dataSourceHash : null,
        audioOption, generationEligibility: generationDecision(requirement),
        capabilitySnapshotHash,
      });
    }
  }
  for (const row of providerFrontier.queryLedger) {
    if (TERMINAL_QUERY_STATES.has(row.status) && row.status !== "completed") {
      const dataSourceHash = digest({runId: row.runId, requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.queryVariantId, pageKey: row.pageKey, deferred: true});
      dataSources.push({
        runId: row.runId, requirementId: row.requirementId, providerId: row.providerId,
        queryVariantId: row.queryVariantId, pageKey: row.pageKey, candidateId: null,
        dataSourceHash, dataKinds: [], status: row.status, frontierEvidence: frontierEvidence(row),
      });
    }
  }
  const motionLedger = [...reqById.entries()].map(([id, requirement]) => ({
    runId: providerFrontier.runId, requirementId: id,
    options: optionsByRequirement.get(id).sort((a, b) => a.optionId.localeCompare(b.optionId)),
  }));
  for (const ledger of motionLedger) assertSchema(ledger, MOTION_SCHEMA, "MotionOptionLedgerV1");
  const dataSourceLedger = {runId: providerFrontier.runId, sources: dataSources};
  assertSchema(dataSourceLedger, DATA_SCHEMA, "DataSourceLedgerV1");
  return {motionOptionLedgers: motionLedger, dataSourceLedger};
}

/** Validate ledger shape and ensure option identities and treatment capability bindings are unique. */
export function validateMotionOptionLedger(value) {
  const errors = validateJsonSchema(value, MOTION_SCHEMA);
  if (errors.length) return {ok: false, errors};
  const identities = new Set();
  for (const option of value.options) {
    const identity = `${option.providerId}\0${option.queryVariantId}\0${option.pageKey}\0${option.candidateId}\0${option.treatmentId}`;
    if (identities.has(identity)) errors.push("duplicate provider/query/page/candidate/treatment identity");
    identities.add(identity);
  }
  return {ok: errors.length === 0, errors};
}

// P05 downloads and reviews every (candidate, requirement) pair serially; live P04 returns ~9 candidates per provider per
// requirement, so 463 requirements would reach tens of thousands of pairs. Each requirement keeps its best-ranked
// candidates by provider relevance (video first on ties - real footage leads the visual-fill priority), at most
// SHORTLIST_PER_PROVIDER from one provider while others remain, plus every owned-library asset (no transfer cost).
// 463 EP001 requirements share ~39 archival queries, so equal scores would hand every beat of a subject the same eight;
// each earlier pick lowers a candidate by SHORTLIST_REUSE_PENALTY for later requirements to spread the options P07 allocates.
// W511 channel memory: media already used in an earlier episode of this channel (or a near-duplicate of it) loses
// SHORTLIST_PRIOR_USE_PENALTY, media previously rejected for the same subject loses SHORTLIST_REJECTED_PENALTY, and a
// provider's Bayesian-smoothed accept rate (0.5 until evidence) moves its candidates by up to +-SHORTLIST_TRUST_WEIGHT/2.
// Owned-library assets are always kept, so these only reorder; they never delete the last option.
export const SHORTLIST_PRIOR_USE_PENALTY=25,SHORTLIST_REJECTED_PENALTY=40,SHORTLIST_TRUST_WEIGHT=20;
const SHORTLIST_PER_REQUIREMENT=8,SHORTLIST_PER_PROVIDER=3,SHORTLIST_REUSE_PENALTY=15;
/** memoryContext = {memory: readChannelMediaMemory(root), episodeId, subjectByRequirement: Map<requirementId, subject>} or null for the first episode. */
export function memoryAdjustment(memoryContext,record,option,requirementId){
  if(!memoryContext?.memory||!record)return 0;
  const {memory,episodeId=null,subjectByRequirement=new Map()}=memoryContext,candidate={...record,providerId:record.providerId||option.providerId};
  const use=priorMediaUse(memory,candidate,{subject:subjectByRequirement.get(requirementId)||null,episodeId});
  return -(use.used||use.nearDuplicate?SHORTLIST_PRIOR_USE_PENALTY:0)-(use.rejectedForSubject?SHORTLIST_REJECTED_PENALTY:0)+SHORTLIST_TRUST_WEIGHT*(sourceTrust(memory,candidate.providerId,record.mediaType||"unknown")-0.5);
}
export function shortlistMotionOptions(ledgers,candidateRecords,memoryContext=null){
  const records=new Map(candidateRecords.map(row=>[row.candidateId,row])),uses=new Map();
  return ledgers.map(ledger=>{
    const ranked=[...new Map(ledger.options.map(option=>[option.candidateId,option])).values()].map(option=>{const record=records.get(option.candidateId);return {candidateId:option.candidateId,providerId:option.providerId,score:(Number(record?.relevance?.score)||0)-SHORTLIST_REUSE_PENALTY*(uses.get(option.candidateId)||0)+memoryAdjustment(memoryContext,record,option,ledger.requirementId),video:/video/.test(String(record?.mediaType||""))?1:0};})
      .sort((a,b)=>b.score-a.score||b.video-a.video||a.candidateId.localeCompare(b.candidateId));
    const keep=new Set(ranked.filter(row=>row.providerId==="owned-library").map(row=>row.candidateId)),perProvider=new Map();let picked=0;
    for(const row of ranked){if(picked>=SHORTLIST_PER_REQUIREMENT)break;if(keep.has(row.candidateId)||(perProvider.get(row.providerId)||0)>=SHORTLIST_PER_PROVIDER)continue;perProvider.set(row.providerId,(perProvider.get(row.providerId)||0)+1);keep.add(row.candidateId);picked++;}
    for(const row of ranked){if(picked>=SHORTLIST_PER_REQUIREMENT)break;if(!keep.has(row.candidateId)){keep.add(row.candidateId);picked++;}}
    for(const candidateId of keep)uses.set(candidateId,(uses.get(candidateId)||0)+1);
    return {...ledger,options:ledger.options.filter(option=>keep.has(option.candidateId))};
  });
}

const artifactSet=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
export async function produceP04(context){
  const requirements=readPArtifact({context,stageId:"P03",role:"requirements",schema:"VisualRequirementSetV1"});
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"});
  const ownedInventory=await adaptS10OwnedInventory({context,requirements:requirements.requirements});
  const acquisition=await adaptS12ProviderFrontier({context,requirements:opportunities.items});
  if(stagePauseError(context.root))throw stagePauseError(context.root);
  let frontier=mergeOwnedCandidates(acquisition.frontier,opportunities.items,ownedInventory);
  const shotBankPath=path.join(context.root,"research",context.episode,"shot_bank.json"),beatsPath=path.join(context.root,"scripts",context.episode,"beats.json");
  if(fs.existsSync(shotBankPath)&&fs.existsSync(beatsPath)){
    const bank=JSON.parse(fs.readFileSync(shotBankPath,"utf8").replace(/^\uFEFF/,"")),beats=JSON.parse(fs.readFileSync(beatsPath,"utf8").replace(/^\uFEFF/,""));
    frontier=mergeShotBankCandidates(frontier,opportunities.items,bank,beats);
  }
  frontier=await addSpatialCatalogCandidates({context,requirements:opportunities.items,frontier});
  // Checkpointed pages hold normalized candidates: re-derive their rights with the current licence list before any output.
  frontier.candidateRecords=frontier.candidateRecords.map(reprojectCandidateRights);
  if(frontier.demand?.optionCoverage)emitOptionCoverageFeedback({context,opportunities:opportunities.items,rows:frontier.demand.optionCoverage,planHash:digest(requirements)});
  else if(opportunities.items.some(row=>row.visualPlan?.schemaVersion==="VisualPlanV2")){
    const optionCoverage=optionCoverageReport(opportunities.items,[],frontier);
    emitOptionCoverageFeedback({context,opportunities:opportunities.items,rows:optionCoverage,planHash:digest(requirements)});
  }
  if(frontier.demand)assertDemandHandoffEdges({requirements:opportunities.items,snapshot:frontier.demand.snapshot,frontier,memory:readP04DemandMemory(context.root),config:loadP04DemandConfig(context.root)});
  const essential=opportunities.items.filter(row=>row.requiredness==="essential"||row.requiredness==="required");
  const productionFrontier=typeof context.services?.providerFrontier!=="function";
  if(productionFrontier&&!frontier.demand&&essential.length&&!(acquisition.eligibleProviderIds||[]).length)throw Object.assign(new Error("no registered, enabled, documented, probed, zero-cost provider route can satisfy essential P04 requirements"),{code:"CAPABILITY_BLOCKED",capabilityEvidence:{eligibleProviderIds:[],ineligibleProviderIds:acquisition.allProviderIds||[],essentialRequirementIds:essential.map(row=>row.opportunityId)}});
  const deferral=resolveDeferredFrontier({frontier,requirements:opportunities.items});if(deferral.action==="throw")throw deferralError(deferral.row);
  if(productionFrontier&&!frontier.demand&&!(frontier.candidateRecords||[]).length)throw Object.assign(new Error("P04 discovery completed with no candidate records"),{code:"CAPABILITY_BLOCKED",capabilityEvidence:{eligibleProviderIds:acquisition.eligibleProviderIds||[],providerIds:acquisition.allProviderIds||[],queryCount:frontier.queryLedger?.length||0,ownedCandidateCount:ownedInventory.assets?.length||0}});
  const discoveredAll=discoverMotionOptions({requirements:opportunities.items,providerFrontier:frontier,channelProfile:context.profile,capabilitySnapshot:context.capabilitySnapshot});
  const memoryContext=productionFrontier?{memory:readChannelMediaMemory(context.root),episodeId:context.episode,subjectByRequirement:new Map(opportunities.items.map(row=>[row.opportunityId,row.visualPlan?.subject||row.visualPlan?.idealShot||null]))}:null;
  const discovered=productionFrontier?{...discoveredAll,motionOptionLedgers:shortlistMotionOptions(discoveredAll.motionOptionLedgers,frontier.candidateRecords||[],memoryContext)}:discoveredAll;
  const optionRows=new Map(discovered.motionOptionLedgers.map(row=>[row.requirementId,row.options]));
  const uncovered=essential.filter(row=>!(optionRows.get(row.opportunityId)||[]).length);
  const waitFor=deferredForUncovered({degraded:deferral.degraded,uncovered});if(waitFor)throw deferralError(waitFor.row);
  if(productionFrontier&&!frontier.demand&&uncovered.length)throw Object.assign(new Error("P04 completed without a usable source option for one or more essential requirements"),{code:"CAPABILITY_BLOCKED",capabilityEvidence:{eligibleProviderIds:acquisition.eligibleProviderIds||[],essentialRequirementIds:uncovered.map(row=>row.opportunityId),frontierHash:digest({queryLedger:frontier.queryLedger,candidateLedger:frontier.candidateLedger})}});
  const dataValues=await resolvePDataValues({opportunities:opportunities.items,episodeId:context.episode,runId:context.runId,channelProfile:context.profile,registryRoot:context.root,root:context.root,transport:context.services?.dataSourceTransport||null});
  const material={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:[]};const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/discovery`;
  const refusedRows=(frontier.queryLedger||[]).filter(row=>row.status==="terminal"&&row.errors?.some(error=>error.action==="QUARANTINE_UNIT"&&["CAPABILITY_UNAVAILABLE","SCHEMA_MISMATCH","MISSING_FIELD"].includes(error.code)));
  return {outputs:[
    ...(frontier.demand?[{role:"demand",relativePath:`${base}/demand.json`,payload:p04DemandArtifact({episodeId:context.episode,runId:context.runId,demand:frontier.demand}),schema:"P04DemandSetV1"}]:[]),
    {role:"query-ledger",relativePath:`${base}/query_ledger.json`,payload:artifactSet(context.episode,context.runId,"queryLedger",frontier.queryLedger),schema:"PipelineArtifactSetV1"},
    // Dedicated receipt-bound view: count rows by requirement and their terminal error codes.
    {role:"admission-refusals",relativePath:`${base}/admission_refusals.json`,payload:artifactSet(context.episode,context.runId,"queryLedger",refusedRows),schema:"PipelineArtifactSetV1"},
    {role:"candidate-ledger",relativePath:`${base}/candidate_ledger.json`,payload:artifactSet(context.episode,context.runId,"candidateLedger",frontier.candidateLedger),schema:"PipelineArtifactSetV1"},
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:artifactSet(context.episode,context.runId,"candidates",frontier.candidateRecords),schema:"PipelineArtifactSetV1"},
    // W707: catalogue date/title per candidate, bound by raw-record hash; P05 checks era terms against it.
    {role:"record-evidence",relativePath:`${base}/record_evidence.json`,payload:{schemaVersion:"RecordEvidenceSetV1",episodeId:context.episode,runId:context.runId,items:frontier.recordEvidence||[]},schema:"RecordEvidenceSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:artifactSet(context.episode,context.runId,"motionOptions",discovered.motionOptionLedgers),schema:"PipelineArtifactSetV1"},
    {role:"data-sources",relativePath:`${base}/data_sources.json`,payload:discovered.dataSourceLedger,schema:"DataSourceLedgerV1"},
    {role:"data-values",relativePath:`${base}/data_values.json`,payload:dataValues,schema:"DataValueSetV1"},
    {role:"owned-inventory",relativePath:`${base}/owned_inventory.json`,payload:ownedInventory,schema:"OwnedInventoryV1"},
    {role:"provider-preflight",relativePath:`${base}/provider_preflight.json`,payload:acquisition.providerPreflight,schema:"ProviderPreflightV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:material,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P04",argv,produce:produceP04});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
