#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { executeOpenCodeWorker } from "./lib/opencode_worker_executor.mjs";
import { loadModelCatalog, loadWorkerPolicy } from "./lib/model_worker_pool.mjs";

const root = process.cwd();
const policy = loadWorkerPolicy(root);
const catalog = loadModelCatalog(root);
const excluded = new Set([...(policy.routing?.excludedModels || []), ...(policy.routing?.dynamicPool?.excludedModels || [])]);
const models = (catalog.modelMetadata || []).filter(row => row?.id && row.apiStyle && Number(row.inputCost) === 0 && Number(row.outputCost) === 0 && !excluded.has(row.id) && row.capabilities?.includes("text"));
const prompt = "Return ONLY this exact JSON object and nothing else: {\"qualification\":\"opencode-go-worker-v1\",\"admissible\":true}. This is a non-production worker qualification probe. Do not mention credentials or hidden context.";
const result = {schemaVersion:1,provider:"opencode-go",catalogRef:{authoritative:catalog.authoritative===true,stale:catalog.stale===true,refreshedAt:catalog.refreshedAt||null},qualifiedAt:new Date().toISOString(),models:{}};
for (const row of models) {
  const item = {model:row.id,apiStyle:row.apiStyle,transport:"not-attempted",admissibility:"not-attempted",usage:null};
  try {
    const response = await executeOpenCodeWorker({root,model:row.id,metadata:row,prompt,maxTokens:128});
    item.transport = "success";
    const value = JSON.parse(String(response.value || "").trim());
    if (value?.qualification !== "opencode-go-worker-v1" || value?.admissible !== true) throw new Error("qualification response failed worker-json-v1");
    item.admissibility = "success";
    item.usage = response.usage && typeof response.usage === "object" ? {inputTokens:response.usage.prompt_tokens??response.usage.input_tokens??null,outputTokens:response.usage.completion_tokens??response.usage.output_tokens??null,totalTokens:response.usage.total_tokens??null} : null;
    item.status = "qualified";
  } catch (error) {
    item.status = "unqualified";
    item.errorClass = item.transport === "success" && item.admissibility === "not-attempted" ? "response-contract" : "transport";
    item.error = String(error?.message || error).replace(/(api[_-]?key|authorization|bearer|secret|token)[^\\s,;}]*/gi, "$1=[REDACTED]");
  }
  result.models[row.id] = item;
}
result.digest = crypto.createHash("sha256").update(JSON.stringify(result.models)).digest("hex");
const file = path.join(root, policy.qualificationFile || "build/runtime/opencode_go_qualification.json");
fs.mkdirSync(path.dirname(file), {recursive:true});
const temp = file + "." + process.pid + ".tmp";
fs.writeFileSync(temp, JSON.stringify(result, null, 2) + "\n");
fs.renameSync(temp, file);
console.log(JSON.stringify({provider:result.provider,catalogAuthoritative:result.catalogRef.authoritative,catalogStale:result.catalogRef.stale,models:Object.values(result.models).map(row=>({model:row.model,status:row.status,transport:row.transport,admissibility:row.admissibility}))}));
process.exitCode = Object.values(result.models).some(row => row.status === "qualified") ? 0 : 1;
