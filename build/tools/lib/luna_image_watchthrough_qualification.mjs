import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {resolveCodexLauncher} from "./autopilot_supervisor.mjs";
import {selectCodexAccounts} from "./codex_text_client.mjs";
import {codexAccountHome} from "./codex_accounts.mjs";
import {routeImplementationIdentity} from "./route_implementation_identity.mjs";

const RELATIVE="build/qualification/luna_image_watchthrough_v1.json";
const FRAMES=["plan/orders/W524/frame-one.jpg","plan/orders/W524/frame-two.jpg"];
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==="object"&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const imageFile=(root,relative)=>{const base=path.resolve(root),file=path.resolve(base,relative);if(!file.startsWith(`${base}${path.sep}`))throw new Error("image qualification path escapes root");const bytes=fs.readFileSync(file);if(bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)throw new Error("image qualification requires JPEG bytes");return {file,sha256:sha(bytes),byteLength:bytes.length};};
export const lunaImageWatchthroughImplementationHashes=root=>routeImplementationIdentity(root,{
 "build/tools/lib/luna_image_watchthrough_qualification.mjs":{seeds:["qualifyLunaImageWatchthrough","invoke"]},
 "build/tools/lib/codex_bounded_response.mjs":{seeds:["createBoundedRequest","validateBoundedWireResponse","validateBoundedCompletion"]},
 "build/tools/lib/codex_text_client.mjs":{seeds:["callCodexText","selectCodexAccounts"]},
 "build/tools/lib/p_codex_admission_services.mjs":{seeds:["createProductionCodexAdmissionServices"]},
 "build/tools/lib/p_luna_routes.mjs":{seeds:["runLunaCompletion","admitLunaOutputBudget","validateLunaReceipt"]},
 "build/tools/lib/p_actual_media_review.mjs":{seeds:["inspectPFinalWatchthroughCapability","FRAME_RESPONSE_SCHEMA","imagePrompt","currentWatchMedia","validImageCache","readWatchCache","writeWatchCache","watchHash"],watchthroughImagePhase:true}
});
const implementationHashes=lunaImageWatchthroughImplementationHashes;
export function inspectLunaImageWatchthroughQualification({root=process.cwd()}={}){
 try{
  const record=JSON.parse(fs.readFileSync(path.join(root,RELATIVE),"utf8")),{evidenceHash,...body}=record;
  if(record.status==="DEFERRED"&&sha(canonical(body))===evidenceHash)return {status:"FAIL",code:"IMAGE_QUALIFICATION_DEFERRED",detail:record.code||"AUTH_UNAVAILABLE"};
  if(record.schemaVersion!==1||record.status!=="QUALIFIED"||record.source!=="live"||record.model!=="gpt-6-luna"||record.reasoningEffort!=="high"||sha(canonical(body))!==evidenceHash||canonical(record.implementationHashes)!==canonical(implementationHashes(root))||Date.parse(record.expiresAt)<=Date.now()||!Array.isArray(record.images)||record.images.length!==2||!Array.isArray(record.cases)||record.cases.length!==2||record.cases.some(row=>row.pass!==true||!row.probeId||!row.responseSha256||sha(row.answer||"")!==row.responseSha256)||record.cases[0].answer?.toLowerCase().includes("blue")!==true||record.cases[0].answer?.toLowerCase().includes("magenta")!==true||record.cases[1].answer?.toLowerCase().includes("false")!==true)return {status:"FAIL",code:"IMAGE_QUALIFICATION_INVALID"};
  for(let i=0;i<2;i++){const actual=imageFile(root,FRAMES[i]),saved=record.images[i];if(saved.path!==FRAMES[i]||saved.sha256!==actual.sha256||saved.byteLength!==actual.byteLength)return {status:"FAIL",code:"IMAGE_QUALIFICATION_STALE"};}
  return {status:"PASS",code:"QUALIFIED",fingerprint:evidenceHash};
 }catch{return {status:"FAIL",code:"IMAGE_QUALIFICATION_MISSING"};}
}
function invoke({root,account,prompt,images}){return new Promise((resolve,reject)=>{
 const args=["exec","-m","gpt-6-luna","-s","read-only","-c","approval_policy=\"never\"","-c","model_reasoning_effort=\"high\"","--image",images.map(row=>row.file).join(","),"-"];
 // Same launcher resolution as the production Luna client (CODEX_CLI_PATH / pinned CLI), so this qualifies the production path.
 const launcher=resolveCodexLauncher();if(!launcher?.runnable)return reject(Object.assign(new Error(launcher?.error||"Codex CLI launcher unavailable"),{code:"AUTH_UNAVAILABLE"}));
 const child=spawn(launcher.executable,[...launcher.prefixArgs,...args],{cwd:root,env:{...process.env,CODEX_HOME:codexAccountHome(account.id)},shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});let stdout="",stderr="";
 child.stdout.on("data",chunk=>{stdout+=chunk.toString();if(stdout.length>100000)child.kill();});child.stderr.on("data",chunk=>{stderr+=chunk.toString();if(stderr.length>100000)child.kill();});child.on("error",reject);child.on("close",code=>code===0?resolve({answer:stdout.trim(),stderr:stderr.slice(0,4000)}):reject(Object.assign(new Error(stderr.slice(0,500)||`Codex exited ${code}`),{code})));child.stdin.end(prompt);
 });}
export async function qualifyLunaImageWatchthrough({root=process.cwd()}={}){
 const images=FRAMES.map(relative=>({path:relative,...imageFile(root,relative)}));const accounts=await selectCodexAccounts({root});if(!accounts.length)throw new Error("no authenticated Codex subscription account is available");
 const cases=[];for(const [id,prompt,check] of [["description","Describe the actual colors of image one and image two in one sentence. Do not infer from filenames.",answer=>/blue/i.test(answer)&&/magenta/i.test(answer)],["mismatch","Are the attached images red and green respectively? Answer TRUE or FALSE and name their actual colors.",answer=>/false/i.test(answer)&&/blue/i.test(answer)&&/magenta/i.test(answer)]]){
  const result=await invoke({root,account:accounts[0],prompt,images});const pass=check(result.answer);cases.push({id,promptSha256:sha(prompt),answer:result.answer,probeId:`w525-${id}-${crypto.randomUUID()}`,cliSessionId:null,responseSha256:sha(result.answer),pass});if(!pass)throw new Error(`Luna image qualification ${id} failed`);
 }
 const record={schemaVersion:1,status:"QUALIFIED",source:"live",model:"gpt-6-luna",reasoningEffort:"high",accountId:accounts[0].id,implementationHashes:implementationHashes(root),images:images.map(({path,sha256,byteLength})=>({path,sha256,byteLength})),cases,createdAt:new Date().toISOString(),expiresAt:"2026-12-31T00:00:00.000Z"};record.evidenceHash=sha(canonical(record));fs.mkdirSync(path.dirname(path.join(root,RELATIVE)),{recursive:true});fs.writeFileSync(path.join(root,RELATIVE),JSON.stringify(record,null,2)+"\n");return {status:"QUALIFIED",qualificationPath:RELATIVE,evidenceHash:record.evidenceHash};
}
export function recordLunaImageQualificationDefer({root=process.cwd(),code}={}){
 if(inspectLunaImageWatchthroughQualification({root}).status==="PASS")return JSON.parse(fs.readFileSync(path.join(root,RELATIVE),"utf8"));
 const record={schemaVersion:1,status:"DEFERRED",source:"sandbox-probe",model:"gpt-6-luna",reasoningEffort:"high",images:FRAMES.map(relative=>{const {sha256,byteLength}=imageFile(root,relative);return {path:relative,sha256,byteLength};}),code:String(code||"AUTH_UNAVAILABLE").slice(0,80),observedAt:new Date().toISOString()};record.evidenceHash=sha(canonical(record));fs.mkdirSync(path.dirname(path.join(root,RELATIVE)),{recursive:true});fs.writeFileSync(path.join(root,RELATIVE),JSON.stringify(record,null,2)+"\n");return record;
}
