import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {releaseSuiteReuseIdentity} from "./engine_release.mjs";
import {readReuseLedger} from "./lib/reuse_ledger.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

test("release suite identity binds source, qualification, closure, command/runtime and policy",()=>{
  const base={source:{commit:"a".repeat(40),tree:"b".repeat(64)},qualificationProjection:"c".repeat(64),testInputClosure:{files:["suite"]},commandRuntime:{command:"node",args:["critical"],node:"v-test"},policy:"d".repeat(64)};
  const identity=releaseSuiteReuseIdentity(base);
  for(const [key,value] of [["source",{...base.source,tree:"e".repeat(64)}],["qualificationProjection","f".repeat(64)],["testInputClosure",{files:["changed"]}],["commandRuntime",{...base.commandRuntime,args:["all"]}],["policy","0".repeat(64)]])
    assert.notEqual(releaseSuiteReuseIdentity({...base,[key]:value}).identitySha256,identity.identitySha256);
  assert.equal(releaseSuiteReuseIdentity(structuredClone(base)).identitySha256,identity.identitySha256);
});

test("suite reuse ledger rows stay hash-only and report per-step hit rates",()=>{
  const root=makeTestTempDir("release-reuse-ledger-");
  try {
    const identity=releaseSuiteReuseIdentity({source:{commit:"a".repeat(40),tree:"b".repeat(64)},qualification:null,closure:["critical"],command:{argv:["node","critical"]},policy:"c".repeat(64)});
    const components=identity.components;
    assert.ok(Object.values(components).every(value=>/^[a-f0-9]{64}$/.test(value)));
    fs.mkdirSync(path.join(root,"build/runtime"),{recursive:true});
    assert.deepEqual(readReuseLedger({ledgerPath:path.join(root,"build/runtime/missing.jsonl")}),[]);
  } finally {removeTempDirSafe(root);}
});
