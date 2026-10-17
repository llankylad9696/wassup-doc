import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {canonicalHash} from "./lib/data_source_router.mjs";
import {buildNoveltySnapshot,buildTreatmentFitCatalog,buildTreatmentUsageRecord,deriveCandidateTreatmentIds,essentialRuleFitErrors,fitCatalogFromRows,loadNoveltySnapshot,loadTreatmentFitPolicy,opportunityKindForRule,rankEpisodeTreatments,validateTreatmentFitPolicy,validateTreatmentRanking,validateTreatmentUsageRecord,beatShortlist,engineFallbackChain,verifyNoveltySnapshot} from "./lib/treatment_ranking.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const registry = loadTreatmentRegistry(ROOT);
const snapshotFromRegistry = value => ({schemaVersion:"CapabilitySnapshotV1",registryHash:computeRegistryHash(value),engineCommit:"a".repeat(40),profileId:"titanic-works",treatments:[...value.treatments].sort((a,b)=>a.id.localeCompare(b.id)).map(t=>({id:t.id,status:t.status,qualificationRefs:[...t.qualificationRefs],requiredDataKinds:t.requiredDataKinds,rendererDependencies:t.rendererDependencies,fallbackTreatmentIds:[...t.fallbackTreatmentIds]}))});
const capabilitySnapshot = snapshotFromRegistry(registry);
const catalog = buildTreatmentFitCatalog({root:ROOT,capabilitySnapshot});
const profile = JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/channel_profiles.json"),"utf8")).profiles["titanic-works"];
const episode = assertFixtureEpisode("EP" + "950");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hashUnit = value => parseInt(sha(value).slice(0,8),16)/4294967296;
const runId = "run-v1-" + sha("w439-run");
const noRecords = root => buildNoveltySnapshot({root,channelId:profile.channelId,episodeId:episode,runId,policy:catalog.policy});
const op = (i, candidateTreatmentIds, extra={}) => ({opportunityId:"opp-"+sha("b"+i).slice(0,24),beatId:"beat-"+i,ruleId:"base:beat-"+i,kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[],timing:{startMs:i*1000,endMs:i*1000+900},candidateTreatmentIds,...extra});

test("committed fit policy validates and every registry treatment has exactly one capability family",()=>{
  const loaded=loadTreatmentFitPolicy();assert.match(loaded.policyHash,/^[a-f0-9]{64}$/);assert.equal(catalog.rows.length,registry.treatments.length);assert.equal(catalog.rows.filter(row=>row.family==="seam-transition").length,6);assert.ok(catalog.rows.every(row=>Object.hasOwn(catalog.policy.familyRoles,row.family)));
});
test("fit policy fails closed",()=>{
  const base=loadTreatmentFitPolicy().policy;
  for(const mutate of [p=>p.extra=true,p=>p.familyRoles.map=["base","audio"],p=>p.exploration.share=.5,p=>p.scoring.defaultFamilyWeight=101,p=>p.roles.reverse()]){const changed=structuredClone(base);mutate(changed);assert.equal(validateTreatmentFitPolicy(changed).ok,false);}
  const bad=structuredClone(base);bad.legacyFamilies["hw-arrow"]="annotation";assert.throws(()=>buildTreatmentFitCatalog({root:ROOT,capabilitySnapshot,policy:bad}),{code:"SCHEMA_MISMATCH"});
  assert.throws(()=>buildTreatmentFitCatalog({root:ROOT,capabilitySnapshot:{...capabilitySnapshot,registryHash:"0".repeat(64)}}),{code:"STALE_CHECKPOINT"});
});
test("map rules derive every fitting qualified map treatment, not a fixed list",()=>{
  const rule=profile.essentialRules.find(row=>row.ruleId==="essential-84eea8201858");
  const make=ids=>({opportunity:{ruleId:rule.ruleId,kind:opportunityKindForRule(rule),trigger:rule.trigger,dataRefs:[{kind:"coordinates",refIds:ids},{kind:"source-claim",refIds:["c1"]}]},rule,profile,catalog});
  assert.deepEqual(deriveCandidateTreatmentIds(make(["p1","p2"])),["globe-corridor","map-choropleth","map-locator","map-route"]);assert.deepEqual(deriveCandidateTreatmentIds(make(["p1"])),["map-choropleth","map-locator"]);assert.ok(!deriveCandidateTreatmentIds(make(["p1","p2"])).includes("still-motion"));
});
test("numeric rules offer every qualified numeric-series treatment",()=>{
  const rule=profile.essentialRules.find(row=>row.ruleId==="essential-c2cbffd534fc"),ids=deriveCandidateTreatmentIds({opportunity:{ruleId:rule.ruleId,kind:opportunityKindForRule(rule),trigger:rule.trigger,dataRefs:[{kind:"numeric-series",refIds:["n1"]},{kind:"source-claim",refIds:["c1"]}]},rule,profile,catalog});
  const expected=catalog.rows.filter(row=>row.status==="qualified"&&row.requiredDataKinds?.includes("numeric-series")&&row.roles.includes("data")).map(row=>row.id).sort();assert.deepEqual(ids,expected);assert.ok(ids.includes("count-up")&&ids.includes("decline-chart")&&ids.length>=5);
});
test("bans exclude, preferences include but never restrict",()=>{
  const mapRule=profile.essentialRules.find(row=>row.ruleId==="essential-84eea8201858"),ban={...profile,forbiddenRules:[{ruleId:"ban-globe",scope:"channel",trigger:{event:"any",requiredFields:[]},treatmentFamily:"map",treatmentIds:["globe-corridor"],evidenceRefs:["obs-maps-location-1"],reason:"fixture"}]};
  const mapIds=deriveCandidateTreatmentIds({opportunity:{ruleId:mapRule.ruleId,kind:opportunityKindForRule(mapRule),trigger:mapRule.trigger,dataRefs:[{kind:"coordinates",refIds:["p1","p2"]},{kind:"source-claim",refIds:["c1"]}]},rule:mapRule,profile:ban,catalog});assert.deepEqual(mapIds,["map-choropleth","map-locator","map-route"]);
  const rule=profile.optionalRules.find(row=>row.ruleId==="optional-fe85eebe71f8"),ids=deriveCandidateTreatmentIds({opportunity:{ruleId:rule.ruleId,kind:"signature",trigger:rule.trigger,dataRefs:[{kind:"media-candidate",refIds:["m1"]}]},rule,profile,catalog});const camera=catalog.rows.filter(row=>row.family==="still-camera"&&row.status==="qualified"&&row.roles.includes("signature")&&row.requiredDataKinds?.every(kind=>["media-candidate"].includes(kind))).map(row=>row.id);assert.ok(ids.includes("still-motion")&&camera.every(id=>ids.includes(id)));
  const bases=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog});assert.ok(!bases.some(id=>["seam-transition","archival-texture","atmosphere"].includes(id)));
});
test("every approved essential rule has fitting candidates",()=>{
  assert.deepEqual(essentialRuleFitErrors({profile,catalog}),[]);
  const blocked=fitCatalogFromRows({registryHash:catalog.registryHash,policy:catalog.policy,rows:catalog.rows.map(row=>({id:row.id,status:row.family==="map"?"blocked":row.status,family:row.family,serves:row.serves,requiredDataKinds:row.requiredDataKinds}))});
  assert.ok(essentialRuleFitErrors({profile,catalog:blocked}).some(error=>error.includes("essential-84eea8201858")));
  assert.ok(essentialRuleFitErrors({profile:{...profile,treatmentStyle:{familyWeights:{"no-such-family":10}}},catalog}).some(error=>error.includes("no-such-family")));
});
test("ranking is deterministic and novelty spreads repeated beats",()=>{
  const candidates=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog});
  const opportunities=Array.from({length:6},(_,i)=>op(i,candidates));const inventory={candidateHash:sha("inv"),usable:opportunities.map((row,i)=>({opportunityId:row.opportunityId,candidateId:"c"+(i+1),treatmentOptions:candidates}))};
  const first=rankEpisodeTreatments({episodeId:episode,runId,opportunities,inventory,profile,catalog,noveltySnapshot:noRecords(makeTestTempDir("w439-novelty-"))}),second=rankEpisodeTreatments({episodeId:episode,runId,opportunities,inventory,profile,catalog,noveltySnapshot:first.noveltySnapshot});
  assert.equal(first.rankingHash,second.rankingHash);assert.equal(validateTreatmentRanking(first).ok,true);assert.ok(new Set(first.rows.map(row=>row.provisionalTreatmentId)).size>=4);
});
test("cross-episode usage penalises recently used treatments",()=>{
  const candidates=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog}),first=op(1,candidates),inventory={candidateHash:sha("inv"),usable:[{opportunityId:first.opportunityId,candidateId:"c1",treatmentOptions:candidates}]};
  const treatmentId=candidates[0],snapshot=noRecords(makeTestTempDir("w439-cross-")),priorEpisode=assertFixtureEpisode("EP"+"949");snapshot.records=[{episodeId:priorEpisode,status:"RECORDED",retentionReceiptPath:`build/retention/receipts/${priorEpisode}.json`,retentionReceiptHash:sha("r"),recordPath:`build/retention/treatment_usage/titanic-works/${priorEpisode}/run.json`,recordHash:sha("u"),usage:[{treatmentId,count:6}]}];snapshot.snapshotHash=canonicalHash(Object.fromEntries(Object.entries(snapshot).filter(([key])=>key!=="snapshotHash")));
  const ranked=rankEpisodeTreatments({episodeId:episode,runId,opportunities:[first],inventory,profile,catalog,noveltySnapshot:snapshot});const entry=ranked.rows[0].ranked.find(row=>row.treatmentId===treatmentId);assert.equal(entry.crossUses,6);assert.ok(entry.novelty>=48);assert.notEqual(ranked.rows[0].ranked[0].treatmentId,treatmentId);
});
test("exploration is seeded and promotes an under-used fitting treatment",()=>{
  const candidates=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog}),n=Array.from({length:10000},(_,i)=>i).find(i=>hashUnit(`${episode}\0opp-${sha("x"+i).slice(0,24)}\0exploration`)<catalog.policy.exploration.share),row={...op(n,candidates),opportunityId:"opp-"+sha("x"+n).slice(0,24)},inventory={candidateHash:sha("inv"),usable:[{opportunityId:row.opportunityId,candidateId:"c1",treatmentOptions:candidates}]},snapshot=noRecords(makeTestTempDir("w439-explore-"));
  const args={episodeId:episode,runId,opportunities:[row],inventory,profile,catalog,noveltySnapshot:snapshot},a=rankEpisodeTreatments(args),b=rankEpisodeTreatments(args);assert.equal(a.rankingHash,b.rankingHash);assert.equal(a.rows[0].exploration.explored,true);assert.equal(a.rows[0].ranked[0].treatmentId,a.rows[0].exploration.treatmentId);
});
test("beat shortlist and engine fallback chain",()=>{
  const candidates=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog}),opportunities=Array.from({length:6},(_,i)=>op(i,candidates)),inventory={candidateHash:sha("inv"),usable:opportunities.map((row,i)=>({opportunityId:row.opportunityId,candidateId:"c"+(i+1),treatmentOptions:candidates}))},ranking=rankEpisodeTreatments({episodeId:episode,runId,opportunities,inventory,profile,catalog,noveltySnapshot:noRecords(makeTestTempDir("w439-shortlist-"))}),options=candidates.map(treatmentId=>({candidateId:"c1",treatmentId})),shortlist=beatShortlist({ranking,opportunityIds:[opportunities[0].opportunityId],options});
  const baselines=ranking.baselineTreatmentIds,ranked=shortlist.filter(row=>row.rank<=ranking.shortlistSize),beyond=shortlist.slice(ranking.shortlistSize);
  assert.equal(ranked.length,4);assert.ok(beyond.every(row=>baselines.includes(row.treatmentId)),"only real-media baselines follow the ranked top N");
  for(const id of baselines.filter(id=>candidates.includes(id)))assert.ok(shortlist.some(row=>row.treatmentId===id),`F22 baseline ${id} is always offered when available`);
  assert.deepEqual(shortlist.map(row=>row.rank),shortlist.map((_,index)=>index+1));
  assert.deepEqual(engineFallbackChain({ranking,opportunityIds:[opportunities[0].opportunityId],options,selected:{treatmentId:shortlist[1].treatmentId,candidateId:"c1"}}).map(row=>row.treatmentId),[shortlist[0].treatmentId,shortlist[2].treatmentId]);assert.ok(!engineFallbackChain({ranking,opportunityIds:[opportunities[0].opportunityId],options:options.filter(row=>row.treatmentId!==shortlist[0].treatmentId),selected:{treatmentId:shortlist[1].treatmentId,candidateId:"c1"}}).some(row=>row.treatmentId===shortlist[0].treatmentId));
});
test("novelty snapshot counts only delivered earlier episodes and freezes per run",()=>{
  const root=makeTestTempDir("w439-history-");fs.mkdirSync(path.join(root,"build/retention/receipts"),{recursive:true});
  const receipt=(ep,id)=>{const file=path.join(root,"build/retention/receipts",ep+".json");fs.writeFileSync(file,JSON.stringify({runId:id}));return file;};
  const r1="run-v1-"+sha("r1"),r2="run-v1-"+sha("r2"),e948=assertFixtureEpisode("EP"+"948"),e949=assertFixtureEpisode("EP"+"949"),e951=assertFixtureEpisode("EP"+"951");
  receipt(e948,r1);receipt(e949,r2);receipt(e951,"run-v1-"+sha("r951"));const record=buildTreatmentUsageRecord({channelId:profile.channelId,episodeId:e948,runId:r1,renderGraph:{graphHash:sha("g"),nodes:[]},catalog});const usageFile=path.join(root,"build/retention/treatment_usage",profile.channelId,e948,r1+".json");fs.mkdirSync(path.dirname(usageFile),{recursive:true});fs.writeFileSync(usageFile,JSON.stringify(record));
  const first=loadNoveltySnapshot({root,channelId:profile.channelId,episodeId:episode,runId,policy:catalog.policy});assert.deepEqual(first.records.map(row=>[row.episodeId,row.status]),[[e948,"RECORDED"],[e949,"NO_RECORD"]]);assert.ok(fs.existsSync(path.join(root,"build/runtime/pipeline",episode,"runs",runId,"allocation/novelty_snapshot.json")));receipt(assertFixtureEpisode("EP"+"947"),"run-v1-"+sha("r947"));assert.deepEqual(loadNoveltySnapshot({root,channelId:profile.channelId,episodeId:episode,runId,policy:catalog.policy}),first);fs.writeFileSync(usageFile,JSON.stringify({...record,graphHash:sha("edited")}));assert.equal(verifyNoveltySnapshot({root,snapshot:first}).ok,false);assert.throws(()=>loadNoveltySnapshot({root,channelId:profile.channelId,episodeId:episode,runId,policy:catalog.policy}),{code:"STALE_CHECKPOINT"});
});
test("usage record counts render-graph visual nodes",()=>{
  const record=buildTreatmentUsageRecord({channelId:profile.channelId,episodeId:episode,runId,renderGraph:{graphHash:sha("g"),nodes:[{kind:"visual",treatmentId:"still-motion"},{kind:"visual",treatmentId:"still-motion"},{kind:"visual",treatmentId:"push-in"},{kind:"audio",treatmentId:"still-motion"}]},catalog});assert.deepEqual(record.usage,[{treatmentId:"push-in",family:"still-camera",count:1},{treatmentId:"still-motion",family:"still-camera",count:2}]);assert.equal(validateTreatmentUsageRecord(record).ok,true);assert.equal(validateTreatmentUsageRecord({...record,usage:[{...record.usage[0],count:2},record.usage[1]]}).ok,false);
});
test("ranking validator detects tampering",()=>{
  const candidates=deriveCandidateTreatmentIds({opportunity:{ruleId:"base:x",kind:"base",trigger:{event:"primary-visual",requiredFields:[]},dataRefs:[]},profile,catalog}),row=op(1,candidates),inventory={candidateHash:sha("inv"),usable:[{opportunityId:row.opportunityId,candidateId:"c1",treatmentOptions:candidates}]},ranking=rankEpisodeTreatments({episodeId:episode,runId,opportunities:[row],inventory,profile,catalog,noveltySnapshot:noRecords(makeTestTempDir("w439-tamper-"))});
  ranking.rows[0].ranked[0].score++;assert.equal(validateTreatmentRanking(ranking).ok,false);
});
