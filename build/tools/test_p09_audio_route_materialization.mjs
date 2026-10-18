import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {audioRouteApproval} from "./lib/p_production_media_services.mjs";
import {captureGeneratedAudio} from "./lib/p_audio_sourcing.mjs";
import {getEpisodeMedia} from "./lib/episode_media_cas.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

// p09-audio-routes-approved-by-audio-registry
// Audio candidates are materialized under the audio source-class registry + P00-frozen audio policy, never under the zero-cost
// visual provider qualification (2026-10-18 rehearsal: Freesound/AI33 audio was refused there, which would block the live P09).
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const relative="build/config/titanic_works_audio_policy.json",bytes=fs.readFileSync(path.join(root,relative));
const context={root,policy:{audioPolicyRef:{path:relative,sha256:crypto.createHash("sha256").update(bytes).digest("hex")}}};
const policy=JSON.parse(bytes.toString("utf8")),registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/audio_source_classes.json"),"utf8"));
for(const cls of registry.classes.filter(row=>policy.sourceClasses.includes(row.id)&&row.useStatus==="APPROVED_USE")){
  for(const kind of cls.kinds)assert.equal(audioRouteApproval({context,providerId:cls.providerIds[0],kind}).ok,true,`${cls.id} (${cls.providerIds[0]}) is approved for ${kind}`);
}
assert.equal(audioRouteApproval({context,providerId:"ai33",kind:"music"}).ok,policy.sourceClasses.includes("suno-ai33-ambience"),"the paid Suno bed route follows the audio policy");
assert.equal(audioRouteApproval({context,providerId:"pexels",kind:"music"}).ok,false,"a visual provider is not an audio route");
assert.equal(audioRouteApproval({context:{...context,policy:{audioPolicyRef:{path:relative,sha256:"0".repeat(64)}}},providerId:"freesound",kind:"sfx"}).code,"AUDIO_POLICY_UNAVAILABLE","changed policy bytes fail closed");
const source=fs.readFileSync(path.join(root,"build/tools/lib/p_production_media_services.mjs"),"utf8");
assert.match(source,/if\(\["music","sfx"\]\.includes\(candidate\.mediaType\)\)\{\s*const verdict=audioRouteApproval/,"materialize routes audio candidates through the audio registry");
// Searched audio downloads directly under its own audio adapter contract; the visual transfer (contract hash + adopted qualification) is visual-only.
const audioBranch=source.slice(source.indexOf('if(["music","sfx"].includes(candidate.mediaType)){'),source.indexOf("}else{",source.indexOf('if(["music","sfx"].includes(candidate.mediaType)){')));
assert.match(audioBranch,/-audio-v1/,"audio branch checks the audio adapter contract");assert.doesNotMatch(audioBranch,/materializePProviderTransfer|readAdoptedProviderQualification/,"audio never uses the visual transfer path");
// p09-generated-audio-captured-at-generation: a Suno bed's bytes are stored once at generation and bound by content hash.
const temp=makeTestTempDir("p09-generated-audio-");
try{
  const audio=Buffer.from("ID3 synthetic generated bed bytes"),context={root:temp,episode:"EP901",runId:`run-v1-${"a".repeat(64)}`};
  const candidate={candidateId:"ai33-suno-fixture",directUrl:"https://cdn.example/clip.mp3?sig=1",technical:{bytes:null},fieldStates:{contentHash:"UNKNOWN",bytes:"UNKNOWN"},contentHash:null};
  const captured=await captureGeneratedAudio({context,candidate,download:async(url,dest)=>{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,audio);}});
  assert.equal(captured.contentHash,crypto.createHash("sha256").update(audio).digest("hex"));assert.equal(captured.fieldStates.contentHash,"VALUE");
  assert.deepEqual(getEpisodeMedia({root:temp,episode:"EP901",sha256:captured.contentHash,extension:".mp3"}),audio,"materialization finds the captured bytes by hash");
  await assert.rejects(captureGeneratedAudio({context,candidate:{...candidate,directUrl:"http://insecure"}}),{code:"PROVIDER_SHAPE_ERROR"});
  await assert.rejects(captureGeneratedAudio({context,candidate,download:async()=>{throw Object.assign(new Error("reset"),{code:"ECONNRESET"});}}),{code:"ECONNRESET"});
  // p09-generated-audio-reused: a bed already generated + captured for this demand is reused; the paid route is never called again.
  const {AUDIO_CLASS_ADAPTERS}=await import("./lib/p_audio_sourcing.mjs"),{putEpisodeMedia}=await import("./lib/episode_media_cas.mjs");
  const demand={demandId:"chapter:c1",kind:"music",role:"vast canyon wind",query:"vast canyon wind",durationSec:42};
  const stored=putEpisodeMedia({root:temp,episode:"EP901",bytes:audio,extension:".mp3"});
  const reuseKey=crypto.createHash("sha256").update(JSON.stringify({adapter:"ai33-suno-bed-v1",demandId:demand.demandId,role:demand.role,durationSec:demand.durationSec})).digest("hex");
  const reuseFile=path.join(temp,"videos","EP901","_work","ai33_reuse","suno",`${reuseKey}.json`);fs.mkdirSync(path.dirname(reuseFile),{recursive:true});
  fs.writeFileSync(reuseFile,JSON.stringify({schemaVersion:1,candidate:{...candidate,contentHash:stored.sha256},extension:".mp3",creditCost:3600}));
  const paidRoute=new Proxy({},{get:()=>async()=>{throw new Error("the paid Suno route must not be called for a reused bed");}});
  const reused=await AUDIO_CLASS_ADAPTERS["suno-ai33-ambience"]({demand,cls:registry.classes.find(row=>row.id==="suno-ai33-ambience"),context,transport:paidRoute});
  assert.equal(reused.creditCost,0);assert.equal(reused.candidates[0].contentHash,stored.sha256,"the stored bed is reused without spending credits");
}finally{removeTempDirSafe(temp);}
console.log("P09 audio route materialization passed");

// p09-selection-offers-only-own-options: a requirement is offered only options bound to its own kind + requirementId.
{
  const {selectPAudioOptions}=await import("./p09_audio_plan.mjs");
  const allocation={allocationId:"alloc",beats:[{beatId:"b1",opportunityIds:["op1"],wordStartMs:0,wordEndMs:1000}]};
  const options=[{optionId:"o-chapter",kind:"music",requirementId:"chapter:c1",candidateId:"cand-1"},{optionId:"o-beat",kind:"music",requirementId:"b1",candidateId:"cand-2"}];
  const requirements=[{kind:"music",requirementId:"chapter:c1",beatId:"b1"},{kind:"music",requirementId:"b1",beatId:"b1"}];
  const auditions=["cand-1","cand-2"].map(candidateId=>({candidateId,decision:"PASS",audioHash:"a".repeat(64),windowHash:"b".repeat(64),window:{startMs:0,endMs:1000},observation:{summary:"fixture",scorecard:{}}}));
  let seen=null;
  const opusClient=async request=>{seen=JSON.parse(request.userText);return {provider:"claude-local",model:"claude-opus-5-5",text:JSON.stringify({selections:seen.available.map(row=>({kind:row.kind,requirementId:row.requirementId,optionId:row.options[0]||null,silenceReason:null}))})};};
  try{await selectPAudioOptions({allocation,options,opusClient,requirements,auditions,root});}catch{/* only the offered options are under test */}
  assert.deepEqual(seen.available.map(row=>[row.requirementId,row.options]),[["chapter:c1",["o-chapter"]],["b1",["o-beat"]]],"each requirement is offered only its own options");
}
console.log("P09 selection binding passed");

// p09-checkpoint-identity-change-redoes-unit: a checkpoint for different inputs is redone; corrupted bytes under the same identity fail closed.
{
  const {audioSelectionCheckpoint,persistAudioSelectionCheckpoint}=await import("./p09_audio_plan.mjs");
  const dir=makeTestTempDir("p09-checkpoint-");
  try{
    const context={root:dir,episode:"EP901",runId:`run-v1-${"c".repeat(64)}`,policy:{}},args={context,allocation:{allocationId:"a",beats:[]},options:[],silencePolicies:[],requirements:[],auditions:[]};
    const first=audioSelectionCheckpoint(args);assert.equal(first.reused,false);
    persistAudioSelectionCheckpoint(first,{options:[],selections:[]});
    assert.equal(audioSelectionCheckpoint(args).reused,true,"unchanged inputs reuse the checkpoint");
    const changed=audioSelectionCheckpoint({...args,allocation:{allocationId:"b",beats:[]}});
    assert.equal(changed.reused,false);assert.equal(changed.replacedStale,true,"changed inputs redo the decision instead of blocking the stage");
    const saved=JSON.parse(fs.readFileSync(first.file,"utf8"));saved.payload.selections.push({kind:"music"});fs.writeFileSync(first.file,JSON.stringify(saved));
    assert.throws(()=>audioSelectionCheckpoint(args),{code:"STALE_CHECKPOINT"},"tampered bytes under the same identity fail closed");
  }finally{removeTempDirSafe(dir);}
}
console.log("P09 checkpoint identity passed");

// p09-escalated-review-evidence-schema: an escalated reviewer carries firstPassResponse + escalation + effectiveVerdict, which both
// audition schemas must admit (2026-10-18 rehearsal: every escalated review was rejected as "unexpected property").
for(const [file,pick] of [["build/schemas/PAudioAuditionV2.schema.json",s=>s.properties.executionEvidence.properties.reviewer],["build/schemas/GeminiPAudioAuditionV1.schema.json",s=>s.properties.reviewer]]){
  const reviewer=pick(JSON.parse(fs.readFileSync(path.join(root,file),"utf8")));
  for(const key of ["firstPassResponse","escalation","effectiveVerdict"])assert.ok(reviewer.properties[key],`${file} admits reviewer.${key}`);
}
console.log("P09 escalated review schema passed");

// p09-sfx-events-never-stack: overlapping SFX requirements collapse to the earliest before sourcing; music is untouched.
{
  const {collapseOverlappingSfx}=await import("./p09_audio_plan.mjs");
  const beats=[{beatId:"b1",opportunityIds:["o1","o2"],wordStartMs:0,wordEndMs:6000},{beatId:"b2",opportunityIds:["o3"],wordStartMs:6000,wordEndMs:9000}];
  const rows=[{kind:"music",requirementId:"chapter:c1",beatId:"b1",wordStartMs:0,wordEndMs:9000},{kind:"sfx",requirementId:"o1",beatId:"b1"},{kind:"sfx",requirementId:"o2",beatId:"b1"},{kind:"sfx",requirementId:"o3",beatId:"b2"},{kind:"sfx",requirementId:"late",beatId:"b1",wordStartMs:3000,wordEndMs:6000}];
  assert.deepEqual(collapseOverlappingSfx(rows,beats).map(row=>row.requirementId),["chapter:c1","o1","o3","late"],"same-start SFX collapse to one; spaced events and music stay");
}
console.log("P09 SFX collapse passed");

// object-canonical-never-hashed-raw: provider_contracts.canonicalJson returns an OBJECT; passing it to Hash.update throws
// ERR_INVALID_ARG_TYPE (W583 in P09, again in the P09 gate 2026-10-18). Any file importing it must hash through sha256().
{
  const offenders=[],walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory()){if(!["node_modules","fixtures"].includes(entry.name))walk(file);continue;}if(!entry.name.endsWith(".mjs"))continue;const text=fs.readFileSync(file,"utf8");if(/import\s*\{[^}]*\bcanonicalJson\b[^}]*\}\s*from\s*"[^"]*provider_contracts\.mjs"/.test(text)&&text.split(/\r?\n/).some(line=>!/^\s*\/\//.test(line)&&/\.update\(\s*canonicalJson\(/.test(line)))offenders.push(path.relative(root,file));}};
  walk(path.join(root,"build/tools"));
  assert.deepEqual(offenders,[],"files hashing provider_contracts.canonicalJson objects raw");
}
console.log("canonical hashing guard passed");

// p09-audio-search-reused: a searched class's result for an episode demand is stored once and reused (stable candidates -> stable
// rights receipts -> reused auditions); generated classes bypass it; empty results are not stored.
{
  const {reusedSearch}=await import("./lib/p_audio_sourcing.mjs");
  const dir=makeTestTempDir("p09-search-reuse-");
  try{
    const context={root:dir,episode:"EP901"},cls={id:"openverse-cc0-cc-by",acquisition:"search"},demand={demandId:"opp-1",kind:"sfx",query:"steel clank"};
    let calls=0;const run=async()=>{calls++;return {candidates:[{candidateId:"openverse-x",provenance:{retrievedAt:new Date(Date.now()+calls).toISOString()}}],code:null};};
    const first=await reusedSearch({context,cls,demand,run}),second=await reusedSearch({context,cls,demand,run});
    assert.equal(calls,1,"the second attempt reuses the stored search");assert.deepEqual(second.candidates,first.candidates,"reused candidates are byte-identical (same retrievedAt)");
    let generated=0;await reusedSearch({context,cls:{id:"suno-ai33-ambience",acquisition:"generated"},demand,run:async()=>{generated++;return {candidates:[]};}});await reusedSearch({context,cls:{id:"suno-ai33-ambience",acquisition:"generated"},demand,run:async()=>{generated++;return {candidates:[]};}});
    assert.equal(generated,2,"generated classes are not cached here");
    let empty=0;const none=async()=>{empty++;return {candidates:[],code:"NO_RESULTS"};};await reusedSearch({context,cls,demand:{...demand,demandId:"opp-2"},run:none});await reusedSearch({context,cls,demand:{...demand,demandId:"opp-2"},run:none});
    assert.equal(empty,2,"empty results are retried, not stored");
  }finally{removeTempDirSafe(dir);}
}
console.log("P09 audio search reuse passed");

// p07-required-enum-params-filled: an omitted required enum parameter is filled from the treatment schema (default, else first value).
{
  const {fillRequiredEnumParameters}=await import("./p07_base_allocation.mjs");
  const registry={treatments:[{id:"object-3d",paramsSchema:{required:["variant","modelFile"],properties:{variant:{type:"string",enum:["turntable","reveal"]},modelFile:{type:"string"}}}},{id:"with-default",paramsSchema:{required:["mode"],properties:{mode:{type:"string",enum:["a","b"],default:"b"}}}}]};
  const filled=fillRequiredEnumParameters("object-3d",[{name:"title",value:"Saturn V"}],{registry});
  assert.deepEqual(filled.filled,[{name:"variant",value:"turntable"}],"first enum value fills an omitted required mode; non-enum params are left to the binder");
  assert.deepEqual(fillRequiredEnumParameters("object-3d",[{name:"variant",value:"reveal"}],{registry}).filled,[],"an editor's choice is kept");
  assert.deepEqual(fillRequiredEnumParameters("with-default",[],{registry}).filled,[{name:"mode",value:"b"}],"a declared default wins over the first enum value");
}
console.log("P07 required enum params passed");
