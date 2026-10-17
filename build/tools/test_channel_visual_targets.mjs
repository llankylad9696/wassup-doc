import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {resolveVisualMixTargets,assessAllocationVisualMix,assessRenderGraphVisualMix,requireVisualMixTargets} from "./lib/media_role_policy.mjs";
import {classifyPFailure} from "./lib/p_stage_runtime.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const root=process.cwd();
const read=name=>JSON.parse(fs.readFileSync(path.join(root,"build/config",name),"utf8"));
const policy=read("media_review_policy.json"),lock=read("channel_target_locks.json"),registry=read("treatment_registry.json");
const target=resolveVisualMixTargets(policy,{channel_id:"titanic-works"});
assert.equal(loadChannelTargetLock({root,profile:{channelId:"titanic-works"}}).targetHash,lock.locks["titanic-works"].targetHash,"Titanic Works resolves exactly the locked target object");
assert.deepEqual([target.minimumRealVisualShare,target.minimumMovingFootageShare,target.maximumDesignedShare,target.maximumGeneratedShare,target.maxEvidenceCardShare],[0.55,0.30,0.40,0.02,0.04]);
assert.deepEqual(target.capabilityFloors,{maps:0.06,threeDimensional:0,data:0.05,annotationOverRealMedia:0.10},"user 2026-10-17: no 3D share floor (a topic may have no 3D asset)");
assert.deepEqual(target.availabilityHeroes,[{mediaType:"model3d",category:"threeDimensional",minShotsPerAsset:1}],"user 2026-10-17: every reviewed 3D model gets a hero shot");
{const bad=structuredClone(policy);bad.visualMixTargets.byChannel["titanic-works"].availabilityHeroes=[{mediaType:"model3d",category:"nope",minShotsPerAsset:1}];
assert.throws(()=>resolveVisualMixTargets(bad,{channel_id:"titanic-works"}),/invalid availability heroes/);}
assert.equal(JSON.parse(fs.readFileSync(path.join(root,"build/config/treatment_categories.json"),"utf8")).treatments["camera-rig-depth-stack"].category,"other","a 2.5D depth-stack camera move over a still is not 3D (user 2026-10-17)");
assert.equal(target.variety.maximumSingleTreatmentShare,0.08);
const generic=resolveVisualMixTargets(policy,{channel_id:"different-channel",format:"documentary"});
assert.equal(generic.minimumRealVisualShare,policy.visualMixTargets.defaults.minimumRealVisualShare,"another channel keeps default targets");
assert.equal(generic.capabilityFloors,undefined);
const partial=structuredClone(policy);partial.visualMixTargets.byChannel["titanic-works"].capabilityFloors={maps:0.06};
assert.throws(()=>resolveVisualMixTargets(partial,{channel_id:"titanic-works"}),/partial advanced visual mix targets/);

const temp=makeTestTempDir("channel-target-lock-");
try{
  fs.mkdirSync(path.join(temp,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(temp,"build/config/media_review_policy.json"),JSON.stringify(policy));
  fs.writeFileSync(path.join(temp,"build/config/channel_target_locks.json"),JSON.stringify(lock));
  assert.equal(loadChannelTargetLock({root:temp,profile:{channelId:"titanic-works"}}).targetHash,lock.locks["titanic-works"].targetHash);
  const drift=structuredClone(policy);drift.visualMixTargets.byChannel["titanic-works"].minimumRealVisualShare=0.54;
  fs.writeFileSync(path.join(temp,"build/config/media_review_policy.json"),JSON.stringify(drift));
  assert.throws(()=>loadChannelTargetLock({root:temp,profile:{channelId:"titanic-works"}}),error=>error.code==="CHANNEL_TARGETS_LOCK_MISMATCH","P00 lock loader fails on policy drift");
}finally{removeTempDirSafe(temp);}

const arbitrary=[
  {id:"custom-map",category:"maps"},{id:"custom-object",category:"threeDimensional"},
  {id:"custom-chart",category:"data"},{id:"custom-annotation",category:"annotationOverRealMedia"},
  {id:"custom-still",category:"other",varietyExempt:true},
];
const beats=arbitrary.map((t,i)=>({beatId:`b${i}`,candidateId:`c${i}`,treatmentId:t.id,wordStartMs:i*1000,wordEndMs:(i+1)*1000}));
const candidates=beats.map((beat,i)=>({candidateId:beat.candidateId,mediaType:i===3?"video":"image"}));
const mix=assessAllocationVisualMix({allocation:{beats},candidates,registry:{treatments:arbitrary},targets:target});
assert.deepEqual(mix.capabilityCounts,{maps:1,threeDimensional:1,data:1,annotationOverRealMedia:1},"capability floors derive from registry categories with arbitrary IDs");
// A beat holds several shots: an overlay counts only on the shot whose span contains it (EP001 rehearsal 2026-10-17: one chart per beat
// was counted on all five shots -> 101 false noConsecutiveSameTreatment violations and a 43% chart share).
{const shots=[0,1,2].map(i=>({beatId:"b-multi",candidateId:`shot${i}`,treatmentId:"custom-still",wordStartMs:i*1000,wordEndMs:(i+1)*1000})),shotCandidates=shots.map(row=>({candidateId:row.candidateId,mediaType:"video"}));
const chart={beatId:"b-multi",selectedCandidateId:"shot1",treatmentId:"custom-chart",wordStartMs:1100,wordEndMs:1900};
const multi=assessAllocationVisualMix({allocation:{beats:shots},candidates:shotCandidates,overlays:{overlays:[chart]},registry:{treatments:arbitrary},targets:{...target,variety:{...target.variety,noConsecutiveSameTreatment:true}}});
assert.deepEqual(multi.rows.map(row=>row.treatmentIds),[[],["custom-chart"],[]],"the overlay attaches only to the shot containing it");
assert(!multi.violations.some(row=>row.key==="noConsecutiveSameTreatment"),"one overlay never makes adjacent shots repeat a treatment");}
// availabilityHeroes: a reviewed 3D model in the inventory must be shown in a 3D treatment at least once; none in inventory -> no demand.
{const model={candidateId:"m3d",mediaType:"model3d"},withModel=[...candidates,model];
const unused=assessAllocationVisualMix({allocation:{beats},candidates:withModel,registry:{treatments:arbitrary},targets:target});
assert.deepEqual(unused.violations.filter(row=>row.key==="availabilityHeroes.model3d").map(row=>row.candidateIds),[["m3d"]],"an unused reviewed 3D model is a named miss");
const heroBeats=beats.map(row=>row.treatmentId==="custom-object"?{...row,candidateId:"m3d"}:row);
const used=assessAllocationVisualMix({allocation:{beats:heroBeats},candidates:withModel,registry:{treatments:arbitrary},targets:target});
assert(!used.violations.some(row=>row.key.startsWith("availabilityHeroes")),"a 3D hero shot of the model satisfies the rule");
const asOverlay=assessAllocationVisualMix({allocation:{beats},candidates:withModel,overlays:{overlays:[{beatId:"b0",selectedCandidateId:"m3d",treatmentId:"custom-object",wordStartMs:100,wordEndMs:900}]},registry:{treatments:arbitrary},targets:target});
assert(!asOverlay.violations.some(row=>row.key.startsWith("availabilityHeroes")),"a 3D overlay of the model also counts");
const none=assessAllocationVisualMix({allocation:{beats},candidates,registry:{treatments:arbitrary},targets:target});
assert(!none.violations.some(row=>row.key.startsWith("availabilityHeroes")||row.key==="capabilityFloors.threeDimensional"),"no 3D model available -> 3D may be omitted");}
// Ladder-pending shots belong to the finished cut: maximum shares count them in the denominator, minimum shares do not.
{const capped={...target,variety:{...target.variety,maximumSingleTreatmentShare:0.25}};
const over=assessAllocationVisualMix({allocation:{beats},candidates,registry:{treatments:arbitrary},targets:capped});
assert(!over.violations.some(row=>row.key.startsWith("variety.maximumSingleTreatmentShare")),"one of five shots per treatment is within a 25% cap");
const tight={...target,variety:{...target.variety,maximumSingleTreatmentShare:0.19}};
assert(assessAllocationVisualMix({allocation:{beats},candidates,registry:{treatments:arbitrary},targets:tight}).violations.some(row=>row.key==="variety.maximumSingleTreatmentShare.custom-map"),"1/5 exceeds a 19% cap");
assert(!assessAllocationVisualMix({allocation:{beats},candidates,registry:{treatments:arbitrary},targets:tight,pendingShotCount:1}).violations.some(row=>row.key.startsWith("variety.maximumSingleTreatmentShare")),"pending-shot-denominator: 1/(5+1 pending) is within a 19% cap");}
const noMaps=assessAllocationVisualMix({allocation:{beats:beats.slice(1)},candidates,registry:{treatments:arbitrary},targets:target});
assert(noMaps.violations.some(row=>row.key==="capabilityFloors.maps"));
assert.throws(()=>requireVisualMixTargets(noMaps),error=>error.code==="VISUAL_MIX_TARGET_MISSED"&&/actual .* target/.test(error.message),"allocation below a floor fails with a typed result");
for(const code of ["VISUAL_MIX_TARGET_MISSED","CHANNEL_TARGETS_LOCK_MISMATCH"]){
  const classified=classifyPFailure({error:Object.assign(new Error(`${code} actual 0 target 1`),{code})});
  assert.equal(classified.error.code,code,"stage runtime preserves the target failure type");
  assert.deepEqual(validateSchema(classified.error,JSON.parse(fs.readFileSync(path.join(root,"build/schemas/CommonErrorV1.schema.json"),"utf8"))),[],"target failure is valid receipt evidence");
}
const graph={nodes:[{nodeId:"rendered-base",kind:"visual",beatId:"b0",assetId:"a0",treatmentId:"custom-map",wordStartMs:0,wordEndMs:1000,treatmentParameters:{}}]};
const rendered=assessRenderGraphVisualMix({graph,assetManifest:{assets:[{assetId:"a0",candidateId:"c0",kind:"data"}]},candidates,registry:{treatments:arbitrary},targets:target,expectedAllocation:{beats:[beats[0]]}});
assert(rendered.violations.some(row=>row.key==="minimumRealVisualShare"),"P12 evaluates the compiled graph cut rather than an earlier allocation treatment");
{const categories=JSON.parse(fs.readFileSync(path.join(root,"build/config/treatment_categories.json"),"utf8")).treatments;
assert(registry.treatments.every(row=>typeof categories[row.id]?.category==="string"),"every registered treatment declares a category in treatment_categories.json");
assert(registry.treatments.every(row=>!("category" in row)&&!("varietyExempt" in row)),"categories stay outside treatment rows so treatment identity and qualification hashes are unchanged");}
console.log("test_channel_visual_targets: locked target, drift, registry categories, typed floor, and default fallback passed");
