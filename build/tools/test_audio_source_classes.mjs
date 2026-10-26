import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FIXTURE_PROVIDER_ID} from "./lib/fixture_episode.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {profileHash} from "./lib/channel_profile_validator.mjs";
import {resolveApprovedProfile} from "./lib/p00_context.mjs";
import {buildPipelinePolicy} from "./lib/p_pipeline_policy.mjs";
import {discoverAudioOptions,derivePAudioCueInputs} from "./p09_audio_plan.mjs";
import {AUDIO_SOURCE_EXCLUSION_CODES,approvedSilenceRows,audioKindForCandidate,bedDensityLimit,canonicalHash,classifyAudioSource,loadAudioSourceClassRegistry,silenceReasonApproved,validateAudioPolicySemantics,validateAudioSourceClassRegistry} from "./lib/audio_source_classes.mjs";
import {canonicalJson,sha256} from "./lib/provider_contracts.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(canonicalJson(value))).digest("hex");
const hashBytes=value=>crypto.createHash("sha256").update(value).digest("hex");
const policy=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/titanic_works_audio_policy.json"),"utf8"));
const registry=loadAudioSourceClassRegistry().registry;
const candidate=(candidateId,providerId,mediaType,license)=>({schemaVersion:"2.0.0",candidateId,providerId,providerItemId:`${candidateId}-record`,mediaType,sourceUrl:"https://fixture.invalid/source",directUrl:"https://fixture.invalid/audio",thumbnailUrl:null,rights:{status:"KNOWN",license,statement:"Fixture rights",evidenceUri:"https://fixture.invalid/rights"},technical:{mimeType:"audio/mpeg",codec:"mp3",bytes:100,width:null,height:null,durationMs:4000,frameRate:null,colorSpace:null,audioChannels:2},relevance:{queryTerms:["fixture"],matchedTerms:["fixture"],coverage:1,score:1,warning:false},contentHash:hash(`${candidateId}-bytes`),requestHash:hash(`${candidateId}-request`),fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"NOT_APPLICABLE",height:"NOT_APPLICABLE",durationMs:"VALUE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"VALUE",contentHash:"VALUE"},provenance:{contractHash:hash("contract"),requestHash:hash(`${candidateId}-request`),rawRecordHash:hash(`${candidateId}-raw`),queryVariantId:`${candidateId}-query`,retrievedAt:"2026-01-01T00:00:00.000Z"},transferRecipe:{providerId,providerItemId:`${candidateId}-record`,recordUri:"https://fixture.invalid/source",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}}});
const requirement={requirementId:"op-sfx",kind:"sfx"};
const checkFor=item=>({schemaVersion:"CandidateCheckV1",candidateId:item.candidateId,candidateHash:sha256(item),requirementId:requirement.requirementId,requirementHash:hash(requirement),checkContextHash:hash("context"),checks:["rights","technical","relevance"].map(type=>({type,status:"PASS",reason:"fixture pass",evidenceRef:{kind:type,sha256:type==="rights"?hash(item.rights):hash(type),source:"fixture"}})),luna:{score:1,coverage:1,matchedTerms:["fixture"]},geminiObservationRef:null,geminiStatus:"UNKNOWN",opusAdjudicationReceipt:null,decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW"});

test("committed registry validates and Freesound is SFX-only",()=>{
  assert.match(loadAudioSourceClassRegistry().registryHash,/^[a-f0-9]{64}$/);
  assert.deepEqual(registry.classes.find(row=>row.id==="freesound-sfx").kinds,["sfx"]);
  assert.deepEqual(registry.classes.find(row=>row.id==="freesound-sfx").providerIds,["freesound"]);
  assert.deepEqual(registry.classes.find(row=>row.id==="freesound-sfx").licenses,["cc0"]);
  const bed=registry.classes.find(row=>row.id==="suno-ai33-ambience");assert.equal(bed.useStatus,"APPROVED_USE");assert.equal(validateAudioSourceClassRegistry(registry).ok,true);assert.equal(typeof bed.useAuthority.statement,"string");assert.equal(bed.useAuthority.statementSha256,hashBytes(bed.useAuthority.statement));assert.equal(bed.cost.costClass,"prepaid-credits");
  assert(registry.classes.every(row=>row.cost.incrementalCostUsd===0));
  assert.deepEqual(registry.classes.filter(row=>row.kinds.includes("music")).map(row=>row.id),["suno-ai33-ambience"]);
});

test("registry validation fails closed",()=>{
  const invalid=mutate=>{const value=structuredClone(registry);mutate(value);assert.equal(validateAudioSourceClassRegistry(value).ok,false);};
  const audioAndMusic=structuredClone(registry);audioAndMusic.classes.find(row=>row.id==="freesound-sfx").kinds=["sfx","music"];assert.equal(validateAudioSourceClassRegistry(audioAndMusic).ok,true);
  invalid(value=>value.classes[0].cost.incrementalCostUsd=1);
  invalid(value=>value.classes.find(row=>row.id==="freesound-sfx").licenses=["cc-by-nc"]);
  invalid(value=>value.classes.find(row=>row.id==="openverse-cc0-cc-by").licenses=null);
  invalid(value=>{const row=value.classes[0];row.useStatus="APPROVED_USE";row.useAuthority=null;});
  invalid(value=>value.classes.find(row=>row.id==="freesound-sfx").useAuthority={statement:"authority",statementSha256:"0".repeat(64)});
  invalid(value=>value.classes.find(row=>row.id==="owned-sfx-kit").cost.budget={unit:"ai33-credits",maxPerEpisode:1});
  invalid(value=>value.classes[1].id=value.classes[0].id);
  invalid(value=>value.extra=true);
  invalid(value=>value.classes.find(row=>row.id==="suno-ai33-ambience").blockedReason="stale blocked reason");
  assert.equal(AUDIO_SOURCE_EXCLUSION_CODES.length,5);
});

test("approved channel policy is byte-pinned and channel-level",()=>{
  const bytes=fs.readFileSync(path.join(ROOT,"build/config/titanic_works_audio_policy.json"));
  assert.equal(hashBytes(bytes),"4790f172a0213be08c80776f400821d9d82eb392e72e5ecbfda472a04e0edbe8");
  const schema=JSON.parse(fs.readFileSync(path.join(ROOT,"build/schemas/PAudioPolicyV1.schema.json"),"utf8"));
  assert.deepEqual(validateSchema(policy,schema),[]);assert.deepEqual(validateAudioPolicySemantics({audioPolicy:policy,registry}),{ok:true,errors:[]});
  assert.equal(policy.userAuthorityHash,"391999559b71aa5792eb06ff019311ae48ec70e67ce5f136abd8362550ac5e97");
  assert([...policy.allowedSilenceReasons.music,...policy.allowedSilenceReasons.sfx].every(row=>row.requirementId==="*"));
  assert.deepEqual(policy.bedDensityByChapter,{default:1});assert.doesNotMatch(JSON.stringify(policy),/EP\d{3}/);
});

test("titanic-works profile binds approved policy",()=>{
  const profile=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/channel_profiles.json"),"utf8")).profiles["titanic-works"];
  const pinned="4790f172a0213be08c80776f400821d9d82eb392e72e5ecbfda472a04e0edbe8";
  assert.deepEqual(profile.audioPolicyRef,{path:"build/config/titanic_works_audio_policy.json",sha256:pinned});
  assert.equal(profile.audioPolicyHash,`sha256:${pinned}`);assert.equal(profile.profileHash,profileHash(profile));
  // Pin of the approved profile. 2026-10-26: ChannelProfileV3 migration (53ebca348, channel_profile.mjs migrate output) changed the
  // profile schema and so its hash; audioPolicyRef/audioPolicyHash above are byte-identical to the V2 pin (was 2af5ad41...a3adf).
  assert.equal(profile.profileHash,"671ff969f8a5a4ac7200bd7ea8d1ad513c68ada2ffa28179181505542900f98c");
  const resolved=resolveApprovedProfile({root:ROOT,profileId:"titanic-works"});
  const routing=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/llm_routing.json"),"utf8"));
  assert.equal(buildPipelinePolicy({routing,profile:resolved.profile,root:ROOT}).audioPolicyHash,`sha256:${pinned}`);
});

test("classification codes are typed and ordered",()=>{
  const classify=(providerId,kind,license,sourceClasses=policy.sourceClasses)=>classifyAudioSource({registry,audioPolicy:{sourceClasses},providerId,kind,license});
  assert.equal(classify("freesound","music","cc-by").code,"SOURCE_CLASS_KIND_FORBIDDEN");
  assert.deepEqual(classify("freesound","sfx","cc0"),{ok:true,sourceClassId:"freesound-sfx",code:null});
  assert.equal(classify("freesound","sfx","cc-by-sa").code,"SOURCE_CLASS_LICENSE_FORBIDDEN");
  assert.equal(classify("freesound","sfx","cc-by").code,"SOURCE_CLASS_LICENSE_FORBIDDEN","W461 option B: Freesound library is CC0 only");
  assert.equal(classify("openverse","sfx","cc0").sourceClassId,"openverse-cc0-cc-by");
  assert.deepEqual(classify("ai33","music","cc0"),{ok:true,sourceClassId:"suno-ai33-ambience",code:null});
  assert.equal(classify("hyperframes","sfx","cc0").code,"AUDIO_ROUTE_UNQUALIFIED");
  assert.equal(classify("owned-library","sfx","owned").sourceClassId,"owned-sfx-kit");
  assert.equal(classify("nasa","sfx","cc0").code,"SOURCE_CLASS_UNREGISTERED");
  assert.equal(classify("openverse","sfx","cc0",["owned-sfx-kit"]).code,"SOURCE_CLASS_NOT_APPROVED");
  assert.throws(()=>classify("freesound","ambience","cc-by"),TypeError);
});

test("P04 audio type comes from candidate media type and registry",()=>{
  assert.equal(audioKindForCandidate({registry,providerId:"freesound",mediaType:"audio"}),"sfx");
  assert.equal(audioKindForCandidate({registry,providerId:"openverse",mediaType:"audio"}),"sfx");
  assert.equal(audioKindForCandidate({registry,providerId:"ai33",mediaType:"audio"}),"music");
  assert.equal(audioKindForCandidate({registry,providerId:"archive-audio",mediaType:"audio"}),"none");
  assert.equal(audioKindForCandidate({registry,providerId:"freesound",mediaType:"music"}),"none");
  assert.equal(audioKindForCandidate({registry,providerId:"freesound",mediaType:"image"}),null);
});

test("channel silence and density defaults preserve exact precedence",()=>{
  assert.deepEqual(approvedSilenceRows({audioPolicy:policy,kind:"music",requirementId:"chapter:c1"}).map(row=>row.reason),["cold-open-impact","archival-sound-priority","emotional-pause"]);
  const exact={...structuredClone(policy),allowedSilenceReasons:{...structuredClone(policy.allowedSilenceReasons),music:[{kind:"music",requirementId:"chapter:c1",reason:"emotional-pause"},{kind:"music",requirementId:"chapter:c1",reason:"studio-quiet"},...policy.allowedSilenceReasons.music]}};
  assert.deepEqual(approvedSilenceRows({audioPolicy:exact,kind:"music",requirementId:"chapter:c1"}).map(row=>row.reason),["emotional-pause","studio-quiet","cold-open-impact","archival-sound-priority"]);
  assert.equal(silenceReasonApproved({audioPolicy:policy,kind:"sfx",requirementId:"op-1",reason:"emotional-pause"}),null);
  assert.throws(()=>approvedSilenceRows({audioPolicy:policy,kind:"music",requirementId:"*"}),TypeError);
  for(const mutate of [value=>value.allowedSilenceReasons.music.push({kind:"music",requirementId:"chapter:*",reason:"bad"}),value=>value.bedDensityByChapter["ch*"]=1,value=>value.sourceClasses.push("owned")]){
    const broken=structuredClone(policy);mutate(broken);assert.equal(validateAudioPolicySemantics({audioPolicy:broken,registry}).ok,false);
  }
  assert.equal(bedDensityLimit({audioPolicy:{bedDensityByChapter:{default:1,c2:0}},chapterId:"c1"}),1);
  assert.equal(bedDensityLimit({audioPolicy:{bedDensityByChapter:{default:1,c2:0}},chapterId:"c2"}),0);
  assert.equal(bedDensityLimit({audioPolicy:{bedDensityByChapter:{}},chapterId:"c1"}),null);
});

test("P09 option discovery admits only approved usable source classes",()=>{
  const items=[candidate("freesound-music","freesound","music","cc-by"),candidate("freesound-sfx","freesound","sfx","cc0"),candidate("freesound-sa","freesound","sfx","cc-by-sa"),candidate("openverse-sfx","openverse","sfx","cc0"),candidate("ai33-bed","ai33","music","cc0")];
  const pairs=items.map(item=>({candidate:item,check:checkFor(item),verified:true}));
  const discovered=discoverAudioOptions({requirements:[requirement],candidates:items,checks:pairs.map(row=>row.check),checkedPairs:pairs,audioPolicy:policy});
  assert.deepEqual(discovered.options.map(row=>[row.candidateId,row.sourceClassId]).sort(),[["ai33-bed","suno-ai33-ambience"],["freesound-sfx","freesound-sfx"],["openverse-sfx","openverse-cc0-cc-by"]]);
  assert.deepEqual(Object.fromEntries(discovered.exclusions.map(row=>[row.candidateId,row.reason])),{"freesound-music":"SOURCE_CLASS_KIND_FORBIDDEN","freesound-sa":"SOURCE_CLASS_LICENSE_FORBIDDEN"});
  assert.throws(()=>discoverAudioOptions({requirements:[requirement],candidates:items,checks:[]}),TypeError);
});

test("P09 cue inputs recheck selected classes and wildcard silence at the gate",()=>{
  const option={optionId:"fs-option",kind:"sfx",candidateId:"freesound-sfx",requirementId:"op-sfx",sourceHash:hash("source"),rightsReceipt:hash("rights"),sourceClassId:"freesound-sfx",provenance:{providerId:"freesound",providerRecordId:"record",sourcePageUrl:"https://fixture.invalid/page",license:"cc0",rightsUri:"https://fixture.invalid/rights",credit:"Fixture credit",queryVariantId:"query"}};
  const requirements=[{kind:"music",requirementId:"chapter:c1",beatId:"b1",chapterId:"c1"},{kind:"music",requirementId:"chapter:c1b",beatId:"b1",chapterId:"c1"},{kind:"sfx",requirementId:"op-sfx",beatId:"b1"}];
  const bytes=fs.readFileSync(path.join(ROOT,"build/config/titanic_works_audio_policy.json"));
  const audioPolicyHash=`sha256:${hashBytes(bytes)}`;
  const allocation={allocationId:"a",beats:[{beatId:"b1"}]},alignment={words:[],audio:{durationMs:60000}};
  const optionSet={audioPolicyHash,requirements,options:[option]},selection={audioPolicyHash,selections:[{kind:"music",requirementId:"chapter:c1",candidateId:null,silenceReason:"emotional-pause"},{kind:"music",requirementId:"chapter:c1b",candidateId:null,silenceReason:"emotional-pause"},{kind:"sfx",requirementId:"op-sfx",candidateId:option.candidateId,silenceReason:null}]};
  const result=derivePAudioCueInputs({allocation,alignment,optionSet,selection,audioPolicy:{document:policy,sha256:hashBytes(bytes)}});
  assert.deepEqual(result.audioOptions,[option]);assert.deepEqual(result.silencePolicies.map(row=>row.requirementId),["chapter:c1","chapter:c1b"]);
  const badReason=structuredClone(selection);badReason.selections[0].silenceReason="not-approved";assert.throws(()=>derivePAudioCueInputs({allocation,alignment,optionSet,selection:badReason,audioPolicy:{document:policy,sha256:hashBytes(bytes)}}),/not exactly approved/);
  const wrongClass={...option,sourceClassId:"openverse-cc0-cc-by"},wrongSet={...optionSet,options:[wrongClass]};assert.throws(()=>derivePAudioCueInputs({allocation,alignment,optionSet:wrongSet,selection,audioPolicy:{document:policy,sha256:hashBytes(bytes)}}),error=>error.code==="POLICY_BLOCK");
  const musicSelection=structuredClone(selection);musicSelection.selections[2]={kind:"music",requirementId:"op-sfx",candidateId:option.candidateId,silenceReason:null};const musicSet={...optionSet,requirements:[...requirements.slice(0,2),{kind:"music",requirementId:"op-sfx",beatId:"b1"}],options:[{...option,kind:"music"}]};assert.throws(()=>derivePAudioCueInputs({allocation,alignment,optionSet:musicSet,selection:musicSelection,audioPolicy:{document:policy,sha256:hashBytes(bytes)}}),error=>error.code==="POLICY_BLOCK");
  assert.equal(canonicalHash(registry),loadAudioSourceClassRegistry().registryHash);
});

test("P09 post gate supplies the frozen policy in producer shape",()=>{
  const source=fs.readFileSync(path.join(ROOT,"build/tools/lib/p_stage_gates/P09.mjs"),"utf8");
  assert(source.includes("const audioPolicy={document:policy,sha256:rawHash};"));
  assert(!source.includes("audioPolicyHash:frozenHash}"));
});
