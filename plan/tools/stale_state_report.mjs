#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {inspectStaleRuntimeState} from "../../build/tools/lib/stale_state.mjs";

const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const slash = value => String(value).replaceAll("\\", "/");

function safeWalk(root, relative, maxDepth = 12, depth = 0, out = []) {
  const target = path.resolve(root, relative);
  if (target !== path.resolve(root) && !target.startsWith(`${path.resolve(root)}${path.sep}`)) return out;
  let stat;
  try { stat = fs.lstatSync(target); } catch { return out; }
  if (stat.isSymbolicLink()) return out;
  if (stat.isFile()) { out.push(slash(relative)); return out; }
  if (!stat.isDirectory() || depth >= maxDepth) return out;
  let entries;
  try { entries = fs.readdirSync(target, {withFileTypes: true}); } catch { return out; }
  for (const entry of entries) {
    if ([".git", "node_modules", ".worktrees", ".env", "assets", "videos", "scripts", "research", "metadata", ".codex", "runtime"].includes(entry.name) || entry.isSymbolicLink()) continue;
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) safeWalk(root, child, maxDepth, depth + 1, out);
    else if (entry.isFile() && !entry.name.startsWith(".env")) out.push(slash(child));
  }
  return out;
}

function suspiciousName(name) {
  return /(?:\.lock$|\.tmp$|\.pending\.json$|\.lease(?:\.|$)|retry|reasoning-runs|repair_queue|provider_watch)/i.test(name);
}

function namedRuntimeLeftovers(root) {
  const found = new Set();
  for (const relative of ["build", "production/jobs", "production/completed", ".tmp", ".codex", "research"]) {
    for (const file of safeWalk(root, relative, 9)) if (suspiciousName(path.basename(file))) found.add(file);
  }
  return [...found].sort();
}

function referenceFiles(root) {
  const candidates = [
    "production/EXECUTION_MAP.json",
    "package.json",
    ...safeWalk(root, "build/tools", 12).filter(isTestSource),
    ...safeWalk(root, "engine/tests", 8).filter(isTestSource),
    ...safeWalk(root, "engine-tests", 8).filter(isTestSource),
    ...safeWalk(root, "plan/tools", 8).filter(isTestSource),
    ...safeWalk(root, "tests", 8).filter(isTestSource),
    ...safeWalk(root, "test", 8).filter(isTestSource),
  ];
  return [...new Set(candidates)].filter(file => fs.existsSync(path.join(root, file)));
}

function isTestSource(file) {
  return /(?:^|\/)(?:test_[^/]+\.(?:mjs|js|cjs|ts)|[^/]+\.(?:test|spec)\.(?:mjs|js|cjs|ts))$/i.test(file);
}

function prototypeCandidates(root) {
  const indexes = referenceFiles(root), corpus = indexes.map(file => {
    try { return fs.readFileSync(path.join(root, file), "utf8").toLowerCase().replaceAll("\\", "/"); }
    catch { return ""; }
  }).join("\n");
  const sourceRoots = ["build/tools", "engine", "engine-tests", "plan/tools"];
  const files = sourceRoots.flatMap(relative => safeWalk(root, relative, 14));
  return [...new Set(files)].filter(file => {
    if (!/\.(?:mjs|js|cjs|ts|sh|py|json)$/i.test(file) || /(?:^|\/)test_[^/]+\.mjs$/i.test(file)) return false;
    const lower = file.toLowerCase();
    const base = path.posix.basename(lower);
    return !corpus.includes(lower) && !corpus.includes(base);
  }).sort();
}

function commonRepoRoot(root) {
  const result = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) return null;
  const common = path.resolve(root, String(result.stdout || "").trim());
  return path.basename(common).toLowerCase() === ".git" ? path.dirname(common) : null;
}

function gitWorktrees(root) {
  const result = spawnSync("git", ["worktree", "list", "--porcelain"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) return [];
  return String(result.stdout || "").split(/\r?\n/).reduce((rows, line) => {
    if (line.startsWith("worktree ")) rows.push({path: line.slice("worktree ".length), branch: null, detached: false});
    else if (line.startsWith("branch ") && rows.length) rows.at(-1).branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    else if (line === "detached" && rows.length) rows.at(-1).detached = true;
    return rows;
  }, []);
}

function channelRepos(channelsRoot) {
  let entries;
  try { entries = fs.readdirSync(channelsRoot, {withFileTypes: true}); } catch { return []; }
  return entries.filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => ({slug: entry.name, root: path.join(channelsRoot, entry.name)}));
}

export function buildStaleStateReport({engineRoot = process.cwd(), channelsRoot = null} = {}) {
  const engine = path.resolve(engineRoot), mainRoot = commonRepoRoot(engine) || engine;
  const channels = path.resolve(channelsRoot || path.join(path.dirname(mainRoot), "channels"));
  const repos = [{kind: "engine", slug: path.basename(engine), root: engine}, ...channelRepos(channels).map(row => ({kind: "channel", ...row}))];
  return {
    generatedAt: new Date().toISOString(),
    reportOnly: true,
    channelsRoot: channels,
    repositories: repos.map(repo => ({
      kind: repo.kind,
      slug: repo.slug,
      root: repo.root,
      runtimeLeftovers: inspectStaleRuntimeState({root: repo.root, deep: true}),
      namedLeftovers: namedRuntimeLeftovers(repo.root),
      prototypeCandidates: prototypeCandidates(repo.root),
      worktrees: repo.kind === "engine" ? gitWorktrees(repo.root) : [],
    })),
    deletionPolicy: "report-only; no paths were modified. Director review decides any prototype cleanup.",
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = buildStaleStateReport({engineRoot: value("--engine-root") || process.cwd(), channelsRoot: value("--channels-root")});
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    for (const repo of report.repositories) {
      console.log(`${repo.kind} ${repo.slug}: ${repo.runtimeLeftovers.length} runtime candidates, ${repo.namedLeftovers.length} named leftovers, ${repo.prototypeCandidates.length} unreferenced source candidates`);
      for (const worktree of repo.worktrees) console.log(`  worktree ${worktree.path} branch=${worktree.branch || (worktree.detached ? "detached" : "unknown")}`);
      for (const entry of repo.runtimeLeftovers) console.log(`  runtime ${entry.path} [${entry.ruleId}; ${entry.stale ? "stale" : "retained"}; ${entry.action}]`);
      for (const item of repo.namedLeftovers) console.log(`  leftover ${item}`);
      for (const item of repo.prototypeCandidates) console.log(`  prototype-candidate ${item}`);
    }
  }
}
