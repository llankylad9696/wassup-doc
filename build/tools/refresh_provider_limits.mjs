#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {writeJson} from "./lib/files.mjs";

const sanitize=value=>{if(Array.isArray(value))return value.map(sanitize);if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/api[_-]?key|authorization|cookie|access[_-]?token|password|secret/i.test(k)?"[REDACTED]":sanitize(v)]));if(typeof value!=="string")return value;return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi,"$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi,"Bearer [REDACTED]");};
export function loadProviderLimitPolicy(root=process.cwd()){return JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_rate_limits.json"),"utf8"));}
export const providerRefreshAdapters={
  openai:async policy=>({provider:"openai",adapter:policy.providers.openai.adapter}),
  assemblyai:async policy=>({provider:"assemblyai",adapter:policy.providers.assemblyai.adapter}),
  gemini:async policy=>({provider:"gemini",adapter:policy.providers.gemini.adapter,dailyResetTimezone:policy.documented.gemini.dailyResetTimezone}),
  "opencode-go":async policy=>({provider:"opencode-go",adapter:policy.providers["opencode-go"].adapter,scope:policy.documented["opencode-go"].sharedScope}),
};
export async function refreshProviderLimits({root=process.cwd(),fetchCatalog,now=new Date(),adapters=providerRefreshAdapters}={}){const policy=loadProviderLimitPolicy(root),file=path.join(root,"build/runtime/provider_limits_catalog.json");try{const catalog=fetchCatalog?await fetchCatalog(policy):{schemaVersion:policy.schemaVersion,providers:await Promise.all(Object.entries(adapters).map(async([id,adapter])=>adapter(policy).then(x=>[id,x]))) .then(Object.fromEntries),source:"registered-provider-refresh-adapters"};const output=sanitize({...catalog,schemaVersion:policy.schemaVersion,refreshedAt:now.toISOString(),staleAfterSeconds:policy.staleAfterSeconds,stale:false});writeJson(file,output);return output;}catch(error){let previous={schemaVersion:policy.schemaVersion,providers:{}};try{previous=JSON.parse(fs.readFileSync(file,"utf8"));}catch{}previous.stale=true;previous.refreshError=sanitize(String(error?.message||error));writeJson(file,previous);return previous;}}
export function providerLimitsStatus({root=process.cwd(),now=new Date()}={}){const file=path.join(root,"build/runtime/provider_limits_catalog.json");try{const value=JSON.parse(fs.readFileSync(file,"utf8"));const stale=Boolean(value.stale)||Date.parse(value.refreshedAt||0)+Number(value.staleAfterSeconds||0)*1000<now.getTime();return sanitize({...value,stale});}catch{return{status:"unavailable",stale:true};}}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){if(process.argv.includes("--status"))console.log(JSON.stringify(providerLimitsStatus(),null,2));else refreshProviderLimits().then(x=>{console.log(JSON.stringify(x,null,2));process.exitCode=x.stale?1:0;});}
