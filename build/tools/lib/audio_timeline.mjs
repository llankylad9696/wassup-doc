import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildVoMasterFilter, loadVoMasterPolicy } from "./vo_master.mjs";

const SHA256_RE=/^[0-9a-f]{64}$/i;
const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const fail=message=>{throw new Error(`AUDIO TIMELINE REFUSED: ${message}`);};
const inside=(root,relative,label)=>{
  if(typeof relative!=="string"||!relative.trim()||path.isAbsolute(relative))fail(`${label} must be a project-relative path`);
  const resolved=path.resolve(root,relative),rel=path.relative(root,resolved);
  if(rel.startsWith("..")||path.isAbsolute(rel))fail(`${label} escapes the project: ${relative}`);
  return resolved;
};

export function validateMusicTimeline({root,episode,manifestFile,expectedDuration,continuityToleranceSec=.05,durationToleranceSec=.75}){
  const absolute=path.resolve(root,manifestFile),manifest=JSON.parse(fs.readFileSync(absolute,"utf8"));
  if(manifest.schemaVersion!==2||manifest.episode!==episode)fail(`music manifest is legacy or belongs to ${manifest.episode||"no episode"}`);
  const plan=inside(root,manifest.planFile,"planFile");
  if(!fs.existsSync(plan)||manifest.planSha256!==sha256File(plan))fail("music plan is missing or changed after apply");
  for(const [fileField,hashField] of [["reviewAttestation","reviewAttestationSha256"]]){
    const file=inside(root,manifest[fileField],fileField);
    if(!fs.existsSync(file)||manifest[hashField]!==sha256File(file))fail(`${fileField} is missing or changed after apply`);
  }
  if(!Array.isArray(manifest.cues)||!manifest.cues.length)fail("cues[] is empty");
  const files=[],cues=[],stemFiles=[];let priorEnd=0;
  const planCueById = new Map((plan.cues || []).map(cue => [cue.id, cue]));
  for(const [index,cue] of manifest.cues.entries()){
    const label=cue.id||`cue ${index+1}`,start=Number(cue.startSec),end=Number(cue.endSec);
    if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)fail(`${label} has invalid startSec/endSec`);
    if(Math.abs(start-priorEnd)>continuityToleranceSec)fail(`${label} creates a gap or overlap after ${priorEnd}s`);
    priorEnd=end;
    if(cue.mode==="silence"){
      if(cue.status!=="intentional-silence"||cue.file)fail(`${label} silence must be explicit and file-free`);
      cues.push({...cue,startSec:start,endSec:end});continue;
    }
    if(!["owned-library","suno-generated"].includes(cue.mode))fail(`${label} has unsupported mode ${cue.mode}`);
    if(cue.mode==="owned-library"&&cue.status!=="selected-owned")fail(`${label} owned cue is not selected-owned`);
    if(cue.mode==="suno-generated"&&cue.status!=="selected-reviewed")fail(`${label} generated cue is not selected-reviewed`);
    const file=inside(root,cue.file,`${label}.file`);
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())fail(`${label} audio file is missing`);
    if(!SHA256_RE.test(String(cue.fileSha256||""))||sha256File(file)!==cue.fileSha256)fail(`${label} audio bytes differ from the reviewed selection`);
    const integratedLufs=Number(cue.mix?.integratedLufs),duckDb=Number(cue.mix?.narrationDuckingDb);
    if(!Number.isFinite(integratedLufs)||!Number.isFinite(duckDb))fail(`${label} has no finite mix envelope`);
    files.push({cueId:label,path:file,relative:path.relative(root,file).replaceAll("\\","/"),sha256:cue.fileSha256});
    if (cue.stems !== undefined && !Array.isArray(cue.stems)) fail(`${label} provider stems must be an array`);
    for (const stem of cue.stems || []) {
      const stemFile = inside(root, stem.file, `${label} stem file`);
      if (stem.providerSupplied !== true || !stem.name || !SHA256_RE.test(String(stem.fileSha256 || "")) || !fs.existsSync(stemFile) || !fs.statSync(stemFile).isFile() || sha256File(stemFile) !== stem.fileSha256) fail(`${label} has an unbound or changed provider stem`);
      stemFiles.push({cueId:label,name:stem.name,path:stemFile,relative:path.relative(root,stemFile).replaceAll("\\","/"),sha256:stem.fileSha256});
    }
    const authored = planCueById.get(cue.id) || {};
    cues.push({...authored,...cue,startSec:start,endSec:end,integratedLufs,duckDb,inputIndex:files.length});
  }
  if(Number.isFinite(expectedDuration)&&Math.abs(priorEnd-Number(expectedDuration))>durationToleranceSec)fail(`timeline ends at ${priorEnd}s, expected ${expectedDuration}s`);
  return {manifest,manifestFile:absolute,manifestSha256:sha256File(absolute),durationSec:priorEnd,cues,files,stemFiles};
}

export function buildMusicMixPlan(timeline){
  return buildAudioMixPlan(timeline,{files:[],cues:[]},{files:[],cues:[]},{masterVoice:false});
}

export function validateSfxOverlays({root,episode,manifestFile,autoplaceFile=null,libraryFile="production/OWNED_SFX_LIBRARY.json"}){
  const absolute=path.resolve(root,manifestFile),manifest=JSON.parse(fs.readFileSync(absolute,"utf8"));
  if(manifest.schemaVersion!==2||manifest.episode!==episode||!Array.isArray(manifest.cues))fail("generated SFX manifest is legacy, malformed, or episode-mismatched");
  const plan=inside(root,manifest.plan,"SFX plan");if(!fs.existsSync(plan)||manifest.planSha256!==sha256File(plan))fail("SFX plan is missing or changed after generation");
  if (manifest.cues.length === 0) {
    if (manifest.status && manifest.status !== "complete") fail("empty generated SFX manifest is incomplete");
    return {manifest,manifestFile:absolute,manifestSha256:sha256File(absolute),files:[],cues:[]};
  }
  const attestationFile=inside(root,manifest.reviewAttestation,"SFX review attestation");if(!fs.existsSync(attestationFile))fail("SFX review attestation is missing");
  const attestation=JSON.parse(fs.readFileSync(attestationFile,"utf8"));if(attestation.manifestSha256!==sha256File(absolute)||attestation.producerRunId!==manifest.producerRunId||attestation.reviewerRunId!==manifest.reviewerRunId)fail("SFX review attestation is stale or not independent");
  const reviewed=new Set(attestation.reviewedCueNames||[]),files=[],cues=[];
  for(const cue of manifest.cues){
    if(cue.status!=="approved"||!reviewed.has(cue.name))fail(`${cue.name||"unnamed SFX"} is not independently approved`);
    const file=inside(root,cue.file,`${cue.name}.file`);if(!fs.existsSync(file)||!SHA256_RE.test(String(cue.fileSha256||""))||sha256File(file)!==cue.fileSha256)fail(`${cue.name} bytes changed after review`);
    const startSec=Number(cue.startSec),durationSeconds=Number(cue.durationSeconds),volume=Number(cue.volume);if(!Number.isFinite(startSec)||startSec<0||!Number.isFinite(durationSeconds)||durationSeconds<=0||!Number.isFinite(volume)||volume<=0||volume>1)fail(`${cue.name} has invalid timing or volume`);
    files.push({cueId:cue.name,path:file,relative:path.relative(root,file).replaceAll("\\","/"),sha256:cue.fileSha256});cues.push({...cue,startSec,durationSeconds,volume});
  }
  if(autoplaceFile){
    const autoplaceAbsolute=inside(root,autoplaceFile,"SFX autoplace plan"),auto=JSON.parse(fs.readFileSync(autoplaceAbsolute,"utf8"));
    if(auto.schemaVersion!==1||String(auto.episode).toUpperCase()!==String(episode).toUpperCase()||!Array.isArray(auto.cues))fail("SFX autoplace plan is legacy, malformed, or episode-mismatched");
      const libraryAbsolute=inside(root,libraryFile,"SFX library"),library=JSON.parse(fs.readFileSync(libraryAbsolute,"utf8")),reviewedNames=new Set(library.review?.reviewedCueNames||[]);
    for(const cue of auto.cues){
      if(cue.mode!=="owned-library"||cue.status!=="selected-owned")fail(`${cue.name||"unnamed owned SFX"} is not a selected owned cue`);
      const libraryCue=library.cues?.find(row=>row.name===cue.libraryCueName);if(!libraryCue||libraryCue.status!=="approved"||!reviewedNames.has(libraryCue.name))fail(`${cue.name} is not backed by an independently approved library cue`);
      const file=inside(root,cue.file,`${cue.name}.file`);if(!fs.existsSync(file)||!SHA256_RE.test(String(cue.fileSha256||""))||sha256File(file)!==cue.fileSha256)fail(`${cue.name} bytes changed after autoplace`);
      if(cue.fileSha256!==libraryCue.fileSha256&&cue.fileSha256!==libraryCue.sha256)fail(`${cue.name} hash does not match its approved library cue`);
      const startSec=Number(cue.startSec),durationSeconds=Number(cue.durationSeconds),volume=Number(cue.volume);if(!Number.isFinite(startSec)||startSec<0||!Number.isFinite(durationSeconds)||durationSeconds<=0||!Number.isFinite(volume)||volume<=0||volume>1)fail(`${cue.name} has invalid autoplace timing or volume`);
      files.push({cueId:cue.name,path:file,relative:path.relative(root,file).replaceAll("\\","/"),sha256:cue.fileSha256});cues.push({...cue,startSec,durationSeconds,volume});
    }
  }
  return {manifest,manifestFile:absolute,manifestSha256:sha256File(absolute),files,cues};
}

/** Validate the S22/S23 owned-only autoplace plan independently of the
 * per-episode generated manifest.  The library is the approval authority; the
 * plan only carries timing/gain projections and must not promote pending rows. */
export function validateSfxAutoplace({root, episode, autoplaceFile, libraryFile="production/OWNED_SFX_LIBRARY.json"} = {}) {
  const absolute = inside(root, autoplaceFile, "SFX autoplace plan");
  const plan = JSON.parse(fs.readFileSync(absolute, "utf8"));
  if (plan.schemaVersion !== 1 || String(plan.episode).toUpperCase() !== String(episode).toUpperCase() || !Array.isArray(plan.cues)) fail("SFX autoplace plan is legacy, malformed, or episode-mismatched");
  const libraryAbsolute = inside(root, libraryFile, "SFX library"), library = JSON.parse(fs.readFileSync(libraryAbsolute, "utf8"));
  const reviewed = new Set((library.review?.reviewedCueNames || []).map(String));
  const files = [], cues = [];
  for (const cue of plan.cues) {
    if (cue.mode !== "owned-library" || cue.status !== "selected-owned") fail(`${cue.name || "unnamed owned SFX"} is not selected-owned`);
    if (cue.editorialEvent === "transition-seam") {
      const seam = cue.authoredSeam || {};
      if (typeof seam.seamId !== "string" || !seam.seamId.trim() || typeof seam.reason !== "string" || seam.reason.trim().length < 12 || typeof seam.type !== "string" || !seam.type.trim()) fail(`${cue.name || "transition SFX"} lacks its authored seam id, type, or reason`);
    }
    const row = (library.cues || []).find(item => item?.name === cue.libraryCueName);
    if (!row || row.status !== "approved" || !reviewed.has(row.name)) fail(`${cue.name || "unnamed owned SFX"} is not independently approved in the channel library`);
    const file = inside(root, cue.file, `${cue.name}.file`);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || !SHA256_RE.test(String(cue.fileSha256 || "")) || sha256File(file) !== cue.fileSha256) fail(`${cue.name} audio bytes changed after autoplace`);
    const expected = String(row.fileSha256 || row.sha256 || "").toLowerCase();
    if (!expected || (expected.length === 64 ? cue.fileSha256.toLowerCase() !== expected : !cue.fileSha256.toLowerCase().startsWith(expected))) fail(`${cue.name} hash does not match its approved library cue`);
    const startSec = Number(cue.startSec), durationSeconds = Number(cue.durationSeconds), volume = Number(cue.volume);
    if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || !Number.isFinite(volume) || volume <= 0 || volume > 1) fail(`${cue.name} has invalid autoplace timing or volume`);
    files.push({ cueId: cue.name, path: file, relative: path.relative(root, file).replaceAll("\\", "/"), sha256: cue.fileSha256 });
    cues.push({ ...cue, startSec, durationSeconds, volume });
  }
  return { plan, autoplaceFile: absolute, autoplaceSha256: sha256File(absolute), libraryFile: libraryAbsolute, files, cues };
}

/** Validate a transient ambience manifest. Only recipe/hash metadata survives
 * after the consuming stage; callers evict the materialized files. */
export function validateAmbienceBeds({root, episode = null, manifestFile, expectedDuration = null, durationToleranceSec = .75} = {}) {
  const absolute = inside(root, manifestFile, "ambience manifest");
  const manifest = JSON.parse(fs.readFileSync(absolute, "utf8"));
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.beds || manifest.cues)) fail("ambience manifest is legacy or malformed");
  if (episode && String(manifest.episode || "").toUpperCase() !== String(episode).toUpperCase()) fail("ambience manifest has no matching episode binding");
  const rows = [...(manifest.beds || manifest.cues)].sort((a, b) => Number(a.startSec ?? a.start) - Number(b.startSec ?? b.start));
  const files = [], cues = [];
  const policyFile = path.join(root, "build", "config", "ambience_policy.json");
  const policy = fs.existsSync(policyFile) ? JSON.parse(fs.readFileSync(policyFile, "utf8")) : {};
  const roomToneRequired = policy.roomToneBedRequired === true;
  const continuityToleranceSec = Number(policy.roomToneContinuityToleranceSec ?? .05);
  const roomToneRows = rows.filter(row => row.roomTone === true);
  if (roomToneRequired && (manifest.roomToneBed !== true || roomToneRows.length === 0)) fail("continuous room-tone coverage is required");
  let prior = 0;
  for (const [index, row] of rows.entries()) {
    const start = Number(row.startSec ?? row.start), end = Number(row.endSec ?? row.end ?? (start + Number(row.durationSec || row.duration || 0)));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) fail(`ambience row ${index + 1} has invalid timing`);
    if (row.crossfadeSec !== undefined && (!Number.isFinite(Number(row.crossfadeSec)) || Number(row.crossfadeSec) < 0 || Number(row.crossfadeSec) > .3)) fail(`ambience row ${index + 1} has invalid crossfadeSec`);
    if (row.status === "intentional-silence") {
      if (roomToneRequired && row.roomTone === true) fail(`room-tone coverage cannot contain intentional silence at row ${index + 1}`);
      cues.push({ ...row, startSec: start, endSec: end, mode: "silence" }); prior = Math.max(prior, end); continue;
    }
    const file = inside(root, row.file, `ambience row ${index + 1}.file`);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || !SHA256_RE.test(String(row.fileSha256 || row.sha256 || "")) || sha256File(file) !== String(row.fileSha256 || row.sha256)) fail(`ambience row ${index + 1} bytes changed after review`);
    if (row.source === "ai33-reviewed-generated") {
      if (row.status !== "selected-reviewed") fail(`ambience row ${index + 1} generated bed is not selected-reviewed`);
      const provenance = row.provenance || {};
      if (provenance.provider !== "ai33" || provenance.service !== "suno" || !provenance.model || !provenance.requestId || !SHA256_RE.test(String(provenance.promptSha256 || "")) || provenance.rights?.basis !== "generated") fail(`ambience row ${index + 1} generated provenance is incomplete`);
      const review = row.review || {}, checks = review.checks || review;
      if (!review.reviewerRunId || review.reviewerRunId === review.producerRunId || ["noVocalsOrLyrics", "noRecognizableMelody", "steadyUnderNarration", "noAbruptTransients", "loopSeamPass"].some(key => checks[key] !== true)) fail(`ambience row ${index + 1} lacks an independent clean audio review`);
    } else if (row.status !== "selected-fallback" && row.status !== "intentional-silence") fail(`ambience row ${index + 1} has an unapproved source status`);
    const levelDb = Number(row.levelDb ?? row.mix?.levelDb ?? -30);
    if (!Number.isFinite(levelDb) || levelDb < -40 || levelDb > -20) fail(`ambience row ${index + 1} level must remain under narration`);
    files.push({ cueId: row.id || `ambience-${index + 1}`, path: file, relative: path.relative(root, file).replaceAll("\\", "/"), sha256: String(row.fileSha256 || row.sha256), source: row.source || null });
    cues.push({ ...row, startSec: start, endSec: end, levelDb, inputIndex: files.length + 0 });
    prior = Math.max(prior, end);
  }
  if (roomToneRequired) {
    let roomToneEnd = 0;
    for (const [index, row] of roomToneRows.entries()) {
      const start = Number(row.startSec ?? row.start), end = Number(row.endSec ?? row.end ?? (start + Number(row.durationSec || row.duration || 0)));
      if (index === 0 && Math.abs(start) > continuityToleranceSec) fail("room-tone coverage must start at zero");
      if (index > 0 && (start > roomToneEnd + continuityToleranceSec || start < roomToneEnd - .3 - continuityToleranceSec)) fail(`room-tone coverage has a gap or excessive overlap before row ${index + 1}`);
      roomToneEnd = Math.max(roomToneEnd, end);
    }
    if (Number.isFinite(expectedDuration) && Math.abs(roomToneEnd - Number(expectedDuration)) > durationToleranceSec) fail(`room-tone coverage ends at ${roomToneEnd}s, expected ${expectedDuration}s`);
  }
  if (Number.isFinite(expectedDuration) && Math.abs(prior - Number(expectedDuration)) > durationToleranceSec) fail(`ambience ends at ${prior}s, expected ${expectedDuration}s`);
  return { manifest, manifestFile: absolute, manifestSha256: sha256File(absolute), durationSec: prior, files, cues };
}

export function buildAudioMixPlan(timeline,sfx={files:[],cues:[]},ambience={files:[],cues:[]},options={} ){
  const audible=timeline.cues.filter(cue=>cue.mode!=="silence");
  const ambienceCues = ambience.cues || ambience.beds || [];
  const voiceClips = options.voiceClips || [];
  const gains = options.elementGains || {};
  const droppedSfx = new Set((options.droppedSfx || []).map(Number));
  const hasElements = audible.length || ambienceCues.length || sfx.cues.length || voiceClips.length;
  if(!hasElements && options.masterVoice === false)return {passthrough:true,inputs:[],filterComplex:"",outputLabel:""};
  const voMaster = buildVoMasterFilter({ policy: options.voPolicy || loadVoMasterPolicy(options.root || process.cwd()), voiceId: options.voiceId || null });
  const filters=[`[0:a]${voMaster}[vo_master]`];
  const sourceOffset = 1 + timeline.files.length + (ambience.files || []).length + sfx.files.length;
  const addDuckWindows = (dbField) => voiceClips.map(cue => {
    const start = Number(cue.startSec), end = Number(cue.endSec), db = Number(cue[dbField]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(db) || db > 0 || db < -60) fail(`SOT ${cue.id || "clip"} has invalid ${dbField} duck window`);
    const gain = Math.pow(10, db / 20).toFixed(6);
    return `volume=${gain}:enable='between(t\\,${start.toFixed(3)}\\,${end.toFixed(3)})'`;
  });
  for (const [index, cue] of voiceClips.entries()) {
    const duration = Number(cue.durationSeconds ?? Number(cue.endSec) - Number(cue.startSec));
    const sourceStart = Number(cue.sourceStartSec || 0), start = Number(cue.startSec), volume = Number(cue.volume ?? 1);
    const fadeIn = Math.max(0, Number(cue.fadeInMs ?? 80)) / 1000, fadeOut = Math.max(0, Number(cue.fadeOutMs ?? 120)) / 1000;
    if (!cue.path || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(sourceStart) || sourceStart < 0 || !Number.isFinite(start) || start < 0 || !Number.isFinite(volume) || volume <= 0 || volume > 1) fail(`SOT ${cue.id || index + 1} has invalid audio source, trim, timing, or volume`);
    const file = path.resolve(String(cue.path));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || (cue.fileSha256 && sha256File(file) !== cue.fileSha256)) fail(`SOT ${cue.id || index + 1} audio file is missing or changed`);
    const fades = `${fadeIn ? `,afade=t=in:st=0:d=${Math.min(fadeIn, duration / 2).toFixed(3)}` : ""}${fadeOut ? `,afade=t=out:st=${Math.max(0, duration - fadeOut).toFixed(3)}:d=${Math.min(fadeOut, duration / 2).toFixed(3)}` : ""}`;
    filters.push(`[${sourceOffset + index}:a]atrim=start=${sourceStart.toFixed(3)}:duration=${duration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume.toFixed(6)}${fades},adelay=${Math.round(start * 1000)}:all=1[sot_voice_${index}]`);
  }
  const voiceLabels = voiceClips.map((_, index) => `[sot_voice_${index}]`).join("");
  if (voiceLabels) filters.push(`[vo_master]${voiceLabels}amix=inputs=${1 + voiceClips.length}:duration=first:normalize=0[vo_mix]`);
  else filters.push("[vo_master]anull[vo_mix]");
  if(!hasElements) return {passthrough:false,inputs:[],filterComplex:`${filters.join(";")};[vo_mix]loudnorm=I=-14:TP=-1:LRA=9:linear=true:print_format=summary[out]`,outputLabel:"[out]",mastering:{targetI:-14,targetTP:-1,targetLra:9,passes:2},ducking:null,voiceFirst:{speechBand:[1000,4000],bedSpeechBandCarveDb:-6,bedUnderVoDb:20,sfxOverlapUnderVoPeakDb:6,maxRemediationIterations:3,measurement:"ffmpeg-bandpass-ebur128",voMaster:true}};
  for(const [index,cue] of audible.entries()){
    const duration=cue.endSec-cue.startSec,fadeIn=Math.min(1.5,Math.max(.15,Number(cue.mix?.fadeInSec ?? duration/5))),fadeOut=Math.min(1.5,Math.max(.15,Number(cue.mix?.fadeOutSec ?? duration/5))),outStart=Math.max(0,duration-fadeOut),delay=Math.round(cue.startSec*1000),volume=Math.pow(10,cue.duckDb/20).toFixed(6);
    const gain = Number.isFinite(Number(gains.music?.[index])) ? Number(gains.music[index]) : 1;
    const dropout = Number(cue.preRevealDropoutSec), revealAt = Number(cue.revealAtSec), revealLocal = revealAt - cue.startSec;
    const dropoutFilter = Number.isFinite(dropout) && dropout > 0 && Number.isFinite(revealLocal) && revealLocal > dropout
      ? `,volume=0:enable='between(t\\,${(revealLocal-dropout).toFixed(3)}\\,${revealLocal.toFixed(3)})'`
      : "";
    const sotDucks = addDuckWindows("duckMusicDb").map(filter => `,${filter}`).join("");
    filters.push(`[${cue.inputIndex}:a]atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=${cue.integratedLufs}:TP=-2:LRA=11,volume=${(Number(volume) * gain).toFixed(6)}${dropoutFilter},equalizer=f=1000:t=q:w=1:g=-6,equalizer=f=2000:t=q:w=1:g=-6,equalizer=f=3000:t=q:w=1:g=-6,equalizer=f=4000:t=q:w=1:g=-6,afade=t=in:st=0:d=${fadeIn.toFixed(3)},afade=t=out:st=${outStart.toFixed(3)}:d=${fadeOut.toFixed(3)},adelay=${delay}:all=1${sotDucks}[music_${index}]`);
  }
  for (const [index, cue] of ambienceCues.entries()) {
    const inputIndex = 1 + timeline.files.length + index, baseStart = Number(cue.startSec || 0), baseEnd = Number(cue.endSec ?? baseStart + cue.durationSec), baseDuration = Math.max(.05, baseEnd - baseStart);
    const priorCue = ambienceCues[index - 1], nextCue = ambienceCues[index + 1];
    const priorAdjacent = priorCue && Math.abs(Number(priorCue.endSec) - baseStart) <= .05;
    const nextAdjacent = nextCue && Math.abs(baseEnd - Number(nextCue.startSec)) <= .05;
    const fadeIn = Math.min(.3, Number(priorCue?.crossfadeSec ?? cue.crossfadeSec ?? .3), baseDuration / 2), fadeOut = Math.min(.3, Number(cue.crossfadeSec ?? nextCue?.crossfadeSec ?? .3), baseDuration / 2);
    const delaySec = Math.max(0, baseStart - (priorAdjacent ? fadeIn : 0)), duration = Math.max(.05, baseEnd - delaySec), delay = Math.round(delaySec * 1000), fadeOutStart = Math.max(fadeIn, duration - fadeOut), levelDb = Number(cue.levelDb ?? -30), volume = Math.pow(10, levelDb / 20).toFixed(6);
    const gain = Number.isFinite(Number(gains.ambience?.[index])) ? Number(gains.ambience[index]) : 1;
    const sotDucks = addDuckWindows("ambienceDb").map(filter => `,${filter}`).join("");
    filters.push(`[${inputIndex}:a]atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${(Number(volume) * gain).toFixed(6)},equalizer=f=1000:t=q:w=1:g=-6,equalizer=f=2000:t=q:w=1:g=-6,equalizer=f=3000:t=q:w=1:g=-6,equalizer=f=4000:t=q:w=1:g=-6,afade=t=in:st=0:d=${fadeIn.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)},adelay=${delay}:all=1${sotDucks}[ambience_${index}]`);
  }
  const bedLabels = [...audible.map((_,index)=>`[music_${index}]`), ...ambienceCues.map((_,index)=>`[ambience_${index}]`)].join("");
  const activeSfxIndices = sfx.cues.map((_, index) => index).filter(index => !droppedSfx.has(index));
  const voiceKeys = [...(bedLabels ? ["[vo_key_bed]"] : []), ...activeSfxIndices.map(index => `[vo_key_sfx_${index}]`)];
  if (voiceKeys.length) filters.push(`[vo_mix]asplit=${voiceKeys.length + 1}${[...voiceKeys, "[vo_final]"].join("")}`);
  else filters.push("[vo_mix]anull[vo_final]");
  const sfxVoiceKey = new Map(activeSfxIndices.map(index => [index, `[vo_key_sfx_${index}]`]));
  if (bedLabels) {
    const count = audible.length + ambienceCues.length;
    filters.push(count === 1 ? `${bedLabels}anull[bed_pre]` : `${bedLabels}amix=inputs=${count}:duration=longest:normalize=0[bed_pre]`);
    filters.push(`[bed_pre][vo_key_bed]sidechaincompress=threshold=0.02:ratio=10:attack=180:release=650:makeup=1[bed_ducked]`);
  }
  for(const [index,cue] of sfx.cues.entries()){
    if (droppedSfx.has(index)) continue;
    const inputIndex=1+timeline.files.length+ambienceCues.length+index,delay=Math.round(cue.startSec*1000),duck=Number.isFinite(Number(cue.duckDb))?Math.pow(10,Number(cue.duckDb)/20):1,gain=Number.isFinite(Number(gains.sfx?.[index]))?Number(gains.sfx[index]):1,volume=Math.min(1,Number(cue.volume)*duck*gain);
    filters.push(`[${inputIndex}:a]atrim=0:${cue.durationSeconds.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume.toFixed(6)},alimiter=limit=0.5,adelay=${delay}:all=1[sfx_raw_${index}]`);filters.push(`[sfx_raw_${index}]${sfxVoiceKey.get(index)}sidechaincompress=threshold=0.02:ratio=4:attack=5:release=180:makeup=1[sfx_${index}]`);
  }
  const mixLabels=["[vo_final]",...(bedLabels?["[bed_ducked]"]:[]),...sfx.cues.map((_,index)=>droppedSfx.has(index)?null:`[sfx_${index}]`).filter(Boolean)].join("");
  // A first loudnorm pass feeds measured values to the final pass in production;
  // this deterministic graph keeps the two-pass contract explicit and targets the
  // delivery standard rather than the older -16 LUFS interim mix.
  filters.push(`${mixLabels}amix=inputs=${1+(bedLabels?1:0)+sfx.cues.filter((_, index) => !droppedSfx.has(index)).length}:duration=first:normalize=0[mix_pre]`);
  filters.push("[mix_pre]loudnorm=I=-14:TP=-1:LRA=9:print_format=json[mix_pass1]");
  filters.push("[mix_pass1]loudnorm=I=-14:TP=-1:LRA=9:linear=true:print_format=summary[out]");
  return {passthrough:false,inputs:[...timeline.files,...(ambience.files || []).map(row=>typeof row === "string" ? {path: row} : row),...sfx.files,...voiceClips.map(cue=>({path:cue.path}))].map(row=>row.path),filterComplex:filters.join(";"),outputLabel:"[out]",mastering:{targetI:-14,targetTP:-1,targetLra:9,passes:2},ducking:{method:"ffmpeg-sidechaincompress",key:"[vo_mix]",ratio:10},voiceFirst:{speechBand:[1000,4000],bedSpeechBandCarveDb:-6,bedUnderVoDb:20,sfxOverlapUnderVoPeakDb:6,maxRemediationIterations:3,measurement:"ffmpeg-bandpass-ebur128"}};
}

/** Build the stem graph used by the mixer to measure the rendered VO, each
 * bed, and each SFX element before accepting a final mix. */
export function buildAudioStemPlan(timeline, sfx = { files: [], cues: [] }, ambience = { files: [], cues: [] }, options = {}) {
  const duration = Number(options.durationSec);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("audio stem plan requires a positive durationSec");
  const audible = timeline.cues.filter(cue => cue.mode !== "silence");
  const ambienceCues = ambience.cues || ambience.beds || [];
  const voiceClips = options.voiceClips || [];
  const gains = options.elementGains || {}, droppedSfx = new Set((options.droppedSfx || []).map(Number)), filters = [];
  const voMaster = buildVoMasterFilter({ policy: options.voPolicy || loadVoMasterPolicy(options.root || process.cwd()), voiceId: options.voiceId || null });
  const music = [], ambienceLabels = [], sfxLabels = [];
  filters.push(`[0:a]atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS,${voMaster}[vo_master_stem]`);
  const voiceOffset = 1 + timeline.files.length + (ambience.files || []).length + sfx.files.length;
  for (const [index, cue] of voiceClips.entries()) {
    const cueDuration = Number(cue.durationSeconds ?? Number(cue.endSec) - Number(cue.startSec)), sourceStart = Number(cue.sourceStartSec || 0), start = Number(cue.startSec), volume = Number(cue.volume ?? 1);
    const fadeIn = Math.max(0, Number(cue.fadeInMs ?? 80)) / 1000, fadeOut = Math.max(0, Number(cue.fadeOutMs ?? 120)) / 1000;
    if (!cue.path || !Number.isFinite(cueDuration) || cueDuration <= 0 || !Number.isFinite(sourceStart) || sourceStart < 0 || !Number.isFinite(start) || start < 0 || !Number.isFinite(volume) || volume <= 0 || volume > 1) fail(`SOT ${cue.id || index + 1} has invalid audio source, trim, timing, or volume`);
    const file = path.resolve(String(cue.path));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || (cue.fileSha256 && sha256File(file) !== cue.fileSha256)) fail(`SOT ${cue.id || index + 1} audio file is missing or changed`);
    const fades = `${fadeIn ? `,afade=t=in:st=0:d=${Math.min(fadeIn, cueDuration / 2).toFixed(3)}` : ""}${fadeOut ? `,afade=t=out:st=${Math.max(0, cueDuration - fadeOut).toFixed(3)}:d=${Math.min(fadeOut, cueDuration / 2).toFixed(3)}` : ""}`;
    filters.push(`[${voiceOffset + index}:a]atrim=start=${sourceStart.toFixed(3)}:duration=${cueDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume.toFixed(6)}${fades},adelay=${Math.round(start * 1000)}:all=1[sot_voice_${index}]`);
  }
  const voiceLabels = voiceClips.map((_, index) => `[sot_voice_${index}]`).join("");
  if (voiceLabels) filters.push(`[vo_master_stem]${voiceLabels}amix=inputs=${1 + voiceClips.length}:duration=first:normalize=0[vo_mix_stem]`);
  else filters.push("[vo_master_stem]anull[vo_mix_stem]");
  const stemActiveSfxIndices = sfx.cues.map((_, index) => index).filter(index => !droppedSfx.has(index));
  const stemBedActive = audible.length + ambienceCues.length > 0;
  const stemVoiceKeys = [...(stemBedActive ? ["[stem_vo_key_bed]"] : []), ...stemActiveSfxIndices.map(index => `[stem_vo_key_sfx_${index}]`)];
  if (stemVoiceKeys.length) filters.push(`[vo_mix_stem]asplit=${stemVoiceKeys.length + 1}${[...stemVoiceKeys, "[vo_stem]"].join("")}`);
  else filters.push("[vo_mix_stem]anull[vo_stem]");
  const stemSfxVoiceKey = new Map(stemActiveSfxIndices.map(index => [index, `[stem_vo_key_sfx_${index}]`]));
  for (const [index, cue] of audible.entries()) {
    const cueDuration = cue.endSec - cue.startSec, delay = Math.round(cue.startSec * 1000), volume = Math.pow(10, cue.duckDb / 20) * (Number(gains.music?.[index]) || 1), dropout = Number(cue.preRevealDropoutSec), revealLocal = Number(cue.revealAtSec) - cue.startSec;
    const dropoutFilter = Number.isFinite(dropout) && dropout > 0 && Number.isFinite(revealLocal) && revealLocal > dropout
      ? `,volume=0:enable='between(t\\,${(revealLocal-dropout).toFixed(3)}\\,${revealLocal.toFixed(3)})'`
      : "";
    const sotDucks = voiceClips.map(voice => `volume=${Math.pow(10, Number(voice.duckMusicDb ?? -18) / 20).toFixed(6)}:enable='between(t\\,${Number(voice.startSec).toFixed(3)}\\,${Number(voice.endSec).toFixed(3)})'`).map(filter => `,${filter}`).join("");
    filters.push(`[${cue.inputIndex}:a]atrim=0:${cueDuration.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=${cue.integratedLufs}:TP=-2:LRA=11,volume=${volume.toFixed(6)}${dropoutFilter},equalizer=f=1000:t=q:w=1:g=-6,equalizer=f=2000:t=q:w=1:g=-6,equalizer=f=3000:t=q:w=1:g=-6,equalizer=f=4000:t=q:w=1:g=-6,adelay=${delay}:all=1${sotDucks}[stem_music_${index}]`);
    music.push({ id: `music-${index}`, label: `[stem_music_${index}]` });
  }
  for (const [index, cue] of ambienceCues.entries()) {
    const inputIndex = 1 + timeline.files.length + index, baseStart = Number(cue.startSec || 0), baseEnd = Number(cue.endSec ?? baseStart + cue.durationSec), baseDuration = Math.max(.05, baseEnd - baseStart);
    const priorCue = ambienceCues[index - 1], nextCue = ambienceCues[index + 1];
    const priorAdjacent = priorCue && Math.abs(Number(priorCue.endSec) - baseStart) <= .05;
    const fadeIn = Math.min(.3, Number(priorCue?.crossfadeSec ?? cue.crossfadeSec ?? .3), baseDuration / 2), fadeOut = Math.min(.3, Number(cue.crossfadeSec ?? nextCue?.crossfadeSec ?? .3), baseDuration / 2);
    const delaySec = Math.max(0, baseStart - (priorAdjacent ? fadeIn : 0)), cueDuration = Math.max(.05, baseEnd - delaySec), delay = Math.round(delaySec * 1000), fadeOutStart = Math.max(fadeIn, cueDuration - fadeOut), volume = Math.pow(10, Number(cue.levelDb ?? -30) / 20) * (Number(gains.ambience?.[index]) || 1);
    const sotDucks = voiceClips.map(voice => `volume=${Math.pow(10, Number(voice.ambienceDb ?? -30) / 20).toFixed(6)}:enable='between(t\\,${Number(voice.startSec).toFixed(3)}\\,${Number(voice.endSec).toFixed(3)})'`).map(filter => `,${filter}`).join("");
    filters.push(`[${inputIndex}:a]atrim=0:${cueDuration.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume.toFixed(6)},equalizer=f=1000:t=q:w=1:g=-6,equalizer=f=2000:t=q:w=1:g=-6,equalizer=f=3000:t=q:w=1:g=-6,equalizer=f=4000:t=q:w=1:g=-6,afade=t=in:st=0:d=${fadeIn.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)},adelay=${delay}:all=1${sotDucks}[stem_ambience_${index}]`);
    ambienceLabels.push({ id: `ambience-${index}`, label: `[stem_ambience_${index}]` });
  }
  const bedLabels = [...music, ...ambienceLabels].map(row => row.label).join("");
  if (bedLabels) {
    const count = music.length + ambienceLabels.length;
    filters.push(count === 1 ? `${bedLabels}anull[stem_bed_pre]` : `${bedLabels}amix=inputs=${count}:duration=longest:normalize=0[stem_bed_pre]`);
    filters.push(`[stem_bed_pre][stem_vo_key_bed]sidechaincompress=threshold=0.02:ratio=10:attack=180:release=650:makeup=1[stem_bed]`);
  }
  for (const [index, cue] of sfx.cues.entries()) {
    if (droppedSfx.has(index)) continue;
    const inputIndex = 1 + timeline.files.length + ambienceCues.length + index, delay = Math.round(cue.startSec * 1000), duck = Number.isFinite(Number(cue.duckDb)) ? Math.pow(10, Number(cue.duckDb) / 20) : 1, gain = Number(gains.sfx?.[index]) || 1, volume = Math.min(1, Number(cue.volume) * duck * gain);
    filters.push(`[${inputIndex}:a]atrim=0:${cue.durationSeconds.toFixed(3)},asetpts=PTS-STARTPTS,volume=${volume.toFixed(6)},alimiter=limit=0.5,adelay=${delay}:all=1[stem_sfx_raw_${index}]`);
    filters.push(`[stem_sfx_raw_${index}]${stemSfxVoiceKey.get(index)}sidechaincompress=threshold=0.02:ratio=4:attack=5:release=180:makeup=1[stem_sfx_${index}]`);
    sfxLabels.push({ id: `sfx-${index}`, label: `[stem_sfx_${index}]` });
  }
  const labels = { vo: "[vo_stem]", bed: bedLabels ? "[stem_bed]" : null, music, ambience: ambienceLabels, sfx: sfxLabels };
  // A target stem must be renderable on its own for measured VO-first QA.  Keep
  // the combined bed as a final-mix convenience, but include every leaf label
  // in the target sink set so music and ambience can be measured separately.
  const allLabels = [labels.vo, labels.bed, ...labels.music.map(row => row.label), ...labels.ambience.map(row => row.label), ...labels.sfx.map(row => row.label)].filter(Boolean);
  if (options.targetLabel) for (const label of allLabels.filter(label => label !== options.targetLabel)) filters.push(`${label}anullsink`);
  return { inputs: [...timeline.files, ...(ambience.files || []).map(row => typeof row === "string" ? { path: row } : row), ...sfx.files, ...voiceClips.map(cue => ({ path: cue.path }))].map(row => row.path), filterComplex: filters.join(";"), labels };
}
