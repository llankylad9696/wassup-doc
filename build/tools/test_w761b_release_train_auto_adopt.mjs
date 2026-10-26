#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {releaseTrainDecision, uncollectedAutoAdopt} from "./lib/release_train.mjs";
import {runAutoAdopt} from "./lib/maintenance_auto_adopt.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
process.env.TQP_TEST_TEMP_ROOT ||= path.join(projectRoot, "build/runtime/test-temp");
const temporary = makeTestTempDir("w761b-release-train-auto-adopt-");
const scriptSource = path.join(projectRoot, "plan/tools/collect_auto_adopt.sh");
const date = "20261026";
const branch = `auto/adopt-${date}`;
const pendingPath = "build/runtime/auto_adopt/pending_release.json";
const mirrorPath = "build/runtime/auto_adopt/pending_release_head.json";
const requiredGates = ["audit", "fixture-render-regression", "affected-tests", "treatment-requalification"];

function write(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function git(root, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true, shell: false});
  if (!allowFailure) assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return String(result.stdout || "").trim();
}

function greenGates() {
  return Object.fromEntries(requiredGates.map(name => [name, {status: "passed"}]));
}

function createCollectionFixture(label, {mismatchedLock = false, runningLane = false} = {}) {
  const root = path.join(temporary, label);
  fs.mkdirSync(root, {recursive: true});
  write(root, ".gitignore", ".worktrees/\n.tmp/\nbuild/runtime/\nnode_modules/\n");
  write(root, "package.json", {name: "auto-adopt-fixture", version: "1.0.0", private: true, dependencies: {}});
  write(root, "package-lock.json", {name: "auto-adopt-fixture", version: "1.0.0", lockfileVersion: 3, requires: true,
    packages: {"": {name: "auto-adopt-fixture", version: "1.0.0", dependencies: {}}}});
  write(root, "channels/fixture-channel/owned.json", {keep: true});
  write(root, "plan/tools/collect_auto_adopt.sh", fs.readFileSync(scriptSource, "utf8"));
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.name", "W761b fixture"]);
  git(root, ["config", "user.email", "w761b-fixture@example.invalid"]);
  git(root, ["add", "--all"]);
  git(root, ["commit", "-m", "fixture base"]);
  const baseHead = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-b", branch]);
  write(root, "build/config/remotion_catalog_index.json", {schemaVersion: 1, kind: "remotion-catalog-index", items: [{id: "fixture-item", itemHash: "a".repeat(64)}], excluded: []});
  const packages = mismatchedLock ? [{name: "fixture-package", current: "1.0.0", latest: "1.1.0", major: false}] : [];
  if (mismatchedLock) {
    write(root, "package.json", {name: "auto-adopt-fixture", version: "1.0.0", private: true, dependencies: {"fixture-package": "1.1.0"}});
    write(root, "package-lock.json", {name: "auto-adopt-fixture", version: "1.0.0", lockfileVersion: 3, requires: true,
      packages: {"": {name: "auto-adopt-fixture", version: "1.0.0", dependencies: {"fixture-package": "1.1.0"}}, "node_modules/fixture-package": {version: "2.0.0"}}});
  }
  const reportPath = `build/runtime/auto_adopt/report-${date}.md`;
  write(root, reportPath, ["# Fixture auto-adopt", ...requiredGates.map(name => `- ${name}: passed`), ""].join("\n"));
  const pending = {schemaVersion: 1, status: "pending-release", branch, date, baseHead, packages, gates: greenGates(), reportPath, createdAt: "2026-10-26T12:00:00.000Z"};
  write(root, pendingPath, pending);
  git(root, ["add", "--all"]);
  git(root, ["add", "-f", "--", pendingPath, reportPath]);
  git(root, ["commit", "-m", "auto-adopt: fixture branch"]);
  const branchHead = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "main"]);
  write(root, mirrorPath, {...pending, head: branchHead});
  if (runningLane) {
    fs.mkdirSync(path.join(root, ".worktrees/W900"), {recursive: true});
    write(root, ".worktrees/W900/.lane_links", "node_modules\n");
    write(root, `.tmp/lane_owner.W900.pid`, String(process.pid));
    fs.mkdirSync(path.join(root, "node_modules"), {recursive: true});
  }
  return {root, baseHead, branchHead, channel: path.join(root, "channels/fixture-channel/owned.json")};
}

function runCollector(root) {
  return spawnSync("bash", [path.join(root, "plan/tools/collect_auto_adopt.sh"), root], {cwd: root, encoding: "utf8", windowsHide: true, shell: false, timeout: 120000});
}

function createAutoAdoptFixture() {
  const root = path.join(temporary, "remotion-intake");
  fs.mkdirSync(root, {recursive: true});
  write(root, ".gitignore", ".worktrees/\nbuild/runtime/\nplan/orders/auto/\n");
  write(root, "package.json", {name: "w761b-intake-fixture", version: "1.0.0", private: true, dependencies: {undici: "8.0.0"}});
  write(root, "package-lock.json", {name: "w761b-intake-fixture", version: "1.0.0", lockfileVersion: 3, requires: true,
    packages: {"": {name: "w761b-intake-fixture", version: "1.0.0", dependencies: {undici: "8.0.0"}}, "node_modules/undici": {version: "8.0.0"}}});
  write(root, "build/config/maintenance_policy.json", {schemaVersion: 1, autoAdopt: {
    schemaVersion: 1, enabled: true, schedule: "daily", majorVersion: "gated-same", packages: ["undici"],
    excludedPackages: ["@remotion/lambda", "@remotion/cloudrun", "@remotion/vercel"],
    catalogs: {hyperframesRegistry: {enabled: true}, remotionLibrary: {enabled: true, kind: "remotion-sidecar",
      sourceConfig: "build/config/remotion_library_intake.json", entrypoint: "build/tools/remotion_library_intake.mjs", licenseAllowlist: ["MIT", "MIT-0"]}},
  }});
  write(root, "build/config/remotion_library_intake.json", {fixture: true});
  write(root, "build/tools/remotion_library_intake.mjs", "// fixture W769 runner path\n");
  write(root, "build/config/remotion_catalog_index.json", {schemaVersion: 1, kind: "remotion-catalog-index", items: [{id: "fixture-item", kind: "remotion-sidecar", itemHash: "a".repeat(64)}], excluded: []});
  write(root, "channels/fixture-channel/owned.json", {keep: true});
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.name", "W761b fixture"]);
  git(root, ["config", "user.email", "w761b-fixture@example.invalid"]);
  git(root, ["add", "--all"]);
  git(root, ["commit", "-m", "fixture intake base"]);
  return root;
}

try {
  const pendingFixture = createCollectionFixture("pending");
  const decision = releaseTrainDecision({lanes: [], autoAdopt: uncollectedAutoAdopt(pendingFixture.root)});
  assert.equal(decision.ok, false, "an uncollected green auto-adopt branch blocks the release train");
  assert.match(decision.message, /auto\/adopt-20261026/, "the train names the pending branch");
  const trainBlocked = spawnSync(process.execPath, [path.join(projectRoot, "build/tools/lib/release_train.mjs"), pendingFixture.root], {cwd: projectRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(trainBlocked.status, 3, "the release-train CLI refuses a pending auto-adopt branch");
  assert.match(trainBlocked.stdout, /auto\/adopt-20261026/);

  const collected = runCollector(pendingFixture.root);
  assert.equal(collected.status, 0, `${collected.stdout}\n${collected.stderr}`);
  assert.equal(git(pendingFixture.root, ["rev-parse", "HEAD"]) === pendingFixture.baseHead, false, "collection adds the auto-adopt changes to main");
  assert.equal(JSON.parse(fs.readFileSync(path.join(pendingFixture.root, "package-lock.json"), "utf8")).packages["node_modules/fixture-package"]?.version, undefined);
  assert.equal(fs.existsSync(path.join(pendingFixture.root, pendingPath)), false, "collection removes the branch pending record from main");
  assert.equal(fs.existsSync(path.join(pendingFixture.root, mirrorPath)), false, "collection clears the runtime pending head mirror");
  assert.deepEqual(JSON.parse(fs.readFileSync(pendingFixture.channel, "utf8")), {keep: true}, "collection leaves the channel sentinel untouched");
  const markerPath = path.join(pendingFixture.root, "build/runtime/auto_adopt/COLLECTED-20261026.json");
  const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
  assert.equal(marker.branch, branch);
  assert.equal(marker.branchHead, pendingFixture.branchHead);
  assert.equal(uncollectedAutoAdopt(pendingFixture.root).length, 0, "the branch marker clears the release-train blocker");
  const trainReady = spawnSync(process.execPath, [path.join(projectRoot, "build/tools/lib/release_train.mjs"), pendingFixture.root], {cwd: projectRoot, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(trainReady.status, 0, `${trainReady.stdout}\n${trainReady.stderr}`);

  const mismatchFixture = createCollectionFixture("mismatch", {mismatchedLock: true});
  const mismatchHead = git(mismatchFixture.root, ["rev-parse", "HEAD"]);
  const mismatch = runCollector(mismatchFixture.root);
  assert.notEqual(mismatch.status, 0, "a branch whose lockfile disagrees with recorded versions is refused");
  assert.match(`${mismatch.stdout}\n${mismatch.stderr}`, /recorded version does not match the branch lockfile/);
  assert.equal(git(mismatchFixture.root, ["rev-parse", "HEAD"]), mismatchHead, "lockfile mismatch is rejected before cherry-pick");

  const laneFixture = createCollectionFixture("lane", {runningLane: true});
  const laneHead = git(laneFixture.root, ["rev-parse", "HEAD"]);
  const laneResult = runCollector(laneFixture.root);
  assert.notEqual(laneResult.status, 0, "a live lane sharing node_modules blocks the install");
  assert.match(`${laneResult.stdout}\n${laneResult.stderr}`, /W900/);
  assert.equal(git(laneFixture.root, ["rev-parse", "HEAD"]), laneHead, "the lane guard runs before collection mutation");

  const intakeRoot = createAutoAdoptFixture();
  const intakeCalls = [];
  const policy = JSON.parse(fs.readFileSync(path.join(intakeRoot, "build/config/maintenance_policy.json"), "utf8"));
  const autoAdopt = await runAutoAdopt({root: intakeRoot, policy,
    dependencies: {failures: [], upgradeProposals: [{name: "undici", current: "8.0.0", wanted: "8.0.0", latest: "8.1.0"}], npmAuditProduction: {metadata: {vulnerabilities: {high: 0, critical: 0, total: 0}}}},
    hyperframesRegistry: {status: "current", changes: [], removedItems: []}, now: new Date("2026-10-26T12:00:00.000Z"),
    adapters: {
      installBaselineDependencies: async () => ({status: "passed"}),
      snapshotBaselineFixtures: async () => ({treatment: new Map([["fixture-treatment", "base"]]), catalog: new Map([["fixture-catalog", "base"]])}),
      installPackage: async ({root, update}) => {
        const packageFile = path.join(root, "package.json"), lockFile = path.join(root, "package-lock.json");
        const pkg = JSON.parse(fs.readFileSync(packageFile, "utf8")); pkg.dependencies.undici = update.latest; write(root, "package.json", pkg);
        const lock = JSON.parse(fs.readFileSync(lockFile, "utf8")); lock.packages[""].dependencies.undici = update.latest; lock.packages["node_modules/undici"].version = update.latest; write(root, "package-lock.json", lock);
      },
      discoverRemotion: () => ({status: "current", changes: [{id: "fixture-source", license: "MIT", ref: "fixture-ref-new"}], excluded: []}),
      intakeRemotion: async ({root, sourceIds}) => {
        intakeCalls.push({kind: "intake", sourceIds});
        write(root, "build/config/remotion_catalog_index.json", {schemaVersion: 1, kind: "remotion-catalog-index",
          items: [{id: "fixture-item", sourceId: "fixture-source", pinnedRef: "fixture-ref-new", kind: "remotion-sidecar", itemHash: "b".repeat(64)}], excluded: []});
        return {status: "built"};
      },
      qualifyRemotion: async ({root, itemIds}) => {
        intakeCalls.push({kind: "qualify", itemIds});
        write(root, "build/qualification/remotion_items/fixture-item.json", {status: "PASS", itemHash: "b".repeat(64), implementationHash: "fixture", packageLockHash: "fixture"});
        return {status: "completed", outcomes: [{id: "fixture-item", status: "PASS"}]};
      },
      runGate: async () => ({status: "passed"}),
    }});
  assert.equal(autoAdopt.status, "pending", `fixture auto-adopt failed: ${autoAdopt.error || "unknown error"}`);
  assert.deepEqual(intakeCalls, [{kind: "intake", sourceIds: ["fixture-source"]}, {kind: "qualify", itemIds: ["fixture-item"]}], "a Remotion source change invokes intake and qualifies the changed item");
  assert.deepEqual(autoAdopt.remotionIntake.items.map(row => ({id: row.id, status: row.status})), [{id: "fixture-item", status: "qualified"}], "the report records the item qualification outcome");
  const branchPending = JSON.parse(git(intakeRoot, ["show", `${branch}:${pendingPath}`]));
  assert.equal(branchPending.gates.audit.status, "passed", "green gate evidence is carried with the pending branch");
  assert.equal(JSON.parse(fs.readFileSync(path.join(intakeRoot, mirrorPath), "utf8")).head, autoAdopt.adoptedHead, "the main runtime mirror binds the exact branch head");

  console.log("test_w761b_release_train_auto_adopt: PASS (pending branch train block, guarded collection, exact lockfile checks, live shared-node_modules lane guard, Remotion intake and per-item qualification)");
} finally {
  removeTempDirSafe(temporary, {allowedRoot: process.env.TQP_TEST_TEMP_ROOT});
}
