import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {
  assessProviderCoverage,
  attachProviderPreflightFlowIdentity,
  computeEssentialProviders,
  coverageStampBinding,
  createProviderPreflightFlowBinding,
  deferredProvidersForUncoveredCoverage,
  poolMediaClassRequirements,
  providerLeaseFingerprint,
} from "../../build/tools/lib/provider_essentiality.mjs";
import { FLOW_IDS, MEDIA_FLOW_CONFIG, resolveMediaFlow } from "../../build/tools/lib/media_flow_identity.mjs";
import { runMediaProviderPreflight } from "../stages/S08/media-provider-preflight/media_preflight_stage.mjs";
import { validateMediaPreflightInput, validateMediaPreflightOutput } from "../stages/S08/media-provider-preflight/media_preflight_contract.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");

function legacyStageInput() {
  return {
    runIdentity: "provider-preflight-fixture-run",
    projectIdentity: "provider-preflight-fixture-project",
    episodeIdentity: "provider-preflight-fixture-episode",
    expectedHead: "a".repeat(40),
    actualHead: "a".repeat(40),
    brief: {fixture: true},
    policy: {fixture: true},
    providers: {
      "provider-a": {status: "pass", detail: "fixture-pass", ttlMs: 1200},
      "provider-b": {status: "defer", detail: "fixture-cooldown"},
    },
  };
}

function legacyProviderFixture() {
  const registry = {providers: [
    {id: "image-a", enabled: true, required: true, tier: "open-media-api", capabilities: ["image"]},
    {id: "image-b", enabled: true, required: true, tier: "stock-api", capabilities: ["image"]},
    {id: "video-a", enabled: true, required: true, tier: "historical-api", capabilities: ["video"]},
    {id: "optional", enabled: true, required: false, tier: "historical-api", capabilities: ["document"]},
  ]};
  const plan = {items: [
    {name: "slot-image", mediaType: "image", tier: "open-media-api", outcome: "selected"},
    {name: "slot-video", mediaType: "video", tier: "historical-api", outcome: "selected"},
    {name: "documented-miss", mediaType: "image", tier: "open-media-api", outcome: "documented-miss"},
  ]};
  return {registry, plan};
}

test("legacyFlowPreflightIdentity matches the pre-W104B fixture bytes and hashes", () => {
  const stage = runMediaProviderPreflight(legacyStageInput());
  const artifactBytes = `${JSON.stringify(stage, null, 2)}\n`;
  assert.equal(stage.status, "deferred", "provider defer remains a typed S08 defer");
  assert.equal(Object.hasOwn(stage, "semanticMiss"), false, "provider defer never becomes a semantic miss");
  assert.equal(Object.hasOwn(stage.capabilitySnapshot, "flowBinding"), false, "default legacy flow adds no identity fields");
  assert.equal(sha(artifactBytes), "2a13855632b85c8dbdc0090de39a73af8afeb569e0b2f97ae1767dc7488ef8d8", "legacy S08 artifact bytes match the captured pre-W104B fixture");

  const {registry, plan} = legacyProviderFixture();
  const essential = computeEssentialProviders({registry, plan, priorCandidates: null, planSha256: "b".repeat(64)});
  assert.deepEqual([...essential.essential].sort(), ["video-a"]);
  assert.deepEqual([...essential.reasons.entries()], [
    ["image-a", ["slot-image: redundant (peer provider(s) image-b cover this tier+capability)"]],
    ["image-b", ["slot-image: redundant (peer provider(s) image-a cover this tier+capability)"]],
  ]);
  assert.deepEqual([...essential.blockedBy.entries()], [["video-a", ["slot-video"]]]);

  const coverage = assessProviderCoverage({registry, plan, priorCandidates: null, planSha256: "b".repeat(64), liveProviderIds: new Set(["image-a"])});
  const binding = coverageStampBinding({episode: "fixture-episode", planSha256: "b".repeat(64), priorCandidatesSha256: null, coverage, liveProviderIds: new Set(["image-a"])});
  assert.deepEqual(binding, {
    episode: "fixture-episode",
    planSha256: "b".repeat(64),
    priorCandidatesSha256: null,
    liveProviderIds: ["image-a"],
    selectedItemCount: 2,
    coveredItemCount: 1,
    uncoveredItemCount: 1,
  });

  const legacyLease = providerLeaseFingerprint({base: "c".repeat(64), provider: "image-a", contract: {route: "fixture", schemaVersion: 1}});
  assert.equal(legacyLease, "cd4a666cb7c1f5d67d3ce0d3ca6f6b95767f12512d56cada3193dc9b01a37d96", "legacy provider lease payload matches its pre-W104B fingerprint");
  const legacyPayload = {status: "PASS"};
  assert.strictEqual(attachProviderPreflightFlowIdentity(legacyPayload), legacyPayload, "default legacy payload is returned untouched");
  assert.equal(MEDIA_FLOW_CONFIG.defaultFlowId, FLOW_IDS.LEGACY);
  assert.equal(MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.id, "W103", "W104-B does not own the W103 gate state");
});

test("pool provider requirements include retained slots and entity-linked media classes", () => {
  const registry = {providers: [
    {id: "image-a", enabled: true, required: true, tier: "open-media-api", capabilities: ["image"]},
    {id: "image-b", enabled: true, required: true, tier: "stock-api", capabilities: ["image"]},
    {id: "video-a", enabled: true, required: true, tier: "historical-api", capabilities: ["video"]},
  ]};
  const plan = {
    flowId: FLOW_IDS.POOL_FIRST,
    items: [
      {name: "slot-image", allocationId: "allocation-image", mediaType: "image", tier: "open-media-api", outcome: "selected"},
      {name: "slot-video-miss", allocationId: "allocation-video", mediaType: "video", tier: "historical-api", outcome: "documented-miss"},
    ],
    coverageEntities: [
      {entityId: "entity-image", allocationIds: ["allocation-image"]},
      {entityId: "entity-video", allocationIds: ["allocation-video"]},
    ],
  };
  const requirements = poolMediaClassRequirements(plan, registry);
  assert.deepEqual(requirements.map(({name, mediaType}) => ({name, mediaType})), [
    {name: "pool:entity-image:image", mediaType: "image"},
    {name: "pool:entity-video:video", mediaType: "video"},
  ]);

  const essential = computeEssentialProviders({registry, plan, priorCandidates: null, planSha256: "d".repeat(64)});
  assert.deepEqual([...essential.essential].sort(), ["video-a"], "pool class keeps a provider required even when its retained slot is a documented miss");
  assert.deepEqual([...essential.blockedBy.entries()], [["video-a", ["pool:entity-video:video"]]]);

  const coverage = assessProviderCoverage({registry, plan, priorCandidates: null, planSha256: "d".repeat(64), liveProviderIds: new Set(["image-a"])});
  assert.equal(coverage.ok, false);
  assert.deepEqual(coverage.uncovered.map(({name, kind, providers}) => ({name, kind, providers})), [
    {name: "pool:entity-video:video", kind: "pool-media-class", providers: ["video-a"]},
  ]);
  assert.deepEqual(deferredProvidersForUncoveredCoverage({
    coverage,
    providerObservations: [{provider: "video-a", status: "deferred", deferClass: "transport", eligibleAt: "2026-09-28T12:00:00.000Z"}],
  }), [{provider: "video-a", deferClass: "transport", eligibleAt: "2026-09-28T12:00:00.000Z", error: "provider preflight deferred"}]);
});

test("pool lease and S08 capability identities bind flow, plan, and projection", () => {
  const binding = {
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: "1".repeat(64),
    sourcePlanSha256: "2".repeat(64),
    sourceLedgerSha256: "3".repeat(64),
    coverageEntitiesSha256: "4".repeat(64),
    planSha256: "5".repeat(64),
    poolMediaClasses: ["image", "video"],
    cutoverGateSha256: "6".repeat(64),
  };
  const base = {base: "c".repeat(64), provider: "video-a", contract: {route: "fixture", schemaVersion: 1}};
  const poolLease = providerLeaseFingerprint({...base, flowBinding: binding});
  assert.notEqual(poolLease, providerLeaseFingerprint(base), "pool flow identity uses a separate provider lease");
  assert.notEqual(poolLease, providerLeaseFingerprint({...base, flowBinding: {...binding, planSha256: "7".repeat(64)}}), "a changed plan hash expires the provider lease");
  assert.notEqual(poolLease, providerLeaseFingerprint({...base, flowBinding: {...binding, coverageEntitiesSha256: "8".repeat(64)}}), "a changed projection hash expires the provider lease");

  const input = {...legacyStageInput(), providers: {"video-a": {status: "defer", detail: "fixture transport defer"}}, flowBinding: binding};
  assert.equal(validateMediaPreflightInput(input).valid, true);
  const stage = runMediaProviderPreflight(input);
  assert.equal(stage.status, "deferred");
  assert.deepEqual(stage.capabilitySnapshot.flowBinding, binding);
  assert.equal(validateMediaPreflightOutput(stage).valid, true);
  assert.equal(Object.hasOwn(stage, "semanticMiss"), false);

  const refusedPlan = {
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: "1".repeat(64),
    sourcePlanSha256: "2".repeat(64),
    sourceLedgerSha256: "3".repeat(64),
    coverageEntitiesSha256: "4".repeat(64),
    items: [],
    coverageEntities: [],
  };
  const w103 = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  assert.throws(
    () => createProviderPreflightFlowBinding({plan: refusedPlan, planSha256: "5".repeat(64), registry: {providers: []}}),
    error => w103.ok ? error.code !== "POOL_FIRST_NOT_SELECTABLE" : error.code === "POOL_FIRST_NOT_SELECTABLE",
    "provider requirements preserve the current W103 decision",
  );
});
