#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {loadEnv, credential} from "./lib/env.mjs";
import {readJson,writeJson,safeName,timestamp} from "./lib/files.mjs";
import {isTransparentImageArtifact} from "./lib/image_artifacts.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {assertApprovedImageRoute} from "./lib/generated_image_route_policy.mjs";

const ROOT=process.cwd();requireProductionReady(ROOT,"full");
const args=process.argv.slice(2),value=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:"";};
const packetFile=path.resolve(ROOT,value("--packet"));
if(!value("--packet")||!fs.existsSync(packetFile)) throw new Error("Usage: npm.cmd run image:generate:ai33 -- --packet build/image_prompts/EP001_b001.json");
const packet=readJson(packetFile);
assertApprovedImageRoute({profile: readJson(path.join(ROOT, "build", "config", "generated_image_profile.json")), routeId: packet.generationRoute, mode: "automatic"});
if(packet.generationRoute!=="ai33-api"||packet.modelFamily!=="gpt-image-2") throw new Error("Prompt packet is not approved for the AI33 GPT Image 2 route");
const client=createAi33Client(ROOT),env=loadEnv(ROOT);

function modelRecords(value,output=[]){
  if(Array.isArray(value)) for(const item of value) modelRecords(item,output);
  else if(value&&typeof value==="object"){
    const id=value.model_id||value.modelId||value.id;
    const name=value.name||value.display_name||value.title||"";
    if(id) output.push({id:String(id),name:String(name)});
    for(const child of Object.values(value)) if(child&&typeof child==="object") modelRecords(child,output);
  }
  return output;
}

let modelId=credential(env,"AI33_GPT_IMAGE_MODEL_ID");
if(!modelId){
  const models=modelRecords(await client.get("/v1i/models"));
  const matches=models.filter(model=>/gpt[^a-z0-9]*image[^a-z0-9]*2|gpt.?2.*image|image.*gpt.?2/i.test(`${model.id} ${model.name}`));
  const uniqueIds=[...new Set(matches.map(model=>model.id))];
  if(uniqueIds.length!==1) throw new Error(`AI33 /v1i/models returned no unambiguous GPT Image 2 model (matched ${uniqueIds.length}: ${uniqueIds.join(", ")||"none"}). Run npm run credentials and enter the exact model id. Available model ids: ${models.map(model=>model.id).slice(0,30).join(", ")}`);
  modelId=uniqueIds[0];
}
// Frame geometry is a channel-profile setting (generated_image_profile.json target -> packet.target,
// same source generate_image_pollinations.mjs reads); hardcoding 16:9 here forced every episode to
// landscape and made a shorts/portrait run require hand-editing this shared tool.
const target=packet.target||{};
if(!target.aspectRatio) throw new Error("Prompt packet has no target.aspectRatio — regenerate it with npm.cmd run image:prepare");
const modelParameters={aspect_ratio:String(target.aspectRatio),resolution:String(target.resolution||"4K")};
if(isTransparentImageArtifact(packet)) modelParameters.background="transparent";
const created=await client.postForm("/v1i/task/generate-image",{prompt:packet.prompt,model_id:modelId,generations_count:"1",model_parameters:modelParameters});
const completed=await client.poll(created,{timeoutMs:45*60*1000});
const urls=client.imageOutputUrls(completed.task);
if(!urls.length) throw new Error(`AI33 image task ${completed.taskId} completed without a downloadable image URL`);
const outDir=path.join(ROOT,"build","task_cache","generated_images");fs.mkdirSync(outDir,{recursive:true});
const ext=path.extname(new URL(urls[0]).pathname).slice(0,8)||".png";
const out=path.join(outDir,`${safeName(packet.episode)}_${safeName(packet.beatId)}${ext}`);
await client.download(urls[0],out);
const taskFile=`${out}.task.json`;writeJson(taskFile,{taskId:completed.taskId,modelId,generationRoute:"ai33-api",packet:path.relative(ROOT,packetFile),task:completed.task,createdAt:timestamp()});
console.log(`AI33 GPT Image 2 output: ${path.relative(ROOT,out)}`);
console.log(`NEXT: npm run image:register -- --file "${path.relative(ROOT,out)}" --packet "${path.relative(ROOT,packetFile)}"`);
