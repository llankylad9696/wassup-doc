#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {loadPersistedAdaptiveContract} from "./lib/adaptive_contract.mjs";
import {assertSpokenTextAllowed} from "./lib/spoken_text.mjs";

const ROOT=process.cwd();
const args=process.argv.slice(2);const value=name=>{const i=args.indexOf(name),next=args[i+1];return i>=0&&next!==undefined&&!next.startsWith("--")?next:"";};
const client=createAi33Client(ROOT);
if(args.includes("--list-voices")) {
  const query=new URLSearchParams();for(const key of ["provider","language","gender"]) if(value(`--${key}`)) query.set(key,value(`--${key}`));
  const voices=await client.get(`/v3/voices${query.size?`?${query}`:""}`);
  const list=voices.data||voices.voices||voices;
  console.log(JSON.stringify(list,null,2));process.exit(0);
}
requireProductionReady(ROOT,"full");
const profile=readJson(path.join(ROOT,"build","config","narration_profile.json"));
const adaptiveContract=loadPersistedAdaptiveContract(ROOT);
const spokenLocale=profile.locale||profile.language||"en-US";
const spokenAbbreviations=profile.spokenTextAbbreviations||profile.spokenText?.abbreviations;
if(profile.status!=="locked"||!profile.voiceId) throw new Error("Narration profile is not locked. List voices, let the user select once, then set status=locked.");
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
  const created=await client.postForm(fields.speakers?"/v3/text-to-speech/dialogue":"/v3/text-to-speech",fields);
  const completed=await client.poll(created);
  const urls=client.outputUrls(completed.task);
  if(!urls.length) throw new Error(`AI33 task ${completed.taskId} completed without a downloadable audio URL`);
  const file=path.join(path.dirname(out),`${path.basename(out,".mp3")}.part${String(index).padStart(3,"0")}.mp3`);
  await client.download(urls[0],file);
  writeJson(`${file}.task.json`,{taskId:completed.taskId,task:completed.task});
  return {file,taskId:completed.taskId,taskRecord:`${file}.task.json`};
}

const parts=[];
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
  assertSpokenTextAllowed(dialogue.text,{label:dialogueArg,locale:spokenLocale,abbreviations:spokenAbbreviations});
  parts.push(await synth({text:dialogue.text,speakers:dialogue.speakers,delay:dialogue.delayMs??profile.dialogue.defaultDelayMs,with_transcript:"true",pronunciation_dictionary_id:profile.pronunciationDictionaryId},0));
} else {
  const scriptFile=path.resolve(ROOT,scriptArg);if(!fs.existsSync(scriptFile)) throw new Error(`Script missing: ${scriptFile}`);
  const text=fs.readFileSync(scriptFile,"utf8").trim();if(!text) throw new Error("Narration script is empty");
  assertSpokenTextAllowed(text,{label:scriptArg,locale:spokenLocale,abbreviations:spokenAbbreviations});
  for(const [index,part] of chunks(text,profile.chunkMaxChars,maxSentenceWords).entries()) parts.push(await synth({voice_id:profile.voiceId,text:part,speed:String(adaptiveSpeed),with_transcript:String(profile.withTranscript),file_name:`${safeName(profile.voiceName||"narration")}_${index}.mp3`,pronunciation_dictionary_id:profile.pronunciationDictionaryId},index));
}
if(parts.length===1) fs.copyFileSync(parts[0].file,out);
else {
  const ffargs=["-y"], filters=[], sequence=[];let inputIndex=0;
  for(let index=0;index<parts.length;index++){
    ffargs.push("-i",parts[index].file);sequence.push(`[${inputIndex}:a]`);inputIndex++;
    if(index<parts.length-1&&interChunkPauseMs>0){ffargs.push("-f","lavfi","-t",String(interChunkPauseMs/1000),"-i","anullsrc=r=44100:cl=mono");sequence.push(`[${inputIndex}:a]`);inputIndex++;}
  }
  filters.push(`${sequence.join("")}concat=n=${sequence.length}:v=0:a=1[out]`);
  const merge=spawnSync("ffmpeg",[...ffargs,"-filter_complex",filters.join(";"),"-map","[out]","-c:a","libmp3lame","-q:a","2",out],{encoding:"utf8"});if(merge.status!==0) throw new Error(`ffmpeg narration concat failed: ${merge.stderr.slice(-1000)}`);
}
const probe=spawnSync("ffprobe",["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",out],{encoding:"utf8"});if(probe.status!==0||!(Number(probe.stdout.trim())>0)) throw new Error("Narration output failed audio validation");
writeJson(`${out}.manifest.json`,{schemaVersion:3,provider:"ai33-elevenlabs-v3",voiceId:profile.voiceId,voiceName:profile.voiceName,language:profile.language,speed:adaptiveSpeed,adaptiveVoice:{targetWpm:adaptiveTargetWpm,rangeWpm:voiceWpm||null,pauseScale,interChunkPauseMs,maxSentenceWords:Number.isFinite(maxSentenceWords)?maxSentenceWords:null,presenceEqDb:sectionVoice?.presenceEqDb??null,deEssStrength:sectionVoice?.deEssStrength??null,contractSha256:adaptiveContract?.contractSha256||null},dialogue:Boolean(dialogueArg),producerAgent:String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase(),producerRunId:String(process.env.STAGE_RUN_ID||""),source:dialogueArg?path.relative(ROOT,path.resolve(ROOT,dialogueArg)):path.relative(ROOT,path.resolve(ROOT,scriptArg)),parts:parts.map(part=>({taskId:part.taskId,taskRecord:path.relative(ROOT,part.taskRecord)})),file:path.relative(ROOT,out),duration:Number(probe.stdout.trim()),createdAt:timestamp(),status:"requires-independent-listen-through"});
console.log(`Narration created: ${path.relative(ROOT,out)} (${Number(probe.stdout.trim()).toFixed(1)}s). Listen-through remains mandatory.`);
