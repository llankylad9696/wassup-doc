#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {requireActiveBuildDelegation} from "../../build/tools/lib/build_delegation.mjs";
import {REPAIR_QUEUE_ROOT, validateRepairReport} from "../../build/tools/lib/automatic_repair.mjs";
import {GATE_FILES_HARDCODED} from "../../build/tools/lib/gate_integrity.mjs";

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
  if (fs.existsSync(path.join(root, ".codex/C0.pending.json"))) throw new Error("control-plane transaction is pending; dispatcher refuses to launch");
  const packet = readJson(path.join(root, ".codex/control-packet.json"));
  const head = getHead(root);
  if (packet.current_revision_sha !== head) throw new Error("control packet revision does not match live HEAD; dispatcher refuses to launch");
  const order = (packet.work_orders || []).find(row => row.id === "W68-FAILUREPOLICY");
  if (!order || ["revoked", "cancelled", "blocked"].includes(String(order.status || "").toLowerCase())) throw new Error("W68 repair-dispatch authority is missing or revoked");
  const mode = packet.authority_mode?.mode;
  if (!["astra", "opus-fallback"].includes(mode)) throw new Error("active authority mode is missing or ambiguous");
  return {packet, head, mode};
}

function validateChangedPaths(changedPaths, root) {
  const forbiddenFiles = new Set([
    ".codex/control-packet.json",
    "package.json",
    "package-lock.json",
    "AGENTS.md",
    "CLAUDE.md",
  ]);
  const forbiddenPrefixes = [".codex/", ".agents/", "production/", "build/runtime/", "build/config/", "build/schemas/", "plan/orders/"];
  const codeRoots = ["build/tools/", "engine/", "engine-tests/"];
  const resolvedRoot = fs.realpathSync(root);
  for (const raw of changedPaths) {
    const relative = normalize(raw);
    const reject = message => ({error: message, protectedPaths: []});
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) return reject(`unsafe changed path: ${raw}`);
    if (forbiddenFiles.has(relative) || forbiddenPrefixes.some(prefix => relative.startsWith(prefix))) return reject(`repair worker changed a protected policy or runtime path: ${relative}`);
    if (!codeRoots.some(prefix => relative.startsWith(prefix))) return reject(`repair worker changed a path outside engine source and fixture tests: ${relative}`);
    if (!/\.(?:mjs|cjs|js|ts|tsx|jsx|sh)$/i.test(relative)) return reject(`repair worker changed a non-source artifact: ${relative}`);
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
      if (forbiddenFiles.has(realRelative) || forbiddenPrefixes.some(prefix => realRelative.startsWith(prefix))) return reject(`repair worker changed a protected symlink target: ${realRelative}`);
      if (!codeRoots.some(prefix => realRelative.startsWith(prefix)) || !/\.(?:mjs|cjs|js|ts|tsx|jsx|sh)$/i.test(realRelative)) return reject(`repair worker symlink resolved outside engine source and fixture tests: ${relative}`);
    } catch (error) {
      if (error?.code !== "ENOENT") return reject(`repair worker path cannot be verified: ${relative}`);
    }
  }
  return {error: null, protectedPaths: changedPaths.filter(relative => GATE_FILES_HARDCODED.includes(normalize(relative))).sort()};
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

export function dispatchAutomaticRepair({root = process.cwd(), repairId, spawn = spawnSync, getHead = gitHead, requireCapability = requireActiveBuildDelegation, head = null, now = new Date()} = {}) {
  if (!repairId || !/^repair-ep\d{3}-s\d{2}-[a-f0-9]{16}$/i.test(repairId)) throw new Error("--repair-id must name a canonical queued repair");
  const queueRelative = `${REPAIR_QUEUE_ROOT}/${repairId}.json`;
  const queueFile = path.join(root, queueRelative);
  if (!insideRoot(root, queueRelative) || !fs.existsSync(queueFile)) throw new Error("repair queue item does not exist inside the workspace");
  const queue = readJson(queueFile);
  if (queue.repairId !== repairId || queue.status !== "pending") throw new Error(`repair is not dispatchable from status ${queue.status || "unknown"}`);
  const {packet, head: liveHead, mode} = packetAuthority(root, getHead);
  if (head && head !== liveHead) throw new Error("injected dispatch head differs from live repository identity");
  if (queue.sourceRevision !== liveHead) throw new Error("repair order source revision differs from live HEAD; a fresh authority-bound order is required");
  const delegation = requireCapability(root, "agent", {capability: "protected-engineering-repair", episode: queue.episode});
  const routing = readJson(path.join(root, "build/config/worker_orchestration.json"));
  const route = routing?.routingContract?.localLuna;
  if (route?.adapter !== "codex-router" || route?.forbidProviders?.includes("agent-space") !== true || !/^http:\/\/127\.0\.0\.1:\d+$/.test(String(route.baseUrl || ""))) throw new Error("local Luna router policy is missing or invalid");
  const sourceOrderPath = path.resolve(root, queue.orderPath);
  for (const file of [sourceOrderPath, path.resolve(root, queue.reportPath), path.resolve(root, queue.logPath)]) if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("repair lane path escaped repository root");
  if (!fs.existsSync(sourceOrderPath)) throw new Error("automatic repair work order is missing");

  const worktreeBase = fs.mkdtempSync(path.join(os.tmpdir(), "automatic-repair-worktree-"));
  const worktreeRoot = path.join(worktreeBase, "checkout");
  git(root, ["worktree", "add", "--detach", worktreeRoot, liveHead]);
  const packetFile = path.join(root, ".codex/control-packet.json");
  if (fs.existsSync(packetFile)) {
    const isolatedPacket = path.join(worktreeRoot, ".codex/control-packet.json");
    fs.mkdirSync(path.dirname(isolatedPacket), {recursive: true});
    fs.copyFileSync(packetFile, isolatedPacket);
  }
  const isolatedOrderPath = path.join(worktreeRoot, queue.orderPath);
  const isolatedReportPath = path.join(worktreeRoot, queue.reportPath);
  const isolatedLogPath = path.join(worktreeRoot, queue.logPath);
  fs.mkdirSync(path.dirname(isolatedOrderPath), {recursive: true});
  fs.mkdirSync(path.dirname(isolatedReportPath), {recursive: true});
  fs.copyFileSync(sourceOrderPath, isolatedOrderPath);

  const startedAt = now.toISOString();
  const dispatchId = sha(`${repairId}\n${liveHead}\n${startedAt}`).slice(0, 24);
  const dispatching = {...queue, status: "dispatching", dispatch: {dispatchId, head: liveHead, authorityMode: mode, delegationId: delegation.delegationId, model: route.model, effort: route.reasoningEffort, adapter: route.adapter, startedAt}};
  atomicJson(queueFile, dispatching);
  const lane = path.join(worktreeRoot, "plan/tools/lane.sh");
  const env = {...process.env, LANE_ROUTE: "codex-router", LANE_REPAIR_WORKER: "1", LANE_CODEX_MODEL: route.model, LANE_SERVICE_TIER: "priority", LANE_MAX_OUTPUT_TOKENS: "8000"};
  env.PRODUCTION_AGENT = "agent";
  for (const key of Object.keys(env)) if (/^(?:AGENT_SPACE_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|OPENAI_API_KEY|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i.test(key)) delete env[key];
  const child = spawn("bash", [lane, isolatedOrderPath, isolatedReportPath, isolatedLogPath, route.model, "0"], {cwd: worktreeRoot, encoding: "utf8", windowsHide: true, shell: false, env});
  let report = null;
  try { report = readJson(isolatedReportPath); } catch { /* missing or malformed report is a typed blocker below */ }
  const reportCheck = validateRepairReport(report);
  const actualChangedPaths = changedWorktreePaths(worktreeRoot, [isolatedOrderPath, isolatedReportPath, isolatedLogPath, path.join(worktreeRoot, ".codex/control-packet.json")]);
  const reportChangedPaths = Array.isArray(report?.changedPaths) ? [...new Set(report.changedPaths.map(normalize))].sort() : [];
  const reportedAndActualMatch = JSON.stringify(reportChangedPaths) === JSON.stringify(actualChangedPaths);
  const pathReview = reportCheck.ok && reportedAndActualMatch ? validateChangedPaths(actualChangedPaths, worktreeRoot) : {error: reportCheck.ok ? "repair report changedPaths do not match the isolated worktree diff" : reportCheck.reason, protectedPaths: []};
  const changedPathError = pathReview.error;
  let final;
  let authorityAfter = null;
  try {
    const reloaded = packetAuthority(root, getHead);
    const laterDelegation = requireCapability(root, "agent", {capability: "protected-engineering-repair", episode: queue.episode});
    authorityAfter = reloaded.head === liveHead && reloaded.mode === mode && laterDelegation.delegationId === delegation.delegationId;
  } catch { authorityAfter = false; }
  if (authorityAfter !== true) {
    final = {...dispatching, status: "blocked", blocker: {classification: "repair-authority-changed", message: "packet head, authority mode, or protected-engineering-repair delegation changed during lane execution", recordedAt: now.toISOString()}};
  } else if (child.error || child.status !== 0) {
    final = {...dispatching, status: "blocked", blocker: {classification: "repair-lane-failed", message: child.error?.message || `lane exited ${child.status}`, recordedAt: now.toISOString()}};
  } else if (!reportCheck.ok || changedPathError) {
    final = {...dispatching, status: "blocked", blocker: {classification: "repair-report-invalid", message: changedPathError || reportCheck.reason, recordedAt: now.toISOString()}};
  } else if (report.completionStatus !== "completed" || report.unresolvedBlockers.length || !report.changedPaths.length) {
    final = {...dispatching, status: "blocked", blocker: {classification: "repair-lane-blocked", message: report.unresolvedBlockers.join("; ") || "repair lane reported no verified source changes", recordedAt: now.toISOString()}, reportSha256: sha(fs.readFileSync(isolatedReportPath))};
  } else if (report.sourceRevision !== queue.sourceRevision || report.requestedModel !== route.model || report.returnedModel !== route.model || report.requestedEffort !== route.reasoningEffort || report.returnedEffort !== route.reasoningEffort || report.protocol !== route.adapter || report.authorityMode !== mode) {
    final = {...dispatching, status: "blocked", blocker: {classification: "repair-route-mismatch", message: "repair report model, effort, protocol, or authority mode differs from current policy", recordedAt: now.toISOString()}};
  } else {
    const protectedReview = pathReview.protectedPaths.length > 0;
    final = {...dispatching, status: protectedReview ? "awaiting-director-review" : "awaiting-engine-release", workerReport: isolatedReportPath.replaceAll("\\", "/"), reportSha256: sha(fs.readFileSync(isolatedReportPath)), completedAt: now.toISOString(), isolatedWorktree: worktreeRoot, reviewEvidence: {changedPaths: actualChangedPaths, changedFiles: changedFileEvidence(worktreeRoot, actualChangedPaths), protectedPaths: pathReview.protectedPaths, diffSha256: sha(git(worktreeRoot, ["diff", "--binary", "HEAD"]))}, retry: {...(queue.retry || {}), status: "waiting-for-new-engine-release", maxAttempts: 1, attempted: false}};
  }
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
