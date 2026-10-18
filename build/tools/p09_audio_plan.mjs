import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
import {sha256, canonicalJson} from "./lib/provider_contracts.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {validateLunaReceipt} from "./lib/p_luna_routes.mjs";
import {editorialProducerIdentity} from "./lib/p_editorial_options.mjs";
import {adaptS19S20AudioOptions,materializePAudioOption} from "./lib/p_media_adapters.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {parseShotRuleId} from "./lib/shot_units.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {validateGeminiPAudioAuditionEvidence} from "./lib/gemini_p_audio_audition.mjs";
import {validateGeminiPAudioAuthority,validateGeminiPAudioQualification} from "./lib/gemini_p_audio_qualification.mjs";
import {SILENCE_WILDCARD,approvedSilenceRows,bedDensityLimit,classifyAudioSource,loadAudioSourceClassRegistry,silenceReasonApproved,validateAudioPolicySemantics,validateAudioSourceClassRegistry} from "./lib/audio_source_classes.mjs";
import {deriveAudioDemands,sourcePAudioCandidates,checkPAudioCandidates} from "./lib/p_audio_sourcing.mjs";
import {ProviderMaterializationError,isProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";

const SCHEMAS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../schemas");
const CUE_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "AudioCuePlanV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/i;
const PASSING_CHECKS = ["rights", "technical", "relevance"];
const sha = value => sha256(canonicalJson(value));
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fileHash=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// W583: candidate-scoped audition failures (unmeasurable/unwindowable bytes, unusable model answer, reviewer rejection) are the
// provider content-error class, so the P09 audition loop drops only that candidate. A tool that cannot start (spawn ENOENT/EACCES)
// is an engine defect and keeps its stage-level throw.
const unitError=(message,code)=>new ProviderMaterializationError(message,code);
const spawnStartFailed=result=>Boolean(result?.error&&result.error.code!=="ETIMEDOUT");

export function validatePAudioAudition(value,{candidate,asset,episode,runId}={}){
  const schema=JSON.parse(fs.readFileSync(path.join(SCHEMAS,"PAudioAuditionV2.schema.json"),"utf8")),errors=validateJsonSchema(value,schema);
  const evidence=validateGeminiPAudioAuditionEvidence(value?.executionEvidence);if(!evidence.ok)errors.push(...evidence.errors);
  if(value?.schemaVersion!=="PAudioAuditionV2")errors.push("current P09 requires PAudioAuditionV2 evidence");
  if(candidate&&(value?.candidateId!==candidate.candidateId||value?.audioHash!==candidate.contentHash||value?.kind!==candidate.mediaType))errors.push("audition candidate source identity is stale");
  if(asset&&(asset.sourceHash!==value?.audioHash||value?.windowHash===value?.audioHash||value?.executionEvidence?.source?.sha256!==value.audioHash||value?.executionEvidence?.source?.rightsReceiptHash!==asset.rightsReceiptHash||value?.executionEvidence?.window?.sha256!==value.windowHash))errors.push("audition is not bound to actual source, rights receipt, and transmitted window bytes");
  if(episode&&value?.episodeId!==episode||runId&&value?.runId!==runId)errors.push("audition run identity is stale");
  if(!Array.isArray(value?.observedMediaHashes)||value.observedMediaHashes.length!==1||value.observedMediaHashes[0]!==value.windowHash)errors.push("audition observation must identify only the transmitted window");
  if(value?.observation?.mayAccept!==false)errors.push("audio observation must be non-accepting");
  if(value?.reviewer?.sessionId===value?.observation?.sessionId||value?.reviewer?.requestId===value?.observation?.requestId)errors.push("audio reviewer identity must differ from the observer identity");
  if(value?.decision!=="PASS")errors.push("audio audition/review did not pass");
  return {ok:errors.length===0,errors};
}

export async function auditionPAudioCandidate({context,candidate,asset,requirement,audioPolicy=null,measurement=null,transport=null,reviewer=null}={}){
  if(!context?.root||!candidate?.candidateId||!asset?.path||!HASH.test(candidate.contentHash||"")||asset.sourceHash!==candidate.contentHash)throw Object.assign(new Error("P09 audition requires a current checked audio materialization"),{code:"STALE_CHECKPOINT"});
  const admissionAuthority=validateGeminiPAudioAuthority({root:context.root}),admissionQualification=validateGeminiPAudioQualification({root:context.root,authority:admissionAuthority});
  if(!admissionAuthority.ok||!admissionQualification.ok)throw Object.assign(new Error("P09 audio audition is blocked until its independent audio-only benchmark is live-qualified"),{code:"QA_BLOCK"});
  const source=path.resolve(context.root,asset.path);if(!fs.existsSync(source)||fileHash(source)!==candidate.contentHash)throw Object.assign(new Error("P09 candidate audio bytes changed before audition"),{code:"STALE_CHECKPOINT"});
  let measured=measurement;
  if(!measured){const bins=resolveHyperframesBinaries(),probe=(context.services?.spawnAudio||spawnSync)(bins.ffprobePath,["-v","error","-show_entries","format=duration:stream=sample_rate,channels,codec_type","-of","json",source],{cwd:context.root,shell:false,windowsHide:true,encoding:"utf8",timeout:30000});if(spawnStartFailed(probe))throw Object.assign(new Error(`P09 ffprobe could not start: ${String(probe.error.message||probe.error.code).slice(0,200)}`),{code:"TECHNICAL_REJECT"});if(probe?.error||probe?.status!==0)throw unitError(`P09 candidate audio probe failed for ${candidate.candidateId}`,"TECHNICAL_REJECT");try{const document=JSON.parse(probe.stdout||"{}"),stream=(document.streams||[]).find(row=>row.codec_type==="audio")||document.streams?.[0];measured={durationMs:Math.round(Number(document.format?.duration)*1000),sampleRateHz:Number(stream?.sample_rate),channels:Number(stream?.channels)};}catch{throw unitError(`P09 candidate audio probe returned malformed output for ${candidate.candidateId}`,"TECHNICAL_REJECT");}}
  const durationMs=Number(measured?.durationMs),sampleRateHz=Number(measured?.sampleRateHz),channels=Number(measured?.channels);
  if(!Number.isFinite(durationMs)||durationMs<1||!Number.isInteger(sampleRateHz)||sampleRateHz<1||!Number.isInteger(channels)||channels<1)throw unitError(`P09 audition lacks measured audio duration, sample rate, or channels for ${candidate.candidateId}`,"TECHNICAL_REJECT");
  const startMs=Math.max(0,Math.min(Math.round(durationMs*0.25),Math.max(0,durationMs-5000))),endMs=Math.min(durationMs,startMs+Math.min(15000,durationMs-startMs));
  if(endMs<=startMs)throw unitError(`P09 candidate ${candidate.candidateId} has no bounded audible window`,"TECHNICAL_REJECT");
  const windowPath=path.join(context.root,"build/runtime/pipeline",context.episode,"runs",context.runId,"audio","auditions",`${pHash({candidateId:candidate.candidateId,sourceHash:candidate.contentHash,startMs,endMs}).slice(0,32)}.wav`);fs.mkdirSync(path.dirname(windowPath),{recursive:true});
  const windowFile=typeof context.services?.extractAudioWindow==="function"?await context.services.extractAudioWindow({source,sourceHash:candidate.contentHash,startMs,endMs,outputPath:windowPath}):(()=>{const bin=resolveHyperframesBinaries(),res=(context.services?.spawnAudio||spawnSync)(bin.ffmpegPath,["-hide_banner","-nostats","-ss",secAudio(startMs),"-i",source,"-t",secAudio(endMs-startMs),"-vn","-ac","2","-ar","48000","-c:a","pcm_s16le","-y",windowPath],{cwd:context.root,shell:false,windowsHide:true,encoding:"utf8",timeout:60000});if(spawnStartFailed(res))throw Object.assign(new Error(`P09 ffmpeg could not start: ${String(res.error.message||res.error.code).slice(0,200)}`),{code:"AUTH_UNAVAILABLE"});if(res?.error||res?.status!==0||!fs.existsSync(windowPath))throw unitError(`P09 transient audio audition window could not be extracted for ${candidate.candidateId}`,"TECHNICAL_REJECT");return windowPath;})();
  const actualWindow=typeof windowFile==="string"?windowFile:windowFile?.path;if(!actualWindow||!fs.existsSync(actualWindow))throw Object.assign(new Error("P09 audition transport has no actual transient audio window"),{code:"AUTH_UNAVAILABLE"});
  const windowHash=fileHash(actualWindow),transportFn=transport||context.services?.audioAuditionTransport;
  if(typeof transportFn!=="function")throw Object.assign(new Error("P09 audio-capable audition transport is unavailable"),{code:"AUTH_UNAVAILABLE"});
  const requirementId=requirement?.opportunityId||requirement?.requirementId||null;
  const rightsReceiptHash=asset.rightsReceiptHash;
  if(!HASH.test(rightsReceiptHash||""))throw Object.assign(new Error("P09 audition is missing the checked rights receipt hash"),{code:"RIGHTS_BLOCK"});
  // W583: Hash.update(canonicalJson(object)) threw ERR_INVALID_ARG_TYPE on every audition; sha() hashes the canonical JSON text.
  // The Gemini adapter's inside() guard accepts only a project-relative windowPath (an absolute one threw for every candidate).
  const criteriaHash=sha({requirement,audioPolicy});
  const request={episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,candidateId:candidate.candidateId,kind:candidate.mediaType,requirementId,audioPath:source,audioHash:candidate.contentHash,windowPath:path.relative(context.root,actualWindow).replaceAll("\\","/"),windowHash,window:{startMs,endMs},measurement:{durationMs,sampleRateHz,channels},requirement,audioPolicy,criteriaHash,rightsReceiptHash,mediaKind:"audio",mayAccept:false};
  // W583: the Gemini adapter hands back {status:"UNKNOWN"} for one unusable answer; it closes this candidate only.
  const unusable=(row,role)=>{if(row?.status==="UNKNOWN")throw unitError(`P09 ${role} answer unusable for ${candidate.candidateId}: ${row.code||"UNKNOWN"} ${String(row.reason||"").slice(0,300)}`,row.code||"PROVIDER_SHAPE_ERROR");};
  const observation=await transportFn(request);unusable(observation,"observer");
  // W583: the provider schema allows a 1-char summary but PAudioAuditionV2 needs its own minimum; a short answer is this candidate's shape error.
  const summaryMin=JSON.parse(fs.readFileSync(path.join(SCHEMAS,"PAudioAuditionV2.schema.json"),"utf8")).properties.observation.properties.summary.minLength;if(observation?.response&&String(observation.response.summary||"").length<summaryMin)throw unitError(`P09 observer summary for ${candidate.candidateId} is shorter than ${summaryMin} characters`,"PROVIDER_SHAPE_ERROR");
  if(observation?.response?.mayAccept!==false||!observation?.execution||observation?.execution?.role!=="OBSERVER")throw Object.assign(new Error("P09 observer lacks authenticated non-accepting actual-wire evidence"),{code:"QA_BLOCK"});
  const reviewerFn=reviewer||context.services?.audioAuditionReviewer;
  if(typeof reviewerFn!=="function")throw Object.assign(new Error("P09 independent audio reviewer transport is unavailable"),{code:"AUTH_UNAVAILABLE"});
  const review=await reviewerFn(request);unusable(review,"reviewer");
  if(!review?.execution||review.execution.role!=="REVIEWER"||review.response?.mayAccept!==false)throw Object.assign(new Error("P09 independent reviewer lacks authenticated actual-wire evidence"),{code:"QA_BLOCK"});
  // W583: a reviewer FAIL/UNCERTAIN verdict rejects this candidate only; it is not a stage QA block.
  if(review.response.verdict!=="PASS")throw unitError(`P09 independent audio reviewer returned ${review.response.verdict} for ${candidate.candidateId}`,"QA_BLOCK");
  const sourceRelative=path.relative(context.root,source).replaceAll("\\","/"),windowRelative=path.relative(context.root,actualWindow).replaceAll("\\","/");
  const auth=validateGeminiPAudioAuthority({root:context.root}),qualification=validateGeminiPAudioQualification({root:context.root,authority:auth});
  if(!auth.ok||!qualification.ok)throw Object.assign(new Error("P09 audio authority or live qualification is stale"),{code:"QA_BLOCK"});
  const implementationFiles=["build/tools/lib/gemini_p_audio_audition.mjs","build/tools/lib/gemini_p_audio_qualification.mjs","build/tools/lib/llm_client.mjs","build/schemas/GeminiPAudioAuditionV1.schema.json","build/schemas/PAudioAuditionV2.schema.json"];
  const implementationFingerprint=sha(Object.fromEntries(implementationFiles.map(file=>[file,fileHash(path.join(context.root,file))])));
  const result={schemaVersion:"PAudioAuditionV2",episodeId:context.episode,runId:context.runId,candidateId:candidate.candidateId,kind:candidate.mediaType,audioHash:candidate.contentHash,windowHash,window:{startMs,endMs},durationMs,sampleRateHz,channels,observedMediaHashes:[windowHash],observation:{provider:observation.execution.provider,model:observation.execution.model,sessionId:observation.execution.sessionId,requestId:observation.execution.requestId,responseId:observation.execution.providerResponseId,observedAt:observation.execution.completedAt,summary:observation.response.summary,scorecard:Object.fromEntries(Object.entries(observation.response.answers).map(([id,row])=>[id,row.answer])),details:Object.fromEntries(Object.entries(observation.response.answers).filter(([,row])=>row.detail).map(([id,row])=>[id,row.detail])),mayAccept:false},reviewer:{provider:review.execution.provider,model:review.execution.model,sessionId:review.execution.sessionId,requestId:review.execution.requestId},auditioned:true,decision:review.response.verdict,executionEvidence:{schemaVersion:"GeminiPAudioAuditionV1",adapterId:"gemini-generate-content-p-audio-v1",episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,candidateId:candidate.candidateId,requirementId:String(requirementId),kind:candidate.mediaType,source:{path:sourceRelative,sha256:candidate.contentHash,rightsReceiptHash},window:{path:windowRelative,sha256:windowHash,byteLength:fs.statSync(actualWindow).size,mimeType:"audio/wav",startMs,endMs,sampleRateHz:48000,channels:2,sourceDurationMs:durationMs},criteriaHash,authorityFingerprint:auth.fingerprint,poolFingerprint:auth.poolFingerprint,qualificationFingerprint:qualification.fingerprint,implementationFingerprint,observer:observation.execution,reviewer:review.execution}};
  const checked=validatePAudioAudition(result,{candidate,asset:{...asset,sourceHash:candidate.contentHash},episode:context.episode,runId:context.runId});if(!checked.ok)throw Object.assign(new Error(`P09 audio audition rejected: ${checked.errors.join("; ")}`),{code:"QA_BLOCK"});
  return result;
}
const secAudio=value=>(Number(value)/1000).toFixed(3);

function checkMap(check) {
  return new Map((check?.checks || []).map(row => [row.type, row]));
}

/** Build discovery options only from normalized candidates with passing current checks. */
export function discoverAudioOptions({requirements = [], candidates = [], checks = [], checkedPairs = null, audioPolicy = null, sourceClassRegistry = null} = {}) {
  if (!Array.isArray(requirements) || !Array.isArray(candidates) || !Array.isArray(checks))
    throw new TypeError("requirements, candidates, and checks must be arrays");
  if (!isObject(audioPolicy) || !Array.isArray(audioPolicy.sourceClasses)) throw new TypeError("discoverAudioOptions requires the approved audio policy document");
  const registry=sourceClassRegistry??loadAudioSourceClassRegistry().registry;
  if(sourceClassRegistry){const checked=validateAudioSourceClassRegistry(sourceClassRegistry);if(!checked.ok)throw new TypeError(`audio source class registry is invalid: ${checked.errors.join("; ")}`);}
  const requirementIds = new Set(requirements.map(row => row?.requirementId || row?.opportunityId || row?.id).filter(Boolean));
  const checkByCandidate = new Map();
  for (const result of checks) {
    const errors = validateCandidateCheck(result);
    if (errors.length) continue;
    if (result.candidateId) checkByCandidate.set(result.candidateId, result);
  }

  const options = [], exclusions = [];
  const pairs=Array.isArray(checkedPairs)?checkedPairs:candidates.map(candidate=>({candidate,check:checkByCandidate.get(candidate?.candidateId)}));
  for (const pair of pairs) {
    const candidate=pair?.candidate,result=pair?.check;
    const candidateId = candidate?.candidateId || null;
    const kind = candidate?.mediaType === "music" ? "music" : candidate?.mediaType === "sfx" ? "sfx" : null;
    const typed = checkMap(result);
    const failed = PASSING_CHECKS.filter(type => typed.get(type)?.status !== "PASS");
    let reason = null,sourceClass = null;
    if (validateCandidateV2(candidate).length) reason = "CANDIDATE_INVALID";
    else if (!kind) reason = "AUDIO_KIND_UNSUPPORTED";
    else if (!result) reason = "CHECKS_MISSING_OR_INVALID";
    else if (result.candidateHash !== sha(candidate) && pair?.verified !== true) reason = "CHECKS_STALE_CANDIDATE";
    else if (result.candidateId !== candidateId) reason = "CHECKS_CANDIDATE_MISMATCH";
    else if (failed.includes("rights") && (typed.get("rights")?.status === "UNKNOWN" || candidate.rights?.status === "UNKNOWN" || candidate.fieldStates?.rights === "UNKNOWN")) reason = "RIGHTS_UNKNOWN";
    else if (failed.length) reason = failed.map(type => `${type.toUpperCase()}_${typed.get(type)?.status || "MISSING"}`).join("+");
    else if (result.decision !== "ELIGIBLE_FOR_EDITORIAL_REVIEW") reason = "CANDIDATE_CHECK_REJECTED";
    else if (!(sourceClass = classifyAudioSource({registry, audioPolicy, providerId: String(candidate.providerId), kind, license: candidate.rights?.license})).ok) reason = sourceClass.code;
    else if (candidate.fieldStates.rights !== "VALUE" || candidate.rights.status !== "KNOWN" || candidate.fieldStates.contentHash !== "VALUE" || !candidate.contentHash || !HASH.test(candidate.contentHash)) reason = "RIGHTS_OR_SOURCE_IDENTITY_UNKNOWN";
    else if (Number(candidate.incrementalCostUsd ?? candidate.costUsd ?? candidate.rights.incrementalCostUsd ?? 0) !== 0) reason = "NONZERO_AUDIO_COST";
    else if (typed.get("rights")?.evidenceRef?.sha256 !== sha(candidate.rights)) reason = "RIGHTS_CANDIDATE_MISMATCH";
    else if (!result.requirementId && requirementIds.size) reason = "REQUIREMENT_MISSING";
    else if (requirementIds.size && !requirementIds.has(result.requirementId)) reason = "REQUIREMENT_NOT_DECLARED";
    else if (!candidate.sourceUrl) reason = "PROVENANCE_INCOMPLETE";

    if (reason) {
      exclusions.push({candidateId, reason});
      continue;
    }
    const rightsCheck = typed.get("rights");
    // A checked pair's materialization owns the rights receipt the selected asset will carry (2026-10-18 rehearsal: sourced audio had no
    // candidate/check receipt, so the option fell back to a rights+provenance hash that never matched the materialized asset).
    const materializedReceipt = pair?.materialization?.asset?.rightsReceiptHash || pair?.materialization?.rightsReceiptHash || null;
    const rightsReceiptHash = materializedReceipt || candidate.rightsReceiptHash || result.rightsReceiptHash || rightsCheck.rightsReceiptHash || crypto.createHash("sha256").update(JSON.stringify({rights:candidate.rights,provenance:candidate.provenance})).digest("hex");
    if(!HASH.test(rightsReceiptHash||"")){exclusions.push({candidateId,reason:"B_LANE_RIGHTS_RECEIPT_MISSING"});continue;}
    options.push({
      optionId: `audio-${sha({candidateId, requirementId: result.requirementId}).slice(0, 24)}`,
      kind,
      candidateId,
      requirementId: result.requirementId,
      sourceHash: candidate.contentHash.toLowerCase(),
      rightsReceipt:rightsReceiptHash,
      sourceClassId: sourceClass.sourceClassId,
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

const AUDIO_POLICY_SCHEMA=JSON.parse(fs.readFileSync(path.join(SCHEMAS,"PAudioPolicyV1.schema.json"),"utf8"));
const policyHashPattern=/^sha256:[a-f0-9]{64}$/;
function readFrozenAudioPolicy(context){
  const policy=context?.policy,ref=policy?.audioPolicyRef,expected=policy?.audioPolicyHash;
  if(!ref||typeof ref.path!=="string"||!HASH.test(ref.sha256||"")||!policyHashPattern.test(expected||"")||expected!==`sha256:${ref.sha256}`)throw Object.assign(new Error("P09 requires the P00-frozen user-approved audio policy reference and hash"),{code:"POLICY_BLOCK",errorClass:"policy-rights"});
  const root=path.resolve(context.root),file=path.resolve(root,ref.path);
  if(path.isAbsolute(ref.path)||path.win32.isAbsolute(ref.path)||!file.startsWith(`${root}${path.sep}`)||!fs.existsSync(file))throw Object.assign(new Error("P00 audio policy reference escapes the project or is unavailable"),{code:"POLICY_BLOCK",errorClass:"policy-rights"});
  const bytes=fs.readFileSync(file),digest=crypto.createHash("sha256").update(bytes).digest("hex");
  if(digest!==ref.sha256)throw Object.assign(new Error("current audio policy bytes differ from the P00-frozen hash"),{code:"POLICY_BLOCK",errorClass:"policy-rights"});
  let document;try{document=JSON.parse(bytes.toString("utf8"));}catch{throw Object.assign(new Error("P00-frozen audio policy is malformed JSON"),{code:"POLICY_BLOCK",errorClass:"policy-rights"});}
  const errors=validateJsonSchema(document,AUDIO_POLICY_SCHEMA);if(errors.length)throw Object.assign(new Error(`P00-frozen audio policy is invalid: ${errors.join("; ")}`),{code:"POLICY_BLOCK",errorClass:"policy-rights"});
  const semantic=validateAudioPolicySemantics({audioPolicy:document,registry:loadAudioSourceClassRegistry().registry});if(!semantic.ok)throw Object.assign(new Error(`P00-frozen audio policy is invalid: ${semantic.errors.join("; ")}`),{code:"POLICY_BLOCK",errorClass:"policy-rights"});
  return {document,sha256:digest};
}

/** Bind P09 cue inputs to the exact P00-approved audio policy and selected option lineage. */
export function derivePAudioCueInputs({allocation,alignment,optionSet,selection,audioPolicy}={}){
  const hash=`sha256:${audioPolicy?.sha256||""}`;
  if(!HASH.test(audioPolicy?.sha256||"")||optionSet?.audioPolicyHash!==hash||selection?.audioPolicyHash!==hash)throw Object.assign(new Error("P09 option set or selection does not bind the current P00 audio policy"),{code:"POLICY_BLOCK"});
  const policyErrors=validateJsonSchema(audioPolicy.document,AUDIO_POLICY_SCHEMA);if(policyErrors.length)throw Object.assign(new Error(`P09 audio policy is invalid: ${policyErrors.join("; ")}`),{code:"POLICY_BLOCK"});
  const registry=loadAudioSourceClassRegistry().registry,semantic=validateAudioPolicySemantics({audioPolicy:audioPolicy.document,registry});if(!semantic.ok)throw Object.assign(new Error(`P09 audio policy is invalid: ${semantic.errors.join("; ")}`),{code:"POLICY_BLOCK"});
  if(!Array.isArray(optionSet.requirements)||!Array.isArray(optionSet.options)||!Array.isArray(selection.selections))throw new TypeError("P09 audio requirements, options and selections are required");
  const requirements=optionSet.requirements, keys=row=>`${row.kind}\0${row.requirementId}`;
  const required=new Set();for(const row of requirements){if(!["music","sfx"].includes(row.kind)||!row.requirementId||!row.beatId||required.has(keys(row)))throw new TypeError("P09 requirements contain a foreign or duplicate kind/requirement");required.add(keys(row));}
  const rows=new Map();for(const option of optionSet.options){const k=keys(option);if(!required.has(k))throw new TypeError("P09 option is foreign to the declared requirements");const bucket=rows.get(k)||[];bucket.push(option);rows.set(k,bucket);}
  const selections=new Map();for(const row of selection.selections){const k=keys(row);if(!required.has(k)||selections.has(k))throw new TypeError("P09 selection is foreign or duplicated");selections.set(k,row);}
  if(selections.size!==required.size)throw new TypeError("P09 selection does not cover every declared requirement");
  const audioOptions=[],silencePolicies=[];
  for(const requirement of requirements){const k=keys(requirement),pick=selections.get(k),matches=(rows.get(k)||[]).filter(option=>option.candidateId===pick.candidateId);
    if(pick.candidateId!==null){if(matches.length!==1||pick.silenceReason!==null)throw new TypeError("P09 selected option is missing, duplicated, or misbound");const cls=classifyAudioSource({registry,audioPolicy:audioPolicy.document,providerId:String(matches[0].provenance?.providerId||""),kind:requirement.kind,license:matches[0].provenance?.license});if(!cls.ok||cls.sourceClassId!==matches[0].sourceClassId)throw Object.assign(new Error(`P09 selected option ${matches[0].optionId} is outside the approved audio source classes (${cls.code||"source class mismatch"})`),{code:"POLICY_BLOCK"});audioOptions.push(matches[0]);}
    else {if(pick.silenceReason==null)throw new TypeError("P09 silence selection requires its approved reason");const approved=silenceReasonApproved({audioPolicy:audioPolicy.document,kind:requirement.kind,requirementId:requirement.requirementId,reason:pick.silenceReason});if(!approved)throw Object.assign(new Error("P09 silence reason is not exactly approved for this requirement"),{code:"POLICY_BLOCK"});silencePolicies.push({...approved});}
  }
  const selectedMusic=requirements.filter(row=>row.kind==="music"&&selections.get(keys(row)).candidateId!==null),byChapter=new Map();for(const row of selectedMusic){if(!row.chapterId)throw new TypeError("selected chapter bed requirement lacks chapterId");byChapter.set(row.chapterId,(byChapter.get(row.chapterId)||0)+1);}
  for(const [chapterId,count] of byChapter){const limit=bedDensityLimit({audioPolicy:audioPolicy.document,chapterId});if(!Number.isInteger(limit)||count>limit)throw Object.assign(new Error(`P09 selected music bed density exceeds approved chapter limit for ${chapterId}`),{code:"POLICY_BLOCK"});}
  const selectedSfx=requirements.filter(row=>row.kind==="sfx"&&selections.get(keys(row)).candidateId!==null),duration=Number(alignment?.audio?.durationMs||Math.max(0,...(alignment?.words||[]).map(row=>row.endMs))),limit=Math.floor(audioPolicy.document.sfxDensityLimitPerMinute*duration/60000);if(selectedSfx.length>limit)throw Object.assign(new Error("P09 selected SFX density exceeds the approved per-minute limit"),{code:"POLICY_BLOCK"});
  return {allocation,audioOptions,wordAlignment:alignment,silencePolicies,requirements};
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

// One SFX track: events never stack. SFX requirements whose event windows (word start .. +1.2 s, capped at their end) overlap an
// earlier kept event are dropped before sourcing, earliest first (2026-10-18 rehearsal: several shots in one beat each asked for an
// SFX at the beat's first word, so every later cue overlapped and the cue plan failed validation).
export function collapseOverlappingSfx(requirements,beats=[]){
  const windowOf=row=>{const beat=beats.find(item=>(item.opportunityIds||[]).includes(row.requirementId))||beats.find(item=>item.beatId===row.beatId)||{};const start=Number.isInteger(row.wordStartMs)?row.wordStartMs:beat.wordStartMs,end=Number.isInteger(row.wordEndMs)?row.wordEndMs:beat.wordEndMs;return {start,end:Math.min(end,start+Math.min(1500,Math.max(100,Number(row.eventWindowMs)||1200)))};};
  const sfx=requirements.filter(row=>row.kind==="sfx").map(row=>({row,...windowOf(row)})).filter(item=>Number.isFinite(item.start)&&Number.isFinite(item.end)).sort((a,b)=>a.start-b.start||String(a.row.requirementId).localeCompare(String(b.row.requirementId)));
  const kept=new Set();let priorEnd=-1;for(const item of sfx){if(item.start<priorEnd)continue;kept.add(item.row);priorEnd=item.end;}
  return requirements.filter(row=>row.kind!=="sfx"||kept.has(row));
}

function chooseCues(kind, {allocation, audioOptions, wordAlignment, silencePolicies = [], requirements = null} = {}) {
  const beats = allocations(allocation), words = alignedWords(wordAlignment);
  const options = optionRows(audioOptions).filter(row => row?.kind === kind);
  const planned=requirements||beats.flatMap(beat=>["music","sfx"].map(audioKind=>({kind:audioKind,requirementId:beat.beatId,beatId:beat.beatId})));
  const cues = [];
  for (const requirement of planned.filter(row=>row.kind===kind)) {
    const beat=beats.find(row=>(row.opportunityIds||[]).includes(requirement.requirementId))||beats.find(row=>row.beatId===requirement.beatId)||beats.find(row=>row.beatId===requirement.requirementId);
    if(!beat)throw new TypeError(`audio requirement ${requirement.requirementId} has no allocation beat`);
    if (!Number.isInteger(beat.wordStartMs) || !Number.isInteger(beat.wordEndMs) || beat.wordStartMs < 0 || beat.wordEndMs <= beat.wordStartMs)
      throw new TypeError(`allocation beat ${beat.beatId || "(unknown)"} has invalid word timing`);
    const matches = options.filter(option => option.requirementId === requirement.requirementId);
    if (matches.length > 1) throw new TypeError(`allocation beat ${beat.beatId} has ambiguous ${kind} options; final planning requires one selected option per requirement`);
    const selected = matches[0] || null;
    const silence = selected ? null : silencePolicies.find(row => row?.kind === kind && row?.requirementId === requirement.requirementId && typeof row.reason === "string" && row.reason.trim());
    if (!selected && !silence) throw new TypeError(`no-option ${kind} silence lacks an approved policy reason for ${beat.beatId}`);
    const startMs=Number.isInteger(requirement.wordStartMs)?requirement.wordStartMs:beat.wordStartMs,baseEnd=Number.isInteger(requirement.wordEndMs)?requirement.wordEndMs:beat.wordEndMs,maxEventWindow=Math.min(1500,Math.max(100,Number(requirement.eventWindowMs)||1200)), requestedEnd=kind==="sfx"?Math.min(baseEnd,startMs+maxEventWindow):baseEnd;
    const matchingWords=words.filter(word=>word.startMs<requestedEnd&&word.endMs>startMs);
    const wordStartMs=matchingWords[0]?.startMs,wordEndMs=kind==="sfx"?Math.min(requestedEnd,matchingWords.at(-1)?.endMs??requestedEnd):Math.max(...matchingWords.map(word=>word.endMs));
    if (!Number.isFinite(wordStartMs) || wordStartMs !== startMs || !Number.isFinite(wordEndMs) || wordEndMs<=wordStartMs || kind==="music"&&wordEndMs!==baseEnd)
      throw new TypeError(`allocation beat ${beat.beatId || "(unknown)"} does not match current word alignment`);
    if(Number.isInteger(wordAlignment.audio?.durationMs)&&wordEndMs>wordAlignment.audio.durationMs)throw new TypeError(`audio cue ${requirement.requirementId} extends past retained narration`);
    cues.push({
      cueId: `${kind}-${requirement.requirementId}`,
      kind,
      eventId: beat.beatId,
      candidateId: selected?.candidateId ?? null,
      rightsReceipt: selected?.rightsReceipt ?? null,
      sourceHash: selected?.sourceHash ?? null,
      wordStartMs, wordEndMs,
      startSec: wordStartMs / 1000,
      endSec: wordEndMs / 1000,
      fadeInMs: selected ? Math.floor(Math.min(100, Math.max(0, wordEndMs - wordStartMs - 1) * 100 / 250)) : 0,
      fadeOutMs: selected ? Math.floor(Math.min(150, Math.max(0, wordEndMs - wordStartMs - 1) * 150 / 250)) : 0,
      levelDb: Number.isFinite(requirement.levelDb)?requirement.levelDb:(kind === "music" ? -24 : -18),
      silencePolicy: selected ? "audio-option" : silence.reason,
      provenance: selected?.provenance ?? null,
    });
  }
  return cues;
}

/** Opus selects enumerated options; silence needs an explicit profile policy reason. */
export async function selectPAudioOptions({allocation, options, opusClient, approvedSilenceReasons = [], requirements = null, auditions = [], root = process.cwd()} = {}) {
  if (!isObject(allocation) || !Array.isArray(allocation.beats) || !Array.isArray(options) || !Array.isArray(approvedSilenceReasons))
    throw new TypeError("allocation, options, and approvedSilenceReasons are required");
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  const planned = requirements || allocation.beats.flatMap(beat => ["music", "sfx"].map(kind => ({kind, requirementId: beat.beatId, beatId:beat.beatId})));
  if(!Array.isArray(auditions))throw new TypeError("candidate-specific audio audition evidence is required");
  const auditionByCandidate=new Map(auditions.map(row=>[row.candidateId,row]));
  for(const option of options)if(!auditionByCandidate.has(option.candidateId)||auditionByCandidate.get(option.candidateId).decision!=="PASS")throw Object.assign(new Error(`audio option ${option.optionId} is not backed by a current passing audition`),{code:"QA_BLOCK"});
  // Each requirement is offered only its own options (kind + requirementId), exactly as the P09 artifact validator binds them (2026-10-18
  // rehearsal: a beat-level match offered another requirement's option, so a valid pick failed "selected option is missing ... misbound").
  const available = planned.map(item => {const beat=item.beat||allocation.beats.find(row=>(row.opportunityIds||[]).includes(item.requirementId))||allocation.beats.find(row=>row.beatId===(item.beatId||item.requirementId));if(!beat)throw new TypeError(`audio requirement ${item.requirementId} has no allocation beat`);return {...item,beat,options:options.filter(option=>option.kind===item.kind&&option.requirementId===item.requirementId)};});
  const systemText = "Select at most one supplied audio option for each kind and requirement. Return strict JSON only: {\"selections\":[{\"kind\",\"requirementId\",\"optionId\",\"silenceReason\"}]}. Do not invent IDs. Use optionId null only when the supplied approved silence reasons permit it, and then set silenceReason to one of the approved reasons for that requirement.";
  const userText=JSON.stringify({allocation,options,auditions:auditions.map(row=>({candidateId:row.candidateId,audioHash:row.audioHash,windowHash:row.windowHash,window:row.window,summary:row.observation.summary,scorecard:row.observation.scorecard,decision:row.decision})),available:available.map(row=>({kind:row.kind,requirementId:row.requirementId,options:row.options.map(option=>option.optionId)})),approvedSilenceReasons});
  const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
  const managedEditorial=Boolean(opusClient?.managedEditorialBudget);const request={task:"p09-audio-selection",...(!managedEditorial?{provider:"claude-local",model:"claude-opus-5-5"}:{}),systemText,userText,jsonMode:true,requestedOutputTokens:2000,reasoningEffort:"high",reuseProjection:{systemText,selectionPrompt:{allocation,options,auditions:auditions.map(row=>({candidateId:row.candidateId,audioHash:row.audioHash,windowHash:row.windowHash,window:row.window,summary:row.observation.summary,scorecard:row.observation.scorecard,decision:row.decision})),available:available.map(row=>({kind:row.kind,requirementId:row.requirementId,options:row.options.map(option=>option.optionId)})),approvedSilenceReasons,selectionDecisionReceipt:allocation.opusDecisionReceipt||null},responseContract:{jsonMode:true,requestedOutputTokens:2000}}};
  if(typeof opusClient==="function")request.requestId=`p09-${sha({allocation:allocation.allocationId,options,approvedSilenceReasons}).slice(0,24)}`;
  const response = await call(request);
  if((response?.transportStatus&&response.transportStatus!=="complete")||response?.errorClass||response?.error)throw Object.assign(new Error("audio selection transport failed"),{code:response?.errorClass||"AUTH_UNAVAILABLE"});
  const provider = response?.provider||response?.authoredBy?.provider, model = response?.model||response?.authoredBy?.model;
  if(response?.routeEvidence){if(response.routeEvidence.taskName!=="p09-audio-selection"||![["claude-local","claude-opus-5-5"],["codex-subscription","gpt-6-astra"],["codex-subscription","gpt-6-sol"]].some(([p,m])=>p===provider&&m===model))throw new TypeError("audio selection has invalid configured editorial route evidence");}else if (provider !== "claude-local" || model !== "claude-opus-5-5") throw new TypeError("audio selection did not come from the configured production Opus route");
  let decision; try { decision = typeof response?.text === "string"||typeof response === "string" ? parsePModelJson(response,{root,taskName:"p09-audio-selection"}).value : response; } catch (error) { throw error; }
  if (!Array.isArray(decision?.selections) || decision.selections.length !== available.length) throw new TypeError("audio selection must cover every kind and requirement");
  const selections = [], selectedOptions = [];
  for (const row of available) {
    const picks = decision.selections.filter(item => item?.kind === row.kind && item?.requirementId === row.requirementId);
    if (picks.length !== 1) throw new TypeError(`audio selection has missing or duplicate ${row.kind} decision for ${row.requirementId}`);
    const pick = picks[0];
    if (pick.optionId == null) {
      const approved = approvedSilenceReasons.filter(item => item?.kind === row.kind && item?.requirementId === row.requirementId && typeof item.reason === "string" && item.reason.trim());
      if (!approved.length) throw new TypeError(`no-option ${row.kind} silence lacks an approved policy reason for ${row.requirementId}`);
      const silence = typeof pick.silenceReason === "string" ? approved.find(item => item.reason === pick.silenceReason) : approved.length === 1 ? approved[0] : null;
      if (!silence) throw new TypeError(`audio selection must name one approved silence reason for ${row.requirementId}`);
      selections.push({kind: row.kind, requirementId: row.requirementId, candidateId: null, silenceReason: silence.reason});
    } else {
      const selected = row.options.find(option => option.optionId === pick.optionId);
      if (!selected) throw new TypeError(`audio selection invented or misbound option ${pick.optionId}`);
      selectedOptions.push(selected);
      selections.push({kind: row.kind, requirementId: row.requirementId, candidateId: selected.candidateId, silenceReason: null});
    }
  }
  const authoredRequestId=response?.requestId||response?.authoredBy?.requestId;
  if(typeof authoredRequestId!=="string"||!authoredRequestId.trim())throw new TypeError("audio selection response is missing its authentic request identity");
  const requestReceipt = {provider, model, requestId:authoredRequestId,...(response?.routeEvidence?{budgetReservationId:response.budgetReservationId,routeEvidence:response.routeEvidence}:{}), decisionHash: sha(decision)};
  return {options: selectedOptions, selections, decisionReceipt: requestReceipt};
}

function makePlan(schemaVersion, kind, {allocation, audioOptions, wordAlignment, silencePolicies = [],requirements=null} = {}) {
  const cues = chooseCues(kind, {allocation, audioOptions, wordAlignment, silencePolicies,requirements});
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
    const expected = kind ? chooseCues(kind, {allocation: context.allocation, audioOptions: context.audioOptions, wordAlignment: context.wordAlignment, silencePolicies: context.silencePolicies || [],requirements:context.requirements||null}) : [];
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
export function audioSelectionCheckpoint({context,allocation,options,silencePolicies,requirements=null,auditions=[],audioPolicyHash=null}={}){
  const inputHash=pHash({episodeId:context.episode,runId:context.runId,allocation,options,silencePolicies,requirements,auditions,audioPolicyHash,...(context.policy?.editorialModelOptions?.policyHash?{editorialPolicyHash:context.policy.editorialModelOptions.policyHash}:{})});
  const file=path.join(context.root,"build/runtime/pipeline",context.episode,"runs",context.runId,"audio/selection.checkpoint.json");
  if(fs.existsSync(file)){
    let saved;try{saved=JSON.parse(fs.readFileSync(file,"utf8"));}catch{throw Object.assign(new Error("P09 selection checkpoint is malformed"),{code:"STALE_CHECKPOINT"});}
    // Reuse identity: a checkpoint for different inputs is simply not reused (the decision is redone and overwritten); only a checkpoint
    // whose bytes no longer match its own identity fails closed (2026-10-18 rehearsal: an input change left P09 permanently BLOCKED).
    if(saved.schemaVersion===1&&saved.inputHash!==inputHash)return {file,inputHash,selection:null,reused:false,replacedStale:true};
    if(saved.schemaVersion!==1||saved.payloadHash!==pHash(saved.payload))throw Object.assign(new Error("P09 selection checkpoint identity or bytes changed"),{code:"STALE_CHECKPOINT"});
    const current=new Map(options.map(row=>[row.optionId,row]));
    if(saved.payload.options.some(row=>!current.has(row.optionId)||pHash(row)!==pHash(current.get(row.optionId)))||saved.payload.selections.some(row=>row.candidateId&&!options.some(option=>option.candidateId===row.candidateId&&option.kind===row.kind&&option.requirementId===row.requirementId)))throw Object.assign(new Error("P09 selection checkpoint names stale audio options"),{code:"STALE_CHECKPOINT"});
    return {file,inputHash,selection:saved.payload,reused:true};
  }
  return {file,inputHash,selection:null,reused:false};
}
export function persistAudioSelectionCheckpoint(checkpoint,payload){
  fs.mkdirSync(path.dirname(checkpoint.file),{recursive:true});const value={schemaVersion:1,inputHash:checkpoint.inputHash,payload,payloadHash:pHash(payload)};
  const temp=`${checkpoint.file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,checkpoint.file,{removeSourceOnFailure:true});
}

export function audioAuditionCheckpoint({context,candidate,asset,requirement,audioPolicy=null}={}){
  const authority=validateGeminiPAudioAuthority({root:context.root}),qualification=validateGeminiPAudioQualification({root:context.root,authority});
  if(!authority.ok||!qualification.ok)throw Object.assign(new Error("P09 audio checkpoint requires current authority and live qualification"),{code:"STALE_CHECKPOINT"});
  const routing=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/llm_routing.json"),"utf8"));
  const criteriaHash=sha({requirement,audioPolicy});
  const implementationFiles=["build/tools/lib/gemini_p_audio_audition.mjs","build/tools/lib/gemini_p_audio_qualification.mjs","build/tools/lib/llm_client.mjs","build/schemas/GeminiPAudioAuditionV1.schema.json","build/schemas/PAudioAuditionV2.schema.json"];
  const implementationFingerprint=sha(Object.fromEntries(implementationFiles.map(file=>[file,fileHash(path.join(context.root,file))])));
  const inputHash=pHash({episodeId:context.episode,runId:context.runId,candidateId:candidate.candidateId,sourceHash:candidate.contentHash,assetId:asset.assetId,assetPath:asset.path,rightsReceiptHash:asset.rightsReceiptHash,requirementId:requirement?.opportunityId||null,criteriaHash,route:canonicalJson({observer:routing.tasks["gemini-p-audio-observer"],reviewer:routing.tasks["gemini-p-audio-reviewer"]}),authorityFingerprint:authority.fingerprint,poolFingerprint:authority.poolFingerprint,qualificationFingerprint:qualification.fingerprint,implementationFingerprint});
  const file=path.join(context.root,"build/runtime/pipeline",context.episode,"runs",context.runId,"audio","auditions",`${pHash({candidateId:candidate.candidateId,sourceHash:candidate.contentHash}).slice(0,32)}.json`);
  if(!fs.existsSync(file))return {file,inputHash,audition:null,reused:false};
  let saved;try{saved=JSON.parse(fs.readFileSync(file,"utf8"));}catch{throw Object.assign(new Error("P09 audio audition checkpoint is malformed"),{code:"STALE_CHECKPOINT"});}
  const errors=validatePAudioAudition(saved.audition,{candidate,asset:{...asset,sourceHash:candidate.contentHash},episode:context.episode,runId:context.runId}).errors;
  const windowPath=path.join(context.root,"build/runtime/pipeline",context.episode,"runs",context.runId,"audio","auditions",`${pHash({candidateId:candidate.candidateId,sourceHash:candidate.contentHash,startMs:saved.audition?.window?.startMs,endMs:saved.audition?.window?.endMs}).slice(0,32)}.wav`);
  if(saved.schemaVersion===1&&saved.inputHash!==inputHash)return {file,inputHash,audition:null,reused:false,replacedStale:true};
  if(saved.schemaVersion!==1||saved.payloadHash!==pHash(saved.audition)||errors.length||!fs.existsSync(windowPath)||fileHash(windowPath)!==saved.audition.windowHash)throw Object.assign(new Error("P09 audio audition checkpoint is stale or media bytes changed"),{code:"STALE_CHECKPOINT"});
  return {file,inputHash,audition:saved.audition,reused:true};
}
export function persistAudioAuditionCheckpoint(checkpoint,audition){
  fs.mkdirSync(path.dirname(checkpoint.file),{recursive:true});const row={schemaVersion:1,inputHash:checkpoint.inputHash,audition,payloadHash:pHash(audition)},temp=`${checkpoint.file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(row,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,checkpoint.file,{removeSourceOnFailure:true});
}
/** W583: audition each candidate on its own; a candidate-scoped failure drops that candidate, an engine defect still throws. */
export async function auditionPAudioCandidates({context,entries=[],audioPolicy=null,audition=auditionPAudioCandidate}={}){
  const auditions=[],dropped=[];
  for(const {candidate,asset,requirement} of entries){
    const checkpoint=audioAuditionCheckpoint({context,candidate,asset,requirement,audioPolicy});let row=checkpoint.audition;
    if(!row){try{row=await audition({context,candidate,asset,requirement,audioPolicy,measurement:context.services?.audioMeasurements?.[candidate.candidateId]||null});}catch(error){if(!isProviderMaterializationError(error))throw error;dropped.push({candidateId:candidate.candidateId,status:"UNKNOWN",code:error.code,reason:String(error.message||error.code).slice(0,500)});continue;}persistAudioAuditionCheckpoint(checkpoint,row);}
    auditions.push(row);
  }
  return {auditions,dropped};
}
export async function produceP09(context){
  const allocation=readPArtifact({context,stageId:"P08",role:"allocation",schema:"StoryboardAllocationV1"});
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const candidates=readPArtifact({context,stageId:"P06",role:"candidates",schema:"PipelineArtifactSetV1"}).items;
  const checks=readPArtifact({context,stageId:"P06",role:"checks",schema:"PipelineArtifactSetV1"}).items;
  const checkContexts=readPArtifact({context,stageId:"P06",role:"check-contexts",schema:"PipelineArtifactSetV1"}).items;
  const materialization=readPArtifact({context,stageId:"P06",role:"source-materializations",schema:"AssetMaterializationManifestV1"});
  const visualRequirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const route=context.services?.pRouteClients||createPRouteClients({context});
  let pairResolver=context.services?.resolvePCheckedCandidate, pairValidator=context.services?.validatePCheckedPair;
  if(typeof pairResolver!=="function")try{const api=await import("./lib/p_candidate_evidence.mjs");pairResolver=api.resolvePCheckedCandidate;pairValidator=api.validatePCheckedPair;}catch(error){throw Object.assign(new Error("P09 requires W365B's checked-pair resolver before audio selection"),{code:"MISSING_FIELD",cause:error});}
  if(typeof pairResolver!=="function")throw Object.assign(new Error("P09 checked-pair resolver is not callable"),{code:"MISSING_FIELD"});
  const audioPolicy=readFrozenAudioPolicy(context);
  const {registry:audioRegistry,registryHash:audioRegistryHash}=loadAudioSourceClassRegistry();
  const exactSilence=[...audioPolicy.document.allowedSilenceReasons.music,...audioPolicy.document.allowedSilenceReasons.sfx].filter(row=>row.requirementId!==SILENCE_WILDCARD);
  const requirementMap=new Map(), checkedPairs=[],pairAsset=new Map(),auditions=[];
  const materialByCandidate=new Map(materialization.assets.map(row=>[row.candidateId,row]));
  for(const candidate of candidates.filter(row=>["music","sfx"].includes(row.mediaType))){
    for(const check of checks.filter(row=>row.candidateId===candidate.candidateId&&row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW")){
      const requirement=visualRequirements.find(row=>row.opportunityId===check.requirementId),checkContext=checkContexts.find(row=>row.requirement?.opportunityId===check.requirementId&&(!row.candidateId||row.candidateId===candidate.candidateId));
      if(!requirement||!checkContext)throw Object.assign(new Error(`P09 checked audio pair ${candidate.candidateId}/${check.requirementId} lacks current requirement context`),{code:"STALE_CHECKPOINT"});
      const boundAsset=materialByCandidate.get(candidate.candidateId);if(!boundAsset)throw Object.assign(new Error(`P09 audio candidate ${candidate.candidateId} lacks P06 materialization binding`),{code:"STALE_CHECKPOINT"});
      const resolved=await pairResolver({candidate,requirement,check,checkContext,materialization:boundAsset});
      if(!resolved||resolved.ok===false)throw Object.assign(new Error(`P09 checked-pair resolution failed for ${candidate.candidateId}/${check.requirementId}`),{code:"STALE_CHECKPOINT"});
      const pair=resolved.pair||resolved;if(typeof pairValidator==="function"){const valid=pairValidator(pair,{candidate,requirement,check,checkContext,materialization:boundAsset});if(valid?.ok===false||valid===false)throw Object.assign(new Error(`P09 checked-pair evidence is stale for ${candidate.candidateId}/${check.requirementId}`),{code:"STALE_CHECKPOINT"});}
      const checkedCandidate=resolved.candidate||pair.candidate||candidate,checkedCheck=resolved.check||pair.check||check,asset=resolved.materialization?.asset||resolved.materialization||boundAsset;
      if(asset.candidateId!==candidate.candidateId||asset.sourceHash!==checkedCandidate.contentHash||asset.rightsReceiptHash!==boundAsset.rightsReceiptHash)throw Object.assign(new Error(`P09 checked pair does not retain P06's reviewed source/rights receipt for ${candidate.candidateId}`),{code:"RIGHTS_BLOCK"});
      checkedPairs.push({candidate:checkedCandidate,check:checkedCheck,checkContext,requirement,materialization:asset,verified:true});pairAsset.set(`${candidate.candidateId}\0${check.requirementId}`,asset);
      const beat=allocation.beats.find(row=>row.beatId===check.requirementId||(row.opportunityIds||[]).includes(check.requirementId));if(!beat)continue;const kind=candidate.mediaType==="music"?"music":"sfx",id=`${kind}\0${check.requirementId}`;requirementMap.set(id,{kind,requirementId:check.requirementId,beatId:beat.beatId,levelDb:kind==="music"?audioPolicy.document.bedGainDb:audioPolicy.document.sfxGainDb});
    }
  }
  for(const silence of exactSilence){const beat=allocation.beats.find(row=>row.beatId===silence.requirementId||(row.opportunityIds||[]).includes(silence.requirementId));if(beat){const id=`${silence.kind}\0${silence.requirementId}`;requirementMap.set(id,{kind:silence.kind,requirementId:silence.requirementId,beatId:beat.beatId});}}
  const chapters=alignment.chapters||[];
  for(const chapter of chapters){
    const beat=allocation.beats.find(row=>row.wordStartMs<chapter.endMs&&row.wordEndMs>chapter.startMs)||allocation.beats.find(row=>row.beatId===chapter.chapterId);
    if(beat){const chapterWords=alignment.words.filter(word=>word.startMs<chapter.endMs&&word.endMs>chapter.startMs);if(!chapterWords.length)throw Object.assign(new Error(`P02 chapter ${chapter.chapterId} has no aligned words for its bed`),{code:"STALE_CHECKPOINT"});const requirementId=`chapter:${chapter.chapterId}`,id=`music\0${requirementId}`;requirementMap.set(id,{kind:"music",requirementId,beatId:beat.beatId,chapterId:chapter.chapterId,wordStartMs:chapterWords[0].startMs,wordEndMs:chapterWords.at(-1).endMs,levelDb:audioPolicy.document.bedGainDb});}
  }
  for(const requirement of visualRequirements.filter(row=>(parseShotRuleId(row.ruleId)?.index??1)===1&&(row.actionRequired===true||row.eventRequired===true||/event|action|transition|impact/i.test(String(row.kind||""))))){
    const beat=allocation.beats.find(row=>row.beatId===requirement.beatId&&(row.opportunityIds||[]).includes(requirement.opportunityId));
    if(beat){const id=`sfx\0${requirement.opportunityId}`;requirementMap.set(id,{kind:"sfx",requirementId:requirement.opportunityId,beatId:beat.beatId,levelDb:audioPolicy.document.sfxGainDb});}
  }
  const beatOrder=new Map(allocation.beats.map(row=>[row.beatId,row.wordStartMs]));
  const audioDemands=deriveAudioDemands({allocation,alignment,opportunities:visualRequirements,audioPolicy:audioPolicy.document});
  for(const demand of audioDemands){const key=`${demand.kind}\0${demand.demandId}`,existing=requirementMap.get(key);requirementMap.set(key,{...(existing||{}),kind:demand.kind,requirementId:demand.demandId,beatId:demand.beatId,chapterId:demand.chapterId||existing?.chapterId||null,wordStartMs:demand.wordStartMs,wordEndMs:demand.wordEndMs,levelDb:demand.kind==="music"?audioPolicy.document.bedGainDb:audioPolicy.document.sfxGainDb});}
  const plannedRequirements=[...requirementMap.values()].sort((a,b)=>(beatOrder.get(a.beatId)||0)-(beatOrder.get(b.beatId)||0)||a.kind.localeCompare(b.kind)||a.requirementId.localeCompare(b.requirementId));
  const requirements=collapseOverlappingSfx(plannedRequirements,allocation.beats);
  const keptSfx=new Set(requirements.filter(row=>row.kind==="sfx").map(row=>row.requirementId));
  const sourced=await sourcePAudioCandidates({context,demands:audioDemands.filter(row=>row.kind!=="sfx"||keptSfx.has(row.demandId)),registry:audioRegistry,registryHash:audioRegistryHash,audioPolicy:audioPolicy.document,audioPolicyHash:`sha256:${audioPolicy.sha256}`,transports:context.services?.audioSourceTransports||{}});
  const sourcedPairs=await checkPAudioCandidates({context,demands:sourced.ledger.demands,candidates:sourced.candidates});
  for(const pair of sourcedPairs){checkedPairs.push(pair);pairAsset.set(`${pair.candidate.candidateId}\0${pair.requirement.opportunityId}`,pair.materialization.asset);materialByCandidate.set(pair.candidate.candidateId,pair.materialization.asset);}
  const silencePolicies=requirements.flatMap(row=>approvedSilenceRows({audioPolicy:audioPolicy.document,kind:row.kind,requirementId:row.requirementId}));
  const uniqueCandidates=[...new Map(checkedPairs.map(row=>[row.candidate.candidateId,row.candidate])).values()];
  const discovered=discoverAudioOptions({requirements,candidates:uniqueCandidates,checks:checkedPairs.map(row=>row.check),checkedPairs,audioPolicy:audioPolicy.document});
  const entries=[];
  for(const candidate of uniqueCandidates.filter(row=>discovered.options.some(option=>option.candidateId===row.candidateId))){
    const pair=checkedPairs.find(row=>row.candidate.candidateId===candidate.candidateId),asset=materialByCandidate.get(candidate.candidateId),requirement=visualRequirements.find(row=>checkedPairs.some(candidatePair=>candidatePair.candidate.candidateId===candidate.candidateId&&candidatePair.requirement.opportunityId===row.opportunityId))||pair?.requirement;
    if(!asset||!requirement)throw Object.assign(new Error(`P09 audio audition binding is incomplete for ${candidate.candidateId}`),{code:"STALE_CHECKPOINT"});
    entries.push({candidate,asset,requirement});
  }
  const audited=await auditionPAudioCandidates({context,entries,audioPolicy});auditions.push(...audited.auditions);
  // W583: an option whose candidate could not be auditioned is dropped; a requirement left with none takes the existing empty path.
  const options=discovered.options.filter(option=>auditions.some(row=>row.candidateId===option.candidateId));
  if(sourcedPairs.skipped?.length||audited.dropped.length)console.log(`P09_UNIT_SKIPS materialization=${sourcedPairs.skipped?.length||0} audition=${audited.dropped.length} ${JSON.stringify([...(sourcedPairs.skipped||[]),...audited.dropped].map(row=>({candidateId:row.candidateId,code:row.code,reason:String(row.reason||"").slice(0,160)})))}`);
  const checkpoint=audioSelectionCheckpoint({context,allocation,options,silencePolicies,requirements,auditions,audioPolicyHash:`sha256:${audioPolicy.sha256}`});
  const selection=checkpoint.selection||await selectPAudioOptions({allocation,options,opusClient:route.opusClient,approvedSilenceReasons:silencePolicies,requirements,auditions,root:context.root});
  if(!checkpoint.selection)persistAudioSelectionCheckpoint(checkpoint,{...selection,options:selection.options});
  const audioPolicyHash=`sha256:${audioPolicy.sha256}`;
  const optionSet={schemaVersion:"PAudioOptionSetV1",episodeId:context.episode,runId:context.runId,audioPolicyHash,requirements,options};
  const selectionArtifact={schemaVersion:"PAudioSelectionV1",episodeId:context.episode,runId:context.runId,audioPolicyHash,selections:selection.selections,decisionReceipt:selection.decisionReceipt};
  const cueInputs=derivePAudioCueInputs({allocation,alignment,optionSet,selection:selectionArtifact,audioPolicy});
  const materialized=[];
  for(const option of selection.options){const candidate=uniqueCandidates.find(row=>row.candidateId===option.candidateId),asset=pairAsset.get(`${option.candidateId}\0${option.requirementId}`)||materialByCandidate.get(option.candidateId);if(!candidate||!asset)throw Object.assign(new Error(`P09 selected audio option ${option.optionId} lacks current checked-pair materialization`),{code:"STALE_CHECKPOINT"});if(asset.rightsReceiptHash!==option.rightsReceipt||asset.sourceHash!==option.sourceHash||asset.kind!=="audio")throw Object.assign(new Error(`P09 selected audio option differs from B-lane source/rights materialization for ${option.optionId}: ${[asset.rightsReceiptHash!==option.rightsReceipt?"rightsReceipt":null,asset.sourceHash!==option.sourceHash?"sourceHash":null,asset.kind!=="audio"?`kind=${asset.kind}`:null].filter(Boolean).join(",")}`),{code:"RIGHTS_BLOCK"});if(!materialized.some(row=>row.assetId===asset.assetId))materialized.push(asset);}
  const music=buildMusicPlan(cueInputs);
  const sfx=buildSfxPlan(cueInputs);
  for(const plan of [music,sfx]){const check=validateAudioCuePlan(plan,cueInputs);if(!check.ok)throw Object.assign(new Error(`P09 cue plan failed validation: ${check.errors.join("; ")}`),{code:"SCHEMA_MISMATCH"});}
  const routeInfo=selection.decisionReceipt;
  const selectedAuditions=auditions.filter(row=>selection.options.some(option=>option.candidateId===row.candidateId));
  const expectedCueIds=[...music.cues,...sfx.cues].map(row=>row.cueId).sort();
  const response=await route.lunaClient.complete({task:"p09-independent-review",systemText:"Independently verify each supplied chapter's audio cues against current rights, provenance, word timing, audition evidence and approved silence policy. Return strict JSON with verdict and one cueReviews row for every expected cue ID. This review cannot change selected IDs.",userText:JSON.stringify({episodeId:context.episode,runId:context.runId,allocation,options:selection.options,selections:selection.selections,auditions:selectedAuditions,music,sfx,audioPolicy:audioPolicy.document,expectedCueIds}),jsonMode:true,responseJsonSchema:{type:"object",additionalProperties:false,required:["verdict","cueReviews"],properties:{verdict:{enum:["PASS","FAIL"]},cueReviews:{type:"array",minItems:expectedCueIds.length,maxItems:expectedCueIds.length,items:{type:"object",additionalProperties:false,required:["cueId","verdict","findings"],properties:{cueId:{enum:expectedCueIds},verdict:{enum:["PASS","FAIL"]},findings:{type:"array",maxItems:8,items:{type:"string",maxLength:500}}}}}}},requestedOutputTokens:route.lunaClient.getTaskSpec("p09-independent-review").maxTokens,mediaRefs:selectedAuditions.map(row=>({hash:row.windowHash,kind:"audio-window",durationMs:row.window.endMs-row.window.startMs}))});
  if((response?.transportStatus&&response.transportStatus!=="complete")||response?.errorClass||response?.error)throw Object.assign(new Error("P09 independent review transport failed"),{code:"AUTH_UNAVAILABLE"});
  const decision=parsePModelJson(response,{root:context.root,taskName:"p09-independent-review"}).value;
  const luna=validateLunaReceipt(response.routeEvidence,{context,taskName:"p09-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});
  const reviewedIds=(decision.cueReviews||[]).map(row=>row.cueId).sort();
  if(!luna.ok||response.routeEvidence?.provider!=="codex-subscription"||response.routeEvidence?.selectedModel!=="gpt-6-luna"||response.routeEvidence?.sessionId!==response.sessionId||response.routeEvidence?.requestId!==response.requestId||response.routeEvidence?.accountId!==response.accountId||response.routeEvidence?.transport!==response.transport||!['PASS','FAIL'].includes(decision.verdict)||JSON.stringify(reviewedIds)!==JSON.stringify(expectedCueIds)||decision.cueReviews.some(row=>row.verdict!=="PASS")||!response.sessionId||response.sessionId===routeInfo.requestId)throw Object.assign(new Error(`P09 independent reviewer route, cue coverage, or identity is invalid: ${luna.reason||"review evidence mismatch"}`),{code:"QA_BLOCK"});
  const producer=editorialProducerIdentity(routeInfo);const review={episodeId:context.episode,runId:context.runId,reviewId:`p09-${pHash({music,sfx,selectedAuditions}).slice(0,24)}`,scope:"P09_AUDIO",producerIdentity:producer,reviewerIdentity:{provider:response.provider,model:response.model,sessionId:response.sessionId,requestId:response.requestId,accountId:response.routeEvidence.accountId,transport:response.routeEvidence.transport},route:{provider:response.provider,model:response.model,reasoningEffort:"high",accountId:response.routeEvidence.accountId,transport:response.routeEvidence.transport},routeEvidence:response.routeEvidence,inputHashes:{selection:`sha256:${pHash(selection.decisionReceipt)}`,music:`sha256:${pHash(music)}`,sfx:`sha256:${pHash(sfx)}`,...Object.fromEntries(selectedAuditions.map(row=>[`audition.${row.candidateId}`,`sha256:${pHash(row)}`]))},observedMediaHashes:selectedAuditions.map(row=>`sha256:${row.windowHash}`),findings:decision.findings||[],verdict:decision.verdict,requestId:response.requestId,responseId:response.responseId,usage:response.usage||{},reviewedAt:response.completedAt||new Date().toISOString()};
  if(review.verdict!=="PASS")throw Object.assign(new Error("P09 independent review rejected the audio plans"),{code:"QA_BLOCK"});
  const selectedAssets={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:materialized};
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/audio`;
  return {outputs:[{role:"options",relativePath:`${base}/options.json`,payload:optionSet,schema:"PAudioOptionSetV1"},{role:"selection",relativePath:`${base}/selection.json`,payload:selectionArtifact,schema:"PAudioSelectionV1"},{role:"music",relativePath:`${base}/music.json`,payload:music,schema:"MusicPlanV2"},{role:"sfx",relativePath:`${base}/sfx.json`,payload:sfx,schema:"SfxPlanV2"},{role:"review",relativePath:`${base}/review.json`,payload:review,schema:"PIndependentReviewV1"},{role:"assets",relativePath:`${base}/assets.json`,payload:selectedAssets,schema:"AssetMaterializationManifestV1"},{role:"sourcing",relativePath:`${base}/sourcing.json`,payload:sourced.ledger,schema:"PAudioSourcingLedgerV1"},...selectedAuditions.map(row=>({role:`audition:${row.candidateId}`,relativePath:`${base}/auditions/${pHash({candidateId:row.candidateId,windowHash:row.windowHash}).slice(0,32)}.json`,payload:row,schema:"PAudioAuditionV2"}))],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P09",argv,produce:produceP09});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
