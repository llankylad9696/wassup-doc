import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildP04Model3dVariants,supportsModel3dRequirement} from "./lib/p_media_adapters.mjs";
import {p04Model3dCandidateMatchesEntity} from "./p04_discovery.mjs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {QUERY_LEDGER_V2_SCHEMA} from "./lib/provider_frontier.mjs";

// p04-model3d-requirements-search-3d-providers
// entity-relevance

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8"));
const contracts=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_contracts.json"),"utf8"));
const requirement={opportunityId:"saturn-v-requirement",mediaType:"image",queryKind:"archival",contentClass:"entity",dataRefs:[{kind:"model3d",refIds:["saturn-v"]}],candidateTreatmentIds:["object-3d"],context:{entities:[{name:"Saturn V rocket"},{name:"Saturn V launch vehicle"},{name:"Saturn V"}]},queryContext:{entities:["Saturn V rocket","Saturn V launch vehicle","Saturn V"]}};
const provider=id=>registry.providers.find(row=>row.id===id);
const contract=id=>contracts.providers[id].contract;
assert.equal(QUERY_LEDGER_V2_SCHEMA.properties.mediaType.type,"string","query ledger supports an explicit model3d mediaType");
for(const id of ["nasa-3d","polyhaven"]){
  assert.equal(supportsModel3dRequirement({root,requirement,provider:provider(id),contract:contract(id)}),true,`${id} is eligible for a model3d view`);
  const rows=buildP04Model3dVariants({root,requirement,providerId:id,provider:provider(id),contract:contract(id),profile:{globalLimits:{perRequestResults:8}}});
  assert.equal(rows.length,2,`${id} gets one query per entity, capped at two`);
  assert.deepEqual(rows.map(row=>row.modelEntity),["Saturn V rocket","Saturn V launch vehicle"]);
  assert.ok(rows.every(row=>row.queryVariant.queryKind==="model3d"&&row.queryVariant.filters.some(filter=>filter.name==="mediaType"&&filter.value==="model3d")));
}
const withoutRef={...requirement,dataRefs:[]};
assert.deepEqual(buildP04Model3dVariants({root,requirement:withoutRef,providerId:"nasa-3d",provider:provider("nasa-3d"),contract:contract("nasa-3d")}),[],"requirements without model3d refs have no 3D queries");
const withoutTreatment={...requirement,candidateTreatmentIds:["still-motion"]};
assert.equal(supportsModel3dRequirement({root,requirement:withoutTreatment,provider:provider("nasa-3d"),contract:contract("nasa-3d")}),false);

const standardContract=contract("smithsonian");
const standardRequirement={...requirement,mediaType:"image",queryKind:"archival",filters:{mediaType:"image"}};
const standard=buildQueryVariants({requirement:standardRequirement,providerId:"smithsonian",contract:standardContract,protectedContext:{mode:"structured",exactQuery:null,entities:["Saturn V rocket"],places:[],eras:[],exclusions:[]}});
const model=buildP04Model3dVariants({root,requirement,providerId:"smithsonian",provider:provider("smithsonian"),contract:standardContract});
assert.ok(standard.length>0,"the requirement retains its ordinary image route");
assert.equal(model.length,2,"the same provider can receive its separate 3D view");
assert.ok(standard.every(row=>!row.filters.some(filter=>filter.value==="model3d")),"ordinary image query variants remain unchanged");
assert.ok(model.every(modelRow=>standard.every(imageRow=>modelRow.queryVariant.variantId!==imageRow.variantId)),"model3d variants have identities distinct from ordinary image variants");

assert.equal(p04Model3dCandidateMatchesEntity({dataRefs:[{kind:"model3d"}]},{mediaType:"model3d",title:"Saturn V",description:"A model of NASA's Saturn V launch vehicle.",relevance:{queryTerms:["saturn","rocket"]}}),true,"a NASA Saturn V record has entity overlap");
assert.equal(p04Model3dCandidateMatchesEntity({dataRefs:[{kind:"model3d"}]},{mediaType:"model3d",title:"Rock 09",description:"A photogrammetry scan of a rock asset.",relevance:{queryTerms:["hoover","dam"]}}),false,"generic props without entity overlap are rejected");
console.log("P04 model3d routing and relevance fixtures passed");

// a programming error inside the provider loop must surface, never become a silent protected-context skip
const adapterSource=fs.readFileSync(path.join(root,"build/tools/lib/p_media_adapters.mjs"),"utf8");
assert.match(adapterSource,/catch\(error\)\{if\(error instanceof ReferenceError\|\|error instanceof SyntaxError\)throw error;[\s\S]{0,600}?if\(structuredContext\)/,"provider-loop catch rethrows programming errors");
assert.match(adapterSource,/^import \{planQueryValues\}/m,"planQueryValues stays imported for the supplied-query check");
console.log("P04 provider-loop programming errors surface");
