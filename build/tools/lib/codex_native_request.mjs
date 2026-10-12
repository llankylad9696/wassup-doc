import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalCodexValue, hashCodexValue, QUALIFIED_CODEX_CLI_PROFILES } from "./codex_admission_catalogue.mjs";
import { resolveEngineRoot } from "./env.mjs";
import {isCodexAccount} from "./codex_accounts.mjs";

export const canonicalJson = value => JSON.stringify(canonicalCodexValue(value));
export const sha256 = value => `sha256:${crypto.createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) || value instanceof Uint8Array ? value : canonicalJson(value)).digest("hex")}`;
const fail = (reason, message = "Codex subscription admission is not qualified") => {
  throw Object.assign(new Error(message), { code: "output-budget-rejected", errorClass: "output-budget-rejected", preDispatch: true, completionStatus: "rejected-before-dispatch", admissionReason: reason });
};
const HASH = /^sha256:[0-9a-f]{64}$/;
function validJsonValue(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || seen.has(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return false;
  seen.add(value);
  const valid = Array.isArray(value) ? value.every(child => validJsonValue(child, seen)) : Object.keys(value).every(key => validJsonValue(value[key], seen));
  seen.delete(value);
  return valid;
}
const inside = (root, target) => { const rel = path.relative(root, target); return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)); };
function realFile(root, file) {
  const resolved = path.resolve(file);
  if (!inside(root, resolved)) fail("CLI_IDENTITY_CHANGED");
  let current = path.parse(resolved).root;
  for (const part of path.relative(current, resolved).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = fs.lstatSync(current);
    if (info.isSymbolicLink()) fail("CLI_IDENTITY_CHANGED");
  }
  if (!fs.statSync(resolved).isFile()) fail("CLI_IDENTITY_CHANGED");
  return resolved;
}
function fileDigest(file) { return sha256(fs.readFileSync(file)); }

export function resolvePinnedCodexLauncher({ root, platform = process.platform, arch = process.arch } = {}) {
  if (!root) fail("CLI_INSTALLATION_MISSING");
  let base = path.resolve(root, "build/runtime/tools/codex-cli");
  if (!fs.existsSync(base)) fail("CLI_INSTALLATION_MISSING");
  let realBase, pkgFile, pkg;
  try {
    realBase = fs.realpathSync(base);
    // A channel project shares the engine toolchain through its build/runtime/tools link (2026-10-10: every channel
    // Luna call failed CLI_IDENTITY_CHANGED). Accept exactly the engine's own install and continue on its real path,
    // where realFile still refuses any further link.
    const engineBase = path.resolve(resolveEngineRoot(root), "build/runtime/tools/codex-cli");
    if (realBase !== base && realBase === engineBase && fs.realpathSync(engineBase) === engineBase) base = realBase;
    if (realBase !== base) fail("CLI_IDENTITY_CHANGED");
    pkgFile = realFile(base, path.join(base, "node_modules/@openai/codex/package.json"));
    pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  } catch (error) { if (error?.admissionReason) throw error; fail("CLI_INSTALLATION_MISSING"); }
  if (typeof pkg.version !== "string" || !pkg.version || !pkg.bin || Array.isArray(pkg.bin)) fail("CLI_IDENTITY_CHANGED");
  const rel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin.codex;
  if (typeof rel !== "string" || path.isAbsolute(rel)) fail("CLI_IDENTITY_CHANGED");
  let wrapper;
  try { wrapper = realFile(base, path.resolve(path.dirname(pkgFile), rel)); } catch (error) { if (error?.admissionReason) throw error; fail("CLI_IDENTITY_CHANGED"); }
  const targets = {
    "win32-x64": ["codex-win32-x64", "x86_64-pc-windows-msvc", "codex.exe"],
    "win32-arm64": ["codex-win32-arm64", "aarch64-pc-windows-msvc", "codex.exe"],
    "linux-x64": ["codex-linux-x64", "x86_64-unknown-linux-musl", "codex"],
    "linux-arm64": ["codex-linux-arm64", "aarch64-unknown-linux-musl", "codex"],
    "darwin-x64": ["codex-darwin-x64", "x86_64-apple-darwin", "codex"],
    "darwin-arm64": ["codex-darwin-arm64", "aarch64-apple-darwin", "codex"],
  };
  const key = `${platform}-${arch}`, target = targets[key];
  if (!target) fail("CLI_IDENTITY_CHANGED");
  const [optionalName, triple, executable] = target;
  const packageRoot = path.dirname(pkgFile);
  const candidates = [
    { kind: "legacy", nativeDir: path.join(packageRoot, "vendor", key) },
    { kind: "npm", packageDir: path.join(packageRoot, "node_modules/@openai", optionalName) },
    { kind: "npm", packageDir: path.join(base, "node_modules/@openai", optionalName) },
  ];
  const valid = [];
  for (const candidate of candidates) {
    try {
      if (candidate.kind === "legacy") {
        const entries = fs.readdirSync(candidate.nativeDir).map(name => path.join(candidate.nativeDir, name)).filter(file => {
          try { return fs.lstatSync(file).isFile(); } catch { return false; }
        });
        if (entries.length !== 1) continue;
        valid.push({ kind: "legacy", native: realFile(base, entries[0]), manifestFiles: [] });
        continue;
      }
      const optionalDependencies = pkg.optionalDependencies, dependencyName = `@openai/${optionalName}`;
      if (pkg.name !== "@openai/codex" || !optionalDependencies || typeof optionalDependencies[dependencyName] !== "string") continue;
      const platformPackageFile = realFile(base, path.join(candidate.packageDir, "package.json"));
      const platformPackage = JSON.parse(fs.readFileSync(platformPackageFile, "utf8"));
      const declared = optionalDependencies[dependencyName];
      // npm alias layout (docs.npmjs.com package-spec "Aliases": <alias>@npm:<name>): codex >= 0.15x declares
      // "@openai/codex-win32-x64": "npm:@openai/codex@<version>-win32-x64", so the alias folder holds the registry
      // package @openai/codex at <version>-<platform-arch>. Accept exactly that; anything else is a changed identity.
      const alias = /^npm:(@openai\/codex)@(.+)$/.exec(declared);
      const aliasOk = alias && platformPackage.name === alias[1] && platformPackage.version === alias[2] && alias[2] === `${pkg.version}-${optionalName.replace(/^codex-/, "")}`;
      const legacyOk = platformPackage.name === `@openai/${optionalName}` && platformPackage.version === declared && platformPackage.version === pkg.version;
      if (!aliasOk && !legacyOk) fail("CLI_IDENTITY_CHANGED");
      const native = realFile(base, path.join(candidate.packageDir, "vendor", triple, "bin", executable));
      valid.push({ kind: "npm", packageDir: candidate.packageDir, native, manifestFiles: [platformPackageFile] });
    } catch (error) { if (error?.admissionReason) throw error; }
  }
  // A present but invalid supported npm layout is a changed identity, never a reason to fall
  // back to another executable or to the legacy fixture layout.
  const npmLocations = candidates.slice(1).filter(candidate => fs.existsSync(candidate.packageDir));
  const validNpmLocations = valid.filter(candidate => candidate.kind === "npm").length;
  if (valid.length !== 1 || (npmLocations.length > 0 && (valid[0]?.kind !== "npm" || validNpmLocations !== npmLocations.length))) fail(valid.length ? "CLI_IDENTITY_CHANGED" : "CLI_INSTALLATION_MISSING");
  const selected = valid[0], native = selected.native;
  const node = realFile(path.dirname(process.execPath), process.execPath);
  const files = [pkgFile, wrapper, native, node, ...selected.manifestFiles].sort();
  const manifest = Object.freeze({ schemaVersion: 1, platform, arch, version: pkg.version, files: files.map(file => Object.freeze({ path: path.relative(base, file).replaceAll("\\", "/"), hash: fileDigest(file) })) });
  return Object.freeze({ base, packagePath: pkgFile, wrapper, native, version: pkg.version, platform, arch, manifest, launcherHash: sha256(manifest), command: process.execPath, args: Object.freeze([wrapper]), files: Object.freeze(files) });
}

export function buildCodexEnvelope({ model, reasoningEffort, accountId, transport, systemText, userText, responseContract, requestedOutputTokens, reservationTokens, configurationManifestHash = null, inputManifestHash = null, requestManifest = null }) {
  if (!/^(gpt-6-luna|gpt-6-astra|gpt-6-sol)$/.test(model || "") || !["medium", "high"].includes(reasoningEffort) || !["codex-exec", "codex-session"].includes(transport) || !isCodexAccount(accountId) || typeof systemText !== "string" || typeof userText !== "string" || !Number.isSafeInteger(requestedOutputTokens) || requestedOutputTokens < 1 || !Number.isSafeInteger(reservationTokens) || reservationTokens < requestedOutputTokens || (configurationManifestHash !== null && !HASH.test(configurationManifestHash)) || (inputManifestHash !== null && !HASH.test(inputManifestHash)) || !validJsonValue(responseContract === undefined ? null : responseContract) || (requestManifest !== null && (!requestManifest || typeof requestManifest !== "object" || Array.isArray(requestManifest) || !validJsonValue(requestManifest)))) fail("ADMISSION_EVIDENCE_INVALID");
  return Object.freeze(canonicalCodexValue({ schemaVersion: 1, model, reasoningEffort, accountId, transport, systemText, userText, responseContract: responseContract === undefined ? null : responseContract, requestedOutputTokens, reservationTokens, configurationManifestHash, inputManifestHash, requestManifest }));
}

export async function inspectCodexProfile({ model, launcher, profiles = QUALIFIED_CODEX_CLI_PROFILES, dependencies = {} } = {}) {
  const profile = profiles.find(row => row.model === model && row.launcherHash === launcher?.launcherHash && row.platform === launcher?.platform && row.version === launcher?.version);
  if (!profile || typeof dependencies.inspectProfile !== "function") fail("INPUT_MEASUREMENT_UNQUALIFIED");
  const reviewed = await dependencies.inspectProfile({ profile, launcher });
  if (!reviewed || reviewed.profileHash !== sha256(profile) || reviewed.launcherHash !== launcher.launcherHash || reviewed.version !== launcher.version) fail("ADMISSION_EVIDENCE_INVALID");
  return Object.freeze({ ...profile, ...reviewed });
}

export async function measurePreparedRequest({ envelope, launcher, profile, dependencies = {}, clock = Date.now } = {}) {
  if (!envelope || !launcher?.launcherHash || !profile || profile.measurement?.kind !== "offline-cli" || typeof profile.measurement.implementationHash !== "string" || !HASH.test(profile.measurement.implementationHash) || typeof dependencies.measure !== "function") fail("INPUT_MEASUREMENT_UNQUALIFIED");
  const exactRequest = canonicalJson(envelope);
  const measured = await dependencies.measure({ envelope, exactRequest, launcher, profile });
  if (!Number.isSafeInteger(measured?.inputTokens) || measured.inputTokens < 0 || (measured.inputTokens === 0 && exactRequest.length > 0 && profile.measurement.zeroInputIsValid !== true) || measured.coverage !== "complete-model-request" || measured.source !== "codex-cli-offline-v1") fail("ADMISSION_EVIDENCE_INVALID");
  const measuredAt = measured.measuredAt || new Date(clock()).toISOString(), expiresAt = measured.expiresAt || new Date(clock() + 60_000).toISOString();
  if (!Number.isFinite(Date.parse(measuredAt)) || Date.parse(measuredAt) > clock() || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= clock()) fail("ADMISSION_EVIDENCE_INVALID");
  const metadata = { inputTokens: measured.inputTokens, source: "codex-cli-offline-v1", requestHash: sha256(exactRequest), launcherHash: launcher.launcherHash, implementationHash: profile.measurement.implementationHash, model: envelope.model, accountId: envelope.accountId, transport: envelope.transport, measuredAt, expiresAt, coverage: "complete-model-request" };
  return Object.freeze({ ...metadata, evidenceHash: hashCodexValue(metadata) });
}

export function assembleCodexArgv({ launcher, model, reasoningEffort, outputPath, reservation, extraArgs = [] } = {}) {
  const control = reservation?.cliControl;
  if (!launcher?.args || !["gpt-6-luna", "gpt-6-astra", "gpt-6-sol"].includes(model) || !["medium", "high"].includes(reasoningEffort) || typeof outputPath !== "string" || !Number.isSafeInteger(reservation?.tokens) || reservation.tokens < 1 || !control || !["flag", "config"].includes(control.kind) || typeof control.name !== "string" || !control.name || /[\r\n\0]/.test(control.name) || !Array.isArray(extraArgs) || extraArgs.some(x => typeof x !== "string")) fail("NATIVE_RESERVATION_UNQUALIFIED");
  const native = control.kind === "flag" ? [control.name, String(reservation.tokens)] : ["-c", `${control.name}=${reservation.tokens}`];
  return [...launcher.args, "exec", "--json", "--ephemeral", "-m", model, "-s", "read-only", ...native, ...extraArgs, "-o", outputPath, "-"];
}
export function verifyLauncherUnchanged(expected, current) { if (!expected?.launcherHash || expected.launcherHash !== current?.launcherHash) fail("CLI_IDENTITY_CHANGED"); return true; }
export function verifyMeasurementEvidence(measurement, envelope, launcher, clock = Date.now) {
  if (!measurement || measurement.requestHash !== sha256(canonicalJson(envelope)) || measurement.launcherHash !== launcher?.launcherHash || measurement.model !== envelope.model || measurement.accountId !== envelope.accountId || measurement.transport !== envelope.transport || measurement.coverage !== "complete-model-request" || !Number.isSafeInteger(measurement.inputTokens) || measurement.inputTokens < 0 || !HASH.test(measurement.evidenceHash || "") || !Number.isFinite(Date.parse(measurement.expiresAt || "")) || Date.parse(measurement.expiresAt) <= clock()) fail("ADMISSION_EVIDENCE_INVALID");
  const { evidenceHash, ...body } = measurement;
  if (hashCodexValue(body) !== evidenceHash) fail("ADMISSION_EVIDENCE_INVALID");
  return true;
}
