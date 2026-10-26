import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {widenQueryVariant, validateQueryVariant} from "./lib/query_builder.mjs";
import {APPROVED_WIDENING_STEPS} from "./lib/query_builders/shared.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {computeWorkUnitKey} from "./lib/work_unit_key.mjs";
import {openStageRetryStore,reuseOrCreateWorkUnit} from "./lib/stage_retry_store.mjs";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {countP08GeneratedIllustrations,prepareP08GeneratedIllustrationWorkOrderInputs,syncP08TransparentImageWorkOrders} from "./lib/p08_image_work_orders.mjs";
import {rebindOverlayResolution} from "./p07_overlay_resolution.mjs";
import {adaptS12ProviderFrontier,adaptS16SelectedAssets,adaptS17ResidualEligibility,adaptS18SelectedCensus} from "./lib/p_media_adapters.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {validateLunaReceipt} from "./lib/p_luna_routes.mjs";
import {editorialProducerIdentity,reviewFindingObjects} from "./lib/p_editorial_options.mjs";
import {engineFallbackChain,rankedTreatmentIdsFor} from "./lib/treatment_ranking.mjs";
import {engineOfferBlockers} from "./lib/p10_param_binders.mjs";
import {stillDerivationReady, groundingReady} from "./lib/p_still_derivations.mjs";
import {loadTreatmentRegistry,resolveEnabledTreatments} from "./lib/treatment_registry.mjs";
import {rankCatalogTreatmentsForBeat,catalogHistoryFromRows} from "./p07_base_allocation.mjs";
import {walkFallbackLadder,generatedEligibility,generatedAllowance,loadFallbackLadderPolicy,buildFallbackLadderLedger,sha256 as ladderSha,checkOneCandidate,isEngineDefect}from "./lib/fallback_ladder.mjs";
import {buildInventorySummary}from "./lib/inventory_summary.mjs";
import {flaggedCandidateIds,readReplacementFlags}from "./lib/p_replacement_flags.mjs";

const TASK = "p08-gap-resolution";
const PROVIDER = "claude-local";
const MODEL = "claude-opus-5-5";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAP_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../schemas/GapResolutionV1.schema.json"), "utf8"));
const TERMINAL_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../schemas/TerminalGapLedgerV1.schema.json"), "utf8"));
const ALLOCATION_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../schemas/StoryboardAllocationV1.schema.json"), "utf8"));
const BEAT_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../schemas/BeatAllocationV1.schema.json"), "utf8"));
const REVIEW_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../schemas/PIndependentReviewV1.schema.json"), "utf8"));
const hash = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : isObject(value) ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
const parseJson = value => {
  if (isObject(value) && typeof value.text === "string"||typeof value === "string") return parsePModelJson(value,{taskName:TASK}).value;
  return value;
};

function gapShapeErrors(gap) {
  if (!isObject(gap)) return ["gap must be an object"];
  const keys = ["gapId", "originalRequirement", "completedVariants", "providersTried", "rejectionReasons", "protectedContext", "allowableWidening"];
  const errors = [];
  if (Object.keys(gap).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(gap, key))) errors.push("gap has missing or additional fields");
  if (!text(gap.gapId)) errors.push("gapId must be a nonempty string");
  if (!isObject(gap.originalRequirement) || !text(gap.originalRequirement.requirementId ?? gap.originalRequirement.opportunityId ?? gap.originalRequirement.id)) errors.push("originalRequirement must be a current typed requirement");
  if (!Array.isArray(gap.completedVariants) || gap.completedVariants.some(row => !validateQueryVariant(row).ok)) errors.push("completedVariants must contain valid QueryVariantV1 rows");
  if (!Array.isArray(gap.providersTried) || gap.providersTried.some(id => !text(id)) || new Set(gap.providersTried).size !== gap.providersTried.length) errors.push("providersTried must be unique provider IDs");
  if (!Array.isArray(gap.rejectionReasons) || gap.rejectionReasons.some(row => !isObject(row) || !text(row.code) || !text(row.reason))) errors.push("rejectionReasons must contain typed codes and reasons");
  if (!isObject(gap.protectedContext)) errors.push("protectedContext is required");
  if (!Array.isArray(gap.allowableWidening) || gap.allowableWidening.some(step => !text(step))) errors.push("allowableWidening must be an array of steps");
  return errors;
}

function assertCurrentGap(gap, frontier) {
  const errors = gapShapeErrors(gap);
  if (errors.length) throw new TypeError(`invalid P08 gap: ${errors.join("; ")}`);
  const requirementId = gap.originalRequirement.requirementId ?? gap.originalRequirement.opportunityId ?? gap.originalRequirement.id;
  const current = frontier?.requirements instanceof Map ? frontier.requirements.get(requirementId) : frontier?.requirements?.[requirementId];
  if (!current || stable(current) !== stable(gap.originalRequirement)) throw Object.assign(new Error(`gap ${gap.gapId} has stale or missing requirement lineage`), {code: "STALE_CHECKPOINT"});
  for (const variant of gap.completedVariants) {
    if (variant.requirementId !== requirementId || stable(variant.protectedContext) !== stable(gap.protectedContext)) throw Object.assign(new Error(`gap ${gap.gapId} completed variant lineage is stale`), {code: "STALE_CHECKPOINT"});
  }
  return requirementId;
}

function reserveBudget(budget, policy) {
  if (typeof budget?.reserve === "function") {
    const result = budget.reserve({task: TASK, provider: PROVIDER, model: MODEL, estimatedUsd: Number(policy.estimatedUsd)});
    if (!result || result.ok !== true || !text(result.reservationId)) throw Object.assign(new Error("Opus gap-resolution quota is exhausted"), {code: "QUOTA_EXHAUSTED", action: "DEFER"});
    return result.reservationId;
  }
  if (!text(budget?.reservationId) || !Number.isFinite(Number(budget?.remainingUsd)) || Number(budget.remainingUsd) < Number(policy.estimatedUsd))
    throw Object.assign(new Error("Opus gap-resolution quota is exhausted"), {code: "QUOTA_EXHAUSTED", action: "DEFER"});
  return budget.reservationId;
}

// W583: an invalid editorial answer for one gap (fabricated candidate/fallback/residual ID, missing terminal code) is typed so an
// optional gap closes as NO_COVERAGE while its siblings proceed; a required gap still throws the TypeError.
const invalidChoice = message => Object.assign(new TypeError(message), {invalidChoice: true});
const optionalGap = gap => gap?.originalRequirement?.requiredness === "optional";
/** W583: close one optional gap's pick with the existing NO_COVERAGE terminal shape; its editorial receipt stays as evidence. */
export function closeOptionalPick(row, {code, reason}) {
  if (!optionalGap(row)) return null;
  const {selectedCandidateId: _candidate, selectedFallbackId: _fallback, selectedGeneratedResidualId: _residual, ...rest} = row;
  const closed = {...rest, rejectionReasons: [...(row.rejectionReasons || []), {code, reason: String(reason).slice(0, 500)}], terminalCode: "NO_COVERAGE"};
  const validation = validateGapResolution(closed, {gap: row});
  if (!validation.ok) throw new TypeError(`P08 closed optional pick failed validation: ${validation.errors.join("; ")}`);
  return closed;
}
function validateChoice(choice, options, gap, policy) {
  if (!isObject(choice) || !["candidateId", "terminalCode", "fallbackId", "generatedResidualId"].some(key => Object.hasOwn(choice, key))) throw invalidChoice("Opus returned no bounded choice");
  const selected = [choice.candidateId, choice.fallbackId, choice.generatedResidualId].filter(text);
  if (selected.length > 1) throw invalidChoice("Opus choice must select only one option");
  if (text(choice.candidateId) && !options.includes(choice.candidateId)) throw invalidChoice("Opus selected a candidate outside the completed provider variants");
  if (text(choice.fallbackId) && !policy.qualifiedFallbackIds?.includes(choice.fallbackId)) throw invalidChoice("Opus selected a fallback not qualified by policy");
  if (text(choice.generatedResidualId)) {
    const allowed = new Set(policy.generatedResidualIds || []);
    const requirement = gap.originalRequirement;
    const prohibited = requirement.evidenceRequired === true || requirement.actionRequired === true || requirement.namedEntityRequired === true;
    if (prohibited || !allowed.has(choice.generatedResidualId)) throw invalidChoice("gap residual is not eligible for policy-qualified generation");
  }
  const terminalCode = choice.terminalCode ?? (selected.length ? "RESOLVED" : null);
  if (!terminalCode || !["RESOLVED", "NO_COVERAGE", "CAPABILITY_UNAVAILABLE", "QUOTA_EXHAUSTED", "PAUSED_OPUS_UNAVAILABLE", "PAUSED_EDITORIAL_UNAVAILABLE", "RESIDUAL_BLOCKED"].includes(terminalCode)) throw invalidChoice("editorial choice requires an enumerated terminalCode");
  if (terminalCode === "RESOLVED" && selected.length !== 1) throw invalidChoice("RESOLVED requires exactly one enumerated option");
  if (terminalCode !== "RESOLVED" && selected.length) throw invalidChoice("terminal gap cannot also select an option");
  if (terminalCode === "RESIDUAL_BLOCKED" && (!gap.originalRequirement.evidenceRequired && !gap.originalRequirement.actionRequired && !gap.originalRequirement.namedEntityRequired)) throw invalidChoice("RESIDUAL_BLOCKED is only valid for evidence, action, or named-entity gaps");
  return {candidateId: choice.candidateId ?? null, fallbackId: choice.fallbackId ?? null, generatedResidualId: choice.generatedResidualId ?? null, terminalCode};
}

export function validateGapResolution(value, context = {}) {
  const errors = validateJsonSchema(value, GAP_SCHEMA);
  if (!Array.isArray(value?.completedVariants) || value.completedVariants.some(row => !validateQueryVariant(row).ok)) errors.push("completedVariants contains an invalid query variant");
  if (context.gap) {
    if (stable(value.originalRequirement) !== stable(context.gap.originalRequirement)) errors.push("originalRequirement differs from current gap");
    if (stable(value.protectedContext) !== stable(context.gap.protectedContext)) errors.push("protectedContext differs from current gap");
  }
  const selected = [value?.selectedCandidateId, value?.selectedFallbackId, value?.selectedGeneratedResidualId].filter(text);
  if (value?.terminalCode === "RESOLVED" && selected.length !== 1) errors.push("RESOLVED requires exactly one selected option");
  if (value?.terminalCode !== "RESOLVED" && selected.length) errors.push("terminal gap cannot contain a selected option");
  if (context.frontier) {
    try { assertCurrentGap({gapId: value.gapId, originalRequirement: value.originalRequirement, completedVariants: value.completedVariants, providersTried: value.providersTried, rejectionReasons: value.rejectionReasons, protectedContext: value.protectedContext, allowableWidening: value.allowableWidening}, context.frontier); }
    catch (error) { errors.push(error.message); }
  }
  return {ok: errors.length === 0, errors};
}

export function buildTerminalGapLedger(rows) {
  const value = {schemaVersion: "TerminalGapLedgerV1", rows: structuredClone(rows)};
  const errors = validateJsonSchema(value, TERMINAL_SCHEMA);
  if (errors.length) throw new TypeError(`terminal gap ledger is invalid: ${errors.join("; ")}`);
  return value;
}

export async function resolveGaps({gaps, frontier, opusClient, policy} = {}) {
  if (!Array.isArray(gaps) || !gaps.length) throw new TypeError("gaps must be a nonempty array");
  if (!isObject(policy) || !Array.isArray(policy.wideningSteps) || policy.wideningSteps.some(step => !APPROVED_WIDENING_STEPS.includes(step)) || !Number.isFinite(Number(policy.estimatedUsd))) throw new TypeError("P08 policy must declare only enumerated wideningSteps and a finite estimatedUsd");
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  if (!frontier || !Array.isArray(frontier.queries) || typeof frontier.recordPage !== "function") throw new TypeError("a current checkpointed provider frontier is required");
  const seenGapIds = new Set();
  const results = [];
  const deferred = [];
  // W512: fallback ladder state. Active only when the caller supplies the ladder policy (production P08 always does).
  const ladderPolicy = policy.fallbackLadder || null, ladderRows = [], ladderCandidates = {};
  let generatedLeft = Number.isInteger(policy.generatedAllowance) ? policy.generatedAllowance : 0;
  for (const gap of gaps) {
    const deferredAtStart=deferred.length;
    if (seenGapIds.has(gap?.gapId)) throw new TypeError("duplicate gapId in P08 input");
    seenGapIds.add(gap?.gapId);
    const requirementId = assertCurrentGap(gap, frontier);
    const completed = [...gap.completedVariants];
    const seenKeys = new Set(completed.map(row => row.canonicalKey));
    const providersTried = new Set(gap.providersTried);
    const rejectionReasons = [...gap.rejectionReasons];
    const discovered = [];
    const protectedContextHash=hash(gap.protectedContext);
    const budgetInputHashes={gap:`sha256:${hash({requirement:gap.originalRequirement,protectedContext:gap.protectedContext})}`};
    const budgetWorkUnitId=computeWorkUnitKey({runId:frontier.runId,stageId:"P08",unitType:"gap-widening-budget",unitId:`${gap.gapId}/${protectedContextHash}`,producerVersion:"p08-gap-v2",inputHashes:budgetInputHashes});
    let budgetCheckpoint=frontier.checkpointStore?.readCheckpoint(budgetWorkUnitId)||null;
    let wideningRounds=Number(budgetCheckpoint?.wideningRounds)||0;
    if(frontier.checkpointStore&&!budgetCheckpoint){budgetCheckpoint=frontier.checkpointStore.writeCheckpoint(budgetWorkUnitId,{runId:frontier.runId,workUnitId:budgetWorkUnitId,inputHashes:budgetInputHashes,status:"running",attempt:1,retryClass:"none",wideningRounds:0});}
    const maxRounds=Math.min(2,Number.isInteger(policy.maxWideningRounds)?policy.maxWideningRounds:2);
    // W512: walk the shot's visual-plan ladder first; the first rung with an accepted candidate ends the search.
    let ladderRow = null, ladderGenerated = null, ladderOptionRung = new Map(), skipWidening = false;
    if (ladderPolicy) {
      const walked = await walkFallbackLadder({gap, requirementId, frontier, policy: ladderPolicy, checker: frontier.checkCandidate || policy.checkCandidate, completed: [], seenKeys, providersTried, rejectionReasons});
      ladderGenerated = generatedEligibility({policy: ladderPolicy, requirement: gap.originalRequirement, allowance: generatedLeft});
      ladderRow = {gapId: gap.gapId, opportunityId: requirementId, selectedRung: null, acceptedRung: walked.acceptedRung, rungs: walked.trace, generated: ladderGenerated};
      ladderRows.push(ladderRow);
      if (walked.deferred) { deferred.push(walked.deferred); skipWidening = true; }
      else if (walked.discovered.length) {
        skipWidening = true;
        for (const row of walked.discovered) { discovered.push({candidateId: row.candidateId, providerId: row.providerId, variantId: row.variantId, rung: row.rung}); ladderOptionRung.set(row.candidateId, row.rung); }
        for (const row of walked.discovered) if (walked.candidates?.[row.candidateId]) ladderCandidates[row.candidateId] = walked.candidates[row.candidateId];
      }
    }
    for (const previous of (skipWidening ? [] : [...completed])) {
      const contract = loadProviderContract(frontier.root, previous.providerId);
      const steps = policy.wideningSteps.filter(step => gap.allowableWidening.includes(step) && contract.query?.wideningSteps?.includes(step));
      for (const step of steps) {
        if(wideningRounds>=maxRounds)break;
        let variant;
        try { variant = widenQueryVariant({previous, step, contract}); }
        catch (error) { rejectionReasons.push({code: error.code || "WIDENING_REJECTED", reason: String(error.message)}); continue; }
        if (seenKeys.has(variant.canonicalKey) || frontier.queries.some(row => row.canonicalKey === variant.canonicalKey)) { rejectionReasons.push({code: "DUPLICATE_QUERY", reason: `query variant ${variant.variantId} was already completed or present in the frontier`}); continue; }
        seenKeys.add(variant.canonicalKey);
        providersTried.add(variant.providerId);
        frontier.queries.push({...variant,requirementId,providerId:variant.providerId});
        const work = frontier.nextPageWork?.({requirementId,queryVariantId:variant.variantId});
        if (!work || work.query?.canonicalKey !== variant.canonicalKey || !work.adapter?.fn) { rejectionReasons.push({code: "CAPABILITY_UNAVAILABLE", reason: `provider ${variant.providerId} has no ready checkpointed query work`}); continue; }
        let stage="provider";
        try {
          if(frontier.checkpointStore)budgetCheckpoint=frontier.checkpointStore.writeCheckpoint(budgetWorkUnitId,{...budgetCheckpoint,pendingVariantKeys:[...(budgetCheckpoint.pendingVariantKeys||[]),variant.canonicalKey],status:"running",retryClass:"none"});
          const options = {filters: Object.fromEntries(variant.filters.map(row => [row.name, row.value])), cursor: variant.cursor, queryVariant: variant};
          const search = work.adapter.fn;
          const response = search.length === 2 ? await search(variant.query, options) : await search(variant.providerId, variant.query, options);
          const checkpoint = frontier.recordPage(work, response);
          const candidateIds = checkpoint?.pageResponse?.candidateIds;
          if (!Array.isArray(candidateIds)) throw Object.assign(new Error("provider checkpoint is missing normalized candidate IDs"), {code: "PROVIDER_SHAPE_ERROR"});
          for (const candidate of checkpoint.pageResponse.candidates||[]) frontier.recordCandidate(work,candidate);
          const finalCheckpoint=frontier.checkpointStore?.readCheckpoint(work.workUnitId)||checkpoint;
          if(finalCheckpoint.status==="deferred"||finalCheckpoint.pageEntry?.status==="deferred")throw Object.assign(new Error("widened provider page is deferred"),{code:"TRANSPORT_FAILURE"});
          if(finalCheckpoint.status==="running"||finalCheckpoint.pageEntry?.status==="running")throw Object.assign(new Error("widened provider page is incomplete"),{code:"TRANSPORT_FAILURE"});
          completed.push(variant);wideningRounds++;
          if(frontier.checkpointStore)budgetCheckpoint=frontier.checkpointStore.writeCheckpoint(budgetWorkUnitId,{...budgetCheckpoint,pendingVariantKeys:(budgetCheckpoint.pendingVariantKeys||[]).filter(key=>key!==variant.canonicalKey),wideningRounds,status:"running",retryClass:"none"});
          stage="checker";
          for (const candidate of checkpoint.pageResponse.candidates||[]) {
            const checker=frontier.checkCandidate||policy.checkCandidate;
            if(typeof checker!=="function") { rejectionReasons.push({code:"P05_CHECK_REQUIRED",reason:`candidate ${candidate.candidateId} is not an editorial option until P05 checks it`});continue; }
            const checked=await checkOneCandidate({checker,candidate,requirement:gap.originalRequirement,variant,rejectionReasons});
            if(checked===true||checked?.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&checked.checks?.every(row=>["PASS","NOT_APPLICABLE"].includes(row.status)))discovered.push({candidateId:candidate.candidateId,providerId:variant.providerId,variantId:variant.variantId});
          }
          if (!candidateIds.length) rejectionReasons.push({code: "NO_COVERAGE", reason: `provider ${variant.providerId} returned no candidates for ${variant.variantId}`});
        } catch (error) {
          if(stage==="checker"&&isEngineDefect(error))throw error;
          if(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED"].includes(error.code)){frontier.deferFrontier?.(work,error);deferred.push({gapId:gap.gapId,requirementId,providerId:variant.providerId,variantId:variant.variantId,code:error.code,nextEligibleAt:error.nextEligibleAt||null});}
          else rejectionReasons.push({code: error.code || "PROVIDER_SHAPE_ERROR", reason: String(error.message || "provider request failed")});
          if(deferred.length>deferredAtStart)break;
        }
      }
      if(deferred.length>deferredAtStart||wideningRounds>=maxRounds)break;
    }
    if(deferred.length>deferredAtStart)continue;
    let budgetReservationId;
    try { budgetReservationId = opusClient?.managedEditorialBudget?null:reserveBudget(policy.opusBudget, policy); }
    catch (error) {
      results.push(makeResolution(gap, completed, [...providersTried], rejectionReasons, {terminalCode: "QUOTA_EXHAUSTED", selected: null, decision: null, requestId: null, budgetReservationId: null}));
      continue;
    }
    const offeredGenerated = ladderPolicy ? (ladderGenerated.eligible && discovered.length===0 ? policy.generatedResidualIds || [] : []) : policy.generatedResidualIds || [];
    const choicePolicy = ladderPolicy ? {...policy, generatedResidualIds: offeredGenerated} : policy;
    const requestId = `p08-${hash({gapId: gap.gapId, variants: completed.map(row => row.canonicalKey), options: discovered, ...(ladderPolicy ? {generated: offeredGenerated} : {})}).slice(0, 24)}`;
    const systemText = [
      "Resolve this current visual gap using only the compact enumerated options below.",
      "Return strict JSON: {candidateId?,fallbackId?,generatedResidualId?,terminalCode}. Never invent evidence, action, entity, candidate, fallback, or residual IDs.",
      "Choose a candidateId only from provider options; fallbackId only from qualifiedFallbackIds; generatedResidualId only from generatedResidualIds. Use terminalCode NO_COVERAGE when unresolved. Evidence, action, and named-entity requirements cannot use generated residuals.",
    ].join("\n");
    const userText=JSON.stringify({gapId:gap.gapId,requirement:gap.originalRequirement,options:discovered,qualifiedFallbackIds:policy.qualifiedFallbackIds||[],generatedResiduals:(policy.generatedResidualOptions||[]).filter(row=>offeredGenerated.includes(row.generatedResidualId)),generatedResidualIds:offeredGenerated,rejectionReasons,protectedContext:gap.protectedContext,completedVariants:completed});
    let response;
    try {
      const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
      response = await call({task:TASK,...(!opusClient?.managedEditorialBudget?{provider:PROVIDER,model:MODEL,budgetReservation:{reservationId:budgetReservationId,estimatedUsd:Number(policy.estimatedUsd)}}:{}),options:discovered,systemText,userText,jsonMode:true,requestedOutputTokens:Number(policy.maxOutputTokens||3000),reasoningEffort:"high",reuseProjection:{systemText,userPayload:{gap:gap.originalRequirement,options:discovered,qualifiedFallbackIds:policy.qualifiedFallbackIds||[],generatedResiduals:(policy.generatedResidualOptions||[]).filter(row=>offeredGenerated.includes(row.generatedResidualId)),generatedResidualIds:offeredGenerated,rejectionReasons,protectedContext:gap.protectedContext,completedVariants:completed},responseContract:{jsonMode:true,requestedOutputTokens:Number(policy.maxOutputTokens||3000)}}});
    } catch (error) {
      if(error?.code==="QUOTA_EXHAUSTED"||error?.errorClass==="QUOTA_EXHAUSTED") {results.push(makeResolution(gap,completed,[...providersTried],rejectionReasons,{terminalCode:"QUOTA_EXHAUSTED",selected:null,decision:null,requestId,budgetReservationId:null}));continue;}if(!opusClient?.managedEditorialBudget){results.push(makeResolution(gap,completed,[...providersTried],rejectionReasons,{terminalCode:"PAUSED_OPUS_UNAVAILABLE",selected:null,decision:null,requestId,budgetReservationId}));continue;}if(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","CAPABILITY_UNAVAILABLE"].includes(error?.code)){deferred.push({gapId:gap.gapId,requirementId,code:error.code,nextEligibleAt:error.nextEligibleAt||null});continue;}throw error;
    }
    if (response?.errorClass || response?.error || response?.transportStatus&&response.transportStatus!=="complete") {
      const code = String(response.errorClass || "AUTH_UNAVAILABLE").toUpperCase();if(code==="QUOTA_EXHAUSTED"){results.push(makeResolution(gap,completed,[...providersTried],rejectionReasons,{terminalCode:"QUOTA_EXHAUSTED",selected:null,decision:null,requestId,budgetReservationId:null}));continue;}if(opusClient?.managedEditorialBudget&&["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","CAPABILITY_UNAVAILABLE"].includes(code)){deferred.push({gapId:gap.gapId,requirementId,code,nextEligibleAt:response.nextEligibleAt||null});continue;}throw Object.assign(new Error("P08 editorial transport failed"),{code});
    }
    if(response?.routeEvidence){if(response.routeEvidence.taskName!==TASK||![["claude-local","claude-opus-5-5"],["codex-subscription","gpt-6-astra"],["codex-subscription","gpt-6-sol"]].some(([p,m])=>p===response.provider&&m===response.model))throw new TypeError("P08 decision has invalid configured editorial route evidence");}else if ((response?.provider || response?.authoredBy?.provider) !== PROVIDER || (response?.model || response?.authoredBy?.model) !== MODEL) throw new TypeError("P08 decision did not come from the configured production Opus route");
    const responseRequestId=response?.requestId||response?.authoredBy?.requestId;
    if(!text(responseRequestId))throw new TypeError("P08 decision is missing its authentic request identity");
    const decision = parseJson(response);
    const receipt = {provider: response.provider||PROVIDER, model: response.model||MODEL, requestId: responseRequestId, budgetReservationId:response?.budgetReservationId||budgetReservationId,...(response?.routeEvidence?{routeEvidence:response.routeEvidence}:{}), decisionHash: hash(decision ?? null)};
    let selected;
    try { selected = validateChoice(decision, discovered.map(row => row.candidateId), gap, choicePolicy); }
    catch (error) {
      if (!error?.invalidChoice || !optionalGap(gap)) throw error;
      rejectionReasons.push({code: "EDITORIAL_CHOICE_INVALID", reason: String(error.message).slice(0, 300)});
      results.push(makeResolution(gap, completed, [...providersTried], rejectionReasons, {terminalCode: "NO_COVERAGE", selected: null, decision: receipt, requestId, budgetReservationId}));
      continue;
    }
    if (ladderRow) {
      ladderRow.selectedRung = selected.candidateId ? ladderOptionRung.get(selected.candidateId) || "widening" : selected.generatedResidualId ? "generated" : selected.fallbackId ? "fallback" : null;
      if (selected.generatedResidualId) generatedLeft--;
    }
    results.push(makeResolution(gap, completed, [...providersTried], rejectionReasons, {terminalCode: selected.terminalCode, selected, decision: receipt, requestId, budgetReservationId}));
  }
  const terminalLedger = buildTerminalGapLedger(results.filter(row => row.terminalCode !== "RESOLVED"));
  return {resolutions: results, terminalLedger, deferred, ladder: ladderRows, ladderCandidates};
}

export async function checkpointGap({context,gap,frontier,opusClient,policy,resolver,queryLedger}){
  const semantic={gap,queryLedger,policy:{wideningSteps:policy.wideningSteps,estimatedUsd:policy.estimatedUsd,maxOutputTokens:policy.maxOutputTokens,zeroCostGeneration:policy.zeroCostGeneration,fallbackLadder:policy.fallbackLadder||null,generatedAllowance:policy.generatedAllowance??null,generatedResidualIds:policy.generatedResidualIds||[],generatedResidualOptions:policy.generatedResidualOptions||[]},ladderImplementation:hash(fs.readFileSync(new URL("./lib/fallback_ladder.mjs",import.meta.url))),editorial:context.policy?.editorialModelOptions||null,providerRegistry:context.runConfig?.inputHashes?.["build/config/provider_registry.json"]||null,implementationHash:hash(fs.readFileSync(new URL(import.meta.url))),runId:context.runId};
  const identity=hash(stable(semantic)),store=context.retryStore||openStageRetryStore({root:context.root});
  const artifact={relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/selection/gap_units/${identity}.json`,schemaName:"P08GapUnitV1"};
  const args={store,workUnitId:`${context.episode}:P08:gap:${identity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{gap:`sha256:${hash(stable(gap))}`,queryLedger:`sha256:${hash(stable(queryLedger))}`},dependencyIdentities:{policy:`sha256:${hash(stable(semantic.policy))}`,editorial:`sha256:${hash(stable(semantic.editorial))}`,runId:context.runId},artifact};
  // Only a complete editorial decision is reusable. Deferred work is retained as
  // evidence under a unique attempt key, so the next eligible attempt can retry.
  const prior=store.readWorkUnit(args.workUnitId);
  if(prior){const unit=await reuseOrCreateWorkUnit({...args,produce:async()=>{throw new Error("completed P08 work unit unexpectedly required production");}});return JSON.parse(unit.outputBytes.toString("utf8"));}
  const result=await resolver({gaps:[gap],frontier,opusClient,policy});
  const paused=result.resolutions.some(row=>["QUOTA_EXHAUSTED","PAUSED_EDITORIAL_UNAVAILABLE","PAUSED_OPUS_UNAVAILABLE"].includes(row.terminalCode));
  if(result.deferred.length||paused){const attempt=hash(`${identity}:${crypto.randomUUID()}`),deferredArtifact={relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/selection/gap_units/deferred-${attempt}.json`,schemaName:"P08DeferredGapV1"};await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P08:deferred:${attempt}`,inputIdentityHash:`sha256:${identity}`,inputHashes:args.inputHashes,dependencyIdentities:args.dependencyIdentities,artifact:deferredArtifact,produce:async()=>({bytes:JSON.stringify({status:"DEFERRED",cause:result.deferred[0]||{code:result.resolutions[0]?.terminalCode},gapId:gap.gapId})})});return result;}
  const unit=await reuseOrCreateWorkUnit({...args,produce:async()=>({bytes:JSON.stringify(result)})});return JSON.parse(unit.outputBytes.toString("utf8"));
}

/** W515: the one place a P08-style provider frontier, P05 pair checker and ladder policy are assembled (shared with the P12 repair seams and the P08 replacement flags). */
export async function buildP08FrontierKit({context,requirements,route=null}={}){
  const resolvedRoute=route||context.services?.pRouteClients||createPRouteClients({context});
  // User 2026-10-12: stock libraries are always available to fill gaps the storyboard still has.
  const acquisition=await adaptS12ProviderFrontier({context,requirements,fillProviders:true,openOnly:true});
  const frontier=acquisition.frontier;
  // W512: every uncovered shot walks the fallback ladder; candidates go through the cached P05 pair checks.
  const ladderPolicy=loadFallbackLadderPolicy(context.root),checkPair=context.services?.p08CandidateCheck||(async({candidate,requirement})=>(await import("./p05_checks.mjs")).checkpointPair({...context,stageId:"P05"},{candidate,requirement},null));
  const checkCandidate=async({candidate,requirement})=>{const unit=await checkPair({candidate,requirement});if(unit?.status!=="COMPLETE")throw Object.assign(new Error("P08 ladder candidate check is deferred"),{code:unit?.cause?.code||"TRANSPORT_FAILURE",nextEligibleAt:unit?.cause?.nextEligibleAt||null});return unit.reviewed.check;};
  const policy={wideningSteps:[],estimatedUsd:0,maxOutputTokens:2000,opusBudget:resolvedRoute.opusBudget,zeroCostGeneration:false,fallbackLadder:ladderPolicy,checkCandidate};
  const imageTreatments=resolveEnabledTreatments(context.root,context.profile).treatments.filter(item=>item.kind==="catalog-generic"&&(item.assetClasses||[]).some(value=>/^(?:image|still|photo|archival-image|archival-still)$/i.test(String(value||"").trim())));
  const catalogOptionsByOpportunity={};
  for(const requirement of requirements||[]){
    const ranked=rankCatalogTreatmentsForBeat({root:context.root,beat:requirement,catalogTreatments:imageTreatments,profile:context.profile,history:{},topK:24});
    catalogOptionsByOpportunity[requirement.opportunityId]=ranked.items.map(row=>({...row,qualified:true}));
  }
  const generatedWorkOrderInputs=prepareP08GeneratedIllustrationWorkOrderInputs({context,requirements,catalogOptionsByOpportunity});
  const generatedResidualOptions=Object.entries(generatedWorkOrderInputs).map(([generatedResidualId,row])=>({generatedResidualId,opportunityId:row.opportunityId,beatId:row.beatId,visualLabel:row.visualLabel,treatmentId:row.treatmentId,catalogItemId:row.catalogItemId,catalogTreatmentDescription:row.catalogTreatmentDescription}));
  return {route,frontier,ladderPolicy,checkPair,checkCandidate,generatedWorkOrderInputs,generatedResidualOptions,policy:{...policy,generatedWorkOrderInputs,generatedResidualOptions}};
}

/** W515: the selection closure over the exact P08 allocation, overlays, review, selected assets and census (shared with the P12 repair re-commit). */
export function buildP08Closure({context,allocation,overlays,review,manifest,census}={}){
  return {schemaVersion:"PSelectionClosureV1",episodeId:context.episode,runId:context.runId,allocationHash:hash(allocation),overlayHash:hash(overlays),reviewHash:hash(review),assetsHash:hash(manifest),censusHash:census.censusHash,closed:true};
}

/** W515: the current gap row for one P03 requirement (completed query variants come from the P04 query ledger). */
export function buildP08Gap({opportunity,reason,code="P07_OPTIONAL_OMISSION",queryLedger,frontier}={}){
  const completedIds=new Set((queryLedger||[]).filter(row=>row.requirementId===opportunity.opportunityId&&["completed","complete"].includes(String(row.status||"").toLowerCase())).map(row=>row.queryVariantId));
  // Frontier rows carry their resolved wire request; the gap records the QueryVariantV1 itself.
  const completedVariants=frontier.queries.filter(row=>row.requirementId===opportunity.opportunityId&&completedIds.has(row.variantId)).map(({resolvedRequest,...variant})=>variant);
  return {gapId:`gap-${opportunity.opportunityId}`,originalRequirement:opportunity,completedVariants,providersTried:[...new Set(completedVariants.map(row=>row.providerId))].sort(),rejectionReasons:[{code,reason}],protectedContext:opportunity.inventoryQuery?.protectedContext,allowableWidening:opportunity.allowableWidening||[]};
}

export async function produceP08(context){
  let allocation=readPArtifact({context,stageId:"P07",role:"allocation",schema:"StoryboardAllocationV1"});
  const p07Allocation=allocation,p07Overlays=readPArtifact({context,stageId:"P07",role:"overlays",schema:"OverlayResolutionV1"});let overlays=p07Overlays;
  const review=readPArtifact({context,stageId:"P07",role:"review",schema:"PIndependentReviewV1"});
  const optional=readPArtifact({context,stageId:"P07",role:"optional-gaps",schema:"PGapSetV1"});
  let resolutions=[];let p08Review=null;let ladderLedger=null,ladderSource=null,generatedIllustrationWorkOrderInputs={};
  if(optional.items.length){
    const opportunitySet=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"});
    const queryLedger=readPArtifact({context,stageId:"P05",role:"query-ledger",schema:"PipelineArtifactSetV1"}).items;
    // Only the gap requirements are opened for the ladder search; covered shots are never searched again.
    const gapIds=new Set(optional.items.map(item=>item.opportunityId));
    const {route,frontier,ladderPolicy,checkPair,generatedWorkOrderInputs,generatedResidualOptions,policy}=await buildP08FrontierKit({context,requirements:opportunitySet.items.filter(row=>gapIds.has(row.opportunityId))});
    generatedIllustrationWorkOrderInputs=generatedWorkOrderInputs;
    const gaps=optional.items.map(item=>{
      const originalRequirement=opportunitySet.items.find(row=>row.opportunityId===item.opportunityId);
      if(!originalRequirement||item.eligibility==="REQUIRED_LADDER"&&JSON.stringify(item.requirement)!==JSON.stringify(originalRequirement))throw Object.assign(new Error(`P08 gap ${item.opportunityId} is absent from or differs from current P03 requirements`),{code:"STALE_CHECKPOINT"});
      return buildP08Gap({opportunity:originalRequirement,reason:item.reason,queryLedger,frontier});
    });
    const totalShots=opportunitySet.items.filter(row=>row.kind==="base").length;
    const resolver=context.services?.p08ResolveGaps||resolveGaps;
    const resolved={resolutions:[],deferred:[]},ladderRows=[],ladderCandidates={};let generatedUsed=0;
    for(const gap of gaps){const opportunityId=gap.originalRequirement.opportunityId,generatedOptions=generatedResidualOptions.filter(row=>row.opportunityId===opportunityId),generatedIds=generatedOptions.map(row=>row.generatedResidualId),gapPolicy={...policy,generatedResidualIds:generatedIds,generatedResidualOptions:generatedOptions,generatedAllowance:generatedAllowance({policy:ladderPolicy,totalShots,alreadyGenerated:generatedUsed})};const unit=await checkpointGap({context,gap,frontier,opusClient:route.opusClient,policy:gapPolicy,resolver,queryLedger});resolved.resolutions.push(...unit.resolutions);resolved.deferred.push(...unit.deferred);ladderRows.push(...(unit.ladder||[]));Object.assign(ladderCandidates,unit.ladderCandidates||{});generatedUsed+=unit.resolutions.filter(row=>row.selectedGeneratedResidualId).length;}
    ladderLedger=buildFallbackLadderLedger({episodeId:context.episode,runId:context.runId,policy:ladderPolicy,rows:ladderRows});
    if(resolved.deferred.length)throw Object.assign(new Error("P08 bounded gap resolution deferred on current provider work"),{code:resolved.deferred[0].code||"TRANSPORT_FAILURE",nextEligibleAt:resolved.deferred[0].nextEligibleAt});
    resolutions=resolved.resolutions;
    const paused=resolutions.find(row=>["QUOTA_EXHAUSTED","PAUSED_EDITORIAL_UNAVAILABLE","PAUSED_OPUS_UNAVAILABLE"].includes(row.terminalCode));if(paused)throw Object.assign(new Error("P08 editorial decision is paused; no terminal selection may be committed"),{code:paused.terminalCode==="QUOTA_EXHAUSTED"?"QUOTA_EXHAUSTED":"AUTH_UNAVAILABLE",action:"DEFER"});
    if(resolutions.some(row=>row.terminalCode==="RESOLVED"&&row.selectedCandidateId)){
      let inventorySummary=readPArtifact({context,stageId:"P06",role:"inventory-summary",schema:"InventorySummaryV1"});
      const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
      let pickMaterializations=readPArtifact({context,stageId:"P06",role:"source-materializations",schema:"AssetMaterializationManifestV1"});
      const ladderPicks=resolutions.filter(row=>row.terminalCode==="RESOLVED"&&ladderCandidates[row.selectedCandidateId]);
      if(ladderPicks.length){const evidence=await ladderPickEvidence({context,picks:ladderPicks,ladderCandidates,checkPair,opportunities:opportunitySet.items,dataValues:readPArtifact({context,stageId:"P04",role:"data-values",schema:"DataValueSetV1"}),sourceMaterializations:pickMaterializations,inventorySummary});pickMaterializations=evidence.sourceMaterializations;inventorySummary=evidence.inventorySummary;ladderSource=pickMaterializations;resolutions=closeDroppedPicks(resolutions,evidence.dropped);}
      // W583: a widened pick the reviewer fails closes only that optional gap; the surviving picks are applied.
      const candidateResolutions=resolutions.filter(row=>row.terminalCode==="RESOLVED"&&row.selectedCandidateId),reviewed=await reviewWidenedPicksDroppingFailures({context,allocation,resolutions:candidateResolutions,sourceMaterializations:pickMaterializations,lunaClient:route.lunaClient});
      const reviewedById=new Map(reviewed.resolutions.map(row=>[row.gapId,row]));resolutions=resolutions.map(row=>reviewedById.get(row.gapId)||row);p08Review=reviewed.review;
      if(p08Review)allocation=applyReviewedWidenedPicks({root:context.root,profile:context.profile,treatmentRanking:readPArtifact({context,stageId:"P07",role:"treatment-ranking",schema:"TreatmentRankingV1"}),allocation,resolutions:reviewed.resolutions,opportunities:opportunitySet.items,alignment,inventorySummary,sourceMaterializations:pickMaterializations});
    }
    assertRequiredGapResolutions({slots:optional.items,resolutions,ladderRows,requirements:opportunitySet.items,workOrderInputs:generatedWorkOrderInputs});
  }
  // W515: media P10 flagged as an un-removable overlay (replacement flags / earlier automatic reopens of this run) is replaced here, never shipped.
  const flaggedIds=flaggedCandidateIds({root:context.root,episode:context.episode,runId:context.runId});
  if(flaggedIds.size){
    const {replaceFlaggedMedia,loadReplacementInputs}=await import("./lib/p08_beat_replacement.mjs"),inputs=loadReplacementInputs(context);
    const reasons=new Map((readReplacementFlags({root:context.root,episode:context.episode,runId:context.runId})?.findings||[]).map(row=>[row.candidateId,row.reason]));
    const replaced=await replaceFlaggedMedia({context,allocation,overlays,inputs,flaggedCandidateIds:[...flaggedIds],reasons,sourceMaterializations:ladderSource||inputs.sourceMaterializations,inventorySummary:inputs.inventorySummary});
    allocation=replaced.allocation;if(replaced.replaced.length)ladderSource=replaced.sourceMaterializations;
  }
  // P07 overlays may sit on ladder-pending shots; rebind them to the filled allocation (fails if any overlay lost its base row).
  try{overlays=rebindOverlayResolution(p07Overlays,{fromAllocation:p07Allocation,toAllocation:allocation});}catch(error){throw Object.assign(new Error(`P08 overlays cannot be rebound to the filled allocation: ${error.message}`),{code:"COVERAGE_BLOCK"});}
  const source=ladderSource||readPArtifact({context,stageId:"P06",role:"source-materializations",schema:"AssetMaterializationManifestV1"});
  const overlayOptions=readPArtifact({context,stageId:"P06",role:"overlay-options",schema:"POverlayOptionSetV1"});
  if(overlayOptions?.schemaVersion!=="POverlayOptionSetV1"||!Array.isArray(overlayOptions.items))throw Object.assign(new Error("P08 requires the current checked P06 overlay option set"),{code:"SCHEMA_MISMATCH"});
  const overlayRequirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const selectedOverlayOptions=new Map(overlayOptions.items.filter(row=>(overlays.overlays||[]).some(item=>item.optionId===row.optionId)).map(row=>[row.optionId,row]));
  if(selectedOverlayOptions.size!==(overlays.overlays||[]).length)throw Object.assign(new Error("P08 overlay selection lacks a unique P06 checked source lineage row"),{code:"STALE_CHECKPOINT"});
  const sourceByCandidate=new Map((source.assets||[]).map(row=>[row.candidateId,row]));
  for(const overlay of overlays.overlays||[]){
    const option=selectedOverlayOptions.get(overlay.optionId),sourceCandidate=option?.candidateId,material=sourceByCandidate.get(overlay.selectedCandidateId),requirement=overlayRequirements.find(row=>row.opportunityId===option?.requirementId);
    if(!option||!requirement||requirement.beatId!==overlay.beatId||!option.sourceRef||sourceCandidate!==overlay.selectedCandidateId||! /^[a-f0-9]{64}$/.test(option.sourceContentSha256||"")||! /^[a-f0-9]{64}$/.test(option.pairViewSha256||"")||!option.rightsRef||!option.materializationRef||!option.checkRef||!material||material.sourceHash!==option.sourceContentSha256)throw Object.assign(new Error(`P08 overlay ${overlay.optionId} does not bind the current checked source, rights, preview, materialization and check lineage`),{code:"RIGHTS_BLOCK"});
  }
  const manifest=adaptS16SelectedAssets({context,allocation,overlays,sourceManifest:source});
  const terminal=buildTerminalGapLedger([]);
  const census=typeof context.services.selectedCensus==="function"?await context.services.selectedCensus({context,allocation,overlays,assets:manifest}):adaptS18SelectedCensus({context,allocation,overlays,assets:manifest});
  const closure=buildP08Closure({context,allocation,overlays,review:p08Review||review,manifest,census});
  const serviceWorkOrderInputs=context.services?.p08TransparentImageWorkOrderInputs||{};
  if(Object.keys(generatedIllustrationWorkOrderInputs).some(id=>Object.hasOwn(serviceWorkOrderInputs,id)))throw Object.assign(new Error("P08 generated illustration work-order identity collides with a supplied image residual"),{code:"STALE_CHECKPOINT"});
  const allWorkOrderInputs={...serviceWorkOrderInputs,...generatedIllustrationWorkOrderInputs};
  await syncP08TransparentImageWorkOrders({context,resolutions,workOrderInputs:allWorkOrderInputs});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/selection`;
  const generatedIllustrationCount=countP08GeneratedIllustrations(resolutions,allWorkOrderInputs);
  return {outputs:[{role:"gap-resolutions",relativePath:`${base}/gap_resolutions.json`,payload:{schemaVersion:"PGapResolutionSetV1",episodeId:context.episode,runId:context.runId,items:resolutions,generatedIllustrationCount},schema:"PGapResolutionSetV1"},{role:"terminal-gaps",relativePath:`${base}/terminal_gaps.json`,payload:terminal,schema:"TerminalGapLedgerV1"},{role:"closure",relativePath:`${base}/closure.json`,payload:closure,schema:"PSelectionClosureV1"},{role:"allocation",relativePath:`${base}/allocation.json`,payload:allocation,schema:"StoryboardAllocationV1"},{role:"overlays",relativePath:`${base}/overlays.json`,payload:overlays,schema:"OverlayResolutionV1"},{role:"review",relativePath:`${base}/review.json`,payload:p08Review||review,schema:"PIndependentReviewV1"},{role:"assets",relativePath:`${base}/assets.json`,payload:manifest,schema:"AssetMaterializationManifestV1"},{role:"census",relativePath:`${base}/census.json`,payload:census,schema:"SelectedMediaCensusV3"},...(ladderLedger?[{role:"fallback-ladder",relativePath:`${base}/fallback_ladder.json`,payload:ladderLedger,schema:"FallbackLadderLedgerV1"}]:[])],workUnits:[]};
}
export function assertRequiredGapResolutions({slots=[],resolutions=[],ladderRows=[],requirements=[],workOrderInputs={}}={}){
  for(const item of slots){const requirement=requirements.find(row=>row.opportunityId===item.opportunityId),resolution=resolutions.find(row=>row.originalRequirement?.opportunityId===item.opportunityId),hasCandidate=resolution?.terminalCode==="RESOLVED"&&text(resolution.selectedCandidateId),generatedInput=workOrderInputs?.[resolution?.selectedGeneratedResidualId];const hasGenerated=resolution?.terminalCode==="RESOLVED"&&Boolean(resolution.selectedGeneratedResidualId)&&generatedInput?.visualFill===true&&generatedInput?.visualLabel==="illustration"&&generatedInput?.claimsRealPhoto===false&&String(generatedInput?.treatmentId||"").startsWith("catalog:")&&text(generatedInput?.catalogItemId);if(!hasCandidate&&!hasGenerated){const trace=ladderRows.find(row=>row.opportunityId===item.opportunityId)?.rungs||[];throw Object.assign(new Error(`P08 gap ${item.opportunityId} would end with no bound visual fill: ${JSON.stringify({terminalCode:resolution?.terminalCode||null,rejections:resolution?.rejectionReasons||[],rungs:trace.map(row=>({rung:row.rung,status:row.status}))})}`),{code:"COVERAGE_BLOCK",gapId:item.opportunityId,rungs:trace,rejectionReasons:resolution?.rejectionReasons||[]});}if(item.eligibility!=="REQUIRED_LADDER"&&requirement?.requiredness!=="optional")throw Object.assign(new Error(`P08 cannot omit non-optional requirement ${item.opportunityId}`),{code:"COVERAGE_BLOCK"});}
}

function mergePickAsset(assets,incoming){
  const same=assets.filter(row=>row.candidateId===incoming.candidateId);
  for(const row of same)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||ladderSha(row.recipe)!==ladderSha(incoming.recipe))throw Object.assign(new Error(`ladder candidate ${incoming.candidateId} has conflicting content, rights, or recipe identity`),{code:"STALE_CHECKPOINT"});
  if(!same.length)assets.push(incoming);
}
/**
 * A ladder pick is a candidate P06 never saw. Re-read its cached P05 pair check, merge its materialization into the source
 * manifest and derive its usable row with the same inventory builder P06 uses, so downstream stages treat it exactly like
 * an original pick. Anything that cannot be proven usable fails closed.
 */
export async function ladderPickEvidence({context,picks,ladderCandidates,checkPair,opportunities,dataValues,sourceMaterializations,inventorySummary}={}){
  const assets=structuredClone(sourceMaterializations?.assets||[]),usable=[...(inventorySummary?.usable||[])],dropped=[];
  for(const pick of picks){
    const candidate=ladderCandidates[pick.selectedCandidateId],opportunityId=pick.originalRequirement?.opportunityId,requirement=opportunities.find(row=>row.opportunityId===opportunityId);
    if(!candidate||!requirement)throw Object.assign(new Error(`P08 ladder pick ${pick.gapId} lacks its candidate or current requirement`),{code:"COVERAGE_BLOCK"});
    // W583: an OPTIONAL gap whose pick has unusable content (PROVIDER_CONTENT_*) or no usable evidence drops only that pick (the
    // caller closes it as NO_COVERAGE); a transport deferral still retries with a classifier code; required gaps fail as before.
    const optional=requirement.requiredness==="optional";
    const unit=await checkPair({candidate,requirement});
    if(unit?.status!=="COMPLETE"){
      const code=unit?.cause?.code||"TRANSPORT_FAILURE",content=/^PROVIDER_CONTENT_/.test(code);
      if(optional&&content){dropped.push({gapId:pick.gapId,code,reason:`ladder pick ${candidate.candidateId} closed by its P05 pair check: ${code}`});continue;}
      throw Object.assign(new Error(`P08 ladder pick ${pick.gapId} pair check is not complete`),{code:content||PICK_DEFERRAL_CODES.has(code)?code:"TRANSPORT_FAILURE",...(unit?.cause?.nextEligibleAt?{nextEligibleAt:unit.cause.nextEligibleAt}:{})});
    }
    const reviewed=unit.reviewed;
    const measured=reviewed.checkedCandidate?{...candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates}:candidate;
    const check=structuredClone(reviewed.check);check.candidateHash=ladderSha(measured);if(check.checkedPair?.check)check.checkedPair.check.candidateHash=check.candidateHash;
    const rows=buildInventorySummary({candidates:[measured],checks:[check],opportunities:[requirement],capabilitySnapshot:context.capabilitySnapshot,checkContexts:[reviewed.checkContext],dataValues}).usable.filter(row=>row.candidateId===candidate.candidateId&&row.opportunityId===requirement.opportunityId);
    if(!rows.length){if(optional){dropped.push({gapId:pick.gapId,code:"NO_USABLE_EVIDENCE",reason:`ladder pick ${candidate.candidateId} has no usable evidence after the P05 pair checks`});continue;}throw Object.assign(new Error(`P08 ladder pick ${candidate.candidateId} has no usable evidence after the P05 pair checks`),{code:"COVERAGE_BLOCK"});}
    if(reviewed.materialization?.asset)mergePickAsset(assets,reviewed.materialization.asset);
    for(const row of rows)if(!usable.some(item=>item.candidateId===row.candidateId&&item.opportunityId===row.opportunityId))usable.push(row);
  }
  return {sourceMaterializations:{...sourceMaterializations,assets},inventorySummary:{...inventorySummary,usable},dropped};
}
const PICK_DEFERRAL_CODES=new Set(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED","CAPABILITY_UNAVAILABLE"]);
/** W583: close the dropped picks of optional gaps as NO_COVERAGE; a dropped pick of a required gap is still a QA_BLOCK. */
export function closeDroppedPicks(resolutions,dropped){
  const byGap=new Map((dropped||[]).map(row=>[row.gapId,row]));
  return resolutions.map(row=>{const drop=row.terminalCode==="RESOLVED"&&byGap.get(row.gapId);if(!drop)return row;const closed=closeOptionalPick(row,drop);if(!closed)throw Object.assign(new Error(`P08 pick ${row.gapId} failed (${drop.code}) and its gap is not optional`),{code:"QA_BLOCK"});return closed;});
}

export async function reviewP08WidenedPicks({context,allocation,resolutions,sourceMaterializations,lunaClient}={}){
  const resolved=(resolutions||[]).filter(row=>row.terminalCode==="RESOLVED");
  if(!resolved.length)throw Object.assign(new Error("P08 widened-pick review requires resolved rows"),{code:"QA_BLOCK"});
  const expectedGapIds=resolved.map(row=>row.gapId).sort(),candidateIds=resolved.map(row=>row.selectedCandidateId).filter(Boolean),materializations=(sourceMaterializations?.assets||[]).filter(row=>candidateIds.includes(row.candidateId));
  // W583: the reviewer also names the failing picks (failedGapIds) so one FAIL drops only those picks, not every widened gap.
  const decisionProperties={verdict:{enum:["PASS","FAIL"]},findings:{type:"array",maxItems:20,items:{type:"string",maxLength:500}},gapIds:{type:"array",items:{type:"string"}},failedGapIds:{type:"array",items:{type:"string"}}};
  const response=await lunaClient.complete({task:"p08-independent-review",systemText:"Independently review only the supplied P08 widened-pick resolutions against the current allocation, the original requirement, its protected context and the selected candidate's P06 checked materialization. Return strict JSON verdict PASS or FAIL, bounded findings, the exact gapIds reviewed, and failedGapIds naming exactly the gapIds whose pick fails (empty when the verdict is PASS). Do not include reviewer, model, session, request, response or usage provenance.",userText:JSON.stringify({episodeId:context.episode,runId:context.runId,allocationHash:`sha256:${hash(JSON.stringify(allocation))}`,resolutions:resolved,expectedGapIds,materializations}),jsonMode:true,responseJsonSchema:{type:"object",additionalProperties:false,required:["verdict","findings","gapIds","failedGapIds"],properties:decisionProperties},requestedOutputTokens:8000,reasoningEffort:"high"});
  if(response?.transportStatus&&response.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error("P08 widened-pick review transport failed"),{code:response.code||response.errorClass||"AUTH_UNAVAILABLE"});
  const decision=parsePModelJson(response,{root:context.root,taskName:"p08-independent-review"}).value,decisionErrors=validateJsonSchema(decision,{type:"object",additionalProperties:false,required:["verdict","findings","gapIds"],properties:decisionProperties}),receipt=response.routeEvidence,check=validateLunaReceipt(receipt,{context,taskName:"p08-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});
  if(decisionErrors.length)throw Object.assign(new Error(`P08 reviewer response is malformed: ${decisionErrors.join("; ")}`),{code:"QA_BLOCK"});
  if(!check.ok)throw Object.assign(new Error(check.reason),{code:"QA_BLOCK"});
  if(JSON.stringify([...(decision.gapIds||[])].sort())!==JSON.stringify(expectedGapIds))throw Object.assign(new Error("P08 reviewer did not attest every exact widened-pick gap"),{code:"QA_BLOCK"});
  const producer=editorialProducerIdentity(resolved[0].opusDecisionReceipt);if(!producer.sessionId||receipt.sessionId===producer.sessionId)throw Object.assign(new Error("P08 widened-pick reviewer shares the producer session"),{code:"QA_BLOCK"});
  const review={episodeId:context.episode,runId:context.runId,reviewId:`p08-${hash({allocation,resolutions:resolved,requestId:receipt.requestId}).slice(0,24)}`,scope:"P08_WIDENED_PICK",producerIdentity:producer,reviewerIdentity:{provider:receipt.provider,model:receipt.selectedModel,sessionId:receipt.sessionId,requestId:receipt.requestId,accountId:receipt.accountId,transport:receipt.transport},route:{provider:receipt.provider,model:receipt.selectedModel,reasoningEffort:receipt.reasoningEffort,accountId:receipt.accountId,transport:receipt.transport},routeEvidence:receipt,inputHashes:{allocation:`sha256:${hash(JSON.stringify(allocation))}`,resolutions:`sha256:${hash(JSON.stringify(resolved))}`},observedMediaHashes:[],findings:decision.verdict==="PASS"?reviewFindingObjects(decision.findings,"P08_WIDENED_PICK","PASS"):decision.findings||[],verdict:decision.verdict,requestId:receipt.requestId,responseId:receipt.responseId,usage:receipt.usage||{},reviewedAt:receipt.completedAt};
  // W583: only a PASS review is ever committed as the PIndependentReviewV1 artifact; a FAIL (string findings) only closes picks.
  const errors=decision.verdict==="PASS"?validateJsonSchema(review,REVIEW_SCHEMA):[];if(errors.length)throw Object.assign(new Error(`P08 independent review failed schema validation: ${errors.join("; ")}`),{code:"QA_BLOCK"});
  // W583: the failing picks ride on a non-enumerable field so the PIndependentReviewV1 artifact keeps its exact shape.
  const attributed=decision.verdict==="FAIL"?[...new Set((decision.failedGapIds||[]).filter(id=>expectedGapIds.includes(id)))].sort():[];
  Object.defineProperty(review,"failedGapIds",{value:decision.verdict==="FAIL"?(attributed.length?attributed:expectedGapIds):[],enumerable:false});
  return review;
}
/**
 * W583: review the widened picks; a FAIL drops only the picks it names (optional gaps close as NO_COVERAGE) and the rest are
 * reviewed once more. Returns the PASS review (null when no pick survives) and the updated resolutions.
 */
export async function reviewWidenedPicksDroppingFailures({review=reviewP08WidenedPicks,resolutions,...args}){
  let current=resolutions;
  for(let round=0;round<2&&current.some(row=>row.terminalCode==="RESOLVED");round++){
    const result=await review({...args,resolutions:current});
    if(result.verdict!=="FAIL")return {review:result,resolutions:current};
    const failed=round===0?result.failedGapIds||[]:current.filter(row=>row.terminalCode==="RESOLVED").map(row=>row.gapId);
    current=closeDroppedPicks(current,failed.map(gapId=>({gapId,code:"P08_REVIEW_FAIL",reason:`independent review failed this widened pick: ${(result.findings||[]).join("; ")||"no findings"}`})));
  }
  return {review:null,resolutions:current};
}

export function applyReviewedWidenedPicks({root=process.cwd(),profile=null,allocation,resolutions,opportunities,alignment,inventorySummary,sourceMaterializations,treatmentRanking=null}={}){
  const beats=[...(allocation?.beats||[])],added=[];
  // A widened pick takes only a treatment the engine can bind at P10 (the P07 gate, lib/p10_param_binders.mjs).
  let registryById=null;const derivations={ready:stillDerivationReady().ready,groundingReady:groundingReady()},enabledCatalogTreatments=resolveEnabledTreatments(root).treatments.filter(item=>item.kind==="catalog-generic");const bindable=(treatmentId,usable,requirement)=>{registryById??=new Map((loadTreatmentRegistry(root).treatments||[]).map(item=>[item.id,item]));return engineOfferBlockers({treatment:registryById.get(treatmentId),candidateKind:usable?.kind,opportunities:[(opportunities||[]).find(op=>op.opportunityId===(requirement.opportunityId||requirement.requirementId))||requirement],derivations}).length===0;};
  for(const row of (resolutions||[]).filter(item=>item.terminalCode==="RESOLVED")){
    if(row.selectedFallbackId||row.selectedGeneratedResidualId)throw Object.assign(new Error(`P08 widened pick ${row.gapId} selected an unsupported fallback or generated residual`),{code:"COVERAGE_BLOCK"});
    const candidateId=row.selectedCandidateId,material=(sourceMaterializations?.assets||[]).find(asset=>asset.candidateId===candidateId);if(!material)throw Object.assign(new Error(`P08 widened pick ${row.gapId} lacks P06 checked materialization; reopen P05/P06 with the widened variant`),{code:"COVERAGE_BLOCK"});
    const requirement=row.originalRequirement,beatId=requirement.beatId,opportunityId=requirement.opportunityId||requirement.requirementId;
    const ids=requirement.sourceSpan?.wordIds||[],words=new Map((alignment?.words||[]).map(word=>[word.wordId,word])),first=words.get(ids[0]),last=words.get(ids.at(-1));if(!first||!last)throw Object.assign(new Error(`P08 widened pick ${row.gapId} lacks current word alignment`),{code:"COVERAGE_BLOCK"});
    if(beats.some(beat=>beat.beatId===beatId&&beat.wordStartMs<last.endMs&&first.startMs<beat.wordEndMs))throw Object.assign(new Error(`P08 widened pick ${row.gapId} duplicates an allocated beat`),{code:"QA_BLOCK"});
    const usable=(inventorySummary?.usable||[]).find(item=>item.opportunityId===opportunityId&&item.candidateId===candidateId);
    const mediaType=String(usable?.kind||"").toLowerCase(),isStill=["image","still","photo","document","archival-image","archival-still"].includes(mediaType);
    const catalogTreatments=enabledCatalogTreatments.filter(treatment=>!isStill||(treatment.assetClasses||[]).some(value=>/^(image|still|photo|archival-image|archival-still)$/i.test(String(value||""))));
    const catalogHistory=catalogHistoryFromRows([...beats,...added],catalogTreatments);
    const catalogResult=rankCatalogTreatmentsForBeat({root,beat:{...requirement,startSec:first.startMs/1000},catalogTreatments,profile,history:catalogHistory,topK:24});
    if(catalogResult.dropped.length){const existing=row.rejectionReasons||[];for(const dropped of catalogResult.dropped){const reason={code:dropped.code,reason:`${dropped.treatmentId}: ${dropped.reason}`};if(!existing.some(item=>item.code===reason.code&&item.reason===reason.reason))existing.push(reason);}row.rejectionReasons=existing;}
    const catalogChoice=catalogResult.items[0]||null,rankedEngineIds=treatmentRanking?rankedTreatmentIdsFor({ranking:treatmentRanking,opportunityId}):(requirement.candidateTreatmentIds||[]);
    const engineTreatmentId=isStill?null:rankedEngineIds.find(id=>usable?.treatmentOptions?.includes(id)&&bindable(id,usable,requirement)),engineRank=engineTreatmentId?rankedEngineIds.indexOf(engineTreatmentId)+1:Number.POSITIVE_INFINITY;
    const selectedCatalogChoice=catalogChoice&&(!engineTreatmentId||catalogChoice.rank<engineRank)?catalogChoice:null;
    const treatmentId=selectedCatalogChoice?.treatmentId||engineTreatmentId;if(!treatmentId)throw Object.assign(new Error(`P08 widened pick ${row.gapId} has no P06 ${isStill?"qualified catalog image":"usable"} treatment`),{code:"COVERAGE_BLOCK"});
    added.push({beatId,wordStartMs:first.startMs,wordEndMs:last.endMs,candidateId,treatmentId,opportunityIds:[opportunityId],rationale:`P08 reviewed widened pick for ${row.gapId}`,fallbackChain:treatmentRanking?engineFallbackChain({ranking:treatmentRanking,opportunityIds:[opportunityId],options:(usable?.treatmentOptions||[]).map(id=>({candidateId,treatmentId:id})),selected:{treatmentId,candidateId}}):[],parameterOptions:selectedCatalogChoice?Object.entries(selectedCatalogChoice.slotBindings||{}).map(([name,value])=>({name,value})):[],opusDecisionReceipt:row.opusDecisionReceipt});
  }
  const revised={...allocation,allocationId:`${allocation.allocationId}+p08-${hash(JSON.stringify(added)).slice(0,12)}`,beats:[...beats,...added].sort((a,b)=>a.wordStartMs-b.wordStartMs)};
  const errors=[];if(revised.schemaVersion!=="StoryboardAllocationV1"||!/^EP\d{3}$/.test(revised.episodeId||"")||typeof revised.allocationId!=="string"||!revised.allocationId||!Array.isArray(revised.beats)||!revised.beats.length||!revised.opusDecisionReceipt)errors.push("allocation identity or required fields are invalid");
  const allowed=new Set(["schemaVersion","episodeId","allocationId","beats","opusDecisionReceipt","foldedRuleOutcomes"]);if(Object.keys(revised).some(key=>!allowed.has(key)))errors.push("allocation contains unsupported fields");
  for(const [index,beat] of revised.beats.entries())errors.push(...validateJsonSchema(beat,BEAT_SCHEMA,`/beats/${index}`,BEAT_SCHEMA));
  errors.push(...validateJsonSchema(revised.opusDecisionReceipt,BEAT_SCHEMA.$defs.receipt,"/opusDecisionReceipt",BEAT_SCHEMA.$defs.receipt));
  if(errors.length)throw Object.assign(new Error(`P08 revised allocation failed StoryboardAllocationV1 validation: ${errors.join("; ")}`),{code:"QA_BLOCK"});return revised;
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P08",argv,produce:produceP08});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});

function makeResolution(gap, completedVariants, providersTried, rejectionReasons, {terminalCode, selected, decision, requestId, budgetReservationId}) {
  const receipt = decision || null;
  const row = {schemaVersion: "GapResolutionV1", gapId: gap.gapId, originalRequirement: gap.originalRequirement, completedVariants, providersTried, rejectionReasons,
    protectedContext: gap.protectedContext, allowableWidening: gap.allowableWidening, opusDecisionReceipt: receipt, terminalCode,
    ...(selected?.candidateId ? {selectedCandidateId: selected.candidateId} : {}), ...(selected?.fallbackId ? {selectedFallbackId: selected.fallbackId} : {}), ...(selected?.generatedResidualId ? {selectedGeneratedResidualId: selected.generatedResidualId} : {})};
  const validation = validateGapResolution(row, {gap});
  if (!validation.ok) throw new TypeError(`P08 resolution failed validation: ${validation.errors.join("; ")}`);
  return row;
}
