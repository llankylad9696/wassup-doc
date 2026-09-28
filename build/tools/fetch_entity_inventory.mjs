#!/usr/bin/env node
// ENTITY/BRAND INVENTORY (2026-07-30, Phase 2 of the media-first sourcing plan). Runs a broad,
// per-entity provider search BEFORE/alongside the active channel planner?s per-beat search,
// pooling what is genuinely available for each named brand/topic (build/tools/lib/entity_manifest.mjs
// -- the SAME entity list the active channel planner uses, derived once so the two never drift)
// so fetch_history_media.mjs's per-item search can warm-start from a real inventory instead of
// searching cold for every shot that mentions the same brand.
//
// This does NOT replace fetch_history_media.mjs's per-item search or any gate downstream of it --
// candidates.json, shortlist.json, selections.json all still work exactly as before. This tool only
// writes assets/history/_review/entity_inventory.json, an additive artifact fetch_history_media.mjs
// consults first (see its own header comment for the consult-then-fallback logic).
//
// Query ladder (2026-07-30): each entity searches its literal subject first; if that comes back
// thinner than MIN_CANDIDATES_BEFORE_BROADENING, it automatically re-queries using the entity's own
// broader thematic `context` text (entity_manifest.mjs derives this for every entity from the
// beat's own queryFamilies) -- this is the "baking -> cookies -> cake" broadening the user asked
// for, generalized as "subject, then context" rather than a hand-authored synonym list. Since
// 2026-08-05 every entity also carries a derived `broaderTerms: [...]` ladder (the beat's
// queryFamilies, ~4 rungs per beat instead of the old shared 2), which this tool reads when
// present and falls back to [subject, context] when absent.
//
// Usage: node build/tools/fetch_entity_inventory.mjs [--limit N]
import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./lib/env.mjs";
import { readJson, writeJson, sha256File, timestamp, flagValue } from "./lib/files.mjs";
import { setDefaultUserAgent } from "./lib/http.mjs";
import { searchProvider } from "./lib/provider_clients.mjs";
import { relevantProviders as sharedRelevantProviders, shortQuery } from "./lib/sourcing_policy.mjs";
import { loadDegradedProviderIds } from "./lib/provider_essentiality.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { loadEntities } from "./lib/entity_manifest.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { createPoolCoverageInventory, selectS12Flow } from "./lib/media_pool_adapter.mjs";

const ROOT = process.cwd();
const DOMAIN_STRATEGY = resolveDomainStrategy(ROOT);
const ENTITY_QUERY_POLICY = DOMAIN_STRATEGY.entityQueryPolicy;
verifyGateIntegrity("fetch_entity_inventory.mjs");
autoLogInvocation("fetch_entity_inventory.mjs", process.argv.slice(2));

const args = process.argv.slice(2);
const argValue = name => flagValue(args, name);
const limit = Math.max(12, Math.min(40, Number(argValue("--limit") || 20)));
const MIN_CANDIDATES_BEFORE_BROADENING = 6;

const EPISODE = episodeFrom(ROOT, process.argv.find((arg) => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) throw new Error("fetch_entity_inventory: could not resolve an active episode id");

const planFile = path.join(ROOT, "build", "media_plan.json");
const plan = fs.existsSync(planFile) ? readJson(planFile) : null;
const flowId = plan ? selectS12Flow(plan) : "legacy-per-slot-v1";

const preflightFile = path.join(ROOT, "build", "media_preflight_pass.json");
if (!fs.existsSync(preflightFile)) throw new Error("current full media provider preflight stamp is required");
const preflight = readJson(preflightFile);
const registryFile = path.join(ROOT, "build", "config", "provider_registry.json");
const contractsFile = path.join(ROOT, "build", "config", "provider_contracts.json");
const docsAuditFile = path.join(ROOT, "build", "config", "provider_docs_audit.json");
const preflightExpiresAtMs = Date.parse(preflight.expiresAt);
const legacyPreflightValid = preflight.schemaVersion === 3 && preflight.status === "PASS" && preflight.registrySha256 === sha256File(registryFile) && preflight.contractsSha256 === sha256File(contractsFile) && preflight.providerDocsAuditSha256 === sha256File(docsAuditFile) && Array.isArray(preflight.providers) && !preflight.providers.some((p) => p.liveProbe !== true || p.status !== "pass") && !Number.isNaN(preflightExpiresAtMs) && Date.now() < preflightExpiresAtMs;
const poolPreflightValid = flowId === "pool-first-v1" && plan && preflight.schemaVersion === 4 && preflight.status === "PASS" &&
  preflight.episode === EPISODE && preflight.planSha256 === sha256File(planFile) && preflight.flowId === plan.flowId &&
  preflight.flowIdentitySha256 === plan.flowIdentitySha256 && preflight.sourcePlanSha256 === plan.sourcePlanSha256 &&
  preflight.sourceLedgerSha256 === plan.sourceLedgerSha256 && preflight.coverageEntitiesSha256 === plan.coverageEntitiesSha256 &&
  preflight.registrySha256 === sha256File(registryFile) && preflight.contractsSha256 === sha256File(contractsFile) &&
  preflight.providerDocsAuditSha256 === sha256File(docsAuditFile) && Array.isArray(preflight.providers) &&
  preflight.coverageVerified === true && !Number.isNaN(preflightExpiresAtMs) && Date.now() < preflightExpiresAtMs;
if ((flowId === "legacy-per-slot-v1" && !legacyPreflightValid) || (flowId === "pool-first-v1" && !poolPreflightValid)) {
  throw new Error("media provider preflight is expired, incomplete, or stale for the current registry/contracts/docs audit");
}

const registry = readJson(registryFile);
const env = loadEnv(ROOT);
setDefaultUserAgent(credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (automated media sourcing)");
const degradedProviderIds = loadDegradedProviderIds(ROOT);
function relevantProviders(item) {
  return sharedRelevantProviders(item, registry).filter((provider) => !degradedProviderIds.has(provider.id));
}
function configured(provider) {
  return (provider.keys || []).every((key) => credential(env, key));
}

const SEARCH_CONCURRENCY = 6;
async function runBounded(jobs, worker) {
  const results = new Array(jobs.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(SEARCH_CONCURRENCY, jobs.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= jobs.length) return;
      try { results[index] = { ok: true, value: await worker(jobs[index]) }; }
      catch (error) { results[index] = { ok: false, error }; }
    }
  }));
  return results;
}

// One entity, one mediaType: run every relevant provider once at the given query, return raw
// candidate rows tagged with which query/rung produced them. This is intentionally NOT beat-bound
// -- no mustShow/mustAvoid yet, no fixed literal-match expectation, just "what genuinely exists for
// this brand/topic" so a later, narrower per-beat search (fetch_history_media.mjs) has a warm pool
// to draw from instead of searching cold.
async function searchEntityAtQuery(entity, mediaType, query, rungLabel, providerIdFilter = null) {
  const syntheticItem = { mediaType, name: `${entity.section}-entity-${mediaType}` };
  let providers = relevantProviders(syntheticItem).filter(configured);
  if (providerIdFilter) providers = providers.filter((provider) => providerIdFilter.has(provider.id));
  const jobs = providers.map((provider) => ({ provider, query }));
  const results = await runBounded(jobs, async ({ provider, query }) => ({
    provider: provider.id,
    result: await searchProvider(provider.id, query, { limit, mediaType, env, item: syntheticItem }),
  }));
  const candidates = [];
  for (let i = 0; i < jobs.length; i++) {
    const attempt = results[i];
    if (!attempt.ok) continue;
    const rows = attempt.value?.result?.candidates;
    if (!Array.isArray(rows) || !rows.length) continue;
    for (const row of rows) candidates.push({ ...row, provider: attempt.value.provider, query, rung: rungLabel });
  }
  return candidates;
}

async function buildEntity(entity) {
  const subject = shortQuery(entity.subject, 6);
  const ladder = Array.isArray(entity.broaderTerms) && entity.broaderTerms.length
    ? [entity.subject, entity.context, ...entity.broaderTerms]
    : [entity.subject, entity.context];
  const queryLadder = [];
  const mediaTypes = ["image", "video"];
  const pooled = { image: [], video: [] };
  for (let rungIndex = 0; rungIndex < ladder.length; rungIndex++) {
    const rungText = ladder[rungIndex];
    const rungLabel = rungIndex === 0 ? "literal-subject" : rungIndex === 1 ? "thematic-context" : `broader-${rungIndex + 1}`;
    queryLadder.push({ rung: rungIndex + 1, role: rungLabel, query: rungText });
    let anyThin = false;
    for (const mediaType of mediaTypes) {
      if (pooled[mediaType].length >= MIN_CANDIDATES_BEFORE_BROADENING) continue;
      const rows = await searchEntityAtQuery(entity, mediaType, rungText, rungLabel);
      pooled[mediaType].push(...rows);
      if (pooled[mediaType].length < MIN_CANDIDATES_BEFORE_BROADENING) anyThin = true;
    }
    // The resolved domain strategy owns any specialized per-entity query grammar.
    if (ENTITY_QUERY_POLICY && rungLabel === ENTITY_QUERY_POLICY.rung) {
      const query = String(ENTITY_QUERY_POLICY.queryTemplate || "").replace("{subject}", subject).trim();
      if (!query || !ENTITY_QUERY_POLICY.provider || !ENTITY_QUERY_POLICY.queryRole) throw new Error("domain strategy entityQueryPolicy is incomplete");
      const ytRows = await searchEntityAtQuery(entity, "video", query, ENTITY_QUERY_POLICY.queryRole, new Set([ENTITY_QUERY_POLICY.provider]));
      for (const row of ytRows) row.purpose = ENTITY_QUERY_POLICY.purpose || null;
      pooled.video.push(...ytRows);
    }
    if (!anyThin) break; // every mediaType already has enough -- no need to broaden further
  }
  return {
    section: entity.section,
    subject: entity.subject,
    context: entity.context,
    queryLadder,
    candidateCounts: { image: pooled.image.length, video: pooled.video.length },
    candidates: { image: pooled.image, video: pooled.video },
  };
}

async function run() {
  if (flowId === "pool-first-v1") {
    const out = path.join(ROOT, "assets", "history", "_review", "entity_inventory.json");
    const payload = {...createPoolCoverageInventory(plan), generatedAt: timestamp()};
    writeJson(out, payload);
    console.log(`fetch_entity_inventory: wrote ${Object.keys(payload.entities).length} hash-bound coverage entities for S12; provider acquisition remains in the S12 pool path.`);
    return;
  }
  const entities = {};
  // Derive each episode's entities from its script (see lib/entity_manifest.mjs).
  const manifest = loadEntities({ root: ROOT, episode: EPISODE });
  for (const entity of manifest) {
    // entities is keyed by section (= the beat id), so a duplicate id in beats.json would silently
    // overwrite the earlier beat's whole inventory and fetch_history_media.mjs would warm-start the
    // wrong beat from it. Two beats claiming one id is a data error, not something to resolve here.
    if (Object.prototype.hasOwnProperty.call(entities, entity.section))
      throw new Error(`fetch_entity_inventory: duplicate section/beat id ${JSON.stringify(entity.section)} in the entity manifest -- beat ids must be unique; fix scripts/${EPISODE}/beats.json`);
    entities[entity.section] = await buildEntity(entity);
    const c = entities[entity.section].candidateCounts;
    console.log(`  ${entity.section}: image=${c.image} video=${c.video} (ladder: ${entities[entity.section].queryLadder.map((r) => r.role).join(" -> ")})`);
  }
  const out = path.join(ROOT, "assets", "history", "_review", "entity_inventory.json");
  const payload = { schemaVersion: 1, episode: EPISODE, generatedAt: timestamp(), entities };
  writeJson(out, payload);
  const thin = Object.values(entities).filter((e) => e.candidateCounts.image < MIN_CANDIDATES_BEFORE_BROADENING && e.candidateCounts.video < MIN_CANDIDATES_BEFORE_BROADENING);
  console.log(`\nfetch_entity_inventory: wrote ${Object.keys(entities).length} entities to ${path.relative(ROOT, out)} (${thin.length} still thin after full ladder).`);
}

run().catch((error) => { console.error(`fetch_entity_inventory: ${error.message}`); process.exit(1); });
