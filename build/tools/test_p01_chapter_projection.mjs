import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {adaptS06ScriptPackage,projectRetainedScriptGraph} from "./lib/p_retained_adapters.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const episode=assertFixtureEpisode(`EP${String(900+Math.floor(Math.random()*100)).padStart(3,"0")}`);
const beats={episodeId:episode,beats:[
  {id:"opening",narration:"The workers entered the site.",sectionStart:true,sectionTitle:"Opening",claimIds:["claim-a"],sourceRefIds:["source-a"],negativeContextIds:["avoid-a"]},
  {id:"result",narration:"They moved the stone.",sectionStart:true,sectionTitle:"Result",claimIds:["claim-b"],sourceRefIds:["source-b"]},
]};
const claims=[{claimId:"claim-a",text:"Workers entered the site.",sourceRefIds:["source-a"]},{claimId:"claim-b",text:"Workers moved stone.",sourceRefIds:["source-b"]}];
const sources=[{sourceRefId:"source-a",url:"https://example.test/a",title:"A"},{sourceRefId:"source-b",url:"https://example.test/b",title:"B"}];
const anchors=[{anchorId:"anchor-a",beatId:"opening",sourceRefIds:["source-a"]}];
const boundary={episodeId:episode};
const graph=projectRetainedScriptGraph({boundary,beats,claims,sources,anchors});
assert.deepEqual(graph.claims,claims,"retained claim rows preserve their original bytes and IDs");
assert.deepEqual(graph.sources,sources,"retained URLs and titles remain unchanged");
assert.deepEqual(graph.anchors,anchors,"S06 anchor records remain unchanged");
assert.deepEqual(graph.chapters.map(row=>row.beatIds),[["opening"],["result"]]);

// Model fixtures use the producer's strict wire shape, including empty ids.
const wireResponse=value=>({...value,beats:value.beats.map(row=>Object.fromEntries(Object.entries(row).map(([key,item])=>[key,key==="beatId"?item:Array.isArray(item)?{status:"APPLICABLE",ids:item,reason:""}:{...item,ids:[]}])))});
const root=makeTestTempDir("p01-chapter-projection-fixture-");let calls=0;
const lunaClient={getTaskSpec:()=>({maxTokens:900}),call:async(_task,request)=>{
  calls++;
  const body=JSON.parse(request.userText),chapter=body.chapter||JSON.parse(body.request).chapter;
  const row=chapter.beatIds[0];
  const response=calls===1?{chapterId:chapter.chapterId,beats:[{beatId:row,claimIds:Array(25).fill("claim-a"),entityIds:[],dateIds:[],placeIds:[],actionIds:[],sourceRefIds:[],negativeContextIds:[]}]}:{chapterId:chapter.chapterId,beats:[{beatId:row,claimIds:[],entityIds:{status:"NOT_APPLICABLE",reason:"No entity is named in this chapter."},dateIds:[],placeIds:[],actionIds:[],sourceRefIds:[],negativeContextIds:[]}]};
  return {text:JSON.stringify(wireResponse(response)),provider:"fixture-local",model:"gpt-6-luna",routeEvidence:{provider:"fixture-local",selectedModel:"gpt-6-luna",usage:{available:false}}};
}};
let extracted;
try{extracted=await adaptS06ScriptPackage({context:{root,episode,runId:"run-v1-"+"a".repeat(64)},retained:{scriptText:"The workers entered the site. They moved the stone.",beats,claims,sources,anchors,lunaClient,opusClient:{call:async()=>{throw new Error("unexpected adjudication")}}}});
assert.equal(calls,3,"chapters are requested independently and one oversized semantic response receives a repair");
assert.deepEqual(extracted.extractionReceipt.retainedGraph.claims,claims);
assert.deepEqual(extracted.beatContext.map(row=>row.beatId),["opening","result"]);
assert(extracted.beatContext[1].entityIds.status==="NOT_APPLICABLE"&&extracted.beatContext[1].entityIds.reason,"missing applicable context is explicit and explained");
assert.equal(extracted.extractionReceipt.chapterReceipts[0].semanticRepairs.length,1);
await adaptS06ScriptPackage({context:{root,episode,runId:"run-v1-"+"a".repeat(64)},retained:{scriptText:"The workers entered the site. They moved the stone.",beats,claims,sources,anchors,lunaClient,opusClient:{call:async()=>{throw new Error("unexpected adjudication")}}}});
assert.equal(calls,3,"content-keyed completed chapter checkpoints are reused");
const carried=await adaptS06ScriptPackage({context:{root,episode,runId:"run-v1-"+"d".repeat(64)},retained:{scriptText:"The workers entered the site. They moved the stone.",beats,claims,sources,anchors,lunaClient,opusClient:{call:async()=>{throw new Error("unexpected adjudication")}}}});
assert.equal(calls,3,"a new run carries forward content-keyed completed chapter checkpoints from an earlier run (W451C)");
assert.deepEqual(carried.beatContext.map(row=>row.beatId),["opening","result"]);
fs.rmSync(path.join(root,"build","runtime","pipeline",String(episode),"runs"),{recursive:true,force:true});
let failedCalls=0;const oversizedClient={getTaskSpec:()=>({maxTokens:900}),call:async(_task,request)=>{failedCalls++;const body=JSON.parse(request.userText),chapter=body.chapter||JSON.parse(body.request).chapter;return {text:JSON.stringify(wireResponse({chapterId:chapter.chapterId,beats:[{beatId:chapter.beatIds[0],claimIds:Array(25).fill("claim-a"),entityIds:[],dateIds:[],placeIds:[],actionIds:[],sourceRefIds:[],negativeContextIds:[]}]})),provider:"fixture-local",model:"gpt-6-luna",routeEvidence:{provider:"fixture-local",selectedModel:"gpt-6-luna",usage:{available:false}}};}};
await assert.rejects(()=>adaptS06ScriptPackage({context:{root,episode,runId:"run-v1-"+"b".repeat(64)},retained:{scriptText:"The workers entered the site. They moved the stone.",beats,claims,sources,anchors,lunaClient:oversizedClient,opusClient:{call:async()=>{throw new Error("unexpected adjudication")}}}}),error=>error.code==="SCHEMA_MISMATCH"&&error.semanticRepairs?.length===2);
assert.equal(failedCalls,3,"an oversized chapter receives at most two semantic repairs before it blocks");
const mojibake=await adaptS06ScriptPackage({context:{root,episode,runId:"run-v1-"+"c".repeat(64)},retained:{scriptText:"The word is Ã© in the retained source.",beats,claims,sources,anchors,lunaClient,opusClient:{call:async()=>{throw new Error("unexpected adjudication")}}}});
assert.equal(mojibake.extractionReceipt.findings[0]?.code,"MOJIBAKE","mojibake is reported as a finding without rewriting retained prose");
}finally{removeTempDirSafe(root);}
console.log("test_p01_chapter_projection: PASS");
