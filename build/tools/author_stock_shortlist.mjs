import fs from 'node:fs';
const file='assets/history/_review/candidates.json';
const out='assets/history/_review/shortlist.json';
const data=JSON.parse(fs.readFileSync(file,'utf8')); const items={};
for(const [name,record] of Object.entries(data.items)){
  const candidates=Array.isArray(record.candidates)?record.candidates:[];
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
  const picks=[...new Set(ordered.map(candidate=>candidate.id).filter(Boolean))].slice(0,limit);
  if(candidates.length&&picks.length===0)throw new Error(`${name}: candidates exist but no stable candidate IDs can be shortlisted`);
  items[name]=picks;
}
fs.writeFileSync(out,JSON.stringify({batchHash:data.batchHash,items},null,2)+'\n');
const counts=Object.values(items).map(ids=>ids.length);
console.log(`SHORTLIST AUTHORED: ${Object.keys(items).length} items, ${counts.reduce((sum,n)=>sum+n,0)} comparisons, ${counts.filter(n=>n===0).length} true zero-result items`);
