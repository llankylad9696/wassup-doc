#!/usr/bin/env node
// Safe episode reset. Default keeps ONLY videos/<EP>/<EP>_FINAL.mp4 from the episode.
// Episode inputs, API downloads, generated media, review artifacts, renders, logs, and authoring
// state are removed. No local archive is created. There are no purge-final or keep-input modes.
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),EP=(args.find(value=>/^(?:EP|Ep)\d{3,4}$/.test(value))||"").toUpperCase();
verifyGateIntegrity("reset_episode.mjs");
const DRY=args.includes("--dry"),QUIET=args.includes("--quiet"),KEEP_INPUTS=false,PURGE_FINAL=false;
const planArg=args.find(value=>value.startsWith("--json-plan="));
const planFile=planArg?path.resolve(ROOT,planArg.slice("--json-plan=".length)):null;
const authIndex=args.indexOf("--authorization"),authorization=authIndex>=0?String(args[authIndex+1]||""):"";
const unknown=args.filter((value,index)=>!(/^(?:EP|Ep)\d{3,4}$/.test(value)||["--dry","--quiet","--authorization"].includes(value)||index===authIndex+1||value.startsWith("--json-plan=")));
if(!EP||unknown.length){console.error("usage: reset_episode.mjs EPxxx [--dry] [--quiet] [--json-plan=<path>] (destructive execution is acceptance-tool-only)");process.exit(2);}
const authFile=path.join(ROOT,"build","reset_authorization.json");
if(!DRY){
  let grant=null;try{grant=JSON.parse(fs.readFileSync(authFile,"utf8"));}catch{}
  if(!authorization||grant?.token!==authorization||grant?.episode!==EP||grant?.purpose!=="accepted-final-no-archive-reset"||Date.now()>Number(grant?.expiresAtMs||0)){console.error("RESET REFUSED: destructive reset requires a current one-use grant from final_acceptance.mjs after both user confirmations");process.exit(1);}
  fs.rmSync(authFile,{force:true});
}
const finalFile=path.join(ROOT,"videos",EP,`${EP}_FINAL.mp4`),removed=[],epKey=EP.toLowerCase();
const manifestRelatives=["assets/stock/stock_manifest.json","assets/archive/archive_manifest.json","assets/history/history_manifest.json","assets/library/library_manifest.json","assets/openmedia/openmedia_manifest.json","assets/sfx/sfx_manifest.json","assets/illus/ai_manifest.json"];
for(const relative of manifestRelatives){const file=path.join(ROOT,relative);if(!fs.existsSync(file))continue;let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`reset preflight: unreadable manifest ${relative}: ${error.message}`);}if(!Array.isArray(doc)&&!Array.isArray(doc.assets))throw new Error(`reset preflight: unsupported manifest shape ${relative}`);}
const inside=target=>{const value=path.resolve(target);if(value===path.resolve(ROOT)||!value.startsWith(`${path.resolve(ROOT)}${path.sep}`))throw new Error(`unsafe reset target: ${target}`);return value;};
const rm=(target,reason)=>{const value=inside(target);if(!fs.existsSync(value))return;if(!PURGE_FINAL&&path.resolve(value)===path.resolve(finalFile))throw new Error("reset attempted to remove the protected accepted final");const stat=fs.statSync(value);removed.push({path:path.relative(ROOT,value),reason,bytes:stat.isFile()?stat.size:0});if(!DRY)fs.rmSync(value,{recursive:true,force:true});};
const walkFiles=(dir,visit)=>{if(!fs.existsSync(dir))return;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const target=path.join(dir,entry.name);if(entry.isDirectory())walkFiles(target,visit);else if(entry.isFile())visit(target,entry);}};

// Capture current fetch-plan names before deleting build plans.
const pulledNames=new Set();
for(const file of fs.existsSync(path.join(ROOT,"build"))?fs.readdirSync(path.join(ROOT,"build")):[]){
  if(!/^(?:(?:stock|archive|openmedia|nasa|sfx)_plan.*|media_plan)\.json$/i.test(file))continue;
  let plan;try{plan=JSON.parse(fs.readFileSync(path.join(ROOT,"build",file),"utf8"));}catch(error){throw new Error(`reset preflight: unreadable media plan build/${file}: ${error.message}`);}
  for(const item of plan.items||[])if(item.name)pulledNames.add(String(item.name).toLowerCase());
}

// Root/source inputs.
const inputPattern=/^TH(_Converted)?\.(mp4|mp3|bak|wav|json)$|^TH_RECOVERED\.mp4$|^captions\.srt$|^transcript\.json$/i;
for(const entry of fs.readdirSync(ROOT,{withFileTypes:true})){
  if(!entry.isFile())continue;const target=path.join(ROOT,entry.name);
  if(inputPattern.test(entry.name)&&!KEEP_INPUTS)rm(target,"episode input");
  else if(new RegExp(`${EP}.*script|script.*${EP}`,"i").test(entry.name)&&/\.(md|txt|docx)$/i.test(entry.name)&&!KEEP_INPUTS)rm(target,"episode script");
  else if(entry.name.toLowerCase()===`nanobanana_prompts_${epKey}.md`||/\.(log|tmp)$/i.test(entry.name))rm(target,"episode prompt/log");
}
for(const entry of fs.existsSync(path.join(ROOT,"assets"))?fs.readdirSync(path.join(ROOT,"assets"),{withFileTypes:true}):[])if(entry.isFile()&&inputPattern.test(entry.name)&&!KEEP_INPUTS)rm(path.join(ROOT,"assets",entry.name),"episode input in assets");

// Episode directory: exact final only. Redo mode keeps reusable transcript build but purges final.
const epDir=path.join(ROOT,"videos",EP);
if(fs.existsSync(epDir))for(const entry of fs.readdirSync(epDir,{withFileTypes:true})){
  const target=path.join(epDir,entry.name);
  if(!PURGE_FINAL&&path.resolve(target)===path.resolve(finalFile))continue;
  if(KEEP_INPUTS&&entry.isDirectory()&&entry.name==="build")continue;
  rm(target,"episode render/input/packaging artifact");
}

// Review staging is per-current-episode and never survives reset.
for(const mediaRoot of ["assets/stock","assets/archive","assets/history","assets/openmedia","assets/nasa","assets/sfx","assets/illus"]){const dir=path.join(ROOT,mediaRoot);if(fs.existsSync(dir))for(const entry of fs.readdirSync(dir,{withFileTypes:true}))if(entry.isDirectory()&&/^_review/i.test(entry.name))rm(path.join(dir,entry.name),"episode candidate/review staging");}
rm(path.join(ROOT,"assets","nano"),"episode candidate/review staging");

// Remove all episode-fetched/generated media, including selected API outputs.
const mediaRoots=["assets/stock","assets/archive","assets/history","assets/openmedia","assets/illus","assets/cutouts","assets/sfx","assets/bgm"];
const deletedMediaNames=new Set();
for(const relative of mediaRoots){
  const dir=path.join(ROOT,relative);
  walkFiles(dir,target=>{const base=path.basename(target).toLowerCase(),stem=path.parse(base).name;if(base.startsWith(epKey)||pulledNames.has(stem)){deletedMediaNames.add(base);rm(target,"episode-fetched/generated media");}});
}

// Prune shared manifests/attribution rows that pointed at removed episode media.
if(!DRY){
  for(const relative of manifestRelatives){
    const file=path.join(ROOT,relative);if(!fs.existsSync(file))continue;
    let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`cannot safely prune unreadable manifest ${relative}: ${error.message}`);}
    const keep=row=>{const name=path.basename(String(row?.name||row?.file||"")).toLowerCase();return name&&!deletedMediaNames.has(name)&&!name.startsWith(epKey)&&!pulledNames.has(path.parse(name).name);};
    const next=Array.isArray(doc)?doc.filter(keep):Array.isArray(doc.assets)?{...doc,assets:doc.assets.filter(keep)}:null;if(next==null)throw new Error(`cannot safely prune unsupported manifest shape: ${relative}`);
    const temp=`${file}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(next,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);
  }
  const attribution=path.join(ROOT,"assets","stock","ATTRIBUTION.md");
  if(fs.existsSync(attribution)){const lines=fs.readFileSync(attribution,"utf8").split(/\r?\n/).filter(line=>![...deletedMediaNames].some(name=>line.toLowerCase().includes(name)));const temp=`${attribution}.${process.pid}.tmp`;fs.writeFileSync(temp,lines.join("\n"),{flag:"wx"});fs.renameSync(temp,attribution);}
}

// Per-episode build products. Tools/config and cross-episode lessons/ledger remain.
  const buildTargets=["data.mjs","media_plan.json","storyboard","storyboard_lock.json","storyboard_cycle_lock.json","storyboard_compiled.json","snap_report.json","media_preflight_pass.json","media_census.json","audit_pass.json","audit_contrast.json","audit_geometry.json","render_plan.json","semantic_qa_pass.json","visual_qa_pass.json","final_media_pass.json","youtube_meta_pass.json","RUN_SUMMARY.md","production_mode.json","gate_manifest.json","BLOCKED.md","snapshot_probe"];
for(const relative of buildTargets)rm(path.join(ROOT,"build",relative),"episode build state");
rm(path.join(ROOT,"build","semantic_qa",EP),"episode semantic frame evidence");
for(const entry of fs.existsSync(path.join(ROOT,"build"))?fs.readdirSync(path.join(ROOT,"build"),{withFileTypes:true}):[]){
  if(!entry.isFile())continue;const lower=entry.name.toLowerCase();
  if(lower.includes(epKey)||/\.log$/i.test(entry.name)||/\.pid$/i.test(entry.name)||/^RUN_LOG_/i.test(entry.name)||/^_gen_/i.test(entry.name)||/^(?:stock|archive|openmedia|nasa|sfx)_plan.*\.json$/i.test(entry.name)||/^stock-(?:apply|candidates|strips)/i.test(entry.name))rm(path.join(ROOT,"build",entry.name),"episode log/generated helper");
}
const archiveDir=path.join(ROOT,"build","_archive");
if(fs.existsSync(archiveDir))rm(archiveDir,"old local episode archive (archives forbidden)");

if(!DRY){
  const resetAt=new Date().toISOString(),journalFile=path.join(ROOT,"build","stage_journal.json"),statusFile=path.join(ROOT,"build","STAGE_STATUS.md");
  const journal={schemaVersion:1,project:path.basename(ROOT),episode:null,updatedAt:resetAt,lastCompleted:{stage:"accepted-final-reset",status:"completed",agent:process.env.PRODUCTION_AGENT||"user-shell",episode:EP,completedAt:resetAt,next:"declare production mode for the next episode"},active:{},history:[]};
  const journalTemp=`${journalFile}.${process.pid}.tmp`;fs.writeFileSync(journalTemp,`${JSON.stringify(journal,null,2)}\n`,{flag:"wx"});fs.renameSync(journalTemp,journalFile);
  const status=`# STAGE STATUS — ${path.basename(ROOT)}\nUpdated: ${resetAt}\n\n## Last completed\n- accepted-final-reset by ${process.env.PRODUCTION_AGENT||"user-shell"} at ${resetAt}\n- Next: declare production mode for the next episode\n\n## Active or interrupted work\n- none\n`;
  const statusTemp=`${statusFile}.${process.pid}.tmp`;fs.writeFileSync(statusTemp,status,{flag:"wx"});fs.renameSync(statusTemp,statusFile);
  const stateFile=path.join(ROOT,"PIPELINE_STATE.md");
  fs.writeFileSync(stateFile,`# PIPELINE_STATE — ${path.basename(ROOT)}\nLast updated: ${new Date().toISOString()}\n\n## Episode in flight: ${KEEP_INPUTS?`${EP} — redo inputs retained`:"idle — awaiting next episode"}\n\n## Live log (machine-appended)\n- [${new Date().toISOString()}] RESET [${process.env.PRODUCTION_AGENT||"user-shell"}]: ${EP} cleared; exact final ${PURGE_FINAL?"purged":"preserved"}; fetched/generated media removed; no local archive retained.\n`);
  const remaining=removed.filter(item=>fs.existsSync(path.resolve(ROOT,item.path)));if(remaining.length)throw new Error(`reset incomplete; ${remaining.length} planned artifact(s) remain`);
  const remainingEpisode=fs.existsSync(epDir)?fs.readdirSync(epDir).filter(name=>path.resolve(epDir,name)!==path.resolve(finalFile)):[];if(remainingEpisode.length)throw new Error(`reset incomplete; episode directory still contains: ${remainingEpisode.join(", ")}`);
  const statejs=path.join(path.dirname(fileURLToPath(import.meta.url)),"state.mjs");
  const stateResult=spawnSync(process.execPath,[statejs,"log",`episode ${EP} reset complete; fetched/generated media removed and no archive retained`,"--level","info"],{cwd:ROOT,stdio:"pipe",encoding:"utf8"});if(stateResult.status!==0)throw new Error(`reset state journal failed: ${(stateResult.stderr||stateResult.stdout||"").trim()}`);
}

const bytes=removed.reduce((sum,item)=>sum+item.bytes,0);
const plan={schemaVersion:1,episode:EP,dryRun:DRY,keepInputs:KEEP_INPUTS,purgeFinal:PURGE_FINAL,protectedFinal:!PURGE_FINAL?path.relative(ROOT,finalFile):null,itemCount:removed.length,directFileBytes:bytes,noArchive:true,items:removed};
if(planFile){inside(planFile);fs.mkdirSync(path.dirname(planFile),{recursive:true});fs.writeFileSync(planFile,`${JSON.stringify(plan,null,2)}\n`);}
console.log(`${DRY?"[DRY RUN] would remove":"removed"} ${removed.length} item(s), at least ${(bytes/1e9).toFixed(2)} GB of directly counted files; no archive created.`);
if(!QUIET)for(const item of removed)console.log(`  - ${item.path} (${item.reason})`);
if(!PURGE_FINAL)console.log(`PRESERVED FINAL ONLY: ${path.relative(ROOT,finalFile)}`);
console.log("Pipeline idle and ready for the next episode mode declaration.");
