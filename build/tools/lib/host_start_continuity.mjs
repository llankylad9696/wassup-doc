import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {classifyWindowsAutopilotWorkspaceAuthority,runWindowsStartupOperation, workspaceStartupId} from "../windows_autopilot_startup.mjs";
import {inspectAutopilotWatchFence} from "./autopilot_watch_fence.mjs";

export const HOST_START_ACCEPTANCE_KIND = "host-start-continuity-proof";
export const HOST_START_EVIDENCE_ROOT = path.join("build","runtime","host_start");
export const HOST_START_ACCEPTANCE_FILE = path.join("build","runtime","acceptance","build1-goal","host-start-continuity.json");
export const HOST_START_MAX_LOGON_DELAY_MS = 10 * 60 * 1000;
export const HOST_START_TASK_EVENT_LOG = "Microsoft-Windows-TaskScheduler/Operational";
export const HOST_START_LOGON_TRIGGER_EVENT_ID = 119;
export const HOST_START_PROCESS_EVENT_ID = 129;
export const HOST_START_CONTROL_PATHS = Object.freeze([
  "package.json",
  "production/EXECUTION_MAP.json",
  "production/SUPERVISOR_POLICY.json",
  "build/tools/stage_runner.mjs",
  "build/tools/autopilot.mjs",
  "build/tools/windows_autopilot_watch.ps1",
  "build/tools/windows_autopilot_startup.ps1",
  "build/tools/windows_autopilot_startup.mjs",
  "build/tools/host_start_continuity.mjs",
  "build/tools/lib/host_start_continuity.mjs",
  "build/tools/lib/autopilot_watch_fence.mjs",
]);

const safe=value=>String(value||"").replace(/[^A-Za-z0-9._-]/g,"_");
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const norm=value=>String(value||"").replaceAll("\\","/");
const readJson=file=>JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));
const atomic=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(value,null,2)}\n`);fs.renameSync(tmp,file);};
const git=(root,args)=>spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,...args],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
const taskPath=value=>`\\${String(value||"").replace(/^\\+/,"")}`.toLowerCase();
const guid=value=>String(value||"").trim().replace(/^\{|\}$/g,"").toLowerCase();
const GUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function validateAtLogOnTaskRunProvenance({taskName,launcherProcessId,launchedAt,triggerEvent,processEvent}={}){
  const failures=[], expectedTask=taskPath(taskName), launcherPid=Number(launcherProcessId), launchMs=Date.parse(launchedAt||"");
  if(Number(triggerEvent?.id)!==HOST_START_LOGON_TRIGGER_EVENT_ID) failures.push(`Task Scheduler trigger provenance is not Event ${HOST_START_LOGON_TRIGGER_EVENT_ID} (user logon)`);
  if(Number(processEvent?.id)!==HOST_START_PROCESS_EVENT_ID) failures.push(`Task Scheduler process provenance is not Event ${HOST_START_PROCESS_EVENT_ID}`);
  if(taskPath(triggerEvent?.data?.TaskName)!==expectedTask) failures.push("Task Scheduler logon-trigger event belongs to a different task");
  if(taskPath(processEvent?.data?.TaskName)!==expectedTask) failures.push("Task Scheduler process event belongs to a different task");
  const triggerInstance=guid(triggerEvent?.data?.InstanceId), processInstance=guid(processEvent?.data?.Path);
  if(!GUID.test(triggerInstance)||triggerInstance!==processInstance) failures.push("Task Scheduler trigger/process events do not bind the same task instance");
  if(!Number.isInteger(launcherPid)||launcherPid<=0||Number(processEvent?.data?.ProcessID)!==launcherPid) failures.push("Task Scheduler process event is not bound to the launcher PID");
  const triggerMs=Date.parse(triggerEvent?.timeCreated||""), processMs=Date.parse(processEvent?.timeCreated||"");
  if(!Number.isFinite(triggerMs)||!Number.isFinite(processMs)||!Number.isFinite(launchMs)||processMs<triggerMs||launchMs<processMs||launchMs-triggerMs>120000)
    failures.push("Task Scheduler logon-trigger/process provenance timing is invalid or stale");
  return {ok:failures.length===0,failures,instanceId:triggerInstance||null,triggerRecordId:Number(triggerEvent?.recordId)||null,processRecordId:Number(processEvent?.recordId)||null};
}

export function readTaskSchedulerEventRecord(recordId,{platform=process.platform,spawn=spawnSync,systemRoot=process.env.SystemRoot||"C:\\Windows"}={}){
  const id=Number(recordId);
  if(platform!=="win32") throw new Error("Task Scheduler event provenance is supported only on Windows");
  if(!Number.isInteger(id)||id<=0) throw new Error("Task Scheduler event record id is invalid");
  const powershell=path.join(systemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const script=`$ErrorActionPreference='Stop';$e=Get-WinEvent -LogName '${HOST_START_TASK_EVENT_LOG}' -FilterXPath \"*[System[EventRecordID=${id}]]\" -ErrorAction Stop|Select-Object -First 1;if($null-eq$e){exit 3};[xml]$x=$e.ToXml();$d=[ordered]@{};foreach($n in @($x.Event.EventData.Data)){$d[[string]$n.Name]=[string]$n.InnerText};[ordered]@{id=[int]$e.Id;recordId=[long]$e.RecordId;timeCreated=$e.TimeCreated.ToUniversalTime().ToString('o');data=$d}|ConvertTo-Json -Depth 5 -Compress`;
  const child=spawn(powershell,["-NoLogo","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-Command",script],{encoding:"utf8",windowsHide:true,shell:false});
  if(child.status!==0) throw new Error(`Task Scheduler event record ${id} is unavailable: ${String(child.stderr||child.stdout||child.error?.message||child.status).trim()}`);
  try{return JSON.parse(String(child.stdout||"").trim());}catch{throw new Error(`Task Scheduler event record ${id} returned malformed JSON`);}
}

export function assertHostStartSourcesAtHead(root=process.cwd()){
  for(const relative of HOST_START_CONTROL_PATHS){
    const tracked=git(root,["ls-files","--error-unmatch","--",relative]);
    if(tracked.status!==0) throw new Error(`host-start continuity requires committed startup control source at HEAD: ${relative}`);
    const expected=git(root,["rev-parse",`HEAD:${relative}`]);
    const actual=git(root,["hash-object",`--path=${relative}`,relative]);
    if(expected.status!==0||actual.status!==0||String(expected.stdout||"").trim()!==String(actual.stdout||"").trim())
      throw new Error(`host-start continuity refuses startup control source that differs from current HEAD: ${relative}`);
  }
  return HOST_START_CONTROL_PATHS.map(relative=>({path:relative,sha256:sha(path.join(root,...relative.split("/")))}));
}

export function currentHostBootId({nowMs=Date.now(),uptimeSeconds=os.uptime()}={}){
  return `boot-${Math.round((nowMs-Number(uptimeSeconds)*1000)/60000)}`;
}

export function gitHead(root){
  const child=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,"rev-parse","HEAD"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
  if(child.status!==0) throw new Error(`host-start continuity cannot resolve Git HEAD: ${String(child.stderr||child.stdout||child.error?.message||child.status).trim()}`);
  return String(child.stdout||"").trim().toLowerCase();
}
export function gitBranch(root){
  const child=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,"symbolic-ref","--short","HEAD"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
  return child.status===0?String(child.stdout||"").trim():null;
}

export function writeObservedHostStartEvidence({root=process.cwd(),env=process.env,initialResult,nowMs=Date.now(),uptimeSeconds=os.uptime(),processId=process.pid,head=null,sourceGuard=assertHostStartSourcesAtHead,watchFenceInspector=inspectAutopilotWatchFence,processAlive=alive}={}){
  const launchId=String(env.WASSUP_DOC_HOST_START_LAUNCH_ID||"").trim();
  if(!launchId) return null;
  if(!/^[A-Za-z0-9._-]{8,100}$/.test(launchId)) throw new Error("host-start launch id is malformed");
  const workspaceId=String(env.WASSUP_DOC_HOST_START_WORKSPACE_ID||"").trim().toLowerCase();
  const taskName=String(env.WASSUP_DOC_HOST_START_TASK_NAME||"").trim();
  const launchedAt=String(env.WASSUP_DOC_HOST_START_LAUNCHED_AT||"").trim();
  const logonSessionId=String(env.WASSUP_DOC_HOST_START_LOGON_SESSION_ID||"").trim();
  const logonAt=String(env.WASSUP_DOC_HOST_START_LOGON_AT||"").trim();
  const triggerRecordId=Number(env.WASSUP_DOC_HOST_START_TRIGGER_EVENT_RECORD_ID), processRecordId=Number(env.WASSUP_DOC_HOST_START_PROCESS_EVENT_RECORD_ID);
  const launcherProcessId=Number(env.WASSUP_DOC_HOST_START_LAUNCHER_PROCESS_ID), taskInstanceId=guid(env.WASSUP_DOC_HOST_START_TASK_INSTANCE_ID);
  const watchFenceToken=String(env.WASSUP_DOC_WATCH_FENCE_TOKEN||"").trim(), watchFenceOwnerPid=Number(env.WASSUP_DOC_WATCH_FENCE_OWNER_PID);
  if(!/^[a-f0-9]{64}$/.test(workspaceId)||taskName!==`WassupDoc-Autopilot-${workspaceId.slice(0,16)}`||!Number.isFinite(Date.parse(launchedAt))) throw new Error("host-start launcher identity is incomplete or malformed");
  if(!/^\d{1,20}$/.test(logonSessionId)||!Number.isFinite(Date.parse(logonAt))) throw new Error("host-start launcher lacks current interactive logon-session provenance");
  if(!Number.isInteger(triggerRecordId)||triggerRecordId<=0||!Number.isInteger(processRecordId)||processRecordId<=0||!Number.isInteger(launcherProcessId)||launcherProcessId<=0||!GUID.test(taskInstanceId)) throw new Error("host-start launcher lacks exact Task Scheduler AtLogOn run provenance");
  if(!/^[A-Za-z0-9._-]{16,160}$/.test(watchFenceToken)||!Number.isInteger(watchFenceOwnerPid)||watchFenceOwnerPid!==launcherProcessId) throw new Error("host-start launcher lacks exact watch-fence generation provenance");
  const launchMs=Date.parse(launchedAt),logonMs=Date.parse(logonAt),logonDelayMs=launchMs-logonMs;
  if(logonDelayMs<0||logonDelayMs>HOST_START_MAX_LOGON_DELAY_MS) throw new Error("host-start launch is not temporally bound to the current interactive logon session");
  if(workspaceId!==workspaceStartupId(path.resolve(root))) throw new Error("host-start launcher workspace identity does not match this checkout");
  if(!initialResult||typeof initialResult!=="object"||!String(initialResult.status||"").trim()) throw new Error("host-start evidence requires an observed supervisor reconciliation result");
  sourceGuard(root);
  const currentHead=String(head||gitHead(root)).toLowerCase(), hostBootId=currentHostBootId({nowMs,uptimeSeconds});
  const watchFence=watchFenceInspector(root,{hostBootId,nowMs,processAlive}), owner=watchFence?.owner||{};
  if(watchFence?.live!==true||owner.token!==watchFenceToken||String(owner.workspaceId||"").toLowerCase()!==workspaceId||String(owner.gitHead||"").toLowerCase()!==currentHead||String(owner.hostBootId||"")!==hostBootId||owner.launchKind!=="AtLogOn"||Number(owner.ownerPid)!==launcherProcessId||Number(owner.watcherPid)!==Number(processId)) throw new Error("host-start observed watcher is not the live AtLogOn watch-fence generation bound to this launcher/process/head/boot");
  const relative=path.join(HOST_START_EVIDENCE_ROOT,`${safe(launchId)}.json`),file=path.join(root,relative);
  if(fs.existsSync(file)) throw new Error("host-start launch evidence id already exists");
  const receipt={schemaVersion:1,kind:"windows-autopilot-observed-launch",launchId,taskName,workspaceId,gitHead:currentHead,hostBootId,processId:Number(processId),launchedAt,logonSessionId,logonAt,taskScheduler:{logName:HOST_START_TASK_EVENT_LOG,triggerEventId:HOST_START_LOGON_TRIGGER_EVENT_ID,triggerRecordId,processEventId:HOST_START_PROCESS_EVENT_ID,processRecordId,instanceId:taskInstanceId,launcherProcessId},watchFence:{token:watchFenceToken,ownerPid:launcherProcessId,watcherPid:Number(processId),launchKind:"AtLogOn",heartbeatAt:watchFence.heartbeatAt||owner.heartbeatAt||null},reconciledAt:new Date(nowMs).toISOString(),initialResult:{status:String(initialResult.status),jobId:initialResult.jobId||null,episode:initialResult.episode||null,stage:initialResult.stage||initialResult.boundary||null},truthBoundary:"Observed Windows AtLogOn launch evidence written by the real autopilot watcher only after its first canonical supervisor reconciliation returned; acceptance revalidates Task Scheduler Event 119, matching Event 129 launcher PID, and the same live boot/head-bound watch-fence generation, so on-demand/manual or unrelated live processes are not host-start proof."};
  atomic(file,receipt);
  return {file,relative:norm(relative),receipt};
}

function alive(pid){try{process.kill(Number(pid),0);return true;}catch(error){return error?.code==="EPERM";}}
function latestEvidence(root){
  const dir=path.join(root,HOST_START_EVIDENCE_ROOT);if(!fs.existsSync(dir)) return null;
  const rows=[];for(const entry of fs.readdirSync(dir,{withFileTypes:true})){if(!entry.isFile()||!entry.name.endsWith(".json")) continue;const file=path.join(dir,entry.name);try{const doc=readJson(file);rows.push({file,doc,at:Date.parse(doc.reconciledAt||"")||0});}catch{}}
  rows.sort((a,b)=>b.at-a.at||a.file.localeCompare(b.file));return rows[0]||null;
}

export function verifyHostStartContinuity({root=process.cwd(),platform=process.platform,startupStatus=()=>runWindowsStartupOperation({operation:"status",workspace:root}),nowMs=Date.now(),uptimeSeconds=os.uptime(),processAlive=alive,head=gitHead(root),branch=gitBranch(root),evidence=latestEvidence(root),sourceGuard=assertHostStartSourcesAtHead,workspaceAuthority=classifyWindowsAutopilotWorkspaceAuthority,taskEventReader=recordId=>readTaskSchedulerEventRecord(recordId,{platform}),watchFenceInspector=inspectAutopilotWatchFence}={}){
  const failures=[];
  if(platform!=="win32") failures.push("host-start continuity acceptance is supported only on Windows");
  const authority=workspaceAuthority(root,{branch,head});
  if(!authority?.ok) failures.push(...(authority?.failures||["host-start continuity requires canonical Build-1 or an exact runtime-preserving release workspace"]));
  let status=null;try{status=startupStatus();}catch(error){failures.push(`startup status failed: ${error.message}`);}
  const scheduler=status?.scheduler||{};
  if(!scheduler.installed||scheduler.owned!==true||scheduler.healthy!==true) failures.push("repo-owned Windows startup task is not installed and healthy");
  if(String(scheduler.state||"").toLowerCase()!=="running") failures.push("Windows startup task is not currently running the persistent watcher");
  const lastRun=Date.parse(scheduler.lastRunTime||"");
  if(!Number.isFinite(lastRun)||lastRun<Date.UTC(2000,0,1)) failures.push("Windows startup task has no observed run time");
  const doc=evidence?.doc;
  try{sourceGuard(root);}catch(error){failures.push(`host-start exact-HEAD source binding failed: ${error.message}`);}
  if(!doc||doc.schemaVersion!==1||doc.kind!=="windows-autopilot-observed-launch") failures.push("no observed host-start reconciliation receipt exists");
  const expectedWorkspaceId=workspaceStartupId(path.resolve(root));
  if(doc&&String(doc.workspaceId||"").toLowerCase()!==expectedWorkspaceId) failures.push("observed host-start receipt belongs to a different workspace");
  if(doc&&doc.taskName!==status?.taskName) failures.push("observed host-start receipt belongs to a different scheduled task");
  if(doc&&String(doc.gitHead||"").toLowerCase()!==String(head||"").toLowerCase()) failures.push("observed host-start receipt is not bound to current exact HEAD");
  const hostBootId=currentHostBootId({nowMs,uptimeSeconds});
  if(doc&&doc.hostBootId!==hostBootId) failures.push("observed host-start receipt is from a prior host boot");
  if(doc){
    const provenance=doc.taskScheduler||{};
    if(provenance.logName!==HOST_START_TASK_EVENT_LOG||Number(provenance.triggerEventId)!==HOST_START_LOGON_TRIGGER_EVENT_ID||Number(provenance.processEventId)!==HOST_START_PROCESS_EVENT_ID) failures.push("observed host-start receipt lacks canonical Task Scheduler logon-trigger provenance metadata");
    else try{
      const triggerEvent=taskEventReader(Number(provenance.triggerRecordId)), processEvent=taskEventReader(Number(provenance.processRecordId));
      const proven=validateAtLogOnTaskRunProvenance({taskName:doc.taskName,launcherProcessId:provenance.launcherProcessId,launchedAt:doc.launchedAt,triggerEvent,processEvent});
      if(!proven.ok) failures.push(...proven.failures.map(failure=>`host-start Task Scheduler provenance failed: ${failure}`));
      if(guid(provenance.instanceId)!==proven.instanceId||Number(provenance.triggerRecordId)!==proven.triggerRecordId||Number(provenance.processRecordId)!==proven.processRecordId) failures.push("observed host-start receipt does not match the re-read Task Scheduler run identity");
    }catch(error){failures.push(`host-start Task Scheduler provenance could not be revalidated: ${error.message}`);}
  }
  const launched=Date.parse(doc?.launchedAt||""),reconciled=Date.parse(doc?.reconciledAt||"");
  const logonAt=Date.parse(doc?.logonAt||"");
  if(doc&&(!/^\d{1,20}$/.test(String(doc.logonSessionId||""))||!Number.isFinite(logonAt))) failures.push("observed host-start receipt lacks interactive logon-session provenance");
  if(doc&&Number.isFinite(launched)&&Number.isFinite(logonAt)&&(launched<logonAt||launched-logonAt>HOST_START_MAX_LOGON_DELAY_MS)) failures.push("observed host-start launch is not temporally bound to its interactive logon session");
  if(doc&&(!Number.isFinite(launched)||!Number.isFinite(reconciled)||reconciled<launched)) failures.push("observed host-start receipt has invalid launch/reconcile timing");
  if(doc&&Number.isFinite(lastRun)&&Number.isFinite(launched)&&Math.abs(lastRun-launched)>120000) failures.push("Task Scheduler last-run time does not match the observed host-start launch");
  if(doc&&(!Number.isInteger(Number(doc.processId))||Number(doc.processId)<=0||!processAlive(Number(doc.processId)))) failures.push("observed autopilot watcher process is not alive");
  if(doc){
    const recorded=doc.watchFence||{}, liveFence=watchFenceInspector(root,{hostBootId,nowMs,processAlive}), owner=liveFence?.owner||{};
    if(liveFence?.live!==true) failures.push("current live autopilot watch-fence generation is unavailable");
    else if(!/^[A-Za-z0-9._-]{16,160}$/.test(String(recorded.token||""))||recorded.token!==owner.token||Number(recorded.ownerPid)!==Number(owner.ownerPid)||Number(recorded.watcherPid)!==Number(doc.processId)||Number(recorded.watcherPid)!==Number(owner.watcherPid)||recorded.launchKind!=="AtLogOn"||owner.launchKind!=="AtLogOn"||Number(owner.ownerPid)!==Number(doc.taskScheduler?.launcherProcessId)||String(owner.workspaceId||"").toLowerCase()!==expectedWorkspaceId||String(owner.gitHead||"").toLowerCase()!==String(head||"").toLowerCase()||String(owner.hostBootId||"")!==hostBootId) failures.push("observed host-start receipt is not bound to the current AtLogOn watch-fence token/PID/head/boot generation");
  }
  return {ok:failures.length===0,failures,status,evidence:evidence?{path:norm(path.relative(root,evidence.file)),sha256:sha(evidence.file),doc}:null,head};
}

export function writeHostStartAcceptance({root=process.cwd(),...options}={}){
  const verified=verifyHostStartContinuity({root,...options});
  if(!verified.ok) return {ok:false,failures:verified.failures,receipt:null};
  const file=path.join(root,HOST_START_ACCEPTANCE_FILE);
  const sourceEvidence=(options.sourceGuard||assertHostStartSourcesAtHead)(root);
  const doc={schemaVersion:1,status:"PASS",kind:HOST_START_ACCEPTANCE_KIND,gitHead:verified.head,checks:[{id:"live-windows-startup-task",status:"PASS"},{id:"at-logon-trigger-observed",status:"PASS"},{id:"task-scheduler-logon-trigger-provenance",status:"PASS"},{id:"current-boot-observed-reconciliation",status:"PASS"},{id:"persistent-watcher-live",status:"PASS"},{id:"watch-generation-bound",status:"PASS"},{id:"exact-head-startup-control",status:"PASS"}],evidence:[{path:verified.evidence.path,sha256:verified.evidence.sha256},...sourceEvidence],launchId:verified.evidence.doc.launchId,taskName:verified.status.taskName,hostBootId:verified.evidence.doc.hostBootId,logonSessionId:verified.evidence.doc.logonSessionId,logonAt:verified.evidence.doc.logonAt,taskScheduler:verified.evidence.doc.taskScheduler,watchFence:verified.evidence.doc.watchFence,acceptedAt:new Date().toISOString(),truthBoundary:"Real Windows AtLogOn host acceptance only. Task Scheduler Event 119 plus matching Event 129 launcher-process provenance and the same live boot/head-bound watch-fence generation are required; on-demand/manual task starts are rejected even inside the logon window."};
  atomic(file,doc);return {ok:true,failures:[],receipt:doc,file:norm(path.relative(root,file))};
}

export function verifyHostStartAcceptanceReceipt(root,{doc,head}={}){
  const live=verifyHostStartContinuity({root,head});
  if(!live.ok) return {ok:false,failures:live.failures};
  const failures=[];
  const expectedEvidence=[live.evidence?.path,...HOST_START_CONTROL_PATHS].filter(Boolean).sort();
  const actualEvidence=(doc?.evidence||[]).map(row=>norm(row?.path)).sort();
  if(JSON.stringify(actualEvidence)!==JSON.stringify(expectedEvidence)) failures.push("acceptance receipt does not bind exactly the observed launch plus startup control source set");
  if(doc?.launchId!==live.evidence?.doc?.launchId) failures.push("acceptance receipt is not bound to the current observed host-start launch");
  if(doc?.taskName!==live.status?.taskName) failures.push("acceptance receipt task identity does not match live Task Scheduler state");
  if(doc?.hostBootId!==live.evidence?.doc?.hostBootId) failures.push("acceptance receipt is not bound to the current host boot");
  if(doc?.logonSessionId!==live.evidence?.doc?.logonSessionId||doc?.logonAt!==live.evidence?.doc?.logonAt) failures.push("acceptance receipt is not bound to the observed interactive logon session");
  if(JSON.stringify(doc?.taskScheduler||null)!==JSON.stringify(live.evidence?.doc?.taskScheduler||null)) failures.push("acceptance receipt is not bound to the revalidated Task Scheduler run provenance");
  if(JSON.stringify(doc?.watchFence||null)!==JSON.stringify(live.evidence?.doc?.watchFence||null)) failures.push("acceptance receipt is not bound to the revalidated live watch-fence generation");
  const checkIds=new Set((doc?.checks||[]).filter(row=>row?.status==="PASS").map(row=>String(row.id||"")));
  for(const required of ["live-windows-startup-task","at-logon-trigger-observed","task-scheduler-logon-trigger-provenance","current-boot-observed-reconciliation","persistent-watcher-live","watch-generation-bound","exact-head-startup-control"])
    if(!checkIds.has(required)) failures.push(`acceptance receipt is missing deterministic check ${required}`);
  return {ok:failures.length===0,failures};
}
