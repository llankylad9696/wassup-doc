import fs from "node:fs";
import path from "node:path";
import {runLlmTask, reserveCreativeCall, episodeSpendTotal} from "./llm_client.mjs";

const FREE_PROVIDERS=new Set(["claude-local","codex-subscription","agent-space","gemini"]);
function taskSpec(root,name){const routes=JSON.parse(fs.readFileSync(path.join(root,"build","config","llm_routing.json"),"utf8"));const spec=routes.tasks?.[name];if(!spec)throw new Error(`P route is not configured: ${name}`);if(!FREE_PROVIDERS.has(spec.provider)||/astra|sol/i.test(spec.model||""))throw new Error(`paid or disallowed route blocked before dispatch: ${name}`);if(spec.provider==="gemini"&&spec.mayAccept!==false)throw new Error("sensor routes must declare mayAccept:false");return spec;}
export function createPRouteClients({context}={}) {
  if(!context?.root||!context?.episode||!context?.runId)throw new TypeError("P route clients require an active stage context");
  const allowed={opus:new Map([["p01-context-adjudicate","high"],["p05-adjudicate","high"],["p07-base-allocation","high"],["p07-overlay-resolution","high"],["p08-gap-resolution","high"],["p09-audio-selection","high"],["p12-creative-acceptance","high"]]),luna:new Map([["p01-context-extract","medium"],["p05-relevance","medium"],["p07-independent-review","high"],["p09-independent-review","high"],["p12-independent-review","high"]])};
  const make=(tier,defaultTask)=>({call:async(taskOrInput,input)=>{const task=typeof taskOrInput==="string"?taskOrInput:defaultTask;const body=typeof taskOrInput==="string"?input:taskOrInput;const effort=allowed[tier].get(task);if(!effort)throw new Error(`task ${task} is outside the ${tier} P client scope`);const spec=taskSpec(context.root,task);if(spec.reasoningEffort!==effort)throw new Error(`route effort mismatch for ${task}`);if(tier==="luna"&&spec.provider==="agent-space"&&(spec.model!=="gpt-6-luna"||spec.mayAccept!==false))throw new Error(`unqualified Luna overflow route blocked: ${task}`);const creativeCallBudget=spec.provider==="claude-local"?{maxCalls:20,runId:context.runId,episode:context.episode,taskName:task}:undefined;return runLlmTask(context.root,task,{...body,episode:context.episode,creativeCallBudget,routeProvenance:{requestedProvider:spec.provider,requestedModel:spec.model}});}});
  const opusClient=make("opus","p01-context-adjudicate");
  const lunaClient=make("luna","p01-context-extract");
  const opusBudget={maxCalls:20,reserve:(task)=>{const spec=taskSpec(context.root,task);if(spec.provider!=="claude-local")throw new Error("paid Opus route blocked");return reserveCreativeCall(context.root,{episode:context.episode,taskName:task,maxCalls:20,provider:spec.provider,model:spec.model,runId:context.runId});}};
  return Object.freeze({opusClient,lunaClient,opusBudget});
}
