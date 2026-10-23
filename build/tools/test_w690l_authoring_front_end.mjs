#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildShotBank, promptRows} from "./lib/shot_bank.mjs";
import {mergeShotBankCandidates} from "./p04_discovery.mjs";
import {runAuthoring, publishInboxJob} from "./lib/author_episode.mjs";
import {readLedger} from "./lib/run_ledger.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const episode = "EP900";
const rootFor = prefix => makeTestTempDir(prefix);
const put = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const candidate = ({id, providerId = "loc", mediaType = "image", rightsStatus = "KNOWN", license = "cc0"} = {}) => {
  const requestHash = hash(`${providerId}:${id}:request`), contractHash = hash(`${providerId}:contract`);
  const isVideo = mediaType === "video";
  const states = {
    mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: rightsStatus === "KNOWN" ? "VALUE" : "UNKNOWN",
    mimeType: "VALUE", codec: isVideo ? "VALUE" : "NOT_APPLICABLE", bytes: "VALUE", width: "VALUE", height: "VALUE",
    durationMs: isVideo ? "VALUE" : "NOT_APPLICABLE", frameRate: isVideo ? "VALUE" : "NOT_APPLICABLE", colorSpace: "UNKNOWN",
    audioChannels: isVideo ? "VALUE" : "NOT_APPLICABLE", contentHash: "UNKNOWN",
  };
  return {
    schemaVersion: "2.0.0", candidateId: `${providerId}:${id}`, providerId, providerItemId: id, mediaType,
    sourceUrl: `https://media.example.test/${id}`, directUrl: `https://media.example.test/${id}.${isVideo ? "mp4" : "jpg"}`, thumbnailUrl: null,
    rights: {status: rightsStatus, license: rightsStatus === "KNOWN" ? license : null, statement: rightsStatus === "KNOWN" ? "Open rights record" : null, evidenceUri: rightsStatus === "KNOWN" ? `https://archive.example.test/rights/${id}` : null},
    technical: {mimeType: isVideo ? "video/mp4" : "image/jpeg", codec: isVideo ? "h264" : null, bytes: 1000, width: 1920, height: 1080, durationMs: isVideo ? 5000 : null, frameRate: isVideo ? 25 : null, colorSpace: null, audioChannels: isVideo ? 2 : null},
    relevance: {queryTerms: ["archive"], matchedTerms: ["archive"], coverage: 1, score: 90, warning: false},
    contentHash: null, requestHash, fieldStates: states,
    provenance: {contractHash, requestHash, rawRecordHash: hash(`${providerId}:${id}:raw`), queryVariantId: "archive-query", retrievedAt: "2026-10-20T00:00:00.000Z"},
    transferRecipe: {providerId, providerItemId: id, recordUri: `https://archive.example.test/item/${id}`, adapterHash: hash("adapter"), contractHash, sourceKind: isVideo ? "video" : "image", renditionPolicy: "provider-default", providerMetadata: {}},
  };
};
const bankItem = (row, terms = ["archive"]) => ({candidateV2: row, title: `Title ${row.providerItemId}`, description: "Archive record description", year: 1935, matchedTerms: terms});

function testShotBankFiltersOrdersAndCaps() {
  const root = rootFor("w690l-bank-");
  try {
    const items = [
      bankItem(candidate({id: "img"}), ["one"]),
      bankItem(candidate({id: "video-two", mediaType: "video"}), ["one", "two"]),
      bankItem(candidate({id: "video-one", mediaType: "video"}), ["one"]),
      bankItem(candidate({id: "no-rights", rightsStatus: "UNKNOWN"})),
      {candidateV2: {schemaVersion: "invalid"}, title: "Invalid"},
    ];
    const pullFile = put(root, "archive_pull.json", {schemaVersion: "ArchivePullV1", episodeId: episode, createdAt: "2026-10-20T00:00:00.000Z", policyHash: hash("policy"), terms: [], queries: [], items, summary: {providers: {}, notes: []}});
    const bank = buildShotBank({episode, pulls: [{path: pullFile, doc: JSON.parse(fs.readFileSync(pullFile, "utf8"))}], maxItems: 2});
    assert.deepEqual(bank.items.map(row => row.candidateId), ["loc:video-two", "loc:video-one"]);
    assert.deepEqual(bank.excluded, {invalidCandidate: 1, rightsNotAccepted: 1, overCap: 1});
    assert.equal(bank.sourcePulls[0].sha256, hash(fs.readFileSync(pullFile)));
    assert.ok(bank.items.every(row => row.description.length <= 300));
    assert.deepEqual(Object.keys(promptRows(bank)[0]).sort(), ["description", "id", "mediaType", "providerId", "title", "year"]);
    assert.equal(Object.hasOwn(promptRows(bank)[0], "candidate"), false);
  } finally { removeTempDirSafe(root); }
}

function testP04ShotBankEdgesAreBeatScoped() {
  const record = candidate({id: "linked"});
  const bank = {schemaVersion: "ShotBankV1", episodeId: episode, createdAt: "2026-10-20T00:00:00.000Z", sourcePulls: [], items: [{id: "bank-item-1", providerId: record.providerId, candidateId: record.candidateId, candidate: record}], excluded: {invalidCandidate: 0, rightsNotAccepted: 0, overCap: 0}};
  const requirements = [{opportunityId: "req-one", beatId: "beat-one"}, {opportunityId: "req-two", beatId: "beat-two"}];
  const frontier = {runId: "fixture-run", candidateRecords: [], queryLedger: [], candidateLedger: []};
  const merged = mergeShotBankCandidates(frontier, requirements, bank, {beats: [{id: "beat-one", shotBankIds: ["bank-item-1"]}, {id: "beat-two", shotBankIds: []}]});
  assert.equal(merged.candidateRecords.length, 1);
  assert.deepEqual(merged.queryLedger.map(row => row.requirementId), ["req-one"]);
  assert.deepEqual(merged.candidateLedger.map(row => row.candidateIds), [[record.candidateId]]);
  // EP001 P04 2026-10-23: the archives that built the shot bank are now searched live, so the same asset arrives twice with
  // different query-bound fields (request hash, query variant, retrieval time, preview). That is not a conflict: the live
  // search record stands. A different asset (rights below) under the same id still fails.
  const live = {...record, requestHash: "f".repeat(64), thumbnailUrl: "https://example.org/live-preview.jpg", provenance: {...record.provenance, queryVariantId: "live-query", retrievedAt: "2026-10-23T09:00:00.000Z"}};
  const relinked = mergeShotBankCandidates({...frontier, candidateRecords: [live]}, requirements, bank, {beats: [{id: "beat-one", shotBankIds: ["bank-item-1"]}]});
  assert.equal(relinked.candidateRecords.length, 1);
  assert.equal(relinked.candidateRecords[0].requestHash, live.requestHash, "the live search record stands");
  assert.deepEqual(relinked.candidateLedger.map(row => row.candidateIds), [[record.candidateId]], "the bank still links the asset to its beat");
  assert.throws(() => mergeShotBankCandidates({...frontier, candidateRecords: [{...record, rights: {...record.rights, statement: "conflict"}}]}, requirements, bank, {beats: [{id: "beat-one", shotBankIds: ["bank-item-1"]}]}), error => error.code === "SCHEMA_MISMATCH");

  const source = fs.readFileSync(path.join(ROOT, "build/tools/p04_discovery.mjs"), "utf8");
  assert.match(source, /if\(fs\.existsSync\(shotBankPath\)&&fs\.existsSync\(beatsPath\)\)/, "P04 gates the new merge on both optional files existing");
  assert.match(source, /frontier=mergeShotBankCandidates\(frontier,opportunities\.items,bank,beats\)/);
}

function writeStageOutputs(root, stageId, count, outputs) {
  for (const relative of outputs) {
    const target = path.join(root, relative);
    if (stageId === "A03" && relative.endsWith("/archive_pull")) {
      put(root, `${relative}/archive_pull.json`, {schemaVersion: "ArchivePullV1", episodeId: episode, createdAt: "2026-10-20T00:00:00.000Z", policyHash: hash("p"), terms: [], queries: [], items: [], summary: {providers: {}, notes: []}});
    } else if (stageId === "A03" && relative.endsWith("/shot_bank.json")) {
      put(root, relative, {schemaVersion: "ShotBankV1", episodeId: episode, createdAt: "2026-10-20T00:00:00.000Z", sourcePulls: [], items: [{id: `bank-${count}`, mediaType: "video", title: "Fixture item", description: "Fixture archive record", year: 1935, providerId: "loc"}], excluded: {invalidCandidate: 0, rightsNotAccepted: 0, overCap: 0}});
    } else if (stageId === "A01" && relative.endsWith("topic_decision.json")) {
      put(root, relative, {schemaVersion: "TopicDecisionV1", winner: {id: "fixture-topic", title: "Fixture topic"}, runnersUp: []});
    } else if (stageId === "A02" && relative.endsWith("claims.json")) {
      put(root, relative, {schemaVersion: "ClaimLedgerV1", claims: [{id: "claim-one", status: "verified", support: [{source_id: "source-one"}]}]});
    } else if (stageId === "A02" && relative.endsWith("sources.json")) {
      put(root, relative, {schemaVersion: "SourceLedgerV1", sources: [{id: "source-one", url: "https://example.test/source", accessed: "2026-10-20"}]});
    } else if (stageId === "A02" && !relative.endsWith("authoring_research.json")) {
      put(root, relative, {schemaVersion: 1, items: []});
    } else if (stageId === "A04" && relative.endsWith("/beats.json")) {
      put(root, relative, {schemaVersion: 1, episode, beats: [{id: "beat-fixture", chapterId: "chapter-fixture", narration: "Fixture authored script."}]});
    } else if (stageId === "A04" && relative.endsWith("/narration.txt")) {
      put(root, relative, "Fixture authored script.\n");
    } else if (stageId === "A04") {
      put(root, relative, relative.endsWith(".json") ? {schemaVersion: 1, episode, beats: []} : "# Fixture\n\nFixture authored script.\n");
    } else if (stageId === "A05" && relative.endsWith(".mp3")) {
      put(root, relative, "fixture-mp3");
    } else if (stageId === "A05") {
      put(root, relative, {schemaVersion: 3, episode, voiceId: "user-selected"});
    } else {
      put(root, relative, {schemaVersion: 1, episode});
    }
  }
}

function setupAuthoringRoot() {
  const root = rootFor("w690l-authoring-");
  put(root, "production/AUTHORING_MAP.json", fs.readFileSync(path.join(ROOT, "production/AUTHORING_MAP.json"), "utf8"));
  put(root, "build/config/platform_compliance_policy.json", fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_policy.json"), "utf8"));
  put(root, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "selected", selectionSource: "user", locale: "en-GB"});
  put(root, "build/config/llm_routing.json", {tasks: {}});
  put(root, "build/creative_contract.json", {adaptiveContract: {kind: "fixture"}});
  put(root, "production/SUPERVISOR_POLICY.json", {creativeAuthor: {}});
  put(root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", research: {claimsFile: "research/episodes/{episode}/claims.json", sourcesFile: "research/episodes/{episode}/sources.json"}});
  put(root, "research/inputs/seed.json", {seed: "stable"});
  put(root, "research/terms.json", {terms: [{term: "first", kind: "entity"}]});
  put(root, "research/candidates.json", [{id: "fixture-topic", title: "Fixture topic", pull: "research/topic-pull.json"}]);
  put(root, "research/topic-pull.json", {schemaVersion: "ArchivePullV1", items: []});
  put(root, "research/benchmark.json", {schemaVersion: "BenchmarkV1", videos: [{videoId: "competitor-one", status: "ok"}, {videoId: "competitor-two", status: "ok"}]});
  return root;
}

async function testAuthoringOrchestration() {
  const root = setupAuthoringRoot();
  try {
    const calls = [];
    let a03Count = 0;
    let failA03 = false;
    const run = async ({stageId, outputs}) => {
      calls.push(stageId);
      if (stageId === "A03") {
        a03Count++;
        if (failA03) return {exitCode: 17};
      }
      writeStageOutputs(root, stageId, a03Count || 1, outputs);
      return {exitCode: 0};
    };
    const args = {root, episode, channel: "fixture-channel", inputs: {candidates: "research/candidates.json", research: ["research/inputs"], terms: "research/terms.json", benchmark: "research/benchmark.json", competitors: ["competitor-one", "competitor-two"]}, run, now: () => new Date("2026-10-20T00:00:00.000Z")};
    const first = await runAuthoring(args);
    assert.equal(first.status, "completed");
    assert.deepEqual(calls, ["A01", "A02", "A03", "A04", "A05", "A06"]);
    calls.length = 0;
    await runAuthoring(args);
    assert.deepEqual(calls, [], "identical input identity reuses every completed stage");
    const dry = await runAuthoring({...args, dryRun: true});
    assert.equal(dry.status, "dry-run");
    assert.ok(dry.plan.every(row => row.status === "reuse"), "dry run reports current reusable stages");
    assert.deepEqual(calls, [], "dry run never executes a stage runner");

    put(root, "research/terms.json", {terms: [{term: "changed", kind: "entity"}]});
    await runAuthoring(args);
    assert.deepEqual(calls, ["A03", "A04", "A05", "A06"], "changed A03 input reruns that stage and every dependent stage");

    put(root, "research/terms.json", {terms: [{term: "failure then resume", kind: "entity"}]});
    calls.length = 0;
    failA03 = true;
    await assert.rejects(runAuthoring(args), error => error.stageId === "A03" && error.exitCode === 17);
    assert.deepEqual(calls, ["A03"]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "research/EP900/authoring_run.json"), "utf8")).stages.A03.status, "failed");
    failA03 = false;
    calls.length = 0;
    await runAuthoring(args);
    assert.deepEqual(calls, ["A03", "A04", "A05", "A06"], "failed stage resumes without discarding earlier successful records");

    const ledger = readLedger({root, episodeId: episode, runId: `authoring-${episode}`});
    assert.ok(ledger.length >= 6 * 4, "each stage attempt is appended to RunLedger");
    assert.ok(ledger.some(row => row.stageId === "A03" && row.status === "failed"));
    assert.ok(ledger.every(row => Number.isSafeInteger(row.wallClockMs) && Number.isSafeInteger(row.bytesWritten) && row.status));
    assert.equal(ledger.filter(row => row.stageId === "A01").at(-1).status, "reused");
  } finally { removeTempDirSafe(root); }
}

function testAuthoringMapGovernance() {
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production/AUTHORING_MAP.json"), "utf8"));
  assert.equal(map.schemaVersion, "AuthoringMapV1");
  assert.deepEqual(map.stages.map(row => row.id), ["A01", "A02", "A03", "A04", "A05", "A06"]);
  assert.equal(map.handoff.to, "P00");
  assert.ok(map.handoff.via.startsWith("production/inbox/<jobId>/job.json"), "A06 hands off through the autopilot inbox");
  assert.deepEqual(map.stages.find(row => row.id === "A06").outputs, ["research/{episode}/inbox_publish.json"]);
}

function testInboxPublication() {
  const root = rootFor("w690l-inbox-");
  try {
    put(root, `assets/audio/narration/${episode}.mp3`, "mp3-bytes");
    put(root, `scripts/${episode}/script.md`, "# Script\n\nNarration.\n");
    const first = publishInboxJob({root, episode});
    assert.equal(first.reused, false);
    const jobDir = path.join(root, "production/inbox", first.jobId);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(jobDir, "job.json"), "utf8")), {jobId: first.jobId, episode, pipelineId: "p00-p13-v1", origin: {kind: "authored", publishReceipt: `research/${episode}/inbox_publish.json`}, inputs: {audio: "narration.mp3", script: "script.md"}});
    assert.equal(fs.readFileSync(path.join(jobDir, "script.md"), "utf8"), "# Script\n\nNarration.\n");
    assert.ok(!fs.readdirSync(path.join(root, "production/inbox")).some(name => name.startsWith(".incoming-")), "no staging directory remains");
    // The supervisor moves a claimed job; the receipt still makes an identical re-publish a reuse, not a duplicate job.
    fs.mkdirSync(path.join(root, "production/jobs"), {recursive: true});
    fs.renameSync(jobDir, path.join(root, "production/jobs", first.jobId));
    assert.equal(publishInboxJob({root, episode}).reused, true);
    put(root, `scripts/${episode}/script.md`, "# Script\n\nChanged narration.\n");
    assert.throws(() => publishInboxJob({root, episode}), /publish a revision/);
    fs.rmSync(path.join(root, `research/${episode}/inbox_publish.json`));
    assert.throws(() => publishInboxJob({root, episode}), /without a publish receipt/);
  } finally { removeTempDirSafe(root); }
}

await testShotBankFiltersOrdersAndCaps();
testP04ShotBankEdgesAreBeatScoped();
await testAuthoringOrchestration();
testAuthoringMapGovernance();
testInboxPublication();
console.log("test_w690l_authoring_front_end: PASS");
