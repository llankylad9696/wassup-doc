#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync, spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildProviderCoverageBinding, mediaSearchRegistry} from "../../build/tools/lib/provider_essentiality.mjs";
import {inspectMediaPreflightFreshness} from "../../build/tools/lib/media_preflight_freshness.mjs";
import {resolvePoolStreamReviewDirectory} from "../../build/tools/lib/pool_slice_stream.mjs";
import {loadEnv, credential} from "../../build/tools/lib/env.mjs";
import {apiTiers} from "../../build/tools/lib/sourcing_policy.mjs";
import {relevantProviders as sharedRelevantProviders} from "../../build/tools/lib/sourcing_policy.mjs";
import {loadDegradedProviderIds} from "../../build/tools/lib/provider_essentiality.mjs";
import {contentClassFor} from "../../build/tools/lib/sourcing_query_planner.mjs";
import {FIXTURE_PROVIDER_ID} from "../../build/tools/lib/fixture_episode.mjs";
import {mediaTypeFallbackLadder} from "../../build/tools/lib/sourcing_policy.mjs";
import {readRegistry} from "../../build/tools/lib/channel_projects.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const fileHash = file => fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null;
const hasFlag = (args, flag) => args.indexOf(flag) >= 0 ? args[args.indexOf(flag) + 1] : null;
const summarizeRoutingSkips = rows => [...rows.reduce((counts, row) => {
  const key = `${row.mediaType}\0${row.providerId}\0${row.reason}`;
  counts.set(key, (counts.get(key) || 0) + 1);
  return counts;
}, new Map())].map(([key, count]) => {
  const [mediaType, providerId, reason] = key.split("\0");
  return {mediaType, providerId, reason, count};
}).sort((a, b) => a.mediaType.localeCompare(b.mediaType) || a.providerId.localeCompare(b.providerId) || a.reason.localeCompare(b.reason));
export const coverageBindingMismatchFields = (actual, expected) => {
  if (!actual || typeof actual !== "object" || Array.isArray(actual) || !expected || typeof expected !== "object" || Array.isArray(expected)) return ["coverage"];
  return [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
    .filter(key => key !== "cutoverGateSha256")
    .filter(key => JSON.stringify(actual[key]) !== JSON.stringify(expected[key]))
    .sort();
};

export function analyzeS12PoolPlan({plan, registry, providersFor, queryJobsForSlot, isApiSlot = () => true, buildJobs}) {
  const routingSkips = [];
  const providerCache = new Map();
  const resolveProviders = input => {
    const slotKey = input.slots.map(slot => `${slot.allocationId || slot.name}:${slot.mediaType}`).sort().join(",");
    const key = `${input.entity.entityId}\0${input.mediaType}\0${slotKey}`;
    if (!providerCache.has(key)) providerCache.set(key, providersFor(input));
    return providerCache.get(key);
  };
  const observedProvidersFor = input => {
    const providers = resolveProviders(input);
    const compatible = new Map();
    for (const provider of providers || []) {
      if ((provider.capabilities || []).length && !(provider.capabilities || []).includes(input.mediaType)) {
        routingSkips.push({entityId: input.entity.entityId, mediaType: input.mediaType, providerId: provider.id, reason: "media-capability"});
        continue;
      }
      if (!compatible.has(provider.id)) compatible.set(provider.id, provider);
    }
    return [...compatible.values()];
  };
  let jobs = [];
  const exceptions = [];
  try {
    jobs = buildJobs({plan, providersFor: observedProvidersFor, queryJobsForSlot, isApiSlot, summaryOnly: true});
  } catch (error) {
    exceptions.push({name: error.name, code: error.code || null, message: error.message});
  }
  const stranded = [];
  const slotsByAllocation = new Map();
  for (const slot of plan.items || []) {
    if (!slotsByAllocation.has(slot.allocationId)) slotsByAllocation.set(slot.allocationId, []);
    slotsByAllocation.get(slot.allocationId).push(slot);
  }
  for (const entity of plan.coverageEntities || []) {
    const slots = entity.allocationIds.flatMap(id => slotsByAllocation.get(id) || []).filter(isApiSlot);
    const types = [...new Set(slots.flatMap(slot => [slot.mediaType, ...mediaTypeFallbackLadder(slot.mediaType, slot)]))];
    for (const mediaType of types) {
      try {
        const compatibleSlots = slots.filter(slot => slot.mediaType === mediaType || mediaTypeFallbackLadder(slot.mediaType, slot).includes(mediaType))
          .map(slot => ({...slot, mediaType}))
          .sort((a, b) => String(a.name || a.allocationId).localeCompare(String(b.name || b.allocationId)));
        const providers = resolveProviders({entity, mediaType, slots: compatibleSlots});
        const compatible = (providers || []).some(provider => !(provider.capabilities || []).length || provider.capabilities.includes(mediaType));
        if (!compatible) stranded.push({entityId: entity.entityId, mediaType});
      } catch (error) {
        if (!exceptions.some(row => row.message === error.message)) exceptions.push({name: error.name, code: error.code || null, message: error.message});
        if (/no (?:preflight-authorized|media-compatible) provider/.test(error.message)) stranded.push({entityId: entity.entityId, mediaType});
      }
    }
  }
  const entityById = new Map((plan.coverageEntities || []).map(entity => [entity.entityId, entity]));
  const counts = new Map();
  for (const job of jobs) {
    const entity = entityById.get(job.entityId) || {};
    const sourceSlot = slotsByAllocation.get(job.originAllocationId)?.[0];
    const contentClass = contentClassFor(sourceSlot || entity);
    const provider = registry.providers.find(row => row.id === job.providerId);
    const key = `${job.providerId}\0${provider?.tier || "unknown"}\0${contentClass}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return {
    jobs: jobs.length,
    jobCounts: [...counts].map(([key, count]) => {
      const [provider, tier, contentClass] = key.split("\0");
      return {provider, tier, contentClass, count};
    }).sort((a, b) => a.provider.localeCompare(b.provider) || a.tier.localeCompare(b.tier) || a.contentClass.localeCompare(b.contentClass)),
    stranded: [...stranded.reduce((entities, row) => {
      if (!entities.has(row.entityId)) entities.set(row.entityId, new Set());
      entities.get(row.entityId).add(row.mediaType);
      return entities;
    }, new Map())].map(([entityId, mediaTypes]) => ({entityId, mediaTypes: [...mediaTypes].sort()})),
    routingSkips: summarizeRoutingSkips(routingSkips),
    exceptions,
  };
}

export async function runS12PlanDryRun({channel, episode}) {
  const root = path.resolve(channel);
  const planFile = path.join(root, "build", "media_plan.json");
  if (!fs.existsSync(planFile)) return {status: "skipped", reason: "no media plan", channel: root};
  if (!episode) throw new Error("--episode is required when the channel has a media plan");
  process.chdir(root);
  const plan = readJson(planFile);
  const currentEpisode = String(episode).toUpperCase();
  if (String(plan.episode || "").toUpperCase() !== currentEpisode) throw new Error(`media plan episode ${plan.episode || "missing"} does not match requested ${currentEpisode}`);
  const cursorFile = path.join(root, "build", "episode_cursor.json");
  if (fs.existsSync(cursorFile)) {
    const cursor = readJson(cursorFile);
    if (cursor.episode && String(cursor.episode).toUpperCase() !== currentEpisode) throw new Error(`episode cursor ${cursor.episode} does not match requested ${currentEpisode}`);
  }

  // Import the direct-entry-safe S12 module only after selecting the channel root: its planner
  // dependencies intentionally resolve profile/config data from the same cwd as production.
  const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const fetchModule = pathToFileURL(path.join(engineRoot, "build/tools/fetch_history_media.mjs"));
  const {buildPoolSearchJobs, createS12PoolRouting, selectS12Flow} = await import(fetchModule.href);
  selectS12Flow(plan, {offlineDryRun: true});
  const registry = readJson(path.join(root, "build/config/provider_registry.json"));
  const capabilityProfiles = readJson(path.join(root, "build/config/provider_capabilities.json"));
  const profileCount = Object.keys(capabilityProfiles.mediaProviders?.profiles || {}).length;
  const preflightFreshness = inspectMediaPreflightFreshness({root, episode: currentEpisode});
  const preflight = preflightFreshness.stamp || {};
  const reviewRoot = resolvePoolStreamReviewDirectory(root, currentEpisode) || path.join(root, "assets/history/_review");
  const priorFile = path.join(reviewRoot, "candidates.json");
  const priorCandidates = fs.existsSync(priorFile) ? readJson(priorFile) : null;
  const planSha256 = fileHash(planFile);
  const priorCandidatesSha256 = priorCandidates ? fileHash(priorFile) : null;
  const liveProviderIds = new Set((preflight.providers || []).filter(row => row.liveProbe === true && row.status === "pass").map(row => row.id));
  const coveragePriorCandidates = preflight.coverageBasis === "live-providers-only" ? null : priorCandidates;
  const coverageRegistry = mediaSearchRegistry(registry);
  const {coverage, binding} = buildProviderCoverageBinding({episode: currentEpisode, plan, priorCandidates: coveragePriorCandidates, planSha256, priorCandidatesSha256, registry: coverageRegistry, liveProviderIds, offlineDryRun: true});
  const currentBatchBinding = buildProviderCoverageBinding({episode: currentEpisode, plan, priorCandidates: coveragePriorCandidates, planSha256, priorCandidatesSha256, registry: coverageRegistry, liveProviderIds: new Set(), offlineDryRun: true});
  const coverageMismatches = coverageBindingMismatchFields(preflight.coverage, binding);
  const currentBatchBindingMatches = coverageBindingMismatchFields(preflight.coverage, currentBatchBinding.binding).length === 0;
  const currentBatchPreflight = preflight.coverageMode === "current-batch" && preflight.priorCandidatesSha256 === priorCandidatesSha256 &&
    currentBatchBindingMatches && Array.isArray(preflight.providers) &&
    preflight.providers.every(row => row.status === "skipped" && row.liveProbe === false && row.coveredByCurrentBatch === true) && currentBatchBinding.coverage.ok;
  const acquisitionPreflight = preflight.coverageMode !== "current-batch" && Array.isArray(preflight.providers) && preflight.providers.length > 0 &&
    preflight.providers.every(row => row.liveProbe === true && row.status === "pass") &&
    (!Array.isArray(preflight.degraded) || preflight.degraded.every(row => row.liveProbe === false && ["fail", "skipped"].includes(row.status) && row.essential === false)) &&
    coverageMismatches.length === 0 && coverage.ok && Date.now() < Date.parse(preflight.expiresAt);
  const preflightDiagnostics = {
    providerRows: Array.isArray(preflight.providers) ? preflight.providers.length : 0,
    allProvidersPassed: Array.isArray(preflight.providers) && preflight.providers.length > 0 && preflight.providers.every(row => row.liveProbe === true && row.status === "pass"),
    degradedRowsAllowed: !Array.isArray(preflight.degraded) || preflight.degraded.every(row => row.liveProbe === false && ["fail", "skipped"].includes(row.status) && row.essential === false),
    bindingMatches: coverageMismatches.length === 0,
    bindingMismatchFields: coverageMismatches,
    coverageOk: coverage.ok,
    unexpired: Date.now() < Date.parse(preflight.expiresAt),
  };
  const authorizationIds = new Set(acquisitionPreflight ? (preflight.providers || []).filter(row => row.liveProbe === true && row.status === "pass").map(row => row.id) : []);
  const env = loadEnv(root);
  const configured = provider => (provider.keys || []).every(key => credential(env, key));
  const degraded = loadDegradedProviderIds(root);
  const relevantCache = new Map();
  const relevantProviders = item => {
    const key = JSON.stringify(item);
    if (relevantCache.has(key)) return relevantCache.get(key);
    const hasValidDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(item.domain || ""));
    const providers = sharedRelevantProviders(item, registry)
      .filter(provider => !degraded.has(provider.id))
      .filter(provider => !acquisitionPreflight || authorizationIds.has(provider.id))
      .filter(provider => provider.id !== FIXTURE_PROVIDER_ID)
      .filter(provider => provider.id !== "brandfetch" || hasValidDomain);
    relevantCache.set(key, providers);
    return providers;
  };
  const skips = [];
  const routing = createS12PoolRouting({registry, acquisitionProviderIds: authorizationIds, configured, relevantProviders, onSkip: row => skips.push(row)});
  const queryCache = new Map();
  const queryJobsForSlot = (provider, slot, pass) => {
    const key = `${provider.id}\0${slot.allocationId || slot.name}\0${slot.mediaType}\0${pass.pass}\0${pass.role}`;
    if (!queryCache.has(key)) queryCache.set(key, routing.queryJobsForSlot(provider, slot, pass));
    return queryCache.get(key);
  };
  const activeApiTiers = apiTiers(root);
  const analysis = analyzeS12PoolPlan({plan, registry, providersFor: routing.providersFor, queryJobsForSlot, isApiSlot: item => activeApiTiers.has(item.tier), buildJobs: buildPoolSearchJobs});
  analysis.routingSkips = summarizeRoutingSkips([...analysis.routingSkips, ...skips]);
  const bindingFailures = [...preflightFreshness.failures];
  if (preflight.planSha256 !== planSha256) bindingFailures.push("planSha256");
  if (preflight.priorCandidatesSha256 !== priorCandidatesSha256) bindingFailures.push("priorCandidatesSha256");
  if (!acquisitionPreflight && !currentBatchPreflight) bindingFailures.push("providerFieldsOrCoverage");
  if (!coverage.ok) bindingFailures.push("collectiveCoverage");
  analysis.preflight = {ok: bindingFailures.length === 0, failures: [...new Set(bindingFailures)], coverageMode: preflight.coverageMode || null, diagnostics: preflightDiagnostics};
  analysis.providerProfiles = profileCount;
  analysis.channel = root;
  analysis.episode = currentEpisode;
  analysis.status = analysis.exceptions.length || analysis.stranded.length || !analysis.preflight.ok ? "fail" : "pass";
  return analysis;
}

export async function runRegisteredChannelDryRuns(engineRoot) {
  const commonDir = execFileSync("git", ["rev-parse", "--git-common-dir"], {cwd: engineRoot, encoding: "utf8", windowsHide: true}).trim();
  const mainCheckout = path.dirname(path.resolve(engineRoot, commonDir));
  const registry = readRegistry(mainCheckout);
  const results = [];
  for (const channel of Object.values(registry.channels).sort((a, b) => a.slug.localeCompare(b.slug))) {
    const registryDirectory = path.dirname(registry.file);
    const configuredRoot = String(channel.root || "");
    const root = path.resolve(configuredRoot ? (path.isAbsolute(configuredRoot) ? configuredRoot : path.join(registryDirectory, configuredRoot)) : path.join(registryDirectory, channel.slug));
    const planFile = path.join(root, "build", "media_plan.json");
    if (!fs.existsSync(planFile)) {
      results.push({status: "skipped", channel: channel.slug, reason: "no media plan"});
      continue;
    }
    const plan = readJson(planFile);
    if (!plan.episode) {
      results.push({status: "fail", channel: channel.slug, exceptions: [{message: "current media plan has no episode identity"}]});
      continue;
    }
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--channel", root, "--episode", String(plan.episode)], {
      cwd: engineRoot, encoding: "utf8", timeout: 60_000, windowsHide: true, shell: false, env: process.env,
    });
    let result;
    try { result = JSON.parse(child.stdout || "{}"); }
    catch { result = {status: "fail", exceptions: [{name: child.error?.name || "Error", message: child.error?.message || child.stderr || "channel dry run returned invalid JSON"}]}; }
    if (child.error && !result.exceptions?.length) result.exceptions = [{name: child.error.name, message: child.error.message}];
    if (child.status !== 0) result.status = "fail";
    results.push({...result, channel: channel.slug});
  }
  return {status: results.some(row => row.status === "fail") ? "fail" : "pass", channels: results};
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  try {
    const args = process.argv.slice(2);
    const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const result = args.includes("--all-current-channels")
      ? await runRegisteredChannelDryRuns(engineRoot)
      : await runS12PlanDryRun({channel: hasFlag(args, "--channel"), episode: hasFlag(args, "--episode")});
    if (!args.includes("--all-current-channels") && !hasFlag(args, "--channel")) throw new Error("--channel <path> is required");
    console.log(JSON.stringify(result, null, 2));
    if (result.status === "fail") process.exitCode = 1;
  } catch (error) {
    console.log(JSON.stringify({
      status: "fail", jobs: 0, jobCounts: [], stranded: [], routingSkips: [],
      preflight: {ok: false, failures: ["planner-exception"]},
      exceptions: [{name: error.name, message: error.message}],
    }));
    process.exitCode = 1;
  }
}
