#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {resolveEngineRoot} from "./lib/env.mjs";
import {readRepairQueue, REPAIR_QUEUE_ROOT, resolveAutomaticRepairRoute, validateRepairReport} from "./lib/automatic_repair.mjs";
import {computeEngineTreeHash, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {cleanupAutomaticRepairWorktree, dispatchAutomaticRepair} from "./lib/auto_repair_dispatch.mjs";

const MARKER = ".tmp/codex_quota_exhausted_until";
const LOCK = "build/runtime/automatic_repair_runner.lock";
const nowIso = now => now.toISOString();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const normalize = value => String(value || "").replaceAll("\\", "/");
export function readJson(file, fallback = null, {missingAllowed = false} = {}) { // W541 DECISIONS: missing/malformed repair state cannot become an absent/default decision.
  if (!fs.existsSync(file)) { if (missingAllowed) return fallback; const error = new Error(`automatic repair JSON input missing: ${file}`); error.code = "AUTO_REPAIR_JSON_MISSING"; throw error; }
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (cause) { const error = new Error(`automatic repair JSON input invalid: ${file}: ${cause?.message || cause}`); error.code = "AUTO_REPAIR_JSON_INVALID"; throw error; }
}
function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}
function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim(), error: result.error || null};
}
function routeFor(root, nowMs) {
  const file = path.join(root, MARKER);
  let until = NaN;
  try { until = Date.parse(fs.readFileSync(file, "utf8").trim()); } catch {}
  return resolveAutomaticRepairRoute(root, {quotaLive: Number.isFinite(until) && until > nowMs});
}
function quotaMarkerIsLive(root, nowMs = Date.now()) {
  let until = NaN;
  try { until = Date.parse(fs.readFileSync(path.join(root, MARKER), "utf8").trim()); } catch {}
  return Number.isFinite(until) && until > nowMs;
}
function tryLock(root, token, now) {
  const file = path.join(root, LOCK);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  try {
    fs.mkdirSync(file);
    writeJsonAtomic(path.join(file, "owner.json"), {schemaVersion: 1, token, pid: process.pid, acquiredAt: nowIso(now), heartbeatAt: nowIso(now)});
    return {file, token};
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const owner = readJson(path.join(file, "owner.json"), null, {missingAllowed:true});
    if (!owner || !Number.isInteger(owner.pid) || owner.pid <= 0) return {ok: false, status: "locked", reason: "existing repair lock has no valid owner record"};
    let alive = true;
    try { process.kill(owner.pid, 0); } catch (probe) { alive = probe?.code !== "ESRCH"; }
    if (alive) return {ok: false, status: "locked", owner: {pid: owner.pid, acquiredAt: owner.acquiredAt}};
    return {ok: false, status: "locked", reason: "repair lock owner is not provably stale; manual reconciliation required", owner: {pid: owner.pid, acquiredAt: owner.acquiredAt}};
  }
}
function releaseLock(lock) {
  if (!lock?.file) return;
  const owner = readJson(path.join(lock.file, "owner.json"), null, {missingAllowed:true});
  if (owner?.token !== lock.token) return;
  try { fs.unlinkSync(path.join(lock.file, "owner.json")); } catch {}
  try { fs.rmdirSync(lock.file); } catch {}
}
function outcome(queue, status, fields, {root, now}) {
  const at = nowIso(now);
  const updated = {...queue, ...fields, status, lastOutcome: {status, at, ...fields}, outcomeHistory: [...(queue.outcomeHistory || []), {status, at, ...fields}]};
  writeJsonAtomic(path.join(root, `${REPAIR_QUEUE_ROOT}/${queue.repairId}.json`), updated);
  return updated;
}
function saveValidatedReport(root, queue, sourcePath, expectedHash) {
  const relative = queue.reportPath;
  const target = path.resolve(root, relative);
  if (!relative || !target.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("repair report destination escaped the engine root");
  const bytes = fs.readFileSync(sourcePath);
  if (sha(Buffer.from(bytes)) !== expectedHash) throw new Error("serialized repair report hash does not match the validated lane report");
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  fs.renameSync(temp, target);
  return {path: relative, sha256: expectedHash};
}
function parseGitPaths(raw) { return String(raw || "").split("\0").filter(Boolean).map(normalize).sort(); }
function reportSha(file) { return sha(fs.readFileSync(file)); }
function validEngineChangePath(root, relative, {mustExist = true} = {}) {
  const value = normalize(relative), absolute = path.resolve(root, value);
  if (!value || path.isAbsolute(value) || value.split("/").includes("..") || !absolute.startsWith(`${path.resolve(root)}${path.sep}`) || !isEngineOwnedPath(value, root)) return false;
  let cursor = absolute;
  while (cursor !== path.resolve(root) && cursor.startsWith(`${path.resolve(root)}${path.sep}`)) {
    try { if (fs.lstatSync(cursor).isSymbolicLink()) return false; }
    catch (error) { // W541-declared: DECISIONS row Hardwired behaviour; unverifiable path is ineligible.
      if (error?.code !== "ENOENT") return false;
    }
    cursor = path.dirname(cursor);
  }
  if (!mustExist) return true;
  try { return fs.statSync(absolute).isFile(); } catch { // W541-declared: DECISIONS row Hardwired behaviour; unverifiable path is ineligible.
    return false;
  }
}
function validateLaneResult(root, queue, dispatched, {nowMs = Date.now(), route} = {}) {
  const laneRoot = typeof dispatched.isolatedWorktree === "string" ? path.resolve(dispatched.isolatedWorktree) : null;
  const reportPath = typeof dispatched.workerReport === "string" ? path.resolve(dispatched.workerReport) : null;
  const expectedReport = laneRoot ? path.resolve(laneRoot, queue.reportPath) : null;
  if (!laneRoot || !laneRoot.startsWith(`${path.resolve(root)}${path.sep}`) || path.relative(root, laneRoot).split(path.sep)[0] !== ".worktrees" || !reportPath || reportPath !== expectedReport || !reportPath.startsWith(`${laneRoot}${path.sep}`) || !fs.existsSync(reportPath)) return {ok: false, reason: "repair report or isolated worktree is missing or outside the engine-local repair lane root"};
  if (dispatched.reportSha256 && dispatched.reportSha256 !== reportSha(reportPath)) return {ok: false, reason: "repair report hash differs from the dispatch checkpoint"};
  const report = readJson(reportPath);
  const check = validateRepairReport(report, route || {});
  if (!check.ok) return {ok: false, reason: check.reason};
  const actualAdapter = dispatched.dispatch?.actualAdapter || dispatched.dispatch?.adapter;
  if (report.sourceRevision !== queue.sourceRevision || report.requestedModel !== route?.model || report.returnedModel !== route?.model || report.requestedEffort !== route?.reasoningEffort || report.returnedEffort !== route?.reasoningEffort || report.maxOutputTokens !== route?.maxOutputTokens || !["codex-subscription", "agent-space"].includes(report.protocol) || report.protocol !== actualAdapter || report.authorityMode !== dispatched.dispatch?.authorityMode) return {ok: false, reason: "repair report route or source identity differs from the dispatched order"};
  if (report.completionStatus !== "completed" || report.unresolvedBlockers.length || report.changedPaths.length === 0) return {ok: false, reason: "repair report does not claim a clean non-empty source completion"};
  if (actualAdapter === "agent-space" && !quotaMarkerIsLive(root, nowMs)) return {ok: false, reason: "Agent.Space repair output has no current shared Codex quota exhaustion marker"};
  const sourceFiles = Array.isArray(queue.sourceFileEvidence) ? new Map(queue.sourceFileEvidence.filter(row => row && typeof row.path === "string").map(row => [normalize(row.path), row.sha256])) : null;
  const allowedPolicyPaths = [...fs.readFileSync(path.join(root, queue.orderPath), "utf8").matchAll(/^\s*-\s*`((?:build\/config|build\/schemas)\/[^`]+)`\s*$/gm)].map(match => match[1]);
  for (const raw of report.changedPaths) {
    const relative = normalize(raw);
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) return {ok: false, reason: `repair report names an unsafe path: ${raw}`};
    if (!validEngineChangePath(laneRoot, relative, {mustExist: false}) || !fs.existsSync(path.resolve(laneRoot, relative)) && !sourceFiles?.has(relative)) return {ok: false, reason: `repair report names a channel-owned, runtime, symlink, or unknown path: ${relative}`};
    if ((/^(?:build\/config|build\/schemas)\//.test(relative) || /policy|threshold|rights|creative/i.test(relative)) && !allowedPolicyPaths.includes(relative)) return {ok: false, reason: `repair order does not name changed policy path: ${relative}`};
  }
  return {ok: true, report, reportPath, reportSha256: reportSha(reportPath)};
}
function createBranchCheckout(root, repairId, baseHead) {
  const branchName = `auto-repair/${repairId}`;
  const worktreesRoot = path.join(path.resolve(root), ".worktrees");
  fs.mkdirSync(worktreesRoot, {recursive: true});
  if (fs.lstatSync(worktreesRoot).isSymbolicLink() || !fs.statSync(worktreesRoot).isDirectory()) throw new Error("repair branch worktrees directory is not a real engine-local directory");
  const tempRoot = fs.mkdtempSync(path.join(worktreesRoot, "automatic-repair-release-"));
  const checkoutRoot = path.join(tempRoot, "checkout");
  const links = [];
  const checkout = {branchName, checkoutRoot, tempRoot, links};
  try {
    git(root, ["worktree", "add", "-b", branchName, checkoutRoot, baseHead]);
    const pairs = [["node_modules", "node_modules"], ["build/runtime/tools", "build/runtime/tools"], ["build/runtime/bin", "build/runtime/bin"], ["build/runtime/venv-cv", "build/runtime/venv-cv"]];
    fs.mkdirSync(path.join(checkoutRoot, "build/runtime"), {recursive: true});
    for (const [relative, destination] of pairs) {
      const source = path.join(root, relative), target = path.join(checkoutRoot, destination);
      if (!fs.existsSync(source) || fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), {recursive: true});
      if (process.platform === "win32") {
        const linked = spawnSync("powershell.exe", ["-NoProfile", "-Command", `New-Item -ItemType Junction -Path $args[0] -Target $args[1] | Out-Null`, target, source], {encoding: "utf8", windowsHide: true, shell: false});
        if (linked.error || linked.status !== 0) throw new Error(`could not link release worktree runtime ${relative}`);
      } else fs.symlinkSync(source, target, "dir");
      links.push(target);
    }
    return checkout;
  } catch (error) {
    cleanupCheckout(root, checkout);
    if (fs.existsSync(tempRoot)) { try { fs.rmdirSync(tempRoot); } catch {} }
    throw error;
  }
}
function cleanupCheckout(root, checkout) {
  if (!checkout) return;
  for (const link of [...(checkout.links || [])].reverse()) {
    if (!fs.existsSync(link)) continue;
    if (process.platform === "win32") {
      const removed = spawnSync("powershell.exe", ["-NoProfile", "-Command", `Remove-Item -LiteralPath $args[0] -Force`, link], {encoding: "utf8", windowsHide: true, shell: false});
      if (removed.error || removed.status !== 0) return;
    } else fs.unlinkSync(link);
  }
  const removed = git(root, ["worktree", "remove", "--force", checkout.checkoutRoot], {allowFailure: true});
  if (removed.status !== 0) return;
  git(root, ["worktree", "prune"], {allowFailure: true});
  git(root, ["branch", "-D", checkout.branchName], {allowFailure: true});
  try { fs.rmdirSync(checkout.tempRoot); } catch {}
}

export function runAutomaticRepairPass({root = process.cwd(), now = new Date(), dispatch = dispatchAutomaticRepair, spawn = spawnSync, runPreship = null, ship = null, requireCapability = undefined, maxRepairs = Infinity} = {}) {
  const projectRoot = path.resolve(root), engineRoot = resolveEngineRoot(projectRoot);
  const liveHead = git(engineRoot, ["rev-parse", "HEAD"]).stdout;
  const engineBranch = git(engineRoot, ["branch", "--show-current"]).stdout;
  if (!engineBranch) return {status: "blocked", reason: "engine repair shipping requires a named engine branch; detached checkouts cannot receive an automatic fast-forward"};
  const lock = tryLock(engineRoot, crypto.randomUUID(), now);
  if (lock.ok === false) return lock;
  let processed = 0;
  const outcomes = [];
  try {
    for (const queue of readRepairQueue(engineRoot).filter(row => row.status === "pending")) {
      if (git(engineRoot, ["rev-parse", "HEAD"]).stdout !== liveHead) return {status: outcomes.at(-1)?.status || "idle", processed, outcomes};
      if (!/^repair-ep\d{3}-s\d{2}-[a-f0-9]{16}$/i.test(String(queue.repairId || ""))) {
        outcome(queue, "report-invalid", {blocker: {kind: "repair-id-invalid", reason: "repair queue id is not canonical", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId || null, status: "report-invalid", reason: "repair id is not canonical"});
        return {status: "report-invalid", processed, outcomes};
      }
      const slug = String(queue.channelSlug || "");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) {
        outcome(queue, "report-invalid", {blocker: {kind: "repair-channel-invalid", reason: "queued repair has no valid channel slug", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "queued repair has no valid channel slug"});
        return {status: "report-invalid", processed, outcomes};
      }
      const budget = Math.min(Number.isFinite(Number(queue.maxRepairs)) ? Number(queue.maxRepairs) : 0, Number.isFinite(Number(maxRepairs)) ? Number(maxRepairs) : Infinity);
      if (!Number.isInteger(queue.repairNumber) || queue.repairNumber < 1 || queue.repairNumber > budget) {
        outcome(queue, "report-invalid", {blocker: {kind: "repair-bound-exhausted", reason: "repair number exceeds the recorded maximum", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "repair number exceeds maxRepairs"});
        return {status: "report-invalid", processed, outcomes};
      }
      if (queue.sourceRevision !== liveHead || git(engineRoot, ["rev-parse", "HEAD"]).stdout !== liveHead) {
        outcome(queue, "report-invalid", {blocker: {kind: "repair-source-stale", reason: "repair source revision does not match the current engine head", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "stale source revision"});
        return {status: "report-invalid", processed, outcomes};
      }
      const dispatchRoute = routeFor(engineRoot, now.getTime());
      let dispatched;
      try {
        dispatched = dispatch({root: engineRoot, repairId: queue.repairId, spawn, requireCapability, head: liveHead, now, route: dispatchRoute});
      } catch (error) {
        const current = readJson(path.join(engineRoot, `${REPAIR_QUEUE_ROOT}/${queue.repairId}.json`), queue);
        outcome(current, "report-invalid", {blocker: {kind: "repair-dispatch-failed", reason: String(error.message || error).slice(0, 1200), recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: String(error.message || error)});
        processed += 1;
        return {status: "report-invalid", processed, outcomes};
      }
      processed += 1;
      let dispatchRecord = readJson(path.join(engineRoot, `${REPAIR_QUEUE_ROOT}/${queue.repairId}.json`), queue);
      if (dispatched.status === "report-invalid" || dispatched.status !== "awaiting-engine-release") {
        outcomes.push({repairId: queue.repairId, status: dispatchRecord.status, blocker: dispatchRecord.blocker || null});
        return {status: dispatchRecord.status || dispatched.status, processed, outcomes};
      }
      if (dispatchRecord.protectedPaths?.length || dispatched.protectedPaths?.length) {
        outcome(dispatchRecord, "awaiting-director-review", {blocker: {kind: "protected-repair-requires-director-review", reason: "repair lane changed hardcoded protected gate files", paths: dispatchRecord.protectedPaths || dispatched.protectedPaths, recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "awaiting-director-review"});
        cleanupAutomaticRepairWorktree(engineRoot, dispatchRecord.isolatedWorktree);
        return {status: "awaiting-director-review", processed, outcomes};
      }
      const valid = validateLaneResult(engineRoot, queue, dispatchRecord, {nowMs: now.getTime(), route: dispatchRoute});
      if (!valid.ok) {
        outcome(dispatchRecord, "report-invalid", {blocker: {kind: "repair-report-invalid", reason: valid.reason, recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: valid.reason});
        cleanupAutomaticRepairWorktree(engineRoot, dispatchRecord.isolatedWorktree);
        return {status: "report-invalid", processed, outcomes};
      }
      const laneRoot = dispatchRecord.isolatedWorktree;
      if (!laneRoot || !path.isAbsolute(laneRoot) || !fs.existsSync(path.join(laneRoot, ".git"))) {
        outcome(dispatchRecord, "report-invalid", {blocker: {kind: "repair-worktree-invalid", reason: "isolated lane worktree evidence is missing", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "isolated lane worktree evidence is missing"});
        return {status: "report-invalid", processed, outcomes};
      }
      const repairArtifacts = new Set([queue.orderPath, queue.reportPath, queue.logPath, ".codex/control-packet.json"].map(normalize));
      const actualPaths = parseGitPaths(git(laneRoot, ["diff", "--name-only", "-z", "HEAD"]).stdout).filter(relative => !repairArtifacts.has(relative));
      const untracked = parseGitPaths(git(laneRoot, ["ls-files", "--others", "--exclude-standard", "-z"]).stdout).filter(relative => !repairArtifacts.has(relative));
      const actual = [...new Set([...actualPaths, ...untracked])].sort();
      if (!actual.length || JSON.stringify(actual) !== JSON.stringify([...new Set(valid.report.changedPaths.map(normalize))].sort())) {
        outcome(dispatchRecord, "report-invalid", {blocker: {kind: "repair-diff-mismatch", reason: "report paths do not exactly match a non-empty isolated worktree diff", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "report/diff mismatch or empty diff"});
        cleanupAutomaticRepairWorktree(engineRoot, laneRoot);
        return {status: "report-invalid", processed, outcomes};
      }
      const unsafe = actual.find(relative => !validEngineChangePath(laneRoot, relative, {mustExist: false}));
      if (unsafe) {
        outcome(dispatchRecord, "report-invalid", {blocker: {kind: "repair-path-invalid", reason: `repair diff includes a non-engine, symlink, missing, or non-file path: ${unsafe}`, recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "repair diff contains an unsafe path"});
        cleanupAutomaticRepairWorktree(engineRoot, laneRoot);
        return {status: "report-invalid", processed, outcomes};
      }
      const sourceFileRows = new Map((queue.sourceFileEvidence || []).filter(row => row && typeof row.path === "string").map(row => [normalize(row.path), row]));
      const actualChanges = actual.filter(relative => {
        const source = path.resolve(laneRoot, relative), baseline = sourceFileRows.get(relative);
        if (!baseline) return true;
        let currentHash = null;
        try { currentHash = sha(fs.readFileSync(source)); } catch {}
        return currentHash !== baseline.sha256;
      });
      if (JSON.stringify(actualChanges) !== JSON.stringify([...new Set(valid.report.changedPaths.map(normalize))].sort())) {
        outcome(dispatchRecord, "report-invalid", {blocker: {kind: "repair-diff-mismatch", reason: "repair report must list exactly the non-empty file-content changes against its bound source evidence", recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "report-invalid", reason: "report paths differ from hash-bound source changes"});
        cleanupAutomaticRepairWorktree(engineRoot, laneRoot);
        return {status: "report-invalid", processed, outcomes};
      }
      let checkout, engineAdvanced = false, branchCommit = null, candidateEngineTreeHash = null;
      try {
        checkout = createBranchCheckout(engineRoot, queue.repairId, liveHead);
        const patchFile = path.join(checkout.tempRoot, `repair-${crypto.randomUUID()}.patch`);
        try {
          const patchResult = spawn("git", ["diff", "--binary", "HEAD", "--", ...actual.filter(relative => actualPaths.includes(relative))], {cwd: laneRoot, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
          if (patchResult.error || patchResult.status !== 0) throw new Error("could not extract the isolated repair diff");
          const bytes = Buffer.isBuffer(patchResult.stdout) ? patchResult.stdout : Buffer.from(patchResult.stdout || "");
          if (!bytes.length && untracked.length === 0) throw new Error("repair lane produced an empty diff");
          if (bytes.length) {
            fs.writeFileSync(patchFile, bytes, {flag: "wx"});
            git(checkout.checkoutRoot, ["apply", "--index", patchFile]);
          }
        } finally { try { fs.unlinkSync(patchFile); } catch {} }
        for (const relative of [...actual].filter(value => !untracked.includes(value))) {
          const source = path.resolve(laneRoot, relative), target = path.resolve(checkout.checkoutRoot, relative);
          if (!source.startsWith(`${path.resolve(laneRoot)}${path.sep}`) || !target.startsWith(`${path.resolve(checkout.checkoutRoot)}${path.sep}`)) throw new Error(`untracked repair path escaped its checkout: ${relative}`);
          if (!validEngineChangePath(laneRoot, relative, {mustExist: false}) || /^(?:\.codex|\.agents|build\/runtime|plan)\//.test(relative)) throw new Error(`repair worker produced a non-engine path: ${relative}`);
          if (fs.existsSync(source)) {
            const baseline = sourceFileRows.get(relative);
            if (baseline?.sha256 === sha(fs.readFileSync(source))) continue;
            fs.mkdirSync(path.dirname(target), {recursive: true});
            fs.copyFileSync(source, target);
          } else if (!untracked.includes(relative)) {
            fs.rmSync(target, {force: true});
          }
          git(checkout.checkoutRoot, ["add", "-A", "--", relative]);
        }
        for (const relative of untracked) {
          const source = path.resolve(laneRoot, relative), target = path.resolve(checkout.checkoutRoot, relative);
          if (!source.startsWith(`${path.resolve(laneRoot)}${path.sep}`) || !target.startsWith(`${path.resolve(checkout.checkoutRoot)}${path.sep}`) || !validEngineChangePath(laneRoot, relative)) throw new Error(`repair worker produced a non-engine untracked path: ${relative}`);
          fs.mkdirSync(path.dirname(target), {recursive: true});
          fs.copyFileSync(source, target);
          git(checkout.checkoutRoot, ["add", "--", relative]);
        }
        git(checkout.checkoutRoot, ["config", "user.name", "Automatic repair lane"]);
        git(checkout.checkoutRoot, ["config", "user.email", "auto-repair@localhost.invalid"]);
        branchCommit = git(checkout.checkoutRoot, ["commit", "-m", `auto-repair: ${queue.repairId}`]).stdout;
        if (!branchCommit) throw new Error("repair lane diff did not produce a commit");
        let preship;
        try {
          preship = runPreship
            ? runPreship({root: checkout.checkoutRoot, branch: checkout.branchName, sourceHead: liveHead, repairId: queue.repairId, preshipRoot: checkout.checkoutRoot, env: {...process.env, PRESHIP_ROOT: checkout.checkoutRoot}})
            : spawn("bash", [path.join(checkout.checkoutRoot, "plan/tools/preship_check.sh")], {cwd: checkout.checkoutRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, PRESHIP_ROOT: checkout.checkoutRoot}});
        } catch (error) { preship = {status: 1, stderr: String(error.message || error)}; }
        const preshipOk = preship?.ok === true || preship?.status === 0;
        if (!preshipOk) {
          const reason = String(preship?.error || preship?.stderr || preship?.stdout || "preship check failed").slice(-1400);
          outcome(dispatchRecord, "preship-failed", {repairCommit: git(checkout.checkoutRoot, ["rev-parse", "HEAD"]).stdout, repairBranch: checkout.branchName, reportSha256: valid.reportSha256, blocker: {kind: "repair-preship-failed", reason, recordedAt: nowIso(now)}}, {root: engineRoot, now});
          outcomes.push({repairId: queue.repairId, status: "preship-failed", reason});
          return {status: "preship-failed", processed, outcomes};
        }
        branchCommit = git(checkout.checkoutRoot, ["rev-parse", "HEAD"]).stdout;
        const candidate = git(checkout.checkoutRoot, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]).stdout.split(/\r?\n/).filter(Boolean).map(normalize).sort();
        const materializedDiffPaths = actualChanges;
        if (JSON.stringify(candidate) !== JSON.stringify(materializedDiffPaths)) throw new Error("committed repair branch paths differ from the reviewed non-empty isolated lane diff");
        for (const relative of candidate) if (!isEngineOwnedPath(relative, engineRoot)) throw new Error(`repair branch contains a non-engine path: ${relative}`);
        if (git(engineRoot, ["rev-parse", "HEAD"]).stdout !== liveHead) throw new Error("engine branch advanced while the repair was running");
        candidateEngineTreeHash = computeEngineTreeHash(checkout.checkoutRoot, "HEAD").hash;
        dispatchRecord = outcome(dispatchRecord, "preship-passed", {repairCommit: branchCommit, repairBranch: checkout.branchName, candidateEngineTreeHash, releaseStatus: "preship-passed"}, {root: engineRoot, now});
        const fastForward = spawn("git", ["merge", "--ff-only", branchCommit], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
        if (fastForward.error || fastForward.status !== 0 || git(engineRoot, ["rev-parse", "HEAD"]).stdout !== branchCommit) throw new Error(`engine branch refused the repair fast-forward: ${fastForward.stderr || fastForward.stdout || fastForward.error?.message || "unexpected resulting HEAD"}`);
        engineAdvanced = true;
        const engineTreeHash = computeEngineTreeHash(engineRoot, "HEAD").hash;
        candidateEngineTreeHash = engineTreeHash;
        const engineCommit = git(engineRoot, ["rev-parse", "HEAD"]).stdout;
        const repairReport = saveValidatedReport(engineRoot, queue, valid.reportPath, valid.reportSha256);
        dispatchRecord = outcome(dispatchRecord, "shipping", {repairReport, reportPath: repairReport.path, reportSha256: repairReport.sha256, candidateEngineTreeHash: engineTreeHash, engineCommit, releaseStatus: "preship-passed"}, {root: engineRoot, now});
        const shipResult = ship
          ? ship({root: engineRoot, slug, episode: queue.episode, engineCommit, engineTreeHash, repairId: queue.repairId})
            : spawn("bash", [path.join(engineRoot, "plan/tools/ship_release.sh"), slug, queue.episode], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, SHIP_ROOT: engineRoot}});
        if (!(shipResult?.ok === true || shipResult?.status === 0)) {
          const reason = String(shipResult?.error || shipResult?.stderr || shipResult?.stdout || "ship_release failed").slice(-1400);
          dispatchRecord = outcome(dispatchRecord, "ship-failed", {repairCommit: branchCommit, candidateEngineTreeHash: engineTreeHash, blocker: {kind: "repair-ship-failed", reason, recordedAt: nowIso(now)}}, {root: engineRoot, now});
          outcomes.push({repairId: queue.repairId, status: "ship-failed", candidateEngineTreeHash: engineTreeHash, reason});
          return {status: "ship-failed", processed, outcomes};
        }
        dispatchRecord = outcome(dispatchRecord, "shipped", {shippedEngineTreeHash: engineTreeHash, engineCommit, reportPath: repairReport.path, reportSha256: repairReport.sha256, repairReport, shippedAt: nowIso(now), releaseStatus: "ship_release_completed"}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status: "shipped", shippedEngineTreeHash: engineTreeHash, engineCommit});
        return {status: "shipped", processed, outcomes};
      } catch (error) {
        const current = readJson(path.join(engineRoot, `${REPAIR_QUEUE_ROOT}/${queue.repairId}.json`), dispatchRecord);
        const status = engineAdvanced ? "ship-failed" : "report-invalid";
        const kind = engineAdvanced ? "repair-post-fast-forward-failed" : "repair-runner-failed";
        dispatchRecord = outcome(current, status, {repairCommit: branchCommit || current.repairCommit || null, ...(candidateEngineTreeHash ? {candidateEngineTreeHash} : {}), blocker: {kind, reason: String(error.message || error).slice(0, 1200), recordedAt: nowIso(now)}}, {root: engineRoot, now});
        outcomes.push({repairId: queue.repairId, status, reason: String(error.message || error)});
        return {status, processed, outcomes};
      } finally {
        cleanupCheckout(engineRoot, checkout);
        cleanupAutomaticRepairWorktree(engineRoot, dispatchRecord.isolatedWorktree);
      }
    }
    return {status: outcomes.find(row => row.status === "report-invalid")?.status || outcomes.find(row => row.status !== "shipped")?.status || outcomes[0]?.status || "idle", processed, outcomes};
  } finally { releaseLock(lock); }
}

function main() {
  try {
    const args = process.argv.slice(2), rootIndex = args.indexOf("--root");
    const result = runAutomaticRepairPass({root: rootIndex >= 0 ? path.resolve(args[rootIndex + 1]) : process.cwd()});
    console.log(JSON.stringify(result));
    if (["report-invalid", "preship-failed", "ship-failed", "blocked"].includes(result.status)) process.exitCode = 1;
  } catch (error) { console.error(`auto_repair_runner: ${error.message}`); process.exitCode = 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
