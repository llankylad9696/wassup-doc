import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {planBeatShots} from "./lib/shot_pacing.mjs";
import {planVisualMixRepair} from "./lib/p07_mix_repair.mjs";
import {segmentsFromAllocation,narrationSpans,assessOriginality} from "./lib/platform_compliance.mjs";
import {validateP07} from "./lib/p_stage_gates/P07.mjs";
import {digest} from "./lib/p_stage_gate_common.mjs";

const projectRoot=fileURLToPath(new URL("../../",import.meta.url));
const RULE_ID="platform-compliance-selection-time-p03-p07";
const band={minMs:1000,targetMs:3000,maxMs:6000};

// Word starts inside each ceiling keep every emitted shot at or below the hard limit.
{
  const wordStartsMs=Array.from({length:13},(_,index)=>index*2500);
  const shots=planBeatShots({wordStartsMs,presentationStartMs:0,presentationEndMs:32500,band,maxShotMs:10000});
  assert(shots.length>1);
  assert(shots.every(row=>row.presentationEndMs-row.presentationStartMs<=10000));
}

// No inner word start can honor the ceiling; P03 carries this as an overlay-required unit.
{
  const shots=planBeatShots({wordStartsMs:[0],presentationStartMs:0,presentationEndMs:14000,band,maxShotMs:10000});
  assert.deepEqual(shots,[{firstWordIndex:0,presentationStartMs:0,presentationEndMs:14000,ceilingUncut:true}]);
}

// A five-shot, forty-five-second third-party sequence: adding an annotation repairs original-element share;
// removing the separator would join all forty-five seconds and add a run violation, so that swap is rejected.
{
  const candidate={candidateId:"archive-candidate",mediaType:"video",providerId:"archive",sourceItemKey:"archive-item",uploaderKey:"archive-uploader"};
  const candidates=[candidate],registry={treatments:[{id:"footage",category:"other"},{id:"annotation",category:"annotation"}]};
  const boundSources={caption:"claim-source-annotation"};
  const allocation={beats:Array.from({length:5},(_,index)=>({beatId:`b${index}`,wordStartMs:index*9000,wordEndMs:(index+1)*9000,candidateId:candidate.candidateId,treatmentId:index===2?"annotation":"footage",
    ...(index===2?{parameterOptions:[{name:"caption",value:"The source-bound detail"},{name:"catalogSlotBindingSources",value:boundSources}]}:{})}))};
  const alignment={audio:{durationMs:45000},words:[{startMs:0,endMs:45000}]};
  const policy={maxThirdPartyShotMs:10000,maxThirdPartyRunMs:40000,minOriginalElementShare:0.3,maxUnnarratedThirdPartyMs:4000,minNarrationCoverage:0.85,maxSourceItemShare:0.08,maxSourceUploaderShare:0.2,maxQuotedNarrationShare:0.15};
  const measure=value=>assessOriginality({segments:segmentsFromAllocation({allocation:value,candidates,registry}),narration:narrationSpans(alignment),runtimeMs:alignment.audio.durationMs,policy});
  assert.equal(segmentsFromAllocation({allocation,candidates,registry}).find(row=>row.startMs===18000)?.hasOriginalElement,true,"P07 projects the selected catalog slot source refs onto its beat node");
  assert.equal(segmentsFromAllocation({allocation,candidates,registry}).filter(row=>row.origin==="third-party").reduce((sum,row)=>sum+row.endMs-row.startMs,0),45000);
  const unitOptions=new Map(allocation.beats.map(row=>[`${row.beatId}@${row.wordStartMs}`,[{candidateId:candidate.candidateId,treatmentId:row.treatmentId}]]));
  unitOptions.get("b1@9000").push({candidateId:candidate.candidateId,treatmentId:"annotation",parameterOptions:[{name:"catalogSlotBindingSources",value:{caption:"claim-source-repair"}}]});
  unitOptions.get("b2@18000").push({candidateId:candidate.candidateId,treatmentId:"footage"});
  const repair=planVisualMixRepair({allocation,unitOptions,candidates,registry,originalityViolations:value=>measure(value).violations.length,originalityViolationKeys:value=>measure(value).violations.map(({rule,actual,limit,atMs})=>({key:rule,actual,target:limit,atMs}))});
  assert.equal(repair.swaps.length,1);
  assert.equal(repair.swaps[0].beatId,"b1");
  assert.equal(repair.swaps[0].to.treatmentId,"annotation");
  assert.equal(repair.swaps[0].to.parameterOptions[0].name,"catalogSlotBindingSources","the P07 annotation alternative carries its bound source IDs");
  assert(repair.before.some(row=>row.key==="minOriginalElementShare"));
  assert(!repair.after.some(row=>row.key==="maxThirdPartyRunMs"));
  const lengthened={...allocation,beats:allocation.beats.map(row=>row.beatId==="b2"?{...row,treatmentId:"footage"}:row)};
  assert(measure(lengthened).violations.some(row=>row.rule==="maxThirdPartyRunMs"&&row.actual===45000));
  assert(!repair.swaps.some(row=>row.beatId==="b2"&&row.to.treatmentId==="footage"));
}

// The P07 gate independently rejects a twelve-second third-party shot against the frozen channel policy.
{
  const temp=makeTestTempDir("w688b-p07-gate-");
  try{
    const receipts=path.join(temp,"receipts"),artifacts=path.join(temp,"artifacts");
    fs.mkdirSync(receipts,{recursive:true});fs.mkdirSync(artifacts,{recursive:true});
    const writeJson=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(value)}\n`);};
    const candidatesFile=path.join(artifacts,"candidates.json"),alignmentFile=path.join(artifacts,"alignment.json");
    writeJson(candidatesFile,{items:[{candidateId:"gate-archive",mediaType:"video",providerId:"archive",sourceItemKey:"gate-item",uploaderKey:"gate-uploader"}]});
    writeJson(alignmentFile,{audio:{durationMs:12000},words:[{wordId:"w-000001",startMs:0,endMs:12000}]});
    const relative=file=>path.relative(projectRoot,file).replaceAll("\\","/");
    writeJson(path.join(receipts,"P06.json"),{outputs:[{role:"candidates",path:relative(candidatesFile)}]});
    writeJson(path.join(receipts,"P02.json"),{outputs:[{role:"narration-alignment",path:relative(alignmentFile)}]});
    const result=validateP07({context:{root:projectRoot,episode:"fixture-episode",runId:"fixture-run",paths:{receipts},profile:{channelId:"titanic-works"},runConfig:{inputHashes:{"build/config/platform_compliance_policy.json":digest(path.join(projectRoot,"build/config/platform_compliance_policy.json"))}}},outputs:[{role:"allocation",payload:{schemaVersion:"StoryboardAllocationV1",allocationId:"allocation-fixture",beats:[{beatId:"beat",wordStartMs:0,wordEndMs:12000,candidateId:"gate-archive",treatmentId:"still-motion"}]}}]});
    assert(result.errors.some(error=>error==="PLATFORM_COMPLIANCE_VIOLATION maxThirdPartyShotMs actual 12000 limit 10000 at 0"),result.errors.join("\n"));
  }finally{removeTempDirSafe(temp);}
}

assert.equal(RULE_ID,"platform-compliance-selection-time-p03-p07");
console.log("test_w688b_selection_limits: PASS (P03 ceiling and uncut marker, P07 originality-aware repair, P07 compliance gate)");
