import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {buildQaReuseIdentity} from "./lib/p_delivery_adapters.mjs";
import {appendReuseLedgerRow,readReuseLedger,summarizeReuseLedger} from "./lib/reuse_ledger.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const producer={model:"p-stage-runtime",provider:"engine",sessionId:"producer-session",requestId:"producer-request"};
const reviewer={model:"gpt-6-luna",provider:"codex-subscription",sessionId:"reviewer-session",requestId:"reviewer-request"};
const media={items:[{itemId:"chapter-one",sha256:"a".repeat(64),kind:"video"}]};
const input={scope:"P12_CHAPTERS",mediaManifest:media,policy:{qa:"strict"},rubric:{version:1},route:{provider:"codex-subscription",model:"gpt-6-luna"},reviewerIdentity:reviewer,producerIdentity:producer,findings:[{itemId:"chapter-one",verdict:"pass",reviewerId:"one"}]};

test("QA identity binds artifacts, policy, rubric, route and distinct producer/reviewer identities",()=>{
  const identity=buildQaReuseIdentity(input);
  for(const change of [{mediaManifest:{items:[{...media.items[0],sha256:"b".repeat(64)}] }},{policy:{qa:"permissive"}},{rubric:{version:2}},{route:{provider:"codex-subscription",model:"other-model"}},{reviewerIdentity:{...reviewer,model:"other-reviewer-model"}},{producerIdentity:{...producer,model:"other-producer-model"}}])
    assert.notEqual(buildQaReuseIdentity({...input,...change}).identitySha256,identity.identitySha256);
  const findingsChanged=buildQaReuseIdentity({...input,findings:[{itemId:"chapter-one",verdict:"fail",reviewerId:"different"}]});
  assert.notEqual(findingsChanged.identitySha256,identity.identitySha256);
  // W491: session/account ids are provenance, not reuse identity (rechecked on read), so a new session reuses.
  assert.equal(buildQaReuseIdentity({...input,reviewerIdentity:{...reviewer,sessionId:"other-reviewer"},producerIdentity:{...producer,sessionId:"other-producer"}}).identitySha256,identity.identitySha256);
});

test("QA reuse ledger records hash-only outcomes and summarizes hit rate",()=>{
  const root=makeTestTempDir("w456e-qa-reuse-");
  try{
    const ledgerPath=path.join(root,"qa.jsonl"),identity=buildQaReuseIdentity(input),row={step:"qa-review",unitId:"p12-chapters",identitySha256:identity.identitySha256,outcome:"ran",missReason:null,componentDigests:identity.componentDigests};
    appendReuseLedgerRow({ledgerPath,row});appendReuseLedgerRow({ledgerPath,row:{...row,outcome:"hit"}});
    const rows=readReuseLedger({ledgerPath});assert.equal(rows.length,2);assert.equal(summarizeReuseLedger(rows).steps["qa-review"].hitRate,0.5);
    assert.equal(fs.readFileSync(ledgerPath,"utf8").includes("producer-session"),false);
  }finally{removeTempDirSafe(root);}
});
