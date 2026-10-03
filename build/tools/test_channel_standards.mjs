#!/usr/bin/env node
// Synthetic W53 standards generator/enforcement/evolution contract cases.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyStandardsUpdate, auditEpisodeStandards, auditScriptSimilarity,
  buildChannelStandards, competitorSnapshotLearningProposal, evaluateScriptStandards, evaluateVisualStandards, learningProposal,
  validateChannelStandards, validateCompetitorSnapshot, verifyLearningProposalEvidence,
} from "./lib/channel_standards.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("channel-standards-");
const makeEpisodeId=suffix=>["EP",suffix].join("");
const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2)+"\n");};
const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
const channel="synthetic-canal";
const names=["hook_0_30s","build_30_120s","body","final_60s"];
try{
  const winners=Array.from({length:3},(_,index)=>({id:"winner-"+index,title:"How engineers built a bridge over the river",wpm:140+index,sentenceLenMedian:11+index,hookPayoffSec:70+index*5,sections:Array(8).fill("section"),openLoops:["cause","cost","outcome"]}));
  write("research/channels/"+channel+"/summary.json",{scope:"synthetic winner sample",videos:[...winners,{id:"low",performance:"LOWPERFORMER"}],aggregate:{lowPerformer:{id:"low"}},proposedEDIT_DNA:{narration:{wpmRange:[135,150],sentenceLengthCeilingWords:22}}});
  write("research/channels/"+channel+"/edit_dna.json",{slug:channel,channel:"Synthetic Canal",originality:{beatThem:[{weakness:"Flat unlabeled canal stills obscure the route and mechanism.",engineAnswer:["real-route-map","tracked-annotation","3d-cutaway"],qualityBar:"Name and source the locator by thirty seconds; route labels bind both endpoints; all explanatory 3D is labeled."}]},perSection:{}});
  const videos=Array.from({length:3},(_,index)=>({sections:Object.fromEntries(names.map(name=>[name,{cutsPerMinute:12+index,shotLen:{median:3+index*.2}}]))}));
  write("research/channels/"+channel+"/visual_measurements.json",{videosStudied:3,videos,aggregate:Object.fromEntries(names.map((name,index)=>[name,{cutsPerMinute:{p25:12,median:14,p75:16,n:3},shotLenMedianAcrossVideosSec:{p25:2.8,median:3.2,p75:3.8,n:3}}]))});
  write("research/channels/"+channel+"/packaging.md","## Titles\n| **How [country] built [scale] across an impossible place** |\n## Thumbnail rules\n- One focal object.\n- One clear consequence.\n- Three distinct concepts.\n## Chapter rules\n- Rendered chapters only.\n");
  write("research/channels/"+channel+"/comments/improvement_rules.md","## Viewer rules\n- Correct factual claims with primary sources.\n");
  write("research/channels/"+channel+"/video1_brief.md","Measured voice pace and a sourced engineering promise guide the episode.");
  write("build/intelligence/channel_profile.json",{channel_id:channel,name:"Synthetic Canal",domain_strategy:"engineering-megaprojects",audience:{knowledgeLevel:"general",locale:"en-US"}});
  write("production/AUDIENCE_STYLE.md","Synthetic audience fixture.");
  for (const relative of ["build/fixtures/orders/W37/W37-ADAPT.report.md", "build/fixtures/orders/W48/W48-SPOKEN.report.md"]) {
    const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.resolve(relative),target);
  }
  const source=buildChannelStandards({root,channel});
  validateChannelStandards(source);
  const schema=JSON.parse(fs.readFileSync("build/schemas/channel_standards.schema.json","utf8"));
  assert(schema.required.includes("metrics")&&schema.required.includes("variationRequirements"));
  assert(schema.$defs.metric.required.includes("competitorDistribution")&&schema.$defs.metric.required.includes("hardGate"));
  assert.equal(source.sampleCounts.winningTranscripts,3);
  assert.equal(source.sampleCounts.visualVideos,3);
  assert.equal(source.metrics["visual.cutsPerMinute.body"].competitorDistribution.n,3);
  assert.equal(source.metrics["visual.sourceClassShare.stock"].competitorDistribution.status,"not_measured");
  assert(source.beatThem[0].weakness&&source.beatThem[0].engineAnswer.length&&source.beatThem[0].qualityBar);

  const relax=input=>{const doc=structuredClone(input);for(const row of Object.values(doc.metrics)){row.hardGate={floor:0,ceiling:10000};row.variationBand={floor:0,ceiling:10000};}return doc;};
  const broad=relax(source);
  const beatRows=Array.from({length:8},(_,index)=>{
    const id="b"+(index+1),role=["hook","constraint","mechanism","scale","build","failure","tradeoff","outcome"][index];
    const opening=index===0?"The bridge rises above the river, but boats cannot pass. ":"";
    const narration=opening+Array(12).fill("Engineers moved steel through narrow passages while the river pressed overhead.").join(" ");
    return{id,role,sectionStart:true,sectionRole:role,narration,approxDurationSec:12,sourceIds:["source-a"],factual:true,timelineStartSec:index*45,nextEpisodeTease:index===7};
  });
  const beats={beats:beatRows,firstMechanismPayoffSec:72,channelStandards:{hook:{physicalContradictionPhrase:"bridge rises above the river",stakePhrase:"boats cannot pass",promisePhrase:"bridge rises above the river",device:"scale-reveal"},hookDevice:"scale-reveal",sectionOrderVariant:"hook>constraint>mechanism>scale>build>failure>tradeoff>outcome",firstMechanismPayoffSec:72,rehooks:[{timeSec:50},{timeSec:100},{timeSec:150}],openLoops:[{openBeatId:"b1",payoffBeatId:"b3"},{openBeatId:"b2",payoffBeatId:"b4"},{openBeatId:"b3",payoffBeatId:"b6"}],ending:{nextEpisodeTeaseBeatId:"b8"},voiceMeasurement:{fullReadWpm:142},packaging:{thumbnailConceptCoverage:1,chaptersCoverage:1}}};
  const narration=beatRows.map(row=>row.narration).join("\n");
  const scriptText="# How engineers built a bridge over the river\n"+narration;
  const sources={sources:[{id:"source-a",url:"https://example.test/source",title:"Synthetic source",accessedAt:"2026-01-01"}]};
  const title="How engineers built a bridge under the river nobody can cross";
  const clean=evaluateScriptStandards({standards:source,scriptText,narrationText:narration,beatsDoc:beats,sourcesDoc:sources,title});
  assert.equal(clean.ok,true,"script standards synthetic PASS: "+clean.errors.join("; "));
// Re-hook gap is measured on time order, not declaration order (2026-09-26: reversed declarations once reported a phantom gap).  const reversedHooks=JSON.parse(JSON.stringify(beats));reversedHooks.channelStandards.rehooks=[...(beats.channelStandards.rehooks||[])].reverse();  const reversed=evaluateScriptStandards({standards:source,scriptText,narrationText:narration,beatsDoc:reversedHooks,sourcesDoc:sources,title});  assert.equal(reversed.metrics["script.rehookMaxGapSec"].value,clean.metrics["script.rehookMaxGapSec"].value,"re-hook declaration order must not change the measured gap");

  const softStandards=structuredClone(source);
  softStandards.metrics["script.spokenWpm"].target={range:[145,146]};
  const soft=evaluateScriptStandards({standards:softStandards,scriptText,narrationText:narration,beatsDoc:beats,sourcesDoc:sources,title});
  assert.equal(soft.ok,true);
  assert(soft.warnings.some(row=>row.includes("script.spokenWpm")&&row.includes("soft-warn")));

  const hardStandards=structuredClone(source);
  hardStandards.metrics["script.verifiedClaimCoverage"].hardGate={floor:1,ceiling:1};
  hardStandards.metrics["script.verifiedClaimCoverage"].variationBand={floor:1,ceiling:1};
  const unsupported={...beats,beats:beatRows.map((row,index)=>index===0?{...row,sourceIds:["missing-source"]}:row)};
  const hard=evaluateScriptStandards({standards:hardStandards,scriptText,narrationText:narration,beatsDoc:unsupported,sourcesDoc:sources,title});
  assert.equal(hard.ok,false);
  assert(hard.errors.some(row=>row.includes("verifiedClaimCoverage")));

  const fixtureEpisode = makeEpisodeId("001");
  write(`scripts/${fixtureEpisode}/script.md`,scriptText);
  write(`scripts/${fixtureEpisode}/beats.json`,{beats:beatRows.map(row=>({id:row.id,sectionStart:true,sectionRole:row.sectionRole}))});
  const similar=auditScriptSimilarity({root,episode:makeEpisodeId("002"),scriptText,structureFingerprint:clean.structureFingerprint,standards:source});
  assert.equal(similar.ok,false,"exact prior-script reuse must fail similarity");

  const treatmentIds=["map-locator","chart","tracked-annotation","object-3d","archival-still","stock-video","text-card","diagram"];
  const episode=makeEpisodeId("004");
  const plan={episode,durationSec:360,items:beatRows.map((beat,index)=>({beatId:beat.id,scriptBeatId:beat.id,lane:"visual-primary",outcome:"selected",tier:"owned-library",mediaType:"image",productionClass:index===5?"stock":"archival",treatmentId:treatmentIds[index],timelineStartSec:index*45,timelineEndSec:(index+1)*45,sourceIds:["source-a"]}))};
  const storyboard={durationSec:360,beats:beatRows.map((beat,index)=>({id:beat.id,scriptBeatId:beat.id,timelineStartSec:index*45,durationSec:45,factual:true,sourceIds:["source-a"],...( [2,3,5].includes(index)?{payoffBeat:true,heroMoment:{type:"evidence-reveal",rationale:"The payoff exposes the exact evidence that resolves the open engineering question.",audioAccentAllocationId:`payoff-${beat.id}`}}:{}),media:{mediaType:"image",treatmentId:treatmentIds[index],productionClass:index===5?"stock":"archival",sourceIds:["source-a"],durationSec:45,label:index===3?"Illustrative reconstruction":undefined,chartContext:index===1?{source:"Synthetic source",date:"2026",units:"m",definition:"synthetic value"}:undefined,annotationTargetId:index===2?"moving-span":undefined,treatmentParams:index===2?{keyframes:[{x:.2,y:.4},{x:.7,y:.5}],label:"Span",style:"label-follow"}:undefined,evidenceChanges:index===1?[5,10,15,20,25,30,35,40]:undefined}})),audioAllocations:[2,3,5].map(index=>({allocationId:`payoff-b${index+1}`,kind:"sfx",timelineStartSec:index*45-.3,timelineEndSec:index*45+.6}))};
  storyboard.beats[0].heroMoment={type:"evidence-reveal",rationale:"The opening reveals the source detail that explains the engineering stakes."};
  storyboard.beats[0].stakesReveal={sourceId:"source-a",claim:"Boats cannot pass beneath the bridge.",rationale:"The restricted river passage creates the opening engineering stake."};
  storyboard.beats[0].namedPlace="Cape Town";
  storyboard.beats[0].media.motionTreatment="detail-push";
  const reviewPass={episode,verdicts:beatRows.map(beat=>({beat:beat.id,verdict:"PASS"}))};
  const visualRoot=path.join(root,"synthetic-episode");
  fs.mkdirSync(visualRoot,{recursive:true});
  const episodePass=auditEpisodeStandards({root:visualRoot,episode,standards:broad,scriptText,narrationText:narration,beatsDoc:beats,sourcesDoc:sources,title,plan,storyboard,reviewPass});
  assert.equal(episodePass.status,"PASS","script/visual/S27 synthetic PASS: "+episodePass.errors.join("; "));
  assert(episodePass.s27Rubric.some(row=>row.score>0&&row.status==="PASS"));

  const lockedStoryboard=structuredClone(storyboard);
  lockedStoryboard.beats.forEach((row,index)=>{row.timelineStartSec=index*45;row.timelineEndSec=(index+1)*45;row.media.timelineStartSec=index*45;row.media.timelineEndSec=(index+1)*45;});
  lockedStoryboard.beats[0].payoffBeat=true;
  lockedStoryboard.beats[0].heroMoment.audioAccentAllocationId="hero-accent";
  for(const index of [2,3,5])lockedStoryboard.beats[index].heroMoment.audioAccentAllocationId=`payoff-b${index+1}`;
  lockedStoryboard.beats[0].transition={kind:"soft-dissolve",reason:"Carry the river's blocked passage into the mechanism reveal.",audioSupportAllocationId:"seam-accent"};
  lockedStoryboard.audioAllocations=[
    {allocationId:"hero-accent",kind:"sfx",timelineStartSec:.3,timelineEndSec:1.1},
    {allocationId:"seam-accent",kind:"sfx",timelineStartSec:44.8,timelineEndSec:45.4},
    ...[2,3,5].map(index=>({allocationId:`payoff-b${index+1}`,kind:"sfx",timelineStartSec:index*45-.3,timelineEndSec:index*45+.6})),
  ];
  const lockPass=evaluateVisualStandards({standards:broad,storyboard:lockedStoryboard,phase:"lock"});
  assert.equal(lockPass.ok,true,"locked-timeline contracts pass: "+lockPass.errors.join("; "));
  assert.deepEqual(lockPass.coldOpen,{hero:true,movingTreatment:true,stakesReveal:true});
  const canonicalPayoffDoc={beats:[{id:"b1"}],channelStandards:{firstMechanismPayoffBeatId:"b1"}};
  assert.equal(evaluateVisualStandards({standards:broad,storyboard:lockedStoryboard,phase:"lock",beatsDoc:canonicalPayoffDoc}).ok,true,"script-declared first payoff must inherit the hero contract");
  const unmarkedPayoff=structuredClone(lockedStoryboard);unmarkedPayoff.beats[0].payoffBeat=false;
  assert(evaluateVisualStandards({standards:broad,storyboard:unmarkedPayoff,phase:"lock",beatsDoc:canonicalPayoffDoc}).errors.some(message=>message.includes("must be explicitly marked payoffBeat:true")));
  const noPayoffAudio=structuredClone(lockedStoryboard);noPayoffAudio.audioAllocations=noPayoffAudio.audioAllocations.filter(row=>row.allocationId!=="hero-accent");
  assert(evaluateVisualStandards({standards:broad,storyboard:noPayoffAudio,phase:"lock",beatsDoc:canonicalPayoffDoc}).errors.some(message=>message.includes("payoff hero needs a bound audio accent")));
  const staticEvidence=structuredClone(lockedStoryboard);staticEvidence.beats[0].media.evidenceBearing=true;
  assert(evaluateVisualStandards({standards:broad,storyboard:staticEvidence,phase:"lock"}).errors.some(message=>message.includes("static evidence must refresh at least every 6 seconds")));
  staticEvidence.beats[0].media.evidenceChanges=[5,10,15,20,25,30,35,40];
  assert.equal(evaluateVisualStandards({standards:broad,storyboard:staticEvidence,phase:"lock"}).errors.some(message=>message.includes("static evidence must refresh")),false);
  const strictShot=structuredClone(broad);strictShot.metrics["visual.shotLengthSec.body"].hardGate={floor:1,ceiling:4};strictShot.metrics["visual.shotLengthSec.body"].variationBand={floor:1,ceiling:4};
  assert(evaluateVisualStandards({standards:strictShot,storyboard:lockedStoryboard,phase:"lock"}).errors.some(message=>message.includes("locked shot length")));
  const strictMapShare=structuredClone(broad);strictMapShare.metrics["visual.familyShare.map"].hardGate={floor:0,ceiling:.1};strictMapShare.metrics["visual.familyShare.map"].variationBand={floor:0,ceiling:.1};
  assert(evaluateVisualStandards({standards:strictMapShare,storyboard:lockedStoryboard,phase:"lock"}).errors.some(message=>message.includes("visual.familyShare.map")));
  const invalidChart=structuredClone(lockedStoryboard);invalidChart.beats[1].media.evidenceChanges=[5,46];
  assert(evaluateVisualStandards({standards:broad,storyboard:invalidChart,phase:"lock"}).errors.some(message=>message.includes("chart evidence changes must be finite offsets inside the locked hold")));
  const badRoute=structuredClone(lockedStoryboard);
  Object.assign(badRoute.beats[0].media,{routeClaim:true,origin:"Harare",destination:"Bulawayo",claim:"Route from Harare to Bulawayo",treatmentId:"map-route",treatmentParams:{startLabel:"Bulawayo",endLabel:"Harare",coordinates:[[31,-18],[28,-25]],attribution:"Source: fixture"}});
  assert(evaluateVisualStandards({standards:broad,storyboard:badRoute,phase:"lock"}).errors.some(message=>message.includes("route claim must bind ordered origin and destination")));
  const badSeam=structuredClone(lockedStoryboard);badSeam.beats[0].transition.audioSupportAllocationId="missing-accent";
  assert(evaluateVisualStandards({standards:broad,storyboard:badSeam,phase:"lock"}).errors.some(message=>message.includes("needs a bound SFX/audio accent")));
  const badOpening=structuredClone(lockedStoryboard);badOpening.beats[0].stakesReveal.sourceId="wrong-source";
  assert.equal(evaluateVisualStandards({standards:broad,storyboard:badOpening,phase:"lock"}).coldOpen.stakesReveal,false);
  const badPlace=structuredClone(lockedStoryboard);badPlace.beats[0].media.treatmentId="chart";
  assert(evaluateVisualStandards({standards:broad,storyboard:badPlace,phase:"lock"}).errors.some(message=>message.includes("visual.firstPlaceLocatorSec")));

  const driftRoot=path.join(root,"drift-episode");fs.mkdirSync(driftRoot,{recursive:true});
  const driftStandards=relax(source);
  driftStandards.metrics["script.spokenWpm"].variationBand={floor:135,ceiling:150};
  for(let index=1;index<=3;index++){
    const ep="EP00"+index,values={"script.spokenWpm":200,"script.firstMechanismPayoffSec":100,"visual.cutsPerMinute.body":12};
    const varied=index===1?"old-a":index===2?"old-b":"old-c";
    write(path.join("drift-episode","videos",ep,"standards_audit.json"),{status:"PASS",channel:{slug:channel},observedMetrics:values,variation:{hookDevice:varied,sectionOrderVariant:varied,visualOpener:varied}});
  }
  const drift=auditEpisodeStandards({root:driftRoot,episode,standards:driftStandards,scriptText,narrationText:narration,beatsDoc:beats,sourcesDoc:sources,title,plan,storyboard,reviewPass});
  assert.equal(drift.status,"FAIL");
  assert(drift.errors.some(row=>row.includes("rolling mean outside variation band")));

  const evidence=[{path:"research/channels/"+channel+"/summary.json",sha256:digest(fs.readFileSync(path.join(root,"research/channels/"+channel+"/summary.json"))),claim:"Synthetic retention cohort"}];
  const proposal=learningProposal({channel,source:"retention-learn",sampleCounts:{videos:5,events:20},changes:[{metricPath:"script.firstMechanismPayoffSec",proposedTarget:110,sampleCounts:{videos:5,events:20},rationale:"synthetic evidence update",provenance:evidence}],evidence});
  assert.equal(verifyLearningProposalEvidence(root,proposal),true);
  const staleProposal=structuredClone(proposal);staleProposal.evidence[0].sha256="0".repeat(64);
  assert.throws(()=>verifyLearningProposalEvidence(root,staleProposal),/hash changed/);
  const update=applyStandardsUpdate(source,proposal,{proposalSha256:digest(JSON.stringify(proposal))});
  assert.equal(update.after.version,2);
  assert.equal(update.after.metrics["script.firstMechanismPayoffSec"].target,110);
  assert.equal(update.after.updateHistory.length,1);
  const insufficient={...proposal,sampleCounts:{videos:4,events:10},changes:proposal.changes.map(row=>({...row,sampleCounts:{videos:4,events:10}}))};
  assert.throws(()=>applyStandardsUpdate(source,insufficient),/sample gate/);
  const commentProposal=learningProposal({channel,source:"comments-learn",sampleCounts:{videos:5,comments:100},changes:[{metricPath:"antiTemplate.maxNgramJaccard",proposedTarget:.4,sampleCounts:{videos:5,comments:100},rationale:"synthetic repetition feedback",provenance:evidence}],evidence});
  assert.equal(applyStandardsUpdate(source,commentProposal).after.antiTemplate.maxNgramJaccard,.4);
  const competitorSnapshot={schemaVersion:1,kind:"competitor-snapshot",channel,providers:["vidIQ","NexLev"],snapshotDate:"2026-09-25",capturedAt:"2026-09-25T10:00:00.000Z",sampleCount:5,samples:Array.from({length:5},(_,index)=>({videoId:"competitor-video-"+index,provider:index%2?"vidIQ":"NexLev",observedAt:"2026-09-25T09:00:00.000Z",metrics:{"script.firstMechanismPayoffSec":90+index*10}}))};
  write("research/channels/"+channel+"/competitor_snapshot_2026-09-25.json",competitorSnapshot);
  const snapshotPath="research/channels/"+channel+"/competitor_snapshot_2026-09-25.json";
  const competitorProposal=competitorSnapshotLearningProposal({root,channel,snapshotPath,standards:source});
  assert.equal(validateCompetitorSnapshot(competitorSnapshot,{channel}).sampleCount,5);
  assert.equal(competitorProposal.source,"competitor-snapshot");assert.equal(competitorProposal.status,"proposal-only");assert.equal(competitorProposal.changes[0].proposedTarget,110);
  assert.equal(verifyLearningProposalEvidence(root,competitorProposal),true);
  assert.equal(source.version,1,"building a competitor proposal must leave current standards unchanged");
  assert.throws(()=>applyStandardsUpdate(source,competitorProposal,{proposalSha256:digest(JSON.stringify(competitorProposal))}),/proposal-only until exact-hash/);
  const competitorBytes=JSON.stringify(competitorProposal,null,2)+"\n",competitorHash=digest(competitorBytes);
  const approvedCompetitor=applyStandardsUpdate(source,competitorProposal,{proposalSha256:competitorHash,directorApproval:{channel,fromVersion:source.version,proposalSha256:competitorHash,decisionId:"synthetic-director-approval",authorityMode:"astra"}});
  assert.equal(approvedCompetitor.after.metrics["script.firstMechanismPayoffSec"].target,110);
  write("research/channels/"+channel+"/competitor_snapshot_small.json",{...competitorSnapshot,sampleCount:4,samples:competitorSnapshot.samples.slice(0,4)});
  assert.throws(()=>competitorSnapshotLearningProposal({root,channel,snapshotPath:"research/channels/"+channel+"/competitor_snapshot_small.json",standards:source}),/at least five/);
  assert.throws(()=>validateCompetitorSnapshot({...competitorSnapshot,samples:[...competitorSnapshot.samples.slice(0,4),{...competitorSnapshot.samples[0]}]}),/unique/);
  console.log("CHANNEL STANDARDS TEST PASS: synthetic generation, hard fail, soft warning, similarity, drift, and evidence update");
}finally{
  const resolvedRoot=path.resolve(root),resolvedTmp=path.resolve(os.tmpdir());
  if(!resolvedRoot.startsWith(resolvedTmp+path.sep))throw new Error("synthetic test cleanup escaped OS temp directory");
  removeTempDirSafe(root);
}
