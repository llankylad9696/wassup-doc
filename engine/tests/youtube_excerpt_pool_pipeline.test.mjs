import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import test from "node:test";

import {makeRegisteredYoutubeExcerpt} from "../../build/tools/lib/registered_youtube_excerpt.mjs";
import {candidateBatchPoolBinding, computeBatchHash} from "../../build/tools/lib/batch_hash.mjs";
import {buildPoolIndex, buildPoolReviewArtifactPlan, buildPoolShortlist, computePoolShortlistSha256} from "../../build/tools/lib/pool_index.mjs";
import {EMPTY_PLACEMENT_HASH, FLOW_IDS, computePoolHash, computeSliceSha256, hashCanonical} from "../../build/tools/lib/media_flow_identity.mjs";
import {runReviewArtifacts} from "../stages/S14/review-artifacts/index.mjs";
import {runMediaReview} from "../stages/S15/media-review/index.mjs";
import {runApplySelections} from "../stages/S16/apply-selections/index.mjs";
import {runMediaCensus} from "../stages/S18/media-census/index.mjs";
import {computeCurrentEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {loadSourcingMixBands} from "../../build/tools/lib/visual_fill_priority.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "../../build/tools/lib/fixture_episode.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const H = char => char.repeat(64);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootRequire = createRequire(path.join(ROOT, "package.json"));
const episode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const head = "a".repeat(40);
const base = {expectedHead: head, actualHead: head, runIdentity: "youtube-pool-run", projectIdentity: "fixture-channel", episodeIdentity: episode};

function copySourceTree(source, destination) {
  const excluded = new Set([".git", "node_modules", ".tmp"]);
  for (const relative of ["build/tools", "build/config", "build/contracts", "build/schemas", "engine"]) {
    const from = path.join(source, relative), to = path.join(destination, relative);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.cpSync(from, to, {recursive: true, filter: item => !item.split(path.sep).some(part => excluded.has(part))});
  }
}

function copyRuntimePackageClosure(packageJsonPath, destinationRoot, visited = new Set()) {
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  if (visited.has(packageJson.name)) return;
  visited.add(packageJson.name);
  const sourceRoot = path.dirname(packageJsonPath);
  const destination = path.join(destinationRoot, ...packageJson.name.split("/"));
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.cpSync(sourceRoot, destination, {recursive: true});
  const packageRequire = createRequire(packageJsonPath);
  for (const dependencyName of Object.keys(packageJson.dependencies || {})) {
    const entry = packageRequire.resolve(dependencyName);
    let directory = path.dirname(entry), dependencyPackageJson;
    while (directory !== path.dirname(directory)) {
      const candidate = path.join(directory, "package.json");
      if (fs.existsSync(candidate)) {
        const value = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (value.name === dependencyName) { dependencyPackageJson = candidate; break; }
      }
      directory = path.dirname(directory);
    }
    assert(dependencyPackageJson, `cannot locate runtime dependency package.json for ${dependencyName} resolved from ${packageJson.name}`);
    copyRuntimePackageClosure(dependencyPackageJson, destinationRoot, visited);
  }
}

function youtubeFixture() {
  const flowIdentitySha256 = H("1"), sourceLedgerSha256 = H("2");
  const plan = {
    schemaVersion: 3, episode, flowId: FLOW_IDS.POOL_FIRST, channelId: "fixture-channel", strategyId: "documentary", domainStrategy: "documentary",
    flowIdentitySha256, sourceLedgerSha256,
    coverageEntities: [{entityId: "entity-a", allocationIds: ["allocation-a"]}], coverageProjectionVersion: 1,
    items: [{name: "beat-a-video", allocationId: "allocation-a", scriptBeatId: "beat-a", mediaType: "video", tier: "youtube-transformative", lane: "visual-primary",
      timelineStartSec: 0, timelineEndSec: 5, visualIntent: "Titanic lifeboat launch in archival news footage", intendedUse: "Show the documented lifeboat launch.",
      narrativeContext: "The lifeboat launch shows the evacuation underway.", mustShow: ["lifeboat launch"], mustAvoid: ["modern reenactment"], searchPasses: ["1"]}],
    durationSec: 5,
  };
  plan.coverageEntitiesSha256 = hashCanonical(plan.coverageEntities);
  const sourcePlan = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[field];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);

  const candidateId = "youtube:lifeboat-launch-clip";
  const contentSha256 = sha("synthetic-trimmed-youtube-bytes");
  const sourceVideoId = "abCDef12345";
  const evidence = makeRegisteredYoutubeExcerpt({
    candidateId, sourceVideoId, sourceUrl: `https://www.youtube.com/watch?v=${sourceVideoId}`,
    ytDlpMetadata: {id: sourceVideoId, title: "Titanic lifeboat launch", channel: "Historical News Archive", uploadDate: "19120415", durationSec: 120},
    trimmedSegment: {startSec: 23, endSec: 28, durationSec: 5, method: "yt-dlp --download-sections", mediaSha256: contentSha256},
    faceCheck: {thumbnail: {status: "checked", checked: 1, maxFaceAreaFraction: 0, threshold: 0.16, presenterRejected: false}, clipWindow: {status: "passed", checked: 3, maxFaceAreaFraction: 0, threshold: 0.16}},
    credit: {text: "CREDIT: Historical News Archive", position: "bottom-left", opacity: 0.63}, mutedAudio: true, sourceAudioRetained: false,
  });
  const rightsEvidenceSha256 = hashCanonical({candidateId, providerId: "youtube", rightsStatus: "review-required", rights: {basis: "fair-use-review-required"}});
  const candidate = {
    id: candidateId, provider: "youtube", providerId: sourceVideoId, mediaType: "video", contentSha256,
    youtubeExcerptEvidence: evidence, rightsEvidenceSha256, rightsStatus: "review-required", rawRights: "No reuse licence asserted; clip-specific review required.", license: "unknown",
    rights: {useScope: "review-required", territory: "world", basis: "fair-use-review-required"}, attribution: "Historical News Archive",
    recordUrl: "https://www.youtube.com/@HistoricalNewsArchive/videos", sourceUrl: evidence.sourceUrl, title: evidence.ytDlpMetadata.title, creator: evidence.ytDlpMetadata.channel, duration: 120,
    allocationAliases: [{allocationId: "allocation-a", coverageEntityId: "entity-a", beatId: "beat-a", queryLineage: [{providerId: "youtube", queryHash: H("3"), queryPass: 1, queryRole: "literal-subject", sourceAllocationIds: ["allocation-a"]}]}],
    coverageEntityIds: ["entity-a"],
  };
  const rightsSnapshotSha256 = hashCanonical({flowIdentitySha256, rows: [{candidateId, rightsStatus: candidate.rightsStatus, rightsEvidenceSha256}]});
  const ref = {poolItemId: hashCanonical({entityId: "entity-a", mediaType: "video", candidateId, contentSha256}), candidateId, contentSha256,
    youtubeExcerptEvidenceSha256: evidence.evidenceSha256, rightsStatus: candidate.rightsStatus, rightsEvidenceSha256, rightsSnapshotSha256};
  const slice = {entityId: "entity-a", sliceId: "video-0001", ordering: "poolItemId-asc-v1", items: [ref], itemCount: 1, sliceSha256: computeSliceSha256([ref])};
  const overflowGaps = [];
  const poolHash = computePoolHash({slices: [slice], overflowGaps});
  const batch = {
    schemaVersion: 2, episode, producerAgent: "offline-producer", producerRunId: "youtube-pool-fixture", plan: "build/media_plan.json", planSha256: plan.sourcePlanSha256,
    flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256, sourcePlanSha256: plan.sourcePlanSha256, sourceLedgerSha256, coverageEntitiesSha256: plan.coverageEntitiesSha256,
    poolHash, rightsSnapshotSha256, placementHash: EMPTY_PLACEMENT_HASH, providerPassMatrix: [{providerId: "youtube", passId: "1", status: "complete"}],
    poolBatchComplete: true, poolSlices: [slice], overflowGaps, generatedAt: "2026-09-28T08:00:00.000Z",
    items: {"beat-a-video": {beatId: "beat-a", allocationId: "allocation-a", rung: 1, tier: "youtube-transformative", lane: "visual-primary", productionClass: "documentary",
      sourcingProfile: "historical", evidenceIntent: "subject-literal footage", timelineStartSec: 0, timelineEndSec: 5, fallbackLadder: [], excludedTierRationales: {}, outcome: "selected", fallbackTerminal: null,
      intendedUse: "Show the documented lifeboat launch.", narrativeContext: "The lifeboat launch shows the evacuation underway.", visualIntent: "Titanic lifeboat launch in archival news footage", mustShow: ["lifeboat launch"], mustAvoid: ["modern reenactment"], mediaType: "video",
      searchPasses: ["1"], queries: ["Titanic lifeboat launch"], expectedProviders: ["youtube"], providersAttempted: [{provider: "youtube", status: "ok", returnedCount: 1}], unavailableProviders: [],
      candidates: [candidate]}},
  };
  batch.batchHash = computeBatchHash(batch);
  return {plan, batch, candidate, evidence};
}

function runPipelineProof() {
  const {plan: planBody, batch, candidate, evidence} = youtubeFixture();
  assert.equal(candidateBatchPoolBinding(batch).flowId, FLOW_IDS.POOL_FIRST);
  const invalidBatch = structuredClone(batch);
  invalidBatch.items["beat-a-video"].candidates[0].youtubeExcerptEvidence.trimmedSegment.endSec += 1;
  assert.throws(() => computeBatchHash(invalidBatch), /W186|excerpt|hash/);

  const built = buildPoolIndex({batch, plan: planBody, libraryIndexSha256: H("4"), providerRegistry: [{id: "youtube"}], createdAt: "2026-09-28T08:00:00.000Z"});
  const poolShortlist = buildPoolShortlist({index: built.index, plan: planBody, maxPerSlot: 3});
  const pooledRow = poolShortlist.items["allocation-a"][0];
  assert.equal(pooledRow.youtubeExcerptEvidence.evidenceSha256, evidence.evidenceSha256);
  assert.equal(pooledRow.youtubeExcerptEvidenceSha256, evidence.evidenceSha256);

  const identity = hashCanonical({flowIdentitySha256: built.index.flowIdentitySha256, allocationId: "allocation-a", candidateId: candidate.id, sha256: candidate.contentSha256});
  const indexed = built.index.slices.flatMap(row => row.items).find(row => row.candidateId === candidate.id);
  const clipUseDecision = {
    schemaVersion: 1, id: "clip-lifeboat-launch", mediaType: "video", source: {provider: "youtube", title: evidence.ytDlpMetadata.title, owner: evidence.ytDlpMetadata.channel, url: evidence.sourceUrl, startSec: 23, endSec: 28, lengthSec: 120},
    used: {startSec: 0, endSec: 5, durationSec: 5}, rightsBasis: "fair-use-assessed", rightsEvidence: "Fixture-only S15 fair-use assessment.", decision: "use", reasons: ["human-authored-four-factor-assessment-recorded"],
    fourFactors: {purpose: "commentary and reporting", nature: "factual historical source", amount: "five seconds of a source lasting two minutes", marketEffect: "not a substitute for the source"}, narrationQuote: "The lifeboat launch shows the evacuation underway.",
    credit: {text: evidence.credit.text, position: "bottom-left", attributionIsPermission: false}, sourceAudioRetained: false,
  };
  const assignment = {...pooledRow, allocationId: "allocation-a", sha256: candidate.contentSha256, outcome: "selected", actualMedia: {kind: "video"}, tier: "youtube-transformative", sourceProvider: "youtube",
    sourceRecordIdentity: indexed.sourceRecordIdentity, sourceTitle: evidence.ytDlpMetadata.title, sourceUrl: evidence.sourceUrl, sourceVideoId: evidence.sourceVideoId,
    sourceMixClass: "creditedRealSubjectFootage", assignmentIdentity: identity, clipUseDecision, creditText: evidence.credit.text,
    creditOverlay: {text: evidence.credit.text, position: "bottom-left", opacity: evidence.credit.opacity, persistent: true}, muted: true, sourceAudioRetained: false};
  const shortlistBody = {...poolShortlist, assignments: [assignment]};
  shortlistBody.shortlistHash = computePoolShortlistSha256(shortlistBody);
  const shortlist = {...base, stageId: "S13", status: "succeeded", flowId: FLOW_IDS.POOL_FIRST, poolIndex: built.index, poolIndexSha256: built.index.poolIndexSha256,
    flowIdentitySha256: built.index.flowIdentitySha256, sourcePlanSha256: built.index.sourcePlanSha256, coverageEntitiesSha256: built.index.coverageEntitiesSha256,
    poolHash: built.index.poolHash, rightsSnapshotSha256: built.index.rightsSnapshotSha256,
    placementHash: built.index.placementHash, placementAdvisory: built.placementAdvisory, shortlist: shortlistBody, assignments: [assignment], shortlistHash: shortlistBody.shortlistHash};
  const artifactRequirement = buildPoolReviewArtifactPlan({shortlistResult: shortlist}).materializationRequests[0];
  const s14 = runReviewArtifacts({...base, stageId: "S14", shortlist, artifacts: [{...artifactRequirement, assignmentIdentity: `pool-item:${artifactRequirement.poolItemId}`, artifactSha256: H("5"), readable: true, kind: "contact-strip"}]});
  assert.equal(s14.status, "succeeded", JSON.stringify(s14));
  assert.equal(s14.manifest.artifacts[0].youtubeExcerptEvidenceSha256, evidence.evidenceSha256);
  assert.equal(s14.manifest.artifacts[0].reviewMediaSha256, candidate.contentSha256);
  assert.equal(s14.manifest.artifacts[0].inlineYoutubeExcerptAvailable, true);

  const decision = {assignmentIdentity: identity, decision: "final", candidateSha256: candidate.contentSha256, reviewMode: "inline-bytes", reviewedContentSha256: candidate.contentSha256};
  const s15 = runMediaReview({...base, stageId: "S15", plan: {...base, stageId: "S09", status: "succeeded", plan: planBody}, shortlist, artifacts: s14,
    producerId: "pool-producer", reviewerId: "gemini-inline-fixture", decisions: [decision]});
  assert.equal(s15.status, "succeeded", JSON.stringify(s15));
  assert.equal(s15.selections[0].youtubeExcerptEvidenceSha256, evidence.evidenceSha256);
  assert.equal(s15.selections[0].creditOverlay.position, "bottom-left");
  assert.equal(s15.selections[0].muted, true);
  assert.equal(s15.selections[0].sourceAudioRetained, false);

  const plan = {...base, stageId: "S09", status: "succeeded", planHash: H("6"), durationMs: 5000, plan: planBody};
  const s16 = runApplySelections({...base, stageId: "S16", plan, review: s15});
  assert.equal(s16.status, "succeeded");
  assert.equal(s16.manifest.selections[0].youtubeExcerptEvidenceSha256, evidence.evidenceSha256);
  const sourcingMixBands = loadSourcingMixBands(process.cwd(), {channelProfile: {domain_strategy: planBody.domainStrategy}});
  const s18 = runMediaCensus({...base, stageId: "S18", plan, manifest: s16, generated: {stageId: "S17", status: "succeeded", manifest: {generated: []}}, transcriptDurationMs: 5000, projectRoot: process.cwd(), sourcingMixBands});
  assert.equal(s18.status, "succeeded");
  assert.equal(s18.census.sources.length, 1);
  assert.equal(s18.census.sources[0].sourceTitle, evidence.ytDlpMetadata.title);
  assert.equal(s18.census.sources[0].contentSha256, candidate.contentSha256);
  assert.equal(s18.census.sources[0].creditOverlay.text, evidence.credit.text);
  assert.equal(s18.census.sources[0].muted, true);
  assert.equal(s18.census.sources[0].sourceAudioRetained, false);
  return {status: "passed", stageIds: ["S13", "S14", "S15", "S16", "S18"], batchHash: batch.batchHash, excerptEvidenceSha256: evidence.evidenceSha256,
    inlineReviewMediaSha256: s14.manifest.artifacts[0].reviewMediaSha256, selectedCredit: s16.manifest.selections[0].creditText, censusSources: s18.census.sources.length};
}

if (process.argv.includes("--w190-w186-fixture-runner")) {
  console.log(JSON.stringify(runPipelineProof()));
} else {
  test("W186 registered YouTube excerpt remains hash-bound through S13-S18 and credits", () => {
    const sandbox = makeTestTempDir("w190-youtube-excerpt-");
    try {
      copySourceTree(ROOT, sandbox);
      const rootManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
      const expectedUndiciVersion = "8.10.0";
      assert.equal(rootManifest.dependencies?.undici, expectedUndiciVersion, "undici is declared as a direct runtime dependency");
      let undiciPackageJson;
      try { undiciPackageJson = rootRequire.resolve("undici/package.json"); }
      catch (error) { throw new Error(`declared runtime dependency undici is unavailable: ${error.message}`); }
      const undiciManifest = JSON.parse(fs.readFileSync(undiciPackageJson, "utf8"));
      assert.equal(undiciManifest.version, expectedUndiciVersion, "installed undici matches the exact runtime dependency version");
      copyRuntimePackageClosure(undiciPackageJson, path.join(sandbox, "node_modules"));
      const smoke = spawnSync(process.execPath, ["--input-type=module", "-e", "import {Agent,setGlobalDispatcher} from 'undici'; if (typeof Agent !== 'function' || typeof setGlobalDispatcher !== 'function') process.exit(2);"], {
        cwd: sandbox, encoding: "utf8", shell: false, windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024,
      });
      assert.equal(smoke.status, 0, `isolated undici import smoke check failed:\n${smoke.error?.message || ""}\n${smoke.stderr}\n${smoke.stdout}`);
      const gatePath = path.join(sandbox, "build", "config", "media_flow.json");
      const gate = JSON.parse(fs.readFileSync(gatePath, "utf8"));
      const engineTreeSha256 = computeCurrentEngineTreeHash(sandbox).hash;
      const identityProof = {fixtureOnly: true, engineTreeSha256};
      const evidenceBundle = {schemaVersion: 1, fixtureOnly: true, engineTreeSha256, s10S16IdentityProof: identityProof,
        testOutputs: {metadataLibraryRights: {stdoutSha256: H("c")}}};
      gate.poolFirst.selectable = true;
      gate.poolFirst.cutoverGate.status = "passed";
      gate.poolFirst.cutoverGate.evidenceBundle = evidenceBundle;
      gate.poolFirst.cutoverGate.evidenceSha256 = hashCanonical(evidenceBundle);
      gate.poolFirst.cutoverGate.canonicalS10S16Gate = {status: "passed", engineTreeSha256,
        evidenceSha256: hashCanonical({engineTreeSha256, identityProof, metadataRightsOutputSha256: H("c")})};
      fs.writeFileSync(gatePath, `${JSON.stringify(gate, null, 2)}\n`);
      const child = spawnSync(process.execPath, [path.join(sandbox, "engine", "tests", path.basename(fileURLToPath(import.meta.url))), "--w190-w186-fixture-runner"], {
        cwd: sandbox, encoding: "utf8", shell: false, windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024,
      });
      assert.equal(child.status, 0, `isolated W186 S13-S18 fixture failed:\n${child.stderr}\n${child.stdout}`);
      const proof = JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1));
      assert.equal(proof.status, "passed");
      assert.deepEqual(proof.stageIds, ["S13", "S14", "S15", "S16", "S18"]);
      assert.match(proof.excerptEvidenceSha256, /^[a-f0-9]{64}$/);
      assert.match(proof.inlineReviewMediaSha256, /^[a-f0-9]{64}$/);
      assert.match(proof.selectedCredit, /^CREDIT:/);
      assert.equal(proof.censusSources, 1);
    } finally {
      removeTempDirSafe(sandbox);
    }
  });
}
