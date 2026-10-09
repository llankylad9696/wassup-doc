#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {flagValue, readJson, writeJson, safeName, timestamp, sha256File} from "./lib/files.mjs";
import {loadPersistedAdaptiveContract} from "./lib/adaptive_contract.mjs";
import {assertSpokenTextAllowed} from "./lib/spoken_text.mjs";
import {requireAi33NarrationProfile, loadLockedAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {requireProviderUseQualification, invalidateProviderUseQualification} from "./lib/provider_use_qualification.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";

const ROOT=process.cwd();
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
await requireProviderUseQualification({root:ROOT,providerId:"ai33",subject:{voiceId:profile.voiceId},probe:async()=>{const voices=await client.get("/v3/voices");const list=voices?.data||voices?.voices||voices;if(!JSON.stringify(list??null).includes(JSON.stringify(String(profile.voiceId))))throw Object.assign(new Error("the locked narration voice is not available from AI33"),{code:"VOICE_UNAVAILABLE"});return {voiceListed:true};}});
const episode=episodeFrom(ROOT);
const adaptiveContract=loadPersistedAdaptiveContract(ROOT);
const spokenLocale=profile.locale||profile.language||"en-US";
const spokenAbbreviations=profile.spokenTextAbbreviations||profile.spokenText?.abbreviations;
const scriptArg=value("--script"), dialogueArg=value("--dialogue");
if(!scriptArg&&!dialogueArg) throw new Error("Usage: npm.cmd run tts -- --script scripts/EP001/narration.txt --out assets/audio/narration/EP001.mp3 OR --dialogue dialogue.json");
const out=path.resolve(ROOT,value("--out")||path.join("assets","audio","narration",`${safeName(value("--episode")||"narration")}.mp3`));
fs.mkdirSync(path.dirname(out),{recursive:true});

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

const parts=[];
let transcriptText="";
const sectionVoice=adaptiveContract?.values?.sections?.body?.voice||null;
const voiceWpm=sectionVoice?.wordsPerMinute;
const adaptiveTargetWpm=Array.isArray(voiceWpm)?(Number(voiceWpm[0])+Number(voiceWpm[1]))/2:null;
const adaptiveSpeed=adaptiveTargetWpm===null?Number(profile.speed):Math.max(0.7,Math.min(1.2,Number(profile.speed||1)*adaptiveTargetWpm/145));
const pauseScale=Number(sectionVoice?.pauseScale||1);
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
  for(const [index,part] of chunks(transcriptText,profile.chunkMaxChars,maxSentenceWords).entries()) parts.push(await synth({voice_id:profile.voiceId,text:part,speed:String(adaptiveSpeed),with_transcript:String(profile.withTranscript),file_name:`${safeName(profile.voiceName||"narration")}_${index}.mp3`,pronunciation_dictionary_id:profile.pronunciationDictionaryId},index));
}
if(parts.length===1) fs.copyFileSync(parts[0].file,out);
else {
  const ffargs=["-y"], filters=[], sequence=[];let inputIndex=0;
  for(let index=0;index<parts.length;index++){
    ffargs.push("-i",parts[index].file);sequence.push(`[${inputIndex}:a]`);inputIndex++;
    if(index<parts.length-1&&interChunkPauseMs>0){ffargs.push("-f","lavfi","-t",String(interChunkPauseMs/1000),"-i","anullsrc=r=44100:cl=mono");sequence.push(`[${inputIndex}:a]`);inputIndex++;}
  }
  filters.push(`${sequence.join("")}concat=n=${sequence.length}:v=0:a=1[out]`);
  const merge=spawnSync(ffmpegBin,[...ffargs,"-filter_complex",filters.join(";"),"-map","[out]","-c:a","libmp3lame","-q:a","2",out],{encoding:"utf8",shell:false,windowsHide:true});if(merge.status!==0) throw new Error(`ffmpeg narration concat failed: ${merge.stderr.slice(-1000)}`);
}
const probe=spawnSync(ffprobeBin,["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",out],{encoding:"utf8",shell:false,windowsHide:true});if(probe.status!==0||!(Number(probe.stdout.trim())>0)) throw new Error("Narration output failed audio validation");
writeJson(`${out}.manifest.json`,{schemaVersion:3,episode,provider:"ai33-elevenlabs-v3",voiceId:profile.voiceId,voiceName:profile.voiceName,language:profile.language,speed:adaptiveSpeed,transcript:transcriptText,scriptSha256:dialogueArg?null:sha256File(path.resolve(ROOT,scriptArg)),narrationProfileSha256:sha256File(path.join(ROOT,"build","config","narration_profile.json")),pronunciationLexicon:Array.isArray(profile.pronunciationLexicon)?profile.pronunciationLexicon:[],adaptiveVoice:{targetWpm:adaptiveTargetWpm,rangeWpm:voiceWpm||null,pauseScale,interChunkPauseMs,maxSentenceWords:Number.isFinite(maxSentenceWords)?maxSentenceWords:null,presenceEqDb:sectionVoice?.presenceEqDb??null,deEssStrength:sectionVoice?.deEssStrength??null,contractSha256:adaptiveContract?.contractSha256||null},dialogue:Boolean(dialogueArg),producerAgent:String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase(),producerRunId:String(process.env.STAGE_RUN_ID||""),source:dialogueArg?path.relative(ROOT,path.resolve(ROOT,dialogueArg)):path.relative(ROOT,path.resolve(ROOT,scriptArg)),parts:parts.map(part=>({taskId:part.taskId,taskRecord:path.relative(ROOT,part.taskRecord)})),file:path.relative(ROOT,out),duration:Number(probe.stdout.trim()),createdAt:timestamp(),status:"requires-independent-listen-through"});
console.log(`Narration created: ${path.relative(ROOT,out)} (${Number(probe.stdout.trim()).toFixed(1)}s). Listen-through remains mandatory.`);
