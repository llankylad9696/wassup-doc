#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadEnv, credential } from "./lib/env.mjs";
import { refreshCatalogs, writeCatalogSnapshots, redact } from "./lib/maintenance_catalogs.mjs";
import { inspectRoutes } from "./lib/maintenance_routes.mjs";
import { collectDependencies, rankUpgradeProposals } from "./lib/maintenance_dependencies.mjs";
import { inspectRateLimits } from "./lib/maintenance_rate_limits.mjs";
import { runProviderContractWatch } from "./lib/provider_contract_watch.mjs";
import {checkHyperFramesRegistry} from "./lib/hyperframes_registry_watch.mjs";
import { prepareOmniRouteRequest } from "./lib/omniroute_lifecycle.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {backfillStageTimingFromDurableRecords, summarizeStageTiming} from "./lib/stage_timing.mjs";
import {runStaleStateSweep} from "./lib/stale_state.mjs";
import {refreshSkills} from "./lib/maintenance.mjs";
import {writeMaintenanceDigest} from "./lib/maintenance_digest.mjs";
import {runAutoAdopt} from "./lib/maintenance_auto_adopt.mjs";
import {runYoutubePolicyWatch} from "./youtube_policy_watch.mjs";

const ROOT = process.cwd();
const ROUTING_FILE = path.join(ROOT, "build", "config", "llm_routing.json");
const LIVE_CAPABILITY_FILE = path.join("build", "runtime", "maintenance", "gemini_live_capabilities.json");
const LIVE_TEMPORAL_CONTRACT = "gemini-live-temporal-review-v1";
const DAY_MS = 24 * 60 * 60 * 1000;
const text = (value) => String(value ?? "").trim();

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function sha256File(file) {
  try { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); } catch { return null; }
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameWithRetry(tmp, file, {removeSourceOnFailure: true});
}

function activeRender(root) {
  const journal = readJson(path.join(root, "build", "stage_journal.json"), {});
  const active = Object.values(journal?.active || {}).filter((row) => {
    const stage = text(row?.stage || row?.id).toLowerCase();
    const status = text(row?.status).toLowerCase();
    return ["running", "started", "claimed", "active", "in-progress", "in_progress"].includes(status) && /(render|assembly|s2[3-8]|delivery)/i.test(stage);
  });
  return { active: active.length > 0, stages: active.map((row) => ({ stage: row.stage || row.id, status: row.status })) };
}

function loadRouting(root) {
  const routing = readJson(path.join(root, "build", "config", "llm_routing.json"), null);
  if (!routing || typeof routing !== "object" || !routing.tasks) throw new Error("llm_routing.json is missing or invalid");
  return routing;
}

/** Refresh missing, newly configured, or older than 30-day Live model probes. The qualifier is
 * injected in tests and defaults to the existing authority-gated fixture probe in production. */
export async function renewGeminiLiveQualifications({root = ROOT, episode = null, now = new Date(), qualifier = null} = {}) {
  const routing = loadRouting(root);
  const spec = routing.geminiLive || {};
  const models = [...new Set([spec.preferredModel, ...(Array.isArray(spec.fallbackModels) ? spec.fallbackModels : [])].map(value => text(value)).filter(Boolean))];
  if (!models.length) return {status: "not-configured", checkedAt: now.toISOString(), models: []};
  const freshnessDays = Number(spec.qualificationFreshDays);
  if (!Number.isFinite(freshnessDays) || freshnessDays <= 0) return {status: "config-invalid", checkedAt: now.toISOString(), models: [], errorClass: "live-qualification-freshness-invalid"};
  const capabilityFile = path.join(root, LIVE_CAPABILITY_FILE);
  const capability = readJson(capabilityFile, {});
  const fixturePath = path.resolve(root, String(spec.qualificationFixture || ""));
  const runner = qualifier || (async args => {
    const module = await import("./qualify_gemini_live.mjs");
    return module.qualifyGeminiLive(args);
  });
  const rows = [];
  for (const model of models) {
    const prior = capability?.models?.[model];
    const checkedAt = Date.parse(prior?.checkedAt || "");
    const fresh = prior?.status === "qualified" && prior?.model === model && prior?.contract === LIVE_TEMPORAL_CONTRACT
      && Number.isFinite(checkedAt) && checkedAt <= now.getTime() && now.getTime() - checkedAt <= freshnessDays * DAY_MS;
    if (fresh) { rows.push({model, status: "current", checkedAt: prior.checkedAt, probeSha256: prior.probeSha256 || null}); continue; }
    if (!episode || !fs.existsSync(fixturePath)) {
      rows.push({model, status: "deferred", errorClass: !episode ? "episode-identity-required" : "qualification-fixture-missing"});
      continue;
    }
    try {
      const result = await runner({root, episode, videoPath: fixturePath, purpose: "candidate-review", model, now});
      rows.push(result?.ok
        ? {model, status: "qualified", checkedAt: result.capability?.models?.[model]?.checkedAt || now.toISOString(), probeSha256: result.capability?.models?.[model]?.probeSha256 || null}
        : {model, status: "deferred", errorClass: text(result?.errorClass) || "qualification-failed"});
    } catch (error) {
      rows.push({model, status: "deferred", errorClass: text(error?.errorClass) || "qualification-failed"});
    }
  }
  // Keep negative/deferred probe outcomes separate from the positive `models` capabilities.
  // Runtime dispatch reads only qualified rows, while S08/daily maintenance can show exactly
  // which configured model was last checked and why it remains closed.
  try {
    const persisted = readJson(capabilityFile, {}) || {};
    const attempts = {...(persisted.attempts && typeof persisted.attempts === "object" ? persisted.attempts : {})};
    for (const row of rows) {
      if (row.status === "current" || row.status === "qualified") delete attempts[row.model];
      else attempts[row.model] = {model:row.model,status:row.status,errorClass:text(row.errorClass) || "qualification-deferred",checkedAt:now.toISOString()};
    }
    const next = {...persisted,schemaVersion:1,capability:persisted.capability || "gemini-live-temporal-review-v1",generatedBy:persisted.generatedBy || "qualify_gemini_live.mjs",models:persisted.models && typeof persisted.models === "object" ? persisted.models : {}};
    if (Object.keys(attempts).length) next.attempts = attempts;
    else delete next.attempts;
    writeJsonAtomic(capabilityFile,next);
  } catch { /* failed attempt telemetry cannot authorize or block another provider route */ }
  const status = rows.some(row => row.status === "deferred") ? "deferred" : "current";
  return {status, checkedAt: now.toISOString(), freshnessDays, models: rows};
}

function deprecatedReferenceFindings(root) {
  // Deprecation declarations and disabled registry rows are the intended end state; only an ACTIVE
  // use counts: a routed task/fallback, an enabled registry provider, or a free-first tier provider.
  const findings = [];
  const routing = readJson(path.join(root, "build", "config", "llm_routing.json"), {});
  const workerPolicy = readJson(path.join(root, "build", "config", "worker_orchestration.json"), {});
  const retiredMarkers = [
    ...Object.entries(routing.deprecatedProviders || {}).filter(([, status]) => status === "provider-deprecated").map(([provider]) => provider),
    ...(workerPolicy.routing?.deprecatedModelPrefixes || []),
  ].map(value => String(value || "").toLowerCase()).filter(Boolean);
  const isRetired = value => retiredMarkers.some(marker => String(value || "").toLowerCase().includes(marker));
  for (const [task, spec] of Object.entries(routing.tasks || {})) {
    const used = [spec?.provider, spec?.model, ...(spec?.fallbackModels || []), ...(spec?.fallback || [])].map((value) => String(value || ""));
    const hits = used.filter(isRetired);
    if (hits.length) findings.push({ type: "provider-deprecated", severity: "high", path: "build/config/llm_routing.json", task, references: hits, message: "A routed task still uses a deprecated provider/model." });
  }
  const registry = readJson(path.join(root, "build", "config", "provider_registry.json"), {});
  for (const row of Object.values(registry.providers || registry || {})) {
    if (row && typeof row === "object" && isRetired(row.id) && row.enabled !== false) findings.push({ type: "provider-deprecated", severity: "high", path: "build/config/provider_registry.json", provider: row.id, message: "A retired provider is still enabled in the registry." });
  }
  const freeFirst = readJson(path.join(root, "build", "config", "free_first_routing.json"), {});
  for (const tier of freeFirst.tiers || []) {
    if (isRetired(tier?.provider) || isRetired(tier?.model)) findings.push({ type: "provider-deprecated", severity: "high", path: "build/config/free_first_routing.json", tier: tier.id, message: "A free-first tier still routes to a retired provider." });
  }
  return findings;
}

function keySecrets(root) {
  const env = { ...loadEnv(root), ...process.env };
  return Object.keys(env).filter((name) => /(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(name)).map((name) => credential(env, name) || env[name]).filter((value) => value && !/^PENDING$/i.test(String(value)));
}

function qualifyGeminiFactory({ root, catalogs, fetchImpl = globalThis.fetch, timeoutMs = 12000 } = {}) {
  return async ({ model, maxOutputTokens = 8 } = {}) => {
    const snapshot = catalogs?.providers?.gemini;
    const key = (snapshot?.keys || []).find((row) => row.status === "ok" && (row.models || []).includes(model));
    if (!key) return { ok: false, reason: "no healthy Gemini key listed the candidate" };
    const env = { ...loadEnv(root), ...process.env };
    const secret = credential(env, key.keyName);
    const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", signal: controller.signal, headers: { "x-goog-api-key": secret, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with exactly OK." }] }], generationConfig: { maxOutputTokens } }),
      });
      if (!response.ok) return { ok: false, reason: `fixture HTTP ${response.status}` };
      const body = await response.json();
      const answer = body?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
      return answer ? { ok: true } : { ok: false, reason: "fixture returned empty text" };
    } catch (error) { return { ok: false, reason: redact(error?.message || error, [secret]) }; }
    finally { clearTimeout(timer); }
  };
}

function summaryMarkdown(report) {
  const findings = report.findings || [];
  const registry = report.hyperframesRegistry || {};
  const registryCount = Number.isFinite(Number(registry.indexCount)) ? `, ${registry.indexCount} indexed entries` : "";
  const autoAdopt = report.autoAdopt || {};
  const lines = ["# Daily maintenance", "", `- Checked: ${report.checkedAt}`, `- Status: ${report.status}`, `- Catalog providers: ${Object.keys(report.catalogs?.providers || {}).length}`, `- HyperFrames registry: ${registry.status || "unknown"}${registryCount}`, `- Auto-adopt: ${autoAdopt.status || "not-run"}${autoAdopt.branch ? ` (${autoAdopt.branch})` : ""}`, `- Findings: ${findings.length}`, `- Route changes: ${(report.routeHealth?.changes || []).length}`, `- Upgrade proposals: ${(report.dependencies?.upgradeProposals || []).length}`, ""];
  if (report.skipped?.activeRender) lines.push(`Skipped live refresh because an active render was detected: ${report.skipped.stages.map((row) => row.stage).join(", ") || "unknown stage"}.`, "");
  if (report.stageTiming) {
    const top = report.stageTiming.topTimeSinks[0];
      lines.push("## Episode stage timing", "", `- Episode: ${report.stageTiming.episode}`, `- Top time sink: ${top ? `${top.name} (${(top.wallClockMs / 60000).toFixed(1)} min)` : "no timing runs recorded"}`, `- Duration budget alerts: ${report.stageTiming.budgetExceeded.length} (observational; not a failure)`, `- Recovered evidence: ${report.stageTiming.recoveredRuns} stage run(s), ${report.stageTiming.reasoningObservations} reasoning-call observation(s), ${report.stageTiming.revisionRowsWithoutDuration || 0} revision row(s) without duration.`, "");
  }
  if (findings.length) { lines.push("## Findings", ""); for (const finding of findings.slice(0, 25)) lines.push(`- [${finding.severity || "info"}] ${finding.type}: ${finding.message || finding.model || finding.task || "see report"}`); lines.push(""); }
  if (report.autoAdopt?.wouldAdopt || report.autoAdopt?.packages?.length || report.autoAdopt?.registryItems?.length || report.autoAdopt?.remotionItems?.length) {
    lines.push("## Auto-adopt", "");
    for (const row of report.autoAdopt.packages || []) lines.push(`- package ${row.name}: ${row.current} -> ${row.latest}${row.major ? " (major; same gates)" : ""}`);
    for (const row of report.autoAdopt.registryItems || []) lines.push(`- HyperFrames ${row.changeKind}: ${row.type}/${row.name}`);
    for (const row of report.autoAdopt.remotionItems || []) lines.push(`- Remotion ${row.id}: ${row.license}`);
    if (report.autoAdopt.remotionIntake?.status === "intake-not-built") lines.push("- Remotion library intake: intake-not-built");
    lines.push("");
  }
  if (report.dependencies?.upgradeProposals?.length) { lines.push("## Dependency proposals", ""); for (const row of report.dependencies.upgradeProposals.slice(0, 20)) lines.push(`- ${row.name}: ${row.current || "unknown"} -> ${row.latest || row.wanted || "unknown"} (${row.changelog})`); lines.push(""); }
  return `${lines.join("\n")}\n`;
}

function catalogSummary(catalogs) {
  const providers = {};
  for (const [provider, snapshot] of Object.entries(catalogs?.providers || {})) {
    const keys = Array.isArray(snapshot?.keys) ? snapshot.keys.map((key) => ({ keyIndex: key.keyIndex, keyName: key.keyName, keyHash: key.keyHash, status: key.status, modelCount: (key.models || []).length, invalidOrDisabled: key.invalidOrDisabled === true })) : undefined;
    providers[provider] = { status: snapshot?.status || null, httpStatus: snapshot?.httpStatus || null, modelCount: (snapshot?.models || []).length, keyCount: keys?.length, keys, error: snapshot?.error || null };
    if (snapshot?.listings) providers[provider].listings = Object.fromEntries(Object.entries(snapshot.listings).map(([endpoint, row]) => [endpoint, { status: row.status, httpStatus: row.httpStatus, modelCount: (row.models || []).length, error: row.error || null }]));
  }
  return { schemaVersion: 1, checkedAt: catalogs?.checkedAt || null, providers };
}

/**
 * Persist qualified free-route replacement recommendations outside pinned routing policy.
 * Route changes are integrated through the owner-controlled policy path.
 */
export function applyRoutingChanges(root, changes = [], { now = new Date() } = {}) {
  const recommendations = changes.filter(change => !change?.paid && change?.qualification?.ok === true && change.task && change.fromModel && change.toModel)
    .map(change => ({...change, autoApplied:false, recommendedAt:now.toISOString()}));
  if (recommendations.length) writeJsonAtomic(path.join(root,"build","runtime","maintenance","routing_changes.json"), {schemaVersion:1,checkedAt:now.toISOString(),changes:recommendations});
  return [];
}

// W744: the episode run triggers maintenance (autopilot.mjs), so the device may wake offline. An offline pass records
// offline_deferred.json and leaves the last report untouched: unreachable registries must never read as "current" or open
// a burst of false "check failed" orders. The watcher retries 15 minutes later.
async function registryReachable(fetchImpl, timeoutMs = 6000) {
  try { const response = await fetchImpl("https://registry.npmjs.org/-/ping", {method: "GET", signal: AbortSignal.timeout(timeoutMs)}); return response.status > 0; }
  catch { return false; }
}

export async function runDaily({ root = ROOT, now = new Date(), fetchImpl = globalThis.fetch, spawn = undefined, autoApply = true, autoAdoptDryRun = false, autoAdopter = runAutoAdopt, refresh = refreshCatalogs, routeInspector = inspectRoutes, dependencyCollector = collectDependencies, providerWatch = runProviderContractWatch, registryWatcher = checkHyperFramesRegistry, runHyperFrames = undefined, liveQualifier = null, staleSweep = runStaleStateSweep, skillsRefresher = refreshSkills, youtubePolicyWatcher = runYoutubePolicyWatch, youtubePolicyFixturePages = null, onlineCheck = () => registryReachable(fetchImpl) } = {}) {
  const startedAt = Date.now();
  const online = await onlineCheck();
  let youtubePolicyWatch;
  if (online || youtubePolicyFixturePages) {
    try { youtubePolicyWatch = await youtubePolicyWatcher({root, now, fetchImpl, ...(youtubePolicyFixturePages ? {fixturePages: youtubePolicyFixturePages} : {})}); }
    catch (error) { youtubePolicyWatch = {status: "failed", error: redact(error?.message || error, keySecrets(root)).slice(0, 600)}; }
  } else youtubePolicyWatch = {status: "DEFERRED-OFFLINE", checkedAt: now.toISOString()};
  if (!online) {
    const findings = youtubePolicyWatch.status === "failed" ? [{type: "youtube-policy-watch-failed", severity: "high", message: "YouTube policy sources could not be checked; snapshot currency is unknown.", error: youtubePolicyWatch.error}] : [];
    const deferred = {schemaVersion: 1, kind: "maintenance-offline-deferred", checkedAt: now.toISOString(), reason: "registry-unreachable", status: "DEFERRED-OFFLINE", youtubePolicyWatch, findings};
    writeJsonAtomic(path.join(root, "build", "runtime", "maintenance", "offline_deferred.json"), deferred);
    return deferred;
  }
  const channelProject = fs.existsSync(path.join(root, "build", "channel_project.json"));
  if (autoAdoptDryRun && channelProject) {
    const report = {
      schemaVersion: 1, kind: "daily-auto-adopt-dry-run", checkedAt: now.toISOString(), durationMs: Date.now() - startedAt,
      status: "PASS", findings: youtubePolicyWatch.status === "CHANGE_DETECTED" ? [{type: "youtube-policy-change", severity: "medium", message: "A YouTube policy source changed; the maintenance watcher opened a director review order."}] : [], youtubePolicyWatch, autoAdopt: {schemaVersion: 1, status: "engine-owned", dryRun: true, packages: [], registryItems: [], remotionItems: [], remotionIntake: {status: "not-run"}},
      policy: {autoAdoptOnly: true, noWorktreeCreated: true, noPackageInstall: true},
    };
    const maintenanceDir = path.join(root, "build", "runtime", "maintenance");
    writeJsonAtomic(path.join(maintenanceDir, "daily_report.json"), report);
    fs.writeFileSync(path.join(maintenanceDir, "daily_summary.md"), summaryMarkdown(report), "utf8");
    return report;
  }
  if (autoAdoptDryRun) {
    const registryPolicy = readJson(path.join(root, "build", "config", "maintenance_policy.json"), null);
    let hyperframesRegistry;
    try { hyperframesRegistry = await registryWatcher({root, now, policy: registryPolicy, runHyperFrames, persistCatalogIntake: false}); }
    catch (error) { hyperframesRegistry = {status: "failed", error: redact(error?.message || error, keySecrets(root)).slice(0, 600)}; }
    let dependencies;
    try { dependencies = dependencyCollector({root, spawn, env: process.env, secrets: keySecrets(root)}); }
    catch (error) { dependencies = {schemaVersion: 1, checkedAt: now.toISOString(), upgradeProposals: [], failures: [{check: "dependency-discovery", error: redact(error?.message || error, keySecrets(root))}]}; }
    dependencies.upgradeProposals = rankUpgradeProposals(dependencies);
    let autoAdopt;
    try { autoAdopt = await autoAdopter({root, now, policy: registryPolicy, dependencies, hyperframesRegistry, dryRun: true}); }
    catch (error) { autoAdopt = {schemaVersion: 1, checkedAt: now.toISOString(), status: "failed", dryRun: true, failedGate: "auto-adopt-dry-run", error: redact(error?.message || error, keySecrets(root)).slice(0, 1000)}; }
    for (const row of dependencies.upgradeProposals || []) {
      row.autoApplied = false;
      row.autoAdoptStatus = autoAdopt.status === "dry-run" ? "would-adopt" : autoAdopt.status;
    }
    const report = {
      schemaVersion: 1, kind: "daily-auto-adopt-dry-run", checkedAt: now.toISOString(), durationMs: Date.now() - startedAt,
      status: autoAdopt.status === "failed" || youtubePolicyWatch.status === "CHANGE_DETECTED" || youtubePolicyWatch.status === "failed" ? "FINDINGS" : "PASS", findings: [
        ...(autoAdopt.status === "failed" ? [{type: "auto-adopt-failed", severity: "high", message: autoAdopt.error || autoAdopt.failedGate}] : []),
        ...(youtubePolicyWatch.status === "CHANGE_DETECTED" ? [{type: "youtube-policy-change", severity: "medium", message: "A YouTube policy source changed; the maintenance watcher opened a director review order."}] : []),
        ...(youtubePolicyWatch.status === "failed" ? [{type: "youtube-policy-watch-failed", severity: "high", message: "YouTube policy sources could not be checked; snapshot currency is unknown.", error: youtubePolicyWatch.error}] : []),
      ], youtubePolicyWatch,
      hyperframesRegistry, dependencies, autoAdopt, policy: {autoAdoptOnly: true, noWorktreeCreated: true, noPackageInstall: true},
    };
    const maintenanceDir = path.join(root, "build", "runtime", "maintenance");
    writeJsonAtomic(path.join(maintenanceDir, "daily_report.json"), report);
    fs.writeFileSync(path.join(maintenanceDir, "daily_summary.md"), summaryMarkdown(report), "utf8");
    return report;
  }
  const render = activeRender(root);
  const cursor = readJson(path.join(root, "build", "episode_cursor.json"), {}), requestedEpisode = text(cursor?.episode || process.env.EPISODE_ID);
  const currentEpisode = requestedEpisode ? episodeFrom(root, requestedEpisode) : null;
    const timingBackfill = currentEpisode ? backfillStageTimingFromDurableRecords(root, currentEpisode) : null;
    const stageTiming = currentEpisode ? summarizeStageTiming(root, currentEpisode, {nowMs: now.getTime()}) : null;
    if (stageTiming && timingBackfill) stageTiming.revisionRowsWithoutDuration = timingBackfill.revisionsWithoutDuration;
  const routing = loadRouting(root);
  const secrets = keySecrets(root);
  let catalogs = { schemaVersion: 1, checkedAt: now.toISOString(), providers: {} };
  let routeHealth = { schemaVersion: 1, health: [], findings: [], changes: [] };
  let dependencies = { schemaVersion: 1, checkedAt: now.toISOString(), upgradeProposals: [] };
  let autoAdopt = render.active ? {status: "skipped", reason: "active-render", packages: [], registryItems: [], remotionItems: [], remotionIntake: {status: "not-run"}} : {status: "not-run", packages: [], registryItems: [], remotionItems: [], remotionIntake: {status: "not-run"}};
  let rateLimits = { schemaVersion: 1, configuredCount: 0, findings: [] };
  let providerDocsWatch = {status: "skipped", providers: [], degraded: [], reason: "provider contract files unavailable"};
  let hyperframesRegistry = render.active
    ? {status: "skipped", checkedAt: now.toISOString(), reason: "active-render"}
    : {status: "not-run", checkedAt: now.toISOString()};
  let liveQualifications = render.active
    ? {status: "skipped", checkedAt: now.toISOString(), reason: "active-render"}
    : {status: "not-configured", checkedAt: now.toISOString(), models: []};
  const skipped = render.active ? render : null;
  // W744 (2026-10-25: 6 HyperFrames skills outdated and 13 removed upstream went unnoticed for weeks): agent guidance is
  // auto-applied daily (class 1), never deferred to a reader of this report.
  // A channel project resolves the engine skills (it never holds its own tree), so only the engine refreshes them.
  let skillsRefresh = render.active ? {status: "skipped", reason: "active-render"} : channelProject ? {status: "engine-owned"} : {status: "not-run"};
  if (!render.active) {
    if (!channelProject) try { const result = skillsRefresher({root}); skillsRefresh = {status: result.refreshed ? "refreshed" : "current", before: result.before?.summary || null, after: result.after?.summary || null, syncedRoots: result.syncedRoots || []}; }
    catch (error) { skillsRefresh = {status: "failed", error: redact(error?.message || error, secrets).slice(0, 300)}; }
    const registryPolicy = readJson(path.join(root, "build", "config", "maintenance_policy.json"), null);
    const registryIndexPath = path.join(root, "build", "runtime", "maintenance", "hyperframes_catalog_index.json");
    const priorRegistryIndexSha256 = sha256File(registryIndexPath);
    try {
      const result = await registryWatcher({root, now, policy: registryPolicy, runHyperFrames, persistCatalogIntake: false});
      const currentRegistryIndexSha256 = sha256File(registryIndexPath);
      hyperframesRegistry = result && typeof result === "object"
        ? {...result, lastIndexPreserved: priorRegistryIndexSha256 ? currentRegistryIndexSha256 === priorRegistryIndexSha256 : currentRegistryIndexSha256 === null}
        : {status: "failed", checkedAt: now.toISOString(), reason: "invalid-watcher-result", lastIndexPreserved: currentRegistryIndexSha256 === priorRegistryIndexSha256};
    } catch (error) {
      const currentRegistryIndexSha256 = sha256File(registryIndexPath);
      hyperframesRegistry = {
        status: "failed", checkedAt: now.toISOString(), reason: "registry-refresh-failed",
        error: redact(error?.message || error, secrets).slice(0, 600),
        lastIndexPreserved: priorRegistryIndexSha256 ? currentRegistryIndexSha256 === priorRegistryIndexSha256 : currentRegistryIndexSha256 === null,
      };
    }
    liveQualifications = await renewGeminiLiveQualifications({root, episode: currentEpisode, now, qualifier: liveQualifier});
    catalogs = await refresh({ root, now, fetchImpl });
    writeCatalogSnapshots(root, catalogs, writeJsonAtomic);
    const auditFile = path.join(root, "build", "config", "provider_docs_audit.json");
    const contractsFile = path.join(root, "build", "config", "provider_contracts.json");
    if (fs.existsSync(auditFile) && fs.existsSync(contractsFile)) {
      providerDocsWatch = await providerWatch({root, now, fetchImpl, requestJson: undefined, prepareOmniRoute: prepareOmniRouteRequest});
      writeJsonAtomic(path.join(root, "build", "runtime", "maintenance", "provider_docs.json"), {
        schemaVersion: 2, verifiedAt: now.toISOString(), sourceHash: sha256File(auditFile),
        method: "provider-contract-watch", status: providerDocsWatch.status, degraded: providerDocsWatch.degraded || [],
      });
    }
    const qualifier = qualifyGeminiFactory({ root, catalogs, fetchImpl });
    const workerPolicy = readJson(path.join(root, "build", "config", "worker_orchestration.json"), {});
    routeHealth = await routeInspector({ routing, catalogs, qualifier, autoApply, deprecatedModelPrefixes: workerPolicy.routing?.deprecatedModelPrefixes || [] });
    if (autoApply && routeHealth.changes?.length) routeHealth.applied = applyRoutingChanges(root, routeHealth.changes, { now });
    dependencies = dependencyCollector({ root, spawn, env: process.env, secrets });
    dependencies.upgradeProposals = rankUpgradeProposals(dependencies);
    try {
      autoAdopt = channelProject
        ? {status: "engine-owned", packages: [], registryItems: [], remotionItems: [], remotionIntake: {status: "not-run"}}
        : await autoAdopter({root, now, policy: registryPolicy, dependencies, hyperframesRegistry, dryRun: false});
    } catch (error) {
      autoAdopt = {schemaVersion: 1, checkedAt: now.toISOString(), status: "failed", failedGate: "auto-adopt", error: redact(error?.message || error, secrets).slice(0, 1000), packages: [], registryItems: [], remotionItems: [], remotionIntake: {status: "unknown"}};
    }
    const applied = new Set(autoAdopt.status === "pending" ? autoAdopt.autoAppliedPackages || [] : []);
    for (const row of dependencies.upgradeProposals || []) {
      row.autoApplied = applied.has(row.name);
      row.autoAdoptStatus = applied.has(row.name) ? "pending-release" : autoAdopt.status;
    }
    rateLimits = inspectRateLimits({ routing, catalogs });
  }
  // W596: watcher start and channel sync prune lifecycle-owned stores; the full unpruned deep sweep runs here once a day.
  let staleStateFullSweep;
  try { const sweep = staleSweep({root, deep: true, pruneOwnedStores: false, phase: "maintenance-daily-full"}); staleStateFullSweep = {ok: sweep?.ok === true, inspected: sweep?.inspected ?? null, cleaned: sweep?.cleaned ?? null}; }
  catch (error) { staleStateFullSweep = {ok: false, error: redact(error?.message || error, secrets).slice(0, 300)}; }
  const findings = [
    ...(youtubePolicyWatch.status === "CHANGE_DETECTED" ? [{type: "youtube-policy-change", severity: "medium", message: "A YouTube policy source changed; the maintenance watcher opened a director review order."}] : []),
    ...(youtubePolicyWatch.status === "failed" ? [{type: "youtube-policy-watch-failed", severity: "high", message: "YouTube policy sources could not be checked; snapshot currency is unknown.", error: youtubePolicyWatch.error}] : []),
    ...(skipped ? [{ type: "active-render-skip", severity: "info", message: "Daily maintenance was deferred until no render or delivery stage is active." }] : []),
    ...(liveQualifications.status === "deferred" || liveQualifications.status === "config-invalid" ? [{type: "gemini-live-qualification", severity: "medium", message: "One or more configured Gemini Live models need a current fixture qualification before production can use that lane."}] : []),
    ...(hyperframesRegistry.status === "deferred" ? [{type: "hyperframes-registry-deferred", severity: "medium", message: "HyperFrames registry refresh was deferred; the last successful catalog index remains in use."}] : []),
    ...(hyperframesRegistry.status === "failed" ? [{type: "hyperframes-registry-refresh-failed", severity: hyperframesRegistry.lastIndexPreserved ? "medium" : "high", message: hyperframesRegistry.lastIndexPreserved ? "HyperFrames registry refresh failed; the last successful catalog index remains intact." : "HyperFrames registry refresh failed and the prior catalog index was not preserved."}] : []),
    ...(skillsRefresh.status === "failed" ? [{type: "skills-refresh-failed", severity: "high", message: `HyperFrames skills could not be refreshed: ${skillsRefresh.error}`}] : []),
    ...deprecatedReferenceFindings(root),
    ...(dependencies.failures || []).map((failure) => ({ type: "dependency-check-failed", severity: "high", check: failure.check, message: `${failure.check} could not run; dependency currency is unknown, not current.`, error: String(failure.error || "").slice(0, 300) })),
    ...(dependencies.upgradeProposals || []).filter((row) => row.latest && row.current && row.latest !== row.current && !row.autoApplied).map((row) => ({ type: "dependency-outdated", severity: "medium", package: row.name, current: row.current, latest: row.latest, changelog: row.changelog, message: `${row.name} ${row.current} -> ${row.latest} available; auto-adopt status=${row.autoAdoptStatus || autoAdopt.status}.` })),
    ...(autoAdopt.status === "failed" ? [{type: "auto-adopt-failed", severity: "high", message: `Gated auto-adopt failed at ${autoAdopt.failedGate || "unknown gate"}; the prior release remains active.`, error: String(autoAdopt.error || "").slice(0, 500)}] : []),
    ...(providerDocsWatch.degraded || []).map(provider => ({type: "provider-contract-degraded", severity: "high", provider, message: `${provider} provider contract watch degraded the route; preflight must skip it.`})),
    ...(staleStateFullSweep.ok ? [] : [{type: "stale-state-full-sweep-failed", severity: "medium", message: "The daily unpruned stale-state sweep did not complete safely; owned stores were not audited today.", error: staleStateFullSweep.error || null}]),
    ...(routeHealth.findings || []), ...(dependencies.npmAuditProduction?.metadata?.vulnerabilities?.high ? [{ type: "npm-audit-high", severity: "high", message: "Production npm audit reports high vulnerabilities; see dependency evidence." }] : []), ...(rateLimits.findings || []),
  ];
  const report = {
    schemaVersion: 1, kind: "daily-model-api-dependency-maintenance", checkedAt: now.toISOString(), durationMs: Date.now() - startedAt,
    status: findings.length ? "FINDINGS" : "PASS", skipped, catalogs: catalogSummary(catalogs), skillsRefresh, hyperframesRegistry, autoAdopt, providerDocsWatch, youtubePolicyWatch, routeHealth, dependencies, rateLimits, liveQualifications, staleStateFullSweep, findings, stageTiming,
    policy: { readOnlyNetwork: true, freeFixtureOnly: true, paidRouteAutoApply: false, autoApplyFreeReplacement: false, packageInstalls: "isolated-gated-worktree-only" },
  };
  const maintenanceDir = path.join(root, "build", "runtime", "maintenance");
  writeJsonAtomic(path.join(maintenanceDir, "daily_report.json"), report);
  fs.writeFileSync(path.join(maintenanceDir, "daily_summary.md"), summaryMarkdown(report), "utf8");
  // W744 item 2: every non-info finding is tied to one deduplicated order; the digest is what the session guard reads.
  report.digest = writeMaintenanceDigest({root, findings, now, skillsRefresh});
  report.digest.autoAdopt = {
    status: autoAdopt.status,
    branch: autoAdopt.branch || null,
    packageCount: autoAdopt.autoAppliedPackages?.length || 0,
    registryItemCount: autoAdopt.registryItems?.length || 0,
    remotionItemCount: autoAdopt.remotionItems?.length || 0,
  };
  writeJsonAtomic(path.join(root, "build/runtime/maintenance/digest.json"), report.digest);
  fs.appendFileSync(path.join(root, "build/runtime/maintenance/digest.md"), `\n## Gated auto-adopt\n\n- Status: ${autoAdopt.status}${autoAdopt.branch ? ` (${autoAdopt.branch})` : ""}\n- Packages adopted to pending release: ${report.digest.autoAdopt.packageCount}\n- HyperFrames items: ${report.digest.autoAdopt.registryItemCount}\n- Remotion items: ${report.digest.autoAdopt.remotionItemCount}\n`);
  if (routeHealth.changes?.length) writeJsonAtomic(path.join(maintenanceDir, "routing_changes.json"), { schemaVersion: 1, checkedAt: now.toISOString(), changes: routeHealth.changes });
  return report;
}

if (path.basename(process.argv[1] || "") === "maintenance_daily.mjs") {
  const args = new Set(process.argv.slice(2));
  const autoAdoptDryRun = args.has("--auto-adopt-dry-run");
  runDaily({ autoApply: !args.has("--no-apply") && !autoAdoptDryRun, autoAdoptDryRun }).then((report) => {
    console.log(JSON.stringify({ status: report.status, findings: report.findings?.length || 0, skipped: Boolean(report.skipped), autoAdopt: report.autoAdopt || null, digest: report.digest?.counts || null, report: "build/runtime/maintenance/daily_report.json" }));
    process.exitCode = 0;
  }).catch((error) => { console.error(`maintenance_daily: ${redact(error?.stack || error, keySecrets(ROOT))}`); process.exitCode = 1; });
}
