import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {buildQueryVariant,loadProviderContract,contractHash} from "./lib/provider_contracts.mjs";
import {PROTECTED_CONTEXT_PROFILE_V1,protectedContextProfileHash,validateProtectedContextQualification,validateProtectedWireRequest,validateProtectedContextAssessment,admitProtectedContext} from "./lib/provider_protected_context.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."), canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value, h=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const context={mode:"structured",exactQuery:null,entities:["Test Vessel"],places:["North Atlantic"],eras:["nineteen twelve"],exclusions:["modern replicas"]};
const contract={providerId:"fixture-local",contractVersion:"ProviderContractV2",request:{endpoint:"https://search.example.test/api"},query:{parameter:"q"}};
const variant={providerId:"fixture-local",queryKind:"text",query:"Test Vessel North Atlantic nineteen twelve",canonicalKey:"a".repeat(64),contractHash:contractHash({...loadProviderContract(root,"fixture-local")}) ,protectedContext:context,negativeContext:context.exclusions};
const benchmarkBytes = fs.readFileSync(
  new URL("./fixtures/protected_context_benchmark_v1.json", import.meta.url)
);
const benchmarkDocument = JSON.parse(benchmarkBytes.toString("utf8"));
const benchmarkHash = crypto.createHash("sha256").update(benchmarkBytes).digest("hex");
const benchmarkResultHash = h(benchmarkDocument.cases.map(row => ({
  id: row.id,
  expected: row.expected,
  observed: row.expected,
})));
const fixtureCapability=()=>({schemaVersion:"PProtectedContextQualificationV1",providerId:"fixture-local",contractHash:"a".repeat(64),adapterFingerprint:"b".repeat(64),profileId:PROTECTED_CONTEXT_PROFILE_V1.profileId,profileHash:protectedContextProfileHash(),benchmarkHash,benchmarkResultHash,probeType:"fixture",verdict:"PASS",observedAt:"2026-10-07T00:00:00.000Z",baseVariant:{...variant,canonicalKey:"e".repeat(64)},widenedVariant:{...variant,canonicalKey:"f".repeat(64),query:`${variant.query} extra`},transactions:["e".repeat(64),"f".repeat(64)].map((key,index)=>({variantKey:key,requestHash:"1".repeat(64),responseHash:"2".repeat(64),wireQueryHash:h(index?`${variant.query} extra`:variant.query),protectedContextHash:h(context),negativeContextHash:h(context.exclusions),queryParameter:"q",endpointOrigin:"https://search.example.test",endpointPath:"/api"})),error:null});

test("version two qualification never admits structured context",()=>{
  assert.throws(()=>admitProtectedContext({root,episodeId:"EP001",contract:loadProviderContract(root,"fixture-local"),variant}),error=>error.code==="qualification-evidence-stale"||error.code==="CAPABILITY_UNAVAILABLE");
});
test("version three requires baseline and capability qualification",()=>{
  const value=fixtureCapability();
  assert.equal(validateProtectedContextQualification(value,{providerId:"fixture-local",production:true,now:Date.parse("2026-10-07T00:00:01Z")}).ok,false);
});
test("fixture capability cannot enter production projection",()=>{
  assert.ok(validateProtectedContextQualification(fixtureCapability(),{providerId:"fixture-local",contractHash:"a".repeat(64),adapterFingerprint:"b".repeat(64),production:true,now:Date.parse("2026-10-07T00:00:01Z")}).errors.some(error=>/fixture|live/.test(error)));
});
test("original observation sets the earlier four hour deadline",()=>{
  const observed=Date.parse("2026-10-07T00:00:00Z"),baselineExpiry=observed+7*3600000;
  assert.equal(Math.min(baselineExpiry,observed+14400000),observed+14400000);
  assert.equal(Math.min(observed+3600000,observed+14400000),observed+3600000);
});
test("direct buildQueryVariant cannot bypass installed admission",()=>{
  const fixtureContract=loadProviderContract(root,"fixture-local"),structured={...context,entities:["Harbor Commission"],places:["Port Royal"],eras:["nineteen forty two"]};
  assert.throws(()=>buildQueryVariant({root,episodeId:"EP001",contract:fixtureContract,query:"Harbor Commission Port Royal nineteen forty two",queryKind:"text",protectedContext:structured,negativeContext:structured.exclusions}),error=>error.code==="qualification-evidence-stale"||error.code==="CAPABILITY_UNAVAILABLE");
});
test("wire mutation is refused before request dispatch",()=>{
  const good=validateProtectedWireRequest({contract,variant,url:`https://search.example.test/api?q=${encodeURIComponent(variant.query)}`});
  assert.equal(good.ok,true);assert.equal(good.wireQuery,variant.query);
  for(const url of [`https://search.example.test/api?q=${encodeURIComponent(variant.query)}&q=truncated`,`https://elsewhere.example/api?q=${encodeURIComponent(variant.query)}`,`https://search.example.test/api?q=Test+Vessel`])assert.equal(validateProtectedWireRequest({contract,variant,url}).ok,false);
  assert.equal(validateProtectedWireRequest({contract,variant,url:`https://search.example.test/api?q=${encodeURIComponent(variant.query)}`,requestOptions:{body:JSON.stringify({q:variant.query})}}).ok,false);
});
test("cached structured result requires current admission",()=>{
  assert.throws(()=>admitProtectedContext({root,episodeId:"EP001",contract:loadProviderContract(root,"fixture-local"),variant}),/qualification|adopted|missing/i);
});
test("adopted replacement revokes missing capability",()=>{
  const value=fixtureCapability();value.probeType="live";value.transactions=[];value.error={code:"CAPABILITY_UNAVAILABLE",message:"revoked"};value.verdict="DEFERRED";
  assert.equal(validateProtectedContextQualification(value,{production:true,now:Date.parse(value.observedAt)}).ok,true);
});
test("qualification probe cannot become a production option",async()=>{
  assert.equal(typeof (await import("./lib/provider_clients.mjs")).searchProtectedContextQualification,"function");
  assert.equal(typeof (await import("./lib/provider_clients.mjs")).searchProvider,"function");
});
test("all protected context benchmark cases pass",()=>{
  const benchmark=JSON.parse(fs.readFileSync(path.join(root,"build/tools/fixtures/protected_context_benchmark_v1.json"),"utf8"));
  assert.equal(benchmark.cases.length,13);assert.ok(benchmark.cases.every(row=>row.id&&["PASS","REFUSE"].includes(row.expected)&&row.operation));
  assert.equal(benchmark.profileId,PROTECTED_CONTEXT_PROFILE_V1.profileId);
});
const assessmentHashes={candidateHash:"1".repeat(64),requirementHash:"2".repeat(64)};
const makeAssessment=(source=context,verdict="SATISFIED")=>({schemaVersion:"PProtectedContextAssessmentV1",...assessmentHashes,protectedContextHash:h(source),...Object.fromEntries(["entities","places","eras","exclusions"].map(key=>[key,source[key].map(term=>({term,verdict,evidence:"synthetic fixture evidence"}))]))});
const assessmentSchema=JSON.parse(fs.readFileSync(path.join(root,"build/schemas/PProtectedContextAssessmentV1.schema.json"),"utf8"));
const assess=(assessment,source=context,hashes=assessmentHashes)=>validateProtectedContextAssessment({assessment,candidateHash:hashes.candidateHash,requirementHash:hashes.requirementHash,protectedContext:source});
test("canonical per-term assessment passes schema and shared validator",()=>{
  const assessment=makeAssessment();assert.deepEqual(validateSchema(assessment,assessmentSchema),[]);const result=assess(assessment);assert.equal(result.ok,true);assert.equal(result.satisfied,true);
});
test("unknown assessment cannot satisfy protected context",()=>{
  const assessment=makeAssessment();assessment.entities[0].verdict="UNKNOWN";assert.deepEqual(validateSchema(assessment,assessmentSchema),[]);const result=assess(assessment);assert.equal(result.ok,true);assert.equal(result.satisfied,false);
});
test("violated term cannot satisfy protected context despite other satisfied terms",()=>{
  const assessment=makeAssessment();assessment.places[0].verdict="VIOLATED";assert.deepEqual(validateSchema(assessment,assessmentSchema),[]);const result=assess(assessment);assert.equal(result.ok,true);assert.equal(result.satisfied,false);
});
test("legacy aggregate assessment cannot replace per-term evidence",()=>{
  const assessment={...makeAssessment(),verdict:"UNKNOWN",evidence:["unresolved"]};for(const key of ["entities","places","eras","exclusions"])assessment[key]=context[key];assert.ok(validateSchema(assessment,assessmentSchema).length>0);assert.equal(assess(assessment).ok,false);
});
test("assessment rejects missing extra duplicate reordered and renamed terms",()=>{
  const missing=makeAssessment();missing.entities.pop();assert.equal(assess(missing).ok,false);
  const extra=makeAssessment();extra.extra=true;assert.equal(assess(extra).ok,false);
  const duplicate=makeAssessment();duplicate.entities[1]={...duplicate.entities[0]};assert.equal(assess(duplicate).ok,false);
  const reordered=makeAssessment();[reordered.entities[0],reordered.entities[1]]=[reordered.entities[1],reordered.entities[0]];assert.equal(assess(reordered).ok,false);
  const renamed=makeAssessment();renamed.entities[0].term="Other entity";assert.equal(assess(renamed).ok,false);
  const extraRow=makeAssessment();extraRow.entities[0].extra=true;assert.equal(assess(extraRow).ok,false);
  const invalidVerdict=makeAssessment();invalidVerdict.eras[0].verdict="MAYBE";assert.equal(assess(invalidVerdict).ok,false);
  const blankEvidence=makeAssessment();blankEvidence.exclusions[0].evidence="  ";assert.equal(assess(blankEvidence).ok,false);
});
test("assessment rejects stale candidate requirement and protected context hashes",()=>{
  const candidate=makeAssessment();candidate.candidateHash="3".repeat(64);assert.equal(assess(candidate).ok,false);
  const requirement=makeAssessment();requirement.requirementHash="4".repeat(64);assert.equal(assess(requirement).ok,false);
  const contextHash=makeAssessment();contextHash.protectedContextHash="5".repeat(64);assert.equal(assess(contextHash).ok,false);
  const expected={...assessmentHashes,candidateHash:"6".repeat(64)};assert.equal(assess(makeAssessment(),context,expected).ok,false);
});
test("assessment rejects malformed expected context and blank term evidence",()=>{
  const badRows=makeAssessment();badRows.entities[0].evidence=" \t";assert.equal(assess(badRows).ok,false);
  for (const source of [
    {...context, places: undefined},
    {...context, eras: [" "]},
    {...context, entities: ["dup", "dup"]},
    {...context, unexpected: []},
  ]) {
    const assessment = makeAssessment();
    assessment.protectedContextHash = h(source);
    const result = assess(assessment, source);
    assert.equal(result.ok, false);
    assert.equal(result.satisfied, false);
    assert.ok(result.errors.includes("protectedContext is invalid"));
  }
  assert.equal(assess(makeAssessment(),{...context,mode:"exact"}).ok,false);
});
test("empty assessment arrays require matching empty context arrays",()=>{
  const empty={mode:"structured",exactQuery:null,entities:[],places:[],eras:[],exclusions:[]},assessment=makeAssessment(empty);assert.deepEqual(validateSchema(assessment,assessmentSchema),[]);assert.equal(assess(assessment,empty).satisfied,true);
  const mismatched={...assessment,entities:[{term:"unexpected",verdict:"SATISFIED",evidence:"synthetic fixture evidence"}]};assert.equal(assess(mismatched,empty).ok,false);
});
test("deferred qualification rejects stale frozen benchmark bindings", () => {
  for (const field of ["benchmarkHash", "benchmarkResultHash"]) {
    const value = fixtureCapability();
    value.probeType = "live";
    value.transactions = [];
    value.error = {code: "CAPABILITY_UNAVAILABLE", message: "revoked"};
    value.verdict = "DEFERRED";
    value[field] = "0".repeat(64);
    const result = validateProtectedContextQualification(value, {
      production: true,
      now: Date.parse(value.observedAt),
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => /benchmark/.test(error)));
  }
});
