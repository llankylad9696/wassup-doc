import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { probeDurationMs } from "./media_duration.mjs";
import { stageJobSotManifest } from "./sot_phase_b.mjs";
import {validateScriptAudioAlignment, extractAsrText, validateTranscriptAudioBinding, validateStructureDeclarationFile, revisionSpeechConfig} from "./job_revision.mjs";
import {renameWithRetry} from "./files.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";

export const CURRENT_INPUT_BINDING = "build/intake/current_input_binding.json";
const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rel = (root,file) => path.relative(root,file).replaceAll("\\", "/");
const safeRelative = value => {
  if(typeof value!=="string" || !value || value.includes("\0") || path.isAbsolute(value) || path.win32.isAbsolute(value) || /^[a-z]:/i.test(value))return false;
  const segments=value.split(/[\\/]+/);
  return segments.length>0 && segments.every(segment=>segment && segment!=="." && segment!=="..");
};
const validTimestamp = value => typeof value==="string" && value && Number.isFinite(Date.parse(value));
const validEpisode = value => /^EP\d{3,}$/i.test(value||"");
const validJobId = value => /^[a-z0-9][a-z0-9_-]{2,80}$/i.test(value||"");
const validHash = value => /^[a-f0-9]{64}$/i.test(value||"");
export const isPathDescendant = (parent,child) => { const relative=path.relative(parent,child); return relative!=="" && !relative.startsWith(".."+path.sep) && relative!==".." && !path.isAbsolute(relative); };
const atomicWrite = (file, bytes) => { fs.mkdirSync(path.dirname(file),{recursive:true}); const temp=`${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`; fs.writeFileSync(temp,bytes,{flag:"wx"}); renameWithRetry(temp,file,{removeSourceOnFailure:true}); };
const atomicCopy = (source,destination) => atomicWrite(destination,fs.readFileSync(source));
const readJson = file => JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));

function existingHash(file) { return fs.existsSync(file) ? hash(file) : null; }
function equalOrMissing(file,expected) { const actual=existingHash(file); return actual===null || actual===expected; }
function copyIfMissing(source,destination,expected) { const actual=existingHash(destination); if(actual===expected)return false; if(actual!==null)throw new Error(`hash-conflict: ${rel(path.dirname(path.dirname(destination)),destination)} differs from its requested input`); atomicCopy(source,destination); return true; }
export function validateCurrentInputBinding(binding) {
  if(!binding || binding.schemaVersion!==1 || !["bound","handover-pending"].includes(binding.status) || !validEpisode(binding.episode) || !validJobId(binding.jobId) || !validHash(binding.audio?.sha256) || !validHash(binding.script?.sha256) || !safeRelative(binding.audio?.source) || !safeRelative(binding.script?.source) || !safeRelative(binding.reservation) || !(typeof binding.engineIdentity==="string" || binding.engineIdentity===null)) throw new Error("intake binding is malformed or untrusted");
  const episode=binding.episode.toUpperCase();
  if(binding.audio.path!=="assets/TH_Converted.mp3" || binding.script.path!==`scripts/${episode}/script.md` || binding.reservation!==`production/reservations/${episode}/reservation.json` || binding.structure!==undefined&&(!validHash(binding.structure?.sha256)||binding.structure.path!==`scripts/${episode}/structure.json`||!safeRelative(binding.structure.source)))throw new Error("intake binding is malformed or untrusted");
  if(binding.status==="bound") {
    if(!validTimestamp(binding.preparedAt) || !(binding.pending===undefined || binding.pending===null))throw new Error("intake binding is malformed or untrusted");
  } else {
    const pending=binding.pending;
    if(!pending || !validTimestamp(pending.startedAt) || !validEpisode(pending.from?.episode) || !validJobId(pending.from?.jobId) || !validHash(pending.from?.audioSha256) || pending.from.scriptSha256!==undefined&&!validHash(pending.from.scriptSha256))throw new Error("intake binding is malformed or untrusted");
  }
  return binding;
}
function validateIntakeRecord(record) {
  if(!record || record.schemaVersion!==2 || !/^EP\d{3,}$/i.test(record.episode||"") || typeof record.channel!=="string" || !record.channel.trim() || !/^[a-f0-9]{64}$/i.test(record.inputs?.audio?.sha256||"") || !/^[a-f0-9]{64}$/i.test(record.inputs?.script?.sha256||"")) throw new Error("intake record is malformed or untrusted");
  if(record.inputs?.sot && (!safeRelative(record.inputs.sot.file) || !validHash(record.inputs.sot.sha256) || !validHash(record.inputs.sot.sourceSha256))) throw new Error("intake SOT binding is malformed or untrusted");
  return record;
}
function atomicJson(file,value,validator) {
  let temp;
  try {
    validator(value);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    temp=`${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});
    validator(readJson(temp));
    renameWithRetry(temp,file,{removeSourceOnFailure:true});
  } catch (error) { if(temp)try{fs.rmSync(temp,{force:true});}catch{} throw error; }
}
export function writeValidatedCurrentInputBinding(root,binding) { atomicJson(path.join(root,CURRENT_INPUT_BINDING),binding,validateCurrentInputBinding); }
export function writeValidatedIntakeRecord(root, record) {
  const episode = String(record?.episode || "").toUpperCase();
  if (!/^EP\d{3,}$/.test(episode)) throw new Error("intake record is malformed or untrusted");
  atomicJson(path.join(root, "build", "intake", `${episode}.json`), record, validateIntakeRecord);
}
export function readCurrentInputBinding(root) { const file=path.join(root,CURRENT_INPUT_BINDING); return fs.existsSync(file) ? validateCurrentInputBinding(readJson(file)) : null; }
function ownerEvidence(root,jobId) {
  const matches=[];
  for(const [location,base] of [["production/jobs",path.join(root,"production","jobs")],["production/completed",path.join(root,"production","completed")]]) {
    if(!fs.existsSync(base))continue;
    for(const entry of fs.readdirSync(base,{withFileTypes:true})) { if(!entry.isDirectory())continue; const file=path.join(base,entry.name,"job.json"); try { const job=readJson(file); if(job.jobId===jobId)matches.push({location,stateStatus:typeof job.state?.status==="string"?job.state.status:"unknown",jobJsonSha256:hash(file)}); } catch { matches.push({location,stateStatus:"malformed",jobJsonSha256:existingHash(file)}); } }
  }
  if(matches.length!==1)return {location:matches.length?"ambiguous":"missing",stateStatus:null,jobJsonSha256:null};
  return matches[0];
}
export function currentBindingOwnerEvidence(root) {
  const file=path.join(root,CURRENT_INPUT_BINDING),raw=existingHash(file);
  if(raw===null)return {binding:"absent"};
  let binding;
  try { binding=validateCurrentInputBinding(readJson(file)); } catch { return {binding:"malformed",bindingSha256:raw}; }
  return {binding:"valid",bindingSha256:raw,jobId:binding.jobId,episode:binding.episode,status:binding.status,owner:ownerEvidence(root,binding.jobId),...(binding.status==="handover-pending"?{pending:{from:binding.pending.from,startedAt:binding.pending.startedAt}}:{})};
}
function ownerStatus(root,jobId) { const owner=ownerEvidence(root,jobId); return owner.location==="production/completed"&&owner.stateStatus==="completed" ? "completed" : owner.stateStatus||"unknown"; }
function validateSupervisor(root,episode,supervisor) {
  if(!supervisor)return null;
  if(!/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(supervisor.jobId||""))throw new Error("supervisor intake requires a stable jobId");
  if(!safeRelative(supervisor.sourceAudio) || !safeRelative(supervisor.sourceScript))throw new Error("supervisor intake provenance must be job-relative");
  let jobDir;
  try { jobDir=jobDirectoryForEpisode(root,episode,supervisor.jobId,{requireMatch:true}); }
  catch(error) { throw new Error(`supervisor intake job identity is missing, ambiguous, or mismatched: ${error.message}`); }
  const job=readJson(path.join(jobDir,"job.json"));
  const pendingRevision=job.state?.pendingRevision,revisionSource=(key,source)=>!source?null:`revisions/r${supervisor.revisionNumber}/${pendingRevision?.inputs?.[key]||""}`,legacyRevisionSource=(key,source)=>!source?null:`revisions/r${supervisor.revisionNumber}/${source}`,matchesRevisionSource=(key,source)=>source===revisionSource(key,source)||Boolean(pendingRevision?.manifestSha256&&source===legacyRevisionSource(key,source)),manifestMatches=supervisor.revision===true ? pendingRevision?.revision===supervisor.revisionNumber && Number(job.revision||0)+1===supervisor.revisionNumber && matchesRevisionSource("audio",supervisor.sourceAudio) && matchesRevisionSource("script",supervisor.sourceScript) && (supervisor.sourceSot||null)===(pendingRevision.inputs.sot?revisionSource("sot",supervisor.sourceSot):legacyRevisionSource("sot",supervisor.sourceSot)) && (supervisor.sourceStructure||null)===(pendingRevision.inputs.structure?revisionSource("structure",supervisor.sourceStructure):legacyRevisionSource("structure",supervisor.sourceStructure)) && (supervisor.sourceTranscript||null)===(pendingRevision.inputs.transcript?revisionSource("transcript",supervisor.sourceTranscript):legacyRevisionSource("transcript",supervisor.sourceTranscript)) : job.inputs?.audio===supervisor.sourceAudio && job.inputs?.script===supervisor.sourceScript && (job.inputs?.sot||null)===(supervisor.sourceSot||null) && (job.inputs?.structure||null)===(supervisor.sourceStructure||null) && (job.inputs?.transcript||null)===(supervisor.sourceTranscript||null);
  if(job.episode!==episode || !manifestMatches)throw new Error("supervisor intake manifest provenance does not match the requested sources");
  const canonical=file=>fs.realpathSync.native(path.resolve(file)),canonicalSourceRoot=canonical(jobDir);
  const expectedSource=(relative,label)=>{if(!safeRelative(relative))throw new Error(`supervisor ${label} source must be job-relative`);const expected=canonical(path.resolve(jobDir,relative));if(!isPathDescendant(canonicalSourceRoot,expected))throw new Error(`supervisor intake ${label} source escapes its job revision`);return expected;};
  const canonicalJobDir=canonical(jobDir),expectedAudio=expectedSource(supervisor.sourceAudio,"audio"),expectedScript=expectedSource(supervisor.sourceScript,"script");
  if(!isPathDescendant(canonicalJobDir,expectedAudio)||!isPathDescendant(canonicalJobDir,expectedScript))throw new Error("supervisor intake manifest sources escape the active job");
  if(supervisor.revision!==true&&canonical(supervisor.audioSource)!==expectedAudio)throw new Error("supervisor intake audio source does not belong to the active job");
  if(supervisor.revision!==true&&canonical(supervisor.scriptSource)!==expectedScript)throw new Error("supervisor intake script source does not belong to the active job");
  if(supervisor.sourceSot){
    if(!safeRelative(supervisor.sourceSot))throw new Error("supervisor SOT source must be job-relative");
    const expectedSot=expectedSource(supervisor.sourceSot,"SOT");
    if(!isPathDescendant(canonicalJobDir,expectedSot))throw new Error("supervisor intake SOT source escapes the active job");
    if(supervisor.revision!==true&&(!supervisor.sotSource||canonical(supervisor.sotSource)!==expectedSot))throw new Error("supervisor intake SOT source does not belong to the active job");
  } else if(supervisor.sotSource) throw new Error("supervisor supplied a SOT source absent from the job manifest");
  for(const [label,relative,source] of [["structure",supervisor.sourceStructure,supervisor.structureSource],["transcript",supervisor.sourceTranscript,supervisor.transcriptSource]]){
    if(!relative){if(source)throw new Error(`supervisor supplied a ${label} source absent from the job manifest`);continue;}
    if(!safeRelative(relative))throw new Error(`supervisor ${label} source must be job-relative`);
    const expected=expectedSource(relative,label);
    if(!isPathDescendant(canonicalJobDir,expected))throw new Error(`job ${label} input escapes the active job`);
    if(supervisor.revision!==true&&(!source||canonical(source)!==expected))throw new Error(`supervisor ${label} source does not belong to the active job`);
    if(supervisor.revision===true&&(!source||canonical(source)!==expected))throw new Error(`supervisor revision ${label} source does not belong to the pending revision`);
  }
  if(supervisor.revision===true){for(const [label,relative,source] of [["audio",supervisor.sourceAudio,supervisor.audioSource],["script",supervisor.sourceScript,supervisor.scriptSource],["SOT",supervisor.sourceSot,supervisor.sotSource]]){if(!relative){if(source)throw new Error(`supervisor supplied a ${label} source absent from the pending revision`);continue;}const expected=expectedSource(relative,label);if(!isPathDescendant(canonicalSourceRoot,expected)||!source||canonical(source)!==expected)throw new Error(`supervisor revision ${label} source does not belong to the pending revision`);}}
  const reservation=path.join(root,"production","reservations",episode,"reservation.json");
  if(!fs.existsSync(reservation))throw new Error(`supervisor intake requires reservation evidence: ${rel(root,reservation)}`);
  const record=readJson(reservation);
  if(record.episode!==episode || record.jobId!==supervisor.jobId)throw new Error("supervisor intake reservation is not bound to this job and episode");
  if(supervisor.revision===true){
    const intakeFile=path.join(root,"build","intake",`${episode}.json`),globalAudio=path.join(root,"assets","TH_Converted.mp3"),episodeScript=path.join(root,"scripts",episode,"script.md"),episodeNarration=path.join(root,"scripts",episode,"narration.txt"),intake=readJson(intakeFile),binding=readCurrentInputBinding(root),jobAudio=path.join(jobDir,job.inputs.audio),jobScript=path.join(jobDir,job.inputs.script),pendingAudio=path.resolve(jobDir,`revisions/r${supervisor.revisionNumber}/${pendingRevision.inputs.audio}`),pendingScript=path.resolve(jobDir,`revisions/r${supervisor.revisionNumber}/${pendingRevision.inputs.script}`),oldAudioSha=pendingRevision?.from?.audioSha256,oldScriptSha=pendingRevision?.from?.scriptSha256,revisionSourceAudio=`revisions/r${supervisor.revisionNumber}/${pendingRevision?.inputs?.audio||""}`,revisionSourceScript=`revisions/r${supervisor.revisionNumber}/${pendingRevision?.inputs?.script||""}`,revisionInProgress=Boolean(pendingRevision&&["handover-pending","bound"].includes(binding?.status)&&binding.episode===episode&&binding.jobId===supervisor.jobId&&binding.audio.source===revisionSourceAudio&&binding.script.source===revisionSourceScript&&binding.audio.sha256===hash(pendingAudio)&&binding.script.sha256===hash(pendingScript)&&[oldAudioSha,binding.audio.sha256].includes(hash(globalAudio))&&[oldScriptSha,binding.script.sha256].includes(hash(episodeScript))&&[oldScriptSha,binding.script.sha256].includes(hash(episodeNarration))&&intake.supervisor?.jobId===supervisor.jobId&&String(intake.episode).toUpperCase()===episode&&[oldAudioSha,binding.audio.sha256].includes(intake.inputs?.audio?.sha256)&&[oldScriptSha,binding.script.sha256].includes(intake.inputs?.script?.sha256));
    const originalBinding=binding?.status==="bound"&&binding.episode===episode&&binding.jobId===supervisor.jobId&&fs.existsSync(jobAudio)&&fs.existsSync(jobScript)&&binding.audio.sha256===hash(jobAudio)&&binding.script.sha256===hash(jobScript)&&hash(globalAudio)===binding.audio.sha256&&hash(episodeScript)===binding.script.sha256&&hash(episodeNarration)===binding.script.sha256&&intake.inputs?.audio?.sha256===binding.audio.sha256&&intake.inputs?.script?.sha256===binding.script.sha256;
    if(!fs.existsSync(intakeFile)||String(intake.episode).toUpperCase()!==episode||intake.supervisor?.jobId!==supervisor.jobId||!revisionInProgress&&!originalBinding)throw new Error("revision requires a valid completed S04 binding or a hash-valid resumable revision intake");
  }
  return {...supervisor,reservation:rel(root,reservation),jobDir};
}
function bindingFor({episode,supervisor,audioSha,scriptSha,structureSha=null,audioPath,scriptPath,preparedAt,status="bound",pending=null}) {
  return {schemaVersion:1,status,episode,jobId:supervisor.jobId,audio:{path:audioPath,sha256:audioSha,source:supervisor.sourceAudio},script:{path:scriptPath,sha256:scriptSha,source:supervisor.sourceScript},...(supervisor.sourceStructure?{structure:{path:`scripts/${episode}/structure.json`,sha256:structureSha,source:supervisor.sourceStructure}}:{}),reservation:supervisor.reservation,...(preparedAt?{preparedAt}:{}),...(pending?{pending}:{}),engineIdentity:supervisor.engineIdentity||null};
}
function ensureGlobalAudio(root,paths,identity) {
  const actual=existingHash(paths.audio),binding=readCurrentInputBinding(root);
  if(actual===null) return {action:"copy"};
  if(identity.supervisor.revision===true&&binding?.status==="handover-pending"&&binding.episode===identity.episode&&binding.jobId===identity.supervisor.jobId){
    const oldSha=binding.pending?.from?.audioSha256;
    if(actual===oldSha||actual===identity.audioSha)return {action:"job-revision",binding};
    throw new Error("binding-integrity-conflict: revision audio is neither the prior nor requested verified bytes");
  }
  const sameIdentity=binding && binding.episode===identity.episode && binding.jobId===identity.supervisor.jobId && binding.audio.sha256===identity.audioSha && binding.script.sha256===identity.scriptSha;
  if(binding&&!sameIdentity&&binding.status==="handover-pending")throw new Error("active-foreign-input: another supervisor handover is pending");
  if(actual===identity.audioSha) {
    if(identity.supervisor.revision===true&&binding?.status==="bound"&&binding.episode===identity.episode&&binding.jobId===identity.supervisor.jobId)return {action:"job-revision",binding};
    if(binding&&!sameIdentity)throw new Error("active-foreign-input: identical audio is bound to another intake identity");
    return {action:binding?"reuse":"adopt"};
  }
  if(identity.supervisor.revision === true && binding?.status === "bound" && binding.episode === identity.episode && binding.jobId === identity.supervisor.jobId && actual === binding.audio.sha256) return {action:"job-revision",binding};
  if(!binding)throw new Error("ambiguous-unbound-input: existing global audio differs and has no trustworthy supervisor binding");
  if(binding.status==="handover-pending") {
    if(!sameIdentity)throw new Error("active-foreign-input: another supervisor handover is pending");
    const oldSha=binding.pending.from.audioSha256,newSha=binding.audio.sha256;
    if(actual===oldSha)return {action:"resume-handover",pending:binding};
    if(actual===newSha && newSha===identity.audioSha)return {action:"finalize-handover",pending:binding};
    throw new Error("binding-integrity-conflict: pending handover global audio is neither the prior nor requested verified bytes");
  }
  if(actual!==binding.audio.sha256)throw new Error("binding-integrity-conflict: current global audio does not match its binding");
  const status=ownerStatus(root,binding.jobId);
  if(status!=="completed")throw new Error(`active-foreign-input: current binding belongs to ${binding.jobId} (${status})`);
  return {action:"handover",binding};
}

// authoredNarration (W703): an A06 authored job carries the spoken narration A04 wrote and bound in authoring_manifest.json;
// it differs from script.md by design, so intake verifies it against that binding and never overwrites it.
export function authoredNarrationBound(root,episode) {
  const narration=path.join(root,"scripts",episode,"narration.txt"),manifestFile=path.join(root,"scripts",episode,"authoring_manifest.json");
  if(!fs.existsSync(narration)||!fs.existsSync(manifestFile))return false;
  let manifest;try{manifest=readJson(manifestFile);}catch{return false;}
  const expected=manifest?.outputs?.[`scripts/${episode}/narration.txt`];
  return validHash(expected)&&existingHash(narration)===expected;
}
export function prepareEpisodeIntake({root,episode,audioSource,scriptSource,sotSource=null,structureSource=null,transcriptSource=null,channel,replace=false,supervisor=null,authoredNarration=false}) {
  const audioSha=hash(audioSource),scriptSha=hash(scriptSource),scriptText=fs.readFileSync(scriptSource,"utf8").trim();
  if(scriptText.length<500)throw new Error(`script is too short to be a final long-form package (${scriptText.length} characters)`);
  if(/\[(?:placeholder|host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>\r\n]{2,80}>/i.test(scriptText))throw new Error("script contains unresolved placeholders; final intake must be production-ready");
  const paths={audio:path.join(root,"assets","TH_Converted.mp3"),script:path.join(root,"scripts",episode,"script.md"),narration:path.join(root,"scripts",episode,"narration.txt"),sot:path.join(root,"scripts",episode,"sot.json"),structure:path.join(root,"scripts",episode,"structure.json"),intake:path.join(root,"build","intake",`${episode}.json`),binding:path.join(root,CURRENT_INPUT_BINDING)};
  const controlled=validateSupervisor(root,episode,supervisor?{...supervisor,audioSource,scriptSource,sotSource,structureSource,transcriptSource}:null);
  const isRevision=controlled?.revision===true;
  if(authoredNarration&&!controlled)throw new Error("authored intake requires supervisor job provenance");
  if(isRevision&&!transcriptSource)throw new Error("revision intake requires the published ASR transcript for script/audio alignment");
  if(transcriptSource){let transcript;try{transcript=readJson(transcriptSource);}catch{transcript=fs.readFileSync(transcriptSource,"utf8");}if(isRevision||typeof transcript==="object"){const transcriptSha=hash(transcriptSource);if(isRevision||transcript.audioSha256||transcript.audio?.sha256||transcript.sourceAudioSha256||transcript.source?.audioSha256)validateTranscriptAudioBinding(transcript,{audioSha256:audioSha,transcriptSha256:transcriptSha});}const {locale,abbreviations}=revisionSpeechConfig(root),alignment=validateScriptAudioAlignment({scriptText,transcriptText:extractAsrText(transcript),locale,abbreviations});if(!alignment.passed)throw new Error(`script/audio alignment is ${(alignment.score*100).toFixed(2)}%; at least 98.00% is required`);}
  if(structureSource)validateStructureDeclarationFile(structureSource,scriptText);
  if(!controlled) {
    const existing=[paths.audio,paths.script,paths.narration,paths.intake].filter(fs.existsSync);
    if(existing.length&&!replace)throw new Error(`episode intake already exists; inspect it or rerun with --replace:\n${existing.join("\n")}`);
    if(replace&&fs.existsSync(paths.audio)) { const current=hash(paths.audio); for(const entry of fs.existsSync(path.dirname(paths.intake))?fs.readdirSync(path.dirname(paths.intake)):[]) { if(!entry.endsWith(".json")||entry.toUpperCase()===`${episode}.JSON`)continue; try { const prior=readJson(path.join(path.dirname(paths.intake),entry)); if(prior?.inputs?.audio?.file==="assets/TH_Converted.mp3"&&prior.inputs.audio.sha256===current)throw new Error(`${entry} still binds assets/TH_Converted.mp3 by sha256; overwriting it would silently invalidate ${prior.episode||entry}'s intake record. Finish and reset that episode first (npm run reset:episode).`); } catch(error) { if(/still binds/.test(error.message))throw error; } } }
    atomicCopy(audioSource,paths.audio); atomicCopy(scriptSource,paths.script); atomicCopy(scriptSource,paths.narration);
  } else {
    const structureSha=structureSource?hash(structureSource):null, identity={episode,supervisor:controlled,audioSha,scriptSha,structureSha};
    if(authoredNarration&&(isRevision||existingHash(paths.script)!==scriptSha||!authoredNarrationBound(root,episode)))throw new Error("hash-conflict: authored intake requires scripts/EP/script.md equal to the job script and narration.txt bound by authoring_manifest.json");
    if(!isRevision&&!authoredNarration&&(!equalOrMissing(paths.script,scriptSha)||!equalOrMissing(paths.narration,scriptSha)))throw new Error("hash-conflict: partial intake script or narration differs; matching components were preserved");
    const global=ensureGlobalAudio(root,paths,identity);
   if(global.action==="handover"||global.action==="job-revision"&&global.binding?.status==="bound") {
      const pending=bindingFor({...identity,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),status:"handover-pending",pending:{from:{episode:global.binding.episode,jobId:global.binding.jobId,audioSha256:global.binding.audio.sha256,scriptSha256:global.binding.script.sha256},startedAt:new Date().toISOString()}});
      writeValidatedCurrentInputBinding(root,pending);
    }
    if(isRevision&&(!equalOrMissing(paths.script,scriptSha)||!equalOrMissing(paths.narration,scriptSha))){atomicCopy(scriptSource,paths.script);atomicCopy(scriptSource,paths.narration);}
    if(global.action==="copy"||global.action==="handover"||global.action==="resume-handover"||global.action==="job-revision")atomicCopy(audioSource,paths.audio);
    if(existingHash(paths.audio)!==audioSha)throw new Error("hash-conflict: global audio did not materialize as requested");
    if(!isRevision&&!authoredNarration){copyIfMissing(scriptSource,paths.script,scriptSha);copyIfMissing(scriptSource,paths.narration,scriptSha);}
    if(structureSource){if(!isRevision&&!equalOrMissing(paths.structure,structureSha))throw new Error("hash-conflict: episode structure differs from its requested input");if(existingHash(paths.structure)!==structureSha)atomicCopy(structureSource,paths.structure);}
    else if(isRevision&&fs.existsSync(paths.structure))fs.rmSync(paths.structure);
    const record=bindingFor({...identity,structureSha,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),preparedAt:new Date().toISOString()});
    writeValidatedCurrentInputBinding(root,record);
  }
  let sotBinding=null;
  if(controlled?.sourceSot){
    sotBinding=stageJobSotManifest({root,episode,jobDir:controlled.jobDir,sourceRelative:controlled.sourceSot,targetFile:rel(root,paths.sot),assetPrefix:isRevision?`assets/sot/${episode}/revisions/r${controlled.revisionNumber}`:undefined,replace:isRevision});
  } else if(isRevision&&fs.existsSync(paths.sot)){
    fs.rmSync(paths.sot);
  } else if(fs.existsSync(paths.sot)){
    throw new Error(`episode SOT input already exists; inspect it or remove it through the authorized episode workflow: ${rel(root,paths.sot)}`);
  }
  const audioDurationMs = probeDurationMs(paths.audio);
  const rights = {
    script: { basis: "operator-supplied-input" },
    narration: { basis: "operator-supplied-input" },
    ...(sotBinding ? { sot: { basis: "source-use-assessed-per-clip", attributionIsPermission: false } } : {})
  };
  const record={schemaVersion:2,channel,episode,preparedAt:new Date().toISOString(),inputs:{audio:{originalPath:audioSource,file:rel(root,paths.audio),bytes:fs.statSync(paths.audio).size,sha256:hash(paths.audio),durationMs:audioDurationMs},script:{originalPath:scriptSource,file:rel(root,paths.script),narrationFile:rel(root,paths.narration),bytes:fs.statSync(paths.script).size,characters:scriptText.length,sha256:hash(paths.script)},...(isRevision&&transcriptSource?{transcript:{file:rel(root,path.join(controlled.jobDir,controlled.sourceTranscript)),sha256:hash(transcriptSource),audioSha256:audioSha}}:{}),...(structureSource?{structure:{file:rel(root,paths.structure),sha256:hash(paths.structure),sourceSha256:hash(structureSource)}}:{}),...(sotBinding?{sot:{file:sotBinding.file,sha256:sotBinding.sha256,sourceSha256:sotBinding.sourceSha256,clipFiles:sotBinding.clips.map(row=>({id:row.id,file:row.file,fileSha256:row.fileSha256}))}}:{})},rights,...(controlled?{supervisor:{jobId:controlled.jobId,binding:CURRENT_INPUT_BINDING}}:{}),allowedModes:["claude-only","codex-only","claude+codex"],suggestedMode:"claude+codex",status:"staged-not-declared"};
  const prior=fs.existsSync(paths.intake)?readJson(paths.intake):null;
  if(!prior || JSON.stringify(prior.inputs)!==JSON.stringify(record.inputs) || JSON.stringify(prior.rights)!==JSON.stringify(record.rights) || prior.supervisor?.jobId!==record.supervisor?.jobId)atomicJson(paths.intake,record,validateIntakeRecord);
  return {paths,record,idempotent:existingHash(paths.audio)===audioSha&&existingHash(paths.script)===scriptSha&&existingHash(paths.narration)===scriptSha};
}

export const sha256File = hash;
