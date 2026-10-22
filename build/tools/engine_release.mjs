#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {readGitObjects} from "./lib/git_batch.mjs";
import {createTestRuntime, removeContainedTemp} from "./lib/contained_temp.mjs";
import {quietTestEnvironment} from "./lib/hardening_test_catalog.mjs";
import {pathToFileURL} from "node:url";
import {GATE_FILES_HARDCODED, hashGateFiles} from "./lib/gate_integrity.mjs";
import {changedEnginePaths, computeEngineTreeHash, engineTreeEntries, globPathMatches, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {RELEASE_OWNER_ENV, beginReleaseMarker, endReleaseMarker, releaseMarkerPath} from "./lib/release_marker.mjs";
import {selectAffectedTests, runAffectedTests, repositoryStatus, canonicalTestEvidence, staleCanonicalTests, canonicalTestInputIdentity, canonicalTestEnvironment, createCanonicalProofContext, testChildEnvironment, seedCanonicalTestCache, readTraceSet, writeTraceSet, tracedTestIdentity, VOLATILE_RUNTIME_INPUT} from "./affected_tests.mjs";
import {createProtectedValidationEvidence, protectedSuiteOutputEvidence, resolveReleaseInputPaths, validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence, sha256, stableStringify} from "./protected_validation_evidence.mjs";
import {planHardeningSuite} from "./lib/hardening_test_catalog.mjs";
import {canonicalTestInputManifest, testInputDigest, validateCanonicalTestInputManifest} from "./lib/canonical_test_cache_inputs.mjs";
import {recordReleaseStepTiming} from "./lib/stage_timing.mjs";
import {exactDigest, qualificationBinding as bindQualification, validateProviderQualificationSnapshot, validateQualificationInventory} from "./lib/provider_qualification_release.mjs";
import {VALIDATE_ONCE_CEILING_MS} from "./lib/validate_once_policy.mjs";
import {appendReuseLedgerRow, readReuseLedger, reuseComponentDigests, reuseIdentitySha256, summarizeReuseLedger} from "./lib/reuse_ledger.mjs";

export function buildCanonicalTestPlan({candidateEngineTreeHash, stressRequired, suites, inputs, externalInputs = [], results}) {
  const body = {schemaVersion: 2, candidateEngineTreeHash, stressRequired, suites, inputs, externalInputs, results};
  return {...body, planSha256: sha256(stableStringify(body))};
}

function writeReleaseTraceSet(root, digest, inputPaths) {
  const canonicalPaths = readTraceSet(root, digest);
  if (!canonicalPaths || stableStringify(canonicalPaths) !== stableStringify(inputPaths)) throw new Error(`canonical test trace set could not be read after writing: ${digest}`);
  const bytes = Buffer.from(`${JSON.stringify({schemaVersion: 1, inputPaths: canonicalPaths})}\n`, "utf8");
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error(`canonical test trace set bytes do not match their digest: ${digest}`);
  const file = path.join(root, "build/releases/tracesets", `${digest}.json`);
  const valid = () => {
    try { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") === digest; }
    catch { return false; }
  };
  if (!valid()) {
    try { fs.accessSync(file); throw new Error(`existing release trace set is corrupt: ${digest}`); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, bytes, {flag: "wx"});
    try { fs.renameSync(temp, file); }
    catch (error) {
      fs.rmSync(temp, {force: true});
      if (!valid()) throw error;
    }
  }
  return digest;
}

export function compactReleaseTestPlan(root, testPlan) {
  if (!testPlan || !Array.isArray(testPlan.results)) throw new Error("canonical test plan results are unavailable for trace-set compaction");
  const {planSha256, ...planBody} = testPlan;
  if (!/^[a-f0-9]{64}$/.test(String(planSha256 || "")) || sha256(stableStringify(planBody)) !== planSha256) throw new Error("canonical test plan hash is invalid before trace-set compaction");
  const results = planBody.results.map(row => {
    const identity = row?.inputIdentity;
    if (!identity || typeof identity !== "object" || !Array.isArray(identity.inputPaths)) throw new Error(`canonical test plan input paths are unavailable for ${row?.test || "unknown test"}`);
    const digest = writeTraceSet(root, identity.inputPaths);
    writeReleaseTraceSet(root, digest, identity.inputPaths);
    const {inputPaths, ...compactIdentity} = identity;
    return {...row, inputIdentity: {...compactIdentity, traceSetSha256: digest}};
  });
  const compactBody = {...planBody, results};
  return {...compactBody, planSha256: sha256(stableStringify(compactBody))};
}

function expandReleaseTestPlan(root, testPlan) {
  if (!testPlan || !Array.isArray(testPlan.results)) return testPlan;
  let changed = false;
  const results = testPlan.results.map(row => {
    const identity = row?.inputIdentity;
    if (!identity || !Object.hasOwn(identity, "traceSetSha256")) return row;
    const inputPaths = resolveReleaseInputPaths(root, identity);
    const {traceSetSha256, ...expandedIdentity} = identity;
    changed = true;
    return {...row, inputIdentity: {...expandedIdentity, inputPaths}};
  });
  if (!changed) return testPlan;
  const {planSha256, ...planBody} = testPlan;
  const expandedBody = {...planBody, results};
  return {...expandedBody, planSha256: sha256(stableStringify(expandedBody))};
}

function git(root, args, {allowFailure = false, rawStdout = false} = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  const stdout = String(result.stdout || "");
  return {status: result.status, stdout: rawStdout ? stdout : stdout.trim(), stderr: String(result.stderr || "").trim(), error: result.error || null};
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

function writeTextAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, value, {encoding: "utf8", flag: "wx"});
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
  const separator = raw.search(/\r?\n\r?\n/);
  const body = separator < 0 ? "" : raw.slice(separator).replace(/^\r?\n\r?\n/, "");
  const trees = [...body.matchAll(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?=\r?\n|$)/gi)], projections = [...body.matchAll(/(?:^|\n)qualificationProjectionDigest=([0-9a-f]{64})(?=\r?\n|$)/gi)];
  const identity = tag.match(/^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/i);
  if (!identity || trees.length !== 1 || projections.length !== 1 || trees[0][1].toLowerCase() !== identity[1].toLowerCase() || projections[0][1].toLowerCase() !== identity[2].toLowerCase()) return null;
  return {tag, engineTreeHash: identity[1].toLowerCase(), qualificationProjectionDigest: identity[2].toLowerCase(), commit: git(root, ["rev-parse", `${ref}^{commit}`]).stdout};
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
    const expectedName = `build/releases/${metadata.engineTreeHash}.${metadata.qualificationProjectionDigest}.json`;
    const evidenceText = git(root, ["show", `${metadata.commit}:${expectedName}`], {allowFailure: true});
    if (evidenceText.status !== 0) continue;
    let evidence;
    try { evidence = JSON.parse(evidenceText.stdout); } catch { continue; }
    const actual = computeEngineTreeHash(root, metadata.commit).hash;
    if (metadata.engineTreeHash !== actual || evidence.engineTreeHash !== actual || evidence.releaseRecordVersion !== 1) continue;
    try {
      validateProtectedValidationEvidence(evidence, {root, engineTreeHash: actual, requireReleaseRecord: true});
      verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: tag, requireAncestor: false,cache:"bypass"});
    }
    catch { continue; }
    const distance = Number(git(root, ["rev-list", "--count", `${metadata.commit}..${head}`]).stdout);
    candidates.push({...metadata, evidence, distance, createdAt: Number(createdAtRaw) || 0});
  }
  candidates.sort((left, right) => left.distance - right.distance || right.createdAt - left.createdAt || left.tag.localeCompare(right.tag));
  if (candidates.length) return candidates[0];
  const legacy = git(root, ["log", head, "--format=%H%x09%ct%x09%s", "--grep=^release: engine"], {allowFailure: true});
  for (const row of legacy.stdout.split(/\r?\n/).filter(Boolean)) {
    const [commit, createdAtRaw, ...subject] = row.split("\t");
    if (!/^[0-9a-f]{40}$/i.test(commit || "") || !subject.join("\t").startsWith("release: engine")) continue;
    return {tag: commit, commit, legacy: true, distance: Number(git(root, ["rev-list", "--count", `${commit}..${head}`]).stdout), createdAt: Number(createdAtRaw) || 0};
  }
  return null;
}

function findComparisonBase(root, head, previous, policy) {
  if (previous?.legacy) return {kind: "legacy-release-commit", ref: previous.commit, commit: previous.commit};
  if (previous) return {kind: "previous-annotated-release", ref: previous.tag, commit: previous.commit};
  const ref = String(policy.comparisonBaseRef || "");
  if (!ref || ref.startsWith("-") || /[\r\n]/.test(ref)) throw new Error("engine release policy must name a comparisonBaseRef for unreleased branches");
  const mergeBase = git(root, ["merge-base", head, ref], {allowFailure: true});
  if (mergeBase.status !== 0 || !/^[0-9a-f]{40}$/i.test(mergeBase.stdout)) {
    throw new Error(`engine release could not find the merge-base of ${head} and ${ref}`);
  }
  return {kind: "merge-base", ref, commit: mergeBase.stdout};
}

function createComparisonCheckout(root, commit) {
  const runtime = createTestRuntime(root, "erb");
  const checkout = path.join(runtime.directory, "c");
  let added = false;
  const cleanup = () => {
    // Unlink every junction before asking Git to remove its registration. The
    // contained remover never follows node_modules or any fixture reparse point.
    try { removeContainedTemp(root, checkout); }
    finally {
      try { if (added) git(root, ["worktree", "prune"], {allowFailure: true}); }
      finally { runtime.finish(true); }
    }
  };
  try {
    const add = git(root, ["worktree", "add", "--detach", checkout, commit], {allowFailure: true});
    added = true;
    if (add.status !== 0) throw new Error(`could not create comparison worktree at ${commit}: ${add.stderr || add.stdout}`);
    const modulesSource = path.join(root, "node_modules");
    if (fs.existsSync(modulesSource)) fs.symlinkSync(modulesSource, path.join(checkout, "node_modules"), "junction");
    return {root: checkout, cleanup};
  } catch (error) { cleanup(); throw error; }
}

function normalizeSuiteTest(root, value) {
  const clean = String(value || "").replace(/#\d+/g, "").replace(/:(?:TIMEOUT|SOURCE_MUTATION)$/, "").replaceAll("\\", "/");
  if (clean.startsWith("build/tools/") || clean.startsWith("engine/tests/") || clean.startsWith("engine-tests/")) return clean;
  if (fs.existsSync(path.join(root, clean))) return clean;
  for (const candidate of [`engine/tests/${clean}`, `engine-tests/${clean}`, `build/tools/${clean}`]) {
    if (fs.existsSync(path.join(root, candidate))) return candidate;
  }
  return `build/tools/${clean}`;
}

const COMPARISON_CACHE_SCOPES = new Set(["candidate", "input-closure", "traced"]);
const COMPARISON_LIVE_TEST = /^(?:test_live_.*\.mjs|test_.*integration_live.*\.mjs)$/i;
// Must match TRACE_HARNESS_INPUTS in affected_tests.mjs (W477); the rest of the harness binds via harnessContractSha256.
const COMPARISON_TRACE_HARNESS_INPUTS = ["build/tools/lib/test_input_trace.mjs", "build/tools/lib/contained_temp.mjs", "package-lock.json", "node_modules/.package-lock.json"];
const COMPARISON_DIGEST = /^[a-f0-9]{64}$/i;
const COMPARISON_MAX_TREE_BYTES = 64 * 1024 * 1024;
const COMPARISON_MAX_BLOB_BYTES = 32 * 1024 * 1024;
const COMPARISON_MAX_PROJECTION_ENTRIES = 4096;
const COMPARISON_TEST_PLAN_TREE_ENV = "TEST_PLAN_CANDIDATE_TREE_HASH";

function comparisonReuseLedgerPath(root) {
  const runtimeFile=path.join(root,"build/runtime/reuse_ledger.jsonl");
  let ignoresRuntime=false;
  try { ignoresRuntime=/^\s*(?:\/)?build\/runtime\/(?:\*|\*\/\*|)$|^\s*\/build\/runtime\/\s*$/m.test(fs.readFileSync(path.join(root,".gitignore"),"utf8")); } catch {}
  return ignoresRuntime?runtimeFile:path.join(path.dirname(releaseMarkerPath(root)),"comparison_reuse_ledger.jsonl");
}

function canonicalEqual(left, right) {
  try { return stableStringify(left) === stableStringify(right); } catch { return false; }
}

function validComparisonDigest(value) { return typeof value === "string" && COMPARISON_DIGEST.test(value); }

function validComparisonPath(value) {
  if (typeof value !== "string" || !value || value.includes("\\") || /[\0\r\n:]/.test(value) || value.startsWith("/") || /^[a-z]:/i.test(value)) return false;
  const parts = value.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git" || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) return false;
  return true;
}

function validComparisonProjectionPath(value) {
  return validComparisonPath(value)
    && !VOLATILE_RUNTIME_INPUT.test(value)
    && !value.split("/").some(part => part === ".env" || part.startsWith(".env."))
    && (!value.split("/").includes("node_modules") || value === "node_modules/.package-lock.json");
}

function comparisonTracePath(value) {
  if (typeof value !== "string") return null;
  const match = /^@(probe|list|tree|tool|toolpath)\/(.*)$/.exec(value);
  if (!match) {
    if (value.startsWith("@") || !validComparisonPath(value)) return null;
    return {kind: "file", relative: value, original: value};
  }
  const [, kind, suffix] = match;
  if (!suffix) return null;
  if (kind === "tool") return /^[^/\\:]+$/.test(suffix) && !/[. ]$/.test(suffix) ? {kind, suffix, original: value} : null;
  if (kind === "toolpath") {
    const absolute = process.platform === "win32" ? suffix : `/${suffix}`;
    if (!path.isAbsolute(absolute) || (process.platform === "win32" && !/^[a-z]:\//i.test(suffix)) || (process.platform !== "win32" && suffix.startsWith("/"))) return null;
    return {kind, suffix, absolute, original: value};
  }
  if (!validComparisonPath(suffix)) return null;
  return {kind, relative: suffix, original: value};
}

function tracePathSetIsSafe(root, test, inputPaths) {
  if (!Array.isArray(inputPaths) || !inputPaths.length) return false;
  const parsed = [];
  const folded = new Map();
  for (const value of inputPaths) {
    const item = comparisonTracePath(value);
    if (!item) return false;
    if (item.relative && (VOLATILE_RUNTIME_INPUT.test(item.relative) || item.relative.split("/").some(part => part === ".env" || part.startsWith(".env.")))) return false;
    if (item.relative?.split("/").some(part => part === "node_modules") && item.relative !== "node_modules/.package-lock.json") return false;
    if (item.kind === "toolpath") {
      const absolute = path.resolve(item.absolute);
      const projectionParent = path.resolve(root, "build/runtime/engine_release_comparison_identity");
      const rel = path.relative(projectionParent, absolute);
      if (rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel))) return false;
    }
    if (process.platform === "win32" && item.relative) {
      const key = item.relative.toLowerCase();
      if (folded.has(key) && folded.get(key) !== item.relative) return false;
      folded.set(key, item.relative);
    }
    parsed.push(item);
  }
  const relativeInputs = new Set(parsed.filter(item => item.relative).map(item => item.relative));
  if (!relativeInputs.has(String(test).replaceAll("\\", "/"))) return false;
  for (const required of COMPARISON_TRACE_HARNESS_INPUTS) if (!relativeInputs.has(required)) return false;
  return true;
}

function parseComparisonTree(root, commit) {
  const result = spawnSync("git", ["ls-tree", "-r", "-t", "-z", "--full-tree", commit], {cwd: root, windowsHide: true, shell: false, maxBuffer: COMPARISON_MAX_TREE_BYTES, timeout: 15000});
  if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout) || result.stdout.length >= COMPARISON_MAX_TREE_BYTES) throw new Error("comparison tree unavailable");
  const index = new Map();
  for (const entry of result.stdout.toString("utf8").split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    if (tab < 0) throw new Error("malformed comparison tree");
    const [mode, type, objectId] = entry.slice(0, tab).split(" ");
    const relative = entry.slice(tab + 1);
    if (!/^[0-7]{6}$/.test(mode) || !/^(?:blob|tree|commit)$/.test(type) || !/^[a-f0-9]{40,64}$/i.test(objectId) || !validComparisonPath(relative)) throw new Error("unsafe comparison tree entry");
    if (index.has(relative)) throw new Error("duplicate comparison tree entry");
    index.set(relative, {mode, type, objectId});
  }
  return index;
}

function withComparisonTraceRoot(root, commit, inputPaths, callback, test = null, metadataIndex = null) {
  const rootReal = fs.realpathSync(root);
  const parent = path.resolve(rootReal, "build/runtime/engine_release_comparison_identity");
  let projection = null;
  try {
    let ancestor = rootReal;
    for (const part of ["build", "runtime", "engine_release_comparison_identity"]) {
      ancestor = path.join(ancestor, part);
      try {
        const stat = fs.lstatSync(ancestor);
        if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
      } catch (error) {
        if (error?.code !== "ENOENT") return null;
        fs.mkdirSync(ancestor);
      }
    }
    const parentReal = fs.realpathSync(parent);
    const parentRel = path.relative(rootReal, parentReal);
    if (parentReal !== path.resolve(rootReal, "build/runtime/engine_release_comparison_identity") || !parentRel || parentRel.startsWith(`..${path.sep}`) || parentRel === ".." || path.isAbsolute(parentRel)) return null;
    projection = fs.mkdtempSync(path.join(parentReal, "trace-"));
    const index = metadataIndex || parseComparisonTree(root, commit), requirements = new Map();
    let totalBlobBytes = 0;
    const addRequirement = (relative, kind) => {
      if (!validComparisonProjectionPath(relative)) throw new Error("unsafe projection child");
      const prior = requirements.get(relative);
      if (prior === "placeholder" && kind !== "placeholder") { requirements.set(relative, kind); return; }
      if (kind === "placeholder" && prior && prior !== "placeholder") return;
      if (prior && prior !== kind && !(prior === "dir" && kind === "dir")) throw new Error("conflicting projection requirements");
      requirements.set(relative, kind);
      if (requirements.size > COMPARISON_MAX_PROJECTION_ENTRIES) throw new Error("projection entry limit exceeded");
    };
    const lookup = relative => {
      const parts = relative.split("/");
      let parentRel = "";
      for (let i = 0; i < parts.length - 1; i++) {
        parentRel = parentRel ? `${parentRel}/${parts[i]}` : parts[i];
        const ancestor = index.get(parentRel);
        if (ancestor && (ancestor.mode === "120000" || ancestor.mode === "160000" || ancestor.type === "commit" || ancestor.type !== "tree")) throw new Error("linked comparison input");
      }
      const row = index.get(relative);
      if (row && (row.mode === "120000" || row.mode === "160000" || row.type === "commit")) throw new Error("linked comparison input");
      return row || null;
    };
    const addTree = relative => {
      const selected = lookup(relative);
      if (!selected) return;
      if (selected.type !== "tree" || selected.mode !== "040000") throw new Error("tree input is not a directory");
      addRequirement(relative, "dir");
      for (const [child, row] of index) if (child.startsWith(`${relative}/`)) {
        if (!validComparisonProjectionPath(child) || row.mode === "120000" || row.mode === "160000" || row.type === "commit") throw new Error("unsafe tree child");
        if (row.type === "tree") addRequirement(child, "dir");
        else if (row.type === "blob" && (row.mode === "100644" || row.mode === "100755")) addRequirement(child, "file");
        else throw new Error("unsupported tree child");
      }
    };
    for (const original of inputPaths) {
      const item = comparisonTracePath(original);
      if (!item) throw new Error("unsupported trace path");
      if (item.kind === "toolpath") {
        const relative = path.relative(parentReal, path.resolve(item.absolute));
        if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("tool resolves inside projection root");
        continue;
      }
      if (item.kind === "tool") continue;
      const relative = item.relative;
      if (relative === "node_modules/.package-lock.json") {
        const lockRow = lookup(relative);
        if (lockRow && (lockRow.type !== "blob" || !["100644", "100755"].includes(lockRow.mode))) throw new Error("dependency lock is not a regular blob");
        addRequirement(relative, "external-lock");
        continue;
      }
      const row = lookup(relative);
      if (!row) continue;
      if (item.kind === "tree") { addTree(relative); continue; }
      if (item.kind === "list") {
        if (row.type !== "tree" || row.mode !== "040000") throw new Error("list input is not a directory");
        addRequirement(relative, "dir");
        for (const [child, childRow] of index) if (child.startsWith(`${relative}/`) && !child.slice(relative.length + 1).includes("/")) {
          if (childRow.mode === "120000" || childRow.mode === "160000" || childRow.type === "commit") throw new Error("linked list child");
          addRequirement(child, childRow.type === "tree" ? "dir" : childRow.mode === "100644" || childRow.mode === "100755" ? "placeholder" : "unsupported");
          if (requirements.get(child) === "unsupported") throw new Error("unsupported list child");
        }
        continue;
      }
      if (row.type === "tree" && row.mode === "040000") addRequirement(relative, "dir");
      else if (row.type === "blob" && (row.mode === "100644" || row.mode === "100755")) addRequirement(relative, "file");
      else throw new Error("unsupported input type");
    }
    const testPath = test ? String(test).replaceAll("\\", "/") : inputPaths.find(value => typeof value === "string" && /(?:^|\/)test_[^/]+\.mjs$/i.test(value))?.replace(/^@(?:probe|list|tree)\//, "");
    const testRow = testPath ? lookup(testPath) : null;
    if (!testRow || testRow.type !== "blob" || !["100644", "100755"].includes(testRow.mode)) throw new Error("comparison test is not a regular blob");
    if (!requirements.has(testPath)) throw new Error("comparison test missing from projection");
    const blobSpecs = [...new Set([...requirements].filter(([, kind]) => kind === "file").map(([relative]) => index.get(relative)?.objectId).filter(Boolean))];
    let blobCache;
    try { blobCache = readGitObjects(root, blobSpecs, {maxBuffer: COMPARISON_MAX_BLOB_BYTES + blobSpecs.length * 256 + 1024}); }
    catch { throw new Error("comparison blob unavailable"); }
    const accountedBlobs = new Set();
    const readBlob = objectId => {
      const object = blobCache.get(objectId);
      if (!object || object.missing || object.type !== "blob" || object.size > COMPARISON_MAX_BLOB_BYTES) throw new Error("comparison blob unavailable");
      if (!accountedBlobs.has(objectId)) {
        totalBlobBytes += object.size;
        accountedBlobs.add(objectId);
        if (totalBlobBytes > COMPARISON_MAX_BLOB_BYTES) throw new Error("projection byte limit exceeded");
      }
      return object.bytes;
    };
    for (const [relative, kind] of requirements) {
      const target = path.join(projection, ...relative.split("/"));
      if (kind === "dir") { fs.mkdirSync(target, {recursive: true}); continue; }
      fs.mkdirSync(path.dirname(target), {recursive: true});
      if (kind === "external-lock") {
        const source = path.join(root, relative);
        try { const stat = fs.lstatSync(source); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("dependency lock is not a file"); const bytes = fs.readFileSync(source); totalBlobBytes += bytes.length; if (totalBlobBytes > COMPARISON_MAX_BLOB_BYTES) throw new Error("projection byte limit exceeded"); fs.writeFileSync(target, bytes, {flag: "wx"}); }
        catch (error) { if (error?.code !== "ENOENT") throw error; }
        continue;
      }
      if (kind === "placeholder") { fs.writeFileSync(target, Buffer.alloc(0), {flag: "wx"}); continue; }
      const row = index.get(relative);
      if (!row || row.type !== "blob" || !["100644", "100755"].includes(row.mode)) throw new Error("projection source object missing");
      fs.writeFileSync(target, readBlob(row.objectId), {flag: "wx", mode: row.mode === "100755" ? 0o755 : 0o644});
    }
    return callback(projection);
  } catch {
    return null;
  } finally {
    if (projection) {
      try {
        const parentReal = fs.realpathSync(parent), resolved = path.resolve(projection), relative = path.relative(parentReal, resolved);
        const inspect = directory => {
          for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
            const child = path.join(directory, entry.name), stat = fs.lstatSync(child);
            if (stat.isSymbolicLink()) throw new Error("projection cleanup encountered link");
            if (stat.isDirectory()) inspect(child);
          }
        };
        if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error("projection cleanup escaped runtime parent");
        inspect(resolved);
        fs.rmSync(resolved, {recursive: true, force: false});
      } catch {
        const error = new Error("comparison projection cleanup failed");
        error.code = "ERR_COMPARISON_PROJECTION_CLEANUP";
        throw error;
      }
    }
  }
}

export function findComparisonPasses(root, comparison, tests, {now = Date.now()} = {}) {
  const hits = new Map();
  if (!Array.isArray(tests) || !tests.length) return hits;
  let rows;
  try {
    const file = path.join(path.dirname(releaseMarkerPath(root)), "canonical_test_results.json");
    const cache = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!cache || cache.schemaVersion !== 1 || !Array.isArray(cache.records)) return hits;
    rows = cache.records;
  } catch { return hits; }
  const requested = new Set(tests.map(test => normalizeSuiteTest(root, test)));
  const commit = comparison?.commit;
  if (typeof commit !== "string" || !/^[a-f0-9]{40,64}$/i.test(commit)) return hits;
  try {
    const resolved = git(root, ["rev-parse", `${commit}^{commit}`]).stdout;
    if (resolved !== commit) return hits;
  } catch { return hits; }
  let baseHash;
  try { baseHash = computeEngineTreeHash(root, commit).hash; } catch { return hits; }
  const eligible = rows.filter(row => {
    if (!row || typeof row !== "object" || Array.isArray(row) || row.schemaVersion !== 1 || !requested.has(row.test) || row.status !== "passed" || row.sourceIsolation !== true || row.sourceCommit !== commit || row.sourceEngineTreeHash !== baseHash || !COMPARISON_CACHE_SCOPES.has(row.cacheScope)) return false;
    if (![row.identitySha256, row.inputClosureSha256, row.environmentSha256, row.outputSha256].every(validComparisonDigest) || !Array.isArray(row.command) || !row.command.every(item => typeof item === "string") || !row.runtime || typeof row.runtime !== "object" || Array.isArray(row.runtime)) return false;
    if (COMPARISON_LIVE_TEST.test(path.posix.basename(row.test.replaceAll("\\", "/")))) return false;
    const recordedAt = Date.parse(row.recordedAt), age = now - recordedAt;
    return Number.isFinite(recordedAt) && age >= 0 && age <= VALIDATE_ONCE_CEILING_MS;
  }).sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || a.identitySha256.localeCompare(b.identitySha256));
  let headHash;
  const treeCache = new Map();
  for (const row of eligible) {
    if (hits.has(row.test)) continue;
    try {
      if (row.cacheScope === "candidate") {
        if (headHash === undefined) { const head = git(root, ["rev-parse", "HEAD^{commit}"]).stdout; headHash = computeEngineTreeHash(root, head).hash; }
        if (headHash !== baseHash || repositoryStatus(root) !== "") continue;
      }
      let identity;
      if (row.cacheScope === "traced") {
        const inputPaths = readTraceSet(root, row.traceSetSha256);
        if (!inputPaths || !tracePathSetIsSafe(root, row.test, inputPaths)) continue;
        identity = tracedTestIdentity(root, row.test, inputPaths);
        if (!identityMatchesRecord(identity, row)) {
          if (!treeCache.has(commit)) treeCache.set(commit, parseComparisonTree(root, commit));
          identity = withComparisonTraceRoot(root, commit, inputPaths, projectionRoot => tracedTestIdentity(projectionRoot, row.test, inputPaths), row.test, treeCache.get(commit));
        }
      } else identity = canonicalTestInputIdentity(root, row.test, {candidateTreeHash: baseHash});
      if (identityMatchesRecord(identity, row) && identity?.cacheScope === row.cacheScope) hits.set(row.test, reusedComparisonBaseline(row));
    } catch (error) {
      if (error?.code === "ERR_COMPARISON_PROJECTION_CLEANUP") throw error;
      /* use-time identity uncertainty is a miss */
    }
  }
  const projectionFile = path.join(root, "build/audit/provider_qualification_release.json");
  const projectionDigest = fs.existsSync(projectionFile) ? crypto.createHash("sha256").update(fs.readFileSync(projectionFile)).digest("hex") : null;
  for (const test of [...requested].sort()) {
    const matching = eligible.find(row => row.test === test);
    const components = reuseComponentDigests({sourceCommit: commit, sourceTree: baseHash, qualificationProjection: projectionDigest,
      testInputClosure: matching ? {scope: matching.cacheScope, closure: matching.inputClosureSha256, identity: matching.identitySha256} : {scope: "missing"},
      commandRuntime: matching ? {command: matching.command, runtime: matching.runtime} : {available: false}, policy: {maxAgeMs: VALIDATE_ONCE_CEILING_MS}});
    appendReuseLedgerRow({ledgerPath: comparisonReuseLedgerPath(root), row: {
      step: "release-comparison-baseline", unitId: `test-${crypto.createHash("sha256").update(test).digest("hex")}`,
      identitySha256: reuseIdentitySha256(components), outcome: hits.has(test) ? "hit" : "miss",
      missReason: hits.has(test) ? null : "baseline-not-current", componentDigests: components,
    }});
  }
  return hits;
}

function identityMatchesRecord(identity, row) {
  return identity && identity.identitySha256 === row.identitySha256 && identity.inputClosureSha256 === row.inputClosureSha256 && identity.environmentSha256 === row.environmentSha256 && identity.cacheScope === row.cacheScope && canonicalEqual(identity.command, row.command) && canonicalEqual(identity.runtime, row.runtime);
}

function reusedComparisonBaseline(row) {
  return {status: "passed", exitCode: 0, error: null, output: "", execution: "reused", reusedResult: {
    kind: "comparison-isolated-record", sourceCommit: row.sourceCommit, engineTreeHash: row.sourceEngineTreeHash,
    identitySha256: row.identitySha256, cacheScope: row.cacheScope, recordedAt: row.recordedAt,
    outputSha256: row.outputSha256, traceSetSha256: row.cacheScope === "traced" ? row.traceSetSha256 : null,
  }};
}

export function classifyTestFailures(root, comparison, failures, {run = spawnSync, findPasses = findComparisonPasses, createCheckout = createComparisonCheckout} = {}) {
  if (!failures.length) return {newFailures: [], preExistingFailures: []};
  const tests = failures.map(failure => normalizeSuiteTest(root, failure.test));
  const sourceCommit = git(root, ["rev-parse", "HEAD"]).stdout;
  let reused;
  try { reused = findPasses(root, comparison, [...new Set(tests)]); } catch (error) {
    if (error?.code === "ERR_COMPARISON_PROJECTION_CLEANUP") throw error;
    reused = new Map();
  }
  if (!(reused instanceof Map)) reused = new Map();
  const misses = new Set(tests.filter(test => !reused.has(test)));
  let worktree = null, checkoutError = null;
  if (misses.size) {
    try { worktree = createCheckout(root, comparison.commit); } catch (error) { checkoutError = error; }
  }
  const classified = [];
  const originalCandidateTree = process.env[COMPARISON_TEST_PLAN_TREE_ENV];
  const hadCandidateTree = Object.prototype.hasOwnProperty.call(process.env, COMPARISON_TEST_PLAN_TREE_ENV);
  try {
    let comparisonTreeHash = null;
    if (worktree) {
      try { const head = git(worktree.root, ["rev-parse", "HEAD^{commit}"]).stdout; comparisonTreeHash = computeEngineTreeHash(worktree.root, head).hash; } catch { comparisonTreeHash = null; }
    }
    for (let i = 0; i < failures.length; i++) {
      const failure = failures[i], test = tests[i];
      let baseline;
      if (reused.has(test)) baseline = reused.get(test);
      else if (checkoutError) baseline = {status: "unavailable", reason: checkoutError.message};
      else if (!worktree) baseline = {status: "unavailable", reason: "comparison checkout unavailable"};
      else {
        const baselinePath = path.join(worktree.root, test);
        baseline = {status: "unavailable", reason: null};
        if (!fs.existsSync(baselinePath)) baseline = {status: "missing", reason: "test did not exist at comparison revision"};
        else {
          try {
            const before = repositoryStatus(worktree.root);
            if (comparisonTreeHash) process.env[COMPARISON_TEST_PLAN_TREE_ENV] = comparisonTreeHash;
            else delete process.env[COMPARISON_TEST_PLAN_TREE_ENV];
            let result;
            try {
              [result] = runAffectedTests(worktree.root, [test], {run, status: repositoryStatus, continueOnFailure: true, stdio: "pipe", cache: comparisonTreeHash !== null});
            } finally {
              if (hadCandidateTree) process.env[COMPARISON_TEST_PLAN_TREE_ENV] = originalCandidateTree;
              else delete process.env[COMPARISON_TEST_PLAN_TREE_ENV];
            }
            const after = repositoryStatus(worktree.root);
            if (before !== after) throw new Error("comparison test changed its checkout");
            baseline = result.error || result.exitCode == null
              ? {status: "unavailable", reason: result.error || "comparison test did not return an exit code", output: result.output}
              : {status: result.status, exitCode: result.exitCode, error: null, output: result.output};
          } catch (error) {
            baseline = {status: "unavailable", reason: error.message};
          }
        }
      }
      const releaseBucket = baseline.status === "failed" ? "PRE-EXISTING" : "NEW";
      classified.push({test, releaseBucket, sourceCommit, comparison,
        current: {exitCode: failure.exitCode ?? null, error: failure.error || null, output: failure.output || ""},
        baseline, protectedSuites: [], blocking: releaseBucket === "NEW"});
    }
  } finally {
    if (hadCandidateTree) process.env[COMPARISON_TEST_PLAN_TREE_ENV] = originalCandidateTree;
    else delete process.env[COMPARISON_TEST_PLAN_TREE_ENV];
    if (worktree) worktree.cleanup();
  }
  return {newFailures: classified.filter(row => row.releaseBucket === "NEW"), preExistingFailures: classified.filter(row => row.releaseBucket === "PRE-EXISTING")};
}

function belongsToProtectedAll(policy, test) {
  return (policy.protectedAllTestPaths || []).some(pattern => globPathMatches(pattern, test));
}

function canonicalTestName(name) {
  const relative = String(name).replaceAll("\\", "/");
  return relative.includes("/") ? relative : "build/tools/" + relative;
}

export function assessHotfixAdmission(root, {head, previousRelease, changedPaths = [], affected = null} = {}) {
  const deny = reason => ({eligible: false, reason});
  if (!previousRelease?.tag || !previousRelease.evidence?.testPlan) return deny("no validated annotated baseline with canonical test evidence");
  if (!Array.isArray(affected?.tests) || !affected.tests.length) return deny("change has no mapped reproducer or impacted tests");
  if (affected.unmappedFiles?.length) return deny("change set includes unmapped engine paths");
  const paths = [...new Set(changedPaths.map(value => String(value).replaceAll("\\", "/")))];
  if (!paths.length || paths.length > 3) return deny("change set is empty or exceeds the narrow hotfix file limit");
  const producerPaths = paths.filter(value => /^build\/tools\/(?!lib\/|test_)[^/]+\.mjs$/i.test(value));
  const testPaths = paths.filter(value => /^(?:build\/tools|engine\/tests|engine-tests)\/(?:[^/]+\/)*test_[^/]+\.mjs$/i.test(value));
  if (producerPaths.length !== 1 || producerPaths.length + testPaths.length !== paths.length || testPaths.length > 2) {
    return deny("only one leaf producer and up to two directly scoped regression tests qualify");
  }
  if (paths.some(relative => GATE_FILES_HARDCODED.includes(relative))) return deny("protected hardening or policy files changed");
  const status = git(root, ["diff", "--name-status", "-M", previousRelease.tag, head, "--"]).stdout;
  const statuses = status.split(/\r?\n/).filter(Boolean).map(row => row.split(/\t/, 1)[0]);
  if (statuses.some(value => value !== "M")) return deny("test discovery changed through an add, delete, copy, or rename");
  return {eligible: true, reason: "single mapped leaf producer with known dependency closure", changedPaths: paths, impactedTests: affected.tests};
}

function queueRepairOrder(root, failure, now, generatedRepairOrders) {
  const date = now().toISOString().slice(0, 10);
  const slug = path.posix.basename(failure.test).replace(/\.mjs$/i, "").replace(/[^a-z0-9_-]+/gi, "-");
  const id = crypto.createHash("sha256").update(`${failure.test}\n${failure.comparison.commit}\n${failure.current.output}`).digest("hex").slice(0, 12);
  const relative = `plan/orders/auto/${date}-${slug}-${id}.md`;
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    const body = [
      `# Repair pre-existing engine test failure: ${failure.test}`,
      "",
      `- Detected at source commit: ${failure.sourceCommit}`,
      `- Comparison baseline: ${failure.comparison.kind} ${failure.comparison.ref} (${failure.comparison.commit})`,
      `- Test result: PRE-EXISTING (failed on both candidate and comparison baseline)`,
      "- Release behavior: reported without blocking unless a protected critical/all/stress suite also fails.",
      "",
      "## Current failure evidence",
      "",
      "```text",
      String(failure.current.output || failure.current.error || "No captured diagnostic output.").trim().slice(-6000),
      "```",
      "",
    ].join("\n");
    const bytes = Buffer.from(body, "utf8");
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, bytes, {flag: "wx"});
    generatedRepairOrders.set(relative, {byteLength: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex")});
  }
  return relative;
}

function writeReleaseReport(root, report) {
  const file = path.join(root, "build/runtime/engine_release_reports", `${report.engineTreeHash}.json`);
  writeJsonAtomic(file, report);
  return path.relative(root, file).replaceAll("\\", "/");
}

function validateReusableRelease(root, file, expectedTreeHash) {
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`existing release evidence is unreadable: ${error.message}`); }
  validateProtectedValidationEvidence(evidence, {root, engineTreeHash: expectedTreeHash, protectedFiles: currentEngineProtectedHashes(root), requireReleaseRecord: true});
  if (evidence.sourceCommit !== git(root, ["rev-parse", `${evidence.sourceCommit}^{commit}`]).stdout) throw new Error("release evidence source commit is unavailable");
  if (computeEngineTreeHash(root, evidence.sourceCommit).hash !== expectedTreeHash) throw new Error("release evidence source commit does not have the recorded engine tree hash");
  verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: "HEAD", requireAncestor: true,cache:"bypass"});
  return evidence;
}

// A preship hardening pass publishes one canonical PASS per test. When every member
// of this exact suite still matches its current traced identity, consume that
// VALIDATION_RECORDED receipt instead of launching the suite again.
const recordedSuiteProofs = new Map();
export function preshipIdentityDigests(root, receipt, candidateTreeHash) {
  const table = receipt?.identityTable;
  if (!table || table.schemaVersion !== 1 || table.engineTreeHash !== candidateTreeHash || !Array.isArray(table.results)) return null;
  const {sha256: digest, ...body} = table;
  if (!/^[a-f0-9]{64}$/.test(String(digest || "")) || sha256(body) !== digest) return null;
  const inputByPath = validateCanonicalTestInputManifest({schemaVersion: 2, inputs: table.inputs, externalInputs: table.externalInputs});
  const fastDeferred = Array.isArray(receipt.deferredSuites) && receipt.deferredSuites.length === 1 && receipt.deferredSuites[0] === "all";
  const expected = planHardeningSuite(root, fastDeferred ? "critical" : "all").map(canonicalTestName);
  const resultNames = table.results.map(row => row?.test);
  if (new Set(resultNames).size !== resultNames.length || table.results.some(row => row?.status !== "passed")
      || resultNames.length !== expected.length || expected.some((test, index) => resultNames[index] !== test)) return null;
  if (fastDeferred) {
    const classifierFile = path.join(root, "build/tools/lib/ship_fast_path.mjs");
    const classifierSha256 = fs.existsSync(classifierFile) ? crypto.createHash("sha256").update(fs.readFileSync(classifierFile)).digest("hex") : null;
    if (!receipt.fastPath || !Array.isArray(receipt.fastPath.changedPaths)
        || receipt.fastPath.changedPaths.some(value => typeof value !== "string")
        || receipt.fastPath.classifierSha256 !== classifierSha256
        || stableStringify(receipt.suites?.critical?.tests) !== stableStringify(expected)) return null;
  }
  if (table.results.length !== expected.length || table.results.some((row, index) => row?.test !== expected[index] || row.status !== "passed" || !Array.isArray(row.inputIdentity?.inputPaths) || row.inputIdentity.inputPaths.some(input => !inputByPath.has(input)))) return null;
  const environment = testChildEnvironment(), verified = new Map();
  for (const [input, digest] of inputByPath) {
    const actual = testInputDigest(root, input, environment);
    if (actual !== digest) return null;
    verified.set(input, actual);
  }
  return verified;
}
export function recordedSuiteResult(root, mode, candidateTreeHash) {
  // Preship runs --all and records its critical subset. Single-pass test results
  // cannot stand in for the policy's multi-round stress invocation.
  if (!["critical", "all"].includes(mode)) return null;
  const names = planHardeningSuite(root, mode).map(canonicalTestName);
  if (!names.length) return null;
  const priorCandidate = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
  process.env.TEST_PLAN_CANDIDATE_TREE_HASH = candidateTreeHash;
  try {
    const receiptFile = path.join(root, "build/runtime/validation_recorded.json");
    const receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
    const fastDeferred = Array.isArray(receipt.deferredSuites) && receipt.deferredSuites.length === 1 && receipt.deferredSuites[0] === "all";
    if (receipt.schemaVersion !== 1 || receipt.kind !== "VALIDATION_RECORDED" || receipt.step !== "preship" || receipt.engineTreeHash !== candidateTreeHash) return null;
    if (fastDeferred && (mode !== "all" || !receipt.fastPath)) {
      if (mode !== "critical" || stableStringify(receipt.suites?.critical?.tests) !== stableStringify(names)) return null;
    }
    if (fastDeferred && mode === "all") {
      if (!preshipIdentityDigests(root, receipt, candidateTreeHash)) return null;
      return {mode: "all", status: "deferred", failed: 0, reason: "fast-path: full suite runs after adoption"};
    }
    if (!fastDeferred && stableStringify(receipt.suites?.[mode]?.tests) !== stableStringify(names)) return null;
    if (fastDeferred && mode === "critical" && stableStringify(receipt.suites?.critical?.tests) !== stableStringify(names)) return null;
    const cacheFile = path.join(path.dirname(releaseMarkerPath(root)), "canonical_test_results.json");
    const stat = fs.statSync(cacheFile), receiptStat = fs.statSync(receiptFile), key = `${path.resolve(root)}\0${candidateTreeHash}\0${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}\0${receiptStat.size}:${receiptStat.mtimeMs}:${receiptStat.ctimeMs}:${receiptStat.ino}`;
    if (!recordedSuiteProofs.has(key)) {
      recordedSuiteProofs.clear();
      const verified = preshipIdentityDigests(root, receipt, candidateTreeHash);
      recordedSuiteProofs.set(key, createCanonicalProofContext(root, verified));
    }
    const evidence = canonicalTestEvidence(root, names, {candidateTreeHash, proof: recordedSuiteProofs.get(key)});
    // canonicalTestEvidence rechecks each recorded input against this tree and binds a
    // cross-tree PASS to its prior isolated result. A source-tree equality check here
    // discarded valid preship receipts whenever an unchanged test came from a prior
    // release, causing critical and all to run again with zero child executions.
    if (evidence.results.length !== names.length || evidence.results.some(row => row.status !== "passed" ||
        (row.sourceEngineTreeHash !== candidateTreeHash && (row.execution !== "reused" || row.reusedResult?.resultSha256 !== row.resultSha256)))) return null;
    const recordedIdentity = sha256(evidence.results.map(row => ({test: row.test, identitySha256: row.inputIdentity.identitySha256, outputSha256: row.outputSha256})));
    if (receipt.suites?.[mode]?.identitySha256 !== recordedIdentity) return null;
    const byTest = new Map(evidence.results.map(row => [row.test, row]));
    const outputRows = names.map(test => ({status: "PASS", test: path.posix.basename(byTest.get(test)?.test || test)}));
    const outputSha256 = protectedSuiteOutputEvidence(outputRows.map(row => `PASS ${row.test}`).join("\n")).outputSha256;
    return {mode, status: "passed", failed: 0, failedTests: [], outputSha256, outputLineCount: outputRows.length, outputRows,
      execution: "reused", validationRecorded: true, recordedIdentity };
  } catch { return null; }
  finally { if (priorCandidate === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH; else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = priorCandidate; }
}

export function runReleaseSuite(root, mode, args, run, {candidateTreeHash, allowBaselineCache = false, hotfixMode = false} = {}) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const sourceCommit = git(root, ["rev-parse", "HEAD"]).stdout;
  const qualificationProjection = fs.existsSync(path.join(root, "build/audit/provider_qualification_release.json"))
    ? crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "build/audit/provider_qualification_release.json"))).digest("hex") : null;
  const suiteIdentityParts = {
    source: {commit: sourceCommit, tree: candidateTreeHash},
    qualificationProjection,
    testInputClosure: {suite: mode, args, testCatalog: fs.existsSync(path.join(root, "build/tools/lib/hardening_test_catalog.mjs")) ? crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "build/tools/lib/hardening_test_catalog.mjs"))).digest("hex") : null},
    commandRuntime: {command: process.execPath, args: ["build/tools/verify_project_hardening.mjs", ...args], node: process.version, platform: process.platform, arch: process.arch, environment: canonicalTestEnvironment({...process.env, TEST_PLAN_CANDIDATE_TREE_HASH: candidateTreeHash}), baselineCache: allowBaselineCache, hotfixMode},
    policy: fs.existsSync(path.join(root, "build/config/engine_release_policy.json")) ? crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "build/config/engine_release_policy.json"))).digest("hex") : null,
  };
  const {components:suiteComponents,identitySha256:suiteIdentity}=releaseSuiteReuseIdentity(suiteIdentityParts);
  const suiteUnitId=`source-${sourceCommit.slice(0,16)}-${mode}`;
  try {
    const previous=readReuseLedger({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl")});
    const hit=[...previous].reverse().some(row=>row.step===`release-suite:${mode}`&&row.unitId===suiteUnitId&&row.identitySha256===suiteIdentity&&["ran","hit"].includes(row.outcome));
    if(hit){
      const releaseRows=fs.readFileSync(path.join(root,"build/runtime/engine_release_ledger.jsonl"),"utf8").split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
      const complete=[...releaseRows].reverse().find(row=>row.step===`suite:${mode}`&&row.reuseIdentitySha256===suiteIdentity&&row.status==="passed");
      if(complete){
        appendReuseLedgerRow({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl"),row:{step:`release-suite:${mode}`,unitId:suiteUnitId,identitySha256:suiteIdentity,outcome:"hit",missReason:null,componentDigests:suiteComponents}});
        appendReleaseLedger(root,{step:`suite:${mode}`,status:"passed",reuseIdentitySha256:suiteIdentity,execution:"reused"});
        console.log(`RELEASE_SUITE_REUSED ${mode} identity=${suiteIdentity}`);
        return {...complete,execution:"reused"};
      }
    }
  } catch { /* malformed or incomplete prior evidence is a cache miss */ }
  const recorded = recordedSuiteResult(root, mode, candidateTreeHash);
  if (recorded) {
    if (recorded.status === "deferred") {
      appendReleaseLedger(root,{step:`suite:${mode}`,status:"deferred",reuseIdentitySha256:suiteIdentity,validationRecorded:true,reason:recorded.reason});
      console.log(`RELEASE_SUITE_DEFERRED ${mode} reason=${recorded.reason}`);
      return recorded;
    }
    appendReuseLedgerRow({ledgerPath: path.join(root,"build/runtime/reuse_ledger.jsonl"),row:{step:`release-suite:${mode}`,unitId:suiteUnitId,identitySha256:suiteIdentity,outcome:"hit",missReason:null,componentDigests:suiteComponents}});
    appendReleaseLedger(root,{step:`suite:${mode}`,status:recorded.status,reuseIdentitySha256:suiteIdentity,execution:"reused",validationRecorded:true,recordedIdentity:recorded.recordedIdentity});
    console.log(`RELEASE_SUITE_REUSED ${mode} identity=${suiteIdentity} source=preship`);
    return recorded;
  }
  recordedSuiteProofs.clear();
  appendReleaseLedger(root, {step: `suite:${mode}`, status: "started",reuseIdentitySha256:suiteIdentity});
  const runtime = createTestRuntime(root, `hardening-${mode}`);
  let result;
  try { result = run(process.execPath, [path.join(root, "build/tools/verify_project_hardening.mjs"), ...args], {
    cwd: root,
    env: quietTestEnvironment({...process.env, CI: process.env.CI || "1", NODE_NO_WARNINGS: "1", TEST_PLAN_CANDIDATE_TREE_HASH: candidateTreeHash,
      ...(allowBaselineCache ? {TEST_PLAN_ALLOW_BASELINE_CACHE: "1"} : {}),
      ...(hotfixMode ? {TEST_PLAN_HOTFIX_MODE: "1"} : {})}, runtime),
    stdio: "pipe",
    windowsHide: true,
    shell: false,
    timeout: 3_600_000,
    maxBuffer: 64 * 1024 * 1024,
  }); } finally { runtime.finish(!result?.error && result?.status === 0); }
  const stdout = Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : String(result.stdout || "");
  const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : String(result.stderr || "");
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  const combined = `${stdout}\n${stderr}`;
  // The verifier prints its own FAILED_TESTS summary last, on STDERR (console.error); nested fixture tests
  // echo FAILED_TESTS lines of their own into stdout, which must never be attributed to the release.
  const lastFailed = text => [...text.matchAll(/^FAILED_TESTS=([^\r\n]*)/gm)].at(-1);
  const failedMatch = lastFailed(stderr) || lastFailed(stdout);
  const failedTests = failedMatch?.[1].split(",").map(value => value.trim()).filter(Boolean) || [];
  const passed = !result.error && result.status === 0;
  const outputEvidence = protectedSuiteOutputEvidence(combined);
  const row = {mode, status: passed ? "passed" : "failed", failed: passed ? 0 : Math.max(1, failedTests.length), failedTests, ...outputEvidence, exitCode: result.status ?? null, error: result.error?.message || null, output: combined.slice(-12000), startedAt, durationMs: Date.now() - started};
  appendReuseLedgerRow({ledgerPath: path.join(root, "build/runtime/reuse_ledger.jsonl"), row: {
    step: `release-suite:${mode}`, unitId: suiteUnitId,
    identitySha256: suiteIdentity, outcome: "ran", missReason: null, componentDigests: suiteComponents,
  }});
  appendReleaseLedger(root, {step: `suite:${mode}`, reuseIdentitySha256:suiteIdentity, ...row});
  return row;
}

export function releaseSuiteReuseIdentity(parts) {
  const components = reuseComponentDigests(parts);
  return {components,identitySha256:reuseIdentitySha256(components)};
}

function timedReleaseStep(root, timingRoot, timingEpisode, releaseId, step, operation) {
  const startedAt = new Date().toISOString(), startMs = Date.now();
  let status = "completed";
  try {
    const result = operation();
    if (Array.isArray(result) ? result.some(row => row.status === "failed") : result?.status === "failed") status = "failed";
    return result;
  } catch (error) { status = "failed"; throw error; }
  finally {
    const endedAt = new Date().toISOString();
    recordReleaseStepTiming(timingRoot, {step, releaseId, episode: timingEpisode, actualMs: Date.now() - startMs, status, startedAt, endedAt, configRoot: root});
  }
}

const QUALIFICATION_CANDIDATE_PATH = "build/audit/provider_qualification_release.json";

export function qualificationCandidateStatus(root, expectedBytes = null, generatedRepairOrders = new Map(), generatedTraceSetDigests = []) {
  const staged = git(root, ["diff", "--cached", "--quiet"], {allowFailure: true});
  if (staged.error || staged.status !== 0) throw new Error("engine:release refuses staged changes; the Git index must equal HEAD");
  const generatedFailure = message => { throw new Error(`engine:release generated repair order validation failed: ${message}`); };
  if (!(generatedRepairOrders instanceof Map)) generatedFailure("invocation allowlist must be a Map");
  if (!Array.isArray(generatedTraceSetDigests) || generatedTraceSetDigests.some(digest => !/^[a-f0-9]{64}$/.test(String(digest)))) throw new Error("engine:release generated trace-set validation failed: invalid invocation allowlist");
  const traceSetPaths = new Set(generatedTraceSetDigests.map(digest => `build/releases/tracesets/${digest}.json`));
  const orderPattern = /^plan\/orders\/auto\/\d{4}-\d{2}-\d{2}-[A-Za-z0-9_-]+-[0-9a-f]{12}\.md$/;
  for (const [relative, descriptor] of generatedRepairOrders) {
    if (typeof relative !== "string" || !orderPattern.test(relative)) generatedFailure(`invalid generated repair order path ${String(relative)}`);
    if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor) || Object.keys(descriptor).sort().join("\0") !== ["byteLength", "sha256"].sort().join("\0") || !Number.isSafeInteger(descriptor.byteLength) || descriptor.byteLength < 0 || typeof descriptor.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(descriptor.sha256)) generatedFailure(`invalid descriptor for ${relative}`);
  }
  const canonicalRoot = fs.realpathSync(root);
  for (const [relative, descriptor] of generatedRepairOrders) {
    const file = path.resolve(canonicalRoot, ...relative.split("/"));
    const fromRoot = path.relative(canonicalRoot, file);
    if (!fromRoot || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) generatedFailure(`generated order escapes the repository: ${relative}`);
    let current = canonicalRoot;
    const components = relative.split("/");
    for (let index = 0; index < components.length; index += 1) {
      current = path.join(current, components[index]);
      let stat;
      try { stat = fs.lstatSync(current); } catch { generatedFailure(`generated order path is missing: ${relative}`); }
      const leaf = index === components.length - 1;
      if (stat.isSymbolicLink() || (leaf ? !stat.isFile() : !stat.isDirectory())) generatedFailure(`generated order path contains a non-regular component: ${relative}`);
    }
    let realFile;
    try { realFile = fs.realpathSync(current); } catch { generatedFailure(`generated order path is missing: ${relative}`); }
    if (path.relative(file, realFile) !== "") generatedFailure(`generated order resolves to a different path: ${relative}`);
    let bytes;
    try { bytes = fs.readFileSync(current); } catch { generatedFailure(`generated order cannot be read: ${relative}`); }
    if (bytes.length !== descriptor.byteLength || crypto.createHash("sha256").update(bytes).digest("hex") !== descriptor.sha256) generatedFailure(`generated order bytes changed: ${relative}`);
  }
  const status = git(root, ["status", "--porcelain=v1", "--untracked-files=all"], {rawStdout: true}).stdout.replaceAll("\r\n", "\n").split("\n").filter(Boolean);
  const generatedStatusCounts = new Map();
  const traceSetStatusCounts = new Map();
  for (const line of status) {
    const code = line.slice(0, 2), relative = line.slice(3).replace(/^\"|\"$/g, "").replaceAll("\\", "/");
    if (generatedRepairOrders.has(relative)) {
      if (code !== "??") generatedFailure(`generated order ${relative} must remain untracked`);
      generatedStatusCounts.set(relative, (generatedStatusCounts.get(relative) || 0) + 1);
      continue;
    }
    if (traceSetPaths.has(relative)) {
      if (code !== "??") throw new Error(`engine:release generated trace set must remain untracked: ${relative}`);
      const file = path.join(root, relative);
      let stat, bytes;
      try { stat = fs.lstatSync(file); } catch { throw new Error(`engine:release generated trace set is missing: ${relative}`); }
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`engine:release generated trace set is not a regular file: ${relative}`);
      try { bytes = fs.readFileSync(file); } catch { throw new Error(`engine:release generated trace set cannot be read: ${relative}`); }
      if (crypto.createHash("sha256").update(bytes).digest("hex") !== path.basename(relative, ".json")) throw new Error(`engine:release generated trace set bytes changed: ${relative}`);
      traceSetStatusCounts.set(relative, (traceSetStatusCounts.get(relative) || 0) + 1);
      continue;
    }
    if (relative !== QUALIFICATION_CANDIDATE_PATH || (code !== " M" && code !== "??")) {
      throw new Error(`engine:release permits only the qualification projection candidate as a working-tree change; found ${line}`);
    }
  }
  for (const relative of generatedRepairOrders.keys()) if (generatedStatusCounts.get(relative) !== 1) generatedFailure(`generated order must appear exactly once as untracked: ${relative}`);
  for (const relative of traceSetPaths) if ((traceSetStatusCounts.get(relative) || 0) > 1) throw new Error(`engine:release generated trace set appears more than once: ${relative}`);
  const candidate = path.join(root, QUALIFICATION_CANDIDATE_PATH);
  let stat;
  try { stat = fs.lstatSync(candidate); } catch { throw new Error("engine:release qualification projection candidate is missing"); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("engine:release qualification projection candidate must be a regular file");
  const bytes = fs.readFileSync(candidate);
  if (expectedBytes && !bytes.equals(expectedBytes)) throw new Error("engine:release qualification projection candidate changed during validation");
  return bytes;
}

function runEngineReleaseBody(root, {run = spawnSync, runTest = spawnSync, now = () => new Date(), timingRoot = root, timingEpisode = null,targetRoot=null,engineRoot=root} = {}) {
  let substepStarted = performance.now();
  const shipSubstep = step => { const endedAt = new Date().toISOString(), actualMs = Math.round(performance.now() - substepStarted); substepStarted = performance.now(); console.error(`SHIP_SUBSTEP ${JSON.stringify({tool: "engine:release", step, endedAt, actualMs})}`); };
  const qualificationProjectionBytes = qualificationCandidateStatus(root);
  const head = git(root, ["rev-parse", "HEAD"]).stdout;
  const branch = git(root, ["branch", "--show-current"]).stdout;
  if (!/^[0-9a-f]{40}$/i.test(head)) throw new Error("engine:release could not resolve a full source commit");
  const tree = computeEngineTreeHash(root, head);
  const qualificationSnapshot=JSON.parse(qualificationProjectionBytes.toString("utf8"));
  const qualificationBinding=bindQualification(qualificationSnapshot,qualificationProjectionBytes);
  const qualificationCheck=validateProviderQualificationSnapshot(qualificationSnapshot,{allowExpired:true});
  validateQualificationInventory(qualificationSnapshot,readJson(root,"build/config/provider_registry.json"),readJson(root,"build/config/provider_contracts.json"));
  const qualificationPolicyBytes=fs.readFileSync(path.join(root,"build/config/provider_qualification_policy.json"));
  const qualificationPolicyHash=crypto.createHash("sha256").update(qualificationPolicyBytes).digest("hex");
  if(!qualificationCheck.ok||qualificationSnapshot.validatorEngineTreeHash!==tree.hash||qualificationSnapshot.policyHash!==qualificationPolicyHash) throw new Error(`provider qualification candidate is invalid or stale: ${qualificationCheck.errors.join("; ")}`);
  const releaseIdentityHash=sha256({engineTreeHash:tree.hash,projectionDigest:qualificationBinding.projectionDigest});
  const releaseRelative=`build/releases/${tree.hash}.${qualificationBinding.projectionDigest}.json`;
  const releaseFile = path.join(root, releaseRelative);
  const policy = readJson(root, "build/config/engine_release_policy.json");
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.stressPaths) || !Array.isArray(policy.protectedAllTestPaths) || !policy.comparisonBaseRef || !policy.suites?.critical || !policy.suites?.all || !policy.suites?.stress) throw new Error("engine release policy is malformed");
  appendReleaseLedger(root, {step: "release:start", sourceCommit: head, branch, engineTreeHash: tree.hash});
  shipSubstep("source-and-qualification");

  if (fs.existsSync(releaseFile)) {
    const evidence = validateReusableRelease(root, releaseFile, tree.hash);
    appendReleaseLedger(root, {step: "release:reuse", sourceCommit: head, engineTreeHash: tree.hash, releaseSourceCommit: evidence.sourceCommit, status: "reused"});
    for (const step of ["affected", "critical", "all", "stress"]) recordReleaseStepTiming(timingRoot, {step, releaseId: tree.hash, episode: timingEpisode, actualMs: 0, status: "not-required", configRoot: root});
    return {status: "reused", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, tagName: evidence.tagName, tagCommand: evidence.tagCommand};
  }

  const previous = findPreviousRelease(root, head, policy);
  const comparison = findComparisonBase(root, head, previous, policy);
  shipSubstep("comparison-release");
  const changedPaths = previous
    ? changedEnginePaths(root, previous.tag, head)
    : engineTreeEntries(root, head).map(entry => entry.path);
  const stressChangedPaths = changedPaths.filter(relative => policy.stressPaths.some(pattern => globPathMatches(pattern, relative)));
  const stressRequired = stressChangedPaths.length > 0;
  appendReleaseLedger(root, {step: "release:change-set", previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash} : null, changedPathCount: changedPaths.length, stressChangedPaths, stressRequired});

  const affected = selectAffectedTests(root, changedPaths);
  const hotfixAdmission = assessHotfixAdmission(root, {head, previousRelease: previous, changedPaths, affected});
  const previousForCache = previous?.evidence?.testPlan
    ? {...previous.evidence, testPlan: expandReleaseTestPlan(root, previous.evidence.testPlan)} : previous?.evidence;
  const seededBaselineResults = previousForCache ? seedCanonicalTestCache(root, previousForCache) : 0;
  shipSubstep("select-and-seed-affected-tests");
  appendReleaseLedger(root, {step: "validation:canonical-plan", status: "planned", candidateEngineTreeHash: tree.hash,
    baselineCacheSeeded: seededBaselineResults, hotfixAdmission});
  const affectedIdentity=releaseSuiteReuseIdentity({source:{commit:head,tree:tree.hash},qualificationProjection:qualificationBinding.projectionDigest,
    testInputClosure:{tests:[...affected.tests].sort(),unmapped:[...affected.unmappedFiles].sort()},commandRuntime:{command:"runAffectedTests",node:process.version,platform:process.platform,arch:process.arch,environment:canonicalTestEnvironment()},policy:crypto.createHash("sha256").update(fs.readFileSync(path.join(root,"build/config/engine_release_policy.json"))).digest("hex")});
  const affectedUnitId=`source-${head.slice(0,16)}-affected`;
  let targetedResults=null;
  try {
    const prior=readReuseLedger({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl")});
    if(prior.some(row=>row.step==="release-suite:affected"&&row.unitId===affectedUnitId&&row.identitySha256===affectedIdentity.identitySha256&&["ran","hit"].includes(row.outcome))){
      const rows=fs.readFileSync(path.join(root,"build/runtime/engine_release_ledger.jsonl"),"utf8").split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
      const complete=[...rows].reverse().find(row=>row.step==="validation:affected-tests"&&row.reuseIdentitySha256===affectedIdentity.identitySha256&&row.status==="passed"&&Array.isArray(row.results));
      if(complete)targetedResults=complete.results;
    }
  }catch{}
  if(targetedResults){
    appendReuseLedgerRow({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl"),row:{step:"release-suite:affected",unitId:affectedUnitId,identitySha256:affectedIdentity.identitySha256,outcome:"hit",missReason:null,componentDigests:affectedIdentity.components}});
    appendReleaseLedger(root,{step:"validation:affected-tests",status:"passed",tests:affected.tests,unmappedEnginePaths:affected.unmappedFiles,reuseIdentitySha256:affectedIdentity.identitySha256,execution:"reused",results:targetedResults});
  }else{
    appendReleaseLedger(root, {step: "validation:affected-tests", status: "started", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles,reuseIdentitySha256:affectedIdentity.identitySha256});
    targetedResults = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "affected", () => runAffectedTests(root, affected.tests, {run: runTest, continueOnFailure: true, stdio: "pipe"}));
    const targetStatus=targetedResults.some(row=>row.status==="failed")?"completed-with-failures":"passed";
    appendReuseLedgerRow({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl"),row:{step:"release-suite:affected",unitId:affectedUnitId,identitySha256:affectedIdentity.identitySha256,outcome:"ran",missReason:null,componentDigests:affectedIdentity.components}});
    appendReleaseLedger(root, {step:"validation:affected-tests",status:targetStatus,tests:affected.tests,unmappedEnginePaths:affected.unmappedFiles,reuseIdentitySha256:affectedIdentity.identitySha256,results:targetedResults});
  }
  // Split timing (2026-10-22 ship i: 611 s in this block with all 412 tests reused and a 15 s verify).
  shipSubstep("affected-tests");
  const targetedFailures = targetedResults.filter(row => row.status === "failed");
  const initialClassification = classifyTestFailures(root, comparison, targetedFailures, {run: runTest});
  appendReleaseLedger(root, {step: "validation:affected-classification", status: targetedFailures.length ? "completed-with-failures" : "passed", tests: affected.tests, unmappedEnginePaths: affected.unmappedFiles, results: targetedResults, comparison, newFailures: initialClassification.newFailures.map(row => row.test), preExistingFailures: initialClassification.preExistingFailures.map(row => row.test),reuseIdentitySha256:affectedIdentity.identitySha256});
  shipSubstep("affected-classification");
  qualificationCandidateStatus(root, qualificationProjectionBytes);
  shipSubstep("affected-qualification-status");

  const suiteCacheOptions = {candidateTreeHash: tree.hash, allowBaselineCache: hotfixAdmission.eligible, hotfixMode: hotfixAdmission.eligible};
  if (hotfixAdmission.eligible) appendReleaseLedger(root, {step: "validation:hotfix-admission", status: "admitted", ...hotfixAdmission});
  const critical = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "critical", () => runReleaseSuite(root, "critical", policy.suites.critical, run, suiteCacheOptions));
  const all = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "all", () => runReleaseSuite(root, "all", policy.suites.all, run, suiteCacheOptions));
  const suites = [critical, all];
  const deferredAll = all.status === "deferred";
  let fastPath = null;
  if (deferredAll) {
    const receipt = readJson(root, "build/runtime/validation_recorded.json");
    fastPath = {deferredSuites: ["all"], changedPaths: receipt.fastPath.changedPaths, classifierSha256: receipt.fastPath.classifierSha256};
  }
  if (stressRequired) suites.push(timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "stress", () => runReleaseSuite(root, "stress", policy.suites.stress, run, {...suiteCacheOptions, allowBaselineCache: false})));
  else {
    recordReleaseStepTiming(timingRoot, {step: "stress", releaseId: tree.hash, episode: timingEpisode, actualMs: 0, status: "not-required", configRoot: root});
    suites.push({mode: "stress", status: "not-required", failed: 0, reason: "no declared supervisor/concurrency/lease/journal path changed since the previous release", changedPaths: stressChangedPaths});
  }
  qualificationCandidateStatus(root, qualificationProjectionBytes);
  shipSubstep("protected-release-suites");

  const suiteFailures = [];
  for (const suite of suites.filter(row => row.status === "failed")) {
    if (!suite.failedTests?.length) {
      suiteFailures.push({mode: suite.mode, error: suite.error || `protected ${suite.mode} suite failed without test-level diagnostics`});
      continue;
    }
    for (const failedTest of suite.failedTests) suiteFailures.push({mode: suite.mode, test: normalizeSuiteTest(root, failedTest), error: suite.error || null, output: suite.output || ""});
  }
  const knownFailedTests = new Set(targetedFailures.map(row => normalizeSuiteTest(root, row.test)));
  const additionalSuiteFailures = suiteFailures.filter(row => row.test && !knownFailedTests.has(row.test));
  const additionalClassification = classifyTestFailures(root, comparison, additionalSuiteFailures, {run: runTest});
  const failureByTest = new Map();
  for (const row of [...initialClassification.newFailures, ...initialClassification.preExistingFailures, ...additionalClassification.newFailures, ...additionalClassification.preExistingFailures]) {
    if (!failureByTest.has(row.test)) failureByTest.set(row.test, {...row, protectedSuites: []});
  }
  for (const suite of suites.filter(row => row.status === "failed")) {
    for (const failedTest of suite.failedTests || []) {
      const test = normalizeSuiteTest(root, failedTest);
      const entry = failureByTest.get(test);
      if (entry && !entry.protectedSuites.includes(suite.mode)) entry.protectedSuites.push(suite.mode);
    }
  }
  const classifiedFailures = [...failureByTest.values()];
  for (const failure of classifiedFailures) {
    if (belongsToProtectedAll(policy, failure.test) && !failure.protectedSuites.includes("all")) failure.protectedSuites.push("all");
    failure.blocking = failure.releaseBucket === "NEW" || failure.protectedSuites.length > 0;
  }
  const newFailures = classifiedFailures.filter(row => row.releaseBucket === "NEW");
  const preExistingFailures = classifiedFailures.filter(row => row.releaseBucket === "PRE-EXISTING");
  const generatedRepairOrders = new Map();
  const queuedRepairOrders = preExistingFailures.map(row => ({test: row.test, path: queueRepairOrder(root, row, now, generatedRepairOrders), blocking: row.blocking}));
  const blockingReasons = [
    ...classifiedFailures.filter(row => row.blocking).map(row => `${row.releaseBucket} ${row.test}${row.protectedSuites.length ? ` (protected ${row.protectedSuites.join(", ")} suite)` : ""}`),
    ...suiteFailures.filter(row => !row.test).map(row => `protected ${row.mode} suite failed: ${row.error}`),
  ];
  let testPlan = null;
  if (!blockingReasons.length) {
    const criticalTests = planHardeningSuite(root, "critical").map(canonicalTestName);
    const allTests = deferredAll ? [] : planHardeningSuite(root, "all").map(canonicalTestName);
    const stressTests = planHardeningSuite(root, "stress").map(canonicalTestName);
    const canonicalTests = [...new Set([...affected.tests.map(canonicalTestName), ...criticalTests, ...allTests, ...(stressRequired ? stressTests : [])])].sort((a, b) => a.localeCompare(b));
    const targetedFailureByTest = new Map(targetedFailures.map(row => [canonicalTestName(row.test), row]));
    // A PASS whose inputs drifted after it ran (stress rounds write build/runtime, which directory-scanning tests list)
    // is re-executed alone; failing the whole release here cost ship 77 its 23-minute run.
    const staleTests = staleCanonicalTests(root, canonicalTests.filter(test => !targetedFailureByTest.has(test)), {candidateTreeHash: tree.hash});
    shipSubstep("stale-evidence-scan");
    if (staleTests.length) {
      console.log(`RELEASE_EVIDENCE_REFRESH ${staleTests.length} ${staleTests.join(" ")}`);
      const refreshed = timedReleaseStep(root, timingRoot, timingEpisode, tree.hash, "evidence-refresh", () => runAffectedTests(root, staleTests, {run: runTest, continueOnFailure: true, stdio: "pipe"}));
      const refreshFailures = refreshed.filter(row => row?.status !== "passed");
      if (refreshFailures.length) throw new Error(`release evidence refresh failed: ${refreshFailures.map(row => row.test).join(", ")}`);
    }
    const canonicalEvidence = canonicalTestEvidence(root, canonicalTests.filter(test => !targetedFailureByTest.has(test)), {candidateTreeHash: tree.hash});
    shipSubstep("canonical-test-evidence");
    const inputByPath = new Map([...canonicalEvidence.inputs, ...canonicalEvidence.externalInputs].map(row => [row.path, row]));
    const failedRows = [];
    for (const [test, failed] of targetedFailureByTest) {
      const identity = canonicalTestInputIdentity(root, test, {candidateTreeHash: tree.hash});
      for (const file of identity.fileHashes) inputByPath.set(file.path, file);
      const {fileHashes, ...compactIdentity} = identity;
      compactIdentity.inputPaths = fileHashes.map(row => row.path);
      const row = {test, status: "failed", sourceIsolation: true, inputIdentity: compactIdentity, outputSha256: failed.outputSha256,
        durationMs: failed.durationMs || null, startedAt: failed.startedAt || null, endedAt: failed.endedAt || null,
        sourceEngineTreeHash: tree.hash, sourceCommit: head, execution: "executed", reusedResult: null};
      row.resultSha256 = sha256({test, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
        outputSha256: row.outputSha256, sourceIsolation: true, sourceEngineTreeHash: tree.hash, sourceCommit: head});
      failedRows.push(row);
    }
    canonicalEvidence.results.push(...failedRows);
    canonicalEvidence.results.sort((a, b) => a.test.localeCompare(b.test));
    const manifest = canonicalTestInputManifest([...inputByPath.values()].sort((a, b) => a.path.localeCompare(b.path)));
    testPlan = compactReleaseTestPlan(root, buildCanonicalTestPlan({
      candidateEngineTreeHash: tree.hash,
      stressRequired,
      suites: {
        targeted: [...new Set(affected.tests.map(canonicalTestName))],
        critical: criticalTests,
        all: allTests,
        stress: stressTests,
      },
      ...manifest,
      results: canonicalEvidence.results,
    }));
    appendReleaseLedger(root, {step: "validation:canonical-plan", status: "complete", planSha256: testPlan.planSha256, logicalTestCount: canonicalTests.length});
  }
  const releaseReport = {
    schemaVersion: 1,
    status: blockingReasons.length ? "blocked" : "ready",
    branch,
    sourceCommit: head,
    engineTreeHash: tree.hash,
    comparison,
    testFailures: {new: newFailures, preExisting: preExistingFailures},
    protectedSuiteFailures: suiteFailures,
    queuedRepairOrders,
    suites,
    ...(fastPath ? {fastPath} : {}),
    testPlanSha256: testPlan?.planSha256 || null,
    reuseHitRates: (()=>{try{return summarizeReuseLedger(readReuseLedger({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl")})).steps;}catch{return {};}})(),
    blockingReasons,
  };
  if (blockingReasons.length) {
    const reportPath = writeReleaseReport(root, releaseReport);
    appendReleaseLedger(root, {step: "release:blocked", status: "blocked", reportPath, blockingReasons});
    throw new Error(`engine release blocked: ${blockingReasons.join("; ")} (report ${reportPath})`);
  }

  const tagName = `${policy.releaseTagPrefix}${tree.hash}-${qualificationBinding.projectionDigest}`;
  const tagCommand = `git tag -a ${tagName} -m "engineTreeHash=${tree.hash}" -m "qualificationProjectionDigest=${qualificationBinding.projectionDigest}"`;
  const releaseSteps = [
    {step: "source-identity", status: "passed", sourceCommit: head, branch, engineTreeHash: tree.hash, engineFileCount: tree.fileCount},
    {step: "change-targeted-validation", status: targetedFailures.length ? "passed-with-pre-existing-failures" : "passed", tests: targetedResults, unmappedEnginePaths: affected.unmappedFiles, newFailures, preExistingFailures},
    ...suites.map(row => ({step: `protected-suite:${row.mode}`, ...row})),
  ];
  const evidence = {
    ...createProtectedValidationEvidence({
      root,
      sourceCommit: head,
      engineTreeHash: tree.hash,
      protectedFiles: currentProtectedHashes(root),
      suites,
      stressRequired,
      changedPaths,
      fastPath,
      previousRelease: previous ? {tag: previous.tag, engineTreeHash: previous.engineTreeHash, commit: previous.commit} : null,
      testPlan,
      qualificationProjectionBytes,
      qualificationBinding,
      generatedAt: now().toISOString(),
    }),
    releaseRecordVersion: 1,
    engineFileCount: tree.fileCount,
    branch,
    changedTargetedTests: affected.tests,
    testFailures: {new: newFailures, preExisting: preExistingFailures},
    queuedRepairOrders,
    comparison,
    unmappedEnginePaths: affected.unmappedFiles,
    stressChangedPaths,
    releaseSteps,
    tagName,
    tagCommand,
    releaseIdentityHash,
    releaseFile:releaseRelative,
  };
  validateProtectedValidationEvidence(evidence, {root, engineTreeHash: tree.hash, protectedFiles: currentProtectedHashes(root), requireReleaseRecord: true});
  if (git(root, ["rev-parse", "HEAD"]).stdout !== head) throw new Error("engine:release baseline changed during validation; release evidence was not written");
  const generatedTraceSetDigests = [...new Set((testPlan?.results || []).map(row => row?.inputIdentity?.traceSetSha256).filter(Boolean))];
  qualificationCandidateStatus(root, qualificationProjectionBytes, generatedRepairOrders, generatedTraceSetDigests);
  writeJsonAtomic(releaseFile, evidence);
  shipSubstep("validate-and-write-release-evidence");
  releaseReport.status = "passed";
  releaseReport.releaseFile = path.relative(root, releaseFile).replaceAll("\\", "/");
  releaseReport.suiteResultsHash = evidence.suiteResultsHash;
  const reportPath = writeReleaseReport(root, releaseReport);
  appendReleaseLedger(root, {step: "release:evidence-written", status: "passed", sourceCommit: head, engineTreeHash: tree.hash, path: path.relative(root, releaseFile).replaceAll("\\", "/"), reportPath, suiteResultsHash: evidence.suiteResultsHash});
  return {status: "created", branch, sourceCommit: head, engineTreeHash: tree.hash, releaseFile: path.relative(root, releaseFile).replaceAll("\\", "/"), evidence, reportPath, tagName, tagCommand};
}

export function runEngineRelease(root = process.cwd(), options = {}) {
  const marker = beginReleaseMarker(root);
  process.env[RELEASE_OWNER_ENV] = marker.markerId; // this release's own child suites keep full concurrency
  try { return runEngineReleaseBody(root, options); }
  finally { endReleaseMarker(root, marker); }
}

function main() {
  const args = process.argv.slice(2), value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] || "" : ""; };
  if (args.includes("--record-step")) {
    try {
      const timingRoot = path.resolve(value("--timing-root") || process.cwd()), episode = value("--episode") || null;
      const actualText = value("--actual-ms");
      if (!/^\d+$/.test(actualText)) throw new Error("--actual-ms must be a nonnegative integer in milliseconds");
      const event = recordReleaseStepTiming(timingRoot, {step: value("--record-step"), releaseId: value("--release-id"), episode, actualMs: Number(actualText), status: value("--status") || "completed", startedAt: value("--started-at") || undefined, endedAt: value("--ended-at") || undefined, configRoot: process.cwd()});
      console.log(JSON.stringify({event: event.event, step: event.step, actualMs: event.actualMs, budgetMs: event.budgetMs, budgetExceeded: event.budgetExceeded}));
      return;
    } catch (error) { console.error(`engine:release timing: ${error.message}`); process.exitCode = 1; return; }
  }
  const excluded = new Set(["--episode", "--timing-root", "--target-root", "--engine-root"]), positional = [];
  for (let index = 0; index < args.length; index++) {
    if (excluded.has(args[index])) { index++; continue; }
    if (!args[index].startsWith("--")) positional.push(args[index]);
  }
  const root = path.resolve(positional[0] || process.cwd()), timingRoot = path.resolve(value("--timing-root") || root), timingEpisode = value("--episode") || null,targetRoot=value("--target-root")||null,engineRoot=path.resolve(value("--engine-root")||root);
  try {
    const result = runEngineRelease(root, {timingRoot, timingEpisode,targetRoot,engineRoot});
    console.log(JSON.stringify({status: result.status, branch: result.branch, sourceCommit: result.sourceCommit, engineTreeHash: result.engineTreeHash, releaseFile: result.releaseFile, tagName: result.tagName, tagCommand: result.tagCommand, suiteResultsHash: result.evidence.suiteResultsHash}, null, 2));
    console.log(`After committing ${result.releaseFile}, run the annotated tag command: ${result.tagCommand}`);
  } catch (error) {
    appendReleaseLedger(root, {step: "release:failed", status: "failed", error: error.message});
    console.error(`engine:release: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
