import crypto from "node:crypto";
import fs from "node:fs";
import {builtinModules, createRequire} from "node:module";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import JSON5 from "json5";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";

const DEFAULT_CONFIG = "build/config/remotion_library_intake.json";
const DEFAULT_INDEX = "build/config/remotion_catalog_index.json";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeId = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(value || ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
};

function relativeFile(root, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new TypeError(`unsafe relative path: ${relative}`);
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw new TypeError(`path escapes worktree: ${relative}`);
  return file;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} is missing or malformed (${error.message})`); }
}

function walkSourceFiles(root, {maxFiles = 5000, includeDist = false} = {}) {
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git" || entry.name === "node_modules" || !includeDist && entry.name === "dist" || entry.name === "build" || entry.name === ".next") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|json|css|svg)$/i.test(entry.name)) {
        files.push(file);
        if (files.length > maxFiles) throw new Error("Remotion source exceeds the bounded source-file inventory");
      }
    }
  };
  visit(root);
  return files;
}

function packageRoot(root, packageName) {
  return path.join(root, "node_modules", ...packageName.split("/"));
}

function normalizeRepoUrl(value) {
  const raw = String(value || "").replace(/\.git\/?$/i, "").replace(/\/(?:tree|commit)\/.*$/i, "");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) throw new TypeError("Remotion sources must use an HTTPS GitHub repository URL");
  return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
}

function pinnedRef(value) {
  const ref = String(value || "");
  if (!ref || ref.length > 160 || /[\s\\]|\.\./.test(ref)) throw new TypeError("Remotion source requires one pinned tag or commit ref");
  return ref;
}

function gitSourceRoot({root, source, cacheRoot, offlineFixture, fixtureRoot}) {
  if (offlineFixture) {
    if (!fixtureRoot) throw new TypeError("offline fixture mode requires --fixture-root");
    const fixture = path.resolve(root, fixtureRoot, source.id);
    return fs.existsSync(fixture) ? fixture : null;
  }
  const repoUrl = normalizeRepoUrl(source.repoUrl), ref = pinnedRef(source.pinnedRef);
  const cacheKey = sha256(`${repoUrl}\n${ref}`), destination = path.join(root, ...cacheRoot.split("/"), cacheKey);
  if (fs.existsSync(path.join(destination, ".git"))) {
    const checked = spawnSync("git", ["-c", `safe.directory=${destination}`, "-C", destination, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
    if (checked.status === 0 && String(checked.stdout || "").trim().toLowerCase() === ref.toLowerCase()) return destination;
    const isCommit = /^[a-f0-9]{40}$/i.test(ref);
    if (!isCommit && checked.status === 0) return destination;
  }
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  const temp = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const clone = spawnSync("git", ["-c", "core.longpaths=true", "clone", "--filter=blob:none", "--no-checkout", repoUrl, temp], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (clone.status !== 0) throw Object.assign(new Error(`pinned Remotion source clone failed for ${source.id}`), {code: "REMOTION_SOURCE_FETCH_FAILED"});
  const fetch = spawnSync("git", ["-c", "core.longpaths=true", "-C", temp, "fetch", "--depth=1", "origin", ref], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (fetch.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion ref fetch failed for ${source.id}`), {code: "REMOTION_SOURCE_REF_UNAVAILABLE"});
  }
  const checkout = spawnSync("git", ["-c", "core.longpaths=true", "-C", temp, "checkout", "--detach", "FETCH_HEAD"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (checkout.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion source checkout failed for ${source.id}`), {code: "REMOTION_SOURCE_CHECKOUT_FAILED"});
  }
  const actualRef = String(spawnSync("git", ["-C", temp, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false}).stdout || "").trim();
  if (/^[a-f0-9]{40}$/i.test(ref) && actualRef.toLowerCase() !== ref.toLowerCase()) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`Remotion source resolved a different commit for ${source.id}`), {code: "REMOTION_SOURCE_REF_MISMATCH"});
  }
  if (fs.existsSync(destination)) fs.rmSync(destination, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  fs.renameSync(temp, destination);
  return destination;
}

function licenseGrant(root, id) {
  let config;
  try { config = readJson(path.join(root, "build/config/licence_grants.json"), "licence grant registry"); }
  catch { return null; }
  return (config.grants || []).find(row => row.id === id) || null;
}

function observedLicense(sourceRoot) {
  let pkg = {};
  const pkgFile = path.join(sourceRoot, "package.json");
  if (fs.existsSync(pkgFile)) {
    try { pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8")); } catch { return null; }
  }
  const raw = String(pkg.license || "").trim();
  if (/^MIT-?0$/i.test(raw)) return raw.toUpperCase().replace("MIT0", "MIT-0");
  if (/^MIT$/i.test(raw)) return "MIT";
  for (const candidate of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"]) {
    const file = path.join(sourceRoot, candidate);
    if (!fs.existsSync(file)) continue;
    const head = fs.readFileSync(file, "utf8").slice(0, 2500);
    if (/\bMIT No Attribution\b|SPDX-License-Identifier:\s*MIT-0/i.test(head)) return "MIT-0";
    if (/\bMIT License\b|SPDX-License-Identifier:\s*MIT\b/i.test(head)) return "MIT";
  }
  return raw || null;
}

function verifyLicense(root, source, sourceRoot) {
  if (source.licenseGrantId) {
    const grant = licenseGrant(root, source.licenseGrantId);
    const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
    const official = source.kind === "official-package" || source.kind === "official-resource";
    if (official && grant && fs.existsSync(evidence) && /official Remotion packages/.test(grant.scope || "")) {
      return {verified: true, license: source.declaredLicense, basis: grant.id, evidencePath: source.licenseEvidencePath};
    }
    return {verified: false, reason: "official-remotion-grant-or-evidence-missing"};
  }
  const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
  const actual = sourceRoot ? observedLicense(sourceRoot) : null;
  const declared = String(source.declaredLicense || "").toUpperCase();
  const allowed = declared === "MIT" || declared === "MIT-0";
  if (!allowed) return {verified: false, reason: "declared-license-not-allow-listed"};
  if (!actual || actual.toUpperCase() !== declared) return {verified: false, reason: "pinned-source-license-does-not-match-declaration", actualLicense: actual};
  if (!evidence || !fs.existsSync(evidence) || !String(source.licenseEvidenceUrl || "").startsWith("https://")) return {verified: false, reason: "license-evidence-path-or-url-missing"};
  return {verified: true, license: declared, basis: "verified-pinned-repository-license", evidencePath: source.licenseEvidencePath, evidenceUrl: source.licenseEvidenceUrl};
}

const NPM_DEPENDENCY_GROUPS = ["dependencies", "devDependencies", "optionalDependencies"];
const LOCKED_PACKAGE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const BUN_VERSION = "1.4.3";
// Keep in step with cdnPackageLicense; compound OR expressions are accepted only when every choice is on this same allow-list.
const NPM_PACKAGE_LICENSE_ALLOWLIST = new Set(["MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0", "OFL-1.1", "BSL-1.0", "Zlib", "Unlicense"]);

function allowedLicenseChoices(declaredLicense) {
  const expression = String(declaredLicense || "").trim().replace(/^\((.*)\)$/, "$1");
  const choices = expression.split(/\s+OR\s+/i).map(value => value.trim());
  return choices.length > 1 && choices.every(value => NPM_PACKAGE_LICENSE_ALLOWLIST.has(value)) ? declaredLicense : null;
}

function dependencyEntries(groups, label) {
  const entries = new Map();
  for (const group of NPM_DEPENDENCY_GROUPS) {
    const values = groups?.[group];
    if (values === undefined) continue;
    if (!object(values)) throw Object.assign(new Error(`${label} ${group} must be an object`), {code: "dependency-lockfile-invalid"});
    for (const [name, spec] of Object.entries(values)) {
      if (!name || typeof spec !== "string" || !spec.trim()) throw Object.assign(new Error(`${label} has a malformed direct dependency`), {code: "dependency-lockfile-invalid"});
      if (entries.has(name) && entries.get(name) !== spec) throw Object.assign(new Error(`${label} declares conflicting direct dependency specs`), {code: "dependency-lockfile-invalid"});
      entries.set(name, spec);
    }
  }
  return entries;
}

function sameDependencySpecs(expected, actual) {
  if (expected.size !== actual.size) return false;
  for (const [name, spec] of expected) if (actual.get(name) !== spec) return false;
  return true;
}

function lockedVersionFromDescriptor(name, descriptor) {
  if (typeof descriptor !== "string") return null;
  const marker = descriptor.lastIndexOf("@");
  if (marker <= 0 || descriptor.slice(0, marker) !== name) return null;
  const version = descriptor.slice(marker + 1);
  return LOCKED_PACKAGE_VERSION.test(version) ? version : null;
}

function readDependencyLock(sourceRoot) {
  const manifestFile = path.join(sourceRoot, "package.json");
  if (!fs.existsSync(manifestFile)) throw Object.assign(new Error("pinned source package.json is missing"), {code: "dependency-lockfile-invalid"});
  const manifest = readJson(manifestFile, "pinned source package.json");
  const manifestDependencies = dependencyEntries(manifest, "package.json");
  const bunLock = path.join(sourceRoot, "bun.lock");
  const npmLock = path.join(sourceRoot, "package-lock.json");
  let lockFile, lock, kind, lockedDependencies;
  if (fs.existsSync(bunLock)) {
    lockFile = bunLock;
    kind = "bun.lock";
    try { lock = JSON5.parse(fs.readFileSync(lockFile, "utf8")); }
    catch { throw Object.assign(new Error("bun.lock is missing or malformed"), {code: "dependency-lockfile-invalid"}); }
    if (lock.lockfileVersion !== 1 || !object(lock.workspaces?.[""]) || !object(lock.packages)) {
      throw Object.assign(new Error("bun.lock format is unsupported"), {code: "dependency-lockfile-invalid"});
    }
    lockedDependencies = dependencyEntries(lock.workspaces[""], "bun.lock root workspace");
  } else if (fs.existsSync(npmLock)) {
    lockFile = npmLock;
    kind = "package-lock.json";
    try { lock = readJson(lockFile, "pinned source package-lock.json"); }
    catch { throw Object.assign(new Error("package-lock.json is missing or malformed"), {code: "dependency-lockfile-invalid"}); }
    if (!Number.isInteger(lock.lockfileVersion) || lock.lockfileVersion < 2 || !object(lock.packages?.[""]) || !object(lock.packages)) {
      throw Object.assign(new Error("package-lock.json format is unsupported"), {code: "dependency-lockfile-invalid"});
    }
    lockedDependencies = dependencyEntries(lock.packages[""], "package-lock.json root package");
  } else {
    throw Object.assign(new Error("pinned source has no supported dependency lockfile"), {code: "dependency-lockfile-missing"});
  }
  if (!sameDependencySpecs(manifestDependencies, lockedDependencies)) {
    throw Object.assign(new Error("package.json direct dependencies do not match the selected lockfile"), {code: "dependency-lockfile-invalid"});
  }
  const locked = [];
  for (const [name, spec] of [...manifestDependencies].sort(([left], [right]) => left.localeCompare(right))) {
    let version = null;
    if (kind === "package-lock.json") {
      const entry = lock.packages[`node_modules/${name}`];
      if (object(entry) && !entry.link) version = LOCKED_PACKAGE_VERSION.test(String(entry.version || "")) ? entry.version : null;
    } else {
      const row = lock.packages[name];
      if (Array.isArray(row)) version = lockedVersionFromDescriptor(name, row[0]);
    }
    if (!version) throw Object.assign(new Error(`direct dependency ${name} has no exact registry version in the lockfile`), {code: "dependency-lockfile-invalid"});
    locked.push({name, spec, version});
  }
  return {kind, file: lockFile, sha256: sha256(fs.readFileSync(lockFile)), dependencies: locked};
}

async function defaultFetchJson(url) {
  const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(30_000)});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  return {json: JSON.parse(bytes.toString("utf8")), sha256: sha256(bytes)};
}

function matchingNpmLicenseGrant(grants, dependency, declaredLicense) {
  return grants.find(grant => {
    if (!Array.isArray(grant.npmPackages) || !grant.npmPackages.includes(dependency.name)
        || !grant.licenseId || typeof grant.licenseFieldPattern !== "string") return false;
    if (Object.hasOwn(grant, "npmVersions")
        && (!Array.isArray(grant.npmVersions) || !grant.npmVersions.includes(dependency.version))) return false;
    try { return new RegExp(grant.licenseFieldPattern).test(declaredLicense); }
    catch { return false; }
  }) || null;
}

function unverifiedDependency(dependency, detail = null) {
  return {...dependency, license: null, licenseVerified: false, licenseVerificationPending: false,
    reason: `licence-unverified:${dependency.name}`, ...(detail ? {licenseDecisionDetail: detail} : {})};
}

async function auditDirectDependencyLicenses(root, dependencies, fetchJson) {
  let grants = [];
  try {
    const registry = readJson(path.join(root, "build/config/licence_grants.json"), "licence grant registry");
    if (!Array.isArray(registry.grants)) throw new Error("licence grant rows are missing");
    grants = registry.grants;
  } catch {
      return dependencies.map(row => ({...unverifiedDependency(row, "licence-grant-registry-unavailable"), declaredLicense: null, licenseEvidence: null}));
  }
  const metadata = new Map();
  const results = new Array(dependencies.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < dependencies.length) {
      const index = cursor++;
      const dependency = dependencies[index];
      const registryUrl = `https://registry.npmjs.org/${dependency.name}/${dependency.version}`;
      const cachedFetchJson = async url => {
        const response = await fetchJson(url);
        if (response && typeof response === "object") metadata.set(url, response);
        return response;
      };
      let record;
      try { record = await cachedFetchJson(registryUrl); }
      catch { record = null; }
      if (record?.json?.name !== dependency.name || record?.json?.version !== dependency.version) {
        results[index] = {...unverifiedDependency(dependency, "npm-registry-metadata-mismatch"), declaredLicense: null, licenseEvidence: null};
        continue;
      }
      const packageLicense = record?.json?.license;
      const declaredLicense = String(typeof packageLicense === "string" ? packageLicense : packageLicense?.type || "").trim() || null;
      const licenseEvidenceBase = record?.sha256
        ? `${registryUrl}#license=${encodeURIComponent(declaredLicense || "")}#sha256=${record.sha256}` : null;
      const allowlisted = declaredLicense && (NPM_PACKAGE_LICENSE_ALLOWLIST.has(declaredLicense) || allowedLicenseChoices(declaredLicense));
      const grant = !allowlisted && declaredLicense ? matchingNpmLicenseGrant(grants, dependency, declaredLicense) : null;
      if (allowlisted) {
        results[index] = {...dependency, declaredLicense, license: declaredLicense, licenseVerified: true,
          licenseEvidence: licenseEvidenceBase, licenseGrantId: null, licenseVerificationPending: false};
      } else if (grant) {
        const expectedTextHash = grant.licenseTextSha256 || null;
        if (expectedTextHash && !/^[a-f0-9]{64}$/i.test(expectedTextHash)) {
          results[index] = {...unverifiedDependency(dependency, "licence-grant-text-hash-invalid"), declaredLicense,
            licenseEvidence: licenseEvidenceBase, licenseGrantId: grant.id};
          continue;
        }
        results[index] = {...dependency, declaredLicense, license: grant.licenseId,
          licenseVerified: !expectedTextHash, licenseEvidence: licenseEvidenceBase ? `${licenseEvidenceBase}#grant=${grant.id}` : null,
          licenseGrantId: grant.id, ...(expectedTextHash ? {licenseTextExpectedSha256: expectedTextHash, licenseVerificationPending: true} : {licenseVerificationPending: false})};
      } else {
        results[index] = {...unverifiedDependency(dependency, "no-exact-package-license-allowance"), declaredLicense,
          licenseEvidence: licenseEvidenceBase};
      }
    }
  };
  await Promise.all(Array.from({length: Math.min(8, dependencies.length)}, () => worker()));
  return results;
}

function verifyInstalledDependencyLicenses(sourceRoot, dependencies) {
  return dependencies.map(dependency => {
    if (!dependency.licenseVerified && !dependency.licenseVerificationPending) return dependency;
    const installedRoot = packageRoot(sourceRoot, dependency.name);
    const manifestFile = path.join(installedRoot, "package.json");
    if (!fs.existsSync(manifestFile)) return unverifiedDependency(dependency, "installed-package-manifest-missing");
    let installedPackage;
    try { installedPackage = readJson(manifestFile, `${dependency.name} installed package`); }
    catch { return unverifiedDependency(dependency, "installed-package-manifest-malformed"); }
    if (installedPackage.version !== dependency.version) return unverifiedDependency(dependency, "installed-package-version-mismatch");
    if (dependency.licenseGrantId && dependency.licenseTextExpectedSha256) {
      const candidates = ["LICENSE", "LICENSE.md", "LICENSE.txt"].map(name => ({name, file: path.join(installedRoot, name)}))
        .filter(row => {
          try { const stat = fs.lstatSync(row.file); return stat.isFile() && !stat.isSymbolicLink(); }
          catch { return false; }
        });
      if (!candidates.length) return unverifiedDependency({...dependency, licenseTextEvidence: null}, "installed-license-text-missing");
      const evidence = candidates.map(row => ({...row, sha256: sha256(fs.readFileSync(row.file))}));
      const match = evidence.find(row => row.sha256.toLowerCase() === dependency.licenseTextExpectedSha256.toLowerCase());
      if (!match) return unverifiedDependency({...dependency,
        licenseTextEvidence: evidence.map(row => `${row.name}#sha256=${row.sha256}`)}, "installed-license-text-hash-mismatch");
      const {licenseVerificationPending, ...verified} = dependency;
      return {...verified, licenseVerified: true, licenseTextEvidence: `${match.name}#sha256=${match.sha256}`};
    }
    const {licenseVerificationPending, ...verified} = dependency;
    return {...verified, licenseVerified: true};
  });
}

function engineCheckoutRoot(root) {
  const gitPath = path.join(root, ".git");
  try {
    if (fs.statSync(gitPath).isDirectory()) return root;
    const match = fs.readFileSync(gitPath, "utf8").match(/^gitdir:\s*(.+)\s*$/m);
    if (!match) return root;
    const gitDir = path.resolve(root, match[1]);
    const commonFile = path.join(gitDir, "commondir");
    const commonDir = fs.existsSync(commonFile) ? path.resolve(gitDir, fs.readFileSync(commonFile, "utf8").trim()) : gitDir;
    return path.dirname(commonDir);
  } catch { return root; }
}

function resolvePinnedBun(root, bunPath) {
  if (bunPath !== undefined) return typeof bunPath === "string" && fs.existsSync(bunPath) ? path.resolve(bunPath) : null;
  const relative = path.join("build", "runtime", "tools", "bun", "node_modules", "@oven", "bun-windows-x64", "bin", "bun.exe");
  for (const checkout of [...new Set([root, engineCheckoutRoot(root)])]) {
    const candidate = path.join(checkout, relative);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveNpmCli() {
  const candidates = [];
  if (process.env.npm_execpath && /\.m?js$/i.test(process.env.npm_execpath)) candidates.push(process.env.npm_execpath);
  const nodeDirectory = path.dirname(process.execPath);
  candidates.push(path.join(nodeDirectory, "node_modules", "npm", "bin", "npm-cli.js"));
  candidates.push(path.resolve(nodeDirectory, "../lib/node_modules/npm/bin/npm-cli.js"));
  for (const candidate of candidates) if (fs.existsSync(candidate)) return path.resolve(candidate);
  return null;
}

function installedTreeSize(directory) {
  if (!fs.existsSync(directory)) return 0;
  let bytes = 0;
  const visit = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      const file = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) bytes += fs.statSync(file).size;
    }
  };
  visit(directory);
  return bytes;
}

export async function prepareRemotionSourceDependencies({
  root = process.cwd(), source, sourceRoot, bunPath, spawn = spawnSync, fetchJson = defaultFetchJson,
  installStateRoot = path.join(root, "build/runtime/remotion_dependency_installs"),
} = {}) {
  let lock;
  try { lock = readDependencyLock(sourceRoot); }
  catch (error) {
    return {status: "excluded", reasonCode: error.code || "dependency-lockfile-invalid", reason: error.message,
      record: {sourceId: source?.id, status: "excluded", reasonCode: error.code || "dependency-lockfile-invalid"}};
  }
  const directDependencies = await auditDirectDependencyLicenses(root, lock.dependencies, fetchJson);
  const installer = lock.kind === "bun.lock" ? "bun" : "npm";
  const installIdentity = sha256(`${String(source?.repoUrl || source?.id || "") }\n${String(source?.pinnedRef || "")}`);
  const stateFile = path.join(installStateRoot, `${installIdentity}.json`);
  const baseRecord = {sourceId: source?.id || null, lockfileKind: lock.kind, lockfileSha256: lock.sha256,
    directDependencies, installer, installerVersion: null, installedSizeBytes: 0, reused: false};
  let executable, versionArgs, installArgs, runtimeVersion;
  if (installer === "bun") {
    executable = resolvePinnedBun(root, bunPath);
    if (!executable) return {status: "excluded", reasonCode: "requires-bun-runtime", reason: "requires-bun-runtime",
      record: {...baseRecord, status: "excluded", reasonCode: "requires-bun-runtime"}};
    versionArgs = ["--version"];
    installArgs = ["install", "--frozen-lockfile", "--ignore-scripts"];
    const version = spawn(executable, versionArgs, {cwd: sourceRoot, encoding: "utf8", windowsHide: true, shell: false, timeout: 30_000});
    runtimeVersion = String(version?.stdout || "").trim();
    if (version?.status !== 0 || runtimeVersion !== BUN_VERSION) {
      return {status: "excluded", reasonCode: "requires-bun-runtime", reason: `requires-bun-runtime:pinned Bun ${BUN_VERSION}`,
        record: {...baseRecord, status: "excluded", reasonCode: "requires-bun-runtime", observedInstallerVersion: runtimeVersion || null}};
    }
  } else {
    const npmCli = resolveNpmCli();
    if (!npmCli) return {status: "excluded", reasonCode: "requires-npm-runtime", reason: "requires-npm-runtime",
      record: {...baseRecord, status: "excluded", reasonCode: "requires-npm-runtime"}};
    executable = process.execPath;
    versionArgs = [npmCli, "--version"];
    installArgs = [npmCli, "ci", "--ignore-scripts"];
    const version = spawn(executable, versionArgs, {cwd: sourceRoot, encoding: "utf8", windowsHide: true, shell: false, timeout: 30_000});
    runtimeVersion = String(version?.stdout || "").trim();
    if (version?.status !== 0 || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(runtimeVersion)) {
      return {status: "excluded", reasonCode: "requires-npm-runtime", reason: "requires-npm-runtime",
        record: {...baseRecord, status: "excluded", reasonCode: "requires-npm-runtime"}};
    }
  }
  const nodeModules = path.join(sourceRoot, "node_modules");
  if (fs.existsSync(nodeModules) && fs.existsSync(stateFile)) {
    try {
      const prior = readJson(stateFile, "Remotion dependency install state");
      if (prior.lockfileSha256 === lock.sha256 && prior.installer === installer && prior.installerVersion === runtimeVersion) {
        const installedDependencies = verifyInstalledDependencyLicenses(sourceRoot, directDependencies);
        const installedSizeBytes = installedTreeSize(nodeModules);
        const record = {...baseRecord, directDependencies: installedDependencies, status: "installed",
          installerVersion: runtimeVersion, installedSizeBytes, reused: true};
        return {status: "ready", dependencyInstall: {lockfileKind: lock.kind, lockfileSha256: lock.sha256,
          installer, installerVersion: runtimeVersion, installedSizeBytes, reused: true, directDependencies: installedDependencies}, record};
      }
    } catch { /* A missing or malformed reuse marker is repaired by a fresh locked install. */ }
  }
  const install = spawn(executable, installArgs, {cwd: sourceRoot, encoding: "utf8", windowsHide: true, shell: false, timeout: 1_200_000});
  if (install?.status !== 0 || install?.error) {
    return {status: "excluded", reasonCode: "dependency-install-failed", reason: `dependency-install-failed:${installer}`,
      record: {...baseRecord, status: "excluded", reasonCode: "dependency-install-failed", installerVersion: runtimeVersion}};
  }
  if (sha256(fs.readFileSync(lock.file)) !== lock.sha256 || !fs.existsSync(nodeModules)) {
    return {status: "excluded", reasonCode: "dependency-install-failed", reason: `dependency-install-failed:${installer}-lock-or-output-check`,
      record: {...baseRecord, status: "excluded", reasonCode: "dependency-install-failed", installerVersion: runtimeVersion}};
  }
  const installedSizeBytes = installedTreeSize(nodeModules);
  const installedDependencies = verifyInstalledDependencyLicenses(sourceRoot, directDependencies);
  const record = {...baseRecord, directDependencies: installedDependencies, status: "installed", installerVersion: runtimeVersion,
    installedSizeBytes, reused: false};
  atomicJson(stateFile, {schemaVersion: 1, sourceId: source?.id || null, lockfileSha256: lock.sha256,
    installer, installerVersion: runtimeVersion, installedSizeBytes, directDependencies: installedDependencies});
  return {status: "ready", dependencyInstall: {lockfileKind: lock.kind, lockfileSha256: lock.sha256,
    installer, installerVersion: runtimeVersion, installedSizeBytes, directDependencies: installedDependencies}, record};
}

function hashSourceFiles(sourceRoot, files) {
  const base = path.resolve(sourceRoot);
  return files.map(file => ({path: path.relative(base, file).replaceAll("\\", "/"), sha256: sha256(fs.readFileSync(file))}));
}

function readBalanced(source, start, opening = "{", closing = "}") {
  if (source[start] !== opening) return null;
  let depth = 0, quote = null, escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
    if (char === opening) depth++;
    else if (char === closing) { depth--; if (depth === 0) return source.slice(start, index + 1); }
  }
  return null;
}

function parseLiteral(source) {
  const value = String(source || "").trim();
  if (!value) return undefined;
  if (value[0] === "{") {
    const body = value.slice(1, -1), result = {};
    let cursor = 0;
    while (cursor < body.length) {
      while (/[\s,]/.test(body[cursor] || "")) cursor++;
      if (cursor >= body.length) break;
      const match = body.slice(cursor).match(/^(?:([A-Za-z_$][\w$]*)|"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')\s*:/);
      if (!match) return undefined;
      const key = match[1] || match[2] || match[3];
      cursor += match[0].length;
      const start = cursor;
      let braces = 0, brackets = 0, quote = null, escaped = false;
      for (; cursor < body.length; cursor++) {
        const char = body[cursor];
        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
          continue;
        }
        if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
        if (char === "{") braces++;
        else if (char === "}") braces--;
        else if (char === "[") brackets++;
        else if (char === "]") brackets--;
        else if (char === "," && braces === 0 && brackets === 0) break;
      }
      const parsed = parseLiteral(body.slice(start, cursor));
      if (parsed === undefined) return undefined;
      result[key] = parsed;
      if (body[cursor] === ",") cursor++;
    }
    return result;
  }
  if (value[0] === "[") {
    const inner = value.slice(1, -1), result = [];
    let start = 0, braces = 0, brackets = 0, quote = null, escaped = false;
    for (let cursor = 0; cursor <= inner.length; cursor++) {
      const char = inner[cursor];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
      if (char === "{") braces++;
      else if (char === "}") braces--;
      else if (char === "[") brackets++;
      else if (char === "]") brackets--;
      else if ((char === "," || cursor === inner.length) && braces === 0 && brackets === 0) {
        const item = inner.slice(start, cursor).trim();
        if (item) { const parsed = parseLiteral(item); if (parsed === undefined) return undefined; result.push(parsed); }
        start = cursor + 1;
      }
    }
    return result;
  }
  if (value[0] === '"') { try { return JSON.parse(value); } catch { return undefined; } }
  if (value[0] === "'") return value.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
  return undefined;
}

function parseJsxAttributes(tag) {
  const attributes = {};
  const source = String(tag || "").replace(/^<Composition\b/, "").replace(/\s*\/?\s*>\s*$/, "");
  let cursor = 0;
  while (cursor < source.length) {
    while (/\s/.test(source[cursor] || "")) cursor++;
    const match = source.slice(cursor).match(/^([A-Za-z_$][\w$-]*)/);
    if (!match) { cursor++; continue; }
    const name = match[1]; cursor += match[0].length;
    while (/\s/.test(source[cursor] || "")) cursor++;
    if (source[cursor] !== "=") { attributes[name] = true; continue; }
    cursor++;
    while (/\s/.test(source[cursor] || "")) cursor++;
    const char = source[cursor];
    if (char === "\"" || char === "'") {
      const end = source.indexOf(char, cursor + 1);
      if (end < 0) return attributes;
      attributes[name] = source.slice(cursor + 1, end); cursor = end + 1;
    } else if (char === "{") {
      const expression = readBalanced(source, cursor);
      if (!expression) return attributes;
      attributes[name] = {expression: expression.slice(1, -1).trim(), value: parseLiteral(expression.slice(1, -1))};
      cursor += expression.length;
    } else {
      const end = source.slice(cursor).search(/\s/), raw = end < 0 ? source.slice(cursor) : source.slice(cursor, cursor + end);
      attributes[name] = raw; cursor += raw.length;
    }
  }
  return attributes;
}

function compositionTags(source) {
  const text = String(source || ""), result = [];
  for (const match of text.matchAll(/<Composition\b/g)) {
    let quote = null, escaped = false, braces = 0;
    for (let index = match.index; index < text.length; index++) {
      const char = text[index];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
      if (char === "{") braces++;
      else if (char === "}") braces--;
      else if (char === ">" && braces === 0) { result.push(parseJsxAttributes(text.slice(match.index, index + 1))); break; }
    }
  }
  return result;
}

function moduleImports(source) {
  const imports = new Map();
  for (const match of String(source || "").matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g)) {
    if (!match[2].startsWith(".")) continue;
    for (const item of match[1].split(",")) {
      const parts = item.trim().split(/\s+as\s+/);
      if (parts.length) imports.set(parts.at(-1).trim(), {exportName: parts[0].trim(), specifier: match[2]});
    }
  }
  for (const match of String(source || "").matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["']/g)) {
    if (match[2].startsWith(".")) imports.set(match[1], {exportName: "default", specifier: match[2]});
  }
  return imports;
}

function resolveLocalModule(sourceRoot, importer, specifier) {
  const cleanSpecifier = String(specifier).replace(/[?#].*$/, "");
  const base = path.resolve(path.dirname(importer), cleanSpecifier);
  const extensions = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".mts", ".cjs", ".cts", ".css", ".json", ".svg", ".d.ts", ".d.mts"];
  const candidates = [base, ...extensions.map(extension => `${base}${extension}`),
    ...extensions.map(extension => path.join(base, `index${extension}`))];
  return candidates.find(candidate => candidate.startsWith(`${path.resolve(sourceRoot)}${path.sep}`) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) || null;
}

function sourceClosure(sourceRoot, entryFiles) {
  const seen = new Set(), pending = entryFiles.filter(Boolean).map(file => path.resolve(file));
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !file.startsWith(`${path.resolve(sourceRoot)}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$|\.css$/i.test(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:from\s*|import\s*\()\s*["']([^"']+)["']/g)) {
      if (match[1].startsWith(".")) {
        const resolved = resolveLocalModule(sourceRoot, file, match[1]);
        if (resolved) pending.push(resolved);
      }
    }
  }
  return [...seen].sort().map(file => path.relative(sourceRoot, file).replaceAll("\\", "/"));
}

const NODE_BUILTIN_NAMES = new Set([...builtinModules, ...builtinModules.map(name => name.replace(/^node:/, ""))]);

function tokenizeModuleImports(source) {
  const text = String(source || ""), tokens = [];
  let index = 0, lineBreak = false;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) { if (char === "\n" || char === "\r") lineBreak = true; index++; continue; }
    if (char === "/" && text[index + 1] === "/") {
      index += 2; while (index < text.length && text[index] !== "\n" && text[index] !== "\r") index++;
      continue;
    }
    if (char === "/" && text[index + 1] === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        if (text[index] === "\n" || text[index] === "\r") lineBreak = true;
        index++;
      }
      index = Math.min(text.length, index + 2);
      continue;
    }
    const beforeLineBreak = lineBreak;
    lineBreak = false;
    if (char === "'" || char === '"') {
      const quote = char, start = index++;
      let value = "", closed = false;
      while (index < text.length) {
        const current = text[index++];
        if (current === quote) { closed = true; break; }
        if (current === "\\" && index < text.length) {
          const escaped = text[index++];
          value += escaped === "n" ? "\n" : escaped === "r" ? "\r" : escaped === "t" ? "\t" : escaped;
        } else value += current;
      }
      tokens.push({kind: closed ? "string" : "invalid-string", value, raw: text.slice(start, index), lineBreakBefore: beforeLineBreak});
      continue;
    }
    if (char === "`") {
      const start = index++;
      let value = "", interpolated = false, closed = false;
      while (index < text.length) {
        const current = text[index++];
        if (current === "`") { closed = true; break; }
        if (current === "\\" && index < text.length) { value += text[index++]; continue; }
        if (current === "$" && text[index] === "{") interpolated = true;
        value += current;
      }
      tokens.push({kind: closed && !interpolated ? "template-string" : "template-expression", value, raw: text.slice(start, index), lineBreakBefore: beforeLineBreak});
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      const start = index++;
      while (index < text.length && /[\w$]/.test(text[index])) index++;
      tokens.push({kind: "identifier", value: text.slice(start, index), raw: text.slice(start, index), lineBreakBefore: beforeLineBreak});
      continue;
    }
    tokens.push({kind: "punctuation", value: char, raw: char, lineBreakBefore: beforeLineBreak});
    index++;
  }
  return tokens;
}

function onlyTypeNamedBindings(tokens) {
  if (tokens[0]?.value !== "{") return false;
  const close = tokens.findLastIndex(token => token.value === "}");
  if (close <= 0) return false;
  const body = tokens.slice(1, close), segments = [];
  let current = [];
  for (const token of body) {
    if (token.value === ",") { if (current.length) segments.push(current); current = []; }
    else current.push(token);
  }
  if (current.length) segments.push(current);
  return segments.length > 0 && segments.every(segment => segment[0]?.value === "type");
}

function importDeclarationSpecifier(tokens, start) {
  if (tokens[start + 1]?.kind === "string") return {specifier: tokens[start + 1].value, typeOnly: false};
  let from = -1;
  const end = Math.min(tokens.length, start + 256);
  for (let index = start + 1; index < end; index++) {
    const token = tokens[index];
    if (token.value === ";") break;
    if (index > start + 1 && token.lineBreakBefore && ["import", "export", "const", "let", "var", "function", "class", "return"].includes(token.value)) break;
    if (token.value === "from" && tokens[index + 1]?.kind === "string") { from = index; break; }
  }
  if (from < 0) return null;
  const clause = tokens.slice(start + 1, from);
  const typePrefix = clause[0]?.value === "type" && clause.length > 1 && !["from", ",", "="].includes(clause[1]?.value);
  const typeBindings = onlyTypeNamedBindings(clause);
  return {specifier: tokens[from + 1].value, typeOnly: typePrefix || typeBindings};
}

function packageNameFromSpecifier(specifier) {
  const value = String(specifier || "");
  if (!value || value.startsWith(".") || value.startsWith("/") || path.win32.isAbsolute(value)) return null;
  if (value.startsWith("node:") || NODE_BUILTIN_NAMES.has(value)) return null;
  if (value.startsWith("#") || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value)) return {unsupported: true};
  const parts = value.split("/").filter(Boolean);
  if (!parts.length) return {unsupported: true};
  return {name: parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]};
}

function collectModuleSpecifiers(sourceRoot, source, file) {
  const tokens = tokenizeModuleImports(source), specifiers = [];
  let unscoped = false;
  const add = specifier => {
    if (String(specifier).startsWith(".")) {
      const resolved = resolveLocalModule(sourceRoot, file, specifier);
      if (!resolved) unscoped = true;
      else specifiers.push({kind: "local", file: resolved});
      return;
    }
    const packageRef = packageNameFromSpecifier(specifier);
    if (packageRef?.unsupported) unscoped = true;
    else if (packageRef?.name) specifiers.push({kind: "package", name: packageRef.name});
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.value === "import" && tokens[index - 1]?.value === "@") {
      if (tokens[index + 1]?.kind === "string") add(tokens[index + 1].value);
      else if (tokens[index + 1]?.value === "url" && tokens[index + 2]?.value === "(" && tokens[index + 3]?.kind === "string") add(tokens[index + 3].value);
      else unscoped = true;
      continue;
    }
    if (token.value === "import" && tokens[index + 1]?.value === "(" ) {
      const argument = tokens[index + 2];
      if (argument?.kind === "string") add(argument.value);
      else unscoped = true;
      continue;
    }
    if (token.value === "require" && tokens[index + 1]?.value === "(") {
      const argument = tokens[index + 2];
      if (argument?.kind === "string") add(argument.value);
      else unscoped = true;
      continue;
    }
    if (token.value === "import" && tokens[index + 1]?.value !== ".") {
      const row = importDeclarationSpecifier(tokens, index);
      if (row && !row.typeOnly) add(row.specifier);
      continue;
    }
    if (token.value === "export") {
      const row = importDeclarationSpecifier(tokens, index);
      if (row && !row.typeOnly) add(row.specifier);
      continue;
    }
  }
  return {specifiers, unscoped};
}

export function entrypointImportClosure(sourceRoot, entryPoint) {
  const root = path.resolve(sourceRoot), initial = path.isAbsolute(entryPoint) ? path.resolve(entryPoint) : path.resolve(root, entryPoint);
  if (!initial.startsWith(`${root}${path.sep}`) || !fs.existsSync(initial) || !fs.statSync(initial).isFile()) {
    return {files: [], packages: [], unscoped: true, reason: "entrypoint-outside-or-missing"};
  }
  const seen = new Set(), packages = new Set(), pending = [initial];
  let unscoped = false;
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$|\.css$/i.test(file)) continue;
    let imports;
    try { imports = collectModuleSpecifiers(root, fs.readFileSync(file, "utf8"), file); }
    catch { unscoped = true; continue; }
    if (imports.unscoped) unscoped = true;
    for (const row of imports.specifiers) {
      if (row.kind === "local") pending.push(row.file);
      else packages.add(row.name);
    }
  }
  return {files: [...seen].map(file => path.relative(root, file).replaceAll("\\", "/")).sort(), packages: [...packages].sort(), unscoped};
}

function typeDeclaration(sourceRoot, typeName, files, visited = new Set()) {
  if (visited.has(typeName)) return {properties: {}, required: [], files: [], unresolved: []};
  visited.add(typeName);
  const declaration = new RegExp(`(?:export\\s+)?(?:type|interface)\\s+${typeName}(?:<[^>]*>)?\\s*(?:=\\s*)?`, "m");
  let matched = null, sourceFile = null, startIndex = -1;
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8"), found = declaration.exec(source);
    if (found) { matched = source; sourceFile = file; startIndex = found.index + found[0].length; break; }
  }
  if (!matched) return {properties: {}, required: [], files: [], unresolved: [typeName]};
  const tail = matched.slice(startIndex), blocks = [];
  let statementEnd = tail.length, braces = 0, angle = 0, quote = null, escaped = false;
  for (let index = 0; index < Math.min(tail.length, 12000); index++) {
    const char = tail[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'") { quote = char; continue; }
    if (char === "{") braces++;
    else if (char === "}") braces--;
    else if (char === "<") angle++;
    else if (char === ">") angle = Math.max(0, angle - 1);
    else if (char === ";" && braces === 0 && angle === 0) { statementEnd = index; break; }
    if (braces === 0 && angle === 0 && index > 0 && /\n\s*(?:export\s+)?(?:declare\s+)?(?:const|type|interface|function)\b/.test(tail.slice(Math.max(0, index - 1), index + 32))) { statementEnd = index; break; }
  }
  const expression = tail.slice(0, statementEnd);
  for (let index = 0; index < expression.length; index++) {
    if (expression[index] !== "{") continue;
    const block = readBalanced(expression, index);
    if (block) { blocks.push(block.slice(1, -1)); index += block.length - 1; }
  }
  const properties = {}, required = [], unresolved = [];
  for (const block of blocks) {
    const propertyPattern = /(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*([^;,]+)(?:[,;]|$)/g;
    for (const prop of block.matchAll(propertyPattern)) {
      const [, name, optional, rawType] = prop, type = rawType.trim();
      const jsonType = /^(?:string|`[^`]+`)(?:\s*\|\s*(?:string|"[^"]*"|'[^']*'))*$/.test(type) ? "string"
        : /^(?:number|\d+)(?:\s*\|\s*(?:number|\d+))*$/.test(type) ? "number"
        : /^(?:boolean|true|false)(?:\s*\|\s*(?:boolean|true|false))*$/.test(type) ? "boolean"
        : /\[\s*\]|Array\s*</.test(type) ? "array"
        : /^(?:Record\s*<|\{)/.test(type) ? "object" : null;
      if (!jsonType) continue;
      const descriptor = {type: jsonType, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(name) ? "content" : "decorative"};
      if (jsonType === "string" && /\|/.test(type)) {
        const values = [...type.matchAll(/["']([^"']+)["']/g)].map(match => match[1]);
        if (values.length) descriptor.enum = values;
      }
      properties[name] = descriptor;
      if (!optional) required.push(name);
    }
  }
  const identifiers = [...expression.matchAll(/\b([A-Z][A-Za-z0-9_$]*(?:Props|Config))\b/g)].map(match => match[1]);
  for (const nested of new Set(identifiers)) {
    if (nested === typeName) continue;
    const result = typeDeclaration(sourceRoot, nested, files, visited);
    Object.assign(properties, result.properties);
    required.push(...result.required);
    unresolved.push(...result.unresolved);
  }
  return {properties, required: [...new Set(required)], files: [path.relative(sourceRoot, sourceFile).replaceAll("\\", "/")], unresolved: [...new Set(unresolved)]};
}

function deriveTypeScriptProps(sourceRoot, sourceFiles, exportName) {
  const declarationFiles = sourceFiles.filter(file => /\.[cm]?tsx?$|\.d\.ts$/i.test(file));
  let result = typeDeclaration(sourceRoot, `${exportName}Props`, declarationFiles);
  if (!Object.keys(result.properties).length) {
    const name = `${exportName}Props`;
    for (const file of declarationFiles) {
      const source = fs.readFileSync(file, "utf8"), match = new RegExp(`(?:export\\s+)?(?:type|interface)\\s+${name}(?:<[^>]*>)?\\s*(?:=\\s*)?`, "m").exec(source);
      if (!match) continue;
      const tail = source.slice(match.index + match[0].length), opening = tail.indexOf("{"), block = opening >= 0 ? readBalanced(tail, opening) : null;
      if (!block) continue;
      const properties = {}, required = [];
      for (const property of block.slice(1, -1).matchAll(/(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*(string|number|boolean)(?:\s*\|\s*(?:string|number|boolean|["'][^"']+["']))*\s*[;,]/g)) {
        const [, prop, optional, type] = property;
        properties[prop] = {type, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(prop) ? "content" : "decorative"};
        if (!optional) required.push(prop);
      }
      if (Object.keys(properties).length) result = {properties, required, files: [path.relative(sourceRoot, file).replaceAll("\\", "/")], unresolved: []};
      break;
    }
  }
  if (!Object.keys(result.properties).length) return null;
  return {schema: {type: "object", required: result.required, additionalProperties: false, properties: result.properties}, evidence: {declarationFiles: result.files, unresolvedAliases: result.unresolved}};
}

export function parseZodFields(source, requestedName = null) {
  const sourceText = String(source || "");
  const name = requestedName ? String(requestedName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "(?:schema|propsSchema)";
  const requestedMatch = sourceText.match(new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*z\\.object\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`));
  const fallbackMatch = !requestedName ? sourceText.match(/(?:schema|propsSchema)\s*=\s*z\.object\(\s*\{([\s\S]*?)\}\s*\)/) : null;
  const body = requestedMatch ? requestedMatch[1] : fallbackMatch ? fallbackMatch[1] : undefined;
  if (body === undefined) return null;
  const properties = {}, required = [];
  const pattern = /([A-Za-z_$][\w$]*)\s*:\s*(z\.(?:string|number|boolean|array|object|enum)\s*\((?:[^()]|\([^()]*\))*\)|z(?:Color|Textarea|Matrix)\s*\(\s*\))((?:\.[A-Za-z]+\((?:[^()]|\([^()]*\))*\))*)/g;
  for (const match of body.matchAll(pattern)) {
    const [, propName, call, modifiers] = match;
    const method = call.match(/z\.([A-Za-z]+)/)?.[1];
    const remotionType = call.match(/\bz(Color|Textarea|Matrix)\s*\(/)?.[1];
    const type = remotionType === "Matrix" ? "array" : remotionType ? "string"
      : method === "number" ? "number" : method === "boolean" ? "boolean" : method === "array" ? "array" : method === "object" ? "object" : "string";
    const row = {type, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(propName) ? "content" : "decorative"};
    const defaultValue = modifiers.match(/\.default\(([^()]*)\)/)?.[1];
    const minimum = modifiers.match(/\.min\((-?\d+(?:\.\d+)?)\)/)?.[1];
    const maximum = modifiers.match(/\.max\((-?\d+(?:\.\d+)?)\)/)?.[1];
    if (defaultValue !== undefined) {
      const parsed = parseLiteral(defaultValue);
      if (parsed !== undefined) row.default = parsed;
    } else required.push(propName);
    if (minimum !== undefined) row.minimum = Number(minimum);
    if (maximum !== undefined) row.maximum = Number(maximum);
    if (/\.int\s*\(/.test(modifiers)) row.integer = true;
    const enumValues = [...call.matchAll(/["']([^"']+)["']/g)].map(value => value[1]);
    if (method === "enum" && enumValues.length) row.enum = enumValues;
    properties[propName] = row;
  }
  return body === undefined ? null : {type: "object", required, additionalProperties: false, properties};
}

function removeJsCommentsAndStrings(source) {
  return String(source || "").replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, match => match.replace(/[^\r\n]/g, " "));
}

function schemaFromDefaultProps(defaultProps) {
  const properties = {};
  for (const [name, value] of Object.entries(defaultProps)) {
    const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? "number"
      : typeof value === "boolean" ? "boolean" : typeof value === "string" ? "string" : object(value) ? "object" : null;
    if (!type) continue;
    properties[name] = {type, default: structuredClone(value), "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(name) ? "content" : "decorative"};
  }
  return {type: "object", required: [], additionalProperties: false, properties};
}

function jsxPropIsEnabled(value) {
  if (value === true) return true;
  if (!object(value)) return Boolean(value);
  if (value.value !== undefined) return Boolean(value.value);
  return Boolean(value.expression && !/^(?:false|null|undefined)$/.test(value.expression));
}

function tsconfigWebpackAliases(sourceRoot) {
  const tsconfigPath = path.join(sourceRoot, "tsconfig.json");
  if (!fs.existsSync(tsconfigPath)) return {};
  const tsconfig = readJson(tsconfigPath, "pinned Remotion tsconfig.json");
  const compilerOptions = object(tsconfig.compilerOptions) ? tsconfig.compilerOptions : {};
  const baseUrl = path.resolve(sourceRoot, typeof compilerOptions.baseUrl === "string" ? compilerOptions.baseUrl : ".");
  const aliases = [];
  const sourceRootPath = path.resolve(sourceRoot);
  const resolveAliasTarget = target => {
    const resolved = path.resolve(baseUrl, target);
    if (resolved !== sourceRootPath && !resolved.startsWith(`${sourceRootPath}${path.sep}`)) throw new TypeError("pinned Remotion tsconfig alias escapes the source checkout");
    return resolved;
  };
  for (const [pattern, rawTargets] of Object.entries(object(compilerOptions.paths) ? compilerOptions.paths : {})) {
    const targets = Array.isArray(rawTargets) ? rawTargets : [];
    const patternStar = pattern.indexOf("*");
    for (const target of targets) {
      if (typeof target !== "string") continue;
      const targetStar = target.indexOf("*");
      if (patternStar < 0) aliases.push([`${pattern}$`, resolveAliasTarget(target)]);
      else {
        const alias = pattern.slice(0, patternStar).replace(/[\\/]$/, "");
        const targetPrefix = targetStar < 0 ? target : target.slice(0, targetStar);
        if (alias) aliases.push([alias, resolveAliasTarget(targetPrefix)]);
      }
    }
  }
  aliases.sort((left, right) => right[0].length - left[0].length || left[0].localeCompare(right[0]));
  return Object.fromEntries(aliases);
}

function findRegisteredRootEntries(sourceRoot) {
  const files = walkSourceFiles(sourceRoot).filter(file => /\.[jt]sx?$/i.test(file));
  return files.filter(file => /\bregisterRoot\s*\(/.test(removeJsCommentsAndStrings(fs.readFileSync(file, "utf8"))));
}

function registrationSchema(sourceRoot, entryFile, id) {
  const closure = sourceClosure(sourceRoot, [entryFile]);
  const sourceRows = closure.filter(file => /\.[jt]sx?$/i.test(file)).map(relative => ({relative, text: fs.readFileSync(path.join(sourceRoot, relative), "utf8")}));
  const found = sourceRows.flatMap(row => compositionTags(row.text)
    .filter(attributes => attributes.id === id)
    .map(attributes => ({...row, attributes})));
  if (found.length !== 1) return {present: false, error: found.length > 1 ? "composition-registration-source-ambiguous" : null, closure};
  const registration = found[0], schemaAttr = registration.attributes.schema;
  if (!schemaAttr || schemaAttr.expression === "null" || schemaAttr.expression === "undefined") return {present: false, registration, closure};
  const allSource = sourceRows.map(row => row.text).join("\n");
  const expression = String(schemaAttr.expression || "");
  const schemaName = /^[A-Za-z_$][\w$]*$/.test(expression) ? expression : null;
  const parsed = schemaName ? parseZodFields(allSource, schemaName)
    : /\bz\.object\s*\(/.test(expression) ? parseZodFields(`const __registeredPropsSchema = ${expression};`, "__registeredPropsSchema") : null;
  const componentName = registration.attributes.component?.expression;
  const imported = componentName ? moduleImports(registration.text).get(componentName) : null;
  const componentFile = imported ? resolveLocalModule(sourceRoot, path.join(sourceRoot, registration.relative), imported.specifier) : path.join(sourceRoot, registration.relative);
  return {
    present: true,
    schema: parsed,
    schemaName,
    registration,
    componentFile,
    componentExport: imported?.exportName === "default" ? null : imported?.exportName || null,
    closure,
    error: parsed ? null : "registered-props-schema-not-extractable",
  };
}

function exposedBundleModules(result) {
  if (Array.isArray(result?.modules)) return result.modules;
  if (Array.isArray(result?.stats?.modules)) return result.stats.modules;
  if (Array.isArray(result?.webpackStats?.modules)) return result.webpackStats.modules;
  try {
    const modules = result?.stats?.toJson?.({modules: true})?.modules;
    if (Array.isArray(modules)) return modules;
  } catch { /* Remotion's bundle result may not expose Webpack module stats. */ }
  return null;
}

function bundleModuleReferencesPackage(module, packageName) {
  const values = typeof module === "string" ? [module]
    : object(module) ? [module.identifier, module.name, module.resource, module.request, module.id].filter(value => typeof value === "string") : [];
  const escaped = packageName.split("/").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[/\\]");
  const packagePath = new RegExp(`(?:^|[/\\])node_modules[/\\]${escaped}(?:[/\\]|$)`);
  return values.some(value => packagePath.test(value) || value.includes(`external \"${packageName}\"`) || value.includes(`external '${packageName}'`));
}

export function unverifiedDependencyReachedByEntry(sourceRoot, entry, dependencyAudit) {
  const directDependencies = Array.isArray(dependencyAudit?.directDependencies) ? dependencyAudit.directDependencies : [];
  const unverified = directDependencies.filter(row => !row.licenseVerified);
  if (!unverified.length) return {scope: entrypointImportClosure(sourceRoot, entry), blockedDependency: null};
  const scope = entrypointImportClosure(sourceRoot, entry);
  const blockedDependency = scope.unscoped ? unverified[0] : unverified.find(row => scope.packages.includes(row.name)) || null;
  return {scope, blockedDependency};
}

async function findRegisteredRootEntry(sourceRoot, workspaceRoot, source, browserExecutable, puppeteerInstance,
  dependencyAudit = null, remotionRuntime) {
  const entries = findRegisteredRootEntries(sourceRoot);
  if (!entries.length) return {compositions: [], excluded: [{id: source.id, sourceId: source.id, title: source.id,
    reasonCode: "no-register-root-entrypoint", reason: "pinned Remotion repository contains no executable registerRoot entrypoint"}]};
  const compositions = [], excluded = [];
  for (const entry of entries) {
    const entryPoint = path.relative(sourceRoot, entry).replaceAll("\\", "/");
    const {scope, blockedDependency} = unverifiedDependencyReachedByEntry(sourceRoot, entry, dependencyAudit);
    if (blockedDependency) {
      excluded.push({id: `${source.id}:${entryPoint}`, sourceId: source.id, title: entryPoint,
        reasonCode: "licence-unverified", reason: `licence-unverified:${blockedDependency.name}`, entryPoint,
        licenseDependencyScope: {files: scope.files, packages: scope.packages, unscoped: scope.unscoped}});
      continue;
    }
    const unverified = (dependencyAudit?.directDependencies || []).filter(row => !row.licenseVerified);
    const reachedUnverified = scope.unscoped ? unverified : unverified.filter(row => scope.packages.includes(row.name));
    if (reachedUnverified.length) throw new Error(`licence-unverified:${reachedUnverified[0].name}`);
    const bundleId = sha256(`${source.id}\n${entryPoint}\n${process.pid}\n${crypto.randomUUID()}`);
    const bundleRoot = path.join(workspaceRoot, "build/runtime/remotion-intake-bundles", bundleId);
    const serveUrl = path.join(bundleRoot, "bundle");
    try {
      fs.mkdirSync(bundleRoot, {recursive: true});
      const tsconfigAliases = tsconfigWebpackAliases(sourceRoot);
      const webpackOverride = config => ({...config, resolve: {...config.resolve,
        alias: {...tsconfigAliases, ...(object(config.resolve?.alias) ? config.resolve.alias : {})},
        modules: [path.join(sourceRoot, "node_modules"), path.join(workspaceRoot, "node_modules"), ...(Array.isArray(config.resolve?.modules) ? config.resolve.modules : [])]}});
      const publicDir = path.join(sourceRoot, "public");
      const bundleResult = await remotionRuntime.bundle({entryPoint: entry, rootDir: sourceRoot, publicDir: fs.existsSync(publicDir) ? publicDir : null,
        outDir: serveUrl, enableCaching: false, logLevel: "error", webpackOverride});
      const modules = exposedBundleModules(bundleResult);
      if (modules) {
        const bundledUnverified = unverified.find(row => modules.some(module => bundleModuleReferencesPackage(module, row.name)));
        if (bundledUnverified) throw Object.assign(new Error(`licence-unverified:${bundledUnverified.name}`), {code: "licence-unverified"});
      }
      const registered = await remotionRuntime.getCompositions({serveUrl, browserExecutable, puppeteerInstance, logLevel: "error"});
      if (!registered.length) {
        excluded.push({id: `${source.id}:${entryPoint}`, sourceId: source.id, title: entryPoint,
          reasonCode: "no-compositions-registered-in-entrypoint", reason: "evaluated registerRoot entrypoint registered no compositions", entryPoint});
        continue;
      }
      for (const registration of registered) {
        const id = String(registration.id || "");
        const schemaInfo = registrationSchema(sourceRoot, entry, id);
        if (schemaInfo.error && schemaInfo.error === "composition-registration-source-ambiguous") {
          excluded.push({id, sourceId: source.id, title: id, reasonCode: schemaInfo.error, reason: "composition id maps to more than one source registration", entryPoint});
          continue;
        }
        let selected;
        try {
          selected = await remotionRuntime.selectComposition({serveUrl, id, inputProps: object(registration.defaultProps) ? registration.defaultProps : {},
            browserExecutable, puppeteerInstance, logLevel: "error"});
        } catch (error) {
          excluded.push({id, sourceId: source.id, title: id, reasonCode: "select-composition-failed",
            reason: `Remotion selectComposition could not evaluate the registered defaults: ${String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 240)}`, entryPoint});
          continue;
        }
        const defaultProps = object(registration.defaultProps) ? registration.defaultProps : {};
        const propsSchema = schemaInfo.present ? schemaInfo.schema : schemaFromDefaultProps(defaultProps);
        compositions.push({
          id, compositionId: id, title: id,
          description: "Composition evaluated from the pinned Remotion registerRoot entrypoint.",
          entryPoint,
          componentEntry: schemaInfo.componentFile ? path.relative(sourceRoot, schemaInfo.componentFile).replaceAll("\\", "/") : entryPoint,
          componentExport: schemaInfo.componentExport,
          propsSchema,
          schemaPresent: schemaInfo.present,
          schemaSource: schemaInfo.present ? "composition-zod" : "defaultProps",
          schemaEvidence: schemaInfo.present ? {schemaName: schemaInfo.schemaName, registrationFile: schemaInfo.registration?.relative,
            sourceFiles: schemaInfo.closure} : {source: "evaluated-Composition.defaultProps", keys: Object.keys(defaultProps)},
          schemaError: schemaInfo.error,
          defaultProps,
          calculatedMetadata: {width: selected.width, height: selected.height, fps: selected.fps,
            durationInFrames: selected.durationInFrames, calculateMetadata: jsxPropIsEnabled(schemaInfo.registration?.attributes.calculateMetadata), source: "selectComposition"},
          width: selected.width, height: selected.height, fps: selected.fps, durationInFrames: selected.durationInFrames,
          sourceFiles: [...new Set([entryPoint, ...(schemaInfo.closure || [])])],
        });
      }
    } catch (error) {
      excluded.push({id: `${source.id}:${entryPoint}`, sourceId: source.id, title: entryPoint,
        reasonCode: error?.code || "entrypoint-bundle-failed",
        reason: `Remotion entrypoint bundle/evaluation failed: ${String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 240)}`, entryPoint});
    } finally {
      fs.rmSync(bundleRoot, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
    }
  }
  return {compositions, excluded};
}

function packageExportEntry(sourceRoot, sourceFiles, exportName) {
  const indexFiles = sourceFiles.filter(file => /(?:^|[\\/])(?:index\.d\.ts|index\.mjs)$/.test(file));
  for (const indexFile of indexFiles) {
    const sourceText = fs.readFileSync(indexFile, "utf8");
    const exportLine = [...sourceText.matchAll(/export\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
      .find(match => match[1].split(",").some(row => row.trim().split(/\s+as\s+/).at(-1).trim() === exportName));
    if (exportLine) {
      const resolved = resolveLocalModule(sourceRoot, indexFile, exportLine[2]);
      if (resolved) return resolved;
    }
  }
  return null;
}

function exportedVisualComponents(sourceRoot, sourceFiles) {
  const indexFiles = sourceFiles.filter(file => /(?:^|[\\/])index\.d\.ts$/.test(file));
  const components = new Set();
  for (const indexFile of indexFiles) {
    const source = fs.readFileSync(indexFile, "utf8");
    for (const match of source.matchAll(/export\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)) {
      const target = resolveLocalModule(sourceRoot, indexFile, match[2]);
      if (!target) continue;
      const declarations = fs.readFileSync(target, "utf8");
      for (const entry of match[1].split(",")) {
        const parts = entry.trim().split(/\s+as\s+/), declaredName = parts[0].replace(/^type\s+/, "").trim(), exportedName = (parts.at(-1) || "").trim();
        if (!/^[A-Za-z_$][\w$]*$/.test(exportedName) || /Props$/.test(exportedName)) continue;
        const componentType = new RegExp(`(?:export\\s+)?declare\\s+const\\s+${declaredName}\\s*:\\s*(?:React\\.)?(?:FC|FunctionComponent|ComponentType|ForwardRefExoticComponent)\\s*<|(?:export\\s+)?declare\\s+function\\s+${declaredName}\\s*\\([^)]*\\)\\s*:\\s*(?:React\\.)?ReactElement`);
        if (componentType.test(declarations)) components.add(exportedName);
      }
    }
  }
  return [...components].sort();
}

function officialPackageCompositions(source, sourceRoot, sourceFiles) {
  const compositions = Array.isArray(source.compositions) ? source.compositions.map(row => ({...row})) : [];
  const excluded = [];
  const declaredVisuals = new Set(exportedVisualComponents(sourceRoot, sourceFiles));
  const existingExports = new Set(compositions.map(row => row.componentExport).filter(Boolean));
  const exportNames = [...new Set([...(source.compositionExports || []), ...declaredVisuals])];
  for (const exportName of exportNames) {
    if (existingExports.has(exportName)) continue;
    const knownHelper = ["@remotion/captions", "@remotion/noise", "@remotion/paths", "@remotion/rough-notation"].includes(source.packageName)
      || (source.packageName === "@remotion/transitions" && exportName === "TransitionSeries")
      || (source.packageName === "@remotion/three" && exportName === "ThreeCanvas")
      || (source.packageName === "@remotion/motion-blur" && exportName === "Trail");
    if (knownHelper) {
      excluded.push({id: `${source.id}-${String(exportName).toLowerCase()}`, sourceId: source.id, title: String(exportName),
        reasonCode: "not-a-composition", reason: "official export is a helper or container and does not render a visual composition on its own"});
      continue;
    }
    const derived = deriveTypeScriptProps(sourceRoot, sourceFiles, exportName);
    const componentEntry = packageExportEntry(sourceRoot, sourceFiles, exportName);
    const runtimeSourceFiles = componentEntry ? sourceClosure(sourceRoot, [componentEntry]) : [];
    if (!derived?.schema) {
      excluded.push({id: `${source.id}-${String(exportName).toLowerCase()}`, sourceId: source.id, title: String(exportName),
        reasonCode: declaredVisuals.has(exportName) ? "official-export-props-not-extractable" : "not-a-composition",
        reason: declaredVisuals.has(exportName) ? "official visual export has no extractable serializable props declaration" : "official export is not an independently renderable visual component"});
      continue;
    }
    compositions.push({
      id: `${source.id}-${String(exportName).toLowerCase()}`,
      title: String(exportName),
      description: `Official ${source.packageName} ${String(exportName)} component with serializable props derived from its published TypeScript declaration.`,
      componentPackage: source.packageName,
      componentExport: exportName,
      propsSchema: derived?.schema || null,
      schemaSource: "typescript-derived",
      schemaEvidence: derived?.evidence || {declarationFiles: [], reason: "published-props-declaration-unavailable"},
      componentEntry: componentEntry ? path.relative(sourceRoot, componentEntry).replaceAll("\\", "/") : null,
      sourceFiles: [...new Set([...runtimeSourceFiles, ...(derived?.evidence.declarationFiles || [])])],
      defaultProps: {},
    });
  }
  return {compositions: compositions.map(composition => {
    if (!composition.componentPackage || !composition.componentExport) return composition;
    const componentEntry = composition.componentEntry
      ? path.resolve(sourceRoot, composition.componentEntry)
      : packageExportEntry(sourceRoot, sourceFiles, composition.componentExport);
    const scanFiles = composition.sourceFiles || (componentEntry ? sourceClosure(sourceRoot, [componentEntry]) : []);
    return {...composition,
      ...(componentEntry ? {componentEntry: path.relative(sourceRoot, componentEntry).replaceAll("\\", "/")} : {}),
      sourceFiles: scanFiles,
    };
  }), excluded};
}

async function loadSourceRemotionRuntime(sourceRoot) {
  const requireFromSource = createRequire(path.join(sourceRoot, "package.json"));
  const load = async packageName => import(pathToFileURL(requireFromSource.resolve(packageName)).href);
  const [bundler, renderer] = await Promise.all([load("@remotion/bundler"), load("@remotion/renderer")]);
  if (typeof bundler.bundle !== "function" || typeof renderer.openBrowser !== "function"
      || typeof renderer.getCompositions !== "function" || typeof renderer.selectComposition !== "function") {
    throw new Error("locked source Remotion runtime does not expose the required bundle and renderer functions");
  }
  return {bundle: bundler.bundle, openBrowser: renderer.openBrowser, getCompositions: renderer.getCompositions, selectComposition: renderer.selectComposition};
}

async function loadEngineRemotionRuntime() {
  const [bundler, renderer] = await Promise.all([import("@remotion/bundler"), import("@remotion/renderer")]);
  return {bundle: bundler.bundle, openBrowser: renderer.openBrowser,
    getCompositions: renderer.getCompositions, selectComposition: renderer.selectComposition};
}

async function sourceManifest(sourceRoot, source = {}, {workspaceRoot, dependencyAudit, fixtureMode = false} = {}) {
  if (source.kind === "git-repository") {
    const hasLockedToolchain = ["@remotion/bundler", "@remotion/renderer"].every(name => fs.existsSync(path.join(packageRoot(sourceRoot, name), "package.json")));
    const remotionRuntime = hasLockedToolchain ? await loadSourceRemotionRuntime(sourceRoot)
      : fixtureMode ? await loadEngineRemotionRuntime()
        : (() => { throw new Error("locked source Remotion bundler or renderer is not installed"); })();
    const browserExecutable = process.env.HYPERFRAMES_BROWSER_PATH || resolveHyperframesBinaries().browserPath;
    if (!browserExecutable || !fs.existsSync(browserExecutable)) throw Object.assign(new Error("Remotion intake requires the explicitly installed local browser"), {code: "REMOTION_BROWSER_UNAVAILABLE"});
    const puppeteerInstance = await remotionRuntime.openBrowser("chrome", {browserExecutable, logLevel: "error"});
    try {
      return await findRegisteredRootEntry(sourceRoot, workspaceRoot, source, browserExecutable, puppeteerInstance, dependencyAudit, remotionRuntime);
    } finally { await puppeteerInstance.close({silent: true}); }
  }
  for (const name of [".remotion-catalog.json", "remotion-catalog.json"]) {
    const file = path.join(sourceRoot, name);
    if (fs.existsSync(file)) {
      const manifest = readJson(file, "Remotion composition manifest");
      if (!Array.isArray(manifest.compositions)) throw new Error("Remotion composition manifest must contain a compositions array");
      return {compositions: manifest.compositions.map(row => ({...row, entryPoint: row.entryPoint || "src/index.tsx"})), excluded: []};
    }
  }
  if (source.kind === "official-package") {
    const paths = walkSourceFiles(sourceRoot, {includeDist: true});
    return officialPackageCompositions(source, sourceRoot, paths);
  }
  const candidates = walkSourceFiles(sourceRoot).filter(file => /\.[jt]sx?$/i.test(file));
  const compositions = [];
  for (const file of candidates) {
    const text = fs.readFileSync(file, "utf8");
    if (!/<Composition\b/.test(text)) continue;
    const ids = [...text.matchAll(/<Composition\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/g)];
    for (const match of ids) {
      const propsSchema = parseZodFields(text);
      if (!propsSchema) continue;
      compositions.push({id: match[1], title: match[1], entryPoint: path.relative(sourceRoot, file).replaceAll("\\", "/"), propsSchema, defaultProps: Object.fromEntries(Object.entries(propsSchema.properties).filter(([, row]) => Object.hasOwn(row, "default")).map(([key, row]) => [key, row.default]))});
    }
  }
  return {compositions, excluded: []};
}

function safeDefaults(schema, defaults) {
  const properties = schema?.properties;
  if (!object(properties) || !object(defaults)) throw new TypeError("composition props schema and defaultProps must be objects");
  for (const [key, value] of Object.entries(defaults)) {
    if (!Object.hasOwn(properties, key)) throw new TypeError(`default prop ${key} is absent from its schema`);
    const type = properties[key]?.type;
    const ok = type === "string" ? typeof value === "string" : type === "number" ? Number.isFinite(value) : type === "boolean" ? typeof value === "boolean"
      : type === "array" ? Array.isArray(value) : type === "object" ? object(value) : type === "null" ? value === null : false;
    if (!ok) throw new TypeError(`default prop ${key} does not match its schema type`);
  }
  return structuredClone(defaults);
}

function compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode, dependencyInstall = null}) {
  const id = String(composition.id || "");
  if (!safeId(id)) throw new TypeError(`composition from ${source.id} requires a safe id`);
  let propsSchema = composition.propsSchema;
  let schemaSource = composition.schemaSource || (source.kind === "official-package" ? "typescript-derived" : "composition-zod");
  let schemaEvidence = composition.schemaEvidence || null;
  if (composition.componentExport) {
    const derived = deriveTypeScriptProps(sourceRoot, sourceFiles, composition.componentExport);
    if (derived) {
      propsSchema = {...derived.schema, ...(object(propsSchema) ? propsSchema : {}), type: "object", additionalProperties: false,
        required: [...new Set([...(derived.schema.required || []), ...(propsSchema?.required || [])])],
        properties: {...derived.schema.properties, ...(propsSchema?.properties || {})}};
      schemaEvidence ||= derived.evidence;
      if (!composition.propsSchema || source.kind === "official-package") schemaSource = composition.schemaSource || "typescript-derived";
    }
  }
  if (composition.schemaError) throw Object.assign(new Error("registered composition schema is present but its serializable shape cannot be extracted"), {code: composition.schemaError});
  if (!object(propsSchema) || !object(propsSchema.properties)) throw Object.assign(new TypeError(`composition ${id} has no extractable props schema`), {code: "REMOTION_PROPS_SCHEMA_UNAVAILABLE"});
  const defaultProps = safeDefaults(propsSchema, composition.defaultProps || {});
  const entryPoint = composition.componentPackage ? "generated" : String(composition.entryPoint || "");
  if (!entryPoint) throw new TypeError(`composition ${id} has no entryPoint or official component adapter`);
  if (entryPoint !== "generated") relativeFile(sourceRoot, entryPoint);
  const license = verifyLicense(root, source, sourceRoot);
  if (!license.verified) return {excluded: {id, sourceId: source.id, title: composition.title || id,
    reasonCode: license.reason, reason: license.reason, license: observed || source.declaredLicense || "NONE"}};
  const fileHashes = hashSourceFiles(sourceRoot, sourceFiles);
  const identityPayload = {
    kind: "remotion-sidecar", id, sourceId: source.id, sourceType: source.kind,
    repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || source.version || null,
    packageName: source.packageName || null, packageVersion: source.version || null,
    sourceRootRelative: path.relative(root, sourceRoot).replaceAll("\\", "/"),
    license: license.license, licenseBasis: license.basis, licenseVerified: license.verified,
    licenseEvidencePath: license.evidencePath, ...(license.evidenceUrl ? {licenseEvidenceUrl: license.evidenceUrl} : {}),
    ...(dependencyInstall ? {dependencyInstall: structuredClone(dependencyInstall)} : {}),
    ...(Array.isArray(composition.assetClasses) ? {assetClasses: composition.assetClasses} : {}),
    entryPoint, componentEntry: composition.componentEntry || null, componentPackage: composition.componentPackage || null, componentExport: composition.componentExport || null,
    publishedZodSchemaExport: composition.publishedZodSchemaExport || null,
    compositionId: composition.compositionId || id, title: composition.title || id, description: composition.description || "",
    schemaSource, schemaEvidence, propsSchema, defaultProps,
    compositionSource: {entry: entryPoint, entryPoint: composition.entryPoint || entryPoint, compositionId: composition.compositionId || id, schemaSource, defaultProps,
      calculatedMetadata: composition.calculatedMetadata || {width: composition.width || 1920, height: composition.height || 1080, fps: composition.fps || 24, durationInFrames: composition.durationInFrames || 48, calculateMetadata: false, source: "intake-defaults"}},
    scanFiles: Array.isArray(composition.sourceFiles) ? composition.sourceFiles : composition.componentEntry ? [composition.componentEntry] : entryPoint === "generated" ? [] : [entryPoint],
    role: composition.role || (Object.keys(propsSchema.properties).some(name => /text|title|label|value|data|series|caption/i.test(name)) ? "data-carrier" : "decorative"),
    families: Array.isArray(composition.families) ? composition.families : ["remotion"],
    durationInFrames: Number.isInteger(composition.calculatedMetadata?.durationInFrames) ? composition.calculatedMetadata.durationInFrames : Number.isInteger(composition.durationInFrames) && composition.durationInFrames > 0 ? composition.durationInFrames : 48,
    fps: Number.isInteger(composition.calculatedMetadata?.fps) ? composition.calculatedMetadata.fps : Number.isInteger(composition.fps) && composition.fps > 0 ? composition.fps : 24,
    width: Number.isInteger(composition.calculatedMetadata?.width) ? composition.calculatedMetadata.width : Number.isInteger(composition.width) && composition.width > 0 ? composition.width : 1920,
    height: Number.isInteger(composition.calculatedMetadata?.height) ? composition.calculatedMetadata.height : Number.isInteger(composition.height) && composition.height > 0 ? composition.height : 1080,
    fileHashes,
  };
  identityPayload.dataRole = identityPayload.role === "decorative" ? "decorative" : "data-carrier";
  identityPayload.itemHash = sha256(JSON.stringify(identityPayload));
  return {item: identityPayload};
}

function namespaceDuplicateCompositionIds(items) {
  const groups = new Map();
  for (const item of items) {
    const key = item.id.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const occupied = new Set([...groups.entries()].filter(([, rows]) => rows.length === 1).map(([id]) => id));
  for (const [originalId, rows] of groups) {
    if (rows.length < 2) continue;
    for (const item of rows) {
      const entryPoint = String(item.entryPoint || "generated");
      const seed = `${item.sourceId}\n${entryPoint}\n${item.compositionId || originalId}`;
      let id = `${item.sourceId}-${sha256(entryPoint).slice(0, 8)}-${item.compositionId || originalId}`;
      if (occupied.has(id.toLowerCase())) id = `${id}-${sha256(seed).slice(0, 8)}`;
      occupied.add(id.toLowerCase());
      item.id = id;
      const payload = {...item};
      delete payload.itemHash;
      item.itemHash = sha256(JSON.stringify(payload));
    }
  }
  const seen = new Set();
  for (const item of items) {
    const id = item.id.toLowerCase();
    if (!safeId(item.id) || seen.has(id)) throw new Error(`duplicate or unsafe Remotion catalog item id ${item.id}`);
    seen.add(id);
  }
}

function officialSourceFiles(root, source) {
  const pkgRoot = packageRoot(root, source.packageName);
  const pkgFile = path.join(pkgRoot, "package.json");
  if (!fs.existsSync(pkgFile)) return {sourceRoot: null, files: []};
  const pkg = readJson(pkgFile, `${source.packageName} package.json`);
  if (pkg.version !== source.version) throw new Error(`${source.packageName} version ${pkg.version} does not match pinned ${source.version}`);
  const candidates = walkSourceFiles(pkgRoot, {includeDist: true});
  return {sourceRoot: pkgRoot, files: candidates};
}

export async function intakeRemotionLibrary({
  root = process.cwd(), configPath = DEFAULT_CONFIG, fixtureMode = false, fixtureRoot = null, only = [], now = () => new Date(),
} = {}) {
  const configFile = path.isAbsolute(configPath) ? configPath : path.join(root, configPath);
  const config = readJson(configFile, "Remotion library intake config");
  if (config.kind !== "remotion-library-intake-config" || !Array.isArray(config.sources)) throw new TypeError("Remotion intake config is malformed");
  const cacheRoot = String(config.cacheRoot || "build/cache/remotion_library");
  relativeFile(root, cacheRoot);
  const selected = new Set(only.map(value => String(value).toLowerCase()));
  const sources = selected.size ? config.sources.filter(source => selected.has(String(source.id).toLowerCase())
    || (source.compositions || []).some(row => selected.has(String(row.id).toLowerCase()))
    || (source.compositionExports || []).some(name => selected.has(`${source.id}-${String(name).toLowerCase()}`))) : config.sources;
  if (selected.size && !sources.length) throw new Error(`no configured Remotion source matched ${[...selected].join(", ")}`);
  const items = [], excluded = [], dependencyInstalls = [];
    for (const source of sources) {
    if (!safeId(source.id)) throw new TypeError("Remotion source id must be a safe identifier");
    if (source.excludedReason) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reasonCode: "source-excluded-by-config", reason: source.excludedReason, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    if (source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reasonCode: "source-repository-or-pinned-ref-missing",
        reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    let sourceRoot, sourceFiles;
    if (source.kind === "official-package") {
      if (fixtureMode) {
        sourceRoot = fixtureRoot ? path.resolve(root, fixtureRoot, source.id) : null;
        if (!fixtureRoot || !fs.existsSync(sourceRoot)) {
          excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
          continue;
        }
        sourceFiles = walkSourceFiles(sourceRoot);
      } else ({sourceRoot, files: sourceFiles} = officialSourceFiles(root, source));
    } else if (source.kind === "git-repository") {
      try { sourceRoot = gitSourceRoot({root, source, cacheRoot, offlineFixture: fixtureMode, fixtureRoot}); }
      catch (error) { excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: `${error.code || "source-fetch-failed"}: ${error.message}`, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null}); continue; }
      if (!sourceRoot) {
        excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
        continue;
      }
      sourceFiles = walkSourceFiles(sourceRoot);
    } else if (source.kind === "official-resource") {
      sourceRoot = path.join(root, "plan/orders/W759/docs/remotion");
      sourceFiles = [path.join(sourceRoot, "docs-license.md")].filter(file => fs.existsSync(file));
    } else {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "unsupported-source-kind", license: source.declaredLicense || "NONE"});
      continue;
    }
    if (!sourceRoot || !fs.existsSync(sourceRoot)) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "pinned-source-not-installed-or-fetched", license: source.declaredLicense || "NONE"});
      continue;
    }
    let dependencyInstall = null;
    let dependencyAudit = null;
    if (source.kind === "git-repository") {
      const hasSupportedLock = fs.existsSync(path.join(sourceRoot, "bun.lock")) || fs.existsSync(path.join(sourceRoot, "package-lock.json"));
      // Legacy offline fixtures without a lockfile model intake parsing only; W782 fixtures exercise the install gate.
      if (!(fixtureMode && !hasSupportedLock)) {
        const prepared = await prepareRemotionSourceDependencies({root, source, sourceRoot});
        dependencyInstalls.push(prepared.record);
        if (prepared.status !== "ready") {
          const reason = String(prepared.reason || prepared.reasonCode || "dependency-install-failed");
          const entryPoints = findRegisteredRootEntries(sourceRoot).map(file => path.relative(sourceRoot, file).replaceAll("\\", "/"));
          if (entryPoints.length) {
            for (const entryPoint of entryPoints) excluded.push({id: `${source.id}:${entryPoint}`, sourceId: source.id,
              title: entryPoint, reasonCode: prepared.reasonCode, reason, entryPoint,
              license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null});
          } else excluded.push({id: source.id, sourceId: source.id, title: source.id, reasonCode: prepared.reasonCode,
            reason, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null});
          continue;
        }
        dependencyInstall = prepared.dependencyInstall;
        dependencyAudit = prepared.record;
      }
    }
    const observed = source.kind === "official-package" ? source.declaredLicense : observedLicense(sourceRoot);
    let manifest;
    try {
      if (source.kind === "git-repository" || source.kind === "official-package" || !Array.isArray(source.compositions)) {
        manifest = await sourceManifest(sourceRoot, source, {workspaceRoot: root, dependencyAudit, fixtureMode});
      } else manifest = {compositions: source.compositions, excluded: []};
    }
    catch (error) { excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: `${error.code || "composition-extraction-failed"}: ${error.message}`, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null}); continue; }
    const compositions = Array.isArray(manifest) ? manifest : manifest.compositions || [];
    excluded.push(...(Array.isArray(manifest?.excluded) ? manifest.excluded.map(row => ({...row, license: observed || source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || source.version || null})) : []));
    if (!compositions.length) {
      if (!manifest?.excluded?.length) excluded.push({id: source.id, sourceId: source.id, title: source.id,
        reasonCode: source.kind === "official-package" || source.kind === "official-resource" ? "not-a-composition" : "no-composition-with-extractable-id-props-schema-and-defaults",
        reason: source.kind === "official-package" ? "official package exports do not contain an independently renderable visual composition"
          : source.kind === "official-resource" ? "official Remotion documentation resource does not register a standalone visual composition"
            : "no-composition-with-extractable-id-props-schema-and-defaults",
        license: observed || source.declaredLicense || "NONE"});
      continue;
    }
    for (const composition of compositions) {
      try {
        const result = compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode, dependencyInstall});
        if (result.item) items.push(result.item);
        else excluded.push({...result.excluded, repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null});
      } catch (error) {
        excluded.push({id: String(composition.id || source.id), sourceId: source.id, title: composition.title || composition.id || source.id,
          reasonCode: error?.code || "composition-extraction-failed", reason: String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 320),
          entryPoint: composition.entryPoint || null, license: observed || source.declaredLicense || "NONE"});
      }
    }
  }
  namespaceDuplicateCompositionIds(items);
  const configRelative = path.isAbsolute(configPath) ? path.relative(root, configFile).replaceAll("\\", "/") : String(configPath).replaceAll("\\", "/");
  const index = {
    schemaVersion: 1,
    kind: "remotion-catalog-index",
    generatedAt: now().toISOString(),
    sourceConfig: configRelative,
    sourceConfigSha256: sha256(fs.readFileSync(configFile)),
    dependencyInstalls: dependencyInstalls.sort((a, b) => String(a.sourceId).localeCompare(String(b.sourceId))),
    items: items.sort((a, b) => a.id.localeCompare(b.id)),
    excluded: excluded.sort((a, b) => String(a.id).localeCompare(String(b.id))),
    counts: {indexed: items.length, excluded: excluded.length},
  };
  const output = relativeFile(root, String(config.output || DEFAULT_INDEX));
  atomicJson(output, index);
  return {status: "built", output: String(config.output || DEFAULT_INDEX), indexHash: sha256(fs.readFileSync(output)),
    items: index.items, excluded: index.excluded, dependencyInstalls: index.dependencyInstalls};
}

function discovery(config) {
  const changes = [];
  const excluded = [];
  for (const source of config.sources || []) {
    if (source.excludedReason || source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE"});
      continue;
    }
    changes.push({id: source.id, name: source.id, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl, ref: source.pinnedRef});
  }
  return {status: "current", changes, excluded};
}

function parseArgs(argv) {
  const options = {only: []};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--config") options.configPath = argv[++index];
    else if (arg === "--fixture-root") options.fixtureRoot = argv[++index];
    else if (arg === "--offline-fixture") options.fixtureMode = true;
    else if (arg === "--items" || arg === "--only") options.only.push(...String(argv[++index] || "").split(/[\s,]+/).filter(Boolean));
    else if (arg === "--discover") options.discover = true;
    else if (arg === "--intake") options.intake = true;
    else if (arg === "--kind") options.kind = argv[++index];
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write("Usage: node build/tools/remotion_library_intake.mjs [--discover|--intake] [--offline-fixture --fixture-root <dir>] [--items <id,...>] [--json]\n");
    return;
  }
  if (options.kind && options.kind !== "remotion-sidecar") throw new Error("--kind must be remotion-sidecar");
  const configFile = options.configPath ? path.resolve(options.configPath) : path.resolve(DEFAULT_CONFIG);
  const config = readJson(configFile, "Remotion library intake config");
  if (options.discover) {
    const result = discovery(config);
    process.stdout.write(options.json ? `${JSON.stringify(result)}\n` : `REMOTION_DISCOVERY sources=${result.changes.length} excluded=${result.excluded.length}\n`);
    return;
  }
  if (!options.intake && !options.fixtureMode) throw new Error("choose --discover, --intake, or --offline-fixture");
  const result = await intakeRemotionLibrary({configPath: configFile, fixtureMode: options.fixtureMode, fixtureRoot: options.fixtureRoot, only: options.only});
  const summary = {status: result.status, output: result.output, indexHash: result.indexHash,
    changes: result.items.map(item => ({id: item.id, name: item.id, license: item.license})),
    dependencyInstalls: result.dependencyInstalls, excluded: result.excluded};
  process.stdout.write(options.json ? `${JSON.stringify(summary)}\n` : `REMOTION_INTAKE indexed=${result.items.length} excluded=${result.excluded.length} indexHash=${result.indexHash}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${String(error?.message || error).replace(/[\r\n]+/g, " ")}\n`); process.exitCode = 1; });
}
