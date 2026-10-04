import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";
import {runOwnedLibrary} from "../stages/S10/owned-library/library_stage.mjs";
import {runApplySelections} from "../stages/S16/apply-selections/apply_selections_stage.mjs";
import {FLOW_IDS, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "../../build/tools/lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LIBRARY_MODULE = path.join(ROOT, "build", "tools", "media_library.mjs");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hash = char => char.repeat(64);
const head = "a".repeat(40);
const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);

function legacyS10Input() {
  return {
    stageId: "S10", runIdentity: "fixture-run-S10", projectIdentity: "fixture-channel", episodeIdentity: fixtureEpisode,
    expectedHead: head, actualHead: head,
    plan: {stageId: "S09", status: "succeeded", planHash: hash("1")},
    library: [{candidateId: "fixture-candidate-a", sha256: hash("2"), mediaType: "video", durationMs: 2500,
      rights: {status: "active", receiptSha256: hash("3")}, provenance: {provider: "fixture", recordId: "asset-a"}}],
  };
}

function legacyS16Input() {
  return {
    stageId: "S16", runIdentity: "fixture-run-S16", projectIdentity: "fixture-channel", episodeIdentity: fixtureEpisode,
    expectedHead: head, actualHead: head,
    plan: {stageId: "S09", status: "succeeded", planHash: hash("4")},
    review: {stageId: "S15", status: "succeeded", selectionHash: hash("5"), selections: [{
      decision: "final", allocationId: "allocation-a", candidateId: "fixture-candidate-a", sha256: hash("6"),
      assignmentIdentity: "assign-a", rightsEvidence: {receiptSha256: hash("7")},
    }]},
  };
}

function setupRoot(root) {
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build", "config", "disk_budget.json"), path.join(root, "build", "config", "disk_budget.json"));
  fs.writeFileSync(path.join(root, "build", "config", "provider_registry.json"), JSON.stringify({providers: [
    {id: "fixture-provider", enabled: true, route: "fixture adapter"},
  ]}));
  fs.writeFileSync(path.join(root, "build", "config", "media_library_roots.json"), JSON.stringify({schemaVersion: 2, roots: []}));
}

function mediaFiles(root) {
  const found = [];
  const visit = directory => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else found.push(path.relative(root, file).replaceAll("\\", "/"));
    }
  };
  visit(path.join(root, "build", "media_library"));
  return found;
}

async function childRegistration(root, sourceFile, index) {
  const moduleUrl = pathToFileURL(LIBRARY_MODULE).href;
  const code = `import {registerEntry} from ${JSON.stringify(moduleUrl)}; registerEntry({sourceFile:${JSON.stringify(sourceFile)},provider:"fixture-provider",providerId:"asset-${index}",recordUrl:"https://fixture.invalid/assets/${index}",mediaType:"video",beatId:"test subject",addedFromEpisode:${JSON.stringify(fixtureEpisode)}});`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {cwd: root, stdio: ["ignore", "pipe", "pipe"]});
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const [codeValue] = await once(child, "close");
  assert.equal(codeValue, 0, `concurrent registration failed: ${stderr}`);
}

test("metadata-only media library, current rights, atomic pointer, and Video 1 identities", {timeout: 60_000}, async t => {
  // These hashes were captured from the unmodified S10/S16 stage adapters on this exact fixture.
  const s10Before = runOwnedLibrary(legacyS10Input());
  const s16Before = runApplySelections(legacyS16Input());
  assert.equal(s10Before.inventoryHash, "bcafe67a656ef6ff95c07f17b60016fb6e793dedbfa23b3f1fb97df558b1ab34");
  assert.equal(s10Before.outputHash, "5b4211e3109b0609f88d5c94879aa09d0aeb0db4df2b9ca88740468cef794088");
  assert.equal(s16Before.manifestHash, "af5af2b3465e9a4885c8e5a0cda82cd8e66b977fca2cf6f0dc960a6af9534b50");
  assert.equal(s16Before.outputHash, "fe6282fd84b00f3605e1b7c7df7d8f3e6bd59df261a3d9aebe8580bf041f4ce2");
  t.diagnostic(`S10_S16_IDENTITY_PROOF=${JSON.stringify({
    s10InventoryHash: s10Before.inventoryHash,
    s10OutputHash: s10Before.outputHash,
    s16ManifestHash: s16Before.manifestHash,
    s16OutputHash: s16Before.outputHash,
  })}`);
  assert.equal(resolveMediaFlow().flowId, FLOW_IDS.LEGACY);
  const poolSelection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (!poolSelection.ok) assert.equal(poolSelection.code, "POOL_FIRST_NOT_SELECTABLE");
  else assert.equal(poolSelection.flowId, FLOW_IDS.POOL_FIRST);

  const temp = makeTestTempDir("metadata-library-w103-");
  const oldCwd = process.cwd();
  const now = new Date();
  const candidateBytes = Buffer.from("episode candidate media fixture");
  try {
    setupRoot(temp);
    process.chdir(temp);
    const library = await import(`${new URL("../../build/tools/media_library.mjs", import.meta.url).href}?metadata-test=${crypto.randomUUID()}`);
    const source = path.join(temp, "candidate.mp4");
    fs.writeFileSync(source, candidateBytes);
    const entry = library.registerEntry({
      sourceFile: source, provider: "fixture-provider", providerId: "asset-main",
      recordUrl: "https://fixture.invalid/assets/main", sourceUrl: "https://cdn.invalid/video.mp4?sig=private",
      downloadLocation: "https://api.invalid/download?token=private", mediaType: "video", beatId: "history subject",
      addedFromProject: "fixture-channel", addedFromEpisode: fixtureEpisode, rightsStatus: "active",
      license: "reviewed", rightsEvidence: {basis: "fixture grant", sourceUrl: "https://rights.invalid/item?token=private", token: "private"},
    });
    assert.equal(entry.refetchRecipe.adapterId, "fixture-provider");
    assert.equal(entry.refetchRecipe.providerItemId, "asset-main");
    assert.equal(entry.refetchRecipe.recordUrl, "https://fixture.invalid/assets/main");
    assert.equal(Object.hasOwn(entry.refetchRecipe, "sourceUrl"), false);
    assert.equal(Object.hasOwn(entry, "downloadLocation"), false);
    assert.equal(library.metadataInventory(library.loadIndex(), {requireCurrentRights: true, now}).length, 0);

    const initialPointer = JSON.parse(fs.readFileSync(path.join(temp, "build/media_library/index.json"), "utf8"));
    assert.equal(initialPointer.schemaVersion, 3);
    assert.equal(initialPointer.revision, 1);
    assert.equal(initialPointer.records.length, 1);
    assert.deepEqual(mediaFiles(temp).sort(), [
      "build/media_library/index.json",
      `build/media_library/records/${initialPointer.records[0].recordSha256}.json`,
    ].sort());
    const allPersistentMetadata = mediaFiles(temp).map(file => fs.readFileSync(path.join(temp, file), "utf8")).join("\n");
    assert.equal(allPersistentMetadata.includes("private"), false, "direct and rights evidence secrets are not persisted");
    assert.equal(allPersistentMetadata.includes("candidate media fixture"), false, "candidate bytes never enter the persistent library");
    assert.throws(() => library.registerEntry({
      sourceFile: source, provider: "fixture-provider", providerId: "episode-small-asset", recordUrl: "https://fixture.invalid/assets/small",
      mediaType: "video", assetClass: "small-asset", addedFromEpisode: fixtureEpisode,
    }), /episode candidate bytes cannot use persistent small-asset storage/);

    const immutableFile = path.join(temp, "build/media_library/records", `${initialPointer.records[0].recordSha256}.json`);
    const immutableBytes = fs.readFileSync(immutableFile);
    library.recordReuse(entry.id);
    assert.deepEqual(fs.readFileSync(immutableFile), immutableBytes, "updates append immutable records rather than mutating a prior record");
    assert.equal(library.loadIndex().revision, 2);
    fs.rmSync(path.join(temp, "build/media_library/index.json"));
    const rebuilt = library.rebuildMetadataIndex();
    assert.equal(rebuilt.entries.length, 1, "S10 rebuild recovers the entry from immutable records");
    assert.equal(library.loadIndex().revision, 1, "a rebuilt pointer is a new atomic revision");

    const unreachable = {
      schemaVersion: 1, channelId: rebuilt.channelId, sourceIndexSha256: rebuilt.indexSha256,
      entries: [{id: entry.id, sourceReachable: false, status: "active", checkedAt: now.toISOString(),
        rightsRecordUrl: "https://rights.fixture.invalid/item", recheckAt: new Date(now.getTime() + 3600000).toISOString(), sourceContentSha256: entry.sourceSha256, evidenceSha256: hash("8")}],
    };
    library.applyRightsSnapshot(unreachable, {now});
    assert.equal(library.loadIndex().entries[0].rightsValidation.reason, "rights-source-unreachable");
    assert.equal(library.metadataInventory(library.loadIndex(), {requireCurrentRights: true, now}).length, 0);

    let current = library.loadIndex();
    library.applyRightsSnapshot({schemaVersion: 1, channelId: current.channelId, sourceIndexSha256: current.indexSha256,
      entries: [{id: entry.id, sourceReachable: true, status: "active", checkedAt: now.toISOString(),
        recheckAt: new Date(now.getTime() + 3600000).toISOString(), expiresAt: new Date(now.getTime() - 1000).toISOString(),
        rightsRecordUrl: "https://rights.fixture.invalid/item", sourceContentSha256: entry.sourceSha256, evidenceSha256: hash("9")}],
    }, {now});
    assert.equal(library.loadIndex().entries[0].rightsValidation.status, "expired");
    assert.equal(library.metadataInventory(library.loadIndex(), {requireCurrentRights: true, now}).length, 0);

    current = library.loadIndex();
    const validRights = {schemaVersion: 1, channelId: current.channelId, sourceIndexSha256: current.indexSha256,
      entries: [{id: entry.id, sourceReachable: true, status: "active", checkedAt: now.toISOString(),
        recheckAt: new Date(now.getTime() + 3600000).toISOString(), expiresAt: null,
        rightsRecordUrl: "https://rights.fixture.invalid/item", sourceContentSha256: entry.sourceSha256, evidenceSha256: hash("a")}],
    };
    library.applyRightsSnapshot(validRights, {now});
    const currentRightsIndex = library.loadIndex();
    const generatedRightsSnapshot = library.createRightsSnapshotFromIndex(currentRightsIndex);
    assert.equal(generatedRightsSnapshot.channelId, currentRightsIndex.channelId);
    assert.equal(generatedRightsSnapshot.sourceIndexSha256, currentRightsIndex.indexSha256);
    assert.equal(generatedRightsSnapshot.entries[0].id, entry.id);
    assert.equal(generatedRightsSnapshot.entries[0].checkedAt, currentRightsIndex.entries[0].rightsValidation.checkedAt);
    library.applyRightsSnapshot(generatedRightsSnapshot, {now});
    const currentInventory = library.metadataInventory(library.loadIndex(), {requireCurrentRights: true, now});
    assert.equal(currentInventory.length, 1);
    assert.equal(currentInventory[0].rightsValidation.status, "active");
    assert.match(currentInventory[0].rightsSnapshotSha256, /^[a-f0-9]{64}$/);
    assert.match(currentInventory[0].recordSha256, /^[a-f0-9]{64}$/);
    await assert.rejects(library.refetchLibraryEntry(currentInventory[0], {
      root: temp, destination: "build/runtime/refetch/drift.mp4", requireCurrentRights: true,
      rightsVerifier: async () => ({sourceReachable: true, status: "active", checkedAt: now.toISOString(),
        rightsRecordUrl: "https://rights.fixture.invalid/item", recheckAt: new Date(now.getTime() + 3600000).toISOString(), sourceContentSha256: entry.sourceSha256, evidenceSha256: hash("b")}),
      fetcher: async (_recipe, destination) => fs.writeFileSync(destination, Buffer.from("changed upstream media")),
    }), /hash mismatch/);
    assert.equal(library.loadIndex().entries[0].rightsValidation.reason, "source-hash-drift");
    assert.equal(library.metadataInventory(library.loadIndex(), {requireCurrentRights: true, now}).length, 0);
    assert.equal(fs.existsSync(path.join(temp, "build/runtime/refetch/drift.mp4")), false);

    const isolated = makeTestTempDir("metadata-library-isolated-");
    setupRoot(isolated);
    fs.cpSync(path.join(temp, "build/media_library"), path.join(isolated, "build/media_library"), {recursive: true});
    process.chdir(isolated);
    const isolatedLibrary = await import(`${new URL("../../build/tools/media_library.mjs", import.meta.url).href}?isolated-test=${crypto.randomUUID()}`);
    assert.throws(() => isolatedLibrary.loadIndex(), /belongs to another channel/);
    process.chdir(temp);
    removeTempDirSafe(isolated);

    // This intentionally amplifies the former Windows delete-pending lock race: more writers
    // contend on each fresh index, across enough independent indexes to catch intermittent loss.
    const workers = 12;
    const rounds = 8;
    for (let round = 0; round < rounds; round += 1) {
      const concurrent = makeTestTempDir("metadata-library-cas-");
      setupRoot(concurrent);
      const sources = [];
      for (let index = 0; index < workers; index += 1) {
        const file = path.join(concurrent, `candidate-${index}.mp4`);
        fs.writeFileSync(file, Buffer.from(`candidate-${index}`));
        sources.push(file);
      }
      try {
        await Promise.all(sources.map((file, index) => childRegistration(concurrent, file, index)));
        process.chdir(concurrent);
        const concurrentLibrary = await import(`${new URL("../../build/tools/media_library.mjs", import.meta.url).href}?concurrent-test=${crypto.randomUUID()}`);
        const concurrentIndex = concurrentLibrary.loadIndex();
        assert.equal(concurrentIndex.revision, workers, `round ${round + 1}: one revision per writer`);
        assert.equal(concurrentIndex.entries.length, workers, `round ${round + 1}: concurrent updates lose no entry`);
        assert.equal(concurrentIndex.records.length, workers);
        assert.deepEqual(concurrentIndex.entries.map(entry => entry.providerId).sort(), Array.from({length: workers}, (_, index) => `asset-${index}`));
        assert.equal(mediaFiles(concurrent).filter(file => !file.endsWith(".json")).length, 0);
      } finally {
        process.chdir(temp);
        removeTempDirSafe(concurrent);
      }
    }

    const s10After = runOwnedLibrary(legacyS10Input());
    const s16After = runApplySelections(legacyS16Input());
    assert.equal(s10After.inventoryHash, s10Before.inventoryHash, "legacy S10 identity is byte-stable");
    assert.equal(s10After.outputHash, s10Before.outputHash, "legacy S10 journal/output binding is byte-stable");
    assert.equal(s16After.manifestHash, s16Before.manifestHash, "legacy S16 downstream manifest identity is byte-stable");
    assert.equal(s16After.outputHash, s16Before.outputHash, "legacy S16 journal/output binding is byte-stable");
  } finally {
    process.chdir(oldCwd);
    removeTempDirSafe(temp);
  }
});

test("an empty schema-1 media library index from a pre-W103 channel reads as an empty library", async () => {
  const temp = makeTestTempDir("metadata-library-v1-");
  const oldCwd = process.cwd();
  try {
    setupRoot(temp);
    fs.mkdirSync(path.join(temp, "build", "media_library"), {recursive: true});
    fs.writeFileSync(path.join(temp, "build", "media_library", "index.json"), JSON.stringify({schemaVersion: 1, entries: []}, null, 2));
    process.chdir(temp);
    const library = await import(`${new URL("../../build/tools/media_library.mjs", import.meta.url).href}?v1-test=${crypto.randomUUID()}`);
    assert.deepEqual(library.findMatches({tags: ["hoover dam"], mediaType: "video"}), []);
    const emptyIndex = library.loadIndex({rebuild: true});
    const emptyRightsSnapshot = library.createRightsSnapshotFromIndex(emptyIndex);
    assert.equal(emptyRightsSnapshot.sourceIndexSha256, emptyIndex.indexSha256);
    assert.deepEqual(emptyRightsSnapshot.entries, [], "an absent or empty library produces a valid bound empty snapshot");
    assert.deepEqual(library.applyRightsSnapshot(emptyRightsSnapshot), {
      channelId: emptyIndex.channelId,
      indexSha256: library.loadIndex().indexSha256,
      rightsSnapshotSha256: library.loadIndex().rightsSnapshotSha256,
      count: 0,
    });
    fs.writeFileSync(path.join(temp, "build", "media_library", "index.json"), JSON.stringify({schemaVersion: 1, entries: [{id: "x"}]}));
    assert.throws(() => library.findMatches({tags: ["hoover dam"], mediaType: "video"}), /schema is unsupported/);
  } finally {
    process.chdir(oldCwd);
    removeTempDirSafe(temp);
  }
});

export const assertMetadataLibraryRightsContract = true;
