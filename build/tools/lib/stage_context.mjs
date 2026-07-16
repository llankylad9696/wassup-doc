import fs from "node:fs";
import path from "node:path";

export function requireStageContext(toolName,{allowRunEpisode=false}={}){
  if(allowRunEpisode&&/run_episode/i.test(toolName))return true;
  const root=process.cwd(),runId=process.env.STAGE_RUN_ID||"",file=path.join(root,"build","stage_journal.json");let journal=null;try{journal=JSON.parse(fs.readFileSync(file,"utf8"));}catch{}
  const active=journal?.active?.[runId],age=active?Date.now()-Date.parse(active.updatedAt||active.startedAt||0):Infinity;
  if(!runId||!active||age>120000){console.error(`STAGE CONTEXT FAIL (${toolName}): command was not launched by the active atomic stage wrapper, or its heartbeat is stale. Use the documented npm command / run_episode wrapper; direct tool invocation is refused.`);process.exit(1);}
  return true;
}
