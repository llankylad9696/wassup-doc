import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {appendReuseLedgerRow, reuseComponentDigests, reuseIdentitySha256} from "../../build/tools/lib/reuse_ledger.mjs";
import {reuseLedgerPath} from "../../build/tools/affected_tests.mjs";

const RECORD_NAME = ".tqp_install_identity.json";
const INSTALLED_LOCK_NAME = ".package-lock.json";

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function requireDirectory(directory) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("expected a real directory");
  }
}

function readRegularFile(filePath) {
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("expected a regular file");
  }
  return fs.readFileSync(filePath);
}

function validateArguments(root, npmVersion) {
  if (typeof root !== "string" || root.trim() === "") {
    throw new Error("root is required");
  }
  if (typeof npmVersion !== "string" || npmVersion.trim() === "") {
    throw new Error("npm version is required");
  }
}

export function installIdentity({ root, npmVersion }) {
  validateArguments(root, npmVersion);
  const projectRoot = path.resolve(root);
  const packageLock = readRegularFile(path.join(projectRoot, "package-lock.json"));
  return {
    schemaVersion: 1,
    packageLockSha256: sha256(packageLock),
    nodeVersion: process.version,
    npmVersion: npmVersion.trim(),
    platform: process.platform,
    arch: process.arch,
  };
}

function installedLockHash(nodeModules) {
  return sha256(readRegularFile(path.join(nodeModules, INSTALLED_LOCK_NAME)));
}

function recordPathFor(nodeModules) {
  return path.join(nodeModules, RECORD_NAME);
}

export function recordInstall({ root, npmVersion }) {
  const identity = installIdentity({ root, npmVersion });
  const nodeModules = path.join(path.resolve(root), "node_modules");
  requireDirectory(nodeModules);
  const record = {
    ...identity,
    installedLockSha256: installedLockHash(nodeModules),
  };
  const destination = recordPathFor(nodeModules);
  const temporary = `${destination}.tmp-${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, destination);
  } catch (error) {
    try {
      fs.unlinkSync(temporary);
    } catch {}
    throw error;
  }
  return record;
}

function isValidRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const expectedKeys = [
    "schemaVersion",
    "packageLockSha256",
    "nodeVersion",
    "npmVersion",
    "platform",
    "arch",
    "installedLockSha256",
  ];
  if (Object.keys(value).sort().join("\0") !== expectedKeys.sort().join("\0")) return false;
  return value.schemaVersion === 1
    && /^[a-f0-9]{64}$/.test(value.packageLockSha256)
    && typeof value.nodeVersion === "string" && value.nodeVersion.length > 0
    && typeof value.npmVersion === "string" && value.npmVersion.length > 0
    && typeof value.platform === "string" && value.platform.length > 0
    && typeof value.arch === "string" && value.arch.length > 0
    && /^[a-f0-9]{64}$/.test(value.installedLockSha256);
}

export function checkInstall({ root, npmVersion }) {
  try {
    const identity = installIdentity({ root, npmVersion });
    const nodeModules = path.join(path.resolve(root), "node_modules");
    requireDirectory(nodeModules);

    const recordBytes = readRegularFile(recordPathFor(nodeModules));
    let record;
    try {
      record = JSON.parse(recordBytes.toString("utf8"));
    } catch {
      return { reusable: false, reason: "install identity record is malformed" };
    }
    if (!isValidRecord(record)) {
      return { reusable: false, reason: "install identity record is malformed" };
    }

    const identityMatches = record.schemaVersion === identity.schemaVersion
      && record.packageLockSha256 === identity.packageLockSha256
      && record.nodeVersion === identity.nodeVersion
      && record.npmVersion === identity.npmVersion
      && record.platform === identity.platform
      && record.arch === identity.arch;
    if (!identityMatches) {
      return { reusable: false, reason: "install identity changed" };
    }
    if (installedLockHash(nodeModules) !== record.installedLockSha256) {
      return { reusable: false, reason: "installed lockfile changed" };
    }
    return { reusable: true, reason: "install identity unchanged" };
  } catch {
    return { reusable: false, reason: "install identity could not be verified" };
  }
}

export function recordInstallReuse({root, npmVersion, outcome = "hit", missReason = null, ledgerPath = reuseLedgerPath(path.resolve(root))}) {
  const identity = installIdentity({root, npmVersion});
  let installedLockSha256 = null;
  try { installedLockSha256 = installedLockHash(path.join(path.resolve(root), "node_modules")); } catch {}
  const components = reuseComponentDigests({packageLock: identity.packageLockSha256, node: identity.nodeVersion,
    npm: identity.npmVersion, platform: identity.platform, arch: identity.arch, installedLock: installedLockSha256 || "missing"});
  return appendReuseLedgerRow({ledgerPath, row: {
    step: "preship-install", unitId: "npm-ci", identitySha256: reuseIdentitySha256(components), outcome,
    missReason: outcome === "miss" ? (missReason || "install-identity-changed") : null, componentDigests: components,
  }});
}

function parseCliArguments(args) {
  const [command, rootFlag, root, npmVersionFlag, npmVersion, ...extra] = args;
  if ((command !== "check" && command !== "record")
      || rootFlag !== "--root"
      || npmVersionFlag !== "--npm-version"
      || extra.length > 0) {
    throw new Error("usage: node plan/tools/preship_install_identity.mjs <check|record> --root <dir> --npm-version <v>");
  }
  validateArguments(root, npmVersion);
  return { command, root, npmVersion };
}

function runCli() {
  try {
    const { command, root, npmVersion } = parseCliArguments(process.argv.slice(2));
    if (command === "record") {
      recordInstall({ root, npmVersion });
      recordInstallReuse({root, npmVersion, outcome: "ran"});
      console.log("install identity recorded");
      return 0;
    }
    const result = checkInstall({ root, npmVersion });
    recordInstallReuse({root, npmVersion, outcome: result.reusable ? "hit" : "miss", missReason: result.reusable ? null : "install-identity-changed"});
    console.log(result.reason);
    return result.reusable ? 0 : 3;
  } catch (error) {
    console.error(error.message);
    return process.argv[2] === "check" ? 3 : 1;
  }
}

const modulePath = path.resolve(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"));
if (process.argv[1] && path.resolve(process.argv[1]) === modulePath) {
  process.exitCode = runCli();
}
