import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readGitObjects} from "./lib/git_batch.mjs";
import {cacheKey, readVerifiedCache, sourceDigest, writeVerifiedCache} from "./lib/verified_release_cache.mjs";
import {computeEngineTreeHash, isRuntimeStatePath} from "./lib/engine_tree.mjs";
import {testInputDigest, validateCanonicalTestInputManifest} from "./lib/canonical_test_cache_inputs.mjs";
import {exactDigest, qualificationBinding as bindQualification, validateProviderQualificationSnapshot, validateQualificationInventory} from "./lib/provider_qualification_release.mjs";
import {hardeningTestCommand} from "./lib/hardening_test_catalog.mjs";
import {testTimeoutMs} from "./lib/test_timeouts.mjs";
import {classifyPoolFailure, repositoryStatus} from "./lib/repository_status.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";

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
function sha256Bytes(value) { return crypto.createHash("sha256").update(value).digest("hex"); }

// traceSetRoots: where content-addressed trace sets may be read (digest-verified). Adoption checks reuse in an isolated source
// checkout, which lacks the trace sets the release commit added on top of it; it also reads them from the synced root rather
// than copying them in (copies are untracked files that would change observed git listings; ships e/f 2026-10-22).
export function resolveReleaseInputPaths(root, identity, cache = null, traceSetRoots = [root]) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) throw new Error("canonical test plan input identity is malformed");
  const hasInlinePaths = Object.hasOwn(identity, "inputPaths");
  const hasTraceSet = Object.hasOwn(identity, "traceSetSha256");
  if (hasInlinePaths === hasTraceSet) throw new Error("canonical test plan input identity must use exactly one input path representation");
  let inputPaths;
  if (hasInlinePaths) inputPaths = identity.inputPaths;
  else {
    const digest = identity.traceSetSha256;
    if (!SHA256.test(String(digest || ""))) throw new Error("canonical test plan trace-set digest is malformed");
    inputPaths = cache?.get(digest);
    if (!inputPaths) {
      let bytes = null;
      for (const base of traceSetRoots) {
        try { bytes = fs.readFileSync(path.join(base, "build/releases/tracesets", `${digest}.json`)); break; } catch {}
      }
      if (!bytes) throw new Error(`canonical test plan trace set is missing: ${digest}`);
      if (sha256Bytes(bytes) !== digest) throw new Error(`canonical test plan trace set digest is invalid: ${digest}`);
      let record;
      try { record = JSON.parse(bytes.toString("utf8")); }
      catch { throw new Error(`canonical test plan trace set is malformed: ${digest}`); }
      if (!record || record.schemaVersion !== 1 || !Array.isArray(record.inputPaths)) throw new Error(`canonical test plan trace set is malformed: ${digest}`);
      inputPaths = record.inputPaths;
      if (cache) cache.set(digest, inputPaths);
    }
  }
  if (!Array.isArray(inputPaths) || inputPaths.some(input => typeof input !== "string") ||
      new Set(inputPaths).size !== inputPaths.length) {
    // Order is not part of the contract: evidence written before trace sets lists inline paths unsorted (W701b gate, 2026-10-21).
    throw new Error("canonical test plan input paths are malformed");
  }
  return inputPaths;
}

export function protectedSuiteOutputEvidence(output) {
  const rows = String(output || "").split(/\r?\n/).flatMap(line => {
    // Only the hardening runner's per-test-file rows ("PASS name.mjs[#n] [1.23s]", fresh or cached) count.
    // They are the only column-0 rows: the runner indents echoed child output, so sub-check lines
    // ("PASS G01 ...") and nested-suite rows never enter the ledger.
    const match = line.trimEnd().match(/^(PASS|FAIL)\s+(\S+\.m?js(?:#\d+)?)(?:\s|$)/);
    // Basename only: a fresh run may print the repo path, a reused record the file name; both are the same test.
    return match ? [{status: match[1], test: match[2].replaceAll("\\", "/").split("/").pop()}] : [];
  });
  return {outputSha256: sha256(rows), outputLineCount: rows.length, outputRows: rows};
}

export function reuseRecordedProtectedCriticalSuite(root, evidence, {onMiss = () => {}, traceSetRoots = [root]} = {}) {
  const miss = (reason, detail = null) => { onMiss(reason, detail); return null; };
  const plan = evidence?.testPlan;
  const expected = evidence?.suites?.find(row => row?.mode === "critical");
  if (!plan || !expected || plan.candidateEngineTreeHash !== evidence.engineTreeHash || !Array.isArray(plan.suites?.critical) || !Array.isArray(plan.results)) return miss("release-plan-unavailable");
  const byTest = new Map(plan.results.map(row => [row.test, row]));
  const inputByPath = new Map([...(Array.isArray(plan.inputs) ? plan.inputs : []), ...(Array.isArray(plan.externalInputs) ? plan.externalInputs : [])].map(row => [row.path, row.sha256]));
  const observedInputs = new Map();
  const traceSetCache = new Map();
  const rows = [];
  {
  for (const test of plan.suites.critical) {
    const row = byTest.get(test);
    if (!row || row.status !== "passed" || row.sourceIsolation !== true || !row.inputIdentity) return miss("critical-result-unavailable", {test});
    // A result the release itself reused from an earlier tree is release evidence for this tree too: the validator binds
    // it (reusedResult.resultSha256 === resultSha256) and its inputs are re-hashed below. Requiring every critical row to
    // have executed on this exact tree made each adoption replay the whole critical suite (~15 min, ship 58).
    const reusedForTree = row.execution === "reused" && row.reusedResult?.resultSha256 === row.resultSha256 && SHA256.test(String(row.resultSha256 || ""));
    if (row.sourceEngineTreeHash !== evidence.engineTreeHash && !reusedForTree) return miss("prior-result-unbound", {test});
    // The release evidence already binds the exact candidate tree and every input
    // closure. Adoption may run under a different launcher environment, so do not
    // turn harmless process identity noise into a second protected execution. Verify
    // the content closure directly; the stored identity remains authenticated by the
    // release evidence validator above.
    let inputPaths;
    try { inputPaths = resolveReleaseInputPaths(root, row.inputIdentity, traceSetCache, traceSetRoots); }
    catch (error) { return miss("critical-input-manifest-incomplete", {test, error: String(error?.message || error).slice(0, 200)}); }
    if (inputPaths.some(input => !inputByPath.has(input))) return miss("critical-input-manifest-incomplete", {test, input: inputPaths.find(input => !inputByPath.has(input)) ?? null});
    try {
      for (const input of inputPaths) {
        // Same digest function the release recorded with: it encodes an absent file (build/channel_project.json in the
        // engine) and the installed-dependency fingerprint (node_modules/.package-lock.json). Raw bytes made both miss and
        // every adoption replayed the critical suite (10-20 min, ships 66-78).
        const memoizable = !input.startsWith("@") || input.startsWith("@probe/");
        if (!memoizable || !observedInputs.has(input)) observedInputs.set(input, testInputDigest(root, input, process.env));
        const digest = observedInputs.get(input);
        if (digest !== inputByPath.get(input)) return miss("critical-input-changed", {test, input, recorded: inputByPath.get(input) ?? null, current: digest ?? null});
      }
    } catch (error) { return miss("critical-input-unreadable", {test, error: String(error?.message || error).slice(0, 200)}); }
    rows.push({status: "PASS", test: path.posix.basename(test)});
  }
  const actual = protectedSuiteOutputEvidence(rows.map(row => `PASS ${row.test}`).join("\n"));
  if (actual.outputSha256 !== expected.outputSha256 || actual.outputLineCount !== expected.outputLineCount) return miss("critical-output-ledger-changed");
  return {status: "passed", outputSha256: actual.outputSha256, outputLineCount: actual.outputLineCount, execution: "reused", validationRecorded: true};
  }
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
  if (!SHA1.test(String(sourceCommit || ""))) throw new Error("replay requires the release source commit");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adopt-replay-"));
  fs.rmdirSync(dir);
  // The channel overlay has the same engine tree but a different commit and
  // channel-owned files. Reuse must compare the exact source that ran release.
  const added = git("git", ["worktree", "add", "--detach", dir, sourceCommit], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (added.status !== 0) throw new Error(`replay checkout failed: ${added.stderr || added.stdout}`);
  // Channels keep runtime state out of git; the release validated with the engine's committed idle
  // runtime files, so materialize exactly those from the release source commit when absent.
  if (sourceCommit) {
    const listed = git("git", ["ls-tree", "-r", "--name-only", sourceCommit], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
    const runtimePaths = String(listed.stdout || "").split(String.fromCharCode(10)).map(line => line.trim()).filter(relative => relative && isRuntimeStatePath(relative, root) && !fs.existsSync(path.join(dir, relative)));
    const runtimeObjects = readGitObjects(root, runtimePaths.map(relative => `${sourceCommit}:${relative}`), {spawn: git});
    for (const relative of runtimePaths) {
      const object = runtimeObjects.get(`${sourceCommit}:${relative}`);
      if (object?.missing || !object || object.type !== "blob") continue;
      fs.mkdirSync(path.dirname(path.join(dir, relative)), {recursive: true});
      fs.writeFileSync(path.join(dir, relative), object.bytes);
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

export function installPackagedQualificationProjection(dir, evidence) {
  if (typeof evidence?.qualificationProjection !== "string" || !evidence.qualificationBinding) return false;
  const bytes = Buffer.from(evidence.qualificationProjection, "base64");
  if (exactDigest(bytes) !== evidence.qualificationBinding.projectionDigest) throw new Error("packaged provider qualification bytes do not match their release binding");
  const file = path.join(dir, "build/audit/provider_qualification_release.json");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
  return true;
}

// The release's tests may have probed the ignored test-temp directories already present in
// its checkout. A fresh source worktree omits them. Restore only the two recorded directory
// existence observations; every other input still has to pass its normal digest check.
export function materializeRecordedReplayDirectories(dir, evidence) {
  const inputs = new Map([...(evidence?.testPlan?.inputs || []), ...(evidence?.testPlan?.externalInputs || [])]
    .map(row => [row.path, row.sha256]));
  const dirDigest = sha256("dir");
  if (inputs.get("@probe/.tmp") !== dirDigest) return;
  fs.mkdirSync(path.join(dir, ".tmp"), {recursive: true});
  if (inputs.get("@probe/.tmp/t") === dirDigest) fs.mkdirSync(path.join(dir, ".tmp/t"), {recursive: true});
}

export const ADOPTION_REPLAY_TIMEOUT_MS = 2_700_000;
function adoptionReplayLog(root, output) {
  const utc = new Date().toISOString().replace(/[:.]/g, "-");
  let relative = `build/runtime/engine_release_reports/adopt-replay-${utc}.log`;
  for (let suffix = 1; fs.existsSync(path.join(root, relative)); suffix += 1)
    relative = `build/runtime/engine_release_reports/adopt-replay-${utc}-${suffix}.log`;
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, redactSecretText(output, {root}), {flag: "wx"});
  return relative;
}
export function verifyProtectedCriticalSuite(root, evidence, {run = spawnSync, isolate = isolatedReplayCheckout, reuse = reuseRecordedProtectedCriticalSuite, status = repositoryStatus} = {}) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/engine_release_policy.json"), "utf8"));
  const args = policy?.suites?.critical;
  if (!Array.isArray(args) || !args.includes("--critical")) throw new Error("release adoption cannot resolve the protected critical suite policy");
  const expected = evidence?.suites?.find(row => row?.mode === "critical");
  if (!expected || !SHA256.test(String(expected.outputSha256 || "")) || !Number.isInteger(expected.outputLineCount) || expected.outputLineCount < 1) {
    throw new Error("release evidence has no critical-suite output digest to verify");
  }
  // Reuse first (W477): every critical test's recorded input bytes are re-read from this checkout and must equal the
  // release record, so a replay could only reproduce the same result. Replay (~15 min) runs only when reuse is unprovable.
  // The inputs are re-read inside the isolated release checkout, not the channel: channel-owned files (channel_project,
  // profiles) and retained-media absence legitimately differ from the engine tree, so a channel-root comparison could
  // never prove reuse and every adoption replayed (~15 min, ship 58). The same checkout serves the replay on a miss.
  const checkout = isolate ? isolate(root, {sourceCommit: evidence?.sourceCommit || evidence?.commit || null}) : {dir: root, cleanup() {}};
  // engine:release ran its tests with the ship's exported qualification projection over the source commit. Place the
  // packaged, digest-bound bytes in the checkout so reuse and replay see exactly what the release saw (the source
  // commit's older projection made every adoption miss and replay, ship 79: 491 s).
  if (isolate) { try { installPackagedQualificationProjection(checkout.dir, evidence); materializeRecordedReplayDirectories(checkout.dir, evidence); } catch (error) { checkout.cleanup(); throw error; } }
  let reused = null, missReason = "reuse-unavailable", missDetail = null;
  try { reused = reuse ? reuse(checkout.dir, evidence, {onMiss: (reason, detail) => { missReason = reason; missDetail = detail; }, traceSetRoots: [checkout.dir, root]}) : null; }
  catch { missReason = "reuse-check-failed"; }
  if (reused?.status === "passed" && reused.outputSha256 === expected.outputSha256 && reused.outputLineCount === expected.outputLineCount) {
    console.error("adopt: protected critical suite reused from the release record (input bytes verified in the release checkout)");
    checkout.cleanup();
    return reused;
  }
  console.error(`adopt: protected critical suite replay (reason=${missReason}${missDetail ? " detail=" + JSON.stringify(missDetail) : ""})`);
  let result;
  try {
  const replayEnv = Object.fromEntries(Object.entries({...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1"})
    .filter(([key]) => !["STAGE_RUN_ID", "PARENT_STAGE_RUN_ID", "PIPELINE_INTERNAL_TOKEN", "PIPELINE_STAGE_OWNER_PID", "EPISODE_ID"].includes(key)));
  result = run(process.execPath, [path.join(checkout.dir, "build/tools/verify_project_hardening.mjs"), ...args], {
    cwd: checkout.dir,
    // Replay in the same neutral context engine:release used: the adopt command itself runs inside a
    // stage-runner wrapper, whose run/ownership variables would otherwise leak into the tests.
    env: replayEnv,
    // Uncached replay of the whole critical suite: test_engine_release_train alone needs up to 15 min, so the old 15-min
    // whole-suite bound timed out adoption (ship 40, 2026-10-10). Bounded at 45 min.
    stdio: "pipe", windowsHide: true, shell: false, timeout: ADOPTION_REPLAY_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "")}\n${Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "")}`;
  const actual = protectedSuiteOutputEvidence(output);
  let replayLog = null;
  if (result.error || result.status !== 0 || actual.outputRows.some(row => row.status !== "PASS")) replayLog = adoptionReplayLog(root, output);
  const failed = actual.outputRows.filter(row => row.status !== "PASS").map(row => row.test);
  const flakyUnderLoad = [];
  // A successful solo attempt replaces only its failed ledger row. Require the complete original
  // test roster and runner failure summary first, then compare the repaired ledger to the release digest.
  const roster = expected.outputRows;
  const completeRoster = Array.isArray(roster) && actual.outputRows.length === roster.length &&
    actual.outputRows.every((row, index) => row.test === roster[index]?.test) &&
    roster.every(row => row.status === "PASS");
  const summary = /HARDENING_SUMMARY mode=critical\b[^\n]*\bfailed=(\d+)\b/.exec(output);
  const failedLine = /(?:^|\n)FAILED_TESTS=([^\r\n]+)/.exec(output);
  const announced = failedLine?.[1]?.split(",").map(name => name.replace(/:(?:TIMEOUT|SOURCE_MUTATION)$/, "")) || [];
  if (!result.error && result.status === 1 && completeRoster && failed.length &&
      Number(summary?.[1]) === failed.length && announced.length === failed.length &&
      announced.every((name, index) => name === failed[index])) {
    for (const name of failed) {
      const relative = evidence.testPlan?.suites?.critical?.find(test => path.posix.basename(test) === name);
      if (!relative) break;
      const command = hardeningTestCommand(relative, path.join(checkout.dir, relative));
      let solo, unchanged;
      try {
        const beforeStatus = status(checkout.dir);
        solo = run(command[0], command.slice(1), {cwd: checkout.dir, env: replayEnv,
          stdio: "pipe", windowsHide: true, shell: false, timeout: testTimeoutMs(name), maxBuffer: 64 * 1024 * 1024});
        unchanged = status(checkout.dir) === beforeStatus;
      } catch (error) {
        throw new Error(`isolated replay rerun could not be verified: ${redactSecretText(error.message, {root})}; replay log: ${replayLog}`);
      }
      const verdict = classifyPoolFailure(false, !solo.error && solo.status === 0 && unchanged);
      if (verdict !== "FLAKY_UNDER_LOAD") break;
      flakyUnderLoad.push(name);
      console.error(`adopt: FLAKY_UNDER_LOAD ${name} failed in replay and passed alone`);
    }
  }
  const repaired = protectedSuiteOutputEvidence(actual.outputRows.map(row =>
    `${flakyUnderLoad.includes(row.test) ? "PASS" : row.status} ${row.test}`).join("\n"));
  if (result.error || result.status !== 0 && flakyUnderLoad.length !== failed.length || actual.outputLineCount < 1 || repaired.outputRows.some(row => row.status !== "PASS")) {
    const lines = output.trim().split("\n").map(line => line.trim()).filter(Boolean);
    const tail = redactSecretText((lines.find(line => /^(?:Error|[A-Z][A-Za-z]*Error)\b|requires a clean|FAILED_TESTS=/.test(line)) || lines.slice(-3).join(" | ")).slice(0, 400), {root});
    const detail = failed.length ? `; failing: ${failed.join(", ")}` : result.error ? `; ${redactSecretText(result.error.message, {root})}` : `; output tail: ${tail}`;
    throw new Error(`protected critical suite did not pass during adoption (exit ${result.status ?? "unknown"})${detail}${replayLog ? `; replay log: ${replayLog}` : ""}`);
  }
  if (repaired.outputSha256 !== expected.outputSha256 || repaired.outputLineCount !== expected.outputLineCount) {
    replayLog ||= adoptionReplayLog(root, output);
    throw new Error(`protected critical suite output digest does not match the release evidence; replay log: ${replayLog}`);
  }
  return {status: "passed", outputSha256: repaired.outputSha256, outputLineCount: repaired.outputLineCount,
    ...(flakyUnderLoad.length ? {flakyUnderLoad, replayLog} : {})};
  } finally {
    checkout.cleanup();
  }
}

export function createProtectedValidationEvidence({
  root = process.cwd(),
  sourceCommit,
  engineTreeHash,
  protectedFiles,
  suites,
  stressRequired,
  changedPaths = [],
  fastPath = null,
  previousRelease = null,
  testPlan = null,
  qualificationProjectionBytes = null,
  qualificationBinding = null,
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
    ...(fastPath ? {fastPath} : {}),
    previousRelease,
    ...(qualificationProjectionBytes ? {qualificationProjection:Buffer.from(qualificationProjectionBytes).toString("base64")} : {}),
    ...(qualificationBinding ? {qualificationBinding} : {}),
    ...(testPlan ? {testPlan} : {}),
  };
  evidence.suiteResultsHash = sha256(evidence.suites);
  validateProtectedValidationEvidence(evidence, {root, engineTreeHash});
  return evidence;
}

export function validateProtectedValidationEvidence(evidence, {
  root = process.cwd(),
  engineTreeHash,
  protectedFiles = null,
  requireReleaseRecord = false,
  traceSets = null,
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
  const deferredAll = Array.isArray(evidence.fastPath?.deferredSuites)
    && evidence.fastPath.deferredSuites.length === 1 && evidence.fastPath.deferredSuites[0] === "all";
  if (evidence.fastPath != null) {
    if (!deferredAll || !Array.isArray(evidence.fastPath.changedPaths)
        || evidence.fastPath.changedPaths.some(value => typeof value !== "string" || !value || value.includes("\\") || value.startsWith("/")
          || /^[a-z]:/i.test(value) || value.split("/").some(part => !part || part === "." || part === ".."))
        || !SHA256.test(String(evidence.fastPath.classifierSha256 || ""))) {
      throw new Error("fast-path release evidence is malformed");
    }
  }
  for (const mode of ["critical", "all"]) {
    const row = rowFor(mode);
    if (mode === "all" && deferredAll) {
      if (!row || row.status !== "deferred" || Number(row.failed || 0) !== 0 || row.reason !== "fast-path: full suite runs after adoption") {
        throw new Error("fast-path release evidence requires the all suite to be explicitly deferred");
      }
      continue;
    }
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
    if (!plan || ![1, 2].includes(plan.schemaVersion) || plan.candidateEngineTreeHash !== evidence.engineTreeHash ||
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
    if (!plan.suites.critical.length || (deferredAll ? plan.suites.all.length !== 0 : !plan.suites.all.length) ||
        (!deferredAll && [...plan.suites.critical, ...plan.suites.stress].some(test => !plan.suites.all.includes(test)))) {
      throw new Error("canonical test plan does not preserve critical and stress coverage inside the all-suite inventory");
    }
    const inputByPath = validateCanonicalTestInputManifest(plan);
    const expectedTests = new Set([...plan.suites.targeted, ...plan.suites.critical, ...plan.suites.all, ...(plan.stressRequired ? plan.suites.stress : [])]);
    const seenTests = new Set();
    // A tag verifier passes the trace sets it read from the tag itself; the working tree may not hold them yet (2026-10-21 ship).
    const traceSetCache = new Map(traceSets instanceof Map ? traceSets : []);
    for (const row of plan.results) {
      if (!row || typeof row.test !== "string" || !expectedTests.has(row.test) || seenTests.has(row.test) || !["passed", "failed"].includes(row.status) ||
          row.sourceIsolation !== true || !SHA256.test(String(row.outputSha256 || "")) || !SHA256.test(String(row.resultSha256 || "")) ||
          !row.inputIdentity || !["executed", "reused"].includes(row.execution) || !SHA1.test(String(row.sourceCommit || "")) ||
          !SHA256.test(String(row.sourceEngineTreeHash || ""))) throw new Error("canonical test plan result row is malformed or outside declared coverage");
      const identity = row.inputIdentity;
      if (!SHA256.test(String(identity.inputClosureSha256 || "")) || !SHA256.test(String(identity.environmentSha256 || "")) ||
          !SHA256.test(String(identity.identitySha256 || "")) || !Array.isArray(identity.command) ||
          !identity.runtime || typeof identity.runtime.node !== "string" || typeof identity.runtime.platform !== "string" ||
          typeof identity.runtime.arch !== "string" || typeof identity.runtime.executable !== "string" ||
          !["input-closure", "candidate", "traced"].includes(identity.cacheScope)) throw new Error("canonical test plan input identity is malformed for " + row.test);
      const inputPaths = resolveReleaseInputPaths(root, identity, traceSetCache);
      const closureRows = inputPaths.map(inputPath => {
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
        // W477: traced identities bind the harness execution contract digest instead of harness source files.
        ...(identity.harnessContract !== undefined ? {harnessContract: identity.harnessContract} : {}),
      };
      if (identity.harnessContract !== undefined && !SHA256.test(String(identity.harnessContract))) throw new Error("canonical test plan harness contract is malformed for " + row.test);
      if (sha256(expectedIdentity) !== identity.identitySha256) throw new Error("canonical test plan identity hash is invalid for " + row.test);
      const resultSha = sha256({test: row.test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
        outputSha256: row.outputSha256, sourceIsolation: row.sourceIsolation, sourceEngineTreeHash: row.sourceEngineTreeHash, sourceCommit: row.sourceCommit});
      if (resultSha !== row.resultSha256) throw new Error("canonical test plan result hash is invalid for " + row.test);
      if (row.sourceEngineTreeHash === plan.candidateEngineTreeHash) {
        if (row.execution !== "executed" || row.reusedResult != null) throw new Error("current-candidate test result has invalid reuse evidence for " + row.test);
      } else {
        const reused = row.reusedResult;
        const isolated = reused?.kind === "isolated-record" && identity.cacheScope !== "candidate" && reused.sourceCommit === row.sourceCommit;
        const released = reused?.kind === undefined && SHA256.test(String(reused?.planSha256 || "")) && /^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/i.test(String(reused?.tagName || ""));
        if (row.execution !== "reused" || row.status !== "passed" || reused?.engineTreeHash !== row.sourceEngineTreeHash ||
            reused?.resultSha256 !== row.resultSha256 || !(isolated || released)) {
          throw new Error("reused test result is not bound to a prior annotated release or an identity-equal isolated record for " + row.test);
        }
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
  if(requireReleaseRecord){
    if(!evidence.qualificationBinding||typeof evidence.qualificationProjection!=="string") throw new Error("engine release evidence is missing its qualification binding and packaged projection");
    let bytes,snapshot;try{bytes=Buffer.from(evidence.qualificationProjection,"base64");snapshot=JSON.parse(bytes.toString("utf8"));}catch{throw new Error("packaged provider qualification projection is malformed");}
    if(exactDigest(bytes)!==evidence.qualificationBinding.projectionDigest||stableStringify(bindQualification(snapshot,bytes))!==stableStringify(evidence.qualificationBinding)) throw new Error("packaged provider qualification bytes do not match their release binding");
    const qualificationCheck=validateProviderQualificationSnapshot(snapshot,{allowExpired:true,target:evidence.qualificationBinding.target});
    if(!qualificationCheck.ok||snapshot.validatorEngineTreeHash!==evidence.engineTreeHash) throw new Error("packaged provider qualification is invalid or bound to another engine tree");
    if(evidence.releaseFile!==`build/releases/${evidence.engineTreeHash}.${evidence.qualificationBinding.projectionDigest}.json`||evidence.releaseIdentityHash!==sha256({engineTreeHash:evidence.engineTreeHash,projectionDigest:evidence.qualificationBinding.projectionDigest})) throw new Error("qualification-bound release identity or path is invalid");
  }
  return evidence;
}

export function readReleaseEvidence(root, engineTreeHash, projectionDigest = null) {
  if (!/^[0-9a-f]{64}$/i.test(String(engineTreeHash || ""))) throw new Error("release evidence lookup requires a full engine tree hash");
  const relative = projectionDigest?`build/releases/${engineTreeHash}.${projectionDigest}.json`:`build/releases/${engineTreeHash}.json`;
  const file = path.join(root, relative);
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`release evidence is unavailable or unreadable at ${relative}: ${error.message}`); }
  if (evidence.engineTreeHash !== engineTreeHash || evidence.releaseRecordVersion !== 1) throw new Error("release evidence path and recorded engine tree hash do not match");
  return evidence;
}

function git(root, args, {allowFailure = false, rawStdout = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return {status: result.status, stdout: rawStdout ? String(result.stdout || "") : String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim()};
}

// Every check below reads content-addressed git objects reached from the tag ref (and the source commit the evidence
// names), plus targetRef for the ancestry check: the same (tag object, target commit, evidence) always yields the same
// verdict. Only successes are cached; ~15 git spawns and two tree hashes per call ran on every supervisor cycle and every
// provider-qualification read (2026-10-11 profile).
const annotatedEvidenceMemo = new Map();
const annotatedVerifierSources=[fileURLToPath(import.meta.url),...["./lib/provider_qualification_release.mjs","./lib/engine_tree.mjs","./lib/git_batch.mjs","./lib/verified_release_cache.mjs","./lib/canonical_test_cache_inputs.mjs","./lib/provider_contracts.mjs","./lib/provider_contract_primitives.mjs","./lib/provider_protected_context.mjs","./lib/channel_projects.mjs"].map(relative=>fileURLToPath(new URL(relative,import.meta.url)))];
export function verifyAnnotatedReleaseEvidence(root, evidence, {targetRef = "HEAD", requireAncestor = true, cache = "use"} = {}) {
  let key = null,head=null,peeled=null;
  if (/^[A-Za-z0-9][A-Za-z0-9._-]*-[0-9a-f]{64}-[0-9a-f]{64}$/i.test(String(evidence?.tagName || "")) && /^[A-Za-z0-9][A-Za-z0-9._\/^{}-]*$/.test(String(targetRef))) {
    const refs = git(root, ["rev-parse", `refs/tags/${evidence.tagName}`, `refs/tags/${evidence.tagName}^{commit}`, ...(requireAncestor ? [String(targetRef)] : [])], {allowFailure: true});
    const oids=refs.stdout.split(/\s+/);
    if (refs.status === 0 && oids.length===(requireAncestor?3:2) && oids.every(oid=>/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid))) {
      peeled=oids[1];head=requireAncestor?oids[2]:null;
      key=cacheKey(["annotated-release-v1",sourceDigest(annotatedVerifierSources),fs.realpathSync.native(path.resolve(root)),targetRef,requireAncestor,evidence,oids[0],oids[1]]);
    }
  }
  if (key && cache !== "bypass") {
    const hit=annotatedEvidenceMemo.get(key)||(requireAncestor&&targetRef==="HEAD"?readVerifiedCache(root,"annotated-release",key):null);
    if(hit?.verified?.tagName===evidence.tagName&&hit.verified?.engineTreeHash===evidence.engineTreeHash&&hit.verified?.tagCommit===peeled&&hit.verified?.evidencePath===(evidence.releaseFile||`build/releases/${evidence.engineTreeHash}.json`)&&(!requireAncestor||/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(hit.head||"")&&git(root,["merge-base","--is-ancestor",hit.head,String(targetRef)],{allowFailure:true}).status===0))return {...hit.verified};
  }
  const verified = verifyAnnotatedReleaseEvidenceUncached(root, evidence, {targetRef, requireAncestor, cache});
  if (key) { const value={head,verified};if (annotatedEvidenceMemo.size >= 256) annotatedEvidenceMemo.clear(); annotatedEvidenceMemo.set(key, value);if(requireAncestor&&targetRef==="HEAD")writeVerifiedCache(root,"annotated-release",key,value); }
  return verified;
}
function verifyAnnotatedReleaseEvidenceUncached(root, evidence, {targetRef, requireAncestor, cache}) {
  if (!evidence || typeof evidence !== "object" || !/^[A-Za-z0-9][A-Za-z0-9._-]*-[0-9a-f]{64}-[0-9a-f]{64}$/i.test(String(evidence.tagName || ""))) throw new Error("release evidence must name its content-addressed qualification-bound annotated engine-release tag");
  const tagRef = `refs/tags/${evidence.tagName}`;
  const revisionSpec = `${tagRef}^{commit}`;
  const atTag = relative => `${revisionSpec}:${relative}`;
  const evidencePath = evidence.releaseFile||`build/releases/${evidence.engineTreeHash}.json`;
  const projectionPath="build/audit/provider_qualification_release.json";
  const sourceCommit = String(evidence.sourceCommit || "");
  const traceSetDigests = [...new Set((evidence.testPlan?.results || []).map(row => row?.inputIdentity?.traceSetSha256).filter(value => value !== undefined))];
  if (traceSetDigests.some(digest => !SHA256.test(String(digest)))) throw new Error("release evidence contains a malformed trace-set reference");
  const traceSetPaths = traceSetDigests.map(digest => `build/releases/tracesets/${digest}.json`);
  const specs=[tagRef,revisionSpec,atTag("build/config/engine_release_policy.json"),atTag("build/config/provider_qualification_policy.json"),atTag("build/config/provider_registry.json"),atTag("build/config/provider_contracts.json"),atTag(evidencePath),atTag(projectionPath),...traceSetPaths.map(atTag),...(SHA1.test(sourceCommit)?[`${sourceCommit}^{commit}`]:[])];
  const objects=readGitObjects(root,specs);
  const required=(spec,expectedType)=>{
    const object=objects.get(spec);
    if(!object||object.missing||object.type!==expectedType)throw new Error(`git show ${spec} failed: object is missing or is not a ${expectedType}`);
    return object;
  };
  const tag=objects.get(tagRef);
  if (tag?.missing||tag?.type!=="tag") throw new Error(`release tag ${evidence.tagName} is missing or is not annotated`);
  const annotation = tag.bytes.toString("utf8").trim();
  const separator = annotation.search(/\r?\n\r?\n/);
  const body = separator < 0 ? "" : annotation.slice(separator).replace(/^\r?\n\r?\n/, "");
  const treeBindings=[...body.matchAll(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?=\r?\n|$)/gi)], projectionBindings=[...body.matchAll(/(?:^|\n)qualificationProjectionDigest=([0-9a-f]{64})(?=\r?\n|$)/gi)];
  if (treeBindings.length!==1 || treeBindings[0][1].toLowerCase()!==String(evidence.engineTreeHash).toLowerCase()) throw new Error("annotated release tag does not contain one exact engine tree binding");
  if (projectionBindings.length!==1 || projectionBindings[0][1].toLowerCase()!==String(evidence.qualificationBinding?.projectionDigest).toLowerCase()) throw new Error("annotated release tag does not contain one exact qualification projection binding");
  const tagCommit = objects.get(revisionSpec)?.oid;
  if (!SHA1.test(tagCommit)) throw new Error("annotated release tag does not resolve to a valid commit");
  const tagRevision = tagCommit;
  const policy = JSON.parse(required(atTag("build/config/engine_release_policy.json"),"blob").bytes.toString("utf8"));
  const qualificationPolicyBytes=required(atTag("build/config/provider_qualification_policy.json"),"blob").bytes;
  const packagedQualification=JSON.parse(Buffer.from(evidence.qualificationProjection,"base64").toString("utf8"));
  if(crypto.createHash("sha256").update(qualificationPolicyBytes).digest("hex")!==packagedQualification.policyHash) throw new Error("tagged qualification policy hash differs from packaged projection");
  if (evidence.tagName !== `${policy.releaseTagPrefix}${evidence.engineTreeHash}-${evidence.qualificationBinding?.projectionDigest}`) throw new Error("release evidence tag name does not match the tagged release policy");
  if (computeEngineTreeHash(root, tagCommit, {cache}).hash !== evidence.engineTreeHash) throw new Error("annotated release commit does not match the evidence engine tree hash");
  const qualificationRegistry=JSON.parse(required(atTag("build/config/provider_registry.json"),"blob").bytes.toString("utf8")),qualificationContracts=JSON.parse(required(atTag("build/config/provider_contracts.json"),"blob").bytes.toString("utf8"));
  validateQualificationInventory(JSON.parse(Buffer.from(evidence.qualificationProjection,"base64").toString("utf8")),qualificationRegistry,qualificationContracts);
  const taggedEvidence = JSON.parse(required(atTag(evidencePath),"blob").bytes.toString("utf8"));
  if (stableStringify(taggedEvidence) !== stableStringify(evidence)) throw new Error("working release evidence differs from the evidence committed by its annotated tag");
  const taggedTraceSets = new Map();
  for (const [index, digest] of traceSetDigests.entries()) {
    const bytes = required(atTag(traceSetPaths[index]), "blob").bytes;
    if (sha256Bytes(bytes) !== digest) throw new Error(`tagged release trace set does not match its content address: ${digest}`);
    let record;
    try { record = JSON.parse(bytes.toString("utf8")); }
    catch { throw new Error(`tagged release trace set is malformed: ${digest}`); }
    if (!record || record.schemaVersion !== 1 || !Array.isArray(record.inputPaths)) throw new Error(`tagged release trace set is malformed: ${digest}`);
    taggedTraceSets.set(digest, record.inputPaths);
  }
  const projectionTree=git(root,["ls-tree","-z",tagRevision,"--",projectionPath]).stdout.split("\0").filter(Boolean);
  if(projectionTree.length!==1||!/^100(?:644|755) blob [0-9a-f]{40}\tbuild\/audit\/provider_qualification_release\.json$/i.test(projectionTree[0])) throw new Error("tagged provider qualification projection is missing or is not a regular blob");
  const packagedProjection=Buffer.from(evidence.qualificationProjection,"base64"),taggedProjection=required(atTag(projectionPath),"blob").bytes;
  if(!taggedProjection.equals(packagedProjection)||exactDigest(taggedProjection)!==evidence.qualificationBinding.projectionDigest) throw new Error("tagged provider qualification projection bytes differ from verified release evidence");
  if (!SHA1.test(sourceCommit) || objects.get(`${sourceCommit}^{commit}`)?.type!=="commit") throw new Error("release evidence source commit is unavailable");
  if (computeEngineTreeHash(root, sourceCommit, {cache}).hash !== evidence.engineTreeHash) throw new Error("release evidence source commit does not match its engine tree hash");
  if (git(root, ["merge-base", "--is-ancestor", sourceCommit, tagCommit], {allowFailure: true}).status !== 0) throw new Error("release evidence source commit is not an ancestor of its release tag");
  if (requireAncestor && git(root, ["merge-base", "--is-ancestor", tagCommit, targetRef], {allowFailure: true}).status !== 0) throw new Error("release tag has not been merged into the target checkout");
  validateProtectedValidationEvidence(evidence, {root, engineTreeHash: evidence.engineTreeHash, requireReleaseRecord: true, traceSets: taggedTraceSets});
  return {tagName: evidence.tagName, tagCommit, engineTreeHash: evidence.engineTreeHash, evidencePath};
}
