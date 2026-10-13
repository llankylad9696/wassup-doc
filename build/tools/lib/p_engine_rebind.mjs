import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {TRACE_ROOT_ENV, TRACE_DIR_ENV, TRACE_PATHS_ONLY_ENV, traceImportFlag} from "./test_input_trace.mjs";
import {isEngineOwnedPath, computeEngineTreeHash} from "./engine_tree.mjs";
import {assessP00Currency} from "./p00_context.mjs";
import {buildP00FreezeIdentity} from "./p_stage_runtime.mjs";
import {latestPEngineRebind, appendPEngineRebind, rebindLedgerFile} from "./p_engine_rebind_ledger.mjs";
import {canonicalizeForHash, sha256Hex} from "./stage_input_fingerprint.mjs";
import {renameWithRetry} from "./files.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";

const UNSAFE_TRACE_REASONS = new Set(["shell-spawn", "shell-exec", "worker-thread", "fs-glob", "module-hooks-unavailable", "nested-trace", "root-listing", "root-wide-read", "trace-unreadable", "trace-foreign", "node-child-without-trace", "trace-stage-runner-missing", "trace-stage-script-missing"]);
const STAGES = Array.from({length: 13}, (_, index) => `P${String(index + 1).padStart(2, "0")}`);
const CHECKPOINT_STAGES = ["P00", ...STAGES];
const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const normalizeRelative = value => String(value).replaceAll("\\", "/").replace(/^\.\//, "");
const shaBytes = bytes => `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
const stable = value => canonicalizeForHash(value);

function contained(root, relative) {
  const rel = normalizeRelative(relative), base = path.resolve(root);
  if (!rel || rel.includes("\0") || path.isAbsolute(rel) || path.win32.isAbsolute(rel) || /^[a-z]:/i.test(rel) || rel.split("/").some(part => !part || part === "." || part === "..")) throw new Error("unsafe project-relative path");
  const file = path.resolve(base, ...rel.split("/"));
  if (!file.startsWith(`${base}${path.sep}`)) throw new Error("path escapes project root");
  return file;
}
function relativeFrom(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file)).replaceAll("\\", "/");
  return rel && !rel.startsWith("../") && rel !== ".." && !path.isAbsolute(rel) ? rel : null;
}
function lstatContained(root, relative, {walkTree = false} = {}) {
  const target = contained(root, relative), base = path.resolve(root), parts = path.relative(base, target).split(path.sep);
  let current = base;
  try {
    const rootStat = fs.lstatSync(current);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("root path is not a real directory");
  } catch (error) { if (error.code === "ENOENT") return {exists: false, target}; throw error; }
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    let stat;
    try { stat = fs.lstatSync(current); } catch (error) { if (error.code === "ENOENT") return {exists: false, target}; throw error; }
    if (stat.isSymbolicLink()) throw new Error("refusing a symbolic link in an engine rebind path");
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error("engine rebind path parent is not a directory");
    if (index === parts.length - 1) {
      if (walkTree && stat.isDirectory()) assertNoLinksBelow(current);
      return {exists: true, target, stat};
    }
  }
  return {exists: false, target};
}
function assertNoLinksBelow(directory) {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const child = path.join(directory, entry.name), stat = fs.lstatSync(child);
    if (stat.isSymbolicLink()) throw new Error("refusing a symbolic link in an engine rebind tree");
    if (stat.isDirectory()) assertNoLinksBelow(child);
  }
}
function readBytes(root, relative) {
  const found = lstatContained(root, relative);
  if (!found.exists) { const error = new Error("file is missing"); error.code = "ENOENT"; throw error; }
  if (!found.stat.isFile()) throw new Error("expected a regular file");
  return fs.readFileSync(found.target);
}
function readJson(root, relative) { return JSON.parse(readBytes(root, relative).toString("utf8")); }
function atomicWrite(root, relative, bytes) {
  const file = contained(root, relative), parent = path.posix.dirname(normalizeRelative(relative));
  if (parent && parent !== ".") { const parentPath = contained(root, parent); lstatContained(root, parent); fs.mkdirSync(parentPath, {recursive: true}); lstatContained(root, parent); }
  const before = lstatContained(root, relative);
  if (before.exists && !before.stat.isFile()) throw new Error("refusing to replace a non-file rebind artifact");
  const tempRel = `${normalizeRelative(relative)}.${process.pid}.${crypto.randomUUID()}.tmp`, temp = contained(root, tempRel);
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  const fd = fs.openSync(temp, "r+");
  try { try { fs.fsyncSync(fd); } catch (error) { if (error.code !== "EPERM") throw error; } } finally { fs.closeSync(fd); }
  try { renameWithRetry(temp, file); }
  catch (error) { try { fs.unlinkSync(temp); } catch {} throw error; }
}
function atomicJson(root, relative, value) { atomicWrite(root, relative, `${JSON.stringify(value, null, 2)}\n`); }
function runGit(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error("git identity query failed");
  return String(result.stdout || "");
}
function currentAdoptedTree(root, treeHash) {
  const file = "build/runtime/engine_release_adoption.json";
  try {
    const adoption = readJson(root, file);
    return adoption.engineTreeHash;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return treeHash(root, "HEAD").hash;
  }
}
function codeIdentityFile(episode, stageId) { return `build/runtime/pipeline/${episode}/code_identity/${stageId}.json`; }
function receiptFile(episode, stageId) { return `build/runtime/pipeline/${episode}/receipts/${stageId}.json`; }
function runConfigFile(episode, runId) { return `build/runtime/pipeline/${episode}/runs/${runId}/run_config.json`; }
function currentPointerFile(episode) { return `build/runtime/pipeline/${episode}/current.json`; }
function identityUnsafeReasons(record) {
  if (!record || record.schemaVersion !== "PStageCodeIdentityV1" || !Array.isArray(record.unsafeReasons) ||
      !Array.isArray(record.reads) || !Array.isArray(record.lists) || !Array.isArray(record.trees) ||
      typeof record.runId !== "string" || typeof record.stageId !== "string" || typeof record.episodeId !== "string") return ["identity-missing-or-malformed"];
  const reasons = new Set(record.unsafeReasons.filter(reason => typeof reason === "string"));
  for (const reason of reasons) if (UNSAFE_TRACE_REASONS.has(reason)) return [...reasons].sort(lexical);
  if (record.commitSensitive || reasons.has("git-metadata-read") || [...reasons].some(reason => reason === "tool-cwd-in-root:git" || reason === "tool-root-arg:git")) return [...new Set([...reasons, "commit-sensitive"])].sort(lexical);
  if (record.complete !== true) reasons.add("trace-incomplete");
  return [...reasons].sort(lexical);
}
function recordAffected(record, changedPaths) {
  if (identityUnsafeReasons(record).length) return true;
  const reads = Array.isArray(record.reads) ? record.reads.map(normalizeRelative) : [];
  const lists = Array.isArray(record.lists) ? record.lists.map(normalizeRelative) : [];
  const trees = Array.isArray(record.trees) ? record.trees.map(normalizeRelative) : [];
  for (const changed of changedPaths) {
    if (reads.includes(changed)) return true;
    if (lists.includes(path.posix.dirname(changed))) return true;
    if (trees.some(prefix => changed === prefix || changed.startsWith(`${prefix}/`))) return true;
  }
  return false;
}
function refreeze(reason, base = null, head = null, changedPaths = []) {
  return {required: true, action: "refreeze", reason, base, head, changedPaths, firstReopened: null, reopenedStages: [], archiveCheckpoints: false};
}
function receiptIsCurrent(root, episode, stageId, runId) {
  try {
    const bytes = readBytes(root, receiptFile(episode, stageId)), receipt = JSON.parse(bytes.toString("utf8"));
    return receipt.runId === runId ? {bytes, receipt, hash: shaBytes(bytes)} : null;
  } catch { return null; }
}
function workUnitsForStages(root, runId, stages) {
  let store;
  try { store = readJson(root, "build/runtime/pipeline/stage_retries.json"); }
  catch (error) { if (error.code === "ENOENT") return {store: {schemaVersion: "StageRetryStoreV1", stages: {}, workUnits: {}}, rows: {}}; throw error; }
  if (store?.schemaVersion !== "StageRetryStoreV1" || !store.workUnits || typeof store.workUnits !== "object" || !store.stages || typeof store.stages !== "object") throw new Error("stage retry store is malformed");
  const rows = {};
  for (const stageId of stages) {
    const prefix = `${runId}:${stageId}:`;
    for (const [key, value] of Object.entries(store.workUnits)) if (key.startsWith(prefix)) rows[key] = value;
  }
  return {store, rows};
}
function safeIdentityRecord(root, episode, stageId) {
  try { return readJson(root, codeIdentityFile(episode, stageId)); } catch { return null; }
}
function validIdentityForReceipt(record, runId, receiptHash) {
  return Boolean(record && record.runId === runId && record.receiptSha256 === receiptHash && !recordAffected(record, []));
}
function pScriptForStage(root, stageId) {
  const pkg = readJson(root, "package.json");
  const script = pkg?.scripts?.[stageId.toLowerCase()];
  const tokens = String(script || "").match(/build\/tools\/[^\s]+\.mjs/gi) || [];
  if (!tokens.length) throw new Error("P stage package script is unavailable");
  return normalizeRelative(tokens[tokens.length - 1]);
}
function pathIsEntry(entry, suffix) {
  return typeof entry === "string" && normalizeRelative(entry).toLowerCase().endsWith(normalizeRelative(suffix).toLowerCase());
}
function readTraceBodies(root, traceDir) {
  const bodies = [], reasons = new Set();
  let entries;
  try { entries = fs.readdirSync(traceDir, {withFileTypes: true}); }
  catch { return {bodies, reasons: new Set(["trace-unreadable"])}; }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) continue;
    try {
      const body = JSON.parse(fs.readFileSync(path.join(traceDir, entry.name), "utf8"));
      bodies.push(body);
    } catch { reasons.add("trace-unreadable"); }
  }
  return {bodies, reasons};
}
function sortedEnginePaths(root, values) {
  const paths = new Set();
  for (const raw of values) {
    if (typeof raw !== "string" || !raw) continue;
    const relative = normalizeRelative(raw);
    if (relative.split("/").some(part => !part || part === "." || part === "..") || path.isAbsolute(relative) || path.win32.isAbsolute(relative)) continue;
    try { if (isEngineOwnedPath(relative, root)) paths.add(relative); } catch { throw new Error("engine ownership policy is unavailable"); }
  }
  return [...paths].sort(lexical);
}

export function pStageTraceLaunch({root} = {}) {
  const traceDir = fs.mkdtempSync(path.join(os.tmpdir(), "tqp-p-stage-trace-"));
  const env = {
    [TRACE_ROOT_ENV]: path.resolve(root),
    [TRACE_DIR_ENV]: traceDir,
    [TRACE_PATHS_ONLY_ENV]: "1",
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} ${traceImportFlag()}`.trim(),
  };
  return {traceDir, env};
}

export function recordPStageCodeIdentity({root, episode, stageId, traceDir, launcherPid, git = runGit} = {}) {
  let result = {recorded: false, error: "stage code identity could not be recorded"};
  try {
    void launcherPid;
    const rootPath = path.resolve(root), pointer = readJson(rootPath, currentPointerFile(episode)), runId = pointer?.runId;
    if (typeof runId !== "string" || !runId) throw new Error("current run identity is unavailable");
    const script = pScriptForStage(rootPath, stageId), traces = readTraceBodies(rootPath, traceDir);
    const kept = traces.bodies.filter(body => !pathIsEntry(body.entry, "npm-cli.js"));
    const reasons = new Set(traces.reasons);
    for (const body of kept) {
      const bodyRoot = typeof body.root === "string" ? path.resolve(body.root) : "";
      const sameRoot = process.platform === "win32" ? bodyRoot.toLowerCase() === rootPath.toLowerCase() : bodyRoot === rootPath;
      if (!sameRoot) reasons.add("trace-foreign");
      if (body.schemaVersion !== 1 || !Number.isInteger(body.pid) || typeof body.entry !== "string" ||
          !["reads", "probes", "lists", "trees", "reasons", "nodeChildren"].every(key => Array.isArray(body[key]))) reasons.add("trace-unreadable");
    }
    for (const body of kept) for (const reason of Array.isArray(body.reasons) ? body.reasons : []) if (typeof reason === "string") reasons.add(reason);
    const hasRunner = kept.some(body => pathIsEntry(body.entry, "build/tools/stage_runner.mjs"));
    const hasScript = kept.some(body => pathIsEntry(body.entry, path.posix.basename(script)));
    if (!hasRunner) reasons.add("trace-stage-runner-missing");
    if (!hasScript) reasons.add("trace-stage-script-missing");
    const byPid = new Map(kept.filter(body => Number.isInteger(body.pid)).map(body => [body.pid, body]));
    for (const body of kept) for (const child of Array.isArray(body.nodeChildren) ? body.nodeChildren : []) if (!byPid.has(Number(child))) reasons.add("node-child-without-trace");
    const combined = field => kept.flatMap(body => Array.isArray(body[field]) ? body[field] : []);
    const unsafeReasons = new Set([...reasons].filter(reason => UNSAFE_TRACE_REASONS.has(reason)));
    const commitSensitive = [...reasons].some(reason => reason === "git-metadata-read" || reason === "tool-cwd-in-root:git" || reason === "tool-root-arg:git");
    if (commitSensitive) unsafeReasons.add("git-metadata-read");
    const engineCommit = git(rootPath, ["rev-parse", "HEAD"]).trim();
    if (!/^[0-9a-f]{40}$/i.test(engineCommit)) throw new Error("current engine commit is unavailable");
    let receiptSha256 = null;
    const currentReceipt = receiptIsCurrent(rootPath, episode, stageId, runId);
    if (currentReceipt) receiptSha256 = currentReceipt.hash;
    const record = {
      schemaVersion: "PStageCodeIdentityV1", episodeId: episode, stageId, runId, receiptSha256, engineCommit,
      complete: hasRunner && hasScript && ![...reasons].some(reason => UNSAFE_TRACE_REASONS.has(reason)),
      unsafeReasons: [...unsafeReasons].sort(lexical), commitSensitive,
      reads: sortedEnginePaths(rootPath, [...combined("reads"), ...combined("probes")]),
      lists: sortedEnginePaths(rootPath, combined("lists")), trees: sortedEnginePaths(rootPath, combined("trees")),
      recordedAt: new Date().toISOString(),
    };
    atomicJson(rootPath, codeIdentityFile(episode, stageId), record);
    result = {recorded: true, record};
  } catch (error) {
    result = {recorded: false, error: String(error?.message || "stage code identity could not be recorded")};
  } finally {
    try { fs.rmSync(traceDir, {recursive: true, force: true}); } catch {}
  }
  return result;
}

export function planPEngineRebind({root, episode, job, assessCurrency = assessP00Currency, freezeNow = buildP00FreezeIdentity, git = runGit, treeHash = computeEngineTreeHash} = {}) {
  let assessment;
  try { assessment = assessCurrency({root, episode, runId: readJson(root, currentPointerFile(episode)).runId}); }
  catch { return {required: false}; }
  if (assessment?.code !== "ENGINE_REBIND_REQUIRED") return {required: false};
  let base = null, head = null, changedPaths = [];
  try {
    const pointer = readJson(root, currentPointerFile(episode)), runId = pointer?.runId;
    if (typeof runId !== "string" || !runId) return refreeze("current P run identity is unavailable");
    const runConfig = readJson(root, runConfigFile(episode, runId));
    lstatContained(root, `build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`);
    const latest = latestPEngineRebind({root, episode, runId});
    base = latest || {engineCommit: runConfig.engineCommit, adoptedEngineTreeHash: runConfig.adoptedEngineTreeHash};
    head = String(git(root, ["rev-parse", "HEAD"])).trim();
    if (!/^[0-9a-f]{40}$/i.test(head) || !/^[0-9a-f]{40}$/i.test(String(base.engineCommit || "")) || !/^[0-9a-f]{64}$/i.test(String(base.adoptedEngineTreeHash || ""))) return refreeze("frozen engine base is unverifiable", base, head);
    const adopted = currentAdoptedTree(root, treeHash);
    if (!/^[0-9a-f]{64}$/i.test(String(adopted || "")) || treeHash(root, "HEAD").hash !== adopted || treeHash(root, base.engineCommit).hash !== base.adoptedEngineTreeHash) return refreeze("adopted engine tree or frozen base cannot be verified", base, head);
    const rawDiff = String(git(root, ["diff", "--name-only", "-z", `${base.engineCommit}..${head}`]));
    changedPaths = [...new Set(rawDiff.split("\0").filter(Boolean).map(normalizeRelative).filter(relative => isEngineOwnedPath(relative, root)))].sort(lexical);
    let now;
    try { now = freezeNow({root, episode, job}); }
    catch { return refreeze("current P00 freeze cannot be verified", base, head, changedPaths); }
    const frozenCapabilityRow = readJson(root, receiptFile(episode, "P00")).outputs?.find(row => row.role === "capability-snapshot");
    if (!frozenCapabilityRow?.path) return refreeze("frozen P00 capability snapshot is unavailable", base, head, changedPaths);
    const frozenCapability = readJson(root, frozenCapabilityRow.path);
    const nowIdentity = {...now.identity};
    delete nowIdentity.engineCommit; delete nowIdentity.adoptedEngineTreeHash;
    const frozenIdentity = {...runConfig};
    for (const key of ["schemaVersion", "runId", "engineCommit", "adoptedEngineTreeHash"]) delete frozenIdentity[key];
    if (stable(nowIdentity) !== stable(frozenIdentity)) return refreeze("current P00 freeze identity differs from the frozen run", base, head, changedPaths);
    const comparableCapability = {...now.capabilitySnapshot, engineCommit: frozenCapability.engineCommit};
    if (stable(comparableCapability) !== stable(frozenCapability)) return refreeze("current capability snapshot differs from the frozen run", base, head, changedPaths);
    const completed = new Map();
    for (const stageId of STAGES) {
      const current = receiptIsCurrent(root, episode, stageId, runId);
      if (current) completed.set(stageId, current);
    }
    let firstCompletedAffected = null;
    for (const stageId of STAGES) {
      const current = completed.get(stageId);
      if (!current) continue;
      const record = safeIdentityRecord(root, episode, stageId);
      if (!validIdentityForReceipt(record, runId, current.hash) || recordAffected(record, changedPaths)) { firstCompletedAffected = stageId; break; }
    }
    const firstNotCompleted = STAGES.find(stageId => !completed.has(stageId)) || null;
    let inProgressAffected = false;
    if (firstNotCompleted) {
      const record = safeIdentityRecord(root, episode, firstNotCompleted);
      inProgressAffected = !record || record.runId !== runId || identityUnsafeReasons(record).length > 0 || recordAffected(record, changedPaths);
    }
    const firstReopened = firstCompletedAffected || (inProgressAffected ? firstNotCompleted : null);
    const eligibleStages = firstReopened ? STAGES.slice(STAGES.indexOf(firstReopened)) : [];
    const {rows} = workUnitsForStages(root, runId, eligibleStages);
    const reopenedStages = eligibleStages.filter(stageId => lstatContained(root, receiptFile(episode, stageId)).exists || Object.keys(rows).some(key => key.startsWith(`${runId}:${stageId}:`)));
    return {
      required: true, action: "rebind",
      reason: `rebind eligible: ${changedPaths.length} engine paths changed; ${firstReopened ? `reopen from ${firstReopened}` : "no P stage needs reopening"}`,
      base, head, changedPaths, firstReopened, reopenedStages, archiveCheckpoints: firstReopened !== null,
    };
  } catch {
    return refreeze("engine rebind evidence is incomplete", base, head, changedPaths);
  }
}

function stageRetriesFile() { return "build/runtime/pipeline/stage_retries.json"; }
function moveRelative(root, sourceRelative, archiveRelative) {
  const source = lstatContained(root, sourceRelative), destination = lstatContained(root, archiveRelative);
  if (!source.exists) return false;
  if (destination.exists) throw new Error("engine rebind archive destination already contains a different source");
  if (!source.stat.isFile()) throw new Error("engine rebind file move requires a regular file");
  const dest = contained(root, archiveRelative), parentRel = path.posix.dirname(normalizeRelative(archiveRelative));
  if (parentRel && parentRel !== ".") { lstatContained(root, parentRel); fs.mkdirSync(contained(root, parentRel), {recursive: true}); lstatContained(root, parentRel); }
  renameWithRetry(source.target, dest);
  return true;
}
function checkpointArchivePaths(root, episode, runId, reopenedStages) {
  const directory = `build/runtime/checkpoints/${runId}`;
  const found = lstatContained(root, directory);
  if (!found.exists) return [];
  if (!found.stat.isDirectory()) throw new Error("engine rebind checkpoint path is not a directory");
  const receiptOwners = new Map();
  for (const stageId of CHECKPOINT_STAGES) {
    const current = receiptIsCurrent(root, episode, stageId, runId);
    for (const key of current?.receipt.workUnits || []) {
      if (receiptOwners.has(key) && receiptOwners.get(key) !== stageId) throw new Error("checkpoint work unit belongs to multiple stages");
      receiptOwners.set(key, stageId);
    }
  }
  const reopened = new Set(reopenedStages);
  const paths = [];
  for (const entry of fs.readdirSync(found.target, {withFileTypes: true})) {
    if (!entry.isFile() || !/^work-v1-[0-9a-f]{64}\.json$/.test(entry.name)) throw new Error("engine rebind checkpoint directory contains an unclassified entry");
    const relative = `${directory}/${entry.name}`, checkpoint = readJson(root, relative);
    if (checkpoint.runId !== runId || checkpoint.workUnitId !== entry.name.slice(0, -5)) throw new Error("engine rebind checkpoint identity is invalid");
    const owner = checkpoint.stageId || receiptOwners.get(checkpoint.workUnitId);
    if (!CHECKPOINT_STAGES.includes(owner) || (checkpoint.stageId && receiptOwners.has(checkpoint.workUnitId) && receiptOwners.get(checkpoint.workUnitId) !== owner)) throw new Error("engine rebind checkpoint stage cannot be verified");
    if (reopened.has(owner)) paths.push(relative);
  }
  return paths.sort(lexical);
}
function archivedStagePaths(root, episode, runId, stageId, workUnits) {
  const paths = new Set([receiptFile(episode, stageId), `build/runtime/pipeline/${episode}/runs/${runId}/stages/${stageId}/receipt.json`, codeIdentityFile(episode, stageId)]);
  const current = receiptIsCurrent(root, episode, stageId, runId);
  if (current) for (const row of current.receipt.outputs || []) for (const rel of [row.path, row.manifestPath]) if (typeof rel === "string") paths.add(normalizeRelative(rel));
  else {
    try {
      const raw = readJson(root, receiptFile(episode, stageId));
      if (raw.runId === runId) for (const row of raw.outputs || []) for (const rel of [row.path, row.manifestPath]) if (typeof rel === "string") paths.add(normalizeRelative(rel));
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  for (const [key, record] of Object.entries(workUnits)) {
    if (!key.startsWith(`${runId}:${stageId}:`)) continue;
    const relative = record?.artifact?.relativePath;
    if (typeof relative === "string") { paths.add(normalizeRelative(relative)); paths.add(`${normalizeRelative(relative)}.manifest.json`); }
  }
  return [...paths].sort(lexical);
}
function validateCurrentJob(root, episode, job) {
  if (!job?.jobId) return;
  const directory = jobDirectoryForEpisode(root, episode, job.jobId, {requireMatch: true});
  const rel = relativeFrom(root, directory);
  if (!rel) throw new Error("active P job directory is outside the project root");
  const manifest = readJson(root, `${rel}/job.json`);
  if (manifest.jobId !== job.jobId || String(manifest.episode || "").toUpperCase() !== String(episode).toUpperCase()) throw new Error("active P job identity changed during rebind");
}

// Moves the receipts, outputs, run work units and (optionally) checkpoints of the reopened stages into the archive, never deleting anything. Shared by the
// engine rebind and by the automatic stage reopen (reopenPStages).
function archiveStageState({rootPath, episode, runId, archive, reopenedStages, firstReopened, archiveCheckpoints}) {
  const plan = {reopenedStages, firstReopened, archiveCheckpoints};
  const workUnitState = workUnitsForStages(rootPath, runId, plan.reopenedStages || []), archivedUnits = workUnitState.rows;
  const affectedCheckpointStages = plan.firstReopened ? STAGES.slice(STAGES.indexOf(plan.firstReopened)) : [];
  const checkpointPaths = plan.archiveCheckpoints ? checkpointArchivePaths(rootPath, episode, runId, affectedCheckpointStages) : [];
  const archiveWorkUnits = `${archive}/work_units.json`;
  const hasArchiveState = Boolean(plan.firstReopened || (plan.reopenedStages || []).length || plan.archiveCheckpoints);
  const existingWorkUnits = hasArchiveState ? lstatContained(rootPath, archiveWorkUnits) : {exists: false};
  if (existingWorkUnits.exists) {
    const existing = readJson(rootPath, archiveWorkUnits);
    for (const [key, value] of Object.entries(archivedUnits)) if (stable(existing.workUnits?.[key]) !== stable(value)) throw new Error("engine rebind archive work units conflict");
  }
  for (const stageId of plan.reopenedStages || []) {
    for (const relative of archivedStagePaths(rootPath, episode, runId, stageId, archivedUnits)) {
      if (!relative || relative.includes("/rebind_archive/") || relative.includes("/reopen_archive/")) continue;
      moveRelative(rootPath, relative, `${archive}/files/${relative}`);
    }
  }
  if (hasArchiveState && !existingWorkUnits.exists) atomicJson(rootPath, archiveWorkUnits, {schemaVersion: "PStageRebindWorkUnitsV1", runId, workUnits: archivedUnits});
  const removeKeys = new Set(Object.keys(archivedUnits));
  if (removeKeys.size) {
    for (const key of removeKeys) delete workUnitState.store.workUnits[key];
    atomicJson(rootPath, stageRetriesFile(), workUnitState.store);
  }
  let archivedCheckpoints = false;
  for (const relative of checkpointPaths) archivedCheckpoints = moveRelative(rootPath, relative, `${archive}/checkpoints/${path.posix.basename(relative)}`) || archivedCheckpoints;
  return archivedCheckpoints;
}

export function applyPEngineRebind({root, episode, job, plan = planPEngineRebind({root, episode, job})} = {}) {
  if (!plan?.required || plan.action !== "rebind") return plan;
  const rootPath = path.resolve(root), pointer = readJson(rootPath, currentPointerFile(episode)), runId = pointer?.runId;
  if (typeof runId !== "string" || !runId) throw new Error("current P run identity is unavailable");
  validateCurrentJob(rootPath, episode, job);
  const ledgerRelative = `build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`;
  lstatContained(rootPath, ledgerRelative);
  const latest = latestPEngineRebind({root: rootPath, episode, runId}), ledger = rebindLedgerFile(rootPath, episode, runId);
  if (fs.existsSync(ledger) && !latest && fs.readFileSync(ledger, "utf8").trim()) throw new Error("engine rebind ledger is malformed");
  const seq = (latest?.seq || 0) + 1, archive = `build/runtime/pipeline/${episode}/runs/${runId}/rebind_archive/${seq}`;
  const archivedCheckpoints = archiveStageState({rootPath, episode, runId, archive, reopenedStages: plan.reopenedStages || [], firstReopened: plan.firstReopened, archiveCheckpoints: plan.archiveCheckpoints});
  const row = appendPEngineRebind({root: rootPath, episode, runId, row: {
    fromEngineCommit: plan.base.engineCommit, fromAdoptedEngineTreeHash: plan.base.adoptedEngineTreeHash,
    engineCommit: plan.head, adoptedEngineTreeHash: currentAdoptedTree(rootPath, computeEngineTreeHash),
    changedPathCount: plan.changedPaths.length, changedPathsSha256: sha256Hex(canonicalizeForHash(plan.changedPaths)),
    firstReopened: plan.firstReopened, reopenedStages: plan.reopenedStages, archivedCheckpoints, archive, at: new Date().toISOString(),
  }});
  return {...plan, applied: true, row};
}

/**
 * Reopen the run from `firstStage` onward through the same archive the engine rebind uses (receipts, outputs and run work units of that stage and every
 * later one are moved into runs/<run>/reopen_archive/<seq>/, never deleted; input-keyed checkpoints stay for reuse), so the supervisor's own recovery resolver sees the first
 * archived stage as NOT_STARTED and re-runs it with the stage's normal code. Used for the automatic replan/replacement reopens (W515); the cause and the
 * flagged media are recorded in runs/<run>/stage_reopens.jsonl, which the re-run reads. No stage is skipped and no gate is bypassed.
 */
export function reopenPStages({root, episode, job = null, firstStage, cause, details = {}} = {}) {
  if (!STAGES.includes(firstStage)) throw new Error("reopen needs a P01-P13 first stage");
  const rootPath = path.resolve(root), pointer = readJson(rootPath, currentPointerFile(episode)), runId = pointer?.runId;
  if (typeof runId !== "string" || !runId) throw new Error("current P run identity is unavailable");
  validateCurrentJob(rootPath, episode, job);
  const ledgerRelative = `build/runtime/pipeline/${episode}/runs/${runId}/stage_reopens.jsonl`, found = lstatContained(rootPath, ledgerRelative);
  const prior = found.exists ? fs.readFileSync(found.target, "utf8") : "", rows = prior.split(/\r?\n/).filter(Boolean);
  const seq = rows.length + 1, archive = `build/runtime/pipeline/${episode}/runs/${runId}/reopen_archive/${seq}`;
  const eligible = STAGES.slice(STAGES.indexOf(firstStage)), {rows: unitRows} = workUnitsForStages(rootPath, runId, eligible);
  const reopenedStages = eligible.filter(stageId => lstatContained(rootPath, receiptFile(episode, stageId)).exists || Object.keys(unitRows).some(key => key.startsWith(`${runId}:${stageId}:`)));
  // The engine code is unchanged, and checkpoints are keyed by their exact input hashes + producer version, so they stay in place: every unchanged unit
  // (P04 queries, P05 pair checks, P06 materializations of unaffected shots) is reused and only units whose inputs the replan/replacement changed run again.
  const archivedCheckpoints = archiveStageState({rootPath, episode, runId, archive, reopenedStages, firstReopened: firstStage, archiveCheckpoints: false});
  const row = {schemaVersion: "PStageReopenV1", seq, cause, firstStage, reopenedStages, archive, archivedCheckpoints, ...details, at: new Date().toISOString()};
  atomicWrite(rootPath, ledgerRelative, `${prior}${prior && !prior.endsWith("\n") ? "\n" : ""}${JSON.stringify(row)}\n`);
  return row;
}
