#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {GATE_FILES_HARDCODED, hashGateFiles} from "./lib/gate_integrity.mjs";
import {changedEnginePaths, computeEngineTreeHash, engineTreeEntries, globPathMatches, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {selectAffectedTests, runAffectedTests, repositoryStatus} from "./affected_tests.mjs";
import {createProtectedValidationEvidence, validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence} from "./protected_validation_evidence.mjs";

function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim(), error: result.error || null};
}

function readJson(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

function appendReleaseLedger(root, entry) {
  const file = path.join(root, "build/runtime/engine_release_ledger.jsonl");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify({at: new Date().toISOString(), ...entry})}\n`, "utf8");
}

function currentProtectedHashes(root) {
  const all = hashGateFiles(root);
  return Object.fromEntries(GATE_FILES_HARDCODED.map(relative => [relative, all[relative]]));
}

function currentEngineProtectedHashes(root) {
  const all = currentProtectedHashes(root);
  return Object.fromEntries(Object.entries(all).filter(([relative]) => isEngineOwnedPath(relative, root)));
}

function annotatedTagInfo(root, tag) {
  const ref = `refs/tags/${tag}`;
  if (git(root, ["cat-file", "-t", ref], {allowFailure: true}).stdout !== "tag") return null;
  const raw = git(root, ["cat-file", "tag", ref]).stdout;
  const body = raw.split(/\r?\n\r?\n/, 2)[1] || "";
  const match = body.match(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?:\n|$)/i);
  if (!match) return null;
  return {tag, engineTreeHash: match[1].toLowerCase(), commit: git(root, ["rev-parse", `${ref}^{commit}`]).stdout};
}

export function findPreviousRelease(root, head = "HEAD", policy = readJson(root, "build/config/engine_release_policy.json")) {
  if (policy.schemaVersion !== 1 || typeof policy.releaseTagPrefix !== "string") throw new Error("engine release policy is malformed");
  const refs = git(root, ["for-each-ref", "--format=%(refname:short)|%(creatordate:unix)", `refs/tags/${policy.releaseTagPrefix}*`]).stdout.split(/\r?\n/).filter(Boolean);
  const candidates = [];
  for (const refRow of refs) {
    const [tag, createdAtRaw] = refRow.split("|");
    const metadata = annotatedTagInfo(root, tag);
    if (!metadata) continue;
    const ancestor = git(root, ["merge-base", "--is-ancestor", metadata.commit, head], {allowFailure: true});
    if (ancestor.status !== 0) continue;
    const expectedName = `build/releases/${metadata.engineTreeHash}.json`;
    const evidenceText = git(root, ["show", `${tag}:${expectedName}`], {allowFailure: true});
    if (evidenceText.status !== 0) continue;
    let evidence;
    try { evidence = JSON.parse(evidenceText.stdout); } catch { continue; }
    const actual = computeEngineTreeHash(root, metadata.commit).hash;
    if (metadata.engineTreeHash !== actual || evidence.engineTreeHash !== actual || evidence.releaseRecordVersion !== 1) continue;
    try {
      validateProtectedValidationEvidence(evidence, {engineTreeHash: actual, requireReleaseRecord: true});
      verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: tag, requireAncestor: false});
    }
    catch { continue; }
    const distance = Number(git(root, ["rev-list", "--count", `${metadata.commit}..${head}`]).stdout);
    candidates.push({...metadata, evidence, distance, createdAt: Number(createdAtRaw) || 0});
  }
  candidates.sort((left, right) => left.distance - right.distance || right.createdAt - left.createdAt || left.tag.localeCompare(right.tag));
  return candidates[0] || null;
}

function validateReusableRelease(root, file, expectedTreeHash) {
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`existing release evidence is unreadable: ${error.message}`); }
  validateProtectedValidationEvidence(evidence, {engineTreeHash: expectedTreeHash, protectedFiles: currentEngineProtectedHashes(root), requireReleaseRecord: true});
  if (evidence.sourceCommit !== git(root, ["rev-parse", `${evidence.sourceCommit}^{commit}`]).stdout) throw new Error("release evidence source commit is unavailable");
  if (computeEngineTreeHash(root, evidence.sourceCommit).hash !== expectedTreeHash) throw new Error("release evidence source commit does not have the recorded engine tree hash");
  verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: "HEAD", requireAncestor: true});
  return evidence;
}

function runReleaseSuite(root, mode, args, run) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  appendReleaseLedger(root, {step: `suite:${mode}`, status: "started"});
  const result = run(process.execPath, [path.join(root, "build/tools/verify_project_hardening.mjs"), ...args], {
    cwd: root,
    env: {...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1"},
    stdio: "inherit",
    windowsHide: true,
    shell: false,
    timeout: 3_600_000,
  });
  const row = {mode, status: !result.error && result.status === 0 ? "passed" : "failed", failed: !result.error && result.status === 0 ? 0 : 1, exitCode: result.status ?? null, error: result.error?.message || null, startedAt, durationMs: Date.now() - started};
  appendReleaseLedger(root, {step: `suite:${mode}`, ...row});
  if (row.status !== "passed") throw new Error(`${mode} protected validation suite failed${row.error ? `: ${row.error}` : ` (exit ${row.exitCode})`}`);
  return row;
}

export function runEngineRelease(root = process.cwd(), {run = spawnSync, now = () => new Date()} = {}) {
  const startStatus = repositoryStatus(root);
  if (startStatus) throw new Error(`engine:release requires a clean committed tree before validation:\n${startStatus}`);
  const head = git(root, ["rev-parse", "HEAD"]).stdout;
  const branch = git(root, ["branch", "--show-current"]).stdout;
  if (!/^[0-9a-f]{40}$/i.test(head)) throw new Error("engine:release could not resolve a full source commit");
  const tree = computeEngineTreeHash(root, head);
  const releaseFile = path.join(root, "build/releases", `${tree.hash}.json`);
  const policy = readJson(root, "build/config/engine_release_policy.json");
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.stressPaths) || !policy.suites?.critical || !policy.suites?.all || !policy.suites?.stress) throw new Error("engine release policy is malformed");
  appendReleaseLedger(root, {step: "release:start", sourceCommit: head, branch, engineTreeHash: tree.hash});

  if (fs.existsSync(releaseFile)) {
    const evidence = validateReusableRelease(root, releaseFile, tree.hash);
    appendReleaseLedger(root, {step: "release:reuse", sourceCommit: head, engineTreeHash: tree.hash, releaseSourceCommit: evidence.sourceCommit, status: "reused"});
    return {status: "reused", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, tagName: evidence.tagName, tagCommand: evidence.tagCommand};
  }

  const previous = findPreviousRelease(root, head, policy);
  const changedPaths = previous
    ? changedEnginePaths(root, previous.tag, head)
    : engineTreeEntries(root, head).map(entry => entry.path);
  const stressChangedPaths = changedPaths.filter(relative => policy.stressPaths.some(pattern => globPathMatches(pattern, relative)));
  const stressRequired = stressChangedPaths.length > 0;
  appendReleaseLedger(root, {step: "release:change-set", previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash} : null, changedPathCount: changedPaths.length, stressChangedPaths, stressRequired});

  const affected = selectAffectedTests(root, changedPaths);
  appendReleaseLedger(root, {step: "validation:affected-tests", status: "started", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles});
  const targetedResults = runAffectedTests(root, affected.tests, {run});
  appendReleaseLedger(root, {step: "validation:affected-tests", status: "passed", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles, results: targetedResults});
  if (repositoryStatus(root)) throw new Error("change-targeted validation left the engine tree dirty; release evidence was not written");

  const suites = [
    runReleaseSuite(root, "critical", policy.suites.critical, run),
    runReleaseSuite(root, "all", policy.suites.all, run),
  ];
  if (stressRequired) suites.push(runReleaseSuite(root, "stress", policy.suites.stress, run));
  else suites.push({mode: "stress", status: "not-required", failed: 0, reason: "no declared supervisor/concurrency/lease/journal path changed since the previous release", changedPaths: stressChangedPaths});
  if (repositoryStatus(root)) throw new Error("protected validation changed repository state; release evidence was not written");

  const tagName = `${policy.releaseTagPrefix}${tree.hash}`;
  const tagCommand = `git tag -a ${tagName} -m "engineTreeHash=${tree.hash}"`;
  const releaseSteps = [
    {step: "source-identity", status: "passed", sourceCommit: head, branch, engineTreeHash: tree.hash, engineFileCount: tree.fileCount},
    {step: "change-targeted-validation", status: "passed", tests: targetedResults, unmappedEnginePaths: affected.unmappedFiles},
    ...suites.map(row => ({step: `protected-suite:${row.mode}`, ...row})),
  ];
  const evidence = {
    ...createProtectedValidationEvidence({
      sourceCommit: head,
      engineTreeHash: tree.hash,
      protectedFiles: currentProtectedHashes(root),
      suites,
      stressRequired,
      changedPaths,
      previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash, commit: previous.commit} : null,
      generatedAt: now().toISOString(),
    }),
    releaseRecordVersion: 1,
    engineFileCount: tree.fileCount,
    branch,
    changedTargetedTests: affected.tests,
    unmappedEnginePaths: affected.unmappedFiles,
    stressChangedPaths,
    releaseSteps,
    tagName,
    tagCommand,
  };
  validateProtectedValidationEvidence(evidence, {engineTreeHash: tree.hash, protectedFiles: currentProtectedHashes(root), requireReleaseRecord: true});
  writeJsonAtomic(releaseFile, evidence);
  appendReleaseLedger(root, {step: "release:evidence-written", status: "passed", sourceCommit: head, engineTreeHash: tree.hash, path: path.relative(root, releaseFile).replaceAll("\\", "/"), suiteResultsHash: evidence.suiteResultsHash});
  return {status: "created", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, tagName, tagCommand};
}

function main() {
  const root = path.resolve(process.argv[2] || process.cwd());
  try {
    const result = runEngineRelease(root);
    console.log(JSON.stringify({status: result.status, branch: result.branch, sourceCommit: result.sourceCommit, engineTreeHash: result.engineTreeHash, releaseFile: result.releaseFile, tagName: result.tagName, tagCommand: result.tagCommand, suiteResultsHash: result.evidence.suiteResultsHash}, null, 2));
    console.log(`After committing ${result.releaseFile}, run the annotated tag command: ${result.tagCommand}`);
  } catch (error) {
    appendReleaseLedger(root, {step: "release:failed", status: "failed", error: error.message});
    console.error(`engine:release: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
