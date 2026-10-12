import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {buildPipelinePolicy} from "../../../build/tools/lib/p_pipeline_policy.mjs";
import {createPFinalWatchthroughReviewTransport,inspectPFinalWatchthroughCapability} from "../../../build/tools/lib/p_actual_media_review.mjs";
import {createProductionCodexAdmissionServices} from "../../../build/tools/lib/p_codex_admission_services.mjs";

const root=process.cwd(),sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const routing=JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8")),policy=buildPipelinePolicy({routing});
const make=(relative,mediaType)=>({path:relative,sha256:sha(fs.readFileSync(path.join(root,relative))),mediaType});
const frames=[make("plan/orders/W524/frame-one.jpg","image/jpeg"),make("plan/orders/W524/frame-two.jpg","image/jpeg")],audio=make("plan/orders/W524/sample.wav","audio/wav");
const context={root,stageId:"P12",episode:"EP901",runId:"w525-probe",stageRunId:"w525-producer",policy,contextHash:sha("w525-probe-context"),runConfig:{inputHashes:{"build/config/llm_routing.json":`sha256:${sha(fs.readFileSync(path.join(root,"build/config/llm_routing.json")))}`}},services:{}};
Object.assign(context.services,createProductionCodexAdmissionServices({context}));
const packet={sampleId:"w525-fixture",frames,audio};
const sheet={episode:context.episode,finalSha256:sha("w525-probe-fixture"),samples:[{beat:packet.sampleId,narration:"The sample shows two colored rectangles.",intent:{visual_intent:"Two colored rectangles"},window:[0,2],frames:frames.map(frame=>({path:frame.path,sha256:frame.sha256})),audio}]};
const capability=inspectPFinalWatchthroughCapability({root,policy});let outcome;
try{const result=await createPFinalWatchthroughReviewTransport({context,services:context.services})({episodeId:context.episode,runId:context.runId,scope:"P12_FINAL_WATCHTHROUGH",packets:[packet],sheet,producerId:context.stageRunId,producerRequestId:context.stageRunId});outcome={status:"COMPLETE",verdicts:result.review.verdicts.map(row=>({beat:row.beat,verdict:row.verdict,modalities:row.modalityVerdicts.map(part=>({modality:part.authoredBy.modality,verdict:part.verdict}))})),observedMediaHashes:result.observedMediaHashes};}
catch(error){outcome={status:"DEFERRED",code:error.code||"TRANSPORT_FAILURE",capabilityCode:error.capabilityCode||null,reason:String(error.message).slice(0,240)};}
const report={schemaVersion:1,probe:"W525-bound-watchthrough",networkCostUsd:0,frames:frames.map(({path,sha256})=>({path,sha256})),audio:{path:audio.path,sha256:audio.sha256},capability,outcome,observedAt:new Date().toISOString()};
fs.writeFileSync(path.join(root,"plan/orders/W525/live_probe.json"),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({capability:capability.code,outcome}));
