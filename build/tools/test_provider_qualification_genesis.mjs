import {test, before, after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {exactDigest, inventoryBindings, readQualificationLineage, readQualificationPredecessor, snapshotBytes, validateProviderQualificationSnapshot, validateQualificationInventory} from "./lib/provider_qualification_release.mjs";
import {planQualificationMigrationRoot, commitQualificationMigrationRoot} from "./lib/provider_qualification_migration_root.mjs";
import {exportProviderQualification, assertQualificationLineageAbsent, validateGenesisProjection, GENESIS_PREDECESSOR} from "./export_provider_qualification.mjs";
import {createAdoptedProviderChannelFixture} from "./fixtures/adopted_provider_channel.mjs";

let fixture;
before(() => { fixture = createAdoptedProviderChannelFixture(); });
after(() => fixture?.cleanup());
const ep = n => assertFixtureEpisode(["EP", "9", String(n)].join(""), "exercise W449 genesis fixtures");
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const outputFile = () => path.join(fixture.engineRoot, "build/audit/provider_qualification_release.json");
const exportFor = (episode, extra = {}) => exportProviderQualification({root: fixture.engineRoot, engineRoot: fixture.engineRoot, sourceRoot: fixture.engineRoot, sourceReceipts: path.join(fixture.engineRoot, "plan/orders/W287/receipts"), targetRoot: fixture.channelRoot, targetSlug: fixture.target.slug, targetEpisode: episode, outputFile: outputFile(), ...extra});
const git = (root, args) => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, TEMP: fixture.processTemp, TMP: fixture.processTemp, TMPDIR: fixture.processTemp}});
  assert.equal(result.error, undefined, "git failed: " + result.error?.message);
  assert.equal(result.status, 0, "git failed: " + result.stderr);
  return String(result.stdout || "").trim();
};

test("genesis export writes generation zero with zero qualified providers", {timeout: 120000}, () => {
  const EP_A = ep(61), before = git(fixture.channelRoot, ["status", "--porcelain"]);
  const snapshot = exportFor(EP_A, {genesis: true}), registry = JSON.parse(fs.readFileSync(path.join(fixture.engineRoot, "build/config/provider_registry.json"), "utf8")), contracts = JSON.parse(fs.readFileSync(path.join(fixture.engineRoot, "build/config/provider_contracts.json"), "utf8")), inventory = inventoryBindings(registry, contracts);
  assert.equal(snapshot.generation, 0);
  assert.deepEqual(snapshot.predecessor, GENESIS_PREDECESSOR);
  assert.equal(snapshot.schemaVersion, 3);
  assert.equal(snapshot.sourceKind, "W287");
  assert.deepEqual(snapshot.target, {slug: fixture.target.slug, episodeId: EP_A});
  assert.equal(snapshot.rows.length, registry.providers.length);
  assert.equal(snapshot.rows.filter(row => row.status === "qualified").length, 0);
  for (const row of snapshot.rows) {
    const binding = inventory.find(item => item.providerId === row.providerId);
    if (binding.contractHash === null) assert.deepEqual(row, {providerId: row.providerId, status: "unqualified", contractHash: null, reason: "contract-unavailable"});
    else assert.deepEqual(row, {providerId: row.providerId, status: "unqualified", contractHash: binding.contractHash, reason: "unqualified"});
  }
  assert.equal(validateProviderQualificationSnapshot(snapshot, {target: snapshot.target, allowExpired: true}).ok, true);
  assert.equal(validateQualificationInventory(snapshot, registry, contracts), true);
  assert.deepEqual(validateGenesisProjection(snapshot, {target: snapshot.target}), {ok: true, errors: []});
  assert.equal(snapshot.validatorEngineTreeHash, computeEngineTreeHash(fixture.engineRoot).hash);
  assert.equal(snapshot.policyHash, sha(fs.readFileSync(path.join(fixture.engineRoot, "build/config/provider_qualification_policy.json"))));
  assert.equal(snapshot.sourceHashes.receipts, sha(JSON.stringify([])));
  assert.deepEqual(fs.readFileSync(outputFile()), snapshotBytes(snapshot));
  assert.throws(() => readQualificationLineage({root: fixture.channelRoot, target: snapshot.target}), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
  assert.equal(git(fixture.channelRoot, ["status", "--porcelain"]), before);
  const firstContract = snapshot.rows.find(row => row.contractHash !== null);
  const qualified = structuredClone(snapshot);
  qualified.rows[snapshot.rows.indexOf(firstContract)] = {providerId: firstContract.providerId, status: "qualified", contractHash: firstContract.contractHash, receiptHash: "a".repeat(64), docsHash: "b".repeat(64), requestHash: "c".repeat(64), responseHash: "d".repeat(64), observedAt: snapshot.issuedAt, expiresAt: snapshot.issuedAt};
  const invalidQualified = validateGenesisProjection(qualified, {target: snapshot.target});
  assert.equal(invalidQualified.ok, false);
  assert.match(invalidQualified.errors.join("; "), /must not qualify any provider|snapshot validation/);
  const wrongGeneration = structuredClone(snapshot);
  wrongGeneration.generation = 1;
  wrongGeneration.predecessor = {generation: 0, digest: "a".repeat(64), adoptionDigest: "a".repeat(64)};
  const invalidGeneration = validateGenesisProjection(wrongGeneration, {target: snapshot.target});
  assert.equal(invalidGeneration.ok, false);
  assert.ok(invalidGeneration.errors.some(error => /generation must be 0/.test(error)));
});

test("genesis export refuses an existing lineage and a predecessor file", {timeout: 120000}, () => {
  assert.throws(() => exportFor(fixture.target.episodeId, {genesis: true}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
  assert.equal(fs.existsSync(outputFile()), false);
  const EP_B = ep(62);
  assert.throws(() => exportFor(EP_B, {genesis: true, predecessorFile: path.join(fixture.channelRoot, "build/runtime/engine_release_adoption.json")}), error => error.code === "QUALIFICATION_GENESIS_REFUSED" && error.message === "genesis export takes no predecessor file");
  assert.throws(() => assertQualificationLineageAbsent({root: fixture.channelRoot, target: fixture.target}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
});

test("genesis export refuses a one-sided lineage state", {timeout: 120000}, () => {
  const EP_C = ep(63), dir = path.join(fixture.channelRoot, "research/channel/provider-qualification", EP_C), file = path.join(dir, "lineage.jsonl");
  fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(file, "{}\n");
  try { assert.throws(() => exportFor(EP_C, {genesis: true}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT"); }
  finally { fs.rmSync(file); fs.rmdirSync(dir); }
});

test("normal export still refuses a missing lineage", {timeout: 120000}, () => {
  const EP_D = ep(64);
  assert.throws(() => exportFor(EP_D), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
  assert.equal(fs.existsSync(outputFile()), false);
});

test("normal export extends a migration root to generation one", {timeout: 120000}, () => {
  const EP_E = ep(65), genesis = exportFor(EP_E, {genesis: true});
  assert.equal(genesis.generation, 0);
  git(fixture.engineRoot, ["add", "-f", "--", "build/audit/provider_qualification_release.json"]);
  git(fixture.engineRoot, ["commit", "-q", "-m", "fixture W449 genesis projection", "--", "build/audit/provider_qualification_release.json"]);
  const commit = git(fixture.engineRoot, ["rev-parse", "HEAD"]), tree = computeEngineTreeHash(fixture.engineRoot, commit).hash, projectionDigest = exactDigest(fs.readFileSync(outputFile()));
  const tag = "engine-release-" + tree + "-" + projectionDigest;
  git(fixture.engineRoot, ["tag", "-a", tag, "-m", "engineTreeHash=" + tree, "-m", "qualificationProjectionDigest=" + projectionDigest, commit]);
  const plan = planQualificationMigrationRoot({engineRoot: fixture.engineRoot, targetRoot: fixture.channelRoot, targetSlug: fixture.target.slug, targetEpisode: EP_E, releaseTag: tag, engineTreeHash: tree, projectionDigest});
  assert.deepEqual(plan.manifest.qualifiedProviders, []);
  const d = plan.manifest.manifestDigest, statement = "I approve qualification migration root " + d + " for " + fixture.target.slug + " " + EP_E + " with projection " + projectionDigest + ", engine " + tree + ", release " + tag + ".";
  const record = {schemaVersion: 1, verbatimUserStatement: statement, statementSha256: sha(statement), sourceMessageId: "synthetic:w449-genesis-fixture", approvedAt: "2026-10-09T00:00:00.000Z", target: plan.manifest.target, manifestDigest: d, projectionDigest, releaseTag: tag, engineTreeHash: tree};
  const recordPath = path.join(fixture.channelRoot, "build/runtime/authorizations", "qualification-migration-root-" + EP_E + ".json");
  fs.mkdirSync(path.dirname(recordPath), {recursive: true}); fs.writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n");
  const result = commitQualificationMigrationRoot({plan, authorization: {recordPath}});
  assert.equal(result.replay, false);
  const predecessor = readQualificationPredecessor({root: fixture.channelRoot, target: {slug: fixture.target.slug, episodeId: EP_E}});
  assert.equal(predecessor.generation, 0); assert.equal(predecessor.digest, d); assert.equal(predecessor.adoptionDigest, d); assert.equal(predecessor.identity, null);
  const next = exportFor(EP_E);
  assert.equal(next.generation, 1);
  assert.deepEqual(next.predecessor, {generation: 0, digest: d, adoptionDigest: d});
  assert.equal(validateProviderQualificationSnapshot(next, {target: next.target, allowExpired: true}).ok, true);
  assert.throws(() => exportFor(EP_E, {genesis: true}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
});

test("exporter CLI passes --genesis through", {timeout: 120000}, () => {
  const EP_F = ep(66), repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), script = path.join(repoRoot, "build/tools/export_provider_qualification.mjs");
  const args = ["--engine-root", fixture.engineRoot, "--source-root", fixture.engineRoot, "--source-receipts", path.join(fixture.engineRoot, "plan/orders/W287/receipts"), "--target-root", fixture.channelRoot, "--target-slug", fixture.target.slug, "--target-episode", EP_F, "--genesis", "--output", outputFile()];
  const env = {...process.env, TEMP: fixture.processTemp, TMP: fixture.processTemp, TMPDIR: fixture.processTemp};
  const good = spawnSync(process.execPath, [script, ...args], {cwd: fixture.engineRoot, encoding: "utf8", windowsHide: true, shell: false, env});
  assert.equal(good.error, undefined, good.error?.message); assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(fs.readFileSync(outputFile(), "utf8")).target.episodeId, EP_F);
  const index = args.indexOf("--target-episode"), badArgs = [...args.slice(0, index + 1), fixture.target.episodeId, ...args.slice(index + 2)];
  const bad = spawnSync(process.execPath, [script, ...badArgs], {cwd: fixture.engineRoot, encoding: "utf8", windowsHide: true, shell: false, env});
  assert.equal(bad.error, undefined, bad.error?.message); assert.equal(bad.status, 1); assert.match(bad.stderr, /^qualification export refused: QUALIFICATION_GENESIS_REFUSED: /m);
});
