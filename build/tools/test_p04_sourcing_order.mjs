import test from "node:test";
import assert from "node:assert/strict";
import {contentClassFor,providerFitsContentClass,providerTierRankForClass} from "./lib/sourcing_query_planner.mjs";
import {demandSnapshot,orderDemandQueries,orderMixDrivenStages} from "./lib/p04_demand.mjs";

const config={schemaVersion:"P04DemandV1",defaultAcceptRate:0.5,minimumHistoricalAcceptRate:0.1,spareCandidates:2,maxPagesPerQuery:2,expectedAcceptsPerSlot:1.5,providerPriorWeight:10,seedCandidatesPerSlot:3,seedBasis:"W679 beat-by-beat sourcing architecture: P04 supplies seed candidates; P05 reviews and replenishes each beat."};
const peopleRequirement={opportunityId:"people",mediaType:"image",visualIntent:"a crowd at a parade"};
const candidate=(providerId,id)=>({providerId,candidateId:id,providerItemId:id,mediaType:"image",directUrl:`https://example.test/${providerId}/${id}.jpg`,rights:{status:"KNOWN",license:"public-domain",evidenceUri:`https://example.test/rights/${id}`},technical:{width:100,height:100},contentHash:`hash-${providerId}-${id}`});
const frontier=providerId=>{
  const rows=Array.from({length:80},(_,index)=>candidate(providerId,`${index}`));
  return {queryLedger:[{status:"completed",requirementId:"people",providerId,pageKey:"page-1"}],candidateLedger:[{status:"completed",requirementId:"people",providerId,pageKey:"page-1",candidateIds:rows.map(row=>row.candidateId)}],candidateRecords:rows};
};

test("P04 sourcing tiers put archives before web discovery, YouTube and stock",()=>{
  for(const tierClass of ["historical","named-landmark","people-events","maps-documents"]){
    for(const providerId of ["wikimedia","nara","loc","internet-archive"])assert.equal(providerTierRankForClass(providerId,tierClass),1,`${providerId}/${tierClass}`);
    assert.equal(providerTierRankForClass("web-discovery",tierClass),2,`web-discovery/${tierClass}`);
    if(tierClass!=="maps-documents")assert.equal(providerTierRankForClass("youtube",tierClass),3,`youtube/${tierClass}`);
  }
  for(const tierClass of ["people-events","named-landmark"]){
    assert.equal(providerTierRankForClass("pexels",tierClass),4,`pexels/${tierClass}`);
    assert.equal(providerTierRankForClass("pixabay",tierClass),4,`pixabay/${tierClass}`);
    assert.equal(providerTierRankForClass("unsplash",tierClass),4,`unsplash/${tierClass}`);
  }
});

test("archive, web-discovery and YouTube providers fit named-landmark requirements",()=>{
  const requirement={entityName:"Grand Central Terminal",visualIntent:"show the named landmark"};
  for(const providerId of ["youtube","web-discovery","nara"])assert.equal(providerFitsContentClass(providerId,requirement),true,providerId);
});

test("mix priority cannot move a lower-tier video ahead of a higher-tier image",()=>{
  const stages=[
    {tier:4,providerId:"youtube",page:1,variantIndex:0,queries:[{requirementId:"people",mediaType:"video"}]},
    {tier:1,providerId:"wikimedia",page:1,variantIndex:0,queries:[{requirementId:"people",mediaType:"image"}]},
  ];
  const mix={slotKinds:new Map(),shortfalls:{}};
  const result=orderMixDrivenStages(stages,[peopleRequirement],[{requirementId:"people",slots:1,counts:{footage:0}}],mix);
  assert.equal(result[0].providerId,"wikimedia");
});

test("tier-one providers receive page one breadth before either receives page two",()=>{
  const requirements=[{opportunityId:"r",mediaType:"image",visualIntent:"historic newsreel"}];
  const queries=["nara","loc"].map(providerId=>({requirementId:"r",providerId,variantId:`${providerId}-variant`}));
  const capabilities={mediaProviders:{profiles:{nara:{tierOrder:{historical:1}},loc:{tierOrder:{historical:1}}}}};
  const order=orderDemandQueries(requirements,queries,capabilities,config);
  assert.deepEqual(order.map(row=>[row.providerId,row.page]),[["loc",1],["nara",1],["loc",2],["nara",2]]);
});

test("last-resort stock candidates cannot satisfy primary subject demand",()=>{
  const stock=demandSnapshot([peopleRequirement],frontier("pexels"),{decisions:[]},config)[0];
  assert.equal(stock.have,80);
  assert.equal(stock.expectedAccepts,0);
  assert.equal(stock.met,false);
  const archive=demandSnapshot([peopleRequirement],frontier("wikimedia"),{decisions:[]},config)[0];
  assert.equal(archive.have,80);
  assert.ok(archive.expectedAccepts>=1.5);
  assert.equal(archive.met,true);
});

test("a present-day shot of a named place sources current media first, whatever the narration era (2026-10-23)",()=>{
  const plan=(fromYear,visualRole="location")=>({visualPlan:{visualRole,era:{label:"today",fromYear,toYear:2026}},entityName:"Hoover Dam",narrativeContext:"In the 1930s workers poured concrete.",visualIntent:"Lake Mead at its record low"});
  assert.equal(contentClassFor(plan(2022)),"modern-landmark");
  assert.equal(contentClassFor({...plan(2022),entityName:null,queryContext:{},narrativeContext:"",visualIntent:"a quiet desert road at dusk"}),"modern-generic");
  assert.equal(contentClassFor(plan(1933)),"historical","an archival shot stays historical (a record low is not a record)");
  assert.equal(contentClassFor(plan(1933,"document")),"maps-documents","the shot role decides a document shot");
  assert.equal(contentClassFor(plan(2022,"map")),"maps-documents","a present-day map is still a map");
  for(const providerId of ["wikimedia","dvids","pexels","pixabay","unsplash"])assert.equal(providerTierRankForClass(providerId,"modern-landmark"),1,providerId);
  for(const providerId of ["web-discovery","youtube","internet-archive"])assert.equal(providerTierRankForClass(providerId,"modern-landmark"),2,providerId);
  for(const providerId of ["nara","loc","dpla"])assert.equal(providerTierRankForClass(providerId,"modern-landmark"),3,providerId);
});
