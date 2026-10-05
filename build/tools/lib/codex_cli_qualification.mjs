import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { hashCodexValue } from "./codex_admission_catalogue.mjs";
import { resolvePinnedCodexLauncher } from "./codex_native_request.mjs";

const MODELS = new Set(["gpt-6-luna", "gpt-6-astra", "gpt-6-sol"]);
const REASONS = ["CLI_INSTALLATION_MISSING", "CLI_IDENTITY_CHANGED", "NATIVE_RESERVATION_UNQUALIFIED", "INPUT_MEASUREMENT_UNQUALIFIED", "ADMISSION_EVIDENCE_INVALID"];
const SCHEMA_KEYS = ["schemaVersion", "model", "transport", "status", "observedAt", "validUntil", "launcher", "inspection", "supportsOutputReservation", "reservationControl", "reservationControlMapping", "measurement", "providerMaxOutputTokens", "contextWindow", "qualificationHash", "blockers", "evidenceHash"];
const HASH = /^sha256:[0-9a-f]{64}$/;
const inside = (root, target) => { const rel = path.relative(root, target); return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`)); };
const digest = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const fixedInspectionError = () => Object.assign(new Error("Codex CLI inspection failed"), { code: "INSPECTION_ERROR" });

function noLinks(root, target, { allowMissingLeaf = false } = {}) {
  if (!inside(root, target)) throw fixedInspectionError();
  const relative = path.relative(root, target), parts = relative.split(path.sep).filter(Boolean);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    let info;
    try { info = fs.lstatSync(current); } catch (error) { if (allowMissingLeaf && i === parts.length - 1 && error.code === "ENOENT") return; throw fixedInspectionError(); }
    if (info.isSymbolicLink() || (i < parts.length - 1 && !info.isDirectory())) throw fixedInspectionError();
    if (i === parts.length - 1 && !info.isDirectory() && !info.isFile()) throw fixedInspectionError();
  }
}
function containedQualificationDir(root) {
  const dir = path.resolve(root, ".tmp/codex-qualification");
  const tmp = path.resolve(root, ".tmp");
  if (!inside(path.resolve(root), dir)) throw fixedInspectionError();
  fs.mkdirSync(tmp, { recursive: true });
  noLinks(path.resolve(root), tmp);
  fs.mkdirSync(dir, { recursive: true });
  noLinks(path.resolve(root), dir);
  return dir;
}
function safeObservationPath(root, file, { mustExist = false } = {}) {
  const dir = containedQualificationDir(root), resolved = path.resolve(root, file);
  if (!inside(dir, resolved) || resolved === dir) throw fixedInspectionError();
  noLinks(path.resolve(root), resolved, { allowMissingLeaf: !mustExist });
  if (mustExist && !fs.statSync(resolved).isFile()) throw fixedInspectionError();
  return { dir, file: resolved };
}
function normalizedVersion(output) {
  const match = String(output || "").match(/(?:^|\s)codex-cli\s+(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s|$)/);
  return match ? `codex-cli ${match[1]}` : null;
}
function cleanHelp(value) {
  return String(value || "").replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/)
    .filter(line => !/(?:token|api[_ -]?key|authorization|bearer|password|secret)\s*[:=]/i.test(line))
    .map(line => line.replace(/[A-Z]:\\[^\s]+/g, "<path>").replace(/\/[^\s]+/g, match => match.startsWith("--") ? match : "<path>").slice(0, 2000))
    .join("\n").slice(0, 250_000);
}
function childEnv(scratch) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/(?:API[_-]?KEY|AUTH|TOKEN|SECRET|PASSWORD|BASE[_-]?URL|PROVIDER|ENDPOINT)/i.test(key) || /^(?:OPENAI|ANTHROPIC|AZURE|GOOGLE|GEMINI|CODEX)_/i.test(key)) delete env[key];
  for (const key of ["CODEX_HOME", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TMP", "TEMP", "TMPDIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"]) delete env[key];
  env.CODEX_HOME = path.join(scratch, "home");
  env.HOME = env.USERPROFILE = env.CODEX_HOME;
  env.APPDATA = path.join(scratch, "appdata"); env.LOCALAPPDATA = path.join(scratch, "localappdata");
  env.TMP = env.TEMP = env.TMPDIR = path.join(scratch, "tmp");
  env.XDG_CACHE_HOME = path.join(scratch, "cache"); env.XDG_CONFIG_HOME = path.join(scratch, "config"); env.XDG_DATA_HOME = path.join(scratch, "data");
  for (const key of [env.CODEX_HOME, env.APPDATA, env.LOCALAPPDATA, env.TMP, env.XDG_CACHE_HOME, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME]) fs.mkdirSync(key, { recursive: true });
  return env;
}
function defaultInspectProcess(file, args, options) {
  const result = spawnSync(file, args, { ...options, shell: false, windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024, encoding: "utf8" });
  if (result.error || result.status !== 0 || result.signal) throw fixedInspectionError();
  return { stdout: result.stdout || "", stderr: result.stderr || "", status: result.status };
}
function observationBody({ model, observedAt, launcher, inspection, status, blockers }) {
  return { schemaVersion: 1, model, transport: "codex-exec", status, observedAt, validUntil: null,
    launcher, inspection, supportsOutputReservation: false, reservationControl: null, reservationControlMapping: null,
    measurement: null, providerMaxOutputTokens: null, contextWindow: null, qualificationHash: null, blockers };
}

export async function inspectInstalledCodexCli({ root, model = "gpt-6-luna", clock = Date.now, inspectProcess } = {}) {
  if (!root || !MODELS.has(model) || typeof clock !== "function") throw fixedInspectionError();
  let before = null, scratch = null, outputDir = null, versionText = null, versionOutputHash = null, execHelpHash = null;
  try {
    outputDir = containedQualificationDir(root);
    scratch = fs.mkdtempSync(path.join(outputDir, "inspect-"));
    noLinks(outputDir, scratch);
    const env = childEnv(scratch);
    try { before = resolvePinnedCodexLauncher({ root }); }
    catch (error) {
      if (error?.admissionReason === "CLI_INSTALLATION_MISSING") return makeErrorObservation(model, clock, ["CLI_INSTALLATION_MISSING"]);
      if (error?.admissionReason === "CLI_IDENTITY_CHANGED") return makeErrorObservation(model, clock, ["CLI_IDENTITY_CHANGED"]);
      throw error;
    }
    const run = inspectProcess || defaultInspectProcess;
    const versionResult = await run(before.native, ["--version"], { env, cwd: scratch, shell: false, windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024 });
    if (!versionResult || (versionResult.status !== undefined && versionResult.status !== 0) || versionResult.error || versionResult.signal) throw fixedInspectionError();
    const helpResult = await run(before.native, ["exec", "--help"], { env, cwd: scratch, shell: false, windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024 });
    if (!helpResult || (helpResult.status !== undefined && helpResult.status !== 0) || helpResult.error || helpResult.signal) throw fixedInspectionError();
    const combinedSize = Buffer.byteLength(versionResult?.stdout || "") + Buffer.byteLength(versionResult?.stderr || "") + Buffer.byteLength(helpResult?.stdout || "") + Buffer.byteLength(helpResult?.stderr || "");
    if (combinedSize > 1024 * 1024) throw fixedInspectionError();
    versionText = normalizedVersion(versionResult?.stdout);
    versionOutputHash = versionText ? digest(versionText) : null;
    const helpText = cleanHelp(helpResult?.stdout);
    execHelpHash = digest(helpText);
    if (!versionText || versionText !== `codex-cli ${before.version}`) return makeErrorObservation(model, clock, ["ADMISSION_EVIDENCE_INVALID"], { launcher: launcherObservation(before), inspection: inspectionObservation(versionText, versionOutputHash, execHelpHash) });
    let after;
    try { after = resolvePinnedCodexLauncher({ root }); } catch { return makeErrorObservation(model, clock, ["CLI_IDENTITY_CHANGED"], { launcher: launcherObservation(before), inspection: inspectionObservation(versionText, versionOutputHash, execHelpHash) }); }
    if (before.launcherHash !== after.launcherHash) return makeErrorObservation(model, clock, ["CLI_IDENTITY_CHANGED"], { launcher: launcherObservation(before), inspection: inspectionObservation(versionText, versionOutputHash, execHelpHash) });
    const launcher = launcherObservation(before);
    const inspection = inspectionObservation(versionText, versionOutputHash, execHelpHash);
    return makeObservation(observationBody({ model, observedAt: new Date(clock()).toISOString(), launcher, inspection, status: "unsupported", blockers: ["NATIVE_RESERVATION_UNQUALIFIED", "INPUT_MEASUREMENT_UNQUALIFIED"] }));
  } catch {
    return makeErrorObservation(model, clock, ["ADMISSION_EVIDENCE_INVALID"], { launcher: before ? launcherObservation(before) : null, inspection: inspectionObservation(versionText, versionOutputHash, execHelpHash) });
  } finally {
    if (scratch && outputDir) {
      try { noLinks(outputDir, scratch); fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
    }
  }
}
function launcherObservation(launcher) { return launcher ? { version: launcher.version, platform: launcher.platform, arch: launcher.arch, launcherHash: launcher.launcherHash, manifest: launcher.manifest } : null; }
function inspectionObservation(versionText = null, versionOutputHash = null, execHelpHash = null) { return { versionText, versionOutputHash, execHelpHash, configEvidence: "not-version-qualified", liveProbe: "not-run" }; }
function makeErrorObservation(model, clock, blockers, { launcher = null, inspection = inspectionObservation() } = {}) {
  return makeObservation(observationBody({ model, observedAt: new Date(clock()).toISOString(), launcher, inspection, status: "inspection-error", blockers }));
}
function makeObservation(body) { return { ...body, evidenceHash: hashCodexValue(body) }; }

export function validateCodexQualificationObservation(value, { clock = Date.now } = {}) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...SCHEMA_KEYS].sort().join(",")) return { ok: false, errors: ["observation schema fields are missing or unknown"] };
  if (value.schemaVersion !== 1 || !MODELS.has(value.model) || value.transport !== "codex-exec" || !["unsupported", "inspection-error"].includes(value.status)) errors.push("observation identity is invalid");
  if (typeof value.observedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.observedAt) || !Number.isFinite(Date.parse(value.observedAt))) errors.push("observation date is invalid");
  else if (!Number.isFinite(clock()) || Date.parse(value.observedAt) > clock()) errors.push("observation date is in the future");
  if (value.validUntil !== null || value.supportsOutputReservation !== false || value.reservationControl !== null || value.reservationControlMapping !== null || value.measurement !== null || value.providerMaxOutputTokens !== null || value.contextWindow !== null || value.qualificationHash !== null) errors.push("unsupported observation contains qualification fields");
  if (!Array.isArray(value.blockers) || !value.blockers.length || value.blockers.some((item, i) => !REASONS.includes(item) || value.blockers.indexOf(item) !== i)) errors.push("observation blockers are invalid");
  const { evidenceHash, ...body } = value;
  if (!HASH.test(evidenceHash || "") || hashCodexValue(body) !== evidenceHash) errors.push("observation evidence hash is invalid");
  if (!value.launcher) {
    if (value.status !== "inspection-error" || !value.blockers.includes("CLI_INSTALLATION_MISSING") && !value.blockers.includes("CLI_IDENTITY_CHANGED")) errors.push("missing launcher does not describe an inspection error");
    const i = value.inspection;
    if (!i || Object.keys(i).sort().join(",") !== ["versionText", "versionOutputHash", "execHelpHash", "configEvidence", "liveProbe"].sort().join(",") || i.versionText !== null || i.versionOutputHash !== null || i.execHelpHash !== null || i.configEvidence !== "not-version-qualified" || i.liveProbe !== "not-run") errors.push("unavailable launcher has inspection data");
  } else {
    const l = value.launcher, i = value.inspection;
    const manifestKeys = ["schemaVersion", "platform", "arch", "version", "files"].sort().join(",");
    const manifestValid = l.manifest && Object.keys(l.manifest).sort().join(",") === manifestKeys && l.manifest.schemaVersion === 1 && l.manifest.platform === l.platform && l.manifest.arch === l.arch && l.manifest.version === l.version && Array.isArray(l.manifest.files) && l.manifest.files.length >= 4 && l.manifest.files.every(file => file && Object.keys(file).sort().join(",") === "hash,path" && typeof file.path === "string" && !path.isAbsolute(file.path) && HASH.test(file.hash || ""));
    if (Object.keys(l).sort().join(",") !== ["version", "platform", "arch", "launcherHash", "manifest"].sort().join(",") || typeof l.version !== "string" || !l.version || !["win32", "linux", "darwin"].includes(l.platform) || !["x64", "arm64"].includes(l.arch) || !HASH.test(l.launcherHash || "") || !manifestValid || l.launcherHash !== hashCodexValue(l.manifest)) errors.push("launcher identity is invalid");
    const inspectionKeys = ["versionText", "versionOutputHash", "execHelpHash", "configEvidence", "liveProbe"].sort().join(",");
    const hashesValid = (i?.versionOutputHash === null || HASH.test(i?.versionOutputHash || "")) && (i?.execHelpHash === null || HASH.test(i?.execHelpHash || ""));
    const versionValid = i?.versionText === null || (typeof i?.versionText === "string" && /^codex-cli \d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(i.versionText) && HASH.test(i.versionOutputHash || ""));
    if (!i || Object.keys(i).sort().join(",") !== inspectionKeys || i.configEvidence !== "not-version-qualified" || i.liveProbe !== "not-run" || !hashesValid || !versionValid || (value.status === "unsupported" && (i.versionText !== `codex-cli ${l.version}` || !HASH.test(i.execHelpHash || "")))) errors.push("inspection evidence is invalid");
    if (value.status === "unsupported" && (!value.blockers.includes("NATIVE_RESERVATION_UNQUALIFIED") || !value.blockers.includes("INPUT_MEASUREMENT_UNQUALIFIED"))) errors.push("inspected installation lacks capability blockers");
  }
  return { ok: errors.length === 0, errors };
}

function redactObservation(observation) {
  if (!observation || typeof observation !== "object") return observation;
  return JSON.parse(JSON.stringify(observation, (key, value) => typeof value === "string" ? value.replace(/(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}/g, "[REDACTED]") : value));
}
export function writeCodexQualificationObservation({ root, output, observation } = {}) {
  const { dir, file } = safeObservationPath(root, output);
  const redacted = redactObservation(observation), { evidenceHash: _ignored, ...body } = redacted || {};
  const value = { ...body, evidenceHash: hashCodexValue(body) };
  const validation = validateCodexQualificationObservation(value);
  if (!validation.ok) throw Object.assign(new Error("invalid Codex qualification observation"), { code: "OBSERVATION_INVALID", errors: validation.errors });
  const temp = path.join(dir, `.observation-${crypto.randomUUID()}.tmp`);
  noLinks(dir, temp, { allowMissingLeaf: true });
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    noLinks(dir, file, { allowMissingLeaf: true });
    fs.renameSync(temp, file);
  } catch { try { if (fs.existsSync(temp) && !fs.lstatSync(temp).isSymbolicLink()) fs.unlinkSync(temp); } catch {} throw Object.assign(new Error("observation write failed"), { code: "OBSERVATION_WRITE_FAILED" }); }
  return file;
}
