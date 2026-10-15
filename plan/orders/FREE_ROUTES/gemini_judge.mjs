// Gemini P05 judge bake-off, request built per Google's Oct 2026 guidance (ai.google.dev: image-understanding, media-resolution,
// gemini-3 / latest-model): same production judge system prompt as Haiku; per candidate a text label then its images with per-part
// media_resolution HIGH (1120 tokens/image, "recommended for most image analysis"); instruction after the media; JSON schema
// output; default temperature (1.0, "strongly recommended"); thinkingLevel set explicitly. Keys rotate across the free pool.
import fs from "node:fs";
const [,,envFile,taskFile,outFile,model,thinking="medium",concArg="3",resolution="MEDIA_RESOLUTION_HIGH"]=process.argv;
const env=Object.fromEntries(fs.readFileSync(envFile,"utf8").split(/\r?\n/).filter(l=>/^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map(l=>{const i=l.indexOf("=");return [l.slice(0,i),l.slice(i+1).replace(/^["']|["']$/g,"").trim()];}));
const keys=Object.keys(env).filter(k=>/^GEMINI_API_KEY(_\d+)?$/.test(k)).map(k=>env[k]).filter(Boolean);
const {P05_JUDGE_SYSTEM}=await import("file:///C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/tools/lib/p05_claude_judge.mjs");
// Resume: groups already answered in outFile are kept; pacing (PACE_MS) keeps under the per-project RPM.
const prior=fs.existsSync(outFile)?JSON.parse(fs.readFileSync(outFile,"utf8")):null,done=new Set((prior?.calls||[]).filter(c=>c.verdicts===c.expected).map(c=>c.group));
const groups=JSON.parse(fs.readFileSync(taskFile,"utf8")).filter(g=>!done.has(g.group)),pace=Number(process.env.PACE_MS||0);
const gemma=/gemma/.test(model),perPart=!gemma&&/gemini-[34]/.test(model);
const schema={type:"object",properties:{verdicts:{type:"array",items:{type:"object",properties:{index:{type:"integer"},candidateId:{type:"string"},grade:{type:"string",enum:["IDEAL","SUBSTITUTE","GENERIC","REJECT"]},score:{type:"integer",minimum:0,maximum:100},flags:{type:"array",items:{type:"string",enum:["wrong-place","wrong-subject","wrong-era","ai-generated","overlay","insufficient-evidence","must-avoid"]}},reason:{type:"string"}},required:["index","candidateId","grade","score","flags","reason"]}}},required:["verdicts"]};
let keyAt=0;const results=[...(prior?.verdicts||[])],calls=[...(prior?.calls||[]).filter(c=>done.has(c.group))];
async function judge(g){
  const parts=[];
  g.candidates.forEach((c,i)=>{
    parts.push({text:`Candidate ${i+1} (candidateId ${c.candidateId}; ${c.frames.length>1?`video, ${c.frames.length} frames in time order`:"still image"}):`});
    for(const f of c.frames)parts.push({inline_data:{mime_type:"image/jpeg",data:fs.readFileSync(f).toString("base64")},...(perPart?{media_resolution:{level:resolution}}:{})});
  });
  parts.push({text:`Based on the candidate images above, judge each candidate against this beat:\n${JSON.stringify(g.beat)}\nReturn one verdict per candidate, in candidate order (index 1..${g.candidates.length}). IDEAL 85-100, SUBSTITUTE 70-84, GENERIC 60-69, REJECT 0-59.`});
  const generationConfig={responseMimeType:"application/json",responseJsonSchema:schema,...(gemma?{}:{thinkingConfig:{thinkingLevel:thinking}}),...(perPart||gemma?{}:{mediaResolution:resolution})};
  const body={systemInstruction:{parts:[{text:P05_JUDGE_SYSTEM}]},contents:[{role:"user",parts}],generationConfig};
  let attempt=0,status,j,err=null;const t=Date.now();
  // At most 3 attempts with backoff: fanning one request across every key on 429 burned all 19 keys' daily quota (2026-10-15).
  while(attempt++<3){
    const key=keys[keyAt++%keys.length];
    const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:"POST",headers:{"Content-Type":"application/json","x-goog-api-key":key},body:JSON.stringify(body),signal:AbortSignal.timeout(240000)}).catch(e=>({status:"ERR",json:async()=>({error:{message:e.message}})}));
    status=r.status;j=await r.json().catch(()=>null);
    if(status===429||status===503){err=`${status} ${String(j?.error?.message||"").slice(0,120)}`;if(/per day|RequestsPerDay|free_tier_requests, limit: 20/i.test(String(j?.error?.message)))break;await new Promise(r=>setTimeout(r,15000*attempt));continue;}
    break;
  }
  const text=(j?.candidates?.[0]?.content?.parts||[]).filter(p=>!p.thought).map(p=>p.text||"").join("");
  if(status!==200)err=`${status} ${String(j?.error?.message||"").slice(0,200)}`;
  let parsed=null;try{parsed=JSON.parse((text.match(/\{[\s\S]*\}/)||[""])[0]);}catch{}
  const vs=Array.isArray(parsed?.verdicts)?parsed.verdicts:[];
  g.candidates.forEach((c,i)=>{const v=vs.find(x=>x?.index===i+1)||vs.find(x=>x?.candidateId===c.candidateId)||vs[i];if(v?.grade)results.push({requirementId:g.requirementId,candidateId:c.candidateId,grade:String(v.grade).toUpperCase(),score:v.score,flags:v.flags,reason:v.reason});});
  calls.push({group:g.group,status,ms:Date.now()-t,verdicts:vs.length,expected:g.candidates.length,usage:j?.usageMetadata||null,modelVersion:j?.modelVersion||null,err});
  process.stdout.write(`g${g.group} ${status} ${Date.now()-t}ms ${vs.length}/${g.candidates.length}${err?" ERR "+err:""}\n`);
}
const conc=Number(concArg)||3;let next=0;await Promise.all(Array.from({length:conc},async()=>{while(next<groups.length){await judge(groups[next++]);if(pace)await new Promise(r=>setTimeout(r,pace));}}));
fs.writeFileSync(outFile,JSON.stringify({model,thinking,resolution,calls,verdicts:results},null,1));
const ms=calls.map(c=>c.ms).sort((a,b)=>a-b),tok=calls.reduce((a,c)=>a+(c.usage?.totalTokenCount||0),0);
console.log(`DONE ${model} thinking=${thinking} calls=${calls.length} ok=${calls.filter(c=>c.verdicts===c.expected).length} medianMs=${ms[ms.length>>1]} verdicts=${results.length} tokens=${tok}`);
