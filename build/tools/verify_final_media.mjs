#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireHandoffOrDeclare} from "./lib/handoff_guard.mjs";
import {generateMediaQaPacket} from "./lib/media_qa_packet.mjs";
import {resolveMediaTool} from "./lib/media_tool_resolver.mjs";

verifyGateIntegrity("verify_final_media.mjs");
const ROOT=process.cwd(),EP=(process.argv.find(value=>/^EP\d{3}$/i.test(value))||"").toUpperCase();
// final_concat.sh legitimately calls this script TWICE in one CONCAT stage: once against the
// temp candidate file (--candidate) before the atomic mv, once against the real final file
// after it. A bare "verify_final_media.mjs" handoff-guard consumption would let the FIRST call
// consume the one-time authorization and unconditionally block the second, real call -- not a
// retry, a legitimate second use baked into the design. Discriminate by purpose so each is its
// own one-time consumption (see build/tools/run_episode.mjs's handoffScopes.CONCAT).
if(!EP){console.error("usage: verify_final_media.mjs EPxxx");process.exit(2);}
const candidate=process.argv.includes("--candidate");
const grant=requireHandoffOrDeclare(candidate?"verify_final_media.mjs:candidate":"verify_final_media.mjs:final");if(grant.episode!==EP)throw new Error(`handoff grant episode mismatch: ${grant.episode} != ${EP}`);
const finalFile=path.join(ROOT,"videos",EP,candidate?"_tmp_final.mp4":`${EP}_FINAL.mp4`),manifestFile=path.join(ROOT,"build",`concat_manifest_${EP}.json`);
if(!fs.existsSync(finalFile)||!fs.existsSync(manifestFile))throw new Error("final MP4 or concat manifest is missing");
const manifest=JSON.parse(fs.readFileSync(manifestFile,"utf8"));
if(manifest.episode!==EP||manifest.runId!==grant.stageRunId)throw new Error("concat manifest is stale or belongs to another run");
const ffprobe=resolveMediaTool("ffprobe");
const info=JSON.parse(execFileSync(ffprobe.path,["-v","error","-show_entries","format=duration,format_name:stream=index,codec_type,codec_name,width,height","-of","json",finalFile],{encoding:"utf8",shell:false,timeout:120_000}));
const duration=Number(info.format?.duration||0),video=info.streams?.find(s=>s.codec_type==="video"),audio=info.streams?.find(s=>s.codec_type==="audio");
if(!Number.isFinite(duration)||duration<=0)throw new Error("final has no positive duration");
if(!video||video.width!==1920||video.height!==1080)throw new Error(`final video stream must be 1920x1080; got ${video?`${video.width}x${video.height}`:"none"}`);
if(!audio)throw new Error("final has no audio stream");
if(!Number.isFinite(Number(manifest.totalExpectedSeconds)))throw new Error("concat manifest is missing totalExpectedSeconds; cannot verify duration");
if(Math.abs(duration-Number(manifest.totalExpectedSeconds))>.75)throw new Error(`final duration ${duration.toFixed(3)}s != locked timeline ${Number(manifest.totalExpectedSeconds).toFixed(3)}s`);
if(!Number.isFinite(Number(manifest.createdAtMs)))throw new Error("concat manifest is missing createdAtMs; cannot verify freshness");
if(fs.statSync(finalFile).mtimeMs<Number(manifest.createdAtMs))throw new Error("final predates this concat manifest");
const sha256=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),passFile=path.join(ROOT,"build","final_media_pass.json"),audioMixFile=path.join(ROOT,"build",`audio_mix_${EP}.json`);
if(!fs.existsSync(audioMixFile))throw new Error("hash-bound audio mix attestation is missing");
const safeRelative=(relative,label)=>{if(typeof relative!=="string"||path.isAbsolute(relative)||relative.includes(".."))throw new Error(`${label} path is unsafe`);return path.resolve(ROOT,relative);};
const audioMix=JSON.parse(fs.readFileSync(audioMixFile,"utf8")),musicManifest=safeRelative(audioMix.musicManifest||"","music manifest"),sfxManifest=safeRelative(audioMix.sfxManifest||"","SFX manifest");
if(audioMix.schemaVersion!==1||audioMix.episode!==EP||audioMix.runId!==grant.stageRunId||audioMix.outputSha256!==sha256(finalFile)||!fs.existsSync(musicManifest)||audioMix.musicManifestSha256!==sha256(musicManifest)||!fs.existsSync(sfxManifest)||audioMix.sfxManifestSha256!==sha256(sfxManifest))throw new Error("audio mix attestation is stale or not bound to this final audio timeline");
for(const row of audioMix.files||[]){const file=safeRelative(row.path||"","audio source");if(!fs.existsSync(file)||row.sha256!==sha256(file))throw new Error(`audio mix source changed: ${row.path||"unknown"}`);}
if(candidate){console.log(`FINAL CANDIDATE VALID ${EP}: ${duration.toFixed(3)}s, ${video.codec_name} ${video.width}x${video.height}, ${audio.codec_name}`);process.exit(0);}
const qa=generateMediaQaPacket({root:ROOT,episode:EP,finalFile,runId:grant.stageRunId,concatManifestFile:manifestFile,audioMixFile});
const pass={schemaVersion:1,episode:EP,verifiedAt:new Date().toISOString(),runId:grant.stageRunId,final:path.relative(ROOT,finalFile).replaceAll("\\","/"),finalSha256:sha256(finalFile),bytes:fs.statSync(finalFile).size,mtimeMs:fs.statSync(finalFile).mtimeMs,durationSeconds:duration,video:{codec:video.codec_name,width:video.width,height:video.height},audio:{codec:audio.codec_name,mixAttestation:path.relative(ROOT,audioMixFile).replaceAll("\\","/"),mixAttestationSha256:sha256(audioMixFile),musicManifest:audioMix.musicManifest,musicManifestSha256:audioMix.musicManifestSha256,sfxManifest:audioMix.sfxManifest,sfxManifestSha256:audioMix.sfxManifestSha256},concatManifest:path.relative(ROOT,manifestFile).replaceAll("\\","/"),concatManifestSha256:sha256(manifestFile),mediaQa:{packet:path.relative(ROOT,qa.packetFile).replaceAll("\\","/"),packetSha256:qa.packetSha256,dashboard:path.relative(ROOT,qa.dashboardFile).replaceAll("\\","/"),dashboardSha256:qa.dashboardSha256,contactSheet:qa.packet.visualSamples.contactSheet,contactSheetSha256:qa.packet.visualSamples.contactSheetSha256}};
const temp=`${passFile}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(pass,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,passFile);
console.log(`FINAL MEDIA PASS ${EP}: ${duration.toFixed(3)}s, ${video.codec_name} ${video.width}x${video.height}, ${audio.codec_name}, sha256=${pass.finalSha256}`);
