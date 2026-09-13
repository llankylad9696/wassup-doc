#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { qualificationModeArgs, qualificationNoEgressEnvironment, validateCampaign, validateExecutionMap } from "./build1_qualification_campaign.mjs";
import {
  BUILD1_QUALIFICATION_FAULT_MODE,
  build1QualificationFaultReceiptPath,
} from "./lib/build1_qualification_faults.mjs";
import { hashGateFiles } from "./lib/gate_integrity.mjs";
import { materializationFollowupWorkflowToken } from "./lib/autopilot_supervisor.mjs";
import { requestJson } from "./lib/http.mjs";
import { ensureYtDlp, ytDlpSpec } from "./lib/media_toolchain.mjs";
import { checkFreshness } from "./refresh_capabilities.mjs";
import { sweepExpiredProviderSearchCache } from "./lib/provider_clients.mjs";
import {
  observeProviderResponse,
  providerBackoffSnapshot,
  recordProviderBackoff,
  releaseProviderDispatch,
  reserveProviderDispatch,
} from "./lib/provider_rate_limits.mjs";
import { reconcileWorkflowResumeCursor, WORKFLOW_RESUME_CHECKPOINT_KIND } from "./lib/workflow_resume_cursor.mjs";
import { reconcileWorkOrders } from "./lib/work_orders.mjs";
import { MAX_EXPANSION_ROUNDS } from "./lib/review_frontier.mjs";
import { S15_EXACT_CONTINUATION_CONTRACT, S15_EXACT_CONTINUATION_REASON } from "./lib/s15_recovery_activation.mjs";

const ROOT = process.cwd();
const CAMPAIGN_FILE = "BUILD1_QUALIFICATION_CAMPAIGN.json";
const MAP_FILE = "production/EXECUTION_MAP.json";
const QUALIFICATION_ROOT = "build/qualification/build1-multi-context-s0-s30-v1";
const LLM_CAPABILITY_RELATIVE = path.join("build", "runtime", "maintenance", "llm_capabilities.json");
const DEFAULT_PROCESS_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const MAX_CAPTURE_BYTES = 1024 * 1024;
export const MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS = MAX_EXPANSION_ROUNDS;

export const EP905_PACKAGE_FAULT_SEQUENCE = Object.freeze([
  "provider-429",
  "provider-timeout",
  "stale-cache",
  "interrupted-checkpoint",
]);

const EP905_MECHANISM_TRUTH_BOUNDARY = "Synthetic mechanism-level Build-1 qualification proof only; never production evidence.";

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

function pathKey(value, { platform = process.platform } = {}) {
  const resolved = path.resolve(value);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

function pathInside(parent, candidate, { platform = process.platform } = {}) {
  const parentKey = pathKey(parent, { platform }), candidateKey = pathKey(candidate, { platform });
  return candidateKey === parentKey || candidateKey.startsWith(`${parentKey}${path.sep}`);
}

function qualificationSkillTree(directory) {
  const root = path.resolve(directory), rows = [];
  if (!fs.existsSync(root) || !fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) {
    throw new Error(`qualification project skill is missing or not a real directory: ${root}`);
  }
  const walk = (current, relative = "") => {
    for (const name of fs.readdirSync(current).sort()) {
      const full = path.join(current, name), rel = norm(path.join(relative, name)), stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error(`qualification project skill may not contain symlinks: ${full}`);
      if (stat.isDirectory()) walk(full, rel);
      else if (stat.isFile()) {
        const bytes = fs.readFileSync(full);
        rows.push({path: rel, size: bytes.length, sha256: sha256Bytes(bytes)});
      } else throw new Error(`qualification project skill contains unsupported filesystem entry: ${full}`);
    }
  };
  walk(root);
  if (!rows.some(row => row.path === "SKILL.md")) throw new Error(`qualification project skill is missing SKILL.md: ${root}`);
  const digest = sha256Bytes(Buffer.from(`${rows.map(row => `${row.path}\t${row.size}\t${row.sha256}`).join("\n")}\n`, "utf8"));
  return {rows, sha256: digest, files: rows.length, bytes: rows.reduce((sum, row) => sum + row.size, 0)};
}

export function propagateQualificationProjectSkills({ root = ROOT, workspaceRoot } = {}) {
  if (!workspaceRoot) throw new Error("qualification project-skill propagation requires a detached workspace root");
  const routingRel = path.join("build", "config", "skill_routing.json");
  const sourceRouting = path.join(root, routingRel), workspaceRouting = path.join(workspaceRoot, routingRel);
  if (!fs.existsSync(sourceRouting) || !fs.existsSync(workspaceRouting) ||
      !fs.statSync(sourceRouting).isFile() || !fs.statSync(workspaceRouting).isFile()) {
    throw new Error("qualification project-skill propagation requires current skill_routing.json in parent and detached workspace");
  }
  const sourceRoutingBytes = fs.readFileSync(sourceRouting), workspaceRoutingBytes = fs.readFileSync(workspaceRouting);
  if (!sourceRoutingBytes.equals(workspaceRoutingBytes)) throw new Error("qualification skill routing bytes do not match the detached exact-head workspace");
  const routing = JSON.parse(sourceRoutingBytes.toString("utf8").replace(/^\uFEFF/, ""));
  const values = Object.values(routing?.stages || {}).flat();
  if (!values.length || values.some(value => typeof value !== "string" || !value.trim())) {
    throw new Error("qualification skill routing declares no usable routed project skills");
  }
  const names = [...new Set(values.map(value => value.split(":")[0]))].sort();
  if (names.some(name => !/^[A-Za-z0-9._-]+$/.test(name))) throw new Error("qualification skill routing contains an unsafe skill name");
  const skills = [];
  for (const name of names) {
    const source = path.join(root, ".agents", "skills", name), target = path.join(workspaceRoot, ".agents", "skills", name);
    if (!fs.existsSync(source)) throw new Error(`qualification project skill is missing: ${name}`);
    if (fs.existsSync(target)) throw new Error(`qualification project skill target already exists: ${name}`);
    const before = qualificationSkillTree(source);
    for (const row of before.rows) {
      const sourceFile = path.join(source, ...row.path.split("/")), targetFile = path.join(target, ...row.path.split("/"));
      fs.mkdirSync(path.dirname(targetFile), {recursive: true});
      fs.copyFileSync(sourceFile, targetFile, fs.constants.COPYFILE_EXCL);
      if (sha256Bytes(fs.readFileSync(targetFile)) !== row.sha256) throw new Error(`qualification project skill copy changed bytes: ${name}/${row.path}`);
    }
    const sourceAfter = qualificationSkillTree(source), copied = qualificationSkillTree(target);
    if (sourceAfter.sha256 !== before.sha256 || copied.sha256 !== before.sha256 || copied.files !== before.files || copied.bytes !== before.bytes) {
      throw new Error(`qualification project skill copy did not preserve exact stable bytes: ${name}`);
    }
    skills.push({name, source, target, sha256: copied.sha256, files: copied.files, bytes: copied.bytes});
  }
  return {routingSha256: sha256Bytes(sourceRoutingBytes), skills};
}

function capabilityFileMetadata(file, label) {
  if (!fs.existsSync(file)) throw new Error(`${label} is missing: ${file}`);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} must be a regular non-symlink file: ${file}`);
  const bytes = fs.readFileSync(file);
  let document;
  try { document = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} is not valid JSON: ${error.message}`); }
  if (!document || typeof document !== "object" || Array.isArray(document) || !document.checkedAt) {
    throw new Error(`${label} has no checkedAt timestamp`);
  }
  return {bytes, sha256: sha256Bytes(bytes), byteLength: bytes.length, checkedAt: String(document.checkedAt)};
}

export function snapshotQualificationCapabilityEvidence({root = ROOT} = {}) {
  const source = path.resolve(root, LLM_CAPABILITY_RELATIVE);
  const first = capabilityFileMetadata(source, "qualification LLM capability evidence");
  const freshness = checkFreshness(root);
  if (freshness.status !== "ok") {
    throw new Error(`qualification LLM capability evidence is not fresh (${freshness.status}${Number.isFinite(freshness.ageDays) ? `, ${freshness.ageDays.toFixed(3)}d old` : ""})`);
  }
  const second = capabilityFileMetadata(source, "qualification LLM capability evidence");
  if (first.sha256 !== second.sha256 || first.byteLength !== second.byteLength) {
    throw new Error("qualification LLM capability evidence changed while acquiring the snapshot");
  }
  return {
    source,
    relativePath: norm(LLM_CAPABILITY_RELATIVE),
    bytes: first.bytes,
    sha256: first.sha256,
    byteLength: first.byteLength,
    checkedAt: first.checkedAt,
    freshness,
  };
}

export function propagateQualificationCapabilityEvidence({root = ROOT, workspaceRoot, snapshot} = {}) {
  if (!workspaceRoot) throw new Error("qualification capability propagation requires a detached workspace root");
  const expectedSource = path.resolve(root, LLM_CAPABILITY_RELATIVE);
  const stable = snapshot || snapshotQualificationCapabilityEvidence({root});
  if (pathKey(stable.source) !== pathKey(expectedSource) || !Buffer.isBuffer(stable.bytes) || !/^[a-f0-9]{64}$/i.test(String(stable.sha256 || ""))) {
    throw new Error("qualification capability snapshot has an invalid source or digest");
  }
  const current = capabilityFileMetadata(expectedSource, "qualification LLM capability evidence");
  if (current.sha256 !== stable.sha256 || current.byteLength !== stable.byteLength || !current.bytes.equals(stable.bytes)) {
    throw new Error("qualification LLM capability evidence changed during workspace fan-out");
  }
  const target = path.join(workspaceRoot, LLM_CAPABILITY_RELATIVE);
  if (fs.existsSync(target)) throw new Error(`qualification LLM capability destination already exists: ${target}`);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temporary = path.join(path.dirname(target), `.llm_capabilities.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, stable.bytes, {flag: "wx"});
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, {force: true}); } catch { /* preserve the primary propagation error */ }
    throw new Error(`qualification LLM capability propagation failed: ${error.message}`);
  }
  const copied = capabilityFileMetadata(target, "propagated qualification LLM capability evidence");
  if (copied.sha256 !== stable.sha256 || copied.byteLength !== stable.byteLength || !copied.bytes.equals(stable.bytes)) {
    throw new Error("propagated qualification LLM capability evidence failed byte verification");
  }
  const freshness = checkFreshness(workspaceRoot);
  if (freshness.status !== "ok") throw new Error(`propagated qualification LLM capability evidence is not fresh (${freshness.status})`);
  return {
    source: stable.source,
    destination: path.resolve(target),
    relativePath: stable.relativePath,
    sourceSha256: stable.sha256,
    destinationSha256: copied.sha256,
    byteLength: stable.byteLength,
    checkedAt: stable.checkedAt,
    freshness,
  };
}

export function propagateQualificationYtDlp({
  root = ROOT,
  workspaceRoot,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
} = {}) {
  if (!workspaceRoot) throw new Error("qualification yt-dlp propagation requires a detached workspace root");
  const target = ytDlpSpec(workspaceRoot, { platform, arch });
  const runtimeName = path.basename(target.executable);
  const localSource = path.join(root, "build", "runtime", "bin", runtimeName);
  const configured = String(env.BUILD1_QUALIFICATION_YT_DLP_SOURCE || "").trim();
  if (configured && !path.isAbsolute(configured)) {
    throw new Error("BUILD1_QUALIFICATION_YT_DLP_SOURCE must be an absolute file path");
  }
  const source = path.resolve(configured || localSource);
  if (configured && pathInside(root, source, { platform }) && pathKey(source, { platform }) !== pathKey(localSource, { platform })) {
    throw new Error("BUILD1_QUALIFICATION_YT_DLP_SOURCE must be outside the repository unless it is the root-local pinned runtime artifact");
  }
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error(`qualification yt-dlp source is missing: ${source}`);
  }
  const actualSha256 = sha256Bytes(fs.readFileSync(source));
  if (actualSha256 !== target.sha256) {
    throw new Error(`qualification yt-dlp source checksum mismatch (${actualSha256} != ${target.sha256})`);
  }
  fs.mkdirSync(path.dirname(target.executable), { recursive: true });
  fs.copyFileSync(source, target.executable, fs.constants.COPYFILE_EXCL);
  if (platform !== "win32") fs.chmodSync(target.executable, 0o755);
  const copiedSha256 = sha256Bytes(fs.readFileSync(target.executable));
  if (copiedSha256 !== target.sha256) {
    fs.rmSync(target.executable, { force: true });
    throw new Error("qualification yt-dlp copy failed checksum verification");
  }
  return { installed: true, source, path: target.executable, sha256: copiedSha256, version: target.version };
}

export async function provisionQualificationYtDlpSource({
  root = ROOT,
  outputPath,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
  spawn,
} = {}) {
  if (!path.isAbsolute(String(outputPath || ""))) throw new Error("qualification yt-dlp provisioning requires an absolute output path");
  const resolvedOutput = path.resolve(outputPath);
  if (pathInside(root, resolvedOutput, { platform })) throw new Error("qualification yt-dlp provisioning output must be outside the repository");
  const installed = await ensureYtDlp(root, { platform, arch, executablePath: resolvedOutput, fetchImpl, spawn });
  if (!installed.ok) throw new Error(`qualification yt-dlp provisioning failed: ${installed.reason || "unknown error"}`);
  return { path: installed.path, sha256: installed.sha256, version: installed.version, provisioned: installed.provisioned === true };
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

function validateExecutionReceiptHead(doc, expectedHead, label = "qualification execution") {
  const expected = String(expectedHead || "").trim().toLowerCase();
  const actual = String(doc?.gitHead || "").trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(expected) || actual !== expected) {
    throw new Error(`${label} receipt is not bound to detached exact HEAD ${expected || "<missing>"}`);
  }
  return actual;
}

function processToken(runId, phase, row, suffix = "") {
  return safeName(`${runId}-${phase}-${row.canonicalEpisode}-${suffix}-${crypto.randomUUID()}`);
}

export function spawnQualificationProcess(command, args, { cwd, env = process.env, timeoutMs = DEFAULT_PROCESS_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    const startedAtMs = Date.now();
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
      const finishedAtMs = Date.now();
      resolve({
        status,
        signal: signal || null,
        stdout,
        stderr,
        pid: child.pid,
        timedOut,
        startedAtMs,
        finishedAtMs,
        startedAt: new Date(startedAtMs).toISOString(),
        finishedAt: new Date(finishedAtMs).toISOString(),
      });
    });
  });
}

function proofFileSha256(file) {
  return sha256Bytes(fs.readFileSync(file));
}

function proofJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function writeProofJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function qualificationMechanismRoot(proofRoot, type) {
  const target = path.join(proofRoot, safeName(type));
  fs.mkdirSync(target, {recursive: true});
  return target;
}

function prove429Backoff(root, nowMs) {
  const provider = "build1-qualification-fixture";
  const model = "ep905-mechanism";
  const endpoint = "qualification";
  const retryAfterSeconds = 120;
  const observation = observeProviderResponse({
    provider,
    model,
    endpoint,
    scope: "project-model-endpoint",
    status: 429,
    headers: {"Retry-After": String(retryAfterSeconds)},
    nowMs,
  });
  if (observation?.classification !== "rate-limited" || observation.retryAfterMs !== retryAfterSeconds * 1000) {
    throw new Error("EP905 429 fidelity proof did not parse Retry-After into the production provider observation");
  }
  const recorded = recordProviderBackoff(root, {
    provider,
    model,
    endpoint,
    scope: "project-model-endpoint",
    status: 429,
    classification: observation.classification,
    retryAfterMs: observation.retryAfterMs,
    eligibleAt: observation.eligibleAt,
    observedAt: observation.observedAt,
    nowMs,
    source: "build1-qualification-fidelity",
  });
  const cooling = providerBackoffSnapshot(root, {provider, model, endpoint, nowMs: nowMs + 1});
  const blocked = reserveProviderDispatch(root, {provider, model, endpoint, nowMs: nowMs + 1, ttlMs: 1000});
  const afterMs = Date.parse(recorded.modelEligibleAt) + 1;
  const recovered = providerBackoffSnapshot(root, {provider, model, endpoint, nowMs: afterMs});
  const admitted = reserveProviderDispatch(root, {provider, model, endpoint, nowMs: afterMs, ttlMs: 1000});
  if (admitted.acquired) releaseProviderDispatch(root, admitted.dispatchId);
  if (!cooling.modelCooling || blocked.acquired || recovered.modelCooling || !admitted.acquired) {
    throw new Error("EP905 429 fidelity proof did not durably block then re-admit provider dispatch across Retry-After");
  }
  const stateFile = path.join(root, "build", "runtime", "provider_rate_limit_state.json");
  if (!fs.existsSync(stateFile)) throw new Error("EP905 429 fidelity proof did not persist the provider backoff ledger");
  return {
    mechanism: "provider-rate-limit-ledger",
    status: "PASS",
    retryAfterMs: observation.retryAfterMs,
    eligibleAt: recorded.modelEligibleAt,
    coolingBeforeEligibility: true,
    dispatchBlockedBeforeEligibility: true,
    coolingAfterEligibility: false,
    dispatchAdmittedAfterEligibility: true,
    durableState: {path: norm(path.relative(root, stateFile)), sha256: proofFileSha256(stateFile)},
    truthBoundary: EP905_MECHANISM_TRUTH_BOUNDARY,
  };
}

async function closeServer(server) {
  try { server.closeAllConnections?.(); } catch {}
  await new Promise(resolve => {
    try { server.close(() => resolve()); }
    catch { resolve(); }
  });
}

async function proveProviderTimeoutAbort() {
  let requestSeen = false;
  let socketClosed = false;
  let socketCloseResolve;
  const socketClose = new Promise(resolve => { socketCloseResolve = resolve; });
  const server = http.createServer(req => {
    requestSeen = true;
    req.socket.once("close", () => { socketClosed = true; socketCloseResolve(); });
    // Deliberately never emit response headers: requestJson's production AbortController must end
    // this synthetic loopback request at its configured provider timeout.
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const timeoutMs = 75;
  const startedAtMs = Date.now();
  let caught = null;
  try {
    await requestJson(`http://127.0.0.1:${address.port}/qualification-timeout`, {}, timeoutMs, 1);
  } catch (error) {
    caught = error;
  } finally {
    await Promise.race([socketClose, new Promise(resolve => setTimeout(resolve, 250))]);
    await closeServer(server);
  }
  const elapsedMs = Date.now() - startedAtMs;
  const aborted = caught?.name === "AbortError" || /abort/i.test(String(caught?.message || ""));
  if (!requestSeen || !caught || !aborted || elapsedMs < 25 || elapsedMs > 3000) {
    throw new Error("EP905 provider-timeout fidelity proof did not exercise the production AbortController timeout boundary");
  }
  return {
    mechanism: "http-abort-controller",
    status: "PASS",
    timeoutMs,
    elapsedMs,
    requestSeen,
    aborted,
    socketClosed,
    errorName: caught.name || null,
    truthBoundary: EP905_MECHANISM_TRUTH_BOUNDARY,
  };
}

function proveStaleCacheInvalidation(root, nowMs) {
  const cacheDir = path.join(root, "build", "task_cache", "provider_search");
  fs.mkdirSync(cacheDir, {recursive: true});
  const staleFile = path.join(cacheDir, "qualification-stale.json");
  const freshFile = path.join(cacheDir, "qualification-fresh.json");
  writeProofJson(staleFile, {schemaVersion: 1, result: {identity: "stale"}});
  writeProofJson(freshFile, {schemaVersion: 1, result: {identity: "fresh"}});
  const ttlMs = 1000;
  const staleAt = new Date(nowMs - 5 * ttlMs);
  const freshAt = new Date(nowMs - Math.floor(ttlMs / 4));
  fs.utimesSync(staleFile, staleAt, staleAt);
  fs.utimesSync(freshFile, freshAt, freshAt);
  const freshBefore = proofFileSha256(freshFile);
  const swept = sweepExpiredProviderSearchCache({root, now: nowMs, ttlMs, maxDeletes: 10, maxScans: 20});
  if (fs.existsSync(staleFile) || !fs.existsSync(freshFile) || proofFileSha256(freshFile) !== freshBefore || swept.expired < 1 || swept.deleted < 1) {
    throw new Error("EP905 stale-cache fidelity proof did not invalidate only the expired provider-search cache entry");
  }
  return {
    mechanism: "provider-search-cache-ttl",
    status: "PASS",
    ttlMs,
    expiredEntryRemoved: true,
    freshEntryPreserved: true,
    sweep: {scanned: swept.scanned, expired: swept.expired, deleted: swept.deleted, skipped: swept.skipped, bounded: swept.bounded},
    freshEntrySha256: freshBefore,
    truthBoundary: EP905_MECHANISM_TRUTH_BOUNDARY,
  };
}

function checkpointOrder({episode, id, stage, stepId, packageScript, dependencies = [], status = "completed", attempts = 1, claimedLeaseId = null} = {}) {
  return {
    id,
    schemaVersion: 1,
    episode,
    stage,
    type: "RUN_STAGE_WORKFLOW",
    inputs: {stepId, packageScript, args: []},
    inputHashes: {},
    dependencies,
    allowedCapabilities: [],
    completionContract: {},
    attemptPolicy: {maxAttempts: 2},
    status,
    attempts,
    claimedBy: status === "claimed" ? "qualification-worker-before-restart" : null,
    claimedPid: status === "claimed" ? process.pid : null,
    claimedLeaseId: status === "claimed" ? claimedLeaseId : null,
    claimedAt: status === "claimed" ? new Date(Date.now() - 1000).toISOString() : null,
    nextEligibleAt: null,
    result: status === "completed" ? {value: {ok: true}, evidence: []} : null,
    failure: null,
    createdAt: new Date(Date.now() - 2000).toISOString(),
    updatedAt: new Date(Date.now() - 1000).toISOString(),
  };
}

function proveInterruptedCheckpointResume(root) {
  const episode = "EP905";
  const jobId = "build1-qualification-checkpoint-resume";
  const checkpointOutput = "build/qualification-checkpoint/s16-output.json";
  writeProofJson(path.join(root, checkpointOutput), {episode, checkpoint: "durable-s16"});
  const s16Step = {id: "qualification-checkpoint", kind: "deterministic-producer", packageScript: "fixture:checkpoint", args: [], artifact: checkpointOutput};
  const s17Step = {id: "qualification-resume", kind: "deterministic-producer", packageScript: "fixture:resume", args: [], artifact: "build/qualification-checkpoint/s17-output.json"};
  const map = {stages: [
    {id: "S16", requires: [], outerSupervisor: {workflow: [s16Step]}},
    {id: "S17", requires: ["S16"], outerSupervisor: {workflow: [s17Step]}},
  ]};
  const completedId = "WO-EP905-S16-QUALIFICATION-CHECKPOINT";
  const interruptedId = "WO-EP905-S17-QUALIFICATION-INTERRUPTED";
  const storeFile = path.join(root, "production", "jobs", jobId, "work_orders.json");
  fs.mkdirSync(path.dirname(storeFile), {recursive: true});
  writeProofJson(storeFile, {
    schemaVersion: 1,
    episode,
    jobId,
    updatedAt: new Date().toISOString(),
    orders: {
      [completedId]: checkpointOrder({episode, id: completedId, stage: "S16", stepId: s16Step.id, packageScript: s16Step.packageScript}),
      [interruptedId]: checkpointOrder({episode, id: interruptedId, stage: "S17", stepId: s17Step.id, packageScript: s17Step.packageScript, dependencies: [completedId], status: "claimed", claimedLeaseId: "qualification-lease-before-restart"}),
    },
    history: [],
    sourceStrategyRequeues: {},
  });
  const snapshot = {job: {episode, jobId}, map};
  const adopted = reconcileWorkflowResumeCursor({root, snapshot, mutate: true});
  if (!adopted.adopted.includes(completedId)) throw new Error("EP905 interrupted-checkpoint fidelity proof could not persist the completed workflow checkpoint");
  const afterAdoption = proofJson(storeFile);
  const checkpoint = afterAdoption.orders?.[completedId]?.result?.workflowCheckpoint;
  if (checkpoint?.kind !== WORKFLOW_RESUME_CHECKPOINT_KIND) throw new Error("EP905 interrupted-checkpoint fidelity proof lacks a durable workflow checkpoint");
  const reconciled = reconcileWorkOrders({root, episode, jobId, currentLeaseId: "qualification-lease-after-restart"});
  const current = reconcileWorkflowResumeCursor({root, snapshot, mutate: false});
  const completed = reconciled.orders?.[completedId];
  const resumed = reconciled.orders?.[interruptedId];
  const reclaimed = reconciled.history.some(event => event?.event === "superseded-supervisor-lease-recovered" && event.orderId === interruptedId);
  if (completed?.status !== "completed" || resumed?.status !== "ready" || !reclaimed || current.valid !== 1 || current.invalidated.length || current.cascaded.length) {
    throw new Error("EP905 interrupted-checkpoint fidelity proof did not preserve the durable checkpoint while reclaiming only the interrupted successor");
  }
  return {
    mechanism: "durable-workflow-checkpoint-resume",
    status: "PASS",
    completedOrderId: completedId,
    interruptedOrderId: interruptedId,
    checkpoint: {
      kind: checkpoint.kind,
      stepContractSha256: checkpoint.stepContractSha256,
      inputProjectionSha256: checkpoint.inputProjectionSha256,
      outputProjectionSha256: checkpoint.outputProjectionSha256,
    },
    completedCheckpointPreserved: true,
    interruptedSuccessorReclaimed: true,
    successorStatusAfterRestart: resumed.status,
    recoveryEvent: "superseded-supervisor-lease-recovered",
    truthBoundary: EP905_MECHANISM_TRUTH_BOUNDARY,
  };
}

export async function runEp905MechanismProof({type, proofRoot, nowMs = Date.now()} = {}) {
  if (!EP905_PACKAGE_FAULT_SEQUENCE.includes(type)) throw new Error(`unsupported EP905 mechanism proof ${String(type || "")}`);
  if (!path.isAbsolute(String(proofRoot || ""))) throw new Error("EP905 mechanism proof requires an absolute isolated proof root");
  const root = qualificationMechanismRoot(proofRoot, type);
  const proof = type === "provider-429"
    ? prove429Backoff(root, nowMs)
    : type === "provider-timeout"
      ? await proveProviderTimeoutAbort()
      : type === "stale-cache"
        ? proveStaleCacheInvalidation(root, nowMs)
        : proveInterruptedCheckpointResume(root);
  return {schemaVersion: 1, type, ...proof};
}

export function qualificationTemporalOverlapProof(runs = []) {
  if (!Array.isArray(runs) || runs.length !== 2) throw new Error("qualification temporal overlap proof requires exactly two process windows");
  const rows = runs.map(run => {
    const startedAtMs = Number(run?.processWindow?.startedAtMs);
    const finishedAtMs = Number(run?.processWindow?.finishedAtMs);
    if (run?.processWindow?.observedChildWindow !== true || !Number.isFinite(startedAtMs) || !Number.isFinite(finishedAtMs) || finishedAtMs <= startedAtMs) {
      throw new Error("qualification concurrency child lacks a directly observed process lifetime window");
    }
    return {
      canonicalEpisode: run.canonicalEpisode,
      pid: run.pid,
      processToken: run.token,
      startedAtMs,
      finishedAtMs,
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      observedChildWindow: true,
    };
  });
  const pids = rows.map(row => Number(row.pid));
  const processTokens = rows.map(row => String(row.processToken || "").trim());
  if (pids.some(pid => !Number.isInteger(pid) || pid <= 0) || processTokens.some(token => !token) ||
      new Set(pids).size !== rows.length || new Set(processTokens).size !== rows.length) {
    throw new Error("qualification concurrency requires distinct child PID/process token identities");
  }
  const overlapStartedAtMs = Math.max(...rows.map(row => row.startedAtMs));
  const overlapFinishedAtMs = Math.min(...rows.map(row => row.finishedAtMs));
  const overlapMs = overlapFinishedAtMs - overlapStartedAtMs;
  if (!(overlapMs > 0)) throw new Error("EP902+EP903 concurrency did not prove real temporal overlap between child process lifetimes");
  return {
    status: "PASS",
    overlapMs,
    overlapStartedAt: new Date(overlapStartedAtMs).toISOString(),
    overlapFinishedAt: new Date(overlapFinishedAtMs).toISOString(),
    rows,
    truthBoundary: "Synthetic concurrency integration proof only; never production evidence.",
  };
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

function reconcileApprovedTextEol({ root, workspaceRoot, file, expectedHash } = {}) {
  // Git's text/eol filters can materialize CRLF/LF-only differences between two clean Windows
  // worktrees, while the protected gate manifest intentionally hashes the exact bytes approved on
  // the machine. Reproduce only already-approved UTF-8 source/config/policy bytes for the narrow textual
  // file classes exercised by qualification. This is never a general source-copy path: the parent
  // bytes must already equal the manifest hash and both streams must become byte-identical after
  // CRLF->LF normalization. Semantic drift therefore still fails closed.
  if (!new Set([".mjs", ".json", ".md"]).has(path.extname(String(file || "")).toLowerCase())) return false;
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
    if (reconcileApprovedTextEol({root,workspaceRoot,file,expectedHash:manifest.files[file]})) eolReconciled.push(file);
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
  const advertisedEnv = {
    ...env,
    WASSUP_DOC_DATA_DIR: workspace.dataDir,
    BUILD1_QUALIFICATION_PROCESS_TOKEN: token,
    PRODUCTION_AGENT: env.PRODUCTION_AGENT || "agent",
    BUILD1_QUALIFICATION_CAMPAIGN_ID: "build1-multi-context-s0-s30-v1",
    BUILD1_QUALIFICATION_EPISODE_ID: row.id,
    BUILD1_QUALIFICATION_CANONICAL_EPISODE: row.canonicalEpisode,
  };
  const guarded = qualificationNoEgressEnvironment({ root: workspace.root, env: advertisedEnv, allowLoopback: true });
  if (!guarded.active) throw new Error(`${row.id} qualification campaign process requires an exact seeded identity before execution`);
  return processRunner(process.execPath, args, {
    cwd: workspace.root,
    env: guarded.env,
    timeoutMs,
  });
}

export function createGitQualificationWorkspace({ root = ROOT, head, runId, phase, row, index = 0, capabilitySnapshot = null } = {}) {
  if (!/^[a-f0-9]{40}$/i.test(String(head || ""))) throw new Error("workspace creation requires an exact commit SHA");
  const base = path.join(os.tmpdir(), "wassup-doc-build1-phase1", safeName(runId));
  fs.mkdirSync(base, { recursive: true });
  const workspaceRoot = path.join(base, safeName(`${String(index).padStart(2, "0")}-${phase}-${row.canonicalEpisode}`));
  if (fs.existsSync(workspaceRoot)) throw new Error(`qualification workspace already exists: ${workspaceRoot}`);
  const result = spawnSync("git", qualificationGitArgs(["worktree", "add", "--detach", workspaceRoot, head]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
  if (result.status !== 0) throw new Error(`cannot create isolated qualification worktree: ${String(result.stderr || result.stdout || result.error?.message || "unknown error").trim()}`);
  let gateBaseline;
  let mediaToolchain;
  let projectSkills;
  let capabilityEvidence;
  try {
    gateBaseline = installQualificationGateBaseline({ root, workspaceRoot, head });
    projectSkills = propagateQualificationProjectSkills({ root, workspaceRoot });
    mediaToolchain = propagateQualificationYtDlp({ root, workspaceRoot });
    capabilityEvidence = propagateQualificationCapabilityEvidence({ root, workspaceRoot, snapshot: capabilitySnapshot });
    const sourceModules = path.join(root, "node_modules"), targetModules = path.join(workspaceRoot, "node_modules");
    if (fs.existsSync(sourceModules) && !fs.existsSync(targetModules)) fs.symlinkSync(sourceModules, targetModules, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    const removed = spawnSync("git", qualificationGitArgs(["worktree", "remove", "--force", workspaceRoot]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
    const cleanup = removed.status === 0 ? "" : `; cleanup also failed: ${String(removed.stderr || removed.stdout || removed.error?.message || "unknown error").trim()}`;
    throw new Error(`${error.message}${cleanup}`);
  }
  // Keep the isolated shared-data path short enough for Windows SQLite. The checkout path already
  // carries the full campaign/run identity; duplicating that long identity beneath the checkout
  // can push ledger.sqlite3 past MAX_PATH and turns a healthy cache miss into "unable to open
  // database file" during a fresh-process restart. A per-run digest preserves isolation without
  // copying the long run id into every path component.
  const dataKey = crypto.createHash("sha256").update(String(runId)).digest("hex").slice(0, 16);
  const dataDir = path.join(os.tmpdir(), "wdb1-data", dataKey, String(index));
  fs.mkdirSync(dataDir, { recursive: true });
  let cleaned = false;
  return {
    root: workspaceRoot,
    dataDir,
    gateBaseline,
    mediaToolchain,
    projectSkills,
    capabilityEvidence,
    async cleanup() {
      if (cleaned) return;
      cleaned = true;
      const removed = spawnSync("git", qualificationGitArgs(["worktree", "remove", "--force", workspaceRoot]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
      if (removed.status !== 0) {
        spawnSync("git", qualificationGitArgs(["worktree", "prune"]), { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
        throw new Error(`cannot remove qualification worktree ${workspaceRoot}: ${String(removed.stderr || removed.stdout || removed.error?.message || "unknown error").trim()}`);
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function snapshotPath(runRoot, phase, row, label) {
  return path.join(runRoot, safeName(phase), row.canonicalEpisode, `${safeName(label)}.json`);
}

function validateStoppedExecution(doc, { row, campaignId, stopBefore, afterStage, processToken: token, expectedHead }) {
  validateReceiptIdentity(doc, row, campaignId);
  validateExecutionReceiptHead(doc, expectedHead, `${row.id} restart stop`);
  if (doc.status !== "STOPPED" || doc.stopBefore !== stopBefore || doc.processToken !== token ||
      doc.canaryOutcome?.status !== "stopped" || doc.canaryOutcome?.reason !== "stop-before" ||
      doc.canaryOutcome?.nextStage !== stopBefore || doc.canaryOutcome?.lastProgressStage !== afterStage) {
    throw new Error(`${row.id} restart stop proof is not exact after ${afterStage}`);
  }
}

function validateCompletedExecution(doc, { row, campaignId, processToken: token, expectedHead }) {
  validateReceiptIdentity(doc, row, campaignId);
  validateExecutionReceiptHead(doc, expectedHead, `${row.id} terminal qualification`);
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

function isExactTypedS15MaterializationContinuation(doc, { row, campaignId, processToken: token, expectedHead } = {}) {
  try {
    validateReceiptIdentity(doc, row, campaignId);
    validateExecutionReceiptHead(doc, expectedHead, `${row.id} materialization boundary`);
  } catch {
    return false;
  }
  const outcome = doc?.canaryOutcome, result = outcome?.result;
  return doc.status === "FAILED" && doc.processToken === token && Number(doc.exitCode) === 1 &&
      doc.terminalCompletion?.ok === false && doc.terminalCompletion?.reason === "runner-exit-nonzero" &&
      outcome?.status === "no-progress" && outcome?.reason === "unchanged-boundary" && outcome?.nextStage === "S15" &&
      result?.status === "progressed" && result?.stage === "S14" && result?.nextStage === "S15" &&
      result?.materializationRecovery === true && Number.isInteger(Number(result?.materializedPairs)) &&
      Number(result.materializedPairs) >= 1 && Number(result.materializedPairs) <= 32;
}

export function validateMaterializationContinuationExecution(doc, { row, campaignId, processToken: token, expectedHead } = {}) {
  if (!isExactTypedS15MaterializationContinuation(doc, {row, campaignId, processToken: token, expectedHead})) {
    throw new Error(`${row.id} nonzero terminal receipt is not an exact typed S15 materialization continuation`);
  }
  const result = doc.canaryOutcome.result;
  return {materializedPairs: Number(result.materializedPairs)};
}

function terminalQualificationFailureError(row, result, doc = null) {
  const outcome = doc?.canaryOutcome;
  const classification = String(outcome?.reason || outcome?.result?.status || outcome?.status || "").trim();
  const nextStage = String(outcome?.nextStage || "").trim();
  const context = classification ? `${classification}${nextStage ? ` at ${nextStage}` : ""}` : "";
  const detail = String(result?.stderr || result?.stdout || doc?.stderrTail || doc?.stdoutTail || "").slice(-4000);
  return new Error(`${row.id} terminal qualification process failed${context ? ` (${context})` : ""}${detail ? `: ${detail}` : ""}`);
}

function normalizedMaterializationPairs(pairs = []) {
  const normalized = (Array.isArray(pairs) ? pairs : []).map(row => ({
    name: String(row?.name || "").trim(),
    candidateId: String(row?.candidateId || "").trim(),
  })).filter(row => row.name && row.candidateId).sort((a, b) => a.name.localeCompare(b.name) || a.candidateId.localeCompare(b.candidateId));
  if (!normalized.length || new Set(normalized.map(row => `${row.name}\u0000${row.candidateId}`)).size !== normalized.length) return null;
  return normalized;
}

function materializationPairSetSha256(pairs = []) {
  const normalized = normalizedMaterializationPairs(pairs);
  return normalized ? sha256Bytes(JSON.stringify(normalized)) : null;
}

function validateRetainedMaterializationSummary({workspace, row, jobId, recovery, expected = null} = {}) {
  const dispatchSummaryPath = norm(recovery?.dispatchSummaryPath || "");
  const dispatchSummarySha256 = String(recovery?.dispatchSummarySha256 || "").trim().toLowerCase();
  const recoveryId = String(recovery?.recoveryId || "").trim();
  const recoveryToken = String(recovery?.recoveryToken || "").trim();
  const frontierDigest = String(recovery?.frontierDigest || "").trim().toLowerCase();
  if (!dispatchSummaryPath || path.isAbsolute(dispatchSummaryPath) || dispatchSummaryPath.split("/").includes("..") ||
      !/^[a-f0-9]{64}$/.test(dispatchSummarySha256) || !recoveryId || !recoveryToken || !/^[a-f0-9]{64}$/.test(frontierDigest)) {
    throw new Error(`${row.id} materialization generation seal is missing or malformed`);
  }
  if (expected && (dispatchSummaryPath !== expected.dispatchSummaryPath || dispatchSummarySha256 !== expected.dispatchSummarySha256 ||
      recoveryId !== expected.recoveryId || recoveryToken !== expected.recoveryToken || frontierDigest !== expected.frontierDigest)) {
    throw new Error(`${row.id} materialization sparse follow-up did not consume the exact sealed materialization generation`);
  }
  const summaryFile = path.resolve(workspace.root, ...dispatchSummaryPath.split("/"));
  if (!pathInside(workspace.root, summaryFile) || !fs.existsSync(summaryFile) || !fs.statSync(summaryFile).isFile() ||
      sha256Bytes(fs.readFileSync(summaryFile)).toLowerCase() !== dispatchSummarySha256) {
    throw new Error(`${row.id} retained materialization dispatch summary bytes are missing or drifted`);
  }
  const summary = readJson(summaryFile);
  if (summary?.schemaVersion !== 1 || summary?.kind !== "s15-materialization-followup-dispatch-summary-v1" || summary?.status !== "read-only-plan" ||
      summary?.episode !== row.canonicalEpisode || summary?.jobId !== jobId || summary?.stage !== "S15" || summary?.batchHash !== recovery?.batchHash ||
      summary?.recoveryId !== recoveryId || String(summary?.recoveryToken || "") !== recoveryToken ||
      String(summary?.frontierDigest || "").toLowerCase() !== frontierDigest ||
      String(summary?.materializationRequestSha256 || "").toLowerCase() !== String(recovery?.requestSha256 || "").toLowerCase() ||
      summary?.transmissionOpened !== false || Number(summary?.providerCalls || 0) !== 0 || Number(summary?.networkRequests || 0) !== 0 ||
      summary?.adaptiveWidening !== false || summary?.broadReplayForbidden !== true) {
    throw new Error(`${row.id} retained materialization dispatch summary identity is stale or foreign`);
  }
  const generationId = /^[a-f0-9]{64}$/i.test(String(recovery?.generationId || "")) ? String(recovery.generationId).toLowerCase() : null;
  if ((generationId && String(summary?.materializationGenerationId || "").toLowerCase() !== generationId) ||
      (!generationId && summary?.materializationGenerationId != null)) {
    throw new Error(`${row.id} retained materialization dispatch summary generation identity is stale or foreign`);
  }
  return {dispatchSummaryPath, dispatchSummarySha256, recoveryId, recoveryToken, frontierDigest, generationId};
}

export function validateQualificationMaterializationContinuation({ workspace, row, doc } = {}) {
  const seed = readJson(seedReceiptFile(workspace, row));
  validateReceiptIdentity(seed, row, "build1-multi-context-s0-s30-v1");
  if (!seed.jobId || !/^[A-Za-z0-9._-]+$/.test(String(seed.jobId))) throw new Error(`${row.id} materialization continuation has no exact seeded job identity`);
  const jobFile = path.join(workspace.root, "production", "jobs", seed.jobId, "job.json");
  if (!fs.existsSync(jobFile) || !fs.statSync(jobFile).isFile()) throw new Error(`${row.id} materialization continuation job is unavailable`);
  const job = readJson(jobFile), state = job?.state || {}, recovery = state.materializationRecovery;
  const pairSet = normalizedMaterializationPairs(recovery?.pairSet);
  const pairSetSha256 = materializationPairSetSha256(pairSet);
  const sparseReviewFile = norm(recovery?.sparseReviewFile || "");
  if (job.jobId !== seed.jobId || job.episode !== row.canonicalEpisode || state.status !== "claimed" || state.lastProgressStage !== "S14" ||
      recovery?.stage !== "S14" || recovery?.reviewPending !== true || Number(recovery?.pairs) !== Number(doc?.canaryOutcome?.result?.materializedPairs) ||
      Number(recovery?.attempts) !== 1 || Number(recovery?.maxAttempts) !== 1 || !/^[a-f0-9]{64}$/i.test(String(recovery?.requestSha256 || "")) ||
      sparseReviewFile !== "assets/history/_review/typed_frontier_review.json" ||
      !pairSet || pairSet.length !== Number(recovery?.pairs) || !/^[a-f0-9]{64}$/i.test(String(pairSetSha256 || ""))) {
    throw new Error(`${row.id} typed S15 materialization state is not current and one-shot`);
  }
  const map = readJson(path.join(workspace.root, MAP_FILE));
  const stage = map?.stages?.find(candidate => candidate?.id === "S15");
  const workflowToken = materializationFollowupWorkflowToken({root: workspace.root, job, stage});
  if (!workflowToken) throw new Error(`${row.id} typed S15 materialization request/marker identity is stale or malformed`);
  const markerFile = path.resolve(workspace.root, ...sparseReviewFile.split("/"));
  const marker = readJson(markerFile);
  const seal = validateRetainedMaterializationSummary({workspace, row, jobId: seed.jobId, recovery});
  if (String(marker?.recoveryId || "") !== seal.recoveryId ||
      String(marker?.frontierDigest || "").trim().toLowerCase() !== seal.frontierDigest ||
      norm(marker?.dispatchSummaryPath || "") !== seal.dispatchSummaryPath ||
      String(marker?.dispatchSummarySha256 || "").trim().toLowerCase() !== seal.dispatchSummarySha256) {
    throw new Error(`${row.id} typed S15 materialization durable seal differs from the exact live marker seal`);
  }
  if (seal.recoveryToken !== workflowToken) throw new Error(`${row.id} typed S15 materialization durable recovery token is foreign to the sealed workflow identity`);
  return {jobId: seed.jobId, workflowToken, requestSha256: String(recovery.requestSha256).toLowerCase(), batchHash: recovery.batchHash,
    materializedPairs: Number(recovery.pairs), pairs: Number(recovery.pairs), attempts: Number(recovery.attempts), maxAttempts: Number(recovery.maxAttempts),
    sparseReviewFile, pairSet, pairSetSha256, ...seal};
}

function validateQualificationMaterializationSealConsumed({workspace, row, generation} = {}) {
  const seed = readJson(seedReceiptFile(workspace, row));
  const jobFile = path.join(workspace.root, "production", "jobs", seed.jobId, "job.json");
  const job = readJson(jobFile), state = job?.state || {}, recovery = state.materializationRecovery || {};
  const markerRel = norm(generation?.sparseReviewFile || ""), markerFile = markerRel ? path.resolve(workspace.root, ...markerRel.split("/")) : null;
  const currentGenerationId = /^[a-f0-9]{64}$/i.test(String(recovery?.generationId || "")) ? String(recovery.generationId).toLowerCase() : null;
  if (!generation || job.jobId !== generation.jobId || job.episode !== row.canonicalEpisode || recovery.reviewPending !== false || !recovery.consumedAt ||
      !markerRel || !markerFile || !pathInside(workspace.root, markerFile) || fs.existsSync(markerFile) ||
      String(recovery.requestSha256 || "").toLowerCase() !== generation.requestSha256 || recovery.batchHash !== generation.batchHash ||
      norm(recovery.sparseReviewFile || "") !== markerRel || Number(recovery.attempts) !== generation.attempts || Number(recovery.maxAttempts) !== generation.maxAttempts ||
      Number(recovery.pairs) !== generation.pairs || currentGenerationId !== (generation.generationId || null) ||
      materializationPairSetSha256(recovery.pairSet) !== generation.pairSetSha256) {
    throw new Error(`${row.id} materialization sparse follow-up did not consume the exact sealed materialization generation`);
  }
  validateRetainedMaterializationSummary({workspace, row, jobId: generation.jobId, recovery, expected: generation});
  return {job, state, recovery};
}
export function validateQualificationSparseMaterializationFollowupIncomplete({workspace, row, doc, processToken, generation, expectedHead} = {}) {
  validateExecutionReceiptHead(doc, expectedHead, `${row.id} sparse materialization follow-up`);
  const outcome = doc?.canaryOutcome;
  const result = outcome?.result;
  const expectedReason = String(result?.reason || result?.status || "").trim();
  const terminalExhaustion = outcome?.status === "failed" && Boolean(expectedReason) &&
    String(outcome?.reason || "").trim() === expectedReason && outcome?.nextStage === "S15" &&
    result?.status === "failed-nonretryable" && result?.stage === "S15";
  const successorRebound = outcome?.status === "no-progress" && outcome?.reason === "unchanged-boundary" && outcome?.nextStage === "S15" &&
    result?.status === "progressed" && result?.stage === "S15" && result?.nextStage === "S15" &&
    result?.reason === "typed-review-successor-rebound" && typeof result?.recoveryToken === "string" && result.recoveryToken.length > 0;
  // A valid S15 consumer may finish the one-shot frontier materialization in the same bounded
  // child that entered the continuation. Its canary reports a deterministic S14 -> S15 recovery
  // as no-progress/unchanged-boundary rather than manufacturing a second terminal failure. Admit
  // only this exact three-pair shape; the durable seal/consumption checks below still bind the
  // request, pair set, batch and exact head.
  const materializationRecovery = outcome?.status === "no-progress" && outcome?.reason === "unchanged-boundary" && outcome?.nextStage === "S15" &&
    result?.status === "progressed" && result?.stage === "S14" && result?.nextStage === "S15" &&
    result?.reason === "materializationRecovery" && Number(result?.materializedPairs) === 3 &&
    Number(generation?.materializedPairs) === 3 && Number(generation?.pairs) === 3 &&
    Array.isArray(generation?.pairSet) && generation.pairSet.length === 3;
  if (!generation || doc?.status !== "FAILED" || Number(doc?.exitCode) !== 1 || doc?.processToken !== processToken ||
      doc?.terminalCompletion?.ok !== false || doc?.terminalCompletion?.reason !== "runner-exit-nonzero" ||
      (!terminalExhaustion && !successorRebound && !materializationRecovery)) {
    throw new Error(`${row.id} materialization sparse follow-up is not an exact incomplete S15 boundary`);
  }
  const {job, state, recovery} = validateQualificationMaterializationSealConsumed({workspace, row, generation});
  if (terminalExhaustion) {
    if (state.status !== "failed-nonretryable" || state.lastProgressStage !== "S14" || state.failure?.stage !== "S15" ||
        state.failure?.classification !== "review-resourcing-exhausted") {
      throw new Error(`${row.id} materialization sparse follow-up did not preserve the exact incomplete S15 job boundary`);
    }
    return {jobId: job.jobId, requestSha256: generation.requestSha256, pairSetSha256: generation.pairSetSha256, consumedAt: recovery.consumedAt,
      handoffKind: "terminal-exhaustion"};
  }
  if (materializationRecovery) {
    return {jobId: job.jobId, requestSha256: generation.requestSha256, pairSetSha256: generation.pairSetSha256, consumedAt: recovery.consumedAt,
      handoffKind: "materialization-recovery", materializedPairs: generation.materializedPairs};
  }
  const terminal = state.terminalRecovery || {}, progress = state.terminalRecoveryProgress || {};
  const preservedFailure = [...(state.failureHistory || [])].reverse().find(entry => entry?.stage === "S15" &&
    entry?.classification === "review-resourcing-exhausted" && entry?.message === "typed review-gap frontier exhausted; generic S15 replay and terminal conversion withheld");
  const failureForFingerprint = preservedFailure ? Object.fromEntries(Object.entries(preservedFailure).filter(([key]) => key !== "preservedAt")) : null;
  const preservedFailureFingerprint = failureForFingerprint ? sha256Bytes(JSON.stringify(failureForFingerprint)) : null;
  const manifestRel = norm(terminal.manifestPath || ""), manifestFile = manifestRel ? path.resolve(workspace.root, manifestRel) : null;
  const manifest = manifestFile && pathInside(workspace.root, manifestFile) && fs.existsSync(manifestFile) && fs.statSync(manifestFile).isFile()
    ? readJson(manifestFile) : null;
  const manifestSha256 = manifestFile && manifest ? sha256Bytes(fs.readFileSync(manifestFile)) : null;
  const exactIdentity = ["manifestPath", "manifestSha256", "recoveryId", "recoveryToken", "frontierDigest"].every(field =>
    terminal[field] && terminal[field] === progress[field]);
  if (state.status !== "claimed" || state.lastProgressStage !== "S14" || state.failure != null || !preservedFailure ||
      terminal.stage !== "S15" || terminal.reason !== S15_EXACT_CONTINUATION_REASON || terminal.recoveryContract !== S15_EXACT_CONTINUATION_CONTRACT ||
      progress.stage !== "S15" || !progress.successorCompiledAt || !exactIdentity || result.recoveryToken !== terminal.recoveryToken ||
      terminal.batchHash !== generation.batchHash || terminal.batchHash !== recovery.batchHash ||
      !/^[a-f0-9]{40}$/i.test(String(doc?.gitHead || "")) || terminal.authorityCommit !== doc.gitHead || terminal.failureEngineCommit !== doc.gitHead ||
      preservedFailure?.engineContract?.commit !== doc.gitHead || !preservedFailureFingerprint || terminal.failureFingerprint !== preservedFailureFingerprint ||
      !manifest || manifestSha256 !== terminal.manifestSha256 ||
      manifest.schemaVersion !== 1 || manifest.kind !== "s15-exact-recovery-continuation" || !["prepared", "activated"].includes(manifest.status) ||
      manifest.episode !== row.canonicalEpisode || manifest.stage !== "S15" || manifest.recoveryId !== terminal.recoveryId ||
      manifest.recoveryToken !== terminal.recoveryToken || manifest.frontierDigest !== terminal.frontierDigest || manifest.batchHash !== terminal.batchHash) {
    throw new Error(`${row.id} materialization sparse successor did not preserve the exact S15 continuation identity`);
  }
  return {jobId: job.jobId, requestSha256: generation.requestSha256, pairSetSha256: generation.pairSetSha256, consumedAt: recovery.consumedAt,
    handoffKind: "successor-rebound", successorRecoveryToken: terminal.recoveryToken, successorManifestPath: manifestRel, successorManifestSha256: manifestSha256};
}

function materializationContinuationSummary(generations) {
  if (!generations.length) return null;
  const first = generations[0];
  return {
    schemaVersion: 1,
    initialProcessToken: first.initialProcessToken,
    initialProcessId: first.initialProcessId,
    continuationProcessToken: first.continuationProcessToken,
    continuationProcessId: first.continuationProcessId,
    workflowToken: first.workflowToken,
    requestSha256: first.requestSha256,
    batchHash: first.batchHash,
    materializedPairs: first.materializedPairs,
    receipt: first.receipt,
    generations: generations.map(row => ({...row})),
  };
}

async function runToTerminalWithMaterializationContinuation({ campaign, workspace, row, runId, phase, runRoot, campaignRunner, tokenSuffix, snapshotLabel, expectedHead, priorProcessTokens = [], priorProcessIds = [] }) {
  if (!Number.isInteger(MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS) || MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS < 1) {
    throw new Error("qualification materialization generation bound is invalid");
  }
  const generations = [];
  const seenRequests = new Set(), seenPairSets = new Set();
  const seenProcessTokens = new Set(priorProcessTokens), seenProcessIds = new Set(priorProcessIds);
  let childSuffix = tokenSuffix;
  let pendingExactGeneration = null;
  let pendingOrdinaryResumeGeneration = null;

  while (true) {
    const token = processToken(runId, phase, row, childSuffix);
    const invokedAtMs = Date.now();
    const result = await campaignRunner({workspace, row, env: {...process.env, WASSUP_DOC_DATA_DIR: workspace.dataDir}, processToken: token});
    const returnedAtMs = Date.now();
    if (result.timedOut) throw new Error(`${row.id} terminal qualification process failed (timeout): ${String(result.stderr || result.stdout).slice(-4000)}`);
    const source = executionReceiptFile(workspace, row);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      if (result.status !== 0) throw new Error(`${row.id} terminal qualification process failed: ${String(result.stderr || result.stdout).slice(-4000)}`);
      throw new Error(`${row.id} terminal qualification process returned without an execution receipt`);
    }
    const doc = readJson(source);
    validateExecutionReceiptHead(doc, expectedHead, `${row.id} terminal qualification`);
    const pid = validateObservedChildProcess(result, doc, `${row.id} terminal qualification`);
    if (seenProcessTokens.has(token) || seenProcessIds.has(pid)) throw new Error(`${row.id} reused a prior qualification child PID/process token identity`);
    seenProcessTokens.add(token);
    seenProcessIds.add(pid);

    if (pendingOrdinaryResumeGeneration) {
      if (token === pendingOrdinaryResumeGeneration.continuationProcessToken || pid === pendingOrdinaryResumeGeneration.continuationProcessId) {
        throw new Error(`${row.id} ordinary S15 resume did not use a fresh process after sparse materialization review`);
      }
      pendingOrdinaryResumeGeneration.ordinaryResumeProcessToken = token;
      pendingOrdinaryResumeGeneration.ordinaryResumeProcessId = pid;
      pendingOrdinaryResumeGeneration = null;
    }

    if (result.status === 0) {
      validateCompletedExecution(doc, {row, campaignId: campaign.campaignId, processToken: token, expectedHead});
      if (pendingExactGeneration) {
        validateQualificationMaterializationSealConsumed({workspace, row, generation: pendingExactGeneration});
        pendingExactGeneration.continuationProcessToken = token;
        pendingExactGeneration.continuationProcessId = pid;
        pendingExactGeneration.completedTerminal = true;
        pendingExactGeneration = null;
      }
      const snapshot = copyImmutableReceipt({source, destination: snapshotPath(runRoot, phase, row, snapshotLabel), expected: parsed => validateCompletedExecution(parsed, {row, campaignId: campaign.campaignId, processToken: token, expectedHead})});
      const observedChildWindow = Number.isFinite(Number(result.startedAtMs)) && Number.isFinite(Number(result.finishedAtMs));
      const startedAtMs = observedChildWindow ? Number(result.startedAtMs) : invokedAtMs;
      const finishedAtMs = observedChildWindow ? Number(result.finishedAtMs) : returnedAtMs;
      if (finishedAtMs < startedAtMs) throw new Error(`${row.id} terminal qualification child has an invalid process lifetime window`);
      return {token, pid, receipt: snapshot, materializationContinuation: materializationContinuationSummary(generations), processWindow: {
        startedAtMs, finishedAtMs, startedAt: new Date(startedAtMs).toISOString(), finishedAt: new Date(finishedAtMs).toISOString(), observedChildWindow,
      }};
    }

    if (Number(result.status) !== 1) throw terminalQualificationFailureError(row, result, doc);

    if (pendingExactGeneration) {
      if (isExactTypedS15MaterializationContinuation(doc, {row, campaignId: campaign.campaignId, processToken: token, expectedHead})) {
        throw new Error(`${row.id} exact sparse materialization child attempted to mint another materialization generation before returning to ordinary S15`);
      }
      validateQualificationSparseMaterializationFollowupIncomplete({workspace, row, doc, processToken: token, generation: pendingExactGeneration, expectedHead});
      pendingExactGeneration.continuationProcessToken = token;
      pendingExactGeneration.continuationProcessId = pid;
      pendingExactGeneration.sparseIncompleteReceipt = copyImmutableReceipt({source,
        destination: snapshotPath(runRoot, phase, row, `${snapshotLabel}-materialization-generation-${generations.length}-sparse-incomplete`),
        expected: parsed => validateQualificationSparseMaterializationFollowupIncomplete({workspace, row, doc: parsed, processToken: token, generation: pendingExactGeneration, expectedHead}),
      });
      pendingOrdinaryResumeGeneration = pendingExactGeneration;
      pendingExactGeneration = null;
      childSuffix = `${tokenSuffix}-materialization-resume-${generations.length}`;
      continue;
    }

    if (!isExactTypedS15MaterializationContinuation(doc, {row, campaignId: campaign.campaignId, processToken: token, expectedHead})) {
      throw terminalQualificationFailureError(row, result, doc);
    }
    validateMaterializationContinuationExecution(doc, {row, campaignId: campaign.campaignId, processToken: token, expectedHead});
    const continuation = validateQualificationMaterializationContinuation({workspace, row, doc});
    if (generations.length >= MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS) {
      throw new Error(`${row.id} materialization generation bound exhausted (${MAX_QUALIFICATION_MATERIALIZATION_GENERATIONS})`);
    }
    if (seenRequests.has(continuation.requestSha256)) throw new Error(`${row.id} stale repeated materialization request identity refused`);
    if (seenPairSets.has(continuation.pairSetSha256)) throw new Error(`${row.id} repeated materialization pair-set refused after graph change`);
    seenRequests.add(continuation.requestSha256);
    seenPairSets.add(continuation.pairSetSha256);
    const materializationSnapshot = copyImmutableReceipt({source,
      destination: snapshotPath(runRoot, phase, row, `${snapshotLabel}-materialization-generation-${generations.length + 1}-boundary`),
      expected: parsed => validateMaterializationContinuationExecution(parsed, {row, campaignId: campaign.campaignId, processToken: token, expectedHead}),
    });
    const generation = {
      schemaVersion: 1,
      generation: generations.length + 1,
      jobId: continuation.jobId,
      initialProcessToken: token,
      initialProcessId: pid,
      workflowToken: continuation.workflowToken,
      requestSha256: continuation.requestSha256,
      pairSetSha256: continuation.pairSetSha256,
      pairSet: continuation.pairSet,
      batchHash: continuation.batchHash,
      materializedPairs: continuation.materializedPairs,
      pairs: continuation.pairs,
      attempts: continuation.attempts,
      maxAttempts: continuation.maxAttempts,
      sparseReviewFile: continuation.sparseReviewFile,
      recoveryId: continuation.recoveryId,
      recoveryToken: continuation.recoveryToken,
      frontierDigest: continuation.frontierDigest,
      dispatchSummaryPath: continuation.dispatchSummaryPath,
      dispatchSummarySha256: continuation.dispatchSummarySha256,
      ...(continuation.generationId ? {generationId: continuation.generationId} : {}),
      receipt: materializationSnapshot,
    };
    generations.push(generation);
    pendingExactGeneration = generation;
    childSuffix = `${tokenSuffix}-materialization-followup-${generation.generation}`;
  }
}

async function runTerminalBaseline({ campaign, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead, priorProcessTokens = [], priorProcessIds = [] }) {
  return runToTerminalWithMaterializationContinuation({campaign, workspace, row, runId, phase, runRoot, campaignRunner, tokenSuffix: "terminal", snapshotLabel: "terminal-execution", expectedHead, priorProcessTokens, priorProcessIds});
}

async function runRestartedBaseline({ campaign, map, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead, priorProcessTokens = [], priorProcessIds = [] }) {
  const afterStage = row.restartInjection.afterStage;
  const stopBefore = restartStopBefore({ map, afterStage });
  const priorTokens = new Set(priorProcessTokens), priorIds = new Set(priorProcessIds);
  const stopToken = processToken(runId, phase, row, `stop-after-${afterStage}`);
  if (priorTokens.has(stopToken)) throw new Error(`${row.id} restart stop reused a prior qualification child process token`);
  const isolatedEnv = { ...process.env, WASSUP_DOC_DATA_DIR: workspace.dataDir };
  const stop = await campaignRunner({ workspace, row, env: isolatedEnv, stopBefore, processToken: stopToken });
  if (stop.timedOut) throw new Error(`${row.id} restart stop process timed out`);
  const stopFile = executionReceiptFile(workspace, row);
  const stopDoc = readJson(stopFile);
  validateStoppedExecution(stopDoc, { row, campaignId: campaign.campaignId, stopBefore, afterStage, processToken: stopToken, expectedHead });
  const stopPid = validateObservedChildProcess(stop, stopDoc, `${row.id} restart stop`);
  if (priorIds.has(stopPid)) throw new Error(`${row.id} restart stop reused a prior qualification child PID`);
  const stopSnapshot = copyImmutableReceipt({ source: stopFile, destination: snapshotPath(runRoot, phase, row, `restart-stop-after-${afterStage}`), expected: parsed => validateStoppedExecution(parsed, { row, campaignId: campaign.campaignId, stopBefore, afterStage, processToken: stopToken, expectedHead }) });

  const resumed = await runToTerminalWithMaterializationContinuation({
    campaign,
    workspace,
    row,
    runId,
    phase,
    runRoot,
    campaignRunner,
    tokenSuffix: `resume-after-${afterStage}`,
    snapshotLabel: `restart-resume-after-${afterStage}`,
    expectedHead,
    priorProcessTokens: [...priorTokens, stopToken],
    priorProcessIds: [...priorIds, stopPid],
  });
  const resumeToken = resumed.token, resumedPid = resumed.pid, resumedSnapshot = resumed.receipt;
  if (resumeToken === stopToken) throw new Error("restart process tokens collided");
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
    materializationContinuation: resumed.materializationContinuation || null,
    freshProcessProof: stopToken !== resumeToken && stopDoc.processToken === stopToken && stopPid !== resumedPid,
    status: "PASS",
    truthBoundary: "Synthetic restart/resume integration proof only; never production proof.",
  };
  if (!proof.freshProcessProof) throw new Error(`${row.id} restart did not prove a fresh child process`);
  const proofFile = snapshotPath(runRoot, phase, row, "restart-proof");
  writeImmutableJson(proofFile, proof);
  // Keep the immutable packet as authority, but also carry the already-validated restart facts in
  // the parent receipt. Downstream exact-head acceptance validates the Phase1 receipt without
  // dereferencing runner-local workspace paths, so omitting this summary would make a truthful
  // orchestrator PASS structurally impossible to admit after artifact staging/import.
  return {
    token: resumeToken,
    pid: resumedPid,
    receipt: resumedSnapshot,
    materializationContinuation: resumed.materializationContinuation || null,
    restartProof: {
      status: "PASS",
      freshProcessProof: true,
      afterStage,
      stopBefore,
      path: norm(proofFile),
      sha256: sha256Bytes(fs.readFileSync(proofFile)),
    },
  };
}

async function runEp905Faults({ campaign, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead }) {
  const receipts = [];
  const seenProcessTokens = new Set(), seenProcessIds = new Set();
  const mechanismRoot = path.join(workspace.dataDir, "build1-qualification-mechanism-proofs", safeName(runId));
  for (const type of EP905_PACKAGE_FAULT_SEQUENCE) {
    const token = processToken(runId, phase, row, `fault-process-${type}`);
    if (seenProcessTokens.has(token)) throw new Error(`EP905 ${type} fault reused a prior process token`);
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
    validateExecutionReceiptHead(execution, expectedHead, `EP905 ${type} fault`);
    if (execution.status === "COMPLETED" || execution.processToken !== token) throw new Error(`EP905 ${type} fault process produced an invalid execution boundary`);
    const pid = validateObservedChildProcess(result, execution, `EP905 ${type} fault`);
    if (seenProcessIds.has(pid)) throw new Error(`EP905 ${type} fault reused a prior child PID`);
    seenProcessTokens.add(token);
    seenProcessIds.add(pid);
    const faultFile = build1QualificationFaultReceiptPath({ env, type, token: faultToken });
    const fault = readJson(faultFile);
    if (fault.type !== type || fault.token !== faultToken || fault.campaignEpisodeId !== row.id || fault.canonicalEpisode !== row.canonicalEpisode) {
      throw new Error(`EP905 ${type} immutable fault receipt identity mismatch`);
    }
    const executionSnapshot = copyImmutableReceipt({ source: executionFile, destination: snapshotPath(runRoot, phase, row, `fault-${type}-execution`), expected: parsed => { validateReceiptIdentity(parsed, row, campaign.campaignId); validateExecutionReceiptHead(parsed, expectedHead, `EP905 ${type} fault`); if (parsed.processToken !== token) throw new Error(`EP905 ${type} immutable execution token mismatch`); } });
    const faultSnapshot = copyImmutableReceipt({ source: faultFile, destination: snapshotPath(runRoot, phase, row, `fault-${type}-injection`) });
    const mechanism = await runEp905MechanismProof({type, proofRoot: mechanismRoot});
    const mechanismFile = snapshotPath(runRoot, phase, row, `fault-${type}-mechanism-proof`);
    writeImmutableJson(mechanismFile, mechanism);
    receipts.push({
      type,
      processToken: token,
      pid,
      fault: faultSnapshot,
      execution: executionSnapshot,
      mechanismProof: {status: mechanism.status, path: norm(mechanismFile), sha256: sha256Bytes(fs.readFileSync(mechanismFile))},
    });
  }
  return receipts;
}

function workspaceIdentity(workspace) {
  const projectSkills = workspace.projectSkills ? {
    routingSha256: workspace.projectSkills.routingSha256,
    skills: (workspace.projectSkills.skills || []).map(row => ({
      name: row.name,
      sha256: row.sha256,
      files: row.files,
      bytes: row.bytes,
    })),
  } : null;
  const capabilityEvidence = workspace.capabilityEvidence ? {
    relativePath: workspace.capabilityEvidence.relativePath,
    sourceSha256: workspace.capabilityEvidence.sourceSha256,
    destinationSha256: workspace.capabilityEvidence.destinationSha256,
    byteLength: workspace.capabilityEvidence.byteLength,
    checkedAt: workspace.capabilityEvidence.checkedAt,
    freshness: workspace.capabilityEvidence.freshness,
  } : null;
  return { root: path.resolve(workspace.root), dataDir: path.resolve(workspace.dataDir), projectSkills, capabilityEvidence };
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
  const capabilitySnapshot = snapshotQualificationCapabilityEvidence({root});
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
    capabilityEvidence: {
      relativePath: capabilitySnapshot.relativePath,
      sourceSha256: capabilitySnapshot.sha256,
      byteLength: capabilitySnapshot.byteLength,
      checkedAt: capabilitySnapshot.checkedAt,
      freshness: capabilitySnapshot.freshness,
    },
  };
  const active = new Set();
  let finalReceiptFile = null;
  const makeWorkspace = async (phase, row, index) => {
    const workspace = await workspaceFactory({ root, head, runId, phase, row, index, capabilitySnapshot });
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
          ? await runEp905Faults({ campaign, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead: head })
          : [];
        const priorFaultProcessTokens = faultReceipts.map(receipt => receipt.processToken);
        const priorFaultProcessIds = faultReceipts.map(receipt => receipt.pid);
        const baseline = row.restartInjection
          ? await runRestartedBaseline({ campaign, map, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead: head,
              priorProcessTokens: priorFaultProcessTokens, priorProcessIds: priorFaultProcessIds })
          : await runTerminalBaseline({ campaign, workspace, row, runId, phase, runRoot, campaignRunner, expectedHead: head,
              priorProcessTokens: priorFaultProcessTokens, priorProcessIds: priorFaultProcessIds });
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
          materializationContinuation: baseline.materializationContinuation || null,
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
      const currentCapability = capabilityFileMetadata(capabilitySnapshot.source, "qualification LLM capability evidence");
      if (currentCapability.sha256 !== capabilitySnapshot.sha256 || currentCapability.byteLength !== capabilitySnapshot.byteLength || !currentCapability.bytes.equals(capabilitySnapshot.bytes)) {
        throw new Error("qualification LLM capability evidence changed after workspace fan-out");
      }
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
        expectedHead: head,
      })));
      const failedTerminal = terminalSettled.find(result => result.status === "rejected");
      if (failedTerminal) throw failedTerminal.reason;
      const terminalRuns = terminalSettled.map(result => result.value);
      const overlap = qualificationTemporalOverlapProof(terminalRuns.map((run, index) => ({
        canonicalEpisode: plan.concurrentRows[index].canonicalEpisode,
        pid: run.pid,
        token: run.token,
        processWindow: run.processWindow,
      })));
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
          processWindow: terminalRuns[index].processWindow,
          materializationContinuation: terminalRuns[index].materializationContinuation || null,
        })),
        isolatedWorkspaceProof: roots.size === 2 && dataDirs.size === 2,
        temporalOverlapProof: overlap,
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
  if (argv[0] === "provision-yt-dlp") {
    const outputIndex = argv.indexOf("--output");
    const outputPath = outputIndex >= 0 ? argv[outputIndex + 1] : "";
    if (!outputPath || argv.length !== 3 || outputIndex !== 1) {
      throw new Error("usage: node build/tools/build1_qualification_orchestrator.mjs provision-yt-dlp --output ABSOLUTE_PATH");
    }
    const result = await provisionQualificationYtDlpSource({ outputPath });
    process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
    return;
  }
  if (argv.length && argv[0] !== "run") throw new Error("usage: node build/tools/build1_qualification_orchestrator.mjs [run] | provision-yt-dlp --output ABSOLUTE_PATH");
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
