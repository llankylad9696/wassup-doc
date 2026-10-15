// Accept verifier bake-off (2026-10-15, user: stop false accepts). For every candidate the first-pass judge ACCEPTED, an independent
// skeptical check looks for visible contradictions of the beat; CONFIRM only on concrete visible evidence. Usage:
//   node accept_verifier.mjs <envFile> <tasks.json> <firstPass.json> <out.json> <model> [thinking=high]
import fs from "node:fs";
const [,,envFile,taskFile,firstFile,outFile,model,thinking="high"]=process.argv;
const env=Object.fromEntries(fs.readFileSync(envFile,"utf8").split(/\r?\n/).filter(l=>/^[A-Z0-9_]+=/.test(l)).map(l=>{const i=l.indexOf("=");return [l.slice(0,i),l.slice(i+1).replace(/^["']|["']$/g,"")];}));
const keys=Object.entries(env).filter(([k,v])=>/^GEMINI_API_KEY/.test(k)&&v).map(([,v])=>v);
const tasks=JSON.parse(fs.readFileSync(taskFile,"utf8")),first=JSON.parse(fs.readFileSync(firstFile,"utf8")).verdicts;
const ACC=new Set(["IDEAL","SUBSTITUTE","GENERIC"]);
const SYSTEM="You are the second, independent footage checker for a factual documentary. The first reviewer accepted this candidate. Your job is to stop wrong footage reaching the finished video: a wrong shot shown to viewers is far worse than rejecting a usable one. Examine the image(s) yourself. Check the beat's subject, the specific named place, the era, mustShow and mustAvoid. Look for anything visible that contradicts them (wrong landscape or vegetation for the named place, wrong structure, wrong era, artificial or staged content, a different location that merely looks similar, text or graphics that change the meaning). CONFIRM only when concrete visible evidence supports the beat and nothing visible contradicts it; otherwise REJECT.";
const schema={type:"object",properties:{verdict:{type:"string",enum:["CONFIRM","REJECT"]},contradictions:{type:"array",items:{type:"string"}},evidence:{type:"string"},reason:{type:"string"}},required:["verdict","contradictions","evidence","reason"]};
let k=0;const out=[];
for(const v of first.filter(v=>ACC.has(v.grade))){
  const t=tasks.find(t=>t.requirementId===v.requirementId),c=t.candidates.find(c=>c.candidateId===v.candidateId);
  const parts=[{text:`Candidate ${c.candidateId} (${c.evidence}):`},...c.frames.map(f=>({inline_data:{mime_type:"image/jpeg",data:fs.readFileSync(f).toString("base64")},media_resolution:{level:"MEDIA_RESOLUTION_HIGH"}})),{text:`Beat: ${JSON.stringify(t.beat)}\nThe first reviewer graded it ${v.grade}. Based on the image(s) above, CONFIRM or REJECT. Return JSON only.`}];
  let res,j,ms;for(let a=0;a<3;a++){const key=keys[k++%keys.length],t0=Date.now();res=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:"POST",headers:{"content-type":"application/json","x-goog-api-key":key},body:JSON.stringify({systemInstruction:{parts:[{text:SYSTEM}]},contents:[{role:"user",parts}],generationConfig:{responseMimeType:"application/json",responseJsonSchema:schema,thinkingConfig:{thinkingLevel:thinking},maxOutputTokens:48000}})});ms=Date.now()-t0;j=await res.json().catch(()=>({}));if(res.ok)break;await new Promise(r=>setTimeout(r,3000*(a+1)));}
  const ans=res.ok?JSON.parse(j.candidates?.[0]?.content?.parts?.map(p=>p.text).join("")||"{}"):{verdict:"ERROR",reason:String(j.error?.message).slice(0,120)};
  out.push({requirementId:v.requirementId,candidateId:v.candidateId,firstGrade:v.grade,...ans,ms});
  console.log(ans.verdict,c.candidateId,ms+"ms",String(ans.reason||"").slice(0,140));
}
fs.writeFileSync(outFile,JSON.stringify({model,thinking,checks:out},null,1));
