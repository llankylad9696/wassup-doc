import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function sameHex(left,right){
  if(!/^[a-f0-9]{64}$/i.test(left)||!/^[a-f0-9]{64}$/i.test(right))return false;
  return crypto.timingSafeEqual(Buffer.from(left,"hex"),Buffer.from(right,"hex"));
}

export function requireStageContext(toolName,{episode=null,jobId=null}={}){
  const root=process.cwd(),runId=String(process.env.STAGE_RUN_ID||""),token=String(process.env.PIPELINE_INTERNAL_TOKEN||""),file=path.join(root,"build","stage_journal.json");
  let journal=null;try{journal=JSON.parse(fs.readFileSync(file,"utf8"));}catch{}
  const active=journal?.active?.[runId],age=active?Date.now()-Date.parse(active.updatedAt||active.startedAt||0):Infinity;
  const expected=String(active?.details?.internalTokenHash||"");
  const actual=token.length===64&&/^[a-f0-9]+$/i.test(token)?crypto.createHash("sha256").update(token).digest("hex"):"";
  const directParent=Number(active?.pid)===Number(process.ppid);
  const delegatedDescendant=active?.details?.allowDescendants===true&&Number(process.env.PIPELINE_STAGE_OWNER_PID)===Number(active?.pid);
  const activeStage=String(active?.details?.declaredStage||active?.stage||"");
  const activeEpisode=String(active?.episode||"").toUpperCase();
  const stageMatches=activeStage===String(toolName||"")||String(active?.stage||"")===String(toolName||"");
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
