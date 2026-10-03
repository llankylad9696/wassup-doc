import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {sha256, canonicalJson} from "./lib/provider_contracts.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {adaptS19S20AudioOptions,materializePAudioOption} from "./lib/p_media_adapters.mjs";

const SCHEMAS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../schemas");
const CUE_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "AudioCuePlanV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/i;
const PASSING_CHECKS = ["rights", "technical", "relevance"];
const sha = value => sha256(canonicalJson(value));
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function checkMap(check) {
  return new Map((check?.checks || []).map(row => [row.type, row]));
}

/** Build discovery options only from normalized candidates with passing current checks. */
export function discoverAudioOptions({requirements = [], candidates = [], checks = []} = {}) {
  if (!Array.isArray(requirements) || !Array.isArray(candidates) || !Array.isArray(checks))
    throw new TypeError("requirements, candidates, and checks must be arrays");
  const requirementIds = new Set(requirements.map(row => row?.requirementId || row?.opportunityId || row?.id).filter(Boolean));
  const checkByCandidate = new Map();
  for (const result of checks) {
    const errors = validateCandidateCheck(result);
    if (errors.length) continue;
    if (result.candidateId) checkByCandidate.set(result.candidateId, result);
  }

  const options = [], exclusions = [];
  for (const candidate of candidates) {
    const candidateId = candidate?.candidateId || null;
    const kind = candidate?.mediaType === "music" ? "music" : candidate?.mediaType === "sfx" ? "sfx" : null;
    const result = checkByCandidate.get(candidateId);
    const typed = checkMap(result);
    const failed = PASSING_CHECKS.filter(type => typed.get(type)?.status !== "PASS");
    let reason = null;
    if (validateCandidateV2(candidate).length) reason = "CANDIDATE_INVALID";
    else if (!kind) reason = "AUDIO_KIND_UNSUPPORTED";
    else if (!result) reason = "CHECKS_MISSING_OR_INVALID";
    else if (result.candidateHash !== sha(candidate)) reason = "CHECKS_STALE_CANDIDATE";
    else if (result.candidateId !== candidateId) reason = "CHECKS_CANDIDATE_MISMATCH";
    else if (failed.includes("rights") && (typed.get("rights")?.status === "UNKNOWN" || candidate.rights?.status === "UNKNOWN" || candidate.fieldStates?.rights === "UNKNOWN")) reason = "RIGHTS_UNKNOWN";
    else if (failed.length) reason = failed.map(type => `${type.toUpperCase()}_${typed.get(type)?.status || "MISSING"}`).join("+");
    else if (result.decision !== "ELIGIBLE_FOR_EDITORIAL_REVIEW") reason = "CANDIDATE_CHECK_REJECTED";
    else if (["ai33", "suno", "ai33-suno"].includes(String(candidate.providerId).toLowerCase())) reason = "AUDIO_ROUTE_UNQUALIFIED";
    else if (candidate.fieldStates.rights !== "VALUE" || candidate.rights.status !== "KNOWN" || candidate.fieldStates.contentHash !== "VALUE" || !candidate.contentHash || !HASH.test(candidate.contentHash)) reason = "RIGHTS_OR_SOURCE_IDENTITY_UNKNOWN";
    else if (typed.get("rights")?.evidenceRef?.sha256 !== sha(candidate.rights)) reason = "RIGHTS_CANDIDATE_MISMATCH";
    else if (!result.requirementId && requirementIds.size) reason = "REQUIREMENT_MISSING";
    else if (requirementIds.size && !requirementIds.has(result.requirementId)) reason = "REQUIREMENT_NOT_DECLARED";
    else if (!candidate.sourceUrl) reason = "PROVENANCE_INCOMPLETE";

    if (reason) {
      exclusions.push({candidateId, reason});
      continue;
    }
    const rightsCheck = typed.get("rights");
    const rightsReceipt = sha(rightsCheck);
    options.push({
      optionId: `audio-${sha({candidateId, requirementId: result.requirementId}).slice(0, 24)}`,
      kind,
      candidateId,
      requirementId: result.requirementId,
      sourceHash: candidate.contentHash.toLowerCase(),
      rightsReceipt,
      provenance: {
        providerId: candidate.providerId,
        providerRecordId: candidate.providerItemId,
        sourcePageUrl: candidate.sourceUrl,
        license: candidate.rights.license,
        rightsUri: candidate.rights.evidenceUri,
        credit: candidate.rights.statement,
        queryVariantId: candidate.provenance.queryVariantId,
      },
    });
  }
  options.sort((a, b) => a.optionId.localeCompare(b.optionId));
  exclusions.sort((a, b) => String(a.candidateId).localeCompare(String(b.candidateId)));
  return {options, exclusions};
}

function alignedWords(wordAlignment) {
  if (!isObject(wordAlignment) || !Array.isArray(wordAlignment.words) || !wordAlignment.words.length)
    throw new TypeError("wordAlignment.words is required");
  const seen = new Set();
  for (const word of wordAlignment.words) {
    if (!isObject(word) || typeof word.wordId !== "string" || !word.wordId || !Number.isInteger(word.startMs) || !Number.isInteger(word.endMs) || word.startMs < 0 || word.endMs <= word.startMs || seen.has(word.wordId))
      throw new TypeError("wordAlignment has missing, invalid, or duplicate word rows");
    seen.add(word.wordId);
  }
  return wordAlignment.words;
}

function allocations(allocation) {
  const beats = allocation?.beats;
  if (!isObject(allocation) || typeof allocation.allocationId !== "string" || !allocation.allocationId || !Array.isArray(beats) || !beats.length)
    throw new TypeError("allocation with allocationId and beats is required");
  return beats;
}

function optionRows(audioOptions) {
  if (Array.isArray(audioOptions)) return audioOptions;
  if (isObject(audioOptions) && Array.isArray(audioOptions.options)) return audioOptions.options;
  throw new TypeError("audioOptions or audioOptions.options must be an array");
}

function chooseCues(kind, {allocation, audioOptions, wordAlignment, silencePolicies = []} = {}) {
  const beats = allocations(allocation), words = alignedWords(wordAlignment);
  const options = optionRows(audioOptions).filter(row => row?.kind === kind);
  const cues = [];
  for (const beat of beats) {
    if (!Number.isInteger(beat.wordStartMs) || !Number.isInteger(beat.wordEndMs) || beat.wordStartMs < 0 || beat.wordEndMs <= beat.wordStartMs)
      throw new TypeError(`allocation beat ${beat.beatId || "(unknown)"} has invalid word timing`);
    const matches = options.filter(option => option.requirementId === beat.beatId || (beat.opportunityIds || []).includes(option.requirementId));
    if (matches.length > 1) throw new TypeError(`allocation beat ${beat.beatId} has ambiguous ${kind} options; final planning requires one selected option per requirement`);
    const selected = matches[0] || null;
    const silence = selected ? null : silencePolicies.find(row => row?.kind === kind && row?.requirementId === beat.beatId && typeof row.reason === "string" && row.reason.trim());
    if (!selected && !silence) throw new TypeError(`no-option ${kind} silence lacks an approved policy reason for ${beat.beatId}`);
    const startMs = beat.wordStartMs, endMs = beat.wordEndMs;
    const wordStartMs = Math.min(...words.filter(word => word.startMs < endMs && word.endMs > startMs).map(word => word.startMs));
    const wordEndMs = Math.max(...words.filter(word => word.startMs < endMs && word.endMs > startMs).map(word => word.endMs));
    if (!Number.isFinite(wordStartMs) || wordStartMs !== startMs || wordEndMs !== endMs)
      throw new TypeError(`allocation beat ${beat.beatId || "(unknown)"} does not match current word alignment`);
    cues.push({
      cueId: `${kind}-${beat.beatId}`,
      kind,
      eventId: beat.beatId,
      candidateId: selected?.candidateId ?? null,
      rightsReceipt: selected?.rightsReceipt ?? null,
      sourceHash: selected?.sourceHash ?? null,
      wordStartMs, wordEndMs,
      startSec: wordStartMs / 1000,
      endSec: wordEndMs / 1000,
      fadeInMs: selected ? Math.floor(Math.min(100, Math.max(0, endMs - startMs - 1) * 100 / 250)) : 0,
      fadeOutMs: selected ? Math.floor(Math.min(150, Math.max(0, endMs - startMs - 1) * 150 / 250)) : 0,
      levelDb: kind === "music" ? -24 : -18,
      silencePolicy: selected ? "audio-option" : silence.reason,
      provenance: selected?.provenance ?? null,
    });
  }
  return cues;
}

/** Opus selects enumerated options; silence needs an explicit profile policy reason. */
export async function selectPAudioOptions({allocation, options, opusClient, approvedSilenceReasons = []} = {}) {
  if (!isObject(allocation) || !Array.isArray(allocation.beats) || !Array.isArray(options) || !Array.isArray(approvedSilenceReasons))
    throw new TypeError("allocation, options, and approvedSilenceReasons are required");
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  const requirements = allocation.beats.flatMap(beat => ["music", "sfx"].map(kind => ({kind, requirementId: beat.beatId, beat})));
  const available = requirements.map(item => ({...item, options: options.filter(option => option.kind === item.kind && (option.requirementId === item.requirementId || item.beat.opportunityIds?.includes(option.requirementId)))}));
  const requestId = `p09-${sha({allocation: allocation.allocationId, options, approvedSilenceReasons}).slice(0, 24)}`;
  const prompt = ["Select at most one supplied audio option for each kind and requirement. Return strict JSON only: {\"selections\":[{\"kind\",\"requirementId\",\"optionId\"}]}. Do not invent IDs.", JSON.stringify(available.map(row => ({kind: row.kind, requirementId: row.requirementId, options: row.options.map(option => option.optionId)})))].join("\n");
  const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
  const response = await call({task: "p09-audio-selection", provider: "claude-local", model: "claude-opus-5-5", requestId, prompt, reasoningEffort: "high", maxOutputTokens: 2000});
  const provider = response?.authoredBy?.provider || response?.provider, model = response?.authoredBy?.model || response?.model;
  if (provider !== "claude-local" || model !== "claude-opus-5-5" || response?.routeProvenance?.routeId !== "claude-local/claude-opus-5-5") throw new TypeError("audio selection did not come from the configured production Opus route");
  let decision; try { decision = typeof response?.text === "string" ? JSON.parse(response.text) : typeof response === "string" ? JSON.parse(response) : response; } catch { throw new TypeError("audio selection response is not valid JSON"); }
  if (!Array.isArray(decision?.selections) || decision.selections.length !== requirements.length) throw new TypeError("audio selection must cover every kind and requirement");
  const selections = [], selectedOptions = [];
  for (const row of available) {
    const picks = decision.selections.filter(item => item?.kind === row.kind && item?.requirementId === row.requirementId);
    if (picks.length !== 1) throw new TypeError(`audio selection has missing or duplicate ${row.kind} decision for ${row.requirementId}`);
    const pick = picks[0];
    if (pick.optionId == null) {
      const silence = approvedSilenceReasons.find(item => item?.kind === row.kind && item?.requirementId === row.requirementId && typeof item.reason === "string" && item.reason.trim());
      if (!silence) throw new TypeError(`no-option ${row.kind} silence lacks an approved policy reason for ${row.requirementId}`);
      selections.push({kind: row.kind, requirementId: row.requirementId, candidateId: null, silenceReason: silence.reason});
    } else {
      const selected = row.options.find(option => option.optionId === pick.optionId);
      if (!selected) throw new TypeError(`audio selection invented or misbound option ${pick.optionId}`);
      selectedOptions.push(selected);
      selections.push({kind: row.kind, requirementId: row.requirementId, candidateId: selected.candidateId, silenceReason: null});
    }
  }
  const requestReceipt = {provider, model, requestId: response?.authoredBy?.requestId || response?.requestId || requestId, decisionHash: sha(decision)};
  return {options: selectedOptions, selections, decisionReceipt: requestReceipt};
}

function makePlan(schemaVersion, kind, {allocation, audioOptions, wordAlignment, silencePolicies = []} = {}) {
  const cues = chooseCues(kind, {allocation, audioOptions, wordAlignment, silencePolicies});
  return {
    schemaVersion,
    planId: `${kind}-plan-${sha({allocation: allocation.allocationId, cues}).slice(0, 24)}`,
    allocationHash: sha(allocation),
    audioOptionsHash: sha(audioOptions),
    alignmentHash: sha(wordAlignment),
    silencePolicy: "policy-bound-intentional-silence",
    cues,
  };
}

export function buildMusicPlan(input = {}) { return makePlan("MusicPlanV2", "music", input); }
export function buildSfxPlan(input = {}) { return makePlan("SfxPlanV2", "sfx", input); }

export function validateAudioCuePlan(value, context = {}) {
  const errors = validateJsonSchema(value, CUE_SCHEMA);
  if (!isObject(context) || !isObject(context.allocation) || !(Array.isArray(context.audioOptions) || Array.isArray(context.audioOptions?.options)) || !isObject(context.wordAlignment))
    return {ok: false, errors: [...errors, "context requires allocation, audioOptions, and wordAlignment"]};
  const kind = value?.schemaVersion === "MusicPlanV2" ? "music" : value?.schemaVersion === "SfxPlanV2" ? "sfx" : null;
  if (!kind) errors.push("schemaVersion must be MusicPlanV2 or SfxPlanV2");
  else {
    const planSchema = JSON.parse(fs.readFileSync(path.join(SCHEMAS, kind === "music" ? "MusicPlanV2.schema.json" : "SfxPlanV2.schema.json"), "utf8"));
    errors.push(...validateJsonSchema(value, planSchema));
  }
  if (value?.allocationHash !== sha(context.allocation)) errors.push("allocation hash is stale");
  if (value?.audioOptionsHash !== sha(context.audioOptions)) errors.push("audio options hash is stale");
  if (value?.alignmentHash !== sha(context.wordAlignment)) errors.push("word alignment hash is stale");
  try {
    const expected = kind ? chooseCues(kind, {allocation: context.allocation, audioOptions: context.audioOptions, wordAlignment: context.wordAlignment, silencePolicies: context.silencePolicies || []}) : [];
    let priorEnd = -1;
    for (const cue of value?.cues || []) {
      if (cue.endSec <= cue.startSec) errors.push(`${cue.cueId} has an invalid duration`);
      if (cue.startSec !== cue.wordStartMs / 1000 || cue.endSec !== cue.wordEndMs / 1000) errors.push(`${cue.cueId} seconds do not project its word bounds`);
      if (cue.startSec < priorEnd) errors.push(`${cue.cueId} overlaps the prior cue`);
      priorEnd = Math.max(priorEnd, cue.endSec);
      if ((cue.candidateId === null) !== (cue.rightsReceipt === null && cue.sourceHash === null && cue.provenance === null)) errors.push(`${cue.cueId} has mismatched candidate rights/provenance`);
      if (cue.fadeInMs + cue.fadeOutMs > cue.wordEndMs - cue.wordStartMs) errors.push(`${cue.cueId} fades exceed its cue duration`);
    }
    if (JSON.stringify(value?.cues) !== JSON.stringify(expected)) errors.push("cues do not match current allocation, options, and word timing");
  } catch (error) { errors.push(error.message); }
  return {ok: errors.length === 0, errors};
}

const pHash=value=>sha(value);
export async function produceP09(context){
  const allocation=readPArtifact({context,stageId:"P08",role:"allocation",schema:"StoryboardAllocationV1"});
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const candidates=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"}).items;
  const checks=readPArtifact({context,stageId:"P05",role:"checks",schema:"PipelineArtifactSetV1"}).items;
  const visualRequirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const requirements=allocation.beats.flatMap(beat=>beat.opportunityIds.flatMap(requirementId=>["music","sfx"].map(kind=>({requirementId,kind,beatId:beat.beatId}))));
  const discovered=await adaptS19S20AudioOptions({context,requirements,candidates,checks});
  const options=discovered.options;
  const route=context.services?.pRouteClients||createPRouteClients({context});
  const silencePolicies=context.profile?.audioSilencePolicies||[];
  const selection=await selectPAudioOptions({allocation,options,opusClient:route.opusClient,approvedSilenceReasons:silencePolicies});
  const materialized=[];
  for(const option of selection.options){const candidate=candidates.find(row=>row.candidateId===option.candidateId),requirement=visualRequirements.find(row=>row.opportunityId===option.requirementId);if(!candidate||!requirement)throw Object.assign(new Error(`P09 selected audio option ${option.optionId} lacks current candidate/requirement lineage`),{code:"STALE_CHECKPOINT"});const resolved=await materializePAudioOption({context,candidate,requirement});if(resolved.status!=="MATERIALIZED"||!resolved.asset||resolved.probe?.status!=="PASS")throw Object.assign(new Error(`P09 selected audio option ${option.optionId} could not be materialized and technically verified`),{code:"COVERAGE_BLOCK"});materialized.push(resolved.asset);}
  const music=buildMusicPlan({allocation,audioOptions:selection.options,wordAlignment:alignment,silencePolicies:silencePolicies.filter(row=>row.kind==="music")});
  const sfx=buildSfxPlan({allocation,audioOptions:selection.options,wordAlignment:alignment,silencePolicies:silencePolicies.filter(row=>row.kind==="sfx")});
  for(const plan of [music,sfx]){const check=validateAudioCuePlan(plan,{allocation,audioOptions:selection.options,wordAlignment:alignment,silencePolicies});if(!check.ok)throw Object.assign(new Error(`P09 cue plan failed validation: ${check.errors.join("; ")}`),{code:"SCHEMA_MISMATCH"});}
  const routeInfo=selection.decisionReceipt;
  const reviewRequest={task:"p09-independent-review",episodeId:context.episode,runId:context.runId,allocation,options:selection.options,selection:selection.selections,music,sfx,reviewScope:"audio-cue-plans",reviewerInstructions:"Independently verify rights, provenance, word timing, intentional silence, and that no cue implies an unsupported event. Return strict JSON with verdict PASS or FAIL and findings."};
  const response=await route.lunaClient.call("p09-independent-review",reviewRequest);let decision=response;if(typeof response?.text==="string"){try{decision=JSON.parse(response.text);}catch{throw Object.assign(new Error("P09 independent review returned malformed JSON"),{code:"SCHEMA_MISMATCH"});}}
  const reviewer=decision.authoredBy||decision.reviewerIdentity||{};if((reviewer.provider||decision.provider)!=="agent-space"||(reviewer.model||decision.model)!=="gpt-6-luna"||!['PASS','FAIL'].includes(decision.verdict)||!reviewer.sessionId||reviewer.sessionId===routeInfo.requestId)throw Object.assign(new Error("P09 independent reviewer route or identity is invalid"),{code:"QA_BLOCK"});
  const review={episodeId:context.episode,runId:context.runId,reviewId:`p09-${pHash({music,sfx}).slice(0,24)}`,scope:"P09_AUDIO",producerIdentity:{provider:"claude-local",model:"claude-opus-5-5",sessionId:routeInfo.requestId,requestId:routeInfo.requestId},reviewerIdentity:{provider:"agent-space",model:"gpt-6-luna",sessionId:reviewer.sessionId,requestId:reviewer.requestId||decision.requestId},route:{provider:"agent-space",model:"gpt-6-luna",reasoningEffort:"high"},inputHashes:{music:`sha256:${pHash(music)}`,sfx:`sha256:${pHash(sfx)}`},observedMediaHashes:selection.options.map(row=>row.sourceHash).filter(Boolean).map(value=>`sha256:${value}`),findings:decision.findings||[],verdict:decision.verdict,requestId:reviewer.requestId||decision.requestId,responseId:decision.responseId||null,usage:decision.usage||{},reviewedAt:decision.reviewedAt||new Date().toISOString()};
  if(review.verdict!=="PASS")throw Object.assign(new Error("P09 independent review rejected the audio plans"),{code:"QA_BLOCK"});
  const selectedAssets={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:materialized};
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/audio`;
  return {outputs:[{role:"options",relativePath:`${base}/options.json`,payload:{schemaVersion:"PAudioOptionSetV1",episodeId:context.episode,runId:context.runId,requirements,options},schema:"PAudioOptionSetV1"},{role:"selection",relativePath:`${base}/selection.json`,payload:{schemaVersion:"PAudioSelectionV1",episodeId:context.episode,runId:context.runId,selections:selection.selections,decisionReceipt:selection.decisionReceipt},schema:"PAudioSelectionV1"},{role:"music",relativePath:`${base}/music.json`,payload:music,schema:"MusicPlanV2"},{role:"sfx",relativePath:`${base}/sfx.json`,payload:sfx,schema:"SfxPlanV2"},{role:"review",relativePath:`${base}/review.json`,payload:review,schema:"PIndependentReviewV1"},{role:"assets",relativePath:`${base}/assets.json`,payload:selectedAssets,schema:"AssetMaterializationManifestV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P09",argv,produce:produceP09});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
