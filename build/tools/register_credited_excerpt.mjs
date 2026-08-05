#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2);
const value=flag=>{const index=args.indexOf(flag);return index>=0?String(args[index+1]||""):"";};
const has=flag=>args.includes(flag);
const POLICY_FILE=path.join(ROOT,"build","config","credited_excerpt_policy.json");
const MANIFEST=path.join(ROOT,"assets","credited_excerpts","manifest.json");
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const safe=value=>String(value).replace(/[^a-z0-9_-]+/gi,"_").replace(/^_+|_+$/g,"").slice(0,80);
const substantive=(input,length)=>String(input||"").trim().length>=length;
const inside=file=>{const resolved=path.resolve(ROOT,file);if(resolved===ROOT||!resolved.startsWith(`${ROOT}${path.sep}`))throw new Error(`source file must be staged inside the project: ${file}`);return resolved;};
const binary=(name,candidates)=>candidates.filter(Boolean).find(file=>fs.existsSync(file))||name;
const FFMPEG=binary("ffmpeg",[process.env.FFMPEG_PATH,path.join(ROOT,"node_modules","ffmpeg-static","ffmpeg.exe"),path.join(ROOT,"..","node_modules","ffmpeg-static","ffmpeg.exe")]);
const FFPROBE=binary("ffprobe",[process.env.FFPROBE_PATH,path.join(ROOT,"node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe"),path.join(ROOT,"..","node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe")]);

verifyGateIntegrity("register_credited_excerpt.mjs");
if(!fs.existsSync(POLICY_FILE))throw new Error("credited excerpt policy missing");
const policy=JSON.parse(fs.readFileSync(POLICY_FILE,"utf8"));
if(!Number.isFinite(Number(policy.maximumClipSeconds))||Number(policy.maximumClipSeconds)<=0)throw new Error("credited excerpt policy is missing a valid numeric maximumClipSeconds; refusing to register without an enforceable clip-length cap");
const episode=value("--episode").toUpperCase(),id=safe(value("--id")),sourceFile=inside(value("--source-file"));
const sourceUrl=value("--source-url"),sourceVideoId=value("--source-video-id"),sourceTitle=value("--source-title"),sourceChannel=value("--source-channel"),sourceChannelHandle=value("--source-handle");
const sourceStartSec=Number(value("--source-start")),sourceEndSec=Number(value("--source-end")),duration=sourceEndSec-sourceStartSec;
const commentaryPurpose=value("--purpose"),claimSupported=value("--claim"),rightsBasis=value("--rights-basis"),rightsEvidence=value("--rights-evidence"),legalReviewId=value("--legal-review-id");
const retainSourceAudio=has("--retain-source-audio"),audioRationale=value("--audio-rationale");
if(!/^EP\d{3}$/.test(episode)||!id)throw new Error("--episode EP### and a safe --id are required");
if(!fs.existsSync(sourceFile)||!fs.statSync(sourceFile).isFile())throw new Error("staged --source-file is missing");
if(!/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?|youtu\.be\/)/i.test(sourceUrl)||!substantive(sourceVideoId,6)||!substantive(sourceTitle,5)||!substantive(sourceChannel,2)||!/^@[\w.-]{2,}$/.test(sourceChannelHandle))throw new Error("exact YouTube source URL, video id, title, channel, and @handle are required");
if(!Number.isFinite(sourceStartSec)||!Number.isFinite(sourceEndSec)||sourceStartSec<0||duration<=0||duration>Number(policy.maximumClipSeconds))throw new Error(`source interval must be positive and no longer than ${policy.maximumClipSeconds}s`);
if(!substantive(commentaryPurpose,40)||!substantive(claimSupported,30))throw new Error("substantive commentary purpose and exact claim supported are required");
if(!(policy.allowedRightsBasis||[]).includes(rightsBasis)||!substantive(rightsEvidence,30))throw new Error("approved rights basis and substantive rights evidence are required");
if((policy.rightsBasisRequiringLegalReviewId||[]).includes(rightsBasis)&&!substantive(legalReviewId,8))throw new Error(`${rightsBasis} requires a real legal review record id`);
if(retainSourceAudio&&(!(policy.rightsBasisAllowedToRetainAudio||[]).includes(rightsBasis)||!substantive(audioRationale,30)))throw new Error("source audio may be retained only with an eligible rights basis and substantive audio rationale");

const outputDir=path.join(ROOT,"assets","credited_excerpts",episode),output=path.join(outputDir,`${id}.mp4`);
fs.mkdirSync(outputDir,{recursive:true});
const temporary=`${output}.${process.pid}.tmp.mp4`;
const filter="scale=w=1920:h=1080:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,fps=30";
const ffArgs=["-y","-ss",String(sourceStartSec),"-i",sourceFile,"-t",String(duration),"-map","0:v:0","-vf",filter,"-c:v","libx264","-preset","medium","-crf","18","-pix_fmt","yuv420p","-movflags","+faststart"];
if(retainSourceAudio)ffArgs.push("-map","0:a:0?","-c:a","aac","-b:a","192k");
else ffArgs.push("-an");
ffArgs.push(temporary);
const encode=spawnSync(FFMPEG,ffArgs,{encoding:"utf8",windowsHide:true,shell:false,timeout:600000});
if(encode.status!==0||!fs.existsSync(temporary)){try{fs.rmSync(temporary,{force:true});}catch{}throw new Error(`credited excerpt encode failed: ${String(encode.stderr||"").slice(-1200)}`);}
const probe=spawnSync(FFPROBE,["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",temporary],{encoding:"utf8",windowsHide:true,shell:false});
let info={};try{info=JSON.parse(probe.stdout||"{}");}catch{}
const actualDuration=Number(info.format?.duration||0),video=(info.streams||[]).find(stream=>stream.codec_type==="video"),audio=(info.streams||[]).find(stream=>stream.codec_type==="audio");
if(probe.status!==0||!video||video.width!==1920||video.height!==1080||actualDuration<=0||actualDuration>Number(policy.maximumClipSeconds)+0.25||Boolean(audio)!==retainSourceAudio){fs.rmSync(temporary,{force:true});throw new Error("encoded excerpt failed duration, frame-size, video, or audio-policy verification");}
fs.rmSync(output,{force:true});fs.renameSync(temporary,output);
const entry={
  schemaVersion:1,episode,id,file:path.relative(ROOT,output).replaceAll("\\","/"),fileSha256:sha(output),bytes:fs.statSync(output).size,durationSec:actualDuration,
  sourceUrl,sourceVideoId,sourceTitle,sourceChannel,sourceChannelHandle,sourceStartSec,sourceEndSec,commentaryPurpose,claimSupported,
  rightsBasis,rightsEvidence,legalReviewId:legalReviewId||null,creditText:`Source: ${sourceChannelHandle}`,creditPosition:policy.creditOverlay.defaultPosition,
  sourceAudioRetained:retainSourceAudio,audioRationale:retainSourceAudio?audioRationale:null,registeredAt:new Date().toISOString(),
  producerAgent:String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase(),producerRunId:String(process.env.STAGE_RUN_ID||""),
};
const existing=fs.existsSync(MANIFEST)?JSON.parse(fs.readFileSync(MANIFEST,"utf8")):{schemaVersion:1,assets:[]};
const manifest={schemaVersion:1,policy:path.relative(ROOT,POLICY_FILE).replaceAll("\\","/"),policySha256:sha(POLICY_FILE),assets:[...(existing.assets||[]).filter(row=>!(row.episode===episode&&row.id===id)),entry]};
fs.mkdirSync(path.dirname(MANIFEST),{recursive:true});// Random suffix as well as the pid (mirrors lib/llm_client.mjs's ledger writes): 'wx' makes a
// leftover manifest.<pid>.tmp from an earlier crashed run hard-fail the registration once the OS
// recycles that pid, and two concurrent runs would collide on the same name outright.
const manifestTemp=`${MANIFEST}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;fs.writeFileSync(manifestTemp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});fs.renameSync(manifestTemp,MANIFEST);
console.log(`CREDITED EXCERPT REGISTERED: ${episode}/${id}, ${actualDuration.toFixed(3)}s, ${retainSourceAudio?"source audio retained":"muted"} -> ${path.relative(ROOT,output)}`);
