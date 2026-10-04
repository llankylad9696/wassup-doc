import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function sameHex(left,right){
  if(!/^[a-f0-9]{64}$/i.test(left)||!/^[a-f0-9]{64}$/i.test(right))return false;
  return crypto.timingSafeEqual(Buffer.from(left,"hex"),Buffer.from(right,"hex"));
}

// bindStage: P00-P13 producers must run under their own declared stage. Generic tools (gate pinning,
// audits, delivery) name themselves, not the wrapping stage, so they keep the capability/heartbeat/parent checks.
export function requireStageContext(toolName,{episode=null,jobId=null,bindStage=false}={}){
  const root=process.cwd(),runId=String(process.env.STAGE_RUN_ID||""),token=String(process.env.PIPELINE_INTERNAL_TOKEN||""),file=path.join(root,"build","stage_journal.json");
  let journal=null;try{journal=JSON.parse(fs.readFileSync(file,"utf8"));}catch{}
  const active=journal?.active?.[runId],age=active?Date.now()-Date.parse(active.updatedAt||active.startedAt||0):Infinity;
  const expected=String(active?.details?.internalTokenHash||"");
  const actual=token.length===64&&/^[a-f0-9]+$/i.test(token)?crypto.createHash("sha256").update(token).digest("hex"):"";
  const directParent=Number(active?.pid)===Number(process.ppid);
  const delegatedDescendant=active?.details?.allowDescendants===true&&Number(process.env.PIPELINE_STAGE_OWNER_PID)===Number(active?.pid);
  const activeStage=String(active?.details?.declaredStage||active?.stage||"");
  const activeEpisode=String(active?.episode||"").toUpperCase();
  const stageMatches=!bindStage||activeStage===String(toolName||"")||String(active?.stage||"")===String(toolName||"");
  const episodeMatches=episode==null||activeEpisode===String(episode).toUpperCase();
  const command=Array.isArray(active?.command)?active.command:[];
  const jobArg=command.findIndex(value=>value==="--job");
  const declaredJob=active?.details?.jobId||active?.details?.job||(jobArg>=0?String(command[jobArg+1]||"").split(/[\\/]/).at(-1):null);
  const jobMatches=jobId==null||declaredJob===jobId;
  if(!runId||!active||!(age>=0&&age<=120000)||!sameHex(expected,actual)||(!directParent&&!delegatedDescendant)||!stageMatches||!episodeMatches||!jobMatches){
    console.error(
      `STAGE CONTEXT FAIL (${toolName}): the active wrapper capability, heartbeat, or direct-parent binding is invalid. `+
      `Use the exact documented npm command; copied run IDs, static environment markers, direct tool calls, and replayed capabilities are refused.`,
    );
    process.exit(1);
  }
  return true;
}

// jobDir is the claimed job directory (legacy directories may differ from the jobId); identity is the manifest jobId.
export function requirePStageContext({stageId,episode,jobId,jobDir=null}={}) {
  if(!/^P(?:0[0-9]|1[0-3])$/.test(String(stageId||""))) throw new TypeError("a declared P00-P13 stage is required");
  const root=process.cwd(),dir=jobDir?path.resolve(root,String(jobDir)):path.join(root,"production","jobs",String(jobId||"")),manifestFile=path.join(dir,"job.json");
  let job;try{job=JSON.parse(fs.readFileSync(manifestFile,"utf8"));}catch{throw new Error("P stage job manifest is missing or invalid");}
  if(job.jobId!==jobId||String(job.episode||"").toUpperCase()!==String(episode||"").toUpperCase()||job.pipelineId!=="p00-p13-v1") throw new Error("P stage job identity or pipeline selection is stale");
  const leasePath=path.join(dir,"lease.json");
  if(fs.existsSync(leasePath)){
    let lease;try{lease=JSON.parse(fs.readFileSync(leasePath,"utf8"));}catch{throw new Error("P stage lease is malformed");}
    if(lease.jobId!==jobId||lease.episode!==episode||!lease.ownerPid||Date.now()-Date.parse(lease.heartbeatAt||lease.acquiredAt||0)>120000)throw new Error("P stage lease is stale or belongs to another job");
  }
  return requireStageContext(stageId,{episode,jobId,bindStage:true});
}
