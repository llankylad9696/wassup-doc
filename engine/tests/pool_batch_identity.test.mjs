import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {candidateBatchPoolBinding,candidateBatchSemanticBinding,computeBatchHash,computeItemHash} from "../../build/tools/lib/batch_hash.mjs";
import {beginStage,readStageJournal} from "../../build/tools/lib/stage_journal.mjs";
import {qualityGapRecoveryEligibility} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {FLOW_IDS,MEDIA_FLOW_CONFIG} from "../../build/tools/lib/media_flow_identity.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");

function legacyFixture() {
  return {
    schemaVersion: 2,
    episode: "fixture-pool-identity",
    producerAgent: "fixture",
    producerRunId: "fixture-run",
    plan: "build/media_plan.json",
    planSha256: "a".repeat(64),
    items: {
      beat_alpha: {
        beatId: "beat-alpha", allocationId: "allocation-alpha", rung: "primary", tier: "api", lane: "fixture",
        productionClass: "documentary", sourcingProfile: "historical", evidenceIntent: "none", timelineStartSec: 0,
        timelineEndSec: 4, fallbackLadder: [], excludedTierRationales: [], outcome: "selected", fallbackTerminal: null,
        intendedUse: "context", narrativeContext: "fixture context", visualIntent: "establish place", mustShow: [],
        mustAvoid: [], mediaType: "image", searchPasses: ["primary"], queries: ["fixture query"],
        expectedProviders: ["provider-a"], providersAttempted: ["provider-a"], unavailableProviders: [],
        candidates: [{
          id: "provider-a:item-1", provider: "provider-a", providerId: "item-1", query: "fixture query",
          queryPass: "primary", queryRole: "subject", title: "Fixture source", mediaType: "image",
          previewUrl: "https://example.test/preview.jpg", downloadUrl: "https://example.test/file.jpg",
          recordUrl: "https://example.test/item/1", creator: "Fixture creator", date: "2020-01-01",
          width: 1920, height: 1080, duration: null, rawRights: "CC BY", license: "cc-by",
          rightsStatus: "usable", downloadLocation: null,
        }],
      },
    },
  };
}

function poolFixture() {
  const sheet = legacyFixture();
  const alpha = sheet.items.beat_alpha;
  sheet.items.beat_beta = {
    ...structuredClone(alpha),
    beatId: "beat-beta",
    allocationId: "allocation-beta",
    candidates: [{...structuredClone(alpha.candidates[0]), id: "provider-a:item-2", providerId: "item-2"}],
  };
  sheet.flowId = FLOW_IDS.POOL_FIRST;
  sheet.flowIdentitySha256 = "1".repeat(64);
  sheet.sourcePlanSha256 = sheet.planSha256;
  sheet.coverageEntitiesSha256 = "2".repeat(64);
  sheet.poolHash = "3".repeat(64);
  sheet.rightsSnapshotSha256 = "4".repeat(64);
  sheet.placementHash = "5".repeat(64);
  sheet.providerPassMatrix = [
    {providerId: "provider-b", passId: "secondary", status: "complete", returnedCount: 1},
    {providerId: "provider-a", passId: "primary", status: "complete", returnedCount: 2},
  ];
  for (const [name, record] of Object.entries(sheet.items)) {
    const candidate = record.candidates[0];
    candidate.contentSha256 = name === "beat_alpha" ? "6".repeat(64) : "7".repeat(64);
    candidate.allocationAliases = [{
      allocationId: record.allocationId,
      coverageEntityId: `entity-${name}`,
      queryHash: sha(`query:${name}`),
    }];
  }
  return sheet;
}

function bindEpisode(root, episode) {
  const jobs = path.join(root, "production", "jobs", "identity-fixture-job");
  fs.mkdirSync(jobs, {recursive: true});
  fs.writeFileSync(path.join(jobs, "job.json"), JSON.stringify({jobId: "identity-fixture-job", episode, state: {status: "running"}}));
}

test("legacy-and-pool-identity preserves the pre-W104A default identities", () => {
  const sheet = legacyFixture();
  // Captured from the legacy implementation before W104-A changed batch_hash.mjs.
  assert.equal(computeBatchHash(sheet), "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e");
  assert.equal(computeItemHash("beat_alpha", sheet), "ea7bba239c66788e7a8afc35bcf9a2dd59179c7278f2ca4cb559d5a4818a848f");
  sheet.batchHash = "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e";
  assert.deepEqual(candidateBatchSemanticBinding(sheet), {
    schemaVersion: 1,
    kind: "candidate-batch-semantic-v1",
    episode: "fixture-pool-identity",
    batchHash: "d6b794611459bba30d5bba57d4dc0241f929e3f5c80a053c9883a37cca3ba29e",
    candidateIdentitySha256: "1c6c10614789050e205972feba16ac47cae5dc0fc32f2a85682fe912c4671de2",
    sourceRightsSha256: "221ab5e4c8b260c188ea401b5c630fbfcf89a0b9a0ddf720c998d2d562fed603",
    itemCount: 1,
    candidateCount: 1,
  });
  assert.equal(candidateBatchPoolBinding(sheet), null, "the absent flow selector remains the legacy no-op path");

  const explicitlyLegacy = structuredClone(sheet);
  explicitlyLegacy.flowId = FLOW_IDS.LEGACY;
  explicitlyLegacy.flowIdentitySha256 = "8".repeat(64);
  explicitlyLegacy.poolHash = "9".repeat(64);
  explicitlyLegacy.items.beat_alpha.candidates[0].contentSha256 = "a".repeat(64);
  explicitlyLegacy.items.beat_alpha.candidates[0].allocationAliases = [{allocationId: "ignored-legacy-hint"}];
  explicitlyLegacy.providerPassMatrix = [{providerId: "ignored", passId: "ignored", status: "complete"}];
  assert.equal(computeBatchHash(explicitlyLegacy), sheet.batchHash, "legacy ignores pool-only metadata exactly as before");
  assert.equal(computeItemHash("beat_alpha", explicitlyLegacy), computeItemHash("beat_alpha", sheet));
  assert.deepEqual(candidateBatchSemanticBinding(explicitlyLegacy), candidateBatchSemanticBinding(sheet));
});

test("pool-first batch identity binds common hashes, content, aliases, and completed provider passes", () => {
  const sheet = poolFixture();
  const batchHash = computeBatchHash(sheet);
  const alphaHash = computeItemHash("beat_alpha", sheet);
  const betaHash = computeItemHash("beat_beta", sheet);
  sheet.batchHash = batchHash;
  const semantic = candidateBatchSemanticBinding(sheet);
  const binding = candidateBatchPoolBinding(sheet);
  assert.equal(semantic.candidateIdentitySha256, "07288c5977c1412c9d7ab3930735059086e7154378fda211c8e822663291075a");
  assert.deepEqual(semantic.poolFlowIdentity, binding, "W139 semantic identity remains intact and composes with the pool binding");
  assert.equal(binding.flowId, FLOW_IDS.POOL_FIRST);
  assert.equal(binding.flowIdentitySha256, sheet.flowIdentitySha256);
  assert.equal(binding.coverageEntitiesSha256, sheet.coverageEntitiesSha256);
  assert.equal(binding.poolHash, sheet.poolHash);
  assert.equal(binding.rightsSnapshotSha256, sheet.rightsSnapshotSha256);
  assert.equal(binding.placementHash, sheet.placementHash);

  const compact = structuredClone(sheet);
  for (const record of Object.values(compact.items)) {
    const aliases = new Map();
    for (const candidate of record.candidates) for (const alias of candidate.allocationAliases) aliases.set(JSON.stringify(alias), alias);
    record.allocationAliases = [...aliases.values()];
    const indexes = new Map(record.allocationAliases.map((alias, index) => [JSON.stringify(alias), index]));
    for (const candidate of record.candidates) {
      candidate.allocationAliasRefs = candidate.allocationAliases.map(alias => indexes.get(JSON.stringify(alias)));
      delete candidate.allocationAliases;
    }
  }
  assert.equal(computeBatchHash(compact), batchHash, "slot-level alias tables preserve the expanded allocation alias identity");
  const badAliasReference = structuredClone(compact);
  badAliasReference.items.beat_alpha.candidates[0].allocationAliasRefs = [999];
  assert.throws(() => computeBatchHash(badAliasReference), /allocationAliasRefs/);

  const commonFields = ["flowIdentitySha256", "sourcePlanSha256", "coverageEntitiesSha256", "poolHash", "rightsSnapshotSha256", "placementHash"];
  for (const [index, field] of commonFields.entries()) {
    const changed = structuredClone(sheet);
    changed[field] = String((index + 8) % 10).repeat(64);
    if (field === "sourcePlanSha256") changed.planSha256 = changed.sourcePlanSha256;
    assert.notEqual(computeBatchHash(changed), batchHash, `${field} invalidates the batch identity`);
    if (["flowIdentitySha256", "sourcePlanSha256", "coverageEntitiesSha256"].includes(field))
      assert.notEqual(computeItemHash("beat_alpha", changed), alphaHash, `${field} invalidates its sourcing item identity`);
    else
      assert.equal(computeItemHash("beat_beta", changed), betaHash, `${field} does not widen S12 item reuse`);
  }

  const aliasChange = structuredClone(sheet);
  aliasChange.items.beat_alpha.candidates[0].allocationAliases[0].queryHash = sha("different-query");
  assert.notEqual(computeBatchHash(aliasChange), batchHash, "allocation/query lineage is batch-bound");
  assert.notEqual(computeItemHash("beat_alpha", aliasChange), alphaHash, "changed alias invalidates its allocation item");
  assert.equal(computeItemHash("beat_beta", aliasChange), betaHash, "a changed alias leaves unrelated allocation identity reusable");

  const byteChange = structuredClone(sheet);
  byteChange.items.beat_alpha.candidates[0].contentSha256 = "b".repeat(64);
  byteChange.poolHash = "c".repeat(64);
  assert.notEqual(computeBatchHash(byteChange), batchHash, "changed candidate bytes and pool hash invalidate the batch");
  assert.notEqual(computeItemHash("beat_alpha", byteChange), alphaHash, "changed candidate bytes invalidate that allocation item");
  assert.equal(computeItemHash("beat_beta", byteChange), betaHash, "changed candidate bytes leave unrelated allocation item identity reusable");

  const reversedMatrix = structuredClone(sheet);
  reversedMatrix.providerPassMatrix.reverse();
  assert.equal(computeBatchHash(reversedMatrix), batchHash, "provider result order does not change the normalized pass identity");
  const alternateKeyMatrix = structuredClone(sheet);
  alternateKeyMatrix.providerPassMatrix = sheet.providerPassMatrix.map(({providerId, passId, ...row}) => ({...row, provider: providerId, pass: passId}));
  const reverseAlternateKeyMatrix = structuredClone(alternateKeyMatrix);
  reverseAlternateKeyMatrix.providerPassMatrix.reverse();
  assert.equal(computeBatchHash(alternateKeyMatrix), computeBatchHash(reverseAlternateKeyMatrix), "provider/pass aliases sort by normalized matrix keys");
  const incomplete = structuredClone(sheet);
  incomplete.providerPassMatrix[0].status = "deferred";
  assert.throws(() => computeBatchHash(incomplete), /providerPassMatrix.*incomplete/);
  assert.throws(() => computeBatchHash({...sheet, status: "interrupted-not-usable"}), /partial pool-first/);
  assert.throws(() => computeBatchHash({...sheet, poolBatchComplete: false}), /partial pool-first/);
  assert.throws(() => computeBatchHash({...sheet, flowId: null}), /unsupported flowId/);
  assert.throws(() => computeBatchHash({...sheet, flowIdentity: {flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256: "d".repeat(64)}}), /frozen identity hash/);
  const missingAlias = structuredClone(sheet);
  delete missingAlias.items.beat_alpha.candidates[0].allocationAliases;
  delete missingAlias.items.beat_alpha.allocationAliases;
  assert.throws(() => computeBatchHash(missingAlias), /requires allocationAliases/);
  const missingContent = structuredClone(sheet);
  delete missingContent.items.beat_alpha.candidates[0].contentSha256;
  assert.throws(() => computeBatchHash(missingContent), /requires contentSha256/);
  assert.equal(MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.id, "W103", "W104-A does not own the W103 gate state");
});

test("S12 journal and supervisor recovery carry pool identities only for pool-first", () => {
  const episode = `EP${String((process.pid % 800) + 100).padStart(3, "0")}`;
  const scratchParent = path.join(process.cwd(), "engine", "tests", ".tmp");
  fs.mkdirSync(scratchParent, {recursive: true});
  const fixtureRoot = fs.mkdtempSync(path.join(scratchParent, "pool-batch-identity-"));
  try {
    bindEpisode(fixtureRoot, episode);
    const review = path.join(fixtureRoot, "assets", "history", "_review");
    fs.mkdirSync(review, {recursive: true});
    const legacy = {...legacyFixture(), episode};
    legacy.batchHash = computeBatchHash(legacy);
    fs.writeFileSync(path.join(review, "candidates.json"), JSON.stringify(legacy));
    const legacyTracker = beginStage("history-candidates", {root: fixtureRoot, episode, command: [], details: {fixture: "legacy"}});
    legacyTracker.complete({details: {fixture: "legacy-complete"}});
    let event = readStageJournal(fixtureRoot).history.findLast(row => row.runId === legacyTracker.runId && row.event === "completed");
    assert.deepEqual(event.details, {fixture: "legacy-complete"}, "legacy stage journal detail bytes receive no pool fields");

    const pooled = {...poolFixture(), episode};
    pooled.batchHash = computeBatchHash(pooled);
    fs.writeFileSync(path.join(review, "candidates.json"), JSON.stringify(pooled));
    fs.writeFileSync(path.join(review, "candidate_identity.json"), JSON.stringify(candidateBatchSemanticBinding(pooled)));
    const poolTracker = beginStage("history-candidates", {root: fixtureRoot, episode, command: [], details: {fixture: "pool"}});
    poolTracker.complete({details: {fixture: "pool-complete"}});
    event = readStageJournal(fixtureRoot).history.findLast(row => row.runId === poolTracker.runId && row.event === "completed");
    assert.deepEqual(event.details.poolFlowIdentity, candidateBatchPoolBinding(pooled), "the S12 completion journal binds the current pool identity");

    const gapRoot = path.join(fixtureRoot, "recovery");
    const gapReview = path.join(gapRoot, "assets", "history", "_review");
    fs.mkdirSync(gapReview, {recursive: true});
    const gaps = [{name: "beat_alpha", source: "review-quality", reason: "provider coverage", classification: "provider-coverage-incomplete"}];
    const stage = {persistentSupervisor: {qualityGapRecovery: {
      stageIds: ["S12", "S13", "S14"], gapFile: "assets/history/_review/shortlist_gaps.json",
      maxIncompleteCoverageRecoveryCycles: 0, maxEpisodeWideningCycles: 3,
    }}};
    const recoveryFor = sheet => {
      sheet.batchHash = computeBatchHash(sheet);
      fs.writeFileSync(path.join(gapReview, "candidates.json"), JSON.stringify(sheet));
      fs.writeFileSync(path.join(gapReview, "shortlist_gaps.json"), JSON.stringify({episode, batchHash: sheet.batchHash, gaps}));
      return qualityGapRecoveryEligibility({root: gapRoot, episode, stage});
    };
    const legacyRecovery = recoveryFor({...legacyFixture(), episode});
    const expectedLegacyFingerprint = crypto.createHash("sha256").update(JSON.stringify({episode, batchHash: legacyRecovery.batchHash, gaps: legacyRecovery.gaps})).digest("hex");
    assert.equal(legacyRecovery.fingerprint, expectedLegacyFingerprint, "legacy recovery fingerprint keeps its original payload");
    assert.equal(Object.hasOwn(legacyRecovery, "poolFlowIdentity"), false, "legacy recovery state has no pool identity fields");

    const poolRecovery = recoveryFor({...poolFixture(), episode});
    assert.deepEqual(poolRecovery.poolFlowIdentity, candidateBatchPoolBinding({...poolFixture(), episode}), "pool recovery checkpoint stores its full identity binding");
    assert.notEqual(poolRecovery.fingerprint, legacyRecovery.fingerprint, "recovery fingerprint follows the pool-bound batch identity");
  } finally {
    fs.rmSync(fixtureRoot, {recursive: true, force: true});
    if (!fs.readdirSync(scratchParent).length) fs.rmdirSync(scratchParent);
  }
});
