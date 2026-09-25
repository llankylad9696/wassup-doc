import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { probeDurationMs } from "./media_duration.mjs";
import { stageJobSotManifest } from "./sot_phase_b.mjs";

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
const atomicWrite = (file, bytes) => { fs.mkdirSync(path.dirname(file),{recursive:true}); const temp=`${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`; fs.writeFileSync(temp,bytes,{flag:"wx"}); fs.renameSync(temp,file); };
const atomicCopy = (source,destination) => atomicWrite(destination,fs.readFileSync(source));
const readJson = file => JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));

function existingHash(file) { return fs.existsSync(file) ? hash(file) : null; }
function equalOrMissing(file,expected) { const actual=existingHash(file); return actual===null || actual===expected; }
function copyIfMissing(source,destination,expected) { const actual=existingHash(destination); if(actual===expected)return false; if(actual!==null)throw new Error(`hash-conflict: ${rel(path.dirname(path.dirname(destination)),destination)} differs from its requested input`); atomicCopy(source,destination); return true; }
export function validateCurrentInputBinding(binding) {
  if(!binding || binding.schemaVersion!==1 || !["bound","handover-pending"].includes(binding.status) || !validEpisode(binding.episode) || !validJobId(binding.jobId) || !validHash(binding.audio?.sha256) || !validHash(binding.script?.sha256) || !safeRelative(binding.audio?.source) || !safeRelative(binding.script?.source) || !safeRelative(binding.reservation) || !(typeof binding.engineIdentity==="string" || binding.engineIdentity===null)) throw new Error("intake binding is malformed or untrusted");
  const episode=binding.episode.toUpperCase();
  if(binding.audio.path!=="assets/TH_Converted.mp3" || binding.script.path!==`scripts/${episode}/script.md` || binding.reservation!==`production/reservations/${episode}/reservation.json`)throw new Error("intake binding is malformed or untrusted");
  if(binding.status==="bound") {
    if(!validTimestamp(binding.preparedAt) || !(binding.pending===undefined || binding.pending===null))throw new Error("intake binding is malformed or untrusted");
  } else {
    const pending=binding.pending;
    if(!pending || !validTimestamp(pending.startedAt) || !validEpisode(pending.from?.episode) || !validJobId(pending.from?.jobId) || !validHash(pending.from?.audioSha256))throw new Error("intake binding is malformed or untrusted");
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
    fs.renameSync(temp,file);
  } catch (error) { if(temp)try{fs.rmSync(temp,{force:true});}catch{} throw error; }
}
export function writeValidatedCurrentInputBinding(root,binding) { atomicJson(path.join(root,CURRENT_INPUT_BINDING),binding,validateCurrentInputBinding); }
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
  const jobs=path.join(root,"production","jobs");
  if(!fs.existsSync(jobs))throw new Error("supervisor intake requires an active job manifest");
  const matches=fs.readdirSync(jobs,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>path.join(jobs,entry.name)).filter(dir=>{try{return readJson(path.join(dir,"job.json")).jobId===supervisor.jobId;}catch{return false;}});
  if(matches.length!==1)throw new Error("supervisor intake job identity is missing or ambiguous");
  const jobDir=matches[0],job=readJson(path.join(jobDir,"job.json"));
  if(job.episode!==episode || job.inputs?.audio!==supervisor.sourceAudio || job.inputs?.script!==supervisor.sourceScript || (job.inputs?.sot||null)!==(supervisor.sourceSot||null))throw new Error("supervisor intake manifest provenance does not match the requested sources");
  const canonical=file=>fs.realpathSync.native(path.resolve(file));
  const canonicalJobDir=canonical(jobDir),expectedAudio=canonical(path.join(jobDir,supervisor.sourceAudio)),expectedScript=canonical(path.join(jobDir,supervisor.sourceScript));
  if(!isPathDescendant(canonicalJobDir,expectedAudio) || !isPathDescendant(canonicalJobDir,expectedScript))throw new Error("supervisor intake manifest sources escape the active job");
  if(canonical(supervisor.audioSource)!==expectedAudio)throw new Error("supervisor intake audio source does not belong to the active job");
  if(canonical(supervisor.scriptSource)!==expectedScript)throw new Error("supervisor intake script source does not belong to the active job");
  if(supervisor.sourceSot){
    if(!safeRelative(supervisor.sourceSot))throw new Error("supervisor SOT source must be job-relative");
    const expectedSot=canonical(path.join(jobDir,supervisor.sourceSot));
    if(!isPathDescendant(canonicalJobDir,expectedSot))throw new Error("supervisor intake SOT source escapes the active job");
    if(!supervisor.sotSource||canonical(supervisor.sotSource)!==expectedSot)throw new Error("supervisor intake SOT source does not belong to the active job");
  } else if(supervisor.sotSource) throw new Error("supervisor supplied a SOT source absent from the job manifest");
  const reservation=path.join(root,"production","reservations",episode,"reservation.json");
  if(!fs.existsSync(reservation))throw new Error(`supervisor intake requires reservation evidence: ${rel(root,reservation)}`);
  const record=readJson(reservation);
  if(record.episode!==episode || record.jobId!==supervisor.jobId)throw new Error("supervisor intake reservation is not bound to this job and episode");
  return {...supervisor,reservation:rel(root,reservation),jobDir};
}
function bindingFor({episode,supervisor,audioSha,scriptSha,audioPath,scriptPath,preparedAt,status="bound",pending=null}) {
  return {schemaVersion:1,status,episode,jobId:supervisor.jobId,audio:{path:audioPath,sha256:audioSha,source:supervisor.sourceAudio},script:{path:scriptPath,sha256:scriptSha,source:supervisor.sourceScript},reservation:supervisor.reservation,...(preparedAt?{preparedAt}:{}),...(pending?{pending}:{}),engineIdentity:supervisor.engineIdentity||null};
}
function ensureGlobalAudio(root,paths,identity) {
  const actual=existingHash(paths.audio),binding=readCurrentInputBinding(root);
  if(actual===null) return {action:"copy"};
  const sameIdentity=binding && binding.episode===identity.episode && binding.jobId===identity.supervisor.jobId && binding.audio.sha256===identity.audioSha && binding.script.sha256===identity.scriptSha;
  if(binding&&!sameIdentity&&binding.status==="handover-pending")throw new Error("active-foreign-input: another supervisor handover is pending");
  if(actual===identity.audioSha) {
    if(binding&&!sameIdentity)throw new Error("active-foreign-input: identical audio is bound to another intake identity");
    return {action:binding?"reuse":"adopt"};
  }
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

export function prepareEpisodeIntake({root,episode,audioSource,scriptSource,sotSource=null,channel,replace=false,supervisor=null}) {
  const audioSha=hash(audioSource),scriptSha=hash(scriptSource),scriptText=fs.readFileSync(scriptSource,"utf8").trim();
  if(scriptText.length<500)throw new Error(`script is too short to be a final long-form package (${scriptText.length} characters)`);
  if(/\[(?:placeholder|host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>\r\n]{2,80}>/i.test(scriptText))throw new Error("script contains unresolved placeholders; final intake must be production-ready");
  const paths={audio:path.join(root,"assets","TH_Converted.mp3"),script:path.join(root,"scripts",episode,"script.md"),narration:path.join(root,"scripts",episode,"narration.txt"),sot:path.join(root,"scripts",episode,"sot.json"),intake:path.join(root,"build","intake",`${episode}.json`),binding:path.join(root,CURRENT_INPUT_BINDING)};
  const controlled=validateSupervisor(root,episode,supervisor?{...supervisor,audioSource,scriptSource,sotSource}:null);
  if(!controlled) {
    const existing=[paths.audio,paths.script,paths.narration,paths.intake].filter(fs.existsSync);
    if(existing.length&&!replace)throw new Error(`episode intake already exists; inspect it or rerun with --replace:\n${existing.join("\n")}`);
    if(replace&&fs.existsSync(paths.audio)) { const current=hash(paths.audio); for(const entry of fs.existsSync(path.dirname(paths.intake))?fs.readdirSync(path.dirname(paths.intake)):[]) { if(!entry.endsWith(".json")||entry.toUpperCase()===`${episode}.JSON`)continue; try { const prior=readJson(path.join(path.dirname(paths.intake),entry)); if(prior?.inputs?.audio?.file==="assets/TH_Converted.mp3"&&prior.inputs.audio.sha256===current)throw new Error(`${entry} still binds assets/TH_Converted.mp3 by sha256; overwriting it would silently invalidate ${prior.episode||entry}'s intake record. Finish and reset that episode first (npm run reset:episode).`); } catch(error) { if(/still binds/.test(error.message))throw error; } } }
    atomicCopy(audioSource,paths.audio); atomicCopy(scriptSource,paths.script); atomicCopy(scriptSource,paths.narration);
  } else {
    const identity={episode,supervisor:controlled,audioSha,scriptSha};
    if(!equalOrMissing(paths.script,scriptSha)||!equalOrMissing(paths.narration,scriptSha))throw new Error("hash-conflict: partial intake script or narration differs; matching components were preserved");
    const global=ensureGlobalAudio(root,paths,identity);
    if(global.action==="handover") {
      const pending=bindingFor({...identity,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),status:"handover-pending",pending:{from:{episode:global.binding.episode,jobId:global.binding.jobId,audioSha256:global.binding.audio.sha256},startedAt:new Date().toISOString()}});
      writeValidatedCurrentInputBinding(root,pending);
    }
    if(global.action==="copy"||global.action==="handover"||global.action==="resume-handover")atomicCopy(audioSource,paths.audio);
    if(existingHash(paths.audio)!==audioSha)throw new Error("hash-conflict: global audio did not materialize as requested");
    copyIfMissing(scriptSource,paths.script,scriptSha); copyIfMissing(scriptSource,paths.narration,scriptSha);
    const record=bindingFor({...identity,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),preparedAt:new Date().toISOString()});
    writeValidatedCurrentInputBinding(root,record);
  }
  let sotBinding=null;
  if(controlled?.sourceSot){
    sotBinding=stageJobSotManifest({root,episode,jobDir:controlled.jobDir,sourceRelative:controlled.sourceSot,targetFile:rel(root,paths.sot)});
  } else if(fs.existsSync(paths.sot)){
    throw new Error(`episode SOT input already exists; inspect it or remove it through the authorized episode workflow: ${rel(root,paths.sot)}`);
  }
  const audioDurationMs = probeDurationMs(paths.audio);
  const rights = {
    script: { basis: "operator-supplied-input" },
    narration: { basis: "operator-supplied-input" },
    ...(sotBinding ? { sot: { basis: "source-use-assessed-per-clip", attributionIsPermission: false } } : {})
  };
  const record={schemaVersion:2,channel,episode,preparedAt:new Date().toISOString(),inputs:{audio:{originalPath:audioSource,file:rel(root,paths.audio),bytes:fs.statSync(paths.audio).size,sha256:hash(paths.audio),durationMs:audioDurationMs},script:{originalPath:scriptSource,file:rel(root,paths.script),narrationFile:rel(root,paths.narration),bytes:fs.statSync(paths.script).size,characters:scriptText.length,sha256:hash(paths.script)},...(sotBinding?{sot:{file:sotBinding.file,sha256:sotBinding.sha256,sourceSha256:sotBinding.sourceSha256,clipFiles:sotBinding.clips.map(row=>({id:row.id,file:row.file,fileSha256:row.fileSha256}))}}:{})},rights,...(controlled?{supervisor:{jobId:controlled.jobId,binding:CURRENT_INPUT_BINDING}}:{}),allowedModes:["claude-only","codex-only","claude+codex"],suggestedMode:"claude+codex",status:"staged-not-declared"};
  const prior=fs.existsSync(paths.intake)?readJson(paths.intake):null;
  if(!prior || JSON.stringify(prior.inputs)!==JSON.stringify(record.inputs) || JSON.stringify(prior.rights)!==JSON.stringify(record.rights) || prior.supervisor?.jobId!==record.supervisor?.jobId)atomicJson(paths.intake,record,validateIntakeRecord);
  return {paths,record,idempotent:existingHash(paths.audio)===audioSha&&existingHash(paths.script)===scriptSha&&existingHash(paths.narration)===scriptSha};
}

export const sha256File = hash;
