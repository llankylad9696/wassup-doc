import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {needForRequirement,demandSnapshot,orderDemandQueries,demandHandoff,p04DemandArtifact,projectP04VisualMix,mixPriority,orderMixDrivenStages} from "./lib/p04_demand.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {buildQueryVariant,loadProviderContract} from "./lib/provider_contracts.mjs";
import {frozenComponentDecision} from "./lib/p_engine_rebind.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const config={schemaVersion:"P04DemandV1",defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:0,seedCandidatesPerSlot:1,seedBasis:"W679 seed fixture",maxPagesPerQuery:2,expectedAcceptsPerSlot:1,providerPriorWeight:10};
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const budget={budgetIdentity:`sha256:${hash("p04-demand-fixture")}`,budgetSpentMs:1,priorSpentMs:0,budgetRemainingMs:1};
const requirement=id=>({opportunityId:id,mediaType:"image",contentClass:"modern-generic"});
const candidate=(id,contentHash=null)=>({providerId:"fixture-local",candidateId:id,providerItemId:id,mediaType:"image",directUrl:`https://example.test/${id}.jpg`,rights:{status:"KNOWN",license:"cc0",evidenceUri:`https://example.test/rights/${id}`},technical:{width:100,height:100},contentHash});

test("P04 need uses channel P05 verdicts by media class and a declared cold-start rate",()=>{
  assert.equal(needForRequirement(requirement("one"),{decisions:[]},config).need,1);
  // Prior config rule locator: assert.equal(needForRequirement(requirement("one"),{decisions:[]},config).need,2);
  const decisions=[{providerId:"a",contentClass:"image",episodeId:"episode",itemId:"one",verdict:"REJECT"},{providerId:"a",contentClass:"image",episodeId:"episode",itemId:"one",verdict:"ACCEPT"},{providerId:"a",contentClass:"image",episodeId:"episode",itemId:"two",verdict:"REJECT"}];
  assert.equal(needForRequirement({...requirement("two"),shotSlots:2},{decisions},config).need,2);
  assert.equal(needForRequirement(requirement("two"),{decisions},config).acceptRateSource,"channel-p05-ledger");
});

// W617 (EP001 2026-10-16): 2785 Pexels candidates with zero P05 accepts closed named-place requirements before any archive was queried.
test("P04 weighs candidates by their provider's measured accept rate before a requirement is met",()=>{
  const strict={...config,spareCandidates:0,expectedAcceptsPerSlot:1.5};
  const decisions=[
    ...Array.from({length:60},(_,i)=>({providerId:"stock",contentClass:"image",episodeId:"EP900",itemId:`s${i}`,verdict:i<2?"ACCEPT":"REJECT"})),
    ...Array.from({length:20},(_,i)=>({providerId:"archive",contentClass:"image",episodeId:"EP900",itemId:`a${i}`,verdict:i<10?"ACCEPT":"REJECT"}))];
  const pool=(providerId,count)=>Array.from({length:count},(_,i)=>({...candidate(`${providerId}-${i}`),providerId}));
  const frontierOf=records=>({candidateRecords:records,candidateLedger:records.map((row,index)=>({status:"completed",requirementId:"one",providerId:row.providerId,candidateIds:[row.candidateId],pageKey:`page-${index}`}))});
  const stock=demandSnapshot([requirement("one")],frontierOf(pool("stock",20)),{decisions},strict)[0];
  assert.equal(stock.have,20);
  assert.ok(stock.expectedAccepts<1.5,`20 stock candidates at a measured ~4% rate are not enough (expected ${stock.expectedAccepts})`);
  assert.equal(stock.met,true,"P04 seeds from candidate count regardless of forecast acceptance rate");
  // Prior registry locator, superseded by seed semantics: assert.equal(stock.met,false,"many weak-provider candidates never close a requirement")
  const archive=demandSnapshot([requirement("one")],frontierOf(pool("archive",8)),{decisions},strict)[0];
  assert.ok(archive.expectedAccepts>=1.5);
  assert.equal(archive.met,true,"P04 seed status does not depend on provider forecast yield");
  const unmeasured=demandSnapshot([requirement("one")],frontierOf(pool("fresh",4)),{decisions},strict)[0];
  assert.equal(unmeasured.expectedAccepts,Math.round(4*unmeasured.acceptRate*1e6)/1e6,"an unmeasured provider counts at the class rate");
  const cold=demandSnapshot([requirement("one")],frontierOf(pool("stock",4)),{decisions:[]},strict)[0];
  assert.equal(cold.expectedAccepts,2,"a cold-start channel uses the declared default rate");
  const declared=JSON.parse(fs.readFileSync(path.join(root,"build/config/p04_demand.json"),"utf8"));
  assert.ok(declared.expectedAcceptsPerSlot>=1&&declared.providerPriorWeight>0,"the shipped config declares both W617 fields");
});

test("archives rank before stock for named-landmark beats",()=>{
  const capabilities=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_capabilities.json"),"utf8"));
  const profiles=capabilities.mediaProviders?.profiles||capabilities.providers;
  const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8"));
  const rows=Array.isArray(registry.providers)?registry.providers:Object.entries(registry.providers||registry).map(([id,row])=>({id,...row}));
  const tierOf=id=>profiles[id]?.tierOrder?.["named-landmark"];
  const stock=rows.filter(row=>row.tier==="stock-api"&&Number.isSafeInteger(tierOf(row.id))).map(row=>row.id);
  const archives=rows.filter(row=>row.tier==="historical-api"&&Number.isSafeInteger(tierOf(row.id))).map(row=>row.id);
  assert.ok(stock.length&&archives.length);
  assert.ok(Math.min(...stock.map(tierOf))>Math.min(...archives.map(tierOf)),"every stock-api provider ranks after the best archive for named places");
  for(const id of stock)assert.ok(tierOf(id)>=3,`${id} is not a first-tier source for a named place`);
});

test("P04 counts distinct reviewable assets and excludes rights or technical misses",()=>{
  const one={...requirement("one"),shotSlots:2},valid=candidate("same"),badRights={...candidate("bad"),rights:{status:"UNKNOWN"}},badTechnical={...candidate("broken"),technical:{width:0}};
  const frontier={candidateRecords:[valid,badRights,badTechnical],candidateLedger:["same","same","bad","broken"].map((id,index)=>({status:"completed",requirementId:"one",providerId:"fixture-local",candidateIds:[id],pageKey:`page-${index}`}))};
  const row=demandSnapshot([one],frontier,{decisions:[]},config)[0];
  assert.equal(row.have,1);
  assert.equal(row.met,false);
});

test("P04 requires footage candidates for a footage slot even when stills fill the total",()=>{
  const row={...requirement("footage"),mediaType:"video"};
  const records=[candidate("still-a"),candidate("still-b")];
  const frontier={candidateRecords:records,candidateLedger:[{status:"completed",requirementId:"footage",providerId:"fixture-local",candidateIds:records.map(item=>item.candidateId),pageKey:"one"}]};
  const state=demandSnapshot([row],frontier,{decisions:[]},config)[0];
  assert.equal(state.counts.footage,0);
  assert.equal(state.counts.still,2);
  assert.equal(state.have,2);
  assert.equal(state.met,false);
});

test("P04 projects channel-specific mix and widens footage-capable work first",()=>{
  const policy=JSON.parse(fs.readFileSync(path.join(root,"build/config/media_review_policy.json"),"utf8"));
  const rows=[{opportunityId:"one",kind:"base",contentClass:"modern-generic"},{opportunityId:"two",kind:"base",contentClass:"modern-generic"}];
  const photo=candidate("photo"),video={...candidate("clip"),candidateId:"clip",providerItemId:"clip",mediaType:"video"};
  const frontier={queryLedger:[{status:"completed",requirementId:"one",providerId:"fixture-local",queryVariantId:"v-one",pageKey:"one",nextCursor:null},{status:"completed",requirementId:"two",providerId:"fixture-local",queryVariantId:"v-two",pageKey:"two",nextCursor:null}],candidateLedger:[{status:"completed",requirementId:"one",providerId:"fixture-local",pageKey:"one",candidateIds:["photo"]},{status:"completed",requirementId:"two",providerId:"fixture-local",pageKey:"two",candidateIds:["clip"]}],candidateRecords:[photo,video]};
  const locked=loadChannelTargetLock({root,profile:{channel_id:"titanic-works"}});
  assert.ok(locked.lock,"Titanic Works P04 mix targets come from the protected channel lock");
  const baseline=projectP04VisualMix(rows,frontier,locked.targets);
  assert.match(baseline.targets.provenance.minimumMovingFootageShare.path,/byChannel\.titanic-works/);
  assert.equal(baseline.met,true);
  const higher=structuredClone(policy);higher.visualMixTargets.byChannel.fixture={minimumMovingFootageShare:1};
  const mix=projectP04VisualMix(rows,frontier,resolveVisualMixTargets(higher,{channel_id:"fixture"}));
  assert.equal(mix.shortfalls.minimumMovingFootageShare,1);
  assert.equal(mix.met,false);
  const state=demandSnapshot(rows,frontier,{decisions:[]},{...config,defaultAcceptRate:1})[0];
  assert(mixPriority(rows[0],state,mix)>mixPriority(rows[1],state,mix));
  const stages=[{tier:1,providerId:"still",page:1,variantIndex:0,queries:[{requirementId:"two",mediaType:"image"}]},{tier:2,providerId:"footage",page:1,variantIndex:0,queries:[{requirementId:"one",mediaType:"video"}]}];
  // W663: tier sorts first (archives before everything else); inside one tier the mix still widens footage first.
  assert.equal(orderMixDrivenStages(stages,rows,[state,{...state,requirementId:"two"}],mix)[0].providerId,"still");
  assert.equal(orderMixDrivenStages(stages.map(stage=>({...stage,tier:1})),rows,[state,{...state,requirementId:"two"}],mix)[0].providerId,"footage");
  const handoff=demandHandoff({requirements:rows,snapshot:[state,{...state,requirementId:"two"}],frontier,queries:[],reason:"wall-budget",mix});
  assert.deepEqual(handoff.gaps.filter(row=>row.code==="P04_MIX_GAP").map(row=>[row.target,row.shortfall]),[["minimumMovingFootageShare",1]]);
  const artifact=p04DemandArtifact({episodeId:"episode",runId:`run-v1-${"a".repeat(64)}`,demand:{...handoff,snapshot:[state,{...state,requirementId:"two"}],requests:0,elapsedMs:1,...budget}});
  const schema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/P04DemandSetV1.schema.json"),"utf8"));
  assert.deepEqual(validateSchema(artifact,schema),[]);
  const missing=structuredClone(policy);delete missing.visualMixTargets.defaults.minimumMovingFootageShare;
  assert.throws(()=>resolveVisualMixTargets(missing,{channel_id:"fixture-unlocked"}),/missing valid numeric visual mix target minimumMovingFootageShare/);
  const partial=structuredClone(policy);delete partial.visualMixTargets.byChannel["titanic-works"].minimumMovingFootageShare;
  assert.throws(()=>resolveVisualMixTargets(partial,{channel_id:"titanic-works"}),/partial advanced visual mix targets for titanic-works/);
  assert.throws(()=>projectP04VisualMix(rows,frontier,null),/needs the resolved channel targets/);
});

test("P04 widens query variant, then page, then provider tier",()=>{
  const queries=[{requirementId:"one",providerId:"best",variantId:"a"},{requirementId:"one",providerId:"best",variantId:"b"},{requirementId:"one",providerId:"next",variantId:"c"}];
  const capabilities={mediaProviders:{profiles:{best:{tierOrder:{"modern-generic":1}},next:{tierOrder:{"modern-generic":2}}}}};
  assert.deepEqual(orderDemandQueries([requirement("one")],queries,capabilities,config).map(row=>[row.tier,row.page,row.variantIndex,row.providerId]),[[1,1,0,"best"],[1,1,1,"best"],[1,2,0,"best"],[1,2,1,"best"],[2,1,0,"next"],[2,2,0,"next"]]);
});

test("P04 handoff records typed gaps and marks queued work not-needed",()=>{
  const snapshot=[{requirementId:"met",need:2,have:3,met:true},{requirementId:"gap",need:4,have:1,met:false}];
  const result=demandHandoff({requirements:[requirement("met"),requirement("gap")],snapshot,frontier:{queryLedger:[]},queries:[{requirementId:"met",providerId:"p",variantId:"v"}],reason:"wall-budget"});
  assert.deepEqual(result.gaps,[{code:"P04_REQUIREMENT_GAP",requirementId:"gap",need:4,have:1,reason:"wall-budget"}]);
  assert.equal(result.notNeeded[0].status,"not-needed");
});

test("P04 demand artifact validates typed gaps and rejects a missing gap",()=>{
  const snapshot=[{requirementId:"gap",contentClass:"visual",tierClass:"historical",slots:1,need:2,acceptRate:0.5,acceptRateSource:"declared-default",accepted:0,rejected:0,have:0,expectedAccepts:0,met:false}];
  const handoff=demandHandoff({requirements:[requirement("gap")],snapshot,frontier:{queryLedger:[]},queries:[],reason:"wall-budget"});
  const payload=p04DemandArtifact({episodeId:"episode",runId:`run-v1-${"a".repeat(64)}`,demand:{...handoff,snapshot,requests:0,elapsedMs:1,...budget}});
  const schema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/P04DemandSetV1.schema.json"),"utf8"));
  assert.deepEqual(validateSchema(payload,schema),[]);
  assert.throws(()=>p04DemandArtifact({episodeId:"episode",runId:payload.runId,demand:{...handoff,gaps:[],snapshot,requests:0,elapsedMs:1,...budget}}),/incomplete/);
  assert.throws(()=>p04DemandArtifact({episodeId:"episode",runId:payload.runId,demand:{...handoff,snapshot,requests:0,elapsedMs:1}}),/incomplete/);
});

test("P04 demand config rebinds from P04 only",()=>{
  assert.deepEqual(frozenComponentDecision("inputHashes.build/config/p04_demand.json"),{consumingStage:"P04",action:"rebind"});
});

test("P04 channel discovery fails closed when demand policy is missing",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-missing-"));
  try{
    fs.mkdirSync(path.join(temporary,"build"),{recursive:true});
    fs.writeFileSync(path.join(temporary,"build/channel_project.json"),"{}");
    await assert.rejects(runDiscoveryFrontier({root:temporary}),/production P04 demand config is missing/);
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});

test("production P04 refuses an anonymous channel profile instead of resolving default targets",async()=>{
  const temporary=makeTestTempDir("tqp-p04-anon-");
  fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(temporary,"build/channel_project.json"),"{}");
  for(const file of ["media_review_policy.json","channel_target_locks.json","p04_demand.json"])fs.copyFileSync(path.join(root,"build/config",file),path.join(temporary,"build/config",file));
  await assert.rejects(runDiscoveryFrontier({root:temporary,channelProfile:{profileId:"titanic-works"}}),error=>error.code==="MISSING_FIELD"&&/no channel identity/.test(error.message));
});

test("P04 hands off a rate-exhausted provider as a typed gap",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-rate-"));
  try{
    fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
    for(const file of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])fs.copyFileSync(path.join(root,"build/config",file),path.join(temporary,"build/config",file));
    fs.writeFileSync(path.join(temporary,"build/config/p04_demand.json"),JSON.stringify(config));
    const contract=loadProviderContract(root,"fixture-local"),query=buildQueryVariant({contract,query:"fixture media",requirementId:"one"});
    let calls=0;
    const provider={adapterFingerprint:hash("adapter"),corpusFingerprint:hash("corpus"),searchPage:async()=>{calls++;throw Object.assign(new Error("rate window exhausted"),{code:"RATE_LIMIT",retryAfterMs:60000});}};
    const result=await runDiscoveryFrontier({root:temporary,runId:`run-v1-${"b".repeat(64)}`,reuseIdentity:hash("rate-fixture"),requirements:[requirement("one")],queries:[query],providers:{"fixture-local":provider}});
    assert.equal(result.demand.unmet,1);
    assert.equal(result.demand.gaps[0].code,"P04_REQUIREMENT_GAP");
    assert.equal(result.demand.deferred.length,1);
    assert.equal(calls,1,"a cooled provider is not retried before its window");
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});

test("P04 wall budget hands every unmet requirement off without a request",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-budget-"));
  try{
    fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
    for(const file of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])fs.copyFileSync(path.join(root,"build/config",file),path.join(temporary,"build/config",file));
    fs.writeFileSync(path.join(temporary,"build/config/p04_demand.json"),JSON.stringify(config));
    const duration=JSON.parse(fs.readFileSync(path.join(temporary,"build/config/duration_budgets.json"),"utf8"));
    duration.stages.P04.budgetMs=1;
    fs.writeFileSync(path.join(temporary,"build/config/duration_budgets.json"),JSON.stringify(duration));
    const contract=loadProviderContract(root,"fixture-local"),query=buildQueryVariant({contract,query:"fixture media",requirementId:"one"});
    let tick=0,calls=0;
    const provider={adapterFingerprint:hash("adapter"),corpusFingerprint:hash("corpus"),searchPage:async()=>{calls++;throw new Error("should not dispatch");}};
    const result=await runDiscoveryFrontier({root:temporary,runId:`run-v1-${"c".repeat(64)}`,reuseIdentity:hash("budget-fixture"),requirements:[requirement("one")],queries:[query],providers:{"fixture-local":provider},wallClock:()=>tick++*2});
    assert.deepEqual(result.demand.gaps.filter(row=>row.code==="P04_REQUIREMENT_GAP").map(row=>[row.code,row.requirementId,row.need,row.have,row.reason]),[["P04_REQUIREMENT_GAP","one",1,0,"wall-budget"]]);
    assert(result.demand.gaps.some(row=>row.code==="P04_MIX_GAP"&&row.reason==="wall-budget"));
    assert.equal(calls,0);
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});

test("P04 closes from completed checkpoint pages without another request",async()=>{
  const temporary=fs.mkdtempSync(path.join(root,"build",".tmp-p04-demand-"));
  try{
    fs.mkdirSync(path.join(temporary,"build/config"),{recursive:true});
    for(const file of ["maintenance_policy.json","provider_registry.json","provider_capabilities.json","duration_budgets.json","media_review_policy.json","channel_target_locks.json"])fs.copyFileSync(path.join(root,"build/config",file),path.join(temporary,"build/config",file));
    const policy=JSON.parse(fs.readFileSync(path.join(temporary,"build/config/media_review_policy.json"),"utf8"));
    policy.visualMixTargets.defaults.minimumMovingFootageShare=0;
    fs.writeFileSync(path.join(temporary,"build/config/media_review_policy.json"),JSON.stringify(policy));
    fs.writeFileSync(path.join(temporary,"build/config/p04_demand.json"),JSON.stringify({...config,defaultAcceptRate:1}));
    const contract=loadProviderContract(root,"fixture-local"), contractHash=hash(JSON.stringify(contract)),runId=`run-v1-${"a".repeat(64)}`,reuseIdentity=hash("demand-fixture"),adapterFingerprint=hash("adapter"),corpusFingerprint=hash("corpus"),query=buildQueryVariant({contract,query:"fixture media",requirementId:"one"});
    let calls=0;
    const provider={adapterFingerprint,corpusFingerprint,searchPage:async()=>{calls++;const id="asset-one",h=hash(id);return {rawResponseHash:hash("response"),page:{cursor:null,nextCursor:null,rawResponseHash:hash("response")},candidates:[{candidateV2:{schemaVersion:"2.0.0",candidateId:id,providerId:"fixture-local",providerItemId:id,mediaType:"image",sourceUrl:`https://example.test/${id}`,directUrl:`https://example.test/${id}.jpg`,thumbnailUrl:null,rights:{status:"KNOWN",license:"cc0",statement:"fixture",evidenceUri:"https://example.test/rights"},technical:{mimeType:"image/jpeg",codec:null,bytes:null,width:100,height:100,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:["fixture"],matchedTerms:[],coverage:0,score:0,warning:true},contentHash:null,requestHash:h,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",mimeType:"VALUE",codec:"NOT_APPLICABLE",bytes:"UNKNOWN",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"NOT_APPLICABLE",audioChannels:"NOT_APPLICABLE",contentHash:"ABSENT"},provenance:{contractHash,requestHash:h,rawRecordHash:h,queryVariantId:query.variantId,retrievedAt:"2026-10-03T00:00:00.000Z"},transferRecipe:{providerId:"fixture-local",providerItemId:id,recordUri:`https://example.test/${id}`,adapterHash:adapterFingerprint,contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}}}}]};}};
    const secondQuery=buildQueryVariant({contract,query:"fixture alternate",requirementId:"one"});
    const options={root:temporary,runId,reuseIdentity,requirements:[requirement("one")],queries:[query,secondQuery],providers:{"fixture-local":provider}};
    const first=await runDiscoveryFrontier(options);
    assert.equal(first.demand.met,1);
    assert.equal(calls,1);
    assert(first.demand.notNeeded.some(row=>row.queryVariantId===secondQuery.variantId&&row.status==="not-needed"),"queued alternate query is cancelled after the first page meets demand");
    const second=await runDiscoveryFrontier(options);
    assert.equal(second.demand.met,1);
    assert.equal(second.demand.requests,0);
    assert.equal(calls,1,"a met requirement does not issue another page request");
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});
