import fs from "node:fs";
import path from "node:path";
import {runLlmTask, reserveCreativeCall, episodeSpendTotal} from "./llm_client.mjs";

const FREE_PROVIDERS=new Set(["claude-local","codex-subscription","agent-space","gemini"]);
function taskSpec(root,name){const routes=JSON.parse(fs.readFileSync(path.join(root,"build","config","llm_routing.json"),"utf8"));const spec=routes.tasks?.[name];if(!spec)throw new Error(`P route is not configured: ${name}`);if(!FREE_PROVIDERS.has(spec.provider)||/astra|sol/i.test(spec.model||""))throw new Error(`paid or disallowed route blocked before dispatch: ${name}`);if(spec.provider==="gemini"&&spec.mayAccept!==false)throw new Error("sensor routes must declare mayAccept:false");return spec;}
export function createPRouteClients({context}={}) {
  if(!context?.root||!context?.episode||!context?.runId)throw new TypeError("P route clients require an active stage context");
  const allowed={opus:new Map([["p01-context-adjudicate","high"],["p05-adjudicate","high"],["p07-base-allocation","high"],["p07-overlay-resolution","high"],["p08-gap-resolution","high"],["p09-audio-selection","high"],["p12-creative-acceptance","high"]]),luna:new Map([["p01-context-extract","medium"],["p05-relevance","medium"],["p07-independent-review","high"],["p09-independent-review","high"],["p12-independent-review","high"]])};
  const make=(tier,defaultTask)=>{
    const call=async(taskOrInput,input)=>{const task=typeof taskOrInput==="string"?taskOrInput:defaultTask;const body=typeof taskOrInput==="string"?input:taskOrInput;const effort=allowed[tier].get(task);if(!effort)throw new Error(`task ${task} is outside the ${tier} P client scope`);const spec=taskSpec(context.root,task);if(spec.reasoningEffort!==effort)throw new Error(`route effort mismatch for ${task}`);if(tier==="luna"&&spec.provider==="agent-space"&&(spec.model!=="gpt-6-luna"||spec.mayAccept!==false))throw new Error(`unqualified Luna overflow route blocked: ${task}`);const creativeCallBudget=spec.provider==="claude-local"&&!body?.budgetReservation?{maxCalls:20,runId:context.runId,episode:context.episode,taskName:task}:undefined;return runLlmTask(context.root,task,{...body,episode:context.episode,creativeCallBudget,routeProvenance:{requestedProvider:spec.provider,requestedModel:spec.model}});};
    return {call,complete:async(request={})=>{
      if(!request||typeof request!=="object"||typeof request.task!=="string")throw new TypeError("complete request.task is required");
      const spec=taskSpec(context.root,request.task);
      const expectedEffort=allowed[tier].get(request.task);
      if(!expectedEffort)throw new Error(`task ${request.task} is outside the ${tier} P client scope`);
      if(request.model&&request.model!==spec.model||request.effort&&request.effort!==expectedEffort||request.reasoningEffort&&request.reasoningEffort!==expectedEffort)throw new Error(`complete request route identity differs from configured task ${request.task}`);
      if(typeof request.systemText!=="string"||!request.systemText.trim()||typeof request.userText!=="string"||!request.userText.trim()||request.jsonMode!==true)throw new TypeError("complete requires stable systemText, bound userText, and structured JSON mode");
      if(!Number.isInteger(request.requestedOutputTokens)||request.requestedOutputTokens<1||!Number.isInteger(spec.maxTokens)||request.requestedOutputTokens>spec.maxTokens)throw new RangeError(`complete output budget exceeds or omits the configured ceiling for ${request.task}`);
      const startedAt=new Date().toISOString();
      const raw=await call(request.task,{systemText:request.systemText,userText:request.userText,jsonMode:request.jsonMode===true,requestedOutputTokens:request.requestedOutputTokens,episode:context.episode,budgetReservation:request.budgetReservation,routeProvenance:{requestedProvider:spec.provider,requestedModel:spec.model}});
      const completedAt=new Date().toISOString();
      const authored=raw?.authoredBy||{};
      const envelope={text:raw?.text,provider:authored.actualResolvedProvider||authored.provider||raw?.provider||null,model:authored.actualResolvedModel||authored.model||raw?.model||null,sessionId:authored.sessionId||raw?.sessionId||null,requestId:authored.requestId||raw?.requestId||null,responseId:raw?.responseId||null,usage:raw?.usage??null,startedAt,completedAt};
      const transportStatus=raw?.errorClass||raw?.error?raw?.completionStatus||"failed":"complete";
      if(transportStatus==="complete"){
        const validTime=value=>typeof value==="string"&&Number.isFinite(Date.parse(value));
        if(typeof envelope.text!=="string"||typeof envelope.provider!=="string"||!envelope.provider.trim()||typeof envelope.model!=="string"||!envelope.model.trim()||typeof envelope.sessionId!=="string"||!envelope.sessionId.trim()||typeof envelope.requestId!=="string"||!envelope.requestId.trim()||typeof envelope.responseId!=="string"||!envelope.responseId.trim()||!envelope.usage||typeof envelope.usage!=="object"||Array.isArray(envelope.usage)||!validTime(envelope.startedAt)||!validTime(envelope.completedAt))throw Object.assign(new Error(`task ${request.task} returned an incomplete provider envelope`),{code:"PROVIDER_SHAPE_ERROR"});
      }
      return {...envelope,transportStatus,...(raw?.errorClass||raw?.error?{errorClass:raw.errorClass||"transport-failure",error:raw.error||null}:{})};
    }};
  };
  const opusClient=make("opus","p01-context-adjudicate");
  const lunaClient=make("luna","p01-context-extract");
  const opusBudget={maxCalls:20,estimatedUsd:0,reserve:(request)=>{const task=typeof request==="string"?request:request?.task;if(!task)throw new TypeError("reservation requires request.task");const spec=taskSpec(context.root,task);if(spec.provider!=="claude-local")throw new Error("paid Opus route blocked");return reserveCreativeCall(context.root,{episode:context.episode,taskName:task,maxCalls:20,provider:spec.provider,model:spec.model,runId:context.runId});}};
  return Object.freeze({opusClient,lunaClient,opusBudget});
}
