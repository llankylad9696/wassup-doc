import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {computeEngineTreeHash, isRuntimeStatePath} from "./lib/engine_tree.mjs";

const SHA1 = /^[0-9a-f]{40}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
}

export function sha256(value) {
  return crypto.createHash("sha256").update(typeof value === "string" ? value : stableStringify(value)).digest("hex");
}

export function protectedSuiteOutputEvidence(output) {
  const rows = String(output || "").split(/\r?\n/).flatMap(line => {
    // Only the hardening runner's per-test-file rows ("PASS name.mjs[#n] [1.23s]", fresh or cached) count;
    // tests may print their own PASS sub-check lines ("PASS G01 ...").
    const match = line.trim().match(/^(PASS|FAIL)\s+(\S+\.m?js(?:#\d+)?)(?:\s|$)/);
    return match ? [{status: match[1], test: match[2]}] : [];
  });
  return {outputSha256: sha256(rows), outputLineCount: rows.length, outputRows: rows};
}

// Release tags are content labels, not signatures. Adoption replays this protected suite on the
// channel checkout and checks its stable PASS/FAIL ledger against the release evidence.
// The replay runs in an isolated temporary checkout of the committed HEAD, never the live channel:
// the adopt command itself holds an active stage there, and tests that touch stage context/locks
// intermittently collided with it (2026-09-26). Toolchains are linked in and unlinked (never
// recursively deleted through a link) before the checkout is removed.
const REPLAY_LINKS = ["node_modules", "build/runtime/tools", "build/runtime/venv-cv", "build/runtime/bin"];
function linkDirectory(target, link) {
  fs.mkdirSync(path.dirname(link), {recursive: true});
  if (process.platform === "win32") {
    const made = spawnSync("cmd.exe", ["/d", "/c", "mklink", "/J", link, target], {encoding: "utf8", windowsHide: true, shell: false});
    if (made.status !== 0) throw new Error(`replay could not link ${link}`);
  } else fs.symlinkSync(target, link, "dir");
}
function unlinkDirectory(link) {
  if (!fs.existsSync(link)) return;
  const stat = fs.lstatSync(link);
  if (process.platform === "win32") {
    const removed = spawnSync("cmd.exe", ["/d", "/c", "rmdir", link], {encoding: "utf8", windowsHide: true, shell: false});
    if (removed.status !== 0) throw new Error(`replay could not unlink ${link}`);
  } else if (stat.isSymbolicLink()) fs.unlinkSync(link);
}
export function isolatedReplayCheckout(root, {git = spawnSync, sourceCommit = null} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adopt-replay-"));
  fs.rmdirSync(dir);
  const added = git("git", ["worktree", "add", "--detach", dir, "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (added.status !== 0) throw new Error(`replay checkout failed: ${added.stderr || added.stdout}`);
  // Channels keep runtime state out of git; the release validated with the engine's committed idle
  // runtime files, so materialize exactly those from the release source commit when absent.
  if (sourceCommit) {
    const listed = git("git", ["ls-tree", "-r", "--name-only", sourceCommit], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
    for (const relative of String(listed.stdout || "").split(String.fromCharCode(10)).map(line => line.trim()).filter(Boolean)) {
      if (!isRuntimeStatePath(relative, root) || fs.existsSync(path.join(dir, relative))) continue;
      const shown = git("git", ["show", `${sourceCommit}:${relative}`], {cwd: root, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
      if (shown.status === 0) { fs.mkdirSync(path.dirname(path.join(dir, relative)), {recursive: true}); fs.writeFileSync(path.join(dir, relative), shown.stdout); }
    }
  }
  const links = [];
  try {
    for (const relative of REPLAY_LINKS) {
      const source = path.join(root, relative);
      if (fs.existsSync(source) && !fs.existsSync(path.join(dir, relative))) { linkDirectory(source, path.join(dir, relative)); links.push(path.join(dir, relative)); }
    }
  } catch (error) { for (const link of links) unlinkDirectory(link); git("git", ["worktree", "remove", "--force", dir], {cwd: root, encoding: "utf8", windowsHide: true, shell: false}); throw error; }
  const cleanup = () => {
    for (const link of links) unlinkDirectory(link);
    const remaining = links.filter(link => fs.existsSync(link));
    if (remaining.length) throw new Error(`replay left links in place: ${remaining.join(", ")}`);
    git("git", ["worktree", "remove", "--force", dir], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
    git("git", ["worktree", "prune"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  };
  return {dir, cleanup};
}

export function verifyProtectedCriticalSuite(root, evidence, {run = spawnSync, isolate = isolatedReplayCheckout} = {}) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/engine_release_policy.json"), "utf8"));
  const args = policy?.suites?.critical;
  if (!Array.isArray(args) || !args.includes("--critical")) throw new Error("release adoption cannot resolve the protected critical suite policy");
  const expected = evidence?.suites?.find(row => row?.mode === "critical");
  if (!expected || !SHA256.test(String(expected.outputSha256 || "")) || !Number.isInteger(expected.outputLineCount) || expected.outputLineCount < 1) {
    throw new Error("release evidence has no critical-suite output digest to verify");
  }
  const checkout = isolate ? isolate(root, {sourceCommit: evidence?.sourceCommit || evidence?.commit || null}) : {dir: root, cleanup() {}};
  let result;
  try {
  result = run(process.execPath, [path.join(checkout.dir, "build/tools/verify_project_hardening.mjs"), ...args], {
    cwd: checkout.dir,
    // Replay in the same neutral context engine:release used: the adopt command itself runs inside a
    // stage-runner wrapper, whose run/ownership variables would otherwise leak into the tests.
    env: Object.fromEntries(Object.entries({...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1"})
      .filter(([key]) => !["STAGE_RUN_ID", "PARENT_STAGE_RUN_ID", "PIPELINE_INTERNAL_TOKEN", "PIPELINE_STAGE_OWNER_PID", "EPISODE_ID"].includes(key))),
    stdio: "pipe", windowsHide: true, shell: false, timeout: 900_000, maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "")}\n${Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "")}`;
  const actual = protectedSuiteOutputEvidence(output);
  if (result.error || result.status !== 0 || actual.outputLineCount < 1 || actual.outputRows.some(row => row.status !== "PASS")) {
    const failed = actual.outputRows.filter(row => row.status !== "PASS").map(row => row.test);
    const lines = output.trim().split("\n").map(line => line.trim()).filter(Boolean);
    const tail = (lines.find(line => /^(?:Error|[A-Z][A-Za-z]*Error)\b|requires a clean|FAILED_TESTS=/.test(line)) || lines.slice(-3).join(" | ")).slice(0, 400);
    const detail = failed.length ? `; failing: ${failed.join(", ")}` : result.error ? `; ${result.error.message}` : `; output tail: ${tail}`;
    throw new Error(`protected critical suite did not pass during adoption (exit ${result.status ?? "unknown"})${detail}`);
  }
  if (actual.outputSha256 !== expected.outputSha256 || actual.outputLineCount !== expected.outputLineCount) {
    throw new Error("protected critical suite output digest does not match the release evidence");
  }
  return {status: "passed", outputSha256: actual.outputSha256, outputLineCount: actual.outputLineCount};
  } finally {
    checkout.cleanup();
  }
}

export function createProtectedValidationEvidence({
  sourceCommit,
  engineTreeHash,
  protectedFiles,
  suites,
  stressRequired,
  changedPaths = [],
  previousRelease = null,
  testPlan = null,
  generatedAt = new Date().toISOString(),
}) {
  const evidence = {
    schemaVersion: 2,
    status: "passed",
    commit: sourceCommit,
    sourceCommit,
    generatedAt,
    engineTreeHash,
    engineTreeAlgorithm: "sha256(git-tree-content-v1)",
    protectedFiles,
    suites,
    stressRequired: Boolean(stressRequired),
    changedPaths: [...new Set(changedPaths)].sort((a, b) => a.localeCompare(b)),
    previousRelease,
    ...(testPlan ? {testPlan} : {}),
  };
  evidence.suiteResultsHash = sha256(evidence.suites);
  validateProtectedValidationEvidence(evidence, {engineTreeHash});
  return evidence;
}

export function validateProtectedValidationEvidence(evidence, {
  engineTreeHash,
  protectedFiles = null,
  requireReleaseRecord = false,
} = {}) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) throw new Error("delegated gate re-pin requires protected validation evidence");
  if (evidence.schemaVersion !== 2) throw new Error("delegated validation evidence has an unsupported schemaVersion");
  if (evidence.status !== "passed") throw new Error("delegated validation evidence is not marked passed");
  if (!SHA1.test(String(evidence.sourceCommit || evidence.commit || ""))) throw new Error("delegated validation evidence requires a full source commit provenance hash");
  if (evidence.commit !== evidence.sourceCommit) throw new Error("delegated validation evidence commit provenance is inconsistent");
  if (!evidence.generatedAt || !Number.isFinite(Date.parse(evidence.generatedAt))) throw new Error("delegated validation evidence requires a valid generatedAt timestamp");
  if (!SHA256.test(String(evidence.engineTreeHash || ""))) throw new Error("delegated validation evidence requires a SHA-256 engineTreeHash");
  if (!engineTreeHash || evidence.engineTreeHash !== engineTreeHash) throw new Error("delegated validation evidence engine tree hash does not match the target checkout");
  if (evidence.engineTreeAlgorithm !== "sha256(git-tree-content-v1)") throw new Error("delegated validation evidence uses an unsupported engine tree hash algorithm");
  if (!Array.isArray(evidence.suites)) throw new Error("delegated validation evidence must include suite results");
  const rowFor = mode => evidence.suites.find(row => row?.mode === mode);
  for (const mode of ["critical", "all"]) {
    const row = rowFor(mode);
    if (!row || row.status !== "passed" || Number(row.failed || 0) !== 0) throw new Error(`delegated gate re-pin requires a passed ${mode} protected validation suite`);
    if (!SHA256.test(String(row.outputSha256 || "")) || !Number.isInteger(row.outputLineCount) || row.outputLineCount < 1) throw new Error(`delegated gate re-pin requires hash-bound ${mode} suite output evidence`);
  }
  const stress = rowFor("stress");
  if (evidence.stressRequired === true) {
    if (!stress || stress.status !== "passed" || Number(stress.failed || 0) !== 0) throw new Error("delegated gate re-pin requires passed stress validation when supervisor/concurrency/lease/journal paths changed");
    if (!SHA256.test(String(stress.outputSha256 || "")) || !Number.isInteger(stress.outputLineCount) || stress.outputLineCount < 1) throw new Error("delegated gate re-pin requires hash-bound stress suite output evidence");
  } else if (evidence.stressRequired === false) {
    if (!stress || stress.status !== "not-required" || Number(stress.failed || 0) !== 0 || !Array.isArray(evidence.changedPaths)) {
      throw new Error("delegated validation evidence must explicitly record stress as not-required and include its changed-path decision");
    }
  } else {
    throw new Error("delegated validation evidence must declare whether stress validation was required");
  }
  if (evidence.suiteResultsHash !== sha256(evidence.suites)) throw new Error("delegated validation evidence suite-results hash is invalid");
  if (evidence.testPlan != null) {
    const plan = evidence.testPlan;
    if (!plan || plan.schemaVersion !== 1 || plan.candidateEngineTreeHash !== evidence.engineTreeHash ||
        !Array.isArray(plan.inputs) || !Array.isArray(plan.results) || !plan.suites || typeof plan.suites !== "object" ||
        plan.stressRequired !== evidence.stressRequired || !SHA256.test(String(plan.planSha256 || ""))) {
      throw new Error("canonical test plan is malformed or bound to a different engine tree");
    }
    const {planSha256, ...planBody} = plan;
    if (sha256(planBody) !== planSha256) throw new Error("canonical test plan hash is invalid");
    for (const name of ["targeted", "critical", "all", "stress"]) {
      if (!Array.isArray(plan.suites[name]) || plan.suites[name].some(test => typeof test !== "string" || !test.endsWith(".mjs") || test.startsWith("/") ||
          test.includes("\\") || test.split("/").some(part => !part || part === "." || part === ".."))) {
        throw new Error("canonical test plan " + name + " suite inventory is malformed");
      }
      if (new Set(plan.suites[name]).size !== plan.suites[name].length) throw new Error("canonical test plan " + name + " suite contains duplicates");
    }
    if (!plan.suites.critical.length || !plan.suites.all.length ||
        [...plan.suites.critical, ...plan.suites.stress].some(test => !plan.suites.all.includes(test))) {
      throw new Error("canonical test plan does not preserve critical and stress coverage inside the all-suite inventory");
    }
    const inputByPath = new Map();
    for (const row of plan.inputs) {
      if (!row || typeof row.path !== "string" || row.path.startsWith("/") || row.path.split("/").some(part => !part || part === "." || part === "..") ||
          !SHA256.test(String(row.sha256 || "")) || inputByPath.has(row.path)) throw new Error("canonical test plan input manifest is malformed");
      inputByPath.set(row.path, row.sha256);
    }
    const expectedTests = new Set([...plan.suites.targeted, ...plan.suites.critical, ...plan.suites.all, ...(plan.stressRequired ? plan.suites.stress : [])]);
    const seenTests = new Set();
    for (const row of plan.results) {
      if (!row || typeof row.test !== "string" || !expectedTests.has(row.test) || seenTests.has(row.test) || !["passed", "failed"].includes(row.status) ||
          row.sourceIsolation !== true || !SHA256.test(String(row.outputSha256 || "")) || !SHA256.test(String(row.resultSha256 || "")) ||
          !row.inputIdentity || !["executed", "reused"].includes(row.execution) || !SHA1.test(String(row.sourceCommit || "")) ||
          !SHA256.test(String(row.sourceEngineTreeHash || ""))) throw new Error("canonical test plan result row is malformed or outside declared coverage");
      const identity = row.inputIdentity;
      if (!Array.isArray(identity.inputPaths) || new Set(identity.inputPaths).size !== identity.inputPaths.length ||
          !SHA256.test(String(identity.inputClosureSha256 || "")) || !SHA256.test(String(identity.environmentSha256 || "")) ||
          !SHA256.test(String(identity.identitySha256 || "")) || !Array.isArray(identity.command) ||
          !identity.runtime || typeof identity.runtime.node !== "string" || typeof identity.runtime.platform !== "string" ||
          typeof identity.runtime.arch !== "string" || typeof identity.runtime.executable !== "string" ||
          !["input-closure", "candidate"].includes(identity.cacheScope)) throw new Error("canonical test plan input identity is malformed for " + row.test);
      const closureRows = identity.inputPaths.map(inputPath => {
        const inputHash = inputByPath.get(inputPath);
        if (!inputHash) throw new Error("canonical test plan omits " + inputPath + ", an input to " + row.test);
        return {path: inputPath, sha256: inputHash};
      }).sort((a, b) => a.path.localeCompare(b.path));
      if (sha256(closureRows) !== identity.inputClosureSha256) throw new Error("canonical test plan input closure hash is invalid for " + row.test);
      const expectedIdentity = {
        test: row.test,
        command: identity.command,
        inputClosureSha256: identity.inputClosureSha256,
        environmentSha256: identity.environmentSha256,
        runtime: identity.runtime,
        cacheScope: identity.cacheScope,
        ...(identity.cacheScope === "candidate" ? {candidateTreeHash: plan.candidateEngineTreeHash} : {}),
      };
      if (sha256(expectedIdentity) !== identity.identitySha256) throw new Error("canonical test plan identity hash is invalid for " + row.test);
      const resultSha = sha256({test: row.test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
        outputSha256: row.outputSha256, sourceIsolation: row.sourceIsolation, sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit});
      if (resultSha !== row.resultSha256) throw new Error("canonical test plan result hash is invalid for " + row.test);
      if (row.sourceEngineTreeHash === plan.candidateEngineTreeHash) {
        if (row.execution !== "executed" || row.reusedResult != null) throw new Error("current-candidate test result has invalid reuse evidence for " + row.test);
      } else if (row.execution !== "reused" || row.reusedResult?.engineTreeHash !== row.sourceEngineTreeHash ||
          row.status !== "passed" ||
          row.reusedResult?.resultSha256 !== row.resultSha256 || !SHA256.test(String(row.reusedResult?.planSha256 || "")) ||
          !/^engine-release-[0-9a-f]{64}$/i.test(String(row.reusedResult?.tagName || ""))) {
        throw new Error("reused test result is not bound to a prior annotated release for " + row.test);
      }
      seenTests.add(row.test);
    }
    if (seenTests.size !== expectedTests.size || [...expectedTests].some(test => !seenTests.has(test))) {
      throw new Error("canonical test plan does not cover every declared test exactly once");
    }
  }
  if (!evidence.protectedFiles || typeof evidence.protectedFiles !== "object" || Array.isArray(evidence.protectedFiles)) throw new Error("delegated validation evidence must bind protected-file hashes");
  if (protectedFiles) {
    for (const [relative, expected] of Object.entries(protectedFiles)) {
      if (evidence.protectedFiles[relative] !== expected) throw new Error(`delegated validation evidence does not match protected file ${relative}`);
    }
  }
  if (requireReleaseRecord && evidence.releaseRecordVersion !== 1) throw new Error("engine release evidence record is missing or unsupported");
  return evidence;
}

export function readReleaseEvidence(root, engineTreeHash) {
  if (!/^[0-9a-f]{64}$/i.test(String(engineTreeHash || ""))) throw new Error("release evidence lookup requires a full engine tree hash");
  const relative = `build/releases/${engineTreeHash}.json`;
  const file = path.join(root, relative);
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`release evidence is unavailable or unreadable at ${relative}: ${error.message}`); }
  if (evidence.engineTreeHash !== engineTreeHash || evidence.releaseRecordVersion !== 1) throw new Error("release evidence path and recorded engine tree hash do not match");
  return evidence;
}

function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim()};
}

export function verifyAnnotatedReleaseEvidence(root, evidence, {targetRef = "HEAD", requireAncestor = true} = {}) {
  if (!evidence || typeof evidence !== "object" || !/^engine-release-[0-9a-f]{64}$/i.test(String(evidence.tagName || ""))) throw new Error("release evidence must name its content-addressed annotated engine-release tag");
  const tagRef = `refs/tags/${evidence.tagName}`;
  if (git(root, ["cat-file", "-t", tagRef], {allowFailure: true}).stdout !== "tag") throw new Error(`release tag ${evidence.tagName} is missing or is not annotated`);
  const annotation = git(root, ["cat-file", "tag", tagRef]).stdout;
  const body = annotation.split(/\r?\n\r?\n/, 2)[1] || "";
  if (!new RegExp(`(?:^|\\n)engineTreeHash=${evidence.engineTreeHash}(?:\\n|$)`, "i").test(body)) throw new Error("annotated release tag does not bind the evidence engine tree hash");
  const tagCommit = git(root, ["rev-parse", `${tagRef}^{commit}`]).stdout;
  const policy = JSON.parse(git(root, ["show", `${tagRef}:build/config/engine_release_policy.json`]).stdout);
  if (evidence.tagName !== `${policy.releaseTagPrefix}${evidence.engineTreeHash}`) throw new Error("release evidence tag name does not match the tagged release policy");
  if (computeEngineTreeHash(root, tagCommit).hash !== evidence.engineTreeHash) throw new Error("annotated release commit does not match the evidence engine tree hash");
  const evidencePath = `build/releases/${evidence.engineTreeHash}.json`;
  const taggedEvidence = JSON.parse(git(root, ["show", `${tagRef}:${evidencePath}`]).stdout);
  if (stableStringify(taggedEvidence) !== stableStringify(evidence)) throw new Error("working release evidence differs from the evidence committed by its annotated tag");
  const sourceCommit = String(evidence.sourceCommit || "");
  if (!SHA1.test(sourceCommit) || git(root, ["cat-file", "-e", `${sourceCommit}^{commit}`], {allowFailure: true}).status !== 0) throw new Error("release evidence source commit is unavailable");
  if (computeEngineTreeHash(root, sourceCommit).hash !== evidence.engineTreeHash) throw new Error("release evidence source commit does not match its engine tree hash");
  if (git(root, ["merge-base", "--is-ancestor", sourceCommit, tagCommit], {allowFailure: true}).status !== 0) throw new Error("release evidence source commit is not an ancestor of its release tag");
  if (requireAncestor && git(root, ["merge-base", "--is-ancestor", tagCommit, targetRef], {allowFailure: true}).status !== 0) throw new Error("release tag has not been merged into the target checkout");
  validateProtectedValidationEvidence(evidence, {engineTreeHash: evidence.engineTreeHash, requireReleaseRecord: true});
  return {tagName: evidence.tagName, tagCommit, engineTreeHash: evidence.engineTreeHash, evidencePath};
}
