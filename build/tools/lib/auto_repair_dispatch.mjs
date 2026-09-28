#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {requireActiveBuildDelegation} from "./build_delegation.mjs";
import {REPAIR_QUEUE_ROOT, validateRepairReport} from "./automatic_repair.mjs";
import {GATE_FILES_HARDCODED} from "./gate_integrity.mjs";
import {isEngineOwnedPath} from "./engine_tree.mjs";
import {readControlPacket, CONTROL_PACKET_RUNTIME_PATH} from "./control_packet.mjs";
import {credential, loadEnv, resolveEngineRoot} from "./env.mjs";

const normalize = value => String(value || "").replaceAll("\\", "/");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}
function gitHead(root, spawn = spawnSync) {
  const result = spawn("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.error || result.status !== 0) throw new Error("could not verify the live repository revision");
  return String(result.stdout || "").trim();
}
function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`repair worktree git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return String(result.stdout || "");
}
function insideRoot(root, relative) {
  const absolute = path.resolve(root, relative);
  return absolute.startsWith(`${path.resolve(root)}${path.sep}`);
}

function packetAuthority(root, getHead = gitHead) {
  const engineRoot = resolveEngineRoot(root);
  if (fs.existsSync(path.join(engineRoot, ".codex/C0.pending.json"))) throw new Error("control-plane transaction is pending; dispatcher refuses to launch");
  const packet = readControlPacket(engineRoot);
  const head = getHead(root);
  if (packet.current_revision_sha !== head) throw new Error("control packet revision does not match live HEAD; dispatcher refuses to launch");
  const order = (packet.work_orders || []).find(row => row.id === "W93-AUTO-REPAIR" && ["dispatched", "active"].includes(String(row.status || "").toLowerCase()));
  if (!order) throw new Error("active W93-AUTO-REPAIR work order is missing, inactive, or revoked");
  const mode = packet.authority_mode?.mode;
  if (!["astra", "opus-fallback"].includes(mode)) throw new Error("active authority mode is missing or ambiguous");
  return {packet, head, mode};
}

function validateChangedPaths(changedPaths, root, allowedPolicyPaths = []) {
  const forbiddenFiles = new Set([
    ".codex/control-packet.json",
  ]);
  const forbiddenPrefixes = [".codex/", ".agents/", "build/runtime/", "plan/"];
  const resolvedRoot = fs.realpathSync(root);
  for (const raw of changedPaths) {
    const relative = normalize(raw);
    const reject = message => ({error: message, protectedPaths: []});
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) return reject(`unsafe changed path: ${raw}`);
    if (forbiddenFiles.has(relative) || relative === ".env" || relative.startsWith(".env.") || forbiddenPrefixes.some(prefix => relative.startsWith(prefix))) return reject(`repair worker changed a protected, secret, or runtime path: ${relative}`);
    if (!isEngineOwnedPath(relative, root)) return reject(`repair worker changed a channel-owned or non-engine path: ${relative}`);
    if ((/^(?:build\/config|build\/schemas)\//.test(relative) || /(?:policy|threshold|rights|creative)/i.test(relative)) && !allowedPolicyPaths.includes(relative)) return reject(`repair order does not name changed policy path: ${relative}`);
    const absolute = path.resolve(root, relative);
    if (!insideRoot(root, relative)) return reject(`repair worker changed a path outside the workspace: ${relative}`);
    try {
      if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return reject(`repair worker deleted or replaced a source path: ${relative}`);
      let cursor = absolute;
      while (cursor !== resolvedRoot && cursor.startsWith(`${resolvedRoot}${path.sep}`)) {
        if (fs.lstatSync(cursor).isSymbolicLink()) return reject(`repair worker changed a symlink path: ${relative}`);
        cursor = path.dirname(cursor);
      }
      const real = fs.realpathSync(absolute);
      if (!real.startsWith(`${resolvedRoot}${path.sep}`)) return reject(`repair worker changed a symlink target outside the workspace: ${relative}`);
      const realRelative = normalize(path.relative(resolvedRoot, real));
      if (forbiddenFiles.has(realRelative) || realRelative === ".env" || realRelative.startsWith(".env.") || forbiddenPrefixes.some(prefix => realRelative.startsWith(prefix))) return reject(`repair worker changed a protected symlink target: ${realRelative}`);
      if (!isEngineOwnedPath(realRelative, root) || ((/^(?:build\/config|build\/schemas)\//.test(realRelative) || /(?:policy|threshold|rights|creative)/i.test(realRelative)) && !allowedPolicyPaths.includes(realRelative))) return reject(`repair worker symlink resolved outside the authorized engine paths: ${relative}`);
    } catch (error) {
      if (error?.code !== "ENOENT") return reject(`repair worker path cannot be verified: ${relative}`);
    }
  }
  return {error: null, protectedPaths: changedPaths.filter(relative => GATE_FILES_HARDCODED.includes(normalize(relative))).sort()};
}

function fileEvidenceSha(root, relative) {
  const file = path.resolve(root, relative);
  if (!insideRoot(root, relative) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return sha(fs.readFileSync(file));
}

function addLaneRuntimeLinks(root, worktreeRoot) {
  const links = [];
  const pairs = [["node_modules", "node_modules"], ["build/runtime/tools", "build/runtime/tools"], ["build/runtime/bin", "build/runtime/bin"], ["build/runtime/venv-cv", "build/runtime/venv-cv"]];
  fs.mkdirSync(path.join(worktreeRoot, "build/runtime"), {recursive: true});
  for (const [sourceRelative, targetRelative] of pairs) {
    const source = path.join(root, sourceRelative), target = path.join(worktreeRoot, targetRelative);
    if (!fs.existsSync(source) || fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), {recursive: true});
    if (process.platform === "win32") {
      const command = `New-Item -ItemType Junction -Path $args[0] -Target $args[1] | Out-Null`;
      const linked = spawnSync("powershell.exe", ["-NoProfile", "-Command", command, target, source], {encoding: "utf8", windowsHide: true, shell: false});
      if (linked.error || linked.status !== 0) throw new Error(`could not link isolated repair runtime ${sourceRelative}`);
    } else fs.symlinkSync(source, target, "dir");
    links.push(target);
  }
  return links;
}

function removeLaneRuntimeLinks(links) {
  for (const link of [...links].reverse()) {
    if (!fs.existsSync(link)) continue;
    if (process.platform === "win32") {
      const command = `Remove-Item -LiteralPath $args[0] -Force`;
      const removed = spawnSync("powershell.exe", ["-NoProfile", "-Command", command, link], {encoding: "utf8", windowsHide: true, shell: false});
      if (removed.error || removed.status !== 0) throw new Error(`could not unlink isolated repair junction ${link}`);
    } else fs.unlinkSync(link);
  }
}

export function cleanupAutomaticRepairWorktree(root, worktreeRoot) {
  if (!worktreeRoot || !path.isAbsolute(worktreeRoot)) return false;
  const repository = path.resolve(root), checkout = path.resolve(worktreeRoot);
  if (!checkout.startsWith(`${repository}${path.sep}`)) return false;
  const candidates = ["node_modules", "build/runtime/tools", "build/runtime/bin", "build/runtime/venv-cv"];
  for (const relative of [...candidates].reverse()) {
    const link = path.join(checkout, relative), expected = path.resolve(repository, relative);
    try {
      const stat = fs.lstatSync(link);
      if (!stat.isSymbolicLink()) continue;
      if (path.resolve(fs.realpathSync(link)) !== path.resolve(fs.realpathSync(expected))) continue;
      removeLaneRuntimeLinks([link]);
    } catch (error) {
      if (error?.code !== "ENOENT") return false;
    }
  }
  const removed = spawnSync("git", ["worktree", "remove", "--force", checkout], {cwd: repository, encoding: "utf8", windowsHide: true, shell: false});
  if (removed.error || removed.status !== 0) return false;
  spawnSync("git", ["worktree", "prune"], {cwd: repository, encoding: "utf8", windowsHide: true, shell: false});
  try { fs.rmdirSync(path.dirname(checkout)); } catch {}
  return true;
}

function changedWorktreePaths(root, excludedPaths = []) {
  const tracked = git(root, ["diff", "--name-only", "-z", "HEAD"]).split("\0").filter(Boolean);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
  const excluded = new Set(excludedPaths.map(relative => normalize(path.relative(root, relative))));
  return [...new Set([...tracked, ...untracked].map(normalize))].filter(relative => !excluded.has(relative)).sort();
}

function changedFileEvidence(root, changedPaths) {
  return changedPaths.map(relative => {
    const file = path.resolve(root, relative);
    if (!insideRoot(root, relative) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return {path: relative, status: "deleted-or-unsafe"};
    return {path: relative, sha256: sha(fs.readFileSync(file))};
  });
}

function quotaMarkerIsLive(file, nowMs = Date.now()) {
  let until = NaN;
  try { until = Date.parse(fs.readFileSync(file, "utf8").trim()); } catch {}
  return Number.isFinite(until) && until > nowMs;
}

export function dispatchAutomaticRepair({root = process.cwd(), repairId, spawn = spawnSync, getHead = gitHead, requireCapability = requireActiveBuildDelegation, head = null, now = new Date(), route: requestedRoute = null, environment = process.env} = {}) {
  if (!repairId || !/^repair-ep\d{3}-s\d{2}-[a-f0-9]{16}$/i.test(repairId)) throw new Error("--repair-id must name a canonical queued repair");
  const queueRelative = `${REPAIR_QUEUE_ROOT}/${repairId}.json`;
  const engineRoot = resolveEngineRoot(root);
  const queueFile = path.join(engineRoot, queueRelative);
  if (!insideRoot(root, queueRelative) || !fs.existsSync(queueFile)) throw new Error("repair queue item does not exist inside the workspace");
  const queue = readJson(queueFile);
  if (queue.repairId !== repairId || queue.status !== "pending") throw new Error(`repair is not dispatchable from status ${queue.status || "unknown"}`);
  const {packet, head: liveHead, mode} = packetAuthority(engineRoot, getHead);
  if (head && head !== liveHead) throw new Error("injected dispatch head differs from live repository identity");
  if (queue.sourceRevision !== liveHead) throw new Error("repair order source revision differs from live HEAD; a fresh authority-bound order is required");
  const delegation = requireCapability(engineRoot, "agent", {capability: "protected-engineering-repair", episode: queue.episode});
  const routing = readJson(path.join(engineRoot, "build/config/worker_orchestration.json"));
  const quotaMarker = path.join(engineRoot, ".tmp/codex_quota_exhausted_until");
  let quotaUntil = NaN;
  try { quotaUntil = Date.parse(fs.readFileSync(quotaMarker, "utf8").trim()); } catch {}
  const quotaLive = Number.isFinite(quotaUntil) && quotaUntil > Date.now();
  const selectedRoute = requestedRoute || routing?.repairLane || routing?.routingContract?.repairLane || {};
  const normalizedRoute = {
    model: selectedRoute.model || "gpt-6-luna",
    adapter: quotaLive ? "agent-space" : (selectedRoute.adapter || "codex-subscription"),
    reasoningEffort: selectedRoute.reasoningEffort || "xhigh",
    maxOutputTokens: selectedRoute.maxOutputTokens ?? 8000,
  };
  if (!/^gpt-6-luna$/i.test(String(normalizedRoute.model || "")) || normalizedRoute.reasoningEffort !== "xhigh" || Number(normalizedRoute.maxOutputTokens) !== 8000 || !["codex-subscription", "agent-space"].includes(normalizedRoute.adapter) || (normalizedRoute.adapter === "agent-space" && !quotaLive)) throw new Error("automatic repair Luna lane policy is missing, invalid, or selects Agent.Space without a live shared quota marker");
  const route = normalizedRoute;
  const agentSpaceKey = String(environment.AGENT_SPACE_API_KEY || credential(loadEnv(engineRoot), "AGENT_SPACE_API_KEY") || "").trim();
  if (route.adapter === "agent-space" && !agentSpaceKey) throw new Error("Codex quota marker is live but Agent.Space repair credential is unavailable");
  const sourceOrderPath = path.resolve(engineRoot, queue.orderPath);
  for (const file of [sourceOrderPath, path.resolve(engineRoot, queue.reportPath), path.resolve(engineRoot, queue.logPath)]) if (!file.startsWith(`${path.resolve(engineRoot)}${path.sep}`)) throw new Error("repair lane path escaped repository root");
  if (!fs.existsSync(sourceOrderPath)) throw new Error("automatic repair work order is missing");

  fs.mkdirSync(path.join(engineRoot, ".worktrees"), {recursive: true});
  const worktreeBase = fs.mkdtempSync(path.join(engineRoot, ".worktrees", "automatic-repair-worktree-"));
  const worktreeRoot = path.join(worktreeBase, "checkout");
  git(engineRoot, ["worktree", "add", "--detach", worktreeRoot, liveHead]);
  const runtimeLinks = addLaneRuntimeLinks(engineRoot, worktreeRoot);
  const packetFile = path.join(engineRoot, ".codex/control-packet.json");
  if (fs.existsSync(packetFile)) {
    const isolatedPacket = path.join(worktreeRoot, ".codex/control-packet.json");
    fs.mkdirSync(path.dirname(isolatedPacket), {recursive: true});
    fs.copyFileSync(packetFile, isolatedPacket);
  }
  const packetRuntimeFile = path.join(engineRoot, CONTROL_PACKET_RUNTIME_PATH);
  if (fs.existsSync(packetRuntimeFile)) {
    const isolatedRuntime = path.join(worktreeRoot, CONTROL_PACKET_RUNTIME_PATH);
    fs.mkdirSync(path.dirname(isolatedRuntime), {recursive: true});
    fs.copyFileSync(packetRuntimeFile, isolatedRuntime);
  }
  const delegationFile = path.join(engineRoot, "build/runtime/build_delegation.json");
  if (fs.existsSync(delegationFile)) {
    const isolatedDelegation = path.join(worktreeRoot, "build/runtime/build_delegation.json");
    fs.mkdirSync(path.dirname(isolatedDelegation), {recursive: true});
    fs.copyFileSync(delegationFile, isolatedDelegation);
  }
  const isolatedOrderPath = path.join(worktreeRoot, queue.orderPath);
  const isolatedReportPath = path.join(worktreeRoot, queue.reportPath);
  const isolatedLogPath = path.join(worktreeRoot, queue.logPath);
  fs.mkdirSync(path.dirname(isolatedOrderPath), {recursive: true});
  fs.mkdirSync(path.dirname(isolatedReportPath), {recursive: true});
  fs.copyFileSync(sourceOrderPath, isolatedOrderPath);

  const startedAt = now.toISOString();
  const dispatchId = sha(`${repairId}\n${liveHead}\n${startedAt}`).slice(0, 24);
  const dispatching = {...queue, status: "dispatching", isolatedWorktree: worktreeRoot, isolatedWorktreeLinks: runtimeLinks.map(file => path.relative(worktreeRoot, file).replaceAll("\\", "/")), outcomeHistory: [...(queue.outcomeHistory || []), {status: "dispatched", dispatchId, head: liveHead, authorityMode: mode, delegationId: delegation.delegationId, model: route.model, effort: route.reasoningEffort, adapter: route.adapter, at: startedAt}], dispatch: {dispatchId, head: liveHead, authorityMode: mode, delegationId: delegation.delegationId, model: route.model, effort: route.reasoningEffort, adapter: route.adapter, startedAt}};
  atomicJson(queueFile, dispatching);
  const sharedQuotaMarker = quotaMarker;
  const lane = path.join(worktreeRoot, "plan/tools/lane.sh");
  const env = {...environment, LANE_ROUTE: route.adapter, LANE_REPAIR_WORKER: "1", LANE_CODEX_MODEL: route.model, LANE_SERVICE_TIER: "priority", LANE_MAX_OUTPUT_TOKENS: "8000", LANE_CODEX_QUOTA_MARKER: sharedQuotaMarker};
  env.PRODUCTION_AGENT = "agent";
  for (const key of Object.keys(env)) if (/^(?:AGENT_SPACE_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|OPENAI_API_KEY|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i.test(key)) delete env[key];
  delete env.AGENT_SPACE_API_KEY;
  if (route.adapter === "agent-space") env.AGENT_SPACE_API_KEY = agentSpaceKey;
  let child;
  try { child = spawn("bash", [lane, isolatedOrderPath, isolatedReportPath, isolatedLogPath, route.model, "0"], {cwd: worktreeRoot, encoding: "utf8", windowsHide: true, shell: false, env}); }
  catch (error) {
    const final = {...dispatching, status: "blocked", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: `lane process could not start: ${String(error.message || error)}`, at: now.toISOString()}], blocker: {classification: "repair-lane-failed", message: `lane process could not start: ${String(error.message || error)}`, recordedAt: now.toISOString()}};
    atomicJson(queueFile, final);
    return {status: final.status, repairId, reportPath: queue.reportPath, isolatedWorktree: worktreeRoot, blocker: final.blocker, dispatchId};
  }
  const laneOutput = fs.existsSync(isolatedLogPath) ? fs.readFileSync(isolatedLogPath, "utf8") : "";
  const actualRoute = [...laneOutput.matchAll(/^\[lane\] route=(codex-subscription|agent-space)\b/gm)].at(-1)?.[1] || route.adapter;
  const actualAdapter = actualRoute;
  let report = null;
  try { report = readJson(isolatedReportPath); } catch { /* missing or malformed report is a typed blocker below */ }
  const reportCheck = validateRepairReport(report);
  const actualChangedPaths = changedWorktreePaths(worktreeRoot, [isolatedOrderPath, isolatedReportPath, isolatedLogPath, path.join(worktreeRoot, ".codex/control-packet.json")]);
  const reportChangedPaths = Array.isArray(report?.changedPaths) ? [...new Set(report.changedPaths.map(normalize))].sort() : [];
  const reportedAndActualMatch = JSON.stringify(reportChangedPaths) === JSON.stringify(actualChangedPaths);
  const sourceOrderText = fs.readFileSync(sourceOrderPath, "utf8");
  const allowedPolicyPaths = [...sourceOrderText.matchAll(/^\s*-\s*`((?:build\/config|build\/schemas)\/[^`]+)`\s*$/gm)].map(match => match[1]);
  const pathReview = reportCheck.ok && reportedAndActualMatch ? validateChangedPaths(actualChangedPaths, worktreeRoot, allowedPolicyPaths) : {error: reportCheck.ok ? "repair report changedPaths do not match the isolated worktree diff" : reportCheck.reason, protectedPaths: []};
  const beforeFiles = Array.isArray(queue.sourceFileEvidence) ? new Map(queue.sourceFileEvidence.filter(row => row && typeof row.path === "string").map(row => [normalize(row.path), row.sha256])) : null;
  const actualDiffFiles = Array.isArray(report?.changedPaths) && beforeFiles
    ? actualChangedPaths.filter(relative => beforeFiles.get(relative) !== fileEvidenceSha(worktreeRoot, relative))
    : actualChangedPaths;
  const diffPathsMatch = JSON.stringify(reportChangedPaths) === JSON.stringify(actualDiffFiles);
  const effectivePathReview = reportCheck.ok && diffPathsMatch ? validateChangedPaths(actualDiffFiles, worktreeRoot, allowedPolicyPaths) : {error: reportCheck.ok ? "repair report changedPaths do not match changed file content against the bound source tree" : reportCheck.reason, protectedPaths: []};
  const changedPathError = effectivePathReview.error;
  let final;
  let authorityAfter = null;
  try {
    const reloaded = packetAuthority(engineRoot, getHead);
    const laterDelegation = requireCapability(engineRoot, "agent", {capability: "protected-engineering-repair", episode: queue.episode});
    authorityAfter = reloaded.head === liveHead && reloaded.mode === mode && laterDelegation.delegationId === delegation.delegationId;
  } catch { authorityAfter = false; }
  if (authorityAfter !== true) {
    final = {...dispatching, status: "blocked", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: "repair authority changed while the lane was executing", at: now.toISOString()}], blocker: {classification: "repair-authority-changed", message: "packet head, authority mode, or protected-engineering-repair delegation changed during lane execution", recordedAt: now.toISOString()}};
  } else if (child.error || child.status !== 0) {
    final = {...dispatching, status: "blocked", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: child.error?.message || `lane exited ${child.status}`, at: now.toISOString()}], blocker: {classification: "repair-lane-failed", message: child.error?.message || `lane exited ${child.status}`, recordedAt: now.toISOString()}};
  } else if (!reportCheck.ok || changedPathError) {
    final = {...dispatching, status: "report-invalid", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: changedPathError || reportCheck.reason, at: now.toISOString()}], blocker: {classification: "repair-report-invalid", message: changedPathError || reportCheck.reason, recordedAt: now.toISOString()}};
  } else if (report.completionStatus !== "completed" || report.unresolvedBlockers.length || !report.changedPaths.length) {
    final = {...dispatching, status: "blocked", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: report.unresolvedBlockers.join("; ") || "repair lane reported no verified source changes", at: now.toISOString()}], blocker: {classification: "repair-lane-blocked", message: report.unresolvedBlockers.join("; ") || "repair lane reported no verified source changes", recordedAt: now.toISOString()}, reportSha256: sha(fs.readFileSync(isolatedReportPath))};
  } else if (report.sourceRevision !== queue.sourceRevision || report.requestedModel !== route.model || report.returnedModel !== route.model || report.requestedEffort !== route.reasoningEffort || report.returnedEffort !== route.reasoningEffort || report.protocol !== actualRoute || (actualRoute === "agent-space" && !quotaMarkerIsLive(sharedQuotaMarker)) || report.authorityMode !== mode) {
    final = {...dispatching, status: "report-invalid", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: "repair report model, effort, protocol, or authority mode differs from current policy", at: now.toISOString()}], blocker: {classification: "repair-route-mismatch", message: "repair report model, effort, protocol, or authority mode differs from current policy", recordedAt: now.toISOString()}};
  } else if (actualDiffFiles.some(relative => !isEngineOwnedPath(relative, worktreeRoot))) {
    final = {...dispatching, status: "report-invalid", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: "repair diff includes channel-owned or runtime paths", at: now.toISOString()}], blocker: {classification: "repair-path-invalid", message: "repair diff includes channel-owned or runtime paths", recordedAt: now.toISOString()}};
  } else {
    const orderText = fs.readFileSync(sourceOrderPath, "utf8");
    const allowedPolicyPaths = [...orderText.matchAll(/^\s*-\s*`((?:build\/config|build\/schemas)\/[^`]+)`\s*$/gm)].map(match => match[1]);
    const unapprovedPolicyPaths = actualDiffFiles.filter(relative => /^(?:build\/config|build\/schemas)\//.test(relative) && !allowedPolicyPaths.includes(relative));
    const protectedReview = effectivePathReview.protectedPaths.length > 0;
    const pathFailure = unapprovedPolicyPaths.length ? `repair order does not name changed policy paths: ${unapprovedPolicyPaths.join(", ")}` : null;
    final = pathFailure
      ? {...dispatching, status: "report-invalid", outcomeHistory: [...dispatching.outcomeHistory, {status: "report-invalid", reason: pathFailure, at: now.toISOString()}], blocker: {classification: "repair-path-invalid", message: pathFailure, recordedAt: now.toISOString()}}
      : {...dispatching, status: protectedReview ? "awaiting-director-review" : "awaiting-engine-release", dispatch: {...dispatching.dispatch, actualAdapter: actualRoute}, outcomeHistory: [...dispatching.outcomeHistory, {status: protectedReview ? "awaiting-director-review" : "awaiting-engine-release", changedPaths: actualDiffFiles, actualAdapter: actualRoute, at: now.toISOString()}], workerReport: isolatedReportPath.replaceAll("\\", "/"), reportSha256: sha(fs.readFileSync(isolatedReportPath)), completedAt: now.toISOString(), isolatedWorktree: worktreeRoot, isolatedWorktreeLinks: runtimeLinks.map(file => path.relative(worktreeRoot, file).replaceAll("\\", "/")), reviewEvidence: {changedPaths: actualDiffFiles, changedFiles: changedFileEvidence(worktreeRoot, actualDiffFiles), protectedPaths: effectivePathReview.protectedPaths, diffSha256: sha(git(worktreeRoot, ["diff", "--binary", "HEAD"]))}, retry: {...(queue.retry || {}), status: "waiting-for-engine-release", maxAttempts: 1, attempted: false}};
  }
  final = {...final, dispatch: {...(final.dispatch || dispatching.dispatch), actualAdapter}};
  atomicJson(queueFile, final);
  return {status: final.status, repairId, reportPath: final.workerReport || queue.reportPath, isolatedWorktree: final.isolatedWorktree || worktreeRoot, protectedPaths: final.reviewEvidence?.protectedPaths || [], blocker: final.blocker || null, dispatchId};
}

function main() {
  const args = process.argv.slice(2);
  const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
  const result = dispatchAutomaticRepair({root: path.resolve(value("--root") || process.cwd()), repairId: value("--repair-id")});
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(); }
  catch (error) { console.error(`dispatch_auto_repair: ${error.message}`); process.exitCode = 1; }
}
