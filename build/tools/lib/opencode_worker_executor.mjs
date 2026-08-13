import { spawnSync } from "node:child_process";
import { observeProviderResponse } from "./provider_rate_limits.mjs";

export const sanitizeSerialized = value => {
  if (Array.isArray(value)) return value.map(sanitizeSerialized);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)/i.test(k) ? k : k, /(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)/i.test(k) ? "[REDACTED]" : sanitizeSerialized(v)]));
  if (typeof value !== "string") return value;
  return value.replace(/(api[_-]?key|authorization|cookie|access[_-]?token|password|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi, "$1=[REDACTED]").replace(/Bearer\s+[^\s,;}]*/gi, "Bearer [REDACTED]");
};
const scrub = value => String(sanitizeSerialized(String(value ?? "")));

export function parseOpenCodeEventStream(stdout, stderr = "") {
  const events=[];
  for(const line of String(stdout||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)) {
    let event; try { event=JSON.parse(line); } catch { throw new Error("malformed OpenCode JSON event stream"); }
    events.push(event);
  }
  const rate=events.find(e=>e.status===429 || e.statusCode===429 || e.error?.status===429 || e.error?.statusCode===429 || ((e.type === "error" || e.event === "error") && /rate.?limit|quota/i.test(JSON.stringify(e))));
  if(rate) { const error=new Error("OpenCode provider rate limit"); error.status=429; error.body=rate; error.observation=observeProviderResponse({provider:"opencode-go",status:429,body:rate,headers:rate.headers||{}}); throw error; }
  const final=events.filter(e=>!/(progress|delta|started|thinking|tool)/i.test(String(e.type||e.event||"")) && (e.final === true || e.type === "assistant" || e.type === "output" || e.role === "assistant" || e.event === "assistant" || e.event === "message")).reverse().find(e=>e.content!=null || e.output!=null || e.message?.content!=null || e.data?.content!=null);
  if(!final) throw new Error("OpenCode event stream has no final assistant output");
  const value=final.output ?? final.content ?? final.message?.content ?? final.data?.content;
  if (value == null || value === "") throw new Error("OpenCode event stream has no final assistant output");
  return {value, events:events.length};
}

export function executeOpenCodeWorker({model, prompt, cwd, runner=spawnSync, executable="opencode", extraArgs=[]}={}) {
  const result=runner(executable,["run","--model",model,"--format","json",prompt,...extraArgs],{cwd,encoding:"utf8",windowsHide:true,shell:false});
  if(result?.status!==0) { const raw=scrub(result?.stderr||result?.error?.message||"OpenCode execution failed"), error=new Error(raw); error.status=result?.status; if(result?.status===429 || /rate.?limit|quota/i.test(raw)) { error.status=429; error.observation=observeProviderResponse({provider:"opencode-go",status:429,headers:{},body:{message:raw}}); } if(/401|403|permission|auth/i.test(error.message)) error.retryable=false; throw error; }
  try { return parseOpenCodeEventStream(result.stdout,result.stderr); } catch(error) { error.message=scrub(error.message); throw error; }
}
