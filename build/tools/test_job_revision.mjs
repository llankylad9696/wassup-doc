#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {publishJobRevision,validateStructureBindsToScript} from "./lib/job_revision.mjs";
import {AutopilotSupervisor,validateManifest,workflowRetryCauseForStage,inputChangeRetriesUsed} from "./lib/autopilot_supervisor.mjs";
import {computeStageInputFingerprint} from "./lib/stage_input_fingerprint.mjs";
import {readStageJournal} from "./lib/stage_journal.mjs";
import {prepareEpisodeIntake} from "./lib/episode_intake.mjs";
import {bindDirectorStructure} from "./validate_script_package.mjs";
import {createAutopilotExecutor} from "./autopilot.mjs";
import {beginStage} from "./lib/stage_journal.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const roots=[], temp=()=>{const root=makeTestTempDir("w86-job-revision-");roots.push(root);return root;};
const put=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const require=createRequire(import.meta.url),ffmpeg=require("ffmpeg-static");
function audioBytes(frequency=440){const stem=path.join(os.tmpdir(),`w86-audio-${crypto.randomUUID()}`),output=`${stem}.mp3`,result=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i",`sine=frequency=${frequency}:duration=1`,"-codec:a","libmp3lame","-q:a","9",output],{encoding:"utf8",windowsHide:true});if(result.status!==0)throw new Error(`fixture MP3 encode failed: ${result.stderr}`);const bytes=fs.readFileSync(output);fs.rmSync(output,{force:true});return bytes;}
const phrase="The old harbour wall bent under the storm while the rescue crew watched from the eastern pier.",
  paragraphs=[phrase,...["first","second","third","fourth","fifth","sixth","seventh","eighth","ninth","tenth","eleventh"].map((word,i)=>`During ${word} field observation the crew checked the signal lamps before the next wave arrived, and a careful recorder documented the movement of water across the eastern harbour. The team compared the old records with what the rescue workers could see from the pier.`)];
const script=(tag="")=>`Title: ${tag}\n\n${paragraphs.join("\n\n")}`;
const transcript=audio=>JSON.stringify({text:paragraphs.join(" "),words:[],audioSha256:hash(audio)});
const structureFor=text=>{const spoken=text.split(/\n\n/).slice(1);return {hook:{physicalContradictionPhrase:"old harbour wall bent under the storm",stakePhrase:"rescue crew watched from the eastern pier",promisePhrase:"The old harbour wall bent under the storm while the rescue crew watched from the eastern pier"},firstMechanismPayoff:{anchor:spoken[3]},rehooks:[{anchor:spoken[2]}],openLoops:[{open:spoken[4],payoff:spoken[5]}]};};
{
  // Title-bound promise: the revision intake and S06's binder share lib/director_structure.mjs semantics.
  const titleText=["# Title","The old harbour wall bent under the storm while the rescue crew watched from the eastern pier.","Second paragraph is here.","Third paragraph arrives now.","Fourth paragraph explains it.","Fifth paragraph opens a loop.","Sixth paragraph closes it."].join("\n\n");
  const declared={...structureFor(titleText),hook:{...structureFor(titleText).hook,promisePhrase:"Harbour wall running out of time",promiseBindsTo:"title"}};
  assert.throws(()=>validateStructureBindsToScript({...declared,hook:{...declared.hook,promiseBindsTo:undefined}},titleText),/hook promise anchor must bind/,"an unspoken promise fails when it is not declared title-bound");
  assert.ok(validateStructureBindsToScript(declared,titleText).anchors>0,"a title-bound promise needs no narration span");
  assert.throws(()=>validateStructureBindsToScript({...declared,hook:{...declared.hook,promiseBindsTo:"thumbnail"}},titleText),/promiseBindsTo must be "title"/);
}
{
  // A revision-invalidated stage gets a fresh workflow generation instead of reusing pre-revision COMPLETED orders.
  const revised={revision:1,state:{status:"claimed",revisionInvalidatedStages:["S05","S06"],revision:{to:{audioSha256:"a".repeat(64)}},revisionAdoptedAt:"2026-09-26T10:00:00.000Z"}};
  assert.equal(workflowRetryCauseForStage(revised,{id:"S05"})?.kind,"job-revision","an invalidated stage re-runs under a revision generation");
  assert.equal(workflowRetryCauseForStage(revised,{id:"S07"}),null,"an unaffected stage keeps its completed generation");
  assert.equal(workflowRetryCauseForStage(revised,{id:"S05"}).id,workflowRetryCauseForStage(revised,{id:"S05"}).id,"the revision generation id is stable (idempotent re-entry)");
}
assert.equal(inputChangeRetriesUsed({engineTreeHash:"b".repeat(64),lastRetryEngine:"a".repeat(64),stageRetries:1,priorInputRetries:1}),0,"a newly adopted engine release restores one input-change retry");
assert.equal(inputChangeRetriesUsed({engineTreeHash:"a".repeat(64),lastRetryEngine:"a".repeat(64),stageRetries:1,priorInputRetries:1}),1,"the same engine release does not grant another retry");
assert.equal(inputChangeRetriesUsed({engineTreeHash:null,stageRetries:0,priorInputRetries:1}),1,"a non-engine input change keeps the per-stage budget");
assert.equal(inputChangeRetriesUsed({engineTreeHash:"b".repeat(64),stageRetries:2,priorInputRetries:3}),3,"missing prior engine identity preserves retry counts by default");
assert.equal(inputChangeRetriesUsed({engineTreeHash:"b".repeat(64),stageRetries:2,priorInputRetries:3,engineChangeConfirmed:true}),0,"explicit adopted-engine confirmation resets retry counts");
assert.equal(inputChangeRetriesUsed({engineTreeHash:"b".repeat(64),lastRetryEngine:"b".repeat(64),stageRetries:2,priorInputRetries:3}),3,"same recorded engine identity retains retry counts");
const policy={schemaVersion:1,productionMode:"codex-only",intakeRoot:"production/inbox",activeRoot:"production/jobs",completedRoot:"production/completed",retryLimit:3,noProgressLimit:2,leaseTimeoutSeconds:30,costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-model",allowHeavyEscalation:false}};
function fixture({status="claimed",revision=0,lastProgressStage="S06",failure=null}={}){
  const root=temp(),jobId="fixture-revision",episode="EP991",jobDir=path.join(root,"production/jobs",jobId),reservation=path.join(root,"production/reservations",episode,"reservation.json");
  fs.mkdirSync(path.join(root,"production/inbox"),{recursive:true});
  put(root,"production/SUPERVISOR_POLICY.json",JSON.stringify(policy));put(root,"build/config/failure_policy.json",fs.readFileSync(path.join(process.cwd(),"build/config/failure_policy.json")));put(root,"production/EXECUTION_MAP.json",JSON.stringify({stages:[{id:"S04",name:"intake",stageRunnerName:"episode-intake",evidence:["build/intake/EP###.json","build/intake/current_input_binding.json"]},{id:"S05",name:"transcription",stageRunnerName:"transcription",requires:["S04"],evidence:["videos/EP###/build/transcript/audio.json"],inputs:["assets/TH_Converted.mp3"]},{id:"S06",name:"script",stageRunnerName:"script-validation",requires:["S05"],evidence:["scripts/EP###/script.md"],inputs:["scripts/EP###/structure.json"]},{id:"S07",name:"briefing",stageRunnerName:"session-briefing",requires:["S06"],evidence:["build/briefing_ack.json"]},{id:"S08",name:"independent-local",stageRunnerName:"independent-local",inputs:["build/briefing_ack.json"]}],failureInputFingerprint:{}}));
  const oldAudio=audioBytes(440),oldScript=script("old"),audioRel="r0/narration.mp3",scriptRel="r0/script.md",transcriptRel="r0/transcript.json";
  put(root,`production/jobs/${jobId}/${audioRel}`,oldAudio);put(root,`production/jobs/${jobId}/${scriptRel}`,oldScript);put(root,`production/jobs/${jobId}/${transcriptRel}`,transcript(oldAudio));
  put(root,"production/jobs/fixture-revision/job.json",JSON.stringify({jobId,episode,revision,inputs:{audio:audioRel,script:scriptRel,transcript:transcriptRel},sourceHashes:{audio:hash(oldAudio),script:hash(oldScript)},state:{status,lastProgressStage,failure,failureDisposition:failure?{class:"creative-quality"}:null}}));
  put(root,`production/reservations/${episode}/reservation.json`,JSON.stringify({episode,jobId}));put(root,"build/intelligence/channel_profile.json",JSON.stringify({audience:{language:"en-US"}}));
  for(const relative of ["assets/TH_Converted.mp3"])put(root,relative,oldAudio);put(root,"build/intake/EP991.json",JSON.stringify({schemaVersion:2,episode,channel:"fixture",supervisor:{jobId,binding:"build/intake/current_input_binding.json"},inputs:{audio:{originalPath:path.join(jobDir,audioRel),sha256:hash(oldAudio)},script:{originalPath:path.join(jobDir,scriptRel),sha256:hash(oldScript)}}}));put(root,"scripts/EP991/script.md",oldScript);put(root,"scripts/EP991/narration.txt",oldScript);put(root,"videos/EP991/build/transcript/audio.json",JSON.stringify({text:"old"}));put(root,"build/briefing_ack.json",JSON.stringify({episode}));
  put(root,"build/intake/current_input_binding.json",JSON.stringify({schemaVersion:1,status:"bound",episode,jobId,audio:{path:"assets/TH_Converted.mp3",sha256:hash(oldAudio),source:audioRel},script:{path:"scripts/EP991/script.md",sha256:hash(oldScript),source:scriptRel},reservation:`production/reservations/${episode}/reservation.json`,preparedAt:"2026-09-25T00:00:00.000Z",engineIdentity:"fixture"}));
  const intake=beginStage("episode-intake",{root,episode,next:"S05"});intake.complete({evidence:["build/intake/EP991.json","build/intake/current_input_binding.json"]});
  return {root,jobId,episode,jobDir};
}
function publish(fx,{revision=1,text=script("new"),episode=fx.episode,jobId=fx.jobId,audio=audioBytes(880),reason="director update",withStructure=false}={}){
  const source=path.join(fx.root,"sources");fs.mkdirSync(source,{recursive:true});const audioPath=put(fx.root,"sources/revision.mp3",audio),scriptPath=put(fx.root,"sources/script.md",text),transcriptPath=put(fx.root,"sources/transcript.json",transcript(audio));
  const structurePath=withStructure?put(fx.root,"sources/structure.json",JSON.stringify(structureFor(text))):null;
  return publishJobRevision({root:fx.root,jobId,episode,revision,reason,audio:audioPath,script:scriptPath,transcript:transcriptPath,structure:structurePath,now:()=>"2026-09-26T00:00:00.000Z"});
}
function supervisor(fx,{lease=true,leaseOwnerId="fixture-owner",reviseIntake=null}={}){
  const instanceId="fixture-owner",processId=process.pid;
  if(lease)put(fx.root,`production/jobs/${fx.jobId}/.supervisor-lease/owner.json`,JSON.stringify({instanceId:leaseOwnerId,pid:processId,heartbeatAt:new Date().toISOString()}));
  return new AutopilotSupervisor({root:fx.root,executor:{reviseIntake:reviseIntake||(({jobDir,job,revision})=>{
    const inputs=job.state.pendingRevision.inputs,revisionRoot=path.join(jobDir,"revisions",`r${revision}`),src=key=>path.join(revisionRoot,inputs[key]);
    prepareEpisodeIntake({root:fx.root,episode:job.episode,audioSource:src("audio"),scriptSource:src("script"),transcriptSource:src("transcript"),structureSource:inputs.structure?src("structure"):null,channel:"Fixture",replace:true,supervisor:{jobId:job.jobId,sourceAudio:path.relative(jobDir,src("audio")).replaceAll("\\","/"),sourceScript:path.relative(jobDir,src("script")).replaceAll("\\","/"),sourceTranscript:path.relative(jobDir,src("transcript")).replaceAll("\\","/"),sourceStructure:inputs.structure?path.relative(jobDir,src("structure")).replaceAll("\\","/"):null,revision:true,revisionNumber:revision,engineIdentity:"fixture"}});return {ok:true};})},reasoningAdapter:{},instanceId,processId,now:()=>Date.parse("2026-09-26T00:01:00.000Z"),gitHead:"fixture-head"});
}

{
  const fx=fixture();const published=publish(fx,{withStructure:true});assert.equal(published.manifest.revision,1);assert(published.validation.alignment.score>=.98);assert(fs.existsSync(path.join(fx.root,published.directory,"job.json")),"rename publishes one complete revision directory");
  const owner=supervisor(fx),dir=fx.jobDir,job=JSON.parse(fs.readFileSync(path.join(dir,"job.json"),"utf8")),before05=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S05",gitHead:"fixture-head"}),before06=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S06",gitHead:"fixture-head"}),before08=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S08",gitHead:"fixture-head"});
  const result=owner.adoptPublishedRevision({dir,job,policy});assert.equal(result.ok,true,result.reason);assert.equal(result.adopted,true);
  const adopted=JSON.parse(fs.readFileSync(path.join(dir,"job.json"),"utf8"));assert.equal(adopted.revision,1);assert.equal(adopted.state.status,"claimed");assert.equal(adopted.state.lastProgressStage,"S05");assert.deepEqual(adopted.state.revisionInvalidatedStages,["S05","S06","S07"]);assert.equal(adopted.sourceHashes.audio,published.validation.audioSha256);assert.equal(JSON.parse(fs.readFileSync(path.join(fx.root,`production/reservations/${fx.episode}/reservation.json`),"utf8")).jobId,fx.jobId,"revision keeps reservation identity");assert(fs.existsSync(path.join(fx.root,"scripts/EP991/structure.json")),"intake copies job-level structure for S06");
  const after05=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S05",gitHead:"fixture-head"}),after06=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S06",gitHead:"fixture-head"}),after08=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S08",gitHead:"fixture-head"});assert.notEqual(after05.sha256,before05.sha256);assert.notEqual(after06.sha256,before06.sha256);assert.equal(after08.sha256,before08.sha256,"unaffected later stage retains its identity");
  const beatsDoc={beats:paragraphs.map((narration,i)=>({id:`beat_${i+1}`,narration,sectionStart:false}))},bound=bindDirectorStructure({root:fx.root,episode:fx.episode,beatsDoc,profile:{}});assert.equal(bound.declarationPath,"scripts/EP991/structure.json");assert.equal(bound.sha256,published.validation.structureSha256,"S06 W81 binding resolves the hash-bound adopted job-level declaration");
  const journal=readStageJournal(fx.root);assert.equal(journal.jobInputRevisions.at(-1).revision,1);assert(journal.history.some(row=>row.event==="superseded"&&row.stage==="S05"));assert(JSON.parse(fs.readFileSync(path.join(dir,"revision_ledger.json"),"utf8")).revisions.length===1);fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),legacyDir=path.join(fx.root,"production/jobs","active-video-one"),directDir=path.join(fx.root,"production/jobs",fx.jobId);
  fs.renameSync(directDir,legacyDir);
  fx.jobDir=legacyDir;
  const published=publish(fx,{withStructure:true});
  assert.equal(fs.existsSync(path.join(legacyDir,"job.json")),true,"job identity resolution preserves the manifest-owned descriptive directory");
  assert.equal(fs.existsSync(path.join(fx.root,"production/jobs",fx.jobId,"job.json")),false,"no duplicate folder keyed only by jobId is created");
  assert.equal(path.basename(published.directory),`${fx.jobId}.rev-1`);
  fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),published=publish(fx,{text:script("script-only"),audio:fs.readFileSync(path.join(fx.jobDir,"r0/narration.mp3")),withStructure:true}),before05=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S05",gitHead:"fixture-head"});const owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,true,result.reason);const after05=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:"S05",gitHead:"fixture-head"});assert.equal(after05.sha256,before05.sha256,"script-only revision preserves the transcription fingerprint");assert(!result.record.invalidatedStages.some(stage=>stage.id==="S05"));assert(result.record.invalidatedStages.some(stage=>stage.id==="S06"));fs.rmSync(fx.root,{recursive:true,force:true});
}
for(const invalid of [
  {name:"wrong job id",options:{jobId:"other-job"},pattern:/active job does not exist/},
  {name:"wrong episode",options:{episode:"EP992"},pattern:/belongs to episode EP991, not EP992/},
  {name:"lower revision",baseRevision:1,options:{revision:1},pattern:/monotonically next/},
  {name:"misaligned script",options:{text:`Title: mismatch\n\n${Array.from({length:12},()=>"Completely unrelated railway engineers described a remote mountain tunnel while technicians examined a broken electric generator beside the western station.").join("\n\n")}`},pattern:/alignment is/},
  {name:"spoken digits",options:{text:script().replace(phrase,`In 2026 ${phrase}`)},pattern:/spoken text is invalid/},
]){const fx=fixture({revision:invalid.baseRevision||0});assert.throws(()=>publish(fx,invalid.options),invalid.pattern,invalid.name);assert.equal(fs.readdirSync(path.join(fx.root,"production/inbox")).filter(name=>name.endsWith(".rev-1")).length,0,`${invalid.name} is never published`);fs.rmSync(fx.root,{recursive:true,force:true});}
{
  const fx=fixture(),audio=audioBytes(990);
  const audioPath=put(fx.root,"sources/no-binding.mp3",audio),scriptPath=put(fx.root,"sources/no-binding.md",script("no transcript audio hash")),transcriptPath=put(fx.root,"sources/no-binding.json",JSON.stringify({text:paragraphs.join(" ")}));
  const result=publishJobRevision({root:fx.root,jobId:fx.jobId,episode:fx.episode,revision:1,reason:"alignment proves transcript matches revision audio",audio:audioPath,script:scriptPath,transcript:transcriptPath});
  assert(result.validation.alignment.passed,"a supplied ASR transcript may omit a self-asserted audio hash when normalized alignment passes");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),badTranscript=put(fx.root,"sources/misaligned-transcript.json",JSON.stringify({text:"Unrelated spoken words cannot match this narrated script."})),audio=path.join(fx.jobDir,"r0/narration.mp3"),sourceScript=path.join(fx.jobDir,"r0/script.md");
  assert.throws(()=>prepareEpisodeIntake({root:fx.root,episode:fx.episode,audioSource:audio,scriptSource:sourceScript,transcriptSource:badTranscript,channel:"Fixture"}),/script\/audio alignment is .*at least 98\.00% is required/,"intake itself rejects supplied transcript/script mismatches");
  assert.equal(hash(fs.readFileSync(path.join(fx.root,"assets/TH_Converted.mp3"))),hash(fs.readFileSync(audio)),"alignment failure is checked before replacing canonical intake bytes");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture();publish(fx);const job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),noLease=supervisor(fx,{lease:false});assert.equal(noLease.adoptPublishedRevision({dir:fx.jobDir,job,policy}).reason,"job revision adoption requires a valid supervisor lease");put(fx.root,`production/jobs/${fx.jobId}/.supervisor-lease/owner.json`,JSON.stringify({instanceId:"foreign-supervisor",pid:process.pid,heartbeatAt:new Date().toISOString()}));const rival=supervisor(fx,{leaseOwnerId:"foreign-supervisor"}),result=rival.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,false);assert.match(result.reason,/does not own the job lease/);assert.equal(JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).revision||0,0,"no or foreign lease means no job mutation");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),published=publish(fx),gap=path.join(fx.root,"production/inbox",`${fx.jobId}.rev-2`);fs.renameSync(path.join(fx.root,published.directory),gap);const owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,false);assert.match(result.reason,/revision sequence has a gap/);assert.equal(JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).revision||0,0,"a later revision cannot be silently ignored or adopted across a gap");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),published=publish(fx,{withStructure:true}),executor=createAutopilotExecutor({root:fx.root,npmExecPath:"fixture-npm-entry",env:{...process.env},spawn:(_node,args)=>{const at=args.indexOf("--"),argv=args.slice(at+1),[episode,...flags]=argv,value=key=>{const index=flags.indexOf(key);return index<0?"":flags[index+1]||"";};try{prepareEpisodeIntake({root:fx.root,episode,audioSource:value("--audio"),scriptSource:value("--script"),transcriptSource:value("--transcript"),structureSource:value("--structure")||null,channel:"Fixture",replace:flags.includes("--replace"),supervisor:{jobId:value("--supervisor-job-id"),sourceAudio:value("--supervisor-source-audio"),sourceScript:value("--supervisor-source-script"),sourceTranscript:value("--supervisor-source-transcript"),sourceStructure:value("--supervisor-source-structure"),sourceSot:value("--supervisor-source-sot"),revision:flags.includes("--supervisor-revision"),revisionNumber:Number(value("--supervisor-revision-number")),engineIdentity:value("--engine-identity")||"fixture"}});return{status:0,stdout:"intake passed",stderr:""};}catch(error){return{status:1,stdout:"",stderr:String(error?.message||error)};}},inspectGate:()=>({ok:true}),doctorIdentity:()=>({fingerprint:"fixture"})}),owner=supervisor(fx,{reviseIntake:args=>executor.reviseIntake(args)}),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,true,result.reason||"supervisor intake --replace must succeed in a temp fixture");assert.equal(hash(fs.readFileSync(path.join(fx.root,"assets/TH_Converted.mp3"))),published.validation.audioSha256);assert.equal(hash(fs.readFileSync(path.join(fx.root,"scripts/EP991/structure.json"))),published.validation.structureSha256);assert.equal(JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).revision,1);fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),published=publish(fx,{withStructure:true}),owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));
  const pending={revision:1,inputs:published.manifest.inputs,from:{audioSha256:hash(fs.readFileSync(path.join(fx.jobDir,"r0/narration.mp3"))),scriptSha256:hash(script("old"))}};
  job.state.pendingRevision=pending;put(fx.root,`production/jobs/${fx.jobId}/job.json`,JSON.stringify(job));
  const revisionRoot=path.join(fx.jobDir,"revisions/r1");fs.mkdirSync(revisionRoot,{recursive:true});fs.cpSync(path.join(fx.root,published.directory),revisionRoot,{recursive:true});
  prepareEpisodeIntake({root:fx.root,episode:fx.episode,audioSource:path.join(revisionRoot,pending.inputs.audio),scriptSource:path.join(revisionRoot,pending.inputs.script),transcriptSource:path.join(revisionRoot,pending.inputs.transcript),structureSource:path.join(revisionRoot,pending.inputs.structure),channel:"Fixture",replace:true,supervisor:{jobId:fx.jobId,sourceAudio:`revisions/r1/${pending.inputs.audio}`,sourceScript:`revisions/r1/${pending.inputs.script}`,sourceTranscript:`revisions/r1/${pending.inputs.transcript}`,sourceStructure:`revisions/r1/${pending.inputs.structure}`,revision:true,revisionNumber:1,engineIdentity:"fixture"}});
  const resumed=prepareEpisodeIntake({root:fx.root,episode:fx.episode,audioSource:path.join(revisionRoot,pending.inputs.audio),scriptSource:path.join(revisionRoot,pending.inputs.script),transcriptSource:path.join(revisionRoot,pending.inputs.transcript),structureSource:path.join(revisionRoot,pending.inputs.structure),channel:"Fixture",replace:true,supervisor:{jobId:fx.jobId,sourceAudio:`revisions/r1/${pending.inputs.audio}`,sourceScript:`revisions/r1/${pending.inputs.script}`,sourceTranscript:`revisions/r1/${pending.inputs.transcript}`,sourceStructure:`revisions/r1/${pending.inputs.structure}`,revision:true,revisionNumber:1,engineIdentity:"fixture"}});
  assert.equal(resumed.record.inputs.audio.sha256,published.validation.audioSha256,"a hash-valid in-progress revision intake resumes idempotently");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture(),published=publish(fx,{withStructure:true}),owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));
  job.state.pendingRevision={revision:1,inputs:published.manifest.inputs,manifestSha256:hash(fs.readFileSync(path.join(fx.root,published.directory,"job.json"))),from:{revision:0,audioSha256:hash(fs.readFileSync(path.join(fx.jobDir,"r0/narration.mp3"))),scriptSha256:hash(script("old"))},to:{audioSha256:published.validation.audioSha256,scriptSha256:published.validation.scriptSha256},reason:"resume after intake crash",sourceDirectory:published.directory,alignment:published.validation.alignment,stageFingerprintsBefore:Object.fromEntries(JSON.parse(fs.readFileSync(path.join(fx.root,"production/EXECUTION_MAP.json"),"utf8")).stages.map(stage=>{const fp=computeStageInputFingerprint({root:fx.root,episode:fx.episode,stage:stage.id,gitHead:"fixture-head"});return[stage.id,{sha256:fp.sha256,files:fp.files,declaredInputPaths:fp.declaredInputPaths}];}))};put(fx.root,`production/jobs/${fx.jobId}/job.json`,JSON.stringify(job));
  {const prior=job.state.pendingRevision.stageFingerprintsBefore.S08;job.state.pendingRevision.stageFingerprintsBefore.S08={...prior,sha256:"engine-drift-only",files:{...prior.files,"@engine/commit":"previous-release"}};put(fx.root,`production/jobs/${fx.jobId}/job.json`,JSON.stringify(job));}
  const revisionRoot=path.join(fx.jobDir,"revisions/r1");fs.mkdirSync(revisionRoot,{recursive:true});fs.cpSync(path.join(fx.root,published.directory),revisionRoot,{recursive:true});
  const route=ok=>{prepareEpisodeIntake({root:fx.root,episode:fx.episode,audioSource:path.join(revisionRoot,published.manifest.inputs.audio),scriptSource:path.join(revisionRoot,published.manifest.inputs.script),transcriptSource:path.join(revisionRoot,published.manifest.inputs.transcript),structureSource:path.join(revisionRoot,published.manifest.inputs.structure),channel:"Fixture",replace:true,supervisor:{jobId:fx.jobId,sourceAudio:`revisions/r1/${published.manifest.inputs.audio}`,sourceScript:`revisions/r1/${published.manifest.inputs.script}`,sourceTranscript:`revisions/r1/${published.manifest.inputs.transcript}`,sourceStructure:`revisions/r1/${published.manifest.inputs.structure}`,revision:true,revisionNumber:1,engineIdentity:"fixture"}});return{ok,error:ok?undefined:"fixture interruption after intake publication"};};
  const first=supervisor(fx,{reviseIntake:()=>route(false)}).adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(first.ok,false,"fixture interruption occurs after intake bytes are published");const pendingJob=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=supervisor(fx,{reviseIntake:()=>route(true)}).adoptPublishedRevision({dir:fx.jobDir,job:pendingJob,policy});assert.equal(result.ok,true,result.reason||"pending revision intake should resume from its durable checkpoint");assert.equal(JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).revision,1);assert.equal(JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).state.revisionInvalidatedStages.includes("S08"),false,"engine drift alone (a release shipped while the revision was pending) does not invalidate a stage");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture();publish(fx);const owner=supervisor(fx,{reviseIntake:()=>({ok:false,error:"fixture intake rejection"})}),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));const result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,false);const pending=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));assert.equal(pending.revision||0,0,"failed intake does not publish a new revision number");assert.equal(pending.inputs.audio,"r0/narration.mp3","failed intake keeps old source paths authoritative");assert.equal(pending.state.pendingRevision.revision,1,"failed intake remains resumable from its durable checkpoint");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture({status:"failed-nonretryable",lastProgressStage:"S07",failure:{stage:"S08",classification:"content-rejected",recordedAt:"2026-09-25T00:00:00.000Z"}});publish(fx);const owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,true);const preserved=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));assert.equal(preserved.state.status,"failed-nonretryable");assert.equal(preserved.state.failure.classification,"content-rejected");assert.deepEqual(preserved.state.revisionInvalidatedStages,["S05","S06","S07"],"revision cannot reopen a terminal failure in unaffected S08");fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture({status:"failed-nonretryable",lastProgressStage:"S05",failure:{stage:"S05",classification:"transcription-failed",recordedAt:"2026-09-25T00:00:00.000Z"}});publish(fx,{audio:fs.readFileSync(path.join(fx.jobDir,"r0/narration.mp3"))});const owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,true,result.reason);const adopted=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));assert.equal(adopted.state.status,"failed-nonretryable","an unchanged failed S05 is not cleared by a script-only revision");assert.equal(adopted.state.failure.classification,"transcription-failed");assert.deepEqual(adopted.state.revisionInvalidatedStages,["S06","S07"]);fs.rmSync(fx.root,{recursive:true,force:true});
}
{
  const fx=fixture({status:"blocked-human-review",lastProgressStage:"S08",failure:{stage:"S08",classification:"rights-failure",recordedAt:"2026-09-25T00:00:00.000Z"}});put(fx.root,`production/jobs/${fx.jobId}/job.json`,JSON.stringify({...JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),state:{...JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")).state,failureDisposition:{class:"policy-rights"}}}));publish(fx);const owner=supervisor(fx),job=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8")),result=owner.adoptPublishedRevision({dir:fx.jobDir,job,policy});assert.equal(result.ok,true);const preserved=JSON.parse(fs.readFileSync(path.join(fx.jobDir,"job.json"),"utf8"));assert.equal(preserved.state.status,"blocked-human-review","unaffected rights failure remains terminal");assert.equal(preserved.state.failure.classification,"rights-failure");fs.rmSync(fx.root,{recursive:true,force:true});
}
console.log("test_job_revision: PASS");
for(const root of roots)removeTempDirSafe(root);
