import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {validate} from "./lib/schema_check.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./lib/p_luna_routes.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {validateArtifactManifest} from "./lib/artifact_manifest.mjs";
import {sha256Hex} from "./lib/stage_input_fingerprint.mjs";

const routing=JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json",import.meta.url),"utf8"));
const policySchema=JSON.parse(fs.readFileSync(new URL("../schemas/PipelinePolicyV1.schema.json",import.meta.url),"utf8"));
const groupRequired=policySchema.properties.productionLunaTransport.properties.group.required;

function makePolicy(config=routing){
 const checked=validateProductionLunaPolicy(config);
 assert.equal(checked.ok,true,checked.reason);
 return {
  schemaVersion:"PipelinePolicyV1",pipelineId:"p00-p13-v1",gateMode:"enforce",reasoningEffort:"medium",
  paidApiBudgetUsd:0,allowedDecisionModels:["claude-opus-5-5","gpt-6-luna"],maxStageConcurrency:1,
  maxProviderConcurrency:1,maxTransportAttempts:3,maxWideningRounds:2,maxEditorialRepairs:2,
  maxRenderAttempts:2,wordAlignmentOnly:true,retainFinalVideo:true,
  productionLunaTransport:{group:checked.group,taskSpecs:checked.taskSpecs,policyHash:lunaPolicyHash(checked)},
 };
}
const schemaErrors=value=>validate(value,policySchema);

test("committed bounded policy persists through writePArtifact",async()=>{
 assert.equal(routing.productionLunaTransport.outputAdmissionClass,"bounded-response-v1");
 const policy=makePolicy();
 assert.deepEqual(schemaErrors(policy),[]);
 const root=makeTestTempDir("p-policy-admission-");
 try{
  const episode=FIXTURE_RANGE_LABEL.split("-")[0];
  const context={root,stageId:"P00",episode,runId:"run-v1-"+"a".repeat(64),runConfig:{inputHashes:{}}};
  const args={context,role:"policy",schema:"PipelinePolicyV1",relativePath:"policy.json",payload:policy};
  const first=await writePArtifact(args);
  const firstBytes=fs.readFileSync(path.join(root,first.path));
  const readBack=JSON.parse(firstBytes.toString("utf8"));
  const manifest=JSON.parse(fs.readFileSync(path.join(root,first.manifestPath),"utf8"));
  assert.deepEqual(readBack,policy);
  assert.equal(readBack.productionLunaTransport.group.outputAdmissionClass,"bounded-response-v1");
  assert.equal(readBack.productionLunaTransport.policyHash,lunaPolicyHash(validateProductionLunaPolicy(routing)));
  assert.deepEqual(schemaErrors(readBack),[]);
  assert.equal(validateArtifactManifest(manifest).ok,true);
  assert.equal(first.sha256,sha256Hex(firstBytes));
  assert.equal(manifest.contentHash,first.sha256);
  const second=await writePArtifact(args);
  const secondBytes=fs.readFileSync(path.join(root,second.path));
  assert.deepEqual(secondBytes,firstBytes);
  assert.equal(second.sha256,first.sha256);
 }finally{removeTempDirSafe(root);}
});

test("explicit native and legacy omitted classes preserve their identities",()=>{
 const bounded=makePolicy(),boundedHash=bounded.productionLunaTransport.policyHash;
 const nativeRouting=structuredClone(routing);
 nativeRouting.productionLunaTransport.outputAdmissionClass="native-reservation-v1";
 const nativeCheck=validateProductionLunaPolicy(nativeRouting);
 assert.equal(nativeCheck.ok,true,nativeCheck.reason);
 const native=makePolicy(nativeRouting);
 const legacyRouting=structuredClone(routing);
 delete legacyRouting.productionLunaTransport.outputAdmissionClass;
 const legacyCheck=validateProductionLunaPolicy(legacyRouting);
 assert.equal(legacyCheck.ok,true,legacyCheck.reason);
 const legacy=makePolicy(legacyRouting);
 const nativeRoundTrip=JSON.parse(JSON.stringify(native));
 const legacyRoundTrip=JSON.parse(JSON.stringify(legacy));
 assert.equal(nativeRoundTrip.productionLunaTransport.group.outputAdmissionClass,"native-reservation-v1");
 assert.equal(Object.hasOwn(legacyRoundTrip.productionLunaTransport.group,"outputAdmissionClass"),false);
 assert.deepEqual(schemaErrors(nativeRoundTrip),[]);
 assert.deepEqual(schemaErrors(legacyRoundTrip),[]);
 assert.notEqual(native.productionLunaTransport.policyHash,boundedHash);
 assert.notEqual(legacy.productionLunaTransport.policyHash,boundedHash);
 assert.notEqual(legacy.productionLunaTransport.policyHash,native.productionLunaTransport.policyHash);
});

test("unknown and malformed admission classes fail closed",()=>{
 for(const value of ["unknown-class","",null,1,true,[],{}]){
  const badRouting=structuredClone(routing);
  badRouting.productionLunaTransport.outputAdmissionClass=value;
  assert.equal(validateProductionLunaPolicy(badRouting).ok,false,`route accepted ${JSON.stringify(value)}`);
  const badPolicy=structuredClone(makePolicy());
  badPolicy.productionLunaTransport.group.outputAdmissionClass=value;
  assert.notDeepEqual(schemaErrors(badPolicy),[],`schema accepted ${JSON.stringify(value)}`);
 }
});

test("frozen policy remains closed and requires evidence",()=>{
 const bounded=makePolicy();
 for(const target of ["policy","transport","group"]){
  const bad=structuredClone(bounded);
  const object=target==="policy"?bad:target==="transport"?bad.productionLunaTransport:bad.productionLunaTransport.group;
  object.unexpectedAdmissionField=true;
  assert.notDeepEqual(schemaErrors(bad),[],`${target} accepted an unknown property`);
 }
 for(const field of ["group","taskSpecs","policyHash"]){
  const bad=structuredClone(bounded);
  delete bad.productionLunaTransport[field];
  assert.notDeepEqual(schemaErrors(bad),[],`transport accepted missing ${field}`);
 }
 for(const field of groupRequired){
  const bad=structuredClone(bounded);
  delete bad.productionLunaTransport.group[field];
  assert.notDeepEqual(schemaErrors(bad),[],`group accepted missing ${field}`);
 }
 const badHash=structuredClone(bounded);
 badHash.productionLunaTransport.policyHash="sha256:not-a-hash";
 assert.notDeepEqual(schemaErrors(badHash),[],"transport accepted a malformed policyHash");
});
