import {test} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {classifyDeferredDiscovery, isEssentialRequirement, selectPProviderRoutes} from "./lib/p_provider_requests.mjs";
import {acceptedQualificationIdentityDigest, canonicalQualificationBytes, currentProviderCredentialFingerprints, loadQualificationPolicy, protectedContextValidUntil, providerCredentialFingerprint, qualifiedRowUsable, qualificationDomainDigest, receiptIdentityFor, receiptReuseWindow, readQualificationLineage, resolveQualificationLineageLocation, validateProviderQualificationSnapshot} from "./lib/provider_qualification_release.mjs";
import {classifyProbeRow, probeLineageState} from "./supervisor_probe.mjs";

const EP_A = assertFixtureEpisode(["EP", "9", "81"].join(""), "validate-once lineage tests"), EP_B = assertFixtureEpisode(["EP", "9", "82"].join(""), "validate-once lineage tests");
const F = "f".repeat(64), G = "e".repeat(64), h = value => crypto.createHash("sha256").update(String(value)).digest("hex"), now = Date.parse("2026-10-09T12:00:00.000Z");
const root = () => {const base = path.join(process.cwd(), ".tmp"); fs.mkdirSync(base, {recursive: true}); return fs.mkdtempSync(path.join(base, "validate-once-lineage-"));};
const git = (cwd, args, input) => execFileSync("git", args, {cwd, encoding: "utf8", input, shell: false, windowsHide: true}).trim();
const init = dir => {fs.mkdirSync(dir, {recursive: true}); git(dir, ["init"]); git(dir, ["config", "user.name", "Fixture User"]); git(dir, ["config", "user.email", "fixture@example.invalid"]);};
const write = (dir, rel, text) => {const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file;};
const remove = dir => fs.rmSync(dir, {recursive: true, force: true});
const snapshot = (version = 4) => ({schemaVersion: version, sourceKind: "W287", target: {slug: "fixture", episodeId: EP_A}, generation: 0, predecessor: {generation: null, digest: null, adoptionDigest: null}, inventoryHash: h("inventory"), sourceHashes: {registry: h("r"), contracts: h("c"), docs: h("d"), receipts: h("x")}, policyHash: h("policy"), validatorEngineTreeHash: h("engine"), issuedAt: new Date(now).toISOString(), rows: []});
const qualifiedRow = extra => ({providerId: "provider", status: "qualified", contractHash: h("contract"), receiptHash: h("receipt"), docsHash: h("docs"), requestHash: h("request"), responseHash: h("response"), observedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), protectedContext: null, credentialFingerprint: F, ...extra});

test("channel lineage location resolves the single rooted episode", () => {
  const dir = root();
  try {
    init(dir); const target = {slug: "fixture", episodeId: EP_A};
    assert.deepEqual(resolveQualificationLineageLocation({root: dir, target}), {slug: "fixture", episodeId: null, ledgerPath: null, refName: null});
    write(dir, `research/channel/provider-qualification/${EP_A}/lineage.jsonl`, "{}\n");
    assert.deepEqual(resolveQualificationLineageLocation({root: dir, target}), {slug: "fixture", episodeId: EP_A, ledgerPath: `research/channel/provider-qualification/${EP_A}/lineage.jsonl`, refName: `refs/wassup-doc/provider-qualification/fixture/${EP_A}`});
    write(dir, `research/channel/provider-qualification/${EP_B}/lineage.jsonl`, "{}\n");
    assert.throws(() => resolveQualificationLineageLocation({root: dir, target}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT" && /more than one qualification lineage/.test(error.message));
    fs.rmSync(path.join(dir, `research/channel/provider-qualification/${EP_B}/lineage.jsonl`)); fs.rmdirSync(path.join(dir, `research/channel/provider-qualification/${EP_B}`));
    const oid = git(dir, ["hash-object", "-w", "--stdin"], "anchor"); git(dir, ["update-ref", "refs/wassup-doc/provider-qualification/fixture/channel", oid]);
    assert.throws(() => resolveQualificationLineageLocation({root: dir, target}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT" && /unexpected ref/.test(error.message));
    git(dir, ["update-ref", "-d", "refs/wassup-doc/provider-qualification/fixture/channel"]);
    write(dir, "research/channel/provider-qualification/notes/lineage.jsonl", "{}\n");
    assert.throws(() => resolveQualificationLineageLocation({root: dir, target}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT" && /unexpected entry/.test(error.message));
  } finally { remove(dir); }
});

test("missing-lineage history check is scoped to the channel branch", () => {
  const dir = root();
  try {
    init(dir); write(dir, "seed", "seed\n"); git(dir, ["add", "seed"]); git(dir, ["commit", "-m", "seed"]); const branch = git(dir, ["branch", "--show-current"]);
    git(dir, ["switch", "-c", "other"]); write(dir, `research/channel/provider-qualification/${EP_A}/lineage.jsonl`, "{}\n"); git(dir, ["add", "."]); git(dir, ["commit", "-m", "other lineage"]); git(dir, ["switch", branch]);
    assert.throws(() => readQualificationLineage({root: dir, target: {slug: "fixture", episodeId: EP_A}}), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
    write(dir, `research/channel/provider-qualification/${EP_A}/lineage.jsonl`, "{}\n"); git(dir, ["add", "."]); git(dir, ["commit", "-m", "lineage"]); git(dir, ["rm", `research/channel/provider-qualification/${EP_A}/lineage.jsonl`]); git(dir, ["commit", "-m", "remove lineage"]);
    assert.throws(() => readQualificationLineage({root: dir, target: {slug: "fixture", episodeId: EP_A}}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT" && /recorded in channel Git history/.test(error.message));
    const unborn = root(); try { init(unborn); assert.throws(() => readQualificationLineage({root: unborn, target: {slug: "fixture", episodeId: EP_A}}), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED"); } finally { remove(unborn); }
  } finally { remove(dir); }
});

test("credential fingerprint is a non-reversible digest of every named key", () => {
  const provider = {id: "p", keys: ["B_KEY", "A_KEY"]}, env = {A_KEY: "secret-value-123", B_KEY: "PENDING"}, fingerprint = providerCredentialFingerprint({provider, env});
  assert.match(fingerprint, /^[a-f0-9]{64}$/); assert.ok(!fingerprint.includes("secret-value-123")); assert.notEqual(fingerprint, h("secret-value-123")); assert.notEqual(fingerprint, h("wassup-doc:provider-credential-value:v1\nsecret-value-123"));
  assert.equal(fingerprint, providerCredentialFingerprint({provider, env: {A_KEY: "secret-value-123"}}));
  assert.equal(fingerprint, providerCredentialFingerprint({provider: {id: "p", keys: ["A_KEY", "B_KEY"]}, env}));
  assert.notEqual(fingerprint, providerCredentialFingerprint({provider, env: {A_KEY: "secret-value-124"}}));
  assert.notEqual(fingerprint, providerCredentialFingerprint({provider: {id: "q", keys: provider.keys}, env}));
  assert.notEqual(fingerprint, providerCredentialFingerprint({provider, env: {}}));
  assert.throws(() => providerCredentialFingerprint({provider: {id: "p", keys: "x"}}), error => error.code === "QUALIFICATION_INVALID");
  const dir = root(); try {const map = currentProviderCredentialFingerprints({root: dir, registry: {providers: [provider]}, env}); assert.deepEqual([...map.keys()], ["p"]);} finally {remove(dir);}
});

test("receipt reuse window binds receipt bytes and credential identity", () => {
  const dir = root();
  try {
    const receipt = {recordedAt: "2026-10-01T00:00:00.000Z"}, receiptBytes = Buffer.from(JSON.stringify(receipt));
    assert.deepEqual(receiptReuseWindow({receiptsDir: dir, providerId: "p", receiptBytes, receipt}), {maxAgeMs: 14400000, credentialFingerprint: null, reason: "identity-absent"});
    const file = path.join(dir, "p.live.identity.json"), sidecar = receiptIdentityFor({providerId: "p", receiptBytes, receipt, credentialFingerprint: F}); fs.writeFileSync(file, JSON.stringify(sidecar));
    assert.deepEqual(receiptReuseWindow({receiptsDir: dir, providerId: "p", receiptBytes, receipt, currentCredentialFingerprint: F}), {maxAgeMs: 604800000, credentialFingerprint: F, reason: "identity-current"});
    assert.deepEqual(receiptReuseWindow({receiptsDir: dir, providerId: "p", receiptBytes, receipt, currentCredentialFingerprint: G}), {maxAgeMs: 0, credentialFingerprint: null, reason: "credential-changed"});
    fs.writeFileSync(file, JSON.stringify({...sidecar, receiptSha256: G})); assert.equal(receiptReuseWindow({receiptsDir: dir, providerId: "p", receiptBytes, receipt}).reason, "identity-mismatch");
    fs.writeFileSync(file, "not json"); assert.equal(receiptReuseWindow({receiptsDir: dir, providerId: "p", receiptBytes, receipt}).reason, "identity-unreadable");
  } finally {remove(dir);}
});

test("snapshot validation applies the identity-bound ceiling only to fingerprinted rows", () => {
  const valid = snapshot(); valid.rows = [qualifiedRow({expiresAt: new Date(now + 604800000).toISOString()})];
  assert.equal(validateProviderQualificationSnapshot(valid, {allowExpired: true}).ok, true);
  const tooLong = structuredClone(valid); tooLong.rows[0].expiresAt = new Date(now + 604800001).toISOString(); assert.ok(validateProviderQualificationSnapshot(tooLong, {allowExpired: true}).errors.some(error => /qualification deadline invalid/.test(error)));
  const legacy = structuredClone(valid); legacy.rows[0].credentialFingerprint = null; legacy.rows[0].expiresAt = new Date(now + 14400001).toISOString(); assert.ok(validateProviderQualificationSnapshot(legacy, {allowExpired: true}).errors.some(error => /qualification deadline invalid/.test(error)));
  const missing = structuredClone(valid); delete missing.rows[0].credentialFingerprint; assert.ok(validateProviderQualificationSnapshot(missing, {allowExpired: true}).errors.some(error => /row fields are not exact/.test(error)));
  const oldVersion = structuredClone(valid); oldVersion.schemaVersion = 3; assert.ok(validateProviderQualificationSnapshot(oldVersion, {allowExpired: true}).errors.some(error => /row fields are not exact/.test(error)));
  const invalid = structuredClone(valid); invalid.rows[0].credentialFingerprint = "x"; assert.ok(validateProviderQualificationSnapshot(invalid, {allowExpired: true}).errors.some(error => /credential fingerprint is invalid/.test(error)));
});

test("row usability and protected-context validity are identity-bound", () => {
  const row = qualifiedRow({expiresAt: new Date(now + 10000).toISOString()});
  assert.deepEqual(qualifiedRowUsable({row: {...row, status: "absent"}, now}), {usable: false, reason: "not-qualified"});
  assert.deepEqual(qualifiedRowUsable({row, now: Date.parse(row.expiresAt)}), {usable: false, reason: "expired"});
  assert.deepEqual(qualifiedRowUsable({row, now, currentCredentialFingerprint: G}), {usable: false, reason: "credential-changed"});
  assert.deepEqual(qualifiedRowUsable({row, now, currentCredentialFingerprint: F}), {usable: true, reason: "usable"});
  const legacy = {...row}; delete legacy.credentialFingerprint; assert.deepEqual(qualifiedRowUsable({row: legacy, now}), {usable: true, reason: "usable"});
  assert.equal(protectedContextValidUntil({row, capability: {observedAt: new Date(now).toISOString()}}), Date.parse(row.expiresAt));
  assert.equal(protectedContextValidUntil({row: legacy, capability: {observedAt: new Date(now).toISOString()}}), Math.min(Date.parse(legacy.expiresAt), now + 14400000));
});

test("policy requires the validate-once ceiling", () => {
  assert.equal(loadQualificationPolicy(process.cwd()).identityBoundMaximumAgeSeconds, 604800);
  const dir = root();
  try {const policy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/config/provider_qualification_policy.json"), "utf8")); policy.schemaVersion = 2; fs.mkdirSync(path.join(dir, "build/config"), {recursive: true}); fs.writeFileSync(path.join(dir, "build/config/provider_qualification_policy.json"), JSON.stringify(policy)); assert.throws(() => loadQualificationPolicy(dir), error => error.code === "SCHEMA_MISMATCH");} finally {remove(dir);}
});

test("essential requirements and deferred pages classify from routing evidence", () => {
  assert.equal(isEssentialRequirement({requiredness: "essential"}), true); assert.equal(isEssentialRequirement({requiredness: "required"}), true); assert.equal(isEssentialRequirement({requiredness: "optional"}), false); assert.equal(isEssentialRequirement(undefined), false);
  const requirements = [{requirementId: "R1", requiredness: "essential"}, {requirementId: "R2", requiredness: "optional"}, {requirementId: "R3", requiredness: "essential"}], queryLedger = [{requirementId: "R1", providerId: "p1", status: "deferred", errors: [{code: "RATE_LIMIT", nextEligibleAt: "later"}]}, {requirementId: "R2", providerId: "p1", status: "deferred"}, {requirementId: "R3", providerId: "p1", status: "deferred"}, {requirementId: "R4", providerId: "p1", status: "deferred"}, {requirementId: "R1", providerId: "p2", status: "running"}], candidateLedger = [{requirementId: "R1", providerId: "p2", status: "completed", candidateIds: ["c"]}, {requirementId: "R3", providerId: "p1", status: "completed", candidateIds: ["c"]}];
  const result = classifyDeferredDiscovery({requirements, queryLedger, candidateLedger});
  assert.equal(result.degradable[0].reason, "capable-alternative-completed"); assert.equal(result.degradable[1].reason, "non-essential-requirement"); assert.equal(result.blocking[0].reason, "essential-without-alternative"); assert.equal(result.blocking[1].reason, "unknown-requirement"); assert.equal(result.running[0].reason, "running");
  assert.equal(result.degradable[0].code, "RATE_LIMIT"); assert.equal(result.degradable[0].nextEligibleAt, "later"); assert.equal(result.blocking[0].code, "TRANSPORT_FAILURE"); assert.throws(() => classifyDeferredDiscovery({requirements: null}), TypeError);
  assert.ok(fs.readFileSync(new URL("./lib/p_provider_requests.mjs", import.meta.url), "utf8").includes("isEssentialRequirement(requirement)"));
});

test("probe rows distinguish typed waits from idle jobs", () => {
  const later = new Date(now + 3600000).toISOString(), row = {status: "running", claimable: false};
  assert.deepEqual(classifyProbeRow({row: {...row, status: "completed"}, now}), {readiness: "completed", nextEligibleAt: null});
  assert.deepEqual(classifyProbeRow({row: {...row, claimable: true}, now}), {readiness: "claimable", nextEligibleAt: null});
  for (const job of [{state: {deferredWorker: {nextEligibleAt: later}}}, {state: {failureDisposition: {nextEligibleAt: later}}}, {state: {blockedExternal: {nextProbeAt: later}}}]) assert.deepEqual(classifyProbeRow({row, job, now}), {readiness: "waiting", nextEligibleAt: later});
  assert.equal(classifyProbeRow({row, job: {state: {deferredWorker: {nextEligibleAt: new Date(now + 8 * 86400000).toISOString()}}}, now}).readiness, "idle");
  assert.equal(classifyProbeRow({row, job: {state: {deferredWorker: {nextEligibleAt: new Date(now - 1).toISOString()}}}, now}).readiness, "idle"); assert.equal(classifyProbeRow({row, now}).readiness, "idle");
  const dir = root();
  try {
    assert.deepEqual(probeLineageState(dir), {state: "unavailable", reason: "channel project identity is unreadable"});
    write(dir, "build/channel_project.json", JSON.stringify({schemaVersion: 1})); assert.deepEqual(probeLineageState(dir), {state: "unavailable", reason: "channel project has no slug"});
    write(dir, "build/channel_project.json", JSON.stringify({schemaVersion: 1, slug: "fixture"})); init(dir); assert.deepEqual(probeLineageState(dir), {state: "absent"});
  } finally {remove(dir);}
});
