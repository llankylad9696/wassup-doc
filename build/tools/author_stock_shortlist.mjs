import fs from 'node:fs';
const file='assets/history/_review/candidates.json';
const out='assets/history/_review/shortlist.json';
const triageFile='assets/history/_review/llm_triage.json';
// D8 sourcing acceleration: when llm_triage_candidates.mjs has narrowed+visually-triaged this batch
// (same batchHash), prefer its recommendedOrder over raw fetch order -- it already rejected
// off-topic candidates by metadata AND by opening the real preview image, cheaper and earlier than
// this shortlist otherwise finding out at full review time. Triage only narrows; it never
// overrides relevanceWarning-based exclusion below, and a missing/stale triage file is not an
// error -- this stage works exactly as before without one.
let triageByName={};
if(fs.existsSync(triageFile)){
  try{
    const triage=JSON.parse(fs.readFileSync(triageFile,'utf8'));
    const data0=JSON.parse(fs.readFileSync(file,'utf8'));
    if(triage.batchHash===data0.batchHash)triageByName=triage.items||{};
  }catch{/* ignore unreadable/stale triage file, fall back to untriaged ordering */}
}
const data=JSON.parse(fs.readFileSync(file,'utf8')); const items={}; const usedPrimary=new Set();
for(const [name,record] of Object.entries(data.items)){
  let candidates=Array.isArray(record.candidates)?record.candidates:[];
  const triageOrder=triageByName[name]?.recommendedOrder;
  if(Array.isArray(triageOrder)&&triageOrder.length){
    const rank=new Map(triageOrder.map((id,i)=>[id,i]));
    candidates=[...candidates].sort((a,b)=>{
      const ra=rank.has(a.id)?rank.get(a.id):triageOrder.length;
      const rb=rank.has(b.id)?rank.get(b.id):triageOrder.length;
      return ra-rb;
    });
  }
  const clean=candidates.filter(candidate=>!candidate.relevanceWarning);
  // Shortlisting is allocation-local. Cross-allocation uniqueness belongs at selection/census,
  // not here: suppressing an ID because another beat is comparing it can leave a valid
  // allocation with no review evidence at all. A likely miss gets five candidates because the
  // miss gate requires the top five; a likely selection gets pick + three comparisons.
  const likelyMiss=clean.length===0;
  const limit=likelyMiss?Math.min(5,candidates.length):Math.min(4,candidates.length);
  const ordered=[
    ...clean,
    ...candidates.filter(candidate=>candidate.relevanceWarning),
  ];
  // Reserve uniqueness for the intended primary only. Applying uniqueness to every comparison
  // exhausted the pool and created empty shortlists; applying none made two generic assets the
  // implied pick for 142/194 allocations. Comparisons may repeat, but every allocation starts
  // from a distinct candidate whenever the immutable batch contains one.
  const primary=ordered.find(candidate=>candidate.id&&!usedPrimary.has(candidate.id)) || ordered[0];
  if(primary?.id)usedPrimary.add(primary.id);
  const picks=[
    primary?.id,
    ...ordered.filter(candidate=>candidate.id!==primary?.id).map(candidate=>candidate.id),
  ].filter(Boolean);
  items[name]=[...new Set(picks)].slice(0,limit);
  if(candidates.length&&items[name].length===0)throw new Error(`${name}: candidates exist but no stable candidate IDs can be shortlisted`);
}
fs.writeFileSync(out,JSON.stringify({batchHash:data.batchHash,items},null,2)+'\n');
const counts=Object.values(items).map(ids=>ids.length);
console.log(`SHORTLIST AUTHORED: ${Object.keys(items).length} items, ${counts.reduce((sum,n)=>sum+n,0)} comparisons, ${usedPrimary.size} unique intended primaries, ${counts.filter(n=>n===0).length} true zero-result items`);
