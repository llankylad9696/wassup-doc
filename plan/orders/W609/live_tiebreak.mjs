// W609 live tie-break check (director 2026-10-15): the engine's own corroborateP05Assessment on route p05-gemini-tiebreak
// (gemini-3.8-flash, thinking high) for the W566C false accept and three correct W566C accepts. Usage (repo root):
//   node plan/orders/W609/live_tiebreak.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {corroborateP05Assessment} from "../../../build/tools/lib/p05_claude_judge.mjs";

const root=process.cwd(),episode="EP999W609";
const tasks=JSON.parse(fs.readFileSync(".worktrees/W566/plan/orders/W566/judge_tasks/all.json","utf8"));
const reference=JSON.parse(fs.readFileSync(".worktrees/W566/plan/orders/W566/judge_out/reference_opus.json","utf8")).verdicts;
const first=JSON.parse(fs.readFileSync("plan/orders/FREE_ROUTES/g35lite_high.json","utf8")).verdicts;
const ref=(r,c)=>reference.find(v=>v.requirementId===r&&v.candidateId===c)?.grade;
const accepted=first.filter(v=>["IDEAL","SUBSTITUTE"].includes(v.grade));
const falseAccept=accepted.find(v=>v.candidateId==="youtube:PhW2BjFQCZM");
const correct=accepted.filter(v=>v!==falseAccept&&["IDEAL","SUBSTITUTE"].includes(ref(v.requirementId,v.candidateId))).slice(0,3);
const rows=[falseAccept,...correct];
const out=[];
try{
  for(const v of rows){
    const task=tasks.find(t=>t.requirementId===v.requirementId),cand=task.candidates.find(c=>c.candidateId===v.candidateId),frame=cand.frames[0];
    const bytes=fs.readFileSync(frame),sheet={path:frame,sha256:crypto.createHash("sha256").update(bytes).digest("hex"),layout:"still",width:null,height:null};
    const requirement={opportunityId:task.requirementId,purpose:task.beat.purpose,visualPlan:task.beat};
    // Every row is sent as if its catalogue metadata carried a warning, so the strict tie-break runs on all four.
    const candidate={candidateId:cand.candidateId,providerId:cand.candidateId.split(":")[0],relevance:{queryTerms:[],matchedTerms:[],coverage:0.33,score:40,warning:true}};
    const assessment={schemaVersion:"VisualAssessmentV1",verdict:v.grade==="IDEAL"?"MATCH":"PARTIAL",score:v.grade==="IDEAL"?90:75,caption:"",shotScale:null,violated:[],imageSha256:sheet.sha256,model:"gemini-3.5-flash-lite",requestId:null,grade:v.grade,flags:[],judgementKey:crypto.createHash("sha256").update(v.requirementId+v.candidateId).digest("hex")};
    const t0=Date.now(),result=await corroborateP05Assessment({assessment,candidate,requirement,sheet,context:{root,episode,runId:"live-w609"}});
    const row={candidateId:v.candidateId,reference:ref(v.requirementId,v.candidateId),firstGrade:v.grade,final:result.grade,outcome:result.corroboration?.outcome,tiebreakGrade:result.corroboration?.tiebreakGrade??null,ms:Date.now()-t0};
    out.push(row);console.log(JSON.stringify(row));
  }
}finally{
  fs.writeFileSync("plan/orders/W609/live_tiebreak.json",JSON.stringify({route:"p05-gemini-tiebreak",at:new Date().toISOString(),rows:out},null,1));
  fs.rmSync(path.join(root,"build","runtime","pipeline",episode),{recursive:true,force:true});
}
