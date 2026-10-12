import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {cacheKey, readVerifiedCache, sourceDigest, writeVerifiedCache} from "./verified_release_cache.mjs";

const POLICY_PATH = "build/config/engine_tree_policy.json";
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// Compiled once per pattern: engine-tree hashing matches every tracked file against every policy glob (2026-10-01:
// rebuilding the RegExp per call cost ~56 s per tree hash in test_creative_routing).
const GLOB_CACHE = new Map();
export function globPathMatches(pattern, relative) {
  const normalizedPath = String(relative).replaceAll("\\", "/").replace(/^\.\//, "");
  let compiled = GLOB_CACHE.get(pattern);
  if (!compiled) { compiled = compileGlob(pattern); GLOB_CACHE.set(pattern, compiled); }
  return compiled.test(normalizedPath);
}

function compileGlob(pattern) {
  const normalizedPattern = String(pattern).replaceAll("\\", "/").replace(/^\.\//, "");
  let expression = "^";
  for (let index = 0; index < normalizedPattern.length; index += 1) {
    const char = normalizedPattern[index];
    if (char === "*" && normalizedPattern[index + 1] === "*") {
      expression += ".*";
      index += 1;
    } else if (char === "*") {
      expression += "[^/]*";
    } else if (char === "?") {
      expression += "[^/]";
    } else if (char === "[" && /^[[A-Za-z0-9-]+]/.test(normalizedPattern.slice(index))) {
      // Simple character class such as [0-9] (same meaning as in .gitignore and git pathspecs).
      const close = normalizedPattern.indexOf("]", index);
      expression += normalizedPattern.slice(index, close + 1);
      index = close;
    } else {
      expression += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
    }
  }
  return new RegExp(`${expression}$`);
}

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return String(result.stdout || "");
}

// isEngineOwnedPath is called once per protected file (757): re-reading the policy each time cost ~15 s per adoption check.
const policyTextMemo = new Map();
function readPolicyText(file) {
  const stat = fs.statSync(file), key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`;
  const cached = policyTextMemo.get(file);
  if (cached?.key === key) return cached.text;
  const text = fs.readFileSync(file, "utf8");
  policyTextMemo.set(file, {key, text});
  return text;
}
export function loadEngineTreePolicy(root = process.cwd(), ref = null) {
  const policyRoot = !ref && !fs.existsSync(path.join(root, POLICY_PATH)) ? MODULE_ROOT : root;
  const raw = ref
    ? git(root, ["show", `${ref}:${POLICY_PATH}`])
    : readPolicyText(path.join(policyRoot, POLICY_PATH));
  const policy = JSON.parse(raw);
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.channelOwnedPaths) || !Array.isArray(policy.runtimeStatePaths) || !Array.isArray(policy.releaseArtifactPaths)) {
    throw new Error("engine tree policy is malformed; refusing to hash an ambiguous file set");
  }
  return policy;
}

export function isChannelProject(root = process.cwd()) {
  return fs.existsSync(path.join(root, "build", "channel_project.json"));
}

export function isChannelOwnedPath(relative, root = process.cwd()) {
  const value = String(relative).replaceAll("\\", "/");
  return loadEngineTreePolicy(root).channelOwnedPaths.some(pattern => globPathMatches(pattern, value));
}

export function isRuntimeStatePath(relative, root = process.cwd()) {
  const value = String(relative).replaceAll("\\", "/");
  return loadEngineTreePolicy(root).runtimeStatePaths.some(pattern => globPathMatches(pattern, value));
}

export function isEngineOwnedPath(relative, root = process.cwd()) {
  const value = String(relative).replaceAll("\\", "/");
  const policy = loadEngineTreePolicy(root);
  return ![...policy.channelOwnedPaths, ...policy.runtimeStatePaths, ...policy.releaseArtifactPaths, ...(policy.directorPaths || [])]
    .some(pattern => globPathMatches(pattern, value));
}

export function engineTreeEntries(root = process.cwd(), ref = "HEAD") {
  const policy = loadEngineTreePolicy(root, ref);
  const raw = git(root, ["ls-tree", "-r", "-z", "--full-tree", ref]);
  const rows = [];
  for (const record of String(raw).split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    if (tab < 0) throw new Error("git returned a malformed tree record");
    const [mode, kind, objectId] = record.slice(0, tab).split(" ");
    const relative = record.slice(tab + 1).replaceAll("\\", "/");
    if (!(["blob", "commit"].includes(kind) && /^(?:100644|100755|120000|160000)$/.test(mode || "") && /^(?:100644|100755|120000)$/.test(mode || "") === (kind === "blob") && /^(?:160000)$/.test(mode || "") === (kind === "commit") && /^[0-9a-f]{40,64}$/i.test(objectId || ""))) continue;
    const excluded = [...policy.channelOwnedPaths, ...policy.runtimeStatePaths, ...policy.releaseArtifactPaths, ...(policy.directorPaths || [])]
      .some(pattern => globPathMatches(pattern, relative));
    if (!excluded) rows.push({path: relative, mode, objectId});
  }
  return rows.sort((left, right) => left.path.localeCompare(right.path));
}

// A full object id names immutable content (its tree and the policy file read at that ref), so its hash never changes.
const objectTreeHashMemo = new Map();
const TREE_CACHE_VERSION = "engine-tree-commit-v1";
export function computeEngineTreeHash(root = process.cwd(), ref = "HEAD", {cache = "use"} = {}) {
  // Resolve to a commit, never a tag or tree object. Only commits have an immutable policy and file set.
  let object = String(ref),commitResolved=false;
  if (/^[A-Za-z0-9][A-Za-z0-9._\/^{}~-]*$/.test(object)) {
    const resolved = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${object}^{commit}`], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
    if (!resolved.error && resolved.status === 0 && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(resolved.stdout).trim())) {object = String(resolved.stdout).trim();commitResolved=true;}
  }
  if (commitResolved) {
    ref = object;
    const key = `${path.resolve(root)}\0${ref}`;
    if (cache !== "bypass" && objectTreeHashMemo.has(key)) return {...objectTreeHashMemo.get(key)};
    const persistentKey = cacheKey([TREE_CACHE_VERSION, object, sourceDigest([fileURLToPath(import.meta.url)])]);
    const hit = cache === "bypass" ? null : readVerifiedCache(root, "engine-tree", persistentKey);
    if (hit && hit.algorithm === "sha256(git-tree-content-v1)" && /^[a-f0-9]{64}$/.test(hit.hash) && Number.isSafeInteger(hit.fileCount) && hit.fileCount >= 0) {
      objectTreeHashMemo.set(key, hit);
      return {...hit};
    }
    const result = computeEngineTreeHashUncached(root, ref);
    writeVerifiedCache(root, "engine-tree", persistentKey, result);
    objectTreeHashMemo.set(key, result);
    return {...objectTreeHashMemo.get(key)};
  }
  return computeEngineTreeHashUncached(root, ref);
}
function computeEngineTreeHashUncached(root, ref) {
  const entries = engineTreeEntries(root, ref);
  const digest = crypto.createHash("sha256");
  digest.update("engine-tree-v1\n");
  for (const entry of entries) digest.update(`${entry.path}\0${entry.mode}\0${entry.objectId}\n`);
  return {algorithm: "sha256(git-tree-content-v1)", hash: digest.digest("hex"), fileCount: entries.length};
}

function currentTreePaths(root) {
  const result = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
  if (!result.error && result.status === 0) return {gitBacked: true, paths: String(result.stdout || "").split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/"))};
  const rows = [];
  const ignoredDirectories = new Set([".git", "node_modules", ".tmp", ".worktrees"]);
  const visit = (directory, relative = "") => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (!relative && ignoredDirectories.has(entry.name)) continue;
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const childPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(childPath, childRelative);
      else rows.push(childRelative);
    }
  };
  visit(root);
  return {gitBacked: false, paths: rows};
}

function currentTreeModes(root) {
  const result = spawnSync("git", ["ls-files", "--stage", "-z"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
  if (result.error || result.status !== 0) return new Map();
  const modes = new Map();
  for (const record of String(result.stdout || "").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    if (tab < 0) throw new Error("git returned a malformed index entry while fingerprinting the engine tree");
    const [mode, , stage] = record.slice(0, tab).split(" ");
    if (stage !== "0") throw new Error("engine tree has an unresolved index conflict; refusing W103 fingerprinting");
    modes.set(record.slice(tab + 1).replaceAll("\\", "/"), mode);
  }
  return modes;
}

function normalizedCurrentTreeContent(relative, bytes) {
  if (relative !== "build/config/media_flow.json") return bytes;
  const config = JSON.parse(bytes.toString("utf8"));
  if (config?.poolFirst) config.poolFirst.selectable = false;
  const gate = config?.poolFirst?.cutoverGate;
  if (gate) {
    gate.status = "not-passed";
    delete gate.evidenceSha256;
    delete gate.evidenceBundle;
    if (gate.canonicalS10S16Gate) {
      gate.canonicalS10S16Gate.status = "not-passed";
      delete gate.canonicalS10S16Gate.evidenceSha256;
      delete gate.canonicalS10S16Gate.engineTreeSha256;
    }
  }
  return Buffer.from(`${JSON.stringify(config, null, 2)}\n`, "utf8");
}

/** Hash the live engine-owned source tree, including working-tree edits and new files. */
export function computeCurrentEngineTreeHash(root = process.cwd()) {
  const absoluteRoot = path.resolve(root);
  const policy = loadEngineTreePolicy(absoluteRoot);
  const excludedPatterns = [...policy.channelOwnedPaths, ...policy.runtimeStatePaths, ...policy.releaseArtifactPaths, ...(policy.directorPaths || [])];
  const tree = currentTreePaths(absoluteRoot);
  const headEntries = tree.gitBacked ? engineTreeEntries(absoluteRoot, "HEAD") : [];
  const headByPath = new Map(headEntries.map(entry => [entry.path, entry]));
  const indexedModes = currentTreeModes(absoluteRoot);
  const changedPaths = new Set();
  if (tree.gitBacked) {
    const changed = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD", "--"], {cwd: absoluteRoot, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
    if (changed.error || changed.status !== 0) throw new Error("git could not establish the current engine working-tree delta");
    for (const relative of String(changed.stdout || "").split("\0").filter(Boolean)) changedPaths.add(relative.replaceAll("\\", "/"));
  }
  const currentPaths = new Set(tree.paths);
  const pathSet = new Set();
  if (tree.gitBacked) {
    for (const entry of headEntries) {
      if (currentPaths.has(entry.path) || changedPaths.has(entry.path)) pathSet.add(entry.path);
    }
    for (const relative of currentPaths) {
      const normalized = relative.replaceAll("\\", "/");
      if (headByPath.has(normalized) || normalized.split("/").some(part => [".git", "node_modules", ".tmp", ".worktrees"].includes(part))) continue;
      if (!excludedPatterns.some(pattern => globPathMatches(pattern, normalized))) pathSet.add(normalized);
    }
  } else {
    for (const relative of currentPaths) {
      const normalized = relative.replaceAll("\\", "/");
      if (!excludedPatterns.some(pattern => globPathMatches(pattern, normalized)) && !normalized.split("/").some(part => [".git", "node_modules", ".tmp", ".worktrees"].includes(part))) pathSet.add(normalized);
    }
  }
  const paths = [...pathSet].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  const digest = crypto.createHash("sha256");
  digest.update("w103-current-engine-tree-v2\n");
  let fileCount = 0;
  for (const relative of paths) {
    const filename = path.join(absoluteRoot, ...relative.split("/"));
    let stat;
    try { stat = fs.lstatSync(filename); } catch (error) {
      if (tree.gitBacked && changedPaths.has(relative) && error?.code === "ENOENT") continue;
      throw new Error(`engine tree file cannot be read: ${relative}`);
    }
    const source = stat.isSymbolicLink() ? Buffer.from(`symlink:${fs.readlinkSync(filename)}`, "utf8")
      : stat.isDirectory() ? Buffer.from(`gitlink:${indexedModes.get(relative) || "unindexed"}`, "utf8") : fs.readFileSync(filename);
    const mode = stat.isSymbolicLink() ? "120000" : (process.platform !== "win32" && (stat.mode & 0o111) ? "100755" : (indexedModes.get(relative) || "100644"));
    const headEntry = headByPath.get(relative);
    let contentIdentity;
    if (!changedPaths.has(relative) && relative !== "build/config/media_flow.json" && headEntry) {
      contentIdentity = `git:${headEntry.objectId}`;
    } else {
      let content = normalizedCurrentTreeContent(relative, source);
      if (!content.includes(0)) {
        const text = content.toString("utf8");
        if (Buffer.from(text, "utf8").equals(content)) content = Buffer.from(text.replace(/\r\n?/g, "\n"), "utf8");
      }
      contentIdentity = `sha256:${crypto.createHash("sha256").update(content).digest("hex")}`;
    }
    digest.update(`${relative}\0${mode}\0${contentIdentity}\n`);
    fileCount += 1;
  }
  return {algorithm: "sha256(w103-current-engine-tree-v2)", hash: digest.digest("hex"), fileCount};
}

export function changedEnginePaths(root = process.cwd(), base = null, head = "HEAD") {
  const args = base
    ? ["diff", "--name-only", "-z", `${base}...${head}`]
    : ["ls-tree", "-r", "-z", "--name-only", head];
  const raw = git(root, args);
  return [...new Set(String(raw).split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/")))]
    .filter(relative => isEngineOwnedPath(relative, root))
    .sort((a, b) => a.localeCompare(b));
}
