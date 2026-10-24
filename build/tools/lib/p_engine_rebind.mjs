import crypto from "node:crypto";
import fs from "node:fs";
import {openStageRetryStore} from "./stage_retry_store.mjs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {TRACE_ROOT_ENV, TRACE_DIR_ENV, TRACE_PATHS_ONLY_ENV, traceImportFlag} from "./test_input_trace.mjs";
import {isEngineOwnedPath, computeEngineTreeHash} from "./engine_tree.mjs";
import {assessP00Currency} from "./p00_context.mjs";
import {buildP00FreezeIdentity} from "./p_stage_runtime.mjs";
import {latestPEngineRebind, appendPEngineRebind, rebindLedgerFile} from "./p_engine_rebind_ledger.mjs";
import {canonicalizeForHash, sha256Hex} from "./stage_input_fingerprint.mjs";
import {pRouteInputHashes,pPolicyIdentityHash,pRouteTaskStage,ROUTE_PREFIX} from "./p_route_identity.mjs";
import {renameWithRetry} from "./files.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {REOPEN_CAUSES} from "./p_replacement_flags.mjs";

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
function hardFailureFile(episode, runId) { return `build/runtime/pipeline/${episode}/runs/${runId}/rebind_hard_failure.json`; }
function directorWorkItemFile(episode, runId) { return `build/runtime/pipeline/${episode}/runs/${runId}/rebind_director_work_item.json`; }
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
const componentRow = (consumingStage, action = "rebind") => Object.freeze({consumingStage, action});
// Every frozen component has one declared consumer. Unknown components fail closed.
export const FROZEN_COMPONENT_DECISIONS = Object.freeze({
  episodeId: componentRow("P00", "refreeze"), channelId: componentRow("P00", "refreeze"),
  profileHash: componentRow("P00", "refreeze"), policyHash: componentRow("P00", "refreeze"),
  deliveryProfileHash: componentRow("P00", "refreeze"), reasoningEffort: componentRow("P00", "refreeze"),
  capabilitySnapshotHash: componentRow("P07"), providerContractHashes: componentRow("P04"),
  inputHashes: componentRow("P00"),
});
const INPUT_ROWS = Object.freeze({
  "job-input-descriptor": componentRow("P00", "refreeze"),
  "build/channel_project.json": componentRow("P00", "refreeze"),
  "build/config/channel_profiles.json": componentRow("P00", "refreeze"),
  "build/config/delivery_profiles.json": componentRow("P00", "refreeze"),
  "build/config/llm_routing.json": componentRow("P00", "refreeze"),
  "build/config/worker_orchestration.json": componentRow("P00", "refreeze"),
  "production/SUPERVISOR_POLICY.json": componentRow("P00", "refreeze"),
  "production/EXECUTION_MAP.json": componentRow("P00", "refreeze"),
  "build/intelligence/channel_profile.json": componentRow("P00", "refreeze"),
  "build/config/narration_profile.json": componentRow("P00", "refreeze"),
  "build/config/treatment_registry.json": componentRow("P07"),
  "build/config/provider_contracts.json": componentRow("P04"),
  "build/config/provider_registry.json": componentRow("P04"),
  "build/config/provider_rate_limits.json": componentRow("P04"),
  "build/config/provider_query_profiles.json": componentRow("P04"),
  "build/config/p04_demand.json": componentRow("P04"),
  "build/config/p05_demand.json": componentRow("P05"),
  // F21: locked channel visual targets and treatment categories are first consumed by P03 (floor-aware rule priority + floor projection).
  "build/config/media_review_policy.json": componentRow("P03"),
  "build/config/channel_target_locks.json": componentRow("P03"),
  "build/config/platform_compliance_policy.json": componentRow("P03"),
  "build/config/platform_compliance_locks.json": componentRow("P03"),
  "build/config/treatment_categories.json": componentRow("P03"),
  "build/gate_manifest.json": componentRow("P00", "refreeze"),
  "assets/TH_Converted.mp3": componentRow("P00", "refreeze"),
  "build/intake/current_input_binding.json": componentRow("P00", "refreeze"),
});
export function frozenComponentDecision(component) {
  if (FROZEN_COMPONENT_DECISIONS[component]) return FROZEN_COMPONENT_DECISIONS[component];
  if (component === "providerContractHashes.contracts") return componentRow("P04");
  if (component.startsWith("capabilitySnapshot.treatments." ) || component === "capabilitySnapshot.registryHash") return componentRow("P07");
  if (component === "capabilitySnapshot.engineCommit") return componentRow(null);
  if (["capabilitySnapshot.schemaVersion", "capabilitySnapshot.profileId"].includes(component)) return componentRow("P00", "refreeze");
  if (!component.startsWith("inputHashes.")) return null;
  const name = component.slice("inputHashes.".length);
  if(name===`${ROUTE_PREFIX}top-level`)return componentRow("P00","refreeze");
  if(name.startsWith(`${ROUTE_PREFIX}task/`)){
    const stage=pRouteTaskStage(name.slice(`${ROUTE_PREFIX}task/`.length));
    return componentRow(stage||"P00",stage&&stage!=="P00"?"rebind":"refreeze");
  }
  if (INPUT_ROWS[name]) return INPUT_ROWS[name];
  if (/^build\/tools\/lib\/p_stage_gates\/P(?:0[0-9]|1[0-3])\.mjs$/.test(name)) {
    const stage = name.slice(-7,-4); return componentRow(stage, stage === "P00" ? "refreeze" : "rebind");
  }
  if (/^production\/reservations\/EP\d{3}\/reservation\.json$|^build\/intake\/EP\d{3}\.json$|^videos\/EP\d{3}\/build\/transcript\/audio\.json$/.test(name)) return componentRow("P00", "refreeze");
  if (/^scripts\/EP\d{3}\/(?:script\.md|structure\.json|narration\.txt|beats\.json|sources\.json|pronunciations\.json|authoring_manifest\.json|standards_preflight\.json)$/.test(name)) return componentRow("P00", "refreeze");
  if (/^research\/EP\d{3}\/evidence_(?:queries|research)\.json$|^research\/episodes\/EP\d{3}\/(?:claims|sources)\.json$|^research\/channels\/[^/]+\/channel_standards\.json$/.test(name)) return componentRow("P00", "refreeze");
  if (/^build\/config\/[a-z0-9_-]+_audio_policy\.json$/.test(name)) return componentRow("P00", "refreeze");
  return null;
}
const rebindFailure = (code, component, reason, base = null, head = null, changedPaths = []) =>
  ({required:true, action:"hard-failure", code, component, reason, base, head, changedPaths, differingComponents:[{component, reason, tableRow:null}], firstReopened:null, reopenedStages:[], archiveCheckpoints:false});
const diffFields = (before, after, prefix = "") => [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].sort(lexical)
  .filter(key => stable(Object.hasOwn(before || {}, key) ? before[key] : null) !== stable(Object.hasOwn(after || {}, key) ? after[key] : null)).map(key => `${prefix}${key}`);
function decisionFromDifferences(frozen, now, frozenCapability, nowCapability) {
  const differences = [];
  for (const component of diffFields(frozen, now)) {
    if (component === "capabilitySnapshotHash") continue; // Compared entry by entry below; engineCommit alone is attribution.
    if (component === "inputHashes" || component === "providerContractHashes") {
      for (const nested of diffFields(frozen[component], now[component], `${component}.`)) differences.push(nested);
    } else differences.push(component);
  }
  const oldCapability = {...frozenCapability}, newCapability = {...nowCapability};
  delete oldCapability.engineCommit; delete newCapability.engineCommit;
  for (const component of diffFields(oldCapability, newCapability, "capabilitySnapshot.")) {
    if (component === "capabilitySnapshot.treatments") {
      const oldEntries = Object.fromEntries((oldCapability.treatments || []).map(row => [row.id, row]));
      const newEntries = Object.fromEntries((newCapability.treatments || []).map(row => [row.id, row]));
      differences.push(...diffFields(oldEntries, newEntries, "capabilitySnapshot.treatments."));
    } else differences.push(component);
  }
  return differences.map(component => ({component, tableRow: frozenComponentDecision(component)}));
}
function stageGateHashesFromManifest(manifest, {root, commit, git}) {
  if (!manifest?.files || typeof manifest.files !== "object" || Array.isArray(manifest.files)) throw new Error("gate manifest files are malformed");
  return Object.fromEntries(CHECKPOINT_STAGES.map(stage => {
    const gate = `build/tools/lib/p_stage_gates/${stage}.mjs`;
    const entries = Object.entries(manifest.files).filter(([name]) => normalizeRelative(name) === gate);
    if (entries.length > 1) throw new Error(`duplicate frozen gate entry: ${gate}`);
    if (entries.length) {
      const value = entries[0][1];
      if (typeof value !== "string" || !/^[0-9a-f]{64}$/i.test(value)) throw new Error(`malformed frozen gate entry: ${gate}`);
      return [gate, `sha256:${value.toLowerCase()}`];
    }
    // Before P gates were pinned, the committed gate file itself was the content source.
    return [gate, shaBytes(Buffer.from(String(git(root, ["show", `${commit}:${gate}`]))))];
  }));
}
function receiptIsCurrent(root, episode, stageId, runId) {
  try {
    const bytes = readBytes(root, receiptFile(episode, stageId)), receipt = JSON.parse(bytes.toString("utf8"));
    return receipt.runId === runId ? {bytes, receipt, hash: shaBytes(bytes)} : null;
  } catch { return null; }
}
// W726 (EP001 rebind 5, 2026-10-25): a prefix listing reads every row file in the store (73,957 files, 336 MB, 97% of them
// episode-scoped P05 pair units), 30-60 s each, and one rebind listed the run's units several times. Inside applyPEngineRebind the
// run's listing is taken once and shared by planning and archiving (rows are deleted only after the last read).
let runUnitsMemo = null, lastRebindTiming = null;
export const lastPEngineRebindTiming = () => lastRebindTiming;
const rebindTimings = {listings: 0, listingMs: 0};
const timed = (name, fn) => { const startedAt = Date.now(); try { return fn(); } finally { rebindTimings[name] = (rebindTimings[name] || 0) + Date.now() - startedAt; } };
function workUnitsForStages(root, runId, stages) {
  const store = openStageRetryStore({root}), memoKey = `${path.resolve(root)}|${runId}`;
  let runUnits = runUnitsMemo?.key === memoKey ? runUnitsMemo.rows : null;
  if (!runUnits) {
    const startedAt = Date.now();
    runUnits = store.listWorkUnits({prefix: `${runId}:`});
    rebindTimings.listings += 1; rebindTimings.listingMs += Date.now() - startedAt;
    if (runUnitsMemo) runUnitsMemo = {key: memoKey, rows: runUnits};
  }
  const prefixes = stages.map(stageId => `${runId}:${stageId}:`);
  const rows = Object.fromEntries(Object.entries(runUnits).filter(([key]) => prefixes.some(prefix => key.startsWith(prefix))));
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
  let pointerState;
  try { pointerState = lstatContained(root, currentPointerFile(episode)); }
  catch (error) { return rebindFailure("REBIND_UNVERIFIABLE", "currentPointer", String(error?.message || error)); }
  if (!pointerState.exists) return {required: false}; // No bound P run yet.
  try { assessment = assessCurrency({root, episode, runId: readJson(root, currentPointerFile(episode)).runId}); }
  catch (error) { return rebindFailure("REBIND_UNVERIFIABLE", "currentPointer", String(error?.message || error)); }
  if (assessment?.ok) return {required: false};
  let base = null, head = null, changedPaths = [];
  try {
    const pointer = readJson(root, currentPointerFile(episode)), runId = pointer?.runId;
    if (typeof runId !== "string" || !runId) return rebindFailure("REBIND_UNVERIFIABLE", "runId", "current P run identity is unavailable");
    const runConfig = readJson(root, runConfigFile(episode, runId));
    lstatContained(root, `build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`);
    const latest = latestPEngineRebind({root, episode, runId});
    if (lstatContained(root, `build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`).exists && !latest && fs.readFileSync(rebindLedgerFile(root, episode, runId), "utf8").trim())
      return rebindFailure("REBIND_UNVERIFIABLE", "engineRebindLedger", "engine rebind ledger is malformed");
    base = latest || {engineCommit: runConfig.engineCommit, adoptedEngineTreeHash: runConfig.adoptedEngineTreeHash};
    head = String(git(root, ["rev-parse", "HEAD"])).trim();
    if (latest?.action === "hard-failure" && latest.engineCommit === head)
      return {...rebindFailure(latest.code || "REBIND_UNVERIFIABLE", latest.component || "rebindEvidence", latest.reason || "prior hard failure remains current", base, head), differingComponents:latest.differingComponents || []};
    if (!/^[0-9a-f]{40}$/i.test(head) || !/^[0-9a-f]{40}$/i.test(String(base.engineCommit || "")) || !/^[0-9a-f]{64}$/i.test(String(base.adoptedEngineTreeHash || ""))) return rebindFailure("REBIND_UNVERIFIABLE", "engineBase", "frozen engine base is unverifiable", base, head);
    const adopted = currentAdoptedTree(root, treeHash);
    if (!/^[0-9a-f]{64}$/i.test(String(adopted || "")) || treeHash(root, "HEAD").hash !== adopted || treeHash(root, base.engineCommit).hash !== base.adoptedEngineTreeHash) return rebindFailure("REBIND_UNVERIFIABLE", "engineBase", "adopted engine tree or frozen base cannot be verified", base, head);
    const rawDiff = String(git(root, ["diff", "--name-only", "-z", `${base.engineCommit}..${head}`]));
    changedPaths = [...new Set(rawDiff.split("\0").filter(Boolean).map(normalizeRelative).filter(relative => isEngineOwnedPath(relative, root)))].sort(lexical);
    let now;
    try { now = freezeNow({root, episode, job}); }
    catch (error) { return rebindFailure("REBIND_UNVERIFIABLE", "currentFreeze", String(error?.message || error), base, head, changedPaths); }
    const frozenCapabilityRow = readJson(root, receiptFile(episode, "P00")).outputs?.find(row => row.role === "capability-snapshot");
    if (!frozenCapabilityRow?.path) return rebindFailure("REBIND_UNVERIFIABLE", "capabilitySnapshot", "frozen P00 capability snapshot is unavailable", base, head, changedPaths);
    const frozenCapability = latest?.action === "rebind" ? latest.capabilitySnapshot : readJson(root, frozenCapabilityRow.path);
    const nowIdentity = {...now.identity};
    delete nowIdentity.engineCommit; delete nowIdentity.adoptedEngineTreeHash;
    const frozenIdentity = {...(latest?.action === "rebind" ? latest.frozenIdentity : runConfig)};
    for (const key of ["schemaVersion", "runId", "engineCommit", "adoptedEngineTreeHash"]) delete frozenIdentity[key];
    if (Object.hasOwn(frozenIdentity.inputHashes || {}, "build/gate_manifest.json") && !Object.hasOwn(frozenIdentity.inputHashes || {}, "build/tools/lib/p_stage_gates/P00.mjs")) {
      const oldManifest = JSON.parse(String(git(root, ["show", `${runConfig.engineCommit}:build/gate_manifest.json`])));
      frozenIdentity.inputHashes = {...frozenIdentity.inputHashes};
      Object.assign(frozenIdentity.inputHashes, stageGateHashesFromManifest(oldManifest, {root, commit:runConfig.engineCommit, git}));
      frozenIdentity.inputHashes["build/gate_manifest.json"] = frozenIdentity.inputHashes["build/tools/lib/p_stage_gates/P00.mjs"];
    }
    if (Object.hasOwn(nowIdentity.inputHashes || {}, "build/config/provider_query_profiles.json") && !Object.hasOwn(frozenIdentity.inputHashes || {}, "build/config/provider_query_profiles.json")) {
      frozenIdentity.inputHashes = {...frozenIdentity.inputHashes};
      try { frozenIdentity.inputHashes["build/config/provider_query_profiles.json"] = shaBytes(Buffer.from(String(git(root,["show",`${runConfig.engineCommit}:build/config/provider_query_profiles.json`])))); }
      catch { /* A newly introduced profile is a P04 input change. */ }
    }
    // Existing runs froze the entire routing file and full policy. Verify the
    // original committed bytes and policy artifact before converting their
    // identity to projections; no evidence is rewritten.
    if(Object.hasOwn(frozenIdentity.inputHashes||{},"build/config/llm_routing.json")){
      const oldRoutingBytes=Buffer.from(String(git(root,["show",`${runConfig.engineCommit}:build/config/llm_routing.json`])));
      if(shaBytes(oldRoutingBytes)!==frozenIdentity.inputHashes["build/config/llm_routing.json"])throw new Error("frozen routing bytes do not match the recorded hash");
      const oldRouting=JSON.parse(oldRoutingBytes.toString("utf8"));
      frozenIdentity.inputHashes={...frozenIdentity.inputHashes};
      delete frozenIdentity.inputHashes["build/config/llm_routing.json"];
      Object.assign(frozenIdentity.inputHashes,pRouteInputHashes(oldRouting));
    }
    if(frozenIdentity.policyHash!==nowIdentity.policyHash){
      const policyRow=readJson(root,receiptFile(episode,"P00")).outputs?.find(row=>row.role==="policy");
      if(policyRow?.path&&now.policy){
        const oldPolicy=latest?.action==="rebind"&&latest.policy?latest.policy:readJson(root,policyRow.path);
        if(sha256Hex(canonicalizeForHash(oldPolicy))!==frozenIdentity.policyHash)throw new Error("frozen policy artifact does not match the recorded hash");
        if(sha256Hex(canonicalizeForHash(now.policy))!==nowIdentity.policyHash)throw new Error("current policy artifact does not match its identity");
        if(pPolicyIdentityHash(oldPolicy)===pPolicyIdentityHash(now.policy))frozenIdentity.policyHash=nowIdentity.policyHash;
      }
    }
    const differences = decisionFromDifferences(frozenIdentity, nowIdentity, frozenCapability, now.capabilitySnapshot);
    if (head === base.engineCommit && adopted === base.adoptedEngineTreeHash && differences.length === 0 && changedPaths.length === 0)
      return rebindFailure("REBIND_UNVERIFIABLE", "P00Currency", `P00 is stale without a declared frozen or engine change: ${assessment?.code || "unknown"}`, base, head, changedPaths);
    const undeclared = differences.find(row => !row.tableRow);
    if (undeclared) return {...rebindFailure("REBIND_UNDECLARED_COMPONENT", undeclared.component, "frozen component has no decision table row", base, head, changedPaths), differingComponents:differences};
    const refreezeRow = differences.find(row => row.tableRow.action === "refreeze");
    if (refreezeRow) return {...refreeze(`frozen ${refreezeRow.component} changed: P00 consumes it`, base, head, changedPaths), differingComponents:differences, decisionRow:refreezeRow.component};
    const firstFrozenStage = differences.map(row => row.tableRow.consumingStage).filter(Boolean).sort(lexical)[0] || null;
    const semanticPaths = new Set(differences.filter(row => row.component.startsWith("inputHashes.")).map(row => row.component.slice("inputHashes.".length)));
    const codeChangedPaths = changedPaths.filter(relative => relative !== "build/gate_manifest.json" && relative!=="build/config/llm_routing.json" && !semanticPaths.has(relative));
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
      if (!validIdentityForReceipt(record, runId, current.hash) || recordAffected(record, codeChangedPaths)) { firstCompletedAffected = stageId; break; }
    }
    const firstNotCompleted = STAGES.find(stageId => !completed.has(stageId)) || null;
    let inProgressAffected = false;
    if (firstNotCompleted) {
      const record = safeIdentityRecord(root, episode, firstNotCompleted);
      const pendingUnits = workUnitsForStages(root, runId, [firstNotCompleted]).rows;
      inProgressAffected = Boolean(record || Object.keys(pendingUnits).length) &&
        (!record || record.runId !== runId || identityUnsafeReasons(record).length > 0 || recordAffected(record, codeChangedPaths));
    }
    const firstReopened = [firstFrozenStage, firstCompletedAffected, inProgressAffected ? firstNotCompleted : null].filter(Boolean).sort(lexical)[0] || null;
    const eligibleStages = firstReopened ? STAGES.slice(STAGES.indexOf(firstReopened)) : [];
    const {rows} = workUnitsForStages(root, runId, eligibleStages);
    const reopenedStages = eligibleStages.filter(stageId => lstatContained(root, receiptFile(episode, stageId)).exists || Object.keys(rows).some(key => key.startsWith(`${runId}:${stageId}:`)));
    // W721: stages whose own traced reads changed, or that first consume a changed frozen input, must rerun. Any other reopened
    // stage is only downstream of one; its archived receipt may be offered back to the normal reuse check (restoreArchivedStage).
    const consumingStages = new Set(differences.map(row => row.tableRow?.consumingStage).filter(Boolean));
    const affectedStages = STAGES.filter(stageId => {
      if (consumingStages.has(stageId)) return true;
      const record = safeIdentityRecord(root, episode, stageId);
      return !record || record.runId !== runId || recordAffected(record, codeChangedPaths);
    });
    return {
      required: true, action: "rebind", affectedStages,
      reason: `rebind eligible: ${changedPaths.length} engine paths changed; ${firstReopened ? `reopen from ${firstReopened}` : "no P stage needs reopening"}`,
      base, head, changedPaths, firstReopened, reopenedStages, archiveCheckpoints: firstReopened !== null,
      differingComponents:differences, decisionRow:differences[0]?.component || "engineCodeReadSet", frozenIdentity:now.identity, capabilitySnapshot:now.capabilitySnapshot, policy:now.policy,
    };
  } catch (error) {
    return rebindFailure("REBIND_UNVERIFIABLE", "rebindEvidence", String(error?.message || error), base, head, changedPaths);
  }
}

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
    // W721 (2026-10-24): frontier and media-adapter stores write checkpoints without a stageId, and only completed stages list
    // their work units, so the in-progress stage's units are unowned. Refusing them failed every EP001 rebind (22,942 P05 pair
    // checks), the supervisor fell back to a P00 re-freeze and a new run discarded all whole-stage reuse. An unowned unit is
    // archived whenever the rebind reopens any stage: at worst a cache entry is recomputed, never reused stale.
    if (!checkpoint.stageId && !receiptOwners.has(checkpoint.workUnitId)) { if (reopened.size) paths.push(relative); continue; }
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
    workUnitState.store.deleteWorkUnits(removeKeys);
  }
  let archivedCheckpoints = false;
  // W726 (EP001 rebind 4, 2026-10-24): 11,249 P04 checkpoints moved one at a time held the watcher 11 min. When every entry of the
  // run's checkpoint directory is archived (checkpointArchivePaths verified each is a classified regular file), one directory
  // rename moves them all; the live directory is recreated empty, as the per-file path leaves it.
  const checkpointDir = `build/runtime/checkpoints/${runId}`, checkpointArchive = `${archive}/checkpoints`;
  if (checkpointPaths.length && fs.readdirSync(contained(rootPath, checkpointDir)).length === checkpointPaths.length && !lstatContained(rootPath, checkpointArchive).exists) {
    lstatContained(rootPath, archive); fs.mkdirSync(contained(rootPath, archive), {recursive: true}); lstatContained(rootPath, archive);
    renameWithRetry(contained(rootPath, checkpointDir), contained(rootPath, checkpointArchive));
    fs.mkdirSync(contained(rootPath, checkpointDir), {recursive: true});
    return true;
  }
  for (const relative of checkpointPaths) archivedCheckpoints = moveRelative(rootPath, relative, `${checkpointArchive}/${path.posix.basename(relative)}`) || archivedCheckpoints;
  return archivedCheckpoints;
}

export function applyPEngineRebind(args = {}) {
  runUnitsMemo = {key: null, rows: null}; for (const key of Object.keys(rebindTimings)) delete rebindTimings[key]; rebindTimings.listings = 0; rebindTimings.listingMs = 0;
  const startedAt = Date.now();
  try { return applyPEngineRebindOnce(args); }
  finally {
    runUnitsMemo = null; lastRebindTiming = {totalMs: Date.now() - startedAt, ...rebindTimings};
    console.log(`REBIND_TIMING ${JSON.stringify({totalMs: Date.now() - startedAt, ...rebindTimings})}`);
  }
}
function applyPEngineRebindOnce({root, episode, job, plan = timed("planMs", () => planPEngineRebind({root, episode, job}))} = {}) {
  if (!plan?.required) return plan;
  console.log(`REBIND_DECISION ${JSON.stringify({action:plan.action,reason:plan.reason,code:plan.code||null,component:plan.component||null,decisionRow:plan.decisionRow||null,differingComponents:plan.differingComponents||[],firstReopened:plan.firstReopened||null})}`);
  if (plan.action !== "rebind") {
    try {
      const pointer=readJson(root,currentPointerFile(episode)),runId=pointer?.runId;
      if(runId){
        if(plan.action==="hard-failure"){
          const at=new Date().toISOString(),workItemPath=directorWorkItemFile(episode,runId);
          atomicJson(root,hardFailureFile(episode,runId),{schemaVersion:"PEngineRebindHardFailureV1",code:plan.code,component:plan.component,reason:plan.reason,head:plan.head,differingComponents:plan.differingComponents,directorWorkItemPath:workItemPath,at});
          atomicJson(root,workItemPath,{schemaVersion:"PEngineRebindDirectorWorkItemV1",status:"queued",episodeId:episode,runId,code:plan.code,component:plan.component,reason:plan.reason,head:plan.head,differingComponents:plan.differingComponents,at});
        }
        const previous=latestPEngineRebind({root,episode,runId});
        if(previous?.action===plan.action&&previous?.reason===plan.reason&&previous?.engineCommit===plan.head)return plan;
        const config=readJson(root,runConfigFile(episode,runId));
        appendPEngineRebind({root,episode,runId,row:{action:plan.action,reason:plan.reason,code:plan.code||null,component:plan.component||null,
          decisionRow:plan.decisionRow||null,differingComponents:plan.differingComponents||[],firstReopened:null,reopenedStages:[],
          fromEngineCommit:plan.base?.engineCommit||config.engineCommit,fromAdoptedEngineTreeHash:plan.base?.adoptedEngineTreeHash||config.adoptedEngineTreeHash,
          engineCommit:/^[0-9a-f]{40}$/.test(String(plan.head||""))?plan.head:config.engineCommit,
          adoptedEngineTreeHash:(()=>{try{const hash=currentAdoptedTree(root,computeEngineTreeHash);return /^[0-9a-f]{64}$/.test(String(hash))?hash:config.adoptedEngineTreeHash;}catch{return config.adoptedEngineTreeHash;}})(),at:new Date().toISOString()}});
      }
    }catch(error){console.error(`REBIND_DECISION_LEDGER_ERROR ${String(error?.message||error)}`);}
    return plan;
  }
  const rootPath = path.resolve(root), pointer = readJson(rootPath, currentPointerFile(episode)), runId = pointer?.runId;
  if (typeof runId !== "string" || !runId) throw new Error("current P run identity is unavailable");
  validateCurrentJob(rootPath, episode, job);
  const ledgerRelative = `build/runtime/pipeline/${episode}/runs/${runId}/engine_rebinds.jsonl`;
  lstatContained(rootPath, ledgerRelative);
  const latest = latestPEngineRebind({root: rootPath, episode, runId}), ledger = rebindLedgerFile(rootPath, episode, runId);
  if (fs.existsSync(ledger) && !latest && fs.readFileSync(ledger, "utf8").trim()) throw new Error("engine rebind ledger is malformed");
  const seq = (latest?.seq || 0) + 1, archive = `build/runtime/pipeline/${episode}/runs/${runId}/rebind_archive/${seq}`;
  const archivedCheckpoints = timed("archiveMs", () => archiveStageState({rootPath, episode, runId, archive, reopenedStages: plan.reopenedStages || [], firstReopened: plan.firstReopened, archiveCheckpoints: plan.archiveCheckpoints}));
  const row = appendPEngineRebind({root: rootPath, episode, runId, row: {
    fromEngineCommit: plan.base.engineCommit, fromAdoptedEngineTreeHash: plan.base.adoptedEngineTreeHash,
    engineCommit: plan.head, adoptedEngineTreeHash: currentAdoptedTree(rootPath, computeEngineTreeHash),
    changedPathCount: plan.changedPaths.length, changedPathsSha256: sha256Hex(canonicalizeForHash(plan.changedPaths)),
    firstReopened: plan.firstReopened, reopenedStages: plan.reopenedStages, affectedStages: plan.affectedStages || STAGES, archivedCheckpoints, archive, at: new Date().toISOString(),
    action:plan.action, reason:plan.reason, decisionRow:plan.decisionRow, differingComponents:plan.differingComponents,
    frozenIdentity:plan.frozenIdentity, capabilitySnapshot:plan.capabilitySnapshot, ...(plan.policy?{policy:plan.policy}:{}),
  }});
  return {...plan, applied: true, row};
}

/**
 * W721 (2026-10-24): a rebind archives every stage from the first reopened one, but only `affectedStages` changed their own code
 * or consumed inputs. For any other stage this copies its archived receipt, outputs, code identity and run work units back so the
 * normal whole-stage reuse check (identity incl. upstream content, then the stage gate) decides; `undo()` removes the copies when
 * that check misses. The archive itself is never modified. Returns null when nothing may be offered.
 */
export function restoreArchivedStage({root, episode, runId, stageId}) {
  const rootPath = path.resolve(root), latest = latestPEngineRebind({root: rootPath, episode, runId});
  if (latest?.action !== "rebind" || !Array.isArray(latest.affectedStages) || latest.affectedStages.includes(stageId)) return null;
  if (!(latest.reopenedStages || []).includes(stageId) || typeof latest.archive !== "string") return null;
  const archived = relative => `${latest.archive}/files/${normalizeRelative(relative)}`;
  const receiptRelative = receiptFile(episode, stageId), archivedReceipt = lstatContained(rootPath, archived(receiptRelative));
  if (!archivedReceipt.exists) return null;
  const receipt = readJson(rootPath, archived(receiptRelative));
  if (receipt?.runId !== runId || receipt?.stageId !== stageId) return null;
  const paths = new Set([receiptRelative, `build/runtime/pipeline/${episode}/runs/${runId}/stages/${stageId}/receipt.json`, codeIdentityFile(episode, stageId)]);
  for (const row of receipt.outputs || []) for (const rel of [row.path, row.manifestPath]) if (typeof rel === "string") paths.add(normalizeRelative(rel));
  let units = {};
  const unitsFile = lstatContained(rootPath, `${latest.archive}/work_units.json`);
  if (unitsFile.exists) units = Object.fromEntries(Object.entries(readJson(rootPath, `${latest.archive}/work_units.json`).workUnits || {}).filter(([key]) => key.startsWith(`${runId}:${stageId}:`)));
  for (const record of Object.values(units)) {
    const relative = record?.artifact?.relativePath;
    if (typeof relative === "string") { paths.add(normalizeRelative(relative)); paths.add(`${normalizeRelative(relative)}.manifest.json`); }
  }
  const restored = [], store = openStageRetryStore({root: rootPath}), restoredUnits = [];
  const undo = () => {
    for (const relative of restored) { try { fs.rmSync(contained(rootPath, relative), {force: true}); } catch {} }
    if (restoredUnits.length) store.deleteWorkUnits(restoredUnits);
  };
  try {
    for (const relative of [...paths].sort(lexical)) {
      const source = lstatContained(rootPath, archived(relative)), target = lstatContained(rootPath, relative);
      if (!source.exists) continue;
      if (target.exists) { undo(); return null; } // something already wrote this path: never overwrite live state
      const parentRel = path.posix.dirname(normalizeRelative(relative));
      if (parentRel && parentRel !== ".") fs.mkdirSync(contained(rootPath, parentRel), {recursive: true});
      fs.copyFileSync(source.target, contained(rootPath, relative), fs.constants.COPYFILE_EXCL);
      restored.push(relative);
    }
    for (const [key, value] of Object.entries(units)) if (!store.readWorkUnit(key)) { store.writeWorkUnit(key, value); restoredUnits.push(key); }
  } catch (error) { undo(); throw error; }
  return {seq: latest.seq, archive: latest.archive, restored, workUnits: restoredUnits, undo};
}

/**
 * Reopen the run from `firstStage` onward through the same archive the engine rebind uses (receipts, outputs and run work units of that stage and every
 * later one are moved into runs/<run>/reopen_archive/<seq>/, never deleted; input-keyed checkpoints stay for reuse), so the supervisor's own recovery resolver sees the first
 * archived stage as NOT_STARTED and re-runs it with the stage's normal code. Used for the automatic replan/replacement reopens (W515); the cause and the
 * flagged media are recorded in runs/<run>/stage_reopens.jsonl, which the re-run reads. No stage is skipped and no gate is bypassed.
 */
export function reopenPStages({root, episode, job = null, firstStage, cause, details = {}} = {}) {
  if (!STAGES.includes(firstStage)) throw new Error("reopen needs a P01-P13 first stage");
  // The ledger reader (p_replacement_flags readReopenLedger) refuses undeclared causes; refuse them here, at write time.
  if (!Object.values(REOPEN_CAUSES).includes(cause)) throw Object.assign(new Error(`reopen cause ${JSON.stringify(cause)} is not a declared REOPEN_CAUSES value`), {code: "SCHEMA_MISMATCH"});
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
