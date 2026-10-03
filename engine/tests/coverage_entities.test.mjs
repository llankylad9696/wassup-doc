import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

import {bindMediaPlanIntent, bindPoolFirstCoverageProjection} from "../../build/tools/bind_media_plan_intent.mjs";
import {
  COVERAGE_PROJECTION_VERSION,
  loadCoverageResearchLedger,
  projectCoverageEntities,
} from "../../build/tools/lib/entity_manifest.mjs";
import {FLOW_IDS, hashCanonical, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";
import {computeStageInputFingerprint} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {validateMediaPlan} from "../../build/tools/validate_media_plan.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "../../build/tools/lib/fixture_episode.mjs";
import {runMediaPlan} from "../stages/S09/media-plan/media_plan_stage.mjs";
import {validateCoverageEntityProjection, validateMediaPlanOutput} from "../stages/S09/media-plan/media_plan_contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hash = character => character.repeat(64);

function makeRoot(label) {
  const root = makeTestTempDir(`${label}-`);
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build", "config", "media_flow.json"), path.join(root, "build", "config", "media_flow.json"));
  return root;
}

function removeRoot(root) {
  removeTempDirSafe(root);
}

function writeJson(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function coverageFixture(root) {
  const episode = fixtureEpisode;
  const beats = [
    {
      id: "beat-a",
      anchors: {orgs: ["North Bay Survey Co."], people: [], places: [], dates: [], objects: ["Ground markers"], documents: [], actions: []},
      visualAnchors: ["survey team", "ground markers"],
      claimIds: ["claim-verified"], sourceIds: ["source-verified"],
    },
    {
      id: "beat-b",
      anchors: {orgs: [" NORTH   BAY survey co ", "North Bay Survey Co"], people: [], places: [], dates: [], objects: ["ground markers"], documents: [], actions: []},
      visualAnchors: ["survey team", "route map"],
      claimIds: ["claim-unverified", "claim-verified"], sourceIds: ["source-unverified", "source-verified"],
    },
  ];
  writeJson(root, "build/intelligence/channel_profile.json", {
    channelId: "synthetic-pool-channel",
    research: {
      claimsFile: "research/episodes/EP###/claims.json",
      sourcesFile: "research/episodes/EP###/sources.json",
    },
  });
  writeJson(root, `research/episodes/${episode}/claims.json`, {claims: [
    {id: "claim-verified", status: "verified", safe_wording: "Official records confirm the route opened in 1890.", support: [{source_id: "source-verified"}]},
    {id: "claim-unverified", status: "unverifiable", claim: "The route opened much earlier.", support: [{source_id: "source-unverified"}]},
  ]});
  writeJson(root, `research/episodes/${episode}/sources.json`, {sources: [
    {id: "source-verified", title: "Current record", supports: ["claim-verified"]},
    {id: "source-unverified", title: "Unverified record", supports: ["claim-unverified"]},
  ]});
  writeJson(root, `scripts/${episode}/beats.json`, {schemaVersion: 1, episode, beats});
  const items = [
    {name: "slot-a", scriptBeatId: "beat-a", allocationId: "allocation-a", timelineStartSec: 0, timelineEndSec: 5},
    {name: "slot-b", scriptBeatId: "beat-b", allocationId: "allocation-b", timelineStartSec: 5, timelineEndSec: 10},
  ];
  return {episode, beats, items};
}

function s09StageFixture() {
  const head = "a".repeat(40);
  return runMediaPlan({
    runIdentity: "fixture-run",
    projectIdentity: "fixture-project",
    episodeIdentity: "fixture-episode",
    expectedHead: head,
    actualHead: head,
    preflight: {stageId: "S08", status: "succeeded"},
    durationMs: 10_000,
    allocations: [
      {id: "allocation-a", startMs: 0, endMs: 5_000, intent: "show a verified route marker", evidenceIds: ["source-verified"]},
      {id: "allocation-b", startMs: 5_000, endMs: 10_000, intent: "show the completed route", evidenceIds: ["source-verified"]},
    ],
  });
}

function s09IdentitySnapshot(stageOutput, artifactBytes, root, episode) {
  const flow = resolveMediaFlow();
  const inputFingerprint = computeStageInputFingerprint({root, episode, stage: "S09", gitHead: stageOutput.exactHead});
  return {
    flowId: flow.flowId,
    flowContractSha256: flow.flowContractSha256,
    planHash: stageOutput.planHash,
    outputHash: stageOutput.outputHash,
    stageJournalBindingSha256: hashCanonical({
      stageId: stageOutput.stageId,
      runIdentity: stageOutput.plan.runIdentity,
      projectIdentity: stageOutput.plan.projectIdentity,
      episodeIdentity: stageOutput.plan.episodeIdentity,
      exactHead: stageOutput.exactHead,
      planHash: stageOutput.planHash,
      outputHash: stageOutput.outputHash,
      inputFingerprintSha256: inputFingerprint.sha256,
    }),
    inputFingerprintSha256: inputFingerprint.sha256,
    fingerprintedInputPaths: inputFingerprint.declaredInputPaths,
    artifactSha256: sha(artifactBytes),
    artifactBytes: artifactBytes.toString("utf8"),
  };
}

test("coverage entities use verified ledgers, stable IDs, normalized labels, and merged slot references", () => {
  const root = makeRoot("w102-coverage-projection");
  try {
    const fixture = coverageFixture(root);
    const {ledger} = loadCoverageResearchLedger({root, episode: fixture.episode});
    const missingRoot = path.join(root, "missing-fixture");
    writeJson(missingRoot, "build/intelligence/channel_profile.json", {
      channelId: "synthetic-pool-channel",
      research: {claimsFile: "research/episodes/EP###/claims.json", sourcesFile: "research/episodes/EP###/sources.json"},
    });
    assert.throws(() => loadCoverageResearchLedger({root: missingRoot, episode: fixture.episode}), /current verified claims and source ledgers are required/);
    const projected = projectCoverageEntities({beats: fixture.beats, items: fixture.items, ledger});
    const reordered = projectCoverageEntities({
      beats: [...fixture.beats].reverse(),
      items: [...fixture.items].reverse(),
      ledger: {claims: new Map([...ledger.claims].reverse()), sources: new Map([...ledger.sources].reverse())},
    });

    assert.deepEqual(reordered, projected, "beat, item, and ledger insertion order cannot change the projection");
    assert.equal(COVERAGE_PROJECTION_VERSION, 1);
    assert.equal(new Set(projected.map(entity => entity.entityId)).size, projected.length);
    assert.equal(projected.length, 3, "repeated organization/object anchors merge with the single verified claim entity");
    const organization = projected.find(entity => entity.type === "organization");
    assert.equal(organization.normalizedLabel, "north bay survey co");
    assert.equal(organization.priority, 90, "typed entity priority is deterministic and independent of claim evidence");
    assert.equal(organization.evidenceClass, "scripted-visual-anchor", "beat-level claim references never turn a visual hint into verified visual evidence");
    assert.deepEqual(organization.allocationIds, ["allocation-a", "allocation-b"]);
    assert.deepEqual(organization.beatIds, ["beat-a", "beat-b"]);
    assert.deepEqual(organization.sourceIds, ["source-verified"]);
    assert.deepEqual(organization.claimIds, ["claim-verified"], "unverified claims never enter coverage evidence");
    const claim = projected.find(entity => entity.type === "claim");
    assert.equal(claim.normalizedLabel, "official records confirm the route opened in 1890");
    assert.equal(claim.priority, 100);
    assert.equal(claim.evidenceClass, "verified-claim");
    assert.deepEqual(claim.sourceIds, ["source-verified"]);
    assert.deepEqual(claim.claimIds, ["claim-verified"]);
    assert.equal(hashCanonical(projected), hashCanonical(reordered), "projection hash is stable across provider/input ordering");

    const projection = {
      flowId: FLOW_IDS.POOL_FIRST,
      flowIdentitySha256: hash("a"),
      sourcePlanSha256: hash("b"),
      sourceLedgerSha256: hash("c"),
      coverageProjectionVersion: COVERAGE_PROJECTION_VERSION,
      coverageEntities: projected,
      coverageEntitiesSha256: hashCanonical(projected),
    };
    const allocations = fixture.items.map(item => ({id: item.allocationId}));
    assert.equal(validateCoverageEntityProjection(projection, allocations).valid, true);
    assert.equal(validateMediaPlanOutput({schemaVersion: 1, stageId: "S09", status: "succeeded", planHash: hash("d"), allocations, plan: {...projection, allocations}}).valid, true);
    assert.equal(validateCoverageEntityProjection({...projection, coverageEntitiesSha256: hash("e")}, allocations).valid, false, "a changed projection hash fails closed");
    assert.equal(validateCoverageEntityProjection(projection, [{id: "allocation-a"}]).valid, false, "an unknown referenced allocation fails closed");
  } finally {
    removeRoot(root);
  }
});

test("coverage projection fails closed on missing or ambiguous beat, allocation, claim, source, and label inputs", () => {
  const root = makeRoot("w102-coverage-invalid");
  try {
    const fixture = coverageFixture(root);
    const {ledger} = loadCoverageResearchLedger({root, episode: fixture.episode});
    assert.throws(() => projectCoverageEntities({beats: [], items: fixture.items, ledger}), /canonical beats\[\] is required/);
    assert.throws(() => projectCoverageEntities({beats: fixture.beats, items: fixture.items.slice(0, 1), ledger}), /has no referenced schema-v3 allocation/);
    assert.throws(() => projectCoverageEntities({beats: [...fixture.beats, fixture.beats[0]], items: fixture.items, ledger}), /duplicate beat id/);
    const missingClaim = structuredClone(fixture.beats);
    missingClaim[0].claimIds = ["claim-missing"];
    assert.throws(() => projectCoverageEntities({beats: missingClaim, items: fixture.items, ledger}), /references missing claim/);
    const badSourceLedger = {claims: new Map([[
      "claim-verified", {id: "claim-verified", status: "verified", claim: "Supported claim", support: [{source_id: "source-missing"}]},
    ]]), sources: new Map()};
    assert.throws(() => projectCoverageEntities({beats: fixture.beats.slice(0, 1), items: fixture.items.slice(0, 1), ledger: badSourceLedger}), /references missing source/);
    const emptyLabel = structuredClone(fixture.beats.slice(0, 1));
    emptyLabel[0].anchors.orgs = [];
    emptyLabel[0].anchors.objects = [];
    emptyLabel[0].visualAnchors = ["—"];
    emptyLabel[0].claimIds = [];
    assert.throws(() => projectCoverageEntities({beats: emptyLabel, items: fixture.items.slice(0, 1), ledger}), /empty or ambiguous label/);
  } finally {
    removeRoot(root);
  }
});

test("legacy S09 keeps exact zero-to-duration schema-v3 slots and all prior fixture identities and bytes", async () => {
  const root = makeRoot("w102-legacy-identity");
  try {
    const fixture = coverageFixture(root);
    const {episode} = fixture;
    const plan = {
      schemaVersion: 3,
      episode,
      durationSec: 10,
      items: fixture.items.map((item, index) => ({
        ...item,
        beatId: `hook_part_${index + 1}_shot001`,
        name: `slot-${index + 1}`,
        tier: "designed-scene",
        mediaType: "image",
        lane: "visual-primary",
        productionClass: "designed-takeover",
        timelineStartSec: index * 5,
        timelineEndSec: (index + 1) * 5,
        rung: 1,
        fallbackLadder: ["designed-scene"],
        excludedTierRationales: {},
        evidenceBearing: false,
        outcome: "designed-selected",
        narrativeContext: "The narrator explains the exact route marker visible in this interval.",
        visualIntent: "Show the physical route marker clearly and truthfully.",
        mustShow: ["The route marker is visible"],
        mustAvoid: ["Do not imply an unsupported survey result"],
        searchPasses: [],
        queryFamilies: [],
      })),
    };
    const intent = {
      schemaVersion: 1,
      episode,
      inputBindings: {beatsSha256: hash("a")},
      beats: fixture.beats.map(beat => ({
        scriptBeatId: beat.id,
        visualIntent: "Show the route marker as a concrete visual for this exact narrated beat.",
        mustShow: ["The route marker is shown"],
        mustAvoid: ["Do not imply an unverified event"],
        evidenceIntent: "Use only current verified source references for factual details.",
        rationale: "The frame connects the spoken route marker to an identifiable physical object.",
      })),
    };
    writeJson(root, "build/media_plan.json", plan);
    writeJson(root, "build/media_plan_creative_intent.json", intent);
    writeJson(root, "build/channel_project.json", {schemaVersion: 1, engineRoot: ROOT});
    const planPath = path.join(root, "build/media_plan.json");
    const intentPath = path.join(root, "build/media_plan_creative_intent.json");
    const beatsPath = path.join(root, `scripts/${episode}/beats.json`);
    const beforeIntent = fs.readFileSync(intentPath, "utf8");
    const beforeBeats = fs.readFileSync(beatsPath, "utf8");
    const baselinePlan = structuredClone(plan);
    const intentById = new Map(intent.beats.map(row => [row.scriptBeatId, row]));
    const inputHash = sha(`${beforeIntent}\n${beforeBeats}`);
    for (const item of baselinePlan.items) {
      const row = intentById.get(item.scriptBeatId);
      item.visualIntent = row.visualIntent;
      item.mustShow = [...row.mustShow];
      item.mustAvoid = [...row.mustAvoid];
      item.creativeIntent = {evidenceIntent: row.evidenceIntent, rationale: row.rationale, inputHash, authoredInputBindings: intent.inputBindings || {}};
    }
    const legacyArtifactBefore = Buffer.from(`${JSON.stringify(baselinePlan, null, 2)}\n`, "utf8");
    fs.writeFileSync(planPath, legacyArtifactBefore);
    const stageBefore = s09StageFixture();
    assert.equal(stageBefore.status, "succeeded");
    assert.equal(validateMediaPlanOutput({...stageBefore, plan: {...stageBefore.plan, flowId: FLOW_IDS.LEGACY}}).valid, true, "an explicit legacy identity without a sidecar remains a no-op contract path");
    const identityBefore = s09IdentitySnapshot(stageBefore, legacyArtifactBefore, root, episode);

    const result = bindMediaPlanIntent({root, episode});
    assert.equal(result.boundItems, 2);
    const noOp = await bindPoolFirstCoverageProjection({root, episode, requestedFlowId: FLOW_IDS.LEGACY});
    assert.equal(noOp.unchanged, true);
    const artifactAfter = fs.readFileSync(planPath);
    const planAfter = JSON.parse(artifactAfter.toString("utf8"));
    assert.equal(Object.hasOwn(planAfter, "coverageEntities"), false, "legacy plans receive no projection sidecar");
    assert.equal(Object.hasOwn(planAfter, "flowIdentitySha256"), false, "legacy plans receive no new identity field");
    assert.deepEqual(planAfter.items.map(item => [item.timelineStartSec, item.timelineEndSec]), [[0, 5], [5, 10]], "the original exact slot intervals remain unchanged");
    assert.equal(artifactAfter.toString("utf8"), legacyArtifactBefore.toString("utf8"), "legacy artifact bytes match the pre-W102 binder fixture");
    assert.deepEqual(s09IdentitySnapshot(s09StageFixture(), artifactAfter, root, episode), identityBefore, "legacy flow, plan/output hashes, current S09 input fingerprint, journal binding, and artifact bytes stay identical");
    assert.equal(resolveMediaFlow().flowId, FLOW_IDS.LEGACY);

    writeJson(root, "build/config/provider_registry.json", {providers: [], policy: {fallbackOrder: ["owned-library", "historical-api", "open-media-api", "stock-api", "evidence-card", "designed-scene", "generated-last"]}});
    writeJson(root, "build/config/storyboard_intelligence.json", {timeline: {hookSecondsPerVisual: 10}});
    const validated = await validateMediaPlan({root});
    assert.deepEqual(validated, {episode, itemCount: 2, allocationCount: 2, durationSec: 10});
    assert.deepEqual(JSON.parse(fs.readFileSync(planPath, "utf8")).items.map(item => [item.timelineStartSec, item.timelineEndSec]), [[0, 5], [5, 10]], "S09 validation remains read-only and confirms gap-free 0..duration slots");
  } finally {
    removeRoot(root);
  }
});

test("explicit pool-first binding respects the current W103 selector", async () => {
  const root = makeRoot("w102-selector");
  try {
    const fixture = coverageFixture(root);
    const planPath = writeJson(root, "build/media_plan.json", {schemaVersion: 3, episode: fixture.episode, durationSec: 10, domainStrategy: "documentary", items: fixture.items});
    const before = fs.readFileSync(planPath, "utf8");
    const selection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST, root});
    if (!selection.ok) {
      await assert.rejects(
        () => bindPoolFirstCoverageProjection({root, episode: fixture.episode, requestedFlowId: FLOW_IDS.POOL_FIRST}),
        error => error.code === "POOL_FIRST_NOT_SELECTABLE",
      );
      assert.equal(fs.readFileSync(planPath, "utf8"), before, "a blocked flow selection cannot mutate the plan artifact");
    } else {
      const binding = await bindPoolFirstCoverageProjection({root, episode: fixture.episode, requestedFlowId: FLOW_IDS.POOL_FIRST});
      assert.equal(binding.episode, fixture.episode);
      assert.notEqual(fs.readFileSync(planPath, "utf8"), before, "an authorized pool-first selection writes its projection");
    }
  } finally {
    removeRoot(root);
  }
});
