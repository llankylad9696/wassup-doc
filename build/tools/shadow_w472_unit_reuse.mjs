// Shadow proof, not a hardening test: needs a private channel copy at .tmp/W472-shadow (see plan/orders/W472/W472_contract_reuse_audit.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {shadowContext,offlineTransport} from './shadow_w472_stage_contracts.mjs';
import {extractRetainedContext,projectRetainedScriptGraph} from './lib/p_retained_adapters.mjs';
import {hashCodexValue} from './lib/codex_admission_catalogue.mjs';
import {validateLunaReceipt} from './lib/p_luna_routes.mjs';

const context=shadowContext();
const sourceRoot=context.root;
context.root=fs.mkdtempSync(path.join(sourceRoot,'w472-unit-'));
fs.mkdirSync(path.join(context.root,'build/config'),{recursive:true});
fs.copyFileSync(path.join(sourceRoot,'build/config/llm_routing.json'),path.join(context.root,'build/config/llm_routing.json'));
context.runId=`run-v1-${hashCodexValue(`W472-unit-reuse-${Date.now()}`).slice(7)}`;
const requests=offlineTransport(context);
const dir=path.join(sourceRoot,'scripts',context.episode);
const script=fs.readFileSync(path.join(dir,'script.md'),'utf8');
const beats=JSON.parse(fs.readFileSync(path.join(dir,'beats.json')));
const sources=JSON.parse(fs.readFileSync(path.join(dir,'sources.json')));
const graph=projectRetainedScriptGraph({boundary:context.retainedBoundary,beats,sources});
const evidence={graph,beats,sources};
const call=()=>extractRetainedContext({context,script,evidence});
const first=await call(),initialCalls=requests.length;
const checkpoints=path.join(context.root,'build/runtime/pipeline',context.episode,'runs',context.runId,'p01-context-checkpoints');
const retained=new Map(fs.readdirSync(checkpoints).map(name=>[name,fs.readFileSync(path.join(checkpoints,name))]));
const second=await call();
assert.equal(requests.length,initialCalls,'unchanged P01 input must make zero transport calls');
assert.deepEqual(second,first,'unchanged P01 adapter output must be byte-identical');
const changed=graph.beats[0];
changed.narration+=' The wheel turns.';
changed.anchors={...changed.anchors,objects:[...(changed.anchors?.objects||[]),'wheel']};
const third=await call();
assert.equal(requests.length-initialCalls,1,'one changed beat must rerun only its chapter transport');
assert.equal(fs.readdirSync(checkpoints).length-retained.size,1,'one changed beat must create only its chapter checkpoint');
for(const [name,bytes] of retained)assert.deepEqual(fs.readFileSync(path.join(checkpoints,name)),bytes,'completed checkpoint bytes must be retained');
for(const chapter of graph.chapters.slice(1)) {
  const rows=value=>value.beatContext.filter(row=>chapter.beatIds.includes(row.beatId));
  assert.deepEqual(rows(third),rows(first),`${chapter.chapterId} retained context changed`);
  const receipt=value=>value.extractionReceipt.chapterReceipts.find(row=>row.chapterId===chapter.chapterId);
  assert.deepEqual(receipt(third),receipt(first),`${chapter.chapterId} retained receipt changed`);
}
const callsBeforeCarry=requests.length;
context.runId=`run-v1-${hashCodexValue(`W472-carry-${Date.now()}`).slice(7)}`;
const carried=await call();
assert.equal(requests.length,callsBeforeCarry,'cross-run retention must not call a provider');
for(const receipt of carried.extractionReceipt.chapterReceipts)assert.equal(validateLunaReceipt(receipt.routeEvidence,{context,taskName:'p01-context-extract'}).ok,true,'carried producer receipts must pass the real downstream run admission');
const originalReceipt=carried.extractionReceipt.chapterReceipts[0].routeEvidence;
const forged={...originalReceipt,promptHash:hashCodexValue('changed prompt')};
delete forged.executionHash;forged.executionHash=hashCodexValue(forged);
assert.equal(validateLunaReceipt(forged,{context,taskName:'p01-context-extract'}).ok,false,'rehashing a changed carried receipt must not authenticate it');
const sourceFile=path.join(context.root,'build/runtime/pipeline',context.episode,'model_calls',`${originalReceipt.reusedFrom.identitySha256.slice(7)}.json`);
const sourceBytes=fs.readFileSync(sourceFile);
try{fs.writeFileSync(sourceFile,'{}');assert.equal(validateLunaReceipt(originalReceipt,{context,taskName:'p01-context-extract'}).ok,false,'tampered source reuse evidence must refuse');}finally{fs.writeFileSync(sourceFile,sourceBytes);}
const summary={scope:'P01 real retained-context adapter and production bounded admission',chapters:graph.chapters.length,initialCalls,unchangedCalls:0,changedBeatCalls:requests.length-initialCalls,retainedChapterReceipts:graph.chapters.length-1,crossRunCalls:0,crossRunAdmission:'PASS',tamperRefusal:'PASS',unprovenStages:['P02','P03','P04','P05','P06','P07','P08','P09','P10','P11','P12','P13']};
fs.writeFileSync('plan/orders/W472/evidence/unit-reuse.json',JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary));
