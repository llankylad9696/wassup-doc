import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { redactSecretText } from "./secret_redaction.mjs";
import { remotionQualificationIsCurrent, remotionQualifierImplementationHash } from "./remotion_catalog.mjs";
import { uncollectedAutoAdopt } from "./release_train.mjs";
import { catalogImplementationHash } from "./catalog_item_qualification.mjs";
import { catalogQualificationRecordIsReusable } from "../qualify_catalog_items.mjs";

// UPSTREAM-DOCS: https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/component-quality-bar.md — item qualification resumes from identity-bound per-item evidence.

const REMOTION_CLOUD_PACKAGES = new Set(["@remotion/lambda", "@remotion/cloudrun", "@remotion/vercel"]);
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const DAY = value => value.toISOString().slice(0, 10).replaceAll("-", "");
const normalize = value => String(value || "").replaceAll("\\", "/");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const AUTO_ADOPT_PENDING_MIRROR = "build/runtime/auto_adopt/pending_release_head.json";

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  fs.renameSync(temporary, file);
}

function safeDiagnostic(value, root) {
  return redactSecretText(String(value || "").trim(), { root }).slice(0, 5000);
}

function npmInvocation(args) {
  const cli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (process.platform === "win32" && fs.existsSync(cli)) return { command: process.execPath, args: [cli, ...args] };
  return { command: process.platform === "win32" ? "npm.cmd" : "npm", args };
}

function invoke(command, args, { cwd, timeout = 30 * 60 * 1000, env = process.env, spawn = spawnSync } = {}) {
  const result = spawn(command, args, {
    cwd, env, encoding: "utf8", timeout, windowsHide: true, shell: false,
    maxBuffer: 48 * 1024 * 1024,
  });
  return {
    status: result.status,
    signal: result.signal || null,
    stdout: safeDiagnostic(result.stdout, cwd),
    stderr: safeDiagnostic(result.stderr || result.error?.message, cwd),
    error: result.error ? safeDiagnostic(result.error.message, cwd) : null,
  };
}

function git(root, args, options = {}) {
  const result = invoke("git", args, { cwd: root, timeout: options.timeout || 120000, spawn: options.spawn || spawnSync });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr || result.stdout || `exit ${result.status}`}`);
  return result.stdout.trim();
}

function committedFile(root, baseHead, relative, spawn = spawnSync) {
  const result = spawn("git", ["show", `${baseHead}:${relative}`], {
    cwd: root, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 48 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`git show ${relative} at ${baseHead} failed: ${safeDiagnostic(result.stderr || result.error?.message || `exit ${result.status}`, root)}`);
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(String(result.stdout || ""), "utf8");
}

function parseCommittedJson(root, baseHead, relative, spawn = spawnSync) {
  const bytes = committedFile(root, baseHead, relative, spawn);
  try { return { bytes, value: JSON.parse(bytes.toString("utf8")) }; }
  catch { throw new Error(`committed ${relative} at ${baseHead} is missing or malformed`); }
}

function parseJsonOutput(value, label) {
  const text = String(value || "").trim();
  try { return JSON.parse(text); } catch { /* CLI may print progress before its final JSON row. */ }
  for (const line of text.split(/\r?\n/).reverse()) {
    if (!line.startsWith("{")) continue;
    try { return JSON.parse(line); } catch { /* continue to the next complete line */ }
  }
  throw new Error(`${label} did not emit valid JSON`);
}

function exactMajor(version) {
  const match = String(version || "").match(/^(\d+)\./);
  return match ? Number(match[1]) : null;
}

export function validateAutoAdoptPolicy(root = process.cwd(), policy = readJson(path.join(root, "build/config/maintenance_policy.json")), projectInput = undefined) {
  const auto = policy?.autoAdopt;
  const project = projectInput === undefined ? readJson(path.join(root, "package.json")) : projectInput;
  if (!project || auto?.schemaVersion !== 1 || auto.enabled !== true || auto.schedule !== "daily" || auto.majorVersion !== "gated-same") {
    throw new Error("maintenance auto-adopt policy is missing, disabled, or malformed");
  }
  if (!Array.isArray(auto.packages) || !auto.packages.length || new Set(auto.packages).size !== auto.packages.length) {
    throw new Error("maintenance auto-adopt package list must be nonempty and unique");
  }
  const tracked = new Set([...Object.keys(project.dependencies || {}), ...Object.keys(project.devDependencies || {})]);
  const excluded = new Set(auto.excludedPackages || []);
  const untracked = auto.packages.filter(name => !tracked.has(name));
  const cloud = auto.packages.filter(name => REMOTION_CLOUD_PACKAGES.has(name) || excluded.has(name));
  const remotion = [...tracked].filter(name => name === "remotion" || name.startsWith("@remotion/"));
  const omittedRemotion = remotion.filter(name => !auto.packages.includes(name) && !REMOTION_CLOUD_PACKAGES.has(name));
  if (untracked.length || cloud.length || omittedRemotion.length) {
    throw new Error(`maintenance auto-adopt package set is inconsistent: untracked=${untracked.join(",") || "none"}; excluded=${cloud.join(",") || "none"}; omitted-remotion=${omittedRemotion.join(",") || "none"}`);
  }
  const libraries = auto.catalogs?.remotionLibrary;
  if (!auto.catalogs?.hyperframesRegistry?.enabled || !libraries?.enabled || libraries.kind !== "remotion-sidecar" || !libraries.sourceConfig || !libraries.entrypoint || JSON.stringify(libraries.licenseAllowlist) !== JSON.stringify(["MIT", "MIT-0"])) {
    throw new Error("maintenance auto-adopt catalog policy is malformed");
  }
  return { auto, project, tracked: [...auto.packages], remotion: remotion.filter(name => !REMOTION_CLOUD_PACKAGES.has(name)) };
}

export function resolveAutoAdoptPackageUpdates({ root = process.cwd(), policy, dependencies, project: projectInput, lock: lockInput } = {}) {
  const validated = validateAutoAdoptPolicy(root, policy, projectInput);
  const auto = validated.auto;
  const configured = new Set(validated.tracked);
  const rows = dependencies?.upgradeProposals;
  if (!Array.isArray(rows)) throw new Error("npm outdated result is missing its tracked package rows");
  const byName = new Map(rows.map(row => [String(row.name), row]));
  const lock = lockInput === undefined ? readJson(path.join(root, "package-lock.json")) : lockInput;
  if (!lock?.packages || typeof lock.packages !== "object") throw new Error("package-lock.json is missing the v2/v3 package map needed for exact current versions");
  const remotionRows = rows.filter(row => validated.remotion.includes(row.name) && row.current && row.latest && row.current !== row.latest);
  const remotionTargets = new Set(remotionRows.map(row => String(row.latest)));
  if (remotionTargets.size > 1) throw new Error(`Remotion latest versions are not aligned: ${[...remotionTargets].sort().join(", ")}`);
  const remotionTarget = remotionTargets.values().next().value || null;
  const updates = [];
  for (const name of validated.tracked) {
    if (!configured.has(name)) continue;
    const row = byName.get(name);
    const spec = String(validated.project.dependencies?.[name] || validated.project.devDependencies?.[name] || "");
    const current = String(lock.packages[`node_modules/${name}`]?.version || row?.current || "");
    if (!spec || !current || !EXACT_VERSION.test(current)) throw new Error(`tracked package ${name} must have a locked exact current version`);
    const isRemotion = validated.remotion.includes(name);
    const latest = isRemotion && remotionTarget ? remotionTarget : row?.latest;
    if (row && row.current && row.current !== current) throw new Error(`npm outdated identity mismatch for ${name}: lock=${current}, registry=${row.current}`);
    if (row && row.latest && !EXACT_VERSION.test(String(row.latest))) throw new Error(`npm latest is not an exact version for ${name}`);
    if (!latest || latest === current) continue;
    if (!EXACT_VERSION.test(String(latest))) throw new Error(`npm latest is not an exact version for ${name}`);
    updates.push({ name, current, latest: String(latest), major: exactMajor(current) !== exactMajor(latest) });
  }
  return updates;
}

function registryChanges(registry) {
  if (registry?.status === "failed") throw new Error(`HyperFrames registry comparison failed: ${registry.error || registry.reason || "unknown error"}`);
  if (registry?.status === "deferred") return { changes: [], removed: [], deferred: registry.reason || "registry-unavailable" };
  if (registry?.status !== "current") throw new Error(`HyperFrames registry comparison is not current: ${registry?.status || "missing"}`);
  if (!Array.isArray(registry.changes) || !Array.isArray(registry.removedItems)) throw new Error("HyperFrames registry comparison omitted its exact change lists");
  const unique = new Set();
  for (const row of [...registry.changes, ...registry.removedItems]) {
    const key = `${row.changeKind}:${row.type || row.sourceRecordType}:${row.name}`.toLowerCase();
    if (!row.name || unique.has(key)) throw new Error("HyperFrames registry change set contains a malformed or duplicate item");
    unique.add(key);
  }
  return { changes: registry.changes, removed: registry.removedItems, deferred: null };
}

function discoverRemotion({ root, auto, spawn, discover }) {
  const policy = auto.catalogs.remotionLibrary;
  const sourceConfig = path.join(root, policy.sourceConfig);
  const entrypoint = path.join(root, policy.entrypoint);
  if (!fs.existsSync(sourceConfig) || !fs.existsSync(entrypoint)) {
    return { status: "intake-not-built", sourceConfig: policy.sourceConfig, entrypoint: policy.entrypoint, changes: [], excluded: [] };
  }
  let discovered;
  if (discover) discovered = discover({root, policy, entrypoint});
  else {
    const result = invoke(process.execPath, [entrypoint, "--discover", "--json"], { cwd: root, timeout: 10 * 60 * 1000, spawn });
    if (result.status !== 0) throw new Error(`Remotion library discovery failed: ${result.stderr || result.stdout || `exit ${result.status}`}`);
    discovered = parseJsonOutput(result.stdout, "Remotion library discovery");
  }
  const changes = discovered.changes;
  if (!Array.isArray(changes)) throw new Error("Remotion library discovery must return a changes array");
  const allow = new Set(policy.licenseAllowlist);
  const known = new Map();
  const indexFile = path.join(root, "build/config/remotion_catalog_index.json");
  const index = fs.existsSync(indexFile) ? readJson(indexFile) : null;
  if (fs.existsSync(indexFile) && (!index || index.kind !== "remotion-catalog-index" || !Array.isArray(index.items) || !Array.isArray(index.excluded))) {
    throw new Error("Remotion catalog index is malformed");
  }
  const configHash = sha256(fs.readFileSync(sourceConfig));
  const configChanged = index?.sourceConfigSha256 !== configHash;
  for (const row of [...(index?.items || []), ...(index?.excluded || [])]) {
    const sourceId = String(row?.sourceId || "");
    if (!sourceId) continue;
    const refs = known.get(sourceId) || new Set();
    if (row.pinnedRef) refs.add(String(row.pinnedRef));
    known.set(sourceId, refs);
  }
  const accepted = [], excluded = [];
  for (const row of changes) {
    if (!row?.id || !row?.license) throw new Error("Remotion library discovery returned an item without an id or license");
    if (!allow.has(String(row.license).toUpperCase())) { excluded.push(row); continue; }
    const ref = String(row.ref || row.pinnedRef || "");
    const refs = known.get(String(row.id));
    if (configChanged || !refs?.has(ref)) accepted.push({...row, ref: ref || null});
  }
  return { status: "current", sourceConfig: policy.sourceConfig, entrypoint: policy.entrypoint, changes: accepted, excluded };
}

function expectedBranchResult(root, branch) {
  const result = spawnSync("git", ["show", `${branch}:build/runtime/auto_adopt/pending_release.json`], { cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 1024 * 1024 });
  if (result.status !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

function gatesAreGreen(gates) {
  const required = ["audit", "fixture-render-regression", "treatment-requalification", "affected-tests"];
  return gates && typeof gates === "object" && !Array.isArray(gates)
    && required.every(name => ["passed", "not-required"].includes(gates[name]?.status))
    && Object.values(gates).every(row => row && ["passed", "not-required"].includes(row.status));
}

function branchReportGates(root, pending, spawn = spawnSync) {
  const file = String(pending?.reportPath || "");
  if (!file || path.isAbsolute(file) || path.win32.isAbsolute(file)
    || file.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) return null;
  const result = spawn("git", ["show", `${pending.branch}:${file}`], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 1024 * 1024});
  if (result.status !== 0) return null;
  const gates = {};
  for (const line of String(result.stdout || "").split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*([a-z][a-z0-9-]*):\s*(passed|not-required)(?:\s|$)/i);
    if (match) gates[match[1]] = {status: match[2]};
  }
  return gates;
}

function currentTrackedChanges(root) {
  const result = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=no", "-z"], {
    cwd: root, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`git status failed: ${safeDiagnostic(result.stderr || result.error?.message || `exit ${result.status}`, root)}`);
  const rows = (Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "")).split("\0").filter(Boolean);
  const paths = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const status = row.slice(0, 2);
    const relative = row.slice(3).replaceAll("\\", "/");
    if (relative) paths.push(relative);
    // Porcelain -z emits the original path as a second NUL-delimited field for rename/copy records.
    if (status.includes("R") || status.includes("C")) {
      const original = rows[++index]?.replaceAll("\\", "/");
      if (original) paths.push(original);
    }
  }
  return [...new Set(paths)].sort();
}

function assertWorktreeTarget(root, target) {
  const base = path.resolve(root, ".worktrees");
  const resolved = path.resolve(target);
  const relative = path.relative(base, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("auto-adopt worktree target escaped the engine's .worktrees directory");
  if (fs.existsSync(base) && fs.lstatSync(base).isSymbolicLink()) throw new Error("auto-adopt refuses a symlinked .worktrees directory");
  fs.mkdirSync(base, { recursive: true });
  return resolved;
}

function packageInstall(root, update, spawn = spawnSync) {
  const invocation = npmInvocation(["install", "--save-exact", `${update.name}@${update.latest}`]);
  const result = invoke(invocation.command, invocation.args, { cwd: root, timeout: 30 * 60 * 1000, spawn });
  if (result.status !== 0) throw new Error(`npm install failed for ${update.name}@${update.latest}: ${result.stderr || result.stdout || `exit ${result.status}`}`);
  const project = readJson(path.join(root, "package.json"));
  const exact = project?.dependencies?.[update.name] || project?.devDependencies?.[update.name];
  if (exact !== update.latest) throw new Error(`npm install did not save exact ${update.name}@${update.latest}; saved=${exact || "missing"}`);
  const lock = readJson(path.join(root, "package-lock.json"));
  const lockVersion = lock?.packages?.["node_modules/" + update.name]?.version;
  if (lockVersion !== update.latest) throw new Error(`package-lock.json did not bind ${update.name}@${update.latest}; locked=${lockVersion || "missing"}`);
  return { name: update.name, from: update.current, to: update.latest, major: update.major, lockVersion };
}

function runNode(root, relative, args = [], { spawn = spawnSync, timeout = 30 * 60 * 1000 } = {}) {
  const result = invoke(process.execPath, [path.join(root, relative), ...args], { cwd: root, timeout, spawn });
  if (result.status !== 0) throw new Error(`${relative} failed: ${result.stderr || result.stdout || `exit ${result.status}`}`);
  return result;
}

function loadFixtureSummary(relative) {
  const file = path.join(os.tmpdir(), ...relative.split("/"));
  const summary = readJson(file);
  if (!summary) throw new Error(`fixture summary is missing or malformed: ${file}`);
  return summary;
}

export function contactRows(summary, kind) {
  // The treatment fixture keeps one contact sheet per treatment in summary.contactSheets {treatmentId: path relative to
  // summary.fixtureRoot}, itself relative to the project root (2026-10-27: reading rows found none, so every adopt failed).
  if (kind === "treatment") {
    if (!summary.contactSheets || typeof summary.contactSheets !== "object" || typeof summary.fixtureRoot !== "string") throw new Error("treatment fixture omitted its contact-sheet map or fixtureRoot");
    return Object.entries(summary.contactSheets).filter(([id, file]) => id && typeof file === "string" && file)
      .map(([id, file]) => ({id, contactSheet: path.join(summary.fixtureRoot, ...file.split("/"))}));
  }
  const rows = summary.results;
  if (!Array.isArray(rows)) throw new Error(`${kind} fixture omitted result rows`);
  return rows.map(row => ({
    id: kind === "treatment" ? `${row.treatmentId}:${row.variant || "default"}` : String(row.id),
    contactSheet: row.contactSheet,
  })).filter(row => row.id && row.contactSheet);
}

function resolveFixturePath(root, value) {
  const raw = String(value || "");
  if (!raw) throw new Error("fixture summary contains an empty contact-sheet path");
  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

async function snapshotBaselineFixtures(root, adapters = {}) {
  if (adapters.snapshotBaselineFixtures) return adapters.snapshotBaselineFixtures(root);
  runNode(root, "build/tools/render_treatment_fixture.mjs", ["--pixel-only"]);
  runNode(root, "build/tools/render_catalog_adopted_fixture.mjs", ["--pixel-only"]);
  const treatment = loadFixtureSummary("wassupdoc-treatment-fixture-render/summary.json");
  const catalog = loadFixtureSummary("wassupdoc-catalog-fixture/catalog-adopted-fixture-summary.json");
  if (treatment.pixelChecksPassed !== true || catalog.pixelsPassed !== true || catalog.render?.gpu !== true || catalog.deterministicGatePassed !== true) {
    throw new Error("current-release baseline fixture did not pass pixel, determinism, and GPU checks");
  }
  const snapshotRoot = path.join(root, ".tmp", "auto-adopt-baseline", crypto.randomUUID());
  const snapshots = { treatment: new Map(), catalog: new Map(), snapshotRoot };
  for (const [kind, summary] of [["treatment", treatment], ["catalog", catalog]]) {
    for (const row of contactRows(summary, kind)) {
      const source = resolveFixturePath(root, row.contactSheet);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`current-release ${kind} fixture contact sheet is missing: ${row.contactSheet}`);
      const target = path.join(snapshotRoot, kind, `${crypto.createHash("sha256").update(row.id).digest("hex")}${path.extname(source) || ".jpg"}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
      snapshots[kind].set(row.id, target);
    }
  }
  if (!snapshots.treatment.size || !snapshots.catalog.size) throw new Error("current-release baseline has no comparable fixture contact sheets");
  return snapshots;
}

async function compareFixtureSnapshots(root, baseline, adapters = {}) {
  if (adapters.compareFixtureSnapshots) return adapters.compareFixtureSnapshots(root, baseline);
  runNode(root, "build/tools/render_treatment_fixture.mjs", ["--pixel-only"]);
  runNode(root, "build/tools/render_catalog_adopted_fixture.mjs", ["--pixel-only"]);
  const treatment = loadFixtureSummary("wassupdoc-treatment-fixture-render/summary.json");
  const catalog = loadFixtureSummary("wassupdoc-catalog-fixture/catalog-adopted-fixture-summary.json");
  if (treatment.pixelChecksPassed !== true || catalog.pixelsPassed !== true || catalog.render?.gpu !== true || catalog.deterministicGatePassed !== true) {
    throw new Error("updated fixture failed pixel, determinism, or GPU checks");
  }
  const require = createRequire(path.join(root, "package.json"));
  const sharpModule = require("sharp");
  const sharp = sharpModule.default || sharpModule;
  const compareKind = async (kind, summary) => {
    const output = [];
    const current = new Map(contactRows(summary, kind).map(row => [row.id, row.contactSheet]));
    for (const [id, baselineFile] of baseline[kind]) {
      const changedPath = current.get(id);
      if (!changedPath) throw new Error(`updated ${kind} fixture dropped a current-release case: ${id}`);
      const currentFile = resolveFixturePath(root, changedPath);
      if (!fs.existsSync(currentFile)) throw new Error(`updated ${kind} fixture contact sheet is missing: ${changedPath}`);
      const [left, right] = await Promise.all([
        sharp(baselineFile).resize({ width: 320, height: 180, fit: "fill" }).greyscale().raw().toBuffer(),
        sharp(currentFile).resize({ width: 320, height: 180, fit: "fill" }).greyscale().raw().toBuffer(),
      ]);
      if (left.length !== right.length || !left.length) throw new Error(`cannot compare ${kind} fixture contact sheet ${id}`);
      let meanLeft = 0, meanRight = 0;
      for (let index = 0; index < left.length; index++) { meanLeft += left[index]; meanRight += right[index]; }
      meanLeft /= left.length; meanRight /= right.length;
      let varianceLeft = 0, varianceRight = 0, covariance = 0, identical = true;
      for (let index = 0; index < left.length; index++) {
        const a = left[index] - meanLeft, b = right[index] - meanRight;
        varianceLeft += a * a; varianceRight += b * b; covariance += a * b;
        if (left[index] !== right[index]) identical = false;
      }
      varianceLeft /= left.length - 1; varianceRight /= left.length - 1; covariance /= left.length - 1;
      const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
      const ssim = ((2 * meanLeft * meanRight + c1) * (2 * covariance + c2)) / ((meanLeft ** 2 + meanRight ** 2 + c1) * (varianceLeft + varianceRight + c2));
      if (!Number.isFinite(ssim)) throw new Error(`SSIM comparison is invalid for ${kind} fixture ${id}`);
      output.push({ id, status: identical ? "identical" : "changed", contactSheetSsim: Number(ssim.toFixed(6)) });
    }
    for (const id of current.keys()) if (!baseline[kind].has(id)) output.push({ id, status: "added", contactSheetSsim: null });
    return output;
  };
  return {
    status: "passed",
    baseline: "same candidate worktree before package/catalog update (current HEAD)",
    method: "W760 per-case frame/contact-sheet comparison; contact sheets resized to 320x180 grayscale for global SSIM",
    gpu: { treatment: "HyperFrames render wrapper --gpu", catalog: catalog.render.gpu },
    treatment: await compareKind("treatment", treatment),
    catalog: await compareKind("catalog", catalog),
  };
}

function auditCounts(audit) {
  const row = audit?.metadata?.vulnerabilities || audit?.vulnerabilities || {};
  return { high: Number(row.high || 0), critical: Number(row.critical || 0), total: Number(row.total || 0) };
}

function parseAuditResult(result) {
  if (result.status !== 0 && result.status !== 1) throw new Error(`npm audit failed: ${result.stderr || `exit ${result.status}`}`);
  const audit = parseJsonOutput(result.stdout, "npm audit");
  return audit;
}

async function defaultRunGate(name, context) {
  const { root, spawn = spawnSync } = context;
  if (name === "audit") {
    const invocation = npmInvocation(["audit", "--omit=dev", "--json"]);
    const result = invoke(invocation.command, invocation.args, { cwd: root, timeout: 10 * 60 * 1000, spawn });
    const candidate = parseAuditResult(result);
    const before = auditCounts(context.baselineAudit);
    const after = auditCounts(candidate);
    if (after.high > before.high || after.critical > before.critical) throw new Error(`npm audit introduced high/critical vulnerabilities (baseline high=${before.high} critical=${before.critical}; candidate high=${after.high} critical=${after.critical})`);
    return { status: "passed", baseline: before, candidate: after };
  }
  if (name === "fixture-render-regression") return compareFixtureSnapshots(root, context.baselineFixtures, context.adapters);
  if (name === "affected-tests") {
    const invocation = npmInvocation(["run", "test:affected", "--", "--base", "HEAD"]);
    const result = invoke(invocation.command, invocation.args, { cwd: root, timeout: 90 * 60 * 1000, spawn });
    if (result.status !== 0) throw new Error(`npm run test:affected failed: ${result.stderr || result.stdout || `exit ${result.status}`}`);
    return { status: "passed", output: result.stdout.slice(-10000) };
  }
  if (name === "treatment-requalification") {
    const result = invoke("bash", ["plan/tools/qualify_treatments.sh"], { cwd: root, timeout: 90 * 60 * 1000, spawn });
    if (result.status !== 0) throw new Error(`treatment requalification failed: ${result.stderr || result.stdout || `exit ${result.status}`}`);
    return { status: "passed", output: result.stdout.slice(-10000) };
  }
  throw new Error(`unknown auto-adopt gate: ${name}`);
}

function catalogBuild(root, spawn = spawnSync) {
  return runNode(root, "build/tools/build_catalog_index.mjs", [], { spawn, timeout: 90 * 60 * 1000 });
}

export function catalogQualify(root, itemNames, spawn = spawnSync, {implementationHash = null, batchSize = 25, timeoutMs = 90 * 60 * 1000} = {}) {
  const names = [...new Set(itemNames)].sort();
  if (!names.length) return { status: "not-required", count: 0, batches: 0 };
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 25) throw new Error("catalog qualification batch size must be between one and twenty-five");
  const index=readJson(path.join(root,"build/config/hyperframes_catalog_index.json"));
  const byName=new Map((index?.items||[]).filter(item=>item.type!=="example-port").map(item=>[String(item.id).toLowerCase(),item]));
  const requested=names.map(name=>byName.get(name.toLowerCase()));
  const missing=names.filter((_name,index)=>!requested[index]);
  if(missing.length)throw new Error(`catalog qualification requested unknown indexed items: ${missing.join(", ")}`);
  const impl=implementationHash||catalogImplementationHash(root);
  const recordFor=item=>readJson(path.join(root,"build/qualification/catalog_items",`${item.id}.json`));
  const current=()=>requested.filter(item=>{
    const record=recordFor(item);
    return record?.itemHash===item.itemHash&&record?.implementationHash===impl;
  });
  let batches=0;
  while(current().length<requested.length){
    const complete=new Set(current().map(item=>item.id));
    const batch=requested.filter(item=>!complete.has(item.id)).slice(0,batchSize);
    const args=[path.join(root,"build/tools/qualify_catalog_items.mjs"),"--only",batch.map(item=>item.id).join(","),"--max",String(batchSize)];
    const result=invoke(process.execPath,args,{cwd:root,timeout:timeoutMs,spawn});
    batches++;
    const timedOut=result.status===null&&/ETIMEDOUT|timed? ?out|timeout/i.test(`${result.stderr} ${result.stdout}`);
    if(result.status!==0&&!timedOut)throw new Error(`catalog qualification batch ${batches} failed: ${result.stderr||result.stdout||`exit ${result.status}`}`);
    const after=current().length;
    if(after===requested.length)break;
    if(timedOut)continue;
    if(after<complete.size)throw new Error(`catalog qualification batch ${batches} removed current item evidence`);
    if(after===complete.size)throw new Error(`catalog qualification batch ${batches} completed without publishing current item records`);
  }
  const records=requested.map(item=>({item,record:recordFor(item)}));
  const itemFailures=records.filter(({item,record})=>record?.status==="FAIL"&&catalogQualificationRecordIsReusable(record,item,impl))
    .map(({item,record})=>({id:item.id,failureClass:record.failureClass,causes:(record.failures||[]).map(row=>row.cause||row.class)}));
  if(itemFailures.length){
    const error=new Error(`catalog qualification real item failure set (${itemFailures.length}) after ${batches} batches: ${itemFailures.map(row=>`${row.id}:${row.failureClass||"item-defect"}`).join(", ")}`);
    error.catalogQualification={batches,requested:requested.length,itemFailureCount:itemFailures.length,itemFailures};
    throw error;
  }
  return {status:"passed",count:requested.length,batches,itemFailureCount:0,environmentFailures:records.filter(({record})=>record?.status==="FAIL").length};
}

async function remotionIntake(root, auto, {sourceIds = [], forceAll = false, adapters = {}, spawn = spawnSync, previousLockHash = null} = {}) {
  if (!sourceIds.length && !forceAll) return { status: "not-required", items: [] };
  const policy = auto.catalogs.remotionLibrary;
  if (!fs.existsSync(path.join(root, policy.sourceConfig)) || !fs.existsSync(path.join(root, policy.entrypoint))) {
    throw new Error("Remotion items changed but the W755 intake config/runner is not built");
  }
  const indexFile = path.join(root, "build/config/remotion_catalog_index.json");
  const previousIndex = fs.existsSync(indexFile) ? readJson(indexFile) : null;
  if (fs.existsSync(indexFile) && (!previousIndex || previousIndex.kind !== "remotion-catalog-index" || !Array.isArray(previousIndex.items) || !Array.isArray(previousIndex.excluded))) {
    throw new Error("current Remotion catalog index is malformed");
  }
  let intake;
  try {
    if (adapters.intakeRemotion) intake = await adapters.intakeRemotion({root, sourceIds, forceAll, previousIndex});
    else {
      const result = runNode(root, policy.entrypoint, ["--intake", "--kind", "remotion-sidecar", "--json"], {spawn, timeout: 90 * 60 * 1000});
      intake = parseJsonOutput(result.stdout, "Remotion library intake");
    }
  } catch (error) {
    error.remotionIntake = {status: "failed", sourceIds, items: [], error: safeDiagnostic(error?.message || error, root)};
    throw error;
  }
  if (!intake || !["built", "passed", "completed"].includes(intake.status)) {
    const error = new Error(`Remotion intake returned an invalid status: ${intake?.status || "missing"}`);
    error.remotionIntake = {status: "failed", sourceIds, items: [], error: error.message};
    throw error;
  }
  const nextIndex = readJson(indexFile);
  if (!nextIndex?.kind || !Array.isArray(nextIndex.items)) throw new Error("Remotion intake did not publish a complete catalog index");
  const oldItems = new Map((previousIndex?.items || []).map(item => [String(item.id), item]));
  const lockChanged = previousLockHash !== null && previousLockHash !== sha256(fs.readFileSync(path.join(root, "package-lock.json")));
  let implementationHash = null;
  try { implementationHash = remotionQualifierImplementationHash(root); } catch { /* isolated adapter fixtures may omit W769 implementation files */ }
  const currentLockHash = sha256(fs.readFileSync(path.join(root, "package-lock.json")));
  const changed = nextIndex.items.filter(item => {
    if (lockChanged || oldItems.get(String(item.id))?.itemHash !== item.itemHash) return true;
    const record = readJson(path.join(root, "build/qualification/remotion_items", `${item.id}.json`));
    return !record || !remotionQualificationIsCurrent(record, item, implementationHash || record.implementationHash, currentLockHash);
  });
  const unchanged = nextIndex.items.filter(item => !changed.some(row => row.id === item.id));
  const changedIds = changed.map(item => String(item.id));
  let qualification = {status: "not-required", outcomes: []};
  if (changedIds.length) {
    try {
      if (adapters.qualifyRemotion) qualification = await adapters.qualifyRemotion({root, itemIds: changedIds, items: changed});
      else {
        runNode(root, "build/tools/qualify_remotion_items.mjs", ["--only", changedIds.join(",")], {spawn, timeout: 90 * 60 * 1000});
        qualification = {status: "completed", outcomes: changed.map(item => {
          const record = readJson(path.join(root, "build/qualification/remotion_items", `${item.id}.json`));
          return {id: item.id, status: record?.status === "PASS" ? "qualified" : "failed", failureClass: record?.failureClass || null, failures: record?.failures || []};
        })};
      }
    } catch (error) {
      const outcomes = changed.map(item => {
        const record = readJson(path.join(root, "build/qualification/remotion_items", `${item.id}.json`));
        return {id: item.id, status: record?.status === "PASS" ? "qualified" : record?.status === "FAIL" ? "failed" : "qualification-failed",
          failureClass: record?.failureClass || null, failures: record?.failures || []};
      });
      error.remotionIntake = {status: "qualification-failed", sourceIds, items: [...outcomes, ...unchanged.map(item => ({id: item.id, status: "unchanged", itemHash: item.itemHash}))], excluded: nextIndex.excluded || []};
      throw error;
    }
  }
  const qualificationRows = new Map((qualification.outcomes || []).map(row => [String(row.id), row]));
  const items = [
    ...nextIndex.items.map(item => {
      const result = qualificationRows.get(String(item.id));
      const record = result || readJson(path.join(root, "build/qualification/remotion_items", `${item.id}.json`));
      const isChanged = changedIds.includes(String(item.id));
      const pass = record?.status === "PASS" || record?.status === "qualified";
      const fail = record?.status === "FAIL" || record?.status === "failed";
      return {id: item.id, itemHash: item.itemHash, status: isChanged ? pass ? "qualified" : fail ? "failed" : "qualification-failed" : "unchanged",
        ...(record?.failureClass ? {failureClass: record.failureClass} : {}), ...(record?.failures?.length ? {failures: record.failures} : {})};
    }),
    ...(nextIndex.excluded || []).map(item => ({id: item.id, sourceId: item.sourceId, status: "excluded", reason: item.reason})),
    ...(previousIndex?.items || []).filter(item => !nextIndex.items.some(row => row.id === item.id)).map(item => ({id: item.id, status: "removed"})),
  ];
  const failed = items.filter(row => row.status === "failed" || row.status === "qualification-failed");
  if (failed.length) {
    const error = new Error(`Remotion qualification failed for ${failed.map(row => row.id).join(", ")}`);
    error.remotionIntake = {status: "qualification-failed", sourceIds, items, excluded: nextIndex.excluded || []};
    throw error;
  }
  return {status: "completed", sourceIds, intakeStatus: intake?.status || "built", items,
    changed: changedIds, qualified: changedIds.length, excluded: nextIndex.excluded || []};
}

function allowedCandidatePath(value) {
  const file = normalize(value);
  return file === "package.json" || file === "package-lock.json"
    || file === "build/config/hyperframes_catalog_index.json"
    || file === "build/config/treatment_registry.json"
    || /^build\/config\/remotion_[A-Za-z0-9._/-]+\.json$/.test(file)
    || /^build\/qualification\/catalog_items\/[A-Za-z0-9._/-]+$/.test(file)
    || /^build\/qualification\/remotion(?:_items)?\/[A-Za-z0-9._/-]+$/.test(file)
    || /^build\/qualification\/treatments\/[A-Za-z0-9._/-]+$/.test(file);
}

function changedCandidatePaths(root, spawn = spawnSync) {
  const tracked = invoke("git", ["diff", "--name-only", "HEAD"], { cwd: root, spawn });
  if (tracked.status !== 0) throw new Error(`cannot inspect auto-adopt candidate changes: ${tracked.stderr}`);
  const untracked = invoke("git", ["ls-files", "--others", "--exclude-standard"], { cwd: root, spawn });
  if (untracked.status !== 0) throw new Error(`cannot inspect untracked auto-adopt changes: ${untracked.stderr}`);
  const files = [...new Set(`${tracked.stdout}\n${untracked.stdout}`.split(/\r?\n/).map(normalize).filter(Boolean))].sort();
  const forbidden = files.filter(file => !allowedCandidatePath(file));
  if (forbidden.length) throw new Error(`auto-adopt candidate changed paths outside its allowlist: ${forbidden.join(", ")}`);
  return files;
}

function writeAdoptReport(root, report) {
  const file = path.join(root, "build/runtime/auto_adopt", `report-${report.date}.md`);
  const lines = [
    `# Auto-adopt ${report.date}`, "", `- Base: ${report.baseHead}`, `- Branch: ${report.branch}`,
    `- Status: ${report.status}`, `- Remotion intake: ${report.remotionIntake.status}`,
    "", "## Package versions", "",
    ...(report.packages.length ? report.packages.map(row => `- ${row.name}: ${row.current} -> ${row.latest}${row.major ? " (major version; full gates applied)" : ""}`) : ["- none"]),
    "", "## HyperFrames registry changes", "",
    ...(report.registryItems.length ? report.registryItems.map(row => `- ${row.changeKind}: ${row.type}/${row.name}`) : ["- none"]),
    "", "## Remotion items", "",
    ...(report.remotionItems.length ? report.remotionItems.map(row => `- ${row.id}: ${row.license}`) : ["- none"]),
    "", "## Remotion intake outcomes", "",
    ...(report.remotionIntake.items?.length ? report.remotionIntake.items.map(row => `- ${row.id}: ${row.status}${row.reason ? ` (${row.reason})` : ""}`) : ["- no item-level intake outcome recorded"]),
    "", "## Gates", "",
    ...Object.entries(report.gates).map(([name, result]) => `- ${name}: ${result.status || "passed"}${result.detail ? ` — ${result.detail}` : ""}`), "",
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join("\n"));
  return normalize(path.relative(root, file));
}

function stageAndCommit(root, branch, pending, reportPath, spawn = spawnSync) {
  const files = changedCandidatePaths(root, spawn);
  if (!files.includes("package.json") && !files.includes("package-lock.json") && !files.includes("build/config/hyperframes_catalog_index.json") && !files.some(file => file.startsWith("build/qualification/"))) {
    throw new Error("auto-adopt produced no tracked package/catalog/qualification changes");
  }
  const add = invoke("git", ["add", "-A", "--", ...files], { cwd: root, spawn });
  if (add.status !== 0) throw new Error(`cannot stage auto-adopt files: ${add.stderr}`);
  const force = invoke("git", ["add", "-f", "--", "build/runtime/auto_adopt/pending_release.json", reportPath], { cwd: root, spawn });
  if (force.status !== 0) throw new Error(`cannot stage auto-adopt pending release: ${force.stderr}`);
  const commit = invoke("git", ["commit", "-m", `auto-adopt: gated engine updates ${pending.date}`], { cwd: root, timeout: 120000, spawn });
  if (commit.status !== 0) throw new Error(`auto-adopt commit failed: ${commit.stderr || commit.stdout}`);
  const head = git(root, ["rev-parse", "HEAD"], { spawn });
  if (git(root, ["branch", "--show-current"], { spawn }) !== branch) throw new Error("auto-adopt worktree branch changed before commit");
  return head;
}

function writeFailureOrder(root, { date, baseHead, updates, registry, remotion, remotionIntake = null, gate, diagnostic }) {
  const directory = path.join(root, "plan/orders/auto");
  fs.mkdirSync(directory, { recursive: true });
  let file = path.join(directory, `auto-adopt-${date}.md`), suffix = 1;
  while (fs.existsSync(file)) file = path.join(directory, `auto-adopt-${date}-${++suffix}.md`);
  const lines = [
    `# Auto-adopt blocked ${date}`, "", `- Base HEAD: ${baseHead}`, `- Failing gate: ${gate}`,
    "", "## Exact package versions", "", ...(updates.length ? updates.map(row => `- ${row.name}: ${row.current} -> ${row.latest}`) : ["- none"]),
    "", "## Catalog differences", "", ...(registry.changes.length ? registry.changes.map(row => `- ${row.changeKind}: ${row.type}/${row.name}`) : ["- none"]),
    "", "## Remotion intake", "", `- Status: ${remotion.status}`,
    ...(remotion.changes.length ? remotion.changes.map(row => `- ${row.id}: ${row.license}`) : ["- no eligible item changes reported"]),
    ...(remotionIntake?.items?.length ? ["", "## Remotion item outcomes", "", ...remotionIntake.items.map(row => `- ${row.id}: ${row.status}${row.reason ? ` (${row.reason})` : ""}`)] : []),
    "", "## Failing output", "", "```text", safeDiagnostic(diagnostic, root), "```", "",
    "The prior engine release remains active. No auto-adopt branch was retained.", "",
  ];
  fs.writeFileSync(file, lines.join("\n"));
  return normalize(path.relative(root, file));
}

function unlinkLinksInside(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) { fs.unlinkSync(directory); return; }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(directory)) unlinkLinksInside(path.join(directory, entry));
}

function assertNoLinksInside(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) throw new Error(`refusing recursive removal: link remains at ${directory}`);
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(directory)) assertNoLinksInside(path.join(directory, entry));
}

export function removeCandidate(root, branch, target, spawn = spawnSync) {
  const base = path.resolve(root, ".worktrees");
  const full = path.resolve(target);
  const relative = path.relative(base, full);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return;
  if (fs.existsSync(full)) {
    // 2026-10-27: dependency junctions inside the candidate made `git worktree remove --force` fail, so the branch was never deleted
    // and the next run refused at branch-identity. Unlink every link first (link only, never its target), then remove.
    unlinkLinksInside(full);
    const removed = invoke("git", ["worktree", "remove", "--force", full], { cwd: root, timeout: 120000, spawn });
    if (fs.existsSync(full)) {
      assertNoLinksInside(full);
      fs.rmSync(full, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    }
    if (fs.existsSync(full)) throw new Error(`failed to remove rejected auto-adopt worktree: ${removed.stderr || full}`);
    invoke("git", ["worktree", "prune"], { cwd: root, timeout: 120000, spawn });
  }
  const deleted = invoke("git", ["branch", "-D", branch], { cwd: root, timeout: 120000, spawn });
  if (deleted.status !== 0) throw new Error(`failed to delete rejected auto-adopt branch: ${deleted.stderr || branch}`);
}

export async function runAutoAdopt({
  root = process.cwd(), policy = readJson(path.join(root, "build/config/maintenance_policy.json")), dependencies,
  hyperframesRegistry, dryRun = false, now = new Date(), adapters = {},
} = {}) {
  const date = DAY(now);
  let validated, packages, registry, remotion;
  let baseHead = null, baseLockHash = null, dirtyTrackedPaths = [];
  let baseDirtyTrackedPaths = { count: 0, paths: [] };
  try {
    const spawn = adapters.spawn || spawnSync;
    baseHead = git(root, ["rev-parse", "HEAD"], { spawn });
    const baseProject = parseCommittedJson(root, baseHead, "package.json", spawn).value;
    const baseLock = parseCommittedJson(root, baseHead, "package-lock.json", spawn);
    baseLockHash = sha256(baseLock.bytes);
    dirtyTrackedPaths = currentTrackedChanges(root);
    baseDirtyTrackedPaths = { count: dirtyTrackedPaths.length, paths: dirtyTrackedPaths.slice(0, 20) };
    validated = validateAutoAdoptPolicy(root, policy, baseProject);
    packages = resolveAutoAdoptPackageUpdates({ root, policy, dependencies, project: baseProject, lock: baseLock.value });
    registry = registryChanges(hyperframesRegistry);
    remotion = discoverRemotion({ root, auto: validated.auto, spawn: adapters.spawn || spawnSync, discover: adapters.discoverRemotion });
  } catch (error) {
    const diagnostic = safeDiagnostic(error?.stack || error?.message || error, root);
    const fallbackUpdates = (dependencies?.upgradeProposals || []).filter(row => row?.name && row?.current && row?.latest).map(row => ({
      name: String(row.name), current: String(row.current), latest: String(row.latest), major: exactMajor(row.current) !== exactMajor(row.latest),
    }));
    if (dryRun) return { schemaVersion: 1, checkedAt: now.toISOString(), date, status: "failed", dryRun: true, failedGate: "discovery", error: diagnostic, baseHead, baseLockHash, baseDirtyTrackedPaths, packages: fallbackUpdates, registryItems: [], remotionItems: [], remotionIntake: {status: "unknown"}, wouldAdopt: fallbackUpdates.length };
    baseHead ||= git(root, ["rev-parse", "HEAD"], { spawn: adapters.spawn || spawnSync });
    const orderPath = writeFailureOrder(root, { date, baseHead, updates: fallbackUpdates, registry: {changes: [], removed: []}, remotion: {status: "unknown", changes: [], excluded: []}, gate: "discovery", diagnostic });
    return { schemaVersion: 1, checkedAt: now.toISOString(), date, status: "failed", failedGate: "discovery", error: diagnostic, orderPath, baseHead, baseLockHash, baseDirtyTrackedPaths, packages: fallbackUpdates, registryItems: [], remotionItems: [], remotionIntake: {status: "unknown"} };
  }
  const candidates = packages.length + registry.changes.length + registry.removed.length + remotion.changes.length;
  const majorUpdates = packages.filter(row => row.major);
  const common = {
    schemaVersion: 1, checkedAt: now.toISOString(), date, status: "current", dryRun,
    baseHead, baseLockHash, baseDirtyTrackedPaths,
    packages, registryItems: [...registry.changes, ...registry.removed], remotionItems: remotion.changes,
    remotionIntake: { status: remotion.status, sourceConfig: remotion.sourceConfig, entrypoint: remotion.entrypoint, excluded: remotion.excluded, items: [] },
    majorVersionUpdates: majorUpdates.map(({ name, current, latest }) => ({ name, current, latest })),
    wouldAdopt: candidates,
  };
  const failBeforeWorktree = (gate, error) => {
    const diagnostic = safeDiagnostic(error, root);
    if (dryRun) return { ...common, status: "failed", failedGate: gate, error: diagnostic };
    const orderPath = writeFailureOrder(root, { date, baseHead, updates: packages, registry, remotion, gate, diagnostic });
    return { ...common, status: "failed", failedGate: gate, error: diagnostic, orderPath };
  };
  if (dependencies?.failures?.length) return failBeforeWorktree("dependency-discovery", dependencies.failures.map(row => `${row.check}: ${row.error}`).join("; "));
  if (dryRun) return { ...common, status: candidates ? "dry-run" : registry.deferred ? "deferred" : "current", registryDeferred: registry.deferred };
  if (!candidates) return { ...common, status: registry.deferred ? "deferred" : "current", registryDeferred: registry.deferred };
  if (registry.deferred && packages.some(row => row.name === "hyperframes")) return failBeforeWorktree("registry-discovery", registry.deferred);

  const branch = `auto/adopt-${date}`;
  let target;
  try { target = assertWorktreeTarget(root, path.join(root, ".worktrees", `auto-adopt-${date}`)); }
  catch (error) { return failBeforeWorktree("worktree-path", error.message); }
  const hasBranch = spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: root, shell: false }).status === 0;
  if (hasBranch) {
    const pending = expectedBranchResult(root, branch);
    const gates = pending?.gates || branchReportGates(root, pending, adapters.spawn || spawnSync);
    if (pending?.branch === branch && gatesAreGreen(gates)) {
      const head = git(root, ["rev-parse", branch], {spawn: adapters.spawn || spawnSync});
      if (git(root, ["rev-parse", "HEAD"], {spawn: adapters.spawn || spawnSync}) !== pending.baseHead) {
        return failBeforeWorktree("branch-identity", `branch ${branch} no longer has its recorded base as the current engine HEAD`);
      }
      const rootPending = {...pending, gates, head};
      writeJson(path.join(root, AUTO_ADOPT_PENDING_MIRROR), rootPending);
      return { ...common, status: "pending", branch, adoptedHead: head, pendingRelease: rootPending, existing: true };
    }
    return failBeforeWorktree("branch-identity", `branch ${branch} already exists without a valid pending_release.json`);
  }
  const priorPending = uncollectedAutoAdopt(root);
  if (priorPending.length) return {...common, status: "deferred", pendingReleaseBlockers: priorPending,
    reason: `collect prior auto-adopt work first: ${priorPending.map(row => `${row.lane} (${row.reason})`).join("; ")}`};
  if (dirtyTrackedPaths.includes("package.json") || dirtyTrackedPaths.includes("package-lock.json")) {
    return failBeforeWorktree("clean-base", "source checkout has uncommitted tracked changes to package.json or package-lock.json; refusing auto-adopt because the dependency base is ambiguous");
  }
  let created = false, gate = "worktree-create", diagnostic = "", remotionIntakeStatus = remotion.status;
  const gates = {};
  const adapterContext = { adapters, spawn: adapters.spawn || spawnSync };
  // The candidate worktree has no .env (credentials are never copied), so its Gemini reviews returned credential-required and every
  // item came back UNREVIEWED (2026-10-27). The env loader's own ENGINE_ENV_FILE pointer names the source checkout's .env: a path,
  // never values, inherited by every gate process.
  const sourceEnvFile = path.join(root, ".env");
  if (!String(process.env.ENGINE_ENV_FILE || "").trim() && fs.existsSync(sourceEnvFile)) process.env.ENGINE_ENV_FILE = sourceEnvFile;
  common.candidateEnvFile = process.env.ENGINE_ENV_FILE ? "source-checkout .env (path only)" : "none";
  try {
    if (fs.existsSync(target)) throw new Error(`auto-adopt worktree path already exists: ${target}`);
    const add = invoke("git", ["worktree", "add", "-b", branch, target, baseHead], { cwd: root, timeout: 120000, spawn: adapterContext.spawn });
    if (add.status !== 0) throw new Error(`cannot create auto-adopt worktree: ${add.stderr || add.stdout}`);
    created = true;
    gate = "baseline-dependencies";
    if (adapters.installBaselineDependencies) await adapters.installBaselineDependencies({ root: target });
    else {
      const invocation = npmInvocation(["ci"]);
      const install = invoke(invocation.command, invocation.args, { cwd: target, timeout: 45 * 60 * 1000, spawn: adapterContext.spawn });
      if (install.status !== 0) throw new Error(`current-release npm ci failed: ${install.stderr || install.stdout || `exit ${install.status}`}`);
    }
    let candidateAudit = dependencies?.npmAuditProduction?.metadata ? dependencies.npmAuditProduction : null;
    if (!candidateAudit || dependencies?.failures?.some(row => row.check === "npm-audit")) throw new Error("current npm audit baseline is unavailable");
    const baselineAudit = { metadata: { vulnerabilities: candidateAudit.metadata.vulnerabilities || {} } };
    gate = "baseline-fixture-render";
    const baselineFixtures = await snapshotBaselineFixtures(target, adapters);
    for (const update of packages) {
      gate = `install:${update.name}`;
      if (adapters.installPackage) await adapters.installPackage({ root: target, update });
      else packageInstall(target, update, adapterContext.spawn);
    }

    if (registry.changes.length || packages.some(row => row.name === "hyperframes")) {
      gate = "hyperframes-catalog-build";
      if (adapters.buildCatalog) await adapters.buildCatalog({ root: target });
      else catalogBuild(target, adapterContext.spawn);
      const names = registry.changes.map(row => String(row.name));
      if (packages.some(row => row.name === "hyperframes")) {
        const index = readJson(path.join(target, "build/config/hyperframes_catalog_index.json"));
        const known = new Set((index?.items || []).filter(row => row.type !== "example-port").map(row => row.id));
        for (const id of known) if (!names.includes(id)) names.push(id);
      }
      gate = "hyperframes-item-qualification";
      const qualification = adapters.qualifyCatalog
        ? await adapters.qualifyCatalog({ root: target, itemNames: names })
        : catalogQualify(target, names, adapterContext.spawn);
      gates[gate] = {status:"passed",...(qualification&&typeof qualification==="object"?qualification:{})};
    }

    const remotionPackageChanged = packages.some(row => row.name === "remotion" || row.name.startsWith("@remotion/"));
    if (remotion.changes.length || remotionPackageChanged) {
      gate = "remotion-library-intake";
      const outcomes = await remotionIntake(target, validated.auto, {
        sourceIds: remotion.changes.map(row => row.id), forceAll: remotionPackageChanged,
        adapters, spawn: adapterContext.spawn, previousLockHash: baseLockHash,
      });
      common.remotionIntake = {...common.remotionIntake, ...outcomes};
      remotionIntakeStatus = outcomes.status;
    }

    for (const name of ["audit", "fixture-render-regression", "treatment-requalification", "affected-tests"]) {
      gate = name;
      const outcome = adapters.runGate
        ? await adapters.runGate(name, { root: target, baselineAudit, baselineFixtures, packages, registry, remotion, ...adapterContext })
        : await defaultRunGate(name, { root: target, baselineAudit, baselineFixtures, packages, registry, remotion, ...adapterContext });
      if (!outcome || outcome.status && !["passed", "not-required"].includes(outcome.status)) throw new Error(`${name} did not return a passing result`);
      gates[name] = outcome.status ? outcome : { status: "passed", ...outcome };
    }

    const report = {
      ...common, status: "pending", branch, baseHead, gates,
      remotionIntake: { ...common.remotionIntake, status: remotionIntakeStatus },
    };
    const reportPath = writeAdoptReport(target, report);
    const pending = {
      schemaVersion: 1, status: "pending-release", branch, date, baseHead,
      packages, registryItems: common.registryItems.map(row => ({ id: row.name, type: row.type, changeKind: row.changeKind })),
      remotionItems: remotion.changes.map(row => ({ id: row.id, license: row.license, kind: "remotion-sidecar" })),
      majorVersionUpdates: common.majorVersionUpdates, gates, remotionIntake: common.remotionIntake, reportPath, createdAt: now.toISOString(),
    };
    writeJson(path.join(target, "build/runtime/auto_adopt/pending_release.json"), pending);
    const commit = adapters.commit
      ? await adapters.commit({ root: target, branch, pending, reportPath })
      : stageAndCommit(target, branch, pending, reportPath, adapterContext.spawn);
    if (commit && typeof commit === "object" && commit.status && commit.status !== "passed") throw new Error(`auto-adopt commit failed: ${commit.error || commit.status}`);
    const adoptedHead = adapters.commit ? String(commit?.head || git(target, ["rev-parse", "HEAD"], { spawn: adapterContext.spawn })) : commit;
    const rootHeadAfter = git(root, ["rev-parse", "HEAD"], { spawn: adapterContext.spawn });
    if (rootHeadAfter !== baseHead) throw new Error("source checkout HEAD changed while auto-adopt was running");
    const rootPending = {...pending, head: adoptedHead};
    writeJson(path.join(root, AUTO_ADOPT_PENDING_MIRROR), rootPending);
    return {
      ...report, status: "pending", adoptedHead, pendingRelease: rootPending,
      autoAppliedPackages: packages.map(row => row.name), pendingReleaseFile: AUTO_ADOPT_PENDING_MIRROR,
    };
  } catch (error) {
    diagnostic = safeDiagnostic(error?.stack || error?.message || error, root);
    if(error?.catalogQualification){
      common.catalogQualification=error.catalogQualification;
      gates["hyperframes-item-qualification"]={status:"failed",...error.catalogQualification};
    }
    if (error?.remotionIntake) common.remotionIntake = {...common.remotionIntake, ...error.remotionIntake};
    if (gate === "remotion-library-intake" && !error?.remotionIntake) {
      common.remotionIntake = {...common.remotionIntake, status: "failed", items: [], error: diagnostic};
    }
    if (gate === "remotion-library-intake") remotionIntakeStatus = common.remotionIntake.status || "failed";
    if (created) {
      try { removeCandidate(root, branch, target, adapterContext.spawn); }
      catch (cleanupError) { diagnostic = `${diagnostic}\nAuto-adopt cleanup failed: ${safeDiagnostic(cleanupError.message, root)}`; }
    }
    let orderPath = null;
    const failureRegistry = registry || {changes: [], removed: []};
    const failureRemotion = remotion || {status: "unknown", changes: [], excluded: []};
    try { orderPath = writeFailureOrder(root, { date, baseHead, updates: packages, registry: failureRegistry, remotion: { ...failureRemotion, status: remotionIntakeStatus }, remotionIntake: common.remotionIntake, gate, diagnostic }); }
    catch (orderError) { diagnostic = `${diagnostic}\nCould not write auto order: ${safeDiagnostic(orderError.message, root)}`; }
    return { ...common, status: "failed", failedGate: gate, error: diagnostic, orderPath, gates };
  }
}
