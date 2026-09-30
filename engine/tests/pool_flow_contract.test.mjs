import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  COMMON_HASH_FIELDS,
  EMPTY_PLACEMENT_HASH,
  FLOW_INTERFACE_ID,
  FLOW_IDS,
  MAX_ITEMS_PER_REQUEST,
  MAX_ITEMS_PER_SLICE,
  MEDIA_FLOW_CONFIG,
  NEXT_FRONTIER_KINDS,
  OVERFLOW_CANDIDATE_ORDERING,
  OVERFLOW_LEDGER_ORDERING,
  OVERFLOW_REASONS,
  POOL_INDEX_SCHEMA_ID,
  SLICE_ORDERING,
  SLICE_SET_ORDERING,
  W103_REQUIRED_CHECKS,
  assertSameFlow,
  canonicalJson,
  computePlacementHash,
  computePoolHash,
  computeSliceSha256,
  createFlowIdentity,
  hashCanonical,
  resolveMediaFlow,
} from "../../build/tools/lib/media_flow_identity.mjs";

const hash = (char) => char.repeat(64);

test("defaults to the legacy per-slot flow", () => {
  assert.deepEqual(resolveMediaFlow(), {
    ok: true,
    flowId: FLOW_IDS.LEGACY,
    explicitlySelected: false,
    flowContractSha256: hashCanonical({
      flowId: FLOW_IDS.LEGACY,
      interfaceId: FLOW_INTERFACE_ID,
      version: 1,
      acquisitionModel: "allocation-per-slot",
      allocationAliases: "native",
      poolIndexRequired: false,
      placementAdvisory: "optional-advisory-only",
    }),
  });
  assert.equal(MEDIA_FLOW_CONFIG.defaultFlowId, FLOW_IDS.LEGACY);
});

test("explicit pool-first selection follows the current hash-bound W103 decision", () => {
  const result = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (result.ok) {
    assert.equal(result.flowId, FLOW_IDS.POOL_FIRST);
    assert.match(result.cutoverGateSha256, /^[a-f0-9]{64}$/);
    assert.match(result.engineTreeSha256, /^[a-f0-9]{64}$/);
  } else assert.equal(result.code, "POOL_FIRST_NOT_SELECTABLE");
  assert.equal(resolveMediaFlow({requestedFlowId: "pool-first-v1"}).ok, result.ok);

  assert.equal(MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.requiredChecks.length, W103_REQUIRED_CHECKS.length);
  assert.equal(MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.id, "W103");
});

test("flow identities are immutable and artifacts cannot mix flows", () => {
  const identity = createFlowIdentity({
    flowId: FLOW_IDS.LEGACY,
    episode: "fixture-episode",
    channelId: "channel-alpha",
    strategyId: "documentary",
    profileSha256: hash("b"),
  });
  assert.equal(Object.isFrozen(identity), true);
  assert.equal(identity.flowId, FLOW_IDS.LEGACY);
  assert.equal(Object.isFrozen(FLOW_IDS), true);
  assert.equal(assertSameFlow([
    {flowId: FLOW_IDS.LEGACY, flowIdentitySha256: identity.flowIdentitySha256},
    {flowId: FLOW_IDS.LEGACY, flowIdentitySha256: identity.flowIdentitySha256},
  ]), FLOW_IDS.LEGACY);
  assert.throws(
    () => assertSameFlow([
      {flowId: FLOW_IDS.LEGACY, flowIdentitySha256: identity.flowIdentitySha256},
      {flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256: identity.flowIdentitySha256},
    ]),
    (error) => error.code === "MIXED_FLOW_ARTIFACTS",
  );
  const otherIdentity = createFlowIdentity({flowId: FLOW_IDS.LEGACY, episode: "another-fixture-episode", channelId: "channel-alpha", strategyId: "documentary", profileSha256: hash("b")});
  assert.throws(
    () => assertSameFlow([
      {flowId: FLOW_IDS.LEGACY, flowIdentitySha256: identity.flowIdentitySha256},
      {flowId: FLOW_IDS.LEGACY, flowIdentitySha256: otherIdentity.flowIdentitySha256},
    ]),
    (error) => error.code === "MIXED_FLOW_IDENTITIES",
  );
  assert.throws(() => assertSameFlow([{id: "artifact-without-flow"}]), /missing a valid flowId/);
  const poolSelection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
  if (poolSelection.ok) {
    assert.equal(createFlowIdentity({flowId: FLOW_IDS.POOL_FIRST, episode: "fixture-episode", channelId: "channel-alpha", strategyId: "documentary", profileSha256: hash("b")}).flowId, FLOW_IDS.POOL_FIRST);
  } else assert.throws(
    () => createFlowIdentity({flowId: FLOW_IDS.POOL_FIRST, episode: "fixture-episode", channelId: "channel-alpha", strategyId: "documentary", profileSha256: hash("b")}),
    error => error.code === "POOL_FIRST_NOT_SELECTABLE",
  );
});

test("canonical hashes are stable and independent of object key order", () => {
  const a = {flowId: FLOW_IDS.LEGACY, refs: ["one", "two"], input: {z: 3, a: 1}};
  const b = {input: {a: 1, z: 3}, refs: ["one", "two"], flowId: FLOW_IDS.LEGACY};
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(hashCanonical(a), hashCanonical(b));
  assert.equal(hashCanonical(a), hashCanonical(a));
  assert.notEqual(hashCanonical(a), hashCanonical({...b, refs: ["two", "one"]}));
  const sparse = [];
  sparse.length = 1;
  assert.throws(() => canonicalJson(sparse), /sparse array/);
});

test("empty placement, ordered slices, pool overflow, and the shared schema stay frozen", () => {
  assert.equal(MAX_ITEMS_PER_SLICE, 250);
  assert.equal(MAX_ITEMS_PER_REQUEST, 250);
  assert.equal(SLICE_ORDERING, "poolItemId-asc-v1");
  assert.equal(SLICE_SET_ORDERING, "entityId-asc-sliceId-asc-v1");
  assert.equal(OVERFLOW_CANDIDATE_ORDERING, "candidateId-asc-v1");
  assert.equal(OVERFLOW_LEDGER_ORDERING, "entityId-asc-mediaType-asc-reason-asc-frontierId-asc-v1");
  assert.equal(W103_REQUIRED_CHECKS.length, 6);
  assert.equal(NEXT_FRONTIER_KINDS.includes("resume-page"), true);
  assert.deepEqual(OVERFLOW_REASONS, ["omitted-by-cap", "true-empty", "rights-blocked", "transport-deferred", "semantic-miss", "unavailable-source"]);
  assert.equal(COMMON_HASH_FIELDS.includes("placementHash"), true);
  assert.equal(computePlacementHash(), EMPTY_PLACEMENT_HASH);
  assert.equal(computePlacementHash({schemaVersion: "placement-advisory.v1", proposals: [], gaps: []}), EMPTY_PLACEMENT_HASH);
  assert.equal(EMPTY_PLACEMENT_HASH, MEDIA_FLOW_CONFIG.emptyPlacementHash);

  const items = [
    {poolItemId: "item-a", candidateId: "candidate-a", contentSha256: hash("1"), rightsStatus: "eligible", rightsEvidenceSha256: hash("2"), rightsSnapshotSha256: hash("3")},
    {poolItemId: "item-b", candidateId: "candidate-b", contentSha256: hash("4"), rightsStatus: "eligible", rightsEvidenceSha256: hash("5"), rightsSnapshotSha256: hash("3")},
  ];
  const sliceSha256 = computeSliceSha256(items);
  assert.equal(sliceSha256, computeSliceSha256(items.map(({poolItemId, ...rest}) => ({...rest, poolItemId}))));
  assert.throws(() => computeSliceSha256([...items].reverse()), /poolItemId-asc-v1/);
  assert.throws(() => computeSliceSha256(Array.from({length: 251}, () => ({}))), /page overflow into another slice/);
  const poolHash = computePoolHash({
    slices: [{entityId: "entity-a", sliceId: "entity-a:0001", ordering: SLICE_ORDERING, items, itemCount: items.length, sliceSha256}],
    overflowGaps: [{entityId: "entity-b", mediaType: "video", inputPoolSha256: hash("6"), includedCandidateIds: [], omittedCandidateIds: ["candidate-z"], ordering: OVERFLOW_CANDIDATE_ORDERING, reason: "omitted-by-cap", nextFrontier: {frontierId: "entity-b:page-2", kind: "resume-page"}}],
  });
  assert.match(poolHash, /^[a-f0-9]{64}$/);
  assert.throws(() => computePoolHash({
    slices: [{entityId: "entity-a", sliceId: "entity-a:0001", ordering: SLICE_ORDERING, items: [{...items[0], contentSha256: hash("7")}, items[1]], itemCount: items.length, sliceSha256}],
    overflowGaps: [],
  }), /does not match its ordered content\/rights references/);
  assert.notEqual(poolHash, computePoolHash({slices: [], overflowGaps: []}));

  const schema = JSON.parse(fs.readFileSync(new URL("../../build/contracts/pool_flow.schema.json", import.meta.url), "utf8"));
  const config = JSON.parse(fs.readFileSync(new URL("../../build/config/media_flow.json", import.meta.url), "utf8"));
  assert.equal(schema.$defs.flowId.enum.includes(FLOW_IDS.LEGACY), true);
  assert.equal(schema.$defs.flowId.enum.includes(FLOW_IDS.POOL_FIRST), true);
  assert.equal(POOL_INDEX_SCHEMA_ID, "pool-index.v1");
  assert.equal(schema.$defs.poolSlice.properties.items.maxItems, 250);
  assert.equal(schema.$defs.overflowReason.enum.includes("transport-deferred"), true);
  assert.equal(typeof config.poolFirst.selectable, "boolean");
  assert.equal(config.compatibilityBoundary.interface, "pool-flow-interface.v1");
});
