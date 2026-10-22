#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {isFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {createRunConfig} from "./lib/stage_input_fingerprint.mjs";
import {stageGateContentHash} from "./lib/stage_retry_store.mjs";
import {P05_RELEVANCE_RUBRIC} from "./lib/p_pipeline_policy.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {produceP00} from "./p00_bind_qualify.mjs";
import {produceP01} from "./p01_script_evidence.mjs";
import {produceP02} from "./p02_narration_alignment.mjs";
import {produceP03} from "./p03_requirements.mjs";
import {validatePxx} from "./lib/p_stage_gates.mjs";
import {loadBoundP00Context} from "./lib/p00_context.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {loadTreatmentQualifications, qualificationInputsHash} from "./lib/qualification_identity.mjs";
import {buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {migrateAdaptiveTreatmentProfile, profileHash} from "./lib/channel_profile_validator.mjs";
import {canonicalizeForHash} from "./lib/stage_input_fingerprint.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./lib/p_luna_routes.mjs";
import {makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = path.join(here, "build/tools/fixtures/w358_real");
assert.ok(fs.existsSync(fixtureRoot), "committed retained rehearsal inputs are available");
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
  const sourceBinding = JSON.parse(fs.readFileSync(path.join(fixtureRoot,"build/intake/current_input_binding.json"),"utf8"));
  const episode = sourceBinding.episode;
  const jobEntries=fs.readdirSync(path.join(fixtureRoot,"production/jobs"),{withFileTypes:true}).filter(row=>row.isDirectory());
  const sourceJobDir=jobEntries.map(row=>path.join("production/jobs",row.name)).find(relative=>{
    try{return JSON.parse(fs.readFileSync(path.join(fixtureRoot,relative,"job.json"),"utf8")).jobId===sourceBinding.jobId;}catch{return false;}
  });
  assert.ok(sourceJobDir,"fixture contains the retained job named by the intake binding");
  const declared = [
    "build/intake/current_input_binding.json", `build/intake/${episode}.json`,
    "build/channel_project.json", "build/config/channel_profiles.json", "build/config/narration_profile.json", "build/config/titanic_works_audio_policy.json", "build/intelligence/channel_profile.json", "research/channels/engineering-megaprojects/channel_standards.json",
    `production/reservations/${episode}/reservation.json`, ...["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json","structure.json"].map(name=>`scripts/${episode}/${name}`),
    `${sourceJobDir}/job.json`,
    `videos/${episode}/build/transcript/audio.json`,
  ];
  for (const relative of declared) copy(fixtureRoot, relative);
  // Real A04 sources.json also carries the research ledger's unverifiable questions, unsourced and cited by no beat
  // (EP001 2026-10-22: 12 of 97 failed P01's final-claim source rule). The fixture held only verified claims.
  const sourcesRelative = `scripts/${episode}/sources.json`, retainedSources = read(temp, sourcesRelative);
  const researchQuestions = [{id: "RQ-unsourced-1", status: "unverifiable", claim: "How deep was the excavation to bedrock?", safe_wording: "How deep was the excavation to bedrock?", support: [], sourceIds: []},
    {id: "RQ-unsourced-2", status: "unverifiable", claim: "What grouting sealed the foundation rock?", safe_wording: "What grouting sealed the foundation rock?", support: [], sourceIds: []}];
  fs.writeFileSync(path.join(temp, sourcesRelative), `${JSON.stringify({...retainedSources, claims: [...retainedSources.claims, ...researchQuestions]}, null, 2)}\n`);
  const sourcesDigest = crypto.createHash("sha256").update(fs.readFileSync(path.join(temp, sourcesRelative))).digest("hex");
  for (const [relative, sections] of [[`scripts/${episode}/authoring_manifest.json`, ["inputs", "outputs"]], [`scripts/${episode}/standards_preflight.json`, ["inputHashes"]]]) {
    const record = read(temp, relative);
    for (const section of sections) if (record[section]?.[sourcesRelative]) record[section][sourcesRelative] = sourcesDigest;
    fs.writeFileSync(path.join(temp, relative), `${JSON.stringify(record, null, 2)}\n`);
  }
  let binding = read(temp, "build/intake/current_input_binding.json");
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
    "build/config/media_review_policy.json", "build/config/channel_target_locks.json", "build/config/platform_compliance_policy.json", "build/config/platform_compliance_locks.json", "build/config/treatment_categories.json",
    "build/gate_manifest.json", "build/tools/render_treatment_fixture.mjs",
    "build/tools/render_catalog_adopted_fixture.mjs", "build/tools/lib/treatment_qa_review.mjs",
    "build/tools/lib/treatment_registry.mjs", "hyperframes.lock.json", "package-lock.json",
  ]) copy(here, relative);
  fs.cpSync(path.join(here, "build/schemas"), path.join(temp, "build/schemas"), {recursive:true});
  fs.cpSync(path.join(here, "build/qualification/treatments"), path.join(temp, "build/qualification/treatments"), {recursive:true});
  fs.cpSync(path.join(here, "build/treatments"), path.join(temp, "build/treatments"), {recursive:true});

  const profileConfig = read(temp, "build/config/channel_profiles.json");
  const profileIds = Object.keys(profileConfig.profiles || {});
  // Snapshot date: current retained Titanic Works EP001 inputs, captured 2026-10-16.
  assert.deepEqual(profileIds, ["titanic-works"], "snapshot has one explicitly approved migration candidate");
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
  const profile = migrateAdaptiveTreatmentProfile(profileConfig.profiles[profileId]);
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
  // The real narration is over the fixture size limit. Stage a tiny deterministic MP3-header stub,
  // then rebind only the temporary intake copies so P02 still proves exact byte-to-hash binding.
  const stubAudio = Buffer.alloc(417);
  stubAudio.set([0xff,0xfb,0x90,0x64]);
  const stubAudioSha256 = digest(stubAudio);
  binding.audio.sha256 = stubAudioSha256;
  put("build/intake/current_input_binding.json", binding);
  const stagedIntake = read(temp, `build/intake/${episode}.json`);
  stagedIntake.inputs.audio.sha256 = stubAudioSha256;
  stagedIntake.inputs.audio.bytes = stubAudio.length;
  put(`build/intake/${episode}.json`, stagedIntake);
  const stagedRevisionAudio = path.join(temp, revisionAudio);
  fs.mkdirSync(path.dirname(stagedRevisionAudio), {recursive:true});
  fs.writeFileSync(stagedRevisionAudio, stubAudio);
  fs.mkdirSync(path.dirname(path.join(temp, audioPath)), {recursive:true});
  fs.copyFileSync(path.join(temp, revisionAudio), path.join(temp, audioPath));
  binding = read(temp, "build/intake/current_input_binding.json");
  assert.equal(digest(fs.readFileSync(path.join(temp, audioPath))), binding.audio.sha256, "transiently staged narration matches the retained intake hash");
  assert.deepEqual(profile.audioPolicyRef, {path:"build/config/titanic_works_audio_policy.json",sha256:"4790f172a0213be08c80776f400821d9d82eb392e72e5ecbfda472a04e0edbe8"}, "snapshot keeps its approved audio policy reference");

  const transcriptRelative = `videos/${episode}/build/transcript/audio.json`;
  const transcriptBytes = fs.readFileSync(path.join(temp,transcriptRelative));
  const transcript = JSON.parse(transcriptBytes.toString("utf8"));
  assert.equal(transcript.segments.flatMap(segment=>segment.words||[]).length,2961); // Snapshot date 2026-10-16.
  assert.equal(transcript.audioDurationMs,read(temp,`build/intake/${episode}.json`).inputs.audio.durationMs);
  assert.equal(Object.hasOwn(transcript,"audioFile"),false);
  assert.equal(Object.hasOwn(transcript,"audioSha256"),false);

  const runInputHashes = {};
  const addInput = relative => { runInputHashes[relative] = `sha256:${digest(fs.readFileSync(path.join(temp, relative)))}`; };
  for (const relative of ["build/channel_project.json", "build/config/channel_profiles.json", "build/config/media_review_policy.json", "build/config/titanic_works_audio_policy.json", "build/config/channel_target_locks.json", "build/config/platform_compliance_policy.json", "build/config/platform_compliance_locks.json", "build/config/treatment_categories.json", "build/config/treatment_registry.json", "build/config/delivery_profiles.json", "build/config/llm_routing.json", `production/reservations/${episode}/reservation.json`, "build/intake/current_input_binding.json", `build/intake/${episode}.json`, "build/config/narration_profile.json", "build/intelligence/channel_profile.json", "research/channels/engineering-megaprojects/channel_standards.json", "build/gate_manifest.json", audioPath, `videos/${episode}/build/transcript/audio.json`, ...["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>`scripts/${episode}/${name}`)]) addInput(relative);
  // W540: the freeze binds the gate manifest as P00's pinned gate content (release re-pins do not change run identity).
  fs.cpSync(path.join(here,"build/tools/lib/p_stage_gates"),path.join(temp,"build/tools/lib/p_stage_gates"),{recursive:true});
  for(let number=0;number<=13;number++){const stage=`P${String(number).padStart(2,"0")}`;runInputHashes[`build/tools/lib/p_stage_gates/${stage}.mjs`]=stageGateContentHash(temp,stage);}
  runInputHashes["build/gate_manifest.json"]=runInputHashes["build/tools/lib/p_stage_gates/P00.mjs"];
  runInputHashes["job-input-descriptor"]=`sha256:${digest(Buffer.from(canonicalizeForHash({jobId,episode,revision:job.revision??0,inputs:job.inputs||{},pipelineId:job.pipelineId||null})))}`;
  const hashCanonical = value => `sha256:${digest(Buffer.from(canonicalizeForHash(value)))}`;
  const policy = {schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true,relevanceRubric:{...P05_RELEVANCE_RUBRIC}};
  policy.audioPolicyRef = profile.audioPolicyRef;
  policy.audioPolicyHash = `sha256:${profile.audioPolicyRef.sha256}`;
  const lunaRouting=read(temp,"build/config/llm_routing.json"),lunaPolicyCheck=validateProductionLunaPolicy(lunaRouting);assert.equal(lunaPolicyCheck.ok,true);policy.productionLunaTransport={group:lunaPolicyCheck.group,taskSpecs:lunaPolicyCheck.taskSpecs,policyHash:lunaPolicyHash(lunaPolicyCheck)};
  const {loadDeliveryProfile} = await import("./lib/delivery_profiles.mjs");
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
  const context = {root:temp,episode,jobId,jobDir,runId,stageRunId:"w358a-real-rehearsal",paths,profile,capabilitySnapshot,policy,deliveryProfile:delivery,runConfig,checkpointStore:openCheckpointStore({root:temp,runId}),services:{verifyAdoptedRelease:()=>({engineTreeHash:"0".repeat(64)}),
    // Fixture runs never call a real model: a stub editorial planner returns one plan per shot (P03 visual plan).
    pRouteClients:{opusClient:{getTaskSpec:()=>({model:"claude-opus-5-5",provider:"fixture"}),async call(_task,request){const payload=JSON.parse(request.userText);
      return {text:JSON.stringify({shots:payload.shots.map(shot=>({shotId:shot.shotId,visualRole:"process",idealShot:"fixture shot",subject:"dam",place:"Black Canyon",era:{label:"1930s",fromYear:1931,toYear:1936},mustShow:[],mustAvoid:[],queries:{literal:"Hoover Dam",location:null,action:null,era:null,generic:"dam construction"}}))})};}}}}};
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
  assert.equal((await validatePxx.P00({context,outputs:p00Rows,phase:"post"})).ok,true);
  const bound = loadBoundP00Context({root:temp,episode,runId});
  assert.equal(bound.profile.profileId,profileId);
  assert.equal(bound.contextHash.length,64);

  // Recorded per-chapter P01 responses: retained claim/source bindings only; typed context comes from the S06 anchors.
  const anchored={status:"NOT_APPLICABLE",reason:"retained S06 anchors bind this field"};
  const chapterResponse=chapterRequest=>({chapterId:chapterRequest.chapter.chapterId,beats:chapterRequest.beats.map(beat=>({beatId:beat.id,claimIds:beat.claimIds||[],entityIds:anchored,dateIds:anchored,placeIds:anchored,actionIds:anchored,sourceRefIds:beat.sourceIds||[],negativeContextIds:anchored}))});
  context.stageId="P01";context.services.lunaClient={getTaskSpec:task=>task==="p01-context-extract"?{maxTokens:16000}:null,call:async(task,input)=>{const request=JSON.parse(input.userText),chapterRequest=request.chapter?request:JSON.parse(request.request);const text=JSON.stringify(chapterResponse(chapterRequest));return{text,routeEvidence:makeLunaReceipt({context,taskName:task,accountId:"codex-b",transport:"codex-session",requestId:"p01-fixture-request",responseId:"p01-fixture-response",text,requestedOutputTokens:input.requestedOutputTokens})};}};
  context.services.opusClient={call:async()=>{throw new Error("unexpected editorial adjudication in deterministic rehearsal");}};

  const p01 = await produceP01(context);
  { const scriptPackage = p01.outputs.find(output => output.role === "script-package").payload, cited = new Set(read(temp, `scripts/${episode}/beats.json`).beats.flatMap(beat => beat.claimIds || []));
    assert.deepEqual(scriptPackage.claims.map(claim => claim.claimId ?? claim.id).sort(), [...cited].sort(), "the package carries exactly the claims the script cites");
    assert.ok(!scriptPackage.claims.some(claim => String(claim.claimId ?? claim.id).startsWith("RQ-unsourced")), "uncited research questions stay out of the package"); }
  const p01Rows = await persist("P01",p01.outputs);
  { const gate=(await validatePxx.P01({context,outputs:p01Rows,phase:"post"})); assert.equal(gate.ok,true,JSON.stringify(gate.errors||gate)); }
  const changedDuration = {...transcript,audioDurationMs:transcript.audioDurationMs+1};
  fs.writeFileSync(path.join(temp,transcriptRelative),JSON.stringify(changedDuration));
  await assert.rejects(()=>produceP02(context),error=>error.code==="NARRATION_ALIGNMENT_AUDIO_MISMATCH");
  fs.writeFileSync(path.join(temp,transcriptRelative),transcriptBytes);
  assert.deepEqual(fs.readFileSync(path.join(temp,transcriptRelative)),transcriptBytes,"retained transcript remains byte-identical after the negative case");
  const p02 = await produceP02(context);
  const p02Rows = await persist("P02",p02.outputs);
  assert.equal((await validatePxx.P02({context,outputs:p02Rows,phase:"post"})).ok,true);
  // F21: the locked Titanic Works floors (maps, 3D, data, annotation over real media) are reachable on real EP001 at P03: the
  // projection passes with the floor gate on, and tracked-annotation rows exist (P06 grounds each candidate before it is tracked).
  const p03 = await produceP03(context);
  assert(p03.outputs.find(row=>row.role==="opportunities").payload.items.some(row=>(row.candidateTreatmentIds||[]).includes("tracked-annotation")),"real EP001 has tracked-annotation opportunities");
  const p03Rows = await persist("P03",p03.outputs);
  { const gate=await validatePxx.P03({context,outputs:p03Rows,phase:"post"}); assert.equal(gate.ok,true,JSON.stringify(gate.errors||gate).slice(0,1500)); }

  const scriptPackage=JSON.parse(fs.readFileSync(path.join(temp,`scripts/${episode}/script_package.v2.json`),"utf8"));
  const alignment=JSON.parse(fs.readFileSync(path.join(temp,`videos/${episode}/build/transcript/narration_alignment.v1.json`),"utf8"));
  const bindingArtifact=p02Rows.find(row=>row.role==="alignment-binding").payload;
  const opportunities=p03Rows.find(row=>row.role==="opportunities").payload.items;
  assert.equal(scriptPackage.chapters.length,8); // Snapshot date 2026-10-16.
  assert.equal(scriptPackage.beats.length,50); // Snapshot date 2026-10-16.
  assert.ok(scriptPackage.entities.length>0&&scriptPackage.beats.every(beat=>beat.entityIds.every(id=>scriptPackage.entities.some(row=>row.entityId===id))),"typed context rows are projected from retained S06 anchors");
  assert.equal(alignment.words.length,2961); // Snapshot date 2026-10-16.
  assert.equal(bindingArtifact.chapterWordSpans.length,8);
  assert.equal(bindingArtifact.beatWordSpans.length,50);
  assert.equal(bindingArtifact.audioInput.audioSha256,binding.audio.sha256);
  assert.equal(bindingArtifact.audioInput.audioPath,audioPath);
  assert.ok(opportunities.length>0);
  assert.ok(opportunities.some(row=>/:shot-\d{2,}$/.test(row.ruleId)),"long retained beats split into measured-pacing shots");
  assert.ok(opportunities.every(row=>row.status==="DERIVED"&&Array.isArray(row.dataRefs)));
  assert.equal(fs.existsSync(path.join(temp,"build/runtime/pipeline",episode,"receipts/P04.json")),false);
  console.log("W358A real-data P00-P03 rehearsal PASS: titanic-works profile, retained voice, eight chapters, fifty beats, 2961 words, bound audio, typed opportunities.");
} finally {
  removeTempDirSafe(temp);
}
