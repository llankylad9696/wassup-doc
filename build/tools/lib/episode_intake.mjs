import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

export const CURRENT_INPUT_BINDING = "build/intake/current_input_binding.json";
export const CHANNEL_PROFILE_PATH = "production/CHANNEL_PROFILE.md";
// An unbound global input is runtime state, not a new episode asset.  Keep its quarantine
// outside the canonical asset namespace and key every archive by both the original relative
// path and the complete content digest so retries cannot overwrite a different byte stream.
export const UNBOUND_INPUT_QUARANTINE_ROOT = "build/intake/quarantine/unbound-inputs";
export const UNBOUND_INPUT_QUARANTINE_LOCK = "build/intake/quarantine/unbound-inputs.lock";
export const UNBOUND_INPUT_QUARANTINE_SCHEMA_VERSION = 1;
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
const validCommit = value => /^[a-f0-9]{40}$/i.test(value||"");
const sleep = ms => { const wait = new Int32Array(new SharedArrayBuffer(4)); Atomics.wait(wait, 0, 0, ms); };
const defaultAlive = pid => {
  if(!Number.isInteger(Number(pid)) || Number(pid)<=0)return false;
  try { process.kill(Number(pid), 0); return true; } catch(error) { return error?.code !== "ESRCH"; }
};
const currentRevision = root => {
  try {
    const result=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,"-C",root,"rev-parse","HEAD"],{encoding:"utf8",windowsHide:true,shell:false});
    const value=String(result.stdout||"").trim().toLowerCase();
    return result.status===0&&validCommit(value)?value:null;
  } catch { return null; }
};
export function validateIntakeProfile(profile, channel = profile?.channel) {
  if(!profile || profile.path!==CHANNEL_PROFILE_PATH || !validHash(profile.sha256) || typeof profile.channel!=="string" || !profile.channel.trim() || profile.channel!==channel) throw new Error("intake profile binding is malformed or untrusted");
  return profile;
}
export const isPathDescendant = (parent,child) => { const relative=path.relative(parent,child); return relative!=="" && !relative.startsWith(".."+path.sep) && relative!==".." && !path.isAbsolute(relative); };
const atomicWrite = (file, bytes) => { fs.mkdirSync(path.dirname(file),{recursive:true}); const temp=`${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`; fs.writeFileSync(temp,bytes,{flag:"wx"}); fs.renameSync(temp,file); };
const atomicCopy = (source,destination) => atomicWrite(destination,fs.readFileSync(source));
const readJson = file => JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
const atomicWriteNew = (file, bytes) => {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=`${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  let fd;
  try {
    fd=fs.openSync(temp,"wx");
    fs.writeFileSync(fd,bytes);
    try { fs.fsyncSync(fd); } catch {}
  } finally {
    if(fd!==undefined)try { fs.closeSync(fd); } catch {}
  }
  try {
    // Publish only a fully written file.  A hard-link create is atomic and O_EXCL-like on NTFS
    // and POSIX: an existing destination can never be replaced by a retry or a concurrent writer.
    fs.linkSync(temp,file);
  } finally {
    try { fs.rmSync(temp,{force:true}); } catch {}
  }
};

function withIntakeMutationLock(root, fn, {timeoutMs=15_000, staleMs=30_000, now=Date.now, isProcessAlive=defaultAlive}={}) {
  const lock=path.join(root,UNBOUND_INPUT_QUARANTINE_LOCK), owner=path.join(lock,"owner.json");
  fs.mkdirSync(path.dirname(lock),{recursive:true});
  const start=typeof now === "function" ? now() : Number(now);
  const deadline=start+timeoutMs;
  while(true) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(owner,`${JSON.stringify({schemaVersion:1,pid:process.pid,acquiredAt:new Date(start).toISOString()})}\n`,{flag:"wx"}); }
      catch(error) { try { fs.rmSync(lock,{recursive:true,force:true}); } catch {} throw error; }
      break;
    } catch(error) {
      if(error?.code!=="EEXIST")throw error;
      let stale=false;
      try {
        const held=readJson(owner), heldAt=Date.parse(held.acquiredAt||"");
        stale=Number.isFinite(heldAt)&&start-heldAt>staleMs&&!isProcessAlive(held.pid);
      } catch {
        try { stale=start-fs.statSync(lock).mtimeMs>staleMs; } catch {}
      }
      if(stale) { try { fs.rmSync(lock,{recursive:true,force:true}); continue; } catch {} }
      if(start>deadline||Date.now()>deadline)throw new Error("episode intake mutation lock timed out");
      sleep(25);
    }
  }
  try { return fn(); }
  finally { try { fs.rmSync(lock,{recursive:true,force:true}); } catch {} }
}

function existingHash(file) { return fs.existsSync(file) ? hash(file) : null; }
function equalOrMissing(file,expected) { const actual=existingHash(file); return actual===null || actual===expected; }
function copyIfMissing(source,destination,expected) { const actual=existingHash(destination); if(actual===expected)return false; if(actual!==null)throw new Error(`hash-conflict: ${rel(path.dirname(path.dirname(destination)),destination)} differs from its requested input`); atomicCopy(source,destination); return true; }

function quarantineKey(originalRelative,sha256) {
  if(!safeRelative(originalRelative)||!validHash(sha256))throw new Error("unbound input quarantine identity is malformed");
  // Encoding the complete normalized relative path (rather than replacing separators) avoids
  // aliases such as `a/b` and `a__b` sharing an archive key.  The full SHA-256 remains visible in
  // the filename and is the content collision guard.
  const normalized=originalRelative.replaceAll("\\", "/");
  return `${encodeURIComponent(normalized)}--${sha256}.bin`;
}

export function unboundInputQuarantinePaths(root, {originalPath="assets/TH_Converted.mp3", sha256}={}) {
  const file=path.join(root,UNBOUND_INPUT_QUARANTINE_ROOT,quarantineKey(originalPath,sha256));
  return {archive:file,evidence:`${file}.json`,archiveRelative:rel(root,file),evidenceRelative:rel(root,`${file}.json`)};
}

export function validateUnboundInputQuarantineEvidence(evidence) {
  if(!evidence || evidence.schemaVersion!==UNBOUND_INPUT_QUARANTINE_SCHEMA_VERSION || evidence.kind!=="unbound-input-quarantine" || evidence.status!=="unbound" || evidence.bindingStatus!=="unbound" || !validEpisode(evidence.episode) || !validJobId(evidence.jobId) || !safeRelative(evidence.originalPath) || !safeRelative(evidence.archivePath) || !validHash(evidence.sha256) || !Number.isSafeInteger(evidence.bytes) || evidence.bytes<0 || !validTimestamp(evidence.archivedAt) || !(evidence.engineIdentity===null || typeof evidence.engineIdentity==="string") || !(evidence.revision===null || validCommit(evidence.revision))) throw new Error("unbound input quarantine evidence is malformed or untrusted");
  if(evidence.originalPath!=="assets/TH_Converted.mp3")throw new Error("unbound input quarantine evidence is malformed or untrusted");
  return evidence;
}

const evidenceBytes=evidence=>`${JSON.stringify(evidence,null,2)}\n`;
function readQuarantineEvidence(file) {
  try { return validateUnboundInputQuarantineEvidence(readJson(file)); } catch(error) {
    if(error?.code === "ENOENT")return null;
    throw error;
  }
}

function sameQuarantineIdentity(left,right) {
  return left?.schemaVersion===right?.schemaVersion && left?.kind===right?.kind && left?.status===right?.status && left?.bindingStatus===right?.bindingStatus && left?.episode===right?.episode && left?.jobId===right?.jobId && left?.engineIdentity===right?.engineIdentity && left?.revision===right?.revision && left?.originalPath===right?.originalPath && left?.archivePath===right?.archivePath && left?.sha256===right?.sha256 && left?.bytes===right?.bytes;
}

/**
 * Preserve an unbound canonical audio file before making its path available to a supervisor job.
 * This is deliberately explicit and is only called by supervisor-bound intake with the user's
 * approved quarantine flag.  The archive and evidence are immutable and replay-safe.
 */
export function quarantineUnboundGlobalAudio({root, originalPath="assets/TH_Converted.mp3", expectedSha256=null, episode, jobId, engineIdentity=null, revision=undefined, now=()=>new Date().toISOString(), beforeRelease=null, isProcessAlive=defaultAlive}={}) {
  if(!root||!validEpisode(episode)||!validJobId(jobId))throw new Error("unbound input quarantine requires a valid episode and supervisor jobId");
  const originalRelative=String(originalPath).replaceAll("\\", "/");
  if(!safeRelative(originalRelative))throw new Error("unbound input quarantine original path must be repository-relative");
  const original=path.join(root,originalRelative);
  let initialStat=null;
  try { initialStat=fs.lstatSync(original); } catch(error) { if(error?.code !== "ENOENT")throw error; }
  if(initialStat && (!initialStat.isFile() || initialStat.isSymbolicLink()))throw new Error("unbound input quarantine refuses a non-regular or symbolic-link destination");
  const initialSha=initialStat ? hash(original) : (expectedSha256 ? String(expectedSha256).toLowerCase() : null);
  if(initialSha&&!validHash(initialSha))throw new Error("unbound input quarantine source hash is malformed");
  if(initialStat&&expectedSha256&&initialSha!==String(expectedSha256).toLowerCase())throw new Error("unbound input changed before quarantine; original preserved");
  if(!initialSha) return {status:"already-released",originalPath:originalRelative,archivePath:null,evidencePath:null};
  return withIntakeMutationLock(root,()=>{
    // No binding for the old bytes is ever invented.  A concurrently published binding means
    // another owner won the race; leave the original untouched and let the caller retry safely.
    const observed=readCurrentInputBinding(root);
    if(observed)throw new Error("active-foreign-input: supervisor binding appeared during unbound quarantine");
    let stat=null;
    try { stat=fs.lstatSync(original); } catch(error) { if(error?.code !== "ENOENT")throw error; }
    if(stat && (!stat.isFile() || stat.isSymbolicLink()))throw new Error("unbound input quarantine refuses a non-regular or symbolic-link destination");
    const originalSha=stat ? hash(original) : initialSha;
    if(originalSha!==initialSha)throw new Error("unbound input changed before quarantine; original preserved");
    const bytes=stat ? stat.size : null;
    const paths=unboundInputQuarantinePaths(root,{originalPath:originalRelative,sha256:originalSha}), archivePath=paths.archiveRelative, evidencePath=paths.evidenceRelative;
    const revisionValue=revision===undefined ? currentRevision(root) : (revision===null ? null : String(revision).toLowerCase());
    if(revisionValue!==null&&!validCommit(revisionValue))throw new Error("unbound input quarantine revision is malformed");
    const archiveExists=fs.existsSync(paths.archive), evidenceExists=fs.existsSync(paths.evidence);
    let archiveBytes=bytes;
    if(archiveExists) {
      const archiveStat=fs.lstatSync(paths.archive);
      if(!archiveStat.isFile()||archiveStat.isSymbolicLink()||hash(paths.archive)!==originalSha||(bytes!==null&&archiveStat.size!==bytes))throw new Error("unbound input quarantine archive collision or integrity mismatch");
      archiveBytes=archiveStat.size;
    } else {
      if(!stat)throw new Error("unbound input quarantine archive is missing after original release");
      // O_EXCL final publication makes a concurrent archive collision visible instead of silently
      // replacing evidence from another unbound source.
      atomicWriteNew(paths.archive,fs.readFileSync(original));
      const check=fs.statSync(paths.archive);
      if(check.size!==bytes||hash(paths.archive)!==originalSha)throw new Error("unbound input quarantine archive verification failed");
      archiveBytes=check.size;
    }
    const timestamp=typeof now === "function" ? now() : now;
    const candidate={schemaVersion:UNBOUND_INPUT_QUARANTINE_SCHEMA_VERSION,kind:"unbound-input-quarantine",status:"unbound",bindingStatus:"unbound",episode:String(episode).toUpperCase(),jobId,engineIdentity:engineIdentity===undefined?null:engineIdentity,revision:revisionValue,originalPath:originalRelative,archivePath,sha256:originalSha,bytes:archiveBytes,archivedAt:timestamp};
    validateUnboundInputQuarantineEvidence(candidate);
    let evidence=candidate;
    if(evidenceExists) {
      const prior=readQuarantineEvidence(paths.evidence);
      if(!sameQuarantineIdentity(prior,candidate))throw new Error("unbound input quarantine evidence collision or identity mismatch");
      evidence=prior;
    } else {
      atomicWriteNew(paths.evidence,evidenceBytes(candidate));
      evidence=validateUnboundInputQuarantineEvidence(readJson(paths.evidence));
    }
    // A test/integration hook can model a binding publication between archive and release.  The
    // production path leaves it unset; all supported callers remain serialized by the lock.
    if(typeof beforeRelease === "function")beforeRelease({archivePath:paths.archive,evidencePath:paths.evidence,originalPath:original});
    const raced=readCurrentInputBinding(root);
    if(raced)throw new Error("active-foreign-input: supervisor binding appeared during unbound quarantine");
    let latest;
    try { latest=fs.lstatSync(original); } catch(error) { if(error?.code === "ENOENT")return {...evidence,status:"released",evidenceStatus:evidence.status,archivePath,evidencePath}; throw error; }
    if(!latest.isFile()||latest.isSymbolicLink()||latest.size!==evidence.bytes||hash(original)!==evidence.sha256)throw new Error("unbound input changed during quarantine; original preserved");
    fs.rmSync(original,{force:false});
    if(fs.existsSync(original))throw new Error("unbound input quarantine could not release the original path");
    return {...evidence,status:"released",evidenceStatus:evidence.status,archivePath,evidencePath};
  },{isProcessAlive});
}
export function validateCurrentInputBinding(binding) {
  if(!binding || ![1,2].includes(binding.schemaVersion) || !["bound","handover-pending"].includes(binding.status) || !validEpisode(binding.episode) || !validJobId(binding.jobId) || !validHash(binding.audio?.sha256) || !validHash(binding.script?.sha256) || !safeRelative(binding.audio?.source) || !safeRelative(binding.script?.source) || !safeRelative(binding.reservation) || !(typeof binding.engineIdentity==="string" || binding.engineIdentity===null)) throw new Error("intake binding is malformed or untrusted");
  if(binding.schemaVersion===2) {
    try { validateIntakeProfile(binding.profile); } catch { throw new Error("intake binding is malformed or untrusted"); }
  }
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
  if(!record || record.schemaVersion!==3 || !/^EP\d{3,}$/i.test(record.episode||"") || typeof record.channel!=="string" || !record.channel.trim() || !/^[a-f0-9]{64}$/i.test(record.inputs?.audio?.sha256||"") || !/^[a-f0-9]{64}$/i.test(record.inputs?.script?.sha256||"")) throw new Error("intake record is malformed or untrusted");
  try { validateIntakeProfile(record.profile,record.channel); } catch { throw new Error("intake record is malformed or untrusted"); }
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
  if(job.episode!==episode || job.inputs?.audio!==supervisor.sourceAudio || job.inputs?.script!==supervisor.sourceScript)throw new Error("supervisor intake manifest provenance does not match the requested sources");
  const canonical=file=>fs.realpathSync.native(path.resolve(file));
  const canonicalJobDir=canonical(jobDir),expectedAudio=canonical(path.join(jobDir,supervisor.sourceAudio)),expectedScript=canonical(path.join(jobDir,supervisor.sourceScript));
  if(!isPathDescendant(canonicalJobDir,expectedAudio) || !isPathDescendant(canonicalJobDir,expectedScript))throw new Error("supervisor intake manifest sources escape the active job");
  if(canonical(supervisor.audioSource)!==expectedAudio)throw new Error("supervisor intake audio source does not belong to the active job");
  if(canonical(supervisor.scriptSource)!==expectedScript)throw new Error("supervisor intake script source does not belong to the active job");
  const reservation=path.join(root,"production","reservations",episode,"reservation.json");
  if(!fs.existsSync(reservation))throw new Error(`supervisor intake requires reservation evidence: ${rel(root,reservation)}`);
  const record=readJson(reservation);
  if(record.episode!==episode || record.jobId!==supervisor.jobId)throw new Error("supervisor intake reservation is not bound to this job and episode");
  return {...supervisor,reservation:rel(root,reservation)};
}
function bindingFor({episode,supervisor,audioSha,scriptSha,audioPath,scriptPath,profile,preparedAt,status="bound",pending=null}) {
  return {schemaVersion:2,status,episode,jobId:supervisor.jobId,profile,audio:{path:audioPath,sha256:audioSha,source:supervisor.sourceAudio},script:{path:scriptPath,sha256:scriptSha,source:supervisor.sourceScript},reservation:supervisor.reservation,...(preparedAt?{preparedAt}:{}),...(pending?{pending}:{}),engineIdentity:supervisor.engineIdentity||null};
}
function ensureGlobalAudio(root,paths,identity,{allowUnboundQuarantine=false}={}) {
  const actual=existingHash(paths.audio),binding=readCurrentInputBinding(root);
  if(actual===null) return {action:"copy"};
  const sameIdentity=binding && binding.episode===identity.episode && binding.jobId===identity.supervisor.jobId && binding.profile.sha256===identity.profile.sha256 && binding.profile.channel===identity.profile.channel && binding.audio.sha256===identity.audioSha && binding.script.sha256===identity.scriptSha;
  if(binding&&!sameIdentity&&binding.status==="handover-pending")throw new Error("active-foreign-input: another supervisor handover is pending");
  if(actual===identity.audioSha) {
    if(binding&&!sameIdentity)throw new Error("active-foreign-input: identical audio is bound to another intake identity");
    return {action:binding?"reuse":"adopt"};
  }
  if(!binding) {
    if(allowUnboundQuarantine)return {action:"quarantine-unbound",actualHash:actual};
    throw new Error("ambiguous-unbound-input: existing global audio differs and has no trustworthy supervisor binding");
  }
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

export function prepareEpisodeIntake({root,episode,audioSource,scriptSource,channel,profile,replace=false,supervisor=null,quarantineUnbound=false,quarantineUnboundInput=false,quarantineUnboundAudio=false}) {
  const audioSha=hash(audioSource),scriptSha=hash(scriptSource),scriptText=fs.readFileSync(scriptSource,"utf8").trim();
  const profileBinding=validateIntakeProfile(profile,channel);
  if(scriptText.length<500)throw new Error(`script is too short to be a final long-form package (${scriptText.length} characters)`);
  if(/\[(?:placeholder|host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>\r\n]{2,80}>/i.test(scriptText))throw new Error("script contains unresolved placeholders; final intake must be production-ready");
  const paths={audio:path.join(root,"assets","TH_Converted.mp3"),script:path.join(root,"scripts",episode,"script.md"),narration:path.join(root,"scripts",episode,"narration.txt"),intake:path.join(root,"build","intake",`${episode}.json`),binding:path.join(root,CURRENT_INPUT_BINDING)};
  const controlled=validateSupervisor(root,episode,supervisor?{...supervisor,audioSource,scriptSource}:null);
  const quarantineRequested=Boolean(quarantineUnbound||quarantineUnboundInput||quarantineUnboundAudio);
  if(quarantineRequested&&!controlled)throw new Error("unbound input quarantine requires supervisor intake context");
  let quarantine=null;
  if(!controlled) {
    const existing=[paths.audio,paths.script,paths.narration,paths.intake].filter(fs.existsSync);
    if(existing.length&&!replace)throw new Error(`episode intake already exists; inspect it or rerun with --replace:\n${existing.join("\n")}`);
    if(replace&&fs.existsSync(paths.audio)) { const current=hash(paths.audio); for(const entry of fs.existsSync(path.dirname(paths.intake))?fs.readdirSync(path.dirname(paths.intake)):[]) { if(!entry.endsWith(".json")||entry.toUpperCase()===`${episode}.JSON`)continue; try { const prior=readJson(path.join(path.dirname(paths.intake),entry)); if(prior?.inputs?.audio?.file==="assets/TH_Converted.mp3"&&prior.inputs.audio.sha256===current)throw new Error(`${entry} still binds assets/TH_Converted.mp3 by sha256; overwriting it would silently invalidate ${prior.episode||entry}'s intake record. Finish and reset that episode first (npm run reset:episode).`); } catch(error) { if(/still binds/.test(error.message))throw error; } } }
    atomicCopy(audioSource,paths.audio); atomicCopy(scriptSource,paths.script); atomicCopy(scriptSource,paths.narration);
  } else {
    const identity={episode,supervisor:controlled,audioSha,scriptSha,profile:profileBinding};
    if(!equalOrMissing(paths.script,scriptSha)||!equalOrMissing(paths.narration,scriptSha))throw new Error("hash-conflict: partial intake script or narration differs; matching components were preserved");
    const global=ensureGlobalAudio(root,paths,identity,{allowUnboundQuarantine:quarantineRequested});
    if(global.action==="quarantine-unbound") quarantine=quarantineUnboundGlobalAudio({root,originalPath:rel(root,paths.audio),expectedSha256:global.actualHash,episode,jobId:controlled.jobId,engineIdentity:controlled.engineIdentity});
    if(global.action==="handover") {
      const pending=bindingFor({...identity,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),status:"handover-pending",pending:{from:{episode:global.binding.episode,jobId:global.binding.jobId,audioSha256:global.binding.audio.sha256},startedAt:new Date().toISOString()}});
      writeValidatedCurrentInputBinding(root,pending);
    }
    if(global.action==="copy"||global.action==="handover"||global.action==="resume-handover"||global.action==="quarantine-unbound")atomicCopy(audioSource,paths.audio);
    if(existingHash(paths.audio)!==audioSha)throw new Error("hash-conflict: global audio did not materialize as requested");
    copyIfMissing(scriptSource,paths.script,scriptSha); copyIfMissing(scriptSource,paths.narration,scriptSha);
    const record=bindingFor({...identity,audioPath:rel(root,paths.audio),scriptPath:rel(root,paths.script),preparedAt:new Date().toISOString()});
    writeValidatedCurrentInputBinding(root,record);
  }
  const record={schemaVersion:3,channel,profile:profileBinding,episode,preparedAt:new Date().toISOString(),inputs:{audio:{originalPath:audioSource,file:rel(root,paths.audio),bytes:fs.statSync(paths.audio).size,sha256:hash(paths.audio)},script:{originalPath:scriptSource,file:rel(root,paths.script),narrationFile:rel(root,paths.narration),bytes:fs.statSync(paths.script).size,characters:scriptText.length,sha256:hash(paths.script)}},...(controlled?{supervisor:{jobId:controlled.jobId,binding:CURRENT_INPUT_BINDING}}:{}),...(quarantine?{unboundInputQuarantine:{status:quarantine.evidenceStatus||quarantine.status,operationStatus:quarantine.status,originalPath:quarantine.originalPath,archivePath:quarantine.archivePath,evidencePath:quarantine.evidencePath,sha256:quarantine.sha256,bytes:quarantine.bytes}}:{}),allowedModes:["claude-only","codex-only","claude+codex"],suggestedMode:"claude+codex",status:"staged-not-declared"};
  const prior=fs.existsSync(paths.intake)?readJson(paths.intake):null;
  if(!prior || JSON.stringify(prior.inputs)!==JSON.stringify(record.inputs) || JSON.stringify(prior.profile)!==JSON.stringify(record.profile) || prior.supervisor?.jobId!==record.supervisor?.jobId)atomicJson(paths.intake,record,validateIntakeRecord);
  return {paths,record,quarantine,idempotent:existingHash(paths.audio)===audioSha&&existingHash(paths.script)===scriptSha&&existingHash(paths.narration)===scriptSha};
}

export function validateIntakeStartupEvidence(root, episode, evidence) {
  const intakeFile=path.join(root,evidence[0]),bindingFile=path.join(root,evidence[1]);
  try {
    const intake=readJson(intakeFile),binding=validateCurrentInputBinding(readJson(bindingFile));
    const isLegacy = intake.schemaVersion === 2 || binding.schemaVersion === 1;
    const intakeEpisodeOk = String(intake.episode).toUpperCase() === episode;
    const intakeBindingOk = intake.supervisor?.jobId && intake.supervisor.binding === CURRENT_INPUT_BINDING && binding.episode === episode && binding.jobId === intake.supervisor.jobId && binding.audio.sha256 === intake.inputs?.audio?.sha256 && binding.script.sha256 === intake.inputs?.script?.sha256;
    if(!intakeEpisodeOk || !intakeBindingOk) return {ok:false,reason:"intake episode, profile, supervisor job, or input binding mismatch"};
    if(!isLegacy && (intake.schemaVersion !== 3 || !intake.profile || intake.profile.channel !== intake.channel || binding.profile.path !== intake.profile?.path || binding.profile.sha256 !== intake.profile?.sha256 || binding.profile.channel !== intake.channel)) return {ok:false,reason:"intake episode, profile, supervisor job, or input binding mismatch"};
    const jobsRoot=path.join(root,"production","jobs"),matches=fs.existsSync(jobsRoot)?fs.readdirSync(jobsRoot,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>path.join(jobsRoot,x.name)).filter(dir=>{try{return readJson(path.join(dir,"job.json")).jobId===binding.jobId;}catch{return false;}}):[];
    if(matches.length!==1)return {ok:false,reason:"intake supervisor job identity is missing or ambiguous"};
    const job=readJson(path.join(matches[0],"job.json")),audioSource=path.join(matches[0],job.inputs?.audio||""),scriptSource=path.join(matches[0],job.inputs?.script||""),reservation=readJson(path.join(root,binding.reservation));
    const sameFile=(left,right)=>fs.realpathSync.native(path.resolve(left))===fs.realpathSync.native(path.resolve(right));
    const profileFile = binding.profile ? path.join(root, binding.profile.path) : null;
    if(job.episode!==episode || job.inputs?.audio!==binding.audio.source || job.inputs?.script!==binding.script.source || reservation.episode!==episode || reservation.jobId!==binding.jobId || !fs.existsSync(audioSource) || !fs.existsSync(scriptSource) || (profileFile && (!fs.existsSync(profileFile) || hash(profileFile)!==binding.profile.sha256)) || hash(audioSource)!==binding.audio.sha256 || hash(scriptSource)!==binding.script.sha256 || !sameFile(intake.inputs.audio.originalPath,audioSource) || !sameFile(intake.inputs.script.originalPath,scriptSource) || hash(path.join(root,binding.audio.path))!==binding.audio.sha256 || hash(path.join(root,binding.script.path))!==binding.script.sha256) return {ok:false,reason:"intake profile, source, reservation, job, or destination binding is stale or foreign"};
    return {ok:true,reason:isLegacy ? "legacy episode intake and current supervisor binding validate" : "episode intake, channel profile, supervisor job/input, reservation, and canonical destinations validate"};
  } catch(error) { return {ok:false,reason:`intake validation failed: ${error.message}`}; }
}

export const sha256File = hash;
