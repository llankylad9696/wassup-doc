#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createReasoningAdapter } from "./autopilot.mjs";
import {flagValue, readJson} from "./lib/files.mjs";

const args=process.argv.slice(2), value=name=>flagValue(args,name,null), root=process.cwd();
const input=value("--findings"), output=value("--output"), mode=value("--mode")||"plan";
if(!input||!output) throw new Error("episode_diagnosis_bridge requires --findings and --output");
const findings=readJson(input), workerPolicy=readJson(path.join(root,"build/config/worker_orchestration.json"));
const director=workerPolicy.director||{}, model="gpt-6-luna", packetJson=JSON.stringify(findings);
let result={schemaVersion:1,ok:true,mode,usedModel:null,selectedModels:[],packet:input,findings:[],recommendation:"No Codex subscription Luna executor was available; retain the existing isolated specialist path.",orchestration:{adapter:director.adapter||"codex-subscription",model:director.model||model,role:director.role||"supervisor-reasoning-worker",canonicalWriter:director.canonicalWriter===true,writesCanonicalCheckout:director.writesCanonicalCheckout===true,directRepairDefault:director.directRepairDefault===true,delegatesTo:director.delegatesTo||["gpt-6-luna-specialist","dynamic-opencode-catalog-workers"],freeOnly:director.freeOnly===true,preferZeroCost:director.preferZeroCost===true},degraded:true};
if(process.env.DIAGNOSIS_DISABLE_CODEX_SUBSCRIPTION!=="1"){
  const adapter=createReasoningAdapter({root});
  const taskResult=adapter.run({jobDir:path.join(os.tmpdir(),"episode-diagnosis-codex-subscription"),runId:`diagnosis-${mode}-${Date.now()}`,model:{model},allowedArtifacts:[],webSearch:"off",objective:"Review this isolated Build-1 evidence packet and return ONLY a JSON object with findings (array of concrete defects) and recommendation (bounded repair/review guidance). This packet is read-only; do not claim to have edited files or changed runtime state.",diagnosis:{mode,findings:JSON.parse(packetJson)}});
  if(taskResult.ok){
    try { const value=parseWorkerJson(taskResult.stdout); result={...result,...value,usedModel:model,selectedModels:[model],agreement:true,degraded:false}; }
    catch(error){ result={...result,ok:false,status:"invalid-worker-response",reason:error.message,degraded:true}; }
  } else result={...result,ok:false,status:taskResult.classification||"codex-subscription-unavailable",reason:taskResult.error||"Codex subscription Luna executor failed",degraded:true};
}
fs.writeFileSync(output,`${JSON.stringify(sanitize(result),null,2)}\n`);
function requireHash(file){return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}
function sanitize(value){if(Array.isArray(value))return value.map(sanitize);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/api[_-]?key|authorization|cookie|access[_-]?token|password|secret/i.test(k)?"[REDACTED]":sanitize(v)]));if(typeof value!=="string")return value;return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi,"$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi,"Bearer [REDACTED]");}

function parseWorkerJson(value){if(value&&typeof value==="object"&&!Array.isArray(value))return value;let parsed;try{parsed=JSON.parse(String(value||"").trim());}catch{throw new Error("Codex subscription Luna worker returned invalid JSON");}if(!parsed||typeof parsed!=="object"||Array.isArray(parsed)||!Array.isArray(parsed.findings)||typeof parsed.recommendation!=="string")throw new Error("Codex subscription Luna worker response does not match the required findings/recommendation object");return parsed;}
