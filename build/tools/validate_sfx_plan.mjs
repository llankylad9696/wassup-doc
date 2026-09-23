#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

export function validateSfxPlan(plan,root=process.cwd()){
  const errors=[],episode=String(plan?.episode||"");if(!/^EP\d{3}$/.test(episode))errors.push("episode must match EP###");
  if(!Array.isArray(plan?.cues))errors.push("cues[] is required (empty is the valid zero-generation path)");
  const transcriptFile=path.join(root,"videos",episode,"build","transcript","audio.json");let duration=0;
  try{const transcript=JSON.parse(fs.readFileSync(transcriptFile,"utf8"));duration=Math.max(0,...(transcript.segments||[]).map(row=>Number(row.end)||0));}catch(error){errors.push(`canonical transcript is missing or unreadable (${error.message})`);}
  const cues=Array.isArray(plan?.cues)?plan.cues:[],generated=cues.filter(cue=>String(cue?.mode||cue?.source||"generated-sfx").toLowerCase().replaceAll("_","-") === "generated-sfx"),limit=Math.max(2,Math.min(24,Math.ceil(duration/90))),names=new Set();
  if(generated.length>limit)errors.push(`${generated.length} generated cues exceed the duration-adaptive ceiling ${limit}; use owned cues and intentional restraint`);
  const starts=[];
  for(const [index,cue] of cues.entries()){
    const label=cue?.name||`cue ${index+1}`,normalized=String(cue?.name||"").trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    if(!normalized||names.has(normalized))errors.push(`${label}: name is missing or collides after normalization`);names.add(normalized);
    const mode=String(cue?.mode||cue?.source||"generated-sfx").trim().toLowerCase().replaceAll("_","-");
    const isGenerated=mode === "generated-sfx";
    if(isGenerated && String(cue?.text||"").trim().length<15)errors.push(`${label}: precise generation prompt must be at least 15 characters`);
    if(String(cue?.beatId||"").trim().length<2)errors.push(`${label}: intended beatId is required`);
    const start=Number(cue?.startSec),cueDuration=Number(cue?.durationSeconds??(isGenerated?5:.75)),volume=Number(cue?.volume),influence=Number(cue?.promptInfluence??.3);
    if(!Number.isFinite(start)||start<0||start>=duration)errors.push(`${label}: startSec must be inside the canonical ${duration.toFixed(3)}s transcript`);else starts.push({label,start});
    if(!Number.isFinite(cueDuration)||cueDuration<(isGenerated?1:.05)||cueDuration>22||start+cueDuration>duration+.05)errors.push(`${label}: durationSeconds must be ${isGenerated?"1-22":"0.05-22"} and stay inside the episode`);
    if(!Number.isFinite(volume)||volume<=0||volume>1)errors.push(`${label}: volume must be in (0,1]`);
    if(isGenerated){
      if(!Number.isFinite(influence)||influence<0||influence>1)errors.push(`${label}: promptInfluence must be 0-1`);
      const misses=cue?.priorMissEvidence;if(!Array.isArray(misses)||misses.length<2||misses.some(row=>JSON.stringify(row).length<20))errors.push(`${label}: substantive owned-library and external-provider miss evidence is required before generation`);
      else{const proof=JSON.stringify(misses);if(!/owned|library/i.test(proof)||!/freesound|archive|provider/i.test(proof))errors.push(`${label}: miss evidence must cover both owned library and an external audio provider`);}
    } else if(!["owned-library","freesound-candidate"].includes(mode)) errors.push(`${label}: unsupported SFX mode ${mode}`);
    if(mode === "owned-library" && !String(cue?.file||"").trim())errors.push(`${label}: owned-library cue requires file`);
    if(mode === "owned-library" && cue?.status !== "selected-owned")errors.push(`${label}: owned-library cue must be selected-owned`);
    if(mode === "freesound-candidate" && String(cue?.searchQuery||"").trim().length<3)errors.push(`${label}: Freesound candidate requires searchQuery`);
  }
  starts.sort((a,b)=>a.start-b.start);for(let i=1;i<starts.length;i++)if(starts[i].start-starts[i-1].start<.35)errors.push(`${starts[i].label}: generated cue starts within 0.35s of ${starts[i-1].label}`);
  if(errors.length)throw new Error(`SFX PLAN FAIL:\n- ${errors.join("\n- ")}`);return {episode,cues:generated.length,...(cues.length!==generated.length?{totalCues:cues.length}:{}),durationSec:duration,maxGeneratedCues:limit};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  verifyGateIntegrity("validate_sfx_plan.mjs");const file=path.resolve(process.cwd(),process.argv[2]||"");if(!process.argv[2]||!fs.existsSync(file))throw new Error("usage: npm run sfx:validate -- build/sfx_generation_plan.json");const result=validateSfxPlan(JSON.parse(fs.readFileSync(file,"utf8")));console.log(`SFX PLAN PASS: ${result.cues} generated cue(s), ceiling ${result.maxGeneratedCues}, ${result.durationSec.toFixed(3)}s episode`);
}
