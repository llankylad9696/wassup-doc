import crypto from "node:crypto";
import {poolAdapterInternals} from "../../build/tools/lib/media_pool_adapter.mjs";
import {FLOW_IDS, hashCanonical} from "../../build/tools/lib/media_flow_identity.mjs";

const hex = value => crypto.createHash("sha256").update(value).digest("hex");

export function buildPoolResealFixture() {
  const entities = Array.from({length: 100}, (_, index) => {
    const entityId = `entity-${String(index).padStart(3, "0")}`;
    const allocationIds = Array.from({length: 4}, (_, slot) => `allocation-${String(index * 4 + slot).padStart(3, "0")}`);
    return {entityId, type: "place", normalizedLabel: entityId, priority: index + 1, evidenceClass: "fixture", sourceIds: [], claimIds: [], allocationIds, beatIds: allocationIds.map((_, slot) => `beat-${index * 4 + slot}`)};
  });
  const items = entities.flatMap((entity, entityIndex) => entity.allocationIds.map((allocationId, slot) => ({
    name: `slot-${String(entityIndex * 4 + slot).padStart(3, "0")}`,
    beatId: entity.beatIds[slot],
    scriptBeatId: entity.beatIds[slot],
    allocationId,
    rung: 1,
    tier: "open-media-api",
    lane: "visual-primary",
    productionClass: "fixture",
    intendedUse: "fixture",
    narrativeContext: "fixture",
    visualIntent: "fixture",
    mustShow: [],
    mustAvoid: [],
    mediaType: "image",
    searchPasses: [],
    timelineStartSec: slot * 5,
    timelineEndSec: (slot + 1) * 5,
  })));
  const plan = {
    schemaVersion: 3,
    episode: "EP901",
    flowId: FLOW_IDS.POOL_FIRST,
    items,
    coverageEntities: entities,
    flowIdentitySha256: "1".repeat(64),
    sourceLedgerSha256: "2".repeat(64),
    coverageProjectionVersion: 1,
    coverageEntitiesSha256: hashCanonical(entities),
  };
  const sourcePlan = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"]) delete sourcePlan[field];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  plan.sourcePlanSha256 = hashCanonical(sourcePlan);

  const jobs = [];
  const completed = new Map();
  for (const entity of entities) {
    const requestId = `request-${entity.entityId}`;
    const candidates = Array.from({length: 300}, (_, index) => ({
      id: `candidate-${entity.entityId}-${String(index).padStart(3, "0")}`,
      contentSha256: hex(`content:${entity.entityId}:${index}`),
      provider: "wikimedia",
      providerId: `item-${entity.entityId}-${index}`,
      mediaType: "image",
      title: "fixture",
      description: "fixture",
      recordUrl: "https://fixture.invalid/item",
      rawRights: "CC BY",
      license: "cc-by",
      rightsStatus: "verified",
      attribution: "fixture",
      relevanceScore: index,
    }));
    const job = {
      requestId,
      entityId: entity.entityId,
      mediaType: "image",
      searchMediaType: "image",
      providerId: "wikimedia",
      passId: "1",
      queryRole: "literal-subject",
      queryHash: hex(`query:${entity.entityId}`),
      originAllocationIds: entity.allocationIds,
      plannerTier: 1,
    };
    jobs.push(job);
    completed.set(requestId, {status: "complete", requestId, candidateCount: candidates.length, candidates});
  }
  return {plan, jobs, completed};
}

export function buildPoolResealBatch() {
  const fixture = buildPoolResealFixture();
  const batch = poolAdapterInternals.assembleBatch({
    ...fixture,
    producerAgent: "W241-fixture",
    producerRunId: "W241-pool-reseal-profile",
    planPath: "build/media_plan.json",
    planContentSha256: hex("plan-content"),
    isApiSlot: () => true,
    maxCandidatesPerSlot: 300,
    generatedAt: "2026-10-01T00:00:00.000Z",
  });
  return {fixture, batch};
}
