import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// npm.cmd cannot be spawned with shell:false on Windows (Node refuses .cmd without a shell), so the
// npm CLI entry is run through the current node binary instead; a failed run is reported, never empty.
function npmInvocation(args) {
  const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (process.platform === "win32" && fs.existsSync(cli)) return { command: process.execPath, args: [cli, ...args] };
  return { command: process.platform === "win32" ? "npm.cmd" : "npm", args };
}

const CHANGELOGS = { "maplibre-gl": "https://github.com/maplibre/maplibre-gl-js/releases", pmtiles: "https://github.com/protomaps/PMTiles/releases", three: "https://github.com/mrdoob/three.js/releases", d3: "https://github.com/d3/d3/releases", "puppeteer-core": "https://github.com/puppeteer/puppeteer/releases", sharp: "https://github.com/lovell/sharp/releases", "ffmpeg-static": "https://github.com/eugeneware/ffmpeg-static/releases" };
const text = (value) => String(value ?? "").trim();
const safe = (value, secrets = [], limit = 12000) => secrets.reduce((out, secret) => out.split(String(secret)).join("[REDACTED]"), text(value)).replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]").slice(0, limit);

function command({ command, args, cwd, env, timeoutMs = 30000, spawn = spawnSync, secrets = [], outputLimit = 12000 }) {
  const result = spawn(command, args, { cwd, env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, signal: result.signal || null, stdout: safe(result.stdout, secrets, outputLimit), stderr: safe(result.stderr, secrets), error: result.error ? safe(result.error.message, secrets) : null };
}

export function trackedAutoAdoptPackages(root = process.cwd()) {
  const policyPath = path.join(root, "build", "config", "maintenance_policy.json");
  let policy;
  try { policy = JSON.parse(fs.readFileSync(policyPath, "utf8")); }
  catch (error) { throw new Error(`maintenance dependencies cannot read auto-adopt package policy: ${error.message}`); }
  const packages = policy?.autoAdopt?.packages;
  if (!Array.isArray(packages) || !packages.length || packages.some(name => typeof name !== "string" || !name.trim()) || new Set(packages).size !== packages.length) {
    throw new Error("maintenance dependencies require a nonempty, unique autoAdopt.packages list");
  }
  const projectPath = path.join(root, "package.json");
  const project = JSON.parse(fs.readFileSync(projectPath, "utf8"));
  const excluded = new Set(policy.autoAdopt.excludedPackages || []);
  const missing = packages.filter(name => excluded.has(name) || !(name in (project.dependencies || {}) || name in (project.devDependencies || {})));
  if (missing.length) throw new Error(`maintenance dependency policy includes excluded or untracked packages: ${missing.join(", ")}`);
  return [...packages];
}

// npm outdated --json gives an ARRAY for a package listed by several dependents (2026-10-27: remotion, @remotion/*, sharp,
// three). The engine adopts the top-level install, so read the row whose location is <root>/node_modules/<name>; a package
// with no top-level row is not something auto-adopt changes and is left out.
function topLevelRow(name, row) {
  if (!Array.isArray(row)) return row;
  const suffix = ["node_modules", ...name.split("/")].join("/");
  // Top level = exactly one node_modules segment; a nested copy (.../x/node_modules/<name>) ends the same way.
  return row.find(entry => { const location = String(entry?.location || "").replaceAll("\\", "/"); return location.endsWith(`/${suffix}`) && location.split("/node_modules/").length === 2; }) || null;
}

function packageRows(doc, tracked) {
  if (!doc || typeof doc !== "object") return [];
  return Object.entries(doc).map(([name, rawRow]) => [name, topLevelRow(name, rawRow)]).filter(([, row]) => row).map(([name, row]) => ({ name, current: row?.current || null, wanted: row?.wanted || null, latest: row?.latest || null, type: row?.type || null, url: `https://www.npmjs.com/package/${encodeURIComponent(name)}`, changelog: CHANGELOGS[name] || `https://www.npmjs.com/package/${encodeURIComponent(name)}?activeTab=versions` })).filter((row) => tracked.includes(row.name));
}

function npmPayloadError(doc) {
  const error = doc?.error;
  if (!error) return null;
  if (typeof error === "string") return error;
  return [error.code, error.summary, error.message, error.detail].filter(Boolean).join(": ") || "npm returned a structured error";
}

export function collectDependencies({ root = process.cwd(), spawn = spawnSync, env = process.env, secrets = [] } = {}) {
  let packages = [];
  const failures = [];
  try { packages = trackedAutoAdoptPackages(root); }
  catch (error) { failures.push({ check: "auto-adopt-package-policy", error: safe(error.message, secrets) }); }
  const outdatedRun = packages.length
    // Machine-readable output is never truncated (the 12 KB default cut 19.5 KB of rows mid-JSON on 2026-10-27).
    ? command({ ...npmInvocation(["outdated", "--json", ...packages]), cwd: root, env, spawn, secrets, timeoutMs: 90000, outputLimit: 16 * 1024 * 1024 })
    : { status: null, stdout: "", stderr: "", error: "tracked auto-adopt package set is unavailable" };
  let outdated = {};
  try { outdated = outdatedRun.stdout ? JSON.parse(outdatedRun.stdout) : {}; } catch { outdated = { _parseError: true }; }
  const auditRun = command({ ...npmInvocation(["audit", "--omit=dev", "--json"]), cwd: root, env, spawn, secrets, timeoutMs: 90000, outputLimit: 16 * 1024 * 1024 });
  let audit = {};
  try { audit = auditRun.stdout ? JSON.parse(auditRun.stdout) : { _parseError: true }; } catch { audit = { _parseError: true }; }
  const python = command({ command: process.platform === "win32" ? "python.exe" : "python3", args: ["-c", "import sys; print(sys.version.split()[0]);\ntry:\n import cv2; print('opencv='+str(cv2.__version__))\nexcept Exception as e: print('opencv=unavailable')"], cwd: root, env, spawn, secrets });
  const proposals = packageRows(outdated, packages).map((row) => ({ ...row, rank: row.latest && row.current !== row.latest ? "medium" : "low", reason: "tracked engine package update is subject to isolated auto-adopt gates", autoApplied: false, autoAdoptStatus: "pending-check" }));
  // npm outdated exits 1 when it emits outdated rows. Empty or structured error JSON is not a current result.
  const outdatedError = npmPayloadError(outdated);
  if (outdatedRun.status === null || ![0, 1].includes(outdatedRun.status) || !outdatedRun.stdout || outdated?._parseError === true || outdatedError || (outdatedRun.status === 1 && !packages.some(name => Object.hasOwn(outdated, name)))) {
    failures.push({ check: "npm-outdated", error: safe(outdatedError || outdatedRun.error || outdatedRun.stderr || (outdated?._parseError === true ? "npm outdated --json output is not parseable JSON" : outdatedRun.status === 1 ? "exit 1 without tracked outdated rows" : `unexpected npm outdated response (exit ${outdatedRun.status})`), secrets) });
  }
  const auditError = npmPayloadError(audit);
  if (auditRun.status === null || ![0, 1].includes(auditRun.status) || !auditRun.stdout || audit?._parseError === true || auditError) {
    failures.push({ check: "npm-audit", error: safe(auditError || auditRun.error || auditRun.stderr || `unexpected npm audit response (exit ${auditRun.status})`, secrets) });
  }
  return { schemaVersion: 1, checkedAt: new Date().toISOString(), runtimePackages: packages, failures, npmOutdated: { exitCode: outdatedRun.status, packages: proposals, parseError: outdated?._parseError === true }, npmAuditProduction: { exitCode: auditRun.status, metadata: { vulnerabilities: audit.metadata?.vulnerabilities || audit.metadata || null, advisories: audit.vulnerabilities ? Object.keys(audit.vulnerabilities).length : null }, parseError: audit?._parseError === true }, pythonOpenCv: { exitCode: python.status, version: python.stdout, error: python.error || python.stderr || null }, upgradeProposals: proposals };
}

export function rankUpgradeProposals(dependencies) {
  return (dependencies?.upgradeProposals || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.latest).localeCompare(String(b.latest)));
}
