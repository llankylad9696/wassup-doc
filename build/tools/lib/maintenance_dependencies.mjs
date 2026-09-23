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

const PACKAGES = ["hyperframes", "maplibre-gl", "pmtiles", "three", "d3", "puppeteer-core", "sharp", "ffmpeg-static"];
const CHANGELOGS = { "maplibre-gl": "https://github.com/maplibre/maplibre-gl-js/releases", pmtiles: "https://github.com/protomaps/PMTiles/releases", three: "https://github.com/mrdoob/three.js/releases", d3: "https://github.com/d3/d3/releases", "puppeteer-core": "https://github.com/puppeteer/puppeteer/releases", sharp: "https://github.com/lovell/sharp/releases", "ffmpeg-static": "https://github.com/eugeneware/ffmpeg-static/releases" };
const text = (value) => String(value ?? "").trim();
const safe = (value, secrets = []) => secrets.reduce((out, secret) => out.split(String(secret)).join("[REDACTED]"), text(value)).replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]").slice(0, 12000);

function command({ command, args, cwd, env, timeoutMs = 30000, spawn = spawnSync, secrets = [] }) {
  const result = spawn(command, args, { cwd, env, encoding: "utf8", timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, signal: result.signal || null, stdout: safe(result.stdout, secrets), stderr: safe(result.stderr, secrets), error: result.error ? safe(result.error.message, secrets) : null };
}

function packageRows(doc) {
  if (!doc || typeof doc !== "object") return [];
  return Object.entries(doc).map(([name, row]) => ({ name, current: row?.current || null, wanted: row?.wanted || null, latest: row?.latest || null, type: row?.type || null, url: `https://www.npmjs.com/package/${encodeURIComponent(name)}`, changelog: CHANGELOGS[name] || `https://www.npmjs.com/package/${encodeURIComponent(name)}?activeTab=versions` })).filter((row) => PACKAGES.includes(row.name));
}

export function collectDependencies({ root = process.cwd(), spawn = spawnSync, env = process.env, secrets = [] } = {}) {
  const outdatedRun = command({ ...npmInvocation(["outdated", "--json", ...PACKAGES]), cwd: root, env, spawn, secrets, timeoutMs: 90000 });
  let outdated = {};
  try { outdated = outdatedRun.stdout ? JSON.parse(outdatedRun.stdout) : {}; } catch { outdated = { _parseError: true }; }
  const auditRun = command({ ...npmInvocation(["audit", "--omit=dev", "--json"]), cwd: root, env, spawn, secrets, timeoutMs: 90000 });
  let audit = {};
  try { audit = auditRun.stdout ? JSON.parse(auditRun.stdout) : { _parseError: true }; } catch { audit = { _parseError: true }; }
  const python = command({ command: process.platform === "win32" ? "python.exe" : "python3", args: ["-c", "import sys; print(sys.version.split()[0]);\ntry:\n import cv2; print('opencv='+str(cv2.__version__))\nexcept Exception as e: print('opencv=unavailable')"], cwd: root, env, spawn, secrets });
  const proposals = packageRows(outdated).map((row) => ({ ...row, rank: row.latest && row.current !== row.latest ? "medium" : "low", reason: "runtime dependency has a newer registry version; director review required", autoApplied: false }));
  // npm outdated exits 1 when anything is outdated; only a missing exit status or unparseable output is a failure.
  const failures = [];
  if (outdatedRun.status === null || outdated?._parseError === true) failures.push({ check: "npm-outdated", error: outdatedRun.error || outdatedRun.stderr || "no exit status" });
  if (auditRun.status === null || audit?._parseError === true) failures.push({ check: "npm-audit", error: auditRun.error || auditRun.stderr || "no exit status" });
  return { schemaVersion: 1, checkedAt: new Date().toISOString(), runtimePackages: PACKAGES, failures, npmOutdated: { exitCode: outdatedRun.status, packages: proposals, parseError: outdated?._parseError === true }, npmAuditProduction: { exitCode: auditRun.status, metadata: { vulnerabilities: audit.metadata?.vulnerabilities || audit.metadata || null, advisories: audit.vulnerabilities ? Object.keys(audit.vulnerabilities).length : null }, parseError: audit?._parseError === true }, pythonOpenCv: { exitCode: python.status, version: python.stdout, error: python.error || python.stderr || null }, upgradeProposals: proposals };
}

export function rankUpgradeProposals(dependencies) {
  return (dependencies?.upgradeProposals || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.latest).localeCompare(String(b.latest)));
}
