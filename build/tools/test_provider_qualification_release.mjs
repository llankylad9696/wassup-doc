import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath,pathToFileURL} from "node:url";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {loadProviderContract,contractHash,sha256} from "./lib/provider_contracts.mjs";
import {runFixtureProbe} from "./provider_probe.mjs";
import {validateQualificationReceipt} from "./lib/provider_qualification_evidence.mjs";
import {makeQualificationSuccessor, validateProviderQualificationSnapshot, validateQualificationInventory, compareQualificationSuccessor, snapshotBytes, qualificationBinding,acceptedQualificationIdentity,acceptedQualificationIdentityDigest,canonicalQualificationBytes,qualificationDomainDigest,inventoryBindings,resolveQualificationTarget,readQualificationPredecessor,readAdoptedProviderQualification,readQualificationLineage} from "./lib/provider_qualification_release.mjs";
import {createW705dAdoptedProviderChannelFixture} from "./fixtures/w705d/adopted_provider_channel.mjs";
import {PROTECTED_CONTEXT_PROFILE_V1,protectedContextProfileHash,validateProtectedContextQualification} from "./lib/provider_protected_context.mjs";
import {verifiedCacheDirectory} from "./lib/verified_release_cache.mjs";
import {after} from "node:test";

// The Git-backed channel costs far more than the individual assertions. These
// sequential cases use one fixture and restore the one changed contract before
// the lineage checks; the final case intentionally corrupts its projection.
let sharedFixture;
const fixtureForIntegration = () => sharedFixture ??= createW705dAdoptedProviderChannelFixture();
after(() => { sharedFixture?.cleanup(); });

const fixture = `EP${9}00`;
assertFixtureEpisode(fixture, "exercise provider qualification fixtures");
const h = value => crypto.createHash("sha256").update(Buffer.isBuffer(value) || typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const target={slug:"synthetic-channel",episodeId:fixture};
const base=()=>({schemaVersion:2,sourceKind:"W287",target,generation:0,predecessor:{generation:null,digest:null,adoptionDigest:null},inventoryHash:h("inventory"),sourceHashes:{registry:h("r"),contracts:h("c"),docs:h("d"),receipts:h("x")},policyHash:h("policy"),validatorEngineTreeHash:h("engine"),issuedAt:new Date(0).toISOString(),rows:[{providerId:"synthetic-provider",status:"absent",contractHash:h("contract"),reason:"missing"}]});
const releaseEvidence={sourceCommit:"a".repeat(40),engineTreeHash:h("tree"),releaseIdentityHash:h("release")};
const accepted=(snapshot,bytes=snapshotBytes(snapshot))=>acceptedQualificationIdentity({binding:qualificationBinding(snapshot,bytes),releaseEvidence});
const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");

test("complete negative W287 inventory is valid and replaces old positive evidence",()=>{
  const first=base();
  assert.equal(validateProviderQualificationSnapshot(first,{target,allowExpired:true}).ok,true);
  const binding=qualificationBinding(first,snapshotBytes(first));
  const firstIdentity=accepted(first,snapshotBytes(first)),firstIdentityDigest=acceptedQualificationIdentityDigest(firstIdentity);
  const previous={qualificationBinding:binding,acceptedIdentity:firstIdentity,acceptedIdentityDigest:firstIdentityDigest};
  const next=makeQualificationSuccessor({snapshot:base(),predecessor:{generation:binding.generation,digest:binding.projectionDigest,adoptionDigest:firstIdentityDigest},target});
  assert.equal(compareQualificationSuccessor(next,previous,{target}),"successor");
  assert.deepEqual(next.rows.map(row=>row.status),["absent"]);
});

test("version two qualification never admits structured context",()=>{
  const snapshot=base();snapshot.rows=[{providerId:"synthetic-provider",status:"qualified",contractHash:h("contract"),receiptHash:h("receipt"),docsHash:h("docs"),requestHash:h("request"),responseHash:h("response"),observedAt:new Date(0).toISOString(),expiresAt:new Date(14400000).toISOString(),protectedContext:null}];
  assert.equal(validateProviderQualificationSnapshot(snapshot,{target,allowExpired:true}).ok,false,"v2 cannot carry capability data");
});

test("version three requires baseline and capability qualification",()=>{
  const snapshot=base();snapshot.schemaVersion=3;snapshot.rows=[{providerId:"synthetic-provider",status:"qualified",contractHash:h("contract"),receiptHash:h("receipt"),docsHash:h("docs"),requestHash:h("request"),responseHash:h("response"),observedAt:new Date(0).toISOString(),expiresAt:new Date(14400000).toISOString(),protectedContext:null}];
  assert.equal(validateProviderQualificationSnapshot(snapshot,{target,allowExpired:true}).ok,true,"baseline remains independently qualified with null capability");
  snapshot.rows[0].protectedContext={schemaVersion:"invalid"};
  assert.equal(validateProviderQualificationSnapshot(snapshot,{target,allowExpired:true}).ok,false,"malformed non-null capability is rejected");
});

test("fixture capability cannot enter production projection",()=>{
  const context={mode:"structured",exactQuery:null,entities:["Entity"],places:["Place"],eras:["Era"],exclusions:["exclude"]};
  const variant=(key,query)=>({providerId:"synthetic-provider",contractHash:h("contract"),queryKind:"text",protectedContext:context,negativeContext:context.exclusions,canonicalKey:key,query});
  const baseVariant=variant(h("base-key"),"Entity Place Era"),widenedVariant=variant(h("wide-key"),"Entity Place Era synonym");
  const tx=(v)=>({variantKey:v.canonicalKey,requestHash:h("request"),responseHash:h("response"),wireQueryHash:sha256(v.query),protectedContextHash:sha256(context),negativeContextHash:sha256(context.exclusions),queryParameter:"q",endpointOrigin:"https://fixture.invalid",endpointPath:"/search"});
  const capability={schemaVersion:"PProtectedContextQualificationV1",providerId:"synthetic-provider",contractHash:h("contract"),adapterFingerprint:h("adapter"),profileId:PROTECTED_CONTEXT_PROFILE_V1.profileId,profileHash:protectedContextProfileHash(),benchmarkHash:h("benchmark"),benchmarkResultHash:h("result"),probeType:"fixture",verdict:"PASS",observedAt:new Date(0).toISOString(),baseVariant,widenedVariant,transactions:[tx(baseVariant),tx(widenedVariant)],error:null};
  assert.ok(validateProtectedContextQualification(capability,{providerId:"synthetic-provider",contractHash:h("contract"),production:true,now:1}).errors.some(error=>/fixture|live/.test(error)));
});

test("snapshot target identity ignores key order and rejects differing values or fields",()=>{
  const reversedTarget={episodeId:fixture,slug:target.slug};
  assert.notDeepEqual(Object.keys(reversedTarget),Object.keys(target));
  assert.deepEqual(Object.keys(reversedTarget),["episodeId","slug"]);
  assert.equal(validateProviderQualificationSnapshot(base(),{target:reversedTarget,allowExpired:true}).ok,true,"expected target key order does not affect identity");
  const reversedSnapshot=base();
  reversedSnapshot.target={episodeId:fixture,slug:target.slug};
  assert.equal(validateProviderQualificationSnapshot(reversedSnapshot,{target,allowExpired:true}).ok,true,"snapshot target key order does not affect identity");

  const expectedTargetCases=[
    {slug:"other-synthetic-channel",episodeId:fixture},
    {slug:target.slug,episodeId:"EP901"},
    {slug:target.slug,episodeId:fixture,unexpected:true},
    {slug:target.slug},
  ];
  for(const changedTarget of expectedTargetCases){
    const result=validateProviderQualificationSnapshot(base(),{target:changedTarget,allowExpired:true});
    assert.equal(result.ok,false);
    assert.ok(result.errors.includes("snapshot target does not match channel"));
  }

  const snapshotTargetCases=[
    {slug:"other-synthetic-channel",episodeId:fixture},
    {slug:target.slug,episodeId:"EP901"},
    {slug:target.slug,episodeId:fixture,unexpected:true},
    {slug:target.slug},
  ];
  for(const changedTarget of snapshotTargetCases){
    const snapshot=base();
    snapshot.target=changedTarget;
    const result=validateProviderQualificationSnapshot(snapshot,{target,allowExpired:true});
    assert.equal(result.ok,false);
    assert.ok(result.errors.includes("snapshot target does not match channel"));
  }
});

test("malformed, duplicate, incomplete and fixture-positive rows fail closed",()=>{
  const duplicate=base();duplicate.rows.push({...duplicate.rows[0]});
  assert.equal(validateProviderQualificationSnapshot(duplicate,{allowExpired:true}).ok,false);
  const mismatchedReason=base();mismatchedReason.rows[0].reason="expired";
  assert.equal(validateProviderQualificationSnapshot(mismatchedReason,{allowExpired:true}).ok,false);
  const extra=base();extra.injected=true;
  assert.equal(validateProviderQualificationSnapshot(extra,{allowExpired:true}).ok,false);
  const fixturePositive=base();fixturePositive.rows=[{providerId:"fixture-local",status:"qualified",contractHash:h("c"),receiptHash:h("r"),docsHash:h("d"),requestHash:h("q"),responseHash:h("s"),observedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+1000).toISOString()}];
  assert.equal(validateProviderQualificationSnapshot(fixturePositive,{allowExpired:true}).ok,false);
});

test("successors reject stale parents, rollback, equivocation and non-exact replay",()=>{
  const first=base(), binding=qualificationBinding(first,snapshotBytes(first)),identity=accepted(first),previous={qualificationBinding:binding,acceptedIdentity:identity,acceptedIdentityDigest:acceptedQualificationIdentityDigest(identity)};
  assert.equal(compareQualificationSuccessor(first,previous,{target}),"replay");
  const stale=makeQualificationSuccessor({snapshot:base(),predecessor:{generation:binding.generation,digest:h("wrong"),adoptionDigest:previous.acceptedIdentityDigest},target});
  assert.throws(()=>compareQualificationSuccessor(stale,previous,{target}),/predecessor/);
  const rollback={...first,generation:0,predecessor:{generation:null,digest:null},issuedAt:new Date(1).toISOString()};
  assert.throws(()=>compareQualificationSuccessor(rollback,previous,{target}),/predecessor|generation/);
});

test("qualification expiry is fixed to the original observation and fails closed at the boundary",()=>{
  const observedAt="2026-10-01T00:00:00.000Z", expiresAt="2026-10-01T04:00:00.000Z";
  const qualified=base();
  qualified.rows=[{providerId:"synthetic-provider",status:"qualified",contractHash:h("contract"),receiptHash:h("receipt"),docsHash:h("docs"),requestHash:h("request"),responseHash:h("response"),observedAt,expiresAt}];
  assert.equal(validateProviderQualificationSnapshot(qualified,{now:Date.parse(expiresAt)-1}).ok,true);
  assert.equal(validateProviderQualificationSnapshot(qualified,{now:Date.parse(expiresAt)}).ok,false);
  assert.equal(validateProviderQualificationSnapshot(qualified,{now:Date.parse(expiresAt),allowExpired:true}).ok,true,"allowExpired preserves a negative replacement without making an expired row eligible");
  const renewed={...qualified,issuedAt:"2026-10-02T00:00:00.000Z"};
  assert.equal(validateProviderQualificationSnapshot(renewed,{now:Date.parse(expiresAt),allowExpired:true}).ok,true);
  assert.equal(Date.parse(renewed.rows[0].expiresAt),Date.parse(renewed.rows[0].observedAt)+14400000,"envelope issue time cannot renew the original observation deadline");
  const overlong=structuredClone(qualified);
  overlong.rows[0].expiresAt="2026-10-01T04:00:00.001Z";
  assert.equal(validateProviderQualificationSnapshot(overlong,{now:Date.parse(expiresAt)-1}).ok,false);
});

test("complete inventory binding rejects omitted, duplicate and mismatched provider contracts",()=>{
  const registry={providers:[{id:"alpha"},{id:"beta"}]};
  const contracts={providers:{alpha:{contract:{routeState:"QUALIFIED"}},beta:{contract:{routeState:"DISABLED"}}}};
  const bindings=[{providerId:"alpha",contractHash:h(JSON.stringify(contracts.providers.alpha.contract))},{providerId:"beta",contractHash:h(JSON.stringify(contracts.providers.beta.contract))}];
  const complete=base();
  complete.rows=bindings.map(row=>({providerId:row.providerId,status:"absent",contractHash:row.contractHash,reason:"missing"}));
  complete.inventoryHash=h(JSON.stringify(bindings));
  assert.equal(validateQualificationInventory(complete,registry,contracts),true,"negative rows still replace the full route inventory");
  assert.throws(()=>validateQualificationInventory({...complete,rows:complete.rows.slice(0,1)},registry,contracts),/complete current provider inventory/);
  assert.throws(()=>validateQualificationInventory({...complete,rows:[...complete.rows,complete.rows[0]]},registry,contracts),/complete current provider inventory/);
  const changed=structuredClone(contracts);
  changed.providers.beta.contract.routeState="QUALIFIED";
  assert.throws(()=>validateQualificationInventory(complete,registry,changed),/complete current provider inventory/);
});

test("missing contracts have exact null-hash negative rows and malformed present contracts retain identity",()=>{
  const registry={providers:[{id:"absent-entry"},{id:"legacy-entry"},{id:"null-contract"},{id:"scalar-contract"},{id:"array-contract"}]};
  const contracts={providers:{"legacy-entry":{endpoint:"legacy metadata"},"null-contract":{contract:null},"scalar-contract":{contract:17},"array-contract":{contract:[]}}};
  const bindings=inventoryBindings(registry,contracts),byId=new Map(bindings.map(row=>[row.providerId,row]));
  assert.equal(byId.get("absent-entry").contractHash,null);
  assert.equal(byId.get("legacy-entry").contractHash,null);
  for(const id of ["null-contract","scalar-contract","array-contract"])assert.equal(byId.get(id).contractHash,h(JSON.stringify(contracts.providers[id].contract)));
  const rows=bindings.map(row=>row.contractHash===null?{providerId:row.providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"}:{providerId:row.providerId,status:"absent",contractHash:row.contractHash,reason:"missing"});
  const snapshot={...base(),rows,inventoryHash:h(JSON.stringify(bindings))};
  assert.equal(validateProviderQualificationSnapshot(snapshot,{allowExpired:true}).ok,true);
  assert.equal(validateQualificationInventory(snapshot,registry,contracts),true);

  const mutations=[];
  const promoted=structuredClone(snapshot);Object.assign(promoted.rows[0],{status:"absent",reason:"missing"});mutations.push(promoted);
  const extra=structuredClone(snapshot);extra.rows[0].unexpected=true;mutations.push(extra);
  const wrongReason=structuredClone(snapshot);wrongReason.rows[0].reason="missing";mutations.push(wrongReason);
  const nonNullUnavailable=structuredClone(snapshot);Object.assign(nonNullUnavailable.rows.find(row=>row.providerId==="null-contract"),{status:"unqualified",reason:"contract-unavailable"});mutations.push(nonNullUnavailable);
  for(const candidate of mutations)assert.equal(validateProviderQualificationSnapshot(candidate,{allowExpired:true}).ok,false);
  assert.throws(()=>validateQualificationInventory({...snapshot,rows:snapshot.rows.slice(1)},registry,contracts),/complete current provider inventory/);
  const mismatched=structuredClone(snapshot);mismatched.rows.find(row=>row.providerId==="scalar-contract").contractHash=h("wrong");
  assert.throws(()=>validateQualificationInventory(mismatched,registry,contracts),/complete current provider inventory/);
});

test("present valid contract bindings use canonical content hashes",()=>{
  const root=repoRoot,registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8")),contracts=JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_contracts.json"),"utf8"));
  const providerIds=["commons-agency","nasa","nasa-svs","openverse","unsplash","usgs-3dep","wikimedia"];
  const bindings=inventoryBindings({providers:registry.providers.filter(row=>providerIds.includes(row.id))},contracts),byId=new Map(bindings.map(row=>[row.providerId,row.contractHash]));
  for(const id of providerIds)assert.equal(byId.get(id),contractHash(contracts.providers[id].contract),`${id} inventory binding matches canonical contract hash`);
  const contract=contracts.providers["commons-agency"].contract;
  const reverseKeys=value=>Array.isArray(value)?value.map(reverseKeys):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reverseKeys(item)])):value;
  const reordered=reverseKeys(contract);
  assert.equal(contractHash(contract),contractHash(reordered),"canonical contract hash ignores nested object key order");
  const registrySlice={providers:[{id:"commons-agency"}]};
  const originalBindings=inventoryBindings(registrySlice,{providers:{"commons-agency":{contract}}});
  const reorderedBindings=inventoryBindings(registrySlice,{providers:{"commons-agency":{contract:reordered}}});
  assert.deepEqual(originalBindings,reorderedBindings);
  assert.equal(h(JSON.stringify(originalBindings)),h(JSON.stringify(reorderedBindings)),"inventory hash is stable across contract object key order");
  const changed=structuredClone(contract);changed.request.method=`${changed.request.method}-changed`;
  const changedBindings=inventoryBindings(registrySlice,{providers:{"commons-agency":{contract:changed}}});
  assert.notEqual(originalBindings[0].contractHash,changedBindings[0].contractHash,"substantive contract change alters binding");
  assert.notEqual(h(JSON.stringify(originalBindings)),h(JSON.stringify(changedBindings)),"substantive contract change alters inventory hash");
});

test("exporter emits an authenticated successor with exact unavailable-contract rows",t=>{
  const fixture=fixtureForIntegration();
  const resolved=resolveQualificationTarget({engineRoot:fixture.engineRoot,targetRoot:fixture.channelRoot,targetSlug:fixture.target.slug,targetEpisode:fixture.target.episodeId});
  const predecessor=readQualificationPredecessor({root:fixture.channelRoot,target:fixture.target});
  const adopted=readAdoptedProviderQualification({root:fixture.channelRoot,episodeId:fixture.target.episodeId,now:fixture.testClock});
  const expiring=adopted.snapshot.rows.find(row=>row.status==="qualified");
  assert.ok(expiring,"fixture must contain a qualified row for cache-time expiry coverage");
  const expiry=Date.parse(expiring.expiresAt);
  const beforeExpiry=readAdoptedProviderQualification({root:fixture.channelRoot,episodeId:fixture.target.episodeId,now:expiry-1});
  const atExpiry=readAdoptedProviderQualification({root:fixture.channelRoot,episodeId:fixture.target.episodeId,now:expiry});
  assert.ok(beforeExpiry.eligibleProviderIds.includes(expiring.providerId));
  assert.ok(!atExpiry.eligibleProviderIds.includes(expiring.providerId),"cached lineage cannot extend qualification across expiry");
  assert.deepEqual(resolved.target,fixture.target);
  assert.equal(predecessor.adoptionDigest,adopted.acceptedIdentityDigest);
  assert.equal(adopted.acceptedIdentityDigest,fixture.acceptedIdentityDigest);
  assert.deepEqual(adopted.protectedContextByProvider,{},"legacy v2 authority grants baseline eligibility only");
  const outputFile=path.join(fixture.engineRoot,"build/audit/provider_qualification_release.json");
  const args=["--import",pathToFileURL(path.join(fixture.containerRoot,"clock.mjs")).href,path.join(repoRoot,"build/tools/export_provider_qualification.mjs"),"--engine-root",fixture.engineRoot,"--source-root",fixture.engineRoot,"--source-receipts",path.join(fixture.engineRoot,"plan/orders/W287/receipts"),"--target-root",fixture.channelRoot,"--target-slug",fixture.target.slug,"--target-episode",fixture.target.episodeId,"--predecessor",path.join(fixture.channelRoot,"build/runtime/engine_release_adoption.json"),"--output",outputFile];
  const env={...process.env,TEMP:path.join(fixture.containerRoot,"process-temp"),TMP:path.join(fixture.containerRoot,"process-temp"),TMPDIR:path.join(fixture.containerRoot,"process-temp")};
  const result=spawnSync(process.execPath,args,{cwd:fixture.engineRoot,encoding:"utf8",windowsHide:true,shell:false,env});
  assert.ok(!result.error&&result.status===0,`qualification exporter failed: ${result.error?.message||result.stdout||result.stderr||result.status}`);
  const candidate=JSON.parse(fs.readFileSync(outputFile,"utf8"));
  const registry=JSON.parse(fs.readFileSync(path.join(fixture.engineRoot,"build/config/provider_registry.json"),"utf8"));
  const contracts=JSON.parse(fs.readFileSync(path.join(fixture.engineRoot,"build/config/provider_contracts.json"),"utf8"));
  assert.equal(candidate.rows.length,registry.providers.length,"exporter retains complete provider inventory");
  assert.equal(validateProviderQualificationSnapshot(candidate,{now:fixture.testClock,target:fixture.target,allowExpired:true}).ok,true);
  assert.equal(validateQualificationInventory(candidate,registry,contracts),true);
  assert.equal(candidate.generation,predecessor.generation+1);
  assert.equal(candidate.schemaVersion,4,"new exporter emits the v4 identity-bound projection");
  assert.ok(candidate.rows.filter(row=>row.status==="qualified").every(row=>Object.hasOwn(row,"protectedContext")),"qualified v3 rows explicitly carry null when no capability is authorized");
  assert.deepEqual(candidate.predecessor,{generation:predecessor.generation,digest:predecessor.digest,adoptionDigest:predecessor.adoptionDigest});
  const unavailableIds=["agent-space","ai33","alibaba","claude-local","deepseek","gemini","gpt-image-2-codex"];
  const unavailableRows=candidate.rows.filter(row=>row.contractHash===null);
  assert.deepEqual(unavailableRows.map(row=>row.providerId).sort(),unavailableIds);
  for(const row of unavailableRows)assert.deepEqual(row,{providerId:row.providerId,status:"unqualified",contractHash:null,reason:"contract-unavailable"});

  const promoted=structuredClone(candidate);Object.assign(promoted.rows.find(row=>row.providerId===unavailableIds[0]),{status:"qualified",contractHash:h("promoted")});
  assert.equal(validateProviderQualificationSnapshot(promoted,{now:fixture.testClock,allowExpired:true}).ok,false,"unavailable contract cannot be promoted");
  const wrongKeys=structuredClone(candidate);wrongKeys.rows.find(row=>row.providerId===unavailableIds[0]).extra=true;
  assert.equal(validateProviderQualificationSnapshot(wrongKeys,{now:fixture.testClock,allowExpired:true}).ok,false,"unavailable row fields are exact");
  const wrongReason=structuredClone(candidate);wrongReason.rows.find(row=>row.providerId===unavailableIds[0]).reason="missing";
  assert.equal(validateProviderQualificationSnapshot(wrongReason,{now:fixture.testClock,allowExpired:true}).ok,false,"unavailable row reason is exact");
  assert.throws(()=>validateQualificationInventory({...candidate,rows:candidate.rows.filter(row=>row.providerId!==unavailableIds[0])},registry,contracts),/complete current provider inventory/);
  const changedBinding=structuredClone(candidate);changedBinding.rows.find(row=>row.contractHash!==null).contractHash=h("incorrect-binding");
  assert.throws(()=>validateQualificationInventory(changedBinding,registry,contracts),/complete current provider inventory/);

  const contractsFile=path.join(fixture.engineRoot,"build/config/provider_contracts.json"),changedContracts=JSON.parse(fs.readFileSync(contractsFile,"utf8"));
  changedContracts.providers["gpt-image-2-codex"].contract=null;
  const originalContracts=fs.readFileSync(contractsFile);
  try {
    fs.writeFileSync(contractsFile,JSON.stringify(changedContracts,null,2)+"\n");
    const malformed=spawnSync(process.execPath,args,{cwd:fixture.engineRoot,encoding:"utf8",windowsHide:true,shell:false,env});
    assert.ok(!malformed.error&&malformed.status===0,`exporter rejected a present malformed contract: ${malformed.error?.message||malformed.stdout||malformed.stderr||malformed.status}`);
    const malformedSnapshot=JSON.parse(fs.readFileSync(outputFile,"utf8")),malformedRow=malformedSnapshot.rows.find(row=>row.providerId==="gpt-image-2-codex");
    assert.deepEqual(malformedRow,{providerId:"gpt-image-2-codex",status:"invalid",contractHash:h("null"),reason:"invalid"});
    assert.equal(validateQualificationInventory(malformedSnapshot,registry,changedContracts),true);
    assert.equal(validateProviderQualificationSnapshot(malformedSnapshot,{now:fixture.testClock,target:fixture.target,allowExpired:true}).ok,true);
  } finally { fs.writeFileSync(contractsFile,originalContracts); }
});

test("batched release lineage reads preserve tag, blob, and ancestry refusals",t=>{
  const fixture=fixtureForIntegration();
  const {channelRoot,target,release,processTemp}=fixture;
  const env={...process.env,TEMP:processTemp,TMP:processTemp,TMPDIR:processTemp};
  const git=(args,{input}={})=>{
    const result=spawnSync("git",args,{cwd:channelRoot,encoding:"utf8",input,windowsHide:true,shell:false,env});
    assert.equal(result.error,undefined,result.error?.message);
    assert.equal(result.status,0,result.stderr);
    return result.stdout.trim();
  };
  const verify=()=>readQualificationLineage({root:channelRoot,target});
  const corrupt=message=>assert.throws(verify,error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT"&&error.message.includes(message));
  const tagRef=`refs/tags/${release.tagName}`,originalTag=git(["rev-parse",tagRef]),originalHead=git(["rev-parse","HEAD"]);
  const valid=verify();assert.equal(valid.tail.releaseEvidence.tag,release.tagName);
  const cacheDir=verifiedCacheDirectory(channelRoot);
  const cacheFile=path.join(cacheDir,fs.readdirSync(cacheDir).find(name=>name.startsWith("lineage-release-")&&name.endsWith(".json")));
  assert.ok(fs.existsSync(cacheFile),"successful lineage verification persists release evidence");
  fs.writeFileSync(cacheFile,"{garbled");
  const freshCode=`import {readQualificationLineage} from ${JSON.stringify(pathToFileURL(path.join(repoRoot,"build/tools/lib/provider_qualification_release.mjs")).href)};console.log(readQualificationLineage({root:${JSON.stringify(channelRoot)},target:${JSON.stringify(target)}}).tail.entryDigest);`;
  const fresh=spawnSync(process.execPath,["--input-type=module","-e",freshCode],{cwd:repoRoot,encoding:"utf8",windowsHide:true,shell:false,env});
  assert.equal(fresh.status,0,fresh.stderr||fresh.error?.message);
  assert.equal(fresh.stdout.trim(),valid.tail.entryDigest,"a garbled cache entry falls back to full verification");
  assert.doesNotThrow(()=>JSON.parse(fs.readFileSync(cacheFile,"utf8")),"full verification refreshes the cache");
  fs.rmSync(cacheFile);
  assert.equal(readQualificationLineage({root:channelRoot,target,cache:"bypass"}).tail.entryDigest,valid.tail.entryDigest);
  assert.ok(fs.existsSync(cacheFile),"authority bypass refreshes a successful cache entry");
  try{
    git(["tag","-f","-a",release.tagName,valid.tail.releaseEvidence.peeledCommit,"-m","engineTreeHash="+release.engineTreeHash,"-m","qualificationProjectionDigest="+"0".repeat(64)]);
    corrupt("lineage release tag annotation is invalid");
  }finally{git(["update-ref",tagRef,originalTag]);}
  try{
    git(["update-ref",tagRef,valid.tail.acceptedIdentity.sourceCommit]);
    corrupt("lineage release tag peel changed");
  }finally{git(["update-ref",tagRef,originalTag]);}
  const ledger=path.join(channelRoot,"research/channel/provider-qualification",target.episodeId,"lineage.jsonl"),originalLedger=fs.readFileSync(ledger);
  const anchorRef=`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`,originalAnchor=git(["rev-parse",anchorRef]);
  try{
    const row=structuredClone(valid.tail);row.releaseEvidence.evidencePath="build/releases";
    const {entryDigest,...body}=row;row.entryDigest=qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1",body);
    const ledgerBytes=Buffer.concat([canonicalQualificationBytes(row),Buffer.from("\n")]);fs.writeFileSync(ledger,ledgerBytes);
    const anchor={...valid.anchor,entryDigest:row.entryDigest,ledgerByteLength:ledgerBytes.length,ledgerSha256:h(ledgerBytes)};
    const anchorBytes=Buffer.concat([Buffer.from("wassup-doc:provider-qualification-anchor:v1\n"),canonicalQualificationBytes(anchor),Buffer.from("\n")]);
    const anchorOid=git(["hash-object","-w","--stdin"],{input:anchorBytes});git(["update-ref",anchorRef,anchorOid]);
    corrupt("lineage evidence paths are not blobs");
  }finally{fs.writeFileSync(ledger,originalLedger);git(["update-ref",anchorRef,originalAnchor]);}
  try{
    git(["update-ref","HEAD",valid.tail.acceptedIdentity.sourceCommit]);
    corrupt("release tag has not been merged into the target checkout");
  }finally{git(["update-ref","HEAD",originalHead]);}
  assert.equal(verify().tail.releaseEvidence.tag,release.tagName);
});

test("W287 receipt validation rejects every mutated proof boundary",()=>{
  const root=repoRoot,contract=loadProviderContract(root,"fixture-local");
  const fixture=JSON.parse(fs.readFileSync(path.join(root,"build/tools/fixtures/provider-probes/fixture-local.json"),"utf8"));
  const valid=runFixtureProbe({providerId:"fixture-local",contract,fixture});
  assert.equal(validateQualificationReceipt({receipt:valid,contract,now:Date.now()}).ok,true);
  const mutations=[
    receipt=>{receipt.schemaVersion="wrong";},
    receipt=>{receipt.probeType="unknown";},
    receipt=>{receipt.verdict="UNKNOWN";},
    receipt=>{receipt.error={code:"BAD"};},
    receipt=>{receipt.providerId="another-provider";},
    receipt=>{receipt.contractHash="0".repeat(64);},
    receipt=>{receipt.requestHash="missing";},
    receipt=>{receipt.responseHash=null;},
    receipt=>{receipt.observedPaths.push(receipt.observedPaths[0]);},
    receipt=>{receipt.observedPaths=[];},
    receipt=>{receipt.rightsEvidencePaths=[];},
    receipt=>{receipt.technicalEvidencePaths=["candidates.0.unknownField"];},
    receipt=>{receipt.rightsEvidencePaths=["elsewhere.0.rightsEvidence"];},
    receipt=>{receipt.technicalEvidencePaths=["candidates.1.technicalEvidence.bytes"];receipt.observedPaths.push("candidates.1.technicalEvidence.bytes");},
    receipt=>{receipt.recordedAt="not-a-time";},
    receipt=>{receipt.recordedAt=new Date(Date.now()+60_000).toISOString();},
    receipt=>{receipt.error={code:"UNEXPECTED",message:"non-pass"};},
  ];
  for(const mutate of mutations){
    const candidate=structuredClone(valid);mutate(candidate);
    assert.equal(validateQualificationReceipt({receipt:candidate,contract,now:Date.now()}).ok,false,`mutated W287 receipt should fail: ${mutate.toString()}`);
  }
  const changedContract={...contract,providerId:"different-provider"};
  assert.equal(validateQualificationReceipt({receipt:valid,contract:changedContract,now:Date.now()}).ok,false,"provider/contract binding failures deny qualification");
});

test("prepared qualification reuse re-checks bound files: a changed projection is refused after the recheck interval",async t=>{
  // EP001 P04 2026-10-12: per-page re-verification cost ~73% of a core; the prepared read is reused while bound inputs are unchanged.
  const fixture=fixtureForIntegration();
  const read=()=>readAdoptedProviderQualification({root:fixture.channelRoot,episodeId:fixture.target.episodeId,now:fixture.testClock});
  const first=read();assert.ok(first.eligibleProviderIds.length>0);
  assert.deepEqual(read().eligibleProviderIds,first.eligibleProviderIds,"an unchanged channel reuses the prepared read");
  const projection=path.join(fixture.channelRoot,"build/audit/provider_qualification_release.json");
  fs.writeFileSync(projection,fs.readFileSync(projection,"utf8").replace(/\n$/,"\n\n"));
  await new Promise(resolve=>setTimeout(resolve,5200));
  assert.throws(read,error=>/qualification-evidence-stale|projection/i.test(`${error.code} ${error.message}`),"a changed projection must fail closed at the next recheck");
});
