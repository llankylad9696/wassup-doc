import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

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
  const files=[],cues=[];let priorEnd=0;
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
    cues.push({...cue,startSec:start,endSec:end,integratedLufs,duckDb,inputIndex:files.length});
  }
  if(Number.isFinite(expectedDuration)&&Math.abs(priorEnd-Number(expectedDuration))>durationToleranceSec)fail(`timeline ends at ${priorEnd}s, expected ${expectedDuration}s`);
  return {manifest,manifestFile:absolute,manifestSha256:sha256File(absolute),durationSec:priorEnd,cues,files};
}

export function buildMusicMixPlan(timeline){
  return buildAudioMixPlan(timeline,{files:[],cues:[]});
}

export function validateSfxOverlays({root,episode,manifestFile}){
  const absolute=path.resolve(root,manifestFile),manifest=JSON.parse(fs.readFileSync(absolute,"utf8"));
  if(manifest.schemaVersion!==2||manifest.episode!==episode||!Array.isArray(manifest.cues))fail("generated SFX manifest is legacy, malformed, or episode-mismatched");
  const plan=inside(root,manifest.plan,"SFX plan");if(!fs.existsSync(plan)||manifest.planSha256!==sha256File(plan))fail("SFX plan is missing or changed after generation");
  const attestationFile=inside(root,manifest.reviewAttestation,"SFX review attestation");if(!fs.existsSync(attestationFile))fail("SFX review attestation is missing");
  const attestation=JSON.parse(fs.readFileSync(attestationFile,"utf8"));if(attestation.manifestSha256!==sha256File(absolute)||attestation.producerRunId!==manifest.producerRunId||attestation.reviewerRunId!==manifest.reviewerRunId)fail("SFX review attestation is stale or not independent");
  const reviewed=new Set(attestation.reviewedCueNames||[]),files=[],cues=[];
  for(const cue of manifest.cues){
    if(cue.status!=="approved"||!reviewed.has(cue.name))fail(`${cue.name||"unnamed SFX"} is not independently approved`);
    const file=inside(root,cue.file,`${cue.name}.file`);if(!fs.existsSync(file)||!SHA256_RE.test(String(cue.fileSha256||""))||sha256File(file)!==cue.fileSha256)fail(`${cue.name} bytes changed after review`);
    const startSec=Number(cue.startSec),durationSeconds=Number(cue.durationSeconds),volume=Number(cue.volume);if(!Number.isFinite(startSec)||startSec<0||!Number.isFinite(durationSeconds)||durationSeconds<=0||!Number.isFinite(volume)||volume<=0||volume>1)fail(`${cue.name} has invalid timing or volume`);
    files.push({cueId:cue.name,path:file,relative:path.relative(root,file).replaceAll("\\","/"),sha256:cue.fileSha256});cues.push({...cue,startSec,durationSeconds,volume});
  }
  return {manifest,manifestFile:absolute,manifestSha256:sha256File(absolute),files,cues};
}

export function buildAudioMixPlan(timeline,sfx={files:[],cues:[]}){
  const audible=timeline.cues.filter(cue=>cue.mode!=="silence");
  if(!audible.length&&!sfx.cues.length)return {passthrough:true,inputs:[],filterComplex:"",outputLabel:""};
  const filters=[];
  for(const [index,cue] of audible.entries()){
    const duration=cue.endSec-cue.startSec,fade=Math.min(1.5,Math.max(.15,duration/5)),outStart=Math.max(0,duration-fade),delay=Math.round(cue.startSec*1000),volume=Math.pow(10,cue.duckDb/20).toFixed(6);
    filters.push(`[${cue.inputIndex}:a]atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=${cue.integratedLufs}:TP=-2:LRA=11,volume=${volume},afade=t=in:st=0:d=${fade.toFixed(3)},afade=t=out:st=${outStart.toFixed(3)}:d=${fade.toFixed(3)},adelay=${delay}:all=1[music_${index}]`);
  }
  if(audible.length){const labels=audible.map((_,index)=>`[music_${index}]`).join("");filters.push(audible.length===1?`${labels}anull[music_bed]`:`${labels}amix=inputs=${audible.length}:duration=longest:normalize=0[music_bed]`);filters.push("[music_bed][0:a]sidechaincompress=threshold=0.02:ratio=10:attack=180:release=650:makeup=1[music_ducked]");}
  for(const [index,cue] of sfx.cues.entries()){const inputIndex=1+timeline.files.length+index,delay=Math.round(cue.startSec*1000);filters.push(`[${inputIndex}:a]atrim=0:${cue.durationSeconds.toFixed(3)},asetpts=PTS-STARTPTS,volume=${cue.volume.toFixed(6)},adelay=${delay}:all=1[sfx_${index}]`);}
  const mixLabels=["[0:a]",...(audible.length?["[music_ducked]"]:[]),...sfx.cues.map((_,index)=>`[sfx_${index}]`)].join("");filters.push(`${mixLabels}amix=inputs=${1+(audible.length?1:0)+sfx.cues.length}:duration=first:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[out]`);
  return {passthrough:false,inputs:[...timeline.files,...sfx.files].map(row=>row.path),filterComplex:filters.join(";"),outputLabel:"[out]"};
}
