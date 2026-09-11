import fs from "node:fs";
import path from "node:path";

const FAMILY_LIMIT_FIELDS=Object.freeze({
  "light-leak-accent":"lightLeakPerFiveMinutes",
  "radial-zoom-blur":"radialZoomPerFiveMinutes",
  "dip-to-black":"dipToBlackPerFiveMinutes",
  "whip-motion":"whipMotionPerFiveMinutes",
  "speed-ramp":"speedRampPerFiveMinutes",
});
const positive=(value,label,{allowZero=false}={})=>{const number=Number(value);if(!Number.isFinite(number)||(allowZero?number<0:number<=0))throw new Error(`transition policy ${label} must be ${allowZero?"non-negative":"positive"}`);return number;};

export function loadTransitionPolicy(root=process.cwd()){
  const file=path.join(root,"build","config","transition_policy.json");
  let policy;try{policy=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`transition policy is unreadable: ${error.message}`);}
  if(policy.version!==1||!policy.families||typeof policy.families!=="object"||!policy.ceilings||typeof policy.ceilings!=="object")throw new Error("transition policy schema is invalid");
  positive(policy.ceilings.accentTransitionsPerMinute,"ceilings.accentTransitionsPerMinute");
  positive(policy.ceilings.minimumAccentSeparationSec,"ceilings.minimumAccentSeparationSec");
  for(const [family,field] of Object.entries(FAMILY_LIMIT_FIELDS))if(policy.families[family]?.accent===true)positive(policy.ceilings[field],`ceilings.${field}`);
  return policy;
}

export function validateTransitionAccentSchedule({events,durationSeconds,policy}){
  const duration=positive(durationSeconds,"durationSeconds"),rows=Array.isArray(events)?events:[];
  if(!policy||policy.version!==1||!policy.families||!policy.ceilings)throw new Error("transition policy schema is invalid");
  const normalized=rows.map((event,index)=>{const family=String(event?.family||""),atSeconds=Number(event?.atSeconds);if(policy.families[family]?.accent!==true)throw new Error(`transition accent ${index} uses unknown or non-accent family ${family||"missing"}`);if(!Number.isFinite(atSeconds)||atSeconds<0||atSeconds>duration)throw new Error(`transition accent ${index} has invalid time ${event?.atSeconds}`);return {family,atSeconds};}).sort((a,b)=>a.atSeconds-b.atSeconds||a.family.localeCompare(b.family));
  const separation=positive(policy.ceilings.minimumAccentSeparationSec,"ceilings.minimumAccentSeparationSec");
  for(let index=1;index<normalized.length;index++)if(normalized[index].atSeconds-normalized[index-1].atSeconds<separation)throw new Error(`transition accents violate ${separation}s minimum separation`);
  const totalLimit=Math.ceil(positive(policy.ceilings.accentTransitionsPerMinute,"ceilings.accentTransitionsPerMinute")*duration/60);
  if(normalized.length>totalLimit)throw new Error(`transition accents exceed episode density ceiling ${normalized.length}/${totalLimit}`);
  for(const [family,field] of Object.entries(FAMILY_LIMIT_FIELDS)){
    const count=normalized.filter(row=>row.family===family).length;
    if(!count)continue;
    const limit=Math.ceil(positive(policy.ceilings[field],`ceilings.${field}`)*duration/300);
    if(count>limit)throw new Error(`${family} accents exceed family ceiling ${count}/${limit}`);
  }
  return {count:normalized.length,durationSeconds:duration,events:normalized};
}
