import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runEngineOnly } from "./lib/director_tooling.mjs";
import { makeTestTempDir, removeTempDirSafe } from "./lib/test_temp.mjs";
import { runAutoAdopt, removeCandidate, contactRows } from "./lib/maintenance_auto_adopt.mjs";
import { collectDependencies } from "./lib/maintenance_dependencies.mjs";

const projectRoot = process.cwd();
process.env.TQP_TEST_TEMP_ROOT ||= path.join(projectRoot, "build/runtime/test-temp");
const temporary = makeTestTempDir("w761-auto-adopt-");
const at = new Date("2026-10-26T12:00:00.000Z");
const policy = {
  schemaVersion: 1,
  autoAdopt: {
    schemaVersion: 1, enabled: true, schedule: "daily", majorVersion: "gated-same",
    packages: ["undici"], excludedPackages: ["@remotion/lambda", "@remotion/cloudrun", "@remotion/vercel"],
    catalogs: {
      hyperframesRegistry: {enabled: true},
      remotionLibrary: {enabled: true, kind: "remotion-sidecar", sourceConfig: "build/config/remotion_library_intake.json", entrypoint: "build/tools/remotion_library_intake.mjs", licenseAllowlist: ["MIT", "MIT-0"]},
    },
  },
};

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return String(result.stdout || "").trim();
}

function makeRepo(label) {
  const root = path.join(temporary, label);
  fs.mkdirSync(root, {recursive: true});
  git(root, ["init"]);
  git(root, ["config", "user.name", "W761 fixture"]);
  git(root, ["config", "user.email", "w761-fixture@example.invalid"]);
  write(root, ".gitignore", ".worktrees/\nbuild/runtime/\nplan/orders/auto/\n");
  write(root, "package.json", {name: "w761-fixture", private: true, dependencies: {undici: "8.0.0"}});
  write(root, "package-lock.json", {name: "w761-fixture", lockfileVersion: 3, packages: {"": {name: "w761-fixture", dependencies: {undici: "8.0.0"}}, "node_modules/undici": {version: "8.0.0"}}});
  write(root, "build/config/maintenance_policy.json", policy);
  write(root, "channels/fixture-channel/owned.json", {kept: true});
  write(root, "README.md", "fixture engine root\n");
  git(root, ["add", "--all"]);
  git(root, ["commit", "-m", "fixture base"]);
  return root;
}

function dependencies() {
  return {
    failures: [],
    upgradeProposals: [{name: "undici", current: "8.0.0", wanted: "8.0.0", latest: "8.1.0"}],
    npmAuditProduction: {metadata: {vulnerabilities: {high: 0, critical: 0, total: 0}}},
  };
}

function registry() { return {status: "current", changes: [], removedItems: []}; }

function adapters({failAt = null} = {}) {
  return {
    installBaselineDependencies: async () => ({status: "passed"}),
    snapshotBaselineFixtures: async () => ({treatment: new Map([["fixture-treatment:default", "baseline"]]), catalog: new Map([["fixture-catalog", "baseline"]]), snapshotRoot: "fixture"}),
    installPackage: async ({root, update}) => {
      const manifestPath = path.join(root, "package.json");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      manifest.dependencies[update.name] = update.latest;
      write(root, "package.json", manifest);
      const lockPath = path.join(root, "package-lock.json");
      const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      lock.packages[""].dependencies[update.name] = update.latest;
      lock.packages[`node_modules/${update.name}`].version = update.latest;
      write(root, "package-lock.json", lock);
    },
    runGate: async name => {
      if (name === failAt) throw new Error(`fixture rejected ${name}`);
      return {status: "passed", detail: `fixture ${name} passed`};
    },
  };
}

try {
  const discovery = collectDependencies({root: projectRoot, spawn: (_command, args) => {
    if (args.includes("outdated")) return {status: 1, stdout: JSON.stringify({error: {code: "EPERM", summary: "cache unavailable"}}), stderr: "", signal: null};
    if (args.includes("audit")) return {status: 1, stdout: JSON.stringify({error: {code: "ENETDOWN", summary: "registry unavailable"}}), stderr: "", signal: null};
    return {status: 0, stdout: "3.12.0\nopencv=unavailable", stderr: "", signal: null};
  }});
  assert.deepEqual(discovery.failures.map(row => row.check).sort(), ["npm-audit", "npm-outdated"], "structured npm errors cannot be mistaken for a current dependency or audit result");

  const greenRoot = makeRepo("green");
  const greenHead = git(greenRoot, ["rev-parse", "HEAD"]);
  const greenBaseLock = fs.readFileSync(path.join(greenRoot, "package-lock.json"));
  fs.writeFileSync(path.join(greenRoot, "README.md"), "unrelated working-copy edit\n");
  const green = await runAutoAdopt({root: greenRoot, policy, dependencies: dependencies(), hyperframesRegistry: registry(), now: at, adapters: adapters()});
  assert.equal(green.status, "pending", "green checks produce a pending release branch");
  assert.equal(green.branch, "auto/adopt-20261026");
  assert.deepEqual(green.baseDirtyTrackedPaths, {count: 1, paths: ["README.md"]}, "an unrelated tracked edit is reported while the committed dependency base proceeds");
  assert.equal(green.baseLockHash, crypto.createHash("sha256").update(greenBaseLock).digest("hex"));
  assert.match(green.adoptedHead, /^[0-9a-f]{40}$/);
  assert.equal(git(greenRoot, ["rev-parse", "HEAD"]), greenHead, "the source checkout HEAD remains unchanged");
  assert.equal(JSON.parse(fs.readFileSync(path.join(greenRoot, "package.json"), "utf8")).dependencies.undici, "8.0.0", "the source package manifest remains unchanged");
  assert.equal(JSON.parse(fs.readFileSync(path.join(greenRoot, "package-lock.json"), "utf8")).packages["node_modules/undici"].version, "8.0.0", "the source lockfile remains unchanged");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(greenRoot, "channels/fixture-channel/owned.json"), "utf8")), {kept: true}, "no channel file is written");
  assert.equal(git(greenRoot, ["show", `${green.branch}:package.json`]).includes('"undici": "8.1.0"'), true, "the branch saves the exact package version");
  assert.equal(git(greenRoot, ["show", `${green.branch}:package-lock.json`]).includes('"version": "8.1.0"'), true, "the branch lockfile saves the exact package version");
  const pending = JSON.parse(git(greenRoot, ["show", `${green.branch}:build/runtime/auto_adopt/pending_release.json`]));
  assert.equal(pending.branch, green.branch);
  assert.equal(pending.packages[0].latest, "8.1.0");
  assert.equal(pending.packages[0].major, false);

  const redRoot = makeRepo("red");
  const redHead = git(redRoot, ["rev-parse", "HEAD"]);
  const red = await runAutoAdopt({root: redRoot, policy, dependencies: dependencies(), hyperframesRegistry: registry(), now: at, adapters: adapters({failAt: "affected-tests"})});
  assert.equal(red.status, "failed");
  assert.equal(red.failedGate, "affected-tests");
  assert.equal(red.orderPath, "plan/orders/auto/auto-adopt-20261026.md");
  assert(fs.readFileSync(path.join(redRoot, red.orderPath), "utf8").includes("undici: 8.0.0 -> 8.1.0"), "failure order records exact versions");
  assert.equal(git(redRoot, ["rev-parse", "HEAD"]), redHead, "failure leaves the source checkout HEAD unchanged");
  assert.equal(git(redRoot, ["branch", "--list", "auto/adopt-20261026"]), "", "failure removes the candidate branch");
  assert.equal(JSON.parse(fs.readFileSync(path.join(redRoot, "package.json"), "utf8")).dependencies.undici, "8.0.0");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(redRoot, "channels/fixture-channel/owned.json"), "utf8")), {kept: true});

  const dryRoot = makeRepo("dry");
  const dryHead = git(dryRoot, ["rev-parse", "HEAD"]);
  const dry = await runAutoAdopt({root: dryRoot, policy, dependencies: dependencies(), hyperframesRegistry: registry(), now: at, dryRun: true});
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.packages[0].latest, "8.1.0");
  assert.equal(git(dryRoot, ["rev-parse", "HEAD"]), dryHead);
  assert.equal(git(dryRoot, ["branch", "--list", "auto/adopt-20261026"]), "", "dry-run creates no branch");

  const dirtyLockRoot = makeRepo("dirty-lock");
  const committedLockBytes = fs.readFileSync(path.join(dirtyLockRoot, "package-lock.json"));
  const editedLock = JSON.parse(committedLockBytes.toString("utf8"));
  editedLock.packages["node_modules/undici"].version = "8.0.9";
  write(dirtyLockRoot, "package-lock.json", editedLock);
  const dirtyLock = await runAutoAdopt({root: dirtyLockRoot, policy, dependencies: dependencies(), hyperframesRegistry: registry(), now: at, adapters: adapters()});
  assert.equal(dirtyLock.status, "failed");
  assert.equal(dirtyLock.failedGate, "clean-base", "an uncommitted package-lock edit refuses at clean-base");
  assert.equal(dirtyLock.baseLockHash, crypto.createHash("sha256").update(committedLockBytes).digest("hex"), "the base lock hash comes from the committed blob, not the edited working copy");
  assert.notEqual(dirtyLock.baseLockHash, crypto.createHash("sha256").update(fs.readFileSync(path.join(dirtyLockRoot, "package-lock.json"))).digest("hex"));
  assert(dirtyLock.baseDirtyTrackedPaths.paths.includes("package-lock.json"));
  assert.equal(git(dirtyLockRoot, ["branch", "--list", "auto/adopt-20261026"]), "", "clean-base refusal creates no candidate branch");

  const actualPolicy = JSON.parse(fs.readFileSync(path.join(projectRoot, "build/config/maintenance_policy.json"), "utf8"));
  const project = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const allRemotion = Object.keys({...project.dependencies, ...project.devDependencies}).filter(name => name === "remotion" || name.startsWith("@remotion/"));
  assert(allRemotion.every(name => actualPolicy.autoAdopt.packages.includes(name)), "policy tracks every installed Remotion package");
  assert(!actualPolicy.autoAdopt.packages.some(name => ["@remotion/lambda", "@remotion/cloudrun", "@remotion/vercel"].includes(name)), "cloud deploy packages stay excluded");
  // 2026-10-27: the real baseline gate required catalog.deterministicGatePassed, which the catalog fixture never wrote (the tests
  // above stub snapshotBaselineFixtures), so every live auto-adopt failed at baseline-fixture-render. Producer/consumer contract:
  {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const consumer = fs.readFileSync(path.join(here, "lib/maintenance_auto_adopt.mjs"), "utf8");
    const catalogProducer = fs.readFileSync(path.join(here, "render_catalog_adopted_fixture.mjs"), "utf8");
    const treatmentProducer = fs.readFileSync(path.join(here, "render_treatment_fixture.mjs"), "utf8");
    for (const field of [...consumer.matchAll(/catalog\.(\w+)\s*!==\s*true/g)].map(match => match[1])) {
      assert.match(catalogProducer, new RegExp(`\\b${field}\\b\\s*[:,]`), `catalog fixture summary writes ${field}, which auto-adopt's baseline gate requires`);
    }
    for (const field of [...consumer.matchAll(/treatment\.(\w+)\s*!==\s*true/g)].map(match => match[1])) {
      assert.match(treatmentProducer, new RegExp(`\\b${field}\\b`), `treatment fixture summary writes ${field}, which auto-adopt's baseline gate requires`);
    }
    assert.match(catalogProducer, /deterministicGatePassed: semanticRows\.length > 0 && semanticRows\.every\(row => row\.deterministic\?\.passed === true\)/, "determinism is computed from every row's deterministic gate");
    // Real summary shapes (2026-10-27): treatment = {fixtureRoot, contactSheets: {treatmentId: rel}}; catalog = results[].contactSheet.
    const treatmentRows = contactRows({fixtureRoot: "../tmp/treatment-fixture", contactSheets: {callout: "contact-sheets/callout.png", chart: "contact-sheets/chart.png"}, results: [{treatmentId: "callout"}]}, "treatment");
    assert.deepEqual(treatmentRows.map(row => row.id), ["callout", "chart"], "treatment baseline sheets come from the contactSheets map");
    assert.equal(treatmentRows[0].contactSheet, path.join("../tmp/treatment-fixture", "contact-sheets", "callout.png"), "treatment sheet paths resolve under fixtureRoot");
    assert.deepEqual(contactRows({results: [{id: "hw-arrow", contactSheet: "x/hw-arrow.jpg"}, {id: "no-sheet"}]}, "catalog"), [{id: "hw-arrow", contactSheet: "x/hw-arrow.jpg"}], "catalog sheets come from result rows");
    assert.throws(() => contactRows({results: []}, "treatment"), /contact-sheet map or fixtureRoot/, "a treatment summary without its map fails closed");
    assert.match(treatmentProducer, /contactSheets/, "treatment producer writes contactSheets");
    assert.match(treatmentProducer, /fixtureRoot/, "treatment producer writes fixtureRoot");
    // Treatment receipts are refreshed under the new packages BEFORE the affected suite reads them (qualification-identity tests
    // fail on stale receipts, so the old order could never pass).
    assert.match(consumer, /\["audit", "fixture-render-regression", "treatment-requalification", "affected-tests"\]/, "requalification runs before affected tests");
    // Candidate gates reach credentials through the env loader's ENGINE_ENV_FILE pointer to the source .env (path only, never copied).
    assert.match(consumer, /process\.env\.ENGINE_ENV_FILE = sourceEnvFile/, "candidate gates inherit the source checkout's .env path");
    {
      const { loadEnv } = await import("./lib/env.mjs");
      const bare = path.join(temporary, "no-env-root"); fs.mkdirSync(bare, {recursive: true});
      const envFile = path.join(temporary, "source.env"); fs.writeFileSync(envFile, "FIXTURE_KEY=value\n");
      const previous = process.env.ENGINE_ENV_FILE; process.env.ENGINE_ENV_FILE = envFile;
      try { assert.equal(loadEnv(bare).FIXTURE_KEY, "value", "a root without .env resolves ENGINE_ENV_FILE"); }
      finally { if (previous === undefined) delete process.env.ENGINE_ENV_FILE; else process.env.ENGINE_ENV_FILE = previous; }
    }
    runEngineOnly(path.resolve(here, "../.."), "auto-adopt candidates are bridge roots", () => {
      const bridge = fs.readFileSync(path.join(here, "../../plan/tools/claude_bridge.mjs"), "utf8");
      assert.match(bridge, /auto-adopt-\\d\{8\}/, "the Claude bridge serves auto-adopt candidate worktrees, so requalification tie-breaks are answered");
    });
  }
  // 2026-10-27: a rejected candidate holding dependency junctions must still be removed with its branch (git worktree remove
  // failed on them, the branch survived, and the next run refused at branch-identity). The junction target must survive.
  {
    const repo = path.join(temporary, "junction-repo"), outside = path.join(temporary, "junction-target");
    fs.mkdirSync(repo, {recursive: true}); fs.mkdirSync(outside, {recursive: true}); fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    const git = (...args) => { const r = spawnSync("git", args, {cwd: repo, encoding: "utf8", windowsHide: true}); assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
    git("init", "-q"); git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base");
    const target = path.join(repo, ".worktrees", "auto-adopt-fixture");
    git("worktree", "add", "-q", "-b", "auto/adopt-fixture", target, "HEAD");
    fs.mkdirSync(path.join(target, "deep", "node_modules"), {recursive: true});
    fs.symlinkSync(outside, path.join(target, "node_modules"), "junction");
    fs.symlinkSync(outside, path.join(target, "deep", "node_modules", "linked"), "junction");
    removeCandidate(repo, "auto/adopt-fixture", target);
    assert.equal(fs.existsSync(target), false, "the candidate worktree is removed");
    assert.equal(spawnSync("git", ["show-ref", "--verify", "--quiet", "refs/heads/auto/adopt-fixture"], {cwd: repo, windowsHide: true}).status, 1, "the rejected branch is deleted");
    assert.equal(fs.readFileSync(path.join(outside, "keep.txt"), "utf8"), "keep", "junction targets are never followed or deleted");
  }
  console.log("test_w761_auto_adopt: PASS (isolated branch and exact lockfile; failure queues an order without a branch; dry-run and channel isolation; baseline fixture summary contract; junction-safe candidate removal)");
} finally {
  removeTempDirSafe(temporary, {allowedRoot: process.env.TQP_TEST_TEMP_ROOT});
}
