const fs=require("fs");const set=JSON.parse(fs.readFileSync("set.json"));const sc=new Map(JSON.parse(fs.readFileSync("scores.json")).map(r=>[r.key,r]));
const metric=process.argv[2]||"max";
const rows=set.filter(r=>sc.has(r.key)).map(r=>({...r,s:sc.get(r.key)[metric]}));
const pos=g=>g==="IDEAL"||g==="SUBSTITUTE";
function auc(rs,f){const s=[...rs].sort((a,b)=>a.v-b.v);let P=0,N=0,rank=0;s.forEach((r,i)=>{if(f(r)){P++;rank+=i+1}else N++});return (rank-P*(P+1)/2)/(P*N)}
// within-requirement centred
const byReq=new Map();for(const r of rows){if(!byReq.has(r.req))byReq.set(r.req,[]);byReq.get(r.req).push(r)}
for(const g of byReq.values()){const m=g.reduce((a,r)=>a+r.s,0)/g.length;for(const r of g)r.c=r.s-m}
const glob=rows.map(r=>({...r,v:r.s})),cen=rows.map(r=>({...r,v:r.c}));
console.log("n",rows.length,"metric",metric);
console.log("AUC global IDEAL+SUB vs rest",auc(glob,r=>pos(r.grade)).toFixed(3),"| accept(incl GENERIC) vs REJECT",auc(glob.filter(r=>r.grade!=="GENERIC"||1),r=>r.grade!=="REJECT").toFixed(3));
console.log("AUC centred-in-req IDEAL+SUB",auc(cen,r=>pos(r.grade)).toFixed(3),"| accept vs REJECT",auc(cen,r=>r.grade!=="REJECT").toFixed(3));
for(const [name,arr] of [["global",glob],["centred",cen]]){const p=arr.filter(r=>r.grade!=="REJECT").map(r=>r.v).sort((a,b)=>a-b),rej=arr.filter(r=>r.grade==="REJECT");
 for(const keep of [1,0.99,0.98,0.95]){const t=p[Math.floor((1-keep)*p.length)]-1e-9;const dropped=rej.filter(r=>r.v<t).length;const lostIdeal=arr.filter(r=>pos(r.grade)&&r.v<t).length;console.log(name,"keep",keep,"of accepts: drops",dropped,"/",rej.length,"rejects ("+(100*dropped/rej.length).toFixed(1)+"%), loses IDEAL+SUB",lostIdeal)}}
// first-accept position: random expectation vs siglip order
let rnd=0,sig=0,n=0;for(const g of byReq.values()){const k=g.filter(r=>r.grade!=="REJECT").length;if(!k||g.length<3)continue;n++;rnd+=(g.length+1)/(k+1);const o=[...g].sort((a,b)=>b.s-a.s);sig+=o.findIndex(r=>r.grade!=="REJECT")+1}
console.log("reqs",n,"mean judgements to first accept: random",(rnd/n).toFixed(2),"siglip order",(sig/n).toFixed(2));
