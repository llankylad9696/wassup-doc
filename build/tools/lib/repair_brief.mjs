import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { hashPath } from "./stage_journal.mjs";

const SECRET_KEY = /(token|secret|password|api[_-]?key|authorization|bearer|credential|private[_-]?key)/i;
const redactString = value => String(value ?? "")
  .replace(/((?:authorization|bearer)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/ig, "$1[REDACTED]")
  .replace(/(token|secret|password|api[_-]?key|authorization|bearer|credential|private[_-]?key)[^\s=]*\s*[=:]\s*[^\s,;]+/ig, "$1=[REDACTED]")
  .replace(/\b(Bearer\s+)[^\s]+/ig, "$1[REDACTED]")
  .replace(/([?&](?:token|secret|password|api[_-]?key|authorization)=[^&\s]+)/ig, "$1=[REDACTED]");
export const sanitizeRepairData = value => {
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map(sanitizeRepairData);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, SECRET_KEY.test(key) ? "[REDACTED]" : sanitizeRepairData(val)]));
  return value;
};
const expandEpisode = episode => { const value=String(episode || "").trim(); return value ? `EP${value.replace(/^EP+/i, "")}` : value; };
const evidence = (root, stage, episode) => (stage?.evidence || []).map(p => { const ep=expandEpisode(episode), rel=p.replaceAll("EP###", ep); const file=path.join(root,rel); return {path:rel,exists:fs.existsSync(file),sha256:fs.existsSync(file)?hashPath(file):null}; });
export function writeRepairBrief({root=process.cwd(), episode, jobId, stage, recovery, workflowStep, journal, currentFailure, counters, gateReadiness, expectedNextStage, packageScript, args=[]}) {
  const brief=sanitizeRepairData({schemaVersion:1,createdAt:new Date().toISOString(),episode:episode||null,jobId:jobId||null,currentStage:stage?.id||null,recoveryState:recovery?.state||null,recoveryClassification:recovery?.reason||null,workflowStep:workflowStep?.id||null,packageScript:packageScript||stage?.script||null,args,command:["npm run",packageScript||stage?.script,...args].join(" "),canonicalEvidence:evidence(root,stage,episode),latestJournalEvent:(journal?.history||[]).filter(x=>x.episode===episode).at(-1)||null,currentFailure:currentFailure||null,retryNoProgressCounters:counters||{},gateReadiness:gateReadiness||null,expectedNextStage:expectedNextStage||stage?.next||null,likelyRelevantSourceFiles:["production/EXECUTION_MAP.json","build/tools/lib/recovery_resolver.mjs","build/tools/lib/stage_journal.mjs","build/tools/lib/autopilot_supervisor.mjs"],safety:["do not weaken gate","do not rerun unchanged failed stage"]});
  const dir=path.join(root,"build","repair_briefs");fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,`${episode||"unknown"}-${stage?.id||"unknown"}-repair.json`);fs.writeFileSync(file,`${JSON.stringify(brief,null,2)}\n`);return file;
}
