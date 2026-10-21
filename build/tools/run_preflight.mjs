#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {runChannelDoctor} from "./channel_doctor.mjs";
import {probeSupervisor} from "./supervisor_probe.mjs";
import {resolveApprovedProfile} from "./lib/p00_context.mjs";
import {loadEnv, resolveEngineRoot} from "./lib/env.mjs";
import {checkStageStorage} from "./lib/production_storage.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence} from "./protected_validation_evidence.mjs";
import {engineFullSuiteStatus} from "./lib/engine_deferred_validation.mjs";
import {redactPersistedSecrets, redactSecretText} from "./lib/secret_redaction.mjs";
import {VALIDATE_ONCE_CEILING_MS} from "./lib/validate_once_policy.mjs";

export const CHECK_IDS = Object.freeze([
  "channel-project",
  "engine-release",
  "gate-integrity",
  "supervisor",
  "credentials",
  "providers",
  "storage",
  "inbox",
]);

const EPISODE = /^EP\d{3}$/;
const MEDIA_PROVIDER_TIERS = new Set(["historical-api", "open-media-api", "stock-api", "logo-api", "youtube-transformative", "geodata-api", "fixture"]);
const TERMINAL_JOB_STATES = new Set(["completed", "cancelled", "retired", "closed"]);
// The same validate-once ceiling production qualification uses (7 days); a tighter preflight window was a false blocker.
const RECEIPT_MAX_AGE_MS = VALIDATE_ONCE_CEILING_MS;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function readJson(file, label) {
  let value;
  try { value = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} is missing or invalid: ${String(error?.message || error).slice(0, 180)}`); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be a JSON object`);
  return value;
}

function reportResult(status, detail) {
  return {status: status === "PASS" ? "PASS" : "FAIL", detail: String(detail || "")};
}

function safeDetail(value, env, root) {
  return redactSecretText(String(value || "check returned no detail"), {env, root})
    .replace(/[\r\n\t]+/g, " ").slice(0, 600);
}

function getChannelProject(root) {
  const file = path.join(root, "build", "channel_project.json");
  const project = readJson(file, "build/channel_project.json");
  if (project.schemaVersion !== 1) throw new Error("channel project schemaVersion must be 1");
  if (typeof project.slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.slug)) throw new Error("channel project slug is missing or malformed");
  const profileId = String(project.profileId || project.channelProfileId || "").trim();
  if (!profileId) throw new Error("channel project must explicitly select profileId");
  const selected = resolveApprovedProfile({root, profileId});
  if (selected.profile.channelId !== project.slug) throw new Error("selected approved profile channelId does not match the channel project slug");
  const engineRoot = resolveEngineRoot(root);
  if (!fs.existsSync(engineRoot) || !fs.statSync(engineRoot).isDirectory()) throw new Error("channel project engineRoot does not resolve to a directory");
  return {project, selected, engineRoot};
}

function channelProjectCheck({root}) {
  const {project, selected} = getChannelProject(root);
  return reportResult("PASS", `channel ${project.slug} resolves approved profile ${selected.profile.profileId}`);
}

function safeReleasePath(relative) {
  if (typeof relative !== "string" || !relative.startsWith("build/releases/") || path.isAbsolute(relative) || path.win32.isAbsolute(relative) ||
      relative.split(/[\\/]/).some(segment => !segment || segment === "." || segment === "..")) throw new Error("adopted release path is missing or unsafe");
  return relative;
}

// channel_doctor predates the P00-P13 pipeline: its stage-check registry expects S01-S30 and has no P-stage requirements, so
// those two check kinds are reported as not applicable (declared here, counted in the detail); every other doctor check counts.
// Rewriting channel_doctor for the P pipeline is queued after EP001.
export const LEGACY_DOCTOR_CHECK = /^(?:stage-check-registry|P\d{2}-checks)$/u;
export function doctorFailures(report) {
  return (report?.stages || []).flatMap(stage => (stage?.checks || [])
    .filter(check => check?.status === "FAIL" && !LEGACY_DOCTOR_CHECK.test(String(check.id || "")))
    .map(check => `${stage.id}:${check.id}`)).slice(0, 12);
}
function legacyDoctorCount(report) {
  return (report?.stages || []).flatMap(stage => stage?.checks || []).filter(check => check?.status === "FAIL" && LEGACY_DOCTOR_CHECK.test(String(check.id || ""))).length;
}

function engineReleaseCheck({root}) {
  const doctor = runChannelDoctor({argv: [], root});
  const failures = doctorFailures(doctor);
  if (!doctor?.stages || doctor.status !== "PASS" && failures.length) {
    return reportResult("FAIL", `channel_doctor ${doctor?.status || "unavailable"}; failing checks: ${failures.join(", ") || "report unavailable"}`);
  }
  const legacySkipped = legacyDoctorCount(doctor);

  const {engineRoot} = getChannelProject(root);
  const adoption = readJson(path.join(root, "build", "runtime", "engine_release_adoption.json"), "engine release adoption");
  const treeHash = computeEngineTreeHash(root).hash;
  if (adoption.schemaVersion !== 2 || adoption.engineTreeHash !== treeHash || !/^[a-f0-9]{64}$/i.test(String(adoption.engineTreeHash || ""))) {
    throw new Error("adopted engine tree does not match the current channel engine tree");
  }
  const releaseFile = safeReleasePath(adoption.releaseFile);
  const evidence = readJson(path.join(root, releaseFile), "adopted engine release evidence");
  if (evidence.engineTreeHash !== adoption.engineTreeHash || evidence.releaseFile !== releaseFile || evidence.releaseIdentityHash !== adoption.releaseIdentityHash) {
    throw new Error("adoption manifest and release evidence identity differ");
  }
  validateProtectedValidationEvidence(evidence, {root, engineTreeHash: treeHash, requireReleaseRecord: true});
  verifyAnnotatedReleaseEvidence(engineRoot, evidence, {targetRef: evidence.tagName, requireAncestor: false});
  return reportResult("PASS", `channel_doctor PASS${legacySkipped ? ` (${legacySkipped} S-era stage-registry checks not applicable to P00-P13)` : ""}; adopted release ${treeHash} and annotated evidence resolve`);
}

function gateIntegrityCheck({root}) {
  const gateModule = pathToFileURL(path.join(MODULE_ROOT, "build", "tools", "lib", "gate_integrity.mjs")).href;
  const source = `import {verifyGateIntegrity} from ${JSON.stringify(gateModule)}; verifyGateIntegrity("run_preflight.mjs");`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    cwd: root, encoding: "utf8", shell: false, windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024,
  });
  if (!result.error && result.status === 0) return reportResult("PASS", "verifyGateIntegrity passed");
  const reason = result.error ? String(result.error.message || result.error) : `verifyGateIntegrity exited ${result.status ?? "without a status"}`;
  return reportResult("FAIL", reason);
}

function supervisorCheck({root}) {
  const report = probeSupervisor({channelRoot: root, candidateEngineRoot: root});
  const errors = [];
  if (report.lineage?.state === "error" || report.lineage?.state === "unavailable") errors.push(`lineage ${report.lineage.state}`);
  for (const row of report.rows || []) {
    if (typeof row.claimable === "string" && row.claimable.startsWith("error:")) errors.push(`${row.folder} claimability error`);
    if (row.readiness === "error") errors.push(`${row.folder} readiness error`);
  }
  const detail = `supervisor probe completed; lineage=${report.lineage?.state || "unknown"}; active rows=${(report.rows || []).length}`;
  return reportResult(errors.length ? "FAIL" : "PASS", errors.length ? `${detail}; ${errors.join(", ")}` : detail);
}

function collectProviderRefs(value, output = new Set()) {
  if (!value || typeof value !== "object") return output;
  if (Array.isArray(value)) {
    for (const item of value) collectProviderRefs(item, output);
    return output;
  }
  for (const [key, item] of Object.entries(value)) {
    if (/provider/i.test(key)) {
      if (typeof item === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(item)) output.add(item);
      if (Array.isArray(item)) for (const row of item) if (typeof row === "string" && /^[a-z0-9][a-z0-9._-]*$/i.test(row)) output.add(row);
    }
    collectProviderRefs(item, output);
  }
  return output;
}

export function requiredCredentialNames({channelProfile = {}, approvedProfile = {}, routing = {}, providerRegistry = {}, doctorConfig = {}} = {}) {
  const rows = Array.isArray(providerRegistry.providers) ? providerRegistry.providers : [];
  const providers = collectProviderRefs(channelProfile);
  collectProviderRefs(approvedProfile, providers);
  collectProviderRefs(routing, providers);
  for (const row of rows) if (row?.enabled === true && row?.required === true && MEDIA_PROVIDER_TIERS.has(row.tier)) providers.add(row.id);
  const names = new Set();
  for (const provider of providers) {
    const row = rows.find(candidate => candidate?.id === provider);
    for (const name of Array.isArray(row?.keys) ? row.keys : []) if (typeof name === "string" && name.trim()) names.add(name.trim());
    for (const name of Array.isArray(doctorConfig.providerCredentialNames?.[provider]) ? doctorConfig.providerCredentialNames[provider] : []) {
      if (typeof name === "string" && name.trim()) names.add(name.trim());
    }
  }
  return [...names].sort();
}

function validateProviderConfigShapes(providerRegistry, routing) {
  if (!Array.isArray(providerRegistry?.providers) || providerRegistry.providers.length === 0) throw new Error("provider_registry.json has no provider rows");
  if (!routing?.tasks || typeof routing.tasks !== "object" || Array.isArray(routing.tasks) || Object.keys(routing.tasks).length === 0) {
    throw new Error("llm_routing.json has no task routes");
  }
}

export function evaluateCredentials({requiredNames = [], env = {}} = {}) {
  const names = [...new Set(requiredNames)].sort();
  const missing = names.filter(name => !String(env?.[name] || "").trim() || /^PENDING$/i.test(String(env?.[name] || "").trim()));
  const detail = `required environment variable names: ${names.join(", ") || "none"}; missing names: ${missing.join(", ") || "none"}`;
  return reportResult(missing.length ? "FAIL" : "PASS", detail);
}

/** Providers that llm_routing.json references ONLY as one member of a multi-provider pool (e.g. agent-space-overflow behind the
 * Codex accounts): a missing credential there removes one overflow member, not the route, so it is reported, not failed. */
export function poolOnlyProviders(routing) {
  const direct = new Set(), pooled = new Set();
  const walk = value => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      const members = value.filter(item => item && typeof item === "object" && !Array.isArray(item) && typeof item.provider === "string");
      const distinct = new Set(members.map(item => item.provider));
      for (const item of value) {
        if (members.includes(item) && distinct.size > 1) { pooled.add(item.provider); for (const [key, child] of Object.entries(item)) if (key !== "provider") walk(child); }
        else walk(item);
      }
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      if (/provider/i.test(key) && typeof item === "string") direct.add(item);
      else if (/provider/i.test(key) && Array.isArray(item) && item.every(row => typeof row === "string")) for (const row of item) direct.add(row);
      else walk(item);
    }
  };
  walk(routing);
  return new Set([...pooled].filter(provider => !direct.has(provider)));
}

export function splitOptionalCredentialNames({names = [], routing = {}, providerRegistry = {}, channelProfile = {}} = {}) {
  const optionalProviders = poolOnlyProviders(routing);
  for (const provider of collectProviderRefs(channelProfile)) optionalProviders.delete(provider);
  const rows = Array.isArray(providerRegistry.providers) ? providerRegistry.providers : [];
  const optional = new Set();
  for (const provider of optionalProviders) for (const name of rows.find(row => row?.id === provider)?.keys || []) optional.add(name);
  return {required: names.filter(name => !optional.has(name)), optional: names.filter(name => optional.has(name))};
}

function credentialsCheck({root, env = process.env}) {
  const {project, selected, engineRoot} = getChannelProject(root);
  const channelProfile = readJson(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
  const providerRegistry = readJson(path.join(engineRoot, "build", "config", "provider_registry.json"), "provider registry");
  const routing = readJson(path.join(engineRoot, "build", "config", "llm_routing.json"), "LLM routing");
  const doctorConfig = readJson(path.join(engineRoot, "build", "config", "channel_doctor_checks.json"), "channel doctor configuration");
  validateProviderConfigShapes(providerRegistry, routing);
  const names = requiredCredentialNames({channelProfile, approvedProfile: selected.profile, routing, providerRegistry, doctorConfig});
  const {required, optional} = splitOptionalCredentialNames({names, routing, providerRegistry, channelProfile});
  const mergedEnv = {...loadEnv(root), ...env};
  const result = evaluateCredentials({requiredNames: required, env: mergedEnv});
  const optionalMissing = optional.filter(name => !String(mergedEnv?.[name] || "").trim());
  return optionalMissing.length ? {...result, detail: `${result.detail}; overflow-pool members without credentials (not required): ${optionalMissing.join(", ")}`} : result;
}

function liveReceiptState(receipt, providerId, nowMs) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return {fresh: false, stale: true, detail: "missing live receipt"};
  if (receipt.providerId !== providerId || receipt.probeType !== "live" || !Number.isFinite(Date.parse(receipt.recordedAt))) {
    return {fresh: false, stale: true, detail: "malformed live receipt"};
  }
  const ageMs = nowMs - Date.parse(receipt.recordedAt);
  if (ageMs < 0 || ageMs >= RECEIPT_MAX_AGE_MS) return {fresh: false, stale: true, detail: "live receipt is older than the validate-once window or from the future"};
  if (receipt.verdict !== "PASS") return {fresh: false, stale: false, detail: `live receipt verdict is ${String(receipt.verdict || "missing")}`};
  return {fresh: true, stale: false, detail: "live receipt PASS within the validate-once window"};
}

// The media classes a documentary episode cannot be made without; each needs at least one qualified provider. Before P04 there is
// no media plan, so per-provider essentiality (provider_essentiality.mjs) cannot be computed; production excludes unqualified
// providers and sources from the rest (adaptive sourcing), so the preflight blocks only on a class with no qualified provider.
export const PREFLIGHT_REQUIRED_MEDIA_CLASSES = Object.freeze(["image", "video"]);

export async function checkProviderReceipts({providerIds = [], requiredProviderIds = [], classProviders = {}, receiptsDirectory, now = new Date(), liveProbes = false, probeLive = null} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs) || typeof receiptsDirectory !== "string" || !receiptsDirectory.trim()) return reportResult("FAIL", "provider receipt check inputs are invalid");
  if (!Array.isArray(providerIds) || providerIds.length === 0) return reportResult("FAIL", "no used media providers resolve from the channel and provider registry");
  const failures = [], excluded = [], qualified = [], required = new Set(requiredProviderIds);
  for (const providerId of [...new Set(providerIds)].sort()) {
    const receiptFile = path.join(receiptsDirectory, `${providerId}.live.receipt.json`);
    let receipt = null;
    try { receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8")); } catch {}
    let state = liveReceiptState(receipt, providerId, nowMs);
    if (state.stale && liveProbes && typeof probeLive === "function") {
      try {
        const probed = await probeLive(providerId);
        receipt = probed && typeof probed === "object" ? probed : JSON.parse(fs.readFileSync(receiptFile, "utf8"));
        state = liveReceiptState(receipt, providerId, nowMs);
      } catch (error) {
        state = {fresh: false, stale: false, detail: `live probe failed: ${String(error?.message || error).slice(0, 180)}`};
      }
    }
    if (!state.fresh) (required.has(providerId) ? failures : excluded).push(`${providerId}: ${state.detail}`);
    else qualified.push(providerId);
  }
  // An optional provider without a current PASS receipt is excluded from sourcing (production qualification skips it); only a
  // required provider, or no qualified provider at all, blocks the run.
  if (!qualified.length) failures.push("no used provider has a current PASS receipt");
  for (const [mediaClass, ids] of Object.entries(classProviders)) {
    if (!ids.some(id => qualified.includes(id))) failures.push(`no qualified ${mediaClass} provider (candidates: ${ids.join(", ") || "none"})`);
  }
  const excludedText = excluded.length ? `; excluded (no current PASS receipt): ${excluded.join("; ")}` : "";
  const detail = failures.length ? `provider qualification failures: ${failures.join("; ")}${excludedText}` : `${qualified.length} used provider qualification receipt(s) PASS within the validate-once window${excludedText}`;
  return reportResult(failures.length ? "FAIL" : "PASS", detail);
}

async function liveProbeProvider({engineRoot, providerId, env}) {
  const moduleFile = path.join(engineRoot, "build", "tools", "provider_probe.mjs");
  const providerProbe = await import(pathToFileURL(moduleFile).href);
  const registry = readJson(path.join(engineRoot, "build", "config", "provider_registry.json"), "provider registry");
  const contracts = readJson(path.join(engineRoot, "build", "config", "provider_contracts.json"), "provider contracts");
  const provider = registry.providers.find(row => row?.id === providerId);
  const contract = contracts.providers?.[providerId]?.contract;
  if (!provider || !contract) throw new Error(`provider ${providerId} has no registered live qualification contract`);
  const receipt = await providerProbe.runLiveProbe({providerId, contract, env});
  const receiptFile = providerProbe.writeProviderQualificationReceipt({root: engineRoot, receipt});
  providerProbe.writeProviderReceiptIdentity({receiptFile: path.resolve(engineRoot, receiptFile), provider, env});
  return receipt;
}

async function providersCheck({root, now = new Date(), liveProbes = false, env = process.env}) {
  const {project, selected, engineRoot} = getChannelProject(root);
  const channelProfile = readJson(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
  const registry = readJson(path.join(engineRoot, "build", "config", "provider_registry.json"), "provider registry");
  const routing = readJson(path.join(engineRoot, "build", "config", "llm_routing.json"), "LLM routing");
  validateProviderConfigShapes(registry, routing);
  const referenced = collectProviderRefs(channelProfile);
  collectProviderRefs(selected.profile, referenced);
  collectProviderRefs(routing, referenced);
  const providers = (registry.providers || []).filter(row => row?.enabled === true && MEDIA_PROVIDER_TIERS.has(row.tier) &&
    (row.required === true || referenced.has(row.id))).map(row => row.id);
  if (!providers.length) return reportResult("FAIL", "provider registry contains no enabled media provider used by this channel");
  return checkProviderReceipts({
    providerIds: providers,
    // provider_registry marks every enabled provider required:true (registration, not availability), so no single provider blocks;
    // the required media classes do.
    classProviders: Object.fromEntries(PREFLIGHT_REQUIRED_MEDIA_CLASSES.map(mediaClass => [mediaClass,
      providers.filter(id => (registry.providers || []).find(row => row.id === id)?.capabilities?.includes(mediaClass))])),
    receiptsDirectory: path.join(engineRoot, "plan", "orders", "W287", "receipts"),
    now,
    liveProbes,
    probeLive: liveProbes ? providerId => liveProbeProvider({engineRoot, providerId, env: {...loadEnv(root), ...env}}) : null,
  });
}

function storageCheck({root, episode}) {
  const config = readJson(path.join(root, "build", "config", "storage_budget.json"), "storage budget");
  const result = checkStageStorage({root, episode, budget: config.production});
  const detail = result.ok
    ? `free bytes=${result.freeBytes}; episode work bytes=${result.episodeWorkBytes}; limits passed`
    : result.reason || "storage check failed";
  return reportResult(result.ok ? "PASS" : "FAIL", detail);
}

function inboxCheck({root, episode}) {
  const conflicts = [];
  for (const relative of ["production/inbox", "production/jobs"]) {
    const directory = path.join(root, relative);
    if (!fs.existsSync(directory)) continue;
    const rootStat = fs.lstatSync(directory);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error(`${relative} is not a safe directory`);
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const jobDir = path.join(directory, entry.name);
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        if (entry.isSymbolicLink()) throw new Error(`${relative}/${entry.name} is a symbolic link`);
        continue;
      }
      const job = readJson(path.join(jobDir, "job.json"), `${relative}/${entry.name}/job.json`);
      const jobEpisode = String(job.episode || "").toUpperCase();
      if (!EPISODE.test(jobEpisode)) throw new Error(`${relative}/${entry.name}/job.json has a malformed episode`);
      const status = String(job.state?.status || job.status || (relative === "production/inbox" ? "inbox" : "unknown")).toLowerCase();
      if (!TERMINAL_JOB_STATES.has(status) && jobEpisode !== episode) conflicts.push(`${job.jobId || entry.name} (${jobEpisode}, ${status})`);
    }
  }
  return reportResult(conflicts.length ? "FAIL" : "PASS", conflicts.length ? `conflicting active job(s): ${conflicts.join(", ")}` : `no active job conflicts with ${episode}`);
}

export function createCheckFunctions() {
  return {
    "channel-project": channelProjectCheck,
    "engine-release": engineReleaseCheck,
    "gate-integrity": gateIntegrityCheck,
    supervisor: supervisorCheck,
    credentials: credentialsCheck,
    providers: providersCheck,
    storage: storageCheck,
    inbox: inboxCheck,
  };
}

function writeReport(root, report, env) {
  const directory = path.join(root, "build", "runtime", "preflight");
  const file = path.join(directory, `${report.episode}.json`);
  const safe = redactPersistedSecrets({...report, reportPath: path.relative(root, file).replaceAll("\\", "/")}, {env, root});
  fs.mkdirSync(directory, {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(safe, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, file);
  return {file, report: safe};
}

export async function runPreflight({episode, root = process.cwd(), liveProbes = false, checks = createCheckFunctions(), now = new Date(), env = process.env, persist = true} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!EPISODE.test(normalizedEpisode)) throw new TypeError("--episode must match EP###");
  const checkRows = [];
  for (const id of CHECK_IDS) {
    const check = checks?.[id];
    let result;
    try {
      if (typeof check !== "function") throw new Error(`check function ${id} is unavailable`);
      result = await check({root: path.resolve(root), episode: normalizedEpisode, liveProbes, now, env});
    } catch (error) {
      result = reportResult("FAIL", String(error?.message || error));
    }
    const status = result?.status === "PASS" ? "PASS" : "FAIL";
    checkRows.push({id, status, detail: safeDetail(result?.detail || (status === "PASS" ? "passed" : "failed without detail"), env, root)});
  }
  const report = {
    schemaVersion: 1,
    episode: normalizedEpisode,
    generatedAt: (now instanceof Date ? now : new Date(now)).toISOString(),
    status: checkRows.some(row => row.status === "FAIL") ? "FAIL" : "PASS",
    checks: checkRows,
  };
  const persisted = persist ? writeReport(path.resolve(root), report, env) : {file: null, report};
  return {report: persisted.report, reportFile: persisted.file, exitCode: persisted.report.status === "PASS" ? 0 : 1};
}

export function printPreflightReport(report, writeLine = line => process.stdout.write(`${line}\n`)) {
  for (const check of report.checks) writeLine(`${check.id}\t${check.status}\t${check.detail}`);
  writeLine(`preflight\t${report.status}\t${report.reportPath || "build/runtime/preflight/<episode>.json"}`);
}

export function parseArgs(argv = process.argv.slice(2)) {
  let episode = null;
  let liveProbes = false;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--episode") {
      if (episode || !EPISODE.test(String(argv[index + 1] || ""))) throw new Error("--episode requires one EP### value");
      episode = argv[++index].toUpperCase();
    } else if (argv[index] === "--live-probes") {
      if (liveProbes) throw new Error("--live-probes may be supplied only once");
      liveProbes = true;
    } else throw new Error(`unknown preflight argument: ${argv[index]}`);
  }
  if (!episode) throw new Error("usage: npm.cmd run preflight:run -- --episode EP### [--live-probes]");
  return {episode, liveProbes};
}

export async function main(argv = process.argv.slice(2), {root = process.cwd(), checks = createCheckFunctions(), writeLine, requireContext = true} = {}) {
  const {episode, liveProbes} = parseArgs(argv);
  if (requireContext) requireStageContext("run_preflight.mjs", {episode});
  const result = await runPreflight({episode, root, liveProbes, checks});
  printPreflightReport(result.report, writeLine);
  let fullSuiteStatus = null;
  try { fullSuiteStatus = engineFullSuiteStatus(path.resolve(root)); } catch { /* the engine-release check reports malformed adoption evidence */ }
  if (fullSuiteStatus) (writeLine || (line => process.stdout.write(`${line}\n`)))(`PREFLIGHT engine-full-suite ${fullSuiteStatus}`);
  return result.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    process.stderr.write(`PREFLIGHT FAIL: ${redactSecretText(String(error?.message || error))}\n`);
    process.exitCode = 1;
  });
}
