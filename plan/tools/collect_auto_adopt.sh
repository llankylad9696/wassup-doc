#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
root_arg="${1:-$(cd "$script_dir/../.." && pwd -P)}"
root="$(cd "$root_arg" && pwd -P)"
pending_rel="build/runtime/auto_adopt/pending_release.json"
mirror_rel="build/runtime/auto_adopt/pending_release_head.json"
marker_dir="$root/build/runtime/auto_adopt"
applied_here=0
original_head=""

restore_on_failure() {
  status=$?
  if [ "$status" -ne 0 ] && [ "$applied_here" = 1 ] && [ -n "$original_head" ]; then
    git -C "$root" reset --hard "$original_head" >/dev/null 2>&1 || true
    git -C "$root" cherry-pick --quit >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap restore_on_failure EXIT

meta="$(node --input-type=module - "$root" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";

const root = path.resolve(process.argv[2]);
const pendingPath = "build/runtime/auto_adopt/pending_release.json";
const mirrorPath = "build/runtime/auto_adopt/pending_release_head.json";
const requiredGates = ["audit", "fixture-render-regression", "affected-tests", "treatment-requalification"];
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function git(args, {allowFailure = false} = {}) {
  const result = spawnSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024});
  if (result.status !== 0 && !allowFailure) throw new Error(`git ${args[0]} failed (${result.status ?? result.error?.code ?? "unknown"})`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim()};
}
function readBranchFile(branch, relative) {
  const result = git(["show", `${branch}:${relative}`], {allowFailure: true});
  if (result.status !== 0) return null;
  return result.stdout;
}
function safeRelative(value) {
  return typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !path.win32.isAbsolute(value)
    && !value.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..");
}
function reportGates(pending, branch) {
  if (!safeRelative(pending?.reportPath)) return null;
  const text = readBranchFile(branch, pending.reportPath);
  if (!text) return null;
  const gates = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*([a-z][a-z0-9-]*):\s*(passed|not-required)(?:\s|$)/i);
    if (match) gates[match[1]] = {status: match[2]};
  }
  return gates;
}
function green(pending, branch) {
  const gates = pending?.gates || reportGates(pending, branch);
  return pending?.schemaVersion === 1 && pending.status === "pending-release" && pending.branch === branch
    && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(String(pending.baseHead || ""))
    && gates && requiredGates.every(name => ["passed", "not-required"].includes(gates[name]?.status))
    && Object.values(gates).every(row => row && ["passed", "not-required"].includes(row.status));
}
function liveSharedLanes() {
  const temp = path.join(root, ".tmp"), worktrees = path.join(root, ".worktrees"), mainModules = path.join(root, "node_modules");
  if (!fs.existsSync(temp)) return [];
  let mainReal = null;
  try { mainReal = fs.realpathSync(mainModules); } catch {}
  const rows = [];
  for (const name of fs.readdirSync(temp).filter(value => /^lane_owner\..+\.pid$/.test(value)).sort()) {
    const id = name.slice("lane_owner.".length, -".pid".length);
    if (!/^W\d+[A-Za-z]?$/.test(id)) continue;
    const laneRoot = path.join(worktrees, id), ownerPath = path.join(temp, name);
    if (!fs.existsSync(laneRoot)) continue;
    const pid = Number(fs.readFileSync(ownerPath, "utf8").trim());
    if (!Number.isInteger(pid) || pid < 1) continue;
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch (error) { alive = error?.code === "EPERM"; }
    if (!alive) continue;
    const linkRecord = path.join(laneRoot, ".lane_links");
    const listedShared = fs.existsSync(linkRecord) && fs.readFileSync(linkRecord, "utf8").split(/\r?\n/).includes("node_modules");
    let resolvedShared = false;
    try { resolvedShared = Boolean(mainReal) && fs.realpathSync(path.join(laneRoot, "node_modules")) === mainReal; } catch {}
    if (listedShared || resolvedShared) rows.push({id, pid});
  }
  return rows;
}
function markerMatches(branch, branchHead) {
  const date = branch.slice("auto/adopt-".length);
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(root, "build/runtime/auto_adopt", `COLLECTED-${date}.json`), "utf8"));
    return marker.status === "collected" && marker.branch === branch && marker.branchHead === branchHead;
  } catch { return false; }
}
function parsePending(branch) {
  const text = readBranchFile(branch, pendingPath);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { throw new Error(`pending record on ${branch} is malformed`); }
}
function packageVersionsMatch(branch, pending) {
  const pkgText = readBranchFile(branch, "package.json"), lockText = readBranchFile(branch, "package-lock.json");
  if (!pkgText || !lockText) throw new Error(`${branch} is missing package.json or package-lock.json`);
  const pkg = JSON.parse(pkgText), lock = JSON.parse(lockText);
  if (!Array.isArray(pending.packages)) throw new Error(`${branch} pending package version list is malformed`);
  for (const row of pending.packages) {
    if (!row || typeof row.name !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(String(row.latest || ""))) {
      throw new Error(`${branch} has a malformed recorded package version`);
    }
    const manifestVersion = pkg.dependencies?.[row.name] ?? pkg.devDependencies?.[row.name];
    const lockVersion = lock.packages?.[`node_modules/${row.name}`]?.version;
    if (manifestVersion !== row.latest || lockVersion !== row.latest) throw new Error(`${row.name} recorded version does not match the branch lockfile`);
  }
}

const head = git(["rev-parse", "HEAD"]).stdout;
const dirty = git(["status", "--porcelain", "--untracked-files=all"]).stdout;
if (dirty) throw new Error("collection requires a clean main checkout");
const mirrorFile = path.join(root, mirrorPath);
let mirror = null;
try { mirror = JSON.parse(fs.readFileSync(mirrorFile, "utf8")); }
catch (error) { if (error?.code !== "ENOENT") throw new Error("runtime pending head record is malformed"); }
const refs = git(["for-each-ref", "--format=%(refname:short)", "refs/heads/auto/adopt-*"]).stdout.split(/\r?\n/).filter(Boolean);
let candidates = refs.map(branch => ({branch, pending: parsePending(branch)})).filter(row => row.pending);
if (mirror) candidates = candidates.filter(row => row.branch === mirror.branch);
else candidates = candidates.filter(row => {
  const branchHead = git(["rev-parse", `refs/heads/${row.branch}`]).stdout;
  return !markerMatches(row.branch, branchHead);
});
if (!candidates.length) {
  if (mirror) throw new Error(`runtime pending record names missing auto-adopt branch ${mirror.branch}; branch refs=${refs.join(",") || "none"}`);
  process.stdout.write(JSON.stringify({status: "no-pending"}));
  process.exit(0);
}
if (candidates.length !== 1) throw new Error(`multiple auto-adopt branches require collection: ${candidates.map(row => row.branch).join(", ")}`);
const {branch, pending} = candidates[0];
if (!green(pending, branch)) throw new Error(`${branch} pending record or required gates are not green`);
const branchHead = git(["rev-parse", `refs/heads/${branch}`]).stdout;
const branchParent = git(["rev-parse", `${branch}^`], {allowFailure: true});
if (branchParent.status !== 0 || branchParent.stdout !== pending.baseHead) throw new Error(`${branch} head does not match its recorded base`);
if (mirror && (mirror.branch !== branch || mirror.head !== branchHead || mirror.baseHead !== pending.baseHead)) throw new Error(`${branch} runtime pending head does not match the branch`);
const alreadyApplied = git(["merge-base", "--is-ancestor", branchHead, head], {allowFailure: true}).status === 0;
if (head !== pending.baseHead && !alreadyApplied) throw new Error(`main HEAD ${head} does not match pending base ${pending.baseHead}`);
if (head === pending.baseHead && alreadyApplied) throw new Error(`${branch} has an unexpected ancestry match at its base`);
const changed = git(["diff", "--name-only", `${pending.baseHead}..${branch}`]).stdout.split(/\r?\n/).filter(Boolean);
if (changed.some(file => /^(?:channels|production)\//.test(file))) throw new Error(`${branch} changes channel-owned files`);
packageVersionsMatch(branch, pending);
const lanes = liveSharedLanes();
if (lanes.length) throw new Error(`npm install refused while shared-node_modules lane work is running: ${lanes.map(row => `${row.id} (pid ${row.pid})`).join(", ")}`);
process.stdout.write(JSON.stringify({status: "ready", branch, branchHead, baseHead: pending.baseHead, currentHead: head,
  alreadyApplied, pendingSha256: hash(readBranchFile(branch, pendingPath)), date: pending.date || branch.slice("auto/adopt-".length)}));
NODE
)"

mapfile -t fields < <(node -e 'const m=JSON.parse(process.argv[1]); for (const k of ["status","branch","branchHead","baseHead","currentHead","alreadyApplied","pendingSha256","date"]) console.log(m[k] ?? "");' "$meta")
status="${fields[0]:-}"
if [ "$status" = "no-pending" ]; then
  echo "collect_auto_adopt: no pending branch"
  exit 0
fi
branch="${fields[1]:-}"
branch_head="${fields[2]:-}"
base_head="${fields[3]:-}"
original_head="${fields[4]:-}"
already_applied="${fields[5]:-false}"
pending_sha="${fields[6]:-}"
date="${fields[7]:-}"
if [ "$status" != "ready" ] || [ -z "$branch" ] || [ -z "$branch_head" ] || [ -z "$base_head" ]; then
  echo "collect_auto_adopt: preflight did not return a valid pending branch" >&2
  exit 1
fi

if [ "$already_applied" != "true" ]; then
  git -C "$root" cherry-pick --no-commit "$branch"
  applied_here=1
fi
if command -v cygpath >/dev/null 2>&1; then
  npm_cache="$(cygpath -w "$root")\\build\\runtime\\npm-cache"
else
  npm_cache="$root/build/runtime/npm-cache"
fi
(cd "$root" && npm_config_cache="$npm_cache" npm install) >/dev/null 2>&1 || {
  echo "collect_auto_adopt: npm install failed; pending branch remains available for retry" >&2
  exit 1
}

pending_file="$root/$pending_rel"
if [ -e "$pending_file" ]; then
  git -C "$root" rm --force -- "$pending_rel" >/dev/null
fi
rm -f "$root/$mirror_rel"
git -C "$root" add -u
if [ -n "$(git -C "$root" diff --cached --name-only)" ]; then
  git -C "$root" -c user.name="Auto-adopt collector" -c user.email="auto-adopt-collector@localhost" \
    commit -m "collect auto-adopt ${date}"
fi
git -C "$root" cherry-pick --quit >/dev/null 2>&1 || true
applied_here=0

node --input-type=module - "$root" "$branch" "$branch_head" "$base_head" "$pending_sha" "$date" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
const [root, branch, branchHead, baseHead, pendingSha256, date] = process.argv.slice(2);
const result = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
if (result.status !== 0) throw new Error("cannot read collected engine HEAD");
const marker = {schemaVersion: 1, status: "collected", branch, branchHead, baseHead,
  collectionHead: result.stdout.trim(), pendingSha256,
  collectedAt: new Date().toISOString()};
const file = path.join(root, "build/runtime/auto_adopt", `COLLECTED-${date}.json`);
fs.mkdirSync(path.dirname(file), {recursive: true});
const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(marker, null, 2)}\n`, {flag: "wx"});
fs.renameSync(temp, file);
NODE
echo "collect_auto_adopt: collected $branch at $branch_head"
