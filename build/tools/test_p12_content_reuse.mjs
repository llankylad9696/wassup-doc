import assert from "node:assert/strict";
import {buildQaReuseIdentity} from "./lib/p_delivery_adapters.mjs";

const sha="a".repeat(64),mediaManifest={items:[{itemId:"chapter-one",sha256:sha,kind:"video"}]};
const first=buildQaReuseIdentity({scope:"P12_CHAPTERS",mediaManifest,policy:{route:"luna"},rubric:{version:1},route:{provider:"codex-subscription",model:"gpt-6-luna",transport:"codex-session",accountId:"codex-a"},reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:"review-one",requestId:"request-one",accountId:"codex-a"},producerIdentity:{provider:"engine",model:"p-stage-runtime",sessionId:"attempt-one",requestId:"producer-one"},findings:[]});
const next=buildQaReuseIdentity({scope:"P12_CHAPTERS",mediaManifest,policy:{route:"luna"},rubric:{version:1},route:{provider:"codex-subscription",model:"gpt-6-luna",transport:"codex-session",accountId:"codex-b"},reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:"review-two",requestId:"request-two",accountId:"codex-b"},producerIdentity:{provider:"engine",model:"p-stage-runtime",sessionId:"attempt-two",requestId:"producer-two"},findings:[]});
assert.equal(first.identitySha256,next.identitySha256,"attempt and account provenance do not change QA content identity");
const changed=buildQaReuseIdentity({scope:"P12_CHAPTERS",mediaManifest:{items:[{itemId:"chapter-one",sha256:"b".repeat(64),kind:"video"}]},policy:{route:"luna"},rubric:{version:1},route:{provider:"codex-subscription",model:"gpt-6-luna",transport:"codex-session"},reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:"review-two",requestId:"request-two"},producerIdentity:{provider:"engine",model:"p-stage-runtime",sessionId:"attempt-two",requestId:"producer-two"},findings:[]});
assert.notEqual(first.identitySha256,changed.identitySha256,"changed media bytes invalidate QA reuse");
console.log("P12 content reuse identity tests passed");
