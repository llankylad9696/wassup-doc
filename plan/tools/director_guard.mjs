#!/usr/bin/env node
// Director-facing checks. These validate evidence, not a person's judgement or intent.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL,fileURLToPath} from "node:url";
import {selectWatchJob,readWatchSnapshot,classifyWatchSnapshot} from "./watch_p_job.mjs";
import {maintenanceAttention} from "../../build/tools/lib/maintenance_digest.mjs";

const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
function git(root,args){const r=spawnSync("git",args,{cwd:root,encoding:"buffer",shell:false,windowsHide:true});if(r.status!==0)throw new Error(`git ${args[0]} failed: ${String(r.stderr).trim()}`);return r.stdout;}
function files(dir){return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>path.join(dir,x.name)):[];}
function fail(lines){return {ok:lines.length===0,lines};}
export function checkCrlf(root=process.cwd(),{gitRead=git,headRead=(cwd,name)=>spawnSync("git",["show",`HEAD:${name}`],{cwd,encoding:"buffer",shell:false,windowsHide:true})}={}){
  const names=gitRead(root,["diff","--cached","--name-only","--diff-filter=ACMR","-z"]).toString("utf8").split("\0").filter(Boolean),bad=[];
  for(const name of names){
    const head=headRead(root,name);
    if(head.status!==0)continue; // New files have no HEAD convention to preserve.
    const before=head.stdout;if(before.includes(0)||before.includes(Buffer.from("\r\n"))||!before.includes(10))continue;
    const staged=gitRead(root,["show",`:${name}`]);
    if(staged.includes(Buffer.from("\r\n")))bad.push(`${name}: staged CRLF changed HEAD's LF convention`);
  }
  return fail(bad);
}
export function checkHandoff(root=process.cwd(),{running=true,gitRead=git}={}){
  if(!running)return fail([]);
  const file=path.join(root,"plan/HANDOFF_CODEX_20261004.md"),lines=[];
  if(!fs.existsSync(file))return fail(["missing numbered handoff file"]);
  // Judge the highest-numbered UPDATE, whatever its header style; an undated newest header fails instead of falling back to an old one.
  const headers=[...fs.readFileSync(file,"utf8").matchAll(/^## UPDATE\s+(\d+)\b(.*)$/gm)];
  if(!headers.length)return fail(["missing dated numbered UPDATE in handoff"]);
  const newestHeader=headers.reduce((a,b)=>Number(b[1])>=Number(a[1])?b:a),stamp=newestHeader[2].match(/(\d{4}-\d\d-\d\d)\s+~?(\d\d:\d\d)/);
  if(!stamp)return fail([`UPDATE ${newestHeader[1]} header has no parseable date (YYYY-MM-DD HH:MM)`]);
  const last=[null,newestHeader[1],stamp[1],stamp[2]],updated=Date.parse(`${last[2]}T${last[3]}:00+02:00`)/1000;
  const newest=Number(gitRead(root,["log","-1","--format=%ct","--","build","plan/tools"]).toString().trim()||0);
  if(!Number.isFinite(updated)||updated<=newest)lines.push(`UPDATE ${last[1]} is older than newest build/ or plan/tools commit (${new Date(newest*1000).toISOString()}); append a numbered UPDATE with current state and next action`);
  return fail(lines);
}
export function checkMemory(memoryDir,registryFile=path.join(repoRoot,"build/config/rule_registry.json")){
  const ids=new Set(JSON.parse(fs.readFileSync(registryFile,"utf8")).rules.map(x=>x.id)),bad=[];
  if(!fs.existsSync(memoryDir)||!fs.statSync(memoryDir).isDirectory())return fail([`memory directory missing: ${memoryDir}`]);
  for(const file of files(memoryDir).filter(x=>/^(feedback|project)_[^/\\]+\.md$/i.test(path.basename(x)))){
    const body=fs.readFileSync(file,"utf8"),front=body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||"";
    // Keys may sit nested (indented) under metadata: in the current memory frontmatter format.
    if(/^\s*superseded:\s*true\s*$/im.test(front))continue;
    const id=front.match(/^\s*registry:\s*([a-z0-9][a-z0-9-]*)\s*$/im)?.[1];
    // A project memory (plan, not rule) may point at the repo document that holds it; a feedback memory is a rule and needs a registry row.
    const doc=!id&&/^project_/i.test(path.basename(file))?front.match(/^\s*repo:\s*(\S+)\s*$/im)?.[1]:null;
    if(doc){
      const target=path.resolve(repoRoot,doc),rel=path.relative(repoRoot,target);
      if(!rel||rel.startsWith("..")||path.isAbsolute(rel)||!fs.existsSync(target))bad.push(`${path.basename(file)}: repo: ${doc} is not an existing file in the repo`);
      continue;
    }
    if(!id)bad.push(`${path.basename(file)}: missing registry: <rule id> or superseded: true in frontmatter`);
    else if(!ids.has(id))bad.push(`${path.basename(file)}: unknown registry rule ${id}`);
  }
  return fail(bad);
}
export function checkWorkitems(root=process.cwd(),{now=Date.now(),ageMs=86400000}={}){
  const dir=path.join(root,"plan/orders/auto"),orders=path.join(root,"plan/orders"),bad=[];
  const linked=[];
  if(fs.existsSync(orders))for(const ent of fs.readdirSync(orders,{withFileTypes:true})){
    if(!ent.isDirectory()||ent.name==="auto")continue;
    for(const file of files(path.join(orders,ent.name)).filter(x=>x.endsWith(".md")))linked.push(fs.readFileSync(file,"utf8"));
  }
  for(const file of files(dir).filter(x=>x.endsWith(".md"))){
    const age=now-fs.statSync(file).mtimeMs;if(age<=ageMs)continue;
    const rel=path.relative(root,file).replaceAll("\\","/");
    if(!linked.some(text=>text.includes(rel)))bad.push(`${rel}: older than 24 h with no linked director order`);
  }
  return fail(bad);
}
// W744: open high maintenance findings that no director order names yet, and a digest the episode run stopped refreshing.
export function checkMaintenance(root=process.cwd(),options={}){return fail(maintenanceAttention(root,options));}
export async function checkWatch(root,logPath,{jobId=null,snapshotReader=readWatchSnapshot}={}){
  const selected=selectWatchJob({root,jobId}),snapshot=await snapshotReader({root:path.resolve(root),episode:selected.episode,job:selected.job});
  const expected=classifyWatchSnapshot(snapshot),lines=[];
  const records=fs.readFileSync(logPath,"utf8").split(/\r?\n/).map(line=>{try{return JSON.parse(line);}catch{return null;}}).filter(Boolean);
  const last=records.at(-1);
  if(!last||last.jobId!==selected.jobId)lines.push(`watch log is not bound to current job ${selected.jobId}`);
  if(["BLOCKED","FAILED"].includes(expected.kind)&&(!last||last.status!==expected.kind))lines.push(`current job ${selected.jobId} is ${expected.kind}; watcher log must surface ${expected.kind}`);
  if(!records.some(row=>row.jobId===selected.jobId))lines.push(`no watcher record reads current job ${selected.jobId}`);
  return fail([...new Set(lines)]);
}
function defaultMemory(root){
  const project=path.resolve(root).replace(/[\\/]\.worktrees[\\/][^\\/]+$/i,"");
  const slug=project.replace(/:/g,"-").replace(/[\\/]/g,"-").replace(/[^A-Za-z0-9-]+/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"");
  const base=path.join(os.homedir(),".claude","projects");
  if(fs.existsSync(base)){
    const found=fs.readdirSync(base,{withFileTypes:true}).find(x=>x.isDirectory()&&x.name.replace(/-+/g,"-").toLowerCase()===slug.toLowerCase());
    if(found)return path.join(base,found.name,"memory");
  }
  return path.join(base,slug,"memory");
}
export async function main(args=process.argv.slice(2),{root=process.cwd()}={}){
  const [command,...rest]=args;let result;
  try{
    if(command==="crlf")result=checkCrlf(rest[0]||root);
    else if(command==="handoff")result=checkHandoff(rest[0]||root);
    else if(command==="memory")result=checkMemory(rest[0]||defaultMemory(root));
    else if(command==="workitems")result=checkWorkitems(rest[0]||root);
    else if(command==="maintenance")result=checkMaintenance(rest[0]||root);
    else if(command==="watch"){
      if(rest.length<2)throw new Error("watch needs <channel-root> <watcher-log> [job-id]");
      result=await checkWatch(rest[0],rest[1],{jobId:rest[2]||null});
    }else throw new Error("usage: director_guard.mjs crlf|handoff|maintenance|memory|watch|workitems [arguments]");
  }catch(error){console.error(error.message);return 2;}
  for(const line of result.lines)console.error(line);
  if(result.ok)console.log(`${command}: OK`);
  return result.ok?0:1;
}
if(import.meta.url===pathToFileURL(process.argv[1]||"").href)main().then(code=>{process.exitCode=code;});
