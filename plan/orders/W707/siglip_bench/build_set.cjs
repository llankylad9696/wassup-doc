const fs=require("fs"),path=require("path");
const ep="C:/Users/munya/Desktop/TQP hyper/channels/titanic-works/build/runtime/pipeline/EP001";
const sheets=path.join(ep,"checks_cache/judge_sheets");const out=new Map();
const find=(o,k,d=0)=>{if(!o||typeof o!=="object"||d>8)return null;if(o[k]!=null)return o[k];for(const v of Object.values(o)){const r=find(v,k,d+1);if(r!=null)return r;}return null;};
for(const run of fs.readdirSync(path.join(ep,"runs"))){const dir=path.join(ep,"runs",run,"checks/units");if(!fs.existsSync(dir))continue;
 for(const f of fs.readdirSync(dir)){let r;try{r=JSON.parse(fs.readFileSync(path.join(dir,f),"utf8"))}catch{continue}
  const va=r.reviewed?.check?.visualAssessment;if(!va?.grade||!va.imageSha256)continue;
  const img=path.join(sheets,va.imageSha256+".jpg");if(!fs.existsSync(img))continue;
  const req=r.reviewed.checkContext?.requirement||{};const ideal=find(req,"idealShot");const subject=find(req,"subject");
  const q=ideal||subject;if(!q)continue;
  const key=va.judgementKey||va.imageSha256+"|"+req.opportunityId;
  out.set(key,{key,grade:va.grade,model:va.model,img,query:String(q).slice(0,300),req:req.opportunityId,cand:r.reviewed.checkedCandidate?.candidateId,provider:r.reviewed.checkedCandidate?.providerId,mediaType:r.reviewed.checkedCandidate?.mediaType});}}
const rows=[...out.values()];fs.writeFileSync("set.json",JSON.stringify(rows));
const c={};for(const r of rows)c[r.grade]=(c[r.grade]||0)+1;console.log(rows.length,c,new Set(rows.map(r=>r.req)).size,"reqs");
