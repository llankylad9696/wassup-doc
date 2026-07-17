#!/usr/bin/env node
import {spawn} from "node:child_process";
import crypto from "node:crypto";
import {beginStage,readStageJournal} from "./lib/stage_journal.mjs";

const args=process.argv.slice(2),separator=args.indexOf("--");
if (separator < 1) throw new Error("Usage: stage_runner.mjs <stage> [--next text] [--evidence path] -- <command> [args...]");
const meta=args.slice(0,separator),childArgv=args.slice(separator+1),stage=meta[0];
const values=flag=>meta.flatMap((value,index)=>value===flag ? [meta[index+1]] : []).filter(Boolean);
const next=values("--next").at(-1) || "Read build/STAGE_STATUS.md and continue the next incomplete pipeline stage.";
const evidence=values("--evidence");
if (!childArgv.length) throw new Error("No child command supplied");
const notify=(message)=>{try{const text=`TQP ${stage}: ${message}`;const child=spawn("msg.exe",["*",text],{windowsHide:true,stdio:"ignore",detached:true});child.unref();}catch{}}
const internalToken=crypto.randomBytes(32).toString("hex"),internalTokenHash=crypto.createHash("sha256").update(internalToken).digest("hex");
const tracker=beginStage(stage,{next,command:childArgv,details:{internalTokenHash}});
notify("started");
const child=spawn(childArgv[0],childArgv.slice(1),{cwd:process.cwd(),stdio:"inherit",shell:false,env:{...process.env,PARENT_STAGE_RUN_ID:tracker.runId,STAGE_RUN_ID:tracker.runId,PIPELINE_INTERNAL_TOKEN:internalToken}});
const heartbeat=setInterval(()=>tracker.heartbeat("child process still running"),15000);
const stop=signal=>{ try { child.kill(signal); } catch {} tracker.interrupt(`received ${signal}`); };
process.once("SIGINT",()=>stop("SIGINT")); process.once("SIGTERM",()=>stop("SIGTERM"));
child.once("error",error=>{ clearInterval(heartbeat); tracker.fail(error); notify(`failed: ${error.message}`); process.exitCode=1; });
child.once("close",code=>{ clearInterval(heartbeat); const journal=readStageJournal(),terminalReset=code===0&&journal.lastCompleted?.stage==="accepted-final-reset"&&!journal.active?.[tracker.runId];if(terminalReset){notify("completed");process.exitCode=0;return;}if (code===0){tracker.complete({evidence,summary:`command exited 0`});notify("completed");} else {tracker.fail(`command exited ${code}`);notify(`failed with exit ${code}`);} process.exitCode=code ?? 1; });
