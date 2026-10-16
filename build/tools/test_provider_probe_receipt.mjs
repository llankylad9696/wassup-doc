#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runFixtureProbe, runLiveProbe, writeProviderQualificationReceipt, writeProviderReceiptIdentity} from "./provider_probe.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {providerCredentialFingerprint,receiptReuseWindow} from "./lib/provider_qualification_release.mjs";
import {searchProvider} from "./lib/provider_clients.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const contract = loadProviderContract(root, "fixture-local");
const schema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/ProviderQualificationReceiptV1.schema.json"), "utf8"));
const sha256Pattern = /^[a-f0-9]{64}$/;

const fixture = JSON.parse(fs.readFileSync(path.join(root, "build/tools/fixtures/provider-probes/fixture-local.json"), "utf8"));
const pass = runFixtureProbe({providerId: "fixture-local", contract, fixture});
assert.equal(pass.verdict, "PASS");
assert.equal(pass.error, null);
assert.deepEqual(pass.rightsEvidencePaths, ["candidates.0.rightsEvidence"]);
assert.deepEqual(pass.technicalEvidencePaths, ["candidates.0.technicalEvidence.bytes", "candidates.0.technicalEvidence.mimeType"]);
assert.ok(pass.observedPaths.includes("candidates.0.providerItemId"));
assert.ok(sha256Pattern.test(pass.requestHash));
assert.ok(sha256Pattern.test(pass.responseHash));

const repeat = runFixtureProbe({providerId: "fixture-local", contract, fixture});
assert.equal(pass.requestHash, repeat.requestHash, "request hash must be deterministic");
assert.equal(pass.responseHash, repeat.responseHash, "response hash must be deterministic");

const fixtureError = runFixtureProbe({
  providerId: "fixture-local",
  contract,
  fixture: {error: {code: "TRANSPORT_FAILURE", message: "url=https://private.example body=private api_key=fixture-secret"}},
});
assert.equal(fixtureError.verdict, "DEFERRED");
assert.equal(fixtureError.error.code, "TRANSPORT_FAILURE");
assert.ok(!JSON.stringify(fixtureError).includes("private.example"));
assert.ok(!JSON.stringify(fixtureError).includes("fixture-secret"));

const broken = runFixtureProbe({providerId: "fixture-local", contract, fixture: {response: {unexpected: [{api_key: "must-not-persist", sourceUrl: "https://private.example/?token=secret", body: "private body"}]}}});
assert.equal(broken.verdict, "FAIL");
assert.equal(broken.error.code, "PROVIDER_SHAPE_ERROR");
const encodedBroken = JSON.stringify(broken);
assert.ok(!encodedBroken.includes("must-not-persist"));
assert.ok(!encodedBroken.includes("private.example"));
assert.ok(!encodedBroken.includes("private body"));

const priorFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("auth-deferred probe must not send a request"); };
let authDeferred;
try {
  authDeferred = await runLiveProbe({
    providerId: "europeana",
    contract: loadProviderContract(root, "europeana"),
    env: {},
  });
} finally { globalThis.fetch = priorFetch; }
assert.equal(authDeferred.verdict, "DEFERRED");
assert.equal(authDeferred.error.code, "AUTH_UNAVAILABLE");
assert.equal(authDeferred.responseHash, null);

let liveCalls = 0;
const previousLiveFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  liveCalls++;
  const parsed = new URL(url);
  assert.equal(parsed.hostname, "archive.org");
  assert.equal(options.method || "GET", "GET");
  assert.equal(options.redirect, "manual", "live probe must refuse redirects outside its bounded transcript");
  const payload=parsed.pathname==="/advancedsearch.php"
    ? {response:{numFound:1,docs:[{identifier:"archive-probe-item",title:"Hoover Dam photograph",mediatype:"image"}]}}
    : {metadata:{identifier:"archive-probe-item",title:"Hoover Dam photograph",licenseurl:"https://creativecommons.org/publicdomain/zero/1.0/",mediatype:"image"},files:[{name:"dam.jpg",format:"JPEG",size:"2048",width:640,height:480}]};
  if(parsed.pathname==="/advancedsearch.php")assert.equal(parsed.searchParams.get("rows"),"1","live probe must request one result");
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {"content-type": "application/json"},
  });
};
let livePass;
try {
  livePass = await runLiveProbe({providerId: "internet-archive", contract: loadProviderContract(root, "internet-archive"), env: {}});
} finally { globalThis.fetch = previousLiveFetch; }
assert.equal(livePass.verdict, "PASS");
assert.equal(livePass.error, null);
assert.equal(liveCalls, 2, "Archive qualification uses one search and one item-metadata request");
assert.ok(sha256Pattern.test(livePass.responseHash));
assert.ok(livePass.observedPaths.includes("candidates.0.rawRights"));
assert.ok(livePass.rightsEvidencePaths.includes("candidates.0.rawRights"));
assert.ok(livePass.technicalEvidencePaths.includes("candidates.0.technicalEvidence.bytes"));
const emptyArchive=runFixtureProbe({providerId:"internet-archive",contract:loadProviderContract(root,"internet-archive"),fixture:{response:{candidates:[],totalAvailable:0,next:null,responseShape:"empty"}}});
assert.equal(emptyArchive.verdict,"FAIL");
assert.equal(emptyArchive.error.code,"NO_COVERAGE");
await assert.rejects(
  () => searchProvider("loc", "ordinary production query", {env: {}}),
  error => error.code === "CAPABILITY_UNAVAILABLE",
  "ordinary provider search must remain blocked while its route is unqualified",
);

const poisoned = {
  ...pass,
  providerId: "fixture-local",
  responseHash: crypto.createHash("sha256").update("safe").digest("hex"),
  endpointLabel: "fixture-local",
  observedPaths: [...pass.observedPaths],
};
const secretLeaked = {...poisoned, error: {code: "PROVIDER_SHAPE_ERROR", message: "api_key=live-secret-value"}, verdict: "FAIL"};
const scratchRoot = path.join(root, "build", "tmp");
fs.mkdirSync(scratchRoot, {recursive: true});
const receiptRoot = fs.mkdtempSync(path.join(scratchRoot, "w287-provider-probe-"));
try {
  assert.throws(() => writeProviderQualificationReceipt({root: receiptRoot, receipt: secretLeaked}), /secret-shaped/);
  const target = writeProviderQualificationReceipt({root: receiptRoot, receipt: pass});
  assert.ok(target.endsWith(path.join("receipts", "fixture-local.fixture.receipt.json")));
  const saved = JSON.parse(fs.readFileSync(target, "utf8"));
  assert.deepEqual(saved, pass);
  const liveFile=path.join(path.dirname(target),"fixture-local.live.receipt.json"),provider={id:"fixture-local",keys:[]},env={};
  fs.writeFileSync(liveFile,JSON.stringify({...pass,probeType:"live"}));
  writeProviderReceiptIdentity({receiptFile:liveFile,provider,env});
  fs.writeFileSync(liveFile,JSON.stringify({...pass,probeType:"live",protectedContextQualification:{verdict:"PASS"}}));
  const reuse=()=>{const receiptBytes=fs.readFileSync(liveFile);return receiptReuseWindow({receiptsDir:path.dirname(liveFile),providerId:provider.id,receiptBytes,receipt:JSON.parse(receiptBytes),currentCredentialFingerprint:providerCredentialFingerprint({provider,env})});};
  assert.equal(reuse().reason,"identity-mismatch","a merged receipt invalidates its old byte identity");
  writeProviderReceiptIdentity({receiptFile:liveFile,provider,env});
  assert.equal(reuse().reason,"identity-current","refreshing the identity preserves the credential-bound reuse window");
} finally {
  fs.rmSync(receiptRoot, {recursive: true, force: true});
}

assert.equal(schema.additionalProperties, false);
assert.deepEqual(schema.required, ["schemaVersion", "providerId", "probeType", "endpointLabel", "contractHash", "requestHash", "responseHash", "observedPaths", "declaredLimits", "rightsEvidencePaths", "technicalEvidencePaths", "verdict", "error", "recordedAt"]);
assert.equal(pass.declaredLimits.documentedMaxQueryChars, null, "receipt must not invent undocumented query limits");
assert.equal(pass.declaredLimits.effectiveMaxQueryChars, null, "receipt must not invent unsupported effective limits");
assert.equal(pass.declaredLimits.pageSize, contract.pagination.pageSize, "receipt retains only the declared page size");
assert.equal(pass.declaredLimits.maxPageSize, null, "receipt must retain null for an undeclared maximum");

console.log("test_provider_probe_receipt: PASS");
