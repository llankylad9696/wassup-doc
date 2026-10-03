import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {adaptS01S08RetainedBoundary,adaptS07S08Readiness} from "./lib/p_retained_adapters.mjs";
import {sha256Hex} from "./lib/stage_input_fingerprint.mjs";

export async function produceP00(context){
  const boundary=adaptS01S08RetainedBoundary({context});if(boundary.availability!=="COMPLETE")throw new Error("required retained inputs are incomplete");
  const policy=context.policy;if(!policy)throw new Error("P00 policy was not resolved by the stage runtime");
  const channel=JSON.parse(fs.readFileSync(path.join(context.root,"build","channel_project.json"),"utf8"));const profileId=channel.profileId||channel.channelProfileId;if(!profileId)throw new Error("channel project must explicitly select profileId");
  const files=boundary.artifacts.filter(x=>x.availability==="present").map(x=>({role:x.role,path:x.path,sha256:x.sha256,bytes:x.bytes,schema:x.validator}));
  const inputSet={schemaVersion:"PipelineInputSetV1",episodeId:context.episode,jobId:context.jobId,jobRevision:JSON.parse(fs.readFileSync(path.join(context.jobDir,"job.json"),"utf8")).revision??0,channelId:channel.channelId||channel.slug,profileId,files};
  const cap=context.capabilitySnapshot;if(!cap||cap.profileId!==profileId)throw new Error("P00 current capability snapshot is missing or stale");
  const readiness=adaptS07S08Readiness({context,retained:{inputSetHash:sha256Hex(JSON.stringify(inputSet))}});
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
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
