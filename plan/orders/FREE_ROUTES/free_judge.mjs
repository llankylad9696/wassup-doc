// Bake-off runner: one OpenAI-compatible request per W566C group (beat + its candidates' frames), production judge prompt.
import fs from "node:fs";import path from "node:path";
const [,,envFile,taskFile,outFile,provider,model,limitArg,concArg]=process.argv;
const env=Object.fromEntries(fs.readFileSync(envFile,"utf8").split(/\r?\n/).filter(l=>/^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map(l=>{const i=l.indexOf("=");return [l.slice(0,i),l.slice(i+1).replace(/^["']|["']$/g,"")];}));
const P={nvidia:["https://integrate.api.nvidia.com/v1/chat/completions","NVIDIA_API_KEY"],openrouter:["https://openrouter.ai/api/v1/chat/completions","Openrouter_API_KEY"],dashscope:["https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions","ALIBABA_DASHSCOPE_API_KEY"],opencode:["https://opencode.ai/zen/v1/chat/completions","OPENCODE_API_KEY"],orcarouter:["https://api.orcarouter.ai/v1/chat/completions","ORCAROUTER_API_KEY"],bluesminds:["https://api.bluesminds.com/v1/chat/completions","BLUESMINDS_API_KEY"]}[provider];
const {P05_JUDGE_SYSTEM}=await import("file:///C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/tools/lib/p05_claude_judge.mjs");
const groups=JSON.parse(fs.readFileSync(taskFile,"utf8")).slice(0,Number(limitArg)||undefined);
const answer={verdicts:[{index:"candidate index",candidateId:"<as given>",grade:"IDEAL|SUBSTITUTE|GENERIC|REJECT",score:"0-100",flags:["wrong-place","wrong-subject","wrong-era","ai-generated","overlay","insufficient-evidence"],reason:"one short sentence"}]};
const results=[],calls=[];
async function judge(g){
  const content=[{type:"text",text:JSON.stringify({beat:g.beat,candidates:g.candidates.map((c,i)=>({index:i+1,candidateId:c.candidateId,evidence:c.evidence,images:c.frames.length})),answerFormat:answer,instruction:"Return only JSON {\"verdicts\":[...]} with one verdict per candidate in order. Images follow in candidate order; a video candidate has several frames in a row."})}];
  for(const c of g.candidates)for(const f of c.frames)content.push({type:"image_url",image_url:{url:`data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`}});
  const t=Date.now();let status,text="",usage=null,err=null;
  try{const r=await fetch(P[0],{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${env[P[1]]}`},body:JSON.stringify({model,messages:[{role:"system",content:P05_JUDGE_SYSTEM},{role:"user",content}],max_tokens:4000,temperature:0}),signal:AbortSignal.timeout(180000)});
    status=r.status;const j=await r.json().catch(()=>null);text=j?.choices?.[0]?.message?.content||"";usage=j?.usage||null;if(!r.ok)err=JSON.stringify(j?.error||j).slice(0,300);}
  catch(e){err=String(e.message).slice(0,200);}
  let parsed=null;try{parsed=JSON.parse((String(text).match(/\{[\s\S]*\}/)||[""])[0]);}catch{}
  const vs=Array.isArray(parsed?.verdicts)?parsed.verdicts:[];
  g.candidates.forEach((c,i)=>{const v=vs.find(x=>x?.candidateId===c.candidateId)||vs[i];if(v?.grade)results.push({requirementId:g.requirementId,candidateId:c.candidateId,grade:String(v.grade).toUpperCase(),score:v.score,reason:v.reason});});
  calls.push({group:g.group,status,ms:Date.now()-t,verdicts:vs.length,expected:g.candidates.length,usage,err});
  process.stdout.write(`g${g.group} ${status} ${Date.now()-t}ms ${vs.length}/${g.candidates.length}${err?" ERR "+err:""}\n`);
}
const conc=Number(concArg)||2;let next=0;await Promise.all(Array.from({length:conc},async()=>{while(next<groups.length)await judge(groups[next++]);}));
fs.writeFileSync(outFile,JSON.stringify({provider,model,calls,verdicts:results},null,1));
const ms=calls.map(c=>c.ms).sort((a,b)=>a-b);console.log(`DONE ${provider}/${model} calls=${calls.length} ok=${calls.filter(c=>c.verdicts===c.expected).length} medianMs=${ms[ms.length>>1]} verdicts=${results.length}`);
