#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2);
const value=flag=>{const index=args.indexOf(flag);return index>=0?String(args[index+1]||""):"";};
const POLICY_FILE=path.join(ROOT,"build","config","credited_excerpt_policy.json"),MANIFEST=path.join(ROOT,"assets","credited_excerpts","manifest.json");
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const substantive=(input,length)=>String(input||"").trim().length>=length;
// Platform-aware bundled ffprobe (2026-08-06): the two candidate paths were win32/x64/ffprobe.exe
// literals, so on macOS/Linux neither existed and this silently fell through to whatever "ffprobe"
// is on PATH -- a different build than the one the pin guarantees, i.e. different probe behaviour
// between environments for a rights-enforcement gate.
const FFPROBE_BIN=`ffprobe${process.platform==="win32"?".exe":""}`;
const FFPROBE=[process.env.FFPROBE_PATH,path.join(ROOT,"node_modules","ffprobe-static","bin",process.platform,process.arch,FFPROBE_BIN),path.join(ROOT,"..","node_modules","ffprobe-static","bin",process.platform,process.arch,FFPROBE_BIN)].filter(Boolean).find(file=>fs.existsSync(file))||"ffprobe";
verifyGateIntegrity("validate_credited_excerpts.mjs");
if(!fs.existsSync(POLICY_FILE))throw new Error("credited excerpt policy missing");
const policy=JSON.parse(fs.readFileSync(POLICY_FILE,"utf8")),episode=value("--episode").toUpperCase();
// FAIL CLOSED on a policy that cannot express its own limits (2026-08-06). Every numeric limit
// below is used as `x > Number(policy.field)`, and a missing field makes that `x > NaN`, which is
// ALWAYS false -- so an omitted maximumClipSeconds did not fail the run, it silently removed the
// clip-length cap entirely, and likewise for the per-source total and the runtime share. A rights
// gate whose limits are absent must refuse, not pass everything.
for(const field of ["maximumClipSeconds","maximumTotalSecondsPerSourcePerEpisode","maximumEpisodeRuntimeShare"]){
  if(!Number.isFinite(Number(policy[field]))||Number(policy[field])<=0)throw new Error(`credited_excerpt_policy.json: ${field} must be a positive number -- an absent limit silently disables the check it governs`);
}
// Allowed frame sizes are policy DATA, defaulting to this channel's 1080p contract. The check used
// to hardcode width===1920 && height===1080, so a channel delivering 4K or vertical could never
// register a compliant excerpt without editing this gated tool.
const DEFAULT_ALLOWED_RESOLUTIONS=[{width:1920,height:1080}];
const allowedResolutions=policy.allowedResolutions===undefined?DEFAULT_ALLOWED_RESOLUTIONS:policy.allowedResolutions;
if(!Array.isArray(allowedResolutions)||!allowedResolutions.length||allowedResolutions.some(r=>!Number.isInteger(r?.width)||!Number.isInteger(r?.height)||r.width<=0||r.height<=0))throw new Error("credited_excerpt_policy.json: allowedResolutions must be a non-empty array of {width,height} positive integers");
const resolutionAllowed=(width,height)=>allowedResolutions.some(r=>r.width===width&&r.height===height);
const allowedResolutionLabel=allowedResolutions.map(r=>`${r.width}x${r.height}`).join(", ");
if(episode&&!/^EP\d{3}$/.test(episode))throw new Error("--episode must be EP###");
if(!fs.existsSync(MANIFEST)){
  const root=path.join(ROOT,"assets","credited_excerpts");
  const unregistered=fs.existsSync(root)&&fs.readdirSync(root,{recursive:true}).some(file=>/\.mp4$/i.test(String(file)));
  if(unregistered)throw new Error("credited excerpt MP4s exist without a manifest");
  console.log("CREDITED EXCERPT PASS: no registered excerpts");process.exit(0);
}
const manifest=JSON.parse(fs.readFileSync(MANIFEST,"utf8")),errors=[],seen=new Set(),totals=new Map();
if(manifest.schemaVersion!==1||manifest.policySha256!==sha(POLICY_FILE))errors.push("manifest is stale for the current credited excerpt policy");
if(!Array.isArray(manifest.assets))throw new Error("CREDITED EXCERPT REFUSED: manifest.assets is not an array");
for(const entry of manifest.assets||[]){
  if(episode&&entry.episode!==episode)continue;
  const label=`${entry.episode||"unknown"}/${entry.id||"unknown"}`,key=`${entry.episode}\0${entry.id}`;
  if(seen.has(key))errors.push(`${label}: duplicate id`);seen.add(key);
  for(const field of policy.requiredFields||[])if(entry[field]===undefined||entry[field]===null||entry[field]==="")errors.push(`${label}: missing ${field}`);
  const file=path.resolve(ROOT,String(entry.file||""));
  // Resolve symlinks before the containment check -- resolving only the literal path lets a
  // symlink inside ROOT that points outside it pass startsWith(ROOT) and then get read anyway.
  let realFile=null;try{realFile=fs.existsSync(file)?fs.realpathSync(file):null;}catch{realFile=null;}
  const realRoot=fs.realpathSync(ROOT);
  if(file===ROOT||!file.startsWith(`${ROOT}${path.sep}`)||!realFile||!fs.statSync(file).isFile()||!(realFile===realRoot||realFile.startsWith(`${realRoot}${path.sep}`))){errors.push(`${label}: file missing, not a regular file, or outside project`);continue;}
  if(entry.fileSha256!==sha(file))errors.push(`${label}: file hash changed`);
  if(!/^EP\d{3}$/.test(entry.episode||"")||!/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?|youtu\.be\/)/i.test(entry.sourceUrl||"")||!/^@[\w.-]{2,}$/.test(entry.sourceChannelHandle||""))errors.push(`${label}: episode or exact YouTube identity is invalid`);
  const sourceDuration=Number(entry.sourceEndSec)-Number(entry.sourceStartSec);
  if(!(sourceDuration>0)||sourceDuration>Number(policy.maximumClipSeconds))errors.push(`${label}: source interval exceeds policy`);
  if(!(policy.allowedRightsBasis||[]).includes(entry.rightsBasis)||!substantive(entry.rightsEvidence,30))errors.push(`${label}: rights record is not sufficient`);
  if((policy.rightsBasisRequiringLegalReviewId||[]).includes(entry.rightsBasis)&&!substantive(entry.legalReviewId,8))errors.push(`${label}: legal review id required`);
  if(!substantive(entry.commentaryPurpose,40)||!substantive(entry.claimSupported,30)||entry.creditText!==`Source: ${entry.sourceChannelHandle}`||![policy.creditOverlay.defaultPosition,policy.creditOverlay.alternatePosition].includes(entry.creditPosition))errors.push(`${label}: commentary, claim, or exact credit overlay contract is invalid`);
  if(entry.sourceAudioRetained===true&&(!(policy.rightsBasisAllowedToRetainAudio||[]).includes(entry.rightsBasis)||!substantive(entry.audioRationale,30)))errors.push(`${label}: retained source audio lacks policy authority`);
  const probe=spawnSync(FFPROBE,["-v","error","-show_entries","format=duration:stream=codec_type,width,height","-of","json",file],{encoding:"utf8",windowsHide:true,shell:false});
  let info={};try{info=JSON.parse(probe.stdout||"{}");}catch{}
  const duration=Number(info.format?.duration||0),video=(info.streams||[]).find(stream=>stream.codec_type==="video"),audio=(info.streams||[]).find(stream=>stream.codec_type==="audio");
  if(probe.status!==0||!video||!resolutionAllowed(video.width,video.height)||!(duration>0)||duration>Number(policy.maximumClipSeconds)+0.25||Boolean(audio)!==Boolean(entry.sourceAudioRetained))errors.push(`${label}: media decode/frame/duration/audio contract failed (allowed frame sizes: ${allowedResolutionLabel})`);
  if(!Number.isFinite(Number(entry.durationSec)))errors.push(`${label}: durationSec missing or not a number`);
  else if(Math.abs(duration-Number(entry.durationSec))>0.1)errors.push(`${label}: recorded duration drifted`);
  const totalKey=`${entry.episode}\0${entry.sourceVideoId}`,total=(totals.get(totalKey)||0)+duration;totals.set(totalKey,total);
}
for(const [key,total] of totals)if(total>Number(policy.maximumTotalSecondsPerSourcePerEpisode)+0.1)errors.push(`${key.replace("\0","/")}: ${total.toFixed(2)}s exceeds per-source episode cap`);
if(episode){
  const planFile=path.join(ROOT,"build","media_plan.json");
  if(fs.existsSync(planFile)){const plan=JSON.parse(fs.readFileSync(planFile,"utf8"));const total=[...totals.entries()].filter(([key])=>key.startsWith(`${episode}\0`)).reduce((sum,[,seconds])=>sum+seconds,0);if(plan.episode===episode&&Number(plan.durationSec)>0&&total/Number(plan.durationSec)>Number(policy.maximumEpisodeRuntimeShare)+0.0001)errors.push(`${episode}: credited excerpts exceed ${(Number(policy.maximumEpisodeRuntimeShare)*100).toFixed(1)}% of runtime`);}
}
if(errors.length)throw new Error(`CREDITED EXCERPT REFUSED:\n- ${errors.join("\n- ")}`);
console.log(`CREDITED EXCERPT PASS: ${(manifest.assets||[]).filter(entry=>!episode||entry.episode===episode).length} registered excerpt(s)${episode?` for ${episode}`:""}`);
