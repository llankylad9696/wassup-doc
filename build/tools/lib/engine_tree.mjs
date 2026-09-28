import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

const POLICY_PATH = "build/config/engine_tree_policy.json";
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export function globPathMatches(pattern, relative) {
  const normalizedPattern = String(pattern).replaceAll("\\", "/").replace(/^\.\//, "");
  const normalizedPath = String(relative).replaceAll("\\", "/").replace(/^\.\//, "");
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
  return new RegExp(`${expression}$`).test(normalizedPath);
}

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return String(result.stdout || "");
}

export function loadEngineTreePolicy(root = process.cwd(), ref = null) {
  const policyRoot = !ref && !fs.existsSync(path.join(root, POLICY_PATH)) ? MODULE_ROOT : root;
  const raw = ref
    ? git(root, ["show", `${ref}:${POLICY_PATH}`])
    : fs.readFileSync(path.join(policyRoot, POLICY_PATH), "utf8");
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

export function computeEngineTreeHash(root = process.cwd(), ref = "HEAD") {
  const entries = engineTreeEntries(root, ref);
  const digest = crypto.createHash("sha256");
  digest.update("engine-tree-v1\n");
  for (const entry of entries) digest.update(`${entry.path}\0${entry.mode}\0${entry.objectId}\n`);
  return {algorithm: "sha256(git-tree-content-v1)", hash: digest.digest("hex"), fileCount: entries.length};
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
