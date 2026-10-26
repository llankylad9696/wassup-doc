import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {globPathMatches, loadEngineTreePolicy} from "./engine_tree.mjs";
import {purgeSupersededRunMedia, purgeTerminalEpisodeMedia} from "./episode_media_retention.mjs";
import {readControlPacket} from "./control_packet.mjs";
import {readRegistry} from "./channel_projects.mjs";
import {appendReleaseTimingEvents} from "./stage_timing.mjs";

const REGISTRY = [
  {id: "stage-journal-lock", paths: ["build/stage_journal.json.lock"], proof: "recorded owner PID is dead and lock is at least 30 seconds old; a legacy empty lock is at least 120 seconds old", action: "remove"},
  {id: "owned-runtime-lock", patterns: ["build/*.lock", "build/runtime/*.lock", "build/runtime/**/*.lock", "build/analytics/*.lock", "build/analytics/**/*.lock", "production/jobs/**/*.lock"], proof: "lock has a valid owner PID, PID is definitively dead, and lock is at least 30 seconds old", action: "remove"},
  {id: "orphan-json-temp", patterns: ["*.json.*.tmp", "**/*.json.*.tmp"], proof: "the PID recorded in the exact .json.<pid>.tmp suffix is definitively dead", action: "remove"},
  {id: "atomic-temp", patterns: ["build/**/*.tmp", "production/jobs/**/*.tmp", ".tmp/**/*.tmp", ".codex/**/*.tmp", "research/**/*.tmp"], proof: "atomic-temp filename records a PID that is definitively dead and file is at least 10 minutes old", action: "remove"},
  {id: "python-bytecode-cache", paths: ["__pycache__"], patterns: ["**/__pycache__", "**/__pycache__/**"], proof: "directory is exactly a Python bytecode cache and contains no reparse points", action: "remove"},
  {id: "junk-root-file", paths: ["{}", "debug.log"], patterns: ["*"], proof: "root-level untracked file is zero bytes or has a known scratch name", action: "archive"},
  {id: "codex-quota-marker", paths: [".tmp/codex_quota_exhausted_until"], proof: "valid eligibility timestamp is in the past; malformed legacy marker is at least 24 hours old", action: "remove-or-archive"},
  {id: "capability-cache", patterns: ["build/runtime/maintenance/*_lease.json"], proof: "schema-v1 lease expiry is in the past", action: "remove"},
  {id: "spent-workflow-retry-marker", patterns: ["production/jobs/**/job.json"], proof: "clear creative/adopted retry markers only when every matching successor is terminal; retain input-change retry authority until its exact stage outcome is committed", action: "clear-field-or-retain"},
  {id: "active-job-lease", patterns: ["production/jobs/**/.supervisor-lease/owner.json"], proof: "well-formed unreleased owner PID is dead and owner timestamp is at least 30 seconds old", action: "remove"},
  {id: "released-lease-archive", patterns: ["production/jobs/**/.supervisor-lease.released.*"], proof: "well-formed released owner has a dead PID and release is at least 24 hours old", action: "archive"},
  {id: "unreferenced-invalid-repair", patterns: ["build/runtime/repair_queue/*.json"], proof: "report-invalid record is not referenced by an active job and is at least 30 days old", action: "archive"},
  {id: "provider-watch-evidence", patterns: ["build/runtime/provider_watch/**"], proof: "provider-watch reports are diagnostic evidence; no automatic stale deletion rule", action: "retain"},
  {id: "maintenance-evidence", patterns: ["build/runtime/maintenance/**"], proof: "maintenance reports and checkpoints are diagnostic evidence; no automatic stale deletion rule", action: "retain"},
  {id: "reasoning-run-evidence", patterns: ["production/jobs/**/reasoning-runs/**"], proof: "worker task/result sidecars are evidence; incomplete runs require work-order reconciliation", action: "retain"},
  {id: "service-lifecycle-lease", paths: ["build/runtime/omniroute_lease.json"], proof: "service lifecycle owns expiry and stop decisions", action: "retain"},
  {id: "pending-transaction", patterns: ["build/*.pending.json", "build/**/*.pending.json", ".codex/*.pending.json", ".codex/**/*.pending.json", "research/*.pending.json", "research/**/*.pending.json"], proof: "pending transactions are owned by their canonical resolver/writer", action: "retain"},
  {id: "codex-unreferenced-evidence", patterns: [".codex/**"], proof: "untracked Codex evidence is not referenced by the governance packet or runtime identity sidecar", action: "archive"},
  {id: "checkpoint-store", subtrees: ["build/runtime/checkpoints"], owner: "checkpoint_store.mjs / p_engine_rebind.mjs", proof: "input-keyed checkpoints are retained and reconciled by the checkpoint store and P rebind", action: "retain-subtree"},
  {id: "provider-page-store", subtrees: ["build/runtime/provider_pages"], owner: "provider_frontier.mjs", proof: "provider page cache lifecycle belongs to provider frontier", action: "retain-subtree"},
  {id: "pipeline-run-store", subtrees: ["build/runtime/pipeline/*/runs/*"], owner: "P pipeline run store / p_engine_rebind.mjs", proof: "run artifacts and work units are retained or archived by the P pipeline lifecycle", action: "retain-subtree"},
  {id: "stage-retry-store-archive", subtrees: ["build/runtime/pipeline/stage_retries.d.migrated-*"], owner: "stage_retry_store.mjs", proof: "W741: the pre-database row-file store, archived after its one-time import into stage_retries.sqlite; kept until the database is verified in production, never walked", action: "retain-subtree"},
  {id: "pipeline-checks-cache", subtrees: ["build/runtime/pipeline/*/checks_cache"], owner: "p05_checks.mjs / p05_claude_judge.mjs", proof: "input-keyed check results are managed by their checks cache", action: "retain-subtree"},
  {id: "claude-bridge-store", subtrees: ["build/runtime/claude_bridge"], owner: "claude_session_bridge.mjs", proof: "bridge session state belongs to the bridge lifecycle", action: "retain-subtree"},
  {id: "stage-profile-store", subtrees: ["build/runtime/stage_profiles"], owner: "stage_wallclock_review.mjs", proof: "stage profiles have their own bounded retention policy", action: "retain-subtree"},
  {id: "stale-state-archive", subtrees: ["build/runtime/stale_state/archive"], owner: "stale_state.mjs", proof: "archived stale-state evidence is retained by this sweeper", action: "retain-subtree"},
];

export const STALE_STATE_REGISTRY = Object.freeze(REGISTRY.map(row => Object.freeze({...row, paths: Object.freeze([...(row.paths || [])]), patterns: Object.freeze([...(row.patterns || [])]), subtrees: Object.freeze([...(row.subtrees || [])])})));
const MIN_LOCK_AGE_MS = 30_000;
const LEGACY_LOCK_AGE_MS = 120_000;
const TEMP_AGE_MS = 10 * 60_000;
const REPAIR_ARCHIVE_AGE_MS = 30 * 24 * 60 * 60_000;
const LEASE_ARCHIVE_AGE_MS = 24 * 60 * 60_000;
const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const rel = value => value.split(path.sep).join("/");
const absolute = (root, relative) => path.resolve(root, ...relative.split("/"));
const nowMs = value => value instanceof Date ? value.getTime() : Number(value);

function safeInside(root, relative, {allowMissing = false} = {}) {
  const base = path.resolve(root), target = absolute(base, relative);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) return {ok: false, reason: "path escapes the repository"};
  let cursor = base;
  const parts = path.relative(base, target).split(path.sep);
  for (let index = 0; index < parts.length; index++) {
    cursor = path.join(cursor, parts[index]);
    let stat;
    try { stat = fs.lstatSync(cursor); }
    catch (error) {
      if (allowMissing && error.code === "ENOENT") continue;
      return error.code === "ENOENT" ? {ok: true, missing: true, target} : {ok: false, reason: `cannot inspect path (${error.code || "error"})`};
    }
    if (stat.isSymbolicLink()) return {ok: false, reason: "reparse point/symlink in path"};
    if (index < parts.length - 1 && !stat.isDirectory()) return {ok: false, reason: "non-directory path component"};
  }
  return {ok: true, target};
}

function policySafeRuntime(root, relative) {
  const normalized = rel(relative);
  if (normalized === ".env" || normalized.split("/").includes(".env")) return false;
  const ruleId = registryFor(normalized)?.id;
  if (ruleId === "orphan-json-temp") {
    try {
      const policy = loadEngineTreePolicy(root);
      return !(policy.channelOwnedPaths || []).some(pattern => globPathMatches(pattern, normalized));
    } catch { return false; }
  }
  if (["python-bytecode-cache", "junk-root-file", "codex-unreferenced-evidence"].includes(ruleId)) return true;
  if (normalized === ".tmp/codex_quota_exhausted_until" || normalized.startsWith(".tmp/")) return true;
  let policy;
  try { policy = loadEngineTreePolicy(root); } catch { return false; }
  const channelOwned = (policy.channelOwnedPaths || []).some(pattern => globPathMatches(pattern, normalized));
  const rule = registryFor(normalized);
  if (["pending-transaction", "atomic-temp", "owned-runtime-lock"].includes(rule?.id)) return !channelOwned;
  const runtimeOwned = (policy.runtimeStatePaths || []).some(pattern => globPathMatches(pattern, normalized));
  return runtimeOwned && !channelOwned;
}

function subtreeOwner(relative) {
  return REGISTRY.find(row => row.subtrees?.some(pattern => globPathMatches(pattern, relative))) || null;
}

function recordOwnedSubtree(root, relative, ownedSubtrees) {
  if (!ownedSubtrees || ownedSubtrees.has(relative)) return Boolean(ownedSubtrees?.has(relative));
  const owner = subtreeOwner(relative);
  if (!owner) return false;
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) throw new Error(`owned subtree cannot be inspected safely: ${relative}`);
  const stat = fs.lstatSync(checked.target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`owned subtree is not a plain directory: ${relative}`);
  // One directory read records immediate entries. The owner, not this sweep, manages descendants.
  const entryCount = fs.readdirSync(checked.target).length;
  ownedSubtrees.set(relative, {ruleId: owner.id, owner: owner.owner, entryCount});
  return true;
}

function walk(root, relative, {maxDepth = 10, depth = 0, ownedSubtrees = null} = {}, out = []) {
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return out;
  let stat;
  try { stat = fs.lstatSync(checked.target); } catch { return out; }
  if (stat.isSymbolicLink()) return out;
  if (stat.isDirectory() && recordOwnedSubtree(root, relative, ownedSubtrees)) return out;
  if (stat.isFile()) { out.push(relative); return out; }
  if (!stat.isDirectory() || depth >= maxDepth) return out;
  let entries;
  try { entries = fs.readdirSync(checked.target, {withFileTypes: true}); } catch { return out; }
  for (const entry of entries) {
    if ([".env", "node_modules", ".git", ".worktrees", "archive"].includes(entry.name) || entry.isSymbolicLink()) continue;
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      if (/\.lock$/i.test(entry.name) || /\.supervisor-lease\.released\./i.test(entry.name)) { out.push(child); continue; }
      walk(root, child, {maxDepth, depth: depth + 1, ownedSubtrees}, out);
    }
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

function walkCacheDirectories(root, relative, {maxDepth = 16, depth = 0} = {}, out = []) {
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return out;
  let entries;
  try { entries = fs.readdirSync(checked.target, {withFileTypes: true}); } catch { return out; }
  for (const entry of entries) {
    if ([".env", ".git", "node_modules", ".worktrees", "archive", "runtime", "jobs", "reservations", "completed", "releases", "task_cache"].includes(entry.name) || entry.isSymbolicLink()) continue;
    const child = `${relative}/${entry.name}`;
    if (!entry.isDirectory()) continue;
    if (entry.name === "__pycache__") { out.push(child); continue; }
    if (fs.existsSync(path.join(checked.target, entry.name, ".git"))) continue;
    if (depth < maxDepth) walkCacheDirectories(root, child, {maxDepth, depth: depth + 1}, out);
  }
  return out;
}

function walkFiles(root, relative, {maxDepth = 16, depth = 0} = {}, out = []) {
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return out;
  let entries;
  try { entries = fs.readdirSync(checked.target, {withFileTypes: true}); } catch { return out; }
  for (const entry of entries) {
    if ([".env", ".git", "node_modules", ".worktrees", "archive"].includes(entry.name) || entry.isSymbolicLink()) continue;
    const child = `${relative}/${entry.name}`;
    if (entry.isFile()) out.push(child);
    else if (entry.isDirectory() && depth < maxDepth && !fs.existsSync(path.join(checked.target, entry.name, ".git"))) walkFiles(root, child, {maxDepth, depth: depth + 1}, out);
  }
  return out;
}

function gitPaths(root, args) {
  try {
    return execFileSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]}).split("\0").filter(Boolean).map(rel);
  } catch { return null; }
}

function packetReferences(root) {
  try {
    const packet = readControlPacket(root), references = new Set([".codex/control-packet.runtime.json"]);
    const visit = value => {
      if (typeof value === "string") {
        const candidate = value.replaceAll("\\", "/").replace(/^\.\//, "");
        const marker = candidate.indexOf(".codex/");
        const relative = marker >= 0 && (marker === 0 || candidate[marker - 1] === "/") ? candidate.slice(marker) : "";
        if (relative && !relative.split("/").includes("..")) references.add(relative.replace(/\/$/, ""));
      } else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") Object.values(value).forEach(visit);
    };
    visit(packet);
    return {ok: true, references};
  } catch { return {ok: false, references: new Set([".codex/control-packet.runtime.json"])}; }
}

function quickCandidateName(relative) {
  const name = path.basename(relative);
  return /(?:\.lock$|\.tmp$|\.pending\.json$|lease|retry)/i.test(name)
    || name === "job.json"
    || (name === "owner.json" && /\.supervisor-lease(?:\.released\.[^/]+)?\//i.test(`${relative}/`));
}

function walkQuickCandidates(root, relative, {maxDepth = 8, depth = 0, ownedSubtrees = null} = {}, out = []) {
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return out;
  let stat;
  try { stat = fs.lstatSync(checked.target); } catch { return out; }
  if (stat.isSymbolicLink()) return out;
  if (stat.isDirectory() && recordOwnedSubtree(root, relative, ownedSubtrees)) return out;
  if (stat.isFile()) {
    if (quickCandidateName(relative)) out.push(relative);
    return out;
  }
  if (!stat.isDirectory() || depth >= maxDepth || /(?:^|\/)reasoning-runs(?:\/|$)/i.test(relative) || /(?:^|\/)provider_watch(?:\/|$)/i.test(relative)) return out;
  let entries;
  try { entries = fs.readdirSync(checked.target, {withFileTypes: true}); } catch { return out; }
  for (const entry of entries) {
    if (entry.name === ".env" || entry.name === "node_modules" || entry.name === ".git" || entry.isSymbolicLink()) continue;
    const child = `${relative}/${entry.name}`;
    if (entry.isDirectory()) {
      if (/\.lock$/i.test(entry.name) || /\.supervisor-lease\.released\./i.test(entry.name)) { out.push(child); continue; }
      if (relative === "build/runtime/maintenance" && !quickCandidateName(child)) continue;
      walkQuickCandidates(root, child, {maxDepth, depth: depth + 1, ownedSubtrees}, out);
    } else if (entry.isFile() && quickCandidateName(child)) out.push(child);
  }
  return out;
}

function candidateFiles(root, {deep = true, pruneOwnedStores = false} = {}) {
  const files = new Set(["build/stage_journal.json.lock", ".tmp/codex_quota_exhausted_until"]);
  const ownedSubtrees = pruneOwnedStores ? new Map() : null;
  const roots = deep
    ? ["build/runtime", "build/analytics", "production/jobs"]
    : ["build/runtime", "production/jobs", ".tmp"];
  for (const directory of roots) for (const file of deep ? walk(root, directory, {ownedSubtrees}) : walkQuickCandidates(root, directory, {ownedSubtrees})) files.add(rel(file));
  for (const relative of ["build", ".codex", "research", ...(deep ? [".tmp"] : [])]) {
    if (deep) {
      for (const file of walkQuickCandidates(root, relative, {maxDepth: 12, ownedSubtrees})) files.add(rel(file));
    }
    const checked = safeInside(root, relative);
    if (!checked.ok || checked.missing) continue;
    let entries = [];
    try { entries = fs.readdirSync(checked.target, {withFileTypes: true}); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (/\.(?:lock|tmp|pending\.json)$/i.test(entry.name)) files.add(`${relative}/${entry.name}`);
    }
  }
  if (deep) {
    for (const directory of ["build/tools", "engine", "engine-tests", "plan", "production", "scripts", ".codex", "metadata", "docs"]) {
      for (const cache of walkCacheDirectories(root, directory)) files.add(rel(cache));
    }
    for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
      if (entry.isDirectory() && entry.name === "__pycache__" && !entry.isSymbolicLink()) files.add(entry.name);
      else if (entry.isFile() && !entry.isSymbolicLink()) {
        const relative = entry.name;
        const full = path.join(root, relative);
        try { if (entry.name === "{}" || entry.name === "debug.log" || fs.lstatSync(full).size === 0) files.add(relative); } catch {}
      }
    }
    for (const relative of walkFiles(root, ".codex")) files.add(rel(relative));
  }
  const candidates = [...files].filter(file => {
    const safe = safeInside(root, file);
    return safe.ok && !safe.missing;
  }).sort();
  return {candidates, ownedSubtrees};
}

function registryFor(relative) {
  for (const entry of REGISTRY) if ((entry.paths || []).includes(relative) || (entry.patterns || []).some(pattern => globPathMatches(pattern, relative))) return entry;
  return null;
}

function isAlive(pid, probe) {
  if (!Number.isSafeInteger(Number(pid)) || Number(pid) < 1) return null;
  try { return Boolean(probe(Number(pid))); }
  catch (error) { if (error?.code === "ESRCH") return false; return null; }
}

function defaultPidProbe(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error?.code === "ESRCH") return false; return true; }
}

function matchRetryMarker(marker, markerKind, cause) {
  if (!cause || cause.causeKind !== markerKind || !Array.isArray(cause.successorOrderIds) || !cause.successorOrderIds.length) return false;
  const details = cause.causeDetails || {};
  if (markerKind === "creative-budget-restored") return details.stage === marker.stage && details.at === marker.at;
  return details.repairId === marker.repairId && details.previousEngineTreeHash === marker.previousEngineTreeHash && details.adoptedEngineTreeHash === marker.adoptedEngineTreeHash;
}

function spentMarker(job, store, markerField, kind) {
  const marker = job?.state?.[markerField];
  if (!marker || typeof marker !== "object" || Array.isArray(marker) || typeof marker.stage !== "string") return null;
  const causes = Object.values(store?.workflowRetryCauses || {}).filter(row => row.stage === marker.stage && matchRetryMarker(marker, kind, row));
  if (!causes.length) return {stale: false, reason: "no matching ledgered retry cause; retain marker"};
  const allTerminal = causes.every(row => row.successorOrderIds.every(id => ["failed", "blocked"].includes(store?.orders?.[id]?.status)));
  return allTerminal ? {stale: true, reason: "matching retry generation is all-terminal"} : {stale: false, reason: "matching retry generation still has a live or unknown successor"};
}

function readJobForRepairReferences(root) {
  const referenced = new Set(), jobsRoot = path.join(root, "production", "jobs");
  if (!fs.existsSync(jobsRoot)) return referenced;
  for (const relative of walk(root, "production/jobs", {maxDepth: 5})) {
    if (path.basename(relative) !== "job.json") continue;
    try {
      const job = json(absolute(root, relative));
      if (!["completed", "failed-nonretryable"].includes(job?.state?.status) && job?.state?.failure?.repairId) referenced.add(job.state.failure.repairId);
    } catch {}
  }
  return referenced;
}

function writeAtomic(root, relative, bytes) {
  const targetCheck = safeInside(root, relative, {allowMissing: true});
  if (!targetCheck.ok) throw new Error(targetCheck.reason);
  const target = targetCheck.target, directory = path.dirname(target);
  const parentRelative = rel(path.relative(path.resolve(root), directory));
  const parent = safeInside(root, parentRelative, {allowMissing: true});
  if (!parent.ok) throw new Error(parent.reason);
  fs.mkdirSync(directory, {recursive: true});
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  try { fs.renameSync(temp, target); } catch (error) { try { fs.rmSync(temp, {force: true}); } catch {} throw error; }
}

function archivePath(root, relative, ruleId, now) {
  const name = path.basename(relative), suffix = `${ruleId}-${new Date(now).toISOString().replaceAll(":", "-")}-${sha(relative).slice(0, 8)}`;
  const targetRelative = `build/runtime/stale_state/archive/${suffix}/${name}`;
  const targetCheck = safeInside(root, targetRelative, {allowMissing: true});
  if (!targetCheck.ok) throw new Error(targetCheck.reason);
  fs.mkdirSync(path.dirname(targetCheck.target), {recursive: true});
  fs.renameSync(absolute(root, relative), targetCheck.target);
  return targetRelative;
}

function lockOwner(root, relative) {
  const target = absolute(root, relative), stat = fs.lstatSync(target);
  if (stat.isFile()) {
    try { return {owner: JSON.parse(fs.readFileSync(target, "utf8")), stat, kind: "file"}; }
    catch { return {owner: null, stat, kind: "file"}; }
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) return {owner: null, stat, kind: "other"};
  let entries;
  try { entries = fs.readdirSync(target, {withFileTypes: true}); } catch { return {owner: null, stat, kind: "directory"}; }
  if (entries.length !== 1 || entries[0].name !== "owner.json" || !entries[0].isFile() || entries[0].isSymbolicLink()) return {owner: null, stat, kind: "directory"};
  try { return {owner: json(path.join(target, "owner.json")), stat, kind: "directory"}; }
  catch { return {owner: null, stat, kind: "directory"}; }
}

function atomicTempPid(relative) {
  const match = /\.(\d+)(?:\.[A-Za-z0-9_-]+)?\.tmp$/i.exec(relative);
  return match ? Number(match[1]) : null;
}

function classifyCandidate(root, relative, at, {isProcessAlive = defaultPidProbe, repairReferences = new Set(), trackedPaths = new Set(), codexRefs = {ok: false, references: new Set()}} = {}) {
  const rule = registryFor(relative);
  if (!rule) return {ruleId: "unknown-runtime-artifact", stale: false, reason: "unregistered suspicious path; fail closed", action: "report-only"};
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return {ruleId: rule.id, stale: false, reason: checked.reason || "path disappeared", action: "retain"};
  let stat;
  try { stat = fs.lstatSync(checked.target); } catch { return {ruleId: rule.id, stale: false, reason: "path disappeared", action: "retain"}; }
  if (stat.isSymbolicLink()) return {ruleId: rule.id, stale: false, reason: "reparse point/symlink; never follow", action: "report-only"};
  const ageMs = Math.max(0, at - stat.mtimeMs);
  if (rule.id === "orphan-json-temp") {
    const match = /\.json\.(\d+)\.tmp$/i.exec(relative), pid = match ? Number(match[1]) : null, alive = isAlive(pid, isProcessAlive);
    return alive === false
      ? {ruleId: rule.id, stale: true, reason: `JSON temporary belongs to definitively dead PID ${pid}`, action: "remove"}
      : {ruleId: rule.id, stale: false, reason: pid == null ? "JSON temporary name has no PID owner" : alive === true ? `owner PID ${pid} is live` : "owner PID is unknown; retain temporary", action: "retain"};
  }
  if (rule.id === "python-bytecode-cache") {
    if (!stat.isDirectory()) return {ruleId: rule.id, stale: false, reason: "cache candidate is not a directory", action: "retain"};
    return {ruleId: rule.id, stale: true, reason: "Python bytecode cache contains only disposable cache files", action: "remove"};
  }
  if (rule.id === "junk-root-file") {
    const name = path.basename(relative);
    const isRoot = !relative.includes("/");
    const junk = isRoot && stat.isFile() && (stat.size === 0 || name === "{}" || name === "debug.log");
    return junk && !trackedPaths.has(relative)
      ? {ruleId: rule.id, stale: true, reason: "untracked root scratch file", action: "archive"}
      : {ruleId: rule.id, stale: false, reason: "not a proven untracked root scratch file", action: "retain"};
  }
  if (rule.id === "codex-unreferenced-evidence") {
    if (trackedPaths.has(relative)) return {ruleId: rule.id, stale: false, reason: "tracked governance evidence", action: "retain"};
    if (!codexRefs.ok) return {ruleId: rule.id, stale: false, reason: "control packet or runtime sidecar is unreadable; retain evidence", action: "report-only"};
    const referenced = [...codexRefs.references].some(reference => relative === reference || relative.startsWith(`${reference}/`));
    return referenced
      ? {ruleId: rule.id, stale: false, reason: "referenced by control packet or runtime identity", action: "retain"}
      : {ruleId: rule.id, stale: true, reason: "untracked Codex evidence is not referenced by current packet state", action: "archive"};
  }
  if (rule.id === "stage-journal-lock" || rule.id === "owned-runtime-lock") {
    const {owner, kind} = lockOwner(root, relative), emptyLegacy = rule.id === "stage-journal-lock" && kind === "file" && stat.size === 0 && ageMs >= LEGACY_LOCK_AGE_MS;
    if (emptyLegacy) return {ruleId: rule.id, stale: true, reason: "legacy empty stage-journal lock exceeded its bounded transaction window", action: "remove"};
    const pid = Number(owner?.pid), alive = isAlive(pid, isProcessAlive);
    const ownerAt = Date.parse(owner?.acquiredAt || owner?.heartbeatAt || "");
    const effectiveAge = Number.isFinite(ownerAt) ? Math.max(ageMs, at - ownerAt) : ageMs;
    if (alive === false && effectiveAge >= MIN_LOCK_AGE_MS) return {ruleId: rule.id, stale: true, reason: `lock owner PID ${pid} is dead and lock exceeded the minimum age`, action: "remove"};
    return {ruleId: rule.id, stale: false, reason: alive === true ? `owner PID ${pid} is live` : alive === null ? "owner PID is missing or cannot be disproved alive" : "lock is too young or legacy owner metadata is incomplete", action: "retain"};
  }
  if (rule.id === "atomic-temp") {
    const pid = atomicTempPid(relative), alive = isAlive(pid, isProcessAlive);
    return alive === false && ageMs >= TEMP_AGE_MS
      ? {ruleId: rule.id, stale: true, reason: `atomic temporary belongs to dead PID ${pid} and exceeded the retention window`, action: "remove"}
      : {ruleId: rule.id, stale: false, reason: pid == null ? "temporary name has no registered owner PID" : alive === true ? `owner PID ${pid} is live` : "temporary owner is unknown or file is too young", action: "retain"};
  }
  if (rule.id === "codex-quota-marker") {
    let until = NaN;
    try { until = Date.parse(fs.readFileSync(checked.target, "utf8").trim()); } catch {}
    if (Number.isFinite(until) && until <= at) return {ruleId: rule.id, stale: true, reason: "quota eligibility timestamp has expired", action: "remove"};
    if (!Number.isFinite(until) && ageMs >= 24 * 60 * 60_000) return {ruleId: rule.id, stale: true, reason: "malformed legacy quota marker exceeded the retention window", action: "archive"};
    return {ruleId: rule.id, stale: false, reason: Number.isFinite(until) ? "quota marker is still current" : "quota marker is malformed but remains within the retention window", action: "retain"};
  }
  if (rule.id === "capability-cache") {
    try {
      const lease = json(checked.target);
      const valid = lease?.schemaVersion === 1 && typeof lease.kind === "string" && /^\d{4}-/.test(String(lease.expiresAt || "")) && Number.isFinite(Date.parse(lease.expiresAt));
      return valid && Date.parse(lease.expiresAt) <= at
        ? {ruleId: rule.id, stale: true, reason: "capability lease expired", action: "remove"}
        : {ruleId: rule.id, stale: false, reason: valid ? "capability lease is current" : "malformed cache is retained for its validator", action: "retain"};
    } catch { return {ruleId: rule.id, stale: false, reason: "unreadable capability lease is retained for its validator", action: "retain"}; }
  }
  if (rule.id === "spent-workflow-retry-marker") {
    try {
      const job = json(checked.target), state = job.state || {}, storePath = path.join(path.dirname(checked.target), "work_orders.json");
      if (!fs.existsSync(storePath)) return {ruleId: rule.id, stale: false, reason: "retry ledger is missing; retain marker", action: "retain"};
      const store = json(storePath), updates = [];
      for (const [field, kind] of [["creativeBudgetRetry", "creative-budget-restored"], ["adoptedRepairRetry", "adopted-engine-repair"]]) {
        const result = spentMarker(job, store, field, kind);
        if (result?.stale) updates.push(field);
      }
      return updates.length
        ? {ruleId: rule.id, stale: true, reason: "creative/adopted retry marker is superseded by an all-terminal generation", action: "clear-field", fields: updates}
        : {ruleId: rule.id, stale: false, reason: state.inputChangeRetryPending ? "input-change retry authority remains until its exact stage outcome is committed" : "no retry marker is proven spent", action: "retain"};
    } catch { return {ruleId: rule.id, stale: false, reason: "job or workflow ledger is unreadable; retain state", action: "retain"}; }
  }
  if (rule.id === "active-job-lease") {
    try {
      const owner = json(checked.target), pid = Number(owner?.pid), alive = isAlive(pid, isProcessAlive);
      const ownerAt = Date.parse(owner?.heartbeatAt || owner?.acquiredAt || "");
      const leaseDir = path.dirname(checked.target), entries = fs.readdirSync(leaseDir, {withFileTypes: true});
      const wellFormed = entries.length === 1 && entries[0].name === "owner.json" && entries[0].isFile() && !entries[0].isSymbolicLink() && typeof owner?.instanceId === "string" && owner.instanceId.length > 0 && Number.isFinite(ownerAt) && owner?.released !== true;
      return wellFormed && alive === false && at - ownerAt >= MIN_LOCK_AGE_MS
        ? {ruleId: rule.id, stale: true, reason: `unreleased lease owner PID ${pid} is dead and heartbeat is old`, action: "remove"}
        : {ruleId: rule.id, stale: false, reason: owner?.released === true ? "released handoff is reserved for the supervisor's canonical archive path" : "active lease is current, malformed, or its owner cannot be disproved alive", action: "retain"};
    } catch { return {ruleId: rule.id, stale: false, reason: "lease owner evidence is unreadable", action: "retain"}; }
  }
  if (rule.id === "released-lease-archive") {
    try {
      const owner = json(path.join(checked.target, "owner.json")), release = owner?.release, pid = Number(owner?.pid), alive = isAlive(pid, isProcessAlive);
      const releasedAt = Date.parse(release?.releasedAt || ""), wellFormed = owner?.released === true && release?.pid === owner.pid && release?.instanceId === owner.instanceId && Number.isFinite(releasedAt);
      return wellFormed && alive === false && at - releasedAt >= LEASE_ARCHIVE_AGE_MS
        ? {ruleId: rule.id, stale: true, reason: "released lease archive is superseded by age and its owner PID is dead", action: "archive"}
        : {ruleId: rule.id, stale: false, reason: "lease archive is current, malformed, or its owner cannot be disproved alive", action: "retain"};
    } catch { return {ruleId: rule.id, stale: false, reason: "lease archive owner evidence is unreadable", action: "retain"}; }
  }
  if (rule.id === "unreferenced-invalid-repair") {
    try {
      const queue = json(checked.target);
      const stale = queue?.status === "report-invalid" && !repairReferences.has(queue.repairId) && Number.isFinite(Date.parse(queue.createdAt || "")) && at - Date.parse(queue.createdAt) >= REPAIR_ARCHIVE_AGE_MS;
      return stale ? {ruleId: rule.id, stale: true, reason: "report-invalid repair is unreferenced by active jobs and older than retention", action: "archive"}
        : {ruleId: rule.id, stale: false, reason: queue?.status === "report-invalid" ? "invalid repair evidence is referenced or within retention" : "repair queue record is not a report-invalid terminal", action: "retain"};
    } catch { return {ruleId: rule.id, stale: false, reason: "repair queue record is unreadable; retain evidence", action: "retain"}; }
  }
  return {ruleId: rule.id, stale: false, reason: rule.proof, action: "retain"};
}

function applyCandidate(root, relative, result, at) {
  if (!result.stale) return result.action;
  const checked = safeInside(root, relative);
  if (!checked.ok || checked.missing) return "retain";
  if (result.action === "remove") {
    const removeTarget = result.ruleId === "active-job-lease" ? path.dirname(checked.target) : checked.target;
    const stat = fs.lstatSync(removeTarget);
    if (stat.isDirectory()) {
      if (result.ruleId === "python-bytecode-cache") removeCacheTree(removeTarget);
      else fs.rmSync(removeTarget, {recursive: true, force: false});
    }
    else fs.unlinkSync(checked.target);
    return "removed";
  }
  if (result.action === "archive") {
    if (["junk-root-file", "codex-unreferenced-evidence"].includes(result.ruleId)) return `archived:${archiveUntrackedLeftover(root, relative, at)}`;
    const target = archivePath(root, relative, result.ruleId, at);
    return `archived:${target}`;
  }
  if (result.action === "clear-field") {
    const job = json(checked.target), store = json(path.join(path.dirname(checked.target), "work_orders.json"));
    const cleared = [];
    for (const [field, kind] of [["creativeBudgetRetry", "creative-budget-restored"], ["adoptedRepairRetry", "adopted-engine-repair"]]) {
      if (result.fields.includes(field) && spentMarker(job, store, field, kind)?.stale) { delete job.state[field]; cleared.push(field); }
    }
    if (cleared.length) writeAtomic(root, relative, `${JSON.stringify(job, null, 2)}\n`);
    return cleared.length ? `cleared:${cleared.join(",")}` : "retained-raced-state";
  }
  return result.action;
}

function removeCacheTree(directory) {
  assertNoReparseTree(directory);
  removeCacheTreeVerified(directory);
}

function assertNoReparseTree(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) throw new Error("reparse point inside Python cache; refusing recursive removal");
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const child = path.join(directory, entry.name), childStat = fs.lstatSync(child);
    if (childStat.isSymbolicLink()) throw new Error("reparse point inside Python cache; refusing recursive removal");
    if (childStat.isDirectory()) assertNoReparseTree(child);
  }
}

function removeCacheTreeVerified(directory) {
  const stat = fs.lstatSync(directory);
  if (stat.isSymbolicLink()) throw new Error("reparse point appeared inside Python cache; refusing recursive removal");
  if (!stat.isDirectory()) { fs.unlinkSync(directory); return; }
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const child = path.join(directory, entry.name), childStat = fs.lstatSync(child);
    if (childStat.isSymbolicLink()) throw new Error("reparse point appeared inside Python cache; refusing recursive removal");
    if (childStat.isDirectory()) removeCacheTreeVerified(child);
    else fs.unlinkSync(child);
  }
  fs.rmdirSync(directory);
}

function archiveUntrackedLeftover(root, relative, at) {
  const day = new Date(at).toISOString().slice(0, 10).replaceAll("-", "");
  let targetRelative = `archive/untracked-leftovers-${day}/${relative}`;
  const initial = safeInside(root, targetRelative, {allowMissing: true});
  if (!initial.ok) throw new Error(initial.reason);
  if (fs.existsSync(initial.target)) targetRelative = `archive/untracked-leftovers-${day}/${relative}.${sha(relative).slice(0, 8)}`;
  const target = safeInside(root, targetRelative, {allowMissing: true});
  if (!target.ok) throw new Error(target.reason);
  fs.mkdirSync(path.dirname(target.target), {recursive: true});
  fs.renameSync(absolute(root, relative), target.target);
  return targetRelative;
}

function appendJournal(root, entry) {
  const relative = "build/runtime/stale_state/sweep.jsonl", checked = safeInside(root, relative, {allowMissing: true});
  if (!checked.ok) throw new Error(`stale-state journal path refused: ${checked.reason}`);
  fs.mkdirSync(path.dirname(checked.target), {recursive: true});
  fs.appendFileSync(checked.target, `${JSON.stringify(entry)}\n`, {encoding: "utf8", flag: "a"});
}

export function inspectStaleRuntimeState({root = process.cwd(), now = new Date(), deep = true, pruneOwnedStores = !deep, isProcessAlive = defaultPidProbe} = {}) {
  const base = path.resolve(root), at = nowMs(now), repairReferences = deep ? readJobForRepairReferences(base) : new Set(), rows = [];
  const tracked = deep ? gitPaths(base, ["ls-files", "--cached", "-z"]) : [];
  const trackedPaths = new Set(tracked || []);
  const codexRefs = deep ? packetReferences(base) : {ok: false, references: new Set()};
  const untrackedCodex = deep ? gitPaths(base, ["ls-files", "--others", "-z", "--", ".codex"]) : [];
  const untrackedCodexPaths = new Set(untrackedCodex || []);
  if (deep && tracked === null) rows.push({path: ".", ruleId: "workspace-inventory", stale: false, reason: "Git could not enumerate tracked paths; root scratch cleanup is unsafe", action: "retained-error"});
  if (deep && untrackedCodex === null) rows.push({path: ".codex", ruleId: "workspace-inventory", stale: false, reason: "Git could not enumerate untracked Codex evidence; evidence cleanup is unsafe", action: "retained-error"});
  if (deep && Array.isArray(untrackedCodex) && untrackedCodex.some(relative => registryFor(relative)?.id === "codex-unreferenced-evidence") && !codexRefs.ok) rows.push({path: ".codex", ruleId: "workspace-inventory", stale: false, reason: "control packet or runtime sidecar is unreadable; unreferenced evidence cannot be proved", action: "retained-error"});
  const {candidates, ownedSubtrees} = candidateFiles(base, {deep, pruneOwnedStores});
  for (const relative of candidates) {
    if (relative === "build/runtime/stale_state/sweep.jsonl" || relative.startsWith("build/runtime/stale_state/archive/")) continue;
    const rule = registryFor(relative);
    if (rule?.id === "junk-root-file" && tracked === null) continue;
    if (rule?.id === "codex-unreferenced-evidence" && (!untrackedCodex || !untrackedCodexPaths.has(relative))) continue;
    const suspicious = rule || /(?:\.lock$|\.tmp$|\.pending\.json$|lease|retry)/i.test(relative);
    if (!suspicious || !policySafeRuntime(base, relative)) continue;
    if (!deep && ["provider-watch-evidence", "maintenance-evidence", "reasoning-run-evidence", "pending-transaction"].includes(rule?.id)) continue;
    if (rule?.id === "spent-workflow-retry-marker") {
      try {
        const job = json(absolute(base, relative)), state = job?.state || {};
        if (!state.creativeBudgetRetry && !state.adoptedRepairRetry && !state.inputChangeRetryPending) continue;
      } catch { continue; }
    }
    if (!deep && rule?.id === "unreferenced-invalid-repair") continue;
    const result = classifyCandidate(base, relative, at, {isProcessAlive, repairReferences, trackedPaths, codexRefs});
    rows.push({path: rel(relative), ...result});
  }
  for (const [relative, owned] of ownedSubtrees || []) rows.push({path: relative, ...owned, stale: false, reason: "store owns subtree lifecycle", action: "retain-subtree"});
  return rows;
}

export function runStaleStateSweep({root = process.cwd(), now = new Date(), deep = true, pruneOwnedStores = !deep, timingPhase = null, isProcessAlive = defaultPidProbe, phase = "manual"} = {}) {
  const startedMs = Date.now();
  const base = path.resolve(root);
  const real = value => {
    const resolved = fs.realpathSync(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const hasReparseAncestor = value => {
    let cursor = path.resolve(value);
    for (;;) {
      try { if (fs.lstatSync(cursor).isSymbolicLink()) return true; } catch { return true; }
      const parent = path.dirname(cursor);
      if (parent === cursor) return false;
      cursor = parent;
    }
  };
  if (hasReparseAncestor(base)) {
    const at = nowMs(now), sweepId = crypto.randomUUID();
    const action = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: ".", ruleId: "workspace-inventory", stale: false, reason: "requested repository path contains a reparse point; mutation is unsafe", action: "retained-error"};
    return {ok: false, sweepId, inspected: 1, cleaned: 0, actions: [action]};
  }
  let repositoryTop;
  try {
    repositoryTop = execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], {encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]}).trim();
  } catch { repositoryTop = ""; }
  if (!repositoryTop) throw new Error("stale-state sweep requires the exact root of a Git repository/worktree");
  let sameRepositoryRoot = false;
  if (repositoryTop) {
    try {
      const requestedCanonical = (process.platform === "win32" ? path.win32 : path.posix).normalize(fs.realpathSync(root));
      const gitCanonical = (process.platform === "win32" ? path.win32 : path.posix).normalize(fs.realpathSync(repositoryTop));
      sameRepositoryRoot = process.platform === "win32"
        ? requestedCanonical.toLowerCase() === gitCanonical.toLowerCase()
        : requestedCanonical === gitCanonical;
    } catch { sameRepositoryRoot = false; }
  }
  if (!sameRepositoryRoot) {
    const at = nowMs(now), sweepId = crypto.randomUUID();
    const action = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: ".", ruleId: "workspace-inventory", stale: false, reason: "Git could not confirm the exact requested repository root; workspace inventory and cleanup are unsafe", action: "retained-error"};
    return {ok: false, sweepId, inspected: 1, cleaned: 0, actions: [action]};
  }
  if (!fs.existsSync(path.join(base, ".git"))) throw new Error("stale-state sweep requires the exact root of a Git repository/worktree");
  let declared = false;
  try {
    const commonRaw = execFileSync("git", ["-C", base, "rev-parse", "--path-format=absolute", "--git-common-dir"], {encoding:"utf8", windowsHide:true}).trim();
    const common = real(commonRaw), channelPointer = path.join(base, "build/channel_project.json");
    if (fs.existsSync(channelPointer)) {
      const pointer = json(channelPointer), engineRoot = path.resolve(base, pointer.engineRoot || "");
      const registry = readRegistry(engineRoot), channel = Object.values(registry.channels || {}).find(row => {
        try { return real(row.root || row.dir) === real(base); } catch { return false; }
      });
      // A registered channel may be its own repository or a git worktree of the engine repository (the real
      // layout); it is declared unless it resolves to the engine checkout itself.
      declared = Boolean(channel && real(base) !== real(engineRoot));
    } else {
      const engineRoot = path.dirname(common), registry = readRegistry(engineRoot);
      const declaredEnginePath = registry.engine?.root ? (path.isAbsolute(registry.engine.root) ? registry.engine.root : path.resolve(path.dirname(registry.file), registry.engine.root)) : null;
      const declaredEngineRoot = declaredEnginePath ? real(declaredEnginePath) : null;
      const baseReal = real(base), worktreeRoot = path.join(engineRoot, ".worktrees");
      let inEngineWorktrees = false;
      try { inEngineWorktrees = baseReal.startsWith(`${real(worktreeRoot)}${path.sep}`); } catch { /* no lane worktree root */ }
      declared = declaredEngineRoot === real(engineRoot) && (baseReal === real(engineRoot) || inEngineWorktrees) && common === real(path.join(engineRoot, ".git"));
    }
  } catch { declared = false; }
  if (!declared) {
    const at = nowMs(now), sweepId = crypto.randomUUID();
    const action = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: ".", ruleId: "workspace-inventory", stale: false, reason: "Git repository is not a registered engine or channel root; mutation is unsafe", action: "retained-error"};
    return {ok: false, sweepId, inspected: 1, cleaned: 0, actions: [action]};
  }
  const at = nowMs(now), candidates = inspectStaleRuntimeState({root: base, now: at, deep, pruneOwnedStores, isProcessAlive});
  const sweepId = crypto.randomUUID(), actions = [];
  for (const candidate of candidates) {
    let action = "report-only";
    let reason = candidate.reason;
    if (candidate.stale) {
      try { action = applyCandidate(base, candidate.path, candidate, at); }
      catch (error) {
        if (error?.code === "ENOENT") action = "already-reconciled";
        else { action = "retained-error"; reason = `${reason}; safe action failed: ${String(error?.message || error)}`; }
      }
    } else action = candidate.action;
    const event = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: candidate.path, ruleId: candidate.ruleId, stale: candidate.stale, reason, action, ...(candidate.action === "retain-subtree" ? {owner: candidate.owner, entryCount: candidate.entryCount} : {})};
    appendJournal(base, event);
    actions.push(event);
  }
  try {
    for (const purge of purgeTerminalEpisodeMedia({root: base})) {
      const event = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: `episode-media/${purge.episode}`, ruleId: "terminal-episode-media", stale: true, reason: purge.status === "NOT_AUTHORIZED" ? purge.reason : "job is terminal and clear is authorized", action: purge.status === "NOT_AUTHORIZED" ? "retained-not-authorized" : `purged-media:${purge.filesRemoved}`, bytesFreed: purge.bytesFreed, removedPathsSha256: purge.removedPathsSha256};
      appendJournal(base, event);
      actions.push(event);
    }
  } catch (error) {
    const event = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: "episode-media", ruleId: "terminal-episode-media", stale: true, reason: "episode media cleanup failed", action: "retained-error", error: String(error?.message || error)};
    appendJournal(base, event);
    actions.push(event);
  }
  // Storage HARD RULE: only the current pointer and complete record-reference scan determine whether a superseded run file is live;
  // P05 is not a prerequisite because P04-only runs can already supersede older run directories.
  try {
    for (const purge of purgeSupersededRunMedia({root: base, allowPreP05: true})) {
      if (!purge.supersededRuns.length) continue;
      const event = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: `episode-media/${purge.episode}/superseded-runs`, ruleId: "superseded-run-media", stale: true, reason: `runs superseded by ${purge.currentRunId}; ${purge.filesRemoved} files (${purge.bytesFreed} bytes) removed, ${purge.kept} retained for live episode records`, action: purge.status === "PURGED" ? "removed" : "retained-error"};
      appendJournal(base, event);
      actions.push(event);
    }
  } catch (error) {
    const event = {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, path: "episode-media", ruleId: "superseded-run-media", stale: true, reason: "superseded run media cleanup failed", action: "retained-error", error: String(error?.message || error)};
    appendJournal(base, event);
    actions.push(event);
  }
  if (!actions.length) appendJournal(base, {schemaVersion: 1, sweepId, at: new Date(at).toISOString(), phase, action: "no-leftovers"});
  const result = {ok: !actions.some(row => row.action === "retained-error"), sweepId, inspected: candidates.length, cleaned: actions.filter(row => ["removed"].includes(row.action) || String(row.action).startsWith("archived:") || String(row.action).startsWith("cleared:") || String(row.action).startsWith("purged-media:")).length, actions};
  if (timingPhase) {
    const endedMs = Date.now(), durationMs = endedMs - startedMs;
    appendReleaseTimingEvents(base, [{event: "startup-phase", eventId: `${sweepId}:startup-phase`, stage: "STARTUP", tool: "stale-state-sweep", step: timingPhase, startedAt: new Date(startedMs).toISOString(), endedAt: new Date(endedMs).toISOString(), recordedAt: new Date(endedMs).toISOString(), status: result.ok ? "completed" : "failed", actualMs: durationMs, durationMs}]);
  }
  return result;
}
