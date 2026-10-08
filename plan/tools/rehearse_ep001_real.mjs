#!/usr/bin/env node
// Director rehearsal: EP001 retained data through P00-P06 with real producers and gates, offline.
// SYNTHETIC: owned stills are generated test images and Luna relevance responses are recorded fakes.
// Usage: node plan/tools/rehearse_ep001_real.mjs   (prints REHEARSAL <stage> PASS / STOP lines)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isFixtureEpisode} from "../../build/tools/lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";
import {createRunConfig} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {P05_RELEVANCE_RUBRIC} from "../../build/tools/lib/p_pipeline_policy.mjs";
import {computeEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {openCheckpointStore} from "../../build/tools/lib/checkpoint_store.mjs";
import {writePArtifact} from "../../build/tools/lib/p_stage_runtime.mjs";
import {produceP00} from "../../build/tools/p00_bind_qualify.mjs";
import {produceP01} from "../../build/tools/p01_script_evidence.mjs";
import {produceP02} from "../../build/tools/p02_narration_alignment.mjs";
import {produceP03} from "../../build/tools/p03_requirements.mjs";
import {validatePxx} from "../../build/tools/lib/p_stage_gates.mjs";
import {loadBoundP00Context} from "../../build/tools/lib/p00_context.mjs";
import {loadTreatmentRegistry} from "../../build/tools/lib/treatment_registry.mjs";
import {loadTreatmentQualifications, qualificationInputsHash} from "../../build/tools/lib/qualification_identity.mjs";
import {buildCapabilitySnapshot} from "../../build/tools/lib/capability_registry.mjs";
import {hashTreatmentRegistrySnapshot} from "../../build/tools/lib/channel_profile_builder.mjs";
import {profileHash} from "../../build/tools/lib/channel_profile_validator.mjs";
import {canonicalizeForHash} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "../../build/tools/lib/p_luna_routes.mjs";
import {makeLunaReceipt} from "../../build/tools/fixtures/p_luna_transport_fixture.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The audit copy lives in the main checkout; this test also runs from lane/release worktrees under .worktrees/<id>.
const audit = [path.resolve(here, ".tmp/audit/titanic-works"), path.resolve(here, "../..", ".tmp/audit/titanic-works")].find(dir => fs.existsSync(dir)) || path.resolve(here, ".tmp/audit/titanic-works");
assert.ok(fs.existsSync(audit), "retained audit input root is available");
const temp = makeTestTempDir("w358a-p00-p03-real-");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const copy = (sourceRoot, relative, destinationRoot = temp) => {
  const source = path.join(sourceRoot, relative), destination = path.join(destinationRoot, relative);
  assert.ok(fs.existsSync(source), `declared rehearsal input exists: ${relative}`);
  fs.mkdirSync(path.dirname(destination), {recursive:true});
  fs.copyFileSync(source, destination);
  return destination;
};
const put = (relative, value) => {
  const destination = path.join(temp, relative);
  fs.mkdirSync(path.dirname(destination), {recursive:true});
  fs.writeFileSync(destination, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return destination;
};
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));

try {
  const sourceBinding = JSON.parse(fs.readFileSync(path.join(audit,"build/intake/current_input_binding.json"),"utf8"));
  const episode = sourceBinding.episode;
  const jobEntries=fs.readdirSync(path.join(audit,"production/jobs"),{withFileTypes:true}).filter(row=>row.isDirectory());
  const sourceJobDir=jobEntries.map(row=>path.join("production/jobs",row.name)).find(relative=>{
    try{return JSON.parse(fs.readFileSync(path.join(audit,relative,"job.json"),"utf8")).jobId===sourceBinding.jobId;}catch{return false;}
  });
  assert.ok(sourceJobDir,"audit contains the retained job named by the intake binding");
  const declared = [
    "build/intake/current_input_binding.json", `build/intake/${episode}.json`,
    "build/channel_project.json", "build/config/channel_profiles.json", "build/config/narration_profile.json",
    `production/reservations/${episode}/reservation.json`, ...["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json","structure.json"].map(name=>`scripts/${episode}/${name}`),
    `${sourceJobDir}/job.json`, `${sourceJobDir}/revisions/r1/narration.mp3`,
    `videos/${episode}/build/transcript/audio.json`,
  ];
  for (const relative of declared) copy(audit, relative);
  const binding = read(temp, "build/intake/current_input_binding.json");
  assert.equal(binding.episode, episode);
  assert.match(episode, /^EP\d{3}$/);
  assert.equal(isFixtureEpisode(episode), false, "real rehearsal identity is outside the synthetic fixture range");
  const job = read(temp, `${sourceJobDir}/job.json`);
  assert.equal(job.episode, episode);
  const jobId = job.jobId;
  const jobDir = path.join(temp, sourceJobDir);

  // Fill only engine-side runtime dependencies from this checkout. The episode inputs above
  // are copied individually from the audit tree; no existing P03-P06 artifact is consulted.
  for (const relative of [
    "build/config/treatment_registry.json", "build/config/delivery_profiles.json",
    "build/config/provider_contracts.json", "build/config/provider_registry.json",
    "build/config/provider_rate_limits.json", "build/config/llm_routing.json",
    "build/config/worker_orchestration.json", "build/config/treatment_qa_profiles.json",
    "build/gate_manifest.json", "build/tools/render_treatment_fixture.mjs",
    "build/tools/render_catalog_adopted_fixture.mjs", "build/tools/lib/treatment_qa_review.mjs",
    "build/tools/lib/treatment_registry.mjs", "hyperframes.lock.json", "package-lock.json",
  ]) copy(here, relative);
  fs.cpSync(path.join(here, "build/schemas"), path.join(temp, "build/schemas"), {recursive:true});
  fs.cpSync(path.join(here, "build/qualification/treatments"), path.join(temp, "build/qualification/treatments"), {recursive:true});
  fs.cpSync(path.join(here, "build/treatments"), path.join(temp, "build/treatments"), {recursive:true});

  const profileConfig = read(temp, "build/config/channel_profiles.json");
  const profileIds = Object.keys(profileConfig.profiles || {});
  assert.equal(profileIds.length, 1, "audit profile has one explicitly approved migration candidate");
  const profileId = profileConfig.profiles[profileIds[0]].profileId;
  assert.equal(profileId, profileIds[0]);
  const channel = read(temp, "build/channel_project.json");
  channel.profileId = profileId;
  channel.engineRoot = temp;
  put("build/channel_project.json", channel);

  // P00 projects the current qualified engine capability rows into the legacy approved profile
  // while retaining its original verbatim approval statement and date.
  const gateManifest = read(temp, "build/gate_manifest.json");
  const engineCommit = gateManifest.commit;
  const registry = loadTreatmentRegistry(temp);
  const qualifications = loadTreatmentQualifications({root:temp, registry});
  const capabilitySnapshot = buildCapabilitySnapshot({registry, qualifications, engineCommit, profileId, qualificationInputsHash:qualificationInputsHash(temp)});
  const profile = profileConfig.profiles[profileId];
  const approvalBefore = structuredClone(profile.userApproval);
  profile.registrySnapshotHash = hashTreatmentRegistrySnapshot(capabilitySnapshot);
  profile.profileHash = profileHash(profile);
  profileConfig.profiles[profileId] = profile;
  put("build/config/channel_profiles.json", profileConfig);
  assert.deepEqual(profile.userApproval, approvalBefore, "profile migration preserves the user's approval evidence verbatim");
  const voice = read(temp, "build/config/narration_profile.json");
  assert.equal(voice.selectedBy, "user");
  assert.equal(voice.language, "en-GB");
  assert.match(voice.voiceId, /^[A-Za-z0-9_-]+$/);

  const audioPath = "assets/TH_Converted.mp3";
  const revisionAudio = `${sourceJobDir}/revisions/r1/narration.mp3`;
  fs.mkdirSync(path.dirname(path.join(temp, audioPath)), {recursive:true});
  fs.copyFileSync(path.join(temp, revisionAudio), path.join(temp, audioPath));
  assert.equal(digest(fs.readFileSync(path.join(temp, audioPath))), binding.audio.sha256, "transiently staged narration matches the retained intake hash");

  const transcriptRelative = `videos/${episode}/build/transcript/audio.json`;
  const transcriptBytes = fs.readFileSync(path.join(temp,transcriptRelative));
  const transcript = JSON.parse(transcriptBytes.toString("utf8"));
  assert.equal(transcript.segments.flatMap(segment=>segment.words||[]).length,2961);
  assert.equal(transcript.audioDurationMs,read(temp,`build/intake/${episode}.json`).inputs.audio.durationMs);
  assert.equal(Object.hasOwn(transcript,"audioFile"),false);
  assert.equal(Object.hasOwn(transcript,"audioSha256"),false);

  const runInputHashes = {};
  const addInput = relative => { runInputHashes[relative] = `sha256:${digest(fs.readFileSync(path.join(temp, relative)))}`; };
  for (const relative of ["build/channel_project.json", "build/config/channel_profiles.json", "build/config/treatment_registry.json", "build/config/delivery_profiles.json", "build/config/llm_routing.json", `production/reservations/${episode}/reservation.json`, "build/intake/current_input_binding.json", `build/intake/${episode}.json`, "build/config/narration_profile.json", "build/gate_manifest.json", audioPath, `videos/${episode}/build/transcript/audio.json`, ...["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>`scripts/${episode}/${name}`)]) addInput(relative);
  runInputHashes["job-input-descriptor"]=`sha256:${digest(Buffer.from(canonicalizeForHash({jobId,episode,revision:job.revision??0,inputs:job.inputs||{},pipelineId:job.pipelineId||null})))}`;
  const hashCanonical = value => `sha256:${digest(Buffer.from(canonicalizeForHash(value)))}`;
  const policy = {schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true,relevanceRubric:{...P05_RELEVANCE_RUBRIC}};
  const lunaRouting=read(temp,"build/config/llm_routing.json"),lunaPolicyCheck=validateProductionLunaPolicy(lunaRouting);assert.equal(lunaPolicyCheck.ok,true);policy.productionLunaTransport={group:lunaPolicyCheck.group,taskSpecs:lunaPolicyCheck.taskSpecs,policyHash:lunaPolicyHash(lunaPolicyCheck)};
  const {loadDeliveryProfile} = await import("../../build/tools/lib/delivery_profiles.mjs");
  const delivery = loadDeliveryProfile(temp, channel.deliveryProfileId || null);
  // A temp copy is not a git checkout, so bind the adopted tree the way an adopted release does.
  const adoptedEngineTreeHash = computeEngineTreeHash(here).hash;
  fs.mkdirSync(path.join(temp,"build/runtime"),{recursive:true});
  fs.writeFileSync(path.join(temp,"build/runtime/engine_release_adoption.json"),`${JSON.stringify({engineTreeHash:adoptedEngineTreeHash},null,2)}
`);
  const runConfig = createRunConfig({episodeId:episode,channelId:channel.slug,engineCommit,adoptedEngineTreeHash,profileHash:`sha256:${profile.profileHash}`,policyHash:hashCanonical(policy),capabilitySnapshotHash:hashCanonical(capabilitySnapshot),deliveryProfileHash:`sha256:${delivery.sha256}`,providerContractHashes:{contracts:`sha256:${digest(fs.readFileSync(path.join(temp,"build/config/provider_contracts.json")))}`},inputHashes:runInputHashes,reasoningEffort:"medium"});
  const runId = runConfig.runId;
  const paths = {base:path.join(temp,"build/runtime/pipeline",episode),run:path.join(temp,"build/runtime/pipeline",episode,"runs",runId),receipts:path.join(temp,"build/runtime/pipeline",episode,"receipts"),attempt:path.join(temp,"build/runtime/pipeline",episode,"runs",runId,"attempt")};
  fs.mkdirSync(paths.run,{recursive:true}); fs.mkdirSync(paths.receipts,{recursive:true});
  const context = {root:temp,episode,jobId,jobDir,runId,stageRunId:"w358a-real-rehearsal",paths,profile,capabilitySnapshot,policy,deliveryProfile:delivery,runConfig,checkpointStore:openCheckpointStore({root:temp,runId}),services:{}};
  const persist = async (stageId, outputs) => {
    const normalized=[];
    for (const output of outputs) {
      const row=await writePArtifact({context:{...context,stageId},...output});
      const {manifest:_manifest,...plain}=row; normalized.push(plain);
    }
    const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId,runId,stageId,stageRunId:`${context.stageRunId}-${stageId}`,producerVersion:"p-stage-v1",inputHashes:runInputHashes,dependencies:[],outputs:normalized,workUnits:[],gate:{id:`${stageId.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:`sha256:${digest(JSON.stringify(normalized))}`},completedAt:new Date().toISOString()};
    fs.writeFileSync(path.join(paths.receipts,`${stageId}.json`),JSON.stringify(receipt,null,2));
    return normalized.map(row=>({...row,payload:JSON.parse(fs.readFileSync(path.join(temp,row.path),"utf8"))}));
  };

  const p00 = await produceP00(context);
  const p00Rows = await persist("P00",p00.outputs);
  assert.equal(validatePxx.P00({context,outputs:p00Rows,phase:"post"}).ok,true);
  const bound = loadBoundP00Context({root:temp,episode,runId});
  assert.equal(bound.profile.profileId,profileId);
  assert.equal(bound.contextHash.length,64);

  // Recorded per-chapter P01 responses: retained claim/source bindings only; typed context comes from the S06 anchors.
  const anchored={status:"NOT_APPLICABLE",reason:"retained S06 anchors bind this field"};
  const chapterResponse=chapterRequest=>({chapterId:chapterRequest.chapter.chapterId,beats:chapterRequest.beats.map(beat=>({beatId:beat.id,claimIds:beat.claimIds||[],entityIds:anchored,dateIds:anchored,placeIds:anchored,actionIds:anchored,sourceRefIds:beat.sourceIds||[],negativeContextIds:anchored}))});
  context.stageId="P01";context.services.lunaClient={getTaskSpec:task=>task==="p01-context-extract"?{maxTokens:16000}:null,call:async(task,input)=>{const request=JSON.parse(input.userText),chapterRequest=request.chapter?request:JSON.parse(request.request);const text=JSON.stringify(chapterResponse(chapterRequest));return{text,routeEvidence:makeLunaReceipt({context,taskName:task,accountId:"codex-b",transport:"codex-session",requestId:"p01-fixture-request",responseId:"p01-fixture-response",text,requestedOutputTokens:input.requestedOutputTokens})};}};
  context.services.opusClient={call:async()=>{throw new Error("unexpected editorial adjudication in deterministic rehearsal");}};

  const p01 = await produceP01(context);
  const p01Rows = await persist("P01",p01.outputs);
  { const gate=validatePxx.P01({context,outputs:p01Rows,phase:"post"}); assert.equal(gate.ok,true,JSON.stringify(gate.errors||gate)); }
  const changedDuration = {...transcript,audioDurationMs:transcript.audioDurationMs+1};
  fs.writeFileSync(path.join(temp,transcriptRelative),JSON.stringify(changedDuration));
  await assert.rejects(()=>produceP02(context),error=>error.code==="NARRATION_ALIGNMENT_AUDIO_MISMATCH");
  fs.writeFileSync(path.join(temp,transcriptRelative),transcriptBytes);
  assert.deepEqual(fs.readFileSync(path.join(temp,transcriptRelative)),transcriptBytes,"retained transcript remains byte-identical after the negative case");
  const p02 = await produceP02(context);
  const p02Rows = await persist("P02",p02.outputs);
  assert.equal(validatePxx.P02({context,outputs:p02Rows,phase:"post"}).ok,true);
  const p03 = await produceP03(context);
  const p03Rows = await persist("P03",p03.outputs);
  assert.equal(validatePxx.P03({context,outputs:p03Rows,phase:"post"}).ok,true);

  // ---- SCRATCH CONTINUATION (director rehearsal, not committed) ----
  const {produceP04}=await import("../../build/tools/p04_discovery.mjs");const {produceP05}=await import("../../build/tools/p05_checks.mjs");const {produceP06}=await import("../../build/tools/p06_inventory_gate.mjs");
  const ffmpegPath=(await import("ffmpeg-static")).default;const {spawnSync}=await import("node:child_process");
  put("build/config/media_library_roots.json",{schemaVersion:2,roots:[{path:"assets/rehearsal",role:"subject-media",note:"synthetic rehearsal stills"}],excludeDirectoryNames:[]});
  for(const name of ["dam-a","dam-b","dam-c"]){const file=path.join(temp,"assets/rehearsal",`${name}.png`);fs.mkdirSync(path.dirname(file),{recursive:true});const r=spawnSync(ffmpegPath,["-y","-f","lavfi","-i",`testsrc2=s=1920x1080`,"-frames:v","1",file],{shell:false});assert.equal(r.status,0,"ffmpeg still");put(`assets/rehearsal/${name}.png.rights.json`,{status:"KNOWN",license:"owned",statement:"Synthetic rehearsal still",evidenceUri:"https://example.test/rights/owned"});}
  const stage=async(id,produce)=>{context.stageId=id;let out;try{out=await produce(context);}catch(error){console.log(`REHEARSAL STOP ${id} PRODUCER`,error.code||"",error.message.slice(0,600));throw error;}{const {validate:v}=await import("../../build/tools/lib/schema_check.mjs");const set=JSON.parse(fs.readFileSync(path.join(here,"build/schemas/PipelineArtifactSetV1.schema.json"),"utf8"));for(const o of out.outputs){if(o.schema!=="PipelineArtifactSetV1")continue;const br=set.oneOf.find(b=>b.properties.kind.const===o.payload.kind);if(!br)continue;for(const [i,item] of (o.payload.items||[]).entries()){const e=v(item,br.properties.items.items);if(e.length){console.log("ITEM-ERR",o.role,i,JSON.stringify(e.slice(0,6)));break;}}}}const rows=await persist(id,out.outputs);const gate=validatePxx[id]({context,outputs:rows,phase:"post"});const g=gate?.then?await gate:gate;if(!g.ok){console.log(`REHEARSAL STOP ${id} GATE`,JSON.stringify(g.errors||g).slice(0,1500));throw new Error(`${id} gate`);}console.log(`REHEARSAL ${id} PASS`,out.outputs.map(o=>o.role).join(","));return rows;};
  context.services.providerFrontier=({context:ctx})=>({frontier:{runId:ctx.runId,status:"completed",queryLedger:[],candidateLedger:[],candidateRecords:[]},providerPreflight:{schemaVersion:"ProviderPreflightV1",current:true,providers:[],checkedAt:new Date().toISOString()},allProviderIds:[],eligibleProviderIds:[]});
  // SYNTHETIC recorded Luna relevance: every protected term SATISFIED (rehearsal only).
  const canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
  let relCalls=0;
  context.services.p05RelevanceTransport=context.services.p06RelevanceTransport=async({task,evidence})=>{relCalls++;const pc=evidence.protectedContext;const row=term=>({term,verdict:"SATISFIED",evidence:"synthetic rehearsal observation"});
    const value={candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,score:85,coverage:0.9,matchedTerms:[],queryTerms:[],warning:false,...(pc?.mode==="structured"?{protectedContextAssessment:{schemaVersion:"PProtectedContextAssessmentV1",candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,protectedContextHash:crypto.createHash("sha256").update(JSON.stringify(canon(pc))).digest("hex"),entities:pc.entities.map(row),places:pc.places.map(row),eras:pc.eras.map(row),exclusions:pc.exclusions.map(row)}}:{})};
    if(relCalls===1&&value.protectedContextAssessment){const {validateProtectedContextAssessment}=await import("../../build/tools/lib/provider_protected_context.mjs");console.log("ASSESS-DEBUG",JSON.stringify(validateProtectedContextAssessment({assessment:value.protectedContextAssessment,candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,protectedContext:pc})).slice(0,800));}
    const text=JSON.stringify(value);return {text,authoredBy:{provider:"codex-subscription",model:"gpt-6-luna"},routeEvidence:makeLunaReceipt({context,taskName:task,accountId:"codex-b",transport:"codex-session",requestId:`rel-${relCalls}`,responseId:`rel-resp-${relCalls}`,text,requestedOutputTokens:1500})};};
  await stage("P04",produceP04);
  {const r5=await stage("P05",produceP05);const ch=r5.find(r=>r.role==="checks").payload.items;const by={};for(const c of ch){by[c.decision]=(by[c.decision]||0)+1;}console.log("P05 DECISIONS",JSON.stringify(by));{const c=r5.find(r=>r.role==="candidates").payload.items[0];console.log("P05 CAND",JSON.stringify({fs:c.fieldStates,tech:c.technical,src:c.sourceUrl}));}const bad=ch.find(c=>c.decision!=="ACCEPT"&&c.decision!=="PASS");if(bad){const ctx=r5.find(r=>r.role==="check-contexts").payload.items.find(c=>c.requirement.opportunityId===bad.requirementId)?.requirement;const caps=Object.fromEntries(context.capabilitySnapshot.treatments.map(t=>[t.id,[t.status,t.requiredDataKinds]]));console.log("CAP-DEBUG",JSON.stringify({tre:ctx?.candidateTreatmentIds,kinds:ctx?.dataRefs?.map(d=>d.kind),rows:(ctx?.candidateTreatmentIds||[]).map(id=>[id,caps[id]])}));}if(bad)console.log("P05 SAMPLE",JSON.stringify(bad.checks.map(x=>({t:x.type,s:x.status,r:x.reason}))).slice(0,1500));}
  context.services.p06GapRecovery=async({gaps,round})=>{console.log("P06 GAPS",round,gaps.length,JSON.stringify(gaps.slice(0,2).map(g=>({id:g.opportunityId,kind:g.kind,req:g.requiredness,tre:(g.candidateTreatmentIds||[]).slice(0,6),data:g.dataRefs?.map(d=>d.kind)}))));return gaps.map(g=>({gapId:g.opportunityId,disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"rehearsal has no recovery",retryable:false}}));};
  try{await stage("P06",produceP06);}catch(e){const {buildInventorySummary}=await import("../../build/tools/lib/inventory_summary.mjs").catch(()=>({}));throw e;}
} finally {
  removeTempDirSafe(temp);
}
