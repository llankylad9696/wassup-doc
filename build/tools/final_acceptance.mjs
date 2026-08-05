#!/usr/bin/env node
// Two separate interactive user confirmations are mandatory before episode cleanup.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {beginStage} from "./lib/stage_journal.mjs";

verifyGateIntegrity("final_acceptance.mjs");
const ROOT=process.cwd(),args=process.argv.slice(2),EP=(args.find(value=>/^EP\d{3}$/i.test(value))||"").toUpperCase();
const MARK=args.includes("--mark-pass"),RESET=args.includes("--reset"),CANCEL=args.includes("--cancel"),get=flag=>{const i=args.indexOf(flag);return i>=0?String(args[i+1]||""):"";};
const PENDING=path.join(ROOT,"build","final_acceptance_pending.json"),LEDGER=path.join(ROOT,"build","final_acceptance_ledger.jsonl"),TEMP=path.join(ROOT,"build","reset_plan_preview.json"),RESET_AUTH=path.join(ROOT,"build","reset_authorization.json");
const GATE_MANIFEST=path.join(ROOT,"build","gate_manifest.json"),FIRST="FINAL RENDER PASSES",SECOND="FINAL ACCEPTED - RESET WORKSPACE";
const fail=message=>{console.error(`FINAL ACCEPTANCE REFUSED: ${message}`);process.exit(1);};
if(!EP||Number(MARK)+Number(RESET)+Number(CANCEL)!==1)fail("choose exactly one phase: EPxxx --mark-pass, --reset, or --cancel");
if(String(process.env.PRODUCTION_AGENT||"").toLowerCase()!=="user"||process.stdin.isTTY!==true||process.stdout.isTTY!==true)fail("every acceptance phase is user-terminal-only and requires an interactive terminal with PRODUCTION_AGENT=user");
const terminalMarker=String(process.env.PIPELINE_USER_SESSION||process.env.WT_SESSION||process.env.TERM_SESSION_ID||"").trim();
if(terminalMarker.length<8)fail("set a stable PIPELINE_USER_SESSION value in this terminal before the first confirmation and keep the same terminal for the second");

const finalFile=path.join(ROOT,"videos",EP,`${EP}_FINAL.mp4`),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),shaText=value=>crypto.createHash("sha256").update(String(value)).digest("hex");
const atomic=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);};
const terminalBindingHash=shaText(`${terminalMarker}|${process.env.USERNAME||""}|${process.platform}`);
const gateManifestSha256=()=>{if(!fs.existsSync(GATE_MANIFEST))fail("gate manifest missing");return sha(GATE_MANIFEST);};
const ffprobeCandidates=[process.env.FFPROBE_PATH,path.join(ROOT,"node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe"),path.join(ROOT,"..","node_modules","ffprobe-static","bin","win32","x64","ffprobe.exe"),path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ffprobe.exe")].filter(Boolean);
const FFPROBE=ffprobeCandidates.find(candidate=>fs.existsSync(candidate))||"ffprobe";
const inspectFinal=()=>{if(!fs.existsSync(finalFile))fail(`missing exact final ${path.relative(ROOT,finalFile)}`);const stat=fs.statSync(finalFile);if(stat.size<1_000_000)fail("final is implausibly small");const probe=spawnSync(FFPROBE,["-v","error","-show_entries","format=duration","-of","json",finalFile],{encoding:"utf8",windowsHide:true,shell:false});let duration=0;try{duration=Number(JSON.parse(probe.stdout).format?.duration||0);}catch{}if(probe.status!==0||!(duration>0))fail("ffprobe could not validate a positive playable duration");return {path:path.relative(ROOT,finalFile),sha256:sha(finalFile),bytes:stat.size,durationSeconds:duration};};
const inspectRun=()=>{const file=path.join(ROOT,"build","RUN_SUMMARY.md");if(!fs.existsSync(file))fail("build/RUN_SUMMARY.md is missing");const text=fs.readFileSync(file,"utf8");for(const stage of ["SLICE","AUDIT","RENDER","VISUALQA","CONCAT","YTMETA"])if(!new RegExp(`##\\s+${stage}[^\\n]*PASS`,"i").test(text))fail(`${stage} is not PASS in RUN_SUMMARY.md`);if(/STOPPED EARLY|##\s+\w+[^\n]*FAIL/i.test(text))fail("run summary contains a failure or early stop");return {path:"build/RUN_SUMMARY.md",sha256:sha(file)};};
const normalized=plan=>({episode:plan.episode,protectedFinal:plan.protectedFinal,noArchive:plan.noArchive,items:[...(plan.items||[])].map(({path,reason,bytes})=>({path,reason,bytes})).sort((a,b)=>a.path.localeCompare(b.path))}),planHash=plan=>shaText(JSON.stringify(normalized(plan)));

function spawnReset(resetArgs,{authorizationToken="",authorizationDocument=null,terminalReset=false}={}){
  const capability=crypto.randomBytes(32).toString("hex"),tracker=beginStage(terminalReset?"final-acceptance-reset":"final-acceptance-preview",{episode:EP,next:terminalReset?"workspace idle; declare mode for the next episode":"await the separate user confirmation",command:[process.execPath,path.join(ROOT,"build","tools","reset_episode.mjs"),...resetArgs],details:{internalTokenHash:shaText(capability)}});
  if(authorizationDocument)atomic(RESET_AUTH,{...authorizationDocument,stageRunId:tracker.runId});
  const result=spawnSync(process.execPath,[path.join(ROOT,"build","tools","reset_episode.mjs"),...resetArgs],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,STAGE_RUN_ID:tracker.runId,PIPELINE_INTERNAL_TOKEN:capability,PIPELINE_RESET_TOKEN:authorizationToken}});
  if(result.status!==0){tracker.fail((result.stderr||result.stdout||"reset child failed").trim());return result;}
  // reset_episode.mjs (the spawned child) never completes this stage itself -- it has no code path
  // that touches the stage journal -- so a terminalReset that left completion to the child kept the
  // stage open forever, even on a fully successful destructive reset. final_acceptance.mjs is the
  // one process that actually knows the final outcome here; complete it directly in both cases.
  tracker.complete({evidence:[TEMP],summary:terminalReset?"episode workspace permanently reset after both user confirmations":"cleanup preview produced by the guarded reset tool"});
  return result;
}
// An item is dangerous to the protected final not only when it names the exact final path, but
// also when it names a directory that CONTAINS the final (e.g. the episode directory itself) --
// deleting that directory deletes the final along with it even though no item literally equals
// the final's path. Reject both shapes.
const finalResolved=path.resolve(finalFile);
const itemThreatensFinal=item=>{const itemResolved=path.resolve(ROOT,item.path);return itemResolved===finalResolved||finalResolved===itemResolved||finalResolved.startsWith(`${itemResolved}${path.sep}`);};
const preview=()=>{fs.rmSync(TEMP,{force:true});const result=spawnReset([EP,"--dry","--quiet",`--json-plan=${path.relative(ROOT,TEMP)}`]);if(result.status!==0||!fs.existsSync(TEMP))fail(`cleanup preview failed: ${(result.stderr||result.stdout||"").trim()}`);const plan=JSON.parse(fs.readFileSync(TEMP,"utf8"));fs.rmSync(TEMP,{force:true});if(plan.protectedFinal!==path.relative(ROOT,finalFile)||plan.noArchive!==true||(plan.items||[]).some(itemThreatensFinal))fail("cleanup plan does not protect only the exact final without an archive");return plan;};

if(CANCEL){fs.rmSync(PENDING,{force:true});console.log(`Acceptance reset cancelled for ${EP}; no files were removed.`);process.exit(0);}
if(MARK){
  if(get("--confirmation")!==FIRST)fail(`first confirmation must exactly equal: ${FIRST}`);
  if(fs.existsSync(PENDING))fail("an acceptance is already pending; cancel it explicitly first");
  const final=inspectFinal(),runSummary=inspectRun(),plan=preview(),challenge=crypto.randomBytes(12).toString("base64url");
  const pending={schemaVersion:2,episode:EP,phase:"awaiting-second-user-confirmation",createdAt:new Date().toISOString(),createdAtMs:Date.now(),createdBy:"user",firstConfirmation:FIRST,terminalBindingHash,challengeHash:shaText(challenge),gateManifestSha256:gateManifestSha256(),final,runSummary,cleanup:{hash:planHash(plan),itemCount:plan.itemCount,directFileBytes:plan.directFileBytes,noArchive:true}};
  atomic(PENDING,pending);
  console.log(`FIRST CONFIRMATION RECORDED. Cleanup would remove ${plan.itemCount} items and at least ${(plan.directFileBytes/1e9).toFixed(2)} GB. No archive will be kept.`);
  console.log("ASK USER NOW: Are you sure the final is accepted and I can reset the workspace? This permanently deletes all episode media and artifacts, leaving only the final MP4.");
  console.log(`SECOND-PHASE CHALLENGE (shown once): ${challenge}`);
  console.log(`After a separate user reply, use the exact confirmation "${SECOND}" and the challenge above.`);
  process.exit(0);
}

if(!fs.existsSync(PENDING))fail("no first confirmation is pending");
const pending=JSON.parse(fs.readFileSync(PENDING,"utf8"));
if(pending.schemaVersion!==2||pending.episode!==EP||pending.phase!=="awaiting-second-user-confirmation")fail("pending episode or phase does not match");
if(pending.terminalBindingHash!==terminalBindingHash)fail("second confirmation must come from the same bound interactive terminal session");
if(shaText(get("--challenge"))!==pending.challengeHash)fail("second-phase challenge is missing or incorrect");
if(get("--confirmation")!==SECOND)fail(`second confirmation must exactly equal: ${SECOND}`);
if(Date.now()-pending.createdAtMs<2000)fail("second confirmation must be a later, separate interaction");
if(gateManifestSha256()!==pending.gateManifestSha256)fail("gate manifest changed after first confirmation; restart acceptance");
const final=inspectFinal(),runSummary=inspectRun();
if(final.sha256!==pending.final.sha256||final.bytes!==pending.final.bytes||final.durationSeconds!==pending.final.durationSeconds)fail("final changed after first confirmation; restart acceptance");
if(runSummary.sha256!==pending.runSummary.sha256)fail("run summary changed after first confirmation; restart acceptance");
const plan=preview();
if(planHash(plan)!==pending.cleanup.hash)fail("cleanup scope changed after first confirmation; restart acceptance");

const resetToken=crypto.randomBytes(32).toString("hex"),authorization={
  schemaVersion:2,
  episode:EP,
  purpose:"accepted-final-no-archive-reset",
  tokenHash:shaText(resetToken),
  issuedAt:new Date().toISOString(),
  expiresAtMs:Date.now()+30_000,
  pendingSha256:sha(PENDING),
  finalSha256:final.sha256,
  cleanupPlanHash:pending.cleanup.hash,
  terminalBindingHash,
};
fs.rmSync(RESET_AUTH,{force:true});
const result=spawnReset([EP,"--quiet"],{authorizationToken:resetToken,authorizationDocument:authorization,terminalReset:true});
fs.rmSync(RESET_AUTH,{force:true});
if(result.status!==0)fail(`reset failed: ${(result.stderr||result.stdout||"").trim()}`);
fs.appendFileSync(LEDGER,`${JSON.stringify({schemaVersion:2,episode:EP,acceptedAt:new Date().toISOString(),acceptedBy:"user",final,firstConfirmationAt:pending.createdAt,gateManifestSha256:pending.gateManifestSha256,cleanup:{...pending.cleanup,completed:true,noArchive:true}})}\n`);
fs.rmSync(PENDING,{force:true});
console.log(`FINAL ACCEPTED AND WORKSPACE RESET: ${EP}. Only ${final.path} remains from the episode; no local archive was created.`);
