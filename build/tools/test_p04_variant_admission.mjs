import assert from "node:assert/strict";
import fs from "node:fs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {planQueryValues,planShortShapeSources} from "./lib/query_builders/shared.mjs";
import {variantContextMatchesRequirement,adaptS12ProviderFrontier} from "./lib/p_media_adapters.mjs";
import {resolvePProviderRequest} from "./lib/p_provider_requests.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {openCheckpointStore} from "./lib/checkpoint_store.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=process.cwd();
const requirement={opportunityId:"opp-w670-fixture",query:"Las Vegas skyline desert",purpose:"A historical view of Hoover Dam near Lake Mead",context:{entities:[{name:"Hoover Dam"}],places:[{label:"Lake Mead"}],eras:[{label:"1930s"}]},visualPlan:{schemaVersion:"VisualPlanV1",visualRole:"establishing",literal:"Las Vegas skyline desert",location:"Lake Mead",queries:{literal:"Las Vegas skyline desert",location:"Lake Mead",generic:"desert skyline"}},inventoryQuery:{protectedContext:{mode:"structured",exactQuery:null,entities:["Hoover Dam"],places:["Lake Mead"],eras:["1930s"],exclusions:[]}}};
const protectedContext=requirement.inventoryQuery.protectedContext;

for(const providerId of ["internet-archive","europeana","dpla","nara","wikimedia"]){
  const contract=loadProviderContract(root,providerId);
  const variants=buildQueryVariants({requirement,providerId,contract,protectedContext});
  assert.ok(variants.length,`${providerId} builds variants`);
  for(const variant of variants)assert.equal(variantContextMatchesRequirement(variant.protectedContext,protectedContext,planQueryValues(requirement),planShortShapeSources(requirement)),true,`${providerId} ${variant.query} is admitted`);
}
assert.deepEqual(planShortShapeSources(requirement),["Hoover Dam","Lake Mead"]);
assert.deepEqual(planShortShapeSources({...requirement,inventoryQuery:{protectedContext:{entities:[],places:[]}}}),[]);
assert.deepEqual(planShortShapeSources(requirement,"stock"),["Hoover Dam","Lake Mead","Las Vegas skyline desert"],"stock short shapes may also come from the plan phrase");
const short={mode:"exact-query",exactQuery:"Hoover",entities:[],places:[],eras:[],exclusions:[]};
assert.equal(variantContextMatchesRequirement(short,protectedContext,[],planShortShapeSources(requirement)),true,"an entity/place anchor admits its short prefix");
assert.equal(variantContextMatchesRequirement({...short,exactQuery:"Vegas"},protectedContext,[],planShortShapeSources(requirement)),false,"the short query must be a word prefix");

// The adapter owns the narrow skip path: malformed variants are recorded while provider-level failures still use the catch.
const adapterSource=fs.readFileSync(new URL("./lib/p_media_adapters.mjs",import.meta.url),"utf8");
// p04-variant-fail-narrow-and-footage-queries assertions
assert.match(adapterSource,/skippedVariants\.push\(\{providerId,requirementId:requirement\.opportunityId,code:"VARIANT_CONTEXT_MISMATCH",query:variant\.query\?\?null\}\);continue/);
// EP001 P04 2026-10-23: one requirement whose anchors cannot all fit a provider query (3-34 of 379 per archive) refused the
// whole provider, so Wikimedia, NARA, Internet Archive, DPLA and seven more were never searched. That requirement alone is
// skipped, under its real reason; the provider keeps every other requirement.
const overAnchored={entities:["Central Arizona Project","canal system","river water"],places:["Arizona","Mexico","Nevada","central Arizona"],eras:["May 2022"]};
const unbuildable={...requirement,opportunityId:"opp-over-anchored",context:{entities:overAnchored.entities.map(name=>({name})),places:overAnchored.places.map(label=>({label})),eras:overAnchored.eras.map(label=>({label}))},inventoryQuery:{...requirement.inventoryQuery,protectedContext:{...protectedContext,...overAnchored}}};
assert.throws(()=>buildQueryVariants({requirement:unbuildable,providerId:"europeana",contract:loadProviderContract(root,"europeana"),protectedContext:unbuildable.inventoryQuery.protectedContext}),/does not preserve every protected entity, place, and era/);
assert.match(adapterSource,/catch\(error\)\{if\(error instanceof ReferenceError\|\|error instanceof SyntaxError\)throw error;[\s\S]{0,600}if\(structuredContext\)\{skippedVariants\.push\(\{providerId,requirementId:requirement\.opportunityId,code:error\.code\|\|"VARIANT_UNBUILDABLE"[\s\S]{0,200}?query:null\}\);continue;\}/);
assert.doesNotMatch(adapterSource,/protected-context-unqualified:\$\{error\.code/,"a variant build failure never refuses the whole provider");
assert.match(adapterSource,/planningSkips/);

// The footage request uses the regular registered query builder and request resolver.
const footageRequirement={...requirement,mediaType:"video",requestedMediaType:"video",filters:{mediaType:"video"}};
const archiveContract=loadProviderContract(root,"internet-archive");
const videoVariant=buildQueryVariants({requirement:footageRequirement,providerId:"internet-archive",contract:archiveContract,protectedContext})[0];
const videoRequest=resolvePProviderRequest({root,requirement:footageRequirement,variant:videoVariant,contract:archiveContract,profile:{},env:{}});
assert.equal(videoRequest.mediaType,"video");
assert.match(adapterSource,/acceptedMediaKinds\.includes\("video"\).*acceptedMediaKinds\.some\(value=>value!=="video"\).*filters\?\.supported\?\.includes\("mediaType"\).*targetMovingFootage/);
assert.match(adapterSource,/providerVariants\.push\(\{queryVariant,resolvedRequest,mediaType:"video"\}\)/);

// The real planning path (openOnly: the frontier opens lazily, no provider request) returns the skip record and an additive preflight.
const storeRoot=makeTestTempDir("p04-variant-admission-"),runId="run-v1-"+"a".repeat(64);
let adapted;try{adapted=await adaptS12ProviderFrontier({context:{root,episodeId:"EP001",runId,profile:{},checkpointStore:openCheckpointStore({root:storeRoot,runId,stageId:"P04"})},requirements:[requirement],openOnly:true});}finally{removeTempDirSafe(storeRoot);}
assert.ok(Array.isArray(adapted.skippedVariants),"the adapter returns its variant skips");
const preflightSchema=JSON.parse(fs.readFileSync(new URL("../schemas/ProviderPreflightV1.schema.json",import.meta.url),"utf8"));
assert.deepEqual(validateSchema({...adapted.providerPreflight,current:true},preflightSchema),[],"planning skips match the additive provider preflight schema (current is the qualification state of this checkout)");
console.log("test_p04_variant_admission: PASS");
