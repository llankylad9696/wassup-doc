import fs from 'node:fs';
const file='assets/history/_review/candidates.json';
const out='assets/history/_review/shortlist.json';
const data=JSON.parse(fs.readFileSync(file,'utf8')); const used=new Set(); const items={};
for(const [name,record] of Object.entries(data.items)){
  const ranked=record.candidates.filter(c=>!used.has(c.id) && !c.relevanceWarning);
  const pool=(ranked.length>=3?ranked:record.candidates.filter(c=>!used.has(c.id)));
  const picks=pool.slice(0,4).map(c=>c.id); picks.forEach(id=>used.add(id)); items[name]=picks;
}
fs.writeFileSync(out,JSON.stringify({batchHash:data.batchHash,items},null,2)+'\n');
console.log(`SHORTLIST AUTHORED: ${Object.keys(items).length} items, ${used.size} unique candidates`);
