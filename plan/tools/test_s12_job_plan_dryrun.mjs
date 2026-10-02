import assert from "node:assert/strict";
import path from "node:path";
import {analyzeS12PoolPlan, coverageBindingMismatchFields, runS12PlanDryRun} from "./s12_job_plan_dryrun.mjs";
import {createS12PoolRouting} from "../../build/tools/lib/s12_pool_routing.mjs";
import {poolOutputMediaType} from "../../build/tools/lib/media_pool_adapter.mjs";
import {mediaTypeFallbackLadder} from "../../build/tools/lib/sourcing_policy.mjs";
import {FLOW_IDS, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";

const fixtureEpisode = `EP${String(100 + (process.pid % 900)).padStart(3, "0")}`;
const plan = {
  episode: fixtureEpisode,
  items: [{name: "map page", allocationId: "alloc-map", tier: "open-media-api", mediaType: "map", visualIntent: "historical map", searchPasses: [{pass: 1, role: "subject", queries: ["historical map"]}]}],
  coverageEntities: [{entityId: "entity-map", normalizedLabel: "historical map", allocationIds: ["alloc-map"]}],
};
const injectedBuilder = ({plan: current, providersFor}) => {
  const slot = current.items[0];
  for (const mediaType of [slot.mediaType, ...mediaTypeFallbackLadder(slot.mediaType, slot)]) {
    const providers = providersFor({entity: current.coverageEntities[0], mediaType, slots: [{...slot, mediaType}]});
    if (!providers.length) throw new Error(`pool-first S12 has no preflight-authorized provider for entity-map/${mediaType}`);
  }
  return [{entityId: "entity-map", mediaType: poolOutputMediaType("map"), providerId: "unprofiled-fixture"}];
};

const noProviderRouting = createS12PoolRouting({
  registry: {providers: []}, acquisitionProviderIds: new Set(), configured: () => true, relevantProviders: () => [],
});
const stranded = analyzeS12PoolPlan({plan, registry: {providers: []}, ...noProviderRouting, buildJobs: injectedBuilder});
assert.equal(stranded.stranded.some(row => row.entityId === "entity-map"), true, "reports an entity with no provider");
assert.equal(stranded.exceptions.length > 0, true, "reports the planner exception for the stranded entity");

assert.equal(mediaTypeFallbackLadder("document", {...plan.items[0], mediaType: "document"}).includes("image"), true, "document searches fall back to image");
assert.equal(poolOutputMediaType("map"), "image");
assert.equal(poolOutputMediaType("document"), "image");
assert.deepEqual(coverageBindingMismatchFields({planSha256: "plan", cutoverGateSha256: "old-gate"}, {planSha256: "plan", cutoverGateSha256: "new-gate"}), [], "only the W103 gate binding is ignored by offline comparison");
assert.deepEqual(coverageBindingMismatchFields({planSha256: "stale-plan", cutoverGateSha256: "old-gate"}, {planSha256: "current-plan", cutoverGateSha256: "new-gate"}), ["planSha256"], "stale plan identity still fails when the gate hash differs");
assert.equal(resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST, offlineDryRun: true}).ok, true, "offline selection keeps W103 evidence checks while skipping engine-tree identity");

const unprofiled = {id: "unprofiled-fixture", enabled: true, tier: "open-media-api", capabilities: ["image"], keys: []};
const profileFallback = createS12PoolRouting({
  registry: {providers: [unprofiled]}, acquisitionProviderIds: new Set([unprofiled.id]), configured: () => true, relevantProviders: () => [],
});
assert.deepEqual(profileFallback.providersFor({entity: {entityId: "entity-map"}, mediaType: "image", slots: []}).map(row => row.id), [unprofiled.id], "unprofiled provider remains eligible in the existing routing fallback");
assert.equal((await runS12PlanDryRun({channel: path.join(process.cwd(), ".tmp", "channel-without-media-plan")})).status, "skipped", "channel without a plan skips cleanly");
console.log("S12 job-plan dry-run fixtures passed");
