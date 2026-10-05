import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalCodexValue, hashCodexValue, QUALIFIED_CODEX_CLI_PROFILES } from "./codex_admission_catalogue.mjs";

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
  const base = path.resolve(root, "build/runtime/tools/codex-cli");
  if (!fs.existsSync(base)) fail("CLI_INSTALLATION_MISSING");
  let realBase, pkgFile, pkg;
  try {
    realBase = fs.realpathSync(base);
    if (realBase !== base) fail("CLI_IDENTITY_CHANGED");
    pkgFile = realFile(base, path.join(base, "node_modules/@openai/codex/package.json"));
    pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  } catch (error) { if (error?.admissionReason) throw error; fail("CLI_INSTALLATION_MISSING"); }
  if (typeof pkg.version !== "string" || !pkg.version || !pkg.bin || Array.isArray(pkg.bin)) fail("CLI_IDENTITY_CHANGED");
  const rel = typeof pkg.bin === "string" ? pkg.bin : pkg.bin.codex;
  if (typeof rel !== "string" || path.isAbsolute(rel)) fail("CLI_IDENTITY_CHANGED");
  let wrapper;
  try { wrapper = realFile(base, path.resolve(path.dirname(pkgFile), rel)); } catch (error) { if (error?.admissionReason) throw error; fail("CLI_IDENTITY_CHANGED"); }
  const knownPlatforms = new Set(["win32-x64", "win32-arm64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]);
  const triplet = `${platform}-${arch}`;
  if (!knownPlatforms.has(triplet)) fail("CLI_IDENTITY_CHANGED");
  const nativeDir = path.join(base, "node_modules/@openai/codex/vendor", triplet);
  let native;
  try {
    const entries = fs.readdirSync(nativeDir).map(name => path.join(nativeDir, name)).filter(file => {
      try { return fs.lstatSync(file).isFile(); } catch { return false; }
    });
    if (entries.length !== 1) fail("CLI_IDENTITY_CHANGED");
    native = realFile(base, entries[0]);
  } catch (error) { if (error?.admissionReason) throw error; fail("CLI_INSTALLATION_MISSING"); }
  const node = realFile(path.dirname(process.execPath), process.execPath);
  const files = [pkgFile, wrapper, native, node].sort();
  const manifest = Object.freeze({ schemaVersion: 1, platform, arch, version: pkg.version, files: files.map(file => Object.freeze({ path: path.relative(base, file).replaceAll("\\", "/"), hash: fileDigest(file) })) });
  return Object.freeze({ base, packagePath: pkgFile, wrapper, native, version: pkg.version, platform, arch, manifest, launcherHash: sha256(manifest), command: process.execPath, args: Object.freeze([wrapper]), files: Object.freeze(files) });
}

export function buildCodexEnvelope({ model, reasoningEffort, accountId, transport, systemText, userText, responseContract, requestedOutputTokens, reservationTokens, configurationManifestHash = null, inputManifestHash = null, requestManifest = null }) {
  if (!/^(gpt-6-luna|gpt-6-astra|gpt-6-sol)$/.test(model || "") || !["medium", "high"].includes(reasoningEffort) || !["codex-exec", "codex-session"].includes(transport) || !["codex-a", "codex-b"].includes(accountId) || typeof systemText !== "string" || typeof userText !== "string" || !Number.isSafeInteger(requestedOutputTokens) || requestedOutputTokens < 1 || !Number.isSafeInteger(reservationTokens) || reservationTokens < requestedOutputTokens || (configurationManifestHash !== null && !HASH.test(configurationManifestHash)) || (inputManifestHash !== null && !HASH.test(inputManifestHash)) || !validJsonValue(responseContract === undefined ? null : responseContract) || (requestManifest !== null && (!requestManifest || typeof requestManifest !== "object" || Array.isArray(requestManifest) || !validJsonValue(requestManifest)))) fail("ADMISSION_EVIDENCE_INVALID");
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
