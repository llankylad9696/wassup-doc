import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {providerPageReuseKey} from "./lib/provider_frontier.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";
import {readReuseLedger} from "./lib/reuse_ledger.mjs";
import {enforceReuseRegression} from "./lib/reuse_ledger.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

test("provider page keys normalize away run identity but bind query cursor contract and credential",()=>{
  const base={requirementId:"requirement-a",providerId:"provider-a",query:"normalized query",filters:{license:["cc0","cc-by"]},cursor:{page:2},contractHash:"a".repeat(64),credentialFingerprint:"b".repeat(64),inputHashes:{adapter:"c".repeat(64)}};
  assert.equal(providerPageReuseKey(base),providerPageReuseKey({...base}));
  const firstKey=providerPageReuseKey(base),retryKey=providerPageReuseKey({...base,retryOrder:99,outputOrder:["different"]});
  assert.equal(firstKey,retryKey);
  assert.doesNotThrow(()=>enforceReuseRegression({firstRun:[{step:"provider-page",unitId:firstKey,outcome:"ran"}],secondRun:[{step:"provider-page",unitId:retryKey,outcome:"hit"}]}));
  assert.throws(()=>enforceReuseRegression({firstRun:[{step:"provider-page",unitId:firstKey,outcome:"ran"}],secondRun:[{step:"provider-page",unitId:"changed",outcome:"miss"}],volatileOnlyDrift:true}),error=>error.code==="REUSE_REGRESSION");
  for(const patch of [{cursor:{page:3}},{filters:{license:["cc0"]}},{contractHash:"d".repeat(64)},{credentialFingerprint:"e".repeat(64)}]) assert.notEqual(providerPageReuseKey(base),providerPageReuseKey({...base,...patch}));
});

test("preflight identity is root independent and errors never become hits",()=>{
  const a=makeTestTempDir("provider-reuse-a-"),b=makeTestTempDir("provider-reuse-b-");
  try {
    for(const root of [a,b]) {fs.mkdirSync(path.join(root,"build/config"),{recursive:true});for(const name of ["provider_registry.json","provider_contracts.json","provider_docs_audit.json","provider_qualification_policy.json"])fs.writeFileSync(path.join(root,"build/config",name),"same\n");}
    const options={step:"provider-probe",providerId:"provider-a",credentialFingerprint:"a".repeat(64),route:"route-a",adapter:"adapter-v1",inputs:{contract:"b".repeat(64)}};
    const identityA=providerPreflightReuseIdentity({...options,root:a}),identityB=providerPreflightReuseIdentity({...options,root:b});
    assert.equal(identityA.identitySha256,identityB.identitySha256);
    assert.equal(recordProviderReuse({root:a,identity:identityA}).outcome,"ran");
    const reused=recordProviderReuse({root:a,identity:identityA});assert.equal(reused.outcome,"hit");assert.equal(reused.hitRates["provider-probe"].hitRate,0.5);
    assert.equal(recordProviderReuse({root:a,identity:identityA,outcome:"miss",missReason:"deferred-or-error"}).outcome,"miss");
    assert.deepEqual(readReuseLedger({ledgerPath:path.join(a,"build/runtime/reuse_ledger.jsonl")}).map(row=>row.outcome),["ran","hit","miss"]);
  } finally {removeTempDirSafe(a);removeTempDirSafe(b);}
});
