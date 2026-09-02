#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { qualificationModeArgs, validateCampaign, validateExecutionMap } from "./build1_qualification_campaign.mjs";
import {
  BUILD1_QUALIFICATION_FAULT_MODE,
  build1QualificationFaultReceiptPath,
} from "./lib/build1_qualification_faults.mjs";
import { hashGateFiles } from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const CAMPAIGN_FILE = "BUILD1_QUALIFICATION_CAMPAIGN.json";
const MAP_FILE = "production/EXECUTION_MAP.json";
const QUALIFICATION_ROOT = "build/qualification/build1-multi-context-s0-s30-v1";
const DEFAULT_PROCESS_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const MAX_CAPTURE_BYTES = 1024 * 1024;

export const EP905_PACKAGE_FAULT_SEQUENCE = Object.freeze([
  "provider-429",
  "provider-timeout",
  "stale-cache",
  "interrupted-checkpoint",
]);

const norm = value => String(value || "").replaceAll("\\", "/");
const iso = () => new Date().toISOString();
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const sha256Bytes = value => crypto.createHash("sha256").update(value).digest("hex");
const safeName = value => String(value || "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "run";

export function qualificationGitArgs(args, { platform = process.platform } = {}) {
  const values = Array.isArray(args) ? [...args] : [];
  // Git for Windows otherwise routes checkout through legacy MAX_PATH handling even when Node can
  // address the destination. Keep this command-local: no global/system Git configuration is
  // changed, and hosted Linux/macOS runners retain their ordinary invocation shape.
  return platform === "win32" ? ["-c", "core.longpaths=true", ...values] : values;
}

function gitCommitIsAncestor(root, ancestor, descendant) {
  if (!/^[a-f0-9]{40}$/i.test(String(ancestor || "")) || !/^[a-f0-9]{40}$/i.test(String(descendant || ""))) return false;
  const result = spawnSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], {
    cwd: root, encoding: "utf8", windowsHide: true, shell: false,
  });
  return result.status === 0;
}

function appendTail(current, chunk, maxBytes = MAX_CAPTURE_BYTES) {
  const next = `${current}${String(chunk || "")}`;
  return Buffer.byteLength(next) <= maxBytes ? next : Buffer.from(next).subarray(-maxBytes).toString("utf8");
}

function writeImmutableJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  return file;
}

function gitHead(root = ROOT) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`cannot resolve qualification HEAD: ${String(result.stderr || result.error?.message || "unknown error").trim()}`);
  const head = String(result.stdout || "").trim();
  if (!/^[a-f0-9]{40}$/i.test(head)) throw new Error("qualification HEAD is not a full commit SHA");
  return head;
}

function normalizeDeclaredFault(value) {
  const text = String(value || "").toLowerCase();
  if (/\b429\b/.test(text)) return "provider-429";
  if (/timeout/.test(text)) return "provider-timeout";
  if (/stale\s+cache/.test(text)) return "stale-cache";
  if (/interrupted\s+checkpoint/.test(text)) return "interrupted-checkpoint";
  if (/worker\s+restart/.test(text)) return "worker-restart";
  return null;
}

function canonicalRow(campaign, id) {
  const row = campaign.episodes.find(candidate => candidate.id === id);
  if (!row) throw new Error(`qualification plan references unknown row ${id}`);
  return row;
}

export function validatePhase1QualificationPlan({ campaign, map } = {}) {
  validateCampaign(campaign);
  validateExecutionMap(map);
  if (campaign.requiredEpisodes !== 5 || campaign.executionOrder.length !== 5) throw new Error("Phase1 qualification requires exactly five sequential baseline episodes");
  const rows = campaign.executionOrder.map(id => canonicalRow(campaign, id));
  const canonical = rows.map(row => row.canonicalEpisode);
  if (new Set(canonical).size !== 5 || canonical.some(value => !/^EP90[1-5]$/.test(String(value || "")))) {
    throw new Error("Phase1 qualification rows must bind uniquely to reserved EP901-EP905 fixture episodes");
  }
  const expectedRestart = new Map([["EP902", "S09"], ["EP904", "S25"], ["EP905", "S15"]]);
  for (const row of rows) {
    const expected = expectedRestart.get(row.canonicalEpisode) || null;
    const actual = row.restartInjection?.afterStage || null;
    if (actual !== expected) throw new Error(`${row.canonicalEpisode} restart injection must be ${expected || "absent"}; got ${actual || "absent"}`);
    if (actual && !map.stages.some(stage => stage.id === actual)) throw new Error(`${row.canonicalEpisode} restart stage ${actual} is not canonical`);
  }
  const degrade = rows.find(row => row.canonicalEpisode === "EP905");
  const declaredFaults = (degrade?.faults || []).map(normalizeDeclaredFault);
  const expectedFaults = [...EP905_PACKAGE_FAULT_SEQUENCE, "worker-restart"];
  if (declaredFaults.some(value => !value) || declaredFaults.length !== expectedFaults.length ||
      expectedFaults.some(type => !declaredFaults.includes(type))) throw new Error("EP905 must declare the complete typed Phase1 fault set");
  const concurrentIds = campaign.concurrencyPacket?.afterSequentialBaseline;
  if (!Array.isArray(concurrentIds) || concurrentIds.length !== 2 || new Set(concurrentIds).size !== 2) throw new Error("Phase1 concurrency packet must contain exactly two rows");
  const concurrentRows = concurrentIds.map(id => canonicalRow(campaign, id));
  if (concurrentRows.map(row => row.canonicalEpisode).sort().join(",") !== "EP902,EP903") throw new Error("Phase1 concurrency packet must prove EP902+EP903 isolation");
  return { rows, concurrentRows, degrade };
}

export function restartStopBefore({ map, afterStage } = {}) {
  const index = map.stages.findIndex(stage => stage.id === afterStage);
  if (index < 0 || index + 1 >= map.stages.length) throw new Error(`cannot resolve restart boundary after ${afterStage}`);
  const next = map.stages[index + 1].id;
  if (map.stages[index].next && /^S\d{2}$/.test(String(map.stages[index].next)) && map.stages[index].next !== next) {
    throw new Error(`restart boundary drift: ${afterStage}.next=${map.stages[index].next}, contiguous next=${next}`);
  }
  return next;
}

function copyImmutableReceipt({ source, destination, expected = null } = {}) {
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`required qualification receipt is missing: ${source}`);
  const bytes = fs.readFileSync(source);
  const digest = sha256Bytes(bytes);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, bytes, { flag: "wx" });
  if (sha256Bytes(fs.readFileSync(destination)) !== digest) throw new Error(`immutable qualification receipt copy changed bytes: ${destination}`);
  if (expected) {
    const doc = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    expected(doc);
  }
  return { path: norm(destination), sha256: digest, bytes: bytes.length };
}

function executionReceiptFile(workspace, row) {
  return path.join(workspace.root, QUALIFICATION_ROOT, row.id, "execution-receipt.json");
}

function seedReceiptFile(workspace, row) {
  return path.join(workspace.root, QUALIFICATION_ROOT, row.id, "seed-receipt.json");
}

function validateReceiptIdentity(doc, row, campaignId) {
  if (!doc || doc.campaignId !== campaignId || doc.campaignEpisodeId !== row.id || doc.canonicalEpisode !== row.canonicalEpisode) {
    throw new Error(`${row.id} qualification receipt identity mismatch`);
  }
}

function processToken(runId, phase, row, suffix = "") {
  return safeName(`${runId}-${phase}-${row.canonicalEpisode}-${suffix}-${crypto.randomUUID()}`);
}

export function spawnQualificationProcess(command, args, { cwd, env = process.env, timeoutMs = DEFAULT_PROCESS_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", timedOut = false;
    child.stdout?.on("data", chunk => { stdout = appendTail(stdout, chunk); });
    child.stderr?.on("data", chunk => { stderr = appendTail(stderr, chunk); });
    child.once("error", reject);
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGTERM"); } catch { /* close handler remains authoritative */ }
    }, Math.max(1000, Number(timeoutMs) || DEFAULT_PROCESS_TIMEOUT_MS));
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal: signal || null, stdout, stderr, pid: child.pid, timedOut });
    });
  });
}

function qualificationNpmCli() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ].filter(Boolean);
  const found = candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!found) throw new Error("shell-free npm CLI entry point is unavailable for qualification mode declaration");
  return found;
}

export async function seedQualificationWorkspace({ workspace, row, env = process.env, processRunner = spawnQualificationProcess } = {}) {
  const childEnv = { ...env, WASSUP_DOC_DATA_DIR: workspace.dataDir, PRODUCTION_AGENT: env.PRODUCTION_AGENT || "agent" };
  // Fixture generation is a gated production-style command. A clean detached qualification
  // checkout deliberately contains no production_mode.json, so establish the reserved episode's
  // Codex-only mode through the same audited npm/stage_runner boundary before the seeder reaches
  // make_fixture_episode.mjs. The exact-head gate manifest is installed when the worktree is made.
  const mode = await processRunner(process.execPath, [qualificationNpmCli(), ...qualificationModeArgs(row.canonicalEpisode)], {
    cwd: workspace.root,
    env: childEnv,
  });
  if (mode.timedOut || mode.status !== 0) throw new Error(`${row.id} qualification mode declaration failed${mode.timedOut ? " (timeout)" : ""}: ${String(mode.stderr || mode.stdout).slice(-4000)}`);
  const result = await processRunner(process.execPath, [path.join(workspace.root, "build/tools/seed_build1_qualification_episode.mjs"), "--episode-id", row.id], {
    cwd: workspace.root,
    env: childEnv,
  });
  if (result.timedOut || result.status !== 0) throw new Error(`${row.id} qualification seeding failed${result.timedOut ? " (timeout)" : ""}: ${String(result.stderr || result.stdout).slice(-4000)}`);
  const file = seedReceiptFile(workspace, row);
  const doc = readJson(file);
  validateReceiptIdentity(doc, row, "build1-multi-context-s0-s30-v1");
  return { result, file, doc };
}

function reconcileApprovedMjsEol({ root, workspaceRoot, file, expectedHash } = {}) {
  // Git's text/eol filters intentionally treat CRLF/LF-only changes in *.mjs as the same source
  // (see .gitattributes), while the protected gate manifest intentionally hashes the exact bytes
  // that were approved on the machine. A second Windows worktree can therefore materialize the
  // same committed module with pure LF even when the approved parent worktree contains a few CRLF
  // line endings. Reproduce only those already-approved bytes; never use this as a general source
  // copy path. Both byte streams must be valid UTF-8, differ only by CRLF->LF normalization, and
  // the parent bytes must already equal the manifest's approved hash.
  if (!String(file || "").toLowerCase().endsWith(".mjs")) return false;
  const approvedFile = path.join(root, file), checkoutFile = path.join(workspaceRoot, file);
  if (!fs.existsSync(approvedFile) || !fs.existsSync(checkoutFile)) return false;
  const approvedStat = fs.lstatSync(approvedFile), checkoutStat = fs.lstatSync(checkoutFile);
  if (!approvedStat.isFile() || approvedStat.isSymbolicLink() || !checkoutStat.isFile() || checkoutStat.isSymbolicLink()) return false;
  const approved = fs.readFileSync(approvedFile), checkout = fs.readFileSync(checkoutFile);
  if (sha256Bytes(approved) !== expectedHash) return false;
  const decode = bytes => {
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes) || /\r(?!\n)/.test(text)) return null;
    return text.replace(/\r\n/g, "\n");
  };
  const approvedLf = decode(approved), checkoutLf = decode(checkout);
  if (approvedLf == null || checkoutLf == null || approvedLf !== checkoutLf) return false;
  fs.writeFileSync(checkoutFile, approved);
  return sha256Bytes(fs.readFileSync(checkoutFile)) === expectedHash;
}

export function installQualificationGateBaseline({ root = ROOT, workspaceRoot, head, isAncestor = gitCommitIsAncestor } = {}) {
  if (!/^[a-f0-9]{40}$/i.test(String(head || ""))) throw new Error("qualification gate baseline requires an exact commit SHA");
  const source = path.join(root, "build", "gate_manifest.json");
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error("qualification requires an exact-head approved build/gate_manifest.json before isolated execution");
  }
  const bytes = fs.readFileSync(source);
  let manifest;
  try { manifest = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`qualification gate manifest is unreadable: ${error.message}`); }
  const baselineCommit = String(manifest.commit || "");
  if (!/^[a-f0-9]{40}$/i.test(baselineCommit) || !isAncestor(root, baselineCommit, head) ||
      !["user", "delegated-by-user"].includes(String(manifest.authority || ""))) {
    throw new Error(`qualification gate manifest is not an approved ancestor baseline of exact HEAD ${head}`);
  }
  if (!manifest.files || typeof manifest.files !== "object" || !Object.keys(manifest.files).length) {
    throw new Error("qualification gate manifest has no protected file baseline");
  }
  let live = hashGateFiles(workspaceRoot);
  let mismatched = [...new Set([...Object.keys(manifest.files), ...Object.keys(live)])]
    .filter(file => manifest.files[file] !== live[file]);
  const eolReconciled = [];
  for (const file of mismatched) {
    if (reconcileApprovedMjsEol({root,workspaceRoot,file,expectedHash:manifest.files[file]})) eolReconciled.push(file);
  }
  if (eolReconciled.length) {
    live = hashGateFiles(workspaceRoot);
    mismatched = [...new Set([...Object.keys(manifest.files), ...Object.keys(live)])]
      .filter(file => manifest.files[file] !== live[file]);
  }
  if (mismatched.length) {
    throw new Error(`qualification gate manifest does not match detached exact-head checkout: ${mismatched.slice(0, 12).join(", ")}${mismatched.length > 12 ? ` (+${mismatched.length - 12} more)` : ""}`);
  }
  const target = path.join(workspaceRoot, "build", "gate_manifest.json");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { flag: "wx" });
  return { path: target, sha256: sha256Bytes(bytes), baselineCommit, head, files: Object.keys(live).length, eolReconciled };
}

export async function runQualificationCampaignProcess({
  workspace,
  row,
  env = process.env,
  stopBefore = null,
  processToken: token,
  timeoutMs = DEFAULT_PROCESS_TIMEOUT_MS,
  processRunner = spawnQualificationProcess,
} = {}) {
  const args = [
    path.join(workspace.root, "build/tools/build1_qualification_campaign.mjs"),
    "run", "--episode-id", row.id, "--canonical-episode", row.canonicalEpisode, "--max-stages", "30",
  ];
  if (stopBefore) args.push("--stop-before", stopBefore);
  return processRunner(process.execPath, args, {
    cwd: workspace.root,
    env: {
      ...env,
      WASSUP_DOC_DATA_DIR: workspace.dataDir,
      BUILD1_QUALIFICATION_PROCESS_TOKEN: token,
      PRODUCTION_AGENT: env.PRODUCTION_AGENT || "agent",
    },
    timeoutMs,
  });
}

export function createGitQualificationWorkspace({ root = ROOT, head, runId, phase, row, index = 0 } = {}) {
  if (!/^[a-f0-9]{40}$/i.test(String(head || ""))) throw new Error("workspace creation requires an exact commit SHA");
  const base = path.join(os.tmpdir(), "wassup-doc-build1-phase1", safeName(runId));
  fs.mkdirSync(base, { recursive: true });
  const workspaceRoot = path.join(base, safeName(`${String(index).padStart(2, "0")}-${phase}-${row.canonicalEpisode}`));
  if (fs.existsSync(workspaceRoot)) throw new Error(`qualification workspace already exists: ${workspaceRoot}`);
  const result = spawnSync("git", qualificationGitArgs(["worktree", "add", "--detach", workspaceRoot, head]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
  if (result.status !== 0) throw new Error(`cannot create isolated qualification worktree: ${String(result.stderr || result.stdout || result.error?.message || "unknown error").trim()}`);
  let gateBaseline;
  try {
    gateBaseline = installQualificationGateBaseline({ root, workspaceRoot, head });
    const sourceModules = path.join(root, "node_modules"), targetModules = path.join(workspaceRoot, "node_modules");
    if (fs.existsSync(sourceModules) && !fs.existsSync(targetModules)) fs.symlinkSync(sourceModules, targetModules, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    const removed = spawnSync("git", qualificationGitArgs(["worktree", "remove", "--force", workspaceRoot]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
    const cleanup = removed.status === 0 ? "" : `; cleanup also failed: ${String(removed.stderr || removed.stdout || removed.error?.message || "unknown error").trim()}`;
    throw new Error(`${error.message}${cleanup}`);
  }
  const dataDir = path.join(workspaceRoot, ".qualification-data", safeName(runId));
  fs.mkdirSync(dataDir, { recursive: true });
  let cleaned = false;
  return {
    root: workspaceRoot,
    dataDir,
    gateBaseline,
    async cleanup() {
      if (cleaned) return;
      cleaned = true;
      const removed = spawnSync("git", qualificationGitArgs(["worktree", "remove", "--force", workspaceRoot]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
      if (removed.status !== 0) {
        spawnSync("git", qualificationGitArgs(["worktree", "prune"]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
        throw new Error(`cannot remove qualification worktree ${workspaceRoot}: ${String(removed.stderr || removed.stdout || removed.error?.message || "unknown error").trim()}`);
      }
    },
  };
}

function snapshotPath(runRoot, phase, row, label) {
  return path.join(runRoot, safeName(phase), row.canonicalEpisode, `${safeName(label)}.json`);
}

function validateStoppedExecution(doc, { row, campaignId, stopBefore, afterStage, processToken: token }) {
  validateReceiptIdentity(doc, row, campaignId);
  if (doc.status !== "STOPPED" || doc.stopBefore !== stopBefore || doc.processToken !== token ||
      doc.canaryOutcome?.status !== "stopped" || doc.canaryOutcome?.reason !== "stop-before" ||
      doc.canaryOutcome?.nextStage !== stopBefore || doc.canaryOutcome?.lastProgressStage !== afterStage) {
    throw new Error(`${row.id} restart stop proof is not exact after ${afterStage}`);
  }
}

function validateCompletedExecution(doc, { row, campaignId, processToken: token }) {
  validateReceiptIdentity(doc, row, campaignId);
  if (doc.status !== "COMPLETED" || doc.processToken !== token || doc.terminalCompletion?.ok !== true ||
      doc.terminalCompletion?.reason !== "terminal-s30-complete") throw new Error(`${row.id} lacks terminal-aware S30 completion proof`);
}

function validateObservedChildProcess(result, doc, label) {
  const observedPid = Number(result?.pid);
  const receiptPid = Number(doc?.processId);
  if (!Number.isInteger(observedPid) || observedPid <= 0 || !Number.isInteger(receiptPid) || receiptPid <= 0 || observedPid !== receiptPid) {
    throw new Error(`${label} child process identity is not proven by the execution receipt`);
  }
  return observedPid;
}

async function runTerminalBaseline({ campaign, workspace, row, runId, phase, runRoot, campaignRunner }) {
  const token = processToken(runId, phase, row, "terminal");
  const result = await campaignRunner({
    workspace,
    row,
    env: { ...process.env, WASSUP_DOC_DATA_DIR: workspace.dataDir },
    processToken: token,
  });
  if (result.timedOut || result.status !== 0) throw new Error(`${row.id} terminal qualification process failed${result.timedOut ? " (timeout)" : ""}: ${String(result.stderr || result.stdout).slice(-4000)}`);
  const source = executionReceiptFile(workspace, row);
  const doc = readJson(source);
  validateCompletedExecution(doc, { row, campaignId: campaign.campaignId, processToken: token });
  const pid = validateObservedChildProcess(result, doc, `${row.id} terminal qualification`);
  const snapshot = copyImmutableReceipt({ source, destination: snapshotPath(runRoot, phase, row, "terminal-execution"), expected: parsed => validateCompletedExecution(parsed, { row, campaignId: campaign.campaignId, processToken: token }) });
  return { token, pid, receipt: snapshot };
}

async function runRestartedBaseline({ campaign, map, workspace, row, runId, phase, runRoot, campaignRunner }) {
  const afterStage = row.restartInjection.afterStage;
  const stopBefore = restartStopBefore({ map, afterStage });
  const stopToken = processToken(runId, phase, row, `stop-after-${afterStage}`);
  const isolatedEnv = { ...process.env, WASSUP_DOC_DATA_DIR: workspace.dataDir };
  const stop = await campaignRunner({ workspace, row, env: isolatedEnv, stopBefore, processToken: stopToken });
  if (stop.timedOut) throw new Error(`${row.id} restart stop process timed out`);
  const stopFile = executionReceiptFile(workspace, row);
  const stopDoc = readJson(stopFile);
  validateStoppedExecution(stopDoc, { row, campaignId: campaign.campaignId, stopBefore, afterStage, processToken: stopToken });
  const stopPid = validateObservedChildProcess(stop, stopDoc, `${row.id} restart stop`);
  const stopSnapshot = copyImmutableReceipt({ source: stopFile, destination: snapshotPath(runRoot, phase, row, `restart-stop-after-${afterStage}`), expected: parsed => validateStoppedExecution(parsed, { row, campaignId: campaign.campaignId, stopBefore, afterStage, processToken: stopToken }) });

  const resumeToken = processToken(runId, phase, row, `resume-after-${afterStage}`);
  if (resumeToken === stopToken) throw new Error("restart process tokens collided");
  const resumed = await campaignRunner({ workspace, row, env: isolatedEnv, processToken: resumeToken });
  if (resumed.timedOut || resumed.status !== 0) throw new Error(`${row.id} fresh-process restart did not reach terminal completion: ${String(resumed.stderr || resumed.stdout).slice(-4000)}`);
  const resumedFile = executionReceiptFile(workspace, row);
  const resumedDoc = readJson(resumedFile);
  validateCompletedExecution(resumedDoc, { row, campaignId: campaign.campaignId, processToken: resumeToken });
  const resumedPid = validateObservedChildProcess(resumed, resumedDoc, `${row.id} restart resume`);
  const resumedSnapshot = copyImmutableReceipt({ source: resumedFile, destination: snapshotPath(runRoot, phase, row, `restart-resume-after-${afterStage}`), expected: parsed => validateCompletedExecution(parsed, { row, campaignId: campaign.campaignId, processToken: resumeToken }) });
  const proof = {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
    canonicalEpisode: row.canonicalEpisode,
    afterStage,
    stopBefore,
    expectedProof: row.restartInjection.proof,
    stopProcess: { token: stopToken, pid: stopPid, receipt: stopSnapshot },
    freshResumeProcess: { token: resumeToken, pid: resumedPid, receipt: resumedSnapshot },
    freshProcessProof: stopToken !== resumeToken && stopDoc.processToken === stopToken && resumedDoc.processToken === resumeToken && stopPid !== resumedPid,
    status: "PASS",
    truthBoundary: "Synthetic restart/resume integration proof only; never production proof.",
  };
  if (!proof.freshProcessProof) throw new Error(`${row.id} restart did not prove a fresh child process`);
  const proofFile = snapshotPath(runRoot, phase, row, "restart-proof");
  writeImmutableJson(proofFile, proof);
  return { token: resumeToken, pid: resumedPid, receipt: resumedSnapshot, restartProof: { path: norm(proofFile), sha256: sha256Bytes(fs.readFileSync(proofFile)) } };
}

async function runEp905Faults({ campaign, workspace, row, runId, phase, runRoot, campaignRunner }) {
  const receipts = [];
  for (const type of EP905_PACKAGE_FAULT_SEQUENCE) {
    const token = processToken(runId, phase, row, `fault-process-${type}`);
    const faultToken = safeName(`${runId}-${row.canonicalEpisode}-${type}`);
    const env = {
      ...process.env,
      WASSUP_DOC_DATA_DIR: workspace.dataDir,
      BUILD1_QUALIFICATION_FAULT_MODE,
      BUILD1_QUALIFICATION_FAULT: type,
      BUILD1_QUALIFICATION_FAULT_TOKEN: faultToken,
    };
    const result = await campaignRunner({ workspace, row, env, processToken: token });
    if (result.timedOut) throw new Error(`EP905 ${type} fault process timed out`);
    if (result.status === 0) throw new Error(`EP905 ${type} fault did not stop the current process; refusing to skip the fresh-process recovery proof`);
    const executionFile = executionReceiptFile(workspace, row);
    const execution = readJson(executionFile);
    validateReceiptIdentity(execution, row, campaign.campaignId);
    if (execution.status === "COMPLETED" || execution.processToken !== token) throw new Error(`EP905 ${type} fault process produced an invalid execution boundary`);
    const pid = validateObservedChildProcess(result, execution, `EP905 ${type} fault`);
    const faultFile = build1QualificationFaultReceiptPath({ env, type, token: faultToken });
    const fault = readJson(faultFile);
    if (fault.type !== type || fault.token !== faultToken || fault.campaignEpisodeId !== row.id || fault.canonicalEpisode !== row.canonicalEpisode) {
      throw new Error(`EP905 ${type} immutable fault receipt identity mismatch`);
    }
    const executionSnapshot = copyImmutableReceipt({ source: executionFile, destination: snapshotPath(runRoot, phase, row, `fault-${type}-execution`) });
    const faultSnapshot = copyImmutableReceipt({ source: faultFile, destination: snapshotPath(runRoot, phase, row, `fault-${type}-injection`) });
    receipts.push({ type, processToken: token, pid, fault: faultSnapshot, execution: executionSnapshot });
  }
  return receipts;
}

function workspaceIdentity(workspace) {
  return { root: path.resolve(workspace.root), dataDir: path.resolve(workspace.dataDir) };
}

export async function orchestratePhase1Qualification({
  root = ROOT,
  campaign = readJson(path.join(root, CAMPAIGN_FILE)),
  map = readJson(path.join(root, MAP_FILE)),
  runId = `phase1-${Date.now()}-${crypto.randomUUID()}`,
  outputRoot = process.env.BUILD1_QUALIFICATION_OUTPUT_ROOT || null,
  resolveHead = gitHead,
  workspaceFactory = createGitQualificationWorkspace,
  seedWorkspace = seedQualificationWorkspace,
  campaignRunner = runQualificationCampaignProcess,
} = {}) {
  const plan = validatePhase1QualificationPlan({ campaign, map });
  const head = resolveHead(root);
  const runRoot = outputRoot || path.join(root, QUALIFICATION_ROOT, "phase1-orchestrator", safeName(runId));
  if (fs.existsSync(runRoot)) throw new Error(`Phase1 qualification run root already exists: ${runRoot}`);
  fs.mkdirSync(runRoot, { recursive: true });
  const state = {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    runId,
    gitHead: head,
    startedAt: iso(),
    status: "RUNNING",
    executionOrder: [...campaign.executionOrder],
    sequential: [],
    concurrency: null,
    truthBoundary: "Synthetic five-episode Build-1 integration-readiness qualification only; never production proof.",
  };
  const active = new Set();
  let finalReceiptFile = null;
  const makeWorkspace = async (phase, row, index) => {
    const workspace = await workspaceFactory({ root, head, runId, phase, row, index });
    if (!workspace?.root || !workspace?.dataDir || typeof workspace.cleanup !== "function") throw new Error("qualification workspace factory returned an incomplete isolated workspace");
    active.add(workspace);
    return workspace;
  };
  const cleanup = async workspace => {
    if (!workspace || !active.has(workspace)) return;
    try { await workspace.cleanup(); } finally { active.delete(workspace); }
  };

  try {
    for (let index = 0; index < plan.rows.length; index += 1) {
      const row = plan.rows[index];
      const phase = `sequential-${String(index + 1).padStart(2, "0")}`;
      const workspace = await makeWorkspace(phase, row, index);
      try {
        const identity = workspaceIdentity(workspace);
        const seed = await seedWorkspace({ workspace, row, env: { ...process.env, WASSUP_DOC_DATA_DIR: workspace.dataDir } });
        const seedSnapshot = copyImmutableReceipt({ source: seed.file || seedReceiptFile(workspace, row), destination: snapshotPath(runRoot, phase, row, "seed"), expected: doc => validateReceiptIdentity(doc, row, campaign.campaignId) });
        const faultReceipts = row.canonicalEpisode === "EP905"
          ? await runEp905Faults({ campaign, workspace, row, runId, phase, runRoot, campaignRunner })
          : [];
        const baseline = row.restartInjection
          ? await runRestartedBaseline({ campaign, map, workspace, row, runId, phase, runRoot, campaignRunner })
          : await runTerminalBaseline({ campaign, workspace, row, runId, phase, runRoot, campaignRunner });
        const recordedFaults = row.canonicalEpisode === "EP905"
          ? [...faultReceipts, {
              type: "worker-restart",
              recoveryClass: "fresh-process-resume",
              restartProof: baseline.restartProof,
              truthBoundary: "Synthetic fixture-only worker restart proof; never production evidence.",
            }]
          : faultReceipts;
        state.sequential.push({
          index,
          campaignEpisodeId: row.id,
          canonicalEpisode: row.canonicalEpisode,
          workspace: identity,
          seed: seedSnapshot,
          faults: recordedFaults,
          terminal: baseline.receipt,
          restartProof: baseline.restartProof || null,
          status: "PASS",
        });
      } finally {
        await cleanup(workspace);
      }
    }

    // Concurrency is a second proof, never a shortcut around the full ordered baseline above.
    const concurrencyWorkspaces = await Promise.all(plan.concurrentRows.map((row, index) => makeWorkspace("concurrency", row, index)));
    try {
      const identities = concurrencyWorkspaces.map(workspaceIdentity);
      const roots = new Set(identities.map(value => process.platform === "win32" ? value.root.toLowerCase() : value.root));
      const dataDirs = new Set(identities.map(value => process.platform === "win32" ? value.dataDir.toLowerCase() : value.dataDir));
      if (roots.size !== 2 || dataDirs.size !== 2) throw new Error("EP902+EP903 concurrency workspaces/data dirs are not isolated");
      const seeded = await Promise.all(plan.concurrentRows.map((row, index) => seedWorkspace({
        workspace: concurrencyWorkspaces[index], row, env: { ...process.env, WASSUP_DOC_DATA_DIR: concurrencyWorkspaces[index].dataDir },
      })));
      const seedSnapshots = seeded.map((seed, index) => copyImmutableReceipt({
        source: seed.file || seedReceiptFile(concurrencyWorkspaces[index], plan.concurrentRows[index]),
        destination: snapshotPath(runRoot, "concurrency", plan.concurrentRows[index], "seed"),
        expected: doc => validateReceiptIdentity(doc, plan.concurrentRows[index], campaign.campaignId),
      }));
      // Wait for both children to settle before touching either workspace. Promise.all would reject
      // on the first failure and let the sibling continue against a worktree that the parent is
      // already removing in finally, which turns one qualification failure into an unsafe teardown
      // race. A failed child still fails the packet, but only after every launched child is quiescent.
      const terminalSettled = await Promise.allSettled(plan.concurrentRows.map((row, index) => runTerminalBaseline({
        campaign,
        workspace: concurrencyWorkspaces[index],
        row,
        runId,
        phase: "concurrency",
        runRoot,
        campaignRunner,
      })));
      const failedTerminal = terminalSettled.find(result => result.status === "rejected");
      if (failedTerminal) throw failedTerminal.reason;
      const terminalRuns = terminalSettled.map(result => result.value);
      state.concurrency = {
        campaignEpisodes: plan.concurrentRows.map(row => row.id),
        canonicalEpisodes: plan.concurrentRows.map(row => row.canonicalEpisode),
        workspaces: identities,
        rows: plan.concurrentRows.map((row, index) => ({
          campaignEpisodeId: row.id,
          canonicalEpisode: row.canonicalEpisode,
          seed: seedSnapshots[index],
          terminal: terminalRuns[index].receipt,
          processToken: terminalRuns[index].token,
          pid: terminalRuns[index].pid,
        })),
        isolatedWorkspaceProof: roots.size === 2 && dataDirs.size === 2,
        status: "PASS",
      };
    } finally {
      for (const workspace of concurrencyWorkspaces) await cleanup(workspace);
    }

    state.status = "PASS";
    state.finishedAt = iso();
    finalReceiptFile = path.join(runRoot, "phase1-orchestration-receipt.json");
    writeImmutableJson(finalReceiptFile, state);
    return { ok: true, runRoot, receiptFile: finalReceiptFile, receipt: state };
  } catch (error) {
    state.status = "FAIL";
    state.finishedAt = iso();
    state.failure = { message: String(error?.message || error), name: error?.name || "Error" };
    finalReceiptFile = path.join(runRoot, "phase1-orchestration-receipt.json");
    if (!fs.existsSync(finalReceiptFile)) writeImmutableJson(finalReceiptFile, state);
    error.phase1Receipt = finalReceiptFile;
    throw error;
  } finally {
    for (const workspace of [...active]) {
      try { await cleanup(workspace); } catch { /* primary qualification result remains authoritative */ }
    }
  }
}

async function main(argv = process.argv.slice(2)) {
  if (argv.length && argv[0] !== "run") throw new Error("usage: node build/tools/build1_qualification_orchestrator.mjs [run]");
  const result = await orchestratePhase1Qualification();
  process.stdout.write(`${JSON.stringify({ ok: result.ok, runRoot: norm(result.runRoot), receipt: norm(result.receiptFile) }, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error?.stack || error?.message || String(error));
    if (error?.phase1Receipt) console.error(`Phase1 failure receipt: ${error.phase1Receipt}`);
    process.exitCode = 1;
  });
}
