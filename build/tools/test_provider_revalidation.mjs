import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createW705dAdoptedProviderChannelFixture} from "./fixtures/w705d/adopted_provider_channel.mjs";
import {exportProviderQualification} from "./export_provider_qualification.mjs";
import {currentProviderCredentialFingerprints,receiptIdentityFor,RECEIPT_IDENTITY_SUFFIX,VALIDATE_ONCE_CEILING_MS} from "./lib/provider_qualification_release.mjs";
import {qualifyProviderRoutes,pProviderPreflightFromQualification} from "./lib/p_media_adapters.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

let fixture;
before(()=>{fixture=createW705dAdoptedProviderChannelFixture();});
after(()=>fixture?.cleanup());

function exportFor(){
  return exportProviderQualification({root:fixture.engineRoot,engineRoot:fixture.engineRoot,sourceRoot:fixture.engineRoot,sourceReceipts:path.join(fixture.engineRoot,"plan","orders","W287","receipts"),targetRoot:fixture.channelRoot,targetSlug:fixture.target.slug,targetEpisode:fixture.target.episodeId,predecessorFile:path.join(fixture.channelRoot,"build","runtime","engine_release_adoption.json"),outputFile:path.join(fixture.engineRoot,"build","audit","provider_qualification_release.json")});
}

test("exporter reuses identity-current receipts for seven days and refuses changed credentials",()=>{
  const snapshotRows=fixture.snapshot.rows.filter(row=>row.status==="qualified").map(row=>row.providerId);
  assert.ok(snapshotRows.length);
  const providerId=snapshotRows[0],receiptsDir=path.join(fixture.engineRoot,"plan","orders","W287","receipts");
  const receiptFile=path.join(receiptsDir,`${providerId}.live.receipt.json`),identityFile=path.join(receiptsDir,`${providerId}${RECEIPT_IDENTITY_SUFFIX}`);
  const receiptBytes=fs.readFileSync(receiptFile),receipt=JSON.parse(receiptBytes.toString("utf8")),registry=JSON.parse(fs.readFileSync(path.join(fixture.engineRoot,"build/config/provider_registry.json"),"utf8"));
  const fingerprints=currentProviderCredentialFingerprints({root:fixture.engineRoot,registry}),credentialFingerprint=fingerprints.get(providerId);
  // The fixture clones real W287 receipts; real identity files (live probes) would keep the other providers current.
  // Remove them in this temp clone so only the provider under test carries an identity-bound 7-day reuse window.
  for(const id of snapshotRows.filter(id=>id!==providerId))fs.rmSync(path.join(receiptsDir,`${id}${RECEIPT_IDENTITY_SUFFIX}`),{force:true});
  const originalNow=Date.now;
  try{
    fs.writeFileSync(identityFile,`${JSON.stringify(receiptIdentityFor({providerId,receiptBytes,receipt,credentialFingerprint}),null,2)}\n`);
    Date.now=()=>fixture.testClock+2*86400000;
    const snapshot=exportFor(),row=snapshot.rows.find(item=>item.providerId===providerId);
    assert.equal(snapshot.schemaVersion,4);assert.equal(row.status,"qualified");assert.equal(row.credentialFingerprint,credentialFingerprint);
    assert.equal(Date.parse(row.expiresAt),Date.parse(row.observedAt)+VALIDATE_ONCE_CEILING_MS);
    for(const id of snapshotRows.filter(id=>id!==providerId)){const stale=snapshot.rows.find(item=>item.providerId===id);assert.equal(stale.status,"stale");assert.equal(stale.reason,"expired");}
    fs.writeFileSync(identityFile,`${JSON.stringify({...receiptIdentityFor({providerId,receiptBytes,receipt,credentialFingerprint}),credentialFingerprint:"f".repeat(64)},null,2)}\n`);
    const changed=exportFor();assert.equal(changed.rows.find(item=>item.providerId===providerId).status,"stale");
    const text=JSON.stringify(snapshot);
    for(const name of registry.providers.find(item=>item.id===providerId).keys||[]){const secret=process.env[name];if(secret)assert.equal(text.includes(secret),false);}
  }finally{Date.now=originalNow;fs.rmSync(identityFile,{force:true});}
});

test("P04 provider preflight is derived from the identity-bound qualification",()=>{
  const originalNow=Date.now;
  try{
    Date.now=()=>fixture.testClock;
    const qualification=qualifyProviderRoutes({context:{root:fixture.channelRoot,episode:fixture.target.episodeId}});
    const registry=JSON.parse(fs.readFileSync(path.join(fixture.channelRoot,"build/config/provider_registry.json"),"utf8"));
    const contractDoc=JSON.parse(fs.readFileSync(path.join(fixture.channelRoot,"build/config/provider_contracts.json"),"utf8"));
    const preflight=pProviderPreflightFromQualification({qualification,providerIds:qualification.allProviderIds,registry,contractDoc});
    assert.equal(preflight.current,true);assert.equal(preflight.checkedAt,fixture.snapshot.issuedAt);
    for(const id of qualification.eligibleProviderIds)assert.equal(preflight.providers.find(row=>row.providerId===id).status,"eligible");
    for(const row of preflight.providers.filter(item=>!qualification.eligibleProviderIds.includes(item.providerId))){assert.equal(row.status,"policy-ineligible");assert.ok(row.reason);}
    const schema=JSON.parse(fs.readFileSync(new URL("../schemas/ProviderPreflightV1.schema.json",import.meta.url),"utf8"));
    assert.deepEqual(validateSchema(preflight,schema),[]);
    assert.equal(fs.existsSync(path.join(fixture.channelRoot,"build/media_preflight_pass.json")),false);
    const error=pProviderPreflightFromQualification({qualification:{qualificationError:"qualification-evidence-stale: x",eligibleProviderIds:[]},providerIds:["a"],registry:{providers:[]},contractDoc:{providers:{}}});
    assert.equal(error.current,false);assert.deepEqual(error.providers[0],{providerId:"a",enabled:false,routeState:"DISABLED",status:"policy-ineligible",reason:"qualification-evidence-stale: x"});
    assert.equal(error.checkedAt,"1970-01-01T00:00:00.000Z");
  }finally{Date.now=originalNow;}
});

test("readers carry no private clock window",()=>{
  const adapters=fs.readFileSync(new URL("./lib/p_media_adapters.mjs",import.meta.url),"utf8"),protectedContext=fs.readFileSync(new URL("./lib/provider_protected_context.mjs",import.meta.url),"utf8"),exporter=fs.readFileSync(new URL("./export_provider_qualification.mjs",import.meta.url),"utf8");
  assert.equal(adapters.includes("14400000"),false);assert.equal(adapters.includes("Date.now()>=Date.parse(row.expiresAt)"),false);
  assert.equal(protectedContext.includes("14400000"),false);assert.equal(protectedContext.includes("Date.now()>=Date.parse(row.expiresAt)"),false);
  assert.ok(protectedContext.includes("protectedContextValidUntil({row,capability})"));assert.ok(exporter.includes("receiptReuseWindow("));assert.ok(exporter.includes("schemaVersion:4"));
});
