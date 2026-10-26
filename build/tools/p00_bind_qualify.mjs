import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {adaptS01S08RetainedBoundary,adaptP00Readiness} from "./lib/p_retained_adapters.mjs";
import {sha256Hex} from "./lib/stage_input_fingerprint.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {loadAudioSourceClassRegistry,validateAudioPolicySemantics} from "./lib/audio_source_classes.mjs";
import {assertApprovedTreatmentProjection,loadChannelTargetLock} from "./lib/p00_context.mjs";
import {adoptedEngineRelease} from "./lib/automatic_repair.mjs";

const AUDIO_POLICY_SCHEMA=JSON.parse(fs.readFileSync(new URL("../schemas/PAudioPolicyV1.schema.json",import.meta.url),"utf8"));

function bindApprovedAudioPolicy({root,profile,policy}){
  const hasRef=Object.hasOwn(profile||{},"audioPolicyRef");
  if(!hasRef){if(Object.hasOwn(policy||{},"audioPolicyRef")||Object.hasOwn(policy||{},"audioPolicyHash"))throw new Error("P00 audio policy reference is not bound to the approved profile");return;}
  const ref=profile.audioPolicyRef;if(profile.status!=="APPROVED"||!ref||typeof ref!=="object"||Array.isArray(ref)||typeof ref.path!=="string"||!ref.path||!/^[a-f0-9]{64}$/.test(ref.sha256||""))throw Object.assign(new Error("P00 approved profile audioPolicyRef is malformed"),{code:"SCHEMA_MISMATCH"});
  const normalized=ref.path.replaceAll("\\","/");if(normalized.startsWith("/")||normalized.split("/").some(part=>!part||part==="."||part==="..")||normalized.includes(":"))throw Object.assign(new Error("P00 audio policy path must be root-contained and relative"),{code:"SCHEMA_MISMATCH"});
  const base=fs.realpathSync(root),file=path.resolve(root,normalized),real=fs.realpathSync(file);if(real!==base&&!real.startsWith(`${base}${path.sep}`))throw Object.assign(new Error("P00 audio policy path escapes the project root"),{code:"SCHEMA_MISMATCH"});
  const bytes=fs.readFileSync(real),actual=sha256Hex(bytes).slice("sha256:".length);if(actual!==ref.sha256)throw Object.assign(new Error("P00 approved audio policy bytes do not match audioPolicyRef"),{code:"STALE_CHECKPOINT"});
  let value;try{value=JSON.parse(bytes.toString("utf8"));}catch{throw Object.assign(new Error("P00 approved audio policy JSON is malformed"),{code:"SCHEMA_MISMATCH"});}
  if(!value||typeof value!=="object"||Array.isArray(value)||value.schemaVersion!=="PAudioPolicyV1")throw Object.assign(new Error("P00 approved audio policy must be PAudioPolicyV1"),{code:"SCHEMA_MISMATCH"});
  const schemaErrors=validateJsonSchema(value,AUDIO_POLICY_SCHEMA),semantic=validateAudioPolicySemantics({audioPolicy:value,registry:loadAudioSourceClassRegistry().registry});if(schemaErrors.length||!semantic.ok)throw Object.assign(new Error(`P00 approved audio policy is invalid: ${[...schemaErrors,...semantic.errors].join("; ")}`),{code:"SCHEMA_MISMATCH"});
  if(policy?.audioPolicyRef?.path!==ref.path||policy?.audioPolicyRef?.sha256!==ref.sha256||policy?.audioPolicyHash!==`sha256:${actual}`)throw Object.assign(new Error("P00 frozen policy does not match the approved profile audio policy reference"),{code:"STALE_CHECKPOINT"});
}

export async function produceP00(context){
  if(!context.capabilitySnapshot)throw new Error("P00 current capability snapshot is missing or stale");
  // W487: a stale profile binding is refused (typed, non-retryable) before any slower check.
  assertApprovedTreatmentProjection({profile:context.profile,capabilitySnapshot:context.capabilitySnapshot,root:context.root});
  loadChannelTargetLock({root:context.root,profile:context.profile});
  // W520 authority moment: full (cache-bypass) adopted-release verification once per P00 run. Tests inject services.verifyAdoptedRelease.
  const verifyAdopted=context.services?.verifyAdoptedRelease||(root=>adoptedEngineRelease(root,{cache:"bypass"}));
  if(!verifyAdopted(context.root))throw new Error("P00 adopted engine release failed full verification");
  const boundary=adaptS01S08RetainedBoundary({context});
  const policy=context.policy;if(!policy)throw new Error("P00 policy was not resolved by the stage runtime");
  bindApprovedAudioPolicy({root:context.root,profile:context.profile,policy});
  const channel=JSON.parse(fs.readFileSync(path.join(context.root,"build","channel_project.json"),"utf8"));const profileId=channel.profileId||channel.channelProfileId;if(!profileId)throw new Error("channel project must explicitly select profileId");
  const files=boundary.artifacts.filter(x=>x.availability==="present").map(x=>({role:x.role,path:x.path,sha256:x.sha256,bytes:x.bytes,schema:x.validator}));
  const inputSet={schemaVersion:"PipelineInputSetV1",episodeId:context.episode,jobId:context.jobId,jobRevision:JSON.parse(fs.readFileSync(path.join(context.jobDir,"job.json"),"utf8")).revision??0,channelId:channel.channelId||channel.slug,profileId,files};
  const cap=context.capabilitySnapshot;if(!cap||cap.profileId!==profileId)throw new Error("P00 current capability snapshot is missing or stale");
  const readiness=adaptP00Readiness({context,retained:{inputSetHash:sha256Hex(JSON.stringify(inputSet)),boundary}});
  if(readiness.status==="FAIL")throw Object.assign(new Error(`P00 readiness FAIL: ${readiness.failReasons.join(", ")}`),{code:"CAPABILITY_BLOCK",readiness});
  return {outputs:[
    {role:"run-config",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/run_config.json`,payload:context.runConfig,schema:"RunConfigV1"},
    {role:"input-set",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/inputs.json`,payload:inputSet,schema:"PipelineInputSetV1"},
    {role:"policy",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/policy.json`,payload:policy,schema:"PipelinePolicyV1"},
    {role:"capability-snapshot",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/capability_snapshot.json`,payload:cap,schema:"CapabilitySnapshotV1"},
    {role:"retained-boundary",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/retained_boundary.json`,payload:boundary,schema:"RetainedBoundaryV1"},
    {role:"readiness",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/readiness.json`,payload:readiness,schema:"PReadinessV1"},
  ],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const r=await runPStage({stageId:"P00",argv,produce:produceP00});return r.status==="COMPLETE"?0:r.status==="DEFERRED"||r.status==="BACKOFF"?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
