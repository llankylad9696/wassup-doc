import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveEngineRoot, resolveEnvFile, resolveSkillsRoot} from "./env.mjs";
import {renameWithRetry} from "./files.mjs";
import {computeEngineTreeHash, globPathMatches, loadEngineTreePolicy} from "./engine_tree.mjs";
import {assertValid} from "./schema_check.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const REQUIRED_SKILLS = ["hyperframes", "hyperframes-core", "hyperframes-animation", "hyperframes-keyframes", "hyperframes-creative", "media-use", "hyperframes-cli", "hyperframes-registry"];

function gitPaths(root, args, label) {
  const result = spawnSync("git", args, {cwd: root, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`cannot enumerate ${label}: ${result.error?.message || String(result.stderr || result.status)}`);
  return String(result.stdout || "").split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/"));
}

function hasGitMetadata(directory) {
  try { fs.lstatSync(path.join(directory, ".git")); return true; }
  catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return false; throw error; }
}

function isIgnoredDirectory(root, relative) {
  const result = spawnSync("git", ["check-ignore", "-q", "--", relative], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status === 0) return true;
  if (result.status === 1 && !result.error) return false;
  throw new Error(`cannot classify ignored engine directory ${relative}: ${result.error?.message || String(result.stderr || result.status)}`);
}

export function computeLiveEngineHash(engineRoot) {
  const committed = computeEngineTreeHash(engineRoot, "HEAD");
  const policy = loadEngineTreePolicy(engineRoot);
  const excluded = [...policy.channelOwnedPaths, ...policy.runtimeStatePaths, ...policy.releaseArtifactPaths, ...(policy.directorPaths || [])];
  const isOwned = relative => !excluded.some(pattern => globPathMatches(pattern, relative));
  const paths = new Set();
  const insideNestedRepo = relative => {
    const parts = relative.split("/");
    let current = engineRoot;
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      if (hasGitMetadata(current)) return true;
    }
    return hasGitMetadata(path.join(engineRoot, relative));
  };
  const addFile = relative => {
    if (!isOwned(relative) || insideNestedRepo(relative)) return;
    const file = path.join(engineRoot, relative), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`engine fingerprint refuses non-file path: ${relative}`);
    paths.add(relative);
  };
  const mayContainOwnedFiles = relative => isOwned(relative) || isOwned(`${relative}/.engine-tree-entry`);
  const walkUntrackedDirectory = relative => {
    const directory = path.join(engineRoot, relative), stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || hasGitMetadata(directory) || !mayContainOwnedFiles(relative) || isIgnoredDirectory(engineRoot, relative)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (entry.name === ".git") continue;
      const child = `${relative}/${entry.name}`.replaceAll("\\", "/");
      const absolute = path.join(engineRoot, child);
      if (entry.isDirectory()) walkUntrackedDirectory(child);
      else if (entry.isFile()) addFile(child);
      else if (entry.isSymbolicLink() && isOwned(child)) throw new Error(`engine fingerprint refuses non-file path: ${child}`);
    }
  };

  for (const relative of gitPaths(engineRoot, ["ls-files", "--cached", "-z"], "tracked engine paths")) addFile(relative);
  for (const listed of gitPaths(engineRoot, ["ls-files", "--others", "--exclude-standard", "--directory", "-z"], "untracked engine paths")) {
    const directory = listed.endsWith("/");
    const relative = directory ? listed.slice(0, -1) : listed;
    if (directory) walkUntrackedDirectory(relative);
    else addFile(relative);
  }
  const digest = crypto.createHash("sha256").update(`live-engine-v1\0${committed.hash}\n`);
  for (const relative of [...paths].sort()) {
    const file = path.join(engineRoot, relative);
    const stat = fs.lstatSync(file);
    digest.update(`${relative}\0${stat.mode & 0o111}\0`);
    digest.update(fs.readFileSync(file));
    digest.update("\n");
  }
  return {hash: digest.digest("hex"), committedHash: committed.hash};
}

function environmentNames(root) {
  const names = new Set(Object.keys(process.env).filter(name => /(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(name) && String(process.env[name] || "").trim() && !/^PENDING$/i.test(String(process.env[name]).trim())));
  const envFile = resolveEnvFile(root);
  if (envFile) {
    let stat;
    try { stat = fs.lstatSync(envFile); }
    catch (error) { throw new Error(`configured credential source is unreadable: ${error.message}`); }
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("configured credential source is not a regular file");
    const raw = fs.readFileSync(envFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match || !/(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(match[1])) continue;
      const value = match[2].replace(/^(["'])(.*)\1$/, "$2");
      if (value && !/^PENDING$/i.test(value)) names.add(match[1]);
    }
  }
  return [...names].sort();
}

function skillAndToolVersions(root, engineRoot) {
  const versions = {node: process.version, platform: process.platform, arch: process.arch};
  for (const relative of ["package.json", "package-lock.json"]) {
    const file = path.join(engineRoot, relative);
    if (fs.existsSync(file)) versions[relative] = hash(fs.readFileSync(file));
  }
  const project = readJson(path.join(engineRoot, "package.json"));
  versions.hyperframesPin = project.devDependencies?.hyperframes || project.dependencies?.hyperframes || null;
  const skillRoot = resolveSkillsRoot(root);
  versions.skills = Object.fromEntries(REQUIRED_SKILLS.map(name => {
    const file = path.join(skillRoot, name, "SKILL.md");
    return [name, fs.existsSync(file) ? hash(fs.readFileSync(file)) : null];
  }));
  for (const [name, relative] of [["ffmpeg", "node_modules/ffmpeg-static/package.json"], ["ffprobe", "node_modules/ffprobe-static/package.json"], ["hyperframes", "node_modules/hyperframes/package.json"]]) {
    const file = path.join(engineRoot, relative);
    versions[name] = fs.existsSync(file) ? readJson(file).version || null : null;
  }
  for (const [name, relative] of [["maintenancePolicy", "build/config/maintenance_policy.json"], ["providerRegistry", "build/config/provider_registry.json"], ["providerContracts", "build/config/provider_contracts.json"], ["providerDocsAudit", "build/config/provider_docs_audit.json"], ["diskBudgetPolicy", "build/config/disk_budget.json"], ["engineTreePolicy", "build/config/engine_tree_policy.json"]]) {
    const file = path.join(engineRoot, relative);
    if (!fs.existsSync(file)) throw new Error(`capability fingerprint dependency is unreadable: ${relative}`);
    versions[name] = hash(fs.readFileSync(file));
  }
  return versions;
}

function diskBand(engineRoot) {
  const budget = readJson(path.join(engineRoot, "build/config/disk_budget.json"));
  const stats = fs.statfsSync(engineRoot);
  const free = Math.floor(Number(stats.bavail ?? stats.bfree) * Number(stats.bsize || stats.frsize));
  if (!Number.isFinite(free) || free < 0) throw new Error("disk budget is unreadable");
  const floor = Number(budget.hardFloorBytes);
  if (!Number.isFinite(floor) || floor < 0) throw new Error("disk budget policy is malformed");
  if (free < floor) return "below-floor";
  const extra = free - floor;
  if (extra < 1024 ** 3) return "floor-to-1gib";
  if (extra < 5 * 1024 ** 3) return "1gib-to-5gib";
  if (extra < 20 * 1024 ** 3) return "5gib-to-20gib";
  return "at-least-20gib";
}

const CHANNEL_CONFIGS = [
  "build/intelligence/channel_profile.json", "build/config/narration_profile.json", "build/channel_project.json",
  "production/CHANNEL_PROFILE.md", "production/AUDIENCE_STYLE.md", "production/BRAND_SYSTEM.md",
  "production/FORMAT_DNA.json", "production/SUPERVISOR_POLICY.json",
];

export function capabilityFingerprint({root = process.cwd(), extra = null} = {}) {
  const channelRoot = path.resolve(root), engineRoot = resolveEngineRoot(channelRoot);
  const profileFile = path.join(channelRoot, "build/intelligence/channel_profile.json");
  let profile = null;
  if (fs.existsSync(profileFile)) profile = readJson(profileFile);
  const standards = profile?.channel_standards_file || profile?.channelStandardsFile;
  if (standards) {
    const standardsRelative = path.relative(channelRoot, path.resolve(channelRoot, standards));
    if (!standardsRelative || standardsRelative.startsWith(`..${path.sep}`) || path.isAbsolute(standardsRelative)) throw new Error("channel standards path escapes the channel root");
  }
  const configs = [...CHANNEL_CONFIGS, ...(standards ? [path.relative(channelRoot, path.resolve(channelRoot, standards))] : [])];
  const channelConfigHashes = Object.fromEntries([...new Set(configs)].sort().map(relative => {
    const file = path.join(channelRoot, relative);
    if (!fs.existsSync(file)) {
      if (relative === standards) throw new Error(`configured channel standards are unreadable: ${relative}`);
      return [relative.replaceAll("\\", "/"), null];
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`channel config is not a regular file: ${relative}`);
    return [relative.replaceAll("\\", "/"), hash(fs.readFileSync(file))];
  }));
  const engine = computeLiveEngineHash(engineRoot);
  const identity = {
    schemaVersion: 1,
    engineTreeHash: engine.hash,
    committedEngineTreeHash: engine.committedHash,
    channelConfigHashes,
    credentialNamesPresent: environmentNames(channelRoot),
    skillToolVersions: skillAndToolVersions(channelRoot, engineRoot),
    diskBudgetBand: diskBand(engineRoot),
    extra,
  };
  return {fingerprint: hash(JSON.stringify(identity)), baseFingerprint: hash(JSON.stringify({...identity, extra: null})), identity};
}

export function capabilityLeasePolicy(root = process.cwd()) {
  const file = path.join(root, "build/config/maintenance_policy.json"), policy = readJson(file);
  const lease = policy?.leases;
  if (!lease || lease.schemaVersion !== 1 || !Number.isSafeInteger(lease.capabilityTtlSeconds) || lease.capabilityTtlSeconds < 1 || !Number.isSafeInteger(lease.providerHealthTtlSeconds) || lease.providerHealthTtlSeconds < 1 || !Number.isSafeInteger(lease.maxProviderRetryMs) || lease.maxProviderRetryMs < 1_000) throw new Error("maintenance_policy.json capability lease policy is missing or malformed");
  const schema = readJson(path.join(root, "build/schemas/maintenance_policy.schema.json"));
  assertValid(policy, schema, "maintenance policy");
  return lease;
}

export function capabilityLeasePath(root, kind) {
  if (!/^[a-z][a-z0-9-]{1,80}$/.test(String(kind || ""))) throw new Error("invalid capability lease kind");
  return path.join(root, "build/runtime/maintenance", `${kind}_lease.json`);
}

function assertLeasePathIsLocal(root, file) {
  const base = path.resolve(root), target = path.resolve(file), relative = path.relative(base, target);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("capability lease path escaped its project root");
  const parts = relative.split(path.sep), directories = [base];
  for (let index = 1; index < parts.length; index += 1) directories.push(path.join(base, ...parts.slice(0, index)));
  for (const directory of directories) {
    if (!fs.existsSync(directory)) continue;
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`capability lease path contains an unsafe directory: ${path.relative(base, directory) || "."}`);
  }
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error("capability lease file must not be a symbolic link");
}

export function readCapabilityLease(root, kind, fingerprint, now = new Date()) {
  const file = capabilityLeasePath(root, kind);
  assertLeasePathIsLocal(root, file);
  if (!fs.existsSync(file)) return {status: "missing", file};
  let lease;
  try { lease = readJson(file); }
  catch (error) { throw new Error(`${kind} capability lease is unreadable: ${error.message}`); }
  if (!lease || lease.schemaVersion !== 1 || lease.kind !== kind || !/^[a-f0-9]{64}$/.test(String(lease.fingerprint || "")) || !Number.isFinite(Date.parse(lease.createdAt || "")) || !Number.isFinite(Date.parse(lease.expiresAt || "")) || !lease.result || typeof lease.result !== "object" || Array.isArray(lease.result))
    throw new Error(`${kind} capability lease is malformed; refusing cached result`);
  if (!/^[a-f0-9]{64}$/.test(String(lease.resultSha256 || "")) || hash(JSON.stringify(lease.result)) !== lease.resultSha256) throw new Error(`${kind} capability lease result hash mismatch; refusing cached result`);
  if (!Number.isSafeInteger(lease.ttlSeconds) || lease.ttlSeconds <= 0 || Date.parse(lease.expiresAt) !== Date.parse(lease.createdAt) + lease.ttlSeconds * 1000)
    throw new Error(`${kind} capability lease TTL binding is malformed; refusing cached result`);
  if (kind.startsWith("provider-")) {
    const provider = kind.slice("provider-".length), result = lease.result;
    if (result.provider !== provider || !["pass", "deferred", "fail"].includes(result.outcome) || !Number.isFinite(Date.parse(result.observedAt || "")))
      throw new Error(`${kind} provider lease result is malformed; refusing cached probe`);
    if (result.outcome === "deferred") {
      const eligibleAt = Date.parse(result.eligibleAt || "");
      if (!new Set(["rate-limit", "quota", "transport"]).has(result.deferClass) || !Number.isFinite(eligibleAt) || eligibleAt <= Date.parse(result.observedAt) || Date.parse(lease.expiresAt) < eligibleAt)
        throw new Error(`${kind} provider defer lease is malformed; refusing cached probe`);
    }
  }
  if (lease.fingerprint !== fingerprint) return {status: "fingerprint-changed", file};
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs)) throw new Error(`${kind} capability lease comparison time is invalid`);
  if (Date.parse(lease.expiresAt) <= nowMs || Date.parse(lease.createdAt) > nowMs) return {status: "expired", file};
  return {status: "current", file, lease};
}

export function writeCapabilityLease(root, kind, fingerprint, result, ttlSeconds, now = new Date()) {
  if (!Number.isSafeInteger(Number(ttlSeconds)) || Number(ttlSeconds) <= 0) throw new Error(`${kind} lease TTL policy must be a positive integer`);
  if (!/^[a-f0-9]{64}$/.test(String(fingerprint || ""))) throw new Error(`${kind} lease fingerprint is malformed`);
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error(`${kind} lease result must be an object`);
  const at = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(at.getTime())) throw new Error(`${kind} lease creation time is invalid`);
  const file = capabilityLeasePath(root, kind);
  assertLeasePathIsLocal(root, file);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  assertLeasePathIsLocal(root, file);
  const serializedResult = JSON.stringify(result);
  if (typeof serializedResult !== "string") throw new Error(`${kind} lease result is not serializable`);
  const lease = {schemaVersion: 1, kind, fingerprint, resultSha256: hash(serializedResult), createdAt: at.toISOString(), ttlSeconds: Number(ttlSeconds), expiresAt: new Date(at.getTime() + Number(ttlSeconds) * 1000).toISOString(), result};
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(lease, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
  return lease;
}

export function credentialNameFingerprint(root = process.cwd()) {
  return hash(JSON.stringify(environmentNames(root)));
}

export function getOrProbeCapability({root = process.cwd(), kind, fingerprint, ttlSeconds, probe, now = new Date()} = {}) {
  if (typeof probe !== "function") throw new Error(`${kind} capability probe is missing`);
  if (!Number.isSafeInteger(Number(ttlSeconds)) || Number(ttlSeconds) <= 0) throw new Error(`${kind} lease TTL policy must be a positive integer`);
  const cached = readCapabilityLease(root, kind, fingerprint, now);
  if (cached.status === "current") return {status: "reused", result: structuredClone(cached.lease.result), expiresAt: cached.lease.expiresAt, file: cached.file};
  const result = probe();
  if (result && typeof result.then === "function") throw new Error(`${kind} capability probe must be synchronous`);
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error(`${kind} capability probe returned a malformed result`);
  writeCapabilityLease(root, kind, fingerprint, result, ttlSeconds, now);
  return {status: "probed", result, expiresAt: new Date((now instanceof Date ? now.getTime() : Number(now)) + Number(ttlSeconds) * 1000).toISOString(), file: capabilityLeasePath(root, kind)};
}

export async function getOrProbeProviderLease({root = process.cwd(), provider, fingerprint, ttlSeconds, probe, now = new Date(), probeNow = () => new Date(), maxRetryMs = 15 * 60_000} = {}) {
  const providerId = String(provider || "").toLowerCase(), kind = `provider-${providerId}`;
  if (!/^provider-[a-z0-9-]{2,48}$/.test(kind)) throw new Error("invalid provider lease identity");
  if (typeof probe !== "function") throw new Error(`${kind} probe is missing`);
  if (!Number.isSafeInteger(Number(ttlSeconds)) || Number(ttlSeconds) <= 0) throw new Error(`${kind} provider lease TTL policy must be a positive integer`);
  if (!Number.isSafeInteger(Number(maxRetryMs)) || Number(maxRetryMs) < 1_000) throw new Error(`${kind} provider retry cap must be at least one second`);
  const cache = readCapabilityLease(root, kind, fingerprint, now);
  if (cache.status === "current") {
    const result = structuredClone(cache.lease.result);
    if (result.provider !== providerId || !["pass", "deferred"].includes(result.outcome) || !Number.isFinite(Date.parse(result.observedAt || "")))
      throw new Error(`${kind} provider lease result is malformed; refusing cached probe`);
    if (result.outcome === "deferred" && (!new Set(["rate-limit", "quota", "transport"]).has(result.deferClass) || !Number.isFinite(Date.parse(result.eligibleAt || "")) || Date.parse(result.eligibleAt) <= Date.parse(result.observedAt)))
      throw new Error(`${kind} provider defer lease is malformed; refusing cached probe`);
    const eligibleAt = Date.parse(result.eligibleAt || "");
    if (result.outcome === "deferred" && Number.isFinite(eligibleAt) && eligibleAt > (now instanceof Date ? now.getTime() : Number(now))) return {status: "deferred", result, expiresAt: cache.lease.expiresAt, reused: true};
    if (result.outcome === "pass") return {status: "reused", result, expiresAt: cache.lease.expiresAt, reused: true};
  }
  const probeStartedAt = probeNow();
  const startedAt = probeStartedAt instanceof Date ? probeStartedAt.getTime() : Number(probeStartedAt);
  if (!Number.isFinite(startedAt)) throw new Error(`${kind} provider probe start time is invalid`);
  const observed = await probe();
  if (!observed || typeof observed !== "object" || Array.isArray(observed)) throw new Error(`${kind} probe returned malformed result`);
  const observedTime = probeNow();
  const observedAt = observedTime instanceof Date ? observedTime : new Date(observedTime);
  if (!Number.isFinite(observedAt.getTime()) || observedAt.getTime() < startedAt) throw new Error(`${kind} provider probe response time is invalid`);
  let result;
  if (observed.ok === true) result = {outcome: "pass", provider: providerId, observedAt: observedAt.toISOString(), shape: observed.shape || null};
  else {
    const statusCode = Number(observed.status || observed.errorStatus || 0), textValue = String(observed.error || observed.message || "");
    const rawType = String(observed.deferClass || "").toLowerCase();
    const typed = ["rate-limit", "rate-limited", "provider-rate-limit"].includes(rawType) || statusCode === 429 || /rate.?limit/i.test(textValue)
      ? "rate-limit"
      : ["quota", "quota-exhausted", "provider-quota"].includes(rawType) || /quota|daily|exhaust/i.test(textValue)
        ? "quota"
      : ["transport", "network-transport", "provider-transport"].includes(rawType) || (statusCode >= 500 && statusCode <= 599) || /(?:^|\D)5\d\d(?:\D|$)|timeout|socket|fetch failed|network|econn|terminated/i.test(textValue)
          ? "transport" : "unavailable";
    if (!new Set(["rate-limit", "quota", "transport"]).has(typed)) return {status: "fail", result: observed};
    const retryAfter = Number(observed.retryAfterMs);
    const retryCap = Math.min(Number(maxRetryMs), Number(ttlSeconds) * 1000);
    const retry = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryCap, Math.max(1_000, retryAfter))
      : Math.min(Math.max(1_000, Number(maxRetryMs) || 1_000), Math.max(1_000, Number(ttlSeconds) * 1000));
    result = {outcome: "deferred", provider: providerId, deferClass: typed, observedAt: observedAt.toISOString(), eligibleAt: new Date(observedAt.getTime() + retry).toISOString(), error: textValue.slice(0, 500)};
  }
  const untilEligibility = result.outcome === "deferred"
    ? Math.max(1, Math.ceil((Date.parse(result.eligibleAt) - observedAt.getTime()) / 1000))
    : Number(ttlSeconds);
  writeCapabilityLease(root, kind, fingerprint, result, untilEligibility, observedAt);
  return {status: result.outcome === "pass" ? "probed" : "deferred", result, expiresAt: new Date(observedAt.getTime() + untilEligibility * 1000).toISOString(), reused: false};
}
