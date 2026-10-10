import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {deriveAudioDemands,rankAudioClasses,sourcePAudioCandidates,checkPAudioCandidates} from "./lib/p_audio_sourcing.mjs";
import {canonicalHash,loadAudioSourceClassRegistry} from "./lib/audio_source_classes.mjs";
import {discoverAudioOptions} from "./p09_audio_plan.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const registry=loadAudioSourceClassRegistry().registry,policy=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/titanic_works_audio_policy.json"),"utf8"));
const hex=value=>crypto.createHash("sha256").update(String(value)).digest("hex");
const fixtureEpisode=assertFixtureEpisode("EP"+900);
const runId=`run-v1-${hex("fixture-run")}`;
function candidate(providerId,itemId,license,query="impact"){
  const requestHash=hex(`${providerId}/${itemId}/${query}`),contractHash=hex(`${providerId}-contract`),url=`https://fixture.invalid/${itemId}`;
  return {schemaVersion:"2.0.0",candidateId:`${providerId}-${itemId}`,providerId,providerItemId:String(itemId),mediaType:"sfx",sourceUrl:url,directUrl:url,thumbnailUrl:null,rights:{status:"KNOWN",license,statement:"fixture rights",evidenceUri:url},technical:{mimeType:"audio/mpeg",codec:"mp3",bytes:null,width:null,height:null,durationMs:3000,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["impact"],matchedTerms:["impact"],coverage:1,score:100,warning:false},contentHash:null,requestHash,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"UNKNOWN",codec:"UNKNOWN",bytes:"UNKNOWN",width:"NOT_APPLICABLE",height:"NOT_APPLICABLE",durationMs:"VALUE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"UNKNOWN",contentHash:"UNKNOWN"},provenance:{contractHash,requestHash,rawRecordHash:hex(itemId),queryVariantId:`q-${itemId}`,retrievedAt:"2026-10-08T00:00:00.000Z"},transferRecipe:{providerId,providerItemId:String(itemId),recordUri:url,adapterHash:hex("adapter"),contractHash,sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}}};
}

test("P09 audio demands are chapter beds and bounded allocated event cues",()=>{
  const allocation={beats:[{beatId:"b-a",wordStartMs:0,wordEndMs:10000,treatmentId:"map-route",text:"a route across a harbor"},{beatId:"b-b",wordStartMs:10000,wordEndMs:30000,treatmentId:"callout",text:"impact"}]};
  const alignment={chapters:[{chapterId:"c-a",startMs:0,endMs:15000},{chapterId:"c-b",startMs:15000,endMs:30000}],words:Array.from({length:30},(_,i)=>({startMs:i*1000,endMs:(i+1)*1000}))};
  const opportunities=[{opportunityId:"op-route",beatId:"b-a",kind:"visual"},{opportunityId:"op-impact",beatId:"b-b",trigger:"impact"},{opportunityId:"op-action",beatId:"b-b",kind:"action"}];
  const demands=deriveAudioDemands({allocation,alignment,opportunities,audioPolicy:policy});
  assert.deepEqual(demands.map(row=>row.demandId),["chapter:c-a","op-route","op-impact","op-action","chapter:c-b"].sort((a,b)=>demands.find(x=>x.demandId===a).wordStartMs-demands.find(x=>x.demandId===b).wordStartMs||a.localeCompare(b)));
  assert.equal(demands.filter(row=>row.kind==="sfx").length,3);
  assert.equal(demands.find(row=>row.demandId==="op-route").query,"whoosh");
});

test("audio class ranking and injected SFX discovery are explicit and license filtered",async()=>{
  const music=rankAudioClasses({registry,audioPolicy:policy,kind:"music"}),sfx=rankAudioClasses({registry,audioPolicy:policy,kind:"sfx"});
  // W467 bound the AI33 ambience class to the user's W451 decision ("re-enable AI33 and spend as is needed").
  assert.notEqual(music.find(row=>row.classId==="suno-ai33-ambience").code,"CLASS_BLOCKED");
  assert.equal(sfx.find(row=>row.classId==="hyperframes-sfx").code,"CLASS_BLOCKED");
  assert.equal(sfx.find(row=>row.classId==="freesound-sfx").selected,true);
  const demand={demandId:"event-impact",kind:"sfx",chapterId:null,beatId:"beat",wordStartMs:0,wordEndMs:500,query:"impact",cueKind:"impact"};
  const result=await sourcePAudioCandidates({context:{episode:fixtureEpisode,runId},demands:[demand],registry,registryHash:canonicalHash(registry),audioPolicy:policy,audioPolicyHash:`sha256:${hex("policy")}`,transports:{"owned-sfx-kit":async()=>({candidates:[candidate("owned-library","whoosh","owned")] }),"openverse-cc0-cc-by":async()=>({results:[{id:"zero",title:"impact",url:"https://fixture.invalid/zero.mp3",license:"cc0"},{id:"by",title:"impact by attribution",url:"https://fixture.invalid/by.mp3",license:"cc-by"},{id:"nc",title:"impact noncommercial",url:"https://fixture.invalid/nc.mp3",license:"by-nc"}] }),"freesound-sfx":async()=>({candidates:[{...candidate("freesound","free","cc0"),license:"cc0"},{...candidate("freesound","by","cc-by"),license:"Attribution"},{...candidate("freesound","nc","cc-by"),license:"Attribution NonCommercial"}]})}});
  assert(result.candidates.length>=3);assert(result.candidates.every(row=>validateCandidateV2(row).length===0));
  const attempts=result.ledger.demands[0].attempts;assert.equal(attempts.find(row=>row.classId==="owned-sfx-kit").status,"resolved");assert.equal(attempts.find(row=>row.classId==="openverse-cc0-cc-by").code,"LICENSE_FILTERED");assert.equal(attempts.find(row=>row.classId==="freesound-sfx").code,"LICENSE_FILTERED");
  const schema=JSON.parse(fs.readFileSync(path.join(ROOT,"build/schemas/PAudioSourcingLedgerV1.schema.json"),"utf8"));assert.deepEqual(validateSchema(result.ledger,schema),[]);const unsigned={...result.ledger};delete unsigned.ledgerHash;assert.equal(result.ledger.ledgerHash,canonicalHash(unsigned));
});

test("absent owned kit and blocked bed are recorded with typed outcomes",async()=>{
  const demands=[{demandId:"chapter:c",kind:"music",chapterId:"c",beatId:"b",wordStartMs:0,wordEndMs:10000,query:"forest"},{demandId:"event",kind:"sfx",chapterId:null,beatId:"b",wordStartMs:1000,wordEndMs:1200,query:"whoosh",cueKind:"whoosh"}];
  const context={episode:fixtureEpisode,runId,root:fs.mkdtempSync(path.join(os.tmpdir(),"p-audio-empty-"))};
  // The blocked-bed branch stays covered with an explicitly blocked copy of the registry (the committed one is authorised).
  const blockedRegistry=structuredClone(registry),bed=blockedRegistry.classes.find(row=>row.id==="suno-ai33-ambience");bed.useStatus="BLOCKED";bed.useAuthority=null;
  const result=await sourcePAudioCandidates({context,demands,registry:blockedRegistry,registryHash:canonicalHash(blockedRegistry),audioPolicy:policy,audioPolicyHash:`sha256:${hex("policy")}`,transports:{"openverse-cc0-cc-by":async()=>({results:[]}),"freesound-sfx":async()=>({candidates:[]})}});
  assert.equal(result.ledger.demands[0].attempts[0].code,"CLASS_BLOCKED");assert.equal(result.ledger.demands[1].attempts.find(row=>row.classId==="owned-sfx-kit").code,"EMPTY_LIBRARY");
});

test("audio candidates are materialized and checked through injected P primitives",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"p-audio-check-")),episode=fixtureEpisode,content=Buffer.from("synthetic fixture audio bytes"),sourceHash=hex(content);
  const file=path.join(root,"videos",episode,"_work",runId,"source.mp3");fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);
  const raw=candidate("owned-library","reviewed","owned"),withHash={...raw,contentHash:sourceHash,fieldStates:{...raw.fieldStates,contentHash:"VALUE"}};
  const demand={demandId:"event",kind:"sfx",chapterId:null,beatId:"b",wordStartMs:0,wordEndMs:3000,query:"impact",attempts:[{candidateIds:[withHash.candidateId]}]};
  const pairs=await checkPAudioCandidates({context:{root,episode,runId,policy:{relevanceRubric:{minimumScore:0,minimumCoverage:0}},capabilitySnapshot:{schemaVersion:"CapabilitySnapshotV1",registryHash:hex("registry"),treatments:[]},services:{materializeCandidate:async()=>({file,probe:{status:"PASS",measured:{fileSha256:sourceHash,mimeType:"audio/mpeg",bytes:content.length,durationMs:3000,channels:2},evidenceRef:{sha256:sourceHash,source:"fixture"}}})}},demands:[demand],candidates:[raw]});
  assert.equal(pairs.length,1);assert.equal(pairs[0].materialization.status,"MATERIALIZED");assert.equal(pairs[0].check.checkedPair.schemaVersion,"PCheckedPairV1");assert.equal(pairs[0].check.decision,"ELIGIBLE_FOR_EDITORIAL_REVIEW");assert.deepEqual(validateCandidateCheck(pairs[0].check),[]);
  const discovered=discoverAudioOptions({requirements:[{kind:"sfx",requirementId:demand.demandId,beatId:demand.beatId}],candidates:[pairs[0].candidate],checks:[pairs[0].check],checkedPairs:pairs,audioPolicy:policy,sourceClassRegistry:registry});assert.equal(discovered.options.length,1);
});
