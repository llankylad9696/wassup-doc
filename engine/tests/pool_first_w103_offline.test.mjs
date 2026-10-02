import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import test from "node:test";
import {once} from "node:events";
import {fileURLToPath, pathToFileURL} from "node:url";
import {computeCurrentEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {hashCanonical} from "../../build/tools/lib/media_flow_identity.mjs";
import {S12_OUTPUT_FILES_FOR_IDENTITY} from "../../build/tools/lib/s12_reuse_identity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const ordinalEpisode = value => `EP${String(value).padStart(3, "0")}`;
const runnerMode = process.argv.includes("--w103-fixture-runner");

async function concurrentLibraryRegistration(libraryModulePath, root, sourceFile, index) {
  const moduleUrl = pathToFileURL(libraryModulePath).href;
  const code = `import {registerEntry} from ${JSON.stringify(moduleUrl)}; registerEntry({sourceFile:${JSON.stringify(sourceFile)},provider:"fixture-local",providerId:"concurrent-${index}",recordUrl:"https://fixture.invalid/concurrent/${index}",mediaType:"image",beatId:"synthetic concurrent writer",addedFromEpisode:"EP900"});`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], {cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true});
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const [exitCode] = await once(child, "close");
  assert.equal(exitCode, 0, `concurrent fixture registration failed: ${stderr}`);
}

function copySourceTree(source, destination) {
  const excluded = new Set([".git", "node_modules", ".tmp"]);
  for (const relative of ["build/tools", "build/config", "build/contracts", "build/schemas", "engine"]) {
    const from = path.join(source, relative);
    const to = path.join(destination, relative);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.cpSync(from, to, {recursive: true, filter: item => !item.split(path.sep).some(part => excluded.has(part))});
  }
}

function runSelectorEnabledFixture() {
  const sandboxParent = path.join(ROOT, ".tmp");
  fs.mkdirSync(sandboxParent, {recursive: true});
  const sandbox = fs.mkdtempSync(path.join(sandboxParent, "w103-pool-first-"));
  try {
    copySourceTree(ROOT, sandbox);
    const gateFile = path.join(sandbox, "build", "config", "media_flow.json");
    const gateFixture = JSON.parse(fs.readFileSync(gateFile, "utf8"));
    // This synthetic selector fixture exercises the downstream stages only. It is isolated from
    // the checkout and is never W103 evidence or a production gate transition.
    gateFixture.poolFirst.selectable = true;
    gateFixture.poolFirst.cutoverGate.status = "passed";
    const engineTreeSha256 = computeCurrentEngineTreeHash(sandbox).hash;
    const s10S16IdentityProof = {fixture: "isolated-selector-test", engineTreeSha256};
    const evidenceBundle = {schemaVersion: 1, fixtureOnly: true, engineTreeSha256, s10S16IdentityProof,
      testOutputs: {metadataLibraryRights: {stdoutSha256: "c".repeat(64)}}};
    gateFixture.poolFirst.cutoverGate.evidenceBundle = evidenceBundle;
    gateFixture.poolFirst.cutoverGate.evidenceSha256 = hashCanonical(evidenceBundle);
    gateFixture.poolFirst.cutoverGate.canonicalS10S16Gate = {
      status: "passed",
      engineTreeSha256,
      evidenceSha256: hashCanonical({engineTreeSha256, identityProof: s10S16IdentityProof, metadataRightsOutputSha256: "c".repeat(64)}),
    };
    fs.writeFileSync(gateFile, `${JSON.stringify(gateFixture, null, 2)}\n`);

    const child = spawnSync(process.execPath, [path.join(sandbox, "engine", "tests", path.basename(fileURLToPath(import.meta.url))), "--w103-fixture-runner"], {
      cwd: sandbox,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    const childFailure = child.error?.message || `signal=${child.signal || "none"}; stderr=${child.stderr || ""}; stdout=${child.stdout || ""}`;
    assert.equal(child.status, 0, `synthetic offline S09-S18 flow failed: ${childFailure}`);
    const proof = JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(proof.status, "passed");
    assert.deepEqual(proof.stageIds, ["S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18"]);
    assert.equal(proof.defaultFlowSelection?.allConfiguredEpisodesSelectable, true);
    assert.equal(proof.defaultFlowSelection?.resolutions?.length, 3);
    assert.equal(new Set(proof.defaultFlowSelection.resolutions.map(row => row.flowId)).size, 1);
    assert.ok(proof.defaultFlowSelection.resolutions.every(row => row.ok && /^[a-f0-9]{64}$/.test(row.flowContractSha256)));
    assert.deepEqual(Object.values(proof.w103Checks), Array(6).fill("passed"));
    assert.deepEqual(proof.returnedMediaTypes.sort(), ["image", "video"]);
    assert.equal(proof.unavailableLibraryRowsExcluded, true);
    assert.equal(proof.unverifiedPoolCandidateNotSelected, true);
    assert.equal(proof.appliedCandidateBytesPersisted, false);
    assert.equal(proof.otherChannelReadRefused, true);
    assert.match(proof.evidenceSha256, /^[a-f0-9]{64}$/);
    return proof;
  } finally {
    fs.rmSync(sandbox, {recursive: true, force: true});
    if (fs.existsSync(sandboxParent) && fs.readdirSync(sandboxParent).length === 0) fs.rmdirSync(sandboxParent);
  }
}

async function runSyntheticFlow() {
  const tempRoot = path.join(ROOT, ".tmp", `w103-channel-${process.pid}`);
  fs.mkdirSync(path.join(tempRoot, "build", "config"), {recursive: true});
  fs.mkdirSync(path.join(tempRoot, "assets", "history"), {recursive: true});
  for (const relative of S12_OUTPUT_FILES_FOR_IDENTITY) {
    const source = path.join(ROOT, relative);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`W103 fixture engine source is missing: ${relative}`);
    const destination = path.join(tempRoot, relative);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(source, destination);
  }
  const copyConfig = name => fs.copyFileSync(path.join(ROOT, "build", "config", name), path.join(tempRoot, "build", "config", name));
  for (const name of ["disk_budget.json", "domain_strategies.json", "media_library_roots.json", "media_flow.json", "media_flow_selection.json", "media_review_policy.json"]) copyConfig(name);
  fs.writeFileSync(path.join(tempRoot, "build", "config", "provider_registry.json"), JSON.stringify({providers: [
    {id: "fixture-local", enabled: true, route: "offline metadata fixture", capabilities: ["image", "video"]},
  ]}));
  const fixtureEpisode = ordinalEpisode(900);
  const channelProfile = {
    channel_id: "synthetic-pool-channel",
    mediaFlowSelection: {
      schemaVersion: 1,
      defaultFlowId: "pool-first-v1",
      episodeOrdinalOverrides: {},
    },
    domain_strategy: "documentary",
    research: {
      claimsFile: `research/${fixtureEpisode}/claims.json`,
      sourcesFile: `research/${fixtureEpisode}/sources.json`,
    },
  };
  fs.mkdirSync(path.join(tempRoot, "build", "intelligence"), {recursive: true});
  fs.mkdirSync(path.join(tempRoot, "research", fixtureEpisode), {recursive: true});
  fs.mkdirSync(path.join(tempRoot, "scripts", fixtureEpisode), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "build", "intelligence", "channel_profile.json"), JSON.stringify(channelProfile, null, 2));
  fs.writeFileSync(path.join(tempRoot, "research", fixtureEpisode, "claims.json"), JSON.stringify({claims: [
    {id: "claim-video", status: "verified", safe_wording: "Reservoir crews constructed the wall", support: [{source_id: "source-video"}]},
    {id: "claim-still", status: "verified", safe_wording: "The archive records the reservoir build", support: [{source_id: "source-still"}]},
  ]}));
  fs.writeFileSync(path.join(tempRoot, "research", fixtureEpisode, "sources.json"), JSON.stringify({sources: [
    {id: "source-video", supports: ["claim-video"]},
    {id: "source-still", supports: ["claim-still"]},
  ]}));
  const head = "a".repeat(40);
  const channelBase = {projectIdentity: "synthetic-pool-channel", episodeIdentity: fixtureEpisode, expectedHead: head, actualHead: head};
  const stageInput = stageId => ({...channelBase, stageId, runIdentity: `w103-${stageId.toLowerCase()}-run`});

  process.chdir(tempRoot);
  const [{runMediaProviderPreflight}, {runMediaPlan}, {runOwnedLibrary}, {runOwnedLibraryReview}, {runMediaShortlist}, {runReviewArtifacts}, {runMediaReview}, {runApplySelections}, {runGeneratedResiduals}, {runMediaCensus}, flow, {bindPoolFirstCoverageProjection}, harvest, poolIndex, batchHash, libraryModulePath] = await Promise.all([
    import("../stages/S08/media-provider-preflight/media_preflight_stage.mjs"),
    import("../stages/S09/media-plan/media_plan_stage.mjs"),
    import("../stages/S10/owned-library/library_stage.mjs"),
    import("../stages/S11/owned-library-review/library_review_stage.mjs"),
    import("../stages/S13/media-shortlist/shortlist_stage.mjs"),
    import("../stages/S14/review-artifacts/review_artifacts_stage.mjs"),
    import("../stages/S15/media-review/media_review_stage.mjs"),
    import("../stages/S16/apply-selections/apply_selections_stage.mjs"),
    import("../stages/S17/generated-residuals/generated_residuals_stage.mjs"),
    import("../stages/S18/media-census/media_census_stage.mjs"),
    import("../../build/tools/lib/media_flow_identity.mjs"),
    import("../../build/tools/bind_media_plan_intent.mjs"),
    import("../../build/tools/lib/media_pool_adapter.mjs"),
    import("../../build/tools/lib/pool_index.mjs"),
    import("../../build/tools/lib/batch_hash.mjs"),
    Promise.resolve(path.join(ROOT, "build", "tools", "media_library.mjs")),
  ]);

  const episodeForOrdinal = ordinal => `EP${String(ordinal).padStart(3, "0")}`;
  const firstConfiguredFlow = flow.resolveEpisodeMediaFlow({root: tempRoot, episode: episodeForOrdinal(1), channelProfile});
  const secondConfiguredFlow = flow.resolveEpisodeMediaFlow({root: tempRoot, episode: episodeForOrdinal(2), channelProfile});
  const thirdConfiguredFlow = flow.resolveEpisodeMediaFlow({root: tempRoot, episode: episodeForOrdinal(3), channelProfile});
  assert.equal(firstConfiguredFlow.ok, true);
  assert.equal(firstConfiguredFlow.flowId, flow.FLOW_IDS.POOL_FIRST);
  assert.equal(secondConfiguredFlow.ok, true);
  assert.equal(secondConfiguredFlow.flowId, flow.FLOW_IDS.POOL_FIRST);
  assert.equal(thirdConfiguredFlow.ok, true);
  assert.equal(thirdConfiguredFlow.flowId, flow.FLOW_IDS.POOL_FIRST);
  const s08 = runMediaProviderPreflight({...stageInput("S08"), brief: {topic: "reservoir works"}, policy: {offlineFixture: true}, providers: {"fixture-local": {status: "pass", qualified: true, detail: "stub route ready", ttlMs: 60000}}, ttlMs: 60000});
  assert.equal(s08.status, "succeeded");
  const allocations = [
    {id: "allocation-video", startMs: 0, endMs: 5000, intent: "Show construction crews working at a reservoir site."},
    {id: "allocation-still", startMs: 5000, endMs: 10000, intent: "Show an archival still of reservoir construction."},
  ];
  const s09 = runMediaPlan({...stageInput("S09"), preflight: s08, durationMs: 10000, allocations});
  assert.equal(s09.status, "succeeded");
  const mediaPlanPath = path.join(tempRoot, "build", "media_plan.json");

  const library = await import(`${pathToFileURL(libraryModulePath).href}?w185=${crypto.randomUUID()}`);
  const mediaRoot = path.join(tempRoot, "assets", "history", "transient");
  fs.mkdirSync(mediaRoot, {recursive: true});
  const makeSource = (name, bytes) => {
    const file = path.join(mediaRoot, name);
    fs.writeFileSync(file, bytes);
    return file;
  };
  const activeSource = makeSource("owned-video.bin", "synthetic owned footage bytes");
  const unavailableSource = makeSource("unreachable-still.bin", "synthetic unreachable still bytes");
  const unverifiedSource = makeSource("unverified-still.bin", "synthetic unverified still bytes");
  const activeEntry = library.registerEntry({sourceFile: activeSource, provider: "fixture-local", providerId: "owned-video", recordUrl: "https://fixture.invalid/records/owned-video", license: "public-domain", mediaType: "video", beatId: "reservoir work", addedFromEpisode: fixtureEpisode, rightsEvidence: {basis: "synthetic grant"}, rightsStatus: "licensed"});
  const unavailableEntry = library.registerEntry({sourceFile: unavailableSource, provider: "fixture-local", providerId: "unreachable-still", recordUrl: "https://fixture.invalid/records/unreachable-still", license: "review-required", mediaType: "image", beatId: "reservoir still", addedFromEpisode: fixtureEpisode});
  const unverifiedEntry = library.registerEntry({sourceFile: unverifiedSource, provider: "fixture-local", providerId: "unverified-still", recordUrl: "https://fixture.invalid/records/unverified-still", license: "review-required", mediaType: "image", beatId: "reservoir still", addedFromEpisode: fixtureEpisode});
  let pointer = library.loadIndex();
  const now = new Date();
  const rightsEntry = (entry, status, sourceReachable, offset) => ({
    id: entry.id,
    sourceReachable,
    status,
    checkedAt: now.toISOString(),
    recheckAt: new Date(now.getTime() + 3600000).toISOString(),
    expiresAt: null,
    rightsRecordUrl: `https://fixture.invalid/rights/${offset}`,
    sourceContentSha256: entry.sourceSha256,
    evidenceSha256: sha(`rights-evidence-${offset}`),
  });
  library.applyRightsSnapshot({schemaVersion: 1, channelId: pointer.channelId, sourceIndexSha256: pointer.indexSha256, entries: [
    rightsEntry(activeEntry, "licensed", true, "active"),
    rightsEntry(unavailableEntry, "licensed", false, "unavailable"),
    rightsEntry(unverifiedEntry, "unknown", true, "unverified"),
  ]}, {now});
  pointer = library.loadIndex();
  const usableLibrary = library.metadataInventory(pointer, {requireCurrentRights: true, now});
  assert.deepEqual(usableLibrary.map(row => row.id), [activeEntry.id], "unavailable and unverified rights rows are excluded from S10 reuse");
  const s10 = runOwnedLibrary({...stageInput("S10"), plan: s09, library: usableLibrary.map(row => ({candidateId: row.id, sha256: row.fileSha256, mediaType: row.mediaType, rights: {status: row.rightsValidation.status, evidenceSha256: row.rightsValidation.evidenceSha256}, provenance: {provider: row.provider, providerId: row.providerId}}))});
  assert.equal(s10.status, "succeeded");
  const s11 = runOwnedLibraryReview({...stageInput("S11"), inventory: s10, policy: {independentReview: true}, producerId: "fixture-s10-producer", reviewerId: "fixture-s11-reviewer", reviews: [{candidateId: activeEntry.id, decision: "approved", mediaSha256: activeEntry.fileSha256}]});
  assert.equal(s11.status, "succeeded");

  const revisionBeforeConcurrentWrites = library.loadIndex().revision;
  const concurrentWriterCount = 4;
  const concurrentSources = Array.from({length: concurrentWriterCount}, (_, index) => makeSource(`concurrent-${index}.bin`, `synthetic concurrent metadata source ${index}`));
  await Promise.all(concurrentSources.map((file, index) => concurrentLibraryRegistration(libraryModulePath, tempRoot, file, index)));
  pointer = library.loadIndex();
  const atomicPointerUpdates = pointer.revision === revisionBeforeConcurrentWrites + concurrentWriterCount
    && pointer.entries.length === 3 + concurrentWriterCount;
  assert.equal(atomicPointerUpdates, true, "concurrent metadata-only registrations publish one atomic index revision each without lost entries");

  const channelId = library.loadIndex().channelId;
  const scriptPlan = {
    schemaVersion: 3,
    episode: fixtureEpisode,
    channelId,
    strategyId: "documentary",
    domainStrategy: "documentary",
    durationSec: 10,
    durationMs: 10000,
    allocations: s09.plan.allocations,
    items: [
      {name: "reservoir-video", allocationId: "allocation-video", beatId: "beat-video", scriptBeatId: "beat-video", lane: "visual-primary", mediaType: "video", visualRole: "narrative-broll", rung: 1, tier: "stock-api", productionClass: "contextual-media", timelineStartSec: 0, timelineEndSec: 5, intendedUse: allocations[0].intent, narrativeContext: "Reservoir construction work in progress.", visualIntent: "Show crews actively constructing the reservoir wall.", mustShow: ["Construction activity"], mustAvoid: ["Unrelated industrial work"], fallbackLadder: ["stock-api"], excludedTierRationales: {}, searchPasses: [{pass: 1, role: "literal-subject", rationale: "Find the construction location.", queries: ["reservoir construction site footage"]}, {pass: 2, role: "contextual-substitute", rationale: "Find the visible construction work.", queries: ["crew building reservoir wall"]}]},
      {name: "reservoir-still", allocationId: "allocation-still", beatId: "beat-still", scriptBeatId: "beat-still", lane: "visual-primary", mediaType: "image", visualRole: "evidence", rung: 1, tier: "historical-api", productionClass: "source-visual-evidence", timelineStartSec: 5, timelineEndSec: 10, intendedUse: allocations[1].intent, narrativeContext: "A historical still documents the reservoir build.", visualIntent: "Show a dated archival still tied to this reservoir project.", mustShow: ["Reservoir construction"], mustAvoid: ["Modern unrelated dam"], fallbackLadder: ["historical-api"], excludedTierRationales: {}, searchPasses: [{pass: 1, role: "literal-subject", rationale: "Find the archival subject.", queries: ["reservoir construction archival photograph"]}, {pass: 2, role: "contextual-substitute", rationale: "Find a truthful context image.", queries: ["historic reservoir construction"]}]},
    ],
  };
  fs.writeFileSync(mediaPlanPath, JSON.stringify(scriptPlan, null, 2));
  fs.writeFileSync(path.join(tempRoot, "scripts", fixtureEpisode, "beats.json"), JSON.stringify({beats: [
    {id: "beat-video", claimIds: ["claim-video"], sourceIds: ["source-video"], visualAnchors: ["reservoir construction crew"], anchors: {people: ["reservoir construction crew"], places: ["reservoir construction location"], actions: ["reservoir wall construction"]}},
    {id: "beat-still", claimIds: ["claim-still"], sourceIds: ["source-still"], visualAnchors: ["archival reservoir construction"], anchors: {objects: ["archival reservoir photograph"], places: ["archival reservoir location"], dates: ["nineteen thirty eight"]}},
  ]}));
  await bindPoolFirstCoverageProjection({root: tempRoot, episode: fixtureEpisode, planFile: "build/media_plan.json", requestedFlowId: flow.FLOW_IDS.POOL_FIRST});
  Object.assign(scriptPlan, JSON.parse(fs.readFileSync(mediaPlanPath, "utf8")));
  assert.equal(scriptPlan.coverageEntities.length > 0, true);
  const s09Pool = {...s09, plan: scriptPlan, planHash: flow.hashCanonical(scriptPlan)};
  const fixtureProvider = {id: "fixture-local", capabilities: ["image", "video"]};
  let providerCalls = 0;
  const harvested = await harvest.harvestPoolFirst({
    plan: scriptPlan,
    providersFor: () => [fixtureProvider],
    search: async job => {
      providerCalls += 1;
      const mediaType = job.mediaType;
      const licensedId = `fixture-local:${job.entityId}:${mediaType}:licensed`;
      const unverifiedId = `fixture-local:${job.entityId}:${mediaType}:unverified`;
      const createCandidate = (id, rightsStatus) => ({
        id,
        provider: "fixture-local",
        providerId: id.split(":").at(-1),
        title: mediaType === "video" ? "Reservoir construction crew footage" : "Reservoir construction archival photograph",
        description: "A synthetic source record with realistic title, license, creator, dimensions and stable catalog URL.",
        mediaType,
        recordUrl: `https://fixture.invalid/records/${encodeURIComponent(id)}`,
        previewUrl: `https://fixture.invalid/previews/${encodeURIComponent(id)}.jpg?transient=preview`,
        downloadUrl: `https://fixture.invalid/media/${encodeURIComponent(id)}?transient=download`,
        creator: "Synthetic public archive",
        date: "nineteen thirty eight",
        width: 1920,
        height: 1080,
        duration: mediaType === "video" ? 14 : null,
        rawRights: rightsStatus === "licensed" ? "public domain" : "license not verified",
        license: rightsStatus === "licensed" ? "public-domain" : "unknown",
        rightsStatus,
        rights: {useScope: rightsStatus === "licensed" ? "editorial" : "unverified", territory: "world"},
        attribution: "Synthetic fixture provider",
      });
      return {candidates: [createCandidate(licensedId, "licensed"), createCandidate(unverifiedId, "unknown")], totalAvailable: 2, responseShape: "offline-metadata-fixture.v1", next: null};
    },
    hashCandidateContent: async candidate => sha(`transient-content:${candidate.id}`),
    maxResults: 4,
    concurrency: 2,
    producerAgent: "fixture-s12-producer",
    producerRunId: "fixture-s12-run",
    planPath: "build/media_plan.json",
    planContentSha256: sha(JSON.stringify(scriptPlan)),
  });
  assert.equal(harvested.status, "succeeded");
  assert(providerCalls > 0, "S12 used only the injected offline provider stub");
  const batch = harvested.batch;
  batch.batchHash = batchHash.computeBatchHash(batch);
  const s12 = {stageId: "S12", status: "succeeded", runIdentity: stageInput("S12").runIdentity, projectIdentity: channelBase.projectIdentity, episodeIdentity: fixtureEpisode, exactHead: head, batch, batchHash: batch.batchHash};
  const s13Raw = runMediaShortlist({...stageInput("S13"), plan: s09Pool, candidates: s12, libraryIndexSha256: pointer.indexSha256, maxPerSlot: 10, createdAt: now.toISOString()});
  assert.equal(s13Raw.status, "succeeded", JSON.stringify(s13Raw.errors || []));
  const indexedCandidates = s13Raw.poolIndex.slices.flatMap(slice => slice.items);
  assert(indexedCandidates.some(candidate => candidate.rights.status === "unknown"), "S12's unverified-rights candidate is present in the pool input");
  const chosenAssignments = scriptPlan.items.map(slot => {
    const row = s13Raw.shortlist.items[slot.allocationId].find(candidate => candidate.candidateId.endsWith(":licensed") && candidate.mediaType === slot.mediaType);
    assert(row, `${slot.allocationId} has no eligible licensed provider result`);
    const indexed = indexedCandidates.find(candidate => candidate.candidateId === row.candidateId);
    assert.equal(indexed?.rights.status, "licensed", `${slot.allocationId} shortlist does not bind licensed rights`);
    return {...row, allocationId: slot.allocationId, sha256: row.contentSha256, outcome: "selected", actualMedia: row.mediaType, assignmentIdentity: flow.hashCanonical({flowIdentitySha256: scriptPlan.flowIdentitySha256, allocationId: slot.allocationId, candidateId: row.candidateId, sha256: row.contentSha256})};
  });
  const shortlistBody = {...s13Raw.shortlist, assignments: chosenAssignments};
  shortlistBody.shortlistHash = poolIndex.computePoolShortlistSha256(shortlistBody);
  const s13 = {...s13Raw, shortlist: shortlistBody, assignments: chosenAssignments, shortlistHash: shortlistBody.shortlistHash};
  const reviewArtifacts = Object.values(shortlistBody.items).flat().map(row => ({
    assignmentIdentity: `pool-item:${row.poolItemId}`,
    poolItemId: row.poolItemId,
    candidateId: row.candidateId,
    contentSha256: row.contentSha256,
    rightsSnapshotSha256: row.rightsSnapshotSha256,
    placementHash: s13.placementHash,
    artifactSha256: sha(`synthetic-preview:${row.poolItemId}`),
    readable: true,
    kind: row.mediaType === "video" ? "contact-strip" : "preview",
  }));
  const s14 = runReviewArtifacts({...stageInput("S14"), shortlist: s13, artifacts: reviewArtifacts});
  assert.equal(s14.status, "succeeded", JSON.stringify(s14.errors || []));
  const s15 = runMediaReview({...stageInput("S15"), plan: s09Pool, shortlist: s13, artifacts: s14, producerId: "fixture-s12-producer", reviewerId: "fixture-independent-reviewer", decisions: chosenAssignments.map(row => ({assignmentIdentity: row.assignmentIdentity, decision: "final", candidateSha256: row.sha256}))});
  assert.equal(s15.status, "succeeded", JSON.stringify(s15.errors || []));
  const s16 = runApplySelections({...stageInput("S16"), plan: s09Pool, review: s15, candidates: s12});
  assert.equal(s16.status, "succeeded", JSON.stringify(s16.errors || []));

  const appliedEntries = [];
  for (const selection of s16.manifest.selections) {
    const candidateFile = makeSource(`${selection.mediaType}-applied-${selection.allocationId}.bin`, `synthetic applied media ${selection.candidateId}`);
    appliedEntries.push(library.registerEntry({sourceFile: candidateFile, provider: "fixture-local", providerId: selection.candidateId, recordUrl: `https://fixture.invalid/records/applied/${encodeURIComponent(selection.candidateId)}`, license: "public-domain", mediaType: selection.mediaType, beatId: selection.allocationId, allocationId: selection.allocationId, intendedUse: "synthetic final-attested selection", addedFromEpisode: fixtureEpisode, rightsEvidence: {basis: "synthetic fixture license"}, rightsStatus: "licensed"}));
  }
  pointer = library.loadIndex();
  const appliedIds = new Set(appliedEntries.map(entry => entry.id));
  const initialRights = new Map([[activeEntry.id, ["licensed", true]], [unavailableEntry.id, ["licensed", false]], [unverifiedEntry.id, ["unknown", true]]]);
  library.applyRightsSnapshot({schemaVersion: 1, channelId: pointer.channelId, sourceIndexSha256: pointer.indexSha256, entries: pointer.entries.map((entry, index) => {
    if (appliedIds.has(entry.id)) return rightsEntry(entry, "licensed", true, "applied-" + index);
    const [status, reachable] = initialRights.get(entry.id) || ["unknown", false];
    return rightsEntry(entry, status, reachable, "existing-" + index);
  })}, {now});
  const persistentFiles = [];
  const visit = directory => {
    if (!fs.existsSync(directory)) return;
    for (const row of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, row.name);
      if (row.isDirectory()) visit(file);
      else persistentFiles.push(file);
    }
  };
  visit(path.join(tempRoot, "build", "media_library"));
  assert(persistentFiles.every(file => file.endsWith(".json")), "the durable media library contains JSON metadata only");
  const persistedText = persistentFiles.map(file => fs.readFileSync(file, "utf8")).join("\n");
  assert(!persistedText.includes("synthetic applied media"), "S16 apply registration stored hashes and recipes, not episode bytes");
  const beforeRebuild = library.loadIndex();
  fs.rmSync(path.join(tempRoot, "build", "media_library", "index.json"));
  const rebuilt = library.rebuildMetadataIndex();
  assert.equal(rebuilt.entries.length, beforeRebuild.entries.length, "all immutable metadata records rebuild the channel pointer");
  assert.equal(library.loadIndex().entries.length, beforeRebuild.entries.length);

  const s17 = runGeneratedResiduals({...stageInput("S17"), manifest: s16, residuals: []});
  assert.equal(s17.status, "succeeded");
  const s18 = runMediaCensus({...stageInput("S18"), plan: s09Pool, manifest: s16, generated: s17, transcriptDurationMs: 10000});
  assert.equal(s18.status, "succeeded", JSON.stringify(s18.errors || []));
  assert.equal(s18.census.completeCoverage, true);

  const otherRoot = path.join(tempRoot, ".tmp", "other-channel");
  fs.mkdirSync(path.join(otherRoot, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(tempRoot, "build", "config", "provider_registry.json"), path.join(otherRoot, "build", "config", "provider_registry.json"));
  fs.cpSync(path.join(tempRoot, "build", "media_library"), path.join(otherRoot, "build", "media_library"), {recursive: true});
  process.chdir(otherRoot);
  const otherLibrary = await import(`${pathToFileURL(libraryModulePath).href}?other-channel=${crypto.randomUUID()}`);
  let otherChannelReadRefused = false;
  try {
    otherLibrary.loadIndex();
  } catch (error) {
    otherChannelReadRefused = /belongs to another channel/.test(error.message);
  }
  assert.equal(otherChannelReadRefused, true);
  process.chdir(tempRoot);

  const checkBody = {
    schemaVersion: 1,
    status: "passed",
    syntheticFixture: true,
    episode: fixtureEpisode,
    defaultFlowSelection: {
      resolutions: [firstConfiguredFlow, secondConfiguredFlow, thirdConfiguredFlow].map(row => ({
        episode: row.episode,
        ok: row.ok,
        flowId: row.flowId,
        selectionSource: row.selectionSource,
        flowContractSha256: row.flowContractSha256,
        cutoverGateSha256: row.cutoverGateSha256 || null,
        engineTreeSha256: row.engineTreeSha256 || null,
      })),
      allConfiguredEpisodesSelectable: [firstConfiguredFlow, secondConfiguredFlow, thirdConfiguredFlow].every(row => row.ok && row.flowId === flow.FLOW_IDS.POOL_FIRST),
    },
    stageIds: ["S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18"],
    w103Checks: {
      "metadata-only-library": persistentFiles.every(file => file.endsWith(".json")) && !persistedText.includes("synthetic applied media") ? "passed" : "failed",
      "rebuildable-index": rebuilt.entries.length === beforeRebuild.entries.length ? "passed" : "failed",
      "metadata-only-apply-registration": s16.status === "succeeded" && !persistedText.includes("synthetic applied media") ? "passed" : "failed",
      "unavailable-unverified-rights": usableLibrary.length === 1 && usableLibrary[0].id === activeEntry.id && indexedCandidates.some(candidate => candidate.rights.status === "unknown") && !chosenAssignments.some(row => row.candidateId.endsWith(":unverified")) ? "passed" : "failed",
      "atomic-pointer-updates": atomicPointerUpdates ? "passed" : "failed",
      "lifecycle-and-channel-isolation": persistentFiles.every(file => file.endsWith(".json")) && otherChannelReadRefused ? "passed" : "failed",
    },
    returnedMediaTypes: [...new Set(Object.values(batch.items).flatMap(row => row.candidates.map(candidate => candidate.mediaType)))].sort(),
    unavailableLibraryRowsExcluded: !usableLibrary.some(row => [unavailableEntry.id, unverifiedEntry.id].includes(row.id)),
    unverifiedPoolCandidateNotSelected: batch.items && !chosenAssignments.some(row => String(row.candidateId).includes("unverified")),
    appliedCandidateBytesPersisted: persistedText.includes("synthetic applied media"),
    otherChannelReadRefused: true,
    passedStages: [s09Pool, s10, s11, s12, s13, s14, s15, s16, s17, s18].map(row => row.status),
    providerStubCallCount: providerCalls,
    poolCandidateCount: Object.values(batch.items).reduce((sum, row) => sum + row.candidates.length, 0),
    censusHash: s18.censusHash,
  };
  checkBody.evidenceSha256 = flow.hashCanonical(checkBody);
  assert.deepEqual(checkBody.passedStages, Array(10).fill("succeeded"));
  return checkBody;
}

if (runnerMode) {
  runSyntheticFlow().then(proof => process.stdout.write(`${JSON.stringify(proof)}\n`)).catch(error => {
    process.stderr.write(`${error?.stack || error}\n`);
    process.exitCode = 1;
  });
} else {
  test("synthetic pool-first S09-S18 run proves W103 checks without touching the live gate", t => {
    const proof = runSelectorEnabledFixture();
    t.diagnostic(`W103_OFFLINE_PROOF=${JSON.stringify(proof)}`);
  });
}
