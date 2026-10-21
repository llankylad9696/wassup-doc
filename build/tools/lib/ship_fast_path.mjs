import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {GATE_FILES_AUTO, GATE_FILES_HARDCODED} from "./gate_file_tiers.mjs";
import {globPathMatches} from "./engine_tree.mjs";
import {readDeferredReceipt} from "./engine_deferred_validation.mjs";

const ALWAYS_FULL = new Set([
  "plan/tools/ship_release.sh", "plan/tools/preship_check.sh", "plan/tools/deferred_full_validation.sh",
  "package.json", "package-lock.json", "build/tools/engine_release.mjs",
  "build/tools/protected_validation_evidence.mjs", "build/tools/verify_project_hardening.mjs",
  "build/tools/affected_tests.mjs", "build/tools/lib/hardening_test_catalog.mjs",
  "build/tools/lib/ship_fast_path.mjs", "build/tools/lib/engine_deferred_validation.mjs",
  "build/config/engine_release_policy.json", "build/config/affected_tests.json",
]);

function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (result.error || (!allowFailure && result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim()};
}

function sourceHash() {
  return crypto.createHash("sha256").update(fs.readFileSync(fileURLToPath(import.meta.url))).digest("hex");
}

function releaseTagRows(root) {
  return git(root, ["for-each-ref", "--format=%(refname:short)|%(*objectname)|%(creatordate:unix)", "refs/tags/engine-release-*"])
    .stdout.split(/\r?\n/).filter(Boolean).map(row => {
      const [tag, commit, createdAt] = row.split("|");
      return {tag, commit, createdAt: Number(createdAt) || 0};
    }).filter(row => /^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/i.test(row.tag) && /^[0-9a-f]{40,64}$/i.test(row.commit));
}

function readReleaseTag(root, tag, knownCommit = null) {
  const match = /^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/i.exec(tag);
  if (!match) return null;
  const [engineTreeHash, projectionDigest] = match.slice(1).map(value => value.toLowerCase());
  const commit = knownCommit || git(root, ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`], {allowFailure: true}).stdout;
  if (!/^[0-9a-f]{40,64}$/i.test(commit)) return null;
  const evidencePath = `build/releases/${engineTreeHash}.${projectionDigest}.json`;
  const evidenceObject = git(root, ["rev-parse", "--verify", `${commit}:${evidencePath}`], {allowFailure: true});
  if (evidenceObject.status !== 0 || !/^[0-9a-f]{40,64}$/i.test(evidenceObject.stdout)) return null;
  let evidenceText = null;
  const evidenceFile = path.join(root, ...evidencePath.split("/"));
  if (fs.existsSync(evidenceFile)) {
    const blob = git(root, ["hash-object", "--no-filters", "--", evidenceFile], {allowFailure: true});
    if (blob.status === 0 && blob.stdout === evidenceObject.stdout) evidenceText = fs.readFileSync(evidenceFile, "utf8");
  }
  if (evidenceText === null) {
    const evidenceResult = git(root, ["show", `${commit}:${evidencePath}`], {allowFailure: true});
    if (evidenceResult.status !== 0) return null;
    evidenceText = evidenceResult.stdout;
  }
  try {
    const evidence = JSON.parse(evidenceText);
    if (evidence.engineTreeHash !== engineTreeHash || evidence.releaseFile !== evidencePath || !/^[0-9a-f]{40}$/i.test(String(evidence.sourceCommit || ""))) return null;
    return {tag, commit, engineTreeHash, evidence};
  } catch { return null; }
}

function isPriorReleaseCommit(root, baseCommit, headCommit) {
  const tags = releaseTagRows(root);
  for (const row of tags.filter(item => item.commit === baseCommit)) {
    const release = readReleaseTag(root, row.tag, row.commit);
    if (!release) continue;
    return release.commit === baseCommit;
  }
  const pathCommits = new Set(git(root, ["rev-list", "--ancestry-path", "--reverse", `${baseCommit}..${headCommit}`], {allowFailure: true}).stdout.split(/\r?\n/).filter(Boolean));
  for (const row of tags.filter(item => pathCommits.has(item.commit))) {
    const release = readReleaseTag(root, row.tag, row.commit);
    if (release?.evidence.sourceCommit === baseCommit) return true;
  }
  // Older releases used a commit message that names the tested source commit rather than an annotated tag.
  const legacy = git(root, ["log", headCommit, "--format=%s", "--grep=^release: engine"], {allowFailure: true});
  const short = baseCommit.slice(0, 7);
  return legacy.status === 0 && legacy.stdout.split(/\r?\n/).some(subject => subject.startsWith("release: engine ") && subject.endsWith(` from ${short}`));
}

function earlierFastReleaseBlocker(root, baseCommit, headCommit) {
  const refs = releaseTagRows(root);
  const headAncestors = new Set(git(root, ["rev-list", headCommit]).stdout.split(/\r?\n/).filter(Boolean));
  const baseAncestors = new Set(git(root, ["rev-list", baseCommit]).stdout.split(/\r?\n/).filter(Boolean));
  const firstParentOrder = new Map(git(root, ["rev-list", "--first-parent", headCommit]).stdout.split(/\r?\n/).filter(Boolean).map((commit, index) => [commit, index]));
  const candidates = refs.filter(item => headAncestors.has(item.commit))
    .map(row => ({...row, order: firstParentOrder.get(row.commit) ?? Number.MAX_SAFE_INTEGER}))
    .sort((left, right) => left.order - right.order || right.createdAt - left.createdAt || left.tag.localeCompare(right.tag));
  for (const row of candidates) {
    const release = readReleaseTag(root, row.tag, row.commit);
    if (!release) continue;
    if (!baseAncestors.has(release.evidence.sourceCommit)) continue;
    const receipt = readDeferredReceipt(root, release.engineTreeHash);
    if (!release.evidence.fastPath) return null;
    if (receipt?.status === "running") return "deferred-running";
    if (receipt?.status !== "passed") return "deferred-not-passed";
  }
  return null;
}

/** Classify an exact commit-to-commit change set for the bounded small-fix release path. */
export function classifyShipChangeSet({root = process.cwd(), base, head = "HEAD"} = {}) {
  const reasons = [], changedPaths = [];
  const classifierSha256 = sourceHash();
  let baseCommit = "", headCommit = "";
  try {
    if (typeof base !== "string" || !base.trim() || base.startsWith("-")) throw new Error("base is empty or invalid");
    baseCommit = git(root, ["rev-parse", "--verify", `${base}^{commit}`]).stdout;
    headCommit = git(root, ["rev-parse", "--verify", `${head}^{commit}`]).stdout;
    if (!/^[0-9a-f]{40,64}$/i.test(baseCommit) || !/^[0-9a-f]{40,64}$/i.test(headCommit)) throw new Error("base or head did not resolve to a commit");
    changedPaths.push(...git(root, ["diff", "--name-only", baseCommit, headCommit]).stdout.split(/\r?\n/).filter(Boolean).map(value => value.replaceAll("\\", "/")));
  } catch {
    reasons.push("diff-unavailable");
  }

  if (!baseCommit || !headCommit || !isPriorReleaseCommit(root, baseCommit, headCommit)) reasons.push("base-not-prior-release");
  if (changedPaths.length < 1 || changedPaths.length > 15) reasons.push("change-count");
  if (changedPaths.some(relative => GATE_FILES_HARDCODED.includes(relative))) reasons.push("hardcoded-path");
  const auto = new Set(GATE_FILES_AUTO);
  const eligiblePath = relative => auto.has(relative) || /^build\/tools\/test_[A-Za-z0-9_]+\.mjs$/.test(relative)
    || relative === "build/config/rule_registry.json" || relative.startsWith("plan/");
  if (changedPaths.some(relative => ALWAYS_FULL.has(relative) || !eligiblePath(relative))) reasons.push("path-not-eligible");

  try {
    const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/engine_release_policy.json"), "utf8"));
    if (!Array.isArray(policy.stressPaths)) throw new Error("stressPaths is missing");
    if (changedPaths.some(relative => policy.stressPaths.some(pattern => globPathMatches(pattern, relative)))) reasons.push("stress-path");
  } catch {
    reasons.push("stress-policy-invalid");
  }

  if (baseCommit && headCommit) {
    const deferred = earlierFastReleaseBlocker(root, baseCommit, headCommit);
    if (deferred) reasons.push(deferred);
  }
  return {eligible: reasons.length === 0, reasons: [...new Set(reasons)], changedPaths, classifierSha256};
}

function main(argv = process.argv.slice(2)) {
  const baseIndex = argv.indexOf("--base"), headIndex = argv.indexOf("--head");
  const base = baseIndex < 0 ? "" : argv[baseIndex + 1];
  const head = headIndex < 0 ? "HEAD" : argv[headIndex + 1];
  const result = classifyShipChangeSet({root: process.cwd(), base, head});
  console.log(`SHIP_FAST_PATH eligible=${result.eligible} paths=${result.changedPaths.length} reasons=${result.reasons.join(",") || "none"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    console.log(`SHIP_FAST_PATH eligible=false paths=0 reasons=classifier-error`);
  }
}
