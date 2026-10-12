import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {numericTokens,spokenNumbers,checkPCrossref} from "./lib/p_crossref_gate.mjs";
import {auditPPremiumGates} from "./lib/p_premium_gates.mjs";
import {auditPChapterComposition} from "./lib/p_chapter_audit.mjs";

test("numeric display forms normalize to their values",()=>{
  for(const [text,value] of [["1,600",1600],["$1,600",1600],["1600",1600],["40%",40],["1.6M",1600000],["726 ft",726],["1931",1931]])
    assert.equal(numericTokens(text)[0].value,value,text);
});
test("spoken English number forms normalize to their values",()=>{
  for(const [words,value] of [["nineteen thirty one",1931],["nineteen thirty-one",1931],["seven hundred and twenty six feet",726],["forty percent",40],["one thousand six hundred",1600],["one point six million",1600000],["two billion",2000000000]])
    assert.ok(spokenNumbers(words.split(" ")).includes(value),words);
});
const card=value=>`<main><div class="clip" data-node-id="n"><span>${value}</span></div></main>`;
test("chapter card traces a year to the chapter narration only",()=>{
  const base={chapterId:"chapter-one",narrationWords:[{text:"nineteen"},{text:"thirty"},{text:"one"}]};
  assert.deepEqual(checkPCrossref({...base,html:card("1931")}),[]);
  assert.match(checkPCrossref({...base,html:card("1932")}).join(" "),/on-screen 1932 is not spoken in chapter chapter-one/);
});
test("only a sourced bound data value can explain an unspoken number",()=>{
  const base={chapterId:"chapter-one",narrationWords:["nothing"],html:card("40.5")};
  const row={status:"RESOLVED",sourceId:"source",provenance:{sourceUrl:"https://example.org"},value:{measurement:40.5}};
  assert.deepEqual(checkPCrossref({...base,boundDataValues:[row]}),[]);
  assert.match(checkPCrossref({...base,boundDataValues:[{...row,sourceId:null}]}).join(" "),/40.5/);
});
test("only lower-left CREDIT labels and source citation strings are exempt",()=>{
  const html=`<main><div class="p-source-credit" data-source-credit="true" data-credit-position="bottom-left">CREDIT: Archive 1932</div><span>1931</span><text class="source">SOURCE · Ledger 1933</text></main>`;
  assert.deepEqual(checkPCrossref({html,chapterId:"one",narrationWords:["nineteen","thirty","one"]}),[]);
  assert.match(checkPCrossref({html:html.replace('data-credit-position="bottom-left"','data-credit-position="top-right"'),chapterId:"one",narrationWords:["nineteen","thirty","one"]}).join(" "),/1932/);
});
test("missing narration fails closed through premium findings",()=>{
  const html=card("1931"),timeline={schemaVersion:"PChapterTimelineV1",durationMs:4000,items:[{id:"n",kind:"designed",startMs:0,durationMs:4000}]};
  assert.match(auditPPremiumGates({html,timeline,config:{chapterId:"one"}}).crossref.join(" "),/narration words unavailable/);
});
test("P11 composition audit blocks an unreferenced rendered card",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"w516-crossref-")),episode="EP900",chapterId="chapter-one";
  try{
    const dir=path.join(root,"videos",episode,"chapters",chapterId);fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,"timeline.json"),JSON.stringify({schemaVersion:"PChapterTimelineV1",durationMs:4000,items:[{id:"n",kind:"designed",startMs:0,durationMs:4000},{id:"chapter-mix-chapter-one",kind:"audio",startMs:0,durationMs:4000}]}));
    const context={episode,runId:"run"},renderGraph={graphHash:"a".repeat(64),nodes:[{nodeId:"n",kind:"visual",treatmentId:"stat-card",wordStartMs:0,wordEndMs:4000}]};
    const chapterInput={chapterId,presentationStartMs:0,presentationEndMs:4000,overlays:[],assets:[]},composition={schemaVersion:"PChapterManifestV1",inputHash:"b".repeat(64)};
    const audit=words=>auditPChapterComposition({root,context,renderGraph,chapterInput,composition,narrationWords:words});
    const put=value=>fs.writeFileSync(path.join(dir,"index.html"),`<main data-composition-id="p11-${episode}-${chapterId}" data-width="1280" data-height="720" style="overflow:hidden"><div class="clip" data-node-id="n" data-safe-zone="true"><span>${value}</span></div></main>`);
    put("1931");assert.equal(audit(["nineteen","thirty","one"]).chapters[0].pass,true);
    put("1932");const failed=audit(["nineteen","thirty","one"]);assert.equal(failed.chapters[0].pass,false);assert.match(failed.findings.join(" "),/premium crossref: cross-reference: on-screen 1932/);
    assert.match(audit(null).findings.join(" "),/narration words unavailable/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("ordinals in the narration back on-screen ordinal numbers (director, 2026-10-12)", () => {
  for (const [words, value] of [["the twenty first dam", 21], ["the third turbine", 3], ["the second spillway", 2], ["its hundredth anniversary", 100]])
    assert.ok(spokenNumbers(words.split(" ")).includes(value), words);
  assert.ok(!spokenNumbers("wait one second".split(" ")).includes(2), "a time-unit 'second' is not the number two");
});
