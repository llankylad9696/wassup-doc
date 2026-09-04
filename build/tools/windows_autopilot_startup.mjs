#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

export const WINDOWS_STARTUP_CONTRACT_VERSION = 1;
export const WINDOWS_STARTUP_EVENT_LOG = "Microsoft-Windows-TaskScheduler/Operational";
export const WINDOWS_STARTUP_EVENT_LOG_OWNERSHIP = "build/runtime/host_start_eventlog_ownership.json";
export const EXPECTED_AUTOPILOT_SCRIPT = "node build/tools/stage_runner.mjs production-autopilot --next \"persistent supervisor reconciles the next job\" -- node build/tools/autopilot.mjs";
const TASK_PREFIX = "WassupDoc-Autopilot";
const SHA40 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const RELEASE_WORKSPACE_RECEIPT = path.join("build", "runtime", "release_workspace_migration.json");
const FINAL_ENGINE_AUTHORITY_PATHS = Object.freeze([
  "build/gate_manifest.json",
  "build/runtime/protected_validation_evidence.json",
]);
const REQUIRED_REPO_PATHS = [
  "package.json",
  "production/EXECUTION_MAP.json",
  "production/SUPERVISOR_POLICY.json",
  "build/tools/autopilot.mjs",
  "build/tools/windows_autopilot_watch.ps1",
  "build/tools/windows_autopilot_startup.ps1",
];

const stripDevicePrefix = value => String(value || "").replace(/^\\\\\?\\([A-Za-z]:\\)/, "$1");
const trimWindowsPath = value => path.win32.normalize(stripDevicePrefix(value)).replace(/[\\/]+$/, "");
export const sameWindowsPath = (a, b) => trimWindowsPath(a).toLowerCase() === trimWindowsPath(b).toLowerCase();
const hashBytes = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function parseJsonFile(file, {existsSync = fs.existsSync, readFileSync = fs.readFileSync} = {}) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(String(readFileSync(file, "utf8")).replace(/^\uFEFF/, "")); }
  catch { return null; }
}

/**
 * Detached exact-release worktrees are the supported deployment boundary for a migrated real
 * channel workspace.  They may register startup only when the runtime-preserving migration receipt
 * and both final-engine authority files still bind byte-for-byte to this exact HEAD.  This keeps a
 * random detached worker checkout from bypassing the canonical Build-1-only install rule.
 */
export function validateRuntimePreservingReleaseWorkspace(root, {
  head,
  existsSync = fs.existsSync,
  readFileSync = fs.readFileSync,
} = {}) {
  const exactHead = String(head || "").trim().toLowerCase();
  const failures = [];
  if (!SHA40.test(exactHead)) failures.push("release workspace exact HEAD is unavailable");
  const receiptFile = path.join(root, RELEASE_WORKSPACE_RECEIPT);
  const receipt = parseJsonFile(receiptFile, {existsSync, readFileSync});
  if (!receipt || receipt.schemaVersion !== 1 || receipt.kind !== "runtime-preserving-release-workspace-plan" || receipt.mode !== "applied")
    failures.push("runtime-preserving release workspace receipt is missing or invalid");
  if (receipt && String(receipt.releaseSha || "").toLowerCase() !== exactHead) failures.push("release workspace receipt is not bound to current exact HEAD");
  if (receipt && String(receipt.destinationHead || "").toLowerCase() !== exactHead) failures.push("release workspace destination HEAD is not exact release HEAD");
  if (receipt && receipt.sourceUnchanged !== true) failures.push("release workspace did not prove the source runtime remained unchanged");
  if (receipt && !SHA256.test(String(receipt.destinationPreservedStateDigest || ""))) failures.push("release workspace preserved-state digest is missing");
  if (receipt && receipt.finalEngineAuthority?.ready !== true) failures.push("release workspace final-engine authority was not ready at migration");

  const authority = new Map((receipt?.finalEngineAuthorityOverrides || []).map(row => [String(row?.path || "").replaceAll("\\", "/"), String(row?.sha256 || "").toLowerCase()]));
  for (const relative of FINAL_ENGINE_AUTHORITY_PATHS) {
    const file = path.join(root, ...relative.split("/"));
    const expected = authority.get(relative);
    if (!SHA256.test(expected || "") || !existsSync(file)) { failures.push(`release workspace authority binding is missing: ${relative}`); continue; }
    const bytes = readFileSync(file);
    if (hashBytes(bytes) !== expected) failures.push(`release workspace authority bytes changed after migration: ${relative}`);
  }
  const gate = parseJsonFile(path.join(root, "build", "gate_manifest.json"), {existsSync, readFileSync});
  if (!gate || String(gate.commit || "").toLowerCase() !== exactHead) failures.push("release workspace gate manifest is not pinned to current exact HEAD");
  const validation = parseJsonFile(path.join(root, "build", "runtime", "protected_validation_evidence.json"), {existsSync, readFileSync});
  if (!validation || validation.status !== "passed" || String(validation.commit || "").toLowerCase() !== exactHead)
    failures.push("release workspace protected validation is not passed on current exact HEAD");
  const suites = Array.isArray(validation?.suites) ? validation.suites : [];
  for (const mode of ["critical", "all", "stress"]) {
    const row = suites.find(item => item?.mode === mode);
    if (!row || row.status !== "passed" || Number(row.failed || 0) !== 0) failures.push(`release workspace protected ${mode} validation is not passed`);
  }
  return {ok: failures.length === 0, kind: failures.length ? null : "runtime-preserving-release", failures, receipt};
}

export function classifyWindowsAutopilotWorkspaceAuthority(root, {
  branch,
  head,
  existsSync = fs.existsSync,
  readFileSync = fs.readFileSync,
} = {}) {
  if (branch === "Build-1") return {ok:true, kind:"canonical-build1", failures:[]};
  if (branch) return {ok:false, kind:null, failures:[`startup installation is allowed only from canonical Build-1 or an exact runtime-preserving release workspace; current branch is ${branch}`]};
  return validateRuntimePreservingReleaseWorkspace(root, {head, existsSync, readFileSync});
}

export function assertSafeWindowsWorkspacePath(value) {
  const raw = String(value || "");
  if (!raw || /[\0\r\n"]/.test(raw)) throw new Error("workspace path is empty or contains unsafe characters");
  if (/^(?:\\\\|\\\\\?\\UNC\\)/i.test(raw)) throw new Error("workspace must be on a local Windows drive; UNC/network workspaces are refused");
  const resolved = path.win32.resolve(raw);
  if (!/^[A-Za-z]:\\/.test(resolved)) throw new Error("workspace must be an absolute local Windows drive path");
  if (/^[A-Za-z]:\\?$/.test(resolved)) throw new Error("drive roots are not valid autonomous workspaces");
  return resolved;
}

function defaultGit(root, args) {
  const result = spawnSync("git", ["-c", `safe.directory=${root}`, "-C", root, ...args], {encoding:"utf8", windowsHide:true, shell:false});
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed while validating startup workspace: ${String(result.stderr || result.stdout || result.error?.message || result.status).trim()}`);
  return String(result.stdout || "").trim();
}

function realFile(file, {existsSync = fs.existsSync, statSync = fs.statSync, realpathSync = fs.realpathSync.native} = {}) {
  if (!path.win32.isAbsolute(file) || !existsSync(file) || !statSync(file).isFile()) throw new Error(`required executable/file is missing: ${file}`);
  return stripDevicePrefix(realpathSync(file));
}

export function validateWindowsAutopilotWorkspace(root, {
  platform = process.platform,
  operation = "status",
  existsSync = fs.existsSync,
  readFileSync = fs.readFileSync,
  realpathSync = fs.realpathSync.native,
  git = defaultGit,
} = {}) {
  if (platform !== "win32") throw new Error("Windows autopilot startup registration is supported only on win32");
  const requested = assertSafeWindowsWorkspacePath(root);
  if (!existsSync(requested)) throw new Error(`workspace does not exist: ${requested}`);
  const canonical = stripDevicePrefix(realpathSync(requested));
  if (!sameWindowsPath(requested, canonical)) throw new Error("workspace path resolves through a symlink/junction or foreign filesystem location; registration is refused");
  for (const rel of REQUIRED_REPO_PATHS) {
    const file = path.join(canonical, rel);
    if (!existsSync(file)) throw new Error(`workspace is not a complete Wassup Doc checkout; missing ${rel}`);
  }
  let pkg;
  try { pkg = JSON.parse(readFileSync(path.join(canonical, "package.json"), "utf8")); }
  catch (error) { throw new Error(`workspace package.json is unreadable: ${error.message}`); }
  if (pkg?.name !== "wassup-doc" || pkg?.scripts?.autopilot !== EXPECTED_AUTOPILOT_SCRIPT)
    throw new Error("workspace package.json does not expose the canonical Wassup Doc autopilot contract");
  const top = stripDevicePrefix(git(canonical, ["rev-parse", "--show-toplevel"]));
  if (!sameWindowsPath(top, canonical)) throw new Error("workspace is not the Git top-level for this checkout");
  if (operation === "install") {
    let branch = null;
    try { branch = git(canonical, ["symbolic-ref", "--short", "HEAD"]); } catch { /* detached release worktree */ }
    const head = git(canonical, ["rev-parse", "HEAD"]);
    const authority = classifyWindowsAutopilotWorkspaceAuthority(canonical, {branch, head, existsSync, readFileSync});
    if (!authority.ok) throw new Error(authority.failures.join("; "));
  }
  return canonical;
}

export function workspaceStartupId(workspace) {
  return crypto.createHash("sha256").update(trimWindowsPath(workspace).toLowerCase(), "utf8").digest("hex");
}

export function resolveWindowsStartupRuntime(workspace, {
  platform = process.platform,
  execPath = process.execPath,
  env = process.env,
  existsSync = fs.existsSync,
  statSync = fs.statSync,
  realpathSync = fs.realpathSync.native,
} = {}) {
  if (platform !== "win32") throw new Error("Windows autopilot startup runtime resolution is supported only on win32");
  const nodePath = realFile(assertSafeWindowsWorkspacePath(execPath), {existsSync, statSync, realpathSync});
  if (path.win32.basename(nodePath).toLowerCase() !== "node.exe") throw new Error(`current Node executable is not node.exe: ${nodePath}`);
  const nodeDir = path.win32.dirname(nodePath);
  const npmCandidates = [env.WASSUPDOC_NPM_CMD, path.win32.join(nodeDir, "npm.cmd")].filter(Boolean);
  let npmPath = null;
  for (const candidate of npmCandidates) {
    try {
      const resolved = realFile(assertSafeWindowsWorkspacePath(candidate), {existsSync, statSync, realpathSync});
      if (path.win32.basename(resolved).toLowerCase() === "npm.cmd" && sameWindowsPath(path.win32.dirname(resolved), nodeDir)) { npmPath = resolved; break; }
    } catch { /* try the next explicit candidate */ }
  }
  if (!npmPath) throw new Error("npm.cmd could not be resolved beside the active node.exe; refusing PATH-dependent startup registration");
  const systemRoot = String(env.SystemRoot || env.WINDIR || "");
  if (!/^[A-Za-z]:\\/.test(systemRoot)) throw new Error("SystemRoot/WINDIR is unavailable; cannot resolve Windows PowerShell explicitly");
  const powershellPath = realFile(path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), {existsSync, statSync, realpathSync});
  const launcherPath = realFile(path.win32.join(workspace, "build", "tools", "windows_autopilot_watch.ps1"), {existsSync, statSync, realpathSync});
  const helperPath = realFile(path.win32.join(workspace, "build", "tools", "windows_autopilot_startup.ps1"), {existsSync, statSync, realpathSync});
  if (!sameWindowsPath(path.win32.dirname(path.win32.dirname(path.win32.dirname(launcherPath))), workspace)) {
    throw new Error("startup launcher resolved outside the validated workspace");
  }
  return {nodePath, npmPath, powershellPath, launcherPath, helperPath};
}

const quoted = value => {
  const text = String(value);
  if (/[\0\r\n"]/.test(text)) throw new Error("scheduled-task argument contains unsafe characters");
  return `"${text}"`;
};

export function buildWindowsStartupSpec({workspace, runtime}) {
  const workspaceId = workspaceStartupId(workspace);
  const taskName = `${TASK_PREFIX}-${workspaceId.slice(0, 16)}`;
  const description = `Wassup Doc repo-owned autopilot startup v${WINDOWS_STARTUP_CONTRACT_VERSION}; workspaceId=${workspaceId}; workspace=${workspace}`;
  const actionArguments = [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
    "-File", quoted(runtime.launcherPath),
    "-Workspace", quoted(workspace),
    "-NodePath", quoted(runtime.nodePath),
    "-NpmPath", quoted(runtime.npmPath),
    "-WorkspaceId", quoted(workspaceId),
  ].join(" ");
  return {
    schemaVersion: WINDOWS_STARTUP_CONTRACT_VERSION,
    taskName,
    description,
    workspace,
    workspaceId,
    runtime,
    action: {execute: runtime.powershellPath, arguments: actionArguments, workingDirectory: workspace},
    trigger: {kind:"AtLogOn", userScoped:true},
    principal: {logonType:"Interactive", runLevel:"Limited"},
    settings: {multipleInstances:"IgnoreNew", startWhenAvailable:true, executionTimeLimit:"PT0S", disallowStartIfOnBatteries:false, stopIfGoingOnBatteries:false},
  };
}

export function classifyStartupTaskSnapshot(spec, snapshot) {
  if (!snapshot?.installed) return {installed:false, owned:false, healthy:false, drift:[]};
  const drift = [];
  const owned = snapshot.description === spec.description;
  if (!owned) drift.push("description/ownership");
  if (!sameWindowsPath(snapshot?.action?.execute || "", spec.action.execute)) drift.push("action.execute");
  if (snapshot?.action?.arguments !== spec.action.arguments) drift.push("action.arguments");
  if (!sameWindowsPath(snapshot?.action?.workingDirectory || "", spec.workspace)) drift.push("action.workingDirectory");
  if (snapshot?.trigger?.kind !== "AtLogOn" || snapshot?.trigger?.userScoped !== true) drift.push("trigger");
  if (snapshot?.principal?.logonType !== "Interactive" || snapshot?.principal?.runLevel !== "Limited" || snapshot?.principal?.currentUser !== true) drift.push("principal");
  if (snapshot?.settings?.multipleInstances !== "IgnoreNew" || snapshot?.settings?.startWhenAvailable !== true || snapshot?.settings?.executionTimeLimit !== "PT0S" || snapshot?.settings?.disallowStartIfOnBatteries !== false || snapshot?.settings?.stopIfGoingOnBatteries !== false) drift.push("settings");
  if (snapshot?.eventLog?.name !== WINDOWS_STARTUP_EVENT_LOG || snapshot?.eventLog?.available !== true || snapshot?.eventLog?.enabled !== true || snapshot?.eventLog?.ownershipValid === false) drift.push("eventLog");
  return {installed:true, owned, healthy:owned && drift.length === 0, drift};
}

export function schedulerInvocation(spec, operation) {
  if (!new Set(["install", "status", "uninstall"]).has(operation)) throw new Error("startup operation must be install, status, or uninstall");
  return {
    executable: spec.runtime.powershellPath,
    args: [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", spec.runtime.helperPath,
      "-Operation", operation,
      "-TaskName", spec.taskName,
      "-Description", spec.description,
      "-Workspace", spec.workspace,
      "-WorkspaceId", spec.workspaceId,
      "-LauncherPath", spec.runtime.launcherPath,
      "-NodePath", spec.runtime.nodePath,
      "-NpmPath", spec.runtime.npmPath,
      "-PowerShellPath", spec.runtime.powershellPath,
      "-ExpectedActionArguments", spec.action.arguments,
    ],
  };
}

export function runWindowsStartupOperation({operation, workspace = process.cwd(), platform = process.platform, env = process.env, spawn = spawnSync} = {}) {
  const canonical = validateWindowsAutopilotWorkspace(workspace, {platform, operation});
  const runtime = resolveWindowsStartupRuntime(canonical, {platform, env});
  const spec = buildWindowsStartupSpec({workspace:canonical, runtime});
  const invocation = schedulerInvocation(spec, operation);
  const child = spawn(invocation.executable, invocation.args, {cwd:canonical, encoding:"utf8", windowsHide:true, shell:false, env:{...env}});
  if (child.status !== 0) throw new Error(`Windows startup ${operation} failed: ${String(child.stderr || child.stdout || child.error?.message || child.status).trim().slice(0, 3000)}`);
  let scheduler;
  try { scheduler = JSON.parse(String(child.stdout || "").trim()); }
  catch { throw new Error(`Windows startup ${operation} returned malformed scheduler status`); }
  return {schemaVersion:WINDOWS_STARTUP_CONTRACT_VERSION, operation, workspace:canonical, taskName:spec.taskName, scheduler};
}

function parseCli(argv) {
  const operation = argv[0];
  if (!new Set(["install", "status", "uninstall"]).has(operation)) throw new Error("usage: node build/tools/windows_autopilot_startup.mjs install|status|uninstall [--workspace <absolute-Build-1-path>]");
  const index = argv.indexOf("--workspace");
  if (index >= 0 && !argv[index + 1]) throw new Error("--workspace requires a path");
  return {operation, workspace:index >= 0 ? argv[index + 1] : process.cwd()};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(runWindowsStartupOperation(parseCli(process.argv.slice(2))), null, 2)); }
  catch (error) { console.error(error.message || error); process.exitCode = 1; }
}
