import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {writeValidatedCurrentInputBinding} from "./lib/episode_intake.mjs";
import {convertRetainedScript} from "./lib/script_package.mjs";
import {produceP02} from "./p02_narration_alignment.mjs";
import {deriveVisualRequirementSet} from "./p03_requirements.mjs";
import {hashTreatmentRegistrySnapshot} from "./lib/channel_profile_builder.mjs";
import {approvalContentHash,profileHash} from "./lib/channel_profile_validator.mjs";

const episode=assertFixtureEpisode(`EP${String(900+Math.floor(Math.random()*100)).padStart(3,"0")}`);
const root=makeTestTempDir("p02-p03-roundtrip-fixture-"),audio=Buffer.from("retained audio fixture"),audioHash=crypto.createHash("sha256").update(audio).digest("hex");
const scriptText="Workers entered the site and moved stone.";
const packageValue=convertRetainedScript({scriptText,beats:{episodeId:episode,beats:[{id:"beat-one",narration:scriptText,sectionStart:true,sectionTitle:"Opening",claimIds:["claim-one"],entityIds:["entity-one"],dateIds:["date-one"],placeIds:["place-one"],actionIds:["action-one"],sourceRefIds:["source-one"],negativeContextIds:["avoid-one"]}]},claims:[{claimId:"claim-one",text:scriptText,sourceRefIds:["source-one"]}],entities:[{entityId:"entity-one",name:"Workers",type:"group"}],dates:[{dateId:"date-one",label:"The period",startYear:1930,endYear:1931}],places:[{placeId:"place-one",label:"The site"}],actions:[{actionId:"action-one",label:"Entered"}],negativeContext:[{negativeContextId:"avoid-one",mustAvoid:["unrelated scene"]}],sourceRefs:[{sourceRefId:"source-one",url:"https://example.test/source",title:"Retained source"}],standards:{status:"PASS"}});
const write=(rel,value)=>{const file=path.join(root,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.isBuffer(value)||typeof value==="string"?value:JSON.stringify(value,null,2));return file;};
try {
  write("assets/TH_Converted.mp3",audio);
  const words=scriptText.split(/\s+/u),timed=words.map((text,index)=>({wordId:`w-${String(index+1).padStart(6,"0")}`,text:text.replace(/[^\p{L}\p{N}]/gu,""),startMs:index*100,endMs:index*100+80,confidence:0.99}));
  const transcript={audioFile:"assets/TH_Converted.mp3",audioSha256:audioHash,audioDurationMs:2000,sampleRateHz:48000,channels:2,words:timed};
  write(`videos/${episode}/build/transcript/audio.json`,transcript);write(`scripts/${episode}/script_package.v2.json`,packageValue);
  write("build/intake/current_input_binding.json",{schemaVersion:1,status:"bound",episode,jobId:"fixture-job-p02",preparedAt:new Date().toISOString(),audio:{path:"assets/TH_Converted.mp3",source:"fixture/audio.mp3",sha256:audioHash},script:{path:`scripts/${episode}/script.md`,source:"fixture/script.md",sha256:crypto.createHash("sha256").update(scriptText).digest("hex")},reservation:`production/reservations/${episode}/reservation.json`,engineIdentity:null});
  write(`build/intake/${episode}.json`,{inputs:{audio:{file:"assets/TH_Converted.mp3",durationMs:2000}}});
  const context={root,episode,runId:"run-v1-"+"a".repeat(64),runConfig:{engineCommit:"b".repeat(40)}};
  const result=await produceP02(context),alignment=result.outputs.find(row=>row.role==="narration-alignment").payload,binding=result.outputs.find(row=>row.role==="alignment-binding").payload;
  assert.deepEqual(binding.beatWordSpans.map(row=>row.beatId),["beat-one"]);
  const snapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:"c".repeat(64),engineCommit:"b".repeat(40),profileId:"fixture-profile",treatments:[{id:"base-treatment",status:"qualified",qualificationRefs:["d".repeat(64)],requiredDataKinds:[],rendererDependencies:[],fallbackTreatmentIds:[]}]};
  const profile={schemaVersion:"ChannelProfileV2",profileId:snapshot.profileId,version:2,status:"APPROVED",proposalId:"proposal-fixture",channelId:"fixture-channel",evidencePackageId:"evidence-fixture",competitorEvidenceRefs:["evidence-fixture"],userApproval:{statement:"Approved fixture profile",approvedAt:"2026-10-03",contentHash:""},profileHash:"",registrySnapshotHash:hashTreatmentRegistrySnapshot(snapshot),qualificationRefs:["d".repeat(64)],rightsPolicy:{default:"commercial-editorial-cleared",unknownRights:"BLOCK"},fallbackPolicy:{maxDepth:2,allowCrossFamily:false,terminalAction:"BLOCKED"},globalLimits:{maxSimultaneousTreatments:2,maxOverlayCountPerMinute:4,defaultMinSpacingMs:1000},essentialRules:[],optionalRules:[],forbiddenRules:[]};
  profile.userApproval.contentHash=approvalContentHash(profile.userApproval.statement,profile.userApproval.approvedAt);profile.profileHash=profileHash(profile);
  Object.defineProperty(alignment,"__retainedBeatWordSpans",{value:new Map(binding.beatWordSpans.map(row=>[row.beatId,row])),enumerable:false});
  const requirements=deriveVisualRequirementSet({scriptPackage:packageValue,narrationAlignment:alignment,channelProfile:profile,capabilitySnapshot:snapshot});
  assert.deepEqual(requirements.requirements[0].sourceSpan.claimIds,["claim-one"]);
  assert.deepEqual(requirements.requirements[0].sourceSpan.sourceRefIds,["source-one"],"P03 retains the S06 source anchor IDs through timing derivation");
  const original=timed.slice();write(`videos/${episode}/build/transcript/audio.json`,{...transcript,words:[...original,{wordId:`w-${String(original.length+1).padStart(6,"0")}`,text:"unassigned",startMs:700,endMs:780,confidence:0.99}]});
  await assert.rejects(()=>produceP02(context),error=>error.code==="COVERAGE_BLOCK"&&error.unassignedWordRanges?.length===1);
} finally {removeTempDirSafe(root);}
console.log("test_p02_p03_roundtrip: PASS");
