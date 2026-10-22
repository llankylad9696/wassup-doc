#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {flagValue, readJson, writeJson, safeName, timestamp, sha256File} from "./lib/files.mjs";
import {loadPersistedAdaptiveContract} from "./lib/adaptive_contract.mjs";
import {assertSpokenTextAllowed} from "./lib/spoken_text.mjs";
import {requireAi33NarrationProfile, loadLockedAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {requireProviderUseQualification, invalidateProviderUseQualification} from "./lib/provider_use_qualification.mjs";
import {authoringEpisodeFrom} from "./lib/stage_journal.mjs";

const ROOT=process.cwd();

// Common narration abbreviations whose period must not be treated as a sentence boundary --
// otherwise "Dr. Smith explained..." splits into a bare "Dr." fragment plus a detached remainder,
// producing unnatural mid-sentence TTS breaks. Protect the period with a sentinel, split, restore.
const ABBREV_RE=/\b(Dr|Mr|Mrs|Ms|Jr|Sr|vs|etc|approx|no|St|Ave|Blvd|Prof|Rev|Gen|Sgt|Capt|Lt|Col|Gov)\./gi;
const ABBREV_SENTINEL="\u0000";
function chunks(text,max,maxSentenceWords=Infinity) {
  const paragraphs=text.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean), result=[];let current="";
  for(const paragraph of paragraphs) {
    const protectedParagraph=paragraph.replace(ABBREV_RE,(m,word)=>`${word}${ABBREV_SENTINEL}`);
    const sentences=(protectedParagraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g)||[protectedParagraph]).map(s=>s.replaceAll(ABBREV_SENTINEL,"."));
    for(const sentence of sentences) {
      if(sentence.length>max) throw new Error(`Sentence exceeds chunkMaxChars=${max}; edit the script at a natural boundary.`);
      const sentenceWords=sentence.trim().split(/\s+/).filter(Boolean).length;
      if(sentenceWords>maxSentenceWords) throw new Error(`Sentence exceeds adaptive maxSentenceWords=${maxSentenceWords}; edit the script at a natural boundary.`);
      if((current+" "+sentence).trim().length>max){result.push(current.trim());current=sentence;}else current=(current+" "+sentence).trim();
    }
    if(current){result.push(current.trim());current="";}
  }
  return result;
}

const normalizeWhitespace=value=>String(value??"").replace(/\s+/gu," ").trim();

function validateBeatNarration(scriptText,beats) {
  if(!Array.isArray(beats)||beats.length===0) throw new Error("Beat narration mismatch at beat <missing>: beats.json contains no beats");
  const script=normalizeWhitespace(scriptText);let cursor=0;
  for(let index=0;index<beats.length;index++) {
    const beat=beats[index],id=typeof beat?.id==="string"?beat.id.trim():"";
    if(!id) throw new Error(`beats.json beat at index ${index} is missing a non-empty id`);
    if(typeof beat.narration!=="string"||!normalizeWhitespace(beat.narration)) throw new Error(`Beat narration mismatch at beat ${id}: narration is empty or invalid`);
    const narration=normalizeWhitespace(beat.narration),expected=script.slice(cursor,cursor+narration.length);
    if(expected!==narration) throw new Error(`Beat narration mismatch at beat ${id}: beat text differs from the narration script`);
    cursor+=narration.length;
    if(index<beats.length-1) {
      if(script[cursor]!==" ") throw new Error(`Beat narration mismatch at beat ${id}: beat boundary does not align with the narration script`);
      cursor++;
    }
  }
  if(cursor<script.length) throw new Error(`Beat narration mismatch at beat ${String(beats.at(-1)?.id||"<missing>")}: beats do not cover the full narration script`);
}

export function planNarrationChunks(text,max,maxSentenceWords=Infinity,beats=null) {
  if(beats==null) return chunks(text,max,maxSentenceWords).map(text=>({text,beatId:null,chapterId:null}));
  if(!Array.isArray(beats)) throw new Error("beats.json requires a beats array");
  validateBeatNarration(text,beats);
  // Authored beats.json (script_authoring.mjs bindDirectorStructure) marks chapters with sectionStart/sectionTitle; an explicit
  // chapterId wins when present. Each sectionStart opens the next chapter.
  const planned=[];let section=0;
  for(const beat of beats) {
    const beatId=beat.id.trim();
    if(beat.sectionStart===true)section++;
    const chapterValue=beat.chapterId??(section>0?`section-${section}`:null);
    if(chapterValue!=null&&(typeof chapterValue!=="string"||!chapterValue.trim())) throw new Error(`beats.json beat ${beatId} has an invalid chapterId`);
    const chapterId=typeof chapterValue==="string"?chapterValue.trim():null;
    for(const text of chunks(beat.narration,max,maxSentenceWords)) planned.push({text,beatId,chapterId});
  }
  return planned;
}

export function buildPausePlan(chunkRows,{beatsEnabled=false,pauses=null,legacyPauseMs=180,pauseScale=1}={}) {
  if(!Number.isFinite(pauseScale)||pauseScale<0) throw new Error("narration pauseScale must be a non-negative number");
  const readPause=(value,name)=>{
    const number=Number(value);
    if(!Number.isFinite(number)||number<0) throw new Error(`narration pauses.${name} must be a non-negative number`);
    return number;
  };
  let sentenceMs,beatMs,chapterMs;
  if(beatsEnabled) {
    if(!pauses||typeof pauses!=="object") throw new Error("narration_profile.json requires pauses for beat-aware narration");
    sentenceMs=readPause(pauses.sentenceMs,"sentenceMs");beatMs=readPause(pauses.beatMs,"beatMs");chapterMs=readPause(pauses.chapterMs,"chapterMs");
  } else sentenceMs=readPause(legacyPauseMs,"interChunkPauseMs");
  const result=[];
  for(let index=0;index<chunkRows.length-1;index++) {
    const current=chunkRows[index],next=chunkRows[index+1];let kind="sentence",baseMs=sentenceMs;
    if(beatsEnabled&&next.chapterId&&next.chapterId!==current.chapterId) {kind="chapter";baseMs=chapterMs;}
    else if(beatsEnabled&&next.beatId!==current.beatId) {kind="beat";baseMs=beatMs;}
    result.push({afterChunk:index+1,ms:Math.round(baseMs*pauseScale),kind});
  }
  return result;
}

export function buildConcatArgs(parts,out,pausePlan) {
  const ffargs=["-y"],sequence=[];let inputIndex=0;
  for(let index=0;index<parts.length;index++) {
    ffargs.push("-i",parts[index].file);sequence.push(`[${inputIndex}:a]`);inputIndex++;
    const pause=pausePlan.find(row=>row.afterChunk===index+1);
    if(index<parts.length-1&&pause?.ms>0){ffargs.push("-f","lavfi","-t",String(pause.ms/1000),"-i","anullsrc=r=44100:cl=mono");sequence.push(`[${inputIndex}:a]`);inputIndex++;}
  }
  return [...ffargs,"-filter_complex",`${sequence.join("")}concat=n=${sequence.length}:v=0:a=1[out]`,"-map","[out]","-c:a","libmp3lame","-q:a","2",out];
}

// AI33 v3 /voices requires `provider` and pages a library of ~20k ElevenLabs voices; the unparameterised list was refused
// (400 unsupported_voice_provider, 2026-10-22) and its first page never held a library voice. Look the locked voice up by its
// own provider prefix and search, and accept only an exact voice_id match.
export const AI33_VOICE_PROVIDERS=["elevenlabs","minimax","clone","edge","kokoro","vbee","fishaudio"];
export function ai33VoiceLookupPath(voiceId) {
  const id=String(voiceId||""),provider=id.slice(0,id.indexOf("_"));
  if(!AI33_VOICE_PROVIDERS.includes(provider)||id.length<=provider.length+1) throw Object.assign(new Error(`AI33 voice id ${JSON.stringify(id)} has no supported provider prefix (${AI33_VOICE_PROVIDERS.join(", ")})`),{code:"VOICE_ID_INVALID"});
  return `/v3/voices?${new URLSearchParams({provider,search:id.slice(provider.length+1),page_size:"100"})}`;
}
export function ai33VoiceListed(response,voiceId) {
  const list=Array.isArray(response?.data)?response.data:Array.isArray(response?.voices)?response.voices:Array.isArray(response)?response:[];
  return list.some(voice=>String(voice?.voice_id??voice?.voiceId??"")===String(voiceId));
}

// speedPolicy "fixed" (a user voice decision recorded in the channel narration profile) reads at profile.speed exactly: the
// voice is never retimed and script length is sized to the voice's measured rate instead (user 2026-10-22). Otherwise the
// adaptive contract's section wpm scales profile.speed against the legacy 145 wpm reference.
export function narrationSpeed(profile,adaptiveTargetWpm) {
  if(profile?.speedPolicy==="fixed") {
    const speed=Number(profile.speed);
    if(!Number.isFinite(speed)||speed<0.5||speed>1.5) throw new Error("narration_profile.json speedPolicy fixed needs speed between 0.5 and 1.5 (AI33 v3 range)");
    return speed;
  }
  if(profile?.speedPolicy!=null&&profile.speedPolicy!=="adaptive") throw new Error(`narration_profile.json speedPolicy must be "fixed" or "adaptive" (got ${JSON.stringify(profile.speedPolicy)})`);
  return adaptiveTargetWpm===null?Number(profile.speed):Math.max(0.7,Math.min(1.2,Number(profile.speed||1)*adaptiveTargetWpm/145));
}

// Beat-aware pauses are an engine production standard (W698a): build/config/narration_pauses.json declares them and a channel's
// narration_profile.json `pauses` overrides them. Channels locked before W698a have no pauses in their (user-locked, gate-pinned)
// profile, so A05 failed for every such channel (titanic-works 2026-10-22). The manifest records which source was used.
export function resolveNarrationPauses(root,profile) {
  if(profile?.pauses!=null) return {pauses:profile.pauses,source:"build/config/narration_profile.json"};
  const file=path.join(root,"build","config","narration_pauses.json");
  let doc;
  try { doc=JSON.parse(fs.readFileSync(file,"utf8")); }
  catch (error) { throw new Error(`beat-aware narration needs pauses: narration_profile.json has none and build/config/narration_pauses.json is unreadable (${error.message})`); }
  if(doc?.schemaVersion!==1||!doc.pauses||typeof doc.pauses!=="object") throw new Error("build/config/narration_pauses.json must be {schemaVersion:1,pauses:{sentenceMs,beatMs,chapterMs}}");
  return {pauses:doc.pauses,source:"build/config/narration_pauses.json"};
}

// Part reuse (2026-10-22): a part is reused only when the previous run's manifest proves the same voice, speed and locked
// narration profile, and the part's AI33 task record holds exactly the text this run would send. A beats.json change that
// does not touch narration (typed anchors) or a crash mid-run then re-synthesizes nothing that is already correct.
export function reusableNarrationPart({out,index,text,speed,voiceId,narrationProfileSha256,priorManifest}){
  if(!priorManifest||priorManifest.dialogue===true||priorManifest.voiceId!==voiceId||priorManifest.speed!==speed||priorManifest.narrationProfileSha256!==narrationProfileSha256)return null;
  const file=path.join(path.dirname(out),`${path.basename(out,".mp3")}.part${String(index).padStart(3,"0")}.mp3`),taskRecord=`${file}.task.json`;
  let record;try{record=readJson(taskRecord);}catch{return null;}
  if(!fs.existsSync(file)||!fs.statSync(file).size||record?.task?.status!=="done"||record.task.text!==text||record.task.metadata?.voice_setting?.voice_id!==voiceId)return null;
  if(!(priorManifest.parts||[]).some(part=>part.taskId===record.taskId))return null;
  return {file,taskId:record.taskId,taskRecord};
}
export async function synthesizePlannedNarration({text,maxChars,maxSentenceWords=Infinity,beats=null,pauses=null,legacyPauseMs=180,pauseScale=1,synth,concat}) {
  if(typeof synth!=="function"||typeof concat!=="function") throw new TypeError("narration requires injected synth and concat functions");
  const chunkRows=planNarrationChunks(text,maxChars,maxSentenceWords,beats);
  const pausePlan=buildPausePlan(chunkRows,{beatsEnabled:beats!=null,pauses,legacyPauseMs,pauseScale});
  const parts=[];
  for(const [index,row] of chunkRows.entries()) parts.push(await synth({...row,index}));
  const concatResult=await concat({parts,pausePlan,chunkRows});
  return {parts,pausePlan,chunkRows,concatResult};
}

async function main() {
const requireBin=createRequire(import.meta.url);
const ffmpegBin=(()=>{try{const value=requireBin("ffmpeg-static");const file=typeof value==="string"?value:value?.path;return file&&fs.existsSync(file)?file:"ffmpeg";}catch{return "ffmpeg";}})();
const ffprobeBin=(()=>{try{const value=requireBin("ffprobe-static");const file=typeof value==="string"?value:value?.path;return file&&fs.existsSync(file)?file:"ffprobe";}catch{return "ffprobe";}})();
const args=process.argv.slice(2);const value=name=>flagValue(args,name);
const client=createAi33Client(ROOT);
if(args.includes("--list-voices")) {
  const query=new URLSearchParams();for(const key of ["provider","language","gender"]) if(value(`--${key}`)) query.set(key,value(`--${key}`));
  const voices=await client.get(`/v3/voices${query.size?`?${query}`:""}`);
  const list=voices.data||voices.voices||voices;
  console.log(JSON.stringify(list,null,2));process.exit(0);
}
const profile=loadLockedAi33NarrationProfile(ROOT);
await requireProviderUseQualification({root:ROOT,providerId:"ai33",subject:{voiceId:profile.voiceId},probe:async()=>{
  if(!ai33VoiceListed(await client.get(ai33VoiceLookupPath(profile.voiceId)),profile.voiceId)) throw Object.assign(new Error("the locked narration voice is not available from AI33"),{code:"VOICE_UNAVAILABLE"});
  return {voiceListed:true};
}});
const episode=authoringEpisodeFrom(ROOT,value("--episode"));
const adaptiveContract=loadPersistedAdaptiveContract(ROOT);
const spokenLocale=profile.locale||profile.language||"en-US";
const spokenAbbreviations=profile.spokenTextAbbreviations||profile.spokenText?.abbreviations;
const scriptArg=value("--script"), dialogueArg=value("--dialogue"), beatsProvided=args.includes("--beats"), beatsArg=value("--beats");
if(!scriptArg&&!dialogueArg) throw new Error("Usage: npm.cmd run tts -- --script scripts/EP001/narration.txt --out assets/audio/narration/EP001.mp3 OR --dialogue dialogue.json");
if(beatsProvided&&!beatsArg) throw new Error("--beats requires a path");
if(beatsProvided&&dialogueArg) throw new Error("--beats can only be used with --script narration");
const out=path.resolve(ROOT,value("--out")||path.join("assets","audio","narration",`${safeName(value("--episode")||"narration")}.mp3`));
fs.mkdirSync(path.dirname(out),{recursive:true});

async function synth(fields,index) {
  try {
  const created=await client.postForm(fields.speakers?"/v3/text-to-speech/dialogue":"/v3/text-to-speech",fields);
  const completed=await client.poll(created);
  const urls=client.outputUrls(completed.task);
  if(!urls.length) throw new Error(`AI33 task ${completed.taskId} completed without a downloadable audio URL`);
  const file=path.join(path.dirname(out),`${path.basename(out,".mp3")}.part${String(index).padStart(3,"0")}.mp3`);
  await client.download(urls[0],file);
  writeJson(`${file}.task.json`,{taskId:completed.taskId,task:completed.task});
  return {file,taskId:completed.taskId,taskRecord:`${file}.task.json`};
  } catch (error) {
    invalidateProviderUseQualification({root:ROOT,providerId:"ai33",reason:"synthesis-failed"});
    throw error;
  }
}

let parts=[];
let pausePlan=[];
// Part reuse (2026-10-22): a part is reused only when the previous run's manifest proves the same voice, speed and locked
// narration profile, and the part's AI33 task record holds exactly the text this run would send. A beats.json change that
// does not touch narration (typed anchors) or a crash mid-run then re-synthesizes nothing that is already correct.
const priorManifest=(()=>{try{return readJson(`${out}.manifest.json`);}catch{return null;}})();
const reusedParts=[];
const narrationProfileSha256=sha256File(path.join(ROOT,"build","config","narration_profile.json"));
function reusablePart({text,index,speed}){
  const part=reusableNarrationPart({out,index,text,speed,voiceId:profile.voiceId,narrationProfileSha256,priorManifest});
  if(part)reusedParts.push(index);
  return part;
}
let transcriptText="";
const sectionVoice=adaptiveContract?.values?.sections?.body?.voice||null;
const voiceWpm=sectionVoice?.wordsPerMinute;
const adaptiveTargetWpm=Array.isArray(voiceWpm)?(Number(voiceWpm[0])+Number(voiceWpm[1]))/2:null;
const adaptiveSpeed=narrationSpeed(profile,adaptiveTargetWpm);
const pauseScale=Number(sectionVoice?.pauseScale||1);
let narrationPauses={pauses:null,source:null};
const interChunkPauseMs=Math.round(Number(profile.interChunkPauseMs??180)*pauseScale);
const maxSentenceWords=Number(sectionVoice?.maxSentenceWords||Infinity);
if(dialogueArg) {
  const dialogue=readJson(path.resolve(ROOT,dialogueArg));
  if(typeof dialogue.text!=="string"||!dialogue.text.trim()||!Array.isArray(dialogue.speakers)||dialogue.speakers.length<2) throw new Error("Dialogue file requires spoken text and speakers[2+]");
  if(dialogue.delayMs==null&&!profile.dialogue?.defaultDelayMs) throw new Error("narration_profile.json is locked but has no dialogue.defaultDelayMs, and the dialogue file sets no delayMs -- add one or the other before synthesizing dialogue.");
  transcriptText=dialogue.text;
  assertSpokenTextAllowed(dialogue.text,{label:dialogueArg,locale:spokenLocale,abbreviations:spokenAbbreviations});
  parts.push(await synth({text:dialogue.text,speakers:dialogue.speakers,delay:dialogue.delayMs??profile.dialogue.defaultDelayMs,with_transcript:"true",pronunciation_dictionary_id:profile.pronunciationDictionaryId},0));
} else {
  const scriptFile=path.resolve(ROOT,scriptArg);if(!fs.existsSync(scriptFile)) throw new Error(`Script missing: ${scriptFile}`);
  transcriptText=fs.readFileSync(scriptFile,"utf8").trim();if(!transcriptText) throw new Error("Narration script is empty");
  assertSpokenTextAllowed(transcriptText,{label:scriptArg,locale:spokenLocale,abbreviations:spokenAbbreviations});
  const beatsDoc=beatsProvided?readJson(path.resolve(ROOT,beatsArg)):null;
  if(beatsProvided&&(!beatsDoc||!Array.isArray(beatsDoc.beats))) throw new Error("--beats file requires a beats array");
  const rendered=await synthesizePlannedNarration({
    text:transcriptText,maxChars:profile.chunkMaxChars,maxSentenceWords,beats:beatsProvided?beatsDoc.beats:null,
    pauses:beatsProvided?(narrationPauses=resolveNarrationPauses(ROOT,profile)).pauses:profile.pauses,legacyPauseMs:profile.interChunkPauseMs??180,pauseScale,
    synth:({text,index})=>reusablePart({text,index,speed:adaptiveSpeed})||synth({voice_id:profile.voiceId,text,speed:String(adaptiveSpeed),with_transcript:String(profile.withTranscript),file_name:`${safeName(profile.voiceName||"narration")}_${index}.mp3`,pronunciation_dictionary_id:profile.pronunciationDictionaryId},index),
    concat:async({parts:audioParts,pausePlan:plannedPauses})=>{
      if(audioParts.length===1) fs.copyFileSync(audioParts[0].file,out);
      else {
        const merge=spawnSync(ffmpegBin,buildConcatArgs(audioParts,out,plannedPauses),{encoding:"utf8",shell:false,windowsHide:true});
        if(merge.status!==0) throw new Error(`ffmpeg narration concat failed: ${merge.stderr.slice(-1000)}`);
      }
    },
  });
  parts=rendered.parts;pausePlan=rendered.pausePlan;
}
if(reusedParts.length)console.log(`NARRATION_PARTS_REUSED ${reusedParts.length}/${parts.length}`);
const probe=spawnSync(ffprobeBin,["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",out],{encoding:"utf8",shell:false,windowsHide:true});if(probe.status!==0||!(Number(probe.stdout.trim())>0)) throw new Error("Narration output failed audio validation");
writeJson(`${out}.manifest.json`,{schemaVersion:3,episode,provider:"ai33-elevenlabs-v3",voiceId:profile.voiceId,voiceName:profile.voiceName,language:profile.language,speed:adaptiveSpeed,speedPolicy:profile.speedPolicy||"adaptive",transcript:transcriptText,scriptSha256:dialogueArg?null:sha256File(path.resolve(ROOT,scriptArg)),narrationProfileSha256:sha256File(path.join(ROOT,"build","config","narration_profile.json")),pronunciationLexicon:Array.isArray(profile.pronunciationLexicon)?profile.pronunciationLexicon:[],adaptiveVoice:{targetWpm:adaptiveTargetWpm,rangeWpm:voiceWpm||null,pauseScale,interChunkPauseMs,maxSentenceWords:Number.isFinite(maxSentenceWords)?maxSentenceWords:null,presenceEqDb:sectionVoice?.presenceEqDb??null,deEssStrength:sectionVoice?.deEssStrength??null,contractSha256:adaptiveContract?.contractSha256||null},pausePlan,pauseSource:narrationPauses.source,dialogue:Boolean(dialogueArg),producerAgent:String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase(),producerRunId:String(process.env.STAGE_RUN_ID||""),source:dialogueArg?path.relative(ROOT,path.resolve(ROOT,dialogueArg)):path.relative(ROOT,path.resolve(ROOT,scriptArg)),parts:parts.map(part=>({taskId:part.taskId,taskRecord:path.relative(ROOT,part.taskRecord)})),file:path.relative(ROOT,out),duration:Number(probe.stdout.trim()),createdAt:timestamp(),status:"requires-independent-listen-through"});
console.log(`Narration created: ${path.relative(ROOT,out)} (${Number(probe.stdout.trim()).toFixed(1)}s). Listen-through remains mandatory.`);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main().catch(error=>{console.error(error);process.exitCode=1;});
