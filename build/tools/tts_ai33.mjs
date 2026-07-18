#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";

const ROOT=process.cwd();
const args=process.argv.slice(2);const value=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:"";};
const client=createAi33Client(ROOT);
if(args.includes("--list-voices")) {
  const query=new URLSearchParams();for(const key of ["provider","language","gender"]) if(value(`--${key}`)) query.set(key,value(`--${key}`));
  const voices=await client.get(`/v3/voices${query.size?`?${query}`:""}`);
  const list=voices.data||voices.voices||voices;
  console.log(JSON.stringify(list,null,2));process.exit(0);
}
requireProductionReady(ROOT,"full");
const profile=readJson(path.join(ROOT,"build","config","narration_profile.json"));
if(profile.status!=="locked"||!profile.voiceId) throw new Error("Narration profile is not locked. List voices, let the user select once, then set status=locked.");
const scriptArg=value("--script"), dialogueArg=value("--dialogue");
if(!scriptArg&&!dialogueArg) throw new Error("Usage: npm.cmd run tts -- --script scripts/EP001/narration.txt --out assets/audio/narration/EP001.mp3 OR --dialogue dialogue.json");
const out=path.resolve(ROOT,value("--out")||path.join("assets","audio","narration",`${safeName(value("--episode")||"narration")}.mp3`));
fs.mkdirSync(path.dirname(out),{recursive:true});

function chunks(text,max) {
  const paragraphs=text.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean), result=[];let current="";
  for(const paragraph of paragraphs) {
    const sentences=paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g)||[paragraph];
    for(const sentence of sentences) {
      if(sentence.length>max) throw new Error(`Sentence exceeds chunkMaxChars=${max}; edit the script at a natural boundary.`);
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
if(dialogueArg) {
  const dialogue=readJson(path.resolve(ROOT,dialogueArg));
  if(!dialogue.text||!Array.isArray(dialogue.speakers)||dialogue.speakers.length<2) throw new Error("Dialogue file requires text and speakers[2+]");
  parts.push(await synth({text:dialogue.text,speakers:dialogue.speakers,delay:dialogue.delayMs||profile.dialogue.defaultDelayMs,with_transcript:"true",pronunciation_dictionary_id:profile.pronunciationDictionaryId},0));
} else {
  const scriptFile=path.resolve(ROOT,scriptArg);if(!fs.existsSync(scriptFile)) throw new Error(`Script missing: ${scriptFile}`);
  const text=fs.readFileSync(scriptFile,"utf8").trim();if(!text) throw new Error("Narration script is empty");
  for(const [index,part] of chunks(text,profile.chunkMaxChars).entries()) parts.push(await synth({voice_id:profile.voiceId,text:part,speed:String(profile.speed),with_transcript:String(profile.withTranscript),file_name:`${safeName(profile.voiceName||"narration")}_${index}.mp3`,pronunciation_dictionary_id:profile.pronunciationDictionaryId},index));
}
if(parts.length===1) fs.copyFileSync(parts[0].file,out);
else {
  const concat=path.join(path.dirname(out),`${path.basename(out,".mp3")}.concat.txt`);fs.writeFileSync(concat,parts.map(part=>`file '${part.file.replaceAll("'","'\\''")}'`).join("\n"));
  const merge=spawnSync("ffmpeg",["-y","-f","concat","-safe","0","-i",concat,"-c","copy",out],{encoding:"utf8"});if(merge.status!==0) throw new Error(`ffmpeg narration concat failed: ${merge.stderr.slice(-1000)}`);
}
const probe=spawnSync("ffprobe",["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",out],{encoding:"utf8"});if(probe.status!==0||!(Number(probe.stdout.trim())>0)) throw new Error("Narration output failed audio validation");
writeJson(`${out}.manifest.json`,{schemaVersion:2,provider:"ai33-elevenlabs-v3",voiceId:profile.voiceId,voiceName:profile.voiceName,language:profile.language,speed:profile.speed,dialogue:Boolean(dialogueArg),producerAgent:String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase(),producerRunId:String(process.env.STAGE_RUN_ID||""),source:dialogueArg?path.relative(ROOT,path.resolve(ROOT,dialogueArg)):path.relative(ROOT,path.resolve(ROOT,scriptArg)),parts:parts.map(part=>({taskId:part.taskId,taskRecord:path.relative(ROOT,part.taskRecord)})),file:path.relative(ROOT,out),duration:Number(probe.stdout.trim()),createdAt:timestamp(),status:"requires-independent-listen-through"});
console.log(`Narration created: ${path.relative(ROOT,out)} (${Number(probe.stdout.trim()).toFixed(1)}s). Listen-through remains mandatory.`);
