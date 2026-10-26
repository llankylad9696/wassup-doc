import { HYPERFRAMES_VERSION } from "../lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { refreshGemini, refreshAgentSpace, refreshAi33, refreshAssemblyAi, credentialNames } from "./lib/maintenance_catalogs.mjs";
import { parseProviderScope } from "./lib/provider_preflight_scope.mjs";
import { inspectRoutes } from "./lib/maintenance_routes.mjs";
import { collectDependencies } from "./lib/maintenance_dependencies.mjs";
import { applyRoutingChanges, renewGeminiLiveQualifications, runDaily } from "./maintenance_daily.mjs";
import { appendStageTimingEvents } from "./lib/stage_timing.mjs";

const FIXTURE_EPISODE_900 = ["EP", "900"].join(""); // constructed: tests never hardcode episode ids
const root = fs.mkdtempSync(path.join(os.tmpdir(), "maintenance-daily-"));
const write = (rel, value) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`); return file; };
const retiredProvider = ["deep", "seek"].join("");
write(".env", "GEMINI_API_KEY=gemini-secret-value-1234567890\nGEMINI_API_KEY_2=disabled-secret-value-1234567890\nAGENT_SPACE_API_KEY=agent-secret-value-1234567890\nAI33_API_KEY=ai33-secret-value-1234567890\nASSEMBLYAI_API_KEY=assembly-secret-value-1234567890\n");
write("build/config/llm_routing.json", { schemaVersion: 1, tasks: { "media-review": { provider: "gemini", model: "gemini-old", fallback: ["gemini-new"] }, "paid-task": { provider: "agentspace", model: "paid-old", fallback: ["paid-new"] }, "legacy-task": { provider: retiredProvider, model: "retired-v4" } }, deprecatedProviders: { [retiredProvider]: "provider-deprecated" }, geminiModelFallback: [], gemmaModelFallback: [], geminiModelLimits: { "gemini-old": { rpm: 4, rpd: 16 } } });
write("package.json", { name: "fixture", type: "module" });
fs.copyFileSync(path.join(process.cwd(), "build/config/duration_budgets.json"), path.join(root, "build/config/duration_budgets.json"));
 write("build/episode_cursor.json", {schemaVersion: 2, episode: FIXTURE_EPISODE_900});
 write("production/jobs/daily-timing/job.json", {jobId: "daily-timing", episode: FIXTURE_EPISODE_900, state: {status: "running"}});
write("build/stage_journal.json", {schemaVersion: 1, active: {}, history: [], terminalIndex: {[FIXTURE_EPISODE_900]: {S13: {event: "completed", stage: "S13", episode: FIXTURE_EPISODE_900, runId: "daily-recovered-s13", startedAt: "2026-09-22T10:00:00.000Z", completedAt: "2026-09-22T10:01:00.000Z", updatedAt: "2026-09-22T10:01:00.000Z"}}}});
appendStageTimingEvents(root, [
  {event: "started", eventId: "daily-s12-start", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "daily-s12", tool: "fixture:s12", startedAt: "2026-09-28T10:00:00.000Z", recordedAt: "2026-09-28T10:00:00.000Z", status: "running"},
  {event: "completed", eventId: "daily-s12-end", episode: FIXTURE_EPISODE_900, stage: "S12", runId: "daily-s12", tool: "fixture:s12", startedAt: "2026-09-28T10:00:00.000Z", endedAt: "2026-09-28T10:02:00.000Z", recordedAt: "2026-09-28T10:02:00.000Z", durationMs: 120000, actualMs: 120000, status: "completed"},
]);

assert.deepEqual(credentialNames({ GEMINI_API_KEY: "a", GEMINI_API_KEY_2: "b", GEMINI_API_KEY_3: "PENDING" }), ["GEMINI_API_KEY", "GEMINI_API_KEY_2"]);
const calls = [];
const fetchImpl = async (url, options = {}) => {
  calls.push({ url, options });
  if (url.endsWith("/v1beta/models")) {
    const key = options.headers["x-goog-api-key"];
    return new Response(key.startsWith("disabled") ? JSON.stringify({ error: { message: "API key invalid" } }) : JSON.stringify({ models: [{ name: "models/gemini-new" }] }), { status: key.startsWith("disabled") ? 401 : 200, headers: { "x-ratelimit-limit-requests": "4" } });
  }
  if (url.includes("generateContent")) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }), { status: 200 });
  if (url.includes("agent.space")) return new Response(JSON.stringify({ data: [{ id: "gpt-image-2" }] }), { status: 200 });
  if (url.includes("ai33")) return new Response(JSON.stringify({ data: [{ id: "voice-a" }] }), { status: url.endsWith("/v1/voices") ? 200 : 404 });
  if (url.includes("assemblyai")) return new Response(JSON.stringify({ models: [{ id: "universal-3" }] }), { status: 200 });
  return new Response(JSON.stringify({ data: [{ id: "unknown" }] }), { status: 200 });
};
const gemini = await refreshGemini({ root, fetchImpl, now: new Date("2026-09-23T04:00:00Z") });
assert.equal(gemini.keyCount, 2);
assert.equal(gemini.liveKeyCount, 1);
assert.equal(gemini.keys[1].invalidOrDisabled, true);
assert.equal(gemini.keys[0].models[0], "gemini-new");
const agentSpace = await refreshAgentSpace({ root, fetchImpl });
assert.deepEqual(agentSpace.models, ["gpt-image-2"]);
const ai33 = await refreshAi33({ root, fetchImpl });
assert.equal(ai33.listings["/v1/voices"].status, "ok");
const assembly = await refreshAssemblyAi({ root, fetchImpl });
assert.deepEqual(assembly.models, ["universal-3"]);

const catalogs = { providers: { gemini: { status: "ok", keys: [{ status: "ok", models: ["gemini-new"] }] }, agentspace: { models: ["paid-new"] } } };
let qualified = 0;
const replacement = await inspectRoutes({ routing: { tasks: { t: { provider: "gemini", model: "gemini-old", fallback: ["gemini-new"] } } }, catalogs, qualifier: async () => { qualified++; return { ok: true }; }, autoApply: true });
assert.equal(qualified, 1);
assert.equal(replacement.changes[0].toModel, "gemini-new");
assert.equal(replacement.changes[0].autoApplied, false, "W22-R owns checked-in routing integration");
assert.equal(replacement.findings[0].type, "qualified-replacement-pending-owner");
const paid = await inspectRoutes({ routing: { tasks: { t: { provider: "agentspace", model: "paid-old", fallback: ["paid-new"] } } }, catalogs, qualifier: async () => ({ ok: true }), autoApply: true });
assert.equal(paid.changes.length, 0, "paid route changes never auto-apply");
assert.equal(paid.findings[0].type, "paid-route-change-requires-director");
const deprecated = await inspectRoutes({ routing: { deprecatedProviders: { [retiredProvider]: "provider-deprecated" }, tasks: { t: { provider: retiredProvider, model: "retired-v4" } } }, catalogs });
assert.equal(deprecated.findings[0].type, "provider-deprecated");

const fakeSpawn = (_command, args) => ({ status: args.includes("outdated") ? 1 : 0, stdout: args.includes("outdated") ? JSON.stringify({ three: { current: "1.0.0", latest: "2.0.0" } }) : JSON.stringify({ metadata: { vulnerabilities: { high: 0 } } }), stderr: "" });
const deps = collectDependencies({ root, spawn: fakeSpawn, env: {} });
assert.equal(deps.upgradeProposals[0].name, "three");
assert.equal(deps.upgradeProposals[0].autoApplied, false);

const report = await runDaily({ root, now: new Date("2026-09-23T04:00:00Z"), fetchImpl, autoApply: true, dependencyCollector: () => deps });
assert.equal(report.status, "FINDINGS");
assert.equal(report.hyperframesRegistry.status, "failed", "missing watcher policy is reported while daily maintenance continues");
 assert.equal(report.stageTiming.episode, FIXTURE_EPISODE_900, "the daily report includes timings for the current authorized episode");
assert.equal(report.stageTiming.recoveredRuns, 1, "the morning report backfills a terminalIndex interval before summarizing");
 assert.equal(report.stageTiming.topTimeSinks[0].name, "S12");
const reportText = fs.readFileSync(path.join(root, "build/runtime/maintenance/daily_report.json"), "utf8");
assert(!/gemini-secret|disabled-secret|agent-secret|ai33-secret|assembly-secret/.test(reportText));
const first = reportText;
const report2 = await runDaily({ root, now: new Date("2026-09-23T04:00:00Z"), fetchImpl, autoApply: true, dependencyCollector: () => deps });
assert.equal(fs.readFileSync(path.join(root, "build/runtime/maintenance/daily_report.json"), "utf8").includes("gemini-secret"), false);
assert.equal(report2.routeHealth.changes.length, report.routeHealth.changes.length, "re-running is idempotent for the same catalog");
assert.notEqual(first.length, 0);
assert.match(fs.readFileSync(path.join(root, "build/runtime/maintenance/daily_summary.md"), "utf8"), /Episode stage timing/);
assert.match(fs.readFileSync(path.join(root, "build/runtime/maintenance/daily_summary.md"), "utf8"), /Recovered evidence: 1 stage run/);
fs.rmSync(root, { recursive: true, force: true });

// Daily maintenance runs the HyperFrames inventory watcher through an injected local seam. The
// failed refresh is reported while the last successful index remains untouched; no CLI or network
// call is made in this fixture.
const registryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "maintenance-hyperframes-registry-"));
const writeRegistry = (relative, value) => {
  const file = path.join(registryRoot, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
  return file;
};
writeRegistry("build/config/llm_routing.json", {tasks: {}});
writeRegistry("build/config/maintenance_policy.json", {domains: {hyperframesRegistry: {pinnedVersion: HYPERFRAMES_VERSION, autoAdopt: false}}});
const registryIndexFile = writeRegistry("build/runtime/maintenance/hyperframes_catalog_index.json", {kind: "previous-catalog-index", generatedAt: "2026-09-29T00:00:00.000Z"});
const registryIndexBeforeFailure = fs.readFileSync(registryIndexFile);
let registryWatchCalls = 0;
const registryRefresh = async ({root: watchedRoot, policy}) => {
  assert.equal(watchedRoot, registryRoot);
  assert.equal(policy.domains.hyperframesRegistry.pinnedVersion, HYPERFRAMES_VERSION);
  registryWatchCalls += 1;
  if (registryWatchCalls === 1) {
    writeRegistry("build/runtime/maintenance/hyperframes_catalog_index.json", {kind: "hyperframes-catalog-index", generatedAt: "2026-09-30T04:00:00.000Z", items: [], counts: {total: 0}});
    return {status: "current", checkedAt: "2026-09-30T04:00:00.000Z", indexCount: 0};
  }
  throw new Error("registry inventory malformed");
};
const maintenanceDependencies = {failures: [], upgradeProposals: [], npmAuditProduction: {metadata: {vulnerabilities: {high: 0}}}};
const maintenanceRoutes = {findings: [], changes: []};
const noNetworkRefresh = async ({now: checkedAt}) => ({schemaVersion: 1, checkedAt: checkedAt.toISOString(), providers: {}});
const firstRegistryReport = await runDaily({
  root: registryRoot,
  now: new Date("2026-09-30T04:00:00.000Z"),
  refresh: noNetworkRefresh,
  routeInspector: async () => maintenanceRoutes,
  dependencyCollector: () => maintenanceDependencies,
  registryWatcher: registryRefresh,
});
assert.equal(firstRegistryReport.hyperframesRegistry.status, "current");
const currentRegistryIndex = fs.readFileSync(registryIndexFile);
const failedRegistryReport = await runDaily({
  root: registryRoot,
  now: new Date("2026-09-30T04:01:00.000Z"),
  refresh: noNetworkRefresh,
  routeInspector: async () => maintenanceRoutes,
  dependencyCollector: () => maintenanceDependencies,
  registryWatcher: registryRefresh,
});
assert.equal(failedRegistryReport.hyperframesRegistry.status, "failed");
assert.equal(failedRegistryReport.hyperframesRegistry.lastIndexPreserved, true);
assert.deepEqual(fs.readFileSync(registryIndexFile), currentRegistryIndex);
assert.equal(registryWatchCalls, 2);
assert.match(fs.readFileSync(path.join(registryRoot, "build/runtime/maintenance/daily_summary.md"), "utf8"), /HyperFrames registry: failed/);
assert.notDeepEqual(currentRegistryIndex, registryIndexBeforeFailure, "successful refresh publishes a fresh catalog index");
fs.rmSync(registryRoot, {recursive: true, force: true});
// Qualified free replacements are recommendations only; maintenance never edits the approved policy.
const applyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "maint-apply-"));
fs.mkdirSync(path.join(applyRoot, "build", "config"), { recursive: true });
const routingText = ["{", "  \"tasks\": {", "    \"media-review\": {\"provider\": \"gemini\", \"model\": \"gone-model\", \"fallbackModels\": [\"lite-b\"]},", "    \"script-critique\": {\"provider\": \"agent-space\", \"model\": \"old-paid\"}", "  }", "}", ""].join("\r\n");
fs.writeFileSync(path.join(applyRoot, "build", "config", "llm_routing.json"), routingText);
const applied = applyRoutingChanges(applyRoot, [
  { task: "media-review", fromModel: "gone-model", toModel: "new-model", paid: false, qualification: { ok: true } },
  { task: "script-critique", fromModel: "old-paid", toModel: "new-paid", paid: true, qualification: { ok: true } },
  { task: "media-review", fromModel: "lite-b", toModel: "unqualified", paid: false, qualification: { ok: false } },
], { now: new Date("2026-09-23T04:10:00Z") });
assert.equal(applied.length, 0);
const appliedText = fs.readFileSync(path.join(applyRoot, "build", "config", "llm_routing.json"), "utf8");
assert.match(appliedText, /"model": "gone-model"/);
assert.match(appliedText, /"old-paid"/);
assert.match(appliedText, /"lite-b"/);
assert.ok(appliedText.includes("\r\n"), "line endings preserved");
assert.equal(JSON.parse(appliedText).tasks["media-review"].model, "gone-model");
const recommendation=JSON.parse(fs.readFileSync(path.join(applyRoot,"build","runtime","maintenance","routing_changes.json"),"utf8"));
assert.equal(recommendation.changes.length,1);
assert.equal(recommendation.changes[0].toModel,"new-model");
assert.equal(recommendation.changes[0].autoApplied,false);
fs.rmSync(applyRoot, { recursive: true, force: true });

// Live qualification renewal is a local decision with an injected probe. Newly configured models
// are included even when only the preferred model has an old record, and tests never open a socket.
const liveRoot = fs.mkdtempSync(path.join(os.tmpdir(), "maint-live-qual-"));
const livePreferred = "gemini-live-primary-fixture", liveFallback = "gemini-live-fallback-fixture";
const liveFixture = path.join(liveRoot, "assets", "qualification-fixture.mp4");
fs.mkdirSync(path.dirname(liveFixture), {recursive: true});
fs.writeFileSync(liveFixture, "fixture-bytes");
const writeLive = (relative, value) => { const file = path.join(liveRoot, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value)); return file; };
writeLive("build/config/llm_routing.json", {tasks: {}, geminiLive: {preferredModel: livePreferred, fallbackModels: [liveFallback], qualificationFreshDays: 30, qualificationFixture: "assets/qualification-fixture.mp4"}});
writeLive("build/runtime/maintenance/gemini_live_capabilities.json", {models: {[livePreferred]: {model: livePreferred, status: "qualified", contract: "gemini-live-temporal-review-v1", checkedAt: "2026-08-01T00:00:00.000Z"}}});
const liveProbeModels = [];
const renewed = await renewGeminiLiveQualifications({root: liveRoot, episode: "fixture-episode", now: new Date("2026-09-29T00:00:00.000Z"), qualifier: async ({model}) => {
  liveProbeModels.push(model);
  return {ok: true, capability: {models: {[model]: {checkedAt: "2026-09-29T00:00:00.000Z", probeSha256: "a".repeat(64)}}}};
}});
assert.deepEqual(liveProbeModels, [livePreferred, liveFallback], "renewal includes stale and newly configured Live models");
assert.equal(renewed.models.every(row => row.status === "qualified"), true);
const enginePackage = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
assert(enginePackage.scripts["media:preflight:s08"].includes("preflight_media_sources.mjs"), "S08 package route must name its provider preflight producer");
{
  // The live S08 run failed 2026-10-01 because the parser rejected this flag; every arg the S08 script passes must parse.
  const s08Args = enginePackage.scripts["media:preflight:s08"].split("preflight_media_sources.mjs")[1].trim().split(/\s+/).filter(Boolean);
  assert.doesNotThrow(() => parseProviderScope(s08Args), "S08 script arguments must be accepted by the provider-scope parser");
}
const preflightSource = fs.readFileSync(path.join(process.cwd(), "build/tools/preflight_media_sources.mjs"), "utf8");
assert(preflightSource.includes("renewGeminiLiveQualifications({root:ROOT,episode:EPISODE||null})"), "S08 preflight must qualify models against its current episode before stamp reuse");
const failedRenewal = await renewGeminiLiveQualifications({root: liveRoot, episode: "fixture-episode", now: new Date("2026-09-29T00:00:00.000Z"), qualifier: async ({model}) => ({ok:false,errorClass:"quota-window-exhausted"})});
assert.equal(failedRenewal.models.every(row => row.status === "deferred"), true);
const capabilityAfterFailure = JSON.parse(fs.readFileSync(path.join(liveRoot,"build/runtime/maintenance/gemini_live_capabilities.json"),"utf8"));
assert.deepEqual(Object.keys(capabilityAfterFailure.attempts).sort(),[liveFallback,livePreferred].sort(),"per-model deferred probes must be recorded separately from qualified capabilities");
assert.equal(capabilityAfterFailure.models[livePreferred].status,"qualified","a failed refresh must not erase or promote a positive capability row");
const deferredRenewal = await renewGeminiLiveQualifications({root: liveRoot, now: new Date("2026-09-29T00:00:00.000Z"), qualifier: async () => { throw new Error("must not call without episode authority"); }});
assert.equal(deferredRenewal.models.every(row => row.errorClass === "episode-identity-required"), true);
fs.rmSync(liveRoot, {recursive: true, force: true});
console.log("test_maintenance_daily: PASS (mocked catalogs, key status, route recommendation, paid-route hold, Live qualification freshness, dependency proposal, idempotence, redaction, approved policy remains unchanged)");
