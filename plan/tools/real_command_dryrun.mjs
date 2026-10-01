#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {spawnSync as nodeSpawnSync} from "node:child_process";
import {createNpmPackageLauncher} from "../../build/tools/lib/autopilot_supervisor.mjs";
import {episodeFrom} from "../../build/tools/lib/stage_journal.mjs";
import {invocationFor} from "../../build/tools/lib/recovery_resolver.mjs";
import {redactPersistedSecrets,redactSecretText} from "../../build/tools/lib/secret_redaction.mjs";
import {W194_DRYRUN_MARKER, W194_DRYRUN_ORDER_ID} from "../../build/tools/lib/w194_dryrun_guard.mjs";
import {overlayShadowEngineSources} from "./shadow_engine_overlay.mjs";
import {auditStageArtifactProducers} from "./stage_artifact_contract.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRELOAD = path.join(ROOT, "build", "tools", "lib", "w194_real_command_preload.mjs");
const SHADOW_BASE = path.join(ROOT, ".tmp", "shadow");
const COPY_SKIP_DIRS = new Set([".git", "node_modules", ".tmp", ".codex", "secrets"]);
const SMOKE_COPY_EXTENSIONS = new Set([".mjs", ".json"]);
const MEDIA_EXTENSIONS = new Set([
  ".aac", ".aiff", ".avi", ".bmp", ".flac", ".gif", ".jpeg", ".jpg", ".m4a", ".m4v", ".mkv", ".mov", ".mp3", ".mp4", ".mpeg", ".mpg", ".ogg", ".opus", ".png", ".tif", ".tiff", ".wav", ".webm", ".webp", ".wma", ".wmv",
]);

function parseArgs(args) {
  const options = {mode: "full", stages: null, timeoutMs: 180000, smoke: false, channelRoot: null};
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === "--smoke") options.smoke = true;
    else if (value === "--stages") options.stages = args[++index] || "";
    else if (value === "--timeout-ms") options.timeoutMs = Number(args[++index]);
    else if (value.startsWith("--")) throw new Error(`unknown option: ${value}`);
    else if (!options.channelRoot) options.channelRoot = value;
    else throw new Error("only one copied-channel path is accepted");
  }
  if (options.smoke && options.channelRoot) throw new Error("--smoke creates its own disposable shadow; omit the channel path");
  if (!options.smoke && !options.channelRoot) throw new Error("usage: node plan/tools/real_command_dryrun.mjs <copied-channel> [--stages S08-S30] [--timeout-ms N] | --smoke");
  if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 900000) throw new Error("--timeout-ms must be an integer from 1000 to 900000");
  return options;
}

function inDirectory(parent, target) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  return Boolean(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function loadJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function episodeFor(root) {
  const episode = episodeFrom(root, "", process.env.EPISODE_ID || "");
  if (!/^EP\d{3}$/i.test(String(episode || ""))) throw new Error("copied channel has no valid active episode identity");
  const cursor = loadJson(path.join(root, "build", "episode_cursor.json"));
  if (cursor.episode && String(cursor.episode).toUpperCase() !== String(episode).toUpperCase()) {
    throw new Error("copied channel episode cursor and production mode disagree");
  }
  return String(episode).toUpperCase();
}

function selectStages(stages, selection) {
  if (!selection) return stages.filter(stage => /^S(?:0[89]|1[0-9]|2[0-9]|30)$/.test(stage.id));
  const ids = new Set();
  for (const part of String(selection).split(",").map(value => value.trim()).filter(Boolean)) {
    const range = part.match(/^(S\d{2})-(S\d{2})$/i);
    if (range) {
      const start = Number(range[1].slice(1)), end = Number(range[2].slice(1));
      if (start > end) throw new Error(`invalid stage range: ${part}`);
      for (let value = start; value <= end; value += 1) ids.add(`S${String(value).padStart(2, "0")}`);
    } else if (/^S\d{2}$/i.test(part)) ids.add(part.toUpperCase());
    else throw new Error(`invalid stage selector: ${part}`);
  }
  const selected = stages.filter(stage => ids.has(stage.id));
  if (selected.length !== ids.size || selected.some(stage => Number(stage.id.slice(1)) < 8)) throw new Error("stage selector includes a missing stage or a stage before S08");
  return selected;
}

function substituteEpisode(value, episode) {
  if (typeof value === "string") return value.replaceAll("EP###", episode);
  if (Array.isArray(value)) return value.map(item => substituteEpisode(item, episode));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substituteEpisode(item, episode)]));
  return value;
}

export function resolveRealCommandPlan({map, packageJson, episode, selection = null}) {
  if (!Array.isArray(map?.stages)) throw new Error("execution map stages are missing");
  const selectedStages = selectStages(map.stages, selection);
  const commands = [], skipped = [];
  for (const stage of selectedStages) {
    const workflow = stage.outerSupervisor?.workflow?.length
      ? stage.outerSupervisor.workflow
      : Number(String(stage.id).slice(1)) >= 10 && stage.persistentSupervisor?.workflow?.length
        ? stage.persistentSupervisor.workflow
        : null;
    if (workflow) {
      for (const step of workflow) {
        if (!step.packageScript) {
          skipped.push({stageId: stage.id, stepId: step.id, kind: step.kind || "author", reason: "workflow step has no package.json command; provider or creative calls are not made by this dry-run"});
          continue;
        }
        commands.push({
          stageId: stage.id,
          stepId: step.id,
          packageScript: step.packageScript,
          args: substituteEpisode(step.args || [], episode),
          env: substituteEpisode(step.env || {}, episode),
          commandSource: stage.outerSupervisor?.workflow?.length ? "EXECUTION_MAP.json outerSupervisor.workflow" : "EXECUTION_MAP.json persistentSupervisor.workflow",
        });
      }
      continue;
    }
    const invocation = invocationFor(stage, episode);
    if (!invocation) throw new Error(`${stage.id} has no supervisor-resolvable package command`);
    commands.push({stageId: stage.id, stepId: stage.id, packageScript: invocation.packageScript, args: invocation.argv, env: {}, commandSource: "autopilot recovery_resolver.invocationFor"});
  }
  for (const command of commands) {
    const definition = packageJson?.scripts?.[command.packageScript];
    if (typeof definition !== "string" || !definition.trim()) throw new Error(`${command.stageId} references missing package.json script ${command.packageScript}`);
    command.packageDefinition = definition;
  }
  return {stages: selectedStages, commands, skipped};
}

function safeEnvironment() {
  const names = new Set([
    "ALLUSERSPROFILE", "APPDATA", "COMPUTERNAME", "COMSPEC", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "NODE_ENV", "OS", "PATH", "Path", "PATHEXT", "PROCESSOR_ARCHITECTURE", "ProgramData", "ProgramFiles", "ProgramW6432", "SYSTEMDRIVE", "SYSTEMROOT", "SystemRoot", "TEMP", "TMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR", "windir",
  ]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => names.has(key)));
  const npmExecPath = resolveNpmExecPath();
  env.npm_execpath = npmExecPath;
  return env;
}

function resolveNpmExecPath() {
  if (process.env.npm_execpath && path.isAbsolute(process.env.npm_execpath)) return process.env.npm_execpath;
  const candidate = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (fs.existsSync(candidate)) return candidate;
  throw new Error("npm CLI JavaScript path is unavailable; invoke through npm.cmd or install Node's bundled npm beside node.exe");
}

function nodeOptionsFor(mode, root) {
  const env = {
    NODE_OPTIONS: `--import=${pathToFileURL(PRELOAD).href}`,
    W194_REAL_COMMAND_DRYRUN: mode,
    W194_REAL_COMMAND_ENGINE_ROOT: ROOT,
    W194_REAL_COMMAND_SHADOW_ROOT: root,
  };
  return env;
}

function markerFor(episode) {
  return {
    schemaVersion: 1,
    kind: "copied-channel-state",
    orderId: W194_DRYRUN_ORDER_ID,
    episode,
    mediaBytesCopied: false,
    createdAt: new Date().toISOString(),
  };
}

function assertNoMediaOrLinks(root) {
  const findings = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (entry.isSymbolicLink()) { findings.push({kind: "symlink", path: path.relative(root, path.join(directory, entry.name)).replaceAll("\\", "/")}); continue; }
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!COPY_SKIP_DIRS.has(entry.name.toLowerCase())) walk(target);
      } else if (entry.isFile() && MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        findings.push({kind: "media-file", path: path.relative(root, target).replaceAll("\\", "/")});
      }
    }
  };
  walk(root);
  if (findings.length) throw new Error(`copied channel contains media bytes or links; remove them before dry-run (${findings.length} item(s))`);
  return {mediaFiles: 0, symlinks: 0};
}

function firstErrorLine(stdout = "", stderr = "", spawnError = "") {
  const lines = `${stderr}\n${stdout}`.split(/\r?\n/).map(line => redactSecretText(line.trim())).filter(Boolean);
  const match = lines.find(line => /\b(error|failed|failure|blocked|refused|invalid|missing|cannot|not found|usage)\b/i.test(line));
  return match || lines[0] || (spawnError ? redactSecretText(String(spawnError).split(/\r?\n/)[0]) : null);
}

function cleanCommandResult(result, command, durationMs) {
  const stdout = redactSecretText(String(result?.stdout || ""));
  const stderr = redactSecretText(String(result?.stderr || ""));
  const safeArgs = redactPersistedSecrets(command.args, {root: ROOT});
  const safePackageDefinition = redactSecretText(command.packageDefinition, {root: ROOT});
  const exitCode = Number.isInteger(result?.status) ? result.status : result?.error ? 1 : 1;
  const providerStubs = (stdout.match(/\[W194-PROVIDER-STUB\]/g) || []).length + (stderr.match(/\[W194-PROVIDER-STUB\]/g) || []).length;
  const blockedEgress = (stdout.match(/\[W194-EGRESS-BLOCKED\]/g) || []).length + (stderr.match(/\[W194-EGRESS-BLOCKED\]/g) || []).length;
  const commandLine = redactSecretText(["npm", "run", command.packageScript, "--", ...command.args].join(" "), {root: ROOT});
  return {
    stageId: command.stageId,
    stepId: command.stepId,
    packageScript: command.packageScript,
    command: commandLine,
    npmArgv: ["run", command.packageScript, "--", ...safeArgs],
    packageDefinition: safePackageDefinition,
    args: safeArgs,
    envKeys: Object.keys(command.env || {}),
    durationMs,
    exitCode,
    firstErrorLine: firstErrorLine(stdout, stderr, result?.error?.message),
    providerStubResponses: providerStubs,
    blockedEgressAttempts: blockedEgress,
    timedOut: result?.error?.code === "ETIMEDOUT",
  };
}

function runPackage({root, command, baseEnv, timeoutMs, smoke}) {
  const launchEnv = {...baseEnv, ...nodeOptionsFor(smoke ? "smoke" : "full", root), ...command.env};
  const launcher = createNpmPackageLauncher({
    root,
    nodePath: process.execPath,
    npmExecPath: baseEnv.npm_execpath,
    env: launchEnv,
    stdio: "pipe",
    spawn: (executable, args, options) => nodeSpawnSync(executable, args, {
      ...options,
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      shell: false,
    }),
  });
  return launcher.run({packageScript: command.packageScript, argv: command.args, env: {}});
}

function copySmokeTree(sourceRoot, targetRoot) {
  fs.cpSync(sourceRoot, targetRoot, {
    recursive: true,
    filter: source => {
      const relative = path.relative(sourceRoot, source);
      if (!relative) return true;
      const parts = relative.split(path.sep);
      if (parts.some(part => COPY_SKIP_DIRS.has(part.toLowerCase())) || (path.basename(sourceRoot).toLowerCase() === "build" && parts.some(part => part.toLowerCase() === "runtime"))) return false;
      const trustedSourceModule = path.basename(source).toLowerCase() === "secret_redaction.mjs";
      if (!trustedSourceModule && parts.some(part => /(?:^|[._-])(?:secret|credential|api[-_]?key|access[-_]?token)(?:[._-]|$)/i.test(part))) return false;
      return fs.existsSync(source) && (fs.statSync(source).isDirectory() || SMOKE_COPY_EXTENSIONS.has(path.extname(source).toLowerCase()));
    },
  });
}

function makeSmokeWorkspace() {
  const runId = `real-command-smoke-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const runRoot = path.join(SHADOW_BASE, runId);
  const channelRoot = path.join(runRoot, "channel");
  fs.mkdirSync(path.join(channelRoot, "build"), {recursive: true});
  fs.mkdirSync(path.join(channelRoot, "production"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(channelRoot, "package.json"));
  const mapFile = path.join(ROOT, "production", "EXECUTION_MAP.json");
  const map = loadJson(mapFile);
  fs.copyFileSync(mapFile, path.join(channelRoot, "production", "EXECUTION_MAP.json"));
  const fingerprint = map.failureInputFingerprint || {};
  const configGroups = fingerprint.channelConfigGroups || {};
  const stageGroups = new Set([
    ...(fingerprint.defaultChannelConfigGroups || []),
    ...(fingerprint.channelConfigGroupsByStage?.S08 || []),
  ]);
  for (const group of stageGroups) {
    for (const relative of configGroups[group] || []) {
      const file = path.join(channelRoot, ...String(relative).split("/"));
      fs.mkdirSync(path.dirname(file), {recursive: true});
      if (!fs.existsSync(file)) fs.writeFileSync(file, "{}\n");
    }
  }
  for (const directory of ["build", "engine"]) copySmokeTree(path.join(ROOT, directory), path.join(channelRoot, directory));
  fs.writeFileSync(path.join(channelRoot, W194_DRYRUN_MARKER), `${JSON.stringify(markerFor(randomEpisode()), null, 2)}\n`);
  return {runRoot, channelRoot};
}

function randomEpisode() {
  return `EP${String((Date.now() % 999) + 1).padStart(3, "0")}`;
}

function stageSummary(stage, rows) {
  const failed = rows.filter(row => row.exitCode !== 0);
  return {
    id: stage.id,
    name: stage.name,
    status: failed.length ? "failed" : "passed",
    commandCount: rows.length,
    exitCode: failed.length ? failed[0].exitCode : 0,
    firstErrorLine: failed[0]?.firstErrorLine || null,
    durationMs: rows.reduce((sum, row) => sum + row.durationMs, 0),
    commands: rows,
  };
}

async function execute({channelRoot, selection, timeoutMs, smoke}) {
  const startedAt = new Date().toISOString();
  const absoluteRoot = fs.realpathSync(channelRoot);
  if (!inDirectory(SHADOW_BASE, absoluteRoot)) throw new Error("copied-channel must be inside this engine checkout's .tmp/shadow directory");
  if (!fs.statSync(absoluteRoot).isDirectory()) throw new Error("copied-channel must be a directory");
  const engineOverlay = overlayShadowEngineSources({engineRoot: ROOT, shadowRoot: absoluteRoot});
  const mediaAudit = smoke ? {mediaFiles: 0, symlinks: 0} : assertNoMediaOrLinks(absoluteRoot);
  const episode = smoke ? loadJson(path.join(absoluteRoot, W194_DRYRUN_MARKER)).episode : episodeFor(absoluteRoot);
  fs.writeFileSync(path.join(absoluteRoot, W194_DRYRUN_MARKER), `${JSON.stringify(markerFor(episode), null, 2)}\n`);
  const packageJson = loadJson(path.join(absoluteRoot, "package.json"));
  const map = loadJson(path.join(absoluteRoot, "production", "EXECUTION_MAP.json"));
  const plan = resolveRealCommandPlan({map, packageJson, episode, selection});
  const fixtureDependencyAudit = auditStageArtifactProducers({
    map,
    root: absoluteRoot,
    episode,
    fromStage: plan.stages[0]?.id || "S10",
    throughStage: plan.stages.at(-1)?.id || "S30",
  });
  const baseEnv = {...safeEnvironment(), ...nodeOptionsFor(smoke ? "smoke" : "full", absoluteRoot)};
  const byStage = new Map(plan.stages.map(stage => [stage.id, []]));
  const commandResults = [];
  process.stdout.write(`fixture-dependency-audit consumed=${fixtureDependencyAudit.consumedCount} unproduced=${fixtureDependencyAudit.unproducedConsumers.length}\n`);
  for (const row of fixtureDependencyAudit.unproducedConsumers) {
    process.stdout.write(`fixture-dependency-audit ${row.class} consumer=${row.stageId} path=${row.path}\n`);
  }
  process.stdout.write(`W194 real-command dry-run: ${plan.commands.length} package commands across ${plan.stages.length} stages; mode=${smoke ? "smoke" : "full"}\n`);
  for (const command of plan.commands) {
    process.stdout.write(`start ${command.stageId} ${command.packageScript}\n`);
    const started = Date.now();
    const result = runPackage({root: absoluteRoot, command, baseEnv, timeoutMs, smoke});
    const row = cleanCommandResult(result, command, Date.now() - started);
    commandResults.push(row);
    byStage.get(command.stageId).push(row);
    process.stdout.write(`done ${command.stageId} ${command.packageScript} exit=${row.exitCode} ms=${row.durationMs}${row.firstErrorLine ? ` error=${row.firstErrorLine.slice(0, 220)}` : ""}\n`);
  }
  const stageResults = plan.stages.map(stage => stageSummary(stage, byStage.get(stage.id) || []));
  const report = {
    schemaVersion: 1,
    orderId: W194_DRYRUN_ORDER_ID,
    mode: smoke ? "argument-wiring-smoke" : "full-real-command-dryrun",
    episode,
    engineHead: String(nodeSpawnSync("git", ["rev-parse", "HEAD"], {cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false}).stdout || "").trim() || null,
    copiedChannelHead: String(nodeSpawnSync("git", ["rev-parse", "HEAD"], {cwd: absoluteRoot, encoding: "utf8", windowsHide: true, shell: false}).stdout || "").trim() || null,
    engineOverlay,
    mediaAudit,
    fixtureDependencyAudit,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalDurationMs: commandResults.reduce((sum, row) => sum + row.durationMs, 0),
    stages: stageResults,
    skippedNonPackageWorkflowSteps: plan.skipped,
    providerStubResponses: commandResults.reduce((sum, row) => sum + row.providerStubResponses, 0),
    blockedEgressAttempts: commandResults.reduce((sum, row) => sum + row.blockedEgressAttempts, 0),
    passedStages: stageResults.filter(stage => stage.status === "passed").length,
    failedStages: stageResults.filter(stage => stage.status !== "passed").length,
  };
  if (!smoke) {
    const reportPath = path.join(path.dirname(absoluteRoot), `real-command-dryrun-${path.basename(path.dirname(absoluteRoot))}.json`);
    if (!inDirectory(SHADOW_BASE, reportPath)) throw new Error("dry-run report target escaped the W194 shadow directory");
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`report ${path.relative(ROOT, reportPath).replaceAll("\\", "/")}\n`);
  }
  process.stdout.write(`summary stages=${report.passedStages} passed/${report.failedStages} failed commands=${commandResults.length} providerStubs=${report.providerStubResponses} egressBlocked=${report.blockedEgressAttempts} unproducedInputs=${report.fixtureDependencyAudit.unproducedConsumers.length}\n`);
  for (const row of report.fixtureDependencyAudit.unproducedConsumers) process.stdout.write(`unproduced ${row.class} ${row.stageId || row.consumerStage || "?"} ${row.path || row.file || JSON.stringify(row).slice(0, 160)}
`);
  return report;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let workspace = null;
  try {
    if (options.smoke) workspace = makeSmokeWorkspace();
    const result = await execute({channelRoot: workspace?.channelRoot || path.resolve(options.channelRoot), selection: options.stages, timeoutMs: options.timeoutMs, smoke: options.smoke});
    // The smoke workspace is synthetic (no channel identity files): it reports producer gaps; the full copied-state run blocks on them.
    if (result.failedStages || (!options.smoke && !result.fixtureDependencyAudit.ok)) process.exitCode = 1;
  } finally {
    if (workspace && inDirectory(SHADOW_BASE, workspace.runRoot)) fs.rmSync(workspace.runRoot, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`W194 real-command dry-run failed: ${redactSecretText(error?.message || String(error))}\n`);
    process.exitCode = 1;
  });
}
