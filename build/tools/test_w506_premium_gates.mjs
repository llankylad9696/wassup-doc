import test from "node:test";
import assert from "node:assert/strict";
import {auditPPremiumGates} from "./lib/p_premium_gates.mjs";

function chapter(nodes=[{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"Clear wording"}],durationMs=4000){
  const html=`<!doctype html><html><head><style>html,body{overflow:hidden}</style></head><body><main data-width="1280" data-height="720">${nodes.map(n=>`<div class="clip" data-node-id="${n.id}" data-start="${(n.startMs/1000).toFixed(3)}" data-duration="${(n.durationMs/1000).toFixed(3)}"><span>${n.copy}</span></div>`).join("")}</main></body></html>`;
  const timeline={schemaVersion:"PChapterTimelineV1",durationMs,items:nodes.map(({id,kind,startMs,durationMs})=>({id,kind,startMs,durationMs}))};
  return {html,timeline};
}
const run=(fixture,config={})=>auditPPremiumGates({...fixture,config});

test("P content duplication catches simultaneous repeated copy",()=>{
  const pass=chapter([{id:"a",kind:"video",startMs:0,durationMs:2000,copy:"Careful source review"},{id:"b",kind:"video",startMs:2000,durationMs:2000,copy:"Careful source review"}]);
  const fail=chapter([{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"Careful source review"},{id:"b",kind:"video",startMs:1000,durationMs:3000,copy:"Careful source review"}]);
  assert.deepEqual(run(pass).contentDupe,[]);assert.match(run(fail).contentDupe.join(" "),/duplicate visible copy/);
});
test("P CSS gate catches uncapped bottom anchor and unreadable style quoting",()=>{
  const pass=chapter();const fail={...pass,html:pass.html.replace("<span>",'<span style="position:absolute;bottom:0;overflow:visible">')};
  assert.deepEqual(run(pass).cssRisk,[]);assert.match(run(fail).cssRisk.join(" "),/bottom anchor/);
});
test("P layout gate applies the S coverage floor to clip union",()=>{
  const pass=chapter();const fail=chapter([{id:"a",kind:"video",startMs:0,durationMs:1000,copy:"Clear wording"}],4000);
  assert.deepEqual(run(pass).layout,[]);assert.match(run(fail).layout.join(" "),/coverage/);
});
test("P prose gate catches production metadata in emitted copy",()=>{
  const pass=chapter();const fail=chapter([{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"BEAT item17_bouillon · EXPLICITLY AUTHORED ASSET"}]);
  assert.deepEqual(run(pass).prose,[]);assert.match(run(fail).prose.join(" "),/production prose/);
});
test("P readability keeps twelve characters per second and one readable clip",()=>{
  const pass=chapter([{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"Clear wording"}]);
  const fail=chapter([{id:"a",kind:"video",startMs:0,durationMs:1000,copy:"A carefully written explanation needs enough reading time"}],4000);
  const config={readableIds:["a"]};assert.deepEqual(run(pass,config).readability,[]);assert.match(run(fail,config).readability.join(" "),/dwell/);
});
test("P render signature caps static holds and automatic accents",()=>{
  const pass=chapter([{id:"a",kind:"image",startMs:0,durationMs:4000,copy:"Clear wording"}]);
  const fail=chapter([{id:"a",kind:"image",startMs:0,durationMs:9000,copy:"Clear wording"}],9000);
  assert.deepEqual(run(pass).renderSignature,[]);assert.match(run(fail).renderSignature.join(" "),/static hold/);
});
test("P on-screen spelling rejects unknown words",()=>{
  const pass=chapter([{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"Clear wording"}]);
  const fail=chapter([{id:"a",kind:"video",startMs:0,durationMs:4000,copy:"Clearr wording"}]);
  assert.deepEqual(run(pass).text,[]);assert.match(run(fail).text.join(" "),/Clearr/);
});
test("P premium audit fails closed on malformed current timeline",()=>{
  const fixture=chapter();fixture.timeline.items=null;
  assert.throws(()=>run(fixture),/PChapterTimelineV1/);
});
