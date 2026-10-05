import {sha256Hex,canonicalizeForHash} from "./stage_input_fingerprint.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./p_luna_routes.mjs";

const ACTUAL_MEDIA_GROUP={schemaVersion:1,id:"p12-gemini-actual-media-v1",task:"gemini-actual-media-observer",provider:"gemini",model:"gemini-3-flash-preview",transport:"generateContent",adapterId:"gemini-generate-content-image-audio-v1",mayAccept:false,scopes:["P12_CHAPTERS","P12_FINAL"],qualificationPath:"build/qualification/gemini_actual_media_v1.json",spendAuthorityPath:"build/config/standing_user_authorizations.json"};
const ACTUAL_MEDIA_TASK={provider:"gemini",model:"gemini-3-flash-preview",requiresVision:true,requiresAudio:true,maxTokens:8192,mayAccept:false,allowModelFallback:false,fallbackModels:[],adapterContractVersion:"gemini-generate-content-image-audio-v1"};
const safeRelative=value=>typeof value==="string"&&!!value&&!value.startsWith("/")&&!/^[A-Za-z]:/.test(value)&&value.replaceAll("\\","/").split("/").every(part=>part&&part!=="."&&part!=="..");
export function validatePActualMediaPolicy({routing}={}) {
  const group=routing?.pActualMediaReview,taskSpec=routing?.tasks?.[ACTUAL_MEDIA_GROUP.task];
  if(group===undefined)return {ok:true,reason:null,group:null,taskSpec:null,policyHash:null};
  const same=(a,b)=>canonicalizeForHash(a)===canonicalizeForHash(b);
  if(!same(group,ACTUAL_MEDIA_GROUP))return {ok:false,reason:"P12 actual-media route group is not the frozen Gemini policy",group,taskSpec,policyHash:null};
  if(!safeRelative(group.qualificationPath)||!safeRelative(group.spendAuthorityPath))return {ok:false,reason:"P12 actual-media qualification or authority path is unsafe",group,taskSpec,policyHash:null};
  if(!same(taskSpec,ACTUAL_MEDIA_TASK))return {ok:false,reason:"P12 actual-media observer task differs from the frozen W379 contract",group,taskSpec,policyHash:null};
  return {ok:true,reason:null,group,taskSpec,policyHash:sha256Hex(canonicalizeForHash({group,taskSpec}))};
}

export function buildPipelinePolicy({routing}={}) {
  const policy={schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true};
  if(routing?.editorialModelOptions){const tasks=Object.fromEntries(routing.editorialModelOptions.tasks.map(name=>[name,routing.tasks[name]]));const group=routing.editorialModelOptions;policy.editorialModelOptions={group,taskSpecs:tasks,policyHash:sha256Hex(canonicalizeForHash({group,taskSpecs:tasks}))};}
  const lunaCheck=validateProductionLunaPolicy(routing);if(!lunaCheck.ok)throw new Error(lunaCheck.reason);
  policy.productionLunaTransport={group:lunaCheck.group,taskSpecs:lunaCheck.taskSpecs,policyHash:lunaPolicyHash(lunaCheck)};
  const actual=validatePActualMediaPolicy({routing});if(!actual.ok)throw new Error(actual.reason);if(actual.group)policy.actualMediaReview={group:actual.group,taskSpec:actual.taskSpec,policyHash:actual.policyHash};
  return policy;
}
