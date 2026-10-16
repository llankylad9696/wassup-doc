import {sha256Hex,canonicalizeForHash} from "./stage_input_fingerprint.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./p_luna_routes.mjs";
import fs from "node:fs";
import path from "node:path";
import {profileHash as computeProfileHash} from "./channel_profile_validator.mjs";

const ACTUAL_MEDIA_GROUP={schemaVersion:1,id:"p12-gemini-actual-media-v1",task:"gemini-actual-media-observer",provider:"gemini",model:"gemini-3.5-flash-lite",transport:"generateContent",adapterId:"gemini-generate-content-image-audio-v1",mayAccept:false,scopes:["P12_CHAPTERS","P12_FINAL"],qualificationPath:"build/qualification/gemini_actual_media_v1.json",spendAuthorityPath:"build/config/standing_user_authorizations.json"};
const ACTUAL_MEDIA_TASK={provider:"gemini",model:"gemini-3.5-flash-lite",requiresVision:true,requiresAudio:true,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:"gemini-generate-content-image-audio-v1"};
const FINAL_WATCHTHROUGH_GROUP={schemaVersion:1,id:"p12-split-watchthrough-v1",imageTask:"gemini-watchthrough-image-observer",imageProvider:"gemini",imageModel:"gemini-3.5-flash-lite",imageQualificationPath:"build/qualification/gemini_actual_media_v1.json",audioTask:"gemini-actual-media-observer",audioProvider:"gemini",audioModel:"gemini-3.5-flash-lite",audioQualificationPath:"build/qualification/gemini_actual_media_v1.json",mayAccept:false};
const MEDIA_ESCALATION_GROUP={schemaVersion:1,id:"p09-p12-media-escalation-v1",task:"gemini-media-escalator",provider:"gemini",model:"gemini-3.8-flash",maxCallsPerEpisode:40,totalWallTimeMs:180000,triggerVerdicts:["FAIL","UNCERTAIN"]};
const MEDIA_ESCALATION_TASK={provider:"gemini",model:"gemini-3.8-flash",requiresVision:true,requiresAudio:true,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:"gemini-media-escalation-v1"};
const safeRelative=value=>typeof value==="string"&&!!value&&!value.startsWith("/")&&!/^[A-Za-z]:/.test(value)&&value.replaceAll("\\","/").split("/").every(part=>part&&part!=="."&&part!=="..");
export function validatePActualMediaPolicy({routing}={}) {
  const group=routing?.pActualMediaReview,taskSpec=routing?.tasks?.[ACTUAL_MEDIA_GROUP.task];
  if(group===undefined)return {ok:true,reason:null,group:null,taskSpec:null,policyHash:null};
  const same=(a,b)=>canonicalizeForHash(a)===canonicalizeForHash(b);
  if(!same(group,ACTUAL_MEDIA_GROUP))return {ok:false,reason:"P12 actual-media route group is not the frozen Gemini policy",group,taskSpec,policyHash:null};
  if(!safeRelative(group.qualificationPath)||!safeRelative(group.spendAuthorityPath))return {ok:false,reason:"P12 actual-media qualification or authority path is unsafe",group,taskSpec,policyHash:null};
  if(!same(taskSpec,ACTUAL_MEDIA_TASK))return {ok:false,reason:"P12 actual-media observer task differs from the frozen W379 contract",group,taskSpec,policyHash:null};
  return {ok:true,reason:null,group,taskSpec,policyHash:sha256Hex(canonicalizeForHash({group,taskSpec,escalationGroup:routing.pMediaEscalation,escalationTask:routing.tasks?.["gemini-media-escalator"]}))};
}
export function validatePFinalWatchthroughPolicy({routing}={}) {
  const group=routing?.pFinalWatchthrough;
  if(group===undefined)return {ok:true,group:null,policyHash:null};
  if(canonicalizeForHash(group)!==canonicalizeForHash(FINAL_WATCHTHROUGH_GROUP))return {ok:false,reason:"P12 final watch-through route differs from the approved split observer policy"};
  const imageTask=routing?.tasks?.[group.imageTask], expected={provider:"gemini",model:"gemini-3.5-flash-lite",requiresVision:true,requiresAudio:false,maxTokens:48000,mayAccept:false,allowModelFallback:false,fallbackModels:[],googleRequestFormat:{mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"},adapterContractVersion:"gemini-watchthrough-image-v1"};
  if(canonicalizeForHash(imageTask)!==canonicalizeForHash(expected))return {ok:false,reason:"P12 image observer task differs from the frozen Gemini route"};
  return {ok:true,group,policyHash:sha256Hex(canonicalizeForHash({group,imageTask,escalationGroup:routing.pMediaEscalation,escalationTask:routing.tasks?.["gemini-media-escalator"]}))};
}

// Engine relevance rubric for P05/P06 candidate scoring, frozen into the P00 policy hash (2026-10-08).
export const P05_RELEVANCE_RUBRIC=Object.freeze({minimumScore:60,minimumCoverage:0.5,observationRequired:false});
export function buildPipelinePolicy({routing,profile,root}={}) {
  const policy={schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true,relevanceRubric:P05_RELEVANCE_RUBRIC};
  if(routing?.editorialModelOptions){const tasks=Object.fromEntries(routing.editorialModelOptions.tasks.map(name=>[name,routing.tasks[name]]));const group=routing.editorialModelOptions;policy.editorialModelOptions={group,taskSpecs:tasks,policyHash:sha256Hex(canonicalizeForHash({group,taskSpecs:tasks}))};}
  const lunaCheck=validateProductionLunaPolicy(routing);if(!lunaCheck.ok)throw new Error(lunaCheck.reason);
  policy.productionLunaTransport={group:lunaCheck.group,taskSpecs:lunaCheck.taskSpecs,policyHash:lunaPolicyHash(lunaCheck)};
  const actual=validatePActualMediaPolicy({routing});if(!actual.ok)throw new Error(actual.reason);if(actual.group)policy.actualMediaReview={group:actual.group,taskSpec:actual.taskSpec,policyHash:actual.policyHash};
  const watchthrough=validatePFinalWatchthroughPolicy({routing});if(!watchthrough.ok)throw new Error(watchthrough.reason);if(watchthrough.group)policy.finalWatchthrough={group:watchthrough.group,policyHash:watchthrough.policyHash};
  if(canonicalizeForHash(routing?.pMediaEscalation)!==canonicalizeForHash(MEDIA_ESCALATION_GROUP)||canonicalizeForHash(routing?.tasks?.[MEDIA_ESCALATION_GROUP.task])!==canonicalizeForHash(MEDIA_ESCALATION_TASK))throw Object.assign(new Error("P09/P12 media escalation route or cap differs from the frozen policy"),{code:"route-config-invalid"});
  const ref=profile?.audioPolicyRef, declaredHash=profile?.audioPolicyHash;
  if(profile&&profile.status!=="APPROVED")throw Object.assign(new Error("PipelinePolicyV1 requires the approved profile"),{code:"SCHEMA_MISMATCH"});
  if(profile&&(!profile.profileHash||profile.profileHash!==computeProfileHash(profile)))throw Object.assign(new Error("approved profile hash is missing or inconsistent with profile bytes"),{code:"STALE_CHECKPOINT"});
  if((ref===undefined)!==(declaredHash===undefined))throw Object.assign(new Error("approved profile audio policy reference and hash must be paired"),{code:"SCHEMA_MISMATCH"});
  if(ref!==undefined){
    const safe=typeof ref?.path==="string"&&ref.path.length>0&&!ref.path.startsWith("/")&&!/^[A-Za-z]:/.test(ref.path)&&ref.path.replaceAll("\\","/").split("/").every(part=>part&&part!=="."&&part!=="..");
    if(!safe||! /^[0-9a-f]{64}$/.test(String(ref.sha256||""))||declaredHash!==`sha256:${ref.sha256}`)throw Object.assign(new Error("approved profile audio policy reference is malformed or mismatched"),{code:"SCHEMA_MISMATCH"});
    if(typeof root!=="string"||!root)throw Object.assign(new Error("root is required to validate approved audio policy bytes"),{code:"MISSING_FIELD"});
    const base=path.resolve(root),file=path.resolve(base,...ref.path.replaceAll("\\","/").split("/"));
    if(!file.startsWith(`${base}${path.sep}`))throw Object.assign(new Error("approved audio policy path escapes project root"),{code:"SCHEMA_MISMATCH"});
    let bytes;try{const realBase=fs.realpathSync(base),realFile=fs.realpathSync(file);if(realFile!==realBase&&!realFile.startsWith(`${realBase}${path.sep}`))throw new Error("resolved file escapes project root");if(!fs.lstatSync(realFile).isFile())throw new Error("resolved path is not a regular file");bytes=fs.readFileSync(realFile);}catch(error){throw Object.assign(new Error(`approved audio policy bytes are unavailable or unsafe: ${error.message}`),{code:"MISSING_FIELD"});}
    const actualHash=sha256Hex(bytes).slice("sha256:".length);
    if(actualHash!==ref.sha256)throw Object.assign(new Error("approved audio policy bytes do not match profile hash"),{code:"STALE_CHECKPOINT"});
    policy.audioPolicyRef={path:ref.path,sha256:ref.sha256};policy.audioPolicyHash=declaredHash;
  }
  return policy;
}
