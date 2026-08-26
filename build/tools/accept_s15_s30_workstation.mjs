#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";

const args = process.argv.slice(2);
const has = flag => args.includes(flag);
const value = (flag, fallback = "") => {
  const equals = args.find(row => row.startsWith(`${flag}=`));
  if (equals) return equals.slice(flag.length + 1).trim();
  const index = args.indexOf(flag);
  return index >= 0 ? String(args[index + 1] || "").trim() : fallback;
};
const usage = () => `Usage:
  node build/tools/accept_s15_s30_workstation.mjs --expected-release-sha <40-hex> [options]

Modes:
  --repository-only       Qualify the exact code commit in a detached clean worktree.
  --execute-production    After qualification and backup, run bounded one-pass autopilot until S30.
  (no mode flag)          Qualify, back up the runtime, and verify the real episode binding only.

Options:
  --repo-root <path>                  Repository root; default current directory.
  --episode <EP###>                   Required for live preflight/production; omitted for repository-only.
  --backup-root <path>                Runtime backup root; default sibling backup directory.
  --max-autopilot-passes <1-256>      Default 128.
  --sidecar <path>                    Exact already-paid S15 result sidecar.
  --execution-seal <path>             Exact immutable execution seal.
  --plan <path>                       Exact plan path recorded by the seal.
  --route-summary <path>              Exact route summary path recorded by the seal.
  --unit <allocationId::candidateId>  Exact unit selector.
  --parent-snapshot <path>            Current restored parent snapshot.
  --receipt <path>                    New repository-local hydration receipt.
  --review-input-sha256 <64-hex>      Required only for legacy sidecars without embedded identity.
`;
if (has("--help") || has("-h")) {
  process.stdout.write(usage());
  process.exit(0);
}

const root = path.resolve(value("--repo-root", process.cwd()));
const expectedReleaseSha = value("--expected-release-sha").toLowerCase();
const repositoryOnly = has("--repository-only");
const executeProduction = has("--execute-production");
const episodeValue = value("--episode").toUpperCase();
if (repositoryOnly && executeProduction) throw new Error("--repository-only and --execute-production are mutually exclusive");
if (!repositoryOnly) assert.match(episodeValue, /^EP\d{3}$/, "--episode is required for live preflight/production and must match EP###");
else if (episodeValue) assert.match(episodeValue, /^EP\d{3}$/, "--episode must match EP### when supplied");
const episode = episodeValue || "REPOSITORY";
const maxPasses = Number(value("--max-autopilot-passes", "128"));
assert.match(expectedReleaseSha, /^[a-f0-9]{40}$/, "--expected-release-sha must be a 40-hex commit");
assert(Number.isInteger(maxPasses) && maxPasses >= 1 && maxPasses <= 256, "--max-autopilot-passes must be 1-256");
assert(fs.existsSync(path.join(root, ".git")), `repository root is not a Git worktree: ${root}`);

const startedAt = new Date();
const stamp = startedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const reportDir = path.join(root, "build", "runtime", "acceptance");
const reportPath = path.join(reportDir, `s15_s30_workstation_acceptance_${episode}_${stamp}.json`);
const report = {
  schemaVersion: 1,
  kind: "s15-s30-workstation-acceptance-v1",
  startedAt: startedAt.toISOString(),
  completedAt: null,
  repoRoot: root,
  expectedReleaseSha,
  actualReleaseSha: null,
  episode,
  mode: repositoryOnly ? "repository-only" : executeProduction ? "live-production" : "live-preflight",
  status: "running",
  repositoryQualification: {},
  backup: null,
  resume: null,
  hydration: null,
  s15Metrics: [],
  s15FinalEvidence: null,
  productionPasses: [],
  finalJob: null,
  finalEvidence: [],
  sourceChanges: [],
  error: null,
};

const now = () => new Date().toISOString();
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const digest = value => crypto.createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(canonical(value))).digest("hex");
const sha256File = file => {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!bytes) break;
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
};
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
};
const writeReport = () => {
  report.completedAt = now();
  atomicJson(reportPath, report);
  console.log(`ACCEPTANCE_REPORT=${reportPath}`);
};

function npmCommand(commandArgs) {
  const npmExecPath = String(process.env.npm_execpath || "").trim();
  if (npmExecPath && fs.existsSync(npmExecPath)) return {file: process.execPath, args: [npmExecPath, ...commandArgs]};
  return {file: process.platform === "win32" ? "npm.cmd" : "npm", args: commandArgs};
}

function runCaptured(file, commandArgs = [], options = {}) {
  const result = spawnSync(file, commandArgs, {
    cwd: options.cwd || root,
    env: options.env || process.env,
    encoding: "utf8",
    shell: false,
    timeout: options.timeoutMs || 60 * 60 * 1000,
    maxBuffer: options.maxBuffer || 64 * 1024 * 1024,
  });
  return {
    status: Number.isInteger(result.status) ? result.status : 1,
    signal: result.signal || null,
    error: result.error?.message || null,
    stdout: String(result.stdout || ""),
    stderr: String(result.stderr || ""),
    output: `${result.stdout || ""}${result.stderr || ""}`.trim(),
  };
}

function runChecked(file, commandArgs = [], options = {}) {
  console.log(`> ${file} ${commandArgs.join(" ")}`);
  const result = runCaptured(file, commandArgs, options);
  if (result.output) process.stdout.write(`${result.output}\n`);
  if (result.status !== 0 || result.error) throw new Error(`${file} exited with code ${result.status}${result.error ? `: ${result.error}` : ""}`);
  return result;
}

function runNpm(commandArgs, options = {}) {
  const invocation = npmCommand(commandArgs);
  return runChecked(invocation.file, invocation.args, options);
}

function captureNpm(commandArgs, options = {}) {
  const invocation = npmCommand(commandArgs);
  console.log(`> ${invocation.file} ${invocation.args.join(" ")}`);
  return runCaptured(invocation.file, invocation.args, options);
}

function gitStatus(cwd = root) {
  const result = runCaptured("git", ["status", "--porcelain=v1", "--untracked-files=all"], {cwd});
  if (result.status !== 0 || result.error) throw new Error(`git status failed: ${result.output || result.error}`);
  return result.stdout.split(/\r?\n/).map(row => row.trimEnd()).filter(Boolean);
}

function statusPath(line) {
  let value = line.length > 3 ? line.slice(3).trim() : "";
  if (value.includes(" -> ")) value = value.split(" -> ").at(-1);
  return value.replace(/^"|"$/g, "").replaceAll("\\", "/");
}

const protectedPath = relative => /^(?:build\/tools\/|build\/config\/|build\/gate_manifest\.json$|build\/pipeline\.contract\.mjs$|production\/EXECUTION_MAP\.json$|package(?:-lock)?\.json$|\.github\/|AGENTS\.md$|CLAUDE\.md$|HANDOVER_README\.md$|PRODUCTION_[^/]+\.md$|S15_S30_RELEASE_QUALIFICATION\.md$|CODEX_HANDOVER_S15_S30\.md$|WORKSTATION_ACCEPTANCE_S15_S30\.ps1$|HANDOVER_README_S15_S30_APPENDIX\.md$)/.test(relative);
const protectedChanges = () => gitStatus().filter(row => protectedPath(statusPath(row)));

function qualifyRelease() {
  const before = protectedChanges();
  if (before.length) throw new Error(`live worktree contains protected source changes before qualification:\n${before.join("\n")}`);
  const qualificationRoot = path.join(os.tmpdir(), `wassup-doc-s15-s30-${stamp}-${process.pid}`);
  fs.rmSync(qualificationRoot, {recursive: true, force: true});
  let qualified = false;
  try {
    runChecked("git", ["worktree", "add", "--detach", "--force", qualificationRoot, expectedReleaseSha]);
    const env = {...process.env, PRODUCTION_AGENT: "agent", NODE_NO_WARNINGS: "1"};
    runNpm(["ci"], {cwd: qualificationRoot, env});
    runNpm(["audit"], {cwd: qualificationRoot, env});
    runChecked(process.execPath, ["build/tools/qualify_s15_s30_release_candidate.mjs"], {cwd: qualificationRoot, env});
    runChecked(process.execPath, ["build/tools/verify_project_hardening.mjs", "--all"], {cwd: qualificationRoot, env});
    runChecked(process.execPath, ["build/tools/verify_project_hardening.mjs", "--critical"], {cwd: qualificationRoot, env});
    runChecked(process.execPath, ["build/tools/verify_project_hardening.mjs", "--stress", "--rounds", "5"], {cwd: qualificationRoot, env});
    for (const script of ["test:architecture", "test:gates", "test:blueprint", "lint:architecture"]) runNpm(["run", script], {cwd: qualificationRoot, env});
    const dirty = gitStatus(qualificationRoot);
    if (dirty.length) throw new Error(`detached repository qualification mutated source:\n${dirty.join("\n")}`);
    qualified = true;
  } finally {
    if (fs.existsSync(qualificationRoot)) {
      const removed = runCaptured("git", ["worktree", "remove", "--force", qualificationRoot]);
      if (removed.status !== 0 && qualified) throw new Error(`failed to remove qualification worktree: ${removed.output}`);
      fs.rmSync(qualificationRoot, {recursive: true, force: true});
    }
    runCaptured("git", ["worktree", "prune"]);
  }
  report.repositoryQualification = {passed: true, sourceClean: true, detachedWorktree: true, releaseSha: expectedReleaseSha, completedAt: now()};
  const after = protectedChanges();
  if (after.length) throw new Error(`live worktree gained protected source changes during qualification:\n${after.join("\n")}`);
}

function copyRuntimeEntry(relative, destinationRoot) {
  const source = path.join(root, relative);
  if (!fs.existsSync(source)) return null;
  const destination = path.join(destinationRoot, relative);
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.cpSync(source, destination, {recursive: true, force: false, errorOnExist: true, dereference: false, preserveTimestamps: true});
  const stat = fs.lstatSync(source);
  return stat.isFile()
    ? {path: relative.replaceAll("\\", "/"), kind: "file", bytes: stat.size, sha256: sha256File(source)}
    : {path: relative.replaceAll("\\", "/"), kind: "directory"};
}

function backupRuntime() {
  const configured = value("--backup-root");
  const backupRoot = path.resolve(configured || path.join(path.dirname(root), "wassup-doc-runtime-backups"));
  fs.mkdirSync(backupRoot, {recursive: true});
  const destination = path.join(backupRoot, `${episode}_${stamp}_${expectedReleaseSha.slice(0, 12)}`);
  assert(!fs.existsSync(destination), `backup destination already exists: ${destination}`);
  fs.mkdirSync(destination, {recursive: true});
  const candidates = [
    "production/jobs",
    "production/completed",
    "production/reservations",
    "build/runtime",
    "build/stage_journal.json",
    "build/episode_cursor.json",
    "build/production_mode.json",
    "build/intake/current_input_binding.json",
    "assets/history/_review",
    "assets/generated",
    "assets/audio",
    `videos/${episode}`,
  ];
  const items = candidates.map(relative => copyRuntimeEntry(relative, destination)).filter(Boolean);
  const manifest = {schemaVersion: 1, kind: "s15-s30-runtime-backup-v1", episode, releaseSha: expectedReleaseSha, createdAt: now(), sourceRoot: root, destination, items};
  const manifestPath = path.join(destination, "BACKUP_MANIFEST.json");
  atomicJson(manifestPath, manifest);
  return {path: destination, manifest: manifestPath, itemCount: items.length};
}

function cursor() {
  const file = path.join(root, "build", "episode_cursor.json");
  assert(fs.existsSync(file), "build/episode_cursor.json is missing after resume");
  return readJson(file);
}

function jobsIn(relativeRoot) {
  const directory = path.join(root, relativeRoot);
  if (!fs.existsSync(directory)) return [];
  const rows = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name === "job.json") {
        const job = readJson(file);
        if (String(job.episode || "").toUpperCase() === episode) rows.push({file, job, location: relativeRoot});
      }
    }
  };
  walk(directory);
  return rows;
}

function episodeJob() {
  const active = jobsIn("production/jobs");
  assert(active.length <= 1, `multiple active jobs are bound to ${episode}`);
  if (active.length === 1) return active[0];
  const completed = jobsIn("production/completed");
  if (!completed.length) return null;
  return completed.sort((a, b) => {
    const time = row => Date.parse(row.job?.state?.completedAt || row.job?.updatedAt || fs.statSync(row.file).mtime.toISOString()) || 0;
    return time(b) - time(a);
  })[0];
}

function s15Residual() {
  const file = path.join(root, "assets", "history", "_review", "selections.json");
  if (!fs.existsSync(file)) return null;
  const document = readJson(file);
  const assignment = document.assignmentState || {};
  const unresolved = Array.isArray(assignment.unresolved)
    ? assignment.unresolved.map(String).filter(Boolean)
    : assignment.unresolvedDetails && typeof assignment.unresolvedDetails === "object"
      ? Object.keys(assignment.unresolvedDetails)
      : [];
  const provisional = assignment.provisionalSelections && typeof assignment.provisionalSelections === "object"
    ? Object.keys(assignment.provisionalSelections).length
    : 0;
  return {status: assignment.status || null, unresolved: unresolved.length, unresolvedAllocationIds: unresolved, provisional, selectionsSha256: sha256File(file)};
}

function addMetric(event, residual) {
  if (!residual) return;
  report.s15Metrics.push({at: now(), event, status: residual.status, unresolved: residual.unresolved, provisional: residual.provisional, selectionsSha256: residual.selectionsSha256});
}

function stageNumber(value) {
  const match = /^S(\d{2})$/i.exec(String(value || ""));
  return match ? Number(match[1]) : null;
}

function s15CompletionEvidence() {
  const reviewRoot = path.join(root, "assets", "history", "_review");
  const selectionsFile = path.join(reviewRoot, "selections.json");
  const attestationFile = path.join(reviewRoot, "review_attestation.json");
  assert(fs.existsSync(selectionsFile), "S15 completion evidence is missing selections.json");
  assert(fs.existsSync(attestationFile), "S15 completion evidence is missing review_attestation.json");
  const selections = readJson(selectionsFile);
  const assignment = selections.assignmentState || {};
  const unresolved = Array.isArray(assignment.unresolved) ? assignment.unresolved.map(String).filter(Boolean) : [];
  const provisional = assignment.provisionalSelections && typeof assignment.provisionalSelections === "object" ? Object.keys(assignment.provisionalSelections) : [];
  assert.equal(assignment.status, "COMPLETE", `S15 assignment is not COMPLETE: ${assignment.status || "missing"}`);
  assert.equal(unresolved.length, 0, `S15 still has unresolved allocations: ${unresolved.join(", ")}`);
  assert.equal(provisional.length, 0, `S15 still has provisional allocations: ${provisional.join(", ")}`);
  const attestation = readJson(attestationFile);
  assert(["COMPLETE", "COMPLETE_WITH_TERMINAL_MISSES"].includes(attestation.completionState), `S15 attestation is not complete: ${attestation.completionState || "missing"}`);
  assert.equal(Number(attestation.unresolvedCount || 0), 0, "S15 attestation still reports unresolved allocations");
  assert.equal(String(attestation.batchHash || ""), String(selections.batchHash || ""), "S15 attestation batch differs from selections");
  const selectionsSha256 = sha256File(selectionsFile);
  assert.equal(String(attestation.selectionFileSha256 || "").toLowerCase(), selectionsSha256, "S15 attestation does not bind the current selections bytes");
  return {
    assignmentStatus: assignment.status,
    unresolved: 0,
    provisional: 0,
    selectionsPath: path.relative(root, selectionsFile).replaceAll("\\", "/"),
    selectionsSha256,
    attestationPath: path.relative(root, attestationFile).replaceAll("\\", "/"),
    attestationSha256: sha256File(attestationFile),
    completionState: attestation.completionState,
    batchHash: attestation.batchHash,
  };
}

function captureS15CompletionIfRequired(currentCursor, record) {
  if (report.s15FinalEvidence) return;
  const number = stageNumber(currentCursor?.stage?.id);
  if (record?.job?.state?.status === "completed" || (Number.isInteger(number) && number > 15)) {
    report.s15FinalEvidence = s15CompletionEvidence();
  }
}

function parseJsonOutput(output) {
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  assert(start >= 0 && end >= start, `command did not return JSON: ${output}`);
  return JSON.parse(output.slice(start, end + 1));
}

function maybeHydrate() {
  const fields = {
    sidecar: value("--sidecar"),
    executionSeal: value("--execution-seal"),
    plan: value("--plan"),
    routeSummary: value("--route-summary"),
    unit: value("--unit"),
    parentSnapshot: value("--parent-snapshot"),
    receipt: value("--receipt"),
  };
  const provided = Object.values(fields).filter(Boolean).length;
  assert(provided === 0 || provided === Object.keys(fields).length, "S15 hydration is all-or-none: sidecar, execution seal, plan, route summary, unit, parent snapshot and receipt are all required");
  if (!provided) {
    report.hydration = {status: "not-requested", reason: "autopilot may discover an existing canonical exact continuation"};
    return;
  }
  const selections = path.join(root, "assets", "history", "_review", "selections.json");
  const before = s15Residual();
  addMetric("before-hydration", before);
  const commandArgs = [
    "build/tools/hydrate_s15_restored_residual_verdict.mjs",
    "--sidecar", fields.sidecar,
    "--execution-seal", fields.executionSeal,
    "--plan", fields.plan,
    "--route-summary", fields.routeSummary,
    "--unit", fields.unit,
    "--parent-snapshot", fields.parentSnapshot,
    "--receipt", fields.receipt,
    "--expected-selections-sha256", sha256File(selections),
  ];
  const reviewInputSha256 = value("--review-input-sha256");
  if (reviewInputSha256) {
    assert.match(reviewInputSha256, /^[a-f0-9]{64}$/i, "--review-input-sha256 must be 64 hex");
    commandArgs.push("--review-input-sha256", reviewInputSha256.toLowerCase());
  }
  const result = runChecked(process.execPath, commandArgs);
  const hydrated = parseJsonOutput(result.stdout);
  assert(["persisted", "already-applied"].includes(hydrated.status), `unexpected S15 hydration status: ${hydrated.status}`);
  assert.equal(Number(hydrated.providerCalls), 0, "S15 hydration must not call a provider");
  assert.equal(Number(hydrated.networkRequests), 0, "S15 hydration must not open a network request");
  assert.equal(hydrated.transmissionOpened, false, "S15 hydration must not open transmission");
  const after = s15Residual();
  addMetric("after-hydration-before-solve", after);
  if (before && after) {
    assert.equal(after.unresolved, before.unresolved, "S15 hydration changed assignment state directly; evidence persistence must leave selection to the restored solver");
    assert.equal(after.provisional, before.provisional, "S15 hydration changed provisional assignments directly");
  }
  report.hydration = hydrated;
  runNpm(["run", "resume"]);
}

function fingerprint(currentCursor, record) {
  const failure = record?.job?.state?.failure || {};
  return [currentCursor?.stage?.id, currentCursor?.stage?.status, currentCursor?.recovery?.firstRequired?.id, currentCursor?.recovery?.firstRequired?.state, failure.classification, failure.message].map(value => String(value || "")).join("|");
}

function liveComplete(currentCursor, record) {
  if (record?.job?.state?.status === "completed") return true;
  return currentCursor?.stage?.id === "S30" && /COMPLETED|PASS|VERIFIED/i.test(String(currentCursor?.stage?.status || ""));
}

function directoryEvidence(directory) {
  const rows = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) rows.push({path: path.relative(root, file).replaceAll("\\", "/"), bytes: fs.statSync(file).size, sha256: sha256File(file)});
      else throw new Error(`final evidence contains unsupported filesystem entry: ${file}`);
    }
  };
  walk(directory);
  return {entryCount: rows.length, sha256: digest(rows)};
}

function finalEvidence() {
  const map = readJson(path.join(root, "production", "EXECUTION_MAP.json"));
  const rows = [];
  for (const stageId of ["S28", "S29", "S30"]) {
    const stage = (map.stages || []).find(row => row.id === stageId);
    assert(stage, `execution map is missing ${stageId}`);
    for (const template of stage.evidence || []) {
      const relative = String(template).replaceAll("EP###", episode).replaceAll("\\", "/");
      const file = path.join(root, relative);
      assert(fs.existsSync(file), `${stageId} final evidence is missing: ${relative}`);
      const stat = fs.lstatSync(file);
      if (stat.isFile()) rows.push({stage: stageId, path: relative, kind: "file", bytes: stat.size, sha256: sha256File(file)});
      else if (stat.isDirectory()) rows.push({stage: stageId, path: relative, kind: "directory", ...directoryEvidence(file)});
      else throw new Error(`${stageId} final evidence is not a file or directory: ${relative}`);
    }
  }
  return rows;
}

try {
  for (const command of ["git", process.execPath]) assert(runCaptured(command, command === "git" ? ["--version"] : ["--version"]).status === 0, `required executable is unavailable: ${command}`);
  const head = runChecked("git", ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  report.actualReleaseSha = head;
  assert.equal(head, expectedReleaseSha, `release SHA mismatch: expected ${expectedReleaseSha}, observed ${head}`);
  qualifyRelease();
  if (repositoryOnly) {
    report.status = "repository-qualified";
    writeReport();
    process.exit(0);
  }

  report.backup = backupRuntime();
  runNpm(["run", "resume"]);
  let currentCursor = cursor();
  assert.equal(String(currentCursor.episode || "").toUpperCase(), episode, `resume selected ${currentCursor.episode}, not ${episode}; do not edit the cursor by hand`);
  let record = episodeJob();
  report.resume = {episode: currentCursor.episode, stage: currentCursor.stage?.id || null, stageStatus: currentCursor.stage?.status || null, firstRequired: currentCursor.recovery?.firstRequired?.id || null, jobId: record?.job?.jobId || null};
  addMetric("after-resume", s15Residual());
  captureS15CompletionIfRequired(currentCursor, record);
  maybeHydrate();
  currentCursor = cursor();

  if (!executeProduction) {
    report.status = "ready-for-live-production";
    writeReport();
    process.exit(0);
  }

  const fingerprints = new Map();
  let completed = false;
  const env = {...process.env, PRODUCTION_AGENT: "codex"};
  for (let pass = 1; pass <= maxPasses; pass += 1) {
    const beforeCursor = cursor();
    const beforeJob = episodeJob();
    const beforeFingerprint = fingerprint(beforeCursor, beforeJob);
    const beforeResidual = s15Residual();
    addMetric(`before-autopilot-pass-${pass}`, beforeResidual);
    const run = captureNpm(["run", "autopilot", "--", "--once"], {env});
    record = episodeJob();
    let afterFingerprint;
    if (record?.job?.state?.status === "completed") {
      currentCursor = beforeCursor;
      afterFingerprint = "S30|COMPLETED|S30|COMPLETED||";
    } else {
      const resumed = captureNpm(["run", "resume"], {env});
      if (resumed.status !== 0 || resumed.error) throw new Error(`resume failed after autopilot pass ${pass}: ${resumed.output || resumed.error}`);
      currentCursor = cursor();
      assert.equal(String(currentCursor.episode || "").toUpperCase(), episode, `episode binding changed after pass ${pass}`);
      record = episodeJob();
      afterFingerprint = fingerprint(currentCursor, record);
    }
    const afterResidual = s15Residual();
    addMetric(`after-autopilot-pass-${pass}`, afterResidual);
    captureS15CompletionIfRequired(currentCursor, record);
    report.productionPasses.push({pass, autopilotExitCode: run.status, before: beforeFingerprint, after: afterFingerprint, beforeS15Residual: beforeResidual?.unresolved ?? null, afterS15Residual: afterResidual?.unresolved ?? null, output: run.output});

    if (pass === 1 && ["persisted", "already-applied"].includes(report.hydration?.status) && beforeCursor?.stage?.id === "S15" && currentCursor?.stage?.id === "S15" && beforeResidual && afterResidual && afterResidual.unresolved >= beforeResidual.unresolved) {
      throw new Error(`hydrated exact evidence did not lower the S15 residual (${beforeResidual.unresolved} -> ${afterResidual.unresolved}); stop before another review call`);
    }
    if (liveComplete(currentCursor, record)) { completed = true; break; }
    const count = (fingerprints.get(afterFingerprint) || 0) + 1;
    fingerprints.set(afterFingerprint, count);
    if (count >= 2) throw new Error(`anti-loop stop: the same production fingerprint occurred twice without a stage transition: ${afterFingerprint}`);
    if (run.status !== 0 || run.error) throw new Error(`autopilot pass ${pass} failed: ${run.output || run.error}`);
    if (afterFingerprint === beforeFingerprint && /authority|required|parked|blocked|repair-required|provider-deferred/i.test(run.output)) {
      throw new Error(`autopilot stopped at an explicit authority or repair boundary: ${run.output}`);
    }
  }
  assert(completed, `S15-S30 did not complete within ${maxPasses} bounded autopilot passes`);
  const finalJob = episodeJob();
  assert(finalJob && finalJob.job?.state?.status === "completed", "final episode job is not canonically completed");
  report.s15FinalEvidence = report.s15FinalEvidence || s15CompletionEvidence();
  report.finalJob = {jobId: finalJob.job.jobId, status: finalJob.job.state.status, lastProgressStage: finalJob.job.state.lastProgressStage || null, cursorStage: currentCursor?.stage?.id || null, cursorStatus: currentCursor?.stage?.status || null, location: finalJob.location};
  report.finalEvidence = finalEvidence();
  report.sourceChanges = gitStatus();
  const changedProtected = protectedChanges();
  if (changedProtected.length) throw new Error(`live production mutated protected source:\n${changedProtected.join("\n")}`);
  report.status = "live-s15-s30-accepted";
  writeReport();
  process.exit(0);
} catch (error) {
  report.status = "failed";
  report.error = error?.stack || error?.message || String(error);
  try { report.sourceChanges = gitStatus(); } catch {}
  try { writeReport(); } catch {}
  console.error(error?.stack || error);
  process.exit(1);
}
